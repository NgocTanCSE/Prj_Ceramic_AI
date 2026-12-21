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

from app import glb as G, mask as M, main, texture as T
from scripts.render_front import render_front

SAMPLES = "FE/src/data/processed"
NAMES = ["mug-001", "mug-002", "mug-003", "mug-004", "mug-005", "mug-006",
         "bowl-002", "bowl-004", "bowl-005",
         "vase-001", "vase-002", "vase-003", "vase-004", "vase-006"]


def _pbr(image):
    return trimesh.visual.material.PBRMaterial(
        name="ceramic", baseColorTexture=image, metallicFactor=0.0,
        roughnessFactor=0.15, doubleSided=False,
    )


def uv_cylindrical(mesh):
    v = mesh.vertices
    x, y, z = v[:, 0], v[:, 1], v[:, 2]
    u = (np.arctan2(z, x) / (2.0 * np.pi)) + 0.5
    vv = (y - float(y.min())) / max(1e-9, float(np.ptp(y)))
    return np.stack([u, vv], axis=1)


def photo_crop(photo, mask, size=256):
    h, w = mask.shape
    ys, xs = np.nonzero(mask)
    sy, sx = photo.height / h, photo.width / w
    box = (int(xs.min() * sx), int(ys.min() * sy),
           int((xs.max() + 1) * sx), int((ys.max() + 1) * sy))
    return photo.convert("RGB").crop(box).resize((size, size), Image.LANCZOS)


def front_mae(rendered, photo, mask, size=256):
    r = np.asarray(rendered.convert("RGB"), dtype=np.float64)
    vis = (r < 254.5).any(axis=2)
    ys, xs = np.nonzero(vis)
    if ys.size < 100:
        return None
    box = r[ys.min():ys.max() + 1, xs.min():xs.max() + 1].astype(np.uint8)
    target = np.asarray(Image.fromarray(box).resize((size, size), Image.LANCZOS), dtype=np.float64)
    ref = np.asarray(photo_crop(photo, mask, size), dtype=np.float64)
    inside = (target < 254.5).any(axis=2)
    if int(inside.sum()) < 500:
        return None
    return float(np.abs(target[inside] - ref[inside]).mean())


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
        cache[n] = (raw, mask, scene, Image.open(os.path.join(SAMPLES, f"pottery-{n}.png")))

    old, new = [], []
    for n in NAMES:
        raw, mask, scene, photo = cache[n]
        flat_tex, _ = T.build_texture(raw, mask)

        m_old = scene.copy()
        m_old.visual = trimesh.visual.TextureVisuals(uv=uv_cylindrical(m_old),
                                                    material=_pbr(flat_tex))
        e_old = front_mae(render_front(m_old, flat_tex, 256), photo, mask)

        baked = scene.visual.material.baseColorTexture
        e_new = front_mae(render_front(scene, baked, 256), photo, mask)

        if e_old is not None and e_new is not None:
            old.append((n, e_old))
            new.append((n, e_new))

    ov = [e for _, e in old]
    nv = [e for _, e in new]
    print(f"{'cylindrical-old':<18} frontMAE mean={np.mean(ov):6.1f} worst={max(ov):6.1f}")
    print(f"{'baked (shipping)':<18} frontMAE mean={np.mean(nv):6.1f} worst={max(nv):6.1f}")
    print()
    for (n, a), (_, b) in zip(old, new):
        print(f"  {n:<11} old={a:6.1f}  new={b:6.1f}  {'better' if b < a else 'worse'}")
