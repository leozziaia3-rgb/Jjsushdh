/**
 * Continuous geomorphological terrain field f(x, z) for "Umbra: Terror en el bosque".
 * Combines domain-warped fBM, ridged multifractal crests, soft terraces, analytic
 * gradient/curvature erosion proxy, river/swamp carving, quintic SDF POI terrace
 * flattening, and a 3.6 km continuous outer mountain ring.
 */

import {
  clamp,
  fbm2D,
  getSeedOffsets,
  getWorldSeed,
  lerp,
  ridgedFbm2D,
  smoothstep5,
  valueNoise2D,
  warpedFbm2D,
} from './seed';
import { WORLD_POI_COORDS, getTrailTierCode, queryRiver, querySwampAndLake, queryTrail } from './splinesAndWater';
import { evaluateBiomes, type BiomeWeights } from './biomes';

export const PLAYABLE_RADIUS = 680;
export const HORIZON_OUTER_RADIUS = 1950; // ~3.9 km diameter horizon ring

export interface PoiPad {
  id: string;
  x: number;
  z: number;
  innerR: number;
  outerR: number;
  targetY: number; // absolute terrace height
}

/** Single source of truth for flattened POI pads (quintic SDF blend into valley). */
export const POI_TERRACE_PADS: readonly PoiPad[] = [
  // Original anchor basin kept flat around y ≈ 0..0.9 m so cabins.ts & cemetery.ts align identically
  { id: 'spawn', x: WORLD_POI_COORDS.spawn.x, z: WORLD_POI_COORDS.spawn.z, innerR: 6, outerR: 12, targetY: 0.1 },
  { id: 'gate', x: WORLD_POI_COORDS.gate.x, z: WORLD_POI_COORDS.gate.z + 2, innerR: 6, outerR: 12, targetY: 0.1 },
  { id: 'crossroads', x: WORLD_POI_COORDS.crossroads.x, z: WORLD_POI_COORDS.crossroads.z, innerR: 6, outerR: 13, targetY: 0.0 },
  { id: 'chapel', x: WORLD_POI_COORDS.chapel.x, z: WORLD_POI_COORDS.chapel.z, innerR: 10.5, outerR: 18, targetY: 0.85 },
  { id: 'cemetery', x: WORLD_POI_COORDS.cemetery.x, z: WORLD_POI_COORDS.cemetery.z, innerR: 10.5, outerR: 18, targetY: 0.15 },
  { id: 'generator', x: WORLD_POI_COORDS.generator.x, z: WORLD_POI_COORDS.generator.z, innerR: 9, outerR: 16, targetY: 0.45 },
  { id: 'shrine', x: WORLD_POI_COORDS.shrine.x, z: WORLD_POI_COORDS.shrine.z, innerR: 6.5, outerR: 13, targetY: 0.2 },
  { id: 'cabin_ranger', x: WORLD_POI_COORDS.cabin_ranger.x, z: WORLD_POI_COORDS.cabin_ranger.z, innerR: 9.2, outerR: 16, targetY: 0.1 },
  { id: 'cabin_lumber', x: WORLD_POI_COORDS.cabin_lumber.x, z: WORLD_POI_COORDS.cabin_lumber.z, innerR: 9.2, outerR: 16, targetY: 0.1 },
  { id: 'cabin_hunter', x: WORLD_POI_COORDS.cabin_hunter.x, z: WORLD_POI_COORDS.cabin_hunter.z, innerR: 9.2, outerR: 16, targetY: 0.35 },
  { id: 'cabin_infirmary', x: WORLD_POI_COORDS.cabin_infirmary.x, z: WORLD_POI_COORDS.cabin_infirmary.z, innerR: 9.2, outerR: 16, targetY: 0.2 },

  // New expanded open-world POI terraces (smoothly sculpted into surrounding geomorphology)
  { id: 'sawmill', x: WORLD_POI_COORDS.sawmill.x, z: WORLD_POI_COORDS.sawmill.z, innerR: 19, outerR: 36, targetY: 3.4 },
  { id: 'fire_lookout', x: WORLD_POI_COORDS.fire_lookout.x, z: WORLD_POI_COORDS.fire_lookout.z, innerR: 16, outerR: 34, targetY: 22.0 },
  { id: 'campsite', x: WORLD_POI_COORDS.campsite.x, z: WORLD_POI_COORDS.campsite.z, innerR: 9.5, outerR: 21, targetY: 2.2 },
  { id: 'crypt_ruins', x: WORLD_POI_COORDS.crypt_ruins.x, z: WORLD_POI_COORDS.crypt_ruins.z, innerR: 17, outerR: 34, targetY: 11.4 },
  { id: 'monoliths', x: WORLD_POI_COORDS.monoliths.x, z: WORLD_POI_COORDS.monoliths.z, innerR: 16, outerR: 34, targetY: 10.6 },
  { id: 'overlook', x: WORLD_POI_COORDS.overlook.x, z: WORLD_POI_COORDS.overlook.z, innerR: 16, outerR: 42, targetY: 34.0 },
  { id: 'north_well', x: WORLD_POI_COORDS.north_well.x, z: WORLD_POI_COORDS.north_well.z, innerR: 8.5, outerR: 19, targetY: 5.8 },

  // New explorable settlements, camps & citadel
  { id: 'citadel', x: WORLD_POI_COORDS.citadel.x, z: WORLD_POI_COORDS.citadel.z, innerR: 26, outerR: 49, targetY: 19.5 },
  { id: 'river_hamlet', x: WORLD_POI_COORDS.river_hamlet.x, z: WORLD_POI_COORDS.river_hamlet.z, innerR: 22, outerR: 40, targetY: 5.2 },
  { id: 'survey_camp', x: WORLD_POI_COORDS.survey_camp.x, z: WORLD_POI_COORDS.survey_camp.z, innerR: 17, outerR: 34, targetY: 11.5 },
  { id: 'palisade_fort', x: WORLD_POI_COORDS.palisade_fort.x, z: WORLD_POI_COORDS.palisade_fort.z, innerR: 22, outerR: 40, targetY: 12.2 },
  { id: 'marsh_hamlet', x: WORLD_POI_COORDS.marsh_hamlet.x, z: WORLD_POI_COORDS.marsh_hamlet.z, innerR: 20, outerR: 38, targetY: 2.2 },
];

export interface TerrainSample {
  height: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  slope: number;         // 0 = flat, 1 = vertical
  curvature: number;     // >0 convex ridge, <0 concave gully/hollow
  moisture: number;      // 0..1 combined drainage/proximity/shade humidity
  flowAccum: number;     // 0..1 analytic erosion gully proxy
  waterDepth: number;    // >0 means submerged
  waterY: number;        // local water surface Y (if relevant)
  trailMask: number;     // 0..1
  trailTierCode: number; // 0 = secondary, 0.5 = mysterious, 1 = main
  mysteriousMask: number; // 0..1 subtle slate/moss trace
  edgeLitter: number;    // 0..1
  puddleMask: number;    // 0..1
  biomes: BiomeWeights;
}

/** Smooth terrace shaping function for subtle geological rock strata benches. */
function applySoftTerrace(h: number, step: number, sharpness: number): number {
  const scaled = h / step;
  const f = scaled - Math.floor(scaled);
  const s = smoothstep5(0.5 - sharpness, 0.5 + sharpness, f);
  return (Math.floor(scaled) + lerp(f, s, 0.42)) * step;
}

/** Evaluates un-hydrology base elevation (geomorphology + anchor shoulders + horizon mountains). */
function evalBaseGeomorphology(x: number, z: number): number {
  const seed = getWorldSeed();
  const off = getSeedOffsets();
  const dist = Math.hypot(x, z);

  // Subtle seed perturbation vanishes smoothly inside central anchor basin so cabins/cemetery stay stable
  const anchorSafe = smoothstep5(64, 150, dist);
  const sx = x + off.x * anchorSafe;
  const sz = z + off.z * anchorSafe;

  // Macro valley relief: broad undulating foothills rising radially toward the mountain ring
  const macroWarp = warpedFbm2D(sx * 0.0024, sz * 0.0024, 0.9, 4, seed + 19);
  const ridge = ridgedFbm2D(sx * 0.0032 + 4.2, sz * 0.0032 - 1.9, 4, seed + 211);
  const midDetail = fbm2D(sx * 0.011, sz * 0.011, 4, seed + 503);
  const microDetail = fbm2D(sx * 0.036 + 7.1, sz * 0.036 - 5.3, 3, seed + 907);

  // Valley floor gently keeps the central anchor zone low (~0 m) and rises into foothills
  const basinRise = smoothstep5(76, 520, dist);
  const rawHills =
    basinRise * (16.0 + macroWarp * 11.5 + ridge * 19.0) +
    midDetail * lerp(1.25, 3.8, basinRise) +
    microDetail * lerp(0.24, 0.95, basinRise);

  // Apply gentle rock-strata terracing on elevated hillsides
  const terraceBlend = smoothstep5(11.0, 28.0, rawHills);
  let h = lerp(rawHills, applySoftTerrace(rawHills, 6.0, 0.3), terraceBlend * 0.45);

  // Forested flanking shoulders around central basin:
  // (110, 0) East bluff and (0, -110) North ridge shoulder rise naturally > +6 m above valley center,
  // giving dramatic sightlines around the central clearing & fulfilling physics.test.ts invariants.
  const eastBluff = Math.exp(-(Math.pow((x - 114) / 36, 2) + Math.pow((z - 0) / 34, 2))) * 6.8;
  const northShoulder = Math.exp(-(Math.pow((x - 0) / 48, 2) + Math.pow((z + 114) / 38, 2))) * 7.2;
  h += eastBluff + northShoulder;

  // Dramatic high ridges toward NE overlook & fire lookout
  const overlookMass = Math.exp(-(Math.pow((x - 318) / 145, 2) + Math.pow((z + 248) / 145, 2))) * 24.0;
  const lookoutKnoll = Math.exp(-(Math.pow((x - 224) / 90, 2) + Math.pow((z + 148) / 90, 2))) * 11.5;
  h += overlookMass + lookoutKnoll;

  // Outer perimeter natural cliff wall (no abrupt invisible walls!)
  const rimT = smoothstep5(PLAYABLE_RADIUS - 70, PLAYABLE_RADIUS + 140, dist);
  // Keep SW outer lake shoreline open & flooded instead of raising a dry cliff across the water
  const lakeDir = Math.max(0, 1 - Math.hypot(x + 410, z - 255) / 210);
  const rimMask = rimT * (1 - lakeDir * 0.72);
  const cliffRidge = 0.72 + 0.55 * ridgedFbm2D(sx * 0.0048, sz * 0.0048, 3, seed + 1409);
  h += rimMask * rimMask * 56.0 * cliffRidge;

  // Massive outer mountain horizon ring (0.7 km -> 1.95 km radius / ~3.9 km diameter)
  const farT = smoothstep5(PLAYABLE_RADIUS + 60, HORIZON_OUTER_RADIUS - 120, dist);
  if (farT > 0.001) {
    const alpineRidge = ridgedFbm2D(sx * 0.0016 + 12.7, sz * 0.0016 - 8.4, 5, seed + 3011);
    const secondaryRange = warpedFbm2D(sx * 0.0028, sz * 0.0028, 0.75, 3, seed + 4159);
    const peaks = (75.0 + alpineRidge * 175.0 + secondaryRange * 42.0) * farT * (0.55 + 0.45 * farT);
    h += peaks;
  }

  return h;
}

/** Pure continuous ground height query f(x, z) shared identically by terrain mesh, physics, props, and AI. */
export function getGroundHeight(x: number, z: number): number {
  let h = evalBaseGeomorphology(x, z);

  // Subtle analytic ridge gully carving on medium/steep slopes (erosion proxy)
  const dist = Math.hypot(x, z);
  const anchorFlat = smoothstep5(56, 128, dist);
  if (anchorFlat > 0.01) {
    const gully = Math.abs(fbm2D(x * 0.022 + 3.1, z * 0.022 - 4.7, 3, getWorldSeed() + 7001));
    h -= (1 - smoothstep5(0.0, 0.28, gully)) * 1.65 * anchorFlat;
  }

  // Blend in flat central basin gently so original cabins/cemetery match original ~0 m elevation
  const centralBasinMask = 1 - smoothstep5(48, 86, dist);
  if (centralBasinMask > 0.001) {
    const subtleFloor = fbm2D(x * 0.032, z * 0.032, 3, getWorldSeed() + 17) * 0.65;
    h = lerp(h, subtleFloor, centralBasinMask * 0.92);
  }

  // River / ravine carving directly into terrain field
  const river = queryRiver(x, z);
  if (river.dist < river.bankWidth * 1.35) {
    const bankT = 1 - smoothstep5(river.halfWidth * 0.85, river.bankWidth * 1.35, river.dist);
    const bedProfile = 1 - smoothstep5(0, river.halfWidth * 1.08, river.dist);
    const targetBed = river.waterY - river.depth * (0.28 + 0.72 * Math.pow(bedProfile, 0.75));
    // Carve deeper banks cleanly while allowing natural bank overhang variation
    const bankNoise = (valueNoise2D(x * 0.08, z * 0.08, 8821) - 0.5) * 0.45 * (1 - bedProfile);
    h = lerp(h, targetBed + bankNoise, bankT * 0.96);
  }

  // Swamp & outer lake basin carving
  const swamp = querySwampAndLake(x, z);
  if (swamp.mask > 0.001) {
    const targetH = swamp.waterY - swamp.bedDepth + (valueNoise2D(x * 0.06, z * 0.06, 5171) - 0.5) * 0.22;
    h = lerp(h, targetH, smoothstep5(0.0, 0.65, swamp.mask) * 0.94);
  }

  // Trail flattening + subtle wagon ruts (skip hard flattening right inside river water for bridges)
  const trail = queryTrail(x, z);
  if (trail.mask > 0.001 && !river.inWater) {
    h -= trail.rutDepth;
  }

  // Quintic SDF terrace blending for ALL POIs (zero floating cabins, buried doors, or tilted graves!)
  let padH = h;
  let bestPad = 0;
  for (let i = 0; i < POI_TERRACE_PADS.length; i++) {
    const pad = POI_TERRACE_PADS[i];
    const d = Math.hypot(x - pad.x, z - pad.z);
    if (d >= pad.outerR) continue;
    const w = 1 - smoothstep5(pad.innerR, pad.outerR, d);
    if (w > bestPad) {
      bestPad = w;
      padH = lerp(h, pad.targetY, w);
    }
  }
  if (bestPad > 0) {
    h = padH;
  }

  return h;
}

/** High-precision central finite difference ground normal. */
export function getGroundNormal(x: number, z: number, eps = 0.35): { x: number; y: number; z: number } {
  const hL = getGroundHeight(x - eps, z);
  const hR = getGroundHeight(x + eps, z);
  const hD = getGroundHeight(x, z - eps);
  const hU = getGroundHeight(x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/** Continuous puddle accumulation mask (0..1) concentrated in hollows, trail ruts, and shores. */
export function getPuddleMask(
  x: number,
  z: number,
  cachedTrail?: number,
  cachedCurvature?: number,
  cachedRiver?: ReturnType<typeof queryRiver>,
  cachedSwamp?: ReturnType<typeof querySwampAndLake>
): number {
  const trail = cachedTrail !== undefined ? cachedTrail : queryTrail(x, z).mask;
  const river = cachedRiver !== undefined ? cachedRiver : queryRiver(x, z);
  const swamp = cachedSwamp !== undefined ? cachedSwamp : querySwampAndLake(x, z);

  // Explicit guaranteed puddles in the central trail zone for wet reflections right near spawn
  const puddles: ReadonlyArray<[number, number, number]> = [
    [0.5, 22.0, 2.35],
    [-1.2, 13.5, 2.1],
    [11.5, 5.8, 1.9],
    [-12.5, 6.2, 2.05],
    [-2.4, -4.5, 2.2],
    [2.0, 32.0, 1.9],
  ];
  let explicit = 0;
  for (let i = 0; i < puddles.length; i++) {
    const [px, pz, pr] = puddles[i];
    const p = 1 - smoothstep5(pr * 0.35, pr, Math.hypot(x - px, z - pz));
    if (p > explicit) explicit = p;
  }

  // Concavity & low-lying noise puddles along trails and wet forest hollows
  const n = valueNoise2D(x * 0.17 + 3.4, z * 0.17 - 1.7, 9419);
  const hollowBoost = cachedCurvature !== undefined ? clamp(-cachedCurvature * 2.5, 0, 0.45) : 0;
  const trailPuddle = trail * smoothstep5(0.58, 0.82, n + hollowBoost * 0.35) * 0.9;
  const shoreWet = river.dist < river.bankWidth * 0.95 ? 1 - smoothstep5(river.halfWidth * 0.8, river.bankWidth * 0.95, river.dist) : 0;
  const swampWet = Math.max(swamp.mask, swamp.shoreMask * 0.88);
  return clamp(Math.max(explicit, trailPuddle, shoreWet * 0.65, swampWet * 0.95), 0, 1);
}

/** Evaluates a full TerrainSample reusing pre-sampled neighbor heights and single-pass hydrology queries. */
export function sampleTerrainFromHeights(
  x: number,
  z: number,
  h: number,
  hL: number,
  hR: number,
  hD: number,
  hU: number,
  eps: number
): { sample: TerrainSample; river: ReturnType<typeof queryRiver>; swamp: ReturnType<typeof querySwampAndLake> } {
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const normalX = nx / nLen;
  const normalY = ny / nLen;
  const normalZ = nz / nLen;
  const slope = clamp(1 - normalY, 0, 1);

  // Discrete Laplacian curvature (>0 convex crest/ridge, <0 concave hollow/gully)
  const curvature = clamp(((hL + hR + hD + hU - 4 * h) / (eps * eps)) * -1.0, -1.5, 1.5);

  const trail = queryTrail(x, z);
  const river = queryRiver(x, z);
  const swamp = querySwampAndLake(x, z);

  // Combine water surface & depth
  let waterY = river.waterY;
  let waterDepth = 0;
  if (swamp.mask > 0.08 && h < swamp.waterY) {
    waterY = swamp.waterY;
    waterDepth = Math.max(waterDepth, swamp.waterY - h);
  }
  if (river.dist < river.halfWidth * 1.25 && h < river.waterY) {
    waterY = Math.max(waterY, river.waterY);
    waterDepth = Math.max(waterDepth, river.waterY - h);
  }

  // Analytic drainage/flow accumulation proxy (higher in concave draws, near water, and north-facing shaded slopes)
  const riverProx = 1 - smoothstep5(river.halfWidth * 0.5, river.bankWidth * 2.2, river.dist);
  const concavity = clamp(-curvature * 1.35, 0, 1);
  const northShade = clamp(-normalZ * 0.5 + 0.5, 0, 1);
  const flowAccum = clamp(concavity * 0.55 + riverProx * 0.72 + swamp.mask * 0.85, 0, 1);
  const moisture = clamp(
    0.34 + flowAccum * 0.45 + northShade * 0.14 - smoothstep5(18, 38, h) * 0.24 + valueNoise2D(x * 0.015, z * 0.015, 2237) * 0.18,
    0,
    1
  );

  const puddleMask = getPuddleMask(x, z, trail.mask, curvature, river, swamp);
  const biomes = evaluateBiomes(x, z, h, slope, moisture, trail.mask);

  return {
    sample: {
      height: h,
      normalX,
      normalY,
      normalZ,
      slope,
      curvature,
      moisture,
      flowAccum,
      waterDepth,
      waterY,
      trailMask: trail.mask,
      trailTierCode: getTrailTierCode(trail.tier),
      mysteriousMask: trail.mysteriousMask,
      edgeLitter: trail.edgeLitter,
      puddleMask,
      biomes,
    },
    river,
    swamp,
  };
}

/** Complete geomorphological + ecological sample at (x, z). */
export function sampleTerrain(x: number, z: number): TerrainSample {
  const eps = 0.75;
  const h = getGroundHeight(x, z);
  const hL = getGroundHeight(x - eps, z);
  const hR = getGroundHeight(x + eps, z);
  const hD = getGroundHeight(x, z - eps);
  const hU = getGroundHeight(x, z + eps);
  return sampleTerrainFromHeights(x, z, h, hL, hR, hD, hU, eps).sample;
}

/** Convenience helper: returns true if coordinate is inside a strict POI building footprint or steep trail. */
export function isInsidePoiClearance(x: number, z: number, extraMargin = 0): boolean {
  for (let i = 0; i < POI_TERRACE_PADS.length; i++) {
    const p = POI_TERRACE_PADS[i];
    if (Math.hypot(x - p.x, z - p.z) < p.innerR + extraMargin) return true;
  }
  return false;
}
