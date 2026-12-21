// Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { gotoHome, sidebarNav, NAV } from './helpers.js';

/**
 * Framing (bố cục khung hình 3D) — đo trực tiếp silhouette trên pixel canvas.
 *
 * Với 3 mẫu đại diện (bình cao, cốc có quai, đĩa lá dẹt):
 *   1. nạp qua UI Thư viện mẫu → "Nạp vào 3D", chờ GLB ổn định;
 *   2. dừng auto-rotate, bấm "Chính diện";
 *   3. đo bbox vật thể từ pixel canvas (tách nền/bóng studio ấm−nhạt giống
 *      metrics.py của verify24: saturation / cool cast / high-frequency seed +
 *      morphology + flood-fill lỗ + connected component lớn nhất gần tâm);
 *   4. kéo ngang ~196px (≈90°) rồi đo lại.
 *
 * Yêu cầu:
 *   - vật không chạm mép: bbox cách mỗi mép ≥ 5% kích thước canvas;
 *   - chính diện: max(bboxW/w, bboxH/h) ∈ [0.58, 0.88];
 *   - sau xoay 90°: max(bboxW/w, bboxH/h) ∈ [0.50, 0.92], vẫn không chạm mép.
 *
 * Ảnh chụp canvas (mặc định + sau xoay 90°) ghi vào /tmp/opencode/framing_shots/.
 */

const SHOTS_DIR = '/tmp/opencode/framing_shots';
const SAMPLES = [
  { id: 'vase-001', label: 'bình cao' },
  { id: 'mug-001', label: 'cốc có quai' },
  { id: 'plate-001', label: 'đĩa lá dẹt' },
];

/** Chờ GLB thật đã dựng xong và ổn định (không bị phôi tham số thay thế). */
async function waitForGlbSettled(page, { timeout = 150_000, settleMs = 2500 } = {}) {
  const start = Date.now();
  let prev = null;
  let stableSince = null;
  while (Date.now() - start < timeout) {
    const snap = await page.evaluate(() => {
      const d = window.__ceramicDiag?.();
      return d ? `${d.isGlb}|${d.hasBody}` : null;
    });
    if (snap === 'true|true' && snap === prev) {
      if (stableSince === null) stableSince = Date.now();
      if (Date.now() - stableSince >= settleMs) return;
    } else {
      stableSince = null;
    }
    prev = snap;
    await page.waitForTimeout(300);
  }
  throw new Error('Canvas/model GLB không ổn định trong thời gian chờ');
}

async function waitFrames(page, count = 3) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          i += 1;
          if (i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

/**
 * Chờ quán tính xoay tắt hẳn (rotation.y đứng yên qua các frame thật).
 * Đo theo requestAnimationFrame thay vì polling thời gian để không thoát sớm
 * khi SwiftShader render chậm; sau khi quán tính dừng, component refit MỘT LẦN.
 */
async function waitForRotationSettled(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const raf = () => new Promise((r) => requestAnimationFrame(r));
        (async () => {
          let prev = null;
          let stable = 0;
          for (let i = 0; i < 90; i += 1) {
            await raf();
            const ry = window.__ceramicDiag?.()?.bodyParentRot?.[1];
            if (typeof ry !== 'number') continue;
            if (prev !== null && Math.abs(ry - prev) < 1e-4) {
              stable += 1;
              if (stable >= 2) return ry;
            } else {
              stable = 0;
            }
            prev = ry;
          }
          return prev;
        })().then(resolve);
      })
  );
}

async function canvasPng(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return canvas ? canvas.toDataURL('image/png') : null;
  });
}

/**
 * Đo silhouette trên chính canvas WebGL (đã preserveDrawingBuffer) trong page.
 * Cùng thuật toán với /tmp/opencode/verify24/metrics.py để số đo so sánh được.
 */
async function measureCanvasSilhouette(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('Không tìm thấy canvas');
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) throw new Error('Canvas có kích thước 0');

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;

    const gray = new Float32Array(n);
    const sat = new Float32Array(n);
    const rg = new Float32Array(n);
    const rb = new Float32Array(n);
    for (let i = 0, p = 0; p < n; i += 4, p += 1) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      sat[p] = (mx - mn) / Math.max(mx, 1);
      rg[p] = r - g;
      rb[p] = r - b;
      gray[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    }

    // Gaussian blur sigma=3 (kernel 19, radius 9), separable.
    const radius = 9;
    const sigma = 3;
    const kernel = new Float32Array(2 * radius + 1);
    let ksum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const v = Math.exp(-(k * k) / (2 * sigma * sigma));
      kernel[k + radius] = v;
      ksum += v;
    }
    for (let k = 0; k < kernel.length; k += 1) kernel[k] /= ksum;
    const reflect = (idx, len) => {
      if (idx < 0) return -idx;
      if (idx >= len) return 2 * len - 2 - idx;
      return idx;
    };
    const tmp = new Float32Array(n);
    const blur = new Float32Array(n);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let acc = 0;
        for (let k = -radius; k <= radius; k += 1) {
          acc += gray[y * w + reflect(x + k, w)] * kernel[k + radius];
        }
        tmp[y * w + x] = acc;
      }
    }
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let acc = 0;
        for (let k = -radius; k <= radius; k += 1) {
          acc += tmp[reflect(y + k, h) * w + x] * kernel[k + radius];
        }
        blur[y * w + x] = acc;
      }
    }

    let mask = new Uint8Array(n);
    for (let p = 0; p < n; p += 1) {
      const hf = Math.abs(gray[p] - blur[p]);
      mask[p] = (sat[p] > 0.115 || rg[p] < -0.5 || rb[p] < 0.5 || hf > 2.0) ? 1 : 0;
    }

    // Square-kernel morphology, separable sliding counts (O(w*h)).
    const morph = (src, k, dilate) => {
      const r = Math.floor(k / 2);
      const a = new Uint8Array(n);
      const b = new Uint8Array(n);
      for (let y = 0; y < h; y += 1) {
        const row = y * w;
        let count = 0;
        const initEnd = Math.min(w - 1, r);
        for (let xx = 0; xx <= initEnd; xx += 1) count += src[row + xx];
        for (let x = 0; x < w; x += 1) {
          if (x > 0) {
            const oldLeft = x - 1 - r;
            const newRight = x + r;
            if (oldLeft >= 0) count -= src[row + oldLeft];
            if (newRight < w) count += src[row + newRight];
          }
          const x0 = Math.max(0, x - r);
          const x1 = Math.min(w - 1, x + r);
          const win = x1 - x0 + 1;
          a[row + x] = dilate ? (count > 0 ? 1 : 0) : (count === win ? 1 : 0);
        }
      }
      for (let x = 0; x < w; x += 1) {
        let count = 0;
        const initEnd = Math.min(h - 1, r);
        for (let yy = 0; yy <= initEnd; yy += 1) count += a[yy * w + x];
        for (let y = 0; y < h; y += 1) {
          if (y > 0) {
            const oldTop = y - 1 - r;
            const newBottom = y + r;
            if (oldTop >= 0) count -= a[oldTop * w + x];
            if (newBottom < h) count += a[newBottom * w + x];
          }
          const y0 = Math.max(0, y - r);
          const y1 = Math.min(h - 1, y + r);
          const win = y1 - y0 + 1;
          b[y * w + x] = dilate ? (count > 0 ? 1 : 0) : (count === win ? 1 : 0);
        }
      }
      return b;
    };
    const open = (src, k) => morph(morph(src, k, false), k, true);
    const close = (src, k) => morph(morph(src, k, true), k, false);

    mask = open(mask, 3);
    mask = close(mask, 15);

    // Flood-fill background (0) connected to canvas border; remaining 0 = holes.
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    const push = (p) => {
      if (!visited[p] && mask[p] === 0) {
        visited[p] = 1;
        queue[tail++] = p;
      }
    };
    for (let x = 0; x < w; x += 1) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y += 1) { push(y * w); push(y * w + w - 1); }
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) push(p - 1);
      if (x + 1 < w) push(p + 1);
      if (y > 0) push(p - w);
      if (y + 1 < h) push(p + w);
    }
    for (let p = 0; p < n; p += 1) {
      if (mask[p] === 0 && !visited[p]) mask[p] = 1;
    }
    mask = open(mask, 5);
    mask = close(mask, 21);

    const components = (src) => {
      const labels = new Int32Array(n);
      const stack = new Int32Array(n);
      const comps = [];
      let label = 0;
      for (let start = 0; start < n; start += 1) {
        if (!src[start] || labels[start]) continue;
        label += 1;
        let sp = 0;
        stack[sp++] = start;
        labels[start] = label;
        let area = 0;
        let sx = 0;
        let sy = 0;
        while (sp > 0) {
          const p = stack[--sp];
          const x = p % w;
          const y = (p - x) / w;
          area += 1;
          sx += x;
          sy += y;
          for (let dy = -1; dy <= 1; dy += 1) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx += 1) {
              if (!dx && !dy) continue;
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              const q = yy * w + xx;
              if (src[q] && !labels[q]) {
                labels[q] = label;
                stack[sp++] = q;
              }
            }
          }
        }
        comps.push({ label, area, cx: sx / area, cy: sy / area });
      }
      return { labels, comps };
    };

    let { labels, comps } = components(mask);
    let best = null;
    let bestScore = -1;
    for (const c of comps) {
      if (c.area < 80) continue;
      const d2 = ((c.cx - w / 2) / (w / 2)) ** 2 + ((c.cy - h / 2) / (h / 2)) ** 2;
      const score = c.area / (1 + 3 * d2);
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (!best) throw new Error('Không tìm thấy silhouette vật thể');
    let out = new Uint8Array(n);
    for (let p = 0; p < n; p += 1) if (labels[p] === best.label) out[p] = 1;
    out = close(out, 21);

    ({ labels, comps } = components(out));
    let selected = null;
    if (comps.length > 1) {
      let bestDist = Infinity;
      for (const c of comps) {
        const dist = (c.cx - best.cx) ** 2 + (c.cy - best.cy) ** 2;
        if (dist < bestDist) { bestDist = dist; selected = c; }
      }
    } else if (comps.length === 1) {
      selected = comps[0];
    }
    if (!selected) throw new Error('Silhouette rỗng sau khi lọc');

    let x0 = w;
    let x1 = -1;
    let y0 = h;
    let y1 = -1;
    let area = 0;
    for (let p = 0; p < n; p += 1) {
      if (labels[p] !== selected.label) continue;
      const x = p % w;
      const y = (p - x) / w;
      area += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 < x0 || y1 < y0) throw new Error('Bbox silhouette không hợp lệ');
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    return {
      w,
      h,
      bbox: [x0, y0, x1, y1],
      bw,
      bh,
      wPct: bw / w,
      hPct: bh / h,
      maxRatio: Math.max(bw / w, bh / h),
      margins: {
        left: x0 / w,
        right: (w - 1 - x1) / w,
        top: y0 / h,
        bottom: (h - 1 - y1) / h,
      },
      areaPct: area / n,
    };
  });
}

/**
 * R50d-A: chống hồi quy "bạc trắng mặt trong" của plate-001 (mặt phẳng men
 * bóng phản chiếu trần RoomEnvironment). Đo trực tiếp pixel trong vùng lõi
 * = 40% giữa của bbox silhouette front (co 30% mỗi phía để bỏ viền/men rim),
 * nên không phụ thuộc vị trí pixel cố định khi framing đổi nhẹ.
 *
 * Số đo thật (cùng pose, /tmp/opencode/r50d_A2_plate-001_before.png vs
 * /tmp/opencode/r50d_A2_plate-001_after.png, log r50d_A2_test_red/green.txt):
 *   - trước fix: whiteFrac(min(r,g,b)>200) = 1.0000, lumaStd = 1.45
 *     (mặt trong gần như phẳng trắng [217,232,248], p90−p10 = 3.70);
 *   - sau fix:   whiteFrac = 0.0000, lumaStd = 19.63 (texture lá/veins rõ,
 *     p90−p10 = 51.18).
 * Ngưỡng chọn có biên rộng cả hai phía: whiteFrac < 0.10, lumaStd > 6.
 */
async function measurePlateCore(page, bbox) {
  return page.evaluate(([bx0, by0, bx1, by1]) => {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('Không tìm thấy canvas');
    const w = canvas.width;
    const h = canvas.height;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;

    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;
    const shrink = 0.30;
    const x0 = Math.max(0, Math.round(bx0 + bw * shrink));
    const x1 = Math.min(w - 1, Math.round(bx1 - bw * shrink));
    const y0 = Math.max(0, Math.round(by0 + bh * shrink));
    const y1 = Math.min(h - 1, Math.round(by1 - bh * shrink));

    let n = 0;
    let white = 0;
    let sum = 0;
    let sumSq = 0;
    const lumas = [];
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const i = (y * w + x) * 4;
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        if (Math.min(r, g, b) > 200) white += 1;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        lumas.push(l);
        sum += l;
        sumSq += l * l;
        n += 1;
      }
    }
    if (!n) throw new Error('Vùng lõi plate rỗng');
    lumas.sort((a, b) => a - b);
    const q = (p) => lumas[Math.min(n - 1, Math.floor((n - 1) * p))];
    const mean = sum / n;
    const variance = Math.max(0, sumSq / n - mean * mean);
    return {
      coreBox: [x0, y0, x1, y1],
      pixels: n,
      whiteFrac: white / n,
      lumaStd: Math.sqrt(variance),
      lumaContrast: q(0.9) - q(0.1),
      meanLuma: mean,
    };
  }, bbox);
}

async function readDiag(page) {
  return page.evaluate(() => {
    const d = window.__ceramicDiag?.();
    if (!d) return null;
    return {
      isGlb: d.isGlb,
      hasBody: d.hasBody,
      elevationDeg: d.cameraElevationDeg,
      bodyParentRot: d.bodyParentRot,
    };
  });
}

async function dragHorizontal(page, canvas, dx = 196) {
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const sx = box.x + box.width * 0.5;
  const sy = box.y + box.height * 0.45;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  // ~1px mỗi bước: tổng 196px ≈ 1.57 rad (90°), quán tính dừng gần 97°.
  await page.mouse.move(sx + dx, sy, { steps: 196 });
  await page.mouse.up();
}

for (const sample of SAMPLES) {
  test.describe(`Framing 3D — ${sample.id} (${sample.label})`, () => {
    test.setTimeout(480_000);

    test('chính diện + xoay 90°: đủ lớn, không chạm mép canvas', async ({ page }) => {
      await gotoHome(page);
      await sidebarNav(page, NAV.gallery).click();
      await expect(page.locator('#gallery-grid')).toBeVisible({ timeout: 60_000 });

      const article = page
        .locator('#gallery-grid article')
        .filter({ has: page.locator(`img[src*="pottery-${sample.id}.png"]`) })
        .first();
      await expect(article).toBeVisible({ timeout: 60_000 });
      await article.scrollIntoViewIfNeeded();
      await article.getByRole('button', { name: 'Nạp vào 3D', exact: true }).click({ timeout: 60_000 });

      const canvas = page.locator('canvas').first();
      await expect(canvas).toBeVisible({ timeout: 60_000 });
      await waitForGlbSettled(page);

      const overlay = page.getByText('Đang đúc phôi 3D từ ảnh', { exact: false }).first();
      if (await overlay.isVisible().catch(() => false)) {
        await overlay.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
      }

      // Dừng auto-rotate + đưa về chính diện (rotation = 0, refit).
      const rotatingBtn = page.getByRole('button', { name: /Đang xoay 360°/ }).first();
      if (await rotatingBtn.isVisible().catch(() => false)) {
        await rotatingBtn.click({ timeout: 15_000 });
      }
      await page.getByRole('button', { name: 'Chính diện', exact: true }).first().click({ timeout: 15_000 });
      await page.waitForTimeout(300);
      await waitFrames(page, 2);

      const front = await measureCanvasSilhouette(page);
      const diagFront = await readDiag(page);
      const plateCore = sample.id === 'plate-001'
        ? await measurePlateCore(page, front.bbox)
        : null;
      fs.mkdirSync(SHOTS_DIR, { recursive: true });
      const frontPng = await canvasPng(page);
      if (frontPng) {
        fs.writeFileSync(
          path.join(SHOTS_DIR, `${sample.id}_front.png`),
          Buffer.from(frontPng.replace(/^data:image\/png;base64,/, ''), 'base64')
        );
      }

      // Kéo ngang ~196px (≈90°) rồi chờ quán tính dừng hẳn.
      await dragHorizontal(page, canvas, 196);
      const finalRy = await waitForRotationSettled(page);
      await waitFrames(page, 2);

      const rotated = await measureCanvasSilhouette(page);
      const diagRot = await readDiag(page);
      const rotPng = await canvasPng(page);
      if (rotPng) {
        fs.writeFileSync(
          path.join(SHOTS_DIR, `${sample.id}_rot90.png`),
          Buffer.from(rotPng.replace(/^data:image\/png;base64,/, ''), 'base64')
        );
      }

      const summary = {
        sample: sample.id,
        front: {
          maxRatio: +front.maxRatio.toFixed(3),
          wPct: +front.wPct.toFixed(3),
          hPct: +front.hPct.toFixed(3),
          bbox: front.bbox,
          canvas: [front.w, front.h],
          minMargin: +Math.min(...Object.values(front.margins)).toFixed(3),
          margins: Object.fromEntries(
            Object.entries(front.margins).map(([k, v]) => [k, +v.toFixed(3)])
          ),
          elevDeg: diagFront?.elevationDeg,
          rotDeg: diagFront?.bodyParentRot?.[1] * 180 / Math.PI,
          ...(plateCore ? {
            core: {
              whiteFrac: +plateCore.whiteFrac.toFixed(4),
              lumaStd: +plateCore.lumaStd.toFixed(2),
              lumaContrast: +plateCore.lumaContrast.toFixed(2),
              meanLuma: +plateCore.meanLuma.toFixed(1),
            },
          } : {}),
        },
        rot90: {
          maxRatio: +rotated.maxRatio.toFixed(3),
          wPct: +rotated.wPct.toFixed(3),
          hPct: +rotated.hPct.toFixed(3),
          bbox: rotated.bbox,
          canvas: [rotated.w, rotated.h],
          minMargin: +Math.min(...Object.values(rotated.margins)).toFixed(3),
          margins: Object.fromEntries(
            Object.entries(rotated.margins).map(([k, v]) => [k, +v.toFixed(3)])
          ),
          elevDeg: diagRot?.elevationDeg,
          rotDeg: finalRy !== null ? +(finalRy * 180 / Math.PI).toFixed(2) : null,
        },
      };
      console.log(`[framing] ${JSON.stringify(summary)}`);

      expect.soft(front.bw > 0 && front.bh > 0, `${sample.id} chính diện: silhouette rỗng`).toBe(true);
      expect.soft(
        Math.min(...Object.values(front.margins)),
        `${sample.id} chính diện: vật chạm mép canvas (margins=${JSON.stringify(front.margins)})`
      ).toBeGreaterThanOrEqual(0.05);
      expect.soft(
        front.maxRatio,
        `${sample.id} chính diện: tỉ lệ ${front.maxRatio.toFixed(3)} ngoài [0.58, 0.88]`
      ).toBeGreaterThanOrEqual(0.58);
      expect.soft(
        front.maxRatio,
        `${sample.id} chính diện: tỉ lệ ${front.maxRatio.toFixed(3)} ngoài [0.58, 0.88]`
      ).toBeLessThanOrEqual(0.88);

      if (plateCore) {
        expect.soft(
          plateCore.whiteFrac,
          `plate-001 chính diện: lõi lá bị bạc trắng (whiteFrac=${plateCore.whiteFrac.toFixed(3)}, cần < 0.10)`
        ).toBeLessThan(0.10);
        expect.soft(
          plateCore.lumaStd,
          `plate-001 chính diện: hoa văn lõi lá quá phẳng (lumaStd=${plateCore.lumaStd.toFixed(2)}, cần > 6)`
        ).toBeGreaterThan(6);
      }

      expect.soft(rotated.bw > 0 && rotated.bh > 0, `${sample.id} xoay 90°: silhouette rỗng`).toBe(true);
      expect.soft(
        Math.min(...Object.values(rotated.margins)),
        `${sample.id} xoay 90°: vật chạm mép canvas (margins=${JSON.stringify(rotated.margins)})`
      ).toBeGreaterThanOrEqual(0.05);
      expect.soft(
        rotated.maxRatio,
        `${sample.id} xoay 90°: tỉ lệ ${rotated.maxRatio.toFixed(3)} ngoài [0.50, 0.92]`
      ).toBeGreaterThanOrEqual(0.50);
      expect.soft(
        rotated.maxRatio,
        `${sample.id} xoay 90°: tỉ lệ ${rotated.maxRatio.toFixed(3)} ngoài [0.50, 0.92]`
      ).toBeLessThanOrEqual(0.92);
    });
  });
}

/**
 * R50 — đồng nhất cỡ giữa các mẫu: ảnh nguồn đều chuẩn hoá vật thể chiếm
 * 0.653 cạnh khung vuông; FE phải cho mọi mẫu chiếm cùng một tỉ lệ cạnh ngắn
 * canvas (không còn bình cao to / bình rộng nhỏ).
 */
test.describe('Framing 3D — đồng nhất cỡ giữa các mẫu (R50)', () => {
  test.setTimeout(480_000);

  test('vase-001 (cao) và vase-002 (rộng) chiếm cùng tỉ lệ cạnh ngắn canvas', async ({ page }) => {
    const measured = [];
    for (const id of ['vase-001', 'vase-002']) {
      await gotoHome(page);
      await sidebarNav(page, NAV.gallery).click();
      await expect(page.locator('#gallery-grid')).toBeVisible({ timeout: 60_000 });

      const article = page
        .locator('#gallery-grid article')
        .filter({ has: page.locator(`img[src*="pottery-${id}.png"]`) })
        .first();
      await expect(article).toBeVisible({ timeout: 60_000 });
      await article.scrollIntoViewIfNeeded();
      await article.getByRole('button', { name: 'Nạp vào 3D', exact: true }).click({ timeout: 60_000 });

      const canvas = page.locator('canvas').first();
      await expect(canvas).toBeVisible({ timeout: 60_000 });
      await waitForGlbSettled(page);
      const overlay = page.getByText('Đang đúc phôi 3D từ ảnh', { exact: false }).first();
      if (await overlay.isVisible().catch(() => false)) {
        await overlay.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
      }
      const rotatingBtn = page.getByRole('button', { name: /Đang xoay 360°/ }).first();
      if (await rotatingBtn.isVisible().catch(() => false)) {
        await rotatingBtn.click({ timeout: 15_000 });
      }
      await page.getByRole('button', { name: 'Chính diện', exact: true }).first().click({ timeout: 15_000 });
      await page.waitForTimeout(300);
      await waitFrames(page, 2);

      const sil = await measureCanvasSilhouette(page);
      // Cạnh ngắn canvas = min(w,h); đo cạnh dài nhất của silhouette theo pixel.
      const shortSideFill = Math.max(sil.bw, sil.bh) / Math.min(sil.w, sil.h);
      measured.push({ id, fill: +shortSideFill.toFixed(3), bbox: sil.bbox, canvas: [sil.w, sil.h] });
    }
    console.log(`[framing-shared] ${JSON.stringify(measured)}`);
    for (const m of measured) {
      expect
        .soft(m.fill, `${m.id}: chiếm ${m.fill} cạnh ngắn canvas (ngoài [0.62, 0.82])`)
        .toBeGreaterThanOrEqual(0.62);
      expect
        .soft(m.fill, `${m.id}: chiếm ${m.fill} cạnh ngắn canvas (ngoài [0.62, 0.82])`)
        .toBeLessThanOrEqual(0.82);
    }
    const fills = measured.map((m) => m.fill);
    const spread = Math.max(...fills) / Math.min(...fills);
    expect(spread, `lệch cỡ giữa hai mẫu ${spread.toFixed(3)}× (yêu cầu < 1.10×)`).toBeLessThan(1.10);
  });
});
