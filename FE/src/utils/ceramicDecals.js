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
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { createDecalCanvases, computeDecalPlacement } from './ceramicTextureGenerator.js';
import { cullInwardFaces } from './decalGeometry.js';

/**
 * ceramicDecals.js — dán hoa văn / chữ lên thân gốm bằng DecalGeometry.
 *
 * Có hai đường dựng hình trong app và trước đây chúng dán họa tiết theo hai cách
 * khác nhau:
 *   - Bàn Xoay 3D (`CeramicCanvas3D`) dán decal đúng — họa tiết chỉ nằm trên
 *     mặt ngoài thành, không lấn sang phần khác của thân.
 *   - Ảnh 6 góc trực giao (`orthographicRenderer`) vẽ họa tiết vào texture rồi
 *     cuộn quanh trục, tức là dán NGUYÊN tấm ảnh (kể cả nền và bóng đổ) quanh
 *     miệng — nhìn thành một mảng đen.
 *
 * Hàm dưới đây để cả hai đường dùng chung một cơ chế.
 */

const DECAL_NUDGE = 0.006;

/**
 * Tìm điểm bám THẬT trên bề mặt mesh bằng tia chiếu.
 *
 * Vì sao không dùng `computeDecalPlacement` một mình: hàm đó suy bán kính từ
 * profile LÝ THUYẾT (`buildSurfaceProfile`). Với phôi tham số hai bên khớp nhau
 * nên không lộ lỗi, nhưng phôi GLB (dựng từ ảnh thật, vision tự chuẩn hoá kích
 * thước) có bán kính thật khác hẳn. Đo được: hộp chiếu đặt ở r = 1.10 trong khi
 * thân GLB chỉ tới 0.935 → hộp nằm ngoài thân, `DecalGeometry` không cắt được
 * tam giác nào (`stage: 'empty-geometry'`), decal biến mất hoàn toàn.
 *
 * Tia được bắn trong KHÔNG GIAN LOCAL của mesh (nơi u = φ/2π có nghĩa, vì
 * LatheGeometry dựng ở local rồi rotateY(PI)), sau đó đổi sang world để
 * `DecalGeometry` dùng — nó luôn đọc `mesh.matrixWorld`. Nhờ vậy decal vẫn bám
 * đúng vị trí hoa văn kể cả khi `rotationGroup` đang xoay.
 *
 * @returns {{ position: THREE.Vector3, normal: THREE.Vector3, r: number }|null}
 */
function raycastSurface(body, v, phi) {
  const geometry = body.geometry;
  if (!geometry) return null;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return null;

  // v: 0 = đáy, 1 = miệng. Dùng bbox LOCAL thật của mesh, không dùng profile
  // lý thuyết, để phôi GLB (đã chuẩn hoá kích thước riêng) cũng đúng.
  const yLocal = box.min.y + Math.max(0, Math.min(1, v)) * (box.max.y - box.min.y);

  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  // Hướng ra ngoài tại góc φ trong local space (khớp computeDecalPlacement).
  const dirLocal = new THREE.Vector3(-sin, 0, -cos);

  body.updateMatrixWorld(true);
  const q = new THREE.Quaternion();
  body.getWorldQuaternion(q);
  const originWorld = body.localToWorld(new THREE.Vector3(0, yLocal, 0));
  const dirWorld = dirLocal.clone().applyQuaternion(q).normalize();

  const raycaster = new THREE.Raycaster(originWorld, dirWorld, 0, 1e3);
  const hits = raycaster.intersectObject(body, false);
  if (!hits.length) return null;

  const normalMatrix = new THREE.Matrix3().getNormalMatrix(body.matrixWorld);

  // Hộp chiếu có thể bắt mặt trong trước nếu mesh rỗng; lấy điểm xa nhất theo
  // hướng chiếu để đảm bảo là mặt NGOÀI.
  let outer = hits[hits.length - 1];
  let best = -Infinity;
  for (const h of hits) {
    const d = h.point.clone().sub(originWorld).dot(dirWorld);
    if (d > best) { best = d; outer = h; }
  }

  const r = Math.hypot(outer.point.x - originWorld.x, outer.point.z - originWorld.z);
  if (!(r > 1e-4)) return null;

  const normalOut = outer.face
    ? outer.face.normal.clone().applyMatrix3(normalMatrix).normalize()
    : dirWorld.clone();

  return {
    position: outer.point.clone().addScaledVector(normalOut, DECAL_NUDGE),
    normal: normalOut,
    r,
  };
}

/**
 * @param {THREE.Mesh} body thân gốm đã ở world space
 * @param {object} opts cùng tham số với `createDecalCanvases`
 * @param {object} [extras]
 * @param {number} [extras.shiftY=0] dịch dọc toàn bộ decal
 * @param {(img:HTMLImageElement)=>void} [extras.onImageLoaded] báo khi ảnh decal vừa tải xong
 * @returns {THREE.Mesh[]} các mesh decal vừa tạo
 */
export function attachCeramicDecals(body, opts, extras = {}) {
  if (!body || !body.isMesh) return [];
  // `DecalGeometry` đọc `body.matrixWorld` để đưa đỉnh về world space. Nếu ma
  // trận đó chưa được cập nhật (mesh vừa thêm vào group, hoặc group vừa xoay
  // bằng animate loop) thì hộp chiếu lệch khỏi bề mặt thật. Cập nhật cưỡng bức
  // trước khi chiếu.
  body.updateMatrixWorld(true);
  const { shiftY = 0, onImageLoaded } = extras;
  const profile = opts.latheProfile;
  const surface = opts.surface || {};
  const decals = createDecalCanvases({
    ...opts,
    onImageLoaded: onImageLoaded
      ? (img) => onImageLoaded(img)
      : opts.onImageLoaded,
  });

  const meshes = [];
  for (const decal of decals) {
    const placement = computeDecalPlacement(
      opts.modelType,
      profile,
      decal.cx,
      decal.cy,
      opts.width || 1024,
      opts.height || 1024,
      decal.footprintW,
      decal.footprintH
    );

    const normal = new THREE.Vector3(...placement.normal);
    let position = new THREE.Vector3(
      placement.position[0],
      placement.position[1] + shiftY,
      placement.position[2]
    ).addScaledVector(normal, DECAL_NUDGE);

    let size = new THREE.Vector3(...placement.size);

    // Phôi GLB (dựng từ ảnh thật) có bán kính THẬT khác profile lý thuyết mà
    // `computeDecalPlacement` dùng. Hộp chiếu đặt theo profile lý thuyết sẽ nằm
    // ngoài thân thật → không cắt được tam giác nào → decal biến mất. Chiếu tia
    // vào chính mesh để tìm bề mặt thật rồi dời hộp chiếu tới đó.
    const u = decal.cx / (opts.width || 1024);
    const phi = ((u % 1) + 1) % 1 * Math.PI * 2;
    const vNorm = Math.max(0, Math.min(1, 1 - decal.cy / (opts.height || 1024)));
    const surfaceHit = raycastSurface(body, vNorm, phi);
    if (surfaceHit) {
      const n = surfaceHit.normal.clone();
      // Giữ shiftY: profile lý thuyết và mesh GLB có gốc Y khác nhau, nên dời
      // hộp theo đúng chênh lệch đã dùng cho phôi tham số.
      position.copy(surfaceHit.position);
      position.y += shiftY;

      // Co giãn theo bán kính THẬT/bán kính lý thuyết để họa tiết không bị phóng
      // to khi mesh GLB nhỏ hơn profile (hoặc ngược lại).
      const rTheory = placement.r > 1e-6 ? placement.r : surfaceHit.r;
      const scaleR = surfaceHit.r / rTheory;
      if (Number.isFinite(scaleR) && scaleR > 0) {
        size = new THREE.Vector3(
          size.x * scaleR,
          size.y,
          Math.max(0.05, size.z * Math.min(1.2, Math.max(0.4, scaleR)))
        );
      }

      placement.normalOverride = [n.x, n.y, n.z];
    }

    const finalNormal = placement.normalOverride
      ? new THREE.Vector3(...placement.normalOverride)
      : normal;

    const orientation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      finalNormal
    );

    let geometry;
    try {
      geometry = new DecalGeometry(body, position, orientation, size);
    } catch (err) {
      // Không nuốt im lặng: trước đây `catch (_)` làm decal biến mất mà không
      // để lại dấu vết nào, nên phải thêm chẩn đoán mới biết vì sao.
      if (extras.onDiagnostic) {
        extras.onDiagnostic({ stage: 'DecalGeometry', kind: decal.kind, error: String(err?.message || err) });
      }
      continue;
    }
    if (!geometry.attributes.position || geometry.attributes.position.count === 0) {
      if (extras.onDiagnostic) {
        extras.onDiagnostic({
          stage: 'empty-geometry',
          kind: decal.kind,
          position: position.toArray(),
          size: size.toArray(),
          bodyWorldRadius: new THREE.Box3().setFromObject(body).getBoundingSphere(new THREE.Sphere()).radius,
        });
      }
      continue;
    }

    // Hộp chiếu sâu hơn bề dày thành sẽ sinh thêm hình trên MẶT TRONG lòng gốm;
    // nhìn qua miệng thành một mảng tối. Chỉ giữ mặt hướng ra ngoài.
    // Lọc TRƯỚC khi đưa về local space, vì phép lọc so với pháp tuyến world.
    cullInwardFaces(geometry, finalNormal);
    if (!geometry.attributes.position || geometry.attributes.position.count === 0) {
      if (extras.onDiagnostic) {
        extras.onDiagnostic({ stage: 'culled-away', kind: decal.kind, normal: finalNormal.toArray(), trisBefore: 0 });
      }
      geometry.dispose();
      continue;
    }

    // `DecalGeometry` xuất đỉnh ở WORLD SPACE, nhưng mesh decal được gắn làm con
    // của `body` — nên `body.matrixWorld` (scale của rotationGroup + góc xoay
    // hiện tại) bị áp THÊM một lần nữa. Kết quả: decal tồn tại nhưng nằm lệch
    // khỏi mặt thành, gần như vô hình — đúng triệu chứng "chọn họa tiết không
    // đổi pixel" (mesh decal 7836 tam giác mà luma chỉ nhích 0.3).
    // Đưa hình học về LOCAL SPACE của body để phép nhân của scene trả lại đúng
    // vị trí world ban đầu.
    const inverseWorld = new THREE.Matrix4().copy(body.matrixWorld).invert();
    geometry.applyMatrix4(inverseWorld);

    const texture = new THREE.CanvasTexture(decal.canvas);
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    // Decal chứa pixel ẢNH THẬT (sRGB). Nếu để colorSpace mặc định (NoColorSpace)
    // three coi đó là tuyến tính rồi mã hoá sRGB thêm một lần khi xuất ảnh, nên
    // họa tiết bị bạc màu và lệch hẳn so với tấm ảnh người dùng tải lên.
    texture.colorSpace = THREE.SRGBColorSpace;

    const material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
      roughness: surface.roughness ?? 0.2,
      metalness: 0.05,
      clearcoat: surface.clearcoat ?? 0.2,
      clearcoatRoughness: surface.clearcoatRoughness ?? 0.2,
      envMapIntensity: surface.envMapIntensity ?? 0.6,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `decal-${decal.kind}`;
    body.add(mesh);
    meshes.push(mesh);
  }

  return meshes;
}
