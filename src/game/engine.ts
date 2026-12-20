import * as THREE from 'three';
import {
  CABIN_DIM,
  CABIN_SPECS,
  CROUCH_EYE_HEIGHT,
  LANDMARK_POSITIONS,
  PLAYER_RADIUS,
  SPAWN_POINT,
  STAND_EYE_HEIGHT,
  TOTAL_FUSES,
  WORLD_RADIUS,
  bearingDeg,
  buildCompassTargets,
  buildLandmarkColliders,
  cabinLocalToWorld,
  createInitialInteractables,
  generateWorldProps,
  getZoneName,
  groundHeightAt,
  groundNormalAt,
  normalizeAngleDeg,
  pathMaskAt,
  puddleMaskAt,
  resolveCameraSpringArm,
  resolveCollisions,
  surfaceTypeAt,
  walkHeightAt,
} from './physics';
import { pickNaturalInitialWeather } from './atmosphere/weatherSystem';
import {
  STORY_NOTES,
  STORY_RELICS,
  TRAIL_SIGNPOSTS,
  evaluateStoryProgress,
} from './narrative/valleyStory';
import {
  buildStoryNoteProp,
  buildStoryRelicProp,
  buildStoryVignettes,
  buildTrailSignpost,
  createStoryPropAssets,
  type StoryPropAssets,
} from './props/storyProps';
import { WorldManager } from './world/WorldManager';
import { PLAYABLE_RADIUS, sampleTerrain } from './world/terrainField';
import { SWAMP_CENTER, getWaterSurfaceAt, queryRiver } from './world/splinesAndWater';
import { BIOME_LABELS_ES } from './world/biomes';
import { getWorldSeed } from './world/seed';
import { getNearestTrailDist } from './world/mapProjection';
import {
  createInitialTrapStates,
  disarmTrap,
  evaluateTrapProximity,
  springTrap,
  type TrapDef,
  type TrapRuntimeState,
} from './world/trapLogic';
import { batchStaticMeshes, type StaticBatchResult } from './utils/staticBatch';
import { disposeSharedNoiseTexture } from './utils/noiseTexture';
import { snapToTexelGrid } from './utils/perfHelpers';
import { computeAdaptiveVerticalFov, computeCameraFraming } from './utils/viewportMath';
import { createTextureLibrary, type TextureLibrary } from './textures';
import {
  buildChapelLandmark,
  buildGateLandmark,
  buildInteractableMesh,
  buildOilLantern,
  buildRadioTowerLandmark,
  buildWellLandmark,
  createMaterialBank,
  type MaterialBank,
} from './models';
import { buildHyperDetailedCemetery, type CemeteryBundle } from './cemetery';
import {
  LightningBoltSystem,
  type RealisticFlameHandle,
} from './vfx';
import { buildAllCabins, type CabinsBundle } from './cabins';
import { FootstepFxSystem } from './footsteps';
import {
  advanceBootWetness,
  computeStepEnergy,
  detectHeelStrike,
  detectToeOff,
  type BootWetnessState,
} from './footstepLogic';
import {
  buildProtagonistModel,
  updateProtagonistAnimation,
  type ProtagonistRig,
} from './player';
import { HorrorAudio } from './audio';
import { SkyWeatherSystem } from './atmosphere/SkyWeatherSystem';
import { HyperRainSystem } from './atmosphere/rainSystem';
import { VolumetricAtmosphereSystem } from './atmosphere/volumetricAtmosphere';
import { CharacterFogWakeTracker } from './atmosphere/characterFogWake';
import { selectTopRainLights, type LocalRainLightCandidate } from './atmosphere/rainMath';
import { clampSlopeTilt, resolvePickupPlacement } from './props/propPlacement';
import { buildPickupRestProp } from './props/realisticProps';
import { UmbraPostPipeline, VFX_OVERLAY_LAYER } from './postProcessing';
import {
  CAR_DIMS,
  carForward,
  computeCarExitPosition,
  createCarState,
  stepCarPhysics,
  type CarState,
} from './vehicle/carPhysics';
import { buildHypercarRig, type HypercarRig } from './vehicle/hypercarModel';
import { METEOR_TIERS } from './cataclysm/cataclysmMath';
import { DestructionSystem, type DestructibleBuilding } from './cataclysm/destructionSystem';
import { MeteorSystem } from './cataclysm/meteorSystem';
import { computeBlastCameraImpulse } from './cataclysm/mushroomPhysics';
import { SingularitySystem } from './cataclysm/singularitySystem';
import type {
  CircleCollider,
  GamePhase,
  GameSettings,
  HudSnapshot,
  InteractableDef,
  InteractionPrompt,
  ObbCollider,
  TouchInputState,
} from './types';

interface LanternRef {
  pivot: THREE.Group;
  flameHandle: RealisticFlameHandle;
  light?: THREE.PointLight;
  baseIntensity: number;
  phase: number;
  prevRotZ: number;
  worldX: number;
  worldZ: number;
}

interface InteractableRef {
  def: InteractableDef;
  group: THREE.Group;
  core: THREE.Object3D;
  baseY: number;
  halo?: THREE.PointLight;
}

interface VirtualPointEmitter {
  light: THREE.PointLight;
  anchor: THREE.Object3D | null;
  localOffset: THREE.Vector3;
  worldX: number;
  worldY: number;
  worldZ: number;
  priorityBoost: number;
  score: number;
}

const MAX_ENGINE_DYNAMIC_LIGHTS = 4;

// Reusable scratch math objects (Zero GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _color = new THREE.Color();
const _defaultFogColor = new THREE.Color(0x0a111c);
const _up = new THREE.Vector3(0, 1, 0);

function isSoftwareGlContext(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function isMobileTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches) &&
    Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 900;
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      window.setTimeout(resolve, 0);
    });
  });
}

export class UmbraEngine {
  private container: HTMLElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private onSettingsSync?: (s: GameSettings) => void;
  private readonly isMobileDevice: boolean;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures!: TextureLibrary;
  private materials!: MaterialBank;
  private audio: HorrorAudio;

  // Lights & animated environment refs
  private moonLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private rimFillLight!: THREE.DirectionalLight;
  private flashlight!: THREE.SpotLight;
  private flashlightTarget!: THREE.Object3D;
  private playerRig!: ProtagonistRig;
  private skyWeather!: SkyWeatherSystem;
  private dynamicRain!: HyperRainSystem;
  private volumetricAtmo!: VolumetricAtmosphereSystem;
  private readonly characterFogWake = new CharacterFogWakeTracker();
  private lightningBolts!: LightningBoltSystem;
  private readonly _rainLightCandidates: LocalRainLightCandidate[] = [];
  private readonly _flashDirScratch = new THREE.Vector3();
  private dustMat?: THREE.ShaderMaterial;
  private readonly dynamicLightPool: THREE.PointLight[] = [];
  private readonly virtualEmitters: VirtualPointEmitter[] = [];
  private readonly _emitterOrder: number[] = [];
  private readonly staticBatches: StaticBatchResult[] = [];
  private readonly _playerPosScratch = new THREE.Vector3();
  private _lastMoonShadowX = 1e9;
  private _lastMoonShadowZ = 1e9;
  private _lastMoonShadowTime = -1;
  private _lastFlashX = 1e9;
  private _lastFlashY = 1e9;
  private _lastFlashZ = 1e9;
  private _lastFlashDirX = 1e9;
  private _lastFlashDirY = 1e9;
  private _lastFlashDirZ = 1e9;
  private _lastFlashShadowTime = -1;
  private _bootStarted = false;
  private gateLeft!: THREE.Group;
  private gateRight!: THREE.Group;
  private towerBeacon!: THREE.Mesh;
  private towerLamp!: THREE.Mesh;
  private genFlywheel!: THREE.Mesh;
  private lanterns: LanternRef[] = [];
  private chapelFlames: RealisticFlameHandle[] = [];
  private cemeteryBundle: CemeteryBundle | null = null;
  private cabinsBundle: CabinsBundle | null = null;
  private worldManager: WorldManager | null = null;
  private destructionSystem: DestructionSystem | null = null;
  private meteorSystem: MeteorSystem | null = null;
  private singularitySystem: SingularitySystem | null = null;
  private pendingDestructibles: Array<Omit<DestructibleBuilding, 'damage' | 'destroyed' | 'ruinGroup' | 'ruinDisposables'>> = [];
  private interactableRefs: InteractableRef[] = [];
  private pickupRestProps: THREE.Group[] = [];
  private storyAssets: StoryPropAssets | null = null;
  private storyVignettesGroup: THREE.Group | null = null;
  private storySignpostsGroup: THREE.Group | null = null;
  private collectedRelicIds = new Set<string>();
  private collectedNoteIds = new Set<string>();
  private latestNoteId: string | null = null;
  private trapStates: Record<string, TrapRuntimeState> = createInitialTrapStates();
  private trapSlowTimer = 0;
  private nearestDisarmableTrap: TrapDef | null = null;
  private trailHistory: Array<{ x: number; z: number }> = [];
  private _interactableDefsCache: InteractableRef['def'][] = [];
  private footstepFx!: FootstepFxSystem;
  private prevGaitPhase = 0;
  private bootWetness: BootWetnessState = { water: 0, mud: 0 };
  private terrainFootRipples: THREE.Vector4[] = Array.from(
    { length: 16 },
    () => new THREE.Vector4(0, 0, -99, 0)
  );
  private terrainRippleIdx = 0;
  private terrainFootA: THREE.Vector4[] = Array.from(
    { length: 28 },
    () => new THREE.Vector4(0, 0, 0, -999)
  );
  private terrainFootB: THREE.Vector4[] = Array.from(
    { length: 28 },
    () => new THREE.Vector4(1, 0, 0, 1)
  );
  private terrainFootIdx = 0;
  private terrainFootTime = { value: 0 };
  private terrainFootBounds = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
  private terrainRippleBounds = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
  private _terrainFootDirty = false;
  private _terrainRippleDirty = false;
  private _nextFootExpire = Infinity;
  private _nextRippleExpire = Infinity;
  private postPipeline: UmbraPostPipeline | null = null;
  private dustPoints!: THREE.Points;

  // Collision geometry
  private circles: CircleCollider[] = [];
  private obbs: ObbCollider[] = [];

  // Drivable Rosso Magma hypercar (parked right inside the open iron gate)
  private readonly carSpawn = { x: 3.6, z: 22.5, yaw: -Math.PI * 0.32 };
  private hypercar: HypercarRig | null = null;
  private carState: CarState = createCarState(3.6, 22.5, -Math.PI * 0.32, 0);
  private carTailLight: THREE.PointLight | null = null;
  private carSpeedKmh = 0;
  private carCamYawOffset = 0;
  private carCamDist = 6.6;
  private carPitch = -0.18;

  // Simulation state
  private phase: GamePhase = 'title';
  private settings: GameSettings = { sensitivity: 1.0, muted: false, quality: 'high' };
  private touch: TouchInputState = {
    moveX: 0,
    moveY: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
    sprintHeld: false,
    crouchHeld: false,
    interactHeld: false,
  };
  private keysHeld = new Set<string>();

  // Player physics state
  private px = SPAWN_POINT.x;
  private pz = SPAWN_POINT.z;
  private py = 0;
  private smoothGroundY = 0;
  private yaw = SPAWN_POINT.yaw;
  private pitch = 0;
  private targetYaw = SPAWN_POINT.yaw;
  private targetPitch = 0;
  private vx = 0;
  private vz = 0;
  private eyeHeight = STAND_EYE_HEIGHT;
  private camCurDist = 3.1;
  private bobDist = 0;
  private lastStepDist = 0;

  private health = 100;
  private readonly maxHealth = 100;
  private damageTaken = 0;
  private stamina = 100;
  private battery = 100;
  private flashlightOn = false;
  private crouching = false;
  private sprinting = false;
  private fusesCollected = 0;
  private generatorActive = false;
  private generatorProgress = 0;
  private elapsedSec = 0;
  private invulnTimer = 0;
  private hurtFlash = 0;
  private hitstopTimer = 0;
  private trauma = 0;
  private shockPitch = 0;
  private shockPitchVel = 0;
  private shockRoll = 0;
  private shockRollVel = 0;
  private shockFov = 0;
  private shockFovVel = 0;
  private shockWindTimer = 0;
  private threatLevel = 0;
  private heartbeatTimer = 0.8;
  private hintMessage: string | null = null;
  private hintTimer = 0;

  // Storm & atmosphere timers
  private clockTime = 0;
  private lightningFlash = 0;
  private titleTourTime = 0;
  private hudThrottleTimer = 0;

  // Loop management
  private frameId = 0;
  private lastFrameMs = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  private resizeRafId = 0;
  private orientationTimerId = 0;
  private _lastViewW = 0;
  private _lastViewH = 0;
  private _lastPixelRatio = 0;

  constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    initialSettings: GameSettings,
    onSettingsSync?: (s: GameSettings) => void,
    options?: { deferInit?: boolean }
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.onSettingsSync = onSettingsSync;
    this.settings = { ...initialSettings };

    // Create a single WebGLRenderer and inspect its context directly (avoids throwaway probe context!)
    // antialias: false avoids wasted backbuffer MSAA resolve when EffectComposer + SMAAPass handle AA
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.isSoftwareGl = isSoftwareGlContext(this.renderer.getContext());
    this.isMobileDevice = isMobileTouchDevice();
    // Avoid 60+ synchronous gl.getProgramInfoLog() pipeline stalls on first draw (fixes multi-second startup freeze)
    this.renderer.debug.checkShaderErrors = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    const initPr = this.computeTargetPixelRatio();
    const initW = Math.max(2, Math.floor(container.clientWidth || window.innerWidth));
    const initH = Math.max(2, Math.floor(container.clientHeight || window.innerHeight));
    this.renderer.setPixelRatio(initPr);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    // Hardware-accelerated 4-tap PCF on WebGL2/Adreno 710 instead of heavy 9-tap software PCFSoftShadowMap
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setSize(initW, initH, false);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'game-canvas');
    container.appendChild(this.renderer.domElement);
    this._lastViewW = initW;
    this._lastViewH = initH;
    this._lastPixelRatio = initPr;

    // Handle context loss gracefully
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    this.scene = new THREE.Scene();
    const fogColor = new THREE.Color(0x0a111c);
    this.scene.background = fogColor;
    this.scene.fog = new THREE.FogExp2(0x0a111c, 0.0175);

    const aspect = initW / initH;
    this.camera = new THREE.PerspectiveCamera(computeAdaptiveVerticalFov(64, aspect), aspect, 0.1, 4800);
    this.scene.add(this.camera);

    this.audio = new HorrorAudio();
    this.audio.setMuted(this.settings.muted);

    this.resizeObserver = new ResizeObserver(this.scheduleResize);
    this.resizeObserver.observe(container);
    window.addEventListener('resize', this.scheduleResize, { passive: true });
    window.addEventListener('orientationchange', this.handleOrientationChange, { passive: true });
    window.visualViewport?.addEventListener('resize', this.scheduleResize, { passive: true });

    if (!options?.deferInit) {
      void this.initAsync();
    }
  }

  /**
   * Phased async initialization that yields between heavy subsystems and initial spawn chunks
   * so the browser stays responsive and paints the loading overlay cleanly with zero multi-second freeze.
   */
  public async initAsync(onProgress?: (progress: number, label: string) => void): Promise<void> {
    if (this._bootStarted || this.disposed) return;
    this._bootStarted = true;
    const report = (pct: number, label: string) => onProgress?.(pct, label);

    report(8, 'Preparando atmósfera…');
    await yieldToBrowser();
    if (this.disposed) return;

    // Hyperrealistic 20-minute (1200s) atmospheric cycle, Hillaire LUTs, volumetric clouds & dynamic weather
    this.skyWeather = new SkyWeatherSystem(this.renderer, {
      initialTime: 0.04,
      initialWeather: pickNaturalInitialWeather(),
      timeScale: 1.0,
      skyRadius: 3800,
      onLightningStrike: (ev) => {
        this.lightningBolts?.strike(ev.originX, ev.originY, ev.originZ, ev.intensity);
        this.audio.onLightningStrike(ev.distanceMeters, ev.intensity);
        if (this.phase === 'playing' && ev.distanceMeters < 180) {
          this.trauma = Math.min(1, this.trauma + 0.10 * (1 - ev.distanceMeters / 220));
        }
      },
    });
    this.skyWeather.attachToScene(this.scene);
    this.skyWeather.setLinearOutput(!this.isSoftwareGl);
    window.__UMBRA_SKY__ = this.skyWeather.getApi();

    report(22, 'Sintetizando texturas…');
    await yieldToBrowser();
    if (this.disposed) return;

    this.textures = createTextureLibrary(this.renderer, this.isSoftwareGl);
    this.materials = createMaterialBank(this.textures, this.skyWeather.surfaceUniforms);

    // 3-Point Warm/Cool Cinematic Key Light Rig driven dynamically by sun/moon/lightning
    this.hemiLight = new THREE.HemisphereLight(0x55739d, 0x161410, 0.62);
    this.scene.add(this.hemiLight);

    const useHighShadows = this.settings.quality === 'high' && !this.isMobileDevice;
    const moonShadowSize = useHighShadows ? 2048 : 1024;
    this.moonLight = new THREE.DirectionalLight(0x94b8e6, 1.38);
    this.moonLight.position.set(-28, 44, -36);
    this.moonLight.castShadow = !this.isSoftwareGl;
    this.moonLight.shadow.mapSize.set(moonShadowSize, moonShadowSize);
    const d = useHighShadows ? 38 : 32;
    this.moonLight.shadow.camera.left = -d;
    this.moonLight.shadow.camera.right = d;
    this.moonLight.shadow.camera.top = d;
    this.moonLight.shadow.camera.bottom = -d;
    this.moonLight.shadow.camera.near = 6;
    this.moonLight.shadow.camera.far = 140;
    this.moonLight.shadow.bias = -0.0005;
    this.moonLight.shadow.normalBias = 0.032;
    this.moonLight.shadow.autoUpdate = false;
    this.moonLight.shadow.needsUpdate = true;
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    // Cool sky rim fill sculpting wet tree trunks AND the 3rd-person protagonist's silhouette
    this.rimFillLight = new THREE.DirectionalLight(0x5a7fa8, 0.88);
    this.rimFillLight.position.set(18, 16, 36);
    this.scene.add(this.rimFillLight);

    // Vehicle-only Xenon headlight SpotLight (hidden & zero GPU cost while on foot!)
    this.flashlight = new THREE.SpotLight(0xffe7bf, 0, 72, Math.PI / 3.4, 0.55, 1.25);
    this.flashlight.visible = false;
    this.flashlight.castShadow = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      const flashShadowSize = useHighShadows ? 1024 : 512;
      this.flashlight.shadow.mapSize.set(flashShadowSize, flashShadowSize);
      this.flashlight.shadow.camera.near = 0.45;
      this.flashlight.shadow.camera.far = 42;
      this.flashlight.shadow.bias = -0.0004;
      this.flashlight.shadow.normalBias = 0.035;
      this.flashlight.shadow.focus = 1.0;
      this.flashlight.shadow.autoUpdate = false;
      this.flashlight.shadow.needsUpdate = false;
    }
    this.flashlightTarget = new THREE.Object3D();
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    // Hyperrealistic articulated 3rd-person protagonist ("El Guardabosques")
    this.playerRig = buildProtagonistModel(this.textures, this.materials);
    this.scene.add(this.playerRig.root);

    report(42, 'Construyendo cabañas y cementerio…');
    await yieldToBrowser();
    if (this.disposed) return;

    // Build terrain, landmarks, forest, interactables, enemies, atmospheric pools
    this.footstepFx = new FootstepFxSystem(this.textures.fogCloud, this.isSoftwareGl);
    this.scene.add(this.footstepFx.group);
    // Build anchor structures in yielded phases so main thread stays responsive during load
    await this.buildWorldAsync(report);
    if (this.disposed) return;

    report(58, 'Generando el bosque…');
    await yieldToBrowser();
    if (this.disposed) return;

    this.worldManager = new WorldManager(
      this.textures,
      this.skyWeather.surfaceUniforms,
      {
        uBootTex: { value: this.footstepFx.bootHeightTex },
        uFootRipples: { value: this.terrainFootRipples },
        uFootA: { value: this.terrainFootA },
        uFootB: { value: this.terrainFootB },
        uFootTime: this.terrainFootTime,
        uFootBounds: this.terrainFootBounds,
        uRippleBounds: this.terrainRippleBounds,
      },
      {
        getPlayerPos: () => this._playerPosScratch.set(this.px, this.py, this.pz),
        teleportPlayer: (x: number, y: number, z: number, yaw?: number) => {
          this.px = x;
          this.py = y;
          this.pz = z;
          this.smoothGroundY = y;
          this.vx = 0;
          this.vz = 0;
          if (typeof yaw === 'number') {
            this.yaw = yaw;
            this.targetYaw = yaw;
            this.pitch = -0.02;
            this.targetPitch = -0.02;
          }
          this.hintMessage = null;
          this.hintTimer = 0;
          // Record teleport cleanly without drawing a straight line across the valley
          this.trailHistory = [{ x, z }];
        },
      },
      this.isSoftwareGl,
      true
    );
    for (const c of this.circles) this.worldManager.collision.addStaticCircle(c);
    for (const o of this.obbs) this.worldManager.collision.addStaticObb(o);
    this.scene.add(this.worldManager.root);

    // Yield between each of the 9 immediate spawn chunks so the browser stays responsive during load
    for (let i = 0; i < 9; i++) {
      if (!this.worldManager.streamer.buildNextPendingChunk()) break;
      report(60 + Math.round(((i + 1) / 9) * 22), 'Cargando terreno…');
      await yieldToBrowser();
      if (this.disposed) return;
    }

    report(82, 'Preparando efectos de tormenta…');
    await yieldToBrowser();
    if (this.disposed) return;

    this.dynamicRain = new HyperRainSystem(this.isSoftwareGl, this.isMobileDevice, {
      groundHeightAt,
      puddleMaskAt,
      surfaceTypeAt,
      cabins: CABIN_SPECS,
      cabinDim: CABIN_DIM,
    });
    this.scene.add(this.dynamicRain.group);
    this.volumetricAtmo = new VolumetricAtmosphereSystem(this.isSoftwareGl, this.isMobileDevice, {
      groundHeightAt,
      riverDistAt: (x, z) => queryRiver(x, z).dist,
      swampDistAt: (x, z) => Math.hypot(x - SWAMP_CENTER.x, z - SWAMP_CENTER.z),
    });
    this.scene.add(this.volumetricAtmo.group);
    this.lightningBolts = new LightningBoltSystem();
    this.scene.add(this.lightningBolts.group);
    this.dustPoints = this.buildDustMotes();

    // Real-time hyperrealistic destruction simulator & escalating cinematic meteor power
    const worldMgr = this.worldManager;
    this.destructionSystem = new DestructionSystem({
      getGroundHeight: (x, z) => groundHeightAt(x, z),
      collision: worldMgr.collision,
      getActiveChunks: () => worldMgr.streamer.getActiveChunks(),
      syncCraters: (craters, nowSec) => worldMgr.streamer.syncCraters(craters, nowSec),
      onBlastCarImpulse: (bx, _by, bz, radius, power) => {
        if (!this.hypercar) return;
        const dx = this.carState.x - bx;
        const dz = this.carState.z - bz;
        const dist = Math.hypot(dx, dz);
        if (dist >= radius) return;
        const falloff = Math.pow(1 - dist / radius, 1.3);
        const nx = dist > 0.05 ? dx / dist : Math.sin(this.carState.yaw);
        const nz = dist > 0.05 ? dz / dist : Math.cos(this.carState.yaw);
        const push = Math.min(8.5, falloff * power * 0.42);
        const moved = this.resolveWorldCircle(
          this.carState.x + nx * push,
          this.carState.z + nz * push,
          CAR_DIMS.collisionRadius,
          false
        );
        this.carState.x = moved.x;
        this.carState.z = moved.z;
        this.carState.y = groundHeightAt(this.carState.x, this.carState.z);
        this.carState.yaw += (Math.random() - 0.5) * falloff * 1.6;
        this.carState.pitch = Math.max(-0.22, Math.min(0.22, falloff * 0.18));
        this.carState.roll = (Math.random() - 0.5) * falloff * 0.32;
        if (this.carState.occupied) {
          this.carState.speed = Math.max(-CAR_DIMS.maxReverseSpeed, Math.min(CAR_DIMS.maxSpeed, this.carState.speed + falloff * 10));
        }
        this.syncHypercarVisuals();
      },
      onBuildingDestroyed: (id) => {
        if (id === 'gate') {
          for (const l of this.lanterns) {
            if (Math.hypot(l.worldX - LANDMARK_POSITIONS.gate.x, l.worldZ - LANDMARK_POSITIONS.gate.z) < 7.0) {
              if (l.pivot.parent) l.pivot.parent.visible = false;
              else l.pivot.visible = false;
            }
          }
        }
      },
    });
    for (const b of this.pendingDestructibles) {
      this.destructionSystem.registerBuilding(b);
    }
    this.pendingDestructibles.length = 0;
    this.scene.add(this.destructionSystem.group);

    this.meteorSystem = new MeteorSystem(this.destructionSystem, {
      getGroundHeight: (x, z) => groundHeightAt(x, z),
      getPlayerAim: () => ({ px: this.px, pz: this.pz, yaw: this.yaw, pitch: this.pitch }),
      onLaunchAudio: (tier, descentSec) => this.audio.playMeteorWhoosh(tier, descentSec),
      onChargeAudio: (charge01, tier, active) => this.audio.updateCataclysmCharge(charge01, tier, active),
      onImpactEffects: (tier, distance) => {
        const distFalloff = Math.max(0.2, 1 - distance / 140);
        // Stage 1 (t=0, speed of light): muffled seismic thump + flash hush (full boom arrives WITH shockwave!)
        this.audio.playCataclysmFlashImpact(tier.tier, distance);
        this.trauma = Math.min(1, this.trauma + tier.shakeTrauma * 0.42 * distFalloff);
        this.hitstopTimer = Math.max(this.hitstopTimer, tier.hitstopSec * 0.85 * distFalloff);
      },
      onShockwaveHit: (strength, dirX, dirZ, tier) => {
        // Stage 2 (exact millisecond Mach wall hits player!): supersonic boom + directional blast recoil!
        this.audio.playShockwaveArrival(tier, strength);
        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        const imp = computeBlastCameraImpulse(dirX, dirZ, fwdX, fwdZ, rightX, rightZ, strength);
        this.shockPitchVel += imp.pitchKick * 16.5;
        this.shockRollVel += imp.rollKick * 18.0;
        this.shockFovVel += imp.fovKick * 19.5;
        this.shockWindTimer = Math.max(this.shockWindTimer, 1.35 + strength * 0.65);
        this.trauma = Math.min(1, this.trauma + strength * 0.92);
      },
    });
    this.scene.add(this.meteorSystem.group);

    this.singularitySystem = new SingularitySystem(this.destructionSystem, {
      getGroundHeight: (x, z) => groundHeightAt(x, z),
      getPlayerAim: () => ({ px: this.px, py: this.smoothGroundY, pz: this.pz, yaw: this.yaw, pitch: this.pitch }),
      onStartAudio: () => {
        this.audio.unlock();
        this.audio.startSingularityDrone();
      },
      onUpdateAudio: (c, p, m) => this.audio.updateSingularityDrone(c, p, m),
      onCollapseAudio: (power, phase, silenceSec) => this.audio.stopSingularityAndCollapse(power, phase, silenceSec),
      onHawkingBurst: (recoilStrength, dirX, dirZ) => {
        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        const imp = computeBlastCameraImpulse(dirX, dirZ, fwdX, fwdZ, rightX, rightZ, recoilStrength);
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.045);
        this.shockPitchVel += imp.pitchKick * 14.5;
        this.shockRollVel += imp.rollKick * 15.0;
        this.shockFovVel += imp.fovKick * 17.5;
        this.shockWindTimer = Math.max(this.shockWindTimer, 0.95);
        this.trauma = Math.min(1, this.trauma + recoilStrength * 0.72);
      },
    });
    this.scene.add(this.singularitySystem.group);

    window.__UMBRA_SINGULARITY__ = {
      hold: () => this.pressSingularityPower(),
      release: () => this.releaseSingularityPower(),
      tap: () => {
        this.pressSingularityPower();
        window.setTimeout(() => this.releaseSingularityPower(), 180);
      },
      getStats: () => {
        const s = this.singularitySystem?.getHudState();
        return {
          active: s?.active ?? false,
          phase: s?.phase ?? 0,
          charge: s?.charge ?? 0,
          capturedMass: s?.capturedMass ?? 0,
          cooldownRatio: s?.cooldownRatio ?? 0,
        };
      },
    };

    window.__UMBRA_CATACLYSM__ = {
      trigger: (tier?: 1 | 2 | 3 | 4 | 5) => {
        this.audio.unlock();
        const spec = tier ? METEOR_TIERS[Math.max(0, Math.min(METEOR_TIERS.length - 1, tier - 1))] : undefined;
        this.meteorSystem?.launchStrike(spec);
      },
      tap: () => {
        this.pressMeteorPower();
        this.releaseMeteorPower();
      },
      getStats: () => {
        const ds = this.destructionSystem?.getStats() ?? {
          craters: 0,
          treesDestroyed: 0,
          buildingsDestroyed: 0,
          activeFires: 0,
        };
        const ms = this.meteorSystem?.getActiveCount() ?? { meteors: 0, explosions: 0 };
        const cs = this.meteorSystem?.getChargeHudState() ?? { charge: 0, tier: 0 };
        return {
          craters: ds.craters,
          treesDestroyed: ds.treesDestroyed,
          buildingsDestroyed: ds.buildingsDestroyed,
          activeFires: ds.activeFires,
          activeMeteors: ms.meteors,
          activeExplosions: ms.explosions,
          charge: cs.charge,
          tier: cs.tier,
        };
      },
      step: (dtSec: number) => {
        const w = this.skyWeather.weather.vector;
        let rem = Math.max(0, Math.min(10, dtSec));
        while (rem > 0.0001) {
          const stepDt = Math.min(0.05, rem);
          this.meteorSystem?.update(stepDt);
          this.destructionSystem?.update(stepDt, w.windX, w.windZ);
          rem -= stepDt;
        }
      },
      reset: () => {
        this.meteorSystem?.reset();
        this.destructionSystem?.reset();
      },
    };

    // Build GPU-batched Rosso Magma hypercar reusing live scene.environment (no duplicate PMREM)
    this.hypercar = buildHypercarRig(this.isSoftwareGl);
    const carY = groundHeightAt(this.carSpawn.x, this.carSpawn.z);
    this.carState = createCarState(this.carSpawn.x, this.carSpawn.z, this.carSpawn.yaw, carY);
    this.carTailLight = new THREE.PointLight(0xff1e24, 2.0, 10, 1.8);
    this.carTailLight.position.set(0, 0.72, -2.28);
    this.registerVirtualEmitter(this.carTailLight, this.hypercar.bodyTilt, 1.2);
    this.syncHypercarVisuals();
    this.scene.add(this.hypercar.root);
    window.__UMBRA_CAR__ = {
      toggle: () => this.toggleVehicle(true),
      getState: () => ({
        occupied: this.carState.occupied,
        x: this.carState.x,
        y: this.carState.y,
        z: this.carState.z,
        yaw: this.carState.yaw,
        speedKmh: this.carSpeedKmh,
        headlightsOn: this.carState.headlightsOn,
      }),
    };

    report(87, 'Renderizando cielo e iluminación…');
    await yieldToBrowser();
    if (this.disposed) return;

    // Prime initial atmosphere + live PMREM IBL immediately so frame 0 reflects real sky
    this.skyWeather.update(
      0.016,
      this.renderer,
      this.scene,
      this.camera,
      this.moonLight,
      this.hemiLight,
      this.rimFillLight
    );

    // Set initial player ground/porch/cabin floor height
    this.py = walkHeightAt(this.px, this.pz);
    this.smoothGroundY = this.py;

    // Pre-compile ALL shaders via parallel shader compile (KHR_parallel_shader_compile)
    // across separate painted frames so Android, desktop & software GL never freeze the loading bar!
    if (!this.isSoftwareGl) {
      report(92, 'Preparando posprocesado…');
      await yieldToBrowser();
      if (this.disposed) return;

      const initW = this.container.clientWidth || window.innerWidth;
      const initH = Math.max(1, this.container.clientHeight || window.innerHeight);
      this.postPipeline = new UmbraPostPipeline(
        this.renderer,
        this.scene,
        this.camera,
        initW,
        initH,
        this.settings.quality === 'high' && !this.isMobileDevice,
        groundHeightAt
      );
      // True 1:1 depth-aware screen-space volumetric fog replaces all flat intersecting billboards!
      this.volumetricAtmo.setBillboardsEnabled(false);
    } else {
      // Software GL fallback renders directly without postPipeline -> keep overlay VFX visible on main camera
      this.camera.layers.enable(VFX_OVERLAY_LAYER);
    }

    const hasParallelCompile = Boolean(
      this.renderer.getContext().getExtension('KHR_parallel_shader_compile')
    );
    if (hasParallelCompile) {
      report(95, 'Compilando shaders…');
      await yieldToBrowser();
      if (this.disposed) return;

      const prevBoltVis = this.lightningBolts.group.visible;
      const prevRainVis = this.dynamicRain.group.visible;
      const prevLayerMask = this.camera.layers.mask;
      this.lightningBolts.group.visible = true;
      this.dynamicRain.group.visible = true;
      this.camera.layers.enable(VFX_OVERLAY_LAYER);
      try {
        await this.renderer.compileAsync(this.scene, this.camera);
      } catch {
        this.renderer.compile(this.scene, this.camera);
      } finally {
        this.camera.layers.mask = prevLayerMask;
        this.lightningBolts.group.visible = prevBoltVis;
        this.dynamicRain.group.visible = prevRainVis;
      }
      if (this.disposed) return;
    }

    // Bind window keyboard fallback & blur hygiene
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleBlur);

    // Check URL autostart parameter (optional ?cabin=0..3 spawns inside that cabin doorway for quick inspection)
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      this.startGame();
      const cabinParam = params.get('cabin');
      if (cabinParam !== null) {
        const idx = Number.parseInt(cabinParam, 10);
        if (Number.isInteger(idx) && idx >= 0 && idx < CABIN_SPECS.length) {
          const spec = CABIN_SPECS[idx];
          const wp = cabinLocalToWorld(spec, CABIN_DIM.centerX - CABIN_DIM.halfW + 1.05, 0.0);
          this.px = wp.x;
          this.pz = wp.z;
          this.py = walkHeightAt(this.px, this.pz);
          this.smoothGroundY = this.py;
          // Look straight inward toward +localX (hearth, rug, workbench & back shelves)
          this.yaw = spec.rotY - Math.PI * 0.5;
          this.targetYaw = this.yaw;
          this.pitch = -0.1;
          this.targetPitch = -0.1;
          this.camCurDist = 2.1;
          this.emitHud();
        }
      }
    } else {
      document.body.dataset.state = 'title';
      this.emitHud();
    }

    // Warm up frame 0 (including postPipeline passes & shadow maps on GPU) behind the loading bar
    report(98, 'Preparando escena…');
    await yieldToBrowser();
    if (this.disposed) return;

    this.lastFrameMs = performance.now();
    this.updateAtmosphere(0.016);
    if (this.phase === 'title') {
      this.updateTitleTour(0.016);
    } else if (this.phase === 'playing') {
      this.updateGameplay(0.016);
    }
    this.updateDynamicLightPool();
    if (this.postPipeline) {
      this.postPipeline.update(this.clockTime, this.lightningFlash);
      this.postPipeline.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    report(100, 'Listo');
    await yieldToBrowser();
    if (this.disposed) return;

    this.lastFrameMs = performance.now();
    if (this.isSoftwareGl) {
      this.scheduleAfterDraw();
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private buildTerrain(): void {
    const segs = this.isSoftwareGl ? 96 : 156;
    const size = 268;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const masks = new Float32Array(pos.count * 3); // x: path, y: puddle, z: cliff
    const uv = geo.attributes.uv as THREE.BufferAttribute;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = groundHeightAt(x, z);
      pos.setY(i, h);
      // High-density UV tiling so ground right beneath feet stays razor sharp on phones
      uv.setXY(i, x * 0.62, z * 0.62);

      const path = pathMaskAt(x, z);
      const puddle = puddleMaskAt(x, z);
      const dist = Math.hypot(x, z);
      const cliff = Math.max(0, Math.min(1, (dist - (WORLD_RADIUS - 12)) / 20));

      masks[i * 3] = path;
      masks[i * 3 + 1] = puddle;
      masks[i * 3 + 2] = cliff;

      // Subtle broad biome AO tinting (actual high-res multi-scale blending runs in GLSL)
      let r = 0.88 * (1 - path) + 1.05 * path;
      let g = 0.92 * (1 - path) + 1.02 * path;
      let b = 0.82 * (1 - path) + 0.96 * path;

      // Rocky cliff rim tint
      r = r * (1 - cliff) + 0.54 * cliff;
      g = g * (1 - cliff) + 0.58 * cliff;
      b = b * (1 - cliff) + 0.64 * cliff;

      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aTerrainMask', new THREE.BufferAttribute(masks, 3));
    geo.computeVertexNormals();

    // Physically based forest floor with height-blended biomes, porosity darkening & analytic capillary wave puddles
    const terrainMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: this.textures.soil.map,
      normalMap: this.textures.soil.normalMap,
      normalScale: new THREE.Vector2(0.76, 0.76),
      roughnessMap: this.textures.soil.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      clearcoat: 0.0,
    });

    terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = { value: 0 };
      shader.uniforms.uGravelMap = { value: this.textures.gravel.map };
      shader.uniforms.uGravelRough = { value: this.textures.gravel.roughnessMap };
      shader.uniforms.uSoilMap = { value: this.textures.soil.map };
      shader.uniforms.uBootTex = { value: this.footstepFx.bootHeightTex };
      shader.uniforms.uFootRipples = { value: this.terrainFootRipples };
      shader.uniforms.uFootA = { value: this.terrainFootA };
      shader.uniforms.uFootB = { value: this.terrainFootB };
      const su = this.skyWeather.surfaceUniforms;
      shader.uniforms.uWetness = su.uWetness;
      shader.uniforms.uRainIntensity = su.uRainIntensity;
      shader.uniforms.uWindVec = su.uWindVec;
      shader.uniforms.uGustTurb = su.uGustTurb;
      shader.uniforms.uSunDir = su.uSunDir;
      shader.uniforms.uMoonDir = su.uMoonDir;
      shader.uniforms.uMoonColor = su.uMoonColor;
      shader.uniforms.uFlashPos = su.uFlashPos;
      shader.uniforms.uFlashDir = su.uFlashDir;
      shader.uniforms.uFlashOn = su.uFlashOn;
      shader.uniforms.uLightningFlash = su.uLightningFlash;
      shader.uniforms.uFogTint = su.uFogTint;
      shader.uniforms.uHeightFogDensity = su.uHeightFogDensity;
      shader.uniforms.uWeatherMapTex = su.uWeatherMapTex;
      shader.uniforms.uCloudCoverage = su.uCloudCoverage;
      shader.uniforms.uCloudOffset = su.uCloudOffset;
      shader.uniforms.uCloudShadowStrength = su.uCloudShadowStrength;
      shader.uniforms.uCemeteryCenter = su.uCemeteryCenter;
      terrainMat.userData.uTime = shader.uniforms.uTime;
      terrainMat.userData.uFootRipples = shader.uniforms.uFootRipples;
      terrainMat.userData.uFootA = shader.uniforms.uFootA;
      terrainMat.userData.uFootB = shader.uniforms.uFootB;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute vec3 aTerrainMask;
           varying vec3 vTerrainWorldPos;
           varying vec3 vTerrainMask;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vTerrainMask = aTerrainMask;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform sampler2D uGravelMap;
           uniform sampler2D uGravelRough;
           uniform sampler2D uSoilMap;
           uniform sampler2D uBootTex;
           uniform vec4 uFootRipples[16];
           uniform vec4 uFootA[28];
           uniform vec4 uFootB[28];
           uniform float uWetness;
           uniform float uRainIntensity;
           uniform vec2 uWindVec;
           uniform float uGustTurb;
           uniform vec3 uSunDir;
           uniform vec3 uMoonDir;
           uniform vec3 uMoonColor;
           uniform vec3 uFlashPos;
           uniform vec3 uFlashDir;
           uniform float uFlashOn;
           uniform float uLightningFlash;
           uniform vec3 uFogTint;
           uniform float uHeightFogDensity;
           uniform sampler2D uWeatherMapTex;
           uniform float uCloudCoverage;
           uniform vec2 uCloudOffset;
           uniform float uCloudShadowStrength;
           uniform vec2 uCemeteryCenter;
           varying vec3 vTerrainWorldPos;
           varying vec3 vTerrainMask;

           // High-precision hash & value noise helpers
           float tHash12(vec2 p) {
             vec3 p3 = fract(vec3(p.xyx) * 0.1031);
             p3 += dot(p3, p3.yzx + 33.33);
             return fract((p3.x + p3.y) * p3.z);
           }
           vec2 tHash22(vec2 p) {
             vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
             p3 += dot(p3, p3.yzx + 33.33);
             return fract((p3.xx + p3.yz) * p3.zy);
           }
           float tNoise(vec2 p) {
             vec2 i = floor(p), f = fract(p);
             vec2 u = f * f * (3.0 - 2.0 * f);
             return mix(
               mix(tHash12(i), tHash12(i + vec2(1.0, 0.0)), u.x),
               mix(tHash12(i + vec2(0.0, 1.0)), tHash12(i + vec2(1.0, 1.0)), u.x),
               u.y
             );
           }
           float tFbm(vec2 p) {
             float s = 0.0;
             float a = 0.52;
             mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
             for (int i = 0; i < 3; i++) {
               s += a * tNoise(p);
               p = rot * p * 2.09 + vec2(3.1, -1.7);
               a *= 0.48;
             }
             return s;
           }

           // Analytic Lagarde/Frostbite damped capillary wave packet returning exact spatial height gradient (dH/dx, dH/dz)
           // Zero painted white chalk rings — ripples bend REAL moonlight, lantern glow & flashlight reflections!
           vec2 tComputeRipple(vec2 uv, float tVal, float freq, float decay) {
             vec2 cell = floor(uv);
             vec2 fuv = fract(uv);
             vec2 qBase = step(vec2(0.5), fuv) - 1.0;
             vec2 grad = vec2(0.0);
             // Exact seamless 2x2 closest-quadrant neighborhood (4 cells instead of 9 -> 2.25x faster!)
             for (int j = 0; j <= 1; j++) {
               for (int i = 0; i <= 1; i++) {
                 vec2 off = qBase + vec2(float(i), float(j));
                 vec2 cid = cell + off;
                 vec2 rnd = tHash22(cid);
                 float life = fract(tVal + rnd.x);
                 vec2 center = off + 0.18 + rnd * 0.64;
                 vec2 delta = fuv - center;
                 float dist = length(delta);
                 float waveFront = life * 0.58;
                 float diff = dist - waveFront;
                 float env = exp(-diff * diff * decay)
                           * smoothstep(0.0, 0.04, dist)
                           * (1.0 - life) * (1.0 - life);
                 float phase = diff * freq;
                 vec2 dir = delta / max(dist, 0.002);
                 grad += dir * (cos(phase) * env);
               }
             }
             return grad;
           }

           // Shared terrain basin height/water calculation
           float tWaterLevel(vec2 xz, vec3 mask) {
             vec2 warp = vec2(tNoise(xz * 0.14 + vec2(2.1, -4.3)), tNoise(xz * 0.14 + vec2(-5.7, 1.9))) * 0.6;
             float basin = tFbm(xz * 0.17 + warp + vec2(3.1, -7.4));
             return basin + mask.x * 0.10 + mask.y * 0.24;
           }`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           vec2 wpXZ = vTerrainWorldPos.xz;
           mat2 antiRot = mat2(0.80, -0.60, 0.60, 0.80);

           // Dual-scale rotated anti-tiling samples (crisp close grit + varied macro patches)
           vec3 soilClose = texture2D(uSoilMap, wpXZ * 0.66).rgb;
           vec3 soilMacro = texture2D(uSoilMap, antiRot * wpXZ * 0.19 + vec2(0.37, -0.61)).rgb;
           vec3 soilMix = mix(soilClose, soilClose * soilMacro * 2.15, 0.45);

           vec3 gravClose = texture2D(uGravelMap, wpXZ * 0.72).rgb;
           vec3 gravMacro = texture2D(uGravelMap, antiRot * wpXZ * 0.21 + vec2(-0.41, 0.29)).rgb;
           vec3 gravMix = mix(gravClose, gravClose * gravMacro * 2.2, 0.42);

           // Scalar surface heights from luminance for crisp height-based pebble splatting
           float hSoil = dot(soilClose, vec3(0.32, 0.50, 0.18)) * 1.45;
           float hGrav = dot(gravClose, vec3(0.35, 0.48, 0.17)) * 1.65;
           float hDetail = tNoise(wpXZ * 8.5) * 0.18 + tNoise(wpXZ * 19.0) * 0.10;

           float macroEdge = tFbm(wpXZ * 0.21 + vec2(1.4, -2.3));
           float pathBias = clamp(vTerrainMask.x + (macroEdge - 0.5) * 0.38, 0.0, 1.0);
           // Physically sharp height blend: wet gravel pebbles poke crisply through dark mud!
           float gravWeight = smoothstep(-0.14, 0.16, (hGrav + pathBias * 0.88) - (hSoil + (1.0 - pathBias) * 0.58));
           vec3 baseAlbedo = mix(soilMix, gravMix, gravWeight);
           float surfHeight = mix(hSoil, hGrav, gravWeight) + hDetail;

           // Subtle macro organic color shift across forest clearings
           baseAlbedo *= mix(0.76, 1.18, tFbm(wpXZ * 0.095 + vec2(-3.2, 5.1)));

           // Height-driven puddle flooding localized in real ground depressions (never floods whole forest floor flat!)
           float tCamDist = length(cameraPosition - vTerrainWorldPos);
           float wLevel = tWaterLevel(wpXZ, vTerrainMask);
           float wDiff = (wLevel - mix(0.80, 0.675, uWetness)) - (surfHeight * 0.30);
           float wetZone = smoothstep(-0.14, 0.02, wDiff) * uWetness;
           float waterDepth = smoothstep(0.0, 0.075, wDiff) * smoothstep(0.22, 0.90, uWetness);

           // Physical porous-surface darkening (wet soil/stone loses internal scatter -> richer saturated darks!)
           vec3 darkPorous = pow(max(baseAlbedo, vec3(0.001)), vec3(1.22)) * 0.62;
           baseAlbedo = mix(baseAlbedo, darkPorous, wetZone * 0.78);
           // Standing water darkens substrate slightly so real Fresnel sky/lantern mirror pops cleanly!
           baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.54, 0.62, 0.72), waterDepth * 0.70);

           // Swirling mud/silt cloud + churning aerated white-slate foam wake right on real puddle surface! (culled past 20m)
           float footStir = 0.0;
           float footFoam = 0.0;
           if (tCamDist < 20.0 && (waterDepth > 0.02 || wetZone > 0.35)) {
             for (int k = 0; k < 16; k++) {
               vec4 rp = uFootRipples[k];
               float rAge = uTime - rp.z;
               if (rp.w > 0.02 && rAge >= 0.0 && rAge < 2.2) {
                 float rd = length(wpXZ - rp.xy);
                 float plumeRad = 0.14 + rAge * 0.18;
                 if (rd < plumeRad + 0.52) {
                   float sw = tFbm(wpXZ * 7.8 + vec2(rAge * 0.65, -rAge * 0.45));
                   float pMask = (1.0 - smoothstep(plumeRad * 0.25, plumeRad + 0.14, rd))
                               * (1.0 - smoothstep(0.25, 2.2, rAge))
                               * rp.w;
                   footStir = max(footStir, pMask * smoothstep(0.22, 0.8, sw));

                   // Lacy turbulent foam collar expanding with impact bow wave (0..1.15s)
                   if (rAge < 1.15 && waterDepth > 0.06) {
                     float fRad = 0.08 + rAge * 0.58;
                     float fBand = exp(-pow((rd - fRad) / (0.09 + rAge * 0.11), 2.0));
                     float fCenter = (1.0 - smoothstep(0.0, 0.26, rd)) * (1.0 - smoothstep(0.0, 0.55, rAge));
                     float lacy = tFbm(wpXZ * 13.5 + vec2(-rAge * 0.9, rAge * 0.7));
                     float fDecay = (1.0 - smoothstep(0.18, 1.15, rAge)) * smoothstep(0.0, 0.04, rAge) * rp.w;
                     footFoam = max(footFoam, (fBand * 0.95 + fCenter * 0.85) * smoothstep(0.32, 0.78, lacy) * fDecay);
                   }
                 }
               }
             }
             baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.72, 0.66, 0.58), footStir * waterDepth * 0.44);
             baseAlbedo = mix(baseAlbedo, vec3(0.24, 0.29, 0.36), clamp(footFoam * waterDepth * 0.68, 0.0, 0.55));
           }

           // Real-time bootprints carved DIRECTLY into the actual terrain soil/mud/gravel (culled past 22m!)
           float footCavity = 0.0;
           float footLip = 0.0;
           float footWaterPool = 0.0;
           float footAO = 1.0;
           vec2 footNormGrad = vec2(0.0);
           vec3 camToP = normalize(cameraPosition - vTerrainWorldPos);
           if (tCamDist < 22.0) for (int i = 0; i < 28; i++) {
             vec4 fa = uFootA[i];
             vec4 fb = uFootB[i];
             if (fb.y < 0.02) continue;
             vec2 dF = wpXZ - fa.xy;
             if (abs(dF.x) > 0.36 || abs(dF.y) > 0.36) continue;
             float fAge = uTime - fa.w;
             if (fAge < 0.0 || fAge >= fb.w) continue;

             float cs = cos(fa.z);
             float sn = sin(fa.z);
             vec2 fwdB = vec2(-sn, -cs);
             vec2 rightB = vec2(cs, -sn);
             float lR = dot(dF, rightB);
             float lF = dot(dF, fwdB) * (1.0 - fb.z * 0.14);
             vec2 buv = vec2(lR / 0.28 + 0.5, lF / 0.46 + 0.5);
             if (buv.x <= 0.002 || buv.x >= 0.998 || buv.y <= 0.002 || buv.y >= 0.998) continue;

             float isLeft = fb.x < 0.0 ? 1.0 : 0.0;
             if (isLeft > 0.5) buv.x = 1.0 - buv.x;

             // Progressive heel-to-toe stamp wave (heel v=0 presses first -> toe v=1 rolls in!)
             float stamp = clamp(fAge / 0.16, 0.0, 1.0);
             float rollM = smoothstep(buv.y - 0.18, buv.y + 0.09, stamp * 1.24);
             float erode = 1.0 - smoothstep(fb.w * 0.52, fb.w, fAge);
             float wMask = rollM * erode * fb.y;
             if (wMask < 0.01) continue;

             // Subtle 2-step perspective parallax shift so deep mud cavities feel genuinely recessed!
             vec2 viewLocal = vec2(dot(camToP.xz, rightB) * (isLeft > 0.5 ? -1.0 : 1.0), dot(camToP.xz, fwdB));
             float hPre = texture2D(uBootTex, buv).r;
             vec2 pOff = -viewLocal * ((0.5 - hPre) * 0.032 * wMask / max(0.35, camToP.y));
             vec2 uvP = clamp(buv + pOff, 0.002, 0.998);

             vec4 bd = texture2D(uBootTex, uvP);
             float cav = bd.g * wMask;
             float lip = bd.b * wMask;
             float surfCode = floor(abs(fb.x) - 0.5); // 0=gravel, 1=mud, 2=puddle
             float poolFill = surfCode > 1.5
               ? smoothstep(0.15, 2.2, fAge) * 0.95 + 0.15
               : surfCode > 0.5
                 ? smoothstep(1.2, 10.5, fAge) * 0.72 + wetZone * 0.25
                 : wetZone * 0.35 + smoothstep(4.0, 16.0, fAge) * 0.28;

             footCavity = max(footCavity, cav);
             footLip = max(footLip, lip);
             footWaterPool = max(footWaterPool, cav * clamp(poolFill, 0.0, 1.0));
             footAO = min(footAO, mix(1.0, clamp(0.18 + bd.r * 1.48, 0.18, 1.0), max(cav, lip * 0.72)));

             // Exact physical terrain normal relief from 256x512 Vibram boot heightfield!
             vec2 texel = vec2(1.0 / 256.0, 1.0 / 512.0) * 1.45;
             float hL = texture2D(uBootTex, uvP - vec2(texel.x, 0.0)).r;
             float hR = texture2D(uBootTex, uvP + vec2(texel.x, 0.0)).r;
             float hD = texture2D(uBootTex, uvP - vec2(0.0, texel.y)).r;
             float hU = texture2D(uBootTex, uvP + vec2(0.0, texel.y)).r;
             float flipSign = isLeft > 0.5 ? -1.0 : 1.0;
             float nAmp = mix(9.2, 15.8, clamp(surfCode * 0.5, 0.0, 1.0)) * wMask;
             footNormGrad += (rightB * (flipSign * (hR - hL)) + fwdB * (hU - hD)) * nAmp;
           }

           // Compress actual ground pebbles into raw saturated dark mud inside sole cavity + damp extruded rim!
           vec3 rawMud = vec3(0.014, 0.009, 0.005);
           baseAlbedo = mix(baseAlbedo, rawMud, footCavity * 0.86 * (1.0 - waterDepth * 0.60));
           baseAlbedo = mix(baseAlbedo, rawMud * 2.15, footLip * 0.60 * (1.0 - waterDepth * 0.70));
           baseAlbedo *= footAO;

           diffuseColor.rgb = baseAlbedo * vColor.rgb;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float gravRough = texture2D(uGravelRough, vTerrainWorldPos.xz * 0.72).g;
           // Keep soil, needles & crushed gravel authentically matte-satin (0.68..0.95) even under flashlight glare!
           float dryRough = mix(max(roughnessFactor, 0.88), clamp(gravRough * 1.08, 0.66, 0.94), gravWeight);
           // Tight capillary damp meniscus rim -> glassy rainwater puddle (roughness 0.04!)
           float wetRough = mix(dryRough, 0.56, wetZone);
           roughnessFactor = mix(wetRough, 0.042, waterDepth);
           // Compressed mud sole turns smooth wet clay; extruded lip stays coarser; rainwater-filled lugs turn mirror-flat!
           roughnessFactor = mix(roughnessFactor, 0.19, footCavity * 0.88);
           roughnessFactor = mix(roughnessFactor, 0.042, footWaterPool * 0.96);
           roughnessFactor = mix(roughnessFactor, 0.62, footFoam * 0.55);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           // 1. Subtle high-frequency close-up stone/needle micro-grit normal (crisp without shiny bubble-wrap!)
           float camDistT = length(vViewPosition);
           float detailFade = clamp(1.0 - camDistT / 15.0, 0.0, 1.0);
           float epsM = 0.018;
           float d0 = tNoise(wpXZ * 18.0) * 0.55 + tNoise(wpXZ * 42.0) * 0.45;
           float dxM = tNoise((wpXZ + vec2(epsM, 0.0)) * 18.0) * 0.55 + tNoise((wpXZ + vec2(epsM, 0.0)) * 42.0) * 0.45;
           float dzM = tNoise((wpXZ + vec2(0.0, epsM)) * 18.0) * 0.55 + tNoise((wpXZ + vec2(0.0, epsM)) * 42.0) * 0.45;
           vec3 gritGradW = vec3(-(dxM - d0), 0.0, -(dzM - d0)) * (1.25 * detailFade * (1.0 - waterDepth * 0.95));
           normal = normalize(normal + mat3(viewMatrix) * gritGradW);

           // 1b. Carve real 3D Vibram bootprint relief directly into the actual terrain normal!
           if (dot(footNormGrad, footNormGrad) > 0.0001) {
             vec3 fpGradW = vec3(-footNormGrad.x, 0.0, -footNormGrad.y) * (1.0 - footWaterPool * 0.72);
             normal = normalize(normal + mat3(viewMatrix) * fpGradW);
           }

           // 2. Crisp fine 2-layer capillary rain ripples inside localized puddles (zero giant bullseye rings!)
           float ripMask = clamp(waterDepth * 1.0 + wetZone * 0.20, 0.0, 1.0);
           if (ripMask > 0.02 && camDistT < 22.0) {
             float rFade = smoothstep(22.0, 3.5, camDistT) * clamp(waterDepth * 1.0 + wetZone * 0.08, 0.0, 1.0);
             mat2 rRot1 = mat2(0.84, -0.54, 0.54, 0.84);
             vec2 rip1 = tComputeRipple(wpXZ * 1.85, uTime * 0.86, 48.0, 52.0);
             vec2 rip2 = tComputeRipple(rRot1 * wpXZ * 2.75 + vec2(3.7, -2.1), uTime * 1.04 + 0.37, 56.0, 62.0);
             vec2 breeze = vec2(
               cos(wpXZ.x * 10.5 + uTime * 2.4) * sin(wpXZ.y * 7.2 - uTime * 1.6),
               sin(wpXZ.x * 8.4 - uTime * 1.9) * cos(wpXZ.y * 10.1 + uTime * 2.2)
             ) * 0.018;
             vec2 rainGrad = (rip1 * 0.52 + rip2 * 0.34) * (0.24 * uRainIntensity) + breeze;

             // Live dynamic footstep displacement wave trains (warps REAL moon, lantern, flashlight & flare reflections!)
             vec2 footGrad = vec2(0.0);
             float footBoost = 0.0;
             for (int k = 0; k < 16; k++) {
               vec4 rp = uFootRipples[k];
               float rAge = uTime - rp.z;
               if (rp.w > 0.01 && rAge >= 0.0 && rAge < 4.6) {
                 vec2 dVec = wpXZ - rp.xy;
                 float rd = length(dVec);
                 if (rd < 3.1) {
                   float rad1 = 0.07 + rAge * (1.06 - rAge * 0.068);
                   float w1 = 0.08 + rAge * 0.04;
                   float df1 = rd - rad1;
                   float env1 = exp(-(df1 * df1) / (w1 * w1));

                   float rad2 = 0.045 + rAge * (0.68 - rAge * 0.04);
                   float w2 = 0.068 + rAge * 0.03;
                   float df2 = rd - rad2;
                   float env2 = exp(-(df2 * df2) / (w2 * w2)) * 0.72;

                   float rad3 = 0.03 + rAge * (0.40 - rAge * 0.02);
                   float df3 = rd - rad3;
                   float env3 = exp(-(df3 * df3) / 0.009) * 0.46;

                   float ang = atan(dVec.y, dVec.x);
                   float wobble = 0.84 + 0.16 * sin(ang * 5.0 + rp.x * 3.7) * cos(ang * 3.0 - rp.y * 2.9);

                   float envFade = (1.0 - smoothstep(0.0, 4.6, rAge))
                                 * smoothstep(0.0, 0.045, rAge)
                                 * smoothstep(0.04, 0.22, rd)
                                 * exp(-rd * 0.44)
                                 * rp.w * wobble;
                   float slope = (sin(df1 * 32.0) * env1 + sin(df2 * 46.0) * env2 + sin(df3 * 62.0) * env3) * envFade;
                   vec2 rDir = dVec / max(rd, 0.012);
                   footGrad += rDir * (slope * 1.12);
                   footBoost = max(footBoost, (env1 + env2 * 0.6 + env3 * 0.4) * envFade);
                 }
               }
             }

             vec2 totalGrad = rainGrad * rFade + footGrad * clamp(waterDepth * 1.0 + wetZone * 0.36, 0.0, 1.0);
             vec3 waterNormW = normalize(vec3(-totalGrad.x, 1.0, -totalGrad.y));
             vec3 waterNormV = normalize(mat3(viewMatrix) * waterNormW);
             float blendW = clamp(waterDepth * 0.98 + wetZone * 0.10 + footBoost * wetZone * 0.35, 0.0, 1.0);
             normal = normalize(mix(normal, waterNormV, blendW));
           }`
        )
        .replace(
          '#include <dithering_fragment>',
          `if (uCloudShadowStrength > 0.01 && uSunDir.y > 0.03) {
             vec2 sunProj = vTerrainWorldPos.xz - uSunDir.xz * (85.0 / max(0.22, uSunDir.y));
             vec2 wmUv = sunProj * 0.0028 + uCloudOffset;
             float wmRaw = texture2D(uWeatherMapTex, wmUv).r;
             float wmCov = smoothstep(1.0 - uCloudCoverage * 1.08, 1.0 - uCloudCoverage * 0.42 + 0.12, wmRaw);
             float cShade = 1.0 - wmCov * uCloudShadowStrength * smoothstep(0.02, 0.22, uSunDir.y);
             gl_FragColor.rgb *= cShade;
           }
           {
             vec3 _toHit = vTerrainWorldPos - cameraPosition;
             float tDist = length(_toHit);
             vec3 _rd = _toHit / max(tDist, 0.001);
             vec2 _fWDir = normalize(uWindVec + vec2(0.0001));

             // 1. Synchronized rolling storm gust front across foreground wet mud/gravel/puddles
             float _fAlong = dot(vTerrainWorldPos.xz, _fWDir);
             float _fCross = dot(vTerrainWorldPos.xz, vec2(-_fWDir.y, _fWDir.x));
             float _fWarp = sin(_fCross * 0.048 + uTime * 0.19) * 1.45 + cos(_fAlong * 0.022 - _fCross * 0.031) * 0.85;
             float _gP1 = 0.5 + 0.5 * sin(_fAlong * 0.055 - uTime * 1.18 + _fWarp);
             float _gP2 = 0.5 + 0.5 * sin(_fAlong * 0.115 - uTime * 2.05 + _fCross * 0.072);
             float _gustFront = (_gP1 * _gP1 * 0.72 + _gP2 * _gP2 * 0.28);

             float _stormAct = smoothstep(0.16, 0.85, uRainIntensity) * clamp(uGustTurb, 0.0, 1.35);
             if (_stormAct > 0.01 && tDist < 42.0) {
               float _sdTex = 0.5 + 0.5 * sin(_fAlong * 0.34 - uTime * 2.4 + sin(_fCross * 0.85 + uTime * 0.4) * 1.6);
               float _graz = pow(1.0 - clamp(abs(_rd.y), 0.0, 1.0), 2.1);
               float _sdMask = _gustFront * smoothstep(0.45, 0.94, _sdTex) * _graz * _stormAct
                             * smoothstep(5.0, 11.5, tDist) * (1.0 - smoothstep(16.0, 42.0, tDist));
               float _sdFlash = 0.0;
               if (uFlashOn > 0.02) {
                 vec3 _fp = vTerrainWorldPos - uFlashPos;
                 float _fd = length(_fp);
                 float _cone = smoothstep(0.66, 0.94, dot(_fp / max(_fd, 0.001), normalize(uFlashDir)));
                 _sdFlash = _cone / (1.0 + _fd * _fd * 0.030) * uFlashOn;
               }
               vec3 _sdCol = uFogTint * 1.04 + uMoonColor * 0.04 + vec3(0.12, 0.17, 0.26) * (uLightningFlash / (1.0 + uLightningFlash * 0.7))
                           + vec3(0.94, 0.82, 0.58) * _sdFlash * 0.18;
               gl_FragColor.rgb = mix(gl_FragColor.rgb, _sdCol, clamp(_sdMask * 0.06, 0.0, 0.06));
             }

             // 2. Analytical exponential valley fog integral matching chunkStreamer v5
             float _cemD2 = dot(vTerrainWorldPos.xz - uCemeteryCenter, vTerrainWorldPos.xz - uCemeteryCenter);
             float _basin = 1.0 + exp(-_cemD2 / 1450.0) * 1.05;
             float _bank = 0.76 + 0.48 * (0.5 + 0.5 * sin(vTerrainWorldPos.x * 0.075 + uTime * 0.06) * cos(vTerrainWorldPos.z * 0.065 - uTime * 0.04));
             float _k = 0.34;
             float _dy = vTerrainWorldPos.y - cameraPosition.y;
             float _kDy = _k * _dy;
             float _hAvg = abs(_kDy) < 0.001 ? (1.0 - 0.5 * _kDy + _kDy * _kDy * 0.1667) : (1.0 - exp(-_kDy)) / _kDy;
             float _startBase = exp(-_k * max(-3.0, cameraPosition.y - 0.25));
             float _sigma = uHeightFogDensity * 2.25 * _basin * _bank;
             float _tau = max(0.0, _sigma * min(tDist, 140.0) * _startBase * max(0.0, _hAvg));
             float _hFog = 1.0 - exp(-_tau);

             float _moonVis = smoothstep(-0.04, 0.22, uMoonDir.y);
             vec3 _fogCol = uFogTint * 0.90 + uMoonColor * (0.052 * _moonVis);
             _fogCol += vec3(0.20, 0.29, 0.46) * (uLightningFlash / (1.0 + uLightningFlash * 0.78)) * 0.50;
             if (uFlashOn > 0.02 && tDist < 46.0) {
               vec3 _fpS = mix(cameraPosition, vTerrainWorldPos, 0.55) - uFlashPos;
               float _fdS = length(_fpS);
               float _fCone = smoothstep(0.68, 0.94, dot(_fpS / max(_fdS, 0.001), normalize(uFlashDir)));
               _fogCol += vec3(0.95, 0.82, 0.58) * (_fCone / (1.0 + _fdS * _fdS * 0.04)) * uFlashOn * 0.30;
             }
             _fogCol = _fogCol / (vec3(1.0) + _fogCol * 0.62);
             gl_FragColor.rgb = mix(gl_FragColor.rgb, _fogCol, clamp(_hFog * 0.46, 0.0, 0.46));
           }
           #include <dithering_fragment>`
        );
    };

    const terrain = new THREE.Mesh(geo, terrainMat);
    terrain.receiveShadow = true;
    terrain.userData.isTerrain = true;
    this.scene.add(terrain);
    this.terrainMatRef = terrainMat;
  }

  private terrainMatRef!: THREE.MeshPhysicalMaterial;

  private pushTerrainRipple(x: number, z: number, strength: number): void {
    const slot = this.terrainFootRipples[this.terrainRippleIdx];
    slot.set(x, z, this.clockTime, Math.max(0.25, Math.min(1.6, strength)));
    this.terrainRippleIdx = (this.terrainRippleIdx + 1) % this.terrainFootRipples.length;
    this._terrainRippleDirty = true;
  }

  private stampTerrainFootprint(
    x: number,
    z: number,
    yaw: number,
    side: 'left' | 'right',
    surfCode: number, // 0=gravel, 1=mud, 2=puddle
    strength: number,
    smear: number,
    maxAge: number
  ): void {
    const idx = this.terrainFootIdx;
    this.terrainFootA[idx].set(x, z, yaw, this.clockTime);
    const enc = (side === 'left' ? -1 : 1) * (1 + surfCode);
    this.terrainFootB[idx].set(enc, Math.max(0.15, Math.min(1.3, strength)), smear, maxAge);
    this.terrainFootIdx = (idx + 1) % this.terrainFootA.length;
    this._terrainFootDirty = true;
  }

  private async buildWorldAsync(report: (pct: number, label: string) => void): Promise<void> {
    const landmarkCols = buildLandmarkColliders();
    const props = generateWorldProps();
    // Chunked WorldManager registers all live tree/rock colliders; avoid duplicate ghost colliders from removed legacy forest
    this.circles = [...landmarkCols.circles];
    this.obbs = [...landmarkCols.obbs];

    // Fixed-size pool of 5 dynamic non-shadow PointLights replacing 15 individual scene lights
    // (total shader NUM_POINT_LIGHTS drops from 21 -> 9 with ZERO shader recompiles!)
    for (let i = 0; i < MAX_ENGINE_DYNAMIC_LIGHTS; i++) {
      const pl = new THREE.PointLight(0xffa044, 0, 16, 1.8);
      pl.castShadow = false;
      this.scene.add(pl);
      this.dynamicLightPool.push(pl);
    }

    const skipStaticMats = new Set<THREE.Material>([
      this.materials.bark,
      this.materials.pineNeedles,
      this.materials.fernMat,
    ]);

    // 1. Gate & Chapel
    report(34, 'Construyendo puerta y capilla…');
    await yieldToBrowser();
    if (this.disposed) return;

    const gate = buildGateLandmark(this.materials);
    this.gateLeft = gate.leftDoor;
    this.gateRight = gate.rightDoor;
    this.staticBatches.push(
      batchStaticMeshes(gate.group, {
        skipObjects: new Set<THREE.Object3D>([gate.leftDoor, gate.rightDoor]),
        skipMaterials: skipStaticMats,
        freeSourceGeometries: true,
      }),
      batchStaticMeshes(gate.leftDoor, { skipMaterials: skipStaticMats, freeSourceGeometries: true }),
      batchStaticMeshes(gate.rightDoor, { skipMaterials: skipStaticMats, freeSourceGeometries: true })
    );
    this.scene.add(gate.group);
    this.pendingDestructibles.push({
      id: 'gate',
      label: 'Puerta de Entrada',
      x: LANDMARK_POSITIONS.gate.x,
      z: LANDMARK_POSITIONS.gate.z,
      rotY: 0,
      width: 9.6,
      depth: 2.2,
      wallHeight: 4.4,
      root: gate.group,
    });

    const chapel = buildChapelLandmark(this.materials);
    const chapelSkip = new Set<THREE.Object3D>();
    chapel.traverse((obj) => {
      const cf = obj.userData?.chapelFlame as RealisticFlameHandle | undefined;
      if (cf) {
        this.chapelFlames.push(cf);
        chapelSkip.add(obj);
        chapelSkip.add(cf.group);
      }
    });
    this.staticBatches.push(
      batchStaticMeshes(chapel, {
        skipObjects: chapelSkip,
        skipMaterials: skipStaticMats,
        freeSourceGeometries: true,
      })
    );
    this.scene.add(chapel);
    this.pendingDestructibles.push({
      id: 'chapel',
      label: 'Capilla Abandonada',
      x: LANDMARK_POSITIONS.chapel.x,
      z: LANDMARK_POSITIONS.chapel.z,
      rotY: 0,
      width: 9.2,
      depth: 12.6,
      wallHeight: 5.8,
      root: chapel,
    });

    // 2. Cabins
    report(40, 'Construyendo cabañas…');
    await yieldToBrowser();
    if (this.disposed) return;

    this.cabinsBundle = buildAllCabins(this.textures, this.materials, this.skyWeather.surfaceUniforms);
    this.detachLightsToPool(this.cabinsBundle.group, 1.0);
    // Batch each cabin individually so each structure hides and collapses independently under meteor impacts
    for (const cb of this.cabinsBundle.cabins) {
      const cabinSkip = new Set<THREE.Object3D>();
      cabinSkip.add(cb.emberMesh);
      cabinSkip.add(cb.ceilingLanternPivot);
      for (const fl of cb.lampFlames) cabinSkip.add(fl.group);
      this.staticBatches.push(
        batchStaticMeshes(cb.root, {
          skipObjects: cabinSkip,
          skipMaterials: skipStaticMats,
          freeSourceGeometries: true,
        })
      );
      const centerWorld = cabinLocalToWorld(cb.spec, CABIN_DIM.centerX, 0);
      this.pendingDestructibles.push({
        id: cb.spec.id,
        label: cb.spec.name,
        x: centerWorld.x,
        z: centerWorld.z,
        rotY: cb.spec.rotY,
        width: CABIN_DIM.halfW * 2,
        depth: CABIN_DIM.halfD * 2,
        wallHeight: CABIN_DIM.wallHeight,
        root: cb.root,
      });
    }
    this.scene.add(this.cabinsBundle.group);

    // 3. Cemetery
    report(47, 'Construyendo cementerio…');
    await yieldToBrowser();
    if (this.disposed) return;

    this.cemeteryBundle = buildHyperDetailedCemetery(this.materials, this.isSoftwareGl, this.skyWeather.surfaceUniforms);
    const cemSkip = new Set<THREE.Object3D>();
    for (const f of this.cemeteryBundle.flames) cemSkip.add(f.handle.group);
    this.detachLightsToPool(this.cemeteryBundle.group, 1.0);
    this.staticBatches.push(
      batchStaticMeshes(this.cemeteryBundle.group, {
        skipObjects: cemSkip,
        skipMaterials: skipStaticMats,
        freeSourceGeometries: true,
      })
    );
    this.scene.add(this.cemeteryBundle.group);

    // 4. Well, Radio Tower, Lanterns & props
    report(53, 'Preparando pozo, torre y faroles…');
    await yieldToBrowser();
    if (this.disposed) return;

    const wellGroup = buildWellLandmark(this.materials);
    this.staticBatches.push(
      batchStaticMeshes(wellGroup, { skipMaterials: skipStaticMats, freeSourceGeometries: true })
    );
    this.scene.add(wellGroup);

    const tower = buildRadioTowerLandmark(this.materials);
    this.towerBeacon = tower.beaconMesh;
    this.towerLamp = tower.statusLamp;
    this.genFlywheel = tower.genFlywheel;
    this.staticBatches.push(
      batchStaticMeshes(tower.group, {
        skipObjects: new Set<THREE.Object3D>([tower.beaconMesh, tower.statusLamp, tower.genFlywheel]),
        skipMaterials: skipStaticMats,
        freeSourceGeometries: true,
      })
    );
    this.scene.add(tower.group);

    // Subtle warm chapel altar light (virtual emitter routed through dynamicLightPool)
    const chapelGlow = new THREE.PointLight(0xff9b42, 7.5, 16, 1.8);
    chapelGlow.position.set(
      LANDMARK_POSITIONS.chapel.x,
      groundHeightAt(LANDMARK_POSITIONS.chapel.x, LANDMARK_POSITIONS.chapel.z) + 2.6,
      LANDMARK_POSITIONS.chapel.z - 3.6
    );
    this.registerVirtualEmitter(chapelGlow, null, 1.15);

    // 2. Warm Oil Lanterns guiding the open world (all routed through dynamicLightPool!)
    props.lanterns.forEach((pos, idx) => {
      const l = buildOilLantern(this.materials, 2.55, idx * 1.73);
      const y = groundHeightAt(pos.x, pos.z);
      l.group.position.set(pos.x, y, pos.z);
      l.group.rotation.y = pos.x < 0 ? 0.3 : Math.PI - 0.3;
      this.staticBatches.push(
        batchStaticMeshes(l.group, {
          skipObjects: new Set<THREE.Object3D>([l.pivot]),
          skipMaterials: skipStaticMats,
          freeSourceGeometries: true,
        })
      );
      this.scene.add(l.group);

      let light: THREE.PointLight | undefined;
      if (idx < 4 || idx === props.lanterns.length - 1) {
        light = new THREE.PointLight(0xff9e44, 6.2, 13.5, 1.75);
        light.position.set(0, -0.45, 0);
        this.registerVirtualEmitter(light, l.pivot, 1.1);
      }
      this.lanterns.push({
        pivot: l.pivot,
        flameHandle: l.flameHandle,
        light,
        baseIntensity: 6.2,
        phase: idx * 1.73,
        prevRotZ: 0,
        worldX: pos.x,
        worldZ: pos.z,
      });
    });

    // Warm amber ground-bounce fill under the Iron Gate (virtual emitter routed through dynamicLightPool)
    const gateBounce = new THREE.PointLight(0xd98438, 3.6, 16, 1.85);
    gateBounce.position.set(0, groundHeightAt(0, LANDMARK_POSITIONS.gate.z) + 0.65, LANDMARK_POSITIONS.gate.z + 1.2);
    this.registerVirtualEmitter(gateBounce, null, 1.05);

    // 3. Foreground trail pebbles & mossy twigs (duplicate legacy forest, boulders & ferns removed —
    //    WorldChunkStreamer already populates the full valley with frustum-culled LOD0/LOD1/LOD2 vegetation!)
    const treeCount = props.trees.length;
    const pebbleCount = this.isSoftwareGl ? 240 : 520;
    const pebGeo = new THREE.DodecahedronGeometry(0.08, 0);
    pebGeo.scale(1.32, 0.52, 0.95);
    const instPebbles = new THREE.InstancedMesh(pebGeo, this.materials.rock, pebbleCount);
    instPebbles.receiveShadow = true;

    const twigCount = this.isSoftwareGl ? 130 : 280;
    const twigGeo = new THREE.CylinderGeometry(0.016, 0.032, 0.95, 5);
    twigGeo.rotateZ(Math.PI / 2);
    const instTwigs = new THREE.InstancedMesh(twigGeo, this.materials.wood, twigCount);
    instTwigs.receiveShadow = true;

    let pIdx = 0;
    let twIdx = 0;
    for (let i = 0; i < treeCount; i++) {
      const t = props.trees[i];
      if (pIdx < pebbleCount) {
        for (let k = 0; k < 2 && pIdx < pebbleCount; k++) {
          const ang = i * 2.1 + k * 2.9;
          const dist = 0.75 + ((i * 11 + k * 17) % 10) * 0.24;
          const px = t.x + Math.cos(ang) * dist;
          const pz = t.z + Math.sin(ang) * dist;
          _euler.set(k * 0.3, ang, i * 0.2);
          _quat.setFromEuler(_euler);
          _v1.set(px, groundHeightAt(px, pz) + 0.015, pz);
          const ps = 0.65 + ((i + k * 5) % 6) * 0.24;
          _v2.set(ps, ps, ps);
          _mat4.compose(_v1, _quat, _v2);
          instPebbles.setMatrixAt(pIdx, _mat4);
          _color.setRGB(0.42 + (pIdx % 5) * 0.08, 0.44 + (pIdx % 5) * 0.08, 0.46 + (pIdx % 5) * 0.08);
          instPebbles.setColorAt(pIdx, _color);
          pIdx++;
        }
      }
      if (twIdx < twigCount) {
        const ang = i * 3.7;
        const dist = 0.9 + (i % 7) * 0.32;
        const tx = t.x + Math.cos(ang) * dist;
        const tz = t.z + Math.sin(ang) * dist;
        _euler.set(0.05, ang + 0.8, (i % 3 - 1) * 0.06);
        _quat.setFromEuler(_euler);
        _v1.set(tx, groundHeightAt(tx, tz) + 0.02, tz);
        const ts = 0.7 + (i % 5) * 0.18;
        _v2.set(ts, ts, ts);
        _mat4.compose(_v1, _quat, _v2);
        instTwigs.setMatrixAt(twIdx++, _mat4);
      }
    }

    // Extra pebbles scattered visibly right along spawn trail foreground for crisp detail
    for (; pIdx < pebbleCount; pIdx++) {
      const px = (Math.sin(pIdx * 19.7) * 0.5) * 14;
      const pz = 22 + (Math.cos(pIdx * 11.3) * 0.5 + 0.5) * 20;
      _euler.set(pIdx * 0.4, pIdx * 1.3, 0);
      _quat.setFromEuler(_euler);
      _v1.set(px, groundHeightAt(px, pz) + 0.014, pz);
      const ps = 0.45 + (pIdx % 5) * 0.18;
      _v2.set(ps, ps, ps);
      _mat4.compose(_v1, _quat, _v2);
      instPebbles.setMatrixAt(pIdx, _mat4);
      _color.setRGB(0.46, 0.47, 0.49);
      instPebbles.setColorAt(pIdx, _color);
    }

    instPebbles.computeBoundingSphere();
    instTwigs.computeBoundingSphere();
    this.scene.add(instPebbles, instTwigs);

    // (Legacy 100 m perimeter cliff ring removed: expanded valley opens to 3.9 km horizon mountain ring)

    // 7. Interactables (5 Fuses, 3 Batteries, 1 Generator target)
    // (Sculpted Victorian/Gothic/Celtic graves are built inside buildHyperDetailedCemetery)
    this.buildInteractables();
  }

  private buildInteractables(): void {
    // Clear existing pickup meshes and physical rest props if restarting
    for (const r of this.interactableRefs) {
      if (r.def.kind !== 'generator') this.scene.remove(r.group);
    }
    for (const prop of this.pickupRestProps) {
      this.scene.remove(prop);
    }
    this.interactableRefs = [];
    this.pickupRestProps = [];

    const defs = createInitialInteractables();
    for (const def of defs) {
      if (def.kind === 'generator') {
        const dummy = new THREE.Group();
        dummy.position.set(def.x, groundHeightAt(def.x, def.z) + def.yOffset, def.z);
        this.interactableRefs.push({
          def,
          group: dummy,
          core: this.towerLamp,
          baseY: dummy.position.y,
        });
        continue;
      }

      if (def.kind !== 'fuse' && def.kind !== 'battery') continue;

      const spec = resolvePickupPlacement(def.id, def.kind);
      const groundY = groundHeightAt(def.x, def.z) + def.yOffset;
      const slopeTilt = spec.alignToSlope
        ? (() => {
            const n = groundNormalAt(def.x, def.z);
            return clampSlopeTilt(n.nx, n.ny, n.nz, 0.14);
          })()
        : { rx: 0, rz: 0 };

      // Physical grounded resting prop (open Pelican case, damp timber crate, stone plinth) stays in scene after pickup!
      const restGroup = buildPickupRestProp(spec.restKind);
      if (restGroup) {
        restGroup.position.set(def.x, groundY, def.z);
        restGroup.rotation.set(slopeTilt.rx, spec.yaw, slopeTilt.rz);
        // Ground contact AO shadow disc underneath crate/case/plinth
        const aoDisc = new THREE.Mesh(
          new THREE.CircleGeometry(spec.shadowRadius, 18),
          this.materials.contactShadow
        );
        aoDisc.rotation.x = -Math.PI / 2;
        aoDisc.position.y = 0.012;
        aoDisc.renderOrder = 1;
        restGroup.add(aoDisc);
        this.scene.add(restGroup);
        this.pickupRestProps.push(restGroup);
      }

      const built = buildInteractableMesh(def.kind, this.materials);
      const seatOffsetY = spec.pickupSeatY;
      // Compute pickup world position aligned to the resting surface frame
      const localSeat = new THREE.Vector3(0, seatOffsetY, 0);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(slopeTilt.rx, spec.yaw, slopeTilt.rz));
      localSeat.applyQuaternion(q);
      built.group.position.set(def.x + localSeat.x, groundY + localSeat.y, def.z + localSeat.z);
      built.group.quaternion.copy(q);

      // Subtle contact AO directly underneath items resting on tabletops or ground tripods
      if (!restGroup) {
        const ao = new THREE.Mesh(
          new THREE.CircleGeometry(spec.shadowRadius, 16),
          this.materials.contactShadow
        );
        ao.rotation.x = -Math.PI / 2;
        ao.position.y = 0.008;
        ao.renderOrder = 1;
        built.group.add(ao);
      }

      this.scene.add(built.group);
      this.interactableRefs.push({
        def,
        group: built.group,
        core: built.core,
        baseY: built.group.position.y,
      });
    }

    // --- Phase 2: Photorealistic Distant Expedition Relics, Lore Notes, Signposts & Vignettes ---
    if (!this.storyAssets) {
      this.storyAssets = createStoryPropAssets();
    }
    const sa = this.storyAssets;

    // Build static directional signposts & trail vignettes once
    if (!this.storySignpostsGroup) {
      const sg = new THREE.Group();
      sg.name = 'TrailSignposts';
      for (const sp of TRAIL_SIGNPOSTS) {
        const post = buildTrailSignpost(sp, sa);
        post.position.set(sp.x, walkHeightAt(sp.x, sp.z), sp.z);
        sg.add(post);
      }
      this.scene.add(sg);
      this.storySignpostsGroup = sg;
    }
    if (!this.storyVignettesGroup) {
      const vg = buildStoryVignettes(sa, groundHeightAt, this.materials.contactShadow);
      this.scene.add(vg);
      this.storyVignettesGroup = vg;
    }

    for (const relic of STORY_RELICS) {
      const baseY = walkHeightAt(relic.x, relic.z);
      const { restGroup, itemGroup } = buildStoryRelicProp(relic.kind, sa, this.materials.contactShadow);
      restGroup.position.set(relic.x, baseY, relic.z);
      restGroup.rotation.y = relic.yaw;
      this.scene.add(restGroup);
      this.pickupRestProps.push(restGroup);

      itemGroup.position.set(relic.x, baseY + itemGroup.position.y, relic.z);
      itemGroup.rotation.y = relic.yaw;
      this.scene.add(itemGroup);
      this.interactableRefs.push({
        def: {
          id: relic.id,
          kind: 'relic',
          label: relic.title,
          x: relic.x,
          z: relic.z,
          yOffset: 0,
          collected: this.collectedRelicIds.has(relic.id),
        },
        group: itemGroup,
        core: itemGroup,
        baseY: itemGroup.position.y,
      });
      itemGroup.visible = !this.collectedRelicIds.has(relic.id);
    }

    for (const note of STORY_NOTES) {
      const baseY = walkHeightAt(note.x, note.z);
      const { restGroup, itemGroup } = buildStoryNoteProp(note, sa, this.materials.contactShadow);
      restGroup.position.set(note.x, baseY, note.z);
      restGroup.rotation.y = note.yaw;
      this.scene.add(restGroup);
      this.pickupRestProps.push(restGroup);

      itemGroup.position.set(note.x, baseY + itemGroup.position.y, note.z);
      itemGroup.rotation.y = note.yaw;
      this.scene.add(itemGroup);
      this.interactableRefs.push({
        def: {
          id: note.id,
          kind: 'note',
          label: note.title,
          x: note.x,
          z: note.z,
          yOffset: 0,
          collected: this.collectedNoteIds.has(note.id),
        },
        group: itemGroup,
        core: itemGroup,
        baseY: itemGroup.position.y,
      });
      itemGroup.visible = !this.collectedNoteIds.has(note.id);
    }
  }

  private buildDustMotes(): THREE.Points {
    const count = 110;
    const dustPositions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 32;
      dustPositions[i * 3 + 1] = 0.6 + Math.random() * 4.5;
      dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 32;
      seeds[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uFlashPos: this.skyWeather.surfaceUniforms.uFlashPos,
        uFlashDir: this.skyWeather.surfaceUniforms.uFlashDir,
        uFlashOn: this.skyWeather.surfaceUniforms.uFlashOn,
        uLightningFlash: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec3 uFlashPos;
        uniform vec3 uFlashDir;
        uniform float uFlashOn;
        uniform float uLightningFlash;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          // Pure-GPU toroidal wrapping + gentle floating drift around camera (zero CPU loop / buffer upload!)
          float phase = aSeed * 31.4159;
          vec3 drifted = position;
          drifted.x += sin(uTime * 0.42 + phase) * 1.15;
          drifted.y += cos(uTime * 0.34 + phase * 0.7) * 0.55;
          drifted.z += sin(uTime * 0.31 + phase * 1.3) * 1.15;
          vec3 worldPos;
          worldPos.x = uCamPos.x + mod(drifted.x - uCamPos.x + 16.0, 32.0) - 16.0;
          worldPos.z = uCamPos.z + mod(drifted.z - uCamPos.z + 16.0, 32.0) - 16.0;
          worldPos.y = max(uCamPos.y - 1.2, uCamPos.y - 1.0 + mod(drifted.y, 4.8));
          vec4 wp = vec4(worldPos, 1.0);
          vec4 mv = viewMatrix * wp;
          float viewDist = max(0.8, -mv.z);

          vec3 toP = wp.xyz - uFlashPos;
          float fDist = length(toP);
          vec3 fDir = toP / max(fDist, 0.001);
          float coneCos = dot(fDir, normalize(uFlashDir));
          float beam = smoothstep(0.76, 0.96, coneCos) * exp(-fDist * 0.075) * uFlashOn;

          float twinkle = 0.65 + 0.35 * sin(uTime * 2.4 + aSeed * 31.4);
          float ambient = 0.14 + uLightningFlash * 0.55;
          float energy = ambient + beam * 1.65;

          vec3 baseCol = vec3(0.45, 0.56, 0.72) * ambient;
          baseCol += vec3(1.0, 0.91, 0.72) * beam * 1.65;

          vColor = baseCol * twinkle;
          vAlpha = clamp(energy * 0.42 * twinkle * smoothstep(26.0, 5.0, viewDist), 0.0, 0.88);
          gl_PointSize = clamp((16.0 + aSeed * 14.0) / viewDist, 1.5, 11.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r2 = dot(d, d);
          if (r2 > 0.25) discard;
          float soft = exp(-r2 * 16.0);
          gl_FragColor = vec4(vColor, vAlpha * soft);
        }
      `,
    });
    this.dustMat = mat;
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    return pts;
  }

  // (Legacy flat horizontal buildFogSheets removed — replaced by VolumetricAtmosphereSystem)

  // --- Public API for React Shell & Touch Controls ---

  public startGame(): void {
    this.audio.unlock();
    this.resetRunState();
    this.phase = 'playing';
    document.body.dataset.state = 'playing';
    this.audio.setPaused(false);
    this.showHint('Lee la orden en el Cruce del Valle · Pulsa J o el Diario', 5.2);
    this.emitHud();
  }

  public restartGame(): void {
    this.startGame();
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      document.body.dataset.state = 'paused';
      this.audio.setPaused(true);
      this.clearHeldInputs();
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      document.body.dataset.state = 'playing';
      this.audio.setPaused(false);
      this.emitHud();
    }
  }

  public returnToTitle(): void {
    this.phase = 'title';
    document.body.dataset.state = 'title';
    this.audio.setPaused(true);
    this.clearHeldInputs();
    this.resetRunState();
    this.emitHud();
  }

  public setTouchMove(x: number, y: number): void {
    this.touch.moveX = x;
    this.touch.moveY = y;
  }

  public addLookDelta(dx: number, dy: number): void {
    if (this.phase !== 'playing') return;
    this.touch.lookDeltaX += dx;
    this.touch.lookDeltaY += dy;
  }

  public setSprintHeld(held: boolean): void {
    this.touch.sprintHeld = held;
  }

  public toggleCrouch(): void {
    if (this.phase !== 'playing' || this.carState.occupied) return;
    this.audio.unlock();
    this.crouching = !this.crouching;
    this.emitHud();
  }

  public pressMeteorPower(): void {
    if (this.phase !== 'playing' || this.carState.occupied) return;
    this.audio.unlock();
    const accepted = this.meteorSystem?.onButtonDown() ?? false;
    if (accepted) {
      const hs = this.meteorSystem?.getChargeHudState();
      if (hs && hs.tier > 0) {
        this.showHint(`Cataclismo ${hs.tierLabel} — sigue pulsando para potenciar`, 1.4);
      }
      this.emitHud();
    }
  }

  public releaseMeteorPower(): void {
    if (!this.meteorSystem) return;
    this.meteorSystem.onButtonUp();
    this.emitHud();
  }

  public pressSingularityPower(): void {
    if (this.phase !== 'playing' || this.carState.occupied) return;
    this.audio.unlock();
    this.singularitySystem?.press();
    this.emitHud();
  }

  public releaseSingularityPower(): void {
    this.singularitySystem?.release();
    this.emitHud();
  }

  public toggleFlashlight(): void {
    if (this.phase !== 'playing') return;
    if (!this.carState.occupied) return;
    this.audio.unlock();
    this.carState.headlightsOn = !this.carState.headlightsOn;
    this.audio.playFlashlightClick(this.carState.headlightsOn);
    this.hypercar?.setLights(this.carState.headlightsOn, this.carState.braking, this.carState.reversing);
    this.emitHud();
  }

  public toggleVehicle(force = false): boolean {
    if (this.phase !== 'playing' || !this.hypercar) return false;
    this.audio.unlock();
    if (this.carState.occupied) {
      const exitPos = computeCarExitPosition(
        this.carState,
        (x, z, r) => this.resolveWorldCircle(x, z, r, false),
        (x, z) => walkHeightAt(x, z),
        PLAYER_RADIUS
      );
      this.carState.occupied = false;
      this.carState.speed = 0;
      this.carState.braking = false;
      this.carState.reversing = false;
      this.carSpeedKmh = 0;
      this.px = exitPos.x;
      this.pz = exitPos.z;
      this.py = exitPos.y;
      this.smoothGroundY = exitPos.y;
      this.vx = 0;
      this.vz = 0;
      this.playerRig.root.visible = true;
      // Disable vehicle-only headlight SpotLight when returning on foot
      this.flashlight.visible = false;
      this.flashlight.intensity = 0;
      this.hypercar.setLights(this.carState.headlightsOn, false, false);
      this.showHint('Has bajado del Rosso Magma', 1.8);
      this.emitHud();
      return true;
    }

    const dist = Math.hypot(this.carState.x - this.px, this.carState.z - this.pz);
    if (!force && dist > 4.6) return false;

    this.carState.occupied = true;
    this.carState.headlightsOn = true;
    this.crouching = false;
    this.sprinting = false;
    this.playerRig.root.visible = false;
    this.carCamYawOffset = 0;
    this.carCamDist = 6.6;
    this.carPitch = -0.18;
    // Camera looks along (-sin(yaw), -cos(yaw)); car nose is (+sin(carYaw), +cos(carYaw))
    this.yaw = this.carState.yaw + Math.PI;
    this.targetYaw = this.yaw;
    // Enable vehicle Xenon headlights SpotLight while driving
    this.flashlight.visible = true;
    this.flashlight.angle = Math.PI / 3.4;
    this.flashlight.distance = 72;
    this.flashlight.penumbra = 0.55;
    this.flashlight.shadow.needsUpdate = true;
    this.hypercar.setLights(true, false, false);
    this.audio.playFlashlightClick(true);
    this.showHint(
      this.isMobileDevice ? 'Rosso Magma — pulsa Salir para bajar' : 'Rosso Magma — F faros · Espacio freno mano · E bajar',
      3.0
    );
    this.emitHud();
    return true;
  }

  public setInteractHeld(held: boolean): void {
    this.touch.interactHeld = held;
    if (held && this.phase === 'playing') {
      this.audio.unlock();
      if (this.carState.occupied) {
        this.toggleVehicle();
      } else {
        this.tryInstantPickup();
      }
    }
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    if (partial.muted !== undefined) {
      this.audio.setMuted(partial.muted);
    }
    if (partial.quality !== undefined && !this.isSoftwareGl) {
      const high = this.settings.quality === 'high';
      const useHighShadows = high && !this.isMobileDevice;
      const pr = this.computeTargetPixelRatio();
      this.renderer.setPixelRatio(pr);
      const moonSize = useHighShadows ? 2048 : 1024;
      const dMoon = useHighShadows ? 38 : 32;
      this.moonLight.shadow.camera.left = -dMoon;
      this.moonLight.shadow.camera.right = dMoon;
      this.moonLight.shadow.camera.top = dMoon;
      this.moonLight.shadow.camera.bottom = -dMoon;
      this.moonLight.shadow.camera.updateProjectionMatrix();
      this.moonLight.shadow.mapSize.set(moonSize, moonSize);
      if (this.moonLight.shadow.map) {
        this.moonLight.shadow.map.dispose();
        this.moonLight.shadow.map = null;
      }
      this.moonLight.shadow.needsUpdate = true;
      const flashSize = useHighShadows ? 1024 : 512;
      this.flashlight.shadow.mapSize.set(flashSize, flashSize);
      if (this.flashlight.shadow.map) {
        this.flashlight.shadow.map.dispose();
        this.flashlight.shadow.map = null;
      }
      if (this.flashlight.visible) this.flashlight.shadow.needsUpdate = true;
      this.postPipeline?.setQuality(useHighShadows);
      this.postPipeline?.setSize(
        this.container.clientWidth || window.innerWidth,
        Math.max(1, this.container.clientHeight || window.innerHeight),
        pr
      );
    }
    this.onSettingsSync?.({ ...this.settings });
  }

  private resetRunState(): void {
    this.px = SPAWN_POINT.x;
    this.pz = SPAWN_POINT.z;
    this.py = walkHeightAt(this.px, this.pz);
    this.smoothGroundY = this.py;
    this.yaw = SPAWN_POINT.yaw;
    this.pitch = 0;
    this.targetYaw = SPAWN_POINT.yaw;
    this.targetPitch = 0;
    this.vx = 0;
    this.vz = 0;
    this.eyeHeight = STAND_EYE_HEIGHT;
    this.camCurDist = 3.0;
    this.health = this.maxHealth;
    this.damageTaken = 0;
    this.stamina = 100;
    this.battery = 100;
    this.flashlightOn = false;
    this.crouching = false;
    this.sprinting = false;
    this.fusesCollected = 0;
    this.collectedRelicIds.clear();
    this.collectedNoteIds.clear();
    this.latestNoteId = null;
    this.trapStates = createInitialTrapStates();
    this.trapSlowTimer = 0;
    this.nearestDisarmableTrap = null;
    this.trailHistory = [{ x: this.px, z: this.pz }];
    this.worldManager?.traps.trapHandles.forEach((h) => h.setVisualState('armed'));
    this.generatorActive = false;
    this.generatorProgress = 0;
    this.elapsedSec = 0;
    this.invulnTimer = 0;
    this.hurtFlash = 0;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.shockPitch = 0;
    this.shockPitchVel = 0;
    this.shockRoll = 0;
    this.shockRollVel = 0;
    this.shockFov = 0;
    this.shockFovVel = 0;
    this.shockWindTimer = 0;
    this.threatLevel = 0;
    this.bobDist = 0;
    this.lastStepDist = 0;
    this.prevGaitPhase = 0;
    this.bootWetness = { water: 0, mud: 0 };
    for (let i = 0; i < this.terrainFootRipples.length; i++) {
      this.terrainFootRipples[i].set(0, 0, -99, 0);
    }
    this.terrainRippleIdx = 0;
    for (let i = 0; i < this.terrainFootA.length; i++) {
      this.terrainFootA[i].set(0, 0, 0, -999);
      this.terrainFootB[i].set(1, 0, 0, 1);
    }
    this.terrainFootIdx = 0;
    this.terrainFootBounds.value.set(1e9, 1e9, -1e9, -1e9);
    this.terrainRippleBounds.value.set(1e9, 1e9, -1e9, -1e9);
    this._terrainFootDirty = false;
    this._terrainRippleDirty = false;
    this._nextFootExpire = Infinity;
    this._nextRippleExpire = Infinity;
    this.footstepFx?.clear();
    this.meteorSystem?.reset();
    this.singularitySystem?.reset();
    this.destructionSystem?.reset();
    for (const l of this.lanterns) {
      if (l.pivot.parent) l.pivot.parent.visible = true;
      l.pivot.visible = true;
    }

    this.towerLamp.material = this.materials.beaconRed;
    const carY = groundHeightAt(this.carSpawn.x, this.carSpawn.z);
    this.carState = createCarState(this.carSpawn.x, this.carSpawn.z, this.carSpawn.yaw, carY);
    this.carSpeedKmh = 0;
    this.carCamYawOffset = 0;
    this.carCamDist = 6.6;
    this.carPitch = -0.18;
    this.playerRig.root.visible = true;
    this.playerRig.hasPrevPos = false;
    this.playerRig.bodyYaw = SPAWN_POINT.yaw;
    this.flashlight.visible = false;
    this.flashlight.intensity = 0;
    this.syncHypercarVisuals();
    this.buildInteractables();
    this.clearHeldInputs();
  }

  private clearHeldInputs(): void {
    this.keysHeld.clear();
    this.touch.moveX = 0;
    this.touch.moveY = 0;
    this.touch.lookDeltaX = 0;
    this.touch.lookDeltaY = 0;
    this.touch.sprintHeld = false;
    this.touch.interactHeld = false;
  }

  private showHint(msg: string, duration = 2.8): void {
    this.hintMessage = msg;
    this.hintTimer = duration;
  }

  // --- Minimal keyboard fallback for desktop/automated checks (UI remains 100% touch-first) ---
  private handleKeyDown = (e: KeyboardEvent): void => {
    const k = e.code;
    if (this.phase === 'title' && (k === 'Enter' || k === 'Space')) {
      e.preventDefault();
      this.startGame();
      return;
    }
    if (k === 'Escape' || k === 'KeyP') {
      if (this.phase === 'playing' || this.phase === 'paused') {
        e.preventDefault();
        this.togglePause();
      }
      return;
    }
    if (this.phase !== 'playing') return;
    if (k === 'KeyF' && !e.repeat) {
      if (this.carState.occupied) this.toggleFlashlight();
      else this.pressSingularityPower();
    }
    if (k === 'KeyC' && !e.repeat) this.toggleCrouch();
    if (k === 'KeyE' && !e.repeat) {
      if (this.carState.occupied) {
        this.toggleVehicle();
      } else {
        this.tryInstantPickup();
      }
    }
    if (k === 'KeyG' && !e.repeat) this.pressMeteorPower();
    if (k === 'KeyM' && !e.repeat) this.updateSettings({ muted: !this.settings.muted });
    this.keysHeld.add(k);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyG') this.releaseMeteorPower();
    if (e.code === 'KeyF' && !this.carState.occupied) this.releaseSingularityPower();
    this.keysHeld.delete(e.code);
  };

  private handleBlur = (): void => {
    this.clearHeldInputs();
  };

  private computeTargetPixelRatio(): number {
    if (this.isSoftwareGl) return 1;
    const baseCap = this.isMobileDevice
      ? this.settings.quality === 'high' ? 1.25 : 1.0
      : this.settings.quality === 'high' ? 1.5 : 1.15;
    return Math.min(window.devicePixelRatio || 1, baseCap);
  }

  private getDesiredBaseFov(): number {
    if (this.phase === 'title') return 64;
    if (this.carState.occupied) {
      const speedFrac = Math.min(1, Math.abs(this.carState.speed) / CAR_DIMS.maxSpeed);
      return 62 + speedFrac * 13;
    }
    return this.sprinting ? 69 : this.crouching ? 58 : 62;
  }

  private scheduleResize = (): void => {
    if (this.disposed || this.resizeRafId !== 0) return;
    this.resizeRafId = requestAnimationFrame(() => {
      this.resizeRafId = 0;
      this.handleResize();
    });
  };

  private handleOrientationChange = (): void => {
    if (this.disposed) return;
    this.scheduleResize();
    if (this.orientationTimerId) window.clearTimeout(this.orientationTimerId);
    // Android Chrome settles address-bar/cutout dimensions slightly after orientationchange fires
    this.orientationTimerId = window.setTimeout(() => {
      this.orientationTimerId = 0;
      this.scheduleResize();
    }, 180);
  };

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(2, Math.floor(this.container.clientWidth || window.innerWidth));
    const h = Math.max(2, Math.floor(this.container.clientHeight || window.innerHeight));
    const pr = this.computeTargetPixelRatio();
    if (w === this._lastViewW && h === this._lastViewH && pr === this._lastPixelRatio) {
      return;
    }
    this._lastViewW = w;
    this._lastViewH = h;
    this._lastPixelRatio = pr;
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.fov = computeAdaptiveVerticalFov(this.getDesiredBaseFov(), aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    // Pass updateStyle=false so CSS width/height stays locked to 100% of the container during rotation
    this.renderer.setSize(w, h, false);
    this.postPipeline?.setSize(w, h, pr);
  }

  private isNearParkedCar(): boolean {
    if (!this.hypercar || this.carState.occupied) return false;
    return Math.hypot(this.carState.x - this.px, this.carState.z - this.pz) < 4.6;
  }

  private findNearestInteractable(): InteractableRef | null {
    let best: InteractableRef | null = null;
    let bestDist = 3.2;
    for (const r of this.interactableRefs) {
      if (r.def.collected) continue;
      if (r.def.kind === 'generator' && this.generatorActive) continue;
      const d = Math.hypot(r.def.x - this.px, r.def.z - this.pz);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  }

  private tryInstantPickup(): void {
    const target = this.findNearestInteractable();
    if (!target) {
      if (this.nearestDisarmableTrap && disarmTrap(this.trapStates, this.nearestDisarmableTrap.id)) {
        const id = this.nearestDisarmableTrap.id;
        this.worldManager?.traps.trapHandles.get(id)?.setVisualState('disarmed');
        this.audio.playTrapDisarm();
        this.showHint(`${this.nearestDisarmableTrap.hintES} desarmada`, 2.6);
        this.nearestDisarmableTrap = null;
        this.emitHud();
        return;
      }
      if (this.isNearParkedCar()) {
        this.toggleVehicle();
      }
      return;
    }
    if (target.def.kind === 'generator') {
      if (this.fusesCollected < TOTAL_FUSES) {
        this.showHint(`Faltan ${TOTAL_FUSES - this.fusesCollected} fusibles para encender el generador`, 2.6);
      }
      return;
    }
    target.def.collected = true;
    target.group.visible = false;
    if (target.def.kind === 'fuse') {
      this.fusesCollected++;
      this.audio.playPickup('fuse');
      if (this.fusesCollected >= TOTAL_FUSES) {
        this.showHint('Todos los fusibles listos — regresa a la Torre de Radio', 4.5);
      } else {
        this.showHint(`Fusible recuperado (${this.fusesCollected}/${TOTAL_FUSES})`, 2.6);
      }
    } else if (target.def.kind === 'battery') {
      this.battery = Math.min(100, this.battery + 60);
      this.audio.playPickup('battery');
      this.showHint('Batería +60%', 2.0);
    } else if (target.def.kind === 'relic') {
      this.collectedRelicIds.add(target.def.id);
      this.audio.playPickup('fuse');
      const sp = evaluateStoryProgress(
        this.collectedRelicIds,
        this.collectedNoteIds,
        this.fusesCollected,
        TOTAL_FUSES
      );
      if (target.def.id === 'relic-crypt') {
        this.showHint('Sello de Bronce hallado — la señal completa está lista [Diario]', 4.8);
      } else if (sp.act === 3) {
        this.showHint('3/3 reliquias — dirígete a las Ruinas de la Cripta al norte', 4.8);
      } else {
        this.showHint(`${target.def.label} (${sp.act2Found}/${sp.act2Total}) — revisa tu Diario`, 4.0);
      }
    } else if (target.def.kind === 'note') {
      this.collectedNoteIds.add(target.def.id);
      this.latestNoteId = target.def.id;
      this.audio.playPickup('battery');
      const note = STORY_NOTES.find((n) => n.id === target.def.id);
      this.showHint(
        note?.isTape
          ? `Cinta recuperada: "${target.def.label}" [J]`
          : `Nota hallada: "${target.def.label}" [J]`,
        4.4
      );
    }
    this.emitHud();
  }

  // --- Main Fixed-Clamped Loop ---
  private tick = (nowMs: number): void => {
    if (this.disposed) return;

    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    this.updateAtmosphere(dt);

    if (this.phase === 'title') {
      this.updateTitleTour(dt);
    } else if (this.phase === 'playing') {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
        this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.4);
        this.trauma = Math.max(0, this.trauma - dt * 1.9);
        const wVecHit = this.skyWeather.weather.vector;
        this.meteorSystem?.update(dt * 0.28);
        this.destructionSystem?.update(dt * 0.28, wVecHit.windX, wVecHit.windZ);
        this.updateCameraRig(dt);
      } else {
        this.updateGameplay(dt);
      }
    }

    this.updateDynamicLightPool();

    if (this.postPipeline) {
      // Streamed terrain/vegetation chunks are strictly opaque or alpha-tested cutouts, so they never
      // require re-traversing the full scene graph to rebuild the GTAO transparent-skip cache.
      if (!this.isSoftwareGl) {
        const moonSpan = Math.max(1, this.moonLight.shadow.camera.right - this.moonLight.shadow.camera.left);
        const moonMapSize = Math.max(1, this.moonLight.shadow.mapSize.x);
        const snapMoonX = snapToTexelGrid(this.moonLight.target.position.x, moonSpan, moonMapSize);
        const snapMoonZ = snapToTexelGrid(this.moonLight.target.position.z, moonSpan, moonMapSize);
        this.moonLight.target.position.x = snapMoonX;
        this.moonLight.target.position.z = snapMoonZ;

        const moonMoved =
          Math.abs(snapMoonX - this._lastMoonShadowX) >= 0.01 ||
          Math.abs(snapMoonZ - this._lastMoonShadowZ) >= 0.01;
        const hasActiveCataclysm =
          (this.destructionSystem?.getActiveFireHeat() ?? 0) > 0.01 ||
          (this.meteorSystem?.getSkyGlow() ?? 0) > 0.01;
        if (
          moonMoved ||
          this.lightningFlash > 0.08 ||
          (hasActiveCataclysm && this.clockTime - this._lastMoonShadowTime >= 0.25) ||
          this.clockTime - this._lastMoonShadowTime >= 1.5
        ) {
          this.moonLight.shadow.needsUpdate = true;
          this._lastMoonShadowX = snapMoonX;
          this._lastMoonShadowZ = snapMoonZ;
          this._lastMoonShadowTime = this.clockTime;
        }
        if (this.flashlight.visible && this.flashlight.intensity > 0.01) {
          const fp = this.flashlight.position;
          const ft = this.flashlightTarget.position;
          const movedFlash =
            Math.abs(fp.x - this._lastFlashX) > 0.12 ||
            Math.abs(fp.y - this._lastFlashY) > 0.12 ||
            Math.abs(fp.z - this._lastFlashZ) > 0.12 ||
            Math.abs(ft.x - this._lastFlashDirX) > 0.22 ||
            Math.abs(ft.y - this._lastFlashDirY) > 0.22 ||
            Math.abs(ft.z - this._lastFlashDirZ) > 0.22;
          if (
            movedFlash ||
            this.lightningFlash > 0.08 ||
            (hasActiveCataclysm && this.clockTime - this._lastFlashShadowTime >= 0.18) ||
            this.clockTime - this._lastFlashShadowTime >= 0.75
          ) {
            this.flashlight.shadow.needsUpdate = true;
            this._lastFlashX = fp.x;
            this._lastFlashY = fp.y;
            this._lastFlashZ = fp.z;
            this._lastFlashDirX = ft.x;
            this._lastFlashDirY = ft.y;
            this._lastFlashDirZ = ft.z;
            this._lastFlashShadowTime = this.clockTime;
          }
        }
      }
      this.postPipeline.setFireOptics(this.destructionSystem?.getActiveFireHeat() ?? 0);
      if (this.meteorSystem || this.singularitySystem) {
        const ms = this.meteorSystem
          ? this.meteorSystem.getShockwaveOptics(this.camera, this.camera.aspect)
          : { centerX: 0.5, centerY: 0.5, radius: 0, width: 0.05, strength: 0, aspect: this.camera.aspect, flash: 0 };
        const ss = this.singularitySystem
          ? this.singularitySystem.getShockwaveOptics(this.camera, this.camera.aspect)
          : { centerX: 0.5, centerY: 0.5, radius: 0, width: 0.05, strength: 0, aspect: this.camera.aspect, flash: 0 };
        const pick = ss.strength > ms.strength ? ss : ms;
        const combinedFlash = Math.max(-0.55, Math.min(1.35, ms.flash + ss.flash));
        this.postPipeline.setShockwaveOptics({ ...pick, flash: combinedFlash });
      }
      if (this.singularitySystem) {
        this.postPipeline.setSingularityOptics(
          this.singularitySystem.getLensingOptics(this.camera, this.camera.aspect)
        );
      }
      this.postPipeline.update(this.clockTime, this.lightningFlash);
      this.postPipeline.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.isSoftwareGl) {
      this.scheduleAfterDraw();
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private scheduleAfterDraw(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(() => this.tick(performance.now()), 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(() => this.tick(performance.now()), 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updateTitleTour(dt: number): void {
    this.skyWeather.surfaceUniforms.uCamFadeActive.value = 0.0;
    this.titleTourTime += dt * 0.16;
    const t = this.titleTourTime;
    const gy = groundHeightAt(SPAWN_POINT.x, SPAWN_POINT.z);
    // Frame the detailed 3rd-person protagonist standing in the rain outside the Iron Gate!
    updateProtagonistAnimation(this.playerRig, {
      vx: 0,
      vz: 0,
      yaw: Math.sin(t * 0.55) * 0.24,
      pitch: 0.04,
      crouching: false,
      sprinting: false,
      bobDist: 0,
      time: this.clockTime,
      dt,
      hurtFlash: 0,
      slopeX: 0,
      slopeZ: 0,
      groundY: gy,
      posX: SPAWN_POINT.x,
      posZ: SPAWN_POINT.z,
    });
    this.flashlight.visible = false;
    this.flashlight.intensity = 0;
    this.skyWeather.surfaceUniforms.uFlashOn.value = 0.0;

    // Frame protagonist heroically slightly left of center so UMBRA & JUGAR float cleanly beside him!
    const camX = Math.sin(t * 0.65) * 2.2 + 2.35;
    const camZ = SPAWN_POINT.z + 3.25 + Math.cos(t * 0.45) * 0.55;
    const camY = groundHeightAt(camX, camZ) + 1.65 + Math.sin(t * 1.1) * 0.08;
    this.camera.position.set(camX, camY, camZ);
    _v2.set(SPAWN_POINT.x + 0.85, gy + 1.32, SPAWN_POINT.z - 1.2);
    this.camera.lookAt(_v2);

    // Gentle sway of iron gates & lanterns
    this.gateLeft.rotation.y = 0.85 + Math.sin(this.clockTime * 0.45) * 0.04;
    this.gateRight.rotation.y = -1.12 - Math.cos(this.clockTime * 0.38) * 0.05;
  }

  private updateAtmosphere(dt: number): void {
    this.clockTime += dt;
    this.terrainFootTime.value = this.clockTime;
    if (this._terrainFootDirty || this.clockTime >= this._nextFootExpire) {
      let minFX = 1e9, minFZ = 1e9, maxFX = -1e9, maxFZ = -1e9;
      let nextExpire = Infinity;
      for (let i = 0; i < this.terrainFootA.length; i++) {
        const fa = this.terrainFootA[i];
        const fb = this.terrainFootB[i];
        const age = this.clockTime - fa.w;
        if (fb.y < 0.02 || age < 0 || age >= fb.w) continue;
        const expT = fa.w + fb.w;
        if (expT < nextExpire) nextExpire = expT;
        if (fa.x - 0.42 < minFX) minFX = fa.x - 0.42;
        if (fa.x + 0.42 > maxFX) maxFX = fa.x + 0.42;
        if (fa.y - 0.42 < minFZ) minFZ = fa.y - 0.42;
        if (fa.y + 0.42 > maxFZ) maxFZ = fa.y + 0.42;
      }
      this.terrainFootBounds.value.set(minFX, minFZ, maxFX, maxFZ);
      this._terrainFootDirty = false;
      this._nextFootExpire = nextExpire;
    }

    if (this._terrainRippleDirty || this.clockTime >= this._nextRippleExpire) {
      let minRX = 1e9, minRZ = 1e9, maxRX = -1e9, maxRZ = -1e9;
      let nextExpire = Infinity;
      for (let i = 0; i < this.terrainFootRipples.length; i++) {
        const rp = this.terrainFootRipples[i];
        const age = this.clockTime - rp.z;
        if (rp.w <= 0.01 || age < 0 || age >= 4.6) continue;
        const expT = rp.z + 4.6;
        if (expT < nextExpire) nextExpire = expT;
        if (rp.x - 3.2 < minRX) minRX = rp.x - 3.2;
        if (rp.x + 3.2 > maxRX) maxRX = rp.x + 3.2;
        if (rp.y - 3.2 < minRZ) minRZ = rp.y - 3.2;
        if (rp.y + 3.2 > maxRZ) maxRZ = rp.y + 3.2;
      }
      this.terrainRippleBounds.value.set(minRX, minRZ, maxRX, maxRZ);
      this._terrainRippleDirty = false;
      this._nextRippleExpire = nextExpire;
    }
    if (this.terrainMatRef?.userData?.uTime) {
      this.terrainMatRef.userData.uTime.value = this.clockTime;
    }
    if (this.materials.pineNeedles.userData?.uTime) {
      this.materials.pineNeedles.userData.uTime.value = this.clockTime;
    }
    if (this.materials.fernMat.userData?.uTime) {
      this.materials.fernMat.userData.uTime.value = this.clockTime;
    }

    // Update physical 20-minute sky, Hillaire LUTs, volumetric clouds, weather state machine & live IBL
    this.skyWeather.update(
      dt,
      this.renderer,
      this.scene,
      this.camera,
      this.moonLight,
      this.hemiLight,
      this.rimFillLight
    );
    // Subtle apocalyptic crimson-amber sky glow while charging/descending/detonating
    const cataclysmGlow = Math.min(1.15, this.meteorSystem?.getSkyGlow() ?? 0);
    if (cataclysmGlow > 0.002) {
      const g = Math.min(1.0, cataclysmGlow);
      this.hemiLight.color.lerp(_color.setHex(0xb8421b), g * 0.42);
      this.hemiLight.groundColor.lerp(_color.setHex(0x6e230d), g * 0.5);
      this.hemiLight.intensity += cataclysmGlow * 0.34;
      this.rimFillLight.color.lerp(_color.setHex(0xe86424), g * 0.48);
      this.rimFillLight.intensity += cataclysmGlow * 0.52;
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.lerp(_color.setHex(0x4a190c), g * 0.45);
      }
    }
    // Update expanded open world chunks, smart lantern light pool, and micro-atmosphere
    const wVec = this.skyWeather.weather.vector;
    const terrainSampleNow = sampleTerrain(this.px, this.pz);
    if (this.worldManager) {
      const fogCol =
        this.scene.fog instanceof THREE.FogExp2
          ? this.scene.fog.color
          : _defaultFogColor;
      _v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      _v1.set(this.px, this.py, this.pz);
      this.worldManager.update(
        this.clockTime,
        _v1,
        this.skyWeather.ephemeris.dayFactor,
        wVec.precipitation,
        wVec.windX,
        wVec.windZ,
        wVec.gustTurbulence,
        fogCol,
        false,
        _v2.x,
        _v2.z,
        dt
      );
      // Sample walked breadcrumb trail every 6 meters (capped at 90 points)
      const last = this.trailHistory[this.trailHistory.length - 1];
      if (!last || Math.hypot(this.px - last.x, this.pz - last.z) >= 6.0) {
        this.trailHistory.push({ x: Math.round(this.px * 10) / 10, z: Math.round(this.pz * 10) / 10 });
        if (this.trailHistory.length > 90) {
          this.trailHistory.shift();
        }
      }
    }

    const flash = this.skyWeather.weather.lightningFlash;
    this.lightningFlash = flash;
    this.lightningBolts.update(dt);

    // Couple procedural Web Audio rain/wind ambience dynamically to weather state + biome canopy
    const windSpeedNorm = Math.min(1, Math.hypot(wVec.windX, wVec.windZ) / 10.5);
    this.audio.setWeatherAmbience(
      wVec.precipitation,
      windSpeedNorm,
      wVec.gustTurbulence,
      terrainSampleNow.biomes.canopyDensity,
      terrainSampleNow.biomes.dominant === 'high_ridge'
    );

    // Aviation beacon blink on Radio Tower
    const blinkOn = Math.sin(this.clockTime * 3.1) > 0.35;
    this.towerBeacon.material = blinkOn ? this.materials.beaconRed : this.materials.beaconOff;
    if (this.generatorActive) {
      this.genFlywheel.rotation.z += dt * 16;
      this.towerLamp.material = this.materials.batteryBody;
    }

    // Swaying oil lanterns with distance/cone culling so far off-camera lanterns skip CPU/shader work
    const stormGust = Math.sin(this.clockTime * 0.72) * 0.35 + Math.cos(this.clockTime * 1.9) * 0.18;
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    for (const l of this.lanterns) {
      const ldx = l.worldX - camX;
      const ldz = l.worldZ - camZ;
      if (ldx * ldx + ldz * ldz > 95 * 95) continue;
      const targetRotZ = Math.sin(this.clockTime * 1.35 + l.phase) * 0.095;
      const swingVel = (targetRotZ - l.prevRotZ) / Math.max(dt, 0.008);
      l.prevRotZ = targetRotZ;
      l.pivot.rotation.z = targetRotZ;
      const flicker =
        0.9 +
        Math.sin(this.clockTime * 7.8 + l.phase) * 0.07 +
        Math.cos(this.clockTime * 16.4 + l.phase * 2.1) * 0.04;
      const leanX = Math.max(-0.35, Math.min(0.35, -swingVel * 0.25 + stormGust * 0.25));
      const leanZ = Math.cos(this.clockTime * 1.1 + l.phase) * 0.12;
      l.flameHandle.update(this.clockTime, leanX, leanZ, flicker);
      if (l.light) {
        l.light.intensity = l.baseIntensity * flicker;
      }
    }

    // Cemetery braziers & vigil candles (skip when far from cemetery at -28, 4)
    if (this.cemeteryBundle) {
      const cdx = camX + 28;
      const cdz = camZ - 4;
      if (cdx * cdx + cdz * cdz < 85 * 85) {
        for (const f of this.cemeteryBundle.flames) {
          const flk =
            0.9 +
            Math.sin(this.clockTime * 7.2 + f.phase) * 0.08 +
            Math.cos(this.clockTime * 14.9 + f.phase * 1.7) * 0.05;
          f.handle.update(
            this.clockTime,
            stormGust * 0.45 + Math.sin(this.clockTime * 2.3 + f.phase) * 0.18,
            Math.cos(this.clockTime * 1.9 + f.phase) * 0.14,
            flk
          );
          if (f.light && f.baseIntensity !== undefined) {
            f.light.intensity = f.baseIntensity * flk;
          }
        }
      }
    }

    // Chapel altar candles (skip when far from chapel at -2, -26)
    {
      const chdx = camX + 2;
      const chdz = camZ + 26;
      if (chdx * chdx + chdz * chdz < 68 * 68) {
        for (let i = 0; i < this.chapelFlames.length; i++) {
          this.chapelFlames[i].update(
            this.clockTime,
            Math.sin(this.clockTime * 1.7 + i * 2.4) * 0.1,
            Math.cos(this.clockTime * 1.3 + i * 1.9) * 0.08,
            0.92 + Math.sin(this.clockTime * 8.1 + i * 2.2) * 0.06
          );
        }
      }
    }

    // Animate 4 sculpted cabins (swaying ceiling lanterns, pulsing embers, nearest-2 active hearth lights)
    if (this.cabinsBundle) {
      const cabins = this.cabinsBundle.cabins;
      let nearestA = -1;
      let nearestB = -1;
      let distA = Infinity;
      let distB = Infinity;
      for (let i = 0; i < cabins.length; i++) {
        const spec = cabins[i].spec;
        const dSq = (spec.x - this.px) * (spec.x - this.px) + (spec.z - this.pz) * (spec.z - this.pz);
        if (dSq < distA) {
          distB = distA;
          nearestB = nearestA;
          distA = dSq;
          nearestA = i;
        } else if (dSq < distB) {
          distB = dSq;
          nearestB = i;
        }
      }
      for (let i = 0; i < cabins.length; i++) {
        const cb = cabins[i];
        const cdx = cb.spec.x - camX;
        const cdz = cb.spec.z - camZ;
        const nearCabin = cdx * cdx + cdz * cdz < 72 * 72;
        const flicker =
          0.86 +
          Math.sin(this.clockTime * 8.4 + cb.phase) * 0.09 +
          Math.cos(this.clockTime * 15.6 + cb.phase * 2.1) * 0.05;
        const active = i === nearestA || i === nearestB;
        cb.emberLight.intensity = active ? cb.baseEmberIntensity * flicker : 0;
        if (!nearCabin) continue;
        cb.ceilingLanternPivot.rotation.z = Math.sin(this.clockTime * 1.15 + cb.phase) * 0.065;
        cb.ceilingLanternPivot.rotation.x = Math.cos(this.clockTime * 0.85 + cb.phase * 1.3) * 0.032;
        const emMat = cb.emberMesh.material as THREE.MeshStandardMaterial;
        if (emMat && 'emissiveIntensity' in emMat) {
          emMat.emissiveIntensity = 1.65 * flicker;
        }
        for (let fi = 0; fi < cb.lampFlames.length; fi++) {
          cb.lampFlames[fi].update(
            this.clockTime,
            Math.sin(this.clockTime * 1.8 + cb.phase + fi * 1.5) * 0.12,
            Math.cos(this.clockTime * 1.4 + cb.phase) * 0.08,
            flicker
          );
        }
      }
    }

    // Pure-GPU toroidal dynamic rain volume (velocity stretch + Mie forward scatter)
    const cx = this.camera.position.x;
    const cy = this.camera.position.y;
    const cz = this.camera.position.z;
    _v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    _v3.set(this.skyWeather.ephemeris.sunDir.x, this.skyWeather.ephemeris.sunDir.y, this.skyWeather.ephemeris.sunDir.z);
    _v1.set(this.skyWeather.ephemeris.moonDir.x, this.skyWeather.ephemeris.moonDir.y, this.skyWeather.ephemeris.moonDir.z);
    _color.copy(this.hemiLight.color);

    // Gather closest real scene point lights (lanterns, braziers, chapel altar, car taillight)
    const cands = this._rainLightCandidates;
    cands.length = 0;
    for (let i = 0; i < this.virtualEmitters.length; i++) {
      const em = this.virtualEmitters[i];
      if (em.light.intensity <= 0.05) continue;
      const c = em.light.color;
      cands.push({
        x: em.worldX,
        y: em.worldY,
        z: em.worldZ,
        r: c.r,
        g: c.g,
        b: c.b,
        intensity: Math.min(8.5, em.light.intensity),
        range: Math.max(8, em.light.distance || 14),
      });
    }
    const fireLights = this.destructionSystem?.getActiveFireLights();
    if (fireLights) {
      for (let i = 0; i < fireLights.length; i++) {
        const fl = fireLights[i];
        if (fl.intensity <= 0.08) continue;
        cands.push({
          x: fl.position.x,
          y: fl.position.y,
          z: fl.position.z,
          r: fl.color.r,
          g: fl.color.g,
          b: fl.color.b,
          intensity: Math.min(7.5, fl.intensity * 0.9),
          range: Math.max(10, fl.distance || 18),
        });
      }
    }
    const topRainLights = selectTopRainLights(cands, cx, cy, cz, 8);

    this._flashDirScratch.copy(this.flashlightTarget.position).sub(this.flashlight.position);
    if (this._flashDirScratch.lengthSq() < 1e-4) {
      this._flashDirScratch.copy(_v2);
    } else {
      this._flashDirScratch.normalize();
    }

    const activeBeamOn = this.carState.occupied && this.carState.headlightsOn;
    this.dynamicRain.update({
      time: this.clockTime,
      dt,
      camPos: this.camera.position,
      camFwd: _v2,
      camQuat: this.camera.quaternion,
      windX: wVec.windX,
      windZ: wVec.windZ,
      gustTurbulence: wVec.gustTurbulence,
      playerVx: this.vx,
      playerVz: this.vz,
      rainIntensity: wVec.precipitation,
      flashlightOn: activeBeamOn,
      flashlightPos: this.flashlight.position,
      flashlightDir: this._flashDirScratch,
      flash,
      sunDir: _v3,
      moonDir: _v1,
      skyColor: _color,
      localLights: topRainLights,
      car: this.hypercar
        ? { x: this.carState.x, y: this.carState.y, z: this.carState.z, yaw: this.carState.yaw }
        : undefined,
    });

    // Floating dust / spore motes (100% GPU-animated via vertex shader — zero CPU loop or buffer upload!)
    const wu = this.skyWeather.surfaceUniforms;
    wu.uLightningFlash.value = flash;
    if (this.dustMat) {
      this.dustMat.uniforms.uTime.value = this.clockTime;
      this.dustMat.uniforms.uCamPos.value.copy(this.camera.position);
      this.dustMat.uniforms.uLightningFlash.value = flash;
    }

    // Volumetric terrain-hugging valley fog & wind-driven ground storm squalls (replaces old white pancake fog sheets)
    const fogCol =
      this.scene.fog instanceof THREE.FogExp2
        ? this.scene.fog.color
        : _color.setRGB(0.024, 0.036, 0.056);
    this.characterFogWake.update(
      dt,
      this.px,
      this.smoothGroundY,
      this.pz,
      this.vx,
      this.vz,
      this.crouching,
      wVec.windX,
      wVec.windZ
    );
    const charWakeSnap = this.characterFogWake.getSnapshot();
    this.volumetricAtmo.update({
      time: this.clockTime,
      dt,
      camPos: this.camera.position,
      fogTint: fogCol,
      fogDensity: wVec.fogDensity,
      rainIntensity: wVec.precipitation,
      windX: wVec.windX,
      windZ: wVec.windZ,
      gustTurbulence: wVec.gustTurbulence,
      flash,
      flashlightOn: activeBeamOn,
      flashlightPos: this.flashlight.position,
      flashlightDir: this._flashDirScratch,
      sunDir: _v3,
      moonDir: _v1,
      localLights: topRainLights,
      playerPos: this._playerPosScratch.set(this.px, this.smoothGroundY, this.pz),
    });
    if (this.postPipeline) {
      this.postPipeline.updateFog({
        time: this.clockTime,
        camera: this.camera,
        fogTint: fogCol,
        fogDensity: wVec.fogDensity,
        rainIntensity: wVec.precipitation,
        windX: wVec.windX,
        windZ: wVec.windZ,
        gustTurbulence: wVec.gustTurbulence,
        flash,
        flashlightOn: activeBeamOn,
        flashlightPos: this.flashlight.position,
        flashlightDir: this._flashDirScratch,
        sunDir: _v3,
        moonDir: _v1,
        localLights: topRainLights,
        characterWake: charWakeSnap,
      });
    }
    this.destructionSystem?.syncAtmosphere(fogCol, wVec.fogDensity, _v1);
    this.meteorSystem?.syncAtmosphere(fogCol, wVec.fogDensity, _v1);

    // Grounded realistic props sit still with physical weight (no arcade floating/spinning!)
  }

  private updateGameplay(dt: number): void {
    this.elapsedSec += dt;
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.6);
    this.trauma = Math.max(0, this.trauma - dt * 1.85);
    // Damped second-order spring physics for directional blast recoil + FOV pressure punch
    const sDt = Math.min(0.05, dt);
    this.shockPitchVel += (-78 * this.shockPitch - 10.5 * this.shockPitchVel) * sDt;
    this.shockPitch = Math.max(-0.22, Math.min(0.22, this.shockPitch + this.shockPitchVel * sDt));
    this.shockRollVel += (-72 * this.shockRoll - 9.8 * this.shockRollVel) * sDt;
    this.shockRoll = Math.max(-0.24, Math.min(0.24, this.shockRoll + this.shockRollVel * sDt));
    this.shockFovVel += (-62 * this.shockFov - 8.2 * this.shockFovVel) * sDt;
    this.shockFov = Math.max(-5.5, Math.min(14.0, this.shockFov + this.shockFovVel * sDt));
    this.shockWindTimer = Math.max(0, this.shockWindTimer - dt);
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hintMessage = null;
    }

    this.trapSlowTimer = Math.max(0, this.trapSlowTimer - dt);
    this.updateTraps();

    if (this.carState.occupied && this.hypercar) {
      this.updateVehicleGameplay(dt);
      return;
    }

    // 1. Combine Touch Look + Keyboard Look
    const sens = 0.0042 * this.settings.sensitivity;
    this.targetYaw -= this.touch.lookDeltaX * sens;
    this.targetPitch = Math.max(-1.15, Math.min(1.15, this.targetPitch - this.touch.lookDeltaY * sens));
    this.touch.lookDeltaX = 0;
    this.touch.lookDeltaY = 0;

    if (this.keysHeld.has('ArrowLeft')) this.targetYaw += dt * 1.9;
    if (this.keysHeld.has('ArrowRight')) this.targetYaw -= dt * 1.9;

    const lookDamp = 1 - Math.exp(-18 * dt);
    this.yaw += (this.targetYaw - this.yaw) * lookDamp;
    this.pitch += (this.targetPitch - this.pitch) * lookDamp;

    // 2. Movement vector (Touch Joystick + WASD fallback)
    let moveX = this.touch.moveX;
    let moveY = this.touch.moveY;
    if (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp')) moveY += 1;
    if (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown')) moveY -= 1;
    if (this.keysHeld.has('KeyD')) moveX += 1;
    if (this.keysHeld.has('KeyA')) moveX -= 1;

    const mag = Math.hypot(moveX, moveY);
    if (mag > 1) {
      moveX /= mag;
      moveY /= mag;
    }

    const wantsSprint = (this.touch.sprintHeld || this.keysHeld.has('ShiftLeft')) && mag > 0.25 && !this.crouching;
    this.sprinting = wantsSprint && this.stamina > 3;

    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - dt * 22);
    } else {
      const regen = mag > 0.15 ? 10 : 18;
      this.stamina = Math.min(100, this.stamina + dt * regen);
    }

    // Move speed calibrated for atmospheric open-world tension (with temporary trap slow penalty)
    const slowMult = this.trapSlowTimer > 0 ? 0.48 : 1.0;
    const baseSpeed = (this.crouching ? 2.55 : this.sprinting ? 6.8 : 4.25) * slowMult;
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const desiredVx = (fwdX * moveY + rightX * moveX) * baseSpeed;
    const desiredVz = (fwdZ * moveY + rightZ * moveX) * baseSpeed;
    const accel = 1 - Math.exp(-11 * dt);
    this.vx += (desiredVx - this.vx) * accel;
    this.vz += (desiredVz - this.vz) * accel;

    // Resolve sliding collisions in O(1) via spatial hash against static + streamed chunk obstacles + parked car
    const boundedPos = this.resolveWorldCircle(this.px + this.vx * dt, this.pz + this.vz * dt, PLAYER_RADIUS, true);
    const moved = Math.hypot(boundedPos.x - this.px, boundedPos.z - this.pz);
    this.px = boundedPos.x;
    this.pz = boundedPos.z;
    this.py = walkHeightAt(this.px, this.pz, this.py);
    this.smoothGroundY += (this.py - this.smoothGroundY) * (1 - Math.exp(-14 * dt));

    // Distance tracking (footstep FX updates at end of updateCameraRig with live camera/flashlight/flare state!)
    this.bobDist += moved;

    // 3. Flashlight removed on foot for GPU performance

    // 4. Generator activation hold
    const nearest = this.findNearestInteractable();
    if (
      nearest?.def.kind === 'generator' &&
      this.fusesCollected >= TOTAL_FUSES &&
      (this.touch.interactHeld || this.keysHeld.has('KeyE'))
    ) {
      this.generatorProgress = Math.min(1, this.generatorProgress + dt * 0.45);
      this.trauma = Math.max(this.trauma, 0.08 + this.generatorProgress * 0.16);
      if (this.generatorProgress >= 1) {
        this.generatorActive = true;
        this.phase = 'victory';
        document.body.dataset.state = 'gameover';
        this.audio.playVictory();
        this.emitHud();
        return;
      }
    } else {
      this.generatorProgress = Math.max(0, this.generatorProgress - dt * 0.5);
    }

    // 5. Peaceful exploration (enemies removed)
    this.threatLevel = 0;

    // 7. Follow shadow frustum with player position for razor-sharp shadows everywhere!
    this.moonLight.position.set(this.px - 28, 44, this.pz - 36);
    this.moonLight.target.position.set(this.px, this.smoothGroundY, this.pz);

    // 8. Camera rig & flashlight inertia
    this.updateCameraRig(dt);

    // 8b. Escalating meteor power & real-time destruction simulation
    const wVecNow = this.skyWeather.weather.vector;
    this.meteorSystem?.update(dt);
    this.singularitySystem?.update(dt, this.camera);
    const singTremor = this.singularitySystem?.getHudState().holdTremor ?? 0;
    if (singTremor > 0.01) {
      this.trauma = Math.min(0.45, Math.max(this.trauma, singTremor));
    }
    this.destructionSystem?.update(dt, wVecNow.windX, wVecNow.windZ, this.px, this.pz, true);

    // 9. Audio threat silent
    this.audio.setThreat(0);

    // 10. Throttled HUD snapshot update (<= 12Hz)
    this.hudThrottleTimer += dt;
    if (this.hudThrottleTimer >= 0.085) {
      this.hudThrottleTimer = 0;
      this.emitHud();
    }
  }

  private resolveWorldCircle(
    x: number,
    z: number,
    radius: number,
    includeParkedCar: boolean
  ): { x: number; z: number; collided: boolean } {
    const nearCols = this.worldManager
      ? this.worldManager.collision.queryColliders(x, z, radius + 7.5)
      : { circles: this.circles, obbs: this.obbs };
    const nextPos = resolveCollisions(x, z, radius, nearCols.circles, nearCols.obbs, PLAYABLE_RADIUS);
    const boundedPos = this.worldManager
      ? this.worldManager.collision.applyPerimeterConstraint(nextPos.x, nextPos.z)
      : { x: nextPos.x, z: nextPos.z, pushed: false };
    let cx = boundedPos.x;
    let cz = boundedPos.z;
    let collided = boundedPos.pushed || Math.hypot(nextPos.x - x, nextPos.z - z) > 0.002;
    if (includeParkedCar && this.hypercar && !this.carState.occupied) {
      const dx = cx - this.carState.x;
      const dz = cz - this.carState.z;
      const minDist = radius + CAR_DIMS.collisionRadius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDist * minDist) {
        const d = Math.max(0.001, Math.sqrt(dSq));
        cx = this.carState.x + (dx / d) * minDist;
        cz = this.carState.z + (dz / d) * minDist;
        collided = true;
      }
    }
    return { x: cx, z: cz, collided };
  }

  private syncHypercarVisuals(): void {
    if (!this.hypercar) return;
    this.hypercar.root.position.set(this.carState.x, this.carState.y, this.carState.z);
    this.hypercar.root.rotation.y = this.carState.yaw;
    this.hypercar.bodyTilt.rotation.set(this.carState.pitch, 0, this.carState.roll);
    this.hypercar.frontWheelL.rotation.y = this.carState.steerAngle;
    this.hypercar.frontWheelR.rotation.y = this.carState.steerAngle;
    for (const spin of this.hypercar.wheelSpins) {
      spin.rotation.x = this.carState.wheelSpin;
    }
    this.hypercar.setLights(this.carState.headlightsOn, this.carState.braking, this.carState.reversing);
    if (this.carTailLight) {
      this.carTailLight.intensity = this.carState.braking ? 8.2 : this.carState.reversing ? 4.4 : 2.0;
    }
  }

  private updateVehicleGameplay(dt: number): void {
    // Orbit camera drag while driving
    const sens = 0.0042 * this.settings.sensitivity;
    const isDragging = Math.abs(this.touch.lookDeltaX) > 0.01 || Math.abs(this.touch.lookDeltaY) > 0.01;
    this.carCamYawOffset -= this.touch.lookDeltaX * sens;
    this.carPitch = Math.max(-0.55, Math.min(0.18, this.carPitch - this.touch.lookDeltaY * sens));
    this.touch.lookDeltaX = 0;
    this.touch.lookDeltaY = 0;

    // Combine touch joystick + keyboard driving inputs
    let throttle = this.touch.moveY;
    let steer = this.touch.moveX;
    if (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp')) throttle += 1;
    if (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown')) throttle -= 1;
    if (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight')) steer += 1;
    if (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft')) steer -= 1;
    throttle = Math.max(-1, Math.min(1, throttle));
    steer = Math.max(-1, Math.min(1, steer));
    const handbrake = this.touch.sprintHeld || this.keysHeld.has('Space') || this.keysHeld.has('ShiftLeft');

    const res = stepCarPhysics(
      this.carState,
      { throttle, steer, handbrake },
      dt,
      (x, z) => walkHeightAt(x, z),
      (x, z, r) => this.resolveWorldCircle(x, z, r, false),
      (x, z, gy) => getWaterSurfaceAt(x, z, gy).depth
    );
    this.carSpeedKmh = res.speedKmh;

    // Gentle auto-recenter chase camera behind the car while moving forward
    if (!isDragging && Math.abs(this.carState.speed) > 1.2) {
      this.carCamYawOffset *= Math.exp(-3.2 * dt);
    }

    // Keep player coordinates synced with the car for chunk streaming, zone name, fog, compass & shadows
    const fwd = carForward(this.carState.yaw);
    this.px = this.carState.x;
    this.pz = this.carState.z;
    this.py = this.carState.y;
    this.smoothGroundY = this.carState.y;
    this.vx = fwd.x * this.carState.speed;
    this.vz = fwd.z * this.carState.speed;
    this.yaw = this.carState.yaw + Math.PI + this.carCamYawOffset;
    this.targetYaw = this.yaw;

    if (res.collided && res.speedKmh > 18) {
      this.trauma = Math.min(1, this.trauma + 0.16);
    }

    this.syncHypercarVisuals();

    // Update chase camera & repurposed Xenon headlights
    const speedFrac = Math.min(1, Math.abs(this.carState.speed) / CAR_DIMS.maxSpeed);
    const pivotX = this.carState.x;
    const pivotY = this.carState.y + 1.15;
    const pivotZ = this.carState.z;
    const framing = computeCameraFraming(this.camera.aspect);
    const targetDist = framing.vehicleBaseDist + speedFrac * 1.65;
    const cosP = Math.cos(this.carPitch);
    const dirX = -Math.sin(this.yaw) * cosP;
    const dirY = Math.sin(this.carPitch);
    const dirZ = -Math.cos(this.yaw) * cosP;
    const desX = pivotX - dirX * targetDist;
    const desY = pivotY - dirY * targetDist + 0.6;
    const desZ = pivotZ - dirZ * targetDist;
    const camCols = this.worldManager
      ? this.worldManager.collision.querySegmentColliders(pivotX, pivotZ, desX, desZ, 2.0)
      : { circles: this.circles, obbs: this.obbs };
    const hit = resolveCameraSpringArm(
      pivotX,
      pivotY,
      pivotZ,
      desX,
      desY,
      desZ,
      camCols.circles,
      camCols.obbs,
      0.45
    );
    const safeDist = Math.max(2.6, targetDist * hit.hitFraction);
    const distRate = safeDist < this.carCamDist ? 20 : 6.0;
    this.carCamDist += (safeDist - this.carCamDist) * (1 - Math.exp(-distRate * dt));

    const camX = pivotX - dirX * this.carCamDist;
    const camZ = pivotZ - dirZ * this.carCamDist;
    const camGroundY = walkHeightAt(camX, camZ);
    const camWater = getWaterSurfaceAt(camX, camZ, camGroundY);
    const minGroundY = camGroundY + 0.85;
    const minWaterY = camWater.inWater ? camWater.waterY + 0.55 : -Infinity;
    const pullLift = (1 - hit.hitFraction) * 0.42;
    const camY = Math.max(minGroundY, minWaterY, pivotY - dirY * this.carCamDist + 0.6 + pullLift);
    const shake = this.trauma * this.trauma;
    this.camera.position.set(camX, camY, camZ);
    this.skyWeather.surfaceUniforms.uCamFadeActive.value = 1.0;
    this.skyWeather.surfaceUniforms.uCamFadeTarget.value.set(
      this.carState.x,
      this.carState.y + 0.72,
      this.carState.z
    );
    this.skyWeather.surfaceUniforms.uCamFadeRadius.value = 2.15;
    const carWind = Math.min(1, this.shockWindTimer * 0.65);
    _euler.set(
      this.carPitch + this.shockPitch + (Math.random() - 0.5) * (0.04 * shake + 0.008 * carWind),
      this.yaw + (Math.random() - 0.5) * (0.04 * shake + 0.006 * carWind),
      this.shockRoll,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(_euler);

    const targetFov = computeAdaptiveVerticalFov(62 + speedFrac * 13 + this.shockFov, this.camera.aspect);
    if (Math.abs(this.camera.fov - targetFov) > 0.04) {
      const fovRate = Math.abs(this.shockFov) > 0.15 ? 18 : 6;
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-fovRate * dt));
      this.camera.updateProjectionMatrix();
    }

    // Enable vehicle Xenon headlight SpotLight only while driving with headlights on
    const hlOn = this.carState.headlightsOn;
    this.flashlight.visible = hlOn;
    this.flashlight.intensity = hlOn ? 65 : 0;
    this.flashlight.position.set(
      this.carState.x + fwd.x * 2.45,
      this.carState.y + 0.66,
      this.carState.z + fwd.z * 2.45
    );
    _v2.set(
      this.carState.x + fwd.x * 42,
      this.carState.y + 0.25,
      this.carState.z + fwd.z * 42
    );
    this.flashlightTarget.position.copy(_v2);
    _v3.set(fwd.x, -0.04, fwd.z).normalize();
    this.skyWeather.surfaceUniforms.uFlashPos.value.copy(this.flashlight.position);
    this.skyWeather.surfaceUniforms.uFlashDir.value.copy(_v3);
    this.skyWeather.surfaceUniforms.uFlashOn.value = hlOn ? 1.0 : 0.0;

    // Follow moon shadow frustum with the moving car
    this.moonLight.position.set(this.px - 28, 44, this.pz - 36);
    this.moonLight.target.position.set(this.px, this.smoothGroundY, this.pz);

    this.threatLevel = 0;
    this.audio.setThreat(0);

    this.hudThrottleTimer += dt;
    if (this.hudThrottleTimer >= 0.085) {
      this.hudThrottleTimer = 0;
      this.emitHud();
    }
  }

  private updateCameraRig(dt: number): void {
    const targetEye = this.crouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
    this.eyeHeight += (targetEye - this.eyeHeight) * (1 - Math.exp(-10 * dt));

    // Update full articulated third-person protagonist BEFORE placing camera
    const slopeEps = 0.35;
    const sx = (groundHeightAt(this.px - slopeEps, this.pz) - groundHeightAt(this.px + slopeEps, this.pz)) / (slopeEps * 2);
    const sz = (groundHeightAt(this.px, this.pz - slopeEps) - groundHeightAt(this.px, this.pz + slopeEps)) / (slopeEps * 2);

    updateProtagonistAnimation(this.playerRig, {
      vx: this.vx,
      vz: this.vz,
      yaw: this.yaw,
      pitch: this.pitch,
      crouching: this.crouching,
      sprinting: this.sprinting,
      bobDist: this.bobDist,
      time: this.clockTime,
      dt,
      hurtFlash: this.hurtFlash,
      slopeX: sx,
      slopeZ: sz,
      groundY: this.smoothGroundY,
      posX: this.px,
      posZ: this.pz,
      castCharge: this.meteorSystem?.getChargeHudState().castPoseCharge ?? 0,
      castRelease: this.meteorSystem?.getChargeHudState().castPoseRelease ?? 0,
      freeOrbit: true,
    });

    // Real-time boot-contact footprint decals, parallax depth, splashes & toe-off rooster-tail spray
    const struckSide = detectHeelStrike(
      this.prevGaitPhase,
      this.playerRig.gaitPhase,
      this.playerRig.strideDir,
      this.playerRig.moveBlend
    );
    const toeOffSide = detectToeOff(
      this.prevGaitPhase,
      this.playerRig.gaitPhase,
      this.playerRig.strideDir,
      this.playerRig.moveBlend
    );
    this.prevGaitPhase = this.playerRig.gaitPhase;

    if (struckSide && this.phase === 'playing') {
      const ankleNode = struckSide === 'left' ? this.playerRig.ankleL : this.playerRig.ankleR;
      ankleNode.updateWorldMatrix(true, false);
      ankleNode.getWorldPosition(_v1);
      const fwdX = -Math.sin(this.playerRig.bodyYaw);
      const fwdZ = -Math.cos(this.playerRig.bodyYaw);
      // Exact hiking boot sole center relative to ankle (matches buildBootGeometry in player.ts)
      const fx = _v1.x + fwdX * 0.038;
      const fz = _v1.z + fwdZ * 0.038;
      const surf = surfaceTypeAt(fx, fz);
      const pMask = puddleMaskAt(fx, fz);
      const footY = walkHeightAt(fx, fz);
      const nrm = surf === 'wood' ? { nx: 0, ny: 1, nz: 0 } : groundNormalAt(fx, fz);
      const res = advanceBootWetness(this.bootWetness, surf, pMask);
      this.bootWetness = res.next;

      const speed = Math.hypot(this.vx, this.vz);
      const moveDirX = speed > 0.05 ? this.vx / speed : fwdX;
      const moveDirZ = speed > 0.05 ? this.vz / speed : fwdZ;
      const stepEnergy = computeStepEnergy(this.sprinting, this.crouching, speed);

      this.audio.playFootstep(surf, this.sprinting, this.crouching);
      if (surf === 'puddle' || pMask > 0.16) {
        this.pushTerrainRipple(fx, fz, Math.min(1.5, res.splashStrength * (0.76 + stepEnergy * 0.44)));
      }
      if (surf !== 'wood' && surf !== 'stone' && res.kind !== 'none' && res.imprintAlpha > 0.05) {
        const sc = res.kind === 'puddle' ? 2 : res.kind === 'mud' ? 1 : 0;
        const maxAge = sc === 2 ? 16 : sc === 1 ? 44 : 36;
        const footYaw = this.playerRig.bodyYaw + (struckSide === 'left' ? 0.07 : -0.07);
        const smear = this.sprinting ? 0.35 : 0.08;
        this.stampTerrainFootprint(
          fx,
          fz,
          footYaw,
          struckSide,
          sc,
          Math.min(1.18, res.imprintAlpha * (0.9 + stepEnergy * 0.18)),
          smear,
          maxAge
        );
      }
      this.footstepFx?.triggerStep({
        x: fx,
        z: fz,
        groundY: footY,
        nx: nrm.nx,
        ny: nrm.ny,
        nz: nrm.nz,
        yaw: this.playerRig.bodyYaw,
        side: struckSide,
        moveDirX,
        moveDirZ,
        stepEnergy,
        surface: surf,
        puddleMask: pMask,
        kind: res.kind,
        imprintAlpha: res.imprintAlpha,
        splashStrength: res.splashStrength,
      });
    }

    if (toeOffSide && this.phase === 'playing') {
      const ankleNode = toeOffSide === 'left' ? this.playerRig.ankleL : this.playerRig.ankleR;
      ankleNode.updateWorldMatrix(true, false);
      ankleNode.getWorldPosition(_v1);
      const fwdX = -Math.sin(this.playerRig.bodyYaw);
      const fwdZ = -Math.cos(this.playerRig.bodyYaw);
      const speed = Math.hypot(this.vx, this.vz);
      const moveDirX = speed > 0.05 ? this.vx / speed : fwdX;
      const moveDirZ = speed > 0.05 ? this.vz / speed : fwdZ;
      const surf = surfaceTypeAt(_v1.x, _v1.z);
      const pMask = puddleMaskAt(_v1.x, _v1.z);
      const energy = computeStepEnergy(this.sprinting, this.crouching, speed);
      if (surf === 'puddle' || pMask > 0.24) {
        this.pushTerrainRipple(_v1.x, _v1.z, Math.min(1.0, (0.38 + pMask * 0.36) * energy));
      }
      this.footstepFx?.triggerToeOff({
        x: _v1.x,
        z: _v1.z,
        groundY: walkHeightAt(_v1.x, _v1.z),
        moveDirX,
        moveDirZ,
        stepEnergy: energy,
        surface: surf,
        puddleMask: pMask,
        waterCarry: this.bootWetness.water,
        mudCarry: this.bootWetness.mud,
      });
    }

    // Over-the-shoulder survival horror camera geometry (responsive on portrait & ultrawide landscape phones)
    const framing = computeCameraFraming(this.camera.aspect);
    const shoulderOffset = framing.shoulderOffset;
    const baseDist = framing.onFootBaseDist;
    const targetDist =
      baseDist + (this.sprinting ? 0.48 : 0) - (this.crouching ? 0.42 : 0);

    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const pivotX = this.px + rightX * shoulderOffset;
    const pivotY = this.smoothGroundY + 1.24 + (this.eyeHeight - CROUCH_EYE_HEIGHT) * 0.56;
    const pivotZ = this.pz + rightZ * shoulderOffset;

    const pitchClamped = Math.max(-0.78, Math.min(0.75, this.pitch));
    const cosP = Math.cos(pitchClamped);
    const dirX = -Math.sin(this.yaw) * cosP;
    const dirY = Math.sin(pitchClamped);
    const dirZ = -Math.cos(this.yaw) * cosP;

    // Collision-safe spring-arm raycast against trees, walls, pillars, boulders & terrain!
    const desX = pivotX - dirX * targetDist;
    const desY = pivotY - dirY * targetDist + 0.16;
    const desZ = pivotZ - dirZ * targetDist;
    const camCols = this.worldManager
      ? this.worldManager.collision.querySegmentColliders(pivotX, pivotZ, desX, desZ, 1.6)
      : { circles: this.circles, obbs: this.obbs };
    const hit = resolveCameraSpringArm(
      pivotX,
      pivotY,
      pivotZ,
      desX,
      desY,
      desZ,
      camCols.circles,
      camCols.obbs,
      0.34
    );
    const safeDist = targetDist * hit.hitFraction;
    const distRate = safeDist < this.camCurDist ? 22 : 6.5; // pull in instantly, glide back out smoothly
    this.camCurDist += (safeDist - this.camCurDist) * (1 - Math.exp(-distRate * dt));

    const speedRatio = Math.min(1, Math.hypot(this.vx, this.vz) / 6.2);
    // Gentle gait-phase-synced camera breathing (prevents fighting with 3rd-person character bounce)
    const bobAmp = this.crouching ? 0.004 : this.sprinting ? 0.015 : 0.007;
    const bobY = Math.sin(this.playerRig.gaitPhase * 2) * bobAmp * speedRatio;
    const bobX = Math.cos(this.playerRig.gaitPhase) * bobAmp * 0.35 * speedRatio;

    const shake = this.trauma * this.trauma;
    const shakeX = (Math.random() - 0.5) * 0.12 * shake;
    const shakeY = (Math.random() - 0.5) * 0.12 * shake;
    const shakeRoll = (Math.random() - 0.5) * 0.045 * shake;

    const camX = pivotX - dirX * this.camCurDist + rightX * bobX;
    const camZ = pivotZ - dirZ * this.camCurDist + rightZ * bobX;
    const camGroundY = walkHeightAt(camX, camZ);
    const camWater = getWaterSurfaceAt(camX, camZ, camGroundY);
    const minGroundY = camGroundY + 0.45;
    const minWaterY = camWater.inWater ? camWater.waterY + 0.45 : -Infinity;
    const pullLift = (1 - hit.hitFraction) * 0.25;
    const camY = Math.max(minGroundY, minWaterY, pivotY - dirY * this.camCurDist + 0.16 + bobY + pullLift);

    this.camera.position.set(camX, camY, camZ);
    this.skyWeather.surfaceUniforms.uCamFadeActive.value = 1.0;
    this.skyWeather.surfaceUniforms.uCamFadeTarget.value.set(
      this.px,
      this.smoothGroundY + 1.15,
      this.pz
    );
    this.skyWeather.surfaceUniforms.uCamFadeRadius.value = 1.25;
    const footWind = Math.min(1, this.shockWindTimer * 0.72);
    const windBuffetX = (Math.random() - 0.5) * 0.011 * footWind;
    const windBuffetY = (Math.random() - 0.5) * 0.014 * footWind;
    _euler.set(pitchClamped + this.shockPitch + shakeY + windBuffetY, this.yaw + shakeX + windBuffetX, this.shockRoll + shakeRoll, 'YXZ');
    this.camera.quaternion.setFromEuler(_euler);

    // Sprint / crouch dynamic FOV kick + supersonic blast punch + singularity tele-lens pull
    const baseTargetFov = this.sprinting ? 69 : this.crouching ? 58 : 62;
    const singPull = this.singularitySystem?.getHudState().fovPullDeg ?? 0;
    const targetFov = computeAdaptiveVerticalFov(baseTargetFov + this.shockFov + singPull, this.camera.aspect);
    if (Math.abs(this.camera.fov - targetFov) > 0.04) {
      const fovRate = Math.abs(this.shockFov) > 0.15 ? 18 : 8;
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-fovRate * dt));
      this.camera.updateProjectionMatrix();
    }

    // Player flashlight removed on foot for performance
    this.flashlight.visible = false;
    this.flashlight.intensity = 0;
    this.skyWeather.surfaceUniforms.uFlashOn.value = 0.0;
    _v3.set(dirX, dirY, dirZ);
    this.footstepFx?.update(
      dt,
      {
        camPos: this.camera.position,
        camQuat: this.camera.quaternion,
        flashPos: this.flashlight.position,
        flashDir: _v3,
        flashOn: false,
        time: this.clockTime,
      },
      groundHeightAt
    );
  }

  private updateTraps(): void {
    const res = evaluateTrapProximity(this.px, this.pz, this.trapStates, 14.0);
    this.nearestDisarmableTrap = this.carState.occupied ? null : res.nearestDisarmable;

    if (res.newlyDiscovered.length > 0 && !this.carState.occupied) {
      const first = res.newlyDiscovered[0];
      if (this.trapStates[first.id]?.status === 'armed') {
        this.showHint(`Atención: ${first.hintES.toLowerCase()} cerca`, 2.6);
      }
    }

    for (const def of res.triggered) {
      if (!springTrap(this.trapStates, def.id)) continue;
      this.worldManager?.traps.trapHandles.get(def.id)?.setVisualState('sprung');
      this.audio.playTrapSnap();
      if (this.carState.occupied) {
        this.trauma = Math.min(1, this.trauma + 0.18);
        this.showHint(`Has aplastado una ${def.hintES.toLowerCase()}`, 2.2);
      } else {
        this.trapSlowTimer = Math.max(this.trapSlowTimer, def.slowDuration);
        this.applyPlayerDamage(def.damage, 0, 0);
        this.showHint(`¡${def.hintES}! Movimiento reducido`, 3.4);
      }
    }
  }

  private applyPlayerDamage(dmg: number, nx: number, nz: number): void {
    this.health = Math.max(0, this.health - dmg);
    this.damageTaken += dmg;
    this.invulnTimer = 1.45;
    this.hitstopTimer = 0.055; // Weight-scaled heavy impact hitstop!
    this.hurtFlash = 1.0;
    this.trauma = Math.min(1, this.trauma + 0.85);
    // Physical knockback impulse
    this.vx += nx * 7.8;
    this.vz += nz * 7.8;
    this.audio.playDamage();

    if (this.health <= 0) {
      this.phase = 'gameover';
      document.body.dataset.state = 'gameover';
      this.audio.setPaused(true);
    }
    this.emitHud();
  }

  private emitHud(): void {
    const nearest = this.findNearestInteractable();
    let prompt: InteractionPrompt | null = null;
    if (nearest) {
      prompt = {
        id: nearest.def.id,
        kind: nearest.def.kind,
        label: nearest.def.label,
        actionText:
          nearest.def.kind === 'generator'
            ? this.fusesCollected >= TOTAL_FUSES
              ? 'Mantén para encender'
              : `Faltan ${TOTAL_FUSES - this.fusesCollected} fusibles`
            : nearest.def.kind === 'note'
              ? 'Leer'
              : 'Recoger',
        progress: nearest.def.kind === 'generator' ? this.generatorProgress : 0,
      };
    } else if (this.isNearParkedCar()) {
      prompt = {
        id: 'rosso-magma',
        kind: 'vehicle',
        label: 'Rosso Magma',
        actionText: 'Subir',
        progress: 0,
      };
    } else if (this.nearestDisarmableTrap && !this.carState.occupied) {
      prompt = {
        id: this.nearestDisarmableTrap.id,
        kind: 'trap',
        label: this.nearestDisarmableTrap.hintES,
        actionText: 'Desarmar',
        progress: 0,
      };
    }

    const defs = this._interactableDefsCache;
    defs.length = this.interactableRefs.length;
    for (let i = 0; i < this.interactableRefs.length; i++) {
      defs[i] = this.interactableRefs[i].def;
    }
    const coreDefs = defs.filter((d) => d.kind === 'fuse' || d.kind === 'generator' || d.kind === 'battery');
    const compassTargets = buildCompassTargets(
      this.px,
      this.pz,
      this.yaw,
      coreDefs,
      this.fusesCollected
    );

    const storyProgress = evaluateStoryProgress(
      this.collectedRelicIds,
      this.collectedNoteIds,
      this.fusesCollected,
      TOTAL_FUSES
    );
    const yawHeadingDeg = ((-this.yaw * 180) / Math.PI + 360) % 360;
    for (const id of storyProgress.activeCompassIds) {
      const ref = this.interactableRefs.find((r) => r.def.id === id && !r.def.collected);
      if (!ref) continue;
      const dx = ref.def.x - this.px;
      const dz = ref.def.z - this.pz;
      compassTargets.push({
        id: ref.def.id,
        kind: ref.def.kind === 'note' ? 'note' : 'relic',
        bearingDeg: normalizeAngleDeg(bearingDeg(this.px, this.pz, ref.def.x, ref.def.z) - yawHeadingDeg),
        distance: Math.hypot(dx, dz),
      });
    }

    const snapshot: HudSnapshot = {
      phase: this.phase,
      health: Math.round(this.health),
      maxHealth: this.maxHealth,
      stamina: Math.round(this.stamina),
      battery: Math.round(this.battery),
      flashlightOn: this.carState.occupied ? this.carState.headlightsOn : false,
      crouching: this.crouching,
      sprinting: this.sprinting,
      fuses: this.fusesCollected,
      totalFuses: TOTAL_FUSES,
      yawDeg: Math.round(yawHeadingDeg),
      threatLevel: this.threatLevel,
      hurtFlash: this.hurtFlash,
      generatorActive: this.generatorActive,
      generatorProgress: this.generatorProgress,
      elapsedSec: this.elapsedSec,
      prompt,
      compassTargets,
      zoneName: getZoneName(this.px, this.pz),
      stats: {
        elapsedSec: this.elapsedSec,
        fusesCollected: this.fusesCollected,
        totalFuses: TOTAL_FUSES,
        healthLeft: Math.round(this.health),
        damageTaken: Math.round(this.damageTaken),
        relicsFound: storyProgress.relicsFound,
        relicsTotal: storyProgress.relicsTotal,
        notesFound: storyProgress.notesFound,
        notesTotal: storyProgress.notesTotal,
        trueEnding: storyProgress.trueEndingReady,
      },
      hintMessage: this.hintMessage,
      inVehicle: this.carState.occupied,
      vehicleSpeedKmh: this.carSpeedKmh,
      story: {
        act: storyProgress.act,
        chapterTitle: storyProgress.chapterTitle,
        objectiveText: storyProgress.objectiveText,
        relicsFound: storyProgress.relicsFound,
        relicsTotal: storyProgress.relicsTotal,
        notesFound: storyProgress.notesFound,
        notesTotal: storyProgress.notesTotal,
        trueEndingReady: storyProgress.trueEndingReady,
        collectedRelicIds: Array.from(this.collectedRelicIds),
        collectedNoteIds: Array.from(this.collectedNoteIds),
      },
      latestNoteId: this.latestNoteId,
      px: this.px,
      py: this.py,
      pz: this.pz,
      biomeLabel: BIOME_LABELS_ES[sampleTerrain(this.px, this.pz).biomes.dominant],
      nearestTrailDist: getNearestTrailDist(this.px, this.pz),
      worldSeed: getWorldSeed(),
      discoveredTrapIds: Object.entries(this.trapStates)
        .filter(([, st]) => st.discovered)
        .map(([id]) => id),
      sprungTrapIds: Object.entries(this.trapStates)
        .filter(([, st]) => st.status !== 'armed')
        .map(([id]) => id),
      trailHistory: this.trailHistory,
      meteorActive: this.meteorSystem?.getChargeHudState().active ?? false,
      meteorCharge: this.meteorSystem?.getChargeHudState().charge ?? 0,
      meteorTier: this.meteorSystem?.getChargeHudState().tier ?? 0,
      meteorTierLabel: this.meteorSystem?.getChargeHudState().tierLabel ?? '',
      meteorCooldown: this.meteorSystem?.getChargeHudState().cooldownRatio ?? 0,
      singularityActive: this.singularitySystem?.getHudState().active ?? false,
      singularityCharge: this.singularitySystem?.getHudState().charge ?? 0,
      singularityPhase: this.singularitySystem?.getHudState().phase ?? 0,
      singularityLabel: this.singularitySystem?.getHudState().phaseLabel ?? '',
      singularityCooldown: this.singularitySystem?.getHudState().cooldownRatio ?? 0,
      singularityMass: this.singularitySystem?.getHudState().capturedMass ?? 0,
    };

    // Expose live test state on body data attributes for verification
    document.body.dataset.health = String(snapshot.health);
    document.body.dataset.fuses = String(snapshot.fuses);
    document.body.dataset.px = this.px.toFixed(1);
    document.body.dataset.pz = this.pz.toFixed(1);
    document.body.dataset.flashlight = this.carState.occupied && this.carState.headlightsOn ? 'on' : 'off';

    this.onHudUpdate(snapshot);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleBlur);
    window.removeEventListener('resize', this.scheduleResize);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    window.visualViewport?.removeEventListener('resize', this.scheduleResize);
    if (this.resizeRafId) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = 0;
    }
    if (this.orientationTimerId) {
      window.clearTimeout(this.orientationTimerId);
      this.orientationTimerId = 0;
    }
    this.resizeObserver.disconnect();
    if (window.__UMBRA_SKY__) {
      delete window.__UMBRA_SKY__;
    }
    if (window.__UMBRA_CAR__) {
      delete window.__UMBRA_CAR__;
    }
    if (window.__UMBRA_CATACLYSM__) {
      delete window.__UMBRA_CATACLYSM__;
    }
    this.audio.dispose();
    this.skyWeather?.dispose();
    this.dynamicRain?.dispose();
    this.volumetricAtmo?.dispose();
    this.lightningBolts?.dispose();
    this.meteorSystem?.dispose();
    this.singularitySystem?.dispose();
    this.destructionSystem?.dispose();
    this.cemeteryBundle?.dispose();
    this.cabinsBundle?.dispose();
    for (const b of this.staticBatches) b.dispose();
    this.staticBatches.length = 0;
    this.worldManager?.dispose();
    for (const l of this.lanterns) l.flameHandle.dispose();
    for (const cf of this.chapelFlames) cf.dispose();
    this.dustPoints?.geometry.dispose();
    this.dustMat?.dispose();
    this.moonLight?.shadow.map?.dispose();
    this.flashlight?.shadow.map?.dispose();
    this.footstepFx?.dispose();
    this.playerRig?.dispose();
    this.hypercar?.dispose();
    if (this.storyAssets) {
      for (const d of this.storyAssets.disposables) d.dispose();
      this.storyAssets = null;
    }
    this.textures?.dispose();
    this.materials?.dispose();
    disposeSharedNoiseTexture();
    this.postPipeline?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private registerVirtualEmitter(
    light: THREE.PointLight,
    anchor: THREE.Object3D | null,
    priorityBoost = 1
  ): void {
    const idx = this.virtualEmitters.length;
    this.virtualEmitters.push({
      light,
      anchor,
      localOffset: light.position.clone(),
      worldX: light.position.x,
      worldY: light.position.y,
      worldZ: light.position.z,
      priorityBoost,
      score: 0,
    });
    this._emitterOrder.push(idx);
  }

  private detachLightsToPool(root: THREE.Object3D, priorityBoost = 1): void {
    root.updateMatrixWorld(true);
    const found: THREE.PointLight[] = [];
    root.traverse((obj) => {
      if ((obj as THREE.PointLight).isPointLight) {
        found.push(obj as THREE.PointLight);
      }
    });
    for (const pl of found) {
      pl.getWorldPosition(_v1);
      pl.parent?.remove(pl);
      pl.position.copy(_v1);
      this.registerVirtualEmitter(pl, null, priorityBoost);
    }
  }

  private updateDynamicLightPool(): void {
    const emitters = this.virtualEmitters;
    const order = this._emitterOrder;
    const n = emitters.length;
    for (let i = 0; i < n; i++) {
      const e = emitters[i];
      order[i] = i;
      const intensity = e.light.intensity;
      if (intensity <= 0.01) {
        e.score = 0;
        continue;
      }
      if (e.anchor) {
        e.anchor.updateWorldMatrix(true, false);
        _v1.copy(e.localOffset).applyMatrix4(e.anchor.matrixWorld);
        e.worldX = _v1.x;
        e.worldY = _v1.y;
        e.worldZ = _v1.z;
      }
      const dx = e.worldX - this.px;
      const dy = e.worldY - this.py;
      const dz = e.worldZ - this.pz;
      const dSq = dx * dx + dy * dy + dz * dz;
      const range = e.light.distance || 16;
      const maxD = range + 28;
      if (dSq > maxD * maxD) {
        e.score = 0;
        continue;
      }
      e.score = (intensity * e.priorityBoost) / (1 + dSq / (range * range * 0.65));
    }

    // Partial selection sort for top MAX_ENGINE_DYNAMIC_LIGHTS slots (zero allocations)
    const poolSize = this.dynamicLightPool.length;
    for (let s = 0; s < poolSize && s < n; s++) {
      let bestPos = s;
      let bestScore = emitters[order[s]].score;
      for (let j = s + 1; j < n; j++) {
        const sc = emitters[order[j]].score;
        if (sc > bestScore) {
          bestScore = sc;
          bestPos = j;
        }
      }
      if (bestPos !== s) {
        const tmp = order[s];
        order[s] = order[bestPos];
        order[bestPos] = tmp;
      }
      const pl = this.dynamicLightPool[s];
      if (bestScore > 0) {
        const src = emitters[order[s]];
        pl.position.set(src.worldX, src.worldY, src.worldZ);
        pl.color.copy(src.light.color);
        pl.intensity = src.light.intensity;
        pl.distance = src.light.distance;
        pl.decay = src.light.decay;
      } else {
        pl.intensity = 0;
      }
    }
  }
}

// Keep unused scratch vectors referenced cleanly
void _v3;
void _up;
