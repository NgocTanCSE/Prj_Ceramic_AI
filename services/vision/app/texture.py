import io

import numpy as np
from PIL import Image, ImageFilter

from . import constants as C


def _to_rgba(image_bytes):
    return Image.open(io.BytesIO(image_bytes)).convert("RGBA")


def _resize_to(img, size):
    return img.resize((size, size), Image.LANCZOS)


def _sobel(gray):
    arr = np.asarray(gray, dtype=np.float32) / 255.0
    gx = np.zeros_like(arr)
    gy = np.zeros_like(arr)
    gx[:, 1:-1] = (arr[:, 2:] - arr[:, :-2]) * 0.5
    gy[1:-1, :] = (arr[2:, :] - arr[:-2, :]) * 0.5
    return np.hypot(gx, gy)


def _dilate(mask, rounds=2):
    out = mask.astype(bool)
    for _ in range(rounds):
        grown = out.copy()
        grown[1:, :] |= out[:-1, :]
        grown[:-1, :] |= out[1:, :]
        grown[:, 1:] |= out[:, :-1]
        grown[:, :-1] |= out[:, 1:]
        out = grown
    return out


def _glaze_base(rgba, mask):
    body = rgba[mask]
    if body.size == 0:
        return np.array([236, 232, 220], dtype=np.uint8)
    return np.median(body[:, :3], axis=0).astype(np.uint8)


def build_texture(image_bytes, mask, size=C.GLB_TEXTURE_SIZE, detail_threshold=0.10):
    img = _resize_to(_to_rgba(image_bytes), size)
    mask_img = Image.fromarray((mask * 255).astype(np.uint8)).resize((size, size), Image.NEAREST)
    alpha = np.asarray(mask_img, dtype=np.uint8) > 128

    rgba = np.asarray(img, dtype=np.uint8)[:, :, :3].copy()
    base = _glaze_base(np.dstack([rgba, np.full(alpha.shape, 255, np.uint8)]), alpha)

    gray = np.asarray(img.convert("L"), dtype=np.uint8)
    edges = _sobel(gray)
    blurred = Image.fromarray(np.clip(edges * 255.0, 0, 255).astype(np.uint8)).filter(
        ImageFilter.GaussianBlur(1.0)
    )
    edges = np.asarray(blurred, dtype=np.float32) / 255.0

    motif = _dilate(edges > detail_threshold, rounds=3) & alpha
    keep = float(motif.mean())
    if keep < 0.01 or keep > 0.85:
        motif = alpha.copy()
        keep = float(motif.mean())

    out = np.empty((size, size, 3), dtype=np.uint8)
    for channel in range(3):
        out[:, :, channel] = np.where(motif, rgba[:, :, channel], base[channel])
    inside = out[alpha].mean(axis=0) if alpha.any() else base.astype(np.float64)
    out[~alpha] = (inside * 0.82 + 255.0 * 0.18).astype(np.uint8)

    texture = Image.fromarray(np.dstack([out, np.full((size, size), 255, np.uint8)]), mode="RGBA")
    return texture, {"motifShare": round(keep, 4), "baseColor": [int(v) for v in base]}


def encode_png(texture):
    buf = io.BytesIO()
    texture.save(buf, format="PNG", optimize=False)
    buf.seek(0)
    return buf
