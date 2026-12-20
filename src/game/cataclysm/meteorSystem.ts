/**
 * Cinematic Hyperrealistic "Cataclysm" Meteor Power VFX Orchestrator for Umbra.
 * Replaces every toy silhouette with grounded atmospheric physics:
 *   1. Charge Ritual:
 *      - ZERO expanding red circle beneath the character! Replaced by dual counter-swirling
 *        volumetric crimson mist aura shells wrapping the monk + rising ember sparks + warm rim light.
 *      - Ground-zero target uses irregular domain-warped crimson-ash miasma pulling inward
 *        (plus subtle secondary mist markers for Tier 2+ satellite drops).
 *      - Overhead dark storm vortex torn open EXACTLY at zenith directly above the target.
 *      - Recursive Brownian-bridge fractal lightning with multi-stroke re-strike flicker.
 *   2. Pure Vertical Atmospheric Descent (dx === 0, dz === 0 for primary AND all satellites!):
 *      - Sculpted obsidian magma meteoroid + 3 shedding ablative shards
 *      - Rounded parabolic ionized bow-shock cap (blinding blue-white -> gold -> crimson)
 *      - Curl-shredded turbulent plasma wake + dense dark pyroclastic contrail
 *      - Prandtl-Glauert mid-air sonic condensation snap + unified 3-archetype spark trails.
 *   3. Multi-Stage Detonation:
 *      - Physical double-flash light signature (blue-white prompt flash -> dust dip -> amber surge)
 *      - Razor-thin Fresnel Mach condensation dome + eroded ground dust surge wall
 *      - 180-puff Perlin-Worley cauliflower mushroom cloud with internal fractal ash lightning
 *      - Direct emission into the unified 3-archetype GPU velocity-streaked SparkSystem.
 */

import * as THREE from 'three';
import {
  chargeToTier,
  consumeCataclysmLaunch,
  createCataclysmChargeState,
  pressCataclysmButton,
  releaseCataclysmButton,
  stepCataclysmCharge,
  type MeteorTierSpec,
} from './cataclysmMath';
import {
  computeVerticalDescentProgress,
  computeVerticalDropCoords,
  evaluateAuraBreath,
  evaluateDoubleFlashLight,
  evaluateLightningPhase,
  generateFractalLightning,
  generateGroundCrawlers,
} from './meteorVfxMath';
import {
  ABLAT_WAKE_FRAG,
  BOW_SHOCK_FRAG,
  BOW_SHOCK_VERT,
  buildCasterAuraGeo,
  buildParabolicBowShockGeo,
  buildTurbulentWakeGeo,
  CASTER_AURA_FRAG,
  CASTER_AURA_VERT,
  DOWNWASH_FRAG,
  DOWNWASH_VERT,
  DUST_WALL_FRAG,
  FRACTAL_BOLT_FRAG,
  FRACTAL_BOLT_VERT,
  TARGET_MIASMA_FRAG,
  TARGET_MIASMA_VERT,
  ZENITH_VORTEX_FRAG,
} from './meteorVfxShaders';
import {
  didShockwaveCrossListener,
  evaluateMushroomTimeline,
  evaluateShockwaveState,
  sampleMushroomVortexVelocity,
} from './mushroomPhysics';
import {
  buildBaseSurgeWallGeo,
  buildMachDomeGeo,
  buildMushroomVolumeGeo,
  buildWilsonCollarGeo,
  createBaseSurgeWallMaterial,
  createMachDomeMaterial,
  createMushroomVolumeMaterial,
  createWilsonCollarMaterial,
} from './mushroomCloudShaders';
import { VFX_OVERLAY_LAYER } from '../postProcessing';
import { buildVolcanicEjectaGeo } from './debrisGeometries';
import {
  createIncandescentRockMaterial,
  type IncandescentRockMaterialBundle,
} from './incandescentRockShader';
import { SparkKind } from './sparkSystem';
import {
  createPyroclasticSmokeMaterial,
  type PyroclasticSmokeMaterialBundle,
} from './volumetricFireShader';
import type { DestructionSystem } from './destructionSystem';

export interface MeteorSystemCallbacks {
  getGroundHeight: (x: number, z: number) => number;
  getPlayerAim: () => { px: number; pz: number; yaw: number; pitch: number };
  onLaunchAudio: (tier: number, descentSec: number) => void;
  onChargeAudio: (charge01: number, tier: number, active: boolean) => void;
  onImpactEffects: (tier: MeteorTierSpec, distance: number) => void;
  /** Fired on the exact tick the physical shockwave front crosses the player/listener. */
  onShockwaveHit?: (strength: number, dirX: number, dirZ: number, tier: number) => void;
}

const DROP_ALTITUDE = 94;
const PRIMARY_PLUME_CAP = 180;
const MAX_PLUME = 240; // [0..179] reserved strictly for primary mushroom, [180..239] for satellites!
const MAX_MUSHROOMS = 4;
const MAX_BOLTS = 8;
const MAX_SEGS_PER_BOLT = 220;
const MAX_BOLT_SEGS = MAX_BOLTS * MAX_SEGS_PER_BOLT;
const MAX_SAT_MARKERS = 5;

interface ActiveMeteor {
  group: THREE.Group;
  rock: THREE.Mesh;
  bowShock: THREE.Mesh;
  wake: THREE.Mesh;
  shards: THREE.Mesh[];
  shardOffsets: Array<{ r: number; angle: number; speed: number; yOff: number }>;
  sonicSnapHigh: boolean;
  sonicSnapLow: boolean;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  age: number;
  delay: number;
  duration: number;
  scale: number;
  tier: MeteorTierSpec;
  isPrimary: boolean;
  impacted: boolean;
  spinAxis: THREE.Vector3;
}

interface ActiveShockwave {
  group: THREE.Group;
  dome: THREE.Mesh;
  domeMat: THREE.ShaderMaterial;
  baseSurge: THREE.Mesh;
  baseSurgeMat: THREE.ShaderMaterial;
  dustRing: THREE.Mesh;
  dustMat: THREE.ShaderMaterial;
  vaporRing: THREE.Mesh;
  vaporMat: THREE.ShaderMaterial;
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
  maxRadius: number;
  prevRadius: number;
  currRadius: number;
  refractStrength: number;
  frontWidth: number;
  listenerCrossed: boolean;
  tier: MeteorTierSpec;
  flashPulse: number;
  isPrimary: boolean;
  isSonicSnapOnly: boolean;
}

interface ActiveMushroom {
  group: THREE.Group;
  volumeMesh: THREE.Mesh;
  volumeMat: THREE.ShaderMaterial;
  collar1: THREE.Mesh;
  collarMat1: THREE.ShaderMaterial;
  collar2: THREE.Mesh;
  collarMat2: THREE.ShaderMaterial;
  collar3: THREE.Mesh;
  collarMat3: THREE.ShaderMaterial;
  x: number;
  y: number;
  z: number;
  age: number;
  totalDuration: number;
  fireballRadius: number;
  tierNum: number;
  isPrimary: boolean;
  seed: number;
  internalFlash: number;
  boltTimer: number;
  suctionTimer: number;
  capYWorld: number;
  capMajorR: number;
  capMinorR: number;
  capHeat01: number;
  fireballKelvin: number;
  suction01: number;
  thermalFlash01: number;
}

interface PlumePuff {
  active: boolean;
  kind: 'stem' | 'cap' | 'skirt' | 'core';
  originX: number;
  originY: number;
  originZ: number;
  angle: number;
  vortexPhase: number;
  radiusBase: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  sizeStart: number;
  sizeEnd: number;
  age: number;
  maxAge: number;
  seed: number;
  heatInit: number;
  opacity: number;
  rotSpeed: number;
}

interface LightningBolt {
  active: boolean;
  age: number;
  maxAge: number;
  pulses: number;
  seed: number;
  segments: Float32Array;
  halfWidths: Float32Array;
  depths: Float32Array;
  progress: Float32Array;
  beads: Float32Array;
  segCount: number;
  originX: number;
  originY: number;
  originZ: number;
  strikeX: number;
  strikeY: number;
  strikeZ: number;
  struckGround: boolean;
  spawnGroundSparks: boolean;
}

const _zeroM4 = new THREE.Matrix4().makeScale(0, 0, 0);
const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scl = new THREE.Vector3();
const _downVec = new THREE.Vector3(0, -1, 0);

export class MeteorSystem {
  public readonly group = new THREE.Group();
  public readonly meteorLight: THREE.PointLight;
  public readonly chargeState = createCataclysmChargeState();

  private readonly destruction: DestructionSystem;
  private readonly callbacks: MeteorSystemCallbacks;
  private readonly activeMeteors: ActiveMeteor[] = [];
  private readonly activeShockwaves: ActiveShockwave[] = [];

  // Act I: Organic volumetric crimson mist aura around caster (NO flat red circle!)
  private readonly casterAuraInner: THREE.Mesh;
  private readonly casterAuraOuter: THREE.Mesh;
  private readonly casterAuraInnerMat: THREE.ShaderMaterial;
  private readonly casterAuraOuterMat: THREE.ShaderMaterial;
  private readonly casterAuraLight: THREE.PointLight;

  // Act I: Ground-zero organic crimson-ash miasma + satellite drop focus markers
  private readonly targetMiasmaMesh: THREE.Mesh;
  private readonly targetMiasmaMat: THREE.ShaderMaterial;
  private readonly satMiasmaMeshes: THREE.Mesh[] = [];
  private readonly satOffsets: Array<{ dx: number; dz: number }> = [];
  private lastSatSeed = -1;

  // Act I: Atmospheric downwash whisper column & zenith storm vortex
  private readonly downwashMesh: THREE.Mesh;
  private readonly downwashMat: THREE.ShaderMaterial;
  private readonly zenithVortexMesh: THREE.Mesh;
  private readonly zenithVortexMat: THREE.ShaderMaterial;

  // Act II: Sculpted asteroid core, parabolic bow-shock cap, turbulent wake & shard geometry
  private readonly asteroidGeo: THREE.BufferGeometry;
  private readonly shardGeo: THREE.BufferGeometry;
  private readonly asteroidBundle: IncandescentRockMaterialBundle;
  private readonly asteroidMat: THREE.MeshPhysicalMaterial;
  private readonly bowShockGeo: THREE.BufferGeometry;
  private readonly wakeGeo: THREE.BufferGeometry;
  private readonly bowShockMat: THREE.ShaderMaterial;
  private readonly wakeMat: THREE.ShaderMaterial;
  private readonly domeGeo: THREE.BufferGeometry;
  private readonly machDomeGeo: THREE.BufferGeometry;
  private readonly baseSurgeGeo: THREE.BufferGeometry;
  private readonly mushroomVolGeo: THREE.BufferGeometry;
  private readonly wilsonCollarGeo: THREE.BufferGeometry;
  private readonly waveGeo: THREE.BufferGeometry;
  private readonly noiseTex: THREE.Texture;
  private readonly shockwavePool: ActiveShockwave[] = [];
  private readonly activeMushrooms: ActiveMushroom[] = [];
  private readonly mushroomPool: ActiveMushroom[] = [];
  private readonly _projVec = new THREE.Vector3();
  private readonly _projEdge = new THREE.Vector3();
  private readonly _camRight = new THREE.Vector3();
  private readonly _lastFogColor = new THREE.Color(0x0a111c);
  private _lastFogDensity01 = 0.4;
  private readonly _lastMoonDir = new THREE.Vector3(-0.32, 0.82, 0.46).normalize();
  private readonly _coreColorScratch = new THREE.Color(1.0, 0.48, 0.14);

  // Act III: Volumetric cauliflower mushroom cloud rim puff pool (primary/satellite partitioned)
  private readonly plumeMesh: THREE.InstancedMesh;
  private readonly plumeAttr: THREE.InstancedBufferAttribute;
  private readonly plumeBundle: PyroclasticSmokeMaterialBundle;
  private readonly plumeMat: THREE.ShaderMaterial;
  private readonly plumes: PlumePuff[] = [];
  private plumeCursor = 0;
  private satPlumeCursor = PRIMARY_PLUME_CAP;

  // Fractal multi-stroke plasma lightning ribbons + synchronized flash light
  private readonly boltRibbonMesh: THREE.InstancedMesh;
  private readonly boltAttrA: THREE.InstancedBufferAttribute;
  private readonly boltAttrB: THREE.InstancedBufferAttribute;
  private readonly boltAttrMeta: THREE.InstancedBufferAttribute;
  private readonly boltAttrExtra: THREE.InstancedBufferAttribute;
  private readonly bolts: LightningBolt[] = [];
  private readonly boltFlashLight: THREE.PointLight;
  private ritualBoltTimer = 0;
  private wasAnyBolt = false;

  private readonly disposables: Array<{ dispose: () => void }> = [];

  private time = 0;
  private targetX = 0;
  private targetY = 0;
  private targetZ = 0;
  private lastImpactAge = 99;
  private lastImpactStrength = 0;
  private lastImpactX = 0;
  private lastImpactY = 0;
  private lastImpactZ = 0;
  private lightIntensity = 0;
  private skyGlowIntensity = 0;
  private castReleaseBurst = 0;
  private holdElapsed = 0;
  private meteorEmberTimer = 0;
  private auraEmberTimer = 0;

  constructor(destruction: DestructionSystem, callbacks: MeteorSystemCallbacks) {
    this.destruction = destruction;
    this.callbacks = callbacks;
    this.group.name = 'CataclysmMeteorSystem';

    this.noiseTex = destruction.vfxTextures.noiseAtlas;
    const smokeTex = destruction.vfxTextures.smokePuff;

    // Primary dynamic light for descending bolide & double-flash detonation
    this.meteorLight = new THREE.PointLight(0xff7224, 0, 150, 1.4);
    this.group.add(this.meteorLight);

    // Brief electric blue-white flash light pulsing strictly with fractal lightning re-strikes
    this.boltFlashLight = new THREE.PointLight(0x9bc4ff, 0, 95, 1.8);
    this.boltFlashLight.castShadow = false;
    this.group.add(this.boltFlashLight);

    // Subtle warm crimson rim light hugging the monk during charge (zero flat ground disc!)
    this.casterAuraLight = new THREE.PointLight(0xd92614, 0, 10, 2.0);
    this.casterAuraLight.castShadow = false;
    this.group.add(this.casterAuraLight);

    // ------------------------------------------------------------------
    // Act I: Dual Counter-Swirling Volumetric Crimson Mist Aura on Caster
    // ------------------------------------------------------------------
    const innerAuraGeo = buildCasterAuraGeo(1.18, 0.82, 1.08, 2.35);
    const outerAuraGeo = buildCasterAuraGeo(1.75, 1.24, 1.56, 2.85);
    const createAuraMat = (layerSign: number) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uCharge: { value: 0 },
          uBreath: { value: 0 },
          uLayerSign: { value: layerSign },
          uNoiseTex: { value: this.noiseTex },
        },
        vertexShader: CASTER_AURA_VERT,
        fragmentShader: CASTER_AURA_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      });

    this.casterAuraInnerMat = createAuraMat(-1.0);
    this.casterAuraOuterMat = createAuraMat(1.0);
    this.casterAuraInner = new THREE.Mesh(innerAuraGeo, this.casterAuraInnerMat);
    this.casterAuraOuter = new THREE.Mesh(outerAuraGeo, this.casterAuraOuterMat);
    this.casterAuraInner.visible = false;
    this.casterAuraOuter.visible = false;
    this.casterAuraInner.renderOrder = 10;
    this.casterAuraOuter.renderOrder = 11;
    this.group.add(this.casterAuraInner, this.casterAuraOuter);

    // ------------------------------------------------------------------
    // Act I: Organic Ground-Zero Crimson-Ash Miasma + Satellite Markers
    // ------------------------------------------------------------------
    const miasmaGeo = new THREE.PlaneGeometry(2, 2);
    miasmaGeo.rotateX(-Math.PI / 2);
    this.targetMiasmaMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCharge: { value: 0 },
        uOpacity: { value: 0 },
        uNoiseTex: { value: this.noiseTex },
      },
      vertexShader: TARGET_MIASMA_VERT,
      fragmentShader: TARGET_MIASMA_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.targetMiasmaMesh = new THREE.Mesh(miasmaGeo, this.targetMiasmaMat);
    this.targetMiasmaMesh.visible = false;
    this.targetMiasmaMesh.renderOrder = 9;
    this.group.add(this.targetMiasmaMesh);

    for (let i = 0; i < MAX_SAT_MARKERS; i++) {
      const m = new THREE.Mesh(miasmaGeo, this.targetMiasmaMat);
      m.visible = false;
      m.renderOrder = 9;
      this.group.add(m);
      this.satMiasmaMeshes.push(m);
      this.satOffsets.push({ dx: 0, dz: 0 });
    }

    // Feather-thin barometric downwash shimmer linking zenith vortex straight to target
    const dwGeo = new THREE.CylinderGeometry(1.6, 3.2, DROP_ALTITUDE, 20, 8, true);
    dwGeo.translate(0, DROP_ALTITUDE * 0.5, 0);
    this.downwashMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCharge: { value: 0 },
        uOpacity: { value: 0 },
        uNoiseTex: { value: this.noiseTex },
      },
      vertexShader: DOWNWASH_VERT,
      fragmentShader: DOWNWASH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.downwashMesh = new THREE.Mesh(dwGeo, this.downwashMat);
    this.downwashMesh.visible = false;
    this.downwashMesh.renderOrder = 11;
    this.group.add(this.downwashMesh);

    // Overhead dark pyroclastic storm cloud vortex centered EXACTLY at zenith above target
    const vortexGeo = new THREE.PlaneGeometry(68, 68);
    vortexGeo.rotateX(Math.PI / 2);
    this.zenithVortexMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpen: { value: 0 },
        uNoiseTex: { value: this.noiseTex },
      },
      vertexShader: TARGET_MIASMA_VERT,
      fragmentShader: ZENITH_VORTEX_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.zenithVortexMesh = new THREE.Mesh(vortexGeo, this.zenithVortexMat);
    this.zenithVortexMesh.visible = false;
    this.zenithVortexMesh.renderOrder = 13;
    this.zenithVortexMesh.layers.set(VFX_OVERLAY_LAYER);
    this.group.add(this.zenithVortexMesh);

    // ------------------------------------------------------------------
    // Act II: Asteroid Core, Ablating Shards, Parabolic Bow-Shock & Wake
    // ------------------------------------------------------------------
    this.asteroidGeo = buildVolcanicEjectaGeo(777);
    this.shardGeo = buildVolcanicEjectaGeo(911);
    this.asteroidBundle = createIncandescentRockMaterial({
      crackFreq: 3.15,
      canyonDepth: 0.165,
      emissiveScale: 2.55,
      cooling: 0.0,
      isBolide: true,
      useRockMeta: true,
      useRockSeed: false,
    });
    this.asteroidMat = this.asteroidBundle.material;
    this.bowShockGeo = buildParabolicBowShockGeo();
    this.wakeGeo = buildTurbulentWakeGeo();

    this.bowShockMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0.96 }, uNoiseTex: { value: this.noiseTex } },
      vertexShader: BOW_SHOCK_VERT,
      fragmentShader: BOW_SHOCK_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.wakeMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0.92 }, uNoiseTex: { value: this.noiseTex } },
      vertexShader: BOW_SHOCK_VERT,
      fragmentShader: ABLAT_WAKE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });

    this.domeGeo = new THREE.SphereGeometry(1, 30, 18, 0, Math.PI * 2, 0, Math.PI * 0.56);
    this.machDomeGeo = buildMachDomeGeo();
    this.baseSurgeGeo = buildBaseSurgeWallGeo();
    this.mushroomVolGeo = buildMushroomVolumeGeo();
    this.wilsonCollarGeo = buildWilsonCollarGeo();
    this.waveGeo = new THREE.PlaneGeometry(2, 2);
    this.waveGeo.rotateX(-Math.PI / 2);

    // ------------------------------------------------------------------
    // Act III: Volumetric Cauliflower Mushroom Cloud Pool
    // ------------------------------------------------------------------
    const plumeGeo = new THREE.PlaneGeometry(1, 1);
    const plumeData = new Float32Array(MAX_PLUME * 4);
    this.plumeAttr = new THREE.InstancedBufferAttribute(plumeData, 4);
    this.plumeAttr.setUsage(THREE.DynamicDrawUsage);
    plumeGeo.setAttribute('aSmokeData', this.plumeAttr);
    this.plumeBundle = createPyroclasticSmokeMaterial(
      smokeTex,
      this.noiseTex,
      true,
      destruction.vfxTextures.blackbodyLut
    );
    this.plumeMat = this.plumeBundle.material;
    this.plumeMesh = new THREE.InstancedMesh(plumeGeo, this.plumeMat, MAX_PLUME);
    this.plumeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.plumeMesh.frustumCulled = false;
    this.plumeMesh.renderOrder = 15;
    this.plumeMesh.layers.set(VFX_OVERLAY_LAYER);
    this.plumeMesh.count = 0;
    this.plumeMesh.visible = false;
    for (let i = 0; i < MAX_PLUME; i++) {
      this.plumeMesh.setMatrixAt(i, _zeroM4);
      this.plumes.push({
        active: false, kind: 'cap',
        originX: 0, originY: 0, originZ: 0, angle: 0, vortexPhase: 0, radiusBase: 1,
        x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0,
        sizeStart: 1, sizeEnd: 4, age: 0, maxAge: 1, seed: Math.random(),
        heatInit: 0.5, opacity: 0.9, rotSpeed: 0.5,
      });
    }
    this.plumeMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.plumeMesh);

    // ------------------------------------------------------------------
    // Fractal Tapered Multi-Stroke Plasma Lightning Ribbons
    // ------------------------------------------------------------------
    const boltGeo = new THREE.PlaneGeometry(1.0, 1.0);
    this.boltAttrA = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOLT_SEGS * 3), 3);
    this.boltAttrB = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOLT_SEGS * 3), 3);
    this.boltAttrMeta = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOLT_SEGS * 3), 3);
    this.boltAttrExtra = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOLT_SEGS * 3), 3);
    this.boltAttrA.setUsage(THREE.DynamicDrawUsage);
    this.boltAttrB.setUsage(THREE.DynamicDrawUsage);
    this.boltAttrMeta.setUsage(THREE.DynamicDrawUsage);
    this.boltAttrExtra.setUsage(THREE.DynamicDrawUsage);
    boltGeo.setAttribute('aBoltA', this.boltAttrA);
    boltGeo.setAttribute('aBoltB', this.boltAttrB);
    boltGeo.setAttribute('aBoltMeta', this.boltAttrMeta);
    boltGeo.setAttribute('aBoltExtra', this.boltAttrExtra);
    const boltRibbonMat = new THREE.ShaderMaterial({
      vertexShader: FRACTAL_BOLT_VERT,
      fragmentShader: FRACTAL_BOLT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.boltRibbonMesh = new THREE.InstancedMesh(boltGeo, boltRibbonMat, MAX_BOLT_SEGS);
    this.boltRibbonMesh.frustumCulled = false;
    this.boltRibbonMesh.renderOrder = 18;
    this.boltRibbonMesh.layers.set(VFX_OVERLAY_LAYER);
    this.boltRibbonMesh.count = 0;
    this.boltRibbonMesh.visible = false;
    for (let i = 0; i < MAX_BOLTS; i++) {
      this.bolts.push({
        active: false,
        age: 0,
        maxAge: 0.34,
        pulses: 3,
        seed: Math.random(),
        segments: new Float32Array(MAX_SEGS_PER_BOLT * 6),
        halfWidths: new Float32Array(MAX_SEGS_PER_BOLT),
        depths: new Float32Array(MAX_SEGS_PER_BOLT),
        progress: new Float32Array(MAX_SEGS_PER_BOLT),
        beads: new Float32Array(MAX_SEGS_PER_BOLT),
        segCount: 0,
        originX: 0,
        originY: 0,
        originZ: 0,
        strikeX: 0,
        strikeY: 0,
        strikeZ: 0,
        struckGround: false,
        spawnGroundSparks: false,
      });
    }
    this.group.add(this.boltRibbonMesh);

    this.disposables.push(
      innerAuraGeo, outerAuraGeo, this.casterAuraInnerMat, this.casterAuraOuterMat,
      miasmaGeo, this.targetMiasmaMat,
      dwGeo, this.downwashMat,
      vortexGeo, this.zenithVortexMat,
      this.asteroidGeo, this.shardGeo, this.asteroidMat,
      this.bowShockGeo, this.wakeGeo, this.bowShockMat, this.wakeMat,
      this.domeGeo, this.machDomeGeo, this.baseSurgeGeo, this.mushroomVolGeo, this.wilsonCollarGeo, this.waveGeo,
      plumeGeo, this.plumeMat,
      boltGeo, boltRibbonMat
    );
  }

  public onButtonDown(): boolean {
    const accepted = pressCataclysmButton(this.chargeState);
    if (accepted) {
      this.holdElapsed = 0;
      this.lastSatSeed = -1;
      this.updateAimTarget();
      const spec = chargeToTier(this.chargeState.charge);
      this.callbacks.onChargeAudio(this.chargeState.charge, spec.tier, true);
    }
    return accepted;
  }

  public onButtonUp(): void {
    const launchNow = releaseCataclysmButton(this.chargeState, this.holdElapsed);
    this.holdElapsed = 0;
    if (launchNow) {
      this.launchStrike();
    }
  }

  public getChargeHudState(): {
    active: boolean;
    charge: number;
    tier: number;
    tierLabel: string;
    countdownRatio: number;
    cooldownRatio: number;
    castPoseCharge: number;
    castPoseRelease: number;
  } {
    const spec = chargeToTier(this.chargeState.charge);
    return {
      active: this.chargeState.active,
      charge: this.chargeState.charge,
      tier: this.chargeState.active ? spec.tier : 0,
      tierLabel: this.chargeState.active ? spec.label : '',
      countdownRatio: this.chargeState.active ? Math.max(0, Math.min(1, this.chargeState.countdown / 1.35)) : 0,
      cooldownRatio: Math.max(0, Math.min(1, this.chargeState.cooldown / 1.1)),
      castPoseCharge: this.chargeState.active ? this.chargeState.charge : 0,
      castPoseRelease: this.castReleaseBurst,
    };
  }

  public getSkyGlow(): number {
    return this.skyGlowIntensity;
  }

  public getActiveCount(): { meteors: number; explosions: number } {
    return { meteors: this.activeMeteors.length, explosions: this.activeShockwaves.length };
  }

  /** Syncs mushroom plume lighting & aerial perspective with live sky/fog state. */
  public syncAtmosphere(fogColor: THREE.Color, fogDensity01: number, moonDir: THREE.Vector3): void {
    this._lastFogColor.copy(fogColor);
    this._lastFogDensity01 = Math.max(0, Math.min(1, fogDensity01));
    this._lastMoonDir.copy(moonDir).normalize();
    const expFog = 0.004 + this._lastFogDensity01 * 0.011;
    this.plumeBundle.uniforms.uFogColor.value.copy(fogColor);
    this.plumeBundle.uniforms.uFogDensity.value = expFog;
    this.plumeBundle.uniforms.uMoonDir.value.copy(this._lastMoonDir);
    for (let i = 0; i < this.activeMushrooms.length; i++) {
      const m = this.activeMushrooms[i];
      m.volumeMat.uniforms.uFogColor.value.copy(fogColor);
      m.volumeMat.uniforms.uFogDensity.value = expFog;
      m.volumeMat.uniforms.uMoonDir.value.copy(this._lastMoonDir);
      m.collarMat1.uniforms.uFogColor.value.copy(fogColor);
      m.collarMat2.uniforms.uFogColor.value.copy(fogColor);
      m.collarMat3.uniforms.uFogColor.value.copy(fogColor);
    }
    for (let i = 0; i < this.activeShockwaves.length; i++) {
      this.activeShockwaves[i].baseSurgeMat.uniforms.uFogColor.value.copy(fogColor);
    }
  }

  /**
   * Computes screen-space optical shockwave refraction & prompt thermal flash uniforms
   * for the single-pass CinematicFinishShader (zero extra render targets!).
   */
  public getShockwaveOptics(
    camera: THREE.PerspectiveCamera,
    aspect: number
  ): {
    centerX: number;
    centerY: number;
    radius: number;
    width: number;
    strength: number;
    aspect: number;
    flash: number;
  } {
    let bestSw: ActiveShockwave | null = null;
    let bestStr = 0;
    for (let i = 0; i < this.activeShockwaves.length; i++) {
      const sw = this.activeShockwaves[i];
      if (sw.isSonicSnapOnly) continue;
      const w = sw.refractStrength * (sw.isPrimary ? 1.0 : 0.45);
      if (w > bestStr) {
        bestStr = w;
        bestSw = sw;
      }
    }

    let flash = 0;
    let bestFlashMag = 0;
    for (let i = 0; i < this.activeMushrooms.length; i++) {
      const m = this.activeMushrooms[i];
      if (!m.isPrimary) continue;
      const val = m.thermalFlash01 * (0.56 + m.tierNum * 0.12);
      if (Math.abs(val) > bestFlashMag) {
        bestFlashMag = Math.abs(val);
        flash = val;
      }
    }

    if (!bestSw || bestStr < 0.006) {
      return { centerX: 0.5, centerY: 0.5, radius: 0, width: 0.05, strength: 0, aspect, flash };
    }

    this._projVec.set(bestSw.x, bestSw.y + 3.0, bestSw.z).project(camera);
    const behind = this._projVec.z > 1.0 || this._projVec.z < -1.0;
    const cx = this._projVec.x * 0.5 + 0.5;
    const cy = this._projVec.y * 0.5 + 0.5;

    // Project exact physical world shockwave radius along camera right vector for aspect-correct wave circle
    this._camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    this._projEdge
      .set(bestSw.x, bestSw.y + 3.0, bestSw.z)
      .addScaledVector(this._camRight, Math.max(1.0, bestSw.currRadius))
      .project(camera);
    const dxA = (this._projEdge.x * 0.5 + 0.5 - cx) * aspect;
    const dyA = this._projEdge.y * 0.5 + 0.5 - cy;
    const screenRad = Math.min(2.2, Math.max(0.015, Math.hypot(dxA, dyA)));

    const distToCam = camera.position.distanceTo(
      this._projVec.set(bestSw.x, bestSw.y + 3.0, bestSw.z)
    );
    // When wave surrounds or passes camera, push gentle wide optical punch cleanly
    const distScale = behind ? 0.25 : 1.0;
    const screenWidth = Math.max(0.024, Math.min(0.24, (bestSw.frontWidth / Math.max(8, distToCam)) * aspect * 1.45));

    return {
      centerX: cx,
      centerY: cy,
      radius: behind ? 0.5 : screenRad,
      width: screenWidth,
      strength: bestStr * distScale * (0.72 + bestSw.tier.tier * 0.09),
      aspect,
      flash,
    };
  }

  private refreshSatelliteOffsets(tier: MeteorTierSpec, aim: { px: number; pz: number; yaw: number }): void {
    if (tier.tier === this.lastSatSeed) return;
    this.lastSatSeed = tier.tier;
    const fwdX = -Math.sin(aim.yaw);
    const fwdZ = -Math.cos(aim.yaw);
    for (let i = 0; i < MAX_SAT_MARKERS; i++) {
      if (i >= tier.satelliteCount) {
        this.satOffsets[i].dx = 0;
        this.satOffsets[i].dz = 0;
        continue;
      }
      const a = (i / Math.max(1, tier.satelliteCount)) * Math.PI * 2 + tier.tier * 0.61;
      const spread = tier.craterRadius * (0.62 + ((i * 37) % 10) * 0.04);
      let dx = Math.cos(a) * spread;
      let dz = Math.sin(a) * spread;
      // Keep every satellite safely forward away from the player camera
      const sx = this.targetX + dx;
      const sz = this.targetZ + dz;
      const dxP = sx - aim.px;
      const dzP = sz - aim.pz;
      const distP = Math.hypot(dxP, dzP);
      const minSafe = 20 + tier.tier * 2.0;
      if (distP < minSafe) {
        const push = distP > 0.1 ? minSafe / distP : 1;
        const safeX = aim.px + (distP > 0.1 ? dxP * push : fwdX * minSafe);
        const safeZ = aim.pz + (distP > 0.1 ? dzP * push : fwdZ * minSafe);
        dx = safeX - this.targetX;
        dz = safeZ - this.targetZ;
      }
      this.satOffsets[i].dx = dx;
      this.satOffsets[i].dz = dz;
    }
  }

  /** Launches primary meteor + Tier 2+ satellite cluster in 100% PURE VERTICAL DROP! */
  public launchStrike(overrideTier?: MeteorTierSpec): void {
    const tier = overrideTier ?? consumeCataclysmLaunch(this.chargeState);
    this.updateAimTarget();
    const aim = this.callbacks.getPlayerAim();
    this.refreshSatelliteOffsets(tier, aim);

    this.castReleaseBurst = 1.0;
    this.callbacks.onChargeAudio(0, 0, false);
    this.callbacks.onLaunchAudio(tier.tier, tier.descentDuration);

    // Primary bolide: exact zenith drop dead-center onto (targetX, targetY, targetZ)!
    const primaryDrop = computeVerticalDropCoords(this.targetX, this.targetY, this.targetZ, DROP_ALTITUDE);
    this.spawnMeteor(
      primaryDrop.startX, primaryDrop.startY, primaryDrop.startZ,
      primaryDrop.targetX, primaryDrop.targetY, primaryDrop.targetZ,
      tier,
      tier.meteorScale * 0.80,
      0,
      tier.descentDuration,
      true
    );

    // Dramatic sky-tear fractal bolt + ground crawlers striking straight down as vortex ruptures!
    this.spawnLightningBolt(
      this.targetX, this.targetY + DROP_ALTITUDE - 2, this.targetZ,
      this.targetX + (Math.random() - 0.5) * 3.5, this.targetY + 0.3, this.targetZ + (Math.random() - 0.5) * 3.5,
      11.5, 0.44, 4, true
    );

    // Flanking satellites ALSO plunge purely vertically onto their exact ground focus markers!
    for (let i = 0; i < tier.satelliteCount; i++) {
      const sx = this.targetX + this.satOffsets[i].dx;
      const sz = this.targetZ + this.satOffsets[i].dz;
      const sy = this.callbacks.getGroundHeight(sx, sz);
      const satDrop = computeVerticalDropCoords(sx, sy, sz, DROP_ALTITUDE + 4 + (i % 3) * 6);
      const satTier = chargeToTier(Math.max(0.05, (tier.tier - 2) / 5));
      this.spawnMeteor(
        satDrop.startX, satDrop.startY, satDrop.startZ,
        satDrop.targetX, satDrop.targetY, satDrop.targetZ,
        satTier,
        tier.meteorScale * (0.28 + Math.random() * 0.14),
        0.16 + i * 0.16,
        tier.descentDuration * (0.90 + Math.random() * 0.14),
        false
      );
    }
    this.lastSatSeed = -1;
  }

  private spawnMeteor(
    startX: number, startY: number, startZ: number,
    targetX: number, targetY: number, targetZ: number,
    tier: MeteorTierSpec,
    scale: number,
    delay: number,
    duration: number,
    isPrimary: boolean
  ): void {
    const group = new THREE.Group();
    const rock = new THREE.Mesh(this.asteroidGeo, this.asteroidMat);
    rock.scale.setScalar(scale * 1.12);
    group.add(rock);

    const bowShock = new THREE.Mesh(this.bowShockGeo, this.bowShockMat);
    bowShock.scale.setScalar(scale * 0.88);
    bowShock.position.y = -scale * 0.38;
    group.add(bowShock);

    const wake = new THREE.Mesh(this.wakeGeo, this.wakeMat);
    wake.scale.set(scale * 0.72, Math.max(0.85, scale * 0.78), scale * 0.72);
    wake.position.y = scale * 0.15;
    group.add(wake);

    // Shedding ablative boulder fragments orbiting & peeling behind primary bolide
    const shards: THREE.Mesh[] = [];
    const shardOffsets: Array<{ r: number; angle: number; speed: number; yOff: number }> = [];
    const shardCount = isPrimary ? 3 : 0;
    for (let i = 0; i < shardCount; i++) {
      const sh = new THREE.Mesh(this.shardGeo, this.asteroidMat);
      sh.scale.setScalar(scale * (0.16 + Math.random() * 0.14));
      group.add(sh);
      shards.push(sh);
      shardOffsets.push({
        r: scale * (1.25 + i * 0.42),
        angle: (i / shardCount) * Math.PI * 2,
        speed: 2.2 + Math.random() * 2.4,
        yOff: scale * (1.1 + i * 1.35),
      });
    }

    group.position.set(startX, startY, startZ);
    group.visible = delay <= 0;
    this.group.add(group);

    // Orientation stays exact vertical (ram nose pointing straight down -Y!)
    group.quaternion.identity();

    this.activeMeteors.push({
      group, rock, bowShock, wake, shards, shardOffsets,
      sonicSnapHigh: false, sonicSnapLow: false,
      startX, startY, startZ, targetX, targetY, targetZ,
      age: 0, delay, duration, scale, tier, isPrimary, impacted: false,
      spinAxis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
    });
  }

  private acquireShockwaveSlot(tier: MeteorTierSpec): ActiveShockwave {
    let sw = this.shockwavePool.pop();
    if (!sw) {
      const group = new THREE.Group();
      const domeBundle = createMachDomeMaterial(this.noiseTex);
      const dome = new THREE.Mesh(this.machDomeGeo, domeBundle.material);
      dome.renderOrder = 17;
      dome.layers.set(VFX_OVERLAY_LAYER);
      group.add(dome);

      const surgeBundle = createBaseSurgeWallMaterial(this.noiseTex);
      const baseSurge = new THREE.Mesh(this.baseSurgeGeo, surgeBundle.material);
      baseSurge.renderOrder = 16;
      baseSurge.layers.set(VFX_OVERLAY_LAYER);
      group.add(baseSurge);

      const vaporMat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: this.time }, uOpacity: { value: 0.0 }, uColor: { value: new THREE.Color(1.05, 1.08, 1.18) }, uNoiseTex: { value: this.noiseTex } },
        vertexShader: TARGET_MIASMA_VERT,
        fragmentShader: DUST_WALL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const vaporRing = new THREE.Mesh(this.waveGeo, vaporMat);
      vaporRing.renderOrder = 17;
      vaporRing.layers.set(VFX_OVERLAY_LAYER);
      group.add(vaporRing);

      const dustMat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: this.time }, uOpacity: { value: 0.0 }, uColor: { value: new THREE.Color(0.85, 0.36, 0.14) }, uNoiseTex: { value: this.noiseTex } },
        vertexShader: TARGET_MIASMA_VERT,
        fragmentShader: DUST_WALL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
      });
      const dustRing = new THREE.Mesh(this.waveGeo, dustMat);
      dustRing.renderOrder = 15;
      group.add(dustRing);

      this.disposables.push(domeBundle.material, surgeBundle.material, vaporMat, dustMat);
      sw = {
        group,
        dome,
        domeMat: domeBundle.material,
        baseSurge,
        baseSurgeMat: surgeBundle.material,
        dustRing,
        dustMat,
        vaporRing,
        vaporMat,
        x: 0, y: 0, z: 0, age: 0, maxAge: 1, maxRadius: 1,
        prevRadius: 0, currRadius: 0, refractStrength: 0, frontWidth: 3.0,
        listenerCrossed: false,
        tier,
        flashPulse: 0,
        isPrimary: false,
        isSonicSnapOnly: false,
      };
    }
    sw.group.visible = true;
    sw.tier = tier;
    sw.age = 0;
    sw.prevRadius = 0;
    sw.currRadius = 0;
    sw.refractStrength = 0;
    sw.listenerCrossed = false;
    sw.baseSurgeMat.uniforms.uFogColor.value.copy(this._lastFogColor);
    return sw;
  }

  private acquireMushroomSlot(): ActiveMushroom {
    let m = this.mushroomPool.pop();
    if (!m) {
      const group = new THREE.Group();
      const volBundle = createMushroomVolumeMaterial(this.noiseTex);
      const volumeMesh = new THREE.Mesh(this.mushroomVolGeo, volBundle.material);
      volumeMesh.renderOrder = 14;
      volumeMesh.layers.set(VFX_OVERLAY_LAYER);
      volumeMesh.frustumCulled = false;
      group.add(volumeMesh);

      const c1 = createWilsonCollarMaterial(this.noiseTex);
      const collar1 = new THREE.Mesh(this.wilsonCollarGeo, c1.material);
      collar1.renderOrder = 15;
      collar1.layers.set(VFX_OVERLAY_LAYER);
      group.add(collar1);

      const c2 = createWilsonCollarMaterial(this.noiseTex);
      const collar2 = new THREE.Mesh(this.wilsonCollarGeo, c2.material);
      collar2.renderOrder = 15;
      collar2.layers.set(VFX_OVERLAY_LAYER);
      group.add(collar2);

      const c3 = createWilsonCollarMaterial(this.noiseTex);
      const collar3 = new THREE.Mesh(this.wilsonCollarGeo, c3.material);
      collar3.renderOrder = 15;
      collar3.layers.set(VFX_OVERLAY_LAYER);
      group.add(collar3);

      this.disposables.push(volBundle.material, c1.material, c2.material, c3.material);
      m = {
        group,
        volumeMesh,
        volumeMat: volBundle.material,
        collar1,
        collarMat1: c1.material,
        collar2,
        collarMat2: c2.material,
        collar3,
        collarMat3: c3.material,
        x: 0, y: 0, z: 0, age: 0, totalDuration: 14, fireballRadius: 16,
        tierNum: 1, isPrimary: true, seed: 0, internalFlash: 0,
        boltTimer: 0.4, suctionTimer: 0.1,
        capYWorld: 10, capMajorR: 8, capMinorR: 4, capHeat01: 1, fireballKelvin: 4500,
        suction01: 0, thermalFlash01: 1,
      };
    }
    m.group.visible = true;
    m.volumeMat.uniforms.uFogColor.value.copy(this._lastFogColor);
    m.volumeMat.uniforms.uFogDensity.value = 0.004 + this._lastFogDensity01 * 0.011;
    m.volumeMat.uniforms.uMoonDir.value.copy(this._lastMoonDir);
    m.collarMat1.uniforms.uFogColor.value.copy(this._lastFogColor);
    m.collarMat2.uniforms.uFogColor.value.copy(this._lastFogColor);
    m.collarMat3.uniforms.uFogColor.value.copy(this._lastFogColor);
    return m;
  }

  private spawnSonicRingSnap(x: number, y: number, z: number, radius: number, tier: MeteorTierSpec): void {
    const sw = this.acquireShockwaveSlot(tier);
    sw.group.position.set(x, y, z);
    sw.x = x; sw.y = y; sw.z = z;
    sw.dome.visible = false;
    sw.baseSurge.visible = false;
    sw.dustRing.visible = false;
    sw.vaporRing.visible = true;
    sw.vaporRing.position.y = 0;
    sw.vaporMat.uniforms.uTime.value = this.time;
    sw.vaporMat.uniforms.uOpacity.value = 0.52;
    sw.vaporMat.uniforms.uColor.value.setRGB(1.05, 1.15, 1.35);
    sw.maxAge = 0.65;
    sw.maxRadius = radius;
    sw.flashPulse = 0.5;
    sw.isPrimary = false;
    sw.isSonicSnapOnly = true;
    this.group.add(sw.group);
    this.activeShockwaves.push(sw);
  }

  private spawnPlumePuff(p: Omit<PlumePuff, 'active' | 'age'>, isPrimary = true): void {
    let idx: number;
    if (isPrimary) {
      idx = this.plumeCursor;
      this.plumeCursor = (this.plumeCursor + 1) % PRIMARY_PLUME_CAP;
    } else {
      idx = this.satPlumeCursor;
      this.satPlumeCursor = PRIMARY_PLUME_CAP + ((this.satPlumeCursor - PRIMARY_PLUME_CAP + 1) % (MAX_PLUME - PRIMARY_PLUME_CAP));
    }
    const slot = this.plumes[idx];
    slot.active = true;
    slot.kind = p.kind;
    slot.originX = p.originX; slot.originY = p.originY; slot.originZ = p.originZ;
    slot.angle = p.angle; slot.vortexPhase = p.vortexPhase; slot.radiusBase = p.radiusBase;
    slot.x = p.x; slot.y = p.y; slot.z = p.z;
    slot.vx = p.vx; slot.vy = p.vy; slot.vz = p.vz;
    slot.sizeStart = p.sizeStart; slot.sizeEnd = p.sizeEnd;
    slot.age = 0; slot.maxAge = p.maxAge; slot.seed = p.seed;
    slot.heatInit = p.heatInit; slot.opacity = p.opacity; slot.rotSpeed = p.rotSpeed;
  }

  private spawnLightningBolt(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    roughness: number, maxAge: number, pulses = 3, withGroundCrawlers = false
  ): void {
    const slot = this.bolts.find((b) => !b.active) ?? this.bolts[0];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.pulses = pulses;
    slot.seed = Math.random() * 100;
    slot.originX = 0.5 * (x0 + x1);
    slot.originY = Math.min(y0, y1) + 5.0;
    slot.originZ = 0.5 * (z0 + z1);
    slot.strikeX = x1;
    slot.strikeY = y1;
    slot.strikeZ = z1;
    slot.struckGround = false;
    slot.spawnGroundSparks = withGroundCrawlers;

    const crawlerBudget = withGroundCrawlers ? 36 : 0;
    const mainBudget = MAX_SEGS_PER_BOLT - crawlerBudget;
    const res = generateFractalLightning(
      x0, y0, z0, x1, y1, z1,
      roughness, slot.seed, mainBudget,
      slot.segments, slot.halfWidths, slot.depths,
      slot.progress, slot.beads
    );
    let totalSegs = res.segmentCount;

    if (withGroundCrawlers && totalSegs < MAX_SEGS_PER_BOLT - 8) {
      const cSegs = new Float32Array(crawlerBudget * 6);
      const cWidths = new Float32Array(crawlerBudget);
      const cDepths = new Float32Array(crawlerBudget);
      const cProg = new Float32Array(crawlerBudget);
      const cBeads = new Float32Array(crawlerBudget);
      const cRes = generateGroundCrawlers(
        x1, z1, 6.8 + Math.random() * 4.5, slot.seed + 7.3, crawlerBudget,
        this.callbacks.getGroundHeight,
        cSegs, cWidths, cDepths, cProg, cBeads
      );
      for (let k = 0; k < cRes.segmentCount && totalSegs < MAX_SEGS_PER_BOLT; k++) {
        const src = k * 6;
        const dst = totalSegs * 6;
        slot.segments[dst] = cSegs[src];
        slot.segments[dst + 1] = cSegs[src + 1];
        slot.segments[dst + 2] = cSegs[src + 2];
        slot.segments[dst + 3] = cSegs[src + 3];
        slot.segments[dst + 4] = cSegs[src + 4];
        slot.segments[dst + 5] = cSegs[src + 5];
        slot.halfWidths[totalSegs] = cWidths[k];
        slot.depths[totalSegs] = cDepths[k];
        slot.progress[totalSegs] = cProg[k];
        slot.beads[totalSegs] = cBeads[k];
        totalSegs++;
      }
    }
    slot.segCount = totalSegs;
  }

  private spawnExplosion(x: number, y: number, z: number, tier: MeteorTierSpec, isPrimary: boolean): void {
    // 1. Upgraded multi-layer Sedov-Taylor shockwave: double-walled Mach condensation dome
    //    + towering 3D rolling base-surge dust wall (6-18m tall!) + mist trail + sound lag!
    const sw = this.acquireShockwaveSlot(tier);
    sw.group.position.set(x, y, z);
    sw.x = x; sw.y = y; sw.z = z;
    sw.dome.visible = true;
    sw.domeMat.uniforms.uTime.value = this.time;
    sw.domeMat.uniforms.uOpacity.value = 0;
    sw.domeMat.uniforms.uFlash.value = 1.0;

    sw.baseSurge.visible = true;
    sw.baseSurgeMat.uniforms.uTime.value = this.time;
    sw.baseSurgeMat.uniforms.uAlpha.value = 0;
    sw.baseSurgeMat.uniforms.uHeat01.value = isPrimary ? 1.0 : 0.72;

    sw.vaporRing.visible = true;
    sw.vaporRing.position.y = 4.2;
    sw.vaporMat.uniforms.uTime.value = this.time;
    sw.vaporMat.uniforms.uOpacity.value = 0.62;
    sw.vaporMat.uniforms.uColor.value.setRGB(1.05, 1.12, 1.24);

    sw.dustRing.visible = true;
    sw.dustRing.position.y = 0.45;
    sw.dustMat.uniforms.uTime.value = this.time;
    sw.dustMat.uniforms.uOpacity.value = 0.76;
    sw.dustMat.uniforms.uColor.value.setRGB(0.68, 0.30, 0.12);

    sw.maxAge = isPrimary ? 2.8 + tier.tier * 0.34 : 1.7 + tier.tier * 0.18;
    sw.maxRadius = tier.blastRadius * (isPrimary ? 2.35 : 1.55);
    sw.flashPulse = isPrimary ? 1.0 : 0.52;
    sw.isPrimary = isPrimary;
    sw.isSonicSnapOnly = false;
    this.group.add(sw.group);
    this.activeShockwaves.push(sw);

    // 2. Monumental 3D raymarched volumetric mushroom cloud ("seta") + Wilson condensation collars!
    if (this.activeMushrooms.length >= MAX_MUSHROOMS) {
      const oldestIdx = this.activeMushrooms.findIndex((mm) => !mm.isPrimary);
      const dropIdx = oldestIdx >= 0 ? oldestIdx : 0;
      const dropped = this.activeMushrooms.splice(dropIdx, 1)[0];
      dropped.group.visible = false;
      this.group.remove(dropped.group);
      this.mushroomPool.push(dropped);
    }
    const mush = this.acquireMushroomSlot();
    mush.group.position.set(x, y - 0.5, z);
    mush.x = x; mush.y = y; mush.z = z;
    mush.age = 0;
    mush.totalDuration = isPrimary ? 12.5 + tier.tier * 1.1 : 6.5 + tier.tier * 0.55;
    mush.fireballRadius = tier.fireballRadius;
    mush.tierNum = tier.tier;
    mush.isPrimary = isPrimary;
    mush.seed = Math.random() * 17.3;
    mush.internalFlash = isPrimary ? 1.0 : 0.4;
    mush.boltTimer = 0.45 + Math.random() * 0.35;
    mush.suctionTimer = 0.08;
    mush.volumeMat.uniforms.uSeed.value = mush.seed;
    mush.volumeMat.uniforms.uAlpha.value = 0;
    mush.collar1.visible = false;
    mush.collar2.visible = false;
    mush.collar3.visible = false;
    this.group.add(mush.group);
    this.activeMushrooms.push(mush);

    // 3. Dedicated rim cauliflower puffs circulating around the 3D mushroom torus!
    const R = tier.fireballRadius;
    const scaleFactor = isPrimary ? 1.0 : 0.56;
    const coreCount = Math.round((isPrimary ? 12 : 4) * (0.7 + tier.tier * 0.12));
    const capCount = Math.round((isPrimary ? 38 : 10) * (0.75 + tier.tier * 0.12));
    const stemCount = Math.round((isPrimary ? 18 : 5) * (0.75 + tier.tier * 0.12));
    const skirtCount = Math.round((isPrimary ? 24 : 8) * (0.75 + tier.tier * 0.12));

    for (let i = 0; i < coreCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * R * 0.36;
      this.spawnPlumePuff({
        kind: 'core', originX: x, originY: y, originZ: z, angle: a, vortexPhase: Math.random(), radiusBase: rr,
        x: x + Math.cos(a) * rr, y: y + 1.4 + Math.random() * R * 0.45, z: z + Math.sin(a) * rr,
        vx: Math.cos(a) * (2.2 + Math.random() * 4.2), vy: 6.5 + Math.random() * 10.0, vz: Math.sin(a) * (2.2 + Math.random() * 4.2),
        sizeStart: R * (0.44 + Math.random() * 0.28) * scaleFactor, sizeEnd: R * (1.18 + Math.random() * 0.48) * scaleFactor,
        maxAge: (isPrimary ? 5.2 : 2.8) + Math.random() * 2.8, seed: Math.random(), heatInit: 0.95 + Math.random() * 0.22, opacity: 0.90, rotSpeed: (Math.random() - 0.5) * 0.9,
      }, isPrimary);
    }
    for (let i = 0; i < capCount; i++) {
      const a = (i / Math.max(1, capCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.32;
      const ringR = R * (0.48 + Math.random() * 0.58);
      this.spawnPlumePuff({
        kind: 'cap', originX: x, originY: y, originZ: z, angle: a, vortexPhase: Math.random() * 0.4, radiusBase: ringR,
        x: x + Math.cos(a) * ringR * 0.38, y: y + 2.2 + Math.random() * 3.0, z: z + Math.sin(a) * ringR * 0.38,
        vx: Math.cos(a) * (6.2 + Math.random() * 6.0) * scaleFactor, vy: (10.5 + Math.random() * 8.0) * scaleFactor, vz: Math.sin(a) * (6.2 + Math.random() * 6.0) * scaleFactor,
        sizeStart: R * (0.40 + Math.random() * 0.26) * scaleFactor, sizeEnd: R * (1.28 + Math.random() * 0.55) * scaleFactor,
        maxAge: (isPrimary ? 8.8 : 4.2) + Math.random() * 3.6, seed: Math.random(), heatInit: 0.45 + Math.random() * 0.50, opacity: 0.88, rotSpeed: (Math.random() - 0.5) * 1.1,
      }, isPrimary);
    }
    for (let i = 0; i < stemCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * R * 0.28;
      this.spawnPlumePuff({
        kind: 'stem', originX: x, originY: y, originZ: z, angle: a, vortexPhase: i / Math.max(1, stemCount), radiusBase: rr,
        x: x + Math.cos(a) * rr, y: y + 0.8 + (i / Math.max(1, stemCount)) * 4.5, z: z + Math.sin(a) * rr,
        vx: Math.cos(a) * 1.2, vy: (7.5 + Math.random() * 6.8) * scaleFactor, vz: Math.sin(a) * 1.2,
        sizeStart: R * (0.36 + Math.random() * 0.18) * scaleFactor, sizeEnd: R * (0.95 + Math.random() * 0.38) * scaleFactor,
        maxAge: (isPrimary ? 8.2 : 4.0) + Math.random() * 3.2, seed: Math.random(), heatInit: 0.32 + Math.random() * 0.42, opacity: 0.86, rotSpeed: (Math.random() - 0.5) * 0.8,
      }, isPrimary);
    }
    for (let i = 0; i < skirtCount; i++) {
      const a = (i / Math.max(1, skirtCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = (18 + Math.random() * 14) * scaleFactor;
      this.spawnPlumePuff({
        kind: 'skirt', originX: x, originY: y, originZ: z, angle: a, vortexPhase: Math.random(), radiusBase: R * 0.45,
        x: x + Math.cos(a) * R * 0.35, y: y + 0.8 + Math.random() * 1.4, z: z + Math.sin(a) * R * 0.35,
        vx: Math.cos(a) * spd, vy: 2.0 + Math.random() * 3.2, vz: Math.sin(a) * spd,
        sizeStart: R * (0.34 + Math.random() * 0.20) * scaleFactor, sizeEnd: R * (1.12 + Math.random() * 0.45) * scaleFactor,
        maxAge: (isPrimary ? 3.8 : 2.2) + Math.random() * 1.8, seed: Math.random(), heatInit: 0.16 + Math.random() * 0.28, opacity: 0.78, rotSpeed: (Math.random() - 0.5) * 0.6,
      }, isPrimary);
    }

    // 3. Emit fireworks directly into the unified 3-archetype GPU velocity-streaked SparkSystem!
    const burstN = isPrimary ? 64 + tier.tier * 16 : 22;
    for (let i = 0; i < burstN; i++) {
      const a = Math.random() * Math.PI * 2;
      const elev = 0.24 + Math.random() * 1.08;
      const spd = (12 + Math.random() * 24) * (0.72 + tier.tier * 0.1);
      const r = Math.random();
      const kind = r < 0.20 ? SparkKind.AshFlake : r < 0.48 ? SparkKind.Cinder : SparkKind.Needle;
      this.destruction.emitSpark(
        kind,
        x + Math.cos(a) * 1.6,
        y + 1.0 + Math.random() * 2.4,
        z + Math.sin(a) * 1.6,
        Math.cos(a) * Math.cos(elev) * spd,
        Math.sin(elev) * spd,
        Math.sin(a) * Math.cos(elev) * spd,
        kind === SparkKind.AshFlake ? 3.2 + Math.random() * 3.0 : kind === SparkKind.Cinder ? 1.8 + Math.random() * 1.6 : 0.65 + Math.random() * 0.95,
        kind === SparkKind.AshFlake ? 0.12 + Math.random() * 0.09 : kind === SparkKind.Cinder ? 0.08 + Math.random() * 0.05 : 0.055 + Math.random() * 0.04,
        kind === SparkKind.Needle ? 2850 + Math.random() * 550 : undefined
      );
    }

    // 4. Fractal multi-pulse volcanic ash lightning crackling inside the eruption plume!
    const boltN = isPrimary ? 3 + Math.min(3, tier.tier) : 1;
    for (let i = 0; i < boltN; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = R * (0.55 + Math.random() * 0.85);
      this.spawnLightningBolt(
        x + (Math.random() - 0.5) * R * 0.45,
        y + 3 + Math.random() * R * 0.6,
        z + (Math.random() - 0.5) * R * 0.45,
        x + Math.cos(a) * rr,
        y + 12 + Math.random() * R * 1.9,
        z + Math.sin(a) * rr,
        5.8 + tier.tier * 1.4,
        0.32 + Math.random() * 0.24,
        3
      );
    }

    // Arm physical double-flash signature for primary impact
    if (isPrimary) {
      this.lastImpactAge = 0;
      this.lastImpactStrength = 44 + tier.tier * 16;
      this.lastImpactX = x;
      this.lastImpactY = y + 7.5;
      this.lastImpactZ = z;
    }
  }

  private updateAimTarget(): void {
    const aim = this.callbacks.getPlayerAim();
    const fwdX = -Math.sin(aim.yaw);
    const fwdZ = -Math.cos(aim.yaw);
    const dist = Math.max(20, Math.min(58, 34 + aim.pitch * 36));
    this.targetX = aim.px + fwdX * dist;
    this.targetZ = aim.pz + fwdZ * dist;
    this.targetY = this.callbacks.getGroundHeight(this.targetX, this.targetZ);
  }

  public update(dt: number): void {
    this.time += dt;
    this.castReleaseBurst = Math.max(0, this.castReleaseBurst - dt * 2.2);
    this.skyGlowIntensity = Math.max(0, this.skyGlowIntensity - dt * 0.36);
    this.lightIntensity = Math.max(0, this.lightIntensity - dt * 36);
    this.lastImpactAge += dt;

    this.plumeBundle.uniforms.uTime.value = this.time;
    this.asteroidBundle.update(this.time);
    this.bowShockMat.uniforms.uTime.value = this.time;
    this.wakeMat.uniforms.uTime.value = this.time;

    if (this.chargeState.holding) {
      this.holdElapsed += dt;
    }
    const autoLaunch = stepCataclysmCharge(this.chargeState, dt);
    if (autoLaunch) {
      this.holdElapsed = 0;
      this.launchStrike();
    }

    // ------------------------------------------------------------------
    // 1. Act I: Organic Crimson Mist Aura on Caster + Miasma Ground Zero
    // ------------------------------------------------------------------
    if (this.chargeState.active) {
      this.updateAimTarget();
      const aim = this.callbacks.getPlayerAim();
      const spec = chargeToTier(this.chargeState.charge);
      this.refreshSatelliteOffsets(spec, aim);
      this.callbacks.onChargeAudio(this.chargeState.charge, spec.tier, true);

      const c = this.chargeState.charge;
      const breath = evaluateAuraBreath(c, this.time);
      const casterY = this.callbacks.getGroundHeight(aim.px, aim.pz);

      // Dual counter-swirling crimson mist funnels enveloping the monk (zero flat circle!)
      this.casterAuraInner.visible = true;
      this.casterAuraOuter.visible = true;
      this.casterAuraInner.position.set(aim.px, casterY, aim.pz);
      this.casterAuraOuter.position.set(aim.px, casterY, aim.pz);
      const auraS = 0.88 + c * 0.42;
      this.casterAuraInner.scale.set(auraS, 0.78 + c * 0.38, auraS);
      this.casterAuraOuter.scale.set(auraS * 1.12, 0.82 + c * 0.48, auraS * 1.12);
      this.casterAuraInnerMat.uniforms.uTime.value = this.time;
      this.casterAuraInnerMat.uniforms.uCharge.value = c;
      this.casterAuraInnerMat.uniforms.uBreath.value = breath;
      this.casterAuraOuterMat.uniforms.uTime.value = this.time;
      this.casterAuraOuterMat.uniforms.uCharge.value = c;
      this.casterAuraOuterMat.uniforms.uBreath.value = breath;

      // Subtle warm crimson rim light hugging monk's robes
      this.casterAuraLight.position.set(aim.px, casterY + 1.15, aim.pz);
      this.casterAuraLight.intensity = 1.4 + breath * 3.8;

      // Swirling ash flakes & ember needles rising straight from around the monk's cloak
      this.auraEmberTimer -= dt;
      if (this.auraEmberTimer <= 0) {
        this.auraEmberTimer = Math.max(0.035, 0.14 - c * 0.09);
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.55 + Math.random() * (0.95 + c * 0.65);
        const isFlake = Math.random() < 0.45;
        this.destruction.emitSpark(
          isFlake ? SparkKind.AshFlake : SparkKind.Needle,
          aim.px + Math.cos(ang) * rad,
          casterY + 0.12 + Math.random() * 0.55,
          aim.pz + Math.sin(ang) * rad,
          -Math.sin(ang) * (1.2 + c * 1.8),
          1.8 + c * 3.2 + Math.random() * 1.6,
          Math.cos(ang) * (1.2 + c * 1.8),
          isFlake ? 1.4 + Math.random() * 1.2 : 0.45 + Math.random() * 0.4,
          isFlake ? 0.068 + Math.random() * 0.048 : 0.032 + Math.random() * 0.022,
          isFlake ? 1480 : 2150 + c * 600
        );
      }

      // Ground-zero organic crimson-ash miasma at exact drop point
      this.targetMiasmaMesh.visible = true;
      this.targetMiasmaMesh.position.set(this.targetX, this.targetY + 0.25, this.targetZ);
      this.targetMiasmaMesh.scale.setScalar(spec.craterRadius * 1.18);
      this.targetMiasmaMat.uniforms.uTime.value = this.time;
      this.targetMiasmaMat.uniforms.uCharge.value = c;
      this.targetMiasmaMat.uniforms.uOpacity.value = 0.68 + c * 0.30;

      // Secondary subtle miasma focus markers showing exact vertical drop spots of satellites!
      for (let i = 0; i < MAX_SAT_MARKERS; i++) {
        const sm = this.satMiasmaMeshes[i];
        if (i < spec.satelliteCount) {
          const sx = this.targetX + this.satOffsets[i].dx;
          const sz = this.targetZ + this.satOffsets[i].dz;
          sm.visible = true;
          sm.position.set(sx, this.callbacks.getGroundHeight(sx, sz) + 0.22, sz);
          sm.scale.setScalar(Math.max(3.6, spec.craterRadius * 0.42));
        } else {
          sm.visible = false;
        }
      }

      // Feather-thin barometric downwash column linking zenith storm vortex to target ground
      this.downwashMesh.visible = true;
      this.downwashMesh.position.set(this.targetX, this.targetY, this.targetZ);
      this.downwashMesh.scale.set(0.72 + c * 0.52, 1, 0.72 + c * 0.52);
      this.downwashMat.uniforms.uTime.value = this.time;
      this.downwashMat.uniforms.uCharge.value = c;
      this.downwashMat.uniforms.uOpacity.value = 0.32 + c * 0.44;

      // Overhead dark storm cloud vortex centered DEAD CENTER at zenith over target!
      this.zenithVortexMesh.visible = true;
      this.zenithVortexMesh.position.set(this.targetX, this.targetY + DROP_ALTITUDE + 1.5, this.targetZ);
      this.zenithVortexMat.uniforms.uTime.value = this.time;
      this.zenithVortexMat.uniforms.uOpen.value = Math.min(1, 0.28 + c * 0.78);

      this.skyGlowIntensity = Math.max(this.skyGlowIntensity, 0.14 + c * 0.32);

      // Stepped-leader fractal lightning + ground crawlers arcing from storm eye to miasma!
      this.ritualBoltTimer -= dt;
      if (this.ritualBoltTimer <= 0) {
        this.ritualBoltTimer = 0.42 - c * 0.22;
        this.spawnLightningBolt(
          this.targetX + (Math.random() - 0.5) * 10,
          this.targetY + DROP_ALTITUDE,
          this.targetZ + (Math.random() - 0.5) * 10,
          this.targetX + (Math.random() - 0.5) * spec.craterRadius * 0.55,
          this.targetY + 0.3,
          this.targetZ + (Math.random() - 0.5) * spec.craterRadius * 0.55,
          10.8,
          0.36 + Math.random() * 0.14,
          3,
          true
        );
      }

      // Levitating glowing ash flakes pulled skyward out of the ground-zero miasma
      if (Math.random() < dt * (14 + c * 28)) {
        const a = Math.random() * Math.PI * 2;
        const rr = Math.random() * spec.craterRadius * 0.85;
        const ex = this.targetX + Math.cos(a) * rr;
        const ez = this.targetZ + Math.sin(a) * rr;
        const isFlake = Math.random() < 0.5;
        this.destruction.emitSpark(
          isFlake ? SparkKind.AshFlake : SparkKind.Needle,
          ex, this.callbacks.getGroundHeight(ex, ez) + 0.25, ez,
          (Math.random() - 0.5) * 2.2, 8 + Math.random() * 14, (Math.random() - 0.5) * 2.2,
          isFlake ? 1.8 + Math.random() * 1.4 : 0.65 + Math.random() * 0.65,
          isFlake ? 0.10 : 0.045,
          isFlake ? 1650 : 2550
        );
      }
    } else {
      this.casterAuraInner.visible = false;
      this.casterAuraOuter.visible = false;
      this.casterAuraLight.intensity = 0;
      this.targetMiasmaMesh.visible = false;
      this.downwashMesh.visible = false;
      for (let i = 0; i < MAX_SAT_MARKERS; i++) this.satMiasmaMeshes[i].visible = false;
      if (this.activeMeteors.length === 0) {
        this.zenithVortexMesh.visible = false;
      }
    }

    // ------------------------------------------------------------------
    // 2. Act II: Pure Vertical Hypervelocity Meteor Bolides
    // ------------------------------------------------------------------
    for (let i = this.activeMeteors.length - 1; i >= 0; i--) {
      const m = this.activeMeteors[i];
      if (m.delay > 0) {
        m.delay -= dt;
        if (m.delay <= 0) m.group.visible = true;
        continue;
      }
      m.age += dt;
      const t = Math.min(1, m.age / m.duration);
      const ease = computeVerticalDescentProgress(t);
      const px = m.startX; // exact vertical X!
      const py = m.startY + (m.targetY - m.startY) * ease;
      const pz = m.startZ; // exact vertical Z!

      m.group.position.set(px, py, pz);
      m.rock.rotateOnAxis(m.spinAxis, dt * 3.8);
      this.asteroidBundle.uniforms.uRamDirWorld.value.copy(_downVec);

      // Orbit & shed ablative rock fragments around primary bolide
      for (let k = 0; k < m.shards.length; k++) {
        const so = m.shardOffsets[k];
        const ang = so.angle + this.time * so.speed;
        const driftBack = so.yOff * (0.75 + ease * 1.15);
        m.shards[k].position.set(
          Math.cos(ang) * so.r * (0.85 + ease * 0.35),
          driftBack,
          Math.sin(ang) * so.r * (0.85 + ease * 0.35)
        );
        m.shards[k].rotation.x += dt * 5.2;
        m.shards[k].rotation.z += dt * 3.7;
      }

      // Dramatic Prandtl-Glauert mid-air sonic vapor snaps during vertical plunge
      if (m.isPrimary) {
        if (!m.sonicSnapHigh && ease >= 0.42) {
          m.sonicSnapHigh = true;
          this.spawnSonicRingSnap(px, py, pz, m.tier.fireballRadius * 0.65, m.tier);
        }
        if (!m.sonicSnapLow && ease >= 0.76) {
          m.sonicSnapLow = true;
          this.spawnSonicRingSnap(px, py, pz, m.tier.fireballRadius * 0.92, m.tier);
        }
        this.meteorLight.position.set(px, py - 2.5, pz);
        this.meteorLight.color.setRGB(1.0, 0.56 + ease * 0.25, 0.22 + ease * 0.45);
        this.lightIntensity = Math.max(this.lightIntensity, 16 + ease * 34);
        this.skyGlowIntensity = Math.max(this.skyGlowIntensity, 0.28 + ease * 0.42);
      }

      // Unified 3-archetype ablation sparks & dense dark pyroclastic entry contrail
      this.meteorEmberTimer -= dt;
      if (this.meteorEmberTimer <= 0) {
        this.meteorEmberTimer = 0.018;
        this.destruction.emitSpark(
          Math.random() < 0.28 ? SparkKind.Cinder : SparkKind.Needle,
          px + (Math.random() - 0.5) * m.scale * 1.45,
          py + m.scale * 0.45,
          pz + (Math.random() - 0.5) * m.scale * 1.45,
          (Math.random() - 0.5) * 11,
          16 + Math.random() * 18,
          (Math.random() - 0.5) * 11,
          0.45 + Math.random() * 0.55,
          0.065 + Math.random() * 0.045,
          3100
        );
        this.destruction.spawnSmoke(
          px + (Math.random() - 0.5) * m.scale * 0.65,
          py + m.scale * 3.4,
          pz + (Math.random() - 0.5) * m.scale * 0.65,
          (Math.random() - 0.5) * 2.2,
          1.2 + Math.random() * 2.0,
          (Math.random() - 0.5) * 2.2,
          m.scale * 2.35,
          3.8,
          5.2,
          0.86
        );
      }

      if (t >= 1 && !m.impacted) {
        m.impacted = true;
        this.group.remove(m.group);
        this.activeMeteors.splice(i, 1);

        const gy = this.callbacks.getGroundHeight(m.targetX, m.targetZ);
        this.destruction.detonate(m.targetX, m.targetZ, m.tier);
        this.spawnExplosion(m.targetX, gy, m.targetZ, m.tier, m.isPrimary);

        const aim = this.callbacks.getPlayerAim();
        const dist = Math.hypot(m.targetX - aim.px, m.targetZ - aim.pz);
        this.skyGlowIntensity = Math.min(0.95, 0.54 + m.tier.tier * 0.08);
        this.callbacks.onImpactEffects(m.tier, dist);
      }
    }

    // ------------------------------------------------------------------
    // 3. Step Sedov-Taylor Mach Shockwaves, 3D Base-Surge Walls & Speed-of-Sound Hit!
    // ------------------------------------------------------------------
    const aimNow = this.callbacks.getPlayerAim();
    for (let i = this.activeShockwaves.length - 1; i >= 0; i--) {
      const sw = this.activeShockwaves[i];
      sw.age += dt;
      const t = Math.min(1, sw.age / sw.maxAge);
      if (t >= 1) {
        sw.group.visible = false;
        this.group.remove(sw.group);
        if (this.shockwavePool.length < 10) {
          this.shockwavePool.push(sw);
        }
        this.activeShockwaves.splice(i, 1);
        continue;
      }

      if (sw.isSonicSnapOnly) {
        sw.vaporRing.scale.setScalar(sw.maxRadius * (0.45 + Math.pow(t, 0.55) * 2.8));
        sw.vaporMat.uniforms.uTime.value = this.time;
        sw.vaporMat.uniforms.uOpacity.value = (1.0 - smoothstep01(0.0, 1.0, t)) * 0.54;
        continue;
      }

      const st = evaluateShockwaveState(sw.age, sw.maxRadius, sw.maxAge, sw.tier.tier);
      sw.prevRadius = sw.currRadius;
      sw.currRadius = st.radius;
      sw.refractStrength = st.refractStrength;
      sw.frontWidth = st.frontWidth;

      // Physical speed-of-sound arrival jolt + wind-swept dust burst right across the player!
      if (sw.isPrimary && !sw.listenerCrossed) {
        const dxL = aimNow.px - sw.x;
        const dzL = aimNow.pz - sw.z;
        const distL = Math.hypot(dxL, dzL);
        if (didShockwaveCrossListener(sw.prevRadius, sw.currRadius, distL)) {
          sw.listenerCrossed = true;
          const invD = distL > 0.1 ? 1 / distL : 0;
          const dirX = dxL * invD;
          const dirZ = dzL * invD;
          const hitStrength = Math.max(0.24, (1.0 - t * 0.65) * (0.62 + sw.tier.tier * 0.14));
          this.callbacks.onShockwaveHit?.(hitStrength, dirX, dirZ, sw.tier.tier);
          // Blast-wind debris & ash ripping directly past the camera along the shock vector!
          const pyGround = this.callbacks.getGroundHeight(aimNow.px, aimNow.pz);
          for (let k = 0; k < 22; k++) {
            const perpX = -dirZ;
            const perpZ = dirX;
            const lat = (Math.random() - 0.5) * 9.5;
            const spd = (18 + Math.random() * 18) * (0.7 + hitStrength * 0.45);
            const isNeedle = k < 8;
            this.destruction.emitSpark(
              isNeedle ? SparkKind.Needle : SparkKind.AshFlake,
              aimNow.px - dirX * (1.8 + Math.random() * 3.0) + perpX * lat,
              pyGround + 0.35 + Math.random() * 3.2,
              aimNow.pz - dirZ * (1.8 + Math.random() * 3.0) + perpZ * lat,
              dirX * spd + perpX * (Math.random() - 0.5) * 4.5,
              1.6 + Math.random() * 4.2,
              dirZ * spd + perpZ * (Math.random() - 0.5) * 4.5,
              isNeedle ? 0.45 + Math.random() * 0.45 : 1.15 + Math.random() * 0.95,
              isNeedle ? 0.045 : 0.13 + Math.random() * 0.08,
              isNeedle ? 2450 : 980
            );
          }
        }
      }

      // Double-contour N-wave Mach condensation dome with grounded vertical Y-stem
      sw.dome.scale.set(Math.max(0.5, st.radius), Math.max(0.8, st.radius * 0.64 + st.machHeight * 0.68), Math.max(0.5, st.radius));
      sw.domeMat.uniforms.uTime.value = this.time;
      sw.domeMat.uniforms.uOpacity.value = st.domeAlpha * sw.flashPulse;
      sw.domeMat.uniforms.uFlash.value = Math.max(0, 1.0 - t * 3.4);

      // Colossal opaque 3D curling base-surge dust roller hugging terrain (7-22m tall!)
      const surgeR = Math.max(0.8, st.radius * 0.93);
      sw.baseSurge.scale.set(surgeR, Math.max(1.4, st.surgeHeight), surgeR);
      sw.baseSurgeMat.uniforms.uTime.value = this.time;
      sw.baseSurgeMat.uniforms.uAlpha.value = st.surgeAlpha;
      sw.baseSurgeMat.uniforms.uHeat01.value = Math.max(0, 1.0 - t * 1.38);

      sw.dustRing.scale.setScalar(Math.max(0.8, st.radius * 1.04));
      sw.dustMat.uniforms.uTime.value = this.time;
      sw.dustMat.uniforms.uOpacity.value = st.surgeAlpha * 0.85;

      // Fast-skimming precursor Mach pressure sheen racing ahead of the heavy dirt wall!
      sw.vaporRing.scale.setScalar(Math.max(0.8, st.precursorRadius));
      sw.vaporRing.position.y = 1.6 + t * 11.5;
      sw.vaporMat.uniforms.uTime.value = this.time;
      sw.vaporMat.uniforms.uOpacity.value = st.precursorAlpha * 0.78;
    }

    // ------------------------------------------------------------------
    // 3b. Step Monumental 3D Raymarched Mushroom Clouds + Wilson Collars
    // ------------------------------------------------------------------
    let primaryCoreMush: ActiveMushroom | null = null;
    for (let i = this.activeMushrooms.length - 1; i >= 0; i--) {
      const m = this.activeMushrooms[i];
      m.age += dt;
      if (m.age >= m.totalDuration) {
        m.group.visible = false;
        this.group.remove(m.group);
        if (this.mushroomPool.length < MAX_MUSHROOMS) {
          this.mushroomPool.push(m);
        }
        this.activeMushrooms.splice(i, 1);
        continue;
      }

      const tl = evaluateMushroomTimeline(m.age, m.totalDuration, m.fireballRadius, m.tierNum, m.isPrimary);
      m.internalFlash = Math.max(0, m.internalFlash - dt * 3.8);
      m.capYWorld = m.y + tl.capY;
      m.capMajorR = tl.capMajorR;
      m.capMinorR = tl.capMinorR;
      m.capHeat01 = tl.capHeat01;
      m.fireballKelvin = tl.fireballKelvin;
      m.suction01 = tl.suction01;
      m.thermalFlash01 = tl.thermalFlash01;

      // Bounding cylinder tightly wraps the towering fluted stem, ground pedestal & wide anvil cap
      const cylR = Math.max(4.5, (tl.capMajorR + tl.capMinorR * 1.54) * 1.14);
      const cylH = Math.max(8.5, tl.capY + tl.capMinorR * 1.62);
      m.volumeMesh.scale.set(cylR, cylH, cylR);
      const vu = m.volumeMat.uniforms;
      vu.uTime.value = this.time;
      vu.uCapY01.value = Math.min(0.88, tl.capY / cylH);
      vu.uCapMajorR01.value = tl.capMajorR / cylR;
      vu.uCapMinorR01.value = tl.capMinorR / cylR;
      vu.uStemR01.value = tl.stemRadius / cylR;
      vu.uPedestalFlare.value = tl.pedestalFlare;
      vu.uRollPhase.value = tl.capRollPhase;
      vu.uFireball01.value = tl.fireball01;
      vu.uCapHeat01.value = tl.capHeat01;
      vu.uKelvin.value = tl.fireballKelvin;
      vu.uAlpha.value = tl.cloudAlpha;
      vu.uInternalFlash.value = m.internalFlash;

      // Three detached silky Wilson condensation collars + high-altitude pileus crown veil!
      if (tl.wilsonAlpha1 > 0.008) {
        m.collar1.visible = true;
        m.collar1.position.set(0, tl.wilsonY1, 0);
        m.collar1.scale.set(tl.wilsonRadius1, Math.max(2.0, tl.wilsonRadius1 * 0.26), tl.wilsonRadius1);
        m.collarMat1.uniforms.uTime.value = this.time;
        m.collarMat1.uniforms.uAlpha.value = tl.wilsonAlpha1;
        m.collarMat1.uniforms.uHeat01.value = tl.capHeat01;
      } else {
        m.collar1.visible = false;
      }
      if (tl.wilsonAlpha2 > 0.008) {
        m.collar2.visible = true;
        m.collar2.position.set(0, tl.wilsonY2, 0);
        m.collar2.scale.set(tl.wilsonRadius2, Math.max(1.8, tl.wilsonRadius2 * 0.22), tl.wilsonRadius2);
        m.collarMat2.uniforms.uTime.value = this.time + 3.1;
        m.collarMat2.uniforms.uAlpha.value = tl.wilsonAlpha2;
        m.collarMat2.uniforms.uHeat01.value = tl.capHeat01 * 0.72;
      } else {
        m.collar2.visible = false;
      }
      if (tl.wilsonAlpha3 > 0.008) {
        m.collar3.visible = true;
        m.collar3.position.set(0, tl.wilsonY3, 0);
        m.collar3.scale.set(tl.wilsonRadius3, Math.max(2.2, tl.wilsonRadius3 * 0.28), tl.wilsonRadius3);
        m.collarMat3.uniforms.uTime.value = this.time + 6.4;
        m.collarMat3.uniforms.uAlpha.value = tl.wilsonAlpha3;
        m.collarMat3.uniforms.uHeat01.value = tl.capHeat01 * 0.28;
      } else {
        m.collar3.visible = false;
      }

      // Periodic dirty-thunderstorm volcanic lightning crackling inside the cap folds!
      if (m.isPrimary && tl.t < 0.62) {
        m.boltTimer -= dt;
        if (m.boltTimer <= 0) {
          m.boltTimer = 0.68 + Math.random() * 1.15;
          const a = Math.random() * Math.PI * 2;
          const rr = tl.capMajorR * (0.45 + Math.random() * 0.55);
          this.spawnLightningBolt(
            m.x + Math.cos(a) * rr * 0.35,
            m.capYWorld - tl.capMinorR * 0.45,
            m.z + Math.sin(a) * rr * 0.35,
            m.x + Math.cos(a) * rr,
            m.capYWorld + tl.capMinorR * (0.45 + Math.random() * 0.55),
            m.z + Math.sin(a) * rr,
            4.8 + m.tierNum * 1.1,
            0.28 + Math.random() * 0.20,
            2
          );
          m.internalFlash = 1.0;
        }
      }

      // Negative-pressure suction phase pulls dust/ash plumes & sparks inward to feed the stem!
      if (m.isPrimary && tl.suction01 > 0.12) {
        m.suctionTimer -= dt;
        if (m.suctionTimer <= 0) {
          m.suctionTimer = 0.11;
          const a = Math.random() * Math.PI * 2;
          const rr = m.fireballRadius * (0.85 + Math.random() * 0.65);
          this.destruction.emitSpark(
            SparkKind.AshFlake,
            m.x + Math.cos(a) * rr,
            m.y + 0.5 + Math.random() * 2.2,
            m.z + Math.sin(a) * rr,
            -Math.cos(a) * (6 + Math.random() * 5),
            9 + Math.random() * 12,
            -Math.sin(a) * (6 + Math.random() * 5),
            2.4 + Math.random() * 1.8,
            0.14 + Math.random() * 0.08,
            1350
          );
        }
      }

      if (m.isPrimary && (!primaryCoreMush || m.capHeat01 > primaryCoreMush.capHeat01)) {
        primaryCoreMush = m;
      }
    }

    // Feed live 3D fireball core lighting straight into the circling cauliflower rim puffs!
    if (primaryCoreMush && primaryCoreMush.capHeat01 > 0.02) {
      const k = Math.max(0, Math.min(1, (primaryCoreMush.fireballKelvin - 900) / 3600));
      this._coreColorScratch.setRGB(1.0, 0.28 + k * 0.54, 0.06 + k * 0.34);
      this.plumeBundle.uniforms.uFireCorePos.value.set(
        primaryCoreMush.x,
        primaryCoreMush.capYWorld - primaryCoreMush.capMinorR * 0.15,
        primaryCoreMush.z
      );
      this.plumeBundle.uniforms.uFireCoreColor.value.copy(this._coreColorScratch);
      this.plumeBundle.uniforms.uFireCoreIntensity.value = primaryCoreMush.capHeat01 * 1.45;
    } else {
      this.plumeBundle.uniforms.uFireCoreIntensity.value = 0;
    }

    // ------------------------------------------------------------------
    // 4. Step Volumetric Cauliflower Rim Puffs with TRUE Poloidal Vortex Roll!
    // ------------------------------------------------------------------
    const plumeData = this.plumeAttr.array as Float32Array;
    let plumeDirty = false;
    let maxPlumeDirtyIdx = -1;
    let maxPlumeActiveIdx = -1;
    for (let i = 0; i < MAX_PLUME; i++) {
      const p = this.plumes[i];
      if (!p.active) continue;
      plumeDirty = true;
      if (i > maxPlumeDirtyIdx) maxPlumeDirtyIdx = i;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.plumeMesh.setMatrixAt(i, _zeroM4);
        plumeData[i * 4 + 3] = 0;
        continue;
      }
      if (i > maxPlumeActiveIdx) maxPlumeActiveIdx = i;
      const t = p.age / p.maxAge;
      const drag = Math.exp(-dt * (p.kind === 'skirt' ? 1.85 : 0.92));
      p.vx *= drag;
      p.vz *= drag;
      p.vy *= p.kind === 'skirt' ? Math.exp(-dt * 1.4) : Math.exp(-dt * 0.44);

      if (p.kind === 'cap' && primaryCoreMush) {
        const [vxV, vyV, vzV] = sampleMushroomVortexVelocity(
          p.x, p.y, p.z,
          primaryCoreMush.x, primaryCoreMush.capYWorld, primaryCoreMush.z,
          primaryCoreMush.capMajorR, primaryCoreMush.capMinorR,
          8.5
        );
        p.vx += vxV * dt;
        p.vy += (vyV + 1.8) * dt;
        p.vz += vzV * dt;
      } else if (p.kind === 'cap') {
        const curlAngle = t * Math.PI * 1.15;
        const radialPush = Math.sin(curlAngle) * 5.2;
        p.vx += Math.cos(p.angle) * radialPush * dt;
        p.vz += Math.sin(p.angle) * radialPush * dt;
        p.vy += (Math.cos(curlAngle) * 4.5 + 1.2) * dt;
      } else if (p.kind === 'core') {
        p.vy += 2.2 * dt;
      } else if (p.kind === 'stem') {
        p.vy += 2.8 * dt;
        // Negative-pressure suction hugs rising stem puffs cleanly inward toward column axis
        const dxS = p.originX - p.x;
        const dzS = p.originZ - p.z;
        p.vx += dxS * 0.45 * dt;
        p.vz += dzS * 0.45 * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const sz = p.sizeStart + (p.sizeEnd - p.sizeStart) * Math.pow(t, 0.55);
      _pos.set(p.x, p.y, p.z);
      _quat.identity();
      _scl.set(sz, sz, sz);
      _m4.compose(_pos, _quat, _scl);
      this.plumeMesh.setMatrixAt(i, _m4);

      const cool = p.kind === 'core' ? Math.pow(1 - t, 0.9) : p.kind === 'cap' ? Math.pow(1 - t, 1.35) : Math.pow(1 - t, 1.55);
      plumeData[i * 4] = p.seed;
      plumeData[i * 4 + 1] = t;
      plumeData[i * 4 + 2] = p.heatInit * cool;
      plumeData[i * 4 + 3] = p.opacity;
    }
    this.plumeMesh.count = maxPlumeActiveIdx + 1;
    this.plumeMesh.visible = maxPlumeActiveIdx >= 0;
    if (plumeDirty && maxPlumeDirtyIdx >= 0) {
      const cnt = maxPlumeDirtyIdx + 1;
      this.plumeMesh.instanceMatrix.clearUpdateRanges();
      this.plumeMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.plumeMesh.instanceMatrix.needsUpdate = true;
      this.plumeAttr.clearUpdateRanges();
      this.plumeAttr.addUpdateRange(0, cnt * 4);
      this.plumeAttr.needsUpdate = true;
    }

    // ------------------------------------------------------------------
    // 5. Step 4-Phase Stepped-Leader Fractal Lightning + Synced Flash Light
    // ------------------------------------------------------------------
    const arrA = this.boltAttrA.array as Float32Array;
    const arrB = this.boltAttrB.array as Float32Array;
    const arrMeta = this.boltAttrMeta.array as Float32Array;
    const arrExtra = this.boltAttrExtra.array as Float32Array;
    let anyBolt = false;
    let peakBoltFlash = 0;
    let flashX = 0, flashY = 0, flashZ = 0;

    let maxBoltIdx = -1;
    let boltDirty = false;
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      const segStart = i * MAX_SEGS_PER_BOLT;
      if (!b.active) {
        if (this.wasAnyBolt) {
          for (let s = 0; s < MAX_SEGS_PER_BOLT; s++) arrMeta[(segStart + s) * 3] = 0;
        }
        continue;
      }
      boltDirty = true;
      b.age += dt;
      const ph = evaluateLightningPhase(b.age, b.maxAge, b.pulses, b.seed);
      if (ph.phase === 'done') {
        b.active = false;
        for (let s = 0; s < MAX_SEGS_PER_BOLT; s++) arrMeta[(segStart + s) * 3] = 0;
        if (i > maxBoltIdx) maxBoltIdx = i;
        continue;
      }

      // Trigger electric white-blue spark splash exactly once when return stroke touches ground!
      if (!b.struckGround && ph.phase !== 'leader') {
        b.struckGround = true;
        if (b.spawnGroundSparks) {
          for (let k = 0; k < 12; k++) {
            const a = Math.random() * Math.PI * 2;
            const spd = 4.5 + Math.random() * 9.5;
            this.destruction.emitSpark(
              SparkKind.Needle,
              b.strikeX, b.strikeY + 0.18, b.strikeZ,
              Math.cos(a) * spd, 4.0 + Math.random() * 9.5, Math.sin(a) * spd,
              0.24 + Math.random() * 0.28,
              0.045 + Math.random() * 0.03,
              3750
            );
          }
        }
      }

      const boltLightStrength = ph.intensity * (0.65 + 0.85 * ph.returnFlash);
      if (boltLightStrength > peakBoltFlash) {
        peakBoltFlash = boltLightStrength;
        flashX = b.originX;
        flashY = b.originY;
        flashZ = b.originZ;
      }
      anyBolt = true;
      if (i > maxBoltIdx) maxBoltIdx = i;

      for (let s = 0; s < MAX_SEGS_PER_BOLT; s++) {
        const gi = segStart + s;
        if (s >= b.segCount) {
          arrMeta[gi * 3] = 0;
          continue;
        }
        const segProg = b.progress[s];
        // Stepped leader reveals top-to-bottom cleanly before return stroke!
        if (ph.phase === 'leader' && segProg > ph.leaderProgress) {
          arrMeta[gi * 3] = 0;
          continue;
        }
        const si = s * 6;
        arrA[gi * 3] = b.segments[si];
        arrA[gi * 3 + 1] = b.segments[si + 1];
        arrA[gi * 3 + 2] = b.segments[si + 2];
        arrB[gi * 3] = b.segments[si + 3];
        arrB[gi * 3 + 1] = b.segments[si + 4];
        arrB[gi * 3 + 2] = b.segments[si + 5];

        const depth = b.depths[s];
        // Return stroke races bottom-to-top (1 - segProg <= returnFront)
        const segReturn = ph.phase === 'return'
          ? ((1.0 - segProg) <= ph.returnFront ? ph.returnFlash : 0.15)
          : ph.returnFlash;
        const depthDim = depth === 0 ? 1.0 : depth === 1 ? 0.84 : 0.62;
        const segAlpha = ph.phase === 'afterglow'
          ? ph.intensity * (0.35 + 0.85 * b.beads[s])
          : ph.intensity * depthDim;

        arrMeta[gi * 3] = segAlpha;
        arrMeta[gi * 3 + 1] = b.halfWidths[s];
        arrMeta[gi * 3 + 2] = depth;
        arrExtra[gi * 3] = segReturn * (depth === 0 ? 1.0 : 0.55);
        arrExtra[gi * 3 + 1] = ph.beadGlow;
        arrExtra[gi * 3 + 2] = b.beads[s];
      }
    }
    this.boltRibbonMesh.count = anyBolt ? (maxBoltIdx + 1) * MAX_SEGS_PER_BOLT : 0;
    this.boltRibbonMesh.visible = anyBolt;
    // Upload 0 bytes when lightning is idle; upload only active contiguous bolt slots when firing!
    if (boltDirty || this.wasAnyBolt) {
      const floatCount = anyBolt ? (maxBoltIdx + 1) * MAX_SEGS_PER_BOLT * 3 : MAX_BOLT_SEGS * 3;
      this.boltAttrMeta.clearUpdateRanges();
      this.boltAttrMeta.addUpdateRange(0, floatCount);
      this.boltAttrMeta.needsUpdate = true;
      if (anyBolt) {
        this.boltAttrA.clearUpdateRanges();
        this.boltAttrA.addUpdateRange(0, floatCount);
        this.boltAttrA.needsUpdate = true;
        this.boltAttrB.clearUpdateRanges();
        this.boltAttrB.addUpdateRange(0, floatCount);
        this.boltAttrB.needsUpdate = true;
        this.boltAttrExtra.clearUpdateRanges();
        this.boltAttrExtra.addUpdateRange(0, floatCount);
        this.boltAttrExtra.needsUpdate = true;
      }
    }
    this.wasAnyBolt = anyBolt;

    this.boltFlashLight.position.set(flashX, flashY, flashZ);
    this.boltFlashLight.intensity = peakBoltFlash * 32.0;

    // ------------------------------------------------------------------
    // 6. Physical Double-Flash Detonation Light Signature
    // ------------------------------------------------------------------
    if (this.lastImpactAge < 3.2 && this.lastImpactStrength > 0) {
      const df = evaluateDoubleFlashLight(this.lastImpactAge);
      const dfInt = df.intensity * this.lastImpactStrength;
      if (dfInt >= this.lightIntensity) {
        this.meteorLight.position.set(this.lastImpactX, this.lastImpactY, this.lastImpactZ);
        this.meteorLight.color.setRGB(df.r, df.g, df.b);
        this.meteorLight.intensity = dfInt;
      } else {
        this.meteorLight.intensity = this.lightIntensity;
      }
    } else {
      this.meteorLight.intensity = this.lightIntensity;
    }
  }

  public reset(): void {
    this.chargeState.active = false;
    this.chargeState.holding = false;
    this.chargeState.charge = 0;
    this.chargeState.countdown = 0;
    this.chargeState.cooldown = 0;
    this.castReleaseBurst = 0;
    this.skyGlowIntensity = 0;
    this.lightIntensity = 0;
    this.lastImpactAge = 99;
    this.lastSatSeed = -1;
    this.meteorLight.intensity = 0;
    this.boltFlashLight.intensity = 0;
    this.casterAuraLight.intensity = 0;
    this.casterAuraInner.visible = false;
    this.casterAuraOuter.visible = false;
    this.targetMiasmaMesh.visible = false;
    this.downwashMesh.visible = false;
    this.zenithVortexMesh.visible = false;
    this.boltRibbonMesh.visible = false;
    for (let i = 0; i < MAX_SAT_MARKERS; i++) this.satMiasmaMeshes[i].visible = false;

    for (const m of this.activeMeteors) this.group.remove(m.group);
    this.activeMeteors.length = 0;

    for (const sw of this.activeShockwaves) {
      sw.group.visible = false;
      this.group.remove(sw.group);
      if (this.shockwavePool.length < 10) {
        this.shockwavePool.push(sw);
      }
    }
    this.activeShockwaves.length = 0;

    for (const m of this.activeMushrooms) {
      m.group.visible = false;
      this.group.remove(m.group);
      if (this.mushroomPool.length < MAX_MUSHROOMS) {
        this.mushroomPool.push(m);
      }
    }
    this.activeMushrooms.length = 0;
    this.plumeCursor = 0;
    this.satPlumeCursor = PRIMARY_PLUME_CAP;
    this.plumeBundle.uniforms.uFireCoreIntensity.value = 0;

    for (let i = 0; i < MAX_PLUME; i++) {
      this.plumes[i].active = false;
      this.plumeMesh.setMatrixAt(i, _zeroM4);
    }
    this.plumeMesh.count = 0;
    this.plumeMesh.visible = false;
    this.plumeMesh.instanceMatrix.clearUpdateRanges();
    this.plumeMesh.instanceMatrix.needsUpdate = true;
    (this.plumeAttr.array as Float32Array).fill(0);
    this.plumeAttr.clearUpdateRanges();
    this.plumeAttr.needsUpdate = true;

    for (let i = 0; i < MAX_BOLTS; i++) this.bolts[i].active = false;
    this.boltRibbonMesh.count = 0;
    this.boltRibbonMesh.visible = false;
    this.wasAnyBolt = false;
    (this.boltAttrMeta.array as Float32Array).fill(0);
    this.boltAttrMeta.clearUpdateRanges();
    this.boltAttrMeta.needsUpdate = true;
    (this.boltAttrExtra.array as Float32Array).fill(0);
    this.boltAttrExtra.clearUpdateRanges();
    this.boltAttrExtra.needsUpdate = true;
  }

  public dispose(): void {
    this.reset();
    this.casterAuraLight.dispose();
    this.boltFlashLight.dispose();
    this.plumeMesh.dispose();
    this.boltRibbonMesh.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

function smoothstep01(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
