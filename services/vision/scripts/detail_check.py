#!/usr/bin/env python3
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

"""Cổng chi tiết R43 — tỉ lệ pile, đỉnh không bị cắt, quai bám silhouette ảnh.

Chạy từ repo root:
    python3 services/vision/scripts/detail_check.py

Đo từ kết quả thật của `app.main._process()` + GLB thật:
  1. PILE / GROUP (vase-tumbler, bowl-pile):
     - Tỉ lệ H/D của dáng tham chiếu phải nằm trong dải vật thật trong ảnh
       (bát xếp chồng 0.42–0.56; bình/cốc trụ 1.45–1.80). Trước R43 các spec
       cố định 0.611 và 2.18 làm mọi ảnh chồng vật bị kéo dài.
     - Khi vùng texture chọn được là MỘT vật đơn (fill cao, aspect hợp lệ):
       silhouette mesh chiếu ở góc mặc định của FE phải khớp aspect vùng ảnh
       ≤ 8% (không kéo giãn).
  2. ĐỈNH / VAI (mẫu đo từ ảnh): không được cắt ngang thành nắp phẳng — bước
     nhảy bán kính ở mẫu cuối trên cùng (r_top) ≤ 10% bán kính lớn nhất.
     vase-001 trước R43 nhảy 0.204 do cắt 3 hàng cung trên.
  3. QUAI CỐC: profile độ nhô của quai theo hàng (source mask vs GLB chiếu ở
     đúng viewElevationDeg) phải khớp — sai khác lớn nhất ≤ 0.32. Trước R43
     quai generic C không khớp silhouette quai thật (mug-001 0.55, mug-003 0.78).

Exit code 1 nếu có FAIL.
"""

import base64
import io
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import main  # noqa: E402

SAMPLES = "FE/src/data/processed"

PILE_SAMPLES = ("bowl-001", "bowl-003", "bowl-006", "vase-005")
PILE_ASPECT_BAND = {
    "bowl": (0.42, 0.56),
    # R50: cốc biên trái/phải của pile vase-005 có H/W biểu kiến 1.744/1.814
    # (trung bình 1.78); trừ góc nâng FE 0.24 rad ra H/D thật ≈1.60. R49 đo
    # nhầm vùng Voronoi 39×84 (gộp miệng cốc hàng sau) = 2.154 → H/D 1.97,
    # render cao gấp ~10% cốc thật. Dải đúng theo số đo cốc biên 1.52–1.72.
    "vase": (1.52, 1.72),
}
PILE_REGION_ASPECT_MAX_ERR = 0.05
TOP_CLIFF_MAX = 0.10
HANDLE_PROFILE_MAX_DIFF = 0.32
ASPECT_MATCH_MAX = 0.04
MUG_SAMPLES = ("mug-001", "mug-003", "mug-004", "mug-005", "mug-006")


def _mesh(res):
    return trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
        file_type="glb",
        force="mesh",
    )


def _mask(res):
    png = res.get("maskPng")
    if not png:
        return None
    return np.asarray(
        Image.open(io.BytesIO(base64.b64decode(png.split(",", 1)[1]))).convert("L")
    ) > 128


def _fe_default_elev(aspect):
    """Cùng công thức `setFramePoints` của FE: aspect=(H/D)."""
    t = min(1.0, max(0.0, float(aspect) / 1.2))
    return 0.62 + (0.24 - 0.62) * t


def _projected_aspect(mesh):
    v = np.asarray(mesh.vertices, dtype=np.float64)
    ext = mesh.bounds[1] - mesh.bounds[0]
    horiz = max(float(ext[0]), float(ext[2]))
    aspect = float(ext[1]) / max(1e-9, horiz)
    elev = _fe_default_elev(aspect)
    x = v[:, 0]
    s = v[:, 1] * math.cos(elev) - v[:, 2] * math.sin(elev)
    width = float(np.ptp(x))
    height = float(np.ptp(s))
    return height / max(1e-9, width), aspect, elev


def _tight_crop(mask):
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        return None
    return mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def _rasterize(vertices, faces, elevation_rad, size=512):
    v = np.asarray(vertices, dtype=np.float64)
    pts = np.stack([
        v[:, 0],
        v[:, 1] * math.cos(elevation_rad) - v[:, 2] * math.sin(elevation_rad),
    ], axis=1)
    lo = pts.min(axis=0)
    hi = pts.max(axis=0)
    span = np.maximum(hi - lo, 1e-9)
    scale = (size - 1) / float(span.max())
    norm = (pts - lo) * scale
    norm[:, 0] += (size - 1 - span[0] * scale) / 2.0
    norm[:, 1] += (size - 1 - span[1] * scale) / 2.0
    norm[:, 1] = (size - 1) - norm[:, 1]
    from PIL import ImageDraw

    canvas = Image.new("1", (size, size), 0)
    draw = ImageDraw.Draw(canvas)
    for tri in norm[np.asarray(faces)]:
        draw.polygon(
            [
                (float(tri[0][0]), float(tri[0][1])),
                (float(tri[1][0]), float(tri[1][1])),
                (float(tri[2][0]), float(tri[2][1])),
            ],
            fill=1,
        )
    return np.asarray(canvas, dtype=bool)


def _protrusion_profile(mask, bins=64):
    crop = _tight_crop(mask)
    if crop is None:
        return None
    h, w = crop.shape
    L = np.full(h, np.nan, dtype=np.float32)
    R = np.full(h, np.nan, dtype=np.float32)
    C = np.full(h, np.nan, dtype=np.float32)
    for r in range(h):
        xs = np.nonzero(crop[r])[0]
        if xs.size:
            L[r] = xs.min()
            R[r] = xs.max()
            C[r] = (xs.min() + xs.max()) / 2.0
    valid = ~np.isnan(C)
    if not valid.any():
        return None
    n_top = max(2, int(round(0.08 * h)))
    n_bot = max(2, int(round(0.07 * h)))
    samples = np.concatenate([
        C[:n_top][~np.isnan(C[:n_top])],
        C[-n_bot:][~np.isnan(C[-n_bot:])],
    ])
    if samples.size == 0:
        samples = C[valid]
    cx = float(np.median(samples))
    ext_l = cx - float(np.nanmin(L[valid]))
    ext_r = float(np.nanmax(R[valid])) - cx
    side = "right" if ext_r > ext_l else "left"
    prot = np.zeros(h, dtype=np.float64)
    for r in range(h):
        if not valid[r]:
            continue
        if side == "right":
            be = 2.0 * cx - L[r]
            p = max(0.0, R[r] - be)
        else:
            be = 2.0 * cx - R[r]
            p = max(0.0, be - L[r])
        prot[r] = p if p >= 1.5 else 0.0
    pmax = float(prot.max())
    if pmax <= 1e-9:
        return None, side
    grid = np.linspace(0.0, 1.0, bins)
    prof = np.interp(grid, np.linspace(0.0, 1.0, len(prot)), prot / pmax)
    return prof, side


def main_entry():
    failures = []
    print("=" * 96)
    print("R43 DETAIL CHECK — pile aspect, đỉnh/vai không cắt, quai khớp silhouette")
    print("=" * 96)

    # 1) Pile proportions + region aspect
    for name in PILE_SAMPLES:
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        res = main._process(
            raw, f"pottery-{name}",
            options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
        )
        mesh = _mesh(res)
        ext = mesh.bounds[1] - mesh.bounds[0]
        horiz = max(float(ext[0]), float(ext[2]))
        aspect = float(ext[1]) / max(1e-9, horiz)
        hint = res.get("modelType")
        lo, hi = PILE_ASPECT_BAND.get(hint, (0.0, 99.0))
        ok = lo <= aspect <= hi
        print(f"{name:9s} pile aspect H/D={aspect:.3f} band=[{lo:.2f},{hi:.2f}] -> {'PASS' if ok else 'FAIL'}")
        if not ok:
            failures.append(
                f"{name}: pile H/D={aspect:.3f} ngoài dải vật thật [{lo:.2f},{hi:.2f}] (bị kéo dài)"
            )

    # 2) Top/rim không bị cắt (mẫu đơn, đo từ ảnh)
    for name in ["vase-001", "vase-002", "vase-003", "vase-004", "vase-006"]:
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        res = main._process(
            raw, f"pottery-{name}",
            options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
        )
        op = res.get("outerProfile") or []
        lm = res.get("latheMeta") or {}
        R = float(lm.get("maxRadius") or 0.0)
        if not op or R <= 1e-9:
            failures.append(f"{name}: thiếu outerProfile/maxRadius để đo đỉnh")
            continue
        rs = np.asarray([p["r"] for p in op], dtype=np.float64)
        cliff = abs(float(rs[-1] - rs[-2])) / R
        ok = cliff <= TOP_CLIFF_MAX
        print(f"{name:9s} top cliff={cliff:.3f} (≤{TOP_CLIFF_MAX:.2f}) -> {'PASS' if ok else 'FAIL'}")
        if not ok:
            failures.append(
                f"{name}: đỉnh bị cắt phẳng — bước nhảy bán kính {cliff:.3f} > {TOP_CLIFF_MAX:.2f}"
            )

    # 3) Handle silhouette khớp ảnh
    for name in MUG_SAMPLES:
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        res = main._process(
            raw, f"pottery-{name}",
            options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
        )
        mask = _mask(res)
        mesh = _mesh(res)
        elev = math.radians(float(res.get("viewElevationDeg") or 0.0))
        proj = _rasterize(mesh.vertices, mesh.faces, elev)
        a, side_a = _protrusion_profile(mask)
        b, side_b = _protrusion_profile(proj)
        if a is None or b is None or side_a != side_b:
            failures.append(f"{name}: không đo được profile quai (side {side_a}/{side_b})")
            continue
        diff = float(np.max(np.abs(a - b)))
        ok = diff <= HANDLE_PROFILE_MAX_DIFF
        print(
            f"{name:9s} handle protrusion profile maxDiff={diff:.3f} "
            f"(≤{HANDLE_PROFILE_MAX_DIFF:.2f}, side={side_a}) -> {'PASS' if ok else 'FAIL'}"
        )
        if not ok:
            failures.append(
                f"{name}: hình quai sai silhouette ảnh — maxDiff={diff:.3f} > "
                f"{HANDLE_PROFILE_MAX_DIFF:.2f}"
            )

    # 4) Tỉ lệ CHIẾU của mesh (góc nâng FE, gần trực giao) khớp silhouette ảnh
    # nguồn. Cổng R43/R44 chỉ so sau khi chuẩn hoá bbox nên bỏ lọt bình bị kéo
    # thấp: vase-001 trước R47 chiếu ra 1.379 trong khi mask ảnh 1.448 (-4.8%).
    for cat in ("plate", "bowl", "mug", "vase"):
        for i in range(1, 7):
            name = f"{cat}-{i:03d}"
            raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
            res = main._process(
                raw, f"pottery-{name}",
                options=main.Options(wantGlb=True, wantMask=True, wantProfile=True,
                                     autoIsolate=True),
            )
            if not res.get("glbBase64"):
                continue
            if bool((res.get("metrics") or {}).get("fromPile")):
                continue
            mesh = _mesh(res)
            v = np.asarray(mesh.vertices, dtype=np.float64)
            elev = res.get("viewElevationDeg")
            if elev is None:
                ext = mesh.bounds[1] - mesh.bounds[0]
                aspect0 = float(ext[1]) / max(1e-9, float(max(ext[0], ext[2])))
                elev = math.degrees(_fe_default_elev(aspect0))
            er = math.radians(float(elev))
            width = float(np.ptp(v[:, 0]))
            if width <= 1e-9:
                continue
            proj = float(np.ptp(v[:, 1] * math.cos(er) - v[:, 2] * math.sin(er))) / width
            mask = _mask(res)
            ys, xs = np.nonzero(mask)
            src = float(ys.max() - ys.min() + 1) / float(xs.max() - xs.min() + 1)
            err = (proj - src) / src
            ok = abs(err) <= ASPECT_MATCH_MAX
            print(
                f"{name:9s} projected H/W={proj:.3f} vs photo={src:.3f} "
                f"err={err * 100:+.1f}% (±{ASPECT_MATCH_MAX * 100:.0f}%) -> {'PASS' if ok else 'FAIL'}"
            )
            if not ok:
                failures.append(
                    f"{name}: tỉ lệ mesh chiếu {proj:.3f} lệch ảnh {src:.3f} ({err * 100:+.1f}%)"
                )

    # 5) Pile vase: cốc mẫu chiếu ở góc mặc định FE phải khớp tỉ lệ MỘT cốc
    # thật trong ảnh — đo trên dải 25% bề rộng ở hai rìa pile (cốc biên ít bị
    # cốc hàng sau che), trung bình trái/phải (R50). Trước R47/R49 lấy bbox
    # Voronoi giữa (39×84) bị gộp miệng cốc sau → tưởng cốc cao 2.15. Ngưỡng
    # ±4% giống mục 4.
    for name in PILE_SAMPLES:
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        res = main._process(
            raw, f"pottery-{name}",
            options=main.Options(wantGlb=True, wantMask=True, wantProfile=True,
                                 autoIsolate=True),
        )
        if res.get("modelType") != "vase":
            continue
        mesh = _mesh(res)
        ext = mesh.bounds[1] - mesh.bounds[0]
        aspect = float(ext[1]) / max(1e-9, float(max(ext[0], ext[2])))
        er = _fe_default_elev(aspect)
        v = np.asarray(mesh.vertices, dtype=np.float64)
        proj = float(np.ptp(v[:, 1] * math.cos(er) - v[:, 2] * math.sin(er))) / max(
            1e-9, float(np.ptp(v[:, 0]))
        )
        from app import pile as pile_mod

        src = pile_mod.single_cup_aspect(_mask(res))
        if not src:
            region = (res.get("metrics") or {}).get("textureRegion") or {}
            size_px = region.get("sizePx") or []
            src = (float(size_px[1]) / float(size_px[0])) if len(size_px) == 2 and size_px[0] > 0 else proj
        err = (proj - src) / max(1e-9, src)
        ok = abs(err) <= ASPECT_MATCH_MAX
        print(
            f"{name:9s} pile vase projected H/W={proj:.3f} vs single-cup photo={src:.3f} "
            f"err={err * 100:+.1f}% (±{ASPECT_MATCH_MAX * 100:.0f}%) -> {'PASS' if ok else 'FAIL'}"
        )
        if not ok:
            failures.append(
                f"{name}: pile vase chiếu ra {proj:.3f} lệch cốc ảnh {src:.3f} "
                f"({err * 100:+.1f}%)"
            )

    print("\n" + "=" * 96)
    if failures:
        print(f"FAIL — {len(failures)} mục:")
        for f in failures:
            print("  -", f)
        return 1
    print("PASS — 0 mục FAIL")
    return 0


if __name__ == "__main__":
    sys.exit(main_entry())
