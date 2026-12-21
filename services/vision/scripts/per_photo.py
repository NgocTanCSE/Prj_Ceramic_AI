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
import trimesh
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main
from scripts.check_iou import rasterize, fit_mask

SAMPLES = "FE/src/data/processed"


def front_iou(result):
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb",
        force="mesh",
    )
    mesh_sil = rasterize(scene.vertices, scene.faces)
    mask = np.asarray(Image.open(io.BytesIO(base64.b64decode(
        result["maskPng"].split(",", 1)[1])))) > 128
    photo_sil = fit_mask(mask)
    union = (mesh_sil | photo_sil).sum()
    return float((mesh_sil & photo_sil).sum() / union) if union else 0.0


if __name__ == "__main__":
    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        res = main._process(open(os.path.join(SAMPLES, fn), "rb").read(), "pottery-" + name)
        if res["status"] == "rejected":
            continue
        meta = res.get("latheMeta") or {}
        rows.append((name, res["status"], front_iou(res), res["modelType"],
                     meta.get("photoAspect") or 0.0, meta.get("fitScale") or 0.0))

    rows.sort(key=lambda r: r[2])
    print(f"{'name':<11} {'status':<8} {'IoU':>6} {'type':<6} {'aspPhoto':>9} {'fit':>7}")
    for name, status, iou, mtype, aspect, fit in rows:
        print(f"{name:<11} {status:<8} {iou:6.3f} {mtype:<6} {aspect:9.3f} {fit:7.3f}")
    ok = [r[2] for r in rows if r[1] == "ok"]
    print()
    print(f"ok  n={len(ok)} mean={np.mean(ok):.3f} min={np.min(ok):.3f} max={np.max(ok):.3f}")
    print("worst: " + ", ".join(f"{r[0]}={r[2]:.3f}" for r in rows[:5]))
