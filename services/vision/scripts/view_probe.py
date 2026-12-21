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

"""Tìm đặc trưng ĐO ĐƯỢC để phân biệt "nhìn từ trên" (đĩa) và "nhìn ngang" (bình/cốc/bát).

Vì sao cần: `analyze_geometry` dùng `ellipseIoU >= 0.90` để nhận "nhìn từ trên",
nhưng đĩa LÁ không phải ellipse nên IoU chỉ 0.73-0.83 → bị coi là nhìn ngang và
bị dựng thành BÌNH. Đây là lý do 3 chiếc đĩa lá của plate-001 ra "vase".

Ứng viên (đo trên silhouette):
  convexity   diện tích mask / diện tích bao lồi. Đĩa nhìn từ trên ≈ 1 (phẳng,
              lồi); bình/cốc có cổ thắt, quai → thấp hơn.
  widthCurve  hệ số biến thiên của bề rộng theo hàng: đĩa = lớn (ellipse),
              bình = nhỏ (thân gần thẳng).
  symPolar    độ đối xứng r(θ) sau khử phối cảnh: đĩa ≈ 0.

Chạy: python3 services/vision/scripts/view_probe.py
"""

import os
import sys

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import main, outline as outline_mod, silhouette

SAMPLES = "FE/src/data/processed"


def features(mask):
    m = (np.asarray(mask) > 0).astype(np.uint8)
    contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    area = float(cv2.contourArea(contour))
    hull = cv2.convexHull(contour)
    hull_area = float(cv2.contourArea(hull))
    convexity = area / max(hull_area, 1e-9)

    ys = np.nonzero(m.any(axis=1))[0]
    widths = []
    for y in range(ys.min(), ys.max() + 1):
        cols = np.nonzero(m[y])[0]
        widths.append(float(cols.max() - cols.min() + 1) if cols.size else 0.0)
    widths = np.asarray(widths)
    width_cv = float(widths.std() / max(widths.mean(), 1e-9))
    # Vị trí hàng rộng nhất (0 = đỉnh, 1 = đáy).
    widest_at = float(np.argmax(widths)) / max(1, widths.size - 1)

    plan = outline_mod.plan_outline(mask)
    sym = None
    if plan:
        r = np.asarray(plan["radii"])
        sym = float(np.abs(r - r.mean()).mean())

    return {
        "convexity": round(convexity, 3),
        "widthCv": round(width_cv, 3),
        "widestAt": round(widest_at, 3),
        "planSym": None if sym is None else round(sym, 4),
        "amp": None if not plan else plan["amplitude"],
    }


if __name__ == "__main__":
    seg = main._segmenter
    print(f"{'name':<12} {'convex':>7} {'widthCv':>8} {'widestAt':>9} {'planSym':>8} {'amp':>6}")
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        mask, _src = seg.alpha_mask(open(os.path.join(SAMPLES, fn), "rb").read())
        f = features(mask)
        if f is None:
            continue
        print(f"{name:<12} {f['convexity']:>7} {f['widthCv']:>8} {f['widestAt']:>9} "
              f"{str(f['planSym']):>8} {str(f['amp']):>6}")
