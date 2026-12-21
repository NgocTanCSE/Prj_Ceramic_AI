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

"""Hình dạng MẶT BẰNG của vật phẳng (đĩa): đường viền thật + họ dáng.

Vì sao cần file riêng: đường viền đĩa là dữ liệu 2D ĐẦY ĐỦ — đĩa vuông, đĩa
mép sóng (scallop), đĩa lá đều khác nhau ở cùng một chỗ: bán kính theo góc.
Trước đây chỗ này chỉ được chuyển thành 4 hài Fourier với biên độ chặn 0.08,
nên mọi đĩa đều ra gần tròn. Đo trước khi sửa (plan-IoU, chiếu mesh từ trên):

    plate-005 (tròn)      0.957
    plate-003 (vuông)     0.875
    plate-002 (sóng)      0.742
    plate-004 (sóng)      0.576

Ở đây đường viền được lấy TRỰC TIẾP (không qua FFT), sau khi khử phối cảnh
(deproject): đĩa nhìn nghiêng thì mặt bằng thật là ellipse đã bị bóp theo
cos(góc nâng), nên phải kéo lại theo tỉ lệ trục của ellipse fit.

Dùng cho: `plate` (vật phẳng nhìn từ trên). KHÔNG dùng cho bình/cốc/bát — ảnh
của chúng là hình chiếu NGANG, đường viền không phải mặt bằng.
"""

import cv2
import numpy as np

# Đường viền lấy bao nhiêu hướng. 96 đủ để giữ 8 thuỳ (mép sóng) mà vẫn mượt;
# 256 chỉ thêm nhiễu biên của mask.
OUTLINE_BINS = 96


def _contour_of(mask):
    contours, _ = cv2.findContours(
        (np.asarray(mask) > 0).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE
    )
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    if len(contour) < 12:
        return None
    return contour


def _polar_outline(contour, cx, cy, stretch_y, bins):
    """r(θ) quanh tâm trong mặt bằng ĐÃ khử phối cảnh.

    R16b: camera nâng góc e quanh trục NGANG của ảnh (trục x) nên đĩa tròn
    trong mặt bằng bị NÉN dọc trục y ảnh đúng sin(e) = b/a của ellipse fit.
    Khử phối cảnh đúng là kéo dọc trục y ảnh lên `stretch_y = 1/sin(e)` —
    KHÔNG xoay theo trục dài ellipse rồi kéo trục phụ (cách cũ): với đĩa lá
    nghiêng 108° (plate-001) cách cũ kéo lệch hướng nên mặt bằng bị méo, IoU
    0.627; kéo dọc trục y cho IoU 0.936.

    Bin i ứng với góc ẢNH TUYỆT ĐỐI θ = 2πi/bins (x phải, y xuống), không
    cộng π (bản cũ cộng π làm radii lật 180° so với ảnh), không xoay theta
    nên `theta = 0`. `mesh.apply_plan_outline` tra bin theo atan2(-y_rev, x)
    = atan2(y_ảnh, x) — trùng đúng góc này.

    R16c: bin i là bin ĐẶT GIỮA tại θ = 2πi/bins (idx = floor(θ·bins/2π + 0.5)),
    không phải bin [i, i+1) như bản index bằng floor. Trước đây `radii[i]` là
    max của bin bắt đầu ở i·step (tâm lệch nửa bin ≈ 1.9°), còn mesh lại nội
    suyến radii tại đúng i·step ⇒ đỉnh đĩa lá bị lệch nửa bin: đo mesh top vs
    ảnh plate-001 mean 0.0203/peak 0.129; đặt giữa thì 0.0119/peak 0.056.
    """
    pts = contour.reshape(-1, 2).astype(np.float64) - np.array([cx, cy])
    rx = pts[:, 0]
    ry = pts[:, 1] * stretch_y
    ang = (np.arctan2(ry, rx) % (2.0 * np.pi)) / (2.0 * np.pi) * bins
    rad = np.hypot(rx, ry)
    idx = np.floor(ang + 0.5).astype(int) % bins
    radii = np.zeros(bins)
    np.maximum.at(radii, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    if int(seen.sum()) < bins // 2:
        return None
    grid = np.arange(bins, dtype=np.float64)
    return np.interp(grid, grid[seen], radii[seen])


def plan_outline(mask, bins=OUTLINE_BINS, deproject=True):
    """Đường viền MẶT BẰNG chuẩn hoá của một vật phẳng.

    Trả `radii` với trung bình = 1.0 để nhân trực tiếp vào bán kính profile,
    và các số đo dùng để phân loại (`families.classify_dish`).

    `bins` hướng, `radii[i]` ứng với góc ẢNH TUYỆT ĐỐI `2π·i/bins`, đo từ trục
    +x của ẢNH (x sang phải, y xuống dưới), là tâm của bin thứ i (R16c). `theta`
    luôn 0 vì đã khử phối cảnh theo trục ảnh; mesh dùng cùng góc (xem
    `apply_plan_outline`).

    `deproject=False` (R50d — lá): hình lá dài SẴN nên tỉ lệ ellipse không
    phân biệt được độ dài lá với góc chụp; kéo trục y theo 1/sin_e làm lá thành
    2:1 giả. Khi đó mặt bằng = đúng silhouette ảnh nhìn từ trên (stretch=1),
    `elevationDeg=90`, `deprojected=False`.
    """
    contour = _contour_of(mask)
    if contour is None:
        return None
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a, b = max(d1, d2) / 2.0, min(d1, d2) / 2.0
    if a <= 1e-6 or b <= 1e-6:
        return None
    theta = 0.0
    sin_e = max(0.05, min(1.0, b / a))
    stretch_y = (1.0 / sin_e) if deproject else 1.0
    radii = _polar_outline(contour, cx, cy, stretch_y, bins)
    if radii is None:
        return None

    # Làm mượt vòng tròn: mask 256px để lại răng cưa 1-2px, đủ để tạo hài bậc
    # cao giả. Kernel 5 trên 96 hướng ≈ 19°, vẫn giữ được 6-8 thuỳ thật.
    kernel = np.array([1.0, 2.0, 3.0, 2.0, 1.0])
    kernel = kernel / kernel.sum()
    padded = np.concatenate([radii[-2:], radii, radii[:2]])
    radii = np.convolve(padded, kernel, mode="same")[2:-2]

    mean_r = float(radii.mean())
    if mean_r <= 1e-6:
        return None
    norm = radii / mean_r

    spec = np.abs(np.fft.rfft(norm - 1.0)) * 2.0 / bins
    k = {i: float(spec[i]) for i in range(1, min(10, len(spec)))}

    return {
        "radii": [round(float(v), 5) for v in norm],
        "bins": int(bins),
        # `radii[0]` ứng với trục +x ẢNH (đã khử phối cảnh dọc trục y) nên góc
        # trục là 0; giữ khoá `theta` cho tương thích với `data_archetype`.
        "theta": 0.0,
        "aspect": round(float(a / b), 4),
        "elevationDeg": (
            round(float(np.degrees(np.arcsin(sin_e))), 2) if deproject else 90.0
        ),
        "deprojected": bool(deproject),
        "harmonics": {f"k{key}": round(val, 4) for key, val in k.items()},
        # Biên độ lớn nhất của đường viền — dùng để biết có nên áp hay không.
        "amplitude": round(float(np.abs(norm - 1.0).max()), 4),
    }
    # KHÔNG phân loại họ ở đây: `families.classify_dish` là nguồn duy nhất
    # (R13 — hai bộ phân loại cho cùng một câu hỏi sẽ trả hai đáp án khác nhau;
    # đã xảy ra: hàm này gọi plate-001 là "round", classify_dish gọi "leaf").


def sample_outline(outline, theta):
    """Lấy bán kính chuẩn hoá tại `theta` (radian, hệ của `radii`)."""
    bins = int(outline["bins"])
    radii = np.asarray(outline["radii"], dtype=np.float64)
    pos = (np.asarray(theta, dtype=np.float64) % (2.0 * np.pi)) / (2.0 * np.pi) * bins
    i0 = np.floor(pos).astype(int) % bins
    i1 = (i0 + 1) % bins
    frac = pos - np.floor(pos)
    return radii[i0] * (1.0 - frac) + radii[i1] * frac
