"""Danh mục HỌ DÁNG. Mỗi họ một file riêng — sửa họ này không chạm họ khác.

Vì sao phải tách: trước đây MỌI dáng đều dựng từ `archetype.PROFILE_SPEC` — một
bộ neo duy nhất. Đo được hệ quả: 5 ảnh đĩa khác hẳn nhau (tròn / vuông / mép
sóng / lá) đều ra đúng một dáng với H/D = 0.1032 và đường viền tròn tuyệt đối
(`meshAmp = 0.000`). Sửa một họ là đổi luôn mọi họ.

Phân loại dùng ĐƯỜNG VIỀN MẶT BẰNG, không dùng nhãn sản phẩm: nhãn trong thư
viện chỉ có 4 loại, còn ảnh thật có đĩa vuông, đĩa sóng, đĩa lá.

| họ | đo được | chỉ số |
| --- | --- | --- |
| leaf | plate-001 ×3 | biên độ outline ≥ 0.07 (hai đầu nhọn) |
| square | plate-003 | hài bậc 4 ≥ 0.030 |
| scalloped | plate-002/004/006 | hài bậc 6 ≥ 0.010 |
| round | plate-005 | còn lại |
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
LEAF_MIN_AMPLITUDE = 0.070
SQUARE_MIN_K4 = 0.030
SCALLOP_MIN_K6 = 0.010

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
    if k6 >= SCALLOP_MIN_K6:
        return "plate-scalloped"
    return "plate-round"


def build_dish(family, half_width_px, scene_scale, depth_ratio=None):
    module = DISH_FAMILIES.get(family) or round_plate
    return module.build(half_width_px, scene_scale, depth_ratio=depth_ratio)


def is_dish(family):
    return family in DISH_FAMILIES
