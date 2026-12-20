/**
 * Pure, decoupled physics & mathematics kernel for hyperrealistic volcanic rock,
 * turbulent combustion flames, and pyroclastic smoke rendering.
 * Zero Three.js dependencies so every formula runs deterministically in node:test.
 *
 * Implements:
 *  - Planck spectral blackbody radiator B_lambda(T) with AgX chrominance preservation
 *  - Stefan-Boltzmann T^4 exitance scaling (soft-compressed for real-time HDR headroom)
 *  - 3D Worley / Voronoi cellular fracture field (F1, F2, F2-F1, plate cell normal & ID)
 *  - Periodic Perlin-Worley cloud/pyroclastic density (Nubis / Horizon architecture)
 *  - Divergence-free 2D curl-noise velocity field
 *  - Beer-Lambert transmittance, dual-lobe Henyey-Greenstein phase, and Wrenninge
 *    3-octave multiple scattering approximation for carbon-soot smoke plumes.
 */

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface Voronoi3Result {
  /** Nearest cell distance (F1) */
  f1: number;
  /** Second nearest cell distance (F2) */
  f2: number;
  /** True fracture fissure distance (F2 - F1): 0 exactly along cleavage boundary */
  edge: number;
  /** Deterministic cell identifier in [0, 1) */
  cellId: number;
  /** Closest cell center offset vector relative to query point (used to tilt basalt plates) */
  toCenterX: number;
  toCenterY: number;
  toCenterZ: number;
  /** Unit normal perpendicular to the bisector plane separating F1 and F2 */
  bisectorX: number;
  bisectorY: number;
  bisectorZ: number;
}

const PLANCK_C2_NM_K = 14387773.5; // h*c / k_B in nm * K

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Exact normalized Planck spectral radiance ratio at wavelength lambdaNm (nanometers)
 * and temperature kelvin (K), normalized so peak response stays well-scaled for real-time HDR.
 */
export function planckSpectral(lambdaNm: number, kelvin: number): number {
  const T = Math.max(400, kelvin);
  const x = Math.min(80, PLANCK_C2_NM_K / (lambdaNm * T));
  const denom = Math.expm1(x);
  if (denom <= 0) return 0;
  // Relative intensity proportional to lambda^-5 / (exp(hc/(lambda k T)) - 1)
  const l = lambdaNm * 1e-3; // micrometers for numerical stability
  const l5 = l * l * l * l * l;
  return 1.0 / (l5 * denom);
}

/**
 * Physical Planck blackbody radiator converted to linear RGB with optional AgX
 * chroma preservation (counteracts AgX's highlight-inset desaturation of saturated
 * red-orange fire/magma into pastel peach/salmon).
 */
export function blackbodyToLinearRgb(
  kelvin: number,
  agxChromaPreserve = 1.0
): [number, number, number] {
  const T = Math.max(550, Math.min(6500, kelvin));
  // Narrow-band spectral primaries matching Rec.709/sRGB chromaticities
  const rRaw = planckSpectral(615, T);
  const gRaw = planckSpectral(542, T);
  const bRaw = planckSpectral(460, T);

  const maxC = Math.max(1e-12, rRaw, gRaw, bRaw);
  let r = rRaw / maxC;
  let g = gRaw / maxC;
  let b = bRaw / maxC;

  // AgX inset matrix pushes warm linear mid-high oranges toward pale peach; raising
  // green/blue with higher exponent below ~2600K retains deep cherry->amber->gold richness
  if (agxChromaPreserve > 0) {
    const k = clamp01((2750 - T) / 1850) * agxChromaPreserve;
    g = Math.pow(Math.max(0, g), 1.0 + 0.58 * k);
    b = Math.pow(Math.max(0, b), 1.0 + 1.15 * k);
  }

  return [r, g, b];
}

/**
 * Stefan-Boltzmann-inspired radiant exitance curve (T / T_ref)^4 softly compressed
 * for linear HDR rendering so glowing molten crevices punch crisply without whiteout.
 */
export function stefanBoltzmannRadiance(kelvin: number, refKelvin = 1650): number {
  const ratio = Math.max(0, kelvin) / Math.max(100, refKelvin);
  const raw = ratio * ratio * ratio * ratio;
  // Soft knee compression keeps 3000K dazzling without washing entire screen under AgX
  return raw / (1.0 + raw * 0.14);
}

/** Deterministic integer hash producing uniform [0, 1). */
export function hash3Unit(ix: number, iy: number, iz: number, seed = 0): number {
  let n = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 2147483647) ^ Math.imul(Math.floor(seed * 131), 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

/** Periodic integer 2D hash for seamless tileable noise atlases. */
export function hash2Periodic(ix: number, iy: number, period: number, seed = 0): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(Math.floor(seed * 97), 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

/** Smoothly tiled 2D value noise in [0, 1]. */
export function tileValueNoise2(u: number, v: number, period: number, seed = 0): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  // Quintic C2 fade (Inigo Quilez) eliminates grid derivative creases in normal maps
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/** Multi-octave seamless C2 fractional Brownian motion in [0, 1]. */
export function tileFbm2(u: number, v: number, basePeriod: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileValueNoise2(u, v, p, seed + i * 19.7);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

/** Tileable inverted Worley cellular billow (1 - F1)^2 for authentic cauliflower cloud lobes. */
export function tileWorleyBillow2(u: number, v: number, cells: number, seed = 0): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  let minD2 = 9.0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const jx = hash2Periodic(cx, cy, cells, seed) * 0.86 + 0.07;
      const jy = hash2Periodic(cx, cy, cells, seed + 17.3) * 0.86 + 0.07;
      const dx = ox + jx - fx;
      const dy = oy + jy - fy;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2) minD2 = d2;
    }
  }
  const d = Math.min(1, Math.sqrt(minD2));
  const inv = 1.0 - d;
  return inv * inv;
}

/** Remap utility matching GLSL/Nubis Perlin-Worley synthesis. */
export function remapClamped(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number {
  const t = clamp01((v - inMin) / Math.max(1e-6, inMax - inMin));
  return outMin + t * (outMax - outMin);
}

/**
 * Nubis / Horizon Zero Dawn style Perlin-Worley hybrid density.
 * Produces tight billowing cauliflower knots with crisp eroded voids.
 */
export function tilePerlinWorley2(u: number, v: number, basePeriod: number, seed = 0): number {
  const perlin = tileFbm2(u, v, basePeriod, 5, seed);
  const worley =
    tileWorleyBillow2(u, v, basePeriod, seed + 31.1) * 0.625 +
    tileWorleyBillow2(u, v, basePeriod * 2, seed + 61.7) * 0.25 +
    tileWorleyBillow2(u, v, basePeriod * 4, seed + 97.3) * 0.125;
  return clamp01(remapClamped(perlin, -(1.0 - worley) * 0.85, 1.0, 0.0, 1.0));
}

/**
 * True analytical 3D Worley / Voronoi fracture evaluator returning exact F1, F2,
 * fracture edge distance (F2 - F1), cell center offset, and bisector normal.
 * Used directly to sculpt real angular basalt armor plates and sunken magma canyons.
 */
export function voronoi3Fracture(
  x: number,
  y: number,
  z: number,
  frequency: number,
  seed = 1,
  jitter = 0.82
): Voronoi3Result {
  const px = x * frequency;
  const py = y * frequency;
  const pz = z * frequency;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;

  let d1Sq = 1e9;
  let d2Sq = 1e9;
  let c1x = 0, c1y = 0, c1z = 0;
  let c2x = 0, c2y = 0, c2z = 0;
  let id1 = 0;

  for (let oz = -1; oz <= 1; oz++) {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = ix + ox;
        const cy = iy + oy;
        const cz = iz + oz;
        const rx = 0.5 + (hash3Unit(cx, cy, cz, seed) - 0.5) * jitter;
        const ry = 0.5 + (hash3Unit(cx, cy, cz, seed + 13.7) - 0.5) * jitter;
        const rz = 0.5 + (hash3Unit(cx, cy, cz, seed + 29.3) - 0.5) * jitter;
        const dx = ox + rx - fx;
        const dy = oy + ry - fy;
        const dz = oz + rz - fz;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < d1Sq) {
          d2Sq = d1Sq;
          c2x = c1x; c2y = c1y; c2z = c1z;
          d1Sq = distSq;
          c1x = dx; c1y = dy; c1z = dz;
          id1 = hash3Unit(cx, cy, cz, seed + 53.9);
        } else if (distSq < d2Sq) {
          d2Sq = distSq;
          c2x = dx; c2y = dy; c2z = dz;
        }
      }
    }
  }

  // True perpendicular distance to the Voronoi cell wall (Inigo Quilez exact edge distance!)
  // Replaces naive F2-F1 with geometrically uniform crack widths across all 3D angles.
  const mx = 0.5 * (c1x + c2x);
  const my = 0.5 * (c1y + c2y);
  const mz = 0.5 * (c1z + c2z);
  const bx = c2x - c1x;
  const by = c2y - c1y;
  const bz = c2z - c1z;
  const bLen = Math.hypot(bx, by, bz) || 1e-6;
  const nbx = bx / bLen;
  const nby = by / bLen;
  const nbz = bz / bLen;
  const exactEdge = Math.max(0, mx * nbx + my * nby + mz * nbz);

  return {
    f1: Math.sqrt(d1Sq),
    f2: Math.sqrt(d2Sq),
    edge: exactEdge,
    cellId: id1,
    toCenterX: c1x,
    toCenterY: c1y,
    toCenterZ: c1z,
    bisectorX: nbx,
    bisectorY: nby,
    bisectorZ: nbz,
  };
}

/**
 * Divergence-free 2D curl-noise velocity vector (dPsi/dv, -dPsi/du) from seamless FBM potential.
 * Guarantees incompressible vortical swirls in smoke & flame turbulence atlases.
 */
export function tileCurl2(
  u: number,
  v: number,
  basePeriod: number,
  seed = 0,
  eps = 1 / 256
): [number, number] {
  const n = tileFbm2(u, v + eps, basePeriod, 4, seed);
  const s = tileFbm2(u, v - eps, basePeriod, 4, seed);
  const e = tileFbm2(u + eps, v, basePeriod, 4, seed);
  const w = tileFbm2(u - eps, v, basePeriod, 4, seed);
  const dPsiDy = (n - s) / (2 * eps);
  const dPsiDx = (e - w) / (2 * eps);
  return [dPsiDy, -dPsiDx];
}

/** Beer-Lambert optical transmittance T = exp(-sigma * opticalDepth). */
export function beerLambertTransmittance(opticalDepth: number, extinction = 1.0): number {
  return Math.exp(-Math.max(0, opticalDepth) * Math.max(0, extinction));
}

/** Henyey-Greenstein phase function HG(cosTheta, g). */
export function henyeyGreenstein(cosTheta: number, g: number): number {
  const gg = g * g;
  const mu = Math.max(-1, Math.min(1, cosTheta));
  const denom = Math.pow(Math.max(1e-4, 1.0 + gg - 2.0 * g * mu), 1.5);
  return (1.0 - gg) / (4.0 * Math.PI * denom);
}

/** Dual-lobe HG phase combining sharp forward silver-lining scatter and subtle back-scatter. */
export function dualLobeHenyeyGreenstein(
  cosTheta: number,
  gForward = 0.62,
  gBack = -0.22,
  backWeight = 0.25
): number {
  const w = clamp01(backWeight);
  return (1.0 - w) * henyeyGreenstein(cosTheta, gForward) + w * henyeyGreenstein(cosTheta, gBack);
}

/**
 * Wrenninge (Production Volume Rendering) 3-octave multiple scattering approximation.
 * Prevents thick pyroclastic soot plumes from clipping to flat black or flat salmon.
 */
export function wrenningeMultiScatter(
  opticalDepth: number,
  cosTheta: number,
  extinction = 1.0,
  octaves = 3,
  attenuationA = 0.55,
  contributionB = 0.45,
  eccentricityC = 0.48
): number {
  let sum = 0;
  let a = 1.0;
  let b = 1.0;
  let c = 1.0;
  for (let i = 0; i < octaves; i++) {
    const phase = henyeyGreenstein(cosTheta, 0.58 * c);
    const trans = beerLambertTransmittance(opticalDepth, extinction * b);
    sum += a * phase * trans;
    a *= attenuationA;
    b *= contributionB;
    c *= eccentricityC;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// COMBUSTION DYNAMICS & 3-ARCHETYPE SPARK / EMBER PHYSICS KERNEL
// ---------------------------------------------------------------------------

/**
 * Cetegen / Bejan empirical pool-fire puffing frequency (Hz):
 *   f_puff ≈ 0.48 * sqrt(g / D)
 * Smaller flames flutter nervously (~2.2-3.5 Hz); massive crater bonfires pulse slowly (~0.9-1.5 Hz).
 */
export function cetegenPuffFrequency(diameterMeters: number, gravity = 9.81): number {
  const D = Math.max(0.2, diameterMeters);
  return 0.48 * Math.sqrt(Math.max(0.1, gravity) / D);
}

/**
 * Returns asymmetric toroidal puffing envelope in [0, 1] with sharp ignition surge
 * and smoother relaxation tail (matches real pool-fire vortex shedding cycles).
 */
export function cetegenPuffPulse(timeSec: number, diameterMeters: number, phase = 0): number {
  const f = cetegenPuffFrequency(diameterMeters);
  const u = ((timeSec * f + phase) % 1 + 1) % 1;
  // Asymmetric saw-wave smoothed into sharp rise (0..0.28) and gradual decay (0.28..1.0)
  const rise = u < 0.28 ? Math.sin((u / 0.28) * Math.PI * 0.5) : Math.pow(1.0 - (u - 0.28) / 0.72, 1.45);
  return clamp01(rise);
}

/**
 * Nonlinear buoyant gas upward velocity v_y(y) = sqrt(v0^2 + 2 * a_buoy * y).
 * Lower fuel bed rises slowly & broadly; upper tips accelerate & whip tightly.
 */
export function buoyancyVelocity(y01: number, v0 = 0.65, accel = 5.2): number {
  const y = Math.max(0, y01);
  return Math.sqrt(v0 * v0 + 2.0 * accel * y);
}

/**
 * Time-warped vertical advection coordinate compensating for buoyant acceleration
 * so rising turbulence filaments naturally stretch longer toward the tip.
 */
export function buoyancyAdvectionY(y01: number): number {
  const y = clamp01(y01);
  // Integrating 1 / sqrt(v0^2 + 2ay) yields a concave sqrt-like map compressing bottom & stretching top
  return Math.pow(y, 0.72);
}

/**
 * Hollow diffusion-flame mixture fraction reaction sheet response.
 *  - z > zStoich + halfWidth: dark oxygen-starved pyrolysis fuel pocket inside the base
 *  - |z - zStoich| <= halfWidth: blinding thin stoichiometric reaction sheet (peak heat!)
 *  - z < zStoich - halfWidth: cooler soot-laden outer veil transitioning to black carbon
 * Returns [sheetIntensity01, isPyrolysisCore01, sootFraction01].
 */
export function mixtureFractionSheet(
  mixtureZ: number,
  zStoich = 0.58,
  halfWidth = 0.19
): [number, number, number] {
  const z = clamp01(mixtureZ);
  const w = Math.max(0.03, halfWidth);
  const diff = (z - zStoich) / w;
  const sheet = Math.exp(-diff * diff * 2.15);
  const pyrolysis = z > zStoich ? clamp01((z - zStoich) / Math.max(0.05, 1.0 - zStoich)) : 0;
  const soot = z < zStoich ? clamp01((zStoich - z) / Math.max(0.05, zStoich)) : 0;
  return [sheet, pyrolysis, soot];
}

export interface ThermalPlumeSource {
  x: number;
  y: number;
  z: number;
  scale: number;
  intensity: number;
}

/**
 * Evaluates coupled 3D thermal updraft velocity vector from a single active fire column:
 *  - Base (y < 0.7*scale): radial inflow suction pulls sparks IN toward the flame root!
 *  - Core column: strong Gaussian vertical buoyancy jet accelerates sparks upward.
 *  - Upper crown (y > 2.6*scale): toroidal mushroom divergence flings cooling embers outward.
 */
export function sampleThermalPlumeVelocity(
  px: number,
  py: number,
  pz: number,
  fire: ThermalPlumeSource
): [number, number, number] {
  const dx = px - fire.x;
  const dz = pz - fire.z;
  const dy = py - fire.y;
  const s = Math.max(0.4, fire.scale);
  if (dy < -0.5 || dy > s * 6.5) return [0, 0, 0];

  const rSq = dx * dx + dz * dz;
  const r = Math.sqrt(rSq);
  const plumeR = s * (0.72 + Math.max(0, dy) * 0.24);
  const radialFalloff = Math.exp(-rSq / Math.max(0.25, plumeR * plumeR * 1.45));
  const vertNorm = Math.max(0, dy) / (s * 4.5);
  const vertFalloff = Math.max(0, 1.0 - vertNorm * vertNorm);

  // Buoyancy lift peaks inside core and tapers gently at the crown
  const vy = (4.8 + fire.intensity * 3.6) * radialFalloff * vertFalloff;

  // Radial inflow near fuel bed vs outward toroidal mushroom roll-up near top
  let vr = 0;
  if (r > 0.05) {
    const heightRatio = dy / (s * 2.2);
    if (heightRatio < 0.65) {
      // Suction toward the flame base
      vr = -2.1 * (1.0 - heightRatio / 0.65) * radialFalloff * fire.intensity;
    } else {
      // Outward toroidal expansion at upper crown
      vr = 1.9 * clamp01((heightRatio - 0.65) * 0.85) * radialFalloff * fire.intensity;
    }
    const invR = 1.0 / r;
    return [dx * invR * vr, vy, dz * invR * vr];
  }
  return [0, vy, 0];
}

/**
 * Physical spark/ember cooling temperature in Kelvin over normalized lifetime [0, 1].
 * Fast needle sparks start white-gold (~2950K) and decay rapidly through crimson;
 * larger ash flakes stay cooler cherry-amber (~1550K -> 780K).
 */
export function sparkTemperatureKelvin(
  life01: number,
  initialKelvin: number,
  coolExponent = 1.35
): number {
  const t = clamp01(life01);
  const ambient = 620;
  const decayed = Math.pow(1.0 - t, coolExponent);
  return ambient + (Math.max(ambient, initialKelvin) - ambient) * decayed;
}

/**
 * Oxygen-fed flaring factor for tumbling ash flakes ("pavesas"):
 * When the flake surface normal aligns with incoming relative airflow, oxygen combustion
 * spikes brightly; leeward/edge-on faces glow dark charcoal.
 */
export function oxygenFlareFactor(
  normX: number,
  normY: number,
  normZ: number,
  velX: number,
  velY: number,
  velZ: number
): number {
  const vLen = Math.hypot(velX, velY, velZ);
  if (vLen < 0.05) return 0.35;
  const nLen = Math.hypot(normX, normY, normZ) || 1.0;
  const align = (normX * velX + normY * velY + normZ * velZ) / (nLen * vLen);
  // Leading face facing incoming oxygen gets bright boost; speed also intensifies feeding
  const speedBoost = clamp01(vLen / 7.5);
  return clamp01(0.18 + Math.max(0, align) * (0.58 + 0.42 * speedBoost));
}

export interface SparkBallisticState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  bouncesLeft: number;
}

/**
 * Advances a heavy ballistic cinder (Archetype C) under gravity and quadratic air drag,
 * resolving ground bounce against live crater height and signalling shatter impacts.
 */
export function stepSparkBallistic(
  s: SparkBallisticState,
  dt: number,
  groundY: number,
  dragCoeff = 0.24,
  gravity = 9.81,
  restitution = 0.42
): { bounced: boolean; impactSpeed: number; shouldShatter: boolean } {
  const speed = Math.hypot(s.vx, s.vy, s.vz);
  const drag = dragCoeff * speed;
  s.vx -= s.vx * drag * dt;
  s.vy -= (gravity + s.vy * drag) * dt;
  s.vz -= s.vz * drag * dt;
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;

  if (s.y <= groundY + 0.03) {
    const impactSpeed = Math.abs(s.vy);
    s.y = groundY + 0.03;
    if (s.bouncesLeft > 0 && impactSpeed > 1.8) {
      s.bouncesLeft--;
      s.vy = impactSpeed * restitution;
      s.vx *= 0.68;
      s.vz *= 0.68;
      return { bounced: true, impactSpeed, shouldShatter: impactSpeed > 3.6 };
    }
    s.vy = 0;
    s.vx *= 0.45;
    s.vz *= 0.45;
    return { bounced: true, impactSpeed, shouldShatter: false };
  }
  return { bounced: false, impactSpeed: 0, shouldShatter: false };
}
