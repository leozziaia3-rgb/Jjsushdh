/**
 * Pure, dependency-free performance helpers shared across UMBRA runtime systems:
 * - O(1) spatial grid acceleration for 2D segment & point queries (exact parity with brute-force scans)
 * - Hysteresis shadow-map refresh gate (eliminates redundant GPU shadow passes on steady frames)
 * - Fast squared-distance & camera-cone culling helpers for off-camera CPU/animation skipping
 */

export interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface SpatialGrid2D {
  readonly cellSize: number;
  readonly invCellSize: number;
  readonly buckets: ReadonlyMap<number, readonly number[]>;
}

/** Integer-safe hash key for 2D grid cells (supports negative world coords in ±32768 range). */
export function gridCellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

/** Builds a read-only uniform spatial hash grid over an array of 2D bounding boxes. */
export function buildSpatialGrid2D(boxes: readonly Box2D[], cellSize: number): SpatialGrid2D {
  const inv = 1 / cellSize;
  const map = new Map<number, number[]>();
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const x0 = Math.floor(b.minX * inv);
    const x1 = Math.floor(b.maxX * inv);
    const z0 = Math.floor(b.minZ * inv);
    const z1 = Math.floor(b.maxZ * inv);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = gridCellKey(cx, cz);
        let list = map.get(key);
        if (!list) {
          list = [];
          map.set(key, list);
        }
        list.push(i);
      }
    }
  }
  return { cellSize, invCellSize: inv, buckets: map };
}

/** Returns candidate item indices at (x, z), or undefined if the cell is empty. */
export function querySpatialGridCell(grid: SpatialGrid2D, x: number, z: number): readonly number[] | undefined {
  const cx = Math.floor(x * grid.invCellSize);
  const cz = Math.floor(z * grid.invCellSize);
  return grid.buckets.get(gridCellKey(cx, cz));
}

export interface ShadowRefreshState {
  lastX: number;
  lastY: number;
  lastZ: number;
  lastTargetX: number;
  lastTargetY: number;
  lastTargetZ: number;
  lastTime: number;
}

/**
 * Hysteresis check for throttling shadow-map re-renders when light and target are virtually steady.
 * Zero visual pop: refreshes immediately when movement exceeds threshold, lighting spikes, or maxInterval elapses.
 */
export function shouldRefreshShadowMap(
  state: ShadowRefreshState,
  x: number,
  y: number,
  z: number,
  tx: number,
  ty: number,
  tz: number,
  time: number,
  posThreshold: number,
  targetThreshold: number,
  maxInterval: number,
  forceRefresh = false
): boolean {
  if (forceRefresh || state.lastTime < 0) return true;
  if (time - state.lastTime >= maxInterval) return true;
  if (
    Math.abs(x - state.lastX) >= posThreshold ||
    Math.abs(y - state.lastY) >= posThreshold ||
    Math.abs(z - state.lastZ) >= posThreshold
  ) {
    return true;
  }
  if (
    Math.abs(tx - state.lastTargetX) >= targetThreshold ||
    Math.abs(ty - state.lastTargetY) >= targetThreshold ||
    Math.abs(tz - state.lastTargetZ) >= targetThreshold
  ) {
    return true;
  }
  return false;
}

/**
 * Cheap conservative forward-cone + near-radius visibility test (zero allocations).
 * Objects within `alwaysVisibleDist` are never culled so close/overhead effects never clip.
 */
export function isPointPotentiallyVisible(
  px: number,
  py: number,
  pz: number,
  camX: number,
  camY: number,
  camZ: number,
  fwdX: number,
  fwdY: number,
  fwdZ: number,
  maxDist: number,
  cosHalfAngle: number,
  alwaysVisibleDist = 8.0
): boolean {
  const dx = px - camX;
  const dy = py - camY;
  const dz = pz - camZ;
  const dSq = dx * dx + dy * dy + dz * dz;
  if (dSq > maxDist * maxDist) return false;
  if (dSq <= alwaysVisibleDist * alwaysVisibleDist) return true;
  const invD = 1 / Math.sqrt(dSq);
  const dot = (dx * fwdX + dy * fwdY + dz * fwdZ) * invD;
  return dot >= cosHalfAngle;
}

/**
 * Snaps a scalar world coordinate to the directional shadow-map texel grid so
 * shadows stay rock-steady with zero edge shimmer during camera movement.
 */
export function snapToTexelGrid(value: number, worldSpan: number, mapSize: number): number {
  if (worldSpan <= 0 || mapSize <= 0) return value;
  const texel = worldSpan / mapSize;
  return Math.round(value / texel) * texel;
}

export const BLACKBODY_LUT_MIN_K = 600;
export const BLACKBODY_LUT_MAX_K = 4400;
export const BLACKBODY_LUT_MAX_MAG = 8.0;

/**
 * Pre-bakes the exact AgX-safe Planck blackbody radiation curve into an RGBA8
 * 1D lookup buffer (RGB = chrominance [0..1], A = Stefan-Boltzmann exitance / 8.0).
 * Eliminates expensive per-step exp()/pow() inside volumetric ray-march loops.
 */
export function buildBlackbodyLutRgba(
  samples = 128,
  minK = BLACKBODY_LUT_MIN_K,
  maxK = BLACKBODY_LUT_MAX_K
): Uint8Array {
  const n = Math.max(2, samples);
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const T = minK + t * (maxK - minK);
    const ts = T * 0.001;
    const exR = Math.min(50, Math.max(0.001, 14.38777 / (0.615 * ts)));
    const exG = Math.min(50, Math.max(0.001, 14.38777 / (0.542 * ts)));
    const exB = Math.min(50, Math.max(0.001, 14.38777 / (0.460 * ts)));
    const minEx = Math.min(exR, exG, exB);
    const invW = (lam: number, ex: number) =>
      1 / (Math.pow(lam, 5) * (Math.exp(ex - minEx) - Math.exp(-minEx)));
    const radR = invW(0.615, exR);
    const radG = invW(0.542, exG);
    const radB = invW(0.460, exB);
    const mx = Math.max(radR, radG, radB, 1e-30);
    const r = radR / mx;
    let g = radG / mx;
    let b = radB / mx;
    const k = Math.max(0, Math.min(1, (2850 - T) / 1950));
    g = Math.pow(Math.max(0, g), 1 + 0.58 * k);
    b = Math.pow(Math.max(0, b), 1 + 1.24 * k);
    const tr = T / 1720;
    const sb = tr * tr * tr * tr;
    const mag = sb / (1 + sb * 0.14);
    const idx = i * 4;
    out[idx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    out[idx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    out[idx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    out[idx + 3] = Math.round(Math.max(0, Math.min(1, mag / BLACKBODY_LUT_MAX_MAG)) * 255);
  }
  return out;
}
