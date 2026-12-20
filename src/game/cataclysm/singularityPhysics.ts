/**
 * Pure relativistic physics & choreography math for the secondary power:
 * "Horizonte de Eventos" (Interactive Kerr Micro-Black Hole / Singularity).
 * Zero Three.js dependencies so every invariant runs directly in node:test.
 */

export type SingularityPhase = 0 | 1 | 2 | 3;

export interface SingularityState {
  phase: SingularityPhase;
  /** Normalized hold intensity [0..1] across full escalation (~3.6s to critical) */
  charge01: number;
  /** World-space Schwarzschild shadow sphere radius (meters) */
  radius: number;
  /** Outer accretion disk visual radius (meters) */
  diskRadius: number;
  /** Gravitational capture influence radius (meters) */
  pullRadius: number;
  /** Radial gravitational pull strength (m/s^2 scale) */
  gravityPower: number;
  /** Keplerian orbital swirl acceleration scale */
  swirlPower: number;
  /** Screen-space Einstein ring lensing strength [0..1] */
  lensStrength: number;
  /** Kerr frame-dragging spin parameter [0..1] twisting background rays tangentially */
  kerrSpin: number;
  /** Concentric spacetime gravitational-wave ripple intensity [0..1] (Phase 3) */
  gwRipple: number;
  /** Accretion disk angular speed (rad/s) */
  accretionSpeed: number;
  /** Relativistic Doppler beaming intensity [0..1] */
  dopplerStrength: number;
  /** Twin collimated polar plasma jet intensity [0..1] (ignites in Phase 3!) */
  jetIntensity: number;
  /** Ground-hugging dust/ash vortex & reflection intensity directly under the hole [0..1] */
  groundVortexStrength: number;
  /** Spaghettified tidal inflow stream intensity [0..1] */
  tidalStretch: number;
  /** Continuous damage multiplier scaling with hold time + real captured mass */
  damageMultiplier: number;
  /** Subtle inward camera FOV tension pull while channeling (degrees, <= 0) */
  fovPullDeg: number;
  /** Localized darkness absorption factor dimming moonlight behind horizon [0..1] */
  voidDim: number;
  /** Subtle visceral camera micro-rumble during heavy accretion [0..1] */
  holdTremor: number;
  /** Human-readable phase label in Spanish */
  phaseLabel: string;
}

export interface HawkingCollapseParams {
  blastRadius: number;
  ejectSpeed: number;
  shockStrength: number;
  damage: number;
  silenceSec: number;
  recoilStrength: number;
}

export interface SingularityShockwaveSample {
  radius: number;
  width: number;
  strength: number;
  /** Signed optical flash (>0 blinding white-blue Hawking pulse, <0 brief vacuum dust dip) */
  flash: number;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates live singularity state as a continuous function of hold duration (seconds)
 * and real debris mass currently captured in orbit.
 *   Phase 1 (0.00 - 1.35s): Órbita de Captura
 *   Phase 2 (1.35 - 3.10s): Acreción Relativista (Doppler beaming + debris orbit + surgical tree snap)
 *   Phase 3 (3.10s+):       Singularidad Crítica (Kerr frame-drag + GW ripples + twin polar Mach jets!)
 */
export function evaluateSingularityState(
  holdSec: number,
  capturedMass: number
): SingularityState {
  const h = Math.max(0, holdSec);
  const charge01 = clamp01(h / 3.6);
  const massBoost = clamp01(capturedMass / 26);

  let phase: SingularityPhase = 1;
  let phaseLabel = 'CAPTURA';
  if (h >= 3.1) {
    phase = 3;
    phaseLabel = 'CRÍTICA';
  } else if (h >= 1.35) {
    phase = 2;
    phaseLabel = 'ACRECIÓN';
  }

  const birth = smoothstep(0.0, 0.24, h);
  const radius = (0.56 + Math.pow(charge01, 0.78) * 1.56 + massBoost * 0.24) * (0.28 + 0.72 * birth);
  const diskRadius = radius * (3.4 + charge01 * 1.35);
  const pullRadius = 10.0 + charge01 * 9.5 + massBoost * 2.5;

  const gravityPower = (16 + charge01 * 38 + massBoost * 10) * birth;
  const swirlPower = (22 + charge01 * 48) * birth;
  const lensStrength = (0.34 + Math.pow(charge01, 0.82) * 0.66) * birth;
  const kerrSpin = (0.25 + charge01 * 0.75) * birth;
  const gwRipple = smoothstep(2.45, 3.6, h);
  const accretionSpeed = 2.6 + charge01 * 5.8 + massBoost * 1.4;
  const dopplerStrength = smoothstep(0.28, 1.85, h);
  const jetIntensity = smoothstep(2.75, 3.65, h);
  const groundVortexStrength = (0.38 + charge01 * 0.62) * birth;
  const tidalStretch = smoothstep(0.18, 1.7, h) * (0.65 + massBoost * 0.35);

  // Damage scales dramatically with hold duration AND real orbiting debris mass!
  const damageMultiplier = 1.0 + Math.pow(charge01, 1.45) * 3.8 + massBoost * 1.6;
  // Subtle tele-lens inward pull creates unmistakable gravitational tension while holding
  const fovPullDeg = -(1.5 + charge01 * 5.4 + jetIntensity * 1.9) * birth;
  const voidDim = (0.30 + charge01 * 0.44) * birth;
  const holdTremor = (0.04 + Math.pow(charge01, 1.6) * 0.24 + massBoost * 0.08) * birth;

  return {
    phase,
    charge01,
    radius,
    diskRadius,
    pullRadius,
    gravityPower,
    swirlPower,
    lensStrength,
    kerrSpin,
    gwRipple,
    accretionSpeed,
    dopplerStrength,
    jetIntensity,
    groundVortexStrength,
    tidalStretch,
    damageMultiplier,
    fovPullDeg,
    voidDim,
    holdTremor,
    phaseLabel,
  };
}

/**
 * Computes physical Keplerian orbital + tidal disk-flattening acceleration around the
 * singularity center (cx, cy, cz) so real stone/timber/roof debris forms an authentic
 * spinning Saturn-like accretion ring instead of collapsing into a jittery point!
 */
export function computeOrbitalAcceleration(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  pullRadius: number,
  gravityPower: number,
  swirlPower: number
): [number, number, number] {
  const dx = cx - px;
  const dy = cy - py;
  const dz = cz - pz;
  const distSq = dx * dx + dy * dy + dz * dz;
  const safePull = Math.max(2.0, pullRadius);
  if (distSq > safePull * safePull) return [0, 0, 0];

  const dist = Math.sqrt(Math.max(0.04, distSq));
  const rx = dx / dist;
  const ry = dy / dist;
  const rz = dz / dist;

  // Target stable photon-ring orbital band outside the black event horizon sphere
  const orbitBand = Math.max(1.4, radius * 2.25);
  const falloff = 1.0 - smoothstep(safePull * 0.45, safePull, dist);

  // Pull strongly outside the band; push gently outward inside the inner rim so debris orbits cleanly!
  let radialAccel = 0;
  if (dist > orbitBand) {
    const gap = Math.min(1.8, (dist - orbitBand) / Math.max(1.2, orbitBand));
    radialAccel = gravityPower * (0.65 + 1.15 * gap) * falloff;
  } else {
    const squeeze = (orbitBand - dist) / orbitBand;
    radialAccel = -gravityPower * 1.45 * squeeze;
  }

  // Tangential Keplerian swirl around the vertical spin axis (Y)
  const hDist = Math.hypot(dx, dz);
  const invH = hDist > 0.05 ? 1 / hDist : 0;
  const tx = dz * invH;
  const tz = -dx * invH;
  const swirlBoost = 1.0 / Math.max(0.65, Math.sqrt(dist / orbitBand));
  const tangAccel = swirlPower * swirlBoost * falloff;

  // Vertical tidal flattening pinches orbiting debris tightly into the glowing accretion plane!
  const planeLift = dy * (11.5 * falloff) + ry * radialAccel * 0.25;

  return [
    rx * radialAccel + tx * tangAccel,
    planeLift + Math.max(0, 10.5 * falloff), // counter gravity gently while captured
    rz * radialAccel + tz * tangAccel,
  ];
}

/**
 * Evaluates the final Hawking Collapse detonation when the player releases the button.
 * Short tap fires a surgical Tidal Pulse; long hold + heavy mass unleashes a blinding
 * relativistic shrapnel burst (still more contained & tactical than the Meteor Cataclysm).
 */
export function computeHawkingCollapseBlast(
  holdSec: number,
  capturedMass: number
): HawkingCollapseParams {
  const st = evaluateSingularityState(holdSec, capturedMass);
  const isTap = holdSec < 0.34;
  const massFactor = clamp01(capturedMass / 22);
  if (isTap) {
    return {
      blastRadius: 9.5,
      ejectSpeed: 20,
      shockStrength: 0.42,
      damage: 22,
      silenceSec: 0.06,
      recoilStrength: 0.35,
    };
  }
  return {
    blastRadius: 11.5 + st.charge01 * 8.5 + massFactor * 3.0,
    ejectSpeed: 26 + st.charge01 * 28 + massFactor * 12,
    shockStrength: 0.56 + st.charge01 * 0.52 + massFactor * 0.14,
    damage: Math.round(32 * st.damageMultiplier),
    silenceSec: 0.10 + st.charge01 * 0.055,
    recoilStrength: 0.55 + st.charge01 * 0.52,
  };
}

/**
 * Evaluates screen-space N-wave shockwave refraction + signed Hawking optical flash
 * (prompt blinding white-blue burst followed by a brief dark vacuum compression dip).
 */
export function evaluateSingularityShockwave(
  burstAge: number,
  burstDur: number,
  shockPower: number
): SingularityShockwaveSample {
  const dur = Math.max(0.2, burstDur);
  const t = clamp01(burstAge / dur);
  if (t >= 1 || shockPower <= 0.001) {
    return { radius: 0, width: 0.05, strength: 0, flash: 0 };
  }
  // Rapid Sedov-like radial screen expansion decelerating as air recompresses
  const radius = 0.03 + Math.pow(t, 0.62) * 0.92;
  const width = 0.038 + t * 0.095;
  const env = Math.pow(1 - t, 1.85);
  const strength = Math.min(1.15, shockPower * 0.92 * env);

  // Sharp prompt Hawking flash (0..0.11s), brief dark vacuum dip (0.11..0.28s), clean settle
  const promptFlash = Math.exp(-Math.pow(burstAge / 0.068, 2.0)) * Math.min(0.95, 0.52 + shockPower * 0.48);
  const dipCenter = 0.17;
  const dustDip = -Math.exp(-Math.pow((burstAge - dipCenter) / 0.095, 2.0)) * Math.min(0.38, 0.20 + shockPower * 0.18);
  const flash = promptFlash + dustDip;

  return { radius, width, strength, flash };
}
