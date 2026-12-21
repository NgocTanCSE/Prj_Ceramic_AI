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

"""Đo hình dạng MẶT BẰNG (plan) của mesh so với silhouette ảnh — nhìn từ trên.

fidelity.py chiếu ở góc nâng của FE, nên với đĩa nó chỉ so được hình ellipse
(không thấy được đĩa vuông hay đĩa lá). Script này chiếu THẲNG TỪ TRÊN: nếu
đĩa vuông/lá được dựng đúng, plan silhouette phải là hình vuông/lá; nếu pipeline
chỉ biết dựng tròn xoay, plan silhouette sẽ là hình tròn và IoU plan sẽ thấp.

Chạy: python3 services/vision/scripts/plan_shape_check.py
"""

import base64
import io
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

from app import main
from scripts.fidelity import fit_mask, rasterize

SAMPLES = "FE/src/data/processed"

# Mask ảnh còn nhiễu viền vài pixel; ngưỡng dưới đây là "khớp hình" chứ không
# phải "khớp từng pixel".
MIN_PLAN_IOU = 0.88


def plan_grid(vertices, faces, size=256):
    """Chiếu (x, z) — bỏ trục đứng y — rồi tô tam giác."""
    xy = vertices[:, [0, 2]]
    return rasterize(xy, faces, size=size)


def undisplace(mask, size=256):
    """Khử phối cảnh: kéo silhouette ellipse của ảnh về đúng MẶT BẰNG tròn.

    Vì sao bắt buộc: ảnh nhìn nghiêng nên hình chiếu của một mặt tròn là ellipse.
    So trực tiếp mesh (mặt bằng tròn) với silhouette ảnh (ellipse) thì MỌI vật
    đều "sai" — kể cả bình tròn xoay hoàn hảo. Phải bóp ảnh về mặt bằng trước.
    """
    import cv2

    src = (np.asarray(mask) > 0).astype(np.uint8)
    contours, _ = cv2.findContours(src, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return np.zeros((size, size), dtype=bool)
    contour = max(contours, key=cv2.contourArea)
    if len(contour) < 5:
        return np.zeros((size, size), dtype=bool)
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a, b = max(d1, d2) / 2.0, min(d1, d2) / 2.0
    if a <= 1e-6 or b <= 1e-6:
        return np.zeros((size, size), dtype=bool)
    # Giữ trục dài làm bán kính, kéo trục ngắn ra bằng trục dài ⇒ hình tròn.
    scale = (size * 0.46) / a
    theta = np.radians(ang if d1 >= d2 else ang + 90.0)
    ca, sa = math.cos(theta), math.sin(theta)
    m = np.array([
        [scale * ca, scale * sa, -(scale * ca * cx + scale * sa * cy) + size / 2.0],
        [-scale * sa, scale * ca, (scale * sa * cx - scale * ca * cy) + size / 2.0],
    ], dtype=np.float64)
    warped = cv2.warpAffine(src, m, (size, size),
                            flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
                            borderMode=cv2.BORDER_CONSTANT)
    return warped > 0


def plan_metrics(mesh_sil, photo_sil):
    inter = float((mesh_sil & photo_sil).sum())
    union = float((mesh_sil | photo_sil).sum())
    iou = inter / union if union else 0.0
    return {"planIoU": round(iou, 4)}


def corner_squareness(grid):
    """Mức "vuông" của outline: tỉ lệ bán kính ở hướng 45° so với hướng trục."""
    ys, xs = np.nonzero(grid)
    if xs.size == 0:
        return None
    cx, cy = xs.mean(), ys.mean()
    r = np.hypot(xs - cx, ys - cy)
    ang = np.arctan2(ys - cy, xs - cx)
    axis = r[(np.abs(np.cos(ang)) > 0.985) | (np.abs(np.sin(ang)) > 0.985)]
    diag = r[(np.abs(np.abs(np.cos(ang)) - 0.7071) < 0.03)]
    if axis.size == 0 or diag.size == 0:
        return None
    return float(np.percentile(diag, 60) / max(1e-6, np.percentile(axis, 60)))


def run():
    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        res = main._process(raw, "pottery-" + name, options=main.Options(autoIsolate=True))
        if res["status"] == "rejected" or not res.get("glbBase64"):
            rows.append((name, res["status"], None, None, None))
            continue
        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb",
            force="mesh",
        )
        mesh_sil = plan_grid(scene.vertices, scene.faces)
        mask = np.asarray(
            Image.open(io.BytesIO(base64.b64decode(res["maskPng"].split(",", 1)[1])))
        ) > 128
        photo_sil = undisplace(mask)
        m = plan_metrics(mesh_sil, photo_sil)
        rows.append((
            name, res["status"], res["modelType"],
            m["planIoU"], (corner_squareness(photo_sil), corner_squareness(mesh_sil)),
        ))
    return rows


if __name__ == "__main__":
    rows = run()
    print(f"{'name':<11} {'status':<9} {'type':<6} {'planIoU':>7}  sq(photo/mesh)")
    for name, status, mtype, iou, sq in rows:
        if iou is None:
            print(f"{name:<11} {status:<9} {str(mtype):<6}       —")
            continue
        print(f"{name:<11} {status:<9} {str(mtype):<6} {iou:>7.3f}  "
              f"{sq[0]:.3f}/{sq[1]:.3f}")
    ok = [r for r in rows if r[3] is not None]
    bad = [r[0] for r in ok if r[3] < MIN_PLAN_IOU]
    print()
    print(f"plan-IoU trung bình={np.mean([r[3] for r in ok]):.3f}  "
          f"dưới {MIN_PLAN_IOU}: {bad}")
