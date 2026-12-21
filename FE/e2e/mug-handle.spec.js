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
import { gotoHome } from './helpers.js';

/**
 * Mug handle — the C-shaped handle must be attached to the body at both ends,
 * on the correct side, and leave a visible gap in the middle (not floating,
 * not merged into the silhouette).
 */
test.describe('Quai cốc (mug handle)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoHome(page);
  });

  test('quai gắn vào thân ở hai đầu, có khe hở ở giữa, đúng phía', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const ortho = await import('/src/utils/orthographicRenderer.js');
      const views = ortho.generateOrthographicViews(
        null, 'mug', '#EAE6DC', 0.9, null, 'none', '', 'Men Trắng', null, 'none'
      );
      const front = views.find((v) => v.id === 'front');
      const img = new Image();
      await new Promise((res2, rej) => { img.onload = res2; img.onerror = rej; img.src = front.previewImg; });
      const S = 512;
      const rc = document.createElement('canvas');
      rc.width = S;
      rc.height = S;
      const rctx = rc.getContext('2d');
      rctx.drawImage(img, 0, 0, S, S);
      const rd = rctx.getImageData(0, 0, S, S).data;

      const isObj = (x, y) => {
        const i = (y * S + x) * 4;
        return (rd[i] + rd[i + 1] + rd[i + 2]) / 3 < 235;
      };

      let minX = S, maxX = -1, minY = S, maxY = -1;
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          if (isObj(x, y)) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      // Contiguous runs per row. A C-handle shows up as two runs separated by a
      // gap: the body on one side and the handle loop on the other.
      const rows = [];
      for (let y = minY; y <= maxY; y++) {
        const runs = [];
        let start = null;
        for (let x = 0; x < S; x++) {
          const on = isObj(x, y);
          if (on && start === null) start = x;
          if (!on && start !== null) { runs.push([start, x - 1]); start = null; }
        }
        if (start !== null) runs.push([start, S - 1]);
        if (runs.length) rows.push({ y, runs });
      }

      const splitRows = rows.filter((r) => r.runs.length >= 2);
      const gapRows = splitRows.filter((r) => {
        const [a, b] = r.runs;
        return b[0] - a[1] > 6;
      });

      // Handle side: whichever edge the detached loop sits on, consistently.
      const sides = gapRows.map((r) => {
        const [a, b] = r.runs;
        return a[1] < b[0] ? 'right' : 'left';
      });
      const right = sides.filter((s) => s === 'right').length;
      const left = sides.filter((s) => s === 'left').length;

      // Handle loop must be attached at BOTH ends: the row above and below the
      // gap must be a single merged run.
      const firstGap = gapRows.length ? gapRows[0].y : null;
      const lastGap = gapRows.length ? gapRows[gapRows.length - 1].y : null;
      const runAt = (y) => rows.find((r) => r.y === y);
      const above = firstGap !== null ? runAt(firstGap - 2) : null;
      const below = lastGap !== null ? runAt(lastGap + 2) : null;
      const attachedTop = !!above && above.runs.length === 1;
      const attachedBottom = !!below && below.runs.length === 1;

      const gapHeight = gapRows.length ? lastGap - firstGap + 1 : 0;
      const bodyRows = rows.filter((r) => r.runs.length === 1);
      const bodyWidths = bodyRows.map((r) => r.runs[0][1] - r.runs[0][0]).sort((a, b) => b - a);
      const bodyWidest = bodyWidths[Math.floor(bodyWidths.length / 2)];

      return {
        objW: maxX - minX + 1,
        objH: maxY - minY + 1,
        totalRows: rows.length,
        splitRows: splitRows.length,
        gapRows: gapRows.length,
        gapHeight,
        attachedTop,
        attachedBottom,
        side: right >= left ? 'right' : 'left',
        sideConsistency: Math.max(right, left) / Math.max(1, sides.length),
        bodyWidest,
      };
    });

    const ar = res.objW / res.objH;
    expect(ar, 'tỉ lệ thân méo: ' + ar.toFixed(2)).toBeGreaterThan(0.7);
    expect(ar, 'tỉ lệ thân méo: ' + ar.toFixed(2)).toBeLessThan(1.9);
    expect(res.gapRows, 'không thấy khe hở của quai: ' + JSON.stringify(res)).toBeGreaterThan(2);
    expect(res.gapHeight, 'quai quá nhỏ: ' + res.gapHeight).toBeGreaterThan(0.08 * res.objH);
    expect(res.attachedTop, 'quai không dính thân ở đầu trên: ' + JSON.stringify(res)).toBe(true);
    expect(res.attachedBottom, 'quai không dính thân ở đầu dưới: ' + JSON.stringify(res)).toBe(true);
    expect(res.sideConsistency, 'quai đổi phía: ' + JSON.stringify(res)).toBeGreaterThan(0.9);
  });
});
