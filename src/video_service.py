import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import uuid
from typing import Any

from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row

load_dotenv()

SRC_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SRC_DIR.parent
DEFAULT_STORAGE_DIR = PROJECT_ROOT / "storage" / "videos"
HERO_SOURCE_CANDIDATE = PROJECT_ROOT / "TripMateAI-client" / "public" / "film.mp4"

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"}
ALLOWED_PRESETS = {
    "ultrafast",
    "superfast",
    "veryfast",
    "faster",
    "fast",
    "medium",
    "slow",
    "slower",
    "veryslow",
}
SAFE_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


class VideoProcessingError(Exception):
    """Raised when video validation, probing, or FFmpeg encoding fails."""


def get_storage_dir() -> Path:
    configured = os.getenv("VIDEO_STORAGE_DIR", "").strip()
    target = Path(configured) if configured else DEFAULT_STORAGE_DIR
    target.mkdir(parents=True, exist_ok=True)
    return target


def get_ffmpeg_crf() -> int:
    raw = os.getenv("VIDEO_FFMPEG_CRF", "23").strip()
    try:
        val = int(raw)
    except ValueError:
        return 23
    return max(0, min(51, val))


def get_ffmpeg_preset() -> str:
    raw = os.getenv("VIDEO_FFMPEG_PRESET", "fast").strip().lower()
    return raw if raw in ALLOWED_PRESETS else "fast"


def get_max_upload_bytes() -> int:
    raw = os.getenv("VIDEO_MAX_UPLOAD_MB", "250").strip()
    try:
        mb = int(raw)
    except ValueError:
        mb = 250
    return max(1, mb) * 1024 * 1024


def get_max_width() -> int:
    raw = os.getenv("VIDEO_MAX_WIDTH", "1920").strip()
    try:
        width = int(raw)
    except ValueError:
        return 1920
    return max(320, width)


def _get_max_concurrent_jobs() -> int:
    raw = os.getenv("VIDEO_MAX_CONCURRENT_JOBS", "2").strip()
    try:
        count = int(raw)
    except ValueError:
        return 2
    return max(1, count)


_FFMPEG_SEMAPHORE = threading.Semaphore(_get_max_concurrent_jobs())
_DB_LOCK = threading.Lock()
_DB_INITIALIZED = False


def get_database_url() -> str:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise RuntimeError(
            "DATABASE_URL is missing. Please add your PostgreSQL URL to .env"
        )
    if "sslmode=" not in database_url:
        separator = "&" if "?" in database_url else "?"
        database_url = f"{database_url}{separator}sslmode=require"
    return database_url


def _connect_db():
    return psycopg.connect(get_database_url(), autocommit=True, row_factory=dict_row)


def init_video_table() -> None:
    global _DB_INITIALIZED
    with _DB_LOCK:
        if _DB_INITIALIZED:
            return
        with _connect_db() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS videos (
                        id TEXT PRIMARY KEY,
                        title TEXT NOT NULL,
                        original_filename TEXT NOT NULL,
                        storage_filename TEXT NOT NULL,
                        content_type TEXT NOT NULL DEFAULT 'video/mp4',
                        status TEXT NOT NULL DEFAULT 'ready',
                        duration DOUBLE PRECISION,
                        width INTEGER,
                        height INTEGER,
                        video_codec TEXT,
                        audio_codec TEXT,
                        frame_rate DOUBLE PRECISION,
                        file_size BIGINT,
                        original_file_size BIGINT,
                        pixel_format TEXT,
                        optimized BOOLEAN NOT NULL DEFAULT TRUE,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );
                    """
                )
        _DB_INITIALIZED = True


def _parse_frame_rate(raw_rate: str | None) -> float | None:
    if not raw_rate or raw_rate in {"0/0", "N/A"}:
        return None
    if "/" in raw_rate:
        num_str, den_str = raw_rate.split("/", 1)
        try:
            num = float(num_str)
            den = float(den_str)
            if den <= 0:
                return None
            return round(num / den, 3)
        except ValueError:
            return None
    try:
        return round(float(raw_rate), 3)
    except ValueError:
        return None


def is_mp4_faststart(file_path: Path) -> bool:
    """Return True if the MP4 'moov' atom appears before 'mdat'."""
    try:
        with file_path.open("rb") as f:
            while True:
                header = f.read(8)
                if len(header) < 8:
                    return False
                size = int.from_bytes(header[:4], "big")
                box_type = header[4:8]
                if box_type == b"moov":
                    return True
                if box_type == b"mdat":
                    return False
                if size == 1:
                    ext = f.read(8)
                    if len(ext) < 8:
                        return False
                    size = int.from_bytes(ext, "big")
                    skip = size - 16
                elif size == 0:
                    return False
                else:
                    skip = size - 8
                if skip < 0:
                    return False
                f.seek(skip, os.SEEK_CUR)
    except OSError:
        return False


def probe_video(file_path: Path) -> dict[str, Any]:
    """Extract video and audio metadata via FFprobe using an argument list."""
    if not file_path.exists() or not file_path.is_file():
        raise VideoProcessingError("Video file does not exist.")

    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(file_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
    except FileNotFoundError as exc:
        raise VideoProcessingError("FFprobe is not installed or not found in PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise VideoProcessingError("FFprobe timed out while inspecting video.") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip() or "Invalid or corrupted video file."
        raise VideoProcessingError(f"FFprobe failed: {detail}") from exc

    try:
        payload = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError as exc:
        raise VideoProcessingError("FFprobe returned invalid JSON output.") from exc

    streams = payload.get("streams", [])
    fmt = payload.get("format", {})

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    if not video_stream:
        raise VideoProcessingError("Uploaded file does not contain a video stream.")

    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration_raw = fmt.get("duration") or video_stream.get("duration")
    try:
        duration = round(float(duration_raw), 3) if duration_raw is not None else None
    except (TypeError, ValueError):
        duration = None

    file_size = file_path.stat().st_size
    frame_rate = _parse_frame_rate(
        video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate")
    )

    return {
        "duration": duration,
        "width": int(video_stream["width"]) if video_stream.get("width") else None,
        "height": int(video_stream["height"]) if video_stream.get("height") else None,
        "video_codec": video_stream.get("codec_name"),
        "audio_codec": audio_stream.get("codec_name") if audio_stream else None,
        "frame_rate": frame_rate,
        "file_size": file_size,
        "pixel_format": video_stream.get("pix_fmt"),
        "has_b_frames": int(video_stream.get("has_b_frames") or 0),
        "faststart": is_mp4_faststart(file_path) if file_path.suffix.lower() == ".mp4" else False,
    }


def is_already_optimized(
    meta: dict[str, Any],
    file_path: Path,
    max_width: int,
    *,
    require_intra_seek: bool = False,
) -> bool:
    """Check whether a video is already browser-compatible and faststart-ready."""
    width = meta.get("width") or 0
    if file_path.suffix.lower() != ".mp4":
        return False
    if meta.get("video_codec") != "h264":
        return False
    if meta.get("pixel_format") != "yuv420p":
        return False
    if meta.get("audio_codec") not in (None, "aac"):
        return False
    if width <= 0 or width > max_width:
        return False
    if not meta.get("faststart"):
        return False
    if require_intra_seek and int(meta.get("has_b_frames") or 0) > 0:
        return False
    return True


def optimize_video(
    input_path: Path,
    output_path: Path,
    *,
    crf: int | None = None,
    preset: str | None = None,
    max_width: int | None = None,
    keyframe_interval: int | None = None,
    disable_b_frames: bool = False,
    force_reencode: bool = False,
) -> dict[str, Any]:
    """
    Validate, probe, and optimize a video to faststart H.264/AAC MP4.
    Skips unnecessary re-encoding when the source is already compatible and optimized.
    """
    effective_crf = get_ffmpeg_crf() if crf is None else max(0, min(51, crf))
    effective_preset = get_ffmpeg_preset() if preset is None else (
        preset if preset in ALLOWED_PRESETS else get_ffmpeg_preset()
    )
    effective_max_width = get_max_width() if max_width is None else max(320, max_width)

    original_meta = probe_video(input_path)

    if not force_reencode and is_already_optimized(
        original_meta,
        input_path,
        effective_max_width,
        require_intra_seek=disable_b_frames,
    ):
        output_path.parent.mkdir(parents=True, exist_ok=True)
        if input_path.resolve() != output_path.resolve():
            shutil.copy2(input_path, output_path)
        optimized_meta = probe_video(output_path)
        return {
            "original": original_meta,
            "optimized": optimized_meta,
            "reencoded": False,
        }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    temp_output = output_path.with_name(f".tmp_{uuid.uuid4().hex}_{output_path.name}")

    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(input_path),
        "-c:v",
        "libx264",
        "-preset",
        effective_preset,
        "-crf",
        str(effective_crf),
        "-pix_fmt",
        "yuv420p",
    ]

    orig_width = original_meta.get("width") or 0
    if orig_width > effective_max_width:
        cmd.extend(["-vf", f"scale='min({effective_max_width},iw)':-2"])

    if disable_b_frames:
        cmd.extend(["-bf", "0"])
    if keyframe_interval and keyframe_interval > 0:
        cmd.extend(["-g", str(keyframe_interval)])

    if original_meta.get("audio_codec"):
        cmd.extend(["-c:a", "aac", "-b:a", "128k"])
    else:
        cmd.append("-an")

    cmd.extend(["-movflags", "+faststart", str(temp_output)])

    acquired = _FFMPEG_SEMAPHORE.acquire(timeout=120)
    if not acquired:
        raise VideoProcessingError("Video optimizer is busy. Please retry shortly.")

    try:
        subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=300,
            check=True,
        )
        if not temp_output.exists() or temp_output.stat().st_size == 0:
            raise VideoProcessingError("FFmpeg produced an empty output file.")
        os.replace(temp_output, output_path)
    except FileNotFoundError as exc:
        raise VideoProcessingError("FFmpeg is not installed or not found in PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise VideoProcessingError("FFmpeg timed out while optimizing video.") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip().splitlines()
        summary = detail[-1] if detail else "Unknown FFmpeg encoding error."
        raise VideoProcessingError(f"FFmpeg optimization failed: {summary}") from exc
    finally:
        _FFMPEG_SEMAPHORE.release()
        if temp_output.exists():
            try:
                temp_output.unlink()
            except OSError:
                pass

    optimized_meta = probe_video(output_path)
    return {
        "original": original_meta,
        "optimized": optimized_meta,
        "reencoded": True,
    }


def _to_public_video(row: dict[str, Any]) -> dict[str, Any]:
    created_at = row.get("created_at")
    return {
        "id": row["id"],
        "title": row["title"],
        "original_filename": row["original_filename"],
        "content_type": row["content_type"],
        "status": row["status"],
        "duration": row["duration"],
        "width": row["width"],
        "height": row["height"],
        "video_codec": row["video_codec"],
        "audio_codec": row["audio_codec"],
        "frame_rate": row["frame_rate"],
        "file_size": row["file_size"],
        "original_file_size": row["original_file_size"],
        "pixel_format": row["pixel_format"],
        "optimized": row["optimized"],
        "stream_url": f"/api/videos/{row['id']}/stream",
        "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else created_at,
    }


def save_video_record(
    *,
    video_id: str,
    title: str,
    original_filename: str,
    storage_filename: str,
    meta: dict[str, Any],
    original_file_size: int | None,
    optimized: bool,
) -> dict[str, Any]:
    init_video_table()
    with _connect_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO videos (
                    id, title, original_filename, storage_filename, content_type, status,
                    duration, width, height, video_codec, audio_codec, frame_rate,
                    file_size, original_file_size, pixel_format, optimized
                )
                VALUES (
                    %(id)s, %(title)s, %(original_filename)s, %(storage_filename)s, 'video/mp4', 'ready',
                    %(duration)s, %(width)s, %(height)s, %(video_codec)s, %(audio_codec)s, %(frame_rate)s,
                    %(file_size)s, %(original_file_size)s, %(pixel_format)s, %(optimized)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    title = EXCLUDED.title,
                    original_filename = EXCLUDED.original_filename,
                    storage_filename = EXCLUDED.storage_filename,
                    status = 'ready',
                    duration = EXCLUDED.duration,
                    width = EXCLUDED.width,
                    height = EXCLUDED.height,
                    video_codec = EXCLUDED.video_codec,
                    audio_codec = EXCLUDED.audio_codec,
                    frame_rate = EXCLUDED.frame_rate,
                    file_size = EXCLUDED.file_size,
                    original_file_size = EXCLUDED.original_file_size,
                    pixel_format = EXCLUDED.pixel_format,
                    optimized = EXCLUDED.optimized
                RETURNING *;
                """,
                {
                    "id": video_id,
                    "title": title,
                    "original_filename": original_filename,
                    "storage_filename": storage_filename,
                    "duration": meta.get("duration"),
                    "width": meta.get("width"),
                    "height": meta.get("height"),
                    "video_codec": meta.get("video_codec"),
                    "audio_codec": meta.get("audio_codec"),
                    "frame_rate": meta.get("frame_rate"),
                    "file_size": meta.get("file_size"),
                    "original_file_size": original_file_size,
                    "pixel_format": meta.get("pixel_format"),
                    "optimized": optimized,
                },
            )
            row = cur.fetchone()
    if not row:
        raise RuntimeError("Failed to save video metadata record.")
    return _to_public_video(row)


def list_video_records() -> list[dict[str, Any]]:
    init_video_table()
    with _connect_db() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM videos ORDER BY created_at DESC;")
            rows = cur.fetchall()
    return [_to_public_video(r) for r in rows]


def get_video_record_and_path(video_id: str) -> tuple[dict[str, Any], Path] | None:
    if not SAFE_VIDEO_ID_RE.fullmatch(video_id):
        return None
    init_video_table()
    with _connect_db() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM videos WHERE id = %s;", (video_id,))
            row = cur.fetchone()
    if not row:
        return None
    storage_dir = get_storage_dir().resolve()
    candidate = (storage_dir / row["storage_filename"]).resolve()
    if candidate.parent != storage_dir or not candidate.is_file():
        return None
    return _to_public_video(row), candidate


def _build_mobile_focus_expr() -> str:
    """Piecewise-linear normalized horizontal focus matching hero FOCUS_X."""
    points = (
        (0.0, 0.70),
        (1.5, 0.68),
        (3.0, 0.63),
        (4.5, 0.57),
        (5.75, 0.52),
        (7.3, 0.50),
        (10.4, 0.47),
        (11.5, 0.50),
        (13.25, 0.51),
        (15.3, 0.53),
    )
    expr = f"{points[-1][1]:.4f}"
    for (t0, x0), (t1, x1) in reversed(list(zip(points, points[1:]))):
        slope = (x1 - x0) / (t1 - t0)
        seg = f"({x0:.4f}+(t-{t0:.2f})*({slope:.6f}))"
        expr = f"if(lt(t,{t1:.2f}),{seg},{expr})"
    return expr


def _is_all_intra(file_path: Path) -> bool:
    """Return True when the first 8 video frames are all keyframes (`-g 1`)."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-read_intervals",
        "%+#8",
        "-show_entries",
        "packet=flags",
        "-of",
        "json",
        str(file_path),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, check=True)
        packets = json.loads(proc.stdout or "{}").get("packets", [])
    except Exception:
        return False
    return len(packets) >= 5 and all("K" in str(p.get("flags", "")) for p in packets)


def ensure_hero_mobile_video() -> dict[str, Any] | None:
    """
    Generate a crisp all-intra 9:16 portrait cut (hero-mobile.mp4) tracking the
    horizontal action for instant forward and backward scrubbing on mobile.
    """
    init_video_table()
    if not HERO_SOURCE_CANDIDATE.is_file():
        return None

    orig_meta = probe_video(HERO_SOURCE_CANDIDATE)
    orig_h = int(orig_meta.get("height") or 1080)
    target_w, target_h = (1080, 1920) if orig_h >= 1920 else (720, 1280)

    existing = get_video_record_and_path("hero-mobile")
    if existing:
        record, path = existing
        meta = probe_video(path)
        if (
            meta.get("width") == target_w
            and meta.get("height") == target_h
            and meta.get("video_codec") == "h264"
            and meta.get("pixel_format") == "yuv420p"
            and int(meta.get("has_b_frames") or 0) == 0
            and meta.get("faststart")
            and _is_all_intra(path)
        ):
            return record

    storage_dir = get_storage_dir()
    target_path = storage_dir / "hero-mobile.mp4"
    temp_output = storage_dir / f".tmp_{uuid.uuid4().hex}_{target_path.name}"
    focus_expr = _build_mobile_focus_expr()
    vf = (
        f"crop=trunc(ih*9/32)*2:ih:'clip(iw*({focus_expr})-ow/2,0,iw-ow)':0,"
        f"scale={target_w}:{target_h}:flags=lanczos,"
        "unsharp=5:5:0.45:5:5:0.0"
    )

    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(HERO_SOURCE_CANDIDATE),
        "-vf",
        vf,
        "-c:v",
        "libx264",
        "-preset",
        get_ffmpeg_preset(),
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-bf",
        "0",
        "-g",
        "1",
    ]
    if orig_meta.get("audio_codec"):
        cmd.extend(["-c:a", "aac", "-b:a", "128k"])
    else:
        cmd.append("-an")
    cmd.extend(["-movflags", "+faststart", str(temp_output)])

    acquired = _FFMPEG_SEMAPHORE.acquire(timeout=120)
    if not acquired:
        raise VideoProcessingError("Video optimizer is busy. Please retry shortly.")

    try:
        subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=True)
        if not temp_output.exists() or temp_output.stat().st_size == 0:
            raise VideoProcessingError("FFmpeg produced an empty mobile hero video.")
        os.replace(temp_output, target_path)
    except FileNotFoundError as exc:
        raise VideoProcessingError("FFmpeg is not installed or not found in PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise VideoProcessingError("FFmpeg timed out generating mobile hero video.") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip().splitlines()
        summary = detail[-1] if detail else "Unknown FFmpeg mobile encoding error."
        raise VideoProcessingError(f"FFmpeg mobile optimization failed: {summary}") from exc
    finally:
        _FFMPEG_SEMAPHORE.release()
        if temp_output.exists():
            try:
                temp_output.unlink()
            except OSError:
                pass

    optimized_meta = probe_video(target_path)
    return save_video_record(
        video_id="hero-mobile",
        title="Cabin to Sky Hero Film (Mobile Portrait)",
        original_filename=HERO_SOURCE_CANDIDATE.name,
        storage_filename=target_path.name,
        meta=optimized_meta,
        original_file_size=orig_meta.get("file_size"),
        optimized=True,
    )


def ensure_hero_video() -> dict[str, Any] | None:
    """
    Register and optimize the local hero video (public/film.mp4) with all-intra
    keyframes (`-g 1 -bf 0`) for instant forward and backward scroll scrubbing.
    """
    init_video_table()
    existing = get_video_record_and_path("hero")
    if existing:
        record, path = existing
        meta = probe_video(path)
        if (
            int(meta.get("has_b_frames") or 0) == 0
            and meta.get("faststart")
            and _is_all_intra(path)
        ):
            return record

    if not HERO_SOURCE_CANDIDATE.is_file():
        return None

    storage_dir = get_storage_dir()
    target_path = storage_dir / "hero.mp4"
    result = optimize_video(
        HERO_SOURCE_CANDIDATE,
        target_path,
        crf=24,
        preset=get_ffmpeg_preset(),
        keyframe_interval=1,
        disable_b_frames=True,
        force_reencode=True,
    )
    return save_video_record(
        video_id="hero",
        title="Cabin to Sky Hero Film",
        original_filename=HERO_SOURCE_CANDIDATE.name,
        storage_filename=target_path.name,
        meta=result["optimized"],
        original_file_size=result["original"].get("file_size"),
        optimized=result["reencoded"],
    )
