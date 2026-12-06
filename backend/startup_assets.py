"""Prepare local higher-resolution startup assets once, before serving/building.
Keep the original lettering, transparency and loop count; retime writing to 1.2s.
Upscaling cannot recover photographic detail absent from the source.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import json
import os

ASSETS = (
    ("startup-writing.webp", "startup-writing-hd.webp", (1209, 243)),
    ("startup-logo.webp", "startup-logo-hd.webp", (1209, 243)),
)
MANIFEST = "startup-hd.json"
VERSION = 2
SKY_FILE = 'startup-sky-4k.webp'
SKY_SIZE = (3840, 2160)
WRITING_DURATION_MS = 1200
HD_STATIC_FILES = tuple("static/images/" + name for _, name, _ in ASSETS)

def startup_assets_available(images):
    images = Path(images)
    try:
        manifest = json.loads((images / MANIFEST).read_text(encoding="utf-8"))
        return isinstance(manifest, dict) and manifest.get("version") == VERSION and all(
            (images / target).is_file() for _, target, _ in ASSETS
        )
    except (OSError, ValueError):
        return False

def _signature(images):
    return {"version": VERSION, "sources": {
        source: hashlib.sha256((images / source).read_bytes()).hexdigest()
        for source, _, _ in ASSETS
    }, "sizes": {target: list(size) for _, target, size in ASSETS}}

def _matches(images, signature):
    from PIL import Image
    if not startup_assets_available(images):
        return False
    try:
        if json.loads((images / MANIFEST).read_text(encoding="utf-8")) != signature:
            return False
        for source, target, size in ASSETS:
            with Image.open(images / source) as original, Image.open(images / target) as result:
                if result.size != size or result.format != "WEBP":
                    return False
                if source == "startup-writing.webp" and (
                    result.n_frames < 2 or result.info.get("loop") != original.info.get("loop")
                ):
                    return False
        return True
    except (OSError, ValueError, KeyError):
        return False

def _retime(durations):
    """Shorten the original handwriting, preserving frame order and cadence."""
    total = sum(durations)
    if total <= WRITING_DURATION_MS:
        return durations
    # Cumulative rounding keeps the final duration exact. Real source frames
    # are 20ms, yielding 15/16ms after scaling (above WebP's tiny-delay limit).
    elapsed = previous = 0
    result = []
    for duration in durations:
        elapsed += duration
        boundary = round(elapsed * WRITING_DURATION_MS / total)
        result.append(boundary - previous)
        previous = boundary
    if min(result) < 11:
        raise ValueError("Handwriting has too many short frames for the target duration.")
    return result

def _prepare_logo(source, target, size):
    from PIL import Image
    with Image.open(source) as im:
        im.convert("RGBA").resize(size, Image.Resampling.LANCZOS).save(
            target, format="WEBP", lossless=True, method=3
        )

def _prepare_animation(source, target, size):
    from PIL import Image
    with Image.open(source) as im:
        if im.n_frames < 2:
            raise ValueError("Startup handwriting source must be animated.")
        loop = im.info.get("loop", 1)
        frames, durations = [], []
        # Decode composited RGBA frames; preserve the original transparency.
        for index in range(im.n_frames):
            im.seek(index)
            im.load()
            durations.append(int(im.info["duration"]))
            frames.append(im.convert("RGBA").resize(size, Image.Resampling.LANCZOS))
        durations = _retime(durations)
        frames[0].save(target, format="WEBP", save_all=True,
                       append_images=frames[1:], duration=durations, loop=loop,
                       lossless=True, method=2, background=(0, 0, 0, 0))
    # An encoder may coalesce identical adjacent frames; total duration and
    # loop count, rather than identical compressed-frame count, are invariant.
    with Image.open(target) as result:
        if result.size != size or result.n_frames < 2 or result.info.get("loop") != loop:
            raise ValueError("Startup handwriting animation was not preserved.")
        total = 0
        for index in range(result.n_frames):
            result.seek(index)
            result.load()
            total += int(result.info["duration"])
        if total != sum(durations):
            raise ValueError("Startup handwriting duration changed.")

def ensure_startup_assets(images):
    """Return True when assets were generated, False when the cache is current."""
    images = Path(images)
    signature = _signature(images)
    if _matches(images, signature):
        return False
    # Build into a temporary directory first; never replace original files.
    with TemporaryDirectory(prefix=".startup-hd-", dir=images) as temp:
        temp = Path(temp)
        generators = (_prepare_animation, _prepare_logo)
        for (source, target, size), generate in zip(ASSETS, generators):
            generate(images / source, temp / target, size)
        (temp / MANIFEST).write_text(json.dumps(signature, sort_keys=True), encoding="utf-8")
        # Publish the manifest last, so incomplete generation cannot be
        # mistaken for a current cache.
        (images / MANIFEST).unlink(missing_ok=True)
        for _, target, _ in ASSETS:
            os.replace(temp / target, images / target)
        os.replace(temp / MANIFEST, images / MANIFEST)
    return True

if __name__ == "__main__":
    directory = Path(__file__).resolve().parents[1] / "static" / "images"
    print("Startup HD assets generated." if ensure_startup_assets(directory) else
          "Startup HD assets already current.")
