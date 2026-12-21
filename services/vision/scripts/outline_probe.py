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

"""Đo đặc trưng ĐƯỜNG VIỀN MẶT BẰNG để thiết kế bộ phân loại họ dáng.

Mỗi mẫu đĩa được khử phối cảnh (deproject theo ellipse fit) rồi lấy r(θ).
Các số đo in ra:
  sym_pi   đối xứng qua tâm  (|r(θ)−r(θ+π)| / r̄)  — vật tròn/vuông cao, lá thấp
  k2       hài bậc 2 (oval / hai đầu nhọn)
  k4       hài bậc 4 (vuông / chữ nhật)
  k6..k8   hài bậc cao (mép sóng, cánh hoa)
  peakiness  độ nhọn của hai đầu trục dài (lá có đầu nhọn, đĩa oval thì không)
"""

import os
import sys

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import main, pipeline, silhouette

SAMPLES = "FE/src/data/processed"
BINS = 256


def outline(mask):
    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL,
                                   cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    if len(contour) < 12:
        return None
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a, b = max(d1, d2) / 2.0, min(d1, d2) / 2.0
    theta = np.radians(ang if d1 >= d2 else ang + 90.0)
    pts = contour.reshape(-1, 2).astype(np.float64)
    ca, sa = np.cos(-theta), np.sin(-theta)
    rel = pts - np.array([cx, cy])
    rx = rel[:, 0] * ca - rel[:, 1] * sa
    ry = (rel[:, 0] * sa + rel[:, 1] * ca) * (a / max(b, 1e-6))
    ang_polar = (np.arctan2(ry, rx) + np.pi) / (2 * np.pi) * BINS
    rad = np.hypot(rx, ry)
    idx = ang_polar.astype(int) % BINS
    r = np.zeros(BINS)
    np.maximum.at(r, idx, rad)
    seen = np.zeros(BINS, dtype=bool)
    seen[np.unique(idx)] = True
    grid = np.arange(BINS, dtype=np.float64)
    r = np.interp(grid, grid[seen], r[seen])
    return r, a / max(b, 1e-6)


def stats(mask):
    got = outline(mask)
    if got is None:
        return None
    r, aspect = got
    mean_r = float(r.mean())
    norm = r / max(mean_r, 1e-9)
    half = BINS // 2
    sym_pi = float(np.abs(norm - np.roll(norm, half)).mean())
    spec = np.abs(np.fft.rfft(norm - 1.0)) * 2.0 / BINS
    # Đầu trục dài: 10% bin quanh θ=0 và θ=π
    k = max(4, BINS // 20)
    tip = np.concatenate([norm[:k], norm[-k:]])
    side = np.concatenate([norm[BINS // 4 - k:BINS // 4 + k],
                           norm[3 * BINS // 4 - k:3 * BINS // 4 + k]])
    peak = float(side.mean() / max(tip.mean(), 1e-9))
    return {
        "aspect": round(aspect, 3),
        "sym_pi": round(sym_pi, 4),
        "peak": round(peak, 3),
        **{f"k{i}": round(float(spec[i]), 4) for i in range(2, 9)},
    }


if __name__ == "__main__":
    seg = main._segmenter
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        mask, _src = seg.alpha_mask(raw)
        n = silhouette.count_objects(mask)
        if n >= 2:
            regions = silhouette.split_objects(mask)
            for i, reg in enumerate(regions):
                s = stats(reg)
                print(f"{name}[{i}] area={int(reg.sum()):<6} {s}")
        else:
            print(f"{name:<11} {'':<6} {stats(mask)}")
