import * as THREE from 'three';

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function tileableValue2D(u: number, v: number, period: number, seed: number): number {
  const fx = u * period;
  const fy = v * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fade(fx - ix);
  const ty = fade(fy - iy);
  const c00 = hash2Periodic(ix, iy, period, seed);
  const c10 = hash2Periodic(ix + 1, iy, period, seed);
  const c01 = hash2Periodic(ix, iy + 1, period, seed);
  const c11 = hash2Periodic(ix + 1, iy + 1, period, seed);
  return lerp(lerp(c00, c10, tx), lerp(c01, c11, tx), ty);
}

let _sharedNoiseTex: THREE.DataTexture | null = null;

/**
 * Generates a seamless tileable 256×256 RGBA value-noise texture so terrain and
 * wetness fragment shaders replace 4× sin(dot(...)) hashes per noise call with
 * a single hardware bilinear texture lookup.
 *
 * Channels:
 * - R: smooth periodic noise (period 16)
 * - G: independent shifted periodic noise (period 16)
 * - B: medium-frequency periodic noise (period 32)
 * - A: fine periodic noise (period 64)
 */
export function getSharedNoiseTexture(): THREE.DataTexture {
  if (_sharedNoiseTex) return _sharedNoiseTex;
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(tileableValue2D(u, v, 16, 13) * 255);
      data[idx + 1] = Math.round(tileableValue2D(u, v, 16, 73) * 255);
      data[idx + 2] = Math.round(tileableValue2D(u, v, 32, 197) * 255);
      data[idx + 3] = Math.round(tileableValue2D(u, v, 64, 389) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  _sharedNoiseTex = tex;
  return tex;
}

export function disposeSharedNoiseTexture(): void {
  if (_sharedNoiseTex) {
    _sharedNoiseTex.dispose();
    _sharedNoiseTex = null;
  }
}
