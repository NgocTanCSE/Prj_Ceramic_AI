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

"""Cổng bề mặt + vị trí hoa văn (R42) trên 24 mẫu thật.

Đo từ kết quả thật của `app.main._process()`:
  1. `surface` phải có (relief, roughness) và khớp material GLB:
     - mẫu chạm khắc (vase-005: vân nổi đơn sắc) phải có normal map + matte;
     - mẫu men nhẵn/bóng (mug-001, vase-001, bowl-002, ...) phải bóng, không
       gắn normal map giả;
     - roughness không được là một hằng số cho cả 24 mẫu.
  2. Dải đỉnh texture (10% trên) phải giữ đúng ảnh gốc — không bị ghi đè thành
     một mảng phẳng màu miệng (`_opening_rows` cũ làm mất hoa văn đỉnh ở
     vase-005, bowl-002, mug-002, mug-004).
  3. Hoa văn phải nằm đúng chỗ khi chiếu ở đúng góc nâng: hàng texture mà UV
     lấy mẫu (1 - uv.v) phải trùng hàng chiếu trực giao của đỉnh
     S = y·cos e − z·sin e; lệch trung vị ≤ 2%, p90 ≤ 3% chiều cao bbox.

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

from app import main, texture as texture_mod, glb as glb_mod  # noqa: E402

SAMPLES = "FE/src/data/processed"
SIZE = 1024

RELIEF_MIN = 0.45
ROUGH_MATTE_MIN = 0.40
ROUGH_GLOSSY_MAX = 0.30
TOP_BAND_PRESERVED_MAX = 15.0   # RGB L1 trung bình (0..255)
ROUGH_SPREAD_MIN = 0.25
ALIGN_SHIFT_MAX = 0.02          # phần chiều cao bbox
ALIGN_P90_MAX = 0.03


def _all_samples():
    out = []
    for cat in ("plate", "bowl", "mug", "vase"):
        for i in range(1, 7):
            out.append(f"{cat}-{i:03d}")
    return out


def _front_texture(raw, result):
    """Dựng lại đúng dải ảnh nền `front` mà pipeline dùng trước khi ghép lathe."""
    shape_meta = result.get("latheMeta") or {}
    trim = shape_meta.get("trim") or {}
    mask_png = result.get("maskPng")
    mask = np.asarray(
        Image.open(io.BytesIO(base64.b64decode(mask_png.split(",", 1)[1]))).convert("L")
    ) > 128
    tex_mask_png = result.get("_textureMaskPng")
    if tex_mask_png:
        tex_mask = np.asarray(
            Image.open(io.BytesIO(base64.b64decode(tex_mask_png.split(",", 1)[1]))).convert("L")
        ) > 128
    else:
        tex_mask = mask
    axis_px = shape_meta.get("axisX")
    max_r_px = trim.get("maxRowRadius")
    mask_w = float(np.asarray(mask).shape[1])
    body_center = body_half = None
    if axis_px is not None and max_r_px is not None and mask_w > 0:
        body_center = float(axis_px) / mask_w
        body_half = float(max_r_px) * 1.02 / mask_w
    front, meta = texture_mod.build_texture(
        raw, tex_mask, plan=None, body_center=body_center, body_half=body_half
    )
    return front, meta


def _glb_mesh(result):
    return trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb",
        force="mesh",
    )


def _alignment(pid, raw, result, mesh):
    v = np.asarray(mesh.vertices, dtype=np.float64)
    uv = np.asarray(mesh.visual.uv, dtype=np.float64)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)
    tex = np.asarray(mesh.visual.material.baseColorTexture.convert("RGB"))
    mask = np.asarray(
        Image.open(io.BytesIO(base64.b64decode(result["maskPng"].split(",", 1)[1]))).convert("L")
    ) > 128
    h, w = mask.shape
    photo = np.asarray(
        Image.open(io.BytesIO(raw)).convert("RGB").resize((w, h), Image.LANCZOS),
        dtype=np.float64,
    )
    ys, xs = np.nonzero(mask)
    top, bot, left, right = ys.min(), ys.max(), xs.min(), xs.max()
    elev = math.radians(float(result.get("viewElevationDeg") or 0.0))
    radial = np.stack([v[:, 0], np.zeros(len(v)), v[:, 2]], axis=1)
    r = np.linalg.norm(radial, axis=1)
    safe = np.where(r > 1e-9, r, 1.0)
    outward = (normals[:, 0] * radial[:, 0] + normals[:, 2] * radial[:, 2]) / safe
    # Chỉ đo mặt NGOÀI thân: loại vành/mặt trong (normal hướng lên >0.55 —
    # R31 cố ý dùng swatch phẳng), quai (component riêng, R48 lấy men hạt từ
    # dải trái texture nên u có thể >0.02) và vùng swatch.
    handle_mask = glb_mod._handle_vertex_mask(mesh)
    sel = (
        (outward > 0.15) & (normals[:, 1] > -0.5) & (normals[:, 1] <= 0.55)
        & (v[:, 2] > 0) & (uv[:, 0] > 0.02) & (uv[:, 0] < 0.77)
        & (~handle_mask)
    )
    if int(sel.sum()) < 20:
        sel = (outward > 0.15) & (v[:, 2] > 0) & (~handle_mask)
    if int(sel.sum()) < 20:
        return None
    S = v[:, 1] * math.cos(elev) - v[:, 2] * math.sin(elev)
    xmin, xmax = float(v[:, 0].min()), float(v[:, 0].max())
    smin, smax = float(S.min()), float(S.max())
    px = (v[sel, 0] - xmin) / max(1e-9, xmax - xmin) * (right - left) + left
    py = (1.0 - (S[sel] - smin) / max(1e-9, smax - smin)) * (bot - top) + top
    # Chỉ lấy đỉnh chiếu VÀO TRONG mask (cách biên >=2px) — mép silhouette
    # không đại diện cho vị trí in hoa văn và dễ nhiễu.
    pi0 = np.clip(np.round(py).astype(int), 0, h - 1)
    pj0 = np.clip(np.round(px).astype(int), 0, w - 1)
    valid0 = mask[pi0, pj0].copy()
    for dy, dx in ((2, 0), (-2, 0), (0, 2), (0, -2)):
        valid0 &= mask[np.clip(pi0 + dy, 0, h - 1), np.clip(pj0 + dx, 0, w - 1)]
    if int(valid0.sum()) < 30:
        return None
    py = py[valid0]
    # Hàng ảnh của một điểm mặt ngoài khi chiếu trực giao ở góc nâng e:
    #   py_frac = (S - S_min)/(S_max - S_min), S = y·cos e - z·sin e.
    # Hàng texture mà UV lấy mẫu (trimesh lật v): row_frac = 1 - uv.v.
    # Hai đại lượng này phải trùng nhau; lệch chính là hoa văn bị in lệch
    # dọc trên mô hình (bản y-linear cũ lệch -2.7%..-54% tuỳ mẫu).
    py_frac = (py - top) / max(1e-9, bot - top)
    row_uv = 1.0 - np.mod(uv[sel][valid0, 1], 1.0)
    err = row_uv - py_frac
    med = float(np.median(err))
    p90 = float(np.percentile(np.abs(err), 90))
    return med, p90, int(len(py))


def main_entry():
    failures = []
    rows = []
    roughness_by_name = {}
    relief_by_name = {}
    for name in _all_samples():
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        pid = f"pottery-{name}"
        res = main._process(
            raw, pid,
            options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
        )
        surface = res.get("surface")
        if not isinstance(surface, dict):
            failures.append(f"{name}: thiếu result['surface']")
            surface = {}
        relief = float(surface.get("relief", -1))
        rough = float(surface.get("roughness", -1))
        relief_by_name[name] = relief
        roughness_by_name[name] = rough
        mesh = _glb_mesh(res)
        mat = mesh.visual.material
        glb_rough = float(mat.roughnessFactor or 0.0)
        has_normal = getattr(mat, "normalTexture", None) is not None
        has_roughness = getattr(mat, "metallicRoughnessTexture", None) is not None
        # 1) material GLB khớp surface
        if abs(glb_rough - rough) > 0.02:
            failures.append(
                f"{name}: GLB roughnessFactor={glb_rough:.3f} != surface.roughness={rough:.3f}"
            )
        expect_normal = bool(surface.get("normalMap")) and relief >= 0.25
        if has_normal != expect_normal:
            failures.append(
                f"{name}: GLB normalTexture={has_normal} nhưng surface.normalMap={surface.get('normalMap')}"
            )
        if bool(surface.get("roughnessMap")) and not has_roughness:
            failures.append(f"{name}: GLB thiếu metallicRoughnessTexture (roughness map)")
        lathe = res.get("uvMode") == "lathe-decal"
        from_pile = bool((res.get("metrics") or {}).get("fromPile"))
        flat_glaze = bool((res.get("texture") or {}).get("flatGlaze"))
        # 2) dải đỉnh texture giữ đúng ảnh gốc (chỉ texture lathe từ ảnh thật;
        # planar đã deproject còn pile/flatGlaze không dùng ảnh pile làm texture)
        front, fmeta = _front_texture(raw, res)
        glb_tex = np.asarray(mat.baseColorTexture.convert("RGB"), dtype=np.float64)
        ph = glb_tex.shape[0]
        pw = glb_tex.shape[1]
        photo_w = int(round(pw * 0.78))
        top_rows = max(4, int(round(ph * 0.10)))
        src_top = np.asarray(
            front.convert("RGB").resize((photo_w, ph), Image.LANCZOS), dtype=np.float64
        )[:top_rows, :, :]
        got_top = glb_tex[:top_rows, :photo_w, :]
        diff = float(np.abs(got_top - src_top).mean())
        if lathe and not flat_glaze and diff > TOP_BAND_PRESERVED_MAX:
            failures.append(
                f"{name}: dải đỉnh texture bị ghi đè (L1={diff:.1f} > {TOP_BAND_PRESERVED_MAX})"
            )
        # 3) căn hoa văn theo góc nâng. Chỉ đo được khi texture lấy từ CHÍNH ảnh
        # được chiếu (lathe, không phải pile dựng dáng mẫu / men phẳng).
        corr, shift, spread = 1.0, 0.0, 0.0
        if lathe and not from_pile and not flat_glaze:
            al = _alignment(name, raw, res, mesh)
            if al is None:
                failures.append(f"{name}: không đo được căn hoa văn")
                corr, shift, spread = 0.0, 1.0, 1.0
            else:
                shift, spread, n = al
                corr = 1.0 - min(1.0, spread * 20.0)
                if abs(shift) > ALIGN_SHIFT_MAX:
                    failures.append(
                        f"{name}: hoa văn lệch dọc {shift * 100:+.1f}% chiều cao (ngưỡng ±{ALIGN_SHIFT_MAX * 100:.0f}%)"
                    )
                if spread > ALIGN_P90_MAX:
                    failures.append(
                        f"{name}: hoa văn lệch dọc p90={spread * 100:.1f}% chiều cao (> {ALIGN_P90_MAX * 100:.0f}%)"
                    )
        ok = not any(f.startswith(name + ":") for f in failures)
        rows.append((
            name, f"{relief:.2f}", f"{rough:.2f}", f"{glb_rough:.2f}",
            "yes" if has_normal else "no", f"{diff:.1f}",
            f"{shift * 100:+.1f}%/{corr:.2f}",
        ))
        print(
            f"{name:10s} relief={relief:.2f} rough={rough:.2f} glbR={glb_rough:.2f} "
            f"normal={'yes' if has_normal else 'no':3s} topL1={diff:5.1f} "
            f"shift={shift * 100:+5.1f}% p90={spread * 100:4.1f}%"
        )

    # 4) mẫu chạm khắc vs mẫu nhẵn/bóng (dùng đặc điểm ảnh, không hardcode hành vi)
    carved = "vase-005"
    glossy = "mug-001"
    if relief_by_name.get(carved, 0.0) < RELIEF_MIN:
        failures.append(f"{carved}: relief={relief_by_name.get(carved, 0):.2f} < {RELIEF_MIN} (cần lồi lõm)")
    if roughness_by_name.get(carved, 0.0) < ROUGH_MATTE_MIN:
        failures.append(
            f"{carved}: roughness={roughness_by_name.get(carved, 0):.2f} < {ROUGH_MATTE_MIN} (cần mờ/không bóng)"
        )
    for g in (glossy, "vase-001", "vase-003", "bowl-002", "bowl-003"):
        g_relief = relief_by_name.get(g, 1.0)
        g_rough = roughness_by_name.get(g, 1.0)
        if g_relief > 0.25:
            failures.append(f"{g}: relief={g_relief:.2f} > 0.25 (men nhẵn không được gắn bump giả)")
        if g_rough > ROUGH_GLOSSY_MAX:
            failures.append(
                f"{g}: roughness={g_rough:.2f} > {ROUGH_GLOSSY_MAX} (cần nhẵn/bóng)"
            )
    if roughness_by_name:
        spread = max(roughness_by_name.values()) - min(roughness_by_name.values())
        if spread < ROUGH_SPREAD_MIN:
            failures.append(f"roughness không phân biệt bề mặt: spread={spread:.2f} < {ROUGH_SPREAD_MIN}")

    print("\n===== CHI TIẾT CÁC MỤC FAIL =====")
    for f in failures:
        print("FAIL", f)
    if failures:
        print(f"\nFAIL — {len(failures)} mục lỗi")
        return 1
    print(f"\nPASS — 0 mục FAIL / {len(rows)} mẫu")
    return 0


if __name__ == "__main__":
    sys.exit(main_entry())
