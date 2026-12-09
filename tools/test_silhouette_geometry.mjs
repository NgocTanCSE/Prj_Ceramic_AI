/**
 * Regression test: analyse the silhouette BEFORE building a 3D body.
 *
 * A single photo cannot always describe a body of revolution:
 *   - shot from directly above, a plate only shows its FOOTPRINT. Building a
 *     lathe body from that mask used to turn a flat plate into a sphere.
 *   - a photo of a stack of bowls is the UNION of many objects, not the outline
 *     of one body, so the lathe body came out as a wide blob.
 *
 * `analyzeSilhouetteGeometry` rejects those two cases so callers can fall back
 * to a parametric archetype instead of inventing geometry. This test pins the
 * thresholds using synthetic masks shaped like each case.
 *
 * Pure JS (no three, no sharp, no network), like the rest of tools/.
 */
import { analyzeSilhouetteGeometry } from '../FE/src/utils/meshInflator.js';

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) {
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
};

function maskOf(w, h, painter) {
  const mask = new Uint8Array(w * h);
  let count = 0;
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!painter(x, y)) continue;
      mask[y * w + x] = 1;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { mask, w, h, bbox: { minX, maxX, minY, maxY, count }, isEmpty: count === 0 };
}

/** Side-view vase: narrow foot, wide belly low, tapered neck, small lip. */
function sideViewVase() {
  const w = 160;
  const h = 200;
  return maskOf(w, h, (x, y) => {
    const t = 1 - y / (h - 1); // 0 at bottom
    const radius = 26 + 46 * Math.sin(Math.PI * Math.min(1, t * 1.15)) - 16 * t;
    return Math.abs(x - w / 2) <= Math.max(6, radius);
  });
}

/** Top-down plate: a near-perfect ellipse filling the frame. */
function topDownPlate() {
  const w = 200;
  const h = 200;
  const rx = 92;
  const ry = 78;
  return maskOf(w, h, (x, y) => {
    const nx = (x - w / 2) / rx;
    const ny = (y - h / 2) / ry;
    return nx * nx + ny * ny <= 1;
  });
}

/** Pile of bowls: widest at the very bottom row, narrow at the top. */
function pileOfBowls() {
  const w = 220;
  const h = 150;
  return maskOf(w, h, (x, y) => {
    const t = 1 - y / (h - 1); // 0 at bottom
    const halfWidth = 105 - 85 * Math.pow(t, 0.55);
    return Math.abs(x - w / 2) <= Math.max(4, halfWidth);
  });
}

/** Side-view mug: near-vertical wall, width roughly constant. */
function sideViewMug() {
  const w = 160;
  const h = 200;
  return maskOf(w, h, (x, y) => {
    const t = 1 - y / (h - 1);
    const radius = 48 + 5 * Math.sin(Math.PI * t);
    return Math.abs(x - w / 2) <= radius;
  });
}

/** A group: three separate vessels side by side, with gaps that reach the ground. */
function rowOfCups() {
  const w = 240;
  const h = 150;
  const cups = [
    { cx: 62, rx: 40, ry: 34 },
    { cx: 132, rx: 42, ry: 38 },
    { cx: 196, rx: 34, ry: 30 },
  ];
  return maskOf(w, h, (x, y) => cups.some((c) => {
    const nx = (x - c.cx) / c.rx;
    const ny = (y - (h - 20 - c.ry)) / c.ry;
    return nx * nx + ny * ny <= 1;
  }));
}

/** A deep bowl: wide rim up top, narrow foot, and a specular hole inside the well. */
function deepBowlWithSpecularHole() {
  const w = 200;
  const h = 160;
  return maskOf(w, h, (x, y) => {
    const t = 1 - y / (h - 1); // 0 at bottom
    const radius = 26 + 66 * Math.pow(t, 0.5); // narrow foot, wide rim
    const inside = Math.abs(x - w / 2) <= radius;
    if (!inside) return false;
    // bright reflection inside the well -> a CLOSED hole, not a gap to the ground
    const hole = ((x - w / 2) / 30) ** 2 + ((y - h * 0.30) / 16) ** 2 <= 1;
    return !hole;
  });
}

console.log('1) Ảnh nhìn ngang (dùng được silhouette) phải được chấp nhận');

for (const [label, build] of [['bình nhìn ngang', sideViewVase], ['cốc nhìn ngang', sideViewMug]]) {
  const info = build();
  const result = analyzeSilhouetteGeometry(info.mask, info.w, info.h, info.bbox);
  check(
    label,
    result.usable && result.reason === 'ok',
    `reason=${result.reason} ell=${result.metrics.ellipseIoU.toFixed(2)} widestAt=${result.metrics.widestAt.toFixed(2)}`
  );
}

console.log('\n2) Ảnh chụp thẳng từ trên xuống phải bị loại (chỉ có mặt bằng)');
{
  const info = topDownPlate();
  const result = analyzeSilhouetteGeometry(info.mask, info.w, info.h, info.bbox);
  check(
    'đĩa chụp từ trên',
    !result.usable && result.reason === 'top-down',
    `reason=${result.reason} ell=${result.metrics.ellipseIoU.toFixed(2)}`
  );
}

console.log('\n3) Ảnh nhiều vật xếp chồng phải bị loại (viền là hợp nhiều vật)');
{
  const info = pileOfBowls();
  const result = analyzeSilhouetteGeometry(info.mask, info.w, info.h, info.bbox);
  check(
    'đống bát',
    !result.usable && result.reason === 'pile',
    `reason=${result.reason} widestAt=${result.metrics.widestAt.toFixed(2)} topRatio=${result.metrics.topRatio.toFixed(2)}`
  );
}

console.log('\n4) Ảnh chụp CẢ BỘ nhiều vật phải bị loại (khe hở thông xuống đáy)');
{
  const info = rowOfCups();
  const result = analyzeSilhouetteGeometry(info.mask, info.w, info.h, info.bbox);
  check(
    'hàng 3 cốc cạnh nhau',
    !result.usable && result.reason === 'group',
    `reason=${result.reason} openGap=${result.metrics.openGapShare.toFixed(2)}`
  );
}

console.log('\n5) Một vật có LỖ KÍN bên trong (phản quang) KHÔNG được coi là nhiều vật');
{
  const info = deepBowlWithSpecularHole();
  const result = analyzeSilhouetteGeometry(info.mask, info.w, info.h, info.bbox);
  check(
    'bát sâu có vệt phản quang trong lòng',
    result.usable && result.reason === 'ok',
    `reason=${result.reason} openGap=${result.metrics.openGapShare.toFixed(2)}`
  );
}

console.log('\n6) Mask rỗng/suy biến không được dựng khối');
{
  const empty = { mask: new Uint8Array(100), w: 10, h: 10, bbox: { minX: 10, maxX: 0, minY: 10, maxY: 0, count: 0 } };
  const result = analyzeSilhouetteGeometry(empty.mask, empty.w, empty.h, empty.bbox);
  check('mask rỗng', !result.usable, `reason=${result.reason}`);
}

console.log('');
if (failures > 0) {
  console.error(`FAIL — ${failures} kiểm tra không đạt`);
  process.exit(1);
}
console.log('PASS — silhouette được kiểm tra trước khi dựng khối tròn xoay');
