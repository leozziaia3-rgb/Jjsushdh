/**
 * Faithful, GPU-optimized port of the Rosso Magma 3D Hypercar for UMBRA:
 * - Preserves every parametric Class-A surface, S-duct hood, double-bubble roof & dorsal snorkel,
 *   flying buttresses, visible V12 engine bay, swan-neck NACA wing, quad burnt Inconel exhausts,
 *   Alcántara cockpit + digital cluster, LED Matrix headlights, continuous OLED tail bar,
 *   and 4 steerable/rolling Twin-Y forged bronze wheels with carbon-ceramic rotors & gold calipers.
 * - Tuned for Adreno 710 / mobile fluidity:
 *   * Reuses UMBRA's live scene.environment (zero duplicate PMREM / HDR envmap).
 *   * Static-batches all rigid non-wheel meshes via batchStaticMeshes (~180 → ~22 draw calls!).
 *   * Compact procedural PBR textures (256px / max 4x anisotropy).
 *   * Keeps castShadow strictly on primary outer body/wheel silhouettes (never tiny interior parts).
 *   * Tags transparent/cutout meshes skipAO = true so OpaqueOnlyGTAOPass skips them cleanly.
 */

import * as THREE from 'three';
import { batchStaticMeshes, type StaticBatchResult } from '../utils/staticBatch';

const DIM = {
  Z_FRONT_AXLE: 1.36,
  Z_REAR_AXLE: -1.34,
  X_WHEEL_F: 0.835,
  X_WHEEL_R: 0.855,
  R_TIRE_F: 0.340,
  R_TIRE_R: 0.362,
  R_RIM_F: 0.254,
  R_RIM_R: 0.268,
  W_TIRE_F: 0.265,
  W_TIRE_R: 0.335,
  R_ARCH_F: 0.376,
  R_ARCH_R: 0.398,
  AXLE_DROP: 0.004,
} as const;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function evalSpline1D(pts: readonly (readonly [number, number])[], z: number): number {
  const n = pts.length;
  if (z <= pts[0][0]) return pts[0][1];
  if (z >= pts[n - 1][0]) return pts[n - 1][1];
  let i = 0;
  while (i < n - 2 && z > pts[i + 1][0]) i++;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[i + 1];
  const p3 = pts[Math.min(n - 1, i + 2)];
  const t = clamp((z - p1[0]) / Math.max(1e-6, p2[0] - p1[0]), 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
  );
}

function makeCurve3(arr: readonly (readonly [number, number, number])[]): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(
    arr.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    false,
    'centripetal'
  );
}

function buildSurface(
  uSegs: number,
  vSegs: number,
  evalFn: (u: number, v: number) => number[],
  flip = false
): THREE.BufferGeometry {
  const cols = uSegs + 1;
  const rows = vSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices = new Uint32Array(uSegs * vSegs * 6);

  let pi = 0;
  let ti = 0;
  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const p = evalFn(u, v);
      positions[pi++] = p[0];
      positions[pi++] = p[1];
      positions[pi++] = p[2];
      uvs[ti++] = p.length > 3 ? p[3] : u;
      uvs[ti++] = p.length > 4 ? p[4] : v;
    }
  }

  let ii = 0;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * cols + iu;
      const b = a + 1;
      const d = (iv + 1) * cols + iu;
      const c = d + 1;
      if (!flip) {
        indices[ii++] = a;
        indices[ii++] = b;
        indices[ii++] = d;
        indices[ii++] = b;
        indices[ii++] = c;
        indices[ii++] = d;
      } else {
        indices[ii++] = a;
        indices[ii++] = d;
        indices[ii++] = b;
        indices[ii++] = b;
        indices[ii++] = d;
        indices[ii++] = c;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function mirrorGeoX(srcGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = srcGeo.clone();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
  }
  pos.needsUpdate = true;
  if (geo.index) {
    const idx = geo.index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function addMirroredMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  name = '',
  cast = true,
  receive = true
): [THREE.Mesh, THREE.Mesh] {
  const r = new THREE.Mesh(geo, mat);
  r.castShadow = cast;
  r.receiveShadow = receive;
  if (name) r.name = name + '_R';
  parent.add(r);

  const l = new THREE.Mesh(mirrorGeoX(geo), mat);
  l.castShadow = cast;
  l.receiveShadow = receive;
  if (name) l.name = name + '_L';
  parent.add(l);
  return [r, l];
}

const ENV_PTS = {
  xShoulder: [
    [-2.14, 0.875], [-1.90, 0.968], [-1.62, 1.028], [-1.34, 1.045],
    [-0.95, 1.028], [-0.55, 0.975], [-0.15, 0.885], [0.35, 0.892],
    [0.82, 0.945], [1.12, 0.974], [1.36, 0.985], [1.66, 0.960],
    [1.92, 0.892], [2.14, 0.775], [2.27, 0.540], [2.32, 0.300],
  ],
  xWaist: [
    [-2.14, 0.840], [-1.82, 0.935], [-1.34, 1.025], [-0.82, 0.960],
    [-0.38, 0.775], [0.05, 0.785], [0.55, 0.835], [0.95, 0.925],
    [1.36, 0.965], [1.80, 0.895], [2.14, 0.735], [2.32, 0.280],
  ],
  xSill: [
    [-2.14, 0.805], [-1.72, 0.918], [-1.34, 0.960], [-0.85, 0.968],
    [-0.25, 0.942], [0.45, 0.938], [0.95, 0.945], [1.36, 0.945],
    [1.82, 0.878], [2.16, 0.720], [2.32, 0.260],
  ],
  yBelt: [
    [-2.14, 0.855], [-1.84, 0.902], [-1.34, 0.942], [-0.86, 0.918],
    [-0.36, 0.852], [0.22, 0.818], [0.76, 0.794], [1.08, 0.782],
    [1.36, 0.772], [1.66, 0.718], [1.94, 0.608], [2.18, 0.455], [2.32, 0.352],
  ],
  ySill: [
    [-2.14, 0.300], [-1.85, 0.165], [-1.62, 0.125], [-0.80, 0.112],
    [0.00, 0.104], [0.85, 0.102], [1.65, 0.108], [2.12, 0.122], [2.32, 0.145],
  ],
  yHoodCenter: [
    [0.92, 0.735], [1.18, 0.704], [1.45, 0.658], [1.74, 0.598],
    [2.02, 0.502], [2.22, 0.405], [2.33, 0.335],
  ],
  xHoodEdge: [
    [0.92, 0.610], [1.22, 0.560], [1.54, 0.500], [1.84, 0.430],
    [2.12, 0.365], [2.30, 0.240],
  ],
  yRoofCenter: [
    [-2.14, 0.865], [-1.96, 0.822], [-1.52, 0.875], [-1.05, 0.962],
    [-0.55, 1.062], [-0.12, 1.118], [0.16, 1.125], [0.46, 1.058],
    [0.74, 0.892], [0.92, 0.735],
  ],
  xCabinBase: [
    [-2.04, 0.440], [-1.62, 0.485], [-1.15, 0.545], [-0.62, 0.620],
    [-0.08, 0.680], [0.42, 0.668], [0.76, 0.635], [0.92, 0.610],
  ],
  xRoofTop: [
    [-1.92, 0.280], [-1.42, 0.335], [-0.88, 0.390], [-0.30, 0.455],
    [0.18, 0.478], [0.56, 0.465], [0.88, 0.495],
  ],
} as const;

const env = {
  xShoulder: (z: number) => evalSpline1D(ENV_PTS.xShoulder, z),
  xWaist: (z: number) => evalSpline1D(ENV_PTS.xWaist, z),
  xSill: (z: number) => evalSpline1D(ENV_PTS.xSill, z),
  yBelt: (z: number) => evalSpline1D(ENV_PTS.yBelt, z),
  ySill: (z: number) => evalSpline1D(ENV_PTS.ySill, z),
  yHoodCenter: (z: number) => evalSpline1D(ENV_PTS.yHoodCenter, z),
  xHoodEdge: (z: number) => evalSpline1D(ENV_PTS.xHoodEdge, z),
  yRoofCenter: (z: number) => evalSpline1D(ENV_PTS.yRoofCenter, z),
  xCabinBase: (z: number) => evalSpline1D(ENV_PTS.xCabinBase, z),
  xRoofTop: (z: number) => evalSpline1D(ENV_PTS.xRoofTop, z),
};

function evalSideX(z: number, y: number): number {
  const yTop = env.yBelt(z);
  const yBot = env.ySill(z) + 0.016;
  const v = clamp((yTop - y) / Math.max(0.08, yTop - yBot), 0, 1);
  const xTop = env.xShoulder(z);
  const xMid = env.xWaist(z);
  const xBot = env.xSill(z);
  const shoulderRoll = smoothstep(0.0, 0.22, v);
  const topX = lerp(xTop - 0.012, xTop, shoulderRoll);
  const bezierX = (1 - v) * (1 - v) * topX + 2 * (1 - v) * v * xMid + v * v * xBot;
  return lerp(topX, bezierX, smoothstep(0.0, 0.14, v));
}

interface CarTextures {
  cfAlbedo: THREE.CanvasTexture;
  cfNormal: THREE.CanvasTexture;
  cfRough: THREE.CanvasTexture;
  flakeNormal: THREE.CanvasTexture;
  flakeColor: THREE.CanvasTexture;
  orangePeel: THREE.CanvasTexture;
  brushedNormal: THREE.CanvasTexture;
  exhaustHeat: THREE.CanvasTexture;
  tireAlbedo: THREE.CanvasTexture;
  tireBump: THREE.CanvasTexture;
  rotorAlbedo: THREE.CanvasTexture;
  rotorBump: THREE.CanvasTexture;
  hexAlbedo: THREE.CanvasTexture;
  hexAlpha: THREE.CanvasTexture;
  radiator: THREE.CanvasTexture;
  alcantaraAlbedo: THREE.CanvasTexture;
  alcantaraBump: THREE.CanvasTexture;
  cluster: THREE.CanvasTexture;
  glassFrit: THREE.CanvasTexture;
}

function createCarTextures(maxAniso: number): CarTextures {
  const prepTex = (canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, isColor = true) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = Math.min(4, Math.max(1, maxAniso));
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  let seed = 1337;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Carbon fiber Twill 2x2 (256px)
  const cfSize = 256;
  const cfAlb = document.createElement('canvas'); cfAlb.width = cfAlb.height = cfSize;
  const cfNrm = document.createElement('canvas'); cfNrm.width = cfNrm.height = cfSize;
  const cfRgh = document.createElement('canvas'); cfRgh.width = cfRgh.height = cfSize;
  const ctxA = cfAlb.getContext('2d')!;
  const ctxN = cfNrm.getContext('2d')!;
  const ctxR = cfRgh.getContext('2d')!;
  const imgA = ctxA.createImageData(cfSize, cfSize);
  const imgN = ctxN.createImageData(cfSize, cfSize);
  const imgR = ctxR.createImageData(cfSize, cfSize);
  const cell = 8;
  for (let y = 0; y < cfSize; y++) {
    for (let x = 0; x < cfSize; x++) {
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      const lx = (x % cell) / cell;
      const ly = (y % cell) / cell;
      const isWarp = ((gx + gy) & 3) < 2;
      let shade: number, nx: number, ny: number, rough: number;
      if (isWarp) {
        const dome = Math.sin(lx * Math.PI);
        const strand = 0.88 + 0.12 * Math.sin(lx * Math.PI * 10);
        const edge = 0.82 + 0.18 * Math.sin(ly * Math.PI);
        shade = 24 + dome * strand * edge * 50;
        nx = Math.cos(lx * Math.PI) * 0.42;
        ny = Math.cos(ly * Math.PI) * 0.12;
        rough = 72 + (1 - dome) * 48;
      } else {
        const dome = Math.sin(ly * Math.PI);
        const strand = 0.88 + 0.12 * Math.sin(ly * Math.PI * 10);
        const edge = 0.82 + 0.18 * Math.sin(lx * Math.PI);
        shade = 10 + dome * strand * edge * 30;
        nx = Math.cos(lx * Math.PI) * 0.12;
        ny = Math.cos(ly * Math.PI) * 0.42;
        rough = 102 + (1 - dome) * 52;
      }
      const idx = (y * cfSize + x) * 4;
      imgA.data[idx] = shade * 0.96;
      imgA.data[idx + 1] = shade * 0.99;
      imgA.data[idx + 2] = shade * 1.04;
      imgA.data[idx + 3] = 255;
      imgN.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      imgN.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      imgN.data[idx + 2] = 238;
      imgN.data[idx + 3] = 255;
      imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rough;
      imgR.data[idx + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxN.putImageData(imgN, 0, 0);
  ctxR.putImageData(imgR, 0, 0);

  // Metallic flake (256px)
  const flSize = 256;
  const flNrm = document.createElement('canvas'); flNrm.width = flNrm.height = flSize;
  const flCol = document.createElement('canvas'); flCol.width = flCol.height = flSize;
  const fnCtx = flNrm.getContext('2d')!;
  const fcCtx = flCol.getContext('2d')!;
  const fnImg = fnCtx.createImageData(flSize, flSize);
  const fcImg = fcCtx.createImageData(flSize, flSize);
  for (let i = 0; i < flSize * flSize; i++) {
    const k = i * 4;
    const isFlake = rnd() > 0.35;
    const ang = rnd() * Math.PI * 2;
    const tilt = isFlake ? rnd() * 0.42 : 0.04;
    fnImg.data[k] = Math.round((Math.cos(ang) * tilt * 0.5 + 0.5) * 255);
    fnImg.data[k + 1] = Math.round((Math.sin(ang) * tilt * 0.5 + 0.5) * 255);
    fnImg.data[k + 2] = 240;
    fnImg.data[k + 3] = 255;
    const spark = isFlake ? 0.86 + rnd() * 0.14 : 0.82;
    const vBase = Math.round(spark * 255);
    fcImg.data[k] = Math.min(255, vBase + 6);
    fcImg.data[k + 1] = Math.round(vBase * 0.96);
    fcImg.data[k + 2] = Math.round(vBase * 0.95);
    fcImg.data[k + 3] = 255;
  }
  fnCtx.putImageData(fnImg, 0, 0);
  fcCtx.putImageData(fcImg, 0, 0);

  // Subtle clearcoat orange peel (128px)
  const opSize = 128;
  const opC = document.createElement('canvas'); opC.width = opC.height = opSize;
  const opCtx = opC.getContext('2d')!;
  const opImg = opCtx.createImageData(opSize, opSize);
  for (let y = 0; y < opSize; y++) {
    for (let x = 0; x < opSize; x++) {
      const u = (x / opSize) * Math.PI * 2;
      const v = (y / opSize) * Math.PI * 2;
      const dx = Math.cos(u * 6 + Math.sin(v * 5)) * 0.5 + Math.cos(u * 11 - v * 9) * 0.25;
      const dy = Math.cos(v * 6 + Math.sin(u * 4)) * 0.5 + Math.sin(v * 10 + u * 8) * 0.25;
      const k = (y * opSize + x) * 4;
      opImg.data[k] = Math.round((dx * 0.16 + 0.5) * 255);
      opImg.data[k + 1] = Math.round((dy * 0.16 + 0.5) * 255);
      opImg.data[k + 2] = 252;
      opImg.data[k + 3] = 255;
    }
  }
  opCtx.putImageData(opImg, 0, 0);

  // Brushed titanium (256px)
  const brC = document.createElement('canvas'); brC.width = brC.height = 256;
  const brCtx = brC.getContext('2d')!;
  brCtx.fillStyle = '#8080ff';
  brCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 320; i++) {
    const y = rnd() * 256;
    const g = 112 + Math.floor(rnd() * 34);
    brCtx.fillStyle = `rgb(${g},128,255)`;
    brCtx.fillRect(0, y, 256, 1 + rnd() * 1.2);
  }

  // Inconel burnt titanium exhaust gradient (256x64)
  const exC = document.createElement('canvas'); exC.width = 256; exC.height = 64;
  const exCtx = exC.getContext('2d')!;
  const grad = exCtx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.0, '#5a544b');
  grad.addColorStop(0.28, '#a69882');
  grad.addColorStop(0.55, '#d2a45c');
  grad.addColorStop(0.76, '#874f9e');
  grad.addColorStop(0.92, '#2d5fb8');
  grad.addColorStop(1.0, '#5a8fd9');
  exCtx.fillStyle = grad;
  exCtx.fillRect(0, 0, 256, 64);

  // Semi-slick tire tread (256x512)
  const trC = document.createElement('canvas'); trC.width = 256; trC.height = 512;
  const trB = document.createElement('canvas'); trB.width = 256; trB.height = 512;
  const trCtx = trC.getContext('2d')!;
  const trBCtx = trB.getContext('2d')!;
  trCtx.fillStyle = '#18191c'; trCtx.fillRect(0, 0, 256, 512);
  trBCtx.fillStyle = '#d8d8d8'; trBCtx.fillRect(0, 0, 256, 512);
  const grooves = [69, 111, 154, 193];
  grooves.forEach((gx, idx) => {
    const w = idx === 1 || idx === 2 ? 9 : 6.5;
    trCtx.fillStyle = '#070809'; trCtx.fillRect(gx - w / 2, 0, w, 512);
    trBCtx.fillStyle = '#141414'; trBCtx.fillRect(gx - w / 2, 0, w, 512);
  });
  trCtx.strokeStyle = '#090a0c'; trBCtx.strokeStyle = '#202020';
  for (let y = -32; y < 544; y += 17) {
    trCtx.lineWidth = 3.5; trBCtx.lineWidth = 3.5;
    trCtx.beginPath(); trCtx.moveTo(8, y); trCtx.lineTo(66, y + 13); trCtx.stroke();
    trBCtx.beginPath(); trBCtx.moveTo(8, y); trBCtx.lineTo(66, y + 13); trBCtx.stroke();
    trCtx.lineWidth = 3; trBCtx.lineWidth = 3;
    trCtx.beginPath(); trCtx.moveTo(196, y + 7); trCtx.lineTo(249, y - 5); trCtx.stroke();
    trBCtx.beginPath(); trBCtx.moveTo(196, y + 7); trBCtx.lineTo(249, y - 5); trBCtx.stroke();
    trCtx.lineWidth = 2; trBCtx.lineWidth = 2;
    trCtx.beginPath(); trCtx.moveTo(116, y + 4); trCtx.lineTo(150, y - 3); trCtx.stroke();
    trBCtx.beginPath(); trBCtx.moveTo(116, y + 4); trBCtx.lineTo(150, y - 3); trBCtx.stroke();
  }

  // Carbon-ceramic rotor (256px)
  const rotC = document.createElement('canvas'); rotC.width = rotC.height = 256;
  const rotB = document.createElement('canvas'); rotB.width = rotB.height = 256;
  const rCtx = rotC.getContext('2d')!;
  const rbCtx = rotB.getContext('2d')!;
  rCtx.fillStyle = '#323134'; rCtx.fillRect(0, 0, 256, 256);
  rbCtx.fillStyle = '#999999'; rbCtx.fillRect(0, 0, 256, 256);
  for (let rad = 59; rad < 126; rad += 1.4) {
    const v = 42 + Math.floor(Math.sin(rad * 1.9) * 14 + rnd() * 10);
    rCtx.strokeStyle = `rgb(${v + 4},${v + 1},${v + 3})`;
    rCtx.lineWidth = 1.2;
    rCtx.beginPath(); rCtx.arc(128, 128, rad, 0, Math.PI * 2); rCtx.stroke();
  }
  for (let s = 0; s < 20; s++) {
    const baseA = (s / 20) * Math.PI * 2;
    for (let h = 0; h < 5; h++) {
      const r = 68 + h * 11.5;
      const a = baseA + h * 0.072;
      rCtx.fillStyle = '#08080a';
      rCtx.beginPath(); rCtx.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 2.2, 0, Math.PI * 2); rCtx.fill();
      rbCtx.fillStyle = '#050505';
      rbCtx.beginPath(); rbCtx.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 2.4, 0, Math.PI * 2); rbCtx.fill();
    }
  }
  for (let s = 0; s < 10; s++) {
    const a = (s / 10) * Math.PI * 2 + 0.16;
    rCtx.strokeStyle = '#121215'; rCtx.lineWidth = 2;
    rCtx.beginPath();
    rCtx.moveTo(128 + Math.cos(a) * 65, 128 + Math.sin(a) * 65);
    rCtx.lineTo(128 + Math.cos(a + 0.28) * 122, 128 + Math.sin(a + 0.28) * 122);
    rCtx.stroke();
  }

  // Hex grille (128px)
  const hexC = document.createElement('canvas'); hexC.width = hexC.height = 128;
  const hexAlp = document.createElement('canvas'); hexAlp.width = hexAlp.height = 128;
  const hCtx = hexC.getContext('2d')!;
  const haCtx = hexAlp.getContext('2d')!;
  hCtx.fillStyle = '#050607'; hCtx.fillRect(0, 0, 128, 128);
  haCtx.fillStyle = '#000000'; haCtx.fillRect(0, 0, 128, 128);
  const drawHexGrid = (ctx: CanvasRenderingContext2D, stroke: string, lw: number) => {
    const r = 8;
    const h = r * Math.sqrt(3);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    for (let row = -1; row < 12; row++) {
      for (let col = -1; col < 12; col++) {
        const cx = col * r * 1.5;
        const cy = row * h + ((col & 1) ? h / 2 : 0);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          const px = cx + Math.cos(ang) * r;
          const py = cy + Math.sin(ang) * r;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  };
  drawHexGrid(hCtx, '#111419', 2.5);
  drawHexGrid(haCtx, '#ffffff', 2.5);

  // Radiator fins (128px)
  const radC = document.createElement('canvas'); radC.width = radC.height = 128;
  const radCtx = radC.getContext('2d')!;
  radCtx.fillStyle = '#07080a'; radCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 3) { radCtx.fillStyle = '#191d22'; radCtx.fillRect(0, y, 128, 1); }
  for (let x = 0; x < 128; x += 11) { radCtx.fillStyle = '#252a32'; radCtx.fillRect(x, 0, 2, 128); }

  // Alcantara microfiber (128px)
  const alcC = document.createElement('canvas'); alcC.width = alcC.height = 128;
  const alcB = document.createElement('canvas'); alcB.width = alcB.height = 128;
  const alCtx = alcC.getContext('2d')!;
  const abCtx = alcB.getContext('2d')!;
  alCtx.fillStyle = '#1a1b1f'; alCtx.fillRect(0, 0, 128, 128);
  abCtx.fillStyle = '#808080'; abCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 3200; i++) {
    const px = rnd() * 128, py = rnd() * 128;
    const d = Math.floor(rnd() * 18);
    alCtx.fillStyle = `rgb(${20 + d},${21 + d},${25 + d})`;
    alCtx.fillRect(px, py, 2, 2);
    const b = 96 + Math.floor(rnd() * 64);
    abCtx.fillStyle = `rgb(${b},${b},${b})`;
    abCtx.fillRect(px, py, 2, 2);
  }

  // Digital cockpit cluster (256x96)
  const cluC = document.createElement('canvas'); cluC.width = 256; cluC.height = 96;
  const clCtx = cluC.getContext('2d')!;
  clCtx.fillStyle = '#030508'; clCtx.fillRect(0, 0, 256, 96);
  clCtx.lineWidth = 4;
  clCtx.strokeStyle = '#131a26';
  clCtx.beginPath(); clCtx.arc(128, 65, 44, Math.PI * 1.1, Math.PI * 1.9); clCtx.stroke();
  clCtx.strokeStyle = '#8e1f19';
  clCtx.beginPath(); clCtx.arc(128, 65, 44, Math.PI * 1.65, Math.PI * 1.9); clCtx.stroke();
  clCtx.strokeStyle = '#2a6d8f';
  clCtx.beginPath(); clCtx.arc(128, 65, 37, Math.PI * 1.1, Math.PI * 1.55); clCtx.stroke();
  clCtx.fillStyle = '#9db1c7';
  clCtx.font = 'bold 20px system-ui, sans-serif';
  clCtx.textAlign = 'center';
  clCtx.fillText('V12', 128, 70);

  // Windshield ceramic black frit border (128px)
  const frC = document.createElement('canvas'); frC.width = frC.height = 128;
  const frCtx = frC.getContext('2d')!;
  frCtx.fillStyle = '#dde5ee'; frCtx.fillRect(0, 0, 128, 128);
  const drawEdgeFrit = (x0: number, y0: number, x1: number, y1: number) => {
    const g = frCtx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0.0, 'rgba(3,4,6,0.96)');
    g.addColorStop(0.042, 'rgba(3,4,6,0.48)');
    g.addColorStop(0.088, 'rgba(3,4,6,0)');
    frCtx.fillStyle = g;
    frCtx.fillRect(0, 0, 128, 128);
  };
  drawEdgeFrit(0, 0, 0, 128);
  drawEdgeFrit(0, 128, 0, 0);
  drawEdgeFrit(0, 0, 128, 0);
  drawEdgeFrit(128, 0, 0, 0);

  return {
    cfAlbedo: prepTex(cfAlb, 8, 8, true),
    cfNormal: prepTex(cfNrm, 8, 8, false),
    cfRough: prepTex(cfRgh, 8, 8, false),
    flakeNormal: prepTex(flNrm, 24, 24, false),
    flakeColor: prepTex(flCol, 22, 22, true),
    orangePeel: prepTex(opC, 12, 12, false),
    brushedNormal: prepTex(brC, 4, 4, false),
    exhaustHeat: prepTex(exC, 1, 1, true),
    tireAlbedo: prepTex(trC, 1, 1, true),
    tireBump: prepTex(trB, 1, 1, false),
    rotorAlbedo: prepTex(rotC, 1, 1, true),
    rotorBump: prepTex(rotB, 1, 1, false),
    hexAlbedo: prepTex(hexC, 5, 2, true),
    hexAlpha: prepTex(hexAlp, 5, 2, false),
    radiator: prepTex(radC, 2, 1, true),
    alcantaraAlbedo: prepTex(alcC, 4, 4, true),
    alcantaraBump: prepTex(alcB, 4, 4, false),
    cluster: prepTex(cluC, 1, 1, true),
    glassFrit: prepTex(frC, 1, 1, true),
  };
}

function createCarMaterials(T: CarTextures) {
  // Tricoat Rosso Magma metallic paint (reflects UMBRA's live moon, sky & storm clouds!)
  const paint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x7c0610),
    map: T.flakeColor,
    metalness: 0.34,
    roughness: 0.19,
    normalMap: T.flakeNormal,
    normalScale: new THREE.Vector2(0.03, 0.03),
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    clearcoatNormalMap: T.orangePeel,
    clearcoatNormalScale: new THREE.Vector2(0.012, 0.012),
    reflectivity: 1.0,
    envMapIntensity: 1.45,
  });

  const carbonGloss = new THREE.MeshPhysicalMaterial({
    color: 0xa4aab4,
    map: T.cfAlbedo,
    normalMap: T.cfNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: T.cfRough,
    roughness: 0.44,
    metalness: 0.25,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.05,
  });

  const carbonMatte = new THREE.MeshStandardMaterial({
    color: 0x767a84,
    map: T.cfAlbedo,
    normalMap: T.cfNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: T.cfRough,
    roughness: 0.78,
    metalness: 0.16,
    envMapIntensity: 0.65,
  });

  const chassisBlack = new THREE.MeshStandardMaterial({
    color: 0x08090c,
    roughness: 0.78,
    metalness: 0.2,
    envMapIntensity: 0.45,
  });

  const wheelBronze = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x9a8264),
    metalness: 0.92,
    roughness: 0.24,
    normalMap: T.brushedNormal,
    normalScale: new THREE.Vector2(0.08, 0.08),
    clearcoat: 0.3,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.3,
  });

  const machinedMetal = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xcbd1da),
    metalness: 0.96,
    roughness: 0.16,
    normalMap: T.brushedNormal,
    normalScale: new THREE.Vector2(0.06, 0.06),
    envMapIntensity: 1.35,
  });

  const titaniumDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3f454e),
    metalness: 0.92,
    roughness: 0.28,
    normalMap: T.brushedNormal,
    normalScale: new THREE.Vector2(0.07, 0.07),
    envMapIntensity: 1.15,
  });

  const exhaustTitanium = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: T.exhaustHeat,
    metalness: 0.94,
    roughness: 0.22,
    envMapIntensity: 1.4,
    side: THREE.DoubleSide,
  });

  const sootBlack = new THREE.MeshStandardMaterial({
    color: 0x040405,
    roughness: 0.98,
    metalness: 0.04,
  });
  const sootInner = sootBlack.clone();
  sootInner.side = THREE.BackSide;

  const caliperGold = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xb87a14),
    metalness: 0.72,
    roughness: 0.25,
    clearcoat: 0.85,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.15,
  });

  const anodizedRed = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xa6121d),
    metalness: 0.82,
    roughness: 0.26,
    envMapIntensity: 1.15,
  });

  const anodizedBlue = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x1652b0),
    metalness: 0.82,
    roughness: 0.26,
    envMapIntensity: 1.15,
  });

  const tireTread = new THREE.MeshStandardMaterial({
    color: 0xc0c2c6,
    map: T.tireAlbedo,
    bumpMap: T.tireBump,
    bumpScale: 0.009,
    roughness: 0.84,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });

  const tireSidewall = new THREE.MeshStandardMaterial({
    color: 0x0d0e11,
    roughness: 0.82,
    metalness: 0.03,
    envMapIntensity: 0.5,
  });

  const brakeRotor = new THREE.MeshStandardMaterial({
    color: 0xd0ced4,
    map: T.rotorAlbedo,
    bumpMap: T.rotorBump,
    bumpScale: 0.0065,
    roughness: 0.48,
    metalness: 0.64,
    envMapIntensity: 0.95,
  });

  const cabinGlass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x090e16),
    map: T.glassFrit,
    transparent: true,
    opacity: 0.54,
    roughness: 0.02,
    metalness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    depthWrite: false,
    envMapIntensity: 1.65,
  });

  const headlightLens = new THREE.MeshPhysicalMaterial({
    color: 0x0f141c,
    transparent: true,
    opacity: 0.1,
    roughness: 0.015,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.012,
    depthWrite: false,
    envMapIntensity: 1.25,
  });

  const engineGlass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x0d1218),
    transparent: true,
    opacity: 0.36,
    roughness: 0.03,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    depthWrite: false,
    envMapIntensity: 1.4,
  });

  const mirrorChrome = new THREE.MeshStandardMaterial({
    color: 0xd0d6de,
    metalness: 1.0,
    roughness: 0.02,
    envMapIntensity: 1.4,
  });

  const hexGrille = new THREE.MeshStandardMaterial({
    color: 0xc2c6cc,
    map: T.hexAlbedo,
    alphaMap: T.hexAlpha,
    transparent: true,
    alphaTest: 0.35,
    metalness: 0.42,
    roughness: 0.56,
    side: THREE.DoubleSide,
    envMapIntensity: 0.55,
  });

  const radiatorMat = new THREE.MeshStandardMaterial({
    color: 0x9aa0a8,
    map: T.radiator,
    metalness: 0.58,
    roughness: 0.65,
    envMapIntensity: 0.45,
  });

  const alcantara = new THREE.MeshStandardMaterial({
    color: 0xd8dbe0,
    map: T.alcantaraAlbedo,
    bumpMap: T.alcantaraBump,
    bumpScale: 0.0028,
    roughness: 0.94,
    metalness: 0.02,
    envMapIntensity: 0.4,
  });

  const valveRed = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x9a1019),
    bumpMap: T.alcantaraBump,
    bumpScale: 0.0038,
    roughness: 0.68,
    metalness: 0.22,
    envMapIntensity: 0.85,
  });

  const goldFoil = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc4942b),
    metalness: 0.94,
    roughness: 0.3,
    envMapIntensity: 1.0,
  });

  const drlGlow = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 2.8, 3.4),
    toneMapped: false,
  });
  const projectorGlow = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.6, 4.1, 4.8),
    toneMapped: false,
  });
  const tailGlow = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.6, 0.08, 0.12),
    toneMapped: false,
  });
  const tailLens = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x460308),
    transparent: true,
    opacity: 0.44,
    roughness: 0.03,
    clearcoat: 1.0,
    depthWrite: false,
    envMapIntensity: 1.2,
  });
  const rainLightGlow = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.0, 0.06, 0.09),
    toneMapped: false,
  });
  const clusterMat = new THREE.MeshBasicMaterial({
    map: T.cluster,
    color: 0xaabbd0,
    toneMapped: true,
  });

  return {
    paint, carbonGloss, carbonMatte, chassisBlack, wheelBronze, machinedMetal, titaniumDark,
    exhaustTitanium, sootBlack, sootInner, caliperGold, anodizedRed, anodizedBlue,
    tireTread, tireSidewall, brakeRotor, cabinGlass, headlightLens, engineGlass,
    mirrorChrome, hexGrille, radiatorMat, alcantara, valveRed, goldFoil,
    drlGlow, projectorGlow, tailGlow, tailLens, rainLightGlow, clusterMat,
  };
}

type CarMaterials = ReturnType<typeof createCarMaterials>;

function buildChassisCore(M: CarMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ChassisCore';

  const floorGeo = buildSurface(20, 8, (u, v) => {
    const z = lerp(-2.12, 2.26, u);
    const w = env.xSill(z) - 0.08;
    const x = lerp(-w, w, v);
    let y = env.ySill(z) + 0.015;
    if (z < -1.68) y += smoothstep(-1.68, -2.12, z) * 0.085;
    return [x, y, z];
  }, true);
  const floor = new THREE.Mesh(floorGeo, M.carbonMatte);
  floor.receiveShadow = true;
  group.add(floor);

  const coreGeo = buildSurface(28, 12, (u, v) => {
    const z = lerp(-2.04, 1.92, u);
    const ang = v * Math.PI;
    const frontPinch = smoothstep(0.88, 1.45, z) * 0.24;
    const rearPinch = smoothstep(-0.70, -1.25, z) * 0.22;
    const maxW = Math.max(0.28, env.xWaist(z) * (0.74 - frontPinch - rearPinch));
    const x = Math.cos(ang) * maxW;
    const yBase = env.ySill(z) + 0.025;
    let yTop: number;
    if (z > 0.88) yTop = env.yHoodCenter(z) - 0.115;
    else if (z < -0.62) yTop = 0.305;
    else yTop = 0.205;
    return [x, lerp(yBase, yTop, Math.sin(ang)), z];
  }, true);
  const coreMesh = new THREE.Mesh(coreGeo, M.chassisBlack);
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;
  group.add(coreMesh);

  const buildArchLiner = (zAxle: number, yAxle: number, rArch: number, xIn: number, name: string) => {
    const rLiner = rArch + 0.004;
    const archShellGeo = buildSurface(18, 4, (u, v) => {
      const theta = lerp(Math.PI, 0, u);
      const z = zAxle + Math.cos(theta) * rLiner;
      const y = Math.max(env.ySill(z) + 0.014, yAxle + Math.sin(theta) * rLiner);
      const xOut = evalSideX(z, y) - 0.052;
      return [lerp(xIn, xOut, v), y, z];
    }, true);
    addMirroredMesh(group, archShellGeo, M.chassisBlack, name + 'Shell', false, true);

    const zBack = zAxle - rLiner;
    const endBackGeo = buildSurface(4, 4, (u, v) => {
      const y = lerp(env.ySill(zBack) + 0.014, yAxle, v);
      return [lerp(xIn, evalSideX(zBack, y) - 0.052, u), y, zBack];
    }, true);
    addMirroredMesh(group, endBackGeo, M.chassisBlack, name + 'Back', false, true);

    const zFront = zAxle + rLiner;
    const endFrontGeo = buildSurface(4, 4, (u, v) => {
      const y = lerp(env.ySill(zFront) + 0.014, yAxle, v);
      return [lerp(xIn, evalSideX(zFront, y) - 0.052, u), y, zFront];
    }, false);
    addMirroredMesh(group, endFrontGeo, M.chassisBlack, name + 'Front', false, true);

    const innerWallGeo = buildSurface(16, 4, (u, v) => {
      const theta = lerp(Math.PI, 0, u);
      const z = zAxle + Math.cos(theta) * rLiner;
      const yTop = Math.max(env.ySill(z) + 0.014, yAxle + Math.sin(theta) * rLiner);
      return [xIn, lerp(yTop, env.ySill(z) + 0.014, v), z];
    }, false);
    addMirroredMesh(group, innerWallGeo, M.chassisBlack, name + 'InnerWall', false, true);
  };
  buildArchLiner(DIM.Z_FRONT_AXLE, DIM.R_TIRE_F - DIM.AXLE_DROP, DIM.R_ARCH_F, 0.58, 'FrontLiner');
  buildArchLiner(DIM.Z_REAR_AXLE, DIM.R_TIRE_R - DIM.AXLE_DROP, DIM.R_ARCH_R, 0.58, 'RearLiner');

  return group;
}

function buildBodywork(M: CarMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Bodywork';

  const evalHoodY = (z: number, x: number) => {
    const hw = Math.max(0.08, env.xHoodEdge(z));
    const s = clamp(x / hw, -1, 1);
    return env.yHoodCenter(z) + 0.008 * (1 - s * s);
  };
  const evalHoodRearZ = (s: number) => 0.92 - s * s * 0.165;
  const evalDuctHalfW = (z: number) => {
    const t = clamp((z - 1.18) / (1.88 - 1.18), 0, 1);
    return lerp(0.258, 0.214, Math.pow(t, 0.85)) + Math.sin(t * Math.PI) * 0.026;
  };
  const evalLensEdgeY = (z: number, vSide: number) =>
    lerp(env.yHoodCenter(z) + 0.022, env.yBelt(z), lerp(0.18, 0.70, vSide)) + 0.001;
  const evalBumperZ = (x: number) => {
    const xMax = Math.max(0.2, env.xShoulder(2.12) - 0.012);
    const s = clamp(Math.abs(x) / xMax, 0, 1);
    return lerp(2.326, 2.120, s * s);
  };

  // Hood rear + front + cheeks
  const hoodRear = new THREE.Mesh(
    buildSurface(12, 16, (u, v) => {
      const s = lerp(-1, 1, v);
      const z = lerp(evalHoodRearZ(s), 1.18, u);
      const x = s * (env.xHoodEdge(z) - 0.003);
      return [x, evalHoodY(z, x), z];
    }, false),
    M.paint
  );
  hoodRear.castShadow = true; hoodRear.receiveShadow = true;
  group.add(hoodRear);

  const hoodFront = new THREE.Mesh(
    buildSurface(12, 14, (u, v) => {
      const s = lerp(-1, 1, v);
      const z = lerp(1.88, 2.326, u);
      const x = s * (env.xHoodEdge(z) - 0.003);
      return [x, evalHoodY(z, x), z];
    }, false),
    M.paint
  );
  hoodFront.castShadow = true; hoodFront.receiveShadow = true;
  group.add(hoodFront);

  addMirroredMesh(
    group,
    buildSurface(14, 6, (u, v) => {
      const z = lerp(1.18, 1.88, u);
      const x = lerp(evalDuctHalfW(z), env.xHoodEdge(z) - 0.003, v);
      return [x, evalHoodY(z, x), z];
    }, false),
    M.paint,
    'HoodCheek'
  );

  // S-duct ramp, walls, throat, lip & vanes
  const sDuctRamp = new THREE.Mesh(
    buildSurface(14, 10, (u, v) => {
      const z = lerp(1.18, 1.88, u);
      const s = lerp(-1, 1, v);
      const x = s * evalDuctHalfW(z);
      return [x, evalHoodY(z, x) - Math.pow(u, 1.25) * 0.082, z, v * 0.65, u * 0.9];
    }, false),
    M.carbonMatte
  );
  sDuctRamp.receiveShadow = true;
  group.add(sDuctRamp);

  addMirroredMesh(
    group,
    buildSurface(14, 4, (u, v) => {
      const z = lerp(1.18, 1.88, u);
      const hw = evalDuctHalfW(z);
      const yTop = evalHoodY(z, hw);
      return [hw, lerp(yTop - Math.pow(u, 1.25) * 0.082, yTop, v), z, u * 0.9, v * 0.14];
    }, false),
    M.carbonMatte,
    'SDuctWall',
    false,
    true
  );

  group.add(
    new THREE.Mesh(
      buildSurface(10, 4, (u, v) => {
        const hw = evalDuctHalfW(1.88);
        const x = lerp(-hw, hw, u);
        const yTop = evalHoodY(1.88, x);
        return [x, lerp(yTop - 0.082, yTop, v), 1.88];
      }, true),
      M.chassisBlack
    )
  );
  group.add(
    new THREE.Mesh(
      buildSurface(10, 3, (u, v) => {
        const hw = evalDuctHalfW(1.88);
        const x = lerp(-hw, hw, v);
        const z = lerp(1.862, 1.894, u);
        return [x, evalHoodY(z, x) + Math.sin(u * Math.PI) * 0.004 - (1 - u) * 0.008, z, v * 0.65, u * 0.08];
      }, false),
      M.carbonGloss
    )
  );

  [1.62, 1.76].forEach((zv) => {
    const hw = evalDuctHalfW(zv) - 0.006;
    const t = (zv - 1.18) / (1.88 - 1.18);
    const yBase = evalHoodY(zv, 0) - Math.pow(t, 1.25) * 0.044;
    group.add(
      new THREE.Mesh(
        buildSurface(3, 8, (u, v) => {
          const x = lerp(-hw, hw, v);
          return [x, lerp(yBase - 0.016, yBase + 0.012, u) + (1 - Math.pow(x / hw, 2)) * 0.006, zv + lerp(-0.024, 0.024, u), v * 0.55, u * 0.12];
        }, false),
        M.carbonGloss
      )
    );
  });
  const ductSplitter = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.068, 0.62), M.carbonGloss);
  ductSplitter.position.set(0, env.yHoodCenter(1.56) - 0.022, 1.56);
  ductSplitter.rotation.x = 0.28;
  group.add(ductSplitter);

  // Hood shutlines
  addMirroredMesh(
    group,
    buildSurface(18, 1, (u, v) => {
      const z = lerp(0.76, 2.31, u);
      const x = env.xHoodEdge(z) + lerp(-0.006, 0.006, v);
      return [x, evalHoodY(z, env.xHoodEdge(z)) - 0.003, z];
    }, false),
    M.chassisBlack,
    'HoodShutline',
    false,
    false
  );

  // Front fenders split around LED Matrix headlights
  const evalFenderSectionY = (z: number, x: number, t: number) => {
    const xHood = env.xHoodEdge(z) + 0.003;
    const xSh = env.xShoulder(z) - 0.012;
    const xIn = env.xHoodEdge(z) + 0.062;
    const xOut = env.xShoulder(z) - 0.132;
    const yHood = evalHoodY(z, env.xHoodEdge(z)) + 0.004;
    const yLens0 = evalLensEdgeY(z, 0.0);
    const yLens1 = evalLensEdgeY(z, 1.0);
    const yBelt = env.yBelt(z);
    let y: number;
    if (x <= xIn) {
      y = lerp(yHood, yLens0, clamp((x - xHood) / Math.max(0.01, xIn - xHood), 0, 1));
    } else if (x <= xOut) {
      const sL = clamp((x - xIn) / Math.max(0.01, xOut - xIn), 0, 1);
      y = lerp(yLens0, yLens1, sL) + Math.sin(sL * Math.PI) * 0.014;
    } else {
      y = lerp(yLens1, yBelt, clamp((x - xOut) / Math.max(0.01, xSh - xOut), 0, 1));
    }
    return y + Math.sin(t * Math.PI) * 0.022 * smoothstep(1.64, 1.32, z) * smoothstep(0.90, 1.12, z);
  };

  addMirroredMesh(
    group,
    buildSurface(18, 12, (u, v) => {
      const z = lerp(0.90, 1.64, u);
      const x = lerp(env.xHoodEdge(z) + 0.003, env.xShoulder(z) - 0.012, v);
      return [x, evalFenderSectionY(z, x, v), z];
    }, false),
    M.paint,
    'FrontFenderMain'
  );
  addMirroredMesh(
    group,
    buildSurface(12, 5, (u, v) => {
      const z = lerp(1.64, 2.13, u);
      return [lerp(env.xHoodEdge(z) + 0.003, env.xHoodEdge(z) + 0.062, v), lerp(evalHoodY(z, env.xHoodEdge(z)) + 0.004, evalLensEdgeY(z, 0.0), v), z];
    }, false),
    M.paint,
    'FrontFenderInner'
  );
  addMirroredMesh(
    group,
    buildSurface(12, 6, (u, v) => {
      const z = lerp(1.64, 2.13, u);
      return [lerp(env.xShoulder(z) - 0.132, env.xShoulder(z) - 0.012, v), lerp(evalLensEdgeY(z, 1.0), env.yBelt(z), v), z];
    }, false),
    M.paint,
    'FrontFenderOuter'
  );

  // Headlight cavity seals
  addMirroredMesh(
    group,
    buildSurface(10, 3, (u, v) => {
      const z = lerp(1.64, 2.13, u);
      const yTop = evalLensEdgeY(z, 0.0);
      return [env.xHoodEdge(z) + 0.062, lerp(yTop - 0.072, yTop, v), z];
    }, false),
    M.chassisBlack,
    'HeadlightWallIn',
    false,
    false
  );
  addMirroredMesh(
    group,
    buildSurface(10, 3, (u, v) => {
      const z = lerp(1.64, 2.13, u);
      const yTop = evalLensEdgeY(z, 1.0);
      return [env.xShoulder(z) - 0.132, lerp(yTop - 0.072, yTop, v), z];
    }, true),
    M.chassisBlack,
    'HeadlightWallOut',
    false,
    false
  );
  addMirroredMesh(
    group,
    buildSurface(3, 6, (u, v) => {
      const x = lerp(env.xHoodEdge(1.64) + 0.062, env.xShoulder(1.64) - 0.132, v);
      const yTop = evalLensEdgeY(1.64, v) + Math.sin(v * Math.PI) * 0.014;
      return [x, lerp(yTop - 0.072, yTop, u), 1.64];
    }, true),
    M.chassisBlack,
    'HeadlightRearSeal',
    false,
    false
  );

  addMirroredMesh(
    group,
    buildSurface(4, 10, (u, v) => {
      const x = lerp(env.xHoodEdge(2.13) + 0.003, env.xShoulder(2.12) - 0.012, v);
      const zFront = Math.max(2.132, evalBumperZ(x));
      const yBack = evalFenderSectionY(2.13, x, v);
      const yFront = lerp(evalHoodY(zFront, env.xHoodEdge(zFront)), env.yBelt(2.12), Math.pow(v, 0.85)) - 0.006;
      return [x, lerp(yBack, yFront, u), lerp(2.13, zFront, u)];
    }, false),
    M.paint,
    'FrontFenderTip'
  );

  // Front bumper, cheeks, chin & fangs
  const bumperBrow = new THREE.Mesh(
    buildSurface(4, 20, (u, v) => {
      const s = lerp(-1, 1, v);
      const x = s * (env.xShoulder(2.12) - 0.012);
      const zEdge = evalBumperZ(x);
      const yTop = lerp(0.335, env.yBelt(2.12) - 0.012, Math.pow(Math.abs(s), 1.6));
      return [x, yTop - Math.pow(u, 1.35) * 0.034, lerp(zEdge - 0.036, zEdge + 0.008, u)];
    }, false),
    M.paint
  );
  bumperBrow.castShadow = true; bumperBrow.receiveShadow = true;
  group.add(bumperBrow);

  addMirroredMesh(
    group,
    buildSurface(8, 8, (u, v) => {
      const x = lerp(0.45, 0.776, u);
      const yTop = lerp(0.312, env.yBelt(2.12) - 0.02, Math.pow(u, 0.85));
      return [x, lerp(env.ySill(2.12) + 0.014, yTop, v), evalBumperZ(x) - (1 - v) * 0.022 * (1 - u)];
    }, false),
    M.paint,
    'FrontBumperCheek'
  );

  const bumperChin = new THREE.Mesh(
    buildSurface(18, 3, (u, v) => {
      const x = lerp(-1, 1, u) * 0.72;
      return [x, lerp(0.142, 0.172, v), evalBumperZ(x) - 0.022 + v * 0.012];
    }, false),
    M.paint
  );
  bumperChin.castShadow = true;
  group.add(bumperChin);

  addMirroredMesh(
    group,
    buildSurface(4, 6, (u, v) => {
      const y = lerp(0.144, 0.304, v);
      const xBase = lerp(0.388, 0.422, v);
      return [xBase + lerp(-0.012, 0.012, u), y, evalBumperZ(xBase) - 0.008 + Math.sin(v * Math.PI) * 0.014];
    }, false),
    M.paint,
    'FrontIntakeFang',
    false,
    true
  );

  // Front radiator + hex grille
  group.add(
    new THREE.Mesh(
      buildSurface(14, 4, (u, v) => {
        const s = lerp(-1, 1, u);
        return [s * 0.68, lerp(0.142, 0.32, v), lerp(2.14, 2.0, s * s)];
      }, false),
      M.chassisBlack
    )
  );
  group.add(
    new THREE.Mesh(
      buildSurface(14, 4, (u, v) => {
        const s = lerp(-1, 1, u);
        return [s * 0.56, lerp(0.16, 0.302, v), lerp(2.17, 2.06, s * s)];
      }, false),
      M.radiatorMat
    )
  );
  group.add(
    new THREE.Mesh(
      buildSurface(14, 4, (u, v) => {
        const s = lerp(-1, 1, u);
        return [s * 0.66, lerp(0.155, 0.31, v), lerp(2.21, 2.08, s * s)];
      }, false),
      M.hexGrille
    )
  );

  // Carbon airfoil front splitter + endplates
  const evalSplitterFrontZ = (s: number) => lerp(2.382, 2.020, Math.pow(Math.abs(s), 1.85));
  const splitterTop = new THREE.Mesh(
    buildSurface(6, 20, (u, v) => {
      const s = lerp(-1, 1, v);
      const zFront = evalSplitterFrontZ(s);
      return [s * 0.84, 0.138 - (1 - Math.abs(s)) * 0.004 + Math.sin(u * Math.PI) * 0.003, lerp(zFront - 0.3, zFront, u), v * 1.4, u * 0.45];
    }, false),
    M.carbonGloss
  );
  splitterTop.castShadow = true; splitterTop.receiveShadow = true;
  group.add(splitterTop);

  group.add(
    new THREE.Mesh(
      buildSurface(6, 20, (u, v) => {
        const s = lerp(-1, 1, v);
        const zFront = evalSplitterFrontZ(s);
        return [s * 0.84, 0.114, lerp(zFront - 0.3, zFront, u), v * 1.4, u * 0.45];
      }, true),
      M.carbonMatte
    )
  );
  group.add(
    new THREE.Mesh(
      buildSurface(20, 5, (u, v) => {
        const s = lerp(-1, 1, u);
        const zFront = evalSplitterFrontZ(s);
        const ang = lerp(-Math.PI * 0.5, Math.PI * 0.5, v);
        return [s * 0.84, 0.126 + Math.sin(ang) * 0.012, zFront + Math.cos(ang) * 0.016, u * 1.4, v * 0.1];
      }, false),
      M.carbonGloss
    )
  );

  addMirroredMesh(
    group,
    buildSurface(8, 4, (u, v) => {
      const z = lerp(1.92, 2.09, u);
      return [0.838, lerp(0.138 + Math.pow(1 - u, 1.45) * 0.095, 0.116, v), z, u * 0.22, v * 0.18];
    }, false),
    M.carbonGloss,
    'SplitterCanardOut',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(8, 4, (u, v) => {
      const z = lerp(1.92, 2.09, u);
      return [0.824, lerp(0.138 + Math.pow(1 - u, 1.45) * 0.095, 0.116, v), z, u * 0.22, v * 0.18];
    }, true),
    M.carbonMatte,
    'SplitterCanardIn',
    false,
    true
  );

  // Sculpted C1 side flanks, wheel arches, doors & side intakes
  const yMouthTop0 = 0.775;
  const yMouthBot0 = 0.255;
  const evalMouthFrontZ = (vm: number) => lerp(-0.56, -0.60, vm) + Math.pow(Math.sin(vm * Math.PI), 1.15) * 0.105;
  const evalMouthTopY = (z: number) => lerp(0.755, yMouthTop0, smoothstep(-0.942, -0.56, z));
  const evalMouthBotY = (z: number) => lerp(0.358, yMouthBot0, smoothstep(-0.942, -0.60, z));
  const evalDoorRearZ = (y: number) => {
    if (y >= yMouthTop0) return -0.56;
    if (y <= yMouthBot0) return -0.60;
    return evalMouthFrontZ(clamp((yMouthTop0 - y) / (yMouthTop0 - yMouthBot0), 0, 1));
  };
  const doorScoop = (z: number, y: number) => {
    if (y >= yMouthTop0 || y <= yMouthBot0) return 0;
    const yNorm = clamp((y - yMouthBot0) / (yMouthTop0 - yMouthBot0), 0, 1);
    const yMask = Math.pow(Math.sin(yNorm * Math.PI), 0.9) * (0.68 + 0.32 * smoothstep(0.72, 0.16, yNorm));
    return smoothstep(0.96, evalMouthFrontZ(1 - yNorm) - 0.02, z) * yMask * 0.068;
  };

  const buildSideFlankSection = (
    zStart: number,
    zEnd: number,
    uSteps: number,
    evalBottomY: (z: number) => number,
    evalTopY: (z: number) => number,
    evalOffset: ((z: number, y: number, v: number) => number) | null,
    name: string
  ) => {
    const geo = buildSurface(uSteps, 14, (u, v) => {
      const z = lerp(zStart, zEnd, u);
      const y = lerp(evalTopY(z), evalBottomY(z), v);
      let x = evalSideX(z, y);
      if (evalOffset) x += evalOffset(z, y, v);
      return [x, y, z];
    }, false);
    addMirroredMesh(group, geo, M.paint, name);
  };

  buildSideFlankSection(1.736, 2.12, 10, (z) => env.ySill(z) + 0.016, (z) => env.yBelt(z), (z, _y, v) => -smoothstep(1.98, 2.12, z) * Math.pow(v, 1.4) * 0.022, 'FrontFlank');

  const buildWheelArchSkin = (zAxle: number, yAxle: number, rArch: number, name: string) => {
    addMirroredMesh(
      group,
      buildSurface(22, 10, (u, v) => {
        const theta = lerp(Math.PI, 0, u);
        const zArch = zAxle + Math.cos(theta) * rArch;
        const yArch = Math.max(env.ySill(zArch) + 0.016, yAxle + Math.sin(theta) * rArch);
        const y = lerp(env.yBelt(zArch), yArch, v);
        return [evalSideX(zArch, y), y, zArch];
      }, false),
      M.paint,
      name
    );
    addMirroredMesh(
      group,
      buildSurface(22, 3, (u, v) => {
        const theta = lerp(Math.PI, 0, u);
        const z = zAxle + Math.cos(theta) * (rArch - v * 0.004);
        const y = Math.max(env.ySill(z) + 0.014, yAxle + Math.sin(theta) * (rArch - v * 0.004));
        return [evalSideX(z, y) - v * 0.056, y, z];
      }, false),
      M.paint,
      name + 'Flange',
      false,
      true
    );
  };
  buildWheelArchSkin(DIM.Z_FRONT_AXLE, DIM.R_TIRE_F - DIM.AXLE_DROP, DIM.R_ARCH_F, 'FrontArch');
  buildWheelArchSkin(DIM.Z_REAR_AXLE, DIM.R_TIRE_R - DIM.AXLE_DROP, DIM.R_ARCH_R, 'RearArch');

  addMirroredMesh(
    group,
    buildSurface(24, 16, (u, v) => {
      const yApprox = lerp(env.yBelt(-0.56), env.ySill(-0.58) + 0.02, v);
      const z = lerp(evalDoorRearZ(yApprox), 0.984, u);
      const y = lerp(env.yBelt(z), env.ySill(z) + 0.02, v);
      return [evalSideX(z, y) - doorScoop(z, y), y, z];
    }, false),
    M.paint,
    'DoorSkin'
  );
  addMirroredMesh(
    group,
    buildSurface(4, 12, (u, v) => {
      const y = lerp(yMouthTop0, yMouthBot0, v);
      const zEdge = evalMouthFrontZ(v);
      const xEdge = evalSideX(zEdge, y) - doorScoop(zEdge, y);
      const ang = u * Math.PI * 0.5;
      return [xEdge - (1 - Math.cos(ang)) * 0.032, y, zEdge - Math.sin(ang) * 0.028];
    }, true),
    M.paint,
    'DoorEdgeReturn',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(16, 4, (u, v) => {
      const z = lerp(-0.62, 0.96, u);
      return [lerp(env.xShoulder(z) - 0.175, env.xShoulder(z) - 0.01, v), env.yBelt(z) + Math.sin(v * Math.PI) * 0.005, z];
    }, false),
    M.paint,
    'BeltlineCap',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(1, 12, (u, v) => {
      const zMid = lerp(0.74, 0.67, v);
      const z = zMid + lerp(-0.0022, 0.0022, u);
      const y = lerp(env.yBelt(zMid) - 0.01, env.ySill(zMid) + 0.03, v);
      return [evalSideX(z, y) - doorScoop(z, y) + 0.0018, y, z];
    }, false),
    M.chassisBlack,
    'DoorSeam',
    false,
    false
  );
  addMirroredMesh(
    group,
    buildSurface(6, 4, (u, v) => {
      const z = lerp(-0.34, -0.14, u);
      const y = lerp(0.735, 0.756, v);
      return [evalSideX(z, y) - doorScoop(z, y) + 0.0016, y, z];
    }, true),
    M.chassisBlack,
    'HandlePocket',
    false,
    false
  );

  // Side intake bridges, tunnel, radiator, hex grille & double aero blades
  buildSideFlankSection(-0.942, -0.56, 12, (z) => evalMouthTopY(z), (z) => env.yBelt(z), null, 'IntakeTopBridge');
  buildSideFlankSection(-0.942, -0.60, 12, (z) => env.ySill(z) + 0.02, (z) => evalMouthBotY(z), null, 'IntakeLowBridge');

  addMirroredMesh(
    group,
    buildSurface(12, 12, (u, v) => {
      const z = lerp(-0.942, evalMouthFrontZ(v) - 0.028, u);
      const y = lerp(evalMouthTopY(z), evalMouthBotY(z), v);
      const xFrontInner = evalSideX(evalMouthFrontZ(v), y) - doorScoop(evalMouthFrontZ(v), y) - 0.032;
      return [lerp(0.745, xFrontInner, Math.pow(u, 0.72)), y, z];
    }, false),
    M.carbonMatte,
    'IntakeTunnel',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(10, 4, (u, v) => {
      const z = lerp(-0.942, -0.56, u);
      const y = evalMouthTopY(z);
      return [lerp(0.745, evalSideX(z, y) + 0.002, v), y - (1 - v) * 0.008, z];
    }, true),
    M.carbonGloss,
    'IntakeTopFrame',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(10, 4, (u, v) => {
      const z = lerp(-0.942, -0.60, u);
      const y = evalMouthBotY(z);
      return [lerp(0.745, evalSideX(z, y) + 0.002, v), y + (1 - v) * 0.006, z];
    }, false),
    M.carbonGloss,
    'IntakeBotFrame',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(4, 10, (u, v) => {
      const y = lerp(evalMouthTopY(-0.942), evalMouthBotY(-0.942), v);
      const xOuter = evalSideX(-0.942, y);
      return [lerp(xOuter - 0.056, xOuter + 0.001, u), y, -0.942 + (1 - u) * 0.026];
    }, true),
    M.carbonGloss,
    'IntakeRearBezel',
    false,
    true
  );
  addMirroredMesh(group, buildSurface(4, 6, (u, v) => [lerp(0.745, 0.94, u), lerp(0.745, 0.358, v), -0.922], true), M.chassisBlack, 'IntakeBackWall', false, false);
  addMirroredMesh(group, buildSurface(4, 6, (u, v) => [lerp(0.752, 0.922, u), lerp(0.725, 0.382, v), -0.908], true), M.radiatorMat, 'IntakeRadiator', false, false);
  addMirroredMesh(group, buildSurface(4, 6, (u, v) => [lerp(0.758, 0.934, u), lerp(0.736, 0.368, v), -0.888], true), M.hexGrille, 'IntakeHexGrille', false, false);

  const addIntakeBlade = (vLevel: number, pitchY: number) => {
    const zFront = evalMouthFrontZ(vLevel) - 0.04;
    addMirroredMesh(
      group,
      buildSurface(8, 5, (u, v) => {
        const z = lerp(-0.915, zFront, u);
        const yBase = lerp(evalMouthTopY(z), evalMouthBotY(z), vLevel);
        const x = lerp(0.745, evalSideX(z, yBase) - 0.008, v);
        return [x, yBase + (1 - v) * 0.016 + (u - 0.5) * pitchY + 0.0055, z, u * 0.45, v * 0.35];
      }, false),
      M.carbonGloss,
      'SideIntakeBladeTop',
      false,
      true
    );
    addMirroredMesh(
      group,
      buildSurface(8, 5, (u, v) => {
        const z = lerp(-0.915, zFront, u);
        const yBase = lerp(evalMouthTopY(z), evalMouthBotY(z), vLevel);
        const x = lerp(0.745, evalSideX(z, yBase) - 0.008, v);
        return [x, yBase + (1 - v) * 0.016 + (u - 0.5) * pitchY - 0.0055, z, u * 0.45, v * 0.35];
      }, true),
      M.carbonMatte,
      'SideIntakeBladeBot',
      false,
      true
    );
  };
  addIntakeBlade(0.36, 0.014);
  addIntakeBlade(0.68, 0.010);

  buildSideFlankSection(-2.14, -1.738, 10, (z) => env.ySill(z) + 0.02, (z) => env.yBelt(z), (z, _y, v) => -smoothstep(-1.90, -2.14, z) * v * 0.026, 'RearFlank');

  // Side skirts & bargeboard winglets
  const evalSkirtOuterX = (z: number) => env.xSill(z) + 0.052 + smoothstep(-0.2, -0.88, z) * 0.036;
  addMirroredMesh(
    group,
    buildSurface(18, 5, (u, v) => {
      const z = lerp(-0.96, 0.99, u);
      return [lerp(env.xSill(z) - 0.18, evalSkirtOuterX(z), v), env.ySill(z) + (1 - v) * 0.008 + smoothstep(-0.55, -0.96, z) * v * 0.018, z];
    }, false),
    M.carbonGloss,
    'SideSkirt'
  );
  const evalWingletTopY = (u: number) => env.ySill(lerp(-0.938, -0.44, u)) + 0.014 + Math.pow(1 - u, 1.85) * 0.145;
  addMirroredMesh(
    group,
    buildSurface(10, 4, (u, v) => {
      const z = lerp(-0.938, -0.44, u);
      return [evalSkirtOuterX(z) - Math.pow(1 - u, 1.6) * (1 - v) * 0.014, lerp(evalWingletTopY(u), env.ySill(z) + 0.008, v), z, u * 0.28, v * 0.48];
    }, false),
    M.carbonGloss,
    'SkirtWingOuter',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(10, 4, (u, v) => {
      const z = lerp(-0.938, -0.44, u);
      return [evalSkirtOuterX(z) - Math.pow(1 - u, 1.6) * (1 - v) * 0.014 - lerp(0.014, 0.006, 1 - v), lerp(evalWingletTopY(u), env.ySill(z) + 0.008, v), z, u * 0.28, v * 0.48];
    }, true),
    M.carbonMatte,
    'SkirtWingInner',
    false,
    true
  );

  // Rear haunches, engine deck surround & heat extractor louvers
  const evalGlassEdgeX = (z: number) => lerp(0.30, 0.39, clamp((z + 1.96) / 1.38, 0, 1));
  addMirroredMesh(
    group,
    buildSurface(22, 10, (u, v) => {
      const z = lerp(-2.14, -0.56, u);
      const yIn = lerp(env.yBelt(z) - 0.016, env.yRoofCenter(z) - 0.056, smoothstep(-1.95, -0.56, z));
      const haunch = Math.sin(v * Math.PI) * (0.052 * smoothstep(-2.14, -1.34, z) * smoothstep(-0.52, -1.16, z) + 0.014);
      return [lerp(env.xCabinBase(z), env.xShoulder(z) - 0.012, v), lerp(yIn, env.yBelt(z), Math.pow(v, 0.78)) + haunch, z];
    }, false),
    M.paint,
    'RearHaunchTop'
  );
  addMirroredMesh(
    group,
    buildSurface(16, 6, (u, v) => {
      const z = lerp(-1.96, -0.56, u);
      const yIn = env.yRoofCenter(z) - 0.032;
      const yOut = lerp(env.yBelt(z) - 0.022, env.yRoofCenter(z) - 0.062, smoothstep(-1.95, -0.56, z));
      return [lerp(evalGlassEdgeX(z) - 0.008, env.xCabinBase(z) + 0.022, v), lerp(yIn, yOut, v) - Math.sin(v * Math.PI) * 0.018, z];
    }, false),
    M.carbonMatte,
    'EngineDeckSurround',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(16, 3, (u, v) => {
      const z = lerp(-1.96, -0.58, u);
      const hw = evalGlassEdgeX(z);
      return [lerp(hw - 0.014, hw + 0.022, v), env.yRoofCenter(z) - 0.03 + Math.sin(v * Math.PI) * 0.005, z, u * 0.9, v * 0.08];
    }, false),
    M.carbonGloss,
    'HatchBezelFrame',
    false,
    true
  );

  for (let i = 0; i < 6; i++) {
    const z = -0.74 - i * 0.175;
    const xIn = evalGlassEdgeX(z) + 0.028;
    const xOut = env.xCabinBase(z) - 0.016;
    const louverW = Math.max(0.09, xOut - xIn);
    const xC = (xIn + xOut) * 0.5;
    const yIn = env.yRoofCenter(z) - 0.034;
    const yOut = lerp(env.yBelt(z) - 0.024, env.yRoofCenter(z) - 0.06, smoothstep(-1.95, -0.56, z));
    const yC = (yIn + yOut) * 0.5 - 0.002;
    const tiltZ = Math.atan2(yOut - yIn, Math.max(0.05, xOut - xIn));
    const slatGeo = buildSurface(2, 2, (u, v) => [lerp(-louverW * 0.5, louverW * 0.5, v), Math.sin(v * Math.PI) * 0.003, lerp(-0.026, 0.026, u), v * 0.18, u * 0.06], false);
    const slatR = new THREE.Mesh(slatGeo, M.carbonGloss);
    slatR.position.set(xC, yC, z); slatR.rotation.set(-0.28, 0, tiltZ);
    group.add(slatR);
    const slatL = new THREE.Mesh(mirrorGeoX(slatGeo), M.carbonGloss);
    slatL.position.set(-xC, yC, z); slatL.rotation.set(-0.28, 0, -tiltZ);
    group.add(slatL);
  }

  // Windshield, double-bubble roof, dorsal teardrop snorkel, pillars & flying buttresses
  const evalWindshieldEdge = (u: number, s: number) => {
    const z = lerp(0.26, 0.92, u);
    const halfW = lerp(env.xRoofTop(0.26), env.xCabinBase(0.92), Math.pow(u, 0.75));
    return [s * halfW, env.yRoofCenter(z) - s * s * lerp(0.032, 0.048, u), z - s * s * lerp(0.11, 0.19, u)];
  };

  group.add(
    new THREE.Mesh(
      buildSurface(16, 16, (u, v) => {
        const p = evalWindshieldEdge(u, lerp(-1, 1, v));
        return [p[0], p[1], p[2], v, u];
      }, false),
      M.cabinGlass
    )
  );
  group.add(
    new THREE.Mesh(
      buildSurface(14, 3, (u, v) => {
        const pBase = evalWindshieldEdge(1.0, lerp(-1, 1, u));
        return [pBase[0], pBase[1] - v * 0.018, pBase[2] + v * 0.055];
      }, true),
      M.chassisBlack
    )
  );

  const roofMesh = new THREE.Mesh(
    buildSurface(16, 14, (u, v) => {
      const z = lerp(-0.52, 0.28, u);
      const halfW = env.xRoofTop(z);
      const x = lerp(-halfW, halfW, v);
      const s = x / Math.max(0.05, halfW);
      const bubble = Math.sin(Math.min(1, Math.abs(s)) * Math.PI) * 0.015 * smoothstep(-0.52, -0.22, z);
      return [x, env.yRoofCenter(z) - Math.pow(Math.abs(s), 2.2) * 0.036 + bubble, z];
    }, false),
    M.carbonGloss
  );
  roofMesh.castShadow = true; roofMesh.receiveShadow = true;
  group.add(roofMesh);

  const evalScoopProfile = (u: number) => {
    const z = lerp(-0.60, 0.08, u);
    const w = lerp(0.024, 0.098, Math.pow(Math.sin(Math.pow(u, 0.78) * Math.PI * 0.92), 0.75)) * (u < 0.08 ? lerp(0.5, 1.0, u / 0.08) : 1.0);
    const h = lerp(0.002, 0.048, smoothstep(0.0, 0.72, u)) * (u > 0.92 ? lerp(1.0, 0.88, (u - 0.92) / 0.08) : 1.0);
    return { z, w: Math.max(0.018, w), h };
  };
  const roofScoop = new THREE.Mesh(
    buildSurface(16, 10, (u, v) => {
      const p = evalScoopProfile(u);
      const s = lerp(-1, 1, v);
      return [s * p.w, env.yRoofCenter(p.z) + p.h * Math.pow(Math.max(0, 1 - s * s), 0.62) - 0.002, p.z, u * 0.45, v * 0.25];
    }, false),
    M.carbonGloss
  );
  roofScoop.castShadow = true;
  group.add(roofScoop);

  const scoopFront = evalScoopProfile(1.0);
  group.add(
    new THREE.Mesh(
      buildSurface(8, 4, (u, v) => {
        const s = lerp(-1, 1, u);
        return [s * scoopFront.w * 0.88, env.yRoofCenter(scoopFront.z) + lerp(0, scoopFront.h * 0.86 * Math.pow(Math.max(0, 1 - s * s), 0.62), v), scoopFront.z - 0.016];
      }, false),
      M.chassisBlack
    )
  );
  const scoopVane = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.036, 0.045), M.carbonGloss);
  scoopVane.position.set(0, env.yRoofCenter(scoopFront.z) + 0.018, scoopFront.z - 0.01);
  group.add(scoopVane);

  group.add(
    new THREE.Mesh(
      buildSurface(8, 12, (u, v) => {
        const z = lerp(-0.62, -0.48, u);
        const hw = lerp(0.425, 0.445, u);
        const x = lerp(-hw, hw, v);
        const s = x / hw;
        return [x, env.yRoofCenter(z) - s * s * 0.036, z, u * 0.16, v * 0.65];
      }, false),
      M.carbonGloss
    )
  );

  const chmsl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.006, 0.012), M.tailGlow);
  chmsl.position.set(0, env.yRoofCenter(-0.618) + 0.001, -0.618);
  group.add(chmsl);

  addMirroredMesh(
    group,
    buildSurface(14, 4, (u, v) => {
      const p = evalWindshieldEdge(u, 1.0);
      return [p[0] + lerp(-0.014, 0.048, v), p[1] + Math.sin(v * Math.PI) * 0.008 - v * 0.014, p[2] - v * 0.022];
    }, false),
    M.carbonGloss,
    'APillar',
    false,
    true
  );
  addMirroredMesh(
    group,
    buildSurface(14, 4, (u, v) => {
      const z = lerp(-0.52, 0.28, u);
      return [env.xRoofTop(z) + lerp(-0.014, 0.036, v), env.yRoofCenter(z) - 0.036 - v * 0.024 + Math.sin(v * Math.PI) * 0.006, z];
    }, false),
    M.carbonGloss,
    'RoofRail',
    false,
    true
  );

  const evalSideWinRearZ = (v: number) => lerp(-0.62, -0.26, Math.pow(v, 0.82));
  addMirroredMesh(
    group,
    buildSurface(14, 8, (u, v) => {
      const z = lerp(evalSideWinRearZ(v), lerp(0.72, 0.2, Math.pow(v, 1.06)), u);
      const y = lerp(env.yBelt(z) - 0.006, env.yRoofCenter(z) - 0.04, v);
      return [lerp(env.xShoulder(z) - 0.165, env.xRoofTop(z) - 0.002, Math.pow(v, 0.86)) + Math.sin(v * Math.PI) * 0.016, y, z];
    }, true),
    M.cabinGlass,
    'SideWindow',
    false,
    false
  );

  addMirroredMesh(
    group,
    buildSurface(10, 8, (u, v) => {
      const z = lerp(lerp(-0.88, -0.52, v), evalSideWinRearZ(v), u);
      const y = lerp(env.yBelt(z) - 0.008, env.yRoofCenter(z) - 0.036, v);
      return [lerp(env.xShoulder(z) - 0.165, env.xRoofTop(z) + 0.014, Math.pow(v, 0.84)) + Math.sin(v * Math.PI) * 0.016, y, z];
    }, false),
    M.paint,
    'CPillarOuter'
  );
  addMirroredMesh(
    group,
    buildSurface(8, 8, (u, v) => {
      const zLead = evalSideWinRearZ(v);
      const y = lerp(env.yBelt(zLead) - 0.01, env.yRoofCenter(zLead) - 0.038, v);
      const xOut = lerp(env.xShoulder(zLead) - 0.165, env.xRoofTop(zLead) + 0.014, Math.pow(v, 0.84));
      return [lerp(evalGlassEdgeX(-0.58) + 0.01, xOut, u), y, lerp(lerp(-0.88, -0.52, v), zLead, u)];
    }, true),
    M.carbonMatte,
    'CPillarInnerSeal',
    false,
    true
  );

  const evalBut = (u: number) => {
    const z = lerp(-1.96, -0.24, u);
    const xCenter = lerp(0.715, 0.450, Math.pow(u, 0.78));
    const halfW = lerp(0.068, 0.042, u);
    const yTop = lerp(0.876, env.yRoofCenter(-0.24) - 0.034, Math.pow(u, 0.88));
    const thick = lerp(0.036, 0.042, Math.sin(u * Math.PI * 0.72)) * (u > 0.88 ? lerp(1.0, 0.35, (u - 0.88) / 0.12) : 1.0);
    return { z, xCenter, halfW, yTop, thick };
  };
  addMirroredMesh(group, buildSurface(16, 5, (u, v) => { const b = evalBut(u); return [b.xCenter + lerp(-b.halfW, b.halfW, v), b.yTop + Math.sin(v * Math.PI) * 0.012, b.z]; }, false), M.paint, 'ButtressTop');
  addMirroredMesh(group, buildSurface(16, 5, (u, v) => { const b = evalBut(u); return [b.xCenter + lerp(-b.halfW, b.halfW, v), b.yTop - b.thick, b.z]; }, true), M.carbonGloss, 'ButtressUnder', false, true);
  addMirroredMesh(group, buildSurface(16, 3, (u, v) => { const b = evalBut(u); return [b.xCenter + b.halfW, lerp(b.yTop, b.yTop - b.thick, v), b.z]; }, false), M.paint, 'ButtressOuter', false, true);
  addMirroredMesh(group, buildSurface(16, 3, (u, v) => { const b = evalBut(u); return [b.xCenter - b.halfW, lerp(b.yTop - b.thick, b.yTop, v), b.z]; }, false), M.carbonGloss, 'ButtressInner', false, true);

  // Smoked rear glass hatch & rear cowl
  group.add(
    new THREE.Mesh(
      buildSurface(16, 10, (u, v) => {
        const z = lerp(-1.96, -0.58, u);
        const hw = evalGlassEdgeX(z);
        const x = lerp(-hw, hw, v);
        const s = x / hw;
        return [x, env.yRoofCenter(z) - s * s * 0.03, z];
      }, false),
      M.engineGlass
    )
  );
  group.add(
    new THREE.Mesh(
      buildSurface(12, 4, (u, v) => {
        const x = lerp(-0.56, 0.56, u);
        return [x, lerp(0.832, 0.822, v) + (1 - Math.abs(x) / 0.56) * 0.01, lerp(-2.0, -1.86, v)];
      }, true),
      M.carbonMatte
    )
  );

  // Rear Kamm-tail ducktail, grille, cheeks & diffuser
  const tailLip = new THREE.Mesh(
    buildSurface(18, 6, (u, v) => {
      const s = lerp(-1, 1, u);
      const zCurve = -2.14 + s * s * 0.09;
      return [s * 0.875, lerp(0.822, 0.864, v) + (1 - s * s) * 0.014, lerp(zCurve + 0.24, zCurve, v)];
    }, false),
    M.paint
  );
  tailLip.castShadow = true; tailLip.receiveShadow = true;
  group.add(tailLip);

  const rearCavity = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 0.48), M.chassisBlack);
  rearCavity.position.set(0, 0.56, -2.01); rearCavity.rotation.y = Math.PI;
  group.add(rearCavity);
  const rearHex = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 0.36), M.hexGrille);
  rearHex.position.set(0, 0.55, -2.04); rearHex.rotation.y = Math.PI;
  group.add(rearHex);

  addMirroredMesh(
    group,
    buildSurface(8, 6, (u, v) => {
      const x = lerp(0.62, 0.875, u);
      return [x, lerp(0.32, 0.78, v), -2.07 + smoothstep(0.62, 0.875, x) * 0.055];
    }, true),
    M.paint,
    'RearCheek'
  );

  const diffRoof = new THREE.Mesh(
    buildSurface(14, 6, (u, v) => {
      const x = lerp(-0.76, 0.76, u);
      return [x, lerp(0.115, 0.345, v * v) + (1 - Math.abs(x) / 0.76) * 0.025 * v, lerp(-1.72, -2.26, v)];
    }, true),
    M.carbonGloss
  );
  diffRoof.receiveShadow = true;
  group.add(diffRoof);

  [-0.66, -0.44, -0.22, 0.22, 0.44, 0.66].forEach((fx) => {
    const fShape = new THREE.Shape();
    fShape.moveTo(0, 0);
    fShape.lineTo(0.56, 0.03);
    fShape.lineTo(0.58, 0.24);
    fShape.quadraticCurveTo(0.30, 0.16, 0, 0.03);
    fShape.closePath();
    const fGeo = new THREE.ExtrudeGeometry(fShape, { depth: 0.015, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1 });
    const fin = new THREE.Mesh(fGeo, M.carbonGloss);
    fin.rotation.y = Math.PI / 2;
    fin.position.set(fx - 0.0075, 0.115, -1.72);
    group.add(fin);
  });

  const f1House = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.132, 0.042), M.chassisBlack);
  f1House.position.set(0, 0.275, -2.23);
  group.add(f1House);
  for (let i = 0; i < 4; i++) {
    const dot = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.01), M.rainLightGlow);
    dot.position.set(0, 0.232 + i * 0.028, -2.252);
    group.add(dot);
  }

  // Swan-neck active NACA rear wing
  const wingBlade = new THREE.Mesh(
    buildSurface(20, 12, (u, v) => {
      const s = lerp(-1, 1, u);
      const chord = lerp(0.30, 0.24, Math.abs(s) * 0.65);
      const sweepZ = -2.06 - s * s * 0.06;
      const theta = v * Math.PI * 2;
      const xc = 0.5 * (1 - Math.cos(theta));
      const yt = 0.14 * chord * (1.45 * Math.sqrt(Math.max(0, xc)) - 0.63 * xc - 0.82 * xc * xc);
      const camber = -0.045 * chord * Math.sin(xc * Math.PI);
      const yLocal = camber + (theta < Math.PI ? 1 : -1) * yt;
      const aoa = 0.17;
      const zLocal = (xc - 0.4) * chord;
      return [s * 0.93, 1.032 + (zLocal * Math.sin(aoa) + yLocal * Math.cos(aoa)) - s * s * 0.016, sweepZ - (zLocal * Math.cos(aoa) - yLocal * Math.sin(aoa))];
    }, true),
    M.carbonGloss
  );
  wingBlade.castShadow = true; wingBlade.receiveShadow = true;
  group.add(wingBlade);

  for (const side of [-1, 1]) {
    const ep = new THREE.Shape();
    ep.moveTo(0, 0); ep.lineTo(0.34, 0.035); ep.lineTo(0.30, 0.165); ep.quadraticCurveTo(0.14, 0.145, -0.02, 0.072); ep.closePath();
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(ep, { depth: 0.013, bevelEnabled: false }), M.carbonGloss);
    m.rotation.y = Math.PI / 2; m.position.set(side * 0.935 - (side < 0 ? 0.013 : 0), 0.932, -1.97); m.castShadow = true;
    group.add(m);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.028, 0.22), M.paint);
    strip.position.set(side * 0.946, 1.032, -2.14); strip.rotation.x = -0.17;
    group.add(strip);

    const sn = new THREE.Shape();
    sn.moveTo(0, 0); sn.bezierCurveTo(0.02, 0.12, 0.09, 0.21, 0.22, 0.225); sn.lineTo(0.24, 0.185); sn.bezierCurveTo(0.14, 0.175, 0.07, 0.1, 0.06, 0); sn.closePath();
    const p = new THREE.Mesh(new THREE.ExtrudeGeometry(sn, { depth: 0.015, bevelEnabled: false }), M.titaniumDark);
    p.rotation.y = Math.PI / 2; p.position.set(side * 0.32 - 0.0075, 0.836, -1.91);
    group.add(p);
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.16, 8), M.chassisBlack);
    piston.position.set(side * 0.32, 0.922, -1.99); piston.rotation.x = -0.35;
    group.add(piston);
  }

  // Aero side mirrors
  for (const side of [-1, 1]) {
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.03, 0.102), M.carbonGloss);
    mount.position.set(side * 0.862, 0.774, 0.53); mount.rotation.z = -side * 0.18;
    group.add(mount);

    const stalkCurve = makeCurve3([[side * 0.854, 0.778, 0.53], [side * 0.926, 0.804, 0.486], [side * 0.992, 0.822, 0.445]]);
    group.add(
      new THREE.Mesh(
        buildSurface(8, 8, (u, v) => {
          const p = stalkCurve.getPoint(u);
          const ang = v * Math.PI * 2;
          return [p.x, p.y + Math.sin(ang) * lerp(0.0105, 0.008, u), p.z + Math.cos(ang) * lerp(0.026, 0.018, u)];
        }, side < 0),
        M.carbonGloss
      )
    );

    const capGeo = new THREE.SphereGeometry(0.064, 14, 10);
    capGeo.scale(1.42, 0.54, 0.8);
    const cap = new THREE.Mesh(capGeo, M.paint);
    cap.position.set(side * 1.0, 0.832, 0.44); cap.rotation.y = -side * 0.2;
    group.add(cap);
    const bezel = new THREE.Mesh(new THREE.CircleGeometry(0.044, 12), M.chassisBlack);
    bezel.scale.set(1.42, 0.62, 1); bezel.position.set(side * 0.996, 0.826, 0.402); bezel.rotation.y = Math.PI - side * 0.2;
    group.add(bezel);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.038, 12), M.mirrorChrome);
    glass.scale.set(1.42, 0.62, 1); glass.position.set(side * 0.995, 0.826, 0.399); glass.rotation.y = Math.PI - side * 0.2;
    group.add(glass);
  }

  // Nose badge & wiper
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.026, 0.004, 12), M.caliperGold);
  badge.scale.set(0.8, 1, 1.3); badge.position.set(0, 0.422, 2.208); badge.rotation.x = Math.PI * 0.5 - 0.56;
  group.add(badge);
  const wiperArm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.68), M.chassisBlack);
  wiperArm.position.set(0.02, 0.768, 0.835); wiperArm.rotation.set(-0.62, 0.14, 0.08);
  group.add(wiperArm);

  return group;
}

function buildOptics(M: CarMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Optics';

  for (const side of [-1, 1]) {
    group.add(
      new THREE.Mesh(
        buildSurface(10, 6, (u, v) => {
          const z = lerp(1.66, 2.13, u);
          return [side * lerp(env.xHoodEdge(z) + 0.068, env.xShoulder(z) - 0.145, v), lerp(env.yHoodCenter(z), env.yBelt(z), lerp(0.18, 0.7, v)) - 0.056 + Math.sin(v * Math.PI) * 0.008, z];
        }, side < 0),
        M.chassisBlack
      )
    );
    const drlCurve = makeCurve3([[side * 0.49, 0.456, 2.09], [side * 0.58, 0.506, 1.98], [side * 0.65, 0.574, 1.85], [side * 0.67, 0.64, 1.7]]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(drlCurve, 14, 0.0068, 6, false), M.drlGlow));

    [[0.54, 0.5, 2.01], [0.59, 0.542, 1.91], [0.64, 0.592, 1.8]].forEach((p) => {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.022, 0.044, 10), M.titaniumDark);
      barrel.rotation.set(Math.PI * 0.48, 0, -side * 0.14);
      barrel.position.set(side * p[0], p[1] + 0.008, p[2] - 0.005);
      group.add(barrel);
      const ledCore = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), M.projectorGlow);
      ledCore.position.set(side * p[0], p[1] + 0.01, p[2] + 0.012);
      group.add(ledCore);
    });

    group.add(
      new THREE.Mesh(
        buildSurface(10, 6, (u, v) => {
          const z = lerp(1.64, 2.13, u);
          return [side * lerp(env.xHoodEdge(z) + 0.062, env.xShoulder(z) - 0.132, v), lerp(env.yHoodCenter(z) + 0.022, env.yBelt(z), lerp(0.18, 0.7, v)) + Math.sin(v * Math.PI) * 0.014 + 0.001, z];
        }, side < 0),
        M.headlightLens
      )
    );
  }

  // Dual continuous OLED rear tail light bar
  const tailCurve = makeCurve3([[-0.84, 0.728, -2.04], [-0.62, 0.742, -2.09], [-0.3, 0.75, -2.115], [0, 0.752, -2.12], [0.3, 0.75, -2.115], [0.62, 0.742, -2.09], [0.84, 0.728, -2.04]]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 28, 0.011, 6, false), M.tailGlow));
  const lowerTailCurve = makeCurve3([[-0.8, 0.692, -2.04], [-0.58, 0.706, -2.09], [-0.28, 0.714, -2.112], [0, 0.716, -2.116], [0.28, 0.714, -2.112], [0.58, 0.706, -2.09], [0.8, 0.692, -2.04]]);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(lowerTailCurve, 28, 0.006, 6, false), M.tailGlow));

  group.add(
    new THREE.Mesh(
      buildSurface(18, 4, (u, v) => {
        const s = lerp(-1, 1, u);
        return [s * 0.85, lerp(0.672, 0.774, v) - s * s * 0.018, -2.132 + s * s * 0.088];
      }, true),
      M.tailLens
    )
  );
  return group;
}

function buildEngineBay(M: CarMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'EngineBayV12';

  const firewallBack = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.024), M.carbonMatte);
  firewallBack.position.set(0, 0.58, -0.57); group.add(firewallBack);
  const firewallFoil = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.4), M.goldFoil);
  firewallFoil.position.set(0, 0.55, -0.584); firewallFoil.rotation.y = Math.PI; group.add(firewallFoil);

  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.48, 1.38), M.carbonMatte);
    wall.position.set(side * 0.365, 0.57, -1.24); wall.rotation.y = -side * 0.055; group.add(wall);
  }
  const bayFloor = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.04, 1.38), M.chassisBlack);
  bayFloor.position.set(0, 0.34, -1.24); group.add(bayFloor);

  const valveShape = new THREE.Shape();
  valveShape.moveTo(-0.068, -0.058); valveShape.lineTo(0.068, -0.058); valveShape.lineTo(0.06, 0.058); valveShape.lineTo(-0.06, 0.058); valveShape.closePath();
  const valveGeo = new THREE.ExtrudeGeometry(valveShape, { depth: 0.76, bevelEnabled: false });
  valveGeo.center();

  for (const side of [-1, 1]) {
    const head = new THREE.Mesh(valveGeo, M.valveRed);
    head.position.set(side * 0.188, 0.585, -1.16); head.rotation.z = side * 0.46; group.add(head);
    for (let k = 0; k < 3; k++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.01, 0.72), M.machinedMetal);
      fin.position.set(side * (0.16 + k * 0.028), 0.654 - k * 0.011, -1.16); fin.rotation.z = side * 0.46; group.add(fin);
    }
    const plenum = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.68, 12), M.carbonGloss);
    plenum.rotation.x = Math.PI / 2; plenum.position.set(side * 0.105, 0.71, -1.16); group.add(plenum);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.7, 6), M.anodizedRed);
    rail.rotation.x = Math.PI / 2; rail.position.set(side * 0.162, 0.652, -1.16); group.add(rail);
    for (let r = 0; r < 6; r++) {
      const runner = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.019, 0.11, 8), M.machinedMetal);
      runner.position.set(side * 0.138, 0.655, -0.84 - r * 0.125); runner.rotation.z = -side * 0.35; group.add(runner);
    }
  }

  const addStrut = (pA: THREE.Vector3, pB: THREE.Vector3) => {
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(pA, pB), 2, 0.0115, 6, false), M.machinedMetal));
  };
  const fl = new THREE.Vector3(-0.345, 0.822, -0.71);
  const fr = new THREE.Vector3(0.345, 0.822, -0.71);
  const rl = new THREE.Vector3(-0.305, 0.778, -1.54);
  const rr = new THREE.Vector3(0.305, 0.778, -1.54);
  addStrut(fl, rr); addStrut(fr, rl);
  const centerNode = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.022, 8), M.titaniumDark);
  centerNode.position.copy(fl).add(rr).multiplyScalar(0.5); group.add(centerNode);

  return group;
}

function buildExhaust(M: CarMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Exhaust';

  const surrShape = new THREE.Shape();
  surrShape.moveTo(-0.34, 0.075); surrShape.lineTo(0.34, 0.075); surrShape.lineTo(0.38, 0); surrShape.lineTo(0.34, -0.075); surrShape.lineTo(-0.34, -0.075); surrShape.lineTo(-0.38, 0); surrShape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.31, 0.052); hole.lineTo(0.31, 0.052); hole.lineTo(0.345, 0); hole.lineTo(0.31, -0.052); hole.lineTo(-0.31, -0.052); hole.lineTo(-0.345, 0); hole.closePath();
  surrShape.holes.push(hole);
  const surround = new THREE.Mesh(new THREE.ExtrudeGeometry(surrShape, { depth: 0.08, bevelEnabled: false }), M.carbonGloss);
  surround.position.set(0, 0.565, -2.115); group.add(surround);

  [-0.21, -0.07, 0.07, 0.21].forEach((px, idx) => {
    const outerR = idx === 1 || idx === 2 ? 0.05 : 0.044;
    const pipeGeo = new THREE.CylinderGeometry(outerR, outerR * 0.96, 0.24, 16, 1, true);
    pipeGeo.rotateX(Math.PI / 2);
    const uv = pipeGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), 0.5);
    const tip = new THREE.Mesh(pipeGeo, M.exhaustTitanium);
    tip.position.set(px, 0.565, -2.04); group.add(tip);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(outerR - 0.001, 0.0035, 6, 16), M.machinedMetal);
    rim.position.set(px, 0.565, -2.16); group.add(rim);

    const inner = new THREE.Mesh(new THREE.CylinderGeometry(outerR - 0.004, outerR - 0.006, 0.23, 12, 1, true), M.sootInner);
    inner.rotation.x = Math.PI / 2; inner.position.set(px, 0.565, -2.04); group.add(inner);

    const plug = new THREE.Mesh(new THREE.CircleGeometry(outerR - 0.005, 12), M.sootBlack);
    plug.position.set(px, 0.565, -1.925); plug.rotation.y = Math.PI; group.add(plug);
  });
  return group;
}

function buildInterior(M: CarMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Interior';

  const bulkhead = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 0.78), M.alcantara);
  bulkhead.position.set(0, 0.59, -0.45); group.add(bulkhead);

  for (const sx of [-0.33, 0.33]) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.018, 6, 14, Math.PI), M.carbonGloss);
    hoop.position.set(sx, 0.8, -0.35); group.add(hoop);

    const s = new THREE.Group();
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.44), M.alcantara);
    cushion.position.set(0, 0.25, 0.06); cushion.rotation.x = -0.14; s.add(cushion);
    for (const bs of [-1, 1]) {
      const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.16, 0.42), M.alcantara);
      bolster.position.set(bs * 0.18, 0.3, 0.06); bolster.rotation.set(-0.14, 0, -bs * 0.24); s.add(bolster);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.64, 0.085), M.alcantara);
    back.position.set(0, 0.56, -0.22); back.rotation.x = -0.34; s.add(back);
    const shellBack = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.66, 0.025), M.carbonGloss);
    shellBack.position.set(0, 0.555, -0.268); shellBack.rotation.x = -0.34; s.add(shellBack);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.56, 0.01), M.anodizedRed);
    stripe.position.set(0, 0.56, -0.175); stripe.rotation.x = -0.34; s.add(stripe);
    s.position.x = sx;
    group.add(s);
  }

  const tunnel = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 1.38), M.carbonGloss);
  tunnel.position.set(0, 0.29, 0.1); group.add(tunnel);

  group.add(
    new THREE.Mesh(
      buildSurface(8, 6, (u, v) => {
        const x = lerp(-0.66, 0.66, u);
        return [x, lerp(0.64, 0.7, v) - Math.pow(x / 0.66, 2) * 0.04, lerp(0.46, 0.72, v) - Math.pow(x / 0.66, 2) * 0.08];
      }, true),
      M.alcantara
    )
  );

  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.105), M.clusterMat);
  cluster.position.set(-0.33, 0.705, 0.51); cluster.rotation.set(-0.18, Math.PI, 0); group.add(cluster);

  const wheelGrp = new THREE.Group();
  wheelGrp.add(new THREE.Mesh(new THREE.TorusGeometry(0.142, 0.023, 8, 20), M.alcantara));
  const topMark = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.048, 0.044), M.anodizedRed);
  topMark.position.y = 0.142; wheelGrp.add(topMark);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.038, 12), M.carbonGloss);
  hub.rotation.x = Math.PI / 2; wheelGrp.add(hub);
  wheelGrp.position.set(-0.33, 0.655, 0.36); wheelGrp.rotation.x = -0.34;
  group.add(wheelGrp);

  const rearView = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.042, 0.025), M.chassisBlack);
  rearView.position.set(0, 0.96, 0.42); group.add(rearView);

  return group;
}

function buildWheelAssembly(side: number, isFront: boolean, M: CarMaterials): { steerPivot: THREE.Group; spinPivot: THREE.Group; batch: StaticBatchResult[] } {
  const steerPivot = new THREE.Group();
  const spinPivot = new THREE.Group();
  const rTire = isFront ? DIM.R_TIRE_F : DIM.R_TIRE_R;
  const rRim = isFront ? DIM.R_RIM_F : DIM.R_RIM_R;
  const width = isFront ? DIM.W_TIRE_F : DIM.W_TIRE_R;
  const hw = width / 2;
  const concavity = isFront ? 0.038 : 0.092;

  const crownHalf = hw - 0.016;
  const sidePts = [
    new THREE.Vector2(rRim - 0.002, -hw + 0.006),
    new THREE.Vector2(rRim + 0.016, -hw),
    new THREE.Vector2((rRim + rTire) * 0.52, -hw - 0.008),
    new THREE.Vector2(rTire - 0.01, -crownHalf - 0.005),
    new THREE.Vector2(rTire, -crownHalf),
  ];
  const sideGeo1 = new THREE.LatheGeometry(sidePts, 28); sideGeo1.rotateZ(Math.PI / 2);
  spinPivot.add(new THREE.Mesh(sideGeo1, M.tireSidewall));
  const sideGeo2 = new THREE.LatheGeometry(sidePts.map((p) => new THREE.Vector2(p.x, -p.y)).reverse(), 28); sideGeo2.rotateZ(Math.PI / 2);
  spinPivot.add(new THREE.Mesh(sideGeo2, M.tireSidewall));

  const treadGeo = new THREE.LatheGeometry([new THREE.Vector2(rTire, -crownHalf), new THREE.Vector2(rTire + 0.002, 0), new THREE.Vector2(rTire, crownHalf)], 32);
  treadGeo.rotateZ(Math.PI / 2);
  const treadMesh = new THREE.Mesh(treadGeo, M.tireTread);
  treadMesh.castShadow = true; treadMesh.receiveShadow = true;
  spinPivot.add(treadMesh);

  const rimPts = [
    new THREE.Vector2(rRim - 0.022, -hw + 0.014),
    new THREE.Vector2(rRim + 0.004, -hw + 0.012),
    new THREE.Vector2(rRim + 0.004, -hw + 0.026),
    new THREE.Vector2(rRim - 0.014, -hw + 0.036),
    new THREE.Vector2(rRim - 0.018, hw - 0.042),
    new THREE.Vector2(rRim - 0.002, hw - 0.022),
    new THREE.Vector2(rRim + 0.005, hw - 0.012),
    new THREE.Vector2(rRim - 0.009, hw - 0.006),
    new THREE.Vector2(rRim - 0.018, hw - 0.018),
  ];
  const barrelGeo = new THREE.LatheGeometry(rimPts, 28); barrelGeo.rotateZ(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, M.wheelBronze);
  barrel.castShadow = true; spinPivot.add(barrel);

  const lipRing = new THREE.Mesh(new THREE.TorusGeometry(rRim - 0.003, 0.0042, 6, 28), M.machinedMetal);
  lipRing.rotation.y = Math.PI / 2; lipRing.position.x = side * (hw - 0.009);
  spinPivot.add(lipRing);

  const hubX = side * (hw - 0.026 - concavity);
  const lipX = side * (hw - 0.018);
  for (let i = 0; i < 5; i++) {
    const baseAngle = (i / 5) * Math.PI * 2;
    for (const branch of [-1, 1]) {
      const a0 = baseAngle + branch * 0.07;
      const a1 = baseAngle + branch * 0.285;
      const midA = lerp(a0, a1, 0.48);
      const r0 = 0.068;
      const r1 = rRim - 0.014;
      const rm = lerp(r0, r1, 0.5);
      const midX = lerp(hubX, lipX, 0.58);
      const curve = makeCurve3([[hubX, Math.sin(a0) * r0, Math.cos(a0) * r0], [midX, Math.sin(midA) * rm, Math.cos(midA) * rm], [lipX, Math.sin(a1) * r1, Math.cos(a1) * r1]]);
      spinPivot.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 6, isFront ? 0.0115 : 0.0128, 6, false), M.wheelBronze));
    }
  }

  const hubPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.076, 0.044, 16), M.wheelBronze);
  hubPlate.rotation.z = Math.PI / 2; hubPlate.position.x = hubX - side * 0.012; spinPivot.add(hubPlate);
  const lockNut = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.032, 6), M.titaniumDark);
  lockNut.rotation.z = Math.PI / 2; lockNut.position.x = hubX + side * 0.022; spinPivot.add(lockNut);
  const lockRing = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.008, 6, 16), side > 0 ? M.anodizedRed : M.anodizedBlue);
  lockRing.rotation.y = Math.PI / 2; lockRing.position.x = hubX + side * 0.013; spinPivot.add(lockRing);

  const rRotor = isFront ? 0.205 : 0.192;
  const rotorX = side * (hw - 0.078 - concavity * 0.6);
  const discGeo = new THREE.CylinderGeometry(rRotor, rRotor, 0.032, 24); discGeo.rotateZ(Math.PI / 2);
  const discMesh = new THREE.Mesh(discGeo, M.brakeRotor); discMesh.position.x = rotorX; spinPivot.add(discMesh);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.102, 0.108, 0.046, 16), M.chassisBlack);
  hat.rotation.z = Math.PI / 2; hat.position.x = rotorX + side * 0.005; spinPivot.add(hat);

  // Batch rotating wheel spokes + rim + rotor into ~5 draw calls per wheel instead of ~18!
  const wheelBatch = batchStaticMeshes(spinPivot);
  steerPivot.add(spinPivot);

  // Fixed monoblock brake caliper (never spins with wheel!)
  const calArc = isFront ? 1.18 : 0.96;
  const startAng = isFront ? Math.PI - calArc / 2 : -calArc / 2;
  const calShape = new THREE.Shape();
  calShape.absarc(0, 0, rRotor + 0.028, startAng, startAng + calArc, false);
  calShape.absarc(0, 0, rRotor - 0.056, startAng + calArc, startAng, true);
  calShape.closePath();
  const calGeo = new THREE.ExtrudeGeometry(calShape, { depth: 0.072, bevelEnabled: false });
  calGeo.center(); calGeo.rotateY(Math.PI / 2);
  const caliper = new THREE.Mesh(calGeo, M.caliperGold);
  caliper.position.set(rotorX, 0, isFront ? -(rRotor - 0.015) : rRotor - 0.015);
  steerPivot.add(caliper);

  return { steerPivot, spinPivot, batch: [wheelBatch] };
}

export interface HypercarRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  frontWheelL: THREE.Group;
  frontWheelR: THREE.Group;
  wheelSpins: THREE.Group[];
  setLights: (headlightsOn: boolean, braking: boolean, reversing: boolean) => void;
  dispose: () => void;
}

export function buildHypercarRig(isSoftwareGl: boolean): HypercarRig {
  const root = new THREE.Group();
  root.name = 'HypercarRoot';

  const bodyTilt = new THREE.Group();
  bodyTilt.name = 'HypercarBodyTilt';
  root.add(bodyTilt);

  const textures = createCarTextures(isSoftwareGl ? 1 : 4);
  const M = createCarMaterials(textures);

  const staticGroup = new THREE.Group();
  staticGroup.name = 'HypercarStatic';
  staticGroup.add(buildChassisCore(M));
  staticGroup.add(buildBodywork(M));
  staticGroup.add(buildOptics(M));
  staticGroup.add(buildEngineBay(M));
  staticGroup.add(buildExhaust(M));
  staticGroup.add(buildInterior(M));

  // Collapse ~140 static chassis/body/interior/engine meshes into ~16 draw calls!
  const bodyBatch = batchStaticMeshes(staticGroup);
  bodyTilt.add(staticGroup);

  const wFR = buildWheelAssembly(1, true, M);
  wFR.steerPivot.position.set(DIM.X_WHEEL_F, DIM.R_TIRE_F - DIM.AXLE_DROP, DIM.Z_FRONT_AXLE);
  bodyTilt.add(wFR.steerPivot);

  const wFL = buildWheelAssembly(-1, true, M);
  wFL.steerPivot.position.set(-DIM.X_WHEEL_F, DIM.R_TIRE_F - DIM.AXLE_DROP, DIM.Z_FRONT_AXLE);
  bodyTilt.add(wFL.steerPivot);

  const wRR = buildWheelAssembly(1, false, M);
  wRR.steerPivot.position.set(DIM.X_WHEEL_R, DIM.R_TIRE_R - DIM.AXLE_DROP, DIM.Z_REAR_AXLE);
  bodyTilt.add(wRR.steerPivot);

  const wRL = buildWheelAssembly(-1, false, M);
  wRL.steerPivot.position.set(-DIM.X_WHEEL_R, DIM.R_TIRE_R - DIM.AXLE_DROP, DIM.Z_REAR_AXLE);
  bodyTilt.add(wRL.steerPivot);

  const setLights = (headlightsOn: boolean, braking: boolean, reversing: boolean) => {
    if (headlightsOn) {
      M.drlGlow.color.setRGB(2.4, 2.8, 3.4);
      M.projectorGlow.color.setRGB(3.6, 4.1, 4.8);
    } else {
      M.drlGlow.color.setRGB(0.28, 0.34, 0.42);
      M.projectorGlow.color.setRGB(0.08, 0.1, 0.14);
    }
    if (braking) {
      M.tailGlow.color.setRGB(5.8, 0.14, 0.18);
      M.rainLightGlow.color.setRGB(6.2, 0.12, 0.14);
    } else if (reversing) {
      M.tailGlow.color.setRGB(3.4, 0.25, 0.25);
      M.rainLightGlow.color.setRGB(4.6, 4.6, 5.0);
    } else {
      M.tailGlow.color.setRGB(2.4, 0.08, 0.12);
      M.rainLightGlow.color.setRGB(2.6, 0.06, 0.09);
    }
  };
  setLights(true, false, false);

  const dispose = () => {
    bodyBatch.dispose();
    for (const wb of [...wFR.batch, ...wFL.batch, ...wRR.batch, ...wRL.batch]) wb.dispose();
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry?.dispose();
      }
    });
    for (const mat of Object.values(M)) {
      mat.dispose();
    }
    for (const tex of Object.values(textures)) {
      tex.dispose();
    }
  };

  return {
    root,
    bodyTilt,
    frontWheelL: wFL.steerPivot,
    frontWheelR: wFR.steerPivot,
    wheelSpins: [wFR.spinPivot, wFL.spinPivot, wRR.spinPivot, wRL.spinPivot],
    setLights,
    dispose,
  };
}
