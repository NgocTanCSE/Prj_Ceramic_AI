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

// Bảng tin (newsroom): mock API danh sách + chi tiết vì BE không chạy trong e2e.
const ARTICLES = [
  {
    slug: 'truong-my-nghe-bien-hoa-1903',
    title: 'Trường Mỹ nghệ Biên Hòa 1903 và thế hệ thợ mở lò ở Tân Vạn',
    dek: 'Ngôi trường dạy nghề đầu tiên ở Đông Dương đặt nền cho kỹ thuật khắc chìm.',
    type: 'heritage',
    publishedAt: '2026-12-06T09:00:00+07:00',
    readMinutes: 8,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1493106641515-6b5631de4bb9?auto=format&fit=crop&w=1200&q=80',
    tags: ['Biên Hòa 1903'],
    excerpt: 'Năm 1903, Trường Mỹ nghệ Biên Hòa được lập trên khu đất gần bờ sông Đồng Nai.',
  },
  {
    slug: 'workshop-hoa-cuc-day-thang-12',
    title: 'Buổi chuyên đề hoa cúc dây: từ bản vẽ 3D đến mẻ nung 1220°C',
    dek: 'Một buổi chiều dành cho người đã quen đất: khắc hoa cúc dây trên bình.',
    type: 'workshop',
    publishedAt: '2026-12-02T10:00:00+07:00',
    readMinutes: 5,
    author: 'Xưởng Gốm Sáng Tạo Biên Hòa',
    image: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=1200&q=80',
    tags: ['workshop'],
    excerpt: 'Buổi chuyên đề kéo dài 2,5 giờ, nhận tối đa 6 người để mỗi bàn có một nghệ nhân kèm.',
  },
  {
    slug: 'lo-rong-cui-cao-su-36-gio',
    title: 'Lò rồng 36 giờ: nhật ký một mẻ nung bằng củi cao su',
    dek: 'Củi cao su cháy chậm, cho ngọn lửa dài và ít tro bay.',
    type: 'kiln',
    publishedAt: '2026-11-29T06:00:00+07:00',
    readMinutes: 6,
    author: 'Tổ lò Tân Vạn',
    image: 'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=1200&q=80',
    tags: ['lò rồng'],
    excerpt: 'Lò rồng ở Tân Vạn dài gần 12 mét, nằm nghiêng theo triền đất để hơi nóng tự leo về cuối lò.',
  },
  {
    slug: 'co-ngot-8-11-phan-tram',
    title: 'Co ngót 8–11%: vì sao phôi gốm không đo bằng thước thẳng',
    dek: 'Một chiếc bình cao 22cm khi còn ẩm sẽ chỉ còn khoảng 20cm sau nung.',
    type: 'kiln',
    publishedAt: '2026-11-15T08:00:00+07:00',
    readMinutes: 6,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1603199506016-b9a594b593c0?auto=format&fit=crop&w=1200&q=80',
    tags: ['co ngót'],
    excerpt: 'Đất sét phù sa sông Đồng Nai co ngót theo hai giai đoạn.',
  },
];

function detailFor(article) {
  return {
    ...article,
    body: [
      {
        heading: 'Một xưởng dạy nghề mọc bên bờ sông',
        paragraphs: [
          'Năm 1903, Trường Mỹ nghệ Biên Hòa được lập trên khu đất gần bờ sông Đồng Nai, cách chợ Biên Hòa chừng vài cây số.',
          'Sau khi trường giải thể, nhiều người học nghề mang khuôn đúc và dao trổ về mở lò riêng ở Tân Vạn.',
        ],
      },
    ],
  };
}

async function mockNewsroomApi(page) {
  await page.route('**/api/announcements**', async (route) => {
    const url = new URL(route.request().url());
    const parts = url.pathname.split('/').filter(Boolean);
    const slug = parts[2];

    if (slug) {
      const found = ARTICLES.find((a) => a.slug === slug);
      if (!found) {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'Không tìm thấy bài viết' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: detailFor(found) }),
      });
    }

    const type = url.searchParams.get('type');
    const data = type ? ARTICLES.filter((a) => a.type === type) : ARTICLES;

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, total: data.length, data }),
    });
  });
}

test.describe('Bảng tin xưởng gốm (Newsroom)', () => {
  test.beforeEach(async ({ page }) => {
    await mockNewsroomApi(page);
    await gotoHome(page);
    await sidebarNav(page, NAV.newsroom).click();
    await expect(page.getByRole('heading', { name: /BẢNG TIN XƯỞNG/i })).toBeVisible();
  });

  test('Masthead và hero bài mới nhất hiển thị', async ({ page }) => {
    await expect(page.getByText(/^SỐ 01$/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Bài mới nhất' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: ARTICLES[0].title })
    ).toBeVisible();
  });

  test('Có ít nhất một card bài viết và mở được chi tiết', async ({ page }) => {
    const cards = page.getByRole('button').filter({ hasText: /phút/ });
    expect(await cards.count()).toBeGreaterThan(0);

    await page.getByRole('button', { name: new RegExp(ARTICLES[1].title) }).first().click();

    await expect(page.getByRole('button', { name: /Về bảng tin/ })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Một xưởng dạy nghề mọc bên bờ sông' })
    ).toBeVisible();
    await expect(page.getByText('Đọc tiếp')).toBeVisible();
  });

  test('Bộ lọc theo loại bài hoạt động', async ({ page }) => {
    await expect(page.getByRole('tablist', { name: 'Lọc loại bài viết' })).toBeVisible();

    await page.getByRole('tab', { name: /Sự kiện Workshop/ }).click();
    await expect(page.getByRole('tab', { name: /Sự kiện Workshop/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    await expect(page.getByRole('heading', { name: ARTICLES[1].title })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: ARTICLES[2].title })
    ).toHaveCount(0);

    await page.getByRole('tab', { name: /Tất cả/ }).click();
    await expect(page.getByRole('heading', { name: ARTICLES[2].title })).toBeVisible();
  });

  test('Nút quay lại bảng tin đóng chi tiết bài viết', async ({ page }) => {
    await page.getByRole('button', { name: new RegExp(ARTICLES[2].title) }).first().click();
    await expect(page.getByRole('button', { name: /Về bảng tin/ })).toBeVisible();

    await page.getByRole('button', { name: /Về bảng tin/ }).click();
    await expect(page.getByRole('heading', { name: /BẢNG TIN XƯỞNG/i })).toBeVisible();
    await expect(page.getByRole('tablist', { name: 'Lọc loại bài viết' })).toBeVisible();
  });
});
