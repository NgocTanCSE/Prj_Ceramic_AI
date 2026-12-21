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
import { createCeramicTexture, createCeramicTextureCanvas } from './ceramicTextureGenerator.js';
import { attachCeramicDecals } from './ceramicDecals.js';
import {
  PROFILE_SPEC,
  buildLatheProfile,
  buildClosedProfileFromOuter,
  normalizeProfile,
  buildMugHandleGeometry as buildHandleFromProfile,
} from './ceramicProfile.js';

/**
 * Độ rộng vách nhỏ nhất của một profile khép kín, đo theo phương ngang trên
 * ~64 mức Y thuộc vùng thân (bỏ 8% sát miệng/sát đáy để tránh mặt vành phẳng
 * và mặt bàn). Trả null nếu không tìm được cặp giao điểm hợp lệ.
 */
function minWallWidth(points, samples = 64) {
  const ys = points.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanY = Math.max(1e-6, maxY - minY);

  let min = Infinity;
  for (let s = 0; s <= samples; s++) {
    const y = minY + spanY * (0.08 + 0.84 * (s / samples));
    const xs = [];
    for (let i = 0; i < points.length - 1; i++) {
      const p = points[i];
      const q = points[i + 1];
      const dy = q.y - p.y;
      if (Math.abs(dy) < 1e-12) continue;
      if ((p.y - y) * (q.y - y) > 0) continue;
      const f = (y - p.y) / dy;
      xs.push(p.x + f * (q.x - p.x));
    }
    const pos = xs.filter((x) => x > 1e-7);
    if (pos.length < 2) continue;
    const w = Math.max(...pos) - Math.min(...pos);
    if (w < min) min = w;
  }
  return Number.isFinite(min) ? min : null;
}

/**
 * Diện tích có dấu của đa giác 2D (shoelace). Âm = chiều kim đồng hồ.
 */
function signedArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

/**
 * Trích silhouette thành ngoài (bán kính LỚN NHẤT tại mỗi cao độ) từ profile
 * khép kín bất kỳ, dùng để dựng lại vách đúng chuẩn.
 * @returns {Array<{y:number,r:number}>} y ∈ [0, maxY], tăng dần
 */
function extractOuterSilhouette(points, samples = 64) {
  const ys = points.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanY = Math.max(1e-6, maxY - minY);
  const outer = [];

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const y = minY + t * spanY;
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
    outer.push({ y: y - minY, r: Math.max(1e-4, best) });
  }
  return outer;
}

/**
 * Tạo mô hình hình học Three.js chuẩn mực cho từng dáng gốm.
 *
 * @param {string} modelType — 'vase' | 'vase-narrow-neck' | 'mug' | 'bowl' | 'plate'
 * @param {Array<{x?:number,y:number,r?:number}>|null} lathePoints — profile tuỳ biến
 *   (khép kín hoặc chỉ thành ngoài; x/r = bán kính, y = cao độ)
 * @param {THREE.BufferGeometry|null} customGeometry — mesh dựng sẵn (ưu tiên cao nhất)
 * @param {object} options
 *   - profileSpace: 'raw' (mặc định) | 'normalized' — cờ TƯỜNG MINH thay cho heuristic
 *     ySpanRatio ±15% cũ. 'normalized' = Y đã đúng không gian scene, chỉ scale bán kính.
 *   - segments: số lát quanh trục (mặc định 128)
 * @returns {THREE.BufferGeometry}
 */
export function createCeramicGeometry(modelType = 'bowl', lathePoints = null, customGeometry = null, options = {}) {
  if (customGeometry && customGeometry.isBufferGeometry) {
    return customGeometry.clone();
  }

  const segments = Math.max(16, Math.floor(options.segments ?? 128));

  // Cờ không gian profile TƯỜNG MINH, không đoán theo biên độ Y.
  // Ưu tiên: options.profileSpace → metadata trên mảng → 'raw'.
  const profileSpace = options.profileSpace
    || (Array.isArray(lathePoints) ? lathePoints.profileSpace : null)
    || 'raw';

  let profile;

  if (lathePoints && Array.isArray(lathePoints) && lathePoints.length >= 4) {
    const pts = lathePoints
      .map((p) => ({
        y: Number.isFinite(p.y) ? p.y : 0,
        x: Number.isFinite(p.x) ? p.x : (Number.isFinite(p.r) ? p.r : 0),
      }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

    // Profile HỞ (một hoặc hai đầu nằm ngoài trục) = chỉ có thành ngoài
    // (silhouette / getDefaultLatheProfile) → tự khép kín để ra khối rắn:
    // thêm foot ring, thành trong và vành bo tròn.
    const isOpen = pts.length >= 4
      && (Math.abs(pts[0].x) > 1e-3 || Math.abs(pts[pts.length - 1].x) > 1e-3);

    if (isOpen) {
      const ys = pts.map((p) => p.y);
      const minY = Math.min(...ys);
      const spanY = Math.max(1e-6, Math.max(...ys) - minY);
      const maxR = Math.max(1e-6, ...pts.map((p) => p.x));
      const closed = buildClosedProfileFromOuter(
        pts.map((p) => ({ y: p.y - minY, r: p.x })),
        {
          modelType,
          height: spanY,
          maxRadius: maxR,
          samples: options.samples,
          outerSamples: options.samples,
          rimSegments: options.rimSegments,
        }
      );
      // buildClosedProfileFromOuter dựng trong [0, spanY] → trả Y về đúng gốc
      // ban đầu để cờ 'normalized' giữ nguyên không gian mà caller đã chuẩn bị.
      profile = normalizeProfile(
        closed.map((p) => ({ x: p.x, y: p.y + minY })),
        modelType,
        { profileSpace }
      );
    } else {
      // Profile KHÉP KÍN nhưng có thể đến từ nguồn cũ với vách quá mỏng / tự cắt
      // (vd. getDefaultModelProfile.vase: đáy dày ~0, thành trong cắt thành ngoài).
      // Sửa tại chỗ: nếu vách mỏng hơn ngưỡng kỹ thuật, lấy lại đúng silhouette
      // ngoài rồi dựng tiết diện khép kín chuẩn. Bán kính tại mỗi Y được giữ
      // nguyên (chỉ uniform-scale) nên decal vẫn bám đúng vị trí.
      const spec = PROFILE_SPEC[modelType] || PROFILE_SPEC.bowl;
      const maxR = Math.max(1e-6, ...pts.map((p) => p.x));
      const minWidth = minWallWidth(pts);
      const required = 0.8 * spec.thicknessRatio * maxR;

      // Rebuild khi vách quá mỏng (nguồn cũ lỗi) HOẶC profile quá thô (< 24 điểm)
      // ⇒ Lathe 128 lát vẫn ra silhouette lồi lõm nếu chỉ có 8-19 điểm.
      const tooCoarse = pts.length < 24;

      if (tooCoarse || minWidth === null || minWidth < required) {
        const ys = pts.map((p) => p.y);
        const minY = Math.min(...ys);
        const spanY = Math.max(1e-6, Math.max(...ys) - minY);
        const outer = extractOuterSilhouette(pts, Math.max(24, options.samples ?? 64));
        profile = normalizeProfile(
          buildClosedProfileFromOuter(outer, {
            modelType,
            height: spanY,
            maxRadius: maxR,
            samples: options.samples,
            rimSegments: options.rimSegments,
          }).map((p) => ({ x: p.x, y: p.y + minY })),
          modelType,
          { profileSpace }
        );
      } else {
        profile = normalizeProfile(pts, modelType, { profileSpace });
      }
    }
  } else {
    // Không có lathePoints → dựng tiết diện chuẩn từ PROFILE_SPEC.
    profile = normalizeProfile(buildLatheProfile(modelType, options), modelType, {
      profileSpace: 'raw',
    });
  }

  // Winding: tiết diện khép kín đi "thành trong lên → vành → thành ngoài xuống"
  // là chiều kim đồng hồ trong mặt (x,y). LatheGeometry giả định profile đi
  // ngược chiều kim đồng hồ thì pháp tuyến mới hướng RA NGOÀI ⇒ đảo thứ tự điểm
  // khi signed area âm (nếu không, khối bị lật pháp tuyến, shading tối/sai).
  const ordered = signedArea(profile) < 0 ? [...profile].reverse() : profile;

  const points = ordered.map((p) => new THREE.Vector2(p.x, p.y));
  const geo = new THREE.LatheGeometry(points, segments);
  geo.rotateY(Math.PI);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Quai cầm cốc — delegate sang ceramicProfile/ceramicHandle.
 * Giữ signature cũ: (modelType, profile) để không vỡ import hiện có.
 *
 * Quan trọng: profile được normalize về CÙNG không gian với thân
 * (`createCeramicGeometry`) trước khi dựng quai — nếu không quai sẽ lệch tỷ lệ
 * khi caller truyền profile thô theo cm (paramsToLathePoints).
 * `profile` có thể là {x,y} hoặc {r,y}.
 */
export function createMugHandleGeometry(modelType, profile = null, handleOptions = null) {
  if (modelType !== 'mug') return null;

  const pts = Array.isArray(profile)
    ? profile
      .map((p) => ({
        y: Number.isFinite(p?.y) ? p.y : 0,
        x: Number.isFinite(p?.x) ? p.x : (Number.isFinite(p?.r) ? p.r : 0),
      }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    : [];

  const normalized = pts.length >= 4
    ? normalizeProfile(pts, 'mug', {
      profileSpace: profile.profileSpace || 'raw',
    })
    : null;

  // Profile đến từ ảnh thật mang số đo quai trong `meta.handle` (phía + độ
  // vươn). Caller không phải nhớ truyền — quai bám đúng ảnh ở mọi đường dựng.
  const metaHandle = Array.isArray(profile) && profile.meta && profile.meta.handle
    ? profile.meta.handle
    : null;
  const options = {
    modelType: 'mug',
    ...(metaHandle || {}),
    ...(handleOptions && typeof handleOptions === 'object' ? handleOptions : {}),
  };

  return buildHandleFromProfile(normalized, options);
}

/**
 * Render 6 góc nhìn trực giao siêu nét:
 * - VIEW-01: Giữ nguyên ảnh chụp thật nguyên vẹn 100% của sản phẩm hoặc ảnh 3D
 * - VIEW-02..06: Dùng Camera trực giao Three.js chụp từ mô hình 3D mở miệng và phủ men tương ứng
 */
export function generateOrthographicViews(
  frontPhotoUrl,
  modelType = 'bowl',
  glazeColor = '#1E3A5F',
  glazeRoughness = 0.15,
  lathePoints = null,
  pattern = 'none',
  customText = '',
  glazeName = '',
  patternImage = null,
  rimStyle = 'brown'
) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(size, size);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0xfcfbf9, 1.0);
  renderer.toneMapping = THREE.ReinhardToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();

  // Lớp men TRƠN: họa tiết và chữ được dán riêng bằng decal bên dưới, giống hệt
  // Bàn Xoay 3D. Trước đây họa tiết được vẽ vào texture rồi cuộn quanh trục, nên
  // nguyên tấm ảnh (cả nền và bóng đổ) bị dán quanh miệng và hiện thành mảng đen.
  const glazeTexture = createCeramicTexture({
    glazeColor,
    glazeName,
    pattern: 'none',
    patternImage: null,
    customText: '',
    modelType,
    rimStyle,
    width: 1024,
    height: 1024,
  });

  // Vật liệu gốm men — trung tính màu, giảm clearcoat/envMap để màu men chính xác
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffffff),
    map: glazeTexture,
    roughness: glazeRoughness,
    metalness: 0.02,
    clearcoat: 0.2,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.1,
    side: THREE.DoubleSide,
  });

  const geometry = createCeramicGeometry(modelType, lathePoints);
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);

  // Họa tiết + chữ: cùng cơ chế decal với Bàn Xoay 3D.
  const decalMeshes = attachCeramicDecals(mesh, {
    glazeColor,
    glazeName,
    pattern,
    patternImage,
    customText,
    rimStyle,
    modelType,
    width: 1024,
    height: 1024,
    latheProfile: lathePoints,
    surface: {
      roughness: glazeRoughness,
      clearcoat: 0.2,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.1,
    },
  });

  // Đối với cốc (mug): thêm quai cầm 3D. Nếu profile đến từ ảnh thật, `meta.handle`
  // mang số đo quai (phía, độ vươn, độ dày ống, khoảng cao) để dựng quai KHỚP ảnh
  // thay vì quai mẫu generic mảnh ~0.075R.
  let handleMesh = null;
  if (modelType === 'mug') {
    const handleMeta = lathePoints && lathePoints.meta && lathePoints.meta.handle;
    const handleGeo = createMugHandleGeometry(modelType, lathePoints, handleMeta || null);
    const handleCanvas = createCeramicTextureCanvas({
      glazeColor,
      glazeName,
      pattern: 'none',
      patternImage: null,
      customText: '',
      rimStyle: 'none',
      modelType: 'mug',
      width: 512,
      height: 512,
    });
    const handleTexture = new THREE.CanvasTexture(handleCanvas);
    handleTexture.wrapS = THREE.RepeatWrapping;
    handleTexture.wrapT = THREE.ClampToEdgeWrapping;
    const handleMat = material.clone();
    handleMat.map = handleTexture;
    handleMesh = new THREE.Mesh(handleGeo, handleMat);
    scene.add(handleMesh);
  }

  // Ánh sáng Studio trung tính (color-accurate) — đồng bộ với CeramicCanvas3D
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
  keyLight.position.set(4, 5, 4);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xffffff, 0.7);
  fillLight.position.set(-4, 3, -2);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xffffff, 0.6);
  rimLight.position.set(0, -3, -4);
  scene.add(rimLight);

  const frustumSize = modelType === 'plate' ? 4.2 : 3.3;
  const camera = new THREE.OrthographicCamera(
    -frustumSize / 2, frustumSize / 2,
    frustumSize / 2, -frustumSize / 2,
    0.1, 20
  );

  const topViewLabel = modelType === 'mug'
    ? 'Nhìn Trên Miệng Cốc'
    : (modelType === 'vase' || modelType === 'vase-narrow-neck'
        ? 'Nhìn Trên Miệng Bình'
        : (modelType === 'plate' ? 'Nhìn Trên Lòng Đĩa' : 'Nhìn Trên Lòng Bát'));

  const configs = [
    {
      id: 'front',
      name: 'Chính Diện (Front)',
      shortName: 'Chính diện (0°)',
      code: 'VIEW-01',
      pos: [0, 0, 5],
      up: [0, 1, 0],
      axis: 'Tọa Độ Vật Thể (0°, Y=0)',
      desc: 'Hình chiếu chính diện 0°: Chiều đứng tiêu chuẩn kỹ thuật',
    },
    {
      id: 'back',
      name: 'Mặt Sau (Back)',
      shortName: 'Mặt sau (180°)',
      code: 'VIEW-02',
      pos: [0, 0, -5],
      up: [0, 1, 0],
      axis: 'Tọa Độ Vật Thể (180°, Y=0)',
      desc: 'Hình chiếu lưng đối xứng qua trục quay thẳng đứng tại cao độ Y=0',
    },
    {
      id: 'left',
      name: 'Cạnh Trái (Left)',
      shortName: 'Cạnh trái (-90°)',
      code: 'VIEW-03',
      pos: [-5, 0, 0],
      up: [0, 1, 0],
      axis: 'Tọa Độ Vật Thể (-90°, Y=0)',
      desc: 'Hình chiếu sườn trái thành gốm tại cao độ Y=0',
    },
    {
      id: 'right',
      name: 'Cạnh Phải (Right)',
      shortName: 'Cạnh phải (+90°)',
      code: 'VIEW-04',
      pos: [5, 0, 0],
      up: [0, 1, 0],
      axis: 'Tọa Độ Vật Thể (+90°, Y=0)',
      desc: 'Hình chiếu sườn phải thành gốm tại cao độ Y=0',
    },
    {
      id: 'top',
      name: `${topViewLabel} (Top)`,
      shortName: topViewLabel,
      code: 'VIEW-05',
      pos: [0, 5, 0],
      up: [0, 0, -1],
      axis: 'Trục Chiếu Bằng Y+ (+90°)',
      desc: `Hình chiếu trực giao từ trên nhìn thẳng vào ${topViewLabel.toLowerCase()}`,
    },
    {
      id: 'bottom',
      name: 'Nhìn Dưới Chân Đế (Bottom)',
      shortName: 'Nhìn Dưới Chân Đế',
      code: 'VIEW-06',
      pos: [0, -5, 0],
      up: [0, 0, 1],
      axis: 'Trục Chiếu Đứng Y- (-90°)',
      desc: 'Hình chiếu trực giao từ chân đế tiếp xúc mặt bàn',
    },
  ];

  // Render đồng bộ 100% 6 góc nhìn từ camera trực giao 3D Studio
  const views = configs.map((cfg) => {
    camera.position.set(...cfg.pos);
    camera.up.set(...cfg.up);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    return {
      id: cfg.id,
      name: cfg.name,
      shortName: cfg.shortName,
      code: cfg.code,
      axis: cfg.axis,
      desc: cfg.desc,
      previewImg: renderer.domElement.toDataURL('image/png'),
    };
  });

  for (const decalMesh of decalMeshes) {
    if (!decalMesh.parent) continue;
    decalMesh.parent.remove(decalMesh);
    if (decalMesh.geometry) decalMesh.geometry.dispose();
    if (decalMesh.material) {
      if (decalMesh.material.map) decalMesh.material.map.dispose();
      decalMesh.material.dispose();
    }
  }

  geometry.dispose();
  if (handleMesh) {
    handleMesh.geometry.dispose();
    if (handleMesh.material) {
      if (handleMesh.material.map) handleMesh.material.map.dispose();
      handleMesh.material.dispose();
    }
  }
  material.dispose();
  glazeTexture.dispose();
  renderer.dispose();

  return views;
}

/**
 * Render 6 góc nhìn trực giao từ bất kỳ Object3D (mô hình GLB tải về từ AI)
 */
export function generateOrthographicViewsFromObject(object3D, modelType = 'bowl') {
  if (!object3D) return [];

  const width = 512;
  const height = 512;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0xfcfbf9, 1.0);
  renderer.toneMapping = THREE.ReinhardToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xfcfbf9);

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(ambientLight);
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
  keyLight.position.set(4, 5, 4);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.7);
  fillLight.position.set(-4, 3, -2);
  scene.add(fillLight);
  const rimLight = new THREE.DirectionalLight(0xffffff, 0.6);
  rimLight.position.set(0, -3, -4);
  scene.add(rimLight);

  const cloneObj = object3D.clone(true);
  scene.add(cloneObj);

  const frustumSize = 2.8;
  const camera = new THREE.OrthographicCamera(
    -frustumSize / 2, frustumSize / 2,
    frustumSize / 2, -frustumSize / 2,
    0.1, 20
  );

  const configs = [
    { id: 'front', name: 'Chính Diện (Front)', shortName: 'Chính diện (0°)', code: 'VIEW-01', pos: [0, 0, 5], up: [0, 1, 0] },
    { id: 'back', name: 'Mặt Sau (Back)', shortName: 'Mặt sau (180°)', code: 'VIEW-02', pos: [0, 0, -5], up: [0, 1, 0] },
    { id: 'left', name: 'Cạnh Trái (Left)', shortName: 'Cạnh trái (-90°)', code: 'VIEW-03', pos: [-5, 0, 0], up: [0, 1, 0] },
    { id: 'right', name: 'Cạnh Phải (Right)', shortName: 'Cạnh phải (+90°)', code: 'VIEW-04', pos: [5, 0, 0], up: [0, 1, 0] },
    { id: 'top', name: 'Nhìn Trên (Top)', shortName: 'Nhìn Trên (Top)', code: 'VIEW-05', pos: [0, 5, 0], up: [0, 0, -1] },
    { id: 'bottom', name: 'Nhìn Dưới (Bottom)', shortName: 'Nhìn Dưới (Bottom)', code: 'VIEW-06', pos: [0, -5, 0], up: [0, 0, 1] },
  ];

  const views = configs.map((cfg) => {
    camera.position.set(...cfg.pos);
    camera.up.set(...cfg.up);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    return {
      id: cfg.id,
      name: cfg.name,
      shortName: cfg.shortName,
      code: cfg.code,
      previewImg: renderer.domElement.toDataURL('image/png'),
    };
  });

  renderer.dispose();
  return views;
}

