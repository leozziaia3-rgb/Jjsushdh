/**
 * Catmull-Rom trail network SDF, wagon-rut cross-section profile,
 * carved river/ravine hydrology splines, flow-tangent field, and dark swamp basin.
 */

import { clamp, smoothstep5, valueNoise2D } from './seed';
import { buildSpatialGrid2D, querySpatialGridCell, type Box2D } from '../utils/perfHelpers';

export interface Vec2 {
  x: number;
  z: number;
}

export interface RiverSamplePt {
  x: number;
  z: number;
  waterY: number;
  halfWidth: number;
  bankWidth: number;
  depth: number;
  tx: number; // unit tangent X (downstream flow direction)
  tz: number; // unit tangent Z
  arcS: number; // cumulative distance along stream (meters)
}

export type TrailTier = 'main' | 'secondary' | 'mysterious';

export function getTrailTierCode(tier: TrailTier): number {
  if (tier === 'main') return 1.0;
  if (tier === 'mysterious') return 0.5;
  return 0.0;
}

export interface TrailSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  width: number;
  isMain: boolean;
  tier: TrailTier;
}

export interface RiverQuery {
  dist: number;       // unsigned distance to river centerline
  halfWidth: number;  // water half-width at nearest point
  bankWidth: number;  // full carved valley bank half-width
  waterY: number;     // interpolated water surface height
  depth: number;      // max channel bed depth below waterY
  tx: number;         // unit downstream tangent X
  tz: number;         // unit downstream tangent Z
  signedSide: number; // -1..1 across river
  arcS: number;
  inWater: boolean;
  waterDepth: number; // depth below waterY at query point (>0 means submerged)
}

export interface SwampQuery {
  mask: number;       // 0 = dry, 1 = deep swamp heart
  shoreMask: number;  // 0..1 shoreline band for reeds & mud
  waterY: number;     // flat swamp water elevation
  bedDepth: number;   // target carving depth below waterY
}

export interface TrailQuery {
  dist: number;
  mask: number;           // 0 = off trail, 1 = center of packed dirt/gravel trail
  rutDepth: number;       // subtle double wagon-rut depression in meters (0..0.11)
  edgeLitter: number;     // 0..1 leaf litter/gravel fade band along margins
  isMain: boolean;
  tier: TrailTier;
  mysteriousMask: number; // 0..1 subtle mossy slate trace blend for mysterious paths
}

/** Evaluated Catmull-Rom 2D spline helper. */
export function sampleCatmullRom2D(pts: readonly Vec2[], tNorm: number): Vec2 {
  const n = pts.length;
  if (n === 0) return { x: 0, z: 0 };
  if (n === 1) return { x: pts[0].x, z: pts[0].z };
  const segs = n - 1;
  const f = clamp(tNorm, 0, 1) * segs;
  const i1 = Math.min(segs - 1, Math.floor(f));
  const t = f - i1;
  const p0 = pts[Math.max(0, i1 - 1)];
  const p1 = pts[i1];
  const p2 = pts[Math.min(n - 1, i1 + 1)];
  const p3 = pts[Math.min(n - 1, i1 + 2)];
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

/** Canonical coordinates for all expanded Umbra POIs (original anchors preserved exactly). */
export const WORLD_POI_COORDS = {
  // Original anchor POIs
  spawn: { x: 0, z: 36 },
  gate: { x: 0, z: 30 },
  crossroads: { x: 0, z: 8 },
  chapel: { x: -2, z: -26 },
  cabin_ranger: { x: 26, z: 2 },
  cabin_lumber: { x: -38, z: 26 },
  cabin_hunter: { x: 54, z: -28 },
  cabin_infirmary: { x: -56, z: -18 },
  cemetery: { x: -28, z: 4 },
  generator: { x: 22, z: -28 },
  shrine: { x: -24, z: -26 },
  // Expanded open-world POIs across ~1.36 km valley
  bridge_south: { x: 118, z: 48 },
  bridge_west: { x: -124, z: -16 },
  sawmill: { x: 172, z: 122 },
  fire_lookout: { x: 224, z: -148 },
  swamp_boardwalk: { x: -158, z: 142 },
  campsite: { x: -96, z: 74 },
  crypt_ruins: { x: -18, z: -248 },
  monoliths: { x: -224, z: -122 },
  overlook: { x: 318, z: -248 },
  north_well: { x: -116, z: -114 },
  // New explorable settlements, camps & citadel
  citadel: { x: -165, z: -315 },
  river_hamlet: { x: 248, z: 32 },
  survey_camp: { x: 304, z: 174 },
  palisade_fort: { x: -332, z: -28 },
  marsh_hamlet: { x: 48, z: 242 },
} as const;

export const SWAMP_CENTER = { x: -168, z: 150, radius: 74, waterY: -1.45 } as const;
export const OUTER_LAKE_CENTER = { x: -410, z: 255, radius: 138, waterY: -1.85 } as const;

// Build smooth polyline segments from Catmull-Rom control splines
function tessellateSpline(
  pts: readonly Vec2[],
  stepsPerSeg: number,
  width: number,
  tier: TrailTier,
  out: TrailSegment[]
): void {
  const isMain = tier === 'main';
  const totalSteps = Math.max(2, (pts.length - 1) * stepsPerSeg);
  let prev = sampleCatmullRom2D(pts, 0);
  for (let i = 1; i <= totalSteps; i++) {
    const cur = sampleCatmullRom2D(pts, i / totalSteps);
    out.push({ ax: prev.x, az: prev.z, bx: cur.x, bz: cur.z, width, isMain, tier });
    prev = cur;
  }
}

const _trailSegments: TrailSegment[] = [];

// ── MAIN ROADS (packed wet gravel + wagon ruts) ──────────────────────────────
// Central anchor avenues (preserved exact coverage over spawn, gate, crossroads, chapel, cabins, cemetery)
tessellateSpline(
  [
    { x: 0, z: 44 },
    { x: 0, z: 36 },
    { x: 0, z: 28 },
    { x: 1.5, z: 16 },
    { x: 0, z: 8 },
    { x: -2, z: -8 },
    { x: -2, z: -26 },
  ],
  4,
  2.35,
  'main',
  _trailSegments
);
// East fork: crossroads -> ranger cabin -> bridge_south -> sawmill -> river_hamlet
tessellateSpline(
  [
    { x: 0, z: 8 },
    { x: 13, z: 6 },
    { x: 26, z: 2 },
    { x: 64, z: 16 },
    { x: 96, z: 34 },
    { x: 118, z: 48 },
    { x: 148, z: 82 },
    { x: 172, z: 122 },
  ],
  4,
  2.2,
  'main',
  _trailSegments
);
// Ford road: bridge_south -> sawmill spur -> river_hamlet -> fire_lookout approach
tessellateSpline(
  [
    { x: 118, z: 48 },
    { x: 158, z: 54 },
    { x: 204, z: 46 },
    { x: 248, z: 32 },
  ],
  4,
  2.15,
  'main',
  _trailSegments
);
// West fork: crossroads -> cemetery -> infirmary -> bridge_west -> monoliths -> palisade_fort
tessellateSpline(
  [
    { x: 0, z: 8 },
    { x: -14, z: 7 },
    { x: -28, z: 4 },
    { x: -46, z: -8 },
    { x: -56, z: -18 },
    { x: -92, z: -18 },
    { x: -124, z: -16 },
    { x: -176, z: -58 },
    { x: -224, z: -122 },
  ],
  4,
  2.15,
  'main',
  _trailSegments
);
// West timber road: bridge_west -> palisade_fort
tessellateSpline(
  [
    { x: -124, z: -16 },
    { x: -188, z: -8 },
    { x: -256, z: -14 },
    { x: -332, z: -28 },
  ],
  4,
  2.1,
  'main',
  _trailSegments
);
// Chapel -> radio generator -> hunter cabin -> fire lookout -> overlook ridge
tessellateSpline(
  [
    { x: -2, z: -16 },
    { x: 10, z: -21 },
    { x: 22, z: -28 },
    { x: 38, z: -28 },
    { x: 54, z: -28 },
    { x: 102, z: -68 },
    { x: 168, z: -108 },
    { x: 224, z: -148 },
    { x: 274, z: -196 },
    { x: 318, z: -248 },
  ],
  4,
  2.1,
  'main',
  _trailSegments
);
// Chapel -> crypt ruins -> citadel (far north pilgrimage road)
tessellateSpline(
  [
    { x: -2, z: -26 },
    { x: -6, z: -74 },
    { x: -12, z: -138 },
    { x: -16, z: -196 },
    { x: -18, z: -248 },
  ],
  4,
  2.2,
  'main',
  _trailSegments
);
// Gate -> lumber cabin -> campsite -> swamp boardwalk
tessellateSpline(
  [
    { x: 0, z: 24 },
    { x: -16, z: 26 },
    { x: -38, z: 26 },
    { x: -68, z: 48 },
    { x: -96, z: 74 },
    { x: -128, z: 108 },
    { x: -158, z: 142 },
  ],
  4,
  2.1,
  'main',
  _trailSegments
);

// ── SECONDARY TRAILS (worn damp earth, pine needles & roots) ──────────────────
// Ranger cabin -> radio generator connector
tessellateSpline(
  [
    { x: 22, z: -2 },
    { x: 22, z: -16 },
    { x: 22, z: -28 },
  ],
  3,
  2.0,
  'secondary',
  _trailSegments
);
// Chapel -> old well -> infirmary
tessellateSpline(
  [
    { x: -2, z: -16 },
    { x: -13, z: -20 },
    { x: -24, z: -26 },
    { x: -40, z: -21 },
    { x: -56, z: -18 },
  ],
  3,
  1.95,
  'secondary',
  _trailSegments
);
// Old well -> north mossy well -> monoliths
tessellateSpline(
  [
    { x: -24, z: -26 },
    { x: -64, z: -72 },
    { x: -116, z: -114 },
    { x: -178, z: -118 },
    { x: -224, z: -122 },
  ],
  4,
  1.85,
  'secondary',
  _trailSegments
);
// Sawmill -> lookout ridge east connector (passing river_hamlet)
tessellateSpline(
  [
    { x: 172, z: 122 },
    { x: 214, z: 80 },
    { x: 248, z: 32 },
    { x: 262, z: -56 },
    { x: 224, z: -148 },
  ],
  4,
  1.85,
  'secondary',
  _trailSegments
);
// Sawmill -> survey_camp expedition track
tessellateSpline(
  [
    { x: 172, z: 122 },
    { x: 218, z: 148 },
    { x: 262, z: 168 },
    { x: 304, z: 174 },
  ],
  4,
  1.9,
  'secondary',
  _trailSegments
);
// River_hamlet -> survey_camp supply track
tessellateSpline(
  [
    { x: 248, z: 32 },
    { x: 278, z: 80 },
    { x: 298, z: 128 },
    { x: 304, z: 174 },
  ],
  4,
  1.75,
  'secondary',
  _trailSegments
);
// Crypt_ruins -> citadel approach road
tessellateSpline(
  [
    { x: -18, z: -248 },
    { x: -68, z: -274 },
    { x: -118, z: -298 },
    { x: -165, z: -315 },
  ],
  4,
  1.95,
  'secondary',
  _trailSegments
);
// Palisade_fort -> swamp_boardwalk flank trail
tessellateSpline(
  [
    { x: -332, z: -28 },
    { x: -308, z: 38 },
    { x: -246, z: 98 },
    { x: -158, z: 142 },
  ],
  4,
  1.8,
  'secondary',
  _trailSegments
);
// Sawmill -> marsh_hamlet timber-peat road
tessellateSpline(
  [
    { x: 172, z: 122 },
    { x: 146, z: 178 },
    { x: 102, z: 222 },
    { x: 48, z: 242 },
  ],
  4,
  1.85,
  'secondary',
  _trailSegments
);
// Lumber cabin -> marsh_hamlet southern path
tessellateSpline(
  [
    { x: -38, z: 26 },
    { x: -16, z: 92 },
    { x: 12, z: 174 },
    { x: 48, z: 242 },
  ],
  4,
  1.7,
  'secondary',
  _trailSegments
);
// Cemetery -> old well connector (original trail preserved)
tessellateSpline(
  [
    { x: -25, z: 0 },
    { x: -24, z: -14 },
    { x: -24, z: -26 },
  ],
  3,
  1.9,
  'secondary',
  _trailSegments
);

// ── MYSTERIOUS TRAILS (subtle mossy slate, pale stone flecks, hidden loops) ───
// Ancient Pilgrim's Trace: monoliths -> winding ravine ridge -> citadel
tessellateSpline(
  [
    { x: -224, z: -122 },
    { x: -272, z: -168 },
    { x: -286, z: -232 },
    { x: -236, z: -286 },
    { x: -165, z: -315 },
  ],
  5,
  1.55,
  'mysterious',
  _trailSegments
);
// Forgotten Watch Loop: palisade_fort -> curving north-east -> monoliths
tessellateSpline(
  [
    { x: -332, z: -28 },
    { x: -328, z: -86 },
    { x: -282, z: -118 },
    { x: -224, z: -122 },
  ],
  4,
  1.45,
  'mysterious',
  _trailSegments
);
// Smuggler's Bog Path: swamp_boardwalk -> misty southern rim -> marsh_hamlet -> campsite loop
tessellateSpline(
  [
    { x: -158, z: 142 },
    { x: -122, z: 204 },
    { x: -46, z: 246 },
    { x: 48, z: 242 },
  ],
  5,
  1.5,
  'mysterious',
  _trailSegments
);
tessellateSpline(
  [
    { x: 48, z: 242 },
    { x: -14, z: 192 },
    { x: -64, z: 132 },
    { x: -96, z: 74 },
  ],
  4,
  1.35,
  'mysterious',
  _trailSegments
);
// Whispering Crest Trail: crypt_ruins -> sweeping northern ridge -> overlook
tessellateSpline(
  [
    { x: -18, z: -248 },
    { x: 58, z: -288 },
    { x: 152, z: -274 },
    { x: 242, z: -272 },
    { x: 318, z: -248 },
  ],
  5,
  1.5,
  'mysterious',
  _trailSegments
);
// Trapper's Whisper Cut: cabin_hunter -> hidden eastern curve -> river_hamlet
tessellateSpline(
  [
    { x: 54, z: -28 },
    { x: 112, z: -22 },
    { x: 176, z: -2 },
    { x: 248, z: 32 },
  ],
  4,
  1.4,
  'mysterious',
  _trailSegments
);
// Mossy Well Detour: north_well -> curving toward crypt_ruins through ancient pines
tessellateSpline(
  [
    { x: -116, z: -114 },
    { x: -94, z: -172 },
    { x: -58, z: -216 },
    { x: -18, z: -248 },
  ],
  4,
  1.4,
  'mysterious',
  _trailSegments
);
// Eastern Wilds Trace: overlook -> steep misty descent -> survey_camp
tessellateSpline(
  [
    { x: 318, z: -248 },
    { x: 368, z: -146 },
    { x: 382, z: -18 },
    { x: 356, z: 98 },
    { x: 304, z: 174 },
  ],
  5,
  1.45,
  'mysterious',
  _trailSegments
);

// Build spatial bounds per segment for fast rejection
interface TrailSegPacked {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  abx: number;
  abz: number;
  invLenSq: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  width: number;
  isMain: boolean;
  tier: TrailTier;
}

const _trailPacked: TrailSegPacked[] = _trailSegments.map((s) => {
  const abx = s.bx - s.ax;
  const abz = s.bz - s.az;
  const lenSq = abx * abx + abz * abz;
  const pad = s.width + 4.5;
  return {
    ax: s.ax,
    az: s.az,
    bx: s.bx,
    bz: s.bz,
    abx,
    abz,
    invLenSq: lenSq > 1e-6 ? 1 / lenSq : 0,
    minX: Math.min(s.ax, s.bx) - pad,
    maxX: Math.max(s.ax, s.bx) + pad,
    minZ: Math.min(s.az, s.bz) - pad,
    maxZ: Math.max(s.az, s.bz) + pad,
    width: s.width,
    isMain: s.isMain,
    tier: s.tier,
  };
});

const _trailGridBoxes: Box2D[] = _trailPacked.map((s) => ({
  minX: s.minX - 6,
  maxX: s.maxX + 6,
  minZ: s.minZ - 6,
  maxZ: s.maxZ + 6,
}));
const _trailGrid = buildSpatialGrid2D(_trailGridBoxes, 24);

export function getTrailSegments(): readonly TrailSegment[] {
  return _trailSegments;
}

/** Fast distance-to-trail query (meters) using O(1) spatial grid acceleration. */
export function distanceToTrail(x: number, z: number): number {
  const bucket = querySpatialGridCell(_trailGrid, x, z);
  if (!bucket) return 9999;
  let minD = 9999;
  for (let bi = 0; bi < bucket.length; bi++) {
    const s = _trailPacked[bucket[bi]];
    if (x < s.minX - 6 || x > s.maxX + 6 || z < s.minZ - 6 || z > s.maxZ + 6) continue;
    const t = clamp(((x - s.ax) * s.abx + (z - s.az) * s.abz) * s.invLenSq, 0, 1);
    const dx = x - (s.ax + s.abx * t);
    const dz = z - (s.az + s.abz * t);
    const d = Math.hypot(dx, dz);
    if (d < minD) minD = d;
  }
  return minD;
}

/** Full trail query with wagon-rut profile, tier classification, and organic leaf-litter edge fade (O(1) spatial lookup). */
export function queryTrail(x: number, z: number): TrailQuery {
  const bucket = querySpatialGridCell(_trailGrid, x, z);
  if (!bucket) {
    return { dist: 9999, mask: 0, rutDepth: 0, edgeLitter: 0, isMain: false, tier: 'secondary', mysteriousMask: 0 };
  }
  let minD = 9999;
  let width = 2.15;
  let isMain = false;
  let tier: TrailTier = 'secondary';
  let minMystD = 9999;
  let mystWidth = 1.5;

  for (let bi = 0; bi < bucket.length; bi++) {
    const s = _trailPacked[bucket[bi]];
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const t = clamp(((x - s.ax) * s.abx + (z - s.az) * s.abz) * s.invLenSq, 0, 1);
    const dx = x - (s.ax + s.abx * t);
    const dz = z - (s.az + s.abz * t);
    const d = Math.hypot(dx, dz);
    if (d < minD) {
      minD = d;
      width = s.width;
      isMain = s.isMain;
      tier = s.tier;
    }
    if (s.tier === 'mysterious' && d < minMystD) {
      minMystD = d;
      mystWidth = s.width;
    }
  }
  if (minD > width + 4.0) {
    return { dist: minD, mask: 0, rutDepth: 0, edgeLitter: 0, isMain: false, tier: 'secondary', mysteriousMask: 0 };
  }
  const wobble = (valueNoise2D(x * 0.24, z * 0.24, 9127) - 0.5) * (tier === 'mysterious' ? 0.92 : 0.72);
  const effD = minD + wobble;
  const inner = width * (tier === 'mysterious' ? 0.48 : 0.6);
  const outer = width * (tier === 'mysterious' ? 1.52 : 1.42);
  const mask = 1 - smoothstep5(inner, outer, effD);
  // Subtle wagon ruts ~0.78 m on each side of centerline on main trails
  const rutBand = isMain ? Math.exp(-Math.pow((Math.abs(minD) - 0.78) / 0.26, 2)) : 0;
  const rutDepth = rutBand * mask * 0.085;
  const edgeLitter = smoothstep5(inner * 0.85, width * 1.05, effD) * (1 - smoothstep5(width * 1.05, outer + 1.2, effD));
  let mysteriousMask = 0;
  if (minMystD < mystWidth + 3.0) {
    const mEff = minMystD + (valueNoise2D(x * 0.28, z * 0.28, 7741) - 0.5) * 0.85;
    mysteriousMask = 1 - smoothstep5(mystWidth * 0.45, mystWidth * 1.48, mEff);
  }
  return { dist: minD, mask, rutDepth, edgeLitter, isMain, tier, mysteriousMask };
}

// =====================================================================
// HYDROLOGY: Main Mountain Stream -> Ravine -> Dark Swamp -> Outer Lake
// + West Ravine Tributary under bridge_west
// =====================================================================

interface RiverControl {
  x: number;
  z: number;
  waterY: number;
  halfWidth: number;
  bankWidth: number;
  depth: number;
}

const MAIN_RIVER_CONTROLS: readonly RiverControl[] = [
  { x: 420, z: -270, waterY: 11.2, halfWidth: 2.8, bankWidth: 11.0, depth: 0.75 },
  { x: 315, z: -120, waterY: 5.4, halfWidth: 3.4, bankWidth: 13.5, depth: 0.95 },
  { x: 224, z: -20, waterY: 1.6, halfWidth: 4.2, bankWidth: 15.0, depth: 1.15 },
  { x: 152, z: 22, waterY: -0.45, halfWidth: 4.9, bankWidth: 16.5, depth: 1.3 },
  { x: 118, z: 48, waterY: -1.15, halfWidth: 5.4, bankWidth: 16.5, depth: 1.45 }, // under bridge_south
  { x: 76, z: 86, waterY: -1.35, halfWidth: 6.0, bankWidth: 17.5, depth: 1.5 },
  { x: 18, z: 112, waterY: -1.42, halfWidth: 6.8, bankWidth: 19.0, depth: 1.55 },
  { x: -64, z: 126, waterY: -1.45, halfWidth: 8.5, bankWidth: 21.0, depth: 1.6 },
  { x: -158, z: 142, waterY: -1.45, halfWidth: 13.0, bankWidth: 26.0, depth: 1.65 }, // feeds swamp
  { x: -252, z: 176, waterY: -1.62, halfWidth: 11.5, bankWidth: 25.0, depth: 1.9 },
  { x: -348, z: 218, waterY: -1.78, halfWidth: 14.0, bankWidth: 29.0, depth: 2.3 },
  { x: -420, z: 265, waterY: -1.85, halfWidth: 20.0, bankWidth: 36.0, depth: 3.1 }, // drains to outer lake
];

const WEST_TRIBUTARY_CONTROLS: readonly RiverControl[] = [
  { x: -285, z: -265, waterY: 8.5, halfWidth: 2.6, bankWidth: 11.0, depth: 0.7 },
  { x: -206, z: -182, waterY: 3.8, halfWidth: 3.1, bankWidth: 12.5, depth: 0.9 },
  { x: -152, z: -86, waterY: 0.55, halfWidth: 3.8, bankWidth: 13.5, depth: 1.1 },
  { x: -124, z: -16, waterY: -0.75, halfWidth: 4.5, bankWidth: 13.5, depth: 1.3 }, // under bridge_west
  { x: -134, z: 54, waterY: -1.28, halfWidth: 5.2, bankWidth: 15.0, depth: 1.4 },
  { x: -162, z: 128, waterY: -1.45, halfWidth: 7.5, bankWidth: 18.0, depth: 1.55 }, // joins swamp
];

function buildRiverSamples(controls: readonly RiverControl[], stepsPerSeg = 14): RiverSamplePt[] {
  const pts2 = controls.map((c) => ({ x: c.x, z: c.z }));
  const total = (controls.length - 1) * stepsPerSeg;
  const raw: RiverSamplePt[] = [];
  let arcS = 0;
  for (let i = 0; i <= total; i++) {
    const tNorm = i / total;
    const p = sampleCatmullRom2D(pts2, tNorm);
    const segF = clamp(tNorm, 0, 1) * (controls.length - 1);
    const i0 = Math.min(controls.length - 2, Math.floor(segF));
    const lt = segF - i0;
    const a = controls[i0];
    const b = controls[i0 + 1];
    const w = lt * lt * (3 - 2 * lt);
    if (i > 0) {
      arcS += Math.hypot(p.x - raw[i - 1].x, p.z - raw[i - 1].z);
    }
    raw.push({
      x: p.x,
      z: p.z,
      waterY: a.waterY + (b.waterY - a.waterY) * w,
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * w,
      bankWidth: a.bankWidth + (b.bankWidth - a.bankWidth) * w,
      depth: a.depth + (b.depth - a.depth) * w,
      tx: 0,
      tz: 1,
      arcS,
    });
  }
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[Math.max(0, i - 1)];
    const next = raw[Math.min(raw.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    raw[i].tx = dx / len;
    raw[i].tz = dz / len;
  }
  return raw;
}

export const MAIN_RIVER_SAMPLES: readonly RiverSamplePt[] = buildRiverSamples(MAIN_RIVER_CONTROLS, 16);
export const WEST_TRIBUTARY_SAMPLES: readonly RiverSamplePt[] = buildRiverSamples(WEST_TRIBUTARY_CONTROLS, 14);

function buildRiverSpatialGrid(samples: readonly RiverSamplePt[], extraPad = 48) {
  const boxes: Box2D[] = samples.map((s) => {
    const r = s.bankWidth * 2.2 + extraPad;
    return { minX: s.x - r, maxX: s.x + r, minZ: s.z - r, maxZ: s.z + r };
  });
  return buildSpatialGrid2D(boxes, 48);
}

const _mainRiverGrid = buildRiverSpatialGrid(MAIN_RIVER_SAMPLES);
const _westTribGrid = buildRiverSpatialGrid(WEST_TRIBUTARY_SAMPLES);

function queryRiverChain(
  x: number,
  z: number,
  samples: readonly RiverSamplePt[],
  grid: ReturnType<typeof buildSpatialGrid2D>
): RiverQuery {
  const bucket = querySpatialGridCell(grid, x, z);
  let bestD2 = Infinity;
  let bestIdx = 0;
  if (bucket) {
    for (let bi = 0; bi < bucket.length; bi++) {
      const idx = bucket[bi];
      const s = samples[idx];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = idx;
      }
    }
  } else {
    // Far outside any river/bank influence: return safe dry distant query without scanning full polyline
    const s = samples[0];
    return {
      dist: 9999,
      halfWidth: s.halfWidth,
      bankWidth: s.bankWidth,
      waterY: s.waterY,
      depth: s.depth,
      tx: s.tx,
      tz: s.tz,
      signedSide: 0,
      arcS: s.arcS,
      inWater: false,
      waterDepth: 0,
    };
  }
  const s = samples[bestIdx];
  const dist = Math.sqrt(bestD2);
  const dx = x - s.x;
  const dz = z - s.z;
  const side = dx * -s.tz + dz * s.tx;
  const signedSide = clamp(side / Math.max(s.halfWidth, 1), -1, 1);
  const inWater = dist < s.halfWidth;
  const profile = 1 - smoothstep5(0, s.halfWidth, dist);
  return {
    dist,
    halfWidth: s.halfWidth,
    bankWidth: s.bankWidth,
    waterY: s.waterY,
    depth: s.depth,
    tx: s.tx,
    tz: s.tz,
    signedSide,
    arcS: s.arcS,
    inWater,
    waterDepth: inWater ? s.depth * Math.pow(profile, 0.72) : 0,
  };
}

/** Combined nearest-channel query across main mountain stream and west tributary. */
export function queryRiver(x: number, z: number): RiverQuery {
  const main = queryRiverChain(x, z, MAIN_RIVER_SAMPLES, _mainRiverGrid);
  const trib = queryRiverChain(x, z, WEST_TRIBUTARY_SAMPLES, _westTribGrid);
  return main.dist - main.halfWidth <= trib.dist - trib.halfWidth ? main : trib;
}

/** Dark stagnant swamp basin + outer glacial lake perimeter query. */
export function querySwampAndLake(x: number, z: number): SwampQuery {
  // Warped organic shoreline for dark forest swamp
  const warpS = (valueNoise2D(x * 0.025, z * 0.025, 4411) - 0.5) * 26.0;
  const ds = Math.hypot(x - SWAMP_CENTER.x, z - SWAMP_CENTER.z) + warpS;
  const swampMask = 1 - smoothstep5(SWAMP_CENTER.radius * 0.35, SWAMP_CENTER.radius, ds);
  const swampShore = smoothstep5(SWAMP_CENTER.radius * 0.62, SWAMP_CENTER.radius * 0.92, ds) * (1 - smoothstep5(SWAMP_CENTER.radius * 0.92, SWAMP_CENTER.radius * 1.38, ds));

  // Outer perimeter cold forest lake (natural SW barrier)
  const warpL = (valueNoise2D(x * 0.018, z * 0.018, 6619) - 0.5) * 34.0;
  const dl = Math.hypot(x - OUTER_LAKE_CENTER.x, z - OUTER_LAKE_CENTER.z) + warpL;
  const lakeMask = 1 - smoothstep5(OUTER_LAKE_CENTER.radius * 0.32, OUTER_LAKE_CENTER.radius, dl);
  const lakeShore = smoothstep5(OUTER_LAKE_CENTER.radius * 0.68, OUTER_LAKE_CENTER.radius * 0.96, dl) * (1 - smoothstep5(OUTER_LAKE_CENTER.radius * 0.96, OUTER_LAKE_CENTER.radius * 1.28, dl));

  if (lakeMask > swampMask) {
    return {
      mask: lakeMask,
      shoreMask: Math.max(swampShore, lakeShore),
      waterY: OUTER_LAKE_CENTER.waterY,
      bedDepth: lakeMask * 3.8,
    };
  }
  return {
    mask: swampMask,
    shoreMask: Math.max(swampShore, lakeShore),
    waterY: SWAMP_CENTER.waterY,
    bedDepth: swampMask * 1.65,
  };
}

/**
 * Pure query returning the local open-water surface height (if any) and actual depth
 * above a known ground height at (x, z). Positive `depth` means (x, z) is submerged.
 */
export function getWaterSurfaceAt(
  x: number,
  z: number,
  groundY: number
): { inWater: boolean; waterY: number; depth: number; isSwamp: boolean } {
  let waterY = -Infinity;
  let isSwamp = false;

  const rv = queryRiver(x, z);
  if (rv.dist < rv.halfWidth * 1.25 && rv.waterY > groundY + 0.01) {
    waterY = rv.waterY;
  }

  const ds = Math.hypot(x - SWAMP_CENTER.x, z - SWAMP_CENTER.z);
  if (ds < SWAMP_CENTER.radius * 1.18 && SWAMP_CENTER.waterY > groundY + 0.01) {
    if (SWAMP_CENTER.waterY > waterY) {
      waterY = SWAMP_CENTER.waterY;
      isSwamp = true;
    }
  }

  const dl = Math.hypot(x - OUTER_LAKE_CENTER.x, z - OUTER_LAKE_CENTER.z);
  if (dl < OUTER_LAKE_CENTER.radius * 1.18 && OUTER_LAKE_CENTER.waterY > groundY + 0.01) {
    if (OUTER_LAKE_CENTER.waterY > waterY) {
      waterY = OUTER_LAKE_CENTER.waterY;
      isSwamp = true;
    }
  }

  if (waterY === -Infinity) {
    return { inWater: false, waterY: -999, depth: 0, isSwamp: false };
  }
  return {
    inWater: true,
    waterY,
    depth: Math.max(0, waterY - groundY),
    isSwamp,
  };
}
