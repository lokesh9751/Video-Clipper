import os
from pathlib import Path
from typing import Optional

import av
import numpy as np
from fastapi import FastAPI, HTTPException
from faster_whisper import WhisperModel
from pydantic import BaseModel, Field
from app.facecam import detect_facecam

from app.highlights import detect_highlights
from app.media_resolver import resolve_media_url

REPO_ROOT = Path(__file__).resolve().parents[3]
UPLOADS_DIR = (REPO_ROOT / "apps" / "api" / "uploads").resolve()

DEFAULT_MODEL = os.getenv("WHISPER_MODEL", "base")
WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
ALLOWED_MODELS = {"tiny", "base", "small", "medium"}

app = FastAPI(title="Video Clipper AI Service", version="0.2.2")
_model_cache: dict[str, WhisperModel] = {}


def get_model(model_size: str) -> WhisperModel:
    size = model_size if model_size in ALLOWED_MODELS else DEFAULT_MODEL
    if size not in _model_cache:
        _model_cache[size] = WhisperModel(
            size,
            device=WHISPER_DEVICE,
            compute_type=WHISPER_COMPUTE_TYPE,
        )
    return _model_cache[size]


def _decode_mixed_audio_16k(file_path: str) -> tuple[np.ndarray, int, float]:
    """Decode and mix all audio streams (fixes ShadowPlay/OBS multi-track MP4s) to 16kHz mono float32."""
    sample_rate = 16000
    tracks: list[np.ndarray] = []

    with av.open(file_path) as container:
        stream_count = len(container.streams.audio)

    for idx in range(stream_count):
        chunks: list[np.ndarray] = []
        with av.open(file_path) as container:
            stream = container.streams.audio[idx]
            resampler = av.audio.resampler.AudioResampler(
                format="fltp", layout="mono", rate=sample_rate
            )
            for frame in container.decode(stream):
                for resampled in resampler.resample(frame):
                    arr = resampled.to_ndarray()
                    if arr.size > 0:
                        chunks.append(arr.reshape(-1).astype(np.float32))
            for resampled in resampler.resample(None):
                arr = resampled.to_ndarray()
                if arr.size > 0:
                    chunks.append(arr.reshape(-1).astype(np.float32))

        if chunks:
            tracks.append(np.concatenate(chunks))

    if not tracks:
        return np.zeros(0, dtype=np.float32), stream_count, 0.0

    max_len = max(len(t) for t in tracks)
    mixed = np.zeros(max_len, dtype=np.float32)
    active_tracks = 0

    for t in tracks:
        peak = float(np.max(np.abs(t))) if len(t) > 0 else 0.0
        if peak > 1e-5:
            # Normalize each audible track before mixing so quiet voice tracks aren't buried
            mixed[: len(t)] += t / peak
            active_tracks += 1

    if active_tracks > 1:
        mixed /= float(active_tracks)

    peak = float(np.max(np.abs(mixed))) if len(mixed) > 0 else 0.0
    if peak > 1e-5:
        mixed = np.clip(mixed * (0.9 / peak), -1.0, 1.0)

    rms = float(np.sqrt(np.mean(mixed**2))) if len(mixed) > 0 else 0.0
    return mixed, stream_count, rms


def _collect_segments(segments_iter) -> list[dict]:
    segments = []
    for idx, seg in enumerate(segments_iter):
        text = (seg.text or "").strip()
        if not text:
            continue

        words = []
        if seg.words:
            for w in seg.words:
                words.append(
                    {
                        "word": w.word,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                        "probability": round(float(w.probability), 3),
                    }
                )

        segments.append(
            {
                "id": f"seg_{idx + 1:04d}",
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "text": text,
                "words": words,
            }
        )
    return segments


class TranscribeRequest(BaseModel):
    filePath: str = Field(..., min_length=1)
    language: Optional[str] = None
    modelSize: str = Field(default=DEFAULT_MODEL)


class SegmentInput(BaseModel):
    start: float
    end: float
    text: str


class HighlightsRequest(BaseModel):
    filePath: str = Field(..., min_length=1)
    segments: list[SegmentInput] = Field(default_factory=list)
    targetDuration: float = Field(default=25.0, ge=5.0, le=120.0)
    minDuration: float = Field(default=10.0, ge=3.0, le=90.0)
    maxDuration: float = Field(default=45.0, ge=8.0, le=180.0)
    maxHighlights: int = Field(default=5, ge=1, le=12)


class ResolveMediaRequest(BaseModel):
    url: str = Field(..., min_length=4)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "defaultModel": DEFAULT_MODEL,
        "device": WHISPER_DEVICE,
        "computeType": WHISPER_COMPUTE_TYPE,
        "loadedModels": list(_model_cache.keys()),
    }


@app.post("/transcribe")
def transcribe(req: TranscribeRequest):
    try:
        target = Path(req.filePath).resolve()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid filePath: {exc}")

    if not target.is_relative_to(UPLOADS_DIR):
        raise HTTPException(
            status_code=403,
            detail="Access denied: filePath must be inside apps/api/uploads.",
        )

    if not target.is_file():
        raise HTTPException(status_code=404, detail="Source media file not found.")

    model_size = req.modelSize if req.modelSize in ALLOWED_MODELS else DEFAULT_MODEL

    try:
        audio_waveform, stream_count, rms = _decode_mixed_audio_16k(str(target))
        if audio_waveform.size == 0 or rms < 1e-6:
            print(
                f"[transcribe] file={target.name} streams={stream_count} rms={rms:.6f} -> silent audio"
            )
            return {
                "language": req.language or "en",
                "languageProbability": 0.0,
                "duration": 0.0,
                "modelSize": model_size,
                "segments": [],
            }

        model = get_model(model_size)

        # Pass 1: sensitive VAD with relaxed thresholds for speech over game audio / SFX
        segments_iter, info = model.transcribe(
            audio_waveform,
            language=req.language or None,
            beam_size=5,
            vad_filter=True,
            vad_parameters={
                "threshold": 0.25,
                "min_speech_duration_ms": 120,
                "min_silence_duration_ms": 250,
            },
            no_speech_threshold=None,
            log_prob_threshold=None,
            word_timestamps=True,
        )
        segments = _collect_segments(segments_iter)
        pass1_count = len(segments)

        # Pass 2: fallback without VAD or silence suppression if Pass 1 returned nothing
        if len(segments) == 0:
            segments_iter, info = model.transcribe(
                audio_waveform,
                language=req.language or None,
                beam_size=5,
                vad_filter=False,
                condition_on_previous_text=False,
                no_speech_threshold=None,
                log_prob_threshold=None,
                compression_ratio_threshold=None,
                word_timestamps=True,
            )
            segments = _collect_segments(segments_iter)

        print(
            f"[transcribe] file={target.name} streams={stream_count} rms={rms:.4f} "
            f"lang={info.language} pass1={pass1_count} final={len(segments)}"
        )

        return {
            "language": info.language,
            "languageProbability": round(float(info.language_probability), 3),
            "duration": round(float(info.duration), 3),
            "modelSize": model_size,
            "segments": segments,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}")


@app.post("/highlights")
def highlights(req: HighlightsRequest):
    try:
        target = Path(req.filePath).resolve()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid filePath: {exc}")

    if not target.is_relative_to(UPLOADS_DIR):
        raise HTTPException(
            status_code=403,
            detail="Access denied: filePath must be inside apps/api/uploads.",
        )

    if not target.is_file():
        raise HTTPException(status_code=404, detail="Source media file not found.")

    try:
        result = detect_highlights(
            file_path=str(target),
            segments=[s.model_dump() for s in req.segments],
            target_duration=req.targetDuration,
            min_duration=req.minDuration,
            max_duration=req.maxDuration,
            max_highlights=req.maxHighlights,
        )
        return result
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Highlight detection failed: {exc}"
        )


@app.post("/media/resolve")
def resolve_media(req: ResolveMediaRequest):
    try:
        return resolve_media_url(req.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Could not resolve video URL: {exc}",
        )

    class FacecamDetectRequest(BaseModel):
        filePath: str = Field(..., min_length=1)


@app.post("/facecam/detect")
def facecam_detect(req: FacecamDetectRequest):
    try:
        target = Path(req.filePath).resolve()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid filePath: {exc}")

    if not target.is_relative_to(UPLOADS_DIR):
        raise HTTPException(
            status_code=403,
            detail="Access denied: filePath must be inside apps/api/uploads.",
        )

    if not target.is_file():
        raise HTTPException(status_code=404, detail="Source media file not found.")

    try:
        return detect_facecam(str(target))
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Facecam detection failed: {exc}"
        )