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
 * Invariant test: for every profile source the app actually uses, the decal must
 * land on the OUTER surface of the geometry that createCeramicGeometry renders.
 *
 * Run: node tools/test_decal_surface_match.mjs
 */
import * as THREE from '../FE/node_modules/three/build/three.module.js';
import {
  computeDecalPlacement,
  getDefaultModelProfile,
  getDefaultLatheProfile,
} from '../FE/src/utils/ceramicTextureGenerator.js';
import { buildLatheProfile, buildSurfaceProfile } from '../FE/src/utils/ceramicProfile.js';
import { createCeramicGeometry } from '../FE/src/utils/orthographicRenderer.js';
import { paramsToLathePoints } from '../FE/src/utils/aiPromptParser.js';

let failures = 0;
const ok = (cond, msg) => {
  if (!cond) {
    console.error('  FAIL:', msg);
    failures++;
  }
};

/** Outer radius of a lathe geometry at world height y: max |xz| among vertices in a thin y-band. */
function outerRadiusAt(geometry, y) {
  const pos = geometry.attributes.position;
  const ys = [];
  for (let i = 0; i < pos.count; i++) ys.push(pos.getY(i));
  const span = Math.max(...ys) - Math.min(...ys);
  const band = Math.max(1e-4, span * 0.01);

  let best = null;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getY(i) - y) > band) continue;
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (best === null || r > best) best = r;
  }
  return best;
}

const sources = (modelType) => {
  const list = [{ name: 'default', points: null }];
  // Silhouette-only (native Y, like meshInflator output)
  const surface = buildSurfaceProfile(modelType, { space: 'model' });
  const nativeSurface = surface.map((p) => ({ x: p.r, y: p.y - Math.min(...surface.map((q) => q.y)) }));
  nativeSurface.profileSpace = 'raw';
  list.push({ name: 'surface-raw', points: nativeSurface });

  // Closed profile straight from the profile builder (native Y)
  const closed = buildLatheProfile(modelType);
  closed.profileSpace = 'raw';
  list.push({ name: 'closed-raw', points: closed });
  return list;
};

for (const modelType of ['vase', 'vase-narrow-neck', 'mug', 'bowl', 'plate']) {
  const geo = createCeramicGeometry(modelType);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const yBottom = -1.0;
  const yTop = yBottom + (bb.max.y - bb.min.y);

  for (const src of sources(modelType)) {
    for (const v of [0.25, 0.5, 0.75]) {
      // v: 0 = mouth, 1 = foot (matches computeDecalPlacement's cy mapping)
      const cy = v * 1024;
      const pl = computeDecalPlacement(modelType, src.points, 512, cy, 1024, 1024, 330, 330);
      // Place decal y, then compare against the rendered surface at that y.
      // createCeramicGeometry grounds nothing; the mesh is shifted by scene code,
      // so compare inside the geometry's own frame.
      const yGeo = pl.position[1];
      const rSurface = outerRadiusAt(geo, yGeo);
      if (rSurface === null || !Number.isFinite(rSurface)) continue;
      const withinYRange = yGeo >= bb.min.y - 1e-3 && yGeo <= bb.max.y + 1e-3;
      ok(
        withinYRange,
        `${modelType}/${src.name} v=${v}: decal y=${yGeo.toFixed(3)} outside geometry [${bb.min.y.toFixed(3)}, ${bb.max.y.toFixed(3)}]`
      );
      // Decal must sit on/near the outer wall (within 6% of max radius plus 0.02 abs)
      const tunnel = Math.abs(pl.r - rSurface);
      const tol = 0.06 * 1.55 + 0.02;
      ok(
        tunnel <= tol,
        `${modelType}/${src.name} v=${v}: decal r=${pl.r.toFixed(3)} vs surface r=${rSurface.toFixed(3)} (Δ=${tunnel.toFixed(3)} > ${tol.toFixed(3)})`
      );
    }
  }
}

// Width parity: the render-time silhouette must not differ from the texture-time
// profile (circumference / pattern scaling depends on this).
for (const modelType of ['vase', 'vase-narrow-neck', 'mug', 'bowl', 'plate']) {
  const legacy = getDefaultLatheProfile(modelType);
  const surface = buildSurfaceProfile(modelType, { space: 'texture' });
  const legacyMax = Math.max(...legacy.map((p) => p.r));
  const surfaceMax = Math.max(...surface.map((p) => p.r));
  const legacySpan = Math.max(...legacy.map((p) => p.y)) - Math.min(...legacy.map((p) => p.y));
  const surfaceSpan = Math.max(...surface.map((p) => p.y)) - Math.min(...surface.map((p) => p.y));
  ok(
    Math.abs(legacyMax - surfaceMax) / legacyMax < 0.12,
    `${modelType}: texture-space maxR drift ${legacyMax} -> ${surfaceMax}`
  );
  ok(
    Math.abs(legacySpan - surfaceSpan) / legacySpan < 0.12,
    `${modelType}: texture-space span drift ${legacySpan.toFixed(3)} -> ${surfaceSpan.toFixed(3)}`
  );
}

// aiPromptParser output must carry a space flag so it is not normalised twice.
const parsed = paramsToLathePoints({ archetype: 'bowl' });
ok(
  Array.isArray(parsed) && parsed.profileSpace === 'raw',
  `paramsToLathePoints must tag profileSpace='raw' (got ${parsed && parsed.profileSpace})`
);

console.log(failures === 0
  ? 'PASS: decal placement sits on the rendered surface for every profile source'
  : `FAIL: ${failures} assertion(s)`);
process.exit(failures === 0 ? 0 : 1);
