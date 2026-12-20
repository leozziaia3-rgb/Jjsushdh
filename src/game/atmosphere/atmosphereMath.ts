/**
 * Pure math helpers for hyperrealistic biome-aware volumetric valley fog
 * and smooth wind-driven ground-level storm squall drift (zero wrap popping,
 * zero harsh ground-intersection cuts).
 * Decoupled from Three.js for deterministic node:test verification.
 */

export interface AtmosphereQualityProfile {
  /** Number of elongated wind-driven ground storm vapor/spindrift ribbons */
  squallCount: number;
  /** Total number of soft ground-hugging valley fog layers/wisps (low + mid) */
  fogCount: number;
  /** Dense ankle-to-waist cold-air valley fog wisps */
  fogLowCount: number;
  /** Broad mid-canopy silhouette veil ribbons for layered depth separation */
  fogMidCount: number;
  /** GPU-animated airborne near-ground wind-sheared micro-spray droplets */
  sprayDropCount: number;
  /** Base curl/FBM noise texture size */
  noiseTexSize: number;
}

export function getAtmosphereQualityProfile(isSoftwareGl: boolean, isMobile: boolean): AtmosphereQualityProfile {
  if (isSoftwareGl) {
    return {
      squallCount: 24,
      fogLowCount: 38,
      fogMidCount: 18,
      fogCount: 56,
      sprayDropCount: 140,
      noiseTexSize: 256,
    };
  }
  if (isMobile) {
    return {
      squallCount: 32,
      fogLowCount: 52,
      fogMidCount: 26,
      fogCount: 78,
      sprayDropCount: 220,
      noiseTexSize: 256,
    };
  }
  return {
    squallCount: 44,
    fogLowCount: 74,
    fogMidCount: 38,
    fogCount: 112,
    sprayDropCount: 340,
    noiseTexSize: 384,
  };
}

/**
 * Computes a smooth bell-shaped envelope in [0, 1] over a toroidal wrap span
 * so drifting fog/squall ribbons fade completely to 0 BEFORE wrapping (zero pops!).
 */
export function computeToroidalFade(localX: number, localZ: number, halfSpan: number, innerDist = 2.6): number {
  const dist = Math.hypot(localX, localZ);
  const edgeStart = halfSpan * 0.62;
  const edgeEnd = halfSpan * 0.96;
  const outer = dist <= edgeStart ? 1 : dist >= edgeEnd ? 0 : smoothstep(edgeEnd, edgeStart, dist);
  const inner = dist <= innerDist ? 0 : smoothstep(innerDist, innerDist + 4.4, dist);
  // Square the fade for velvety invisible entry/exit
  const o2 = outer * outer;
  return o2 * inner;
}

/**
 * Wraps a world-space coordinate continuously into [-halfSpan, +halfSpan) around camera.
 */
export function wrapToroidalCoord(baseOffset: number, drift: number, camCoord: number, span: number): number {
  const raw = baseOffset + drift - camCoord + span * 0.5;
  const wrapped = ((raw % span) + span) % span;
  return wrapped - span * 0.5;
}

/**
 * Evaluates local cold-air valley fog affinity in [0.18, 1.38] so dense fog naturally pools
 * in the cemetery hollow, dead swamp basin, river ravine, and low elevation depressions —
 * rather than hovering uniformly everywhere as bright white blocks.
 */
export function sampleValleyFogAffinity(
  x: number,
  z: number,
  groundY: number,
  riverDist: number,
  swampDist: number
): number {
  // Cemetery hollow (-28, 4) & northern crypt ruins (-18, -248)
  const dCem = Math.hypot(x + 28, z - 4);
  const cemPool = Math.exp(-(dCem * dCem) / (46 * 46)) * 0.72;

  const dCrypt = Math.hypot(x + 18, z + 248);
  const cryptPool = Math.exp(-(dCrypt * dCrypt) / (58 * 58)) * 0.68;

  // Dead swamp basin (~(-168, 150), radius ~74)
  const swampPool = Math.exp(-Math.max(0, swampDist - 12) / 56) * 0.92;

  // Rocky ravine & flowing stream corridor
  const riverPool = Math.exp(-Math.max(0, riverDist - 4) / 28) * 0.58;

  // Cold air drains downhill into valleys, thins on exposed high ridges
  const elevFactor = smoothstep(26, -1.5, groundY);

  const raw = 0.22 + elevFactor * 0.34 + Math.max(cemPool, cryptPool, swampPool, riverPool);
  return Math.max(0.18, Math.min(1.38, raw));
}

/**
 * Clamps and calibrates ground fog/squall optical opacity so even heavy fog
 * never collapses into an opaque white slab at night or during lightning flashes.
 */
export function computeCalibratedFogAlpha(fogDensity: number, localAffinity: number): number {
  const d = Math.max(0, Math.min(1, fogDensity));
  return Math.min(0.42, (0.048 + d * 0.285) * localAffinity);
}

/**
 * Computes wind-driven ground squall intensity (only active during rain + gusts).
 */
export function computeSquallStrength(precipitation: number, gustStrength: number): number {
  const p = smoothstep(0.14, 0.9, precipitation);
  const g = Math.max(0, Math.min(1.5, gustStrength));
  return Math.min(1.0, p * (0.36 + g * 0.54));
}

/**
 * Shared travelling storm gust-front envelope in [0, 1] matching GLSL shaders on
 * the wet terrain and ground squall ribbons so cat's-paw water ripples, wet sheen,
 * spindrift wisps, and airborne micro-spray surge in unified rolling waves.
 */
export function sampleGustFrontFactor(
  x: number,
  z: number,
  windDirX: number,
  windDirZ: number,
  time: number,
  gustStrength: number
): number {
  const wLen = Math.hypot(windDirX, windDirZ) || 1;
  const wx = windDirX / wLen;
  const wz = windDirZ / wLen;
  const along = x * wx + z * wz;
  const cross = -x * wz + z * wx;
  const warp = Math.sin(cross * 0.048 + time * 0.19) * 1.45 + Math.cos(along * 0.022 - cross * 0.031) * 0.85;
  const primary = 0.5 + 0.5 * Math.sin(along * 0.055 - time * 1.18 + warp);
  const secondary = 0.5 + 0.5 * Math.sin(along * 0.115 - time * 2.05 + cross * 0.072);
  const shaped = Math.pow(primary, 1.8) * 0.72 + Math.pow(secondary, 2.2) * 0.28;
  const g = Math.max(0, Math.min(1.5, gustStrength));
  const val = Math.max(0, Math.min(1, shaped * (0.42 + g * 0.52)));
  return val || 0;
}

/**
 * Clamps terrain slope drape offset (groundRightY - groundLeftY) so ribbons conform
 * naturally over ditches, mounds, and slopes without tearing on vertical cliffs.
 */
export function computeSlopeDrapeDelta(groundLeftY: number, groundRightY: number, maxDelta = 2.6): number {
  const delta = groundRightY - groundLeftY;
  const clamped = Math.max(-maxDelta, Math.min(maxDelta, delta));
  return clamped || 0;
}

/**
 * Closed-form analytical exponential height-fog optical depth integral along ray
 * from camY to hitY over horizontal/3D distance `dist`. Numerically safe when |dy| -> 0.
 */
export function evaluateAnalyticHeightFog(
  dist: number,
  camY: number,
  hitY: number,
  sigma0: number,
  falloff: number
): number {
  if (dist <= 0 || sigma0 <= 0) return 0;
  const k = Math.max(1e-4, falloff);
  const dy = hitY - camY;
  const kDy = k * dy;
  const startBase = Math.exp(-k * Math.max(-4, camY));
  const heightAvg = Math.abs(kDy) < 1e-4 ? 1 - 0.5 * kDy + (kDy * kDy) / 6 : (1 - Math.exp(-kDy)) / kDy;
  const tau = Math.max(0, sigma0 * dist * startBase * Math.max(0, heightAvg));
  const factor = 1 - Math.exp(-tau);
  return Math.max(0, Math.min(1, factor)) || 0;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
}
