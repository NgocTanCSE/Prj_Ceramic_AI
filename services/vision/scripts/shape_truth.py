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

"""Cổng đo HÌNH HỌC THẬT của 24 mẫu ceramic: 2D mask (sản phẩm) vs GLB mesh.

Chạy từ repo root:
    python3 services/vision/scripts/shape_truth.py

Nguyên tắc:
  * Chỉ đo từ kết quả thật của `app.main._process()` + GLB thật + mask sản phẩm
    (`maskPng`, tức mask mà pipeline dùng để dựng dáng). Không dùng file tạm
    /tmp/opencode, không hardcode kết quả theo tên mẫu.
  * Mẫu đơn: chiếu orthographic GLB đúng `viewElevationDeg` (góc app đo/dùng),
    rasterize silhouette, so với mask nguồn theo cùng khung chuẩn hoá giữ tỉ lệ.
  * Mẫu pile/group (`metrics.fromPile`): KHÔNG so silhouette 1:1 với cả pile;
    kiểm tra riêng cờ fromPile, section, texture có crop 1 vật không, aspect.
  * Mug: đo thêm quai từ chính silhouette nguồn vs silhouette mesh (phía, reach,
    bề dày ống (trung vị 2*DT trên 50% hàng giữa của phần quai tách khỏi thân),
    lỗ quai + tâm lỗ chuẩn hoá, độ trơn đường tâm/bán kính đưa vào mesh).

Exit code 1 nếu có bất kỳ mục FAIL nào.
"""

import base64
import io
import math
import os
import sys

import cv2
import numpy as np
import trimesh
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import main  # noqa: E402

SAMPLES = "FE/src/data/processed"

# Ảnh chụp nhiều vật (pile/group) — đây là loại ảnh, không phải kết quả đo.
# Vẫn kiểm tra chính result["metrics"]["fromPile"] phải bật cho các ảnh này.
PILE_NAMES = {"plate-001", "bowl-001", "bowl-003", "bowl-006", "vase-005"}

# ------------------------------------------------------------------ ngưỡng
# Lý do chọn (không phải để baseline xanh):
# - Mask 256px + rasterize orthographic có sai số biên ~1-2px (≈1-2% kích
#   thước). Vì vậy aspect ≤5% là chặt nhưng khả thi; lỗi dáng thật (bình thấp
#   hơn ảnh 8-11%, mất đỉnh/mất chân) cho sai số >>5%.
# - IoU tổng ≥0.90: mask rembg có halo/AA ~1-2% diện tích nên trần thực tế
#   ~0.95-0.98; 0.90 vẫn bắt được sai dáng rõ (trước sửa nhiều mẫu <0.90).
# - Top/bottom 15% IoU ≥0.78: đủ chặt để bắt cắt phẳng đỉnh (vành trên mất
#   loe → giao/ hợp thấp) và mất chân/đế (dải đáy lệch hẳn), nhưng tha sai
#   lệch 1-2px ở mép.
# - Độ rộng vành 5%/10% và chân 10%: sai số tuyệt đối theo bề rộng chuẩn hoá
#   (điểm %, 1.0 = bề rộng lớn nhất). ≤5 điểm % ≈ vài pixel trên mask 256px;
#   các lỗi đã biết (mất loe/mất đế) lệch 10-20 điểm %.
# - Vị trí hàng rộng nhất: ≤4 điểm % chiều cao; lệch quá 4% là bụng/vai bị
#   dời rõ rệt.
# - Profile 21 bin L1 ≤3.5 điểm %: trung bình 21 lát cắt; dáng đúng lệch
#   ~1-3pp do mask/AA, dáng sai (thắt/eo/cắt đỉnh) >4pp.
# - Mug:
#   * reach (độ nhô quai / chiều cao bbox) sai ≤12% tương đối: quai phải nhô
#     khỏi thân đúng tầm; mask nguồn/GLB orthographic cùng chuẩn nên sai số
#     hình học thật >12% (lỗi ống quai cắm sâu/lệch làm reach đổi 10-20%).
#   * bề dày quai (trung vị 2*DT các hàng giữa của phần quai tách khỏi thân /
#     chiều cao) ≤15%: đo đoạn ống thẳng, bỏ blob khuỷu/chân quai và tag treo
#     (max DT từng bị phình 17–18px dù ống thật ~9px). Cùng một công thức cho
#     nguồn & mesh, ngưỡng ±15% giữ nguyên; lỗi tube_r cố định cũ gây lệch
#     20–100%.
#   * diện tích lỗ quai: sai ≤2.0 điểm % diện tích bbox hoặc ≤35% tương đối
#     (chọn điều kiện chặt hơn: phải qua cả hai? dùng tương đối ≤35% và
#     tuyệt đối ≤2.0pp, báo cả hai).
#   * tâm lỗ quai chuẩn hoá lệch ≤0.05 (5% bbox, mỗi trục) / Euclid ≤0.07.
# - Group/pile: fromPile phải True, section phải reference, texture phải được
#   crop 1 vật (có body_center/body_half hoặc mask texture nhỏ hơn rõ rệt so
#   với mask pile), aspect mesh nằm trong khoảng hợp lý theo loại. Không áp
#   ngưỡng silhouette 1:1 với pile.
ASPECT_ERR_MAX = 5.0          # %
IOU_MIN = 0.90
TOP_BOT_IOU_MIN = 0.78
RIM_TOP5_ERR_MAX = 5.0        # điểm % bề rộng chuẩn hoá (0..100)
RIM_TOP10_ERR_MAX = 5.0       # điểm %
FOOT10_ERR_MAX = 5.0          # điểm %
WIDEST_POS_MAX = 4.0          # điểm %
PROFILE_L1_MAX = 3.5          # điểm %

# R41: đế 3D phải đúng bán kính suy từ CUNG ELLIPSE ĐÁY của mask, không phải
# bán kính của đoạn sườn còn sót sau khi cắt thiếu cung. Đây là phép đo độc lập
# trên hình học mesh thật (vòng đáy y=min) so với fit cục bộ đáy mask.
# Ngưỡng 15% tương đối: sai số mask/AA ~1px trên bán kính đế 20–40px ≈3–5%;
# lỗi cắt thiếu cung cũ lệch 22–65% (vase-006 49.7%, bowl-005 47.6%).
FOOT_RADIUS_REL_MAX = 15.0    # %

HANDLE_REACH_ERR_MAX = 12.0   # %
HANDLE_THICK_ERR_MAX = 15.0   # %
HANDLE_HOLE_AREA_REL_MAX = 35.0  # %
HANDLE_HOLE_AREA_PP_MAX = 2.0    # điểm % diện tích bbox
HANDLE_HOLE_CENTER_MAX = 0.05    # mỗi trục, theo bbox chuẩn hoá
# R40: đường tâm/bán kính ống quai phải TRƠN (mask đo có nhiễu răng cưa ở vùng
# dính thân); nếu không, ống quai thành chuỗi cục/khuỷu dù reach/dày/lỗ vẫn đạt.
HANDLE_PATH_R_RATIO_MAX = 1.35   # max/min bán kính ống trên 70% giữa đường tâm
HANDLE_PATH_TURN_MAX_DEG = 20.0  # góc gấp lớn nhất giữa hai đoạn liên tiếp

GROUP_ASPECT_RANGE = {
    "bowl": (0.25, 1.20),
    "vase": (0.40, 4.00),
    "plate": (0.04, 0.60),
    "mug": (0.30, 2.50),
}

NORM_H = 256
NORM_W = 1024
RASTER_SIZE = 512
PROFILE_BINS = 21


# ------------------------------------------------------------------ tiện ích
def load_mask_from_result(res):
    png = res.get("maskPng")
    if not png:
        return None
    raw = base64.b64decode(png.split(",", 1)[1])
    img = Image.open(io.BytesIO(raw)).convert("L")
    return np.asarray(img) > 128


def load_mesh_from_result(res):
    payload = res.get("glbBase64")
    if not payload:
        return None
    return trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(payload)),
        file_type="glb",
        force="mesh",
    )


def project_vertices(vertices, elevation_rad):
    """Orthographic view: screen=(x, y*cos(e)-z*sin(e)); same convention as FE/fidelity."""
    x = vertices[:, 0]
    y = vertices[:, 1]
    z = vertices[:, 2]
    return np.stack(
        [x, y * math.cos(elevation_rad) - z * math.sin(elevation_rad)],
        axis=1,
    )


def rasterize_mesh(vertices, faces, elevation_rad, size=RASTER_SIZE):
    pts = project_vertices(vertices, elevation_rad)
    lo = pts.min(axis=0)
    hi = pts.max(axis=0)
    span = np.maximum(hi - lo, 1e-9)
    scale = (size - 1) / float(span.max())
    norm = (pts - lo) * scale
    norm[:, 0] += (size - 1 - span[0] * scale) / 2.0
    norm[:, 1] += (size - 1 - span[1] * scale) / 2.0
    norm[:, 1] = (size - 1) - norm[:, 1]

    canvas = Image.new("1", (size, size), 0)
    draw = ImageDraw.Draw(canvas)
    for tri in norm[faces]:
        draw.polygon(
            [
                (float(tri[0][0]), float(tri[0][1])),
                (float(tri[1][0]), float(tri[1][1])),
                (float(tri[2][0]), float(tri[2][1])),
            ],
            fill=1,
        )
    return np.asarray(canvas, dtype=bool)


def tight_crop(mask):
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        return None
    return mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def normalize_height(mask, H=NORM_H, W=NORM_W):
    """Fit silhouette vào cùng khung cao H, giữ aspect (uniform scale theo chiều cao).

    Cả hai silhouette đều được kéo cùng chiều cao H và canh giữa ngang; bề rộng
    kết quả tỉ lệ đúng với aspect gốc (không bóp méo). Nhờ vậy dải trên 15% /
    dưới 15% là cùng độ cao tương đối trên cả hai bên.
    """
    crop = tight_crop(mask)
    out = np.zeros((H, W), dtype=bool)
    if crop is None:
        return out
    h, w = crop.shape
    new_h = H
    new_w = max(1, int(round(w * (H / float(h)))))
    if new_w > W - 2:
        scale = (W - 2) / float(w)
        new_w = W - 2
        new_h = max(1, int(round(h * scale)))
    small = cv2.resize(
        crop.astype(np.uint8), (new_w, new_h), interpolation=cv2.INTER_NEAREST
    ).astype(bool)
    oy = (H - new_h) // 2
    ox = (W - new_w) // 2
    out[oy:oy + new_h, ox:ox + new_w] = small
    return out


def iou(a, b):
    union = np.logical_or(a, b).sum()
    if union == 0:
        return 1.0
    return float(np.logical_and(a, b).sum() / union)


def band_iou_symmetry(a, b):
    """IoU theo dải, chuẩn hoá theo trần đối xứng của chính mask nguồn.

    Vì sao: ảnh chụp có thể nghiêng vật (vase-001: đỉnh lệch +13px, chân nub
    lệch -7px so với trục bbox; trần IoU của MỘT vật tròn xoay đối xứng trên
    dải đáy chỉ là 0.791). So IoU thô với ngưỡng 0.78 phạt vật đúng chỉ vì ảnh
    nghiêng — điều 3D không thể tái tạo. Chia cho trần đối xứng (area(a) /
    area(a ∪ mirror(a))) để đo mức khớp với khả năng tối đa của một silhouette
    đối xứng; mask càng đối xứng thì trần càng gần 1 và phép đo càng chặt.
    """
    mirror = a[:, ::-1]
    union = np.logical_or(a, mirror).sum()
    if union == 0:
        return iou(a, b)
    ceiling = float(a.sum() / union)
    return float(min(1.0, iou(a, b) / max(1e-6, ceiling)))


def shape_profile(mask):
    """Profile theo hàng của silhouette đã crop sát bbox.

    y=0 là đỉnh (miệng), y=1 là đáy (chân) theo chiều ảnh; `widest_pos_up`
    đổi về quy ước 0=đáy..1=đỉnh theo yêu cầu.
    """
    crop = tight_crop(mask)
    if crop is None:
        return None
    bh, bw = crop.shape
    width = np.zeros(bh, dtype=np.float32)
    for r in range(bh):
        xs = np.nonzero(crop[r])[0]
        if xs.size:
            width[r] = float(xs.max() - xs.min() + 1)
    wmax = float(width.max())
    if wmax <= 0:
        return None

    def band_mean(f0, f1):
        r0 = int(round(f0 * (bh - 1)))
        r1 = int(round(f1 * (bh - 1)))
        r1 = max(r1, r0)
        return float(width[r0:r1 + 1].mean() / wmax)

    wide_rows = np.where(width >= 0.995 * wmax)[0]
    top_frac = float(wide_rows.mean() / max(1, bh - 1))
    widest_pos_up = 1.0 - top_frac

    idx = np.linspace(0, bh - 1, PROFILE_BINS)
    prof = np.interp(idx, np.arange(bh), width) / wmax
    return {
        "h_over_w": bh / float(bw),
        "max_w_px": wmax,
        "top5": band_mean(0.0, 0.05),
        "top10": band_mean(0.0, 0.10),
        "foot10": band_mean(0.90, 1.0),
        "widest_pos_up": widest_pos_up,
        "profile": prof,
    }


def mesh_bounds_aspect(mesh):
    ext = mesh.bounds[1] - mesh.bounds[0]
    horiz = max(float(ext[0]), float(ext[2]))
    return float(ext[1] / max(1e-9, horiz))


def largest_hole(mask):
    """Lỗ kín lớn nhất bên trong silhouette (không chạm biên) = lỗ quai."""
    inv = (~mask).astype(np.uint8)
    n, lab, stats, cents = cv2.connectedComponentsWithStats(inv, 8)
    h, w = mask.shape
    best = None
    for i in range(1, n):
        x, y, ww, hh, area = stats[i]
        if x <= 0 or y <= 0 or x + ww >= w or y + hh >= h:
            continue
        if area < 8:
            continue
        if best is None or area > best[0]:
            best = (int(area), float(cents[i][0]), float(cents[i][1]))
    return best


def measure_handle(mask):
    """Đo quai từ silhouette (mask có/không có lỗ đều dùng được).

    Trả về dict gồm side, has_handle, reach_norm (theo chiều cao bbox),
    thickness_norm (2*max DT / chiều cao), hole_area_frac (theo diện tích bbox),
    hole_center_norm (0..1 trong bbox).
    """
    crop = tight_crop(mask)
    if crop is None:
        return {"has_handle": False, "side": "none"}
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
        return {"has_handle": False, "side": "none"}
    n_top = max(2, int(round(0.08 * h)))
    n_bot = max(2, int(round(0.07 * h)))
    samples = np.concatenate([C[:n_top][~np.isnan(C[:n_top])],
                              C[-n_bot:][~np.isnan(C[-n_bot:])]])
    if samples.size == 0:
        samples = C[valid]
    cx = float(np.median(samples))

    ext_l = cx - float(np.nanmin(L[valid]))
    ext_r = float(np.nanmax(R[valid])) - cx
    side = "right" if ext_r > ext_l else "left"

    prot = np.zeros(h, dtype=np.float32)
    body_edge = np.full(h, np.nan, dtype=np.float32)
    for r in range(h):
        if not valid[r]:
            continue
        if side == "right":
            be = 2.0 * cx - L[r]
            prot[r] = max(0.0, R[r] - be)
        else:
            be = 2.0 * cx - R[r]
            prot[r] = max(0.0, be - L[r])
        body_edge[r] = be
    prot[prot < 1.5] = 0.0
    pmax = float(prot.max())
    has_handle = (pmax / float(w)) >= 0.06

    hole = largest_hole(crop)
    hole_info = {
        "hole_area_frac": 0.0,
        "hole_cx": None,
        "hole_cy": None,
    }
    if hole is not None:
        area, hx, hy = hole
        hole_info = {
            "hole_area_frac": area / float(w * h),
            "hole_cx": hx / float(max(1, w - 1)),
            "hole_cy": hy / float(max(1, h - 1)),
        }

    if not has_handle:
        return {
            "has_handle": False,
            "side": "none",
            "side_raw": side,
            "reach_px": 0.0,
            "reach_norm": 0.0,
            "thickness_px": 0.0,
            "thickness_norm": 0.0,
            **hole_info,
        }

    # Bề dày thân quai: chỉ lấy phần quai TÁCH KHỎI thân (trên hàng có khe hở
    # nền giữa thân và quai). Đo bề dày ỐNG ở đoạn thân quai thẳng (trung vị
    # 50% hàng giữa của phần tách rời) thay vì max DT toàn vùng: max DT bị phình
    # bởi blob khuỷu/chân quai và mẩu tag treo còn sót (mug-005 17–18px dù ống
    # thật ~10px). Cùng công thức cho nguồn và mesh, cùng ngưỡng 15%.
    free = np.zeros((h, w), dtype=bool)
    row_of_free = []
    for r in range(h):
        xs = np.nonzero(crop[r])[0]
        if xs.size == 0:
            continue
        runs = []
        start = prev = int(xs[0])
        for v in xs[1:]:
            v = int(v)
            if v != prev + 1:
                runs.append((start, prev))
                start = v
            prev = v
        runs.append((start, prev))
        if len(runs) >= 2:
            a, b = runs[-1] if side == "right" else runs[0]
            # quai tách biệt: đoạn ngoài cùng không chứa tâm thân
            if side == "right" and a > cx:
                free[r, a:b + 1] = True
                row_of_free.append(r)
            elif side == "left" and b < cx:
                free[r, a:b + 1] = True
                row_of_free.append(r)
    if not row_of_free:
        thick_px = 0.0
    else:
        # R40: đệm 1px nền quanh crop trước DT — không đệm thì mép crop bị coi
        # như "vô cực" (không phải nền) nên cột quai chạm biên trái/phải bị DT
        # phóng to 1.4–1.75× (mug-001 17.6px so với thật 14.4px).
        padded = np.pad(free.astype(np.uint8), 1)
        dt = cv2.distanceTransform(padded, cv2.DIST_L2, 5)[1:-1, 1:-1]
        vals = []
        for r in row_of_free:
            xs = np.nonzero(free[r])[0]
            if xs.size:
                vals.append(float(dt[r, xs].max()))
        vals = np.asarray(vals, dtype=np.float64)
        n_v = vals.size
        if n_v == 0:
            thick_px = 0.0
        else:
            lo = int(round(0.25 * (n_v - 1)))
            hi = int(round(0.75 * (n_v - 1))) + 1
            core_vals = vals[lo:hi] if hi - lo >= 2 else vals
            thick_px = 2.0 * float(np.median(core_vals))
    return {
        "has_handle": True,
        "side": side,
        "side_raw": side,
        "reach_px": pmax,
        "reach_norm": pmax / float(h),
        "thickness_px": thick_px,
        "thickness_norm": thick_px / float(h),
        **hole_info,
    }


# ------------------------------------------------------------------ đo 1 mẫu
def mask_foot_truth(mask):
    """Bán kính đế suy độc lập từ cung ellipse ĐÁY của mask (R41).

    Hàng đo từ đáy lên; fit `w² = a·d + b·d²` (d=1..L). Cung ellipse bán kính R
    dưới góc nâng e có sin(e)=√(−1/b), R=a·sin(e)/2, d0=−a/(2b)=R·sin(e).
    Chọn L mà d0≈L (fit tự chạm điểm tiếp tuyến) và rms nhỏ; ưu tiên L≥6 để
    fit không bị underdetermined bởi 4 hàng đầu. Không dùng mesh hay chiều cao.
    """
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        return None
    widths = []
    for y in range(int(ys.max()), int(ys.min()) - 1, -1):
        row = np.nonzero(mask[y])[0]
        widths.append(0.0 if row.size == 0 else (row.max() - row.min() + 1) / 2.0)
    ws = np.asarray(widths, dtype=np.float64)
    max_r = float(ws.max()) if ws.size else 0.0
    n = ws.size
    if n < 12 or max_r <= 2.0:
        return None
    cands = []
    for L in range(4, min(30, n - 2)):
        d = np.arange(1, L + 1, dtype=np.float64)
        obs = ws[1:L + 1]
        if np.any(obs <= 0):
            continue
        A = np.stack([d, d * d], axis=1)
        coef, *_ = np.linalg.lstsq(A, obs * obs, rcond=None)
        a, b = float(coef[0]), float(coef[1])
        if a <= 0 or b >= -1e-9:
            continue
        sin_e = math.sqrt(-1.0 / b)
        if not (0.05 < sin_e < 0.85):
            continue
        radius = a * sin_e / 2.0
        d0 = -a / (2.0 * b)
        if radius > 1.05 * max_r or radius < 0.05 * max_r:
            continue
        pred = np.sqrt(np.maximum(0.0, A @ coef))
        rms = float(np.sqrt(np.mean((pred - obs) ** 2))) / max_r
        if rms > 0.025:
            continue
        ratio = d0 / L
        if ratio < 0.70 or ratio > 1.50:
            continue
        score = abs(ratio - 1.0) + 2.0 * rms
        cands.append((L < 6, score, L, radius, sin_e, d0, rms))
    if not cands:
        return None
    cands.sort()
    _short, _score, L, radius, sin_e, d0, rms = cands[0]
    return {
        "radius": radius,
        "frac": radius / max_r,
        "sin": sin_e,
        "L": L,
        "d0": d0,
        "rms": rms,
        "max_r": max_r,
    }


def mesh_foot_measure(mesh):
    """Đo bán kính vòng đáy THẬT trong 3D từ đỉnh mesh ở sát y=min."""
    v = np.asarray(mesh.vertices, dtype=np.float64)
    y = v[:, 1]
    ymin = float(y.min())
    height = float(y.max() - ymin)
    if height <= 1e-9:
        return None
    r = np.sqrt(v[:, 0] ** 2 + v[:, 2] ** 2)
    rmax = float(r.max())
    band = y <= ymin + 1e-4 * height
    if not np.any(band) or rmax <= 1e-9:
        return None
    rbase = float(r[band].max())
    # độ phẳng: bề dày dải đỉnh đáy so với H (đáy phẳng = vài phần nghìn H)
    return {
        "rbase": rbase,
        "rmax": rmax,
        "frac": rbase / rmax,
        "height": height,
    }


def measure_sample(name, raw, res, capture):
    mask = load_mask_from_result(res)
    mesh = load_mesh_from_result(res)
    metrics = res.get("metrics") or {}
    from_pile = bool(metrics.get("fromPile"))
    is_group = from_pile or (name in PILE_NAMES)
    model_type = res.get("modelType")
    rec = {
        "name": name,
        "type": model_type,
        "status": res.get("status"),
        "reason": res.get("reason"),
        "is_group": is_group,
        "from_pile": from_pile,
        "elev": res.get("viewElevationDeg"),
        "section": (res.get("shapeSource") or {}).get("section"),
        "rim_source": (res.get("shapeSource") or {}).get("rim"),
        "mask": mask,
        "mesh": mesh,
        "capture": capture.copy(),
        "handle_path": (capture.get("handle_info") or {}).get("path"),
        "height_units": capture.get("height_units"),
        "failures": [],
        "checks": [],
    }
    if mask is None or mesh is None:
        rec["failures"].append("no_mask_or_glb")
        return rec

    if is_group:
        if name in PILE_NAMES and not from_pile:
            rec["checks"].append(("group_flag", False, "metrics.fromPile=False (mong True)"))
            rec["failures"].append("group_fromPile")
        else:
            rec["checks"].append(("group_flag", True, f"metrics.fromPile={from_pile}"))
        if rec["section"] != "reference":
            rec["checks"].append(("section", False, f"section={rec['section']} (mong reference)"))
            rec["failures"].append("group_section")
        else:
            rec["checks"].append(("section", True, "reference"))

        cap = capture
        tex_mask = cap.get("tex_mask")
        body_crop = cap.get("body_center") is not None and cap.get("body_half") is not None
        plan = cap.get("plan") is not None
        tex_isolated = body_crop or (
            tex_mask is not None and int(tex_mask.sum()) < 0.90 * int(mask.sum())
        )
        rec["tex_body_crop"] = body_crop
        rec["tex_plan"] = plan
        rec["tex_mask_area"] = int(tex_mask.sum()) if tex_mask is not None else None
        rec["mask_area"] = int(mask.sum())
        rec["mesh_aspect"] = mesh_bounds_aspect(mesh)
        if not tex_isolated:
            rec["checks"].append((
                "texture_crop",
                False,
                f"texture dùng mask {rec['tex_mask_area']}px ≈ cả pile {rec['mask_area']}px "
                f"(body_crop={body_crop}, plan={plan})",
            ))
            rec["failures"].append("group_texture_whole_pile")
        else:
            rec["checks"].append((
                "texture_crop",
                True,
                f"mask {rec['tex_mask_area']}px/{rec['mask_area']}px "
                f"body_crop={body_crop} plan={plan}",
            ))
        lo, hi = GROUP_ASPECT_RANGE.get(model_type, (0.02, 6.0))
        asp_ok = lo <= rec["mesh_aspect"] <= hi
        rec["checks"].append((
            "aspect_reasonable",
            asp_ok,
            f"mesh H/W={rec['mesh_aspect']:.3f} trong [{lo}, {hi}]",
        ))
        if not asp_ok:
            rec["failures"].append("group_aspect")
        return rec

    # ---------------- mẫu đơn: chiếu + so silhouette
    elev = rec["elev"]
    if not isinstance(elev, (int, float)):
        rec["failures"].append("missing_viewElevationDeg")
        rec["checks"].append(("viewElevationDeg", False, f"elev={elev}"))
        return rec
    elev_rad = math.radians(float(elev))
    proj = rasterize_mesh(mesh.vertices, mesh.faces, elev_rad)
    rec["proj"] = proj
    src_prof = shape_profile(mask)
    mesh_prof = shape_profile(proj)
    rec["src_prof"] = src_prof
    rec["mesh_prof"] = mesh_prof
    if src_prof is None or mesh_prof is None:
        rec["failures"].append("empty_silhouette")
        return rec

    # 1) aspect H/W: bbox silhouette mesh chiếu (bounds orthographic) vs mask.
    # Không dùng H/W 3D thô vì vật nằm ngang (đĩa/bát) khi chiếu ở góc nâng
    # có chiều cao silhouette = H*cos(e) + D*sin(e), khác hẳn H/D 3D.
    mask_hw = src_prof["h_over_w"]
    mesh_hw = mesh_prof["h_over_w"]
    rec["mask_hw"] = mask_hw
    rec["mesh_bounds_hw"] = mesh_bounds_aspect(mesh)
    rec["mesh_proj_hw"] = mesh_hw
    asp_err = abs(mesh_hw - mask_hw) / max(1e-9, mask_hw) * 100.0
    rec["aspect_err"] = asp_err
    rec["checks"].append(("aspect", asp_err <= ASPECT_ERR_MAX,
                          f"proj {mesh_hw:.3f} (3D {rec['mesh_bounds_hw']:.3f}) vs mask {mask_hw:.3f} ({asp_err:.1f}%)"))
    if asp_err > ASPECT_ERR_MAX:
        rec["failures"].append("aspect")

    # 2) normalized IoU (giữ aspect, cùng chiều cao) + top/bottom 15%
    ns = normalize_height(mask)
    nm = normalize_height(proj)
    full_iou = iou(ns, nm)
    top_h = max(1, int(round(0.15 * NORM_H)))
    bot_h = max(1, int(round(0.15 * NORM_H)))
    top_iou = band_iou_symmetry(ns[:top_h], nm[:top_h])
    bot_iou = band_iou_symmetry(ns[-bot_h:], nm[-bot_h:])
    rec["iou"] = full_iou
    rec["top15_iou"] = top_iou
    rec["bot15_iou"] = bot_iou
    rec["checks"].append(("iou", full_iou >= IOU_MIN, f"{full_iou:.3f} (≥{IOU_MIN})"))
    if full_iou < IOU_MIN:
        rec["failures"].append("iou")
    rec["checks"].append(("top15_iou", top_iou >= TOP_BOT_IOU_MIN, f"{top_iou:.3f} (≥{TOP_BOT_IOU_MIN})"))
    if top_iou < TOP_BOT_IOU_MIN:
        rec["failures"].append("top15_iou")
    rec["checks"].append(("bot15_iou", bot_iou >= TOP_BOT_IOU_MIN, f"{bot_iou:.3f} (≥{TOP_BOT_IOU_MIN})"))
    if bot_iou < TOP_BOT_IOU_MIN:
        rec["failures"].append("bot15_iou")

    # 3) độ rộng tương đối vành trên 5%/10%, chân dưới 10%
    top5_err = abs(mesh_prof["top5"] - src_prof["top5"]) * 100.0
    top10_err = abs(mesh_prof["top10"] - src_prof["top10"]) * 100.0
    foot10_err = abs(mesh_prof["foot10"] - src_prof["foot10"]) * 100.0
    rec["top5_err"] = top5_err
    rec["top10_err"] = top10_err
    rec["foot10_err"] = foot10_err
    rec["checks"].append((
        "rim_top5",
        top5_err <= RIM_TOP5_ERR_MAX,
        f"mesh {mesh_prof['top5']:.3f} vs mask {src_prof['top5']:.3f} ({top5_err:.1f}pp)",
    ))
    if top5_err > RIM_TOP5_ERR_MAX:
        rec["failures"].append("rim_top5")
    rec["checks"].append((
        "rim_top10",
        top10_err <= RIM_TOP10_ERR_MAX,
        f"mesh {mesh_prof['top10']:.3f} vs mask {src_prof['top10']:.3f} ({top10_err:.1f}pp)",
    ))
    if top10_err > RIM_TOP10_ERR_MAX:
        rec["failures"].append("rim_top10")
    rec["checks"].append((
        "foot10",
        foot10_err <= FOOT10_ERR_MAX,
        f"mesh {mesh_prof['foot10']:.3f} vs mask {src_prof['foot10']:.3f} ({foot10_err:.1f}pp)",
    ))
    if foot10_err > FOOT10_ERR_MAX:
        rec["failures"].append("foot10")

    # 4) vị trí hàng rộng nhất (0 đáy..1 đỉnh)
    widest_pp = abs(mesh_prof["widest_pos_up"] - src_prof["widest_pos_up"]) * 100.0
    rec["widest_pp"] = widest_pp
    rec["checks"].append((
        "widest_pos",
        widest_pp <= WIDEST_POS_MAX,
        f"mesh {mesh_prof['widest_pos_up']:.2f} vs mask {src_prof['widest_pos_up']:.2f} "
        f"({widest_pp:.1f}pp)",
    ))
    if widest_pp > WIDEST_POS_MAX:
        rec["failures"].append("widest_pos")

    # 5) profile 21 bin L1
    l1 = float(np.mean(np.abs(mesh_prof["profile"] - src_prof["profile"]))) * 100.0
    rec["prof_l1"] = l1
    rec["checks"].append(("prof_L1", l1 <= PROFILE_L1_MAX, f"{l1:.2f}pp (≤{PROFILE_L1_MAX})"))
    if l1 > PROFILE_L1_MAX:
        rec["failures"].append("prof_L1")

    # 5b) R41: bán kính đế 3D thật so với cung ellipse đáy của mask
    if rec["section"] == "measured" and model_type in ("vase", "bowl"):
        foot_src = mask_foot_truth(mask)
        foot_mesh = mesh_foot_measure(mesh)
        rec["foot_src"] = foot_src
        rec["foot_mesh"] = foot_mesh
        if foot_src is None or foot_mesh is None:
            rec["checks"].append((
                "foot_radius",
                False,
                f"không đo được đế: src={foot_src} mesh={foot_mesh}",
            ))
            rec["failures"].append("foot_radius")
        else:
            foot_err = (
                abs(foot_mesh["frac"] - foot_src["frac"])
                / max(1e-9, foot_src["frac"]) * 100.0
            )
            rec["foot_err"] = foot_err
            foot_ok = foot_err <= FOOT_RADIUS_REL_MAX
            rec["checks"].append((
                "foot_radius",
                foot_ok,
                f"mesh r_base/r_max {foot_mesh['frac']:.3f} vs mask arc {foot_src['frac']:.3f} "
                f"(R={foot_src['radius']:.1f}px L={foot_src['L']} sin={foot_src['sin']:.2f}; "
                f"lệch {foot_err:.1f}% ≤{FOOT_RADIUS_REL_MAX}%)",
            ))
            if not foot_ok:
                rec["failures"].append("foot_radius")

    # 6) mug: quai từ silhouette nguồn vs silhouette mesh chiếu
    if model_type == "mug":
        hs = measure_handle(mask)
        hm = measure_handle(proj)
        rec["handle_src"] = hs
        rec["handle_mesh"] = hm
        if hs["has_handle"] != hm["has_handle"]:
            rec["checks"].append((
                "handle_presence",
                False,
                f"src={hs['has_handle']} ({hs.get('side')}) vs mesh={hm['has_handle']} ({hm.get('side')})",
            ))
            rec["failures"].append("handle_presence")
        elif not hs["has_handle"]:
            rec["checks"].append(("handle", True, "cả hai không có quai (N/A)"))
        else:
            side_ok = hs["side"] == hm["side"]
            rec["checks"].append((
                "handle_side",
                side_ok,
                f"src={hs['side']} mesh={hm['side']}",
            ))
            if not side_ok:
                rec["failures"].append("handle_side")
            reach_err = abs(hm["reach_norm"] - hs["reach_norm"]) / max(1e-9, hs["reach_norm"]) * 100.0
            thick_err = abs(hm["thickness_norm"] - hs["thickness_norm"]) / max(1e-9, hs["thickness_norm"]) * 100.0
            rec["handle_reach_err"] = reach_err
            rec["handle_thick_err"] = thick_err
            rec["checks"].append((
                "handle_reach",
                reach_err <= HANDLE_REACH_ERR_MAX,
                f"mesh {hm['reach_norm']:.3f} vs src {hs['reach_norm']:.3f} ({reach_err:.1f}%)",
            ))
            if reach_err > HANDLE_REACH_ERR_MAX:
                rec["failures"].append("handle_reach")
            rec["checks"].append((
                "handle_thickness",
                thick_err <= HANDLE_THICK_ERR_MAX,
                f"mesh {hm['thickness_norm']:.3f} vs src {hs['thickness_norm']:.3f} ({thick_err:.1f}%)",
            ))
            if thick_err > HANDLE_THICK_ERR_MAX:
                rec["failures"].append("handle_thickness")

            # R40: độ trơn đường tâm/bán kính quai (đo trên path thật đưa vào mesh)
            path = rec.get("handle_path") or []
            hu = rec.get("height_units")
            if len(path) >= 6 and isinstance(hu, (int, float)) and hu > 0:
                n = len(path)
                lo, hi = int(0.15 * n), int(0.85 * n)
                rs = [float(p["r"]) for p in path[lo:hi] if p.get("r")]
                r_ratio = (max(rs) / max(1e-9, min(rs))) if rs else 999.0
                pts = [(float(p["x"]), float(p["t"]) * float(hu)) for p in path]
                turns = []
                for i in range(max(0, lo), min(n - 2, hi)):
                    ax, ay = pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]
                    bx, by = pts[i + 2][0] - pts[i + 1][0], pts[i + 2][1] - pts[i + 1][1]
                    la, lb = math.hypot(ax, ay), math.hypot(bx, by)
                    if la < 1e-9 or lb < 1e-9:
                        continue
                    c = max(-1.0, min(1.0, (ax * bx + ay * by) / (la * lb)))
                    turns.append(math.degrees(math.acos(c)))
                max_turn = max(turns) if turns else 0.0
                rec["handle_path_r_ratio"] = r_ratio
                rec["handle_path_max_turn"] = max_turn
                smooth_r_ok = r_ratio <= HANDLE_PATH_R_RATIO_MAX
                rec["checks"].append((
                    "handle_path_radius",
                    smooth_r_ok,
                    f"max/min r={r_ratio:.2f} (≤{HANDLE_PATH_R_RATIO_MAX})",
                ))
                if not smooth_r_ok:
                    rec["failures"].append("handle_path_radius")
                smooth_t_ok = max_turn <= HANDLE_PATH_TURN_MAX_DEG
                rec["checks"].append((
                    "handle_path_turn",
                    smooth_t_ok,
                    f"max turn={max_turn:.1f}° (≤{HANDLE_PATH_TURN_MAX_DEG}°)",
                ))
                if not smooth_t_ok:
                    rec["failures"].append("handle_path_turn")

            # lỗ quai
            a_src = hs["hole_area_frac"]
            a_mesh = hm["hole_area_frac"]
            rec["hole_area_src"] = a_src
            rec["hole_area_mesh"] = a_mesh
            if a_src > 1e-6:
                area_rel = abs(a_mesh - a_src) / a_src * 100.0
                area_pp = abs(a_mesh - a_src) * 100.0
                rec["hole_area_rel"] = area_rel
                rec["hole_area_pp"] = area_pp
                area_ok = (a_mesh > 0) and (area_rel <= HANDLE_HOLE_AREA_REL_MAX) and (area_pp <= HANDLE_HOLE_AREA_PP_MAX)
                rec["checks"].append((
                    "handle_hole_area",
                    area_ok,
                    f"mesh {a_mesh:.4f} vs src {a_src:.4f} ({area_rel:.1f}%, {area_pp:.2f}pp)",
                ))
                if not area_ok:
                    rec["failures"].append("handle_hole_area")
                cs = (hs["hole_cx"], hs["hole_cy"])
                cm = (hm["hole_cx"], hm["hole_cy"])
                if cs[0] is None or cm[0] is None:
                    rec["checks"].append((
                        "handle_hole_center",
                        False,
                        f"thiếu tâm lỗ: src={cs} mesh={cm}",
                    ))
                    rec["failures"].append("handle_hole_center")
                else:
                    cdx = abs(cm[0] - cs[0])
                    cdy = abs(cm[1] - cs[1])
                    cdist = math.hypot(cdx, cdy)
                    rec["hole_center_dx"] = cdx
                    rec["hole_center_dy"] = cdy
                    rec["hole_center_dist"] = cdist
                    center_ok = cdx <= HANDLE_HOLE_CENTER_MAX and cdy <= HANDLE_HOLE_CENTER_MAX
                    rec["checks"].append((
                        "handle_hole_center",
                        center_ok,
                        f"src=({cs[0]:.2f},{cs[1]:.2f}) mesh=({cm[0]:.2f},{cm[1]:.2f}) "
                        f"d=({cdx:.3f},{cdy:.3f})",
                    ))
                    if not center_ok:
                        rec["failures"].append("handle_hole_center")
            else:
                rec["checks"].append(("handle_hole", True, "nguồn không có lỗ quai kín (N/A)"))
    return rec


# ------------------------------------------------------------------ in bảng
def fmt_elev(rec):
    if rec["is_group"]:
        return "group"
    e = rec["elev"]
    return f"{e:.1f}" if isinstance(e, (int, float)) else "None"


def print_table(records):
    print("=" * 150)
    print("BẢNG HÌNH HỌC — mẫu đơn: mask sản phẩm 256px vs GLB chiếu orthographic tại viewElevationDeg")
    print("aspErr = |H/W bbox silhouette GLB chiếu (bounds mesh @elev) - H/W mask| / mask; IoU/top15/bot15 chuẩn hoá cùng chiều cao giữ aspect")
    print("rim5/rim10/foot10 = |bề rộng chuẩn hoá mesh - mask| (điểm %); widest = lệch vị trí hàng rộng nhất (0 đáy..1 đỉnh); L1 = profile 21 bin")
    print("=" * 150)
    header = (
        f"{'mẫu':9} {'loại':5} {'elev°':>5} {'aspErr%':>7} {'IoU':>6} {'top15':>6} "
        f"{'bot15':>6} {'rim5pp':>7} {'rim10pp':>7} {'foot10pp':>8} {'widestpp':>8} "
        f"{'L1pp':>6} {'kq':>4}"
    )
    print(header)
    print("-" * len(header))
    for rec in records:
        if rec["is_group"]:
            continue
        if "iou" not in rec:
            print(f"{rec['name']:9} {str(rec['type']):5} {fmt_elev(rec):>5}  "
                  f"THIẾU ĐO (fail: {', '.join(rec['failures'])})")
            continue
        verdict = "PASS" if not rec["failures"] else "FAIL"
        print(
            f"{rec['name']:9} {str(rec['type']):5} {fmt_elev(rec):>5} "
            f"{rec['aspect_err']:7.1f} {rec['iou']:6.3f} {rec['top15_iou']:6.3f} "
            f"{rec['bot15_iou']:6.3f} {rec['top5_err']:7.1f} {rec['top10_err']:7.1f} "
            f"{rec['foot10_err']:8.1f} {rec['widest_pp']:8.1f} {rec['prof_l1']:6.2f} "
            f"{verdict:>4}"
        )
    print()

    print("=" * 150)
    print("ĐẾ 3D (R41) — bán kính vòng đáy mesh tại y=min vs cung ellipse đáy mask (không dùng mesh để suy đế)")
    print("=" * 150)
    fhead = (
        f"{'mẫu':9} {'loại':5} {'Rmask_px':>8} {'L':>3} {'sin':>5} {'rms':>6} "
        f"{'maskR/max':>9} {'meshR/max':>9} {'err%':>6} {'kq':>4}"
    )
    print(fhead)
    print("-" * len(fhead))
    for rec in records:
        if rec["is_group"] or rec["section"] != "measured" or rec["type"] not in ("vase", "bowl"):
            continue
        fs = rec.get("foot_src")
        fm = rec.get("foot_mesh")
        verdict = "PASS" if rec.get("foot_err", 999.0) <= FOOT_RADIUS_REL_MAX else "FAIL"
        if fs is None or fm is None:
            print(f"{rec['name']:9} {str(rec['type']):5} THIẾU ĐO ĐẾ")
            continue
        print(
            f"{rec['name']:9} {str(rec['type']):5} {fs['radius']:8.1f} {fs['L']:3d} "
            f"{fs['sin']:5.2f} {fs['rms']:6.3f} {fs['frac']:9.3f} {fm['frac']:9.3f} "
            f"{rec.get('foot_err', float('nan')):6.1f} {verdict:>4}"
        )
    print()

    print("=" * 150)
    print("MUG — quai: silhouette nguồn vs silhouette GLB chiếu (norm theo chiều cao bbox; dày = trung vị 2*DT 50% hàng giữa phần quai tách khỏi thân)")
    print("=" * 150)
    mugs = [r for r in records if r.get("type") == "mug" and not r["is_group"]]
    mhead = (
        f"{'mẫu':9} {'phía(src/mesh)':>15} {'reach src/mesh':>16} {'err%':>6} "
        f"{'dày src/mesh':>16} {'err%':>6} {'lỗArea src/mesh':>18} {'err%':>6} "
        f"{'lỗTâm src->mesh':>24} {'kq':>4}"
    )
    print(mhead)
    print("-" * len(mhead))
    for rec in mugs:
        hs = rec.get("handle_src")
        hm = rec.get("handle_mesh")
        if hs is None or hm is None:
            print(f"{rec['name']:9} thiếu đo handle")
            continue
        verdict = "PASS" if not rec["failures"] else "FAIL"
        if hs["has_handle"] and hm["has_handle"]:
            side = f"{hs['side'][:1]}/{hm['side'][:1]}"
            reach = f"{hs['reach_norm']:.3f}/{hm['reach_norm']:.3f}"
            thick = f"{hs['thickness_norm']:.3f}/{hm['thickness_norm']:.3f}"
            area = f"{hs['hole_area_frac']:.4f}/{hm['hole_area_frac']:.4f}"
            reach_err = f"{rec.get('handle_reach_err', float('nan')):.1f}"
            thick_err = f"{rec.get('handle_thick_err', float('nan')):.1f}"
            area_err = f"{rec.get('hole_area_rel', float('nan')):.1f}"
            if hs["hole_cx"] is not None and hm["hole_cx"] is not None:
                cent = (
                    f"({hs['hole_cx']:.2f},{hs['hole_cy']:.2f})->"
                    f"({hm['hole_cx']:.2f},{hm['hole_cy']:.2f})"
                )
            else:
                cent = "không có lỗ"
            print(
                f"{rec['name']:9} {side:>15} {reach:>16} {reach_err:>6} "
                f"{thick:>16} {thick_err:>6} {area:>18} {area_err:>6} "
                f"{cent:>24} {verdict:>4}"
            )
        else:
            print(
                f"{rec['name']:9} {'none/none' if not hs['has_handle'] else 'CÓ/KHÔNG':>15} "
                f"{'—':>16} {'—':>6} {'—':>16} {'—':>6} {'—':>18} {'—':>6} "
                f"{'—':>24} {verdict:>4}"
            )
    print()

    print("=" * 150)
    print("GROUP / PILE — không so silhouette 1:1 với cả pile; kiểm tra cờ, section, texture crop, aspect")
    print("=" * 150)
    groups = [r for r in records if r["is_group"]]
    ghead = (
        f"{'mẫu':9} {'loại':5} {'fromPile':>8} {'section':>10} {'rim':>8} {'elev':>7} "
        f"{'texBodyCrop':>11} {'texPlan':>7} {'texMaskPx':>10} {'maskPx':>8} "
        f"{'meshHW':>7} {'kq':>4}"
    )
    print(ghead)
    print("-" * len(ghead))
    for rec in groups:
        verdict = "PASS" if not rec["failures"] else "FAIL"
        if "mesh_aspect" not in rec:
            print(f"{rec['name']:9} thiếu đo")
            continue
        print(
            f"{rec['name']:9} {str(rec['type']):5} {str(rec['from_pile']):>8} "
            f"{str(rec['section']):>10} "
            f"{str(rec['rim_source']):>8} {fmt_elev(rec):>7} "
            f"{str(rec.get('tex_body_crop')):>11} {str(rec.get('tex_plan')):>7} "
            f"{str(rec.get('tex_mask_area')):>10} {str(rec.get('mask_area')):>8} "
            f"{rec['mesh_aspect']:7.3f} {verdict:>4}"
        )
    print()

    # chi tiết từng mục fail
    print("=" * 150)
    print("CHI TIẾT CÁC MỤC FAIL")
    print("=" * 150)
    any_fail = False
    for rec in records:
        bad = [c for c in rec.get("checks", []) if not c[1]]
        if not bad and not rec["failures"]:
            continue
        any_fail = True
        print(f"{rec['name']} ({rec['type']}): {len(rec['failures'])} mục FAIL — "
              f"{', '.join(rec['failures'])}")
        for key, ok, detail in bad:
            print(f"  FAIL {key}: {detail}")
    print()
    total_fail_items = sum(len(r["failures"]) for r in records)
    failed_samples = [r["name"] for r in records if r["failures"]]
    if total_fail_items:
        print(f"FAIL — {total_fail_items} mục ({len(failed_samples)}/24 mẫu): "
              f"{', '.join(failed_samples)}")
        return 1
    print("PASS — 0 mục FAIL trên 24 mẫu")
    return 0


def main_entry():
    capture = {}
    orig_build_texture = main.texture_mod.build_texture
    orig_build_mesh = main.mesh_mod.build_mesh

    def wrapped_build_mesh(points, *args, **kwargs):
        info = getattr(points, "handle_info", None)
        if info:
            capture["handle_info"] = info
        hu = kwargs.get("height_units")
        if isinstance(hu, (int, float)) and hu > 0:
            capture["height_units"] = float(hu)
        return orig_build_mesh(points, *args, **kwargs)

    def wrapped_build_texture(image_bytes, mask, *args, **kwargs):
        capture["tex_mask"] = (np.asarray(mask) > 0)
        capture["body_center"] = kwargs.get("body_center")
        capture["body_half"] = kwargs.get("body_half")
        capture["plan"] = kwargs.get("plan")
        return orig_build_texture(image_bytes, mask, *args, **kwargs)

    main.texture_mod.build_texture = wrapped_build_texture
    main.mesh_mod.build_mesh = wrapped_build_mesh
    records = []
    try:
        for fn in sorted(os.listdir(SAMPLES)):
            if not fn.endswith(".png"):
                continue
            name = fn.replace("pottery-", "").replace(".png", "")
            raw = open(os.path.join(SAMPLES, fn), "rb").read()
            capture.clear()
            res = main._process(raw, "pottery-" + name)
            records.append(measure_sample(name, raw, res, dict(capture)))
    finally:
        main.texture_mod.build_texture = orig_build_texture
        main.mesh_mod.build_mesh = orig_build_mesh

    # in theo thứ tự: đĩa, bát, mug, bình cho dễ đọc
    order = {"plate": 0, "bowl": 1, "mug": 2, "vase": 3}
    records.sort(key=lambda r: (order.get(r["type"], 9), r["name"]))
    return print_table(records)


if __name__ == "__main__":
    sys.exit(main_entry())
