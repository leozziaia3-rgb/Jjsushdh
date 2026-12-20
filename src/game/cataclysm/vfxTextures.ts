/**
 * Procedural cinema-grade VFX texture atlases for Umbra's Cataclysm system.
 * Uses Nubis / Horizon Zero Dawn Perlin-Worley cauliflower synthesis,
 * divergence-free curl-noise velocity fields, and multi-radius cavity AO/normal
 * extraction packed into GPU-efficient mipmapped DataTextures (zero network 404s).
 */

import * as THREE from 'three';
import {
  tileCurl2,
  tileFbm2,
  tilePerlinWorley2,
  tileValueNoise2,
  tileWorleyBillow2,
} from './pyroPhysics';
import { buildBlackbodyLutRgba } from '../utils/perfHelpers';

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function tileRidged2(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.55;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    const n = tileValueNoise2(u, v, p, seed + i * 29.1);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

export interface CataclysmVfxTextures {
  /** R=Perlin-Worley billow density, G=ridged combustion filaments, B=curlX (0..1), A=curlY (0..1) */
  noiseAtlas: THREE.DataTexture;
  /**
   * 512x512 2x2 atlas of 4 completely distinct sculpted pyroclastic smoke billow archetypes.
   * R=multi-scale density, G=normalX (0..1), B=normalY (0..1), A=hemispherical cavity AO / thickness.
   */
  smokePuff: THREE.DataTexture;
  /** R=outer fiery wispy mask, G=inner hot core mask, B=curl striations, A=alpha */
  flameWisp: THREE.DataTexture;
  /** 128x1 RGBA8 pre-baked AgX-safe Planck blackbody radiation curve (RGB=chroma, A=exitance/8) */
  blackbodyLut: THREE.DataTexture;
  dispose: () => void;
}

/**
 * Generates one 256x256 sculpted pyroclastic cauliflower smoke puff tile into `heightField`.
 * Combines asymmetric swirling lobe nuclei with Perlin-Worley erosion and feathery tendrils.
 */
function buildPyroTileHeight(
  tileSize: number,
  seed: number,
  outHeight: Float32Array
): void {
  // Deterministic randomized multi-scale lobe cluster per archetype (breaks circular repetition!)
  const rng = (i: number) => {
    const x = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const lobes: Array<{ x: number; y: number; r: number; w: number }> = [];
  const baseAngle = rng(1) * Math.PI * 2;
  // Asymmetric billowing core cluster (wider lower bulge, curling upper towers)
  lobes.push({ x: (rng(2) - 0.5) * 0.14, y: (rng(3) - 0.5) * 0.12, r: 0.44 + rng(4) * 0.10, w: 1.0 });
  const ringCount = 9;
  for (let i = 0; i < ringCount; i++) {
    const a = baseAngle + (i / ringCount) * Math.PI * 2 + (rng(10 + i * 3) - 0.5) * 0.48;
    const dist = 0.24 + rng(11 + i * 3) * 0.26;
    const r = 0.22 + rng(12 + i * 3) * 0.16;
    const w = 0.62 + rng(13 + i * 3) * 0.36;
    lobes.push({ x: Math.cos(a) * dist, y: Math.sin(a) * dist, r, w });
  }
  // Small wispy secondary turrets breaking the silhouette
  for (let i = 0; i < 6; i++) {
    const a = baseAngle + (i / 6) * Math.PI * 2 + rng(40 + i) * 0.9;
    const dist = 0.42 + rng(41 + i) * 0.22;
    lobes.push({
      x: Math.cos(a) * dist,
      y: Math.sin(a) * dist,
      r: 0.13 + rng(42 + i) * 0.09,
      w: 0.42 + rng(43 + i) * 0.28,
    });
  }

  for (let y = 0; y < tileSize; y++) {
    const py = (y / (tileSize - 1)) * 2 - 1;
    const v = y / tileSize;
    for (let x = 0; x < tileSize; x++) {
      const px = (x / (tileSize - 1)) * 2 - 1;
      const u = x / tileSize;

      // Strong multi-octave domain warp creates authentic turbulent Rayleigh-Taylor fingers
      const wx1 = (tileFbm2(u, v, 3, 4, seed + 2.3) - 0.5) * 0.34;
      const wy1 = (tileFbm2(u + 0.43, v + 0.27, 3, 4, seed + 8.7) - 0.5) * 0.34;
      const wx2 = (tileFbm2(u + wx1 * 0.45, v + wy1 * 0.45, 7, 3, seed + 15.1) - 0.5) * 0.13;
      const wy2 = (tileFbm2(u + wx1 * 0.45 + 0.3, v + wy1 * 0.45 + 0.6, 7, 3, seed + 21.9) - 0.5) * 0.13;
      const qx = px + wx1 + wx2;
      const qy = py + wy1 + wy2;

      let h = 0;
      // Smooth-max polynomial union blends cauliflower knots cleanly with sharp inner creases
      for (let k = 0; k < lobes.length; k++) {
        const l = lobes[k];
        const d = Math.hypot(qx - l.x, qy - l.y) / l.r;
        if (d < 1.0) {
          const dome = Math.pow(Math.max(0, 1.0 - d * d), 0.62) * l.w;
          const m = Math.max(h, dome);
          const minV = Math.min(h, dome);
          h = m + Math.pow(Math.max(0, minV), 2.4) * 0.18;
        }
      }

      // Layer Perlin-Worley billow detail + fine soot wisps over the sculpted macro heightfield
      const pw = tilePerlinWorley2(u + wx1 * 0.38, v + wy1 * 0.38, 4, seed + 33.4);
      const worleyDetail = tileWorleyBillow2(u + wx2 * 0.8, v + wy2 * 0.8, 8, seed + 51.2);
      const rad = Math.hypot(px, py);
      const edgeMask = smoothstep(0.98, 0.36, rad);
      const detail = 0.52 + pw * 0.46 + worleyDetail * 0.24;
      const eroded = Math.max(0, (h * detail - (1.0 - edgeMask) * 0.24 - 0.06) * edgeMask);
      outHeight[y * tileSize + x] = eroded;
    }
  }
}

export function createCataclysmVfxTextures(): CataclysmVfxTextures {
  const size = 256;

  // 1. Tileable multi-channel turbulence + divergence-free curl velocity atlas
  const noiseData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wx = u + (tileFbm2(u, v, 4, 3, 1.7) - 0.5) * 0.20;
      const wy = v + (tileFbm2(u + 0.37, v + 0.61, 4, 3, 9.2) - 0.5) * 0.20;
      const pw = tilePerlinWorley2(wx, wy, 4, 3.1);
      const ridge = tileRidged2(wx, wy, 5, 4, 14.7);
      const [cx, cy] = tileCurl2(u, v, 4, 27.3, 1 / size);
      // Normalize curl magnitude softly into [0, 1] centered at 0.5
      const curlNormX = Math.max(0, Math.min(1, 0.5 + cx * 0.045));
      const curlNormY = Math.max(0, Math.min(1, 0.5 + cy * 0.045));
      const i = (y * size + x) * 4;
      noiseData[i] = Math.round(Math.max(0, Math.min(1, pw)) * 255);
      noiseData[i + 1] = Math.round(Math.max(0, Math.min(1, ridge)) * 255);
      noiseData[i + 2] = Math.round(curlNormX * 255);
      noiseData[i + 3] = Math.round(curlNormY * 255);
    }
  }
  const noiseAtlas = new THREE.DataTexture(noiseData, size, size, THREE.RGBAFormat);
  noiseAtlas.wrapS = noiseAtlas.wrapT = THREE.RepeatWrapping;
  noiseAtlas.magFilter = THREE.LinearFilter;
  noiseAtlas.minFilter = THREE.LinearMipmapLinearFilter;
  noiseAtlas.generateMipmaps = true;
  noiseAtlas.needsUpdate = true;

  // 2. 512x512 2x2 Pyroclastic Cauliflower Smoke Atlas (4 distinct sculpted archetypes!)
  const tileSize = 256;
  const atlasSize = tileSize * 2;
  const smokeData = new Uint8Array(atlasSize * atlasSize * 4);
  const heightBuf = new Float32Array(tileSize * tileSize);
  const tileSeeds = [11.3, 29.7, 53.1, 89.4];

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const seed = tileSeeds[ty * 2 + tx];
      buildPyroTileHeight(tileSize, seed, heightBuf);

      for (let y = 0; y < tileSize; y++) {
        for (let x = 0; x < tileSize; x++) {
          const h = heightBuf[y * tileSize + x];
          // Multi-scale gradient (fine micro folds r=2 + broad macro cauliflower curvature r=8)
          const xm1 = Math.max(0, x - 2), xp1 = Math.min(tileSize - 1, x + 2);
          const ym1 = Math.max(0, y - 2), yp1 = Math.min(tileSize - 1, y + 2);
          const xm2 = Math.max(0, x - 8), xp2 = Math.min(tileSize - 1, x + 8);
          const ym2 = Math.max(0, y - 8), yp2 = Math.min(tileSize - 1, y + 8);

          const dx =
            (heightBuf[y * tileSize + xm1] - heightBuf[y * tileSize + xp1]) * 3.4 +
            (heightBuf[y * tileSize + xm2] - heightBuf[y * tileSize + xp2]) * 1.9;
          const dy =
            (heightBuf[ym1 * tileSize + x] - heightBuf[yp1 * tileSize + x]) * 3.4 +
            (heightBuf[ym2 * tileSize + x] - heightBuf[yp2 * tileSize + x]) * 1.9;
          const len = Math.hypot(dx, dy, 1.0);
          const nx = (dx / len) * 0.5 + 0.5;
          const ny = (dy / len) * 0.5 + 0.5;

          // Deep multi-radius hemispherical cavity AO (dark crevices between lobes!)
          const avgNear =
            (heightBuf[y * tileSize + xm1] +
              heightBuf[y * tileSize + xp1] +
              heightBuf[ym1 * tileSize + x] +
              heightBuf[yp1 * tileSize + x]) * 0.25;
          const avgFar =
            (heightBuf[y * tileSize + xm2] +
              heightBuf[y * tileSize + xp2] +
              heightBuf[ym2 * tileSize + x] +
              heightBuf[yp2 * tileSize + x]) * 0.25;
          const creaseNear = (h - avgNear) * 3.4;
          const creaseFar = (h - avgFar) * 2.1;
          // Higher AO on outer sunlit cauliflower peaks, deep dark recesses in inner folds
          const ao = Math.max(0, Math.min(1, 0.42 + h * 0.45 + creaseNear * 0.65 + creaseFar * 0.55));
          // Density keeps soft wisps at edge so puffs merge seamlessly with zero circular rings
          const density = smoothstep(0.015, 0.48, h);

          const ax = tx * tileSize + x;
          const ay = ty * tileSize + y;
          const idx = (ay * atlasSize + ax) * 4;
          smokeData[idx] = Math.round(density * 255);
          smokeData[idx + 1] = Math.round(nx * 255);
          smokeData[idx + 2] = Math.round(ny * 255);
          smokeData[idx + 3] = Math.round(ao * 255);
        }
      }
    }
  }
  const smokePuff = new THREE.DataTexture(smokeData, atlasSize, atlasSize, THREE.RGBAFormat);
  smokePuff.wrapS = smokePuff.wrapT = THREE.ClampToEdgeWrapping;
  smokePuff.magFilter = THREE.LinearFilter;
  smokePuff.minFilter = THREE.LinearMipmapLinearFilter;
  smokePuff.generateMipmaps = true;
  smokePuff.needsUpdate = true;

  // 3. Asymmetric curling flame filament reference map (kept exported & enhanced)
  const flameData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const px = (u - 0.5) * 2.0;
      const [cx] = tileCurl2(u, v * 0.85, 4, 6.8, 1 / size);
      const curl = cx * 0.018 * (0.3 + v * 1.15);
      const ax = Math.abs(px + curl);
      const bodyW = (0.72 - Math.pow(v, 0.68) * 0.56) * (0.58 + tilePerlinWorley2(u, v, 5, 19.4) * 0.78);
      const wispNoise = tileRidged2(u + curl * 0.6, v * 1.8, 6, 4, 33.1);

      const envVert = smoothstep(0.0, 0.14, v) * smoothstep(0.98, 0.22, v - (wispNoise - 0.45) * 0.36);
      const outerBody = (1.0 - smoothstep(bodyW * 0.14, bodyW, ax)) * envVert;
      const outer = Math.max(0, Math.min(1, outerBody * (0.48 + wispNoise * 0.78)));
      const core = Math.max(0, Math.min(1, outer * smoothstep(0.58, 0.04, v) * (1.0 - smoothstep(0.04, 0.36, ax))));
      const alpha = Math.max(
        0,
        Math.min(1, smoothstep(0.06, 0.56, outer) * smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.92, u) * smoothstep(0.0, 0.06, v) * smoothstep(0.98, 0.74, v))
      );

      const i = (y * size + x) * 4;
      flameData[i] = Math.round(outer * 255);
      flameData[i + 1] = Math.round(core * 255);
      flameData[i + 2] = Math.round(wispNoise * 255);
      flameData[i + 3] = Math.round(alpha * 255);
    }
  }
  const flameWisp = new THREE.DataTexture(flameData, size, size, THREE.RGBAFormat);
  flameWisp.wrapS = flameWisp.wrapT = THREE.ClampToEdgeWrapping;
  flameWisp.magFilter = THREE.LinearFilter;
  flameWisp.minFilter = THREE.LinearMipmapLinearFilter;
  flameWisp.generateMipmaps = true;
  flameWisp.needsUpdate = true;

  // 4. 128x1 RGBA8 pre-baked AgX-safe Planck blackbody LUT (replaces exp/pow in raymarch loops!)
  const bbData = buildBlackbodyLutRgba(128);
  const blackbodyLut = new THREE.DataTexture(bbData, 128, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  blackbodyLut.wrapS = THREE.ClampToEdgeWrapping;
  blackbodyLut.wrapT = THREE.ClampToEdgeWrapping;
  blackbodyLut.magFilter = THREE.LinearFilter;
  blackbodyLut.minFilter = THREE.LinearFilter;
  blackbodyLut.generateMipmaps = false;
  blackbodyLut.needsUpdate = true;

  return {
    noiseAtlas,
    smokePuff,
    flameWisp,
    blackbodyLut,
    dispose: () => {
      noiseAtlas.dispose();
      smokePuff.dispose();
      flameWisp.dispose();
      blackbodyLut.dispose();
    },
  };
}
