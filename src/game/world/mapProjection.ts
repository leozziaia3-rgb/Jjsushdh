/**
 * Shared cartography & projection math for Minimap and Pause World Map ("Localización").
 * Contains canonical Spanish POI metadata, coordinate conversions, bearing/distance math,
 * and a cached offscreen topographic canvas renderer baking hillshade, contour lines,
 * hydrology, and the 3-tier trail network.
 */

import {
  MAIN_RIVER_SAMPLES,
  WEST_TRIBUTARY_SAMPLES,
  WORLD_POI_COORDS,
  getTrailSegments,
  querySwampAndLake,
  queryTrail,
} from './splinesAndWater.ts';
import { PLAYABLE_RADIUS, getGroundHeight } from './terrainField.ts';

export type MapPoiCategory = 'citadel' | 'settlement' | 'camp' | 'landmark';

export interface WorldMapPoi {
  id: string;
  name: string;
  x: number;
  z: number;
  category: MapPoiCategory;
  descriptionES: string;
}

export const WORLD_MAP_POIS: readonly WorldMapPoi[] = [
  // New major settlements, camps & citadel
  {
    id: 'citadel',
    name: 'Ciudadela de Piedra',
    x: WORLD_POI_COORDS.citadel.x,
    z: WORLD_POI_COORDS.citadel.z,
    category: 'citadel',
    descriptionES: 'Fortaleza en ruinas sobre el risco norte. Sus torres quebradas vigilan el valle.',
  },
  {
    id: 'palisade_fort',
    name: 'Fuerte de la Empalizada',
    x: WORLD_POI_COORDS.palisade_fort.x,
    z: WORLD_POI_COORDS.palisade_fort.z,
    category: 'settlement',
    descriptionES: 'Puesto fronterizo cercado con troncos afilados y una pasarela de centinela.',
  },
  {
    id: 'river_hamlet',
    name: 'Aldea del Vado',
    x: WORLD_POI_COORDS.river_hamlet.x,
    z: WORLD_POI_COORDS.river_hamlet.z,
    category: 'settlement',
    descriptionES: 'Pequeño caserío junto al arroyo oriental con cuatro viviendas abandonadas y un pozo.',
  },
  {
    id: 'marsh_hamlet',
    name: 'Caserío de las Brumas',
    x: WORLD_POI_COORDS.marsh_hamlet.x,
    z: WORLD_POI_COORDS.marsh_hamlet.z,
    category: 'settlement',
    descriptionES: 'Cabañas sobre pilotes unidas por pasarelas de madera entre la niebla del sur.',
  },
  {
    id: 'survey_camp',
    name: 'Campamento de los Topógrafos',
    x: WORLD_POI_COORDS.survey_camp.x,
    z: WORLD_POI_COORDS.survey_camp.z,
    category: 'camp',
    descriptionES: 'Tiendas de campaña, mesa cartográfica y equipo abandonado por la última expedición.',
  },
  // Existing landmarks & anchor POIs
  {
    id: 'spawn',
    name: 'Entrada / Sendero Sur',
    x: WORLD_POI_COORDS.spawn.x,
    z: WORLD_POI_COORDS.spawn.z,
    category: 'landmark',
    descriptionES: 'Punto de llegada junto al coche y la carretera principal del valle.',
  },
  {
    id: 'gate',
    name: 'Puerta de Hierro',
    x: WORLD_POI_COORDS.gate.x,
    z: WORLD_POI_COORDS.gate.z,
    category: 'landmark',
    descriptionES: 'Antigua verja forjada que da acceso al sendero del bosque.',
  },
  {
    id: 'crossroads',
    name: 'Cruce del Valle',
    x: WORLD_POI_COORDS.crossroads.x,
    z: WORLD_POI_COORDS.crossroads.z,
    category: 'landmark',
    descriptionES: 'Intersección principal donde nacen los caminos hacia los cuatro puntos cardinales.',
  },
  {
    id: 'chapel',
    name: 'Capilla en Ruinas',
    x: WORLD_POI_COORDS.chapel.x,
    z: WORLD_POI_COORDS.chapel.z,
    category: 'landmark',
    descriptionES: 'Santuario piedra y madera cuyo campanario aún resuena en la niebla.',
  },
  {
    id: 'cemetery',
    name: 'Cementerio Antiguo',
    x: WORLD_POI_COORDS.cemetery.x,
    z: WORLD_POI_COORDS.cemetery.z,
    category: 'landmark',
    descriptionES: 'Lápidas cubiertas de musgo en la hondonada más fría del centro.',
  },
  {
    id: 'cabin_ranger',
    name: 'Cabaña del Guardabosques',
    x: WORLD_POI_COORDS.cabin_ranger.x,
    z: WORLD_POI_COORDS.cabin_ranger.z,
    category: 'settlement',
    descriptionES: 'Puesto principal de vigilancia del sector este.',
  },
  {
    id: 'cabin_lumber',
    name: 'Cabaña de los Leñadores',
    x: WORLD_POI_COORDS.cabin_lumber.x,
    z: WORLD_POI_COORDS.cabin_lumber.z,
    category: 'settlement',
    descriptionES: 'Refugio de madera en el camino hacia el campamento y la ciénaga.',
  },
  {
    id: 'cabin_hunter',
    name: 'Refugio del Lago Seco',
    x: WORLD_POI_COORDS.cabin_hunter.x,
    z: WORLD_POI_COORDS.cabin_hunter.z,
    category: 'settlement',
    descriptionES: 'Cabaña aislada en el flanco noreste, cerca del atajo de los tramperos.',
  },
  {
    id: 'cabin_infirmary',
    name: 'Cabaña del Médico',
    x: WORLD_POI_COORDS.cabin_infirmary.x,
    z: WORLD_POI_COORDS.cabin_infirmary.z,
    category: 'settlement',
    descriptionES: 'Antigua enfermería rural rodeada de pinos espesos.',
  },
  {
    id: 'generator',
    name: 'Torre de Radio',
    x: WORLD_POI_COORDS.generator.x,
    z: WORLD_POI_COORDS.generator.z,
    category: 'landmark',
    descriptionES: 'Generador principal y antena de emergencia del valle.',
  },
  {
    id: 'shrine',
    name: 'Pozo del Eco',
    x: WORLD_POI_COORDS.shrine.x,
    z: WORLD_POI_COORDS.shrine.z,
    category: 'landmark',
    descriptionES: 'Viejo brocal de piedra donde las reliquias parecen converger.',
  },
  {
    id: 'bridge_south',
    name: 'Puente del Arroyo',
    x: WORLD_POI_COORDS.bridge_south.x,
    z: WORLD_POI_COORDS.bridge_south.z,
    category: 'landmark',
    descriptionES: 'Cruce de madera sobre el arroyo principal hacia el aserradero.',
  },
  {
    id: 'bridge_west',
    name: 'Puente del Barranco',
    x: WORLD_POI_COORDS.bridge_west.x,
    z: WORLD_POI_COORDS.bridge_west.z,
    category: 'landmark',
    descriptionES: 'Paso elevado sobre el afluente oeste rumbo a los monolitos y el fuerte.',
  },
  {
    id: 'sawmill',
    name: 'Aserradero Abandonado',
    x: WORLD_POI_COORDS.sawmill.x,
    z: WORLD_POI_COORDS.sawmill.z,
    category: 'settlement',
    descriptionES: 'Complejo maderero en desuso conectado con la aldea y la expedición.',
  },
  {
    id: 'fire_lookout',
    name: 'Torre de Vigilancia',
    x: WORLD_POI_COORDS.fire_lookout.x,
    z: WORLD_POI_COORDS.fire_lookout.z,
    category: 'landmark',
    descriptionES: 'Torre forestal de altura con vista panorámica sobre el barranco.',
  },
  {
    id: 'swamp_boardwalk',
    name: 'Pasarela de la Ciénaga',
    x: WORLD_POI_COORDS.swamp_boardwalk.x,
    z: WORLD_POI_COORDS.swamp_boardwalk.z,
    category: 'landmark',
    descriptionES: 'Camino de tablas suspendido sobre las aguas estancadas.',
  },
  {
    id: 'campsite',
    name: 'Campamento Abandonado',
    x: WORLD_POI_COORDS.campsite.x,
    z: WORLD_POI_COORDS.campsite.z,
    category: 'camp',
    descriptionES: 'Restos de una hoguera reciente camino de la ciénaga muerta.',
  },
  {
    id: 'crypt_ruins',
    name: 'Ruinas de la Cripta',
    x: WORLD_POI_COORDS.crypt_ruins.x,
    z: WORLD_POI_COORDS.crypt_ruins.z,
    category: 'landmark',
    descriptionES: 'Antiguo panteón de piedra al final del camino de peregrinación norte.',
  },
  {
    id: 'monoliths',
    name: 'Círculo de Monolitos',
    x: WORLD_POI_COORDS.monoliths.x,
    z: WORLD_POI_COORDS.monoliths.z,
    category: 'landmark',
    descriptionES: 'Megalitos erguidos en una meseta silenciosa enlazada por senderos sutiles.',
  },
  {
    id: 'overlook',
    name: 'Mirador de la Cresta',
    x: WORLD_POI_COORDS.overlook.x,
    z: WORLD_POI_COORDS.overlook.z,
    category: 'landmark',
    descriptionES: 'La cota más elevada accesible del valle con vistas hacia todo el horizonte.',
  },
  {
    id: 'north_well',
    name: 'Pozo Musgoso',
    x: WORLD_POI_COORDS.north_well.x,
    z: WORLD_POI_COORDS.north_well.z,
    category: 'landmark',
    descriptionES: 'Pozo aislado entre pinos antiguos donde convergen dos sendas olvidadas.',
  },
];

export const MAP_WORLD_HALF_SPAN = PLAYABLE_RADIUS * 0.72; // Focused ~490m half-span shows rich detail around all POIs; full extent reachable with zoom/pan

export function worldToMapNorm(wx: number, wz: number, halfSpan = MAP_WORLD_HALF_SPAN): { u: number; v: number } {
  return {
    u: (wx + halfSpan) / (halfSpan * 2),
    v: (wz + halfSpan) / (halfSpan * 2),
  };
}

export function mapNormToWorld(u: number, v: number, halfSpan = MAP_WORLD_HALF_SPAN): { x: number; z: number } {
  return {
    x: u * halfSpan * 2 - halfSpan,
    z: v * halfSpan * 2 - halfSpan,
  };
}

const COMPASS_LABELS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] as const;

export function computeBearingAndDistance(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number
): { distance: number; bearingDeg: number; cardinalES: string } {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const distance = Math.hypot(dx, dz);
  // World north is -Z, east is +X
  const deg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
  const idx = Math.round(deg / 45) % 8;
  return { distance, bearingDeg: deg, cardinalES: COMPASS_LABELS[idx] };
}

export function getNearestPoi(x: number, z: number): { poi: WorldMapPoi; distance: number; cardinalES: string } {
  let best = WORLD_MAP_POIS[0];
  let bestD = Infinity;
  for (const poi of WORLD_MAP_POIS) {
    const d = Math.hypot(poi.x - x, poi.z - z);
    if (d < bestD) {
      bestD = d;
      best = poi;
    }
  }
  const bd = computeBearingAndDistance(x, z, best.x, best.z);
  return { poi: best, distance: bd.distance, cardinalES: bd.cardinalES };
}

export function getNearestTrailDist(x: number, z: number): number {
  return queryTrail(x, z).dist;
}

// Cached offscreen topographic relief canvas keyed by worldSeed
let _cachedSeed: number | null = null;
let _cachedCanvas: HTMLCanvasElement | null = null;
export const TOPO_CANVAS_HALF_SPAN = 780; // Full valley + outer alpine margin covering wide 16:9 viewports seamlessly

/**
 * Generates (and caches per world seed) a rich antique-slate topographic base map
 * with directional NW hillshade, elevation contour bands, river/swamp/lake hydrology,
 * subtle graticule lines, and the 3-tier trail network.
 */
export function getStaticTopoCanvas(worldSeed: number): HTMLCanvasElement {
  if (_cachedCanvas && _cachedSeed === worldSeed) {
    return _cachedCanvas;
  }

  const size = 768;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const span = TOPO_CANVAS_HALF_SPAN;
  const step = (span * 2) / size;

  for (let py = 0; py < size; py++) {
    const wz = -span + py * step;
    for (let px = 0; px < size; px++) {
      const wx = -span + px * step;
      const h = getGroundHeight(wx, wz);
      const hE = getGroundHeight(wx + 3.0, wz);
      const hS = getGroundHeight(wx, wz + 3.0);

      // NW sun directional hillshade
      const nx = -(hE - h) / 3.0;
      const nz = -(hS - h) / 3.0;
      const ny = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const shade = Math.max(0.28, Math.min(1.18, (nx * -0.55 + ny * 0.72 + nz * -0.42) / len + 0.14));

      // Subtle elevation palette: deep charcoal-pine valley -> olive-slate foothills -> parchment ridge
      const elevT = Math.max(0, Math.min(1, (h + 2) / 48));
      let r = 13 + elevT * 24;
      let g = 18 + elevT * 28;
      let b = 22 + elevT * 24;

      r *= shade;
      g *= shade;
      b *= shade;

      // Crisp elevation contour lines every 4m (major every 12m)
      const cMinor = Math.abs(((h + 100) % 4) - 2);
      const cMajor = Math.abs(((h + 100) % 12) - 6);
      if (cMajor < 0.24) {
        r += 22;
        g += 20;
        b += 15;
      } else if (cMinor < 0.16) {
        r += 9;
        g += 10;
        b += 9;
      }

      // Hydrology: swamp & glacial lake (streams rendered smoothly as vector polylines below!)
      const swamp = querySwampAndLake(wx, wz);
      if (swamp.mask > 0.36) {
        const wBlend = Math.min(0.86, swamp.mask * 1.15);
        r = r * (1 - wBlend) + 18 * wBlend;
        g = g * (1 - wBlend) + 52 * wBlend;
        b = b * (1 - wBlend) + 64 * wBlend;
      } else if (swamp.shoreMask > 0.25) {
        const sB = swamp.shoreMask * 0.32;
        r = r * (1 - sB) + 26 * sB;
        g = g * (1 - sB) + 40 * sB;
        b = b * (1 - sB) + 34 * sB;
      }

      const idx = (py * size + px) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Draw continuous smooth river & tributary channels cleanly (single polyline pass = zero cap ribbing!)
  const drawRiverChain = (samples: typeof MAIN_RIVER_SAMPLES, baseWidthM: number) => {
    if (samples.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const buildPath = () => {
      ctx.beginPath();
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const px = ((s.x + span) / (span * 2)) * size;
        const pz = ((s.z + span) / (span * 2)) * size;
        if (i === 0) ctx.moveTo(px, pz);
        else ctx.lineTo(px, pz);
      }
    };
    const wPx = Math.max(2.6, (baseWidthM / (span * 2)) * size * 1.45);
    // Soft dark wet-bank halo
    buildPath();
    ctx.strokeStyle = 'rgba(10, 24, 30, 0.72)';
    ctx.lineWidth = wPx + 3.0;
    ctx.stroke();
    // Deep continuous slate-teal water channel
    buildPath();
    ctx.strokeStyle = 'rgba(22, 62, 76, 0.94)';
    ctx.lineWidth = wPx;
    ctx.stroke();
    // Subtle continuous specular centerline highlight
    buildPath();
    ctx.strokeStyle = 'rgba(124, 184, 198, 0.28)';
    ctx.lineWidth = Math.max(1.0, wPx * 0.28);
    ctx.stroke();
    ctx.restore();
  };
  const avgMainW = MAIN_RIVER_SAMPLES.reduce((s, p) => s + p.halfWidth, 0) / Math.max(1, MAIN_RIVER_SAMPLES.length);
  const avgTribW = WEST_TRIBUTARY_SAMPLES.reduce((s, p) => s + p.halfWidth, 0) / Math.max(1, WEST_TRIBUTARY_SAMPLES.length);
  drawRiverChain(MAIN_RIVER_SAMPLES, avgMainW * 1.9);
  drawRiverChain(WEST_TRIBUTARY_SAMPLES, avgTribW * 1.75);

  // Subtle cartographic graticule every 100 m (stronger every 200 m)
  for (let m = -700; m <= 700; m += 100) {
    const major = m % 200 === 0;
    ctx.strokeStyle = major ? 'rgba(226, 222, 212, 0.08)' : 'rgba(226, 222, 212, 0.04)';
    ctx.lineWidth = major ? 1.1 : 0.8;
    const p = ((m + span) / (span * 2)) * size;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Draw the 3-tier trail network cleanly onto cached base
  const segs = getTrailSegments();
  const drawTier = (tier: 'mysterious' | 'secondary' | 'main', stroke: string, width: number, dash: number[]) => {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const s of segs) {
      if (s.tier !== tier) continue;
      const ax = ((s.ax + span) / (span * 2)) * size;
      const az = ((s.az + span) / (span * 2)) * size;
      const bx = ((s.bx + span) / (span * 2)) * size;
      const bz = ((s.bz + span) / (span * 2)) * size;
      ctx.moveTo(ax, az);
      ctx.lineTo(bx, bz);
    }
    ctx.stroke();
    ctx.restore();
  };

  // Secondary worn paths (muted ochre earth)
  drawTier('secondary', 'rgba(186, 162, 122, 0.56)', 1.35, [3, 2]);
  // Main packed gravel roads (crisp aged parchment)
  drawTier('main', 'rgba(226, 198, 146, 0.88)', 2.15, []);
  // Note: mysterious paths are intentionally omitted from the static base so WorldMapModal
  // can toggle them dynamically (and Minimap shows them subtly when close!).

  _cachedSeed = worldSeed;
  _cachedCanvas = canvas;
  return canvas;
}
