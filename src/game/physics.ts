import type {
  CircleCollider,
  CompassTarget,
  EnemyArchetype,
  InteractableDef,
  ObbCollider,
  PropPlacement,
  SurfaceType,
} from './types';
import { getGroundHeight, getGroundNormal, getPuddleMask, sampleTerrain } from './world/terrainField';
import { queryTrail, distanceToTrail as worldDistanceToTrail } from './world/splinesAndWater';
import { classifyTerrainSurface, getWorldZoneName } from './world/biomes';
import { getGlobalWorldCollision } from './world/worldCollision';
import { getCraterHeightDelta } from './cataclysm/cataclysmMath';

export const WORLD_RADIUS = 100;
export const TOTAL_FUSES = 5;
export const PLAYER_RADIUS = 0.46;
export const STAND_EYE_HEIGHT = 1.66;
export const CROUCH_EYE_HEIGHT = 1.04;

export const SPAWN_POINT = { x: 0, z: 36, yaw: 0 }; // Facing North (-Z) toward Chapel & Tower

export type CabinArchetype = 'ranger' | 'lumber' | 'hunter' | 'infirmary';

export interface CabinSpec {
  id: string;
  name: string;
  x: number;
  z: number;
  rotY: number; // local -X is the front porch & doorway direction!
  archetype: CabinArchetype;
}

// Single source of truth for cabin dimensions shared by meshes, physics & tests (generous 3rd-person interior!)
export const CABIN_DIM = {
  centerX: 0.9,     // shifted back from porch at local x=-4.4..-2.0
  halfW: 3.9,       // interior room width X = ~7.4m
  halfD: 3.4,       // interior room depth Z = ~6.4m
  wallThick: 0.36,
  wallHeight: 3.85,
  floorY: 0.52,
  doorHalfW: 1.15,  // wide 2.3m clear doorway for seamless 3rd-person entry!
  doorHeight: 2.55,
  porchDepth: 2.4,
} as const;

export const CABIN_SPECS: readonly CabinSpec[] = [
  { id: 'ranger', name: 'Cabaña del Guardabosques', x: 26, z: 2, rotY: 0, archetype: 'ranger' },
  { id: 'lumber', name: 'Cabaña de los Leñadores', x: -38, z: 26, rotY: Math.PI, archetype: 'lumber' },
  { id: 'hunter', name: 'Refugio del Lago Seco', x: 54, z: -28, rotY: 0.22, archetype: 'hunter' },
  { id: 'infirmary', name: 'Cabaña del Médico', x: -56, z: -18, rotY: Math.PI - 0.14, archetype: 'infirmary' },
] as const;

export function cabinLocalToWorld(c: CabinSpec, lx: number, lz: number): { x: number; z: number } {
  const cos = Math.cos(c.rotY);
  const sin = Math.sin(c.rotY);
  return {
    x: c.x + lx * cos + lz * sin,
    z: c.z - lx * sin + lz * cos,
  };
}

export function worldToCabinLocal(c: CabinSpec, wx: number, wz: number): { x: number; z: number } {
  const dx = wx - c.x;
  const dz = wz - c.z;
  const cos = Math.cos(c.rotY);
  const sin = Math.sin(c.rotY);
  return {
    x: dx * cos - dz * sin,
    z: dx * sin + dz * cos,
  };
}

export const LANDMARK_POSITIONS = {
  gate: { x: 0, z: 30, name: 'Puerta de Hierro' },
  crossroads: { x: 0, z: 8, name: 'Cruce del Valle' },
  chapel: { x: -2, z: -26, name: 'Capilla en Ruinas' },
  cabin: { x: 26, z: 2, name: 'Cabaña del Guardabosques' },
  cemetery: { x: -28, z: 4, name: 'Cementerio Antiguo' },
  generator: { x: 22, z: -28, name: 'Torre de Radio' },
  shrine: { x: -24, z: -26, name: 'Pozo del Eco' },
} as const;

// Deterministic PRNG (Mulberry32) so world layout is identical across runs and tests
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Smooth value hash noise for continuous terrain
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * (noise2(x * freq, z * freq) * 2 - 1);
    freq *= 2.02;
    amp *= 0.5;
  }
  return v;
}

// Distance to polyline segment (for curved gravel trails)
function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-6 ? clamp((apx * abx + apz * abz) / lenSq, 0, 1) : 0;
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return Math.hypot(px - cx, pz - cz);
}

const TRAIL_SEGMENTS: Array<[number, number, number, number]> = [
  // Main north-south avenue: spawn -> gate -> crossroads -> chapel
  [0, 42, 0, 28],
  [0, 28, 1.5, 16],
  [1.5, 16, 0, 8],
  [0, 8, -2, -8],
  [-2, -8, -2, -22],
  // East fork to Cabin
  [0, 8, 13, 6],
  [13, 6, 22, 3],
  // West fork to Cemetery
  [0, 8, -14, 7],
  [-14, 7, -23, 4],
  // North-East trail to Radio Tower / Generator
  [-2, -16, 10, -21],
  [10, -21, 18, -25],
  [22, -2, 22, -16],
  [22, -16, 20, -24],
  // North-West trail to Old Well
  [-2, -16, -13, -20],
  [-13, -20, -22, -24],
  [-25, 0, -24, -14],
  [-24, -14, -24, -23],
  // South-West trail to Lumberjack Cabin
  [0, 24, -14, 26],
  [-14, 26, -28, 26],
  [-28, 26, -34, 26],
  // Far North-East trail to Hunter Lodge
  [22, -28, 36, -28],
  [36, -28, 49, -28],
  // Far West trail to Infirmary Cabin
  [-28, 4, -38, -6],
  [-38, -6, -48, -16],
  [-24, -26, -40, -21],
  [-40, -21, -51, -18],
];

export function distanceToTrail(x: number, z: number): number {
  return worldDistanceToTrail(x, z);
}

/** 0 = off trail, 1 = center of packed gravel path */
export function pathMaskAt(x: number, z: number): number {
  return queryTrail(x, z).mask;
}

/** Subtle flatness factor near buildings so structures sit flush on level pads */
function landmarkPadFactor(x: number, z: number): number {
  const pads: Array<[number, number, number, number]> = [
    [LANDMARK_POSITIONS.gate.x, LANDMARK_POSITIONS.gate.z + 2, 6, 10],
    [LANDMARK_POSITIONS.chapel.x, LANDMARK_POSITIONS.chapel.z, 9, 15],
    [LANDMARK_POSITIONS.cemetery.x, LANDMARK_POSITIONS.cemetery.z, 9, 15],
    [LANDMARK_POSITIONS.generator.x, LANDMARK_POSITIONS.generator.z, 8, 13],
    [LANDMARK_POSITIONS.shrine.x, LANDMARK_POSITIONS.shrine.z, 5.5, 10],
    [LANDMARK_POSITIONS.crossroads.x, LANDMARK_POSITIONS.crossroads.z, 5, 9],
  ];
  for (const c of CABIN_SPECS) {
    pads.push([c.x, c.z, 8.2, 13.5]);
  }
  let f = 0;
  for (let i = 0; i < pads.length; i++) {
    const [px, pz, inner, outer] = pads[i];
    const d = Math.hypot(x - px, z - pz);
    const p = 1 - smoothstep(inner, outer, d);
    if (p > f) f = p;
  }
  return f;
}

/** Continuous world heightfield shared between mesh, physics, props, craters, and AI */
export function groundHeightAt(x: number, z: number): number {
  return getGroundHeight(x, z) + getCraterHeightDelta(x, z);
}

export function groundNormalAt(x: number, z: number): { nx: number; ny: number; nz: number } {
  const n = getGroundNormal(x, z);
  return { nx: n.x, ny: n.y, nz: n.z };
}

/** 0 = dry/damp, 1 = deep rain puddle on flat low ground */
export function puddleMaskAt(x: number, z: number): number {
  return getPuddleMask(x, z);
}

export function surfaceTypeAt(x: number, z: number): SurfaceType {
  // Check wooden porch & interior floor across ALL enterable cabins
  for (const c of CABIN_SPECS) {
    const loc = worldToCabinLocal(c, x, z);
    if (loc.x > -4.6 && loc.x < CABIN_DIM.centerX + CABIN_DIM.halfW && Math.abs(loc.z) < CABIN_DIM.halfD + 0.35) {
      return 'wood';
    }
  }
  // Check elevated open-world decks (bridges, boardwalk, fire lookout tower, crypt floor, sawmill)
  const deck = getGlobalWorldCollision().sampleDeckAt(x, z);
  if (deck && deck.y >= getGroundHeight(x, z) - 0.08) return deck.surface;
  // Chapel stone floor
  if (Math.abs(x - LANDMARK_POSITIONS.chapel.x) < 5.5 && Math.abs(z - LANDMARK_POSITIONS.chapel.z) < 8) return 'stone';
  // Mausoleum/generator concrete slab
  if (Math.abs(x - LANDMARK_POSITIONS.generator.x) < 4.2 && Math.abs(z - LANDMARK_POSITIONS.generator.z) < 4.2) return 'stone';
  const s = sampleTerrain(x, z);
  return classifyTerrainSurface(
    s.slope,
    s.waterDepth,
    s.puddleMask,
    s.trailMask,
    s.biomes.dominant,
    s.edgeLitter,
    s.height
  );
}

/** Exact walkable Y elevation including smooth front-step ramps onto cabins AND elevated bridges/lookout decks */
export function walkHeightAt(x: number, z: number, refY?: number): number {
  const baseH = groundHeightAt(x, z);
  const { centerX, halfW, halfD, floorY } = CABIN_DIM;
  const frontEdge = centerX - halfW - 2.52;
  const backEdge = centerX + halfW + 0.2;

  for (const c of CABIN_SPECS) {
    const loc = worldToCabinLocal(c, x, z);
    if (Math.abs(loc.z) < halfD + 0.22 && loc.x > frontEdge - 0.85 && loc.x < backEdge) {
      const cabinBaseY = groundHeightAt(c.x, c.z) + floorY + 0.04;
      if (loc.x >= frontEdge) return cabinBaseY;
      // Smooth ramp up front wooden porch steps
      const t = smoothstep(frontEdge - 0.85, frontEdge, loc.x);
      return baseH + (cabinBaseY - baseH) * t;
    }
  }
  const deck = getGlobalWorldCollision().sampleDeckAt(x, z, refY);
  if (deck && deck.y > baseH) return deck.y;
  return baseH;
}

export function getZoneName(x: number, z: number): string {
  const s = sampleTerrain(x, z);
  return getWorldZoneName(x, z, s.biomes.dominant);
}

/** Smooth circle-vs-circle and circle-vs-OBB sliding collision resolution */
export function resolveCollisions(
  x: number,
  z: number,
  radius: number,
  circles: CircleCollider[],
  obbs: ObbCollider[],
  worldLimit: number = WORLD_RADIUS - 12
): { x: number; z: number; collided: boolean } {
  let px = x;
  let pz = z;
  let collided = false;

  // 3 iterations eliminate corner snagging between adjacent walls/pillars
  for (let iter = 0; iter < 3; iter++) {
    // OBB walls & structures
    for (let i = 0; i < obbs.length; i++) {
      const b = obbs[i];
      const cos = Math.cos(b.rotY);
      const sin = Math.sin(b.rotY);
      const dx = px - b.x;
      const dz = pz - b.z;
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;

      const cx = clamp(lx, -b.halfW, b.halfW);
      const cz = clamp(lz, -b.halfD, b.halfD);

      let ox = lx - cx;
      let oz = lz - cz;
      const dSq = ox * ox + oz * oz;

      if (dSq < radius * radius) {
        collided = true;
        if (dSq > 1e-8) {
          const d = Math.sqrt(dSq);
          const push = radius - d;
          ox = (ox / d) * push;
          oz = (oz / d) * push;
        } else {
          // Center inside box: eject out the shallowest axis
          const penX = b.halfW - Math.abs(lx);
          const penZ = b.halfD - Math.abs(lz);
          if (penX < penZ) {
            ox = (lx >= 0 ? 1 : -1) * (penX + radius);
            oz = 0;
          } else {
            ox = 0;
            oz = (lz >= 0 ? 1 : -1) * (penZ + radius);
          }
        }
        px += ox * cos + oz * sin;
        pz += -ox * sin + oz * cos;
      }
    }

    // Circles (trees, pillars, boulders, well, barrels)
    for (let i = 0; i < circles.length; i++) {
      const c = circles[i];
      const dx = px - c.x;
      const dz = pz - c.z;
      const minDist = radius + c.r;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDist * minDist) {
        collided = true;
        const d = Math.sqrt(dSq) || 0.0001;
        const push = minDist - d;
        px += (dx / d) * push;
        pz += (dz / d) * push;
      }
    }

    // Natural valley cliff boundary
    const dist = Math.hypot(px, pz);
    if (dist > worldLimit) {
      collided = true;
      const s = worldLimit / dist;
      px *= s;
      pz *= s;
    }
  }

  return { x: px, z: pz, collided };
}

/**
 * Pure 3rd-person spring-arm collision raycast against OBB walls, circle obstacles & terrain.
 * Pulls camera forward smoothly before clipping into trunks, pillars, fences, or cabin walls.
 */
export function resolveCameraSpringArm(
  originX: number,
  originY: number,
  originZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  circles: CircleCollider[],
  obbs: ObbCollider[],
  padding = 0.32
): { x: number; y: number; z: number; hitFraction: number } {
  const dx = targetX - originX;
  const dy = targetY - originY;
  const dz = targetZ - originZ;
  const distXZ = Math.hypot(dx, dz);
  let bestT = 1.0;

  if (distXZ > 1e-4) {
    // Ray vs solid OBBs (ignore see-through iron fence bars if camera passes slightly close)
    for (let i = 0; i < obbs.length; i++) {
      const o = obbs[i];
      if (o.kind === 'fence') continue;
      const cos = Math.cos(o.rotY);
      const sin = Math.sin(o.rotY);
      const ox = originX - o.x;
      const oz = originZ - o.z;
      const lax = ox * cos - oz * sin;
      const laz = ox * sin + oz * cos;
      const ldx = dx * cos - dz * sin;
      const ldz = dx * sin + dz * cos;
      const hw = o.halfW + padding;
      const hd = o.halfD + padding;

      let tMin = 0;
      let tMax = 1;
      if (Math.abs(ldx) < 1e-6) {
        if (lax < -hw || lax > hw) continue;
      } else {
        let t1 = (-hw - lax) / ldx;
        let t2 = (hw - lax) / ldx;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }
      if (Math.abs(ldz) < 1e-6) {
        if (laz < -hd || laz > hd) continue;
      } else {
        let t1 = (-hd - laz) / ldz;
        let t2 = (hd - laz) / ldz;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }
      if (tMin > 0.02 && tMin < bestT) bestT = tMin;
    }

    // Ray vs circle trunks / pillars / boulders
    const a = dx * dx + dz * dz;
    for (let i = 0; i < circles.length; i++) {
      const c = circles[i];
      const rad = c.r + padding;
      const fx = originX - c.x;
      const fz = originZ - c.z;
      const b = 2 * (fx * dx + fz * dz);
      const cc = fx * fx + fz * fz - rad * rad;
      const disc = b * b - 4 * a * cc;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t > 0.02 && t < bestT) bestT = t;
    }
  }

  bestT = Math.max(0.18, bestT);
  const cx = originX + dx * bestT;
  const cz = originZ + dz * bestT;
  const terrainFloor = walkHeightAt(cx, cz) + 0.42;
  const cy = Math.max(terrainFloor, originY + dy * bestT);
  return { x: cx, y: cy, z: cz, hitFraction: bestT };
}

/** 2D ray vs OBB intersection test for monster line-of-sight checks */
export function hasLineOfSight(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  obbs: ObbCollider[]
): boolean {
  const dirX = bx - ax;
  const dirZ = bz - az;
  const segLen = Math.hypot(dirX, dirZ);
  if (segLen < 0.01) return true;

  for (let i = 0; i < obbs.length; i++) {
    const o = obbs[i];
    if (o.kind === 'fence') continue; // monsters can see through iron railings
    const cos = Math.cos(o.rotY);
    const sin = Math.sin(o.rotY);
    const ox = ax - o.x;
    const oz = az - o.z;
    const lax = ox * cos - oz * sin;
    const laz = ox * sin + oz * cos;
    const ldx = dirX * cos - dirZ * sin;
    const ldz = dirX * sin + dirZ * cos;

    let tMin = 0;
    let tMax = 1;

    if (Math.abs(ldx) < 1e-6) {
      if (lax < -o.halfW || lax > o.halfW) continue;
    } else {
      let t1 = (-o.halfW - lax) / ldx;
      let t2 = (o.halfW - lax) / ldx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }

    if (Math.abs(ldz) < 1e-6) {
      if (laz < -o.halfD || laz > o.halfD) continue;
    } else {
      let t1 = (-o.halfD - laz) / ldz;
      let t2 = (o.halfD - laz) / ldz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }

    if (tMin >= 0 && tMax <= 1) return false;
  }

  return true;
}

export function normalizeAngleDeg(deg: number): number {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a < -180) a += 360;
  return a;
}

/**
 * Bearing in degrees where 0 = North (-Z), 90 = East (+X), 180 = South (+Z), -90 = West (-X).
 */
export function bearingDeg(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  return (Math.atan2(dx, -dz) * 180) / Math.PI;
}

export function buildCompassTargets(
  playerX: number,
  playerZ: number,
  playerYawRad: number,
  interactables: InteractableDef[],
  fusesCollected: number
): CompassTarget[] {
  // In Three.js right-handed coords, yaw=0 faces -Z; turning left (+yaw) faces -X (West).
  // Compass heading (clockwise from North): headingDeg = -yaw * 180/PI
  const headingDeg = (-playerYawRad * 180) / Math.PI;
  const targets: CompassTarget[] = [];

  if (fusesCollected < TOTAL_FUSES) {
    for (const item of interactables) {
      if (item.kind === 'fuse' && !item.collected) {
        const b = bearingDeg(playerX, playerZ, item.x, item.z);
        targets.push({
          id: item.id,
          kind: 'fuse',
          bearingDeg: normalizeAngleDeg(b - headingDeg),
          distance: Math.hypot(item.x - playerX, item.z - playerZ),
        });
      }
    }
  } else {
    const gen = interactables.find((i) => i.kind === 'generator');
    if (gen) {
      const b = bearingDeg(playerX, playerZ, gen.x, gen.z);
      targets.push({
        id: gen.id,
        kind: 'generator',
        bearingDeg: normalizeAngleDeg(b - headingDeg),
        distance: Math.hypot(gen.x - playerX, gen.z - playerZ),
      });
    }
  }
  return targets;
}

/** Compute dynamic enemy detection distance based on stealth, flashlight, and archetype */
export function computeDetectionRange(
  archetype: EnemyArchetype,
  flashlightOn: boolean,
  crouching: boolean,
  sprinting: boolean
): number {
  let base = archetype === 'stalker' ? 19 : archetype === 'hound' ? 16 : 14;
  if (flashlightOn) base += 5.5;
  if (crouching) base *= 0.6;
  if (sprinting) base += 6.5;
  return base;
}

/** Build static landmark colliders shared between engine & physics tests */
export function buildLandmarkColliders(): { circles: CircleCollider[]; obbs: ObbCollider[] } {
  const circles: CircleCollider[] = [];
  const obbs: ObbCollider[] = [];

  // Puerta de Hierro (wide 6.4m clear archway)
  const gx = LANDMARK_POSITIONS.gate.x;
  const gz = LANDMARK_POSITIONS.gate.z;
  obbs.push({ x: gx - 3.9, z: gz, halfW: 0.72, halfD: 0.72, rotY: 0, kind: 'wall' });
  obbs.push({ x: gx + 3.9, z: gz, halfW: 0.72, halfD: 0.72, rotY: 0, kind: 'wall' });
  obbs.push({ x: gx - 9.0, z: gz, halfW: 4.5, halfD: 0.25, rotY: 0, kind: 'fence' });
  obbs.push({ x: gx + 9.0, z: gz, halfW: 4.5, halfD: 0.25, rotY: 0, kind: 'fence' });

  // 4 Enterable Hollow Cabins (rotated wall OBBs with wide 2.3m open front doorways + interior props!)
  const { centerX, halfW, halfD, wallThick, doorHalfW } = CABIN_DIM;
  const frontWallX = centerX - halfW;
  const backWallX = centerX + halfW;
  const ht = wallThick * 0.5;
  const sideFlankLen = halfD - doorHalfW; // left & right front wall flanking doorway

  const pushCabinObb = (
    c: CabinSpec,
    lx: number,
    lz: number,
    hw: number,
    hd: number,
    kind: ObbCollider['kind'] = 'cabin'
  ) => {
    const wp = cabinLocalToWorld(c, lx, lz);
    obbs.push({ x: wp.x, z: wp.z, halfW: hw, halfD: hd, rotY: c.rotY, kind });
  };

  for (const c of CABIN_SPECS) {
    // Back east solid wall
    pushCabinObb(c, backWallX, 0, ht, halfD);
    // North & south solid walls
    pushCabinObb(c, centerX, -halfD, halfW, ht);
    pushCabinObb(c, centerX, halfD, halfW, ht);
    // Front west wall left & right flanks leaving generous 2.3m doorway centered at lz=0!
    pushCabinObb(c, frontWallX, -(doorHalfW + sideFlankLen * 0.5), ht, sideFlankLen * 0.5);
    pushCabinObb(c, frontWallX, +(doorHalfW + sideFlankLen * 0.5), ht, sideFlankLen * 0.5);

    // Porch posts & rainwater barrel
    const pFL = cabinLocalToWorld(c, frontWallX - 2.1, -3.1);
    const pFR = cabinLocalToWorld(c, frontWallX - 2.1, 3.1);
    const barrel = cabinLocalToWorld(c, frontWallX - 1.5, 2.55);
    circles.push({ x: pFL.x, z: pFL.z, r: 0.24, kind: 'pillar' });
    circles.push({ x: pFR.x, z: pFR.z, r: 0.24, kind: 'pillar' });
    circles.push({ x: barrel.x, z: barrel.z, r: 0.42, kind: 'barrel' });

    // Solid interior fireplace/hearth collider against back-north corner (leaves spacious walkable room!)
    pushCabinObb(c, backWallX - 0.72, -1.9, 0.58, 0.92, 'wall');
    // Interior workbench/table collider (center-east)
    pushCabinObb(c, centerX + 0.5, 0.65, 0.62, 1.05, 'wall');
    // Interior bed / infirmary cot collider (back-south-west corner)
    pushCabinObb(c, centerX - 1.15, 2.35, 1.02, 0.58, 'wall');
  }

  // Capilla en Ruinas (open entrance facing south +Z toward player!)
  const cx = LANDMARK_POSITIONS.chapel.x;
  const cz = LANDMARK_POSITIONS.chapel.z;
  // Left & right nave walls
  obbs.push({ x: cx - 5.1, z: cz, halfW: 0.48, halfD: 7.2, rotY: 0, kind: 'wall' });
  obbs.push({ x: cx + 5.1, z: cz, halfW: 0.48, halfD: 7.2, rotY: 0, kind: 'wall' });
  // Back north wall behind altar
  obbs.push({ x: cx, z: cz - 6.8, halfW: 5.1, halfD: 0.55, rotY: 0, kind: 'wall' });
  // Front wall flanks with wide 4.4m doorway
  obbs.push({ x: cx - 3.7, z: cz + 6.8, halfW: 1.5, halfD: 0.5, rotY: 0, kind: 'wall' });
  obbs.push({ x: cx + 3.7, z: cz + 6.8, halfW: 1.5, halfD: 0.5, rotY: 0, kind: 'wall' });
  // Altar
  obbs.push({ x: cx, z: cz - 3.9, halfW: 1.45, halfD: 0.72, rotY: 0, kind: 'altar' });

  // Cementerio Antiguo (mausoleum + stone wall with wide east entrance)
  const mx = LANDMARK_POSITIONS.cemetery.x;
  const mz = LANDMARK_POSITIONS.cemetery.z;
  // Mausoleum at west end
  obbs.push({ x: mx - 4.2, z: mz, halfW: 2.6, halfD: 3.1, rotY: 0, kind: 'wall' });
  // Low stone fence segments leaving generous entrance facing east
  obbs.push({ x: mx, z: mz - 8.2, halfW: 7.5, halfD: 0.35, rotY: 0, kind: 'fence' });
  obbs.push({ x: mx, z: mz + 8.2, halfW: 7.5, halfD: 0.35, rotY: 0, kind: 'fence' });
  obbs.push({ x: mx + 7.2, z: mz - 5.2, halfW: 0.35, halfD: 3.0, rotY: 0, kind: 'fence' });
  obbs.push({ x: mx + 7.2, z: mz + 5.2, halfW: 0.35, halfD: 3.0, rotY: 0, kind: 'fence' });

  // Radio Tower & Generator Shack
  const rx = LANDMARK_POSITIONS.generator.x;
  const rz = LANDMARK_POSITIONS.generator.z;
  // Tower base footprint
  obbs.push({ x: rx + 2.8, z: rz - 2.6, halfW: 1.4, halfD: 1.4, rotY: 0, kind: 'wall' });
  // Generator machine
  obbs.push({ x: rx - 1.5, z: rz + 1.0, halfW: 1.5, halfD: 0.9, rotY: 0, kind: 'generator' });
  circles.push({ x: rx + 1.4, z: rz + 2.2, r: 0.46, kind: 'barrel' });
  circles.push({ x: rx + 2.3, z: rz + 1.6, r: 0.46, kind: 'barrel' });

  // Pozo del Eco (Stone well)
  circles.push({ x: LANDMARK_POSITIONS.shrine.x, z: LANDMARK_POSITIONS.shrine.z, r: 1.45, kind: 'well' });

  return { circles, obbs };
}

export function createInitialInteractables(): InteractableDef[] {
  const TABLETOP_Y = 1.4225; // Matches CABIN_DIM.floorY (0.52) + table offset (0.04) + th (0.82) + slab half (0.0425)
  return [
    {
      id: 'fuse-crossroads',
      kind: 'fuse',
      label: 'Relé de Cruce',
      x: 3.4,
      z: 10.6,
      yOffset: 0,
      collected: false,
    },
    {
      id: 'fuse-chapel',
      kind: 'fuse',
      label: 'Relé del Altar',
      x: LANDMARK_POSITIONS.chapel.x,
      z: LANDMARK_POSITIONS.chapel.z - 2.4,
      yOffset: 0,
      collected: false,
    },
    {
      id: 'fuse-cabin',
      kind: 'fuse',
      label: 'Relé de la Cabaña',
      ...cabinLocalToWorld(CABIN_SPECS[0], CABIN_DIM.centerX + 0.14, 0.88),
      yOffset: TABLETOP_Y,
      collected: false,
    },
    {
      id: 'fuse-cemetery',
      kind: 'fuse',
      label: 'Relé del Mausoleo',
      x: LANDMARK_POSITIONS.cemetery.x - 0.6,
      z: LANDMARK_POSITIONS.cemetery.z + 0.2,
      yOffset: 0,
      collected: false,
    },
    {
      id: 'fuse-well',
      kind: 'fuse',
      label: 'Relé del Pozo',
      x: LANDMARK_POSITIONS.shrine.x + 2.2,
      z: LANDMARK_POSITIONS.shrine.z + 0.5,
      yOffset: 0,
      collected: false,
    },
    // Spare 6V field batteries
    {
      id: 'bat-1',
      kind: 'battery',
      label: 'Batería de campo 6V',
      x: -3.2,
      z: 20.5,
      yOffset: 0,
      collected: false,
    },
    {
      id: 'bat-2',
      kind: 'battery',
      label: 'Batería de campo 6V',
      x: 15.5,
      z: 3.2,
      yOffset: 0,
      collected: false,
    },
    {
      id: 'bat-3',
      kind: 'battery',
      label: 'Batería de campo 6V',
      x: -18.5,
      z: -16.2,
      yOffset: 0,
      collected: false,
    },
    {
      id: 'bat-lumber',
      kind: 'battery',
      label: 'Batería de los Leñadores',
      ...cabinLocalToWorld(CABIN_SPECS[1], CABIN_DIM.centerX + 0.14, 0.88),
      yOffset: TABLETOP_Y,
      collected: false,
    },
    {
      id: 'bat-infirmary',
      kind: 'battery',
      label: 'Batería de la Enfermería',
      ...cabinLocalToWorld(CABIN_SPECS[3], CABIN_DIM.centerX + 0.14, 0.88),
      yOffset: TABLETOP_Y,
      collected: false,
    },
    // Main generator objective
    {
      id: 'main-generator',
      kind: 'generator',
      label: 'Generador de la Torre',
      x: LANDMARK_POSITIONS.generator.x - 1.5,
      z: LANDMARK_POSITIONS.generator.z + 2.5,
      yOffset: 1.1,
      collected: false,
    },
  ];
}

export interface WorldProps {
  trees: PropPlacement[];
  boulders: PropPlacement[];
  ferns: PropPlacement[];
  cliffs: PropPlacement[];
  headstones: PropPlacement[];
  lanterns: Array<{ x: number; z: number }>;
  treeColliders: CircleCollider[];
  boulderColliders: CircleCollider[];
}

export function generateWorldProps(): WorldProps {
  const rng = createRng(40917);
  const trees: PropPlacement[] = [];
  const boulders: PropPlacement[] = [];
  const ferns: PropPlacement[] = [];
  const cliffs: PropPlacement[] = [];
  const headstones: PropPlacement[] = [];
  const treeColliders: CircleCollider[] = [];
  const boulderColliders: CircleCollider[] = [];

  const clearZones: Array<[number, number, number]> = [
    [SPAWN_POINT.x, SPAWN_POINT.z, 6.5],
    [LANDMARK_POSITIONS.gate.x, LANDMARK_POSITIONS.gate.z, 9.5],
    [LANDMARK_POSITIONS.crossroads.x, LANDMARK_POSITIONS.crossroads.z, 5.5],
    [LANDMARK_POSITIONS.chapel.x, LANDMARK_POSITIONS.chapel.z, 11.5],
    [LANDMARK_POSITIONS.cemetery.x, LANDMARK_POSITIONS.cemetery.z, 11.0],
    [LANDMARK_POSITIONS.generator.x, LANDMARK_POSITIONS.generator.z, 9.5],
    [LANDMARK_POSITIONS.shrine.x, LANDMARK_POSITIONS.shrine.z, 6.5],
  ];
  for (const c of CABIN_SPECS) {
    clearZones.push([c.x, c.z, 10.5]);
  }

  const isClear = (x: number, z: number, extra: number): boolean => {
    for (const [cx, cz, cr] of clearZones) {
      if (Math.hypot(x - cx, z - cz) < cr + extra) return false;
    }
    if (distanceToTrail(x, z) < 3.4 + extra) return false;
    return true;
  };

  // Pine trees (195 inside expanded valley + 88 dense outer perimeter ring)
  let attempts = 0;
  while (trees.length < 195 && attempts < 2200) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const rad = 6 + Math.pow(rng(), 0.72) * (WORLD_RADIUS - 14);
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    if (!isClear(x, z, 0.8)) continue;
    let tooClose = false;
    for (let i = 0; i < trees.length; i++) {
      if (Math.hypot(x - trees[i].x, z - trees[i].z) < 4.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    const scale = 0.78 + rng() * 0.56;
    trees.push({ x, z, scale, rotY: rng() * Math.PI * 2, tint: 0.84 + rng() * 0.32 });
    treeColliders.push({ x, z, r: 0.42 * scale, kind: 'tree' });
  }

  // Dense outer border trees framing horizon fog
  for (let i = 0; i < 88; i++) {
    const angle = (i / 88) * Math.PI * 2 + (rng() - 0.5) * 0.07;
    const rad = WORLD_RADIUS - 9 + rng() * 14;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    const scale = 1.0 + rng() * 0.65;
    trees.push({ x, z, scale, rotY: rng() * Math.PI * 2, tint: 0.72 + rng() * 0.25 });
  }

  // Boulders
  attempts = 0;
  while (boulders.length < 68 && attempts < 800) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const rad = 8 + rng() * (WORLD_RADIUS - 18);
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    if (!isClear(x, z, 0.4)) continue;
    const scale = 0.7 + rng() * 1.1;
    boulders.push({ x, z, scale, rotY: rng() * Math.PI * 2, tint: 0.85 + rng() * 0.3 });
    if (scale > 0.9) boulderColliders.push({ x, z, r: 0.8 * scale, kind: 'rock' });
  }

  // Undergrowth ferns & grass clusters
  attempts = 0;
  while (ferns.length < 300 && attempts < 1400) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const rad = 4 + rng() * (WORLD_RADIUS - 12);
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    if (distanceToTrail(x, z) < 2.1) continue;
    if (Math.hypot(x - LANDMARK_POSITIONS.chapel.x, z - LANDMARK_POSITIONS.chapel.z) < 6.5) continue;
    let inCabin = false;
    for (const c of CABIN_SPECS) {
      if (Math.hypot(x - c.x, z - c.z) < 6.8) { inCabin = true; break; }
    }
    if (inCabin) continue;
    ferns.push({ x, z, scale: 0.75 + rng() * 0.6, rotY: rng() * Math.PI * 2, tint: 0.8 + rng() * 0.35 });
  }

  // Perimeter rocky cliff monoliths
  for (let i = 0; i < 36; i++) {
    const angle = (i / 36) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const rad = WORLD_RADIUS - 2 + rng() * 12;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    cliffs.push({ x, z, scale: 0.85 + rng() * 0.55, rotY: angle + Math.PI * 0.5, tint: 0.8 + rng() * 0.25 });
  }

  // Cemetery headstones arranged in eerie crooked rows
  const mx = LANDMARK_POSITIONS.cemetery.x;
  const mz = LANDMARK_POSITIONS.cemetery.z;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const hx = mx + 0.6 + row * 2.2 + (rng() - 0.5) * 0.35;
      const hz = mz - 5.4 + col * 2.7 + (rng() - 0.5) * 0.35;
      if (Math.abs(hx - (mx - 0.6)) < 1.2 && Math.abs(hz - (mz + 0.2)) < 1.2) continue; // clear around fuse
      headstones.push({
        x: hx,
        z: hz,
        scale: 0.85 + rng() * 0.35,
        rotY: Math.PI * 0.5 + (rng() - 0.5) * 0.28,
        tint: 0.85 + rng() * 0.25,
      });
    }
  }

  // Warm oil lanterns guiding the player toward every landmark & cabin porch
  const lanterns = [
    { x: LANDMARK_POSITIONS.gate.x - 3.9, z: LANDMARK_POSITIONS.gate.z + 1.0 },
    { x: LANDMARK_POSITIONS.gate.x + 3.9, z: LANDMARK_POSITIONS.gate.z + 1.0 },
    { x: LANDMARK_POSITIONS.crossroads.x - 2.6, z: LANDMARK_POSITIONS.crossroads.z + 1.4 },
    { x: LANDMARK_POSITIONS.chapel.x - 2.8, z: LANDMARK_POSITIONS.chapel.z + 8.0 },
    { x: LANDMARK_POSITIONS.cemetery.x + 7.2, z: LANDMARK_POSITIONS.cemetery.z - 2.5 },
    { x: LANDMARK_POSITIONS.shrine.x - 1.6, z: LANDMARK_POSITIONS.shrine.z + 1.4 },
    { x: LANDMARK_POSITIONS.generator.x - 3.4, z: LANDMARK_POSITIONS.generator.z + 2.6 },
    ...CABIN_SPECS.map((c) => cabinLocalToWorld(c, CABIN_DIM.centerX - CABIN_DIM.halfW - 1.9, -2.0)),
  ];

  return {
    trees,
    boulders,
    ferns,
    cliffs,
    headstones,
    lanterns,
    treeColliders,
    boulderColliders,
  };
}
