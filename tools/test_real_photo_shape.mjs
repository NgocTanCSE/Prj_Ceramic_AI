/**
 * Regression test: dựng 3D từ ẢNH CHỤP THẬT phải ra đúng dáng của ảnh đó.
 *
 * Vì sao test này tồn tại: `FE/e2e/shape-accuracy.spec.js` chỉ vẽ mask TỔNG HỢP
 * đối xứng hoàn hảo (một path tay) rồi đo IoU. Với mask đó mọi bước đều đúng
 * theo thiết kế, nên test luôn xanh — trong khi ảnh chụp thật (nền gradient,
 * phản quang, tay cầm, bóng đổ) lại cho ra khối khác hẳn. Đây là lý do "test
 * xanh mà kết quả vẫn sai".
 *
 * Test đo trên 24 ảnh mẫu trong FE/src/data/processed và kiểm bốn thứ:
 *
 *  1. `profileFit` — bán kính thân dựng ra so với bán kính thân đọc từ ảnh, theo
 *     21 mốc cao độ. Tay cầm bị loại khỏi cả hai phía (dùng bên thon hơn), vì
 *     tay cầm là mesh riêng, không phải khối tròn xoay.
 *  2. `spike` — đáy khối không được thu về gần trục ở cao độ thấp nhất. Lỗi cũ:
 *     vành chân (foot ring) bị dựng thành mũi nhọn chĩa xuống dưới thân.
 *  3. Tay cầm — chỉ ảnh có LỖ THỦNG khép kín giữa thân và tay cầm mới được coi
 *     là cốc. Trước đây dáng suy từ tỉ lệ khung bao, nên bình bị gắn quai cốc.
 *  4. Ảnh chụp từ trên / chồng vật vẫn phải bị loại (không có chiều cao).
 *
 * Cần dev server FE (mặc định :3101) vì bộ dựng hình dùng canvas + WebGL.
 * Không có server → WARN, exit 0 (giống các test khác trong tools/).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SAMPLES = path.join(ROOT, 'FE/src/data/processed');
const DEV_URL = process.env.TEST_BASE_URL || 'http://localhost:3101';

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
};

let chromium;
try {
  ({ chromium } = await import(path.join(ROOT, 'FE/node_modules/playwright/index.mjs')));
} catch (_) {
  console.log('WARN — không nạp được Playwright, bỏ qua test dáng từ ảnh thật');
  process.exit(0);
}

const browser = await chromium.launch();
const page = await browser.newPage();
try {
  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
} catch (_) {
  await browser.close();
  console.log(`WARN — dev server ${DEV_URL} không chạy, bỏ qua test dáng từ ảnh thật`);
  process.exit(0);
}

const files = fs.readdirSync(SAMPLES).filter((f) => f.endsWith('.png')).sort();
const sources = files.map((f) => ({
  name: f.replace('pottery-', '').replace('.png', ''),
  src: 'data:image/png;base64,' + fs.readFileSync(path.join(SAMPLES, f)).toString('base64'),
}));

const rows = await page.evaluate(async (srcs) => {
  const infl = await import('/src/utils/meshInflator.js');
  const ortho = await import('/src/utils/orthographicRenderer.js');
  const cp = await import('/src/utils/ceramicProfile.js');

  const median = (arr) => {
    const s = Array.from(arr).sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : 0;
  };

  async function loadCanvas(dataUrl) {
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.onerror = res; img.src = dataUrl; });
    // Cạnh dài cố định, giữ đúng tỉ lệ — giống app.
    const LONG = 192;
    const scale = LONG / Math.max(img.width, img.height);
    const c = document.createElement('canvas');
    c.width = Math.max(32, Math.round(img.width * scale));
    c.height = Math.max(32, Math.round(img.height * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  /** Mặt cắt thân đọc từ mask: bỏ tay cầm bằng cách lấy bên THON hơn. */
  function measureBody(mask, w, h, box) {
    const rowsY = [];
    const coreSpans = [];
    for (let y = box.minY; y <= box.maxY; y++) {
      // Biên NGOÀI CÙNG của hàng: dùng cho BÁN KÍNH. Tâm của DẢI LIÊN TỤC LỚN
      // NHẤT: dùng cho TRỤC. Hai thứ khác nhau:
      //  - biên ngoài cùng bị quai kéo ra ⇒ tâm lệch 11–22 px;
      //  - dải lớn nhất chỉ là mảnh ở hàng có phản quang ⇒ bề rộng đo hụt.
      let L = -1;
      let R = -1;
      for (let x = 0; x < w; x++) if (mask[y * w + x]) { L = x; break; }
      for (let x = w - 1; x >= 0; x--) if (mask[y * w + x]) { R = x; break; }
      if (L < 0) { rowsY.push(null); coreSpans.push(null); continue; }
      const runs = [];
      let start = -1;
      for (let x = 0; x < w; x++) {
        const on = mask[y * w + x];
        if (on && start < 0) start = x;
        if ((!on || x === w - 1) && start >= 0) { runs.push([start, on ? x : x - 1]); start = -1; }
      }
      let best = runs[0];
      for (const r of runs) if (r[1] - r[0] > best[1] - best[0]) best = r;
      rowsY.push({ y, L, R, width: R - L + 1, mid: (L + R) / 2 });
      coreSpans.push({ mid: (best[0] + best[1]) / 2, width: best[1] - best[0] + 1 });
    }
    const solidCore = coreSpans.filter(Boolean);
    if (!solidCore.length) return null;
    const maxCoreWidth = Math.max(...solidCore.map((r) => r.width));
    // Trục đối xứng: trung vị tâm của các DẢI THÂN đủ rộng. Trung bình cộng và
    // tâm bbox bị tay cầm kéo lệch; trung vị của dải thân thì không.
    const axis = median(solidCore.filter((r) => r.width >= maxCoreWidth * 0.35).map((r) => r.mid));
    const radii = rowsY.map((r) => {
      if (!r) return null;
      const rL = Math.max(0, axis - r.L);
      const rR = Math.max(0, r.R - axis);
      // Bên rộng hơn bất thường là tay cầm hoặc bóng đổ → lấy bên thon hơn.
      return Math.max(0, Math.min(rL, rR));
    });
    const maxR = Math.max(...radii.filter((v) => v !== null), 1e-6);
    // Trả theo chiều CAO DẦN (chân → miệng), đúng chiều của profile dựng ra.
    // Ảnh quét từ trên xuống, nên phải đảo: nếu không thì miệng ảnh bị so với
    // chân khối và mọi ảnh đều báo sai số lớn một cách giả tạo.
    return { rowsY, radii: radii.slice().reverse(), axis, maxR };
  }

  /** Bán kính thành ngoài của profile đã dựng, tại 21 mốc cao độ. */
  function profileRadii(points, samples = 20) {
    const ys = points.map((p) => p.y);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const out = [];
    for (let i = 0; i <= samples; i++) {
      const y = minY + (i / samples) * (maxY - minY);
      let best = 0;
      for (let j = 0; j < points.length - 1; j++) {
        const a = points[j];
        const b = points[j + 1];
        const dy = b.y - a.y;
        if (Math.abs(dy) < 1e-12) continue;
        if ((a.y - y) * (b.y - y) > 0) continue;
        const f = (y - a.y) / dy;
        best = Math.max(best, a.x + f * (b.x - a.x));
      }
      out.push({ y, r: Math.max(0, best) });
    }
    return { samples: out, minY, maxY };
  }

  /** Lỗ thủng khép kín = lỗ tay cầm thật. */
  function enclosedHoles(mask, w, h) {
    const bg = new Uint8Array(w * h);
    const stack = [];
    for (let x = 0; x < w; x++) {
      for (const p of [x, (h - 1) * w + x]) if (!mask[p] && !bg[p]) { bg[p] = 1; stack.push(p); }
    }
    for (let y = 0; y < h; y++) {
      for (const p of [y * w, y * w + w - 1]) if (!mask[p] && !bg[p]) { bg[p] = 1; stack.push(p); }
    }
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      const nb = [];
      if (x > 0) nb.push(i - 1);
      if (x < w - 1) nb.push(i + 1);
      if (y > 0) nb.push(i - w);
      if (y < h - 1) nb.push(i + w);
      for (const n of nb) if (!mask[n] && !bg[n]) { bg[n] = 1; stack.push(n); }
    }
    const seen = new Uint8Array(w * h);
    let biggest = 0;
    for (let i = 0; i < w * h; i++) {
      if (mask[i] || bg[i] || seen[i]) continue;
      let count = 0;
      const q = [i];
      seen[i] = 1;
      while (q.length) {
        const j = q.pop();
        count += 1;
        const x = j % w;
        const y = (j - x) / w;
        const nb = [];
        if (x > 0) nb.push(j - 1);
        if (x < w - 1) nb.push(j + 1);
        if (y > 0) nb.push(j - w);
        if (y < h - 1) nb.push(j + w);
        for (const n of nb) if (!mask[n] && !bg[n] && !seen[n]) { seen[n] = 1; q.push(n); }
      }
      if (count > biggest) biggest = count;
    }
    return biggest;
  }

  const out = [];
  for (const { name, src } of srcs) {
    const canvas = await loadCanvas(src);
    const maskData = infl.extractSilhouetteMaskFromCanvas(canvas);
    if (maskData.isEmpty) { out.push({ name, empty: true }); continue; }

    const geometryCheck = infl.analyzeSilhouetteGeometry(
      maskData.mask, maskData.w, maskData.h, maskData.bbox
    );
    const { minX, maxX, minY, maxY } = maskData.bbox;
    const aspect = (maxY - minY) / Math.max(1, maxX - minX);

    // Dáng do app suy ra — dùng ĐÚNG hàm của app, không dùng lại heuristic
    // tỉ lệ khung bao (heuristic đó đã bị thay vì nó gắn quai cốc cho bình).
    const shapeInfo = infl.classifyLatheShape(
      maskData.mask, maskData.w, maskData.h, maskData.bbox
    );
    const typeByShape = shapeInfo.type;
    const handleHole = enclosedHoles(maskData.mask, maskData.w, maskData.h);

    if (!geometryCheck.usable) {
      out.push({
        name,
        usable: false,
        reason: geometryCheck.reason,
        aspect,
        handleHole,
        type: typeByShape,
      });
      continue;
    }

    const lathe = infl.extractSymmetricLatheProfileFromMask(
      maskData.mask, maskData.w, maskData.h, maskData.bbox, { modelType: typeByShape }
    );
    if (!lathe || lathe.length < 8) {
      out.push({ name, usable: true, reason: 'ok', noProfile: true, aspect, handleHole });
      continue;
    }

    const photo = measureBody(maskData.mask, maskData.w, maskData.h, maskData.bbox);
    const prof = profileRadii(lathe);

    // So 21 mốc, chuẩn hoá cả hai về bán kính lớn nhất để đo HÌNH DẠNG,
    // không đo kích thước tuyệt đối (kích thước do sceneScale quyết định).
    //
    // Cắt ảnh theo ĐÚNG quy tắc của bộ dựng (bỏ hàng chỉ có bóng đổ / núm nắp,
    // ≥35% bán kính lớn nhất, giữ tối thiểu 4 hàng) rồi so trên cùng khoảng cao.
    // Không cắt thì ảnh so toàn bộ bbox với khối đã cắt — lệch gốc toạ độ chứ
    // không phải lệch hình dạng.
    const photoVals = photo.radii.map((v) => v ?? 0);
    const keepFloor = photo.maxR * 0.35;
    let pA = 0;
    let pZ = photoVals.length - 1;
    while (pA < pZ - 3 && photoVals[pA] < keepFloor) pA += 1;
    while (pZ > pA + 3 && photoVals[pZ] < keepFloor) pZ -= 1;
    const photoTrim = photoVals.slice(pA, pZ + 1);
    const photoMax = Math.max(...photoTrim, 1e-6);
    const profMax = Math.max(...prof.samples.map((s) => s.r), 1e-6);
    const photoAt = (t) => {
      const pos = t * (photoTrim.length - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(photoTrim.length - 1, i0 + 1);
      return (photoTrim[i0] * (1 - (pos - i0)) + photoTrim[i1] * (pos - i0)) / photoMax;
    };
    let sum = 0;
    let n = 0;
    for (let i = 0; i <= 20; i++) {
      const app = prof.samples[i].r / profMax;
      sum += Math.abs(photoAt(i / 20) - app);
      n += 1;
    }
    const profileFit = sum / n;

    // Mũi nhọn đáy: ở 3% cao độ thấp nhất, bán kính không được tụt về gần trục.
    const lowest = prof.samples.slice(0, 3).map((s) => s.r / profMax);
    const bottomRadiusRatio = Math.max(...lowest);

    // Tỉ lệ cao/rộng dựng ra so với ảnh.
    const appAspect = (prof.maxY - prof.minY) / (2 * profMax);

    out.push({
      name,
      usable: true,
      reason: 'ok',
      type: typeByShape,
      aspect,
      appAspect,
      profileFit,
      bottomRadiusRatio,
      handleHole,
      rimRatio: prof.samples[20].r / profMax,
      detectedHandle: shapeInfo.hasHandle,
      detectedHole: shapeInfo.holePixels,
    });
  }
  return out;
}, sources);

console.log('file'.padEnd(13), 'type'.padEnd(6), 'fit', 'aspApp', 'aspPhoto', 'botR', 'hole');
for (const r of rows) {
  if (r.empty) { console.log(r.name.padEnd(13), 'EMPTY'); continue; }
  if (!r.usable) {
    console.log(r.name.padEnd(13), 'REJECT'.padEnd(6), (r.reason || '').padEnd(4),
      '', '', '', '', `${r.handleHole}px`);
    continue;
  }
  if (r.noProfile) { console.log(r.name.padEnd(13), 'NO-PROFILE'); continue; }
  console.log(
    r.name.padEnd(13),
    r.type.padEnd(6),
    r.profileFit.toFixed(3),
    r.appAspect.toFixed(2).padStart(6),
    r.aspect.toFixed(2).padStart(8),
    r.bottomRadiusRatio.toFixed(2).padStart(4),
    `${r.handleHole}px`
  );
}

const usable = rows.filter((r) => r.usable && !r.noProfile);
console.log('');

// 1) Hình dạng thân phải bám ảnh.
{
  const mean = usable.reduce((s, r) => s + r.profileFit, 0) / Math.max(1, usable.length);
  const worst = [...usable].sort((a, b) => b.profileFit - a.profileFit)[0];
  check('bán kính thân bám ảnh: sai số trung bình < 0.10', mean < 0.1, `mean=${mean.toFixed(3)}`);
  check(
    'mọi ảnh dùng được đều < 0.20 sai số',
    worst.profileFit < 0.2,
    `tệ nhất ${worst.name}=${worst.profileFit.toFixed(3)}`
  );
}

// 2) Không có mũi nhọn dưới đáy.
{
  const spiked = usable.filter((r) => r.bottomRadiusRatio < 0.2);
  check(
    'đáy không bị vuốt thành mũi nhọn',
    spiked.length === 0,
    spiked.length ? `nhọn: ${spiked.map((r) => `${r.name}(${r.bottomRadiusRatio.toFixed(2)})`).join(', ')}` : `${usable.length}/${usable.length} ảnh`
  );
}

// 3) Tay cầm chỉ gắn cho cốc có lỗ tay cầm thật.
{
  const mugsWithHandleHole = usable.filter((r) => r.handleHole >= 300).map((r) => r.name).sort();
  const mugsByType = usable.filter((r) => r.type === 'mug').map((r) => r.name).sort();
  check(
    'số cốc có lỗ tay cầm = số cốc được gắn quai',
    mugsWithHandleHole.length === mugsByType.length,
    `lỗ: [${mugsWithHandleHole.join(', ')}] | dáng mug: [${mugsByType.join(', ')}]`
  );
}

// 4) Ảnh không có chiều cao / không phải một vật vẫn bị loại.
{
  const rejected = rows.filter((r) => r.usable === false).map((r) => r.name).sort();
  const expected = [
    'bowl-001', 'bowl-003', 'bowl-006',
    'plate-001', 'plate-002', 'plate-003', 'plate-004', 'plate-005', 'plate-006',
    'vase-005',
  ];
  check(
    '10 ảnh chụp từ trên / chồng vật / cả bộ vẫn bị loại',
    JSON.stringify(rejected) === JSON.stringify(expected),
    `nhận ${rejected.length}: ${rejected.join(', ')}`
  );
}

// 5) Ảnh bị loại KHÔNG dùng dáng suy từ mask (mask là hợp nhiều vật nên
//    `classifyLatheShape` trên nó vô nghĩa). App giữ `product.category` rồi lấy
//    profile mẫu của loại đó — xem `DesignContext.selectProductForDesign`:
//      setModelType(category) … if (shape.status === 'ok') setModelType(shape.modelType)
//    Nên điều phải đo là: profile mẫu theo category của mọi ảnh bị loại đều dựng
//    được một thân tròn xoay hợp lệ (đúng loại, kín, tỷ lệ trong khoảng hợp lý).
{
  const { buildLatheProfile } = await import(path.join(ROOT, 'FE/src/utils/ceramicProfile.js'));
  const catOf = (name) => name.split('-')[0];
  const bad = [];
  for (const r of rows.filter((x) => x.usable === false)) {
    const cat = catOf(r.name);
    if (!['bowl', 'plate', 'vase', 'mug'].includes(cat)) { bad.push(`${r.name}: loại lạ "${cat}"`); continue; }
    const prof = buildLatheProfile(cat);
    const ys = prof.map((p) => p.y);
    const xs = prof.map((p) => p.x);
    const h = Math.max(...ys) - Math.min(...ys);
    const d = 2 * Math.max(...xs);
    const ok = prof.length >= 8 && Number.isFinite(h) && Number.isFinite(d)
      && h > 0.05 && d > 0.05 && h / d > 0.03 && h / d < 6;
    if (!ok) bad.push(`${r.name}: profile ${cat} không hợp lệ`);
  }
  check(
    'ảnh bị loại dựng được mô hình mẫu ĐÚNG loại (dùng category)',
    bad.length === 0,
    bad.length ? bad.join(', ') : `${rows.filter((x) => x.usable === false).length} ảnh → profile mẫu hợp lệ`
  );
}

console.log('');
await browser.close();
if (failures > 0) {
  console.error(`FAIL — ${failures} kiểm tra không đạt (dáng 3D chưa khớp ảnh thật)`);
  process.exit(1);
}
console.log('PASS — dáng 3D dựng từ ảnh thật khớp silhouette ảnh');
