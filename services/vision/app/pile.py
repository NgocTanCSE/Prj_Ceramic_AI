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

"""Chọn MỘT vùng đại diện một vật từ mask ảnh chồng/nhiều vật (pile/group).

Vì sao cần: dáng mẫu của ảnh pile chỉ là dáng THAM CHIẾU, nhưng texture vẫn
phải lấy từ ảnh thật. Dán texture của CẢ chồng lên một vật tạo hoa văn giả
("cánh hoa nổi" của nhiều bát chồng lên nhau) và kéo theo cả vật hàng xóm.
Ở đây ta tách/ước lượng một vùng của MỘT vật để làm `textureMask`, kèm dải
trục/band đo trên chính vùng đó. Nếu pile dính chặt không tách được thành vật
đơn, fallback về một mẩu men nhỏ nằm trong một vật (không bao giờ dùng cả pile).

Thuần hình học, không phụ thuộc tên mẫu:
  * `split_objects` (silhouette) — tốt cho đĩa lá rời (plate-001) và vài pile
    có vật tách rời;
  * đỉnh distance transform + Voronoi trong mask — tách pile dính nhau thành
    các ô quanh tâm từng vật;
  * chấm men nhỏ (glaze patch) — fallback khi không có ô nào đủ đầy đặn.
"""

import math

import cv2
import numpy as np

from . import silhouette


def _stats(region):
    box = silhouette.bbox_of(region)
    w = box["maxX"] - box["minX"] + 1
    h = box["maxY"] - box["minY"] + 1
    area = int(region.sum())
    fill = area / float(max(1, w * h))
    return box, w, h, area, fill


def _dt_peaks(mask):
    """Đỉnh distance transform (tâm từng vật), NMS theo khoảng cách hình học."""
    m = (np.asarray(mask) > 0).astype(np.uint8)
    if int(m.sum()) < 32:
        return []
    dt = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    peak = float(dt.max())
    if peak <= 1e-6:
        return []
    ys, xs = np.nonzero(m)
    bw = int(xs.max() - xs.min() + 1)
    bh = int(ys.max() - ys.min() + 1)
    sep = max(8.0, 0.11 * max(bw, bh))
    k = max(5, int(round(min(bw, bh) * 0.05)) | 1)
    local_max = cv2.dilate(dt, np.ones((k, k), np.float32))
    blobs = ((dt >= local_max - 1e-6) & (dt > 0.18 * peak)).astype(np.uint8)
    count, labels = cv2.connectedComponents(blobs, connectivity=8)
    raw = []
    for i in range(1, count):
        by, bx = np.nonzero(labels == i)
        if bx.size == 0:
            continue
        j = int(np.argmax(dt[by, bx]))
        raw.append((float(bx[j]), float(by[j]), float(dt[by[j], bx[j]])))
    raw.sort(key=lambda p: -p[2])
    peaks = []
    for p in raw:
        if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 >= sep * sep for q in peaks):
            peaks.append(p)
    return peaks


def _voronoi_regions(mask, peaks):
    m = np.asarray(mask) > 0
    ys, xs = np.nonzero(m)
    if ys.size == 0 or not peaks:
        return []
    d2 = np.stack(
        [(xs - p[0]) ** 2 + (ys - p[1]) ** 2 for p in peaks], axis=1
    )
    owner = np.argmin(d2, axis=1)
    out = []
    for j in range(len(peaks)):
        sel = owner == j
        if not bool(sel.any()):
            continue
        reg = np.zeros(m.shape, dtype=np.uint8)
        reg[ys[sel], xs[sel]] = 1
        out.append(reg)
    return out


def _aspect_fit(hint, w, h):
    """Độ hợp lý của tỉ lệ bbox (h/w) với loại vật — chỉ là ưu tiên xếp hạng."""
    hw = h / float(max(1, w))
    if hint == "vase":
        target, sigma = 1.9, 0.75
    elif hint == "bowl":
        target, sigma = 1.0, 0.55
    elif hint == "plate":
        target, sigma = 1.35, 0.55
    else:
        target, sigma = 1.0, 0.80
    return math.exp(-0.5 * ((hw - target) / max(1e-6, sigma)) ** 2)


def _fallback_patch(mask, hint=None):
    """Mẩu men nhỏ nằm trong MỘT vật: không bao giờ là cả pile."""
    m = np.asarray(mask) > 0
    ys, xs = np.nonzero(m)
    total = int(xs.size)
    if total == 0:
        return None
    cx, cy = float(xs.mean()), float(ys.mean())
    peaks = _dt_peaks(m)
    if not peaks:
        peaks = [(cx, cy, max(4.0, math.sqrt(total / math.pi) * 0.25))]
    max_r = max(p[2] for p in peaks)
    # Ưu tiên đỉnh ở rìa (xa trọng tâm): vật ngoài cùng thường ít bị vật khác
    # đè lên hơn đỉnh giữa pile (đỉnh giữa có thể là đường tròn nội tiếp của
    # cả chùm vật dính nhau).
    cand = [p for p in peaks if p[2] >= 0.35 * max_r] or peaks
    px, py, pr = max(
        cand, key=lambda p: ((p[0] - cx) ** 2 + (p[1] - cy) ** 2, p[2])
    )
    bw = int(xs.max() - xs.min() + 1)
    bh = int(ys.max() - ys.min() + 1)
    radius = max(5.0, min(0.55 * pr, 0.16 * min(bw, bh)))
    yy, xx = np.mgrid[0:m.shape[0], 0:m.shape[1]]
    patch = np.zeros(m.shape, dtype=np.uint8)
    for _ in range(8):
        disc = ((xx - px) ** 2 + (yy - py) ** 2) <= radius * radius
        patch = (m & disc).astype(np.uint8)
        if int(patch.sum()) >= min(24, max(8, total // 10)):
            break
        radius *= 1.35
    box, w, h, area, fill = _stats(patch)
    return {
        "mask": patch,
        "source": "glaze-patch",
        "fallback": True,
        "box": box,
        "width": w,
        "height": h,
        "area": area,
        "fill": round(fill, 4),
        "share": round(area / float(total), 4),
        "center": [round(px, 2), round(py, 2)],
    }


def _pick(candidates, hint, total):
    best = None
    for reg, src in candidates:
        area = int(reg.sum())
        share = area / float(max(1, total))
        if share < 0.04 or share > 0.50:
            continue
        box, w, h, area, fill = _stats(reg)
        if fill < 0.60:
            continue
        # R43: ưu tiên mạnh tỉ lệ đặc trưng của loại để chọn đúng MỘT vật
        # (tránh vùng gộp 2 vật cao gần bằng rộng bị chọn khi mask lệch 1-2px
        # giữa các bản rembg/onnx). Trước đây trọng số 0.35+0.65·fit khiến
        # vase-005 lúc chọn ô 39x84 (một cốc), lúc chọn ô 56x75 (hai cốc).
        score = fill * math.sqrt(share) * (0.10 + 0.90 * _aspect_fit(hint, w, h))
        if hint == "plate" and src == "split":
            score *= 1.05
        if best is None or score > best["score"]:
            best = {
                "mask": reg,
                "source": src,
                "fallback": False,
                "box": box,
                "width": w,
                "height": h,
                "area": area,
                "fill": round(fill, 4),
                "share": round(share, 4),
                "score": round(score, 4),
            }
    return best


def select_region(mask, hint=None):
    """Trả vùng MỘT vật đại diện cho texture (hoặc fallback mẩu men nhỏ).

    Kết quả: dict có `mask` (uint8 cùng kích thước mask gốc), `source`,
    `box`/`width`/`height`/`area`/`fill`/`share`, `fallback`.
    """
    m = np.asarray(mask) > 0
    total = int(m.sum())
    if total < 32:
        return None
    m_u8 = m.astype(np.uint8)
    split_regs = silhouette.split_objects(m_u8)
    split_cands = [(r, "split") for r in split_regs] if len(split_regs) >= 2 else []
    peaks = _dt_peaks(m_u8)
    vor_cands = (
        [(r, "voronoi") for r in _voronoi_regions(m_u8, peaks)]
        if len(peaks) >= 2 else []
    )

    # Đĩa lá rời: `split_objects` đã cắt sạch từng chiếc — ưu tiên tuyệt đối để
    # outline/footprint đo trên đúng một lá, không lẫn lá hàng xóm.
    if hint == "plate" and split_cands:
        best = _pick(split_cands, hint, total)
        if best is not None:
            return best

    best = _pick(split_cands + vor_cands, hint, total)
    if best is not None:
        return best
    return _fallback_patch(m_u8, hint)


def texture_region_meta(region, hint):
    """Trục + dải hàng (trim) của vùng texture để `main` cắt đúng 1 vật."""
    if region is None:
        return {}
    box = silhouette.bbox_of(region)
    prof = None
    if hint in ("vase", "bowl", "mug"):
        try:
            prof = silhouette.measure_profile(region, box, hint)
        except Exception:
            prof = None
    if prof:
        return {
            "axisX": float(prof["axis"]),
            "trim": {
                "startRow": int(prof["rowStart"]),
                "endRow": int(prof["rowEnd"]),
                "spanRows": int(prof["spanRows"]),
                "maxRowRadius": float(prof["maxR"]),
                "footRadiusPx": float(prof["footR"]),
                "rimRatio": float(prof["rimRatio"]),
            },
        }
    ys, xs = np.nonzero(region)
    if xs.size == 0:
        return {}
    top, bottom = int(ys.min()), int(ys.max())
    centers = []
    max_half = 0.0
    for y in range(top, bottom + 1):
        row = np.nonzero(region[y])[0]
        if row.size == 0:
            continue
        centers.append((int(row.min()) + int(row.max())) / 2.0)
        max_half = max(max_half, (int(row.max()) - int(row.min()) + 1) / 2.0)
    axis = float(np.median(centers)) if centers else float(xs.mean())
    return {
        "axisX": axis,
        "trim": {
            "startRow": bottom,
            "endRow": top,
            "spanRows": bottom - top + 1,
            "maxRowRadius": float(max(1.0, max_half)),
            "footRadiusPx": float(max(1.0, max_half * 0.6)),
            "rimRatio": 1.0,
        },
    }


def describe_selection(sel, mask_area):
    """Bản ghi ngắn gọn, JSON-safe để đưa vào metrics/kiểm tra."""
    if sel is None:
        return None
    box = sel.get("box") or {}
    return {
        "source": sel.get("source"),
        "fallback": bool(sel.get("fallback")),
        "areaPx": int(sel.get("area", 0)),
        "maskPx": int(mask_area),
        "shareOfMask": round(sel.get("area", 0) / float(max(1, mask_area)), 4),
        "fill": sel.get("fill"),
        "bbox": [int(box.get("minX", 0)), int(box.get("minY", 0)),
                 int(box.get("maxX", 0)), int(box.get("maxY", 0))],
        "sizePx": [int(sel.get("width", 0)), int(sel.get("height", 0))],
    }


def single_cup_aspect(mask):
    """R50: tỉ lệ H/W biểu kiến của MỘT cốc ở rìa pile (trái + phải).

    Vùng Voronoi quanh một đỉnh DT có thể gộp cả miệng cốc hàng sau phía trên
    (vase-005: 39×84 → 2.15) trong khi cốc thật cao/rộng ≈1.78. Cốc ngoài cùng
    bên trái/phải ít bị che nhất: cắt 25% bề rộng mask ở mỗi rìa rồi lấy bbox
    của phần đó; trả trung bình hai rìa (không phụ thuộc tên mẫu).
    """
    m = np.asarray(mask) > 0
    ys, xs = np.nonzero(m)
    if xs.size < 64:
        return None
    x0, x1 = int(xs.min()), int(xs.max())
    bw = x1 - x0 + 1
    cut = max(4, int(round(0.25 * bw)))
    vals = []
    for sub in (m[:, :x0 + cut + 1], m[:, x1 - cut:]):
        sy, sx = np.nonzero(sub)
        if sx.size < 32:
            continue
        w = sx.max() - sx.min() + 1
        h = sy.max() - sy.min() + 1
        if w > 0 and h > 0:
            vals.append(float(h) / float(w))
    if not vals:
        return None
    return float(sum(vals) / len(vals))
