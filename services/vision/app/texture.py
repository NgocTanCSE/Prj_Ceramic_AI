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


def build_texture(image_bytes, mask, size=C.GLB_TEXTURE_SIZE, detail_threshold=0.10,
                  fade=0.0, plan=None, body_center=None, body_half=None,
                  symmetric_body=False):
    img = _to_rgba(image_bytes)
    native = np.asarray(mask) > 0
    trimmed_mask = _erode(native, rounds=1)
    if int(trimmed_mask.sum()) >= max(24, int(native.sum() * 0.60)):
        mask = trimmed_mask.astype(np.asarray(mask).dtype)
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
                # R49: cốc có quai — mask thân phải ĐỐI XỨNG quanh trục. Hàng
                # nào có quai nhô ra (bề rộng một phía lớn hơn hẳn phía kia)
                # thì cắt về bán kính phía thân sạch. Trước R48 texture thân
                # lấy cả gốc/bóng quai ở mép phải rồi row-normalize kéo rộng →
                # vết quai "khoét" lên mặt thân ngay cạnh quai (nhìn như thủng).
                axis_col = cx_img - bx0
                hh, ww = full_mask.shape
                for yy in range(hh):
                    row = full_mask[yy]
                    xs_r = np.flatnonzero(row)
                    if xs_r.size == 0:
                        continue
                    l_r, r_r = int(xs_r[0]), int(xs_r[-1])
                    lr = max(0.0, axis_col - l_r)
                    rr_ = max(0.0, r_r - axis_col)
                    mx = max(lr, rr_)
                    if mx > 1e-6 and (mx - min(lr, rr_)) / mx > 0.03:
                        br = min(lr, rr_)
                        lo_r = max(0, int(math.floor(axis_col - br)))
                        hi_r = min(ww - 1, int(math.ceil(axis_col + br)))
                        newrow = np.zeros_like(row)
                        if hi_r >= lo_r:
                            newrow[lo_r:hi_r + 1] = row[lo_r:hi_r + 1]
                        full_mask[yy] = newrow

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


def build_lathe_texture(front, base_color, size=None, front_frac=0.78, fade=0.0,
                        photo_mouth_color=None, inner_color_override=None):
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
    swatch_w = max(1, min(16, avail_w))
    swatch_h = max(1, min(16, size))
    sx0 = avail_start + (avail_w - swatch_w) // 2
    sy0 = max(0, min(size - swatch_h, size // 2 - swatch_h // 2))
    out[sy0:sy0 + swatch_h, sx0:sx0 + swatch_w, :] = (
        np.clip(inner_color, 0, 255).astype(np.uint8).reshape(1, 1, 3)
    )
    inner_u = (sx0 + swatch_w / 2.0) / float(size)
    inner_uv = (inner_u, 0.5)
    return (Image.fromarray(out, mode="RGB"), photo_w / float(size), mouth_band, inner_uv)


def encode_png(texture):
    buf = io.BytesIO()
    texture.save(buf, format="PNG", optimize=False)
    buf.seek(0)
    return buf
