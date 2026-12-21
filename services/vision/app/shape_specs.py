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

"""DỮ LIỆU dáng gốm — một nguồn sự thật duy nhất cho phần hình học.

File này chỉ chứa SỐ (neo, tỉ lệ, kích thước tham chiếu), không chứa toán và
không import gì. Nhờ vậy mọi phía (arithmetic trong `archetype`, phân loại trong
`silhouette`, từng họ trong `families/`) đọc cùng một bộ số.

Vì sao phải gom về một chỗ: trước đây neo dáng nằm ở `archetype.SHAPE_DEFS`, còn
tỉ lệ thành/chân/vành lại nằm trong `silhouette.extract_lathe_profile` đọc tiếp
qua `PROFILE_SPEC`; sửa một bên thì bên kia vẫn giữ số cũ. Người dùng thấy đúng
triệu chứng: "chỉnh loại này lại ảnh hưởng loại đang ổn".

`anchors`: (t, r/R) với t = 0 ở đáy, 1 ở miệng. Chỉ mô tả HÌNH DÁNG thân; tỉ lệ
H/D thật do `measure_profile` đo trên ảnh.
"""

# ── Dáng ĐỨNG (ảnh là hình chiếu ngang) ────────────────────────────────────────
TALL = {
    "vase": {
        "height": 2.45,
        "radius": 1.15,
        "thickness_ratio": 0.048,
        "foot_ratio": 0.78,
        "foot_height_ratio": 0.055,
        "rim_round_ratio": 0.045,
        "anchors": [
            (0.00, 0.59), (0.06, 0.63), (0.18, 0.80), (0.30, 0.95),
            (0.42, 1.00), (0.52, 0.98), (0.62, 0.85), (0.72, 0.56),
            (0.82, 0.45), (0.92, 0.38), (1.00, 0.35),
        ],
        "height_mm": 220.0,
        "diameter_mm": 120.0,
    },
    "vase-narrow-neck": {
        "height": 2.45,
        "radius": 1.15,
        "thickness_ratio": 0.046,
        "foot_ratio": 0.76,
        "foot_height_ratio": 0.055,
        "rim_round_ratio": 0.045,
        "anchors": [
            (0.00, 0.48), (0.05, 0.55), (0.16, 0.72), (0.30, 0.90),
            (0.42, 1.00), (0.50, 0.94), (0.60, 0.62), (0.70, 0.40),
            (0.80, 0.26), (0.90, 0.225), (1.00, 0.255),
        ],
        "height_mm": 240.0,
        "diameter_mm": 120.0,
    },
    # Bình/cốc trụ men tối (ảnh chồng vase-005): thành gần thẳng, hơi loe về
    # miệng, đáy không thắt mạnh, vành dày bo tròn — không phải nắp cắt phẳng.
    # R47: H/D = 1.915 / (2*0.55) = 1.741. R44 để 1.65 → mesh chiếu ở góc mặc
    # định FE (0.24 rad) ra 1.814, trong khi cốc đơn trong ảnh vase-005 đo trên
    # mask 256px cao/rộng ≈ 1.87 (cốc trái) và 1.90 (cốc trước) → cốc 3D lùn/mập
    # hơn ảnh. 1.741 cho chiếu ≈1.906 khớp cốc thật.
    "vase-tumbler": {
        # R50: R49 đo nhầm vùng Voronoi 39×84 (gộp cả miệng cốc hàng sau phía
        # trên) thành H/W 2.154 → H/D 1.97, render cao gấp ~10% cốc thật. Đo
        # trực tiếp cốc biên trái/phải (mỗi cốc 25% bề rộng pile) được H/W ảnh
        # 1.744 và 1.814; trừ phóng đại góc nâng 0.24 rad cho H/D thật ≈1.60.
        # Chiếu FE 0.24 rad: 1.60·cos+sin = 1.79 ≈ cốc ảnh 1.78.
        "height": 1.760,
        "radius": 0.55,
        # R49: miệng cốc trong ảnh chỉ rộng ≈77% đường kính ngoài (vành dày
        # men tối); thickness_ratio 0.105 để lòng hở 89.5% → nhìn như chậu
        # rộng miệng. 0.22 cho lòng ≈77% và vành bo dày như ảnh.
        "thickness_ratio": 0.22,
        "foot_ratio": 0.82,
        "foot_height_ratio": 0.035,
        "rim_round_ratio": 0.115,
        "anchors": [
            (0.00, 0.82), (0.05, 0.85), (0.14, 0.885), (0.30, 0.92),
            (0.50, 0.95), (0.68, 0.975), (0.82, 0.988),
            (0.93, 0.997), (1.00, 1.00),
        ],
        "height_mm": 150.0,
        "diameter_mm": 77.0,
    },
    "mug": {
        "height": 1.50,
        "radius": 1.05,
        "thickness_ratio": 0.062,
        "foot_ratio": 0.86,
        "foot_height_ratio": 0.045,
        "rim_round_ratio": 0.040,
        "anchors": [
            (0.00, 0.78), (0.06, 0.83), (0.20, 0.92), (0.45, 0.99),
            (0.62, 1.00), (0.82, 0.985), (0.94, 0.97), (1.00, 0.965),
        ],
        "height_mm": 105.0,
        "diameter_mm": 85.0,
    },
    "bowl": {
        "height": 1.20,
        "radius": 1.40,
        "thickness_ratio": 0.080,
        "foot_ratio": 0.72,
        "foot_height_ratio": 0.090,
        "rim_round_ratio": 0.045,
        "anchors": [
            (0.00, 0.33), (0.08, 0.36), (0.20, 0.45), (0.32, 0.57),
            (0.45, 0.65), (0.58, 0.75), (0.70, 0.87), (0.82, 0.95),
            (0.92, 1.00), (1.00, 0.985),
        ],
        "height_mm": 72.0,
        "diameter_mm": 145.0,
    },
    # Bát tròn thường trong ảnh chồng (bowl pile): lòng tròn nông vừa, chân
    # nhỏ, không đế cao/pedestal, không múi lob.
    # R43: H/D = 1.05/(2*1.0) = 0.525 (bản cũ 0.611 làm mọi bát pile bị kéo
    # dài ~16% so với bát thật trong ảnh); neo thân tròn đều hơn thay vì hình nón.
    "bowl-pile": {
        "height": 1.05,
        "radius": 1.00,
        "thickness_ratio": 0.090,
        "foot_ratio": 0.74,
        "foot_height_ratio": 0.050,
        "rim_round_ratio": 0.085,
        "anchors": [
            (0.00, 0.48), (0.05, 0.55), (0.14, 0.67), (0.28, 0.80),
            (0.45, 0.90), (0.62, 0.96), (0.78, 0.99), (0.90, 1.00),
            (0.96, 1.00), (1.00, 0.985),
        ],
        "height_mm": 70.0,
        "diameter_mm": 134.0,
    },
}

# ── Dáng PHẲNG (ảnh là mặt bằng nhìn từ trên) ──────────────────────────────────
# Neo ở đây CHỈ dùng khi ảnh không đo được đường viền; khi đo được thì
# `outline.plan_outline` quyết định hình dạng, và mỗi họ trong `families/`
# (round/square/scalloped/leaf) giữ neo + độ sâu riêng của mình.
FLAT = {
    "plate": {
        "height": 0.32,
        "radius": 1.55,
        "thickness_ratio": 0.048,
        "foot_ratio": 0.66,
        "foot_height_ratio": 0.160,
        "rim_round_ratio": 0.030,
        "anchors": [
            (0.00, 0.42), (0.10, 0.55), (0.24, 0.72), (0.42, 0.87),
            (0.62, 0.96), (0.80, 1.00), (0.92, 1.00), (1.00, 0.99),
        ],
        "height_mm": 32.0,
        "diameter_mm": 220.0,
    },
}

ALL = {**TALL, **FLAT}


def spec(model_type):
    return ALL.get(model_type) or TALL["vase"]
