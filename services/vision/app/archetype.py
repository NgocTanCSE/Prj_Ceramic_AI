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

from . import shape_specs as specs

SHAPE_DEFS = specs.ALL

PROFILE_TARGETS = {
    name: {"y_span": d["height"], "max_radius": d["radius"], "min_y": -d["height"] / 2.0}
    for name, d in specs.ALL.items()
}

PROFILE_META = {
    name: {"height_mm": d["height_mm"], "diameter_mm": d["diameter_mm"]}
    for name, d in specs.ALL.items()
}


def clamp(value, lo, hi):
    return min(hi, max(lo, value))


def pchip_slopes(xs, ys):
    n = len(xs)
    if n == 1:
        return [0.0]
    if n == 2:
        d = (ys[1] - ys[0]) / max(1e-9, xs[1] - xs[0])
        return [d, d]

    h = [max(1e-9, xs[i + 1] - xs[i]) for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]

    m = [0.0] * n
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def end_slope(h0, h1, d0, d1):
        s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1)
        if s * d0 <= 0:
            return 0.0
        if d0 * d1 <= 0 and abs(s) > abs(3 * d0):
            return 3 * d0
        return s

    m[0] = end_slope(h[0], h[1], d[0], d[1])
    m[n - 1] = end_slope(h[n - 2], h[n - 3], d[n - 2], d[n - 3])
    return m


def eval_pchip(xs, ys, ms, x):
    n = len(xs)
    if n == 1 or x <= xs[0]:
        return ys[0]
    if x >= xs[n - 1]:
        return ys[n - 1]

    lo = 0
    hi = n - 1
    while hi - lo > 1:
        mid = (lo + hi) >> 1
        if xs[mid] <= x:
            lo = mid
        else:
            hi = mid

    h = max(1e-9, xs[hi] - xs[lo])
    t = (x - xs[lo]) / h
    t2 = t * t
    t3 = t2 * t
    h00 = 2 * t3 - 3 * t2 + 1
    h10 = t3 - 2 * t2 + t
    h01 = -2 * t3 + 3 * t2
    h11 = t3 - t2
    return h00 * ys[lo] + h10 * h * ms[lo] + h01 * ys[hi] + h11 * h * ms[hi]


def make_outer_fn(anchors, radius):
    xs = [a[0] for a in anchors]
    ys = [a[1] * radius for a in anchors]
    ms = pchip_slopes(xs, ys)

    def outer(t):
        s = clamp(t if isinstance(t, (int, float)) and math.isfinite(t) else 0.0, 0.0, 1.0)
        return max(1e-4, eval_pchip(xs, ys, ms, s))

    return outer


PROFILE_SPEC = {
    name: {
        "height": defn["height"],
        "radius": defn["radius"],
        "thickness_ratio": defn["thickness_ratio"],
        "foot_ratio": defn["foot_ratio"],
        "foot_height_ratio": defn["foot_height_ratio"],
        "rim_round_ratio": defn["rim_round_ratio"],
        "outer": make_outer_fn(defn["anchors"], defn["radius"]),
    }
    for name, defn in SHAPE_DEFS.items()
}

DEFAULT_SPEC = PROFILE_SPEC["bowl"]


def dedupe_consecutive(points, eps=1e-6):
    out = []
    for p in points:
        if not (math.isfinite(p["x"]) and math.isfinite(p["y"])):
            continue
        if out and abs(out[-1]["x"] - p["x"]) < eps and abs(out[-1]["y"] - p["y"]) < eps:
            continue
        out.append(p)
    return out


def build_closed_profile_from_outer(outer_points, options=None):
    options = options or {}
    spec = PROFILE_SPEC.get(options.get("model_type"), DEFAULT_SPEC)

    raw = []
    for p in outer_points or []:
        y = p.get("y") if isinstance(p, dict) else p[1]
        r = p.get("r") if isinstance(p, dict) else p[0]
        if y is None or not math.isfinite(y):
            y = 0.0
        if r is None or not math.isfinite(r):
            r = 0.0
        if math.isfinite(y) and r > 1e-5:
            raw.append({"y": y, "r": r})

    if len(raw) < 2:
        raise ValueError("build_closed_profile_from_outer: need >=2 outer points")

    raw.sort(key=lambda p: p["y"])

    merged = []
    for p in raw:
        if merged and abs(merged[-1]["y"] - p["y"]) < 1e-6:
            merged[-1]["r"] = max(merged[-1]["r"], p["r"])
        else:
            merged.append({"y": p["y"], "r": p["r"]})
    if len(merged) < 2:
        raise ValueError("build_closed_profile_from_outer: degenerate outer profile")

    src_min_y = merged[0]["y"]
    src_span_y = max(1e-6, merged[-1]["y"] - src_min_y)
    src_max_r = max(p["r"] for p in merged)

    H = options["height"] if options.get("height") is not None else src_span_y
    max_radius = options["max_radius"] if options.get("max_radius") is not None else src_max_r
    R = max(1e-5, max_radius)
    r_scale = R / src_max_r

    xs = [((p["y"] - src_min_y) / src_span_y) * H for p in merged]
    rs = [max(1e-5, p["r"] * r_scale) for p in merged]
    ms = pchip_slopes(xs, rs)

    def outer_at(y):
        return max(1e-5, eval_pchip(xs, rs, ms, clamp(y, 0, H)))

    foot_ratio = options["foot_ratio"] if options.get("foot_ratio") is not None else spec["foot_ratio"]
    thickness_ratio = (
        options["thickness_ratio"] if options.get("thickness_ratio") is not None
        else spec["thickness_ratio"]
    )
    thickness = max(1e-4, thickness_ratio * R)

    foot_height_ratio = (
        options["foot_height_ratio"] if options.get("foot_height_ratio") is not None
        else spec["foot_height_ratio"]
    )
    foot_height = clamp(foot_height_ratio * H, 0.008 * H, 0.30 * H)

    rim_round_ratio = (
        options["rim_round_ratio"] if options.get("rim_round_ratio") is not None
        else spec["rim_round_ratio"]
    )
    rim_round = max(1e-5, min(rim_round_ratio * R, 0.5 * thickness))

    rim_top_y = H - rim_round
    outer_at_rim = outer_at(rim_top_y)
    inner_at_rim = max(1e-4, outer_at_rim - thickness)
    outer_corner_cx = outer_at_rim - rim_round
    inner_corner_cx = inner_at_rim + rim_round

    base_slab = max(1.4 * thickness, 0.035 * H)
    inner_floor_y = foot_height + base_slab
    max_inner_floor_y = min(rim_top_y - 0.25 * thickness, H * 0.75)
    if inner_floor_y > max_inner_floor_y:
        inner_floor_y = max(
            foot_height + 0.12 * (H - foot_height),
            min(inner_floor_y, max_inner_floor_y),
        )

    outer_samples = max(16, int(options.get("outer_samples") or 72))
    rim_segments = max(3, int(options.get("rim_segments") or 8))

    if options.get("solid_top") or options.get("lid"):
        # Nắp+núm / vật đóng đỉnh: thân ngoài đi đúng silhouette tới đỉnh (kể cả
        # núm), đóng kín bằng mặt trên tròn về trục — không có miệng hở/lòng rỗng
        # nên không cắt mất núm hay biến nắp thành vành.
        outer_base_r = outer_at(0)
        measured_foot_r = options.get("foot_radius")
        if measured_foot_r is None or not math.isfinite(measured_foot_r) or measured_foot_r <= 1e-5:
            foot_r = outer_base_r
        else:
            foot_r = clamp(measured_foot_r, 0.55 * outer_base_r, outer_base_r)
        contact_ratio = min(0.94, max(0.30, foot_ratio))
        contact_r = foot_r * contact_ratio
        recess_depth = foot_height
        pts = [
            {"x": 0.0, "y": recess_depth},
            {"x": contact_r * 0.26, "y": recess_depth * 0.90},
            {"x": contact_r * 0.62, "y": recess_depth * 0.55},
            {"x": contact_r, "y": 0.0},
            {"x": outer_base_r, "y": 0.0},
        ]
        # R50: nắp (lid) cần ĐƯỜNG RÃNH dưới mép nắp để đọc ra "nắp + thân"
        # thay vì một khối trơn; lấy vị trí rộng nhất vùng nắp (dưới núm) rồi
        # khoét nhẹ một rãnh Gauss ngay dưới mép nắp. Lấy mẫu dày gấp đôi để
        # rãnh đủ mảnh, vẫn bám silhouette (không đổi bán kính đỉnh).
        lid = bool(options.get("lid"))
        res_n = outer_samples * 2 if lid else outer_samples
        y_peak = None
        if lid:
            i_lo = int(round(0.45 * res_n))
            i_hi = int(round(0.92 * res_n))
            i_peak = max(range(i_lo, i_hi + 1), key=lambda i: outer_at((H * i) / res_n))
            y_peak = (H * i_peak) / res_n
        groove_y = (y_peak - 0.030 * H) if y_peak is not None else None
        groove_sig = max(1e-5, 0.016 * H)
        for i in range(res_n + 1):
            y = (H * i) / res_n
            x = outer_at(y)
            if groove_y is not None:
                dip = math.exp(-0.5 * ((y - groove_y) / groove_sig) ** 2)
                x *= 1.0 - 0.035 * dip
            prev = pts[-1]
            if abs(prev["x"] - x) < 1e-6 and abs(prev["y"] - y) < 1e-6:
                continue
            pts.append({"x": x, "y": y})
        pts.append({"x": 0.0, "y": H})
        cleaned = dedupe_consecutive(pts)
        surface_native = [
            {"y": (H * i) / outer_samples, "r": outer_at((H * i) / outer_samples)}
            for i in range(outer_samples + 1)
        ]
        meta = {
            "modelType": options.get("model_type") or "bowl",
            "height": H,
            "maxRadius": max(p["x"] for p in cleaned),
            "thickness": thickness,
            "footHeight": foot_height,
            "innerFloorY": foot_height,
            "rimRound": 0.0,
            "solidTop": True,
        }
        return {"points": cleaned, "surface_native": surface_native,
                "profile_space": "raw", "meta": meta}

    outer_ys = [(rim_top_y * i) / outer_samples for i in range(outer_samples + 1)]
    wall_ys = [y for y in outer_ys if y >= inner_floor_y - 1e-9]
    if not wall_ys or wall_ys[0] > inner_floor_y + 1e-9:
        wall_ys.insert(0, inner_floor_y)

    pts = [{"x": 0.0, "y": inner_floor_y}]
    for y in wall_ys:
        pts.append({"x": max(1e-4, outer_at(y) - thickness), "y": y})

    # R50: vành bo môi tiếp tuyến với THÀNH (không phải cung tròn ghép vào
    # thành đứng). Silhouette thật gần miệng thuôn vào (dr/dy < 0) nên cung
    # tròn R49 tạo gãy góc ~50° tại chỗ nối thành–môi (nhìn như cạnh sắc).
    # Dùng Bezier bậc 3 khớp hướng tiếp tuyến thành ở hai đầu + mặt trên ngang.
    _eps = max(1e-4, 0.01 * H)
    _y0 = max(0.0, rim_top_y - _eps)
    _y1 = min(H, rim_top_y + _eps)
    _slope = (outer_at(_y1) - outer_at(_y0)) / max(1e-9, _y1 - _y0)

    def _unit2(vx, vy):
        n = math.hypot(vx, vy)
        return (vx / n, vy / n) if n > 1e-9 else (0.0, 1.0)

    def _bezier3(p0, c1, c2, p3, n):
        outp = []
        for kk in range(1, n + 1):
            _t = kk / float(n)
            _u = 1.0 - _t
            outp.append({
                "x": max(1e-4, _u ** 3 * p0[0] + 3 * _u * _u * _t * c1[0]
                         + 3 * _u * _t * _t * c2[0] + _t ** 3 * p3[0]),
                "y": _u ** 3 * p0[1] + 3 * _u * _u * _t * c1[1]
                + 3 * _u * _t * _t * c2[1] + _t ** 3 * p3[1],
            })
        return outp

    _p_in0 = (inner_at_rim, rim_top_y)
    _p_in3 = (inner_corner_cx, H)
    _chord_in = math.hypot(_p_in3[0] - _p_in0[0], _p_in3[1] - _p_in0[1])
    _k_in = 0.40 * _chord_in
    _t_in0 = _unit2(_slope, 1.0)
    _c1_in = (_p_in0[0] + _k_in * _t_in0[0], _p_in0[1] + _k_in * _t_in0[1])
    _c2_in = (_p_in3[0] - _k_in, _p_in3[1])
    for p in _bezier3(_p_in0, _c1_in, _c2_in, _p_in3, rim_segments):
        pts.append(p)

    pts.append({"x": max(1e-4, outer_corner_cx), "y": H})

    _p_out0 = (outer_corner_cx, H)
    _p_out3 = (outer_at_rim, rim_top_y)
    _chord_out = math.hypot(_p_out3[0] - _p_out0[0], _p_out3[1] - _p_out0[1])
    _k_out = 0.40 * _chord_out
    _t_out3 = _unit2(-_slope, -1.0)
    _c1_out = (_p_out0[0] + _k_out, _p_out0[1])
    _c2_out = (_p_out3[0] - _k_out * _t_out3[0], _p_out3[1] - _k_out * _t_out3[1])
    outer_arc = []
    for p in _bezier3(_p_out0, _c1_out, _c2_out, _p_out3, rim_segments):
        pts.append(p)
        outer_arc.append(p)

    for i in range(len(outer_ys) - 1, -1, -1):
        y = outer_ys[i]
        x = outer_at(y)
        prev = pts[-1]
        if abs(prev["x"] - x) < 1e-6 and abs(prev["y"] - y) < 1e-6:
            continue
        pts.append({"x": x, "y": y})

    outer_base_r = outer_at(0)
    measured_foot_r = options.get("foot_radius")
    if measured_foot_r is None or not math.isfinite(measured_foot_r) or measured_foot_r <= 1e-5:
        foot_r = outer_base_r
    else:
        foot_r = clamp(measured_foot_r, 0.55 * outer_base_r, outer_base_r)
    contact_ratio = min(0.94, max(0.30, foot_ratio))
    contact_r = foot_r * contact_ratio
    recess_depth = foot_height

    pts.append({"x": outer_base_r, "y": 0.0})
    pts.append({"x": contact_r, "y": 0.0})
    pts.append({"x": contact_r * 0.62, "y": recess_depth * 0.55})
    pts.append({"x": contact_r * 0.26, "y": recess_depth * 0.90})
    pts.append({"x": 0.0, "y": recess_depth})

    cleaned = dedupe_consecutive(pts)
    if abs(cleaned[-1]["x"]) > 1e-9:
        cleaned.append({"x": 0.0, "y": cleaned[-1]["y"]})

    surface_native = []
    for i in range(outer_samples + 1):
        y = (rim_top_y * i) / outer_samples
        surface_native.append({"y": y, "r": outer_at(y)})
    for i in range(len(outer_arc) - 1, -1, -1):
        p = outer_arc[i]
        if p["y"] <= surface_native[-1]["y"] + 1e-9:
            continue
        surface_native.append({"y": p["y"], "r": p["x"]})

    meta = {
        "modelType": options.get("model_type") or "bowl",
        "height": H,
        "maxRadius": max(p["x"] for p in cleaned),
        "thickness": thickness,
        "footHeight": foot_height,
        "innerFloorY": inner_floor_y,
        "rimRound": rim_round,
    }
    return {"points": cleaned, "surface_native": surface_native, "profile_space": "raw", "meta": meta}


def build_lathe_profile(model_type="bowl", options=None):
    options = options or {}
    spec = PROFILE_SPEC.get(model_type, PROFILE_SPEC["bowl"])
    H = options["height"] if options.get("height") is not None else spec["height"]
    R = options["max_radius"] if options.get("max_radius") is not None else spec["radius"]
    radius_scale = R / spec["radius"]

    outer = options.get("outer_points")
    if not outer or len(outer) < 2:
        samples = max(8, int(options.get("samples") or 64))
        outer = [{"y": (i / samples) * H, "r": spec["outer"](i / samples) * radius_scale}
                 for i in range(samples + 1)]

    merged = dict(options)
    merged.update({"model_type": model_type, "height": H, "max_radius": R})
    return build_closed_profile_from_outer(outer, merged)
