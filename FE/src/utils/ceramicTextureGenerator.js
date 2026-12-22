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

import * as THREE from 'three';
import { normalizeTextForPottery } from './textNormalizer.js';
import { normalizeProfile, buildSurfaceProfile, getSurfaceProfile } from './ceramicProfile.js';

/**
 * ceramicTextureGenerator.js
 *
 * Bộ công cụ vẽ texture men gốm và hoa văn 2D độc lập:
 * - Dùng chung cho cả CeramicCanvas3D và orthographicRenderer.
 * - Đảm bảo màu sắc hiển thị trên mô hình 3D và ảnh chụp 6 mặt trực giao đồng bộ 100%.
 */

// Image cache for decal motifs
export const imageCache = new Map();

// Canvas texture cache (Phase 3 perf): tránh render lại 16 canvas/thao tác resize
// khi các tùy chọn không thay đổi. Chỉ cache cho texture không phụ thuộc ảnh async.
const textureCanvasCache = new Map();
function cacheKey(opts) {
  return [
    opts.glazeColor, opts.glazeName, opts.pattern, opts.rimStyle,
    opts.modelType, opts.customText,
    JSON.stringify(opts.textTransform || {}),
    JSON.stringify(opts.patternTransform || {}),
    // Phase 3 FIX: latheProfile ảnh hưởng trực tiếp tới circScale (pattern/text scale + placement) nên
    // phải nằm trong cache key — thiếu trường này thì đổi profile thì texture bị cache thời gian thực sai lệch.
    JSON.stringify(opts.latheProfile || null),
    opts.width, opts.height,
  ].join('|');
}

/**
 * Default lathe radius profile (normalized y ∈ [-1,1] → r ∈ [0,1]) cho từng dáng
 * chuẩn. Dùng để tính circumference-thực tế tại vị trí pattern/text (Phase 3 fix lệch/vỡ).
 */
export function getDefaultLatheProfile(modelType = 'bowl') {
  // Delegates to the profile source of truth (same Y/R range as the legacy table,
  // but a smooth 80-point curve instead of 6–8 straight segments).
  return getSurfaceProfile(modelType, 'texture');
}

/** radius (0..1) của thân tại chiều cao pixel cy (0..height), dựa trên profile thực tế của mô hình 3D. */
export function radiusAtHeight(cy, height, modelType, latheProfile = null) {
  const pts = latheProfile && Array.isArray(latheProfile) && latheProfile.length
    ? outerSilhouette(latheProfile.map((p) => ({
      y: p.y !== undefined ? p.y : 0,
      x: p.x !== undefined ? p.x : (p.r !== undefined ? p.r : 0),
    })))
    : buildSurfaceProfile(modelType, { space: 'model' });
  if (!pts.length) return 1.0;

  // v = 1 - cy/height maps canvas rows onto the profile's own Y range; a
  // Y-bracketed lerp (not index-based) then reads the outer radius.
  const v = Math.max(0, Math.min(1, 1 - cy / height));
  const minY = pts[0].y;
  const maxY = pts[pts.length - 1].y;
  const yTarget = minY + v * Math.max(1e-6, maxY - minY);

  let rAt = pts[0].r;
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i].y <= yTarget && pts[i + 1].y >= yTarget) {
      const span = Math.max(1e-9, pts[i + 1].y - pts[i].y);
      const frac = (yTarget - pts[i].y) / span;
      rAt = pts[i].r + frac * (pts[i + 1].r - pts[i].r);
      break;
    }
  }

  const maxR = Math.max(...pts.map((p) => p.r), 1e-4);
  return Math.max(0, rAt / maxR);
}


/**
 * Tự động chuyển đổi ảnh hoa văn/logo/chữ vẽ tay có nền trắng hoặc sáng thành PNG trong suốt
 * Giúp họa tiết ôm sát lớp men gốm 3D một cách chân thực mà không bị mảng viền trắng thô.
 */
export function makeImageTransparent(img) {
  if (!img || !img.width || !img.height) return img;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;

    const w = canvas.width;
    const h = canvas.height;
    const corners = [
      0,
      (w - 1) * 4,
      ((h - 1) * w) * 4,
      ((h - 1) * w + w - 1) * 4
    ];

    let whiteCornerCount = 0;
    for (const c of corners) {
      if (data[c] > 215 && data[c + 1] > 215 && data[c + 2] > 215) whiteCornerCount++;
    }

    // Nếu ảnh có nền trắng hoặc giấy sáng màu (>= 2 góc trắng)
    if (whiteCornerCount >= 2) {
      // FIX: Flood-fill từ 4 góc để chỉ làm trong suốt vùng nền liên thông,
      // tránh làm mất màu của họa tiết bên trong (ví dụ: cánh hoa sen màu vàng nhạt).
      const stack = [];
      const visited = new Uint8Array(w * h);
      const corners4 = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
      for (const [cx0, cy0] of corners4) {
        const idx = cy0 * w + cx0;
        if (!visited[idx]) { stack.push(idx); visited[idx] = 1; }
      }
      while (stack.length) {
        const idx = stack.pop();
        const i4 = idx * 4;
        const r = data[i4], g = data[i4 + 1], b = data[i4 + 2];
        // Chỉ flood-fill qua các pixel gần trắng (nền)
        if (r > 200 && g > 200 && b > 200) {
          data[i4 + 3] = 0;
          const x = idx % w, y = (idx / w) | 0;
          const neighbors = [
            x > 0 ? idx - 1 : -1,
            x < w - 1 ? idx + 1 : -1,
            y > 0 ? idx - w : -1,
            y < h - 1 ? idx + w : -1,
          ];
          for (const ni of neighbors) {
            if (ni >= 0 && !visited[ni]) { visited[ni] = 1; stack.push(ni); }
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    }
    return img;
  } catch (_) {
    return img;
  }
}

// Preload image helper ensuring image is decoded and ready before rendering
export function preloadImage(src, autoTransparent = true) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    if (imageCache.has(src)) {
      const cached = imageCache.get(src);
      if (cached && (cached.complete || cached.width > 0)) return resolve(cached);
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const processed = autoTransparent ? makeImageTransparent(img) : img;
      imageCache.set(src, processed);
      resolve(processed);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function getCachedImage(src, onImageLoaded) {
  if (!src) return null;
  if (imageCache.has(src)) {
    const cached = imageCache.get(src);
    if (cached && (cached.complete || cached.width > 0)) return cached;
    if (onImageLoaded) {
      if (cached instanceof HTMLImageElement) {
        cached.addEventListener('load', () => onImageLoaded(cached), { once: true });
      }
    }
    return cached;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  img.onload = () => {
    const processed = makeImageTransparent(img);
    imageCache.set(src, processed);
    if (onImageLoaded) onImageLoaded(processed);
  };
  imageCache.set(src, img);
  return img;
}

/**
 * Độ sáng THẬT của men khi đã render, để chọn màu mực tương phản.
 *
 * Vì sao không dùng độ sáng của mã HEX: HEX là màu *albedo*, còn mắt người (và
 * phép đo pixel trên canvas) thấy màu đã qua ánh sáng studio + clearcoat + tone
 * mapping. Đo thực tế 20 men cho thấy chênh lệch rất lớn và không tuyến tính:
 *
 *   Men Xanh Đồng Trổ   HEX luma 86  → render luma 171
 *   Men Hắc Diệu Thiên Mục  HEX 30  → render luma 133
 *   Men Bạch Định       HEX 247 → render luma 210
 *
 * Vì vậy `isDark = HEX luma < 130` đánh giá SAI gần như mọi men: nó coi Xanh
 * Đồng là men tối nên vẽ chữ TRẮNG, trong khi thân gốm render ra sáng (171) →
 * chữ trắng trên nền sáng, tương phản ~0, người dùng bấm "khắc chữ" mà không
 * thấy gì (đúng lỗi đang sửa).
 *
 * Quan trọng hơn: 20 men trong catalog render ra luma chỉ trong dải 133–210, nên
 * KHÔNG men nào đủ tối để mực trắng thắng. Mực đen (#121212, luma 18) đạt
 * tương phản 5.1:1 ngay trên men tối nhất và 12.4:1 trên men sáng nhất. Vì vậy
 * chọn mực theo "men tối" gần như luôn sai; ngưỡng dưới đây cố tình rất thấp
 * (chỉ men gần như đen mới dùng mực sáng), phần còn lại dùng mực đậm.
 */
export function estimateRenderedLuma(hexColor) {
  const hex = String(hexColor || '#2A6B5C').replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) || 42;
  const g = parseInt(hex.slice(2, 4), 16) || 107;
  const b = parseInt(hex.slice(4, 6), 16) || 92;
  const raw = 0.299 * r + 0.587 * g + 0.114 * b;
  return Math.max(0, Math.min(255, 130 + 0.33 * raw));
}

/**
 * Men coi là "tối" khi đã render → dùng mực sáng.
 *
 * Ngưỡng 122 là điểm mà mực đen và mực trắng cân bằng tương phản trên nền đã
 * render. Đo thực tế: không men nào trong GLAZE_LIST xuống dưới 133, nên thực
 * tế mọi men đều nhận mực đậm — đúng ý đồ "chữ khắc phải đọc được".
 */
export function isGlazeDark(hexColor) {
  return estimateRenderedLuma(hexColor) < 122;
}

export function createCeramicTextureCanvas({
  glazeColor = '#2A6B5C',
  glazeName = 'Men Xanh Đồng',
  pattern = 'none',
  patternImage = null,
  patternTransform = null,
  customText = '',
  textTransform = null,
  modelType = 'bowl',
  rimStyle = 'brown',
  width = 1024,
  height = 1024,
  onImageLoaded = null,
  latheProfile = null,
}) {
  // Phase 3 perf: cache canvas for deterministic (non-async-image) configurations
  const hasAsyncImage = !!patternImage;
  if (!hasAsyncImage) {
    const key = cacheKey({ glazeColor, glazeName, pattern, patternTransform, customText, textTransform, modelType, rimStyle, width, height, latheProfile });
    if (textureCanvasCache.has(key)) return textureCanvasCache.get(key);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const hex = (glazeColor || '#2A6B5C').replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) || 42;
  const g = parseInt(hex.slice(2, 4), 16) || 107;
  const b = parseInt(hex.slice(4, 6), 16) || 92;

  // 1. Nền men chuẩn xác 100% theo glazeColor
  ctx.fillStyle = glazeColor;
  ctx.fillRect(0, 0, width, height);

  const isYellow = (r > 175 && g > 130 && b < 100) || glazeName.includes('Vàng');
  const isRed = (r > 130 && g < 100 && b < 100) || glazeName.includes('Đỏ') || glazeName.includes('Bazan');
  const isBlue = glazeName.includes('Biển') || glazeName.includes('Lam') || glazeName.includes('Hỏa Biến') || glazeName.includes('Cobalt');
  // Xem `estimateRenderedLuma`: HEX thô KHÔNG phải độ sáng người dùng thấy sau
  // khi men được render, nên không dùng nó để chọn màu mực.
  const isDark = isGlazeDark(glazeColor);

  // 2. Hiệu ứng kết tinh hỏa biến tự nhiên — GIẢM NHẸ để tránh loang lổ
  if (isYellow) {
    for (let i = 0; i < 12; i++) { // Giảm từ 35 → 12
      const rx = Math.random() * width;
      const ry = 80 + Math.random() * (height - 160);
      const rad = 20 + Math.random() * 55;
      const rg = ctx.createRadialGradient(rx, ry, 0, rx, ry, rad);
      rg.addColorStop(0, 'rgba(255, 235, 140, 0.15)'); // Giảm opacity từ 0.40 → 0.15
      rg.addColorStop(0.6, 'rgba(240, 195, 80, 0.06)'); // Giảm từ 0.15 → 0.06
      rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.fill();
      if (rx < rad) {
        ctx.beginPath();
        ctx.arc(rx + width, ry, rad, 0, Math.PI * 2);
        ctx.fill();
      } else if (rx > width - rad) {
        ctx.beginPath();
        ctx.arc(rx - width, ry, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (isBlue) {
    for (let i = 0; i < 12; i++) { // Giảm từ 35 → 12
      const rx = Math.random() * width;
      const ry = 80 + Math.random() * (height - 160);
      const rad = 25 + Math.random() * 60;
      const rg = ctx.createRadialGradient(rx, ry, 0, rx, ry, rad);
      rg.addColorStop(0, 'rgba(165, 215, 255, 0.12)'); // Giảm từ 0.35 → 0.12
      rg.addColorStop(0.6, 'rgba(75, 145, 215, 0.05)'); // Giảm từ 0.15 → 0.05
      rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.fill();
      if (rx < rad) {
        ctx.beginPath();
        ctx.arc(rx + width, ry, rad, 0, Math.PI * 2);
        ctx.fill();
      } else if (rx > width - rad) {
        ctx.beginPath();
        ctx.arc(rx - width, ry, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 3. Đốm vi tinh thể men nung củi — GIẢM NHẸ để tránh loang lổ trên model 3D
  const speckleColor = isYellow
    ? 'rgba(255, 250, 205, 0.35)'
    : (isRed ? 'rgba(255, 220, 200, 0.30)' : (isBlue ? 'rgba(225, 245, 255, 0.35)' : 'rgba(255, 255, 255, 0.30)'));

  for (let i = 0; i < 120; i++) { // Giảm từ 400 → 120
    const sx = Math.random() * width;
    const sy = 60 + Math.random() * (height - 120);
    const srad = 0.6 + Math.random() * 1.8;
    ctx.fillStyle = speckleColor;
    ctx.beginPath();
    ctx.arc(sx, sy, srad, 0, Math.PI * 2);
    ctx.fill();
    if (sx < srad) {
      ctx.beginPath();
      ctx.arc(sx + width, sy, srad, 0, Math.PI * 2);
      ctx.fill();
    } else if (sx > width - srad) {
      ctx.beginPath();
      ctx.arc(sx - width, sy, srad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. Viền miệng gốm (Rim Banding - Men da lươn / nâu hổ phách / caramel oxit sắt)
  // Đặc trưng kinh điển của bát gốm Bát Tràng (như tiêu bản pottery-bowl-002) & gốm Biên Hòa:
  // Viền men ôm trọn đỉnh môi, tràn nhẹ 2-3mm vào lòng trong và mép ngoài thân.
  if (rimStyle !== 'none') {
    const isGold = rimStyle === 'gold';
    const rimDeepColor = isGold ? '#8C6415' : '#6E320D'; // Lõi oxit sắt nung đọng
    const rimMidColor  = isGold ? '#BF8824' : '#9E541E'; // Sắc men da lươn đậm
    const rimEdgeColor = isGold ? 'rgba(212, 160, 48, 0.70)' : 'rgba(191, 128, 40, 0.75)'; // Tông caramel #BF8028 thực tế từ pottery-bowl-002

    let rTopY, rBottomY, rCrestY;
    if (modelType === 'vase' || modelType === 'vase-narrow-neck') {
      rTopY = height * 0.22;
      rBottomY = height * 0.44;
      rCrestY = height * 0.33;
    } else if (modelType === 'mug') {
      rTopY = height * 0.28;
      rBottomY = height * 0.54;
      rCrestY = height * 0.41;
    } else {
      // bowl, plate và mặc định:
      // Bao phủ trọn vẹn từ thành trong (Y ~ 310) qua đỉnh môi (Y ~ 440 - 490) xuống mép ngoài (Y ~ 560)
      rTopY = height * 0.30;
      rBottomY = height * 0.58;
      rCrestY = height * 0.44;
    }

    // A. Lớp phủ men viền chuyển màu mượt mà ôm sát vành môi
    const rimGrad = ctx.createLinearGradient(0, rTopY, 0, rBottomY);
    rimGrad.addColorStop(0, 'rgba(164, 94, 38, 0)');
    rimGrad.addColorStop(0.12, rimEdgeColor);
    rimGrad.addColorStop(0.35, isGold ? '#E0AC3C' : '#C08129'); // Caramel sáng tự nhiên
    rimGrad.addColorStop(0.50, isGold ? '#B88220' : '#A45E26'); // Lõi men đậm
    rimGrad.addColorStop(0.68, isGold ? '#E0AC3C' : '#C08129');
    rimGrad.addColorStop(0.88, rimEdgeColor);
    rimGrad.addColorStop(1, 'rgba(164, 94, 38, 0)');

    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, rTopY, width, rBottomY - rTopY);

    // B. Sống viền chính ngay đỉnh môi (Crest line đọng men oxit sắt đậm đà)
    ctx.strokeStyle = rimDeepColor;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(0, rCrestY);
    ctx.lineTo(width, rCrestY);
    ctx.stroke();

    // C. Vành chỉ phụ ôm mép ngoài thân (chống hụt tọa độ khi lathePoints thay đổi)
    ctx.strokeStyle = rimMidColor;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(0, rCrestY + 36);
    ctx.lineTo(width, rCrestY + 36);
    ctx.stroke();

    // D. Vành chỉ phụ ôm mép trong lòng bát
    ctx.strokeStyle = rimMidColor;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(0, rCrestY - 32);
    ctx.lineTo(width, rCrestY - 32);
    ctx.stroke();

    // E. Vành chỉ bổ trợ mở rộng cho các phôi quét từ ảnh chụp thực tế
    if (modelType === 'bowl' || modelType === 'plate') {
      ctx.strokeStyle = isGold ? '#D4A030' : '#B8771C';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.51);
      ctx.lineTo(width, height * 0.51);
      ctx.stroke();
    }
  }

  // 4b. Vân gân vuốt tay mộc mạc (Throwing Ridges) như trên bát gốm thủ công
  if (modelType === 'bowl') {
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';
    ctx.lineWidth = 4;
    for (let ry = height * 0.60; ry <= height * 0.82; ry += 45) {
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(width, ry);
      ctx.stroke();
    }
  }

  // 5. Tọa độ trung tâm bụng ngoài (Belly Outer Surface) có thể tùy chỉnh tự do:
  // U = 0.5 là mặt chính diện đối diện camera (Chính diện 0° khi rotateY(PI))
  const defaultCy = modelType === 'bowl'
    ? height * 0.68  // Bụng bát ngoài: v ~ 0.32 -> canvas Y ~ 696
    : (modelType === 'mug'
      ? height * 0.60
      : (modelType === 'plate' ? height * 0.28 : height * 0.52)); // vase

  const pScale = patternTransform?.scale !== undefined ? Number(patternTransform.scale) : 1.0;
  const pTilt = patternTransform?.rotation !== undefined ? (Number(patternTransform.rotation) * Math.PI) / 180 : 0;
  const pRotAngle = patternTransform?.rotationAngle !== undefined ? Number(patternTransform.rotationAngle) : 0;
  // 5. Họa tiết hoa văn (Pattern / Decal Motif) - vẽ 3 bản sao tại cx, cx - width, cx + width
  // để cuộn 360 độ quanh trụ hoàn toàn liền mạch không bao giờ bị cắt ở mép giấy
  if (patternImage || (pattern && pattern !== 'none')) {
    const plPattern = computePatternPlacement({
      glazeColor, glazeName, pattern, patternTransform, customText: '', textTransform,
      modelType, width, height, latheProfile, patternImage,
    });
    for (const offset of [0, -width, width]) {
      drawPatternMotif(ctx, { ...plPattern, cx: plPattern.cx + offset }, onImageLoaded);
    }
  }

  // 6. Khắc chữ thủ công (Custom Text Inscription) - vẽ 3 bản sao bù seam mép canvas
  if (customText && customText.trim()) {
    const plText = computePatternPlacement({
      glazeColor, glazeName, pattern, patternTransform, customText: customText.trim(), textTransform,
      modelType, width, height, latheProfile, patternImage,
    });
    for (const offset of [0, -width, width]) {
      drawTextMotif(ctx, { ...plText, textCx: plText.textCx + offset });
    }
  }

  // Phase 3 perf: memoize deterministic canvas
  if (!hasAsyncImage) {
    const key = cacheKey({ glazeColor, glazeName, pattern, patternTransform, customText, textTransform, modelType, rimStyle, width, height, latheProfile });
    textureCanvasCache.set(key, canvas);
  }

  return canvas;
}

export function createCeramicTexture(options = {}) {
  const canvas = createCeramicTextureCanvas(options);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

// DECAL MODE (thay thế Cylindrical UV Wrapping): tách vẽ thành 2 phần
//   1) glaze base  = createCeramicTextureCanvas({ pattern:'none', customText:'' })  — thân men (đối xứng, không seam)
//   2) decals      = createDecalCanvases(...)  — họa tiết/logo/text trong suốt, dán lên bề mặt bằng DecalGeometry
// Hai phần dùng chung computePatternPlacement để cx/cy/scale/tilt khớp hệt với texture cũ.

/**
 * Tính toán TẤT CẢ tọa độ/mời đặt họa tiết & chữ trên canvas (cx, cy, scale, tilt,
 * circScale, textCx, textCy, ...) — cùng logic với createCeramicTextureCanvas để
 * decal 3D rơi đúng vào vị trí cũ. Chỉ thay đổi: trả về object `pl` thay vì dùng biến cục bộ.
 */
export function computePatternPlacement(opts) {
  const {
    glazeColor, glazeName, pattern, patternTransform, customText, textTransform,
    modelType, width, height, latheProfile, patternImage,
  } = opts;
  const hex = (glazeColor || '#2A6B5C').replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) || 42;
  const g = parseInt(hex.slice(2, 4), 16) || 107;
  const b = parseInt(hex.slice(4, 6), 16) || 92;
  // Cùng lý do như trong createCeramicTextureCanvas: quyết định màu decal phải
  // dựa trên độ sáng SAU render, không phải độ sáng của mã HEX thô.
  const isDark = isGlazeDark(glazeColor);
  const isYellow = (r > 175 && g > 130 && b < 100) || glazeName.includes('Vàng');
  const isBlue = glazeName.includes('Biển') || glazeName.includes('Lam') || glazeName.includes('Hỏa Biến') || glazeName.includes('Cobalt');

  const defaultCy = modelType === 'bowl'
    ? height * 0.68
    : (modelType === 'mug' ? height * 0.60 : (modelType === 'plate' ? height * 0.28 : height * 0.52));

  const pScale = patternTransform?.scale !== undefined ? Number(patternTransform.scale) : 1.0;
  const pTilt = patternTransform?.rotation !== undefined ? (Number(patternTransform.rotation) * Math.PI) / 180 : 0;
  const pRotAngle = patternTransform?.rotationAngle !== undefined ? Number(patternTransform.rotationAngle) : 0;
  const pShiftX = (pRotAngle / 360) * width;
  const cx = ((width * 0.5 + pShiftX) % width + width) % width;
  const cy = patternTransform?.yPercent !== undefined
    ? height * (Number(patternTransform.yPercent) / 100)
    : defaultCy;

  const patternCircRatio = radiusAtHeight(cy, height, modelType, latheProfile);
  // FIX: Aspect Ratio Locking - Khóa tỉ lệ chuẩn 1.0, tuyệt đối không kéo giãn chiều ngang làm méo ảnh
  const aspectCompensation = 1.0;
  const circScale = 1.0;

  const tRotAngle = textTransform?.rotationAngle !== undefined ? Number(textTransform.rotationAngle) : 0;
  const tTilt = textTransform?.rotation !== undefined ? (Number(textTransform.rotation) * Math.PI) / 180 : 0;
  const tShiftX = (tRotAngle / 360) * width;
  const tPlacement = textTransform?.placement || 'belly';
  const textCx = ((width * 0.5 + tShiftX) % width + width) % width;
  const defaultTextCy = tPlacement === 'bottom' ? height * 0.92 : (cy + 160);
  const textCy = textTransform?.yPercent !== undefined
    ? height * (Number(textTransform.yPercent) / 100)
    : defaultTextCy;
  const rNorm = radiusAtHeight(textCy, height, modelType, latheProfile);
  const textAspectCompensation = 1.0;
  const circumferenceRatio = Math.max(0.55, Math.min(1.0, rNorm));
  const maxLineWidth = Math.round(width * 0.46 * circumferenceRatio);
  const userFont = textTransform?.fontSize !== undefined ? Number(textTransform.fontSize) : 48;
  let norm = null;
  if (customText && customText.trim()) {
    norm = normalizeTextForPottery(`“${customText.trim()}”`, {
      maxWidth: maxLineWidth, maxLines: 6,
      baseFontSize: Math.min(64, Math.max(28, userFont)),
    });
  }
  const fontSize = norm && norm.lines.length > 0
    ? norm.fontSize
    : (textTransform?.fontSize !== undefined ? userFont : 44);
  const lineHeight = norm ? norm.lineHeight : fontSize * 1.2;

  return {
    customText, textTransform,
    glazeColor, glazeName, pattern, patternImage, modelType, width, height, latheProfile,
    isDark, isYellow, isBlue, r, g, b,
    defaultCy, pScale, pTilt, pRotAngle, pShiftX, cx, cy,
    patternCircRatio, circScale, aspectCompensation,
    tRotAngle, tTilt, tShiftX, tPlacement, textCx, defaultTextCy, textCy,
    rNorm, circumferenceRatio, maxLineWidth, userFont, norm, fontSize, lineHeight, textAspectCompensation,
  };
}

/** Vẽ họa tiết (ảnh decal hoặc vector) lên một ctx — tái sử dụng công thức cũ. */
export function drawPatternMotif(ctx, pl, onImageLoaded) {
  const { pattern, isDark, cx, cy, pTilt, pScale, width, patternImage } = pl;
  let imageDrawn = false;
  const resolvedImg = patternImage;
  if (resolvedImg) {
    try {
      const img = typeof resolvedImg === 'string' ? getCachedImage(resolvedImg, onImageLoaded) : resolvedImg;
      if (img && (img.complete || img.width > 0)) {
        // FIX: Bảo toàn trọn vẹn tỷ lệ gốc của ảnh người dùng, không kéo dãn ngang
        const maxDim = Math.min(width * 0.38, 380) * pScale;
        const imgW = img.naturalWidth || img.width || 1;
        const imgH = img.naturalHeight || img.height || 1;
        let dw, dh;
        if (imgW >= imgH) {
          dw = maxDim;
          dh = maxDim * (imgH / imgW);
        } else {
          dh = maxDim;
          dw = maxDim * (imgW / imgH);
        }
        ctx.save();
        ctx.translate(cx, cy);
        if (pTilt !== 0) ctx.rotate(pTilt);
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
        imageDrawn = true;
      } else if (img && onImageLoaded) {
        img.addEventListener('load', () => onImageLoaded(img), { once: true });
      }
    } catch (_) {}
  }
  if (!imageDrawn) {
    if (pattern === 'hoa_dao') {
      ctx.save();
      ctx.translate(cx, cy);
      if (pTilt !== 0) ctx.rotate(pTilt);
      ctx.scale(pScale * 1.3, pScale * 1.3);
      ctx.strokeStyle = '#543621';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-160, 35);
      ctx.quadraticCurveTo(-80, -25, 0, -10);
      ctx.quadraticCurveTo(80, 5, 150, -40);
      ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-40, -18);
      ctx.quadraticCurveTo(-20, -65, 15, -80);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(60, -8);
      ctx.quadraticCurveTo(90, -35, 130, -25);
      ctx.stroke();
      const drawLeaf = (lx, ly, angle, lsize = 28) => {
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(angle);
        ctx.fillStyle = '#6E7C41';
        ctx.beginPath();
        ctx.ellipse(0, 0, lsize, lsize * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#4B5526';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      };
      drawLeaf(-110, -15, -0.4);
      drawLeaf(-60, -45, 0.3);
      drawLeaf(25, -60, -0.2);
      drawLeaf(45, 15, 0.7);
      drawLeaf(120, -50, -0.5);
      const drawFlower = (fx, fy, fsize = 32) => {
        ctx.save();
        ctx.translate(fx, fy);
        for (let p = 0; p < 5; p++) {
          const ang = (p * Math.PI * 2) / 5;
          ctx.fillStyle = 'rgba(235, 155, 165, 0.92)';
          ctx.beginPath();
          const px = Math.cos(ang) * (fsize * 0.55);
          const py = Math.sin(ang) * (fsize * 0.55);
          ctx.arc(px, py, fsize * 0.48, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#7C2D32';
        ctx.beginPath();
        ctx.arc(0, 0, fsize * 0.18, 0, Math.PI * 2);
        ctx.fill();
        for (let s = 0; s < 5; s++) {
          const sang = (s * Math.PI * 2) / 5 + 0.3;
          ctx.fillStyle = '#4A1D20';
          ctx.beginPath();
          ctx.arc(Math.cos(sang) * (fsize * 0.28), Math.sin(sang) * (fsize * 0.28), 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      };
      drawFlower(105, -20, 36);
      drawFlower(-90, 30, 30);
      drawFlower(-15, 10, 24);
      ctx.fillStyle = 'rgba(235, 150, 160, 0.95)';
      ctx.beginPath();
      ctx.arc(-145, 18, 8, 0, Math.PI * 2);
      ctx.arc(140, -35, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (pattern === 'sen_co') {
      ctx.save();
      ctx.translate(cx, cy);
      if (pTilt !== 0) ctx.rotate(pTilt);
      ctx.scale(pScale * 1.35, pScale * 1.35);
      ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.95)' : 'rgba(25, 45, 75, 0.92)';
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(25, 45, 75, 0.18)';
      ctx.lineWidth = 4.5;
      const drawLotus = () => {
        ctx.beginPath();
        ctx.moveTo(0, -80);
        ctx.quadraticCurveTo(-35, 0, 0, 40);
        ctx.quadraticCurveTo(35, 0, 0, -80);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, 30);
        ctx.quadraticCurveTo(-70, -20, -60, -60);
        ctx.quadraticCurveTo(-30, -10, 0, 30);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, 30);
        ctx.quadraticCurveTo(70, -20, 60, -60);
        ctx.quadraticCurveTo(30, -10, 0, 30);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 55, 45, 0, Math.PI, false);
        ctx.stroke();
      };
      drawLotus();
      ctx.restore();
    } else if (pattern === 'dong_son') {
      ctx.save();
      ctx.translate(cx, cy);
      if (pTilt !== 0) ctx.rotate(pTilt);
      ctx.scale(pScale * 1.35, pScale * 1.35);
      ctx.strokeStyle = isDark ? 'rgba(255, 215, 0, 0.95)' : 'rgba(184, 93, 56, 0.92)';
      ctx.lineWidth = 4.5;
      for (let rCircle = 35; rCircle <= 130; rCircle += 25) {
        ctx.beginPath();
        ctx.arc(0, 0, rCircle, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 15, Math.sin(a) * 15);
        ctx.lineTo(Math.cos(a) * 130, Math.sin(a) * 130);
        ctx.stroke();
      }
      ctx.restore();
    } else if (pattern === 'ca_chep') {
      ctx.save();
      ctx.translate(cx, cy);
      if (pTilt !== 0) ctx.rotate(pTilt);
      ctx.scale(pScale * 1.35, pScale * 1.35);
      ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.92)' : 'rgba(30, 60, 100, 0.90)';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.ellipse(-50, -10, 40, 80, Math.PI / 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(50, 25, 40, 80, -Math.PI / 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (pattern === 'cham_bi') {
      ctx.save();
      ctx.translate(cx, cy);
      if (pTilt !== 0) ctx.rotate(pTilt);
      ctx.scale(pScale * 1.35, pScale * 1.35);
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.85)' : 'rgba(42, 107, 92, 0.80)';
      for (let ox = -200; ox <= 200; ox += 60) {
        for (let oy = -90; oy <= 90; oy += 45) {
          ctx.beginPath();
          ctx.arc(ox, oy, 10, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }
}

/** Vẽ chữ ký thủ công (custom text) lên một ctx — tái sử dụng công thức cũ. */
export function drawTextMotif(ctx, pl) {
  const { customText, textTransform, modelType, cx, height, width, latheProfile,
    isDark, textCx, textCy, rNorm, fontSize, norm, lineHeight, tTilt } = pl;
  if (!customText || !customText.trim()) return;
  const tPlacement = textTransform?.placement || 'belly';
  const userFont = textTransform?.fontSize !== undefined ? Number(textTransform.fontSize) : 48;

  ctx.save();
  ctx.translate(textCx, textCy);
  if (tTilt) ctx.rotate(tTilt);
  ctx.font = `italic 700 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
  ctx.fillStyle = isDark ? '#FFFFFF' : '#121212';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 6;
  const totalBlockH = (norm ? norm.lines.length : 0) * lineHeight;
  const startY = -totalBlockH / 2 + lineHeight / 2;
  if (norm && norm.lines.length > 0) {
    norm.lines.forEach((ln, i) => { ctx.fillText(ln, 0, startY + i * lineHeight); });
    if (norm.textWidth > 0) {
      ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.8)' : 'rgba(18, 18, 18, 0.6)';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-norm.textWidth / 2 - 20, startY - lineHeight * 0.6, norm.textWidth + 40, totalBlockH + lineHeight * 0.4);
    }
  }
  ctx.restore();
}

/**
 * Đo bounding-box thực tế của nét vẽ (pixels có alpha > ngưỡng) trên canvas.
 * Dùng để suy ra footprint chính xác cho DecalGeometry từ nội dung vẽ thật
 * thay vì ước lượng cố định — tránh méo tỉ lệ, mép đen thừa và cắt cụt.
 * @returns {{x,y,w,h}|null}
 */
export function measureInkBBox(canvas, alphaThreshold = 10) {
  try {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return null;
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, maxX = -1, minY = h, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > alphaThreshold) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null; // canvas rỗng
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  } catch (_) {
    return null;
  }
}

/**
 * Cắt canvas decal về đúng khung mực (kèm viền đệm) và trả về độ lệch tâm.
 *
 * VÌ SAO CẦN: `DecalGeometry` ánh xạ **toàn bộ** canvas lên hộp chiếu (uv =
 * 0.5 + vị trí/kích thước hộp). Canvas decal vốn vuông 512×512, còn hộp chiếu
 * được tính từ bbox mực — với chữ "An Nhien" bbox là ~380×100 (tỉ lệ 3.8:1).
 * Canvas vẫn vuông, nên khi phủ lên hộp dẹt, nội dung bị bóp dọc đúng bằng tỉ lệ
 * đó: chữ cao ~100px thành ~23px rồi gần như nhoè mất hút. Đo thực tế: decal chữ
 * có 5148 pixel mực nhưng chỉ đổi luma vùng thân 0.3 — người dùng bấm "khắc chữ"
 * không thấy gì.
 *
 * Cắt về khung mực làm tỉ lệ canvas = tỉ lệ hộp chiếu ⇒ không méo, và mực phủ
 * kín hộp nên nét hiện đúng độ đậm đã vẽ.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {number} pad viền đệm quanh khung mực (px)
 * @param {{x:number,y:number,w:number,h:number}} [fallbackBox] khung dùng khi
 *   canvas không có mực nào (ví dụ ảnh vừa tải chưa vẽ xong). Thiếu tham số này
 *   thì canvas rỗng sẽ trả về nguyên hình vuông — sai tỉ lệ.
 * @returns {{canvas: HTMLCanvasElement, dx: number, dy: number}}
 */
function cropToContent(canvas, pad = 12, fallbackBox = null) {
  const box = measureInkBBox(canvas, 8) || fallbackBox;
  if (!box) return { canvas, dx: 0, dy: 0 };
  const x0 = Math.max(0, box.x - pad);
  const y0 = Math.max(0, box.y - pad);
  const x1 = Math.min(canvas.width, box.x + box.w + pad);
  const y1 = Math.min(canvas.height, box.y + box.h + pad);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d').drawImage(canvas, -x0, -y0);
  return {
    canvas: out,
    dx: x0 + w / 2 - canvas.width / 2,
    dy: y0 + h / 2 - canvas.height / 2,
  };
}

/**
 * Tạo danh sách decal canvas (nền trong suốt) chứa duy nhất họa tiết + chữ.
 * Mỗi phần tử: { canvas, kind, cx, cy, scale, tilt, footprintW, footprintH }.
 * Dùng kèm DecalGeometry thay vì cylindrical UV wrapping.
 */
export function createDecalCanvases(opts) {
  const pl = computePatternPlacement(opts);
  const decals = [];
  // Vẽ decal trên canvas CÙNG hệ toạ độ với texture men (thường 1024×1024).
  //
  // Trước đây là 512, và mọi toạ độ vẽ (bán kính motif, fontSize, maxWidth của
  // chữ) đều là pixel tuyệt đối. Vẽ trên 512 rồi ánh xạ sang không gian texture
  // 1024 khiến mọi họa tiết phình 2× và bị cắt ở mép hộp chiếu. Dùng cùng hệ
  // toạ độ thì footprint = pixel canvas, không cần hệ số quy đổi nào.
  const decalSize = opts.width || 1024;
  const decalH = opts.height || decalSize;

  // (A) ảnh họa tiết người dùng tải lên
  if (pl.patternImage) {
    try {
      const img = typeof pl.patternImage === 'string' ? getCachedImage(pl.patternImage, opts.onImageLoaded) : pl.patternImage;
      if (img && (img.complete || img.width > 0)) {
        const canvas = document.createElement('canvas');
        canvas.width = decalSize; canvas.height = decalH;
        const ctx = canvas.getContext('2d');
        const imgW = img.naturalWidth || img.width || 1;
        const imgH = img.naturalHeight || img.height || 1;
        const maxDim = Math.min(decalSize * 0.82, 420) * pl.pScale;
        let dw, dh;
        if (imgW >= imgH) {
          dw = maxDim;
          dh = maxDim * (imgH / imgW);
        } else {
          dh = maxDim;
          dw = maxDim * (imgW / imgH);
        }
        // FIX: Vẽ họa tiết căn CHÍNH GIỮA canvas decal
        // DecalGeometry sẽ chiếu tâm decal (0.5, 0.5) đúng vào vị trí 3D pos trên bề mặt gốm
        // Khi kéo xoay quanh trụ 360°, họa tiết di chuyển mượt mà không bao giờ bị cắt ở mép giấy
        ctx.save();
        ctx.translate(decalSize / 2, decalH / 2);
        if (pl.pTilt !== 0) ctx.rotate(pl.pTilt);
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
        // Cắt về khung mực: DecalGeometry phủ TOÀN BỘ canvas lên hộp chiếu, nên
        // canvas vuông + hộp dẹt = méo. Xem `cropToContent`.
        // Ảnh có thể chưa decode xong ở lần vẽ đầu (alpha = 0 khắp canvas), nên
        // phải truyền khung dự kiến làm fallback — nếu không sẽ quay về canvas
        // vuông và ảnh bị bóp méo.
        const crop = cropToContent(canvas, 12, {
          x: Math.round(decalSize / 2 - dw / 2),
          y: Math.round(decalH / 2 - dh / 2),
          w: Math.round(dw),
          h: Math.round(dh),
        });
        decals.push({
          canvas: crop.canvas,
          kind: 'patternImage',
          cx: pl.cx + crop.dx,
          cy: pl.cy + crop.dy,
          scale: pl.pScale,
          tilt: pl.pTilt,
          footprintW: crop.canvas.width,
          footprintH: crop.canvas.height,
          rotationAngle: pl.pRotAngle,
        });
      } else if (img && opts.onImageLoaded) {
        img.addEventListener('load', () => opts.onImageLoaded(img), { once: true });
      }
    } catch (_) {}
  } else if (pl.pattern && pl.pattern !== 'none' && pl.pattern !== undefined) {
    // (B) họa tiết vector (fallback khi không có ảnh)
    const canvas = document.createElement('canvas');
    canvas.width = decalSize; canvas.height = decalH;
    const ctx = canvas.getContext('2d');
    drawPatternMotif(ctx, { ...pl, cx: decalSize / 2, cy: decalH / 2, width: decalSize, height: decalH }, opts.onImageLoaded);
    // FIX: Footprint phải đúng bằng khung mực SAU KHI CẮT, vì `DecalGeometry`
    // phủ TOÀN BỘ canvas lên hộp chiếu. Trước đây đo bbox nhưng vẫn giữ canvas
    // vuông, nên hộp dẹt + canvas vuông ⇒ họa tiết bị bóp dọc theo tỉ lệ bbox.
    // Motif lạ (không khớp nhánh vẽ nào) cho canvas rỗng → fallback khung vuông
    // 60% để decal vẫn có tỉ lệ hợp lý thay vì phủ kín cả thân.
    const side = Math.round(Math.min(decalSize, decalH) * 0.6);
    const crop = cropToContent(canvas, 12, {
      x: Math.round((decalSize - side) / 2),
      y: Math.round((decalH - side) / 2),
      w: side,
      h: side,
    });
    decals.push({
      canvas: crop.canvas,
      kind: 'patternVector',
      pattern: pl.pattern,
      cx: pl.cx + crop.dx,
      cy: pl.cy + crop.dy,
      scale: pl.pScale,
      tilt: pl.pTilt,
      footprintW: crop.canvas.width,
      footprintH: crop.canvas.height,
      rotationAngle: pl.pRotAngle,
    });
  }

  // (C) chữ ký thủ công
  if (pl.customText && pl.customText.trim()) {
    const canvas = document.createElement('canvas');
    canvas.width = decalSize; canvas.height = decalH;
    const ctx = canvas.getContext('2d');
    drawTextMotif(ctx, { ...pl, textCx: decalSize / 2, textCy: decalH / 2, width: decalSize, height: decalH });
    // Quan trọng: dùng kích thước canvas SAU KHI CẮT về khung mực, để tỉ lệ
    // canvas == tỉ lệ hộp chiếu. Trước đây canvas vuông 512 còn hộp là bbox chữ
    // (~3.8:1) nên chữ bị bóp dọc gần 4 lần: 5148 pixel mực mà chỉ đổi luma 0.3.
    // Fallback theo `norm` cho trường hợp font chưa tải xong (chữ vẽ ra rỗng).
    const lineCount = pl.norm && pl.norm.lines ? pl.norm.lines.length : 1;
    const tw = (pl.norm && pl.norm.textWidth ? pl.norm.textWidth : 200);
    const th = Math.max(1, lineCount * (pl.lineHeight || pl.fontSize || 44));
    const crop = cropToContent(canvas, 14, {
      x: Math.round(decalSize / 2 - tw / 2 - 20),
      y: Math.round(decalH / 2 - th / 2 - 10),
      w: Math.round(tw + 40),
      h: Math.round(th + 20),
    });
    decals.push({
      canvas: crop.canvas,
      kind: 'text',
      cx: pl.textCx + crop.dx,
      cy: pl.textCy + crop.dy,
      scale: 1,
      tilt: 0,
      footprintW: crop.canvas.width,
      footprintH: crop.canvas.height,
      rotationAngle: 0,
    });
  }
  return decals;
}

/**
 * Map một decal (trên canvas 2D, tọa độ cx,cy, footprint) sang vị trí/orientation/size trong
 * không gian local của LatheGeometry (ĐÃ áp dụng rotateY(PI) như createCeramicGeometry).
 *
 * Thuyết toán (self-consistent với cylindrical UV cũ):
 *   - v = 1 - cy/H                (0=base/chân, 1=miệng)  → lerp theo profile dọc Y
 *   - u = cx/W                    (0..1 quanh trục Y)       → góc quay φ = 2πu
 *   - rotateY(PI) áp dụng cho LatheGeometry → dịch chuyển thành (x,y,z)->(-x,y,-z)
 * => position_local = (-r·cosφ, yModel, -r·sinφ), normal_local = (-cosφ, 0, -sinφ)
 *
 * @param {'bowl'|'mug'|'plate'|'vase'|'vase-narrow-neck'} modelType
 * @param {Array<{x,y}>|{y,r}[]} customLathePoints - lathePoints thực (x=r, y=cao) hoặc profile mặc định {y,r}
 * @param {number} cx,cy - vị trí decal trên canvas (px)
 * @param {number} texW,texH - kích thước canvas texture
 * @param {number} footprintW,footprintH - kích thước motif trên canvas (px) → quy đổi ra world
 * @returns {{position:[x,y,z], normal:[x,y,z], up:[0,1,0], size:[w,h,d], y:number, r:number}}
 */
/**
 * Thành ngoài (bán kính lớn nhất tại mỗi cao độ) của một tiết diện khép kín.
 * Nội suy trên toàn profile sẽ bắt nhầm nhánh thành trong ⇒ decal lún vào lòng gốm.
 * @param {Array<{x:number,y:number}>} points
 * @returns {Array<{y:number,r:number}>} y tăng dần
 */
function outerSilhouette(points, samples = 96) {
  const ys = points.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(1e-6, maxY - minY);
  const out = [];

  for (let s = 0; s <= samples; s++) {
    const y = minY + span * (s / samples);
    let best = -Infinity;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dy = b.y - a.y;
      if (Math.abs(dy) < 1e-12) continue;
      if ((a.y - y) * (b.y - y) > 0) continue;
      best = Math.max(best, a.x + ((y - a.y) / dy) * (b.x - a.x));
    }
    if (best > -Infinity) out.push({ y, r: Math.max(0, best) });
  }
  return out;
}

export function computeDecalPlacement(modelType, customLathePoints, cx, cy, texW, texH, footprintW, footprintH) {
  const hasCustom = Array.isArray(customLathePoints) && customLathePoints.length >= 4;

  // Decal phải bám đúng bề mặt mà createCeramicGeometry thực sự render.
  // Chuẩn hoá theo CÙNG cờ profileSpace (không đoán bằng biên độ Y nữa),
  // rồi chỉ lấy nhánh thành ngoài.
  const outer = hasCustom
    ? outerSilhouette(
      normalizeProfile(
        customLathePoints.map((p) => ({
          x: p.x !== undefined ? p.x : (p.r !== undefined ? p.r : 0),
          y: p.y !== undefined ? p.y : 0,
        })),
        modelType,
        { profileSpace: customLathePoints.profileSpace || 'raw' }
      )
    )
    : buildSurfaceProfile(modelType, { space: 'model' }).map((p) => ({ y: p.y, r: p.r }));

  const v = Math.max(0, Math.min(1, 1 - cy / texH)); // 0=base, 1=mouth
  const minYPt = outer[0].y;
  const maxYPt = outer[outer.length - 1].y;
  const yRange = Math.max(0.001, maxYPt - minYPt);
  const yTarget = minYPt + v * yRange;

  let yModel = outer[0].y;
  let r = outer[0].r;
  for (let i = 0; i < outer.length - 1; i++) {
    if (outer[i].y <= yTarget && outer[i + 1].y >= yTarget) {
      const span = Math.max(1e-6, outer[i + 1].y - outer[i].y);
      const frac = (yTarget - outer[i].y) / span;
      yModel = outer[i].y + frac * (outer[i + 1].y - outer[i].y);
      r = outer[i].r + frac * (outer[i + 1].r - outer[i].r);
      break;
    }
  }

  const u = cx / texW;
  const phi = ((u % 1) + 1) % 1 * Math.PI * 2;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);

  // LatheGeometry đặt đỉnh tại (r·sin φ, y, r·cos φ) với u = φ/2π, rồi cả hình
  // được quay rotateY(PI): (x,y,z) → (-x, y, -z). Vì vậy điểm ứng với u là
  // (-r·sin φ, y, -r·cos φ).
  //
  // Trước đây công thức dùng (-r·cos φ, y, -r·sin φ), lệch pha 90°: ở u = 0.5
  // (tâm texture, mặt hướng camera) nó lại đặt decal sang sườn +X, nên họa tiết
  // hiện ở cạnh gốm thay vì chính diện.
  const position = [-r * sin, yModel, -r * cos];
  const normal = [-sin, 0, -cos];

  // Quy đổi kích thước decal (pixel canvas) sang world 3D.
  //
  // Chiều NGANG: texW pixel = trọn chu vi 2πr, nên 1px = 2πr/texW trên cung.
  // Với cung ≥ nửa đường tròn thì dây cung đã là đường kính (không rộng hơn).
  const fracW = footprintW / texW;
  const arcLen = fracW * 2 * Math.PI * r;
  const worldW = Math.max(
    0.08,
    arcLen >= Math.PI * r ? 2 * r : 2 * r * Math.sin(arcLen / (2 * r))
  );
  // Chiều DỌC: giữ đúng TỈ LỆ NÉT VẼ của canvas.
  //
  // Không suy từ `yRange/texH` như bản vá trước: texture men ánh xạ texH pixel
  // lên trọn profile (2.45 với vase) trong khi texW pixel ánh xạ lên chu vi
  // (~8.8) — hai thang lệch 3.5 lần. Nếu decal theo thang texture thì hoa sen
  // tròn bị bẹp ngang đúng 3.5 lần, không còn ra hình hoa sen.
  // `DecalGeometry` phủ nguyên canvas lên hộp (u = 0.5 + x/size.x), nên muốn
  // nét vẽ không méo thì size phải cùng tỉ lệ với canvas:
  //   worldH/worldW = footprintH/footprintW.
  const worldH = Math.max(0.02, worldW * (footprintH / Math.max(1, footprintW)));

  // Độ sâu projector box = 2 × sagitta (độ lún của cung so với mặt phẳng tiếp
  // tuyến) + biên. Đủ để decal bọc hết mặt cong, nhưng KHÔNG sâu bằng đường
  // kính thân nên không chạm tới thành đối diện.
  //
  // Box vẫn ăn vào thành gần (sagitta lớn hơn bề dày thành), nên `DecalGeometry`
  // vẫn sinh thêm một mảng trên MẶT TRONG lòng gốm. Phần đó bị `cullInwardFaces`
  // ở `CeramicCanvas3D` loại bỏ; nếu không, nhìn qua miệng sẽ thấy một mảng tối
  // như vết mực.
  const halfChord = Math.min(r, worldW / 2);
  const sagitta = r - Math.sqrt(Math.max(0, r * r - halfChord * halfChord));
  const depth = Math.min(2 * r, 2 * sagitta + 0.12);

  return { position, normal, up: [0, 1, 0], size: [worldW, worldH, depth], y: yModel, r };
}

/**
 * Đường cong bán kính (x=r, y=cao) chuẩn cho từng dáng gốm — SAO CHÉP nguyên văn
 * các mảng điểm hardcode trong createCeramicGeometry (orthographicRenderer.js).
 * Dùng để: (a) build LatheGeometry qua createCeramicGeometry(modelType, profile),
 * (b) tính decal placement — đảm bảo BODY và DECAL dùng cùng 1 profile → vị trí decal
 * rơi đúng trên bề mặt thành khởi tạo.
 */
export function getDefaultModelProfile(modelType = 'bowl') {
  // Cùng miền/đường cong với buildLatheProfile ⇒ body và decal dùng chung một
  // tiết diện, decal không còn lún vào lòng gốm hay lơ lửng ngoài thành.
  return buildSurfaceProfile(modelType, { space: 'model' }).map((p) => ({ x: p.r, y: p.y }));
}


