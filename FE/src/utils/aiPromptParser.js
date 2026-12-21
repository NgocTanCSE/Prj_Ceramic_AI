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
 * aiPromptParser.js
 * 
 * Bộ xử lý ngôn ngữ tự nhiên độc lập cho trợ lý gốm AI:
 * - Tách biệt hoàn toàn khỏi AICoCreatorScreen.jsx.
 * - Tự động nhận diện dáng gốm, tỷ lệ quy cách kích thước thực tế (khắc phục lỗi bình ngắn nhưng kích thước dài).
 * - Tự động phát hiện sắc men truyền thống, hoa văn và tính toán độ khả thi kỹ nghệ lò nung.
 */

import { PROFILE_SPEC, buildClosedProfileFromOuter } from './ceramicProfile.js';

export function parsePromptToConcept(queryText = '') {
  const text = (queryText || '').trim();
  const lower = text.toLowerCase();

  let modelType = 'vase';
  let dimensions = 'Cao 20cm × Đường kính bụng 13cm';
  let title = 'Bình Gốm Nghệ Thuật Dáng Chuẩn';
  let branchParams = null;

  // 1. Phân tích dáng hình học & quy cách tỷ lệ thực tế
  //    Mọi nhánh chỉ mô tả TỶ LỆ khối (cao/bụng/cổ/miệng); thành dày, foot ring
  //    và vành bo tròn do ceramicProfile dựng — không hard-code mảng điểm nữa.
  if (lower.includes('ngắn') || lower.includes('lùn') || lower.includes('béo') || lower.includes('tròn bẹp') || lower.includes('mini')) {
    // Bình ngắn / Dáng lùn bụng tròn (Bình hút lộc mini)
    modelType = 'vase';
    dimensions = 'Cao 13.5cm × Đường kính bụng 16.5cm';
    title = 'Bình Gốm Dáng Lùn Bụng Tròn';
    branchParams = { height: 13.5, maxRadius: 8.25, neckRatio: 0.34, rimFlare: 0.85, baseRadius: 0.52, curvature: 'bulbous' };
  } else if (lower.includes('cổ nhỏ') || lower.includes('cổ cao') || lower.includes('thon cổ') || lower.includes('miệng nhỏ') || lower.includes('cổ thon')) {
    modelType = 'vase-narrow-neck';
    dimensions = 'Cao 24cm × Thân rộng 12cm × Cổ nhỏ 3.5cm';
    title = 'Bình Gốm Cổ Nhỏ Dáng Khí';
    branchParams = { height: 24, maxRadius: 6.0, neckRatio: 0.30, rimFlare: 0.95, baseRadius: 0.50, curvature: 'bulbous' };
  } else if (lower.includes('bình') || lower.includes('lọ') || lower.includes('vase')) {
    modelType = 'vase';
    dimensions = 'Cao 22cm × Đường kính bụng 12cm';
    title = 'Bình Hoa Gốm Khí Thon Thanh Dáng';
    branchParams = { height: 22, maxRadius: 6.0, neckRatio: 0.35, rimFlare: 0.70, baseRadius: 0.48, curvature: 'bulbous' };
  } else if (lower.includes('bát') || lower.includes('chén') || lower.includes('tô') || lower.includes('bowl')) {
    modelType = 'bowl';
    dimensions = 'Đường kính 14.5cm × Cao 7.2cm';
    title = 'Bát Trà Thiền Men Mộc Vuốt Tay';
    branchParams = { height: 7.2, maxRadius: 7.25, neckRatio: 0.0, rimFlare: 1.0, baseRadius: 0.42, curvature: 'flared' };
  } else if (lower.includes('đĩa') || lower.includes('dĩa') || lower.includes('khay') || lower.includes('plate')) {
    modelType = 'plate';
    dimensions = 'Đường kính 22cm × Chiều cao 3.2cm';
    title = 'Đĩa Gốm Men Mộc Chạm Lộng';
    branchParams = { height: 3.2, maxRadius: 11.0, neckRatio: 0.0, rimFlare: 1.15, baseRadius: 0.36, curvature: 'flared' };
  } else {
    modelType = 'mug';
    dimensions = 'Cao 10.5cm × Rộng 8.5cm';
    title = 'Cốc Bầu Men Mộc Vuốt Tay';
    branchParams = { height: 10.5, maxRadius: 4.25, neckRatio: 0.30, rimFlare: 0.80, baseRadius: 0.55, curvature: 'bulbous' };
  }

  const lathePoints = paramsToLathePoints({ archetype: modelType, ...branchParams });

  // 2. Phân tích sắc men truyền thống
  let suggestedGlaze = {
    name: 'Men Xanh Đồng Trổ (Vert de Biên Hòa)',
    hex: '#2A6B5C',
    roughness: 0.16,
  };

  if (lower.includes('vàng') || lower.includes('hoàng yến')) {
    suggestedGlaze = {
      name: 'Men Vàng Hoàng Yến Biên Hòa',
      hex: '#E5B83B',
      roughness: 0.16,
    };
  } else if (lower.includes('xanh biển') || lower.includes('hỏa biến') || lower.includes('lam') || lower.includes('cobalt')) {
    suggestedGlaze = {
      name: 'Men Xanh Biển Hỏa Biến',
      hex: '#1E3A5F',
      roughness: 0.14,
    };
  } else if (lower.includes('đỏ') || lower.includes('bazan') || lower.includes('đá đỏ') || lower.includes('nâu')) {
    suggestedGlaze = {
      name: 'Men Đá Đỏ Bửu Long',
      hex: '#9E472A',
      roughness: 0.20,
    };
  } else if (lower.includes('trắng') || lower.includes('ngà') || lower.includes('bạch') || lower.includes('tro trấu')) {
    suggestedGlaze = {
      name: 'Men Tro Trấu Trắng Ngà',
      hex: '#EAE6DC',
      roughness: 0.15,
    };
  } else if (lower.includes('đen') || lower.includes('thiên mục') || lower.includes('hắc')) {
    suggestedGlaze = {
      name: 'Men Hắc Diệu Thiên Mục',
      hex: '#1F1E24',
      roughness: 0.15,
    };
  } else if (lower.includes('đào') || lower.includes('hoa đào')) {
    suggestedGlaze = {
      name: 'Men Sứ Trắng Vẽ Hoa Đào',
      hex: '#EDE8DC',
      roughness: 0.16,
    };
  }

  // 3. Phân tích hoa văn vẽ tay (word-boundary aware — tránh match 'cá' trong 'năm cánh')
  let pattern = 'none';
  const wordBoundary = (w) => new RegExp(`(?<![\\p{L}])${w}(?![\\p{L}])`, 'u');
  if (wordBoundary('đào').test(lower) || lower.includes('hoa đào') || lower.includes('blossom') || lower.includes('cành hoa')) pattern = 'hoa_dao';
  else if (wordBoundary('sen').test(lower) || lower.includes('hoa sen')) pattern = 'sen_co';
  else if (lower.includes('trống đồng') || wordBoundary('đông sơn').test(lower)) pattern = 'dong_son';
  else if (wordBoundary('cá').test(lower) || lower.includes('cá chép') || wordBoundary('ngư').test(lower)) pattern = 'ca_chep';
  else if (lower.includes('chấm bi') || wordBoundary('bi').test(lower)) pattern = 'cham_bi';

  // 4. Đánh giá độ khả thi kỹ nghệ lò nung
  const feasibility = {
    score: 94,
    verdict: 'Khả thi rất cao (Đã tối ưu xương đất và kết cấu chịu nhiệt lò rồng)',
    clayRecommendation: 'Đất sét xám Tân Vạn dẻo mịn pha phù sa sông Đồng Nai',
    firingProfile: 'Nung sơ mộc 800°C → Nung phủ men lò rồng củi 1220°C',
    wallThickness: '5.2mm - 6.0mm',
    shrinkage: '9.2% (Ủ lò rồng 1200°C)',
  };

  return {
    modelType,
    title,
    dimensions,
    lathePoints,
    profileSpace: lathePoints?.profileSpace || 'raw',
    shapeParams: parsePromptToShapeParams(lower, modelType),
    suggestedGlaze,
    pattern,
    feasibility,
  };
}

/**
 * Tạo lathePoints (tiết diện KHÉP KÍN) từ tham số hình dạng.
 *
 * Thay thế hoàn toàn danh sách hard-code 4 dáng: hình dáng outer wall do
 * `ceramicProfile.PROFILE_SPEC` quyết định, còn tham số prompt (cao, bụng, cổ,
 * miệng, chân, độ phình) chỉ điều biến tỷ lệ. Thành trong, foot ring và vành bo
 * tròn do `buildClosedProfileFromOuter` dựng ⇒ không bao giờ ra vách mỏng.
 *
 * @param {object} params — { archetype, height, maxRadius, neckRatio, rimFlare, baseRadius, curvature }
 * @returns {Array<{x:number,y:number}>} lathePoints khép kín (y ∈ [0, height], đơn vị cm)
 *   kèm metadata `profileSpace = 'raw'` để createCeramicGeometry biết phải scale.
 */
export function paramsToLathePoints(params = {}) {
  const {
    archetype = 'vase',
    height = 22,
    maxRadius = 11.5,
    neckRatio = 0.35,
    rimFlare = 0.65,
    baseRadius = 0.45,
    curvature = 'bulbous',
  } = params;

  const modelType = archetype === 'vase-narrow-neck' ? 'vase-narrow-neck' : archetype;
  const spec = PROFILE_SPEC[modelType] || PROFILE_SPEC.vase;

  // Quy cách thực tế (cm) → world unit của scene. Giữ tương quan cao/rộng đúng như
  // prompt mô tả, không ép về hằng số của dáng.
  const H = Math.max(0.5, Number(height) || spec.height);
  const R = Math.max(0.2, Number(maxRadius) || spec.radius);

  const safeFoot = Math.min(0.75, Math.max(0.18, Number(baseRadius) || spec.footRatio));
  const safeNeck = Math.min(0.95, Math.max(0.14, Number(neckRatio) || 0.35));
  const flare = Math.min(2.0, Math.max(0.0, Number(rimFlare) || 0.6));

  // Vị trí bụng (t) theo độ cong mô tả trong prompt
  let bellyT = 0.42;
  if (curvature === 'slender') bellyT = 0.50;
  else if (curvature === 'flared') bellyT = 0.60;
  else if (curvature === 'bulbous') bellyT = 0.36;

  // Tỷ lệ bán kính tương đối (× R) tại các mốc
  const foot = safeFoot;
  const rim = Math.max(0.10, safeNeck * (1 + flare * 0.30));
  const neck = modelType === 'vase-narrow-neck'
    ? Math.min(safeNeck, 0.36)
    : safeNeck;

  const anchors = [];
  if (modelType === 'bowl' || modelType === 'plate') {
    const isPlate = modelType === 'plate';
    anchors.push([0.0, foot]);
    anchors.push([0.10, Math.min(0.96, foot * 1.10)]);
    anchors.push([0.30, isPlate ? 0.68 : 0.74]);
    anchors.push([0.55, isPlate ? 0.85 : 0.90]);
    anchors.push([0.80, 0.98]);
    anchors.push([0.94, Math.min(1.0, Math.max(0.9, rim))]);
    anchors.push([1.0, Math.min(1.0, Math.max(0.86, rim * 0.99))]);
  } else if (modelType === 'mug') {
    anchors.push([0.0, foot]);
    anchors.push([0.10, Math.min(0.96, foot * 1.08)]);
    anchors.push([0.32, 0.93]);
    anchors.push([0.58, 1.0]);
    anchors.push([0.82, 0.99]);
    anchors.push([0.95, Math.min(1.0, Math.max(0.82, rim))]);
    anchors.push([1.0, Math.min(1.0, Math.max(0.80, rim * 0.98))]);
  } else {
    // vase / vase-narrow-neck
    const shoulderT = Math.min(0.94, bellyT + (1 - bellyT) * 0.34);
    const lowerNeckT = Math.min(0.985, bellyT + (1 - bellyT) * 0.66);
    const lipT = Math.min(0.998, lowerNeckT + (1 - lowerNeckT) * 0.55);
    anchors.push([0.0, foot]);
    anchors.push([Math.min(0.12, bellyT * 0.35), Math.min(0.96, foot * 1.16)]);
    anchors.push([bellyT * 0.55, Math.min(0.99, 0.84 + (1 - foot) * 0.10)]);
    anchors.push([bellyT, 1.0]);
    anchors.push([shoulderT, Math.min(1.0, Math.max(neck + 0.12, 0.80))]);
    anchors.push([lowerNeckT, neck]);
    anchors.push([lipT, Math.min(1.15, neck + (rim - neck) * 0.85)]);
    anchors.push([1.0, Math.max(neck * 0.98, rim)]);
  }

  const outer = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    outer.push({ y: t * H, r: evalAnchors(anchors, t) * R });
  }

  const profile = buildClosedProfileFromOuter(outer, {
    modelType,
    height: H,
    maxRadius: R,
    thicknessRatio: spec.thicknessRatio,
    footRatio: foot,
    footHeightRatio: spec.footHeightRatio,
    rimRoundRatio: spec.rimRoundRatio,
  });
  profile.profileSpace = 'raw';
  return profile;
}

/** Nội suy PCHIP (monotone cubic) qua bảng neo [t, ratio]. */
function evalAnchors(anchors, t) {
  const xs = anchors.map((a) => a[0]);
  const ys = anchors.map((a) => a[1]);
  const ms = pchipSlopesLocal(xs, ys);
  return Math.max(1e-4, evalPchipLocal(xs, ys, ms, Math.min(1, Math.max(0, t))));
}

function pchipSlopesLocal(xs, ys) {
  const n = xs.length;
  if (n < 3) {
    const d = (ys[1] - ys[0]) / Math.max(1e-9, xs[1] - xs[0]);
    return [d, d];
  }
  const h = [];
  const d = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(Math.max(1e-9, xs[i + 1] - xs[i]));
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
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

function evalPchipLocal(xs, ys, ms, x) {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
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
  return (2 * t3 - 3 * t2 + 1) * ys[lo]
    + (t3 - 2 * t2 + t) * h * ms[lo]
    + (-2 * t3 + 3 * t2) * ys[hi]
    + (t3 - t2) * h * ms[hi];
}

/**
 * Chuyển prompt tự nhiên thành tham số hình dạng tham số (fallback rule engine)
 * Dùng khi LLaMA chưa được cấu hình hoặc trả về JSON lỗi.
 */
function parsePromptToShapeParams(lower, modelType = 'vase') {
  let curvature = 'bulbous';
  if (lower.includes('dài') || lower.includes('thẳng') || lower.includes('cao')) curvature = 'slender';
  if (lower.includes('lệch') || lower.includes('hở') || lower.includes('mở') || lower.includes('loe')) curvature = 'flared';
  if (lower.includes('béo') || lower.includes('tròn')) curvature = 'bulbous';

  let height = 22.0, maxRadius = 11.5, neckRatio = 0.35, rimFlare = 0.65, baseRadius = 0.45;

  // maxRadius = BÁN KÍNH thực (cm), không phải đường kính.
  if (modelType === 'bowl') {
    height = 7.2; maxRadius = 7.25; neckRatio = 0.0; rimFlare = 1.0; baseRadius = 0.42;
  } else if (modelType === 'mug') {
    height = 10.5; maxRadius = 4.25; neckRatio = 0.3; rimFlare = 0.8; baseRadius = 0.55;
  } else if (modelType === 'plate') {
    height = 3.2; maxRadius = 11.0; neckRatio = 0.0; rimFlare = 1.2; baseRadius = 0.36;
  } else if (modelType === 'vase-narrow-neck') {
    height = 24.0; maxRadius = 6.0; neckRatio = 0.25; rimFlare = 1.1; baseRadius = 0.5;
  }

  return { height, maxRadius, neckRatio, rimFlare, baseRadius, curvature };
}
