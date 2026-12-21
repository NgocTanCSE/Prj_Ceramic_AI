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

/**
 * decalGeometry.js — hình học decal dán lên thân gốm.
 *
 * `DecalGeometry` chiếu một hộp xuyên qua thân gốm. Khi hộp sâu hơn bề dày
 * thành, nó sinh hình cho cả MẶT TRONG của thành — nhìn qua miệng thấy một
 * mảng hoa văn tối nằm trong lòng gốm, giống vết mực. Hàm dưới đây chỉ giữ các
 * tam giác hướng ra phía máy chiếu.
 */

/**
 * Giữ lại các tam giác có pháp tuyến cùng hướng với hướng chiếu.
 *
 * Dùng hướng chiếu (`projectNormal`) thay vì hướng hướng tâm: với đĩa, decal
 * gần như nằm ngang nên pháp tuyến vuông góc với trục gốm, phép so với hướng
 * hướng tâm sẽ sai.
 *
 * @param {THREE.BufferGeometry} geometry sửa tại chỗ
 * @param {[number,number,number]|THREE.Vector3} projectNormal hướng chiếu ra ngoài
 * @returns {THREE.BufferGeometry} chính geometry đó
 */
export function cullInwardFaces(geometry, projectNormal) {
  const pos = geometry?.attributes?.position;
  const nor = geometry?.attributes?.normal;
  if (!pos || !nor) return geometry;

  const dir = Array.isArray(projectNormal)
    ? new THREE.Vector3(projectNormal[0], projectNormal[1], projectNormal[2])
    : projectNormal;
  if (!dir || !Number.isFinite(dir.x) || dir.lengthSq() < 1e-12) return geometry;
  const direction = dir.clone().normalize();

  const uv = geometry.attributes.uv;
  const index = geometry.index;
  const count = index ? index.count : pos.count;
  const keepPos = [];
  const keepNor = [];
  const keepUv = [];
  const n = new THREE.Vector3();

  for (let i = 0; i + 2 < count; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;

    // Pháp tuyến trung bình của tam giác. Decal render DoubleSide nên thứ tự
    // đỉnh không đáng tin; dùng pháp tuyến đã nội suy từ thân gốm.
    n.set(0, 0, 0);
    for (const idx of [ia, ib, ic]) {
      n.x += nor.getX(idx);
      n.y += nor.getY(idx);
      n.z += nor.getZ(idx);
    }
    if (n.lengthSq() < 1e-12) continue;
    if (n.normalize().dot(direction) <= 0) continue;

    for (const idx of [ia, ib, ic]) {
      keepPos.push(pos.getX(idx), pos.getY(idx), pos.getZ(idx));
      keepNor.push(nor.getX(idx), nor.getY(idx), nor.getZ(idx));
      if (uv) keepUv.push(uv.getX(idx), uv.getY(idx));
    }
  }

  geometry.setIndex(null);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(keepPos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(keepNor, 3));
  if (uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(keepUv, 2));
  else geometry.deleteAttribute('uv');
  geometry.computeBoundingSphere();
  return geometry;
}
