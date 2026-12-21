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

// VALIDATE (plain Node, NO WebGL): a decal projected onto a ceramic body must
// only keep the outer wall. DecalGeometry projects through the body volume, so a
// projector box deeper than the wall also produces a mirror patch on the INNER
// wall; seen through the mouth that reads as a black ink stain. cullInwardFaces
// keeps only the triangles facing the projector.
import * as THREE from '../FE/node_modules/three/build/three.module.js';
import { DecalGeometry } from '../FE/node_modules/three/examples/jsm/geometries/DecalGeometry.js';
import { cullInwardFaces } from '../FE/src/utils/decalGeometry.js';
import { computeDecalPlacement, getDefaultModelProfile } from '../FE/src/utils/ceramicTextureGenerator.js';
import { buildClosedProfileFromOuter } from '../FE/src/utils/ceramicProfile.js';

let failures = 0;
const ok = (condition, message) => {
  if (condition) {
    console.log(`  PASS  ${message}`);
  } else {
    console.error(`  FAIL  ${message}`);
    failures += 1;
  }
};

const buildBody = (profile) => {
  const pts = profile.map((p) => new THREE.Vector2(p.x !== undefined ? p.x : p.r, p.y));
  const geo = new THREE.LatheGeometry(pts, 96);
  geo.rotateY(Math.PI);
  const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide }));
  mesh.updateMatrixWorld(true);
  return mesh;
};

/** Count triangles whose average normal points away from the projector. */
function faceSplit(geometry, projectNormal) {
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  const dir = new THREE.Vector3(...projectNormal).normalize();
  let outward = 0;
  let inward = 0;
  const n = new THREE.Vector3();
  for (let i = 0; i + 2 < pos.count; i += 3) {
    n.set(0, 0, 0);
    for (const idx of [i, i + 1, i + 2]) {
      n.x += nor.getX(idx);
      n.y += nor.getY(idx);
      n.z += nor.getZ(idx);
    }
    if (n.lengthSq() < 1e-12) continue;
    if (n.normalize().dot(dir) > 0) outward += 1;
    else inward += 1;
  }
  return { outward, inward, triangles: outward + inward };
}

console.log('1) Decal trên bình: hộp chiếu sâu hơn thành ⇒ có mặt trong, sau khi cắt thì sạch');

for (const modelType of ['vase', 'bowl', 'mug', 'plate']) {
  const profile = getDefaultModelProfile(modelType);
  const body = buildBody(profile);
  const placement = computeDecalPlacement(modelType, profile, 512, 512, 1024, 1024, 330, 330);
  const position = new THREE.Vector3(...placement.position);
  const orientation = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(...placement.normal)
  );
  const size = new THREE.Vector3(...placement.size);

  const geometry = new DecalGeometry(body, position, orientation, size);
  const before = faceSplit(geometry, placement.normal);

  cullInwardFaces(geometry, placement.normal);
  const after = faceSplit(geometry, placement.normal);

  ok(geometry.attributes.position.count > 0, `${modelType}: decal còn hình sau khi cắt`);
  ok(after.inward === 0, `${modelType}: không còn tam giác quay vào trong (còn ${after.inward})`);
  ok(
    before.triangles === 0 || after.triangles <= before.triangles,
    `${modelType}: số tam giác không tăng (${before.triangles} → ${after.triangles})`
  );
  ok(
    after.outward === before.outward,
    `${modelType}: giữ nguyên toàn bộ mặt ngoài (${before.outward})`
  );
  if (before.inward > 0) {
    console.log(`        note: ${modelType} có ${before.inward} tam giác mặt trong bị cắt bỏ`);
  }
}

console.log('\n2) Profile dựng từ ảnh thật (thành dày) — đây là ca bug xuất hiện');

/** Side-view vase mask, same shape family as the real sample photos. */
function sideViewMask() {
  const w = 180;
  const h = 220;
  const mask = new Uint8Array(w * h);
  let minX = w, maxX = 0, minY = h, maxY = 0;
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = 1 - y / (h - 1);
      const radius = 30 + 46 * Math.sin(Math.PI * Math.min(1, t * 1.15)) - 18 * t;
      if (Math.abs(x - w / 2) > Math.max(8, radius)) continue;
      mask[y * w + x] = 1;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { mask, w, h, bbox: { minX, maxX, minY, maxY, count } };
}

{
  const info = sideViewMask();
  const rows = [];
  for (let y = info.bbox.maxY; y >= info.bbox.minY; y--) {
    const xs = [];
    for (let x = 0; x < info.w; x++) if (info.mask[y * info.w + x]) xs.push(x);
    if (xs.length) rows.push({ mid: (xs[0] + xs[xs.length - 1]) / 2, r: (xs[xs.length - 1] - xs[0]) / 2 });
  }
  const outer = rows.map((row, index) => ({ y: index, r: Math.max(1, row.r) }));
  const maxRadius = Math.max(...outer.map((p) => p.r));
  const scale = 1.3 / maxRadius;
  const closed = buildClosedProfileFromOuter(outer, {
    modelType: 'vase',
    height: rows.length * scale,
    maxRadius: 1.3,
    outerSamples: 56,
  });
  const bottom = -(rows.length * scale) / 2;
  const profile = closed.map((p) => ({ x: p.x, y: p.y + bottom }));
  profile.profileSpace = 'absolute';
  ok(profile.length >= 8, `silhouette → ${profile.length} điểm tiết diện`);

  const body = buildBody(profile);
  const placement = computeDecalPlacement('vase', profile, 512, 512, 1024, 1024, 330, 330);
  const position = new THREE.Vector3(...placement.position);
  const orientation = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(...placement.normal)
  );
  const geometry = new DecalGeometry(body, position, orientation, new THREE.Vector3(...placement.size));
  const before = faceSplit(geometry, placement.normal);

  ok(
    before.inward > 0,
    `projector box chạm mặt trong thành nên có ${before.inward} tam giác hướng vào (đúng ca bug)`
  );

  cullInwardFaces(geometry, placement.normal);
  const after = faceSplit(geometry, placement.normal);

  ok(after.inward === 0, `sau khi cắt còn ${after.inward} tam giác hướng vào`);
  ok(after.outward === before.outward, `giữ đủ mặt ngoài (${before.outward})`);
  ok(geometry.attributes.uv.count === geometry.attributes.position.count, 'UV khớp số đỉnh sau khi cắt');
  ok(geometry.attributes.position.count > 0, 'decal vẫn còn hình để vẽ');
}

console.log('\n3) Hộp chiếu không được sâu bằng đường kính thân');
for (const modelType of ['vase', 'bowl', 'mug', 'plate']) {
  const profile = getDefaultModelProfile(modelType);
  const placement = computeDecalPlacement(modelType, profile, 512, 512, 1024, 1024, 330, 330);
  const depth = placement.size[2];
  ok(
    depth < placement.r * 2,
    `${modelType}: depth=${depth.toFixed(2)} < 2r=${(placement.r * 2).toFixed(2)}`
  );
}

console.log('');
if (failures > 0) {
  console.error(`FAIL — ${failures} kiểm tra không đạt`);
  process.exit(1);
}
console.log('PASS — decal chỉ dán lên mặt ngoài thành gốm');
