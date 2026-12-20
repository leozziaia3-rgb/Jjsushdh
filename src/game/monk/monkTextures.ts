import * as THREE from 'three';
import {
  clamp,
  fbmTile,
  heightToNormalCanvas,
  lerp,
  makeTex,
  mulberry32,
  r128Color,
  safePow,
  smoothstep,
  valueNoiseTile,
} from './monkMath';

export interface WoolTextures {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
}

export interface ColorNormalTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
}

export interface ColorOnlyTextures {
  map: THREE.CanvasTexture;
}

export interface SigilTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface MonkMaterialPack {
  robeMat: THREE.MeshStandardMaterial;
  scapularMat: THREE.MeshStandardMaterial;
  hoodMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  nailMat: THREE.MeshStandardMaterial;
  bandageMat: THREE.MeshStandardMaterial;
  ropeMat: THREE.MeshStandardMaterial;
  leatherMat: THREE.MeshStandardMaterial;
  rosaryIronMat: THREE.MeshStandardMaterial;
  beadMat: THREE.MeshStandardMaterial;
  boneMat: THREE.MeshStandardMaterial;
  ironMat: THREE.MeshStandardMaterial;
  waxMat: THREE.MeshStandardMaterial;
  parchMat: THREE.MeshStandardMaterial;
  cordMat: THREE.MeshStandardMaterial;
  sigilMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  hemTrimMat: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
  materials: THREE.Material[];
  dispose: () => void;
}

/* ============================================================
   2. TEXTURAS PBR PROCEDURALES (LANA, PIEL CELULAR, UÑAS, METALES)
   ============================================================ */
export function generateWoolTextures(): WoolTextures {
  const size = 512;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const cCtx = colC.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rCtx = rghC.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = fbmTile(u, v, 4, 4, 17);
      const blotch = fbmTile(u, v, 8, 3, 51);
      const fiber = fbmTile(u * 2.0, v * 0.5, 16, 3, 103);
      const weave =
        Math.sin(u * Math.PI * 164.0 + macro * 1.9) *
          Math.sin(v * Math.PI * 164.0 + blotch * 1.7) *
          0.065 +
        (valueNoiseTile(u, v, 128, 211) - 0.5) * 0.14;

      heights[y * size + x] = macro * 0.35 + fiber * 0.35 + 0.3 + weave;

      const dust = smoothstep(0.64, 0.94, blotch) * 9.0;
      const base = 17.0 + macro * 15.0 + fiber * 8.0 + dust;
      const i4 = (y * size + x) * 4;
      cImg.data[i4] = clamp(base * 1.04, 10, 56) | 0;
      cImg.data[i4 + 1] = clamp(base * 0.96, 9, 50) | 0;
      cImg.data[i4 + 2] = clamp(base * 0.9, 9, 46) | 0;
      cImg.data[i4 + 3] = 255;

      const rough = clamp(224.0 + (0.5 - fiber) * 26.0 - dust * 0.5, 204, 250) | 0;
      rImg.data[i4] = rough;
      rImg.data[i4 + 1] = rough;
      rImg.data[i4 + 2] = rough;
      rImg.data[i4 + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  return {
    map: makeTex(colC, true, 3.0, 3.0),
    roughnessMap: makeTex(rghC, false, 3.0, 3.0),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.35, true), false, 3.0, 3.0),
  };
}

export function generateHandSkinTextures(): WoolTextures {
  const size = 512;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const cCtx = colC.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rCtx = rghC.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = fbmTile(u, v, 4, 4, 307);
      const mottle = fbmTile(u, v, 10, 3, 409);
      const pores = valueNoiseTile(u, v, 96, 521);
      const poresFine = valueNoiseTile(u, v, 160, 617);
      const warp = (macro - 0.5) * 0.08;
      const cr1 = Math.abs(Math.sin((u + v * 0.72 + warp) * Math.PI * 36.0));
      const cr2 = Math.abs(Math.sin((u * 0.68 - v + warp) * Math.PI * 32.0));
      const mesh = Math.min(cr1, cr2);
      const vein = safePow(1.0 - Math.abs(fbmTile(u, v, 5, 3, 733) - 0.52) * 5.0, 3.0);

      heights[y * size + x] =
        0.5 +
        (mesh - 0.5) * 0.24 -
        (1.0 - pores) * 0.14 -
        (1.0 - poresFine) * 0.09 +
        (macro - 0.5) * 0.18;

      const dirt = smoothstep(0.62, 0.94, mottle) * 28.0;
      const flush = smoothstep(0.45, 0.85, macro) * 14.0;
      const r = 148.0 + flush - dirt * 1.1 - vein * 16.0 + (pores - 0.5) * 9.0;
      const g = 112.0 + flush * 0.34 - dirt * 1.0 - vein * 5.0 + (pores - 0.5) * 8.0;
      const b = 96.0 + flush * 0.12 - dirt * 0.86 + vein * 9.0 + (pores - 0.5) * 7.0;

      const i4 = (y * size + x) * 4;
      cImg.data[i4] = clamp(r, 48, 192) | 0;
      cImg.data[i4 + 1] = clamp(g, 38, 158) | 0;
      cImg.data[i4 + 2] = clamp(b, 34, 140) | 0;
      cImg.data[i4 + 3] = 255;

      const rough =
        clamp(158.0 + (1.0 - macro) * 32.0 + dirt * 0.8 - mesh * 15.0, 134, 218) | 0;
      rImg.data[i4] = rough;
      rImg.data[i4 + 1] = rough;
      rImg.data[i4 + 2] = rough;
      rImg.data[i4 + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  return {
    map: makeTex(colC, true, 1.8, 2.2),
    roughnessMap: makeTex(rghC, false, 1.8, 2.2),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.8, true), false, 1.8, 2.2),
  };
}

export function generateNailTextures(): ColorNormalTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dx = (u - 0.5) * 2.0;
      const ridge = valueNoiseTile(u, 0.25, 32, 811) * 0.65 + Math.sin(u * Math.PI * 30.0) * 0.15;
      const lunula = smoothstep(0.32, 0.08, Math.hypot(dx * 0.9, (v - 0.02) * 1.4));
      const freeTip = smoothstep(0.68, 0.94, v);
      const dirt = smoothstep(0.74, 1.0, v) * (0.45 + 0.55 * fbmTile(u, v, 8, 3, 919));
      heights[y * size + x] = 0.5 + ridge * 0.18 + Math.sin(v * Math.PI) * 0.08;
      const r = lerp(136, 158, lunula * 0.62) + freeTip * 16 - dirt * 76 + (ridge - 0.5) * 9;
      const g = lerp(104, 138, lunula * 0.68) + freeTip * 28 - dirt * 68 + (ridge - 0.5) * 7;
      const b = lerp(94, 128, lunula * 0.68) + freeTip * 24 - dirt * 60 + (ridge - 0.5) * 7;
      const i4 = (y * size + x) * 4;
      img.data[i4] = clamp(r, 42, 180) | 0;
      img.data[i4 + 1] = clamp(g, 34, 162) | 0;
      img.data[i4 + 2] = clamp(b, 30, 150) | 0;
      img.data[i4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: makeTex(colC, true, 1, 1, true),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.15, false), false, 1, 1, true),
  };
}

export function generateBandageTextures(): ColorNormalTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = Math.sin(u * Math.PI * 108.0) * 0.5 + 0.5;
      const weft = Math.sin(v * Math.PI * 92.0) * 0.5 + 0.5;
      const grime = fbmTile(u, v, 5, 4, 331);
      const stain = smoothstep(0.58, 0.88, fbmTile(u, v, 3, 3, 449));
      const edgeDark = Math.max(smoothstep(0.18, 0.0, v), smoothstep(0.82, 1.0, v));
      heights[y * size + x] = 0.35 + (warp * 0.5 + weft * 0.5) * 0.35 + grime * 0.25;
      const r = 116 - grime * 44 - stain * 22 - edgeDark * 34 + warp * 6;
      const g = 98 - grime * 40 - stain * 46 - edgeDark * 32 + warp * 5;
      const b = 76 - grime * 34 - stain * 42 - edgeDark * 26 + weft * 4;
      const i4 = (y * size + x) * 4;
      img.data[i4] = clamp(r, 20, 148) | 0;
      img.data[i4 + 1] = clamp(g, 16, 128) | 0;
      img.data[i4 + 2] = clamp(b, 13, 106) | 0;
      img.data[i4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: makeTex(colC, true, 3.0, 1.0),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.85, true), false, 3.0, 1.0),
  };
}

export function generateRopeTextures(): ColorNormalTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const fib = Math.sin((u * 10.0 + v * 46.0) * Math.PI) * 0.5 + 0.5;
      const dirt = fbmTile(u, v, 5, 3, 601);
      heights[y * size + x] = fib * 0.65 + dirt * 0.35;
      const base = 60 + fib * 30 - dirt * 26;
      const i4 = (y * size + x) * 4;
      img.data[i4] = clamp(base * 1.18, 20, 118) | 0;
      img.data[i4 + 1] = clamp(base * 0.94, 16, 98) | 0;
      img.data[i4 + 2] = clamp(base * 0.72, 13, 78) | 0;
      img.data[i4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: makeTex(colC, true, 6.0, 1.0),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 2.2, true), false, 6.0, 1.0),
  };
}

export function generateBoneTextures(): ColorNormalTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = fbmTile(u, v, 5, 4, 701);
      const pit = valueNoiseTile(u, v, 32, 709);
      heights[y * size + x] = n * 0.7 + pit * 0.3;
      const base = 118 + n * 44 - (1.0 - pit) * 26;
      const i4 = (y * size + x) * 4;
      img.data[i4] = clamp(base * 1.02, 46, 182) | 0;
      img.data[i4 + 1] = clamp(base * 0.93, 40, 166) | 0;
      img.data[i4 + 2] = clamp(base * 0.76, 32, 134) | 0;
      img.data[i4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: makeTex(colC, true, 1, 1),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.5, true), false, 1, 1),
  };
}

export function generateIronTextures(): ColorNormalTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = fbmTile(u, v, 6, 4, 809);
      const rust = smoothstep(0.56, 0.85, fbmTile(u, v, 4, 3, 821));
      heights[y * size + x] = n * 0.75 + rust * 0.25;
      const i4 = (y * size + x) * 4;
      img.data[i4] = clamp(34 + n * 24 + rust * 46, 16, 112) | 0;
      img.data[i4 + 1] = clamp(34 + n * 22 + rust * 18, 16, 82) | 0;
      img.data[i4 + 2] = clamp(38 + n * 22 + rust * 8, 18, 70) | 0;
      img.data[i4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: makeTex(colC, true, 1.5, 1.5),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.8, true), false, 1.5, 1.5),
  };
}

export function generateLeatherTextures(): ColorNormalTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = fbmTile(u, v, 8, 4, 907);
      const grain = valueNoiseTile(u, v, 48, 911);
      heights[y * size + x] = n * 0.6 + grain * 0.4;
      const b = 20 + n * 16 + grain * 6;
      const i4 = (y * size + x) * 4;
      img.data[i4] = clamp(b * 1.15, 10, 52) | 0;
      img.data[i4 + 1] = clamp(b * 0.9, 9, 44) | 0;
      img.data[i4 + 2] = clamp(b * 0.78, 8, 38) | 0;
      img.data[i4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: makeTex(colC, true, 2, 2),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 1.6, true), false, 2, 2),
  };
}

export function generateParchmentTextures(): ColorOnlyTextures {
  const size = 256;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const ctx = colC.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 20, 128, 128, 175);
  grad.addColorStop(0, '#80684b');
  grad.addColorStop(0.7, '#5c4732');
  grad.addColorStop(1, '#2f2217');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(22, 14, 9, 0.78)';
  ctx.lineWidth = 2;
  for (let r = 0; r < 9; r++) {
    ctx.beginPath();
    const py = 36 + r * 21;
    ctx.moveTo(28, py);
    for (let px = 38; px < 224; px += 14) {
      ctx.lineTo(px, py + Math.sin(px * 0.14 + r * 1.7) * 4.5);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(78, 14, 14, 0.50)';
  ctx.beginPath();
  ctx.arc(128, 130, 38, 0, Math.PI * 2);
  ctx.stroke();
  return { map: makeTex(colC, true, 1, 1, true) };
}

export function generateSigilTextures(): SigilTextures {
  const size = 512;
  const colC = document.createElement('canvas');
  colC.width = colC.height = size;
  const cCtx = colC.getContext('2d')!;
  const hC = document.createElement('canvas');
  hC.width = hC.height = size;
  const hCtx = hC.getContext('2d')!;
  hCtx.fillStyle = '#000';
  hCtx.fillRect(0, 0, size, size);
  const rghC = document.createElement('canvas');
  rghC.width = rghC.height = size;
  const rCtx = rghC.getContext('2d')!;
  rCtx.fillStyle = '#e6e6e6';
  rCtx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  const R = size * 0.39;
  const soot = cCtx.createRadialGradient(cx, cy, R * 0.12, cx, cy, size * 0.49);
  soot.addColorStop(0, 'rgba(54, 12, 12, 0.58)');
  soot.addColorStop(0.55, 'rgba(16, 10, 9, 0.42)');
  soot.addColorStop(0.85, 'rgba(6, 5, 5, 0.22)');
  soot.addColorStop(1, 'rgba(0, 0, 0, 0)');
  cCtx.fillStyle = soot;
  cCtx.fillRect(0, 0, size, size);

  function strokeEmbroidered(
    pathFn: (g: CanvasRenderingContext2D) => void,
    color: string,
    width: number,
    dash: number[] | null,
    hVal?: string,
    rVal?: string
  ): void {
    cCtx.save();
    cCtx.strokeStyle = color;
    cCtx.lineWidth = width;
    cCtx.lineCap = 'round';
    cCtx.lineJoin = 'round';
    if (dash) cCtx.setLineDash(dash);
    cCtx.beginPath();
    pathFn(cCtx);
    cCtx.stroke();
    cCtx.restore();

    hCtx.save();
    hCtx.strokeStyle = hVal || '#d0d0d0';
    hCtx.lineWidth = width + 1.5;
    hCtx.lineCap = 'round';
    if (dash) hCtx.setLineDash(dash);
    hCtx.beginPath();
    pathFn(hCtx);
    hCtx.stroke();
    hCtx.restore();

    rCtx.save();
    rCtx.strokeStyle = rVal || '#6e6e6e';
    rCtx.lineWidth = width + 1.5;
    if (dash) rCtx.setLineDash(dash);
    rCtx.beginPath();
    pathFn(rCtx);
    rCtx.stroke();
    rCtx.restore();
  }

  strokeEmbroidered(
    (g) => g.arc(cx, cy, R, 0, Math.PI * 2),
    'rgba(138, 108, 68, 0.94)',
    7.0,
    [9, 3],
    '#f0f0f0',
    '#646464'
  );
  strokeEmbroidered(
    (g) => g.arc(cx, cy, R * 0.87, 0, Math.PI * 2),
    'rgba(104, 80, 50, 0.86)',
    4.5,
    [6, 3],
    '#c8c8c8',
    '#787878'
  );
  strokeEmbroidered(
    (g) => g.arc(cx, cy, R * 0.935, 0, Math.PI * 2),
    'rgba(72, 20, 16, 0.56)',
    16.0,
    null,
    '#404040',
    '#b8b8b8'
  );

  for (let i = 0; i < 15; i++) {
    const ang = (i / 15) * Math.PI * 2;
    const idx = i;
    const rm = R * 0.935;
    strokeEmbroidered(
      (g) => {
        g.save();
        g.translate(cx + Math.cos(ang) * rm, cy + Math.sin(ang) * rm);
        g.rotate(ang + Math.PI * 0.5);
        g.moveTo(0, -8);
        g.lineTo(0, 8);
        if (idx % 3 === 0) {
          g.moveTo(-4, -3);
          g.lineTo(4, 3);
        } else if (idx % 3 === 1) {
          g.moveTo(-4, 0);
          g.lineTo(4, -5);
        } else {
          g.moveTo(0, -5);
          g.lineTo(4, 2);
          g.lineTo(-4, 2);
        }
        g.restore();
      },
      'rgba(148, 118, 76, 0.85)',
      2.6,
      null,
      '#b0b0b0',
      '#707070'
    );
  }

  const starPts: [number, number][] = [];
  for (let k = 0; k < 5; k++) {
    const angS = Math.PI * 0.5 + (k * 2.0 * Math.PI) / 5.0;
    starPts.push([cx + Math.cos(angS) * R * 0.85, cy + Math.sin(angS) * R * 0.85]);
  }
  const order = [0, 2, 4, 1, 3, 0];
  strokeEmbroidered(
    (g) => {
      g.moveTo(starPts[order[0]][0], starPts[order[0]][1]);
      for (let p = 1; p < order.length; p++) {
        g.lineTo(starPts[order[p]][0], starPts[order[p]][1]);
      }
    },
    'rgba(158, 124, 78, 0.96)',
    6.8,
    [8, 2.2],
    '#ffffff',
    '#585858'
  );

  strokeEmbroidered(
    (g) => {
      g.moveTo(starPts[order[0]][0], starPts[order[0]][1]);
      for (let p = 1; p < order.length; p++) {
        g.lineTo(starPts[order[p]][0], starPts[order[p]][1]);
      }
    },
    'rgba(84, 22, 18, 0.80)',
    2.2,
    null,
    '#808080',
    '#888888'
  );

  strokeEmbroidered(
    (g) => {
      g.moveTo(cx, cy - R * 1.1);
      g.lineTo(cx, cy + R * 1.16);
      g.moveTo(cx - R * 0.16, cy + R * 0.94);
      g.lineTo(cx + R * 0.16, cy + R * 0.94);
      g.moveTo(cx - R * 0.1, cy - R * 0.94);
      g.lineTo(cx + R * 0.1, cy - R * 0.94);
    },
    'rgba(128, 100, 62, 0.90)',
    4.2,
    [7, 2.5],
    '#e0e0e0',
    '#606060'
  );

  strokeEmbroidered(
    (g) => {
      g.moveTo(cx, cy - 22);
      g.lineTo(cx + 30, cy);
      g.lineTo(cx, cy + 22);
      g.lineTo(cx - 30, cy);
      g.closePath();
    },
    'rgba(164, 130, 82, 0.95)',
    4.2,
    null,
    '#ffffff',
    '#505050'
  );
  cCtx.fillStyle = 'rgba(66, 14, 14, 0.92)';
  cCtx.beginPath();
  cCtx.moveTo(cx, cy - 17);
  cCtx.lineTo(cx + 23, cy);
  cCtx.lineTo(cx, cy + 17);
  cCtx.lineTo(cx - 23, cy);
  cCtx.closePath();
  cCtx.fill();
  cCtx.fillStyle = 'rgba(14, 5, 5, 0.96)';
  cCtx.beginPath();
  cCtx.ellipse(cx, cy, 4.2, 14, 0, 0, Math.PI * 2);
  cCtx.fill();

  const rng = mulberry32(4242);
  cCtx.globalCompositeOperation = 'destination-out';
  for (let d = 0; d < 120; d++) {
    const rx = cx + (rng() - 0.5) * size * 0.82;
    const ry = cy + (rng() - 0.5) * size * 0.82;
    cCtx.fillStyle = `rgba(0,0,0,${(0.08 + rng() * 0.22).toFixed(3)})`;
    cCtx.beginPath();
    cCtx.arc(rx, ry, 2 + rng() * 5.5, 0, Math.PI * 2);
    cCtx.fill();
  }
  cCtx.globalCompositeOperation = 'source-over';

  const hData = hCtx.getImageData(0, 0, size, size).data;
  const heights = new Float32Array(size * size);
  for (let j = 0; j < size * size; j++) heights[j] = hData[j * 4] / 255.0;
  return {
    map: makeTex(colC, true, 1, 1, true),
    normalMap: makeTex(heightToNormalCanvas(heights, size, size, 2.1, false), false, 1, 1, true),
    roughnessMap: makeTex(rghC, false, 1, 1, true),
  };
}

export function generateScapularTrimTextures(): ColorOnlyTextures {
  const w = 128;
  const h = 512;
  const colC = document.createElement('canvas');
  colC.width = w;
  colC.height = h;
  const ctx = colC.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  const lineL = 16;
  const lineR = w - 16;
  ctx.strokeStyle = 'rgba(92, 72, 48, 0.72)';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([7, 4]);
  ctx.beginPath();
  ctx.moveTo(lineL, 0);
  ctx.lineTo(lineL, h);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(lineR, 0);
  ctx.lineTo(lineR, h);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(58, 18, 14, 0.44)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lineL + 6, 0);
  ctx.lineTo(lineL + 6, h);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(lineR - 6, 0);
  ctx.lineTo(lineR - 6, h);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(78, 62, 42, 0.58)';
  ctx.lineWidth = 1.3;
  for (let y = 14; y < h; y += 34) {
    ctx.beginPath();
    ctx.moveTo(lineL, y);
    ctx.lineTo(lineL - 6, y + 6);
    ctx.moveTo(lineR, y + 16);
    ctx.lineTo(lineR + 6, y + 22);
    ctx.stroke();
  }
  return { map: makeTex(colC, true, 1, 2.5, false) };
}

export function generateHemTrimTextures(): ColorOnlyTextures {
  const w = 512;
  const h = 128;
  const colC = document.createElement('canvas');
  colC.width = w;
  colC.height = h;
  const ctx = colC.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  const mud = ctx.createLinearGradient(0, h, 0, 0);
  mud.addColorStop(0, 'rgba(26, 20, 15, 0.88)');
  mud.addColorStop(0.35, 'rgba(18, 14, 10, 0.44)');
  mud.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = mud;
  ctx.fillRect(0, 0, w, h);
  const reps = 8;
  const step = w / reps;
  ctx.lineWidth = 2.0;
  for (let i = 0; i < reps; i++) {
    const sx = i * step;
    const mx = sx + step * 0.5;
    ctx.strokeStyle = 'rgba(104, 82, 54, 0.56)';
    ctx.beginPath();
    ctx.moveTo(sx, h - 18);
    ctx.quadraticCurveTo(sx + step * 0.25, h - 56, mx, h - 72);
    ctx.quadraticCurveTo(sx + step * 0.75, h - 56, sx + step, h - 18);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(94, 72, 48, 0.52)';
    ctx.beginPath();
    ctx.moveTo(mx, h - 62);
    ctx.lineTo(mx, h - 26);
    ctx.moveTo(mx - 8, h - 38);
    ctx.lineTo(mx + 8, h - 38);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(80, 62, 42, 0.50)';
  ctx.beginPath();
  ctx.moveTo(0, h - 12);
  ctx.lineTo(w, h - 12);
  ctx.stroke();
  return { map: makeTex(colC, true, 4.0, 1.0, false) };
}

/* ============================================================
   3. MATERIALES PBR Y SHADERS GLSL ES (EXACTOS CON COLOR r128)
   ============================================================ */
export function createClothMaterial(
  woolTex: WoolTextures,
  tintHex: number,
  roughVal: number,
  fuzzStrength: number,
  fuzzTintHex?: number
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: r128Color(tintHex),
    map: woolTex.map,
    normalMap: woolTex.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: woolTex.roughnessMap,
    roughness: roughVal,
    metalness: 0.02,
    vertexColors: true,
    side: THREE.FrontSide,
  });
  const fColor = r128Color(fuzzTintHex ?? 0x3b332d);
  mat.customProgramCacheKey = () => `monk-wool-fuzz-v2-${tintHex}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFuzzColor = { value: fColor };
    shader.uniforms.uFuzzStr = { value: fuzzStrength };
    shader.fragmentShader =
      `uniform vec3 uFuzzColor;\nuniform float uFuzzStr;\n${shader.fragmentShader}`;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
vec3 fv = normalize(vViewPosition);
float fRim = pow(max(1.0 - max(dot(normal, fv), 0.0), 0.0001), 3.6);
float fLit = clamp(dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.333)) * 2.2, 0.0, 1.0);
reflectedLight.indirectDiffuse += uFuzzColor * fRim * uFuzzStr * fLit;
`
    );
  };
  return mat;
}

export function createSkinMaterial(skinTex: WoolTextures): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: skinTex.map,
    normalMap: skinTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: skinTex.roughnessMap,
    roughness: 0.76,
    metalness: 0.0,
    vertexColors: true,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'monk-skin-sss-v2';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
vec3 sv = normalize(vViewPosition);
float sFres = pow(max(1.0 - max(dot(normal, sv), 0.0), 0.0001), 2.4);
vec3 sssTint = vec3(0.84, 0.22, 0.13);
float sWrap = 0.0;
#if ( NUM_DIR_LIGHTS > 0 )
  float nl0 = dot(normal, directionalLights[0].direction);
  float w0 = clamp((nl0 + 0.50) / 1.50, 0.0, 1.0) - max(nl0, 0.0);
  float back0 = pow(max(dot(sv, -directionalLights[0].direction), 0.0001), 3.0) * 0.38;
  sWrap += (w0 * 0.24 + back0 * sFres) * 0.48;
#endif
#if ( NUM_DIR_LIGHTS > 1 )
  float nl1 = dot(normal, directionalLights[1].direction);
  float w1 = clamp((nl1 + 0.50) / 1.50, 0.0, 1.0) - max(nl1, 0.0);
  float back1 = pow(max(dot(sv, -directionalLights[1].direction), 0.0001), 3.0) * 0.30;
  sWrap += (w1 * 0.16 + back1 * sFres) * 0.30;
#endif
reflectedLight.directDiffuse += diffuseColor.rgb * sssTint * sWrap;
`
    );
  };
  return mat;
}

export function createMonkMaterialPack(): MonkMaterialPack {
  const woolTex = generateWoolTextures();
  const skinTex = generateHandSkinTextures();
  const nailTex = generateNailTextures();
  const bandageTex = generateBandageTextures();
  const ropeTex = generateRopeTextures();
  const leatherTex = generateLeatherTextures();
  const ironTex = generateIronTextures();
  const boneTex = generateBoneTextures();
  const parchTex = generateParchmentTextures();
  const sigilTex = generateSigilTextures();
  const scapTrimTex = generateScapularTrimTextures();
  const hemTrimTex = generateHemTrimTextures();

  const textures: THREE.Texture[] = [
    woolTex.map,
    woolTex.roughnessMap,
    woolTex.normalMap,
    skinTex.map,
    skinTex.roughnessMap,
    skinTex.normalMap,
    nailTex.map,
    nailTex.normalMap,
    bandageTex.map,
    bandageTex.normalMap,
    ropeTex.map,
    ropeTex.normalMap,
    leatherTex.map,
    leatherTex.normalMap,
    ironTex.map,
    ironTex.normalMap,
    boneTex.map,
    boneTex.normalMap,
    parchTex.map,
    sigilTex.map,
    sigilTex.normalMap,
    sigilTex.roughnessMap,
    scapTrimTex.map,
    hemTrimTex.map,
  ];

  const robeMat = createClothMaterial(woolTex, 0x161413, 0.93, 0.16, 0x3b332d);
  const scapularMat = createClothMaterial(woolTex, 0x0e0d0c, 0.95, 0.12, 0x2e2824);
  const hoodMat = createClothMaterial(woolTex, 0x151312, 0.92, 0.18, 0x3e352e);
  const skinMat = createSkinMaterial(skinTex);
  const nailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: nailTex.map,
    normalMap: nailTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.42,
    metalness: 0.02,
  });
  const bandageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: bandageTex.map,
    normalMap: bandageTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.92,
    vertexColors: true,
  });
  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ropeTex.map,
    normalMap: ropeTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 0.94,
    vertexColors: true,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: leatherTex.map,
    normalMap: leatherTex.normalMap,
    roughness: 0.72,
    metalness: 0.05,
  });
  const rosaryIronMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ironTex.map,
    normalMap: ironTex.normalMap,
    roughness: 0.44,
    metalness: 0.84,
  });
  const beadMat = new THREE.MeshStandardMaterial({
    color: r128Color(0x3a322d),
    roughness: 0.36,
    metalness: 0.16,
  });
  const boneMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: boneTex.map,
    normalMap: boneTex.normalMap,
    roughness: 0.72,
    metalness: 0.04,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ironTex.map,
    normalMap: ironTex.normalMap,
    roughness: 0.5,
    metalness: 0.8,
  });
  const waxMat = new THREE.MeshStandardMaterial({
    color: r128Color(0x420a0c),
    roughness: 0.44,
    metalness: 0.05,
  });
  const parchMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: parchTex.map,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const cordMat = new THREE.MeshStandardMaterial({
    color: r128Color(0x26201a),
    roughness: 0.95,
  });
  const sigilMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sigilTex.map,
    normalMap: sigilTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: sigilTex.roughnessMap,
    roughness: 0.85,
    metalness: 0.42,
    transparent: true,
    alphaTest: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    side: THREE.FrontSide,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: scapTrimTex.map,
    roughness: 0.9,
    transparent: true,
    alphaTest: 0.05,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    side: THREE.FrontSide,
  });
  const hemTrimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hemTrimTex.map,
    roughness: 0.94,
    transparent: true,
    alphaTest: 0.03,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    side: THREE.FrontSide,
  });

  const materials: THREE.Material[] = [
    robeMat,
    scapularMat,
    hoodMat,
    skinMat,
    nailMat,
    bandageMat,
    ropeMat,
    leatherMat,
    rosaryIronMat,
    beadMat,
    boneMat,
    ironMat,
    waxMat,
    parchMat,
    cordMat,
    sigilMat,
    trimMat,
    hemTrimMat,
  ];

  return {
    robeMat,
    scapularMat,
    hoodMat,
    skinMat,
    nailMat,
    bandageMat,
    ropeMat,
    leatherMat,
    rosaryIronMat,
    beadMat,
    boneMat,
    ironMat,
    waxMat,
    parchMat,
    cordMat,
    sigilMat,
    trimMat,
    hemTrimMat,
    textures,
    materials,
    dispose: () => {
      for (let i = 0; i < textures.length; i++) textures[i].dispose();
      for (let i = 0; i < materials.length; i++) materials[i].dispose();
    },
  };
}
