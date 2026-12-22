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

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createCeramicTextureCanvas, createDecalCanvases, computeDecalPlacement,
  getDefaultModelProfile, imageCache,
} from '../utils/ceramicTextureGenerator';
import { createCeramicGeometry, createMugHandleGeometry } from '../utils/orthographicRenderer';
import { renderFidelityScore } from '../utils/renderFidelity';
import { createRadialShadowCanvas, createContactShadowCanvas } from '../utils/shadowCanvas';
import { attachCeramicDecals } from '../utils/ceramicDecals';
import { useDesign } from '../contexts/DesignContext';
import Icon from '../ui/Icon';

const STUDIO_BG = { r: 0xf4, g: 0xf1, b: 0xea };
const DECAL_NUDGE = 0.006;
const DEFAULT_DISTANCE = 4.6;
// Fixed framing: the camera looks at the ceramic's own centre (recomputed per
// model) instead of the world origin, so tall shapes never lose their rim.
const VIEW_ELEVATION = 0.25;
const VIEW_ELEVATION_FLAT = 0.62;
const VIEW_ELEVATION_TALL = 0.24;
// R50: ảnh mẫu chuẩn hoá mọi vật thể về cùng bề rộng tối đa trên khung vuông.
// Fit riêng từng trục (ngang/dọc) làm bình cao chiếm gần hết bề cao còn bình
// rộng bị giới hạn bề ngang → cùng một mẫu mà lúc to hơn, lúc nhỏ hơn ảnh.
// Fit theo cạnh lớn nhất trong khung vuông tham chiếu để mọi mô hình chiếm đúng
// cùng một tỉ lệ PHOTO_FILL của cạnh ngắn canvas. R50d: 0.70→0.73 — lá
// (plate-leaf) nhìn từ trên có cạnh dài dọc canvas 768×900 nên maxRatio =
// PHOTO_FILL·768/900; 0.70 chỉ đạt 0.579 (<0.58), 0.73 cho 0.60 và vase vẫn
// 0.76–0.79 trong [0.62,0.82].
const PHOTO_FILL = 0.73;
// R46: ảnh sản phẩm chụp bằng lens dài (gần trực giao: mọi độ cao cùng góc nâng).
// PerspectiveCamera FOV 38° ở khoảng cách vừa khung đặt camera ngang đúng cao
// độ miệng bình cao (H/D≈1.93) → miệng bị nhìn ngang, mất ellipse miệng/lòng,
// còn đế bị nhìn chếch xuống quá rộng (bình "sai tỉ lệ", mất miệng). Giảm FOV
// xuống 8° và kéo camera xa theo tỉ lệ FOV_DISTANCE_SCALE để giữ nguyên khung
// hình nhưng phép chiếu gần trực giao như ảnh, khớp viewElevationDeg của vision.
const CAMERA_FOV = 8;
const FOV_DISTANCE_SCALE =
  Math.tan(THREE.MathUtils.degToRad(38 / 2)) /
  Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
const TEXTURE_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
  'alphaMap', 'bumpMap', 'displacementMap', 'clearcoatMap',
  'clearcoatRoughnessMap', 'sheenColorMap', 'specularMap',
];
const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

/** Chuẩn hoá góc về khoảng (-180, 180] để xoay vòng quanh thân liền mạch. */
const wrapDeg = (deg) => {
  let angle = ((Number(deg) || 0) + 180) % 360;
  if (angle <= 0) angle += 360;
  return angle - 180;
};

const isTypingTarget = (el) =>
  !!el && (TYPING_TAGS.has(el.tagName) || el.isContentEditable === true);

const transformKey = (t) =>
  t ? [t.yPercent, t.rotationAngle, t.scale, t.fontSize, t.rotation, t.placement].join('|') : '';

export function disposeMaterial(material, { disposeTextures = true } = {}) {
  if (!material) return;
  const mats = Array.isArray(material) ? material : [material];
  for (const mat of mats) {
    if (!mat) continue;
    if (disposeTextures) {
      for (const key of TEXTURE_KEYS) {
        const tex = mat[key];
        if (tex && typeof tex.dispose === 'function') tex.dispose();
      }
    }
    if (typeof mat.dispose === 'function') mat.dispose();
  }
}

export function disposeObject3D(root, { disposeTextures = true } = {}) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') obj.geometry.dispose();
    if (obj.material) disposeMaterial(obj.material, { disposeTextures });
  });
}

/**
 * Sample every mesh under `root` into `referenceGroup`'s local space, applying
 * each mesh's full world matrix (model normalization + child transforms) and
 * then removing the reference group's own rotation/scale. This is the space the
 * orbit controls frame against before applying `modelScale`.
 */
function collectFramePoints(root, referenceGroup, maxSamplesPerMesh = 1800) {
  const points = [];
  const box = new THREE.Box3();
  if (!root || !referenceGroup) return { points, box };
  referenceGroup.updateMatrixWorld(true);
  root.updateMatrixWorld(true);
  const invGroup = new THREE.Matrix4().copy(referenceGroup.matrixWorld).invert();
  const toGroupLocal = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  const dirs = [];
  for (let i = 0; i < 16; i += 1) {
    const angle = (i / 16) * Math.PI * 2;
    dirs.push([Math.cos(angle), Math.sin(angle)]);
  }
  root.traverse((child) => {
    if (!child.isMesh) return;
    const pos = child.geometry?.attributes?.position;
    if (!pos || !pos.count) return;
    toGroupLocal.multiplyMatrices(invGroup, child.matrixWorld);
    const stride = Math.max(1, Math.floor(pos.count / maxSamplesPerMesh));
    const bestProj = new Float32Array(16).fill(-Infinity);
    const bestPoints = new Array(16).fill(null);
    let topPoint = null;
    let bottomPoint = null;
    let topY = -Infinity;
    let bottomY = Infinity;
    for (let i = 0; i < pos.count; i += 1) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(toGroupLocal);
      box.expandByPoint(vertex);
      if (vertex.y > topY) { topY = vertex.y; topPoint = vertex.clone(); }
      if (vertex.y < bottomY) { bottomY = vertex.y; bottomPoint = vertex.clone(); }
      for (let d = 0; d < 16; d += 1) {
        const proj = vertex.x * dirs[d][0] + vertex.z * dirs[d][1];
        if (proj > bestProj[d]) {
          bestProj[d] = proj;
          bestPoints[d] = vertex.clone();
        }
      }
      if (i % stride === 0) points.push(vertex.clone());
    }
    for (let d = 0; d < 16; d += 1) {
      if (bestPoints[d]) points.push(bestPoints[d]);
    }
    if (topPoint) points.push(topPoint);
    if (bottomPoint) points.push(bottomPoint);
  });
  return { points, box };
}

function boxAndSphereFromPoints(points, exactBox = null) {
  if (!points || !points.length) {
    return {
      box: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
      centre: new THREE.Vector3(0, 0, 0),
      radius: 1.5,
      points: [],
    };
  }
  const box = exactBox && !exactBox.isEmpty() ? exactBox : new THREE.Box3().setFromPoints(points);
  const centre = box.getCenter(new THREE.Vector3());
  let radiusSq = 0;
  for (let i = 0; i < points.length; i += 1) {
    radiusSq = Math.max(radiusSq, points[i].distanceToSquared(centre));
  }
  return { box, centre, radius: Math.max(1e-4, Math.sqrt(radiusSq)), points };
}

/** Bảng men → thông số PBR. Roughness thấp ⇒ clearcoat cao (ánh men bóng). */
export function computeGlazeSurface(glazeRoughness = 0.18) {
  const roughness = clamp(Number.isFinite(glazeRoughness) ? glazeRoughness : 0.18, 0, 1);
  const gloss = clamp((0.55 - roughness) / 0.5, 0, 1);
  return {
    gloss,
    roughness,
    clearcoat: gloss,
    clearcoatRoughness: 0.06 + roughness * 0.55,
    envMapIntensity: 0.45 + 0.25 * gloss,
  };
}

/**
 * R50: surface cho GLB ảnh chụp — texture đã nướng sẵn sáng/bóng thật. Trước
 * đây ép clearcoat 0.8 + clearcoatRoughness 0.14 + envMapIntensity 0.65 +
 * sheen 0.15 như men bóng parametric → render trắng đục, nhìn như nhựa ướt
 * ("lớp men bị lỗi"). Giữ lớp phủ nhẹ, bóng mờ hơn, sheen gần như tắt.
 * R50d: mặt phẳng nằm ngang (đĩa lá nhìn từ trên) hứng trọn phản xạ môi
 * trường RoomEnvironment → mặt trong bị bạc trắng 218/255 dù texture 109.
 * Hạ clearcoat/env (env 0.10–0.15 như orthographicRenderer) để texture ảnh
 * thật hiện rõ trên cả mặt phẳng.
 *
 * R50d-A (đo trên plate-001, xem rule.md): nguyên nhân là phản xạ IBL gương
 * của trần sáng trên men phẳng roughness 0.15 — tắt environment đổi pixel
 * 217→17 (direct light gần như không đóng góp), specularIntensity=0 hết bạc
 * ([133,175,209]), còn clearcoat=0 / envMapIntensity=0 / sheen=0 không đổi
 * pixel (three r173 dùng scene.environmentIntensity khi material.envMap null,
 * bỏ qua envMapIntensity). Giữ nguyên roughness để slider độ bóng vẫn ghi
 * đúng 0.05–0.55; giảm specularIntensity (F0 lớp dielectric) cho men ảnh:
 * gloss 0.8 (roughness 0.15) → 0.10, giảm dần đều về 1.0 ở gloss 0
 * (roughness ≥0.55, mẫu chạm khắc 0.5–0.6 giữ nguyên như cũ). Fresnel ở góc
 * xiên vẫn giữ highlight men ở viền.
 */
export function computePhotoGlazeSurface(bakedRoughness = 0.15) {
  const roughness = clamp(
    Number.isFinite(bakedRoughness) ? bakedRoughness : 0.15, 0, 1
  );
  const gloss = clamp((0.55 - roughness) / 0.5, 0, 1);
  return {
    gloss,
    roughness,
    specularIntensity: clamp(1 - 1.125 * gloss, 0.05, 1),
    clearcoat: 0.10 * gloss,
    clearcoatRoughness: 0.30 + roughness * 0.45,
    envMapIntensity: 0.10 + 0.05 * gloss,
    sheen: 0.01 * gloss,
  };
}

export function computePhotoSurface() {
  return {
    roughness: 0.32,
    clearcoat: 0.10,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.22,
    sheen: 0,
  };
}

/**
 * Nâng material của GLB lên `MeshPhysicalMaterial`.
 *
 * GLTFLoader sinh `MeshStandardMaterial` cho vật liệu PBR thường. Loại này
 * KHÔNG có `clearcoat`/`sheen` — gán `mat.clearcoat = 0.8` chỉ tạo một property
 * chết, shader bỏ qua. Đo thực tế: kéo "Độ bóng men" 0.05 → 0.55 ghi đúng
 * `roughness` 0.15 → 0.55 vào material, nhưng ảnh chụp hai đầu gần như trùng
 * nhau vì độ bóng gốm chủ yếu đến từ clearcoat (đã bị bỏ qua).
 *
 * Chuyển sang `MeshPhysicalMaterial` để slider độ bóng thật sự tác động.
 */
export function upgradeToPhysicalMaterial(material) {
  if (!material || material.isMeshPhysicalMaterial) return material;
  // KHÔNG dùng `MeshPhysicalMaterial.prototype.copy`: nó đọc `source.clearcoat`,
  // `source.sheenColor`, `source.iridescence...` — những trường `MeshStandard`
  // không có, nên `undefined`/`sheenColor.copy(undefined)` làm mất cả `map` lẫn
  // ném lỗi. Chép tường minh các trường thực sự dùng.
  const up = new THREE.MeshPhysicalMaterial();
  up.name = material.name;
  up.userData = material.userData || {};
  if (material.color) up.color.copy(material.color);
  up.map = material.map || null;
  up.aoMap = material.aoMap || null;
  up.aoMapIntensity = material.aoMapIntensity ?? 1;
  up.lightMap = material.lightMap || null;
  up.lightMapIntensity = material.lightMapIntensity ?? 1;
  up.emissive && material.emissive && up.emissive.copy(material.emissive);
  up.emissiveMap = material.emissiveMap || null;
  up.emissiveIntensity = material.emissiveIntensity ?? 1;
  up.normalMap = material.normalMap || null;
  up.normalMapType = material.normalMapType ?? THREE.TangentSpaceNormalMap;
  if (material.normalScale && up.normalScale) up.normalScale.copy(material.normalScale);
  up.bumpMap = material.bumpMap || null;
  up.bumpScale = material.bumpScale ?? 1;
  up.roughnessMap = material.roughnessMap || null;
  up.metalnessMap = material.metalnessMap || null;
  up.alphaMap = material.alphaMap || null;
  up.displacementMap = material.displacementMap || null;
  up.displacementScale = material.displacementScale ?? 1;
  up.displacementBias = material.displacementBias ?? 0;
  up.normalMapType = material.normalMapType ?? THREE.TangentSpaceNormalMap;
  up.roughness = material.roughness ?? 1;
  up.metalness = material.metalness ?? 0;
  up.specularIntensity = Number.isFinite(material.specularIntensity)
    ? material.specularIntensity
    : 1.0;
  up.envMap = material.envMap || null;
  up.envMapIntensity = material.envMapIntensity ?? 1;
  up.transparent = material.transparent;
  up.opacity = material.opacity ?? 1;
  up.alphaTest = material.alphaTest ?? 0;
  up.side = material.side;
  up.shadowSide = material.shadowSide;
  up.depthTest = material.depthTest;
  up.depthWrite = material.depthWrite;
  up.vertexColors = material.vertexColors;
  up.flatShading = material.flatShading;
  up.fog = material.fog;
  up.toneMapped = material.toneMapped;

  // Mặc định men gốm: có clearcoat (lớp men bóng) nhưng chưa bật sheen.
  up.clearcoat = 0;
  up.clearcoatRoughness = 0.2;
  up.ior = 1.45;
  up.sheen = 0;
  up.needsUpdate = true;
  return up;
}

/**
 * Nâng mọi material trên một cây cảnh (GLB) lên `MeshPhysicalMaterial`.
 * Trả về `true` nếu có thay đổi (để biết có cần `needsUpdate` ở mesh không).
 */
export function upgradeModelMaterials(root) {
  let changed = false;
  if (!root || typeof root.traverse !== 'function') return changed;
  root.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const isArray = Array.isArray(child.material);
    const mats = isArray ? child.material : [child.material];
    let any = false;
    const next = mats.map((m) => {
      const u = upgradeToPhysicalMaterial(m);
      if (u !== m) any = true;
      return u;
    });
    if (any) {
      child.material = isArray ? next : next[0];
      changed = true;
    }
  });
  return changed;
}


/**
 * S4: Tô lại texture ẢNH THẬT của GLB theo màu men người dùng chọn.
 *
 * Giữ ĐỘ SÁNG, thay SẮC ĐỘ: L = 0.299R+0.587G+0.114B của từng pixel, rồi
 *   ra = men + (L − L_mean) · k
 * nên logo/vân/hoa văn của ảnh vẫn đọc được (tương phản được bảo toàn), chỉ đổi
 * tông màu. Thay hẳn texture bằng men phẳng thì mất hoa văn (lỗi `fd8474b` đã
 * sửa); bỏ qua men thì người dùng bấm màu mà không thấy gì (lỗi hiện tại).
 *
 * `k` < 1 khi màu men tối để chi tiết không bị cháy thành trắng, và > 1 khi men
 * sáng để chi tiết vẫn nổi trên nền sáng.
 */
export function tintPhotoCanvas(source, glazeColor, { strength = 1 } = {}) {
  if (!source) return null;
  const W = Math.max(1, source.width || source.naturalWidth || 0);
  const H = Math.max(1, source.height || source.naturalHeight || 0);
  if (!W || !H) return null;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(source, 0, 0, W, H);
  } catch (_) {
    return null;
  }

  const hex = String(glazeColor || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  const gr = parseInt(hex.slice(0, 2), 16);
  const gg = parseInt(hex.slice(2, 4), 16);
  const gb = parseInt(hex.slice(4, 6), 16);

  let data;
  try {
    data = ctx.getImageData(0, 0, W, H);
  } catch (_) {
    return null; // canvas bị nhiễm bẩn (ảnh cross-origin không CORS)
  }
  const px = data.data;

  // Trung bình độ sáng của các pixel ĐỤC, để giữ đúng độ tương phản tổng thể.
  let sum = 0;
  let count = 0;
  const lum = new Float32Array(W * H);
  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    lum[p] = l;
    if (px[i + 3] > 8) {
      sum += l;
      count++;
    }
  }
  const mean = count ? sum / count : 128;

  // Men sáng cần khuếch đại chi tiết hơn để không bị "bệt"; men tối cần nén lại
  // để không cháy trắng. 0.9–1.35 là dải đã thử: ngoài dải này hoa văn mất.
  const glazeLum = 0.299 * gr + 0.587 * gg + 0.114 * gb;
  const k = clamp(0.9 + (glazeLum / 255) * 0.45, 0.9, 1.35) * strength;

  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    if (px[i + 3] <= 0) continue;
    const delta = (lum[p] - mean) * k;
    px[i] = clamp(gr + delta, 0, 255);
    px[i + 1] = clamp(gg + delta, 0, 255);
    px[i + 2] = clamp(gb + delta, 0, 255);
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/** Môi trường PBR dùng chung (RoomEnvironment + PMREM). Trả về render target để dispose. */
export function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const target = pmrem.fromScene(room, 0.04);
  pmrem.dispose();
  disposeObject3D(room);
  room.clear?.();
  return target;
}

/**
 * Bộ điều khiển xoay/zoom dùng chung cho các khung 3D của xưởng.
 * - Pointer Events + pointer capture (drag không mất khi rê ra ngoài canvas)
 * - Inertia + damping khi thả tay
 * - Pinch zoom 2 ngón, wheel zoom, clamp theo bounding sphere
 * - Phím R (đặt lại), Space (bật/tắt xoay), Alt (kéo họa tiết/chữ)
 */
export function createStudioOrbitControls({
  domElement,
  camera,
  getGroup,
  getHitMesh,
  getDecalMeshes,
  intersectRecursive = false,
  getMode,
  getActiveElement,
  getHasPattern,
  getHasText,
  getTransform,
  onDecalTransform,
  onAltChange,
  onAutoRotateChange,
  onZoomChange,
  onSnapshot,
  rotationSpeed = 0.008,
  minPolar = -1.539,
  maxPolar = 1.539,
  autoRotateSpeed = 0.21,
  damping = 0.94,
  initialRadius = 1.5,
}) {
  // Radius and target live in the model/group's own coordinate space (before
  // the rotationGroup's modelScale). World-space values are derived from them
  // in one place, so framePoints and target can never drift apart.
  let radius = initialRadius;
  let modelScale = 1;
  let minDistance = radius * 1.6;
  let maxDistance = radius * 6;
  let distance = DEFAULT_DISTANCE * FOV_DISTANCE_SCALE;
  // Look-at point, updated by setModelRadius() to the model's own centre.
  const target = new THREE.Vector3(0, 0.05, 0);
  // Camera elevation above the horizon. The "view top / view bottom" buttons
  // orbit the camera; they must not spin the model around its own origin,
  // which used to push tall shapes out of the viewport.
  let elevation = VIEW_ELEVATION;
  let defaultElevation = VIEW_ELEVATION;
  // Sampled silhouette points of the current model, in the same model/group
  // space as `target` (after GLB normalization/child transforms, before
  // modelScale). Framing projects these instead of a bounding sphere: a sphere
  // shrinks a tall vase and a wide plate alike, and box corners over-estimate
  // a rounded body by sqrt(2).
  let framePoints = null;
  let autoRotate = true;
  let altPressed = false;
  let dragging = false;
  let dragKind = null;
  let decalDrag = null;
  let prevPointer = { x: 0, y: 0 };
  let velocity = { x: 0, y: 0 };
  let pinchSpan = 0;
  let pinchBaseDistance = 0;
  const pointers = new Map();
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pendingDecal = null;
  let decalRaf = 0;
  let hoverRaf = 0;
  let lastHoverEvent = null;
  let lastCursor = '';
  let lastMode = '';
  let disposed = false;
  const targetWorld = new THREE.Vector3();
  const fitTargetWorld = new THREE.Vector3();
  const fitSample = new THREE.Vector3();
  const fitToCamera = new THREE.Vector3();
  const fitRight = new THREE.Vector3(1, 0, 0);
  const fitUp = new THREE.Vector3();
  const fitRotation = new THREE.Quaternion();

  const syncDistanceLimits = () => {
    const scaledRadius = Math.max(1e-4, radius * modelScale);
    minDistance = scaledRadius * 1.6 * FOV_DISTANCE_SCALE;
    maxDistance = scaledRadius * 6 * FOV_DISTANCE_SCALE;
  };

  const syncTargetWorld = () => {
    targetWorld.copy(target).multiplyScalar(modelScale);
    return targetWorld;
  };

  const notifyZoom = () => {
    if (onZoomChange) onZoomChange(Math.round(((DEFAULT_DISTANCE * FOV_DISTANCE_SCALE) / distance) * 100));
  };

  const applyCameraDistance = () => {
    // Elevation is expressed relative to the distance so short and tall shapes
    // both get the same slight top-down angle.
    syncTargetWorld();
    camera.position.set(
      targetWorld.x,
      targetWorld.y + Math.sin(elevation) * distance,
      targetWorld.z + Math.cos(elevation) * distance
    );
    camera.lookAt(targetWorld);
    notifyZoom();
  };

  const setDistance = (next, force = false) => {
    const clamped = clamp(next, minDistance, maxDistance);
    if (!force && Math.abs(clamped - distance) < 5e-4) return;
    distance = clamped;
    applyCameraDistance();
  };

  const computeFitDistance = ({ sweep = false } = {}) => {
    const vFov = THREE.MathUtils.degToRad(camera.fov || 38);
    const tanV = Math.max(0.05, Math.tan(vFov / 2));
    const aspect = Math.max(0.2, camera.aspect || 1);
    const tanH = Math.max(0.05, tanV * aspect);
    // Khung vuông tham chiếu: bề ngang/dọc đều tính theo 1 thước đo pixel
    // chung (cạnh ngắn canvas) để mọi mẫu có cùng kích thước tối đa.
    const tanRef = Math.max(1e-4, tanV * Math.min(aspect, 1));

    const sinE = Math.sin(elevation);
    const cosE = Math.cos(elevation);
    fitToCamera.set(0, sinE, cosE);
    fitUp.crossVectors(fitToCamera, fitRight).normalize();
    fitTargetWorld.copy(target).multiplyScalar(modelScale);
    const group = getGroup ? getGroup() : null;
    if (group) fitRotation.copy(group.quaternion);
    else fitRotation.identity();

    let needed = 0;
    if (framePoints && framePoints.length) {
      if (sweep) {
        // One-shot fit that is safe for every yaw around the vertical axis:
        // sweep the real silhouette over a full turn (the cylindrical
        // envelope of max horizontal radius). Never called per animation frame.
        const yawSteps = 72;
        const tx = fitTargetWorld.x;
        const ty = fitTargetWorld.y;
        const tz = fitTargetWorld.z;
        for (let s = 0; s < yawSteps; s += 1) {
          const angle = (s / yawSteps) * Math.PI * 2;
          const ca = Math.cos(angle);
          const sa = Math.sin(angle);
          for (let i = 0; i < framePoints.length; i += 1) {
            const p = framePoints[i];
            const px = p.x * modelScale;
            const py = p.y * modelScale;
            const pz = p.z * modelScale;
            const sx = px * ca + pz * sa - tx;
            const sy = py - ty;
            const sz = -px * sa + pz * ca - tz;
            const depth = sy * sinE + sz * cosE;
            const lateralX = Math.abs(sx);
            const lateralY = Math.abs(sy * cosE - sz * sinE);
            needed = Math.max(
              needed,
              depth + Math.max(lateralX, lateralY) / (tanRef * PHOTO_FILL)
            );
          }
        }
      } else {
        for (let i = 0; i < framePoints.length; i += 1) {
          // Actual rendered point: model points are scaled by the rotationGroup,
          // rotated with it, then expressed relative to the camera look-at.
          fitSample.copy(framePoints[i]).multiplyScalar(modelScale)
            .applyQuaternion(fitRotation)
            .sub(fitTargetWorld);
          const depth = fitSample.dot(fitToCamera);
          const lateralX = Math.abs(fitSample.dot(fitRight));
          const lateralY = Math.abs(fitSample.dot(fitUp));
          needed = Math.max(
            needed,
            depth + Math.max(lateralX, lateralY) / (tanRef * PHOTO_FILL)
          );
        }
      }
    } else {
      // Fallback without sampled geometry: sphere inside the tighter of the
      // two frustum half-angles (vertical and horizontal).
      const halfFov = vFov / 2;
      const halfH = Math.atan(tanH);
      const sinTight = Math.min(Math.sin(halfFov), Math.sin(halfH));
      needed = (radius * modelScale) / (Math.max(0.05, sinTight) * PHOTO_FILL);
    }
    if (!Number.isFinite(needed) || needed <= 0) {
      needed = (radius * modelScale)
        / (Math.max(0.05, Math.sin(vFov / 2)) * PHOTO_FILL);
    }
    return needed;
  };

  const setAutoRotate = (value, notify = true) => {
    autoRotate = !!value;
    if (value) {
      velocity = { x: 0, y: 0 };
    }
    if (notify && onAutoRotateChange) onAutoRotateChange(autoRotate);
  };

  const resolveDragKind = (event) => {
    const mode = getMode ? getMode() : 'orbit';
    const hasText = !!(getHasText && getHasText());
    const hasPattern = !!(getHasPattern && getHasPattern());
    if (mode === 'drag-text') return hasText ? 'text' : null;
    if (mode === 'drag-pattern') return hasPattern ? 'pattern' : null;
    if (event.altKey || altPressed) {
      if (hasText && hasPattern) {
        return (getActiveElement && getActiveElement()) === 'text' ? 'text' : 'pattern';
      }
      if (hasText) return 'text';
      if (hasPattern) return 'pattern';
    }
    return null;
  };

  const flushDecal = () => {
    decalRaf = 0;
    const queued = pendingDecal;
    pendingDecal = null;
    if (!queued || disposed) return;
    const current = (getTransform && getTransform(queued.kind)) || {};
    const changed =
      Math.abs((current.yPercent ?? 0) - queued.next.yPercent) > 1e-3 ||
      Math.abs((current.rotationAngle ?? 0) - queued.next.rotationAngle) > 1e-3;
    if (!changed) return;
    if (onDecalTransform) onDecalTransform(queued.kind, queued.next);
  };

  const pointerNdc = (event) => {
    const rect = domElement.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    return rect;
  };

  /** Toạ độ (yPercent, rotationAngle) của điểm dưới con trỏ trên bề mặt thân gốm. */
  const raycastBodySurface = (event) => {
    const mesh = getHitMesh ? getHitMesh() : null;
    const group = getGroup ? getGroup() : null;
    if (!mesh || !mesh.geometry) return null;
    if (!pointerNdc(event)) return null;
    if (group) group.updateMatrixWorld(true);
    else mesh.updateMatrixWorld(true);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(mesh, intersectRecursive);
    if (!hits.length) return null;

    // Suy vị trí từ CHÍNH ĐIỂM CHẠM (toạ độ local của mesh + góc quanh trục
    // trong không gian group), không dùng uv: phôi tham số và GLB từ ảnh có
    // hướng trục v khác nhau (GLB bị ngược dọc) nên uv làm kéo bị đảo chiều.
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box) return null;

    const worldPoint = hits[0].point;
    const localPoint = mesh.worldToLocal(worldPoint.clone());
    const spanY = Math.max(1e-6, box.max.y - box.min.y);
    const yPercent = clamp((1 - (localPoint.y - box.min.y) / spanY) * 100, 0, 100);

    const groupPoint = group ? group.worldToLocal(worldPoint.clone()) : worldPoint.clone();
    const rotationAngle = wrapDeg((Math.atan2(groupPoint.x, groupPoint.z) * 180) / Math.PI);
    return { yPercent, rotationAngle };
  };

  /** Kiểm tra con trỏ có đang chạm vào decal họa văn/chữ hay không. */
  const raycastDecalMesh = (event, expectedKind) => {
    const meshes = getDecalMeshes ? getDecalMeshes() : null;
    if (!meshes || !meshes.length) return null;
    const candidates = meshes.filter((m) => (
      expectedKind === 'text' ? m.name === 'decal-text' : m.name !== 'decal-text'
    ));
    if (!candidates.length) return null;
    const group = getGroup ? getGroup() : null;
    if (!pointerNdc(event)) return null;
    if (group) group.updateMatrixWorld(true);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(candidates, false);
    if (!hits.length) return null;
    const name = hits[0].object && hits[0].object.name;
    return name === 'decal-text' ? 'text' : 'pattern';
  };

  const queueDecalTransform = (kind, next) => {
    pendingDecal = { kind, next };
    if (!decalRaf) decalRaf = requestAnimationFrame(flushDecal);
  };

  /**
   * Kéo tương đối theo bề mặt: cộng phần dịch chuyển của con trỏ vào vị trí
   * hiện tại thay vì đặt tâm decal trùng toạ độ con trỏ. Bản cũ nhảy họa văn/
   * chữ về ngay dưới con trỏ khi vừa nhấn chuột nên gần như không thể căn chỉnh.
   */
  const applyDecalDelta = (event, kind, hit) => {
    if (!decalDrag) return;
    const rect = domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    let deltaAngle = 0;
    let deltaY = 0;
    if (hit && decalDrag.lastHit) {
      deltaAngle = wrapDeg(hit.rotationAngle - decalDrag.lastHit.rotationAngle);
      deltaY = hit.yPercent - decalDrag.lastHit.yPercent;
    } else {
      const dx = event.clientX - prevPointer.x;
      const dy = event.clientY - prevPointer.y;
      if (!dx && !dy) return;
      deltaAngle = (dx / rect.width) * 360 * 1.1;
      deltaY = (dy / rect.height) * 100 * 0.9;
    }
    decalDrag.lastHit = hit || null;

    decalDrag.rotationAngle = wrapDeg(decalDrag.rotationAngle + deltaAngle);
    decalDrag.yPercent = clamp(decalDrag.yPercent + deltaY, 0, 100);

    const current = (getTransform && getTransform(kind)) || {};
    const next = {
      ...current,
      yPercent: Math.round(decalDrag.yPercent),
      rotationAngle: Math.round(decalDrag.rotationAngle),
    };
    queueDecalTransform(kind, next);
  };

  const setCursor = (value) => {
    if (value === lastCursor) return;
    lastCursor = value;
    domElement.style.cursor = value;
  };

  const refreshCursor = (event) => {
    if (disposed) return;
    if (dragging) {
      setCursor('grabbing');
      return;
    }
    const mode = getMode ? getMode() : 'orbit';
    if (event && (mode === 'drag-pattern' || mode === 'drag-text')) {
      const expected = mode === 'drag-text' ? 'text' : 'pattern';
      const hitKind = raycastDecalMesh(event, expected);
      setCursor(hitKind === expected ? 'move' : 'grab');
      return;
    }
    if (altPressed || (event && event.altKey)) {
      setCursor('move');
      return;
    }
    setCursor('grab');
  };

  const scheduleCursorRefresh = (event) => {
    lastHoverEvent = event;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      refreshCursor(lastHoverEvent);
    });
  };

  const firstTwoPointers = () => {
    const it = pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    return [a, b];
  };

  const beginPinch = () => {
    const [a, b] = firstTwoPointers();
    if (!a || !b) return;
    pinchSpan = Math.hypot(a.x - b.x, a.y - b.y);
    pinchBaseDistance = distance;
  };

  const updatePinch = () => {
    const [a, b] = firstTwoPointers();
    if (!a || !b) return;
    const span = Math.hypot(a.x - b.x, a.y - b.y);
    if (span < 8 || pinchSpan < 8) return;
    setDistance(pinchBaseDistance * (pinchSpan / span));
  };

  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    try { domElement.setPointerCapture(event.pointerId); } catch (_) { /* not supported */ }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    prevPointer = { x: event.clientX, y: event.clientY };
    lastHoverEvent = event;

    if (pointers.size === 2) {
      dragging = false;
      dragKind = null;
      decalDrag = null;
      beginPinch();
      return;
    }
    if (pointers.size > 2) return;

    const mode = getMode ? getMode() : 'orbit';
    const explicitMode = mode === 'drag-pattern' || mode === 'drag-text';
    const candidateKind = event.shiftKey ? null : resolveDragKind(event);
    const surfaceHit = candidateKind ? raycastBodySurface(event) : null;

    // Ở chế độ kéo: bắt đúng vào decal mới kéo, còn lại vẫn xoay gốm như bình
    // thường. Nhờ vậy không phải bật/tắt chế độ mỗi lần muốn xoay sang mặt khác.
    // Với Alt + kéo (chế độ xoay): vẫn kéo được từ bất kỳ đâu trên thân gốm.
    let startKind = null;
    if (candidateKind) {
      if (explicitMode) {
        if (raycastDecalMesh(event, candidateKind) === candidateKind) startKind = candidateKind;
      } else if (surfaceHit) {
        startKind = candidateKind;
      }
    }

    dragging = true;
    velocity = { x: 0, y: 0 };
    setAutoRotate(false);
    setCursor('grabbing');

    if (startKind) {
      event.preventDefault();
      dragKind = startKind;
      const current = (getTransform && getTransform(startKind)) || {};
      const defaults = startKind === 'text'
        ? { yPercent: 82, rotationAngle: 0 }
        : { yPercent: 68, rotationAngle: 0 };
      decalDrag = {
        yPercent: Number.isFinite(current.yPercent) ? current.yPercent : defaults.yPercent,
        rotationAngle: Number.isFinite(current.rotationAngle) ? current.rotationAngle : defaults.rotationAngle,
        lastHit: surfaceHit,
      };
    } else {
      dragKind = null;
      decalDrag = null;
    }
  };

  const onPointerMove = (event) => {
    lastHoverEvent = event;
    if (!dragging) scheduleCursorRefresh(event);
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size >= 2) {
      updatePinch();
      return;
    }
    if (!dragging) return;

    if (dragKind) {
      const hit = raycastBodySurface(event);
      applyDecalDelta(event, dragKind, hit);
      prevPointer = { x: event.clientX, y: event.clientY };
      return;
    }

    const group = getGroup ? getGroup() : null;
    if (!group) return;
    const dx = event.clientX - prevPointer.x;
    const dy = event.clientY - prevPointer.y;
    prevPointer = { x: event.clientX, y: event.clientY };
    if (!dx && !dy) return;
    const yawChanged = dx !== 0;
    const elevationChanged = dy !== 0;
    if (yawChanged) {
      // Manual rotation only changes orientation. Zoom distance stays exactly
      // where the user left it (wheel/pinch); it must not auto-refit on orbit.
      group.rotation.y += dx * rotationSpeed;
    }
    // Kéo dọc = orbit camera (đổi elevation), KHÔNG nghiêng object: bình luôn
    // đứng, đồng nhất với các nút Chính diện/Xem miệng/Xem đáy. dy dương
    // (kéo xuống) nâng camera lên nhìn từ trên xuống như hành vi cũ.
    elevation = clamp(elevation + dy * rotationSpeed, minPolar, maxPolar);
    if (elevationChanged) applyCameraDistance();
    velocity = { y: dx * rotationSpeed, x: dy * rotationSpeed };
  };

  const endPointer = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    try { domElement.releasePointerCapture(event.pointerId); } catch (_) { /* ignore */ }
    if (pointers.size === 0) {
      dragging = false;
      dragKind = null;
      decalDrag = null;
      pinchSpan = 0;
      refreshCursor(lastHoverEvent);
      return;
    }
    if (pointers.size === 1) {
      const remaining = pointers.values().next().value;
      if (remaining) prevPointer = { x: remaining.x, y: remaining.y };
      pinchSpan = 0;
      dragging = false;
      dragKind = null;
      decalDrag = null;
      refreshCursor(lastHoverEvent);
    }
  };

  const onWheel = (event) => {
    event.preventDefault();
    // Manual zoom only: wheel/pinch change distance, nothing re-fits behind it.
    setDistance(distance * Math.exp(event.deltaY * 0.0012));
  };

  const onDblClick = () => {
    if (onSnapshot) onSnapshot();
  };

  const onPointerLeave = () => {
    lastHoverEvent = null;
    if (!dragging) setCursor('grab');
  };

  const onKeyDown = (event) => {
    if (event.key === 'Alt') {
      altPressed = true;
      refreshCursor(lastHoverEvent);
      if (onAltChange) onAltChange(true);
      return;
    }
    // Never steal Space/Enter/R from focused controls (sidebar buttons, inputs,
    // selects). Only the bare 3D canvas/background should handle shortcuts.
    const interactive = !!event.target?.closest?.(
      'button, a, select, textarea, input, [role="button"], [contenteditable="true"]'
    );
    if (interactive || isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
    if (event.code === 'Space') {
      event.preventDefault();
      api.toggleAutoRotate();
      return;
    }
    if (event.key === 'r' || event.key === 'R') {
      api.reset();
    }
  };

  const onKeyUp = (event) => {
    if (event.key === 'Alt') {
      altPressed = false;
      refreshCursor(lastHoverEvent);
      if (onAltChange) onAltChange(false);
    }
  };

  const onWindowBlur = () => {
    altPressed = false;
    dragging = false;
    dragKind = null;
    decalDrag = null;
    pointers.clear();
    pinchSpan = 0;
    setCursor('grab');
    if (onAltChange) onAltChange(false);
  };

  const api = {
    update(dt) {
      if (disposed) return;
      const group = getGroup ? getGroup() : null;
      if (!group) return;
      const mode = getMode ? getMode() : 'orbit';
      if (mode !== lastMode) {
        lastMode = mode;
        refreshCursor(lastHoverEvent);
      }
      const step = clamp(Number.isFinite(dt) ? dt : 0.016, 0.0005, 0.05);
      const frames = step * 60;

      // Auto-rotate must NOT move the camera/zoom: framing is a single
      // all-yaw safe fit, so the zoom % and toolbar stay perfectly still.
      if (autoRotate) group.rotation.y += autoRotateSpeed * step;

      if (!dragging && (velocity.y !== 0 || velocity.x !== 0)) {
        if (velocity.y !== 0) group.rotation.y += velocity.y * frames;
        // Quán tính dọc tiếp tục orbit camera thay vì xoay object quanh trục X.
        if (velocity.x !== 0) {
          elevation = clamp(elevation + velocity.x * frames, minPolar, maxPolar);
          applyCameraDistance();
        }
        const decay = Math.pow(damping, frames);
        velocity.y *= decay;
        velocity.x *= decay;
        if (Math.abs(velocity.y) < 0.0002) velocity.y = 0;
        if (Math.abs(velocity.x) < 0.0002) velocity.x = 0;
      }
    },
    /** Explicit user action ("Vừa khung"): fit the current model once. */
    fit() {
      setDistance(computeFitDistance({ sweep: autoRotate }), true);
    },
    /** Orbit the camera to a given elevation without changing zoom. */
    setElevation(next) {
      if (!Number.isFinite(next)) return;
      elevation = clamp(next, minPolar, maxPolar);
      applyCameraDistance();
    },
    getElevation: () => elevation,
    reset() {
      const group = getGroup ? getGroup() : null;
      if (group) group.rotation.set(0, 0, 0);
      dragging = false;
      dragKind = null;
      velocity = { x: 0, y: 0 };
      elevation = defaultElevation;
      // Reset the view angle only; zoom distance remains manual.
      applyCameraDistance();
    },
    setAutoRotate,
    getAutoRotate: () => autoRotate,
    toggleAutoRotate() {
      // Spin state only; do not touch camera distance.
      setAutoRotate(!autoRotate);
    },
    /**
     * Update the framing. `value` is the bounding-sphere radius (orbit limits
     * and fallback), `centre` the model centre in the model/group space,
     * `geometry` (local geometry) or `framePoints` (already transformed to the
     * model/group space) define the exact silhouette.
     */
    setModelRadius(value, centre = null, { fit = false, geometry = null, framePoints: nextFramePoints = null } = {}) {
      if (!Number.isFinite(value) || value <= 0) return;
      radius = value;
      syncDistanceLimits();
      if (centre) {
        target.set(centre.x || 0, centre.y || 0, centre.z || 0);
      }
      // Only replace the silhouette samples when a geometry/framePoints is
      // supplied; the slider/reset paths call this without one and must not
      // forget them.
      if (nextFramePoints && nextFramePoints.length) {
        this.setFramePoints(nextFramePoints);
        elevation = defaultElevation;
      } else if (geometry) {
        this.setFrameGeometry(geometry);
        elevation = defaultElevation;
      }
      // Callers pass `fit` when the body changed. Resizing the same body must
      // NOT re-fit, otherwise the size slider would look like it does nothing.
      if (fit) {
        setDistance(computeFitDistance({ sweep: autoRotate }), true);
      } else {
        applyCameraDistance();
      }
    },
    fitDistance(options) {
      return computeFitDistance(options);
    },
    /**
     * Tell the framing that the model is now rendered at `factor`× its own
     * size. Storing the factor (instead of scaling the samples in place) keeps
     * it idempotent, so scaling 2× then back to 1× frames correctly again.
     */
    setModelScale(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      modelScale = factor;
      syncDistanceLimits();
      applyCameraDistance();
    },
    /**
     * Give the framing the model's own vertices for a pixel-tight fit.
     * Pass every geometry that belongs to the body (e.g. body + handle) so the
     * frame covers the whole silhouette instead of clipping the attachment.
     * Entries can be BufferGeometry (already in group space) or
     * `{ geometry, matrix }` for transformed vertex sources.
     */
    measureElevationDeg: () => (elevation * 180) / Math.PI,
    setFramePoints(nextPoints) {
      const points = nextPoints && nextPoints.length
        ? nextPoints.map((p) => new THREE.Vector3(p.x, p.y, p.z))
        : [];
      framePoints = points.length ? points : null;
      if (points.length) {
        let minY = Infinity;
        let maxY = -Infinity;
        let maxHalf = 1e-6;
        for (const p of points) {
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
          maxHalf = Math.max(maxHalf, Math.abs(p.x), Math.abs(p.z));
        }
        const aspect = (maxY - minY) / (2 * maxHalf);
        const t = clamp(aspect / 1.2, 0, 1);
        defaultElevation = VIEW_ELEVATION_FLAT + (VIEW_ELEVATION_TALL - VIEW_ELEVATION_FLAT) * t;
      }
    },
    setFrameGeometry(...geometries) {
      const points = [];
      for (const raw of geometries.flat()) {
        const geometry = raw && raw.isBufferGeometry ? raw : raw?.geometry;
        const pos = geometry?.attributes?.position;
        if (!pos) continue;
        const matrix = raw && !raw.isBufferGeometry ? (raw.matrixWorld || raw.matrix || null) : null;
        const stride = Math.max(1, Math.floor(pos.count / 1200));
        for (let i = 0; i < pos.count; i += stride) {
          const p = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
          if (matrix) p.applyMatrix4(matrix);
          points.push(p);
        }
      }
      this.setFramePoints(points);
    },
    /**
     * Dùng góc nâng camera ĐO TỪ ẢNH (vision trả `viewElevationDeg`) thay cho
     * hằng số đoán theo dáng. Nhờ vậy mô hình 3D nhìn đúng như ảnh 2D.
     */
    setDefaultElevation(deg) {
      if (!Number.isFinite(deg)) return;
      defaultElevation = clamp((deg * Math.PI) / 180, minPolar, maxPolar);
      elevation = defaultElevation;
      // Called while loading a new model/photo (before the user interacts):
      // frame that new model once at its measured elevation.
      setDistance(computeFitDistance({ sweep: autoRotate }), true);
    },
    stopInertia() {
      velocity = { x: 0, y: 0 };
    },
    getDistance: () => distance,
    dispose() {
      disposed = true;
      cancelAnimationFrame(decalRaf);
      cancelAnimationFrame(hoverRaf);
      decalRaf = 0;
      hoverRaf = 0;
      pendingDecal = null;
      domElement.removeEventListener('pointerdown', onPointerDown);
      domElement.removeEventListener('pointermove', onPointerMove);
      domElement.removeEventListener('pointerleave', onPointerLeave);
      domElement.removeEventListener('pointerup', endPointer);
      domElement.removeEventListener('pointercancel', endPointer);
      domElement.removeEventListener('wheel', onWheel);
      domElement.removeEventListener('dblclick', onDblClick);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    },
  };

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointermove', onPointerMove);
  domElement.addEventListener('pointerleave', onPointerLeave);
  domElement.addEventListener('pointerup', endPointer);
  domElement.addEventListener('pointercancel', endPointer);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  domElement.addEventListener('dblclick', onDblClick);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  setCursor('grab');

  applyCameraDistance();

  return api;
}

export default function CeramicCanvas3D({
  glbUrl = null,
  onModelLoaded = null,
  modelType = 'bowl',
  glazeColor = '#2A6B5C',
  glazeRoughness = 0.18,
  glazeName = 'Men Xanh Đồng Trổ',
  pattern = 'none',
  patternImage = null,
  patternTransform = null,
  onPatternTransformChange,
  rimStyle = 'brown',
  customText = '',
  textTransform = null,
  onTextTransformChange,
  customLathePoints = null,
  customGeometry = null,
  profileVersion = 0,
  modelScale = 1,
  showControls = false,
  showInteractionPill = true,
  interactionMode = null,
  onInteractionModeChange,
  onSnapshotCapture,
  sourceImage = null,
  onFidelityScore = null,
  // S3: API lệnh cho thanh công cụ bên ngoài (Xưởng). Không export ref nội bộ.
  apiRef = null,
  // S3: góc nâng camera đo từ ảnh (độ) — dùng làm góc mặc định.
  defaultElevationDeg = null,
  // S3: báo trạng thái hiển thị ra ngoài để thanh công cụ vẽ đúng.
  onRotateChange = null,
  onZoomChange = null,
  onAltChange = null,
  // S4: người dùng đã chọn men hay chưa. false = giữ men thật của ảnh.
  glazeOverride = false,
}) {
  let design = null;
  try {
    design = useDesign();
  } catch (err) {
    design = null;
  }

  const effectiveInteractionMode = interactionMode || design?.interactionMode || 'orbit';
  const setEffectivePatternTransform = onPatternTransformChange || design?.setPatternTransform;
  const setEffectiveTextTransform = onTextTransformChange || design?.setTextTransform;

  const [isRotating, setIsRotating] = useState(true);
  const [isAltPressed, setIsAltPressed] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(100);
  const zoomLevelRef = useRef(200);

  const mountRef = useRef(null);
  const sceneRef = useRef(null);
  const cameraRef = useRef(null);
  const rendererRef = useRef(null);
  const ceramicMeshRef = useRef(null);
  const handleMeshRef = useRef(null);
  const shadowMeshRef = useRef(null);
  const contactMeshRef = useRef(null);
  const rotationGroupRef = useRef(null);
  const glbModelRef = useRef(null);
  const controlsRef = useRef(null);
  const baseRadiusRef = useRef(1.5);
  const baseCentreRef = useRef(new THREE.Vector3(0, 0.05, 0));
  // Geometry of the current body. The scene effect can start before the body
  // exists, so it reads this ref to frame the model it inherits.
  const baseGeometryRef = useRef(null);
  const shiftYRef = useRef(0);
  const decalMeshesRef = useRef([]);
  // Lý do decal bị bỏ khi dựng (chỉ để chẩn đoán): trên nhánh GLB, decal hoàn
  // toàn không được tạo và `catch (_)` cũ đã nuốt mất nguyên nhân.
  const decalDiagRef = useRef([]);
  const textureCacheRef = useRef(new Map());
  const activeMapsRef = useRef({ body: null, handle: null });
  const appliedDecalSigRef = useRef(null);
  const patternCommitRef = useRef({ timer: null, pending: null });
  const textCommitRef = useRef({ timer: null, pending: null });
  const modelScaleRef = useRef(modelScale);

  const interactionModeRef = useRef(effectiveInteractionMode);
  useEffect(() => { interactionModeRef.current = effectiveInteractionMode; }, [effectiveInteractionMode]);

  const activeElementRef = useRef(design?.activeElement || 'pattern');
  useEffect(() => { activeElementRef.current = design?.activeElement || 'pattern'; }, [design?.activeElement]);

  const patternRef = useRef(pattern);
  useEffect(() => { patternRef.current = pattern; }, [pattern]);

  const patternImageRef = useRef(patternImage);
  useEffect(() => { patternImageRef.current = patternImage; }, [patternImage]);

  const patternTransformRef = useRef(patternTransform);
  useEffect(() => { patternTransformRef.current = patternTransform; }, [patternTransform]);

  const textTransformRef = useRef(textTransform);
  useEffect(() => { textTransformRef.current = textTransform; }, [textTransform]);

  const customTextRef = useRef(customText);
  useEffect(() => { customTextRef.current = customText; }, [customText]);

  const setPatternTransformRef = useRef(setEffectivePatternTransform);
  useEffect(() => { setPatternTransformRef.current = setEffectivePatternTransform; }, [setEffectivePatternTransform]);

  const setTextTransformRef = useRef(setEffectiveTextTransform);
  useEffect(() => { setTextTransformRef.current = setEffectiveTextTransform; }, [setEffectiveTextTransform]);

  const glazeColorRef = useRef(glazeColor);
  useEffect(() => { glazeColorRef.current = glazeColor; }, [glazeColor]);

  const glazeRoughnessRef = useRef(glazeRoughness);
  useEffect(() => { glazeRoughnessRef.current = glazeRoughness; }, [glazeRoughness]);

  const onModelLoadedRef = useRef(onModelLoaded);
  useEffect(() => { onModelLoadedRef.current = onModelLoaded; }, [onModelLoaded]);

  // S3: góc nâng đo từ ảnh. Giữ trong ref để callback load GLB (chạy một lần,
  // đóng kín) đọc được giá trị mới nhất mà không phải mount lại scene.
  const defaultElevationRef = useRef(
    Number.isFinite(defaultElevationDeg) ? defaultElevationDeg : null
  );
  useEffect(() => {
    defaultElevationRef.current = Number.isFinite(defaultElevationDeg) ? defaultElevationDeg : null;
  }, [defaultElevationDeg]);

  const onSnapshotRef = useRef(onSnapshotCapture);
  useEffect(() => { onSnapshotRef.current = onSnapshotCapture; }, [onSnapshotCapture]);

  const buildProfile = () => customLathePoints || getDefaultModelProfile(modelType);

  const currentDecalSignature = useCallback(
    () => [
      patternRef.current,
      patternImageRef.current,
      customTextRef.current,
      transformKey(patternTransformRef.current),
      transformKey(textTransformRef.current),
    ].join('~'),
    []
  );

  // CanvasTexture cache: mỗi tổ hợp men/dáng chỉ tạo texture một lần.
  const buildGlazeTexture = useCallback(({ rim, type, latheProfile, cacheTag }) => {
    const cache = textureCacheRef.current;
    const key = [cacheTag, glazeColor, glazeName, glazeRoughness, type, rim].join('|');
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const canvas = createCeramicTextureCanvas({
      glazeColor,
      glazeName,
      pattern: 'none',
      customText: '',
      rimStyle: rim,
      modelType: type,
      width: 1024,
      height: 1024,
      latheProfile,
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = 4;
    cache.set(key, texture);
    if (cache.size > 12) {
      const oldestKey = cache.keys().next().value;
      const old = cache.get(oldestKey);
      cache.delete(oldestKey);
      const inUse = old && (old === activeMapsRef.current.body || old === activeMapsRef.current.handle);
      if (old && old !== texture && !inUse) old.dispose();
    }
    return texture;
  }, [glazeColor, glazeName, glazeRoughness]);

  const clearDecals = useCallback(() => {
    for (const mesh of decalMeshesRef.current) {
      if (mesh.parent) mesh.parent.remove(mesh);
      disposeObject3D(mesh);
    }
    decalMeshesRef.current = [];
  }, []);

  const rebuildDecals = useCallback(() => {
    appliedDecalSigRef.current = currentDecalSignature();
    clearDecals();
    const body = ceramicMeshRef.current;
    if (!body || !body.isMesh) return;
    decalDiagRef.current = [];

    const profile = buildProfile();
    const surface = computeGlazeSurface(glazeRoughness);
    // Dùng chung một cơ chế dán decal với đường dựng 6 góc trực giao, để cả hai
    // không lệch nhau (trước đây ảnh 6 góc cuộn nguyên tấm ảnh quanh thân).
    const meshes = attachCeramicDecals(
      body,
      {
        glazeColor,
        glazeName,
        pattern: patternRef.current,
        patternImage: patternImageRef.current,
        patternTransform: patternTransformRef.current,
        rimStyle,
        customText: customTextRef.current,
        textTransform: textTransformRef.current,
        modelType,
        width: 1024,
        height: 1024,
        latheProfile: profile,
        surface,
        onImageLoaded: (img) => {
          if (patternImageRef.current) imageCache.set(patternImageRef.current, img);
          rebuildDecals();
        },
      },
      {
        shiftY: shiftYRef.current,
        onDiagnostic: (d) => {
          if (decalDiagRef.current.length < 12) decalDiagRef.current.push(d);
        },
      }
    );
    decalMeshesRef.current.push(...meshes);
  }, [clearDecals, currentDecalSignature, glazeColor, glazeRoughness, glazeName, rimStyle, modelType, customLathePoints]);

  const rebuildDecalsRef = useRef(rebuildDecals);
  useEffect(() => { rebuildDecalsRef.current = rebuildDecals; }, [rebuildDecals]);

  // S4: ảnh texture GỐC phải lưu theo MATERIAL, không theo mesh. GLTFLoader dùng
  // chung một material cho nhiều mesh, nên nếu lưu ở `child.userData` thì mesh thứ
  // hai đọc `mat.map.image` (đã bị tô) và ghi đè ảnh gốc → không thể trả lại men
  // thật của ảnh (nút "Men thật từ ảnh gốc" để lại sai lệch Δ 97).
  const bakedPhotoImagesRef = useRef(new WeakMap());

  const applyGlazeMaterials = useCallback(() => {
    const body = ceramicMeshRef.current;
    if (!body) return;
    const surface = computeGlazeSurface(glazeRoughness);
    const sheenColor = new THREE.Color(glazeColor).lerp(new THREE.Color(0xffffff), 0.08);

    const applySurface = (mat) => {
      if (!mat) return;
      mat.roughness = surface.roughness;
      mat.clearcoat = surface.clearcoat;
      mat.clearcoatRoughness = surface.clearcoatRoughness;
      mat.envMapIntensity = surface.envMapIntensity;
      mat.sheen = 0.15;
      if (mat.sheenColor) mat.sheenColor.copy(sheenColor);
      mat.needsUpdate = true;
    };

    if (glbUrl) {
      const root = glbModelRef.current || body;
      // Bảo hiểm: nếu material vẫn là MeshStandard (GLTFLoader), nâng lên
      // Physical để clearcoat/roughness do slider ghi mới có tác dụng.
      upgradeModelMaterials(root);
      root.traverse((child) => {
        if (!child.isMesh) return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (!mat) continue;
          if (mat.metalness !== undefined) mat.metalness = 0.02;
          if (mat.map) {
            // R42: GLB mang roughness + normal map ĐO TỪ ẢNH (vision nướng
            // sẵn: men bóng 0.15, chạm khắc ~0.60 + normal map). Khi người
            // dùng CHƯA ghi đè men (`glazeOverride=false`) phải tôn trọng
            // đúng men ảnh, không ép về slider 0.15 (làm mọi mẫu bóng phẳng).
            if (mat.color) mat.color.set(0xffffff);
            if (glazeOverride) {
              const photo = computePhotoGlazeSurface(surface.roughness);
              mat.roughness = photo.roughness;
              mat.specularIntensity = photo.specularIntensity;
              mat.clearcoat = photo.clearcoat;
              mat.clearcoatRoughness = photo.clearcoatRoughness;
              mat.envMapIntensity = photo.envMapIntensity;
              if (mat.sheen !== undefined) mat.sheen = photo.sheen;
            } else {
              const ud = mat.userData || (mat.userData = {});
              const bakedR = Number.isFinite(ud.bakedRoughness)
                ? ud.bakedRoughness
                : (Number.isFinite(mat.roughness) ? mat.roughness : surface.roughness);
              ud.bakedRoughness = bakedR;
              const baked = computePhotoGlazeSurface(bakedR);
              mat.roughness = baked.roughness;
              mat.specularIntensity = baked.specularIntensity;
              mat.clearcoat = baked.clearcoat;
              mat.clearcoatRoughness = baked.clearcoatRoughness;
              mat.envMapIntensity = baked.envMapIntensity;
              if (mat.sheen !== undefined) mat.sheen = baked.sheen;
            }
            // S4: nếu người dùng ĐÃ chọn men thì tô lại texture ảnh theo men đó.
            // Chưa chọn thì giữ nguyên men thật của ảnh (bảo toàn fidelity).
            const store = bakedPhotoImagesRef.current;
            let baseImage = store.get(mat) || null;
            if (!baseImage) {
              baseImage = (mat.map && mat.map.image) || null;
              if (baseImage) store.set(mat, baseImage);
            }
            if (glazeOverride && baseImage) {
              const tinted = tintPhotoCanvas(baseImage, glazeColor);
              if (tinted) {
                if (!mat.map) {
                  mat.map = new THREE.CanvasTexture(tinted);
                  mat.map.colorSpace = THREE.SRGBColorSpace;
                  mat.map.wrapS = THREE.RepeatWrapping;
                  mat.map.wrapT = THREE.ClampToEdgeWrapping;
                } else {
                  mat.map.image = tinted;
                  mat.map.needsUpdate = true;
                }
                activeMapsRef.current.body = mat.map;
              }
            } else if (baseImage && mat.map && mat.map.image !== baseImage) {
              // Trả lại men thật của ảnh khi người dùng bỏ chọn men.
              mat.map.image = baseImage;
              mat.map.needsUpdate = true;
            }
            mat.needsUpdate = true;
          } else if (mat.color) {
            mat.color.set(glazeColor);
            applySurface(mat);
          } else {
            applySurface(mat);
          }
        }
      });
    } else {
      const texture = buildGlazeTexture({
        rim: rimStyle, type: modelType, latheProfile: customLathePoints, cacheTag: 'body',
      });
      activeMapsRef.current.body = texture;
      const mats = Array.isArray(body.material) ? body.material : [body.material];
      for (const mat of mats) {
        if (!mat) continue;
        mat.map = texture;
        if (mat.color) mat.color.set(0xffffff);
        mat.metalness = 0.02;
        applySurface(mat);
      }
    }

    const handle = handleMeshRef.current;
    if (handle && handle.material) {
      const handleTexture = buildGlazeTexture({
        rim: 'none', type: 'mug', latheProfile: null, cacheTag: 'handle',
      });
      activeMapsRef.current.handle = handleTexture;
      const mat = handle.material;
      mat.map = handleTexture;
      if (mat.color) mat.color.set(0xffffff);
      mat.metalness = 0.02;
      applySurface(mat);
    }
  }, [glazeColor, glazeRoughness, buildGlazeTexture, glbUrl, modelType, customLathePoints, rimStyle, glazeOverride]);

  const applyGlazeMaterialsRef = useRef(applyGlazeMaterials);
  useEffect(() => { applyGlazeMaterialsRef.current = applyGlazeMaterials; }, [applyGlazeMaterials]);

  const clearModelGroup = useCallback(() => {
    const group = rotationGroupRef.current;
    if (!group) return;
    clearDecals();
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      // Texture men nằm trong cache dùng chung — không dispose ở đây.
      disposeObject3D(child, { disposeTextures: false });
    }
    for (const texture of textureCacheRef.current.values()) texture.dispose();
    textureCacheRef.current.clear();
    ceramicMeshRef.current = null;
    handleMeshRef.current = null;
    glbModelRef.current = null;
    activeMapsRef.current = { body: null, handle: null };
    appliedDecalSigRef.current = null;
  }, [clearDecals]);

  const buildParametricMesh = useCallback(() => {
    const group = rotationGroupRef.current;
    if (!group) return;

    const profile = buildProfile();
    // Cờ profileSpace chỉ chuyển tiếp khi profile đến từ người dùng/AI; S3 renderer
    // có thể chưa dùng tham số thứ 4 nên tuyệt đối không được vỡ nếu bị bỏ qua.
    const profileOptions = customLathePoints
      ? { profileSpace: customLathePoints.profileSpace || 'raw' }
      : undefined;
    const geometry = customGeometry && customGeometry.isBufferGeometry
      ? customGeometry.clone()
      : createCeramicGeometry(modelType, profile, null, profileOptions);
    const handleGeometry = (!customGeometry && modelType === 'mug')
      ? createMugHandleGeometry(modelType, profile)
      : null;

    geometry.computeBoundingBox();
    const shiftY = geometry.boundingBox ? -geometry.boundingBox.min.y - 1.0 : 0;
    shiftYRef.current = shiftY;
    geometry.translate(0, shiftY, 0);
    if (handleGeometry) handleGeometry.translate(0, shiftY, 0);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const box = geometry.boundingBox;
    const footprintRadius = box
      ? Math.max(Math.abs(box.max.x), Math.abs(box.min.x), 0.8)
      : 1.0;
    if (shadowMeshRef.current) {
      shadowMeshRef.current.position.y = -1.002;
      const s = Math.max(2.0, footprintRadius * 2.2);
      shadowMeshRef.current.scale.set(s, s, 1);
    }
    if (contactMeshRef.current) {
      contactMeshRef.current.position.y = -1.001;
      const s = Math.max(1.3, footprintRadius * 1.8);
      contactMeshRef.current.scale.set(s, s, 1);
    }

    const material = new THREE.MeshPhysicalMaterial({
      side: THREE.DoubleSide,
      metalness: 0.02,
      roughness: glazeRoughnessRef.current,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    ceramicMeshRef.current = mesh;

    if (handleGeometry) {
      const handleMaterial = new THREE.MeshPhysicalMaterial({
        metalness: 0.02,
        roughness: glazeRoughnessRef.current,
      });
      const handleMesh = new THREE.Mesh(handleGeometry, handleMaterial);
      handleMesh.castShadow = true;
      handleMesh.receiveShadow = true;
      group.add(handleMesh);
      handleMeshRef.current = handleMesh;
    }

    const sphere = geometry.boundingSphere || new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.5);
    baseGeometryRef.current = geometry;
    baseRadiusRef.current = sphere.radius || 1.5;
    baseCentreRef.current.copy(sphere.center);
    controlsRef.current?.setModelRadius(baseRadiusRef.current, sphere.center, {
      fit: true,
      geometry: handleMeshRef.current
        ? [geometry, handleMeshRef.current.geometry]
        : geometry,
    });
    if (defaultElevationRef.current !== null) {
      controlsRef.current?.setDefaultElevation(defaultElevationRef.current);
    }
    applyGlazeMaterialsRef.current?.();
    rebuildDecalsRef.current?.();
  }, [customGeometry, modelType, customLathePoints]);

  // Scene, renderer, ánh sáng, môi trường PBR, bóng và vòng lặp render.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || window.innerWidth || 1;
    const height = container.clientHeight || window.innerHeight || 1;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(STUDIO_BG.r / 255, STUDIO_BG.g / 255, STUDIO_BG.b / 255);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.5, 200);
    camera.position.set(
      0,
      0.05 + Math.sin(VIEW_ELEVATION) * DEFAULT_DISTANCE * FOV_DISTANCE_SCALE,
      Math.cos(VIEW_ELEVATION) * DEFAULT_DISTANCE * FOV_DISTANCE_SCALE
    );
    camera.lookAt(0, 0.05, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // R49: NeutralToneMapping (Khronos PBR Neutral) giữ màu men đúng ảnh hơn
    // Reinhard (Reinhard nén highlight mạnh, làm men trắng/vàng bết màu).
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.touchAction = 'none';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    let envTarget = null;
    try {
      envTarget = createStudioEnvironment(renderer);
      scene.environment = envTarget.texture;
    } catch (err) {
      console.warn('[CeramicCanvas3D] Không tạo được môi trường PBR:', err?.message || err);
    }

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.22);
    scene.add(ambientLight);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
    keyLight.position.set(4, 5, 4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.32);
    fillLight.position.set(-4, 3, -2);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xffffff, 0.38);
    rimLight.position.set(0, -3, -4);
    scene.add(rimLight);

    const rotationGroup = new THREE.Group();
    rotationGroup.rotation.order = 'YXZ';
    rotationGroup.scale.setScalar(modelScaleRef.current);
    scene.add(rotationGroup);
    rotationGroupRef.current = rotationGroup;

    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 3.6),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(createRadialShadowCanvas()),
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      })
    );
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -1.002;
    scene.add(shadowMesh);
    shadowMeshRef.current = shadowMesh;

    const contactMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.0, 2.0),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(createContactShadowCanvas()),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    contactMesh.rotation.x = -Math.PI / 2;
    contactMesh.position.y = -1.001;
    scene.add(contactMesh);
    contactMeshRef.current = contactMesh;

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      const newWidth = entry ? entry.contentRect.width : container.clientWidth;
      const newHeight = entry ? entry.contentRect.height : container.clientHeight;
      if (newWidth <= 0 || newHeight <= 0) return;
      camera.aspect = newWidth / newHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(newWidth, newHeight);
    });
    resizeObserver.observe(container);

    const commitTransform = (commitRef, setterRef) => (kind, next) => {
      const store = commitRef.current;
      store.pending = next;
      if (store.timer) clearTimeout(store.timer);
      store.timer = setTimeout(() => {
        store.timer = null;
        if (store.pending && setterRef.current) setterRef.current(store.pending);
      }, 60);
    };
    const commitPattern = commitTransform(patternCommitRef, setPatternTransformRef);
    const commitText = commitTransform(textCommitRef, setTextTransformRef);

    const controls = createStudioOrbitControls({
      domElement: renderer.domElement,
      camera,
      getGroup: () => rotationGroupRef.current,
      getHitMesh: () => ceramicMeshRef.current,
      getDecalMeshes: () => decalMeshesRef.current,
      intersectRecursive: false,
      getMode: () => interactionModeRef.current,
      getActiveElement: () => activeElementRef.current,
      getHasPattern: () => !!patternRef.current && patternRef.current !== 'none',
      getHasText: () => !!(customTextRef.current && customTextRef.current.trim()),
      getTransform: (kind) => (kind === 'text' ? textTransformRef.current : patternTransformRef.current),
      onDecalTransform: (kind, next) => {
        if (kind === 'text') {
          textTransformRef.current = next;
          rebuildDecalsRef.current?.();
          commitText(kind, next);
        } else {
          patternTransformRef.current = next;
          rebuildDecalsRef.current?.();
          commitPattern(kind, next);
        }
      },
      onAltChange: (value) => {
        setIsAltPressed(value);
        if (onAltChange) onAltChange(value);
      },
      onAutoRotateChange: (value) => {
        setIsRotating(value);
        if (onRotateChange) onRotateChange(value);
      },
      onZoomChange: (value) => {
        zoomLevelRef.current = value;
        setZoomLevel(value);
        if (onZoomChange) onZoomChange(value);
      },
      onSnapshot: () => {
        if (!rendererRef.current || !onSnapshotRef.current) return;
        try {
          onSnapshotRef.current(rendererRef.current.domElement.toDataURL('image/png'));
        } catch (err) {
          console.warn('[CeramicCanvas3D] Không chụp được canvas:', err?.message || err);
        }
      },
      initialRadius: baseRadiusRef.current,
    });
    controlsRef.current = controls;
    // Frame the geometry that the other effect may already have built.
    controls.setModelScale(modelScaleRef.current);
    controls.setModelRadius(
      baseRadiusRef.current,
      baseCentreRef.current,
      { fit: true, geometry: baseGeometryRef.current }
    );

    // S3: thanh công cụ bên ngoài (Xưởng) điều khiển camera/chụp ảnh qua API
    // này. Không export `controlsRef` — nó là chi tiết nội bộ, và lộ ra thì có
    // người gọi nó trước khi scene khởi tạo xong (`null`).
    if (apiRef) {
      apiRef.current = {
        toggleAutoRotate: () => controls.toggleAutoRotate(),
        resetCamera: () => controls.reset(),
        fitCamera: () => controls.fit(),
        viewTop: () => {
          controls.setAutoRotate(false);
          controls.stopInertia();
          if (rotationGroupRef.current) rotationGroupRef.current.rotation.x = 0;
          controls.setElevation(1.35);
        },
        viewBottom: () => {
          controls.setAutoRotate(false);
          controls.stopInertia();
          if (rotationGroupRef.current) rotationGroupRef.current.rotation.x = 0;
          controls.setElevation(-1.35);
        },
        setDefaultElevation: (deg) => controls.setDefaultElevation(deg),
        captureSnapshot: () => {
          if (!rendererRef.current) return null;
          try {
            return rendererRef.current.domElement.toDataURL('image/png');
          } catch (_) {
            return null;
          }
        },
        getZoomLevel: () => zoomLevelRef.current,
        // Chẩn đoán cho test (S5): đếm mesh decal đã dán, để phân biệt "state đổi"
        // với "pixel đổi". Trước đây test chỉ đo pixel nên không biết decal có
        // được tạo ra hay không.
        getDiagnostics: () => {
          const body = ceramicMeshRef.current;
          const out = {
            // Góc nâng camera hiện tại (độ). Kéo dọc/đặt góc nhìn đổi giá trị
            // này; rotation.x của object phải luôn giữ 0.
            cameraElevationDeg: controlsRef.current
              ? controlsRef.current.measureElevationDeg()
              : null,
            decalMeshes: decalMeshesRef.current.length,
            decalNames: decalMeshesRef.current.map((m) => m.name),
            // Vì sao decal bị bỏ (rỗng = không bị bỏ).
            decalDiag: decalDiagRef.current,
            hasBody: !!body,
            isGlb: !!glbModelRef.current,
            // Kiểm tra CẢ canvas nguồn: decal mesh có thể tồn tại nhưng texture
            // trong suốt (không có mực) → pixel không đổi.
            decalInk: decalMeshesRef.current.map((m) => {
              const img = m.material && m.material.map && m.material.map.image;
              if (!img) return { name: m.name, ink: null };
              try {
                const w = img.width, h = img.height;
                const off = document.createElement('canvas');
                off.width = w; off.height = h;
                const cx2 = off.getContext('2d', { willReadFrequently: true });
                cx2.drawImage(img, 0, 0);
                const d = cx2.getImageData(0, 0, w, h).data;
                let n = 0;
                for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++;
                return { name: m.name, w, h, ink: n };
              } catch (e) {
                return { name: m.name, ink: null, err: String(e && e.message) };
              }
            }),
          };
          try {
            if (body) {
              body.updateMatrixWorld(true);
              out.bodyParentRot = rotationGroupRef.current
                ? [rotationGroupRef.current.rotation.x, rotationGroupRef.current.rotation.y]
                : null;
              const bb = new THREE.Box3().setFromObject(body);
              out.bodyWorld = { min: bb.min.toArray().map((v) => +v.toFixed(3)), max: bb.max.toArray().map((v) => +v.toFixed(3)) };
              out.decals = decalMeshesRef.current.map((m) => {
                m.updateMatrixWorld(true);
                const g = m.geometry;
                if (!g.boundingBox) g.computeBoundingBox();
                // Local bbox của geometry (toạ độ đã ở projector space)
                const lb = g.boundingBox;
                // World bbox thực tế sau khi cộng ma trận cha
                const wb = new THREE.Box3().setFromObject(m);
                return {
                  name: m.name,
                  tris: g.attributes.position ? g.attributes.position.count / 3 : 0,
                  local: lb ? { min: lb.min.toArray().map((v) => +v.toFixed(3)), max: lb.max.toArray().map((v) => +v.toFixed(3)) } : null,
                  world: { min: wb.min.toArray().map((v) => +v.toFixed(3)), max: wb.max.toArray().map((v) => +v.toFixed(3)) },
                  parentIsBody: m.parent === body,
                };
              });
            }
          } catch (e) {
            out.err = String(e && e.message);
          }
          return out;
        },
      };
      if (typeof window !== 'undefined') {
        // Chỉ để test đọc được; không phải API công khai của component.
        window.__ceramicDiag = () => apiRef.current?.getDiagnostics?.() || null;
        window.__ceramicTextCanvas = () => {
          const m = decalMeshesRef.current.find((x) => x.name === 'decal-text');
          const img = m && m.material && m.material.map && m.material.map.image;
          return img && img.toDataURL ? img.toDataURL() : null;
        };
        // Chẩn đoán material: cho biết slider roughness có thật sự ghi vào
        // material của GLB hay bị chặn ở đâu đó.
        window.__ceramicMaterials = () => {
          const out = [];
          const root = glbModelRef.current || ceramicMeshRef.current;
          if (!root) return out;
          root.traverse((o) => {
            if (!o.isMesh || !o.material) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (!m) continue;
              out.push({
                name: o.name,
                type: m.type,
                roughness: m.roughness,
                metalness: m.metalness,
                clearcoat: m.clearcoat,
                clearcoatRoughness: m.clearcoatRoughness,
                envMapIntensity: m.envMapIntensity,
                hasMap: !!m.map,
                hasRoughnessMap: !!m.roughnessMap,
                hasNormalMap: !!m.normalMap,
                hasMetalnessMap: !!m.metalnessMap,
              });
            }
          });
          return out;
        };
      }
    }

    const clock = new THREE.Clock();
    let animationFrameId;
    const animate = () => {
      animationFrameId = requestAnimationFrame(animate);
      controls.update(clock.getDelta());
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animationFrameId);
      controls.dispose();
      resizeObserver.disconnect();
      clearModelGroup();
      disposeObject3D(shadowMesh);
      disposeObject3D(contactMesh);
      scene.remove(shadowMesh);
      scene.remove(contactMesh);
      if (envTarget) {
        scene.environment = null;
        envTarget.dispose();
      }
      for (const texture of textureCacheRef.current.values()) texture.dispose();
      textureCacheRef.current.clear();
      renderer.dispose();
      controlsRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      rotationGroupRef.current = null;
      shadowMeshRef.current = null;
      contactMeshRef.current = null;
    };
    // Scene chỉ khởi tạo một lần cho mỗi lần mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dựng geometry khi dáng phôi / GLB thay đổi (không phụ thuộc men/họa tiết).
  useEffect(() => {
    if (!rotationGroupRef.current) return;

    clearModelGroup();

    if (glbUrl) {
      const loader = new GLTFLoader();
      let cancelled = false;
      loader.load(
        glbUrl,
        (gltf) => {
          const group = rotationGroupRef.current;
          if (cancelled || !group) {
            disposeObject3D(gltf.scene);
            return;
          }
          const model = gltf.scene;

          const box = new THREE.Box3().setFromObject(model);
          const size = box.getSize(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          model.scale.setScalar(2.0 / maxDim);

          const scaledBox = new THREE.Box3().setFromObject(model);
          const center = scaledBox.getCenter(new THREE.Vector3());
          model.position.x = -center.x;
          model.position.z = -center.z;
          model.position.y = -scaledBox.min.y - 1.0;

          const maxAniso = rendererRef.current?.capabilities?.getMaxAnisotropy?.() || 4;
          model.traverse((child) => {
            if (!child.isMesh) return;
            child.castShadow = true;
            child.receiveShadow = true;
            if (child.geometry && !child.geometry.attributes.normal) {
              child.geometry.computeVertexNormals();
            }
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              // R48: lọc dị hướng tối đa cho texture ảnh — mặc định anisotropy=1
              // làm hoa văn mờ/nhoè ở góc xiên (hông/mặt cong), trông "chưa mịn"
              // dù texture nguồn nét.
              if (mat) {
                for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
                  const tex = mat[texKey];
                  if (tex && 'anisotropy' in tex) {
                    tex.anisotropy = maxAniso;
                    tex.needsUpdate = true;
                  }
                }
              }
              if (!mat) continue;
              mat.side = THREE.DoubleSide;
              if (mat.metalness !== undefined) mat.metalness = 0.02;
              if (mat.map) {
                // R42: độ bóng + normal/roughness map lấy từ GLB (đo từ ảnh).
                // Trước đây ép roughness=0.32 + clearcoat=0.10 + env=0.22 nên
                // mẫu men bóng mất ánh men, mẫu chạm khắc vẫn bóng phẳng.
                const bakedRough = Number.isFinite(mat.roughness) ? mat.roughness : 0.15;
                mat.userData = mat.userData || {};
                mat.userData.bakedRoughness = bakedRough;
                const photo = computePhotoGlazeSurface(bakedRough);
                mat.roughness = photo.roughness;
                mat.specularIntensity = photo.specularIntensity;
                mat.clearcoat = photo.clearcoat;
                mat.clearcoatRoughness = photo.clearcoatRoughness;
                mat.envMapIntensity = photo.envMapIntensity;
                if (mat.sheen !== undefined) mat.sheen = photo.sheen;
                // R50: normal map ảnh đã nướng sẵn bóng/chạm khắc; giảm lực
                // normal để bề mặt chạm khắc không bị "nặng/nóng chảy".
                if (mat.normalMap && mat.normalScale && mat.normalScale.set) {
                  mat.normalScale.set(0.55, 0.55);
                }
                if (mat.color) mat.color.set(0xffffff);
              } else if (mat.roughness !== undefined) {
                mat.roughness = glazeRoughnessRef.current;
              }
              mat.needsUpdate = true;
            }
          });

          // GLTFLoader sinh `MeshStandardMaterial`: không có clearcoat nên mọi
          // thông số độ bóng ghi ở trên bị shader bỏ qua. Nâng lên Physical
          // TRƯỚC khi gán men để slider "Độ bóng men" thật sự tác động.
          upgradeModelMaterials(model);

          group.add(model);
          glbModelRef.current = model;
          shiftYRef.current = 0;

          let targetMesh = null;
          model.traverse((child) => {
            if (!targetMesh && child.isMesh && child.geometry) targetMesh = child;
          });
          ceramicMeshRef.current = targetMesh || model;

          // Frame the FINAL normalized model: every mesh child transformed
          // through the model's scale/position and its own local matrices, in
          // the rotationGroup's coordinate space. The target is the real bbox
          // centre of all those meshes (not the untransformed local geometry).
          const collected = collectFramePoints(model, group);
          const frame = boxAndSphereFromPoints(collected.points, collected.box);
          const localBox = frame.box;
          const footprintRadius = Math.max(localBox.max.x - localBox.min.x, 0.8) * 0.5;
          if (shadowMeshRef.current) {
            shadowMeshRef.current.position.y = -1.002;
            const s = Math.max(2.0, footprintRadius * 2.8);
            shadowMeshRef.current.scale.set(s, s, 1);
          }
          if (contactMeshRef.current) {
            contactMeshRef.current.position.y = -1.001;
            const s = Math.max(1.3, footprintRadius * 2.2);
            contactMeshRef.current.scale.set(s, s, 1);
          }

          baseRadiusRef.current = frame.radius || 1.5;
          baseCentreRef.current.copy(frame.centre);
          controlsRef.current?.setModelRadius(baseRadiusRef.current, baseCentreRef.current, {
            fit: true,
            framePoints: frame.points,
          });

          model.updateMatrixWorld(true);
          applyGlazeMaterialsRef.current?.();
          rebuildDecalsRef.current?.();
          // S3: ảnh gốc chụp ở một góc nâng đo được → đặt camera đúng góc đó thì
          // 3D mới khớp 2D. Phải làm SAU setModelRadius vì hàm đó reset elevation.
          if (defaultElevationRef.current !== null) {
            controlsRef.current?.setDefaultElevation(defaultElevationRef.current);
          }

          if (onModelLoadedRef.current) {
            try {
              onModelLoadedRef.current(model);
            } catch (err) {
              console.warn('[CeramicCanvas3D] onModelLoaded lỗi:', err?.message || err);
            }
          }
        },
        undefined,
        (err) => {
          console.warn('[CeramicCanvas3D] Không tải được GLB, dùng phôi tham số:', err?.message || err);
          if (!cancelled) buildParametricMesh();
        }
      );
      return () => { cancelled = true; };
    }

    buildParametricMesh();
    return undefined;
  }, [glbUrl, profileVersion, buildParametricMesh, clearModelGroup]);

  // Cập nhật men + decal khi màu/độ bóng/họa tiết/chữ thay đổi.
  useEffect(() => {
    if (!ceramicMeshRef.current) return;
    applyGlazeMaterials();

    const signature = [
      pattern,
      patternImage,
      customText,
      transformKey(patternTransform),
      transformKey(textTransform),
    ].join('~');
    if (signature !== appliedDecalSigRef.current) {
      appliedDecalSigRef.current = signature;
      rebuildDecals();
    }
  }, [
    glazeColor, glazeRoughness, glazeName, rimStyle, glazeOverride,
    pattern, patternImage, customText, patternTransform, textTransform,
    applyGlazeMaterials, rebuildDecals,
  ]);

  // Tỉ lệ mô hình (thanh trượt "Kích thước" ở RightSidebar).
  useEffect(() => {
    modelScaleRef.current = modelScale;
    if (rotationGroupRef.current) rotationGroupRef.current.scale.setScalar(modelScale);
    controlsRef.current?.setModelScale(modelScale);
    controlsRef.current?.setModelRadius(
      baseRadiusRef.current,
      baseCentreRef.current
    );
  }, [modelScale]);

  // Huỷ các lần commit transform đang chờ khi unmount.
  useEffect(() => () => {
    if (patternCommitRef.current.timer) clearTimeout(patternCommitRef.current.timer);
    if (textCommitRef.current.timer) clearTimeout(textCommitRef.current.timer);
  }, []);

  // Đánh giá "3D vs ảnh gốc" (chỉ chạy khi cha truyền sourceImage + onFidelityScore).
  useEffect(() => {
    if (!sourceImage || !onFidelityScore || !sceneRef.current || !rendererRef.current || !cameraRef.current) {
      return;
    }
    const id = setTimeout(() => {
      renderFidelityScore({
        threeScene: sceneRef.current,
        threeCamera: cameraRef.current,
        threeRenderer: rendererRef.current,
        sourceImage,
        size: 256,
      })
        .then((res) => onFidelityScore(res))
        .catch((err) => {
          onFidelityScore({ score: null, note: `fidelity lỗi: ${err && err.message ? err.message : err}` });
        });
    }, 64);
    return () => clearTimeout(id);
  }, [
    sourceImage, onFidelityScore,
    modelType, customLathePoints, glazeColor, glazeName, pattern, patternImage,
    rimStyle, customText, patternTransform, textTransform,
  ]);

  const toggleAutoRotate = useCallback(() => {
    controlsRef.current?.toggleAutoRotate();
    if (!controlsRef.current) {
      setIsRotating((prev) => !prev);
    }
  }, []);

  const resetCamera = useCallback(() => {
    controlsRef.current?.reset();
  }, []);

  const fitCamera = useCallback(() => {
    controlsRef.current?.fit();
  }, []);

  const captureSnapshot = useCallback(() => {
    if (!rendererRef.current) return;
    try {
      const url = rendererRef.current.domElement.toDataURL('image/png');
      if (onSnapshotRef.current) onSnapshotRef.current(url);
    } catch (err) {
      console.warn('[CeramicCanvas3D] Không chụp được canvas:', err?.message || err);
    }
  }, []);

  return (
    <div ref={mountRef} className="relative w-full h-full">
      {showControls && (
        <div className="absolute bottom-3 right-3 z-10 flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1.5 bg-ceramic-paper/95 backdrop-blur-md px-2.5 py-1 rounded-xl border border-ceramic-border shadow-card text-xs font-mono text-ceramic-charcoal">
            <span className="px-1.5 text-[10px] font-bold tabular-nums text-ceramic-slate" title="Mức phóng hiện tại">
              {zoomLevel}%
            </span>
            <button
              type="button"
              onClick={fitCamera}
              className="px-2.5 py-1 rounded-lg border border-ceramic-border hover:bg-ceramic-cream transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta inline-flex items-center gap-1.5"
            >
              <Icon name="frame" size={13} />
              <span>Vừa khung</span>
            </button>
            <button
              type="button"
              onClick={toggleAutoRotate}
              className="px-2.5 py-1 rounded-lg border border-ceramic-border text-ceramic-terracotta font-semibold hover:bg-ceramic-cream transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta inline-flex items-center gap-1.5"
            >
              <Icon name={isRotating ? 'pause' : 'play'} size={13} />
              <span>{isRotating ? 'Dừng' : 'Quay'}</span>
            </button>
            <button
              type="button"
              onClick={captureSnapshot}
              className="px-2.5 py-1 rounded-lg border border-ceramic-border hover:bg-ceramic-cream transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta inline-flex items-center gap-1.5"
            >
              <Icon name="camera" size={13} />
              <span>Chụp ảnh</span>
            </button>
            <button
              type="button"
              onClick={resetCamera}
              className="px-2.5 py-1 rounded-lg border border-ceramic-border hover:bg-ceramic-cream transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta inline-flex items-center gap-1.5"
            >
              <Icon name="rotateCcw" size={13} />
              <span>Đặt lại</span>
            </button>
          </div>
          <div className="text-[10px] font-mono text-ceramic-slate/80 bg-ceramic-paper/80 backdrop-blur-md px-2 py-0.5 rounded-lg border border-ceramic-border/60">
            Alt + kéo: di chuyển họa tiết · R: đặt lại · Space: xoay
          </div>
        </div>
      )}
      {showInteractionPill && (isAltPressed || effectiveInteractionMode === 'drag-pattern' || effectiveInteractionMode === 'drag-text') && (
        <div className="animate-fade-in absolute top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-ceramic-charcoal/90 text-ceramic-paper text-xs font-mono border border-ceramic-paper/10">
          <span className="w-2 h-2 rounded-full bg-state-success animate-pulse" />
          <span className="font-semibold inline-flex items-center gap-1.5">
            {effectiveInteractionMode === 'drag-text' ? (
              <>
                <Icon name="pen" size={13} />
                <span>Di chuyển Chữ khắc</span>
              </>
            ) : (
              <>
                <Icon name="pattern" size={13} />
                <span>Di chuyển Hoa văn</span>
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
