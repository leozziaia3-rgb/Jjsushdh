import * as THREE from 'three';
import {
  BELT_Y,
  buildGridGeo,
  clamp,
  createVerletChain,
  ensureOutwardRadial,
  evalBeltSurfacePoint,
  evalRobePoint,
  evalShoulderCapeSurface,
  flipGeoIndices,
  lerp,
  mergeIndexedGeos,
  r128Color,
  safePow,
  sampleVerletChain,
  smoothstep,
  type ChainFrame,
  type Spring1D,
  type Vec3Like,
  type VerletChain,
  weldSeamNormals,
} from './monkMath';
import type { MonkMaterialPack } from './monkTextures';

export interface RobeMeshResult {
  group: THREE.Group;
  outerMesh: THREE.Mesh;
  liningMesh: THREE.Mesh;
  rimMesh: THREE.Mesh;
}

export interface ScapularResult {
  group: THREE.Group;
  mesh: THREE.Mesh;
}

export interface ShoulderCapeResult {
  group: THREE.Group;
  outerMesh: THREE.Mesh;
  liningMesh: THREE.Mesh;
  lipMesh: THREE.Mesh;
  uSegs: number;
  vSegs: number;
  outerRest: Float32Array;
  liningRef: Float32Array;
  lipRef: Float32Array;
  lipOff: Float32Array;
}

export interface HoodResult {
  group: THREE.Group;
  mesh: THREE.Mesh;
}

export interface SleeveResult {
  group: THREE.Group;
  mesh: THREE.Mesh;
  darkPlug: THREE.Mesh;
  curve: THREE.CatmullRomCurve3;
  rSegs: number;
  tSegs: number;
  rest: Float32Array;
  vWeights: Float32Array;
  thetas: Float32Array;
  ptTop: THREE.Vector3;
  ptMid: THREE.Vector3;
  ptCuff: THREE.Vector3;
}

export interface ContinuousArmResult {
  root: THREE.Group;
  forearmMesh: THREE.Mesh;
  bandageMeshes: THREE.Mesh[];
  bandageTailMesh: THREE.Mesh | null;
  hand: THREE.Group;
  armCurve: THREE.CatmullRomCurve3;
  pinchLocal: THREE.Vector3;
  restHandPos: THREE.Vector3;
  restHandQuat: THREE.Quaternion;
}

export interface CordKnotItem {
  t: number;
  group: THREE.Group;
}

export interface TasselFiberItem {
  mesh: THREE.Mesh;
  baseRx: number;
  baseRz: number;
  fa: number;
}

export interface CordTailItem {
  restAnchor: THREE.Vector3;
  chain: VerletChain;
  cordMesh: THREE.Mesh;
  knotMeshes: CordKnotItem[];
  tasselGroup: THREE.Group;
  tasselFibers: TasselFiberItem[];
  drag: number;
  phaseOff: number;
}

export interface CordAndTasselsResult {
  group: THREE.Group;
  tails: CordTailItem[];
}

export interface GothicRosaryResult {
  topPivot: THREE.Group;
  botPivot: THREE.Group;
}

export interface RelicItem {
  restAnchor: THREE.Vector3;
  outward: THREE.Vector3;
  chain: VerletChain;
  cordNodes: number;
  cordMesh: THREE.Mesh;
  relicGroup: THREE.Group;
  drag: number;
  gain: number;
  twistMax: number;
  twistSpring: Spring1D;
  airScale: number;
}

export interface OccultDecorationsResult {
  ironMat: THREE.MeshStandardMaterial;
  backSigilMesh: THREE.Mesh;
  backSigilRefC: Float32Array;
  backSigilRefU: Float32Array;
  backSigilRefV: Float32Array;
  scapFrontTrim: THREE.Mesh;
  scapBackTrim: THREE.Mesh;
  hemTrimMesh: THREE.Mesh;
  relics: RelicItem[];
}

export interface DynamicCordGeoData {
  tNorm: Float32Array;
  offX: Float32Array;
  offZ: Float32Array;
  restN: Float32Array;
}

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

export interface ExtraDisposables {
  materials: THREE.Material[];
}

/* Túnica principal con forro interior sólido y borde grueso inferior cerrado */
export function createRobeMesh(
  robeMat: THREE.MeshStandardMaterial,
  extra: ExtraDisposables
): RobeMeshResult {
  const group = new THREE.Group();
  const tmp: Vec3Like = { x: 0, y: 0, z: 0 };
  const uSegs = 72;
  const vSegs = 56;

  const outerGeo = buildGridGeo(
    uSegs,
    vSegs,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      const y = lerp(0.048, 1.438, v);
      evalRobePoint(theta, y, tmp);
      out.x = tmp.x;
      out.y = tmp.y;
      out.z = tmp.z;
      const hemAO = lerp(0.68, 1.0, smoothstep(0.048, 0.24, y));
      const beltAO = 1.0 - Math.exp(-Math.pow((y - BELT_Y) / 0.048, 2.0)) * 0.42;
      const capeAO = 1.0 - smoothstep(1.12, 1.24, y) * 0.48;
      const foldAO =
        0.86 + Math.sin(theta * 6.0 + 0.35) * 0.09 + Math.cos(theta * 4.0 + 0.9) * 0.05;
      const ao = clamp(hemAO * beltAO * capeAO * foldAO, 0.2, 1.0);
      out.r = ao;
      out.g = ao;
      out.b = ao;
    },
    { uScale: 3.0, vScale: 2.2, autoRadial: true, weldSeam: true }
  );

  const liningMat = new THREE.MeshStandardMaterial({
    color: r128Color(0x050506),
    roughness: 0.99,
    side: THREE.FrontSide,
  });
  extra.materials.push(liningMat);

  const liningGeo = buildGridGeo(
    48,
    24,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      const y = lerp(0.052, 0.72, v);
      evalRobePoint(theta, y, tmp);
      const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
      out.x = tmp.x - (tmp.x / rad) * 0.008;
      out.y = tmp.y;
      out.z = tmp.z - (tmp.z / rad) * 0.008;
    },
    { autoRadial: false, weldSeam: true }
  );

  const rimGeo = buildGridGeo(
    64,
    4,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      evalRobePoint(theta, 0.048, tmp);
      const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
      const a = v * Math.PI;
      const rOff = -0.004 + Math.cos(a) * 0.0045;
      const yOff = -Math.sin(a) * 0.0042;
      out.x = tmp.x + (tmp.x / rad) * rOff;
      out.y = tmp.y + yOff;
      out.z = tmp.z + (tmp.z / rad) * rOff;
    },
    { weldSeam: true }
  );
  flipGeoIndices(rimGeo);
  rimGeo.computeVertexNormals();

  const outerMesh = new THREE.Mesh(outerGeo, robeMat);
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  const liningMesh = new THREE.Mesh(liningGeo, liningMat);
  const rimMesh = new THREE.Mesh(rimGeo, liningMat);
  group.add(outerMesh);
  group.add(liningMesh);
  group.add(rimMesh);

  return { group, outerMesh, liningMesh, rimMesh };
}

/* Panel de escapular ceñido sobre túnica (frente o espalda) */
export function createScapularPanel(
  centerTheta: number,
  mat: THREE.MeshStandardMaterial
): ScapularResult {
  const group = new THREE.Group();
  const tmp: Vec3Like = { x: 0, y: 0, z: 0 };
  const halfW = 0.36;
  const geo = buildGridGeo(
    24,
    44,
    (u, v, out) => {
      const y = lerp(0.115, 1.36, v);
      const th = centerTheta + (u - 0.5) * 2.0 * halfW;
      evalRobePoint(th, y, tmp);
      const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
      const edgeBevel = Math.sin(u * Math.PI);
      const off = 0.003 + safePow(edgeBevel, 0.35) * 0.0065;
      out.x = tmp.x + (tmp.x / rad) * off;
      out.y = tmp.y;
      out.z = tmp.z + (tmp.z / rad) * off;
      const hemAO = lerp(0.72, 1.0, smoothstep(0.115, 0.25, y));
      const beltAO = 1.0 - Math.exp(-Math.pow((y - BELT_Y) / 0.044, 2.0)) * 0.44;
      const capeAO = 1.0 - smoothstep(1.12, 1.24, y) * 0.44;
      const ao = clamp(hemAO * beltAO * capeAO, 0.22, 1.0);
      out.r = ao;
      out.g = ao;
      out.b = ao;
    },
    { uScale: 0.55, vScale: 2.0, autoRadial: true }
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return { group, mesh };
}

/* Esclavina superior + forro interior + borde inferior enrollado sellado */
export function createShoulderCape(
  capeMat: THREE.MeshStandardMaterial,
  extra: ExtraDisposables
): ShoulderCapeResult {
  const group = new THREE.Group();
  const tmp: Vec3Like = { x: 0, y: 0, z: 0 };
  const uSegs = 72;
  const vSegs = 32;

  const outerGeo = buildGridGeo(
    uSegs,
    vSegs,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      evalShoulderCapeSurface(theta, v, tmp);
      out.x = tmp.x;
      out.y = tmp.y;
      out.z = tmp.z;
      const collarAO = 1.0 - smoothstep(0.84, 1.0, v) * 0.38;
      const hemAO = lerp(0.74, 1.0, smoothstep(0.0, 0.18, v));
      const foldAO =
        0.88 + Math.sin(theta * 8.0 + 0.4) * 0.07 + Math.cos(theta * 5.0 - 0.7) * 0.05;
      const ao = clamp(collarAO * hemAO * foldAO, 0.24, 1.0);
      out.r = ao;
      out.g = ao;
      out.b = ao;
    },
    { uScale: 2.2, vScale: 0.85, autoRadial: true, weldSeam: true }
  );

  const liningMat = new THREE.MeshStandardMaterial({
    color: r128Color(0x050506),
    roughness: 0.99,
    side: THREE.FrontSide,
  });
  extra.materials.push(liningMat);

  const lRef: number[] = [];
  const liningGeo = buildGridGeo(
    60,
    16,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      evalShoulderCapeSurface(theta, v, tmp);
      lRef.push(tmp.x, tmp.y, tmp.z);
      const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
      out.x = tmp.x - (tmp.x / rad) * 0.0075;
      out.y = tmp.y;
      out.z = tmp.z - (tmp.z / rad) * 0.0075;
    },
    { autoRadial: false, weldSeam: true }
  );

  const lipRef: number[] = [];
  const lipOff: number[] = [];
  const lipGeo = buildGridGeo(
    72,
    4,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      evalShoulderCapeSurface(theta, 0.0, tmp);
      lipRef.push(tmp.x, tmp.y, tmp.z);
      const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
      const a = v * Math.PI;
      const dr = -0.0038 + Math.cos(a) * 0.0038;
      const dy = -Math.sin(a) * 0.0035;
      lipOff.push(dr, dy);
      out.x = tmp.x + (tmp.x / rad) * dr;
      out.y = tmp.y + dy;
      out.z = tmp.z + (tmp.z / rad) * dr;
    },
    { weldSeam: true }
  );
  flipGeoIndices(lipGeo);
  lipGeo.computeVertexNormals();

  const outerMesh = new THREE.Mesh(outerGeo, capeMat);
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  const liningMesh = new THREE.Mesh(liningGeo, liningMat);
  const lipMesh = new THREE.Mesh(lipGeo, liningMat);
  group.add(outerMesh);
  group.add(liningMesh);
  group.add(lipMesh);

  return {
    group,
    outerMesh,
    liningMesh,
    lipMesh,
    uSegs,
    vSegs,
    outerRest: new Float32Array(outerGeo.attributes.position.array as Float32Array),
    liningRef: new Float32Array(lRef),
    lipRef: new Float32Array(lipRef),
    lipOff: new Float32Array(lipOff),
  };
}

/* Capucha gótica alta en pico hacia arriba, cuello fluido y rostro siniestro velado con leve sonrisa */
export function createShroudedMonkHood(hoodMat: THREE.MeshStandardMaterial): HoodResult {
  const group = new THREE.Group();
  const uSegs = 80;
  const vSegs = 68;
  const geo = buildGridGeo(
    uSegs,
    vSegs,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0; // 0 = frente (+Z), π = atrás (-Z)
      const relAng = Math.atan2(Math.sin(theta), Math.cos(theta));
      const absAng = Math.abs(relAng);
      const y = lerp(1.385, 1.97, v);

      let rX: number;
      let rZ: number;
      let zCenter: number;
      if (v < 0.14) {
        const tc = smoothstep(0.0, 0.14, v);
        rX = lerp(0.148, 0.114, tc);
        rZ = lerp(0.142, 0.128, tc);
        zCenter = lerp(0.004, 0.0, tc);
      } else {
        const tTop = smoothstep(0.14, 1.0, v);
        const skullRound = Math.sin(clamp(tTop / 0.56, 0.0, 1.0) * Math.PI * 0.5);
        const spireT = smoothstep(0.28, 1.0, v);
        const spireCurve = safePow(1.0 - spireT, 0.86);
        rX = lerp(0.114, 0.12, skullRound * (1.0 - spireT)) * spireCurve;
        rZ = lerp(0.128, 0.136, skullRound * (1.0 - spireT)) * spireCurve;
        zCenter = -0.022 * safePow(tTop, 1.55);
      }

      const foldEnv = Math.sin(smoothstep(0.0, 0.96, v) * Math.PI);
      const collarFlare = smoothstep(0.18, 0.0, v);
      const faceSmoothMask = smoothstep(0.0, 0.65, absAng) * 0.72 + 0.28;
      const folds =
        (Math.sin(theta * 7.0 + 0.25) * 0.0055 +
          Math.cos(theta * 11.0 - 0.6) * 0.0032 +
          Math.sin(theta * 4.0) * 0.0045 * collarFlare) *
        foldEnv *
        lerp(0.22, 1.0, faceSmoothMask);

      const sx = Math.sin(theta);
      const cz = Math.cos(theta);
      let x = sx * (rX + folds);
      let z = cz * (rZ + folds) + zCenter;

      let faceAO = 1.0;
      if (absAng < 1.15 && y > 1.445 && y < 1.7) {
        const fx = relAng;
        const fy = y;
        const faceEnv =
          smoothstep(1.12, 0.58, absAng) *
          smoothstep(1.45, 1.49, fy) *
          smoothstep(1.69, 1.65, fy);

        const browY = 1.618 + Math.abs(fx) * 0.022;
        const brow =
          Math.exp(-Math.pow((fy - browY) / 0.015, 2.0)) *
          Math.exp(-Math.pow(fx / 0.42, 2.0)) *
          0.014;

        const eyeL = Math.exp(
          -Math.pow((fx - 0.215) / 0.115, 2.0) - Math.pow((fy - 1.592) / 0.017, 2.0)
        );
        const eyeR = Math.exp(
          -Math.pow((fx + 0.215) / 0.115, 2.0) - Math.pow((fy - 1.592) / 0.017, 2.0)
        );
        const eyeSockets = (eyeL + eyeR) * 0.021;

        const nBridge =
          Math.exp(-Math.pow(fx / 0.072, 2.0)) *
          Math.exp(-Math.pow((fy - 1.578) / 0.03, 2.0)) *
          0.017;
        const nTip =
          Math.exp(-Math.pow(fx / 0.078, 2.0) - Math.pow((fy - 1.548) / 0.016, 2.0)) * 0.015;
        const nUnder =
          Math.exp(-Math.pow(fx / 0.088, 2.0) - Math.pow((fy - 1.534) / 0.01, 2.0)) * 0.008;

        const cheekL = Math.exp(
          -Math.pow((fx - 0.36) / 0.14, 2.0) - Math.pow((fy - 1.556) / 0.018, 2.0)
        );
        const cheekR = Math.exp(
          -Math.pow((fx + 0.36) / 0.14, 2.0) - Math.pow((fy - 1.556) / 0.018, 2.0)
        );
        const cheekBones = (cheekL + cheekR) * 0.011;

        const hollowL = Math.exp(
          -Math.pow((fx - 0.34) / 0.15, 2.0) - Math.pow((fy - 1.515) / 0.022, 2.0)
        );
        const hollowR = Math.exp(
          -Math.pow((fx + 0.34) / 0.15, 2.0) - Math.pow((fy - 1.515) / 0.022, 2.0)
        );
        const hollowCheeks = (hollowL + hollowR) * 0.012;

        const smileCurve = 1.512 + fx * fx * 0.048 + Math.max(0.0, fx) * 0.014;
        const smileMask = Math.exp(-Math.pow(fx / 0.28, 2.0));
        const mouthSlit =
          Math.exp(-Math.pow((fy - smileCurve) / 0.0055, 2.0)) * smileMask * 0.0105;
        const upperLip =
          Math.exp(-Math.pow((fy - (smileCurve + 0.009)) / 0.007, 2.0)) * smileMask * 0.0068;
        const lowerLip =
          Math.exp(-Math.pow((fy - (smileCurve - 0.009)) / 0.007, 2.0)) * smileMask * 0.0062;
        const dimpleL =
          Math.exp(-Math.pow((fx - 0.27) / 0.06, 2.0) - Math.pow((fy - 1.522) / 0.011, 2.0)) *
          0.008;
        const dimpleR =
          Math.exp(-Math.pow((fx + 0.25) / 0.06, 2.0) - Math.pow((fy - 1.514) / 0.011, 2.0)) *
          0.0065;
        const chin =
          Math.exp(-Math.pow(fx / 0.14, 2.0) - Math.pow((fy - 1.482) / 0.016, 2.0)) * 0.011;

        const disp =
          (brow -
            eyeSockets +
            nBridge +
            nTip -
            nUnder +
            cheekBones -
            hollowCheeks +
            upperLip +
            lowerLip -
            mouthSlit -
            dimpleL -
            dimpleR +
            chin) *
          faceEnv;
        z += disp;
        x += sx * disp * 0.22;

        faceAO = clamp(
          1.0 -
            (eyeL + eyeR) * 0.78 -
            nUnder * 32.0 -
            mouthSlit * 58.0 -
            (dimpleL + dimpleR) * 28.0 -
            (hollowL + hollowR) * 0.24,
          0.1,
          1.0
        );
      }

      if (v >= 0.999) {
        x = 0.0;
        z = -0.022;
      }

      out.x = x;
      out.y = y;
      out.z = z;
      const collarAO = lerp(0.55, 1.0, smoothstep(0.0, 0.16, v));
      const tipAO = lerp(1.0, 0.78, smoothstep(0.75, 1.0, v));
      const foldAO = 0.88 + Math.sin(theta * 7.0 + 0.25) * 0.07;
      const ao = clamp(collarAO * tipAO * foldAO * faceAO, 0.09, 1.0);
      out.r = ao;
      out.g = ao;
      out.b = ao;
    },
    { uScale: 2.0, vScale: 1.8, autoRadial: true, weldSeam: true }
  );

  const mesh = new THREE.Mesh(geo, hoodMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return { group, mesh };
}

/* Mangas anchas remangadas con raíz afinada y doblez grueso en el puño */
export function createRolledSleeve(
  curve: THREE.CatmullRomCurve3,
  robeMat: THREE.MeshStandardMaterial,
  extra: ExtraDisposables
): SleeveResult {
  const group = new THREE.Group();
  const tSegs = 22;
  const rSegs = 28;
  const frames = curve.computeFrenetFrames(tSegs, false);
  const vList: number[] = [];
  const thList: number[] = [];

  const geo = buildGridGeo(
    rSegs,
    tSegs,
    (u, v, out) => {
      const theta = u * Math.PI * 2.0;
      const pt = curve.getPointAt(v);
      const fi = Math.round(v * tSegs);
      const N = frames.normals[fi];
      const B = frames.binormals[fi];

      const r = lerp(0.056, 0.07, smoothstep(0.0, 0.42, v));
      const cuffRoll = Math.exp(-Math.pow((v - 0.9) / 0.065, 2.0)) * 0.0155;
      const cuffIn = v > 0.95 ? smoothstep(0.95, 1.0, v) * 0.018 : 0.0;
      const fold =
        (Math.sin(theta * 5.0 + v * 4.0) * 0.0052 + Math.cos(theta * 9.0) * 0.0026) *
        (0.35 + 0.65 * v);
      const rr = r + cuffRoll - cuffIn + fold;

      const ca = Math.cos(theta);
      const sa = Math.sin(theta);
      out.x = pt.x + (N.x * ca + B.x * sa) * rr;
      out.y = pt.y + (N.y * ca + B.y * sa) * rr;
      out.z = pt.z + (N.z * ca + B.z * sa) * rr;
      vList.push(v);
      thList.push(theta);

      const ao =
        lerp(0.54, 0.96, smoothstep(0.0, 0.36, v)) * (1.0 - smoothstep(0.92, 1.0, v) * 0.42);
      out.r = ao;
      out.g = ao;
      out.b = ao;
    },
    { uScale: 1.0, vScale: 0.7, weldSeam: true }
  );

  geo.computeVertexNormals();
  const pos = geo.attributes.position.array as Float32Array;
  const norm = geo.attributes.normal.array as Float32Array;
  const midPt = curve.getPointAt(0.5);
  let sum = 0.0;
  for (let i = 0; i < pos.length; i += 3) {
    sum +=
      norm[i] * (pos[i] - midPt.x) +
      norm[i + 1] * (pos[i + 1] - midPt.y) +
      norm[i + 2] * (pos[i + 2] - midPt.z);
  }
  if (sum < 0.0) {
    flipGeoIndices(geo);
    geo.computeVertexNormals();
    weldSeamNormals(geo, rSegs, tSegs);
  }

  const endPt = curve.getPointAt(0.96);
  const endT = curve.getTangentAt(0.96).normalize();
  const plugMat = new THREE.MeshBasicMaterial({
    color: r128Color(0x030304),
    side: THREE.DoubleSide,
  });
  extra.materials.push(plugMat);
  const darkPlug = new THREE.Mesh(new THREE.CircleGeometry(0.056, 20), plugMat);
  darkPlug.position.copy(endPt);
  darkPlug.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), endT);

  const sleeveMesh = new THREE.Mesh(geo, robeMat);
  sleeveMesh.castShadow = true;
  sleeveMesh.receiveShadow = true;
  group.add(sleeveMesh);
  group.add(darkPlug);

  return {
    group,
    mesh: sleeveMesh,
    darkPlug,
    curve,
    rSegs,
    tSegs,
    rest: new Float32Array(pos),
    vWeights: new Float32Array(vList),
    thetas: new Float32Array(thList),
    ptTop: curve.getPointAt(0.02),
    ptMid: curve.getPointAt(0.5),
    ptCuff: curve.getPointAt(0.96),
  };
}

/* ============================================================
   5. MANOS HIPERREALISTAS: ANTEBRAZO CONTINUO + MUÑECA + PALMA
      + DEDOS ARTICULADOS + UÑAS 3D SÓLIDAS + VENDAS ENROLLADAS
   ============================================================ */
export function buildSculptedNail(
  length: number,
  width: number,
  thickness: number
): THREE.BufferGeometry {
  const uSegs = 10;
  const vSegs = 8;
  const geos: THREE.BufferGeometry[] = [];
  const topGeo = buildGridGeo(uSegs, vSegs, (u, v, out) => {
    const sx = (u - 0.5) * 2.0;
    const curveW = Math.sin(clamp(v * 0.85 + 0.12, 0.0, 1.0) * Math.PI * 0.72 + 0.25);
    const tipTaper = 1.0 - safePow(smoothstep(0.55, 1.0, v), 1.6) * 0.34;
    const w = width * 0.5 * sx * lerp(0.84, 1.0, curveW) * tipTaper;
    const arch = (1.0 - sx * sx) * thickness * 1.15;
    const lenCurve = Math.sin(v * Math.PI) * thickness * 0.45;
    out.x = w;
    out.y = arch + lenCurve + thickness * 0.48;
    out.z = v * length;
    out.u = u;
    out.v = v;
  });
  geos.push(topGeo);

  const botGeo = buildGridGeo(uSegs, vSegs, (u, v, out) => {
    const sx = (u - 0.5) * 2.0;
    const curveW = Math.sin(clamp(v * 0.85 + 0.12, 0.0, 1.0) * Math.PI * 0.72 + 0.25);
    const tipTaper = 1.0 - safePow(smoothstep(0.55, 1.0, v), 1.6) * 0.34;
    const w = width * 0.5 * sx * lerp(0.84, 1.0, curveW) * tipTaper;
    const arch = (1.0 - sx * sx) * thickness * 0.82;
    out.x = w;
    out.y = arch - thickness * 0.15;
    out.z = v * length;
    out.u = u;
    out.v = v;
  });
  flipGeoIndices(botGeo);
  botGeo.computeVertexNormals();
  geos.push(botGeo);

  const tipGeo = buildGridGeo(uSegs, 1, (u, v, out) => {
    const sx = (u - 0.5) * 2.0;
    const tipTaper = 1.0 - 0.34;
    const w = width * 0.5 * sx * 0.88 * tipTaper;
    out.x = w;
    out.y = lerp(
      (1.0 - sx * sx) * thickness * 0.82 - thickness * 0.15,
      (1.0 - sx * sx) * thickness * 1.15 + thickness * 0.48,
      v
    );
    out.z = length;
    out.u = u;
    out.v = 1.0;
  });
  geos.push(tipGeo);

  const merged = mergeIndexedGeos(geos);
  merged.computeVertexNormals();
  return merged;
}

export function buildArticulatedDigit(
  joints: THREE.Vector3[],
  radii: number[],
  nailMat: THREE.MeshStandardMaterial,
  skinMat: THREE.MeshStandardMaterial,
  isThumb: boolean
): THREE.Group {
  const group = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3(joints);
  const tSegs = isThumb ? 18 : 22;
  const rSegs = 14;
  const frames = curve.computeFrenetFrames(tSegs, false);

  const geo = buildGridGeo(
    rSegs,
    tSegs,
    (u, v, out) => {
      const th = u * Math.PI * 2.0;
      const pt = curve.getPointAt(v);
      const fi = Math.round(v * tSegs);
      const N = frames.normals[fi];
      const B = frames.binormals[fi];

      const fIdx = v * (radii.length - 1);
      const i0 = Math.min(radii.length - 2, Math.floor(fIdx));
      let r = lerp(radii[i0], radii[i0 + 1], fIdx - i0);

      const pip = isThumb
        ? Math.exp(-Math.pow((v - 0.48) / 0.08, 2.0))
        : Math.exp(-Math.pow((v - 0.36) / 0.07, 2.0));
      const dip = isThumb ? 0.0 : Math.exp(-Math.pow((v - 0.7) / 0.06, 2.0));
      r *= 1.0 + (pip + dip) * 0.09;

      const tipCap =
        v > 0.9 ? Math.sqrt(Math.max(0.0, 1.0 - Math.pow((v - 0.9) / 0.1, 2.0))) : 1.0;
      const ca = Math.cos(th);
      const sa = Math.sin(th);
      const rx = r * tipCap * 1.04;
      const ry = r * tipCap * 0.92;
      out.x = pt.x + (N.x * ca * rx + B.x * sa * ry);
      out.y = pt.y + (N.y * ca * rx + B.y * sa * ry);
      out.z = pt.z + (N.z * ca * rx + B.z * sa * ry);

      const blush = (pip + dip) * 0.05 + smoothstep(0.75, 1.0, v) * 0.08;
      const baseAO = lerp(0.84, 1.0, smoothstep(0.0, 0.18, v));
      out.r = clamp((1.0 + blush) * baseAO, 0.5, 1.12);
      out.g = clamp((1.0 - blush * 0.35) * baseAO, 0.45, 1.02);
      out.b = clamp((1.0 - blush * 0.45) * baseAO, 0.42, 1.0);
    },
    { uScale: 0.45, vScale: 0.75, weldSeam: true }
  );

  geo.computeVertexNormals();
  const pos = geo.attributes.position.array as Float32Array;
  const norm = geo.attributes.normal.array as Float32Array;
  const midPt = curve.getPointAt(0.5);
  let sum = 0.0;
  for (let i = 0; i < pos.length; i += 3) {
    sum +=
      norm[i] * (pos[i] - midPt.x) +
      norm[i + 1] * (pos[i + 1] - midPt.y) +
      norm[i + 2] * (pos[i + 2] - midPt.z);
  }
  if (sum < 0.0) {
    flipGeoIndices(geo);
    geo.computeVertexNormals();
    weldSeamNormals(geo, rSegs, tSegs);
  }

  const mesh = new THREE.Mesh(geo, skinMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const nStart = curve.getPointAt(isThumb ? 0.62 : 0.73);
  const nEnd = curve.getPointAt(isThumb ? 0.96 : 0.97);
  const nDir = nEnd.clone().sub(nStart).normalize();
  const nLen = nEnd.distanceTo(nStart) * 1.08;
  const nR = radii[radii.length - 1];
  const nWidth = nR * (isThumb ? 1.56 : 1.48);
  const nailMesh = new THREE.Mesh(
    buildSculptedNail(nLen, nWidth, isThumb ? 0.0022 : 0.0018),
    nailMat
  );
  nailMesh.position.copy(nStart);
  const upDorsal = new THREE.Vector3(0, 1, 0);
  const rightV = new THREE.Vector3().crossVectors(upDorsal, nDir);
  if (rightV.lengthSq() < 1e-5) rightV.set(1, 0, 0);
  rightV.normalize();
  upDorsal.crossVectors(nDir, rightV).normalize();
  const mat4 = new THREE.Matrix4().makeBasis(rightV, upDorsal, nDir);
  nailMesh.quaternion.setFromRotationMatrix(mat4);
  nailMesh.position.addScaledVector(upDorsal, nR * 0.64);
  nailMesh.castShadow = true;
  group.add(nailMesh);

  return group;
}

export function buildContinuousArmAndHand(
  armCurve: THREE.CatmullRomCurve3,
  isLeft: boolean,
  skinMat: THREE.MeshStandardMaterial,
  nailMat: THREE.MeshStandardMaterial,
  bandageMat: THREE.MeshStandardMaterial,
  hasBandages: boolean,
  extra: ExtraDisposables
): ContinuousArmResult {
  const root = new THREE.Group();
  const tSegs = 40;
  const rSegs = 26;
  const armPts = armCurve.getPoints(tSegs);
  const frames = armCurve.computeFrenetFrames(tSegs, false);

  function evalForearmSection(v: number, th: number): { rx: number; ry: number } {
    let rx: number;
    let ry: number;
    if (v < 0.3) {
      rx = lerp(0.044, 0.039, v / 0.3);
      ry = lerp(0.041, 0.036, v / 0.3);
    } else {
      const tv = (v - 0.3) / 0.7;
      rx = lerp(0.039, 0.025, safePow(tv, 0.9));
      ry = lerp(0.036, 0.019, safePow(tv, 0.85));
    }
    const belly = Math.exp(-Math.pow((v - 0.28) / 0.2, 2.0)) * 0.0045 * Math.cos(th - 0.8);
    const ulna =
      Math.exp(-Math.pow((v - 0.55) / 0.38, 2.0)) * 0.0022 * Math.sin(th * 2.0 + 0.6);
    const styloid =
      Math.exp(-Math.pow((v - 0.92) / 0.045, 2.0)) * 0.0032 * Math.abs(Math.cos(th));
    const vein =
      Math.exp(-Math.pow(Math.sin(th * 3.0 + v * 2.6), 2.0) / 0.05) *
      0.0011 *
      smoothstep(0.18, 0.9, v);
    return {
      rx: rx + belly + ulna + styloid + vein,
      ry: ry + belly * 0.7 + ulna * 0.5 + vein,
    };
  }

  const forearmGeo = buildGridGeo(
    rSegs,
    tSegs,
    (u, v, out) => {
      const th = u * Math.PI * 2.0;
      const fi = Math.round(v * tSegs);
      const pt = armPts[fi];
      const N = frames.normals[fi];
      const B = frames.binormals[fi];
      const sec = evalForearmSection(v, th);
      const ca = Math.cos(th);
      const sa = Math.sin(th);
      out.x = pt.x + N.x * ca * sec.rx + B.x * sa * sec.ry;
      out.y = pt.y + N.y * ca * sec.rx + B.y * sa * sec.ry;
      out.z = pt.z + N.z * ca * sec.rx + B.z * sa * sec.ry;
      const sleeveAO = lerp(0.24, 1.0, smoothstep(0.04, 0.28, v));
      const wristAO = lerp(1.0, 0.92, smoothstep(0.86, 1.0, v));
      const ao = clamp(sleeveAO * wristAO, 0.2, 1.0);
      out.r = ao;
      out.g = ao * 0.98;
      out.b = ao * 0.97;
    },
    { uScale: 1.0, vScale: 2.0, weldSeam: true }
  );

  forearmGeo.computeVertexNormals();
  const fPos = forearmGeo.attributes.position.array as Float32Array;
  const fNorm = forearmGeo.attributes.normal.array as Float32Array;
  const fMid = armCurve.getPointAt(0.5);
  let fSum = 0.0;
  for (let i = 0; i < fPos.length; i += 3) {
    fSum +=
      fNorm[i] * (fPos[i] - fMid.x) +
      fNorm[i + 1] * (fPos[i + 1] - fMid.y) +
      fNorm[i + 2] * (fPos[i + 2] - fMid.z);
  }
  if (fSum < 0.0) {
    flipGeoIndices(forearmGeo);
    forearmGeo.computeVertexNormals();
    weldSeamNormals(forearmGeo, rSegs, tSegs);
  }

  const forearmMesh = new THREE.Mesh(forearmGeo, skinMat);
  forearmMesh.castShadow = true;
  forearmMesh.receiveShadow = true;
  root.add(forearmMesh);

  const bandageMeshes: THREE.Mesh[] = [];
  let bandageTailMesh: THREE.Mesh | null = null;
  if (hasBandages) {
    const wraps = 7;
    for (let w = 0; w < wraps; w++) {
      const v0 = 0.26 + w * 0.072;
      const v1 = v0 + 0.086;
      const wGeo = buildGridGeo(
        24,
        5,
        (u, vv, out) => {
          const th = u * Math.PI * 2.0;
          const vt = clamp(lerp(v0, v1, vv) + Math.sin(th) * 0.009, 0.22, 0.88);
          const fi = Math.round(vt * tSegs);
          const pt = armPts[fi];
          const N = frames.normals[fi];
          const B = frames.binormals[fi];
          const sec = evalForearmSection(vt, th);
          const thick = 0.0034 + Math.sin(vv * Math.PI) * 0.0018 + (w % 2) * 0.0006;
          const ca = Math.cos(th);
          const sa = Math.sin(th);
          out.x = pt.x + N.x * ca * (sec.rx + thick) + B.x * sa * (sec.ry + thick);
          out.y = pt.y + N.y * ca * (sec.rx + thick) + B.y * sa * (sec.ry + thick);
          out.z = pt.z + N.z * ca * (sec.rx + thick) + B.z * sa * (sec.ry + thick);
          const edgeAO = 0.78 + Math.sin(vv * Math.PI) * 0.22;
          out.r = edgeAO;
          out.g = edgeAO;
          out.b = edgeAO;
        },
        { uScale: 1.5, vScale: 1.0, weldSeam: true }
      );
      wGeo.computeVertexNormals();
      const wp = wGeo.attributes.position.array as Float32Array;
      const wn = wGeo.attributes.normal.array as Float32Array;
      const wc = armCurve.getPointAt((v0 + v1) * 0.5);
      let wSum = 0.0;
      for (let k = 0; k < wp.length; k += 3) {
        wSum +=
          wn[k] * (wp[k] - wc.x) +
          wn[k + 1] * (wp[k + 1] - wc.y) +
          wn[k + 2] * (wp[k + 2] - wc.z);
      }
      if (wSum < 0.0) {
        flipGeoIndices(wGeo);
        wGeo.computeVertexNormals();
        weldSeamNormals(wGeo, 24, 5);
      }
      const bm = new THREE.Mesh(wGeo, bandageMat);
      bm.castShadow = true;
      bm.receiveShadow = true;
      root.add(bm);
      bandageMeshes.push(bm);
    }

    const tailAnchor = armCurve.getPointAt(0.76);
    const tailGeo = buildGridGeo(4, 14, (u, v, out) => {
      const sw = (u - 0.5) * 0.015;
      out.x = tailAnchor.x - 0.03 - v * 0.022 + sw * 0.25;
      out.y = tailAnchor.y - v * 0.145;
      out.z = tailAnchor.z - 0.018 - Math.sin(v * Math.PI) * 0.024 - v * 0.018 + sw * 0.85;
      out.r = lerp(0.95, 0.72, v);
      out.g = out.r;
      out.b = out.r;
    });
    const tMat = bandageMat.clone();
    tMat.side = THREE.DoubleSide;
    extra.materials.push(tMat);
    bandageTailMesh = new THREE.Mesh(tailGeo, tMat);
    bandageTailMesh.castShadow = true;
    root.add(bandageTailMesh);
  }

  const handGroup = new THREE.Group();
  const wristPt = armCurve.getPointAt(1.0);
  const wristDir = armCurve.getTangentAt(1.0).normalize();
  const thumbSign = isLeft ? -1.0 : 1.0;

  const dorsalRef = isLeft
    ? new THREE.Vector3(0.18, 0.96, -0.18).normalize()
    : new THREE.Vector3(-0.98, 0.08, 0.16).normalize();
  const basisZ = wristDir.clone().normalize();
  const basisX = new THREE.Vector3().crossVectors(dorsalRef, basisZ).normalize();
  const basisY = new THREE.Vector3().crossVectors(basisZ, basisX).normalize();
  const handMat4 = new THREE.Matrix4().makeBasis(basisX, basisY, basisZ);

  handGroup.position.copy(wristPt).addScaledVector(basisZ, -0.008);
  handGroup.quaternion.setFromRotationMatrix(handMat4);
  root.add(handGroup);

  const pLen = 0.086;
  const palmGeo = buildGridGeo(
    28,
    18,
    (u, v, out) => {
      const th = u * Math.PI * 2.0;
      const ca = Math.cos(th);
      const sa = Math.sin(th);
      const halfW = lerp(0.025, 0.041, safePow(smoothstep(0.0, 0.72, v), 0.78));
      const halfH = lerp(0.0185, 0.0135, smoothstep(0.0, 0.8, v));
      const capScale =
        v > 0.86 ? Math.sqrt(Math.max(0.0, 1.0 - Math.pow((v - 0.86) / 0.14, 2.0))) : 1.0;

      const x = ca * halfW * capScale;
      let y = sa * halfH * capScale;
      const z = v * pLen;

      const rxSign = x * thumbSign;
      const thenar =
        sa < 0
          ? Math.exp(-Math.pow((rxSign - 0.022) / 0.018, 2.0) - Math.pow((v - 0.34) / 0.24, 2.0)) *
            0.0075
          : 0.0;
      const hypothenar =
        sa < 0
          ? Math.exp(-Math.pow((rxSign + 0.024) / 0.016, 2.0) - Math.pow((v - 0.42) / 0.26, 2.0)) *
            0.005
          : 0.0;
      const palmHollow =
        sa < 0
          ? Math.exp(-Math.pow(x / 0.019, 2.0) - Math.pow((v - 0.56) / 0.2, 2.0)) * 0.004
          : 0.0;
      y -= thenar + hypothenar - palmHollow;

      const tendons =
        sa > 0
          ? Math.pow(Math.abs(Math.sin(x * 135.0)), 6.0) * 0.0014 * smoothstep(0.08, 0.82, v)
          : 0.0;
      const veins =
        sa > 0
          ? Math.exp(-Math.pow(x * 38.0 - Math.sin(v * 6.5) * 0.55, 2.0) / 0.08) *
            0.0015 *
            smoothstep(0.15, 0.72, v)
          : 0.0;
      const knuckleBump =
        sa > 0
          ? Math.exp(-Math.pow((v - 0.84) / 0.09, 2.0)) *
            (0.0022 + 0.0016 * Math.max(0.0, Math.cos((x / 0.036) * Math.PI * 3.0)))
          : 0.0;
      y += tendons + veins + knuckleBump;

      out.x = x;
      out.y = y;
      out.z = z;
      const veinBlue = veins * 36.0;
      const flush = knuckleBump * 22.0 + (thenar + hypothenar) * 4.0;
      const wristAO = lerp(0.86, 1.0, smoothstep(0.0, 0.14, v));
      out.r = clamp((1.0 + flush - veinBlue * 0.35) * wristAO, 0.5, 1.12);
      out.g = clamp((1.0 - flush * 0.3 - veinBlue * 0.08) * wristAO, 0.5, 1.05);
      out.b = clamp((1.0 - flush * 0.35 + veinBlue * 0.38) * wristAO, 0.5, 1.08);
    },
    { uScale: 0.9, vScale: 0.9, weldSeam: true }
  );
  ensureOutwardRadial(palmGeo, true, 0, 0);
  weldSeamNormals(palmGeo, 28, 18);
  const palmMesh = new THREE.Mesh(palmGeo, skinMat);
  palmMesh.castShadow = true;
  palmMesh.receiveShadow = true;
  handGroup.add(palmMesh);

  const fDefs = isLeft
    ? [
        {
          x: thumbSign * 0.029,
          len: [0.038, 0.024, 0.019],
          rad: [0.0086, 0.0074, 0.0063, 0.0052],
          curls: [0.34, 0.58, 0.44],
          splay: 0.04,
        },
        {
          x: thumbSign * 0.009,
          len: [0.043, 0.027, 0.021],
          rad: [0.0088, 0.0076, 0.0064, 0.0053],
          curls: [0.46, 0.62, 0.36],
          splay: -0.02,
        },
        {
          x: -thumbSign * 0.012,
          len: [0.04, 0.025, 0.019],
          rad: [0.0083, 0.0072, 0.0061, 0.005],
          curls: [0.58, 0.72, 0.4],
          splay: -0.06,
        },
        {
          x: -thumbSign * 0.031,
          len: [0.031, 0.02, 0.016],
          rad: [0.0072, 0.0062, 0.0053, 0.0044],
          curls: [0.68, 0.76, 0.42],
          splay: -0.1,
        },
      ]
    : [
        {
          x: thumbSign * 0.028,
          len: [0.04, 0.025, 0.019],
          rad: [0.0086, 0.0074, 0.0062, 0.0051],
          curls: [0.18, 0.24, 0.16],
          splay: 0.09,
        },
        {
          x: thumbSign * 0.009,
          len: [0.045, 0.028, 0.021],
          rad: [0.0089, 0.0076, 0.0064, 0.0052],
          curls: [0.24, 0.3, 0.2],
          splay: 0.02,
        },
        {
          x: -thumbSign * 0.012,
          len: [0.041, 0.026, 0.02],
          rad: [0.0084, 0.0072, 0.0061, 0.0049],
          curls: [0.32, 0.36, 0.22],
          splay: -0.04,
        },
        {
          x: -thumbSign * 0.031,
          len: [0.032, 0.02, 0.017],
          rad: [0.0072, 0.0062, 0.0052, 0.0043],
          curls: [0.4, 0.42, 0.24],
          splay: -0.1,
        },
      ];

  const indexTipLocal = new THREE.Vector3();
  fDefs.forEach((fd, fIdx) => {
    const p0 = new THREE.Vector3(fd.x, 0.0, pLen - 0.014);
    let ang = 0.0;
    let cur = p0.clone();
    const pts = [p0];
    for (let s = 0; s < 3; s++) {
      ang += fd.curls[s];
      const dz = Math.cos(ang) * fd.len[s];
      const dy = -Math.sin(ang) * fd.len[s];
      const dx = fd.splay * fd.len[s];
      cur = new THREE.Vector3(cur.x + dx, cur.y + dy, cur.z + dz);
      pts.push(cur);
    }
    if (fIdx === 0) indexTipLocal.copy(pts[3]);
    handGroup.add(buildArticulatedDigit(pts, fd.rad, nailMat, skinMat, false));
  });

  const thPts = isLeft
    ? [
        new THREE.Vector3(thumbSign * 0.026, -0.008, 0.026),
        new THREE.Vector3(thumbSign * 0.044, -0.022, 0.056),
        new THREE.Vector3(thumbSign * 0.04, -0.032, 0.088),
        new THREE.Vector3(thumbSign * 0.031, -0.03, 0.118),
      ]
    : [
        new THREE.Vector3(thumbSign * 0.026, -0.008, 0.026),
        new THREE.Vector3(thumbSign * 0.049, -0.018, 0.054),
        new THREE.Vector3(thumbSign * 0.052, -0.026, 0.082),
        new THREE.Vector3(thumbSign * 0.046, -0.031, 0.106),
      ];
  const thumbTipLocal = thPts[3].clone();
  handGroup.add(
    buildArticulatedDigit(thPts, [0.0125, 0.0102, 0.0086, 0.0072], nailMat, skinMat, true)
  );

  const webGeo = buildGridGeo(6, 5, (u, v, out) => {
    const a = new THREE.Vector3(thumbSign * 0.03, -0.006, 0.056);
    const b = new THREE.Vector3(thumbSign * 0.04, -0.018, 0.068);
    const c = new THREE.Vector3(thumbSign * 0.029, -0.001, pLen - 0.01);
    const pTop = new THREE.Vector3().lerpVectors(a, c, u);
    const pBot = new THREE.Vector3().lerpVectors(b, c, u);
    const p = new THREE.Vector3().lerpVectors(pTop, pBot, v);
    out.x = p.x;
    out.y = p.y;
    out.z = p.z;
    out.r = 0.88;
    out.g = 0.84;
    out.b = 0.83;
  });
  const webMat = skinMat.clone();
  webMat.side = THREE.DoubleSide;
  extra.materials.push(webMat);
  handGroup.add(new THREE.Mesh(webGeo, webMat));

  const pinchLocal = indexTipLocal.clone().lerp(thumbTipLocal, 0.5);

  return {
    root,
    forearmMesh,
    bandageMeshes,
    bandageTailMesh,
    hand: handGroup,
    armCurve,
    pinchLocal,
    restHandPos: handGroup.position.clone(),
    restHandQuat: handGroup.quaternion.clone(),
  };
}

/* ============================================================
   6. CUERDA TRENZADA DE 3 CABOS, VERLET MULTI-SEGMENTO Y BOTAS
   ============================================================ */
export function buildTwistedCord(
  curve: THREE.CatmullRomCurve3,
  radius: number,
  turns: number,
  tSegs: number,
  rSegs: number
): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(tSegs, false);
  const geo = buildGridGeo(
    rSegs * 3,
    tSegs,
    (u, v, out) => {
      const th = u * Math.PI * 2.0;
      const pt = curve.getPointAt(v);
      const fi = Math.min(tSegs, Math.round(v * tSegs));
      const N = frames.normals[fi];
      const B = frames.binormals[fi];
      const twist = th - v * turns * Math.PI * 2.0;
      const lobe = Math.abs(Math.cos(twist * 1.5));
      const rr = radius * (0.64 + 0.44 * safePow(lobe, 0.55));
      const ca = Math.cos(th);
      const sa = Math.sin(th);
      out.x = pt.x + (N.x * ca + B.x * sa) * rr;
      out.y = pt.y + (N.y * ca + B.y * sa) * rr;
      out.z = pt.z + (N.z * ca + B.z * sa) * rr;
      const ao = 0.56 + 0.44 * safePow(lobe, 0.72);
      out.r = ao;
      out.g = ao;
      out.b = ao;
    },
    { uScale: 1.0, vScale: turns * 0.45, weldSeam: true }
  );
  geo.computeVertexNormals();
  const pos = geo.attributes.position.array as Float32Array;
  const nrm = geo.attributes.normal.array as Float32Array;
  let sum = 0.0;
  for (let i = 0; i < pos.length; i += 3) {
    const fi = Math.min(tSegs, Math.floor(i / 3 / (rSegs * 3 + 1)));
    const cp = curve.getPointAt(fi / tSegs);
    sum += nrm[i] * (pos[i] - cp.x) + nrm[i + 1] * (pos[i + 1] - cp.y) + nrm[i + 2] * (pos[i + 2] - cp.z);
  }
  if (sum < 0.0) {
    flipGeoIndices(geo);
    geo.computeVertexNormals();
    weldSeamNormals(geo, rSegs * 3, tSegs);
  }
  return geo;
}

export function createFranciscanKnot(ropeMat: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(0.0145, 0.0046, 8, 16), ropeMat);
    t.rotation.x = Math.PI * 0.5;
    t.position.y = (i - 1) * 0.0085;
    t.castShadow = true;
    g.add(t);
  }
  return g;
}

export function buildDynamicTwistedCordGeo(
  len: number,
  radius: number,
  turns: number,
  tSegs: number,
  rSegs: number
): THREE.BufferGeometry {
  const straight = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -len, 0),
  ]);
  const geo = buildTwistedCord(straight, radius, turns, tSegs, rSegs);
  geo.computeVertexNormals();
  const pos = geo.attributes.position.array as Float32Array;
  const nrm = geo.attributes.normal.array as Float32Array;
  const count = geo.attributes.position.count;
  const tNorm = new Float32Array(count);
  const offX = new Float32Array(count);
  const offZ = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    offX[i] = pos[i3];
    tNorm[i] = clamp(-pos[i3 + 1] / (len || 1.0), 0.0, 1.0);
    offZ[i] = pos[i3 + 2];
  }
  geo.userData = {
    tNorm,
    offX,
    offZ,
    restN: new Float32Array(nrm),
  } satisfies DynamicCordGeoData;
  return geo;
}

export function buildDynamicThinCordGeo(
  len: number,
  radius: number,
  tSegs: number,
  rSegs: number
): THREE.BufferGeometry {
  const geo = buildGridGeo(
    rSegs,
    tSegs,
    (u, v, out) => {
      const a = u * Math.PI * 2.0;
      out.x = Math.cos(a) * radius;
      out.y = -v * len;
      out.z = Math.sin(a) * radius;
      out.u = u;
      out.v = v * 3.0;
    },
    { weldSeam: true }
  );
  ensureOutwardRadial(geo, true, 0, 0);
  weldSeamNormals(geo, rSegs, tSegs);
  const pos = geo.attributes.position.array as Float32Array;
  const nrm = geo.attributes.normal.array as Float32Array;
  const count = geo.attributes.position.count;
  const tNorm = new Float32Array(count);
  const offX = new Float32Array(count);
  const offZ = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    offX[i] = pos[i3];
    tNorm[i] = clamp(-pos[i3 + 1] / (len || 1.0), 0.0, 1.0);
    offZ[i] = pos[i3 + 2];
  }
  geo.userData = {
    tNorm,
    offX,
    offZ,
    restN: new Float32Array(nrm),
  } satisfies DynamicCordGeoData;
  return geo;
}

export function updateDynamicCordMesh(
  mesh: THREE.Mesh,
  chain: VerletChain,
  maxNodeIdx?: number
): void {
  const geo = mesh.geometry;
  const ud = geo.userData as DynamicCordGeoData;
  const pAttr = geo.attributes.position as THREE.BufferAttribute;
  const nAttr = geo.attributes.normal as THREE.BufferAttribute;
  const pArr = pAttr.array as Float32Array;
  const nArr = nAttr.array as Float32Array;
  const tNorm = ud.tNorm;
  const offX = ud.offX;
  const offZ = ud.offZ;
  const restN = ud.restN;
  for (let i = 0; i < pAttr.count; i++) {
    sampleVerletChain(chain, tNorm[i], maxNodeIdx, _cordSampleP, _cordSampleF);
    const ox = offX[i];
    const oz = offZ[i];
    const i3 = i * 3;
    pArr[i3] = _cordSampleP.x + _cordSampleF.nx * ox + _cordSampleF.bx * oz;
    pArr[i3 + 1] = _cordSampleP.y + _cordSampleF.ny * ox + _cordSampleF.by * oz;
    pArr[i3 + 2] = _cordSampleP.z + _cordSampleF.nz * ox + _cordSampleF.bz * oz;
    const rnx = restN[i3];
    const rny = restN[i3 + 1];
    const rnz = restN[i3 + 2];
    const vx = _cordSampleF.nx * rnx + -_cordSampleF.tx * rny + _cordSampleF.bx * rnz;
    const vy = _cordSampleF.ny * rnx + -_cordSampleF.ty * rny + _cordSampleF.by * rnz;
    const vz = _cordSampleF.nz * rnx + -_cordSampleF.tz * rny + _cordSampleF.bz * rnz;
    const inv = 1.0 / (Math.hypot(vx, vy, vz) || 1.0);
    nArr[i3] = vx * inv;
    nArr[i3 + 1] = vy * inv;
    nArr[i3 + 2] = vz * inv;
  }
  pAttr.needsUpdate = true;
  nAttr.needsUpdate = true;
}

export function createCordAndTassels(
  ropeMat: THREE.MeshStandardMaterial,
  dynamicParent: THREE.Group
): CordAndTasselsResult {
  const group = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  const tmp: Vec3Like = { x: 0, y: 0, z: 0 };
  for (let i = 0; i <= 40; i++) {
    const theta = (i / 40) * Math.PI * 2.0;
    evalBeltSurfacePoint(theta, BELT_Y, tmp);
    const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
    pts.push(
      new THREE.Vector3(tmp.x + (tmp.x / rad) * 0.009, tmp.y, tmp.z + (tmp.z / rad) * 0.009)
    );
  }
  const beltMesh = new THREE.Mesh(
    buildTwistedCord(new THREE.CatmullRomCurve3(pts, true), 0.0115, 22, 128, 7),
    ropeMat
  );
  beltMesh.castShadow = true;
  beltMesh.receiveShadow = true;
  group.add(beltMesh);

  const knotPos = evalBeltSurfacePoint(-0.34, BELT_Y, { x: 0, y: 0, z: 0 });
  const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.017, 0.0068, 28, 8, 2, 3), ropeMat);
  knot.position.set(knotPos.x - 0.006, knotPos.y - 0.002, knotPos.z + 0.016);
  knot.scale.set(1.0, 0.85, 0.72);
  knot.castShadow = true;
  group.add(knot);

  const tails: CordTailItem[] = [];
  const configs = [
    { dx: -0.016, dz: 0.025, len: 0.54, knots: [0.36, 0.62, 0.84], drag: 0.986 },
    { dx: 0.012, dz: 0.029, len: 0.46, knots: [0.42, 0.74], drag: 0.984 },
  ];
  const nodeCount = 10;
  configs.forEach((cfg, idx) => {
    const restAnchor = new THREE.Vector3(
      knotPos.x + cfg.dx,
      knotPos.y - 0.008,
      knotPos.z + cfg.dz
    );
    const segLen = cfg.len / (nodeCount - 1);
    const segLens: number[] = [];
    const radii: number[] = [];
    for (let s = 0; s < nodeCount - 1; s++) segLens.push(segLen);
    for (let ni = 0; ni < nodeCount; ni++) {
      const tn = ni / (nodeCount - 1);
      let rCol = 0.0145;
      for (let ki = 0; ki < cfg.knots.length; ki++) {
        if (Math.abs(tn - cfg.knots[ki]) < 0.095) rCol = Math.max(rCol, 0.0235);
      }
      radii.push(rCol);
    }

    const chain = createVerletChain(nodeCount, segLens, radii);
    const cordMesh = new THREE.Mesh(
      buildDynamicTwistedCordGeo(cfg.len, 0.0082, 11, 48, 6),
      ropeMat
    );
    cordMesh.castShadow = true;
    cordMesh.receiveShadow = true;
    dynamicParent.add(cordMesh);

    const knotMeshes = cfg.knots.map((kt) => {
      const kn = createFranciscanKnot(ropeMat);
      dynamicParent.add(kn);
      return { t: kt, group: kn };
    });

    const tasselGroup = new THREE.Group();
    const tasselFibers: TasselFiberItem[] = [];
    for (let f = 0; f < 6; f++) {
      const fa = (f / 6) * Math.PI * 2;
      const fg = new THREE.CylinderGeometry(0.0018, 0.00045, 0.042, 5);
      fg.translate(0, -0.021, 0);
      const fm = new THREE.Mesh(fg, ropeMat);
      fm.position.set(Math.cos(fa) * 0.0038, 0, Math.sin(fa) * 0.0038);
      const baseRx = Math.sin(fa) * 0.24;
      const baseRz = Math.cos(fa) * 0.24;
      fm.rotation.set(baseRx, 0, baseRz);
      tasselGroup.add(fm);
      tasselFibers.push({ mesh: fm, baseRx, baseRz, fa });
    }
    dynamicParent.add(tasselGroup);

    tails.push({
      restAnchor,
      chain,
      cordMesh,
      knotMeshes,
      tasselGroup,
      tasselFibers,
      drag: cfg.drag,
      phaseOff: idx * 1.4,
    });
  });

  return { group, tails };
}

export function createBoot(leatherMat: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group();
  const sole = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.022, 0.235), leatherMat);
  sole.position.set(0, 0.011, 0.036);
  sole.castShadow = true;
  sole.receiveShadow = true;
  g.add(sole);
  const vamp = new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), leatherMat);
  vamp.scale.set(0.84, 0.72, 1.56);
  vamp.position.set(0, 0.046, 0.068);
  vamp.castShadow = true;
  g.add(vamp);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.05, 0.26, 16), leatherMat);
  shaft.position.set(0, 0.16, 0.0);
  shaft.castShadow = true;
  g.add(shaft);
  return g;
}

export function createGothicRosary(
  ironMat: THREE.MeshStandardMaterial,
  beadMat: THREE.MeshStandardMaterial
): GothicRosaryResult {
  const topPivot = new THREE.Group();
  const loopPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = (i / 20) * Math.PI * 2.0;
    loopPts.push(
      new THREE.Vector3(
        Math.sin(t) * 0.036,
        -0.112 + Math.cos(t) * 0.11,
        Math.sin(t * 2.0) * 0.004
      )
    );
  }
  const loopCurve = new THREE.CatmullRomCurve3(loopPts, true);
  const chainMesh = new THREE.Mesh(new THREE.TubeGeometry(loopCurve, 44, 0.0014, 6, true), ironMat);
  chainMesh.castShadow = true;
  topPivot.add(chainMesh);

  const beadGeo = new THREE.SphereGeometry(0.0048, 8, 8);
  for (let b = 0; b < 24; b++) {
    const bp = loopCurve.getPointAt(b / 24);
    const bm = new THREE.Mesh(beadGeo, b % 6 === 0 ? ironMat : beadMat);
    bm.position.copy(bp);
    bm.scale.setScalar(b % 6 === 0 ? 1.25 : 1.0);
    bm.castShadow = true;
    topPivot.add(bm);
  }

  const botPivot = new THREE.Group();
  botPivot.position.set(0, -0.222, 0);
  topPivot.add(botPivot);

  const centerMedal = new THREE.Mesh(new THREE.OctahedronGeometry(0.009, 0), ironMat);
  centerMedal.castShadow = true;
  botPivot.add(centerMedal);

  const tailMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.095, 6), ironMat);
  tailMesh.position.y = -0.048;
  botPivot.add(tailMesh);
  for (let k = 0; k < 3; k++) {
    const kb = new THREE.Mesh(beadGeo, beadMat);
    kb.position.y = -0.022 - k * 0.024;
    kb.castShadow = true;
    botPivot.add(kb);
  }

  const crossG = new THREE.Group();
  crossG.position.y = -0.118;
  const vert = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.088, 0.0045), ironMat);
  const horiz = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.007, 0.0045), ironMat);
  horiz.position.y = 0.015;
  vert.castShadow = true;
  horiz.castShadow = true;
  crossG.add(vert);
  crossG.add(horiz);
  const endGeo = new THREE.OctahedronGeometry(0.0055, 0);
  [
    [0, 0.046],
    [0, -0.046],
    [-0.03, 0.015],
    [0.03, 0.015],
  ].forEach((ep) => {
    const tip = new THREE.Mesh(endGeo, ironMat);
    tip.position.set(ep[0], ep[1], 0);
    crossG.add(tip);
  });
  botPivot.add(crossG);

  return { topPivot, botPivot };
}

/* ============================================================
   7. DECORACIÓN MACABRA, PENTAGRAMA 1:1 Y RELIQUIAS VERLET
   ============================================================ */
function buildBoneBundleRelic(
  boneMat: THREE.MeshStandardMaterial,
  ironMat: THREE.MeshStandardMaterial
): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0038, 0.0034, 0.068 + (i % 2) * 0.012, 8),
      boneMat
    );
    const topE = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6), boneMat);
    topE.position.y = 0.034;
    topE.scale.set(1.25, 0.8, 0.9);
    const botE = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6), boneMat);
    botE.position.y = -0.034;
    botE.scale.set(1.25, 0.8, 0.9);
    b.add(shaft);
    b.add(topE);
    b.add(botE);
    b.position.set((i - 1) * 0.007, -0.038, (i % 2) * 0.004);
    b.rotation.z = (i - 1) * 0.14;
    g.add(b);
  }
  const wire = new THREE.Mesh(new THREE.TorusGeometry(0.013, 0.0019, 6, 14), ironMat);
  wire.rotation.x = Math.PI * 0.5;
  wire.position.y = -0.032;
  g.add(wire);
  return g;
}

function buildIronReliquaryCage(
  ironMat: THREE.MeshStandardMaterial,
  boneMat: THREE.MeshStandardMaterial,
  waxMat: THREE.MeshStandardMaterial
): THREE.Group {
  const g = new THREE.Group();
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.019, 0.022, 6), ironMat);
  cap.position.y = -0.014;
  const base = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.02, 6), ironMat);
  base.rotation.x = Math.PI;
  base.position.y = -0.072;
  g.add(cap);
  g.add(base);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0014, 0.044, 5), ironMat);
    bar.position.set(Math.cos(a) * 0.0155, -0.043, Math.sin(a) * 0.0155);
    g.add(bar);
  }
  const shard = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0068, 0.03, 6), boneMat);
  shard.position.y = -0.043;
  shard.rotation.z = 0.15;
  g.add(shard);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 8), waxMat);
  core.position.y = -0.028;
  g.add(core);
  return g;
}

function buildWaxSealParchment(
  waxMat: THREE.MeshStandardMaterial,
  parchMat: THREE.MeshStandardMaterial,
  ironMat: THREE.MeshStandardMaterial
): THREE.Group {
  const g = new THREE.Group();
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.092, 4, 8), parchMat);
  const sp = strip.geometry.attributes.position.array as Float32Array;
  for (let i = 0; i < sp.length; i += 3) {
    const y = sp[i + 1];
    sp[i + 2] = Math.sin(y * 42.0) * 0.0032 + Math.abs(sp[i]) * 0.1;
    if (y < -0.038) sp[i] *= 0.76 + Math.sin(i * 1.9) * 0.2;
  }
  strip.geometry.computeVertexNormals();
  strip.position.y = -0.05;
  g.add(strip);

  const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.0165, 0.0068, 12), waxMat);
  wax.rotation.x = Math.PI * 0.5;
  wax.position.set(0, -0.024, 0.006);
  g.add(wax);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.013, 0.0024, 6, 12), waxMat);
  rim.position.set(0, -0.024, 0.009);
  g.add(rim);
  const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.0026, 0.014, 0.002), ironMat);
  crossBar.position.set(0, -0.024, 0.01);
  const crossArm = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.0026, 0.002), ironMat);
  crossArm.position.set(0, -0.027, 0.01);
  g.add(crossBar);
  g.add(crossArm);
  return g;
}

function buildCoffinNailsRelic(ironMat: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group();
  [
    [-0.004, 0.18],
    [0.004, -0.22],
    [0.0, 0.02],
  ].forEach((cfg, idx) => {
    const n = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0008, 0.088, 4), ironMat);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.0042, 0.01), ironMat);
    head.position.y = 0.044;
    n.add(shaft);
    n.add(head);
    n.position.set(cfg[0], -0.044, idx * 0.0025);
    n.rotation.z = cfg[1];
    g.add(n);
  });
  const bind = new THREE.Mesh(new THREE.TorusGeometry(0.009, 0.0018, 6, 12), ironMat);
  bind.rotation.x = Math.PI * 0.5;
  bind.position.y = -0.024;
  g.add(bind);
  return g;
}

interface AttachRelicOpts {
  relicMidLen?: number;
  relicBotLen?: number;
  relicClearance?: number;
  tipClearance?: number;
  drag?: number;
  gain?: number;
  twistMax?: number;
  airScale?: number;
}

function attachBeltRelic(
  beltParent: THREE.Group,
  dynamicParent: THREE.Group,
  theta: number,
  cordLen: number,
  buildFn: () => THREE.Group,
  cordMat: THREE.MeshStandardMaterial,
  ironMat: THREE.MeshStandardMaterial,
  opts: AttachRelicOpts
): RelicItem {
  const anchor = evalBeltSurfacePoint(theta, BELT_Y - 0.01, { x: 0, y: 0, z: 0 });
  const outward = new THREE.Vector3(anchor.x, 0, anchor.z).normalize();
  const restAnchor = new THREE.Vector3(
    anchor.x + outward.x * 0.02,
    anchor.y,
    anchor.z + outward.z * 0.02
  );

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0072, 0.0019, 6, 12), ironMat);
  ring.position.copy(restAnchor);
  ring.lookAt(restAnchor.clone().add(outward));
  beltParent.add(ring);

  const cordNodes = 7;
  const totalNodes = cordNodes + 2;
  const segLens: number[] = [];
  const radii: number[] = [];
  const cStep = cordLen / (cordNodes - 1);
  for (let i = 0; i < cordNodes - 1; i++) segLens.push(cStep);
  segLens.push(opts.relicMidLen ?? 0.044);
  segLens.push(opts.relicBotLen ?? 0.046);
  for (let ni = 0; ni < cordNodes - 1; ni++) radii.push(0.0095);
  radii.push(opts.relicClearance ?? 0.021);
  radii.push(opts.relicClearance ?? 0.021);
  radii.push(opts.tipClearance ?? 0.019);

  const chain = createVerletChain(totalNodes, segLens, radii);
  const cordMesh = new THREE.Mesh(buildDynamicThinCordGeo(cordLen, 0.0022, 12, 6), cordMat);
  cordMesh.castShadow = true;
  dynamicParent.add(cordMesh);

  const relicGroup = buildFn();
  relicGroup.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  dynamicParent.add(relicGroup);

  return {
    restAnchor,
    outward,
    chain,
    cordNodes,
    cordMesh,
    relicGroup,
    drag: opts.drag ?? 0.98,
    gain: opts.gain ?? 1.0,
    twistMax: opts.twistMax ?? 0.22,
    twistSpring: { x: 0, v: 0 },
    airScale: opts.airScale ?? 1.0,
  };
}

export function createOccultDecorations(
  monk: THREE.Group,
  upperBodyOffset: THREE.Group,
  beltParent: THREE.Group,
  mats: MonkMaterialPack
): OccultDecorationsResult {
  const { boneMat, ironMat, waxMat, parchMat, cordMat, sigilMat, trimMat, hemTrimMat } = mats;

  /* 1. Pentagrama ocultista circular 1:1 en la espalda alta de la esclavina */
  const v0 = 0.52;
  const R = 0.094;
  const eps = 0.008;
  const pT1 = evalShoulderCapeSurface(Math.PI + eps, v0, { x: 0, y: 0, z: 0 });
  const pT0 = evalShoulderCapeSurface(Math.PI - eps, v0, { x: 0, y: 0, z: 0 });
  const dThetaLen = Math.hypot(pT1.x - pT0.x, pT1.y - pT0.y, pT1.z - pT0.z) / (2.0 * eps);
  const pV1 = evalShoulderCapeSurface(Math.PI, v0 + eps, { x: 0, y: 0, z: 0 });
  const pV0 = evalShoulderCapeSurface(Math.PI, v0 - eps, { x: 0, y: 0, z: 0 });
  const dVLen = Math.hypot(pV1.x - pV0.x, pV1.y - pV0.y, pV1.z - pV0.z) / (2.0 * eps);

  const sPt: Vec3Like = { x: 0, y: 0, z: 0 };
  const sigRefC: number[] = [];
  const sigRefU: number[] = [];
  const sigRefV: number[] = [];
  const sigilGeo = buildGridGeo(
    24,
    24,
    (u, v, out) => {
      const su = u * 2.0 - 1.0;
      const sv = v * 2.0 - 1.0;
      const theta = Math.PI + (su * R) / dThetaLen;
      const vv = clamp(v0 + (sv * R) / dVLen, 0.08, 0.92);
      evalShoulderCapeSurface(theta, vv, sPt);
      const pA = evalShoulderCapeSurface(theta + 0.012, vv, { x: 0, y: 0, z: 0 });
      const pB = evalShoulderCapeSurface(theta, clamp(vv + 0.012, 0.08, 0.96), {
        x: 0,
        y: 0,
        z: 0,
      });
      sigRefC.push(sPt.x, sPt.y, sPt.z);
      sigRefU.push(pA.x, pA.y, pA.z);
      sigRefV.push(pB.x, pB.y, pB.z);
      const tU = new THREE.Vector3(pA.x - sPt.x, pA.y - sPt.y, pA.z - sPt.z);
      const tV = new THREE.Vector3(pB.x - sPt.x, pB.y - sPt.y, pB.z - sPt.z);
      const nrm = new THREE.Vector3().crossVectors(tU, tV).normalize();
      if (nrm.z > 0) nrm.negate();
      out.x = sPt.x + nrm.x * 0.0038;
      out.y = sPt.y + nrm.y * 0.0038;
      out.z = sPt.z + nrm.z * 0.0038;
      out.u = u;
      out.v = v;
    },
    { uScale: 1, vScale: 1 }
  );
  sigilGeo.computeVertexNormals();
  const sn = sigilGeo.attributes.normal.array as Float32Array;
  let sumZ = 0.0;
  for (let si = 2; si < sn.length; si += 3) sumZ += sn[si];
  if (sumZ > 0) {
    flipGeoIndices(sigilGeo);
    sigilGeo.computeVertexNormals();
  }

  const backSigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
  upperBodyOffset.add(backSigilMesh);

  /* 2. Ribetes sutiles en bordes de ambos escapulares */
  function buildScapularTrim(centerTheta: number): THREE.Mesh {
    const tmp: Vec3Like = { x: 0, y: 0, z: 0 };
    const halfW = 0.365;
    const g = buildGridGeo(
      12,
      36,
      (u, v, out) => {
        const y = lerp(0.125, 1.32, v);
        const th = centerTheta + (u - 0.5) * 2.0 * halfW;
        evalRobePoint(th, y, tmp);
        const rad = Math.hypot(tmp.x, tmp.z) || 1.0;
        out.x = tmp.x + (tmp.x / rad) * 0.0112;
        out.y = tmp.y;
        out.z = tmp.z + (tmp.z / rad) * 0.0112;
        out.u = u;
        out.v = v * 2.2;
      },
      { autoRadial: true }
    );
    return new THREE.Mesh(g, trimMat);
  }
  const scapFrontTrim = buildScapularTrim(0.0);
  const scapBackTrim = buildScapularTrim(Math.PI);
  monk.add(scapFrontTrim);
  monk.add(scapBackTrim);

  /* 3. Cenefa ritual con barro/ceniza y arcos ojivales en el bajo de la falda */
  const hTmp: Vec3Like = { x: 0, y: 0, z: 0 };
  const hemTrimGeo = buildGridGeo(
    72,
    6,
    (u, v, out) => {
      const th = u * Math.PI * 2.0;
      const y = lerp(0.054, 0.235, v);
      evalRobePoint(th, y, hTmp);
      const rad = Math.hypot(hTmp.x, hTmp.z) || 1.0;
      out.x = hTmp.x + (hTmp.x / rad) * 0.0045;
      out.y = hTmp.y;
      out.z = hTmp.z + (hTmp.z / rad) * 0.0045;
      out.u = u;
      out.v = v;
    },
    { autoRadial: true, weldSeam: true }
  );
  const hemTrimMesh = new THREE.Mesh(hemTrimGeo, hemTrimMat);
  monk.add(hemTrimMesh);

  /* 4. Cuatro reliquias macabras asimétricas con cadena Verlet propia */
  const relics: RelicItem[] = [
    attachBeltRelic(
      beltParent,
      monk,
      2.2,
      0.145,
      () => buildBoneBundleRelic(boneMat, ironMat),
      cordMat,
      ironMat,
      {
        relicMidLen: 0.042,
        relicBotLen: 0.04,
        relicClearance: 0.019,
        tipClearance: 0.018,
        drag: 0.98,
        gain: 1.15,
        twistMax: 0.24,
        airScale: 0.9,
      }
    ),
    attachBeltRelic(
      beltParent,
      monk,
      2.74,
      0.175,
      () => buildIronReliquaryCage(ironMat, boneMat, waxMat),
      cordMat,
      ironMat,
      {
        relicMidLen: 0.044,
        relicBotLen: 0.044,
        relicClearance: 0.025,
        tipClearance: 0.023,
        drag: 0.988,
        gain: 1.25,
        twistMax: 0.3,
        airScale: 0.7,
      }
    ),
    attachBeltRelic(
      beltParent,
      monk,
      -2.35,
      0.13,
      () => buildWaxSealParchment(waxMat, parchMat, ironMat),
      cordMat,
      ironMat,
      {
        relicMidLen: 0.048,
        relicBotLen: 0.05,
        relicClearance: 0.021,
        tipClearance: 0.019,
        drag: 0.968,
        gain: 1.35,
        twistMax: 0.12,
        airScale: 1.45,
      }
    ),
    attachBeltRelic(
      beltParent,
      monk,
      -1.42,
      0.14,
      () => buildCoffinNailsRelic(ironMat),
      cordMat,
      ironMat,
      {
        relicMidLen: 0.044,
        relicBotLen: 0.046,
        relicClearance: 0.019,
        tipClearance: 0.018,
        drag: 0.984,
        gain: 1.18,
        twistMax: 0.22,
        airScale: 0.85,
      }
    ),
  ];

  return {
    ironMat,
    backSigilMesh,
    backSigilRefC: new Float32Array(sigRefC),
    backSigilRefU: new Float32Array(sigRefU),
    backSigilRefV: new Float32Array(sigRefV),
    scapFrontTrim,
    scapBackTrim,
    hemTrimMesh,
    relics,
  };
}
