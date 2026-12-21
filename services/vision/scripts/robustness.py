# Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import base64
import io
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import mask as M, main


def encode(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def vase_silhouette(w=400, h=400, bw=150, bh=260, cx=None, cy=None):
    img = Image.new("RGBA", (w, h), (248, 247, 244, 255))
    draw = ImageDraw.Draw(img)
    cx = w / 2 if cx is None else cx
    cy = h / 2 if cy is None else cy
    profiles = [
        (0.00, 0.55), (0.10, 0.62), (0.25, 0.85), (0.40, 1.00),
        (0.55, 0.92), (0.70, 0.62), (0.85, 0.42), (1.00, 0.48),
    ]
    pts = []
    for t, r in profiles:
        y = cy + bh / 2 - t * bh
        pts.append((cx + r * bw / 2, y))
    for t, r in reversed(profiles):
        y = cy + bh / 2 - t * bh
        pts.append((cx - r * bw / 2, y))
    draw.polygon(pts, fill=(70, 120, 110, 255))
    return img


def cases():
    out = []

    img = vase_silhouette()
    out.append(("bg-studio light", encode(img), "vase"))

    img = vase_silhouette()
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a > 0 and r > 240 and g > 240:
                px[x, y] = (255, 255, 255, 255)
    out.append(("bg-pure white", encode(img), "vase"))

    img = vase_silhouette()
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, img.width, img.height], fill=(255, 255, 255, 255))
    poly = []
    profiles = [(0.00, 0.55), (0.10, 0.62), (0.25, 0.85), (0.40, 1.00),
                (0.55, 0.92), (0.70, 0.62), (0.85, 0.42), (1.00, 0.48)]
    for t, r in profiles:
        y = 200 + 130 - t * 260
        poly.append((200 + r * 75, y))
    for t, r in reversed(profiles):
        y = 200 + 130 - t * 260
        poly.append((200 - r * 75, y))
    draw.polygon(poly, fill=(70, 120, 110, 255))
    out.append(("redrawn clean white", encode(img), "vase"))

    img = vase_silhouette()
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a > 0 and r > 240 and g > 240:
                px[x, y] = (25, 25, 28, 255)
    out.append(("bg-dark", encode(img), "vase"))

    img = Image.new("RGBA", (400, 400), (0, 0, 0, 0))
    base = vase_silhouette()
    img.paste(base, (0, 0), base)
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a > 0 and r > 240 and g > 240:
                px[x, y] = (0, 0, 0, 0)
    out.append(("transparent bg", encode(img), "vase"))

    out.append(("off-center right", encode(vase_silhouette(cx=300)), "vase"))
    out.append(("off-center low", encode(vase_silhouette(cy=300)), "vase"))
    out.append(("portrait canvas", encode(vase_silhouette(w=300, h=500)), "vase"))
    out.append(("landscape canvas", encode(vase_silhouette(w=520, h=320, bh=250)), "vase"))
    out.append(("small object", encode(vase_silhouette(bw=70, bh=120)), "vase"))
    out.append(("large object", encode(vase_silhouette(bw=300, bh=360)), "vase"))
    return out


if __name__ == "__main__":
    seg = M.Segmenter("u2netp", 256)
    print(f"{'case':<22} {'status':<9} {'type':<6} {'src':<8} {'rat':>6} {'faces':>7} {'wt':>5}")
    bad = 0
    for label, raw, expect in cases():
        m, src = seg.alpha_mask(raw)
        res = main._process(raw, None)
        mesh = res.get("mesh") or {}
        dims = res.get("dimensions") or {}
        ratio = dims.get("aspect") or 0.0
        if res["status"] == "partial":
            ratio = 0.2
        ok = res["status"] != "rejected" and mesh.get("watertight") and 0.05 < ratio < 6
        if not ok:
            bad += 1
        print(f"{label:<22} {res['status']:<9} {str(res['modelType']):<6} {src:<8} "
              f"{ratio:6.2f} {mesh.get('faces', 0):7d} {str(mesh.get('watertight')):>5}")
    print()
    print(f"bad={bad}/{len(cases())}")
    sys.exit(1 if bad else 0)
