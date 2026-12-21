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

"""Canh chất lượng "3D phải giống 2D" bằng số đo, không bằng nhãn.

Chạy: python3 services/vision/scripts/fidelity.py
Mã thoát khác 0 khi có mục FAIL. Xem rule.md để biết mỗi ngưỡng từ đâu ra.

Mọi phép so sánh dùng ĐÚNG góc nhìn mà FE hiển thị (rule R7):
  plate/bowl → elevation 0.62 rad, vase/mug → 0.24 rad
"""

import base64
import io
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main, mask as M
from app import silhouette as silhouette_mod

SAMPLES = "FE/src/data/processed"
SIZE = 256

# Góc nhìn FE dùng (CeramicCanvas3D: VIEW_ELEVATION_FLAT / _TALL).
ELEVATION = {"plate": 0.62, "bowl": 0.62, "vase": 0.24, "mug": 0.24}
FLAT = {"plate", "bowl"}

# Ngưỡng (rule R10).
MIN_IOU = 0.75
MAX_ASPECT_ERR = 0.08
MIN_PLATE_IOU = 0.70
PLATE_ASPECT_BAND = (0.04, 0.26)
BACK_COLUMN_STD_MIN = 2.0
CAP_DELTA_MAX = 60.0


def project(vertices, elevation):
    """Chiếu trực giao ở elevation: screen = (x, y·cos e − z·sin e)."""
    x = vertices[:, 0]
    y = vertices[:, 1]
    z = vertices[:, 2]
    return np.stack([x, y * np.cos(elevation) - z * np.sin(elevation)], axis=1)


def rasterize(points2d, faces, size=SIZE):
    """Fill every projected triangle (PIL polygon fill — vectorised in C)."""
    from PIL import ImageDraw

    lo = points2d.min(axis=0)
    hi = points2d.max(axis=0)
    span = np.maximum(hi - lo, 1e-9)
    scale = (size - 1) / float(span.max())
    norm = (points2d - lo) * scale
    norm[:, 0] += (size - 1 - span[0] * scale) / 2.0
    norm[:, 1] += (size - 1 - span[1] * scale) / 2.0
    norm[:, 1] = (size - 1) - norm[:, 1]

    canvas = Image.new("1", (size, size), 0)
    draw = ImageDraw.Draw(canvas)
    tris = norm[faces]
    for tri in tris:
        draw.polygon([(float(tri[0][0]), float(tri[0][1])),
                      (float(tri[1][0]), float(tri[1][1])),
                      (float(tri[2][0]), float(tri[2][1]))], fill=1)
    return np.asarray(canvas, dtype=bool)


def fit_mask(mask, size=SIZE):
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


def iou_at(scene, photo_mask, model_type, elevation_deg=None):
    elevation = (
        math.radians(elevation_deg) if isinstance(elevation_deg, (int, float))
        else ELEVATION.get(model_type, 0.24)
    )
    grid = rasterize(project(scene.vertices, elevation), scene.faces)
    reference = fit_mask(photo_mask)
    union = (grid | reference).sum()
    return float((grid & reference).sum() / union) if union else 0.0


def back_seam_score(scene, texture):
    """Nhìn mô hình từ PHÍA SAU; nếu mặt sau là vệt hằng thì phương sai ~ 0.

    R8: kiểm tra đúng thứ người dùng thấy (mặt sau khi xoay 180°), không phải
    một dải cột trong ảnh texture — ảnh có thể thật sự trơn ở đó.
    """
    verts = scene.vertices
    flipped = verts.copy()
    flipped[:, 2] *= -1.0  # lật trục sâu: mặt trước ↔ mặt sau
    cam = scene.copy()
    cam.vertices = flipped
    cam.faces = scene.faces[:, ::-1]

    rendered, covered = render_view(cam, texture)
    visible = rendered[covered]
    if visible.size == 0:
        return 0.0
    return float(visible.std(axis=0).mean())


def render_view(scene, texture, size=SIZE):
    """Z-buffer đơn giản: chiếu thẳng trước (x, y), tô tam giác gần nhất."""
    from PIL import ImageDraw

    verts = scene.vertices
    uv = scene.visual.uv
    lo = verts[:, :2].min(axis=0)
    hi = verts[:, :2].max(axis=0)
    extent = np.maximum(hi - lo, 1e-9)
    # R10: chừa ~4% lề để vật không dính sát mép khung (dễ bị đọc nhầm là bị cắt)
    scale = (size - 1) / float(extent.max() * 1.08)
    px = (verts[:, 0] - lo[0]) * scale + (size - 1 - extent[0] * scale) / 2.0
    py = (size - 1) - (verts[:, 1] - lo[1]) * scale - (size - 1 - extent[1] * scale) / 2.0

    tex = np.asarray(texture.convert("RGB"), dtype=np.uint8)
    th, tw = tex.shape[:2]
    depth = np.full((size, size), -1e18)
    color = np.zeros((size, size, 3), dtype=np.uint8)
    covered = np.zeros((size, size), dtype=bool)

    tris = scene.faces
    for tri in tris:
        idx = tri
        xs = np.array([px[idx[0]], px[idx[1]], px[idx[2]]])
        ys = np.array([py[idx[0]], py[idx[1]], py[idx[2]]])
        zs = verts[idx, 2]
        us = np.array([uv[idx[0]][0], uv[idx[1]][0], uv[idx[2]][0]])
        vs = np.array([uv[idx[0]][1], uv[idx[1]][1], uv[idx[2]][1]])
        x0, x1 = int(max(0, np.floor(xs.min()))), int(min(size - 1, np.ceil(xs.max())))
        y0, y1 = int(max(0, np.floor(ys.min()))), int(min(size - 1, np.ceil(ys.max())))
        if x1 < x0 or y1 < y0:
            continue
        denom = (ys[1] - ys[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (ys[0] - ys[2])
        if abs(denom) < 1e-12:
            continue
        yy, xx = np.mgrid[y0:y1 + 1, x0:x1 + 1]
        w1 = ((ys[1] - ys[2]) * (xx - xs[2]) + (xs[2] - xs[1]) * (yy - ys[2])) / denom
        w2 = ((ys[2] - ys[0]) * (xx - xs[2]) + (xs[0] - xs[2]) * (yy - ys[2])) / denom
        w3 = 1.0 - w1 - w2
        inside = (w1 >= -1e-6) & (w2 >= -1e-6) & (w3 >= -1e-6)
        if not inside.any():
            continue
        zz = w1 * zs[0] + w2 * zs[1] + w3 * zs[2]
        uu = w1 * us[0] + w2 * us[1] + w3 * us[2]
        vv = w1 * vs[0] + w2 * vs[1] + w3 * vs[2]
        ti = np.clip((1.0 - vv) * (th - 1), 0, th - 1).astype(int)
        tj = np.clip((uu % 1.0) * (tw - 1), 0, tw - 1).astype(int)
        sub_depth = depth[y0:y1 + 1, x0:x1 + 1]
        sub_color = color[y0:y1 + 1, x0:x1 + 1]
        better = inside & (zz > sub_depth)
        sub_depth[better] = zz[better]
        sub_color[better] = tex[ti[better], tj[better]]
        covered[y0:y1 + 1, x0:x1 + 1] |= better
    # Trả kèm mask phủ: màu đen thật (0,0,0) KHÔNG được nhầm với nền trống.
    return color, covered


def mouth_dark_share(scene, texture, photo_rgb, photo_mask, elevation_deg=0.0):
    """So màu MIỆNG/LÒNG khi nhìn từ trên với màu lòng thật trong ảnh (R4/R11/R12).

    Đo đúng thứ người dùng thấy: dựng mô hình rồi nhìn từ trên, lấy màu đĩa trong
    (miệng + lòng), so với LÒNG của chính ảnh — ellipse có tâm ở hàng
    `ytop + R·sin(e)` (độ nâng của vành) chứ không phải dải hàng trên cùng.

    Ba lỗi cũ đã bỏ: (a) so một dải CHỮ NHẬT của texture với một dải của ảnh —
    hai vùng không tương ứng, nên báo lỗi cả đĩa dù nó dùng UV phẳng; (b) ngưỡng
    "tỉ lệ tối" tuyệt đối — phạt oan vật vốn có miệng tối; (c) lấy dải hàng TRÊN
    CÙNG của ảnh làm "lòng" — với đĩa nghiêng đó là vành tối, không phải mặt đĩa.
    """
    ys, xs = np.nonzero(photo_mask)
    if xs.size == 0:
        return None
    mask_bool = np.asarray(photo_mask) > 0
    ytop, ybot = int(ys.min()), int(ys.max())
    half_w = (xs.max() - xs.min() + 1) / 2.0
    axis_x = (xs.max() + xs.min()) / 2.0
    if half_w <= 1:
        return None
    elev = math.radians(max(0.0, float(elevation_deg or 0.0)))
    rim_rise = half_w * math.sin(elev)
    cy_p = ytop + max(1.0, rim_rise)
    rx = max(1.5, 0.55 * half_w)
    ry = max(1.5, 0.55 * rim_rise)
    yy, xx = np.mgrid[0:mask_bool.shape[0], 0:mask_bool.shape[1]]
    inside = (((xx - axis_x) / rx) ** 2 + ((yy - cy_p) / ry) ** 2) <= 1.0
    # R10: mask phải ép về bool. Nếu để uint8 thì `inside & photo_mask` vẫn là
    # số nguyên và `photo_rgb[sel]` bị hiểu là CHỈ SỐ HÀNG → chỉ lấy hàng 0,1
    # của ảnh (đỉnh đầu), nên phép đo báo "lòng tối" cho cả đĩa vàng sáng.
    sel = inside & mask_bool
    if int(sel.sum()) < 12:
        return None
    photo_inner = np.median(photo_rgb[sel], axis=0)
    if float(photo_inner.mean()) < 120.0:
        # Ảnh cho thấy lòng TỐI thật → không có gì để khẳng định.
        return None

    top = scene.copy()
    # R4: nhìn DỌC trục Y. Xoay +90° quanh X thì z' = y nên z-buffer (lớn hơn
    # thắng) giữ đúng mặt TRÊN. Xoay −90° cho z' = −y → đang nhìn mặt ĐÁY, và
    # mọi mô hình đều bị coi là "miệng tối" (đó là lỗi của phép đo cũ).
    top.apply_transform(
        trimesh.transformations.rotation_matrix(math.pi / 2.0, [1.0, 0.0, 0.0])
    )
    frame, covered = render_view(top, texture)
    rys, rxs = np.nonzero(covered)
    if rxs.size == 0:
        return None
    cx = (rxs.min() + rxs.max()) / 2.0
    cy = (rys.min() + rys.max()) / 2.0
    radius = max(1.0, min(rxs.max() - rxs.min(), rys.max() - rys.min()) / 2.0)
    inner = np.hypot(rxs - cx, rys - cy) < 0.45 * radius
    if int(inner.sum()) < 20:
        return None
    render_inner = np.median(frame[rys[inner], rxs[inner]], axis=0)
    return float(np.abs(render_inner - photo_inner).mean())


def _mesh_row_profile(scene, bins=21):
    """Bán kính lớn nhất theo chiều cao, chuẩn hoá theo bán kính lớn nhất.

    Bất biến với độ phóng: giá trị là tỉ lệ, không phải đơn vị cảnh.
    """
    v = scene.vertices
    ys = v[:, 1]
    lo, hi = float(ys.min()), float(ys.max())
    span = max(1e-9, hi - lo)
    rad = np.hypot(v[:, 0], v[:, 2])
    out = np.zeros(bins)
    idx = np.clip(((ys - lo) / span * bins).astype(int), 0, bins - 1)
    np.maximum.at(out, idx, rad)
    return out / max(1e-9, out.max())


def _photo_row_profile(mask, bins=21):
    """Nửa bề rộng từng hàng của mask ảnh, chuẩn hoá theo giá trị lớn nhất.

    Đây là hình dạng NGƯỜI DÙNG THẤY trong ảnh, không qua phép chiếu nào. So với
    `_mesh_row_profile` là so hình dạng thân thuần.
    """
    m = np.asarray(mask) > 0
    ys, _xs = np.nonzero(m)
    if ys.size == 0:
        return np.zeros(bins)
    ytop, ybot = int(ys.min()), int(ys.max())
    half = []
    for r in range(ybot, ytop - 1, -1):     # từ ĐÁY lên, cùng chiều với mesh
        cols = np.nonzero(m[r])[0]
        half.append((cols.max() - cols.min() + 1) / 2.0 if cols.size else 0.0)
    half = np.asarray(half, dtype=np.float64)
    if half.size < 2:
        return np.zeros(bins)
    idx = np.linspace(0, half.size - 1, bins).astype(int)
    picked = half[idx]
    return picked / max(1e-9, picked.max())


def main_check():
    failures = []
    rows = []
    # Nhãn phụ để cổng biết ảnh nào dựng DÁNG MẪU (không đo từ ảnh) — xem
    # `measured_from_photo` bên dưới.
    global _META, _SCENES, _PHOTO_PROFILES, _UV, _ELEV, _PHOTO_MASKS
    _META = {}
    _SCENES = {}
    _PHOTO_PROFILES = {}
    _UV = {}
    _ELEV = {}
    _PHOTO_MASKS = {}

    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        expected = name.split("-")[0]
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        photo = Image.open(io.BytesIO(raw)).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)
        photo_rgb = np.asarray(photo, dtype=np.float64)
        seg = M.Segmenter("u2netp", 256)

        # Truyền ĐÚNG như FE/API thật sự truyền: hint từ productId, và
        # `autoIsolate: true` (DesignContext luôn gửi cờ này). Trước đây cổng
        # gọi trần `_process(raw, ...)`: không hint, không autoIsolate, nên ảnh
        # chồng bát bị rejected ngay trong cổng và cổng KHÔNG BAO GIỜ thấy giá
        # trị người dùng nhận được — với autoIsolate, chính bowl-001/bowl-003
        # dựng ra H/D 1.006/2.647 (bát thành ống) mà cổng vẫn xanh.
        res = main._process(
            raw, "pottery-" + name, expected,
            options=main.Options(autoIsolate=True),
        )
        status = res["status"]
        model_type = res["modelType"] or expected

        if status == "rejected":
            rows.append((name, status, model_type, None, None, None, None, None))
            continue

        # R29: mask tham chiếu là ĐÚNG mask đường sản phẩm dựng dáng từ nó
        # (`main` thay mask bằng `shape["mask"]` khi autoIsolate tách được một
        # vật, và trả nó ở `maskPng`). Trước đây cổng dùng `alpha_mask` gốc:
        # với plate-001 (3 đĩa lá rời) nó là mask của CẢ BA (11128 px) trong
        # khi mesh là MỘT đĩa giữa (mask 3972 px) — IoU 0.417 giả; dùng mask
        # sản phẩm thì IoU 0.936 (đúng đường sản phẩm). Fallback `alpha_mask`
        # chỉ khi API không trả mask.
        if res.get("maskPng"):
            photo_mask = np.asarray(
                Image.open(io.BytesIO(base64.b64decode(res["maskPng"].split(",", 1)[1])))
            ) > 128
        else:
            photo_mask, _ = seg.alpha_mask(raw)

        scene = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb", force="mesh",
        )
        value = iou_at(scene, photo_mask, model_type, res.get("viewElevationDeg"))

        dims = res.get("dimensions") or {}
        aspect_err = None
        ref_aspect = None
        # R7: so tỉ lệ phải ở CÙNG góc nhìn. Với đĩa chụp từ trên, H/D 3D (~0.1)
        # khác bản chất với aspect silhouette trong ảnh — so trực tiếp là sai.
        plan_view = "footprint" in res and res.get("footprint")
        if not plan_view:
            # R7: dùng ĐÚNG góc nâng đo được từ ảnh (vision trả về), không dùng
            # hằng số theo dáng — đó mới là góc mà mô hình phải khớp.
            measured_deg = res.get("viewElevationDeg")
            elevation = (
                math.radians(measured_deg) if isinstance(measured_deg, (int, float))
                else ELEVATION.get(model_type, 0.24)
            )
            projected = project(scene.vertices, elevation)
            span = np.ptp(projected, axis=0)
            mesh_aspect_p = float(span[1] / max(1e-9, span[0]))
            box = silhouette_mod.bbox_of(photo_mask)
            bw = box["maxX"] - box["minX"] + 1
            bh = box["maxY"] - box["minY"] + 1
            ref_aspect = bh / max(1e-9, bw)
            aspect_err = abs(mesh_aspect_p / ref_aspect - 1.0)

        bounds = scene.bounds
        mesh_h = float(bounds[1][1] - bounds[0][1])
        mesh_d = float(max(bounds[1][0] - bounds[0][0], bounds[1][2] - bounds[0][2]))
        mesh_aspect = mesh_h / max(1e-9, mesh_d)

        seam = back_seam_score(scene, scene.visual.material.baseColorTexture)
        cap = mouth_dark_share(scene, scene.visual.material.baseColorTexture,
                               photo_rgb, photo_mask, res.get("viewElevationDeg") or 0.0)

        _META[name] = {k: True for k in ("fromPile",) if res.get("metrics", {}).get(k)}
        _UV[name] = res.get("uvMode")
        _ELEV[name] = float(res.get("viewElevationDeg") or 0.0)
        _PHOTO_MASKS[name] = photo_mask
        _SCENES[name] = scene
        _PHOTO_PROFILES[name] = _photo_row_profile(photo_mask)
        rows.append((name, status, model_type, value, aspect_err, mesh_aspect, seam, cap))

    print(f"{'name':<11}{'status':<9}{'type':<7}{'IoU':>6}{'aspErr':>8}"
          f"{'meshH/D':>9}{'backStd':>9}{'capDark':>9}")
    for row in rows:
        name, status, model_type, value, aspect_err, mesh_aspect, seam, lift = row
        if value is None:
            print(f"{name:<11}{status:<9}{model_type:<7}{'—':>6}")
            continue
        print(f"{name:<11}{status:<9}{model_type:<7}{value:6.3f}"
              f"{(aspect_err or 0) * 100:7.1f}%{mesh_aspect:9.3f}{seam:9.1f}{(lift if lift is not None else -1):9.2f}")

    def check(label, ok, detail=""):
        if ok:
            print(f"  PASS  {label}" + (f" — {detail}" if detail else ""))
        else:
            failures.append(label)
            print(f"  FAIL  {label}" + (f" — {detail}" if detail else ""))

    # Ảnh chồng vật dựng DÁNG MẪU (`section:"reference"`, `fromPile`) thì KHÔNG
    # thể khớp silhouette của chồng — đó là bản chất, không phải lỗi. Chúng được
    # kiểm bằng tiêu chí riêng bên dưới, không được tính vào các cổng "khớp ảnh".
    def measured_from_photo(row):
        return "fromPile" not in _META.get(row[0], {})

    ok_rows = [r for r in rows if r[3] is not None and r[1] == "ok"
               and measured_from_photo(r)]
    low_iou = [(r[0], round(r[3], 3)) for r in ok_rows if r[3] < MIN_IOU]
    check(f"IoU ≥ {MIN_IOU} cho mọi ảnh dựng được", not low_iou, str(low_iou))

    bad_aspect = [r[0] for r in rows if r[4] is not None and r[4] > MAX_ASPECT_ERR
                  and measured_from_photo(r)]
    check(f"sai số tỉ lệ H/D ≤ {MAX_ASPECT_ERR * 100:.0f}%", not bad_aspect, str(bad_aspect))

    flat_rows = [r for r in rows if r[2] in FLAT and r[5] is not None
                 and measured_from_photo(r)]
    bad_flat = [(r[0], round(r[3], 3)) for r in flat_rows
                if r[3] is not None and r[3] < MIN_PLATE_IOU]
    check("đĩa/bát khớp silhouette ở góc nhìn thật", not bad_flat, str(bad_flat))

    bad_band = [(r[0], round(r[5], 3)) for r in flat_rows
                if r[2] == "plate" and not (PLATE_ASPECT_BAND[0] <= r[5] <= PLATE_ASPECT_BAND[1])]
    check("đĩa có H/D trong dải đĩa thật (không thành đĩa mỏng)", not bad_band, str(bad_band))

    dull_back = [(r[0], round(r[6], 1)) for r in rows
                 if r[6] is not None and r[3] is not None and r[6] < BACK_COLUMN_STD_MIN]
    check("mặt sau texture có hoa văn, không phải vệt hằng", not dull_back, str(dull_back))

    # Ảnh chồng vật: "lòng" của ảnh không phải lòng của chiếc được dựng (có 6
    # chiếc), nên phép so này vô nghĩa — không tính vào cổng.
    dark_cap = [(r[0], round(r[7], 1)) for r in rows
                if r[7] is not None and r[3] is not None and r[7] > CAP_DELTA_MAX
                and measured_from_photo(r)]
    check(f"miệng/lòng giữ màu thật của ảnh (Δ < {CAP_DELTA_MAX:.0f})",
          not dark_cap, str(dark_cap))

    # Tỉ lệ THẬT của mesh, KHÔNG qua phép chiếu. Phép "sai số H/D" ở trên chiếu
    # mesh ở đúng góc nâng ĐO ĐƯỢC rồi so với ảnh — nên nó tự xác nhận giả định
    # của chính nó: góc sai thì vẫn khớp. Đó là lý do cổng từng xanh trong khi
    # ảnh chồng bát dựng ra một chiếc bát cao gấp 2.6 lần đường kính.
    # Dải dưới là giới hạn VẬT LÝ của đồ gốm bưng được, không phải số của ảnh.
    PHYSICAL_BAND = {"bowl": (0.25, 0.90), "mug": (0.55, 1.60), "plate": (0.05, 0.35),
                     "vase": (0.55, 3.00)}
    bad_shape = []
    for row in rows:
        name, status, model_type, value, _a, mesh_aspect, _s, _c = row
        if status == "rejected" or mesh_aspect is None:
            continue
        band = PHYSICAL_BAND.get(model_type)
        if band and not (band[0] <= mesh_aspect <= band[1]):
            bad_shape.append((name, round(mesh_aspect, 2), band))
    check("tỉ lệ 3D nằm trong dải gốm thật (không thành ống/đĩa mỏng)",
          not bad_shape, str(bad_shape))

    # BẤT BIẾN HÌNH DẠNG: profile r(t) của mesh phải bám profile r(t) của ảnh.
    #
    # Vì sao cần: các cổng phía trên so IoU sau khi chuẩn hoá bbox từng bên, nên
    # một mô hình cao gấp đôi vẫn "khớp" nếu bbox cũng cao gấp đôi. Đo được lỗi
    # thật: vase-001 có profile ảnh loe ra ở miệng (r cuối 0.79 rồi thắt 0.17) còn
    # mesh thẳng đều (0.95 → 0.97) — mất vành loe — mà IoU vẫn 0.919.
    #
    # Phép so dưới đây lấy 21 mốc theo CHIỀU CAO, mỗi mốc là bán kính chia bán
    # kính lớn nhất: bất biến với độ phóng, khung hình và góc nâng. Chỉ còn lại
    # khác biệt HÌNH DẠNG THÂN.
    # CHỈ áp cho dáng ĐỨNG. Với đĩa, "profile theo hàng" của ảnh là ellipse nhìn
    # nghiêng còn "profile theo cao độ" của mesh là bán kính — hai đại lượng khác
    # bản chất, so là sai (đo được: plate-004 lệch 0.193 dù hình khớp). Hình dạng
    # đĩa đã có cổng riêng: `outline_check.py`.
    shape_errs = []
    for row in rows:
        name, status, model_type, value, _a, _s, _c, _l = row
        if status == "rejected" or not measured_from_photo(row):
            continue
        if model_type in FLAT:
            continue
        sc = _SCENES.get(name)
        pm = _PHOTO_PROFILES.get(name)
        if sc is None or pm is None:
            continue
        mp = _mesh_row_profile(sc, bins=21)
        err = float(np.abs(mp - pm).mean())
        shape_errs.append((name, round(err, 3)))
    worst = sorted(shape_errs, key=lambda x: -x[1])[:3]
    check("profile thân bám ảnh (sai số trung bình ≤ 0.20)",
          all(e <= 0.20 for _n, e in shape_errs),
          f"tệ nhất: {worst}")

    # BẤT BIẾN SILHOUETTE THEO HÀNG Ở ĐÚNG GÓC NÂNG: chiếu mesh ở
    # `viewElevationDeg` rồi so bề rộng từng hàng với ảnh (21 mốc, chuẩn hoá).
    # Khác phép profile theo CAO ĐỘ ở trên (so bán kính 3D với bề rộng hàng ảnh,
    # không chiếu nên không đúng khi ảnh nghiêng). Đây là phép so "người dùng nhìn
    # thấy gì": đo được 0.020–0.118 trên 14 ảnh dáng đứng. Trước đây mục "vành loe
    # vase-001" được coi là còn mở vì so bán kính 3D với profile hàng ảnh — lệch
    # 0.076, nhưng khi chiếu đúng góc nâng chỉ còn 0.037, và IoU 0.920: phần võng
    # cuối là cung ellipse miệng bị `_deproject_rim` cắt CÓ CHỦ Ý, không phải lỗi.
    def _row_widths(mask, bins=21):
        ys, xs = np.nonzero(mask)
        if ys.size == 0:
            return np.zeros(bins)
        ytop, ybot = int(ys.min()), int(ys.max())
        w = []
        for y in range(ybot, ytop - 1, -1):
            cols = np.nonzero(mask[y])[0]
            w.append((cols.max() - cols.min() + 1) if cols.size else 0)
        a = np.asarray(w, dtype=np.float64)
        a /= max(1e-9, a.max())
        return a[np.linspace(0, len(a) - 1, bins).astype(int)]

    proj_errs = []
    for row in rows:
        name, status, model_type, value, _a, _s, _c, _l = row
        if status == "rejected" or not measured_from_photo(row):
            continue
        if model_type in FLAT:
            continue
        sc = _SCENES.get(name)
        if sc is None:
            continue
        raw_ref = _PHOTO_MASKS.get(name)
        if raw_ref is None:
            continue
        grid = rasterize(project(sc.vertices, math.radians(_ELEV.get(name, 0.0))),
                         sc.faces, size=240)
        ref = fit_mask(raw_ref, size=240)
        err = float(np.abs(_row_widths(ref) - _row_widths(grid)).mean())
        proj_errs.append((name, round(err, 3)))
    worst_p = sorted(proj_errs, key=lambda x: -x[1])[:3]
    check("silhouette từng hàng sau chiếu ở đúng góc nâng (sai số ≤ 0.15)",
          all(e <= 0.15 for _n, e in proj_errs),
          f"tệ nhất: {worst_p}")

    # BẤT BIẾN: mọi ảnh có nhãn thư viện đều phải dựng được thứ gì đó.
    #
    # Vì sao cần: các cổng phía trên chỉ chấm ảnh `status == "ok"`. Nếu code làm
    # một ảnh rơi xuống `rejected`, ảnh đó BIẾN MẤT khỏi mọi cổng và bộ test
    # xanh trở lại — tôi đã gặp đúng cảnh này: phá bất biến pile thì `pytest` đỏ
    # nhưng `fidelity.py` vẫn PASS. Người dùng upload ảnh bộ và không có gì.
    # Cổng phải canh sự VẮNG MẶT, không chỉ canh sự sai.
    dead = [r[0] for r in rows if r[1] == "rejected"]
    check("không ảnh nào có nhãn mà không dựng được (không có ngõ cụt)",
          not dead, str(dead))

    pile_ok = [r[0] for r in rows if "fromPile" in _META.get(r[0], {})]
    check("ảnh chồng vật dựng DÁNG MẪU với nhãn reference, không đo từ mảnh",
          len(pile_ok) >= 1, f"{len(pile_ok)} ảnh: {pile_ok}")

    # BẤT BIẾN TEXTURE: dáng mẫu từ ảnh chồng vật là vật TRÒN XOAY đứng (bát/
    # cốc/bình) ⇒ phải map lathe-decal. Trước đây `main._process` lấy
    # `planar = status == "partial"` và nhánh dáng mẫu cũng trả `partial`, nên bát
    # dựng đứng bị chiếu phẳng từ trên (u=x, v=z) — hoa văn lộn ngược (hoa ở
    # đáy thay vì miệng). Chỉ dáng mẫu ĐĨA (có footprint) mới được planar-top.
    bad_uv = []
    for r in rows:
        name, status, model_type = r[0], r[1], r[2]
        if "fromPile" not in _META.get(name, {}):
            continue
        want = "planar-top" if model_type == "plate" else "lathe-decal"
        if _UV.get(name) != want:
            bad_uv.append((name, _UV.get(name), want))
    check("dáng mẫu đứng map texture theo thân (lathe-decal), không planar-top",
          not bad_uv, str(bad_uv))

    print(f"\n{'PASS' if not failures else 'FAIL'} — {len(failures)} mục lỗi")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main_check())
