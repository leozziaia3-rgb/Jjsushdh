/**
 * Procedural hyperrealistic destruction geometry & PBR charred material library.
 * Zero simple boxes or toy spheres: every debris piece uses fractured stone planes,
 * jagged splintered timber ends, warped corrugated roofing sheets, broken tree stumps
 * with sharp vertical wood splinters, volcanic lava-veined ejecta, and composite ruined shells.
 */

import * as THREE from 'three';
import { voronoi3Fracture } from './pyroPhysics';

function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function makeRng(seed: number): () => number {
  let s = (Math.floor(seed * 9973) >>> 0) || 1;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paints vertex color AO/scorch gradient onto any BufferGeometry. */
function applyCreviceColors(
  geo: THREE.BufferGeometry,
  fn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number]
): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const [r, g, b] = fn(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      norm ? norm.getX(i) : 0,
      norm ? norm.getY(i) : 1,
      norm ? norm.getZ(i) : 0
    );
    col[i * 3] = Math.max(0, Math.min(1, r));
    col[i * 3 + 1] = Math.max(0, Math.min(1, g));
    col[i * 3 + 2] = Math.max(0, Math.min(1, b));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Projects crisp seamless box UVs using dominant vertex normal axis so procedural PBR maps never smear. */
function applyBoxUvs(geo: THREE.BufferGeometry, uvScale = 1.6): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = norm ? Math.abs(norm.getX(i)) : 0;
    const ay = norm ? Math.abs(norm.getY(i)) : 1;
    const az = norm ? Math.abs(norm.getZ(i)) : 0;
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x * uvScale;
      uv[i * 2 + 1] = z * uvScale;
    } else if (ax >= az) {
      uv[i * 2] = z * uvScale;
      uv[i * 2 + 1] = y * uvScale;
    } else {
      uv[i * 2] = x * uvScale;
      uv[i * 2 + 1] = y * uvScale;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Fractured masonry / granite slab sculpted by slicing planes and angular displacement. */
export function buildFracturedStoneGeo(seed = 1): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.46, 2);
  const pos = geo.attributes.position;
  const rng = makeRng(seed);
  // 4 random fracture cut planes give sharp real-world broken concrete/stone facets
  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
  for (let p = 0; p < 4; p++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    planes.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi),
      nz: Math.sin(phi) * Math.sin(theta),
      d: 0.22 + rng() * 0.14,
    });
  }
  const sx = 1.18 + rng() * 0.35;
  const sy = 0.58 + rng() * 0.22;
  const sz = 0.88 + rng() * 0.28;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = hash3(Math.round(x * 12) / 12, Math.round(y * 12) / 12, Math.round(z * 12) / 12, seed);
    const disp = 0.82 + n * 0.34;
    x *= disp;
    y *= disp;
    z *= disp;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const push = dot - pl.d;
        x -= pl.nx * push * 0.92;
        y -= pl.ny * push * 0.92;
        z -= pl.nz * push * 0.92;
      }
    }
    pos.setXYZ(i, x * sx, y * sy, z * sz);
  }
  geo.computeVertexNormals();
  applyBoxUvs(geo, 1.8);
  applyCreviceColors(geo, (x, y, z, _nx, ny) => {
    const soot = 0.24 + 0.34 * Math.max(0, y + 0.35);
    const topAsh = ny > 0.35 ? 0.14 : 0.0;
    const grit = 0.72 + 0.35 * hash3(x * 6, y * 6, z * 6, seed + 3);
    const v = Math.min(0.68, (soot + topAsh) * grit);
    return [v * 0.98, v * 0.90, v * 0.84];
  });
  return geo;
}

/** Splintered wooden plank / beam with jagged sheared ends and chipped edges. */
export function buildSplinteredTimberGeo(seed = 7): THREE.BufferGeometry {
  const segX = 8;
  const geo = new THREE.BoxGeometry(1.75, 0.14, 0.28, segX, 2, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const endT = Math.abs(x) / 0.875;
    // Slight realistic warp along plank length
    y += Math.sin(x * 2.1 + seed) * 0.025;
    z += Math.cos(x * 1.7 + seed * 0.5) * 0.018;
    // Jagged broken splinter ends
    if (endT > 0.72) {
      const tip = (endT - 0.72) / 0.28;
      const tooth = hash3(x * 2, y * 14, z * 10, seed);
      const side = Math.sign(x);
      x += side * (tooth - 0.32) * 0.44 * tip;
      y *= 1.0 - tip * (0.45 + 0.4 * (1 - tooth));
      z *= 1.0 - tip * (0.25 + 0.35 * tooth);
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  applyCreviceColors(geo, (x, y, z) => {
    const endChar = Math.max(0, (Math.abs(x) / 0.95 - 0.5) * 2.0);
    const grain = 0.78 + 0.28 * Math.sin(z * 28 + x * 4 + seed);
    const charMul = 1.0 - endChar * 0.72;
    return [0.46 * grain * charMul, 0.31 * grain * charMul, 0.21 * grain * charMul];
  });
  return geo;
}

/** Bent, torn corrugated slate/metal roof sheet warped by blast overpressure. */
export function buildBentRoofPlateGeo(seed = 13): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1.55, 1.05, 10, 6);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Corrugated ribs + blast bend + curled corner
    const rib = Math.sin(x * 16.0) * 0.032;
    const arch = (x * x * 0.14 - z * z * 0.18) * (seed % 2 === 0 ? 1 : -1);
    const curl = Math.max(0, (x + z - 0.55)) * 0.42;
    // Jagged torn edge
    const edge = Math.max(Math.abs(x) / 0.775, Math.abs(z) / 0.525);
    if (edge > 0.85) {
      const n = hash3(x * 6, 0, z * 6, seed);
      x += (n - 0.5) * 0.14;
      z += (n - 0.5) * 0.12;
    }
    pos.setXYZ(i, x, y + rib + arch + curl, z);
  }
  geo.computeVertexNormals();
  applyCreviceColors(geo, (x, _y, z) => {
    const rust = 0.5 + 0.5 * Math.sin(x * 4.5 + z * 5.2 + seed);
    return [0.22 + rust * 0.22, 0.18 + rust * 0.08, 0.17 + rust * 0.05];
  });
  return geo;
}

/** Tapered flared bark stump with sharp vertical shattered wood splinters at the top. */
export function buildJaggedTreeStumpGeo(seed = 21): THREE.BufferGeometry {
  const radSegs = 14;
  const hSegs = 5;
  const height = 1.18;
  const geo = new THREE.CylinderGeometry(0.32, 0.56, height, radSegs, hSegs, false);
  geo.translate(0, height * 0.5 - 0.22, 0); // root buried slightly below terrain
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    const t = Math.max(0, Math.min(1, (y + 0.22) / height));
    // Root flutes at base
    if (t < 0.38 && r > 0.05) {
      const flute = 1.0 + Math.sin(ang * 5.0 + seed) * 0.22 * (1 - t / 0.38);
      x *= flute;
      z *= flute;
    }
    // Sharp jagged splinter crown at break point
    if (t > 0.82) {
      const sp1 = Math.sin(ang * 7.0 + seed * 1.9);
      const sp2 = Math.cos(ang * 11.0 - seed * 0.7);
      const spike = Math.max(0, sp1 * 0.65 + sp2 * 0.55) * 0.58 + 0.08;
      y += spike * (r > 0.05 ? 1.0 : 0.45);
      // Slight inward pinch for realistic torn wood fiber
      if (r > 0.05) {
        x *= 0.92 + sp2 * 0.1;
        z *= 0.92 + sp1 * 0.1;
      }
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  applyCreviceColors(geo, (_x, y, _z, _nx, ny) => {
    const top = Math.max(0, Math.min(1, (y - 0.78) / 0.6));
    if (ny > 0.55 || top > 0.58) {
      // Exposed bright splintered inner wood lightly scorched at rim
      return [0.76 * (1 - top * 0.35), 0.34 * (1 - top * 0.25), 0.14];
    }
    const char = 0.22 + 0.2 * (1 - Math.min(1, y / 1.1));
    return [char * 1.15, char * 0.82, char * 0.62];
  });
  return geo;
}

/** Tapered broken tree trunk log with snapped jagged end and branch stubs. */
export function buildBrokenTreeTrunkGeo(seed = 33): THREE.BufferGeometry {
  const len = 7.4;
  const geo = new THREE.CylinderGeometry(0.11, 0.34, len, 10, 8, false);
  geo.rotateZ(Math.PI / 2); // oriented along X so rolling around X/Z feels natural
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = (x + len * 0.5) / len;
    // Gentle organic bend along length
    y += Math.sin(t * Math.PI * 1.3 + seed) * 0.16;
    z += Math.cos(t * Math.PI * 1.1 - seed) * 0.11;
    // Splintered base cut
    if (t < 0.08) {
      const ang = Math.atan2(z, y);
      x -= (0.5 + 0.5 * Math.sin(ang * 6.0 + seed)) * 0.38;
    }
    // Slight gnarly bark ridges
    const bark = 1.0 + 0.08 * Math.sin(Math.atan2(z, y) * 7.0 + x * 2.5);
    pos.setXYZ(i, x, y * bark, z * bark);
  }
  geo.computeVertexNormals();
  applyCreviceColors(geo, (x) => {
    const t = (x + len * 0.5) / len;
    const charEnd = t < 0.2 ? 0.38 + t * 2.2 : 0.78;
    return [0.30 * charEnd, 0.21 * charEnd, 0.16 * charEnd];
  });
  return geo;
}

/**
 * Hyperrealistic angular volcanic meteorite / lava bomb geometry sculpted by:
 *  - 6 asymmetric conchoidal cleavage slicing planes (eliminates round potato silhouette!)
 *  - True 3D Inigo Quilez Voronoi fracture plate network (adjacent basalt plates lift & tilt)
 *  - Physically recessed magma canyons carved directly into the mesh along exact fracture seams
 *  - Custom `aRockMeta` (vec4: fissure01, cavityAO, plateId01, ashExposure) read by the
 *    3D parallax canyon PBR shader.
 */
export function buildVolcanicEjectaGeo(seed = 41): THREE.BufferGeometry {
  // Subdivision 3 = 642 verts / 1,280 crisp faceted triangles (4x richer than before, mobile friendly)
  const geo = new THREE.IcosahedronGeometry(0.58, 3);
  const pos = geo.attributes.position;
  const rng = makeRng(seed + 17);

  // 6 random basaltic cleavage cut planes produce authentic fractured rock facets
  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
  for (let p = 0; p < 6; p++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    planes.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi),
      nz: Math.sin(phi) * Math.sin(theta),
      d: 0.31 + rng() * 0.16,
    });
  }

  const sx = 1.18 + rng() * 0.24;
  const sy = 0.78 + rng() * 0.20;
  const sz = 0.96 + rng() * 0.22;

  const rockMeta = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const ux = x / len;
    const uy = y / len;
    const uz = z / len;

    // Warped 3D Voronoi fracture evaluation in local rock space
    const wx = ux + (hash3(ux * 3.1, uy * 3.1, uz * 3.1, seed) - 0.5) * 0.14;
    const wy = uy + (hash3(ux * 3.1 + 4.1, uy * 3.1, uz * 3.1, seed + 5) - 0.5) * 0.14;
    const wz = uz + (hash3(ux * 3.1, uy * 3.1 + 7.3, uz * 3.1, seed + 9) - 0.5) * 0.14;
    const v = voronoi3Fracture(wx, wy, wz, 2.35, seed + 31, 0.86);

    // Sharp tectonic basalt plate lift + tilt per Voronoi cell
    const fissureT = Math.max(0, Math.min(1, 1.0 - v.edge / 0.125));
    const plateLift = 1.0 + (v.cellId - 0.5) * 0.17;
    const microChip = (hash3(ux * 7.2, uy * 7.2, uz * 7.2, seed + 77) - 0.5) * 0.065;
    // Physically carve deep magma canyon inward along fracture seams!
    const canyonRecess = -fissureT * fissureT * 0.13;
    const radScale = Math.max(0.68, plateLift + microChip + canyonRecess);

    x = ux * 0.58 * radScale;
    y = uy * 0.58 * radScale;
    z = uz * 0.58 * radScale;

    // Apply angular basalt cleavage cut planes (sharp broken slabs, never blobby!)
    let planeWear = 0;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const push = dot - pl.d;
        x -= pl.nx * push * 0.78;
        y -= pl.ny * push * 0.78;
        z -= pl.nz * push * 0.78;
        planeWear += push;
      }
    }

    pos.setXYZ(i, x * sx, y * sy, z * sz);

    // Cavity AO: recessed cracks and pinched undersides are occluded; raised plates are open
    const cavityAO = Math.max(0.18, Math.min(1.0, 0.88 - fissureT * 0.58 + (v.cellId - 0.5) * 0.18));
    const ashExposure = Math.max(0, Math.min(1, 0.25 + uy * 0.65 + (1.0 - fissureT) * 0.25 - planeWear * 0.4));
    rockMeta[i * 4] = fissureT;
    rockMeta[i * 4 + 1] = cavityAO;
    rockMeta[i * 4 + 2] = v.cellId;
    rockMeta[i * 4 + 3] = ashExposure;
  }

  geo.computeVertexNormals();
  geo.setAttribute('aRockMeta', new THREE.BufferAttribute(rockMeta, 4));
  applyBoxUvs(geo, 1.45);
  applyCreviceColors(geo, (x, y, z) => {
    const r = Math.hypot(x, y, z);
    const v = Math.max(0.28, Math.min(1.0, r * 1.45));
    return [v, v, v];
  });
  return geo;
}

/** Irregular shattered window glass / glowing obsidian shard. */
export function buildShardGeo(seed = 55): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const rng = makeRng(seed);
  shape.moveTo(0, 0.22);
  shape.lineTo(0.11 + rng() * 0.08, 0.04);
  shape.lineTo(0.06, -0.18 - rng() * 0.06);
  shape.lineTo(-0.08 - rng() * 0.06, -0.11);
  shape.lineTo(-0.12, 0.08);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.018, bevelEnabled: false });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

/** Procedural volcanic crust + glowing magma vein CanvasTexture set (zero 404s). */
export function createMagmaCrustTextures(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const emCanvas = document.createElement('canvas');
  emCanvas.width = size;
  emCanvas.height = size;
  const eCtx = emCanvas.getContext('2d')!;

  // Seamless tiled Voronoi obsidian plate sites (sharp tectonic crust instead of wavy zebra stripes)
  const siteRng = makeRng(4207);
  const siteCount = 26;
  const sx: number[] = [];
  const sy: number[] = [];
  for (let i = 0; i < siteCount; i++) {
    sx.push(siteRng());
    sy.push(siteRng());
  }

  const cImg = cCtx.createImageData(size, size);
  const eImg = eCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Domain-warp slightly so cracks jaggedly fracture rather than straight polygon lines
      const wu = u + (Math.sin(v * Math.PI * 6 + Math.cos(u * Math.PI * 4) * 1.4) * 0.022);
      const wv = v + (Math.cos(u * Math.PI * 6 + Math.sin(v * Math.PI * 4) * 1.4) * 0.022);

      let d1 = 9.0;
      let d2 = 9.0;
      for (let i = 0; i < siteCount; i++) {
        let dx = Math.abs(wu - sx[i]);
        let dy = Math.abs(wv - sy[i]);
        if (dx > 0.5) dx = 1.0 - dx;
        if (dy > 0.5) dy = 1.0 - dy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }

      // Edge distance (0 at tectonic fissure seam, larger in plate interior)
      const edge = d2 - d1;
      const micro = hash3(x * 0.19, y * 0.19, 2.1, 13);
      const fine = hash3(x * 0.52, y * 0.52, 5.7, 29);

      // Sharp blazing fissure + very faint warm rim on fractured obsidian edges
      const crackWidth = 0.017 + micro * 0.010;
      const crack = Math.pow(Math.max(0, 1.0 - edge / crackWidth), 2.1);
      const heatHalo = Math.pow(Math.max(0, 1.0 - edge / (crackWidth * 2.5)), 2.8) * 0.42;
      const plateShade = 10 + (d1 * 48) + micro * 16 + fine * 10;
      const scorchedPlate = Math.min(46, plateShade);

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, scorchedPlate + crack * 215 + heatHalo * 120);
      cImg.data[idx + 1] = Math.min(255, scorchedPlate * 0.90 + crack * 82 + heatHalo * 28);
      cImg.data[idx + 2] = Math.min(255, scorchedPlate * 0.92 + crack * 16 + heatHalo * 4);
      cImg.data[idx + 3] = 255;

      const glow = Math.min(1, crack * 1.15 + heatHalo * 0.35);
      eImg.data[idx] = Math.min(255, glow * 250);
      eImg.data[idx + 1] = Math.min(255, Math.pow(glow, 1.5) * 150);
      eImg.data[idx + 2] = Math.min(255, Math.pow(glow, 2.9) * 42);
      eImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  eCtx.putImageData(eImg, 0, 0);

  const map = new THREE.CanvasTexture(colCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

/** Procedural soot-charred ashlar stone masonry + bump CanvasTexture set for ruins & rubble. */
export function createCharredStoneTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;
  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  const rows = 6;
  const cols = 4;
  for (let y = 0; y < size; y++) {
    const ry = (y / size) * rows;
    const rowIdx = Math.floor(ry);
    const fy = ry - rowIdx;
    const xOffset = (rowIdx % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const rx = (x / size) * cols + xOffset;
      const colIdx = Math.floor(rx);
      const fx = rx - colIdx;

      const mortar = fy < 0.08 || fy > 0.92 || fx < 0.05 || fx > 0.95 ? 1.0 : 0.0;
      const blockTint = hash3(colIdx * 3.1, rowIdx * 5.7, 1, 17);
      const grain = hash3(x * 0.35, y * 0.35, 2, 31) * 0.65 + hash3(x * 0.11, y * 0.11, 3, 53) * 0.35;
      const soot = 0.45 + 0.55 * hash3(x * 0.04, y * 0.05, 4, 71);
      const lum = mortar > 0.5
        ? 18 + grain * 14
        : (42 + blockTint * 48 + grain * 28) * soot;

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, lum * 1.02);
      cImg.data[idx + 1] = Math.min(255, lum * 0.94);
      cImg.data[idx + 2] = Math.min(255, lum * 0.88);
      cImg.data[idx + 3] = 255;

      const bump = mortar > 0.5 ? 45 : 155 + (grain - 0.5) * 90 + (blockTint - 0.5) * 28;
      const bv = Math.max(0, Math.min(255, bump));
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  return { map, bumpMap };
}

/** Procedural cracked burnt charcoal timber grain + bump CanvasTexture set for fallen rafters & stumps. */
export function createCharredWoodTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;
  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const stripe = Math.sin((x / size) * 44.0 + hash3(x * 0.08, y * 0.06, 1, 19) * 3.8) * 0.5 + 0.5;
      const crossCrack = Math.abs(Math.sin((y / size) * 28.0 + hash3(x * 0.14, y * 0.14, 2, 43) * 2.5));
      const crackMask = crossCrack < 0.14 ? 0.35 : 1.0;
      const ember = crossCrack < 0.05 && stripe > 0.7 ? 1.0 : 0.0;
      const lum = (18 + stripe * 34) * crackMask;
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, lum * 1.15 + ember * 160);
      cImg.data[idx + 1] = Math.min(255, lum * 0.88 + ember * 42);
      cImg.data[idx + 2] = Math.min(255, lum * 0.72 + ember * 8);
      cImg.data[idx + 3] = 255;

      const bv = Math.max(0, Math.min(255, (60 + stripe * 155) * crackMask));
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

/**
 * Builds a composite hyperrealistic ruined shell replacing a destroyed cabin or chapel.
 * Features jagged broken masonry walls, tilted exposed charred rafters, collapsed roof beams,
 * rubble heaps, and a glowing ember bed at the floor.
 */
export function buildRuinedBuildingShell(
  width: number,
  depth: number,
  wallHeight: number,
  seed: number,
  stoneMat: THREE.Material,
  charWoodMat: THREE.Material,
  emberMat: THREE.Material
): { group: THREE.Group; disposables: THREE.BufferGeometry[] } {
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];
  const rng = makeRng(seed);

  // 1. Fractured perimeter stone wall stumps with deep foundation skirts so ruins NEVER float above craters
  const makeJaggedWall = (len: number, thickness: number, maxH: number): THREE.BufferGeometry => {
    const skirt = 2.2;
    const totalH = maxH + skirt;
    const segX = 14;
    const geo = new THREE.BoxGeometry(len, totalH, thickness, segX, 5, 1);
    geo.translate(0, maxH * 0.5 - skirt * 0.5, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const tx = (x / (len * 0.5) + 1) * 0.5;
      if (y > 0.15) {
        const topMask = Math.min(1, y / maxH);
        // Blown-out dip in the middle, taller jagged masonry piers at corners
        const cornerKeep = Math.pow(Math.abs(tx - 0.5) * 2, 1.4);
        const tooth = hash3(x * 1.6, 2, z * 1.6, seed + len) * 0.78;
        const targetTop = maxH * (0.22 + cornerKeep * 0.62) + tooth * 0.52;
        y = Math.min(y, targetTop);
        z += (hash3(x * 2, y * 2, z * 2, seed) - 0.5) * 0.16 * topMask;
      }
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    applyCreviceColors(geo, (_x, y) => {
      const s = y < 0 ? 0.34 : 0.42 + 0.38 * (1 - Math.min(1, y / maxH));
      return [s * 0.96, s * 0.91, s * 0.87];
    });
    disposables.push(geo);
    return geo;
  };

  const wFront = new THREE.Mesh(makeJaggedWall(width, 0.46, wallHeight * 0.72), stoneMat);
  wFront.position.set(0, 0, depth * 0.5 - 0.2);
  wFront.castShadow = true;
  wFront.receiveShadow = true;
  group.add(wFront);

  const wBack = new THREE.Mesh(makeJaggedWall(width, 0.46, wallHeight * 0.92), stoneMat);
  wBack.position.set(0, 0, -depth * 0.5 + 0.2);
  wBack.castShadow = true;
  wBack.receiveShadow = true;
  group.add(wBack);

  const wLeft = new THREE.Mesh(makeJaggedWall(depth, 0.46, wallHeight * 0.82), stoneMat);
  wLeft.rotation.y = Math.PI / 2;
  wLeft.position.set(-width * 0.5 + 0.2, 0, 0);
  wLeft.castShadow = true;
  wLeft.receiveShadow = true;
  group.add(wLeft);

  const wRight = new THREE.Mesh(makeJaggedWall(depth, 0.46, wallHeight * 0.65), stoneMat);
  wRight.rotation.y = Math.PI / 2;
  wRight.position.set(width * 0.5 - 0.2, 0, 0);
  wRight.castShadow = true;
  wRight.receiveShadow = true;
  group.add(wRight);

  // 2. Fallen charred roof rafters & splintered ridge beam leaning into the ruin
  const beamGeo = buildSplinteredTimberGeo(seed + 11);
  disposables.push(beamGeo);
  const rafterCount = 8;
  for (let i = 0; i < rafterCount; i++) {
    const m = new THREE.Mesh(beamGeo, charWoodMat);
    const sx = (depth * 0.45 + rng() * 1.4) / 1.75;
    m.scale.set(sx, 1.15, 1.05);
    const fx = (i / (rafterCount - 1) - 0.5) * width * 0.82;
    const leanSide = i % 2 === 0 ? 1 : -1;
    m.position.set(fx, 0.85 + rng() * 1.25, leanSide * (0.4 + rng() * depth * 0.16));
    m.rotation.set(leanSide * (0.42 + rng() * 0.38), (rng() - 0.5) * 0.35 + Math.PI / 2, (rng() - 0.5) * 0.28);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // 3. Collapsed fractured masonry rubble piles along the broken walls
  const stoneChunkGeo = buildFracturedStoneGeo(seed + 29);
  disposables.push(stoneChunkGeo);
  const rubbleCount = 24;
  for (let i = 0; i < rubbleCount; i++) {
    const m = new THREE.Mesh(stoneChunkGeo, stoneMat);
    const a = rng() * Math.PI * 2;
    const rx = Math.cos(a) * (width * 0.3 + rng() * width * 0.28);
    const rz = Math.sin(a) * (depth * 0.3 + rng() * depth * 0.28);
    const sc = 0.75 + rng() * 1.55;
    m.scale.set(sc, sc * (0.65 + rng() * 0.6), sc);
    m.position.set(rx, sc * 0.22, rz);
    m.rotation.set(rng() * 3.1, rng() * 3.1, rng() * 3.1);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // 4. Glowing charred floor ember bed visible inside the collapsed building
  const emberGeo = new THREE.CircleGeometry(Math.min(width, depth) * 0.48, 18);
  emberGeo.rotateX(-Math.PI / 2);
  disposables.push(emberGeo);
  const emberBed = new THREE.Mesh(emberGeo, emberMat);
  emberBed.position.y = 0.08;
  group.add(emberBed);

  return { group, disposables };
}
