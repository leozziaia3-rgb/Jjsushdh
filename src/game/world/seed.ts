/**
 * Deterministic PRNG, stable integer/coordinate hashing, and multi-octave procedural noise
 * for "Umbra: Terror en el bosque".
 * Pure math (zero external dependencies, zero allocation in hot queries).
 */

export const DEFAULT_WORLD_SEED = 0x554d4252; // "UMBR"

let _activeSeed = DEFAULT_WORLD_SEED >>> 0;
let _seedOffsetX = 0;
let _seedOffsetZ = 0;

/** Updates the active world seed and deterministic noise domain offsets. */
export function setWorldSeed(seed: number): number {
  const s = (Math.floor(seed) >>> 0) || DEFAULT_WORLD_SEED;
  _activeSeed = s;
  const rng = createMulberry32(s);
  _seedOffsetX = (rng() - 0.5) * 240.0;
  _seedOffsetZ = (rng() - 0.5) * 240.0;
  return _activeSeed;
}

export function getWorldSeed(): number {
  return _activeSeed;
}

export function getSeedOffsets(): { x: number; z: number } {
  return { x: _seedOffsetX, z: _seedOffsetZ };
}

/** Fast deterministic Mulberry32 PRNG returning floats in [0, 1). */
export function createMulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** PCG32-inspired stateless 2D integer hash returning float in [0, 1). */
export function hash2D(ix: number, iz: number, seed = _activeSeed): number {
  let h = Math.imul(ix | 0, 374761393);
  h = (h + Math.imul(iz | 0, 668265263)) | 0;
  h = (h + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/** Stateless 3D integer hash returning float in [0, 1). */
export function hash3D(ix: number, iy: number, iz: number, seed = _activeSeed): number {
  let h = Math.imul(ix | 0, 374761393);
  h = (h + Math.imul(iy | 0, 668265263)) | 0;
  h = (h + Math.imul(iz | 0, 2147483647)) | 0;
  h = (h + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/** Deterministic unit gradient angle hash in [0, 2π). */
function grad2Dot(ix: number, iz: number, fx: number, fz: number, seed: number): number {
  const h = hash2D(ix, iz, seed);
  // 8-direction fast gradient table keeps isotropy high and cost tiny
  const idx = (Math.floor(h * 8) & 7);
  switch (idx) {
    case 0: return fx + fz;
    case 1: return -fx + fz;
    case 2: return fx - fz;
    case 3: return -fx - fz;
    case 4: return fx * 1.41421356;
    case 5: return -fx * 1.41421356;
    case 6: return fz * 1.41421356;
    default: return -fz * 1.41421356;
  }
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Standard cubic smoothstep. */
export function smoothstep3(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Quintic C2-continuous smoothstep (6t^5 - 15t^4 + 10t^3).
 * Eliminates second-derivative crease artifacts at SDF POI terrace transitions.
 */
export function smoothstep5(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Smooth 2D value noise in [0, 1] using quintic interpolation. */
export function valueNoise2D(x: number, z: number, seed = _activeSeed): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** Smooth 2D gradient noise in roughly [-1, 1] using quintic interpolation. */
export function gradNoise2D(x: number, z: number, seed = _activeSeed): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const n00 = grad2Dot(ix, iz, fx, fz, seed);
  const n10 = grad2Dot(ix + 1, iz, fx - 1, fz, seed);
  const n01 = grad2Dot(ix, iz + 1, fx, fz - 1, seed);
  const n11 = grad2Dot(ix + 1, iz + 1, fx - 1, fz - 1, seed);

  const nx0 = n00 + (n10 - n00) * ux;
  const nx1 = n01 + (n11 - n01) * ux;
  return (nx0 + (nx1 - nx0) * uz) * 0.72;
}

/** Multi-octave rotated fractional Brownian motion in roughly [-1, 1]. */
export function fbm2D(x: number, z: number, octaves = 5, seed = _activeSeed): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = x;
  let pz = z;
  // Orthogonal 37° rotation eliminates axis-aligned grid artifacts across octaves
  const cosR = 0.7986355;
  const sinR = 0.6018150;
  for (let i = 0; i < octaves; i++) {
    sum += amp * gradNoise2D(px, pz, seed + i * 1013);
    norm += amp;
    const nx = (px * cosR - pz * sinR) * 2.04 + 17.13;
    const nz = (px * sinR + pz * cosR) * 2.04 - 9.41;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Ridged Multifractal noise in [0, 1] for alpine crests, rock ribs, and ravine walls. */
export function ridgedFbm2D(x: number, z: number, octaves = 4, seed = _activeSeed): number {
  let sum = 0;
  let amp = 0.55;
  let weight = 1.0;
  let norm = 0;
  let px = x;
  let pz = z;
  const cosR = 0.8290376;
  const sinR = -0.5591929;
  for (let i = 0; i < octaves; i++) {
    let signal = 1.0 - Math.abs(gradNoise2D(px, pz, seed + 7919 + i * 977));
    signal = clamp(signal, 0, 1);
    signal *= signal * weight;
    weight = clamp(signal * 1.85, 0.25, 1.0);
    sum += signal * amp;
    norm += amp;
    const nx = (px * cosR - pz * sinR) * 2.11 - 11.7;
    const nz = (px * sinR + pz * cosR) * 2.11 + 23.4;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return norm > 0 ? clamp(sum / norm, 0, 1) : 0;
}

/** Domain-warped FBM for organic geological folding and drainage draws. */
export function warpedFbm2D(
  x: number,
  z: number,
  warpStrength = 0.85,
  octaves = 5,
  seed = _activeSeed
): number {
  const qx = fbm2D(x + 3.1, z + 7.4, 3, seed + 31);
  const qz = fbm2D(x - 5.2, z + 1.9, 3, seed + 71);
  return fbm2D(x + qx * warpStrength, z + qz * warpStrength, octaves, seed + 131);
}

/** Chunk-key helper with stable integer coordinates. */
export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/** Deterministic seed derived from chunk coordinates and global world seed. */
export function chunkSeed(cx: number, cz: number, salt = 0): number {
  let h = Math.imul(cx | 0, 374761393);
  h = (h + Math.imul(cz | 0, 668265263)) | 0;
  h = (h + Math.imul(_activeSeed | 0, 1442695041)) | 0;
  h = (h + Math.imul(salt | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
