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

"""Dựng bảng so sánh ẢNH GỐC | 3D ở ĐÚNG góc nâng đo từ ảnh (và phía sau 180°).

Chạy: python3 services/vision/scripts/compare_sheet.py [--out DIR]
Đây là bài kiểm tra "nhìn bằng mắt" đi kèm `fidelity.py` (số đo).
"""

import argparse
import base64
import io
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main, mask as M
from scripts.fidelity import render_view

SAMPLES = "FE/src/data/processed"
TILE = 240


def _on_paper(pixels, covered):
    """Đặt lên nền giấy dùng MASK PHỦ, không dựa vào độ sáng pixel."""
    bg = Image.new("RGB", (pixels.shape[1], pixels.shape[0]), (250, 248, 244))
    mask = Image.fromarray((covered.astype(np.uint8) * 255), mode="L")
    return Image.composite(Image.fromarray(pixels), bg, mask)


def compose(photo, front, back, label, detail):
    sheet = Image.new("RGB", (TILE * 2, TILE + 26), "white")
    sheet.paste(photo.resize((TILE, TILE), Image.LANCZOS), (0, 0))
    # 3D mặt trước và mặt sau cạnh nhau — giữ ĐÚNG tỉ lệ khung hình,
    # chỉ thu nhỏ vừa ô (trước đây ép vào nửa ô nên dáng bị bóp méo → kết luận sai).
    for i, img in enumerate((front, back)):
        cell = TILE // 2
        scaled = img.copy()
        scaled.thumbnail((cell - 4, TILE - 4), Image.LANCZOS)
        ox = TILE + i * cell + (cell - scaled.width) // 2
        oy = (TILE - scaled.height) // 2
        sheet.paste(scaled, (ox, oy))
    draw = ImageDraw.Draw(sheet)
    draw.text((6, TILE + 6), f"{label}  {detail}", fill=(30, 30, 30))
    return sheet


def main_sheet(outdir):
    os.makedirs(outdir, exist_ok=True)
    tiles = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        photo = Image.open(io.BytesIO(raw)).convert("RGB")
        res = main._process(raw, "pottery-" + name)
        elevation = res.get("viewElevationDeg")
        if res["status"] == "rejected" or not res.get("glbBase64"):
            detail = f"{res['status']}/{res.get('reason')}"
            blank = Image.new("RGB", (TILE, TILE), (232, 232, 232))
            tiles.append(compose(photo, blank, blank, name, detail))
            continue

        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb", force="mesh",
        )
        tex = scene.visual.material.baseColorTexture

        # Góc nâng: dùng số đo của ảnh (R7), xoay quanh trục X rồi chiếu.
        e = math.radians(elevation) if isinstance(elevation, (int, float)) else 0.24
        rot = trimesh.transformations.rotation_matrix(e, [1.0, 0.0, 0.0])
        tilted = scene.copy()
        tilted.apply_transform(rot)
        front_px, front_cov = render_view(tilted, tex)
        front = _on_paper(front_px, front_cov)

        back_scene = tilted.copy()
        back_scene.vertices[:, 2] *= -1.0
        back_scene.faces = back_scene.faces[:, ::-1]
        back_px, back_cov = render_view(back_scene, tex)
        back = _on_paper(back_px, back_cov)

        detail = f"{res['status']} e={elevation}° {res['modelType']}"
        tiles.append(compose(photo, front, back, name, detail))

    cols = 4
    rows = (len(tiles) + cols - 1) // cols
    tw, th = TILE * 2, TILE + 26
    sheet = Image.new("RGB", (cols * tw, rows * th), "white")
    for i, tile in enumerate(tiles):
        sheet.paste(tile, ((i % cols) * tw, (i // cols) * th))
    path = os.path.join(outdir, "sheet.png")
    sheet.save(path)
    print("wrote", path, sheet.size)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/opencode/vis/sheet")
    args = ap.parse_args()
    main_sheet(args.out)
