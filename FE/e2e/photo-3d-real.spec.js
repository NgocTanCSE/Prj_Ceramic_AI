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
import fs from 'node:fs';
import path from 'node:path';

/**
 * Cổng "ảnh thật" qua API thật — chỉ kiểm những bất biến KHÔNG phụ thuộc góc
 * nhìn, khung hình hay phép chiếu của pipeline.
 *
 * Vì sao cần: `fidelity.py` chiếu mesh ở đúng `viewElevationDeg` do pipeline tự
 * đoán rồi chuẩn hoá bbox từng bên. Cả hai đều khiến phép so TỰ XÁC NHẬN giả
 * định: góc sai thì hai bên cùng sai một hướng, chuẩn hoá bbox thì xoá khác biệt
 * tỉ lệ. Đã gặp đúng cảnh đó — `bowl-003` dựng ra H/D 2.647 (bát thành ống) mà
 * cổng vẫn PASS, vì cổng còn không truyền hint nên ảnh bị loại trước khi chấm.
 *
 * Ở đây chỉ dùng hai thứ đo được mà không cần góc:
 *   1. ảnh có nhãn thư viện KHÔNG được rơi vào ngõ cụt: phải xác định được loại
 *      và phải có hình để dựng (GLB hoặc lathePoints);
 *   2. H/D thật của mesh phải nằm trong dải gốm bưng được của loại đó.
 */

const SAMPLES = path.resolve(process.cwd(), 'src/data/processed');
const AI_BASE = process.env.E2E_AI_BASE || 'http://localhost:8000';

const ASPECT_BAND = {
  bowl: [0.25, 0.90],
  mug: [0.55, 1.60],
  plate: [0.05, 0.35],
  vase: [0.55, 3.00],
};

// TOÀN BỘ 24 ảnh mẫu, không chọn lọc. Bản trước tôi chỉ liệt 10 ảnh và bỏ sót
// đúng `bowl-003` — ảnh hay hỏng nhất. Cổng bỏ sót ảnh xấu là cổng vô dụng.
const SAMPLES_UNDER_TEST = [
  'plate-001', 'plate-002', 'plate-003', 'plate-004', 'plate-005', 'plate-006',
  'bowl-001', 'bowl-002', 'bowl-003', 'bowl-004', 'bowl-005', 'bowl-006',
  'mug-001', 'mug-002', 'mug-003', 'mug-004', 'mug-005', 'mug-006',
  'vase-001', 'vase-002', 'vase-003', 'vase-004', 'vase-005', 'vase-006',
];

function sampleDataUrl(name) {
  const buf = fs.readFileSync(path.join(SAMPLES, `pottery-${name}.png`));
  return `data:image/png;base64,${buf.toString('base64')}`;
}

test.describe('Cổng ảnh thật — mesh từ API thật phải hợp lý vật lý, không ngõ cụt', () => {
  for (const name of SAMPLES_UNDER_TEST) {
    const expectedType = name.split('-')[0];

    test(`${name}: xác định được loại, có hình, H/D trong dải ${expectedType}`, async () => {
      const res = await fetch(`${AI_BASE}/api/ai/image-to-3d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: sampleDataUrl(name),
          productId: `pottery-${name}`,
          options: { autoIsolate: true, wantProfile: true },
        }),
      });
      expect(res.ok, `API trả ${res.status}`).toBeTruthy();
      const json = await res.json();

      expect(json.vision, 'vision phải sẵn sàng').toBe(true);
      expect(json.success !== false).toBe(true);

      expect(
        json.modelType,
        `phải xác định được loại (status=${json.status}/${json.reason})`,
      ).toBeTruthy();

      // Không ngõ cụt: phải có GLB hoặc lathePoints để dựng.
      const hasGeometry = !!json.glbUrl
        || (Array.isArray(json.lathePoints) && json.lathePoints.length >= 8);
      expect(hasGeometry, `không có hình để dựng (status=${json.status})`).toBe(true);

      const band = ASPECT_BAND[json.modelType];
      const aspect = json.dimensions?.aspect;
      if (band && Number.isFinite(aspect)) {
        expect(aspect, `H/D ${aspect} dưới dải ${band}`).toBeGreaterThanOrEqual(band[0]);
        expect(aspect, `H/D ${aspect} trên dải ${band}`).toBeLessThanOrEqual(band[1]);
      }

      console.log(
        `${name}: type=${json.modelType} H/D=${aspect} ` +
        `src=${JSON.stringify(json.shapeSource)} fromPile=${json.metrics?.fromPile === true}`,
      );
    });
  }
});
