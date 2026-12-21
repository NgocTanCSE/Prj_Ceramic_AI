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

import os
import sys

import numpy as np
import trimesh

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main

SAMPLES = "FE/src/data/processed"


def rasterize(vertices, faces, size=256):
    grid = np.zeros((size, size), dtype=bool)
    xy = vertices[:, [0, 1]]
    lo = xy.min(axis=0)
    hi = xy.max(axis=0)
    span = np.maximum(hi - lo, 1e-9)
    scale = (size - 1) / float(span.max())
    norm = (xy - lo) * scale
    norm[:, 0] += (size - 1 - span[0] * scale) / 2.0
    norm[:, 1] += (size - 1 - span[1] * scale) / 2.0
    norm[:, 1] = (size - 1) - norm[:, 1]
    tris = norm[faces]
    for tri in tris:
        x0 = int(max(0, np.floor(tri[:, 0].min())))
        x1 = int(min(size - 1, np.ceil(tri[:, 0].max())))
        y0 = int(max(0, np.floor(tri[:, 1].min())))
        y1 = int(min(size - 1, np.ceil(tri[:, 1].max())))
        if x1 < x0 or y1 < y0:
            continue
        (ax, ay), (bx, by), (cx, cy) = tri
        denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(denom) < 1e-12:
            continue
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                w1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / denom
                w2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / denom
                w3 = 1.0 - w1 - w2
                if w1 >= -1e-6 and w2 >= -1e-6 and w3 >= -1e-6:
                    grid[y, x] = True
    return grid


def fit_mask(mask, size=256):
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return np.zeros((size, size), dtype=bool)
    crop = mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1].astype(bool)
    h, w = crop.shape
    scale = (size - 1) / max(h, w)
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    ys2 = (np.arange(nh) / scale).astype(int).clip(0, h - 1)
    xs2 = (np.arange(nw) / scale).astype(int).clip(0, w - 1)
    small = crop[np.ix_(ys2, xs2)]
    out = np.zeros((size, size), dtype=bool)
    oy = (size - nh) // 2
    ox = (size - nw) // 2
    out[oy:oy + nh, ox:ox + nw] = small
    return out


def main_check():
    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        res = main._process(raw, "pottery-" + name, options=main.Options(wantMask=True))
        if res["status"] == "rejected":
            rows.append((name, res["status"], None, res["modelType"]))
            continue
        payload = res["glbBase64"]
        import base64

        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(payload)),
            file_type="glb",
            force="mesh",
        )
        mesh_sil = rasterize(scene.vertices, scene.faces)
        mask_b64 = res["maskPng"].split(",", 1)[1]
        import io

        from PIL import Image

        mask = np.asarray(Image.open(io.BytesIO(base64.b64decode(mask_b64)))) > 128
        photo_sil = fit_mask(mask)
        union = (mesh_sil | photo_sil).sum()
        iou = float((mesh_sil & photo_sil).sum() / union) if union else 0.0
        rows.append((name, res["status"], iou, res["modelType"]))
    return rows


if __name__ == "__main__":
    rows = main_check()
    for name, status, iou, mtype in rows:
        print(f"{name:<11} {status:<9} {str(mtype):<6} " + (f"IoU={iou:.4f}" if iou is not None else ""))
    vals = [r[2] for r in rows if r[2] is not None and r[1] == "ok"]
    print()
    print(f"ok models={len(vals)} mean IoU={np.mean(vals):.4f} min={np.min(vals):.4f}")
    partial = [r[2] for r in rows if r[2] is not None and r[1] == "partial"]
    if partial:
        print(f"partial models={len(partial)} (plan view - front IoU not comparable)")
