import * as React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Film,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { cn } from '@/lib/utils'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? ''

export interface VideoMetadata {
  id: string
  title: string
  original_filename: string
  content_type: string
  status: string
  duration: number | null
  width: number | null
  height: number | null
  video_codec: string | null
  audio_codec: string | null
  frame_rate: number | null
  file_size: number | null
  original_file_size: number | null
  pixel_format: string | null
  optimized: boolean
  stream_url: string
  created_at: string | null
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const total = Math.floor(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(2)} MB`
}

function readBufferedPercent(video: HTMLVideoElement, duration: number): number {
  if (!duration || duration <= 0 || video.buffered.length === 0) return 0
  const current = video.currentTime
  let maxEnd = 0
  for (let i = 0; i < video.buffered.length; i++) {
    const start = video.buffered.start(i)
    const end = video.buffered.end(i)
    if (current >= start - 0.5 && end > maxEnd) {
      maxEnd = end
    }
  }
  if (maxEnd === 0) {
    maxEnd = video.buffered.end(video.buffered.length - 1)
  }
  return Math.min(100, Math.max(0, (maxEnd / duration) * 100))
}

export function VideoStudio({ className }: { className?: string }) {
  const [videos, setVideos] = useState<VideoMetadata[]>([])
  const [selectedId, setSelectedId] = useState<string>('hero')
  const [libraryLoading, setLibraryLoading] = useState(true)
  const [libraryError, setLibraryError] = useState('')

  // Player state
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [playerError, setPlayerError] = useState('')
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedPct, setBufferedPct] = useState(0)

  // Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadTitle, setUploadTitle] = useState('')
  const [crf, setCrf] = useState('23')
  const [preset, setPreset] = useState('fast')
  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [uploadStatus, setUploadStatus] = useState('')

  const activeVideo =
    videos.find((v) => v.id === selectedId) ?? videos[0] ?? null

  const activeStreamUrl = activeVideo ? `${API_BASE}${activeVideo.stream_url}` : ''

  const fetchLibrary = useCallback(async (preferredId?: string) => {
    try {
      const res = await fetch(`${API_BASE}/api/videos`)
      if (!res.ok) {
        throw new Error(`Could not load video library (${res.status})`)
      }
      const data = (await res.json()) as { videos?: VideoMetadata[] }
      const list = Array.isArray(data.videos) ? data.videos : []
      setLibraryError('')
      setVideos(list)
      if (preferredId && list.some((item) => item.id === preferredId)) {
        setSelectedId(preferredId)
      } else if (list.length > 0 && !list.some((item) => item.id === selectedId)) {
        setSelectedId(list[0].id)
      }
    } catch (err) {
      setLibraryError(
        err instanceof Error ? err.message : 'Unable to reach streaming backend.'
      )
    } finally {
      setLibraryLoading(false)
    }
  }, [selectedId])

  useEffect(() => {
    let active = true
    fetch(`${API_BASE}/api/videos`)
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load video library (${res.status})`)
        return res.json() as Promise<{ videos?: VideoMetadata[] }>
      })
      .then((data) => {
        if (!active) return
        const list = Array.isArray(data.videos) ? data.videos : []
        setLibraryError('')
        setVideos(list)
        if (list.length > 0 && !list.some((item) => item.id === 'hero')) {
          setSelectedId(list[0].id)
        }
      })
      .catch((err) => {
        if (!active) return
        setLibraryError(
          err instanceof Error ? err.message : 'Unable to reach streaming backend.'
        )
      })
      .finally(() => {
        if (active) setLibraryLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const selectVideo = (videoId: string) => {
    setSelectedId(videoId)
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setBufferedPct(0)
    setPlayerError('')
    setIsBuffering(true)
  }

  const togglePlay = async () => {
    const el = videoRef.current
    if (!el || !activeStreamUrl) return
    setPlayerError('')
    try {
      if (el.paused) {
        await el.play()
      } else {
        el.pause()
      }
    } catch (err) {
      setPlayerError(
        err instanceof Error ? err.message : 'Playback failed in this browser.'
      )
    }
  }

  const toggleMute = () => {
    const el = videoRef.current
    if (!el) return
    el.muted = !el.muted
    setIsMuted(el.muted)
  }

  const seekTo = (nextTime: number) => {
    const el = videoRef.current
    if (!el) return
    const targetDuration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration
    const clamped = Math.max(0, Math.min(nextTime, targetDuration || 0))
    el.currentTime = clamped
    setCurrentTime(clamped)
  }

  const retryStream = () => {
    const el = videoRef.current
    if (!el || !activeStreamUrl) return
    setPlayerError('')
    setIsBuffering(true)
    el.load()
  }

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!uploadFile || isUploading) return

    setIsUploading(true)
    setUploadError('')
    setUploadStatus('Uploading & optimizing with FFmpeg…')

    try {
      const formData = new FormData()
      formData.append('file', uploadFile)
      if (uploadTitle.trim()) {
        formData.append('title', uploadTitle.trim())
      }
      formData.append('crf', crf)
      formData.append('preset', preset)

      const res = await fetch(`${API_BASE}/api/videos/upload`, {
        method: 'POST',
        body: formData,
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(
          typeof payload.detail === 'string'
            ? payload.detail
            : `Upload failed (${res.status})`
        )
      }

      const created = payload.video as VideoMetadata
      const reencodedLabel = payload.reencoded
        ? 'Optimized to faststart H.264/AAC MP4'
        : 'Already faststart-compatible (copied directly)'
      setUploadStatus(`${created.title}: ${reencodedLabel}.`)
      setUploadFile(null)
      setUploadTitle('')
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      await fetchLibrary(created.id)
      selectVideo(created.id)
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Video upload and optimization failed.'
      )
      setUploadStatus('')
    } finally {
      setIsUploading(false)
    }
  }

  const effectiveDuration =
    duration > 0 ? duration : activeVideo?.duration ?? 0
  const playedPct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0

  const savingsPct =
    activeVideo?.original_file_size &&
    activeVideo?.file_size &&
    activeVideo.original_file_size > 0
      ? Math.round(
          ((activeVideo.original_file_size - activeVideo.file_size) /
            activeVideo.original_file_size) *
            100
        )
      : null

  return (
    <section
      id="media"
      className={cn(
        'scroll-mt-16 border-t border-slate-200/80 bg-slate-50/60 py-24 md:py-28',
        className
      )}
    >
      <div className="mx-auto max-w-5xl px-6">
        <div className="mb-12 flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <span className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold tracking-[0.14em] text-slate-600 uppercase">
              <Film className="h-3.5 w-3.5 text-sky-600" strokeWidth={1.75} />
              FFmpeg &amp; Byte-Range Streaming
            </span>
            <h2 className="text-3xl font-semibold tracking-tight text-slate-900 md:text-4xl">
              Destination clips,{' '}
              <span
                className="font-normal italic text-sky-700"
                style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: '1.08em' }}
              >
                streamed cleanly
              </span>
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 md:text-base">
              Uploaded videos are inspected with FFprobe, encoded into{' '}
              <span className="font-medium text-slate-800">faststart H.264 / AAC</span> MP4,
              and served via HTTP <code className="font-mono text-xs">206 Partial Content</code>{' '}
              for instant seeking without buffering the entire file in memory.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void fetchLibrary()}
            className="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5 text-slate-500" />
            Refresh Library
          </button>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Streaming Video Player Card */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs md:p-6 lg:col-span-7">
            <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-950">
              {activeStreamUrl ? (
                <video
                  key={activeStreamUrl}
                  ref={videoRef}
                  src={activeStreamUrl}
                  preload="metadata"
                  playsInline
                  onClick={() => void togglePlay()}
                  onLoadStart={() => {
                    setIsBuffering(true)
                    setPlayerError('')
                  }}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget
                    if (Number.isFinite(el.duration)) setDuration(el.duration)
                    setBufferedPct(readBufferedPercent(el, el.duration))
                    setIsBuffering(false)
                  }}
                  onCanPlay={() => setIsBuffering(false)}
                  onWaiting={() => setIsBuffering(true)}
                  onPlaying={() => {
                    setIsPlaying(true)
                    setIsBuffering(false)
                  }}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget
                    setCurrentTime(el.currentTime)
                    setBufferedPct(readBufferedPercent(el, el.duration))
                  }}
                  onProgress={(e) => {
                    const el = e.currentTarget
                    setBufferedPct(readBufferedPercent(el, el.duration))
                  }}
                  onError={() => {
                    setIsBuffering(false)
                    setIsPlaying(false)
                    setPlayerError(
                      'Could not stream this clip. Ensure the FastAPI backend is running on port 8000.'
                    )
                  }}
                  className="aspect-video w-full cursor-pointer object-contain bg-slate-950"
                />
              ) : (
                <div className="flex aspect-video w-full items-center justify-center text-sm text-slate-400">
                  {libraryLoading ? 'Loading video streams…' : 'No videos available yet.'}
                </div>
              )}

              {isBuffering && activeStreamUrl && !playerError && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/35 backdrop-blur-[1px]">
                  <span className="inline-flex items-center gap-2 rounded-full bg-slate-900/90 px-3.5 py-1.5 text-xs font-medium text-white">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                    Streaming byte range…
                  </span>
                </div>
              )}

              {playerError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/85 p-6 text-center">
                  <AlertCircle className="h-6 w-6 text-rose-400" />
                  <p className="max-w-sm text-xs leading-relaxed text-slate-200">
                    {playerError}
                  </p>
                  <button
                    type="button"
                    onClick={retryStream}
                    className="rounded-full bg-white px-4 py-1.5 text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100"
                  >
                    Retry stream
                  </button>
                </div>
              )}
            </div>

            {/* Custom Seek + Buffering Bar */}
            <div className="mt-4 space-y-3">
              <div className="relative flex h-5 items-center">
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-sky-200 transition-all duration-200"
                    style={{ width: `${bufferedPct}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-sky-600"
                    style={{ width: `${playedPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={effectiveDuration || 0}
                  step={0.05}
                  value={Math.min(currentTime, effectiveDuration || 0)}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  disabled={!activeStreamUrl || effectiveDuration <= 0}
                  aria-label="Seek video timeline"
                  className="absolute inset-0 h-5 w-full cursor-pointer opacity-0"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void togglePlay()}
                    disabled={!activeStreamUrl}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-white transition-colors hover:bg-slate-800 disabled:opacity-40"
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => seekTo(currentTime - 5)}
                    disabled={!activeStreamUrl}
                    aria-label="Seek backward 5 seconds"
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    5s
                  </button>

                  <button
                    type="button"
                    onClick={() => seekTo(currentTime + 5)}
                    disabled={!activeStreamUrl}
                    aria-label="Seek forward 5 seconds"
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    5s
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    disabled={!activeStreamUrl}
                    aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <div
                  className="flex items-center gap-3 text-xs text-slate-600"
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  <span>
                    {formatTime(currentTime)} / {formatTime(effectiveDuration)}
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                    Buffered {Math.round(bufferedPct)}%
                  </span>
                </div>
              </div>
            </div>

            {/* Active Stream FFprobe Metadata */}
            {activeVideo && (
              <div className="mt-5 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-4 sm:grid-cols-4">
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Resolution
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-medium text-slate-800">
                    {activeVideo.width && activeVideo.height
                      ? `${activeVideo.width}×${activeVideo.height}`
                      : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Codecs
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-medium text-slate-800">
                    {activeVideo.video_codec?.toUpperCase() ?? '—'} /{' '}
                    {activeVideo.audio_codec?.toUpperCase() ?? 'NO AUDIO'}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Frame Rate
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-medium text-slate-800">
                    {activeVideo.frame_rate ? `${activeVideo.frame_rate} fps` : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Stream Size
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-medium text-slate-800">
                    {formatBytes(activeVideo.file_size)}
                    {savingsPct !== null && savingsPct > 0 ? (
                      <span className="ml-1 text-emerald-700">(-{savingsPct}%)</span>
                    ) : null}
                  </p>
                </div>
              </div>
            )}

            {/* Video Switcher */}
            {videos.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <p className="mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  Available Streams ({videos.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {videos.map((item) => {
                    const isActive = item.id === activeVideo?.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectVideo(item.id)}
                        className={cn(
                          'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                          isActive
                            ? 'border-sky-200 bg-sky-50 text-sky-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                        )}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                        <span>{item.title}</span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {formatBytes(item.file_size)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {libraryError && (
              <p className="mt-3 text-xs text-rose-600">{libraryError}</p>
            )}
          </div>

          {/* Upload + FFmpeg Optimization Card */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs md:p-6 lg:col-span-5">
            <div className="mb-4 flex items-center gap-2.5">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sky-700">
                <Upload className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Optimize &amp; Upload Clip
                </h3>
                <p className="text-xs text-slate-500">
                  MP4, MOV, MKV, WebM or AVI · Faststart H.264/AAC
                </p>
              </div>
            </div>

            <form onSubmit={handleUpload} className="space-y-4">
              <div>
                <label
                  htmlFor="video-title"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  Clip Title (optional)
                </label>
                <input
                  id="video-title"
                  type="text"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="e.g. Tokyo Arrival Approach"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="video-file"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  Video File
                </label>
                <input
                  id="video-file"
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,.mp4,.mov,.m4v,.webm,.mkv,.avi"
                  onChange={(e) => {
                    const nextFile = e.target.files?.[0] ?? null
                    setUploadFile(nextFile)
                    setUploadError('')
                    setUploadStatus('')
                  }}
                  className="block w-full cursor-pointer rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-600 file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-slate-900 file:px-3 file:py-1 file:text-xs file:font-medium file:text-white hover:file:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-100 bg-slate-50/70 p-3">
                <div>
                  <label
                    htmlFor="video-crf"
                    className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-600"
                  >
                    <SlidersHorizontal className="h-3 w-3 text-slate-400" />
                    FFmpeg CRF
                  </label>
                  <select
                    id="video-crf"
                    value={crf}
                    onChange={(e) => setCrf(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-sky-400 focus:outline-none"
                  >
                    <option value="20">20 (Higher quality)</option>
                    <option value="23">23 (Balanced default)</option>
                    <option value="27">27 (Smaller file)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="video-preset"
                    className="mb-1 block text-[11px] font-medium text-slate-600"
                  >
                    Encode Preset
                  </label>
                  <select
                    id="video-preset"
                    value={preset}
                    onChange={(e) => setPreset(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-sky-400 focus:outline-none"
                  >
                    <option value="veryfast">veryfast</option>
                    <option value="fast">fast (default)</option>
                    <option value="medium">medium</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={!uploadFile || isUploading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Optimizing with FFmpeg…
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" />
                    Upload &amp; Stream
                  </>
                )}
              </button>

              {uploadStatus && !uploadError && (
                <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-900">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{uploadStatus}</span>
                </div>
              )}

              {uploadError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{uploadError}</span>
                </div>
              )}
            </form>
          </div>
        </div>
      </div>
    </section>
  )
}
