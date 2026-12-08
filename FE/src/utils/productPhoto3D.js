/**
 * productPhoto3D.js — Ảnh sản phẩm trong thư viện → tiết diện lathe thật.
 *
 * Trước đây nút "Nạp vào 3D" chỉ đọc `product.category` rồi dựng profile mẫu
 * (`buildLatheProfile`), nên mọi bình hoa ra cùng một khối. Ảnh sản phẩm
 * (750×750, nền studio sáng) thực ra đọc được silhouette: đo trên 24 ảnh thư
 * viện, 16/24 dựng được dáng, 8 ảnh còn lại là chồng nhiều vật hoặc chụp từ
 * trên — không có thông tin chiều cao.
 *
 * Hàm dưới đây là cầu nối duy nhất giữa ảnh và `meshInflator`, để cả nút thư
 * viện lẫn đường upload dùng chung một thuật toán.
 */

import {
  extractSilhouetteMaskFromCanvas,
  analyzeSilhouetteGeometry,
  classifyLatheShape,
  extractSymmetricLatheProfileFromMask,
} from './meshInflator.js';

/** Cạnh dài của canvas đo. Ảnh thư viện là 750×750 nên 256 giữ đủ chi tiết. */
export const PHOTO_LONG_EDGE = 256;

/** Tải ảnh từ URL/dataURL, luôn resolve (không reject) để caller tự xử lý lỗi. */
function loadImageElement(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Đo ảnh sản phẩm và dựng tiết diện tròn xoay.
 *
 * @param {string} imageSource URL hoặc dataURL của ảnh sản phẩm
 * @param {object} [options]
 * @param {number} [options.longEdge=256] cạnh dài canvas đo
 * @returns {Promise<
 *   {status:'ok', modelType:'mug'|'vase'|'bowl'|'plate', lathePoints:Array<{x:number,y:number}>, hasHandle:boolean, metrics:object}
 *   | {status:'rejected', reason:'top-down'|'pile', metrics:object}
 *   | {status:'empty', reason:string}
 * >}
 */
export async function buildProfileFromProductPhoto(imageSource, options = {}) {
  const img = await loadImageElement(imageSource);
  if (!img || !img.width || !img.height) {
    return { status: 'empty', reason: 'unreadable' };
  }

  const longEdge = Math.max(96, Math.floor(options.longEdge ?? PHOTO_LONG_EDGE));
  const scale = longEdge / Math.max(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(32, Math.round(img.width * scale));
  canvas.height = Math.max(32, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const maskData = extractSilhouetteMaskFromCanvas(canvas);
  if (!maskData || maskData.isEmpty) {
    return { status: 'empty', reason: 'no-silhouette' };
  }

  // Ảnh chụp từ trên xuống / chồng nhiều vật: không có chiều cao để dựng
  // surface of revolution. Báo đúng lý do thay vì bịa khối.
  const geometry = analyzeSilhouetteGeometry(
    maskData.mask,
    maskData.w,
    maskData.h,
    maskData.bbox
  );
  if (!geometry.usable) {
    return { status: 'rejected', reason: geometry.reason, metrics: geometry.metrics };
  }

  const shape = classifyLatheShape(
    maskData.mask,
    maskData.w,
    maskData.h,
    maskData.bbox
  );

  const lathePoints = extractSymmetricLatheProfileFromMask(
    maskData.mask,
    maskData.w,
    maskData.h,
    maskData.bbox,
    { modelType: shape.type }
  );

  if (!lathePoints || lathePoints.length < 8) {
    return { status: 'empty', reason: 'degenerate-profile', metrics: geometry.metrics };
  }

  return {
    status: 'ok',
    modelType: shape.type,
    lathePoints,
    hasHandle: shape.hasHandle,
    metrics: {
      ...geometry.metrics,
      bboxAspect: (maskData.bbox.maxY - maskData.bbox.minY)
        / Math.max(1, maskData.bbox.maxX - maskData.bbox.minX),
      heightUnits: lathePoints.meta?.heightUnits ?? null,
      photoAspect: lathePoints.meta?.photoAspect ?? null,
    },
  };
}
