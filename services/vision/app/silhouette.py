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

import math

import cv2
import numpy as np

from . import constants as C
from .archetype import (
    PROFILE_SPEC,
    build_closed_profile_from_outer,
    eval_pchip,
    pchip_slopes,
)


class _LathePoints(list):
    """Danh sách điểm lathe kèm metadata quai (thuộc tính không lọt vào JSON)."""

    handle_info = None


def bbox_of(mask):
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return {"minX": 0, "maxX": 0, "minY": 0, "maxY": 0, "count": 0}
    return {
        "minX": int(xs.min()),
        "maxX": int(xs.max()),
        "minY": int(ys.min()),
        "maxY": int(ys.max()),
        "count": int(len(xs)),
    }


def _label_components(mask):
    h, w = mask.shape
    labels = np.zeros((h, w), dtype=np.int32)
    current = 0
    for sy in range(h):
        for sx in range(w):
            if not mask[sy, sx] or labels[sy, sx]:
                continue
            current += 1
            stack = [(sy, sx)]
            labels[sy, sx] = current
            while stack:
                y, x = stack.pop()
                if x > 0 and mask[y, x - 1] and not labels[y, x - 1]:
                    labels[y, x - 1] = current
                    stack.append((y, x - 1))
                if x + 1 < w and mask[y, x + 1] and not labels[y, x + 1]:
                    labels[y, x + 1] = current
                    stack.append((y, x + 1))
                if y > 0 and mask[y - 1, x] and not labels[y - 1, x]:
                    labels[y - 1, x] = current
                    stack.append((y - 1, x))
                if y + 1 < h and mask[y + 1, x] and not labels[y + 1, x]:
                    labels[y + 1, x] = current
                    stack.append((y + 1, x))
    return labels, current


def isolate_largest_component(mask, min_share=0.02):
    labels, count = _label_components(mask)
    if count <= 1:
        return mask
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    best = int(np.argmax(sizes))
    total = int(sizes.sum())
    if total == 0:
        return mask
    if sizes[best] / total < 0.34 and count > 4:
        return mask
    if sizes[best] < total * min_share:
        return mask
    return (labels == best).astype(np.uint8)


def _distance_peaks(mask, min_frac=0.30, window_frac=0.05):
    """Đỉnh distance transform = tâm của từng vật. Trả list (x, y, bán kính)."""
    m = (np.asarray(mask) > 0).astype(np.uint8)
    if int(m.sum()) < 32:
        return []
    dt = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    peak = float(dt.max())
    if peak <= 1e-6:
        return []
    k = max(5, int(min(m.shape) * window_frac) | 1)
    local_max = cv2.dilate(dt, np.ones((k, k), np.float32))
    blobs = ((dt >= local_max - 1e-6) & (dt > min_frac * peak)).astype(np.uint8)
    count, labels, stats, centres = cv2.connectedComponentsWithStats(blobs, connectivity=8)
    peaks = []
    for i in range(1, count):
        if int(stats[i, cv2.CC_STAT_AREA]) < 3:
            continue
        ys, xs = np.nonzero(labels == i)
        peaks.append((float(centres[i][0]), float(centres[i][1]), float(dt[ys, xs].max())))
    peaks.sort(key=lambda p: -p[2])
    return peaks


def count_objects(mask):
    """Số vật riêng biệt nhìn thấy trong mask (>= 2 nghĩa là ảnh chụp cả bộ).

    Dùng lại chính `split_objects` (đã có test canh) thay vì đếm đỉnh distance
    transform riêng — hai bộ đếm khác nhau từng cho kết quả lệch nhau.
    """
    m = (np.asarray(mask) > 0).astype(np.uint8)
    if int(m.sum()) < 32:
        return 0
    return max(1, len(split_objects(m)))


def split_objects(mask):
    m = (np.asarray(mask) > 0).astype(np.uint8)
    total = int(m.sum())
    if total < 32:
        return []
    h, w = m.shape
    max_r = max(2, int(round(min(h, w) * 0.12)))
    best_markers = None
    best_count = 1
    best_seed = -1
    for r in range(2, max_r + 1, 2):
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
        eroded = cv2.erode(m, kernel)
        size = int(eroded.sum())
        if size < 16:
            break
        count, labels = cv2.connectedComponents(eroded, connectivity=8)
        if count <= 2:
            continue
        sizes = np.bincount(labels.ravel())
        sizes[0] = 0
        keep = [int(i) for i in np.nonzero(sizes >= 0.08 * size)[0] if i > 0]
        if len(keep) < 2 or len(keep) > 6:
            continue
        if len(keep) > best_count or (len(keep) == best_count and size > best_seed):
            best_markers = np.zeros((h, w), dtype=np.int32)
            for k, lab in enumerate(keep, start=1):
                best_markers[labels == lab] = k
            best_count = len(keep)
            best_seed = size
    if best_markers is None:
        return []
    markers = best_markers
    # R1: nền phải mang nhãn riêng, KHÔNG được trùng nhãn seed (trước đây = 1).
    background = best_count + 1
    markers[m == 0] = background
    cv2.watershed(cv2.cvtColor(m * 255, cv2.COLOR_GRAY2BGR), markers)
    regions = []
    # R1: seed #1 cũng là một vật — vòng lặp phải bắt đầu từ 1.
    for k in range(1, best_count + 1):
        region = ((markers == k) & (m > 0)).astype(np.uint8)
        if int(region.sum()) >= 0.05 * total:
            regions.append(region)
    regions.sort(key=lambda a: -int(a.sum()))
    return regions


def split_largest_object(mask):
    regions = split_objects(mask)
    return regions[0] if regions else None


def _median(values):
    arr = np.asarray(values, dtype=np.float64)
    if arr.size == 0:
        return 0.0
    return float(np.sort(arr)[arr.size >> 1])


def _median_filter(values, radius=2):
    arr = np.asarray(values, dtype=np.float64)
    out = np.empty_like(arr)
    for i in range(arr.size):
        lo = max(0, i - radius)
        hi = min(arr.size, i + radius + 1)
        out[i] = _median(arr[lo:hi])
    return out


def _row_core_span(mask, y, gap_px=0):
    row = mask[y]
    groups = []
    start = -1
    w = mask.shape[1]
    for x in range(w):
        on = bool(row[x])
        if on and start < 0:
            start = x
        if (not on or x == w - 1) and start >= 0:
            end = x if on else x - 1
            if groups and start - groups[-1][1] - 1 <= gap_px:
                groups[-1][1] = max(groups[-1][1], end)
            else:
                groups.append([start, end])
            start = -1
    if not groups:
        return None
    best = groups[0]
    for g in groups:
        if g[1] - g[0] > best[1] - best[0]:
            best = g
    return best


def _row_extent(mask, y):
    row = mask[y]
    idx = np.nonzero(row)[0]
    if idx.size == 0:
        return None
    return int(idx.min()), int(idx.max())


def measure_open_gap_share(mask, bbox):
    min_x, max_x = bbox["minX"], bbox["maxX"]
    min_y, max_y = bbox["minY"], bbox["maxY"]
    bw = max_x - min_x + 1
    bh = max_y - min_y + 1
    if bw <= 8 or bh <= 8:
        return 0.0
    min_run = max(4, int(round(bw * C.MULTI_VESSEL_MIN_RUN_FRAC)))
    open_rows = 0
    for y in range(min_y, max_y + 1):
        row = mask[y]
        runs = []
        start = -1
        for x in range(min_x, max_x + 2):
            on = x <= max_x and bool(row[x])
            if on and start < 0:
                start = x
            if not on and start >= 0:
                runs.append((start, x - 1, x - start))
                start = -1
        big = [r for r in runs if r[2] >= min_run]
        if len(big) < 2:
            continue
        opened = False
        for k in range(1, len(big)):
            gap_a = big[k - 1][1] + 2
            gap_z = big[k][0] - 2
            if gap_z < gap_a:
                continue
            total = 0
            empty = 0
            for yy in range(y, max_y + 1):
                total += 1
                if not mask[yy, gap_a:gap_z + 1].any():
                    empty += 1
            if total and empty / total >= C.MULTI_VESSEL_CLOSE_FRAC:
                opened = True
                break
        if opened:
            open_rows += 1
    return open_rows / bh


def analyze_geometry(mask, bbox=None):
    if mask is None or mask.size == 0:
        return {
            "usable": False,
            "reason": "degenerate",
            "status": "rejected",
            "metrics": {"aspect": 0.0, "ellipseIoU": 0.0, "widestAt": 0.0, "topRatio": 0.0,
                        "openGapShare": 0.0},
        }
    box = bbox or bbox_of(mask)
    min_x, max_x = box["minX"], box["maxX"]
    min_y, max_y = box["minY"], box["maxY"]
    bw = max_x - min_x + 1
    bh = max_y - min_y + 1
    metrics = {"aspect": 0.0, "ellipseIoU": 0.0, "widestAt": 0.0, "topRatio": 0.0, "openGapShare": 0.0}
    if bw <= 2 or bh <= 2 or box["count"] <= 20:
        return {"usable": False, "reason": "degenerate", "status": "rejected", "metrics": metrics}

    cx = (min_x + max_x) / 2.0
    cy = (min_y + max_y) / 2.0
    rx = max(1.0, bw / 2.0)
    ry = max(1.0, bh / 2.0)

    sub = mask[min_y:max_y + 1, min_x:max_x + 1].astype(bool)
    yy, xx = np.mgrid[min_y:max_y + 1, min_x:max_x + 1]
    nx = (xx - cx) / rx
    ny = (yy - cy) / ry
    ellipse = (nx * nx + ny * ny) <= 1.0
    inter = int(np.count_nonzero(sub & ellipse))
    union = int(np.count_nonzero(sub | ellipse))
    ellipse_iou = inter / union if union else 0.0

    samples = 40
    radii = []
    for i in range(samples + 1):
        y = int(round(max_y - (i / samples) * (max_y - min_y)))
        extent = _row_extent(mask, y)
        if extent is None:
            radii.append(0.0)
        else:
            left, right = extent
            radii.append(max(cx - left, right - cx))
    max_r = max(max(radii), 1e-6)
    norm = [r / max_r for r in radii]
    widest_index = int(np.argmax(norm))
    widest_at = widest_index / samples
    tail_start = int(math.floor(samples * 0.9))
    tail = norm[tail_start:]
    top_ratio = sum(tail) / max(1, len(tail))

    metrics.update({
        "aspect": bh / max(1e-9, bw),
        "ellipseIoU": ellipse_iou,
        "widestAt": widest_at,
        "topRatio": top_ratio,
    })

    if widest_at < C.PILE_WIDEST_AT and top_ratio < C.PILE_TOP_RATIO:
        return {"usable": False, "reason": "pile", "status": "rejected", "metrics": metrics}

    open_share = measure_open_gap_share(mask, box)
    metrics["openGapShare"] = open_share
    if open_share >= C.MULTI_VESSEL_THRESHOLD:
        return {"usable": False, "reason": "group", "status": "rejected", "metrics": metrics}

    if ellipse_iou >= C.ELLIPSE_TOP_DOWN_IOU:
        return {"usable": True, "reason": "top-down", "status": "partial", "metrics": metrics}

    return {"usable": True, "reason": "ok", "status": "ok", "metrics": metrics}


def detect_handle_hole(mask, reference_long_edge=192):
    h, w = mask.shape
    empty = {"hasHandle": False, "holePixels": 0, "box": None}
    reference = max(1, int(reference_long_edge or 192))
    scale = (max(w, h) / reference) ** 2
    min_pixels = max(20, C.HANDLE_HOLE_MIN_PX * scale)

    bg = np.zeros((h, w), dtype=bool)
    stack = []

    def push(y, x):
        if 0 <= y < h and 0 <= x < w and not mask[y, x] and not bg[y, x]:
            bg[y, x] = True
            stack.append((y, x))

    for x in range(w):
        push(0, x)
        push(h - 1, x)
    for y in range(h):
        push(y, 0)
        push(y, w - 1)
    while stack:
        y, x = stack.pop()
        push(y - 1, x)
        push(y + 1, x)
        push(y, x - 1)
        push(y, x + 1)

    holes = (~bg) & (~mask.astype(bool))
    labels, count = _label_components(holes.astype(np.uint8)) if holes.any() else (None, 0)
    if not count:
        return empty
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    best = int(np.argmax(sizes))
    if sizes[best] == 0:
        return empty
    ys, xs = np.nonzero(labels == best)
    box = {"minX": int(xs.min()), "maxX": int(xs.max()), "minY": int(ys.min()), "maxY": int(ys.max())}
    return {
        "hasHandle": bool(sizes[best] >= min_pixels),
        "holePixels": int(sizes[best]),
        "box": box,
    }


def detect_lid_knob(mask, bbox=None):
    """Nhận diện nắp + núm ở đỉnh silhouette (đặc trưng hình học, không theo tên).

    Nắp+núm có dấu hiệu rõ: vài hàng trên cùng rất hẹp (núm) giữ bề rộng gần như
    không đổi, rồi phình nhanh ra mặt nắp/thân rộng hơn nhiều. Miệng mở thường
    nở ngay từ hàng đầu (cung ellipse) nên tiền tố hẹp chỉ 0–1 hàng.
    """
    box = bbox or bbox_of(mask)
    min_y, max_y = box["minY"], box["maxY"]
    min_x, max_x = box["minX"], box["maxX"]
    bh = max_y - min_y + 1
    bw = max_x - min_x + 1
    if bh < 16 or bw < 8:
        return {"hasLid": False, "knobRows": 0, "prefixFraction": 0.0}
    widths = []
    for y in range(min_y, max_y + 1):
        ext = _row_extent(mask, y)
        widths.append(0 if ext is None else ext[1] - ext[0] + 1)
    wmax = max(widths)
    if wmax <= 4:
        return {"hasLid": False, "knobRows": 0, "prefixFraction": 0.0}
    narrow_limit = 0.30 * wmax
    prefix = 0
    for w in widths:
        if w <= narrow_limit:
            prefix += 1
        else:
            break
    min_prefix = max(3, int(round(0.03 * bh)))
    max_prefix = int(round(0.28 * bh))
    has_lid = False
    if min_prefix <= prefix <= max_prefix:
        # Sau núm phải phình ra thành mặt nắp/thân rõ rệt (>= 55% bề rộng max)
        # trong một cửa sổ ngắn ngay dưới núm.
        end = min(len(widths), prefix + max(4, int(round(0.14 * bh))))
        reach = max(widths[prefix:end]) if end > prefix else 0
        if reach >= 0.55 * wmax and widths[prefix - 1] <= 0.36 * wmax:
            has_lid = True
    return {
        "hasLid": bool(has_lid),
        "knobRows": int(prefix),
        "prefixFraction": prefix / float(bh),
    }


def _row_symmetry_axis(rows, fallback):
    """Trục thân cho mug: trung vị tâm các hàng sát đỉnh (8%) + sát đáy (7%).

    Quai nằm giữa thân nên hai dải này là thân thuần (hoặc núm/nắp đối xứng);
    dùng coreMid toàn bộ dễ bị kéo lệch bởi các hàng quai dính vào thân.
    """
    valid = [(r["y"], (r["L"] + r["R"]) / 2.0) for r in rows if r]
    if len(valid) < 6:
        return fallback
    ys = [v[0] for v in valid]
    top = min(ys)
    bot = max(ys)
    h = bot - top + 1
    n_top = max(2, int(round(0.08 * h)))
    n_bot = max(2, int(round(0.07 * h)))
    centers = [c for y, c in valid if y < top + n_top or y > bot - n_bot]
    if len(centers) < 4:
        return fallback
    return _median(centers)


def _scan_runs(row):
    xs = np.nonzero(row)[0]
    if xs.size == 0:
        return []
    cuts = np.nonzero(np.diff(xs) > 1)[0]
    starts = np.r_[xs[0], xs[cuts + 1]]
    ends = np.r_[xs[cuts], xs[-1]]
    return [(int(a), int(b)) for a, b in zip(starts, ends)]


def _smooth_1d(values, sigma=1.2):
    arr = np.asarray(values, dtype=np.float64)
    n = arr.size
    if n < 3 or sigma <= 0.05:
        return arr.copy()
    radius = max(1, int(math.ceil(sigma * 2.5)))
    k = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    k /= k.sum()
    padded = np.pad(arr, radius, mode="edge")
    return np.convolve(padded, k, mode="valid")


def measure_handle_centerline(mask, profile, hole, axis_px, outward, row_to_t):
    """Đo đường tâm + bán kính ống quai từ silhouette thật (mask).

    R40: chỉ tin các hàng ỐNG TÁCH RỜI khỏi thân ở giữa lỗ quai (bỏ vài hàng
    sát biên lỗ nơi run gộp thành blob hoặc dính tag/nền), lọc outlier theo
    trung vị, làm trơn mạnh đường tâm và dùng MỘT bán kính ống trơn (p75 DT
    phần tách rời). Hai đầu nối vào mặt thân bằng điểm bám hơi lùi vào thân;
    không sinh nhánh rời. Trước đây tâm/bán kính lấy từng hàng thô → ống quai
    gợn cục/gãy khúc dù reach/dày/lỗ vẫn đạt.
    """
    hb = hole.get("box") if hole else None
    if not hb:
        return None
    box = bbox_of(mask)
    min_y, max_y = box["minY"], box["maxY"]
    body_radial = {}
    outer_radial = {}
    for y in range(min_y, max_y + 1):
        extent = _row_extent(mask, y)
        if extent is None:
            continue
        left, right = extent
        if outward > 0:
            body_edge = 2.0 * axis_px - left
            orad = right - axis_px
            brad = body_edge - axis_px
        else:
            body_edge = 2.0 * axis_px - right
            orad = axis_px - left
            brad = axis_px - body_edge
        outer_radial[y] = float(orad)
        body_radial[y] = max(0.0, float(brad))

    # Thu các hàng trong lòng lỗ có 2 run (thân | quai tách rời). KHÔNG cắt
    # cứng vài hàng sát biên lỗ: đỉnh/đáy lỗ chính là chỗ đường tâm quai bẻ
    # ngang (mug-003/001) — bỏ chúng làm mất đoạn bar ngang, lệch hàng rộng
    # nhất. Chỉ bỏ hàng dính thân/blob bằng bề rộng khe hở nền (gap).
    cand_rows = []
    for y in range(int(hb["minY"]), int(hb["maxY"]) + 1):
        if y not in body_radial:
            continue
        runs = _scan_runs(mask[y])
        if len(runs) < 2:
            continue
        a, b = runs[-1] if outward > 0 else runs[0]
        centre = (a + b) / 2.0
        if outward * (centre - axis_px) <= 0:
            continue
        gap = (a - runs[-2][1] - 1) if outward > 0 else (runs[1][0] - b - 1)
        cand_rows.append({
            "y": y,
            "centre_rad": float(outward * (centre - axis_px)),
            "gap": int(gap),
            "a": int(a),
            "b": int(b),
        })
    if len(cand_rows) < 4:
        return None
    gap_thr = max(2.0, 0.35 * float(np.median([r["gap"] for r in cand_rows])))
    rows = [r for r in cand_rows if r["gap"] >= gap_thr]
    if len(rows) < 4:
        rows = cand_rows

    free_mask = np.zeros(mask.shape, dtype=bool)
    for row in rows:
        free_mask[row["y"], row["a"]:row["b"] + 1] = True

    # Bán kính ống thật = bán kính DT của phần quai tách rời (vòng tròn tiết
    # diện ngang); lấy max trên lõi giữa lỗ để khớp bề dày thật (p75 từng bị
    # mảnh ở khúc cong kéo nhỏ). Trước đây lấy median 3 hàng sát biên lỗ → đầu
    # ống nhọn 0.4× giữa.
    padded = np.pad(free_mask, 1)
    dt_free = cv2.distanceTransform(padded.astype(np.uint8), cv2.DIST_L2, 5)[1:-1, 1:-1]
    dts = []
    for row in rows:
        y = row["y"]
        a, b = row["a"], row["b"]
        row["dt"] = float(dt_free[y, a:b + 1].max())
        dts.append(row["dt"])
    dts = np.asarray(dts, dtype=np.float64)
    n0 = dts.size
    lo_r = int(round(0.12 * (n0 - 1)))
    hi_r = int(round(0.88 * (n0 - 1))) + 1
    core_dt = dts[lo_r:hi_r] if hi_r - lo_r >= 2 else dts
    # Bán kính ống trung vị trên lõi giữa lỗ (không lấy max: 1 hàng khuỷu/blob
    # phình làm cả ống dày quá, mug-005 lệch 27%). Raster GLB cộng ~1px AA.
    r_tube = float(max(1.0, np.median(core_dt)))

    # Outlier tâm theo trung vị cửa sổ 5 hàng rồi nội suy + Gaussian.
    ys = np.array([r["y"] for r in rows], dtype=np.float64)
    xs = np.array([r["centre_rad"] for r in rows], dtype=np.float64)
    k = 5
    padded_x = np.pad(xs, (k // 2, k // 2), mode="edge")
    med = np.array([np.median(padded_x[i:i + k]) for i in range(xs.size)])
    tol = max(1.8, 0.10 * r_tube)
    good = np.abs(xs - med) <= tol
    if good.sum() < 4:
        good = np.ones_like(good, dtype=bool)
    ys_c = ys[good]
    xs_c = np.where(np.abs(xs - med) <= tol, xs, med)[good]
    grid = np.arange(int(ys_c.min()), int(ys_c.max()) + 1, dtype=np.float64)
    x_dense = np.interp(grid, ys_c, xs_c)
    sigma = max(1.5, 0.05 * len(grid))
    x_smooth = _smooth_1d(x_dense, sigma)

    def body_at(y_val):
        yi = int(round(y_val))
        vals = [body_radial.get(yi + d) for d in (-1, 0, 1)]
        vals = [v for v in vals if v is not None]
        return float(max(vals)) if vals else 0.0

    # Hai đầu bám thân: tâm ống hơi lùi vào trong thân (~0.25r), đặt cách biên
    # lỗ chừng 0.85r theo chiều dọc (bán kính ống nằm ngoài lỗ).
    r_att = 0.85 * r_tube
    y_top_att = float(hb["minY"]) - r_att
    y_bot_att = float(hb["maxY"]) + r_att
    x_top_att = max(0.20 * r_tube, body_at(y_top_att) - 0.25 * r_tube)
    x_bot_att = max(0.20 * r_tube, body_at(y_bot_att) - 0.25 * r_tube)

    # Mẫu trơn trên toàn grid (kể cả sát biên lỗ để giữ cong đầu quai), thêm 2
    # đầu bám thân; mật độ dày để PCHIP bám đường trơn và mỗi đoạn quay nhỏ.
    m = 36
    sample_y = np.linspace(0.0, float(len(grid) - 1), m) + grid[0]
    sample_x = np.interp(sample_y, grid, x_smooth)
    ctrl_pts = [(x_bot_att, y_bot_att, 0.85 * r_tube)]
    for yv, xv in zip(sample_y[::-1], sample_x[::-1]):
        if yv >= y_bot_att - 0.5:
            continue
        ctrl_pts.append((float(max(0.2 * r_tube, xv)), float(yv), r_tube))
    ctrl_pts.append((x_top_att, y_top_att, 0.85 * r_tube))

    points = []
    last_xy = None
    last_t = -1e9
    for xv, yv, rv in ctrl_pts:
        t = float(row_to_t(yv))
        t = min(1.0, max(0.0, t))
        # Bar ngang có cùng t nhưng khác x — KHÔNG được bỏ theo t (bỏ sẽ biến
        # thanh ngang thành đoạn xiên một nhịp, gãy góc ở khúc bo). Chỉ bỏ
        # điểm trùng toạ độ và giữ t không giảm dọc đường đi.
        if last_xy is not None:
            if abs(xv - last_xy[0]) < 1e-4 and abs(t - last_t) < 1e-5:
                continue
            if t < last_t - 1e-6:
                continue
        last_xy = (xv, t)
        last_t = t
        points.append({
            "x": round(float(xv), 4),
            "t": round(t, 5),
            "r": round(float(max(1.0, rv)), 4),
            "py": int(round(yv)),
        })
    if len(points) < 2:
        return None

    hole_mid_y = (hb["minY"] + hb["maxY"]) / 2.0
    reach_px = max(outer_radial.get(int(y), 0.0) for y in range(min_y, max_y + 1))
    return {
        "outward": int(outward),
        "pointsPx": points,
        "branchesPx": [],
        "reachPx": float(reach_px),
        "tubeRadiusPx": float(r_tube),
        "attachT": float(min(1.0, max(0.0, row_to_t(int(round(hole_mid_y)))))),
        "holeHeight": (hb["maxY"] - hb["minY"] + 1) / max(1e-6, float(profile["spanRows"])),
    }


def measure_profile(mask, bbox, model_type="vase"):
    min_y, max_y = bbox["minY"], bbox["maxY"]
    lid_info = detect_lid_knob(mask, bbox)
    rows = []
    for y in range(max_y, min_y - 1, -1):
        extent = _row_extent(mask, y)
        if extent is None:
            rows.append(None)
            continue
        core = _row_core_span(mask, y)
        rows.append({
            "y": y,
            "L": extent[0],
            "R": extent[1],
            "coreMid": (core[0] + core[1]) / 2.0,
            "width": extent[1] - extent[0] + 1,
            "coreWidth": core[1] - core[0] + 1,
        })
    solid = [r for r in rows if r]
    if not solid:
        return None

    max_core = max(r["coreWidth"] for r in solid)
    wide_rows = [r for r in solid if r["coreWidth"] >= max_core * C.AXIS_ROW_KEEP_RATIO]
    axis = _median([r["coreMid"] for r in (wide_rows or solid)])
    if model_type == "mug" and lid_info["hasLid"]:
        axis = _row_symmetry_axis(rows, axis)

    handle_band = None
    handle_outward = 0
    if model_type == "mug":
        hole = detect_handle_hole(mask, max(mask.shape))
        if hole["box"]:
            handle_band = (hole["box"]["minY"] - 2, hole["box"]["maxY"] + 2)
            hb = hole["box"]
            handle_outward = 1 if (hb["minX"] + hb["maxX"]) > 2 * axis else -1

    radii = []
    for r in rows:
        if not r:
            radii.append(None)
            continue
        # R34: asym heuristic chỉ dùng cho MUG (trừ quai khỏi bề rộng thân).
        # Với vase/bowl, thân tròn xoay nên bề rộng silhouette = 2·r; phần lệch
        # trục (vase-001: nub chân/miệng lệch ~13px) KHÔNG phải quai — từng bị
        # coi là quai nên footR tụt 7.4px thay vì ~19.5px.
        if model_type != "mug":
            radii.append(r["width"] / 2.0)
            continue
        left = max(0.0, axis - r["L"])
        right = max(0.0, r["R"] - axis)
        in_handle = handle_band is not None and handle_band[0] <= r["y"] <= handle_band[1]
        wide = max(left, right)
        narrow = min(left, right)
        wide_side = 1 if right >= left else -1
        # R50: ngưỡng lệch thấp (2%) cho cốc có quai: gốc quai dính thân làm
        # lệch 5–10% từng hàng; ngưỡng 12% cũ bỏ sót các hàng sát gốc quai nên
        # bán kính nhảy giữa narrow/trung bình → vân ngấn ngang trên thân.
        asymmetric = wide > 1e-6 and (wide - narrow) / wide > min(C.ASYM_RATIO, 0.02)
        # Chỉ bỏ phần nhô khi bề rộng lớn hơn nằm ĐÚNG PHÍA QUAI; lệch do thân
        # nghiêng/đáy lệch trục (phía ngược lại) phải lấy trung bình hai bên.
        strip = in_handle or (asymmetric and handle_outward != 0
                              and wide_side == handle_outward)
        # R50: khi bỏ phía quai phải lấy đúng phía THÂN SẠCH (ngược hướng
        # quai), không lấy min(left,right): mép quai dính thân jitter ±2px
        # làm min() nhảy giữa 2 phía → vân ngấn ngang trên thân cốc.
        if handle_outward > 0:
            clean = left
        elif handle_outward < 0:
            clean = right
        else:
            clean = narrow
        radii.append(clean if strip else (left + right) / 2.0)

    if all(v is None for v in radii):
        return None

    filled = list(radii)
    for i, v in enumerate(filled):
        if v is not None:
            continue
        prev = next((filled[j] for j in range(i - 1, -1, -1) if filled[j] is not None), None)
        nxt = next((filled[j] for j in range(i + 1, len(filled)) if filled[j] is not None), None)
        if prev is not None and nxt is not None:
            filled[i] = (prev + nxt) / 2.0
        elif prev is not None:
            filled[i] = prev
        else:
            filled[i] = nxt

    # R34: giữ đầu mút (miệng/chân) — chỉ median nhẹ 1 bán kính + 1 lượt
    # binomial, không nhoè mạnh như cũ (median r=2 + 2 lượt binomial + Gaussian).
    smoothed = _median_filter(np.maximum(np.asarray(filled, dtype=np.float64), 0.0), 1)
    nxt = smoothed.copy()
    nxt[1:-1] = (smoothed[:-2] + 2 * smoothed[1:-1] + smoothed[2:]) / 4.0
    smoothed = nxt

    max_r = float(smoothed.max())
    if not (max_r > 1):
        return None

    solid_rows = int(np.count_nonzero(smoothed >= C.HEIGHT_ROW_MIN_RATIO * max_r))
    keep_floor = max_r * C.BODY_ROW_KEEP_RATIO
    a = 0
    z = len(smoothed) - 1
    while a < z - 3 and smoothed[a] < keep_floor:
        a += 1
    # Nắp+núm có thể hẹp hơn keep_floor một chút ở đỉnh — KHÔNG cắt hàng núm/lid.
    if not lid_info["hasLid"]:
        while z > a + 3 and smoothed[z] < keep_floor:
            z -= 1

    trimmed = smoothed[a:z + 1]
    trim_max_r = float(trimmed.max())

    foot_count = max(2, int(round(len(trimmed) * 0.06)))
    foot_r = _median(trimmed[:foot_count])

    rim_count = max(2, int(round(len(trimmed) * 0.04)))
    rim_r = _median(trimmed[-rim_count:])

    band_start = int(round(len(trimmed) * 0.70))
    band_end = int(round(len(trimmed) * 0.92))
    upper_band_r = float(trimmed[-1])
    for i in range(band_start, min(band_end + 1, len(trimmed))):
        upper_band_r = max(upper_band_r, float(trimmed[i]))

    return {
        "axis": axis,
        "heightRatio": (z - a + 1) / max(1e-6, trim_max_r * 2.0),
        "rowStart": max_y - a,
        "rowEnd": max_y - z,
        "spanRows": int(z - a + 1),
        "solidRows": max(int(z - a + 1), solid_rows),
        "maxR": trim_max_r,
        "rimRatio": rim_r / max(1e-6, trim_max_r),
        "upperBandRatio": upper_band_r / max(1e-6, trim_max_r),
        "footR": float(foot_r),
        "trimmed": trimmed,
        "hasLid": bool(lid_info["hasLid"]),
        "lid": lid_info,
    }


def _half_width_rows(mask, model_type="vase"):
    """Nửa bề rộng từng hàng từ TRÊN xuống, trừ tay quai nếu có.

    Cùng phép đo với `measure_profile` (trục đối xứng từ core span, bỏ cạnh quai
    khi lệch > ASYM_RATIO) nhưng KHÔNG cắt bớt hàng — cung ellipse ở miệng và
    đáy đều nằm ngoài khoảng `trimmed`. Trả (array, bbox, span_px, maxR).
    """
    box = bbox_of(mask)
    min_y, max_y = box["minY"], box["maxY"]
    rows = []
    for y in range(min_y, max_y + 1):
        extent = _row_extent(mask, y)
        if extent is None:
            rows.append(None)
            continue
        core = _row_core_span(mask, y)
        rows.append({
            "y": y, "L": extent[0], "R": extent[1],
            "coreWidth": core[1] - core[0] + 1,
            "coreMid": (core[0] + core[1]) / 2.0,
        })
    solid = [r for r in rows if r]
    if not solid:
        return None
    max_core = max(r["coreWidth"] for r in solid)
    wide = [r for r in solid if r["coreWidth"] >= max_core * C.AXIS_ROW_KEEP_RATIO]
    axis = _median([r["coreMid"] for r in (wide or solid)])

    handle_band = None
    handle_outward = 0
    if model_type == "mug":
        hole = detect_handle_hole(mask, max(mask.shape))
        if hole["box"]:
            handle_band = (hole["box"]["minY"] - 2, hole["box"]["maxY"] + 2)
            hb = hole["box"]
            handle_outward = 1 if (hb["minX"] + hb["maxX"]) > 2 * axis else -1

    radii = []
    for r in rows:
        if not r:
            radii.append(None)
            continue
        # R34: cùng luật với `measure_profile` — chỉ mug mới trừ quai.
        left = max(0.0, axis - r["L"])
        right = max(0.0, r["R"] - axis)
        if model_type != "mug":
            radii.append((r["R"] - r["L"] + 1) / 2.0)
            continue
        in_handle = handle_band is not None and handle_band[0] <= r["y"] <= handle_band[1]
        wide_ = max(left, right)
        narrow = min(left, right)
        wide_side = 1 if right >= left else -1
        asymmetric = wide_ > 1e-6 and (wide_ - narrow) / wide_ > min(C.ASYM_RATIO, 0.02)
        strip = in_handle or (asymmetric and handle_outward != 0
                              and wide_side == handle_outward)
        # R50: khi bỏ phía quai phải lấy đúng phía THÂN SẠCH (ngược hướng
        # quai), không lấy min(left,right): mép quai dính thân jitter ±2px
        # làm min() nhảy giữa 2 phía → vân ngấn ngang trên thân cốc.
        if handle_outward > 0:
            clean = left
        elif handle_outward < 0:
            clean = right
        else:
            clean = narrow
        radii.append(clean if strip else (left + right) / 2.0)

    filled = list(radii)
    for i, v in enumerate(filled):
        if v is not None:
            continue
        prev = next((filled[j] for j in range(i - 1, -1, -1) if filled[j] is not None), None)
        nxt = next((filled[j] for j in range(i + 1, len(filled)) if filled[j] is not None), None)
        filled[i] = (prev + nxt) / 2.0 if (prev is not None and nxt is not None) else (
            prev if prev is not None else nxt)
    arr = np.maximum(np.asarray(filled, dtype=np.float64), 0.0)
    arr = _median_filter(arr, 1)
    return arr, box, box["maxY"] - box["minY"] + 1, float(arr.max())


def _fit_rim_arc(w, max_r, prefer="score"):
    """Fit `w² = a·d + b·d²` trên L hàng đầu (d = 1..L) — R7d.

    Cung ellipse bán kính R dưới góc nâng e có nửa bề rộng ngang
    w(d)² = 2·R·sin(e)·d − d² (d = số hàng cách đỉnh, vành ở d = R·sin e).
    Vậy sin e = √(−1/b), R = a·sin(e)/2, d0 = −a/(2b) là hàng tới hạn. Chọn L
    có rms ≤ tol·maxR và |d0 − L| nhỏ nhất, score ≤ max(6, 0.40·L) để bác fit
    không chạm mép cung.
    """
    n = len(w)
    if n < C.ELEVATION_ARC_MIN_L + 4 or max_r <= 2.0:
        return None
    tol = C.ELEVATION_ARC_TOL_REL * max_r
    best = None
    max_l = min(C.ELEVATION_ARC_MAX_L, n - 2)
    for L in range(C.ELEVATION_ARC_MIN_L, max_l + 1):
        d = np.arange(1, L + 1, dtype=np.float64)
        obs = w[1:L + 1]
        if np.any(obs <= 0):
            continue
        design = np.stack([d, d * d], axis=1)
        coef, *_ = np.linalg.lstsq(design, obs * obs, rcond=None)
        a, b = float(coef[0]), float(coef[1])
        if a <= 1e-9 or b >= -1e-9:
            continue
        sin2 = -1.0 / b
        if not (1e-4 < sin2 < C.ELEVATION_ARC_MAX_SIN2):
            continue
        sin_e = math.sqrt(sin2)
        d0 = -a / (2.0 * b)
        radius = a * sin_e / 2.0
        pred = np.sqrt(np.maximum(0.0, design @ coef))
        rms = float(np.sqrt(np.mean((pred - obs) ** 2)))
        if rms > tol:
            continue
        score = abs(d0 - L)
        if score > max(6.0, 0.40 * L):
            continue
        cand = (score, L, sin_e, radius, d0, rms)
        if prefer == "rms":
            key = (rms, score, L)
            if best is None or key < best[0]:
                best = (key, cand)
        elif best is None or cand < best:
            best = cand
    if best is None:
        return None
    if prefer == "rms":
        _key, best = best
    score, L, sin_e, radius, d0, rms = best
    return {"sin": sin_e, "radius": radius, "d0": d0, "L": L, "rms": rms, "score": score}


def _bottom_row_half_widths(mask):
    """Nửa bề rộng TỪNG HÀNG thô (không median) từ đáy lên (R41).

    Đỉnh cung ellipse đáy nằm sát hàng mask cuối; lọc median của
    `_half_width_rows` thay hàng đáy bằng hàng kề nên làm mất độ cong thật của
    cung đáy. Đo thô ở đây để fit cục bộ bán kính đế.
    """
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        return None
    min_y, max_y = int(ys.min()), int(ys.max())
    widths = []
    for y in range(max_y, min_y - 1, -1):
        ext = _row_extent(mask, y)
        widths.append(0.0 if ext is None else (ext[1] - ext[0] + 1) / 2.0)
    arr = np.asarray(widths, dtype=np.float64)
    return arr, float(arr.max()) if arr.size else 0.0


def _fit_foot_local(mask):
    """Fit cung ellipse ĐÁY cục bộ với sin(e) TỰ DO (R41).

    `w² = a·d + b·d²` trên d=1..L hàng từ đáy lên. Cung ellipse bán kính R dưới
    góc nâng e có sin(e)=√(−1/b), R=a·sin(e)/2, d0=R·sin(e) là hàng tiếp tuyến.
    Chọn L có d0≈L và rms nhỏ (ưu tiên L≥6 để fit đủ dữ liệu); trả bán kính đế
    thật + bề dài cung cần cắt. Không hardcode tên mẫu.
    """
    measured = _bottom_row_half_widths(mask)
    if measured is None:
        return None
    ws, max_r = measured
    n = ws.size
    if n < 12 or max_r <= 2.0:
        return None
    cands = []
    max_l = min(30, n - 2)
    for L in range(4, max_l):
        d = np.arange(1, L + 1, dtype=np.float64)
        obs = ws[1:L + 1]
        if np.any(obs <= 0):
            continue
        design = np.stack([d, d * d], axis=1)
        coef, *_ = np.linalg.lstsq(design, obs * obs, rcond=None)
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
        pred = np.sqrt(np.maximum(0.0, design @ coef))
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
        "radius": float(radius),
        "sin": float(sin_e),
        "L": int(L),
        "d0": float(d0),
        "rms": float(rms),
        "maxR": float(max_r),
    }


def _fit_foot_arc(w, sin_e, max_r):
    """Fit cung ellipse ĐÁY với β = −1/sin²(e) cố định: w² = α·d + β·d².

    w đảo từ đáy lên (d = hàng cách đáy). Bán kính chân R_foot = α·sin(e)/2; lấy
    trung vị qua các L khớp rms ≤ tol (cần ≥ 2 L mới tin).
    """
    n = len(w)
    if n < 6 or sin_e <= 1e-3 or max_r <= 2.0:
        return None
    bottom_up = w[::-1]
    tol = C.FOOT_ARC_TOL_REL * max_r
    beta = -1.0 / (sin_e * sin_e)
    vals = []
    max_l = min(C.FOOT_ARC_MAX_L, n - 2)
    for L in range(2, max_l + 1):
        d = np.arange(1, L + 1, dtype=np.float64)
        obs = bottom_up[1:L + 1]
        if np.any(obs <= 0):
            continue
        y = obs * obs - beta * d * d
        alpha = float(np.dot(d, y) / max(float(np.dot(d, d)), 1e-9))
        if alpha <= 1e-9:
            continue
        pred = np.sqrt(np.maximum(0.0, alpha * d + beta * d * d))
        rms = float(np.sqrt(np.mean((pred - obs) ** 2)))
        if rms > tol:
            continue
        vals.append(alpha * sin_e / 2.0)
    if len(vals) < 2:
        return None
    return {"radius": float(np.median(vals)), "n": len(vals)}


def _legacy_rim_elevation(mask):
    """Phép đo CŨ (điểm biên thôi nở) — chỉ dùng làm dự phòng khi cung ellipse fail."""
    m = np.asarray(mask) > 0
    ys, xs = np.nonzero(m)
    if xs.size == 0:
        return None
    ytop, ybot = int(ys.min()), int(ys.max())
    half = np.zeros(ybot - ytop + 1, dtype=np.float64)
    for i, r in enumerate(range(ytop, ybot + 1)):
        cols = np.nonzero(m[r])[0]
        if cols.size:
            half[i] = (cols.max() - cols.min() + 1) / 2.0
    if half.size < 8 or half.max() <= 2.0:
        return None
    half = np.convolve(half, np.ones(3) / 3.0, mode="same")
    grad = np.gradient(half)
    peak = float(half.max())
    stop = None
    for i in range(2, half.size - 1):
        if abs(grad[i]) < 0.02 * peak and abs(grad[i + 1]) < 0.02 * peak and half[i] > 0.25 * peak:
            stop = i
            break
    if stop is None or stop < 1:
        return 0.0
    R = float(half[stop])
    if R <= 1e-6:
        return None
    return float(math.asin(min(1.0, max(0.0, stop / R))))


def _arc_measurement(mask, model_type="vase"):
    """Đo cung ellipse miệng + đáy; trả dict hoặc None nếu cung không đáng tin.

    Bất biến: chỉ nhận khi bán kính vành đo được ≥ ELEVATION_ARC_MIN_RIM_FRAC
    maxR (miệng hẹp/núm/tay quai làm cung đường kính hàng đầu không còn là
    vành vật — tin nó sẽ đẩy góc nâng lệch, hậu quả là bù chiều cao sai).
    """
    measured = _half_width_rows(mask, model_type)
    if measured is None:
        return None
    w, box, span_px, max_r = measured
    top = _fit_rim_arc(w, max_r)
    if top is None:
        return None
    # R49: bán kính fit lệch ≤2% maxR là nhiễu mask/bo vành (vase-001:
    # R=1.0077·maxR) — KHÔNG phải cung méo. Trước đây ngưỡng 1.0001 từ chối fit
    # vase-001 khiến góc nâng rơi về legacy 14.3° (dừng sớm ở vai) trong khi
    # cung ellipse thật cao ~24° (R·sin e ≈ 24 hàng) → H/D bị kéo cao 1.43 thay
    # vì ~1.30 và đỉnh bị dựng thành vòm hẹp. Chỉ từ chối khi lệch >2%.
    if top["radius"] > max_r * 1.02:
        return None
    rim_frac = min(1.2, top["radius"] / max(1e-6, max_r))
    if rim_frac < C.ELEVATION_ARC_MIN_RIM_FRAC:
        return None
    foot = _fit_foot_arc(w, top["sin"], max_r)
    foot_frac = min(1.2, foot["radius"] / max(1e-6, max_r)) if foot else None
    return {
        "elevation": math.asin(min(0.95, top["sin"])),
        "sin": top["sin"],
        "rimFrac": rim_frac,
        "footFrac": foot_frac,
        "footArc": foot,
        "A": span_px / (2.0 * max_r),
        "maxR": max_r,
        "spanPx": span_px,
        "top": top,
    }


def _bottom_arc_elevation(mask, model_type="vase"):
    """Góc nâng đo từ cung ellipse ĐÁY (dùng khi đỉnh có nắp/núm che miệng).

    Cùng công thức fit bậc hai với cung miệng nhưng chạy từ hàng đáy lên. Đáy
    cốc thường sạch, không bị núm/nắp làm nhiễu như tiền tố silhouette.
    """
    measured = _half_width_rows(mask, model_type)
    if measured is None:
        return None
    w, _box, _span_px, max_r = measured
    bottom_up = w[::-1]
    # Với đáy, các hàng càng xa đáy càng lẫn dáng thân/chân loe nên fit
    # bậc hai dễ trôi góc; chọn fit khớp cung sát đáy nhất (rms nhỏ nhất).
    fit = _fit_rim_arc(bottom_up, max_r, prefer="rms")
    if fit is None:
        return None
    return {
        "elevation": math.asin(min(0.95, fit["sin"])),
        "sin": fit["sin"],
        "radius": fit["radius"],
        "L": fit["L"],
        "rms": fit["rms"],
    }


def _rim_ellipse_elevation(mask, model_type="vase"):
    """Góc nâng camera đo từ CUNG ELLIPSE MIỆNG trên silhouette (radian).

    R7d: ưu tiên fit cung (`_arc_measurement`); nếu fit không đáng tin (miệng
    hẹp, tay quai, cung bị cắt) quay về phép đo cũ `_legacy_rim_elevation` —
    không bỏ luôn giá trị đo được như trước (bowl-001 từng ra None → dựng mất
    tay quai). `model_type` để trừ tay quai khi đo.

    Với nắp+núm ở đỉnh, hàng đầu là núm chứ không phải cung miệng; fit cung
    miệng sẽ đọc nhầm mặt nắp (mug-003 29.5° thay vì ~12°) nên đo bằng cung ĐÁY.
    """
    lid = detect_lid_knob(mask, bbox_of(mask))
    if lid["hasLid"]:
        bottom = _bottom_arc_elevation(mask, model_type)
        if bottom is not None:
            return bottom["elevation"]
    arc = _arc_measurement(mask, model_type)
    if arc is not None:
        return arc["elevation"]
    return _legacy_rim_elevation(mask)


def estimate_view_elevation(profile, model_type, mask=None):
    """Góc nâng camera của ẢNH (radian) — đo từ hình dạng silhouette (R7).

    Đĩa nằm ngang: silhouette CHÍNH LÀ ellipse vành, nên bề dày/bề rộng = sin(e)
    trực tiếp. Vật đứng: cung ellipse ở đỉnh (`_rim_ellipse_elevation`), khớp
    là fit bậc hai `w² = a·d + b·d²` (R7d) — phép đo cũ đọc thấp hơn thật 3–17°
    tuỳ độ nở của vật.
    """
    max_r = float((profile or {}).get("maxR") or 0.0)
    span = float((profile or {}).get("spanRows") or 0.0)

    if model_type == "plate" and max_r > 1e-6 and span > 1e-6:
        return float(min(1.40, max(0.05, math.asin(min(1.0, span / (2.0 * max_r))))))
    if mask is not None:
        # R41: với BÌNH, cung miệng thường bị cụt/viền trong suốt nên góc đo từ
        # miệng thấp hơn thật, còn cung đáy (nền đặc) cho góc hơi cao. Lấy 48%
        # giữa góc miệng và góc fit đáy cục bộ (khi cung đáy đủ dài L≥8) để cân
        # bằng hai cung; bát/mug giữ luật cũ (miệng rộng/rõ).
        rim_arc = _rim_ellipse_elevation(mask, model_type)
        if model_type == "vase":
            foot_fit = _fit_foot_local(mask)
            if foot_fit is not None and foot_fit["L"] >= C.FOOT_ELEV_MIN_L:
                foot_e = math.asin(min(0.95, foot_fit["sin"]))
                if math.degrees(foot_e) <= C.MAX_TRUSTED_ELEVATION_DEG:
                    if rim_arc is not None and math.degrees(rim_arc) <= C.MAX_TRUSTED_ELEVATION_DEG:
                        return float(min(1.35, max(0.0, rim_arc + 0.48 * (foot_e - rim_arc))))
                    return float(min(1.35, max(0.0, foot_e)))
        arc = rim_arc
        if arc is None:
            return None
        deg = math.degrees(arc)
        # Góc > MAX_TRUSTED_ELEVATION_DEG nghĩa là silhouette KHÔNG phải một vật
        # tròn xoay (chồng bát, đống bát, vật nằm nghiêng) — xem `constants.py`.
        if deg > C.MAX_TRUSTED_ELEVATION_DEG:
            return None
        return float(min(1.35, max(0.0, arc)))
    return None


def classify_shape(mask, bbox=None, model_type="vase"):
    box = bbox or bbox_of(mask)
    isolated = mask
    profile = measure_profile(isolated, box, model_type)
    if profile is None:
        return {"type": model_type, "hasHandle": False, "holePixels": 0, "holeBox": None,
                "metrics": {"heightRatio": 0.0, "rimRatio": 0.0, "spanRows": 0, "maxRadius": 0.0}}

    hole = detect_handle_hole(isolated, max(mask.shape))
    height_ratio = profile["spanRows"] / max(1e-6, profile["maxR"] * 2.0)
    rim_ratio = profile["upperBandRatio"]

    if hole["hasHandle"]:
        shape_type = "mug"
    elif height_ratio < C.PLATE_MAX_HEIGHT_RATIO:
        shape_type = "plate"
    elif rim_ratio >= C.BOWL_MIN_RIM_RATIO and height_ratio < C.BOWL_MAX_HEIGHT_RATIO:
        shape_type = "bowl"
    else:
        shape_type = "vase"

    if shape_type == "vase" and model_type == "mug":
        shape_type = "mug"

    return {
        "type": shape_type,
        "hasHandle": hole["hasHandle"],
        "holePixels": hole["holePixels"],
        "holeBox": hole["box"],
        "metrics": {
            "heightRatio": height_ratio,
            "rimRatio": rim_ratio,
            "spanRows": profile["spanRows"],
            "maxRadius": profile["maxR"],
        },
    }


def _gaussian_adaptive(values, sigma):
    arr = np.asarray(values, dtype=np.float64)
    n = arr.size
    if sigma <= 0.05 or n < 3:
        return arr.copy()

    def at(i):
        if i < 0:
            return arr[min(n - 1, -i)]
        if i >= n:
            return arr[max(0, 2 * n - 2 - i)]
        return arr[i]

    out = np.empty(n, dtype=np.float64)
    for i in range(n):
        edge_distance = min(i, n - 1 - i)
        local_sigma = max(1.0, min(sigma, edge_distance / 1.5))
        radius = max(1, int(math.ceil(local_sigma * 2.5)))
        acc = 0.0
        ksum = 0.0
        for k in range(-radius, radius + 1):
            weight = math.exp(-(k * k) / (2 * local_sigma * local_sigma))
            acc += at(i + k) * weight
            ksum += weight
        out[i] = acc / ksum
    return out


def _open_form_rim(curve, model_type):
    """San phẳng vành CHỈ khi ảnh thật sự cho thấy một mặt vành nằm ngang.

    R6: bản cũ luôn ghi đè `arr[peak+1:] = arr[peak]` cho mọi bowl/plate, tức là
    biến mọi vành cong thành mặt phẳng ở bán kính lớn nhất. Giờ chỉ san khi
    đỉnh nằm sát hàng cuối (vành nhìn ngang) và độ tụt đủ lớn.
    """
    if model_type not in ("bowl", "plate"):
        return curve
    arr = np.asarray(curve, dtype=np.float64).copy()
    n = arr.size
    if n < 8:
        return arr
    peak = int(np.argmax(arr))
    if peak >= n - 3 or peak < n * 0.30:
        return arr
    drop = (arr[peak] - arr[-1]) / max(1e-9, arr[peak])
    if drop < C.RIM_TOP_MIN_DROP:
        return arr
    # Chỉ san khi phần sau đỉnh rất ngắn (vành nhìn gần ngang).
    cap_frac = (n - 1 - peak) / float(n)
    if cap_frac > C.RIM_FLATTEN_MAX_FRAC:
        return arr
    arr[peak + 1:] = arr[peak]
    return arr


def _trim_ellipse_caps(curve, sin_e, model_type="vase", trim_top=True,
                       foot_cut=None, foot_radius=None, top_extra=0, top_cap=None):
    """Cắt cung ellipse ở HAI ĐẦU (miệng + chân) — R34.

    Silhouette của vật tròn xoay dưới góc nâng e có thêm cung ellipse bán kính
    R ở đỉnh (R·sin e hàng) và đáy (R_foot·sin e hàng). Phần cung đó KHÔNG phải
    đường sinh của thân: giữ nó làm thân thì miệng bị cắt phẳng/nhỏ tí và chân
    mất loe. Thay vì cắt theo đỉnh maxR toàn thân (từng cắt 27 hàng vase-001,
    35 hàng mug-001, 17 hàng mug-004 — mất vai/miệng thật), ở mỗi đầu tìm điểm
    cố định k = R(k)·sin e: hàng tiếp tuyến của vành/chân, rồi cắt đúng số hàng
    cung phía ngoài.

    Hai luật kinh nghiệm (không phải cắt bừa):
      * TOP: với vase, mask 256px + rembg/AA ăn mòn ~2px ở hàng trên cùng nên
        cung "trông" cao hơn R·sin e; cắt đủ R·sin e làm vành bị rộng phẳng
        (vase-001 rim5 +7.7pp). Vase chỉ cắt tối đa 3 hàng cung trên (giữ bo
        vành thật); bowl/mug cắt đủ k_full (vành là phần rộng nhất, cắt bớt
        làm lệch vị trí rộng nhất).
      * BOTTOM: R41 cắt theo `foot_cut` đo từ fit cung ellipse đáy cục bộ
        (`_fit_foot_local`), không dùng hệ số 0.45× cố định nữa; nếu không có
        `foot_cut` (vd. không fit được) thì mới quay về điểm cố định
        R_foot·sin e với 0.45× cho vase/bowl, 1.0 cho mug.
    """
    arr = np.asarray(curve, dtype=np.float64)
    n = arr.size
    if n < 12 or sin_e <= 1e-4:
        return arr.copy(), 0, 0, float(arr[-1]), float(arr[0])
    limit = max(1, int(round(n * 0.30)))

    def solve_top():
        best = (0.0, 0)
        for k in range(0, min(limit, n - 8) + 1):
            r = float(arr[n - 1 - k])
            err = abs(k - r * sin_e)
            if err < best[0] or best[0] == 0.0:
                best = (err, k)
        return best[1]

    def solve_bottom():
        best = (0.0, 0)
        for k in range(0, min(limit, n - 8) + 1):
            r = float(arr[k])
            err = abs(k - r * sin_e)
            if err < best[0] or best[0] == 0.0:
                best = (err, k)
        return best[1]

    k_top_full = solve_top()
    k_bot_full = solve_bottom()
    # R_tangent thật của vành/chân (trước khi nhân hệ số cắt) — dùng cho
    # công thức bề cao silhouette: span = H·cos e + (R_vành + R_chân)·sin e.
    r_top_ref = float(arr[n - 1 - k_top_full])
    r_bot_ref = float(arr[k_bot_full])
    if foot_radius is not None and math.isfinite(foot_radius):
        r_bot_ref = float(foot_radius)
    if not trim_top:
        # Nắp+núm: giữ nguyên đỉnh silhouette, không cắt cung miệng.
        k_top = 0
        r_top_ref = float(arr[-1])
    elif top_cap is not None:
        k_top = min(k_top_full, int(top_cap))
    else:
        k_top = k_top_full + int(top_extra)
    if foot_cut is not None:
        # R41: cắt hết cung ellipse đáy cục bộ (fit tự do) để curve bắt đầu
        # đúng tại bán kính đế, không nhào phần cung thành sườn.
        k_bot = int(round(foot_cut))
    else:
        # MUG: tường trụ đứng, đáy phẳng gần tròn nên điểm cố định R_foot·sin e
        # đúng; không cần hạ hệ số như vase/bowl (chân loe).
        bot_scale = 1.0 if model_type == "mug" else 0.45
        k_bot = int(round(k_bot_full * bot_scale))
    k_top = max(0, min(limit, k_top))
    k_bot = max(0, min(limit, k_bot))
    if k_top == 0:
        # R47: không cắt cung trên (vai vòm bo dài, vd vase-001) thì đỉnh
        # silhouette là bề mặt vòm thật, không phải cung ellipse của vành rộng
        # bị bỏ; bán kính vành cho công thức bề cao là bán kính đỉnh curve
        # (0.26R), không phải bán kính tại điểm tiếp tuyến 0.9R — trước R47
        # trừ nhầm 0.9% chiều cao → vase-001 bị lùn/mập 4.8%. Lấy hàng đỉnh
        # rộng hơn trong 2 hàng cuối để không quá nhạy với 1 hàng mask/AA.
        r_top_ref = max(float(arr[-1]), float(arr[-2]))
    if n - k_top - k_bot < 8:
        return arr.copy(), 0, 0, r_top_ref, r_bot_ref
    return arr[k_bot:n - k_top].copy(), k_top, k_bot, r_top_ref, r_bot_ref


def extract_lathe_profile(mask, bbox, model_type="vase", samples=None, aspect_ratio=None,
                          elevation=None):
    box = bbox or bbox_of(mask)
    num_samples = max(24, int(samples or C.PROFILE_SAMPLES))
    profile = measure_profile(mask, box, model_type)
    if profile is None:
        return None

    trimmed = profile["trimmed"]
    max_r = profile["maxR"]
    span_rows = profile["spanRows"]
    solid_rows = profile.get("solidRows") or span_rows
    foot_r = profile["footR"]

    scene_scale = C.SILHOUETTE_MAX_RADIUS / max(1e-6, max_r)
    observed_aspect = solid_rows / max(1e-6, max_r * 2.0)
    elevation_rad = float(elevation or 0.0)
    has_lid = bool(profile.get("hasLid"))
    arc_info = None
    if elevation_rad > 1e-3 and not has_lid:
        arc_info = _arc_measurement(mask, model_type)
    sin_est = math.sin(elevation_rad) if elevation_rad > 1e-3 else 0.0

    # R34: giảm smoothing mạnh (SMOOTH_SIGMA cũ = 9 làm nhoè mất loe miệng
    # vase-002/003/006), rồi cắt đúng cung ellipse ở hai đầu theo sin(e).
    # R41: fit cung ellipse đáy cục bộ (sin(e) tự do) để lấy bán kính đế thật
    # và số hàng cung cần cắt. `measure_profile` có thể đã bỏ vài hàng nhiễu
    # sát đáy (`bottom_trim`), nên trừ đi khi quy đổi sang index của `base_curve`.
    foot_fit = None
    foot_cut = None
    foot_radius_px = None
    if model_type != "mug":
        foot_fit = _fit_foot_local(mask)
    if foot_fit is not None:
        bottom_trim = max(0, int(box["maxY"]) - int(profile["rowStart"]))
        foot_cut = max(0, int(foot_fit["L"]) - bottom_trim)
        if model_type == "vase":
            foot_cut = max(0, foot_cut - 2)
        if model_type == "bowl" and foot_cut >= 10:
            # Bát sâu: cung đáy dài (>=10 hàng) bị thành bát che sớm hơn điểm
            # tiếp tuyến lý thuyết (nhất là bowl-004); cắt 65% chiều dài cung
            # cục bộ để không khoét mất phần thành dưới, vẫn giữ đúng bán kính
            # đế. Bát nông cung ngắn (<10 hàng) cắt đủ cung.
            foot_cut = max(0, int(round(foot_cut * 0.65)))
        foot_radius_px = float(foot_fit["radius"])
        if (model_type == "bowl" and arc_info is not None
                and arc_info.get("footArc") is not None):
            # Với bát, góc nâng đo từ miệng đáng tin hơn fit đáy tự do; nếu fit
            # cố định sin(e) cho bán kính nhỏ hơn (cung đáy bị thành che) thì
            # dùng bán kính đó cho công thức bề cao / vành đế.
            fixed_r = float(arc_info["footArc"]["radius"])
            if 1e-6 < fixed_r < foot_radius_px:
                foot_radius_px = fixed_r

    # Vase có đỉnh vòm/bo tròn dài (cung trên chiếm >=12 hàng, như vase-001)
    # thì giữ cung trên làm vai bo (cắt tối đa 3 hàng như R34); vase miệng loe
    # rộng cung ngắn thì cắt đủ cung + 2 hàng để bán kính vành không bị hụt,
    # còn lại cắt bớt 2 hàng.
    top_extra = 0
    top_cap = None
    if model_type == "vase" and not has_lid:
        top_fit = _fit_foot_local(np.ascontiguousarray(mask[::-1]))
        if top_fit is not None:
            # R47: phân biệt VAI VÒM BO dài với CUNG ELLIPSE CỦA VÀNH RỘNG:
            # cung ellipse của vành bán kính R cao ≈ R·sin e hàng; vai vòm bo
            # (vase-001) cao gấp ~2 lần (L=29 vs R·sin e=14.3) và miệng nhỏ
            # hẳn. Trước đây L>=12 bắt nhầm vase-001 là vai vòm nhưng vẫn hở
            # miệng nhỏ (0.26R) tạo vòng cổ lạ; còn vành rộng thật (synthetic
            # L≈R·sin e) lại bị giữ cung → sai H/D ở e cao.
            # R49: dùng sin(e) của chính fit cung trên (top_fit["sin"]), không
            # dùng sin_est (góc blend có thể thấp hơn nhiều) và không bao giờ
            # xếp cung của VÀNH RỘNG (bán kính ≥0.70 maxR, vd vase-001
            # R=57.9/57.5) là vai vòm kín — làm vậy đỉnh bị dựng thành vòm
            # hẹp 0.28R + nắp phẳng như "nắp lồng" thay vì miệng rộng.
            is_wide_rim = top_fit["radius"] >= C.VASE_WIDE_RIM_FRAC * top_fit["maxR"]
            is_dome_shoulder = (
                (not is_wide_rim)
                and top_fit["L"] >= 12
                and top_fit["L"] >= 1.5 * float(top_fit["radius"]) * float(top_fit["sin"])
            )
            if is_dome_shoulder:
                top_cap = 0
            elif is_wide_rim and top_fit["L"] >= 12:
                # R49: vành rộng + cung ellipse dài (vai bo tròn, vd vase-001
                # L=29 ≈ 1.2·R·sin e): cắt sát tuyến làm vành thành ống sắc
                # cạnh, đỉnh phẳng 1.0R → silhouette top5 rộng hơn ảnh 7.6pp.
                # Giữ lại phần đầu cung (~0.42L) làm vai bo: đỉnh 0.89R rồi
                # loe dần ra maxR, khớp ảnh và trông như gốm thật.
                top_cap = max(2, int(round(0.42 * float(top_fit["L"]))))
            elif is_wide_rim:
                # Miệng loe rộng (bán kính cung trên ≈ maxR): cắt đủ cung +2
                # để vành không bị hụt bán kính; miệng/thân thuôn giữ -2.
                top_extra = 2
            else:
                top_extra = -2

    base_curve = _gaussian_adaptive(trimmed, C.SMOOTH_SIGMA)
    base_curve = _open_form_rim(base_curve, model_type)
    curve, cut_top, cut_bot, r_top_ref, r_bot_ref = _trim_ellipse_caps(
        base_curve, sin_est, model_type, trim_top=not has_lid,
        foot_cut=foot_cut, foot_radius=foot_radius_px,
        top_extra=top_extra, top_cap=top_cap,
    )
    if curve.size < 8:
        curve = base_curve
        cut_top = cut_bot = 0
        r_top_ref, r_bot_ref = float(curve[-1]), float(curve[0])

    # Hai đại lượng KHÁC NHAU, phải giữ tách bạch:
    #   * `curve` (đã cắt ở hàng tiếp tuyến) quyết định HÌNH DÁNG thân;
    #   * bề cao của CẢ silhouette (`span_rows`) quyết định kích thước thật H.
    photo_aspect = span_rows / max(1e-6, max_r * 2.0)

    # R50: nội suy PCHIP trên các hàng curve thay vì nội suy tuyến tính từng
    # hàng. Bản cũ tạo đạo hàm gãy tại MỖI hàng mask (256px) → lathe profile
    # thành các khúc gấp nhỏ; dưới đèn men bóng hiện các vòng ngấn ngang trên
    # thân cốc ("chưa cong hoàn hảo" / "men bị lỗi"). PCHIP giữ C1 liên tục.
    _curve_xs = np.arange(curve.size, dtype=np.float64)
    _curve_ms = pchip_slopes(_curve_xs.tolist(), curve.tolist())

    def sample_curve(t):
        pos = float(t) * (curve.size - 1)
        return float(eval_pchip(
            _curve_xs.tolist(), curve.tolist(), _curve_ms,
            min(float(curve.size - 1), max(0.0, pos)),
        ))

    # R34: chiều cao 3D đo trực tiếp từ span silhouette + bán kính vành/chân
    # (công thức trực giao bên dưới), không còn dùng công thức legacy
    # `apparent=(rim+foot)·sin(e)` thiếu ½ (gây H/D thấp 5–11% trên 5 bình) và
    # không phụ thuộc gate rimFrac≥0.7 của `_arc_measurement`.
    core_width_px = max_r * 2.0
    if aspect_ratio and aspect_ratio > 0:
        desired_aspect = float(aspect_ratio)
    elif elevation_rad > 1e-3:
        # R34: bề cao silhouette = H·cos e + (R_vành + R_chân)·sin e. Sau khi
        # cắt cung, R_vành/R_chân là bán kính thật của đoạn curve còn lại, nên
        # H đo trực tiếp từ span ảnh (không phụ thuộc số hàng cắt có khớp
        # đúng R·sin e hay không → hết lệch aspect khi vành bị bo tròn).
        # Vase: H/D lấy bán kính vành/chân TẠI ĐIỂM TIẾP TUYẾN (trước khi cắt
        # bớt cung) — H/D 3D đúng trên vật tổng hợp (lệch <1%) và vẫn khớp
        # aspect mask thật (vase-001 lệch 3.1% < 5%). Mug/bowl dùng đúng bán
        # kính hai đầu curve còn lại (mesh dùng chính nó khi chiếu nên aspect
        # khớp mask; bowl chân loe cắt 0.45× nên ref sẽ làm thiếu H).
        if model_type == "vase":
            r_top_px = float(r_top_ref)
            r_bot_px = float(r_bot_ref)
        else:
            r_top_px = float(curve[-1])
            r_bot_px = float(r_bot_ref) if foot_radius_px is not None else float(curve[0])
        height_px = (
            span_rows - (r_top_px + r_bot_px) * sin_est
        ) / max(1e-6, math.cos(elevation_rad))
        height_px = max(height_px, curve.size * 0.5)
        desired_aspect = height_px / max(1e-6, core_width_px)
    else:
        desired_aspect = curve.size / max(1e-6, core_width_px)

    raw_height_units = desired_aspect * core_width_px * scene_scale

    def row_to_t(y):
        idx = (profile["rowStart"] - y) - cut_bot
        return idx / max(1.0, float(curve.size - 1))

    handle_meta = None
    handle_geom = None
    if model_type == "mug":
        hole = detect_handle_hole(mask, max(mask.shape))
        if hole["box"]:
            hb = hole["box"]
            axis_px = profile["axis"]
            outward = 1 if (hb["minX"] + hb["maxX"]) > 2 * axis_px else -1
            handle_geom = measure_handle_centerline(
                mask, profile, hole, axis_px, outward, row_to_t
            )
            reach_px = (handle_geom["reachPx"] if handle_geom else 0.0)
            if not handle_geom:
                for y in range(hb["minY"], hb["maxY"] + 1):
                    ext = _row_extent(mask, y)
                    if ext is None:
                        continue
                    if outward > 0:
                        reach_px = max(reach_px, ext[1] - axis_px)
                    else:
                        reach_px = max(reach_px, axis_px - ext[0])
            reach_over_r = reach_px / max(1e-6, max_r)
            hole_mid_y = (hb["minY"] + hb["maxY"]) / 2.0
            attach_t = (handle_geom["attachT"] if handle_geom else
                        (profile["rowStart"] - hole_mid_y) / max(1e-6, float(span_rows)))
            handle_meta = {
                "outward": outward,
                "reachRatio": min(2.5, max(1.1, reach_over_r)),
                "attachY": max(0.05, min(0.95, attach_t)),
                "holeHeight": (handle_geom["holeHeight"] if handle_geom else
                               (hb["maxY"] - hb["minY"] + 1) / max(1e-6, float(span_rows))),
            }

    scene_fit = 0.92
    scene_budget = (4.2 if model_type == "plate" else 3.3) * scene_fit
    handle_half_width = C.SILHOUETTE_MAX_RADIUS * (
        max(1.0, handle_meta["reachRatio"]) if handle_meta else 1.0
    )
    fit_scale = min(1.0, scene_budget / max(1e-6, max(raw_height_units, handle_half_width * 2.0)))
    height_units = raw_height_units * fit_scale

    handle_path = None
    handle_branches = []
    if handle_meta is not None and handle_geom is not None:
        scale_px = scene_scale * fit_scale

        def _scale_path(raw_path):
            return [{
                "x": round(float(p["x"]) * scale_px, 4),
                "t": round(float(p["t"]), 4),
                "r": round(float(p["r"]) * scale_px, 4),
            } for p in raw_path]

        handle_path = _scale_path(handle_geom["pointsPx"])
        handle_branches = [
            _scale_path(branch) for branch in (handle_geom.get("branchesPx") or [])
            if len(branch) >= 2
        ]
        handle_meta["path"] = handle_path
        if handle_branches:
            handle_meta["branches"] = handle_branches

    outer = []
    for i in range(num_samples + 1):
        t = i / num_samples
        outer.append({
            "y": t * height_units,
            "r": sample_curve(t) * scene_scale * fit_scale,
        })

    spec = PROFILE_SPEC.get(model_type) or PROFILE_SPEC["vase"]
    # R7d: bán kính chân cũng lấy từ cung ellipse đáy khi cung đo được (foot_frac
    # là tỉ lệ maxR, đã kiểm ≥ 2 độ dài L hội tụ); nếu không thì giữ footR cũ.
    foot_pass_px = foot_r
    if foot_radius_px is not None:
        foot_pass_px = foot_radius_px
    elif arc_info is not None and arc_info["footFrac"] is not None and arc_info["footFrac"] > 0:
        foot_pass_px = arc_info["footFrac"] * max_r
    closed = build_closed_profile_from_outer(outer, {
        "model_type": model_type,
        "height": height_units,
        "max_radius": C.SILHOUETTE_MAX_RADIUS * fit_scale,
        "thickness_ratio": spec["thickness_ratio"],
        "foot_ratio": spec["foot_ratio"],
        "foot_height_ratio": spec["foot_height_ratio"],
        "rim_round_ratio": spec["rim_round_ratio"],
        "foot_radius": foot_pass_px * scene_scale * fit_scale,
        "outer_samples": num_samples,
        "rim_segments": 14,
        "lid": bool(has_lid),
        # R47: đỉnh giữ nguyên dạng vòm bo (top_cap=0, vase-001) là mặt trên
        # liền bo kín — không khoét miệng hở nhỏ 0.26R tạo vòng cổ lạ như R43.
        "solid_top": bool(has_lid or top_cap == 0),
    })

    bottom_y = -height_units / 2.0
    points = _LathePoints(
        {"x": round(p["x"], 4), "y": round(p["y"] + bottom_y, 4)}
        for p in closed["points"]
    )
    # Đường tâm quai đi kèm danh sách điểm (không lộ ra JSON vì là thuộc tính
    # của list) để mesh.build_mesh nhận được mà không cần đổi pipeline/main.
    points.handle_info = None
    if handle_meta is not None:
        points.handle_info = {
            "side": "right" if handle_meta["outward"] > 0 else "left",
            "outward": handle_meta["outward"],
            "path": handle_path,
            "branches": handle_branches,
            "attachY": handle_meta["attachY"],
            "reach": handle_meta["reachRatio"],
            "holeHeight": handle_meta["holeHeight"],
        }

    outer_profile = []
    for i in range(num_samples + 1):
        t = i / num_samples
        outer_profile.append({
            "t": t,
            "y": round(t * height_units + bottom_y, 4),
            "r": round(sample_curve(t) * scene_scale * fit_scale, 4),
        })

    meta = dict(closed["meta"])
    meta.update({
        "source": "silhouette",
        "modelType": model_type,
        "photoAspect": photo_aspect,
        "heightUnits": height_units,
        "fitScale": fit_scale,
        "axisX": profile["axis"],
        "handle": handle_meta,
        "trim": {
            "startRow": profile["rowStart"],
            "endRow": profile["rowEnd"],
            "spanRows": span_rows,
            "maxRowRadius": max_r,
            "footRadiusPx": foot_r,
            "rimRatio": profile["rimRatio"],
        },
        "arc": None if arc_info is None else {
            "elevationDeg": round(math.degrees(arc_info["elevation"]), 2),
            "rimFrac": round(float(arc_info["rimFrac"]), 4),
            "footFrac": (None if arc_info["footFrac"] is None
                         else round(float(arc_info["footFrac"]), 4)),
            "L": int(arc_info["top"]["L"]),
            "rmsRel": round(float(arc_info["top"]["rms"]) / max(1e-6, max_r), 4),
            "footN": (0 if arc_info["footArc"] is None else int(arc_info["footArc"]["n"])),
        },
    })

    cleaned_mask = None
    if model_type == "mug" and handle_geom is not None and handle_meta is not None:
        # R40: bỏ phụ kiện treo ngoài dáng gốm (tag/ribbon của ảnh chụp) khỏi
        # mask: giữ thân tròn xoay quanh trục + dải ống quanh đường tâm quai đo
        # được. Tag treo của mug-005 nằm ngoài cả hai → bị loại; thân và quai
        # thật còn nguyên. Không theo tên mẫu. Nếu mất lỗ quai/cắt quá nhiều
        # thì giữ mask gốc.
        h, w = mask.shape
        allowed = np.zeros((h, w), dtype=bool)
        boxm = bbox_of(mask)
        for y in range(boxm["minY"], boxm["maxY"] + 1):
            ext = _row_extent(mask, y)
            if ext is None:
                continue
            left, right = ext
            lrad = max(0.0, profile["axis"] - left)
            rrad = max(0.0, right - profile["axis"])
            wide, narrow = max(lrad, rrad), min(lrad, rrad)
            if wide > 1e-6 and (wide - narrow) / wide > C.ASYM_RATIO:
                body_r = narrow
            else:
                body_r = (lrad + rrad) / 2.0
            x0 = max(0, int(math.floor(profile["axis"] - body_r)) - 1)
            x1 = min(w - 1, int(math.ceil(profile["axis"] + body_r)) + 1)
            allowed[y, x0:x1 + 1] = True
        path_px = handle_geom.get("pointsPx") or []
        margin = max([float(p.get("r") or 0.0) for p in path_px] + [1.0]) + 3.0
        swath = np.zeros((h, w), dtype=np.uint8)
        pts_px = []
        for p in path_px:
            py = int(p.get("py", -1))
            if py < 0 or py >= h:
                continue
            px = int(round(profile["axis"] + handle_geom["outward"] * float(p["x"])))
            pts_px.append((min(w - 1, max(0, px)), py))
        if pts_px:
            thick = max(1, int(round(2.0 * margin)))
            for i in range(len(pts_px) - 1):
                cv2.line(swath, pts_px[i], pts_px[i + 1], 1, thickness=thick)
            for (px, py) in (pts_px[0], pts_px[-1]):
                cv2.circle(swath, (px, py), int(round(margin)), 1, thickness=-1)
            allowed |= swath.astype(bool)
        cleaned = mask & allowed
        hole_before = detect_handle_hole(mask, max(mask.shape))
        hole_after = detect_handle_hole(cleaned, max(mask.shape))
        keep_ok = cleaned.sum() >= 0.85 * mask.sum() and cleaned.sum() > 0
        if hole_before.get("box") is not None:
            if hole_after.get("box") is None:
                keep_ok = False
            elif int(hole_after.get("holePixels") or 0) < 0.65 * int(hole_before.get("holePixels") or 1):
                keep_ok = False
        if keep_ok:
            cleaned_mask = cleaned

    # R43: silhouette 2D của quai (mask thật, gồm cả lỗ quai) để mesh dựng
    # đúng hình dạng quai như ảnh thay vì ống C generic. Chỉ lấy phần nhô ra
    # khỏi thân tròn ở phía quai; x/y được map cùng hệ với thân qua row_to_t.
    if (model_type == "mug" and handle_geom is not None and handle_meta is not None
            and points.handle_info is not None):
        work_mask = cleaned_mask if cleaned_mask is not None else mask
        h, w = work_mask.shape
        axis_px = float(profile["axis"])
        outward = int(handle_geom["outward"])
        boxm = bbox_of(work_mask)
        hm = np.zeros((h, w), dtype=np.uint8)
        protrude_rows = []
        edge_rows = {}
        for y in range(boxm["minY"], boxm["maxY"] + 1):
            ext = _row_extent(work_mask, y)
            if ext is None:
                continue
            # Mép thân phía quai = mirror của mép đối diện qua trục (không phụ
            # thuộc profile đã làm trơn — smoothing đổi làm mask quai nhảy).
            if outward > 0:
                edge = 2.0 * axis_px - float(ext[0])
                if ext[1] > edge + 1.0:
                    protrude_rows.append(y)
            else:
                edge = 2.0 * axis_px - float(ext[1])
                if ext[0] < edge - 1.0:
                    protrude_rows.append(y)
            edge_rows[y] = edge
        if protrude_rows:
            y0h, y1h = min(protrude_rows), max(protrude_rows)
            for y in range(y0h, y1h + 1):
                edge = edge_rows.get(y)
                if edge is None:
                    continue
                xs = np.nonzero(work_mask[y])[0]
                if xs.size == 0:
                    continue
                if outward > 0:
                    take = xs >= edge - 1.5
                else:
                    take = xs <= edge + 1.5
                hm[y, xs[take]] = 1
            # giữ component lớn nhất (quai) tránh mẩu nhiễu ở chỗ giáp thân
            n_lbl, labels, stats, _ = cv2.connectedComponentsWithStats(hm, connectivity=8)
            if n_lbl > 1:
                best = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
                hm = (labels == best).astype(np.uint8)
            ys_h, xs_h = np.nonzero(hm)
            if ys_h.size >= 16:
                cy0, cy1 = int(ys_h.min()), int(ys_h.max())
                cx0, cx1 = int(xs_h.min()), int(xs_h.max())
                r_tube_px = float(handle_geom.get("tubeRadiusPx") or 6.0)
                points.handle_info["silhouette"] = {
                    "mask": hm[cy0:cy1 + 1, cx0:cx1 + 1].copy(),
                    "x0": cx0,
                    "y0": cy0,
                    "axis": axis_px,
                    "outward": outward,
                    "scale": float(scene_scale * fit_scale),
                    "rowStart": int(profile["rowStart"]),
                    "cutBot": int(cut_bot),
                    "curveLen": int(curve.size),
                    "heightUnits": float(height_units),
                    "bottom": float(bottom_y),
                    "tubeRadiusPx": r_tube_px,
                    "elevationRad": float(elevation_rad),
                }

    out = {
        "points": points,
        "outerProfile": outer_profile,
        "meta": meta,
        "profileSpace": "absolute",
    }
    if cleaned_mask is not None:
        out["mask"] = cleaned_mask
    return out
