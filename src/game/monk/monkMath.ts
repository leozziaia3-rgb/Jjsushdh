import * as THREE from 'three';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface GridPt extends Vec3Like {
  u: number;
  v: number;
  r: number;
  g: number;
  b: number;
}

export interface VerletNode {
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  r: number;
  nx: number;
  ny: number;
  nz: number;
  tx: number;
  ty: number;
  tz: number;
  bx: number;
  by: number;
  bz: number;
}

export interface VerletChain {
  nodes: VerletNode[];
  segLens: number[];
}

export interface ChainFrame {
  nx: number;
  ny: number;
  nz: number;
  tx: number;
  ty: number;
  tz: number;
  bx: number;
  by: number;
  bz: number;
}

export interface Spring1D {
  x: number;
  v: number;
}

export interface LegGaitSample {
  z: number;
  y: number;
  pitch: number;
  plantContact: number;
}

export interface BuildGridOptions {
  uScale?: number;
  vScale?: number;
  autoRadial?: boolean;
  cx?: number;
  cz?: number;
  weldSeam?: boolean;
}

/* ============================================================
   1. UTILIDADES MATEMÁTICAS, RUIDO SEEDED Y GEOMETRÍA SEGURA
   ============================================================ */
export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function safePow(x: number, e: number): number {
  return Math.pow(Math.max(0.0, x), e);
}

export function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0.0 : 1.0;
  if (e0 < e1) {
    const t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }
  const tr = clamp((x - e1) / (e0 - e1), 0.0, 1.0);
  return 1.0 - tr * tr * (3.0 - 2.0 * tr);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2i(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed | 0, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function valueNoiseTile(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3.0 - 2.0 * fx);
  const sy = fy * fy * (3.0 - 2.0 * fy);
  const x0 = ((ix % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2i(x0, y0, seed);
  const b = hash2i(x1, y0, seed);
  const c = hash2i(x0, y1, seed);
  const d = hash2i(x1, y1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

export function fbmTile(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0.0;
  let amp = 0.5;
  let norm = 0.0;
  let per = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoiseTile(u, v, per, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    per *= 2;
  }
  return sum / (norm || 1.0);
}

/**
 * Preserves the exact linear RGB values that Three.js r128 produced from a hex color
 * when ColorManagement was disabled, so dark wool tones do not crush to pitch black
 * under Three.js r187's active ColorManagement.
 */
export function r128Color(hex: number): THREE.Color {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  return new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
}

export function heightToNormalCanvas(
  heights: Float32Array,
  w: number,
  h: number,
  strength: number,
  tileable: boolean
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const ym = tileable ? (y - 1 + h) % h : Math.max(0, y - 1);
    const yp = tileable ? (y + 1) % h : Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm = tileable ? (x - 1 + w) % w : Math.max(0, x - 1);
      const xp = tileable ? (x + 1) % w : Math.min(w - 1, x + 1);
      const tl = heights[ym * w + xm];
      const t = heights[ym * w + x];
      const tr = heights[ym * w + xp];
      const l = heights[y * w + xm];
      const r = heights[y * w + xp];
      const bl = heights[yp * w + xm];
      const b = heights[yp * w + x];
      const br = heights[yp * w + xp];
      const dx = tr + 2.0 * r + br - (tl + 2.0 * l + bl);
      const dy = bl + 2.0 * b + br - (tl + 2.0 * t + tr);
      const nx = -dx * strength;
      const ny = dy * strength;
      const nz = 1.0;
      const inv = 1.0 / (Math.hypot(nx, ny, nz) || 1.0);
      const idx = (y * w + x) * 4;
      d[idx] = clamp((nx * inv * 0.5 + 0.5) * 255, 0, 255) | 0;
      d[idx + 1] = clamp((ny * inv * 0.5 + 0.5) * 255, 0, 255) | 0;
      d[idx + 2] = clamp((nz * inv * 0.5 + 0.5) * 255, 0, 255) | 0;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function makeTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
  clampEdge = false
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (clampEdge) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  } else {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.repeat.set(repeatX || 1, repeatY || 1);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function weldSeamNormals(geo: THREE.BufferGeometry, uSegs: number, vSegs: number): void {
  const nAttr = geo.attributes.normal as THREE.BufferAttribute;
  const arr = nAttr.array as Float32Array;
  const stride = uSegs + 1;
  for (let v = 0; v <= vSegs; v++) {
    const i0 = v * stride * 3;
    const i1 = (v * stride + uSegs) * 3;
    let nx = arr[i0] + arr[i1];
    let ny = arr[i0 + 1] + arr[i1 + 1];
    let nz = arr[i0 + 2] + arr[i1 + 2];
    const inv = 1.0 / (Math.hypot(nx, ny, nz) || 1.0);
    nx *= inv;
    ny *= inv;
    nz *= inv;
    arr[i0] = nx;
    arr[i0 + 1] = ny;
    arr[i0 + 2] = nz;
    arr[i1] = nx;
    arr[i1 + 1] = ny;
    arr[i1 + 2] = nz;
  }
  nAttr.needsUpdate = true;
}

export function flipGeoIndices(geo: THREE.BufferGeometry): void {
  const index = geo.index;
  if (!index) return;
  const idx = index.array as Uint16Array | Uint32Array;
  for (let i = 0; i < idx.length; i += 3) {
    const tmp = idx[i + 1];
    idx[i + 1] = idx[i + 2];
    idx[i + 2] = tmp;
  }
  index.needsUpdate = true;
}

export function ensureOutwardRadial(
  geo: THREE.BufferGeometry,
  wantOutward: boolean,
  cx = 0,
  cz = 0
): void {
  geo.computeVertexNormals();
  const pos = geo.attributes.position.array as Float32Array;
  const norm = geo.attributes.normal.array as Float32Array;
  let sum = 0.0;
  const count = geo.attributes.position.count;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const rx = pos[i3] - cx;
    const rz = pos[i3 + 2] - cz;
    sum += norm[i3] * rx + norm[i3 + 2] * rz;
  }
  const isOutward = sum >= 0.0;
  if (isOutward !== wantOutward) {
    flipGeoIndices(geo);
    geo.computeVertexNormals();
  }
}

export function fillVertexColor(
  geo: THREE.BufferGeometry,
  r: number,
  g: number,
  b: number
): THREE.BufferGeometry {
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = g;
    arr[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

export function mergeIndexedGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  let hasColors = true;
  let hasUV = true;
  for (let i = 0; i < list.length; i++) {
    const g = list[i];
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
    if (!g.attributes.color) hasColors = false;
    if (!g.attributes.uv) hasUV = false;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = hasColors ? new Float32Array(totalVerts * 3) : null;
  const uv = hasUV ? new Float32Array(totalVerts * 2) : null;
  const idx = new Uint32Array(totalIdx);
  let vOff = 0;
  let iOff = 0;
  for (let j = 0; j < list.length; j++) {
    const gg = list[j];
    if (!gg.attributes.normal) gg.computeVertexNormals();
    const vc = gg.attributes.position.count;
    pos.set(gg.attributes.position.array as Float32Array, vOff * 3);
    norm.set(gg.attributes.normal.array as Float32Array, vOff * 3);
    if (col) col.set(gg.attributes.color.array as Float32Array, vOff * 3);
    if (uv) uv.set(gg.attributes.uv.array as Float32Array, vOff * 2);
    if (gg.index) {
      const srcIdx = gg.index.array;
      for (let k = 0; k < srcIdx.length; k++) {
        idx[iOff + k] = srcIdx[k] + vOff;
      }
      iOff += srcIdx.length;
    } else {
      for (let m = 0; m < vc; m++) {
        idx[iOff + m] = vOff + m;
      }
      iOff += vc;
    }
    vOff += vc;
    gg.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export function buildGridGeo(
  uSegs: number,
  vSegs: number,
  evalFn: (u: number, v: number, out: GridPt) => void,
  options?: BuildGridOptions
): THREE.BufferGeometry {
  const opts = options || {};
  const count = (uSegs + 1) * (vSegs + 1);
  const pos = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);
  const outPt: GridPt = { x: 0, y: 0, z: 0, u: 0, v: 0, r: 1, g: 1, b: 1 };
  let k = 0;
  for (let vi = 0; vi <= vSegs; vi++) {
    const v = vi / vSegs;
    for (let ui = 0; ui <= uSegs; ui++) {
      const u = ui / uSegs;
      outPt.u = u * (opts.uScale || 1.0);
      outPt.v = v * (opts.vScale || 1.0);
      outPt.r = 1;
      outPt.g = 1;
      outPt.b = 1;
      evalFn(u, v, outPt);
      pos[k * 3] = outPt.x;
      pos[k * 3 + 1] = outPt.y;
      pos[k * 3 + 2] = outPt.z;
      uvs[k * 2] = outPt.u;
      uvs[k * 2 + 1] = outPt.v;
      col[k * 3] = outPt.r;
      col[k * 3 + 1] = outPt.g;
      col[k * 3 + 2] = outPt.b;
      k++;
    }
  }
  const indices: number[] = [];
  const stride = uSegs + 1;
  for (let vj = 0; vj < vSegs; vj++) {
    for (let uj = 0; uj < uSegs; uj++) {
      const a = vj * stride + uj;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      indices.push(a, b, c, a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  if (opts.autoRadial !== undefined) {
    ensureOutwardRadial(geo, opts.autoRadial, opts.cx || 0, opts.cz || 0);
  }
  if (opts.weldSeam) {
    weldSeamNormals(geo, uSegs, vSegs);
  }
  return geo;
}

/* ============================================================
   4. GEOMETRÍA PARAMÉTRICA COMPARTIDA DEL HÁBITO Y ACCESORIOS
   ============================================================ */
export const BELT_Y = 1.032;

export function evalRobePoint(theta: number, y: number, out: Vec3Like): Vec3Like {
  let rBaseX: number;
  let rBaseZ: number;
  if (y >= 1.36) {
    const tN = smoothstep(1.36, 1.44, y);
    rBaseX = lerp(0.168, 0.092, tN);
    rBaseZ = lerp(0.118, 0.088, tN);
  } else if (y >= 1.03) {
    const tT = smoothstep(1.03, 1.36, y);
    rBaseX = lerp(0.14, 0.198, safePow(tT, 0.72));
    rBaseZ = lerp(0.112, 0.128, safePow(tT, 0.78));
    if (y > 1.3) {
      const shT = smoothstep(1.3, 1.36, y);
      rBaseX = lerp(rBaseX, 0.168, shT);
      rBaseZ = lerp(rBaseZ, 0.118, shT);
    }
  } else {
    const tS = smoothstep(1.03, 0.04, y);
    rBaseX = lerp(0.14, 0.352, safePow(tS, 0.82));
    rBaseZ = lerp(0.112, 0.315, safePow(tS, 0.86));
  }

  const beltEnv = Math.exp(-Math.pow((y - BELT_Y) / 0.04, 2.0));
  const pinch = 1.0 - 0.085 * beltEnv;
  const chestEnv = Math.exp(-Math.pow((y - 1.25) / 0.12, 2.0));
  rBaseZ += chestEnv * Math.max(0.0, Math.cos(theta)) * 0.014;

  const hemAmp = safePow(smoothstep(1.02, 0.04, y), 0.78);
  const waistGather = Math.exp(-Math.pow((y - BELT_Y) / 0.14, 2.0)) * 0.008;
  const folds =
    (Math.sin(theta * 6.0 + 0.35) * 0.016 +
      Math.sin(theta * 11.0 - 0.8 + y * 2.2) * 0.01 +
      Math.cos(theta * 4.0 + 0.9) * 0.012 +
      Math.sin(theta * 17.0 + y * 4.0) * 0.004) *
      hemAmp +
    Math.sin(theta * 14.0) * waistGather;

  let hemJagged = 0.0;
  if (y < 0.09) {
    hemJagged =
      (Math.sin(theta * 9.0) * 0.009 + Math.cos(theta * 5.0 + 1.2) * 0.008) *
      smoothstep(0.09, 0.04, y);
  }

  const sx = Math.sin(theta);
  const cz = Math.cos(theta);
  const sqPow = y > 1.05 ? 0.9 : 0.98;
  const xDir = Math.sign(sx) * safePow(Math.abs(sx), sqPow);
  const zDir = Math.sign(cz) * safePow(Math.abs(cz), sqPow);

  out.x = xDir * (rBaseX * pinch + folds);
  out.y = y + hemJagged;
  out.z = zDir * (rBaseZ * pinch + folds) + 0.005;
  return out;
}

export function evalBeltSurfacePoint(theta: number, y: number, out: Vec3Like): Vec3Like {
  evalRobePoint(theta, y, out);
  const aF = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
  const aB = Math.abs(Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI)));
  const scapW = 0.42;
  const maskF = y < 1.38 && y > 0.1 ? smoothstep(scapW + 0.06, scapW - 0.04, aF) : 0.0;
  const maskB = y < 1.38 && y > 0.1 ? smoothstep(scapW + 0.06, scapW - 0.04, aB) : 0.0;
  const off = Math.max(maskF, maskB) * 0.0085;
  if (off > 0.0) {
    const rad = Math.hypot(out.x, out.z) || 1.0;
    out.x += (out.x / rad) * off;
    out.z += (out.z / rad) * off;
  }
  return out;
}

export function evalShoulderCapeSurface(theta: number, v: number, out: Vec3Like): Vec3Like {
  const rimWave =
    (Math.sin(theta * 7.0 + 0.5) * 0.0075 + Math.cos(theta * 4.0 - 0.3) * 0.0058) *
    smoothstep(0.36, 0.0, v);
  const sideMask = Math.pow(Math.abs(Math.sin(theta)), 2.2);
  const sideLift = sideMask * 0.036 * smoothstep(0.55, 0.0, v);
  const y = lerp(1.15, 1.448, v) + rimWave + sideLift;

  const invV = 1.0 - v;
  const shoulderSlope = safePow(invV, 0.58);
  const collarX = 0.114;
  const collarZ = 0.11;
  const acromionX =
    Math.exp(-Math.pow((v - 0.58) / 0.24, 2.0)) *
    0.025 *
    Math.pow(Math.abs(Math.sin(theta)), 1.45);
  const scapulaZ =
    Math.exp(-Math.pow((v - 0.55) / 0.26, 2.0)) * 0.017 * Math.max(0.0, -Math.cos(theta));
  const chestZ =
    Math.exp(-Math.pow((v - 0.52) / 0.28, 2.0)) * 0.013 * Math.max(0.0, Math.cos(theta));
  const clavicleDip =
    Math.exp(-Math.pow((v - 0.8) / 0.12, 2.0)) *
    0.006 *
    Math.max(0.0, Math.cos(theta)) *
    Math.sin(Math.abs(theta) * 2.0);
  const rX = lerp(collarX, 0.286, shoulderSlope) + acromionX;
  const rZ = lerp(collarZ, 0.208, safePow(invV, 0.64)) + scapulaZ + chestZ - clavicleDip;

  const backCenterMask = smoothstep(
    0.0,
    0.55,
    Math.abs(Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI)))
  );
  const drapeAmp = safePow(invV, 0.82) * lerp(0.28, 1.0, backCenterMask);
  const fold =
    (Math.sin(theta * 8.0 + 0.4) * 0.0072 +
      Math.cos(theta * 5.0 - 0.7) * 0.0058 +
      Math.sin(theta * 14.0 + 1.1) * 0.0022) *
    drapeAmp;

  const sx = Math.sin(theta);
  const cz = Math.cos(theta);
  const xDir = Math.sign(sx) * safePow(Math.abs(sx), 0.86);
  const zDir = Math.sign(cz) * safePow(Math.abs(cz), 0.86);

  out.x = xDir * (rX + fold);
  out.y = y;
  out.z = zDir * (rZ + fold) + 0.006;
  return out;
}

/* ============================================================
   FÍSICA PURA: RESORTES, MARCHA, IK Y VERLET
   ============================================================ */
export function stepSpring1D(
  s: Spring1D,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): number {
  const acc = (target - s.x) * stiffness - s.v * damping;
  s.v += acc * dt;
  s.x += s.v * dt;
  return s.x;
}

export function evalLegGait(phase: number, stride: number): LegGaitSample {
  const twoPi = Math.PI * 2.0;
  const u = (((phase % twoPi) + twoPi) % twoPi) / twoPi;
  if (u < 0.6) {
    const s = u / 0.6;
    const z = lerp(stride, -stride, s);
    const pitch =
      s < 0.16 ? lerp(-0.18, 0.0, s / 0.16) : s > 0.78 ? lerp(0.0, 0.24, (s - 0.78) / 0.22) : 0.0;
    const lift = s > 0.82 ? Math.sin(((s - 0.82) / 0.18) * Math.PI * 0.5) * 0.016 : 0.0;
    return { z, y: lift, pitch, plantContact: s < 0.08 ? 1.0 - s / 0.08 : 0.0 };
  }
  const sw = (u - 0.6) / 0.4;
  const se = sw * sw * (3.0 - 2.0 * sw);
  const zSw = lerp(-stride, stride, se);
  const liftSw = Math.sin(sw * Math.PI) * 0.072;
  const pitchSw =
    sw < 0.35 ? lerp(0.24, 0.12, sw / 0.35) : lerp(0.12, -0.18, (sw - 0.35) / 0.65);
  return { z: zSw, y: liftSw, pitch: pitchSw, plantContact: 0.0 };
}

export function solveKneeIK(
  hipX: number,
  hipY: number,
  hipZ: number,
  footX: number,
  footY: number,
  footZ: number,
  lThigh: number,
  lShin: number,
  out: Vec3Like
): Vec3Like {
  const dx = footX - hipX;
  const dy = footY - hipY;
  const dz = footZ - hipZ;
  let d = Math.hypot(dx, dy, dz) || 1e-4;
  const maxD = (lThigh + lShin) * 0.996;
  if (d > maxD) d = maxD;
  const cosA = clamp((lThigh * lThigh + d * d - lShin * lShin) / (2.0 * lThigh * d), -1.0, 1.0);
  const sinA = Math.sqrt(Math.max(0.0, 1.0 - cosA * cosA));
  const ux = dx / d;
  const uy = dy / d;
  const uz = dz / d;
  let fx = 0.0 - uz * uz;
  let fy = 0.0 - uy * uz;
  let fz = 1.0 - uz * uz;
  const fl = Math.hypot(fx, fy, fz) || 1.0;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  out.x = hipX + (ux * cosA + fx * sinA) * lThigh;
  out.y = hipY + (uy * cosA + fy * sinA) * lThigh;
  out.z = hipZ + (uz * cosA + fz * sinA) * lThigh;
  return out;
}

export function createVerletChain(
  nodeCount: number,
  segLens: number[],
  radii: number[]
): VerletChain {
  const nodes: VerletNode[] = [];
  for (let i = 0; i < nodeCount; i++) {
    nodes.push({
      x: 0,
      y: 0,
      z: 0,
      px: 0,
      py: 0,
      pz: 0,
      r: radii[i] !== undefined ? radii[i] : radii[radii.length - 1],
      nx: 0,
      ny: 0,
      nz: 1,
      tx: 0,
      ty: -1,
      tz: 0,
      bx: 1,
      by: 0,
      bz: 0,
    });
  }
  return { nodes, segLens: segLens.slice() };
}

export function computeChainFrames(
  chain: VerletChain,
  refFwdX: number,
  refFwdZ: number
): void {
  const nodes = chain.nodes;
  const m = nodes.length;
  for (let i = 0; i < m; i++) {
    const p0 = nodes[Math.max(0, i - 1)];
    const p1 = nodes[Math.min(m - 1, i + 1)];
    let tx = p1.x - p0.x;
    let ty = p1.y - p0.y;
    let tz = p1.z - p0.z;
    const tLen = Math.hypot(tx, ty, tz) || 1.0;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
    const nd = nodes[i];
    nd.tx = tx;
    nd.ty = ty;
    nd.tz = tz;
    let nx: number;
    let ny: number;
    let nz: number;
    if (i === 0) {
      const dot0 = refFwdX * tx + refFwdZ * tz;
      nx = refFwdX - tx * dot0;
      ny = -ty * dot0;
      nz = refFwdZ - tz * dot0;
      const nL0 = Math.hypot(nx, ny, nz);
      if (nL0 < 1e-4) {
        nx = 1;
        ny = 0;
        nz = 0;
      } else {
        nx /= nL0;
        ny /= nL0;
        nz /= nL0;
      }
    } else {
      const prev = nodes[i - 1];
      const dotp = prev.nx * tx + prev.ny * ty + prev.nz * tz;
      nx = prev.nx - tx * dotp;
      ny = prev.ny - ty * dotp;
      nz = prev.nz - tz * dotp;
      const nLp = Math.hypot(nx, ny, nz) || 1.0;
      nx /= nLp;
      ny /= nLp;
      nz /= nLp;
    }
    const utx = -tx;
    const uty = -ty;
    const utz = -tz;
    nd.nx = nx;
    nd.ny = ny;
    nd.nz = nz;
    nd.bx = ny * utz - nz * uty;
    nd.by = nz * utx - nx * utz;
    nd.bz = nx * uty - ny * utx;
  }
}

export function sampleVerletChain(
  chain: VerletChain,
  t: number,
  maxNodeIdx: number | undefined,
  outP: Vec3Like,
  outF?: ChainFrame
): void {
  const nodes = chain.nodes;
  const maxIdx = maxNodeIdx !== undefined ? maxNodeIdx : nodes.length - 1;
  const f = clamp(t, 0.0, 1.0) * maxIdx;
  const i0 = Math.min(maxIdx - 1, Math.floor(f));
  const a = f - i0;
  const n0 = nodes[i0];
  const n1 = nodes[i0 + 1];
  outP.x = lerp(n0.x, n1.x, a);
  outP.y = lerp(n0.y, n1.y, a);
  outP.z = lerp(n0.z, n1.z, a);
  if (outF) {
    let nx = lerp(n0.nx, n1.nx, a);
    let ny = lerp(n0.ny, n1.ny, a);
    let nz = lerp(n0.nz, n1.nz, a);
    const nL = Math.hypot(nx, ny, nz) || 1.0;
    nx /= nL;
    ny /= nL;
    nz /= nL;
    let tx = lerp(n0.tx, n1.tx, a);
    let ty = lerp(n0.ty, n1.ty, a);
    let tz = lerp(n0.tz, n1.tz, a);
    const tL = Math.hypot(tx, ty, tz) || 1.0;
    tx /= tL;
    ty /= tL;
    tz /= tL;
    let bx = ny * -tz - nz * -ty;
    let by = nz * -tx - nx * -tz;
    let bz = nx * -ty - ny * -tx;
    const bL = Math.hypot(bx, by, bz) || 1.0;
    bx /= bL;
    by /= bL;
    bz /= bL;
    outF.nx = nx;
    outF.ny = ny;
    outF.nz = nz;
    outF.tx = tx;
    outF.ty = ty;
    outF.tz = tz;
    outF.bx = bx;
    outF.by = by;
    outF.bz = bz;
  }
}
