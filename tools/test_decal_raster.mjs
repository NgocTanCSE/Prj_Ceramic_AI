/**
 * Regression test: decal bóc từ ảnh tiêu bản phải là NÉT VẼ, không phải mảng men.
 *
 * Ba lỗi đã có thật, cùng triệu chứng "decal hiện thành vệt/mảng tối trên thân 3D":
 *
 *   1. Tham chiếu men bị chính nét vẽ làm nhiễm. Tham chiếu cục bộ làm bằng blur
 *      một lượt, nên vệt cành nâu rộng vài chục pixel kéo màu tham chiếu về phía
 *      nó; vùng men hai bên nét "khớp" tham chiếu và bị cắt vào decal thành mảng
 *      men be. Sửa: blur lượt 2 có loại ngoại lai (robust).
 *
 *   2. Mép silhouette (anti-alias giữa gốm và nền trắng) bị nhận là nét vẽ, nên
 *      decal có thêm đường viền mảnh chạy quanh thân. Sửa: raster bằng mask đã ăn
 *      mòn 2px.
 *
 *   3. Vành miệng trong ảnh chụp là elip nằm vắt ngang thân ảnh. Dải màu da lươn /
 *      chỉ vàng ở đó cũng "lệch màu men" nên lọt vào decal, rồi dán lên thân tròn
 *      xoay thành một vệt ngang vô nghĩa — trong khi viền miệng đã được lớp men vẽ
 *      sẵn theo `rimStyle`. Sửa: bỏ pixel cùng tông viền ở bước raster.
 *
 * Test chạy trên ảnh mẫu thật trong FE/src/data/processed, dùng Chromium của
 * Playwright vì bộ phân tích cần canvas + Image. Bỏ qua (WARN, exit 0) khi không
 * có trình duyệt, giống các test khác trong tools/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SAMPLES = path.join(ROOT, 'FE/src/data/processed');
const DEV_URL = process.env.TEST_BASE_URL || 'http://localhost:3101';

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) {
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
};

let chromium;
try {
  ({ chromium } = await import(path.join(ROOT, 'FE/node_modules/playwright/index.mjs')));
} catch (_) {
  console.log('WARN — không nạp được Playwright, bỏ qua test decal raster');
  process.exit(0);
}

const browser = await chromium.launch();
const page = await browser.newPage();
try {
  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
} catch (_) {
  await browser.close();
  console.log(`WARN — dev server ${DEV_URL} không chạy, bỏ qua test decal raster`);
  process.exit(0);
}

/** Bóc decal từ một ảnh mẫu và đo thành phần pixel của nó. */
async function measureSample(file) {
  const dataUrl = 'data:image/png;base64,' + fs.readFileSync(path.join(SAMPLES, file)).toString('base64');
  return page.evaluate(async (src) => {
    const spec = await import('/src/utils/ceramicSpecimenAnalyzer.js');
    const out = await spec.analyzeAndDeconstructSpecimen(src);
    if (!out.patternImage) return { hasMotif: false, stats: out.specimenStats, rimStyle: out.rimStyle };

    const img = new Image();
    await new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; img.src = out.patternImage; });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    let visible = 0;
    let blackRgb = 0;
    let rimTone = 0;
    let warmTone = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] <= 0) continue;
      visible += 1;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      // Rìa mờ phải mang màu nét vẽ. Nếu RGB vẫn là (0,0,0) của vùng trong suốt
      // thì decal có viền đen dù alpha thấp.
      if (r < 40 && g < 40 && b < 40) blackRgb += 1;
      const caramel = r > 130 && g > 65 && g < 155 && b < 95 && (r - b) > 45;
      const gold = r > 170 && g > 135 && b < 80 && (r - b) > 80;
      if (caramel || gold) rimTone += 1;
      // Tông ấm nói chung (vàng/nâu/be). Dùng cho ảnh có logo màu vàng trên men
      // đen, nơi màu vàng nhạt hơn tiêu chí viền miệng nên không lọt `rimTone`.
      if (r > 140 && g > 110 && b < 170 && r - b > 16) warmTone += 1;
    }
    return {
      hasMotif: out.hasMotif,
      rimStyle: out.rimStyle,
      stats: out.specimenStats,
      visible,
      blackRgb,
      rimTone,
      warmTone,
      width: canvas.width,
      height: canvas.height,
    };
  }, dataUrl);
}

console.log('1) Rìa mờ của decal phải mang màu nét vẽ, không phải đen');

// Alpha blur giữ nguyên RGB ⇒ pixel rìa alpha thấp nhưng RGB (0,0,0) ⇒ viền đen.
// Đo được 8151/17992 pixel "nhìn thấy" là đen trên bowl-002 trước khi sửa.
for (const file of ['pottery-bowl-002.png', 'pottery-mug-006.png']) {
  const m = await measureSample(file);
  const share = m.visible ? (m.blackRgb / m.visible) * 100 : 0;
  check(
    `${file}: không còn pixel đen ở rìa decal`,
    share < 1,
    `${m.blackRgb}/${m.visible} = ${share.toFixed(2)}%`
  );
}

console.log('\n2) Vành miệng không được bóc vào decal khi lớp men đã vẽ viền');

// bowl-002: 12.1% pixel decal từng là tông viền; sau khi sửa còn 2.8% (vệt mờ còn
// lại của vành, dưới ngưỡng coi là "dán nguyên dải viền").
{
  const m = await measureSample('pottery-bowl-002.png');
  const share = m.visible ? (m.rimTone / m.visible) * 100 : 0;
  check('bowl-002: nhận đúng là có viền miệng', m.rimStyle !== 'none', `rimStyle=${m.rimStyle}`);
  check('bowl-002: tông viền chiếm dưới 5% decal', share < 5, `${share.toFixed(1)}%`);
}

// mug-002 không có viền, nên tông vàng/nâu trong ảnh là họa tiết thật — phải giữ.
{
  const m = await measureSample('pottery-mug-002.png');
  const share = m.visible ? (m.warmTone / m.visible) * 100 : 0;
  check('mug-002: không nhận viền miệng', m.rimStyle === 'none', `rimStyle=${m.rimStyle}`);
  check('mug-002: giữ logo vàng của đề can', share > 5, `${share.toFixed(1)}%`);
}

console.log('\n2b) Nền men quanh một motif rộng không được bóc vào decal (veto trung vị khối)');

// Tham chiếu blur dùng cho phát hiện bị nét RỘNG làm nhiễm: logo vàng lớn kéo tham
// chiếu quanh nó về phía vàng, nên nền men (đen, hoặc be) "lệch" tham chiếu đã nhiễm
// và lọt vào decal. Veto bằng trung vị khối ở bước raster loại nó. Đo trước khi sửa:
// 8/24 ảnh mẫu có pixel đen trong decal (mug-004 1219px, vase-002 1258px,
// vase-004 1408px, vase-006 765px, vase-005 659px, bowl-006 130px, mug-005 86px).
// Sau khi sửa, ba ảnh dưới đây sạch hẳn; vase-005 chỉ còn 0.4% vì nó vẽ bằng nét mực
// xanh rất đậm trên men ô-liu đậm — nét THẬT có pixel gần đen, nằm thành từng chấm rời
// (mảnh lớn nhất chỉ 46px). Vì vậy đo theo TỈ LỆ, không đòi tuyệt đối 0.
// mug-002 còn 1126px đen nhưng đó là BÓNG ĐỔ trên mặt cốc, xem 4b.
for (const file of ['pottery-mug-004.png', 'pottery-mug-005.png', 'pottery-bowl-006.png',
  'pottery-vase-005.png']) {
  const m = await measureSample(file);
  const share = m.visible ? (m.blackRgb / m.visible) * 100 : 0;
  check(`${file}: decal không còn nền men đen`, share < 1, `${m.blackRgb}/${m.visible} = ${share.toFixed(2)}%`);
}

console.log('\n3) Ảnh phủ kín tranh vẫn không sinh decal');

{
  const m = await measureSample('pottery-vase-001.png');
  check('vase-001: không có decal', !m.hasMotif);
  check('vase-001: bị nhận là phủ kín thân', m.stats?.isWholeSurfaceMotif === true,
    `decalFill=${m.stats?.decalFill}`);
}

console.log('\n4) Nét nhạt thật phải được giữ, không bị ngưỡng raster cắt');

// Chữ "Legend" trên men đen (mug-002) và hoa đào hồng phấn (bowl-002) từng bị cắt
// mất khi nâng riêng ngưỡng raster lên 40.
{
  const m = await measureSample('pottery-mug-002.png');
  check('mug-002: decal còn đủ nét để thấy chữ', m.visible > 1500, `${m.visible}px`);
}

console.log('\n4b) Veto không ăn mất motif: phần còn lại của mug-002 là bóng đổ, không phải nền');

// Veto loại pixel trùng đúng màu men trội của vùng. Trên mug-002 phần lớn nền men đen
// đã bị loại (9140 → 7219px), phần đen còn lại là BÓNG ĐỔ trên mặt cốc — vùng tối hơn
// hẳn màu men trung bình, nên không khớp veto. Giới hạn này được ghi nhận, không giấu:
// một ảnh chụp không tách được hoàn toàn "motif" khỏi "men + bóng đổ".
{
  const m = await measureSample('pottery-mug-002.png');
  const share = m.visible ? (m.blackRgb / m.visible) * 100 : 0;
  check('mug-002: bóng đổ còn lại dưới 20% decal', share < 20, `${share.toFixed(1)}%`);
}

console.log('');
await browser.close();
if (failures > 0) {
  console.error(`FAIL — ${failures} kiểm tra không đạt`);
  process.exit(1);
}
console.log('PASS — decal chỉ chứa nét vẽ thật, không có mảng men / viền đen / vành miệng');
