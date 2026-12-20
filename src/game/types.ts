export type GamePhase = 'title' | 'playing' | 'paused' | 'victory' | 'gameover';

export type GraphicsQuality = 'high' | 'balanced';

export type SurfaceType = 'gravel' | 'puddle' | 'wood' | 'stone' | 'moss' | 'grass' | 'mud' | 'water_shallow' | 'leaves';

export type InteractableKind = 'fuse' | 'battery' | 'generator' | 'vehicle' | 'relic' | 'note' | 'trap';

export type EnemyArchetype = 'stalker' | 'hound' | 'sentinel';

export interface CircleCollider {
  x: number;
  z: number;
  r: number;
  kind?: 'tree' | 'rock' | 'pillar' | 'well' | 'barrel' | 'cliff' | 'prop';
}

export interface ObbCollider {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  rotY: number;
  kind?: 'wall' | 'fence' | 'cabin' | 'altar' | 'generator';
}

export interface PropPlacement {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  tint: number;
}

export interface InteractableDef {
  id: string;
  kind: InteractableKind;
  label: string;
  x: number;
  z: number;
  yOffset: number;
  collected: boolean;
}

export interface CompassTarget {
  id: string;
  kind: 'fuse' | 'generator' | 'relic' | 'note' | 'waypoint';
  bearingDeg: number; // Relative to player forward (-180..180)
  distance: number;
}

export interface InteractionPrompt {
  id: string;
  kind: InteractableKind;
  label: string;
  actionText: string;
  progress: number; // 0..1 when holding/activating
}

export interface RunStats {
  elapsedSec: number;
  fusesCollected: number;
  totalFuses: number;
  healthLeft: number;
  damageTaken: number;
  relicsFound?: number;
  relicsTotal?: number;
  notesFound?: number;
  notesTotal?: number;
  trueEnding?: boolean;
}

export interface StoryHudState {
  act: 1 | 2 | 3 | 4;
  chapterTitle: string;
  objectiveText: string;
  relicsFound: number;
  relicsTotal: number;
  notesFound: number;
  notesTotal: number;
  trueEndingReady: boolean;
  collectedRelicIds: string[];
  collectedNoteIds: string[];
}

export interface HudSnapshot {
  phase: GamePhase;
  health: number;
  maxHealth: number;
  stamina: number; // 0..100
  battery: number; // 0..100
  flashlightOn: boolean;
  crouching: boolean;
  sprinting: boolean;
  fuses: number;
  totalFuses: number;
  yawDeg: number; // 0 = North (-Z), 90 = East (+X)
  threatLevel: number; // 0..1
  hurtFlash: number; // 0..1
  generatorActive: boolean;
  generatorProgress: number; // 0..1
  elapsedSec: number;
  prompt: InteractionPrompt | null;
  compassTargets: CompassTarget[];
  zoneName: string;
  stats: RunStats;
  hintMessage: string | null;
  inVehicle?: boolean;
  vehicleSpeedKmh?: number;
  story?: StoryHudState;
  latestNoteId?: string | null;
  // Localization & cartography telemetry
  px?: number;
  py?: number;
  pz?: number;
  biomeLabel?: string;
  nearestTrailDist?: number;
  worldSeed?: number;
  discoveredTrapIds?: string[];
  sprungTrapIds?: string[];
  trailHistory?: Array<{ x: number; z: number }>;
  meteorActive?: boolean;
  meteorCharge?: number; // 0..1
  meteorTier?: number; // 0..5
  meteorTierLabel?: string;
  meteorCooldown?: number; // 0..1
  singularityActive?: boolean;
  singularityCharge?: number; // 0..1
  singularityPhase?: number; // 0..3
  singularityLabel?: string;
  singularityCooldown?: number; // 0..1
  singularityMass?: number;
}

export interface TouchInputState {
  moveX: number; // -1..1 (right positive)
  moveY: number; // -1..1 (forward positive)
  lookDeltaX: number;
  lookDeltaY: number;
  sprintHeld: boolean;
  crouchHeld: boolean;
  interactHeld: boolean;
}

export interface GameSettings {
  sensitivity: number; // 0.4..2.0
  muted: boolean;
  quality: GraphicsQuality;
}

export type WeatherStateName =
  | 'clear'
  | 'partlyCloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'heavyRain'
  | 'thunderstorm';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface RgbLinear {
  r: number;
  g: number;
  b: number;
}

export interface WeatherVector {
  cloudCoverage: number; // 0..1
  cloudType: number; // 0 = stratus, 0.5 = cumulus, 1.0 = cumulonimbus
  precipitation: number; // 0..1
  windX: number; // m/s east-west
  windZ: number; // m/s north-south
  gustTurbulence: number; // 0..1
  fogDensity: number; // 0..1 multiplier scale
  humidity: number; // 0..1
  turbidity: number; // atmospheric Linke/aerosol turbidity (1.8..6.0)
  ozone: number; // ozone absorption multiplier (0.6..1.6)
  lightningCharge: number; // 0..1
  wetness: number; // 0..1 asymmetric hysteresis
}

export interface EphemerisState {
  normalizedTime: number; // 0..1 across 1200.0 s (0 = 00:00, 0.5 = 12:00)
  solarHour: number; // 0..24
  sunElevationRad: number;
  sunAzimuthRad: number;
  sunDir: Vec3Like;
  sunColor: RgbLinear; // Planckian attenuated by optical depth
  sunIlluminance: number; // normalized physical scale
  moonElevationRad: number;
  moonAzimuthRad: number;
  moonDir: Vec3Like;
  moonPhaseAngleRad: number; // 0 = full, PI = new (elongation from anti-sun)
  moonIllumination: number; // 0..1 visible lit fraction
  moonColor: RgbLinear;
  moonIlluminance: number;
  lstRad: number; // Local Sidereal Time for star vault rotation
  dayFactor: number; // 0 = deep night, 1 = full day
  twilightFactor: number; // 1 around civil/nautical twilight
}

export interface SkyWeatherSnapshot {
  time: number;
  solarHour: number;
  timeScale: number;
  paused: boolean;
  weather: WeatherStateName;
  targetWeather: WeatherStateName;
  sunElevationDeg: number;
  moonElevationDeg: number;
  moonIllumination: number;
  cloudCoverage: number;
  cloudType: number;
  precipitation: number;
  wetness: number;
  fogDensity: number;
  humidity: number;
  turbidity: number;
  windX: number;
  windZ: number;
  gustTurbulence: number;
  lightningFlash: number;
  sunCloudOcclusion: number;
  exposureEv: number;
}

export interface UmbraSkyApi {
  setTime: (t01: number) => void;
  getTime: () => number;
  setTimeScale: (scale: number) => void;
  setWeather: (state: WeatherStateName, instant?: boolean) => void;
  triggerLightning: () => void;
  setPaused: (paused: boolean) => void;
  getState: () => SkyWeatherSnapshot;
}

export interface UmbraCarApi {
  toggle: () => boolean;
  getState: () => {
    occupied: boolean;
    x: number;
    y: number;
    z: number;
    yaw: number;
    speedKmh: number;
    headlightsOn: boolean;
  };
}

import type { UmbraWorldApi } from './world/WorldManager';

declare global {
  interface Window {
    __UMBRA_SKY__?: UmbraSkyApi;
    __UMBRA_WORLD__?: UmbraWorldApi;
    __UMBRA_CAR__?: UmbraCarApi;
    __UMBRA_CATACLYSM__?: {
      trigger: (tier?: 1 | 2 | 3 | 4 | 5) => void;
      tap: () => void;
      getStats: () => {
        craters: number;
        treesDestroyed: number;
        buildingsDestroyed: number;
        activeFires: number;
        activeMeteors: number;
        activeExplosions: number;
        charge: number;
        tier: number;
      };
      step?: (dtSec: number) => void;
      reset: () => void;
    };
    __UMBRA_SINGULARITY__?: {
      hold: () => void;
      release: () => void;
      tap: () => void;
      getStats: () => {
        active: boolean;
        phase: number;
        charge: number;
        capturedMass: number;
        cooldownRatio: number;
      };
    };
  }
}

