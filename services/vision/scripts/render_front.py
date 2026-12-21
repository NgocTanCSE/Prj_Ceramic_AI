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

import argparse
import io
import os
import sys

import numpy as np
import trimesh
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import mask as M, main, texture as T

SAMPLES = "FE/src/data/processed"


def render_front(mesh, texture, size=320):
    verts = mesh.vertices
    faces = mesh.faces
    uv = mesh.visual.uv

    x, y, z = verts[:, 0], verts[:, 1], verts[:, 2]
    lo_x, hi_x = float(x.min()), float(x.max())
    lo_y, hi_y = float(y.min()), float(y.max())
    pad = 0.06
    span = max(hi_x - lo_x, hi_y - lo_y) * (1.0 + pad)
    cx = (lo_x + hi_x) / 2.0
    cy = (lo_y + hi_y) / 2.0

    depth = np.full((size, size), -1e9)
    color = np.zeros((size, size, 3), dtype=np.float32)
    tex = np.asarray(texture.convert("RGB"), dtype=np.float32) / 255.0
    th, tw = tex.shape[:2]

    sx = cx - span / 2.0
    sy = cy - span / 2.0

    def to_px(vx, vy):
        return ((vx - sx) / span * (size - 1), (1.0 - (vy - sy) / span) * (size - 1))

    for tri in faces:
        p0, p1, p2 = verts[tri]
        t0, t1, t2 = uv[tri]
        pts = []
        for p in (p0, p1, p2):
            px, py = to_px(p[0], p[1])
            pts.append((px, py, p[2]))
        (ax, ay, az), (bx, by, bz), (cx2, cy2, cz) = pts
        x0 = int(max(0, np.floor(min(ax, bx, cx2))))
        x1 = int(min(size - 1, np.ceil(max(ax, bx, cx2))))
        y0 = int(max(0, np.floor(min(ay, by, cy2))))
        y1 = int(min(size - 1, np.ceil(max(ay, by, cy2))))
        if x1 < x0 or y1 < y0:
            continue
        denom = (by - cy2) * (ax - cx2) + (cx2 - bx) * (ay - cy2)
        if abs(denom) < 1e-12:
            continue
        for py in range(y0, y1 + 1):
            for px in range(x0, x1 + 1):
                w1 = ((by - cy2) * (px - cx2) + (cx2 - bx) * (py - cy2)) / denom
                w2 = ((cy2 - ay) * (px - cx2) + (ax - cx2) * (py - cy2)) / denom
                w3 = 1.0 - w1 - w2
                if w1 < -1e-6 or w2 < -1e-6 or w3 < -1e-6:
                    continue
                zz = w1 * az + w2 * bz + w3 * cz
                if zz <= depth[py, px]:
                    continue
                depth[py, px] = zz
                u = w1 * t0[0] + w2 * t1[0] + w3 * t2[0]
                v = w1 * t0[1] + w2 * t1[1] + w3 * t2[1]
                ti = int(np.clip(1.0 - v, 0.0, 1.0) * (th - 1))
                tj = int((u % 1.0) * (tw - 1))
                color[py, px] = tex[ti, tj]

    out = np.zeros((size, size, 3), dtype=np.uint8)
    vis = depth > -1e8
    out[vis] = (np.clip(color[vis], 0, 1) * 255).astype(np.uint8)
    out[~vis] = 255
    return Image.fromarray(out)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("name")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    raw = open(os.path.join(SAMPLES, f"pottery-{args.name}.png"), "rb").read()
    res = main._process(raw, "pottery-" + args.name)
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(__import__("base64").b64decode(res["glbBase64"])),
        file_type="glb", force="mesh",
    )
    tex = scene.visual.material.baseColorTexture
    img = render_front(scene, tex, 320)
    out = args.out or f"/tmp/opencode/render_{args.name}.png"
    img.save(out)
    orig = Image.open(os.path.join(SAMPLES, f"pottery-{args.name}.png")).convert("RGB").resize((320, 320))
    sheet = Image.new("RGB", (650, 320), "white")
    sheet.paste(orig, (0, 0))
    sheet.paste(img, (330, 0))
    sheet.save(out.replace(".png", "_pair.png"))
    print("wrote", out.replace(".png", "_pair.png"))
