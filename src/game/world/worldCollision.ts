/**
 * Unified O(1) spatial hash collision system and surface/height/biome query API
 * for the expanded "Umbra: Terror en el bosque" open world.
 * Supports static landmark colliders, dynamically streamed chunk colliders,
 * elevated walkable decks (bridges, boardwalk, fire lookout stairs/platform),
 * and smooth natural perimeter push-back.
 */

import type { CircleCollider, ObbCollider, SurfaceType } from '../types';
import { clamp } from './seed';
import { classifyTerrainSurface, type BiomeId } from './biomes';
import { PLAYABLE_RADIUS, getGroundHeight, getGroundNormal, sampleTerrain } from './terrainField';
import { OUTER_LAKE_CENTER, querySwampAndLake } from './splinesAndWater';

export interface WalkableDeck {
  id: string;
  /** Center world position */
  cx: number;
  cz: number;
  /** Yaw rotation in radians (local X runs along length, local Z along width) */
  rotY: number;
  halfLen: number;
  halfWid: number;
  /** Surface Y at local x = -halfLen */
  yStart: number;
  /** Surface Y at local x = +halfLen */
  yEnd: number;
  surface: SurfaceType;
  /** Optional vertical margin: deck only snaps if player footY is within [deckY - 1.35, deckY + 1.8] or always when flat bridge */
  isRamp?: boolean;
  /** Maximum height diff allowed to step up onto this deck automatically */
  stepUpLimit?: number;
}

const CELL_SIZE = 16;

function cellKey(ix: number, iz: number): string {
  return `${ix},${iz}`;
}

export interface SpatialColliderQueryResult {
  circles: CircleCollider[];
  obbs: ObbCollider[];
}

export class WorldCollisionIndex {
  private readonly staticCircles: CircleCollider[] = [];
  private readonly staticObbs: ObbCollider[] = [];
  private readonly decks: WalkableDeck[] = [];

  private readonly circleGrid = new Map<string, CircleCollider[]>();
  private readonly obbGrid = new Map<string, ObbCollider[]>();
  private readonly chunkCircles = new Map<string, CircleCollider[]>();
  private readonly chunkObbs = new Map<string, ObbCollider[]>();

  // Scratch arrays for zero-GC spatial queries
  private readonly _outCircles: CircleCollider[] = [];
  private readonly _outObbs: ObbCollider[] = [];
  private readonly _seenSet = new Set<object>();

  public addStaticCircle(c: CircleCollider): void {
    this.staticCircles.push(c);
    this.insertCircle(c);
  }

  public addStaticObb(o: ObbCollider): void {
    this.staticObbs.push(o);
    this.insertObb(o);
  }

  public addDeck(deck: WalkableDeck): void {
    this.decks.push(deck);
  }

  public getDecks(): readonly WalkableDeck[] {
    return this.decks;
  }

  public clearAllDynamic(): void {
    for (const key of this.chunkCircles.keys()) {
      this.unregisterChunk(key);
    }
  }

  public registerChunkColliders(
    cKey: string,
    circles: CircleCollider[],
    obbs: ObbCollider[] = []
  ): void {
    this.unregisterChunk(cKey);
    if (circles.length > 0) {
      this.chunkCircles.set(cKey, circles);
      for (let i = 0; i < circles.length; i++) this.insertCircle(circles[i]);
    }
    if (obbs.length > 0) {
      this.chunkObbs.set(cKey, obbs);
      for (let i = 0; i < obbs.length; i++) this.insertObb(obbs[i]);
    }
  }

  public unregisterChunk(cKey: string): void {
    const cs = this.chunkCircles.get(cKey);
    if (cs) {
      for (let i = 0; i < cs.length; i++) this.removeCircle(cs[i]);
      this.chunkCircles.delete(cKey);
    }
    const os = this.chunkObbs.get(cKey);
    if (os) {
      for (let i = 0; i < os.length; i++) this.removeObb(os[i]);
      this.chunkObbs.delete(cKey);
    }
  }

  public removeStaticCircle(c: CircleCollider): void {
    const idx = this.staticCircles.indexOf(c);
    if (idx >= 0) {
      this.staticCircles[idx] = this.staticCircles[this.staticCircles.length - 1];
      this.staticCircles.pop();
    }
    this.removeCircle(c);
  }

  public removeStaticObb(o: ObbCollider): void {
    const idx = this.staticObbs.indexOf(o);
    if (idx >= 0) {
      this.staticObbs[idx] = this.staticObbs[this.staticObbs.length - 1];
      this.staticObbs.pop();
    }
    this.removeObb(o);
  }

  public removeChunkCircle(cKey: string, c: CircleCollider): void {
    const cs = this.chunkCircles.get(cKey);
    if (cs) {
      const idx = cs.indexOf(c);
      if (idx >= 0) {
        cs[idx] = cs[cs.length - 1];
        cs.pop();
      }
    }
    this.removeCircle(c);
  }

  /** Finds and removes all static OBBs inside a circular XZ region (used when collapsing buildings). */
  public removeStaticObbsInArea(cx: number, cz: number, radius: number): ObbCollider[] {
    const removed: ObbCollider[] = [];
    for (let i = this.staticObbs.length - 1; i >= 0; i--) {
      const o = this.staticObbs[i];
      if (Math.hypot(o.x - cx, o.z - cz) <= radius) {
        this.removeObb(o);
        this.staticObbs[i] = this.staticObbs[this.staticObbs.length - 1];
        this.staticObbs.pop();
        removed.push(o);
      }
    }
    return removed;
  }

  private insertCircle(c: CircleCollider): void {
    const minX = Math.floor((c.x - c.r) / CELL_SIZE);
    const maxX = Math.floor((c.x + c.r) / CELL_SIZE);
    const minZ = Math.floor((c.z - c.r) / CELL_SIZE);
    const maxZ = Math.floor((c.z + c.r) / CELL_SIZE);
    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const k = cellKey(ix, iz);
        let bucket = this.circleGrid.get(k);
        if (!bucket) {
          bucket = [];
          this.circleGrid.set(k, bucket);
        }
        bucket.push(c);
      }
    }
  }

  private removeCircle(c: CircleCollider): void {
    const minX = Math.floor((c.x - c.r) / CELL_SIZE);
    const maxX = Math.floor((c.x + c.r) / CELL_SIZE);
    const minZ = Math.floor((c.z - c.r) / CELL_SIZE);
    const maxZ = Math.floor((c.z + c.r) / CELL_SIZE);
    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const k = cellKey(ix, iz);
        const bucket = this.circleGrid.get(k);
        if (!bucket) continue;
        const idx = bucket.indexOf(c);
        if (idx >= 0) {
          bucket[idx] = bucket[bucket.length - 1];
          bucket.pop();
          if (bucket.length === 0) this.circleGrid.delete(k);
        }
      }
    }
  }

  private insertObb(o: ObbCollider): void {
    const maxR = Math.hypot(o.halfW, o.halfD);
    const minX = Math.floor((o.x - maxR) / CELL_SIZE);
    const maxX = Math.floor((o.x + maxR) / CELL_SIZE);
    const minZ = Math.floor((o.z - maxR) / CELL_SIZE);
    const maxZ = Math.floor((o.z + maxR) / CELL_SIZE);
    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const k = cellKey(ix, iz);
        let bucket = this.obbGrid.get(k);
        if (!bucket) {
          bucket = [];
          this.obbGrid.set(k, bucket);
        }
        bucket.push(o);
      }
    }
  }

  private removeObb(o: ObbCollider): void {
    const maxR = Math.hypot(o.halfW, o.halfD);
    const minX = Math.floor((o.x - maxR) / CELL_SIZE);
    const maxX = Math.floor((o.x + maxR) / CELL_SIZE);
    const minZ = Math.floor((o.z - maxR) / CELL_SIZE);
    const maxZ = Math.floor((o.z + maxR) / CELL_SIZE);
    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const k = cellKey(ix, iz);
        const bucket = this.obbGrid.get(k);
        if (!bucket) continue;
        const idx = bucket.indexOf(o);
        if (idx >= 0) {
          bucket[idx] = bucket[bucket.length - 1];
          bucket.pop();
          if (bucket.length === 0) this.obbGrid.delete(k);
        }
      }
    }
  }

  /** O(1) spatial hash neighborhood query returning reused scratch buffers (zero GC). */
  public queryColliders(x: number, z: number, radius: number): SpatialColliderQueryResult {
    this._outCircles.length = 0;
    this._outObbs.length = 0;
    this._seenSet.clear();

    const minX = Math.floor((x - radius) / CELL_SIZE);
    const maxX = Math.floor((x + radius) / CELL_SIZE);
    const minZ = Math.floor((z - radius) / CELL_SIZE);
    const maxZ = Math.floor((z + radius) / CELL_SIZE);

    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const k = cellKey(ix, iz);
        const cb = this.circleGrid.get(k);
        if (cb) {
          for (let i = 0; i < cb.length; i++) {
            const c = cb[i];
            if (!this._seenSet.has(c)) {
              this._seenSet.add(c);
              this._outCircles.push(c);
            }
          }
        }
        const ob = this.obbGrid.get(k);
        if (ob) {
          for (let i = 0; i < ob.length; i++) {
            const o = ob[i];
            if (!this._seenSet.has(o)) {
              this._seenSet.add(o);
              this._outObbs.push(o);
            }
          }
        }
      }
    }

    return { circles: this._outCircles, obbs: this._outObbs };
  }

  /**
   * Fast O(1) spatial hash query gathering all static + streamed colliders whose
   * grid cells overlap the XZ bounding box of a camera spring-arm segment.
   */
  public querySegmentColliders(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    pad = 1.5
  ): SpatialColliderQueryResult {
    this._outCircles.length = 0;
    this._outObbs.length = 0;
    this._seenSet.clear();

    const minX = Math.floor((Math.min(ax, bx) - pad) / CELL_SIZE);
    const maxX = Math.floor((Math.max(ax, bx) + pad) / CELL_SIZE);
    const minZ = Math.floor((Math.min(az, bz) - pad) / CELL_SIZE);
    const maxZ = Math.floor((Math.max(az, bz) + pad) / CELL_SIZE);

    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const k = cellKey(ix, iz);
        const cb = this.circleGrid.get(k);
        if (cb) {
          for (let i = 0; i < cb.length; i++) {
            const c = cb[i];
            if (!this._seenSet.has(c)) {
              this._seenSet.add(c);
              this._outCircles.push(c);
            }
          }
        }
        const ob = this.obbGrid.get(k);
        if (ob) {
          for (let i = 0; i < ob.length; i++) {
            const o = ob[i];
            if (!this._seenSet.has(o)) {
              this._seenSet.add(o);
              this._outObbs.push(o);
            }
          }
        }
      }
    }

    return { circles: this._outCircles, obbs: this._outObbs };
  }

  /** Returns elevated deck height and surface if (x, z) lies on a bridge, boardwalk, stair, or tower deck. */
  public sampleDeckAt(x: number, z: number, refY?: number): { y: number; surface: SurfaceType } | null {
    let bestY = -Infinity;
    let bestSurface: SurfaceType = 'wood';
    let found = false;

    for (let i = 0; i < this.decks.length; i++) {
      const d = this.decks[i];
      const dx = x - d.cx;
      const dz = z - d.cz;
      const cos = Math.cos(d.rotY);
      const sin = Math.sin(d.rotY);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      if (Math.abs(lx) > d.halfLen || Math.abs(lz) > d.halfWid) continue;
      const t = d.halfLen > 1e-4 ? clamp((lx + d.halfLen) / (2 * d.halfLen), 0, 1) : 0.5;
      const dy = d.yStart + (d.yEnd - d.yStart) * t;
      if (refY !== undefined) {
        const limit = d.stepUpLimit ?? 2.0;
        if (dy > refY + limit) continue;
      }
      if (dy > bestY) {
        bestY = dy;
        bestSurface = d.surface;
        found = true;
      }
    }

    return found ? { y: bestY, surface: bestSurface } : null;
  }

  public getHeightAt(x: number, z: number, refY?: number): number {
    const base = getGroundHeight(x, z);
    const deck = this.sampleDeckAt(x, z, refY);
    return deck && deck.y > base ? deck.y : base;
  }

  public getNormalAt(x: number, z: number): { x: number; y: number; z: number } {
    return getGroundNormal(x, z);
  }

  public getSurfaceTypeAt(x: number, z: number, refY?: number): SurfaceType {
    const deck = this.sampleDeckAt(x, z, refY);
    const groundY = getGroundHeight(x, z);
    if (deck && deck.y >= groundY - 0.08) return deck.surface;
    const s = sampleTerrain(x, z);
    return classifyTerrainSurface(
      s.slope,
      s.waterDepth,
      s.puddleMask,
      s.trailMask,
      s.biomes.dominant,
      s.edgeLitter,
      s.height
    );
  }

  public getBiomeAt(x: number, z: number): BiomeId {
    return sampleTerrain(x, z).biomes.dominant;
  }

  public getCanopyDensityAt(x: number, z: number): number {
    return sampleTerrain(x, z).biomes.canopyDensity;
  }

  /**
   * Smooth natural perimeter push-back: uses rocky mountain rim slopes and deep icy lake depth
   * instead of abrupt invisible walls.
   */
  public applyPerimeterConstraint(x: number, z: number): { x: number; z: number; pushed: boolean } {
    let rx = x;
    let rz = z;
    let pushed = false;

    const dist = Math.hypot(rx, rz);
    const softRadius = PLAYABLE_RADIUS - 36;
    if (dist > softRadius && dist > 1e-4) {
      const clamped = softRadius + Math.tanh((dist - softRadius) / 28) * 24;
      const ratio = clamped / dist;
      rx *= ratio;
      rz *= ratio;
      pushed = true;
    }

    // Prevent wading into deep icy outer lake water
    const swamp = querySwampAndLake(rx, rz);
    if (swamp.bedDepth > 1.85) {
      const dx = rx - OUTER_LAKE_CENTER.x;
      const dz = rz - OUTER_LAKE_CENTER.z;
      const dl = Math.hypot(dx, dz) || 1;
      const pushDist = OUTER_LAKE_CENTER.radius * 0.72;
      if (dl < pushDist) {
        rx = OUTER_LAKE_CENTER.x + (dx / dl) * pushDist;
        rz = OUTER_LAKE_CENTER.z + (dz / dl) * pushDist;
        pushed = true;
      }
    }

    return { x: rx, z: rz, pushed };
  }

  public getStats(): {
    staticCircles: number;
    staticObbs: number;
    dynamicChunks: number;
    decks: number;
    gridBuckets: number;
  } {
    return {
      staticCircles: this.staticCircles.length,
      staticObbs: this.staticObbs.length,
      dynamicChunks: this.chunkCircles.size,
      decks: this.decks.length,
      gridBuckets: this.circleGrid.size + this.obbGrid.size,
    };
  }
}

// Global singleton bridge for physics.ts / engine.ts / worldManager
const _globalCollisionIndex = new WorldCollisionIndex();
export function getGlobalWorldCollision(): WorldCollisionIndex {
  return _globalCollisionIndex;
}
