from pathlib import Path
from typing import Optional
import urllib.request

import av
import numpy as np

try:
    import cv2  # type: ignore
except Exception:
    cv2 = None

try:
    from scenedetect import ContentDetector, SceneManager, open_video  # type: ignore
except Exception:
    ContentDetector = None
    SceneManager = None
    open_video = None

MODELS_DIR = Path(__file__).resolve().parents[1] / ".models"
YUNET_FILENAME = "face_detection_yunet_2023mar.onnx"
YUNET_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    "face_detection_yunet/face_detection_yunet_2023mar.onnx"
)

_yunet_path_checked = False
_yunet_model_path: Optional[str] = None


def _safe_enable_threading(stream) -> None:
    """Safely enables multi-threaded decode across all PyAV versions (av 11–18+)."""
    try:
        if hasattr(stream, "codec_context") and stream.codec_context is not None:
            stream.codec_context.thread_type = "AUTO"
    except Exception:
        pass


def _ensure_yunet_model() -> Optional[str]:
    """Lazily fetches the ~230KB OpenCV YuNet ONNX face detector once."""
    global _yunet_path_checked, _yunet_model_path
    if _yunet_path_checked:
        return _yunet_model_path

    _yunet_path_checked = True
    try:
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        target = MODELS_DIR / YUNET_FILENAME
        if not target.is_file() or target.stat().st_size < 50_000:
            req = urllib.request.Request(
                YUNET_URL, headers={"User-Agent": "VideoClipper-AI/1.0"}
            )
            with urllib.request.urlopen(req, timeout=6) as resp:
                data = resp.read()
                if len(data) > 50_000:
                    target.write_bytes(data)
        if target.is_file() and target.stat().st_size > 50_000:
            _yunet_model_path = str(target)
    except Exception:
        _yunet_model_path = None

    return _yunet_model_path


def _clamp_box(
    x: float,
    y: float,
    w: float,
    h: float,
    min_w: float = 0.12,
    max_w: float = 0.85,
    min_h: float = 0.14,
    max_h: float = 0.85,
) -> dict:
    w = float(max(min_w, min(max_w, w)))
    h = float(max(min_h, min(max_h, h)))
    x = float(max(0.0, min(1.0 - w, x)))
    y = float(max(0.0, min(1.0 - h, y)))

    if x < 0.025:
        x = 0.0
    if y < 0.025:
        y = 0.0
    if 1.0 - (x + w) < 0.025:
        w = 1.0 - x
    if 1.0 - (y + h) < 0.025:
        h = 1.0 - y

    return {
        "x": round(x, 4),
        "y": round(y, 4),
        "w": round(w, 4),
        "h": round(h, 4),
    }


def _boxes_iou(a: dict, b: dict) -> float:
    ax1, ay1 = float(a["x"]), float(a["y"])
    ax2, ay2 = ax1 + float(a["w"]), ay1 + float(a["h"])
    bx1, by1 = float(b["x"]), float(b["y"])
    bx2, by2 = bx1 + float(b["w"]), by1 + float(b["h"])

    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    union = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - inter
    return inter / max(1e-6, union)


def _get_video_meta(file_path: str) -> tuple[int, int, float]:
    src_w, src_h, duration_sec = 1920, 1080, 0.0
    with av.open(file_path) as container:
        if not container.streams.video:
            return src_w, src_h, duration_sec
        stream = container.streams.video[0]
        src_w = int(stream.width or 1920)
        src_h = int(stream.height or 1080)
        if container.duration:
            duration_sec = float(container.duration / av.time_base)
        elif stream.duration and stream.time_base:
            duration_sec = float(stream.duration * stream.time_base)
    return src_w, src_h, max(0.0, duration_sec)


def _detect_scene_cuts_pyscenedetect(
    file_path: str, duration_sec: float
) -> Optional[list[tuple[float, float]]]:
    if open_video is None or SceneManager is None or ContentDetector is None:
        return None
    try:
        video = open_video(file_path)
        manager = SceneManager()
        manager.add_detector(ContentDetector(threshold=24.0, min_scene_len=10))
        manager.detect_scenes(video, show_progress=False)
        raw_scenes = manager.get_scene_list()
        if not raw_scenes:
            return [(0.0, round(duration_sec, 3))]

        cuts: list[tuple[float, float]] = []
        for s_start, s_end in raw_scenes:
            st = max(0.0, float(s_start.get_seconds()))
            en = min(duration_sec, float(s_end.get_seconds()))
            if en > st + 0.05:
                cuts.append((round(st, 3), round(en, 3)))
        return cuts or [(0.0, round(duration_sec, 3))]
    except Exception:
        return None


def _detect_scene_cuts_pyav(
    file_path: str, duration_sec: float
) -> list[tuple[float, float]]:
    """Fast built-in shot-cut detector using downsampled RGB frame differences."""
    if duration_sec <= 1.2:
        return [(0.0, round(max(0.1, duration_sec), 3))]

    step_sec = 0.25
    timestamps = np.arange(0.0, duration_sec, step_sec)
    prev_thumb: Optional[np.ndarray] = None
    cut_points: list[float] = [0.0]

    try:
        with av.open(file_path) as container:
            if not container.streams.video:
                return [(0.0, round(duration_sec, 3))]
            stream = container.streams.video[0]
            _safe_enable_threading(stream)

            for t in timestamps:
                try:
                    container.seek(
                        int(float(t) * av.time_base), any_frame=False, backward=True
                    )
                    for frame in container.decode(stream):
                        rgb = frame.to_ndarray(format="rgb24")
                        h, w = rgb.shape[:2]
                        thumb = rgb[:: max(1, h // 54), :: max(1, w // 96), :].astype(
                            np.float32
                        )
                        if prev_thumb is not None and thumb.shape == prev_thumb.shape:
                            diff = float(np.mean(np.abs(thumb - prev_thumb)))
                            if diff > 30.0 and (float(t) - cut_points[-1]) >= 0.65:
                                cut_points.append(round(float(t), 3))
                        prev_thumb = thumb
                        break
                except Exception:
                    continue
    except Exception:
        return [(0.0, round(duration_sec, 3))]

    cut_points.append(round(duration_sec, 3))
    scenes: list[tuple[float, float]] = []
    for i in range(len(cut_points) - 1):
        st, en = cut_points[i], cut_points[i + 1]
        if en > st + 0.05:
            scenes.append((st, en))
    return scenes or [(0.0, round(duration_sec, 3))]


def _build_analysis_windows(
    raw_scenes: list[tuple[float, float]],
    start_bound: float,
    end_bound: float,
    max_window_sec: float = 8.0,
) -> list[tuple[float, float]]:
    """
    Clips scenes to [start_bound, end_bound], merges ultra-short flash cuts (<0.6s),
    and subdivides long continuous scenes into ~7-8s windows so mid-clip webcam
    toggles or layout changes split cleanly.
    """
    clipped: list[tuple[float, float]] = []
    for st, en in raw_scenes:
        a = max(start_bound, st)
        b = min(end_bound, en)
        if b - a >= 0.15:
            clipped.append((round(a, 3), round(b, 3)))

    if not clipped:
        return [(round(start_bound, 3), round(end_bound, 3))]

    merged: list[list[float]] = []
    for st, en in clipped:
        if not merged:
            merged.append([st, en])
        elif (en - st) < 0.6:
            merged[-1][1] = en
        elif (merged[-1][1] - merged[-1][0]) < 0.6:
            merged[-1][1] = en
        else:
            merged.append([st, en])

    windows: list[tuple[float, float]] = []
    for st, en in merged:
        span = en - st
        if span <= max_window_sec:
            windows.append((round(st, 3), round(en, 3)))
        else:
            parts = max(2, int(np.ceil(span / 7.5)))
            step = span / parts
            for p in range(parts):
                ws = round(st + p * step, 3)
                we = round(en if p == parts - 1 else st + (p + 1) * step, 3)
                if we > ws + 0.1:
                    windows.append((ws, we))

    return windows


def _sample_window_frames(
    container,
    stream,
    win_start: float,
    win_end: float,
    count: int = 5,
) -> list[np.ndarray]:
    frames: list[np.ndarray] = []
    span = max(0.05, win_end - win_start)
    pad = min(0.18, span * 0.12)
    targets = np.linspace(win_start + pad, max(win_start + pad, win_end - pad), count)

    for t in targets:
        try:
            container.seek(
                int(float(t) * av.time_base), any_frame=False, backward=True
            )
            for frame in container.decode(stream):
                frames.append(frame.to_ndarray(format="rgb24"))
                break
        except Exception:
            continue
    return frames


def _detect_faces_in_frame(
    rgb: np.ndarray,
    yunet_model_path: Optional[str],
    haar_detector,
) -> list[tuple[float, float, float, float]]:
    """Returns normalized (fx, fy, fw, fh) face boxes for a single RGB frame."""
    if cv2 is None:
        return []

    h, w = rgb.shape[:2]
    scale = min(1.0, 960.0 / max(1, w))
    sw = max(32, int(w * scale))
    sh = max(32, int(h * scale))
    small_rgb = cv2.resize(rgb, (sw, sh)) if scale < 1.0 else rgb

    if yunet_model_path:
        try:
            detector = cv2.FaceDetectorYN.create(
                yunet_model_path,
                "",
                (sw, sh),
                score_threshold=0.52,
                nms_threshold=0.3,
            )
            bgr = cv2.cvtColor(small_rgb, cv2.COLOR_RGB2BGR)
            _, raw_faces = detector.detect(bgr)
            faces: list[tuple[float, float, float, float]] = []
            if raw_faces is not None:
                for row in raw_faces:
                    fx, fy, fw, fh = (
                        float(row[0]),
                        float(row[1]),
                        float(row[2]),
                        float(row[3]),
                    )
                    if fw > 4 and fh > 4:
                        faces.append(
                            (
                                max(0.0, fx / sw),
                                max(0.0, fy / sh),
                                min(1.0, fw / sw),
                                min(1.0, fh / sh),
                            )
                        )
            if faces:
                return faces
        except Exception:
            pass

    if haar_detector is not None and not haar_detector.empty():
        try:
            gray = cv2.cvtColor(small_rgb, cv2.COLOR_RGB2GRAY)
            raw = haar_detector.detectMultiScale(
                gray,
                scaleFactor=1.12,
                minNeighbors=4,
                minSize=(max(22, int(sw * 0.025)), max(22, int(sh * 0.032))),
            )
            return [(fx / sw, fy / sh, fw / sw, fh / sh) for (fx, fy, fw, fh) in raw]
        except Exception:
            return []

    return []


def _cluster_faces(
    faces: list[tuple[float, float, float, float]],
    dist_tol: float = 0.15,
) -> list[list[tuple[float, float, float, float]]]:
    """Groups face detections by spatial position so separate speakers form distinct clusters."""
    clusters: list[list[tuple[float, float, float, float]]] = []
    for f in faces:
        cx, cy = f[0] + f[2] / 2.0, f[1] + f[3] / 2.0
        placed = False
        for cl in clusters:
            arr = np.array(cl, dtype=np.float32)
            mcx = float(np.mean(arr[:, 0] + arr[:, 2] / 2.0))
            mcy = float(np.mean(arr[:, 1] + arr[:, 3] / 2.0))
            if abs(cx - mcx) < dist_tol and abs(cy - mcy) < dist_tol:
                cl.append(f)
                placed = True
                break
        if not placed:
            clusters.append([f])

    clusters.sort(key=len, reverse=True)
    return clusters


def _expand_face_to_webcam_box(fx: float, fy: float, fw: float, fh: float) -> dict:
    """Expands a tight face box into a natural head-and-shoulders webcam frame."""
    box_w = max(0.20, fw * 2.75)
    box_h = max(0.24, fh * 2.45)
    box_x = (fx + fw / 2.0) - box_w / 2.0
    box_y = (fy + fh * 0.42) - box_h * 0.44
    return _clamp_box(
        box_x, box_y, box_w, box_h, min_w=0.16, max_w=0.58, min_h=0.18, max_h=0.62
    )


def _compute_focus_box(faces: list[tuple[float, float, float, float]]) -> dict:
    if not faces:
        return {"x": 0.18, "y": 0.0, "w": 0.64, "h": 1.0}

    arr = np.array(faces, dtype=np.float32)
    min_x = float(np.min(arr[:, 0]))
    min_y = float(np.min(arr[:, 1]))
    max_x = float(np.max(arr[:, 0] + arr[:, 2]))
    max_y = float(np.max(arr[:, 1] + arr[:, 3]))

    cx = (min_x + max_x) / 2.0
    cy = (min_y + max_y) / 2.0
    span_w = max(0.45, (max_x - min_x) * 1.9)
    span_h = max(0.75, (max_y - min_y) * 2.4)
    return _clamp_box(
        cx - span_w / 2.0,
        cy - span_h / 2.0,
        span_w,
        span_h,
        min_w=0.35,
        max_w=1.0,
        min_h=0.5,
        max_h=1.0,
    )


def _classify_window(
    frames: list[np.ndarray],
    yunet_model_path: Optional[str],
    haar_detector,
) -> dict:
    """
    Universal 4-way shot classifier:
      - overlay_facecam: gameplay/screen-share + small/medium corner/edge webcam
      - single_speaker_full: fullscreen talking-head, vlog, or zoomed-in reaction
      - multi_speaker: 2+ people visible (Discord/Zoom 2-3+ call grid, podcast, interview)
      - no_face: pure gameplay, B-roll, or loading screens
    """
    if not frames:
        return {
            "layoutType": "no_face",
            "hasFacecam": False,
            "confidence": 0.5,
            "faceCount": 0,
            "facecamBox": None,
            "focusBox": {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0},
        }

    per_frame_faces: list[list[tuple[float, float, float, float]]] = []
    all_faces: list[tuple[float, float, float, float]] = []

    for rgb in frames:
        faces = _detect_faces_in_frame(rgb, yunet_model_path, haar_detector)
        per_frame_faces.append(faces)
        all_faces.extend(faces)

    face_counts = [len(f) for f in per_frame_faces]
    frames_with_face = sum(1 for c in face_counts if c >= 1)
    frames_with_multi = sum(1 for c in face_counts if c >= 2)
    max_faces = max(face_counts) if face_counts else 0

    # 1. No reliable face in scene
    if frames_with_face == 0 or not all_faces:
        return {
            "layoutType": "no_face",
            "hasFacecam": False,
            "confidence": 0.85,
            "faceCount": 0,
            "facecamBox": None,
            "focusBox": {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0},
        }

    clusters = _cluster_faces(all_faces, dist_tol=0.16)
    strong_clusters = [c for c in clusters if len(c) >= 2]

    # 2. Multi-speaker scene (2-3+ call grid, podcast desk, dual/triple cam)
    # Trigger if any frame clearly shows 2+ faces OR 2+ separate spatial face positions recur
    if frames_with_multi >= 1 or len(strong_clusters) >= 2:
        est_count = max(2, max_faces, len(strong_clusters))
        return {
            "layoutType": "multi_speaker",
            "hasFacecam": False,
            "confidence": round(min(0.97, 0.70 + 0.08 * max(frames_with_multi, len(strong_clusters))), 3),
            "faceCount": int(est_count),
            "facecamBox": None,
            "focusBox": _compute_focus_box(all_faces),
        }

    # 3. Single speaker detected — require consistency across sampled frames
    best_cluster = clusters[0]
    if len(frames) >= 4 and len(best_cluster) < 2:
        return {
            "layoutType": "no_face",
            "hasFacecam": False,
            "confidence": 0.65,
            "faceCount": 0,
            "facecamBox": None,
            "focusBox": {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0},
        }

    arr = np.array(best_cluster, dtype=np.float32)
    fx, fy, fw, fh = [float(v) for v in np.median(arr, axis=0)]
    cx = fx + fw / 2.0
    cy = fy + fh / 2.0
    face_area = fw * fh

    cam_box = _expand_face_to_webcam_box(fx, fy, fw, fh)
    cam_area = float(cam_box["w"]) * float(cam_box["h"])

    # Fullscreen / talking-head speaker check
    is_centered_portrait = (
        0.33 <= cx <= 0.67 and 0.22 <= cy <= 0.75 and face_area >= 0.022
    )
    is_fullscreen_speaker = (
        face_area >= 0.048 or cam_area >= 0.30 or is_centered_portrait
    )

    conf = round(min(0.97, 0.58 + 0.09 * len(best_cluster)), 3)

    if is_fullscreen_speaker:
        return {
            "layoutType": "single_speaker_full",
            "hasFacecam": False,
            "confidence": conf,
            "faceCount": 1,
            "facecamBox": None,
            "focusBox": _compute_focus_box(best_cluster),
        }

    # Valid corner/edge overlay facecam
    return {
        "layoutType": "overlay_facecam",
        "hasFacecam": True,
        "confidence": conf,
        "faceCount": 1,
        "facecamBox": cam_box,
        "focusBox": {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0},
    }


def _merge_adjacent_scenes(scenes: list[dict]) -> list[dict]:
    if not scenes:
        return []
    merged: list[dict] = [dict(scenes[0])]

    for cur in scenes[1:]:
        prev = merged[-1]
        same_type = prev["layoutType"] == cur["layoutType"]
        if same_type:
            if prev["layoutType"] != "overlay_facecam":
                prev["end"] = cur["end"]
                prev["confidence"] = round(
                    max(float(prev["confidence"]), float(cur["confidence"])), 3
                )
                continue
            if (
                prev.get("facecamBox")
                and cur.get("facecamBox")
                and _boxes_iou(prev["facecamBox"], cur["facecamBox"]) >= 0.50
            ):
                pb, cb = prev["facecamBox"], cur["facecamBox"]
                prev["facecamBox"] = _clamp_box(
                    (pb["x"] + cb["x"]) / 2.0,
                    (pb["y"] + cb["y"]) / 2.0,
                    (pb["w"] + cb["w"]) / 2.0,
                    (pb["h"] + cb["h"]) / 2.0,
                )
                prev["end"] = cur["end"]
                prev["confidence"] = round(
                    max(float(prev["confidence"]), float(cur["confidence"])), 3
                )
                continue

        merged.append(dict(cur))

    for idx, sc in enumerate(merged, start=1):
        sc["id"] = f"scene_{idx:02d}"
    return merged


def analyze_facecam_scenes(
    file_path: str,
    start_time: Optional[float] = None,
    end_time: Optional[float] = None,
) -> dict:
    """
    Splits any video into shot scenes and classifies each scene so overlay facecams
    are only generated where an actual webcam overlay exists.
    """
    src_w, src_h, duration_sec = _get_video_meta(file_path)
    if duration_sec <= 0.05:
        return {
            "sourceWidth": src_w,
            "sourceHeight": src_h,
            "duration": 0.0,
            "detector": "none",
            "sceneDetector": "none",
            "hasAnyFacecam": False,
            "primaryFacecamBox": None,
            "scenes": [],
        }

    bound_start = max(0.0, float(start_time)) if start_time is not None else 0.0
    bound_end = (
        min(duration_sec, float(end_time))
        if end_time is not None and float(end_time) > bound_start + 0.1
        else duration_sec
    )

    raw_cuts = _detect_scene_cuts_pyscenedetect(file_path, duration_sec)
    scene_detector_used = "pyscenedetect"
    if raw_cuts is None:
        raw_cuts = _detect_scene_cuts_pyav(file_path, duration_sec)
        scene_detector_used = "pyav-diff"

    windows = _build_analysis_windows(raw_cuts, bound_start, bound_end)

    yunet_path = _ensure_yunet_model()
    haar_detector = None
    if cv2 is not None:
        try:
            cascade_path = str(
                Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
            )
            haar_detector = cv2.CascadeClassifier(cascade_path)
        except Exception:
            haar_detector = None

    detector_used = (
        "opencv-yunet"
        if yunet_path
        else ("opencv-haar" if haar_detector is not None else "none")
    )

    analyzed: list[dict] = []
    with av.open(file_path) as container:
        stream = container.streams.video[0]
        _safe_enable_threading(stream)
        for idx, (ws, we) in enumerate(windows, start=1):
            frames = _sample_window_frames(container, stream, ws, we, count=5)
            info = _classify_window(frames, yunet_path, haar_detector)
            analyzed.append(
                {
                    "id": f"scene_{idx:02d}",
                    "start": round(ws, 3),
                    "end": round(we, 3),
                    **info,
                }
            )

    scenes = _merge_adjacent_scenes(analyzed)
    facecam_scenes = [s for s in scenes if s.get("hasFacecam") and s.get("facecamBox")]

    primary_box = None
    if facecam_scenes:
        best_scene = max(
            facecam_scenes,
            key=lambda s: (s["end"] - s["start"]) * float(s.get("confidence", 0.5)),
        )
        primary_box = best_scene["facecamBox"]

    return {
        "sourceWidth": src_w,
        "sourceHeight": src_h,
        "duration": round(duration_sec, 3),
        "detector": detector_used,
        "sceneDetector": scene_detector_used,
        "hasAnyFacecam": len(facecam_scenes) > 0,
        "primaryFacecamBox": primary_box,
        "scenes": scenes,
    }


def detect_facecam(file_path: str) -> dict:
    """Backward-compatible single-box facecam detector powered by the scene analyzer."""
    analysis = analyze_facecam_scenes(file_path)
    primary_box = analysis.get("primaryFacecamBox")
    detected = primary_box is not None

    facecam_scenes = [s for s in analysis.get("scenes", []) if s.get("hasFacecam")]
    best_conf = (
        max(float(s.get("confidence", 0.0)) for s in facecam_scenes)
        if facecam_scenes
        else 0.0
    )

    if not detected:
        primary_box = {"x": 0.01, "y": 0.02, "w": 0.27, "h": 0.34}

    return {
        "detected": detected,
        "confidence": round(best_conf, 3),
        "method": analysis.get("detector", "opencv-yunet"),
        "sourceWidth": analysis.get("sourceWidth", 1920),
        "sourceHeight": analysis.get("sourceHeight", 1080),
        "mode": "split",
        "splitRatio": 0.36,
        "facecam": primary_box,
        "gameplay": {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0},
        "scenes": analysis.get("scenes", []),
    }