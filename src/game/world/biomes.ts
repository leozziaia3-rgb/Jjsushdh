/**
 * Six continuous boreal horror biomes with smooth ecological blending,
 * canopy density, surface material classification, and Spanish zone naming.
 */

import type { SurfaceType } from '../types';
import { clamp, fbm2D, smoothstep5 } from './seed';
import { SWAMP_CENTER, WORLD_POI_COORDS, queryRiver, querySwampAndLake, queryTrail } from './splinesAndWater';

export type BiomeId =
  | 'ancient_forest'
  | 'cabin_clearing'
  | 'cemetery_hollow'
  | 'rocky_ravine'
  | 'swamp_marsh'
  | 'high_ridge';

export interface BiomeWeights {
  ancient_forest: number;
  cabin_clearing: number;
  cemetery_hollow: number;
  rocky_ravine: number;
  swamp_marsh: number;
  high_ridge: number;
  dominant: BiomeId;
  canopyDensity: number; // 0..1
}

export const BIOME_LABELS_ES: Record<BiomeId, string> = {
  ancient_forest: 'Bosque Antiguo',
  cabin_clearing: 'Claro de las Cabañas',
  cemetery_hollow: 'Hondonada del Cementerio',
  rocky_ravine: 'Barranco del Arroyo',
  swamp_marsh: 'Ciénaga Muerta',
  high_ridge: 'Cresta del Mirador',
};

/** Computes normalized continuous biome weights for any world coordinate (x, z). */
export function evaluateBiomes(
  x: number,
  z: number,
  height: number,
  slope: number,
  moisture: number,
  trailMask?: number
): BiomeWeights {
  const tMask = trailMask !== undefined ? trailMask : queryTrail(x, z).mask;
  const river = queryRiver(x, z);
  const swamp = querySwampAndLake(x, z);

  // 1. Cabin & settlement clearings (around all 4 cabins, sawmill, camps, hamlets, fort)
  const clearingCenters: ReadonlyArray<[number, number, number]> = [
    [WORLD_POI_COORDS.cabin_ranger.x, WORLD_POI_COORDS.cabin_ranger.z, 26],
    [WORLD_POI_COORDS.cabin_lumber.x, WORLD_POI_COORDS.cabin_lumber.z, 26],
    [WORLD_POI_COORDS.cabin_hunter.x, WORLD_POI_COORDS.cabin_hunter.z, 24],
    [WORLD_POI_COORDS.cabin_infirmary.x, WORLD_POI_COORDS.cabin_infirmary.z, 24],
    [WORLD_POI_COORDS.sawmill.x, WORLD_POI_COORDS.sawmill.z, 34],
    [WORLD_POI_COORDS.campsite.x, WORLD_POI_COORDS.campsite.z, 20],
    [WORLD_POI_COORDS.river_hamlet.x, WORLD_POI_COORDS.river_hamlet.z, 34],
    [WORLD_POI_COORDS.survey_camp.x, WORLD_POI_COORDS.survey_camp.z, 28],
    [WORLD_POI_COORDS.palisade_fort.x, WORLD_POI_COORDS.palisade_fort.z, 34],
    [WORLD_POI_COORDS.marsh_hamlet.x, WORLD_POI_COORDS.marsh_hamlet.z, 30],
  ];
  let cabinW = 0;
  for (let i = 0; i < clearingCenters.length; i++) {
    const [cx, cz, rad] = clearingCenters[i];
    const w = 1 - smoothstep5(rad * 0.45, rad, Math.hypot(x - cx, z - cz));
    if (w > cabinW) cabinW = w;
  }

  // 2. Cemetery misty hollow (+ far crypt ruins & citadel stone knolls)
  const dCem = Math.hypot(x - WORLD_POI_COORDS.cemetery.x, z - WORLD_POI_COORDS.cemetery.z);
  const dCrypt = Math.hypot(x - WORLD_POI_COORDS.crypt_ruins.x, z - WORLD_POI_COORDS.crypt_ruins.z);
  const dCitadel = Math.hypot(x - WORLD_POI_COORDS.citadel.x, z - WORLD_POI_COORDS.citadel.z);
  const cemW = Math.max(
    1 - smoothstep5(14, 34, dCem),
    (1 - smoothstep5(18, 42, dCrypt)) * 0.92,
    (1 - smoothstep5(26, 52, dCitadel)) * 0.86
  );

  // 3. Swamp / dead marsh
  const dSwamp = Math.hypot(x - SWAMP_CENTER.x, z - SWAMP_CENTER.z);
  const swampW = clamp(
    swamp.mask * 1.45 +
      swamp.shoreMask * 1.1 +
      (1 - smoothstep5(SWAMP_CENTER.radius * 0.8, SWAMP_CENTER.radius * 1.65, dSwamp)) * 0.65,
    0,
    1.5
  );

  // 4. Rocky ravine & stream bed
  const ravineDist = 1 - smoothstep5(river.halfWidth * 0.6, river.bankWidth * 1.35, river.dist);
  const slopeRavine = smoothstep5(0.32, 0.75, slope) * (1 - smoothstep5(18, 48, height)) * 0.55;
  const ravineW = clamp(ravineDist * 1.35 + slopeRavine, 0, 1.5);

  // 5. High ridge / overlook
  const ridgeElev = smoothstep5(14, 34, height);
  const dOverlook = Math.hypot(x - WORLD_POI_COORDS.overlook.x, z - WORLD_POI_COORDS.overlook.z);
  const dLookout = Math.hypot(x - WORLD_POI_COORDS.fire_lookout.x, z - WORLD_POI_COORDS.fire_lookout.z);
  const ridgeW = clamp(
    ridgeElev * 1.35 +
      (1 - smoothstep5(24, 58, dOverlook)) * 1.15 +
      (1 - smoothstep5(16, 44, dLookout)) * 0.72,
    0,
    1.6
  );

  // 6. Ancient dense boreal forest (baseline dominating the valley)
  const forestNoise = 0.82 + 0.36 * fbm2D(x * 0.008, z * 0.008, 3, 5501);
  const forestW = Math.max(
    0.18,
    (1.05 - Math.max(cabinW * 0.9, cemW * 0.85, swampW * 0.92, ravineW * 0.75, ridgeW * 0.82)) *
      forestNoise
  );

  const sum = forestW + cabinW + cemW + ravineW + swampW + ridgeW || 1;
  const nForest = forestW / sum;
  const nCabin = cabinW / sum;
  const nCem = cemW / sum;
  const nRavine = ravineW / sum;
  const nSwamp = swampW / sum;
  const nRidge = ridgeW / sum;

  let dominant: BiomeId = 'ancient_forest';
  let best = nForest;
  if (nCabin > best) { best = nCabin; dominant = 'cabin_clearing'; }
  if (nCem > best) { best = nCem; dominant = 'cemetery_hollow'; }
  if (nRavine > best) { best = nRavine; dominant = 'rocky_ravine'; }
  if (nSwamp > best) { best = nSwamp; dominant = 'swamp_marsh'; }
  if (nRidge > best) { dominant = 'high_ridge'; }

  // Canopy density drives undergrowth shading, rain attenuation, and wind audio modulation
  const baseCanopy =
    nForest * 0.92 +
    nCabin * 0.22 +
    nCem * 0.36 +
    nRavine * 0.48 +
    nSwamp * 0.34 +
    nRidge * 0.16;
  const trailOpen = 1 - tMask * 0.68;
  const waterOpen = river.inWater || swamp.mask > 0.45 ? 0.22 : 1.0;
  const canopyDensity = clamp(baseCanopy * trailOpen * waterOpen * (0.88 + moisture * 0.12), 0, 1);

  return {
    ancient_forest: nForest,
    cabin_clearing: nCabin,
    cemetery_hollow: nCem,
    rocky_ravine: nRavine,
    swamp_marsh: nSwamp,
    high_ridge: nRidge,
    dominant,
    canopyDensity,
  };
}

/** Classifies ground surface material (without structure decks — those override in worldCollision). */
export function classifyTerrainSurface(
  slope: number,
  waterDepth: number,
  puddleMask: number,
  trailMask: number,
  biome: BiomeId,
  edgeLitter: number,
  height: number
): SurfaceType {
  if (waterDepth > 0.08) return 'water_shallow';
  if (puddleMask > 0.56) return 'puddle';
  if (slope > 0.58 || (biome === 'high_ridge' && height > 24 && slope > 0.32)) return 'stone';
  if (biome === 'swamp_marsh' && puddleMask > 0.16) return 'mud';
  if (trailMask > 0.42) return 'gravel';
  if (edgeLitter > 0.42) return 'leaves';
  if (biome === 'rocky_ravine' && slope > 0.28) return 'stone';
  if (biome === 'cabin_clearing') return 'grass';
  return 'moss';
}

/** Friendly Spanish zone label for HUD display. */
export function getWorldZoneName(x: number, z: number, biome: BiomeId): string {
  const poiChecks: ReadonlyArray<[number, number, number, string]> = [
    [WORLD_POI_COORDS.gate.x, WORLD_POI_COORDS.gate.z, 9, 'Puerta de Hierro'],
    [WORLD_POI_COORDS.crossroads.x, WORLD_POI_COORDS.crossroads.z, 10, 'Cruce del Valle'],
    [WORLD_POI_COORDS.chapel.x, WORLD_POI_COORDS.chapel.z, 14, 'Capilla en Ruinas'],
    [WORLD_POI_COORDS.cemetery.x, WORLD_POI_COORDS.cemetery.z, 16, 'Cementerio Antiguo'],
    [WORLD_POI_COORDS.cabin_ranger.x, WORLD_POI_COORDS.cabin_ranger.z, 12, 'Cabaña del Guardabosques'],
    [WORLD_POI_COORDS.cabin_lumber.x, WORLD_POI_COORDS.cabin_lumber.z, 12, 'Cabaña de los Leñadores'],
    [WORLD_POI_COORDS.cabin_hunter.x, WORLD_POI_COORDS.cabin_hunter.z, 12, 'Refugio del Lago Seco'],
    [WORLD_POI_COORDS.cabin_infirmary.x, WORLD_POI_COORDS.cabin_infirmary.z, 12, 'Cabaña del Médico'],
    [WORLD_POI_COORDS.generator.x, WORLD_POI_COORDS.generator.z, 12, 'Torre de Radio'],
    [WORLD_POI_COORDS.shrine.x, WORLD_POI_COORDS.shrine.z, 10, 'Pozo del Eco'],
    [WORLD_POI_COORDS.fire_lookout.x, WORLD_POI_COORDS.fire_lookout.z, 22, 'Torre de Vigilancia'],
    [WORLD_POI_COORDS.crypt_ruins.x, WORLD_POI_COORDS.crypt_ruins.z, 26, 'Ruinas de la Cripta'],
    [WORLD_POI_COORDS.sawmill.x, WORLD_POI_COORDS.sawmill.z, 28, 'Aserradero Abandonado'],
    [WORLD_POI_COORDS.bridge_south.x, WORLD_POI_COORDS.bridge_south.z, 16, 'Puente del Arroyo'],
    [WORLD_POI_COORDS.bridge_west.x, WORLD_POI_COORDS.bridge_west.z, 15, 'Puente del Barranco'],
    [WORLD_POI_COORDS.swamp_boardwalk.x, WORLD_POI_COORDS.swamp_boardwalk.z, 28, 'Pasarela de la Ciénaga'],
    [WORLD_POI_COORDS.campsite.x, WORLD_POI_COORDS.campsite.z, 18, 'Campamento Abandonado'],
    [WORLD_POI_COORDS.monoliths.x, WORLD_POI_COORDS.monoliths.z, 26, 'Círculo de Monolitos'],
    [WORLD_POI_COORDS.overlook.x, WORLD_POI_COORDS.overlook.z, 34, 'Mirador de la Cresta'],
    [WORLD_POI_COORDS.north_well.x, WORLD_POI_COORDS.north_well.z, 18, 'Pozo Musgoso'],
    [WORLD_POI_COORDS.citadel.x, WORLD_POI_COORDS.citadel.z, 36, 'Ciudadela de Piedra'],
    [WORLD_POI_COORDS.river_hamlet.x, WORLD_POI_COORDS.river_hamlet.z, 30, 'Aldea del Vado'],
    [WORLD_POI_COORDS.survey_camp.x, WORLD_POI_COORDS.survey_camp.z, 24, 'Campamento de los Topógrafos'],
    [WORLD_POI_COORDS.palisade_fort.x, WORLD_POI_COORDS.palisade_fort.z, 30, 'Fuerte de la Empalizada'],
    [WORLD_POI_COORDS.marsh_hamlet.x, WORLD_POI_COORDS.marsh_hamlet.z, 28, 'Caserío de las Brumas'],
  ];
  for (let i = 0; i < poiChecks.length; i++) {
    const [px, pz, r, name] = poiChecks[i];
    if (Math.hypot(x - px, z - pz) < r) return name;
  }
  return BIOME_LABELS_ES[biome];
}
