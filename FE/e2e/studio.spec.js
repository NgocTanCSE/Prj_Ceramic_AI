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
 * Studio 3D — interactive WebGL (Three.js) rendering.
 *
 * The renderer is created with `preserveDrawingBuffer: true`, so we can read
 * pixels back from the canvas via toDataURL() and prove the scene actually
 * renders (non-empty) and that changing glaze colour re-renders new pixels.
 * WebGL is force-enabled headless via SwiftShader in playwright.config.js.
 */

/** Read a fingerprint of the studio canvas pixels (non-transparent + avg colour). */
async function canvasFingerprint(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return null;
    // Draw the WebGL canvas into a 2D canvas to read pixels.
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const { data } = ctx.getImageData(0, 0, w, h);
    let nonEmpty = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 10) {
        nonEmpty++;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
      }
    }
    const n = nonEmpty || 1;
    return {
      w,
      h,
      nonEmpty,
      avg: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
    };
  });
}

/** Load a product into the studio so the "no product" overlay is dismissed. */
async function enterStudioWithProduct(page) {
  await sidebarNav(page, NAV.gallery).click();
  await expect(page.locator('#gallery-grid')).toBeVisible();
  // Entering the studio boots Three.js and a WebGL context; on a software
  // rasterizer under load that can take tens of seconds, and the default 15s
  // action timeout surfaces as "element is not stable" while the app is fine.
  // The canvas assertion below still fails if the studio never opens.
  await page
    .getByTitle('Đưa phôi vào Bàn Xoay 3D để tùy biến hoa văn & khắc chữ')
    .first()
    .click({ timeout: 60_000 });

  const canvas = page.locator('canvas');
  await expect(canvas.first()).toBeVisible({ timeout: 60_000 });
  // Chờ scene ỔN ĐỊNH, không chờ 1.2s cố định.
  //
  // Vì sao: nếu vision trả GLB chậm (luôn xảy ra dưới tải của lượt chạy đầy
  // đủ), phôi tham số đang hiện sẽ bị THAY bằng GLB giữa test. Mọi thao tác
  // trước đó (đổi men, nhập chữ) bị reset theo mô hình mới → test đỏ ngẫu
  // nhiên dù sản phẩm đúng. Đây chính là lý do "Đổi màu men" và "Nhập chữ
  // khắc" pass khi chạy riêng nhưng fail trong suite.
  await waitForCanvasSettled(page);
}

/**
 * Chờ MÔ HÌNH ổn định (không còn bị vision thay giữa chừng).
 *
 * Không thể chờ "pixel đứng yên": camera tự xoay 360° mặc định nên pixel luôn
 * đổi. Tín hiệu đúng là loại phôi đang dựng (`isGlb`) — phôi tham số hiện ngay,
 * rồi bị GLB thay khi vision trả về. Chờ tới khi loại phôi không đổi trong
 * một khoảng, cộng thêm thời gian cho texture GLB nạp xong.
 */
async function waitForCanvasSettled(page, { timeout = 120_000, settleMs = 4000 } = {}) {
  const start = Date.now();
  let prev = null;
  let stableSince = null;
  while (Date.now() - start < timeout) {
    const snap = await page.evaluate(() => {
      const d = window.__ceramicDiag?.();
      return d ? `${d.isGlb}|${d.hasBody}` : null;
    });
    if (snap !== null && snap === prev) {
      if (stableSince === null) stableSince = Date.now();
      if (Date.now() - stableSince >= settleMs) return;
    } else {
      stableSince = null;
    }
    prev = snap;
    await page.waitForTimeout(300);
  }
}

test.describe('Xưởng tạo hình 3D (Studio render & tương tác)', () => {
  // Booting Three.js on SwiftShader under load is slow, and `enterStudioWithProduct`
  // already allows 60s for the gallery click plus 60s for the canvas. With the
  // default 60s test timeout the helper's own budget could never be used: the test
  // expired while the app was still booting. Give the whole spec headroom above
  // the sum of its waits.
  test.setTimeout(240_000);

  test.beforeEach(async ({ page }) => {
    await gotoHome(page);
  });

  test('Canvas WebGL render được nội dung 3D', async ({ page }) => {
    await enterStudioWithProduct(page);

    const fp = await canvasFingerprint(page);
    expect(fp).not.toBeNull();
    expect(fp.w).toBeGreaterThan(0);
    expect(fp.h).toBeGreaterThan(0);
    // The ceramic body should cover a meaningful number of pixels.
    expect(fp.nonEmpty).toBeGreaterThan(500);
  });

  test('Bật/Tắt xoay tự động 360 độ', async ({ page }) => {
    await enterStudioWithProduct(page);

    const rotateBtn = page.getByRole('button', { name: /Đang xoay 360°/ });
    await expect(rotateBtn).toBeVisible();
    await rotateBtn.click();
    // After pausing, the button offers to resume.
    await expect(page.getByRole('button', { name: /Tạm dừng xoay/ })).toBeVisible();
  });

  test('Đổi màu men làm thay đổi pixel render', async ({ page }) => {
    await enterStudioWithProduct(page);

    // Pause auto-rotation so the only change between snapshots is the glaze.
    await page.getByRole('button', { name: /Đang xoay 360°/ }).click();
    await page.waitForTimeout(300);

    const before = await canvasFingerprint(page);

    // The glaze section is open by default in "list" mode. The selected row is
    // labelled "✓ ĐANG CHỌN", so filter it out: clicking the row that is already
    // active changes nothing and the assertion below then waits out its timeout
    // even though the app is fine.
    const glazeOptions = page
      .locator('[role="button"]')
      .filter({ hasText: /Men / })
      .filter({ hasNotText: /ĐANG CHỌN/ });
    // Fall back to the colour palette swatches if the list view is active.
    const swatches = page.locator('button[title*="("]');
    const target = (await glazeOptions.count()) ? glazeOptions.first() : swatches.first();
    await target.click();

    // Wait for the render to actually change instead of sleeping a fixed time:
    // on a software rasterizer under load a re-render can take seconds, and a
    // short sleep then reads the canvas back before anything was redrawn.
    const changedFrom = (fp) =>
      Math.abs(before.avg[0] - fp.avg[0]) +
      Math.abs(before.avg[1] - fp.avg[1]) +
      Math.abs(before.avg[2] - fp.avg[2]);
    await expect
      .poll(async () => changedFrom(await canvasFingerprint(page)), { timeout: 120_000 })
      .toBeGreaterThan(0);
  });

  test('Đổi dáng phôi vẫn giữ canvas render', async ({ page }) => {
    await enterStudioWithProduct(page);
    // Change to another standard shape via its label in the right panel.
    const shapeBtn = page.getByRole('button', { name: /Bình Khí/ }).first();
    if (await shapeBtn.count()) {
      await shapeBtn.click();
      await page.waitForTimeout(800);
    }
    const fp = await canvasFingerprint(page);
    expect(fp.nonEmpty).toBeGreaterThan(500);
  });

  test('Nhập chữ khắc hiển thị bộ điều khiển di chuyển', async ({ page }) => {
    await enterStudioWithProduct(page);

    const textInput = page.getByLabel('Chữ khắc');
    await expect(textInput).toBeVisible();
    // Ô nhập nằm trong bảng bên phải: (a) cao hơn viewport nên phải cuộn tới,
    // (b) bảng có hiệu ứng chuyển động nên Playwright không bao giờ coi là
    // "stable" → `fill()` timeout dù phần tử visible/enabled/editable.
    // Đặt giá trị qua native setter của React là cách chuẩn cho controlled
    // input (gán thẳng `el.value` thì React bỏ qua — đã ghi ở rule-sidebar.md).
    await textInput.scrollIntoViewIfNeeded({ timeout: 30_000 });
    await textInput.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      ).set;
      setter.call(el, 'An Nhien');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // The input reflects the value.
    await expect(textInput).toHaveValue('An Nhien');
    // With text present, the mouse-drag placement controls appear.
    await expect(page.getByText('Di Chuyển Chữ Khắc (Chuột)').first()).toBeVisible();
  });

  test('Căn chỉnh họa văn & chữ khắc: thanh trượt, nút mũi tên, chế độ kéo', async ({ page }) => {
    await enterStudioWithProduct(page);

    // Chọn họa tiết có sẵn → bảng căn chỉnh họa văn xuất hiện.
    const motif = page.locator('button').filter({ hasText: /Hoa Sen Khắc Chìm/ }).first();
    await motif.scrollIntoViewIfNeeded();
    await motif.evaluate((el) => el.click());

    const patternY = page.getByLabel('Vị trí dọc của họa văn');
    await patternY.scrollIntoViewIfNeeded();
    await expect(patternY).toHaveValue('68');
    // Nút mũi tên lên dịch họa văn lên 2% (68 → 66).
    await page.getByRole('button', { name: 'Dịch lên' }).evaluate((el) => el.click());
    await expect(patternY).toHaveValue('66');

    // Bật chế độ kéo trực tiếp trên 3D → banner + nút đổi nhãn trạng thái.
    const dragPattern = page.getByRole('button', { name: /Kéo hoa văn trên 3D/ });
    await dragPattern.scrollIntoViewIfNeeded();
    await dragPattern.evaluate((el) => el.click());
    await expect(page.getByText('Di chuyển Hoa văn').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Dừng kéo hoa văn/ })).toBeVisible();

    // Nhập chữ → "Đáy Chân Mộc" phải thực sự đổi vị trí dọc (trước đây là no-op).
    const textInput = page.getByLabel('Chữ khắc');
    await textInput.scrollIntoViewIfNeeded();
    await textInput.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, 'An Nhiên');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const textY = page.getByLabel('Vị trí dọc của dòng chữ');
    await textY.scrollIntoViewIfNeeded();
    await expect(textY).toHaveValue('82');
    await page.getByRole('button', { name: 'Đáy Chân Mộc' }).evaluate((el) => el.click());
    await expect(textY).toHaveValue('92');
    await page.getByRole('button', { name: 'Thân Trước' }).evaluate((el) => el.click());
    await expect(textY).toHaveValue('82');

    const dragText = page.getByRole('button', { name: /Kéo chữ trên 3D/ });
    await dragText.scrollIntoViewIfNeeded();
    await dragText.evaluate((el) => el.click());
    await expect(page.getByRole('button', { name: /Dừng kéo chữ/ })).toBeVisible();
  });

  test('Các nút góc nhìn (Chính diện / Xem miệng / Xem đáy) hoạt động', async ({ page }) => {
    await enterStudioWithProduct(page);

    // The camera buttons sit inside the tool panel, which can still be settling
    // while the scene boots; give each click the same generous budget as the
    // studio entry itself.
    for (const name of ['Chính diện', 'Xem miệng', 'Xem đáy']) {
      await page.getByRole('button', { name }).click({ timeout: 60_000 });
    }

    // Canvas still renders after camera moves.
    await expect
      .poll(async () => (await canvasFingerprint(page))?.nonEmpty ?? 0, { timeout: 120_000 })
      .toBeGreaterThan(500);
  });
});
