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
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import mask as M, texture as T

SAMPLES = "FE/src/data/processed"
NAMES = ["mug-001", "mug-002", "mug-003", "mug-004", "mug-005", "mug-006",
         "bowl-002", "bowl-004", "bowl-005",
         "vase-001", "vase-002", "vase-003", "vase-004", "vase-006"]


def reference_crop(raw, mask, size):
    img = T._to_rgba(raw)
    native = np.asarray(mask) > 0
    trimmed = T._erode(native, rounds=1)
    if int(trimmed.sum()) >= max(24, int(native.sum() * 0.60)):
        native = trimmed
    mask = native.astype(np.asarray(mask).dtype)
    full = np.asarray(
        Image.fromarray((mask * 255).astype(np.uint8)).resize(img.size, Image.BILINEAR)
    ) > 128
    ys, xs = np.nonzero(full)
    pad = max(2, int(0.02 * max(xs.max() - xs.min(), ys.max() - ys.min())))
    x0, x1 = max(0, int(xs.min()) - pad), min(img.width - 1, int(xs.max()) + pad)
    y0, y1 = max(0, int(ys.min()) - pad), min(img.height - 1, int(ys.max()) + pad)
    crop = img.crop((x0, y0, x1 + 1, y1 + 1)).convert("RGB").resize((size, size), Image.LANCZOS)
    m = full[y0:y1 + 1, x0:x1 + 1]
    mm = Image.fromarray((m * 255).astype(np.uint8)).resize((size, size), Image.BILINEAR)
    return crop, np.asarray(mm) > 128


if __name__ == "__main__":
    seg = M.Segmenter("u2netp", 256)
    print(f"{'name':<11} {'texMAE':>7} {'motif%':>7} {'base':>18} {'verdict':>8}")
    errs = []
    for n in NAMES:
        raw = open(os.path.join(SAMPLES, f"pottery-{n}.png"), "rb").read()
        mask, _ = seg.alpha_mask(raw)
        tex, meta = T.build_texture(raw, mask, 512)
        ref, ref_mask = reference_crop(raw, mask, 512)
        a = np.asarray(tex.convert("RGB"), dtype=np.float64)
        b = np.asarray(ref, dtype=np.float64)
        inner = T._erode(ref_mask, rounds=3)
        region = inner & ~((a > 250).all(axis=2) & (b > 250).all(axis=2))
        if region.sum() < 500:
            print(f"{n:<11} no-region")
            continue
        e = float(np.abs(a[region] - b[region]).mean())
        errs.append(e)
        v = "good" if e < 18 else ("ok" if e < 32 else "bad")
        print(f"{n:<11} {e:7.1f} {meta['motifShare']*100:6.1f}% "
              f"{str(meta['baseColor']):>18} {v:>8}")
    print()
    print(f"n={len(errs)} mean texture MAE={np.mean(errs):.1f} worst={np.max(errs):.1f}")
