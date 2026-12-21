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
 * Luồng "ảnh 2D → đếm vật → tách → phân loại từng vật → 3D".
 *
 * Ba điều được canh ở đây, vì cả ba từng hỏng theo cách người dùng nhìn thấy:
 *
 * 1. Ảnh nhiều vật phải hiện danh sách TỪNG vật để chọn, không được tự chọn hộ
 *    hay bắt người dùng khoanh tay.
 * 2. Ảnh một vật mà vision KHÔNG biết chắc loại phải HỎI loại, và không cho
 *    bấm dựng khi chưa chọn (R17: silhouette không tách nổi đĩa với bình).
 * 3. Loại của vật được chọn phải đi vào request dựng 3D dưới dạng
 *    `modelTypeHint` — nếu rơi mất, một chiếc đĩa lá sẽ bị dựng thành bình.
 */

const THREE_LEAVES = {
  success: true,
  vision: true,
  count: 3,
  segmentation: 'u2netp',
  objects: [
    { index: 0, box: [0.57, 0.3, 0.82, 0.64], areaShare: 0.38, modelType: 'plate', family: 'plate-leaf', confidence: 'metadata', status: 'ok' },
    { index: 1, box: [0.36, 0.36, 0.58, 0.7], areaShare: 0.34, modelType: 'plate', family: 'plate-leaf', confidence: 'metadata', status: 'ok' },
    { index: 2, box: [0.18, 0.3, 0.41, 0.61], areaShare: 0.28, modelType: 'plate', family: 'plate-leaf', confidence: 'metadata', status: 'ok' },
  ],
};

const PILE_OF_BOWLS = {
  success: true,
  vision: true,
  count: 2,
  segmentation: 'u2netp',
  objects: [
    { index: 0, box: [0.2, 0.3, 0.8, 0.7], areaShare: 0.57, modelType: 'bowl', family: null, confidence: 'metadata', selectable: false, status: 'rejected', reason: 'group' },
    { index: 1, box: [0.5, 0.35, 0.85, 0.68], areaShare: 0.43, modelType: 'bowl', family: null, confidence: 'metadata', selectable: false, status: 'ok' },
  ],
};

const ONE_UNKNOWN = {
  success: true,
  vision: true,
  count: 1,
  segmentation: 'u2netp',
  objects: [
    { index: 0, box: [0.2, 0.2, 0.8, 0.8], areaShare: 1, modelType: 'vase', family: null, confidence: 'low', status: 'ok' },
  ],
};

/** PNG 1×1 — đủ để <img> có src và onLoad, không cần nội dung thật. */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function uploadImage(page) {
  await sidebarNav(page, NAV.aiCreator).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'bo-dia-la.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
}

test.describe('Đếm & phân loại từng vật trong ảnh', () => {
  test.beforeEach(async ({ page }) => {
    await gotoHome(page);
  });

  test('ảnh 3 vật → hiện 3 ô chọn, mỗi ô ghi đúng họ dáng đo được', async ({ page }) => {
    await page.route('**/api/ai/objects', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(THREE_LEAVES) }),
    );

    await uploadImage(page);

    // Bước đếm phải nói được CÓ MẤY vật — đây là điều trước đây không tồn tại.
    await expect(page.getByText(/3 vật/).first()).toBeVisible({ timeout: 20_000 });
    const cells = page.getByRole('button', { name: /Dựng chiếc \d/ });
    await expect(cells).toHaveCount(3);
    // Mỗi ô phải nói loại của chính nó, không phải một nhãn chung.
    await expect(page.getByText(/1\. plate-leaf/)).toBeVisible();
  });

  test('bấm một vật → request dựng 3D mang modelTypeHint của CHÍNH vật đó', async ({ page }) => {
    let buildBody = null;
    await page.route('**/api/ai/objects', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(THREE_LEAVES) }),
    );
    await page.route('**/api/ai/image-to-3d', async (route) => {
      buildBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, vision: false }),
      });
    });

    await uploadImage(page);
    await page.getByRole('button', { name: /Dựng chiếc \d/ }).first().click();

    // Nếu hint rơi mất khỏi request thì vision phải đoán từ silhouette — và đó
    // chính là lỗi dựng đĩa lá thành bình (R17).
    await expect.poll(() => buildBody, { timeout: 20_000 }).not.toBeNull();
    expect(buildBody.modelTypeHint).toBe('plate');
    // Vùng cắt phải là box của vật, không phải cả ảnh.
    expect(Array.isArray(buildBody.crop)).toBe(true);
  });

  test('ảnh 1 vật chưa rõ loại → phải HỎI loại và chặn nút dựng', async ({ page }) => {
    await page.route('**/api/ai/objects', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ONE_UNKNOWN) }),
    );

    await uploadImage(page);

    await expect(page.getByText('Đây là loại gốm nào?')).toBeVisible({ timeout: 20_000 });
    const buildBtn = page.getByRole('button', { name: /Cắt & dựng 3D/ });
    await expect(buildBtn).toBeDisabled();

    // Chọn loại xong mới cho dựng.
    await page.getByRole('button', { name: 'Đĩa', exact: true }).click();
    await expect(buildBtn).toBeEnabled();
  });

  test('vision không sẵn sàng → lui về luồng khoanh tay, không treo', async ({ page }) => {
    await page.route('**/api/ai/objects', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, count: null, objects: [], vision: false }),
      }),
    );

    await uploadImage(page);

    await expect(page.getByText('BƯỚC 1: KHOANH MỘT VẬT')).toBeVisible({ timeout: 20_000 });
  });

  test('ảnh chồng vật → không dựng từng mảnh, nhưng có đường lui dựng dáng mẫu', async ({ page }) => {
    const builds = [];
    await page.route('**/api/ai/objects', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PILE_OF_BOWLS) }),
    );
    await page.route('**/api/ai/image-to-3d', async (route) => {
      builds.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true, vision: true, status: 'partial', modelType: 'bowl',
          shapeSource: { rim: 'none', section: 'reference' },
          metrics: { fromPile: true }, lathePoints: [], glbUrl: null,
          dimensions: { aspect: 0.43, source: 'reference', aspectSource: 'reference' },
        }),
      });
    });

    await uploadImage(page);

    // Không mời dựng từng MẢNH (mảnh của chồng dựng ra bát méo), nhưng phải
    // có nút dựng DÁNG MẪU — nếu chỉ bảo "chụp riêng giúp mình" thì đó là ngõ cụt.
    await expect(page.getByText(/xếp chồng nên chưa tách được/)).toBeVisible({ timeout: 20_000 });
    const cells = page.getByRole('button', { name: /Vùng \d chưa tách được/ });
    await expect(cells).toHaveCount(2);

    // Bấm vào vùng chồng KHÔNG được dựng (mảnh không phải một chiếc).
    await cells.first().click();
    await page.waitForTimeout(1200);
    expect(builds).toHaveLength(0);

    // Nhưng nút "Bát" phải dựng dáng mẫu: gửi nguyên ảnh + hint 'bowl'.
    await page.getByRole('button', { name: 'Bát', exact: true }).click();
    await expect.poll(() => builds.length, { timeout: 20_000 }).toBeGreaterThan(0);
    expect(builds[0].modelTypeHint).toBe('bowl');
    expect(builds[0].crop).toBeNull();
  });
});
