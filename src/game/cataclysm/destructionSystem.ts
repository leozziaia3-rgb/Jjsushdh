/**
 * Hyperrealistic Real-Time Destruction Simulator for Umbra.
 * Manages persistent terrain craters, progressive building collapse (cabins, chapel, gate, cemetery),
 * real-time streamed tree snapping/toppling, multi-material fractured rigid-body debris pools,
 * roaring volumetric fires, billowing under-lit pyroclastic smoke plumes, and swirling embers.
 */

import * as THREE from 'three';
import type { CircleCollider, ObbCollider } from '../types';
import {
  clearCraters,
  computeBlastDamage,
  getActiveCraters,
  getCraterHeightDelta,
  registerCrater,
  stepDebrisBody,
  type DebrisBodyState,
  type MeteorTierSpec,
} from './cataclysmMath';
import {
  buildBentRoofPlateGeo,
  buildFracturedStoneGeo,
  buildJaggedTreeStumpGeo,
  buildRuinedBuildingShell,
  buildShardGeo,
  buildSplinteredTimberGeo,
  buildBrokenTreeTrunkGeo,
  buildVolcanicEjectaGeo,
  createCharredStoneTextures,
  createCharredWoodTextures,
  createMagmaCrustTextures,
} from './debrisGeometries';
import {
  createIncandescentRockMaterial,
  type IncandescentRockMaterialBundle,
} from './incandescentRockShader';
import {
  buildFireVolumeGeo,
  createEmberBedMaterial,
  createPyroclasticSmokeMaterial,
  createVolumetricFireMaterial,
  type EmberBedMaterialBundle,
  type PyroclasticSmokeMaterialBundle,
  type VolumetricFireMaterialBundle,
} from './volumetricFireShader';
import { VFX_OVERLAY_LAYER } from '../postProcessing';
import { computeTerrainNormal } from './meteorVfxMath';
import { cetegenPuffPulse, type ThermalPlumeSource } from './pyroPhysics';
import { SparkKind, SparkSystem } from './sparkSystem';
import { createCataclysmVfxTextures, type CataclysmVfxTextures } from './vfxTextures';
import type { ChunkVegetationResult, DestructibleTreeRecord } from '../world/vegetationSystem';
import type { WorldCollisionIndex } from '../world/worldCollision';

export interface DestructibleBuilding {
  id: string;
  label: string;
  x: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  wallHeight: number;
  root: THREE.Object3D;
  /** Optional extra colliders to clear when collapsed; otherwise area OBB sweep is used. */
  extraCircles?: CircleCollider[];
  extraObbs?: ObbCollider[];
  damage: number; // 0..1
  destroyed: boolean;
  ruinGroup: THREE.Group | null;
  ruinDisposables: THREE.BufferGeometry[];
}

export interface DestructionSystemDeps {
  getGroundHeight: (x: number, z: number) => number;
  collision: WorldCollisionIndex;
  getActiveChunks: () => Array<{ key: string; cx: number; cz: number; veg: ChunkVegetationResult }>;
  syncCraters: (
    craters: ReturnType<typeof getActiveCraters>,
    nowSec: number
  ) => void;
  onBlastCarImpulse?: (x: number, y: number, z: number, radius: number, power: number) => void;
  onBuildingDestroyed?: (id: string) => void;
}

interface DebrisInstancePool {
  mesh: THREE.InstancedMesh;
  bodies: DebrisBodyState[];
  scales: Float32Array;
  ages: Float32Array;
  maxAges: Float32Array;
  burning: Uint8Array;
  activeCount: number;
  activeIndices: number[];
  activeFlags: Uint8Array;
  cursor: number;
  capacity: number;
  burnSmokeTimer: Float32Array;
}

interface FireRecord {
  active: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  scale: number;
  age: number;
  maxAge: number;
  phase: number;
  intensity: number;
  prevPuff: number;
}

interface SmokeRecord {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  growRate: number;
  age: number;
  maxAge: number;
  phase: number;
  heat: number;
}

// Embers/sparks/ash flakes are simulated by SparkSystem (./sparkSystem.ts)

interface StumpRecord {
  active: boolean;
  x: number;
  y: number;
  z: number;
  rot: number;
  sc: number;
  burnTimer: number;
}

// Module-scope zero-GC scratch helpers
const _m4 = new THREE.Matrix4();
const _zeroM4 = new THREE.Matrix4().makeScale(0, 0, 0);
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _scl = new THREE.Vector3();
const _col = new THREE.Color();
const _upVec = new THREE.Vector3(0, 1, 0);
const _slopeVec = new THREE.Vector3(0, 1, 0);

// Volumetric fire & pyroclastic smoke shaders are imported from ./volumetricFireShader.ts
// 3-archetype velocity-streaked spark & tumbling ash flake engine imported from ./sparkSystem.ts

export class DestructionSystem {
  public readonly group = new THREE.Group();
  private readonly deps: DestructionSystemDeps;
  private readonly buildings: DestructibleBuilding[] = [];

  private readonly stonePool: DebrisInstancePool;
  private readonly timberPool: DebrisInstancePool;
  private readonly roofPool: DebrisInstancePool;
  private readonly ejectaPool: DebrisInstancePool;
  private readonly shardPool: DebrisInstancePool;
  private readonly trunkPool: DebrisInstancePool;

  private readonly stumpMesh: THREE.InstancedMesh;
  private readonly stumps: StumpRecord[] = [];
  private stumpCursor = 0;

  // Fire, ground ember bed, smoke & ember particle pools
  private readonly fireMesh: THREE.InstancedMesh;
  private readonly fireAttr: THREE.InstancedBufferAttribute;
  private readonly fireMat: THREE.ShaderMaterial;
  private readonly fireBedMesh: THREE.InstancedMesh;
  private readonly fireBedAttr: THREE.InstancedBufferAttribute;
  private readonly fireBedBundle: EmberBedMaterialBundle;
  private readonly fires: FireRecord[] = [];
  private fireCursor = 0;

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smokeAttr: THREE.InstancedBufferAttribute;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly smokes: SmokeRecord[] = [];
  private smokeCursor = 0;

  private readonly sparkSystem: SparkSystem;
  private readonly thermalPlumes: ThermalPlumeSource[] = [];
  private readonly fireClusterLights: THREE.PointLight[] = [];
  private activeFireHeat = 0;

  private readonly ruinedStoneMat: THREE.MeshStandardMaterial;
  private readonly charredWoodMat: THREE.MeshStandardMaterial;
  private readonly roofMetalMat: THREE.MeshStandardMaterial;
  private readonly ejectaRockBundle: IncandescentRockMaterialBundle;
  private readonly ejectaMat: THREE.MeshPhysicalMaterial;
  private readonly ejectaSeedAttr: THREE.InstancedBufferAttribute;
  private readonly shardMat: THREE.MeshStandardMaterial;
  private readonly emberBedBundle: IncandescentRockMaterialBundle;
  private readonly emberBedMat: THREE.MeshPhysicalMaterial;
  private readonly fireBundle: VolumetricFireMaterialBundle;
  private readonly smokeBundle: PyroclasticSmokeMaterialBundle;
  private readonly magmaTextures: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture };
  public readonly vfxTextures: CataclysmVfxTextures;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private simTime = 0;
  private craterSyncTimer = 0;
  private totalTreesDestroyed = 0;
  private totalBuildingsDestroyed = 0;

  constructor(deps: DestructionSystemDeps) {
    this.deps = deps;
    this.group.name = 'CataclysmDestructionSystem';

    this.magmaTextures = createMagmaCrustTextures();
    this.vfxTextures = createCataclysmVfxTextures();
    const stoneTex = createCharredStoneTextures();
    const woodTex = createCharredWoodTextures();
    this.disposables.push(
      this.magmaTextures.map,
      this.magmaTextures.emissiveMap,
      this.vfxTextures,
      stoneTex.map,
      stoneTex.bumpMap,
      woodTex.map,
      woodTex.bumpMap
    );

    // Rich PBR materials with charred ashlar masonry, cracked burnt timber & molten obsidian basalt
    this.ruinedStoneMat = new THREE.MeshStandardMaterial({
      map: stoneTex.map,
      bumpMap: stoneTex.bumpMap,
      bumpScale: 0.12,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.05,
      color: 0xffffff,
    });
    this.charredWoodMat = new THREE.MeshStandardMaterial({
      map: woodTex.map,
      bumpMap: woodTex.bumpMap,
      bumpScale: 0.09,
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.02,
      color: 0xffffff,
    });
    this.roofMetalMat = new THREE.MeshStandardMaterial({
      map: stoneTex.map,
      vertexColors: true,
      roughness: 0.46,
      metalness: 0.62,
      emissive: new THREE.Color(0x280c03),
      emissiveIntensity: 0.28,
      side: THREE.DoubleSide,
      color: 0xc2b2a4,
    });
    this.ejectaRockBundle = createIncandescentRockMaterial({
      crackFreq: 3.1,
      canyonDepth: 0.155,
      emissiveScale: 1.95,
      cooling: 0.0,
      useRockMeta: true,
      useRockSeed: true,
    });
    this.ejectaMat = this.ejectaRockBundle.material;
    this.shardMat = new THREE.MeshStandardMaterial({
      color: 0xbdd6e6,
      roughness: 0.14,
      metalness: 0.85,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
    });
    this.emberBedBundle = createIncandescentRockMaterial({
      crackFreq: 2.35,
      canyonDepth: 0.12,
      emissiveScale: 1.65,
      cooling: 0.12,
      useRockMeta: false,
      useRockSeed: false,
    });
    this.emberBedMat = this.emberBedBundle.material;
    this.disposables.push(
      this.ruinedStoneMat,
      this.charredWoodMat,
      this.roofMetalMat,
      this.ejectaMat,
      this.shardMat,
      this.emberBedMat
    );

    // Build hyperrealistic procedural fractured geometries
    const stoneGeo = buildFracturedStoneGeo(11);
    const timberGeo = buildSplinteredTimberGeo(23);
    const roofGeo = buildBentRoofPlateGeo(37);
    const ejectaGeo = buildVolcanicEjectaGeo(53);
    // Per-instance seed so EVERY volcanic stone shows a unique 3D Voronoi crust!
    const ejectaCap = 120;
    const ejectaSeeds = new Float32Array(ejectaCap);
    for (let i = 0; i < ejectaCap; i++) ejectaSeeds[i] = (i * 0.6180339887 + 0.17) % 1000;
    this.ejectaSeedAttr = new THREE.InstancedBufferAttribute(ejectaSeeds, 1);
    ejectaGeo.setAttribute('aRockSeed', this.ejectaSeedAttr);

    const shardGeo = buildShardGeo(71);
    const trunkGeo = buildBrokenTreeTrunkGeo(89);
    const stumpGeo = buildJaggedTreeStumpGeo(101);
    this.disposables.push(stoneGeo, timberGeo, roofGeo, ejectaGeo, shardGeo, trunkGeo, stumpGeo);

    this.stonePool = this.createPool(stoneGeo, this.ruinedStoneMat, 220, true);
    this.timberPool = this.createPool(timberGeo, this.charredWoodMat, 240, true);
    this.roofPool = this.createPool(roofGeo, this.roofMetalMat, 64, true);
    this.ejectaPool = this.createPool(ejectaGeo, this.ejectaMat, ejectaCap, true);
    this.shardPool = this.createPool(shardGeo, this.shardMat, 96, false);
    this.trunkPool = this.createPool(trunkGeo, this.charredWoodMat, 48, true);

    // Jagged burning stumps anchored at real snapped tree sites
    const stumpCap = 64;
    this.stumpMesh = new THREE.InstancedMesh(stumpGeo, this.charredWoodMat, stumpCap);
    this.stumpMesh.castShadow = true;
    this.stumpMesh.receiveShadow = true;
    this.stumpMesh.frustumCulled = false;
    this.stumpMesh.count = 0;
    this.stumpMesh.visible = false;
    for (let i = 0; i < stumpCap; i++) {
      this.stumpMesh.setMatrixAt(i, _zeroM4);
      this.stumps.push({ active: false, x: 0, y: 0, z: 0, rot: 0, sc: 1, burnTimer: 0 });
    }
    this.stumpMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.stumpMesh);

    // True 3D ray-marched volumetric combustion fire volumes (BackSide radiative transfer!)
    const fireCap = 200;
    const fireGeo = buildFireVolumeGeo();
    const fireData = new Float32Array(fireCap * 4);
    this.fireAttr = new THREE.InstancedBufferAttribute(fireData, 4);
    this.fireAttr.setUsage(THREE.DynamicDrawUsage);
    fireGeo.setAttribute('aFireData', this.fireAttr);
    this.fireBundle = createVolumetricFireMaterial(
      this.vfxTextures.noiseAtlas,
      this.vfxTextures.blackbodyLut
    );
    this.fireMat = this.fireBundle.material;
    this.fireMesh = new THREE.InstancedMesh(fireGeo, this.fireMat, fireCap);
    this.fireMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fireMesh.frustumCulled = false;
    this.fireMesh.renderOrder = 14;
    this.fireMesh.layers.set(VFX_OVERLAY_LAYER);
    this.fireMesh.count = 0;
    this.fireMesh.visible = false;
    for (let i = 0; i < fireCap; i++) {
      this.fireMesh.setMatrixAt(i, _zeroM4);
      this.fires.push({ active: false, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, scale: 1, age: 0, maxAge: 1, phase: Math.random(), intensity: 0, prevPuff: 0 });
    }
    this.fireMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.fireMesh);
    this.disposables.push(fireGeo, this.fireMat);

    // Slope-aligned irregular charred soot & glowing coal ground beds anchored beneath every fire
    const bedGeo = new THREE.PlaneGeometry(2, 2);
    bedGeo.rotateX(-Math.PI / 2);
    const bedData = new Float32Array(fireCap * 4);
    this.fireBedAttr = new THREE.InstancedBufferAttribute(bedData, 4);
    this.fireBedAttr.setUsage(THREE.DynamicDrawUsage);
    bedGeo.setAttribute('aBedData', this.fireBedAttr);
    this.fireBedBundle = createEmberBedMaterial(
      this.vfxTextures.noiseAtlas,
      this.vfxTextures.blackbodyLut
    );
    this.fireBedMesh = new THREE.InstancedMesh(bedGeo, this.fireBedBundle.material, fireCap);
    this.fireBedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fireBedMesh.frustumCulled = false;
    this.fireBedMesh.renderOrder = 10;
    this.fireBedMesh.count = 0;
    this.fireBedMesh.visible = false;
    for (let i = 0; i < fireCap; i++) {
      this.fireBedMesh.setMatrixAt(i, _zeroM4);
    }
    this.fireBedMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.fireBedMesh);
    this.disposables.push(bedGeo, this.fireBedBundle.material);

    // Physically-based pyroclastic smoke plumes (4-archetype 2x2 Perlin-Worley + optical self-shadowing)
    const smokeCap = 120;
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeData = new Float32Array(smokeCap * 4);
    this.smokeAttr = new THREE.InstancedBufferAttribute(smokeData, 4);
    this.smokeAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aSmokeData', this.smokeAttr);
    this.smokeBundle = createPyroclasticSmokeMaterial(
      this.vfxTextures.smokePuff,
      this.vfxTextures.noiseAtlas,
      false,
      this.vfxTextures.blackbodyLut
    );
    this.smokeMat = this.smokeBundle.material;
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, this.smokeMat, smokeCap);
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 12;
    this.smokeMesh.layers.set(VFX_OVERLAY_LAYER);
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    for (let i = 0; i < smokeCap; i++) {
      this.smokeMesh.setMatrixAt(i, _zeroM4);
      this.smokes.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 1, growRate: 1, age: 0, maxAge: 1, phase: Math.random(), heat: 0 });
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.smokeMesh);
    this.disposables.push(smokeGeo, this.smokeMat);

    // 3-Archetype GPU velocity-streaked spark, tumbling ash flake & bouncing cinder engine
    this.sparkSystem = new SparkSystem(560);
    this.sparkSystem.mesh.layers.set(VFX_OVERLAY_LAYER);
    this.group.add(this.sparkSystem.mesh);

    // Pooled 3 dynamic flickering firelights (no shadow maps) tracking closest roaring fires
    for (let i = 0; i < 3; i++) {
      const pl = new THREE.PointLight(0xff5a18, 0, 22, 2.0);
      pl.castShadow = false;
      pl.position.set(0, -500, 0);
      this.group.add(pl);
      this.fireClusterLights.push(pl);
    }
  }

  private createPool(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    capacity: number,
    castShadow: boolean
  ): DebrisInstancePool {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    const bodies: DebrisBodyState[] = [];
    for (let i = 0; i < capacity; i++) {
      mesh.setMatrixAt(i, _zeroM4);
      bodies.push({
        px: 0, py: -999, pz: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        avx: 0, avy: 0, avz: 0,
        halfHeight: 0.25, restitution: 0.28, friction: 4.5, drag: 0.22, settled: true,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.group.add(mesh);
    return {
      mesh,
      bodies,
      scales: new Float32Array(capacity),
      ages: new Float32Array(capacity),
      maxAges: new Float32Array(capacity),
      burning: new Uint8Array(capacity),
      burnSmokeTimer: new Float32Array(capacity),
      activeCount: 0,
      activeIndices: [],
      activeFlags: new Uint8Array(capacity),
      cursor: 0,
      capacity,
    };
  }

  public registerBuilding(spec: Omit<DestructibleBuilding, 'damage' | 'destroyed' | 'ruinGroup' | 'ruinDisposables'>): void {
    this.buildings.push({
      ...spec,
      damage: 0,
      destroyed: false,
      ruinGroup: null,
      ruinDisposables: [],
    });
  }

  public getStats(): {
    craters: number;
    treesDestroyed: number;
    buildingsDestroyed: number;
    activeFires: number;
  } {
    let activeFires = 0;
    for (let i = 0; i < this.fires.length; i++) if (this.fires[i].active) activeFires++;
    return {
      craters: getActiveCraters().length,
      treesDestroyed: this.totalTreesDestroyed,
      buildingsDestroyed: this.totalBuildingsDestroyed,
      activeFires,
    };
  }

  /** Normalized heat signal [0..1] driving selective warm halation & heat haze post optics. */
  public getActiveFireHeat(): number {
    return this.activeFireHeat;
  }

  /** Syncs volumetric smoke & fire aerial perspective with live sky/fog state. */
  public syncAtmosphere(fogColor: THREE.Color, fogDensity01: number, moonDir: THREE.Vector3): void {
    const expFogDensity = 0.004 + Math.max(0, Math.min(1, fogDensity01)) * 0.011;
    this.smokeBundle.uniforms.uFogColor.value.copy(fogColor);
    this.smokeBundle.uniforms.uFogDensity.value = expFogDensity;
    this.smokeBundle.uniforms.uMoonDir.value.copy(moonDir).normalize();
    this.fireBundle.uniforms.uFogColor.value.copy(fogColor);
    this.fireBundle.uniforms.uFogDensity.value = expFogDensity;
  }

  /**
   * Executes a full real-time cataclysmic destruction event at world (x, y, z).
   * Carves crater, fractures buildings, snaps/topples trees, launches physics debris,
   * ignites roaring fires, spawns smoke & embers, and applies car blast impulse.
   */
  public detonate(ix: number, iz: number, tier: MeteorTierSpec): void {
    const seed = Math.random() * 1000;
    // 1. Carve persistent real-time terrain crater
    registerCrater({
      x: ix,
      z: iz,
      radius: tier.craterRadius,
      depth: tier.craterDepth,
      rimHeight: tier.rimHeight,
      createdAt: this.simTime,
      intensity: Math.min(1, 0.72 + tier.tier * 0.08),
      seed,
    });
    this.deps.syncCraters(getActiveCraters(), this.simTime);

    // Re-seat any previously destroyed building ruins firmly into the newly carved crater bowl
    for (const b of this.buildings) {
      if (b.destroyed && b.ruinGroup) {
        b.ruinGroup.position.y = this.deps.getGroundHeight(b.x, b.z) - 0.15;
      }
    }

    const craterFloorY = this.deps.getGroundHeight(ix, iz);

    // 2. Blast radial debris across all material pools (stone, timber, roof, ejecta, glass shards)
    this.spawnBlastDebris(ix, craterFloorY + 0.6, iz, tier);

    // 3. Snap & launch real streamed trees inside blast radius!
    this.destroyTreesInRadius(ix, iz, tier.blastRadius, tier.maxFallenTrees, tier.tier);

    // 4. Progressively damage or completely collapse nearby houses/chapel/gate/structures!
    this.damageBuildingsInRadius(ix, iz, tier.blastRadius * 1.12, tier.structuralDamage, tier.tier);

    // 5. Ignite persistent roaring world fires across crater core, rim & blast field
    const fireN = tier.fireCount;
    for (let i = 0; i < fireN; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.pow(Math.random(), 0.72) * tier.craterRadius * 1.38;
      const fx = ix + Math.cos(a) * rr;
      const fz = iz + Math.sin(a) * rr;
      const fy = this.deps.getGroundHeight(fx, fz);
      const isCore = rr < tier.craterRadius * 0.55;
      this.spawnFire(
        fx,
        fy - 0.12,
        fz,
        (isCore ? 2.2 : 1.3) + Math.random() * (1.2 + tier.tier * 0.38),
        38 + Math.random() * 55,
        isCore ? 1.15 : 0.92
      );
    }

    // 6. Towering billowing pyroclastic smoke plume under-lit by fireball heat
    for (let i = 0; i < tier.smokeCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * tier.craterRadius * 1.1;
      const sx = ix + Math.cos(a) * rr;
      const sz = iz + Math.sin(a) * rr;
      const sy = craterFloorY + 1.5 + Math.random() * 5.0;
      this.spawnSmoke(
        sx, sy, sz,
        Math.cos(a) * (1.4 + Math.random() * 2.6),
        4.2 + Math.random() * (3.5 + tier.tier * 1.1),
        Math.sin(a) * (1.4 + Math.random() * 2.6),
        3.6 + Math.random() * (2.8 + tier.tier * 0.75),
        2.4 + Math.random() * 1.6,
        9 + Math.random() * 11,
        0.92
      );
    }

    // 7. Violent incandescent ember & ash spark fountain
    for (let i = 0; i < tier.emberBurst; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 5 + Math.random() * (18 + tier.tier * 6);
      const rr = Math.random() * (tier.craterRadius * 0.65);
      this.spawnEmber(
        ix + Math.cos(a) * rr,
        craterFloorY + 0.5 + Math.random() * 2.5,
        iz + Math.sin(a) * rr,
        Math.cos(a) * speed,
        10 + Math.random() * (24 + tier.tier * 7),
        Math.sin(a) * speed,
        2.2 + Math.random() * 4.5,
        1.1 + Math.random() * 2.6
      );
    }

    // 8. Push physical blast wave into drivable hypercar if inside radius
    this.deps.onBlastCarImpulse?.(ix, craterFloorY, iz, tier.blastRadius * 1.18, tier.tier);
  }

  private spawnPoolBody(
    pool: DebrisInstancePool,
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    scale: number,
    halfHeight: number,
    restitution: number,
    maxAge: number,
    burning: boolean,
    avx = (Math.random() - 0.5) * 11,
    avy = (Math.random() - 0.5) * 11,
    avz = (Math.random() - 0.5) * 11
  ): void {
    const idx = pool.cursor;
    pool.cursor = (pool.cursor + 1) % pool.capacity;
    const b = pool.bodies[idx];
    b.px = px; b.py = py; b.pz = pz;
    b.vx = vx; b.vy = vy; b.vz = vz;
    b.rx = Math.random() * Math.PI * 2;
    b.ry = Math.random() * Math.PI * 2;
    b.rz = Math.random() * Math.PI * 2;
    b.avx = avx; b.avy = avy; b.avz = avz;
    b.halfHeight = halfHeight * scale;
    b.restitution = restitution;
    b.friction = 4.2 + Math.random() * 1.8;
    b.drag = 0.16 + Math.random() * 0.14;
    b.settled = false;
    pool.scales[idx] = scale;
    pool.ages[idx] = 0;
    pool.maxAges[idx] = maxAge;
    pool.burning[idx] = burning ? 1 : 0;
    pool.burnSmokeTimer[idx] = Math.random() * 0.3;
    if (!pool.activeFlags[idx]) {
      pool.activeFlags[idx] = 1;
      pool.activeIndices.push(idx);
    }
    pool.activeCount = pool.activeIndices.length;
    if (idx + 1 > pool.mesh.count) pool.mesh.count = idx + 1;
    pool.mesh.visible = true;
  }

  private spawnBlastDebris(ix: number, iy: number, iz: number, tier: MeteorTierSpec): void {
    const baseSpeed = 9 + tier.tier * 4.2;
    const nStone = Math.floor(tier.debrisCount * 0.36);
    const nTimber = Math.floor(tier.debrisCount * 0.32);
    const nEjecta = Math.floor(tier.debrisCount * 0.24);
    const nRoof = Math.max(4, Math.floor(tier.debrisCount * 0.08));

    for (let i = 0; i < nStone; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.35 + Math.random() * 0.95);
      const rr = Math.random() * tier.craterRadius * 0.45;
      this.spawnPoolBody(
        this.stonePool,
        ix + Math.cos(a) * rr, iy + 0.4 + Math.random() * 1.6, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 8 + Math.random() * (14 + tier.tier * 3.5), Math.sin(a) * spd,
        0.55 + Math.random() * (0.95 + tier.tier * 0.16),
        0.26, 0.24, 95, Math.random() < 0.25
      );
    }

    for (let i = 0; i < nTimber; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.4 + Math.random() * 1.0);
      const rr = Math.random() * tier.craterRadius * 0.5;
      this.spawnPoolBody(
        this.timberPool,
        ix + Math.cos(a) * rr, iy + 0.8 + Math.random() * 1.8, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 9 + Math.random() * (15 + tier.tier * 3.0), Math.sin(a) * spd,
        0.65 + Math.random() * 0.85,
        0.12, 0.28, 95, Math.random() < 0.55
      );
    }

    for (let i = 0; i < nEjecta; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.28 + Math.random() * 0.85);
      const rr = Math.random() * tier.craterRadius * 0.35;
      this.spawnPoolBody(
        this.ejectaPool,
        ix + Math.cos(a) * rr, iy + 0.5 + Math.random() * 1.2, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 12 + Math.random() * (18 + tier.tier * 4.5), Math.sin(a) * spd,
        0.5 + Math.random() * (1.05 + tier.tier * 0.22),
        0.34, 0.2, 85, true
      );
    }

    for (let i = 0; i < nRoof; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.55 + Math.random() * 0.85);
      this.spawnPoolBody(
        this.roofPool,
        ix, iy + 1.4, iz,
        Math.cos(a) * spd, 10 + Math.random() * 16, Math.sin(a) * spd,
        0.85 + Math.random() * 0.65,
        0.12, 0.22, 95, Math.random() < 0.35
      );
    }
  }

  private hideTreeInMeshes(veg: ChunkVegetationResult, rec: DestructibleTreeRecord): void {
    const tm = veg.treeMeshes;
    if (rec.kind === 'pine') {
      if (tm.pineTrunk) { tm.pineTrunk.setMatrixAt(rec.index, _zeroM4); tm.pineTrunk.instanceMatrix.needsUpdate = true; }
      if (tm.pineFol) { tm.pineFol.setMatrixAt(rec.index, _zeroM4); tm.pineFol.instanceMatrix.needsUpdate = true; }
      if (tm.pineImp) { tm.pineImp.setMatrixAt(rec.index, _zeroM4); tm.pineImp.instanceMatrix.needsUpdate = true; }
    } else if (rec.kind === 'oak') {
      if (tm.oakTrunk) { tm.oakTrunk.setMatrixAt(rec.index, _zeroM4); tm.oakTrunk.instanceMatrix.needsUpdate = true; }
      if (tm.oakFol) { tm.oakFol.setMatrixAt(rec.index, _zeroM4); tm.oakFol.instanceMatrix.needsUpdate = true; }
      if (tm.oakImp) { tm.oakImp.setMatrixAt(rec.index, _zeroM4); tm.oakImp.instanceMatrix.needsUpdate = true; }
    } else {
      if (tm.dead) { tm.dead.setMatrixAt(rec.index, _zeroM4); tm.dead.instanceMatrix.needsUpdate = true; }
    }
  }

  private destroyTreesInRadius(ix: number, iz: number, radius: number, maxTrees: number, tierNum: number): void {
    const chunks = this.deps.getActiveChunks();
    const rSq = radius * radius;
    let felled = 0;

    for (let ci = 0; ci < chunks.length && felled < maxTrees; ci++) {
      const ch = chunks[ci];
      const trees = ch.veg.destructibleTrees;
      for (let ti = 0; ti < trees.length && felled < maxTrees; ti++) {
        const rec = trees[ti];
        if (rec.destroyed) continue;
        const dx = rec.x - ix;
        const dz = rec.z - iz;
        const dSq = dx * dx + dz * dz;
        if (dSq > rSq) continue;

        rec.destroyed = true;
        felled++;
        this.totalTreesDestroyed++;

        // Hide live instanced tree & remove trunk collision immediately
        this.hideTreeInMeshes(ch.veg, rec);
        this.deps.collision.removeChunkCircle(ch.key, rec.collider);

        const dist = Math.sqrt(dSq) || 1;
        const nx = dx / dist;
        const nz = dz / dist;
        const baseY = this.deps.getGroundHeight(rec.x, rec.z);

        // Anchor a jagged splintered burning stump right on the cratered ground
        const sIdx = this.stumpCursor;
        this.stumpCursor = (this.stumpCursor + 1) % this.stumps.length;
        const st = this.stumps[sIdx];
        st.active = true; st.x = rec.x; st.y = baseY; st.z = rec.z;
        st.rot = rec.rot; st.sc = rec.sc; st.burnTimer = 60 + Math.random() * 45;
        _pos.set(rec.x, baseY, rec.z);
        _eul.set(0, rec.rot, 0);
        _quat.setFromEuler(_eul);
        _scl.set(rec.sc, rec.sc, rec.sc);
        _m4.compose(_pos, _quat, _scl);
        this.stumpMesh.setMatrixAt(sIdx, _m4);
        if (sIdx + 1 > this.stumpMesh.count) this.stumpMesh.count = sIdx + 1;
        this.stumpMesh.visible = true;
        this.stumpMesh.instanceMatrix.needsUpdate = true;

        // Launch fractured burning tree trunk outward with blast momentum!
        const force = (1.0 - dist / radius) * (8 + tierNum * 3.4) + 3.5;
        this.spawnPoolBody(
          this.trunkPool,
          rec.x + nx * 0.4, baseY + 3.2 * rec.sc, rec.z + nz * 0.4,
          nx * force + (Math.random() - 0.5) * 3.0,
          4.5 + force * 0.65,
          nz * force + (Math.random() - 0.5) * 3.0,
          rec.sc * 0.92,
          0.28, 0.2, 120, true,
          (Math.random() - 0.5) * 3.5,
          (Math.random() - 0.5) * 2.5,
          -nz * (2.5 + Math.random() * 2.2)
        );

        // Splintering wood shards & fire on stump
        this.spawnFire(rec.x, baseY + 0.72 * rec.sc, rec.z, 1.35 + rec.sc * 0.5, 42 + Math.random() * 35, 0.95);
        for (let k = 0; k < 2; k++) {
          this.spawnPoolBody(
            this.timberPool,
            rec.x, baseY + 2.2, rec.z,
            nx * (force + 3 + Math.random() * 6) + (Math.random() - 0.5) * 4,
            6 + Math.random() * 8,
            nz * (force + 3 + Math.random() * 6) + (Math.random() - 0.5) * 4,
            0.55 + Math.random() * 0.4,
            0.1, 0.3, 75, true
          );
        }
      }
    }
  }

  private damageBuildingsInRadius(
    ix: number,
    iz: number,
    radius: number,
    damageMult: number,
    tierNum: number
  ): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.destroyed) continue;
      const dx = b.x - ix;
      const dz = b.z - iz;
      const dist = Math.hypot(dx, dz);
      const effDist = Math.max(0, dist - Math.max(b.width, b.depth) * 0.45);
      const dmg = computeBlastDamage(effDist, radius, damageMult);
      if (dmg <= 0.08) continue;

      b.damage = Math.min(1, b.damage + dmg);
      const by = this.deps.getGroundHeight(b.x, b.z);
      const dirX = dist > 0.1 ? dx / dist : 0;
      const dirZ = dist > 0.1 ? dz / dist : 1;

      // Always blast masonry, shattered glass shards, roof slabs & timbers outward from damaged wall!
      const shardBurst = Math.floor(14 + dmg * 22);
      for (let k = 0; k < shardBurst; k++) {
        const px = b.x + (Math.random() - 0.5) * b.width;
        const py = by + 0.9 + Math.random() * b.wallHeight;
        const pz = b.z + (Math.random() - 0.5) * b.depth;
        const spd = 7 + Math.random() * (14 + tierNum * 3.2);
        const mod = k % 4;
        const pool = mod === 0 ? this.stonePool : mod === 1 ? this.timberPool : mod === 2 ? this.shardPool : this.roofPool;
        this.spawnPoolBody(
          pool,
          px, py, pz,
          dirX * spd + (Math.random() - 0.5) * 9,
          4 + Math.random() * 13,
          dirZ * spd + (Math.random() - 0.5) * 9,
          mod === 2 ? 0.9 + Math.random() * 0.8 : 0.75 + Math.random() * 0.9,
          mod === 2 ? 0.06 : 0.2,
          mod === 2 ? 0.15 : 0.26,
          100,
          mod === 1 && Math.random() < 0.65
        );
      }

      // Ignite roaring fires clinging to damaged facade / eaves
      const facadeFires = b.damage >= 0.7 ? 12 : 6;
      for (let k = 0; k < facadeFires; k++) {
        this.spawnFire(
          b.x + (Math.random() - 0.5) * b.width * 0.92,
          by + 0.4 + Math.random() * (b.wallHeight * (b.damage >= 0.7 ? 0.65 : 0.95)),
          b.z + (Math.random() - 0.5) * b.depth * 0.92,
          1.9 + Math.random() * 2.2,
          55 + Math.random() * 55,
          1.12
        );
      }

      // Full structural collapse! Swap intact house/chapel for hyperrealistic ruined shell & free colliders
      if (b.damage >= 0.7) {
        b.destroyed = true;
        this.totalBuildingsDestroyed++;
        b.root.visible = false;

        // Clear static collision inside building footprint so player walks through ruins!
        this.deps.collision.removeStaticObbsInArea(b.x, b.z, Math.max(b.width, b.depth) * 0.68);
        if (b.extraCircles) {
          for (const c of b.extraCircles) this.deps.collision.removeStaticCircle(c);
        }
        if (b.extraObbs) {
          for (const o of b.extraObbs) this.deps.collision.removeStaticObb(o);
        }

        const shell = buildRuinedBuildingShell(
          b.width,
          b.depth,
          b.wallHeight,
          Math.abs(Math.floor(b.x * 13 + b.z * 7)),
          this.ruinedStoneMat,
          this.charredWoodMat,
          this.emberBedMat
        );
        // Seat ruin firmly onto the blasted ground (with deep -2.2m foundation skirt beneath!)
        const baseY = this.deps.getGroundHeight(b.x, b.z);
        shell.group.position.set(b.x, baseY - 0.15, b.z);
        shell.group.rotation.y = b.rotY;
        this.group.add(shell.group);
        b.ruinGroup = shell.group;
        b.ruinDisposables = shell.disposables;
        this.deps.onBuildingDestroyed?.(b.id);

        // Billowing dark collapse dust & fire smoke
        for (let s = 0; s < 10; s++) {
          this.spawnSmoke(
            b.x + (Math.random() - 0.5) * b.width,
            baseY + 1.8 + Math.random() * 2.5,
            b.z + (Math.random() - 0.5) * b.depth,
            (Math.random() - 0.5) * 3.5,
            3.5 + Math.random() * 4.5,
            (Math.random() - 0.5) * 3.5,
            4.2 + Math.random() * 3.2,
            2.2 + Math.random() * 1.6,
            12 + Math.random() * 10,
            1.15
          );
        }
      }
    }
  }

  public spawnFire(x: number, y: number, z: number, scale: number, maxAge: number, intensity = 1.0): void {
    const idx = this.fireCursor;
    this.fireCursor = (this.fireCursor + 1) % this.fires.length;
    const step = 0.55;
    const [nx, ny, nz] = computeTerrainNormal(
      this.deps.getGroundHeight(x - step, z),
      this.deps.getGroundHeight(x + step, z),
      this.deps.getGroundHeight(x, z - step),
      this.deps.getGroundHeight(x, z + step),
      step
    );
    const f = this.fires[idx];
    f.active = true; f.x = x; f.y = y; f.z = z;
    f.nx = nx; f.ny = ny; f.nz = nz;
    f.scale = scale; f.age = 0; f.maxAge = maxAge; f.intensity = intensity; f.prevPuff = 0;
  }

  public spawnSmoke(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    size: number, growRate: number, maxAge: number, heat = 0.8
  ): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % this.smokes.length;
    const s = this.smokes[idx];
    s.active = true; s.x = x; s.y = y; s.z = z;
    s.vx = vx; s.vy = vy; s.vz = vz;
    s.size = size; s.growRate = growRate; s.age = 0; s.maxAge = maxAge; s.heat = heat;
  }

  public spawnEmber(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxAge: number, size: number
  ): void {
    const r = Math.random();
    const kind = r < 0.22 ? SparkKind.AshFlake : r < 0.44 ? SparkKind.Cinder : SparkKind.Needle;
    const scaledSize =
      kind === SparkKind.AshFlake
        ? Math.max(0.085, size * 0.08)
        : kind === SparkKind.Cinder
        ? Math.max(0.055, size * 0.048)
        : Math.max(0.042, size * 0.036);
    this.sparkSystem.spawn(kind, x, y, z, vx, vy, vz, maxAge * (kind === SparkKind.Needle ? 0.58 : 1.0), scaledSize);
  }

  /** Direct emission into the unified 3-archetype GPU velocity-streaked SparkSystem. */
  public emitSpark(
    kind: SparkKind,
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxAge: number, size: number,
    initialKelvin?: number
  ): void {
    this.sparkSystem.spawn(kind, x, y, z, vx, vy, vz, maxAge, size, initialKelvin);
  }

  public update(dt: number, windX: number, windZ: number, focusX = 0, focusZ = 0, hasFocus = false): void {
    this.simTime += dt;
    this.fireBundle.uniforms.uTime.value = this.simTime;
    this.fireBundle.uniforms.uWindXZ.value.set(windX, windZ);
    this.fireBedBundle.uniforms.uTime.value = this.simTime;
    this.smokeBundle.uniforms.uTime.value = this.simTime;
    this.ejectaRockBundle.update(this.simTime);
    this.emberBedBundle.update(this.simTime);

    // Periodic crater cooling uniform sync (~10 Hz, zero overhead)
    this.craterSyncTimer += dt;
    if (this.craterSyncTimer >= 0.1 && getActiveCraters().length > 0) {
      this.craterSyncTimer = 0;
      this.deps.syncCraters(getActiveCraters(), this.simTime);
    }

    // 1. Step rigid-body debris pools against live cratered ground height
    this.updatePool(this.stonePool, dt);
    this.updatePool(this.timberPool, dt);
    this.updatePool(this.roofPool, dt);
    this.updatePool(this.ejectaPool, dt);
    this.updatePool(this.shardPool, dt);
    this.updatePool(this.trunkPool, dt);

    // 2. Active volumetric fires: Cetegen puffing bursts, slope-seated beds, thermal plumes & cluster lights
    const fireData = this.fireAttr.array as Float32Array;
    const bedData = this.fireBedAttr.array as Float32Array;
    const plumes = this.thermalPlumes;
    plumes.length = 0;
    let fireDirty = false;
    let maxFireDirtyIdx = -1;
    let maxFireActiveIdx = -1;
    let activeFires = 0;

    // Track 3 closest active fires to player for pooled flickering dynamic firelights
    let bestD0 = Infinity, bestI0 = -1, bestP0 = 0;
    let bestD1 = Infinity, bestI1 = -1, bestP1 = 0;
    let bestD2 = Infinity, bestI2 = -1, bestP2 = 0;

    for (let i = 0; i < this.fires.length; i++) {
      const f = this.fires[i];
      if (!f.active) continue;
      fireDirty = true;
      if (i > maxFireDirtyIdx) maxFireDirtyIdx = i;
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.active = false;
        this.fireMesh.setMatrixAt(i, _zeroM4);
        this.fireBedMesh.setMatrixAt(i, _zeroM4);
        fireData[i * 4 + 2] = 0;
        bedData[i * 4 + 2] = 0;
        continue;
      }
      if (i > maxFireActiveIdx) maxFireActiveIdx = i;
      activeFires++;
      const life01 = f.age / f.maxAge;
      const puff = cetegenPuffPulse(this.simTime, Math.max(0.55, f.scale * 1.05), f.phase);
      const lifeShrink = 1.0 - Math.max(0, life01 - 0.68) * 1.35;
      const sc = f.scale * (0.90 + puff * 0.14) * lifeShrink;

      // Seat fire base gently into sloped ground (-0.28 * sc) with 38% tilt toward slope normal
      _pos.set(f.x, f.y - 0.24 * Math.min(1.4, sc), f.z);
      _slopeVec.set(f.nx * 0.38, 0.62 + f.ny * 0.38, f.nz * 0.38).normalize();
      _quat.setFromUnitVectors(_upVec, _slopeVec);
      _scl.set(sc * 0.94, sc * 1.72, sc * 0.94);
      _m4.compose(_pos, _quat, _scl);
      this.fireMesh.setMatrixAt(i, _m4);
      fireData[i * 4] = f.phase;
      fireData[i * 4 + 1] = life01;
      fireData[i * 4 + 2] = f.intensity;
      fireData[i * 4 + 3] = i * 0.37;

      // Align charred soot & coal bed 100% flush with the exact hillside slope normal!
      const gy = this.deps.getGroundHeight(f.x, f.z);
      _pos.set(f.x + f.nx * 0.08, gy + 0.08 * f.ny, f.z + f.nz * 0.08);
      _slopeVec.set(f.nx, f.ny, f.nz);
      _quat.setFromUnitVectors(_upVec, _slopeVec);
      const bedR = Math.max(1.15, f.scale * 1.08);
      _scl.set(bedR, 1, bedR);
      _m4.compose(_pos, _quat, _scl);
      this.fireBedMesh.setMatrixAt(i, _m4);
      bedData[i * 4] = f.phase;
      bedData[i * 4 + 1] = life01;
      bedData[i * 4 + 2] = f.intensity;
      bedData[i * 4 + 3] = i * 0.37;

      // Register active thermal plume source (nearest 10 drive spark updraft suction!)
      if (plumes.length < 10) {
        plumes.push({ x: f.x, y: f.y, z: f.z, scale: sc, intensity: f.intensity });
      }

      if (hasFocus) {
        const dx = f.x - focusX;
        const dz = f.z - focusZ;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestD0) {
          bestD2 = bestD1; bestI2 = bestI1; bestP2 = bestP1;
          bestD1 = bestD0; bestI1 = bestI0; bestP1 = bestP0;
          bestD0 = dSq; bestI0 = i; bestP0 = puff;
        } else if (dSq < bestD1) {
          bestD2 = bestD1; bestI2 = bestI1; bestP2 = bestP1;
          bestD1 = dSq; bestI1 = i; bestP1 = puff;
        } else if (dSq < bestD2) {
          bestD2 = dSq; bestI2 = i; bestP2 = puff;
        }
      }

      // Synchronized Cetegen ignition crest event: dark soot micro-puff + clustered crackle spark burst!
      if (f.prevPuff < 0.76 && puff >= 0.76 && life01 < 0.88) {
        this.spawnSmoke(
          f.x + (Math.random() - 0.5) * sc * 0.45,
          f.y + sc * 1.15,
          f.z + (Math.random() - 0.5) * sc * 0.45,
          windX * 0.32 + (Math.random() - 0.5) * 0.6,
          2.6 + Math.random() * 1.9,
          windZ * 0.32 + (Math.random() - 0.5) * 0.6,
          1.45 + sc * 0.58,
          1.5 + Math.random() * 0.85,
          5.2 + Math.random() * 4.5,
          0.54 * (1 - life01)
        );
        // Only crackle near player (saves spark slots for dramatic visible foreground!)
        const nearOk = !hasFocus || (f.x - focusX) * (f.x - focusX) + (f.z - focusZ) * (f.z - focusZ) < 62 * 62;
        if (nearOk && Math.random() < 0.55) {
          this.sparkSystem.spawnCrackleBurst(
            f.x, f.y + sc * 0.42, f.z, sc, windX, windZ, Math.random() < 0.35 ? 6 : 3
          );
        }
      }
      f.prevPuff = puff;

      // Occasional ambient drifting pavesa / needle between puff crests
      if (Math.random() < dt * 1.15) {
        const isFlake = Math.random() < 0.36;
        this.sparkSystem.spawn(
          isFlake ? SparkKind.AshFlake : SparkKind.Needle,
          f.x + (Math.random() - 0.5) * sc * 0.42,
          f.y + sc * (0.35 + Math.random() * 0.45),
          f.z + (Math.random() - 0.5) * sc * 0.42,
          windX * 0.5 + (Math.random() - 0.5) * 1.8,
          isFlake ? 2.1 + Math.random() * 2.2 : 4.2 + Math.random() * 4.6,
          windZ * 0.5 + (Math.random() - 0.5) * 1.8,
          isFlake ? 2.6 + Math.random() * 2.8 : 0.65 + Math.random() * 0.85,
          isFlake ? 0.088 + Math.random() * 0.072 : 0.044 + Math.random() * 0.032
        );
      }
    }
    const fireDrawCount = maxFireActiveIdx + 1;
    this.fireMesh.count = fireDrawCount;
    this.fireMesh.visible = fireDrawCount > 0;
    this.fireBedMesh.count = fireDrawCount;
    this.fireBedMesh.visible = fireDrawCount > 0;
    if (fireDirty && maxFireDirtyIdx >= 0) {
      const cnt = maxFireDirtyIdx + 1;
      this.fireMesh.instanceMatrix.clearUpdateRanges();
      this.fireMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.fireMesh.instanceMatrix.needsUpdate = true;
      this.fireAttr.clearUpdateRanges();
      this.fireAttr.addUpdateRange(0, cnt * 4);
      this.fireAttr.needsUpdate = true;
      this.fireBedMesh.instanceMatrix.clearUpdateRanges();
      this.fireBedMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.fireBedMesh.instanceMatrix.needsUpdate = true;
      this.fireBedAttr.clearUpdateRanges();
      this.fireBedAttr.addUpdateRange(0, cnt * 4);
      this.fireBedAttr.needsUpdate = true;
    }

    // Smooth active heat signal driving post-processing selective fire halation & heat haze
    const targetHeat = Math.min(1, activeFires / 14);
    this.activeFireHeat += (targetHeat - this.activeFireHeat) * Math.min(1, dt * 3.5);

    // Update 3 pooled flickering dynamic fire cluster PointLights around player
    const bestIndices = [bestI0, bestI1, bestI2];
    const bestPuffs = [bestP0, bestP1, bestP2];
    for (let k = 0; k < this.fireClusterLights.length; k++) {
      const pl = this.fireClusterLights[k];
      const idx = bestIndices[k];
      if (!hasFocus || idx < 0) {
        pl.intensity = 0;
        continue;
      }
      const f = this.fires[idx];
      const life01 = f.age / f.maxAge;
      const crackle = 0.86 + 0.14 * Math.sin(this.simTime * 21.0 + f.phase * 37.0) * Math.cos(this.simTime * 13.7 + k * 2.3);
      const pulse = (0.72 + 0.58 * bestPuffs[k]) * crackle * (1.0 - Math.max(0, life01 - 0.7) * 3.2);
      pl.position.set(f.x, f.y + f.scale * 0.78, f.z);
      pl.distance = Math.min(26, 12 + f.scale * 3.4);
      pl.intensity = Math.max(0, (3.6 + f.scale * 1.9) * f.intensity * pulse);
      pl.color.setRGB(1.0, 0.34 + bestPuffs[k] * 0.18, 0.08 + bestPuffs[k] * 0.05);
    }

    // 3. Billowing pyroclastic smoke plume update
    const smokeData = this.smokeAttr.array as Float32Array;
    let smokeDirty = false;
    let maxSmokeDirtyIdx = -1;
    let maxSmokeActiveIdx = -1;
    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      if (!s.active) continue;
      smokeDirty = true;
      if (i > maxSmokeDirtyIdx) maxSmokeDirtyIdx = i;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.smokeMesh.setMatrixAt(i, _zeroM4);
        smokeData[i * 4 + 3] = 0;
        continue;
      }
      if (i > maxSmokeActiveIdx) maxSmokeActiveIdx = i;
      const life01 = s.age / s.maxAge;
      s.vx += (windX * 0.35 - s.vx) * dt * 0.65;
      s.vz += (windZ * 0.35 - s.vz) * dt * 0.65;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.size += s.growRate * dt * (1.0 - life01 * 0.55);
      _pos.set(s.x, s.y, s.z);
      _quat.identity();
      _scl.set(s.size, s.size, s.size);
      _m4.compose(_pos, _quat, _scl);
      this.smokeMesh.setMatrixAt(i, _m4);
      smokeData[i * 4] = s.phase;
      smokeData[i * 4 + 1] = life01;
      smokeData[i * 4 + 2] = s.heat;
      smokeData[i * 4 + 3] = 0.88;
    }
    const smokeDrawCount = maxSmokeActiveIdx + 1;
    this.smokeMesh.count = smokeDrawCount;
    this.smokeMesh.visible = smokeDrawCount > 0;
    if (smokeDirty && maxSmokeDirtyIdx >= 0) {
      const cnt = maxSmokeDirtyIdx + 1;
      this.smokeMesh.instanceMatrix.clearUpdateRanges();
      this.smokeMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      this.smokeAttr.clearUpdateRanges();
      this.smokeAttr.addUpdateRange(0, cnt * 4);
      this.smokeAttr.needsUpdate = true;
    }

    // 4. 3-Archetype velocity-streaked sparks, tumbling ash flakes & bouncing cinders
    this.sparkSystem.update(dt, windX, windZ, plumes, this.deps.getGroundHeight);

    // Pulse volcanic canyon convective intensity gently (AgX-safe blackbody modulation)
    const glow = 1.85 + Math.sin(this.simTime * 3.1) * 0.25;
    this.ejectaRockBundle.uniforms.uEmissiveScale.value = glow;
    this.emberBedBundle.uniforms.uEmissiveScale.value = glow * 0.92;
  }

  private updatePool(pool: DebrisInstancePool, dt: number): void {
    const active = pool.activeIndices;
    if (active.length === 0) {
      if (pool.mesh.visible) {
        pool.mesh.count = 0;
        pool.mesh.visible = false;
      }
      return;
    }
    let dirty = false;
    let maxDirtyIdx = -1;
    let maxActiveIdx = -1;
    for (let ai = active.length - 1; ai >= 0; ai--) {
      const i = active[ai];
      const maxA = pool.maxAges[i];
      if (maxA <= 0) {
        pool.activeFlags[i] = 0;
        const last = active.pop()!;
        if (ai < active.length) active[ai] = last;
        continue;
      }
      pool.ages[i] += dt;
      const b = pool.bodies[i];
      if (pool.ages[i] >= maxA) {
        pool.maxAges[i] = 0;
        pool.activeFlags[i] = 0;
        const last = active.pop()!;
        if (ai < active.length) active[ai] = last;
        pool.mesh.setMatrixAt(i, _zeroM4);
        dirty = true;
        if (i > maxDirtyIdx) maxDirtyIdx = i;
        continue;
      }
      if (i > maxActiveIdx) maxActiveIdx = i;
      if (!b.settled) {
        const gy = this.deps.getGroundHeight(b.px, b.pz);
        const bounced = stepDebrisBody(b, dt, gy);
        if (bounced && Math.abs(b.vy) > 1.5) {
          this.spawnSmoke(b.px, gy + 0.25, b.pz, (Math.random() - 0.5) * 1.2, 1.4, (Math.random() - 0.5) * 1.2, 1.1, 1.4, 2.5, 0.25);
        }
        const sc = pool.scales[i];
        _pos.set(b.px, b.py, b.pz);
        _eul.set(b.rx, b.ry, b.rz);
        _quat.setFromEuler(_eul);
        _scl.set(sc, sc, sc);
        _m4.compose(_pos, _quat, _scl);
        pool.mesh.setMatrixAt(i, _m4);
        dirty = true;
        if (i > maxDirtyIdx) maxDirtyIdx = i;
      }
      // Trailing fire sparks / smoke wisps from burning flying debris
      if (pool.burning[i] && pool.ages[i] < 18) {
        pool.burnSmokeTimer[i] -= dt;
        if (pool.burnSmokeTimer[i] <= 0) {
          pool.burnSmokeTimer[i] = b.settled ? 0.95 : 0.14;
          if (!b.settled) {
            this.spawnEmber(b.px, b.py, b.pz, (Math.random() - 0.5) * 1.5, 1.8, (Math.random() - 0.5) * 1.5, 0.85, 0.95);
          } else {
            this.spawnSmoke(b.px, b.py + 0.25, b.pz, 0, 1.6, 0, 0.95, 0.8, 3.8, 0.65);
          }
        }
      }
    }
    pool.activeCount = active.length;
    const drawCount = maxActiveIdx + 1;
    pool.mesh.count = drawCount;
    pool.mesh.visible = drawCount > 0;
    if (dirty && maxDirtyIdx >= 0) {
      pool.mesh.instanceMatrix.clearUpdateRanges();
      pool.mesh.instanceMatrix.addUpdateRange(0, (maxDirtyIdx + 1) * 16);
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Pulls REAL loose debris (stone, timber, roof, ejecta, glass, trunks) AND volumetric smoke
   * into a spinning Keplerian Saturn-like accretion ring around the live singularity!
   * Also surgically snaps at most maxSnapTrees very close trees (far lighter than meteor).
   * Returns total captured orbiting mass count so damage scales with real matter swallowed.
   */
  public applySingularityField(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    pullRadius: number,
    gravityPower: number,
    swirlPower: number,
    dt: number,
    orbitAccelFn: (
      px: number, py: number, pz: number,
      cx: number, cy: number, cz: number,
      radius: number, pullRadius: number,
      gravityPower: number, swirlPower: number
    ) => [number, number, number],
    allowTreeSnap: boolean,
    maxSnapTrees: number
  ): number {
    const pools = [
      this.stonePool,
      this.timberPool,
      this.roofPool,
      this.ejectaPool,
      this.shardPool,
      this.trunkPool,
    ];
    const rSq = pullRadius * pullRadius;
    let captured = 0;

    for (let pIdx = 0; pIdx < pools.length; pIdx++) {
      const pool = pools[pIdx];
      const active = pool.activeIndices;
      for (let ai = 0; ai < active.length; ai++) {
        const i = active[ai];
        const b = pool.bodies[i];
        const dx = cx - b.px;
        const dy = cy - b.py;
        const dz = cz - b.pz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > rSq) continue;

        b.settled = false;
        // Keep orbiting debris alive while inside the gravity well
        pool.ages[i] = Math.min(pool.ages[i], Math.max(0, pool.maxAges[i] - 6));
        const [ax, ay, az] = orbitAccelFn(b.px, b.py, b.pz, cx, cy, cz, radius, pullRadius, gravityPower, swirlPower);
        b.vx = (b.vx + ax * dt) * Math.exp(-dt * 1.15);
        b.vy = (b.vy + ay * dt) * Math.exp(-dt * 1.35);
        b.vz = (b.vz + az * dt) * Math.exp(-dt * 1.15);
        // Exciting tidal spin as chunks tear around the accretion belt
        b.avx += (ax * 0.14 - b.avx * 0.4) * dt;
        b.avy += (Math.max(2.5, Math.abs(az) * 0.18) - b.avy * 0.3) * dt;
        captured++;
      }
    }

    // Pull & twist nearby volumetric smoke straight into the black hole!
    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      if (!s.active) continue;
      const dx = cx - s.x;
      const dy = cy - s.y;
      const dz = cz - s.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > rSq * 1.3) continue;
      const [ax, ay, az] = orbitAccelFn(s.x, s.y, s.z, cx, cy, cz, radius, pullRadius * 1.15, gravityPower * 0.72, swirlPower * 0.85);
      s.vx = (s.vx + ax * dt) * Math.exp(-dt * 1.4);
      s.vy = (s.vy + ay * dt) * Math.exp(-dt * 1.6);
      s.vz = (s.vz + az * dt) * Math.exp(-dt * 1.4);
    }

    // Surgical tree ripping strictly inside tight inner core during Phase 2+ (kept secondary vs meteor!)
    if (allowTreeSnap && maxSnapTrees > 0) {
      const snapR = Math.min(9.5, pullRadius * 0.62);
      const chunks = this.deps.getActiveChunks();
      let snapped = 0;
      for (let ci = 0; ci < chunks.length && snapped < maxSnapTrees; ci++) {
        const ch = chunks[ci];
        const trees = ch.veg.destructibleTrees;
        for (let ti = 0; ti < trees.length && snapped < maxSnapTrees; ti++) {
          const rec = trees[ti];
          if (rec.destroyed) continue;
          const dx = rec.x - cx;
          const dz = rec.z - cz;
          if (dx * dx + dz * dz > snapR * snapR) continue;
          rec.destroyed = true;
          snapped++;
          this.totalTreesDestroyed++;
          this.hideTreeInMeshes(ch.veg, rec);
          this.deps.collision.removeChunkCircle(ch.key, rec.collider);
          const by = this.deps.getGroundHeight(rec.x, rec.z);
          this.spawnPoolBody(
            this.trunkPool,
            rec.x, by + 3.0 * rec.sc, rec.z,
            -dx * 1.4, 9.5 + Math.random() * 4, -dz * 1.4,
            rec.sc * 0.85, 0.25, 0.2, 65, false,
            (Math.random() - 0.5) * 4.5, 4.0, (Math.random() - 0.5) * 4.5
          );
          for (let k = 0; k < 3; k++) {
            this.spawnPoolBody(
              this.timberPool,
              rec.x + (Math.random() - 0.5) * 0.9, by + 2.2 + k * 0.8, rec.z + (Math.random() - 0.5) * 0.9,
              -dx * 1.8 + (Math.random() - 0.5) * 5, 8 + Math.random() * 6, -dz * 1.8 + (Math.random() - 0.5) * 5,
              0.52 + Math.random() * 0.32, 0.14, 0.3, 48, false
            );
          }
          captured += 4;
        }
      }
    }

    // Spawn a few levitating rock pebbles when no loose debris is around yet so the orbit always looks iconic!
    if (captured < 8 && Math.random() < dt * 7.5) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.max(2.6, Math.min(pullRadius * 0.72, 4.2 + Math.random() * 5.2));
      const rx = cx + Math.cos(a) * rr;
      const rz = cz + Math.sin(a) * rr;
      const ry = this.deps.getGroundHeight(rx, rz);
      this.spawnPoolBody(
        Math.random() < 0.5 ? this.stonePool : this.ejectaPool,
        rx, ry + 0.35, rz,
        -Math.sin(a) * 6.5, 6.5 + Math.random() * 4.5, Math.cos(a) * 6.5,
        0.24 + Math.random() * 0.28, 0.2, 0.3, 28, false
      );
    }

    return captured;
  }

  /**
   * Hawking Collapse detonation: violently blasts EVERY orbiting debris body outward
   * as supersonic shrapnel + spawns cold blue-white Cherenkov sparks & minimal ground shock!
   */
  public detonateHawkingBlast(
    cx: number,
    cy: number,
    cz: number,
    blastRadius: number,
    ejectSpeed: number
  ): void {
    const pools = [
      this.stonePool,
      this.timberPool,
      this.roofPool,
      this.ejectaPool,
      this.shardPool,
      this.trunkPool,
    ];
    const rSq = blastRadius * blastRadius;
    for (let pIdx = 0; pIdx < pools.length; pIdx++) {
      const pool = pools[pIdx];
      const active = pool.activeIndices;
      for (let ai = 0; ai < active.length; ai++) {
        const i = active[ai];
        const b = pool.bodies[i];
        const dx = b.px - cx;
        const dy = b.py - cy;
        const dz = b.pz - cz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > rSq) continue;
        const dist = Math.sqrt(Math.max(0.08, dSq));
        const falloff = 1.0 - (dist / blastRadius) * 0.62;
        const spd = ejectSpeed * (0.72 + Math.random() * 0.55) * falloff;
        b.settled = false;
        b.vx = (dx / dist) * spd;
        b.vy = (dy / dist) * spd * 0.65 + 4.5 + Math.random() * 6.0;
        b.vz = (dz / dist) * spd;
        b.avx = (Math.random() - 0.5) * 14;
        b.avy = (Math.random() - 0.5) * 14;
        b.avz = (Math.random() - 0.5) * 14;
      }
    }

    // Blinding cold white-blue Cherenkov spark burst shooting radially outward
    for (let k = 0; k < 54; k++) {
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.35) * 1.45;
      const spd = (14 + Math.random() * 24) * (ejectSpeed / 36);
      this.emitSpark(
        k < 34 ? SparkKind.Needle : SparkKind.AshFlake,
        cx + Math.cos(a) * 0.8,
        cy + (Math.random() - 0.5) * 0.8,
        cz + Math.sin(a) * 0.8,
        Math.cos(a) * Math.cos(elev) * spd,
        Math.sin(elev) * spd,
        Math.sin(a) * Math.cos(elev) * spd,
        k < 34 ? 0.55 + Math.random() * 0.65 : 1.6 + Math.random() * 1.4,
        k < 34 ? 0.055 + Math.random() * 0.04 : 0.11,
        k < 34 ? 5200 : 2800
      );
    }

    // Subtle vehicle impulse if hypercar is close
    this.deps.onBlastCarImpulse?.(cx, cy, cz, blastRadius, ejectSpeed * 0.45);
  }

  /** Resets craters, restores intact buildings/colliders, clears rubble/fires on restart. */
  public reset(): void {
    clearCraters();
    this.deps.syncCraters(getActiveCraters(), this.simTime);
    this.totalTreesDestroyed = 0;
    this.totalBuildingsDestroyed = 0;

    for (const b of this.buildings) {
      b.damage = 0;
      b.destroyed = false;
      b.root.visible = true;
      if (b.ruinGroup) {
        this.group.remove(b.ruinGroup);
        for (const g of b.ruinDisposables) g.dispose();
        b.ruinGroup = null;
        b.ruinDisposables = [];
      }
    }

    const pools = [this.stonePool, this.timberPool, this.roofPool, this.ejectaPool, this.shardPool, this.trunkPool];
    for (const p of pools) {
      for (let i = 0; i < p.capacity; i++) {
        p.maxAges[i] = 0;
        p.bodies[i].settled = true;
        p.mesh.setMatrixAt(i, _zeroM4);
      }
      p.activeCount = 0;
      p.activeIndices.length = 0;
      p.activeFlags.fill(0);
      p.mesh.count = 0;
      p.mesh.visible = false;
      p.mesh.instanceMatrix.clearUpdateRanges();
      p.mesh.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < this.stumps.length; i++) {
      this.stumps[i].active = false;
      this.stumpMesh.setMatrixAt(i, _zeroM4);
    }
    this.stumpMesh.count = 0;
    this.stumpMesh.visible = false;
    this.stumpMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.fires.length; i++) {
      this.fires[i].active = false;
      this.fireMesh.setMatrixAt(i, _zeroM4);
      this.fireBedMesh.setMatrixAt(i, _zeroM4);
    }
    this.fireMesh.count = 0;
    this.fireMesh.visible = false;
    this.fireMesh.instanceMatrix.clearUpdateRanges();
    this.fireMesh.instanceMatrix.needsUpdate = true;
    (this.fireAttr.array as Float32Array).fill(0);
    this.fireAttr.clearUpdateRanges();
    this.fireAttr.needsUpdate = true;
    this.fireBedMesh.count = 0;
    this.fireBedMesh.visible = false;
    this.fireBedMesh.instanceMatrix.clearUpdateRanges();
    this.fireBedMesh.instanceMatrix.needsUpdate = true;
    (this.fireBedAttr.array as Float32Array).fill(0);
    this.fireBedAttr.clearUpdateRanges();
    this.fireBedAttr.needsUpdate = true;

    for (let i = 0; i < this.smokes.length; i++) {
      this.smokes[i].active = false;
      this.smokeMesh.setMatrixAt(i, _zeroM4);
    }
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    this.smokeMesh.instanceMatrix.clearUpdateRanges();
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    (this.smokeAttr.array as Float32Array).fill(0);
    this.smokeAttr.clearUpdateRanges();
    this.smokeAttr.needsUpdate = true;

    this.sparkSystem.reset();
    this.thermalPlumes.length = 0;
    this.activeFireHeat = 0;
    for (let i = 0; i < this.fireClusterLights.length; i++) {
      this.fireClusterLights[i].intensity = 0;
    }
  }

  public getActiveFireLights(): ReadonlyArray<THREE.PointLight> {
    return this.fireClusterLights;
  }

  public dispose(): void {
    for (const b of this.buildings) {
      if (b.ruinGroup) {
        for (const g of b.ruinDisposables) g.dispose();
      }
    }
    this.stonePool.mesh.dispose();
    this.timberPool.mesh.dispose();
    this.roofPool.mesh.dispose();
    this.ejectaPool.mesh.dispose();
    this.shardPool.mesh.dispose();
    this.trunkPool.mesh.dispose();
    this.stumpMesh.dispose();
    this.fireMesh.dispose();
    this.fireBedMesh.dispose();
    this.smokeMesh.dispose();
    this.sparkSystem.dispose();
    for (const pl of this.fireClusterLights) pl.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

export { _col };
