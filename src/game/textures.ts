import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface TextureLibrary {
  soil: PbrTextureSet;
  gravel: PbrTextureSet;
  stone: PbrTextureSet;
  wood: PbrTextureSet;
  rustMetal: PbrTextureSet;
  bark: PbrTextureSet;
  flesh: PbrTextureSet;
  fern: THREE.CanvasTexture;
  pineBranch: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  fogCloud: THREE.CanvasTexture;
  spark: THREE.CanvasTexture;
  lanternGlow: THREE.CanvasTexture;
  splashRing: THREE.CanvasTexture;
  treeBase: THREE.CanvasTexture;
  parkaFabric: PbrTextureSet;
  leather: PbrTextureSet;
  cargoFabric: PbrTextureSet;
  canvasPack: PbrTextureSet;
  woolKnit: PbrTextureSet;
  interiorPlanks: PbrTextureSet;
  logWall: PbrTextureSet;
  wovenRug: PbrTextureSet;
  agedPlaster: PbrTextureSet;
  dispose: () => void;
}

function periodicHash(ix: number, iy: number, period: number, seed: number): number {
  let px = ix % period;
  if (px < 0) px += period;
  let py = iy % period;
  if (py < 0) py += period;
  let h = (Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul((seed * 17) | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) * 2.3283064365386963e-10;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = periodicHash(ix, iy, period, seed);
  const b = periodicHash(ix + 1, iy, period, seed);
  const c = periodicHash(ix, iy + 1, period, seed);
  const d = periodicHash(ix + 1, iy + 1, period, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(u, v, p, seed + i * 19.3);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function configureTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeat = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = anisotropy;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Converts a scalar heightfield [0..1] into a crisp tangent-space normal map canvas via Sobel filter */
function buildNormalCanvas(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y === 0 ? size - 1 : y - 1) * size;
    const yc = y * size;
    const yp = (y === size - 1 ? 0 : y + 1) * size;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;
      const tl = height[ym + xm];
      const t = height[ym + x];
      const tr = height[ym + xp];
      const l = height[yc + xm];
      const r = height[yc + xp];
      const bl = height[yp + xm];
      const b = height[yp + x];
      const br = height[yp + xp];

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);
      const nx = -dX * strength;
      const ny = -dY * strength;
      const invLen = 1 / Math.hypot(nx, ny, 1);

      const idx = (yc + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function makeSet(
  size: number,
  anisotropy: number,
  normalStrength: number,
  repeat: number,
  pixelFn: (u: number, v: number) => {
    r: number;
    g: number;
    b: number;
    rough: number;
    h: number;
  },
  overlayFn?: (ctxC: CanvasRenderingContext2D, ctxR: CanvasRenderingContext2D, heights: Float32Array, size: number) => void
): PbrTextureSet {
  const cColor = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cColor.width = cRough.width = size;
  cColor.height = cRough.height = size;
  const ctxC = cColor.getContext('2d')!;
  const ctxR = cRough.getContext('2d')!;
  const imgC = ctxC.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const p = pixelFn(u, v);
      const i = y * size + x;
      const idx = i * 4;
      imgC.data[idx] = Math.max(0, Math.min(255, Math.round(p.r)));
      imgC.data[idx + 1] = Math.max(0, Math.min(255, Math.round(p.g)));
      imgC.data[idx + 2] = Math.max(0, Math.min(255, Math.round(p.b)));
      imgC.data[idx + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(p.rough * 255)));
      imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
      imgR.data[idx + 3] = 255;

      heights[i] = p.h;
    }
  }
  ctxC.putImageData(imgC, 0, 0);
  ctxR.putImageData(imgR, 0, 0);

  if (overlayFn) {
    overlayFn(ctxC, ctxR, heights, size);
  }

  const cNorm = buildNormalCanvas(heights, size, normalStrength);

  return {
    map: configureTex(cColor, true, anisotropy, repeat),
    normalMap: configureTex(cNorm, false, anisotropy, repeat),
    roughnessMap: configureTex(cRough, false, anisotropy, repeat),
  };
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function drawWrappedLine(
  ctx: CanvasRenderingContext2D,
  size: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) {
  const minX = x1 < x2 ? x1 : x2;
  const maxX = x1 > x2 ? x1 : x2;
  const minY = y1 < y2 ? y1 : y2;
  const maxY = y1 > y2 ? y1 : y2;
  const pad = 4;
  for (let ox = -size; ox <= size; ox += size) {
    if (maxX + ox < -pad || minX + ox > size + pad) continue;
    for (let oy = -size; oy <= size; oy += size) {
      if (maxY + oy < -pad || minY + oy > size + pad) continue;
      ctx.beginPath();
      ctx.moveTo(x1 + ox, y1 + oy);
      ctx.lineTo(x2 + ox, y2 + oy);
      ctx.stroke();
    }
  }
}

function pushWrappedSegment(
  ctx: CanvasRenderingContext2D,
  size: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) {
  const minX = x1 < x2 ? x1 : x2;
  const maxX = x1 > x2 ? x1 : x2;
  const minY = y1 < y2 ? y1 : y2;
  const maxY = y1 > y2 ? y1 : y2;
  const pad = 4;
  for (let ox = -size; ox <= size; ox += size) {
    if (maxX + ox < -pad || minX + ox > size + pad) continue;
    for (let oy = -size; oy <= size; oy += size) {
      if (maxY + oy < -pad || minY + oy > size + pad) continue;
      ctx.moveTo(x1 + ox, y1 + oy);
      ctx.lineTo(x2 + ox, y2 + oy);
    }
  }
}

export function createTextureLibrary(renderer: THREE.WebGLRenderer, isSoftwareGl: boolean): TextureLibrary {
  const maxAniso = isSoftwareGl ? 1 : Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const texSize = isSoftwareGl ? 256 : 512;
  const subSize = isSoftwareGl ? 128 : 256;

  // 1. Razor-sharp close-up forest floor: dark humus, moss cushions, crisp pine needles, pebbles & leaf litter
  const soil = makeSet(
    texSize,
    maxAniso,
    2.2,
    1,
    (u, v) => {
      const n1 = periodicFbm(u, v, 6, 4, 1);
      const n2 = periodicFbm(u, v, 16, 3, 7);
      const grit = periodicNoise(u, v, 64, 17);
      const micro = periodicNoise(u, v, 112, 31);
      const moss = clamp01((n1 - 0.56) * 3.4);
      const pebble = Math.pow(periodicNoise(u, v, 36, 21), 5);
      const r = 22 + n1 * 20 - moss * 7 + grit * 14 + micro * 9 + pebble * 26;
      const g = 19 + n1 * 18 + moss * 15 + grit * 12 + micro * 8 + pebble * 24;
      const b = 15 + n1 * 11 + moss * 2 + grit * 9 + micro * 6 + pebble * 20;
      const rough = clamp01(0.95 - moss * 0.02 - grit * 0.04 - pebble * 0.14);
      const h = clamp01(n1 * 0.34 + n2 * 0.24 + grit * 0.18 + micro * 0.10 + pebble * 0.28);
      return { r, g, b, rough, h };
    },
    (ctxC, ctxR, heights, size) => {
      // Dense crisp fallen pine needles crisscrossing in damp dark umber/russet/olive (batched by tone)
      const needleCount = Math.round(size * 5.2);
      const needleLw = Math.max(1, size * 0.0032);
      const tones = [
        'rgba(64,40,22,0.82)',
        'rgba(40,28,16,0.86)',
        'rgba(78,52,28,0.68)',
        'rgba(32,36,22,0.64)',
      ];
      const buckets: number[][] = [[], [], [], []];
      ctxR.strokeStyle = 'rgba(180,180,180,0.52)';
      ctxR.lineWidth = needleLw;
      ctxR.beginPath();
      for (let i = 0; i < needleCount; i++) {
        const s1 = Math.sin(i * 12.9898 + 1.2) * 43758.5453;
        const s2 = Math.sin(i * 78.233 + 3.7) * 43758.5453;
        const s3 = Math.sin(i * 39.425 + 5.1) * 43758.5453;
        const rx = (s1 - Math.floor(s1)) * size;
        const ry = (s2 - Math.floor(s2)) * size;
        const ang = (s3 - Math.floor(s3)) * Math.PI * 2;
        const len = (0.032 + (i % 6) * 0.008) * size;
        const x2 = rx + Math.cos(ang) * len;
        const y2 = ry + Math.sin(ang) * len;
        buckets[i & 3].push(rx, ry, x2, y2);
        pushWrappedSegment(ctxR, size, rx, ry, x2, y2);

        const px = ((Math.floor(rx) % size) + size) % size;
        const py = ((Math.floor(ry) % size) + size) % size;
        heights[py * size + px] = Math.min(1, heights[py * size + px] + 0.18);
      }
      ctxR.stroke();
      ctxC.lineWidth = needleLw;
      for (let b = 0; b < 4; b++) {
        const segs = buckets[b];
        ctxC.strokeStyle = tones[b];
        ctxC.beginPath();
        for (let j = 0; j < segs.length; j += 4) {
          pushWrappedSegment(ctxC, size, segs[j], segs[j + 1], segs[j + 2], segs[j + 3]);
        }
        ctxC.stroke();
      }

      // Scattered crisp angular stones/pebbles & decayed twigs embedded in humus
      const twigCount = Math.round(size * 0.16);
      for (let i = 0; i < twigCount; i++) {
        const s1 = Math.sin(i * 45.12 + 8.3) * 43758.5453;
        const s2 = Math.sin(i * 91.77 + 2.1) * 43758.5453;
        const rx = (s1 - Math.floor(s1)) * size;
        const ry = (s2 - Math.floor(s2)) * size;
        const ang = i * 2.13;
        const len = (0.065 + (i % 5) * 0.015) * size;
        ctxC.strokeStyle = i % 2 === 0 ? 'rgba(34,24,17,0.92)' : 'rgba(50,36,24,0.88)';
        ctxC.lineWidth = Math.max(1.8, size * 0.0065);
        drawWrappedLine(ctxC, size, rx, ry, rx + Math.cos(ang) * len, ry + Math.sin(ang) * len);
      }

      const leafCount = Math.round(size * 0.45);
      for (let i = 0; i < leafCount; i++) {
        const lx = ((i * 73.13 + 0.11) % 1) * size;
        const ly = ((i * 39.71 + 0.23) % 1) * size;
        const rad = (0.01 + (i % 5) * 0.004) * size;
        const ang = i * 1.9;
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            const px = lx + ox;
            const py = ly + oy;
            if (px < -rad * 2 || px > size + rad * 2 || py < -rad * 2 || py > size + rad * 2) continue;
            ctxC.save();
            ctxC.translate(px, py);
            ctxC.rotate(ang);
            ctxC.fillStyle = i % 3 === 0 ? 'rgba(58,34,19,0.78)' : i % 3 === 1 ? 'rgba(42,29,18,0.76)' : 'rgba(34,38,24,0.68)';
            ctxC.beginPath();
            ctxC.ellipse(0, 0, rad, rad * 0.52, 0, 0, Math.PI * 2);
            ctxC.fill();
            ctxC.restore();
          }
        }
      }
    }
  );

  // 2. Ultra-crisp matte damp angular gravel & dark packed forest-trail aggregate
  const gravel = makeSet(
    texSize,
    maxAniso,
    2.45,
    1,
    (u, v) => {
      const base = periodicFbm(u, v, 8, 4, 3);
      const med = periodicFbm(u, v, 20, 3, 27);
      const fine = periodicNoise(u, v, 72, 15);
      const stoneA = Math.pow(periodicNoise(u, v, 40, 9), 2.3);
      const stoneB = Math.pow(periodicNoise(u + 0.13, v - 0.21, 64, 47), 2.6);
      const sharp = Math.max(stoneA, stoneB * 0.88);
      const shade = 25 + base * 15 + med * 14 + sharp * 44 + fine * 14;
      const r = shade * 1.03;
      const g = shade * 0.99;
      const b = shade * 0.92;
      // Keep crushed stones realistic satin-matte (0.64..0.92) — only standing water turns mirror-smooth!
      const rough = clamp01(0.92 - sharp * 0.20 - (1 - base) * 0.06);
      const h = clamp01(sharp * 0.62 + med * 0.18 + base * 0.10 + fine * 0.10);
      return { r, g, b, rough, h };
    },
    (ctxC, ctxR, heights, size) => {
      // Paint crisp dark wet slate/flint angular pebbles so close-up ground NEVER looks like blurry mud
      const count = Math.round(size * 2.1);
      for (let i = 0; i < count; i++) {
        const s1 = Math.sin(i * 19.37 + 0.5) * 43758.5453;
        const s2 = Math.sin(i * 63.91 + 4.2) * 43758.5453;
        const s3 = Math.sin(i * 29.13 + 7.1) * 43758.5453;
        const lx = (s1 - Math.floor(s1)) * size;
        const ly = (s2 - Math.floor(s2)) * size;
        const rad = (0.004 + (s3 - Math.floor(s3)) * 0.011) * size;
        const shade = Math.round(28 + (i % 7) * 9);
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            const px = lx + ox;
            const py = ly + oy;
            if (px < -rad * 2 || px > size + rad * 2 || py < -rad * 2 || py > size + rad * 2) continue;
            // Subtle dark AO crevice under pebble
            ctxC.fillStyle = 'rgba(8,8,8,0.6)';
            ctxC.beginPath();
            ctxC.ellipse(px + rad * 0.15, py + rad * 0.18, rad * 1.15, rad * 0.88, i * 1.3, 0, Math.PI * 2);
            ctxC.fill();
            // Wet pebble cap
            ctxC.fillStyle = `rgb(${shade + 4},${shade + 2},${shade})`;
            ctxC.beginPath();
            ctxC.ellipse(px, py, rad, rad * (0.64 + (i % 3) * 0.12), i * 1.3, 0, Math.PI * 2);
            ctxC.fill();
            // Slightly smoother roughness on pebble stone surface
            ctxR.fillStyle = 'rgba(130,130,130,0.72)';
            ctxR.beginPath();
            ctxR.ellipse(px, py, rad * 0.9, rad * 0.72, i * 1.3, 0, Math.PI * 2);
            ctxR.fill();
          }
        }
        const hx = ((Math.floor(lx) % size) + size) % size;
        const hy = ((Math.floor(ly) % size) + size) % size;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ix = (hx + dx + size) % size;
            const iy = (hy + dy + size) % size;
            heights[iy * size + ix] = Math.min(1, heights[iy * size + ix] + (dx === 0 && dy === 0 ? 0.34 : 0.16));
          }
        }
      }
    }
  );

  // 3. Weathered cracked Gothic ashlar masonry with rain-streak staining & mortar lichen
  const stone = makeSet(
    texSize,
    maxAniso,
    5.4,
    1,
    (u, v) => {
      const rows = 7;
      const cols = 4;
      const warp = (periodicFbm(u, v, 8, 2, 41) - 0.5) * 0.032;
      const ry = (v + warp) * rows;
      const rowIdx = Math.floor(ry);
      const fy = ry - rowIdx;
      const rx = (u + warp * 0.7 + (rowIdx % 2 === 0 ? 0 : 0.45 / cols)) * cols;
      const fx = rx - Math.floor(rx);

      const mortarY = Math.min(fy, 1 - fy) < 0.056;
      const mortarX = Math.min(fx, 1 - fx) < 0.032;
      const isMortar = mortarX || mortarY;

      const brickTint = periodicHash(Math.floor(rx), rowIdx, 12, 5);
      const grain = periodicFbm(u, v, 16, 4, 33);
      const microSpeck = periodicNoise(u, v, 64, 88);
      const moss = clamp01((periodicFbm(u, v, 5, 3, 55) - 0.58) * 3.0);
      // Vertical rain-drip dark streaks running down masonry
      const streak = clamp01((periodicFbm(u * 3.2, v * 0.55, 6, 3, 66) - 0.44) * 2.2);

      if (isMortar) {
        return {
          r: 18 + grain * 9,
          g: 21 + grain * 10 + moss * 7,
          b: 20 + grain * 8,
          rough: 0.96,
          h: 0.06 + grain * 0.06,
        };
      }

      const bevel = Math.min(1, Math.min(fy, 1 - fy) / 0.14, Math.min(fx, 1 - fx) / 0.08);
      const chip = periodicFbm(u * 2, v * 2, 18, 2, 109) > 0.78 ? -12 : 0;
      const base = (52 + brickTint * 32 + grain * 22 + microSpeck * 10 + chip) * (1 - streak * 0.36);
      const r = base * (1 - moss * 0.42) + moss * 24;
      const g = base * (1 - moss * 0.25) + moss * 33;
      const b = base * 1.03 * (1 - moss * 0.46) + moss * 19;
      // Wet rain streaks noticeably slicker than dry porous stone faces
      const rough = clamp01(0.88 - streak * 0.42 - grain * 0.1);
      const h = clamp01(0.26 + bevel * 0.5 + grain * 0.18 + microSpeck * 0.06);
      return { r, g, b, rough, h };
    }
  );

  // 4. Aged damp timber planks with deep wood grain, rain darkening & subtle plank seams
  const wood = makeSet(texSize, maxAniso, 4.2, 1, (u, v) => {
    const planks = 5;
    const py = v * planks;
    const pid = Math.floor(py);
    const fy = py - pid;
    const seam = Math.min(fy, 1 - fy) < 0.032;
    const warp = periodicFbm(u * 0.5, v * 2.0, 6, 3, 71) * 0.085;
    const ring = Math.sin((v * 44 + pid * 1.9 + warp * 28) * Math.PI) * 0.5 + 0.5;
    const fiber = periodicFbm(u * 1.4, v * 7, 12, 3, 79);
    const tint = periodicHash(pid, 1, 16, 14);
    const rot = clamp01((periodicFbm(u, v, 5, 3, 83) - 0.55) * 3.0);

    if (seam) {
      return { r: 10, g: 8, b: 6, rough: 0.96, h: 0.03 };
    }
    const base = (40 + tint * 22 + ring * 18 + fiber * 15) * (1 - rot * 0.36);
    const r = base * 1.09;
    const g = base * 0.84;
    const b = base * 0.64;
    const rough = clamp01(0.76 - ring * 0.14 - rot * 0.24);
    const h = clamp01(0.32 + ring * 0.3 + fiber * 0.24);
    return { r, g, b, rough, h };
  });

  // 5. Pitted rusted dark forged iron with exposed rain-glinting steel
  const rustMetal = makeSet(texSize, maxAniso, 3.8, 1, (u, v) => {
    const rustMask = clamp01((periodicFbm(u, v, 6, 4, 91) - 0.45) * 3.1);
    const pit = periodicFbm(u, v, 18, 3, 97);
    const streak = periodicFbm(u * 2.4, v * 0.45, 8, 2, 101);
    const mR = 52 + pit * 22;
    const mG = 57 + pit * 22;
    const mB = 65 + pit * 26;
    const oR = 86 + streak * 26;
    const oG = 40 + streak * 16;
    const oB = 22 + pit * 9;
    const r = mR + (oR - mR) * rustMask;
    const g = mG + (oG - mG) * rustMask;
    const b = mB + (oB - mB) * rustMask;
    const rough = clamp01(0.28 + rustMask * 0.56 + pit * 0.1);
    const h = clamp01(0.55 - rustMask * 0.24 + pit * 0.35);
    return { r, g, b, rough, h };
  });

  // 6. Ancient deeply fissured pine bark with scaly ridges & damp green moss crevices
  const bark = makeSet(texSize, maxAniso, 6.0, 1, (u, v) => {
    const warp = periodicFbm(u * 1.4, v * 0.4, 6, 3, 107) * 0.22;
    const ridge = periodicFbm((u + warp) * 2.6, v * 0.65, 8, 4, 111);
    const crack = Math.pow(Math.abs(Math.sin(((u + warp * 0.6) * 18 + ridge * 2.4) * Math.PI)), 0.42);
    const plate = periodicNoise(u * 2.0, v * 4.5, 16, 123);
    const lichen = clamp01((periodicFbm(u, v, 7, 3, 127) - 0.68) * 4.2);
    const base = 24 + crack * 28 + ridge * 14 + plate * 9;
    const r = base * 1.06 * (1 - lichen * 0.35) + lichen * 34;
    const g = base * 0.85 * (1 - lichen * 0.2) + lichen * 48;
    const b = base * 0.70 * (1 - lichen * 0.25) + lichen * 32;
    const rough = clamp01(0.92 - crack * 0.18);
    const h = clamp01(crack * 0.68 + ridge * 0.2 + plate * 0.12);
    return { r, g, b, rough, h };
  });

  // 7. Pale veined wet skin/bone for horror entities
  const flesh = makeSet(subSize, maxAniso, 3.2, 1, (u, v) => {
    const base = periodicFbm(u, v, 6, 4, 131);
    const veinN = Math.abs(periodicFbm(u, v, 10, 3, 139) - 0.5);
    const vein = clamp01(1 - veinN * 14);
    const r = 138 + base * 34 - vein * 48;
    const g = 132 + base * 32 - vein * 62;
    const b = 128 + base * 30 - vein * 50;
    const rough = clamp01(0.42 - base * 0.18 + vein * 0.12);
    const h = clamp01(0.5 + base * 0.3 + vein * 0.16);
    return { r, g, b, rough, h };
  });

  // 8. Detailed botanical fern frond with midrib vein & fine sub-serrated pinnae
  const cFern = document.createElement('canvas');
  cFern.width = 256;
  cFern.height = 256;
  const ctxFe = cFern.getContext('2d')!;
  ctxFe.clearRect(0, 0, 256, 256);
  ctxFe.strokeStyle = '#1e3020';
  ctxFe.lineWidth = 4;
  ctxFe.beginPath();
  ctxFe.moveTo(128, 252);
  ctxFe.quadraticCurveTo(132, 128, 128, 14);
  ctxFe.stroke();
  for (let i = 0; i < 15; i++) {
    const t = i / 14;
    const y = 232 - t * 204;
    const span = (1 - t * 0.8) * 102 * (0.62 + Math.sin(t * Math.PI) * 0.44);
    for (const dir of [-1, 1]) {
      const g = Math.round(52 + t * 26);
      const r = Math.round(28 + t * 14);
      const b = Math.round(30 + t * 12);
      ctxFe.fillStyle = `rgb(${r},${g},${b})`;
      ctxFe.beginPath();
      ctxFe.moveTo(128, y + 4);
      ctxFe.quadraticCurveTo(128 + dir * span * 0.45, y - 13, 128 + dir * span, y - 5);
      ctxFe.quadraticCurveTo(128 + dir * span * 0.55, y + 7, 128, y + 9);
      ctxFe.closePath();
      ctxFe.fill();
      // Fine central vein highlight per pinna
      ctxFe.strokeStyle = `rgba(${r + 22},${g + 28},${b + 18},0.55)`;
      ctxFe.lineWidth = 1;
      ctxFe.beginPath();
      ctxFe.moveTo(128, y + 6);
      ctxFe.lineTo(128 + dir * span * 0.85, y - 3);
      ctxFe.stroke();
    }
  }
  const fern = new THREE.CanvasTexture(cFern);
  fern.colorSpace = THREE.SRGBColorSpace;
  fern.anisotropy = maxAniso;

  // 9. Crisp feathery boreal spruce/pine bough frond (high needle density, serrated ragged silhouettes — NO solid green tarp!)
  const cPine = document.createElement('canvas');
  cPine.width = 512;
  cPine.height = 512;
  const ctxPi = cPine.getContext('2d')!;
  ctxPi.clearRect(0, 0, 512, 512);

  // Single centered radiating bough: bottom (y=506) attaches to trunk -> fans out to feathered tip (y=18)
  const stemBaseX = 256;
  const stemBaseY = 506;
  const stemTipX = 256;
  const stemTipY = 18;

  // Dense secondary woody lateral shoots + rich overlapping individual needle clusters (airy sky gaps preserved!)
  const pairs = 19;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1); // 0 = thick inner trunk base, 1 = delicate outer tip
    const by = stemBaseY - t * (stemBaseY - stemTipY - 22);
    const widthEnvelope = Math.sin(Math.pow(t, 0.68) * Math.PI * 0.94) * 0.90 + (1 - t) * 0.30;
    const span = widthEnvelope * 234;

    for (const side of [-1, 1]) {
      const asym = 0.84 + Math.sin(i * 2.7 + side * 1.6) * 0.22;
      const tx = stemBaseX + side * span * asym;
      const ty = by - (34 + t * 44) + Math.cos(i * 3.1 + side) * 14;

      // Woody secondary branch shoot
      ctxPi.strokeStyle = 'rgba(38, 25, 17, 1.0)';
      ctxPi.lineWidth = Math.max(2.0, (1 - t * 0.62) * 7.2);
      ctxPi.beginPath();
      ctxPi.moveTo(stemBaseX, by);
      ctxPi.quadraticCurveTo(stemBaseX + side * span * 0.46, by - 12, tx, ty);
      ctxPi.stroke();

      // Tertiary feathery evergreen shoots branching off every lateral limb
      const needleClusters = Math.round(32 - t * 8);
      for (let k = 0; k < needleClusters; k++) {
        const nt = k / Math.max(1, needleClusters - 1);
        const qx = stemBaseX + (tx - stemBaseX) * nt;
        const qy = by + (ty - by) * nt - Math.sin(nt * Math.PI) * 9;
        const dirA = Math.atan2(ty - by, tx - stemBaseX);

        for (const ns of [-1, 1]) {
          // Layered short inner + longer outer pine needles for realistic dark shaggy conifer silhouette
          const jitter = ((k * 17 + i * 11 + (ns > 0 ? 3 : 0)) % 24);
          const nLen = (24 + jitter) * (1 - nt * 0.28) * (0.8 + t * 0.18);
          const nAng = dirA + ns * (0.48 + ((k * 5 + i) % 8) * 0.09);
          const shade = t * 0.44 + nt * 0.56;
          const darkVar = ((k + i) % 3 === 0) ? 0.72 : 1.0;
          const rC = Math.round((10 + shade * 20) * darkVar);
          const gC = Math.round((20 + shade * 38) * darkVar);
          const bC = Math.round((15 + shade * 26) * darkVar);
          ctxPi.strokeStyle = `rgba(${rC},${gC},${bC},1.0)`;
          ctxPi.lineWidth = (k % 2 === 0 ? 4.2 : 3.2);
          ctxPi.lineCap = 'round';
          ctxPi.beginPath();
          ctxPi.moveTo(qx, qy);
          ctxPi.lineTo(qx + Math.cos(nAng) * nLen, qy + Math.sin(nAng) * nLen);
          ctxPi.stroke();
        }
      }
    }
  }

  // Main woody central bough stem (tapered base -> tip)
  ctxPi.strokeStyle = '#241710';
  ctxPi.lineWidth = 11;
  ctxPi.beginPath();
  ctxPi.moveTo(stemBaseX, stemBaseY);
  ctxPi.quadraticCurveTo(stemBaseX + 3, 275, stemTipX, stemTipY + 18);
  ctxPi.stroke();

  // Feathered terminal evergreen needle crown at tip
  for (let j = -14; j <= 14; j++) {
    const a = -Math.PI * 0.5 + j * 0.095;
    const len = 34 + (Math.abs(j) % 4) * 10;
    ctxPi.strokeStyle = j % 2 === 0 ? '#203d2c' : '#13261b';
    ctxPi.lineWidth = 3.6;
    ctxPi.beginPath();
    ctxPi.moveTo(stemTipX, stemTipY + 34);
    ctxPi.lineTo(stemTipX + Math.cos(a) * len, stemTipY + 34 + Math.sin(a) * len);
    ctxPi.stroke();
  }

  const pineBranch = new THREE.CanvasTexture(cPine);
  pineBranch.wrapS = THREE.ClampToEdgeWrapping;
  pineBranch.wrapT = THREE.ClampToEdgeWrapping;
  pineBranch.colorSpace = THREE.SRGBColorSpace;
  pineBranch.anisotropy = maxAniso;

  // Soft radial contact shadow decal
  const cShadow = document.createElement('canvas');
  cShadow.width = cShadow.height = 128;
  const ctxS = cShadow.getContext('2d')!;
  const gradS = ctxS.createRadialGradient(64, 64, 6, 64, 64, 62);
  gradS.addColorStop(0, 'rgba(0, 0, 0, 0.8)');
  gradS.addColorStop(0.55, 'rgba(0, 0, 0, 0.36)');
  gradS.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctxS.fillStyle = gradS;
  ctxS.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(cShadow);

  // Drifting low ground mist puff texture (dark moody steel-blue to blend seamlessly)
  const cFog = document.createElement('canvas');
  cFog.width = cFog.height = 256;
  const ctxF = cFog.getContext('2d')!;
  ctxF.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 14; i++) {
    const px = 128 + Math.sin(i * 2.4) * 42;
    const py = 128 + Math.cos(i * 3.1) * 36;
    const rad = 48 + (i % 4) * 20;
    const g = ctxF.createRadialGradient(px, py, 4, px, py, rad);
    g.addColorStop(0, 'rgba(48, 66, 92, 0.13)');
    g.addColorStop(0.55, 'rgba(26, 38, 56, 0.06)');
    g.addColorStop(1, 'rgba(18, 26, 40, 0)');
    ctxF.fillStyle = g;
    ctxF.beginPath();
    ctxF.arc(px, py, rad, 0, Math.PI * 2);
    ctxF.fill();
  }
  const fogCloud = new THREE.CanvasTexture(cFog);

  // Soft glowing spark/spore sprite
  const cSpark = document.createElement('canvas');
  cSpark.width = cSpark.height = 64;
  const ctxSp = cSpark.getContext('2d')!;
  const gradSp = ctxSp.createRadialGradient(32, 32, 1, 32, 32, 30);
  gradSp.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradSp.addColorStop(0.32, 'rgba(255, 232, 190, 0.65)');
  gradSp.addColorStop(1, 'rgba(255, 180, 100, 0)');
  ctxSp.fillStyle = gradSp;
  ctxSp.fillRect(0, 0, 64, 64);
  const spark = new THREE.CanvasTexture(cSpark);

  // Soft warm amber volumetric lantern mist corona halo
  const cGlow = document.createElement('canvas');
  cGlow.width = cGlow.height = 128;
  const ctxGl = cGlow.getContext('2d')!;
  const gradGl = ctxGl.createRadialGradient(64, 64, 2, 64, 64, 62);
  gradGl.addColorStop(0, 'rgba(255, 238, 195, 0.92)');
  gradGl.addColorStop(0.2, 'rgba(255, 174, 86, 0.42)');
  gradGl.addColorStop(0.5, 'rgba(220, 118, 42, 0.14)');
  gradGl.addColorStop(1, 'rgba(180, 80, 20, 0)');
  ctxGl.fillStyle = gradGl;
  ctxGl.fillRect(0, 0, 128, 128);
  const lanternGlow = new THREE.CanvasTexture(cGlow);

  // Delicate upward-fanning micro water crown splash spray (replaces floating white donut rings!)
  const cSplash = document.createElement('canvas');
  cSplash.width = cSplash.height = 128;
  const ctxSpl = cSplash.getContext('2d')!;
  ctxSpl.clearRect(0, 0, 128, 128);
  // Subtle base mist puff right where droplet impacts surface
  const baseGrad = ctxSpl.createRadialGradient(64, 118, 2, 64, 118, 34);
  baseGrad.addColorStop(0, 'rgba(205, 222, 242, 0.34)');
  baseGrad.addColorStop(1, 'rgba(170, 195, 225, 0)');
  ctxSpl.fillStyle = baseGrad;
  ctxSpl.fillRect(0, 74, 128, 54);
  // 7 delicate outward-arcing water spray jets/droplets
  for (let i = -3; i <= 3; i++) {
    const ang = -Math.PI * 0.5 + i * 0.24;
    const len = 36 + (3 - Math.abs(i)) * 12;
    const ex = 64 + Math.cos(ang) * len;
    const ey = 116 + Math.sin(ang) * len;
    const lg = ctxSpl.createLinearGradient(64, 116, ex, ey);
    lg.addColorStop(0, 'rgba(195, 215, 238, 0.42)');
    lg.addColorStop(0.6, 'rgba(218, 232, 248, 0.55)');
    lg.addColorStop(1, 'rgba(218, 232, 248, 0)');
    ctxSpl.strokeStyle = lg;
    ctxSpl.lineWidth = i === 0 ? 2.4 : 1.7;
    ctxSpl.beginPath();
    ctxSpl.moveTo(64 + i * 3.5, 118);
    ctxSpl.quadraticCurveTo(64 + i * 11, 118 - len * 0.55, ex, ey);
    ctxSpl.stroke();
    // Tiny flying droplet bead near tip
    ctxSpl.fillStyle = 'rgba(235, 244, 255, 0.72)';
    ctxSpl.beginPath();
    ctxSpl.arc(ex, ey - 2, 2.0, 0, Math.PI * 2);
    ctxSpl.fill();
  }
  const splashRing = new THREE.CanvasTexture(cSplash);

  // Soft radial dark wet humus + fallen pine-needle AO mat hugging every tree base
  const cBase = document.createElement('canvas');
  cBase.width = cBase.height = 256;
  const ctxB = cBase.getContext('2d')!;
  ctxB.clearRect(0, 0, 256, 256);
  const gBase = ctxB.createRadialGradient(128, 128, 14, 128, 128, 122);
  gBase.addColorStop(0, 'rgba(10, 8, 6, 0.88)');
  gBase.addColorStop(0.38, 'rgba(22, 16, 10, 0.62)');
  gBase.addColorStop(0.72, 'rgba(28, 21, 13, 0.24)');
  gBase.addColorStop(1, 'rgba(28, 21, 13, 0)');
  ctxB.fillStyle = gBase;
  ctxB.fillRect(0, 0, 256, 256);
  // Radial fallen pine needles radiating around the roots
  for (let i = 0; i < 320; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 18 + Math.sqrt((i + 0.5) / 320) * 96;
    const x1 = 128 + Math.cos(a) * r;
    const y1 = 128 + Math.sin(a) * r;
    const na = a + Math.sin(i * 1.9) * 0.9;
    const len = 8 + (i % 6) * 2;
    ctxB.strokeStyle = i % 3 === 0 ? 'rgba(54, 34, 19, 0.65)' : 'rgba(30, 38, 22, 0.55)';
    ctxB.lineWidth = 1.6;
    ctxB.beginPath();
    ctxB.moveTo(x1, y1);
    ctxB.lineTo(x1 + Math.cos(na) * len, y1 + Math.sin(na) * len);
    ctxB.stroke();
  }
  const treeBase = new THREE.CanvasTexture(cBase);
  treeBase.colorSpace = THREE.SRGBColorSpace;

  // 10. Protagonist wet waxed forest-olive canvas storm parka (authentic woven twill + rain-darkened patches + seam detail)
  const parkaFabric = makeSet(
    subSize,
    maxAniso,
    1.5,
    2,
    (u, v) => {
      const fbm = periodicFbm(u, v, 6, 3, 51);
      const weaveX = Math.sin(u * Math.PI * 52) * 0.5 + 0.5;
      const weaveY = Math.sin(v * Math.PI * 52) * 0.5 + 0.5;
      const microTwill = Math.sin((u * 1.0 + v * 1.0) * Math.PI * 42) * 0.5 + 0.5;
      const rainBead = Math.pow(periodicNoise(u, v, 24, 83), 7.0);
      const wetPatch = clamp01((fbm - 0.34) * 1.9);
      const dark = 1 - wetPatch * 0.24;
      const r = (62 + fbm * 22 + microTwill * 4 + weaveX * 2) * dark;
      const g = (78 + fbm * 28 + microTwill * 5 + weaveY * 3) * dark;
      const b = (65 + fbm * 21 + microTwill * 4 + weaveX * 2) * dark;
      const rough = clamp01(0.80 - wetPatch * 0.20 - rainBead * 0.28);
      const h = clamp01(0.45 + microTwill * 0.14 + weaveX * 0.08 + weaveY * 0.08 + fbm * 0.16 + rainBead * 0.18);
      return { r, g, b, rough, h };
    }
  );

  // 11. Oiled warm full-grain saddle leather (creased pebble grain + worn edge patina)
  const leather = makeSet(
    subSize,
    maxAniso,
    1.6,
    1,
    (u, v) => {
      const pebble = periodicNoise(u, v, 36, 91);
      const grain = periodicNoise(u, v, 18, 47);
      const crease = periodicFbm(u, v, 8, 3, 73);
      const wear = clamp01((crease - 0.48) * 2.6);
      const r = 78 + crease * 30 + grain * 10 + pebble * 6 + wear * 24;
      const g = 49 + crease * 20 + grain * 7 + pebble * 4 + wear * 15;
      const b = 29 + crease * 13 + grain * 5 + pebble * 3 + wear * 10;
      const rough = clamp01(0.58 - grain * 0.08 - wear * 0.18);
      const h = clamp01(pebble * 0.35 + grain * 0.25 + crease * 0.38);
      return { r, g, b, rough, h };
    }
  );

  // 12. Heavy dark charcoal-slate twill cargo fabric
  const cargoFabric = makeSet(
    subSize,
    maxAniso,
    1.4,
    2,
    (u, v) => {
      const fbm = periodicFbm(u, v, 6, 3, 62);
      const twill = Math.sin((u + v) * Math.PI * 44) * 0.5 + 0.5;
      const speck = periodicNoise(u, v, 36, 39);
      const r = 54 + fbm * 20 + twill * 6 + speck * 4;
      const g = 59 + fbm * 20 + twill * 6 + speck * 4;
      const b = 68 + fbm * 22 + twill * 7 + speck * 4;
      const rough = clamp01(0.87 - fbm * 0.12);
      const h = clamp01(0.42 + twill * 0.28 + speck * 0.18);
      return { r, g, b, rough, h };
    }
  );

  // 13. Weathered waxed duck-canvas field backpack (herringbone cross-weave + rain patina)
  const canvasPack = makeSet(
    subSize,
    maxAniso,
    1.5,
    1,
    (u, v) => {
      const fbm = periodicFbm(u, v, 6, 3, 108);
      const warp = Math.sin(u * Math.PI * 56) * 0.5 + 0.5;
      const weft = Math.sin(v * Math.PI * 56) * 0.5 + 0.5;
      const scuff = clamp01((periodicFbm(u, v, 10, 2, 131) - 0.58) * 3.0);
      const wet = clamp01((fbm - 0.42) * 1.6);
      const shade = 1 - wet * 0.18;
      const r = (128 + fbm * 28 + warp * 7 + weft * 5 + scuff * 24) * shade;
      const g = (108 + fbm * 24 + warp * 6 + weft * 4 + scuff * 19) * shade;
      const b = (82 + fbm * 20 + warp * 4 + weft * 3 + scuff * 14) * shade;
      const rough = clamp01(0.88 - wet * 0.18 - scuff * 0.08);
      const h = clamp01(0.4 + warp * 0.18 + weft * 0.18 + fbm * 0.18);
      return { r, g, b, rough, h };
    }
  );

  // 14. Chunky ribbed wool knit (burgundy survival scarf)
  const woolKnit = makeSet(
    subSize,
    maxAniso,
    1.8,
    2,
    (u, v) => {
      const rib = Math.sin(u * Math.PI * 24) * 0.5 + 0.5;
      const row = Math.sin(v * Math.PI * 40 + rib * 1.2) * 0.5 + 0.5;
      const fuzz = periodicNoise(u, v, 32, 117);
      const fiber = rib * 0.6 + row * 0.4;
      const r = 92 + fiber * 36 + fuzz * 14;
      const g = 34 + fiber * 14 + fuzz * 6;
      const b = 30 + fiber * 12 + fuzz * 6;
      const rough = clamp01(0.95 - fiber * 0.06);
      const h = clamp01(fiber * 0.72 + fuzz * 0.25);
      return { r, g, b, rough, h };
    }
  );

  // 15. Aged worn wide-plank cabin floorboards (crisp plank seams, gentle grain, knots, matte worn patina)
  const interiorPlanks = makeSet(
    texSize,
    maxAniso,
    0.7,
    2,
    (u, v) => {
      const planks = 6;
      const pf = v * planks;
      const plankIdx = Math.floor(pf);
      const pv = pf - plankIdx;
      const plankShift = (periodicHash(plankIdx, 13, 64, 41) - 0.5) * 0.6;
      const uS = (u + plankShift + 10) % 1;
      const buttGap = uS < 0.012 || uS > 0.988 ? 1 : 0;
      const seamGap = pv < 0.026 || pv > 0.974 ? 1 : 0;
      const isGap = Math.max(buttGap, seamGap);

      const grain = Math.sin((uS * 2.5 + periodicFbm(uS, pv, 4, 3, 21 + plankIdx) * 0.9) * Math.PI * 12) * 0.5 + 0.5;
      const knotX = periodicHash(plankIdx, 7, 32, 99) * 0.6 + 0.2;
      const knotD = Math.hypot((uS - knotX) * 3.0, pv - 0.5);
      const knot = Math.exp(-knotD * knotD * 32.0);
      const wear = periodicFbm(u, v, 4, 3, 71);
      const plankVar = 0.84 + periodicHash(plankIdx, 3, 32, 17) * 0.3;

      const nearEnd = (uS < 0.048 || uS > 0.952) && (Math.abs(pv - 0.24) < 0.048 || Math.abs(pv - 0.76) < 0.048);
      const nail = nearEnd ? 1 : 0;

      const r = isGap ? 18 : nail ? 34 : (84 + grain * 18 + wear * 16 - knot * 22) * plankVar;
      const g = isGap ? 13 : nail ? 31 : (58 + grain * 13 + wear * 12 - knot * 17) * plankVar;
      const b = isGap ? 10 : nail ? 29 : (39 + grain * 9 + wear * 8 - knot * 12) * plankVar;
      const rough = isGap ? 0.98 : nail ? 0.62 : clamp01(0.88 - grain * 0.06 - wear * 0.1);
      const h = isGap ? 0.12 : nail ? 0.36 : clamp01(0.54 + grain * 0.08 - knot * 0.08 + wear * 0.04);
      return { r, g, b, rough, h };
    }
  );

  // 16. Hand-hewn weathered cedar cabin log walls with subtle rough mortar chinking between courses
  const logWall = makeSet(
    texSize,
    maxAniso,
    0.85,
    1.5,
    (u, v) => {
      const courses = 6;
      const cf = v * courses;
      const cIdx = Math.floor(cf);
      const cv = cf - cIdx;
      const chink = cv < 0.11 || cv > 0.89 ? 1 : 0;
      const roundProfile = chink ? 0 : Math.sin(((cv - 0.11) / 0.78) * Math.PI);
      const grain = Math.sin((u * 1.8 + periodicFbm(u, v, 5, 3, 55 + cIdx) * 0.7) * Math.PI * 8) * 0.5 + 0.5;
      const barkF = periodicFbm(u, v, 8, 3, 88 + cIdx);
      const tone = 0.86 + periodicHash(cIdx, 11, 32, 33) * 0.24;

      if (chink) {
        const mortar = 0.84 + barkF * 0.22;
        return {
          r: 102 * mortar,
          g: 95 * mortar,
          b: 82 * mortar,
          rough: 0.97,
          h: 0.36 + barkF * 0.05,
        };
      }
      const ao = 0.66 + roundProfile * 0.34;
      const r = (90 + grain * 18 + barkF * 12) * ao * tone;
      const g = (62 + grain * 13 + barkF * 9) * ao * tone;
      const b = (40 + grain * 8 + barkF * 6) * ao * tone;
      const rough = clamp01(0.92 - grain * 0.05 - roundProfile * 0.04);
      const h = clamp01(0.42 + roundProfile * 0.24 + grain * 0.05 + barkF * 0.04);
      return { r, g, b, rough, h };
    }
  );

  // 17. Vintage Nordic / mountain woven wool cabin rug (muted crimson, ochre & slate diamond motifs)
  const wovenRug = makeSet(
    subSize,
    maxAniso,
    1.6,
    1,
    (u, v) => {
      const borderX = Math.min(u, 1 - u);
      const borderY = Math.min(v, 1 - v);
      const bMin = Math.min(borderX, borderY);
      const weave = (Math.sin(u * Math.PI * 64) * 0.5 + 0.5) * 0.5 + (Math.sin(v * Math.PI * 64) * 0.5 + 0.5) * 0.5;
      const wear = periodicFbm(u, v, 5, 3, 149);

      const dx = Math.abs(((u * 3) % 1) - 0.5);
      const dy = Math.abs(((v * 2) % 1) - 0.5);
      const diamond = dx + dy;

      let r = 88, g = 34, b = 29; // deep aged crimson wool base
      if (bMin < 0.055) {
        r = 34; g = 38; b = 46; // charcoal border
      } else if (bMin < 0.095) {
        r = 148; g = 112; b = 62; // ochre band
      } else if (diamond < 0.18 || (diamond > 0.28 && diamond < 0.34)) {
        r = 142; g = 108; b = 64; // diamond ochre trim
      } else if (diamond < 0.28) {
        r = 42; g = 48; b = 58; // slate interior
      }
      const dusty = 0.72 + wear * 0.32 + weave * 0.14;
      return {
        r: clamp01((r * dusty) / 255) * 255,
        g: clamp01((g * dusty) / 255) * 255,
        b: clamp01((b * dusty) / 255) * 255,
        rough: clamp01(0.95 - weave * 0.05),
        h: clamp01(weave * 0.6 + wear * 0.25),
      };
    }
  );

  // 18. Soft aged cabin lime-plaster (infirmary wainscoting — chalky mottled patina & sparse hairline cracks)
  const agedPlaster = makeSet(
    subSize,
    maxAniso,
    0.45,
    1.5,
    (u, v) => {
      const fbm = periodicFbm(u, v, 5, 4, 211);
      const mottling = periodicFbm(u, v, 3, 3, 193);
      const fine = periodicNoise(u, v, 24, 251);
      // Sparse hairline stress crack gated by low-frequency mask (no loud contour rings!)
      const ridge = 1 - Math.abs(periodicFbm(u, v, 8, 2, 233) - 0.5) * 32;
      const gate = clamp01((periodicFbm(u, v, 2, 2, 167) - 0.62) * 4.5);
      const crack = Math.pow(clamp01(ridge), 3.0) * gate;
      const damp = clamp01((mottling - 0.48) * 1.45);
      const r = 138 + (fbm - 0.5) * 20 + (fine - 0.5) * 8 - damp * 26 - crack * 38;
      const g = 134 + (fbm - 0.5) * 18 + (fine - 0.5) * 8 - damp * 22 - crack * 36;
      const b = 123 + (fbm - 0.5) * 16 + (fine - 0.5) * 7 - damp * 24 - crack * 32;
      const rough = clamp01(0.95 - damp * 0.08);
      const h = clamp01(0.5 + (fbm - 0.5) * 0.1 + (fine - 0.5) * 0.05 - crack * 0.12);
      return { r, g, b, rough, h };
    }
  );

  const allSets = [
    soil,
    gravel,
    stone,
    wood,
    rustMetal,
    bark,
    flesh,
    parkaFabric,
    leather,
    cargoFabric,
    canvasPack,
    woolKnit,
    interiorPlanks,
    logWall,
    wovenRug,
    agedPlaster,
  ];
  return {
    soil,
    gravel,
    stone,
    wood,
    rustMetal,
    bark,
    flesh,
    fern,
    pineBranch,
    contactShadow,
    fogCloud,
    spark,
    lanternGlow,
    splashRing,
    treeBase,
    parkaFabric,
    leather,
    cargoFabric,
    canvasPack,
    woolKnit,
    interiorPlanks,
    logWall,
    wovenRug,
    agedPlaster,
    dispose: () => {
      for (const s of allSets) {
        s.map.dispose();
        s.normalMap.dispose();
        s.roughnessMap.dispose();
      }
      fern.dispose();
      pineBranch.dispose();
      contactShadow.dispose();
      fogCloud.dispose();
      spark.dispose();
      lanternGlow.dispose();
      splashRing.dispose();
      treeBase.dispose();
    },
  };
}
