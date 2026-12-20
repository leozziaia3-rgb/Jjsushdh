/**
 * Continuous chunk streaming engine with skirted seamless terrain meshes,
 * hysteresis ring (loadRadius < unloadRadius), time-sliced build budget,
 * outer 3.9 km mountain horizon ring, advanced GLSL anti-tiling triplanar PBR
 * terrain shader (coupled to SkyWeatherSystem + bootprints/ripples),
 * and optical Beer-Lambert flowing river + swamp water shaders.
 */

import * as THREE from 'three';
import type { WeatherSurfaceUniforms } from '../atmosphere/surfaceWetness';
import type { TextureLibrary } from '../textures';
import { chunkKey } from './seed';
import {
  HORIZON_OUTER_RADIUS,
  PLAYABLE_RADIUS,
  getGroundHeight,
  sampleTerrainFromHeights,
} from './terrainField';
import {
  MAIN_RIVER_SAMPLES,
  OUTER_LAKE_CENTER,
  SWAMP_CENTER,
  WEST_TRIBUTARY_SAMPLES,
  type RiverSamplePt,
} from './splinesAndWater';
import {
  VegetationAssetLibrary,
  buildChunkVegetation,
  type ChunkVegetationResult,
  type ExclusionZone,
} from './vegetationSystem';
import type { WorldCollisionIndex } from './worldCollision';

export const CHUNK_SIZE = 80;
const CHUNK_LOAD_RADIUS = 4; // 4 chunks = ~320 m active radius so fast movement stays ahead of streaming
const CHUNK_UNLOAD_RADIUS = 5; // hysteresis avoids thrashing on chunk boundaries
const SKIRT_DROP = 3.2;

export interface TerrainFootprintUniforms {
  uBootTex: { value: THREE.Texture | null };
  uFootRipples: { value: THREE.Vector4[] };
  uFootA: { value: THREE.Vector4[] };
  uFootB: { value: THREE.Vector4[] };
  uFootTime?: { value: number };
  uFootBounds?: { value: THREE.Vector4 };
  uRippleBounds?: { value: THREE.Vector4 };
}

interface ActiveChunk {
  cx: number;
  cz: number;
  key: string;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  veg: ChunkVegetationResult;
  lodTier: 0 | 1 | 2;
}

/**
 * Builds a single square terrain chunk mesh with downward skirts along all 4 borders
 * so zero T-junction cracks ever appear between chunks at differing LOD resolutions.
 */
function buildTerrainChunkGeometry(cx: number, cz: number, segs: number): THREE.BufferGeometry {
  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;
  const vertsPerSide = segs + 1;
  const gridVertCount = vertsPerSide * vertsPerSide;
  const skirtVertCount = vertsPerSide * 4;
  const totalVerts = gridVertCount + skirtVertCount;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  // Attribute aBiome: x=trailMask, y=swamp/moisture, z=rock/ravine, w=clearing/puddle
  const biomeAttr = new Float32Array(totalVerts * 4);
  // Attribute aBankWet: 0..1 proximity & elevation wetness band along river & swamp shorelines
  const bankWetAttr = new Float32Array(totalVerts);
  // Attribute aTrailStyle: x=trailTierCode (0=secondary, 0.5=mysterious, 1=main), y=mysteriousMask (0..1)
  const trailStyleAttr = new Float32Array(totalVerts * 2);

  const step = CHUNK_SIZE / segs;
  const startX = originX - CHUNK_SIZE * 0.5;
  const startZ = originZ - CHUNK_SIZE * 0.5;

  // Compute heightfield once on a 1-ring halo grid so finite-difference normals cost O(1) per vertex
  const haloSide = vertsPerSide + 2;
  const hGrid = new Float32Array(haloSide * haloSide);
  for (let hz = 0; hz < haloSide; hz++) {
    const wz = startZ + (hz - 1) * step;
    const row = hz * haloSide;
    for (let hx = 0; hx < haloSide; hx++) {
      hGrid[row + hx] = getGroundHeight(startX + (hx - 1) * step, wz);
    }
  }

  for (let iz = 0; iz <= segs; iz++) {
    const wz = startZ + iz * step;
    const hRow = (iz + 1) * haloSide;
    for (let ix = 0; ix <= segs; ix++) {
      const idx = iz * vertsPerSide + ix;
      const wx = startX + ix * step;
      const hi = hRow + ix + 1;
      const { sample: s, river: rq, swamp: sq } = sampleTerrainFromHeights(
        wx,
        wz,
        hGrid[hi],
        hGrid[hi - 1],
        hGrid[hi + 1],
        hGrid[hi - haloSide],
        hGrid[hi + haloSide],
        step
      );

      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = s.height;
      positions[idx * 3 + 2] = wz;

      normals[idx * 3] = s.normalX;
      normals[idx * 3 + 1] = s.normalY;
      normals[idx * 3 + 2] = s.normalZ;

      uvs[idx * 2] = wx * 0.08;
      uvs[idx * 2 + 1] = wz * 0.08;

      biomeAttr[idx * 4] = s.trailMask;
      biomeAttr[idx * 4 + 1] = Math.min(1, s.moisture + s.biomes.swamp_marsh * 0.35);
      biomeAttr[idx * 4 + 2] = Math.min(1, s.biomes.rocky_ravine * 0.8 + s.biomes.high_ridge * 0.7 + s.slope * 1.1);
      biomeAttr[idx * 4 + 3] = Math.max(s.puddleMask, s.biomes.cabin_clearing * 0.45);
      trailStyleAttr[idx * 2] = s.trailTierCode;
      trailStyleAttr[idx * 2 + 1] = s.mysteriousMask;

      let bw = 0;
      const rEdgeDist = rq.dist - rq.halfWidth;
      if (rEdgeDist < 8.5) {
        const elev = s.height - rq.waterY;
        const elevFade = elev < 0 ? 1.0 : Math.max(0, 1.0 - elev / 1.45);
        const distFade = rEdgeDist < 0 ? 1.0 : Math.max(0, 1.0 - rEdgeDist / 8.5);
        bw = Math.max(bw, elevFade * elevFade * Math.min(1, distFade * 1.35));
      }
      if (sq.mask > 0.02 || sq.shoreMask > 0.02) {
        const elevS = s.height - sq.waterY;
        const elevFadeS = elevS < 0 ? 1.0 : Math.max(0, 1.0 - elevS / 1.25);
        bw = Math.max(bw, elevFadeS * Math.min(1, sq.mask * 1.2 + sq.shoreMask * 0.95));
      }
      bankWetAttr[idx] = Math.max(0, Math.min(1, bw));
    }
  }

  // Skirt vertices duplicated from each border edge dropped by SKIRT_DROP meters
  const indices: number[] = [];
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * vertsPerSide + ix;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  let sCursor = gridVertCount;
  const emitSkirt = (getEdgeIdx: (k: number) => number, flipWinding: boolean) => {
    const start = sCursor;
    for (let k = 0; k < vertsPerSide; k++) {
      const src = getEdgeIdx(k);
      const dst = sCursor++;
      positions[dst * 3] = positions[src * 3];
      positions[dst * 3 + 1] = positions[src * 3 + 1] - SKIRT_DROP;
      positions[dst * 3 + 2] = positions[src * 3 + 2];
      normals[dst * 3] = normals[src * 3];
      normals[dst * 3 + 1] = normals[src * 3 + 1];
      normals[dst * 3 + 2] = normals[src * 3 + 2];
      uvs[dst * 2] = uvs[src * 2];
      uvs[dst * 2 + 1] = uvs[src * 2 + 1];
      biomeAttr[dst * 4] = biomeAttr[src * 4];
      biomeAttr[dst * 4 + 1] = biomeAttr[src * 4 + 1];
      biomeAttr[dst * 4 + 2] = biomeAttr[src * 4 + 2];
      biomeAttr[dst * 4 + 3] = biomeAttr[src * 4 + 3];
      bankWetAttr[dst] = bankWetAttr[src];
      trailStyleAttr[dst * 2] = trailStyleAttr[src * 2];
      trailStyleAttr[dst * 2 + 1] = trailStyleAttr[src * 2 + 1];
    }
    for (let k = 0; k < segs; k++) {
      const t0 = getEdgeIdx(k);
      const t1 = getEdgeIdx(k + 1);
      const b0 = start + k;
      const b1 = start + k + 1;
      if (flipWinding) indices.push(t0, t1, b0, t1, b1, b0);
      else indices.push(t0, b0, t1, t1, b0, b1);
    }
  };

  emitSkirt((k) => k, false);
  emitSkirt((k) => segs * vertsPerSide + k, true);
  emitSkirt((k) => k * vertsPerSide, true);
  emitSkirt((k) => k * vertsPerSide + segs, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aBiome', new THREE.BufferAttribute(biomeAttr, 4));
  geo.setAttribute('aBankWet', new THREE.BufferAttribute(bankWetAttr, 1));
  geo.setAttribute('aTrailStyle', new THREE.BufferAttribute(trailStyleAttr, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Builds continuous outer horizon mountain ring covering full valley + ~3.9 km diameter horizon. */
function buildHorizonMountainRing(): THREE.BufferGeometry {
  const innerR = 48;
  const outerR = HORIZON_OUTER_RADIUS;
  const angSegs = 192;
  const radSegs = 48;
  const cols = angSegs + 1;
  const rows = radSegs + 1;

  const pos = new Float32Array(cols * rows * 3);
  const norm = new Float32Array(cols * rows * 3);
  const col = new Float32Array(cols * rows * 3);
  const idx: number[] = [];

  // Pass 1: single ground height query per vertex (instead of 5x via finite differences)
  const heights = new Float32Array(cols * rows);
  for (let r = 0; r <= radSegs; r++) {
    const rt = r / radSegs;
    const rad = innerR + Math.pow(rt, 1.55) * (outerR - innerR);
    for (let a = 0; a <= angSegs; a++) {
      const id = r * cols + a;
      if (a === angSegs) {
        const s0 = r * cols;
        pos[id * 3] = pos[s0 * 3];
        pos[id * 3 + 1] = pos[s0 * 3 + 1];
        pos[id * 3 + 2] = pos[s0 * 3 + 2];
        heights[id] = heights[s0];
        continue;
      }
      const ang = (a / angSegs) * Math.PI * 2;
      const wx = Math.cos(ang) * rad;
      const wz = Math.sin(ang) * rad;
      // Tuck slightly beneath active terrain chunks so skirt edges hide the seam cleanly
      const h = getGroundHeight(wx, wz);
      heights[id] = h;
      pos[id * 3] = wx;
      pos[id * 3 + 1] = h - 1.2;
      pos[id * 3 + 2] = wz;
    }
  }

  // Pass 2: seamless upward-facing normals & vertex colors from adjacent grid positions
  for (let r = 0; r <= radSegs; r++) {
    const rD = r > 0 ? r - 1 : r;
    const rU = r < radSegs ? r + 1 : r;
    for (let a = 0; a <= angSegs; a++) {
      const id = r * cols + a;
      const aL = (a === 0 ? angSegs - 1 : a - 1);
      const aR = (a >= angSegs ? 1 : a + 1);
      const iL = r * cols + aL;
      const iR = r * cols + aR;
      const iD = rD * cols + a;
      const iU = rU * cols + a;

      const ax = pos[iR * 3] - pos[iL * 3];
      const ay = pos[iR * 3 + 1] - pos[iL * 3 + 1];
      const az = pos[iR * 3 + 2] - pos[iL * 3 + 2];
      const rx = pos[iU * 3] - pos[iD * 3];
      const ry = pos[iU * 3 + 1] - pos[iD * 3 + 1];
      const rz = pos[iU * 3 + 2] - pos[iD * 3 + 2];
      let nx = ay * rz - az * ry;
      let ny = az * rx - ax * rz;
      let nz = ax * ry - ay * rx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      norm[id * 3] = nx;
      norm[id * 3 + 1] = ny;
      norm[id * 3 + 2] = nz;

      const wx = pos[id * 3];
      const wz = pos[id * 3 + 2];
      const h = heights[id];
      const slope = Math.max(0, Math.min(1, 1 - ny));
      // Dark boreal forest lower foothills -> textured slate granite & misty alpine crest
      const rockMix = Math.min(1, slope * 2.4 + Math.max(0, (h - 46) / 62));
      const macroVar = 0.78 + 0.36 * Math.sin(wx * 0.015 + wz * 0.019);
      col[id * 3] = (0.055 + rockMix * 0.13) * macroVar;
      col[id * 3 + 1] = (0.095 + rockMix * 0.10) * macroVar;
      col[id * 3 + 2] = (0.068 + rockMix * 0.14) * macroVar;
    }
  }

  for (let r = 0; r < radSegs; r++) {
    for (let a = 0; a < angSegs; a++) {
      const v0 = r * cols + a;
      const v1 = v0 + 1;
      const v2 = v0 + cols;
      const v3 = v2 + 1;
      idx.push(v0, v1, v2, v1, v3, v2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

/** Builds subdivided sloping river ribbon with baked per-vertex terrain water depth. */
function buildRiverRibbon(samples: readonly RiverSamplePt[], crossSegs = 6): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const flow: number[] = [];
  const depthAttr: number[] = [];
  const idx: number[] = [];
  const stride = crossSegs + 1;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const px = -s.tz;
    const pz = s.tx;
    // Slightly widen mesh past shoreline so true terrain-depth discard traces organic bank contours
    const w = s.halfWidth * 1.28;
    for (let j = 0; j <= crossSegs; j++) {
      const u = j / crossSegs;
      const off = (u * 2 - 1) * w;
      const wx = s.x + px * off;
      const wz = s.z + pz * off;
      const gy = getGroundHeight(wx, wz);
      pos.push(wx, s.waterY, wz);
      uv.push(u, s.arcS * 0.14);
      flow.push(s.tx, s.tz);
      depthAttr.push(s.waterY - gy);
    }
    if (i > 0) {
      const prevRow = (i - 1) * stride;
      const curRow = i * stride;
      for (let j = 0; j < crossSegs; j++) {
        const a = prevRow + j;
        const b = curRow + j;
        const c = prevRow + j + 1;
        const d = curRow + j + 1;
        // Skip fully dry triangles above the water line
        if (
          depthAttr[a] > -0.25 ||
          depthAttr[b] > -0.25 ||
          depthAttr[c] > -0.25 ||
          depthAttr[d] > -0.25
        ) {
          idx.push(a, b, c, c, b, d);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
  geo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(depthAttr, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a dense concentric polar water sheet centered at (cx, cz) with exact
 * terrain-relative `aWaterDepth = waterY - getGroundHeight(wx, wz)` baked at every vertex.
 * Dry shore triangles outside the flooded basin are culled automatically.
 */
function buildDepthBakedWaterDisc(
  cx: number,
  cz: number,
  maxRadius: number,
  waterY: number,
  angSegs = 48,
  radSegs = 26
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const flow: number[] = [];
  const depthAttr: number[] = [];
  const idx: number[] = [];

  // Center vertex (index 0)
  pos.push(cx, waterY, cz);
  uv.push(0.5, 0.5);
  flow.push(0, 0);
  depthAttr.push(waterY - getGroundHeight(cx, cz));

  for (let r = 1; r <= radSegs; r++) {
    const rt = r / radSegs;
    const rad = maxRadius * Math.pow(rt, 0.92);
    for (let a = 0; a < angSegs; a++) {
      const ang = (a / angSegs) * Math.PI * 2;
      const wx = cx + Math.cos(ang) * rad;
      const wz = cz + Math.sin(ang) * rad;
      const gy = getGroundHeight(wx, wz);
      pos.push(wx, waterY, wz);
      uv.push(0.5 + Math.cos(ang) * rt * 0.5, 0.5 + Math.sin(ang) * rt * 0.5);
      flow.push(0, 0);
      depthAttr.push(waterY - gy);
    }
  }

  // Inner fan ring
  for (let a = 0; a < angSegs; a++) {
    const v1 = 1 + a;
    const v2 = 1 + ((a + 1) % angSegs);
    if (depthAttr[0] > -0.25 || depthAttr[v1] > -0.25 || depthAttr[v2] > -0.25) {
      idx.push(0, v2, v1);
    }
  }

  // Concentric quad rings
  for (let r = 1; r < radSegs; r++) {
    const rowA = 1 + (r - 1) * angSegs;
    const rowB = 1 + r * angSegs;
    for (let a = 0; a < angSegs; a++) {
      const an = (a + 1) % angSegs;
      const v0 = rowA + a;
      const v1 = rowA + an;
      const v2 = rowB + a;
      const v3 = rowB + an;
      if (
        depthAttr[v0] > -0.25 ||
        depthAttr[v1] > -0.25 ||
        depthAttr[v2] > -0.25 ||
        depthAttr[v3] > -0.25
      ) {
        idx.push(v0, v1, v2, v1, v3, v2);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
  geo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(depthAttr, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Advanced GLSL PBR terrain material with triplanar rock cliffs, dual-scale rotated
 * anti-tiling soil/gravel height-blend, real roughness maps, localized basin puddles,
 * weather wetness/cloud shadows, 3D Vibram parallax bootprints, damped Lagarde/Frostbite
 * capillary rain ripples, and live footstep wave trains.
 */
function createAdvancedTerrainMaterial(
  textures: TextureLibrary,
  weatherUniforms: WeatherSurfaceUniforms,
  footUniforms: TerrainFootprintUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.soil.map,
    normalMap: textures.soil.normalMap,
    normalScale: new THREE.Vector2(0.74, 0.74),
    roughness: 0.94,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeatherTime = weatherUniforms.uWeatherTime;
    shader.uniforms.uFootTime = footUniforms.uFootTime ?? weatherUniforms.uWeatherTime;
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;
    shader.uniforms.uWindVec = weatherUniforms.uWindVec;
    shader.uniforms.uGustTurb = weatherUniforms.uGustTurb;
    shader.uniforms.uWeatherMapTex = weatherUniforms.uWeatherMapTex;
    shader.uniforms.uCloudCoverage = weatherUniforms.uCloudCoverage;
    shader.uniforms.uCloudOffset = weatherUniforms.uCloudOffset;
    shader.uniforms.uCloudShadowStrength = weatherUniforms.uCloudShadowStrength;
    shader.uniforms.uSunDir = weatherUniforms.uSunDir;
    shader.uniforms.uMoonDir = weatherUniforms.uMoonDir;
    shader.uniforms.uMoonColor = weatherUniforms.uMoonColor;
    shader.uniforms.uFlashPos = weatherUniforms.uFlashPos;
    shader.uniforms.uFlashDir = weatherUniforms.uFlashDir;
    shader.uniforms.uFlashOn = weatherUniforms.uFlashOn;
    shader.uniforms.uLightningFlash = weatherUniforms.uLightningFlash;
    shader.uniforms.uFogTint = weatherUniforms.uFogTint;
    shader.uniforms.uHeightFogDensity = weatherUniforms.uHeightFogDensity;
    shader.uniforms.uCemeteryCenter = { value: new THREE.Vector2(-28, 4) };
    shader.uniforms.uSoilRough = { value: textures.soil.roughnessMap };
    shader.uniforms.uGravelMap = { value: textures.gravel.map };
    shader.uniforms.uGravelRough = { value: textures.gravel.roughnessMap };
    shader.uniforms.uRockTex = { value: textures.stone.map };
    shader.uniforms.uNoiseTex = weatherUniforms.uNoiseTex;
    shader.uniforms.uBootTex = footUniforms.uBootTex;
    shader.uniforms.uFootRipples = footUniforms.uFootRipples;
    shader.uniforms.uFootA = footUniforms.uFootA;
    shader.uniforms.uFootB = footUniforms.uFootB;
    shader.uniforms.uFootBounds = footUniforms.uFootBounds ?? { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
    shader.uniforms.uRippleBounds = footUniforms.uRippleBounds ?? { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
    if (!mat.userData.uCraters) {
      mat.userData.uCraterCount = { value: 0 };
      mat.userData.uCraters = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) };
      mat.userData.uCraterMeta = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) };
    }
    shader.uniforms.uCraterCount = mat.userData.uCraterCount;
    shader.uniforms.uCraters = mat.userData.uCraters;
    shader.uniforms.uCraterMeta = mat.userData.uCraterMeta;

    shader.vertexShader =
      `
      attribute vec4 aBiome;
      attribute float aBankWet;
      attribute vec2 aTrailStyle;
      uniform int uCraterCount;
      uniform vec4 uCraters[8];
      uniform vec4 uCraterMeta[8];
      varying vec3 vWPos;
      varying vec3 vWNorm;
      varying vec4 vBiome;
      varying float vBankWet;
      varying vec2 vTrailStyle;
      varying float vCraterScorch;
      varying float vCraterLava;
      float umbraEvalCrater(vec2 xz, vec4 cr, vec4 cm) {
        if (cr.z < 0.5) return 0.0;
        vec2 dVec = xz - cr.xy;
        float d = length(dVec);
        if (d >= cr.z * 1.68) return 0.0;
        float ang = atan(dVec.y, dVec.x);
        float warp = 1.0 + 0.065 * sin(ang * 5.0 + cm.w * 3.1) + 0.04 * cos(ang * 9.0 - cm.w * 1.7);
        float uw = (d / cr.z) / warp;
        if (uw >= 1.65) return 0.0;
        float bT = max(0.0, 1.0 - uw * uw);
        float bowl = -cr.w * bT * bT;
        float rD = (uw - 1.04) / 0.28;
        float rim = cm.x * exp(-rD * rD);
        float fade = uw > 1.32 ? 1.0 - clamp((uw - 1.32) / 0.33, 0.0, 1.0) : 1.0;
        return (bowl + rim) * fade;
      }
      ` +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          float _cDelta = 0.0;
          float _cScorch = 0.0;
          float _cLava = 0.0;
          vec3 _cWBase = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vec2 _cGrad = vec2(0.0);
          if (uCraterCount > 0) {
            for (int ci = 0; ci < 8; ci++) {
              if (ci >= uCraterCount) break;
              vec4 cr = uCraters[ci];
              vec4 cm = uCraterMeta[ci];
              float distC = length(_cWBase.xz - cr.xy);
              if (cr.z > 0.5 && distC < cr.z * 2.15) {
                float h0 = umbraEvalCrater(_cWBase.xz, cr, cm);
                float hx = umbraEvalCrater(_cWBase.xz + vec2(0.6, 0.0), cr, cm);
                float hz = umbraEvalCrater(_cWBase.xz + vec2(0.0, 0.6), cr, cm);
                _cDelta += h0;
                _cGrad += vec2(hx - h0, hz - h0) / 0.6;
                float uC = distC / max(cr.z, 0.5);
                _cScorch = max(_cScorch, 1.0 - smoothstep(0.65, 2.05, uC));
                float cool = exp(-max(0.0, cm.y) * 0.028);
                _cLava = max(_cLava, (1.0 - smoothstep(0.22, 1.02, uC)) * cm.z * cool);
              }
            }
            _cDelta = clamp(_cDelta, -7.5, 3.5);
            transformed.y += _cDelta;
          }
          `
        )
        .replace(
          '#include <worldpos_vertex>',
          `
          #include <worldpos_vertex>
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vec3 _adjN = normalize(objectNormal - vec3(_cGrad.x, 0.0, _cGrad.y));
          vWNorm = normalize(mat3(modelMatrix) * _adjN);
          vBiome = aBiome;
          vBankWet = aBankWet;
          vTrailStyle = aTrailStyle;
          vCraterScorch = _cScorch;
          vCraterLava = _cLava;
          `
        );

    shader.fragmentShader =
      `
      uniform float uWeatherTime;
      uniform float uFootTime;
      uniform float uWetness;
      uniform float uRainIntensity;
      uniform vec2 uWindVec;
      uniform float uGustTurb;
      uniform sampler2D uWeatherMapTex;
      uniform float uCloudCoverage;
      uniform vec2 uCloudOffset;
      uniform float uCloudShadowStrength;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform vec3 uMoonColor;
      uniform vec3 uFlashPos;
      uniform vec3 uFlashDir;
      uniform float uFlashOn;
      uniform float uLightningFlash;
      uniform vec3 uFogTint;
      uniform float uHeightFogDensity;
      uniform vec2 uCemeteryCenter;
      uniform sampler2D uSoilRough;
      uniform sampler2D uGravelMap;
      uniform sampler2D uGravelRough;
      uniform sampler2D uRockTex;
      uniform sampler2D uNoiseTex;
      uniform sampler2D uBootTex;
      uniform vec4 uFootRipples[16];
      uniform vec4 uFootA[28];
      uniform vec4 uFootB[28];
      uniform vec4 uFootBounds;
      uniform vec4 uRippleBounds;
      varying vec3 vWPos;
      varying vec3 vWNorm;
      varying vec4 vBiome;
      varying float vBankWet;
      varying vec2 vTrailStyle;
      varying float vCraterScorch;
      varying float vCraterLava;
      uniform int uCraterCount;
      uniform vec4 uCraters[8];
      uniform vec4 uCraterMeta[8];

      vec2 umbraHash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }
      float umbraNoise(vec2 p) {
        return texture2D(uNoiseTex, p * 0.0625).r;
      }
      // Single-pass exact 2D Voronoi perpendicular bisector distance for tectonic crater basalt
      float umbraVoronoiEdge2(vec2 x) {
        vec2 n = floor(x);
        vec2 f = fract(x);
        vec2 mr = vec2(0.0);
        vec2 sr = vec2(0.0);
        float d1 = 8.0;
        float d2 = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = umbraHash22(n + g) * 0.82 + 0.09;
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < d1) { d2 = d1; sr = mr; d1 = d; mr = r; }
            else if (d < d2) { d2 = d; sr = r; }
          }
        }
        vec2 diff = sr - mr;
        float len = length(diff);
        return len > 0.0001 ? max(0.0, dot(0.5 * (mr + sr), diff / len)) : 0.0;
      }
      // AgX-compensated Planck blackbody radiation for volcanic magma fissures
      vec3 umbraBlackbodyAgX(float kelvin) {
        float T = clamp(kelvin, 650.0, 3200.0);
        vec3 lam = vec3(0.615, 0.542, 0.460);
        vec3 ex = clamp(14.38777 / (lam * (T * 0.001)), 0.001, 50.0);
        vec3 rad = 1.0 / (lam * lam * lam * lam * lam * (exp(ex) - 1.0));
        float mx = max(max(rad.r, rad.g), max(rad.b, 1e-6));
        vec3 col = rad / mx;
        float k = clamp((2750.0 - T) / 1850.0, 0.0, 1.0);
        col.g = pow(max(col.g, 0.0), 1.0 + 0.58 * k);
        col.b = pow(max(col.b, 0.0), 1.0 + 1.20 * k);
        float tr = T / 1720.0;
        float sb = tr * tr * tr * tr;
        return col * (sb / (1.0 + sb * 0.16));
      }
      float umbraFbm(vec2 p) {
        float s = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 3; i++) {
          s += a * umbraNoise(p);
          p = rot * p * 2.09 + vec2(3.1, -1.7);
          a *= 0.48;
        }
        return s;
      }
      // Fast 2-octave FBM saving dependent texture fetches on macro terrain tint/mask lookups
      float umbraFbm2(vec2 p) {
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        float s = 0.54 * umbraNoise(p);
        s += 0.28 * umbraNoise(rot * p * 2.09 + vec2(3.1, -1.7));
        return s * 1.22;
      }

      // Analytic Lagarde/Frostbite damped capillary wave packet returning exact spatial height gradient
      vec2 umbraComputeRipple(vec2 uv, float tVal, float freq, float decay) {
        vec2 cell = floor(uv);
        vec2 fuv = fract(uv);
        vec2 qBase = step(vec2(0.5), fuv) - 1.0;
        vec2 grad = vec2(0.0);
        for (int j = 0; j <= 1; j++) {
          for (int i = 0; i <= 1; i++) {
            vec2 off = qBase + vec2(float(i), float(j));
            vec2 cid = cell + off;
            vec2 rnd = umbraHash22(cid);
            float life = fract(tVal + rnd.x);
            vec2 center = off + 0.18 + rnd * 0.64;
            vec2 delta = fuv - center;
            float dist = length(delta);
            float waveFront = life * 0.58;
            float diff = dist - waveFront;
            float env = exp(-diff * diff * decay)
                      * smoothstep(0.0, 0.04, dist)
                      * (1.0 - life) * (1.0 - life);
            float phase = diff * freq;
            vec2 dir = delta / max(dist, 0.002);
            grad += dir * (cos(phase) * env);
          }
        }
        return grad;
      }

      // Triplanar rock projection for steep cliffs & ravine walls (zero vertical stretch!)
      vec3 sampleTriplanarRock(sampler2D tex, vec3 wp, vec3 wn) {
        vec3 blend = abs(wn);
        vec3 b2 = blend * blend;
        blend = b2 * b2;
        blend /= max(blend.x + blend.y + blend.z, 0.0001);
        vec3 cx = texture2D(tex, wp.zy * 0.24).rgb;
        vec3 cy = texture2D(tex, wp.xz * 0.24).rgb;
        vec3 cz = texture2D(tex, wp.xy * 0.24).rgb;
        return cx * blend.x + cy * blend.y + cz * blend.z;
      }
      ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
          vec2 wpXZ = vWPos.xz;
          float tCamDist = length(cameraPosition - vWPos);
          mat2 antiRot = mat2(0.80, -0.60, 0.60, 0.80);

          float _slope = clamp(1.0 - vWNorm.y, 0.0, 1.0);
          float _trail = clamp(vBiome.x, 0.0, 1.0);
          float _moist = clamp(vBiome.y, 0.0, 1.0);
          float _rockMask = clamp(smoothstep(0.16, 0.42, _slope) + vBiome.z * smoothstep(0.12, 0.38, _slope), 0.0, 1.0);
          float _puddleBias = clamp(vBiome.w, 0.0, 1.0);

          // Dual-scale rotated anti-tiling soil & gravel samples (zero double-multiply!)
          vec3 soilClose = texture2D(map, wpXZ * 0.62).rgb;
          vec3 soilMacro = texture2D(map, antiRot * wpXZ * 0.17 + vec2(0.37, -0.61)).rgb;
          vec3 soilMix = mix(soilClose, soilClose * soilMacro * 2.05, 0.45);

          vec3 gravClose = texture2D(uGravelMap, wpXZ * 0.70).rgb;
          vec3 gravMacro = texture2D(uGravelMap, antiRot * wpXZ * 0.20 + vec2(-0.41, 0.29)).rgb;
          vec3 gravMix = mix(gravClose, gravClose * gravMacro * 2.1, 0.40);

          // Height-based pebble splatting along forest trails, differentiated by trail tier
          float _tierCode = clamp(vTrailStyle.x, 0.0, 1.0);
          float _myst = clamp(vTrailStyle.y, 0.0, 1.0);
          float _mainWeight = smoothstep(0.65, 0.98, _tierCode);
          float hSoil = dot(soilClose, vec3(0.32, 0.50, 0.18)) * 1.45;
          float hGrav = dot(gravClose, vec3(0.35, 0.48, 0.17)) * 1.65;
          float hDetail = umbraNoise(wpXZ * 8.5) * 0.18 + umbraNoise(wpXZ * 19.0) * 0.10;
          float macroEdge = umbraFbm2(wpXZ * 0.21 + vec2(1.4, -2.3));
          float trailStrength = mix(0.66, 1.0, _mainWeight) * (1.0 - _myst * 0.34);
          float pathBias = clamp(_trail * trailStrength + (macroEdge - 0.5) * 0.32, 0.0, 1.0);
          float gravWeight = smoothstep(-0.14, 0.16, (hGrav + pathBias * 0.92) - (hSoil + (1.0 - pathBias) * 0.58));
          vec3 baseAlbedo = mix(soilMix, gravMix, gravWeight);
          float surfHeight = mix(hSoil, hGrav, gravWeight) + hDetail;

          // Subtle boreal moss & pine-needle macro tint modulation (preserves real texture contrast!)
          float _macroVar = umbraFbm2(wpXZ * 0.075 + vec2(-3.2, 5.1));
          float _midVar = umbraNoise(wpXZ * 0.21 + vec2(4.7, -3.1));
          vec3 _biomeTint = mix(vec3(1.06, 0.90, 0.74), vec3(0.76, 1.08, 0.72), smoothstep(0.30, 0.75, _moist));
          // Main road = packed warm gravel + faint dark rut contrast; Secondary = damp earth & pine needles
          float _rutNoise = umbraNoise(wpXZ * vec2(0.85, 0.22) + vec2(2.3, -1.7));
          vec3 _mainTint = mix(vec3(1.02, 0.97, 0.90), vec3(1.10, 1.04, 0.96), smoothstep(0.35, 0.72, _rutNoise));
          vec3 _roadTint = mix(vec3(0.86, 0.78, 0.67), _mainTint, _mainWeight);
          _biomeTint = mix(_biomeTint, _roadTint, _trail * 0.80);
          baseAlbedo *= _biomeTint * mix(0.74, 1.18, _macroVar);

          // Mysterious forgotten paths: cool ash-slate undertone + pale embedded stepping stones
          if (_myst > 0.02) {
            float _flagNoise = umbraNoise(wpXZ * 1.65 + vec2(1.7, -3.3)) * 0.68 + umbraNoise(wpXZ * 4.8) * 0.32;
            float _slateFleck = smoothstep(0.56, 0.80, _flagNoise) * _myst;
            vec3 _mystGround = mix(baseAlbedo * vec3(0.82, 0.90, 0.87), vec3(0.30, 0.34, 0.33), _slateFleck * 0.58);
            baseAlbedo = mix(baseAlbedo, _mystGround, _myst * 0.76);
            surfHeight += _slateFleck * 0.06;
          }

          // Triplanar rock cliffs with subtle horizontal geological strata (skipped on flat soil/trails!)
          vec3 _rockTex = vec3(0.0);
          if (_rockMask > 0.005) {
            _rockTex = sampleTriplanarRock(uRockTex, vWPos, vWNorm) * vec3(0.64, 0.66, 0.69);
            float _strata = 0.84 + 0.16 * sin(vWPos.y * 2.4 + umbraNoise(wpXZ * 0.18) * 3.5);
            baseAlbedo = mix(baseAlbedo, _rockTex * _strata * (0.82 + 0.30 * _midVar), _rockMask);
          }

          // North-facing damp mossy lichen sheen on sheltered rock & slopes
          float _northMoss = clamp(-vWNorm.z * 0.5 + 0.5, 0.0, 1.0) * _moist * (1.0 - _trail) * 0.40;
          baseAlbedo = mix(baseAlbedo, vec3(0.085, 0.15, 0.068), _northMoss * 0.42);

          // Height-driven localized rainwater puddles (only in basins/low spots, never whole forest flat)
          vec2 pWarp = vec2(umbraNoise(wpXZ * 0.14 + vec2(2.1, -4.3)), umbraNoise(wpXZ * 0.14 + vec2(-5.7, 1.9))) * 0.58;
          float wLevel = umbraFbm2(wpXZ * 0.17 + pWarp + vec2(3.1, -7.4)) + _puddleBias * 0.24 + _trail * 0.08;
          float wDiff = (wLevel - mix(0.84, 0.66, uWetness)) - (surfHeight * 0.28) - _rockMask * 0.55;
          float wetZone = clamp(smoothstep(-0.14, 0.02, wDiff) * uWetness + _puddleBias * uWetness * 0.30, 0.0, 1.0);
          float waterDepth = smoothstep(0.0, 0.075, wDiff) * smoothstep(0.22, 0.90, uWetness) * (1.0 - _rockMask);

          // Porosity darkening when wet (fast algebraic curve replacing pow(..., 1.22))
          vec3 darkPorous = baseAlbedo * mix(vec3(1.0), baseAlbedo, 0.22) * 0.64;
          baseAlbedo = mix(baseAlbedo, darkPorous, clamp(wetZone * 0.72 + uWetness * 0.18, 0.0, 0.85));
          baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.55, 0.63, 0.72), waterDepth * 0.66);

          // River & swamp bank wet mud / rounded cobble transition (replaces abrupt water edge!)
          float bankMask = smoothstep(0.04, 0.88, vBankWet);
          if (bankMask > 0.01) {
            float bankNoise = umbraFbm2(wpXZ * 0.55 + vec2(-2.3, 4.1));
            float cobbleSel = smoothstep(0.32, 0.72, gravMix.r * 1.4 + bankNoise * 0.5 - 0.15);
            vec3 riverMud = vec3(0.045, 0.036, 0.026) * (0.78 + 0.44 * bankNoise);
            vec3 bankRock = _rockMask > 0.005 ? _rockTex : sampleTriplanarRock(uRockTex, vWPos, vWNorm) * vec3(0.64, 0.66, 0.69);
            vec3 wetCobble = bankRock * vec3(0.46, 0.49, 0.50);
            vec3 bankCol = mix(riverMud, wetCobble, cobbleSel * 0.58);
            baseAlbedo = mix(baseAlbedo, bankCol, bankMask * 0.78);
          }

          // Dynamic cloud shadow modulation across terrain
          vec2 _cUv = wpXZ * 0.0022 + uCloudOffset;
          float _cDens = texture2D(uWeatherMapTex, _cUv).r;
          float _cShadow = 1.0 - smoothstep(0.45, 0.82, _cDens) * uCloudCoverage * uCloudShadowStrength * 0.45;
          baseAlbedo *= _cShadow;

          // Swirling mud/silt cloud + churning lacy foam wake from live footsteps (culled past 20m)
          float footStir = 0.0;
          float footFoam = 0.0;
          bool inRippleBounds = wpXZ.x >= uRippleBounds.x && wpXZ.x <= uRippleBounds.z && wpXZ.y >= uRippleBounds.y && wpXZ.y <= uRippleBounds.w;
          if (inRippleBounds && tCamDist < 20.0 && (waterDepth > 0.02 || wetZone > 0.35)) {
            for (int k = 0; k < 16; k++) {
              vec4 rp = uFootRipples[k];
              float rAge = uFootTime - rp.z;
              if (rp.w > 0.02 && rAge >= 0.0 && rAge < 2.2) {
                float rd = length(wpXZ - rp.xy);
                float plumeRad = 0.14 + rAge * 0.18;
                if (rd < plumeRad + 0.52) {
                  float sw = umbraFbm(wpXZ * 7.8 + vec2(rAge * 0.65, -rAge * 0.45));
                  float pMask = (1.0 - smoothstep(plumeRad * 0.25, plumeRad + 0.14, rd))
                              * (1.0 - smoothstep(0.25, 2.2, rAge))
                              * rp.w;
                  footStir = max(footStir, pMask * smoothstep(0.22, 0.8, sw));

                  if (rAge < 1.15 && waterDepth > 0.06) {
                    float fRad = 0.08 + rAge * 0.58;
                    float fBand = exp(-pow((rd - fRad) / (0.09 + rAge * 0.11), 2.0));
                    float fCenter = (1.0 - smoothstep(0.0, 0.26, rd)) * (1.0 - smoothstep(0.0, 0.55, rAge));
                    float lacy = umbraFbm(wpXZ * 13.5 + vec2(-rAge * 0.9, rAge * 0.7));
                    float fDecay = (1.0 - smoothstep(0.18, 1.15, rAge)) * smoothstep(0.0, 0.04, rAge) * rp.w;
                    footFoam = max(footFoam, (fBand * 0.95 + fCenter * 0.85) * smoothstep(0.32, 0.78, lacy) * fDecay);
                  }
                }
              }
            }
            baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.72, 0.66, 0.58), footStir * waterDepth * 0.44);
            baseAlbedo = mix(baseAlbedo, vec3(0.24, 0.29, 0.36), clamp(footFoam * waterDepth * 0.68, 0.0, 0.55));
          }

          // Real-time 3D Vibram bootprints carved directly into the active terrain soil/mud/gravel (culled past 22m)
          float footCavity = 0.0;
          float footLip = 0.0;
          float footWaterPool = 0.0;
          float footAO = 1.0;
          vec2 footNormGrad = vec2(0.0);
          vec3 camToP = normalize(cameraPosition - vWPos);
          bool inFootBounds = wpXZ.x >= uFootBounds.x && wpXZ.x <= uFootBounds.z && wpXZ.y >= uFootBounds.y && wpXZ.y <= uFootBounds.w;
          if (inFootBounds && tCamDist < 22.0) {
            for (int i = 0; i < 28; i++) {
              vec4 fa = uFootA[i];
              vec4 fb = uFootB[i];
              if (fb.y < 0.02) continue;
              vec2 dF = wpXZ - fa.xy;
              if (abs(dF.x) > 0.36 || abs(dF.y) > 0.36) continue;
              float fAge = uFootTime - fa.w;
              if (fAge < 0.0 || fAge >= fb.w) continue;

              float cs = cos(fa.z);
              float sn = sin(fa.z);
              vec2 fwdB = vec2(-sn, -cs);
              vec2 rightB = vec2(cs, -sn);
              float lR = dot(dF, rightB);
              float lF = dot(dF, fwdB) * (1.0 - fb.z * 0.14);
              vec2 buv = vec2(lR / 0.28 + 0.5, lF / 0.46 + 0.5);
              if (buv.x <= 0.002 || buv.x >= 0.998 || buv.y <= 0.002 || buv.y >= 0.998) continue;

              float isLeft = fb.x < 0.0 ? 1.0 : 0.0;
              if (isLeft > 0.5) buv.x = 1.0 - buv.x;

              // Progressive heel-to-toe stamp wave
              float stamp = clamp(fAge / 0.16, 0.0, 1.0);
              float rollM = smoothstep(buv.y - 0.18, buv.y + 0.09, stamp * 1.24);
              float erode = 1.0 - smoothstep(fb.w * 0.52, fb.w, fAge);
              float wMask = rollM * erode * fb.y;
              if (wMask < 0.01) continue;

              // 2-step perspective parallax shift so mud cavities feel genuinely recessed
              vec2 viewLocal = vec2(dot(camToP.xz, rightB) * (isLeft > 0.5 ? -1.0 : 1.0), dot(camToP.xz, fwdB));
              float hPre = texture2D(uBootTex, buv).r;
              vec2 pOff = -viewLocal * ((0.5 - hPre) * 0.032 * wMask / max(0.35, camToP.y));
              vec2 uvP = clamp(buv + pOff, 0.002, 0.998);

              vec4 bd = texture2D(uBootTex, uvP);
              float cav = bd.g * wMask;
              float lip = bd.b * wMask;
              float surfCode = floor(abs(fb.x) - 0.5); // 0=gravel, 1=mud, 2=puddle
              float poolFill = surfCode > 1.5
                ? smoothstep(0.15, 2.2, fAge) * 0.95 + 0.15
                : surfCode > 0.5
                  ? smoothstep(1.2, 10.5, fAge) * 0.72 + wetZone * 0.25
                  : wetZone * 0.35 + smoothstep(4.0, 16.0, fAge) * 0.28;

              footCavity = max(footCavity, cav);
              footLip = max(footLip, lip);
              footWaterPool = max(footWaterPool, cav * clamp(poolFill, 0.0, 1.0));
              footAO = min(footAO, mix(1.0, clamp(0.18 + bd.r * 1.48, 0.18, 1.0), max(cav, lip * 0.72)));

              // Physical heightfield normal gradient carving from boot sole texture
              vec2 texel = vec2(1.0 / 256.0, 1.0 / 512.0) * 1.45;
              float hL = texture2D(uBootTex, uvP - vec2(texel.x, 0.0)).r;
              float hR = texture2D(uBootTex, uvP + vec2(texel.x, 0.0)).r;
              float hD = texture2D(uBootTex, uvP - vec2(0.0, texel.y)).r;
              float hU = texture2D(uBootTex, uvP + vec2(0.0, texel.y)).r;
              float flipSign = isLeft > 0.5 ? -1.0 : 1.0;
              float nAmp = mix(9.2, 15.8, clamp(surfCode * 0.5, 0.0, 1.0)) * wMask;
              footNormGrad += (rightB * (flipSign * (hR - hL)) + fwdB * (hU - hD)) * nAmp;
            }
          }

          vec3 rawMud = vec3(0.014, 0.009, 0.005);
          baseAlbedo = mix(baseAlbedo, rawMud, footCavity * 0.86 * (1.0 - waterDepth * 0.60));
          baseAlbedo = mix(baseAlbedo, rawMud * 2.15, footLip * 0.60 * (1.0 - waterDepth * 0.70));
          baseAlbedo *= footAO;

          // Real-time meteor crater charring, blasted basalt & ash scorch ring
          vec3 _craterEmissive = vec3(0.0);
          if (vCraterScorch > 0.005) {
            float _cNoise = umbraFbm(wpXZ * 0.85);
            float _cFine = umbraFbm2(wpXZ * 3.4);
            float _scorchMask = clamp(vCraterScorch * (0.72 + _cNoise * 0.55), 0.0, 1.0);
            vec3 _basalt = mix(vec3(0.010, 0.009, 0.010), vec3(0.036, 0.030, 0.028), _cFine);
            vec3 _ashRing = vec3(0.052, 0.048, 0.046);
            vec3 _scorchCol = mix(_ashRing, _basalt, smoothstep(0.2, 0.85, vCraterScorch));
            baseAlbedo = mix(baseAlbedo, _scorchCol, _scorchMask * 0.98);
            if (vCraterLava > 0.005) {
              // Domain-warped Voronoi tectonic basalt plates with recessed molten magma fissures
              vec2 _cw = vec2(umbraFbm2(wpXZ * 0.55) - 0.5, umbraFbm2(wpXZ * 0.55 + vec2(4.7, -2.9)) - 0.5) * 0.48;
              vec2 _cw2 = vec2(_cFine - 0.5, umbraNoise(wpXZ * 2.8 + vec2(9.1, 3.3)) - 0.5) * 0.12;
              vec2 _vp = wpXZ * 0.68 + _cw + _cw2;
              float _pEdge = umbraVoronoiEdge2(_vp);
              float _hEdge = umbraVoronoiEdge2(_vp * 2.35 + vec2(3.7, -5.1));
              float _mainCrack = smoothstep(0.088, 0.008, _pEdge);
              float _hairCrack = smoothstep(0.042, 0.005, _hEdge) * 0.56;
              float _vein = clamp(_mainCrack + _hairCrack, 0.0, 1.0);
              // Darken quenched basalt slab interiors between glowing fissures
              baseAlbedo *= mix(0.45, 1.0, smoothstep(0.04, 0.22, _pEdge));
              float _coreHeat = pow(clamp(vCraterLava, 0.0, 1.0), 1.35);
              float _flow = umbraFbm2(wpXZ * 0.9 + vec2(0.0, -uWeatherTime * 0.18));
              float _pulse = 0.86 + 0.14 * sin(uWeatherTime * 2.8 + _cNoise * 10.0 + _flow * 5.0);
              float _kelvin = 880.0 + clamp(_vein * _coreHeat * (0.85 + _flow * 0.55) * _pulse, 0.0, 1.35) * 1450.0;
              _craterEmissive = umbraBlackbodyAgX(_kelvin) * _vein * vCraterLava * 1.45;
            }
          }

          diffuseColor.rgb = baseAlbedo;
          `
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
          #include <emissivemap_fragment>
          totalEmissiveRadiance += _craterEmissive;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
          #include <roughnessmap_fragment>
          float soilRough = texture2D(uSoilRough, wpXZ * 0.62).g;
          float gravRough = texture2D(uGravelRough, wpXZ * 0.70).g;
          // Authentic matte-satin soil/needle floor vs crushed wet gravel pebbles
          float dryRough = mix(clamp(soilRough * 1.04, 0.82, 0.96), clamp(gravRough * 1.06, 0.66, 0.94), gravWeight);
          dryRough = mix(dryRough, 0.90, _rockMask);
          float wetRough = mix(dryRough, 0.54, wetZone);
          // Damp slick river mud & water-darkened rounded bank stones (0.18..0.38)
          float bankRoughTarget = mix(0.24, 0.36, gravWeight);
          wetRough = mix(wetRough, bankRoughTarget, bankMask * 0.84);
          roughnessFactor = mix(wetRough, 0.042, waterDepth);
          // Smooth wet clay inside bootprint cavity; mirror-flat rainwater-filled lugs
          roughnessFactor = mix(roughnessFactor, 0.19, footCavity * 0.88);
          roughnessFactor = mix(roughnessFactor, 0.042, footWaterPool * 0.96);
          roughnessFactor = mix(roughnessFactor, 0.62, footFoam * 0.55);
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          #include <normal_fragment_maps>
          float camDistT = length(vViewPosition);
          // 1. High-frequency close-up stone/needle micro-grit normal (skipped past 15m!)
          float detailFade = clamp(1.0 - camDistT / 15.0, 0.0, 1.0);
          if (detailFade > 0.01 && waterDepth < 0.96) {
            float epsM = 0.018;
            float d0 = umbraNoise(wpXZ * 18.0) * 0.55 + umbraNoise(wpXZ * 42.0) * 0.45;
            float dxM = umbraNoise((wpXZ + vec2(epsM, 0.0)) * 18.0) * 0.55 + umbraNoise((wpXZ + vec2(epsM, 0.0)) * 42.0) * 0.45;
            float dzM = umbraNoise((wpXZ + vec2(0.0, epsM)) * 18.0) * 0.55 + umbraNoise((wpXZ + vec2(0.0, epsM)) * 42.0) * 0.45;
            vec3 gritGradW = vec3(-(dxM - d0), 0.0, -(dzM - d0)) * (1.2 * detailFade * (1.0 - waterDepth * 0.95));
            normal = normalize(normal + mat3(viewMatrix) * gritGradW);
          }

          // 1b. Carve real 3D Vibram bootprint relief directly into active terrain normal
          if (dot(footNormGrad, footNormGrad) > 0.0001) {
            vec3 fpGradW = vec3(-footNormGrad.x, 0.0, -footNormGrad.y) * (1.0 - footWaterPool * 0.72);
            normal = normalize(normal + mat3(viewMatrix) * fpGradW);
          }

          // 2. Hyperreal 3-layer damped Lagarde/Frostbite capillary rain ripples + wind-driven cat's-paw streaks + live footstep wave trains
          float ripMask = clamp(waterDepth * 1.0 + wetZone * 0.25, 0.0, 1.0);
          if (ripMask > 0.02 && camDistT < 26.0) {
            float rFade = smoothstep(26.0, 3.0, camDistT) * clamp(waterDepth * 1.0 + wetZone * 0.14, 0.0, 1.0);
            mat2 rRot1 = mat2(0.84, -0.54, 0.54, 0.84);
            mat2 rRot2 = mat2(-0.42, -0.91, 0.91, -0.42);
            // Layer A: heavy storm drop craters (bold damped concentric ring)
            vec2 rip1 = umbraComputeRipple(wpXZ * 1.38, uWeatherTime * 0.92, 44.0, 44.0);
            // Layer B: medium steady raindrop trains
            vec2 rip2 = umbraComputeRipple(rRot1 * wpXZ * 2.48 + vec2(3.7, -2.1), uWeatherTime * 1.24 + 0.37, 56.0, 58.0);
            // Layer C: high-frequency dense drizzle micro-stipple (gated close for crisp shimmer)
            vec2 rip3 = camDistT < 13.0
              ? umbraComputeRipple(rRot2 * wpXZ * 4.10 + vec2(-5.2, 1.9), uWeatherTime * 1.62 + 0.71, 68.0, 74.0) * smoothstep(13.0, 5.0, camDistT)
              : vec2(0.0);
            // Travelling storm gust front synchronized with VolumetricAtmosphereSystem squall waves
            vec2 wDir = normalize(uWindVec + vec2(0.0001));
            float wAlong = dot(wpXZ, wDir);
            float wCross = dot(wpXZ, vec2(-wDir.y, wDir.x));
            float gWarp = sin(wCross * 0.048 + uWeatherTime * 0.19) * 1.45 + cos(wAlong * 0.022 - wCross * 0.031) * 0.85;
            float gP1 = 0.5 + 0.5 * sin(wAlong * 0.055 - uWeatherTime * 1.18 + gWarp);
            float gP2 = 0.5 + 0.5 * sin(wAlong * 0.115 - uWeatherTime * 2.05 + wCross * 0.072);
            float gustWave = (gP1 * gP1 * 0.72 + gP2 * gP2 * 0.28) * clamp(0.35 + uGustTurb * 0.65, 0.25, 1.35);

            // Wind-driven directional cat's-paw ripples surging swiftly inside passing gust streaks
            float wSpd = clamp(length(uWindVec) * 0.42, 0.45, 4.4) * (0.65 + gustWave * 0.95);
            float wPhase1 = wAlong * 15.0 - uWeatherTime * (2.8 + wSpd);
            float wPhase2 = wCross * 10.5 + uWeatherTime * 1.9 + gWarp * 0.6;
            vec2 breeze = (wDir * cos(wPhase1) * sin(wPhase2) + vec2(-wDir.y, wDir.x) * sin(wPhase1 * 0.72 + 1.1) * 0.44)
                        * ((0.024 + 0.048 * gustWave) * (0.45 + 0.55 * clamp(uRainIntensity + uGustTurb * 0.35, 0.0, 1.0)));
            vec2 rainGrad = (rip1 * 0.62 + rip2 * 0.44 + rip3 * 0.28) * (0.56 * uRainIntensity) + breeze;

            vec2 footGrad = vec2(0.0);
            float footBoost = 0.0;
            if (inRippleBounds) {
            for (int k = 0; k < 16; k++) {
              vec4 rp = uFootRipples[k];
              float rAge = uFootTime - rp.z;
              if (rp.w > 0.01 && rAge >= 0.0 && rAge < 4.6) {
                vec2 dVec = wpXZ - rp.xy;
                float rd = length(dVec);
                if (rd < 3.1) {
                  float rad1 = 0.07 + rAge * (1.06 - rAge * 0.068);
                  float w1 = 0.08 + rAge * 0.04;
                  float df1 = rd - rad1;
                  float env1 = exp(-(df1 * df1) / (w1 * w1));

                  float rad2 = 0.045 + rAge * (0.68 - rAge * 0.04);
                  float w2 = 0.068 + rAge * 0.03;
                  float df2 = rd - rad2;
                  float env2 = exp(-(df2 * df2) / (w2 * w2)) * 0.72;

                  float rad3 = 0.03 + rAge * (0.40 - rAge * 0.02);
                  float df3 = rd - rad3;
                  float env3 = exp(-(df3 * df3) / 0.009) * 0.46;

                  float ang = atan(dVec.y, dVec.x);
                  float wobble = 0.84 + 0.16 * sin(ang * 5.0 + rp.x * 3.7) * cos(ang * 3.0 - rp.y * 2.9);

                  float envFade = (1.0 - smoothstep(0.0, 4.6, rAge))
                                * smoothstep(0.0, 0.045, rAge)
                                * smoothstep(0.04, 0.22, rd)
                                * exp(-rd * 0.44)
                                * rp.w * wobble;
                  float slope = (sin(df1 * 32.0) * env1 + sin(df2 * 46.0) * env2 + sin(df3 * 62.0) * env3) * envFade;
                  vec2 rDir = dVec / max(rd, 0.012);
                  footGrad += rDir * (slope * 1.12);
                  footBoost = max(footBoost, (env1 + env2 * 0.6 + env3 * 0.4) * envFade);
                }
              }
            }
            }

            vec2 totalGrad = rainGrad * rFade + footGrad * clamp(waterDepth * 1.0 + wetZone * 0.36, 0.0, 1.0);
            vec3 waterNormW = normalize(vec3(-totalGrad.x, 1.0, -totalGrad.y));
            vec3 waterNormV = normalize(mat3(viewMatrix) * waterNormW);
            float blendW = clamp(waterDepth * 0.96 + wetZone * 0.10 + footBoost * wetZone * 0.35, 0.0, 1.0);
            normal = normalize(mix(normal, waterNormV, blendW));
          }
          `
        )
        .replace(
          '#include <dithering_fragment>',
          `{
            vec3 _toHit = vWPos - cameraPosition;
            float tDist = length(_toHit);
            vec3 _rd = _toHit / max(tDist, 0.001);
            vec2 _fWDir = normalize(uWindVec + vec2(0.0001));

            // 1. Synchronized rolling storm gust front across wet ground (skimming spindrift sheen)
            float _fAlong = dot(vWPos.xz, _fWDir);
            float _fCross = dot(vWPos.xz, vec2(-_fWDir.y, _fWDir.x));
            float _fWarp = sin(_fCross * 0.048 + uWeatherTime * 0.19) * 1.45 + cos(_fAlong * 0.022 - _fCross * 0.031) * 0.85;
            float _gP1 = 0.5 + 0.5 * sin(_fAlong * 0.055 - uWeatherTime * 1.18 + _fWarp);
            float _gP2 = 0.5 + 0.5 * sin(_fAlong * 0.115 - uWeatherTime * 2.05 + _fCross * 0.072);
            float _gustFront = (_gP1 * _gP1 * 0.72 + _gP2 * _gP2 * 0.28);

            // Subtle grazing wind-sheared water-mist film skimming puddles & damp soil during storm gusts
            float _stormAct = smoothstep(0.18, 0.85, uRainIntensity) * clamp(uGustTurb, 0.0, 1.35);
            if (_stormAct > 0.01 && tDist < 42.0) {
              float _spindriftTex = umbraFbm2(vec2(_fAlong * 0.16 - uWeatherTime * 1.35, _fCross * 0.42 + uWeatherTime * 0.12));
              float _graz = pow(1.0 - clamp(abs(_rd.y), 0.0, 1.0), 2.4);
              float _wetBoost = 0.35 + clamp(waterDepth * 0.85 + wetZone * 0.45, 0.0, 1.0) * 0.65;
              float _sdMask = _gustFront * smoothstep(0.42, 0.90, _spindriftTex) * _graz * _wetBoost * _stormAct
                            * smoothstep(5.0, 11.5, tDist) * (1.0 - smoothstep(18.0, 42.0, tDist));
              float _sdFlash = 0.0;
              if (uFlashOn > 0.02) {
                vec3 _fp = vWPos - uFlashPos;
                float _fd = length(_fp);
                float _cone = smoothstep(0.68, 0.94, dot(_fp / max(_fd, 0.001), normalize(uFlashDir)));
                _sdFlash = _cone / (1.0 + _fd * _fd * 0.032) * uFlashOn;
              }
              vec3 _sdCol = uFogTint * 1.04 + uMoonColor * 0.04 + vec3(0.12, 0.17, 0.26) * (uLightningFlash / (1.0 + uLightningFlash * 0.7))
                          + vec3(0.92, 0.80, 0.58) * _sdFlash * 0.18;
              gl_FragColor.rgb = mix(gl_FragColor.rgb, _sdCol, clamp(_sdMask * 0.07, 0.0, 0.065));
            }

            // 2. Analytical exponential height-fog integral + 2-point stratified domain-warped valley banks
            float _cemD2 = dot(vWPos.xz - uCemeteryCenter, vWPos.xz - uCemeteryCenter);
            float _cryptD2 = dot(vWPos.xz - vec2(-18.0, -248.0), vWPos.xz - vec2(-18.0, -248.0));
            float _swD2 = dot(vWPos.xz - vec2(-168.0, 150.0), vWPos.xz - vec2(-168.0, 150.0));
            float _basin = 1.0
              + exp(-_cemD2 / 1450.0) * 0.92
              + exp(-_cryptD2 / 2200.0) * 0.84
              + exp(-_swD2 / 4600.0) * 1.18
              + vBankWet * 0.52;

            vec2 _driftA = _fWDir * (uWeatherTime * 0.035) + vec2(0.0, -uWeatherTime * 0.015);
            vec2 _midXZ = mix(cameraPosition.xz, vWPos.xz, 0.42);
            vec2 _farXZ = mix(cameraPosition.xz, vWPos.xz, 0.78);
            float _bankA = umbraFbm2(_midXZ * 0.042 + _driftA);
            float _bankB = umbraFbm2(_farXZ * 0.026 - _driftA * 0.65 + vec2(4.7, -2.3));
            float _bankMod = mix(0.62, 1.44, _bankA * 0.56 + _bankB * 0.44);

            // Closed-form exponential height integral (numerically safe as dy -> 0)
            float _k = 0.34;
            float _dy = vWPos.y - cameraPosition.y;
            float _kDy = _k * _dy;
            float _hAvg = abs(_kDy) < 0.001 ? (1.0 - 0.5 * _kDy + _kDy * _kDy * 0.1667) : (1.0 - exp(-_kDy)) / _kDy;
            float _startBase = exp(-_k * max(-3.0, cameraPosition.y - 0.25));
            float _sigma = uHeightFogDensity * 2.15 * _basin * _bankMod;
            float _tau = max(0.0, _sigma * min(tDist, 140.0) * _startBase * max(0.0, _hAvg));
            float _hFog = 1.0 - exp(-_tau);

            // Physically grounded cool slate scattering with Mie moonlight, flashlight cone & lightning
            float _moonVis = smoothstep(-0.04, 0.22, uMoonDir.y);
            float _mCos = dot(_rd, normalize(uMoonDir + vec3(0.0, 0.0001, 0.0)));
            float _mieMoon = (1.0 - 0.27) / (4.0 * 3.14159 * pow(max(0.12, 1.27 - 1.04 * _mCos), 1.5)) * _moonVis;
            vec3 _fogCol = uFogTint * (0.86 + _mieMoon * 0.48) + uMoonColor * (0.045 * _moonVis);
            _fogCol += vec3(0.18, 0.26, 0.42) * (uLightningFlash / (1.0 + uLightningFlash * 0.78)) * 0.48;

            if (uFlashOn > 0.02 && tDist < 46.0) {
              vec3 _fpS = mix(cameraPosition, vWPos, 0.55) - uFlashPos;
              float _fdS = length(_fpS);
              float _fCone = smoothstep(0.70, 0.94, dot(_fpS / max(_fdS, 0.001), normalize(uFlashDir)));
              float _fAtt = _fCone / (1.0 + _fdS * _fdS * 0.042);
              _fogCol += vec3(0.95, 0.82, 0.58) * _fAtt * uFlashOn * 0.26;
            }
            _fogCol = _fogCol / (vec3(1.0) + _fogCol * 0.65);

            gl_FragColor.rgb = mix(gl_FragColor.rgb, _fogCol, clamp(_hFog * 0.42, 0.0, 0.42));
          }
          #include <dithering_fragment>`
        );
  };
  mat.customProgramCacheKey = () => 'umbra_openworld_terrain_v7';
  return mat;
}

/**
 * Depth-aware optical Beer-Lambert + calm Fresnel + stagnant peat/duckweed mottling
 * + damped capillary rain ripples + scene FogExp2 matching shader for river, swamp & lake.
 */
function createOpticalWaterMaterial(weatherUniforms: WeatherSurfaceUniforms, isSwamp: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: weatherUniforms.uWeatherTime,
      uRainIntensity: weatherUniforms.uRainIntensity,
      uSunDir: weatherUniforms.uSunDir,
      uMoonDir: weatherUniforms.uMoonDir,
      uMoonColor: weatherUniforms.uMoonColor,
      uSkyZenithColor: weatherUniforms.uSkyZenithColor,
      uFogTint: weatherUniforms.uFogTint,
      uHeightFogDensity: weatherUniforms.uHeightFogDensity,
      uFlashPos: weatherUniforms.uFlashPos,
      uFlashDir: weatherUniforms.uFlashDir,
      uFlashOn: weatherUniforms.uFlashOn,
      uWeatherMapTex: weatherUniforms.uWeatherMapTex,
      uCloudCoverage: weatherUniforms.uCloudCoverage,
      uCloudOffset: weatherUniforms.uCloudOffset,
      uLightningFlash: weatherUniforms.uLightningFlash,
      uIsSwamp: { value: isSwamp ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aFlow;
      attribute float aWaterDepth;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec2 vFlow;
      varying float vDepth;
      void main() {
        vUv = uv;
        vFlow = aFlow;
        vDepth = aWaterDepth;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uRainIntensity;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform vec3 uMoonColor;
      uniform vec3 uSkyZenithColor;
      uniform vec3 uFogTint;
      uniform float uHeightFogDensity;
      uniform vec3 uFlashPos;
      uniform vec3 uFlashDir;
      uniform float uFlashOn;
      uniform sampler2D uWeatherMapTex;
      uniform float uCloudCoverage;
      uniform vec2 uCloudOffset;
      uniform float uLightningFlash;
      uniform float uIsSwamp;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec2 vFlow;
      varying float vDepth;

      float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      vec2 wHash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }
      float wNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p), u = f*f*(3.0-2.0*f);
        return mix(mix(wHash(i), wHash(i+vec2(1.,0.)), u.x), mix(wHash(i+vec2(0.,1.)), wHash(i+vec2(1.,1.)), u.x), u.y);
      }
      float wFbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 r = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          v += a * wNoise(p);
          p = r * p * 2.05 + vec2(3.1, -1.7);
          a *= 0.5;
        }
        return v;
      }
      vec2 wComputeRipple(vec2 uv, float tVal, float freq, float decay) {
        vec2 cell = floor(uv);
        vec2 fuv = fract(uv);
        vec2 qBase = step(vec2(0.5), fuv) - 1.0;
        vec2 grad = vec2(0.0);
        for (int j = 0; j <= 1; j++) {
          for (int i = 0; i <= 1; i++) {
            vec2 off = qBase + vec2(float(i), float(j));
            vec2 rnd = wHash22(cell + off);
            float life = fract(tVal + rnd.x);
            vec2 delta = fuv - (off + 0.18 + rnd * 0.64);
            float dist = length(delta);
            float diff = dist - life * 0.56;
            float env = exp(-diff * diff * decay) * smoothstep(0.0, 0.04, dist) * (1.0 - life) * (1.0 - life);
            grad += (delta / max(dist, 0.002)) * (cos(diff * freq) * env);
          }
        }
        return grad;
      }

      void main() {
        // Real terrain-relative shoreline clip: zero opaque floating slabs over dry banks!
        float edgeBreak = (wNoise(vWorldPos.xz * 0.65) - 0.5) * 0.045;
        float effDepth = vDepth + edgeBreak;
        if (effDepth <= 0.006) discard;

        // Avoid blinding underside slab if camera ever dips near/below surface plane
        float camAbove = cameraPosition.y - vWorldPos.y;
        float camDist = length(cameraPosition - vWorldPos);
        if (camAbove < -0.05 && camDist < 12.0) discard;

        bool isStagnant = uIsSwamp > 0.5;
        vec2 flowDir = isStagnant ? vec2(0.08, 0.05) : normalize(vFlow + vec2(0.0001));
        float waveSpdA = isStagnant ? 0.035 : 0.88;
        float waveSpdB = isStagnant ? 0.024 : 1.28;
        vec2 uvA = vWorldPos.xz * (isStagnant ? 0.62 : 0.52) - flowDir * (uTime * waveSpdA);
        vec2 uvB = vWorldPos.xz * (isStagnant ? 1.28 : 1.05) - flowDir * (uTime * waveSpdB) + vec2(3.1, -2.4);

        float n1 = wNoise(uvA);
        float n2 = wNoise(uvB);
        float calmAmp = isStagnant ? 0.075 : 0.19;

        // Damped capillary rain ripple rings across stagnant swamp and rivers
        vec2 rainGrad = vec2(0.0);
        if (uRainIntensity > 0.03 && camDist < 36.0) {
          float rFade = smoothstep(36.0, 4.0, camDist) * uRainIntensity;
          mat2 rr = mat2(0.84, -0.54, 0.54, 0.84);
          rainGrad = (
            wComputeRipple(vWorldPos.xz * 1.18, uTime * 0.86, 44.0, 46.0) * 0.68 +
            wComputeRipple(rr * vWorldPos.xz * 2.15 + vec2(4.1, -1.7), uTime * 1.18 + 0.31, 56.0, 58.0) * 0.42
          ) * (0.42 * rFade);
        }

        vec3 n = normalize(vec3(
          (n1 - 0.5) * calmAmp + (n2 - 0.5) * calmAmp * 0.55 - rainGrad.x,
          1.0,
          (n2 - 0.5) * calmAmp - (n1 - 0.5) * calmAmp * 0.55 - rainGrad.y
        ));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 reflDir = reflect(-viewDir, n);
        float ndotv = clamp(dot(viewDir, n), 0.0, 1.0);
        // Realistic dark water Fresnel (expressive grazing sheen without turning milky!)
        float fresnel = 0.03 + (isStagnant ? 0.56 : 0.64) * pow(1.0 - ndotv, 3.2);

        // Optical Beer-Lambert absorption using REAL vertex terrain depth
        float depthOpt = clamp(effDepth, 0.0, 3.2);
        vec3 absorb = exp(-vec3(isStagnant ? 2.4 : 1.7, isStagnant ? 1.5 : 0.95, isStagnant ? 1.75 : 0.85) * depthOpt);
        vec3 shallowBed = isStagnant ? vec3(0.044, 0.050, 0.026) : vec3(0.092, 0.088, 0.068);
        vec3 deepCol = isStagnant ? vec3(0.008, 0.015, 0.012) : vec3(0.014, 0.032, 0.038);
        vec3 waterCol = mix(deepCol, shallowBed, absorb.g);

        // Authentic dark-night sky & opposite-bank tree reflection (grounded wet mirror!)
        float skyUp = smoothstep(-0.02, 0.58, reflDir.y);
        vec3 reflCol = mix(uFogTint * 0.72, uSkyZenithColor * 1.18, skyUp);
        reflCol += uMoonColor * (0.045 * skyUp + 0.025) * smoothstep(-0.06, 0.20, uMoonDir.y);
        if (reflDir.y > 0.03) {
          vec2 cProj = reflDir.xz / (reflDir.y + 0.24);
          vec2 cUv = (vWorldPos.xz + cProj * 18.0) * 0.0024 + uCloudOffset;
          float cRaw = texture2D(uWeatherMapTex, cUv).r;
          float cMask = smoothstep(0.32, 0.84, cRaw) * clamp(uCloudCoverage, 0.0, 1.0);
          vec3 cloudRefl = uFogTint * 0.78 + uMoonColor * 0.22 + vec3(0.14, 0.17, 0.22) * smoothstep(-0.02, 0.25, uSunDir.y);
          cloudRefl += vec3(0.45, 0.58, 0.82) * uLightningFlash * 0.7;
          reflCol = mix(reflCol, cloudRefl, cMask * 0.52 * smoothstep(0.03, 0.26, reflDir.y));
        }
        // Dark opposite-bank conifer silhouette band
        float treeAng = atan(reflDir.z, reflDir.x);
        float treeJag = wNoise(vec2(treeAng * 14.0, 2.7)) * 0.6 + wNoise(vec2(treeAng * 32.0, -1.9)) * 0.4;
        float treeTop = mix(0.08, 0.22, treeJag);
        float treeSil = (1.0 - smoothstep(treeTop - 0.03, treeTop + 0.02, max(0.0, reflDir.y))) * smoothstep(-0.02, 0.05, reflDir.y + 0.04);
        reflCol = mix(reflCol, uFogTint * 0.22, treeSil * 0.72);
        reflCol += vec3(0.28, 0.40, 0.62) * uLightningFlash * 0.45 * skyUp;

        // Crisp Moon & Sun specular glints on dark stagnant ripples
        vec3 sunHalf = normalize(viewDir + normalize(uSunDir + vec3(0.0, 0.08, 0.0)));
        float sunSpec = pow(max(0.0, dot(n, sunHalf)), 132.0) * smoothstep(-0.04, 0.16, uSunDir.y) * 1.85;
        vec3 moonHalf = normalize(viewDir + normalize(uMoonDir + vec3(0.0, 0.08, 0.0)));
        float moonSpec = pow(max(0.0, dot(n, moonHalf)), 96.0) * smoothstep(-0.04, 0.14, uMoonDir.y) * 1.05;

        // Live warm tungsten flashlight/headlight shimmer on water
        vec3 flashContrib = vec3(0.0);
        if (uFlashOn > 0.01) {
          vec3 toP = vWorldPos - uFlashPos;
          float fDist = length(toP);
          if (fDist > 0.1 && fDist < 48.0) {
            vec3 lDir = toP / fDist;
            float cone = smoothstep(0.74, 0.96, dot(lDir, normalize(uFlashDir)));
            float atten = 1.0 / (1.0 + fDist * fDist * 0.042);
            vec3 fHalf = normalize(viewDir - lDir);
            float fSpec = pow(max(0.0, dot(n, fHalf)), 78.0) * 1.35;
            float fDiff = max(0.0, -lDir.y) * 0.10;
            flashContrib = vec3(1.0, 0.89, 0.72) * (fSpec + fDiff) * cone * atten * uFlashOn * 3.8;
          }
        }

        vec3 col =
          mix(waterCol, reflCol, fresnel) +
          vec3(1.0, 0.95, 0.85) * sunSpec +
          uMoonColor * moonSpec +
          flashContrib;

        // Organic floating duckweed/algae/moss mats on calm shallow swamp margins
        float duckweed = 0.0;
        if (isStagnant && effDepth < 1.05) {
          float dwMacro = wFbm(vWorldPos.xz * 0.34 + vec2(uTime * 0.004, -uTime * 0.003));
          float dwFine = wNoise(vWorldPos.xz * 2.1 - vec2(uTime * 0.006, 0.0));
          float shoreBand = smoothstep(0.02, 0.14, effDepth) * (1.0 - smoothstep(0.46, 1.02, effDepth));
          duckweed = smoothstep(0.46, 0.74, dwMacro * 0.74 + dwFine * 0.26) * shoreBand * 0.78;
          vec3 dwCol = mix(vec3(0.048, 0.074, 0.032), vec3(0.095, 0.118, 0.046), dwFine);
          col = mix(col, dwCol, duckweed);
        }

        // Delicate organic wet scum / shoreline meniscus foam ring
        float shoreLine = (1.0 - smoothstep(0.008, isStagnant ? 0.18 : 0.26, effDepth));
        float scum = shoreLine * smoothstep(0.32, 0.74, n1 * 0.65 + n2 * 0.50) * (isStagnant ? 0.50 : 0.58);
        vec3 foamCol = isStagnant
          ? mix(vec3(0.11, 0.125, 0.092), uFogTint * 1.05, 0.35)
          : mix(uFogTint * 1.25, vec3(0.62, 0.69, 0.76), 0.35);
        col = mix(col, foamCol, scum);

        // Exact exponential scene fog coupling so water fades seamlessly into distant valley mist
        float fogDens = max(0.0005, uHeightFogDensity * 2.75);
        float fogFactor = 1.0 - exp(-fogDens * fogDens * camDist * camDist);
        col = mix(col, uFogTint, clamp(fogFactor, 0.0, 0.96));

        // Feathered shoreline transparency + clearer visibility directly around car/player when wading
        float shoreFeather = smoothstep(0.006, 0.22, effDepth);
        float baseAlpha = isStagnant
          ? (0.28 + (1.0 - absorb.g) * 0.54 + fresnel * 0.16 + duckweed * 0.32 + scum * 0.18)
          : (0.24 + (1.0 - absorb.g) * 0.50 + fresnel * 0.18 + scum * 0.20);
        // If camera is very close to shallow/submerged car, keep water glassy-translucent instead of milky opaque
        float closeClarity = mix(0.68, 1.0, smoothstep(2.5, 9.0, camDist));
        float alpha = clamp(baseAlpha * shoreFeather * closeClarity, 0.0, isStagnant ? 0.88 : 0.86);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export class WorldChunkStreamer {
  public readonly terrainGroup = new THREE.Group();
  public readonly vegetationGroup = new THREE.Group();
  public readonly waterGroup = new THREE.Group();
  public readonly horizonGroup = new THREE.Group();

  private readonly chunks = new Map<string, ActiveChunk>();
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly vegLib: VegetationAssetLibrary;
  private readonly waterMatRiver: THREE.ShaderMaterial;
  private readonly waterMatSwamp: THREE.ShaderMaterial;
  private readonly exclusionZones: ExclusionZone[];
  private readonly collision: WorldCollisionIndex;
  private readonly horizonMesh: THREE.Mesh;
  private readonly horizonMat: THREE.MeshStandardMaterial;
  private lastCenterCx = 99999;
  private lastCenterCz = 99999;
  private lastPlayerX = NaN;
  private lastPlayerZ = NaN;
  private velDirX = 0;
  private velDirZ = -1;
  private playerSpeedMps = 0;
  private pendingQueue: Array<{ cx: number; cz: number; dist2: number; score: number; lodTier: 0 | 1 | 2; isMissing: boolean }> = [];
  private warmupStreamingActive = false;
  private disposed = false;
  private readonly isMobileDevice: boolean;

  constructor(
    textures: TextureLibrary,
    weatherUniforms: WeatherSurfaceUniforms,
    footUniforms: TerrainFootprintUniforms,
    collision: WorldCollisionIndex,
    exclusionZones: ExclusionZone[]
  ) {
    this.collision = collision;
    this.exclusionZones = exclusionZones;
    this.isMobileDevice =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(pointer: coarse)').matches) &&
      Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 900;

    this.terrainGroup.name = 'StreamedTerrainChunks';
    this.vegetationGroup.name = 'StreamedVegetationChunks';
    this.waterGroup.name = 'OpticalWaterSystem';
    this.horizonGroup.name = 'HorizonMountainRing';

    this.terrainMat = createAdvancedTerrainMaterial(textures, weatherUniforms, footUniforms);
    this.vegLib = new VegetationAssetLibrary(
      textures.bark.map,
      textures.bark.normalMap,
      textures.stone.map,
      textures.stone.normalMap,
      weatherUniforms
    );

    // Outer continuous 3.9 km mountain horizon ring with procedural rock/ridge/treeline detail
    // fog: false avoids Three.js double-fogging on top of our controlled aerial perspective
    this.horizonMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.03,
      color: 0xffffff,
      fog: false,
    });
    this.horizonMat.userData.uLoadedCenter = { value: new THREE.Vector2(0, 0) };
    this.horizonMat.userData.uClipHalfSize = { value: CHUNK_SIZE * (CHUNK_LOAD_RADIUS - 0.55) };
    this.horizonMat.onBeforeCompile = (shader) => {
      shader.uniforms.uLoadedCenter = this.horizonMat.userData.uLoadedCenter;
      shader.uniforms.uClipHalfSize = this.horizonMat.userData.uClipHalfSize;
      shader.uniforms.uWetness = weatherUniforms.uWetness;
      shader.uniforms.uFogTint = weatherUniforms.uFogTint;
      shader.uniforms.uMoonColor = weatherUniforms.uMoonColor;
      shader.uniforms.uMoonDir = weatherUniforms.uMoonDir;
      shader.vertexShader =
        `varying vec3 vHorizWPos;\nvarying vec3 vHorizWNorm;\n` +
        shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>\nvHorizWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvHorizWNorm = normalize(mat3(modelMatrix) * objectNormal);`
        );
      shader.fragmentShader =
        `uniform vec2 uLoadedCenter;\nuniform float uClipHalfSize;\nuniform float uWetness;\nuniform vec3 uFogTint;\nuniform vec3 uMoonColor;\nuniform vec3 uMoonDir;\nvarying vec3 vHorizWPos;\nvarying vec3 vHorizWNorm;\n
         float hzHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
         float hzNoise(vec2 p) {
           vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(hzHash(i), hzHash(i + vec2(1.0, 0.0)), u.x),
             mix(hzHash(i + vec2(0.0, 1.0)), hzHash(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }
         float hzFbm(vec2 p) {
           mat2 r = mat2(0.80, -0.60, 0.60, 0.80);
           float v = 0.0; float a = 0.5;
           for (int i = 0; i < 4; i++) {
             v += a * hzNoise(p);
             p = r * p * 2.07 + vec2(1.9, -1.4);
             a *= 0.5;
           }
           return v;
         }
         float hzRidged(vec2 p) {
           mat2 r = mat2(0.80, -0.60, 0.60, 0.80);
           float v = 0.0; float a = 0.52;
           for (int i = 0; i < 3; i++) {
             float n = 1.0 - abs(hzNoise(p) * 2.0 - 1.0);
             v += a * n * n;
             p = r * p * 2.13 + vec2(2.7, -3.1);
             a *= 0.48;
           }
           return v;
         }
         float hzRockHeight(vec3 wp) {
           float crag = hzRidged(wp.xz * 0.0085 + vec2(wp.y * 0.003, -wp.y * 0.002));
           float strata = hzNoise(vec2(wp.x * 0.011 + wp.z * 0.008, wp.y * 0.068)) * 0.6 +
                          hzNoise(vec2(wp.x * 0.026 - wp.z * 0.021, wp.y * 0.165)) * 0.4;
           float detail = hzFbm(wp.xz * 0.032 + vec2(0.0, wp.y * 0.018));
           return crag * 0.55 + strata * 0.25 + detail * 0.20;
         }\n` +
        shader.fragmentShader
          .replace(
            '#include <clipping_planes_fragment>',
            `#include <clipping_planes_fragment>
             vec2 _hd = abs(vHorizWPos.xz - uLoadedCenter);
             if (max(_hd.x, _hd.y) < uClipHalfSize) discard;`
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
             vec3 _hzN0 = normalize(vHorizWNorm);
             float hzSlope = 1.0 - clamp(_hzN0.y, 0.0, 1.0);
             float hzMacro = hzFbm(vHorizWPos.xz * 0.0052);
             float hzCrag = hzRidged(vHorizWPos.xz * 0.011 + vec2(vHorizWPos.y * 0.004, 0.0));
             float hzStrata = hzNoise(vec2(vHorizWPos.x * 0.014 + vHorizWPos.z * 0.010, vHorizWPos.y * 0.072 + hzMacro * 1.8));
             float hzFine = hzFbm(vHorizWPos.xz * 0.048);
             float hzCanopy = hzFbm(vHorizWPos.xz * 0.078 + vec2(hzMacro * 2.1, -hzMacro * 1.7));

             // Treeline breaks up organically with slope, altitude & macro ridges
             float treeLine = smoothstep(34.0 + hzMacro * 26.0, 74.0 + hzMacro * 24.0, vHorizWPos.y);
             float cliffW = smoothstep(0.14, 0.44, hzSlope + (hzCrag - 0.5) * 0.22);
             float rockW = clamp(max(treeLine, cliffW), 0.0, 1.0);

             // Boreal spruce/pine lower slopes with mossy shadows & darker gullies
             vec3 pineDark = vec3(0.022, 0.044, 0.030);
             vec3 pineLit = vec3(0.072, 0.112, 0.068);
             vec3 mossBand = vec3(0.088, 0.104, 0.062);
             vec3 forestCol = mix(pineDark, pineLit, smoothstep(0.28, 0.78, hzCanopy * 0.68 + hzFine * 0.32));
             forestCol = mix(forestCol, mossBand, smoothstep(0.55, 0.85, hzMacro) * (1.0 - hzSlope) * 0.36);

             // Layered charcoal slate, fractured granite strata & subtle warm ochre mineral seams
             vec3 graniteDark = vec3(0.068, 0.074, 0.084);
             vec3 graniteMid = vec3(0.185, 0.188, 0.198);
             vec3 graniteWarm = vec3(0.215, 0.185, 0.155);
             vec3 rockCol = mix(graniteDark, graniteMid, smoothstep(0.22, 0.78, hzStrata * 0.60 + hzCrag * 0.40));
             rockCol = mix(rockCol, graniteWarm, smoothstep(0.62, 0.88, hzStrata) * (1.0 - hzFine * 0.5) * 0.42);
             // Fine crag speckle / scree texture
             rockCol *= mix(0.70, 1.24, hzFine);

             // High alpine frost/mineral ledges on upper crests
             float highLedge = smoothstep(92.0, 152.0, vHorizWPos.y) * smoothstep(0.42, 0.12, hzSlope) * smoothstep(0.32, 0.70, hzMacro * 0.6 + hzCrag * 0.4);
             vec3 frostCol = vec3(0.38, 0.43, 0.50);

             // Crevice occlusion inside vertical gullies & steep folds
             float hzAO = mix(0.56, 1.0, smoothstep(0.14, 0.68, hzCrag * 0.65 + hzFine * 0.35));
             vec3 hzBase = mix(forestCol, rockCol, rockW) * hzAO;
             hzBase = mix(hzBase, frostCol, highLedge * 0.58);

             diffuseColor.rgb = mix(diffuseColor.rgb, hzBase, 0.94) * mix(1.0, 0.76, uWetness * (1.0 - rockW * 0.35));`
          )
          .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
             {
               // Analytical world-space procedural bump normal so moonlight/sunlight sculpts rocky ridges & cliffs
               float _hzEps = 3.2;
               float _hC = hzRockHeight(vHorizWPos);
               float _hX = hzRockHeight(vHorizWPos + vec3(_hzEps, 0.0, 0.0));
               float _hZ = hzRockHeight(vHorizWPos + vec3(0.0, 0.0, _hzEps));
               float _hY = hzRockHeight(vHorizWPos + vec3(0.0, _hzEps * 0.75, 0.0));
               vec3 _hzGrad = vec3(_hX - _hC, (_hY - _hC) * 0.75, _hZ - _hC);
               float _hzRockAmp = mix(1.55, 4.4, smoothstep(30.0, 110.0, vHorizWPos.y) + (1.0 - clamp(vHorizWNorm.y, 0.0, 1.0)) * 0.65);
               vec3 _hzWorldN = normalize(vHorizWNorm - _hzGrad * _hzRockAmp);
               vec3 _hzViewN = normalize((viewMatrix * vec4(_hzWorldN, 0.0)).xyz);
               normal = normalize(mix(normal, _hzViewN, 0.88));
             }`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
             roughnessFactor = mix(0.95, 0.72, uWetness * 0.65);`
          )
          .replace(
            '#include <dithering_fragment>',
            `{
               // Single calibrated aerial perspective: valley mist hugs the base while upper rocky ridges stay crisp!
               float hzD = length(vHorizWPos - cameraPosition);
               float distHaze = (1.0 - exp(-hzD * 0.00038)) * 0.36;
               float valleyMist = smoothstep(56.0, 0.0, vHorizWPos.y) * smoothstep(180.0, 560.0, hzD) * 0.32;
               float hzAtm = clamp(distHaze + valleyMist, 0.0, 0.52);
               vec3 horizSkyTint = uFogTint * 0.92 + uMoonColor * (0.045 * smoothstep(-0.04, 0.25, uMoonDir.y));
               gl_FragColor.rgb = mix(gl_FragColor.rgb, horizSkyTint, hzAtm);
             }
             #include <dithering_fragment>`
          );
    };
    this.horizonMat.customProgramCacheKey = () => 'umbra_horizon_clipmap_v3';
    this.horizonMesh = new THREE.Mesh(buildHorizonMountainRing(), this.horizonMat);
    this.horizonMesh.receiveShadow = false;
    this.horizonMesh.castShadow = false;
    this.horizonMesh.userData.skipAO = true;
    this.horizonGroup.add(this.horizonMesh);

    // Optical sloping river ribbons + dark swamp & outer lake sheets
    this.waterMatRiver = createOpticalWaterMaterial(weatherUniforms, false);
    this.waterMatSwamp = createOpticalWaterMaterial(weatherUniforms, true);

    const mainRiverMesh = new THREE.Mesh(buildRiverRibbon(MAIN_RIVER_SAMPLES), this.waterMatRiver);
    mainRiverMesh.renderOrder = 2;
    mainRiverMesh.userData.skipAO = true;
    this.waterGroup.add(mainRiverMesh);

    const tribRiverMesh = new THREE.Mesh(buildRiverRibbon(WEST_TRIBUTARY_SAMPLES), this.waterMatRiver);
    tribRiverMesh.renderOrder = 2;
    tribRiverMesh.userData.skipAO = true;
    this.waterGroup.add(tribRiverMesh);

    const makeFlatSheet = (cx: number, cz: number, r: number, y: number) => {
      const m = new THREE.Mesh(buildDepthBakedWaterDisc(cx, cz, r, y, 48, 28), this.waterMatSwamp);
      m.renderOrder = 2;
      m.userData.skipAO = true;
      this.waterGroup.add(m);
    };
    makeFlatSheet(SWAMP_CENTER.x, SWAMP_CENTER.z, SWAMP_CENTER.radius * 1.18, SWAMP_CENTER.waterY);
    makeFlatSheet(OUTER_LAKE_CENTER.x, OUTER_LAKE_CENTER.z, OUTER_LAKE_CENTER.radius * 1.18, OUTER_LAKE_CENTER.waterY);
  }

  /** Queues all active-radius chunks closest-first without building them synchronously. */
  public prepareWarmupQueue(x: number, z: number, syncRadius = 1): number {
    const ccx = Math.floor(x / CHUNK_SIZE + 0.5);
    const ccz = Math.floor(z / CHUNK_SIZE + 0.5);
    this.lastCenterCx = ccx;
    this.lastCenterCz = ccz;
    this.horizonMat.userData.uLoadedCenter.value.set(ccx * CHUNK_SIZE, ccz * CHUNK_SIZE);
    this.pendingQueue.length = 0;
    const maxR = Math.min(CHUNK_LOAD_RADIUS, Math.max(1, syncRadius));
    let syncCount = 0;
    for (let dz = -CHUNK_LOAD_RADIUS; dz <= CHUNK_LOAD_RADIUS; dz++) {
      for (let dx = -CHUNK_LOAD_RADIUS; dx <= CHUNK_LOAD_RADIUS; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > CHUNK_LOAD_RADIUS * CHUNK_LOAD_RADIUS + 1) continue;
        const lod: 0 | 1 | 2 = d2 <= 1 ? 0 : d2 <= 4 ? 1 : 2;
        if (Math.abs(dx) <= maxR && Math.abs(dz) <= maxR) syncCount++;
        this.pendingQueue.push({ cx: ccx + dx, cz: ccz + dz, dist2: d2, score: d2, lodTier: lod, isMissing: true });
      }
    }
    this.pendingQueue.sort((a, b) => a.dist2 - b.dist2);
    this.warmupStreamingActive = this.pendingQueue.length > 0;
    this.horizonMat.userData.uClipHalfSize.value =
      this.pendingQueue.length > syncCount
        ? CHUNK_SIZE * (maxR + 0.42)
        : CHUNK_SIZE * (CHUNK_LOAD_RADIUS - 0.55);
    return syncCount;
  }

  /** Builds a single pending chunk from the queue (used by yielded async startup). */
  public buildNextPendingChunk(): boolean {
    if (this.disposed || this.pendingQueue.length === 0) return false;
    const next = this.pendingQueue.shift()!;
    this.buildAndMountChunk(next.cx, next.cz, next.lodTier);
    if (this.pendingQueue.length === 0) {
      this.warmupStreamingActive = false;
      this.horizonMat.userData.uClipHalfSize.value = CHUNK_SIZE * (CHUNK_LOAD_RADIUS - 0.55);
    }
    return true;
  }

  /** Pre-loads immediate spawn 3x3 chunk square synchronously; streams outer rings closest-first with zero sky gap. */
  public warmUpAround(x: number, z: number, syncRadius = 1): void {
    const syncCount = this.prepareWarmupQueue(x, z, syncRadius);
    for (let i = 0; i < syncCount; i++) {
      this.buildNextPendingChunk();
    }
  }

  private buildAndMountChunk(cx: number, cz: number, lodTier: 0 | 1 | 2): void {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing && existing.lodTier === lodTier) return;
    if (existing) this.disposeChunk(existing);

    const segs = this.isMobileDevice
      ? lodTier === 0 ? 32 : lodTier === 1 ? 20 : 14
      : lodTier === 0 ? 40 : lodTier === 1 ? 26 : 16;
    const geometry = buildTerrainChunkGeometry(cx, cz, segs);
    const mesh = new THREE.Mesh(geometry, this.terrainMat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.name = `TerrainChunk_${cx}_${cz}`;
    mesh.userData.aoCullX = cx * CHUNK_SIZE;
    mesh.userData.aoCullZ = cz * CHUNK_SIZE;
    mesh.userData.aoCullRadius = CHUNK_SIZE * 0.72;
    this.terrainGroup.name = 'TerrainGroup';
    this.terrainGroup.add(mesh);

    const veg = buildChunkVegetation(cx, cz, CHUNK_SIZE, this.vegLib, this.exclusionZones, lodTier);
    this.vegetationGroup.add(veg.group);
    this.collision.registerChunkColliders(key, veg.colliders);

    this.chunks.set(key, { cx, cz, key, mesh, geometry, veg, lodTier });
    this.graphVersion++;
  }

  private disposeChunk(chunk: ActiveChunk): void {
    this.terrainGroup.remove(chunk.mesh);
    chunk.geometry.dispose();
    this.vegetationGroup.remove(chunk.veg.group);
    chunk.veg.dispose();
    this.collision.unregisterChunk(chunk.key);
    this.chunks.delete(chunk.key);
    this.graphVersion++;
  }

  /** Monotonically increasing counter bumped whenever streamed chunk meshes change. */
  public graphVersion = 0;

  /** Time-sliced velocity-aware streaming update around player position (zero GC when steady). */
  public update(playerX: number, playerZ: number, maxBuildsPerFrame = 2, dt = 0.016): void {
    if (this.disposed) return;

    // Estimate smoothed player velocity for forward lookahead chunk prioritization
    if (!Number.isNaN(this.lastPlayerX) && dt > 0.001) {
      const mvx = playerX - this.lastPlayerX;
      const mvz = playerZ - this.lastPlayerZ;
      const stepDist = Math.hypot(mvx, mvz);
      const instSpeed = stepDist / Math.max(0.008, Math.min(0.1, dt));
      this.playerSpeedMps = this.playerSpeedMps * 0.72 + Math.min(40, instSpeed) * 0.28;
      if (stepDist > 0.01) {
        this.velDirX = mvx / stepDist;
        this.velDirZ = mvz / stepDist;
      }
    }
    this.lastPlayerX = playerX;
    this.lastPlayerZ = playerZ;

    const ccx = Math.floor(playerX / CHUNK_SIZE + 0.5);
    const ccz = Math.floor(playerZ / CHUNK_SIZE + 0.5);

    if (ccx !== this.lastCenterCx || ccz !== this.lastCenterCz) {
      this.lastCenterCx = ccx;
      this.lastCenterCz = ccz;
      this.horizonMat.userData.uLoadedCenter.value.set(ccx * CHUNK_SIZE, ccz * CHUNK_SIZE);

      // Unload chunks beyond hysteresis radius (zero-GC iteration)
      const toUnload: ActiveChunk[] = [];
      for (const ch of this.chunks.values()) {
        const dx = ch.cx - ccx;
        const dz = ch.cz - ccz;
        if (dx * dx + dz * dz > CHUNK_UNLOAD_RADIUS * CHUNK_UNLOAD_RADIUS) {
          toUnload.push(ch);
        }
      }
      for (let i = 0; i < toUnload.length; i++) {
        this.disposeChunk(toUnload[i]);
      }

      // Queue needed chunks: strictly prioritize missing chunks over LOD upgrades,
      // biased forward along player velocity so running/driving never outruns terrain/trees!
      const lookaheadWeight = Math.min(2.6, this.playerSpeedMps * 0.35);
      this.pendingQueue.length = 0;
      for (let dz = -CHUNK_LOAD_RADIUS; dz <= CHUNK_LOAD_RADIUS; dz++) {
        for (let dx = -CHUNK_LOAD_RADIUS; dx <= CHUNK_LOAD_RADIUS; dx++) {
          const d2 = dx * dx + dz * dz;
          if (d2 > CHUNK_LOAD_RADIUS * CHUNK_LOAD_RADIUS + 1) continue;
          const cx = ccx + dx;
          const cz = ccz + dz;
          const k = chunkKey(cx, cz);
          const lod: 0 | 1 | 2 = d2 <= 1 ? 0 : d2 <= 4 ? 1 : 2;
          const ex = this.chunks.get(k);
          if (!ex || ex.lodTier !== lod) {
            const dLen = Math.sqrt(d2) || 1;
            const fwdDot = d2 > 0 ? (dx * this.velDirX + dz * this.velDirZ) / dLen : 0;
            const score = d2 - fwdDot * lookaheadWeight;
            this.pendingQueue.push({ cx, cz, dist2: d2, score, lodTier: lod, isMissing: !ex });
          }
        }
      }
      this.pendingQueue.sort((a, b) => {
        if (a.isMissing !== b.isMissing) return a.isMissing ? -1 : 1;
        return a.score - b.score;
      });
    }

    const head = this.pendingQueue[0];
    const urgentMissing = Boolean(head && head.isMissing && head.dist2 <= 5);
    const fastMoving = this.playerSpeedMps > 5.0;
    const budget = urgentMissing
      ? this.isMobileDevice ? 3 : 4
      : this.warmupStreamingActive || fastMoving
        ? Math.max(maxBuildsPerFrame, this.isMobileDevice ? 2 : 3)
        : maxBuildsPerFrame;
    const timeLimitMs = urgentMissing ? 9.5 : this.warmupStreamingActive || fastMoving ? 7.0 : 4.5;

    const startMs = this.pendingQueue.length > 0 ? performance.now() : 0;
    let built = 0;
    while (this.pendingQueue.length > 0 && built < budget) {
      if (built > 0 && performance.now() - startMs >= timeLimitMs) break;
      const next = this.pendingQueue.shift()!;
      this.buildAndMountChunk(next.cx, next.cz, next.lodTier);
      built++;
    }
    if (this.pendingQueue.length === 0 || (head && !head.isMissing)) {
      this.warmupStreamingActive = false;
      this.horizonMat.userData.uClipHalfSize.value = CHUNK_SIZE * (CHUNK_LOAD_RADIUS - 0.55);
    }
  }

  /** Exposes active loaded terrain + vegetation chunks for real-time tree/object destruction. */
  public getActiveChunks(): Array<{ key: string; cx: number; cz: number; veg: ChunkVegetationResult }> {
    const out: Array<{ key: string; cx: number; cz: number; veg: ChunkVegetationResult }> = [];
    for (const ch of this.chunks.values()) {
      out.push({ key: ch.key, cx: ch.cx, cz: ch.cz, veg: ch.veg });
    }
    return out;
  }

  /** Pushes persistent crater records into the live terrain vertex/fragment shader uniforms. */
  public syncCraters(
    craters: ReadonlyArray<{ x: number; z: number; radius: number; depth: number; rimHeight: number; createdAt: number; intensity: number; seed: number }>,
    nowSec: number
  ): void {
    const ud = this.terrainMat.userData;
    if (!ud.uCraters) {
      ud.uCraterCount = { value: 0 };
      ud.uCraters = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) };
      ud.uCraterMeta = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) };
    }
    const count = Math.min(8, craters.length);
    ud.uCraterCount.value = count;
    const arrC = ud.uCraters.value as THREE.Vector4[];
    const arrM = ud.uCraterMeta.value as THREE.Vector4[];
    for (let i = 0; i < 8; i++) {
      if (i < count) {
        const c = craters[i];
        arrC[i].set(c.x, c.z, c.radius, c.depth);
        arrM[i].set(c.rimHeight, Math.max(0, nowSec - c.createdAt), c.intensity, c.seed);
      } else {
        arrC[i].set(0, 0, 0, 0);
        arrM[i].set(0, 0, 0, 0);
      }
    }
  }

  /** Rebuilds entire world chunks + horizon ring after seed change. */
  public rebuildForSeed(playerX: number, playerZ: number): void {
    for (const ch of Array.from(this.chunks.values())) {
      this.disposeChunk(ch);
    }
    this.horizonMesh.geometry.dispose();
    this.horizonMesh.geometry = buildHorizonMountainRing();
    this.lastCenterCx = 99999;
    this.warmUpAround(playerX, playerZ);
  }

  public getStats(): {
    loadedChunks: number;
    pendingChunks: number;
    totalTrees: number;
    totalUnderstory: number;
    playableRadius: number;
  } {
    let totalTrees = 0;
    let totalUnderstory = 0;
    for (const ch of this.chunks.values()) {
      totalTrees += ch.veg.treeCount;
      totalUnderstory += ch.veg.understoryCount;
    }
    return {
      loadedChunks: this.chunks.size,
      pendingChunks: this.pendingQueue.length,
      totalTrees,
      totalUnderstory,
      playableRadius: PLAYABLE_RADIUS,
    };
  }

  public dispose(): void {
    this.disposed = true;
    for (const ch of Array.from(this.chunks.values())) {
      this.disposeChunk(ch);
    }
    this.horizonMesh.geometry.dispose();
    this.horizonMat.dispose();
    this.terrainMat.dispose();
    this.vegLib.dispose();
    this.waterMatRiver.dispose();
    this.waterMatSwamp.dispose();
    this.waterGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry) m.geometry.dispose();
    });
  }
}

/** Helper to sample height quickly without allocating objects. */
export function sampleFastHeight(x: number, z: number): number {
  return getGroundHeight(x, z);
}
