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

"""Đĩa TRÒN (viền tròn đều, có thể hơi oval — đúng như ảnh chụp nghiêng).

Neo riêng: lòng nông, vành cong mềm, chân mộc nhỏ. Đây là họ "chuẩn" mà các
họ khác KHÔNG được dùng chung.
"""

ANCHORS = [
    (0.00, 0.00), (0.03, 0.30), (0.08, 0.46), (0.16, 0.62),
    (0.28, 0.76), (0.44, 0.87), (0.60, 0.94), (0.74, 0.98),
    (0.86, 1.00), (0.94, 1.00), (1.00, 0.99),
]

# Đĩa tròn mộc: vành mỏng, chân cao hơn đĩa sâu.
THICKNESS_RATIO = 0.048
FOOT_RATIO = 0.66
FOOT_HEIGHT_RATIO = 0.16
RIM_ROUND_RATIO = 0.030


def build(half_width_px, scene_scale, depth_ratio=None):
    from .base import DISH_DEPTH_RATIO, dish_profile

    return dish_profile(
        ANCHORS,
        half_width_px,
        scene_scale,
        depth_ratio=DISH_DEPTH_RATIO if depth_ratio is None else depth_ratio,
        thickness_ratio=THICKNESS_RATIO,
        foot_ratio=FOOT_RATIO,
        foot_height_ratio=FOOT_HEIGHT_RATIO,
        rim_round_ratio=RIM_ROUND_RATIO,
    )
