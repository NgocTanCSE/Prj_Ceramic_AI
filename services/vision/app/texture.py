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

import io
import math

import cv2
import numpy as np
from PIL import Image

from . import constants as C


def _to_rgba(image_bytes):
    return Image.open(io.BytesIO(image_bytes)).convert("RGBA")


def _resize_to(img, size):
    return img.resize((size, size), Image.LANCZOS)


def _sobel(gray):
    arr = np.asarray(gray, dtype=np.float32) / 255.0
    gx = np.zeros_like(arr)
    gy = np.zeros_like(arr)
    gx[:, 1:-1] = (arr[:, 2:] - arr[:, :-2]) * 0.5
    gy[1:-1, :] = (arr[2:, :] - arr[:-2, :]) * 0.5
    return np.hypot(gx, gy)


def _dilate(mask, rounds=2):
    out = mask.astype(bool)
    for _ in range(rounds):
        grown = out.copy()
        grown[1:, :] |= out[:-1, :]
        grown[:-1, :] |= out[1:, :]
        grown[:, 1:] |= out[:, :-1]
        grown[:, :-1] |= out[:, 1:]
        out = grown
    return out


def _erode(mask, rounds=2):
    out = mask.astype(bool)
    for _ in range(rounds):
        shrunk = out.copy()
        shrunk[1:, :] &= out[:-1, :]
        shrunk[:-1, :] &= out[1:, :]
        shrunk[:, 1:] &= out[:, :-1]
        shrunk[:, :-1] &= out[:, 1:]
        out = shrunk
    return out


def _glaze_base(rgba, mask):
    body = rgba[mask]
    if body.size == 0:
        return np.array([236, 232, 220], dtype=np.uint8)
    quant = np.clip(body[:, :3].astype(np.int32) // 16, 0, 15)
    keys = quant[:, 0] * 256 + quant[:, 1] * 16 + quant[:, 2]
    counts = np.bincount(keys, minlength=4096)
    dominant = int(np.argmax(counts))
    picked = body[keys == dominant][:, :3]
    if picked.size == 0:
        return np.median(body[:, :3], axis=0).astype(np.uint8)
    return np.clip(picked.mean(axis=0), 0, 255).astype(np.uint8)


def _fill_outside(out, alpha, base):
    if not alpha.any() or alpha.all():
        return out
    filled = out.copy()
    filled[~alpha] = np.clip(base, 0, 255).astype(np.uint8)
    return filled


def _deproject(rgba, mask, plan, size):
    """Ép mặt ellipse trong ảnh thành hình tròn của texture.

    `plan` = (cx, cy, a, b, theta) theo **pixel của ảnh gốc** (main đã nhân bề
    rộng ảnh). Bán trục pixel được chuẩn hoá theo nửa cạnh ảnh đích.
    """
    cx, cy, a, b, theta = plan
    if a <= 1e-9 or b <= 1e-9 or size <= 0:
        return rgba, mask
    radius = size / 2.0
    cos_t, sin_t = math.cos(theta), math.sin(theta)
    rx, ry = a / radius, b / radius
    matrix = np.array([
        [rx * cos_t, -ry * sin_t, cx - rx * cos_t * radius + ry * sin_t * radius],
        [rx * sin_t, ry * cos_t, cy - rx * sin_t * radius - ry * cos_t * radius],
    ], dtype=np.float64)
    warped = cv2.warpAffine(rgba, matrix, (size, size),
                            flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                            borderMode=cv2.BORDER_REPLICATE)
    alpha = cv2.warpAffine((mask.astype(np.uint8) * 255), matrix, (size, size),
                           flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
                           borderMode=cv2.BORDER_CONSTANT) > 128
    return warped, alpha


def analyze_surface(rgba, alpha):
    """Đo độ lồi/lõm và độ bóng từ chính ảnh (không theo tên mẫu).

    - `relief`: biến thiên luma TẦN SỐ CAO ở vùng ÍT SẮC (chạm khắc/rãnh trên
      men đơn sắc). Hoa văn màu (chroma cao) bị chiết khấu để không bị coi là
      chạm nổi trên men bóng.
    - `roughness`: men nhẵn/bóng → 0.15; càng nhiều chạm khắc → càng mờ (tối
      đa 0.60). Không phải hằng số cho mọi mẫu.
    """
    arr = np.asarray(rgba)
    if arr.ndim == 3 and arr.shape[2] == 4:
        rgb = arr[:, :, :3].astype(np.float32)
    else:
        rgb = arr.astype(np.float32)
    mask = np.asarray(alpha) > 0
    if int(mask.sum()) < 64:
        return {"relief": 0.0, "roughness": float(C.GLB_ROUGHNESS), "achromaticDetail": 0.0}
    eroded = cv2.erode(mask.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    if int(eroded.sum()) >= 100:
        mask = eroded
    gray = cv2.cvtColor(np.clip(rgb, 0, 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    chroma = rgb.max(axis=2) - rgb.min(axis=2)
    mu = cv2.blur(gray, (9, 9))
    mu2 = cv2.blur(gray * gray, (9, 9))
    lstd = np.sqrt(np.maximum(mu2 - mu * mu, 0.0))
    cmu = cv2.blur(chroma, (9, 9))
    cmu2 = cv2.blur(chroma * chroma, (9, 9))
    cstd = np.sqrt(np.maximum(cmu2 - cmu * cmu, 0.0))
    ach = lstd * (1.0 - np.clip(cstd / 25.0, 0.0, 1.0))
    detail = float((ach * (lstd > 12.0))[mask].mean())
    relief = float(np.clip((detail - 6.0) / 6.0, 0.0, 1.0))
    # Men bóng mặc định 0.15; chạm khắc/không men tăng dần tới 0.60.
    roughness = float(np.clip(C.GLB_ROUGHNESS + 0.45 * relief, 0.0, 1.0))
    return {
        "relief": round(relief, 4),
        "roughness": round(roughness, 4),
        "achromaticDetail": round(detail, 2),
    }


def build_surface_maps(texture, relief, normal_min=0.35):
    """Sinh normal map (tangent-space) + metallicRoughness (G=roughness) từ texture.

    Normal map chỉ có khi `relief >= normal_min` để men nhẵn/bóng không bị gắn
    bump giả. Roughness map là ảnh xám G=255; roughnessFactor của material giữ
    độ bóng đo được theo từng mẫu (G=1 không nhân đè).
    """
    size = texture.size
    rgb = np.asarray(texture.convert("RGB"), dtype=np.float32)
    gray = cv2.cvtColor(rgb.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    normal_img = None
    if float(relief) >= float(normal_min):
        # R44: bản cũ blur σ=size/256=4px + gain 0.85/255 làm normal map gần
        # như phẳng (rms slope 0.01 ≈ 0.6° — chạm khắc vẫn nhìn trơn). Giữ nét
        # bằng blur nhẹ σ≈1.2px và tăng gain để groove/ridge hiện rõ dưới đèn.
        smooth = cv2.GaussianBlur(gray, (0, 0), max(1.0, size[0] / 768.0))
        gx = cv2.Sobel(smooth, cv2.CV_32F, 1, 0, ksize=3) / 8.0
        gy = cv2.Sobel(smooth, cv2.CV_32F, 0, 1, ksize=3) / 8.0
        strength = float(relief) * 6.2
        nx = -gx * strength / 255.0
        ny = gy * strength / 255.0
        # kẹp độ dốc để mép cực mạnh không lật normal
        mag = np.hypot(nx, ny)
        clip = mag > 1.4
        if bool(clip.any()):
            scale = 1.4 / np.maximum(mag, 1e-6)
            nx = np.where(clip, nx * scale, nx)
            ny = np.where(clip, ny * scale, ny)
        nz = np.ones_like(nx)
        norm = np.sqrt(nx * nx + ny * ny + nz * nz)
        nx /= norm
        ny /= norm
        nz /= norm
        nrm = np.dstack([
            np.clip((nx * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((ny * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((nz * 0.5 + 0.5) * 255.0, 0, 255),
        ]).astype(np.uint8)
        normal_img = Image.fromarray(nrm, mode="RGB")
    h, w = gray.shape
    mr = np.dstack([
        np.full((h, w), 255, np.uint8),
        np.full((h, w), 255, np.uint8),
        np.zeros((h, w), np.uint8),
    ])
    rough_img = Image.fromarray(mr, mode="RGB")
    return normal_img, rough_img


def _chroma_map(rgb):
    arr = np.asarray(rgb, dtype=np.float64)
    return arr / np.maximum(arr.sum(axis=-1, keepdims=True), 1.0)


def _strip_neighbor_bleed(rgba, mask, chroma_min=0.18, ring_px=2):
    """R50d: xoá phần VẬT KỀ lọt vào mask planar do watershed cắt qua nó.

    Ảnh nhiều vật chạm nhau: `split_objects` có thể để lại một dải của vật
    bên cạnh dính vào mask vật được chọn (plate-001: lá đồng lấn vào mép trái
    lá xanh). Điều kiện lọc dựa trên hai tín hiệu tổng quát, không theo tên
    mẫu và không phụ thuộc độ sáng (vì bóng/ánh sáng đổi luma nhưng ít đổi
    sắc độ):

    1) Pixel lệch SẮC ĐỘ (chromaticity L1) mạnh so với men chủ đạo của chính
       vật (men chủ đạo lấy từ lòng đã co để viền/hoa văn sát biên không kéo
       màu gốc).
    2) Thành phần đó chạm biên mask, và phía NGOÀI mask ngay sát nó là một vật
       có màu (khác màu nền ảnh) trùng sắc độ với thành phần — tức mask bị cắt
       ngang qua một vật kề. Viền/hoa văn thật của chính vật nằm cạnh nền ảnh
       (không trùng nền) nên KHÔNG bị xoá, dù nó cũng lệch màu so với men.
    """
    m = np.asarray(mask) > 0
    if m.ndim != 2 or int(m.sum()) < 64:
        return m
    arr = np.asarray(rgba)
    if arr.ndim != 3 or arr.shape[:2] != m.shape:
        return m
    rgb = arr[:, :, :3].astype(np.float64)
    h, w = m.shape
    k = max(3, int(round(min(h, w) * 0.02)) | 1)
    interior = cv2.erode(m.astype(np.uint8), np.ones((k, k), np.uint8)) > 0
    if int(interior.sum()) < max(24, int(m.sum() * 0.2)):
        interior = m
    base = _glaze_base(
        np.dstack([np.clip(rgb, 0, 255).astype(np.uint8),
                   np.full((h, w), 255, np.uint8)]),
        interior,
    ).astype(np.float64)
    base_c = base / max(1.0, float(base.sum()))
    dev = (np.abs(_chroma_map(rgb) - base_c.reshape(1, 1, 3)).sum(axis=2) > chroma_min) & m
    if not bool(dev.any()):
        return m
    outside = ~m
    ring = (cv2.dilate(outside.astype(np.uint8),
                       np.ones((2 * ring_px + 1,) * 2, np.uint8)) > 0) & outside
    if int(ring.sum()) < 4:
        return m
    b = max(2, min(h, w) // 32)
    border = np.zeros((h, w), bool)
    border[:b, :] = True
    border[-b:, :] = True
    border[:, :b] = True
    border[:, -b:] = True
    bg_pix = rgb[border & outside]
    if bg_pix.shape[0] < 8:
        bg_pix = rgb[ring]
    bg_med = np.median(bg_pix, axis=0)
    bg_c = bg_med / max(1.0, float(bg_med.sum()))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(
        dev.astype(np.uint8), connectivity=8
    )
    near_out = cv2.dilate(outside.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    grow = np.ones((2 * ring_px + 1,) * 2, np.uint8)
    cleaned = m.copy()
    removed = False
    for i in range(1, n):
        if int(stats[i, cv2.CC_STAT_AREA]) < 4:
            continue
        comp = labels == i
        if not bool((comp & near_out).any()):
            continue
        local_ring = ring & (cv2.dilate(comp.astype(np.uint8), grow) > 0)
        if int(local_ring.sum()) < 4:
            continue
        r_med = np.median(rgb[local_ring], axis=0)
        r_c = r_med / max(1.0, float(r_med.sum()))
        if float(np.abs(r_c - bg_c).sum()) <= chroma_min:
            continue
        c_med = np.median(rgb[comp], axis=0)
        c_c = c_med / max(1.0, float(c_med.sum()))
        if float(np.abs(c_c - r_c).sum()) > chroma_min:
            continue
        cleaned[comp] = False
        removed = True
    return cleaned if removed else m


def build_texture(image_bytes, mask, size=C.GLB_TEXTURE_SIZE, detail_threshold=0.10,
                  fade=0.0, plan=None, body_center=None, body_half=None,
                  symmetric_body=False, handle_span=None, handle_outward=None):
    img = _to_rgba(image_bytes)
    native = np.asarray(mask) > 0
    mask_dtype = np.asarray(mask).dtype
    if plan is not None and int(native.sum()) >= 64:
        # R50d: mask planar tách từ ảnh nhiều vật có thể dính dải vật kề; lọc
        # ở đúng độ phân giải mask (chụp ảnh cùng kích thước) trước khi resize.
        hm, wm = native.shape
        small_rgb = np.asarray(
            img.convert("RGB").resize((wm, hm), Image.LANCZOS), dtype=np.uint8
        )
        cleaned = _strip_neighbor_bleed(small_rgb, native)
        if int(cleaned.sum()) < int(native.sum()):
            mask = cleaned.astype(mask_dtype)
            native = cleaned
    trimmed_mask = _erode(native, rounds=1)
    if int(trimmed_mask.sum()) >= max(24, int(native.sum() * 0.60)):
        mask = trimmed_mask.astype(mask_dtype)
    if plan is not None:
        mask_full = np.asarray(
            Image.fromarray((mask * 255).astype(np.uint8)).resize(img.size, Image.BILINEAR)
        ) > 128
        frame = float(img.width)
        warped, alpha = _deproject(
            np.asarray(img, dtype=np.uint8)[:, :, :3],
            mask_full,
            (plan[0] * frame, plan[1] * frame, plan[2] * frame, plan[3] * frame, plan[4]),
            size,
        )
        img = Image.fromarray(warped, mode="RGB")
        rgba = warped.astype(np.float64)
    else:
        full_mask = np.asarray(
            Image.fromarray((mask * 255).astype(np.uint8)).resize(img.size, Image.BILINEAR)
        ) > 128
        # R14b: `body_center`/`body_half` là tỉ lệ theo bề rộng ẢNH GỐC (main
        # chia `axisX / mask_w` với mask_w = chiều rộng ảnh đo). Crop bbox phía
        # dưới làm đổi gốc toạ độ: phải nhân với bề rộng ảnh TRƯỚC khi crop rồi
        # trừ x0, không được nhân với (x1−x0+1) của bbox. Trước đây trộn hai
        # đơn vị này nên vật lệch tâm (cốc có quai) bị cắt lệch hẳn sang phải:
        # đo trên ảnh tổng hợp thân xanh/đỏ tâm 180/400 → texture chỉ còn 1.6%
        # xanh (mất nửa trái thân).
        photo_w_orig = float(img.width)
        ys, xs = np.nonzero(full_mask)
        if xs.size:
            pad = max(2, int(0.02 * max(xs.max() - xs.min(), ys.max() - ys.min())))
            x0 = max(0, int(xs.min()) - pad)
            x1 = min(img.width - 1, int(xs.max()) + pad)
            y0 = max(0, int(ys.min()) - pad)
            y1 = min(img.height - 1, int(ys.max()) + pad)
            img = img.crop((x0, y0, x1 + 1, y1 + 1))
            full_mask = full_mask[y0:y1 + 1, x0:x1 + 1]

        # R14: dải ảnh dùng cho texture là BỀ MẶT TRÒN XOAY, không phải cả bbox.
        # Với cốc có quai, bbox rộng hơn thân ~24% (mug-001: bbox 166px, thân
        # 127px): quai và nền giữa quai–thân nằm ngay trong dải, nên thân bị nén
        # và phần lớn texture là màu nền phẳng → trên mô hình hiện thành phiến
        # xám sau lưng cốc.
        # `body_center`/`body_half` là TỈ LỆ theo bề rộng ảnh (0..1), không phải
        # pixel: `axisX` bên silhouette đo trên mask 256px còn ảnh gốc 750px,
        # trộn hai đơn vị này từng làm dải bị cắt lệch hẳn sang một bên.
        if body_center is not None and body_half is not None:
            cx_img = float(body_center) * photo_w_orig - x0
            half_img = float(body_half) * photo_w_orig
            bx0 = int(round(max(0, min(img.width - 2, cx_img - half_img))))
            bx1 = int(round(max(bx0 + 2, min(img.width - 1, cx_img + half_img))))
            img = img.crop((bx0, 0, bx1 + 1, img.height))
            full_mask = full_mask[:, bx0:bx1 + 1]
            if symmetric_body:
                # R50: cốc có quai — chỉ sửa dải hàng QUAI bám vào thân (theo
                # handle_span t của silhouette) và dùng bán kính phía THÂN SẠCH
                # (phía ngược quai), không cắt min(left,right) từng hàng như
                # R49 (trục lệch vài px làm 240/298 hàng bị cắt so le → vệt
                # vòng đồng tâm quanh gốc quai). Ngoài dải quai giữ nguyên mask.
                # Trong dải quai: (a) mask đối xứng quanh trục theo bán kính
                # sạch đã làm trơn dọc, (b) dải 28% sát biên phía quai được
                # gương từ phía sạch (blend mềm) để xoá gốc/bóng quai khỏi
                # texture thân — trước đây gốc quai bị row-normalize kéo thành
                # vòng khoét đen trên thân cạnh quai.
                axis_col = cx_img - bx0
                hh, ww = full_mask.shape
                ys_m, xs_m = np.nonzero(full_mask)
                if ys_m.size < 16:
                    pass
                else:
                    top_m, bot_m = int(ys_m.min()), int(ys_m.max())
                    clean_left = (handle_outward is None or float(handle_outward) >= 0)
                    raw_half = np.full(hh, np.nan, dtype=np.float64)
                    orig_ext = np.zeros((hh, 2), dtype=np.int32)
                    orig_ext[:] = -1
                    for yy in range(hh):
                        xs_r = np.flatnonzero(full_mask[yy])
                        if xs_r.size == 0:
                            continue
                        l_r, r_r = int(xs_r[0]), int(xs_r[-1])
                        orig_ext[yy] = (l_r, r_r)
                        raw_half[yy] = (axis_col - l_r) if clean_left else (r_r - axis_col)
                    valid = ~np.isnan(raw_half)
                    if int(valid.sum()) >= 8:
                        idx_v = np.flatnonzero(valid)
                        filled = np.interp(np.arange(hh), idx_v, raw_half[idx_v])
                        # làm trơn dọc trục (σ ~ 6px ảnh gốc ≈ 2px mask 256) để
                        # bán kính sạch không bậc thang theo mask 256px
                        sig = max(2.0, hh / 90.0 / 2.0)
                        rad = max(1, int(math.ceil(sig * 2.5)))
                        kk = np.exp(-0.5 * (np.arange(-rad, rad + 1) / sig) ** 2)
                        kk /= kk.sum()
                        clean_half = np.convolve(np.pad(filled, rad, mode='edge'), kk, mode='valid')
                        if handle_span is None:
                            lo_t, hi_t = 0.0, 1.0
                        else:
                            lo_t = max(0.0, float(handle_span[0]) - 0.06)
                            hi_t = min(1.0, float(handle_span[1]) + 0.06)
                        span_h = max(1, bot_m - top_m)
                        rgb_np = np.asarray(img.convert('RGB'), dtype=np.float64).copy()
                        xs_axis = np.arange(ww, dtype=np.float64)
                        for yy in range(hh):
                            t_y = (bot_m - yy) / float(span_h)
                            if t_y < lo_t or t_y > hi_t or orig_ext[yy, 0] < 0:
                                continue
                            ch = float(clean_half[yy])
                            if ch < 2.0:
                                continue
                            # (a) mask đối xứng quanh trục theo bán kính sạch
                            lo_r = max(0, int(math.floor(axis_col - ch)))
                            hi_r = min(ww - 1, int(math.ceil(axis_col + ch)))
                            row = np.zeros(ww, dtype=bool)
                            row[lo_r:hi_r + 1] = True
                            full_mask[yy] = row
                            # (b) gương dải ngoài cùng phía quai từ phía sạch
                            wy = max(0.0, min(1.0, min(t_y - lo_t, hi_t - t_y) / 0.025))
                            # R50c: dải thay thế phải nằm PHÍA QUAI (cạnh bị
                            # gốc/bóng quai làm bẩn), không phải phía sạch.
                            # clean_left=True nghĩa là phía trái sạch → quai
                            # bên phải → sửa dải phải; và ngược lại.
                            if clean_left:
                                xs_handle = np.arange(max(0, int(math.floor(axis_col + 0.72 * ch))),
                                                      min(ww, int(math.ceil(axis_col + ch)) + 1))
                            else:
                                xs_handle = np.arange(max(0, int(math.floor(axis_col - ch))),
                                                      min(ww, int(math.ceil(axis_col - 0.72 * ch))))
                            if xs_handle.size == 0:
                                continue
                            d = np.abs(xs_axis[xs_handle] - axis_col)
                            # R50c: gương kín 22% ngoài cùng (d/ch >= 0.78);
                            # vùng chuyển 0.64–0.78. Trước đây chuyển tới sát
                            # biên (0.72–1.0) nên gốc quai còn ~30–50% màu
                            # nâu/đen ở sát mép → vệt bẩn cạnh quai trên render.
                            w = np.clip((d / max(1e-6, ch) - 0.64) / 0.14, 0.0, 1.0)
                            w = w * w * (3.0 - 2.0 * w) * wy
                            xmir = axis_col + (axis_col - xs_axis[xs_handle])
                            xmir = np.clip(np.round(xmir).astype(int), 0, ww - 1)
                            # chỉ lấy pixel gương nằm trong mask phía sạch
                            ok = full_mask[yy, xmir] if False else True
                            src_pix = rgb_np[yy, xmir, :]
                            dst_pix = rgb_np[yy, xs_handle, :]
                            rgb_np[yy, xs_handle, :] = dst_pix * (1.0 - w[:, None]) + src_pix * w[:, None]
                            # R50b: ngoài mask hàng (phần vừa bị cắt / quai còn
                            # sót) replicate pixel sạch ở mép mask để nội suy
                            # subpixel khi resize không kéo màu quai vào mép texture.
                            if hi_r < ww - 1:
                                rgb_np[yy, hi_r + 1:, :] = rgb_np[yy, hi_r, :]
                            if lo_r > 0:
                                rgb_np[yy, :lo_r, :] = rgb_np[yy, lo_r, :]
                        img = Image.fromarray(np.clip(rgb_np, 0, 255).astype(np.uint8), mode='RGB')

        img = _resize_to(img, size)
        mask_img = Image.fromarray((full_mask * 255).astype(np.uint8)).resize((size, size), Image.BILINEAR)
        alpha_soft = np.asarray(mask_img, dtype=np.float64) / 255.0
        alpha = alpha_soft > 0.5
        rgba = np.asarray(img, dtype=np.uint8)[:, :, :3].astype(np.float64)
    base = _glaze_base(np.dstack([rgba.astype(np.uint8),
                                  np.full(alpha.shape, 255, np.uint8)]), alpha)

    dist = np.abs(rgba - base.reshape(1, 1, 3)).sum(axis=2)
    flat = dist[alpha]
    if flat.size == 0:
        motif = alpha.copy()
    else:
        motif = _dilate((dist > 48.0) & alpha, rounds=2)
        keep = float(motif.mean())
        if keep < 0.02:
            edges = _sobel(np.asarray(img.convert("L"), dtype=np.uint8))
            motif = _dilate(edges > detail_threshold, rounds=3) & alpha

    soft = np.clip(dist / 60.0, 0.0, 1.0) if alpha.any() else np.zeros(dist.shape)

    out = np.empty((size, size, 3), dtype=np.uint8)
    for channel in range(3):
        mixed = base[channel] + (rgba[:, :, channel] - base[channel]) * soft
        # R42: TRONG mask sản phẩm giữ NGUYÊN pixel ảnh (kể cả mảng màu nhạt
        # gần màu men nền như hoa pastel ở vai vase-004). Bản cũ kéo mọi pixel
        # gần base về base (soft fade) làm mất hoa văn nhạt và đẩy hoa văn còn
        # lại xuống thấp; chỉ ngoài mask mới pha về màu men.
        out[:, :, channel] = np.where(
            motif | alpha, rgba[:, :, channel], mixed
        ).astype(np.uint8)
    inside = out[alpha].mean(axis=0) if alpha.any() else base.astype(np.float64)
    glaze = (inside * 0.82 + 255.0 * 0.18)
    if plan is not None:
        blend = cv2.GaussianBlur(alpha.astype(np.float32), (0, 0), max(1.0, size / 256.0))
        blend = np.clip(blend, 0.0, 1.0)[:, :, None]
        out = np.clip(out.astype(np.float64) * blend + base.reshape(1, 1, 3) * (1.0 - blend), 0, 255).astype(np.uint8)
    elif alpha.any():
        # R47: chuẩn hoá theo hàng bằng biên THẬT dưới mức pixel (subpixel) lấy
        # từ mask mềm đã nội suy — KHÔNG làm trơn Gauss rộng rồi lấy mẫu ngoài
        # mask. R45b làm trơn L/R σ=3.5% chiều cao khiến biên trơn lệch ra ngoài
        # mask ở vai/đáy/hông (vase-001 vốn có silhouette gợn nhẹ); vùng lệch bị
        # lấp bằng pixel mép kéo ngang nên texture thành vệt màu phẳng, nhoè.
        # Ở đây mỗi hàng lấy giao mức alpha=0.5 hai bên (nội suy tuyến tính
        # giữa 2 pixel) rồi kéo đúng [left,right] ra toàn bộ bề rộng texture.
        # Mask 256→1024 nội suy tuyến tính nên biên đã mượt dưới pixel: không
        # gợn sóng mà cũng không còn vệt nhoè.
        af = np.zeros((size, size, 3), dtype=np.float64)
        rows_work = np.zeros((size, size, 3), dtype=np.float64)
        L = np.full(size, np.nan, dtype=np.float64)
        R = np.full(size, np.nan, dtype=np.float64)
        cols_all = np.arange(size)
        for y in range(size):
            a = alpha_soft[y]
            xs = np.nonzero(a > 0.5)[0]
            if xs.size == 0:
                continue
            left, right = int(xs[0]), int(xs[-1])
            row = out[y].astype(np.float64)
            # lỗ hổng bên trong mask: lấy pixel mask gần nhất
            if not alpha[y].all():
                hole = (~alpha[y]) & (cols_all >= left) & (cols_all <= right)
                if hole.any():
                    pos = np.searchsorted(xs, cols_all)
                    li = xs[np.clip(pos - 1, 0, xs.size - 1)]
                    ri = xs[np.clip(pos, 0, xs.size - 1)]
                    nearest = np.where(np.abs(cols_all - li) <= np.abs(cols_all - ri), li, ri)
                    row = np.where(hole[:, None], row[nearest], row)
            # ngoài [left,right]: replicate mép để phần lẻ subpixel có màu vật
            if left > 0:
                row[:left] = row[left]
            if right < size - 1:
                row[right + 1:] = row[right]
            al = float(a[left])
            aL = float(a[left - 1]) if left > 0 else 0.0
            if al > 0.5 and aL < 0.5 and al - aL > 1e-6:
                l_sub = float(left - 1) + (0.5 - aL) / (al - aL)
            else:
                l_sub = float(left)
            ar = float(a[right])
            aR = float(a[right + 1]) if right < size - 1 else 0.0
            if ar > 0.5 and aR < 0.5 and ar - aR > 1e-6:
                r_sub = float(right) + (ar - 0.5) / (ar - aR)
            else:
                r_sub = float(right)
            rows_work[y] = row
            L[y] = max(0.0, min(size - 1.0, l_sub))
            R[y] = max(0.0, min(size - 1.0, r_sub))
        filled = ~np.isnan(L)
        if filled.any():
            valid_rows = np.nonzero(filled)[0]
            first, last = int(valid_rows[0]), int(valid_rows[-1])
            prev_row = rows_work[first].copy()
            prev_l, prev_r = float(L[first]), float(R[first])
            for y in range(first, last + 1):
                if filled[y]:
                    row = rows_work[y]
                    l = float(L[y])
                    r = float(R[y])
                    prev_row, prev_l, prev_r = row, l, r
                else:
                    row, l, r = prev_row, prev_l, prev_r
                if r <= l + 1e-6:
                    af[y] = row[int(round(l))]
                else:
                    x = np.linspace(l, r, size)
                    i0 = np.floor(x).astype(int)
                    i1 = np.minimum(i0 + 1, size - 1)
                    i0 = np.clip(i0, 0, size - 1)
                    f = (x - i0)[:, None]
                    af[y] = row[i0] * (1.0 - f) + row[i1] * f
            af[:first] = af[first]
            af[last + 1:] = af[last]
            out = np.clip(af, 0, 255).astype(np.uint8)
    if fade > 0.0:
        cols = np.nonzero(alpha.any(axis=0))[0]
        if cols.size:
            half = max(1.0, (cols.max() - cols.min()) / 2.0)
            centre = (cols.max() + cols.min()) / 2.0
            near_edge = np.abs(np.arange(size) - centre) / half
            ramp = np.clip((near_edge - (1.0 - fade)) / max(1e-6, fade), 0.0, 1.0)
            weight = np.repeat((1.0 - ramp * ramp * (3.0 - 2.0 * ramp))[:, None], size, axis=1)
            weight = weight[:, :, None]
            out = np.clip(out * weight + glaze.reshape(1, 1, 3) * (1.0 - weight), 0, 255).astype(np.uint8)

    # R48: làm nét nhẹ texture sau khi nội suy/chuẩn hoá hàng (nguồn 750px
    # thường bị phóng 2–4x khi vào texture 1024 → trông mờ/nhoè trên WebGL).
    if plan is None and alpha.any():
        _f = out.astype(np.float32)
        _blur = cv2.GaussianBlur(_f, (0, 0), 1.1)
        _sharp = np.clip(_f + 0.55 * (_f - _blur), 0.0, 255.0)
        out = np.where(alpha[:, :, None], _sharp, _f).astype(np.uint8)
    surface = analyze_surface(rgba, alpha)
    texture = Image.fromarray(np.dstack([out, np.full((size, size), 255, np.uint8)]), mode="RGBA")
    return texture, {"motifShare": round(float(motif.mean()), 4),
                     "baseColor": [int(v) for v in base],
                     "surface": surface}


def _opening_rows(photo, base, photo_w, lift_min=55.0, smooth_max=3.0,
                  top_frac=0.22, min_rows=20, max_rows_frac=0.45):
    body = photo[:, :photo_w, :].astype(np.float64)
    n = body.shape[0]
    if n < 16 or photo_w < 2:
        return None
    b = base.reshape(3)
    # R11: ngưỡng `lift_min` phải co theo ĐỘ SÁNG của men. Một chiếc cốc men
    # trắng (base ≈ [209,201,187]) chỉ có lòng sáng hơn thân ~26 đơn vị — dưới
    # ngưỡng 55 dành cho men tối — nên vùng miệng bị coi là "không có" và lòng
    # rơi về dải v mặc định (0.90–0.96), đúng chỗ có đường viền vàng ở mép
    # miệng → nhìn từ trên thành một đĩa nâu (mug-004, Δ 153). Lấy 10% độ sáng
    # men và chặn trên bởi ngưỡng cũ: men tối vẫn giữ 55, men sáng dùng ~20.
    b_mean = float(np.clip(b.mean(), 0.0, 255.0))
    lift_min = min(float(lift_min), max(12.0, 0.10 * b_mean))
    row_mean = body.mean(axis=1)
    dev = np.abs(row_mean - b).sum(axis=1)
    grad = np.abs(np.diff(body, axis=1)).mean(axis=(1, 2))
    hot = dev > 70.0
    i = 0
    while i < n:
        if not hot[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and (hot[j + 1] or dev[j + 1] > 45.0):
            j += 1
        # R11: một "cửa miệng" không thể cao hơn 45% chiều cao mô hình. vase-006
        # (bình men tối, hoa vàng) cho một run 15→822 = 79% chiều cao chỉ vì nền
        # trắng phía trên bình sáng hơn men; run đó được nhận, rồi toàn bộ dải
        # ảnh bị ghi đè bằng MÀU TRUNG VỊ của nó — texture thành một cột vàng
        # phẳng, hoa biến mất. Chặn trên là đủ, không cần siết ngưỡng sáng.
        if i < top_frac * n and (j - i) >= min_rows and (j - i) <= max_rows_frac * n:
            lift = float(row_mean[i:j + 1].mean()) - float(b.mean())
            smooth = float(grad[i:j + 1].mean())
            if lift > lift_min and smooth < smooth_max:
                return (i, j)
        i = j + 1
    return None


def estimate_pile_mouth_color(image_bytes, mask):
    """R49: màu lòng/viền miệng cho ảnh pile — lấy từ phễu miệng của vùng
    MỘT vật đã tách (textureMask), không lấy từ cả chồng hay hàng viền sáng.

    Trong ảnh pile (cốc men tối), hàng trên cùng của vùng vật là cung ellipse
    miệng: viền men bắt sáng rất sáng + lòng cốc tối. `_opening_rows` thấy
    dải sáng ở đỉnh nên lấy median sáng làm màu lòng → lòng/viền thành xám
    nhạt như chậu. Ở đây lấy 15% hàng trên của vùng, chọn nhóm pixel TỐI
    nhất (luma ≤ percentile 15) — đúng lòng/phần khuất của miệng — rồi lấy
    median màu.
    """
    mask_bool = np.asarray(mask) > 0
    if mask_bool.size == 0 or int(mask_bool.sum()) < 16:
        return None
    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    h_m, w_m = mask_bool.shape
    if image.size != (w_m, h_m):
        mask_full = np.asarray(
            Image.fromarray((mask_bool * 255).astype(np.uint8)).resize(
                image.size, Image.BILINEAR
            )
        ) > 128
    else:
        mask_full = mask_bool
    ys, xs = np.nonzero(mask_full)
    if xs.size < 16:
        return None
    y0, y1 = int(ys.min()), int(ys.max())
    span = max(1, y1 - y0 + 1)
    top_h = max(3, int(round(span * 0.15)))
    rgb = np.asarray(image, dtype=np.float64)
    patch_mask = np.zeros_like(mask_full)
    patch_mask[y0:y0 + top_h] = mask_full[y0:y0 + top_h]
    cols = rgb[patch_mask]
    if cols.shape[0] < 8:
        return None
    luma = cols @ np.array([0.299, 0.587, 0.114])
    thr = float(np.percentile(luma, 15))
    dark = cols[luma <= thr]
    if dark.shape[0] < 3:
        return None
    return np.median(dark, axis=0)


def estimate_mouth_color(image_bytes, mask, elevation_deg):
    """Màu trung vị của vùng miệng/lòng nhìn thấy trong ảnh gốc.

    Ellipse ở đầu bình: tâm hàng `ytop + half_w·sin(elev)`, bán trục
    `0.55·half_w` và `0.55·half_w·sin(elev)`, chỉ lấy pixel nằm trong mask sản
    phẩm. Dùng làm fallback màu lòng khi `_opening_rows` không tìm thấy dải miệng.
    """
    mask_bool = np.asarray(mask) > 0
    if mask_bool.size == 0:
        return None
    ys, xs = np.nonzero(mask_bool)
    if xs.size == 0:
        return None
    h, w = mask_bool.shape
    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    if image.size != (w, h):
        image = image.resize((w, h), Image.LANCZOS)
    rgb = np.asarray(image, dtype=np.float64)
    ytop = int(ys.min())
    half_w = (xs.max() - xs.min() + 1) / 2.0
    axis_x = (xs.max() + xs.min()) / 2.0
    if half_w <= 1:
        return None
    elev = math.radians(max(0.0, float(elevation_deg or 0.0)))
    rim_rise = half_w * math.sin(elev)
    cy_p = ytop + max(1.0, rim_rise)
    rx = max(1.5, 0.55 * half_w)
    ry = max(1.5, 0.55 * rim_rise)
    yy, xx = np.mgrid[0:h, 0:w]
    inside = (((xx - axis_x) / rx) ** 2 + ((yy - cy_p) / ry) ** 2) <= 1.0
    sel = inside & mask_bool
    if int(sel.sum()) < 12:
        return None
    return np.median(rgb[sel], axis=0)


def build_handle_swatch(raw, mask, meta, H=96, W=16):
    """R50: swatch men THẬT của quai từ vùng quai trong ảnh (R48 lấy nhầm men
    thân dải trái → quai vàng kim của mug-004/005/006 thành trắngnhựa).

    Vùng quai = mask nằm NGOÀI bán kính thân (phía quai) — chỉ gồm pixel ống
    quai, không có nền/hốc. Mỗi hàng swatch ứng với một độ cao t của đường
    tâm quai; trải các pixel quai của hàng đó theo bề dày ống (W cột). Nhờ vậy
    giữ cả màu kim loại vàng lẫn speckle men trắng của từng mẫu."""
    lm = meta or {}
    hd = lm.get("handle") or {}
    path = hd.get("path") or []
    axis = lm.get("axisX")
    trim = lm.get("trim") or {}
    if not path or axis is None or not trim:
        return None
    m = np.asarray(mask) > 0
    mh, mw = m.shape
    if mh < 8 or mw < 8:
        return None
    photo = np.asarray(
        Image.open(io.BytesIO(raw)).convert("RGB").resize((mw, mh), Image.LANCZOS),
        dtype=np.float32,
    )
    outward = 1 if float(hd.get("outward", 1) or 0) >= 0 else -1
    max_r = float(trim.get("maxRowRadius") or 0.0)
    row_start = float(trim.get("startRow") or 0.0)
    span = float(trim.get("spanRows") or 1.0)
    if max_r <= 0.0:
        return None
    body_edge = axis + outward * (max_r + 0.5)
    yy, xx = np.mgrid[0:mh, 0:mw]
    region = m & ((xx > body_edge) if outward > 0 else (xx < body_edge))
    if int(region.sum()) < 12:
        return None
    fallback = np.median(photo[region], axis=0)
    rows_with = {}
    for y in range(mh):
        xs = np.nonzero(region[y])[0]
        if xs.size:
            rows_with[y] = (int(xs.min()), int(xs.max()))
    if not rows_with:
        return None
    tmin = min(float(p.get("t", 0.0)) for p in path)
    tmax = max(float(p.get("t", 0.0)) for p in path)
    sw = np.empty((H, W, 3), dtype=np.float32)
    for i in range(H):
        th = 1.0 - i / float(max(1, H - 1))
        t = min(tmax, max(tmin, th))
        y = int(round(row_start - t * span))
        cand = None
        for d in (0, 1, -1, 2, -2, 3, -3, 4, -4, 6, -6):
            if (y + d) in rows_with:
                cand = y + d
                break
        if cand is None:
            sw[i, :, :] = fallback
            continue
        x0, x1 = rows_with[cand]
        xs_line = np.linspace(x0, x1, W)
        for j, xf in enumerate(xs_line):
            xi = int(round(xf))
            if 0 <= xi < mw and m[cand, xi]:
                sw[i, j, :] = photo[cand, xi, :]
            else:
                lo = min(mw - 1, max(0, xi))
                hi = lo
                while lo >= 0 and not m[cand, lo]:
                    lo -= 1
                while hi < mw and not m[cand, hi]:
                    hi += 1
                if lo < 0 and hi >= mw:
                    sw[i, j, :] = fallback
                elif lo < 0:
                    sw[i, j, :] = photo[cand, hi, :]
                elif hi >= mw:
                    sw[i, j, :] = photo[cand, lo, :]
                else:
                    sw[i, j, :] = (photo[cand, lo, :] + photo[cand, hi, :]) * 0.5
    # làm trơn nhẹ dọc trục để không kẻ sọc theo hàng mask
    for c in range(3):
        col = sw[:, :, c]
        col = np.apply_along_axis(
            lambda v: np.convolve(np.pad(v, 1, mode="edge"), [0.25, 0.5, 0.25], mode="valid"),
            0, col,
        )
        sw[:, :, c] = col
    return np.clip(sw, 0.0, 255.0).astype(np.uint8)


def build_lathe_texture(front, base_color, size=None, front_frac=0.78, fade=0.0,
                        photo_mouth_color=None, inner_color_override=None,
                        handle_swatch=None):
    if size is None:
        size = front.width
    size = max(16, int(size))
    front_frac = float(min(0.94, max(0.55, front_frac)))
    photo_w = max(8, int(round(size * front_frac)))
    base = np.clip(np.asarray(base_color, dtype=np.float64).reshape(1, 1, 3), 0.0, 255.0)
    photo = np.asarray(
        front.convert("RGB").resize((photo_w, size), Image.LANCZOS), dtype=np.float64
    )
    if fade > 0.0:
        cols = np.arange(photo_w, dtype=np.float64) / max(1, photo_w - 1)
        edge = np.minimum(cols, 1.0 - cols) / max(1e-6, fade)
        weight = np.clip(edge, 0.0, 1.0)
        weight = weight * weight * (3.0 - 2.0 * weight)
        photo = photo * weight[None, :, None] + base * (1.0 - weight)[None, :, None]
    # R8: `fade` mặc định 0. Dải ảnh được dùng trọn vẹn vì `u` bây giờ là hàm
    # liên tục của góc và chạm đúng u=front_frac ở hai mép silhouette — cả dải đều
    # là bề mặt nhìn thấy. Bản cũ fade 14% mỗi bên, tức là 28% dải ảnh bị thay
    # bằng màu men phẳng; quai cốc (vật KHÔNG tròn xoay, u trải theo x) rơi đúng
    # vào vùng bị fade đó và hiện thành một phiến xám. Giữ tham số để còn dùng
    # khi thật sự cần, nhưng mặc định phải là 0.
    out = np.empty((size, size, 3), dtype=np.uint8)
    out[:, :photo_w, :] = np.clip(photo, 0, 255).astype(np.uint8)
    # R48: vùng CỰC ĐỈNH (điểm cực của vòm/đáy, hàng ảnh đầu) bị UV lathe dồn
    # về một điểm nên hoa văn xoắn tít như "cuộn quế" khi render (vase-001).
    # Pha mềm ~3% hàng trên cùng về màu trung bình vùng đỉnh (vẫn giữ màu men
    # thật của vành) để đỉnh mượt như ảnh, không đổi dải 10% mà cổng R42 canh.
    pole_n = max(2, int(round(size * 0.03)))
    if pole_n < size // 4 and photo_w > 2:
        _tgt = out[: min(size, pole_n * 3 + 4), :photo_w, :].reshape(-1, 3).astype(
            np.float64).mean(axis=0)
        for _r in range(pole_n):
            _w = 0.78 * (1.0 - _r / float(pole_n)) ** 1.5
            out[_r, :photo_w, :] = np.clip(
                out[_r, :photo_w, :].astype(np.float64) * (1.0 - _w) + _tgt * _w,
                0, 255,
            ).astype(np.uint8)
    rows = _opening_rows(out, base.reshape(3), photo_w)
    mouth_band = None
    inner_color = base.reshape(3).copy()
    has_mouth_color = False
    if rows is not None:
        # R4: miệng cốc/bình PHẢI giữ màu thật của chính vùng đó trong ảnh.
        # Trước đây ghi đè bằng màu thân (base) nên miệng trắng thành nắp đen.
        band = np.asarray(front.convert("RGB").resize((photo_w, size), Image.LANCZOS),
                          dtype=np.float64)[rows[0]:rows[1] + 1, :photo_w, :]
        if band.size:
            # R42: chỉ DÙNG dải miệng để (a) lấy màu lòng và (b) đánh dấu vùng
            # lòng. KHÔNG ghi đè texture ngoài bằng màu trung vị phẳng — làm vậy
            # mất hoa văn/chạm khắc ở dải đỉnh (vase-005 mất 15.8% trên cùng,
            # bowl-002 30.8%) và tạo dải xám phẳng ở đỉnh.
            mouth = np.median(band.reshape(-1, 3), axis=0)
            inner_color = mouth
            has_mouth_color = True
        # R11: dải v của CHÍNH vùng miệng (đã phát hiện ở trên) là nguồn duy nhất
        # cho biết lòng cốc/bình màu gì. Trả về theo toạ độ v (0 = đáy texture).
        mouth_band = (1.0 - (rows[1] + 1.0) / size, 1.0 - float(rows[0]) / size)

    if not has_mouth_color and photo_mouth_color is not None:
        # R31: không có dải miệng → ước lượng màu miệng/lòng từ ảnh. Nếu màu men
        # thân vốn đã gần màu miệng ảnh (L1 ≤ 80/255) thì giữ màu men sạch; nếu
        # lệch xa (bình nền tối, hoa văn phủ thân) thì dùng màu ước lượng từ ảnh.
        estimate = np.clip(
            np.asarray(photo_mouth_color, dtype=np.float64).reshape(3), 0.0, 255.0
        )
        base_vec = base.reshape(3)
        if float(np.abs(base_vec - estimate).sum()) <= 80.0:
            inner_color = base_vec.copy()
        else:
            inner_color = estimate

    if inner_color_override is not None:
        # R49: ảnh pile — màu lòng/viền lấy từ nhóm tối của phễu miệng (xem
        # estimate_pile_mouth_color) thay vì dải sáng do _opening_rows bắt nhầm.
        inner_color = np.clip(
            np.asarray(inner_color_override, dtype=np.float64).reshape(3), 0.0, 255.0
        )
        has_mouth_color = True

    # R12: phần texture ngoài dải ảnh (mặt sau mô hình) KHÔNG được là một mảng
    # phẳng màu men. Nếu phẳng, vành/bevel ở mặt sau lấy đúng màu men trong khi
    # mặt trước cùng độ cao lấy màu miệng sáng → nhìn từ trên thấy một cung đen
    # chạy quanh nửa sau miệng (đã gặp ở mug-002). Nhân bản CỘT CUỐI của ảnh ra
    # toàn bộ phần còn lại: cột đó đã fade về màu men ở thân và đã mang màu miệng
    # ở vành, nên mặt sau biến thiên theo độ cao giống hệt mặt trước.
    out[:, photo_w:, :] = out[:, photo_w - 1:photo_w, :]

    # R31: lòng trong dùng MỘT swatch màu phẳng (median dải miệng nếu có, không
    # thì màu ước lượng từ vùng miệng ảnh hoặc giữ màu men base) đặt trong vùng cột sau photo_w + margin — mặt ngoài chỉ
    # dùng u ≤ front_frac = photo_w/size nên không bao giờ chạm swatch này.
    replica_w = size - photo_w
    margin = max(2, min(8, replica_w // 4)) if replica_w >= 4 else 0
    avail_start = min(size - 1, photo_w + margin)
    avail_w = size - avail_start
    # R50: lòng bình KHÔNG còn là một swatch phẳng — từ trên nhìn xuống nó
    # giống cái nắp/nắp lồng che mất miệng. Vùng swatch giờ là dải gradient
    # theo độ sâu: sát vành sáng đúng màu miệng ảnh, càng xuống đáy lòng càng
    # tối dần (vẫn cùng sắc men) để nhìn ra hốc rỗng có chiều sâu.
    swatch_w = max(1, min(16, avail_w))
    swatch_h = max(8, min(160, size // 2))
    sx0 = avail_start + (avail_w - swatch_w) // 2
    sy0 = max(0, min(size - swatch_h, size // 2 - swatch_h // 2))
    base_inner = np.clip(
        np.asarray(inner_color, dtype=np.float64).reshape(3), 0.0, 255.0
    )
    # Hàng trên ảnh = v cao (sát vành, sáng); hàng dưới = đáy lòng (tối).
    # 0.78 là độ tối đáy (22%): đủ tạo cảnh hốc rỗng có chiều sâu mà màu lòng
    # vẫn nằm trong CAP_DELTA 60 của fidelity.py cho cả men trắng sáng.
    depth = np.linspace(0.0, 1.0, swatch_h, dtype=np.float64)[:, None, None]
    factor = 1.0 - 0.22 * (depth ** 0.85)
    grad = np.clip(base_inner.reshape(1, 1, 3) * factor, 0.0, 255.0).astype(np.uint8)
    out[sy0:sy0 + swatch_h, sx0:sx0 + swatch_w, :] = np.broadcast_to(
        grad, (swatch_h, swatch_w, 3)
    )
    inner_uv = {
        "u0": (sx0 + 0.5) / float(size),
        "u1": (sx0 + swatch_w - 0.5) / float(size),
        "v0": 1.0 - (sy0 + swatch_h - 1.0) / float(size),  # đáy lòng (tối)
        "v1": 1.0 - (sy0 + 0.5) / float(size),             # sát vành (sáng)
        "depth_top": 0.92,
        "depth_bottom": 0.08,
    }
    # R50: swatch quai thật (màu kim loại vàng/trắng speckle) đặt trong phần
    # biên phải texture (col > photo_w), bên trái swatch lòng — không đè ảnh thân.
    handle_uv = None
    if handle_swatch is not None:
        hs = np.asarray(handle_swatch)
        if hs.ndim == 3 and hs.shape[0] >= 2 and hs.shape[1] >= 2:
            hw = max(4, min(16, max(4, sx0 - avail_start - 2)))
            hh = max(16, min(160, size // 4))
            hx0 = avail_start + 2
            hy0 = max(0, (size - hh) // 2)
            if hx0 + hw <= sx0 - 1 and hy0 + hh <= size:
                h_img = Image.fromarray(hs.astype(np.uint8), mode="RGB").resize(
                    (hw, hh), Image.LANCZOS
                )
                out[hy0:hy0 + hh, hx0:hx0 + hw, :] = np.asarray(h_img, dtype=np.uint8)
                handle_uv = {
                    "u0": (hx0 + 0.5) / float(size),
                    "u1": (hx0 + hw - 0.5) / float(size),
                    "v0": 1.0 - (hy0 + hh - 1.0) / float(size),
                    "v1": 1.0 - (hy0 + 0.5) / float(size),
                }
    return (Image.fromarray(out, mode="RGB"), photo_w / float(size), mouth_band,
            inner_uv, handle_uv)


def encode_png(texture):
    buf = io.BytesIO()
    texture.save(buf, format="PNG", optimize=False)
    buf.seek(0)
    return buf
