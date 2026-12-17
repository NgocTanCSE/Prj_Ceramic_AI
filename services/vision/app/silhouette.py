import math

import cv2
import numpy as np

from . import constants as C
from .archetype import PROFILE_SPEC, build_closed_profile_from_outer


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


def measure_profile(mask, bbox, model_type="vase"):
    min_y, max_y = bbox["minY"], bbox["maxY"]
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

    handle_band = None
    if model_type == "mug":
        hole = detect_handle_hole(mask, max(mask.shape))
        if hole["box"]:
            handle_band = (hole["box"]["minY"] - 2, hole["box"]["maxY"] + 2)

    radii = []
    for r in rows:
        if not r:
            radii.append(None)
            continue
        left = max(0.0, axis - r["L"])
        right = max(0.0, r["R"] - axis)
        in_handle = handle_band is not None and handle_band[0] <= r["y"] <= handle_band[1]
        wide = max(left, right)
        narrow = min(left, right)
        asymmetric = wide > 1e-6 and (wide - narrow) / wide > C.ASYM_RATIO
        radii.append(narrow if (in_handle or asymmetric) else (left + right) / 2.0)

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

    smoothed = _median_filter(np.maximum(np.asarray(filled, dtype=np.float64), 0.0), 2)
    for _ in range(2):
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
    }


def _rim_ellipse_elevation(mask):
    """Góc nâng camera đo từ CUNG ELLIPSE MIỆNG trên silhouette (radian).

    Vật tròn xoay bán kính vành R nhìn ở góc nâng e: vành chiếu thành ellipse
    bán trục ngang R, bán trục dọc R·sin(e). Đỉnh silhouette là điểm xa nhất của
    vành; nửa bề rộng tăng dần tới R rồi mới thành đường gần thẳng đứng.
    Vậy hàng mà biên "chuyển từ cong sang thẳng" (đạo hàm nửa bề rộng ≈ 0) cách
    đỉnh đúng B = R·sin(e) hàng, và  e = asin(B / R).

    Cách cũ dùng `heightRatio` cho CẢ hai vế của phương trình — mà `heightRatio`
    chính là span/(2·maxR) — nên f(0) ≡ 0 và nó luôn trả 0° cho mọi vật không
    phải đĩa. Đó là lý do mọi cốc/bình từng dựng như nhìn ngang hoàn toàn.
    """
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

    # Hàng "chạm vành": nơi biên thôi nở ra (|dh| ≈ 0) sau khi đã đủ rộng.
    stop = None
    for i in range(2, half.size - 1):
        if abs(grad[i]) < 0.02 * peak and abs(grad[i + 1]) < 0.02 * peak and half[i] > 0.25 * peak:
            stop = i
            break
    if stop is None or stop < 1:
        # Vật dạng trụ đứng: biên gần như thẳng ngay từ đầu → góc nâng nhỏ.
        return 0.0
    R = float(half[stop])
    if R <= 1e-6:
        return None
    return float(math.asin(min(1.0, max(0.0, stop / R))))


def estimate_view_elevation(profile, model_type, mask=None):
    """Góc nâng camera của ẢNH (radian) — đo từ hình dạng silhouette (R7).

    Đĩa nằm ngang: silhouette CHÍNH LÀ ellipse vành, nên bề dày/bề rộng = sin(e)
    trực tiếp. Vật đứng: dùng cung ellipse ở đỉnh (`_rim_ellipse_elevation`).
    """
    max_r = float((profile or {}).get("maxR") or 0.0)
    span = float((profile or {}).get("spanRows") or 0.0)

    if model_type == "plate" and max_r > 1e-6 and span > 1e-6:
        return float(min(1.40, max(0.05, math.asin(min(1.0, span / (2.0 * max_r))))))
    if mask is not None:
        arc = _rim_ellipse_elevation(mask)
        if arc is None:
            return None
        deg = math.degrees(arc)
        # Góc > MAX_TRUSTED_ELEVATION_DEG nghĩa là silhouette KHÔNG phải một vật
        # tròn xoay (chồng bát, đống bát, vật nằm nghiêng) — xem `constants.py`.
        # Trả None để bên gọi dựng thẳng từ silhouette. Trước đây trả thẳng 77.3°
        # cho bowl-003 và `1/cos(77.3°) = 4.55` thổi chiếc bát thành cái ống
        # (H/D 2.647 so với ảnh 0.485).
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


def _deproject_rim(curve, model_type, max_r_px):
    arr = np.asarray(curve, dtype=np.float64).copy()
    n = arr.size
    if n < 8 or model_type == "plate":
        return arr, 1.0
    peak_r = float(arr.max())
    if peak_r <= 1e-6 or max_r_px <= 1e-6:
        return arr, 1.0
    near = np.nonzero(arr >= peak_r * C.RIM_TOP_KEEP)[0]
    if near.size == 0:
        return arr, 1.0
    peak = int(near.max())
    cap = n - 1 - peak
    if cap <= 1:
        return arr, 1.0
    drop = (peak_r - float(arr[-1])) / peak_r
    if drop < C.RIM_TOP_MIN_DROP:
        return arr, 1.0
    cap_frac = cap / float(n)
    if model_type not in ("bowl", "mug") and cap_frac > C.RIM_CAP_MAX_FRAC_VASE:
        return arr, 1.0
    sin_t = cap / max(1e-6, max_r_px)
    sin_t = min(C.RIM_DEPROJECT_MAX_SIN, max(C.RIM_DEPROJECT_MIN_SIN, sin_t))
    cos_t = math.sqrt(max(1e-6, 1.0 - sin_t * sin_t))
    keep = arr[:peak + 1]
    return keep, 1.0 / cos_t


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
    base_curve = _gaussian_adaptive(trimmed, C.SMOOTH_SIGMA)
    base_curve = _open_form_rim(base_curve, model_type)
    curve, height_gain = _deproject_rim(base_curve, model_type, max_r)

    # R7c: KHÔNG được "hoàn nguyên" đường cong khi `deproj_aspect < observed_aspect`.
    # `observed_aspect` đo cả cung ellipse phía trên hàng tiếp tuyến, còn `curve`
    # đã cắt đúng ở hàng đó — ngắn hơn là ĐÚNG, không phải lý do để bỏ phép cắt.
    # Bản cũ làm vậy nên giữ lại cung ellipse làm "thân", đỉnh silhouette thành
    # bán kính nhỏ nhất (bowl-004: vành còn 0.31–0.46 bán kính lớn nhất).
    # Trước đây lỗi này bị che bởi `_open_form_rim` luôn san phẳng phần đuôi;
    # R6 đã bỏ san phẳng đúng, nên phải bỏ luôn phép hoàn nguyên này.
    if curve.size < 8:
        curve = base_curve
        height_gain = 1.0

    # Hai đại lượng KHÁC NHAU, phải giữ tách bạch:
    #   * `curve` (đã cắt ở hàng tiếp tuyến) quyết định HÌNH DÁNG thân;
    #   * bề cao của CẢ silhouette (`span_rows`) quyết định kích thước thật H.
    # Dùng `curve` cho cả hai thì cung ellipse bị bỏ quên → vật thấp đi.
    rim_frac = (curve.size - 1) / max(1, span_rows)
    photo_aspect = span_rows / max(1e-6, max_r * 2.0)
    deproj_aspect = photo_aspect * height_gain

    def sample_curve(t):
        pos = t * (curve.size - 1)
        i0 = int(math.floor(pos))
        i1 = min(curve.size - 1, i0 + 1)
        f = pos - i0
        return float(curve[i0] * (1 - f) + curve[i1] * f)

    # R7: silhouette là HÌNH CHIẾU trực giao dưới góc nâng e. Với vật tròn xoay,
    # bề cao biểu kiến = H·cos e + (R_rim + R_foot)·sin e — chú ý KHÔNG có ½:
    # vành trên lùi về sau R_rim·sin e VÀ đáy dưới tiến ra trước R_foot·sin e,
    # hai phần nằm về hai phía nên cộng đủ, không lấy trung bình.
    #     H/D = (A − (rim+foot)·sin e) / cos e
    # Kiểm chứng số: bowl-005 A=0.739, e=13.2°, rim=0.30, foot=0.26 → H/D=0.629;
    # dựng mesh rồi chiếu lại ở e được 0.665 so với ảnh 0.735 (2 chỗ làm tròn
    # của `rim`/`foot` đo từ mask). Bản dùng ½ cho 0.694 → mesh chiếu ra 0.809,
    # sai 10.1%.
    core_width_px = max_r * 2.0
    elevation = float(elevation or 0.0)
    if aspect_ratio and aspect_ratio > 0:
        desired_aspect = float(aspect_ratio)
    elif elevation > 1e-3:
        rim_ratio = float(profile.get("rimRatio") or 0.0)
        foot_frac = float(foot_r) / max(1e-6, max_r)
        apparent = (rim_ratio + foot_frac) * math.sin(elevation)
        desired_aspect = max(observed_aspect * 0.35,
                             (photo_aspect - apparent) / max(1e-6, math.cos(elevation)))
    else:
        desired_aspect = max(deproj_aspect, observed_aspect)

    raw_height_units = desired_aspect * core_width_px * scene_scale

    handle_meta = None
    if model_type == "mug":
        hole = detect_handle_hole(mask, max(mask.shape))
        if hole["box"]:
            hb = hole["box"]
            axis_px = profile["axis"]
            outward = 1 if (hb["minX"] + hb["maxX"]) > 2 * axis_px else -1
            max_reach_px = 0
            for y in range(hb["minY"], hb["maxY"] + 1):
                if outward > 0:
                    xs = np.nonzero(mask[y, int(axis_px) + 1:])[0]
                    if xs.size:
                        max_reach_px = max(max_reach_px, int(xs.max()) + 1)
                else:
                    xs = np.nonzero(mask[y, :int(axis_px)])[0]
                    if xs.size:
                        max_reach_px = max(max_reach_px, int(axis_px) - int(xs.min()))
            reach_over_r = max_reach_px / max(1e-6, max_r)
            hole_mid_y = (hb["minY"] + hb["maxY"]) / 2.0
            handle_meta = {
                "outward": outward,
                "reachRatio": min(2.5, max(1.1, reach_over_r)),
                "attachY": max(0.15, min(0.90, (profile["rowStart"] - hole_mid_y)
                                        / max(1e-6, float(span_rows)))),
                "holeHeight": (hb["maxY"] - hb["minY"] + 1) / max(1e-6, float(span_rows)),
            }

    scene_fit = 0.92
    scene_budget = (4.2 if model_type == "plate" else 3.3) * scene_fit
    handle_half_width = C.SILHOUETTE_MAX_RADIUS * (
        max(1.0, handle_meta["reachRatio"]) if handle_meta else 1.0
    )
    fit_scale = min(1.0, scene_budget / max(1e-6, max(raw_height_units, handle_half_width * 2.0)))
    height_units = raw_height_units * fit_scale

    outer = []
    for i in range(num_samples + 1):
        t = i / num_samples
        outer.append({
            "y": t * height_units,
            "r": sample_curve(t) * scene_scale * fit_scale,
        })

    spec = PROFILE_SPEC.get(model_type) or PROFILE_SPEC["vase"]
    closed = build_closed_profile_from_outer(outer, {
        "model_type": model_type,
        "height": height_units,
        "max_radius": C.SILHOUETTE_MAX_RADIUS * fit_scale,
        "thickness_ratio": spec["thickness_ratio"],
        "foot_ratio": spec["foot_ratio"],
        "foot_height_ratio": spec["foot_height_ratio"],
        "rim_round_ratio": spec["rim_round_ratio"],
        "foot_radius": foot_r * scene_scale * fit_scale,
        "outer_samples": num_samples,
        "rim_segments": 8,
    })

    bottom_y = -height_units / 2.0
    points = [
        {"x": round(p["x"], 4), "y": round(p["y"] + bottom_y, 4)}
        for p in closed["points"]
    ]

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
    })

    return {
        "points": points,
        "outerProfile": outer_profile,
        "meta": meta,
        "profileSpace": "absolute",
    }
