import os
import sys
from pathlib import Path

if sys.platform == "win32":
    _nvidia_root = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if _nvidia_root.is_dir():
        for _bin_dir in _nvidia_root.glob("*/bin"):
            if _bin_dir.is_dir():
                os.add_dll_directory(str(_bin_dir))
                os.environ["PATH"] = (
                    str(_bin_dir) + os.pathsep + os.environ.get("PATH", "")
                )

import re
import subprocess
import time
from typing import Optional

import av
import ctranslate2
import numpy as np
from fastapi import FastAPI, HTTPException
from faster_whisper import WhisperModel
from pydantic import BaseModel, Field

from app.facecam import analyze_facecam_scenes, detect_facecam
from app.highlights import detect_highlights
from app.media_resolver import resolve_media_url

REPO_ROOT = Path(__file__).resolve().parents[3]
UPLOADS_DIR = (REPO_ROOT / "apps" / "api" / "uploads").resolve()
FFMPEG_BIN = os.getenv("FFMPEG_PATH", "ffmpeg")

HAS_CUDA = False
try:
    HAS_CUDA = ctranslate2.get_cuda_device_count() > 0
except Exception:
    HAS_CUDA = False

WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "cuda" if HAS_CUDA else "cpu")
WHISPER_COMPUTE_TYPE = os.getenv(
    "WHISPER_COMPUTE_TYPE",
    "float16" if WHISPER_DEVICE == "cuda" else "int8",
)
DEFAULT_MODEL = os.getenv(
    "WHISPER_MODEL",
    "large-v3-turbo" if WHISPER_DEVICE == "cuda" else "small",
)
WHISPER_CPU_THREADS = int(os.getenv("WHISPER_CPU_THREADS", str(os.cpu_count() or 4)))
WHISPER_BEAM_SIZE = int(
    os.getenv("WHISPER_BEAM_SIZE", "5" if WHISPER_DEVICE == "cuda" else "2")
)
UPGRADE_LEGACY_BASE = os.getenv("WHISPER_UPGRADE_BASE", "true").lower() == "true"

ALLOWED_MODELS = {
    "tiny",
    "base",
    "small",
    "medium",
    "large-v3",
    "large-v3-turbo",
    "turbo",
}

COMMON_HALLUCINATIONS = {
    "thank you",
    "thank you.",
    "thanks for watching",
    "thanks for watching.",
    "subscribe",
    "please subscribe",
    "you",
    "bye",
    "bye.",
    "mbc",
    "amara.org",
}

LAUGH_TEXT_RE = re.compile(
    r"(\b(ha){2,}h?\b|\b(he){2,}h?\b|\b(hi){2,}h?\b|\blaugh(ing|s|ter)?\b|\bhaha+\b|\bhehe+\b|\blol\b)",
    re.IGNORECASE,
)

app = FastAPI(title="Video Clipper AI Service", version="0.5.0")
_model_cache: dict[tuple[str, str, str], WhisperModel] = {}


def _resolve_model_size(requested: Optional[str], device: str) -> str:
    req = (requested or "").strip().lower()
    if not req or req in {"auto", "default"}:
        return DEFAULT_MODEL
    if req == "base" and device == "cuda" and UPGRADE_LEGACY_BASE:
        return DEFAULT_MODEL
    return req if req in ALLOWED_MODELS else DEFAULT_MODEL


def get_model(
    model_size: str,
    device: Optional[str] = None,
    compute_type: Optional[str] = None,
) -> tuple[WhisperModel, str, str, str]:
    dev = device or WHISPER_DEVICE
    ctype = compute_type or (
        WHISPER_COMPUTE_TYPE
        if dev == WHISPER_DEVICE
        else ("float16" if dev == "cuda" else "int8")
    )
    size = _resolve_model_size(model_size, dev)
    key = (size, dev, ctype)

    if key not in _model_cache:
        print(f"[whisper] Loading model={size} device={dev} compute={ctype}...")
        _model_cache[key] = WhisperModel(
            size,
            device=dev,
            compute_type=ctype,
            cpu_threads=WHISPER_CPU_THREADS,
        )
    return _model_cache[key], size, dev, ctype


def _count_audio_streams(file_path: str) -> int:
    try:
        with av.open(file_path) as container:
            return len(list(container.streams.audio))
    except Exception:
        return 1


def _decode_with_ffmpeg_vocal_norm(
    file_path: str, stream_count: int
) -> Optional[np.ndarray]:
    """
    Universal vocal pre-processing for transcription:
    1. Mixes all audio tracks
    2. Band-limits rumble/hiss (80Hz-8kHz)
    3. Compresses dynamic range via FFmpeg acompressor (lifts quiet/distant voices)
    4. Smoothly levels loudness with dynaudnorm
    """
    vocal_filter = (
        "highpass=f=80,lowpass=f=8000,"
        "acompressor=threshold=0.06:ratio=4:attack=5:release=60:makeup=2,"
        "dynaudnorm=f=150:g=15:p=0.92:m=12"
    )
    args = [FFMPEG_BIN, "-v", "error", "-i", file_path]

    if stream_count > 1:
        inputs = "".join(f"[0:a:{i}]" for i in range(stream_count))
        fc = f"{inputs}amix=inputs={stream_count}:duration=longest:normalize=0,{vocal_filter}[aout]"
        args += ["-filter_complex", fc, "-map", "[aout]"]
    else:
        args += ["-map", "0:a:0", "-af", vocal_filter]

    args += ["-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"]

    run_kwargs: dict = {"capture_output": True, "timeout": 120}
    if sys.platform == "win32" and hasattr(subprocess, "CREATE_NO_WINDOW"):
        run_kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW

    try:
        proc = subprocess.run(args, **run_kwargs)
        if proc.returncode != 0 or not proc.stdout:
            return None
        audio = np.frombuffer(proc.stdout, dtype=np.float32).copy()
        return np.nan_to_num(audio, nan=0.0, posinf=0.0, neginf=0.0)
    except Exception:
        return None


def _decode_mixed_audio_pyav(file_path: str) -> tuple[np.ndarray, int]:
    """Fallback PyAV multi-track mixer to 16kHz mono float32."""
    sample_rate = 16000
    tracks: list[np.ndarray] = []

    with av.open(file_path) as container:
        audio_streams = list(container.streams.audio)
        stream_count = len(audio_streams)
        if stream_count == 0:
            return np.zeros(0, dtype=np.float32), 0

        resamplers = {
            s.index: av.audio.resampler.AudioResampler(
                format="fltp", layout="mono", rate=sample_rate
            )
            for s in audio_streams
        }
        chunks_by_idx: dict[int, list[np.ndarray]] = {
            s.index: [] for s in audio_streams
        }

        for packet in container.demux(audio_streams):
            resampler = resamplers[packet.stream.index]
            target_chunks = chunks_by_idx[packet.stream.index]
            for frame in packet.decode():
                for resampled in resampler.resample(frame):
                    arr = resampled.to_ndarray()
                    if arr.size > 0:
                        target_chunks.append(arr.reshape(-1).astype(np.float32))

        for s in audio_streams:
            resampler = resamplers[s.index]
            target_chunks = chunks_by_idx[s.index]
            for resampled in resampler.resample(None):
                arr = resampled.to_ndarray()
                if arr.size > 0:
                    target_chunks.append(arr.reshape(-1).astype(np.float32))

        for s in audio_streams:
            chunks = chunks_by_idx[s.index]
            if chunks:
                track = np.concatenate(chunks)
                track = np.nan_to_num(track, nan=0.0, posinf=0.0, neginf=0.0)
                tracks.append(track)

    if not tracks:
        return np.zeros(0, dtype=np.float32), stream_count

    if len(tracks) == 1:
        mixed = tracks[0]
    else:
        max_len = max(len(t) for t in tracks)
        mixed = np.zeros(max_len, dtype=np.float32)
        active_tracks = 0
        for t in tracks:
            peak = float(np.max(np.abs(t))) if len(t) > 0 else 0.0
            if peak > 1e-5:
                mixed[: len(t)] += t / peak
                active_tracks += 1
        if active_tracks > 1:
            mixed /= float(active_tracks)

    mixed = np.nan_to_num(mixed, nan=0.0, posinf=0.0, neginf=0.0)
    peak = float(np.max(np.abs(mixed))) if len(mixed) > 0 else 0.0
    if peak > 1e-5:
        mixed = np.clip(mixed * (0.9 / peak), -1.0, 1.0)
    return mixed, stream_count


def _decode_mixed_audio_16k(file_path: str) -> tuple[np.ndarray, int, float, str]:
    stream_count = _count_audio_streams(file_path)
    if stream_count == 0:
        return np.zeros(0, dtype=np.float32), 0, 0.0, "none"

    audio = _decode_with_ffmpeg_vocal_norm(file_path, stream_count)
    method = "ffmpeg_acompressor_dynaudnorm"
    if audio is None or audio.size == 0:
        audio, stream_count = _decode_mixed_audio_pyav(file_path)
        method = "pyav_fallback"

    rms = float(np.sqrt(np.mean(audio**2))) if audio.size > 0 else 0.0
    return audio, stream_count, rms, method


def _split_words_on_pauses(words: list[dict], max_gap: float = 1.15) -> list[list[dict]]:
    """Split a Whisper segment if there is a long silence gap between words."""
    if not words:
        return []
    groups: list[list[dict]] = [[words[0]]]
    for w in words[1:]:
        prev_end = groups[-1][-1]["end"]
        if w["start"] - prev_end >= max_gap:
            groups.append([w])
        else:
            groups[-1].append(w)
    return groups


def _collect_segments(segments_iter, time_offset: float = 0.0) -> list[dict]:
    """
    Collects segments with strict word-level timestamp sanitization so captions
    never freeze across long silences, scene cuts, or speaker pauses.
    """
    segments: list[dict] = []
    seq = 1

    for seg in segments_iter:
        text = (seg.text or "").strip()
        if not text:
            continue

        seg_start = max(0.0, float(seg.start) + time_offset)
        seg_end = max(seg_start + 0.08, float(seg.end) + time_offset)

        words: list[dict] = []
        if seg.words:
            for w in seg.words:
                word_txt = (w.word or "").strip()
                if not word_txt:
                    continue
                ws = max(0.0, float(w.start) + time_offset)
                we = max(ws + 0.03, float(w.end) + time_offset)
                if we - ws > 2.2:
                    we = ws + 0.65
                words.append(
                    {
                        "word": word_txt,
                        "start": round(ws, 3),
                        "end": round(we, 3),
                        "probability": round(float(w.probability), 3),
                    }
                )

        no_speech_prob = float(getattr(seg, "no_speech_prob", 0.0) or 0.0)
        if words:
            avg_prob = sum(w["probability"] for w in words) / len(words)
            if no_speech_prob > 0.88 and avg_prob < 0.15:
                continue

            for group in _split_words_on_pauses(words, max_gap=1.15):
                g_start = max(0.0, group[0]["start"])
                g_end = max(g_start + 0.12, group[-1]["end"])
                g_end = min(seg_end, g_end + 0.16)
                g_text = " ".join(w["word"] for w in group).strip()
                if not g_text:
                    continue

                segments.append(
                    {
                        "id": f"seg_{seq:04d}",
                        "start": round(g_start, 3),
                        "end": round(g_end, 3),
                        "text": g_text,
                        "words": group,
                    }
                )
                seq += 1
        else:
            word_count = len(text.split())
            max_reasonable = max(2.0, word_count * 1.1)
            clamped_end = min(seg_end, seg_start + max_reasonable)
            segments.append(
                {
                    "id": f"seg_{seq:04d}",
                    "start": round(seg_start, 3),
                    "end": round(max(seg_start + 0.12, clamped_end), 3),
                    "text": text,
                    "words": [],
                }
            )
            seq += 1

    segments.sort(key=lambda s: s["start"])
    for i in range(len(segments) - 1):
        nxt_start = segments[i + 1]["start"]
        if segments[i]["end"] > nxt_start:
            segments[i]["end"] = round(max(segments[i]["start"] + 0.08, nxt_start), 3)

    return segments


def _classify_non_lexical_vocal(
    audio_slice: np.ndarray, sr: int = 16000, hint_text: str = ""
) -> str:
    """
    Distinguishes laughter bursts vs gibberish/mumbled vocalizations using
    amplitude-envelope modulation rate (laughter pulses at ~3-9 Hz with crisp
    peaks) plus optional Whisper text hints.
    """
    if hint_text and LAUGH_TEXT_RE.search(hint_text):
        return "[Laughing]"

    if audio_slice.size < int(sr * 0.35):
        return "[Gibberish]"

    hop = int(sr * 0.025)  # 25ms -> 40 Hz envelope rate
    n_frames = len(audio_slice) // hop
    if n_frames < 12:
        return "[Gibberish]"

    frames = audio_slice[: n_frames * hop].reshape(n_frames, hop)
    env = np.sqrt(np.mean(frames**2, axis=1) + 1e-12)
    env_mean = float(np.mean(env))
    if env_mean < 1e-4:
        return "[Gibberish]"

    env_norm = env - env_mean
    # Modulation spectrum of the amplitude envelope
    mod_spec = np.abs(np.fft.rfft(env_norm)) ** 2
    mod_freqs = np.fft.rfftfreq(len(env_norm), d=0.025)
    total_mod = float(np.sum(mod_spec[1:]) + 1e-12)
    laugh_band = float(
        np.sum(mod_spec[(mod_freqs >= 3.0) & (mod_freqs <= 9.0)])
    )
    laugh_mod_ratio = laugh_band / total_mod

    # Count distinct rhythmic pulses (peaks above 1.15x mean)
    peaks = 0
    for i in range(1, len(env) - 1):
        if env[i] > env[i - 1] and env[i] >= env[i + 1] and env[i] > env_mean * 1.15:
            peaks += 1
    dur_sec = len(audio_slice) / float(sr)
    peak_rate = peaks / max(0.25, dur_sec)

    # Laughter: rhythmic 3-9 Hz pulses with clear bursty modulation
    if laugh_mod_ratio >= 0.36 and 2.2 <= peak_rate <= 10.5:
        return "[Laughing]"

    return "[Gibberish]"


def _find_audible_vocal_islands(
    audio_waveform: np.ndarray,
    existing_segments: list[dict],
    sr: int = 16000,
) -> list[tuple[float, float, float, float]]:
    """
    Scans uncovered gaps between Pass-1 captions to find audible human vocal bursts
    (missed speech, laughter, or gibberish) using vocal-band (220-3400 Hz) energy.
    Returns list of (start_sec, end_sec, peak_rms, mean_vocal_ratio).
    """
    audio_dur = len(audio_waveform) / float(sr)
    if audio_dur < 0.8:
        return []

    frame_len = int(sr * 0.05)  # 50ms
    n_frames = len(audio_waveform) // frame_len
    if n_frames < 8:
        return []

    mat = audio_waveform[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms = np.sqrt(np.mean(mat**2, axis=1) + 1e-12)

    spec = np.abs(np.fft.rfft(mat, axis=1)) ** 2
    freqs = np.fft.rfftfreq(frame_len, d=1.0 / sr)
    vocal_mask = (freqs >= 220.0) & (freqs <= 3400.0)
    total_e = np.sum(spec, axis=1) + 1e-12
    vocal_ratio = np.sum(spec[:, vocal_mask], axis=1) / total_e

    noise_floor = float(np.percentile(rms, 20))
    active_thresh = max(0.055, min(0.22, noise_floor * 2.1))

    # Build uncovered gaps >= 0.75s
    gaps: list[tuple[float, float]] = []
    cursor = 0.0
    for seg in existing_segments:
        s_start = max(0.0, float(seg["start"]))
        s_end = min(audio_dur, float(seg["end"]))
        if s_start - cursor >= 0.75:
            gaps.append((cursor, s_start))
        cursor = max(cursor, s_end)
    if audio_dur - cursor >= 0.75:
        gaps.append((cursor, audio_dur))

    islands: list[tuple[float, float, float, float]] = []
    for g_start, g_end in gaps:
        f0 = max(0, int(g_start / 0.05))
        f1 = min(n_frames, int(g_end / 0.05))
        if f1 - f0 < 9:
            continue

        active = (rms[f0:f1] >= active_thresh) & (vocal_ratio[f0:f1] >= 0.44)
        idx = 0
        m = len(active)
        while idx < m:
            if not active[idx]:
                idx += 1
                continue
            start_i = idx
            last_true = idx
            while idx < m:
                if active[idx]:
                    last_true = idx
                    idx += 1
                elif idx - last_true <= 5:  # bridge dips <= 0.25s
                    idx += 1
                else:
                    break

            span_frames = last_true - start_i + 1
            if span_frames >= 9:  # >= 0.45s
                a_f = f0 + start_i
                b_f = f0 + last_true + 1
                isl_start = round(max(g_start, a_f * 0.05), 3)
                isl_end = round(min(g_end, b_f * 0.05), 3)
                if isl_end - isl_start >= 0.45:
                    isl_peak = float(np.max(rms[a_f:b_f]))
                    isl_vr = float(np.mean(vocal_ratio[a_f:b_f]))
                    islands.append((isl_start, isl_end, isl_peak, isl_vr))

    # Cap to the 24 strongest vocal gaps so long music videos stay fast
    if len(islands) > 24:
        islands.sort(key=lambda x: (x[2] * x[3], x[1] - x[0]), reverse=True)
        islands = sorted(islands[:24], key=lambda x: x[0])

    return islands


def _is_likely_hallucination(text: str, avg_prob: float) -> bool:
    clean = re.sub(r"\s+", " ", text.strip().lower())
    if not clean:
        return True
    if clean in COMMON_HALLUCINATIONS and avg_prob < 0.65:
        return True
    # Single repeated word/token spam like "yeah yeah yeah yeah" with low confidence
    tokens = clean.split()
    if len(tokens) >= 4 and len(set(tokens)) == 1 and avg_prob < 0.55:
        return True
    return False


def _recover_missed_vocal_gaps(
    model: WhisperModel,
    audio_waveform: np.ndarray,
    existing_segments: list[dict],
    requested_lang: Optional[str],
    device: str,
) -> tuple[list[dict], int, int]:
    """
    Recovers audible speech missed by Pass 1 AND labels non-lexical vocal bursts
    as [Laughing] or [Gibberish].
    Returns (merged_segments, recovered_speech_count, vocal_tag_count).
    """
    sr = 16000
    islands = _find_audible_vocal_islands(audio_waveform, existing_segments, sr=sr)
    if not islands:
        return existing_segments, 0, 0

    added: list[dict] = []
    speech_recovered = 0
    tags_added = 0

    beam = 2 if device == "cuda" else 1

    for isl_start, isl_end, isl_peak, isl_vr in islands:
        pad = 0.14
        slice_start = max(0.0, isl_start - pad)
        slice_end = min(len(audio_waveform) / float(sr), isl_end + pad)
        s0 = int(slice_start * sr)
        s1 = int(slice_end * sr)
        slice_audio = audio_waveform[s0:s1]
        if slice_audio.size < int(sr * 0.35):
            continue

        # Targeted no-VAD re-transcription of the missed vocal burst
        try:
            seg_iter, _ = model.transcribe(
                slice_audio,
                language=requested_lang,
                beam_size=beam,
                best_of=1,
                temperature=(0.0, 0.3, 0.6),
                vad_filter=False,
                condition_on_previous_text=False,
                no_speech_threshold=None,
                log_prob_threshold=None,
                compression_ratio_threshold=2.8,
                word_timestamps=True,
            )
            recovered = _collect_segments(seg_iter, time_offset=slice_start)
        except Exception:
            recovered = []

        valid_speech: list[dict] = []
        hint_texts: list[str] = []

        for rseg in recovered:
            r_start = max(isl_start, float(rseg["start"]))
            r_end = min(isl_end, float(rseg["end"]))
            if r_end <= r_start + 0.08:
                continue
            r_text = (rseg.get("text") or "").strip()
            hint_texts.append(r_text)

            r_words = [
                {
                    **w,
                    "start": round(max(r_start, min(r_end, float(w["start"]))), 3),
                    "end": round(max(r_start, min(r_end, float(w["end"]))), 3),
                }
                for w in (rseg.get("words") or [])
            ]
            avg_prob = (
                sum(float(w.get("probability", 0.5)) for w in r_words) / len(r_words)
                if r_words
                else 0.4
            )

            # Treat explicit laughter text as [Laughing]
            if LAUGH_TEXT_RE.search(r_text) and len(r_text.split()) <= 4:
                continue

            if not _is_likely_hallucination(r_text, avg_prob) and avg_prob >= 0.24:
                valid_speech.append(
                    {
                        "id": "rec",
                        "start": round(r_start, 3),
                        "end": round(r_end, 3),
                        "text": r_text,
                        "words": r_words,
                    }
                )

        if valid_speech:
            added.extend(valid_speech)
            speech_recovered += len(valid_speech)
            continue

        # No clean lexical words decoded — check if this is audible laughter or gibberish
        raw_hint = " ".join(hint_texts).strip()
        is_strong_vocal = (
            isl_peak >= 0.11 and isl_vr >= 0.52 and (isl_end - isl_start) >= 0.55
        )
        if is_strong_vocal or LAUGH_TEXT_RE.search(raw_hint):
            core_s0 = int(isl_start * sr)
            core_s1 = int(isl_end * sr)
            tag = _classify_non_lexical_vocal(
                audio_waveform[core_s0:core_s1], sr=sr, hint_text=raw_hint
            )
            added.append(
                {
                    "id": "tag",
                    "start": round(isl_start, 3),
                    "end": round(isl_end, 3),
                    "text": tag,
                    "words": [
                        {
                            "word": tag,
                            "start": round(isl_start, 3),
                            "end": round(isl_end, 3),
                            "probability": 0.85,
                        }
                    ],
                }
            )
            tags_added += 1

    if not added:
        return existing_segments, 0, 0

    merged = sorted([*existing_segments, *added], key=lambda s: float(s["start"]))
    for i in range(len(merged) - 1):
        nxt_start = float(merged[i + 1]["start"])
        if float(merged[i]["end"]) > nxt_start:
            merged[i]["end"] = round(max(float(merged[i]["start"]) + 0.08, nxt_start), 3)
    for idx, seg in enumerate(merged, start=1):
        seg["id"] = f"seg_{idx:04d}"

    return merged, speech_recovered, tags_added


def _is_cuda_runtime_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "cublas",
            "cudnn",
            "cuda",
            "curand",
            "cufft",
            "dll",
            "out of memory",
        )
    )


def _run_whisper_passes(
    model: WhisperModel,
    audio_waveform: np.ndarray,
    requested_lang: Optional[str],
    device: str,
) -> tuple[list[dict], object, int, int, int]:
    beam = WHISPER_BEAM_SIZE if device == "cuda" else max(1, min(WHISPER_BEAM_SIZE, 2))
    best_of = 5 if device == "cuda" else 1

    common_kwargs = {
        "language": requested_lang,
        "beam_size": beam,
        "best_of": best_of,
        "temperature": (0.0, 0.2, 0.4, 0.6, 0.8),
        "compression_ratio_threshold": 2.8,
        "log_prob_threshold": -1.6,
        "no_speech_threshold": 0.82,
        "condition_on_previous_text": False,
        "word_timestamps": True,
    }

    # Pass 1: Sensitive VAD paired with compressed + normalized vocal audio
    segments_iter, info = model.transcribe(
        audio_waveform,
        vad_filter=True,
        vad_parameters={
            "threshold": 0.22,
            "min_speech_duration_ms": 80,
            "min_silence_duration_ms": 300,
            "speech_pad_ms": 350,
        },
        **common_kwargs,
    )
    segments = _collect_segments(segments_iter)
    pass_used = 1

    # Pass 2 fallback if VAD filtered too aggressively
    if len(segments) == 0:
        segments_iter, info = model.transcribe(
            audio_waveform,
            vad_filter=False,
            **common_kwargs,
        )
        segments = _collect_segments(segments_iter)
        pass_used = 2

    # Pass 3: Recover any missed audible speech + tag [Laughing] / [Gibberish] gaps
    segments, recovered_cnt, tag_cnt = _recover_missed_vocal_gaps(
        model, audio_waveform, segments, requested_lang, device
    )

    return segments, info, pass_used, recovered_cnt, tag_cnt


def _resolve_upload_path(file_path: str) -> Path:
    try:
        target = Path(file_path).resolve()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid filePath: {exc}")

    if not target.is_relative_to(UPLOADS_DIR):
        raise HTTPException(
            status_code=403,
            detail="Access denied: filePath must be inside apps/api/uploads.",
        )

    if not target.is_file():
        raise HTTPException(status_code=404, detail="Source media file not found.")

    return target


class TranscribeRequest(BaseModel):
    filePath: str = Field(..., min_length=1)
    language: Optional[str] = None
    modelSize: str = Field(default=DEFAULT_MODEL)


class SegmentInput(BaseModel):
    start: float
    end: float
    text: str


class ExcludeRangeInput(BaseModel):
    start: float
    end: float


class HighlightsRequest(BaseModel):
    filePath: str = Field(..., min_length=1)
    segments: list[SegmentInput] = Field(default_factory=list)
    targetDuration: float = Field(default=25.0, ge=5.0, le=120.0)
    minDuration: float = Field(default=10.0, ge=3.0, le=90.0)
    maxDuration: float = Field(default=45.0, ge=8.0, le=180.0)
    maxHighlights: int = Field(default=5, ge=1, le=12)
    excludeRanges: list[ExcludeRangeInput] = Field(default_factory=list)
    variation: int = Field(default=0, ge=0, le=100)


class ResolveMediaRequest(BaseModel):
    url: str = Field(..., min_length=4)


class FacecamDetectRequest(BaseModel):
    filePath: str = Field(..., min_length=1)


class FacecamAnalyzeScenesRequest(BaseModel):
    filePath: str = Field(..., min_length=1)
    startTime: Optional[float] = None
    endTime: Optional[float] = None


@app.get("/health")
def health():
    return {
        "status": "ok",
        "cudaDetected": HAS_CUDA,
        "defaultModel": DEFAULT_MODEL,
        "device": WHISPER_DEVICE,
        "computeType": WHISPER_COMPUTE_TYPE,
        "cpuThreads": WHISPER_CPU_THREADS,
        "beamSize": WHISPER_BEAM_SIZE,
        "loadedModels": [f"{s}:{d}:{c}" for (s, d, c) in _model_cache.keys()],
    }


@app.post("/transcribe")
def transcribe(req: TranscribeRequest):
    t0 = time.perf_counter()
    target = _resolve_upload_path(req.filePath)
    requested_lang = (req.language or "").strip() or None

    try:
        audio_waveform, stream_count, rms, decode_method = _decode_mixed_audio_16k(
            str(target)
        )
        audio_dur = len(audio_waveform) / 16000.0
        t_decode = time.perf_counter() - t0

        if audio_waveform.size == 0 or rms < 1e-6:
            print(
                f"[transcribe] file={target.name} dur={audio_dur:.1f}s streams={stream_count} "
                f"rms={rms:.6f} -> silent audio"
            )
            return {
                "language": requested_lang or "en",
                "languageProbability": 0.0,
                "duration": 0.0,
                "modelSize": _resolve_model_size(req.modelSize, WHISPER_DEVICE),
                "segments": [],
            }

        model, model_size, active_device, active_compute = get_model(req.modelSize)

        try:
            segments, info, pass_used, rec_cnt, tag_cnt = _run_whisper_passes(
                model, audio_waveform, requested_lang, active_device
            )
        except RuntimeError as rt_err:
            if active_device == "cuda" and _is_cuda_runtime_error(rt_err):
                print(
                    f"[transcribe] CUDA runtime error ({rt_err}). "
                    "Falling back to CPU int8."
                )
                fallback_model, model_size, active_device, active_compute = get_model(
                    "small", device="cpu", compute_type="int8"
                )
                segments, info, pass_used, rec_cnt, tag_cnt = _run_whisper_passes(
                    fallback_model, audio_waveform, requested_lang, active_device
                )
            else:
                raise

        total_elapsed = time.perf_counter() - t0
        print(
            f"[transcribe] file={target.name} dur={audio_dur:.1f}s decode={t_decode:.2f}s "
            f"({decode_method}) total={total_elapsed:.2f}s model={model_size} "
            f"dev={active_device}/{active_compute} pass={pass_used} "
            f"recovered={rec_cnt} vocalTags={tag_cnt} lang={info.language} final={len(segments)}"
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
    target = _resolve_upload_path(req.filePath)
    try:
        return detect_highlights(
            file_path=str(target),
            segments=[s.model_dump() for s in req.segments],
            target_duration=req.targetDuration,
            min_duration=req.minDuration,
            max_duration=req.maxDuration,
            max_highlights=req.maxHighlights,
            exclude_ranges=[r.model_dump() for r in req.excludeRanges],
            variation=req.variation,
        )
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


@app.post("/facecam/detect")
def facecam_detect(req: FacecamDetectRequest):
    target = _resolve_upload_path(req.filePath)
    try:
        return detect_facecam(str(target))
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Facecam detection failed: {exc}"
        )


@app.post("/facecam/analyze-scenes")
def facecam_analyze_scenes(req: FacecamAnalyzeScenesRequest):
    t0 = time.perf_counter()
    target = _resolve_upload_path(req.filePath)
    try:
        result = analyze_facecam_scenes(
            str(target),
            start_time=req.startTime,
            end_time=req.endTime,
        )
        elapsed = time.perf_counter() - t0
        fc_count = sum(1 for s in result.get("scenes", []) if s.get("hasFacecam"))
        print(
            f"[facecam/scenes] file={target.name} elapsed={elapsed:.2f}s "
            f"sceneDet={result.get('sceneDetector')} faceDet={result.get('detector')} "
            f"totalScenes={len(result.get('scenes', []))} overlayFacecams={fc_count}"
        )
        return result
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Scene facecam analysis failed: {exc}"
        )