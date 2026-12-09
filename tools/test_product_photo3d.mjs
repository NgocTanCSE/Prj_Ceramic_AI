/**
 * Regression test: nút "Nạp vào 3D" của thư viện phải dựng dáng TỪ ẢNH.
 *
 * Vì sao test này tồn tại: trước đây `selectProductForDesign` chỉ đọc
 * `product.category` rồi lấy profile mẫu (`buildLatheProfile`). Mọi bình hoa ra
 * cùng một khối, dù ảnh khác nhau. Test đo trên 24 ảnh thật trong
 * FE/public/assets/products:
 *
 *  1. `buildProfileFromProductPhoto` phải dựng được 14/24; 10 ảnh còn lại không
 *     phải silhouette của MỘT vật (5 chụp từ trên, 3 đống bát úp, 2 cả bộ nhiều
 *     vật) nên bị loại đúng lý do và rơi về profile mẫu đúng loại.
 *
 *     Con số 14 (không phải 16) là kết quả ĐO: plate-001 (3 đĩa lá) và vase-005
 *     (6 cốc) trước đây lọt bộ lọc và bị dựng thành "bát"/"đĩa" từ hợp nhiều
 *     vật. Thêm phép đo "khe hở thông xuống đáy" (`group`) loại đúng 2 ảnh này
 *     mà không đụng 16 ảnh một vật.
 *  2. Dáng dựng ra phải khớp silhouette ảnh — render IoU trung bình ≥ 0.80, và
 *     phải CAO HƠN profile mẫu cùng loại trên chính ảnh đó.
 *  3. Decal bóc từ ảnh phải có thật: `analyzeAndDeconstructSpecimen(..., {
 *     allowWholeSurface: true })` trả `patternImage` cho cả ảnh phủ kín tranh.
 *     Mặc định (không truyền cờ) vẫn 18/24 — kết luận cũ giữ nguyên.
 *
 * Cần dev server FE (:3101) — dựng hình dùng canvas + THREE.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SAMPLES = path.join(ROOT, 'FE/public/assets/products');
const DEV_URL = process.env.TEST_BASE_URL || 'http://localhost:3101';

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
};

let files = [];
try {
  files = fs.readdirSync(SAMPLES).filter((f) => f.endsWith('.png')).sort();
} catch (_) {
  files = [];
}
if (!files.length) {
  console.log('  WARN  không thấy ảnh mẫu — bỏ qua');
  process.exit(0);
}

let chromium = null;
try {
  ({ chromium } = await import(path.join(ROOT, 'FE/node_modules/playwright/index.mjs')));
} catch (_) {
  console.log('  WARN  không load được playwright — bỏ qua');
  process.exit(0);
}

let browser = null;
try {
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
} catch (err) {
  console.log(`  WARN  không mở được trình duyệt (${err.message}) — bỏ qua`);
  process.exit(0);
}

const page = await browser.newPage();
let reachable = true;
try {
  const resp = await page.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 15000 });
  reachable = !!resp && resp.ok();
} catch (_) {
  reachable = false;
}
if (!reachable) {
  console.log(`  WARN  dev server ${DEV_URL} không chạy — bỏ qua`);
  await browser.close();
  process.exit(0);
}

const result = await page.evaluate(async (srcs) => {
  const mi = await import('/src/utils/meshInflator.js');
  const ortho = await import('/src/utils/orthographicRenderer.js');
  const pp = await import('/src/utils/productPhoto3D.js');
  const an = await import('/src/utils/ceramicSpecimenAnalyzer.js');
  const cp = await import('/src/utils/ceramicProfile.js');

  const G = 64;
  const iou = (A, B) => {
    let it = 0;
    let u = 0;
    for (let i = 0; i < G * G; i++) { if (A[i] && B[i]) it++; if (A[i] || B[i]) u++; }
    return u ? it / u : 0;
  };
  const grid = (t, a0, b0, a1, b1) => {
    const g = new Uint8Array(G * G);
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        g[gy * G + gx] = t(
          Math.round(a0 + ((gx + 0.5) / G) * (a1 - a0)),
          Math.round(b0 + ((gy + 0.5) / G) * (b1 - b0))
        ) ? 1 : 0;
      }
    }
    return g;
  };
  const maskOf = async (src) => {
    const img = new Image();
    await new Promise((x) => { img.onload = x; img.onerror = x; img.src = src; });
    const L = 192;
    const sc = L / Math.max(img.width, img.height);
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * sc);
    c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return mi.extractSilhouetteMaskFromCanvas(c);
  };
  const iouOf = async (pts, type, m) => {
    const views = ortho.generateOrthographicViews(null, type, '#1B1B1B', 0.9, pts, 'none', '', 'M', null, 'none');
    const f = views.find((v) => v.id === 'front');
    const im = new Image();
    await new Promise((r, j) => { im.onload = r; im.onerror = j; im.src = f.previewImg; });
    const S = 512;
    const rc = document.createElement('canvas');
    rc.width = S;
    rc.height = S;
    rc.getContext('2d').drawImage(im, 0, 0, S, S);
    const rd = rc.getContext('2d').getImageData(0, 0, S, S).data;
    let x0 = S, y0 = S, x1 = -1, y1 = -1;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        if ((rd[i] + rd[i + 1] + rd[i + 2]) / 3 < 190) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return 0;
    const { minX, maxX, minY, maxY } = m.bbox;
    const A = grid((x, y) => x >= 0 && x < m.w && y >= 0 && y < m.h && m.mask[y * m.w + x], minX, minY, maxX, maxY);
    const B = grid((x, y) => { const i = (y * S + x) * 4; return (rd[i] + rd[i + 1] + rd[i + 2]) / 3 < 190; }, x0, y0, x1, y1);
    return iou(A, B);
  };

  const out = [];
  for (const { name, src } of srcs) {
    const m = await maskOf(src);
    const sh = await pp.buildProfileFromProductPhoto(src);
    const archType = sh.status === 'ok' ? sh.modelType : 'vase';
    const arch = cp.buildLatheProfile(archType);
    const archIou = await iouOf(arch, archType, m);

    let photoIou = null;
    if (sh.status === 'ok') {
      photoIou = await iouOf(sh.lathePoints, sh.modelType, m);
    }

    const def = await an.analyzeAndDeconstructSpecimen(src);
    const whole = await an.analyzeAndDeconstructSpecimen(src, { allowWholeSurface: true });

    out.push({
      name,
      status: sh.status,
      reason: sh.reason || null,
      type: sh.modelType || null,
      photoIou,
      archIou,
      defDecal: !!def.patternImage,
      wholeDecal: !!whole.patternImage,
    });
  }
  return out;
}, files.map((f) => ({ name: f.replace('pottery-', '').replace('.png', ''), src: 'data:image/png;base64,' + fs.readFileSync(path.join(SAMPLES, f)).toString('base64') })));

await browser.close();

const ok = result.filter((r) => r.status === 'ok');
const rejected = result.filter((r) => r.status !== 'ok');
const meanPhoto = ok.reduce((s, r) => s + (r.photoIou || 0), 0) / Math.max(1, ok.length);
const meanArch = ok.reduce((s, r) => s + (r.archIou || 0), 0) / Math.max(1, ok.length);
const defDecal = result.filter((r) => r.defDecal).length;
const wholeDecal = result.filter((r) => r.wholeDecal).length;

console.log(`\nẢnh dựng được: ${ok.length}/${result.length} | bị loại: ${rejected.map((r) => r.name).join(', ') || 'không'}`);
console.log(`IoU với ảnh: dáng thật ${meanPhoto.toFixed(3)} vs profile mẫu ${meanArch.toFixed(3)}`);
console.log('Ảnh bị loại → loại + lý do:', rejected.map((r) => `${r.name}(${r.type || '?'}/${r.reason || '?'})`).join(' '));
console.log(`Decal bóc được: mặc định ${defDecal}/${result.length} · khi nạp phôi ${wholeDecal}/${result.length}\n`);

check('ảnh thư viện dựng được dáng (không còn lệ thuộc category)', ok.length === 14,
  `${ok.length}/${result.length}`);
// Danh sách chính xác, không phải khoảng: thêm/bớt một ảnh là đổi kết luận đo.
check(
  'ảnh chồng vật / chụp từ trên / cả bộ bị loại đúng',
  JSON.stringify(rejected.map((r) => r.name).sort()) === JSON.stringify([
    'bowl-001', 'bowl-003', 'bowl-006',
    'plate-001', 'plate-002', 'plate-003', 'plate-004', 'plate-005', 'plate-006',
    'vase-005',
  ]),
  `${rejected.length}: ${rejected.map((r) => r.name).join(', ')}`
);
check('dáng thật khớp silhouette ảnh — IoU trung bình ≥ 0.80', meanPhoto >= 0.80,
  meanPhoto.toFixed(3));
check('dáng thật khớp ảnh HƠN profile mẫu', meanPhoto > meanArch + 0.05,
  `${meanPhoto.toFixed(3)} > ${meanArch.toFixed(3)}`);
check('ảnh phủ kín tranh vẫn giữ được họa tiết khi nạp phôi', wholeDecal === result.length,
  `${wholeDecal}/${result.length}`);
check('mặc định vẫn giữ kết luận cũ (không bóc tranh phủ kín)', defDecal < wholeDecal,
  `${defDecal} < ${wholeDecal}`);

if (failures) {
  console.error(`FAIL — ${failures} kiểm tra không đạt`);
  process.exit(1);
}
console.log('PASS — "Nạp vào 3D" dựng dáng thật + giữ họa tiết từ ảnh thư viện');
