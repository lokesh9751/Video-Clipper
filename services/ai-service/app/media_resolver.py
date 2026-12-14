import ipaddress
import os
import re
import socket
import sys
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

from yt_dlp import YoutubeDL

# Ensure .venv/Scripts is on PATH so yt-dlp finds the bundled deno binary
_VENV_SCRIPTS = str(Path(sys.executable).resolve().parent)
if _VENV_SCRIPTS not in os.environ.get("PATH", ""):
    os.environ["PATH"] = f"{_VENV_SCRIPTS}{os.pathsep}{os.environ.get('PATH', '')}"


def validate_public_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Please enter a valid http:// or https:// video URL.")

    hostname = (parsed.hostname or "").lower().strip(".")
    if not hostname or hostname in ("localhost", "localhost.localdomain"):
        raise ValueError("Localhost URLs are not allowed.")

    # Reject direct private/loopback IP literals
    try:
        ip = ipaddress.ip_address(hostname)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("Private or local network URLs are not allowed.")
    except ValueError as exc:
        if "not allowed" in str(exc):
            raise
        # Hostname is a domain name; check resolved IPs
        try:
            infos = socket.getaddrinfo(hostname, None)
            for info in infos:
                addr = ipaddress.ip_address(info[4][0])
                if (
                    addr.is_private
                    or addr.is_loopback
                    or addr.is_link_local
                    or addr.is_reserved
                ):
                    raise ValueError("URL resolves to a private network address.")
        except socket.gaierror:
            pass

    return url


def _detect_platform(extractor_key: str, url: str) -> str:
    key = (extractor_key or "").lower()
    host = (urlparse(url).hostname or "").lower()

    if "youtube" in key or "youtu.be" in host or "youtube.com" in host:
        return "youtube"
    if "twitch" in key or "twitch.tv" in host:
        return "twitch"
    if "kick" in key or "kick.com" in host:
        return "kick"
    if "twitter" in key or "x.com" in host or "twitter.com" in host:
        return "x"
    if "instagram" in key or "instagram.com" in host:
        return "instagram"
    if "tiktok" in key or "tiktok.com" in host:
        return "tiktok"
    return key or host or "web"


def _build_preview_info(
    platform: str, url: str, info: dict[str, Any]
) -> dict[str, Optional[str]]:
    video_id = str(info.get("id") or "")
    parsed = urlparse(url)

    # 1. YouTube iframe embed
    if platform == "youtube":
        yt_id = video_id
        if not yt_id:
            qs = parse_qs(parsed.query)
            yt_id = (qs.get("v") or [""])[0]
        if yt_id:
            return {
                "previewType": "youtube",
                "embedUrl": f"https://www.youtube.com/embed/{yt_id}?rel=0&modestbranding=1",
                "directVideoUrl": None,
            }

    # 2. Twitch VOD or Clip iframe embed (frontend appends &parent=<hostname>)
    if platform == "twitch":
        path = parsed.path or ""
        vod_match = re.search(r"/videos/(\d+)", path)
        if vod_match:
            return {
                "previewType": "twitch",
                "embedUrl": f"https://player.twitch.tv/?video={vod_match.group(1)}&autoplay=false",
                "directVideoUrl": None,
            }
        clip_match = re.search(r"/clip/([A-Za-z0-9_-]+)", path)
        if "clips.twitch.tv" in (parsed.hostname or "") and path.strip("/"):
            slug = path.strip("/").split("/")[0]
            return {
                "previewType": "twitch",
                "embedUrl": f"https://clips.twitch.tv/embed?clip={slug}&autoplay=false",
                "directVideoUrl": None,
            }
        if clip_match:
            return {
                "previewType": "twitch",
                "embedUrl": f"https://clips.twitch.tv/embed?clip={clip_match.group(1)}&autoplay=false",
                "directVideoUrl": None,
            }

    # 3. Direct progressive MP4 preview fallback (works for many Kick clips, X, etc.)
    formats = info.get("formats") or []
    mp4_candidates = [
        f
        for f in formats
        if f.get("ext") == "mp4"
        and f.get("vcodec") not in (None, "none")
        and f.get("acodec") not in (None, "none")
        and f.get("url")
    ]
    if mp4_candidates:
        mp4_candidates.sort(key=lambda f: int(f.get("height") or 0), reverse=True)
        return {
            "previewType": "direct",
            "embedUrl": None,
            "directVideoUrl": mp4_candidates[0]["url"],
        }

    # 4. Thumbnail-only preview fallback
    return {
        "previewType": "thumbnail",
        "embedUrl": None,
        "directVideoUrl": None,
    }


def _extract_quality_options(info: dict[str, Any]) -> list[str]:
    heights = sorted(
        {
            int(f["height"])
            for f in (info.get("formats") or [])
            if f.get("height") and f.get("vcodec") not in (None, "none")
        },
        reverse=True,
    )
    presets = []
    for target in (1080, 720, 480):
        if any(h >= target for h in heights):
            presets.append(f"{target}p")
    if not presets:
        presets.append("best")
    return presets


def resolve_media_url(raw_url: str) -> dict[str, Any]:
    url = validate_public_url(raw_url)

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": 20,
    }

    with YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)

    if not info:
        raise ValueError("Could not extract video information from this link.")

    # If a playlist slipped through, take the first entry
    if info.get("_type") == "playlist" and info.get("entries"):
        first = next((e for e in info["entries"] if e), None)
        if not first:
            raise ValueError("No playable video found in this playlist link.")
        info = first

    if info.get("is_live"):
        raise ValueError(
            "Live streams currently in progress cannot be imported. Use a finished VOD or clip link."
        )

    platform = _detect_platform(
        info.get("extractor_key") or info.get("extractor") or "", url
    )
    preview = _build_preview_info(platform, url, info)

    duration = float(info.get("duration") or 0)
    thumbnail = info.get("thumbnail")
    if not thumbnail and info.get("thumbnails"):
        thumbnail = info["thumbnails"][-1].get("url")

    return {
        "url": info.get("webpage_url") or url,
        "platform": platform,
        "id": str(info.get("id") or ""),
        "title": str(info.get("title") or "Untitled Video").strip(),
        "uploader": str(info.get("uploader") or info.get("channel") or "").strip(),
        "duration": round(duration, 3),
        "thumbnail": thumbnail,
        "width": info.get("width"),
        "height": info.get("height"),
        "qualities": _extract_quality_options(info),
        **preview,
    }