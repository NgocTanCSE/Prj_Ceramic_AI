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
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import mask as M, main, silhouette as S
from scripts.check_iou import rasterize
from scripts.fidelity import project

SAMPLES = "FE/src/data/processed"


def width_profile(grid):
    rows = np.nonzero(grid.any(axis=1))[0]
    if rows.size == 0:
        return None
    sub = grid[rows.min():rows.max() + 1]
    widths = sub.sum(axis=1).astype(np.float64)
    return widths / max(widths.max(), 1e-9)


def compare(widths_a, widths_b, samples=40):
    idx = np.linspace(0, 1, samples)
    def sample(w):
        pos = idx * (len(w) - 1)
        i0 = np.floor(pos).astype(int)
        i1 = np.minimum(len(w) - 1, i0 + 1)
        f = pos - i0
        return w[i0] * (1 - f) + w[i1] * f
    a, b = sample(widths_a), sample(widths_b)
    scale_a = a.max()
    scale_b = b.max()
    a = a / max(scale_a, 1e-9)
    b = b / max(scale_b, 1e-9)
    err = np.abs(a - b)
    return float(err.mean()), float(err.max())


def trimmed_mask(mask, prof):
    y0, y1 = prof["rowEnd"], prof["rowStart"]
    cropped = mask[y0:y1 + 1]
    if cropped.size == 0:
        return None
    ys, xs = np.nonzero(cropped)
    if len(xs) == 0:
        return None
    return cropped[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def fit_square(arr, size=256):
    h, w = arr.shape
    scale = (size - 1) / max(h, w)
    nh, nw = max(1, int(round(h * scale))), max(1, int(round(w * scale)))
    small = arr[np.ix_((np.arange(nh) / scale).astype(int).clip(0, h - 1),
                       (np.arange(nw) / scale).astype(int).clip(0, w - 1))]
    out = np.zeros((size, size), dtype=bool)
    oy, ox = (size - nh) // 2, (size - nw) // 2
    out[oy:oy + nh, ox:ox + nw] = small
    return out


if __name__ == "__main__":
    seg = M.Segmenter("u2netp", 256)
    print(f"{'name':<11} {'aspPho':>7} {'aspMesh':>8} {'aspErr%':>8} "
          f"{'wErrAvg':>8} {'wErrMax':>8} {'IoU':>6}")
    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        mask, _ = seg.alpha_mask(open(os.path.join(SAMPLES, fn), "rb").read())
        prof = S.measure_profile(mask, S.bbox_of(mask), name.split("-")[0])
        trimmed = trimmed_mask(mask, prof)
        if trimmed is None:
            continue
        res = main._process(open(os.path.join(SAMPLES, fn), "rb").read(), "pottery-" + name)
        if res["status"] == "rejected":
            continue
        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb", force="mesh",
        )
        # R7: silhouette của mô hình phải được chiếu ở ĐÚNG góc nâng của ảnh
        # (vision đo được), không phải chiếu thẳng trước. Chiếu e=0 làm dáng cao
        # bị coi là quá cao (mug-001: 9.0% ở đây vs 4.3% đo đúng góc).
        elev_deg = res.get("viewElevationDeg")
        elev = math.radians(elev_deg) if isinstance(elev_deg, (int, float)) else 0.0
        mesh_sil = rasterize(project(scene.vertices, elev), scene.faces)
        photo_sil = fit_square(trimmed)
        wa = width_profile(mesh_sil)
        wb = width_profile(photo_sil)
        avg, mx = compare(wa, wb)
        asp_photo = trimmed.shape[0] / trimmed.shape[1]
        mrows = np.nonzero(mesh_sil.any(axis=1))[0]
        mcols = np.nonzero(mesh_sil.any(axis=0))[0]
        asp_mesh = (mrows.max() - mrows.min() + 1) / max(1, mcols.max() - mcols.min() + 1)
        u = (mesh_sil | photo_sil).sum()
        iou = float((mesh_sil & photo_sil).sum() / u) if u else 0.0
        asp_err = abs(asp_mesh - asp_photo) / max(asp_photo, 1e-6) * 100
        rows.append((name, res["status"], asp_photo, asp_mesh, asp_err, avg, mx, iou))

    rows.sort(key=lambda r: -r[4])
    for name, status, ap, am, ae, avg, mx, iou in rows:
        print(f"{name:<11} {ap:7.3f} {am:8.3f} {ae:8.1f} {avg:8.3f} {mx:8.3f} {iou:6.3f}")

    ok = [r for r in rows if r[1] == "ok"]
    print()
    print(f"ok n={len(ok)}  aspErr mean={np.mean([r[4] for r in ok]):.1f}%  "
          f"wErr mean={np.mean([r[5] for r in ok]):.3f}  IoU mean={np.mean([r[7] for r in ok]):.3f}")
    worst = sorted(ok, key=lambda r: r[5])[-3:]
    print("worst width-profile: " + ", ".join(f"{r[0]}={r[5]:.3f}" for r in worst))
    worst_asp = sorted(ok, key=lambda r: -r[4])[:3]
    print("worst aspect: " + ", ".join(f"{r[0]}={r[4]:.1f}%" for r in worst_asp))
