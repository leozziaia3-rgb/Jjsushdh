import * as THREE from 'three';
import type { TextureLibrary } from './textures';
import type { MaterialBank } from './models';
import { buildMonkCharacter, updateMonkCharacter, type MonkCharacter } from './monk/monkSystem';
import { clamp } from './monk/monkMath';

export interface PlayerAnimationState {
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  bobDist: number;
  time: number;
  dt: number;
  hurtFlash: number;
  slopeX: number;
  slopeZ: number;
  groundY: number;
  posX: number;
  posZ: number;
  castCharge?: number;
  castRelease?: number;
  freeOrbit?: boolean;
}

export interface ProtagonistRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  ankleL: THREE.Group;
  ankleR: THREE.Group;
  monk: MonkCharacter;
  // Runtime animation state read by engine.ts
  bodyYaw: number;
  moveBlend: number;
  crouchBlend: number;
  gaitPhase: number;
  strideDir: number;
  prevPosX: number;
  prevPosZ: number;
  hasPrevPos: boolean;
  dispose: () => void;
}

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function buildProtagonistModel(
  _tex: TextureLibrary,
  _matBank: MaterialBank
): ProtagonistRig {
  const root = new THREE.Group();
  root.name = 'PlayerProtagonist';

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Build exact Monje Siniestro Hiperrealista with rosary anchored in bodyPivot space
  // so distant valley coordinates never introduce floating-point jitter.
  const monk = buildMonkCharacter(bodyPivot);
  // Rotate monk 180° around Y so its front (+Z local) faces UMBRA forward (-Z)
  // and its embroidered pentagram sigil (-Z local) faces the trailing camera (+Z).
  monk.monk.rotation.y = Math.PI;
  bodyPivot.add(monk.monk);

  // Initialize first resting pose so frame 0 renders cleanly.
  updateMonkCharacter(monk, {
    dt: 0.016,
    time: 0,
    targetWalkBlend: 0,
    gaitRateScale: 1,
    localVelX: 0,
    localVelZ: 0,
    lookPitchOffset: 0,
  });

  const dispose = (): void => {
    monk.dispose();
  };

  return {
    root,
    bodyPivot,
    pelvis: monk.pelvisPivot,
    spine: monk.upperBody,
    chest: monk.upperBody,
    neck: monk.neckPivot,
    head: monk.neckPivot,
    ankleL: monk.bootLeft,
    ankleR: monk.bootRight,
    monk,
    bodyYaw: 0,
    moveBlend: 0,
    crouchBlend: 0,
    gaitPhase: Math.PI,
    strideDir: 1,
    prevPosX: 0,
    prevPosZ: 0,
    hasPrevPos: false,
    dispose,
  };
}

export function updateProtagonistAnimation(rig: ProtagonistRig, st: PlayerAnimationState): void {
  const dt = Math.min(0.05, Math.max(0.001, st.dt || 0.016));

  const speed = Math.hypot(st.vx, st.vz);
  let bodyYaw = rig.bodyYaw;
  if (!rig.hasPrevPos) {
    bodyYaw = st.yaw;
    rig.hasPrevPos = true;
  } else if (st.freeOrbit) {
    // Free-orbit third-person camera: standing still keeps facing untouched so you can
    // orbit around and inspect the front of the character; moving turns smoothly toward velocity.
    if (speed > 0.22) {
      const moveYaw = Math.atan2(-st.vx, -st.vz);
      const yawDiff = wrapAngleDelta(moveYaw - bodyYaw);
      bodyYaw += yawDiff * (1 - Math.exp(-dt * 12));
    }
  } else {
    const yawDiff = wrapAngleDelta(st.yaw - bodyYaw);
    bodyYaw += yawDiff * (1 - Math.exp(-dt * 12));
  }
  rig.bodyYaw = bodyYaw;
  rig.prevPosX = st.posX;
  rig.prevPosZ = st.posZ;

  // Position player root on ground
  rig.root.position.set(st.posX, st.groundY, st.posZ);
  rig.bodyPivot.rotation.set(0, bodyYaw, 0);

  // Slight terrain slope lean while keeping feet planted
  const slopePitch = clamp(-st.slopeZ * 0.25, -0.14, 0.14);
  const slopeRoll = clamp(st.slopeX * 0.25, -0.14, 0.14);
  rig.bodyPivot.rotation.x = slopePitch * 0.15;
  rig.bodyPivot.rotation.z = slopeRoll * 0.15;

  // Smooth crouch transition without distorting monk proportions
  const targetCrouch = st.crouching ? 1 : 0;
  rig.crouchBlend += (targetCrouch - rig.crouchBlend) * (1 - Math.exp(-dt * 10));

  // World velocity projected into player local frame
  const fwdX = -Math.sin(bodyYaw);
  const fwdZ = -Math.cos(bodyYaw);
  const rightX = Math.cos(bodyYaw);
  const rightZ = -Math.sin(bodyYaw);

  const forwardVel = st.vx * fwdX + st.vz * fwdZ;
  const rightVel = st.vx * rightX + st.vz * rightZ;

  // Determine stride direction for footstep detector
  if (speed > 0.2) {
    rig.strideDir = forwardVel < -0.15 ? -1 : 1;
  }

  // Map actual game speed into monk's smooth walkBlend (0 = Reposar, 1 = Caminar)
  const targetWalkBlend = clamp(speed / 1.85, 0, 1);
  const gaitRateScale =
    speed > 0.15
      ? clamp(
          (st.sprinting ? 1.38 : st.crouching ? 0.72 : 1.0) *
            clamp(speed / (st.sprinting ? 5.6 : 3.2), 0.55, 1.45),
          0.55,
          1.6
        )
      : 1.0;

  // Keep head pitch natural only when camera looks roughly from behind in free-orbit mode
  const camFwdDot = Math.sin(st.yaw) * Math.sin(bodyYaw) + Math.cos(st.yaw) * Math.cos(bodyYaw);
  const headPitch = st.freeOrbit && camFwdDot < 0.2 ? 0 : clamp(-st.pitch * 0.45, -0.35, 0.35);

  // Because monk is rotated 180° around Y inside bodyPivot:
  // monk local +Z = player forward; monk local +X = player left (-rightVel)
  updateMonkCharacter(rig.monk, {
    dt,
    time: st.time,
    targetWalkBlend,
    gaitRateScale,
    localVelX: -rightVel,
    localVelZ: forwardVel,
    lookPitchOffset: headPitch,
    castCharge: st.castCharge ?? 0,
    castRelease: st.castRelease ?? 0,
  });

  // Expose live walk blend & aligned footstep phase (bootLeft strikes at 2πk)
  rig.moveBlend = rig.monk.anim.walkBlend;
  rig.gaitPhase = rig.monk.anim.gaitPhase + Math.PI;
}
