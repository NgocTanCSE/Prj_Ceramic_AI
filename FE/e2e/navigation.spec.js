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
 * Navigation — user clicks the left sidebar to move between screens.
 * The app is a tab-switch SPA (NavigationContext.activeTab), no URL routing.
 */
test.describe('Điều hướng giữa các màn hình (Sidebar)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoHome(page);
  });

  test('Mặc định mở ở Trang chủ với thương hiệu Làng Gốm Biên Hòa', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'LÀNG GỐM BIÊN HÒA' })).toBeVisible();
    // Home screen editorial intro text is a stable landmark.
    await expect(page.getByText(/Tân Vạn/).first()).toBeVisible();
  });

  test('Chuyển sang Thư viện mẫu và thấy bộ lọc danh mục', async ({ page }) => {
    await sidebarNav(page, NAV.gallery).click();
    await expect(page.getByRole('tablist', { name: 'Lọc danh mục' })).toBeVisible();
    await expect(page.locator('#gallery-grid')).toBeVisible();
  });

  test('Chuyển sang Phác thảo mẫu (AI Creator)', async ({ page }) => {
    await sidebarNav(page, NAV.aiCreator).click();
    // Prompt input for describing a ceramic idea.
    await expect(
      page.getByPlaceholder(/Nhập mô tả dáng gốm/).first()
    ).toBeVisible();
  });

  test('Chuyển sang Xưởng tạo hình (Studio 3D) khi chưa có phôi thì hiện màn trống, không nạp mẫu mặc định', async ({ page }) => {
    await sidebarNav(page, NAV.studio).click();
    // No default model is rendered before the user picks / sketches / uploads one.
    await expect(page.getByRole('heading', { name: 'Chưa có phôi gốm nào' })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Tải ảnh & phác thảo mẫu/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Chọn từ Thư viện mẫu/ })).toBeVisible();
  });

  test('Chuyển sang Giỏ hàng và thấy tiêu đề giỏ phôi', async ({ page }) => {
    await sidebarNav(page, NAV.cart).click();
    await expect(page.getByRole('heading', { name: 'Giỏ Phôi & Thiết Kế Gốm' })).toBeVisible();
  });

  test('Chuyển sang trang Đặt lịch ngắm mẫu', async ({ page }) => {
    await sidebarNav(page, NAV.schedule).click();
    // The schedule header text is a styled <span>, not a heading role.
    await expect(page.getByText('ĐẶT LỊCH NGẮM MẪU TẠI XƯỞNG GỐM TÂN VẠN').first()).toBeVisible();
  });

  test('Bấm logo thương hiệu để quay về Trang chủ', async ({ page }) => {
    await sidebarNav(page, NAV.gallery).click();
    await expect(page.getByRole('tablist', { name: 'Lọc danh mục' })).toBeVisible();
    // The brand block is a clickable element with aria-label "Trang chủ Gốm Việt"
    // (rendered twice: desktop sidebar + mobile drawer). Use the first (desktop).
    await page.getByLabel('Trang chủ Gốm Việt').first().click();
    await expect(page.getByRole('tablist', { name: 'Lọc danh mục' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'LÀNG GỐM BIÊN HÒA' })).toBeVisible();
  });
});
