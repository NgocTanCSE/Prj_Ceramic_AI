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
 * @param {THREE.Mesh} body thân gốm đã ở world space
 * @param {object} opts cùng tham số với `createDecalCanvases`
 * @param {object} [extras]
 * @param {number} [extras.shiftY=0] dịch dọc toàn bộ decal
 * @param {(img:HTMLImageElement)=>void} [extras.onImageLoaded] báo khi ảnh decal vừa tải xong
 * @returns {THREE.Mesh[]} các mesh decal vừa tạo
 */
export function attachCeramicDecals(body, opts, extras = {}) {
  if (!body || !body.isMesh) return [];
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
    const position = new THREE.Vector3(
      placement.position[0],
      placement.position[1] + shiftY,
      placement.position[2]
    ).addScaledVector(normal, DECAL_NUDGE);

    const orientation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      normal
    );
    const size = new THREE.Vector3(...placement.size);

    let geometry;
    try {
      geometry = new DecalGeometry(body, position, orientation, size);
    } catch (_) {
      continue;
    }
    if (!geometry.attributes.position || geometry.attributes.position.count === 0) continue;

    // Hộp chiếu sâu hơn bề dày thành sẽ sinh thêm hình trên MẶT TRONG lòng gốm;
    // nhìn qua miệng thành một mảng tối. Chỉ giữ mặt hướng ra ngoài.
    cullInwardFaces(geometry, normal);
    if (!geometry.attributes.position || geometry.attributes.position.count === 0) {
      geometry.dispose();
      continue;
    }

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
