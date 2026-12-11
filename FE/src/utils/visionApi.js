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

export function absoluteModelUrl(glbUrl) {
  if (!glbUrl) return null;
  if (/^https?:\/\//.test(glbUrl)) return glbUrl;
  return `${AI_BASE}${glbUrl}`;
}
