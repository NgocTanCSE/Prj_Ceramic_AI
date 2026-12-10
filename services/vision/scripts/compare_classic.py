import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, "services/vision")
from app import mask as M

SAMPLES = "FE/src/data/processed"


def classic_mask(bgr):
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    h, w = gray.shape
    corners = [otsu[0, 0], otsu[0, w - 1], otsu[h - 1, 0], otsu[h - 1, w - 1]]
    if sum(1 for c in corners if c > 127) >= 3:
        otsu = 255 - otsu
    kernel = np.ones((5, 5), np.uint8)
    m = cv2.morphologyEx(otsu, cv2.MORPH_OPEN, kernel, iterations=2)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, kernel, iterations=3)
    n, labels, stats, _ = cv2.connectedComponentsWithStats((m > 127).astype(np.uint8), 8)
    if n > 1:
        idx = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        m = np.where(labels == idx, 255, 0).astype(np.uint8)
    return (m > 127).astype(np.uint8)


def iou(a, b):
    u = int((a | b).sum())
    return float((a & b).sum() / u) if u else 0.0


def boundary_err(a, b):
    ka = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    ea = (a - cv2.erode(a, ka)).astype(bool)
    eb = (b - cv2.erode(b, ka)).astype(bool)
    da = cv2.distanceTransform((~ea).astype(np.uint8), cv2.DIST_L2, 3)[eb]
    db = cv2.distanceTransform((~eb).astype(np.uint8), cv2.DIST_L2, 3)[ea]
    return float((da.mean() + db.mean()) / 2.0)


seg = M.Segmenter("u2netp", long_edge=256)
rows = []
for fn in sorted(os.listdir(SAMPLES)):
    if not fn.endswith(".png"):
        continue
    name = fn.replace("pottery-", "").replace(".png", "")
    bgr = cv2.imread(os.path.join(SAMPLES, fn))
    rembg_mask, _ = seg.alpha_mask(open(os.path.join(SAMPLES, fn), "rb").read())
    rembg_mask = cv2.resize(rembg_mask, (bgr.shape[1], bgr.shape[0]), interpolation=cv2.INTER_NEAREST)
    cls = classic_mask(bgr)
    rem_hole = rembg_mask.sum()
    cls_hole = cls.sum()
    rows.append((name, iou(cls, rembg_mask), boundary_err(cls, rembg_mask), int(cls_hole), int(rem_hole)))

print(f"{'name':<11} {'IoU vs rembg':>12} {'edgeErr px':>11} {'classic px':>10} {'rembg px':>9}")
for r in rows:
    print(f"{r[0]:<11} {r[1]:>12.3f} {r[2]:>11.2f} {r[3]:>10} {r[4]:>9}")
vals = [r[1] for r in rows]
print()
print(f"mean IoU={np.mean(vals):.3f}  min={np.min(vals):.3f}")
