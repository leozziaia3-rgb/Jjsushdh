import * as THREE from 'three';

function hash3Periodic(ix: number, iy: number, iz: number, period: number, seed: number): number {
  const mask = period - 1;
  const x = (period & mask) === 0 ? ix & mask : ((ix % period) + period) % period;
  const y = (period & mask) === 0 ? iy & mask : ((iy % period) + period) % period;
  const z = (period & mask) === 0 ? iz & mask : ((iz % period) + period) % period;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) * 2.3283064365386963e-10;
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const mask = period - 1;
  const x = (period & mask) === 0 ? ix & mask : ((ix % period) + period) % period;
  const y = (period & mask) === 0 ? iy & mask : ((iy % period) + period) % period;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1597334677)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) * 2.3283064365386963e-10;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Seamless tileable 3D value/gradient noise on [0, period)^3. */
function tileableValue3D(x: number, y: number, z: number, period: number, seed: number): number {
  const fx = x * period;
  const fy = y * period;
  const fz = z * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const iz = Math.floor(fz);
  const tx = fade(fx - ix);
  const ty = fade(fy - iy);
  const tz = fade(fz - iz);

  const c000 = hash3Periodic(ix, iy, iz, period, seed);
  const c100 = hash3Periodic(ix + 1, iy, iz, period, seed);
  const c010 = hash3Periodic(ix, iy + 1, iz, period, seed);
  const c110 = hash3Periodic(ix + 1, iy + 1, iz, period, seed);
  const c001 = hash3Periodic(ix, iy, iz + 1, period, seed);
  const c101 = hash3Periodic(ix + 1, iy, iz + 1, period, seed);
  const c011 = hash3Periodic(ix, iy + 1, iz + 1, period, seed);
  const c111 = hash3Periodic(ix + 1, iy + 1, iz + 1, period, seed);

  const x00 = lerp(c000, c100, tx);
  const x10 = lerp(c010, c110, tx);
  const x01 = lerp(c001, c101, tx);
  const x11 = lerp(c011, c111, tx);
  return lerp(lerp(x00, x10, ty), lerp(x01, x11, ty), tz);
}

interface WorleyLattice3D {
  cells: number;
  isPow2: boolean;
  mask: number;
  ox: Float32Array;
  oy: Float32Array;
  oz: Float32Array;
}

/** Precomputes periodic random feature points once per cell lattice instead of hashing 27 neighbors per voxel. */
function buildWorleyLattice3D(cells: number, seed: number): WorleyLattice3D {
  const total = cells * cells * cells;
  const ox = new Float32Array(total);
  const oy = new Float32Array(total);
  const oz = new Float32Array(total);
  const sX = Math.imul(seed, 1274126177);
  const sY = Math.imul(seed + 17, 1274126177);
  const sZ = Math.imul(seed + 53, 1274126177);

  let idx = 0;
  for (let wz = 0; wz < cells; wz++) {
    const hz = Math.imul(wz, 2147483647);
    for (let wy = 0; wy < cells; wy++) {
      const hyz = (Math.imul(wy, 668265263) + hz) | 0;
      for (let wx = 0; wx < cells; wx++) {
        const base = (Math.imul(wx, 374761393) + hyz) | 0;

        let hx = (base + sX) | 0;
        hx = Math.imul(hx ^ (hx >>> 13), 1274126177);
        ox[idx] = ((hx ^ (hx >>> 16)) >>> 0) * 2.3283064365386963e-10;

        let hy = (base + sY) | 0;
        hy = Math.imul(hy ^ (hy >>> 13), 1274126177);
        oy[idx] = ((hy ^ (hy >>> 16)) >>> 0) * 2.3283064365386963e-10;

        let hzz = (base + sZ) | 0;
        hzz = Math.imul(hzz ^ (hzz >>> 13), 1274126177);
        oz[idx] = ((hzz ^ (hzz >>> 16)) >>> 0) * 2.3283064365386963e-10;

        idx++;
      }
    }
  }
  return {
    cells,
    isPow2: (cells & (cells - 1)) === 0,
    mask: cells - 1,
    ox,
    oy,
    oz,
  };
}

/** Seamless tileable 3D Worley F1 using precomputed feature points (exact match, ~4x faster). */
function sampleWorleyLattice3D(lat: WorleyLattice3D, x: number, y: number, z: number): number {
  const { cells, isPow2, mask, ox, oy, oz } = lat;
  const px = x * cells;
  const py = y * cells;
  const pz = z * cells;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const c2 = cells * cells;
  let minD2 = 9.0;

  for (let dz = -1; dz <= 1; dz++) {
    const cz = iz + dz;
    const wz = isPow2 ? cz & mask : ((cz % cells) + cells) % cells;
    const rzBase = cz - pz;
    const zOff = wz * c2;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = iy + dy;
      const wy = isPow2 ? cy & mask : ((cy % cells) + cells) % cells;
      const ryBase = cy - py;
      const yzOff = zOff + wy * cells;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const wx = isPow2 ? cx & mask : ((cx % cells) + cells) % cells;
        const idx = yzOff + wx;
        const rx = cx - px + ox[idx];
        const ry = ryBase + oy[idx];
        const rz = rzBase + oz[idx];
        const d2 = rx * rx + ry * ry + rz * rz;
        if (d2 < minD2) minD2 = d2;
      }
    }
  }
  return clamp01(1.0 - Math.sqrt(minD2));
}

function tileableValue2D(x: number, y: number, period: number, seed: number): number {
  const fx = x * period;
  const fy = y * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fade(fx - ix);
  const ty = fade(fy - iy);
  const c00 = hash2Periodic(ix, iy, period, seed);
  const c10 = hash2Periodic(ix + 1, iy, period, seed);
  const c01 = hash2Periodic(ix, iy + 1, period, seed);
  const c11 = hash2Periodic(ix + 1, iy + 1, period, seed);
  return lerp(lerp(c00, c10, tx), lerp(c01, c11, tx), ty);
}

function tileableFbm2D(x: number, y: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableValue2D(x, y, p, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function remap(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number {
  return outMin + ((v - inMin) / (inMax - inMin || 1e-6)) * (outMax - outMin);
}

export interface VolumetricCloudAssets {
  /** 64^3 RGBA 3D texture: R = Perlin-Worley dilated shape, G/B/A = multi-octave Worley F1 */
  baseShapeTex: THREE.Data3DTexture;
  /** 32^3 RGBA 3D texture: inverted Worley detail erosion octaves */
  detailErosionTex: THREE.Data3DTexture;
  /** 256^2 RGBA 2D texture: R = coverage, G = precipitation, B = vertical type, A = curl potential */
  weatherMapTex: THREE.DataTexture;
  /** 256^2 raw normalized red channel for fast zero-GC CPU cloud occlusion & shadow lookup */
  weatherDataCpu: Uint8Array;
  weatherSize: number;
  dispose: () => void;
}

/**
 * Generates seamless procedural Nubis-style 3D cloud volumes and 2D weather map
 * once at initialization — 100% pure code, zero external textures.
 */
export function createVolumetricCloudAssets(): VolumetricCloudAssets {
  // 1. Base Shape 3D Texture (40 x 40 x 40 RGBA) — trilinear-filtered volumetric synthesis
  const baseSize = 40;
  const baseData = new Uint8Array(baseSize * baseSize * baseSize * 4);
  const bLat1 = buildWorleyLattice3D(4, 101);
  const bLat2 = buildWorleyLattice3D(8, 211);
  const bLat3 = buildWorleyLattice3D(16, 307);
  for (let z = 0; z < baseSize; z++) {
    const fz = z / baseSize;
    for (let y = 0; y < baseSize; y++) {
      const fy = y / baseSize;
      for (let x = 0; x < baseSize; x++) {
        const fx = x / baseSize;
        // Multi-octave Perlin-like fBM base
        const pFbm =
          tileableValue3D(fx, fy, fz, 4, 11) * 0.52 +
          tileableValue3D(fx, fy, fz, 8, 23) * 0.28 +
          tileableValue3D(fx, fy, fz, 16, 41) * 0.14 +
          tileableValue3D(fx, fy, fz, 32, 67) * 0.06;

        const w1 = sampleWorleyLattice3D(bLat1, fx, fy, fz);
        const w2 = sampleWorleyLattice3D(bLat2, fx, fy, fz);
        const w3 = sampleWorleyLattice3D(bLat3, fx, fy, fz);
        const wFbm = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;

        // Dilated Perlin-Worley (Schneider & Vos 2015 / Nubis SIGGRAPH)
        const pw = clamp01(remap(pFbm, -(1.0 - wFbm) * 0.55, 1.0, 0.0, 1.0));

        const idx = (z * baseSize * baseSize + y * baseSize + x) * 4;
        baseData[idx] = Math.round(pw * 255);
        baseData[idx + 1] = Math.round(w1 * 255);
        baseData[idx + 2] = Math.round(w2 * 255);
        baseData[idx + 3] = Math.round(w3 * 255);
      }
    }
  }
  const baseShapeTex = new THREE.Data3DTexture(baseData, baseSize, baseSize, baseSize);
  baseShapeTex.format = THREE.RGBAFormat;
  baseShapeTex.type = THREE.UnsignedByteType;
  baseShapeTex.minFilter = THREE.LinearFilter;
  baseShapeTex.magFilter = THREE.LinearFilter;
  baseShapeTex.wrapS = THREE.RepeatWrapping;
  baseShapeTex.wrapT = THREE.RepeatWrapping;
  baseShapeTex.wrapR = THREE.RepeatWrapping;
  baseShapeTex.unpackAlignment = 1;
  baseShapeTex.needsUpdate = true;

  // 2. Detail Erosion 3D Texture (24 x 24 x 24 RGBA)
  const detSize = 24;
  const detData = new Uint8Array(detSize * detSize * detSize * 4);
  const dLat1 = buildWorleyLattice3D(4, 409);
  const dLat2 = buildWorleyLattice3D(8, 521);
  const dLat3 = buildWorleyLattice3D(16, 619);
  for (let z = 0; z < detSize; z++) {
    const fz = z / detSize;
    for (let y = 0; y < detSize; y++) {
      const fy = y / detSize;
      for (let x = 0; x < detSize; x++) {
        const fx = x / detSize;
        // Inverted Worley octaves carve puffy billowing cauliflower rims
        const e1 = 1.0 - sampleWorleyLattice3D(dLat1, fx, fy, fz);
        const e2 = 1.0 - sampleWorleyLattice3D(dLat2, fx, fy, fz);
        const e3 = 1.0 - sampleWorleyLattice3D(dLat3, fx, fy, fz);
        const curlHint = tileableValue3D(fx, fy, fz, 6, 733);
        const idx = (z * detSize * detSize + y * detSize + x) * 4;
        detData[idx] = Math.round(clamp01(e1) * 255);
        detData[idx + 1] = Math.round(clamp01(e2) * 255);
        detData[idx + 2] = Math.round(clamp01(e3) * 255);
        detData[idx + 3] = Math.round(clamp01(curlHint) * 255);
      }
    }
  }
  const detailErosionTex = new THREE.Data3DTexture(detData, detSize, detSize, detSize);
  detailErosionTex.format = THREE.RGBAFormat;
  detailErosionTex.type = THREE.UnsignedByteType;
  detailErosionTex.minFilter = THREE.LinearFilter;
  detailErosionTex.magFilter = THREE.LinearFilter;
  detailErosionTex.wrapS = THREE.RepeatWrapping;
  detailErosionTex.wrapT = THREE.RepeatWrapping;
  detailErosionTex.wrapR = THREE.RepeatWrapping;
  detailErosionTex.unpackAlignment = 1;
  detailErosionTex.needsUpdate = true;

  // 3. Weather Map (256 x 256 RGBA) — smooth multi-octave coverage, storm cells, cloud type & secondary soft layer
  const wSize = 256;
  const weatherBytes = new Uint8Array(wSize * wSize * 4);
  const weatherDataCpu = new Uint8Array(wSize * wSize);
  for (let y = 0; y < wSize; y++) {
    const fy = y / wSize;
    for (let x = 0; x < wSize; x++) {
      const fx = x / wSize;
      // Macro coverage field
      const covA = tileableFbm2D(fx, fy, 4, 4, 809);
      const covB = tileableFbm2D(fx + 0.37, fy + 0.61, 8, 3, 919);
      const coverage = clamp01(covA * 0.68 + covB * 0.32);
      // Precipitation storm cells biased toward thickest cloud cores
      const precip = clamp01(remap(coverage, 0.44, 0.90, 0.0, 1.0) * (0.52 + 0.48 * covB));
      // Vertical cloud type (0 = stratus flat, 0.5 = cumulus, 1 = cumulonimbus tower/anvil)
      const cType = clamp01(tileableFbm2D(fx + 0.19, fy + 0.43, 3, 3, 1031) * 1.12);
      // Smooth high-altitude wispy secondary density (replaces harsh derivative curl field!)
      const highSoft = clamp01(
        tileableFbm2D(fx + 0.53, fy + 0.27, 5, 4, 1217) * 0.64 +
        tileableFbm2D(fx * 2.0 + 0.11, fy + 0.71, 4, 3, 1399) * 0.36
      );

      const idx = (y * wSize + x) * 4;
      const covByte = Math.round(coverage * 255);
      weatherBytes[idx] = covByte;
      weatherBytes[idx + 1] = Math.round(precip * 255);
      weatherBytes[idx + 2] = Math.round(cType * 255);
      weatherBytes[idx + 3] = Math.round(highSoft * 255);
      weatherDataCpu[y * wSize + x] = covByte;
    }
  }
  const weatherMapTex = new THREE.DataTexture(weatherBytes, wSize, wSize, THREE.RGBAFormat, THREE.UnsignedByteType);
  weatherMapTex.minFilter = THREE.LinearFilter;
  weatherMapTex.magFilter = THREE.LinearFilter;
  weatherMapTex.wrapS = THREE.RepeatWrapping;
  weatherMapTex.wrapT = THREE.RepeatWrapping;
  weatherMapTex.unpackAlignment = 1;
  weatherMapTex.needsUpdate = true;

  return {
    baseShapeTex,
    detailErosionTex,
    weatherMapTex,
    weatherDataCpu,
    weatherSize: wSize,
    dispose: () => {
      baseShapeTex.dispose();
      detailErosionTex.dispose();
      weatherMapTex.dispose();
    },
  };
}

/**
 * Zero-GC CPU lookup into the procedural Weather Map matching the GPU shader projection.
 * Returns normalized cloud density [0..1] along a ray direction (e.g. sun direction for occlusion).
 */
export function sampleCloudShadowCPU(
  assets: VolumetricCloudAssets,
  dirX: number,
  dirY: number,
  dirZ: number,
  cloudCoverage: number,
  offsetU: number,
  offsetV: number
): number {
  if (dirY <= 0.015) return Math.min(1, cloudCoverage * 0.9);
  // Project ray onto mid-cloud shell (~2.2 km altitude above local ground plane)
  const invY = 1.0 / Math.max(0.14, dirY);
  const uRaw = dirX * invY * 0.16 + offsetU;
  const vRaw = dirZ * invY * 0.16 + offsetV;
  const u = ((uRaw % 1) + 1) % 1;
  const v = ((vRaw % 1) + 1) % 1;
  const s = assets.weatherSize;
  const px = Math.floor(u * s) % s;
  const py = Math.floor(v * s) % s;
  const raw = assets.weatherDataCpu[py * s + px] / 255.0;
  const edge0 = 1.0 - cloudCoverage * 1.08;
  const edge1 = 1.0 - cloudCoverage * 0.42 + 0.12;
  const t = clamp01((raw - edge0) / (edge1 - edge0 || 1e-4));
  const smooth = t * t * (3 - 2 * t);
  return clamp01(smooth * (0.55 + cloudCoverage * 0.55));
}

/**
 * GLSL 300 es Nubis-style multilayer volumetric cloud + high cirrus raymarcher.
 * Features:
 * - Curved spherical shell (base 1.5 km, top 4.5 km)
 * - Dual-lobe Henyey-Greenstein phase (g1=0.8 silver lining, g2=-0.3 backscatter)
 * - Wrenninge 3-octave multi-scattering approximation + Powder Sugar effect
 * - Secondary march toward Sun, Moon, and active intra-cloud Lightning source
 * - Independent curl-warped high Cirrus layer (9–11 km) catching dawn/dusk hues
 */
export const VOLUMETRIC_CLOUDS_GLSL = /* glsl */ `
uniform highp sampler3D uCloudBaseTex;
uniform highp sampler3D uCloudDetailTex;
uniform sampler2D uWeatherMapTex;
uniform float uCloudCoverage;
uniform float uCloudType;
uniform vec2 uCloudOffset;
uniform float uTime;
uniform vec3 uSunLightColor;
uniform vec3 uMoonLightColor;
uniform vec3 uLightningOriginDir;
uniform float uLightningFlash;
uniform vec3 uAmbientSkyColor;

const float CL_EARTH_R = 6360.0;
const float CL_BASE_R  = 6361.5;   // 1.5 km base
const float CL_TOP_R   = 6364.5;   // 4.5 km top

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265359 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

// Dual-lobe Henyey-Greenstein phase (forward silver-lining + soft back-scatter)
float dualLobeHG(float cosTheta) {
  return mix(hgPhase(cosTheta, -0.3), hgPhase(cosTheta, 0.8), 0.72);
}

float cRemap(float v, float a, float b, float c, float d) {
  return c + clamp((v - a) / max(1e-5, b - a), 0.0, 1.0) * (d - c);
}

float cloudHeightGradient(float h, float cType) {
  // Stratus (0): thin low blanket; Cumulus (0.5): puffy towers; Cumulonimbus (1): wide anvil top
  float stratus = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.24, 0.42, h));
  float cumulus = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.55, 0.88, h));
  float cb = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.86, 1.0, h)) * (0.85 + 0.32 * smoothstep(0.70, 0.92, h));
  float lowMix = mix(stratus, cumulus, smoothstep(0.0, 0.55, cType));
  return mix(lowMix, cb, smoothstep(0.45, 1.0, cType));
}

vec2 clRaySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

float clHash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float clNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(clHash2(i), clHash2(i + vec2(1.0, 0.0)), u.x),
    mix(clHash2(i + vec2(0.0, 1.0)), clHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float clFbm2(vec2 p) {
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float v = 0.0;
  float a = 0.50;
  for (int i = 0; i < 4; i++) {
    v += a * clNoise2(p);
    p = rot * p * 2.04 + vec2(1.7, -2.3);
    a *= 0.50;
  }
  return v;
}

float sampleCloudDensity(vec3 posKm, out float hNorm, bool withDetail) {
  float r = length(posKm);
  hNorm = clamp((r - CL_BASE_R) / (CL_TOP_R - CL_BASE_R), 0.0, 1.0);
  if (hNorm <= 0.002 || hNorm >= 0.998) return 0.0;

  vec2 wmUv = posKm.xz * 0.048 + uCloudOffset;
  vec4 wm = texture(uWeatherMapTex, wmUv);

  // Smooth global weather coverage blended with macro storm cells
  float macroCov = mix(wm.r, wm.a, 0.35);
  float localCov = clamp(macroCov * (0.48 + uCloudCoverage * 0.92) + (uCloudCoverage - 0.5) * 0.34, 0.0, 1.0);
  float effType = clamp(mix(wm.b, uCloudType, 0.62), 0.0, 1.0);
  float hGrad = cloudHeightGradient(hNorm, effType);
  // Soft rounded base & crown envelope prevents crisp flat shell slices
  float softVert = smoothstep(0.0, 0.24, hNorm) * smoothstep(1.0, 0.52, hNorm);
  hGrad = mix(hGrad, hGrad * softVert, 0.45);

  vec3 windShift = vec3(uCloudOffset.x * 16.0, 0.0, uCloudOffset.y * 16.0);
  vec3 baseUv = (posKm + windShift) * 0.145;
  vec4 baseSample = texture(uCloudBaseTex, baseUv);
  float lowFbm = baseSample.g * 0.55 + baseSample.b * 0.30 + baseSample.a * 0.15;
  float rawShape = mix(baseSample.r, lowFbm, 0.32) * hGrad;

  float covLow = mix(0.68, 0.16, localCov);
  float covHigh = min(0.98, covLow + 0.42);
  float d = smoothstep(covLow, covHigh, rawShape) * localCov;
  if (d <= 0.002) return 0.0;

  if (withDetail) {
    // Gentle billowing edge erosion (zero harsh warp!)
    vec3 detUv = (posKm + windShift * 1.25) * 0.58;
    vec3 det = texture(uCloudDetailTex, detUv).rgb;
    float detFbm = det.r * 0.58 + det.g * 0.28 + det.b * 0.14;
    float erode = mix(0.18, 0.04, smoothstep(0.0, 0.65, hNorm)) * (detFbm - 0.35);
    d = max(0.0, d - erode * (1.0 - d * 0.55));
  }
  return max(0.0, d * 0.85);
}

// Wrenninge 3-octave multi-scattering Beer-Lambert approximation
float evalMultiScatterAtten(float tau, float cosTheta) {
  float a = 1.0;
  float b = 1.0;
  float c = 1.0;
  float acc = 0.0;
  for (int i = 0; i < 3; i++) {
    acc += b * exp(-tau * a) * dualLobeHG(cosTheta * c);
    a *= 0.48;
    b *= 0.56;
    c *= 0.58;
  }
  return acc;
}

// Delicate high-altitude wind-swept Cirrus & Altostratus veil (pure smooth procedural FBM — zero marble swirls!)
vec4 evalCirrusLayer(vec3 rd, vec3 sunDir, vec3 moonDir) {
  if (rd.y < 0.045) return vec4(0.0);
  float t = 9.5 / max(0.09, rd.y);
  vec2 baseUv = rd.xz * (t * 0.028) + uCloudOffset * 0.65 + vec2(uTime * 0.0012, uTime * 0.0004);
  // Subtle wind-aligned shear stretch (anisotropic wispy filaments, no vortex swirls)
  vec2 windUv = vec2(baseUv.x * 0.62 + baseUv.y * 0.18, baseUv.y * 1.38 - baseUv.x * 0.14);
  float gentleWarp = (clFbm2(windUv * 0.42 + vec2(3.1, -1.7)) - 0.5) * 0.18;
  float nMacro = clFbm2(windUv * 0.85 + vec2(gentleWarp, -gentleWarp * 0.6));
  float nFine  = clFbm2(windUv * 2.15 + vec2(-gentleWarp * 0.8, 4.2));
  float streaks = smoothstep(0.46, 0.88, nMacro * 0.72 + nFine * 0.28);

  float horizonFade = smoothstep(0.045, 0.26, rd.y);
  float density = streaks * horizonFade * mix(0.10, 0.34, clamp(uCloudCoverage, 0.0, 1.0));
  if (density < 0.004) return vec4(0.0);

  float sunVis = smoothstep(-0.14, 0.22, sunDir.y);
  float sunPhase = mix(0.45, 1.85, pow(max(0.0, dot(rd, sunDir)), 4.0));
  vec3 sunLit = uSunLightColor * (0.28 + 0.58 * sunVis) * sunPhase;
  float moonPhase = mix(0.32, 1.25, pow(max(0.0, dot(rd, moonDir)), 3.0));
  vec3 moonLit = uMoonLightColor * (0.22 + 0.56 * smoothstep(-0.08, 0.25, moonDir.y)) * moonPhase;
  vec3 col = sunLit * 0.55 + moonLit * 0.52 + uAmbientSkyColor * 0.82;
  return vec4(col * density, density);
}

// Primary spherical-shell volumetric raymarch returning (inScatteredRadiance, transmittance)
vec4 renderVolumetricClouds(vec3 rd, vec3 sunDir, vec3 moonDir, float ignJitter) {
  if (rd.y < 0.015) return vec4(0.0, 0.0, 0.0, 1.0);
  vec3 ro = vec3(0.0, CL_EARTH_R + 0.12, 0.0);

  vec2 hBase = clRaySphere(ro, rd, CL_BASE_R);
  vec2 hTop  = clRaySphere(ro, rd, CL_TOP_R);
  float tStart = max(0.0, hBase.y);
  float tEnd   = min(hTop.y, tStart + 22.0);
  if (tEnd <= tStart) return vec4(0.0, 0.0, 0.0, 1.0);

  // Smooth step density eliminates contour slicing while staying mobile-friendly at 0.55x RT
  int steps = int(mix(14.0, 22.0, smoothstep(0.05, 0.55, rd.y)));
  float dt = (tEnd - tStart) / float(steps);

  float cosSun = dot(rd, sunDir);
  float cosMoon = dot(rd, moonDir);
  float cosBolt = dot(rd, uLightningOriginDir);

  float trans = 1.0;
  vec3 accum = vec3(0.0);
  float t = tStart + dt * ignJitter;

  bool useSun = sunDir.y > -0.10;
  vec3 keyDir = useSun ? sunDir : moonDir;

  for (int i = 0; i < 24; i++) {
    if (i >= steps || trans < 0.025) break;
    vec3 p = ro + rd * t;
    float hNorm = 0.0;
    bool useDetail = (t - tStart) < 12.0 && trans > 0.20;
    float d = sampleCloudDensity(p, hNorm, useDetail);

    if (d > 0.003) {
      float lightTau = 0.0;
      float lt = 0.28;
      for (int j = 0; j < 3; j++) {
        float lh;
        lightTau += sampleCloudDensity(p + keyDir * lt, lh, false) * (0.38 + float(j) * 0.24);
        if (lightTau > 2.4) break;
        lt *= 1.95;
      }

      // Soft physical optical depth (billowing volumetric mass, zero hard banding)
      float stepTau = d * dt * 0.42;
      float powder = 1.0 - exp(-2.0 * stepTau * 3.2);
      float scatterSun = useSun
        ? evalMultiScatterAtten(lightTau * 0.95, cosSun) * mix(0.74, 1.24, powder)
        : 0.0;
      float scatterMoon = evalMultiScatterAtten((useSun ? 0.55 : lightTau * 0.78), cosMoon) * mix(0.70, 1.18, powder);

      float boltGlow = 0.0;
      if (uLightningFlash > 0.01) {
        float prox = pow(max(0.0, cosBolt * 0.5 + 0.5), 3.0);
        boltGlow = uLightningFlash * (0.32 + 1.65 * prox) * (1.0 - hNorm * 0.50) * exp(-lightTau * 0.35);
      }

      // Soft vertical ambient gradient: slate-blue rain bases -> subtly pale moon/sky-lit crowns
      float heightAmb = mix(0.42, 1.12, hNorm) * mix(1.0, 0.58, smoothstep(0.55, 0.98, uCloudCoverage) * (1.0 - hNorm));
      vec3 lit = uSunLightColor * scatterSun * 1.95
               + uMoonLightColor * scatterMoon * 1.38
               + vec3(0.74, 0.85, 1.16) * boltGlow * 2.4
               + uAmbientSkyColor * heightAmb;

      float stepT = exp(-stepTau);
      accum += trans * lit * (1.0 - stepT);
      trans *= stepT;
    }
    t += dt;
  }

  // Soft wide horizon aerial melt matching Hillaire sky haze seamlessly
  float horFade = smoothstep(0.015, 0.22, rd.y);
  accum *= horFade;
  trans = mix(1.0, trans, horFade);

  // Layer delicate wispy cirrus behind lower volumetric cumulus
  vec4 cirrus = evalCirrusLayer(rd, sunDir, moonDir);
  accum += trans * cirrus.rgb;
  trans *= (1.0 - cirrus.a * 0.65);

  return vec4(accum, trans);
}
`;
