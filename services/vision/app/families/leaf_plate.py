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

"""Đĩa HÌNH CHIẾC LÁ — họ riêng, KHÔNG dùng neo đĩa tròn.

Ảnh plate-001 có 3 chiếc đĩa lá. Mỗi chiếc có hai đầu nhọn (cuống + chóp) và
bề rộng lớn nhất ở giữa, khác hẳn đĩa tròn đều. Neo dưới đây dựng lòng lá:
nông ở hai đầu, sâu nhất ở giữa, vành mỏng cong lên.

Đường viền mặt bằng vẫn là outline đo từ ảnh (gồm cả hai đầu nhọn), nên neo chỉ
cần đúng TIẾT DIỆN; còn "lá" hay "tròn" là do outline quyết định.
"""

# Lá: hai đầu thấp, giữa bầu — tiết diện có dạng "thuyền".
ANCHORS = [
    (0.00, 0.00), (0.04, 0.30), (0.10, 0.50), (0.20, 0.66),
    (0.34, 0.79), (0.50, 0.88), (0.66, 0.94), (0.80, 0.975),
    (0.90, 1.00), (0.96, 1.00), (1.00, 0.985),
]

THICKNESS_RATIO = 0.050
FOOT_RATIO = 0.55
FOOT_HEIGHT_RATIO = 0.12
RIM_ROUND_RATIO = 0.026

DEPTH_RATIO = 0.16


def build(half_width_px, scene_scale, depth_ratio=None):
    from .base import dish_profile

    return dish_profile(
        ANCHORS,
        half_width_px,
        scene_scale,
        depth_ratio=DEPTH_RATIO if depth_ratio is None else depth_ratio,
        thickness_ratio=THICKNESS_RATIO,
        foot_ratio=FOOT_RATIO,
        foot_height_ratio=FOOT_HEIGHT_RATIO,
        rim_round_ratio=RIM_ROUND_RATIO,
    )
