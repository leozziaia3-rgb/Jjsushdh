/**
 * Pure, decoupled physics & choreography math for the hyperrealistic
 * Cataclysm Mushroom Cloud ("seta"), Sedov-Taylor Shockwave, and
 * directional blast-wave camera impulse.
 * Zero Three.js dependencies so every invariant runs in node:test.
 */

export interface MushroomTimelineState {
  /** Normalized cloud lifetime [0..1] */
  t: number;
  /** Prompt white-blue X-ray/thermal radiation pulse [0..1] (0..~0.24s) */
  flash01: number;
  /** Brief optical dust occlusion dip right after the prompt flash [0..1] */
  dustDip01: number;
  /** Composite camera exposure flash: prompt white spike -> brief dip -> warm amber pulse [-0.3..1.0] */
  thermalFlash01: number;
  /** Boiling incandescent plasma fireball envelope [0..1] */
  fireball01: number;
  /** Physical blackbody temperature of the fireball core [680..6200 K] */
  fireballKelvin: number;
  /** Normalized stem growth [0..1] */
  stemRise01: number;
  /** World-space height of the cap center above crater floor (meters) */
  capY: number;
  /** Major radius of the rolling toroidal cap ring (meters) */
  capMajorR: number;
  /** Minor cross-section tube radius of the toroidal cap (meters) */
  capMinorR: number;
  /** Base radius of the fluted rising stem column (meters) */
  stemRadius: number;
  /** Wide flaring ground suction pedestal skirt multiplier [1.6..3.1] */
  pedestalFlare: number;
  /** Continuous poloidal vortex roll angle (radians) */
  capRollPhase: number;
  /** Internal incandescent heat illuminating cap underside from within [0..1] */
  capHeat01: number;
  /** Late anvil horizontal spread multiplier [1..1.65] */
  anvilSpread: number;
  /** Detached lower Wilson condensation collar alpha [0..1] & radius (meters) */
  wilsonAlpha1: number;
  wilsonRadius1: number;
  wilsonY1: number;
  /** Detached upper Wilson condensation bell skirt alpha [0..1] & radius (meters) */
  wilsonAlpha2: number;
  wilsonRadius2: number;
  wilsonY2: number;
  /** High-altitude pileus ice-crystal crown veil hugging top of dome */
  wilsonAlpha3: number;
  wilsonRadius3: number;
  wilsonY3: number;
  /** Overall cloud opacity envelope (smooth birth -> long majestic hold -> dissolve) */
  cloudAlpha: number;
  /** Negative-pressure inward suction strength [0..1] drawing dust into the stem */
  suction01: number;
}

export interface ShockwaveState {
  /** Normalized wave progress [0..1] */
  t: number;
  /** Current physical outer air-shock radius (meters) */
  radius: number;
  /** Slightly leading shimmering precursor Mach compression radius (meters) */
  precursorRadius: number;
  /** Precursor ground pressure shimmer opacity [0..1] */
  precursorAlpha: number;
  /** Approximate instantaneous front speed (m/s) */
  speed: number;
  /** Mach stem vertical condensation wall height (meters) */
  machHeight: number;
  /** Rolling 3D base-surge dust wall height (meters) */
  surgeHeight: number;
  /** Condensation dome opacity [0..1] */
  domeAlpha: number;
  /** Ground dust roller opacity [0..1] */
  surgeAlpha: number;
  /** Screen-space optical refraction strength [0..1] */
  refractStrength: number;
  /** Wave front thickness in meters */
  frontWidth: number;
  /** Positive blast compression (+) vs negative rarefaction suction (-) */
  pressureSign: number;
}

export interface BlastCameraImpulse {
  /** Backward/upward pitch recoil (radians) */
  pitchKick: number;
  /** Sideways horizon roll tilt (radians) */
  rollKick: number;
  /** Sudden FOV pressure widening punch (degrees) */
  fovKick: number;
  /** Gale-force wind jitter scalar [0..1] */
  windStrength: number;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Sedov-Taylor self-similar blast wave expansion: R(t) ~ t^0.42
 * Starts blazingly supersonic, decelerates gracefully into an acoustic pressure wave.
 */
export function evaluateShockwaveRadius(age: number, maxRadius: number, duration: number): number {
  const t = clamp01(age / Math.max(0.05, duration));
  if (t <= 0) return 0;
  return maxRadius * Math.pow(t, 0.42);
}

/**
 * Evaluates full synchronized state for the multi-layered shockwave
 * (Mach stem condensation dome + precursor compression front + rolling 3D base-surge dust wall).
 */
export function evaluateShockwaveState(
  age: number,
  maxRadius: number,
  duration: number,
  tierNum: number
): ShockwaveState {
  const safeDur = Math.max(0.1, duration);
  const t = clamp01(age / safeDur);
  const radius = evaluateShockwaveRadius(age, maxRadius, safeDur);
  const eps = Math.max(0.008, safeDur * 0.01);
  const rPrev = evaluateShockwaveRadius(Math.max(0, age - eps), maxRadius, safeDur);
  const speed = (radius - rPrev) / eps;

  // Razor-thin air pressure precursor races slightly ahead of the heavier soil base-surge!
  const precursorRadius = radius * (1.03 + 0.04 * (1 - t));
  const precursorAlpha = (1 - smoothstep(0.12, 0.78, t)) * smoothstep(0.0, 0.02, t) * 0.96;

  // Thick tall Mach stem during supersonic punch, tapering gently into a rolling pressure crest
  const machPeak = 5.4 + tierNum * 1.75;
  const machHeight = machPeak * (0.46 + 0.54 * Math.sin(Math.min(1, t * 1.7) * Math.PI * 0.5)) * (1 - 0.30 * t);

  // Colossal 3D base surge dust roller lags slightly behind the air shock and towers 7..22m tall!
  const surgePeak = 7.2 + tierNum * 2.55;
  const surgeRise = smoothstep(0.015, 0.22, t);
  const surgeHeight = surgePeak * surgeRise * (0.76 + 0.24 * (1 - t * 0.48));

  const domeAlpha = (1 - smoothstep(0.14, 0.86, t)) * smoothstep(0.0, 0.022, t) * 0.98;
  const surgeAlpha = (1 - smoothstep(0.36, 0.99, t)) * smoothstep(0.01, 0.075, t) * 0.98;
  const refractStrength = (1 - smoothstep(0.07, 0.88, t)) * smoothstep(0.0, 0.018, t);

  // Positive compression front during first 58%, negative rarefaction suction behind
  const pressureSign = t < 0.58 ? 1.0 - t * 0.55 : -0.48 * smoothstep(0.58, 0.76, t) * (1 - smoothstep(0.84, 1.0, t));
  const frontWidth = 1.85 + tierNum * 0.52 + t * 5.8;

  return {
    t,
    radius,
    precursorRadius,
    precursorAlpha,
    speed,
    machHeight,
    surgeHeight,
    domeAlpha,
    surgeAlpha,
    refractStrength,
    frontWidth,
    pressureSign,
  };
}

/**
 * 6-Act monumental mushroom cloud choreography (Trinity / Castle Bravo silhouette):
 * 1) Blinding prompt X-ray/UV flash -> brief optical dust dip -> secondary amber surge
 * 2) Boiling flattened plasma fireball with cracking char crust
 * 3) Rarefaction suction carving & lifting the fluted hourglass stem + ground pedestal
 * 4) Expanding rolling toroidal cauliflower cap with wide overhanging underside skirt
 * 5) Three detached silky Wilson condensation collars + high-altitude pileus crown veil
 * 6) Cooling dark anvil spread & lingering ash veil
 */
export function evaluateMushroomTimeline(
  age: number,
  totalDuration: number,
  fireballRadius: number,
  tierNum: number,
  isPrimary: boolean
): MushroomTimelineState {
  const dur = Math.max(2.0, totalDuration);
  const t = clamp01(age / dur);
  const scale = isPrimary ? 1.0 : 0.56;

  // Act I: Authentic nuclear double-flash exposure signature
  const flash01 = age < 0.28 ? Math.exp(-Math.pow(age / 0.085, 1.55)) : 0;
  const dustDip01 = age < 0.42 ? Math.exp(-Math.pow((age - 0.145) / 0.068, 2.0)) * 0.62 : 0;
  const amberSurge = age < 1.35 ? Math.exp(-Math.pow((age - 0.34) / 0.26, 2.0)) * 0.58 : 0;
  const thermalFlash01 = isPrimary ? flash01 + amberSurge - dustDip01 * 0.45 : flash01 * 0.35;

  // Act II: Boiling fireball core (rises blazing hot, cools from outside inward)
  const fireballBirth = smoothstep(0.0, 0.03, t);
  const fireballCool = 1.0 - smoothstep(0.26, 0.88, t);
  const fireball01 = fireballBirth * (0.26 + 0.74 * fireballCool);

  // Physical Planck cooling trajectory (6200K white-gold -> 2400K orange -> 1300K red-ember -> 700K ash)
  const coolCurve = Math.pow(clamp01(1.0 - t * 1.12), 1.42);
  const fireballKelvin = 700 + 5500 * coolCurve * (0.86 + 0.14 * Math.sin(age * 4.5));

  // Act III: Buoyant rise & towering fluted stem height (~36..92m tall for primary tier 1..5!)
  const maxHeight = fireballRadius * (isPrimary ? 2.68 + tierNum * 0.16 : 1.82);
  const stemRise01 = smoothstep(0.012, 0.40, t);
  const lateLift = Math.pow(t, 0.76) * 0.24 * maxHeight;
  const capY = fireballRadius * 0.36 * scale + stemRise01 * maxHeight * 0.78 + lateLift;

  // Act IV: Toroidal mushroom cap proportions (compact boiling sphere -> wide overhanging anvil!)
  const capSpread = smoothstep(0.018, 0.52, t);
  const anvilSpread = 1.0 + smoothstep(0.40, 0.96, t) * (isPrimary ? 0.62 : 0.32);
  const capMajorR = fireballRadius * scale * (0.36 + capSpread * 0.84) * anvilSpread;
  const capMinorR = fireballRadius * scale * (0.38 + capSpread * 0.34) * (1.0 - smoothstep(0.56, 1.0, t) * 0.20);

  // Stem tapers tautly during suction phase, while wide flaring ground pedestal anchors it flush!
  const stemPinch = 1.0 - 0.30 * Math.sin(smoothstep(0.06, 0.46, t) * Math.PI);
  const stemRadius = fireballRadius * scale * (0.25 + 0.08 * smoothstep(0.0, 0.5, t)) * stemPinch;
  const pedestalFlare = 2.0 + smoothstep(0.0, 0.28, t) * 1.05 - smoothstep(0.65, 1.0, t) * 0.45;

  // Continuous poloidal vortex-ring rotation (faster during hot buoyant surge, slower as it cools)
  const capRollPhase = age * (isPrimary ? 1.32 : 0.92) * (1.0 - 0.32 * t);

  // Internal fireball glow bathing the cap's hollow underside
  const capHeat01 = clamp01(Math.pow(1.0 - smoothstep(0.04, 0.86, t), 1.28) * (isPrimary ? 1.0 : 0.78));

  // Act V: Three detached silky Wilson condensation collars + high-altitude pileus cap veil!
  const wilsonAlpha1 = isPrimary
    ? smoothstep(0.045, 0.12, t) * (1.0 - smoothstep(0.28, 0.56, t)) * 0.88
    : 0;
  const wilsonRadius1 = capMajorR * (1.24 + smoothstep(0.045, 0.54, t) * 0.68);
  const wilsonY1 = capY - capMinorR * (1.18 + smoothstep(0.06, 0.50, t) * 0.42);

  const wilsonAlpha2 = isPrimary
    ? smoothstep(0.09, 0.18, t) * (1.0 - smoothstep(0.34, 0.66, t)) * 0.74
    : 0;
  const wilsonRadius2 = capMajorR * (1.06 + smoothstep(0.09, 0.62, t) * 0.58);
  const wilsonY2 = capY - capMinorR * 0.18;

  const wilsonAlpha3 = isPrimary && tierNum >= 2
    ? smoothstep(0.12, 0.22, t) * (1.0 - smoothstep(0.42, 0.78, t)) * 0.68
    : 0;
  const wilsonRadius3 = capMajorR * (0.94 + smoothstep(0.12, 0.68, t) * 0.46);
  const wilsonY3 = capY + capMinorR * 0.96;

  // Negative-pressure vacuum phase actively sucks dust/ash back toward the stem base
  const suction01 = smoothstep(0.06, 0.18, t) * (1.0 - smoothstep(0.34, 0.62, t));

  // Long majestic cloud hold before fading smoothly out at tail
  const cloudAlpha = smoothstep(0.0, 0.028, t) * (1.0 - smoothstep(0.72, 1.0, t));

  return {
    t,
    flash01,
    dustDip01,
    thermalFlash01,
    fireball01,
    fireballKelvin,
    stemRise01,
    capY,
    capMajorR,
    capMinorR,
    stemRadius,
    pedestalFlare,
    capRollPhase,
    capHeat01,
    anvilSpread,
    wilsonAlpha1,
    wilsonRadius1,
    wilsonY1,
    wilsonAlpha2,
    wilsonRadius2,
    wilsonY2,
    wilsonAlpha3,
    wilsonRadius3,
    wilsonY3,
    cloudAlpha,
    suction01,
  };
}

/**
 * Computes physical directional blast-wave impulse on the player camera when the
 * supersonic Mach front sweeps past them (recoil pitch, lateral roll, FOV pressure punch).
 * (dirX, dirZ) points FROM explosion epicenter TO player.
 */
export function computeBlastCameraImpulse(
  dirX: number,
  dirZ: number,
  camFwdX: number,
  camFwdZ: number,
  camRightX: number,
  camRightZ: number,
  strength: number
): BlastCameraImpulse {
  const s = clamp01(strength);
  // How head-on vs side-on the blast hits the viewer
  const fwdDot = dirX * camFwdX + dirZ * camFwdZ; // -1 = blast right in front, +1 = from behind
  const sideDot = dirX * camRightX + dirZ * camRightZ; // +1 = pushed right, -1 = pushed left
  // Wave hitting face snaps head back (+pitch up slightly or sharp nod); wave from side rolls horizon!
  const pitchKick = (-fwdDot * 0.085 + 0.042) * s;
  const rollKick = -sideDot * 0.115 * s;
  const fovKick = (4.8 + Math.max(0, -fwdDot) * 4.5) * s;
  return {
    pitchKick,
    rollKick,
    fovKick,
    windStrength: s,
  };
}

/**
 * True poloidal smoke-ring vortex velocity field around a mushroom cap torus:
 * pushes material UP the inner spine, OUT over the top crown, DOWN the outer lip,
 * and curls it BACK inward underneath the cap so cauliflower puffs genuinely boil!
 */
export function sampleMushroomVortexVelocity(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  majorR: number,
  minorR: number,
  strength: number
): [number, number, number] {
  const rx = px - cx;
  const rz = pz - cz;
  const rHoriz = Math.hypot(rx, rz);
  const ry = py - cy;

  const invR = rHoriz > 1e-4 ? 1 / rHoriz : 0;
  const ux = rx * invR;
  const uz = rz * invR;

  // Distance to the torus centerline circle (radius = majorR, y = cy)
  const dRadial = rHoriz - majorR;
  const distToTube = Math.hypot(dRadial, ry);
  const safeMinor = Math.max(0.5, minorR);
  const influence = Math.exp(-Math.pow(distToTube / (safeMinor * 1.65), 2.0));
  if (influence < 0.02) return [0, 0, 0];

  // Poloidal tangent vector spinning upward on the inside (dRadial < 0) and downward on the outside (dRadial > 0)
  const safeTube = Math.max(0.25, distToTube);
  const vRadial = (ry / safeTube) * strength * influence;
  const vUp = (-dRadial / safeTube) * strength * influence;

  return [ux * vRadial, vUp, uz * vRadial];
}

/**
 * Returns true on the exact tick when the expanding pressure wave physically crosses the listener.
 */
export function didShockwaveCrossListener(
  prevRadius: number,
  currRadius: number,
  listenerDist: number
): boolean {
  return prevRadius < listenerDist && currRadius >= listenerDist;
}
