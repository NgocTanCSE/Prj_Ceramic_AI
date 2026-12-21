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

"""So MẶT BẰNG: ảnh gốc | mặt bằng đã khử phối cảnh | mesh nhìn từ trên.

`compare_sheet.py` chiếu ở góc nâng nên đĩa vuông/lá chỉ hiện thành ellipse —
không thể thấy hình dạng thật. Bảng này chiếu THẲNG TỪ TRÊN cho cả hai vế.

Chạy: python3 services/vision/scripts/plan_sheet.py [--out DIR]
"""

import argparse
import base64
import io
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

from app import main
from scripts.fidelity import rasterize

SAMPLES = "FE/src/data/processed"
TILE = 250


def deproject(mask, size=TILE):
    """Kéo silhouette ellipse của ảnh về mặt bằng tròn (bỏ góc chụp)."""
    import cv2

    src = (np.asarray(mask) > 0).astype(np.uint8) * 255
    contours, _ = cv2.findContours(src, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return np.zeros((size, size), dtype=np.uint8)
    contour = max(contours, key=cv2.contourArea)
    if len(contour) < 5:
        return np.zeros((size, size), dtype=np.uint8)
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a, b = max(d1, d2) / 2.0, min(d1, d2) / 2.0
    if a <= 1e-6 or b <= 1e-6:
        return np.zeros((size, size), dtype=np.uint8)
    theta = np.radians(ang if d1 >= d2 else ang + 90.0)
    s = (size * 0.46) / a
    ca, sa = math.cos(theta), math.sin(theta)
    m = np.array([
        [s * ca, s * sa, -(s * ca * cx + s * sa * cy) + size / 2.0],
        [-s * sa, s * ca, (s * sa * cx - s * ca * cy) + size / 2.0],
    ], dtype=np.float64)
    out = cv2.warpAffine(src, m, (size, size),
                         flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
                         borderMode=cv2.BORDER_CONSTANT)
    return out


def mesh_plan_png(scene, size=TILE):
    grid = rasterize(scene.vertices[:, [0, 2]], scene.faces, size=size)
    img = Image.fromarray((grid * 255).astype(np.uint8), mode="L")
    return ImageOps.colorize(img, black=(250, 248, 244), white=(70, 70, 70))


def compose(photo, plan, mesh, label):
    sheet = Image.new("RGB", (TILE * 3, TILE + 26), "white")
    sheet.paste(photo.resize((TILE, TILE), Image.LANCZOS), (0, 0))
    sheet.paste(Image.fromarray(plan, mode="L").convert("RGB").resize((TILE, TILE)), (TILE, 0))
    sheet.paste(mesh, (TILE * 2, 0))
    draw = ImageDraw.Draw(sheet)
    draw.text((6, TILE + 6), label, fill=(20, 20, 20))
    return sheet


def main_sheet(outdir):
    os.makedirs(outdir, exist_ok=True)
    tiles = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        res = main._process(raw, "pottery-" + name, options=main.Options(autoIsolate=True))
        photo = Image.open(io.BytesIO(raw)).convert("RGB")
        if res["status"] == "rejected" or not res.get("glbBase64"):
            blank = Image.new("L", (TILE, TILE), 240)
            tiles.append(compose(photo, np.asarray(blank), blank.convert("RGB"),
                                 f"{name} {res['status']}/{res.get('reason')}"))
            continue
        mask = np.asarray(
            Image.open(io.BytesIO(base64.b64decode(res["maskPng"].split(",", 1)[1])))
        )
        plan = deproject(mask)
        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb", force="mesh",
        )
        tiles.append(compose(
            photo, plan, mesh_plan_png(scene),
            f"{name} {res.get('family') or res['modelType']}",
        ))

    cols = 4
    rows = (len(tiles) + cols - 1) // cols
    tw, th = TILE * 3, TILE + 26
    sheet = Image.new("RGB", (cols * tw, rows * th), "white")
    for i, tile in enumerate(tiles):
        sheet.paste(tile, ((i % cols) * tw, (i // cols) * th))
    path = os.path.join(outdir, "plan_sheet.png")
    sheet.save(path)
    print("wrote", path, sheet.size)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/opencode/vis/plan")
    args = ap.parse_args()
    main_sheet(args.out)
