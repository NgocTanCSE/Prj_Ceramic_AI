/**
 * Regression test: a 2D photo must produce a 3D body with the SAME
 * height/width ratio as the object in that photo.
 *
 * This guards two production bugs:
 *   1. extractSymmetricLatheProfileFromMask used to normalise every photo onto
 *      PROFILE_TARGETS[modelType], so a tall vase (aspect 2.75) and a squat jar
 *      (aspect 0.60) produced the identical mesh.
 *   2. The silhouette canvas used to be drawn with drawImage(img, 0, 0, 128, 128),
 *      which stretched non-square photos and made shape detection depend on
 *      whether the photo was portrait or landscape.
 *
 * LatheGeometry maps profile (x, y) 1:1 to a surface of revolution, so the
 * bounding box measured from the final profile is the bounding box of the mesh.
 * Kept pure (no three, no sharp, no network) like the other tools/ tests.
 */
import { extractSymmetricLatheProfileFromMask } from '../FE/src/utils/meshInflator.js';
import { normalizeProfile } from '../FE/src/utils/ceramicProfile.js';

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) {
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
};

/** Draw a body-of-revolution silhouette into a mask. */
function makeMask({ w = 128, h = 128, bodyW = 60, bodyH = 100, profile = 'bulb' }) {
  const mask = new Uint8Array(w * h);
  const y0 = Math.round((h - bodyH) / 2);
  const cx = w / 2;
  let minX = w, maxX = 0, minY = h, maxY = 0;
  for (let y = y0; y < y0 + bodyH; y++) {
    const t = (y - y0) / Math.max(1, bodyH - 1);
    let factor;
    if (profile === 'cylinder') factor = 1;
    else if (profile === 'cone') factor = 0.5 + 0.5 * t;
    else factor = 0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.25));
    const r = (bodyW / 2) * factor;
    for (let x = Math.round(cx - r); x <= Math.round(cx + r); x++) {
      if (x < 0 || x >= w) continue;
      mask[y * w + x] = 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { mask, w, h, bbox: { minX, maxX, minY, maxY, count: 0 }, isEmpty: false };
}

/** Build the profile exactly like the app does, then measure its proportions. */
function meshAspect(maskInfo, modelType) {
  const points = extractSymmetricLatheProfileFromMask(
    maskInfo.mask, maskInfo.w, maskInfo.h, maskInfo.bbox, { modelType }
  );
  if (!points || points.length < 8) return null;
  // createCeramicGeometry feeds the points through normalizeProfile; the
  // silhouette output is 'absolute', so this must be the identity mapping.
  const profile = normalizeProfile(points, modelType, {
    profileSpace: points.profileSpace || 'raw',
  });
  const xs = profile.map((p) => p.x);
  const ys = profile.map((p) => p.y);
  const width = 2 * Math.max(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  return { aspect: height / width, height, width, count: points.length };
}

console.log('1) Tỷ lệ cao/rộng của ảnh phải được giữ trong mesh 3D');

const cases = [
  { label: 'bình cao thon', bodyW: 40, bodyH: 110, profile: 'bulb', type: 'vase' },
  { label: 'bình bầu bè', bodyW: 100, bodyH: 60, profile: 'bulb', type: 'vase' },
  { label: 'cốc trụ thẳng', bodyW: 50, bodyH: 80, profile: 'cylinder', type: 'mug' },
  { label: 'bát loe (nón)', bodyW: 90, bodyH: 46, profile: 'cone', type: 'bowl' },
];

const measured = [];
for (const testCase of cases) {
  const mask = makeMask(testCase);
  const bboxAspect = (mask.bbox.maxY - mask.bbox.minY) / (mask.bbox.maxX - mask.bbox.minX);
  const result = meshAspect(mask, testCase.type);
  const ok = result && Math.abs(result.aspect - bboxAspect) / bboxAspect < 0.05;
  measured.push(result?.aspect ?? 0);
  check(
    testCase.label,
    ok,
    result ? `ảnh ${bboxAspect.toFixed(2)} → 3D ${result.aspect.toFixed(2)}` : 'không dựng được mesh'
  );
}

console.log('\n2) Các dáng khác nhau phải ra mesh khác nhau (không bị trùng)');
const distinct = new Set(measured.map((value) => value.toFixed(1)));
check(
  'bốn dáng cho bốn tỷ lệ khác nhau',
  distinct.size === cases.length,
  `${distinct.size}/${cases.length} tỷ lệ riêng biệt`
);

console.log('\n3) Ảnh chụp dọc và chụp ngang cùng một vật phải ra cùng một khối');
// Same object (same pixel size), different canvas orientation.
const portraitMask = makeMask({ w: 120, h: 160, bodyW: 45, bodyH: 105, profile: 'bulb' });
const landscapeMask = makeMask({ w: 160, h: 120, bodyW: 45, bodyH: 105, profile: 'bulb' });
const portrait = meshAspect(portraitMask, 'vase');
const landscape = meshAspect(landscapeMask, 'vase');
check(
  'dọc vs ngang cùng tỷ lệ',
  portrait && landscape && Math.abs(portrait.aspect - landscape.aspect) / portrait.aspect < 0.06,
  portrait && landscape
    ? `dọc ${portrait.aspect.toFixed(2)} vs ngang ${landscape.aspect.toFixed(2)}`
    : 'không dựng được mesh'
);

console.log('\n4) Hình trụ (bán kính không đổi) không bị loại');
const cylinder = meshAspect(makeMask({ profile: 'cylinder', bodyW: 50, bodyH: 90 }), 'mug');
check('cylinder dựng được mesh', !!cylinder, cylinder ? `${cylinder.count} điểm` : 'trả về rỗng');

console.log('');
if (failures > 0) {
  console.error(`FAIL — ${failures} kiểm tra không đạt`);
  process.exit(1);
}
console.log('PASS — tỷ lệ ảnh 2D được giữ đúng trong mesh 3D');
