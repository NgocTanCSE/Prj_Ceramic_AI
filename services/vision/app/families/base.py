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

"""Phần dùng chung cho các họ dáng — chỉ những thứ THẬT SỰ giống nhau.

Mỗi họ dáng nằm trong một file riêng (xem `__init__.py`). File này chỉ giữ:

* `dish_profile` — dựng tiết diện kín của một chiếc đĩa nông từ **neo riêng
  của họ đó** (mỗi họ truyền neo của mình, không dùng chung một bộ).
* `DISH_DEPTH_RATIO` — độ sâu mặc định của đĩa.

Vì sao độ sâu đĩa là HẰNG SỐ chứ không đo từ ảnh: silhouette của một chiếc đĩa
nhìn nghiêng CHÍNH LÀ ellipse của vành (vành là chỗ rộng nhất và cũng là biên
của vật). Bề cao thân không hề mở rộng silhouette, nên từ một ảnh không thể
tách được "góc nâng" khỏi "độ sâu": một phương trình, hai ẩn.

Đo để chứng minh: plate-002 → plate-006 đều cho `span/major = 0.726…1.018`, và
`asin(span/major)` ra 35°…90° dù cùng một kiểu đĩa nông — con số đó chỉ nói về
cách chụp, không nói về độ sâu. Vì vậy `asinh` đó KHÔNG được dùng để suy độ sâu.
Đĩa sâu hay nông do người dùng chỉnh, không phải do máy đoán.
"""

import math

from .. import archetype
from .. import constants as C

# H/R của đĩa bàn ăn thông thường (đo trên bộ mẫu: đĩa sâu nhất 0.24).
DISH_DEPTH_RATIO = 0.20

# Trần kích thước cảnh của đĩa — rộng hơn bình vì đĩa nằm ngang.
DISH_SCENE_BUDGET = 4.2 * 0.92


def dish_profile(anchors, half_width_px, scene_scale, depth_ratio=DISH_DEPTH_RATIO,
                 thickness_ratio=0.048, foot_ratio=0.66, foot_height_ratio=0.16,
                 rim_round_ratio=0.030, samples=C.PROFILE_SAMPLES):
    """Tiết diện kín của đĩa: `anchors` là (t, r/R) với t = 0 đáy, 1 vành.

    Trả `points` đã đưa đáy về `-H/2` (cùng quy ước với `silhouette`), `meta`
    và `radius` (bán kính cảnh) để bên gọi dùng cho outline mặt bằng.
    """
    max_radius = float(half_width_px) * float(scene_scale)
    height = float(depth_ratio) * 2.0 * max_radius
    fit = min(1.0, DISH_SCENE_BUDGET / max(1e-6, max(height, max_radius * 2.0)))
    height *= fit
    max_radius *= fit

    outer = []
    for i in range(samples + 1):
        t = i / samples
        outer.append({"y": t * height, "r": _interp(anchors, t) * max_radius})

    closed = archetype.build_closed_profile_from_outer(outer, {
        "model_type": "plate",
        "height": height,
        "max_radius": max_radius,
        "thickness_ratio": thickness_ratio,
        "foot_ratio": foot_ratio,
        "foot_height_ratio": foot_height_ratio,
        "rim_round_ratio": rim_round_ratio,
        "outer_samples": samples,
        "rim_segments": 8,
    })

    bottom_y = -height / 2.0
    points = [
        {"x": round(p["x"], 4), "y": round(p["y"] + bottom_y, 4)}
        for p in closed["points"]
    ]
    meta = dict(closed["meta"], heightUnits=height, fitScale=fit,
                maxRadius=max_radius, source="family", depthRatio=float(depth_ratio))
    return {"points": points, "meta": meta, "radius": max_radius, "height": height}


def _interp(anchors, t):
    """Nội suy tuyến tính trên neo (đủ mượt vì `build_closed_profile_from_outer`
    đã chạy PCHIP phía sau)."""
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


def elevation_from_ellipse(outline):
    """Góc nâng nhìn thấy, suy từ tỉ lệ trục của ellipse vành: sin e = minor/major.

    Đây là phép đo ĐỘC LẬP với độ sâu (chỉ dùng hình dạng mặt bằng), nên dùng
    được để đặt camera. Không dùng nó để suy độ sâu — xem đầu file.
    """
    if not outline:
        return None
    aspect = float(outline.get("aspect") or 0.0)
    if aspect <= 1e-6:
        return None
    return math.degrees(math.asin(min(1.0, max(0.05, 1.0 / aspect))))
