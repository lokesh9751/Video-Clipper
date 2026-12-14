import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from faster_whisper import WhisperModel
from pydantic import BaseModel, Field

from app.highlights import detect_highlights
from app.media_resolver import resolve_media_url

REPO_ROOT = Path(__file__).resolve().parents[3]
UPLOADS_DIR = (REPO_ROOT / "apps" / "api" / "uploads").resolve()

DEFAULT_MODEL = os.getenv("WHISPER_MODEL", "base")
WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
ALLOWED_MODELS = {"tiny", "base", "small", "medium"}

app = FastAPI(title="Video Clipper AI Service", version="0.2.0")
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
        model = get_model(model_size)
        segments_iter, info = model.transcribe(
            str(target),
            language=req.language or None,
            beam_size=5,
            vad_filter=True,
            word_timestamps=True,
        )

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