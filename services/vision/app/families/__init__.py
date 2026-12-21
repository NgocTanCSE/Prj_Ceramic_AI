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

"""Danh mục HỌ DÁNG. Mỗi họ một file riêng — sửa họ này không chạm họ khác.

Vì sao phải tách: trước đây MỌI dáng đều dựng từ `archetype.PROFILE_SPEC` — một
bộ neo duy nhất. Đo được hệ quả: 5 ảnh đĩa khác hẳn nhau (tròn / vuông / mép
sóng / lá) đều ra đúng một dáng với H/D = 0.1032 và đường viền tròn tuyệt đối
(`meshAmp = 0.000`). Sửa một họ là đổi luôn mọi họ.

Phân loại dùng ĐƯỜNG VIỀN MẶT BẰNG, không dùng nhãn sản phẩm: nhãn trong thư
viện chỉ có 4 loại, còn ảnh thật có đĩa vuông, đĩa sóng, đĩa lá.

| họ | đo được | chỉ số |
| --- | --- | --- |
| leaf | plate-001 | biên độ outline ≥ 0.20 (đo 0.576: hai đầu nhọn) |
| square | plate-003 | hài bậc 4 ≥ 0.030 (đo k4 0.050) |
| scalloped | plate-002/004/006 | k6 là harmonic TRỘI (≥ mọi harmonic khác) và ≥ sàn 0.008 |
| round | plate-005 | còn lại (k2 trội, k6 ≤ 0.0013) |
"""

from . import base
from . import leaf_plate
from . import round_plate
from . import scalloped_plate
from . import square_plate

# Họ VẬT PHẲNG: dựng từ outline mặt bằng đo trên ảnh.
DISH_FAMILIES = {
    "plate-round": round_plate,
    "plate-square": square_plate,
    "plate-scalloped": scalloped_plate,
    "plate-leaf": leaf_plate,
}

# Ngưỡng phân loại — mỗi ngưỡng kèm mẫu đã đo trong docstring của file này.
# R13b: nâng 0.07 → 0.20 sau khi khử phối cảnh dọc trục y (R16b): đường viền
# lá thật đo 0.576, còn đĩa vuông plate-003 chỉ 0.075 — ngưỡng 0.07 biết plate-003
# thành lá (nó có aspect 1.159 ≥ 1.15 vì fit ellipse của hình vuông bị nghiêng).
# 0.20 nằm giữa hai nhóm: 2.7× trên vuông, 2.9× dưới lá.
LEAF_MIN_AMPLITUDE = 0.20
SQUARE_MIN_K4 = 0.030
# R50d: scalloped = k6 TRỘI (≥ mọi harmonic khác) + sàn nhiễu 0.008, không
# dùng ngưỡng tuyệt đối 0.010 sát biên. Số đo host/live 24 mẫu:
#   - round plate-005: k2 trội 0.0192–0.0204, k6 0.0010–0.0013 (lớn nhất chỉ
#     0.0013 ⇒ sàn 0.008 cách ~6×, không thể nhận nhầm).
#   - scalloped plate-002/006: k6 0.0116–0.0127, harmonic kế tiếp ~0.005;
#     plate-004: host k6 0.0101 (k2 0.0063, k5 0.0041), live k6 0.0097
#     (k2 0.0061, k5 0.0044) — mask lệch 13 px làm k6 vượt/xuống sát 0.010
#     trong khi k6 vẫn là harmonic lớn nhất (0.0097 ≥ 0.0061, ~1.6×).
# Ngưỡng cũ 0.010 chỉ cách số live 3% và số host 1% nên đổi nhãn do jitter;
# sàn 0.008 nằm ~18% dưới scallop thật nhỏ nhất và ~6× trên round, còn điều
# kiện trội mới phân biệt 6 thuỳ thật với ellipse/đĩa tròn có k6 vượt sàn.
SCALLOP_MIN_K6 = 0.008


def _k6_is_dominant(harmonics, k6):
    """Scallop = đối xứng 6 thuỳ: k6 phải ≥ mọi harmonic còn lại."""
    others = [float(v or 0.0) for key, v in harmonics.items() if key != "k6"]
    return k6 >= max(others, default=0.0)

DISH_MODEL_TYPES = ("plate", "bowl")


def classify_dish(outline, model_type="plate"):
    """Chọn họ đĩa từ outline mặt bằng. `outline` do `outline.plan_outline` trả."""
    if not outline:
        return f"plate-round" if model_type == "plate" else "plate-round"
    amp = float(outline.get("amplitude") or 0.0)
    harmonics = outline.get("harmonics") or {}
    k4 = float(harmonics.get("k4") or 0.0)
    k6 = float(harmonics.get("k6") or 0.0)
    aspect = float(outline.get("aspect") or 1.0)

    # Lá: hai đầu nhọn làm biên độ rất lớn (0.10-0.12). Đĩa oval thường
    # (plate-004, aspect 1.79) chỉ 0.028 — nên biên độ mới là dấu hiệu, không
    # phải aspect. Vẫn cần aspect > 1.15 để loại đĩa tròn bị nhiễu biên.
    if amp >= LEAF_MIN_AMPLITUDE and aspect >= 1.15:
        return "plate-leaf"
    if k4 >= SQUARE_MIN_K4:
        return "plate-square"
    if k6 >= SCALLOP_MIN_K6 and _k6_is_dominant(harmonics, k6):
        return "plate-scalloped"
    return "plate-round"


def build_dish(family, half_width_px, scene_scale, depth_ratio=None):
    module = DISH_FAMILIES.get(family) or round_plate
    return module.build(half_width_px, scene_scale, depth_ratio=depth_ratio)


def is_dish(family):
    return family in DISH_FAMILIES
