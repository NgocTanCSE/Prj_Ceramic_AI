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
 * Vase 001 — kéo dọc trên canvas phải ORBIT CAMERA (đổi elevation), không
 * nghiêng object. Kéo ngang vẫn xoay group.rotation.y quanh trục đứng.
 *
 * Trước khi sửa: onPointerMove cộng dy*rotationSpeed vào group.rotation.x nên
 * bình bị lật ngang ~88° (bodyParentRot[0] ≈ 1.54), trong khi camera đứng yên.
 */

async function waitForVaseSettled(page, { timeout = 180_000, settleMs = 4000 } = {}) {
  const start = Date.now();
  let prev = null;
  let stableSince = null;
  while (Date.now() - start < timeout) {
    const snap = await page.evaluate(() => {
      const d = window.__ceramicDiag?.();
      return d ? `${d.isGlb}|${d.hasBody}` : null;
    });
    // Chỉ chấp nhận trạng thái đã có model GLB thật (không phải phôi tham số
    // tạm đang chờ vision), rồi giữ ổn định thêm settleMs.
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

async function readDiag(page) {
  return page.evaluate(() => window.__ceramicDiag?.() || null);
}

/**
 * Silhouette từ world bbox của body (diag): cao/rộng theo trục đứng Y / X.
 * Khi bình còn đứng, bodyWorld giữ chiều cao thật; nếu rotationGroup.x lật
 * object thì bbox này cũng bẹp theo.
 */
function uprightRatioFromDiag(diag) {
  const min = diag?.bodyWorld?.min;
  const max = diag?.bodyWorld?.max;
  if (!Array.isArray(min) || !Array.isArray(max)) return null;
  const width = max[0] - min[0];
  const height = max[1] - min[1];
  if (!(width > 0) || !(height > 0)) return null;
  return height / width;
}

async function dragOnCanvas(page, canvas, { dx = 0, dy = 0, steps = 24 }) {
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const startX = box.x + box.width * 0.5;
  const startY = box.y + box.height * 0.45;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(startX + (dx * i) / steps, startY + (dy * i) / steps);
    await page.waitForTimeout(20);
  }
  await page.mouse.up();
}

test.describe('Vase 001 — điều khiển camera/orbit trên canvas', () => {
  test.setTimeout(300_000);

  test.beforeEach(async ({ page }) => {
    await gotoHome(page);
  });

  test('kéo dọc +160px orbit camera, bình không lật; kéo ngang yaw object', async ({ page }) => {
    // 1. Vào Thư viện mẫu → article "Lọ Hoa Gốm sứ G&T" → Nạp vào 3D.
    await sidebarNav(page, NAV.gallery).click();
    await expect(page.locator('#gallery-grid')).toBeVisible();
    const card = page
      .locator('#gallery-grid article')
      .filter({ hasText: 'Lọ Hoa Gốm sứ G&T' })
      .first();
    await expect(card).toBeVisible({ timeout: 60_000 });
    await card.getByRole('button', { name: 'Nạp vào 3D' }).click({ timeout: 60_000 });

    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible({ timeout: 60_000 });
    await waitForVaseSettled(page);

    // 2. Dừng auto-rotate nếu đang xoay, rồi đưa về Chính diện.
    const rotatingBtn = page.getByRole('button', { name: /Đang xoay 360°/ });
    if (await rotatingBtn.isVisible().catch(() => false)) {
      await rotatingBtn.click({ timeout: 60_000 });
      await expect(page.getByRole('button', { name: 'Tạm dừng xoay' })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Chính diện' }).click({ timeout: 60_000 });
    await page.waitForTimeout(500);

    const before = await readDiag(page);
    const ratioBefore = uprightRatioFromDiag(before);
    console.log('[vase001] BEFORE', JSON.stringify({
      rx: before?.bodyParentRot?.[0],
      ry: before?.bodyParentRot?.[1],
      elevationDeg: before?.cameraElevationDeg,
      uprightRatioDiag: ratioBefore,
    }));

    // 3. Kéo chuột dọc +160px (nhiều bước), chờ ngắn cho inertia/render.
    await dragOnCanvas(page, canvas, { dx: 0, dy: 160, steps: 24 });
    await page.waitForTimeout(500);

    const after = await readDiag(page);
    const ratioAfter = uprightRatioFromDiag(after);
    console.log('[vase001] AFTER VERTICAL', JSON.stringify({
      rx: after?.bodyParentRot?.[0],
      ry: after?.bodyParentRot?.[1],
      elevationDeg: after?.cameraElevationDeg,
      uprightRatioDiag: ratioAfter,
    }));

    // (a) group.rotation.x phải gần 0 — bình luôn đứng.
    const rx = after?.bodyParentRot?.[0];
    expect.soft(typeof rx, 'phải đọc được bodyParentRot[0]').toBe('number');
    expect.soft(Math.abs(rx ?? 99), `bodyParentRot[0] phải ≈0, nhận ${rx}`).toBeLessThan(0.2);

    // (b) camera elevation đo được phải tăng đáng kể (≥15°).
    const elevBefore = before?.cameraElevationDeg;
    const elevAfter = after?.cameraElevationDeg;
    expect.soft(typeof elevBefore, 'diag phải có cameraElevationDeg ban đầu').toBe('number');
    expect.soft(typeof elevAfter, 'diag phải có cameraElevationDeg sau kéo').toBe('number');
    if (typeof elevBefore === 'number' && typeof elevAfter === 'number') {
      expect.soft(
        elevAfter - elevBefore,
        `camera elevation phải tăng ≥15° (trước ${elevBefore}°, sau ${elevAfter}°)`
      ).toBeGreaterThanOrEqual(15);
      // Kéo xuống tương đương nhìn từ trên xuống: elevation dương tăng.
      expect.soft(elevAfter).toBeGreaterThan(15);
    }

    // (c) Silhouette vẫn đứng: đo từ world bbox body trong diag (cao/rộng).
    expect.soft(ratioAfter, 'phải đo được silhouette body từ diag').not.toBeNull();
    if (ratioAfter !== null) {
      expect.soft(ratioAfter, `silhouette diag phải đứng (cao/rộng=${ratioAfter})`).toBeGreaterThan(1.05);
    }

    // (d) Kéo ngang vẫn xoay object quanh trục đứng (group.rotation.y).
    const ryBefore = after?.bodyParentRot?.[1] ?? 0;
    await dragOnCanvas(page, canvas, { dx: 90, dy: 0, steps: 18 });
    await page.waitForTimeout(500);
    const afterYaw = await readDiag(page);
    const ryAfter = afterYaw?.bodyParentRot?.[1];
    console.log('[vase001] AFTER HORIZONTAL', JSON.stringify({
      rx: afterYaw?.bodyParentRot?.[0],
      ryBefore,
      ryAfter,
      elevationDeg: afterYaw?.cameraElevationDeg,
    }));
    expect.soft(typeof ryAfter, 'phải đọc được bodyParentRot[1]').toBe('number');
    expect.soft(Math.abs((ryAfter ?? 0) - ryBefore), 'kéo ngang phải đổi rotation.y quanh trục đứng').toBeGreaterThan(0.2);
    expect.soft(Math.abs(afterYaw?.bodyParentRot?.[0] ?? 99), 'kéo ngang không được làm nghiêng object').toBeLessThan(0.2);
  });
});
