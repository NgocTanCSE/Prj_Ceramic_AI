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
import { gotoHome, sidebarNav, NAV } from './helpers.js';

/**
 * R46 — cổng "thấy miệng bình" trên canvas thật.
 *
 * Ảnh gốc vase-006 chụp bằng lens dài, gần trực giao ở viewElevationDeg ≈ 15°:
 * cung ellipse miệng (bán trục đứng R·sin e) hiện rõ. Bản FE cũ dùng
 * PerspectiveCamera FOV 38° ở khoảng cách vừa khung: với bình cao H/D ≈ 1.93,
 * camera nằm đúng cao độ miệng → nhìn miệng gần như ngang (ellipse miệng dẹt
 * còn ~1px) nên bình trông bị cắt phẳng/mất miệng, còn đế bị nhìn chếch xuống
 * quá lớn ("sai tỉ lệ").
 *
 * Đo trực tiếp trên pixel canvas ở góc mặc định (auto-rotate tắt để yên):
 *   sag = đỉnh silhouette tại x = tâm ± 0.8·nửa bề rộng — đỉnh tại tâm.
 * Với phép chiếu gần trực giao (FOV 8°) sag ≈ 16–20px; bản FOV 38° sag ≈ 1px.
 * Ngưỡng: sag >= 12px.
 */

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

async function measureMouthArch(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('Không tìm thấy canvas');
    const w = canvas.width;
    const h = canvas.height;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    // Nền studio là một màu phẳng; lấy mẫu ở góc trên-trái.
    const br = data[0], bg = data[1], bb = data[2];
    const isObject = (x, y) => {
      const i = (y * w + x) * 4;
      const diff = Math.max(
        Math.abs(data[i] - br),
        Math.abs(data[i + 1] - bg),
        Math.abs(data[i + 2] - bb)
      );
      return diff > 8;
    };
    // Nửa trên canvas: không có bóng đổ/nền tối dần. Chỉ nhận cột có đỉnh vật
    // trong 40% trên của canvas (nền gradient phía dưới có thể lệch >8 so với góc).
    const yLimit = Math.floor(h * 0.4);
    const topByCol = new Array(w).fill(null);
    for (let x = 0; x < w; x += 1) {
      for (let y = 0; y < yLimit; y += 1) {
        if (isObject(x, y)) {
          topByCol[x] = y;
          break;
        }
      }
    }
    const cols = [];
    for (let x = 0; x < w; x += 1) if (topByCol[x] !== null) cols.push(x);
    if (cols.length < 20) throw new Error('Không đo được silhouette vật trên canvas');
    const xmin = cols[0];
    const xmax = cols[cols.length - 1];
    const center = Math.round((xmin + xmax) / 2);
    const half = (xmax - xmin) / 2;
    const topAt = (x) => {
      let sum = 0;
      let n = 0;
      for (let dx = -2; dx <= 2; dx += 1) {
        const xi = Math.max(0, Math.min(w - 1, Math.round(x) + dx));
        if (topByCol[xi] !== null) {
          sum += topByCol[xi];
          n += 1;
        }
      }
      return n ? sum / n : null;
    };
    const centerTop = topAt(center);
    const sideL = topAt(center - 0.8 * half);
    const sideR = topAt(center + 0.8 * half);
    return {
      w, h, xmin, xmax, center, half, centerTop, sideL, sideR,
      sag: Math.max((sideL ?? centerTop) - centerTop, (sideR ?? centerTop) - centerTop),
    };
  });
}

test.describe('R46 — góc nhìn gần trực giao giữ miệng bình (ellipse miệng hiện rõ)', () => {
  test('vase-006: đỉnh silhouette cong theo cung ellipse miệng, không phẳng', async ({ page }) => {
    test.setTimeout(300_000);
    await gotoHome(page);
    await sidebarNav(page, NAV.gallery).click();
    await expect(page.locator('#gallery-grid')).toBeVisible({ timeout: 60_000 });
    const article = page
      .locator('#gallery-grid article')
      .filter({ has: page.locator('img[src*="pottery-vase-006.png"]') })
      .first();
    await expect(article).toBeVisible({ timeout: 60_000 });
    await article.scrollIntoViewIfNeeded();
    await article.getByRole('button', { name: 'Nạp vào 3D', exact: true }).click({ timeout: 60_000 });
    await waitForGlbSettled(page);

    const diag = await page.evaluate(() => window.__ceramicDiag?.() || null);
    expect(diag, 'phải có chẩn đoán canvas').not.toBeNull();
    expect(diag.cameraElevationDeg, 'góc nâng camera phải theo viewElevationDeg ≈ 15°').toBeGreaterThan(10);
    expect(diag.cameraElevationDeg).toBeLessThan(20);

    await page.waitForTimeout(500);
    const m = await measureMouthArch(page);
    console.log(
      `vase-006 mouth arch: centerTop=${m.centerTop.toFixed(1)} ` +
      `sideL=${m.sideL?.toFixed(1)} sideR=${m.sideR?.toFixed(1)} sag=${m.sag.toFixed(1)}px`
    );
    expect(
      m.sag,
      `đỉnh silhouette phẳng (sag=${m.sag.toFixed(1)}px) — miệng bình bị nhìn ngang, mất ellipse miệng`
    ).toBeGreaterThanOrEqual(12);
  });
});
