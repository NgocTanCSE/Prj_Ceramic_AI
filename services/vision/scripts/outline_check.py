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

"""Canh HÌNH DẠNG MẶT BẰNG bằng BÁN KÍNH THEO GÓC (không dùng IoU diện tích).

Vì sao không dùng IoU: đĩa vuông/mép sóng chỉ lệch 2-5% DIỆN TÍCH so với đĩa
tròn nên IoU vẫn 0.92+ trong khi mắt thấy khác hẳn (đó chính là lý do lỗi này
sống sót qua `fidelity.py`). Đại lượng đúng là đường viền theo góc.

Phép đo (sau khi khử phối cảnh để bỏ ảnh hưởng của góc chụp):

    err(θ) = |r_mesh(θ) − r_ảnh(θ)| / r̄

Chạy: python3 services/vision/scripts/outline_check.py
"""

import base64
import cv2
import io
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import main, outline as outline_mod

SAMPLES = "FE/src/data/processed"

# Nhiễu biên của mask 256px ≈ 1px / 83px ≈ 1.2%. Cho phép trung bình 2%,
# đỉnh 6% — đủ chặt để bắt "đĩa vuông bị dựng thành tròn" (sai 5-7%).
MAX_MEAN_ERR = 0.020
MAX_PEAK_ERR = 0.060

DISH_FAMILIES = {"plate-round", "plate-square", "plate-scalloped", "plate-leaf"}


def mesh_outline(scene, bins=96):
    """r(θ) của mesh nhìn từ trên. Sau `_to_y_up` mặt bằng là (x, z).

    Chỉ số bin i ứng với ĐÚNG góc θ = −π + 2πi/bins; phía so sánh phải dùng
    cùng quy ước này (trước đây mesh cộng π còn tham chiếu không, nên hai vế
    lệch nhau 180° — che lỗi ở mọi mẫu có θ_fit ≈ 180° như plate-004).
    """
    v = scene.vertices
    ang = np.arctan2(v[:, 2], v[:, 0])
    rad = np.hypot(v[:, 0], v[:, 2])
    # R16c: bin đặt giữa tại i·2π/bins — trùng quy ước `outline.radii`.
    idx = np.floor((ang % (2 * np.pi)) / (2 * np.pi) * bins + 0.5).astype(int) % bins
    out = np.zeros(bins)
    np.maximum.at(out, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    if int(seen.sum()) < bins // 2:
        return None
    grid = np.arange(bins, dtype=np.float64)
    out = np.interp(grid, grid[seen], out[seen])
    return out / max(1e-9, out.mean())


def compare(res, mask):
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
        file_type="glb",
        force="mesh",
    )
    r_mesh = mesh_outline(scene)
    if r_mesh is None:
        return None
    # R50d: lá không deproject (silhouette = mặt bằng) — tham chiếu cùng quy ước.
    deproject = res.get("family") != "plate-leaf"
    ref = outline_mod.plan_outline(mask, deproject=deproject)
    if ref is None:
        return None
    # `radii[i]` ứng với góc tuyệt đối i·2π/bins (R16c), `theta` = 0.
    theta0 = float(ref.get("theta") or 0.0)
    r_ref = np.asarray(ref["radii"], dtype=np.float64)
    bins = len(r_ref)
    ang = np.arange(len(r_mesh)) / len(r_mesh) * 2 * np.pi
    pos = ((ang - theta0) % (2 * np.pi)) / (2 * np.pi) * bins
    i0 = np.floor(pos).astype(int) % bins
    i1 = (i0 + 1) % bins
    f = pos - np.floor(pos)
    r_ref = r_ref[i0] * (1 - f) + r_ref[i1] * f
    err = np.abs(r_mesh - r_ref)
    return {
        "mean": float(err.mean()),
        "peak": float(err.max()),
        "family": res.get("family") or "plate-round",
        "photoAmp": ref["amplitude"],
        "meshAmp": round(float(np.abs(r_mesh - 1.0).max()), 4),
    }


def photo_top_radial(mask, bins=96, deproject=True):
    """r(θ) của mặt bằng ảnh nhìn TỪ TRÊN, độc lập với `outline.plan_outline`.

    Lấy contour mask → fit ellipse → khử phối cảnh bằng kéo dọc trục y ảnh
    1/sin(e) (sin e = minor/major của ellipse fit) → bin theo góc TUYỆT ĐỐI
    của ảnh. Trả (r chuẩn hoá, góc trục = 0). `deproject=False` (R50d — lá):
    dùng thẳng silhouette ảnh làm mặt bằng, không kéo theo ellipse.
    """
    m = (np.asarray(mask) > 0).astype(np.uint8)
    contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    if len(contour) < 12:
        return None
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a, b = max(d1, d2) / 2.0, min(d1, d2) / 2.0
    if a <= 1e-6 or b <= 1e-6:
        return None
    sin_e = max(0.05, min(1.0, b / a)) if deproject else 1.0
    pts = contour.reshape(-1, 2).astype(np.float64) - np.array([cx, cy])
    rx = pts[:, 0]
    ry = pts[:, 1] / sin_e
    ang_abs = np.arctan2(ry, rx)
    rad = np.hypot(rx, ry)
    # R16c: bin đặt giữa (idx = floor(ang·bins/2π + 0.5)) — cùng quy ước radii.
    idx = np.floor(ang_abs % (2 * np.pi) / (2 * np.pi) * bins + 0.5).astype(int) % bins
    out = np.zeros(bins)
    np.maximum.at(out, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    grid = np.arange(bins, dtype=np.float64)
    out = np.interp(grid, grid[seen], out[seen])
    # R16d: làm mượt CÙNG kernel với `outline.plan_outline` (5 trên 96 hướng
    # ≈ 19°) trước khi chuẩn hoá. Đây là phép lọc đối xứng hai vế (outline
    # cũng lọc trước khi trả `radii`). Đo khi chỉ lọc outline: đỉnh lá plate-001
    # hụt 3.5% ở bin 24 (peak 0.069 > 0.060); lọc cả ảnh: peak 0.027.
    kernel = np.array([1.0, 2.0, 3.0, 2.0, 1.0])
    kernel = kernel / kernel.sum()
    padded = np.concatenate([out[-2:], out, out[:2]])
    out = np.convolve(padded, kernel, mode="same")[2:-2]
    out /= max(1e-9, out.mean())
    return out, 0.0


def mesh_top_radial(scene, bins=96):
    """r(θ) của mesh nhìn từ trên, θ = atan2(z_world, x) — TRÙNG góc ảnh.

    Sau `_to_y_up`: x_world = x_ảnh, z_world = +y_ảnh (y ảnh hướng xuống), nên
    atan2(z_world, x) chính là atan2(y_ảnh, x). Đây là phép đo TRỰC TIẾP trên
    đỉnh mesh: không đi qua `plan_outline`/`apply_plan_outline`, nên không thể
    "hai vế cùng sai cùng hướng" như phép `compare` cũ.
    """
    v = scene.vertices
    ang = np.arctan2(v[:, 2], v[:, 0])
    rad = np.hypot(v[:, 0], v[:, 2])
    # R16c: bin đặt giữa — cùng quy ước `outline.radii` / `photo_top_radial`.
    idx = np.floor(ang % (2 * np.pi) / (2 * np.pi) * bins + 0.5).astype(int) % bins
    out = np.zeros(bins)
    np.maximum.at(out, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    if int(seen.sum()) < bins // 2:
        return None
    grid = np.arange(bins, dtype=np.float64)
    out = np.interp(grid, grid[seen], out[seen])
    return out / max(1e-9, out.mean())


def direct_top_compare(res, mask, bins=96):
    """So bán kính top-view của MESH với ẢNH — KHÔNG xoay, KHÔNG shift.

    Bất biến R16b: đĩa phải khớp ảnh ngay ở shift 0°; `bestShiftBins` chỉ để
    chẩn đoán — lệch 180° (48 bin) nghĩa là quy ước góc bị lật.
    """
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
        file_type="glb",
        force="mesh",
    )
    r_mesh = mesh_top_radial(scene, bins)
    if r_mesh is None:
        return None
    got = photo_top_radial(mask, bins, deproject=res.get("family") != "plate-leaf")
    if got is None:
        return None
    r_photo, theta = got
    err = np.abs(r_mesh - r_photo)
    best_err, best_shift = 0.0, 0
    first = True
    for s in range(bins):
        e = float(np.abs(r_mesh - np.roll(r_photo, s)).mean())
        if first or e < best_err:
            first, best_err, best_shift = False, e, s
    if best_shift > bins // 2:
        best_shift -= bins
    return {
        "mean": float(err.mean()),
        "peak": float(err.max()),
        "bestMean": best_err,
        "bestShiftBins": int(best_shift),
        "thetaDeg": round(math.degrees(theta), 1),
    }


def run():
    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        res = main._process(raw, "pottery-" + name, options=main.Options(autoIsolate=True))
        if res["status"] == "rejected" or not res.get("glbBase64"):
            rows.append((name, res["status"], res.get("family"), None))
            continue
        mask = np.asarray(
            Image.open(io.BytesIO(base64.b64decode(res["maskPng"].split(",", 1)[1])))
        ) > 128
        stat = compare(res, mask)
        direct = direct_top_compare(res, mask) if res.get("family") in DISH_FAMILIES else None
        rows.append((name, res["status"], res.get("family"), stat, direct))
    return rows


if __name__ == "__main__":
    rows = run()
    print(f"{'name':<11} {'status':<9} {'family':<15} {'mean':>7} {'peak':>7} "
          f"{'photoAmp':>8} {'meshAmp':>8} | {'top0':>7} {'tPeak':>7} {'best@°':>8}")
    fails = []
    for name, status, family, stat, direct in rows:
        if stat is None:
            print(f"{name:<11} {status:<9} {str(family):<15}        —")
            continue
        dish = family in DISH_FAMILIES
        bad = dish and (stat["mean"] > MAX_MEAN_ERR or stat["peak"] > MAX_PEAK_ERR)
        if direct is not None:
            bad = bad or direct["mean"] > MAX_MEAN_ERR or direct["peak"] > MAX_PEAK_ERR
            if direct["bestShiftBins"] != 0 and direct["bestMean"] < direct["mean"] * 0.5:
                bad = True
        if bad:
            fails.append(name)
        line = (f"{name:<11} {status:<9} {str(family):<15} {stat['mean']:>7.3f} "
                f"{stat['peak']:>7.3f} {stat['photoAmp']:>8.3f} {stat['meshAmp']:>8.3f}")
        if direct is not None:
            line += (f" | {direct['mean']:>7.4f} {direct['peak']:>7.3f} "
                     f"{direct['bestShiftBins'] * 360.0 / 96:>+7.0f}°")
        line += ('  FAIL' if bad else ('  (không phải đĩa — bỏ qua)' if not dish else ''))
        print(line)
    print()
    print(f"FAIL ({len(fails)}): {fails}" if fails
          else "PASS — mọi đĩa có đường viền mặt bằng khớp ảnh")
