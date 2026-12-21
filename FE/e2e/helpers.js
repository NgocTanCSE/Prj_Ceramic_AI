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

/**
 * Shared helpers for user-interaction (UI/E2E) tests.
 *
 * The app is a single-page shell driven by NavigationContext `activeTab`.
 * There is no URL routing, so we assert screen switches by looking for
 * screen-specific headings / landmarks in the DOM.
 */

/** Clear every key the app persists so each test starts from a clean slate. */
export async function resetAppState(page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.clear();
    } catch (_) {
      /* ignore */
    }
  });
}

/** Open the app at the home tab with a clean state. */
export async function gotoHome(page) {
  await resetAppState(page);
  await page.goto('/');
  // The masthead brand is always rendered inside the left sidebar.
  await expect(page.getByRole('heading', { name: 'LÀNG GỐM BIÊN HÒA' })).toBeVisible();
}

/** Click a sidebar navigation item by its visible Vietnamese label. */
export function sidebarNav(page, label) {
  return page.getByRole('button', { name: label, exact: false }).first();
}

/** Sidebar primary nav labels (from LeftSidebar menuItems). */
export const NAV = {
  home: 'Trang chủ',
  gallery: 'Thư viện mẫu',
  aiCreator: 'Phác thảo mẫu',
  studio: 'Xưởng tạo hình',
  newsroom: 'Bảng tin',
  cart: 'Giỏ hàng',
  schedule: 'Đặt lịch ngắm mẫu',
};
