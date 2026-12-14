from pathlib import Path
import av
import numpy as np

try:
    import cv2  # type: ignore
except Exception:
    cv2 = None


def _sample_rgb_frames(file_path: str, count: int = 6) -> tuple[list[np.ndarray], int, int]:
    frames: list[np.ndarray] = []
    src_w, src_h = 1920, 1080

    with av.open(file_path) as container:
        if not container.streams.video:
            return frames, src_w, src_h
        stream = container.streams.video[0]
        src_w = int(stream.width or 1920)
        src_h = int(stream.height or 1080)
        duration_sec = float(container.duration / av.time_base) if container.duration else 0.0

        if duration_sec > 1.0:
            targets = np.linspace(duration_sec * 0.1, duration_sec * 0.88, count)
            for t in targets:
                try:
                    container.seek(int(t * av.time_base), any_frame=False, backward=True)
                    for frame in container.decode(stream):
                        frames.append(frame.to_ndarray(format="rgb24"))
                        break
                except Exception:
                    continue
        else:
            for idx, frame in enumerate(container.decode(stream)):
                if idx % 15 == 0:
                    frames.append(frame.to_ndarray(format="rgb24"))
                if len(frames) >= count:
                    break

    return frames, src_w, src_h


def _clamp_box(x: float, y: float, w: float, h: float) -> dict:
    w = float(max(0.12, min(0.75, w)))
    h = float(max(0.14, min(0.75, h)))
    x = float(max(0.0, min(1.0 - w, x)))
    y = float(max(0.0, min(1.0 - h, y)))
    return {
        "x": round(x, 4),
        "y": round(y, 4),
        "w": round(w, 4),
        "h": round(h, 4),
    }


def _detect_with_opencv(frames: list[np.ndarray]) -> tuple[dict | None, float]:
    if cv2 is None or not frames:
        return None, 0.0

    cascade_path = str(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml")
    detector = cv2.CascadeClassifier(cascade_path)
    if detector.empty():
        return None, 0.0

    detections: list[tuple[float, float, float, float]] = []
    for rgb in frames:
        h, w = rgb.shape[:2]
        scale = min(1.0, 960.0 / max(1, w))
        small = cv2.resize(rgb, (int(w * scale), int(h * scale))) if scale < 1.0 else rgb
        gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
        sh, sw = gray.shape[:2]

        faces = detector.detectMultiScale(
            gray,
            scaleFactor=1.12,
            minNeighbors=4,
            minSize=(max(24, int(sw * 0.03)), max(24, int(sh * 0.04))),
        )
        for fx, fy, fw, fh in faces:
            detections.append((fx / sw, fy / sh, fw / sw, fh / sh))

    if not detections:
        return None, 0.0

    # Prefer consistent detections near typical streamer webcam edges/corners
    best_cluster: list[tuple[float, float, float, float]] = []
    for cand in detections:
        cx, cy = cand[0] + cand[2] / 2, cand[1] + cand[3] / 2
        cluster = [
            d
            for d in detections
            if abs((d[0] + d[2] / 2) - cx) < 0.14 and abs((d[1] + d[3] / 2) - cy) < 0.14
        ]
        if len(cluster) > len(best_cluster):
            best_cluster = cluster

    arr = np.array(best_cluster, dtype=np.float32)
    fx, fy, fw, fh = np.median(arr, axis=0)

    # Expand tight face box into a natural webcam framing box
    box_w = max(0.22, fw * 2.7)
    box_h = max(0.28, fh * 2.4)
    box_x = (fx + fw / 2.0) - box_w / 2.0
    box_y = (fy + fh * 0.42) - box_h * 0.44

    conf = min(0.98, 0.55 + 0.1 * len(best_cluster))
    return _clamp_box(box_x, box_y, box_w, box_h), round(float(conf), 3)


def _detect_with_numpy_fallback(frames: list[np.ndarray]) -> tuple[dict | None, float]:
    """Pure numpy streamer webcam detector using YCbCr skin density + webcam border cues."""
    if not frames:
        return None, 0.0

    # Downsample frames cleanly via striding for fast analysis
    small_frames = []
    for rgb in frames:
        h, w = rgb.shape[:2]
        step_y = max(1, h // 180)
        step_x = max(1, w // 320)
        small_frames.append(rgb[::step_y, ::step_x, :].astype(np.float32))

    avg_rgb = np.mean(small_frames, axis=0)
    r, g, b = avg_rgb[:, :, 0], avg_rgb[:, :, 1], avg_rgb[:, :, 2]

    # YCbCr skin-tone mask
    cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b
    skin = ((cb >= 77) & (cb <= 127) & (cr >= 133) & (cr <= 173)).astype(np.float32)

    # Temporal stability: webcam background stays much more stable than moving gameplay
    if len(small_frames) >= 2:
        diffs = np.mean(np.abs(np.diff(np.stack(small_frames, axis=0), axis=0)), axis=(0, 3))
        stability = np.clip(1.0 - (diffs / 45.0), 0.0, 1.0)
    else:
        stability = np.ones_like(skin)

    sh, sw = skin.shape
    # Typical streamer webcam candidate zones (normalized x, y, w, h)
    candidates = [
        (0.0, 0.0, 0.28, 0.34),    # Top-left
        (0.0, 0.64, 0.28, 0.36),   # Bottom-left
        (0.72, 0.0, 0.28, 0.34),   # Top-right
        (0.72, 0.64, 0.28, 0.36),  # Bottom-right
        (0.0, 0.30, 0.28, 0.36),   # Mid-left
        (0.72, 0.30, 0.28, 0.36),  # Mid-right
    ]

    best_score = -1.0
    best_zone = None

    for zx, zy, zw, zh in candidates:
        x0, x1 = int(zx * sw), max(1, int((zx + zw) * sw))
        y0, y1 = int(zy * sh), max(1, int((zy + zh) * sh))
        skin_patch = skin[y0:y1, x0:x1]
        stab_patch = stability[y0:y1, x0:x1]

        skin_ratio = float(np.mean(skin_patch))
        stab_ratio = float(np.mean(stab_patch))

        # Sweet spot for a facecam is 3%..45% skin pixels + moderate/high background stability
        if skin_ratio < 0.018 or skin_ratio > 0.65:
            score = skin_ratio * 0.2
        else:
            score = (min(skin_ratio, 0.25) * 3.2) + (stab_ratio * 0.35)

        if score > best_score:
            best_score = score
            best_zone = (zx, zy, zw, zh)

    if best_zone is None or best_score < 0.22:
        return None, 0.0

    # Refine center around skin centroid inside winning zone
    zx, zy, zw, zh = best_zone
    x0, x1 = int(zx * sw), max(1, int((zx + zw) * sw))
    y0, y1 = int(zy * sh), max(1, int((zy + zh) * sh))
    ys, xs = np.where(skin[y0:y1, x0:x1] > 0.5)
    if len(xs) > 15:
        cx = (x0 + float(np.median(xs))) / sw
        cy = (y0 + float(np.median(ys))) / sh
        refined = _clamp_box(cx - zw / 2.0, cy - zh / 2.0, zw, zh)
    else:
        refined = _clamp_box(zx, zy, zw, zh)

    conf = min(0.82, max(0.38, best_score))
    return refined, round(float(conf), 3)


def detect_facecam(file_path: str) -> dict:
    frames, src_w, src_h = _sample_rgb_frames(file_path, count=6)

    box, conf = _detect_with_opencv(frames)
    method = "opencv-haar"
    if box is None:
        box, conf = _detect_with_numpy_fallback(frames)
        method = "numpy-skin-motion"

    detected = box is not None
    if box is None:
        # Sensible default streamer top-left webcam box for quick manual adjustment
        box = {"x": 0.01, "y": 0.02, "w": 0.27, "h": 0.34}
        conf = 0.0
        method = "default-fallback"

    # Center gameplay framing (avoids extreme edges where HUD/webcam sit)
    gameplay = {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0}

    return {
        "detected": detected,
        "confidence": conf,
        "method": method,
        "sourceWidth": src_w,
        "sourceHeight": src_h,
        "mode": "split",
        "splitRatio": 0.36,
        "facecam": box,
        "gameplay": gameplay,
    }