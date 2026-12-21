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
 * sidebar-controls.spec.js — canh RÌ (S5, xem rule-sidebar.md).
 *
 * Bài học đã trả giá: `studio.spec.js` xanh 6/6 trong khi họa tiết và chữ khắc
 * KHÔNG render một pixel nào, và men không áp được lên phôi từ ảnh thật. Test cũ
 * chỉ kiểm `canvas.nonEmpty > 500` (đúng với một khối men phẳng) và "trung bình
 * màu đổi" (pha loãng tín hiệu tới mức không phân biệt được).
 *
 * Ở đây mỗi cài đặt của bảng bên phải có một phép đo PIXEL riêng, và phép đo
 * tách "vùng" thay vì lấy trung bình toàn canvas.
 */

/** Đọc pixel canvas + trả cả ảnh thu nhỏ để đo theo vùng. */
async function readCanvas(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const w = canvas.width;
    const h = canvas.height;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0);
    const { data } = ctx.getImageData(0, 0, w, h);
    let n = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    // Vùng giữa khung = thân gốm, nơi decal rơi xuống. Đo riêng vùng này để
    // tín hiệu decal không bị nền pha loãng.
    const x0 = Math.floor(w * 0.3), x1 = Math.ceil(w * 0.7);
    const y0 = Math.floor(h * 0.25), y1 = Math.ceil(h * 0.75);
    let cr = 0, cg = 0, cb = 0, cn = 0;
    const lumas = [];
    // Band RIÊNG cho decal/chữ: chữ khắc mặc định nằm ở 82% chiều cao (đáy
    // bụng), NGOÀI band 25–75% ở trên. Trước đây test chữ fail chỉ vì phép đo
    // không với tới chỗ vẽ — không phải chữ không render (đã xác nhận bằng ảnh
    // chụp: chữ hiện rõ ở đáy bình).
    // Đồng thời phải loại nền trắng của canvas: nền luma ≈ 225–240 còn thân men
    // ≈ 133–210, nên ngưỡng < 215 bỏ nền mà vẫn giữ mực đậm lẫn men sáng.
    const bx0 = Math.floor(w * 0.18), bx1 = Math.ceil(w * 0.82);
    const by0 = Math.floor(h * 0.22), by1 = Math.ceil(h * 0.95);
    const bodyLumas = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = data[i + 3];
        if (a <= 10) continue;
        n++;
        r += data[i]; g += data[i + 1]; b += data[i + 2];
        if (x >= x0 && x < x1 && y >= y0 && y < y1) {
          cr += data[i]; cg += data[i + 1]; cb += data[i + 2]; cn++;
          lumas.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        }
        if (x >= bx0 && x < bx1 && y >= by0 && y < by1) {
          const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          // Bỏ nền sáng (luma cao) — chỉ giữ pixel thuộc thân gốm + mực decal.
          if (l < 215) bodyLumas.push(l);
        }
      }
    }
    const d = n || 1;
    const cd = cn || 1;
    // Độ lệch chuẩn độ sáng vùng giữa: decal/chữ khắc làm nó TĂNG (thêm mực
    // đậm trên nền men). Trung bình màu không thấy được điều này.
    let mean = 0;
    for (const l of lumas) mean += l;
    mean = lumas.length ? mean / lumas.length : 0;
    let variance = 0;
    for (const l of lumas) variance += (l - mean) * (l - mean);
    variance = lumas.length ? variance / lumas.length : 0;

    // Đo trên band rộng (tới 95% chiều cao): đây là nơi chữ khắc rơi xuống.
    let bMean = 0;
    for (const l of bodyLumas) bMean += l;
    bMean = bodyLumas.length ? bMean / bodyLumas.length : 0;
    let bVar = 0;
    for (const l of bodyLumas) bVar += (l - bMean) * (l - bMean);
    bVar = bodyLumas.length ? bVar / bodyLumas.length : 0;

    return {
      nonEmpty: n,
      avg: [Math.round(r / d), Math.round(g / d), Math.round(b / d)],
      coreAvg: [Math.round(cr / cd), Math.round(cg / cd), Math.round(cb / cd)],
      coreStd: Math.round(Math.sqrt(variance) * 10) / 10,
      corePixels: cn,
      // Thống kê trên toàn thân gốm (bỏ nền): dùng cho decal/chữ.
      bodyMean: Math.round(bMean * 10) / 10,
      bodyStd: Math.round(Math.sqrt(bVar) * 10) / 10,
      bodyPixels: bodyLumas.length,
      // Số pixel "mực đậm" — decal/chữ đậm hơn hẳn men nên đây là tín hiệu
      // trực tiếp nhất, không bị pha loãng bởi diện tích thân.
      darkPixels: bodyLumas.filter((l) => l < 110).length,
      // Diện tích highlight (ánh phản chiếu). Đây là thứ đổi MẠNH khi kéo độ
      // bóng: đo thực tế 0.05 → 8465 px, 0.55 → 4093 px (giảm ~2×), trong khi
      // trung bình màu chỉ nhích 2 đơn vị. Test cũ đo trung bình màu nên trượt
      // ngay khi khung hình xê dịch vài pixel.
      brightPixels: lumas.filter((l) => l > 205).length,
    };
  });
}

const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/**
 * Ảnh thu nhỏ để so pixel-level giữa hai thời điểm.
 *
 * Vì sao cần: độ bóng men (roughness/clearcoat) KHÔNG đổi trung bình màu đáng kể
 * (đo được Δ 2), cũng không đổi nhiều diện tích highlight khi texture ảnh đã nướng
 * sẵn ánh sáng. Nó đổi *phân bố* phản xạ — mắt thấy mờ/trong khác nhau, nhưng mọi
 * ngưỡng tuyệt đối đều trượt. So trực tiếp hai ảnh đúng một cặp pixel thì đo được
 * đúng thứ đã đổi.
 */
async function grabFrame(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const w = 200;
    const h = Math.round((canvas.height / canvas.width) * w);
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    return Array.from(data);
  });
}

/** Số pixel đổi > ngưỡng giữa hai frame (cùng kích thước). */
function changedPixels(a, b, threshold = 6) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    if (d > threshold) n++;
  }
  return n;
}

/**
 * Đợi ảnh render ỔN ĐỊNH thay vì `waitForTimeout(12s)` cố định.
 *
 * Vì sao: dưới tải của lượt chạy đầy đủ (7 test, nhiều trình duyệt), 12s không
 * đủ để vision dựng xong GLB và camera/controls ổn định. Đo pixel lúc scene còn
 * di chuyển làm test trượt ngẫu nhiên — đúng hiện tượng 2 test pass khi chạy
 * riêng nhưng fail trong lượt đầy đủ. Chờ theo TÍN HIỆU THẬT (pixel không đổi
 * giữa hai lần đọc liên tiếp) thì test không còn phụ thuộc tốc độ máy.
 */
async function waitForStableCanvas(page, { timeout = 60_000, settleMs = 300 } = {}) {
  const start = Date.now();
  let prev = null;
  let stableSince = null;
  while (Date.now() - start < timeout) {
    const cur = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return null;
      const off = document.createElement('canvas');
      const w = Math.min(160, c.width);
      const h = Math.min(160, c.height);
      off.width = w; off.height = h;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(c, 0, 0, w, h);
      const { data } = ctx.getImageData(0, 0, w, h);
      let hash = 0;
      for (let i = 0; i < data.length; i += 37) hash = (hash * 31 + data[i]) | 0;
      return hash;
    });
    if (cur !== null && cur === prev) {
      if (stableSince === null) stableSince = Date.now();
      if (Date.now() - stableSince >= settleMs) return;
    } else {
      stableSince = null;
    }
    prev = cur;
    await page.waitForTimeout(200);
  }
}

/**
 * Bấm một nút trong bảng bên phải, có cuộn tới trước.
 *
 * Bảng bên phải cao hơn viewport 900px (scrollHeight ≈ 1358) và KHÔNG tự cuộn
 * khi Playwright bấm. Bấm thẳng một nút ngoài viewport sẽ timeout — đây là lỗi
 * của test, không phải của sản phẩm, nhưng nó làm test đỏ ngẫu nhiên tuỳ thứ tự
 * chạy. Cuộn tường minh là cách duy nhất ổn định.
 */
async function clickInSidebar(page, locator) {
  await locator.scrollIntoViewIfNeeded({ timeout: 30_000 });
  await locator.click({ timeout: 30_000 });
}

/** Điền một ô nhập trong bảng bên phải, có cuộn tới trước. */
async function fillInSidebar(page, locator, value) {
  await locator.scrollIntoViewIfNeeded({ timeout: 30_000 });
  // Bảng bên phải có hiệu ứng chuyển động nên Playwright không bao giờ coi là
  // "stable" → `fill()` timeout dù phần tử visible/enabled/editable. Đặt giá trị
  // qua native setter của React (gán thẳng `el.value` thì React bỏ qua).
  const tag = await locator.evaluate((el) => el.tagName);
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    await locator.evaluate((el, v) => {
      const proto = el.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  } else {
    await locator.fill(value, { timeout: 30_000 });
  }
}

/** Mở Xưởng với một mẫu từ Thư viện (đường đi có GLB texture ảnh thật). */
async function enterStudio(page) {
  await gotoHome(page);
  await sidebarNav(page, NAV.gallery).click();
  await expect(page.locator('#gallery-grid')).toBeVisible();
  await page
    .getByTitle('Đưa phôi vào Bàn Xoay 3D để tùy biến hoa văn & khắc chữ')
    .first()
    .click({ timeout: 90_000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90_000 });
  // Chờ vision dựng GLB (nếu CORS cho phép) hoặc rơi về phôi tham số.
  await page.waitForTimeout(12_000);
  // Dừng xoay: mọi so sánh pixel phải trên cùng một khung hình.
  const rot = page.getByRole('button', { name: /Đang xoay 360°/ });
  if (await rot.count()) {
    await rot.click({ force: true });
  }
  // Điểm mấu chốt: chờ pixel đứng yên, không đoán bằng số giây.
  await waitForStableCanvas(page);
}

test.describe('Bảng tạo tác bên phải — cài đặt phải THỰC SỰ áp lên mẫu', () => {
  test.setTimeout(300_000);

  test('đổi màu men làm đổi pixel thân gốm', async ({ page }) => {
    await enterStudio(page);
    const before = await readCanvas(page);
    expect(before).not.toBeNull();

    const rows = page
      .locator('[role="button"]')
      .filter({ hasText: /Men / })
      .filter({ hasNotText: /ĐANG CHỌN/ });
    await expect(rows.first()).toBeVisible({ timeout: 20_000 });
    await clickInSidebar(page, rows.nth(2));

    await expect
      .poll(async () => dist(before.coreAvg, (await readCanvas(page)).coreAvg), { timeout: 60_000 })
      .toBeGreaterThan(8);
  });

  test('nhập mã HEX tự chọn làm đổi pixel thân gốm', async ({ page }) => {
    await enterStudio(page);
    const before = await readCanvas(page);

    const hex = page.locator('input[placeholder="#HEX"]');
    await expect(hex).toBeVisible({ timeout: 20_000 });
    await fillInSidebar(page, hex, '#B23A2E');
    await hex.blur();

    await expect
      .poll(async () => dist(before.coreAvg, (await readCanvas(page)).coreAvg), { timeout: 60_000 })
      .toBeGreaterThan(8);
  });

  test('kéo độ bóng men làm đổi pixel (không phải hằng số)', async ({ page }) => {
    await enterStudio(page);
    const before = await readCanvas(page);
    const beforeFrame = await grabFrame(page);

    const slider = page.getByLabel('Điều chỉnh độ bóng men');
    await expect(slider).toBeVisible({ timeout: 20_000 });
    // `fill` đi qua đúng đường của React. Gán `el.value` rồi bắn `input` là
    // KHÔNG đổi state (React dùng setter riêng trên prototype) — cạm bẫy đã mắc.
    await fillInSidebar(page, slider, '0.55');

    // Hai tín hiệu, lấy cái mạnh hơn:
    //  - diện tích highlight (phôi tham số: 8465 → 4093 px)
    //  - số pixel đổi trực tiếp (phôi GLB: texture ảnh đã nướng sáng nên
    //    highlight gần như không đổi, nhưng toàn bộ vùng phản xạ đổi)
    await expect
      .poll(async () => {
        const now = await readCanvas(page);
        const nowFrame = await grabFrame(page);
        const byBright = Math.abs(before.brightPixels - now.brightPixels);
        const byPixels = changedPixels(beforeFrame, nowFrame, 6);
        return Math.max(byBright, byPixels / 4);
      }, { timeout: 60_000 })
      .toBeGreaterThan(300);
  });

  test('chọn họa tiết làm texture thân đổi (decal phải render)', async ({ page }) => {
    await enterStudio(page);
    // Đưa về "không họa tiết" trước để có mốc sạch. Nhãn thật trong PATTERNS là
    // "Men Trơn Mộc Tân Vạn" (id 'none') — filter cũ /^Không$|^Trơn$|^None$/ không
    // bao giờ khớp, nên "before" vẫn còn họa tiết mặc định và phép so bị vô hiệu.
    const noneBtn = page.locator('button').filter({ hasText: /Men Trơn Mộc Tân Vạn/ }).first();
    await clickInSidebar(page, noneBtn);
    await waitForStableCanvas(page);
    const before = await readCanvas(page);

    const motif = page.locator('button').filter({ hasText: /Hoa Sen Khắc Chìm/ }).first();
    await expect(motif).toBeVisible({ timeout: 20_000 });
    await clickInSidebar(page, motif);

    // Decal phủ mực đậm lên nền men → số pixel tối TĂNG rõ rệt. Đây là tín hiệu
    // trực tiếp; `coreStd` cũ chỉ nhích 0.3 nên test không phân biệt được.
    await expect
      .poll(async () => (await readCanvas(page)).darkPixels - before.darkPixels, { timeout: 60_000 })
      .toBeGreaterThan(800);
  });

  test('nhập chữ khắc làm đổi texture thân (chữ phải render)', async ({ page }) => {
    await enterStudio(page);
    const before = await readCanvas(page);

    const textInput = page.getByLabel('Chữ khắc');
    await expect(textInput).toBeVisible({ timeout: 20_000 });
    await fillInSidebar(page, textInput, 'An Nhien 2026');

    // Chữ khắc rơi ở 82% chiều cao, nên phải đo trên band rộng tới 95%
    // (`bodyStd`/`darkPixels`), không phải band 25–75% của decal bụng.
    await expect
      .poll(async () => {
        const now = await readCanvas(page);
        return now.darkPixels - before.darkPixels + Math.abs(now.bodyStd - before.bodyStd);
      }, { timeout: 60_000 })
      .toBeGreaterThan(150);
  });

  test('kéo kích thước làm đổi khung hình', async ({ page }) => {
    await enterStudio(page);
    const before = await readCanvas(page);

    const slider = page.getByLabel('Điều chỉnh kích thước mô hình 3D');
    await expect(slider).toBeVisible({ timeout: 20_000 });
    await fillInSidebar(page, slider, '1.2');

    await expect
      .poll(async () => {
        const now = await readCanvas(page);
        return Math.abs(now.nonEmpty - before.nonEmpty) + dist(now.avg, before.avg);
      }, { timeout: 60_000 })
      .toBeGreaterThan(0);
  });

  test('nút "Men thật từ ảnh gốc" trả lại màu ban đầu', async ({ page }) => {
    await enterStudio(page);
    const original = await readCanvas(page);

    const rows = page.locator('[role="button"]').filter({ hasText: /Men / }).filter({ hasNotText: /ĐANG CHỌN/ });
    await expect(rows.first()).toBeVisible({ timeout: 20_000 });
    await clickInSidebar(page, rows.nth(2));
    await expect
      .poll(async () => dist(original.coreAvg, (await readCanvas(page)).coreAvg), { timeout: 60_000 })
      .toBeGreaterThan(8);

    const revert = page.getByTitle('Trả về đúng màu men của ảnh gốc');
    await expect(revert).toBeVisible({ timeout: 20_000 });
    await clickInSidebar(page, revert);

    await expect
      .poll(async () => dist(original.coreAvg, (await readCanvas(page)).coreAvg), { timeout: 60_000 })
      .toBeLessThan(10);
  });
});
