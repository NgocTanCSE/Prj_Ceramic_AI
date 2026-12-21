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
 * tools/test_ceramic_profile.mjs
 *
 * Test thuần Node (KHÔNG cần browser/WebGL) cho lõi hình học gốm:
 *   - ceramicProfile.buildLatheProfile / buildSurfaceProfile / normalizeProfile
 *   - ceramicTextureGenerator.getDefaultLatheProfile (so sánh tương thích)
 *
 * Chạy: node tools/test_ceramic_profile.mjs
 */

import {
  PROFILE_SPEC,
  PROFILE_META,
  PROFILE_TARGETS,
  buildLatheProfile,
  buildSurfaceProfile,
  normalizeProfile,
  SURFACE_PROFILE,
  getDefaultLatheProfile as newDefaultLatheProfile,
  buildMugHandleGeometry,
} from '../FE/src/utils/ceramicProfile.js';
import { getDefaultLatheProfile } from '../FE/src/utils/ceramicTextureGenerator.js';

const MODEL_TYPES = ['vase', 'vase-narrow-neck', 'mug', 'bowl', 'plate'];
const TOL = 1e-6;

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error(`  FAIL: ${msg}`);
};
const check = (cond, msg) => {
  if (!cond) fail(msg);
};

/* ─────────────────────────── helpers ─────────────────────────── */

const radiusOf = (p) => (Number.isFinite(p.r) ? p.r : p.x);

/** Giao cắt 2 đoạn thẳng (loại trừ tiếp xúc đầu mút). */
function segmentsIntersect(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (Math.abs(d) < 1e-12) return false;
  const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  const e = 1e-9;
  return t > e && t < 1 - e && u > e && u < 1 - e;
}

/** Đếm các cặp cạnh không kề nhau bị cắt. */
function countSelfIntersections(points) {
  const n = points.length;
  let count = 0;
  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 2; j < n - 1; j++) {
      if (i === 0 && j === n - 2) continue; // cạnh đầu/cuối chung điểm trục
      if (segmentsIntersect(points[i], points[i + 1], points[j], points[j + 1])) count++;
    }
  }
  return count;
}

/** Độ rộng thành (khoảng cách ngang giữa 2 giao điểm với đường y=const). */
function wallWidthAt(points, y) {
  const xs = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dy = b.y - a.y;
    if (Math.abs(dy) < 1e-12) continue;
    if ((a.y - y) * (b.y - y) > 0) continue;
    const f = (y - a.y) / dy;
    xs.push(a.x + f * (b.x - a.x));
  }
  const pos = xs.filter((x) => x > 1e-7);
  if (pos.length < 2) return null;
  return Math.max(...pos) - Math.min(...pos);
}

/* ─────────────────────────── 1. buildLatheProfile ─────────────────────────── */

console.log('='.repeat(96));
console.log('1) buildLatheProfile — cấu trúc, độ dày thành, self-intersection, normalize');
console.log('='.repeat(96));

const summary = [];

for (const modelType of MODEL_TYPES) {
  const spec = PROFILE_SPEC[modelType];
  const target = PROFILE_TARGETS[modelType];
  check(!!spec, `${modelType}: PROFILE_SPEC tồn tại`);
  check(!!PROFILE_META[modelType], `${modelType}: PROFILE_META tồn tại`);

  const raw = buildLatheProfile(modelType);
  const n = raw.length;

  // a) không rỗng, ≥ 20 điểm
  check(n >= 20, `${modelType}: buildLatheProfile phải ≥ 20 điểm (được ${n})`);

  // b) điểm đầu/cuối trên trục
  check(Math.abs(raw[0].x) < 1e-6, `${modelType}: điểm đầu x≈0 (được ${raw[0]?.x})`);
  check(Math.abs(raw[n - 1].x) < 1e-6, `${modelType}: điểm cuối x≈0 (được ${raw[n - 1]?.x})`);

  // c) self-intersection
  const selfInt = countSelfIntersections(raw);
  check(selfInt === 0, `${modelType}: profile tự cắt ${selfInt} cặp cạnh`);

  // d) bề dày thành ≥ 0.85 · thicknessRatio · maxRadius trên thân
  const maxR = Math.max(...raw.map((p) => p.x));
  const thickness = spec.thicknessRatio * maxR;
  const floorY = raw.meta?.innerFloorY ?? 0;
  const rimY = Math.max(...raw.map((p) => p.y));
  let minWidth = Infinity;
  let minWidthY = 0;
  const SAMPLES = 40;
  for (let i = 0; i <= SAMPLES; i++) {
    const y = floorY + 1e-6 + ((rimY * 0.88) - floorY) * (i / SAMPLES);
    const w = wallWidthAt(raw, y);
    if (w === null) continue;
    if (w < minWidth) {
      minWidth = w;
      minWidthY = y;
    }
  }
  check(
    minWidth >= 0.85 * thickness,
    `${modelType}: bề dày min ${minWidth.toFixed(4)} < 0.85×${thickness.toFixed(4)} tại y=${minWidthY.toFixed(3)}`
  );

  // e) foot ring: có recess thật + chân tiếp đất
  const meta = raw.meta;
  check(meta.footHeight > 0, `${modelType}: footHeight > 0`);
  const footBand = raw.filter((p) => Math.abs(p.y) < 1e-6 && p.x > 1e-6);
  check(footBand.length >= 2, `${modelType}: vành chân tiếp đất có bề rộng (2 điểm tại y=0)`);
  const footR = Math.max(...footBand.map((p) => p.x));
  // Recess là ĐUÔI mảng: (contactR, 0) → các điểm lõm → (0, footHeight).
  // Chỉ nhánh này mới được ăn sâu vào trong vành chân.
  const recessTail = raw.slice(raw.findIndex((p) => p.y >= meta.footHeight - 1e-9));
  const recessInner = raw.slice(-4).slice(0, 3);
  check(recessInner.length >= 1, `${modelType}: có nhánh recess`);
  check(
    recessInner.every((p) => p.x < footR - 1e-6),
    `${modelType}: recess ăn sâu vào trong so với vành chân (max=${Math.max(...recessInner.map((p) => p.x)).toFixed(3)} < footR=${footR.toFixed(3)})`
  );
  check(recessTail.length >= 1, `${modelType}: recess kết thúc trên trục`);
  check(
    Math.abs(raw[raw.length - 1].y - meta.footHeight) < 1e-6,
    `${modelType}: tâm đáy ngoài nằm ở cao độ recess (y=footHeight)`
  );

  // f) vành miệng bo tròn: số điểm cung > 1 và cao độ đỉnh = height
  check(Math.abs(rimY - spec.height) < 1e-6, `${modelType}: đỉnh profile = height (${rimY} vs ${spec.height})`);

  // f2) Y đơn điệu trên từng nhánh: thành trong đi LÊN, thành ngoài đi XUỐNG.
  //     (Các cạnh ngang chỉ được phép ở mặt bàn y=0 và mặt lòng trong y=innerFloorY.)
  const floorYTop = meta.innerFloorY;
  const innerRimIdx = raw.findIndex((p, i) => i > 0 && Math.abs(p.y - (rimY - meta.rimRound)) < 1e-6);
  check(innerRimIdx > 0, `${modelType}: tìm được điểm đầu vành trong`);

  let innerMono = true;
  for (let i = 1; i <= innerRimIdx; i++) {
    if (raw[i].y < raw[i - 1].y - 1e-9) innerMono = false;
  }
  check(innerMono, `${modelType}: thành trong phải đơn điệu TĂNG theo Y`);

  let outerMono = true;
  let seenRim = false;
  for (let i = 1; i < raw.length; i++) {
    const prev = raw[i - 1];
    const cur = raw[i];
    // bắt đầu nhánh ngoài khi rời khỏi đỉnh vành
    if (!seenRim && cur.y < prev.y - 1e-9 && prev.y >= rimY - 2 * meta.rimRound) seenRim = true;
    if (!seenRim) continue;
    if (cur.y <= 1e-9) break; // tới mặt bàn
    if (cur.y > prev.y + 1e-9) outerMono = false;
  }
  check(seenRim, `${modelType}: phải có nhánh thành ngoài đi xuống`);
  check(outerMono, `${modelType}: thành ngoài phải đơn điệu GIẢM theo Y`);

  // f3) Không có cạnh ngang nào ngoài 2 mặt phẳng đáy
  const allowedHorizontalY = [0, floorYTop];
  let strayHorizontal = 0;
  for (let i = 1; i < raw.length; i++) {
    if (Math.abs(raw[i].y - raw[i - 1].y) > 1e-9) continue;
    const y = raw[i].y;
    if (allowedHorizontalY.some((a) => Math.abs(y - a) < 1e-6)) continue;
    strayHorizontal++;
  }
  check(strayHorizontal === 0, `${modelType}: có ${strayHorizontal} cạnh ngang ngoài mặt đáy`);

  // g) normalize → y span khớp target ±3%
  const norm = normalizeProfile(raw, modelType, { profileSpace: 'raw' });
  const ys = norm.map((p) => p.y);
  const ySpan = Math.max(...ys) - Math.min(...ys);
  check(
    Math.abs(ySpan / target.ySpan - 1) <= 0.03,
    `${modelType}: normalize ySpan ${ySpan.toFixed(3)} lệch target ${target.ySpan} > 3%`
  );
  check(
    Math.abs(Math.min(...ys) - target.minY) < 0.03 * target.ySpan,
    `${modelType}: normalize minY ${Math.min(...ys).toFixed(3)} != ${target.minY}`
  );
  const normMaxR = Math.max(...norm.map((p) => p.x));
  check(
    Math.abs(normMaxR - target.maxRadius) < 1e-6,
    `${modelType}: normalize maxRadius ${normMaxR} != ${target.maxRadius}`
  );

  // h) không điểm trùng liên tiếp / không NaN
  let dupes = 0;
  for (let i = 1; i < n; i++) {
    if (!Number.isFinite(raw[i].x) || !Number.isFinite(raw[i].y)) {
      fail(`${modelType}: điểm ${i} không hữu hạn`);
      break;
    }
    if (Math.abs(raw[i].x - raw[i - 1].x) < 1e-9 && Math.abs(raw[i].y - raw[i - 1].y) < 1e-9) dupes++;
  }
  check(dupes === 0, `${modelType}: có ${dupes} điểm trùng liên tiếp`);

  console.log(
    `[ok] ${modelType}: ${n} pts, minThick ${minWidth.toFixed(4)} ` +
    `(≥ ${(0.85 * thickness).toFixed(4)}), selfInt ${selfInt}`
  );

  summary.push({
    modelType,
    points: n,
    height: rimY,
    maxRadius: maxR,
    minThickness: minWidth,
    nominalThickness: thickness,
  });
}

/* ───────────────────────── 2. normalizeProfile 'normalized' ───────────────────────── */

console.log('\n2) normalizeProfile — cờ tường minh profileSpace');
console.log('-'.repeat(96));

for (const modelType of MODEL_TYPES) {
  const target = PROFILE_TARGETS[modelType];
  // Mảng ĐÃ ở đúng không gian target
  const already = [
    { x: 0, y: target.minY },
    { x: target.maxRadius * 0.5, y: target.minY + target.ySpan * 0.25 },
    { x: target.maxRadius, y: target.minY + target.ySpan * 0.6 },
    { x: target.maxRadius * 0.4, y: target.minY + target.ySpan },
    { x: 0, y: target.minY + target.ySpan },
  ];
  const kept = normalizeProfile(already, modelType, { profileSpace: 'normalized' });
  const yUnchanged = kept.every((p, i) => Math.abs(p.y - already[i].y) < TOL);
  check(yUnchanged, `${modelType}: 'normalized' phải giữ nguyên Y`);
  check(
    Math.abs(Math.max(...kept.map((p) => p.x)) - target.maxRadius) < 1e-6,
    `${modelType}: 'normalized' vẫn scale bán kính về target`
  );

  // Mặc định (không truyền) = 'raw' → đổi Y
  const rawCase = normalizeProfile(already, modelType);
  const ysRaw = rawCase.map((p) => p.y);
  check(
    Math.abs((Math.max(...ysRaw) - Math.min(...ysRaw)) - target.ySpan) < 1e-6,
    `${modelType}: mặc định phải là 'raw' (map Y về target span)`
  );

  // Cùng mảng nhưng cao hơn 25% → 'normalized' KHÔNG được nén dọc (lỗi heuristic cũ)
  const taller = already.map((p) => ({ x: p.x, y: p.y * 1.25 }));
  const tallKept = normalizeProfile(taller, modelType, { profileSpace: 'normalized' });
  check(
    tallKept.every((p, i) => Math.abs(p.y - taller[i].y) < TOL),
    `${modelType}: profile cao hơn 25% không được bị nén dọc khi space='normalized'`
  );

  console.log(`[ok] ${modelType}: profileSpace tường minh hoạt động đúng`);
}

/* ───────────────────────── 3. buildSurfaceProfile ───────────────────────── */

console.log('\n3) buildSurfaceProfile — outer-only, đơn điệu, khớp buildLatheProfile + legacy');
console.log('-'.repeat(96));

const surfaceRows = [];

for (const modelType of MODEL_TYPES) {
  const surf = buildSurfaceProfile(modelType);
  const lathe = buildLatheProfile(modelType);
  const legacy = getDefaultLatheProfile(modelType);

  // a) y tăng đơn điệu nghiêm ngặt
  let monotonic = true;
  for (let i = 1; i < surf.length; i++) {
    if (surf[i].y <= surf[i - 1].y - 1e-9) {
      monotonic = false;
      break;
    }
  }
  check(monotonic, `${modelType}: buildSurfaceProfile y phải tăng đơn điệu`);
  check(surf.length >= 20, `${modelType}: surface profile ≥ 20 điểm (được ${surf.length})`);

  // b) r > 0 tại mọi điểm trừ điểm chân r≈0 (surface không có điểm chân trên trục)
  const allPositive = surf.every((p) => p.r > 0);
  check(allPositive, `${modelType}: surface profile r phải > 0`);

  // c) max r lệch ≤ 5% so với outer wall trong buildLatheProfile
  const surfMaxR = Math.max(...surf.map((p) => p.r));
  const latheMaxR = Math.max(...lathe.map((p) => p.x));
  check(
    Math.abs(surfMaxR / latheMaxR - 1) <= 0.05,
    `${modelType}: max r surface ${surfMaxR.toFixed(4)} lệch lathe ${latheMaxR.toFixed(4)} > 5%`
  );

  // d) so với getDefaultLatheProfile (miền 'texture'): max r lệch ≤ 15%, số điểm ≥ bản cũ
  const texProfile = buildSurfaceProfile(modelType, { space: 'texture' });
  const legacyMaxR = Math.max(...legacy.map((p) => p.r));
  const texMaxRCheck = Math.max(...texProfile.map((p) => p.r));
  check(
    Math.abs(texMaxRCheck / legacyMaxR - 1) <= 0.15,
    `${modelType}: max r texture ${texMaxRCheck.toFixed(4)} lệch legacy ${legacyMaxR.toFixed(4)} > 15%`
  );
  check(
    surf.length >= legacy.length,
    `${modelType}: surface có ${surf.length} điểm < legacy ${legacy.length}`
  );

  // e) SURFACE_PROFILE export khớp buildSurfaceProfile(space:'texture') và legacy domain
  const tex = SURFACE_PROFILE[modelType];
  check(Array.isArray(tex) && tex.length === surf.length, `${modelType}: SURFACE_PROFILE đã export`);
  const texMaxR = Math.max(...tex.map((p) => p.r));
  check(
    Math.abs(texMaxR / legacyMaxR - 1) <= 0.15,
    `${modelType}: SURFACE_PROFILE max r chưa khớp miền getDefaultLatheProfile`
  );

  const legacyY = [Math.min(...legacy.map((p) => p.y)), Math.max(...legacy.map((p) => p.y))];
  const texY = [Math.min(...tex.map((p) => p.y)), Math.max(...tex.map((p) => p.y))];
  const surfY = texY;
  const surfH = surfY[1] - surfY[0];

  surfaceRows.push({
    modelType,
    legacyPts: legacy.length,
    legacyMaxR,
    legacyY: `${legacyY[0].toFixed(2)}..${legacyY[1].toFixed(2)}`,
    newPts: surf.length,
    newMaxR: texMaxRCheck,
    newY: `${surfY[0].toFixed(2)}..${surfY[1].toFixed(2)}`,
    height: surfH,
  });

  console.log(
    `[ok] ${modelType}: surface ${surf.length} pts, maxR(model) ${surfMaxR.toFixed(3)}, ` +
    `maxR(texture) ${texMaxRCheck.toFixed(3)} vs legacy ${legacyMaxR.toFixed(3)}, height ${surfH.toFixed(2)}`
  );
}

/* ─────────────── 4. Đồng bộ decal: surface ↔ lathe ngoài cùng silhouette ─────────────── */

console.log('\n4) Đồng bộ silhouette: thành ngoài của buildLatheProfile vs buildSurfaceProfile');
console.log('-'.repeat(96));

for (const modelType of MODEL_TYPES) {
  const spec = PROFILE_SPEC[modelType];
  // Đưa lathe về CÙNG không gian target với surface trước khi so silhouette
  const lathe = normalizeProfile(buildLatheProfile(modelType), modelType, { profileSpace: 'raw' });
  const surf = buildSurfaceProfile(modelType);
  const target = PROFILE_TARGETS[modelType];
  // Outer wall = nửa dưới của profile khép kín (y giảm dần từ miệng xuống chân)
  // Lấy điểm CUỐI CÙNG ở đỉnh (mặt vành phẳng có thể có 2 điểm cùng Y)
  let rimIdx = -1;
  for (let i = 0; i < lathe.length; i++) {
    if (Math.abs(lathe[i].y - (target.minY + target.ySpan)) < 1e-4) rimIdx = i;
  }
  check(rimIdx > 0, `${modelType}: tìm được điểm đỉnh vành`);
  const outerBranch = [];
  for (let i = rimIdx + 1; i < lathe.length; i++) {
    if (lathe[i].y <= target.minY + 1e-6) break;
    outerBranch.push(lathe[i]);
    if (lathe[i + 1] && lathe[i + 1].y > lathe[i].y + 1e-9) break;
  }
  check(outerBranch.length > 10, `${modelType}: nhánh thành ngoài phải có > 10 điểm`);
  const maxDev = Math.max(
    ...outerBranch.map((p) => {
      // so silhouette tại cùng Y
      let best = Infinity;
      for (let i = 0; i < surf.length - 1; i++) {
        const a = surf[i];
        const b = surf[i + 1];
        if ((a.y - p.y) * (b.y - p.y) > 0) continue;
        const f = Math.abs(b.y - a.y) < 1e-12 ? 0 : (p.y - a.y) / (b.y - a.y);
        best = Math.min(best, Math.abs(a.r + f * (b.r - a.r) - p.x));
      }
      return best;
    })
  );
  check(maxDev < 0.01, `${modelType}: lệch silhouette ngoài ${maxDev.toFixed(4)} > 0.01`);
  console.log(`[ok] ${modelType}: lệch tối đa surface vs lathe-outer = ${maxDev.toFixed(5)}`);
}

/* ───────────────── 4b. Drop-in tương thích ceramicTextureGenerator ───────────────── */

console.log('\n4b) Drop-in getDefaultLatheProfile — giữ đúng miền decal/circumference');
console.log('-'.repeat(96));

for (const modelType of MODEL_TYPES) {
  const legacy = getDefaultLatheProfile(modelType);
  const next = newDefaultLatheProfile(modelType);

  const legY = [Math.min(...legacy.map((p) => p.y)), Math.max(...legacy.map((p) => p.y))];
  const newY = [Math.min(...next.map((p) => p.y)), Math.max(...next.map((p) => p.y))];
  check(Math.abs(legY[0] - newY[0]) < 0.02, `${modelType}: drop-in minY ~= legacy`);
  check(Math.abs(legY[1] - newY[1]) < 0.02, `${modelType}: drop-in maxY ~= legacy`);

  const legR = Math.max(...legacy.map((p) => p.r));
  const newR = Math.max(...next.map((p) => p.r));
  check(Math.abs(newR / legR - 1) <= 0.05, `${modelType}: drop-in maxR lệch legacy > 5%`);
  check(next.length >= legacy.length, `${modelType}: drop-in nhiều điểm hơn legacy`);

  // r tương đối tại 5 mốc cao độ: lệch ≤ 12% (bản mới mượt, khác điểm gãy khúc)
  let worstDev = 0;
  for (const frac of [0.15, 0.35, 0.5, 0.7, 0.85]) {
    const y = legY[0] + (legY[1] - legY[0]) * frac;
    const sample = (arr) => {
      for (let i = 0; i < arr.length - 1; i++) {
        const a = arr[i];
        const b = arr[i + 1];
        if ((a.y - y) * (b.y - y) > 0) continue;
        const f = Math.abs(b.y - a.y) < 1e-12 ? 0 : (y - a.y) / (b.y - a.y);
        return a.r + f * (b.r - a.r);
      }
      return arr[arr.length - 1].r;
    };
    const la = sample(legacy) / legR;
    const lb = sample(next) / newR;
    worstDev = Math.max(worstDev, Math.abs(la - lb));
  }
  check(worstDev <= 0.12, `${modelType}: drop-in radius sai khác ${(worstDev * 100).toFixed(1)}% > 12%`);

  console.log(
    `[ok] ${modelType}: ${next.length} pts (legacy ${legacy.length}), ` +
    `maxR ${newR.toFixed(3)} (legacy ${legR.toFixed(3)}), ` +
    `y ${newY[0].toFixed(2)}..${newY[1].toFixed(2)}, max lệch r tương đối ${(worstDev * 100).toFixed(1)}%`
  );
}

/* ───────────────────────── 4c. Quai cầm (THREE) ───────────────────────── */

console.log('\n4c) buildMugHandleGeometry — cắm sâu + kín 2 đầu');
console.log('-'.repeat(96));

{
  const handle = buildMugHandleGeometry(buildSurfaceProfile('mug'), { modelType: 'mug' });
  check(!!handle, 'mug: dựng được quai');

  const ud = handle.userData.handle;
  check(!!ud, 'quai: có metadata userData.handle');
  check(
    ud.sink >= 1.5 * ud.radius,
    `quai: cắm sâu ${ud.sink.toFixed(3)} < 1.5×r (${(1.5 * ud.radius).toFixed(3)})`
  );
  const sinkTop = ud.top.bodyRadius - Math.abs(ud.top.x);
  const sinkBottom = ud.bottom.bodyRadius - Math.abs(ud.bottom.x);
  check(sinkTop >= 1.5 * ud.radius, `quai: đầu trên cắm sâu ${sinkTop.toFixed(3)}`);
  check(sinkBottom >= 1.5 * ud.radius, `quai: đầu dưới cắm sâu ${sinkBottom.toFixed(3)}`);

  // Tiết diện dẹt: bề dày trước-sau (Z) nhỏ hơn bề rộng dọc thân
  handle.computeBoundingBox();
  const bb = handle.boundingBox;
  const depthZ = bb.max.z - bb.min.z;
  const spanY = bb.max.y - bb.min.y;
  check(depthZ < spanY, `quai: tiết diện phải dẹt (Z ${depthZ.toFixed(3)} < Y ${spanY.toFixed(3)})`);

  // Kín 2 đầu: không có cạnh biên (mọi cạnh thuộc đúng 2 tam giác)
  const pos = handle.attributes.position.array;
  const idx = handle.index.array;
  const key = (i) => `${pos[i * 3].toFixed(5)},${pos[i * 3 + 1].toFixed(5)},${pos[i * 3 + 2].toFixed(5)}`;
  const ids = new Map();
  const idOf = (i) => {
    const k = key(i);
    if (!ids.has(k)) ids.set(k, ids.size);
    return ids.get(k);
  };
  const edgeCount = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idOf(idx[t]), idOf(idx[t + 1]), idOf(idx[t + 2])];
    for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
    }
  }
  let boundary = 0;
  for (const n of edgeCount.values()) if (n === 1) boundary++;
  check(boundary === 0, `quai: còn ${boundary} cạnh biên (hở)`);

  // Không NaN
  let nan = 0;
  for (const v of pos) if (!Number.isFinite(v)) nan++;
  check(nan === 0, `quai: ${nan} toạ độ không hữu hạn`);

  // Dáng khác mug → null
  check(buildMugHandleGeometry(null, { modelType: 'bowl' }) === null, 'bowl: không sinh quai');

  console.log(
    `[ok] mug: quai ${handle.attributes.position.count} vertex, r=${ud.radius.toFixed(3)}, ` +
    `cắm sâu ${ud.sink.toFixed(3)} (${(ud.sink / ud.radius).toFixed(2)}×r), cạnh biên ${boundary}`
  );
}

/* ───────────────────────── 5. PROFILE_META hợp lý ───────────────────────── */

console.log('\n5) PROFILE_META');
console.log('-'.repeat(96));
for (const modelType of MODEL_TYPES) {
  const m = PROFILE_META[modelType];
  check(m.thicknessMm > 2 && m.thicknessMm < 15, `${modelType}: thicknessMm hợp lý`);
  if (modelType === 'plate') check(m.capacityMl === null, 'plate: capacityMl = null');
  else check(m.capacityMl > 100, `${modelType}: capacityMl > 0`);
  console.log(
    `[ok] ${modelType}: H ${m.heightCm}cm, W ${m.widthCm}cm, ${m.thicknessMm}mm, ` +
    `${m.capacityMl === null ? 'không tính dung tích' : m.capacityMl + 'ml'}`
  );
}

/* ───────────────────────── 6. Bảng tóm tắt ───────────────────────── */

const pad = (v, w) => String(v).padStart(w);
const padE = (v, w) => String(v).padEnd(w);

console.log('\n' + '='.repeat(96));
console.log('BẢNG TÓM TẮT — buildLatheProfile');
console.log('='.repeat(96));
console.log(
  padE('modelType', 20) + pad('#pts', 8) + pad('height', 10) + pad('maxR', 10) +
  pad('minThick', 12) + pad('nomThick', 12) + pad('ratio', 10) +
  pad('R/H', 10) + pad('footH%', 9) + pad('recess', 8)
);
for (const r of summary) {
  const s = PROFILE_SPEC[r.modelType];
  console.log(
    padE(r.modelType, 20) + pad(r.points, 8) + pad(r.height.toFixed(3), 10) +
    pad(r.maxRadius.toFixed(3), 10) + pad(r.minThickness.toFixed(4), 12) +
    pad(r.nominalThickness.toFixed(4), 12) + pad((r.minThickness / r.nominalThickness).toFixed(3), 10) +
    pad((r.maxRadius / r.height).toFixed(3), 10) +
    pad((s.footHeightRatio * 100).toFixed(1) + '%', 9) +
    pad(s.footRatio.toFixed(2), 8)
  );
}

console.log('\n' + '='.repeat(96));
console.log('BẢNG SO SÁNH — getDefaultLatheProfile (legacy) vs buildSurfaceProfile (mới)');
console.log('='.repeat(96));
console.log(
  padE('modelType', 20) + pad('legacyPts', 11) + pad('legacyMaxR', 12) + pad('legacyY', 16) +
  pad('newPts', 8) + pad('newMaxR', 11) + pad('newY', 16) + pad('height', 9)
);
for (const r of surfaceRows) {
  console.log(
    padE(r.modelType, 20) + pad(r.legacyPts, 11) + pad(r.legacyMaxR.toFixed(3), 12) +
    pad(r.legacyY, 16) + pad(r.newPts, 8) + pad(r.newMaxR.toFixed(3), 11) +
    pad(r.newY, 16) + pad(r.height.toFixed(2), 9)
  );
}

console.log('\n' + '='.repeat(96));
if (failures === 0) {
  console.log('PASS: toàn bộ test ceramic profile đều xanh.');
  process.exit(0);
} else {
  console.log(`FAIL: ${failures} assertion(s) sai.`);
  process.exit(1);
}
