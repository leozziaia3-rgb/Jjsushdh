/**
 * Pure, decoupled physics & math for character-reactive volumetric fog.
 *
 * Models how a moving cloaked figure physically displaces, parts, swirls, and
 * leaves a drifting aerodynamic wake inside cold valley mist — with strictly
 * C2-smooth transitions (zero horizontal or spherical hard cuts).
 */

export const MAX_FOG_WAKE_NODES = 8;

export interface FogWakeNode {
  x: number;
  y: number;
  z: number;
  /** Current normalized wake strength in [0, 1]. */
  strength: number;
  /** Current outer wake radius in meters (expands as eddies diffuse). */
  radius: number;
  /** Elapsed age in seconds. */
  age: number;
  /** Unit horizontal travel direction when node was dropped. */
  dirX: number;
  dirZ: number;
}

export interface CharacterFogSample {
  /** Density multiplier in [0, 1.6]: <1 parts fog, >1 compresses curling shoulder/wake ridges. */
  densityMul: number;
  /** Extra vortex/eddy swirl intensity in [0, 1] used to curl fog noise around the body & wake. */
  swirlAmt: number;
}

export interface CharacterFogSnapshot {
  playerX: number;
  playerY: number;
  playerZ: number;
  playerHeight: number;
  speed01: number;
  dirX: number;
  dirZ: number;
  wakeNodes: ReadonlyArray<FogWakeNode>;
}

const WAKE_MAX_AGE = 3.8;
const WAKE_DROP_DIST = 0.58;
const WAKE_DROP_MIN_DT = 0.16;
const WAKE_BASE_RADIUS = 0.78;
const WAKE_EXPAND_RATE = 0.42;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / denom));
  return t * t * (3 - 2 * t);
}

/**
 * Pure reference evaluation of how the volumetric fog density reacts at world point `p`
 * around the moving protagonist and trailing wake tunnel. Mirrors the GLSL shader math in
 * `volumetricFogPass.ts` so every continuity and physical invariant is unit-testable.
 */
export function evalCharacterFogInteraction(
  px: number,
  py: number,
  pz: number,
  snap: CharacterFogSnapshot,
  noisePerturb = 0.5
): CharacterFogSample {
  const nWarp = (Math.max(0, Math.min(1, noisePerturb)) - 0.5) * 0.48;
  const relX = px - snap.playerX;
  const relZ = pz - snap.playerZ;
  const relY = py - snap.playerY;
  const distXZ = Math.hypot(relX, relZ);

  // Height window: delicate mist still hugs ankles/hem (relY < 0.35), strong clearing on torso/hood
  const lowerKeep = smoothstep(-0.05, 0.72, relY);
  const bodyTop = snap.playerHeight + 0.32;
  const upperFade = 1 - smoothstep(bodyTop - 0.12, bodyTop + 1.05, relY);
  const bodyVertEnv = smoothstep(-0.42, 0.28, relY) * upperFade;

  let clearing = 0;
  let ridge = 0;
  let swirl = 0;

  if (bodyVertEnv > 0.001 && distXZ < 4.2) {
    // Organic ellipsoidal clearing radius (slightly narrower around head than shoulders/cape)
    const waistWide = 0.92 + 0.24 * Math.exp(-Math.pow((relY - 0.85) / 0.58, 2));
    const effDist = distXZ + nWarp * 0.52;

    // 1. Immediate body silhouette clearing (preserves ground mist wrapping boots/hem!)
    const coreClear = 1 - smoothstep(0.32 * waistWide, 1.55 * waistWide, effDist);
    const hemToHeadWeight = 0.28 + 0.58 * lowerKeep; // boots retain ~72% ground mist; shoulders/hood clear ~86%
    clearing = Math.max(clearing, coreClear * bodyVertEnv * hemToHeadWeight);

    // 2. Soft curling bow-wave & shoulder vortex ridges while moving through dense fog
    if (snap.speed01 > 0.04) {
      const fwd = relX * snap.dirX + relZ * snap.dirZ;
      const lat = Math.abs(-relX * snap.dirZ + relZ * snap.dirX);
      const flankBand = Math.exp(-Math.pow((lat - 1.15) / 0.58, 2));
      const wakeZone = smoothstep(0.95, 0.05, fwd) * smoothstep(-2.4, -0.35, fwd);
      const shoulderRidge = flankBand * wakeZone * snap.speed01 * bodyVertEnv * (0.42 + 0.58 * lowerKeep);
      ridge = Math.max(ridge, shoulderRidge * 0.44);
      swirl = Math.max(swirl, (coreClear * 0.55 + shoulderRidge) * snap.speed01 * bodyVertEnv);
    } else {
      // Subtle ambient thermal/breathing halo keeps mist gently curling off the monk even at idle
      const idleRing = Math.exp(-Math.pow((effDist - 1.08) / 0.52, 2)) * bodyVertEnv;
      swirl = Math.max(swirl, idleRing * 0.16);
    }
  }

  // 3. Persistent wind-drifted trailing wake nodes left behind walking/sprinting footsteps
  for (let i = 0; i < snap.wakeNodes.length; i++) {
    const w = snap.wakeNodes[i];
    if (w.strength <= 0.01) continue;
    const wy = py - w.y;
    if (wy < -0.5 || wy > snap.playerHeight + 0.95) continue;
    const wd = Math.hypot(px - w.x, pz - w.z) + nWarp * 0.44;
    const wVert = smoothstep(-0.35, 0.28, wy) * (1 - smoothstep(snap.playerHeight * 0.72, snap.playerHeight + 0.9, wy));
    const wCore = (1 - smoothstep(w.radius * 0.22, w.radius * 1.15, wd)) * w.strength * wVert;
    const wRim = Math.exp(-Math.pow((wd - w.radius * 0.98) / (0.38 + w.radius * 0.28), 2)) * w.strength * wVert;
    clearing = Math.max(clearing, wCore * 0.70);
    // Use max() so overlapping trail node rims never stack into a solid fog wall inside the wake core
    ridge = Math.max(ridge, wRim * 0.28);
    swirl = Math.max(swirl, wRim * 0.82);
  }

  // Keep the inner parted core crisp by suppressing residual edge ridges where clearing is strongest
  ridge *= 1 - clearing * 0.85;
  const densityMul = Math.max(0.12, Math.min(1.52, (1 - clearing) + ridge));
  return {
    densityMul: densityMul || 0,
    swirlAmt: Math.max(0, Math.min(1, swirl)) || 0,
  };
}

/**
 * Zero-allocation tracker maintaining the moving protagonist's smoothed fog velocity,
 * direction, and trailing wind-drifted wake vortex ring buffer.
 */
export class CharacterFogWakeTracker {
  public readonly nodes: FogWakeNode[] = [];
  private cursor = 0;
  private lastDropX = 0;
  private lastDropZ = 0;
  private timeSinceDrop = WAKE_DROP_MIN_DT;
  private initialized = false;

  public playerX = 0;
  public playerY = 0;
  public playerZ = 0;
  public playerHeight = 1.86;
  public smoothVx = 0;
  public smoothVz = 0;
  public dirX = 0;
  public dirZ = -1;
  public speed01 = 0;

  constructor() {
    for (let i = 0; i < MAX_FOG_WAKE_NODES; i++) {
      this.nodes.push({
        x: 0,
        y: -100,
        z: 0,
        strength: 0,
        radius: WAKE_BASE_RADIUS,
        age: WAKE_MAX_AGE,
        dirX: 0,
        dirZ: -1,
      });
    }
  }

  public reset(x: number, y: number, z: number): void {
    this.playerX = x;
    this.playerY = y;
    this.playerZ = z;
    this.lastDropX = x;
    this.lastDropZ = z;
    this.smoothVx = 0;
    this.smoothVz = 0;
    this.speed01 = 0;
    this.timeSinceDrop = WAKE_DROP_MIN_DT;
    this.initialized = true;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      n.strength = 0;
      n.age = WAKE_MAX_AGE;
      n.y = -100;
    }
  }

  public update(
    dt: number,
    px: number,
    py: number,
    pz: number,
    vx: number,
    vz: number,
    crouching: boolean,
    windX: number,
    windZ: number
  ): void {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    if (!this.initialized || Math.hypot(px - this.playerX, pz - this.playerZ) > 12) {
      this.reset(px, py, pz);
      return;
    }

    this.playerX = px;
    this.playerY = py;
    this.playerZ = pz;
    const targetH = crouching ? 1.24 : 1.88;
    this.playerHeight += (targetH - this.playerHeight) * (1 - Math.exp(-safeDt * 8.0));

    // Smooth horizontal velocity so wake never jitters on frame spikes or wall slides
    const vBlend = 1 - Math.exp(-safeDt * 9.0);
    this.smoothVx += (vx - this.smoothVx) * vBlend;
    this.smoothVz += (vz - this.smoothVz) * vBlend;
    const speed = Math.hypot(this.smoothVx, this.smoothVz);
    if (speed > 0.12) {
      this.dirX = this.smoothVx / speed;
      this.dirZ = this.smoothVz / speed;
    }
    this.speed01 = Math.max(0, Math.min(1, speed / 5.4));

    // Drift & diffuse active wake nodes downwind as cold mist fills back in
    const driftScale = 0.085;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.strength <= 0.002) {
        n.strength = 0;
        continue;
      }
      n.age += safeDt;
      if (n.age >= WAKE_MAX_AGE) {
        n.strength = 0;
        continue;
      }
      n.x += windX * driftScale * safeDt;
      n.z += windZ * driftScale * safeDt;
      n.radius = WAKE_BASE_RADIUS + n.age * WAKE_EXPAND_RATE;
      const age01 = n.age / WAKE_MAX_AGE;
      n.strength = Math.exp(-n.age * 0.68) * (1 - smoothstep(0.68, 1.0, age01));
    }

    // Drop a fresh wake node when moving past spacing threshold
    this.timeSinceDrop += safeDt;
    const moved = Math.hypot(px - this.lastDropX, pz - this.lastDropZ);
    if (speed > 0.45 && (moved >= WAKE_DROP_DIST || this.timeSinceDrop >= 0.42)) {
      const node = this.nodes[this.cursor];
      this.cursor = (this.cursor + 1) % this.nodes.length;
      node.x = px - this.dirX * 0.22;
      node.y = py;
      node.z = pz - this.dirZ * 0.22;
      node.strength = 0.55 + 0.45 * this.speed01;
      node.radius = WAKE_BASE_RADIUS + 0.14 * this.speed01;
      node.age = 0;
      node.dirX = this.dirX;
      node.dirZ = this.dirZ;
      this.lastDropX = px;
      this.lastDropZ = pz;
      this.timeSinceDrop = 0;
    }
  }

  public getSnapshot(): CharacterFogSnapshot {
    return {
      playerX: this.playerX,
      playerY: this.playerY,
      playerZ: this.playerZ,
      playerHeight: this.playerHeight,
      speed01: this.speed01,
      dirX: this.dirX,
      dirZ: this.dirZ,
      wakeNodes: this.nodes,
    };
  }
}
