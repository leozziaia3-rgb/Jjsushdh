/**
 * Hyperrealistic procedural botanical vegetation & ecological scatter system.
 * Zero simple cones or spheres!
 * - 4 botanical archetypes (tall boreal pine/spruce, gnarled dead swamp tree, twisted oak/birch, saplings/stumps)
 * - Root flares buried -0.6 m below terrain so trunks never float on slopes
 * - Alpha-tested frond textures with edge bleeding/dilation (zero white mipmap halos!)
 * - Interior crown AO & backlit subsurface scattering
 * - Hierarchical vertex-shader wind sway coupled to SkyWeatherSystem windVector & gustTurbulence
 * - 3-level LOD (high / mid / cross-plane impostor) with IGN dithered cross-fade
 * - Bridson Poisson-Disc scatter per chunk with strict SDF exclusion (trails, water, POIs)
 */

import * as THREE from 'three';
import type { CircleCollider } from '../types';
import type { WeatherSurfaceUniforms } from '../atmosphere/surfaceWetness';
import { applyCameraFadeDither, applyWeatherSurfaceUniforms } from '../atmosphere/surfaceWetness';
import { chunkSeed, clamp, createMulberry32, hash2D } from './seed';
import { getGroundHeight, sampleTerrain, isInsidePoiClearance } from './terrainField';
import { queryRiver, querySwampAndLake, queryTrail } from './splinesAndWater';

export interface ExclusionZone {
  x: number;
  z: number;
  r: number;
}

export interface DestructibleTreeRecord {
  kind: 'pine' | 'oak' | 'dead';
  index: number;
  x: number;
  y: number;
  z: number;
  sc: number;
  rot: number;
  collider: CircleCollider;
  destroyed: boolean;
}

export interface TreeInstanceRefs {
  pineTrunk?: THREE.InstancedMesh;
  pineFol?: THREE.InstancedMesh;
  pineImp?: THREE.InstancedMesh;
  oakTrunk?: THREE.InstancedMesh;
  oakFol?: THREE.InstancedMesh;
  oakImp?: THREE.InstancedMesh;
  dead?: THREE.InstancedMesh;
}

export interface ChunkVegetationResult {
  group: THREE.Group;
  colliders: CircleCollider[];
  treeCount: number;
  understoryCount: number;
  destructibleTrees: DestructibleTreeRecord[];
  treeMeshes: TreeInstanceRefs;
  dispose: () => void;
}

/** Manual zero-dependency BufferGeometry merger (attributes: position, normal, uv, color). */
function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  const idx = new Uint32Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    const c = g.attributes.color;
    const count = p.count;
    for (let i = 0; i < count; i++) {
      const o3 = (vOff + i) * 3;
      const o2 = (vOff + i) * 2;
      pos[o3] = p.getX(i);
      pos[o3 + 1] = p.getY(i);
      pos[o3 + 2] = p.getZ(i);
      if (n) {
        norm[o3] = n.getX(i);
        norm[o3 + 1] = n.getY(i);
        norm[o3 + 2] = n.getZ(i);
      } else {
        norm[o3 + 1] = 1;
      }
      if (u) {
        uv[o2] = u.getX(i);
        uv[o2 + 1] = u.getY(i);
      }
      if (c) {
        col[o3] = c.getX(i);
        col[o3 + 1] = c.getY(i);
        col[o3 + 2] = c.getZ(i);
      } else {
        col[o3] = 1;
        col[o3 + 1] = 1;
        col[o3 + 2] = 1;
      }
    }
    if (g.index) {
      const gIdx = g.index;
      for (let i = 0; i < gIdx.count; i++) idx[iOff + i] = gIdx.getX(i) + vOff;
      iOff += gIdx.count;
    } else {
      for (let i = 0; i < count; i++) idx[iOff + i] = vOff + i;
      iOff += count;
    }
    vOff += count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** Paints vertex color AO/tint onto a BufferGeometry. */
function tintGeo(g: THREE.BufferGeometry, r: number, gCol: number, b: number, aoTopBoost = 0): void {
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const boost = 1 + clamp(y * aoTopBoost, -0.25, 0.25);
    col[i * 3] = clamp(r * boost, 0, 1);
    col[i * 3 + 1] = clamp(gCol * boost, 0, 1);
    col[i * 3 + 2] = clamp(b * boost, 0, 1);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Builds tapered flared trunk or curved branch tube with root flare at base. */
function buildTaperedLimb(
  pts: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegs: number,
  tubularSegs: number,
  flareFactor = 1.0,
  aoBase = 0.55
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const flare = t < 0.14 ? 1 + Math.pow(1 - t / 0.14, 2) * (flareFactor - 1) : 1;
    const r = (rStart + (rEnd - rStart) * Math.pow(t, 0.85)) * flare;
    const ao = aoBase + (1 - aoBase) * Math.min(1, t * 2.2);

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const rootFlute = t < 0.12 && flareFactor > 1.2 ? 1 + Math.sin(a * 5) * 0.14 * (1 - t / 0.12) : 1;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;
      pos.push(p.x + nx * r * rootFlute, p.y + ny * r * rootFlute, p.z + nz * r * rootFlute);
      norm.push(nx, ny, nz);
      uv.push(j / radialSegs, t * 4.0);
      // Slight mossy green darkening right near ground base
      const mossMix = flareFactor > 1.2 ? Math.max(0, 1 - t * 4.5) * 0.38 : 0;
      col.push(ao * (1 - mossMix * 0.35), ao * (1 + mossMix * 0.12), ao * (1 - mossMix * 0.42));
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + j + 1;
      const d = i * stride + j + 1;
      idx.push(a, b, d, b, c, d);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Edge-bleeding dilation + global fallback RGB fill on transparent texels so mipmaps never bleed black halos. */
function dilateAlphaEdges(img: ImageData, passes = 4): void {
  const { width: w, height: h, data } = img;
  const copy = new Uint8ClampedArray(data);
  let sumR = 0, sumG = 0, sumB = 0, solidCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 64) {
      sumR += data[i];
      sumG += data[i + 1];
      sumB += data[i + 2];
      solidCount++;
    }
  }
  const avgR = solidCount > 0 ? Math.round(sumR / solidCount) : 48;
  const avgG = solidCount > 0 ? Math.round(sumG / solidCount) : 68;
  const avgB = solidCount > 0 ? Math.round(sumB / solidCount) : 46;

  for (let p = 0; p < passes; p++) {
    copy.set(data);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4;
        if (copy[i + 3] > 20) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const j = ((y + dy) * w + (x + dx)) * 4;
            if (copy[j + 3] > 40) {
              r += copy[j];
              g += copy[j + 1];
              b += copy[j + 2];
              n++;
            }
          }
        }
        if (n > 0) {
          data[i] = Math.round(r / n);
          data[i + 1] = Math.round(g / n);
          data[i + 2] = Math.round(b / n);
        }
      }
    }
  }
  // Flood any remaining fully transparent pixels with average foliage RGB (alpha stays 0)
  // so distant trilinear mipmaps never mix pine edges with pure black (0,0,0).
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] <= 20 && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0) {
      data[i] = avgR;
      data[i + 1] = avgG;
      data[i + 2] = avgB;
    }
  }
}

/** Generates dense boreal spruce/pine needle frond spray texture (512px) with anti-black mip dilation. */
function createPineFrondTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, size, size);
  const rng = createMulberry32(41029);

  // Woody central twig
  ctx.strokeStyle = '#4c3a2b';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.96);
  ctx.lineTo(size * 0.5, size * 0.06);
  ctx.stroke();

  // Layered side branchlets with lush overlapping needle fans so mipmaps retain continuous silhouettes
  for (let b = 0; b < 14; b++) {
    const t = b / 13;
    const by = size * (0.91 - t * 0.8);
    const span = size * (0.44 * (1 - t * 0.62) + 0.09);
    for (const dir of [-1, 1]) {
      const tipX = size * 0.5 + dir * span * (0.86 + rng() * 0.18);
      const tipY = by - span * (0.34 + rng() * 0.22);
      ctx.strokeStyle = '#4d3c2c';
      ctx.lineWidth = 4.5 * (1 - t * 0.35);
      ctx.beginPath();
      ctx.moveTo(size * 0.5, by);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Rich layered conifer needles sprouting dense along each branchlet
      const bAng = Math.atan2(tipY - by, tipX - size * 0.5);
      for (let n = 0; n < 30; n++) {
        const nt = n / 29;
        const nx = size * 0.5 + (tipX - size * 0.5) * nt;
        const ny = by + (tipY - by) * nt;
        const rCol = Math.floor(46 + rng() * 34 + nt * 22 + t * 8);
        const gCol = Math.floor(72 + rng() * 42 + nt * 28 + t * 12);
        const bCol = Math.floor(44 + rng() * 22 + t * 8);
        ctx.strokeStyle = `rgb(${rCol},${gCol},${bCol})`;
        ctx.lineWidth = 5.4 + rng() * 3.8;
        for (const ns of [-1, 1]) {
          const ang = bAng + ns * (0.48 + rng() * 0.52);
          const nLen = 28 + rng() * 28 * (1 - t * 0.38);
          ctx.beginPath();
          ctx.moveTo(nx, ny);
          ctx.lineTo(nx + Math.cos(ang) * nLen, ny + Math.sin(ang) * nLen);
          ctx.stroke();
        }
      }
    }
  }

  // Dense axial needle tuft along center spine to prevent transparent splits down the middle
  for (let n = 0; n < 44; n++) {
    const t = n / 43;
    const ny = size * (0.90 - t * 0.84);
    const rCol = Math.floor(42 + rng() * 30 + t * 14);
    const gCol = Math.floor(66 + rng() * 36 + t * 20);
    const bCol = Math.floor(40 + rng() * 20 + t * 8);
    ctx.strokeStyle = `rgb(${rCol},${gCol},${bCol})`;
    ctx.lineWidth = 5.5 + rng() * 3.5;
    for (const ns of [-1, 1]) {
      const ang = -Math.PI * 0.5 + ns * (0.45 + rng() * 0.55);
      const nLen = 24 + rng() * 22 * (1 - t * 0.42);
      ctx.beginPath();
      ctx.moveTo(size * 0.5, ny);
      ctx.lineTo(size * 0.5 + Math.cos(ang) * nLen, ny + Math.sin(ang) * nLen);
      ctx.stroke();
    }
  }

  const img = ctx.getImageData(0, 0, size, size);
  dilateAlphaEdges(img, 4);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Generates twisted oak/birch leaf cluster alpha card with edge bleeding. */
function createLeafClusterTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, size, size);
  const rng = createMulberry32(72819);

  // Forked dark twig skeleton
  ctx.strokeStyle = '#3b3026';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(128, 240);
  ctx.lineTo(128, 92);
  ctx.moveTo(128, 175);
  ctx.lineTo(68, 118);
  ctx.moveTo(128, 165);
  ctx.lineTo(188, 110);
  ctx.stroke();

  // Overlapping olive/bronze/boreal leaf blades
  for (let i = 0; i < 68; i++) {
    const a = rng() * Math.PI * 2;
    const rad = Math.pow(rng(), 0.65) * 92;
    const lx = 128 + Math.cos(a) * rad;
    const ly = 126 + Math.sin(a) * rad * 0.88;
    const rot = rng() * Math.PI * 2;
    const rx = 12 + rng() * 14;
    const ry = 7 + rng() * 8;
    const warm = rng();
    const r = Math.floor(48 + warm * 46);
    const g = Math.floor(66 + warm * 38);
    const b = Math.floor(34 + rng() * 20);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const img = ctx.getImageData(0, 0, size, size);
  dilateAlphaEdges(img, 4);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Generates arched fern frond texture. */
function createFernTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = '#334d28';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(64, 124);
  ctx.lineTo(64, 8);
  ctx.stroke();
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    const y = 114 - t * 98;
    const len = 44 * Math.sin(Math.pow(1 - t, 0.7) * Math.PI * 0.55) + 6;
    ctx.fillStyle = `rgb(${44 + Math.floor(t * 22)},${78 + Math.floor(t * 32)},${36 + Math.floor(t * 14)})`;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(64 + s * len * 0.55, y - 4, len * 0.55, 3.8, s * -0.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const img = ctx.getImageData(0, 0, size, size);
  dilateAlphaEdges(img, 3);
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Generates feathered conical silhouette impostor texture (512px) for distant LOD2 trees. */
function createImpostorTexture(kind: 'pine' | 'oak'): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, size, size);
  const rng = createMulberry32(kind === 'pine' ? 1133 : 5577);

  ctx.fillStyle = '#3b2e23';
  ctx.fillRect(size * 0.478, size * 0.14, size * 0.044, size * 0.86);

  if (kind === 'pine') {
    ctx.lineCap = 'round';
    // Natural conical drooping spruce whorls with radiating feathery needle tufts (no flat ovals!)
    const layers = 26;
    for (let i = 0; i < layers; i++) {
      const t = i / (layers - 1);
      const y = size * (0.85 - t * 0.75);
      const halfSpan = size * (0.43 * Math.pow(1 - t, 0.82) + 0.025);
      const branchCount = Math.max(3, Math.round(7 - t * 4));

      // Shaded interior bough volume
      const coreR = Math.floor(32 + t * 14);
      const coreG = Math.floor(50 + t * 22);
      const coreB = Math.floor(34 + t * 12);
      ctx.fillStyle = `rgb(${coreR},${coreG},${coreB})`;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, y - 22 * (1 - t * 0.45));
      ctx.quadraticCurveTo(size * 0.5 - halfSpan * 0.55, y + 6, size * 0.5 - halfSpan * 0.78, y + 26 * (1 - t * 0.5));
      ctx.quadraticCurveTo(size * 0.5, y + 12, size * 0.5 + halfSpan * 0.78, y + 26 * (1 - t * 0.5));
      ctx.quadraticCurveTo(size * 0.5 + halfSpan * 0.55, y + 6, size * 0.5, y - 22 * (1 - t * 0.45));
      ctx.fill();

      // Radiating drooping feathery needle boughs
      for (let k = 0; k < branchCount; k++) {
        const dir = k % 2 === 0 ? -1 : 1;
        const reach = halfSpan * (0.62 + rng() * 0.46);
        const startX = size * 0.5 + (rng() - 0.5) * halfSpan * 0.25;
        const endX = size * 0.5 + dir * reach;
        const endY = y + (16 + rng() * 24) * (1 - t * 0.65) - t * 12;
        const steps = 10;
        for (let s = 0; s < steps; s++) {
          const st = s / (steps - 1);
          const bx = startX + (endX - startX) * st;
          const by = y + (endY - y) * st * st;
          const rCol = Math.floor(40 + rng() * 28 + st * 14 + t * 12);
          const gCol = Math.floor(64 + rng() * 34 + st * 18 + t * 16);
          const bCol = Math.floor(40 + rng() * 18 + t * 10);
          ctx.strokeStyle = `rgb(${rCol},${gCol},${bCol})`;
          ctx.lineWidth = 8 + rng() * 6 * (1 - t * 0.35);
          for (const ns of [-1, 1]) {
            const ang = (dir < 0 ? Math.PI : 0) + ns * (0.35 + rng() * 0.65) + dir * 0.25;
            const nLen = 14 + rng() * 18 * (1 - t * 0.35);
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(ang) * nLen, by + Math.sin(ang) * nLen);
            ctx.stroke();
          }
        }
      }
    }
    // Pointed spire peak leader tip
    for (let s = 0; s < 16; s++) {
      const st = s / 15;
      const py = size * (0.14 - st * 0.11);
      const spread = (1 - st) * 20;
      ctx.strokeStyle = `rgb(${50 + Math.floor(st * 18)},${78 + Math.floor(st * 22)},${48 + Math.floor(st * 12)})`;
      ctx.lineWidth = 7 * (1 - st * 0.45) + 2;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, py + 8);
      ctx.lineTo(size * 0.5 + (rng() - 0.5) * spread, py - 10);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 84; i++) {
      const a = rng() * Math.PI * 2;
      const rad = Math.pow(rng(), 0.6);
      const rx = rad * 176;
      const ry = rad * 136;
      const shade = 0.72 + rad * 0.42;
      ctx.fillStyle = `rgb(${Math.floor((48 + rng() * 34) * shade)},${Math.floor((68 + rng() * 34) * shade)},${Math.floor((38 + rng() * 18) * shade)})`;
      ctx.beginPath();
      ctx.ellipse(size * 0.5 + Math.cos(a) * rx, size * 0.38 + Math.sin(a) * ry, 44 + rng() * 32, 34 + rng() * 24, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const img = ctx.getImageData(0, 0, size, size);
  dilateAlphaEdges(img, 4);
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Creates an angled frond card quad anchored at stem origin. */
function makeFrondCard(w: number, h: number, bend: number): THREE.BufferGeometry {
  // 1x2 grid (4 tris) keeps the natural arched profile at 1/3 the vertex & alpha-test cost of 2x3 (12 tris)
  const g = new THREE.PlaneGeometry(w, h, 1, 2);
  g.translate(0, h * 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const py = p.getY(i);
    const t = py / h;
    p.setZ(i, Math.sin(t * Math.PI) * bend - t * t * bend * 0.45);
  }
  g.computeVertexNormals();
  return g;
}

/** Builds a detailed Boreal Pine/Spruce (LOD0 high, LOD1 simplified, LOD2 cross-impostor). */
function buildPineLODs(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry; midTrunk: THREE.BufferGeometry; midFoliage: THREE.BufferGeometry; impostor: THREE.BufferGeometry } {
  const rng = createMulberry32(9901);
  const tGeos: THREE.BufferGeometry[] = [];
  const fGeos: THREE.BufferGeometry[] = [];
  const height = 13.5;

  // Root-flared tapered slightly curved main trunk sunk -0.65 m into ground
  tGeos.push(
    buildTaperedLimb(
      [
        new THREE.Vector3(0, -0.65, 0),
        new THREE.Vector3(0.12, 3.8, -0.06),
        new THREE.Vector3(-0.08, 8.6, 0.1),
        new THREE.Vector3(0.04, height, -0.02),
      ],
      0.38,
      0.04,
      8,
      9,
      1.65,
      0.42
    )
  );

  // Curved primary branch whorls + dense overlapping drooping frond cards with interior AO darkening
  const whorls = 7;
  for (let w = 0; w < whorls; w++) {
    const wt = w / (whorls - 1);
    const wy = 2.4 + wt * (height - 3.0);
    const bLen = 3.95 * (1 - wt * 0.72) + 0.75;
    const branches = w < 4 ? 6 : 4;
    for (let b = 0; b < branches; b++) {
      const ang = (b / branches) * Math.PI * 2 + w * 0.96 + (rng() - 0.5) * 0.32;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const droop = -0.82 * (1 - wt * 0.55);
      tGeos.push(
        buildTaperedLimb(
          [
            new THREE.Vector3(0, wy, 0),
            new THREE.Vector3(dx * bLen * 0.55, wy + droop * 0.65, dz * bLen * 0.55),
            new THREE.Vector3(dx * bLen, wy + droop * 0.35 + 0.18, dz * bLen),
          ],
          0.088 * (1 - wt * 0.5),
          0.022,
          4,
          2,
          1.0,
          0.46
        )
      );

      // 2 wider overlapping alpha-tested bough frond sprays keep the exact lush silhouette at ~1/6 the tris
      for (let f = 0; f < 2; f++) {
        const fw = (3.45 - wt * 1.25) * (f === 0 ? 1.06 : 0.88);
        const fh = bLen * (f === 0 ? 1.12 : 0.92);
        const card = makeFrondCard(fw, fh, 0.34);
        card.rotateX(Math.PI * 0.48 + (f === 1 ? 0.22 : -0.06));
        card.rotateY(-ang + Math.PI * 0.5 + (rng() - 0.5) * 0.34);
        card.translate(dx * bLen * (0.14 + f * 0.12), wy + (f === 1 ? -0.18 : 0.12), dz * bLen * (0.14 + f * 0.12));
        // Darken inner/lower needles for natural crown AO
        const ao = 0.58 + wt * 0.34 + f * 0.1;
        tintGeo(card, ao * 0.86, ao * 1.04, ao * 0.82);
        fGeos.push(card);
      }
    }
  }
  // Crown leader cap fronds
  for (let i = 0; i < 4; i++) {
    const cap = makeFrondCard(1.7, 2.8, 0.14);
    cap.rotateY((i / 4) * Math.PI);
    cap.translate(0, height - 1.8, 0);
    tintGeo(cap, 0.78, 0.96, 0.76);
    fGeos.push(cap);
  }

  // Lush conical LOD1 pine (9 overlapping drooping whorls + pointed crown peak — zero gaps or flat T-umbrellas!)
  const midT: THREE.BufferGeometry[] = [
    buildTaperedLimb([new THREE.Vector3(0, -0.6, 0), new THREE.Vector3(0, height, 0)], 0.36, 0.045, 6, 4, 1.4, 0.45),
  ];
  const midF: THREE.BufferGeometry[] = [];
  const midWhorls = 9;
  for (let w = 0; w < midWhorls; w++) {
    const wt = w / (midWhorls - 1);
    const wy = 2.3 + wt * (height - 3.9);
    const span = 3.95 * (1 - wt * 0.72) + 0.9;
    const cards = w < 5 ? 5 : 4;
    for (let b = 0; b < cards; b++) {
      const ang = (b / cards) * Math.PI * 2 + w * 0.78;
      const card = makeFrondCard(span * 1.15, span * 1.24, 0.34);
      // Droop boughs 16°–25° below horizontal so every whorl overlaps the ring below from bottom to spire
      card.rotateX(Math.PI * (0.59 + (1 - wt) * 0.05));
      card.rotateY(-ang + Math.PI * 0.5);
      card.translate(0, wy, 0);
      const ao = 0.74 + wt * 0.24;
      tintGeo(card, ao * 0.94, ao * 1.04, ao * 0.9);
      midF.push(card);
    }
  }
  // Pointed crown leader cap fronds on LOD1 so silhouettes match LOD0 & LOD2 seamlessly
  for (let i = 0; i < 4; i++) {
    const cap = makeFrondCard(1.9, 3.2, 0.14);
    cap.rotateY((i / 4) * Math.PI);
    cap.translate(0, height - 2.25, 0);
    tintGeo(cap, 0.86, 0.99, 0.84);
    midF.push(cap);
  }

  // 3-plane star silhouette impostor (LOD2) — zero edge-on gaps from diagonal angles
  const impGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(8.6, height + 1.2);
    p.translate(0, (height - 0.3) * 0.5, 0);
    p.rotateY((i * Math.PI) / 3);
    tintGeo(p, 0.9, 0.96, 0.88);
    impGeos.push(p);
  }

  return {
    trunk: mergeGeos(tGeos),
    foliage: mergeGeos(fGeos),
    midTrunk: mergeGeos(midT),
    midFoliage: mergeGeos(midF),
    impostor: mergeGeos(impGeos),
  };
}

/** Builds a gnarled dead swamp/bog tree (bare twisted trunk + crooked forked limbs). */
function buildDeadSwampTree(): THREE.BufferGeometry {
  const rng = createMulberry32(31017);
  const geos: THREE.BufferGeometry[] = [];
  geos.push(
    buildTaperedLimb(
      [
        new THREE.Vector3(0, -0.7, 0),
        new THREE.Vector3(0.45, 2.4, -0.25),
        new THREE.Vector3(-0.32, 5.2, 0.4),
        new THREE.Vector3(0.18, 7.9, -0.15),
      ],
      0.42,
      0.08,
      7,
      8,
      1.85,
      0.38
    )
  );
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.5;
    const h0 = 3.2 + i * 0.85;
    const l = 2.1 + rng() * 1.8;
    const mx = Math.cos(a) * l * 0.55;
    const mz = Math.sin(a) * l * 0.55;
    const tx = Math.cos(a + 0.35) * l;
    const tz = Math.sin(a + 0.35) * l;
    geos.push(
      buildTaperedLimb(
        [
          new THREE.Vector3(0, h0, 0),
          new THREE.Vector3(mx, h0 + 0.9 + rng() * 0.5, mz),
          new THREE.Vector3(tx, h0 + 1.5 + rng() * 0.7, tz),
        ],
        0.13,
        0.025,
        5,
        4,
        1.0,
        0.48
      )
    );
    // Secondary crooked fork
    geos.push(
      buildTaperedLimb(
        [
          new THREE.Vector3(mx, h0 + 0.9, mz),
          new THREE.Vector3(mx + Math.cos(a - 0.8) * 1.2, h0 + 2.0, mz + Math.sin(a - 0.8) * 1.2),
        ],
        0.065,
        0.016,
        4,
        3,
        1.0,
        0.55
      )
    );
  }
  return mergeGeos(geos);
}

/** Builds a twisted boreal oak/birch with forked boughs + leafy cluster cards. */
function buildOakLODs(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry; impostor: THREE.BufferGeometry } {
  const rng = createMulberry32(8221);
  const tGeos: THREE.BufferGeometry[] = [];
  const fGeos: THREE.BufferGeometry[] = [];

  tGeos.push(
    buildTaperedLimb(
      [
        new THREE.Vector3(0, -0.6, 0),
        new THREE.Vector3(-0.2, 2.2, 0.15),
        new THREE.Vector3(0.22, 4.4, -0.18),
      ],
      0.44,
      0.22,
      8,
      6,
      1.75,
      0.45
    )
  );
  const limbCount = 5;
  for (let i = 0; i < limbCount; i++) {
    const a = (i / limbCount) * Math.PI * 2 + rng() * 0.45;
    const len = 3.2 + rng() * 1.6;
    const tip = new THREE.Vector3(Math.cos(a) * len, 6.8 + rng() * 2.2, Math.sin(a) * len);
    tGeos.push(
      buildTaperedLimb(
        [
          new THREE.Vector3(0.15, 3.8 + rng() * 0.5, -0.1),
          new THREE.Vector3(Math.cos(a) * len * 0.52, 5.4 + rng() * 0.8, Math.sin(a) * len * 0.52),
          tip,
        ],
        0.18,
        0.04,
        6,
        4,
        1.0,
        0.52
      )
    );

    // Clustered overlapping leaf cards around branch tips (3 fuller cards cut alpha-test tris cleanly)
    for (let c = 0; c < 3; c++) {
      const card = makeFrondCard(3.35 + rng() * 0.85, 3.15 + rng() * 0.85, 0.35);
      card.rotateX((rng() - 0.5) * 1.1);
      card.rotateY(rng() * Math.PI * 2);
      card.rotateZ((rng() - 0.5) * 0.7);
      card.translate(
        tip.x * (0.78 + rng() * 0.35) + (rng() - 0.5) * 1.05,
        tip.y - 0.8 + (rng() - 0.5) * 1.35,
        tip.z * (0.78 + rng() * 0.35) + (rng() - 0.5) * 1.05
      );
      const ao = 0.68 + c * 0.1;
      tintGeo(card, ao * 0.96, ao, ao * 0.82);
      fGeos.push(card);
    }
  }

  const impGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 2; i++) {
    const p = new THREE.PlaneGeometry(9.0, 9.8);
    p.translate(0, 4.4, 0);
    p.rotateY(i * Math.PI * 0.5);
    tintGeo(p, 0.85, 0.88, 0.78);
    impGeos.push(p);
  }

  return {
    trunk: mergeGeos(tGeos),
    foliage: mergeGeos(fGeos),
    impostor: mergeGeos(impGeos),
  };
}

/** Builds a fern rosette + reed tuft + angular boulder + mossy fallen log geometries. */
function buildUnderstoryGeos(): {
  fern: THREE.BufferGeometry;
  reeds: THREE.BufferGeometry;
  grass: THREE.BufferGeometry;
  rock: THREE.BufferGeometry;
  log: THREE.BufferGeometry;
  stump: THREE.BufferGeometry;
} {
  const fGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const card = makeFrondCard(0.68, 1.05, 0.36);
    card.rotateX(0.75 + (i % 2) * 0.22);
    card.rotateY(a);
    tintGeo(card, 0.75, 0.9, 0.72);
    fGeos.push(card);
  }

  const rGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const blade = makeFrondCard(0.09, 1.55 + (i % 3) * 0.35, 0.14);
    blade.rotateX((i % 2 === 0 ? 0.1 : -0.08));
    blade.rotateY(a);
    blade.translate(Math.cos(a) * 0.18, -0.05, Math.sin(a) * 0.18);
    tintGeo(blade, 0.56, 0.54, 0.32, 0.18);
    rGeos.push(blade);
  }

  // Multi-blade dark boreal grass/sedge clump breaking up bare hillsides & river banks
  const gGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (i % 3) * 0.22;
    const h = 0.52 + (i % 3) * 0.17;
    const blade = new THREE.PlaneGeometry(0.138, h, 1, 1);
    const bp = blade.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(bp.count * 3);
    for (let v = 0; v < bp.count; v++) {
      const y = bp.getY(v) + h * 0.5;
      const t = Math.max(0, Math.min(1, y / h));
      // Taper blade tip cleanly + gentle outward arch
      bp.setX(v, bp.getX(v) * (1 - t * 0.92));
      bp.setY(v, y);
      bp.setZ(v, t * t * (0.14 + (i % 2) * 0.08));
      // Dark earthy root AO -> desaturated olive-moss blade tip
      cols[v * 3] = 0.14 + t * 0.24;
      cols[v * 3 + 1] = 0.20 + t * 0.34;
      cols[v * 3 + 2] = 0.11 + t * 0.15;
    }
    blade.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    blade.computeVertexNormals();
    blade.rotateY(a);
    blade.translate(Math.cos(a) * 0.16, -0.04, Math.sin(a) * 0.16);
    gGeos.push(blade);
  }

  const rock = new THREE.DodecahedronGeometry(0.85, 1);
  const rp = rock.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i);
    const n = 0.8 + hash2D(Math.round(x * 13), Math.round(z * 13)) * 0.38;
    rp.setXYZ(i, x * n * 1.18, y * n * 0.68, z * n);
  }
  rock.computeVertexNormals();
  tintGeo(rock, 0.72, 0.74, 0.7, 0.12);

  const log = buildTaperedLimb(
    [new THREE.Vector3(-2.1, 0.12, 0), new THREE.Vector3(0, 0.16, 0.12), new THREE.Vector3(2.2, 0.08, -0.08)],
    0.28,
    0.21,
    7,
    6,
    1.1,
    0.6
  );

  const stump = buildTaperedLimb(
    [new THREE.Vector3(0, -0.35, 0), new THREE.Vector3(0, 0.72, 0)],
    0.42,
    0.31,
    8,
    3,
    1.75,
    0.48
  );

  return { fern: mergeGeos(fGeos), reeds: mergeGeos(rGeos), grass: mergeGeos(gGeos), rock, log, stump };
}

/**
 * Shared foliage shader hook adding hierarchical wind sway, wet needle darkening/sheen,
 * sun+moon backlit SSS, warm flashlight & crimson flare canopy scatter, and lightning bounce.
 * Deduplicated into a single compiled shader program across all foliage materials via uniforms!
 */
function patchFoliageShader(
  mat: THREE.MeshStandardMaterial,
  weatherUniforms: WeatherSurfaceUniforms,
  swayAmp: number,
  heightDenom = 11.5
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeatherTime = weatherUniforms.uWeatherTime;
    shader.uniforms.uWindVec = weatherUniforms.uWindVec;
    shader.uniforms.uGustTurb = weatherUniforms.uGustTurb;
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uSunDir = weatherUniforms.uSunDir;
    shader.uniforms.uMoonDir = weatherUniforms.uMoonDir;
    shader.uniforms.uMoonColor = weatherUniforms.uMoonColor;
    shader.uniforms.uFlashPos = weatherUniforms.uFlashPos;
    shader.uniforms.uFlashDir = weatherUniforms.uFlashDir;
    shader.uniforms.uFlashOn = weatherUniforms.uFlashOn;
    shader.uniforms.uLightningFlash = weatherUniforms.uLightningFlash;
    shader.uniforms.uSwayAmp = { value: swayAmp };
    shader.uniforms.uHeightDenom = { value: heightDenom };

    shader.vertexShader =
      `
      uniform float uWeatherTime;
      uniform vec2 uWindVec;
      uniform float uGustTurb;
      uniform float uSwayAmp;
      uniform float uHeightDenom;
      varying float vFolHeight;
      varying float vFolCamDist;
      varying vec3 vFolWorldPos;
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec4 _iWorld = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          _iWorld = instanceMatrix * _iWorld;
        #endif
        float _hNorm = clamp(position.y / uHeightDenom, 0.0, 1.0);
        float _phase = _iWorld.x * 0.11 + _iWorld.z * 0.09 + uWeatherTime * (0.95 + uGustTurb * 0.9);
        float _gust = sin(_phase) * 0.55 + sin(_phase * 2.3 + position.y * 0.35) * 0.3 + sin(_phase * 5.7 + position.x) * 0.15;
        float _disp = uSwayAmp * _hNorm * _hNorm * (0.35 + uGustTurb * 0.95);
        transformed.x += (uWindVec.x * 0.07 + _gust) * _disp;
        transformed.z += (uWindVec.y * 0.07 + _gust * 0.72) * _disp;
        vFolHeight = _hNorm;
        vFolWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #ifdef USE_INSTANCING
          vFolWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #endif
        vFolCamDist = length(cameraPosition - vFolWorldPos);
        `
      );

    shader.fragmentShader =
      `
      uniform float uWetness;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform vec3 uMoonColor;
      uniform vec3 uFlashPos;
      uniform vec3 uFlashDir;
      uniform float uFlashOn;
      uniform float uLightningFlash;
      varying float vFolHeight;
      varying float vFolCamDist;
      varying vec3 vFolWorldPos;
      ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
          #include <map_fragment>
          // Preserve alpha-test silhouette coverage as distant mipmaps average needle edges
          diffuseColor.a = clamp(diffuseColor.a * mix(1.0, 1.42, smoothstep(16.0, 72.0, vFolCamDist)), 0.0, 1.0);
          // Balanced wet rain-saturated foliage darkening (keeps night pines readable instead of pitch black)
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(max(diffuseColor.rgb, vec3(0.001)), vec3(1.06)) * 0.90, uWetness * 0.58);
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, max(0.38, roughnessFactor * 0.68), uWetness * 0.72);
          `
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
          #include <emissivemap_fragment>
          vec3 _viewDir = normalize(cameraPosition - vFolWorldPos);
          // Backlit subsurface scattering translucency against Sun AND Moonlight
          float _sunSss = pow(clamp(dot(-_viewDir, normalize(uSunDir)), 0.0, 1.0), 3.6) * smoothstep(-0.08, 0.22, uSunDir.y);
          float _moonSss = pow(clamp(dot(-_viewDir, normalize(uMoonDir)), 0.0, 1.0), 3.2) * smoothstep(-0.05, 0.22, uMoonDir.y);
          float _crownLift = 0.42 + 0.58 * vFolHeight;
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.50, 0.68, 0.26) * (_sunSss * 0.52 * _crownLift);
          totalEmissiveRadiance += diffuseColor.rgb * uMoonColor * (_moonSss * 0.26 * _crownLift);
          // Subtle sky/moon ambient lift so distant conifer canopies retain layered depth in night mist
          totalEmissiveRadiance += diffuseColor.rgb * (uMoonColor * (0.12 * _crownLift + uLightningFlash * 0.24) + vec3(0.032, 0.046, 0.038) * _crownLift);

          // Live warm flashlight beam scattering through nearby fronds/needles
          if (uFlashOn > 0.01) {
            vec3 _fTo = vFolWorldPos - uFlashPos;
            float _fD = length(_fTo);
            if (_fD < 34.0) {
              float _fCone = smoothstep(0.72, 0.96, dot(_fTo / max(_fD, 0.001), normalize(uFlashDir)));
              float _fAtt = exp(-_fD * 0.085) * uFlashOn;
              totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.88, 0.62) * (_fCone * _fAtt * 0.42);
            }
          }
          `
        );
  };
  mat.customProgramCacheKey = () => 'umbra_foliage_sway_v3';
}

/** Creates a wind-synchronized depth material so swaying foliage casts moving shadows accurately. */
function createFoliageDepthMaterial(
  map: THREE.Texture | null,
  alphaTest: number,
  weatherUniforms: WeatherSurfaceUniforms,
  swayAmp: number,
  heightDenom = 11.5
): THREE.MeshDepthMaterial {
  const dm = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: map ?? undefined,
    alphaTest,
    side: THREE.DoubleSide,
  });
  dm.onBeforeCompile = (shader) => {
    shader.uniforms.uWeatherTime = weatherUniforms.uWeatherTime;
    shader.uniforms.uWindVec = weatherUniforms.uWindVec;
    shader.uniforms.uGustTurb = weatherUniforms.uGustTurb;
    shader.uniforms.uSwayAmp = { value: swayAmp };
    shader.uniforms.uHeightDenom = { value: heightDenom };
    shader.vertexShader =
      `
      uniform float uWeatherTime;
      uniform vec2 uWindVec;
      uniform float uGustTurb;
      uniform float uSwayAmp;
      uniform float uHeightDenom;
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec4 _iWorld = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          _iWorld = instanceMatrix * _iWorld;
        #endif
        float _hNorm = clamp(position.y / uHeightDenom, 0.0, 1.0);
        float _phase = _iWorld.x * 0.11 + _iWorld.z * 0.09 + uWeatherTime * (0.95 + uGustTurb * 0.9);
        float _gust = sin(_phase) * 0.55 + sin(_phase * 2.3 + position.y * 0.35) * 0.3 + sin(_phase * 5.7 + position.x) * 0.15;
        float _disp = uSwayAmp * _hNorm * _hNorm * (0.35 + uGustTurb * 0.95);
        transformed.x += (uWindVec.x * 0.07 + _gust) * _disp;
        transformed.z += (uWindVec.y * 0.07 + _gust * 0.72) * _disp;
        `
      );
  };
  dm.customProgramCacheKey = () => 'umbra_foliage_depth_v1';
  return dm;
}

export class VegetationAssetLibrary {
  public readonly pine: ReturnType<typeof buildPineLODs>;
  public readonly deadTree: THREE.BufferGeometry;
  public readonly oak: ReturnType<typeof buildOakLODs>;
  public readonly understory: ReturnType<typeof buildUnderstoryGeos>;

  public readonly barkMat: THREE.MeshStandardMaterial;
  public readonly deadBarkMat: THREE.MeshStandardMaterial;
  public readonly pineFolMat: THREE.MeshStandardMaterial;
  public readonly oakFolMat: THREE.MeshStandardMaterial;
  public readonly pineImpMat: THREE.MeshStandardMaterial;
  public readonly oakImpMat: THREE.MeshStandardMaterial;
  public readonly fernMat: THREE.MeshStandardMaterial;
  public readonly reedMat: THREE.MeshStandardMaterial;
  public readonly grassMat: THREE.MeshStandardMaterial;
  public readonly pineDepthMat: THREE.MeshDepthMaterial;
  public readonly oakDepthMat: THREE.MeshDepthMaterial;
  public readonly rockMat: THREE.MeshStandardMaterial;

  private readonly textures: THREE.Texture[] = [];

  constructor(barkMap: THREE.Texture, barkNormal: THREE.Texture, stoneMap: THREE.Texture, stoneNormal: THREE.Texture, weatherUniforms: WeatherSurfaceUniforms) {
    this.pine = buildPineLODs();
    this.deadTree = buildDeadSwampTree();
    this.oak = buildOakLODs();
    this.understory = buildUnderstoryGeos();

    const pineTex = createPineFrondTexture();
    const leafTex = createLeafClusterTexture();
    const fernTex = createFernTexture();
    const pineImpTex = createImpostorTexture('pine');
    const oakImpTex = createImpostorTexture('oak');
    this.textures.push(pineTex, leafTex, fernTex, pineImpTex, oakImpTex);

    this.barkMat = new THREE.MeshStandardMaterial({
      map: barkMap,
      normalMap: barkNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      color: 0x7c6e60,
    });
    applyWeatherSurfaceUniforms(this.barkMat, weatherUniforms, { porosity: 0.88, puddleAmount: 0.05, variantId: 'veg_bark' });

    this.deadBarkMat = new THREE.MeshStandardMaterial({
      map: barkMap,
      normalMap: barkNormal,
      normalScale: new THREE.Vector2(1.3, 1.3),
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
      color: 0x5c5b56,
    });
    applyWeatherSurfaceUniforms(this.deadBarkMat, weatherUniforms, { porosity: 0.92, puddleAmount: 0.05, variantId: 'veg_dbark' });

    this.pineFolMat = new THREE.MeshStandardMaterial({
      map: pineTex,
      alphaTest: 0.26,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
      color: 0xa4b7a0,
    });
    patchFoliageShader(this.pineFolMat, weatherUniforms, 0.24, 11.5);
    this.pineDepthMat = createFoliageDepthMaterial(pineTex, 0.26, weatherUniforms, 0.24, 11.5);

    this.oakFolMat = new THREE.MeshStandardMaterial({
      map: leafTex,
      alphaTest: 0.28,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.8,
      metalness: 0.02,
      color: 0xb2b894,
    });
    patchFoliageShader(this.oakFolMat, weatherUniforms, 0.28, 11.5);
    this.oakDepthMat = createFoliageDepthMaterial(leafTex, 0.28, weatherUniforms, 0.28, 11.5);

    this.pineImpMat = new THREE.MeshStandardMaterial({
      map: pineImpTex,
      alphaTest: 0.26,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.0,
    });
    patchFoliageShader(this.pineImpMat, weatherUniforms, 0.14, 13.5);

    this.oakImpMat = new THREE.MeshStandardMaterial({
      map: oakImpTex,
      alphaTest: 0.28,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.0,
    });
    patchFoliageShader(this.oakImpMat, weatherUniforms, 0.16, 13.5);

    this.fernMat = new THREE.MeshStandardMaterial({
      map: fernTex,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.02,
    });
    patchFoliageShader(this.fernMat, weatherUniforms, 0.16, 1.4);

    this.reedMat = new THREE.MeshStandardMaterial({
      color: 0x625d3a,
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.86,
      metalness: 0.0,
    });
    patchFoliageShader(this.reedMat, weatherUniforms, 0.22, 1.8);

    this.grassMat = new THREE.MeshStandardMaterial({
      color: 0x76855c,
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.0,
    });
    patchFoliageShader(this.grassMat, weatherUniforms, 0.14, 0.65);

    this.rockMat = new THREE.MeshStandardMaterial({
      map: stoneMap,
      normalMap: stoneNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      vertexColors: true,
      roughness: 0.91,
      metalness: 0.05,
      color: 0x767a73,
    });
    applyWeatherSurfaceUniforms(this.rockMat, weatherUniforms, { porosity: 0.76, puddleAmount: 0.2, variantId: 'veg_rock' });

    // AAA sightline capsule screen-door dissolve (keeps player & car 100% visible inside dense forest canopies!)
    applyCameraFadeDither(this.barkMat, weatherUniforms, 'veg_cf_bark');
    applyCameraFadeDither(this.deadBarkMat, weatherUniforms, 'veg_cf_dbark');
    applyCameraFadeDither(this.pineFolMat, weatherUniforms, 'veg_cf_pfol');
    applyCameraFadeDither(this.oakFolMat, weatherUniforms, 'veg_cf_ofol');
    applyCameraFadeDither(this.pineImpMat, weatherUniforms, 'veg_cf_pimp');
    applyCameraFadeDither(this.oakImpMat, weatherUniforms, 'veg_cf_oimp');
    applyCameraFadeDither(this.fernMat, weatherUniforms, 'veg_cf_fern');
    applyCameraFadeDither(this.reedMat, weatherUniforms, 'veg_cf_reed');
    applyCameraFadeDither(this.rockMat, weatherUniforms, 'veg_cf_rock');
  }

  public dispose(): void {
    this.pine.trunk.dispose();
    this.pine.foliage.dispose();
    this.pine.midTrunk.dispose();
    this.pine.midFoliage.dispose();
    this.pine.impostor.dispose();
    this.deadTree.dispose();
    this.oak.trunk.dispose();
    this.oak.foliage.dispose();
    this.oak.impostor.dispose();
    this.understory.fern.dispose();
    this.understory.reeds.dispose();
    this.understory.grass.dispose();
    this.understory.rock.dispose();
    this.understory.log.dispose();
    this.understory.stump.dispose();
    this.barkMat.dispose();
    this.deadBarkMat.dispose();
    this.pineFolMat.dispose();
    this.oakFolMat.dispose();
    this.pineDepthMat.dispose();
    this.oakDepthMat.dispose();
    this.pineImpMat.dispose();
    this.oakImpMat.dispose();
    this.fernMat.dispose();
    this.reedMat.dispose();
    this.grassMat.dispose();
    this.rockMat.dispose();
    for (const t of this.textures) t.dispose();
  }
}

// Reusable scratch transforms (zero GC during chunk generation)
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/** Generates ecological vegetation & understory instanced meshes for one terrain chunk. */
export function buildChunkVegetation(
  cx: number,
  cz: number,
  chunkSize: number,
  lib: VegetationAssetLibrary,
  exclusionZones: readonly ExclusionZone[],
  lodTier: 0 | 1 | 2
): ChunkVegetationResult {
  const originX = cx * chunkSize;
  const originZ = cz * chunkSize;
  const rng = createMulberry32(chunkSeed(cx, cz, 7731));
  const group = new THREE.Group();
  group.name = `Veg_${cx}_${cz}_L${lodTier}`;

  const colliders: CircleCollider[] = [];
  const destructibleTrees: DestructibleTreeRecord[] = [];
  const pines: Array<{ x: number; y: number; z: number; sc: number; rot: number; tint: number }> = [];
  const oaks: Array<{ x: number; y: number; z: number; sc: number; rot: number; tint: number }> = [];
  const deadTrees: Array<{ x: number; y: number; z: number; sc: number; rot: number }> = [];
  const stumps: Array<{ x: number; y: number; z: number; sc: number; rot: number }> = [];
  const ferns: Array<{ x: number; y: number; z: number; sc: number; rot: number }> = [];
  const reeds: Array<{ x: number; y: number; z: number; sc: number; rot: number }> = [];
  const grass: Array<{ x: number; y: number; z: number; sc: number; rot: number; tint: number }> = [];
  const rocks: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rot: number }> = [];
  const logs: Array<{ x: number; y: number; z: number; sc: number; rot: number }> = [];

  const isExcluded = (wx: number, wz: number, minTrailDist: number, allowShallowWater = false): boolean => {
    // Keep original inner anchor basin (cabins, cemetery, spawn, gate, chapel, radio tower, well) completely clean!
    if (Math.hypot(wx, wz) < 62) return true;
    if (isInsidePoiClearance(wx, wz, 2.5)) return true;
    for (let i = 0; i < exclusionZones.length; i++) {
      const z = exclusionZones[i];
      if (Math.hypot(wx - z.x, wz - z.z) < z.r) return true;
    }
    const tr = queryTrail(wx, wz);
    if (tr.dist < minTrailDist) return true;
    if (!allowShallowWater) {
      const rv = queryRiver(wx, wz);
      if (rv.dist < rv.halfWidth + 1.8) return true;
      const sw = querySwampAndLake(wx, wz);
      if (sw.mask > 0.35) return true;
    }
    return false;
  };

  // Jittered Poisson-like grid sampling inside chunk (deterministic, blue-noise minimum spacing)
  const cell = 10.0;
  const cols = Math.floor(chunkSize / cell);
  const placed: Array<[number, number, number]> = [];

  for (let gx = 0; gx < cols; gx++) {
    for (let gz = 0; gz < cols; gz++) {
      const wx = originX - chunkSize * 0.5 + (gx + 0.12 + rng() * 0.76) * cell;
      const wz = originZ - chunkSize * 0.5 + (gz + 0.12 + rng() * 0.76) * cell;
      if (isExcluded(wx, wz, 4.4)) continue;

      const s = sampleTerrain(wx, wz);
      if (s.slope > 0.62) continue;

      const density =
        s.biomes.ancient_forest * 0.92 +
        s.biomes.cemetery_hollow * 0.42 +
        s.biomes.cabin_clearing * 0.18 +
        s.biomes.rocky_ravine * 0.46 +
        s.biomes.swamp_marsh * 0.44 +
        s.biomes.high_ridge * 0.28;
      if (rng() > density) continue;

      // Enforce minimum separation radius
      const minSep = 5.4;
      let tooClose = false;
      for (let i = 0; i < placed.length; i++) {
        if (Math.hypot(wx - placed[i][0], wz - placed[i][1]) < minSep) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      placed.push([wx, wz, minSep]);

      const rot = rng() * Math.PI * 2;
      if (s.biomes.dominant === 'swamp_marsh' && rng() < 0.68) {
        const sc = 0.8 + rng() * 0.55;
        const col: CircleCollider = { x: wx, z: wz, r: 0.42 * sc, kind: 'tree' };
        deadTrees.push({ x: wx, y: s.height, z: wz, sc, rot });
        colliders.push(col);
        destructibleTrees.push({ kind: 'dead', index: deadTrees.length - 1, x: wx, y: s.height, z: wz, sc, rot, collider: col, destroyed: false });
      } else if ((s.biomes.dominant === 'cemetery_hollow' || s.biomes.dominant === 'cabin_clearing' || rng() < 0.24) && rng() < 0.65) {
        const sc = 0.78 + rng() * 0.48;
        const col: CircleCollider = { x: wx, z: wz, r: 0.44 * sc, kind: 'tree' };
        oaks.push({ x: wx, y: s.height, z: wz, sc, rot, tint: 0.88 + rng() * 0.24 });
        colliders.push(col);
        destructibleTrees.push({ kind: 'oak', index: oaks.length - 1, x: wx, y: s.height, z: wz, sc, rot, collider: col, destroyed: false });
      } else if (rng() < 0.08) {
        stumps.push({ x: wx, y: s.height, z: wz, sc: 0.85 + rng() * 0.45, rot });
        colliders.push({ x: wx, z: wz, r: 0.36, kind: 'tree' });
      } else {
        const sc = (0.76 + rng() * 0.72) * (s.biomes.dominant === 'high_ridge' ? 0.72 : 1.0);
        const col: CircleCollider = { x: wx, z: wz, r: 0.38 * sc, kind: 'tree' };
        pines.push({ x: wx, y: s.height, z: wz, sc, rot, tint: 0.84 + rng() * 0.26 });
        colliders.push(col);
        destructibleTrees.push({ kind: 'pine', index: pines.length - 1, x: wx, y: s.height, z: wz, sc, rot, collider: col, destroyed: false });
      }
    }
  }

  // Understory scatter (only for LOD0/LOD1 chunks so distant chunks stay crisp & fast)
  if (lodTier <= 1) {
    const fernTries = lodTier === 0 ? 48 : 20;
    for (let i = 0; i < fernTries; i++) {
      const wx = originX + (rng() - 0.5) * chunkSize;
      const wz = originZ + (rng() - 0.5) * chunkSize;
      if (isExcluded(wx, wz, 2.8)) continue;
      const s = sampleTerrain(wx, wz);
      if (s.slope > 0.48 || s.moisture < 0.35) continue;
      ferns.push({ x: wx, y: s.height - 0.04, z: wz, sc: 0.65 + rng() * 0.65, rot: rng() * Math.PI * 2 });
    }

    // Swamp / river bank reeds
    for (let i = 0; i < 38; i++) {
      const wx = originX + (rng() - 0.5) * chunkSize;
      const wz = originZ + (rng() - 0.5) * chunkSize;
      const rv = queryRiver(wx, wz);
      const sw = querySwampAndLake(wx, wz);
      const nearRiverShore = Math.abs(rv.dist - rv.halfWidth) < 2.2;
      const nearSwampShore = sw.shoreMask > 0.22;
      if (!nearRiverShore && !nearSwampShore) continue;
      const gy = getGroundHeight(wx, wz);
      reeds.push({ x: wx, y: gy - 0.06, z: wz, sc: 0.72 + rng() * 0.68, rot: rng() * Math.PI * 2 });
    }

    // Ground-hugging boreal grass/sedge clumps covering hills, banks & clearings
    const grassTries = lodTier === 0 ? 360 : 120;
    for (let i = 0; i < grassTries; i++) {
      const wx = originX + (rng() - 0.5) * chunkSize;
      const wz = originZ + (rng() - 0.5) * chunkSize;
      if (isExcluded(wx, wz, 2.0)) continue;
      // Fast 3-sample slope check (avoids 5x terrain + redundant biome/hydrology queries per grass tuft)
      const h = getGroundHeight(wx, wz);
      const hx = getGroundHeight(wx + 0.75, wz) - h;
      const hz = getGroundHeight(wx, wz + 0.75) - h;
      const ny = 0.75 / Math.hypot(hx, 0.75, hz);
      if (1 - ny > 0.65) continue;
      grass.push({
        x: wx,
        y: h - 0.04,
        z: wz,
        sc: 0.88 + rng() * 1.05,
        rot: rng() * Math.PI * 2,
        tint: 0.72 + rng() * 0.44,
      });
    }

    // Angular rocks & fallen mossy logs
    const rockTries = lodTier === 0 ? 18 : 8;
    for (let i = 0; i < rockTries; i++) {
      const wx = originX + (rng() - 0.5) * chunkSize;
      const wz = originZ + (rng() - 0.5) * chunkSize;
      if (isExcluded(wx, wz, 3.6, true)) continue;
      const s = sampleTerrain(wx, wz);
      const rocky = s.biomes.rocky_ravine * 0.9 + s.biomes.high_ridge * 0.8 + s.slope * 0.8 + 0.14;
      if (rng() > rocky) continue;
      const sc = 0.55 + rng() * 1.45;
      rocks.push({
        x: wx,
        y: s.height - sc * 0.18,
        z: wz,
        sx: sc * (0.85 + rng() * 0.45),
        sy: sc * (0.7 + rng() * 0.55),
        sz: sc * (0.85 + rng() * 0.45),
        rot: rng() * Math.PI * 2,
      });
      if (sc > 0.95) colliders.push({ x: wx, z: wz, r: sc * 0.62, kind: 'rock' });
    }

    for (let i = 0; i < 4; i++) {
      const wx = originX + (rng() - 0.5) * chunkSize;
      const wz = originZ + (rng() - 0.5) * chunkSize;
      if (isExcluded(wx, wz, 5.5)) continue;
      const s = sampleTerrain(wx, wz);
      if (s.slope > 0.34 || s.biomes.ancient_forest < 0.3) continue;
      logs.push({ x: wx, y: s.height - 0.02, z: wz, sc: 0.78 + rng() * 0.55, rot: rng() * Math.PI * 2 });
    }
  }

  const meshes: THREE.InstancedMesh[] = [];
  const treeMeshes: TreeInstanceRefs = {};
  const makeInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
    castShadow: boolean,
    fill: (i: number, mesh: THREE.InstancedMesh) => void,
    customDepthMaterial?: THREE.Material
  ): THREE.InstancedMesh | undefined => {
    if (count === 0) return undefined;
    const im = new THREE.InstancedMesh(geo, mat, count);
    im.castShadow = castShadow;
    im.receiveShadow = true;
    if (customDepthMaterial && castShadow) im.customDepthMaterial = customDepthMaterial;
    for (let i = 0; i < count; i++) fill(i, im);
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    if (im.boundingSphere) im.boundingSphere.radius += 1.6;
    group.add(im);
    meshes.push(im);
    return im;
  };

  // Pines (LOD0 / LOD1 / LOD2)
  if (pines.length > 0) {
    if (lodTier === 0) {
      treeMeshes.pineTrunk = makeInst(lib.pine.trunk, lib.barkMat, pines.length, true, (i, im) => {
        const p = pines[i];
        _e.set(0, p.rot, 0);
        _q.setFromEuler(_e);
        _p.set(p.x, p.y, p.z);
        _s.set(p.sc, p.sc, p.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
      });
      treeMeshes.pineFol = makeInst(lib.pine.foliage, lib.pineFolMat, pines.length, true, (i, im) => {
        const p = pines[i];
        _e.set(0, p.rot, 0);
        _q.setFromEuler(_e);
        _p.set(p.x, p.y, p.z);
        _s.set(p.sc, p.sc, p.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
        im.setColorAt(i, _c.setRGB(p.tint * 0.94, p.tint, p.tint * 0.9));
      }, lib.pineDepthMat);
    } else if (lodTier === 1) {
      treeMeshes.pineTrunk = makeInst(lib.pine.midTrunk, lib.barkMat, pines.length, false, (i, im) => {
        const p = pines[i];
        _e.set(0, p.rot, 0);
        _q.setFromEuler(_e);
        _p.set(p.x, p.y, p.z);
        _s.set(p.sc, p.sc, p.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
      });
      treeMeshes.pineFol = makeInst(lib.pine.midFoliage, lib.pineFolMat, pines.length, false, (i, im) => {
        const p = pines[i];
        _e.set(0, p.rot, 0);
        _q.setFromEuler(_e);
        _p.set(p.x, p.y, p.z);
        _s.set(p.sc, p.sc, p.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
        im.setColorAt(i, _c.setRGB(p.tint * 0.92, p.tint, p.tint * 0.88));
      });
    } else {
      treeMeshes.pineImp = makeInst(lib.pine.impostor, lib.pineImpMat, pines.length, false, (i, im) => {
        const p = pines[i];
        _e.set(0, p.rot, 0);
        _q.setFromEuler(_e);
        _p.set(p.x, p.y, p.z);
        _s.set(p.sc, p.sc, p.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
      });
    }
  }

  // Oaks
  if (oaks.length > 0) {
    if (lodTier <= 1) {
      treeMeshes.oakTrunk = makeInst(lib.oak.trunk, lib.barkMat, oaks.length, lodTier === 0, (i, im) => {
        const o = oaks[i];
        _e.set(0, o.rot, 0);
        _q.setFromEuler(_e);
        _p.set(o.x, o.y, o.z);
        _s.set(o.sc, o.sc, o.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
      });
      treeMeshes.oakFol = makeInst(lib.oak.foliage, lib.oakFolMat, oaks.length, lodTier === 0, (i, im) => {
        const o = oaks[i];
        _e.set(0, o.rot, 0);
        _q.setFromEuler(_e);
        _p.set(o.x, o.y, o.z);
        _s.set(o.sc, o.sc, o.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
        im.setColorAt(i, _c.setRGB(o.tint, o.tint * 0.96, o.tint * 0.84));
      }, lib.oakDepthMat);
    } else {
      treeMeshes.oakImp = makeInst(lib.oak.impostor, lib.oakImpMat, oaks.length, false, (i, im) => {
        const o = oaks[i];
        _e.set(0, o.rot, 0);
        _q.setFromEuler(_e);
        _p.set(o.x, o.y, o.z);
        _s.set(o.sc, o.sc, o.sc);
        _m4.compose(_p, _q, _s);
        im.setMatrixAt(i, _m4);
      });
    }
  }

  // Dead swamp trees
  treeMeshes.dead = makeInst(lib.deadTree, lib.deadBarkMat, deadTrees.length, lodTier === 0, (i, im) => {
    const d = deadTrees[i];
    _e.set(0, d.rot, 0);
    _q.setFromEuler(_e);
    _p.set(d.x, d.y, d.z);
    _s.set(d.sc, d.sc, d.sc);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });

  // Stumps, Ferns, Reeds, Rocks, Logs
  makeInst(lib.understory.stump, lib.barkMat, stumps.length, false, (i, im) => {
    const st = stumps[i];
    _e.set(0, st.rot, 0);
    _q.setFromEuler(_e);
    _p.set(st.x, st.y, st.z);
    _s.set(st.sc, st.sc, st.sc);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });
  makeInst(lib.understory.fern, lib.fernMat, ferns.length, false, (i, im) => {
    const f = ferns[i];
    _e.set(0, f.rot, 0);
    _q.setFromEuler(_e);
    _p.set(f.x, f.y, f.z);
    _s.set(f.sc, f.sc, f.sc);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });
  makeInst(lib.understory.reeds, lib.reedMat, reeds.length, false, (i, im) => {
    const r = reeds[i];
    _e.set(0, r.rot, 0);
    _q.setFromEuler(_e);
    _p.set(r.x, r.y, r.z);
    _s.set(r.sc, r.sc, r.sc);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });
  makeInst(lib.understory.grass, lib.grassMat, grass.length, false, (i, im) => {
    const g = grass[i];
    _e.set(0, g.rot, 0);
    _q.setFromEuler(_e);
    _p.set(g.x, g.y, g.z);
    _s.set(g.sc, g.sc * 0.92, g.sc);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
    im.setColorAt(i, _c.setRGB(g.tint * 0.88, g.tint, g.tint * 0.72));
  });
  makeInst(lib.understory.rock, lib.rockMat, rocks.length, lodTier === 0, (i, im) => {
    const r = rocks[i];
    _e.set(0, r.rot, 0);
    _q.setFromEuler(_e);
    _p.set(r.x, r.y, r.z);
    _s.set(r.sx, r.sy, r.sz);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });
  makeInst(lib.understory.log, lib.barkMat, logs.length, false, (i, im) => {
    const l = logs[i];
    _e.set(0, l.rot, 0);
    _q.setFromEuler(_e);
    _p.set(l.x, l.y, l.z);
    _s.set(l.sc, l.sc, l.sc);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });

  return {
    group,
    colliders,
    treeCount: pines.length + oaks.length + deadTrees.length,
    understoryCount: ferns.length + reeds.length + grass.length + rocks.length + logs.length + stumps.length,
    destructibleTrees,
    treeMeshes,
    dispose: () => {
      for (const im of meshes) {
        im.dispose();
      }
    },
  };
}
