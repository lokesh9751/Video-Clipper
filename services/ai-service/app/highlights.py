import math
import re
from pathlib import Path
from typing import Any, Optional

HOOK_PATTERNS = [
    re.compile(
        r"\b(why|how|what if|secret|mistake|never|always|actually|truth|stop|wait|look|crazy|insane|biggest|best|worst|problem|finally|nobody|everyone|bro|bhai|kya|kaise|dekho|suno)\b",
        re.I,
    ),
    re.compile(
        r"^\s*(so|here'?s|this is|you need|don'?t|do not|imagine|let me|listen|watch|omg|wtf|no way)\b",
        re.I,
    ),
]

EMPHASIS_WORDS = {
    "literally", "actually", "insane", "crazy", "massive", "huge", "dead",
    "bro", "wait", "no", "way", "never", "always", "impossible", "finally",
    "clutch", "perfect", "broken", "wild", "serious", "amazing", "terrible",
    "laughing", "omg", "wtf", "bhai", "pagal", "khatarnak",
}


def _extract_audio_rms_buckets(
    file_path: str, bucket_sec: float = 0.5
) -> Optional[list[float]]:
    """Computes normalized per-bucket RMS audio energy (0.0 - 1.0) using PyAV."""
    try:
        import av
        import numpy as np

        sample_rate = 8000
        samples_per_bucket = max(1, int(sample_rate * bucket_sec))
        resampler = av.audio.resampler.AudioResampler(
            format="fltp", layout="mono", rate=sample_rate
        )

        chunks: list[np.ndarray] = []
        with av.open(str(file_path)) as container:
            audio_stream = next(
                (s for s in container.streams if s.type == "audio"), None
            )
            if audio_stream is None:
                return None

            for frame in container.decode(audio_stream):
                resampled = resampler.resample(frame)
                if not isinstance(resampled, list):
                    resampled = [resampled]
                for rf in resampled:
                    arr = rf.to_ndarray()
                    if arr.ndim > 1:
                        arr = arr[0]
                    chunks.append(arr.astype(np.float32, copy=False))

        if not chunks:
            return None

        signal = np.concatenate(chunks)
        total_buckets = max(1, math.ceil(len(signal) / samples_per_bucket))
        rms_values: list[float] = []
        for idx in range(total_buckets):
            part = signal[idx * samples_per_bucket : (idx + 1) * samples_per_bucket]
            if len(part) == 0:
                rms_values.append(0.0)
            else:
                rms_values.append(float(np.sqrt(np.mean(part * part))))

        peak = max(rms_values) if rms_values else 0.0
        if peak <= 1e-6:
            return [0.0 for _ in rms_values]

        return [min(1.0, v / peak) for v in rms_values]
    except Exception:
        return None


def _window_audio_score(
    rms_buckets: Optional[list[float]],
    start: float,
    end: float,
    bucket_sec: float = 0.5,
) -> Optional[float]:
    if not rms_buckets:
        return None
    i0 = max(0, int(math.floor(start / bucket_sec)))
    i1 = min(len(rms_buckets), int(math.ceil(end / bucket_sec)))
    if i1 <= i0:
        return None

    window = rms_buckets[i0:i1]
    mean_val = sum(window) / len(window)
    peak_val = max(window)
    variance = sum((x - mean_val) ** 2 for x in window) / len(window)
    contrast = math.sqrt(variance)

    # Reward sudden reaction spikes (screams, laughter, clutch moments)
    spike_ratio = peak_val / max(0.05, mean_val)
    spike_bonus = min(0.22, max(0.0, (spike_ratio - 1.35) * 0.14))

    raw = (
        (0.35 * mean_val)
        + (0.35 * peak_val)
        + (0.20 * min(1.0, contrast * 3.2))
        + spike_bonus
    )
    return max(0.0, min(100.0, raw * 100.0))


def _generate_title(text: str, index: int) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return f"Highlight #{index}"

    first_sentence = re.split(r"(?<=[.!?])\s+", cleaned)[0]
    words = first_sentence.split(" ")
    title = " ".join(words[:8]).strip(" ,;:-")
    if len(words) > 8:
        title += "..."
    if len(title) > 54:
        title = title[:51].rstrip(" ,;:-") + "..."
    return title or f"Highlight #{index}"


def _score_candidate(
    window_segs: list[dict[str, Any]],
    start: float,
    end: float,
    target_duration: float,
    rms_buckets: Optional[list[float]],
) -> dict[str, Any]:
    duration = max(0.1, end - start)
    texts = [
        str(s.get("text", "")).strip()
        for s in window_segs
        if str(s.get("text", "")).strip()
    ]
    full_text = " ".join(texts)
    words = re.findall(r"[A-Za-z0-9']+", full_text)
    word_count = len(words)
    wps = word_count / duration

    # 1. Hook score
    opening_text = " ".join(texts[:2])
    hook = 40.0
    if "?" in opening_text:
        hook += 22.0
    if "!" in opening_text:
        hook += 14.0
    hook_hits = sum(1 for pat in HOOK_PATTERNS if pat.search(opening_text))
    hook += min(24.0, hook_hits * 12.0)
    if len(opening_text.split()) >= 5:
        hook += 6.0
    hook_score = max(0.0, min(100.0, hook))

    # 2. Pacing score
    spoken_time = sum(
        max(0.0, float(s.get("end", 0)) - float(s.get("start", 0)))
        for s in window_segs
    )
    speech_ratio = min(1.0, spoken_time / duration)
    wps_distance = abs(wps - 2.8)
    wps_component = max(0.0, 1.0 - (wps_distance / 2.8))
    pacing_score = max(
        0.0,
        min(100.0, (0.58 * wps_component + 0.42 * speech_ratio) * 100.0),
    )

    # 3. Energy score (audio spikes + laughter/reactions + emphasis)
    lower_words = [w.lower() for w in words]
    emphasis_hits = sum(1 for w in lower_words if w in EMPHASIS_WORDS)
    laugh_hits = full_text.lower().count("[laughing]")
    exclamations = full_text.count("!")
    questions = full_text.count("?")
    text_energy = min(
        100.0,
        34.0
        + emphasis_hits * 11.0
        + laugh_hits * 18.0
        + exclamations * 14.0
        + questions * 8.0,
    )

    audio_energy = _window_audio_score(rms_buckets, start, end)
    if audio_energy is not None:
        energy_score = (0.68 * audio_energy) + (0.32 * text_energy)
    else:
        energy_score = text_energy

    # 4. Completeness score
    ends_cleanly = bool(re.search(r"[.!?][\"'\)]?$", full_text))
    starts_cleanly = bool(re.match(r"^[A-Z0-9\"'\[]", full_text))
    dur_diff = abs(duration - target_duration)
    dur_fit = max(0.0, 1.0 - (dur_diff / max(10.0, target_duration)))
    completeness_score = max(
        0.0,
        min(
            100.0,
            (45.0 * dur_fit)
            + (35.0 if ends_cleanly else 15.0)
            + (20.0 if starts_cleanly else 8.0),
        ),
    )

    total_score = round(
        0.28 * hook_score
        + 0.30 * energy_score
        + 0.24 * pacing_score
        + 0.18 * completeness_score
    )

    reasons: list[str] = []
    if laugh_hits > 0:
        reasons.append("Funny / reaction moment")
    if energy_score >= 66:
        reasons.append("High vocal energy")
    if hook_score >= 66:
        reasons.append("Strong opening hook")
    if pacing_score >= 68:
        reasons.append("Tight pacing")
    if ends_cleanly and len(reasons) < 3:
        reasons.append("Clean ending")
    if not reasons:
        reasons.append("Engaging speech segment")

    snippet = (
        full_text if len(full_text) <= 220 else full_text[:217].rstrip() + "..."
    )

    return {
        "start": round(start, 3),
        "end": round(end, 3),
        "duration": round(duration, 3),
        "score": int(max(1, min(99, total_score))),
        "breakdown": {
            "hook": round(hook_score),
            "energy": round(energy_score),
            "pacing": round(pacing_score),
            "completeness": round(completeness_score),
        },
        "reasons": reasons[:3],
        "transcriptSnippet": snippet,
    }


def _overlap_ratio(a: dict[str, Any], b: dict[str, Any]) -> float:
    inter = max(0.0, min(a["end"], b["end"]) - max(a["start"], b["start"]))
    if inter <= 0.0:
        return 0.0
    shorter = min(a["end"] - a["start"], b["end"] - b["start"])
    return inter / max(0.1, shorter)


def detect_highlights(
    file_path: str,
    segments: list[dict[str, Any]],
    target_duration: float = 25.0,
    min_duration: float = 10.0,
    max_duration: float = 45.0,
    max_highlights: int = 5,
    exclude_ranges: Optional[list[dict[str, float]]] = None,
    variation: int = 0,
) -> dict[str, Any]:
    clean_segs = sorted(
        [
            {
                "start": float(s["start"]),
                "end": float(s["end"]),
                "text": str(s.get("text", "")).strip(),
            }
            for s in segments
            if str(s.get("text", "")).strip()
            and float(s.get("end", 0)) > float(s.get("start", 0))
        ],
        key=lambda s: s["start"],
    )

    if not clean_segs:
        return {
            "audioAnalyzed": False,
            "highlights": [],
        }

    rms_buckets = (
        _extract_audio_rms_buckets(file_path)
        if file_path and Path(file_path).is_file()
        else None
    )

    total_span = clean_segs[-1]["end"] - clean_segs[0]["start"]
    eff_min = min(min_duration, max(3.0, total_span * 0.45))
    eff_max = max(eff_min + 2.0, max_duration)
    eff_target = max(eff_min, min(eff_max, target_duration))

    candidates: list[dict[str, Any]] = []
    n = len(clean_segs)

    for i in range(n):
        start = clean_segs[i]["start"]
        for j in range(i, n):
            end = clean_segs[j]["end"]
            dur = end - start
            if dur < eff_min:
                continue
            if dur > eff_max:
                break
            candidates.append(
                _score_candidate(
                    clean_segs[i : j + 1],
                    start,
                    end,
                    eff_target,
                    rms_buckets,
                )
            )

    if not candidates:
        candidates.append(
            _score_candidate(
                clean_segs,
                clean_segs[0]["start"],
                clean_segs[-1]["end"],
                eff_target,
                rms_buckets,
            )
        )

    excluded = [
        {"start": float(r["start"]), "end": float(r["end"])}
        for r in (exclude_ranges or [])
        if r and float(r.get("end", 0)) > float(r.get("start", 0))
    ]

    # Rank fresh non-overlapping candidates first when Re-Analyze is triggered
    def _rank_key(c: dict[str, Any]):
        overlaps_prev = any(_overlap_ratio(c, ex) > 0.40 for ex in excluded)
        novelty_penalty = 28.0 if overlaps_prev else 0.0
        # Slight deterministic variation tie-breaker on repeated regenerations
        var_nudge = (
            (((int(c["start"] * 10) + variation * 7) % 5) - 2) * 0.6
            if variation > 0
            else 0.0
        )
        effective_score = c["score"] - novelty_penalty + var_nudge
        return (effective_score, -abs(c["duration"] - eff_target))

    candidates.sort(key=_rank_key, reverse=True)

    selected: list[dict[str, Any]] = []
    for cand in candidates:
        if len(selected) >= max_highlights:
            break
        if any(_overlap_ratio(cand, existing) > 0.25 for existing in selected):
            continue
        selected.append(cand)

    selected.sort(key=lambda c: c["score"], reverse=True)
    highlights = []
    for idx, item in enumerate(selected, start=1):
        highlights.append(
            {
                "id": f"hl_{idx:02d}_{int(item['start'] * 100)}_v{variation}",
                "title": _generate_title(item["transcriptSnippet"], idx),
                **item,
            }
        )

    return {
        "audioAnalyzed": rms_buckets is not None,
        "highlights": highlights,
    }