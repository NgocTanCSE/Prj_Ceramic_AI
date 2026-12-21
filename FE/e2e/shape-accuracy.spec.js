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

test.describe('Shape accuracy (silhouette dựng ra)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoHome(page);
  });

  test('lathe từ mặt cắt bình → view front khớp silhouette IoU ≥ 0.85', async ({ page }) => {
    const iou = await page.evaluate(async () => {
      const mdl = await import('/src/utils/renderFidelity.js');
      const cp = await import('/src/utils/ceramicProfile.js');
      const ortho = await import('/src/utils/orthographicRenderer.js');

      const W = 160;
      const H = 200;
      const cnv = document.createElement('canvas');
      cnv.width = W;
      cnv.height = H;
      const ctx = cnv.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#333';
      ctx.beginPath();
      ctx.moveTo(50, 170); ctx.lineTo(110, 170);
      ctx.quadraticCurveTo(112, 130, 128, 110);
      ctx.quadraticCurveTo(112, 70, 102, 60);
      ctx.lineTo(102, 40); ctx.lineTo(58, 40);
      ctx.lineTo(58, 60);
      ctx.quadraticCurveTo(48, 70, 32, 110);
      ctx.quadraticCurveTo(48, 130, 50, 170);
      ctx.closePath(); ctx.fill();

      const { mask, w, h, bbox } = mdl.extractSilhouetteMaskFromCanvas(cnv);

      const rows = [];
      for (let y = bbox.maxY; y >= bbox.minY; y--) {
        let lo = -1;
        let hi = -1;
        for (let x = 0; x < w; x++) if (mask[y * w + x]) { lo = x; break; }
        for (let x = w - 1; x >= 0; x--) if (mask[y * w + x]) { hi = x; break; }
        rows.push({ r: lo < 0 ? 0 : (hi - lo) / 2 });
      }
      const maxR = Math.max(...rows.map((r) => r.r), 1e-6);
      const scale = 1.3 / maxR;
      const outer = rows.map((row, index) => ({ y: index * scale, r: Math.max(0.5, row.r * scale) }));
      const height = rows.length * scale;
      const lathe = cp.buildClosedProfileFromOuter(outer, {
        modelType: 'vase',
        height,
        maxRadius: 1.3,
        outerSamples: 56,
      });
      for (const p of lathe) p.y -= height / 2;
      lathe.profileSpace = 'absolute';

      const views = ortho.generateOrthographicViews(
        null, 'vase', '#FFFFFF', 0.9, lathe, 'none', '', 'Men Trắng', null, 'none'
      );
      const front = views.find((v) => v.id === 'front');
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = front.previewImg; });
      const S = 512;
      const rc = document.createElement('canvas');
      rc.width = S; rc.height = S;
      const rctx = rc.getContext('2d');
      rctx.drawImage(img, 0, 0, S, S);
      const rd = rctx.getImageData(0, 0, S, S).data;
      let rMinX = S, rMaxX = -1, rMinY = S, rMaxY = -1;
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const i = (y * S + x) * 4;
          const lum = (rd[i] + rd[i + 1] + rd[i + 2]) / 3;
          if (lum < 235) {
            if (x < rMinX) rMinX = x; if (x > rMaxX) rMaxX = x;
            if (y < rMinY) rMinY = y; if (y > rMaxY) rMaxY = y;
          }
        }
      const G = 64;
      const grid = (test, bx0, by0, bx1, by1) => {
        const g = new Uint8Array(G * G);
        for (let gy = 0; gy < G; gy++)
          for (let gx = 0; gx < G; gx++) {
            const sx = bx0 + ((gx + 0.5) / G) * (bx1 - bx0);
            const sy = by0 + ((gy + 0.5) / G) * (by1 - by0);
            g[gy * G + gx] = test(Math.round(sx), Math.round(sy)) ? 1 : 0;
          }
        return g;
      };
      const gA = grid((x, y) => x >= 0 && x < W && y >= 0 && y < H && mask[y * W + x],
        bbox.minX, bbox.minY, bbox.maxX, bbox.maxY);
      const gB = grid((x, y) => {
        const i = (y * S + x) * 4;
        const lum = (rd[i] + rd[i + 1] + rd[i + 2]) / 3;
        return lum < 235;
      }, rMinX, rMinY, rMaxX, rMaxY);
      let inter = 0, union = 0;
      for (let i = 0; i < G * G; i++) {
        if (gA[i] && gB[i]) inter++;
        if (gA[i] || gB[i]) union++;
      }
      return union ? inter / union : 0;
    });

    expect(iou, `silhouette IoU=${iou.toFixed(3)}`).toBeGreaterThanOrEqual(0.85);
  });

  test('lathe từ mặt cắt bát → view front khớp silhouette IoU ≥ 0.85', async ({ page }) => {
    const iou = await page.evaluate(async () => {
      const mdl = await import('/src/utils/renderFidelity.js');
      const cp = await import('/src/utils/ceramicProfile.js');
      const ortho = await import('/src/utils/orthographicRenderer.js');

      const W = 200;
      const H = 140;
      const cnv = document.createElement('canvas');
      cnv.width = W;
      cnv.height = H;
      const ctx = cnv.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#333';
      ctx.beginPath();
      ctx.moveTo(60, 120);
      ctx.quadraticCurveTo(140, 100, 170, 80);
      ctx.lineTo(185, 40);
      ctx.lineTo(15, 40);
      ctx.lineTo(30, 80);
      ctx.quadraticCurveTo(60, 100, 60, 120);
      ctx.closePath(); ctx.fill();

      const { mask, w, h, bbox } = mdl.extractSilhouetteMaskFromCanvas(cnv);

      const rows = [];
      for (let y = bbox.maxY; y >= bbox.minY; y--) {
        let lo = -1;
        let hi = -1;
        for (let x = 0; x < w; x++) if (mask[y * w + x]) { lo = x; break; }
        for (let x = w - 1; x >= 0; x--) if (mask[y * w + x]) { hi = x; break; }
        rows.push({ r: lo < 0 ? 0 : (hi - lo) / 2 });
      }
      const maxR = Math.max(...rows.map((r) => r.r), 1e-6);
      const scale = 1.3 / maxR;
      const outer = rows.map((row, index) => ({ y: index * scale, r: Math.max(0.5, row.r * scale) }));
      const height = rows.length * scale;
      const lathe = cp.buildClosedProfileFromOuter(outer, {
        modelType: 'bowl',
        height,
        maxRadius: 1.3,
        outerSamples: 56,
      });
      for (const p of lathe) p.y -= height / 2;
      lathe.profileSpace = 'absolute';

      const views = ortho.generateOrthographicViews(
        null, 'bowl', '#FFFFFF', 0.9, lathe, 'none', '', 'Men Trắng', null, 'none'
      );
      const front = views.find((v) => v.id === 'front');
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = front.previewImg; });
      const S = 512;
      const rc = document.createElement('canvas');
      rc.width = S;
      rc.height = S;
      const rctx = rc.getContext('2d');
      rctx.drawImage(img, 0, 0, S, S);
      const rd = rctx.getImageData(0, 0, S, S).data;
      let rMinX = S, rMaxX = -1, rMinY = S, rMaxY = -1;
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const i = (y * S + x) * 4;
          const lum = (rd[i] + rd[i + 1] + rd[i + 2]) / 3;
          if (lum < 235) {
            if (x < rMinX) rMinX = x; if (x > rMaxX) rMaxX = x;
            if (y < rMinY) rMinY = y; if (y > rMaxY) rMaxY = y;
          }
        }
      const G = 64;
      const grid = (test, bx0, by0, bx1, by1) => {
        const g = new Uint8Array(G * G);
        for (let gy = 0; gy < G; gy++)
          for (let gx = 0; gx < G; gx++) {
            const sx = bx0 + ((gx + 0.5) / G) * (bx1 - bx0);
            const sy = by0 + ((gy + 0.5) / G) * (by1 - by0);
            g[gy * G + gx] = test(Math.round(sx), Math.round(sy)) ? 1 : 0;
          }
        return g;
      };
      const gA = grid((x, y) => x >= 0 && x < W && y >= 0 && y < H && mask[y * W + x],
        bbox.minX, bbox.minY, bbox.maxX, bbox.maxY);
      const gB = grid((x, y) => {
        const i = (y * S + x) * 4;
        const lum = (rd[i] + rd[i + 1] + rd[i + 2]) / 3;
        return lum < 235;
      }, rMinX, rMinY, rMaxX, rMaxY);
      let inter = 0, union = 0;
      for (let i = 0; i < G * G; i++) {
        if (gA[i] && gB[i]) inter++;
        if (gA[i] || gB[i]) union++;
      }
      return union ? inter / union : 0;
    });

    expect(iou, `silhouette IoU(bát)=${iou.toFixed(3)}`).toBeGreaterThanOrEqual(0.85);
  });
});
