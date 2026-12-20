/**
 * Pure physical math helpers for the hyperrealistic storm rain, wind shear,
 * local light gathering, and ground-impact splash systems.
 * Decoupled from Three.js so it can be deterministically unit-tested with node:test.
 */

export interface RainDropLayerConfig {
  /** Number of GPU instances in this depth layer */
  count: number;
  /** Half-extents of the toroidal wrap volume around the camera (meters) */
  halfX: number;
  halfY: number;
  halfZ: number;
  /** Min/max terminal fall speed (m/s) before intensity boost */
  minFallSpeed: number;
  maxFallSpeed: number;
  /** Min/max streak visual length multiplier */
  minLength: number;
  maxLength: number;
  /** Min/max physical streak radius/thickness (meters) */
  minThickness: number;
  maxThickness: number;
  /** Wind advection coupling (smaller drizzle drops drift far more than heavy drops) */
  windCoupling: number;
}

export interface RainQualityProfile {
  near: RainDropLayerConfig;
  mid: RainDropLayerConfig;
  farCurtains: number;
  sprayMist: number;
  crownSplashes: number;
  eaveDrips: number;
  ejectaPerSplash: number;
  bokehDrops: number;
}

export function getRainQualityProfile(isSoftwareGl: boolean, isMobile: boolean): RainQualityProfile {
  if (isSoftwareGl) {
    // Tighter near/mid volumes & finer crisp filaments deliver dense storm realism within SwiftShader budget
    return {
      near: {
        count: 1850,
        halfX: 9.5,
        halfY: 7.5,
        halfZ: 9.5,
        minFallSpeed: 15.0,
        maxFallSpeed: 23.0,
        minLength: 0.44,
        maxLength: 1.02,
        minThickness: 0.0052,
        maxThickness: 0.0115,
        windCoupling: 0.82,
      },
      mid: {
        count: 4200,
        halfX: 24,
        halfY: 14,
        halfZ: 24,
        minFallSpeed: 11.5,
        maxFallSpeed: 19.0,
        minLength: 0.56,
        maxLength: 1.28,
        minThickness: 0.0075,
        maxThickness: 0.0155,
        windCoupling: 1.12,
      },
      farCurtains: 32,
      sprayMist: 26,
      crownSplashes: 140,
      eaveDrips: 48,
      ejectaPerSplash: 5,
      bokehDrops: 12,
    };
  }
  if (isMobile) {
    return {
      near: {
        count: 2400,
        halfX: 10.5,
        halfY: 8.5,
        halfZ: 10.5,
        minFallSpeed: 15.0,
        maxFallSpeed: 23.5,
        minLength: 0.44,
        maxLength: 1.06,
        minThickness: 0.005,
        maxThickness: 0.011,
        windCoupling: 0.82,
      },
      mid: {
        count: 5600,
        halfX: 27,
        halfY: 16,
        halfZ: 27,
        minFallSpeed: 11.5,
        maxFallSpeed: 19.5,
        minLength: 0.56,
        maxLength: 1.32,
        minThickness: 0.0072,
        maxThickness: 0.015,
        windCoupling: 1.12,
      },
      farCurtains: 40,
      sprayMist: 32,
      crownSplashes: 190,
      eaveDrips: 60,
      ejectaPerSplash: 5,
      bokehDrops: 14,
    };
  }
  return {
    near: {
      count: 3600,
      halfX: 11.0,
      halfY: 9.0,
      halfZ: 11.0,
      minFallSpeed: 15.5,
      maxFallSpeed: 24.5,
      minLength: 0.46,
      maxLength: 1.12,
      minThickness: 0.0048,
      maxThickness: 0.0108,
      windCoupling: 0.82,
    },
    mid: {
      count: 9000,
      halfX: 30,
      halfY: 18,
      halfZ: 30,
      minFallSpeed: 11.0,
      maxFallSpeed: 20.0,
      minLength: 0.58,
      maxLength: 1.38,
      minThickness: 0.007,
      maxThickness: 0.0145,
      windCoupling: 1.12,
    },
    farCurtains: 52,
    sprayMist: 42,
    crownSplashes: 260,
    eaveDrips: 76,
    ejectaPerSplash: 6,
    bokehDrops: 16,
  };
}

export interface WindGustSample {
  x: number;
  z: number;
  gustStrength: number; // 0..1.5
}

/**
 * Evaluates a continuous multi-harmonic storm gust vector matching shader wind advection.
 */
export function sampleStormGust(
  time: number,
  baseWindX: number,
  baseWindZ: number,
  gustTurbulence: number,
  out: WindGustSample = { x: 0, z: 0, gustStrength: 0 }
): WindGustSample {
  const wave1 = Math.sin(time * 0.47) * 0.5 + 0.5;
  const wave2 = Math.sin(time * 1.13 + 1.7) * 0.35 + Math.cos(time * 0.29 - 0.8) * 0.15;
  const gust = Math.max(0, Math.min(1.5, 0.35 + wave1 * 0.65 + wave2 * 0.45)) * gustTurbulence;
  const swirlX = Math.sin(time * 0.81 + 0.4) * 1.85 * gustTurbulence;
  const swirlZ = Math.cos(time * 0.69 - 1.1) * 1.45 * gustTurbulence;
  out.x = baseWindX * (1 + gust * 0.48) + swirlX;
  out.z = baseWindZ * (1 + gust * 0.48) + swirlZ;
  out.gustStrength = gust;
  return out;
}

/**
 * Computes physical fall velocity of a raindrop given its normalized diameter seed (0..1)
 * and precipitation intensity (heavy thunderstorms have larger, faster falling drops).
 * Based on an approximation of the Gunn-Kinzer terminal velocity curve scaled for crisp motion perception.
 */
export function computeDropTerminalSpeed(diameterNorm: number, precipitation: number): number {
  const d = Math.max(0, Math.min(1, diameterNorm));
  const p = Math.max(0, Math.min(1, precipitation));
  // Small drizzle (~0.5mm) -> ~9 m/s visual, big thunderstorm drop (~4mm) -> ~23 m/s visual
  const baseSpeed = 9.2 + Math.pow(d, 0.72) * 11.2;
  return baseSpeed * (0.86 + p * 0.32);
}

/**
 * Computes physically believable motion-blur streak length (camera shutter exposure ~1/30s–1/45s).
 */
export function computeStreakLength(
  speedMag: number,
  diameterNorm: number,
  shutterSec = 0.036
): number {
  const d = Math.max(0, Math.min(1, diameterNorm));
  return Math.max(0.18, speedMag * shutterSec * (0.72 + d * 0.88));
}

export interface LocalRainLightCandidate {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  range: number;
}

/**
 * Scores local world lights relative to the camera so the rain & splash shaders
 * receive the N brightest perceptually relevant lights (lanterns, road flare, car lights, braziers).
 */
export function selectTopRainLights(
  candidates: ReadonlyArray<LocalRainLightCandidate>,
  camX: number,
  camY: number,
  camZ: number,
  maxLights: number
): LocalRainLightCandidate[] {
  if (maxLights <= 0 || candidates.length === 0) return [];
  const scored: Array<{ c: LocalRainLightCandidate; score: number }> = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c.intensity <= 0.01 || c.range <= 0.1) continue;
    const dx = c.x - camX;
    const dy = c.y - camY;
    const dz = c.z - camZ;
    const dist2 = dx * dx + dy * dy + dz * dz;
    const maxD = c.range + 22;
    if (dist2 > maxD * maxD) continue;
    const lum = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
    const score = (c.intensity * Math.max(0.2, lum) * Math.min(c.range, 28)) / (dist2 + 9.0);
    scored.push({ c, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const out: LocalRainLightCandidate[] = [];
  const n = Math.min(maxLights, scored.length);
  for (let i = 0; i < n; i++) out.push(scored[i].c);
  return out;
}

/**
 * Surface classification code for rainground impact physics (matches GPU shader attribute).
 */
export const RAIN_SURFACE = {
  DRY_SKIP: 0,
  PUDDLE: 1, // Glassy crown + concentric wave ring + high silver ejecta
  WET_SOIL: 2, // Low muddy spray puff + muted fine ring + tiny beads
  HARD_STONE: 3, // Crisp tight wide bounce mist + bright micro-spray
  METAL_CAR: 4, // Hyper-crisp rapid bouncing micro-crown off glossy clearcoat
  WOOD_EAVE: 5, // Concentrated falling gutter/eave drip streaks
} as const;

export type RainSurfaceCode = (typeof RAIN_SURFACE)[keyof typeof RAIN_SURFACE];

export interface SplashKinematics {
  crownHeight: number;
  crownRadius: number;
  ringRadius: number;
  ringOpacity: number;
  crownOpacity: number;
}

/**
 * Evaluates Worthington crown height/radius and concentric surface ring progression
 * for normalized impact phase `u` in [0, 1].
 * Matches real high-speed raindrop impact photography:
 *  - u ∈ [0.00, 0.22]: violent upward sheet rise, tight radius
 *  - u ∈ [0.22, 0.55]: wide flaring fluted crown peaking & detaching droplets
 *  - u ∈ [0.55, 1.00]: crown rim collapses back as concentric capillary ring keeps expanding
 */
export function evaluateSplashCrown(
  u: number,
  surface: RainSurfaceCode,
  scale = 1.0
): SplashKinematics {
  const t = Math.max(0, Math.min(1, u));
  if (surface === RAIN_SURFACE.DRY_SKIP) {
    return { crownHeight: 0, crownRadius: 0, ringRadius: 0, ringOpacity: 0, crownOpacity: 0 };
  }

  // Material height & spread multipliers
  let hMult = 1.0;
  let rMult = 1.0;
  let ringMult = 1.0;
  if (surface === RAIN_SURFACE.PUDDLE) {
    hMult = 1.15;
    rMult = 1.08;
    ringMult = 1.35;
  } else if (surface === RAIN_SURFACE.WET_SOIL) {
    hMult = 0.62;
    rMult = 0.78;
    ringMult = 0.52;
  } else if (surface === RAIN_SURFACE.HARD_STONE) {
    hMult = 0.85;
    rMult = 1.22;
    ringMult = 0.82;
  } else if (surface === RAIN_SURFACE.METAL_CAR) {
    hMult = 0.78;
    rMult = 1.34;
    ringMult = 0.90;
  } else if (surface === RAIN_SURFACE.WOOD_EAVE) {
    hMult = 0.95;
    rMult = 0.95;
    ringMult = 1.0;
  }

  // Asymmetric fast-rise, smooth-collapse Worthington curve
  const rise = 1 - Math.exp(-t * 14.0);
  const fall = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.12) / 0.88), 1.35);
  const crownHeight = rise * fall * 0.115 * hMult * scale;
  const crownRadius = (0.018 + Math.pow(t, 0.58) * 0.095) * rMult * scale;

  // Expanding thin capillary impact ring continues outliving the crown itself
  const ringRadius = (0.02 + Math.pow(t, 0.64) * 0.24) * ringMult * scale;
  const ringOpacity = Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.5) * Math.pow(1 - t, 1.45);
  const crownOpacity =
    t < 0.06
      ? t / 0.06
      : Math.pow(Math.max(0, 1 - (t - 0.06) / 0.94), 1.15);

  return {
    crownHeight: Math.max(0, crownHeight),
    crownRadius: Math.max(0.001, crownRadius),
    ringRadius: Math.max(0.001, ringRadius),
    ringOpacity: Math.max(0, Math.min(1, ringOpacity)),
    crownOpacity: Math.max(0, Math.min(1, crownOpacity)),
  };
}

/**
 * Computes ballistic ejecta droplet position (x,y,z) relative to splash origin at time t (seconds).
 */
export function evaluateEjectaPosition(
  t: number,
  angleRad: number,
  launchSpeed: number,
  launchElevRad: number,
  windX: number,
  windZ: number,
  gravity = 9.81
): { x: number; y: number; z: number } {
  const ct = Math.max(0, t);
  const vh = launchSpeed * Math.cos(launchElevRad);
  const vy0 = launchSpeed * Math.sin(launchElevRad);
  // Subtle quadratic air drag approximation via linear damping
  const drag = 1 - Math.exp(-ct * 2.2);
  const effT = ct * 0.62 + (drag / 2.2) * 0.38;
  return {
    x: Math.cos(angleRad) * vh * effT + windX * 0.09 * ct * ct,
    y: Math.max(0, vy0 * ct - 0.5 * gravity * ct * ct),
    z: Math.sin(angleRad) * vh * effT + windZ * 0.09 * ct * ct,
  };
}

/**
 * Checks whether a world-space point (x, y, z) lies inside any rotated dry cabin interior volume.
 */
export function isPointInsideCabin(
  x: number,
  y: number,
  z: number,
  cabins: ReadonlyArray<{ x: number; z: number; rotY: number }>,
  cabinDim: { centerX: number; halfW: number; halfD: number },
  roofHeight = 5.4
): boolean {
  if (y > roofHeight) return false;
  for (let i = 0; i < cabins.length; i++) {
    const c = cabins[i];
    const cosR = Math.cos(c.rotY);
    const sinR = Math.sin(c.rotY);
    const dx = x - c.x;
    const dz = z - c.z;
    const lx = dx * cosR - dz * sinR;
    const lz = dx * sinR + dz * cosR;
    if (
      Math.abs(lx - cabinDim.centerX) < cabinDim.halfW + 0.25 &&
      Math.abs(lz) < cabinDim.halfD + 0.25
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a world point sits inside the hypercar's top footprint (hood / roof / deck)
 * and returns approximate local surface height relative to car root.
 */
export function sampleCarSurfaceHeightOffset(
  wx: number,
  wz: number,
  carX: number,
  carZ: number,
  carYaw: number
): number | null {
  const dx = wx - carX;
  const dz = wz - carZ;
  if (dx * dx + dz * dz > 3.2 * 3.2) return null;
  const cosY = Math.cos(-carYaw);
  const sinY = Math.sin(-carYaw);
  // Car local +Z is forward, local X is width
  const lx = dx * cosY - dz * sinY;
  const lz = dx * sinY + dz * cosY;
  if (Math.abs(lx) > 0.96 || Math.abs(lz) > 2.28) return null;
  // Sculpted hood -> curved roof canopy -> rear engine deck height profile
  if (lz > 0.72) {
    // Low sloping nose / front hood
    const t = (lz - 0.72) / 1.56;
    return 0.86 - t * 0.32 - Math.abs(lx) * 0.06;
  }
  if (lz > -0.75) {
    // Curved teardrop cabin roof
    const t = lz / 0.75;
    return 1.15 - t * t * 0.14 - Math.abs(lx) * 0.12;
  }
  // Louvered rear engine deck / active wing zone
  const t = (-lz - 0.75) / 1.53;
  return 0.96 - t * 0.18 - Math.abs(lx) * 0.08;
}

/**
 * Deterministic fast hash for repeatable rain anchor jitter.
 */
export function hash2D(ix: number, iz: number): number {
  let n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  n = n - Math.floor(n);
  return n;
}
