/**
 * Pure biomechanically calibrated human gait solver (Winter normal adult gait + spring-mass sprint + stealth crouch).
 * Verified Three.js right-hand rule conventions:
 *   - Hanging limb forward (-Z) = +X rotation
 *   - Knee backward bend (+Z) = -X rotation (<= 0)
 *   - Ankle dorsiflexion (toes UP) = +X rotation; plantarflexion (toes DOWN) = -X rotation
 *   - Spine forward lean (-Z) = -X rotation
 *   - Elbow forward/up bend (-Z) = +X rotation
 */

export interface GaitWeights {
  move: number;   // 0 (idle) -> 1 (moving)
  sprint: number; // 0 (walk) -> 1 (sprint)
  crouch: number; // 0 (stand) -> 1 (crouch)
}

export interface LegPose {
  hipX: number;
  hipZ: number;
  kneeX: number;
  ankleX: number;
}

export interface GaitPose {
  pelvisY: number;
  pelvisX: number;
  pelvisRotX: number;
  pelvisRotY: number;
  pelvisRotZ: number;
  spineRotX: number;
  spineRotY: number;
  spineRotZ: number;
  clavicleLRotY: number;
  clavicleLRotZ: number;
  clavicleRRotY: number;
  clavicleRRotZ: number;
  leftLeg: LegPose;
  rightLeg: LegPose;
  leftArmX: number;
  leftArmY: number;
  leftArmZ: number;
  leftElbowX: number;
  rightArmOffsetX: number;
  rightArmOffsetY: number;
  rightElbowOffsetX: number;
  flightLift: number;
}

// Anatomical leg segment lengths (meters) matching player.ts exactly
export const HIP_OFFSET_Y = -0.04;
export const THIGH_LEN = 0.43;
export const SHIN_LEN = 0.42;
export const ANKLE_TO_SOLE = 0.095;
export const HEEL_OFFSET_Z = 0.06;
export const TOE_OFFSET_Z = -0.185;
export const BASE_PELVIS_Y = 0.94;

// Periodic Catmull-Rom spline sampler on normalized cycle p in [0, 1)
export function samplePeriodicCurve(keys: readonly number[], p: number): number {
  const n = keys.length;
  const u = ((p % 1) + 1) % 1;
  const scaled = u * n;
  const i1 = Math.floor(scaled) % n;
  const t = scaled - Math.floor(scaled);
  const p0 = keys[(i1 - 1 + n) % n];
  const p1 = keys[i1];
  const p2 = keys[(i1 + 1) % n];
  const p3 = keys[(i1 + 2) % n];

  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

// 8-phase biomechanics keyframes (0.00 Heel Strike -> 0.125 Load -> 0.25 MidStance -> 0.375 TerminalStance -> 0.50 ToeOff -> 0.625 EarlySwing -> 0.75 MidSwing -> 0.875 TerminalSwing)
// WALK — brisk outdoor stride with real loading-response knee absorption & inverted-pendulum passing height
const WALK_HIP_X = [0.56, 0.42, 0.04, -0.28, -0.34, 0.04, 0.40, 0.58];
const WALK_KNEE_X = [-0.08, -0.34, -0.06, -0.16, -0.62, -1.08, -0.94, -0.20];
const WALK_ANKLE_X = [0.18, -0.04, 0.06, 0.22, -0.40, -0.10, 0.12, 0.18];

// SPRINT — athletic spring-mass run: shorter stance, deep shock flex, high heel-kick (~100 deg!), high knee drive
const RUN_HIP_X = [0.72, 0.24, -0.38, -0.54, -0.06, 0.62, 0.94, 0.86];
const RUN_KNEE_X = [-0.26, -0.62, -0.22, -0.44, -1.58, -1.78, -1.24, -0.54];
const RUN_ANKLE_X = [0.06, 0.28, -0.48, -0.56, -0.14, 0.12, 0.18, 0.10];

// CROUCH — quiet deep-knee stealth stalk keeping boots flat & controlled
const CROUCH_HIP_X = [0.96, 0.82, 0.60, 0.44, 0.52, 0.76, 1.02, 1.05];
const CROUCH_KNEE_X = [-0.88, -1.06, -0.92, -0.98, -1.28, -1.46, -1.28, -0.96];
const CROUCH_ANKLE_X = [0.22, 0.18, 0.28, 0.34, -0.14, 0.06, 0.22, 0.24];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Smooth C1 min/max with tiny corner radius (<= 0.0014m max offset) so velocity reversals never snap
function smoothMax(a: number, b: number, k = 0.002): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

function smoothMin(a: number, b: number, k = 0.004): number {
  return -smoothMax(-a, -b, k);
}

/**
 * Returns stride phase advance (radians per meter traveled) matching real human cadence
 * so walk/run speed never causes sliding feet or abrupt phase teleportation.
 */
export function strideRadPerMeter(sprintBlend: number, crouchBlend: number): number {
  const walkRate = (Math.PI * 2) / 2.75; // ~1.38 m per step
  const runRate = (Math.PI * 2) / 3.45;  // ~1.72 m per step (faster cadence at higher speed)
  const crouchRate = (Math.PI * 2) / 2.05;
  const standRate = lerp(walkRate, runRate, sprintBlend);
  return lerp(standRate, crouchRate, crouchBlend);
}

/**
 * Exact vertical drop from pelvis origin down to the lowest boot sole contact point (heel or toe),
 * ensuring planted stance boots rest flush on terrain with zero floating or ground sinking.
 */
export function computeLegReachDown(leg: LegPose): number {
  const cosHipZ = Math.cos(leg.hipZ);
  // Knee position relative to hip
  const yKnee = -THIGH_LEN * Math.cos(leg.hipX) * cosHipZ;
  // Ankle position relative to hip
  const shinPitch = leg.hipX + leg.kneeX;
  const yAnkle = yKnee - SHIN_LEN * Math.cos(shinPitch) * cosHipZ;

  // Foot orientation relative to vertical (0 = flat sole horizontal)
  const footPitch = shinPitch + leg.ankleX;
  const cosF = Math.cos(footPitch);
  const sinF = Math.sin(footPitch);

  // Local heel (z=+0.06) and toe (z=-0.185) bottom sole Y positions relative to ankle
  const heelY = yAnkle - ANKLE_TO_SOLE * cosF + HEEL_OFFSET_Z * sinF;
  const toeY = yAnkle - ANKLE_TO_SOLE * cosF + TOE_OFFSET_Z * sinF;
  const lowestFootY = smoothMin(heelY, toeY, 0.005);

  // Total distance downward from pelvis origin
  return -(HIP_OFFSET_Y + lowestFootY);
}

function sampleLeg(p: number, sprint: number, crouch: number, move: number, side: -1 | 1): LegPose {
  const wHip = samplePeriodicCurve(WALK_HIP_X, p);
  const wKnee = samplePeriodicCurve(WALK_KNEE_X, p);
  const wAnkle = samplePeriodicCurve(WALK_ANKLE_X, p);

  const rHip = samplePeriodicCurve(RUN_HIP_X, p);
  const rKnee = samplePeriodicCurve(RUN_KNEE_X, p);
  const rAnkle = samplePeriodicCurve(RUN_ANKLE_X, p);

  const cHip = samplePeriodicCurve(CROUCH_HIP_X, p);
  const cKnee = samplePeriodicCurve(CROUCH_KNEE_X, p);
  const cAnkle = samplePeriodicCurve(CROUCH_ANKLE_X, p);

  // Moving pose blends walk -> sprint -> crouch
  const standHip = lerp(wHip, rHip, sprint);
  const standKnee = lerp(wKnee, rKnee, sprint);
  const standAnkle = lerp(wAnkle, rAnkle, sprint);

  const movHip = lerp(standHip, cHip, crouch);
  const movKnee = lerp(standKnee, cKnee, crouch);
  const movAnkle = lerp(standAnkle, cAnkle, crouch);

  // Idle pose (relaxed athletic stance or deep stealth crouch wait)
  const idleHip = lerp(0.03, 0.72, crouch);
  const idleKnee = lerp(-0.07, -1.16, crouch);
  const idleAnkle = lerp(0.04, 0.44, crouch);

  const hipX = lerp(idleHip, movHip, move);
  const kneeX = Math.min(0, lerp(idleKnee, movKnee, move));
  const ankleX = lerp(idleAnkle, movAnkle, move);
  const hipZ = side * lerp(0.02, 0.11, crouch);

  return { hipX, hipZ, kneeX, ankleX };
}

/**
 * Computes complete full-body biomechanic pose for given continuous gait phase (radians).
 * strideDir = +1 forward, -1 backward walking.
 */
export function solveGaitPose(phaseRad: number, strideDir: number, w: GaitWeights): GaitPose {
  const { move, sprint, crouch } = w;
  const twoPi = Math.PI * 2;
  const rawP = ((phaseRad * strideDir) / twoPi);
  const pL = ((rawP % 1) + 1) % 1;
  const pR = (pL + 0.5) % 1;

  const leftLeg = sampleLeg(pL, sprint, crouch, move, -1);
  const rightLeg = sampleLeg(pR, sprint, crouch, move, 1);

  // Exact foot-to-ground vertical pelvis placement (prevents floating/sinking!)
  const reachL = computeLegReachDown(leftLeg);
  const reachR = computeLegReachDown(rightLeg);
  const groundedY = Math.max(reachL, reachR);

  // Brief realistic aerial flight arc during sprint push-off (occurs ~p=0.35..0.50 & 0.85..1.00)
  const flightWave = Math.pow(Math.max(0, Math.sin((pL - 0.30) * Math.PI * 2)), 2) +
                     Math.pow(Math.max(0, Math.sin((pR - 0.30) * Math.PI * 2)), 2);
  const flightLift = Math.min(1, flightWave) * 0.068 * sprint * move * (1 - crouch);
  const pelvisY = groundedY + flightLift;

  // Coronal & transverse pelvis kinematics (cosine = max at heel-strike, zero at mid-stance!)
  const cPhase = Math.cos(pL * twoPi) * strideDir;
  const sPhase = Math.sin(pL * twoPi) * strideDir;

  // Lateral weight shift directly over the planted stance leg
  const shiftAmp = lerp(0.032, 0.018, sprint) * (1 - crouch * 0.4);
  const pelvisX = -sPhase * shiftAmp * move;

  // Hip yaw advances the leading leg forward around Y
  const pelvisRotY = cPhase * lerp(0.11, 0.19, sprint) * move;
  // Trendelenburg coronal drop toward unsupported swing leg
  const pelvisRotZ = -sPhase * lerp(0.055, 0.075, sprint) * move;
  // Slight anterior pelvic tilt during sprint/crouch
  const pelvisRotX = -lerp(0.04, 0.14, sprint) * move - crouch * 0.14;

  // Thoracic counter-rotation & dynamic athletic forward lean
  const spineRotX = -(
    lerp(0.06, 0.30, sprint) * move +
    crouch * 0.40
  );
  const spineRotY = -pelvisRotY * 1.18;
  const spineRotZ = -pelvisRotZ * 0.85;

  // Clavicles roll naturally forward/back opposing pelvis
  const clavAmp = lerp(0.07, 0.18, sprint) * move;
  const clavicleLRotY = cPhase * clavAmp;
  const clavicleRRotY = -cPhase * clavAmp;
  const clavicleLRotZ = lerp(0.0, -0.04, sprint) * move - sPhase * 0.025 * move;
  const clavicleRRotZ = lerp(0.0, 0.04, sprint) * move - sPhase * 0.025 * move;

  // Asymmetric natural left-arm pump (relaxed walk arc vs explosive bent-elbow runner pump!)
  const walkArmSwing = -cPhase * 0.46; // forward when RIGHT leg leads!
  const runArmSwing = -cPhase * 0.88 + 0.16;
  const armSwing = lerp(walkArmSwing, runArmSwing, sprint);
  const leftArmX = lerp(0.04, armSwing, move) + crouch * 0.24;
  // Slight inward diagonal swing across ribs during sprint drive!
  const leftArmY = lerp(0, Math.max(0, armSwing) * 0.28 * sprint, move);
  const leftArmZ = -0.13 - sprint * 0.05 * move - crouch * 0.07;

  const walkElbow = 0.26 + Math.max(0, armSwing) * 0.42;
  const runElbow = 1.48 + Math.max(0, armSwing) * 0.26;
  const leftElbowX = lerp(lerp(0.18, 0.44, crouch), lerp(walkElbow, runElbow, sprint), move);

  // Subtle stabilization bounce on right flashlight-bearing arm (more intense pump-bob when sprinting!)
  const dblBounce = Math.sin(pL * twoPi * 2);
  const rightArmOffsetX = cPhase * lerp(0.04, 0.16, sprint) * move - sprint * 0.14 * move;
  const rightArmOffsetY = -cPhase * lerp(0.02, 0.06, sprint) * move;
  const rightElbowOffsetX = sprint * 0.42 * move + dblBounce * lerp(0.015, 0.055, sprint) * move;

  return {
    pelvisY,
    pelvisX,
    pelvisRotX,
    pelvisRotY,
    pelvisRotZ,
    spineRotX,
    spineRotY,
    spineRotZ,
    clavicleLRotY,
    clavicleLRotZ,
    clavicleRRotY,
    clavicleRRotZ,
    leftLeg,
    rightLeg,
    leftArmX,
    leftArmY,
    leftArmZ,
    leftElbowX,
    rightArmOffsetX,
    rightArmOffsetY,
    rightElbowOffsetX,
    flightLift,
  };
}
