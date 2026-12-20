/**
 * Pure, dependency-free vehicle physics for UMBRA's Rosso Magma Hypercar.
 * Coordinate convention matches hypercarModel.ts:
 *   +Z local = car nose (front splitter), -Z local = rear diffuser/exhausts
 *   World forward vector at yaw: (sin(yaw), cos(yaw))
 *   World right vector at yaw:   (-cos(yaw), sin(yaw))  (right-handed Y-up: +X local is left side? Wait!)
 * Let's verify exact Three.js Y-rotation:
 *   Rotating local (0, 0, +1) by angle `yaw` around +Y gives:
 *     worldX = sin(yaw)
 *     worldZ = cos(yaw)
 *   Rotating local (+1, 0, 0) by angle `yaw` around +Y gives:
 *     worldX = cos(yaw)
 *     worldZ = -sin(yaw)
 *   From inside the car looking forward (+Z), the driver's RIGHT hand points toward local -X,
 *   and the driver's LEFT hand (steering wheel / driver seat) points toward local +X!
 *   So turning RIGHT decreases `yaw` (clockwise viewed from +Y above).
 */

export const CAR_DIMS = {
  /** Collision radius for sliding against trees, pillars & cabin walls (meters). */
  collisionRadius: 1.42,
  wheelbase: 2.70,
  frontAxleZ: 1.36,
  rearAxleZ: -1.34,
  halfTrackF: 0.835,
  halfTrackR: 0.855,
  frontWheelRadius: 0.340,
  rearWheelRadius: 0.362,
  maxSpeed: 28.0, // ~100 km/h feels thrilling in the forest!
  maxReverseSpeed: 10.5,
  accel: 17.5,
  reverseAccel: 9.5,
  brakeDecel: 28.0,
  handbrakeDecel: 22.0,
  coastDrag: 3.4,
  airDrag: 0.012,
  maxSteerRad: 0.50,
  steerResponse: 7.5,
  /** Driver seat is on local -X in the HTML car model (x = -0.33). */
  driverDoorLocalX: -1.55,
  passengerDoorLocalX: 1.55,
} as const;

export interface CarState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  steerAngle: number;
  wheelSpin: number;
  pitch: number;
  roll: number;
  throttle: number;
  braking: boolean;
  reversing: boolean;
  headlightsOn: boolean;
  occupied: boolean;
}

export interface CarInput {
  /** -1 = brake/reverse, +1 = accelerate forward */
  throttle: number;
  /** -1 = steer left, +1 = steer right */
  steer: number;
  handbrake: boolean;
}

export function createCarState(x: number, z: number, yaw: number, y: number): CarState {
  return {
    x,
    y,
    z,
    yaw,
    speed: 0,
    steerAngle: 0,
    wheelSpin: 0,
    pitch: 0,
    roll: 0,
    throttle: 0,
    braking: false,
    reversing: false,
    headlightsOn: true,
    occupied: false,
  };
}

/** Returns car world-space forward unit vector (local +Z rotated by yaw). */
export function carForward(yaw: number): { x: number; z: number } {
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}

/** Returns car world-space local +X unit vector (left when sitting inside facing +Z). */
export function carLocalX(yaw: number): { x: number; z: number } {
  return { x: Math.cos(yaw), z: -Math.sin(yaw) };
}

/**
 * Steps arcade-realistic bicycle steering, acceleration, braking, sliding collision,
 * wheel rolling, and 4-wheel terrain slope pitch/roll alignment.
 */
export function stepCarPhysics(
  state: CarState,
  input: CarInput,
  dt: number,
  sampleGroundY: (x: number, z: number) => number,
  resolveCollision: (x: number, z: number, radius: number) => { x: number; z: number; collided: boolean },
  sampleWaterDepth?: (x: number, z: number, groundY: number) => number
): { speedKmh: number; movedDist: number; collided: boolean } {
  const safeDt = Math.max(0.001, Math.min(0.05, dt));
  const rawThrottle = Math.max(-1, Math.min(1, input.throttle));
  const rawSteer = Math.max(-1, Math.min(1, input.steer));

  // Speed-sensitive max steering keeps high-speed forest runs stable yet nimble when parking
  const speedFrac = Math.min(1, Math.abs(state.speed) / CAR_DIMS.maxSpeed);
  const effectiveMaxSteer = CAR_DIMS.maxSteerRad * (1 - speedFrac * 0.42);
  const targetSteer = -rawSteer * effectiveMaxSteer; // +rawSteer = right turn = negative yaw angle
  const steerBlend = 1 - Math.exp(-CAR_DIMS.steerResponse * safeDt);
  state.steerAngle += (targetSteer - state.steerAngle) * steerBlend;

  state.throttle = rawThrottle;
  let braking = false;

  if (input.handbrake) {
    braking = Math.abs(state.speed) > 0.4;
    const decel = CAR_DIMS.handbrakeDecel * safeDt;
    if (Math.abs(state.speed) <= decel) state.speed = 0;
    else state.speed -= Math.sign(state.speed) * decel;
  } else if (rawThrottle > 0.04) {
    if (state.speed < -0.5) {
      braking = true;
      state.speed = Math.min(0, state.speed + CAR_DIMS.brakeDecel * safeDt);
    } else {
      const accelForce = CAR_DIMS.accel * rawThrottle * (1 - 0.55 * speedFrac * speedFrac);
      state.speed = Math.min(CAR_DIMS.maxSpeed, state.speed + accelForce * safeDt);
    }
  } else if (rawThrottle < -0.04) {
    if (state.speed > 0.5) {
      braking = true;
      state.speed = Math.max(0, state.speed - CAR_DIMS.brakeDecel * safeDt);
    } else {
      state.speed = Math.max(-CAR_DIMS.maxReverseSpeed, state.speed + CAR_DIMS.reverseAccel * rawThrottle * safeDt);
    }
  } else {
    // Natural coasting rolling + aerodynamic drag
    const drag = (CAR_DIMS.coastDrag + Math.abs(state.speed) * state.speed * CAR_DIMS.airDrag) * safeDt;
    if (Math.abs(state.speed) <= Math.abs(drag)) {
      state.speed = 0;
    } else {
      state.speed -= Math.sign(state.speed) * Math.abs(drag);
    }
  }

  state.braking = braking;
  state.reversing = state.speed < -0.35;

  // Bicycle kinematics yaw update
  let yawRate = 0;
  if (Math.abs(state.speed) > 0.05) {
    const tanSteer = Math.tan(state.steerAngle);
    const turnBoost = input.handbrake ? 1.48 : 1.0;
    yawRate = (state.speed / CAR_DIMS.wheelbase) * tanSteer * turnBoost;
    // Clamp absurd spin rate at low speed
    const maxYawRate = 2.65;
    if (yawRate > maxYawRate) yawRate = maxYawRate;
    else if (yawRate < -maxYawRate) yawRate = -maxYawRate;
  }
  state.yaw += yawRate * safeDt;

  const fwd = carForward(state.yaw);
  const targetX = state.x + fwd.x * state.speed * safeDt;
  const targetZ = state.z + fwd.z * state.speed * safeDt;

  const col = resolveCollision(targetX, targetZ, CAR_DIMS.collisionRadius);
  const movedDist = Math.hypot(col.x - state.x, col.z - state.z);
  state.x = col.x;
  state.z = col.z;

  // Bleed speed proportionally on hard impact so bumping a tree feels grounded
  if (col.collided) {
    state.speed *= Math.max(0.25, 1 - 6.5 * safeDt);
    if (Math.abs(state.speed) < 0.8) state.speed *= 0.5;
  }

  // Thick mud/water drag when wading into swamp, lake, or deep river channel
  if (sampleWaterDepth) {
    const wd = sampleWaterDepth(state.x, state.z, state.y);
    if (wd > 0.08) {
      const dragRate = Math.min(4.8, 0.85 + wd * 2.1);
      state.speed *= Math.exp(-dragRate * safeDt);
      const maxWadeSpeed = Math.max(5.5, 15.5 - wd * 5.8);
      if (state.speed > maxWadeSpeed) state.speed = maxWadeSpeed;
      if (state.speed < -4.5) state.speed = -4.5;
    }
  }

  // Average rolling wheel spin (front/rear average)
  const avgR = (CAR_DIMS.frontWheelRadius + CAR_DIMS.rearWheelRadius) * 0.5;
  state.wheelSpin += (state.speed / avgR) * safeDt;

  // 4-wheel terrain contact sampling for smooth chassis ground height, pitch & roll
  const lx = carLocalX(state.yaw);
  const fx = state.x + fwd.x * CAR_DIMS.frontAxleZ;
  const fz = state.z + fwd.z * CAR_DIMS.frontAxleZ;
  const rx = state.x + fwd.x * CAR_DIMS.rearAxleZ;
  const rz = state.z + fwd.z * CAR_DIMS.rearAxleZ;

  const yFL = sampleGroundY(fx + lx.x * CAR_DIMS.halfTrackF, fz + lx.z * CAR_DIMS.halfTrackF);
  const yFR = sampleGroundY(fx - lx.x * CAR_DIMS.halfTrackF, fz - lx.z * CAR_DIMS.halfTrackF);
  const yRL = sampleGroundY(rx + lx.x * CAR_DIMS.halfTrackR, rz + lx.z * CAR_DIMS.halfTrackR);
  const yRR = sampleGroundY(rx - lx.x * CAR_DIMS.halfTrackR, rz - lx.z * CAR_DIMS.halfTrackR);

  const avgGroundY = (yFL + yFR + yRL + yRR) * 0.25;
  const frontY = (yFL + yFR) * 0.5;
  const rearY = (yRL + yRR) * 0.5;
  const leftY = (yFL + yRL) * 0.5;
  const rightY = (yFR + yRR) * 0.5;

  // Nose higher than tail -> negative X rotation in Three.js (right-hand rule around +X tilts +Z down, so negate!)
  const slopePitch = -Math.atan2(frontY - rearY, CAR_DIMS.wheelbase);
  // Subtle dynamic squat on acceleration / dive on braking
  const accelDive = braking ? 0.022 : rawThrottle > 0.2 && state.speed >= 0 ? -0.015 * rawThrottle : 0;
  const targetPitch = Math.max(-0.42, Math.min(0.42, slopePitch + accelDive));

  // Left side higher than right side -> negative Z rotation tilts +X down, so negate!
  const avgTrack = CAR_DIMS.halfTrackF + CAR_DIMS.halfTrackR;
  const slopeRoll = -Math.atan2(leftY - rightY, avgTrack);
  // Subtle lateral body roll in corners
  const cornerRoll = Math.max(-0.045, Math.min(0.045, -yawRate * state.speed * 0.0022));
  const targetRoll = Math.max(-0.42, Math.min(0.42, slopeRoll + cornerRoll));

  const suspBlend = 1 - Math.exp(-12 * safeDt);
  state.y += (avgGroundY - state.y) * suspBlend;
  state.pitch += (targetPitch - state.pitch) * suspBlend;
  state.roll += (targetRoll - state.roll) * suspBlend;

  return {
    speedKmh: Math.round(Math.abs(state.speed) * 3.6),
    movedDist,
    collided: col.collided,
  };
}

/** Computes a collision-free exit point beside the driver door (falls back to passenger side or rear). */
export function computeCarExitPosition(
  state: CarState,
  resolveCollision: (x: number, z: number, radius: number) => { x: number; z: number; collided: boolean },
  sampleGroundY: (x: number, z: number) => number,
  playerRadius = 0.46
): { x: number; y: number; z: number } {
  const fwd = carForward(state.yaw);
  const lx = carLocalX(state.yaw);
  const candidates: Array<{ x: number; z: number }> = [
    // Driver side (local -X matches driver seat at x=-0.33)
    { x: state.x + lx.x * CAR_DIMS.driverDoorLocalX, z: state.z + lx.z * CAR_DIMS.driverDoorLocalX },
    // Passenger side (local +X)
    { x: state.x + lx.x * CAR_DIMS.passengerDoorLocalX, z: state.z + lx.z * CAR_DIMS.passengerDoorLocalX },
    // Rear of car
    { x: state.x - fwd.x * 2.9, z: state.z - fwd.z * 2.9 },
  ];

  for (const c of candidates) {
    const res = resolveCollision(c.x, c.z, playerRadius);
    // Pick the first spot that wasn't pushed back into the car hull
    if (!res.collided || Math.hypot(res.x - state.x, res.z - state.z) > 1.25) {
      return { x: res.x, y: sampleGroundY(res.x, res.z), z: res.z };
    }
  }
  const fallback = candidates[2];
  return { x: fallback.x, y: sampleGroundY(fallback.x, fallback.z), z: fallback.z };
}
