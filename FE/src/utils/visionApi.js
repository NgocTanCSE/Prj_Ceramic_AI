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

const DEFAULT_TIMEOUT_MS = 60000;

export const AI_BASE = import.meta.env.VITE_AI_API_BASE_URL || 'http://localhost:8000';

function toDataUrl(source) {
  if (!source) return Promise.resolve(null);
  if (typeof source === 'string' && source.startsWith('data:')) return Promise.resolve(source);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1024 / Math.max(img.width, img.height, 1));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        resolve(canvas.toDataURL('image/png'));
      } catch (_) {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = source;
  });
}

export async function photoToModel(source, { productId, modelTypeHint, timeoutMs, options } = {}) {
  const imageBase64 = await toDataUrl(source);
  if (!imageBase64) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(`${AI_BASE}/api/ai/image-to-3d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64, productId, modelTypeHint, options }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || json.success !== true) return null;
    if (json.vision !== true) return null;
    return json;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Đếm vật + tách + phân loại từng vật (bước trước khi dựng 3D).
 *
 * Trả `count: null` khi vision không sẵn sàng — khác với `count: 0` (ảnh không có
 * vật nào). Hai trường hợp cần thông báo khác nhau cho người dùng, nên không được
 * gộp thành một.
 */
export async function listObjects(source, { productId, modelTypeHint, timeoutMs, options } = {}) {
  const imageBase64 = await toDataUrl(source);
  if (!imageBase64) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(`${AI_BASE}/api/ai/objects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64, productId, modelTypeHint, options }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json) return null;
    if (json.success !== true) return { ...json, count: null, objects: [] };
    return json;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Tỉ lệ box (0..1) → crop (x0,y0,x1,y1) cùng hệ.
 *
 * `pad` mặc định 0: box do vision trả đã là bao sát của TỪNG vật trong ảnh bộ.
 * Nới ra dù chỉ 4% sẽ kéo vật bên cạnh vào vùng cắt, khiến bước tách vật thấy
 * nhiều vật và quay về dựng dáng đứng — đĩa lá biến thành bình. Chỉ dùng pad
 * khi cần hiển thị (ô xem trước), không dùng cho vùng đem đi dựng 3D.
 */
export function boxToCrop(box, pad = 0) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const [x0, y0, x1, y1] = box.map((v) => Number(v));
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  return [
    Math.max(0, x0 - pad),
    Math.max(0, y0 - pad),
    Math.min(1, x1 + pad),
    Math.min(1, y1 + pad),
  ];
}

export function absoluteModelUrl(glbUrl) {
  if (!glbUrl) return null;
  if (/^https?:\/\//.test(glbUrl)) return glbUrl;
  return `${AI_BASE}${glbUrl}`;
}
