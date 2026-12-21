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

SILHOUETTE_MAX_RADIUS = 1.30
# R5: ngưỡng này chỉ để bỏ NHIỄU mask ở hai đầu dải, không phải để "làm gọn"
# dáng. 0.35 từng cắt mất cổ bình (rTop ~0.37) và hàng đáy bát.
BODY_ROW_KEEP_RATIO = 0.12
# Trục đối xứng vẫn đo trên phần thân dày để không bị cổ/vai kéo lệch.
AXIS_ROW_KEEP_RATIO = 0.35
HEIGHT_ROW_MIN_RATIO = 0.10
HANDLE_HOLE_MIN_PX = 300
MULTI_VESSEL_MIN_RUN_FRAC = 0.22
MULTI_VESSEL_CLOSE_FRAC = 0.85
MULTI_VESSEL_THRESHOLD = 0.04
ELLIPSE_TOP_DOWN_IOU = 0.90
PILE_WIDEST_AT = 0.40
PILE_TOP_RATIO = 0.40
PROFILE_SAMPLES = 112
# R34: cũ 9.0 làm nhoè cung miệng/vành loe; R43: 3.0 để thân bớt gợn răng cưa
# từ mask 256px (vase-001/mug-003) nhưng vẫn giữ loe miệng/chân (edge-adaptive).
SMOOTH_SIGMA = 2.2
ASYM_RATIO = 0.12
PLATE_MAX_HEIGHT_RATIO = 0.47
BOWL_MAX_HEIGHT_RATIO = 0.75
BOWL_MIN_RIM_RATIO = 0.88

# R7d: đo góc nâng từ CUNG ELLIPSE MIỆNG bằng fit bậc hai w² = a·d + b·d² trên
# L hàng đầu: cung vành bán kính R chiếu thành w² = 2R·sin(e)·d − d² (d = hàng
# cách đỉnh), nên sin e = √(−1/b). Chọn L có rms ≤ tol·maxR và d0 = −a/2b sát L
# nhất. Đo trên hình tổng hợp: e 10/20/30° lệch ≤ 0.5°, H/D lệch ≤ 2.5%.
ELEVATION_ARC_TOL_REL = 0.03
ELEVATION_ARC_MAX_L = 95
ELEVATION_ARC_MIN_L = 4
ELEVATION_ARC_MAX_SIN2 = 0.88
# Bán kính vành đo được phải ≥ ngưỡng này (tỉ lệ maxR) mới tin cung; nếu không
# (miệng hẹp, nắp/núm trên cốc như mug-003, tay quai) → dùng phép đo cũ.
# Đo được: vase-003 rim=0.66 → nếu tin cung thì capDark 60.8 (fail >60);
# loại cung → giữ góc cũ 7.6° và capDark 44.0.
ELEVATION_ARC_MIN_RIM_FRAC = 0.70
# Đáy cung ellipse cũng nằm trong silhouette: w² = α·d + β·d² với β = −1/sin²e
# cố định; R_foot = α·sin(e)/2 (trung vị qua các L khớp rms).
FOOT_ARC_TOL_REL = 0.03
FOOT_ARC_MAX_L = 75
# R41: fit cung đáy chỉ đủ dài để dùng cho góc nâng khi L ≥ ngưỡng này; cung
# 6 hàng (vase-001) khớp rms thấp nhưng bán kính/góc bị nhiễu bởi chân loe.
FOOT_ELEV_MIN_L = 8
# R41: bình có bán kính cung trên ≥ tỉ lệ này của maxR là bình miệng loe rộng
# (vase-006 ≈0.93); bình vai thuôn/miệng hẹp có tỉ lệ 0.4–0.7.
VASE_WIDE_RIM_FRAC = 0.70

# Góc nâng TIN ĐƯỢC của một silhouette. Ảnh chụp sản phẩm gốm thật hầu như luôn
# ở 0–40°: máy ảnh đặt ngang tầm món hàng, không bao giờ chúc xuống 77°. Khi phép
# đo từ silhouette trả về góc lớn hơn trần này thì nguyên nhân KHÔNG phải "ảnh
# chụp từ trên cao", mà là silhouette **không phải một vật tròn xoay** — chồng bát
# (bowl-001 → 48.6°), đống bát (bowl-003 → 77.3°), hoặc vật nằm nghiêng.
#
# Đo được hậu quả nếu vẫn dùng góc đó: `extract_lathe_profile` bù `1/cos(e)`:
#   bowl-001  1/cos(48.6°) = 1.51 → H/D 1.006 so với ảnh 0.614  (phồng 1.64x)
#   bowl-003  1/cos(77.3°) = 4.55 → H/D 2.647 so với ảnh 0.485  (phồng 5.46x)
# Một chiếc bát cao gấp 2.6 lần đường kính là thứ không ai bưng được.
# Dáng có góc nâng 10–15° thì bù 1.02, vô hại, và H/D khớp ảnh trong 7–22%.
#
# Trần 45°: dưới ngưỡng này phép bù còn nhỏ hơn 1.41x; vượt qua nghĩa là phép đo
# đã mất căn cứ. Khi vượt trần, KHÔNG dùng góc — dựng thẳng từ silhouette (như
# `elevation = 0`), chấp nhận hơi thấp hơn là phóng một cái bát thành cái ống.
MAX_TRUSTED_ELEVATION_DEG = 45.0

PLATEATE_MIN_ASPECT_PX = 8
MEASURE_RESOLUTION = 256
MODULATION_RAYS = 360
MODULATION_ALT_RAYS = 256
MODULATION_MIN_AMPLITUDE = 0.010
MODULATION_MAX_AMPLITUDE = 0.080
MODULATION_MIN_HARMONIC = 3
MODULATION_MAX_HARMONIC = 14
MODULATION_MIN_SHALLOW_ASPECT = 1.35
MODULATION_SERIES_MIN_AMPLITUDE = 0.0025
MODULATION_SERIES_RATIO = 0.30
MODULATION_SERIES_MAX_TERMS = 4
RIM_TOP_MIN_DROP = 0.10
RIM_TOP_KEEP = 0.99
# R6: phần sau đỉnh phải ngắn hơn ngần này mới coi là "vành phẳng nhìn ngang".
RIM_FLATTEN_MAX_FRAC = 0.10
RIM_CAP_MAX_FRAC_VASE = 0.20
RIM_DEPROJECT_MIN_SIN = 0.10
RIM_DEPROJECT_MAX_SIN = 0.86
WALL_THICKNESS_MM = 4.0
WALL_THICKNESS_MIN_MM = 3.0
WALL_THICKNESS_MAX_MM = 5.0
GLB_ROUGHNESS = 0.15
GLB_METALLIC = 0.0
GLB_TEXTURE_SIZE = 1024
GLB_MESH_THETA_SEGMENTS = 128
GLB_MESH_HEIGHT_SEGMENTS = 96
REFERENCE_HEIGHT_MM = 220.0
REFERENCE_DIAMETER_MM = 120.0
