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

/**
 * ceramicHandle.js — Hình học quai cầm cho cốc gốm.
 *
 * Tách riêng khỏi `ceramicProfile.js` vì đây là phần DUY NHẤT cần THREE;
 * `ceramicProfile.js` giữ thuần JS để test được bằng node không cần WebGL.
 * `ceramicProfile.js` re-export lại để API không đổi.
 *
 * Sửa lỗi cũ: `TubeGeometry(CubicBezierCurve3, ..., false)` hở 2 đầu + tiết diện
 * tròn đều ⇒ quai không dính vào thân, nhìn thấy lỗ rỗng tại điểm nối.
 * Cách làm mới:
 *  - Tự sinh ống theo khung ổn định (side = tangent × Z, binormal = tangent × side),
 *  - Tiết diện ellipse dẹt theo phương dọc thân (flatRatio < 1),
 *  - Taper nhỏ dần về 2 đầu (0.55 × bán kính ở mũi),
 *  - Hai đầu cắm sâu vào thân ≥ 1.5 × bán kính ống (sinkFactor mặc định 1.8),
 *  - Đóng kín 2 đầu bằng nắp bán cầu dẹt theo cùng tiết diện.
 */

import * as THREE from 'three';

function v3(x, y, z) {
  return { x, y, z };
}

function sub(a, b) {
  return v3(a.x - b.x, a.y - b.y, a.z - b.z);
}

function add(a, b) {
  return v3(a.x + b.x, a.y + b.y, a.z + b.z);
}

function mul(a, s) {
  return v3(a.x * s, a.y * s, a.z * s);
}

function len(a) {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

function unit(a) {
  const l = len(a);
  return l < 1e-9 ? v3(0, 0, 1) : mul(a, 1 / l);
}

function cross(a, b) {
  return v3(
    a.y * b.z - a.z * b.y,
    a.z * b.x - a.x * b.z,
    a.x * b.y - a.y * b.x
  );
}

/** Catmull-Rom (uniform) trên 4 vector điều khiển. */
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a, b, c, d) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return v3(
    f(p0.x, p1.x, p2.x, p3.x),
    f(p0.y, p1.y, p2.y, p3.y),
    f(p0.z, p1.z, p2.z, p3.z)
  );
}

/**
 * Bán kính thành ngoài tại cao độ y từ profile ({x,y} hoặc {r,y}).
 * Với mỗi Y gần nhau lấy bán kính LỚN NHẤT để chỉ bám thành ngoài,
 * không nhặt nhầm bán kính thành trong.
 */
export function radiusAtHeight(profile, y) {
  const pts = [];
  for (const p of profile || []) {
    const py = Number.isFinite(p?.y) ? p.y : NaN;
    const pr = Number.isFinite(p?.r) ? p.r : (Number.isFinite(p?.x) ? p.x : NaN);
    if (Number.isFinite(py) && Number.isFinite(pr)) pts.push({ y: py, r: pr });
  }
  if (!pts.length) return 0.9;

  pts.sort((a, b) => a.y - b.y);
  const outer = [];
  for (const p of pts) {
    const last = outer[outer.length - 1];
    if (last && Math.abs(last.y - p.y) < 1e-4) last.r = Math.max(last.r, p.r);
    else outer.push({ y: p.y, r: p.r });
  }

  if (y <= outer[0].y) return outer[0].r;
  if (y >= outer[outer.length - 1].y) return outer[outer.length - 1].r;

  for (let i = 0; i < outer.length - 1; i++) {
    if (outer[i].y <= y && outer[i + 1].y >= y) {
      const span = Math.max(1e-6, outer[i + 1].y - outer[i].y);
      const frac = (y - outer[i].y) / span;
      return outer[i].r + frac * (outer[i + 1].r - outer[i].r);
    }
  }
  return outer[outer.length - 1].r;
}

/**
 * Dựng geometry quai cầm gắn chặt vào thân cốc.
 *
 * @param {Array<{x?:number,y:number,r?:number}>} profile — lathe profile ({x,y} hoặc {r,y})
 * @param {object} options
 *   - modelType?: 'mug' (nếu khác 'mug' → trả null)
 *   - radius?: bán kính ống tại giữa quai (world unit)
 *   - flatRatio?: độ dày tiết diện theo phương trước-sau (0..1, 1 = tròn)
 *   - sinkFactor?: độ cắm sâu vào thân, tính theo bán kính ống (mặc định 1.8)
 *   - segments?: số đoạn dọc quai
 *   - radialSegments?: số cạnh tiết diện
 *   - outward?: hướng quai (+1 = +X, -1 = -X)
 * @returns {THREE.BufferGeometry|null}
 */
export function buildMugHandleGeometry(profile = null, options = {}) {
  if (options.modelType && options.modelType !== 'mug') return null;

  let hasProfile = false;
  for (const p of Array.isArray(profile) ? profile : []) {
    if (Number.isFinite(p?.y) && (Number.isFinite(p?.r) || Number.isFinite(p?.x))) {
      hasProfile = true;
      break;
    }
  }

  let minY = -0.75;
  let maxY = 0.75;
  if (hasProfile) {
    const ys = profile.map((p) => p.y).filter((y) => Number.isFinite(y));
    minY = Math.min(...ys);
    maxY = Math.max(...ys);
  }
  const spanY = Math.max(0.3, maxY - minY);

  // Vị trí chân quai tính theo tỉ lệ từ ĐỈNH profile (0 = miệng, 1 = đáy). Mặc
  // định 0.20/0.74 tái tạo đúng hành vi cũ; ảnh thật đo được 0.10–0.80.
  const fromTop = (v, dflt) => {
    const n = Number(v);
    return Math.min(0.95, Math.max(0.02, Number.isFinite(n) ? n : dflt));
  };
  const topFrac = fromTop(options.handleTopFrac, 0.20);
  const bottomFrac = Math.max(fromTop(options.handleBottomFrac, 0.74), topFrac + 0.08);
  const yTop = maxY - spanY * topFrac;
  const yBottom = maxY - spanY * bottomFrac;

  const rTop = radiusAtHeight(hasProfile ? profile : null, yTop);
  const rBottom = radiusAtHeight(hasProfile ? profile : null, yBottom);

  const maxR = Math.max(rTop, rBottom, 0.4);
  const handleRadius = Math.max(
    0.05,
    options.radius !== undefined ? options.radius : maxR * 0.075
  );
  const flatRatio = Math.min(1, Math.max(0.35, options.flatRatio ?? 0.62));
  const sink = handleRadius * Math.max(1.5, options.sinkFactor ?? 1.8);
  const segments = Math.max(12, Math.floor(options.segments ?? 40));
  const radialSegments = Math.max(8, Math.floor(options.radialSegments ?? 16));
  const outward = options.outward !== undefined ? (Math.sign(options.outward) || 1) : 1;

  // Đầu cắm sâu vào thân: X nhỏ hơn bán kính thân tại cao độ đó
  const pTop = v3((rTop - sink) * outward, yTop, 0);
  const pBottom = v3((rBottom - sink) * outward, yBottom, 0);

  // Độ vươn ra ngoài của quai. Mặc định ~50% bán kính thân (quai mẫu generic).
  // Ảnh thật đo được tới ~2× bán kính thân (quai dày, vươn xa) ⇒ cho phép
  // truyền `reachRatio` = (khoảng cách mép ngoài quai / bán kính thân).
  const reachRatio = Number.isFinite(options.reachRatio)
    ? Math.min(2.6, Math.max(1.05, options.reachRatio))
    : null;
  const reach = reachRatio !== null
    ? maxR * (reachRatio - 1)
    : maxR * 0.42 + handleRadius * 1.4;
  const cTop = v3((rTop + reach * 0.72) * outward, yTop + spanY * 0.07, 0);
  const cBottom = v3((rBottom + reach * 0.62) * outward, yBottom - spanY * 0.04, 0);
  const mid = v3(
    (Math.max(rTop, rBottom) + reach) * outward,
    (yTop + yBottom) / 2,
    0
  );

  // Đường tâm quai qua 5 điểm điều khiển (Catmull-Rom)
  const spine = [pTop, cTop, mid, cBottom, pBottom];
  const samples = [];
  const perSpan = Math.max(4, Math.floor(segments / (spine.length - 1)));
  for (let i = 0; i < spine.length - 1; i++) {
    const p0 = spine[Math.max(0, i - 1)];
    const p1 = spine[i];
    const p2 = spine[i + 1];
    const p3 = spine[Math.min(spine.length - 1, i + 2)];
    for (let j = 0; j < perSpan; j++) {
      samples.push(catmullRom(p0, p1, p2, p3, j / perSpan));
    }
  }
  samples.push(pBottom);

  // Khung ổn định: side = tangent × Z (nằm ngang), binormal = tangent × side
  const frames = [];
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const tangent = unit(sub(next, prev));
    let side = cross(tangent, v3(0, 0, 1));
    if (len(side) < 1e-6) side = v3(0, 1, 0);
    side = unit(side);
    const binormal = unit(cross(tangent, side));
    frames.push({ tangent, side, binormal });
  }

  // Taper: 0.55 ở 2 đầu, 1.0 ở giữa
  const taperAt = (u) => {
    const s = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
    return 0.55 + 0.45 * Math.pow(s, 0.6);
  };

  const positions = [];
  const uvs = [];
  const indices = [];
  const stride = radialSegments + 1;
  const ringCount = samples.length;

  // Đẩy 1 vòng tiết diện; trả về CHỈ SỐ vertex đầu vòng (tuyệt đối)
  const pushRing = (center, frame, radius, u) => {
    const base = positions.length / 3;
    for (let j = 0; j <= radialSegments; j++) {
      const theta = (j / radialSegments) * Math.PI * 2;
      const a = Math.cos(theta) * radius;
      const b = Math.sin(theta) * radius * flatRatio;
      const p = add(center, add(mul(frame.side, a), mul(frame.binormal, b)));
      positions.push(p.x, p.y, p.z);
      uvs.push(u, j / radialSegments);
    }
    return base;
  };

  const stitchRings = (baseA, baseB) => {
    for (let j = 0; j < radialSegments; j++) {
      const a = baseA + j;
      const b = a + 1;
      const c = baseB + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  };

  // Thân ống
  let prevBase = -1;
  let ringBaseFirst = -1;
  for (let i = 0; i < ringCount; i++) {
    const u = i / (ringCount - 1);
    const base = pushRing(samples[i], frames[i], handleRadius * taperAt(u), u);
    if (ringBaseFirst < 0) ringBaseFirst = base;
    if (prevBase >= 0) stitchRings(prevBase, base);
    prevBase = base;
  }
  const ringBaseLast = prevBase;

  // Nắp bán cầu dẹt đóng kín 2 đầu (cùng tiết diện ellipse, cùng khung)
  const capSegments = Math.max(3, Math.floor(radialSegments / 2));
  const capRadius = handleRadius * 0.55;
  const closeCap = (endBase, endPoint, frame, dirOut) => {
    let ringBase = endBase;
    for (let k = 1; k <= capSegments; k++) {
      const phi = (k / capSegments) * (Math.PI / 2);
      const ringR = Math.max(1e-4, capRadius * Math.cos(phi));
      const center = add(endPoint, mul(dirOut, capRadius * Math.sin(phi)));
      const nextBase = pushRing(center, frame, ringR, 1);
      stitchRings(ringBase, nextBase);
      ringBase = nextBase;
    }
    const tipIndex = positions.length / 3;
    const tip = add(endPoint, mul(dirOut, capRadius));
    positions.push(tip.x, tip.y, tip.z);
    uvs.push(1, 0.5);
    for (let j = 0; j < radialSegments; j++) {
      indices.push(ringBase + j, tipIndex, ringBase + j + 1);
    }
  };

  // dirOut ngược hướng tiếp tuyến tại mỗi đầu (hướng ra khỏi thân ống)
  closeCap(ringBaseFirst, samples[0], frames[0], mul(frames[0].tangent, -1));
  closeCap(ringBaseLast, samples[ringCount - 1], frames[ringCount - 1], frames[ringCount - 1].tangent);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Metadata để UI/test kiểm tra độ cắm sâu và vị trí nối.
  geometry.userData.handle = {
    radius: handleRadius,
    flatRatio,
    sink,
    top: { x: pTop.x, y: pTop.y, z: pTop.z, bodyRadius: rTop },
    bottom: { x: pBottom.x, y: pBottom.y, z: pBottom.z, bodyRadius: rBottom },
  };
  return geometry;
}
