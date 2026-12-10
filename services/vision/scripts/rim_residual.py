import os
import sys

import cv2
import numpy as np

sys.path.insert(0, "services/vision")
from app import mask as M, pipeline as P

SAMPLES = "FE/src/data/processed"


def ellipse_params(mask):
    cnts, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cnt = max(cnts, key=cv2.contourArea)
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(cnt)
    a = max(d1, d2) / 2.0
    b = min(d1, d2) / 2.0
    th = np.radians(ang if d1 >= d2 else ang + 90.0)
    return float(cx), float(cy), a, b, th


def ray_radii(mask, cx, cy, rays=180):
    h, w = mask.shape
    th = np.linspace(0.0, 2.0 * np.pi, rays, endpoint=False)
    steps = np.arange(0.0, float(np.hypot(w, h)), 0.1)
    xi = np.clip((cx + np.cos(th)[:, None] * steps[None, :]).astype(np.int32), 0, w - 1)
    yi = np.clip((cy + np.sin(th)[:, None] * steps[None, :]).astype(np.int32), 0, h - 1)
    inside = mask[yi, xi] > 0
    radii = np.zeros(rays)
    for i in range(rays):
        out = np.nonzero(~inside[i])[0]
        radii[i] = steps[out[0]] if out.size else steps[-1]
    return th, radii


def ellipse_radius(th, a, b, th_rot):
    phi = th - th_rot
    c2 = np.cos(phi) ** 2
    s2 = np.sin(phi) ** 2
    return (a * b) / np.sqrt(b * b * c2 + a * a * s2)


def harmonic(sig, rays, lo=3, hi=14):
    spec = np.fft.rfft(sig)
    amps = np.abs(spec) * 2.0 / rays
    k, a = 0, 0.0
    for i in range(lo, min(hi, len(amps) - 1) + 1):
        if amps[i] > a:
            a, k = float(amps[i]), i
    return k, a


print(f"{'case':<12} {'A_mean':>7} {'A_ellipse':>10} {'k':>3} {'aspect':>7}")
seg = M.Segmenter("u2netp", long_edge=256)

cases = []
for a, b in [(60, 58), (75, 74), (80, 62), (90, 70), (95, 60)]:
    canvas = np.zeros((256, 256), np.uint8)
    cv2.ellipse(canvas, (128, 128), (a, b), 12, 0, 360, 255, -1)
    cases.append((f"ellipse{a}x{b}", (canvas > 127).astype(np.uint8)))
for n in ["plate-002", "plate-003", "plate-004", "plate-005", "plate-006"]:
    cases.append((n, seg.alpha_mask(open(os.path.join(SAMPLES, f"pottery-{n}.png"), "rb").read())[0]))

for name, m in cases:
    cx, cy, a, b, th_rot = ellipse_params(m)
    ang, radii = ray_radii(m, cx, cy)
    valid = radii > 0
    mean_r = radii[valid].mean()
    a_mean = harmonic((radii - mean_r) / mean_r * valid, len(radii))
    ell_r = ellipse_radius(ang, a, b, th_rot)
    resid = (radii - ell_r) / np.maximum(ell_r, 1e-6)
    a_ell = harmonic(resid * valid, len(radii))
    print(f"{name:<12} {a_mean[1]:7.4f} {a_ell[1]:10.4f} {a_ell[0]:3d} {max(a,b)/max(min(a,b),1e-6):7.3f}")
