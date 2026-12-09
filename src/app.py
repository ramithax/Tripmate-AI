from contextlib import asynccontextmanager
from pathlib import Path
import re
import sys
import traceback
from typing import Iterator
import uuid

import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from backend import run_travel_agent  # noqa: E402
from video_service import (  # noqa: E402
    ALLOWED_PRESETS,
    ALLOWED_VIDEO_EXTENSIONS,
    VideoProcessingError,
    ensure_hero_mobile_video,
    ensure_hero_video,
    get_max_upload_bytes,
    get_storage_dir,
    get_video_record_and_path,
    list_video_records,
    optimize_video,
    save_video_record,
)

BYTE_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")
STREAM_CHUNK_SIZE = 256 * 1024  # 256 KB per streamed chunk
UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MB per streamed upload write


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        await run_in_threadpool(ensure_hero_video)
        await run_in_threadpool(ensure_hero_mobile_video)
    except Exception:
        traceback.print_exc()
    yield


app = FastAPI(
    title="TRAVEL AGENT",
    description="Multi-agent travel planner",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TravelRequest(BaseModel):
    message: str
    thread_id: str | None = None


@app.get("/health")
@app.get("/api/health")
async def health_check():
    return {
        "status": "ok",
        "message": "AI Travel Planner API is running",
    }


@app.post("/chat")
@app.post("/api/chat")
async def chat(request: TravelRequest):
    message = request.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    try:
        result = await run_in_threadpool(
            run_travel_agent,
            message,
            request.thread_id,
        )
        return result
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/favicon.ico")
async def favicon():
    return JSONResponse(content={})


def parse_byte_range(range_header: str, file_size: int) -> tuple[int, int]:
    """Parse an HTTP `Range: bytes=...` header against `file_size`."""
    if file_size <= 0:
        raise ValueError("Empty file cannot satisfy byte ranges.")

    match = BYTE_RANGE_RE.match(range_header.strip())
    if not match:
        raise ValueError("Malformed Range header.")

    start_raw, end_raw = match.groups()
    if not start_raw and not end_raw:
        raise ValueError("Range header missing byte bounds.")

    if not start_raw:
        suffix_len = int(end_raw)
        if suffix_len <= 0:
            raise ValueError("Suffix length must be positive.")
        start = max(0, file_size - suffix_len)
        end = file_size - 1
        return start, end

    start = int(start_raw)
    if start >= file_size:
        raise ValueError("Range start exceeds file size.")

    if not end_raw:
        return start, file_size - 1

    end = int(end_raw)
    if end < start:
        raise ValueError("Range end precedes range start.")

    return start, min(end, file_size - 1)


def iter_file_range(
    file_path: Path,
    start: int,
    end: int,
    chunk_size: int = STREAM_CHUNK_SIZE,
) -> Iterator[bytes]:
    """Stream `[start, end]` inclusive from disk without buffering the file in RAM."""
    remaining = end - start + 1
    with file_path.open("rb") as fh:
        fh.seek(start)
        while remaining > 0:
            data = fh.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


@app.get("/api/videos")
async def list_videos():
    videos = await run_in_threadpool(list_video_records)
    return {"videos": videos}


@app.post("/api/videos/upload")
async def upload_video(
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    crf: int | None = Form(default=None),
    preset: str | None = Form(default=None),
):
    original_name = Path(file.filename or "upload.mp4").name
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_VIDEO_EXTENSIONS))
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported video format '{ext or 'unknown'}'. Allowed: {allowed}.",
        )

    if crf is not None and not (0 <= crf <= 51):
        raise HTTPException(status_code=400, detail="CRF must be between 0 and 51.")

    if preset is not None and preset not in ALLOWED_PRESETS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid preset '{preset}'. Allowed: {', '.join(sorted(ALLOWED_PRESETS))}.",
        )

    storage_dir = get_storage_dir()
    max_bytes = get_max_upload_bytes()
    video_id = uuid.uuid4().hex[:12]
    temp_upload = storage_dir / f".upload_{uuid.uuid4().hex}{ext}"
    output_filename = f"{video_id}.mp4"
    output_path = storage_dir / output_filename

    written = 0
    try:
        try:
            with temp_upload.open("wb") as out_fh:
                while True:
                    chunk = await file.read(UPLOAD_CHUNK_SIZE)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > max_bytes:
                        raise HTTPException(
                            status_code=413,
                            detail=f"File exceeds maximum upload size of {max_bytes // (1024 * 1024)} MB.",
                        )
                    out_fh.write(chunk)
        finally:
            await file.close()

        if written == 0:
            raise HTTPException(status_code=400, detail="Uploaded video file is empty.")

        processed = await run_in_threadpool(
            optimize_video,
            temp_upload,
            output_path,
            crf=crf,
            preset=preset,
        )
        clean_title = (title or Path(original_name).stem or f"Trip Clip {video_id}").strip()[:120]
        record = await run_in_threadpool(
            save_video_record,
            video_id=video_id,
            title=clean_title,
            original_filename=original_name,
            storage_filename=output_filename,
            meta=processed["optimized"],
            original_file_size=processed["original"].get("file_size") or written,
            optimized=bool(processed["reencoded"]),
        )
        return {
            "video": record,
            "original_metadata": {
                "duration": processed["original"].get("duration"),
                "width": processed["original"].get("width"),
                "height": processed["original"].get("height"),
                "video_codec": processed["original"].get("video_codec"),
                "audio_codec": processed["original"].get("audio_codec"),
                "frame_rate": processed["original"].get("frame_rate"),
                "file_size": processed["original"].get("file_size"),
                "pixel_format": processed["original"].get("pixel_format"),
            },
            "reencoded": processed["reencoded"],
        }
    except VideoProcessingError as exc:
        output_path.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except HTTPException:
        output_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        output_path.unlink(missing_ok=True)
        traceback.print_exc()
        raise HTTPException(status_code=500, detail="Video processing failed unexpectedly.") from exc
    finally:
        temp_upload.unlink(missing_ok=True)


@app.get("/api/videos/{video_id}")
async def get_video(video_id: str):
    found = await run_in_threadpool(get_video_record_and_path, video_id)
    if not found:
        raise HTTPException(status_code=404, detail="Video not found.")
    record, _ = found
    return {"video": record}


@app.api_route("/api/videos/{video_id}/stream", methods=["GET", "HEAD"])
async def stream_video(video_id: str, request: Request):
    found = await run_in_threadpool(get_video_record_and_path, video_id)
    if not found:
        raise HTTPException(status_code=404, detail="Video not found.")

    record, file_path = found
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Video media file is missing.")

    file_size = file_path.stat().st_size
    content_type = record.get("content_type") or "video/mp4"
    range_header = request.headers.get("range")

    base_headers = {
        "Accept-Ranges": "bytes",
        "Content-Type": content_type,
        "Cache-Control": "public, max-age=3600",
    }

    if range_header:
        try:
            start, end = parse_byte_range(range_header, file_size)
        except ValueError:
            return Response(
                status_code=416,
                headers={
                    "Accept-Ranges": "bytes",
                    "Content-Range": f"bytes */{file_size}",
                },
            )

        content_length = end - start + 1
        headers = {
            **base_headers,
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(content_length),
        }
        if request.method == "HEAD":
            return Response(status_code=206, headers=headers, media_type=content_type)

        return StreamingResponse(
            iter_file_range(file_path, start, end),
            status_code=206,
            headers=headers,
            media_type=content_type,
        )

    headers = {
        **base_headers,
        "Content-Length": str(file_size),
    }
    if request.method == "HEAD":
        return Response(status_code=200, headers=headers, media_type=content_type)

    return StreamingResponse(
        iter_file_range(file_path, 0, file_size - 1) if file_size > 0 else iter(()),
        status_code=200,
        headers=headers,
        media_type=content_type,
    )


if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        app_dir=str(BASE_DIR),
        host="127.0.0.1",
        port=8000,
        reload=True,
    )
