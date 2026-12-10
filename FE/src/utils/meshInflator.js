import * as THREE from 'three';
import { PROFILE_SPEC, buildClosedProfileFromOuter } from './ceramicProfile.js';

/**
 * meshInflator.js — "Đúc Khuôn Nước Từ Ảnh 2D" (Free-form Silhouette Mesh Inflation)
 * 
 * Tái tạo hình khối 3D gốm sứ trực tiếp từ hình bóng 2D của ảnh chụp/bản vẽ:
 * - Không phụ thuộc AI bên ngoài (chạy 100% Client-side bằng JavaScript).
 * - Bất kỳ hình dạng gốm tự do nào (bình méo, đĩa lá, ấm có quai, chậu uốn lượn) đều
 *   được "bơm phồng" thành khối 3D chân thực theo đúng đường viền thật.
 * - Giải thuật: 2D Silhouette Mask ➔ Exact Euclidean Distance Transform ➔ 3D Mesh Inflation.
 */

// 1. Phép biến đổi khoảng cách Euclid chính xác O(N) (Felzenszwalb & Huttenlocher)
function edt1d(f, n) {
  const d = new Float32Array(n);
  const v = new Int32Array(n);
  const z = new Float32Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
  return d;
}

function computeEuclideanDistanceTransform(mask, w, h) {
  const f = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    f[i] = mask[i] ? Infinity : 0;
  }

  // Pass 1: Columns
  const colIn = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) colIn[y] = f[y * w + x];
    const colOut = edt1d(colIn, h);
    for (let y = 0; y < h; y++) f[y * w + x] = colOut[y];
  }

  // Pass 2: Rows
  const rowIn = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) rowIn[x] = f[y * w + x];
    const rowOut = edt1d(rowIn, w);
    for (let x = 0; x < w; x++) f[y * w + x] = Math.sqrt(rowOut[x]);
  }

  return f;
}

/**
 * Cô lập vật thể CHÍNH trong mask: loang 4 hướng, giữ cụm liên thông lớn nhất,
 * đặt mọi pixel của cụm khác về 0.
 *
 * Ảnh mẫu chụp cả bộ 5 cốc / 6 bát khiến silhouette gộp toàn bộ thành một khối
 * bè — đây là lý do các ảnh khác nhau lại cho ra những hình gần giống nhau.
 * Tách lấy vật thể lớn nhất rồi mới lấy đường viền.
 */
export function isolateLargestComponent(mask, w, h, { minShare = 0.02 } = {}) {
  if (!mask || !w || !h) return mask;

  const labels = new Int32Array(w * h);
  let nextLabel = 0;
  const stack = [];
  const components = [];

  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || labels[start]) continue;
    nextLabel += 1;
    let count = 0;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    stack.length = 0;
    stack.push(start);
    labels[start] = nextLabel;

    while (stack.length) {
      const index = stack.pop();
      const x = index % w;
      const y = (index - x) / w;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0) { const n = index - 1; if (mask[n] && !labels[n]) { labels[n] = nextLabel; stack.push(n); } }
      if (x + 1 < w) { const n = index + 1; if (mask[n] && !labels[n]) { labels[n] = nextLabel; stack.push(n); } }
      if (y > 0) { const n = index - w; if (mask[n] && !labels[n]) { labels[n] = nextLabel; stack.push(n); } }
      if (y + 1 < h) { const n = index + w; if (mask[n] && !labels[n]) { labels[n] = nextLabel; stack.push(n); } }
    }

    components.push({ label: nextLabel, count, minX, maxX, minY, maxY });
  }

  if (components.length <= 1) return mask;

  let best = components[0];
  for (const component of components) {
    if (component.count > best.count) best = component;
  }

  // Cụm lớn nhất quá nhỏ so với tổng ⇒ ảnh có thể là một vật bị chia mảnh do
  // ánh sáng; khi đó giữ nguyên mask thay vì vứt mất phần lớn vật thể.
  let total = 0;
  for (const component of components) total += component.count;
  if (best.count / total < 0.34 && components.length > 4) return mask;
  if (best.count < total * minShare) return mask;

  const isolated = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (labels[i] === best.label) isolated[i] = 1;
  }
  return isolated;
}

/**
 * Bounding box của mask (dùng sau khi cô lập vật thể).
 */
export function maskBoundingBox(mask, w, h) {
  let minX = w, maxX = 0, minY = h, maxY = 0;
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY, count };
}

/**
 * Đo "khe hở thông xuống đáy": dấu hiệu DUY NHẤT tách được ảnh chụp cả BỘ nhiều
 * vật khỏi ảnh chụp MỘT thân gốm.
 *
 * Vì sao không dùng các phép dễ nghĩ:
 *   - đếm cực trị biên trên/dưới: quai cốc cũng tạo cực trị ⇒ gán sai 4 ảnh một
 *     vật (mug-002/005/006, vase-001). Đã đo và loại.
 *   - đếm số "run" sáng trên mỗi hàng: quai, lỗ quai, phản quang đều tạo run
 *     (mug-006 tới 7 run/hàng) — không phân biệt được gì.
 *   - độ đặc (solidity) theo bao lồi: bát lòng sâu cũng 0.79–0.85, trùng nhóm.
 *
 * Phép đo dưới đây chỉ dựa vào một sự thật hình học: hai vật đặt CẠNH nhau thì
 * khe giữa chúng là **khoảng trống chạy xuống tận đáy ảnh**; một cái bát lòng
 * sâu hay vệt phản quang chỉ là lỗ KÍN bên trong thân.
 *
 *   Với mỗi hàng: lấy các đoạn mask liên tục có bề rộng ≥ 0.22·bw (một "nửa"
 *   đủ lớn — mấu quai bao giờ cũng hẹp hơn nhiều). Nếu có ≥ 2 đoạn như vậy và
 *   khe giữa chúng TRỐNG LIÊN TỤC từ hàng đó XUỐNG TẬN ĐÁY khối (≥ 85% số
 *   hàng) ⇒ hàng đó là "khe hở thông đáy".
 *
 *   Điều kiện "xuống tận đáy" mới là điểm mấu chốt: vệt phản quang trong lòng
 *   bát cũng là một lỗ, nhưng nó KÍN — bên dưới vẫn có thành bát, nên không
 *   thông đáy. Đo trên 24 ảnh: bowl-005 (bát có vệt phản quang trắng lớn) = 0.00.
 *
 * Đo trên 24 ảnh thư viện ở 3 độ phân giải (192/256/320), lấy max để chắc chắn:
 *   16 ảnh MỘT vật (kể cả 6 cốc có quai, bát lòng sâu bowl-002/004/005): 0.00
 *   plate-001 0.09 · bowl-003 0.10 · bowl-006 0.10 · vase-005 0.16 · bowl-001 0.21
 * Cả một vùng tham số (minRun 0.18–0.28, closeFrac 0.70–0.95) đều giữ được
 * khoảng trống này ⇒ ngưỡng 0.04 không phải ăn may.
 */
const MULTI_VESSEL_MIN_RUN_FRAC = 0.22;
const MULTI_VESSEL_CLOSE_FRAC = 0.85;
const MULTI_VESSEL_THRESHOLD = 0.04;

function measureOpenGapShare(mask, w, h, bbox) {
  const { minX, maxX, minY, maxY } = bbox;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (!(bw > 8) || !(bh > 8)) return 0;
  const minRun = Math.max(4, Math.round(bw * MULTI_VESSEL_MIN_RUN_FRAC));
  let openRows = 0;
  for (let y = minY; y <= maxY; y++) {
    // Các đoạn mask liên tục trên hàng này.
    const runs = [];
    let start = -1;
    for (let x = minX; x <= maxX + 1; x++) {
      const on = x <= maxX && !!mask[y * w + x];
      if (on && start < 0) start = x;
      if (!on && start >= 0) { runs.push({ a: start, z: x - 1, len: x - start }); start = -1; }
    }
    const big = runs.filter((r) => r.len >= minRun);
    if (big.length < 2) continue;
    // Khe giữa hai đoạn lớn phải TRỐNG LIÊN TỤC xuống tận đáy khối ⇒ thông ra đáy.
    let open = false;
    for (let k = 1; k < big.length && !open; k++) {
      const gapA = big[k - 1].z + 2;
      const gapZ = big[k].a - 2;
      if (gapZ < gapA) continue;
      let empty = 0;
      let total = 0;
      for (let yy = y; yy <= maxY; yy++) {
        total += 1;
        let any = false;
        for (let xx = gapA; xx <= gapZ; xx++) {
          if (mask[yy * w + xx]) { any = true; break; }
        }
        if (!any) empty += 1;
      }
      if (total > 0 && empty / total >= MULTI_VESSEL_CLOSE_FRAC) open = true;
    }
    if (open) openRows += 1;
  }
  return openRows / bh;
}

/**
 * Ảnh này có phải HỢP của nhiều vật đặt cạnh nhau (một bộ sản phẩm) không?
 *
 * plate-001 (3 đĩa lá) và vase-005 (6 cốc đứng cạnh nhau) từng LỌT qua bộ lọc
 * cũ vì ellipseIoU thấp (hợp nhiều lá) và widestAt không thấp — rồi bị dựng
 * thành "bát" / "đĩa" từ đường viền của cả bộ (IoU 0.699 / 0.788).
 */
function detectMultiVessel(mask, w, h, bbox) {
  const openShare = measureOpenGapShare(mask, w, h, bbox);
  return {
    multi: openShare >= MULTI_VESSEL_THRESHOLD,
    openShare,
  };
}

/**
 * Đánh giá mask có dùng được để suy hình khối tròn xoay hay không.
 *
 * Ảnh gốm thật có 4 kiểu chụp, và chỉ kiểu đầu tiên là suy được chiều cao:
 *   - `side`      nhìn ngang, MỘT vật    → dùng được silhouette.
 *   - `top-down`  nhìn từ trên xuống     → ảnh chỉ có MẶT BẰNG, không có thông
 *                                         tin chiều cao. Dựng tròn xoay từ mask
 *                                         này sẽ biến chiếc đĩa thành khối cầu.
 *   - `pile`      nhiều vật xếp chồng    → đường viền là hợp của nhiều vật,
 *                                         không phải biên của một thân gốm.
 *   - `group`     nhiều vật đặt CẠNH nhau (một bộ sản phẩm) → cũng là hợp
 *                                         nhiều vật; nhận ra bằng khe hở thông
 *                                         xuống đáy giữa hai nửa đủ lớn.
 *
 * Ba phép đo dưới đây tách sạch trên 24 ảnh mẫu của dự án:
 *   - `ellipseIoU` ≥ 0.90 ⇒ ảnh top-down (5 ảnh đĩa, 0 ảnh nhìn ngang).
 *   - đỉnh rộng nằm sát đáy (`widestAt` < 0.40) và miệng hẹp (`topRatio` < 0.40)
 *     ⇒ đống nhiều vật (3/3 ảnh đống, 0 dương tính giả).
 *   - khe hở thông đáy ≥ 4% chiều cao ⇒ bộ nhiều vật (plate-001, vase-005;
 *     0 dương tính giả trên 16 ảnh một vật).
 *
 * @returns {{usable:boolean, reason:'ok'|'top-down'|'pile'|'group'|'degenerate',
 *            metrics:{aspect:number, ellipseIoU:number, widestAt:number, topRatio:number,
 *                     openGapShare:number}}}
 */
export function analyzeSilhouetteGeometry(mask, w, h, bbox) {
  const empty = {
    usable: false,
    reason: 'degenerate',
    metrics: { aspect: 0, ellipseIoU: 0, widestAt: 0, topRatio: 0 },
  };
  if (!mask || !w || !h) return empty;

  const box = bbox && Number.isFinite(bbox.minX) ? bbox : maskBoundingBox(mask, w, h);
  const { minX, maxX, minY, maxY } = box;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (!(bw > 2) || !(bh > 2) || !(box.count > 20)) return empty;

  // 1) Độ khớp ellipse: ảnh chụp thẳng từ trên xuống cho silhouette gần ellipse.
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(1, bw / 2);
  const ry = Math.max(1, bh / 2);
  let inter = 0;
  let union = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const inside = mask[y * w + x] ? 1 : 0;
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      const ellipse = nx * nx + ny * ny <= 1 ? 1 : 0;
      if (inside && ellipse) inter += 1;
      if (inside || ellipse) union += 1;
    }
  }
  const ellipseIoU = union > 0 ? inter / union : 0;

  // 2) Hình dạng thành ngoài: bán kính lớn nhất tại mỗi cao độ.
  const SAMPLES = 40;
  const radii = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const y = Math.round(maxY - (i / SAMPLES) * (maxY - minY));
    let left = -1;
    let right = -1;
    for (let x = 0; x < w; x++) if (mask[y * w + x]) { left = x; break; }
    for (let x = w - 1; x >= 0; x--) if (mask[y * w + x]) { right = x; break; }
    radii.push(left < 0 ? 0 : Math.max(cx - left, right - cx));
  }
  const maxR = Math.max(...radii, 1e-6);
  const norm = radii.map((r) => r / maxR);

  let widestIndex = 0;
  for (let i = 0; i < norm.length; i++) if (norm[i] > norm[widestIndex]) widestIndex = i;
  const widestAt = widestIndex / SAMPLES;

  const tailStart = Math.floor(SAMPLES * 0.9);
  const tail = norm.slice(tailStart);
  const topRatio = tail.reduce((sum, value) => sum + value, 0) / Math.max(1, tail.length);

  const aspect = bh / bw;
  const metrics = { aspect, ellipseIoU, widestAt, topRatio, openGapShare: 0 };

  if (ellipseIoU >= 0.9) return { usable: false, reason: 'top-down', metrics };
  if (widestAt < 0.4 && topRatio < 0.4) return { usable: false, reason: 'pile', metrics };

  // Bộ nhiều vật đặt cạnh nhau: khe giữa hai vật thông xuống đáy ảnh.
  const multi = detectMultiVessel(mask, w, h, box);
  metrics.openGapShare = multi.openShare;
  if (multi.multi) return { usable: false, reason: 'group', metrics };

  return { usable: true, reason: 'ok', metrics };
}

/**
 * Trích xuất Mask đối tượng từ ảnh (Image/Canvas/ImageData)
 */
export function extractSilhouetteMaskFromCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Nhận diện màu nền từ 4 góc ảnh
  const corners = [
    0,
    (w - 1) * 4,
    ((h - 1) * w) * 4,
    ((h - 1) * w + w - 1) * 4
  ];

  let bgR = 255, bgG = 255, bgB = 255, bgCount = 0;
  for (const c of corners) {
    if (data[c + 3] > 20) {
      bgR += data[c];
      bgG += data[c + 1];
      bgB += data[c + 2];
      bgCount++;
    }
  }
  if (bgCount > 0) {
    bgR = Math.round(bgR / (bgCount + 1));
    bgG = Math.round(bgG / (bgCount + 1));
    bgB = Math.round(bgB / (bgCount + 1));
  }

  const mask = new Uint8Array(w * h);
  let minX = w, maxX = 0, minY = h, maxY = 0;
  let objectPixels = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const diff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      // Pixel thuộc đối tượng nếu không trong suốt và khác màu nền
      if (a > 30 && diff > 35) {
        mask[y * w + x] = 1;
        objectPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  return {
    mask,
    w,
    h,
    bbox: { minX, maxX, minY, maxY, count: objectPixels },
    isEmpty: objectPixels < 50
  };
}

/**
 * "Bơm Phồng Khuôn Đúc" — Tạo Mesh 3D BufferGeometry từ mặt nạ đường viền tự do
 * @param {HTMLCanvasElement|HTMLImageElement} imageSource 
 * @param {object} options 
 * @returns {THREE.BufferGeometry}
 */
export function inflateImageToCeramicGeometry(imageSource, options = {}) {
  const targetResolution = options.resolution || 96; // Lưới 96x96 mượt mà 60fps
  const depthScale = options.depthScale || 0.85;

  // Tạo canvas chuẩn hóa kích thước lưới
  const offscreen = document.createElement('canvas');
  offscreen.width = targetResolution;
  offscreen.height = targetResolution;
  const offCtx = offscreen.getContext('2d');
  offCtx.drawImage(imageSource, 0, 0, targetResolution, targetResolution);

  const { mask, w, h, bbox, isEmpty } = extractSilhouetteMaskFromCanvas(offscreen);
  if (isEmpty) {
    return null;
  }

  const distField = computeEuclideanDistanceTransform(mask, w, h);
  let maxD = 0;
  for (let i = 0; i < w * h; i++) {
    if (distField[i] > maxD) maxD = distField[i];
  }
  if (maxD <= 0) return null;

  const { minX, maxX, minY, maxY } = bbox;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const centerX = (minX + maxX) / 2;

  // Lập bản đồ đỉnh (Vertex mapping)
  const vertMap = new Int32Array(w * h).fill(-1);
  const positions = [];
  const uvs = [];
  const indices = [];

  let vertCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!mask[idx]) continue;

      const d = distField[idx];
      // Tọa độ chuẩn hóa trong không gian 3D Studio: Chiều cao = 2.0 (từ Y=-1.0 đến Y=+1.0)
      const nx = Number((((x - centerX) / spanY) * 2.0).toFixed(4));
      const ny = Number((((maxY - y) / spanY) * 2.0 - 1.0).toFixed(4));

      // Bơm phồng tự nhiên theo hình cầu/bán nguyệt dựa trên khoảng cách tới mép
      const normD = Math.min(1.0, d / maxD);
      // Phương trình vòm phồng elip mượt mà
      const nz = Number((Math.sqrt(Math.max(0, 1 - (1 - normD) ** 2)) * (maxD / spanY) * 2.0 * depthScale).toFixed(4));

      vertMap[idx] = vertCount;

      // 1. Đỉnh mặt trước (+Z)
      positions.push(nx, ny, nz);
      uvs.push((x - minX) / spanX, (maxY - y) / spanY);

      // 2. Đỉnh mặt sau (-Z)
      positions.push(nx, ny, -nz);
      uvs.push(1 - (x - minX) / spanX, (maxY - y) / spanY);

      vertCount += 2;
    }
  }

  // Nối tam giác (Triangulation) cho cả 2 mặt trước và sau
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i00 = vertMap[y * w + x];
      const i10 = vertMap[y * w + (x + 1)];
      const i01 = vertMap[(y + 1) * w + x];
      const i11 = vertMap[(y + 1) * w + (x + 1)];

      // 4 ô đều thuộc vật thể
      if (i00 !== -1 && i10 !== -1 && i01 !== -1 && i11 !== -1) {
        // Mặt trước (CCW)
        indices.push(i00, i10, i11);
        indices.push(i00, i11, i01);
        // Mặt sau (CW)
        indices.push(i00 + 1, i11 + 1, i10 + 1);
        indices.push(i00 + 1, i01 + 1, i11 + 1);
      } else {
        // Tam giác biên
        if (i00 !== -1 && i10 !== -1 && i01 !== -1) {
          indices.push(i00, i10, i01);
          indices.push(i00 + 1, i01 + 1, i10 + 1);
        } else if (i10 !== -1 && i11 !== -1 && i01 !== -1) {
          indices.push(i10, i11, i01);
          indices.push(i10 + 1, i01 + 1, i11 + 1);
        } else if (i00 !== -1 && i11 !== -1 && i01 !== -1) {
          indices.push(i00, i11, i01);
          indices.push(i00 + 1, i01 + 1, i11 + 1);
        } else if (i00 !== -1 && i10 !== -1 && i11 !== -1) {
          indices.push(i00, i10, i11);
          indices.push(i00 + 1, i11 + 1, i10 + 1);
        }
      }
    }
  }

  // Hàn mép kín (Seam stitching) nối liền mặt trước và mặt sau dọc theo đường biên
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const v = vertMap[idx];
      if (v === -1) continue;

      // Mép phải
      if (x < w - 1 && vertMap[idx + 1] === -1) {
        if (y < h - 1 && vertMap[(y + 1) * w + x] !== -1) {
          const vNext = vertMap[(y + 1) * w + x];
          indices.push(v, v + 1, vNext + 1);
          indices.push(v, vNext + 1, vNext);
        }
      }
      // Mép dưới
      if (y < h - 1 && vertMap[(y + 1) * w + x] === -1) {
        if (x < w - 1 && vertMap[idx + 1] !== -1) {
          const vNext = vertMap[idx + 1];
          indices.push(v, vNext, vNext + 1);
          indices.push(v, vNext + 1, v + 1);
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  return geometry;
}

export const inflateSilhouetteToMesh = inflateImageToCeramicGeometry;

// ---------------------------------------------------------------------------
// Đo silhouette thật: trục quay, bán kính từng hàng, lỗ tay cầm.
// ---------------------------------------------------------------------------

const SILHOUETTE_MAX_RADIUS = 1.30;
/** Bán kính hàng phải đạt ngưỡng này (so với max) mới còn là "thân", không phải bóng/đỉnh. */
const BODY_ROW_KEEP_RATIO = 0.35;
/** Lỗ khép kín nhỏ hơn ngưỡng này (px ở cạnh dài 192) là khuyết mask, không phải tay cầm. */
const HANDLE_HOLE_MIN_PX = 300;

/** Trung vị (lấy phần tử trên khi chẵn — giống cách test đo). */
function medianOf(values) {
  if (!values || !values.length) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

/**
 * Lọc trung vị cửa sổ `2*radius+1`. Giữ nguyên biên (cửa sổ ngắn hơn).
 * Đây là bước khử RĂNG CƯA: một hàng nhiễu (phản quang, bóng đổ) không thể
 * sống sót qua trung vị 5, trong khi moving-average chỉ làm nó nhỏ đi.
 */
function medianFilter(values, radius = 2) {
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const win = [];
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < values.length) win.push(values[j]);
    }
    out[i] = medianOf(win);
  }
  return out;
}

/**
 * Tâm hàng: dải liên tục LỚN NHẤT sau khi gộp các khe ≤ `gapPx`.
 *
 * Vì sao phải gộp khe: phản quang trên men chẻ mask thành nhiều mảnh, nên "dải
 * liên tục lớn nhất" thô có thể chỉ là một mảnh. Vì sao không dùng biên ngoài
 * cùng của hàng: quai cốc kéo biên ra ngoài, làm tâm hàng lệch 11–22 px so với
 * trục quay thật (đo trên 5 ảnh cốc: 77.5 / 117.0 / 80.5 / 82.0 / 76.5).
 * Tâm của dải thân thì bám trục thật trong sai số ≤1 px.
 */
function rowCoreSpan(mask, w, y, gapPx = 0) {
  const groups = [];
  let start = -1;
  for (let x = 0; x < w; x++) {
    const on = mask[y * w + x];
    if (on && start < 0) start = x;
    if ((!on || x === w - 1) && start >= 0) {
      const end = on ? x : x - 1;
      const last = groups[groups.length - 1];
      if (last && start - last[1] - 1 <= gapPx) last[1] = Math.max(last[1], end);
      else groups.push([start, end]);
      start = -1;
    }
  }
  if (!groups.length) return null;
  let best = groups[0];
  for (const g of groups) if (g[1] - g[0] > best[1] - best[0]) best = g;
  return best;
}

/** Biên ngoài cùng của hàng — dùng cho BÁN KÍNH (thân luôn là bên hẹp hơn). */
function rowExtent(mask, w, y) {
  let L = -1;
  let R = -1;
  for (let x = 0; x < w; x++) if (mask[y * w + x]) { L = x; break; }
  for (let x = w - 1; x >= 0; x--) if (mask[y * w + x]) { R = x; break; }
  return L < 0 ? null : [L, R];
}

/**
 * Mặt cắt thân đọc trực tiếp từ mask.
 *
 * Trục đối xứng = TRUNG VỊ tâm của DẢI THÂN (không phải tâm bbox, không phải
 * tâm biên ngoài cùng): quai cốc làm cả hai cái sau lệch 11–22 px, kéo bán
 * kính thân sai 24–40%. Trung vị của dải thân bám trục thật trong ≤1 px trên
 * cả 5 ảnh cốc mẫu.
 *
 * @returns {null|{axis:number, rows:Array, radii:(number|null)[], rowStart:number,
 *   rowEnd:number, spanRows:number, maxR:number, rimRatio:number, footR:number,
 *   trimmed:number[]}}
 */
function measureSilhouetteProfile(mask, w, h, bbox, options = {}) {
  const { minY, maxY } = bbox || {};
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) return null;

  const rows = [];
  // Duyệt từ ĐÁY ảnh lên MIỆNG (y giảm dần) để chỉ số 0 của mảng = chân,
  // chỉ số cuối = miệng — đúng thứ tự t của profile (t=0 ở đáy).
  for (let y = maxY; y >= minY; y--) {
    const extent = rowExtent(mask, w, y);
    if (!extent) { rows.push(null); continue; }
    const core = rowCoreSpan(mask, w, y);
    rows.push({
      y,
      L: extent[0],
      R: extent[1],
      coreMid: (core[0] + core[1]) / 2,
      width: extent[1] - extent[0] + 1,
      coreWidth: core[1] - core[0] + 1,
    });
  }

  const solid = rows.filter(Boolean);
  if (!solid.length) return null;
  const maxCoreWidth = Math.max(...solid.map((r) => r.coreWidth));
  const wideRows = solid.filter((r) => r.coreWidth >= maxCoreWidth * BODY_ROW_KEEP_RATIO);
  const axis = medianOf((wideRows.length ? wideRows : solid).map((r) => r.coreMid));

  // Bán kính hàng = bề rộng THÂN, đo trên biên ngoài của hàng.
  //
  // Ba cách đã đo trên 16 ảnh thư viện (dao động thân / IoU, σ=6):
  //   min(trái,phải) từng hàng : nhiễu biên ±1px đổi bên mỗi hàng → vòng gờ ngang
  //   chọn 1 bên cố định       : hết gờ, nhưng nếu bên đó có bóng đổ thì thân bị
  //                              HỤT một đoạn → "eo" giả (thấy rõ trên bình trắng)
  //   trung bình 2 bên         : nhiễu độc lập hai bên triệt được, nhưng hàng có
  //                              quai bị kéo rộng
  //
  // Lai: hàng lệch hai bên > ASYM thì một bên là quai/bóng (lấy bên hẹp); hàng
  // cân thì lấy trung bình (triệt nhiễu, không bị hụt thân).
  const ASYM_RATIO = 0.12;
  const handleBand = (() => {
    if (options.modelType !== 'mug') return null;
    const hole = detectHandleHole(mask, w, h, { referenceLongEdge: Math.max(w, h) });
    if (!hole.box) return null;
    return { minY: hole.box.minY - 2, maxY: hole.box.maxY + 2 };
  })();
  const radii = rows.map((r) => {
    if (!r) return null;
    const left = Math.max(0, axis - r.L);
    const right = Math.max(0, r.R - axis);
    const inHandle = handleBand && r.y >= handleBand.minY && r.y <= handleBand.maxY;
    const wide = Math.max(left, right);
    const narrow = Math.min(left, right);
    const asymmetric = wide > 1e-6 && (wide - narrow) / wide > ASYM_RATIO;
    if (inHandle || asymmetric) return narrow;
    return (left + right) / 2;
  });

  // Điền hàng trống (mask thủng) bằng nội suy giữa hai hàng có dữ liệu
  const filled = radii.slice();
  const firstValid = filled.findIndex((v) => v !== null);
  if (firstValid < 0) return null;
  for (let i = 0; i < filled.length; i++) {
    if (filled[i] !== null) continue;
    const prev = filled.slice(0, i).reverse().find((v) => v !== null);
    const next = filled.slice(i + 1).find((v) => v !== null);
    filled[i] = prev !== undefined && next !== undefined
      ? (prev + next) / 2
      : (prev !== undefined ? prev : next);
  }

  // Trung vị 5 → moving average 2 lượt (giữ hai đầu)
  let smoothed = medianFilter(filled.map((v) => Math.max(0, v)), 2);
  const smoothPasses = 2;
  for (let pass = 0; pass < smoothPasses; pass++) {
    const next = smoothed.slice();
    for (let i = 1; i < smoothed.length - 1; i++) {
      next[i] = (smoothed[i - 1] + 2 * smoothed[i] + smoothed[i + 1]) / 4;
    }
    smoothed = next;
  }

  const maxR = Math.max(...smoothed);
  if (!(maxR > 1)) return null;

  // Cắt hai đầu chỉ còn bóng đổ / núm nắp: giữ tối thiểu 4 hàng để không ăn mất
  // chân đế thật sự hẹp. Cao độ cuối cùng tính từ khoảng ĐÃ CẮT.
  const keepFloor = maxR * BODY_ROW_KEEP_RATIO;
  let a = 0;
  let z = smoothed.length - 1;
  while (a < z - 3 && smoothed[a] < keepFloor) a += 1;
  while (z > a + 3 && smoothed[z] < keepFloor) z -= 1;

  const trimmed = smoothed.slice(a, z + 1);
  const trimMaxR = Math.max(...trimmed);

  // Vành chân tiếp đất = trung vị 6% hàng thấp nhất của khoảng đã cắt (≥2 hàng),
  // không phải outer[0] (ở đây có thể chỉ là một vệt bóng).
  const footCount = Math.max(2, Math.round(trimmed.length * 0.06));
  const footR = medianOf(trimmed.slice(0, footCount));

  // Vành miệng = trung vị vài hàng trên cùng (khử nhiễu 1 hàng)
  const rimCount = Math.max(2, Math.round(trimmed.length * 0.04));
  const rimR = medianOf(trimmed.slice(trimmed.length - rimCount));

  // Vành "không bị méo do phối cảnh": max bán kính trong dải 70–92% chiều cao.
  // Miệng bát chụp ngang tầm mắt bị ép thành elip nên hàng trên cùng luôn hẹp.
  const bandStart = Math.round(trimmed.length * 0.70);
  const bandEnd = Math.round(trimmed.length * 0.92);
  let upperBandR = trimmed[trimmed.length - 1];
  for (let i = bandStart; i <= bandEnd && i < trimmed.length; i++) {
    if (trimmed[i] > upperBandR) upperBandR = trimmed[i];
  }

  return {
    axis,
    rows,
    radii,
    rowStart: maxY - a,   // hàng thấp nhất còn giữ (đáy)
    rowEnd: maxY - z,     // hàng cao nhất còn giữ (miệng)
    spanRows: z - a + 1,
    maxR: trimMaxR,
    rimRatio: rimR / Math.max(1e-6, trimMaxR),
    upperBandRatio: upperBandR / Math.max(1e-6, trimMaxR),
    footR,
    trimmed,
  };
}

/**
 * Phát hiện tay cầm THẬT: lỗ nền khép kín (không chạm biên ảnh) nằm giữa thân
 * và quai. Tỉ lệ khung bao không phân biệt được bình cổ cao với cốc có quai;
 * lỗ thủng thì phân biệt rất sạch (cốc 412–1559 px, bình 71–114 px ở 192 px).
 *
 * @param {Uint8Array} mask mask 1 = vật thể (đã cô lập vật thể chính)
 * @param {number} w
 * @param {number} h
 * @param {object} options { minPixels?, referenceLongEdge? }
 * @returns {{hasHandle:boolean, holePixels:number, box:{minX,maxX,minY,maxY}|null}}
 */
export function detectHandleHole(mask, w, h, options = {}) {
  const empty = { hasHandle: false, holePixels: 0, box: null };
  if (!mask || !w || !h) return empty;

  const reference = Math.max(1, Number(options.referenceLongEdge) || 192);
  const longEdge = Math.max(w, h);
  const scale = (longEdge / reference) ** 2;
  const minPixels = Math.max(20, (Number(options.minPixels) || HANDLE_HOLE_MIN_PX) * scale);

  // Loang nền từ biên: pixel nền chạm được từ biên KHÔNG phải lỗ kín.
  const bg = new Uint8Array(w * h);
  const stack = [];
  const push = (p) => { if (!mask[p] && !bg[p]) { bg[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }

  // Các cụm nền còn lại = lỗ khép kín. Đo lỗ lớn nhất.
  const seen = new Uint8Array(w * h);
  let bestCount = 0;
  let bestBox = null;
  for (let start = 0; start < w * h; start++) {
    if (mask[start] || bg[start] || seen[start]) continue;
    let count = 0;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    seen[start] = 1;
    const q = [start];
    while (q.length) {
      const j = q.pop();
      count += 1;
      const x = j % w;
      const y = (j - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const visit = (n) => { if (!mask[n] && !bg[n] && !seen[n]) { seen[n] = 1; q.push(n); } };
      if (x > 0) visit(j - 1);
      if (x < w - 1) visit(j + 1);
      if (y > 0) visit(j - w);
      if (y < h - 1) visit(j + w);
    }
    if (count > bestCount) {
      bestCount = count;
      bestBox = { minX, maxX, minY, maxY };
    }
  }

  return { hasHandle: bestCount >= minPixels, holePixels: bestCount, box: bestBox };
}

/**
 * Phân loại dáng gốm TỪ HÌNH DẠNG mặt cắt, không từ tỉ lệ khung bao.
 *
 *  - Có lỗ tay cầm kín ⇒ `mug`. Không có ⇒ KHÔNG BAO GIỜ là `mug` (bình cổ cao
 *    trước đây bị gắn quai cốc chỉ vì khung bao cao ~1.0–1.1).
 *  - h/D < 0.42 ⇒ `plate`.
 *  - vành rộng (rim ≥ 0.88) và h/D < 1.05 ⇒ `bowl`.
 *  - còn lại (cổ thon, bụng rộng) ⇒ `vase`.
 *
 * @returns {{type:'mug'|'vase'|'bowl'|'plate', hasHandle:boolean, holePixels:number,
 *   holeBox:object|null, metrics:{heightRatio:number,rimRatio:number,spanRows:number,maxRadius:number}}}
 */
export function classifyLatheShape(mask, w, h, bbox, options = {}) {
  const fallback = {
    type: 'vase',
    hasHandle: false,
    holePixels: 0,
    holeBox: null,
    metrics: { heightRatio: 0, rimRatio: 0, spanRows: 0, maxRadius: 0 },
  };
  if (!mask || !w || !h) return fallback;

  const isolated = options.isolate === false ? mask : isolateLargestComponent(mask, w, h);
  const box = isolated === mask
    ? bbox
    : maskBoundingBox(isolated, w, h);
  const profile = measureSilhouetteProfile(isolated, w, h, box, {
    modelType: (options && options.modelType) || 'vase',
  });
  if (!profile) return fallback;

  const hole = detectHandleHole(isolated, w, h, options);
  // h/D của THÂN: dùng khoảng cao đã cắt và bán kính lớn nhất (không dùng bbox
  // vì quai làm rộng khung bao).
  const heightRatio = profile.spanRows / Math.max(1e-6, profile.maxR * 2);
  // Vành miệng của THÂN: bán kính lớn nhất trong dải 70–92% chiều cao.
  //
  // Ảnh chụp ngang tầm mắt làm miệng bát thành ELIP dẹt: hàng trên cùng luôn hẹp
  // (đo được 0.40–0.54 max trên 3 ảnh bát) nên nếu dùng nó thì bát bị xếp thành
  // bình. Lấy max trong dải 70–92% thì bát ra 0.97–1.00, bình cổ thắt ra 0.72–0.95.
  const rimRatio = profile.upperBandRatio;

  // Ngưỡng h/D tách bát khỏi bình bè — đo trên 16 ảnh dùng được:
  //   đĩa 0.44 / 0.44  |  bát 0.51 / 0.68 / 0.72  |  bình bè 0.91 / 0.98
  //   bình cổ 1.32–2.21.
  // Ngưỡng đĩa là 0.47 (giữa 0.44 và 0.51) chứ không phải 0.42: cao độ ở đây
  // tính từ khoảng ĐÃ CẮT, nên đĩa chụp góc chéo (plate-001, vase-005) đo được
  // 0.44 thay vì 0.22 nếu lấy nguyên bbox có bóng đổ.
  // Đây là trục DUY NHẤT tách được bát với bình bè: cả hai đều có bụng tròn và
  // miệng rộng nên rim không phân biệt. Sai nhãn ở đây chỉ đổi bề dày thành
  // (0.048R vs 0.080R) chứ không đổi silhouette.
  const PLATE_MAX_HEIGHT_RATIO = 0.47;
  const BOWL_MAX_HEIGHT_RATIO = 0.75;
  const BOWL_MIN_RIM_RATIO = 0.88;

  let type;
  if (hole.hasHandle) type = 'mug';
  else if (heightRatio < PLATE_MAX_HEIGHT_RATIO) type = 'plate';
  else if (rimRatio >= BOWL_MIN_RIM_RATIO && heightRatio < BOWL_MAX_HEIGHT_RATIO) type = 'bowl';
  else type = 'vase';

  return {
    type,
    hasHandle: hole.hasHandle,
    holePixels: hole.holePixels,
    holeBox: hole.box,
    metrics: {
      heightRatio,
      rimRatio,
      spanRows: profile.spanRows,
      maxRadius: profile.maxR,
    },
  };
}

/**
 * Trích xuất đường cong tiết diện đối xứng từ ảnh (Symmetric Half-Profile).
 *
 * Pipeline (đo trên 24 ảnh mẫu thật):
 *  1. Mỗi hàng lấy dải liên tục rộng nhất (thân, bỏ quai/bóng rời).
 *  2. Trục = TRUNG VỊ tâm các hàng đủ rộng ⇒ quai không kéo lệch trục.
 *  3. Bán kính hàng = Math.min(trái, phải) ⇒ quai/bóng không bơm phồng thân.
 *  4. Trung vị cửa sổ 5 rồi moving-average 2 lượt ⇒ hết răng cưa.
 *  5. Cắt hàng đầu/cuối chỉ còn bóng đổ/núm, tính cao độ từ khoảng đã cắt.
 *  6. Vành chân = trung vị 6% hàng thấp nhất ⇒ không còn "mũi nhọn" dưới đáy.
 *  7. Khép kín bằng `buildClosedProfileFromOuter` với `footRadius` đo được.
 *
 * @param {Uint8Array} mask
 * @param {number} w
 * @param {number} h
 * @param {{minX:number,maxX:number,minY:number,maxY:number}} bbox
 * @param {object} options { modelType?, samples?, smoothPasses?, aspectRatio? }
 * @returns {Array<{x:number,y:number}>} lathePoints khép kín, y trong scene space
 */
export function extractSymmetricLatheProfileFromMask(mask, w, h, bbox, options = {}) {
  if (!mask || !w || !h) return [];

  // Ảnh chụp cả bộ sản phẩm sẽ gộp nhiều vật thành một silhouette bè. Cô lập
  // vật thể lớn nhất trước khi đo, rồi tính lại bbox trên mask đã cô lập.
  const isolated = options.isolate === false ? mask : isolateLargestComponent(mask, w, h);
  const workingBox = isolated === mask
    ? bbox
    : maskBoundingBox(isolated, w, h);

  const { minX, maxX, minY, maxY } = workingBox || {};
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return [];
  }

  const modelType = options.modelType || 'vase';
  const numSamples = Math.max(24, Math.floor(options.samples ?? 56));

  const profile = measureSilhouetteProfile(isolated, w, h, workingBox, { modelType });
  if (!profile) return [];

  const { trimmed, maxR, spanRows, footR } = profile;
  const sceneScale = SILHOUETTE_MAX_RADIUS / Math.max(1e-6, maxR);

  // Quai cầm ĐO TỪ ẢNH (chỉ cốc). Quai generic (vươn ~1.5R) ngắn hơn quai thật
  // đo được (1.6–2.1R) nên mug-006 (quai lớn) lệch nặng (IoU 0.49). Lỗ khép kín
  // (detectHandleHole) cho phía quai; quét mép ngoài cùng phía đó cho độ vươn.
  // Đo thử 5 cốc: span/tube suy từ lỗ làm IoU GIẢM (0.84→0.79) — chỉ dùng
  // phía + độ vươn.
  let handleMeta = null;
  if (modelType === 'mug') {
    const hole = detectHandleHole(isolated, w, h, { referenceLongEdge: Math.max(w, h) });
    if (hole.box) {
      const hb = hole.box;
      const axisPx = profile.axis;
      const outward = (hb.minX + hb.maxX) > 2 * axisPx ? 1 : -1;
      let maxReachPx = 0;
      for (let y = hb.minY; y <= hb.maxY; y += 1) {
        if (outward > 0) {
          for (let x = w - 1; x > axisPx; x -= 1) {
            if (isolated[y * w + x]) { maxReachPx = Math.max(maxReachPx, x - axisPx); break; }
          }
        } else {
          for (let x = 0; x < axisPx; x += 1) {
            if (isolated[y * w + x]) { maxReachPx = Math.max(maxReachPx, axisPx - x); break; }
          }
        }
      }
      const reachOverR = maxReachPx / Math.max(1e-6, maxR);
      handleMeta = {
        outward,
        reachRatio: Math.min(2.5, Math.max(1.1, reachOverR)),
      };
    }
  }

  // Resample khoảng đã cắt về numSamples+1 mốc (nội suy tuyến tính trên curve ĐÃ làm mượt).
  //
  // `trimmed` là bán kính đo theo PIXEL nên chỉ có bước 1px: với maxR ≈ 56 px, mỗi
  // bậc là 1.8% bán kính. Lathe chia 128 lát dọc nên mỗi bậc thành một VÒNG GÒ
  // nhìn thấy trên thân (đo: 13–27 bậc >1% bán kính giữa thân bình). Lọc trung vị
  // không xử lý được vì nó GIỮ cạnh bậc thang theo thiết kế.
  //
  // Làm mượt gaussian trên curve trước khi resample: khử lượng tử 1px và nhiễu
  // biên mask (bậc thang + dao động 1–2% do min(trái,phải)) nhưng vẫn giữ dáng.
  //
  // σ phải THÍCH NGHI theo khoảng cách tới hai đầu. σ đều lớn (9) xoá luôn những
  // đặc trưng thật chỉ cao ~8–10 hàng: vành chân loe của vase-006 (bán kính thật
  // 0.96·max) và miệng loe của nó (0.96·max) đều bị kéo về 0.75/0.83 ⇒ dáng ra
  // "ly thẳng" thay vì "ly có đế". Đo trên 13 ảnh dựng được, sai số ở 8% hàng
  // sát biên:
  //   σ=9 đều      : 7.7–11.3 %   (mất foot/miệng loe)
  //   σ=5 đều      : 3.0–7.6  %
  //   σ=9 thích nghi: 0.8–5.5 %   ← độ gợn giữ nguyên 0.1–0.5 ‰
  //   σ=6 thích nghi: 0.8–5.0 %
  // Nên dùng σ lớn ở giữa thân (nơi cần triệt bậc thang) và thu về 1 trong ~1.5σ
  // hàng sát biên (nơi đặc trưng thật nằm).
  const smoothSigma = Number.isFinite(options.smoothSigma)
    ? Math.max(0, options.smoothSigma)
    : 9;
  let curve = trimmed;
  if (smoothSigma > 0.05) {
    const n = trimmed.length;
    // Phản xạ tại biên, không kẹp: kẹp lặp giá trị đầu/cuối làm bẹt vành miệng
    // và vành chân (đúng hai chỗ curve đổi dốc mạnh nhất).
    const at = (i) => {
      if (i < 0) return trimmed[Math.min(n - 1, -i)];
      if (i >= n) return trimmed[Math.max(0, 2 * n - 2 - i)];
      return trimmed[i];
    };
    curve = trimmed.map((_, i) => {
      // σ cục bộ: đầy đủ ở giữa thân, thu về 1 trong vùng sát hai đầu.
      const edgeDistance = Math.min(i, n - 1 - i);
      const sigma = Math.max(1, Math.min(smoothSigma, edgeDistance / 1.5));
      const radius = Math.max(1, Math.ceil(sigma * 2.5));
      let acc = 0;
      let ksum = 0;
      for (let k = -radius; k <= radius; k++) {
        const w = Math.exp(-(k * k) / (2 * sigma * sigma));
        acc += at(i + k) * w;
        ksum += w;
      }
      return acc / ksum;
    });
  }

  const sampleTrimmed = (t) => {
    const pos = t * (curve.length - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(curve.length - 1, i0 + 1);
    const f = pos - i0;
    return curve[i0] * (1 - f) + curve[i1] * f;
  };

  // Cao/rộng đọc từ THÂN đã cắt (không phải bbox: quai làm rộng khung bao).
  const photoAspect = spanRows / Math.max(1e-6, maxR * 2);
  const desiredAspect = Number.isFinite(options.aspectRatio) && options.aspectRatio > 0
    ? options.aspectRatio
    : photoAspect;
  const coreWidthPx = maxR * 2;
  const rawHeightUnits = desiredAspect * coreWidthPx * sceneScale;

  // Vừa khung scene: `generateOrthographicViews` đặt camera trực giao cố định
  // (±3.3/2, đĩa ±4.2/2) và KHÔNG tự canh lại. Bình cao 2.2× đường kính (ảnh
  // thật: vase-006 cao 5.75 đơn vị) sẽ bị cắt mất miệng/đáy nếu giữ nguyên
  // bán kính 1.30. Thu ĐỀU cả bán kính lẫn chiều cao ⇒ tỷ lệ ảnh vẫn nguyên,
  // chỉ khác kích thước tuyệt đối (thứ mà sceneScale vốn đã tự quyết định).
  const SCENE_FIT = 0.92;
  const sceneBudget = (modelType === 'plate' ? 4.2 : 3.3) * SCENE_FIT;
  // Quai vươn ngang ra ngoài bán kính thân ⇒ phải tính cả nó khi canh khung, nếu
  // không quai dài (mug-006: 2.1R) bị camera ±1.65 cắt mất.
  const handleHalfWidth = SILHOUETTE_MAX_RADIUS * (handleMeta ? Math.max(1, handleMeta.reachRatio) : 1);
  const fitScale = Math.min(1, sceneBudget / Math.max(1e-6, Math.max(rawHeightUnits, handleHalfWidth * 2)));
  const heightUnits = rawHeightUnits * fitScale;
  const radiusUnits = SILHOUETTE_MAX_RADIUS * fitScale;

  const outer = [];
  for (let i = 0; i <= numSamples; i++) {
    const t = i / numSamples;
    outer.push({
      // t = 0 ở đáy đã cắt, t = 1 ở miệng; y chạy trong [0, heightUnits]
      y: t * heightUnits,
      r: sampleTrimmed(t) * sceneScale * fitScale,
    });
  }

  // Khép kín: thành trong + foot ring + vành bo, cùng hệ target space
  const spec = PROFILE_SPEC[modelType] || PROFILE_SPEC.vase;
  const closed = buildClosedProfileFromOuter(outer, {
    modelType,
    height: heightUnits,
    maxRadius: radiusUnits,
    thicknessRatio: spec.thicknessRatio,
    footRatio: spec.footRatio,
    footHeightRatio: spec.footHeightRatio,
    rimRoundRatio: spec.rimRoundRatio,
    // Vành chân đo từ ảnh: nếu để mặc định outerAt(0), một hai hàng bóng đổ bị
    // cắt đi sẽ đẩy chân về gần trục và render ra mũi nhọn chĩa xuống.
    footRadius: footR * sceneScale * fitScale,
    // Mask thật thường mảnh hơn bát/bình chuẩn → tăng mẫu để giữ chi tiết
    outerSamples: numSamples,
    rimSegments: 8,
  });

  // buildClosedProfileFromOuter dựng trong [0, heightUnits]; đặt khối quanh tâm.
  const bottomY = -heightUnits / 2;
  const points = closed.map((p) => ({
    x: Number(p.x.toFixed(4)),
    y: Number((p.y + bottomY).toFixed(4)),
  }));

  // Thành ngoài thuần (không foot ring / lòng trong) để đo và so silhouette.
  const outerProfile = [];
  for (let i = 0; i <= numSamples; i++) {
    const t = i / numSamples;
    outerProfile.push({
      t,
      y: Number((t * heightUnits + bottomY).toFixed(4)),
      r: Number((sampleTrimmed(t) * sceneScale * fitScale).toFixed(4)),
    });
  }

  // Toạ độ đã ở đúng không gian scene (và đúng tỷ lệ ảnh) ⇒ 'absolute' để
  // normalizeProfile không rescale lại. 'raw' sẽ ép ySpan, 'normalized' sẽ ép
  // bán kính về hằng số của dáng — cả hai đều xoá mất tỷ lệ của ảnh.
  points.profileSpace = 'absolute';
  points.outerProfile = outerProfile;
  points.meta = {
    ...closed.meta,
    source: 'silhouette',
    modelType,
    photoAspect,
    heightUnits,
    fitScale,
    axisX: profile.axis,
    handle: handleMeta,
    trim: {
      startRow: profile.rowStart,
      endRow: profile.rowEnd,
      spanRows,
      maxRowRadius: maxR,
      footRadiusPx: footR,
      rimRatio: profile.rimRatio,
    },
  };
  return points;
}
