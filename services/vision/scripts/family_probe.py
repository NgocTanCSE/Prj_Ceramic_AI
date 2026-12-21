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

"""Đo các đặc trưng phân biệt HỌ DÁNG trên silhouette (đĩa tròn / vuông / lá / ...).

Chạy: python3 services/vision/scripts/family_probe.py
In ra: fillRatio (diện tích / diện tích bbox), ellipseIoU, aspect, và biên độ
sóng hài k=2..8 sau khi khử phối cảnh (deproject). Đây là các con số dùng để
đặt ngưỡng trong `silhouette.classify_family`.
"""

import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import mask as M
from app import pipeline, silhouette

SAMPLES = "FE/src/data/processed"


def radial_harmonics(mask, bins=256, kmax=8):
    plan = pipeline._deprojected_spectrum(mask, bins)
    if plan is None:
        return None
    amps = plan["amps"]
    return {
        "aspect": round(float(plan["aspect"]), 3),
        **{k: round(float(amps[k]), 4) for k in range(2, min(kmax, len(amps) - 1) + 1)},
    }


def describe(name, mask):
    box = silhouette.bbox_of(mask)
    bw = box["maxX"] - box["minX"] + 1
    bh = box["maxY"] - box["minY"] + 1
    area = float(mask.sum())
    geo = silhouette.analyze_geometry(mask, box)
    m = geo["metrics"]
    n = silhouette.count_objects(mask)
    harm = radial_harmonics(mask)
    print(
        f"{name:<9} n={n} {geo['status']:<9} fill={area / max(1, bw * bh):.3f} "
        f"ellipseIoU={m['ellipseIoU']:.3f} asp={bw / max(1, bh):.3f} "
        f"harm={harm}"
    )


if __name__ == "__main__":
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        m, _src = M.Segmenter("u2netp").alpha_mask(raw)
        if int(m.sum()) < 50:
            print(f"{name:<9} (no mask)")
            continue
        describe(name, m)
