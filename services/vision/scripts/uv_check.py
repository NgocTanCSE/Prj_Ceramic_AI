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
import os
import sys

import numpy as np
import trimesh
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import mask as M, main, texture as T
from scripts.render_check import front_mae
from scripts.render_front import render_front

SAMPLES = "FE/src/data/processed"
NAMES = ["mug-001", "mug-002", "mug-003", "mug-004", "mug-005", "mug-006",
         "bowl-002", "bowl-004", "bowl-005",
         "vase-001", "vase-002", "vase-003", "vase-004", "vase-006"]


def uv_ortho(mesh):
    v = mesh.vertices
    x, y = v[:, 0], v[:, 1]
    r = float(np.abs(x).max()) or 1.0
    u = 0.5 + 0.5 * (x / r)
    vv = 1.0 - (y - float(y.min())) / max(1e-9, float(np.ptp(y)))
    return np.stack([u, vv], axis=1)


def uv_azimuth(mesh):
    v = mesh.vertices
    x, y, z = v[:, 0], v[:, 1], v[:, 2]
    phi = np.arctan2(x, z)
    front = np.abs(phi) <= (np.pi / 2.0)
    u = np.where(front, 0.5 + phi / np.pi,
                 0.5 + np.sign(phi) * (1.0 - np.abs(phi) / np.pi))
    vv = 1.0 - (y - float(y.min())) / max(1e-9, float(np.ptp(y)))
    return np.stack([u, vv], axis=1)


def rotate(mesh, deg):
    matrix = trimesh.transformations.rotation_matrix(np.deg2rad(deg), [0, 1, 0])
    out = mesh.copy()
    out.apply_transform(matrix)
    return out


def smear_score(image, size=256):
    rgb = np.asarray(image.convert("RGB"), dtype=np.float64)
    vis = (rgb < 254.5).any(axis=2)
    if int(vis.sum()) < 500:
        return None
    rows = np.nonzero(vis.any(axis=1))[0]
    band = slice(int(rows.min() + 0.25 * np.ptp(rows)), int(rows.min() + 0.75 * np.ptp(rows)))
    band_rgb = rgb[band]
    band_vis = vis[band]
    grad = np.abs(np.diff(band_rgb, axis=1)).sum(axis=2)
    pair = band_vis[:, 1:] & band_vis[:, :-1]
    if int(pair.sum()) < 200:
        return None
    return float(grad[pair].mean())


if __name__ == "__main__":
    seg = M.Segmenter("u2netp", 256)
    cache = {}
    for n in NAMES:
        raw = open(os.path.join(SAMPLES, f"pottery-{n}.png"), "rb").read()
        mask, _ = seg.alpha_mask(raw)
        res = main._process(raw, "pottery-" + n)
        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb", force="mesh",
        )
        tex, _ = T.build_texture(raw, mask)
        cache[n] = (scene, tex, mask, Image.open(os.path.join(SAMPLES, f"pottery-{n}.png")))

    for label, fn in [("ortho-mirror", uv_ortho), ("azimuth-mirror", uv_azimuth)]:
        front, side = [], []
        for n in NAMES:
            scene, tex, mask, photo = cache[n]
            mesh = scene.copy()
            mesh.visual.uv = fn(mesh)
            front.append(front_mae(render_front(mesh, tex, 256), photo, mask))
            for angle in (75, 90, 105):
                value = smear_score(render_front(rotate(mesh, angle), tex, 256))
                if value is not None:
                    side.append(value)
        print(f"{label:<16} frontMAE={np.mean(front):6.1f}  sideSmear={np.mean(side):6.2f}")
