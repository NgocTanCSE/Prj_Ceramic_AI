"""Canh HÌNH DẠNG MẶT BẰNG bằng BÁN KÍNH THEO GÓC (không dùng IoU diện tích).

Vì sao không dùng IoU: đĩa vuông/mép sóng chỉ lệch 2-5% DIỆN TÍCH so với đĩa
tròn nên IoU vẫn 0.92+ trong khi mắt thấy khác hẳn (đó chính là lý do lỗi này
sống sót qua `fidelity.py`). Đại lượng đúng là đường viền theo góc.

Phép đo (sau khi khử phối cảnh để bỏ ảnh hưởng của góc chụp):

    err(θ) = |r_mesh(θ) − r_ảnh(θ)| / r̄

Chạy: python3 services/vision/scripts/outline_check.py
"""

import base64
import math
import os
import sys

import numpy as np
import trimesh
from PIL import Image
import io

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
    idx = (((ang + np.pi) / (2 * np.pi)) * bins).astype(int) % bins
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
    ref = outline_mod.plan_outline(mask)
    if ref is None:
        return None
    # `radii[0]` ứng với TRỤC DÀI ellipse, không phải +x ảnh — xoay về đúng hệ
    # của mesh (theta_mesh = atan2(z, x)) trước khi so.
    theta0 = float(ref.get("theta") or 0.0)
    r_ref = np.asarray(ref["radii"], dtype=np.float64)
    bins = len(r_ref)
    # Bin i của mesh ứng với θ = −π + 2πi/n. Ảnh: radii[0] ứng với θ_fit, nên
    # chỉ số cần tra là ((θ − θ_fit) mod 2π).
    pos = ((np.arange(len(r_mesh)) / len(r_mesh) * 2 * np.pi - np.pi - theta0)
           % (2 * np.pi)) / (2 * np.pi) * bins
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
        rows.append((name, res["status"], res.get("family"), compare(res, mask)))
    return rows


if __name__ == "__main__":
    rows = run()
    print(f"{'name':<11} {'status':<9} {'family':<15} {'mean':>7} {'peak':>7} "
          f"{'photoAmp':>8} {'meshAmp':>8}")
    fails = []
    for name, status, family, stat in rows:
        if stat is None:
            print(f"{name:<11} {status:<9} {str(family):<15}        —")
            continue
        dish = family in DISH_FAMILIES
        bad = dish and (stat["mean"] > MAX_MEAN_ERR or stat["peak"] > MAX_PEAK_ERR)
        if bad:
            fails.append(name)
        print(f"{name:<11} {status:<9} {str(family):<15} {stat['mean']:>7.3f} "
              f"{stat['peak']:>7.3f} {stat['photoAmp']:>8.3f} {stat['meshAmp']:>8.3f}"
              f"{'  FAIL' if bad else ('  (không phải đĩa — bỏ qua)' if not dish else '')}")
    print()
    print(f"FAIL ({len(fails)}): {fails}" if fails
          else "PASS — mọi đĩa có đường viền mặt bằng khớp ảnh")
