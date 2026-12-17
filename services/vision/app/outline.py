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


def _polar_outline(contour, cx, cy, theta, stretch, bins):
    """r(θ) quanh tâm, sau khi xoay −θ và kéo trục phụ theo `stretch`."""
    pts = contour.reshape(-1, 2).astype(np.float64) - np.array([cx, cy])
    ca, sa = np.cos(-theta), np.sin(-theta)
    rx = pts[:, 0] * ca - pts[:, 1] * sa
    ry = (pts[:, 0] * sa + pts[:, 1] * ca) * stretch
    ang = (np.arctan2(ry, rx) + np.pi) / (2.0 * np.pi) * bins
    rad = np.hypot(rx, ry)
    idx = ang.astype(int) % bins
    radii = np.zeros(bins)
    np.maximum.at(radii, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    if int(seen.sum()) < bins // 2:
        return None
    grid = np.arange(bins, dtype=np.float64)
    return np.interp(grid, grid[seen], radii[seen])


def plan_outline(mask, bins=OUTLINE_BINS):
    """Đường viền MẶT BẰNG chuẩn hoá của một vật phẳng.

    Trả `radii` với trung bình = 1.0 để nhân trực tiếp vào bán kính profile,
    và các số đo dùng để phân loại (`families.classify_dish`).

    `bins` hướng, `radii[i]` ứng với góc `2π·i/bins`, đo từ trục +x của ẢNH
    (x sang phải, y xuống dưới). Bên mesh đổi sang toạ độ thế giới bằng
    `theta = atan2(-y_image, x_image)` — xem `plate_mesh.apply_plan_outline`.
    """
    contour = _contour_of(mask)
    if contour is None:
        return None
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a, b = max(d1, d2) / 2.0, min(d1, d2) / 2.0
    if a <= 1e-6 or b <= 1e-6:
        return None
    theta = np.radians(ang if d1 >= d2 else ang + 90.0)
    radii = _polar_outline(contour, cx, cy, theta, a / b, bins)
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
        # Góc của TRỤC DÀI ellipse trong hệ ảnh. `radii[0]` ứng với hướng này,
        # không phải hướng +x. Bên mesh phải trừ đi góc này khi tra outline —
        # nếu không, vật bất đối xứng (đĩa lá) bị xoay lệch: đo được sai 7.3%
        # bán kính trung bình trong khi biên độ đã khớp tuyệt đối.
        "theta": round(float(theta), 6),
        "aspect": round(float(a / b), 4),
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
