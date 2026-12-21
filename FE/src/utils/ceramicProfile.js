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

/**
 * ceramicProfile.js — Nguồn chân lý duy nhất (single source of truth) cho hình học
 * tiết diện gốm tròn xoay.
 *
 * QUY ƯỚC:
 *  - `buildLatheProfile()` trả về tiết diện KHÉP KÍN (thành trong + vành + thành ngoài
 *    + foot ring) theo đúng thứ tự để `THREE.LatheGeometry` dựng thành khối rắn:
 *      tâm đáy trong (x=0) → thành trong đi LÊN → vành miệng bo tròn
 *      → thành ngoài đi XUỐNG → foot ring → tâm đáy ngoài (x=0).
 *  - `buildSurfaceProfile()` chỉ trả thành NGOÀI (outer wall), y tăng dần, đã
 *    normalize về đúng miền Y/R mà `ceramicTextureGenerator.getDefaultLatheProfile`
 *    đang dùng (dùng cho circumference + decal + texture).
 *  - Mọi điểm là object thuần `{x, y}` (x = bán kính, y = cao độ) — KHÔNG phụ thuộc
 *    THREE để test được bằng node thuần. Chỉ `ceramicHandle.js` mới import THREE.
 *
 * HỆ TRỤC: gốc y=0 tại mặt bàn (foot ring tiếp đất), y tăng lên miệng.
 * Build profile native dùng y ∈ [0, height]; `normalizeProfile` mới ánh xạ sang
 * không gian target (y ∈ [-1.15, 1.30] v.v.) của scene 3D.
 */

/** Không gian target của scene 3D — giữ nguyên như createCeramicGeometry cũ. */
export const PROFILE_TARGETS = Object.freeze({
  vase: Object.freeze({ ySpan: 2.45, maxRadius: 1.15, minY: -1.15 }),
  'vase-narrow-neck': Object.freeze({ ySpan: 2.45, maxRadius: 1.15, minY: -1.15 }),
  bowl: Object.freeze({ ySpan: 1.20, maxRadius: 1.40, minY: -0.65 }),
  plate: Object.freeze({ ySpan: 0.48, maxRadius: 1.55, minY: -0.22 }),
  mug: Object.freeze({ ySpan: 1.50, maxRadius: 1.05, minY: -0.75 }),
});

/**
 * Bảng neo thành ngoài: [t, radiusFactor].
 *  - t ∈ [0,1]: 0 = foot ring tiếp đất, 1 = mép ngoài miệng.
 *  - radiusFactor nhân với bán kính lớn nhất R của dáng.
 * PCHIP (monotone cubic) nội suy giữa các neo ⇒ mượt, C1, không overshoot.
 */
const SHAPE_DEFS = {
  // Bình hoa cổ cao, bụng nở thấp, cổ thắt rồi loe nhẹ ở miệng
  vase: {
    height: 2.45,
    radius: 1.15,
    thicknessRatio: 0.048,
    footRatio: 0.78,
    footHeightRatio: 0.055,
    rimRoundRatio: 0.045,
    anchors: [
      [0.00, 0.59], [0.06, 0.63], [0.18, 0.80], [0.30, 0.95],
      [0.42, 1.00], [0.52, 0.98], [0.62, 0.85], [0.72, 0.56],
      [0.82, 0.45], [0.92, 0.38], [1.00, 0.35],
    ],
  },
  // Bình cổ nhỏ (bottle vase): bụng bầu thấp, cổ rất thon, miệng loe thanh
  'vase-narrow-neck': {
    height: 2.45,
    radius: 1.15,
    thicknessRatio: 0.046,
    footRatio: 0.76,
    footHeightRatio: 0.055,
    rimRoundRatio: 0.045,
    anchors: [
      [0.00, 0.48], [0.05, 0.55], [0.16, 0.72], [0.30, 0.90],
      [0.42, 1.00], [0.50, 0.94], [0.60, 0.62], [0.70, 0.40],
      [0.80, 0.26], [0.90, 0.225], [1.00, 0.255],
    ],
  },
  // Cốc: thân trụ hơi bầu, miệng hơi loe, foot ring rộng
  mug: {
    height: 1.50,
    radius: 1.05,
    thicknessRatio: 0.105,
    footRatio: 0.86,
    footHeightRatio: 0.045,
    rimRoundRatio: 0.055,
    anchors: [
      [0.00, 0.78], [0.06, 0.83], [0.20, 0.92], [0.45, 0.99],
      [0.62, 1.00], [0.82, 0.985], [0.94, 0.97], [1.00, 0.965],
    ],
  },
  // Bát: chân nhỏ, thành loe dần, miệng rộng nhất
  bowl: {
    height: 1.20,
    radius: 1.40,
    thicknessRatio: 0.080,
    footRatio: 0.72,
    footHeightRatio: 0.090,
    rimRoundRatio: 0.045,
    anchors: [
      [0.00, 0.33], [0.08, 0.36], [0.20, 0.45], [0.32, 0.57],
      [0.45, 0.65], [0.58, 0.75], [0.70, 0.87], [0.82, 0.95],
      [0.92, 1.00], [1.00, 0.985],
    ],
  },
  // Đĩa nông: chân mộc nhỏ, lòng nông, vành rộng gần như phẳng
  plate: {
    height: 0.48,
    radius: 1.55,
    thicknessRatio: 0.048,
    footRatio: 0.66,
    footHeightRatio: 0.160,
    rimRoundRatio: 0.030,
    anchors: [
      [0.00, 0.42], [0.10, 0.55], [0.24, 0.72], [0.42, 0.87],
      [0.62, 0.96], [0.80, 1.00], [0.92, 1.00], [1.00, 0.99],
    ],
  },
};

/**
 * Miền giá trị CŨ của getDefaultLatheProfile — dùng cho space 'texture' để có thể
 * delegate sang module này mà decal/circumference không lệch một pixel.
 * (maxR + khoảng Y gốc của từng dáng.)
 */
export const LEGACY_SURFACE_MAX_R = Object.freeze({
  vase: 1.18,
  'vase-narrow-neck': 1.15,
  mug: 1.04,
  bowl: 1.48,
  plate: 1.00,
});

export const LEGACY_SURFACE_Y = Object.freeze({
  vase: Object.freeze({ minY: -1.15, spanY: 2.45 }),
  'vase-narrow-neck': Object.freeze({ minY: -1.20, spanY: 2.60 }),
  mug: Object.freeze({ minY: -0.75, spanY: 1.49 }),
  bowl: Object.freeze({ minY: -0.65, spanY: 1.19 }),
  plate: Object.freeze({ minY: -0.22, spanY: 0.48 }),
});


function pchipSlopes(xs, ys) {
  const n = xs.length;
  if (n === 1) return [0];
  if (n === 2) {
    const d = (ys[1] - ys[0]) / Math.max(1e-9, xs[1] - xs[0]);
    return [d, d];
  }

  const h = new Array(n - 1);
  const d = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = Math.max(1e-9, xs[i + 1] - xs[i]);
    d[i] = (ys[i + 1] - ys[i]) / h[i];
  }

  const m = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }

  const endSlope = (h0, h1, d0, d1) => {
    let s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (s * d0 <= 0) s = 0;
    else if (d0 * d1 <= 0 && Math.abs(s) > Math.abs(3 * d0)) s = 3 * d0;
    return s;
  };
  m[0] = endSlope(h[0], h[1], d[0], d[1]);
  m[n - 1] = endSlope(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
  return m;
}

function evalPchip(xs, ys, ms, x) {
  const n = xs.length;
  if (n === 1 || x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }

  const h = Math.max(1e-9, xs[hi] - xs[lo]);
  const t = (x - xs[lo]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * ys[lo] + h10 * h * ms[lo] + h01 * ys[hi] + h11 * h * ms[hi];
}

function makeOuterFn(anchors, radius) {
  const xs = anchors.map((a) => a[0]);
  const ys = anchors.map((a) => a[1] * radius);
  const ms = pchipSlopes(xs, ys);
  return (t) => {
    const s = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
    return Math.max(1e-4, evalPchip(xs, ys, ms, s));
  };
}

/**
 * PROFILE_SPEC — mô tả từng dáng gốm.
 * `outer(t)` trả bán kính thành ngoài (world unit, native) tại t ∈ [0,1] (0=đáy, 1=miệng).
 */
export const PROFILE_SPEC = {};
for (const [modelType, def] of Object.entries(SHAPE_DEFS)) {
  PROFILE_SPEC[modelType] = Object.freeze({
    height: def.height,
    radius: def.radius,
    thicknessRatio: def.thicknessRatio,
    footRatio: def.footRatio,
    footHeightRatio: def.footHeightRatio,
    rimRoundRatio: def.rimRoundRatio,
    outer: makeOuterFn(def.anchors, def.radius),
  });
}
Object.freeze(PROFILE_SPEC);

const DEFAULT_SPEC = PROFILE_SPEC.bowl;

/** Metadata cho UI (thông số quy cách tham khảo). */
export const PROFILE_META = Object.freeze({
  vase: Object.freeze({
    heightRatio: 2.13, radiusRatio: 1.00, thicknessMm: 6.0, capacityMl: 1200,
    heightCm: 22, widthCm: 12,
  }),
  'vase-narrow-neck': Object.freeze({
    heightRatio: 2.13, radiusRatio: 1.00, thicknessMm: 5.5, capacityMl: 800,
    heightCm: 24, widthCm: 12,
  }),
  mug: Object.freeze({
    heightRatio: 1.43, radiusRatio: 0.91, thicknessMm: 6.5, capacityMl: 380,
    heightCm: 10.5, widthCm: 8.5,
  }),
  bowl: Object.freeze({
    heightRatio: 0.86, radiusRatio: 1.22, thicknessMm: 6.5, capacityMl: 450,
    heightCm: 7.2, widthCm: 14.5,
  }),
  plate: Object.freeze({
    heightRatio: 0.31, radiusRatio: 1.35, thicknessMm: 5.3, capacityMl: null,
    heightCm: 3.2, widthCm: 22,
  }),
});

/**
 * Đọc quy cách (cao × đường kính) TỪ HÌNH KHỐI đã dựng, không lấy từ chữ.
 *
 * Ảnh 2D chỉ cho biết TỶ LỆ cao/rộng, không cho biết kích thước tuyệt đối, nên
 * cách duy nhất để số in ra không mâu thuẫn với khối 3D là: chọn một kích thước
 * quy chuẩn của dáng rồi suy kích thước còn lại từ tỷ lệ đo được. Nhờ vậy một
 * chiếc bình bè 0.56× sẽ ghi "Đường kính 12cm × Cao 6,7cm" thay vì dán nhãn
 * "Cao 22cm × Đường kính 12cm" của bình cao.
 *
 * @param {Array<{x:number,y:number}>} lathePoints tiết diện đã ở không gian scene
 * @param {string} modelType
 * @returns {{heightCm:number, diameterCm:number, aspect:number|null, text:string, measured:boolean}}
 */
export function describeProfileDimensions(lathePoints, modelType = 'bowl') {
  const meta = PROFILE_META[modelType] || PROFILE_META.vase;
  const round = (value) => Math.round(value * 10) / 10;
  const fmt = (value) => `${round(value)}`.replace('.', ',');

  const points = (Array.isArray(lathePoints) ? lathePoints : [])
    .filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));

  let maxRadius = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const r = Math.abs(p.x);
    if (r > maxRadius) maxRadius = r;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const heightUnits = maxY - minY;
  const diameterUnits = maxRadius * 2;
  const measured = points.length >= 4 && maxRadius > 1e-4 && heightUnits > 1e-4;

  let aspect = null;
  let heightCm = meta.heightCm;
  let diameterCm = meta.widthCm;

  if (measured) {
    aspect = heightUnits / diameterUnits;
    // aspect ≥ 1: vật cao hơn rộng ⇒ neo chiều cao, suy đường kính.
    if (aspect >= 1) {
      heightCm = meta.heightCm;
      diameterCm = heightCm / aspect;
    } else {
      diameterCm = meta.widthCm;
      heightCm = diameterCm * aspect;
    }
  }

  const text = diameterCm >= heightCm
    ? `Đường kính ${fmt(diameterCm)}cm × Cao ${fmt(heightCm)}cm`
    : `Cao ${fmt(heightCm)}cm × Đường kính ${fmt(diameterCm)}cm`;

  return { heightCm: round(heightCm), diameterCm: round(diameterCm), aspect, text, measured };
}


function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function dedupeConsecutive(points, eps = 1e-6) {
  const out = [];
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - p.x) < eps && Math.abs(prev.y - p.y) < eps) continue;
    out.push(p);
  }
  return out;
}

/**
 * Dựng tiết diện khép kín từ thành ngoài (outer-only, y tăng dần).
 * Tự thêm: foot ring lõm, thành trong offset ngang, vành miệng bo tròn.
 *
 * @param {Array<{x?:number,y:number,r?:number}>} outerPoints
 * @param {object} options { modelType, height, maxRadius, thicknessRatio, footRatio,
 *                           footHeightRatio, rimRoundRatio, outerSamples,
 *                           rimSegments }
 * @returns {Array<{x:number,y:number}>} khép kín, điểm đầu/cuối x=0
 */
export function buildClosedProfileFromOuter(outerPoints, options = {}) {
  const spec = PROFILE_SPEC[options.modelType] || DEFAULT_SPEC;

  const raw = (Array.isArray(outerPoints) ? outerPoints : [])
    .map((p) => ({
      y: Number.isFinite(p?.y) ? p.y : 0,
      r: Number.isFinite(p?.r) ? p.r : (Number.isFinite(p?.x) ? p.x : 0),
    }))
    .filter((p) => Number.isFinite(p.y) && p.r > 1e-5);

  if (raw.length < 2) {
    throw new Error(`buildClosedProfileFromOuter: cần ≥2 điểm outer hợp lệ (nhận ${raw.length})`);
  }

  raw.sort((a, b) => a.y - b.y);

  // Gộp điểm cùng Y (giữ bán kính lớn nhất = thành ngoài)
  const merged = [];
  for (const p of raw) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.y - p.y) < 1e-6) {
      last.r = Math.max(last.r, p.r);
    } else {
      merged.push({ y: p.y, r: p.r });
    }
  }
  if (merged.length < 2) {
    throw new Error('buildClosedProfileFromOuter: outer profile suy biến sau khi gộp điểm');
  }

  const srcMinY = merged[0].y;
  const srcSpanY = Math.max(1e-6, merged[merged.length - 1].y - srcMinY);
  const srcMaxR = Math.max(...merged.map((p) => p.r));

  const H = options.height !== undefined ? options.height : srcSpanY;
  const maxRadiusOpt = options.maxRadius !== undefined ? options.maxRadius : srcMaxR;
  const R = Math.max(1e-5, maxRadiusOpt);
  const rScale = R / srcMaxR;

  const xs = merged.map((p) => ((p.y - srcMinY) / srcSpanY) * H);
  const rs = merged.map((p) => Math.max(1e-5, p.r * rScale));
  const ms = pchipSlopes(xs, rs);
  const outerAt = (y) => Math.max(1e-5, evalPchip(xs, rs, ms, clamp(y, 0, H)));

  const footRatio = options.footRatio !== undefined ? options.footRatio : spec.footRatio;

  const thicknessRatio = options.thicknessRatio !== undefined
    ? options.thicknessRatio
    : spec.thicknessRatio;
  const thickness = Math.max(1e-4, thicknessRatio * R);

  const footHeightRatio = options.footHeightRatio !== undefined
    ? options.footHeightRatio
    : spec.footHeightRatio;
  const footHeight = clamp(footHeightRatio * H, 0.008 * H, 0.30 * H);

  const rimRoundRatio = options.rimRoundRatio !== undefined
    ? options.rimRoundRatio
    : spec.rimRoundRatio;
  // Bán kính bo vành = NỬA bề dày ⇒ vành là nửa đường tròn hoàn chỉnh
  // (mép trong và mép ngoài hội tụ tại một đỉnh duy nhất ở y = H).
  // rimRoundRatio là trần trên để dáng mỏng không bị bo quá tay.
  const rimRound = Math.max(
    1e-5,
    Math.min(rimRoundRatio * R, 0.5 * thickness)
  );

  // Cao độ nơi 2 cung bo bắt đầu. Đỉnh phôi đúng bằng H.
  const rimTopY = H - rimRound;
  const outerAtRim = outerAt(rimTopY);
  const innerAtRim = Math.max(1e-4, outerAtRim - thickness);
  const outerCornerCx = outerAtRim - rimRound;
  const innerCornerCx = innerAtRim + rimRound;

  // Độ dày sàn đáy (từ đỉnh recess lên tới mặt lòng trong)
  const baseSlab = Math.max(1.4 * thickness, 0.035 * H);
  let innerFloorY = footHeight + baseSlab;
  const maxInnerFloorY = Math.min(rimTopY - 0.25 * thickness, H * 0.75);
  if (innerFloorY > maxInnerFloorY) {
    innerFloorY = Math.max(
      footHeight + 0.12 * (H - footHeight),
      Math.min(innerFloorY, maxInnerFloorY)
    );
  }

  const outerSamples = Math.max(16, Math.floor(options.outerSamples ?? 72));
  const rimSegments = Math.max(3, Math.floor(options.rimSegments ?? 8));

  // Thành ngoài phủ TRỌN chiều cao 0 → rimTopY (kể cả phần đặc dưới đáy lòng).
  // Thành trong chỉ bắt đầu từ innerFloorY. Hai nhánh dùng CHUNG lưới Y ở đoạn
  // chúng trùng nhau, nên bề dày đo theo phương ngang vẫn đúng `thickness`.
  const outerYs = [];
  for (let i = 0; i <= outerSamples; i++) {
    outerYs.push((rimTopY * i) / outerSamples);
  }
  const wallYs = outerYs.filter((y) => y >= innerFloorY - 1e-9);
  if (!wallYs.length || wallYs[0] > innerFloorY + 1e-9) wallYs.unshift(innerFloorY);

  const pts = [];

  // 1) Tâm đáy lòng trong (trên trục)
  pts.push({ x: 0, y: innerFloorY });

  // 2) Thành trong đi LÊN: offset NGANG đúng `thickness` tại cùng cao độ Y
  for (const y of wallYs) {
    pts.push({ x: Math.max(1e-4, outerAt(y) - thickness), y });
  }

  // 3) Vành miệng bo tròn: cung góc trong (180° → 90°)
  for (let k = 1; k <= rimSegments; k++) {
    const a = Math.PI - (Math.PI / 2) * (k / rimSegments);
    pts.push({
      x: Math.max(1e-4, innerCornerCx + rimRound * Math.cos(a)),
      y: rimTopY + rimRound * Math.sin(a),
    });
  }

  // Mặt trên vành phẳng (đúng cao độ H)
  pts.push({ x: Math.max(1e-4, outerCornerCx), y: H });

  // 4) Cung góc ngoài vành (90° → 0°), hạ xuống thành ngoài
  const outerArc = [];
  for (let k = 1; k <= rimSegments; k++) {
    const a = Math.PI / 2 - (Math.PI / 2) * (k / rimSegments);
    const p = {
      x: Math.max(1e-4, outerCornerCx + rimRound * Math.cos(a)),
      y: rimTopY + rimRound * Math.sin(a),
    };
    pts.push(p);
    outerArc.push(p);
  }

  // 5) Thành ngoài đi XUỐNG — phủ trọn 0 → rimTopY (không hụt phần dưới đáy)
  for (let i = outerYs.length - 1; i >= 0; i--) {
    const y = outerYs[i];
    const x = outerAt(y);
    const prev = pts[pts.length - 1];
    if (prev && Math.abs(prev.x - x) < 1e-6 && Math.abs(prev.y - y) < 1e-6) continue;
    pts.push({ x, y });
  }

  // 6) Foot ring — vành khuyên tiếp đất thật + đáy ngoài lõm (recess):
  //    thành ngoài hạ xuống (footR, 0) → chạy vào trong trên mặt bàn tới mép trong
  //    vành tiếp đất (contactR, 0) → lõm cong LÊN tới tâm đáy (0, footHeight).
  //    footRatio = contactR / footR  ⇒ recess luôn nằm trong vành chân.
  // Bán kính vành chân: ưu tiên số ĐO TỪ ẢNH (caller truyền vào). Silhouette
  // thật thường bị cắt một hai hàng bóng đổ ở đáy, nên `outerAt(0)` có thể nhỏ
  // hơn bề rộng thật của hàng cuối ⇒ cho phép nới rộng tới 1.35×, và cũng cho
  // co lại 0.55× khi hàng cuối bị bóng đổ vuốt ra ngoài.
  const outerBaseR = outerAt(0);
  const measuredFootR = Number.isFinite(options.footRadius) && options.footRadius > 1e-5
    ? options.footRadius
    : null;
  const footR = measuredFootR === null
    ? outerBaseR
    : clamp(measuredFootR, 0.55 * outerBaseR, 1.35 * outerBaseR);
  const contactRatio = Math.min(0.94, Math.max(0.30, footRatio));
  const contactR = footR * contactRatio;
  const recessDepth = footHeight;
  // Vành chân rộng hơn hàng thành ngoài thấp nhất ⇒ chạy ngang ra trên mặt bàn
  // tới footR trước khi lõm vào, để đáy là vành khuyên phẳng chứ không hụt.
  if (footR > outerBaseR + 1e-6) pts.push({ x: footR, y: 0 });
  pts.push({ x: contactR, y: 0 });                      // mép trong vành tiếp đất
  pts.push({ x: contactR * 0.62, y: recessDepth * 0.55 }); // lõm cong lên
  pts.push({ x: contactR * 0.26, y: recessDepth * 0.90 });
  pts.push({ x: 0, y: recessDepth });                   // tâm đáy ngoài (trên trục)

  const cleaned = dedupeConsecutive(pts);

  // Đảm bảo đóng đáy đúng: điểm cuối trên trục
  if (Math.abs(cleaned[cleaned.length - 1].x) > 1e-9) {
    cleaned.push({ x: 0, y: cleaned[cleaned.length - 1].y });
  }

  // Nhánh thành ngoài thuần (y TĂNG dần) — dùng cho surface profile / decal.
  // Phủ TRỌN chiều cao 0 → H (kể cả phần dưới lòng trong) để decal không bị hụt đáy.
  const surfaceNative = [];
  for (let i = 0; i <= outerSamples; i++) {
    const y = (rimTopY * i) / outerSamples;
    surfaceNative.push({ y, r: outerAt(y) });
  }
  for (let i = outerArc.length - 1; i >= 0; i--) {
    const p = outerArc[i];
    const last = surfaceNative[surfaceNative.length - 1];
    if (p.y <= last.y + 1e-9) continue;
    surfaceNative.push({ y: p.y, r: p.x });
  }

  cleaned.surfaceNative = surfaceNative;
  cleaned.profileSpace = 'raw';
  cleaned.meta = {
    modelType: options.modelType || 'bowl',
    height: H,
    maxRadius: Math.max(...cleaned.map((p) => p.x)),
    thickness,
    footHeight,
    innerFloorY,
    rimRound,
  };
  return cleaned;
}

/**
 * Build tiết diện lathe khép kín cho một dáng chuẩn.
 *
 * @param {'vase'|'vase-narrow-neck'|'mug'|'bowl'|'plate'} modelType
 * @param {object} options { height?, maxRadius?, thicknessRatio?, footRatio?,
 *                           footHeightRatio?, rimRoundRatio?, samples?, outerSamples?,
 *                           rimSegments?, outerPoints? }
 * @returns {Array<{x:number,y:number}>}
 */
export function buildLatheProfile(modelType = 'bowl', options = {}) {
  const spec = PROFILE_SPEC[modelType] || PROFILE_SPEC.bowl;
  const H = options.height !== undefined ? options.height : spec.height;
  const R = options.maxRadius !== undefined ? options.maxRadius : spec.radius;
  const radiusScale = R / spec.radius;

  let outer = options.outerPoints;
  if (!Array.isArray(outer) || outer.length < 2) {
    const samples = Math.max(8, Math.floor(options.samples ?? 64));
    outer = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      outer.push({ y: t * H, r: spec.outer(t) * radiusScale });
    }
  }

  return buildClosedProfileFromOuter(outer, {
    ...options,
    modelType,
    height: H,
    maxRadius: R,
  });
}


/**
 * Thành ngoài (outer-only), y TĂNG dần. Sinh TRỰC TIẾP từ nhánh outer wall của
 * `buildLatheProfile` cùng dáng (cùng spline, cùng đường bo vành) ⇒ decal và
 * texture luôn bám đúng mặt ngoài của khối 3D, không lệch silhouette.
 *
 * @param {string} modelType
 * @param {object} options
 *   - space: 'model' (mặc định, r theo world unit của scene) |
 *            'texture' (r co về đúng miền getDefaultLatheProfile: bowl 1.48…)
 *   - height?, maxRadius?, samples?, outerSamples?, rimSegments?
 * @returns {Array<{y:number,r:number}>} y tăng đơn điệu
 */
export function buildSurfaceProfile(modelType = 'bowl', options = {}) {
  const spec = PROFILE_SPEC[modelType] || PROFILE_SPEC.bowl;
  const target = PROFILE_TARGETS[modelType] || PROFILE_TARGETS.vase;
  const H = options.height !== undefined ? options.height : spec.height;
  const R = options.maxRadius !== undefined ? options.maxRadius : spec.radius;
  const space = options.space || 'model';
  const samples = Math.max(8, Math.floor(options.samples ?? 72));
  const rimSegments = Math.max(3, Math.floor(options.rimSegments ?? 8));

  // Dùng chung pipeline dựng profile khép kín rồi lấy đúng nhánh thành ngoài.
  const closed = buildLatheProfile(modelType, {
    height: H,
    maxRadius: R,
    samples,
    outerSamples: samples,
    rimSegments,
  });
  const native = closed.surfaceNative || [];

  // 'texture': map về ĐÚNG miền (Y + max r) mà getDefaultLatheProfile đang dùng
  const isTexture = space === 'texture';
  const legacyR = LEGACY_SURFACE_MAX_R[modelType];
  const legacyY = LEGACY_SURFACE_Y[modelType] || target;
  const nativeMaxR = Math.max(1e-6, ...native.map((p) => p.r));
  const rScale = isTexture && legacyR ? legacyR / nativeMaxR : 1;
  const yMin = isTexture ? legacyY.minY : target.minY;
  const ySpan = isTexture ? legacyY.spanY : target.ySpan;

  return native.map((p) => ({
    y: yMin + (p.y / H) * ySpan,
    r: p.r * rScale,
  }));
}

/** Tra nhanh outer profile (texture space) — drop-in cho getDefaultLatheProfile. */
export const SURFACE_PROFILE = Object.freeze(
  Object.fromEntries(
    Object.keys(PROFILE_SPEC).map((type) => [
      type,
      Object.freeze(buildSurfaceProfile(type, { space: 'texture' })),
    ])
  )
);

export function getSurfaceProfile(modelType = 'bowl', space = 'model') {
  return buildSurfaceProfile(modelType, { space });
}

/**
 * Drop-in thay thế cho `ceramicTextureGenerator.getDefaultLatheProfile`:
 * cùng shape `{y, r}`, cùng miền Y/maxR, nhưng đường cong mượt (80 điểm)
 * thay vì 6-8 điểm gãy khúc ⇒ circumference & decal chính xác hơn.
 * @returns {Array<{y:number,r:number}>}
 */
export function getDefaultLatheProfile(modelType = 'bowl') {
  return buildSurfaceProfile(modelType, { space: 'texture' });
}

/**
 * Drop-in thay thế cho `ceramicTextureGenerator.getDefaultModelProfile`:
 * trả tiết diện KHÉP KÍN {x:r, y} chuẩn kỹ thuật (thành dày, foot ring, vành bo)
 * trong đúng không gian model của scene.
 * @returns {Array<{x:number,y:number}>}
 */
export function getDefaultModelProfile(modelType = 'bowl') {
  return buildLatheProfile(modelType);
}


/**
 * Chuẩn hoá profile về không gian target của dáng.
 * Thay thế heuristic `alreadyNormalized` cũ (dựa vào ySpanRatio ±15%) bằng cờ
 * tường minh `profileSpace`.
 *
 * @param {Array<{x?:number,y:number,r?:number}>} points
 * @param {string} modelType
 * @param {{profileSpace?: 'raw'|'normalized'|'absolute'}} options
 *   - 'absolute': dùng nguyên toạ độ (profile đã nằm trong không gian scene).
 *   - 'normalized': giữ nguyên Y, chỉ scale bán kính về target.
 *   - 'raw' (mặc định): scale cả X và Y (map Y span → target ySpan).
 * @returns {Array<{x:number,y:number}>}
 */
export function normalizeProfile(points, modelType = 'bowl', options = {}) {
  const target = PROFILE_TARGETS[modelType] || PROFILE_TARGETS.vase;
  const profileSpace = options.profileSpace || 'raw';

  const src = (Array.isArray(points) ? points : [])
    .map((p) => ({
      y: Number.isFinite(p?.y) ? p.y : 0,
      x: Number.isFinite(p?.x) ? p.x : (Number.isFinite(p?.r) ? p.r : 0),
    }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

  if (!src.length) return [];

  let minY = Infinity;
  let maxY = -Infinity;
  let maxX = 0;
  for (const p of src) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.x > maxX) maxX = p.x;
  }
  const currentYSpan = Math.max(1e-6, maxY - minY);
  const currentMaxX = Math.max(1e-6, maxX);

  // 'absolute' = đã ở toạ độ scene (vd. dựng từ silhouette ảnh thật). Phải
  // giữ NGUYÊN cả X và Y, nếu không tỷ lệ cao/rộng đọc từ ảnh bị bóp méo.
  if (profileSpace === 'absolute') {
    return src.map((p) => ({ x: p.x, y: p.y }));
  }

  const rScale = target.maxRadius / currentMaxX;

  if (profileSpace === 'normalized') {
    return src.map((p) => ({ x: p.x * rScale, y: p.y }));
  }

  const yScale = target.ySpan / currentYSpan;
  return src.map((p) => ({
    x: p.x * rScale,
    y: target.minY + (p.y - minY) * yScale,
  }));
}


// Quai cầm cần THREE nên nằm ở `ceramicHandle.js`; re-export để API gốc không đổi.
// `ceramicProfile.js` vẫn test được bằng node thuần cho mọi hàm dựng profile ở trên.
export { buildMugHandleGeometry, radiusAtHeight as handleRadiusAtHeight } from './ceramicHandle.js';
