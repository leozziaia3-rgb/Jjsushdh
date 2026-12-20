/**
 * Pure, decoupled mathematics kernel for the hyperrealistic Meteor Cataclysm power.
 * Zero Three.js dependencies so every trajectory, fractal lightning generator,
 * 4-phase stepped-leader discharge envelope, terrain normal estimator, ground crawler
 * generator, and double-flash light curve is verified in node:test.
 */

export interface VerticalDropCoords {
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

/**
 * Guarantees strictly vertical meteor descent (dx === 0, dz === 0) directly over
 * the exact target footprint, eliminating diagonal sky drift.
 */
export function computeVerticalDropCoords(
  targetX: number,
  targetY: number,
  targetZ: number,
  altitude = 94
): VerticalDropCoords {
  return {
    startX: targetX,
    startY: targetY + Math.max(10, altitude),
    startZ: targetZ,
    targetX,
    targetY,
    targetZ,
  };
}

/**
 * Hypervelocity vertical descent curve in [0, 1]:
 *  - Early sky rupture beat (0..0.14): deliberate heavy drop out of storm vortex
 *  - Mid/late plunge (0.14..1.0): brutal accelerating atmospheric dive
 * Monotonically increasing with exact endpoints 0 -> 0 and 1 -> 1.
 */
export function computeVerticalDescentProgress(t01: number): number {
  const t = Math.max(0, Math.min(1, t01));
  return 0.12 * t * t + 0.88 * Math.pow(t, 2.35);
}

/**
 * Central-difference unit normal [nx, ny, nz] for a heightfield sample.
 * Always points upward (ny > 0) for physical flame base / ember bed alignment.
 */
export function computeTerrainNormal(
  hLeft: number,
  hRight: number,
  hBack: number,
  hFront: number,
  step = 0.5
): [number, number, number] {
  const s = Math.max(0.01, step);
  const dx = (hLeft - hRight) / (2 * s);
  const dz = (hBack - hFront) / (2 * s);
  const invLen = 1 / Math.hypot(dx, 1, dz);
  return [dx * invLen, invLen, dz * invLen];
}

/**
 * Authentic multi-stroke lightning re-strike envelope (2 to 4 sharp pulses on the
 * exact same ionized channel before fading into glowing plasma remnants).
 */
export function evaluateLightningRestrike(
  ageSec: number,
  maxAgeSec: number,
  pulseCount = 3,
  seed = 0.37
): number {
  if (maxAgeSec <= 0 || ageSec < 0 || ageSec >= maxAgeSec) return 0;
  const u = ageSec / maxAgeSec;
  const n = Math.max(1, Math.min(4, Math.round(pulseCount)));
  const decay = Math.pow(1.0 - u, 0.65);

  let peak = 0;
  for (let i = 0; i < n; i++) {
    const jitter = Math.sin(seed * 41.7 + i * 19.3) * 0.045;
    const center = (i + 0.16) / n + jitter;
    const strength = i === 0 ? 1.0 : Math.pow(0.76, i);
    const width = i === 0 ? 0.095 : 0.068;
    const d = u - center;
    const pulse = d < 0 ? Math.exp(-d * d / (width * width * 0.22)) : Math.exp(-d / (width * 1.15));
    const val = pulse * strength;
    if (val > peak) peak = val;
  }
  return Math.max(0, Math.min(1, peak * decay * 1.15));
}

export type LightningPhaseKind = 'leader' | 'return' | 'restrike' | 'afterglow' | 'done';

export interface LightningPhaseSample {
  phase: LightningPhaseKind;
  /** Fraction [0..1] of the channel revealed descending from sky origin (0) to ground (1) */
  leaderProgress: number;
  /** Bottom-to-top blazing return stroke front position [0..1] (0=ground, 1=sky reached) */
  returnFront: number;
  /** Overall normalized brightness multiplier [0..1] */
  intensity: number;
  /** Peak blinding white-blue return stroke ionization factor [0..1] */
  returnFlash: number;
  /** Broken plasma bead afterglow factor peaking during final dissipation [0..1] */
  beadGlow: number;
}

/**
 * 4-Phase Physical Atmospheric Discharge Envelope:
 *  1. Stepped leader (0.00..0.22): faint cyan-violet probing descent from storm vortex
 *  2. Return stroke (0.22..0.34): explosive blinding flash racing bottom-to-top
 *  3. Multi-pulse re-strike (0.34..0.78): 2-4 sharp flickers on the exact same channel
 *  4. Plasma bead afterglow (0.78..1.00): hot glowing knots lingering & fading in soot
 */
export function evaluateLightningPhase(
  ageSec: number,
  maxAgeSec: number,
  pulseCount = 3,
  seed = 0.37
): LightningPhaseSample {
  if (maxAgeSec <= 0 || ageSec < 0 || ageSec >= maxAgeSec) {
    return { phase: 'done', leaderProgress: 0, returnFront: 0, intensity: 0, returnFlash: 0, beadGlow: 0 };
  }
  const u = ageSec / maxAgeSec;

  if (u < 0.22) {
    const lu = u / 0.22;
    // Slight stepped hesitations mimicking real dielectric breakdown leader hops
    const stepped = lu + Math.sin(lu * Math.PI * 10 + seed * 17.3) * 0.032 * (1 - lu);
    const progress = Math.max(0.02, Math.min(1, stepped));
    const flicker = 0.72 + 0.28 * Math.sin(u * 135 + seed * 23.1);
    return {
      phase: 'leader',
      leaderProgress: progress,
      returnFront: 0,
      intensity: (0.22 + 0.26 * lu) * flicker,
      returnFlash: 0,
      beadGlow: 0,
    };
  }

  if (u < 0.34) {
    const ru = (u - 0.22) / 0.12;
    const returnFront = Math.min(1, Math.pow(ru, 0.52));
    const flash = Math.sin(Math.min(1, ru * 1.45) * Math.PI * 0.5) * (1 - ru * 0.22);
    return {
      phase: 'return',
      leaderProgress: 1,
      returnFront,
      intensity: Math.max(0, Math.min(1, 0.65 + flash * 0.35)),
      returnFlash: Math.max(0, Math.min(1, flash)),
      beadGlow: 0,
    };
  }

  if (u < 0.78) {
    const localAge = (u - 0.34) * maxAgeSec;
    const localDur = 0.44 * maxAgeSec;
    const restrike = evaluateLightningRestrike(localAge, localDur, pulseCount, seed + 0.19);
    const baseChannel = 0.14 * (1 - (u - 0.34) / 0.44);
    return {
      phase: 'restrike',
      leaderProgress: 1,
      returnFront: 1,
      intensity: Math.max(0, Math.min(1, baseChannel + restrike * 0.88)),
      returnFlash: Math.max(0, Math.min(1, restrike * 0.72)),
      beadGlow: 0.18 * (1 - restrike),
    };
  }

  const au = (u - 0.78) / 0.22;
  const fade = Math.pow(1 - au, 1.45);
  const beadEnv = Math.sin(au * Math.PI) * 0.85 + fade * 0.35;
  return {
    phase: 'afterglow',
    leaderProgress: 1,
    returnFront: 1,
    intensity: Math.max(0, fade * 0.42),
    returnFlash: 0,
    beadGlow: Math.max(0, Math.min(1, beadEnv * fade * 1.4)),
  };
}

export interface DoubleFlashSample {
  /** Normalized HDR flash intensity [0..1] */
  intensity: number;
  /** Linear RGB tint: prompt blue-white -> brief smoky dip -> molten crimson-amber */
  r: number;
  g: number;
  b: number;
}

/**
 * Physical bolide/airburst double-flash light signature:
 *  - Prompt flash (0.00..0.07s): blinding blue-white shock ionization
 *  - Dust occlusion dip (0.07..0.14s): brief absorbing soot drop for stark contrast
 *  - Thermal surge (0.14..1.4s): roaring deep amber-gold fireball rolling outward
 */
export function evaluateDoubleFlashLight(ageSec: number): DoubleFlashSample {
  if (ageSec < 0 || ageSec > 3.2) return { intensity: 0, r: 0, g: 0, b: 0 };
  const t = ageSec;
  const prompt = Math.exp(-Math.pow((t - 0.025) / 0.032, 2.0));
  const surge = t < 0.12
    ? 0
    : Math.min(1, (t - 0.12) / 0.12) * Math.exp(-(t - 0.12) * 2.15);

  const intensity = Math.max(0, Math.min(1.2, prompt * 1.15 + surge * 0.88));
  const blueMix = prompt / Math.max(0.001, prompt + surge);
  const r = blueMix * 0.88 + (1 - blueMix) * 1.0;
  const g = blueMix * 0.94 + (1 - blueMix) * 0.36;
  const b = blueMix * 1.0 + (1 - blueMix) * 0.08;
  return { intensity, r, g, b };
}

/**
 * Breathing organic charge aura intensity envelope (never flat linear).
 */
export function evaluateAuraBreath(charge01: number, timeSec: number): number {
  const c = Math.max(0, Math.min(1, charge01));
  const freq = 2.2 + c * 4.4;
  const breath = 0.86 + 0.14 * Math.sin(timeSec * freq);
  return Math.max(0, Math.min(1, Math.pow(c, 0.82) * breath));
}

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

export interface FractalBoltResult {
  segmentCount: number;
}

/**
 * Deterministic high-density recursive Brownian-bridge fractal lightning generator.
 * Produces a finely kinked primary channel (32+ trunk segments, level 0), secondary
 * forks (level 1), and ultra-fine capillary streamer branches (level 2) into
 * pre-allocated flat typed arrays. Optional `outProgress` tracks sky->ground order
 * for stepped-leader animation, and `outBead` stores angular bend/bead energy.
 */
export function generateFractalLightning(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  roughness: number,
  seed: number,
  maxSegments: number,
  outSegments: Float32Array,
  outHalfWidths: Float32Array,
  outDepth: Float32Array,
  outProgress?: Float32Array,
  outBead?: Float32Array
): FractalBoltResult {
  let segCount = 0;

  const vx = x1 - x0;
  const vy = y1 - y0;
  const vz = z1 - z0;
  const totalLen = Math.hypot(vx, vy, vz) || 1.0;
  const dx = vx / totalLen;
  const dy = vy / totalLen;
  const dz = vz / totalLen;

  const refX = Math.abs(dy) > 0.9 ? 1 : 0;
  const refY = Math.abs(dy) > 0.9 ? 0 : 1;
  const refZ = 0;

  let p1x = dy * refZ - dz * refY;
  let p1y = dz * refX - dx * refZ;
  let p1z = dx * refY - dy * refX;
  const p1L = Math.hypot(p1x, p1y, p1z) || 1.0;
  p1x /= p1L; p1y /= p1L; p1z /= p1L;

  const p2x = dy * p1z - dz * p1y;
  const p2y = dz * p1x - dx * p1z;
  const p2z = dx * p1y - dy * p1x;

  let rngCounter = seed * 37.13 + 1.1;
  const randSigned = () => {
    rngCounter += 1.73;
    return hash01(rngCounter) * 2.0 - 1.0;
  };
  const rand01 = () => {
    rngCounter += 1.37;
    return hash01(rngCounter);
  };

  const pushSeg = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    hw: number, depth: number,
    prog: number, bead: number
  ) => {
    if (segCount >= maxSegments) return;
    const o = segCount * 6;
    outSegments[o] = ax;
    outSegments[o + 1] = ay;
    outSegments[o + 2] = az;
    outSegments[o + 3] = bx;
    outSegments[o + 4] = by;
    outSegments[o + 5] = bz;
    outHalfWidths[segCount] = hw;
    outDepth[segCount] = depth;
    if (outProgress) outProgress[segCount] = Math.max(0, Math.min(1, prog));
    if (outBead) outBead[segCount] = Math.max(0, Math.min(1, bead));
    segCount++;
  };

  const subdivide = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    amp: number,
    iters: number,
    baseWidth: number,
    depth: number,
    pStart: number,
    pEnd: number
  ) => {
    if (iters <= 0 || segCount >= maxSegments) {
      // Slight natural plasma thickness swell & kink energy per segment
      const segDx = bx - ax, segDy = by - ay, segDz = bz - az;
      const segLen = Math.hypot(segDx, segDy, segDz) || 1;
      const align = Math.abs((segDx * dx + segDy * dy + segDz * dz) / segLen);
      const kinkEnergy = Math.max(0, Math.min(1, (1 - align) * 2.6 + rand01() * 0.32));
      const swell = 0.88 + 0.34 * rand01();
      pushSeg(ax, ay, az, bx, by, bz, baseWidth * swell, depth, 0.5 * (pStart + pEnd), kinkEnergy);
      return;
    }

    const r1 = randSigned();
    const r2 = randSigned();
    const mx = 0.5 * (ax + bx) + (p1x * r1 + p2x * r2) * amp;
    const my = 0.5 * (ay + by) + (p1y * r1 + p2y * r2) * amp * 0.40;
    const mz = 0.5 * (az + bz) + (p1z * r1 + p2z * r2) * amp;
    const pMid = 0.5 * (pStart + pEnd);

    // Taper smoothly down channel while keeping strong trunk presence
    const childW = baseWidth * (depth === 0 ? 0.965 : depth === 1 ? 0.86 : 0.78);
    subdivide(ax, ay, az, mx, my, mz, amp * 0.53, iters - 1, baseWidth, depth, pStart, pMid);
    subdivide(mx, my, mz, bx, by, bz, amp * 0.53, iters - 1, childW, depth, pMid, pEnd);

    // Spawn secondary & tertiary capillary fork branches organically at joints
    const branchThreshold = depth === 0 ? -0.22 : 0.16;
    if (depth < 2 && iters >= 2 && segCount < maxSegments - 10 && randSigned() > branchThreshold) {
      const segLen = Math.hypot(bx - ax, by - ay, bz - az);
      const fLen = segLen * (depth === 0 ? (1.25 + rand01() * 0.85) : (0.95 + rand01() * 0.65));
      const sideSign = randSigned() >= 0 ? 1 : -1;
      const fx = mx + (dx * 0.68 + p1x * sideSign * (0.48 + rand01() * 0.52) + p2x * randSigned() * 0.65) * fLen;
      const fy = my + (dy * 0.72 + randSigned() * 0.28) * fLen;
      const fz = mz + (dz * 0.68 + p1z * sideSign * (0.48 + rand01() * 0.52) + p2z * randSigned() * 0.65) * fLen;
      const forkSpan = (depth === 0 ? 0.16 : 0.10) * (1 - pMid * 0.45);
      subdivide(
        mx, my, mz, fx, fy, fz,
        amp * 0.50,
        depth === 0 ? Math.max(2, iters - 2) : Math.max(1, iters - 2),
        baseWidth * (depth === 0 ? 0.44 : 0.40),
        depth + 1,
        pMid,
        Math.min(1, pMid + forkSpan)
      );
    }
  };

  // High-density 5-iteration subdivision when buffer allows (>= 128 segs), else 4-iter for tight buffers
  const trunkIters = maxSegments >= 128 ? 5 : 4;
  subdivide(x0, y0, z0, x1, y1, z1, roughness, trunkIters, 0.36, 0, 0.0, 1.0);

  return { segmentCount: segCount };
}

/**
 * Generates jagged horizontal surface lightning arcs ("ground crawlers") racing
 * radially across the terrain heightfield right where a primary bolt strikes.
 */
export function generateGroundCrawlers(
  ix: number,
  iz: number,
  radius: number,
  seed: number,
  maxSegments: number,
  getGroundHeight: (x: number, z: number) => number,
  outSegments: Float32Array,
  outHalfWidths: Float32Array,
  outDepth: Float32Array,
  outProgress: Float32Array,
  outBead: Float32Array
): FractalBoltResult {
  let segCount = 0;
  const arcCount = 3 + (Math.floor(hash01(seed * 7.1) * 3) % 3); // 3..5 radial crawlers
  const segsPerArc = Math.max(4, Math.min(8, Math.floor(maxSegments / arcCount)));

  for (let a = 0; a < arcCount && segCount < maxSegments; a++) {
    const baseAngle = (a / arcCount) * Math.PI * 2 + (hash01(seed * 13.7 + a * 5.1) - 0.5) * 0.65;
    const arcLen = radius * (0.65 + hash01(seed * 19.3 + a * 3.7) * 0.72);
    let px = ix;
    let pz = iz;
    let py = getGroundHeight(px, pz) + 0.16;

    for (let s = 0; s < segsPerArc && segCount < maxSegments; s++) {
      const f = (s + 1) / segsPerArc;
      const jitter = (hash01(seed * 29.1 + a * 41.3 + s * 7.9) - 0.5) * 0.55;
      const ang = baseAngle + jitter;
      const stepR = (arcLen / segsPerArc) * (0.85 + hash01(seed * 3.3 + s * 11.7) * 0.35);
      const nx = px + Math.cos(ang) * stepR;
      const nz = pz + Math.sin(ang) * stepR;
      const ny = getGroundHeight(nx, nz) + 0.14 + hash01(seed * 43.1 + a * 9.3 + s * 5.7) * 0.12;

      const o = segCount * 6;
      outSegments[o] = px;
      outSegments[o + 1] = py;
      outSegments[o + 2] = pz;
      outSegments[o + 3] = nx;
      outSegments[o + 4] = ny;
      outSegments[o + 5] = nz;
      outHalfWidths[segCount] = (0.14 * (1 - f * 0.68));
      outDepth[segCount] = s > segsPerArc * 0.55 ? 2 : 1;
      // Crawlers ignite right as return stroke starts (0.95..1.0)
      outProgress[segCount] = Math.min(1, 0.90 + f * 0.10);
      outBead[segCount] = Math.max(0.2, Math.abs(jitter) * 2.2);
      segCount++;

      px = nx; py = ny; pz = nz;
    }
  }

  return { segmentCount: segCount };
}
