"""Đĩa MÉP SÓNG (scallop) — họ riêng.

Ảnh plate-002, plate-004, plate-006 đều thuộc họ này: vành gợn sóng 6-8 thuỳ,
lòng nông, men bóng. Đường viền của chúng khác hẳn đĩa tròn (k6 ≈ 0.010-0.013,
gấp 10 lần đĩa tròn) nên phải dựng từ outline đo được, không gia công "tròn".

Neo riêng: lòng nông, thành thoải, vành mỏng cong lên — soi đĩa sóng thật thì
vành mảnh hơn đĩa tròn.
"""

# Vành sóng: lòng gần phẳng tới 60% rồi mới cong lên ở vành.
ANCHORS = [
    (0.00, 0.00), (0.03, 0.26), (0.08, 0.42), (0.16, 0.58),
    (0.30, 0.72), (0.46, 0.82), (0.62, 0.89), (0.78, 0.95),
    (0.88, 0.985), (0.95, 1.00), (1.00, 0.99),
]

THICKNESS_RATIO = 0.042
FOOT_RATIO = 0.60
FOOT_HEIGHT_RATIO = 0.13
RIM_ROUND_RATIO = 0.028

# Đĩa sóng nông (lòng rộng, vành mỏng).
DEPTH_RATIO = 0.15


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
