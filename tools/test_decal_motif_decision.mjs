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
 * Regression test: khi nào ảnh tiêu bản còn "motif rời" để bóc thành decal.
 *
 * Mọi ảnh gốm chụp thật đều cho ra một đám pixel "lệch màu men". Nếu cứ cắt đám
 * đó ra làm decal thì với bình phủ kín tranh, decal chính là nguyên tấm ảnh cái
 * bình — dán lên chính nó, hiện thành một ô ảnh chữ nhật trên thân gốm. Test này
 * khoá ngưỡng phân biệt, dùng đúng các con số đo được trên 24 ảnh mẫu.
 *
 * Pure JS (no three, no network), like the rest of tools/.
 */
import {
  decideDecalMotif,
  WHOLE_SURFACE_FILL,
  MIN_MOTIF_PIXELS,
} from '../FE/src/utils/decalMotifDecision.js';

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) {
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
};

/** Dựng số đo từ độ đặc mong muốn để test ngưỡng, không phụ thuộc ảnh. */
function motifWithFill(fill, spanW = 400, spanH = 300) {
  return {
    motifPixelCount: Math.round(fill * spanW * spanH),
    spanW,
    spanH,
  };
}

console.log('1) Motif rời trên men trơn phải được bóc thành decal');

// Số đo thật: cành hoa đào trên bát men trắng (bowl-002) và chữ E trên cốc (mug-006).
for (const [label, fill] of [
  ['bát men trắng vẽ cành hoa (0.28)', 0.28],
  ['cốc men trắng in chữ E (0.52)', 0.52],
  ['bát men lam vẽ hoa (0.31)', 0.31],
]) {
  const result = decideDecalMotif(motifWithFill(fill));
  check(label, result.hasMotif && !result.isWholeSurfaceMotif, `decalFill=${result.decalFill.toFixed(2)}`);
}

console.log('\n2) Tranh phủ kín thân không được bóc — cắt ra chỉ là dán lại cả tấm ảnh');

// Số đo thật: bình cẩm tú cầu phủ kín (vase-001..006) và đĩa men loang (plate-004).
for (const [label, fill] of [
  ['bình phủ kín hoa cẩm tú cầu (0.68)', 0.68],
  ['bình phủ kín hoa sen (0.62)', 0.62],
  ['đĩa men loang kín mặt (0.64)', 0.64],
]) {
  const result = decideDecalMotif(motifWithFill(fill));
  check(label, !result.hasMotif && result.isWholeSurfaceMotif, `decalFill=${result.decalFill.toFixed(2)}`);
}

console.log('\n3) Ngưỡng phải nằm trong khoảng trống giữa hai nhóm đo được');

check(
  'motif rời cao nhất đo được (0.55) vẫn được nhận',
  decideDecalMotif(motifWithFill(0.55)).hasMotif,
  `WHOLE_SURFACE_FILL=${WHOLE_SURFACE_FILL}`
);
check(
  'phủ kín thấp nhất đo được (0.62) bị loại',
  !decideDecalMotif(motifWithFill(0.62)).hasMotif,
  `WHOLE_SURFACE_FILL=${WHOLE_SURFACE_FILL}`
);
check(
  'ngưỡng nằm giữa 0.55 và 0.62',
  WHOLE_SURFACE_FILL > 0.55 && WHOLE_SURFACE_FILL < 0.62,
  `${WHOLE_SURFACE_FILL}`
);

console.log('\n4) Ảnh không có nét vẽ thì không sinh decal rỗng');

check('0 pixel nét vẽ', !decideDecalMotif({ motifPixelCount: 0, spanW: 0, spanH: 0 }).hasMotif);
check(
  `dưới ${MIN_MOTIF_PIXELS} pixel (đốm bụi)`,
  !decideDecalMotif({ motifPixelCount: MIN_MOTIF_PIXELS - 1, spanW: 60, spanH: 60 }).hasMotif
);

console.log('');
if (failures > 0) {
  console.error(`FAIL — ${failures} kiểm tra không đạt`);
  process.exit(1);
}
console.log('PASS — chỉ motif rời mới được bóc thành decal');
