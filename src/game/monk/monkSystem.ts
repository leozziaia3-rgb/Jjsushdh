import * as THREE from 'three';
import {
  clamp,
  computeChainFrames,
  evalBeltSurfacePoint,
  evalLegGait,
  lerp,
  safePow,
  sampleVerletChain,
  smoothstep,
  solveKneeIK,
  stepSpring1D,
  type ChainFrame,
  type Spring1D,
  type Vec3Like,
  type VerletChain,
  type VerletNode,
  weldSeamNormals,
} from './monkMath';
import {
  createBoot,
  createCordAndTassels,
  createGothicRosary,
  createOccultDecorations,
  createRobeMesh,
  createRolledSleeve,
  createScapularPanel,
  createShoulderCape,
  createShroudedMonkHood,
  buildContinuousArmAndHand,
  updateDynamicCordMesh,
  type ContinuousArmResult,
  type CordAndTasselsResult,
  type ExtraDisposables,
  type GothicRosaryResult,
  type OccultDecorationsResult,
  type ShoulderCapeResult,
  type SleeveResult,
} from './monkGeometry';
import { createMonkMaterialPack, type MonkMaterialPack } from './monkTextures';

const PELVIS_PIVOT = new THREE.Vector3(0.0, 1.02, 0.0);
const SPINE_PIVOT = new THREE.Vector3(0.0, 1.045, 0.0);
const NECK_PIVOT = new THREE.Vector3(0.0, 1.43, 0.004);
const RIGHT_SHOULDER_ANCHOR = new THREE.Vector3(-0.172, 1.3, 0.006);
const RIGHT_ELBOW_ANCHOR = new THREE.Vector3(-0.238, 1.09, 0.016);
const RIGHT_WRIST_ANCHOR = new THREE.Vector3(-0.26, 0.858, 0.098);
const LEFT_SHOULDER_ANCHOR = new THREE.Vector3(0.172, 1.3, 0.008);
const LEFT_ELBOW_ANCHOR = new THREE.Vector3(0.234, 1.088, 0.068);
const LEFT_WRIST_ANCHOR = new THREE.Vector3(0.155, 1.062, 0.265);

interface DeformRec {
  mesh: THREE.Mesh;
  rest: Float32Array;
  updateNormals: boolean;
}

interface ArmSkinItem {
  mesh: THREE.Mesh;
  rest: Float32Array;
  wElbow: Float32Array;
  wWrist: Float32Array;
}

interface SkirtState {
  pelvisQ: THREE.Quaternion;
  spineQ: THREE.Quaternion;
  spineY: number;
  p: number;
  wb: number;
  kneeRX: number;
  kneeRY: number;
  kneeRZ: number;
  kneeLX: number;
  kneeLY: number;
  kneeLZ: number;
  rLegKneeZ: number;
  lLegKneeZ: number;
  rLegFwd: number;
  rLegBack: number;
  lLegFwd: number;
  lLegBack: number;
  legSplit: number;
  skirtFlare: number;
  rippleGain: number;
  skirtLagX: number;
  skirtLagZ: number;
}

interface CapeState {
  breathIn: number;
  p: number;
  t: number;
  wb: number;
  footImpact: number;
  rArmSw: number;
  lArmSw: number;
  capeLagX: number;
  capeLagZ: number;
  capeRightLag: number;
  capeLeftLag: number;
  capeBounce: number;
  spineRz: number;
  rShDx: number;
  rShDy: number;
  rShDz: number;
  lShDx: number;
  lShDy: number;
  lShDz: number;
  rTop: THREE.Vector3;
  rMid: THREE.Vector3;
  rCuff: THREE.Vector3;
  lTop: THREE.Vector3;
  lMid: THREE.Vector3;
  lCuff: THREE.Vector3;
}

interface MonkAnimState {
  walkBlend: number;
  gaitPhase: number;
  prevSin: number;
  prevPelvisX: number;
  prevPelvisY: number;
  prevPelvisZ: number;
  prevVelX: number;
  prevVelY: number;
  prevVelZ: number;
  footImpact: number;
  lastHoodLagX: number;
  lastHoodLagZ: number;
  skirtLagX: Spring1D;
  skirtLagZ: Spring1D;
  skirtFlare: Spring1D;
  capeLagX: Spring1D;
  capeLagZ: Spring1D;
  capeRightLag: Spring1D;
  capeLeftLag: Spring1D;
  capeBounce: Spring1D;
  hoodLagX: Spring1D;
  hoodLagZ: Spring1D;
  rosTopX: Spring1D;
  rosTopZ: Spring1D;
  rosBotX: Spring1D;
  rosBotZ: Spring1D;
  rWristLag: Spring1D;
  lWristLag: Spring1D;
  rCuffLag: Spring1D;
  lCuffLag: Spring1D;
  headYaw: Spring1D;
  headPitch: Spring1D;
  headRoll: Spring1D;
  leanImpulse: Spring1D;
}

export interface MonkUpdateInput {
  dt: number;
  time: number;
  targetWalkBlend: number;
  gaitRateScale?: number;
  /** Local-space velocity in the monk frame (X = monk right/left, Z = monk forward +Z). */
  localVelX?: number;
  localVelZ?: number;
  /** Optional subtle head look override (radians) when player looks up/down. */
  lookPitchOffset?: number;
  /** Optional ritual charge level (0..1) raising arms skyward to summon the meteor. */
  castCharge?: number;
  /** Optional launch/slam recoil burst (0..1) driving arms downward on cast release. */
  castRelease?: number;
}

export interface MonkCharacter {
  monk: THREE.Group;
  bootRight: THREE.Group;
  bootLeft: THREE.Group;
  pelvisPivot: THREE.Group;
  upperBody: THREE.Group;
  neckPivot: THREE.Group;
  hoodDeformRec: DeformRec;
  capeData: ShoulderCapeResult;
  cordRef: CordAndTasselsResult;
  occultRef: OccultDecorationsResult;
  rightShoulderPivot: THREE.Group;
  leftShoulderPivot: THREE.Group;
  rightSleeve: SleeveResult;
  leftSleeve: SleeveResult;
  rHandBuilt: ContinuousArmResult;
  lHandBuilt: ContinuousArmResult;
  rArmSkinList: ArmSkinItem[];
  lArmSkinList: ArmSkinItem[];
  robeDeformList: DeformRec[];
  rosary: GothicRosaryResult;
  rosarySpace: THREE.Object3D;
  anim: MonkAnimState;
  skirtState: SkirtState;
  capeState: CapeState;
  mats: MonkMaterialPack;
  extra: ExtraDisposables;
  dispose: () => void;
}

/* Pre-allocated scratch math objects (zero GC allocations inside update loop) */
const _tmpV = new THREE.Vector3();
const _tmpZ = new THREE.Vector3(0, 0, 1);
const _tmpEul = new THREE.Euler();
const _tmpQ1 = new THREE.Quaternion();
const _tmpQ2 = new THREE.Quaternion();
const _tmpId = new THREE.Quaternion();
const _tmpPelvisQ = new THREE.Quaternion();
const _tmpSpineQ = new THREE.Quaternion();
const _tmpKneeR: Vec3Like = { x: -0.105, y: 0.5, z: 0.04 };
const _tmpKneeL: Vec3Like = { x: 0.105, y: 0.5, z: 0.04 };
const _skV = new THREE.Vector3();
const _skQ = new THREE.Quaternion();
const _slV = new THREE.Vector3();
const _slQ = new THREE.Quaternion();
const _armV = new THREE.Vector3();
const _armQ = new THREE.Quaternion();
const _ancV = new THREE.Vector3();
const _dOut: Vec3Like = { x: 0, y: 0, z: 0 };
const _cBase: Vec3Like = { x: 0, y: 0, z: 0 };
const _cPC: Vec3Like = { x: 0, y: 0, z: 0 };
const _cPT: Vec3Like = { x: 0, y: 0, z: 0 };
const _cPY: Vec3Like = { x: 0, y: 0, z: 0 };
const _colP: Vec3Like = { x: 0, y: 0, z: 0 };
const _colN: Vec3Like = { x: 0, y: 0, z: 1 };
const _midPt: VerletNode = {
  x: 0,
  y: 0,
  z: 0,
  px: 0,
  py: 0,
  pz: 0,
  r: 0,
  nx: 0,
  ny: 0,
  nz: 1,
  tx: 0,
  ty: -1,
  tz: 0,
  bx: 1,
  by: 0,
  bz: 0,
};
const _cPush: Vec3Like = { x: 0, y: 0, z: 0 };
const _relTmpP: Vec3Like = { x: 0, y: 0, z: 0 };
const _relTmpN: Vec3Like = { x: 0, y: 0, z: 1 };
const _sC: Vec3Like = { x: 0, y: 0, z: 0 };
const _sU: Vec3Like = { x: 0, y: 0, z: 0 };
const _sV: Vec3Like = { x: 0, y: 0, z: 0 };
const _relUp = new THREE.Vector3();
const _relFwd = new THREE.Vector3();
const _relRight = new THREE.Vector3();
const _relBasis = new THREE.Matrix4();
const _pinchWorld = new THREE.Vector3();
const _cordSampleP: Vec3Like = { x: 0, y: 0, z: 0 };
const _cordSampleF: ChainFrame = {
  nx: 1,
  ny: 0,
  nz: 0,
  tx: 0,
  ty: -1,
  tz: 0,
  bx: 0,
  by: 0,
  bz: 1,
};

function createDeformRec(mesh: THREE.Mesh, updateNormals: boolean): DeformRec {
  return {
    mesh,
    rest: new Float32Array(mesh.geometry.attributes.position.array as Float32Array),
    updateNormals,
  };
}

function createArmSkinList(meshes: THREE.Mesh[], armCurve: THREE.CatmullRomCurve3): ArmSkinItem[] {
  const samples = armCurve.getPoints(48);
  return meshes.map((mesh) => {
    const rest = new Float32Array(mesh.geometry.attributes.position.array as Float32Array);
    const count = mesh.geometry.attributes.position.count;
    const wElbow = new Float32Array(count);
    const wWrist = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const px = rest[i3];
      const py = rest[i3 + 1];
      const pz = rest[i3 + 2];
      let bestIdx = 0;
      let bestD = 1e9;
      for (let s = 0; s < samples.length; s++) {
        const sp = samples[s];
        const dd =
          (px - sp.x) * (px - sp.x) + (py - sp.y) * (py - sp.y) + (pz - sp.z) * (pz - sp.z);
        if (dd < bestD) {
          bestD = dd;
          bestIdx = s;
        }
      }
      const t = bestIdx / (samples.length - 1);
      wElbow[i] = smoothstep(0.02, 0.34, t);
      wWrist[i] = smoothstep(0.76, 1.0, t);
    }
    return { mesh, rest, wElbow, wWrist };
  });
}

function deformArmList(
  skinList: ArmSkinItem[],
  elbowAnchor: THREE.Vector3,
  elbowQ: THREE.Quaternion,
  wristAnchor: THREE.Vector3,
  wristQ: THREE.Quaternion,
  tailFlutter: number
): void {
  for (let si = 0; si < skinList.length; si++) {
    const item = skinList[si];
    const pAttr = item.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pAttr.array as Float32Array;
    const rest = item.rest;
    const wE = item.wElbow;
    const wW = item.wWrist;
    const isTail = tailFlutter !== 0.0 && si === skinList.length - 1;
    for (let i = 0; i < pAttr.count; i++) {
      const i3 = i * 3;
      _armV.set(rest[i3], rest[i3 + 1], rest[i3 + 2]);
      const ww = wW[i];
      if (ww > 0.001) {
        _armQ.copy(_tmpId).slerp(wristQ, ww);
        _armV.sub(wristAnchor).applyQuaternion(_armQ).add(wristAnchor);
      }
      const we = wE[i];
      if (we > 0.001) {
        _armQ.copy(_tmpId).slerp(elbowQ, we);
        _armV.sub(elbowAnchor).applyQuaternion(_armQ).add(elbowAnchor);
      }
      if (isTail) {
        const tip = smoothstep(0.84, 0.71, rest[i3 + 1]);
        _armV.z += tailFlutter * tip;
        _armV.x -= Math.abs(tailFlutter) * tip * 0.28;
      }
      arr[i3] = _armV.x;
      arr[i3 + 1] = _armV.y;
      arr[i3 + 2] = _armV.z;
    }
    pAttr.needsUpdate = true;
    item.mesh.geometry.computeVertexNormals();
  }
}

function applySkirtDeform(rx: number, ry: number, rz: number, st: SkirtState, out: Vec3Like): void {
  if (ry >= 1.17) {
    _skV
      .set(rx - SPINE_PIVOT.x, ry - SPINE_PIVOT.y, rz - SPINE_PIVOT.z)
      .applyQuaternion(st.spineQ);
    _skV.x += SPINE_PIVOT.x - PELVIS_PIVOT.x;
    _skV.y += SPINE_PIVOT.y + st.spineY - PELVIS_PIVOT.y;
    _skV.z += SPINE_PIVOT.z - PELVIS_PIVOT.z;
    _skV.applyQuaternion(st.pelvisQ);
    out.x = _skV.x + PELVIS_PIVOT.x;
    out.y = _skV.y + PELVIS_PIVOT.y;
    out.z = _skV.z + PELVIS_PIVOT.z;
  } else if (ry > 1.045) {
    const sw = smoothstep(1.045, 1.17, ry);
    _skQ.copy(_tmpId).slerp(st.spineQ, sw);
    _skV.set(rx - SPINE_PIVOT.x, ry - SPINE_PIVOT.y, rz - SPINE_PIVOT.z).applyQuaternion(_skQ);
    _skV.x += SPINE_PIVOT.x - PELVIS_PIVOT.x;
    _skV.y += SPINE_PIVOT.y + st.spineY * sw - PELVIS_PIVOT.y;
    _skV.z += SPINE_PIVOT.z - PELVIS_PIVOT.z;
    _skV.applyQuaternion(st.pelvisQ);
    out.x = _skV.x + PELVIS_PIVOT.x;
    out.y = _skV.y + PELVIS_PIVOT.y;
    out.z = _skV.z + PELVIS_PIVOT.z;
  } else if (ry >= 1.01) {
    _skV
      .set(rx - PELVIS_PIVOT.x, ry - PELVIS_PIVOT.y, rz - PELVIS_PIVOT.z)
      .applyQuaternion(st.pelvisQ);
    out.x = _skV.x + PELVIS_PIVOT.x;
    out.y = _skV.y + PELVIS_PIVOT.y;
    out.z = _skV.z + PELVIS_PIVOT.z;
  } else {
    const pw = smoothstep(0.3, 1.01, ry);
    if (pw > 0.001) {
      _skQ.copy(_tmpId).slerp(st.pelvisQ, pw);
      _skV
        .set(rx - PELVIS_PIVOT.x, ry - PELVIS_PIVOT.y, rz - PELVIS_PIVOT.z)
        .applyQuaternion(_skQ);
      _skV.x += PELVIS_PIVOT.x;
      _skV.y += PELVIS_PIVOT.y;
      _skV.z += PELVIS_PIVOT.z;
    } else {
      _skV.set(rx, ry, rz);
    }
    const beltFade = smoothstep(1.01, 0.88, ry);
    const kneeEnvR = Math.exp(-Math.pow((ry - st.kneeRY) / 0.25, 2.0));
    const kneeEnvL = Math.exp(-Math.pow((ry - st.kneeLY) / 0.25, 2.0));
    const hemEnv = safePow(smoothstep(0.84, 0.05, ry), 1.32) * beltFade;
    const rMask = smoothstep(0.06, -0.17, rx);
    const lMask = smoothstep(-0.06, 0.17, rx);
    const frontMask = smoothstep(-0.06, 0.18, rz);
    const backMask = smoothstep(0.06, -0.18, rz);

    const pushFR = rMask * frontMask * (st.rLegKneeZ * 0.95 * kneeEnvR + st.rLegFwd * 0.88 * hemEnv);
    const pushFL = lMask * frontMask * (st.lLegKneeZ * 0.95 * kneeEnvL + st.lLegFwd * 0.88 * hemEnv);
    const pushBR = rMask * backMask * (st.rLegBack * (0.42 * kneeEnvR + 0.65 * hemEnv));
    const pushBL = lMask * backMask * (st.lLegBack * (0.42 * kneeEnvL + 0.65 * hemEnv));

    const midBand = smoothstep(0.24, 0.0, Math.abs(rx));
    const midEnv = Math.max(kneeEnvR, kneeEnvL) * beltFade;
    const rad = Math.hypot(rx, rz) || 1.0;
    const theta = Math.atan2(rx, rz);
    const wave =
      Math.sin(theta * 5.0 - st.p + ry * 7.2) * 0.66 +
      Math.sin(theta * 9.0 + st.p * 2.0 - ry * 10.5) * 0.34;
    const rDisp = (st.skirtFlare + wave * st.rippleGain) * hemEnv;

    out.x = _skV.x - rx * 0.24 * st.legSplit * midEnv * midBand + (rx / rad) * rDisp + st.skirtLagX * hemEnv;
    out.y = _skV.y + (pushFR + pushFL) * 0.12;
    out.z =
      _skV.z +
      (pushFR + pushFL) -
      (pushBR + pushBL) +
      (rz / rad) * rDisp +
      st.skirtLagZ * hemEnv;
  }
}

function evalLiveSkirtSurfaceAt(
  px: number,
  py: number,
  pz: number,
  st: SkirtState,
  outP: Vec3Like,
  outN?: Vec3Like
): void {
  let th = Math.atan2(px, pz);
  const ry = clamp(py, 0.06, 1.028);
  evalBeltSurfacePoint(th, ry, _cBase);
  applySkirtDeform(_cBase.x, _cBase.y, _cBase.z, st, _cPC);
  let err = Math.atan2(px, pz) - Math.atan2(_cPC.x, _cPC.z);
  if (err > Math.PI) err -= Math.PI * 2.0;
  if (err < -Math.PI) err += Math.PI * 2.0;
  th += err * 0.88;

  evalBeltSurfacePoint(th, ry, _cBase);
  applySkirtDeform(_cBase.x, _cBase.y, _cBase.z, st, outP);
  const rO = Math.hypot(outP.x, outP.z) || 1.0;
  outP.x += (outP.x / rO) * 0.003;
  outP.z += (outP.z / rO) * 0.003;

  evalBeltSurfacePoint(th + 0.035, ry, _cBase);
  applySkirtDeform(_cBase.x, _cBase.y, _cBase.z, st, _cPT);
  evalBeltSurfacePoint(th, clamp(ry + 0.035, 0.05, 1.028), _cBase);
  applySkirtDeform(_cBase.x, _cBase.y, _cBase.z, st, _cPY);

  const t1x = _cPT.x - outP.x;
  const t1y = _cPT.y - outP.y;
  const t1z = _cPT.z - outP.z;
  const t2x = _cPY.x - outP.x;
  const t2y = _cPY.y - outP.y;
  const t2z = _cPY.z - outP.z;
  let nx = t1y * t2z - t1z * t2y;
  let ny = t1z * t2x - t1x * t2z;
  let nz = t1x * t2y - t1y * t2x;
  const nL = Math.hypot(nx, ny, nz) || 1.0;
  nx /= nL;
  ny /= nL;
  nz /= nL;
  if (nx * outP.x + nz * outP.z < 0.0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  if (outN) {
    outN.x = nx;
    outN.y = ny;
    outN.z = nz;
  }
}

function collideNodeWithSkirt(
  nd: VerletNode,
  clearance: number,
  st: SkirtState,
  friction?: number
): void {
  if (nd.y < 0.06) nd.y = 0.06;
  if (nd.y > 1.025) return;
  evalLiveSkirtSurfaceAt(nd.x, nd.y, nd.z, st, _colP, _colN);
  const dx = nd.x - _colP.x;
  const dy = nd.y - _colP.y;
  const dz = nd.z - _colP.z;
  const sd = dx * _colN.x + dy * _colN.y + dz * _colN.z;
  if (sd < clearance) {
    const push = clearance - sd;
    nd.x += _colN.x * push;
    nd.y += _colN.y * push;
    nd.z += _colN.z * push;
    let vx = nd.x - nd.px;
    let vy = nd.y - nd.py;
    let vz = nd.z - nd.pz;
    const vn = vx * _colN.x + vy * _colN.y + vz * _colN.z;
    if (vn < 0.0) {
      vx -= _colN.x * vn;
      vy -= _colN.y * vn;
      vz -= _colN.z * vn;
    }
    const fr = friction !== undefined ? friction : 0.72;
    nd.px = nd.x - vx * fr;
    nd.py = nd.y - vy * fr;
    nd.pz = nd.z - vz * fr;
  }
}

function softPushFromCapsule(
  px: number,
  py: number,
  pz: number,
  A: THREE.Vector3,
  B: THREE.Vector3,
  rStart: number,
  rEnd: number,
  clearance: number,
  eps: number,
  outD: Vec3Like
): number {
  const abx = B.x - A.x;
  const aby = B.y - A.y;
  const abz = B.z - A.z;
  const ab2 = abx * abx + aby * aby + abz * abz || 1e-6;
  const t = clamp(((px - A.x) * abx + (py - A.y) * aby + (pz - A.z) * abz) / ab2, 0.0, 1.0);
  const cx = A.x + abx * t;
  const cy = A.y + aby * t;
  const cz = A.z + abz * t;
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  const d = Math.hypot(dx, dy, dz) || 1e-5;
  const nx = dx / d;
  const ny = dy / d;
  const nz = dz / d;
  const rLen = Math.hypot(px, pz) || 1.0;
  const outCos = (nx * px + nz * pz) / rLen;
  if (outCos <= 0.0) return 0.0;
  const outMask = smoothstep(0.0, 0.42, outCos);
  const pen = lerp(rStart, rEnd, t) + clearance - d;
  if (pen <= -0.055) return 0.0;
  const soft =
    0.5 * (pen + Math.sqrt(pen * pen + eps * eps)) * smoothstep(-0.055, -0.008, pen) * outMask;
  outD.x += nx * soft;
  outD.y += ny * soft * 0.45 + soft * 0.14;
  outD.z += nz * soft;
  return soft;
}

function evalCapeDeformPoint(
  crx: number,
  cry: number,
  crz: number,
  st: CapeState,
  out: Vec3Like,
  suppressFine: boolean
): void {
  const freeW = safePow(smoothstep(1.442, 1.185, cry), 1.24);
  const midShoulderW = smoothstep(1.442, 1.32, cry) * smoothstep(1.135, 1.245, cry);
  const cRad = Math.hypot(crx, crz) || 1.0;
  const cTh = Math.atan2(crx, crz);
  const rSide = smoothstep(-0.03, -0.22, crx);
  const lSide = smoothstep(0.03, 0.22, crx);
  const shTrackX = (rSide * st.rShDx + lSide * st.lShDx) * midShoulderW;
  const shTrackY = (rSide * st.rShDy + lSide * st.lShDy) * midShoulderW;
  const shTrackZ = (rSide * st.rShDz + lSide * st.lShDz) * midShoulderW;
  const chestMask = Math.max(0.0, crz / cRad);
  const backMask = Math.max(0.0, -crz / cRad);
  const breathExp =
    Math.sin(smoothstep(1.16, 1.44, cry) * Math.PI) *
    st.breathIn *
    (0.0052 * chestMask + 0.0036 * backMask + 0.0028);

  let px = crx + (crx / cRad) * breathExp + shTrackX;
  let py = cry + breathExp * 0.35 + shTrackY + st.capeBounce * freeW;
  let pz = crz + (crz / cRad) * breathExp + shTrackZ;

  _cPush.x = 0;
  _cPush.y = 0;
  _cPush.z = 0;
  const pR1 = softPushFromCapsule(px, py, pz, st.rTop, st.rMid, 0.062, 0.07, 0.012, 0.022, _cPush);
  const pR2 = softPushFromCapsule(px, py, pz, st.rMid, st.rCuff, 0.07, 0.088, 0.012, 0.022, _cPush);
  const pL1 = softPushFromCapsule(px, py, pz, st.lTop, st.lMid, 0.062, 0.07, 0.012, 0.022, _cPush);
  const pL2 = softPushFromCapsule(px, py, pz, st.lMid, st.lCuff, 0.07, 0.088, 0.012, 0.022, _cPush);
  const collarLock = smoothstep(1.438, 1.385, cry);
  px += _cPush.x * collarLock;
  py += _cPush.y * collarLock;
  pz += _cPush.z * collarLock;

  const wrinkleAmp = suppressFine ? 0.22 : 1.0;
  const rStrain = (Math.abs(st.rArmSw) * 0.72 + (pR1 + pR2) * 14.0) * rSide;
  const lStrain = (Math.abs(st.lArmSw) * 0.65 + (pL1 + pL2) * 14.0) * lSide;
  const diagR =
    Math.sin((cry - 1.34) * 58.0 + crz * 32.0) *
    Math.exp(-Math.pow((cry - 1.28) / 0.1, 2.0)) *
    0.0024 *
    rStrain;
  const diagL =
    Math.sin((cry - 1.34) * 58.0 - crz * 32.0) *
    Math.exp(-Math.pow((cry - 1.28) / 0.1, 2.0)) *
    0.002 *
    lStrain;
  const cWave =
    (Math.sin(cTh * 6.0 - st.p * 1.3 + st.t * 0.85) * 0.0024 +
      st.footImpact * 0.004 * Math.sin(cTh * 7.0 + cry * 16.0)) *
    freeW;
  const radFine = (diagR + diagL + cWave) * wrinkleAmp;

  const hemLagX = st.capeLagX + rSide * st.capeRightLag - lSide * st.capeLeftLag;
  const zLagSafe = crz < -0.04 ? Math.min(0.003, st.capeLagZ) : st.capeLagZ;
  out.x = px + (crx / cRad) * radFine + hemLagX * freeW;
  out.y = py;
  out.z = pz + (crz / cRad) * radFine + zLagSafe * freeW;
}

function mapSleevePoint(
  src: THREE.Vector3,
  v: number,
  anchor: THREE.Vector3,
  shQuat: THREE.Quaternion,
  dx: number,
  dy: number,
  dz: number,
  dst: THREE.Vector3
): void {
  const sw = lerp(0.18, 1.0, smoothstep(0.0, 0.72, v));
  _slQ.copy(_tmpId).slerp(shQuat, sw);
  dst.copy(src).sub(anchor).applyQuaternion(_slQ);
  dst.x += anchor.x + dx * sw;
  dst.y += anchor.y + dy * sw;
  dst.z += anchor.z + dz * sw;
}

function deformSleeve(
  sleeve: SleeveResult,
  anchor: THREE.Vector3,
  shPivotPos: THREE.Vector3,
  shQuat: THREE.Quaternion,
  cuffLag: number,
  elbowSide: number,
  isRight: boolean,
  capeState: CapeState
): void {
  const posAttr = sleeve.mesh.geometry.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const rest = sleeve.rest;
  const vw = sleeve.vWeights;
  const ths = sleeve.thetas;
  const dx = shPivotPos.x - anchor.x;
  const dy = shPivotPos.y - anchor.y;
  const dz = shPivotPos.z - anchor.z;
  for (let i = 0; i < posAttr.count; i++) {
    const i3 = i * 3;
    const v = vw[i];
    const sw = lerp(0.18, 1.0, smoothstep(0.0, 0.72, v));
    _slQ.copy(_tmpId).slerp(shQuat, sw);
    _slV
      .set(rest[i3] - anchor.x, rest[i3 + 1] - anchor.y, rest[i3 + 2] - anchor.z)
      .applyQuaternion(_slQ);
    _slV.x += anchor.x + dx * sw;
    _slV.y += anchor.y + dy * sw;
    _slV.z += anchor.z + dz * sw;
    const innerMask = isRight
      ? smoothstep(0.0, 0.08, rest[i3] + 0.19)
      : smoothstep(0.0, -0.08, rest[i3] - 0.19);
    _slV.x += elbowSide * innerMask * smoothstep(0.55, 0.05, v) * 0.01;
    const cEnv = smoothstep(0.58, 1.0, v);
    _slV.z += cuffLag * cEnv * (0.65 + 0.35 * Math.sin(ths[i] * 2.0));
    _slV.y += Math.abs(cuffLag) * cEnv * 0.18;
    arr[i3] = _slV.x;
    arr[i3 + 1] = _slV.y;
    arr[i3 + 2] = _slV.z;
  }
  posAttr.needsUpdate = true;
  sleeve.mesh.geometry.computeVertexNormals();
  weldSeamNormals(sleeve.mesh.geometry, sleeve.rSegs, sleeve.tSegs);

  const outTop = isRight ? capeState.rTop : capeState.lTop;
  const outMid = isRight ? capeState.rMid : capeState.lMid;
  const outCuff = isRight ? capeState.rCuff : capeState.lCuff;
  mapSleevePoint(sleeve.ptTop, 0.02, anchor, shQuat, dx, dy, dz, outTop);
  mapSleevePoint(sleeve.ptMid, 0.5, anchor, shQuat, dx, dy, dz, outMid);
  mapSleevePoint(sleeve.ptCuff, 0.96, anchor, shQuat, dx, dy, dz, outCuff);
  outCuff.z += cuffLag * 0.65;
  _tmpV.copy(outCuff).sub(outMid).normalize();
  sleeve.darkPlug.position.copy(outCuff);
  sleeve.darkPlug.quaternion.setFromUnitVectors(_tmpZ, _tmpV);
}

function drapeSingleRope(
  chain: VerletChain,
  restAnchor: THREE.Vector3,
  outX: number,
  outZ: number,
  st: SkirtState
): void {
  _ancV.copy(restAnchor).sub(PELVIS_PIVOT).applyQuaternion(st.pelvisQ).add(PELVIS_PIVOT);
  const nodes = chain.nodes;
  nodes[0].x = nodes[0].px = _ancV.x;
  nodes[0].y = nodes[0].py = _ancV.y;
  nodes[0].z = nodes[0].pz = _ancV.z;
  for (let i = 1; i < nodes.length; i++) {
    const nd = nodes[i];
    const pr = nodes[i - 1];
    nd.x = pr.x + outX * 0.015;
    nd.y = pr.y - chain.segLens[i - 1];
    nd.z = pr.z + outZ * 0.015;
    collideNodeWithSkirt(nd, nd.r, st, 0.0);
    nd.px = nd.x;
    nd.py = nd.y;
    nd.pz = nd.z;
  }
  for (let it = 0; it < 20; it++) {
    for (let k = 0; k < nodes.length - 1; k++) {
      const a = nodes[k];
      const b = nodes[k + 1];
      const sl = chain.segLens[k];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dy, dz) || 1e-5;
      const diff = (d - sl) / d;
      if (k === 0) {
        b.x -= dx * diff;
        b.y -= dy * diff;
        b.z -= dz * diff;
      } else {
        a.x += dx * diff * 0.5;
        a.y += dy * diff * 0.5;
        a.z += dz * diff * 0.5;
        b.x -= dx * diff * 0.5;
        b.y -= dy * diff * 0.5;
        b.z -= dz * diff * 0.5;
      }
    }
    for (let c = 1; c < nodes.length; c++) collideNodeWithSkirt(nodes[c], nodes[c].r, st, 0.0);
  }
  for (let z = 0; z < nodes.length; z++) {
    nodes[z].px = nodes[z].x;
    nodes[z].py = nodes[z].y;
    nodes[z].pz = nodes[z].z;
  }
}

function integrateRopeChain(
  chain: VerletChain,
  anchorWL: THREE.Vector3,
  drag: number,
  accX: number,
  accY: number,
  accZ: number,
  windX: number,
  windZ: number,
  sdt: number,
  st: SkirtState,
  kickRightLeg: boolean
): void {
  const nodes = chain.nodes;
  const nLen = nodes.length;
  nodes[0].x = nodes[0].px = anchorWL.x;
  nodes[0].y = nodes[0].py = anchorWL.y;
  nodes[0].z = nodes[0].pz = anchorWL.z;
  const dt2 = sdt * sdt;
  for (let i = 1; i < nLen; i++) {
    const nd = nodes[i];
    const vx = clamp((nd.x - nd.px) * drag, -0.025, 0.025);
    const vy = clamp((nd.y - nd.py) * drag, -0.025, 0.025);
    const vz = clamp((nd.z - nd.pz) * drag, -0.025, 0.025);
    nd.px = nd.x;
    nd.py = nd.y;
    nd.pz = nd.z;
    nd.x += vx + (windX - accX) * dt2;
    nd.y += vy + (-9.81 - accY) * dt2;
    nd.z += vz + (windZ - accZ) * dt2;
    if (kickRightLeg && nd.y < 0.92 && nd.z > 0.04 && nd.x < 0.12) {
      const kick = (st.rLegFwd * 0.55 + st.rLegKneeZ * 0.85) * smoothstep(0.95, 0.5, nd.y);
      if (kick > 0.001) nd.z += kick * 0.015;
    }
  }
  for (let iter = 0; iter < 4; iter++) {
    for (let k = 0; k < nLen - 1; k++) {
      const a = nodes[k];
      const b = nodes[k + 1];
      const sl = chain.segLens[k];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dy, dz) || 1e-5;
      const diff = (d - sl) / d;
      if (k === 0) {
        b.x -= dx * diff;
        b.y -= dy * diff;
        b.z -= dz * diff;
      } else {
        a.x += dx * diff * 0.45;
        a.y += dy * diff * 0.45;
        a.z += dz * diff * 0.45;
        b.x -= dx * diff * 0.55;
        b.y -= dy * diff * 0.55;
        b.z -= dz * diff * 0.55;
      }
    }
    for (let c = 1; c < nLen; c++) collideNodeWithSkirt(nodes[c], nodes[c].r, st, 0.74);
    for (let m = 0; m < nLen - 1; m++) {
      const na = nodes[m];
      const nb = nodes[m + 1];
      const mr = Math.max(na.r, nb.r) * 0.92;
      _midPt.x = (na.x + nb.x) * 0.5;
      _midPt.y = (na.y + nb.y) * 0.5;
      _midPt.z = (na.z + nb.z) * 0.5;
      _midPt.px = _midPt.x;
      _midPt.py = _midPt.y;
      _midPt.pz = _midPt.z;
      const ox = _midPt.x;
      const oy = _midPt.y;
      const oz = _midPt.z;
      collideNodeWithSkirt(_midPt, mr, st, 0.85);
      const px = _midPt.x - ox;
      const py = _midPt.y - oy;
      const pz = _midPt.z - oz;
      if (px * px + py * py + pz * pz > 1e-8) {
        if (m > 0) {
          na.x += px * 0.5;
          na.y += py * 0.5;
          na.z += pz * 0.5;
        }
        nb.x += px * (m > 0 ? 0.5 : 1.0);
        nb.y += py * (m > 0 ? 0.5 : 1.0);
        nb.z += pz * (m > 0 ? 0.5 : 1.0);
      }
    }
  }
}

export function buildMonkCharacter(rosaryParent?: THREE.Object3D): MonkCharacter {
  const mats = createMonkMaterialPack();
  const extra: ExtraDisposables = { materials: [] };

  const monk = new THREE.Group();
  monk.name = 'MonjeSiniestro';

  const bootRight = createBoot(mats.leatherMat);
  bootRight.position.set(-0.105, 0.0, 0.0);
  const bootLeft = createBoot(mats.leatherMat);
  bootLeft.position.set(0.105, 0.0, 0.0);
  monk.add(bootRight);
  monk.add(bootLeft);

  const robeData = createRobeMesh(mats.robeMat, extra);
  const scapFront = createScapularPanel(0.0, mats.scapularMat);
  const scapBack = createScapularPanel(Math.PI, mats.scapularMat);
  monk.add(robeData.group);
  monk.add(scapFront.group);
  monk.add(scapBack.group);

  const pelvisPivot = new THREE.Group();
  pelvisPivot.position.copy(PELVIS_PIVOT);
  const pelvisOffset = new THREE.Group();
  pelvisOffset.position.copy(PELVIS_PIVOT).negate();
  pelvisPivot.add(pelvisOffset);
  monk.add(pelvisPivot);

  const cordRef = createCordAndTassels(mats.ropeMat, monk);
  pelvisOffset.add(cordRef.group);

  const upperBody = new THREE.Group();
  upperBody.position.copy(SPINE_PIVOT);
  const upperBodyOffset = new THREE.Group();
  upperBodyOffset.position.copy(SPINE_PIVOT).negate();
  upperBody.add(upperBodyOffset);
  pelvisOffset.add(upperBody);

  const capeData = createShoulderCape(mats.robeMat, extra);
  upperBodyOffset.add(capeData.group);

  const neckPivot = new THREE.Group();
  neckPivot.position.copy(NECK_PIVOT);
  const hoodOffset = new THREE.Group();
  hoodOffset.position.copy(NECK_PIVOT).negate();
  neckPivot.add(hoodOffset);
  const hood = createShroudedMonkHood(mats.hoodMat);
  hoodOffset.add(hood.group);
  upperBodyOffset.add(neckPivot);

  const occultRef = createOccultDecorations(monk, upperBodyOffset, pelvisOffset, mats);

  /* Brazo derecho (-X): vendado, colgando relajado */
  const rightShoulderPivot = new THREE.Group();
  rightShoulderPivot.position.copy(RIGHT_SHOULDER_ANCHOR);
  const rightArmOffset = new THREE.Group();
  rightArmOffset.position.copy(RIGHT_SHOULDER_ANCHOR).negate();
  rightShoulderPivot.add(rightArmOffset);
  upperBodyOffset.add(rightShoulderPivot);

  const rightSleeveCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.165, 1.31, 0.006),
    new THREE.Vector3(-0.215, 1.22, 0.012),
    new THREE.Vector3(-0.24, 1.115, 0.018),
  ]);
  const rightSleeve = createRolledSleeve(rightSleeveCurve, mats.robeMat, extra);
  upperBodyOffset.add(rightSleeve.group);

  const rightArmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, 1.185, 0.014),
    new THREE.Vector3(-0.24, 1.088, 0.018),
    new THREE.Vector3(-0.252, 0.968, 0.056),
    new THREE.Vector3(-0.26, 0.858, 0.098),
  ]);
  const rHandBuilt = buildContinuousArmAndHand(
    rightArmCurve,
    false,
    mats.skinMat,
    mats.nailMat,
    mats.bandageMat,
    true,
    extra
  );
  rightArmOffset.add(rHandBuilt.root);

  const rMeshesToSkin: THREE.Mesh[] = [rHandBuilt.forearmMesh, ...rHandBuilt.bandageMeshes];
  if (rHandBuilt.bandageTailMesh) rMeshesToSkin.push(rHandBuilt.bandageTailMesh);
  const rArmSkinList = createArmSkinList(rMeshesToSkin, rightArmCurve);

  /* Brazo izquierdo (+X): sosteniendo rosario gótico */
  const leftShoulderPivot = new THREE.Group();
  leftShoulderPivot.position.copy(LEFT_SHOULDER_ANCHOR);
  const leftArmOffset = new THREE.Group();
  leftArmOffset.position.copy(LEFT_SHOULDER_ANCHOR).negate();
  leftShoulderPivot.add(leftArmOffset);
  upperBodyOffset.add(leftShoulderPivot);

  const leftSleeveCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.165, 1.31, 0.006),
    new THREE.Vector3(0.212, 1.225, 0.026),
    new THREE.Vector3(0.232, 1.132, 0.052),
  ]);
  const leftSleeve = createRolledSleeve(leftSleeveCurve, mats.robeMat, extra);
  upperBodyOffset.add(leftSleeve.group);

  const leftArmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.222, 1.185, 0.038),
    new THREE.Vector3(0.234, 1.088, 0.068),
    new THREE.Vector3(0.205, 1.068, 0.175),
    new THREE.Vector3(0.155, 1.062, 0.265),
  ]);
  const lHandBuilt = buildContinuousArmAndHand(
    leftArmCurve,
    true,
    mats.skinMat,
    mats.nailMat,
    mats.bandageMat,
    false,
    extra
  );
  leftArmOffset.add(lHandBuilt.root);
  const lArmSkinList = createArmSkinList([lHandBuilt.forearmMesh], leftArmCurve);

  const rosary = createGothicRosary(mats.rosaryIronMat, mats.beadMat);
  const rosarySpace = rosaryParent ?? monk;
  rosarySpace.add(rosary.topPivot);

  const robeDeformList: DeformRec[] = [
    createDeformRec(robeData.outerMesh, true),
    createDeformRec(robeData.liningMesh, false),
    createDeformRec(robeData.rimMesh, false),
    createDeformRec(scapFront.mesh, true),
    createDeformRec(scapBack.mesh, true),
    createDeformRec(occultRef.scapFrontTrim, false),
    createDeformRec(occultRef.scapBackTrim, false),
    createDeformRec(occultRef.hemTrimMesh, false),
  ];
  const hoodDeformRec = createDeformRec(hood.mesh, true);

  const anim: MonkAnimState = {
    walkBlend: 0.0,
    gaitPhase: 0.0,
    prevSin: 0.0,
    prevPelvisX: 0.0,
    prevPelvisY: 0.0,
    prevPelvisZ: 0.0,
    prevVelX: 0.0,
    prevVelY: 0.0,
    prevVelZ: 0.0,
    footImpact: 0.0,
    lastHoodLagX: 999.0,
    lastHoodLagZ: 999.0,
    skirtLagX: { x: 0, v: 0 },
    skirtLagZ: { x: 0, v: 0 },
    skirtFlare: { x: 0, v: 0 },
    capeLagX: { x: 0, v: 0 },
    capeLagZ: { x: 0, v: 0 },
    capeRightLag: { x: 0, v: 0 },
    capeLeftLag: { x: 0, v: 0 },
    capeBounce: { x: 0, v: 0 },
    hoodLagX: { x: 0, v: 0 },
    hoodLagZ: { x: 0, v: 0 },
    rosTopX: { x: 0, v: 0 },
    rosTopZ: { x: 0, v: 0 },
    rosBotX: { x: 0, v: 0 },
    rosBotZ: { x: 0, v: 0 },
    rWristLag: { x: 0, v: 0 },
    lWristLag: { x: 0, v: 0 },
    rCuffLag: { x: 0, v: 0 },
    lCuffLag: { x: 0, v: 0 },
    headYaw: { x: 0, v: 0 },
    headPitch: { x: 0, v: 0 },
    headRoll: { x: 0, v: 0 },
    leanImpulse: { x: 0, v: 0 },
  };

  const skirtState: SkirtState = {
    pelvisQ: new THREE.Quaternion(),
    spineQ: new THREE.Quaternion(),
    spineY: 0,
    p: 0,
    wb: 0,
    kneeRX: -0.105,
    kneeRY: 0.5,
    kneeRZ: 0.04,
    kneeLX: 0.105,
    kneeLY: 0.5,
    kneeLZ: 0.04,
    rLegKneeZ: 0,
    lLegKneeZ: 0,
    rLegFwd: 0,
    rLegBack: 0,
    lLegFwd: 0,
    lLegBack: 0,
    legSplit: 0,
    skirtFlare: 0,
    rippleGain: 0,
    skirtLagX: 0,
    skirtLagZ: 0,
  };

  const capeState: CapeState = {
    breathIn: 0,
    p: 0,
    t: 0,
    wb: 0,
    footImpact: 0,
    rArmSw: 0,
    lArmSw: 0,
    capeLagX: 0,
    capeLagZ: 0,
    capeRightLag: 0,
    capeLeftLag: 0,
    capeBounce: 0,
    spineRz: 0,
    rShDx: 0,
    rShDy: 0,
    rShDz: 0,
    lShDx: 0,
    lShDy: 0,
    lShDz: 0,
    rTop: new THREE.Vector3(),
    rMid: new THREE.Vector3(),
    rCuff: new THREE.Vector3(),
    lTop: new THREE.Vector3(),
    lMid: new THREE.Vector3(),
    lCuff: new THREE.Vector3(),
  };

  skirtState.pelvisQ.identity();
  skirtState.spineQ.identity();
  for (let i = 0; i < cordRef.tails.length; i++) {
    const tr = cordRef.tails[i];
    drapeSingleRope(tr.chain, tr.restAnchor, 0.0, 0.65, skirtState);
  }
  for (let i = 0; i < occultRef.relics.length; i++) {
    const rel = occultRef.relics[i];
    drapeSingleRope(rel.chain, rel.restAnchor, rel.outward.x, rel.outward.z, skirtState);
  }

  const dispose = (): void => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposeObject = (obj: THREE.Object3D): void => {
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
      });
    };
    disposeObject(monk);
    disposeObject(rosary.topPivot);
    for (let i = 0; i < extra.materials.length; i++) extra.materials[i].dispose();
    mats.dispose();
  };

  return {
    monk,
    bootRight,
    bootLeft,
    pelvisPivot,
    upperBody,
    neckPivot,
    hoodDeformRec,
    capeData,
    cordRef,
    occultRef,
    rightShoulderPivot,
    leftShoulderPivot,
    rightSleeve,
    leftSleeve,
    rHandBuilt,
    lHandBuilt,
    rArmSkinList,
    lArmSkinList,
    robeDeformList,
    rosary,
    rosarySpace,
    anim,
    skirtState,
    capeState,
    mats,
    extra,
    dispose,
  };
}

export function updateMonkCharacter(character: MonkCharacter, input: MonkUpdateInput): void {
  const {
    monk,
    bootRight,
    bootLeft,
    pelvisPivot,
    upperBody,
    neckPivot,
    hoodDeformRec,
    capeData,
    cordRef,
    occultRef,
    rightShoulderPivot,
    leftShoulderPivot,
    rightSleeve,
    leftSleeve,
    rHandBuilt,
    lHandBuilt,
    rArmSkinList,
    lArmSkinList,
    robeDeformList,
    rosary,
    rosarySpace,
    anim,
    skirtState,
    capeState,
  } = character;

  const dt = Math.min(0.05, Math.max(0.001, input.dt));
  const t = input.time;
  const targetWB = clamp(input.targetWalkBlend, 0.0, 1.0);
  const rateScale = input.gaitRateScale ?? 1.0;

  anim.walkBlend = lerp(anim.walkBlend, targetWB, 1.0 - Math.exp(-dt * 4.5));
  const wb = anim.walkBlend;
  const idleW = 1.0 - wb;

  if (wb > 0.001) {
    anim.gaitPhase += dt * (2.0 * Math.PI * 0.88) * (0.35 + 0.65 * wb) * rateScale;
  }
  const p = anim.gaitPhase;

  const curSin = Math.sin(p);
  if (wb > 0.25 && ((anim.prevSin < 0 && curSin >= 0) || (anim.prevSin > 0 && curSin <= 0))) {
    anim.footImpact = Math.max(anim.footImpact, 0.82 * wb);
  }
  anim.prevSin = curSin;
  anim.footImpact *= Math.exp(-dt * 9.5);

  /* --- 1. MARCHA, PELVIS, COLUMNA Y RESPIRACIÓN --- */
  const breathPhase = Math.sin(t * 1.15);
  const breathIn = breathPhase * 0.5 + 0.5;
  const gaitR = evalLegGait(p, 0.205 * wb);
  const gaitL = evalLegGait(p + Math.PI, 0.205 * wb);
  const rFootZ = gaitR.z;
  const lFootZ = gaitL.z;

  const comX = Math.sin(t * 0.48) * 0.008 * idleW + Math.sin(p) * 0.022 * wb;
  const comY =
    Math.sin(t * 1.15) * 0.004 * idleW +
    Math.abs(Math.sin(p)) * 0.028 * wb -
    0.01 * anim.footImpact;
  const comZ = Math.cos(t * 0.36) * 0.004 * idleW + Math.sin(2.0 * p) * 0.01 * wb;

  const extVelX = input.localVelX ?? 0.0;
  const extVelZ = input.localVelZ ?? 0.0;
  const pVelX = (comX - anim.prevPelvisX) / dt;
  const pVelY = (comY - anim.prevPelvisY) / dt;
  const pVelZ = (comZ - anim.prevPelvisZ) / dt;
  const pAccX = clamp((pVelX - anim.prevVelX) / dt, -6.0, 6.0);
  const pAccY = clamp((pVelY - anim.prevVelY) / dt, -6.0, 6.0);
  const pAccZ = clamp((pVelZ - anim.prevVelZ) / dt, -6.0, 6.0);
  anim.prevVelX = pVelX;
  anim.prevVelY = pVelY;
  anim.prevVelZ = pVelZ;
  anim.prevPelvisX = comX;
  anim.prevPelvisY = comY;
  anim.prevPelvisZ = comZ;

  monk.position.set(comX, comY, comZ);

  bootRight.position.set(-0.105, Math.max(0.0, gaitR.y - comY), rFootZ);
  bootRight.rotation.x = gaitR.pitch;
  bootLeft.position.set(0.105, Math.max(0.0, gaitL.y - comY), lFootZ);
  bootLeft.rotation.x = gaitL.pitch;

  solveKneeIK(-0.105, 0.94, 0.0, -0.105, bootRight.position.y + 0.09, rFootZ, 0.45, 0.44, _tmpKneeR);
  solveKneeIK(0.105, 0.94, 0.0, 0.105, bootLeft.position.y + 0.09, lFootZ, 0.45, 0.44, _tmpKneeL);

  const pelvisRx = 0.012 * breathIn * idleW + 0.036 * wb + Math.sin(2.0 * p) * 0.014 * wb;
  const pelvisRy = Math.sin(t * 0.42) * 0.018 * idleW + Math.cos(p) * 0.088 * wb;
  const pelvisRz = Math.sin(p) * 0.036 * wb;
  _tmpEul.set(pelvisRx, pelvisRy, pelvisRz);
  _tmpPelvisQ.setFromEuler(_tmpEul);
  pelvisPivot.quaternion.copy(_tmpPelvisQ);

  const leanTarget = 0.05 * wb + 0.025 * anim.footImpact;
  const spineRx =
    stepSpring1D(anim.leanImpulse, leanTarget, 26.0, 5.2, dt) + 0.022 * breathPhase * idleW;
  const spineRy = -pelvisRy * 1.15 + Math.sin(t * 0.34) * 0.014 * idleW;
  const spineRz = -pelvisRz * 0.72 + Math.cos(t * 0.48) * 0.008 * idleW;
  const spineY = breathIn * 0.006 * idleW + Math.sin(2.0 * p) * 0.004 * wb;
  _tmpEul.set(spineRx, spineRy, spineRz);
  _tmpSpineQ.setFromEuler(_tmpEul);
  upperBody.position.set(SPINE_PIVOT.x, SPINE_PIVOT.y + spineY, SPINE_PIVOT.z);
  upperBody.quaternion.copy(_tmpSpineQ);

  /* --- 2. CABEZA SINIESTRA --- */
  const hYawT =
    -spineRy * 0.45 + Math.sin(t * 0.41) * 0.08 * idleW + Math.sin(t * 0.93) * 0.03 * idleW;
  const hPitchT =
    0.055 * idleW +
    0.075 * wb +
    Math.sin(t * 0.58) * 0.025 * idleW +
    (input.lookPitchOffset ?? 0.0);
  const hRollT = Math.sin(t * 0.33) * 0.042 * idleW - spineRz * 0.45;
  neckPivot.rotation.set(
    stepSpring1D(anim.headPitch, hPitchT, 18.0, 4.4, dt),
    stepSpring1D(anim.headYaw, hYawT, 16.0, 4.2, dt),
    stepSpring1D(anim.headRoll, hRollT, 16.0, 4.0, dt)
  );

  /* --- 3. HOMBROS, BRAZOS CONTINUOS, MANOS Y MANGAS --- */
  const castCharge = clamp(input.castCharge ?? 0, 0, 1);
  const castRelease = clamp(input.castRelease ?? 0, 0, 1);
  const castLift = castCharge * 1.48 - castRelease * 0.85;
  const castSpread = castCharge * 0.34 + castRelease * 0.14;
  if (castCharge > 0.01 || castRelease > 0.01) {
    neckPivot.rotation.x -= castCharge * 0.32 - castRelease * 0.22;
    upperBody.rotation.x -= castCharge * 0.16 - castRelease * 0.28;
  }

  const rArmSw = -Math.cos(p) * 0.24 * wb;
  rightShoulderPivot.position.set(
    RIGHT_SHOULDER_ANCHOR.x,
    RIGHT_SHOULDER_ANCHOR.y + breathIn * 0.005 + castCharge * 0.02,
    RIGHT_SHOULDER_ANCHOR.z
  );
  rightShoulderPivot.rotation.set(
    rArmSw + 0.02 * breathIn - castLift,
    0.04 * idleW,
    -0.025 * breathIn - 0.02 * Math.abs(rArmSw) - castSpread
  );

  const rElbowPitch = -0.06 * wb + Math.min(0.0, rArmSw) * 0.55 - 0.015 * breathIn;
  const rWristLagVal = stepSpring1D(
    anim.rWristLag,
    -rArmSw * 0.35 - anim.footImpact * 0.06,
    30.0,
    5.2,
    dt
  );
  const tailFlutter = Math.sin(t * 1.9) * 0.009 + Math.sin(p) * 0.024 * wb;
  _tmpEul.set(rElbowPitch, 0.0, 0.0);
  _tmpQ1.setFromEuler(_tmpEul);
  _tmpEul.set(rWristLagVal, 0.0, Math.sin(t * 0.8) * 0.012);
  _tmpQ2.setFromEuler(_tmpEul);
  deformArmList(rArmSkinList, RIGHT_ELBOW_ANCHOR, _tmpQ1, RIGHT_WRIST_ANCHOR, _tmpQ2, tailFlutter);
  rHandBuilt.hand.position
    .copy(rHandBuilt.restHandPos)
    .sub(RIGHT_ELBOW_ANCHOR)
    .applyQuaternion(_tmpQ1)
    .add(RIGHT_ELBOW_ANCHOR);
  rHandBuilt.hand.quaternion.copy(_tmpQ1).multiply(_tmpQ2).multiply(rHandBuilt.restHandQuat);

  leftShoulderPivot.position.set(
    LEFT_SHOULDER_ANCHOR.x,
    LEFT_SHOULDER_ANCHOR.y + breathIn * 0.005 + castCharge * 0.02,
    LEFT_SHOULDER_ANCHOR.z
  );
  leftShoulderPivot.rotation.set(
    -Math.cos(p) * 0.055 * wb + 0.015 * breathPhase * idleW - castLift * 0.92,
    -0.02,
    0.018 * breathIn + castSpread
  );

  const lElbowPitch =
    0.018 * breathIn * idleW + (-0.042 * Math.sin(2.0 * p - 0.35) + 0.025 * Math.cos(p)) * wb;
  const lWristLagVal = stepSpring1D(
    anim.lWristLag,
    -lElbowPitch * 0.32 - anim.footImpact * 0.025,
    36.0,
    5.8,
    dt
  );
  _tmpEul.set(lElbowPitch, 0.0, 0.0);
  _tmpQ1.setFromEuler(_tmpEul);
  _tmpEul.set(lWristLagVal, 0.0, Math.sin(t * 0.95) * 0.008 * idleW);
  _tmpQ2.setFromEuler(_tmpEul);
  deformArmList(lArmSkinList, LEFT_ELBOW_ANCHOR, _tmpQ1, LEFT_WRIST_ANCHOR, _tmpQ2, 0.0);
  lHandBuilt.hand.position
    .copy(lHandBuilt.restHandPos)
    .sub(LEFT_ELBOW_ANCHOR)
    .applyQuaternion(_tmpQ1)
    .add(LEFT_ELBOW_ANCHOR);
  lHandBuilt.hand.quaternion.copy(_tmpQ1).multiply(_tmpQ2).multiply(lHandBuilt.restHandQuat);

  const rCuffLagVal = stepSpring1D(
    anim.rCuffLag,
    -rArmSw * 0.022 + anim.footImpact * 0.008,
    34.0,
    5.4,
    dt
  );
  const lCuffLagVal = stepSpring1D(
    anim.lCuffLag,
    -Math.cos(p) * 0.01 * wb - anim.footImpact * 0.005,
    34.0,
    5.4,
    dt
  );
  deformSleeve(
    rightSleeve,
    RIGHT_SHOULDER_ANCHOR,
    rightShoulderPivot.position,
    rightShoulderPivot.quaternion,
    rCuffLagVal,
    -1.0,
    true,
    capeState
  );
  deformSleeve(
    leftSleeve,
    LEFT_SHOULDER_ANCHOR,
    leftShoulderPivot.position,
    leftShoulderPivot.quaternion,
    lCuffLagVal,
    1.0,
    false,
    capeState
  );

  /* --- 4. DINÁMICA DE TELAS (FALDA + ESCLAVINA + PENTAGRAMA + CAPUCHA) --- */
  const windX = Math.sin(t * 0.78) * 0.0055 + Math.sin(t * 1.92) * 0.0022;
  const windZ = Math.cos(t * 0.66) * 0.0055 + Math.sin(t * 1.72) * 0.0022;

  const worldDragX = clamp(-extVelX * 0.014, -0.045, 0.045);
  const worldDragZ = clamp(-extVelZ * 0.01, -0.032, 0.032);

  const skirtLagX = stepSpring1D(
    anim.skirtLagX,
    -pVelX * 0.16 + worldDragX + windX * (0.8 + wb * 0.8),
    24.0,
    4.4,
    dt
  );
  const skirtLagZ = stepSpring1D(
    anim.skirtLagZ,
    -0.026 * wb - pVelZ * 0.18 + worldDragZ + windZ * (0.8 + wb * 0.9),
    22.0,
    4.2,
    dt
  );
  const skirtFlare = stepSpring1D(
    anim.skirtFlare,
    0.016 * wb + anim.footImpact * 0.032 + castCharge * 0.068 + castRelease * 0.085,
    34.0,
    5.2,
    dt
  );

  const capeLagX = stepSpring1D(
    anim.capeLagX,
    -pVelX * 0.18 + worldDragX * 0.55 - spineRz * 0.1 + windX * 0.55,
    32.0,
    5.2,
    dt
  );
  const capeLagZ = stepSpring1D(
    anim.capeLagZ,
    -0.014 * wb - pVelZ * 0.14 + worldDragZ * 0.45 - Math.sin(2.0 * p) * 0.009 * wb + windZ * 0.45,
    30.0,
    5.0,
    dt
  );
  const capeRightLag = stepSpring1D(
    anim.capeRightLag,
    Math.abs(rArmSw) * 0.006 - rArmSw * 0.004,
    28.0,
    4.8,
    dt
  );
  const capeLeftLag = stepSpring1D(
    anim.capeLeftLag,
    Math.abs(Math.cos(p)) * 0.004 * wb,
    28.0,
    4.8,
    dt
  );
  const capeBounce = stepSpring1D(
    anim.capeBounce,
    -pVelY * 0.075 + anim.footImpact * 0.016,
    46.0,
    6.4,
    dt
  );

  const hoodLagX = stepSpring1D(
    anim.hoodLagX,
    -pVelX * 0.16 + worldDragX * 0.5 + windX * 1.05 - spineRz * 0.08,
    28.0,
    4.5,
    dt
  );
  const hoodLagZ = stepSpring1D(
    anim.hoodLagZ,
    -0.01 * wb + worldDragZ * 0.4 + Math.sin(2.0 * p - 0.5) * 0.011 * wb + windZ * 0.9,
    26.0,
    4.2,
    dt
  );

  skirtState.pelvisQ.copy(_tmpPelvisQ);
  skirtState.spineQ.copy(_tmpSpineQ);
  skirtState.spineY = spineY;
  skirtState.p = p;
  skirtState.wb = wb;
  skirtState.kneeRX = _tmpKneeR.x;
  skirtState.kneeRY = _tmpKneeR.y;
  skirtState.kneeRZ = _tmpKneeR.z;
  skirtState.kneeLX = _tmpKneeL.x;
  skirtState.kneeLY = _tmpKneeL.y;
  skirtState.kneeLZ = _tmpKneeL.z;
  skirtState.rLegKneeZ = Math.max(0.0, _tmpKneeR.z - 0.13) * wb;
  skirtState.lLegKneeZ = Math.max(0.0, _tmpKneeL.z - 0.13) * wb;
  skirtState.rLegFwd = Math.max(0.0, rFootZ);
  skirtState.rLegBack = Math.max(0.0, -rFootZ);
  skirtState.lLegFwd = Math.max(0.0, lFootZ);
  skirtState.lLegBack = Math.max(0.0, -lFootZ);
  skirtState.legSplit = Math.abs(rFootZ - lFootZ);
  skirtState.skirtFlare = skirtFlare;
  skirtState.rippleGain = 0.0024 * idleW + 0.0078 * wb + anim.footImpact * 0.0078;
  skirtState.skirtLagX = skirtLagX;
  skirtState.skirtLagZ = skirtLagZ;

  for (let li = 0; li < robeDeformList.length; li++) {
    const rec = robeDeformList[li];
    const rPos = rec.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const rArr = rPos.array as Float32Array;
    const rRest = rec.rest;
    for (let i = 0; i < rPos.count; i++) {
      const i3 = i * 3;
      applySkirtDeform(rRest[i3], rRest[i3 + 1], rRest[i3 + 2], skirtState, _dOut);
      rArr[i3] = _dOut.x;
      rArr[i3 + 1] = _dOut.y;
      rArr[i3 + 2] = _dOut.z;
    }
    rPos.needsUpdate = true;
    if (rec.updateNormals) rec.mesh.geometry.computeVertexNormals();
  }

  capeState.breathIn = breathIn;
  capeState.p = p;
  capeState.t = t;
  capeState.wb = wb;
  capeState.footImpact = anim.footImpact;
  capeState.rArmSw = rArmSw;
  capeState.lArmSw = Math.cos(p + Math.PI) * wb * 0.45;
  capeState.capeLagX = capeLagX;
  capeState.capeLagZ = capeLagZ;
  capeState.capeRightLag = capeRightLag;
  capeState.capeLeftLag = capeLeftLag;
  capeState.capeBounce = capeBounce;
  capeState.spineRz = spineRz;
  capeState.rShDx = rightShoulderPivot.position.x - RIGHT_SHOULDER_ANCHOR.x;
  capeState.rShDy = (rightShoulderPivot.position.y - RIGHT_SHOULDER_ANCHOR.y) * 0.9;
  capeState.rShDz = rArmSw * 0.012;
  capeState.lShDx = leftShoulderPivot.position.x - LEFT_SHOULDER_ANCHOR.x;
  capeState.lShDy = (leftShoulderPivot.position.y - LEFT_SHOULDER_ANCHOR.y) * 0.9;
  capeState.lShDz = -Math.cos(p) * 0.008 * wb;

  const oPos = capeData.outerMesh.geometry.attributes.position as THREE.BufferAttribute;
  const oArr = oPos.array as Float32Array;
  const oRest = capeData.outerRest;
  for (let oi = 0; oi < oPos.count; oi++) {
    const o3 = oi * 3;
    evalCapeDeformPoint(oRest[o3], oRest[o3 + 1], oRest[o3 + 2], capeState, _dOut, false);
    oArr[o3] = _dOut.x;
    oArr[o3 + 1] = _dOut.y;
    oArr[o3 + 2] = _dOut.z;
  }
  oPos.needsUpdate = true;
  capeData.outerMesh.geometry.computeVertexNormals();
  weldSeamNormals(capeData.outerMesh.geometry, capeData.uSegs, capeData.vSegs);

  const lPos = capeData.liningMesh.geometry.attributes.position as THREE.BufferAttribute;
  const lArr = lPos.array as Float32Array;
  const lRef = capeData.liningRef;
  for (let lli = 0; lli < lPos.count; lli++) {
    const l3 = lli * 3;
    evalCapeDeformPoint(lRef[l3], lRef[l3 + 1], lRef[l3 + 2], capeState, _dOut, false);
    const lr = Math.hypot(_dOut.x, _dOut.z) || 1.0;
    lArr[l3] = _dOut.x - (_dOut.x / lr) * 0.0075;
    lArr[l3 + 1] = _dOut.y;
    lArr[l3 + 2] = _dOut.z - (_dOut.z / lr) * 0.0075;
  }
  lPos.needsUpdate = true;

  const lpPos = capeData.lipMesh.geometry.attributes.position as THREE.BufferAttribute;
  const lpArr = lpPos.array as Float32Array;
  const lpRef = capeData.lipRef;
  const lpOff = capeData.lipOff;
  for (let lpi = 0; lpi < lpPos.count; lpi++) {
    const p3 = lpi * 3;
    const p2 = lpi * 2;
    evalCapeDeformPoint(lpRef[p3], lpRef[p3 + 1], lpRef[p3 + 2], capeState, _dOut, false);
    const pr = Math.hypot(_dOut.x, _dOut.z) || 1.0;
    lpArr[p3] = _dOut.x + (_dOut.x / pr) * lpOff[p2];
    lpArr[p3 + 1] = _dOut.y + lpOff[p2 + 1];
    lpArr[p3 + 2] = _dOut.z + (_dOut.z / pr) * lpOff[p2];
  }
  lpPos.needsUpdate = true;

  const sgPos = occultRef.backSigilMesh.geometry.attributes.position as THREE.BufferAttribute;
  const sgArr = sgPos.array as Float32Array;
  const refC = occultRef.backSigilRefC;
  const refU = occultRef.backSigilRefU;
  const refV = occultRef.backSigilRefV;
  for (let sgi = 0; sgi < sgPos.count; sgi++) {
    const s3 = sgi * 3;
    evalCapeDeformPoint(refC[s3], refC[s3 + 1], refC[s3 + 2], capeState, _sC, true);
    evalCapeDeformPoint(refU[s3], refU[s3 + 1], refU[s3 + 2], capeState, _sU, true);
    evalCapeDeformPoint(refV[s3], refV[s3 + 1], refV[s3 + 2], capeState, _sV, true);
    const tux = _sU.x - _sC.x;
    const tuy = _sU.y - _sC.y;
    const tuz = _sU.z - _sC.z;
    const tvx = _sV.x - _sC.x;
    const tvy = _sV.y - _sC.y;
    const tvz = _sV.z - _sC.z;
    let snx = tuy * tvz - tuz * tvy;
    let sny = tuz * tvx - tux * tvz;
    let snz = tux * tvy - tuy * tvx;
    const sLen = Math.hypot(snx, sny, snz) || 1.0;
    snx /= sLen;
    sny /= sLen;
    snz /= sLen;
    if (snz > 0.0) {
      snx = -snx;
      sny = -sny;
      snz = -snz;
    }
    sgArr[s3] = _sC.x + snx * 0.0038;
    sgArr[s3 + 1] = _sC.y + sny * 0.0038;
    sgArr[s3 + 2] = _sC.z + snz * 0.0038;
  }
  sgPos.needsUpdate = true;
  occultRef.backSigilMesh.geometry.computeVertexNormals();

  /* Balanceo inercial solo en la punta alta de la capucha */
  if (
    Math.abs(hoodLagX - anim.lastHoodLagX) > 1e-5 ||
    Math.abs(hoodLagZ - anim.lastHoodLagZ) > 1e-5
  ) {
    anim.lastHoodLagX = hoodLagX;
    anim.lastHoodLagZ = hoodLagZ;
    const hPos = hoodDeformRec.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const hArr = hPos.array as Float32Array;
    const hRest = hoodDeformRec.rest;
    for (let hi = 0; hi < hPos.count; hi++) {
      const h3 = hi * 3;
      const tipW = safePow(smoothstep(1.7, 1.97, hRest[h3 + 1]), 1.85);
      hArr[h3] = hRest[h3] + hoodLagX * tipW;
      hArr[h3 + 1] = hRest[h3 + 1];
      hArr[h3 + 2] = hRest[h3 + 2] + hoodLagZ * tipW;
    }
    hPos.needsUpdate = true;
    hoodDeformRec.mesh.geometry.computeVertexNormals();
  }

  /* --- 5. SIMULACIÓN VERLET MULTI-SEGMENTO DE CORDONES Y RELIQUIAS --- */
  const substeps = 3;
  const sdt = dt / substeps;
  const breezeX = Math.sin(t * 0.92) * 0.14 + Math.sin(t * 2.15) * 0.07;
  const breezeZ = Math.cos(t * 0.77) * 0.12 + Math.sin(t * 1.88) * 0.08;
  const walkWindZ = -0.34 * wb - anim.footImpact * 0.35 + clamp(-extVelZ * 0.08, -0.42, 0.42);
  const walkWindX = clamp(-extVelX * 0.08, -0.42, 0.42);

  for (let ss = 0; ss < substeps; ss++) {
    for (let ti = 0; ti < cordRef.tails.length; ti++) {
      const tr = cordRef.tails[ti];
      _ancV.copy(tr.restAnchor).sub(PELVIS_PIVOT).applyQuaternion(_tmpPelvisQ).add(PELVIS_PIVOT);
      const lwX = breezeX * (0.9 + ti * 0.25) + walkWindX - Math.sin(p + tr.phaseOff) * 0.24 * wb;
      const lwZ = breezeZ + walkWindZ - Math.cos(p + tr.phaseOff) * 0.18 * wb;
      integrateRopeChain(
        tr.chain,
        _ancV,
        tr.drag,
        pAccX * 0.85,
        pAccY * 0.8,
        pAccZ * 0.85,
        lwX,
        lwZ,
        sdt,
        skirtState,
        true
      );
    }

    if (cordRef.tails.length === 2) {
      const nA = cordRef.tails[0].chain.nodes;
      const nB = cordRef.tails[1].chain.nodes;
      for (let ci = 1; ci < nA.length; ci++) {
        const dx = nB[ci].x - nA[ci].x;
        const dz = nB[ci].z - nA[ci].z;
        const dd = Math.hypot(dx, nB[ci].y - nA[ci].y, dz) || 1e-5;
        if (dd < 0.021) {
          const push = ((0.021 - dd) * 0.5) / dd;
          nA[ci].x -= dx * push;
          nA[ci].z -= dz * push;
          nB[ci].x += dx * push;
          nB[ci].z += dz * push;
        }
      }
    }

    for (let ri = 0; ri < occultRef.relics.length; ri++) {
      const rel = occultRef.relics[ri];
      _ancV.copy(rel.restAnchor).sub(PELVIS_PIVOT).applyQuaternion(_tmpPelvisQ).add(PELVIS_PIVOT);
      const footKick = anim.footImpact * 0.52 * rel.gain;
      const rWindX =
        breezeX * rel.airScale +
        walkWindX * rel.airScale +
        rel.outward.x * footKick +
        Math.sin(t * 1.1 + ri * 1.7) * 0.16 * rel.airScale;
      const rWindZ = breezeZ * rel.airScale + walkWindZ * rel.airScale + rel.outward.z * footKick;
      integrateRopeChain(
        rel.chain,
        _ancV,
        rel.drag,
        pAccX * 0.9,
        pAccY * 0.85,
        pAccZ * 0.9,
        rWindX,
        rWindZ,
        sdt,
        skirtState,
        false
      );
    }
  }

  for (let ti = 0; ti < cordRef.tails.length; ti++) {
    const tr = cordRef.tails[ti];
    computeChainFrames(tr.chain, 0.0, 1.0);
    updateDynamicCordMesh(tr.cordMesh, tr.chain);
    for (let ki = 0; ki < tr.knotMeshes.length; ki++) {
      const km = tr.knotMeshes[ki];
      sampleVerletChain(tr.chain, km.t, tr.chain.nodes.length - 1, _cordSampleP, _cordSampleF);
      km.group.position.set(_cordSampleP.x, _cordSampleP.y, _cordSampleP.z);
      _relRight.set(_cordSampleF.nx, _cordSampleF.ny, _cordSampleF.nz);
      _relUp.set(-_cordSampleF.tx, -_cordSampleF.ty, -_cordSampleF.tz);
      _relFwd.set(_cordSampleF.bx, _cordSampleF.by, _cordSampleF.bz);
      _relBasis.makeBasis(_relRight, _relUp, _relFwd);
      km.group.quaternion.setFromRotationMatrix(_relBasis);
    }
    const lastN = tr.chain.nodes[tr.chain.nodes.length - 1];
    tr.tasselGroup.position.set(lastN.x, lastN.y, lastN.z);
    _relRight.set(lastN.nx, lastN.ny, lastN.nz);
    _relUp.set(-lastN.tx, -lastN.ty, -lastN.tz);
    _relFwd.set(lastN.bx, lastN.by, lastN.bz);
    _relBasis.makeBasis(_relRight, _relUp, _relFwd);
    tr.tasselGroup.quaternion.setFromRotationMatrix(_relBasis);
    const tipSpd = Math.min(1.0, Math.hypot(lastN.x - lastN.px, lastN.z - lastN.pz) * 90.0);
    for (let fi = 0; fi < tr.tasselFibers.length; fi++) {
      const fb = tr.tasselFibers[fi];
      const flutter = Math.sin(t * 6.0 + fb.fa) * (0.04 + tipSpd * 0.14);
      fb.mesh.rotation.set(fb.baseRx + flutter, 0, fb.baseRz + flutter * 0.6);
    }
  }

  for (let ri = 0; ri < occultRef.relics.length; ri++) {
    const rel = occultRef.relics[ri];
    const cEnd = rel.cordNodes - 1;
    computeChainFrames(rel.chain, rel.outward.x, rel.outward.z);
    updateDynamicCordMesh(rel.cordMesh, rel.chain, cEnd);
    const topN = rel.chain.nodes[cEnd];
    const botN = rel.chain.nodes[rel.chain.nodes.length - 1];
    rel.relicGroup.position.set(topN.x, topN.y, topN.z);
    _relUp.set(topN.x - botN.x, topN.y - botN.y, topN.z - botN.z).normalize();
    evalLiveSkirtSurfaceAt(botN.x, botN.y, botN.z, skirtState, _relTmpP, _relTmpN);
    const tw = stepSpring1D(
      rel.twistSpring,
      Math.sin(p + ri * 1.4) * rel.twistMax * wb + Math.sin(t * 1.1 + ri) * rel.twistMax * 0.25,
      22.0,
      4.2,
      dt
    );
    _relFwd.set(_relTmpN.x, _relTmpN.y * 0.85, _relTmpN.z).normalize();
    _tmpQ1.setFromAxisAngle(_relUp, tw);
    _relFwd.applyQuaternion(_tmpQ1);
    _relRight.crossVectors(_relUp, _relFwd);
    if (_relRight.lengthSq() < 1e-5) _relRight.set(1, 0, 0);
    _relRight.normalize();
    _relFwd.crossVectors(_relRight, _relUp).normalize();
    _relBasis.makeBasis(_relRight, _relUp, _relFwd);
    rel.relicGroup.quaternion.setFromRotationMatrix(_relBasis);
  }

  /* --- 6. ACTUALIZACIÓN Y DOBLE PÉNDULO DEL ROSARIO EN ESPACIO LOCAL --- */
  monk.updateWorldMatrix(true, true);
  _pinchWorld.copy(lHandBuilt.pinchLocal);
  lHandBuilt.hand.localToWorld(_pinchWorld);
  rosarySpace.worldToLocal(_pinchWorld);
  rosary.topPivot.position.copy(_pinchWorld);

  const rosTargetZ = -pAccX * 0.08 + windX * 1.8 - spineRz * 0.65 + walkWindX * 0.25;
  const rosTargetX =
    pAccZ * 0.08 - 0.14 * wb + windZ * 1.8 + anim.footImpact * 0.16 + walkWindZ * 0.25;
  const rtX = stepSpring1D(anim.rosTopX, rosTargetX, 18.0, 2.2, dt);
  const rtZ = stepSpring1D(anim.rosTopZ, rosTargetZ, 18.0, 2.2, dt);
  const rbX = stepSpring1D(anim.rosBotX, -rtX * 0.55 + rosTargetX * 0.9, 13.0, 1.8, dt);
  const rbZ = stepSpring1D(anim.rosBotZ, -rtZ * 0.55 + rosTargetZ * 0.9, 13.0, 1.8, dt);
  rosary.topPivot.rotation.set(
    clamp(rtX, -0.55, 0.55),
    0.18 + Math.sin(t * 0.7) * 0.08,
    clamp(rtZ, -0.5, 0.5)
  );
  rosary.botPivot.rotation.set(clamp(rbX, -0.7, 0.7), 0.0, clamp(rbZ, -0.65, 0.65));
}
