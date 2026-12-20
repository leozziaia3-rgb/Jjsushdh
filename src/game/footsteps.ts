import * as THREE from 'three';
import type { FootstepKind, FootstepSide } from './footstepLogic';
import type { SurfaceType } from './types';

const _zAxis = new THREE.Vector3(0, 0, 1);

export interface FootstepTriggerOptions {
  x: number;
  z: number;
  groundY: number;
  nx: number;
  ny: number;
  nz: number;
  yaw: number;
  side: FootstepSide;
  moveDirX: number;
  moveDirZ: number;
  stepEnergy: number; // ~0.4 crouch, ~0.8 walk, ~1.25 sprint
  surface: SurfaceType;
  puddleMask: number;
  kind: FootstepKind;
  imprintAlpha: number;
  splashStrength: number;
}

export interface ToeOffTriggerOptions {
  x: number;
  z: number;
  groundY: number;
  moveDirX: number;
  moveDirZ: number;
  stepEnergy: number;
  surface: SurfaceType;
  puddleMask: number;
  waterCarry: number;
  mudCarry: number;
}

export interface FootstepLightContext {
  camPos: THREE.Vector3;
  camQuat: THREE.Quaternion;
  flashPos: THREE.Vector3;
  flashDir: THREE.Vector3;
  flashOn: boolean;
  time: number;
}

interface TransferPrintInstance {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  yaw: number;
  scaleX: number;
  scaleZ: number;
  age: number;
  maxAge: number;
  baseAlpha: number;
  active: boolean;
}

interface MudSplatInstance {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  yaw: number;
  size: number;
  age: number;
  maxAge: number;
  baseAlpha: number;
  active: boolean;
}

interface SplashFanInstance {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitchTilt: number;
  rollTilt: number;
  scaleW: number;
  scaleH: number;
  scaleD: number;
  velOut: number;
  age: number;
  maxAge: number;
  intensity: number;
  mudTint: number;
  seed: number;
  active: boolean;
}

interface BubbleInstance {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  size: number;
  age: number;
  maxAge: number;
  intensity: number;
  active: boolean;
}

interface StreakParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  mudTint: number;
  bounces: number;
  active: boolean;
}

interface MudClodParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  life: number;
  maxLife: number;
  bounces: number;
  spawnSplat: boolean;
  active: boolean;
}

interface SprayMistInstance {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  sizeStart: number;
  sizeEnd: number;
  rot: number;
  age: number;
  maxAge: number;
  active: boolean;
}

/**
 * Generates an ultra-crisp anatomical hiking-boot heightfield DataTexture (256x512 RGBA):
 *  - R: sculpted physical height (0 = deepest Vibram lug cavity, 0.5 = untouched earth, 1 = squished-up mud collar)
 *  - G: sole compaction/cavity mask (1 inside recessed sole footprint)
 *  - B: displaced extruded mud lip mask (0..1 around the pressed perimeter)
 *  - A: overall imprint footprint mask
 * Stored with v=0 at HEEL, v=1 at TOE, u=0 inner medial arch, u=1 outer lateral edge (for right boot).
 * Shared directly by the real terrain shader (flipping u for left boot!) — zero floating stickers!
 */
export function createBootprintHeightTexture(side: FootstepSide = 'right'): THREE.DataTexture {
  const W = 256;
  const H = 512;
  const data = new Uint8Array(W * H * 4);
  const flip = side === 'right' ? 1 : -1;

  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const hash = (ix: number, iy: number): number => {
    const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const vnoise = (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbm = (x: number, y: number): number =>
    vnoise(x, y) * 0.56 + vnoise(x * 2.17 + 5.3, y * 2.17 - 4.1) * 0.30 + vnoise(x * 4.5, y * 4.5) * 0.14;

  for (let py = 0; py < H; py++) {
    // py=0 (v=0) is heel, py=H-1 (v=1) is toe -> anatomical t=0 at toe, t=1 at heel
    const t = 1 - py / (H - 1);
    for (let px = 0; px < W; px++) {
      const idx = (py * W + px) * 4;
      const u = ((px / (W - 1)) * 2 - 1) * flip;

      // Irregular wet-earth tearing along sole rim
      const wobble = (fbm(px * 0.052, py * 0.052) - 0.5) * 0.125;

      // Forefoot pad (wider ball, curves slightly inward toward big toe)
      const ffCenterX = -0.055 + (t - 0.29) * 0.25;
      const ffHalfW =
        t < 0.29
          ? 0.45 * Math.pow(Math.max(0, (t - 0.08) / 0.21), 0.44)
          : 0.45 * (1 - 0.3 * Math.pow((t - 0.29) / 0.26, 1.4));
      const ffDist = Math.abs(u - ffCenterX) / Math.max(0.06, ffHalfW) + wobble;
      const inForefoot =
        t >= 0.08 && t <= 0.57
          ? (1 - smoothstep(0.76, 1.02, ffDist)) *
            smoothstep(0.08, 0.135, t) *
            (1 - smoothstep(0.49, 0.57, t))
          : 0;

      // Narrowed outer midfoot arch rail (carries light weight, authentic hiking boot!)
      const inArch =
        t >= 0.47 && t <= 0.72
          ? (1 - smoothstep(0.62, 1.02, Math.abs(u - 0.19) / 0.18 + wobble)) * 0.42
          : 0;

      // Deep notched Vibram heel block
      const hCenterX = 0.02;
      const hHalfW =
        0.335 * Math.sin(Math.min(1, Math.max(0, (t - 0.64) / 0.285)) * Math.PI * 0.94 + 0.09);
      const hDist = Math.abs(u - hCenterX) / Math.max(0.06, hHalfW) + wobble;
      const inHeel =
        t >= 0.64 && t <= 0.925
          ? (1 - smoothstep(0.74, 1.02, hDist)) *
            smoothstep(0.64, 0.69, t) *
            (1 - smoothstep(0.86, 0.925, t))
          : 0;

      const soleMask = Math.max(inForefoot, inArch, inHeel);

      // Deep carved Vibram chevron lugs, side grip cleats, toe bars & heel brake
      let lugDepth = 0.5;
      if (inForefoot > 0.05) {
        const chevron = Math.sin((t * 24.0 + Math.abs(u - ffCenterX * 0.5) * 4.4) * Math.PI);
        const sideCross = Math.sin((u - ffCenterX) * 16.5);
        const outerCleat = Math.abs(u - ffCenterX) > 0.23 ? 1.0 : 0.76;
        const toeBars = t < 0.21 ? smoothstep(-0.2, 0.35, Math.sin(t * 72.0)) * 0.3 : 0;
        const tread = smoothstep(-0.32, 0.24, chevron * 0.78 + Math.abs(sideCross) * 0.22);
        lugDepth = Math.min(1, 0.14 + tread * 0.86 * outerCleat + toeBars);
      } else if (inHeel > 0.05) {
        const hRib = smoothstep(-0.26, 0.3, Math.sin((t * 20.0 - Math.abs(u) * 2.5) * Math.PI));
        const hNotch = smoothstep(0.05, 0.16, Math.abs(u - hCenterX));
        const hBrake = smoothstep(0.81, 0.85, t) * 0.28;
        lugDepth = Math.min(1, 0.18 + hRib * 0.76 * (0.65 + 0.35 * hNotch) + hBrake);
      } else if (inArch > 0.05) {
        lugDepth = 0.38;
      }

      // Continuous thick extruded mud collar squished outward around the boot cavity
      const ffRimD = Math.hypot((u - ffCenterX) * 1.19, (t - 0.31) * 1.66) - 0.54;
      const hRimD = Math.hypot((u - hCenterX) * 1.46, (t - 0.78) * 2.18) - 0.45;
      const rimDist = Math.min(ffRimD, hRimD) + wobble * 0.78;
      const rimNoise = 0.68 + 0.52 * fbm(px * 0.095 + 11.2, py * 0.095 - 3.7);
      const mudLip = Math.exp(-Math.pow(rimDist * 7.6, 2)) * (1 - soleMask * 0.94) * rimNoise;

      // Subtle earth slump / micro grit inside cavity
      const earthGrain = (fbm(px * 0.24, py * 0.24) - 0.5) * 0.12;
      const cavityDrop = -soleMask * (0.44 * lugDepth + 0.05 - 0.10 * (1 - lugDepth));
      const lipRise = mudLip * 0.46;
      const h01 = Math.max(0, Math.min(1, 0.5 + cavityDrop + lipRise + earthGrain * (soleMask + mudLip)));

      // Smooth compacted clay sheen in deepest pressed sole areas (water squeezes to surface!)
      const compactMask = Math.max(0, Math.min(1, soleMask * (0.45 + 0.55 * lugDepth)));
      const lipMask = Math.max(0, Math.min(1, mudLip * 1.15));
      const overallA = Math.max(soleMask, mudLip * 0.9);

      data[idx] = Math.round(h01 * 255);
      data[idx + 1] = Math.round(compactMask * 255);
      data[idx + 2] = Math.round(lipMask * 255);
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, overallA)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a rich, high-resolution photographed-style splashing water fan sheet (512x256 RGBA):
 * - Scalloped billowing breaking crest with aerated white foam edge
 * - Realistic fenestrated tear holes (Rayleigh-Taylor membrane breakup)
 * - Sweeping jagged splash fingers & dozens of crisp detached droplets fanning outward
 * Also returns a smooth normal map derived from luminance height for sharp live specular glints!
 */
function createWaterSplashSheetTextures(): { map: THREE.CanvasTexture; alpha: Uint8Array } {
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, W, H);

  const rng = (i: number) => {
    const n = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return n - Math.floor(n);
  };

  // 1. Broad irregular translucent base wave collar (widest in center-bottom, anchored at puddle)
  const baseGrad = ctx.createLinearGradient(0, H, 0, H * 0.22);
  baseGrad.addColorStop(0.0, 'rgba(205, 224, 242, 0.85)');
  baseGrad.addColorStop(0.28, 'rgba(182, 208, 232, 0.65)');
  baseGrad.addColorStop(0.65, 'rgba(218, 236, 250, 0.42)');
  baseGrad.addColorStop(1.0, 'rgba(230, 244, 255, 0.0)');
  ctx.fillStyle = baseGrad;
  ctx.beginPath();
  ctx.moveTo(W * 0.08, H);
  for (let x = W * 0.08; x <= W * 0.92; x += 6) {
    const u = (x / W - 0.5) * 2;
    const arch = Math.max(0, 1 - u * u);
    const wave =
      Math.sin(x * 0.045) * 20 +
      Math.cos(x * 0.11 + 1.3) * 14 +
      Math.sin(x * 0.21) * 7;
    const y = H - arch * H * 0.58 - wave * (0.4 + arch * 0.6);
    ctx.lineTo(x, Math.max(18, y));
  }
  ctx.lineTo(W * 0.92, H);
  ctx.closePath();
  ctx.fill();

  // 2. Aerated curving liquid ribbons & jagged breaking splash fingers
  for (let i = 0; i < 28; i++) {
    const t = i / 27;
    const spread = (t - 0.5) * 2;
    const startX = W * (0.14 + t * 0.72) + (rng(i * 3) - 0.5) * 14;
    const startY = H * (0.86 + rng(i * 5) * 0.14);
    const arch = Math.max(0.22, 1 - spread * spread * 0.72);
    const len = H * (0.34 + rng(i * 7) * 0.54) * arch;
    const lean = spread * (58 + rng(i * 11) * 52) + (rng(i * 13) - 0.5) * 28;
    const endX = startX + lean;
    const endY = Math.max(8, startY - len);
    const wRoot = 10 + rng(i * 17) * 16;
    const wMid = 4 + rng(i * 19) * 8;

    const grad = ctx.createLinearGradient(startX, startY, endX, endY);
    grad.addColorStop(0.0, 'rgba(195, 218, 240, 0.72)');
    grad.addColorStop(0.45, 'rgba(222, 238, 252, 0.62)');
    grad.addColorStop(0.82, 'rgba(244, 250, 255, 0.55)');
    grad.addColorStop(1.0, 'rgba(248, 252, 255, 0.0)');
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.moveTo(startX - wRoot * 0.5, startY);
    ctx.quadraticCurveTo(
      startX + lean * 0.32 - wMid * 0.5,
      startY - len * 0.52,
      endX,
      endY
    );
    ctx.quadraticCurveTo(
      startX + lean * 0.42 + wMid * 0.5,
      startY - len * 0.48,
      startX + wRoot * 0.5,
      startY
    );
    ctx.closePath();
    ctx.fill();
  }

  // 3. Punch out organic fenestrated Rayleigh-Taylor tear holes inside the sheet!
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 34; i++) {
    const cx = W * (0.16 + rng(i * 23 + 9) * 0.68);
    const cy = H * (0.34 + rng(i * 29 + 3) * 0.56);
    const rx = 5 + rng(i * 31) * 16;
    const ry = 8 + rng(i * 37) * 22;
    const rot = (cx / W - 0.5) * 0.8 + (rng(i * 41) - 0.5) * 0.5;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    const g = ctx.createRadialGradient(0, 0, 1, 0, 0, Math.max(rx, ry));
    g.addColorStop(0.0, 'rgba(0,0,0,0.94)');
    g.addColorStop(0.65, 'rgba(0,0,0,0.68)');
    g.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalCompositeOperation = 'source-over';

  // 4. Crisp lacy froth beads along crests & detached airborne spray droplets fanning wide!
  for (let i = 0; i < 115; i++) {
    const spread = (rng(i * 43 + 1) - 0.5) * 2;
    const cx = W * (0.04 + rng(i * 47 + 2) * 0.92);
    const cy = H * (0.03 + Math.pow(rng(i * 53 + 4), 1.35) * 0.72);
    const r = 1.6 + rng(i * 59 + 6) * 5.2;
    const elongated = 1.1 + rng(i * 61) * 1.9;
    const ang = spread * 0.85 - Math.PI * 0.5 + (rng(i * 67) - 0.5) * 0.35;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const dg = ctx.createRadialGradient(-r * 0.2, -r * 0.15, 0.3, 0, 0, r * elongated);
    dg.addColorStop(0.0, `rgba(255, 255, 255, ${0.58 + rng(i * 71) * 0.38})`);
    dg.addColorStop(0.55, `rgba(206, 228, 248, ${0.32 + rng(i * 73) * 0.25})`);
    dg.addColorStop(1.0, 'rgba(180, 210, 238, 0.0)');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * elongated, r * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Softly fade very bottom edge so sheets never form a hard rectangle cut
  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createLinearGradient(0, H, 0, 0);
  maskGrad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  maskGrad.addColorStop(0.11, 'rgba(255,255,255,1.0)');
  maskGrad.addColorStop(0.92, 'rgba(255,255,255,1.0)');
  maskGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';

  const img = ctx.getImageData(0, 0, W, H);
  const alpha = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) alpha[i] = img.data[i * 4 + 3];

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;
  return { map, alpha };
}

/**
 * Curved low-slung sweeping arc sheet geometry (cups backward around boot edges so
 * splashes have rich 3D parallax & never look like flat paper billboards!)
 */
function buildSplashFanGeometry(): THREE.BufferGeometry {
  const segX = 12;
  const segY = 7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY; // 0 = water surface base, 1 = flying crest
    const y = v;
    // Slight forward/outward bow flare toward the flying crest
    const flareZ = Math.pow(v, 1.45) * 0.42;
    const widthScale = 0.72 + v * 0.56;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const a = (u - 0.5) * 1.45; // sweeping curved arc around boot rim
      const x = Math.sin(a) * 0.52 * widthScale;
      const z = (Math.cos(a) - 1.0) * 0.24 * widthScale + flareZ;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const row = segX + 1;
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Organic irregular wet mud clod / crushed earth crumble polyhedron */
function buildMudClodGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.011, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.8 + 0.26 * Math.sin(x * 92 + y * 64) + 0.16 * Math.cos(z * 105 - x * 48);
    pos.setXYZ(i, x * n * 1.15, y * n * 0.72, z * n * 1.05);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Organic wet mud splatter decal texture with satellite flung droplets */
function createMudSplatTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rad = 20 + Math.sin(i * 3.1) * 7 + Math.cos(i * 5.7) * 5;
    const px = 64 + Math.cos(a) * rad;
    const py = 64 + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + Math.sin(i * 4.7) * 0.35;
    const dist = 28 + (Math.sin(i * 7.3) * 0.5 + 0.5) * 24;
    const rx = 2.6 + (Math.cos(i * 2.9) * 0.5 + 0.5) * 5.2;
    const ry = 1.6 + (Math.sin(i * 3.7) * 0.5 + 0.5) * 3.2;
    ctx.save();
    ctx.translate(64 + Math.cos(a) * dist, 64 + Math.sin(a) * dist);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.74)';
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// SHADERS: Animated Water Splash Fan Sheets + Ballistic Spray + Porch Transfer
// ---------------------------------------------------------------------------

const SPLASH_FAN_VERT = /* glsl */ `
  attribute float aProgress;
  attribute float aIntensity;
  attribute float aMudTint;
  attribute float aSeed;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying float vProg;
  varying float vInt;
  varying float vMud;
  varying float vSeed;

  void main() {
    vUv = uv;
    vProg = aProgress;
    vInt = aIntensity;
    vMud = aMudTint;
    vSeed = aSeed;

    vec3 p = position;
    // Dynamic multi-phase fluid motion: violent upward shoot (0..0.28), flaring widen, then heavy ballistic droop!
    float lift = sin(min(1.0, aProgress * 1.18) * 2.15);
    float droop = pow(max(0.0, aProgress - 0.16), 2.0) * 1.08 * uv.y;
    p.y = max(-0.04, p.y * (0.28 + lift * 0.88) - droop);
    p.x *= (0.72 + aProgress * 0.82);
    p.z += aProgress * uv.y * 0.52;

    mat4 mw = modelMatrix * instanceMatrix;
    vec4 wp = mw * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize((mw * vec4(normal, 0.0)).xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SPLASH_FAN_FRAG = /* glsl */ `
  uniform sampler2D uSheetTex;
  uniform vec3 uCamPos;
  uniform vec3 uFlashPos;
  uniform vec3 uFlashDir;
  uniform float uFlashOn;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying float vProg;
  varying float vInt;
  varying float vMud;
  varying float vSeed;

  float sHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float sNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(sHash(i), sHash(i + vec2(1.0, 0.0)), u.x),
      mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    // Scroll UV subtly upward as water shoots outward, flipping U randomly for variety
    vec2 uvS = vec2(vSeed > 0.5 ? (1.0 - vUv.x) : vUv.x, clamp(vUv.y - vProg * 0.14, 0.0, 1.0));
    vec4 tex = texture2D(uSheetTex, uvS);

    // Progressive animated Rayleigh-Taylor erosion: continuous water sheet rips into droplets as it falls!
    float tearN = sNoise(vec2(uvS.x * 13.0 + vSeed * 7.0, uvS.y * 10.0 - vProg * 4.2));
    float tearThresh = smoothstep(0.18, 0.96, vProg) * 0.68;
    float alphaTex = tex.a * smoothstep(tearThresh - 0.16, tearThresh + 0.22, tearN + tex.a * 0.48);

    // Crisp eruption & gentle fall fade
    float lifeEnv = smoothstep(0.0, 0.05, vProg) * (1.0 - smoothstep(0.50, 1.0, vProg));
    float alpha = clamp(alphaTex * lifeEnv * vInt * 0.94, 0.0, 0.84);
    if (alpha < 0.025) discard;

    vec3 N = normalize(vNormalW);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(uCamPos - vWorldPos);
    float fresnel = pow(1.0 - abs(dot(N, V)), 1.85);

    // Dark translucent storm-water core + aerated crisp frothy crest!
    float foamAmt = smoothstep(0.36, 0.88, tex.r * (0.72 + vUv.y * 0.58));
    vec3 waterBase = mix(vec3(0.056, 0.082, 0.114), vec3(0.068, 0.052, 0.038), vMud * 0.68);
    vec3 foamTint = mix(vec3(0.46, 0.56, 0.70), vec3(0.34, 0.28, 0.22), vMud * 0.48);
    vec3 col = mix(waterBase, foamTint, foamAmt * 0.78);

    // Moonlight fill & crisp specular glint across torn edges
    vec3 moonDir = normalize(vec3(0.35, 0.78, -0.45));
    vec3 Hm = normalize(moonDir + V);
    float moonSpec = pow(max(dot(N, Hm), 0.0), 48.0) * 1.15;
    col += vec3(0.40, 0.52, 0.72) * (fresnel * 0.48 + moonSpec * 0.72);

    // Live warm tungsten flashlight illumination straight through airborne spray!
    if (uFlashOn > 0.5) {
      vec3 toF = uFlashPos - vWorldPos;
      float fDist = length(toF);
      vec3 fL = toF / max(fDist, 0.01);
      float spot = smoothstep(0.72, 0.96, dot(-fL, normalize(uFlashDir))) / (1.0 + fDist * fDist * 0.065);
      col += mix(vec3(0.85, 0.72, 0.50), vec3(1.0, 0.88, 0.66), foamAmt) * spot * (0.65 + fresnel * 0.8);
    }

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Velocity-aligned ballistic liquid spray droplets with live Moonlight / Flashlight / Flare sparkle
const STREAK_VERT = /* glsl */ `
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  attribute vec3 aPos;
  attribute vec3 aVel;
  attribute float aAlpha;
  attribute float aSize;
  attribute float aMud;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vMud;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    vMud = aMud;
    if (aAlpha < 0.005) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float spd = length(aVel);
    vec3 dir = spd > 0.04 ? (aVel / spd) : vec3(0.0, 1.0, 0.0);
    float rx = dot(dir, uCamRight);
    float ry = dot(dir, uCamUp);
    float pLen = length(vec2(rx, ry));
    vec2 axis = pLen > 0.04 ? vec2(rx, ry) / pLen : vec2(0.0, 1.0);
    vec2 perp = vec2(-axis.y, axis.x);

    float halfW = aSize * 0.44;
    float halfL = max(halfW * 1.9, aSize * (1.15 + spd * 0.96));

    vec3 wPos = aPos
      + (uCamRight * perp.x + uCamUp * perp.y) * (position.x * 2.0 * halfW)
      + (uCamRight * axis.x + uCamUp * axis.y) * (position.y * 2.0 * halfL);

    vWorldPos = wPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  }
`;

const STREAK_FRAG = /* glsl */ `
  uniform vec3 uFlashPos;
  uniform vec3 uFlashDir;
  uniform float uFlashOn;

  varying vec2 vUv;
  varying float vAlpha;
  varying float vMud;
  varying vec3 vWorldPos;

  void main() {
    vec2 d = vUv - vec2(0.5, 0.5);
    float across = abs(d.x) * 2.0;
    float along = d.y * 2.0;
    float core = exp(-across * across * 6.0) * smoothstep(1.0, 0.35, abs(along));
    float head = exp(-((d.y - 0.28) * (d.y - 0.28) * 24.0 + d.x * d.x * 18.0)) * 1.15;
    float a = clamp((core * 0.68 + head * 0.85) * vAlpha, 0.0, 0.96);
    if (a < 0.025) discard;

    vec3 col = mix(vec3(0.46, 0.58, 0.76), vec3(0.24, 0.18, 0.13), vMud * 0.76);
    if (uFlashOn > 0.5) {
      vec3 toF = uFlashPos - vWorldPos;
      float fDist = length(toF);
      float spot = smoothstep(0.74, 0.96, dot(-normalize(toF), normalize(uFlashDir))) / (1.0 + fDist * fDist * 0.065);
      col += vec3(1.0, 0.88, 0.64) * spot * 1.45;
    }

    gl_FragColor = vec4(col + vec3(head * 0.16), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Crisp popping puddle surface micro-bubbles
const BUBBLE_VERT = /* glsl */ `
  attribute float aProg;
  attribute float aInt;
  varying vec2 vUv;
  varying float vProg;
  varying float vInt;
  void main() {
    vUv = uv;
    vProg = aProg;
    vInt = aInt;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const BUBBLE_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vProg;
  varying float vInt;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    if (r > 1.0) discard;
    float rim = smoothstep(0.56, 0.82, r) * (1.0 - smoothstep(0.86, 1.0, r));
    float spec = exp(-dot(vUv - vec2(0.38, 0.36), vUv - vec2(0.38, 0.36)) * 68.0) * 0.9;
    float env = smoothstep(0.0, 0.08, vProg) * (1.0 - smoothstep(0.74, 1.0, vProg));
    float a = clamp((rim * 0.62 + spec * 0.72) * env * vInt, 0.0, 0.82);
    if (a < 0.025) discard;
    gl_FragColor = vec4(vec3(0.54, 0.68, 0.86) + vec3(spec * 0.32), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Ultra-subtle translucent wet boot film strictly for cabin wood porches & chapel stone
const TRANSFER_VERT = /* glsl */ `
  attribute float aFade;
  varying vec2 vUv;
  varying float vFade;
  void main() {
    vUv = uv;
    vFade = aFade;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const TRANSFER_FRAG = /* glsl */ `
  uniform sampler2D uBootTex;
  varying vec2 vUv;
  varying float vFade;
  void main() {
    vec4 d = texture2D(uBootTex, vUv);
    float a = d.g * vFade * 0.52;
    if (a < 0.02) discard;
    gl_FragColor = vec4(0.015, 0.012, 0.009, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Next-gen survival-horror real-time footstep splash & secondary VFX system.
 * (Outdoor mud, gravel, moss & puddle bootprints are carved DIRECTLY into the real
 * terrain MeshPhysicalMaterial shader via `uBootTex` + world-space SDF arrays —
 * zero floating stickers!)
 *
 * This system drives:
 * - Multi-layered curved low-slung V-bow liquid splash fan sheets (512x256 fenestrated sheet texture + animated tearing)
 * - Dense 320-particle ballistic droplet spray cloud with live Moonlight / Flashlight / Flare sparkle
 * - Micro popping puddle surface bubbles
 * - Small grounded wet earth clods & subtle wet mud splatters
 * - Whisper-thin ankle spray mist puffs
 * - Subtle translucent wet sole film strictly for indoor wood/stone porches
 */
export class FootstepFxSystem {
  public readonly group = new THREE.Group();
  public readonly bootHeightTex: THREE.DataTexture;

  private readonly maxTransfer = 28;
  private leftTransfers: TransferPrintInstance[] = [];
  private rightTransfers: TransferPrintInstance[] = [];
  private leftIdx = 0;
  private rightIdx = 0;
  private leftTransferMesh: THREE.InstancedMesh;
  private rightTransferMesh: THREE.InstancedMesh;
  private leftFadeArr: Float32Array;
  private rightFadeArr: Float32Array;
  private leftFadeAttr: THREE.InstancedBufferAttribute;
  private rightFadeAttr: THREE.InstancedBufferAttribute;

  private readonly maxSplats = 140;
  private splats: MudSplatInstance[] = [];
  private splatIdx = 0;
  private splatMesh: THREE.InstancedMesh;
  private splatFadeArr: Float32Array;
  private splatFadeAttr: THREE.InstancedBufferAttribute;
  private splatUniforms: Record<string, THREE.IUniform>;

  private readonly maxFans = 64;
  private fans: SplashFanInstance[] = [];
  private fanIdx = 0;
  private fanMesh: THREE.InstancedMesh;
  private fanProgArr: Float32Array;
  private fanIntArr: Float32Array;
  private fanMudArr: Float32Array;
  private fanSeedArr: Float32Array;
  private fanProgAttr: THREE.InstancedBufferAttribute;
  private fanIntAttr: THREE.InstancedBufferAttribute;
  private fanMudAttr: THREE.InstancedBufferAttribute;
  private fanSeedAttr: THREE.InstancedBufferAttribute;
  private fanUniforms: Record<string, THREE.IUniform>;

  private readonly maxBubbles = 96;
  private bubbles: BubbleInstance[] = [];
  private bubbleIdx = 0;
  private bubbleMesh: THREE.InstancedMesh;
  private bubbleProgArr: Float32Array;
  private bubbleIntArr: Float32Array;
  private bubbleProgAttr: THREE.InstancedBufferAttribute;
  private bubbleIntAttr: THREE.InstancedBufferAttribute;

  private readonly maxStreaks = 320;
  private streaks: StreakParticle[] = [];
  private streakIdx = 0;
  private streakMesh: THREE.InstancedMesh;
  private streakPosArr: Float32Array;
  private streakVelArr: Float32Array;
  private streakAlphaArr: Float32Array;
  private streakSizeArr: Float32Array;
  private streakMudArr: Float32Array;
  private streakPosAttr: THREE.InstancedBufferAttribute;
  private streakVelAttr: THREE.InstancedBufferAttribute;
  private streakAlphaAttr: THREE.InstancedBufferAttribute;
  private streakSizeAttr: THREE.InstancedBufferAttribute;
  private streakMudAttr: THREE.InstancedBufferAttribute;
  private streakUniforms: Record<string, THREE.IUniform>;

  private readonly maxMudClods = 150;
  private mudClods: MudClodParticle[] = [];
  private mudIdx = 0;
  private mudMesh: THREE.InstancedMesh;

  private readonly maxMist = 36;
  private mists: SprayMistInstance[] = [];
  private mistIdx = 0;
  private mistMesh: THREE.InstancedMesh;

  private disposables: Array<{ dispose: () => void }> = [];

  // Scratch math (zero GC)
  private readonly _m = new THREE.Matrix4();
  private readonly _p = new THREE.Vector3();
  private readonly _s = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _qSlope = new THREE.Quaternion();
  private readonly _qYaw = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _camRight = new THREE.Vector3(1, 0, 0);
  private readonly _camUp = new THREE.Vector3(0, 1, 0);
  private readonly _nrm = new THREE.Vector3();
  private readonly _c = new THREE.Color();

  constructor(fogCloudTex: THREE.Texture, _isSoftwareGl: boolean) {
    // Shared high-resolution Vibram boot heightfield LUT (used natively inside terrainMat!)
    this.bootHeightTex = createBootprintHeightTexture('right');
    const leftBootTex = createBootprintHeightTexture('left');
    this.disposables.push(this.bootHeightTex, leftBootTex);

    // Subtle wet sole transfer film strictly for wood/stone porches
    const tGeoL = new THREE.PlaneGeometry(0.26, 0.44);
    tGeoL.rotateX(-Math.PI / 2);
    const tGeoR = tGeoL.clone();
    this.leftFadeArr = new Float32Array(this.maxTransfer);
    this.rightFadeArr = new Float32Array(this.maxTransfer);
    this.leftFadeAttr = new THREE.InstancedBufferAttribute(this.leftFadeArr, 1);
    this.rightFadeAttr = new THREE.InstancedBufferAttribute(this.rightFadeArr, 1);
    tGeoL.setAttribute('aFade', this.leftFadeAttr);
    tGeoR.setAttribute('aFade', this.rightFadeAttr);

    const makeTransferMat = (tex: THREE.DataTexture) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uBootTex: { value: tex } },
        vertexShader: TRANSFER_VERT,
        fragmentShader: TRANSFER_FRAG,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      this.disposables.push(mat);
      return mat;
    };
    this.disposables.push(tGeoL, tGeoR);
    this.leftTransferMesh = new THREE.InstancedMesh(tGeoL, makeTransferMat(leftBootTex), this.maxTransfer);
    this.rightTransferMesh = new THREE.InstancedMesh(tGeoR, makeTransferMat(this.bootHeightTex), this.maxTransfer);
    this.leftTransferMesh.frustumCulled = false;
    this.rightTransferMesh.frustumCulled = false;
    this.leftTransferMesh.renderOrder = 3;
    this.rightTransferMesh.renderOrder = 3;
    for (let i = 0; i < this.maxTransfer; i++) {
      this._m.makeScale(0, 0, 0);
      this.leftTransferMesh.setMatrixAt(i, this._m);
      this.rightTransferMesh.setMatrixAt(i, this._m);
      this.leftTransfers.push({
        x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, yaw: 0, scaleX: 1, scaleZ: 1, age: 0, maxAge: 1, baseAlpha: 0, active: false,
      });
      this.rightTransfers.push({
        x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, yaw: 0, scaleX: 1, scaleZ: 1, age: 0, maxAge: 1, baseAlpha: 0, active: false,
      });
    }
    this.group.add(this.leftTransferMesh, this.rightTransferMesh);

    // Grounded subtle wet-mud splatter decals
    const splatTex = createMudSplatTexture();
    const splatGeo = new THREE.PlaneGeometry(1, 1);
    splatGeo.rotateX(-Math.PI / 2);
    this.splatFadeArr = new Float32Array(this.maxSplats);
    this.splatFadeAttr = new THREE.InstancedBufferAttribute(this.splatFadeArr, 1);
    splatGeo.setAttribute('aFade', this.splatFadeAttr);
    this.splatUniforms = {
      uTex: { value: splatTex },
      uFlashPos: { value: new THREE.Vector3() },
      uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
      uFlashOn: { value: 1 },
    };
    const splatMat = new THREE.ShaderMaterial({
      uniforms: this.splatUniforms,
      vertexShader: /* glsl */ `
        attribute float aFade;
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vFade = aFade;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        uniform vec3 uFlashPos;
        uniform vec3 uFlashDir;
        uniform float uFlashOn;
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vWorldPos;
        void main() {
          float a = texture2D(uTex, vUv).a * vFade;
          if (a < 0.02) discard;
          vec3 col = vec3(0.016, 0.011, 0.008);
          if (uFlashOn > 0.5) {
            vec3 toF = uFlashPos - vWorldPos;
            float d = length(toF);
            float spot = smoothstep(0.76, 0.96, dot(-normalize(toF), normalize(uFlashDir))) / (1.0 + d * d * 0.08);
            col += vec3(0.036, 0.028, 0.020) * spot;
          }
          gl_FragColor = vec4(col, a * 0.65);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.disposables.push(splatTex, splatGeo, splatMat);
    this.splatMesh = new THREE.InstancedMesh(splatGeo, splatMat, this.maxSplats);
    this.splatMesh.frustumCulled = false;
    this.splatMesh.renderOrder = 2;
    for (let i = 0; i < this.maxSplats; i++) {
      this._m.makeScale(0, 0, 0);
      this.splatMesh.setMatrixAt(i, this._m);
      this.splats.push({
        x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, yaw: 0, size: 0.1,
        age: 0, maxAge: 1, baseAlpha: 0, active: false,
      });
    }
    this.group.add(this.splatMesh);

    // Multi-layered curved low-slung V-bow liquid splash fan sheets!
    const { map: splashTex } = createWaterSplashSheetTextures();
    const fanGeo = buildSplashFanGeometry();
    this.fanProgArr = new Float32Array(this.maxFans);
    this.fanIntArr = new Float32Array(this.maxFans);
    this.fanMudArr = new Float32Array(this.maxFans);
    this.fanSeedArr = new Float32Array(this.maxFans);
    this.fanProgAttr = new THREE.InstancedBufferAttribute(this.fanProgArr, 1);
    this.fanIntAttr = new THREE.InstancedBufferAttribute(this.fanIntArr, 1);
    this.fanMudAttr = new THREE.InstancedBufferAttribute(this.fanMudArr, 1);
    this.fanSeedAttr = new THREE.InstancedBufferAttribute(this.fanSeedArr, 1);
    fanGeo.setAttribute('aProgress', this.fanProgAttr);
    fanGeo.setAttribute('aIntensity', this.fanIntAttr);
    fanGeo.setAttribute('aMudTint', this.fanMudAttr);
    fanGeo.setAttribute('aSeed', this.fanSeedAttr);
    this.fanUniforms = {
      uSheetTex: { value: splashTex },
      uCamPos: { value: new THREE.Vector3() },
      uFlashPos: { value: new THREE.Vector3() },
      uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
      uFlashOn: { value: 1 },
    };
    const fanMat = new THREE.ShaderMaterial({
      uniforms: this.fanUniforms,
      vertexShader: SPLASH_FAN_VERT,
      fragmentShader: SPLASH_FAN_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(splashTex, fanGeo, fanMat);
    this.fanMesh = new THREE.InstancedMesh(fanGeo, fanMat, this.maxFans);
    this.fanMesh.frustumCulled = false;
    this.fanMesh.renderOrder = 6;
    for (let i = 0; i < this.maxFans; i++) {
      this._m.makeScale(0, 0, 0);
      this.fanMesh.setMatrixAt(i, this._m);
      this.fans.push({
        x: 0, y: 0, z: 0, yaw: 0, pitchTilt: 0, rollTilt: 0,
        scaleW: 1, scaleH: 1, scaleD: 1, velOut: 0,
        age: 0, maxAge: 1, intensity: 0, mudTint: 0, seed: 0, active: false,
      });
    }
    this.group.add(this.fanMesh);

    // Popping micro puddle surface bubbles
    const bubbleGeo = new THREE.PlaneGeometry(1, 1);
    bubbleGeo.rotateX(-Math.PI / 2);
    this.bubbleProgArr = new Float32Array(this.maxBubbles);
    this.bubbleIntArr = new Float32Array(this.maxBubbles);
    this.bubbleProgAttr = new THREE.InstancedBufferAttribute(this.bubbleProgArr, 1);
    this.bubbleIntAttr = new THREE.InstancedBufferAttribute(this.bubbleIntArr, 1);
    bubbleGeo.setAttribute('aProg', this.bubbleProgAttr);
    bubbleGeo.setAttribute('aInt', this.bubbleIntAttr);
    const bubbleMat = new THREE.ShaderMaterial({
      vertexShader: BUBBLE_VERT,
      fragmentShader: BUBBLE_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    this.disposables.push(bubbleGeo, bubbleMat);
    this.bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, this.maxBubbles);
    this.bubbleMesh.frustumCulled = false;
    this.bubbleMesh.renderOrder = 5;
    for (let i = 0; i < this.maxBubbles; i++) {
      this._m.makeScale(0, 0, 0);
      this.bubbleMesh.setMatrixAt(i, this._m);
      this.bubbles.push({
        x: 0, y: 0, z: 0, vx: 0, vz: 0, size: 0.02, age: 0, maxAge: 1, intensity: 0, active: false,
      });
    }
    this.group.add(this.bubbleMesh);

    // Dense ballistic velocity-aligned water droplet spray cloud
    const streakGeo = new THREE.PlaneGeometry(1, 1);
    this.streakPosArr = new Float32Array(this.maxStreaks * 3);
    this.streakVelArr = new Float32Array(this.maxStreaks * 3);
    this.streakAlphaArr = new Float32Array(this.maxStreaks);
    this.streakSizeArr = new Float32Array(this.maxStreaks);
    this.streakMudArr = new Float32Array(this.maxStreaks);
    this.streakPosAttr = new THREE.InstancedBufferAttribute(this.streakPosArr, 3);
    this.streakVelAttr = new THREE.InstancedBufferAttribute(this.streakVelArr, 3);
    this.streakAlphaAttr = new THREE.InstancedBufferAttribute(this.streakAlphaArr, 1);
    this.streakSizeAttr = new THREE.InstancedBufferAttribute(this.streakSizeArr, 1);
    this.streakMudAttr = new THREE.InstancedBufferAttribute(this.streakMudArr, 1);
    streakGeo.setAttribute('aPos', this.streakPosAttr);
    streakGeo.setAttribute('aVel', this.streakVelAttr);
    streakGeo.setAttribute('aAlpha', this.streakAlphaAttr);
    streakGeo.setAttribute('aSize', this.streakSizeAttr);
    streakGeo.setAttribute('aMud', this.streakMudAttr);
    this.streakUniforms = {
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uFlashPos: { value: new THREE.Vector3() },
      uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
      uFlashOn: { value: 1 },
    };
    const streakMat = new THREE.ShaderMaterial({
      uniforms: this.streakUniforms,
      vertexShader: STREAK_VERT,
      fragmentShader: STREAK_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.disposables.push(streakGeo, streakMat);
    this.streakMesh = new THREE.InstancedMesh(streakGeo, streakMat, this.maxStreaks);
    this.streakMesh.frustumCulled = false;
    this.streakMesh.renderOrder = 7;
    for (let i = 0; i < this.maxStreaks; i++) {
      this._m.identity();
      this.streakMesh.setMatrixAt(i, this._m);
      this.streaks.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1,
        size: 0.02, mudTint: 0, bounces: 0, active: false,
      });
    }
    this.group.add(this.streakMesh);

    // Small rich dark wet earth clods (matte damp soil, zero chrome pebbles!)
    const mudGeo = buildMudClodGeometry();
    const mudMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.0,
      clearcoat: 0.24,
      clearcoatRoughness: 0.48,
    });
    this.disposables.push(mudGeo, mudMat);
    this.mudMesh = new THREE.InstancedMesh(mudGeo, mudMat, this.maxMudClods);
    this.mudMesh.frustumCulled = false;
    this.mudMesh.castShadow = false;
    this.mudMesh.receiveShadow = true;
    this.mudMesh.renderOrder = 6;
    for (let i = 0; i < this.maxMudClods; i++) {
      this._m.makeScale(0, 0, 0);
      this.mudMesh.setMatrixAt(i, this._m);
      this.mudMesh.setColorAt(i, this._c.setRGB(0.06, 0.045, 0.03));
      this.mudClods.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, sx: 0, sy: 0, sz: 0,
        scaleX: 1, scaleY: 1, scaleZ: 1,
        life: 0, maxLife: 1, bounces: 0, spawnSplat: false, active: false,
      });
    }
    this.group.add(this.mudMesh);

    // Whisper-thin short ankle spray haze for deep puddle impacts
    const mistGeo = new THREE.PlaneGeometry(1, 1);
    const mistMat = new THREE.MeshBasicMaterial({
      map: fogCloudTex,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      color: 0x768ba3,
    });
    this.disposables.push(mistGeo, mistMat);
    this.mistMesh = new THREE.InstancedMesh(mistGeo, mistMat, this.maxMist);
    this.mistMesh.frustumCulled = false;
    this.mistMesh.renderOrder = 5;
    for (let i = 0; i < this.maxMist; i++) {
      this._m.makeScale(0, 0, 0);
      this.mistMesh.setMatrixAt(i, this._m);
      this.mists.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        sizeStart: 0.22, sizeEnd: 0.65, rot: 0, age: 0, maxAge: 1, active: false,
      });
    }
    this.group.add(this.mistMesh);
  }

  public triggerStep(opts: FootstepTriggerOptions): void {
    const {
      x, z, groundY, nx, ny, nz, yaw, side,
      moveDirX, moveDirZ, stepEnergy, surface, puddleMask,
      kind, imprintAlpha, splashStrength,
    } = opts;

    const isPuddle = kind === 'puddle' || puddleMask > 0.42;
    const isMud = kind === 'mud' || surface === 'moss';

    // 1. Wood porch & chapel stone wet sole transfer film ONLY (outdoor terrain bootprints are carved directly into terrainMat!)
    if ((surface === 'wood' || surface === 'stone') && kind === 'wet_transfer' && imprintAlpha > 0.05) {
      const list = side === 'left' ? this.leftTransfers : this.rightTransfers;
      const idx = side === 'left' ? this.leftIdx : this.rightIdx;
      const p = list[idx];
      if (side === 'left') this.leftIdx = (this.leftIdx + 1) % this.maxTransfer;
      else this.rightIdx = (this.rightIdx + 1) % this.maxTransfer;
      p.x = x;
      p.y = groundY + 0.004;
      p.z = z;
      p.nx = nx;
      p.ny = ny;
      p.nz = nz;
      p.yaw = yaw + (side === 'left' ? 0.08 : -0.08);
      p.scaleX = 0.98;
      p.scaleZ = 1.0;
      p.age = 0;
      p.maxAge = 20;
      p.baseAlpha = Math.min(0.85, imprintAlpha);
      p.active = true;
    }

    // 2. Subtle surrounding dark mud splatters around outdoor mud steps
    if (surface !== 'wood' && surface !== 'stone' && isMud && !isPuddle) {
      for (let i = 0; i < 2; i++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = 0.14 + Math.random() * 0.16;
        this.spawnMudSplat(
          x + Math.cos(ang) * dist,
          groundY + 0.003,
          z + Math.sin(ang) * dist,
          nx, ny, nz,
          0.075 + Math.random() * 0.095,
          0.46,
          28
        );
      }
    }

    if (splashStrength <= 0.08) return;

    const e = Math.max(0.45, Math.min(1.5, stepEnergy));
    const speedMag = Math.hypot(moveDirX, moveDirZ);
    const forwardX = speedMag > 0.1 ? moveDirX / speedMag : -Math.sin(yaw);
    const forwardZ = speedMag > 0.1 ? moveDirZ / speedMag : -Math.cos(yaw);
    const moveYaw = Math.atan2(forwardX, forwardZ);
    const rightX = Math.cos(moveYaw);
    const rightZ = -Math.sin(moveYaw);

    // 3. Asymmetric low-slung curved V-bow water splash sheets (strictly inside real puddles!)
    if (isPuddle) {
      const mudTint = Math.max(0.06, 0.34 - puddleMask * 0.28);

      // Primary twin sweeping bow-wake sheets fanning left & right forward from the foot!
      for (const sSign of [-1, 1]) {
        const f = this.fans[this.fanIdx];
        this.fanIdx = (this.fanIdx + 1) % this.maxFans;
        const arcYaw = moveYaw + sSign * (0.98 + (Math.random() - 0.5) * 0.24);
        f.x = x + rightX * sSign * 0.065 + forwardX * 0.05;
        f.y = groundY + 0.008;
        f.z = z + rightZ * sSign * 0.065 + forwardZ * 0.05;
        f.yaw = arcYaw;
        f.pitchTilt = 0.22 + Math.random() * 0.14; // leans gracefully outward!
        f.rollTilt = sSign * 0.14;
        f.scaleW = (0.56 + Math.random() * 0.18) * (0.85 + e * 0.30);
        f.scaleH = (0.31 + Math.random() * 0.14) * (0.78 + e * 0.46);
        f.scaleD = 0.70;
        f.velOut = (0.42 + Math.random() * 0.22) * e;
        f.age = 0;
        f.maxAge = 0.48 + Math.random() * 0.12;
        f.intensity = Math.min(1.0, splashStrength * 0.98);
        f.mudTint = mudTint;
        f.seed = Math.random();
        f.active = true;
      }

      // Secondary forward front spray fan + compact rear heel kickback fan
      const frontFan = this.fans[this.fanIdx];
      this.fanIdx = (this.fanIdx + 1) % this.maxFans;
      frontFan.x = x + forwardX * 0.11;
      frontFan.y = groundY + 0.008;
      frontFan.z = z + forwardZ * 0.11;
      frontFan.yaw = moveYaw + (Math.random() - 0.5) * 0.26;
      frontFan.pitchTilt = 0.32;
      frontFan.rollTilt = 0;
      frontFan.scaleW = (0.44 + Math.random() * 0.12) * (0.82 + e * 0.28);
      frontFan.scaleH = (0.25 + Math.random() * 0.10) * (0.74 + e * 0.44);
      frontFan.scaleD = 0.65;
      frontFan.velOut = 0.52 * e;
      frontFan.age = 0.02;
      frontFan.maxAge = 0.42 + Math.random() * 0.1;
      frontFan.intensity = Math.min(0.98, splashStrength * 0.92);
      frontFan.mudTint = mudTint;
      frontFan.seed = Math.random();
      frontFan.active = true;

      const backFan = this.fans[this.fanIdx];
      this.fanIdx = (this.fanIdx + 1) % this.maxFans;
      backFan.x = x - forwardX * 0.10;
      backFan.y = groundY + 0.008;
      backFan.z = z - forwardZ * 0.10;
      backFan.yaw = moveYaw + Math.PI + (Math.random() - 0.5) * 0.34;
      backFan.pitchTilt = 0.28;
      backFan.rollTilt = 0;
      backFan.scaleW = 0.40 * (0.8 + e * 0.26);
      backFan.scaleH = (0.22 + Math.random() * 0.09) * (0.74 + e * 0.40);
      backFan.scaleD = 0.60;
      backFan.velOut = 0.38 * e;
      backFan.age = 0.01;
      backFan.maxAge = 0.40 + Math.random() * 0.1;
      backFan.intensity = Math.min(0.94, splashStrength * 0.85);
      backFan.mudTint = mudTint + 0.08;
      backFan.seed = Math.random();
      backFan.active = true;

      // Micro popping puddle surface bubbles
      const bCount = Math.round(7 + e * 5);
      for (let i = 0; i < bCount; i++) {
        const b = this.bubbles[this.bubbleIdx];
        this.bubbleIdx = (this.bubbleIdx + 1) % this.maxBubbles;
        const a = Math.random() * Math.PI * 2;
        const r = 0.08 + Math.random() * 0.26;
        b.x = x + Math.cos(a) * r;
        b.y = groundY + 0.008;
        b.z = z + Math.sin(a) * r;
        b.vx = Math.cos(a) * (0.04 + Math.random() * 0.09);
        b.vz = Math.sin(a) * (0.04 + Math.random() * 0.09);
        b.size = 0.014 + Math.random() * 0.024;
        b.age = -Math.random() * 0.18;
        b.maxAge = 0.55 + Math.random() * 0.95;
        b.intensity = 0.65 + Math.random() * 0.35;
        b.active = true;
      }

      // Whisper-thin short spray haze right at the puddle surface
      const m = this.mists[this.mistIdx];
      this.mistIdx = (this.mistIdx + 1) % this.maxMist;
      m.x = x + forwardX * 0.06;
      m.y = groundY + 0.09;
      m.z = z + forwardZ * 0.06;
      m.vx = forwardX * 0.26 + (Math.random() - 0.5) * 0.18;
      m.vy = 0.18 + Math.random() * 0.14;
      m.vz = forwardZ * 0.26 + (Math.random() - 0.5) * 0.18;
      m.sizeStart = 0.24;
      m.sizeEnd = 0.68 + e * 0.28;
      m.rot = Math.random() * Math.PI * 2;
      m.age = 0;
      m.maxAge = 0.38 + Math.random() * 0.16;
      m.active = true;
    }

    // 4. Dense asymmetric ballistic water droplet spray cloud!
    const streakCount = isPuddle
      ? Math.round(44 + e * 22)
      : isMud || puddleMask > 0.16
        ? Math.round(11 + e * 7)
        : 5;
    for (let i = 0; i < streakCount; i++) {
      const s = this.streaks[this.streakIdx];
      this.streakIdx = (this.streakIdx + 1) % this.maxStreaks;
      // Bias spray into sweeping V-bow wings plus natural radial scatter
      const sideBias = i % 3 === 0 ? Math.random() * Math.PI * 2 : moveYaw + (i % 2 === 0 ? 1 : -1) * (0.45 + Math.random() * 1.15);
      const horiz = (isPuddle ? 0.62 : 0.38) + Math.random() * (isPuddle ? 1.95 : 0.85) * e;
      const lift = (isPuddle ? 0.85 : 0.55) + Math.random() * (isPuddle ? 1.85 : 0.82) * e;
      s.x = x + Math.sin(sideBias) * (0.04 + Math.random() * 0.08);
      s.y = groundY + 0.02 + Math.random() * 0.04;
      s.z = z + Math.cos(sideBias) * (0.04 + Math.random() * 0.08);
      s.vx = Math.sin(sideBias) * horiz;
      s.vy = lift;
      s.vz = Math.cos(sideBias) * horiz;
      s.life = 0;
      s.maxLife = (isPuddle ? 0.38 : 0.25) + Math.random() * 0.28;
      s.size = (isPuddle ? 0.017 : 0.014) + Math.random() * (isPuddle ? 0.02 : 0.012);
      s.mudTint = isPuddle ? Math.max(0.04, 0.24 - puddleMask * 0.2) : 0.8;
      s.bounces = 0;
      s.active = true;
    }

    // 5. Small grounded dark wet earth clods tumbling out of mud/gravel steps
    if (surface !== 'wood' && surface !== 'stone') {
      const clodCount = isMud ? Math.round(8 + e * 5) : kind === 'gravel' ? 6 : 3;
      for (let i = 0; i < clodCount; i++) {
        const c = this.mudClods[this.mudIdx];
        this.mudIdx = (this.mudIdx + 1) % this.maxMudClods;
        const a = Math.random() * Math.PI * 2;
        const horiz = 0.42 + Math.random() * 0.98 * e;
        c.x = x + Math.cos(a) * (0.05 + Math.random() * 0.06);
        c.y = groundY + 0.024 + Math.random() * 0.02;
        c.z = z + Math.sin(a) * (0.05 + Math.random() * 0.06);
        c.vx = Math.cos(a) * horiz - forwardX * 0.28 * e;
        c.vy = 0.68 + Math.random() * 0.92 * e;
        c.vz = Math.sin(a) * horiz - forwardZ * 0.28 * e;
        c.rx = Math.random() * 6.28;
        c.ry = Math.random() * 6.28;
        c.rz = Math.random() * 6.28;
        c.sx = (Math.random() - 0.5) * 16;
        c.sy = (Math.random() - 0.5) * 16;
        c.sz = (Math.random() - 0.5) * 16;
        const baseS = 0.65 + Math.random() * 0.78;
        c.scaleX = baseS * (0.78 + Math.random() * 0.44);
        c.scaleY = baseS * (0.65 + Math.random() * 0.4);
        c.scaleZ = baseS * (0.78 + Math.random() * 0.44);
        c.life = 0;
        c.maxLife = 0.46 + Math.random() * 0.34;
        c.bounces = 0;
        c.spawnSplat = i < 2;
        c.active = true;

        const lum = kind === 'gravel' ? 0.058 + Math.random() * 0.032 : 0.042 + Math.random() * 0.026;
        this._c.setRGB(lum * 1.15, lum * 0.88, lum * 0.66);
        this.mudMesh.setColorAt(this.mudIdx === 0 ? this.maxMudClods - 1 : this.mudIdx - 1, this._c);
      }
      if (this.mudMesh.instanceColor) this.mudMesh.instanceColor.needsUpdate = true;
    }
  }

  public triggerToeOff(opts: ToeOffTriggerOptions): void {
    const { x, z, groundY, moveDirX, moveDirZ, stepEnergy, surface, puddleMask, waterCarry, mudCarry } = opts;
    const wetness = Math.max(puddleMask, waterCarry * 0.72);
    if (wetness < 0.22 && mudCarry < 0.36) return;
    if (surface === 'wood' || surface === 'stone') return;

    const e = Math.max(0.42, Math.min(1.45, stepEnergy));
    const speedMag = Math.hypot(moveDirX, moveDirZ);
    const backX = speedMag > 0.08 ? -moveDirX / speedMag : 0;
    const backZ = speedMag > 0.08 ? -moveDirZ / speedMag : 1;
    const backYaw = Math.atan2(backX, backZ);

    // Sleek backward kicked splash fan on wet toe-off
    if (wetness > 0.38) {
      const f = this.fans[this.fanIdx];
      this.fanIdx = (this.fanIdx + 1) % this.maxFans;
      f.x = x;
      f.y = groundY + 0.015;
      f.z = z;
      f.yaw = backYaw + (Math.random() - 0.5) * 0.3;
      f.pitchTilt = 0.36;
      f.rollTilt = 0;
      f.scaleW = 0.28 * (0.85 + e * 0.25);
      f.scaleH = 0.16 + e * 0.12;
      f.scaleD = 0.5;
      f.velOut = 0.42 * e;
      f.age = 0;
      f.maxAge = 0.3 + Math.random() * 0.1;
      f.intensity = Math.min(0.84, wetness * 0.78);
      f.mudTint = puddleMask > 0.4 ? 0.16 : 0.74;
      f.seed = Math.random();
      f.active = true;
    }

    const sCount = Math.round((wetness > 0.4 ? 14 : 6) * Math.min(1.25, e));
    for (let i = 0; i < sCount; i++) {
      const s = this.streaks[this.streakIdx];
      this.streakIdx = (this.streakIdx + 1) % this.maxStreaks;
      const spread = (Math.random() - 0.5) * 0.85;
      const bx = backX * Math.cos(spread) - backZ * Math.sin(spread);
      const bz = backX * Math.sin(spread) + backZ * Math.cos(spread);
      const spd = (0.72 + Math.random() * 1.15) * e;
      s.x = x + (Math.random() - 0.5) * 0.05;
      s.y = groundY + 0.04 + Math.random() * 0.04;
      s.z = z + (Math.random() - 0.5) * 0.05;
      s.vx = bx * spd;
      s.vy = 0.62 + Math.random() * 0.88 * e;
      s.vz = bz * spd;
      s.life = 0;
      s.maxLife = 0.26 + Math.random() * 0.18;
      s.size = 0.015 + Math.random() * 0.014;
      s.mudTint = puddleMask > 0.4 ? 0.12 : 0.78;
      s.bounces = 0;
      s.active = true;
    }
  }

  private spawnMudSplat(
    x: number, y: number, z: number,
    nx: number, ny: number, nz: number,
    size: number, alpha: number, maxAge: number
  ): void {
    const sp = this.splats[this.splatIdx];
    this.splatIdx = (this.splatIdx + 1) % this.maxSplats;
    sp.x = x;
    sp.y = y;
    sp.z = z;
    sp.nx = nx;
    sp.ny = ny;
    sp.nz = nz;
    sp.yaw = Math.random() * Math.PI * 2;
    sp.size = size;
    sp.age = 0;
    sp.maxAge = maxAge;
    sp.baseAlpha = alpha;
    sp.active = true;
  }

  public update(
    dt: number,
    ctx: FootstepLightContext,
    groundHeightAt: (x: number, z: number) => number
  ): void {
    this.splatUniforms.uFlashPos.value.copy(ctx.flashPos);
    this.splatUniforms.uFlashDir.value.copy(ctx.flashDir);
    this.splatUniforms.uFlashOn.value = ctx.flashOn ? 1 : 0;

    this.fanUniforms.uCamPos.value.copy(ctx.camPos);
    this.fanUniforms.uFlashPos.value.copy(ctx.flashPos);
    this.fanUniforms.uFlashDir.value.copy(ctx.flashDir);
    this.fanUniforms.uFlashOn.value = ctx.flashOn ? 1 : 0;

    this._camRight.set(1, 0, 0).applyQuaternion(ctx.camQuat);
    this._camUp.set(0, 1, 0).applyQuaternion(ctx.camQuat);
    this.streakUniforms.uCamRight.value.copy(this._camRight);
    this.streakUniforms.uCamUp.value.copy(this._camUp);
    this.streakUniforms.uFlashPos.value.copy(ctx.flashPos);
    this.streakUniforms.uFlashDir.value.copy(ctx.flashDir);
    this.streakUniforms.uFlashOn.value = ctx.flashOn ? 1 : 0;

    // 1. Update wood/stone wet sole transfers
    this.updateTransfers(dt, this.leftTransfers, this.leftTransferMesh, this.leftFadeArr, this.leftFadeAttr);
    this.updateTransfers(dt, this.rightTransfers, this.rightTransferMesh, this.rightFadeArr, this.rightFadeAttr);

    // 2. Update grounded mud splatters
    let splatDirty = false;
    for (let i = 0; i < this.maxSplats; i++) {
      const sp = this.splats[i];
      if (!sp.active) {
        if (this.splatFadeArr[i] !== 0) {
          this.splatFadeArr[i] = 0;
          this._m.makeScale(0, 0, 0);
          this.splatMesh.setMatrixAt(i, this._m);
          splatDirty = true;
        }
        continue;
      }
      sp.age += dt;
      if (sp.age >= sp.maxAge) {
        sp.active = false;
        this.splatFadeArr[i] = 0;
        this._m.makeScale(0, 0, 0);
        this.splatMesh.setMatrixAt(i, this._m);
        splatDirty = true;
        continue;
      }
      const lifeRatio = sp.age / sp.maxAge;
      const fade = lifeRatio > 0.65 ? 1 - (lifeRatio - 0.65) / 0.35 : 1;
      this.splatFadeArr[i] = sp.baseAlpha * fade * fade;
      this._nrm.set(sp.nx, sp.ny, sp.nz).normalize();
      this._qSlope.setFromUnitVectors(this._up, this._nrm);
      this._qYaw.setFromAxisAngle(this._up, sp.yaw);
      this._q.copy(this._qSlope).multiply(this._qYaw);
      this._p.set(sp.x, sp.y, sp.z);
      this._s.set(sp.size, 1, sp.size);
      this._m.compose(this._p, this._q, this._s);
      this.splatMesh.setMatrixAt(i, this._m);
      splatDirty = true;
    }
    if (splatDirty) {
      this.splatMesh.instanceMatrix.needsUpdate = true;
      this.splatFadeAttr.needsUpdate = true;
    }

    // 3. Update curved low-slung V-bow splash fan sheets
    let fanDirty = false;
    for (let i = 0; i < this.maxFans; i++) {
      const f = this.fans[i];
      if (!f.active) {
        if (this.fanIntArr[i] !== 0) {
          this.fanIntArr[i] = 0;
          this.fanProgArr[i] = 0;
          this._m.makeScale(0, 0, 0);
          this.fanMesh.setMatrixAt(i, this._m);
          fanDirty = true;
        }
        continue;
      }
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.active = false;
        this.fanIntArr[i] = 0;
        this._m.makeScale(0, 0, 0);
        this.fanMesh.setMatrixAt(i, this._m);
        fanDirty = true;
        continue;
      }
      const prog = f.age / f.maxAge;
      const moveD = f.velOut * f.age;
      this.fanProgArr[i] = prog;
      this.fanIntArr[i] = f.intensity;
      this.fanMudArr[i] = f.mudTint;
      this.fanSeedArr[i] = f.seed;
      this._euler.set(f.pitchTilt, f.yaw, f.rollTilt, 'YXZ');
      this._q.setFromEuler(this._euler);
      this._p.set(f.x + Math.sin(f.yaw) * moveD, f.y, f.z + Math.cos(f.yaw) * moveD);
      this._s.set(f.scaleW, f.scaleH, f.scaleD);
      this._m.compose(this._p, this._q, this._s);
      this.fanMesh.setMatrixAt(i, this._m);
      fanDirty = true;
    }
    if (fanDirty) {
      this.fanMesh.instanceMatrix.needsUpdate = true;
      this.fanProgAttr.needsUpdate = true;
      this.fanIntAttr.needsUpdate = true;
      this.fanMudAttr.needsUpdate = true;
      this.fanSeedAttr.needsUpdate = true;
    }

    // 4. Update popping puddle surface bubbles
    let bubbleDirty = false;
    for (let i = 0; i < this.maxBubbles; i++) {
      const b = this.bubbles[i];
      if (!b.active) {
        if (this.bubbleIntArr[i] !== 0) {
          this.bubbleIntArr[i] = 0;
          this._m.makeScale(0, 0, 0);
          this.bubbleMesh.setMatrixAt(i, this._m);
          bubbleDirty = true;
        }
        continue;
      }
      b.age += dt;
      if (b.age < 0) continue;
      if (b.age >= b.maxAge) {
        b.active = false;
        this.bubbleIntArr[i] = 0;
        this._m.makeScale(0, 0, 0);
        this.bubbleMesh.setMatrixAt(i, this._m);
        bubbleDirty = true;
        continue;
      }
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.vx *= Math.exp(-dt * 2.2);
      b.vz *= Math.exp(-dt * 2.2);
      const prog = b.age / b.maxAge;
      const sz = b.size * (0.7 + prog * 0.45);
      this.bubbleProgArr[i] = prog;
      this.bubbleIntArr[i] = b.intensity;
      this._p.set(b.x, b.y, b.z);
      this._q.identity();
      this._s.set(sz, 1, sz);
      this._m.compose(this._p, this._q, this._s);
      this.bubbleMesh.setMatrixAt(i, this._m);
      bubbleDirty = true;
    }
    if (bubbleDirty) {
      this.bubbleMesh.instanceMatrix.needsUpdate = true;
      this.bubbleProgAttr.needsUpdate = true;
      this.bubbleIntAttr.needsUpdate = true;
    }

    // 5. Update ballistic velocity-aligned water droplets
    let streakDirty = false;
    for (let i = 0; i < this.maxStreaks; i++) {
      const s = this.streaks[i];
      if (!s.active) {
        if (this.streakAlphaArr[i] !== 0) {
          this.streakAlphaArr[i] = 0;
          streakDirty = true;
        }
        continue;
      }
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        this.streakAlphaArr[i] = 0;
        streakDirty = true;
        continue;
      }
      s.vy -= 9.8 * dt;
      const drag = Math.exp(-dt * 1.15);
      s.vx *= drag;
      s.vz *= drag;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      const gy = groundHeightAt(s.x, s.z) + 0.012;
      if (s.y < gy) {
        s.y = gy;
        if (s.bounces === 0 && s.vy < -1.1) {
          s.vy = -s.vy * 0.22;
          s.vx *= 0.44;
          s.vz *= 0.44;
          s.bounces++;
        } else {
          s.active = false;
          this.streakAlphaArr[i] = 0;
          streakDirty = true;
          continue;
        }
      }

      const t = s.life / s.maxLife;
      this.streakPosArr[i * 3] = s.x;
      this.streakPosArr[i * 3 + 1] = s.y;
      this.streakPosArr[i * 3 + 2] = s.z;
      this.streakVelArr[i * 3] = s.vx;
      this.streakVelArr[i * 3 + 1] = s.vy;
      this.streakVelArr[i * 3 + 2] = s.vz;
      this.streakAlphaArr[i] = Math.pow(1 - t, 1.32) * 0.92;
      this.streakSizeArr[i] = s.size * (1 - t * 0.26);
      this.streakMudArr[i] = s.mudTint;
      streakDirty = true;
    }
    if (streakDirty) {
      this.streakPosAttr.needsUpdate = true;
      this.streakVelAttr.needsUpdate = true;
      this.streakAlphaAttr.needsUpdate = true;
      this.streakSizeAttr.needsUpdate = true;
      this.streakMudAttr.needsUpdate = true;
    }

    // 6. Update small dark wet earth clods
    let mudDirty = false;
    for (let i = 0; i < this.maxMudClods; i++) {
      const c = this.mudClods[i];
      if (!c.active) continue;
      c.life += dt;
      if (c.life >= c.maxLife) {
        c.active = false;
        this._m.makeScale(0, 0, 0);
        this.mudMesh.setMatrixAt(i, this._m);
        mudDirty = true;
        continue;
      }
      c.vy -= 10.6 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.rx += c.sx * dt;
      c.ry += c.sy * dt;
      c.rz += c.sz * dt;

      const gy = groundHeightAt(c.x, c.z) + 0.01;
      if (c.y < gy) {
        c.y = gy;
        if (c.spawnSplat) {
          c.spawnSplat = false;
          this.spawnMudSplat(c.x, gy - 0.007, c.z, 0, 1, 0, 0.055 + Math.random() * 0.045, 0.56, 22);
        }
        if (c.bounces < 1 && c.vy < -0.5) {
          c.vy = -c.vy * 0.24;
          c.vx *= 0.4;
          c.vz *= 0.4;
          c.bounces++;
        } else {
          c.active = false;
          this._m.makeScale(0, 0, 0);
          this.mudMesh.setMatrixAt(i, this._m);
          mudDirty = true;
          continue;
        }
      }

      const t = c.life / c.maxLife;
      const shrink = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      this._p.set(c.x, c.y, c.z);
      this._euler.set(c.rx, c.ry, c.rz, 'YXZ');
      this._q.setFromEuler(this._euler);
      this._s.set(c.scaleX * shrink, c.scaleY * shrink, c.scaleZ * shrink);
      this._m.compose(this._p, this._q, this._s);
      this.mudMesh.setMatrixAt(i, this._m);
      mudDirty = true;
    }
    if (mudDirty) this.mudMesh.instanceMatrix.needsUpdate = true;

    // 7. Update whisper-thin ankle spray haze
    let mistDirty = false;
    for (let i = 0; i < this.maxMist; i++) {
      const m = this.mists[i];
      if (!m.active) continue;
      m.age += dt;
      if (m.age >= m.maxAge) {
        m.active = false;
        this._m.makeScale(0, 0, 0);
        this.mistMesh.setMatrixAt(i, this._m);
        mistDirty = true;
        continue;
      }
      const p = m.age / m.maxAge;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.z += m.vz * dt;
      m.vx *= Math.exp(-dt * 2.5);
      m.vz *= Math.exp(-dt * 2.5);
      const sz = (m.sizeStart + (m.sizeEnd - m.sizeStart) * p) * Math.sin(p * Math.PI);
      this._p.set(m.x, m.y, m.z);
      this._q.copy(ctx.camQuat);
      this._qYaw.setFromAxisAngle(_zAxis, m.rot + p * 0.4);
      this._q.multiply(this._qYaw);
      this._s.set(sz, sz, 1);
      this._m.compose(this._p, this._q, this._s);
      this.mistMesh.setMatrixAt(i, this._m);
      mistDirty = true;
    }
    if (mistDirty) this.mistMesh.instanceMatrix.needsUpdate = true;
  }

  private updateTransfers(
    dt: number,
    list: TransferPrintInstance[],
    mesh: THREE.InstancedMesh,
    fadeArr: Float32Array,
    fadeAttr: THREE.InstancedBufferAttribute
  ): void {
    let dirty = false;
    for (let i = 0; i < this.maxTransfer; i++) {
      const p = list[i];
      if (!p.active) {
        if (fadeArr[i] !== 0) {
          fadeArr[i] = 0;
          this._m.makeScale(0, 0, 0);
          mesh.setMatrixAt(i, this._m);
          dirty = true;
        }
        continue;
      }
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        fadeArr[i] = 0;
        this._m.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, this._m);
        dirty = true;
        continue;
      }
      const lifeRatio = p.age / p.maxAge;
      const fade = lifeRatio > 0.6 ? 1 - (lifeRatio - 0.6) / 0.4 : 1;
      fadeArr[i] = p.baseAlpha * fade * fade;
      this._nrm.set(p.nx, p.ny, p.nz).normalize();
      this._qSlope.setFromUnitVectors(this._up, this._nrm);
      this._qYaw.setFromAxisAngle(this._up, p.yaw);
      this._q.copy(this._qSlope).multiply(this._qYaw);
      this._p.set(p.x, p.y, p.z);
      this._s.set(p.scaleX, 1, p.scaleZ);
      this._m.compose(this._p, this._q, this._s);
      mesh.setMatrixAt(i, this._m);
      dirty = true;
    }
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
      fadeAttr.needsUpdate = true;
    }
  }

  public clear(): void {
    this._m.makeScale(0, 0, 0);
    for (let i = 0; i < this.maxTransfer; i++) {
      this.leftTransfers[i].active = false;
      this.rightTransfers[i].active = false;
      this.leftFadeArr[i] = 0;
      this.rightFadeArr[i] = 0;
      this.leftTransferMesh.setMatrixAt(i, this._m);
      this.rightTransferMesh.setMatrixAt(i, this._m);
    }
    this.leftIdx = 0;
    this.rightIdx = 0;
    this.leftTransferMesh.instanceMatrix.needsUpdate = true;
    this.rightTransferMesh.instanceMatrix.needsUpdate = true;
    this.leftFadeAttr.needsUpdate = true;
    this.rightFadeAttr.needsUpdate = true;

    for (let i = 0; i < this.maxSplats; i++) {
      this.splats[i].active = false;
      this.splatFadeArr[i] = 0;
      this.splatMesh.setMatrixAt(i, this._m);
    }
    this.splatIdx = 0;
    this.splatMesh.instanceMatrix.needsUpdate = true;
    this.splatFadeAttr.needsUpdate = true;

    for (let i = 0; i < this.maxFans; i++) {
      this.fans[i].active = false;
      this.fanIntArr[i] = 0;
      this.fanMesh.setMatrixAt(i, this._m);
    }
    this.fanIdx = 0;
    this.fanMesh.instanceMatrix.needsUpdate = true;
    this.fanIntAttr.needsUpdate = true;

    for (let i = 0; i < this.maxBubbles; i++) {
      this.bubbles[i].active = false;
      this.bubbleIntArr[i] = 0;
      this.bubbleMesh.setMatrixAt(i, this._m);
    }
    this.bubbleIdx = 0;
    this.bubbleMesh.instanceMatrix.needsUpdate = true;
    this.bubbleIntAttr.needsUpdate = true;

    for (let i = 0; i < this.maxStreaks; i++) {
      this.streaks[i].active = false;
      this.streakAlphaArr[i] = 0;
    }
    this.streakIdx = 0;
    this.streakAlphaAttr.needsUpdate = true;

    for (let i = 0; i < this.maxMudClods; i++) {
      this.mudClods[i].active = false;
      this.mudMesh.setMatrixAt(i, this._m);
    }
    this.mudIdx = 0;
    this.mudMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.maxMist; i++) {
      this.mists[i].active = false;
      this.mistMesh.setMatrixAt(i, this._m);
    }
    this.mistIdx = 0;
    this.mistMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.group.clear();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}
