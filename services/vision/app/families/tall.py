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

"""Họ dáng ĐỨNG — bình / cốc / bát. Mỗi họ một file, neo riêng.

Trước đây mọi dáng đứng dùng `archetype.PROFILE_SPEC` với `build_lathe_profile`,
tức là cùng một bộ neo cho mọi họ. Hệ quả người dùng gặp: sửa đĩa thì bình đổi
theo, sửa bát thì cốc đổi theo — vì chỉ có MỘT bộ neo.

Nguyên tắc: `archetype` giữ phần TOÁN (PCHIP, dựng tiết diện kín, chân, vành);
họ dáng chỉ giữ DỮ LIỆU (neo, tỉ lệ). Sửa một họ không chạm họ khác.
"""

import math

from .. import archetype
from .. import constants as C


def _interp(anchors, t):
    t = min(1.0, max(0.0, float(t)))
    if t <= anchors[0][0]:
        return anchors[0][1]
    for i in range(1, len(anchors)):
        x0, y0 = anchors[i - 1]
        x1, y1 = anchors[i]
        if t <= x1:
            f = (t - x0) / max(1e-9, x1 - x0)
            return y0 * (1.0 - f) + y1 * f
    return anchors[-1][1]


def build_tall(name, anchors, height_ratio, beam_ratio, height_units, elevation,
               thickness_ratio, foot_ratio, foot_height_ratio, rim_round_ratio,
               foot_radius=None, samples=C.PROFILE_SAMPLES, scene_budget=3.3):
    """Dựng tiết diện kín của một dáng đứng.

    `height_ratio`/`beam_ratio` — H/D THẬT (đã bù góc nâng). Neo chỉ quyết định
    HÌNH DÁNG thân, không quyết định tỉ lệ, nên một neo dùng cho nhiều tỉ lệ.
    """
    height = float(height_units)
    if not (height > 1e-6):
        return horizon_profile(name, anchors, beam_ratio, 1.0, 1.0)
    half_width_px = None
    max_radius = float(beam_ratio) * height / 2.0
    fit = min(1.0, (scene_budget * 0.92) / max(1e-6, max(height, max_radius * 2.0)))
    height *= fit
    max_radius *= fit
    outer = []
    for i in range(samples + 1):
        t = i / samples
        outer.append({"y": t * height, "r": _interp(anchors, t) * max_radius})
    closed = archetype.build_closed_profile_from_outer(outer, {
        "model_type": name,
        "height": height,
        "max_radius": max_radius,
        "thickness_ratio": thickness_ratio,
        "foot_ratio": foot_ratio,
        "foot_height_ratio": foot_height_ratio,
        "rim_round_ratio": rim_round_ratio,
        "foot_radius": None if foot_radius is None else float(foot_radius),
        "outer_samples": samples,
        "rim_segments": 8,
    })
    bottom_y = -height / 2.0
    points = [
        {"x": round(p["x"], 4), "y": round(p["y"] + bottom_y, 4)}
        for p in closed["points"]
    ]
    meta = dict(closed["meta"], heightUnits=height, fitScale=fit, source="family",
                maxRadius=max_radius)
    return {"points": points, "meta": meta, "radius": max_radius, "height": height}


def horizon_profile(name, anchors, beam_ratio, height_units, scale=1.0):
    """Dựng dáng khi không đo được bề cao (dùng tỉ lệ tham chiếu của họ)."""
    return None


def rim_ratio_of(anchors):
    return float(anchors[-1][1])
