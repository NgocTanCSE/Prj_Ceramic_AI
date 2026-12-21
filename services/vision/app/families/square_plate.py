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

"""Đĩa VUÔNG (bo góc) — họ riêng, neo riêng, độ sâu riêng.

Neo này đo từ plate-003 (đĩa vuông bo góc): lòng phẳng hơn và vành gần như
thẳng đứng ở 4 cạnh, dày hơn đĩa tròn một chút. Điều quan trọng: neo KHÁC đĩa
tròn, vì nếu dùng chung neo thì đĩa vuông chỉ khác ở đường viền mặt bằng — vẫn
ra "đĩa tròn bị bóp méo" thay vì đĩa vuông thật.
"""

# Đĩa vuông bo góc: thành gần thẳng đứng rồi mới loe ở vành.
ANCHORS = [
    (0.00, 0.00), (0.04, 0.34), (0.10, 0.52), (0.18, 0.66),
    (0.30, 0.78), (0.46, 0.87), (0.62, 0.93), (0.76, 0.97),
    (0.88, 0.995), (0.95, 1.00), (1.00, 0.995),
]

THICKNESS_RATIO = 0.058
FOOT_RATIO = 0.72
FOOT_HEIGHT_RATIO = 0.14
RIM_ROUND_RATIO = 0.026

# Đĩa vuông thường nông hơn đĩa tròn cùng đường kính (lòng rộng).
DEPTH_RATIO = 0.17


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
