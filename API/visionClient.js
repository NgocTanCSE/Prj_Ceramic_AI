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

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VISION_URL = (process.env.VISION_SERVICE_URL || 'http://localhost:8100').replace(/\/$/, '');
const VISION_TIMEOUT_MS = Number(process.env.VISION_TIMEOUT_MS) || 60000;
const MODEL_DIR = path.resolve(__dirname, 'public/models');
const PUBLIC_PREFIX = '/api/3d/models';

export function visionServiceUrl() {
  return VISION_URL;
}

async function postVision(route, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${VISION_URL}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`vision ${res.status}: ${text.slice(0, 200)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchVisionGlb(glbUrl) {
  const url = new URL(glbUrl, `${VISION_URL}/`);
  const res = await fetch(url, { signal: AbortSignal.timeout(VISION_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`vision glb ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function persistGlb(buffer) {
  await fs.mkdir(MODEL_DIR, { recursive: true });
  const name = `${Date.now()}-${buffer.length}.glb`;
  await fs.writeFile(path.join(MODEL_DIR, name), buffer);
  return `${PUBLIC_PREFIX}/${name}`;
}

export async function photoTo3d({ imageBase64, productId, modelTypeHint, options = {} }) {
  const payload = await postVision('/internal/photo-to-glb', {
    imageBase64,
    productId: productId || null,
    modelTypeHint: modelTypeHint || null,
    options: {
      wantGlb: options.wantGlb !== false,
      wantMask: options.wantMask !== false,
      bakeTexture: options.bakeTexture !== false,
      roughness: Number.isFinite(options.roughness) ? options.roughness : 0.15,
      longEdge: Number.isFinite(options.longEdge) ? options.longEdge : 256,
      crop: Array.isArray(options.crop) && options.crop.length === 4 ? options.crop : null,
      autoIsolate: options.autoIsolate === true,
    },
  }, VISION_TIMEOUT_MS);

  let glbUrl = null;
  if (payload.glbUrl) {
    const buffer = await fetchVisionGlb(payload.glbUrl);
    glbUrl = await persistGlb(buffer);
  }

  return {
    success: payload.success !== false,
    status: payload.status,
    reason: payload.reason,
    modelType: payload.modelType,
    // `family` (plate-round/square/scalloped/leaf) là họ dáng do vision đo trên
    // đường viền mặt bằng. Thiếu nó thì FE không biết đĩa vừa dựng là loại nào
    // và không hiển thị được cho người dùng.
    family: payload.family || null,
    planOutline: payload.planOutline || null,
    shapeSource: payload.shapeSource,
    viewElevationDeg: payload.viewElevationDeg ?? null,
    footprint: payload.footprint || null,
    dimensions: payload.dimensions || null,
    volumeMl: payload.volumeMl ?? null,
    wallThickness: payload.wallThickness || null,
    lathePoints: payload.lathePoints || null,
    outerProfile: payload.outerProfile || null,
    modulation: payload.modulation || null,
    handles: payload.handles || [],
    maskPng: payload.maskPng || null,
    glbUrl,
    mesh: payload.mesh || null,
    texture: payload.texture || null,
    uvMode: payload.uvMode || null,
    segmentation: payload.segmentation || null,
    metrics: payload.metrics || null,
    timings: payload.timings || null,
    warnings: payload.warnings || [],
  };
}

/** Đếm vật trong ảnh + tách + phân loại từng vật (bước 1-3 trước khi dựng 3D). */
export async function listObjects({ imageBase64, modelTypeHint, options = {} }) {
  const payload = await postVision('/internal/objects', {
    imageBase64,
    modelTypeHint: modelTypeHint || null,
    options: {
      longEdge: Number.isFinite(options.longEdge) ? options.longEdge : 256,
      autoIsolate: options.autoIsolate === true,
      crop: Array.isArray(options.crop) && options.crop.length === 4 ? options.crop : null,
    },
  }, VISION_TIMEOUT_MS);
  return {
    success: payload.success !== false,
    count: Number.isFinite(payload.count) ? payload.count : 0,
    objects: Array.isArray(payload.objects) ? payload.objects : [],
    segmentation: payload.segmentation || null,
  };
}

export async function analyzePhoto({ imageBase64, modelTypeHint }) {
  const payload = await postVision('/internal/analyze', {
    imageBase64,
    modelTypeHint: modelTypeHint || null,
  }, VISION_TIMEOUT_MS);
  return { success: true, ...payload };
}

export async function visionHealth() {
  try {
    const res = await fetch(`${VISION_URL}/internal/health`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, ...(await res.json()) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
