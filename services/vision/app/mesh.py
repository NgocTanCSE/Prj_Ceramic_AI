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

import numpy as np
import trimesh

from . import archetype
from . import constants as C


def _polygon_from_points(points):
    return np.array([[max(0.0, float(p["x"])), float(p["y"])] for p in points], dtype=np.float64)


def _revolve(points, sections):
    poly = _polygon_from_points(points)
    if len(poly) < 3:
        return None, poly
    mesh = trimesh.creation.revolve(poly, sections=sections, cap=False)
    if mesh is None or len(mesh.vertices) == 0:
        return None, poly
    return mesh, poly


def _smoothstep(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3.0 - 2.0 * x)


def _modulation_curve(theta, modulation):
    if not modulation or modulation.get("source") == "none":
        return np.ones_like(theta)
    series = modulation.get("harmonics") or []
    if series:
        out = np.ones_like(theta)
        for term in series:
            k = int(term.get("k") or 0)
            if k <= 0:
                continue
            out = out + float(term["amplitude"]) * np.cos(k * theta + float(term["phase"]))
        return out
    k = int(modulation.get("k") or 0)
    if k <= 0:
        return np.ones_like(theta)
    amp = float(modulation["amplitude"])
    phase = float(modulation["phase"])
    return 1.0 + amp * np.cos(k * theta + phase)


def apply_modulation(mesh, points, modulation):
    if not modulation or modulation.get("source") == "none":
        return mesh
    if not modulation.get("k") and not modulation.get("harmonics"):
        return mesh
    poly = _polygon_from_points(points)
    y_min = float(poly[:, 1].min())
    y_max = float(poly[:, 1].max())
    span = max(1e-6, y_max - y_min)

    verts = mesh.vertices.copy()
    x = verts[:, 0]
    y = verts[:, 1]
    z = verts[:, 2]
    theta = np.arctan2(y, x)
    radius = np.hypot(x, y)
    height_t = (z - y_min) / span
    weight = np.clip(
        np.vectorize(_smoothstep)(np.clip((height_t - 0.25) / 0.60, 0.0, 1.0)), 0.0, 1.0
    )
    factor = 1.0 + weight * (_modulation_curve(theta, modulation) - 1.0)
    scale = np.where(radius > 1e-6, factor, 1.0)
    verts[:, 0] = x * scale
    verts[:, 1] = y * scale
    return trimesh.Trimesh(vertices=verts, faces=mesh.faces.copy(), process=True)


def build_handle_sweep(handle, height_units, max_radius, radius_at=None):
    path = handle.get("path")
    if isinstance(path, (list, tuple)) and len(path) >= 2:
        return _build_handle_path_sweep(handle, path, height_units)
    reach = max(1.12, min(2.30, float(handle.get("reach") or 1.35)))
    attach_y_ratio = float(handle.get("attachY") if handle.get("attachY") is not None else 0.55)
    attach_y_ratio = max(0.28, min(0.82, attach_y_ratio))
    hole_height = max(0.16, min(0.72, float(handle.get("holeHeight") or 0.40)))
    side = -1.0 if handle.get("side") == "left" else 1.0

    cy = -height_units / 2.0 + attach_y_ratio * height_units
    half_h = max(height_units * 0.16, min(height_units * 0.44, height_units * hole_height * 0.62))
    bottom_limit = -height_units / 2.0 + max_radius * 0.10
    top_limit = height_units / 2.0 - max_radius * 0.10
    cy = max(bottom_limit + half_h, min(top_limit - half_h, cy))

    segments = 64
    tube_segments = 14

    tube_base = max_radius * 0.100
    y_bottom = cy - half_h
    y_top = cy + half_h
    if radius_at is not None:
        r_bottom = float(radius_at(y_bottom))
        r_top = float(radius_at(y_top))
    else:
        r_bottom = r_top = max_radius * 0.72
    x_bottom = max(max_radius * 0.32, r_bottom - tube_base * 0.30)
    x_top = max(max_radius * 0.32, r_top - tube_base * 0.30)

    # R9: `reach` là bán kính NGOÀI CÙNG của quai đo từ ảnh (khoảng cách xa nhất
    # tính từ trục, chia cho bán kính thân). Ống quai có bán kính `tube_r` nên
    # tâm phải lùi vào đúng `tube_base` — nếu không mép ngoài thành reach+tube
    # (mug-001: quai đo 1.606·R nhưng mesh ra 1.675·R, và `shape_check` thấy
    # mô hình rộng hơn ảnh ~8% vì quai là phần rộng nhất).
    outer_r = max_radius * reach - tube_base
    bulge = max(0.0, outer_r - max(x_bottom, x_top))

    t = np.linspace(0.0, 1.0, segments)
    ys = y_bottom + (y_top - y_bottom) * t
    xs = x_bottom + (x_top - x_bottom) * t + bulge * np.sin(np.pi * t)
    centres = np.stack([
        side * xs,
        np.zeros_like(t),
        ys,
    ], axis=1)
    tube_r = tube_base * (1.0 + 0.20 * np.sin(np.pi * t))

    ring = np.linspace(0.0, 2.0 * math.pi, tube_segments, endpoint=False)
    verts = []
    for i, c in enumerate(centres):
        a = centres[max(0, i - 1)]
        b = centres[min(len(centres) - 1, i + 1)]
        tangent = b - a
        norm = np.linalg.norm(tangent)
        tangent = tangent / norm if norm > 1e-9 else np.array([0.0, 1.0, 0.0])
        ref = np.array([0.0, 1.0, 0.0])
        if abs(float(np.dot(tangent, ref))) > 0.9:
            ref = np.array([1.0, 0.0, 0.0])
        n1 = np.cross(tangent, ref)
        n1 = n1 / max(1e-9, float(np.linalg.norm(n1)))
        n2 = np.cross(tangent, n1)
        tr = float(tube_r[i])
        for ang in ring:
            verts.append(c + tr * (math.cos(ang) * n1 + math.sin(ang) * n2))

    faces = []
    for i in range(segments - 1):
        for j in range(tube_segments):
            a = i * tube_segments + j
            b = i * tube_segments + (j + 1) % tube_segments
            c = (i + 1) * tube_segments + j
            d = (i + 1) * tube_segments + (j + 1) % tube_segments
            faces.append([a, b, d])
            faces.append([a, d, c])

    start_center = len(verts)
    verts.append(centres[0])
    end_center = len(verts)
    verts.append(centres[-1])
    last = (segments - 1) * tube_segments
    for j in range(tube_segments):
        faces.append([start_center, (j + 1) % tube_segments, j])
        faces.append([end_center, last + j, last + (j + 1) % tube_segments])

    handle_mesh = trimesh.Trimesh(vertices=np.asarray(verts), faces=np.asarray(faces), process=True)
    handle_mesh.fix_normals()
    return handle_mesh


def _sweep_tube(centres, tube_r, tube_segments=14):
    segments = len(centres)
    ring = np.linspace(0.0, 2.0 * math.pi, tube_segments, endpoint=False)
    verts = []
    for i, c in enumerate(centres):
        a = centres[max(0, i - 1)]
        b = centres[min(len(centres) - 1, i + 1)]
        tangent = b - a
        norm = np.linalg.norm(tangent)
        tangent = tangent / norm if norm > 1e-9 else np.array([0.0, 1.0, 0.0])
        ref = np.array([0.0, 1.0, 0.0])
        if abs(float(np.dot(tangent, ref))) > 0.9:
            ref = np.array([1.0, 0.0, 0.0])
        n1 = np.cross(tangent, ref)
        n1 = n1 / max(1e-9, float(np.linalg.norm(n1)))
        n2 = np.cross(tangent, n1)
        tr = float(tube_r[i])
        for ang in ring:
            verts.append(c + tr * (math.cos(ang) * n1 + math.sin(ang) * n2))

    faces = []
    for i in range(segments - 1):
        for j in range(tube_segments):
            a = i * tube_segments + j
            b = i * tube_segments + (j + 1) % tube_segments
            c = (i + 1) * tube_segments + j
            d = (i + 1) * tube_segments + (j + 1) % tube_segments
            faces.append([a, b, d])
            faces.append([a, d, c])

    start_center = len(verts)
    verts.append(centres[0])
    end_center = len(verts)
    verts.append(centres[-1])
    last = (segments - 1) * tube_segments
    for j in range(tube_segments):
        faces.append([start_center, (j + 1) % tube_segments, j])
        faces.append([end_center, last + j, last + (j + 1) % tube_segments])

    handle_mesh = trimesh.Trimesh(vertices=np.asarray(verts), faces=np.asarray(faces), process=True)
    handle_mesh.fix_normals()
    return handle_mesh


def _build_handle_path_sweep(handle, path, height_units):
    """Sweep ống quai theo đường tâm đo từ silhouette (polyline mượt PCHIP).

    `path` là danh sách có thứ tự (đáy→đỉnh, có thể móc ngược ở đầu bám thân);
    tham số nội suy là độ dài cung nên không cần t đơn điệu.
    """
    side = -1.0 if handle.get("side") == "left" else 1.0
    bottom = -height_units / 2.0
    rows = []
    for p in path:
        try:
            t = float(p["t"])
            x = float(p["x"])
            r = float(p["r"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (math.isfinite(t) and math.isfinite(x) and math.isfinite(r)):
            continue
        rows.append((
            side * max(1e-4, x),
            bottom + max(0.0, min(1.0, t)) * height_units,
            max(1e-4, r),
        ))
    if len(rows) < 2:
        return None
    control = []
    acc = 0.0
    for i, row in enumerate(rows):
        if i > 0:
            prev = rows[i - 1]
            dist = math.sqrt((row[0] - prev[0]) ** 2 + (row[1] - prev[1]) ** 2)
            if dist < 1e-7:
                continue
            acc += dist
        control.append((acc, row[0], row[1], row[2]))
    if len(control) < 2:
        return None
    us = [c[0] for c in control]
    xs = [c[1] for c in control]
    ys = [c[2] for c in control]
    rs = [c[3] for c in control]
    ms_x = archetype.pchip_slopes(us, xs)
    ms_y = archetype.pchip_slopes(us, ys)
    ms_r = archetype.pchip_slopes(us, rs)
    total = us[-1]
    segments = max(32, min(160, int(math.ceil(total * 28.0)) + 24))
    sample_us = np.linspace(0.0, total, segments)
    centres = []
    tube_r = []
    for u in sample_us:
        x = archetype.eval_pchip(us, xs, ms_x, float(u))
        y = archetype.eval_pchip(us, ys, ms_y, float(u))
        r = max(1e-4, archetype.eval_pchip(us, rs, ms_r, float(u)))
        centres.append(np.array([x, 0.0, y]))
        tube_r.append(r)
    return _sweep_tube(centres, tube_r, 24)


def _smooth_1d(arr, sigma):
    if sigma <= 1e-6 or len(arr) < 3:
        return arr.copy()
    rad = max(1, int(math.ceil(sigma * 2.5)))
    k = np.exp(-0.5 * (np.arange(-rad, rad + 1) / sigma) ** 2)
    k /= k.sum()
    return np.convolve(np.pad(arr, rad, mode="edge"), k, mode="valid")


def _handle_tube_from_mask(crop, info):
    """R48: ống quai tròn trơn dựng từ TRỤC GIỮA (skeleton) + bề dày (DT) của
    silhouette quai, thay cho marching-cubes đùn mask (bề mặt còn sần/gợn theo
    biên mask 256px). Trục giữa và bán kính được làm trơn theo chiều dài cung,
    tiết diện tròn đều; đầu ống kéo lún vào thân nên không lộ mặt cắt."""
    try:
        import cv2
        from skimage.morphology import skeletonize
    except Exception:
        return None
    mask_u8 = (np.asarray(crop) > 0).astype(np.uint8)
    if mask_u8.ndim != 2 or int(mask_u8.sum()) < 16:
        return None
    up = 4
    small = mask_u8.astype(np.float32)
    big = cv2.resize(small, (mask_u8.shape[1] * up, mask_u8.shape[0] * up),
                     interpolation=cv2.INTER_CUBIC)
    big = cv2.GaussianBlur(big, (0, 0), 1.0 * up)
    binary = big > 0.5
    if int(binary.sum()) < 16:
        return None
    dt = cv2.distanceTransform(binary.astype(np.uint8), cv2.DIST_L2, 5) / float(up)
    skel = skeletonize(binary)
    ys, xs = np.nonzero(skel)
    if xs.size < 6:
        return None
    # R48: bỏ nhánh/gai mảnh (vệt mép thân còn sót trong mask quai, vd mug-005)
    # trước khi tìm đường trục: chỉ giữ skeleton có bán kính DT ≥ 0.5 trung vị.
    rv = dt[ys, xs]
    thr = max(1.2, 0.5 * float(np.median(rv)))
    keep = rv >= thr
    ys = ys[keep]
    xs = xs[keep]
    if xs.size < 6:
        return None
    all_pts = {(int(x), int(y)) for x, y in zip(xs, ys)}
    # chọn component skeleton lớn nhất (quai chính)
    seen_comp = set()
    best_comp = []
    for p0 in all_pts:
        if p0 in seen_comp:
            continue
        stack = [p0]
        seen_comp.add(p0)
        comp = []
        while stack:
            p = stack.pop()
            comp.append(p)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    q = (p[0] + dx, p[1] + dy)
                    if q in all_pts and q not in seen_comp:
                        seen_comp.add(q)
                        stack.append(q)
        if len(comp) > len(best_comp):
            best_comp = comp
    if len(best_comp) < 6:
        return None
    # --- tìm đường trục dài nhất trên đồ thị 8-láng-giềng của skeleton ---
    pts = set(best_comp)
    def neighbors(p):
        x, y = p
        out = []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                q = (x + dx, y + dy)
                if q in pts:
                    out.append(q)
        return out
    def bfs(start):
        from collections import deque
        prev = {start: None}
        dist = {start: 0.0}
        dq = deque([start])
        far = start
        while dq:
            p = dq.popleft()
            if dist[p] > dist[far]:
                far = p
            for q in neighbors(p):
                if q in dist:
                    continue
                step = 1.41421356 if (q[0] != p[0] and q[1] != p[1]) else 1.0
                dist[q] = dist[p] + step
                prev[q] = p
                dq.append(q)
        return far, prev
    start = next(iter(pts))
    a, _ = bfs(start)
    b, prev = bfs(a)
    path_px = []
    cur = b
    seen = set()
    while cur is not None and cur not in seen:
        seen.add(cur)
        path_px.append(cur)
        cur = prev.get(cur)
    if len(path_px) < 6:
        return None
    path_px.reverse()
    # --- toạ độ mask gốc + bán kính DT ---
    px = np.array([p[0] / float(up) for p in path_px], dtype=np.float64)
    py = np.array([p[1] / float(up) for p in path_px], dtype=np.float64)
    rr = np.array([dt[int(round(p[1])), int(round(p[0]))] for p in path_px], dtype=np.float64)
    rr = np.maximum(rr, 0.6)
    # --- làm trơn trục + bán kính theo chiều dài cung (đơn vị mask px) ---
    seg = np.hypot(np.diff(px), np.diff(py))
    s = np.concatenate([[0.0], np.cumsum(seg)])
    total = float(s[-1])
    if total <= 1e-3:
        return None
    n_st = max(36, min(120, int(round(total * 3.0))))
    su = np.linspace(0.0, total, n_st)
    px = np.interp(su, s, px)
    py = np.interp(su, s, py)
    rr = np.interp(su, s, rr)
    step_px = total / max(1, n_st - 1)
    sig_path = 2.0 / max(1e-6, step_px)   # ≈2.0px mask dọc trục
    sig_r = 1.8 / max(1e-6, step_px)
    px = _smooth_1d(px, sig_path)
    py = _smooth_1d(py, sig_path)
    rr = np.maximum(0.5, _smooth_1d(rr, sig_r))
    # R48: kiểm tra ống trục-giữa tái tạo đúng silhouette mask trước khi kéo
    # đầu vào thân (IoU + sai lệch biên ngoài theo hàng). Lệch nhiều (mask có
    # móc/dị dạng như mug-005) → trả None để rơi về marching-cubes R43.
    # R49: kiểm tra trên bán kính DT gốc (trước khi kẹp) — kẹp bán kính là bước
    # làm mượt thị giác, làm lệch IoU xuống dưới ngưỡng oan cho quai tốt
    # (mug-006: IoU 0.809 → 0.790 khi kẹp, prof_err vẫn 0.08) và đẩy nó về
    # marching-cubes gợn.
    recon = np.zeros((mask_u8.shape[0] * up, mask_u8.shape[1] * up), dtype=np.uint8)
    for _i in range(len(px)):
        cv2.circle(recon, (int(round(px[_i] * up)), int(round(py[_i] * up))),
                   max(1, int(round(rr[_i] * up))), 1, thickness=-1)
    recon_b = recon.astype(bool)
    inter = int((recon_b & binary).sum())
    union = int((recon_b | binary).sum())
    iou = float(inter) / max(1, union)
    out_s = 1.0 if float(info.get("outward", 1.0)) >= 0 else -1.0
    pm = []
    pr = []
    for rrow in range(binary.shape[0]):
        cm = np.nonzero(binary[rrow])[0]
        cr = np.nonzero(recon_b[rrow])[0]
        if cm.size == 0:
            pm.append(np.nan)
        else:
            pm.append(float(cm.max()) if out_s > 0 else float(cm.min()))
        if cr.size == 0:
            pr.append(np.nan)
        else:
            pr.append(float(cr.max()) if out_s > 0 else float(cr.min()))
    pm = np.asarray(pm, dtype=np.float64)
    pr = np.asarray(pr, dtype=np.float64)
    valid = ~np.isnan(pm) & ~np.isnan(pr)
    prof_err = 9.9
    if valid.any():
        extent_px = max(1.0, float(np.max(pm[valid]) - np.min(pm[valid])))
        prof_err = float(np.max(np.abs(pm[valid] - pr[valid]))) / extent_px
    if iou < 0.80 or prof_err > 0.22:
        return None
    # R49: đầu skeleton nằm ở góc lòng/root – DT nhỏ đi ~50% (3.3px so 6.3px
    # giữa quai) nên ống bị THẮT CỔ ở khớp, còn khúc uốn ở đầu bị phình như
    # "cục". Kẹp bán kính ống quanh trung vị thật (≥0.92r, ≤1.12r) rồi làm
    # trơn nhẹ → ống đều, khớp dày như ảnh.
    r_ref = float(np.median(rr))
    rr = np.clip(rr, 0.92 * r_ref, 1.12 * r_ref)
    rr = _smooth_1d(rr, sig_r)
    # R49: cắt đoạn đuôi skeleton bị mảnh/cụt ở hai đầu (arc ~0.8r) rồi nối
    # vào thân bằng Bezier từ điểm M trên vòng quai (đã đủ dày) chui ngang
    # vào thân. Trước R48c nối từ chính endpoint với tiếp tuyến hướng lên →
    # Bezier vòng xuống dưới rồi mới lên, tạo cục lồi trong lòng quai.
    outward = 1.0 if float(info.get("outward", 1.0)) >= 0 else -1.0
    inw = np.array([-outward, 0.0])

    def _trim_and_extend(px_arr, py_arr, at_start):
        seg_t = np.hypot(np.diff(px_arr), np.diff(py_arr))
        s_t = np.concatenate([[0.0], np.cumsum(seg_t)])
        tot = float(s_t[-1])
        trim_len = min(0.45 * tot, 0.8 * r_ref)
        # điểm M trên trục, cách đầu một đoạn trim_len
        m_s = trim_len if at_start else tot - trim_len
        M = np.array([float(np.interp(m_s, s_t, px_arr)),
                      float(np.interp(m_s, s_t, py_arr))])
        if at_start:
            j = int(np.searchsorted(s_t, min(tot, m_s + 1.2 * r_ref)))
            j = min(max(j, 1), len(px_arr) - 1)
            tM = np.array([px_arr[j] - px_arr[0], py_arr[j] - py_arr[0]])
        else:
            j = int(np.searchsorted(s_t, max(0.0, m_s - 1.2 * r_ref))) - 1
            j = max(0, min(j, len(px_arr) - 2))
            tM = np.array([px_arr[-1] - px_arr[j], py_arr[-1] - py_arr[j]])
        tn = float(np.linalg.norm(tM))
        tM = tM / tn if tn > 1e-6 else np.array([outward, 0.0])
        # A: tâm ống nằm hẳn trong thân, ngang theo phương bán kính
        ext_len = r_ref + 10.0
        A = M + inw * ext_len
        # Bezier bậc 3: tại A tiếp tuyến hướng RA (outward), tại M tiếp tuyến
        # trùng hướng đi của trục quai (tM) → khớp trơn, không gấp khúc.
        L = float(np.linalg.norm(M - A))
        n_ext = max(4, int(round((L + 2.0 * r_ref) / max(1e-6, step_px))))
        if at_start:
            # đi từ A (trong thân) → M (ra quai)
            P0, P3 = A, M
            P1 = A + (M - A) * 0.35 + np.array([outward, 0.0]) * (0.15 * L)
            P2 = M - tM * (0.45 * L)
            ss = np.linspace(0.0, 1.0, n_ext + 1)[:-1]
        else:
            # đi từ M (từ quai) → A (chui vào thân)
            P0, P3 = M, A
            P1 = M + tM * (0.45 * L)
            P2 = A + (M - A) * 0.35 - np.array([outward, 0.0]) * (0.15 * L)
            ss = np.linspace(0.0, 1.0, n_ext + 1)[1:]
        ex = ((1-ss)**3)*P0[0] + 3*((1-ss)**2)*ss*P1[0] + 3*(1-ss)*(ss**2)*P2[0] + (ss**3)*P3[0]
        ey = ((1-ss)**3)*P0[1] + 3*((1-ss)**2)*ss*P1[1] + 3*(1-ss)*(ss**2)*P2[1] + (ss**3)*P3[1]
        return ex, ey, M, trim_len

    # cắt hai đầu trục theo arc-length rồi nối Bezier vào thân
    ex_s, ey_s, M_s, trim_s = _trim_and_extend(px, py, True)
    ex_e, ey_e, M_e, trim_e = _trim_and_extend(px, py, False)
    seg_c = np.hypot(np.diff(px), np.diff(py))
    s_c = np.concatenate([[0.0], np.cumsum(seg_c)])
    mid = (s_c >= trim_s) & (s_c <= s_c[-1] - trim_e)
    px = np.concatenate([ex_s, px[mid], ex_e])
    py = np.concatenate([ey_s, py[mid], ey_e])
    rr = np.concatenate([np.full(len(ex_s), r_ref),
                         np.interp(s_c[mid], s_c, rr),
                         np.full(len(ex_e), r_ref)])
    px, py, rr = px, py, rr
    _handle_tube_from_mask.last_metrics = (round(iou, 3), round(prof_err, 3))
    # R48c: resample đều + làm trơn nhẹ TOÀN bộ trục (kể cả đoạn nối) để bán
    # kính/tiếp tuyến biến đổi liên tục tại khớp quai–thân, không tạo nếp gấp.
    seg2 = np.hypot(np.diff(px), np.diff(py))
    s2 = np.concatenate([[0.0], np.cumsum(seg2)])
    tot2 = float(s2[-1])
    if tot2 > 1e-3:
        n2 = max(48, min(280, int(round(tot2 * 3.0))))
        su2 = np.linspace(0.0, tot2, n2)
        px = np.interp(su2, s2, px)
        py = np.interp(su2, s2, py)
        rr = np.interp(su2, s2, rr)
        step2 = tot2 / max(1, n2 - 1)
        px = _smooth_1d(px, 1.0 / max(1e-6, step2))
        py = _smooth_1d(py, 1.0 / max(1e-6, step2))
        rr = np.maximum(0.5, _smooth_1d(rr, 1.0 / max(1e-6, step2)))
        rr = np.clip(rr, 0.92 * r_ref, 1.12 * r_ref)
    # R49: tỉ lệ bán kính nhỏ/lớn dọc trục ống (guard chống thắt cổ ở khớp;
    # R48 trước sửa: 3.3/6.8 ≈ 0.49).
    _handle_tube_from_mask.last_radius_ratio = float(
        np.percentile(rr, 7) / max(1e-9, np.percentile(rr, 93))
    )
    # --- dựng ống tròn trong toạ độ mask-pixel rồi map sang world ---
    n = len(px)
    tangent = np.stack([np.gradient(px), np.gradient(py)], axis=1)
    tn = np.linalg.norm(tangent, axis=1, keepdims=True)
    tangent = tangent / np.maximum(tn, 1e-9)
    normal = np.stack([-tangent[:, 1], tangent[:, 0]], axis=1)
    ring = 40
    ang = np.linspace(0.0, 2.0 * math.pi, ring, endpoint=False)
    x_mask0 = float(info["x0"])
    y_mask0 = float(info["y0"])
    outward_f = float(info["outward"])
    axis = float(info["axis"])
    scale = float(info["scale"])
    row_start = float(info["rowStart"])
    cut_bot = float(info["cutBot"])
    curve_len = max(1.0, float(info["curveLen"]) - 1.0)
    height_units = float(info["heightUnits"])
    bottom = float(info["bottom"])
    elev_rad = float(info.get("elevationRad") or 0.0)
    tan_e = math.tan(elev_rad)
    verts = np.empty((n * ring, 3), dtype=np.float64)
    for i in range(n):
        for j in range(ring):
            off_n = rr[i] * math.cos(float(ang[j]))
            depth_px = rr[i] * math.sin(float(ang[j]))
            xm = px[i] + off_n * normal[i, 0]
            ym = py[i] + off_n * normal[i, 1]
            row = y_mask0 + ym
            t = np.clip(((row_start - row) - cut_bot) / curve_len, 0.0, 1.0)
            radial_world = (x_mask0 + xm - axis) * scale
            depth_world = depth_px * scale
            height_world = bottom + float(t) * height_units
            height_world -= depth_world * tan_e
            verts[i * ring + j] = [radial_world, depth_world, height_world]
    faces = []
    for i in range(n - 1):
        for j in range(ring):
            a0 = i * ring + j
            b0 = i * ring + (j + 1) % ring
            c0 = (i + 1) * ring + j
            d0 = (i + 1) * ring + (j + 1) % ring
            faces.append([a0, b0, d0])
            faces.append([a0, d0, c0])
    # hai nắp phẳng (lún trong thân): tâm nắp + fan
    cap0 = len(verts)
    verts = np.vstack([verts, np.array([px[0], 0.0, 0.0])])
    # tâm nắp lấy trung bình vòng đầu/cuối theo world
    def cap_center(idx0):
        vv = verts[idx0 * ring:(idx0 + 1) * ring]
        # tâm trục = trung bình + bù? dùng trung bình vòng (nằm trên trục ống)
        return vv.mean(axis=0)
    verts[cap0] = cap_center(0)
    cap1 = len(verts)
    verts = np.vstack([verts, cap_center(n - 1).reshape(1, 3)])
    for j in range(ring):
        faces.append([cap0, (j + 1) % ring, j])
        last = (n - 1) * ring
        faces.append([cap1, last + j, last + (j + 1) % ring])
    try:
        mesh = trimesh.Trimesh(vertices=verts, faces=np.asarray(faces, dtype=np.int64), process=True)
        if not mesh.is_watertight:
            trimesh.repair.fill_holes(mesh)
        mesh.fix_normals()
        return mesh
    except Exception:
        return None


def build_handle_from_silhouette(info):
    """Dựng quai 3D từ CHÍNH silhouette 2D của quai trong ảnh (R43).

    Vì sao: ống sweep quanh đường tâm đo từ lòng lỗ chỉ ra dạng C/D generic,
    không khớp hình quai thật (mug-001/003 lệch profile nhô tới 0.55–0.78;
    mug-005 quai góc cạnh/trang trí bị thay bằng quai tròn). Ở đây lấy mask
    2D phần quai nhô khỏi thân, dựng khối đùn có cạnh bo tròn (marching cubes
    trên signed-distance) rồi map về đúng toạ độ thân (x bán kính, y độ sâu,
    z chiều cao) trước `_to_y_up`.
    """
    if not info:
        return None
    crop = np.asarray(info.get("mask"), dtype=np.uint8)
    if crop.ndim != 2 or int(crop.sum()) < 16:
        return None
    # R48: ưu tiên ống quai tròn trơn từ trục giữa + bề dày mask; nếu lỗi thì
    # quay về marching-cubes R43 bên dưới.
    tube_mesh = _handle_tube_from_mask(crop, info)
    if tube_mesh is not None:
        return tube_mesh
    try:
        import cv2
        from skimage import measure as sk_measure
    except Exception:
        return None
    up = 2
    big = cv2.resize(crop.astype(np.float32), (crop.shape[1] * up, crop.shape[0] * up),
                     interpolation=cv2.INTER_LINEAR)
    binary = (big > 0.45).astype(np.uint8)
    pad = 4
    padded = np.pad(binary, pad, mode="constant", constant_values=0)
    dt_in = cv2.distanceTransform(padded, cv2.DIST_L2, 5)
    dt_out = cv2.distanceTransform(1 - padded, cv2.DIST_L2, 5)
    signed = (dt_in - dt_out) / float(up)  # signed distance in original mask px
    # R43: mask 256px có bậc thang 1px → đùn thẳng sẽ thành quai răng cưa.
    # R47: σ=1.8 + Taubin 25 vẫn còn mặt quai sần/lồi lõm (mug-001 bị "chưa
    # mịn"): biên mask quai 256px gợn 1–2px theo hàng nên đùn ra thành gợn
    # ngang. Tăng làm trơn trường khoảng cách (σ=2.8px mask ≈ 0.55 bề dày ống)
    # và Taubin 80 vòng — vẫn giữ silhouette/lỗ quai (detail_check ≤0.32).
    signed = cv2.GaussianBlur(signed.astype(np.float32), (0, 0), 2.0)
    # Bán kính bo = nửa bề dày LỚN NHẤT thật của mask quai (max signed distance).
    # Nếu lấy tubeRadiusPx đoạn giữa nhỏ hơn bề dày góc/khuỷu thì phần dày hơn
    # sẽ kéo dài tới biên hộp z và hở mesh; lấy max(signed) bảo đảm mặt kín.
    r_px = max(1.5, float(signed.max()) + 0.35)
    zmax_px = r_px + 1.2
    nz = max(5, int(round(2.0 * zmax_px * up)) + 1)
    z_vals = (np.arange(nz, dtype=np.float32) - (nz - 1) / 2.0) / float(up)
    hh, ww = padded.shape
    vol = np.empty((hh, ww, nz), dtype=np.float32)
    for k, z in enumerate(z_vals):
        if abs(float(z)) >= r_px:
            vol[:, :, k] = signed - r_px - 0.05
        else:
            erode = r_px - math.sqrt(max(0.0, r_px * r_px - float(z) * float(z)))
            vol[:, :, k] = signed - erode
    if float(vol.max()) <= 0.0:
        return None
    verts, faces, _normals, _values = sk_measure.marching_cubes(vol, level=0.0)
    # verts là index lưới (spacing 1): trục 0 = hàng, 1 = cột, 2 = lớp z
    col0 = (verts[:, 1] - pad + 0.5) / float(up) - 0.5
    row0 = (verts[:, 0] - pad + 0.5) / float(up) - 0.5
    depth_px = (verts[:, 2] - (nz - 1) / 2.0) / float(up)
    x_mask = float(info["x0"]) + col0
    y_mask = float(info["y0"]) + row0
    outward = float(info["outward"])
    axis = float(info["axis"])
    scale = float(info["scale"])
    radial_world = (x_mask - axis) * scale
    depth_world = depth_px * scale
    row_start = float(info["rowStart"])
    cut_bot = float(info["cutBot"])
    curve_len = max(1.0, float(info["curveLen"]) - 1.0)
    t = np.clip(((row_start - y_mask) - cut_bot) / curve_len, 0.0, 1.0)
    height_world = float(info["bottom"]) + t * float(info["heightUnits"])
    # Bù độ sâu khi chiếu ở góc nâng e: screen S = y·cos e − z·sin e (z_world
    # = -pre_y); muốn silhouette chiếu của quai trùng mask 2D thì trừ
    # depth_world·tan(e) để độ dày đùn không làm quai cao/thấp thêm vài hàng.
    elev_rad = float(info.get("elevationRad") or 0.0)
    height_world = height_world - depth_world * math.tan(elev_rad)
    pre = np.stack([radial_world, depth_world, height_world], axis=1)
    mesh = trimesh.Trimesh(vertices=pre, faces=np.asarray(faces, dtype=np.int64), process=True)
    # marching cubes có thể sinh mẩu rời nhỏ ở biên lưới (level trùng 0) — chỉ
    # giữ component chính (quai); nếu vẫn hở thì lấp lỗ để GLB watertight.
    try:
        parts = mesh.split(only_watertight=False)
        if len(parts) > 1:
            mesh = max(parts, key=lambda c: len(c.faces))
        if not mesh.is_watertight:
            trimesh.repair.fill_holes(mesh)
            trimesh.repair.fix_normals(mesh)
        else:
            mesh.fix_normals()
        try:
            trimesh.smoothing.filter_taubin(mesh, lamb=0.45, nu=0.47, iterations=160)
            if not mesh.is_watertight:
                trimesh.repair.fill_holes(mesh)
            mesh.fix_normals()
        except Exception:
            pass
    except Exception:
        pass
    return mesh


def _to_y_up(mesh):
    rot = trimesh.transformations.rotation_matrix(-math.pi / 2.0, [1.0, 0.0, 0.0])
    mesh.apply_transform(rot)
    return mesh


def apply_plan_outline(mesh, points, outline, strength=1.0):
    """Ép bán kính theo góc của mesh thành ĐƯỜNG VIỀN ĐO TỪ ẢNH.

    Vì sao cần: `trimesh.creation.revolve` chỉ sinh được vật TRÒN XOAY. Đĩa
    vuông, đĩa mép sóng, đĩa lá không tròn xoay — đường viền mặt bằng của chúng
    là dữ liệu 2D duy nhất mà ảnh cho biết đầy đủ. Trước đây dữ liệu này bị nén
    thành 4 hài Fourier biên độ ≤0.08 nên mọi đĩa đều ra tròn; đo plan-IoU:
    plate-004 = 0.576, plate-002 = 0.742 dù người dùng thấy khác hẳn.

    Hệ toạ độ: `outline["radii"]` đo từ **+x của ảnh** (y hướng xuống). Mesh
    đã `_to_y_up` nên mặt bằng là (x, z) với z = +y_ảnh — hai hệ trùng nhau, và
    `theta_mesh = atan2(z, x)` = góc ảnh. Không cần lật dấu.

    Chỉ ép phần THÂN (bề mặt ngoài); chân và lòng giữ tròn để vẫn watertight và
    để lòng đĩa không bị xoắn theo mép.
    """
    if not outline:
        return mesh
    radii = np.asarray(outline.get("radii") or [], dtype=np.float64)
    bins = int(outline.get("bins") or 0)
    if bins < 8 or radii.size != bins:
        return mesh
    strength = float(min(1.0, max(0.0, strength)))
    if strength <= 0.0:
        return mesh

    verts = mesh.vertices.copy()
    # `build_mesh` gọi hàm này TRƯỚC `_to_y_up`, nên đây là hệ của
    # `trimesh.creation.revolve`: trục xoay là **z**, mặt bằng là **(x, y)**.
    # Đo để chứng minh (đừng suy từ tên biến): profile (r,y) = (0.2,0),(1,0),
    # (2,3),(0,3) cho ptp(x,y,z) = 4,4,3 ⇒ mặt bằng 4, bề cao 3 ở z.
    x = verts[:, 0]
    y = verts[:, 1]
    z = verts[:, 2]
    radial = np.hypot(x, y)
    if not np.any(radial > 1e-9):
        return mesh

    poly = _polygon_from_points(points)
    y_min = float(poly[:, 1].min())
    y_max = float(poly[:, 1].max())
    span = max(1e-6, y_max - y_min)
    t = np.clip((z - y_min) / span, 0.0, 1.0)

    # Góc mặt bằng: `outline["radii"]` đo từ +x của ẢNH với y ảnh hướng xuống.
    # Ở hệ này mặt bằng là (x, y) và `_to_y_up` (quay −90° quanh x) đặt
    # z_world = −y ⇒ y_world = y_ảnh = −y_revolve. Nên góc là atan2(−y, x);
    # dùng atan2(y, x) sẽ lật gương đường viền — đo trên plate-001: biên độ
    # khớp nhưng lệch 6.3% bán kính trung bình.
    theta = np.arctan2(-y, x) - float(outline.get("theta") or 0.0)
    pos = ((theta % (2.0 * np.pi)) / (2.0 * np.pi)) * bins
    i0 = np.floor(pos).astype(int) % bins
    i1 = (i0 + 1) % bins
    frac = pos - np.floor(pos)
    target = radii[i0] * (1.0 - frac) + radii[i1] * frac

    # Trọng số: 0 ở đáy (giữ chân mộc tròn, không xoắn) → 1 ở thành ngoài/vành.
    weight = np.vectorize(_smoothstep)(np.clip((t - 0.10) / 0.45, 0.0, 1.0)) * strength
    factor = 1.0 + weight * (target - 1.0)
    verts[:, 0] = x * factor
    verts[:, 1] = y * factor
    return trimesh.Trimesh(vertices=verts, faces=mesh.faces.copy(), process=True)


def build_mesh(points, modulation=None, handles=None, archetype_type=None, height_units=None,
               max_radius=None, sections=C.GLB_MESH_THETA_SEGMENTS, plan_outline=None):
    mesh, poly = _revolve(points, sections)
    if mesh is None:
        return None
    # R28b: nếu đã ép `plan_outline` thì KHÔNG áp `modulation` nữa — cả hai đều
    # là cùng biên độ bán kính theo góc lấy từ cùng một đường viền ảnh; cộng cả
    # hai thành nhân đôi (plate-003: top-view lệch 0.0357 > 0.02, meshAmp 0.10 so
    # với ảnh 0.069). Trước đây không lộ vì `analyze` trả modulation literal
    # "none" nên `apply_modulation` chưa từng chạy cho đĩa.
    if plan_outline:
        mesh = apply_plan_outline(mesh, points, plan_outline)
    else:
        mesh = apply_modulation(mesh, points, modulation)
    mesh = _to_y_up(mesh)
    mesh.fix_normals()

    parts = [mesh]
    if handles and archetype_type == "mug":
        span = height_units if height_units is not None else float(np.ptp(poly[:, 1]))
        radius = max_radius if max_radius is not None else float(poly[:, 0].max())
        prof = np.asarray([[p["x"], p["y"]] for p in points], dtype=np.float64)
        ys_u = np.unique(prof[:, 1])
        outer_r = np.array([prof[prof[:, 1] == y, 0].max() for y in ys_u])

        def radius_at(yv):
            return float(np.interp(yv, ys_u, outer_r))

        handle_info = getattr(points, "handle_info", None)
        used_silhouette = False
        for handle in handles:
            merged = dict(handle)
            if handle_info:
                for key in ("path", "side", "attachY", "reach", "holeHeight", "outward"):
                    if merged.get(key) is None and handle_info.get(key) is not None:
                        merged[key] = handle_info[key]
            if not merged.get("path") and handle_info and handle_info.get("path"):
                merged["path"] = handle_info["path"]
            sil = handle_info.get("silhouette") if handle_info else None
            if sil is not None and not used_silhouette:
                sil_mesh = build_handle_from_silhouette(sil)
                if sil_mesh is not None:
                    parts.append(_to_y_up(sil_mesh))
                    used_silhouette = True
                    continue
            handle_mesh = build_handle_sweep(merged, span, radius, radius_at)
            if handle_mesh is not None:
                parts.append(_to_y_up(handle_mesh))
            branches = merged.get("branches") or []
            if not branches and handle_info:
                branches = handle_info.get("branches") or []
            for branch in branches:
                branch_mesh = _build_handle_path_sweep(merged, branch, span)
                if branch_mesh is not None:
                    parts.append(_to_y_up(branch_mesh))

    if len(parts) == 1:
        return parts[0]
    combined = trimesh.util.concatenate(parts)
    combined.fix_normals()
    return combined


def scale_to_mm(mesh, height_mm):
    height_units = float(np.ptp(mesh.vertices[:, 1]))
    if height_units <= 1e-9:
        return mesh, 1.0
    scale = height_mm / height_units
    scaled = mesh.copy()
    scaled.apply_scale(scale)
    return scaled, scale


def dims_from_mesh(mesh):
    verts = mesh.vertices
    height = float(np.ptp(verts[:, 1]))
    diameter = float(max(np.ptp(verts[:, 0]), np.ptp(verts[:, 2])))
    return height, diameter


def describe_dimensions(model_type, observed_aspect, from_pile=False):
    ref_h, ref_d = reference_mm(model_type, observed_aspect)
    # Dáng MẪU (ảnh chồng vật): tỉ lệ H/D cũng lấy từ mẫu, không đo từ ảnh.
    # Trước đây dòng này vẫn ghi `measured` vì `observed_aspect` có giá trị —
    # nhưng giá trị đó là của dáng mẫu, và nhãn "đo từ ảnh" là nói sai.
    aspect_source = "reference" if from_pile or not observed_aspect else "measured"
    return {
        "heightMm": round(ref_h, 1),
        "diameterMm": round(ref_d, 1),
        "aspect": round(observed_aspect, 4) if observed_aspect else None,
        "source": "reference",
        "aspectSource": aspect_source,
        "label": (
            "tỉ lệ H/D đo từ ảnh, kích thước cm lấy theo dáng mẫu của xưởng"
            if aspect_source == "measured"
            else "dáng mẫu theo loại — không đo từ ảnh"
        ),
    }


def capacity_ml(points, height_mm):
    poly = _polygon_from_points(points)
    if len(poly) < 4:
        return None
    rim_index = int(np.argmax(poly[:, 1]))
    cavity = poly[: rim_index + 1]
    if cavity[-1][0] < 1e-6:
        cavity = cavity[:-1]
    if len(cavity) < 3:
        return None
    cavity = np.vstack([cavity, [[0.0, cavity[-1][1]]]])
    try:
        solid = trimesh.creation.revolve(cavity, sections=96, cap=False)
        if solid is None or not solid.is_watertight:
            return None
    except Exception:
        return None
    height_units = float(np.ptp(poly[:, 1]))
    if height_units <= 1e-9:
        return None
    units_per_mm = height_units / height_mm
    volume_mm3 = abs(float(solid.volume)) / (units_per_mm ** 3)
    return round(volume_mm3 / 1000.0, 1)


def reference_mm(model_type, observed_aspect=None):
    meta = archetype.PROFILE_META.get(model_type) or archetype.PROFILE_META["vase"]
    ref_h = meta["height_mm"]
    ref_d = meta["diameter_mm"]
    if observed_aspect and observed_aspect > 1e-6:
        if observed_aspect >= 1.0:
            return ref_h, ref_h / observed_aspect
        return ref_d * observed_aspect, ref_d
    return ref_h, ref_d
