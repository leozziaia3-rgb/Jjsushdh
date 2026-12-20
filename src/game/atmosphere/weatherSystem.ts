import type { WeatherStateName, WeatherVector } from '../types';
import { clamp01 } from './ephemeris';

export const WEATHER_STATES: readonly WeatherStateName[] = [
  'clear',
  'partlyCloudy',
  'overcast',
  'fog',
  'drizzle',
  'heavyRain',
  'thunderstorm',
];

export interface WeatherPreset {
  cloudCoverage: number;
  cloudType: number; // 0 = stratus, 0.5 = cumulus, 1 = cumulonimbus
  precipitation: number;
  windX: number;
  windZ: number;
  gustTurbulence: number;
  fogDensity: number;
  humidity: number;
  turbidity: number;
  ozone: number;
  lightningCharge: number;
  minHoldSec: number;
  maxHoldSec: number;
  responseRate: number; // 1/s damping speed
}

/**
 * Calibrated for dense temperate/boreal horror forest ("Umbra"):
 * high natural humidity, rich turbidity, atmospheric contrast without tropical flatness.
 */
export const WEATHER_PRESETS: Readonly<Record<WeatherStateName, WeatherPreset>> = {
  clear: {
    cloudCoverage: 0.14,
    cloudType: 0.32,
    precipitation: 0.0,
    windX: -1.1,
    windZ: -0.6,
    gustTurbulence: 0.12,
    fogDensity: 0.28,
    humidity: 0.44,
    turbidity: 2.15,
    ozone: 1.08,
    lightningCharge: 0.0,
    minHoldSec: 42,
    maxHoldSec: 78,
    responseRate: 0.22,
  },
  partlyCloudy: {
    cloudCoverage: 0.42,
    cloudType: 0.48,
    precipitation: 0.0,
    windX: -2.4,
    windZ: -1.2,
    gustTurbulence: 0.26,
    fogDensity: 0.38,
    humidity: 0.58,
    turbidity: 2.55,
    ozone: 1.05,
    lightningCharge: 0.0,
    minHoldSec: 40,
    maxHoldSec: 76,
    responseRate: 0.24,
  },
  overcast: {
    cloudCoverage: 0.78,
    cloudType: 0.28,
    precipitation: 0.0,
    windX: -3.2,
    windZ: -1.8,
    gustTurbulence: 0.36,
    fogDensity: 0.52,
    humidity: 0.74,
    turbidity: 3.25,
    ozone: 1.02,
    lightningCharge: 0.06,
    minHoldSec: 38,
    maxHoldSec: 70,
    responseRate: 0.26,
  },
  fog: {
    cloudCoverage: 0.58,
    cloudType: 0.14,
    precipitation: 0.0,
    windX: -0.7,
    windZ: -0.4,
    gustTurbulence: 0.08,
    fogDensity: 1.0,
    humidity: 0.94,
    turbidity: 4.75,
    ozone: 1.0,
    lightningCharge: 0.0,
    minHoldSec: 40,
    maxHoldSec: 74,
    responseRate: 0.20,
  },
  drizzle: {
    cloudCoverage: 0.74,
    cloudType: 0.35,
    precipitation: 0.30,
    windX: -3.6,
    windZ: -2.1,
    gustTurbulence: 0.40,
    fogDensity: 0.60,
    humidity: 0.88,
    turbidity: 3.60,
    ozone: 1.0,
    lightningCharge: 0.10,
    minHoldSec: 32,
    maxHoldSec: 60,
    responseRate: 0.28,
  },
  heavyRain: {
    cloudCoverage: 0.90,
    cloudType: 0.72,
    precipitation: 0.76,
    windX: -6.0,
    windZ: -3.2,
    gustTurbulence: 0.68,
    fogDensity: 0.52,
    humidity: 0.94,
    turbidity: 3.90,
    ozone: 0.98,
    lightningCharge: 0.42,
    minHoldSec: 28,
    maxHoldSec: 52,
    responseRate: 0.30,
  },
  thunderstorm: {
    cloudCoverage: 0.96,
    cloudType: 0.96,
    precipitation: 1.0,
    windX: -8.2,
    windZ: -4.5,
    gustTurbulence: 0.92,
    fogDensity: 0.58,
    humidity: 0.96,
    turbidity: 4.10,
    ozone: 1.15,
    lightningCharge: 1.0,
    minHoldSec: 28,
    maxHoldSec: 50,
    responseRate: 0.34,
  },
};

const TRANSITION_WEIGHTS: Readonly<Record<WeatherStateName, ReadonlyArray<[WeatherStateName, number]>>> = {
  clear: [
    ['partlyCloudy', 0.58],
    ['fog', 0.30],
    ['overcast', 0.12],
  ],
  partlyCloudy: [
    ['clear', 0.36],
    ['overcast', 0.34],
    ['fog', 0.20],
    ['drizzle', 0.10],
  ],
  overcast: [
    ['partlyCloudy', 0.34],
    ['fog', 0.26],
    ['clear', 0.10],
    ['drizzle', 0.22],
    ['heavyRain', 0.08],
  ],
  fog: [
    ['clear', 0.34],
    ['partlyCloudy', 0.30],
    ['overcast', 0.24],
    ['drizzle', 0.12],
  ],
  drizzle: [
    ['overcast', 0.40],
    ['partlyCloudy', 0.26],
    ['fog', 0.14],
    ['heavyRain', 0.15],
    ['thunderstorm', 0.05],
  ],
  heavyRain: [
    ['drizzle', 0.36],
    ['overcast', 0.34],
    ['thunderstorm', 0.18],
    ['fog', 0.12],
  ],
  thunderstorm: [
    ['heavyRain', 0.38],
    ['overcast', 0.36],
    ['partlyCloudy', 0.14],
    ['fog', 0.12],
  ],
};

const NATURAL_INITIAL_POOL: readonly WeatherStateName[] = [
  'clear',
  'partlyCloudy',
  'partlyCloudy',
  'overcast',
  'fog',
  'fog',
  'drizzle',
];

/** Picks a varied atmospheric opening weather biased strongly toward clear, misty, and cloudy moods. */
export function pickNaturalInitialWeather(seed?: number): WeatherStateName {
  const u =
    seed !== undefined
      ? Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1
      : Math.random();
  return NATURAL_INITIAL_POOL[Math.min(NATURAL_INITIAL_POOL.length - 1, Math.floor(u * NATURAL_INITIAL_POOL.length))];
}

export interface LightningEvent {
  azimuthRad: number;
  distanceMeters: number;
  intensity: number;
  originX: number;
  originY: number;
  originZ: number;
}

export class DynamicWeatherSystem {
  public currentState: WeatherStateName;
  public targetState: WeatherStateName;
  public readonly vector: WeatherVector;
  public autoCycle = true;

  private stateHoldTimer: number;
  private lightningCooldown: number;
  private seed: number;
  private pendingLightning = false;

  public lightningFlash = 0; // 0..1+ envelope
  public lightningAge = 10;
  public lastLightning: LightningEvent = {
    azimuthRad: 0.4,
    distanceMeters: 160,
    intensity: 1.0,
    originX: 40,
    originY: 68,
    originZ: -110,
  };

  constructor(initialState: WeatherStateName = 'partlyCloudy', seed = 1337) {
    this.seed = seed >>> 0;
    this.currentState = initialState;
    this.targetState = initialState;
    const p = WEATHER_PRESETS[initialState];
    this.vector = {
      cloudCoverage: p.cloudCoverage,
      cloudType: p.cloudType,
      precipitation: p.precipitation,
      windX: p.windX,
      windZ: p.windZ,
      gustTurbulence: p.gustTurbulence,
      fogDensity: p.fogDensity,
      humidity: p.humidity,
      turbidity: p.turbidity,
      ozone: p.ozone,
      lightningCharge: p.lightningCharge,
      wetness: p.precipitation > 0.1 ? 0.92 : p.fogDensity > 0.7 ? 0.45 : 0.18,
    };
    this.stateHoldTimer = p.minHoldSec + this.rand() * (p.maxHoldSec - p.minHoldSec);
    this.lightningCooldown = 7.5 + this.rand() * 8.0;
  }

  private rand(): number {
    // Mulberry32 deterministic PRNG (zero allocation)
    let t = (this.seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public setWeather(state: WeatherStateName, instant = false): void {
    this.targetState = state;
    const p = WEATHER_PRESETS[state];
    this.stateHoldTimer = p.minHoldSec + this.rand() * (p.maxHoldSec - p.minHoldSec);
    if (instant) {
      this.currentState = state;
      this.vector.cloudCoverage = p.cloudCoverage;
      this.vector.cloudType = p.cloudType;
      this.vector.precipitation = p.precipitation;
      this.vector.windX = p.windX;
      this.vector.windZ = p.windZ;
      this.vector.gustTurbulence = p.gustTurbulence;
      this.vector.fogDensity = p.fogDensity;
      this.vector.humidity = p.humidity;
      this.vector.turbidity = p.turbidity;
      this.vector.ozone = p.ozone;
      this.vector.lightningCharge = p.lightningCharge;
      if (state === 'clear' || state === 'partlyCloudy') {
        this.vector.wetness = 0.08;
      } else if (p.precipitation > 0.2) {
        this.vector.wetness = Math.min(1, 0.55 + p.precipitation * 0.45);
      } else if (state === 'fog') {
        this.vector.wetness = 0.48;
      } else {
        this.vector.wetness = 0.28;
      }
      if (p.lightningCharge < 0.2) {
        this.lightningFlash = 0;
        this.lightningAge = 10;
      }
    }
  }

  public triggerLightning(camX = 0, camZ = 0, overrideAzimuthRad?: number): LightningEvent {
    const az = overrideAzimuthRad !== undefined ? overrideAzimuthRad : (this.rand() - 0.5) * Math.PI * 1.4 - Math.PI * 0.5;
    const dist = 55 + this.rand() * 145;
    const intensity = 0.78 + this.rand() * 0.48;
    this.lastLightning.azimuthRad = az;
    this.lastLightning.distanceMeters = dist;
    this.lastLightning.intensity = intensity;
    this.lastLightning.originX = camX + Math.sin(az) * dist;
    this.lastLightning.originY = 58 + this.rand() * 34;
    this.lastLightning.originZ = camZ - Math.cos(az) * dist;
    this.lightningFlash = intensity;
    this.lightningAge = 0;
    this.pendingLightning = true;
    this.lightningCooldown = 8 + this.rand() * 12;
    return this.lastLightning;
  }

  public consumePendingLightning(): LightningEvent | null {
    if (!this.pendingLightning) return null;
    this.pendingLightning = false;
    return this.lastLightning;
  }

  public step(
    dt: number,
    sunElevationRad: number,
    camX = 0,
    camZ = 0,
    timeScale = 1.0
  ): LightningEvent | null {
    const safeDt = Math.max(0, Math.min(0.25, dt));

    // Automatic state-machine progression
    if (this.autoCycle) {
      this.stateHoldTimer -= safeDt * Math.max(0.2, Math.min(20, timeScale));
      if (this.stateHoldTimer <= 0) {
        this.advanceWeatherState();
      }
    }

    const p = WEATHER_PRESETS[this.targetState];
    const alpha = 1.0 - Math.exp(-p.responseRate * safeDt * (this.autoCycle ? Math.max(1, Math.min(6, timeScale * 0.4)) : 1.8));
    const v = this.vector;

    v.cloudCoverage += (p.cloudCoverage - v.cloudCoverage) * alpha;
    v.cloudType += (p.cloudType - v.cloudType) * alpha;
    v.precipitation += (p.precipitation - v.precipitation) * alpha;
    v.windX += (p.windX - v.windX) * alpha;
    v.windZ += (p.windZ - v.windZ) * alpha;
    v.gustTurbulence += (p.gustTurbulence - v.gustTurbulence) * alpha;
    v.fogDensity += (p.fogDensity - v.fogDensity) * alpha;
    v.humidity += (p.humidity - v.humidity) * alpha;
    v.turbidity += (p.turbidity - v.turbidity) * alpha;
    v.ozone += (p.ozone - v.ozone) * alpha;
    v.lightningCharge += (p.lightningCharge - v.lightningCharge) * alpha;

    // Asymmetric wetness hysteresis:
    // - Wets rapidly under precipitation (and modestly under heavy fog condensation)
    // - Dries slowly via solar radiation + wind speed when rain stops
    const windSpeed = Math.hypot(v.windX, v.windZ);
    const sunDryBoost = Math.max(0.0, Math.sin(Math.max(0, sunElevationRad)));
    const wetRate = v.precipitation * 0.22 + (v.humidity > 0.9 ? (v.humidity - 0.9) * 0.08 : 0.0);
    const dryRate = (0.008 + sunDryBoost * 0.042 + windSpeed * 0.0032) * (1.0 - v.precipitation * 0.92);

    if (v.precipitation > 0.04) {
      v.wetness = clamp01(v.wetness + (1.0 - v.wetness) * (1.0 - Math.exp(-wetRate * safeDt)));
    } else if (v.humidity > 0.92 && sunDryBoost < 0.08) {
      const dewTarget = 0.45;
      v.wetness = clamp01(v.wetness + (dewTarget - v.wetness) * safeDt * 0.015);
    } else {
      v.wetness = clamp01(v.wetness - dryRate * safeDt);
    }

    // Determine closest active current state name once close to target
    if (
      Math.abs(v.cloudCoverage - p.cloudCoverage) < 0.04 &&
      Math.abs(v.precipitation - p.precipitation) < 0.04
    ) {
      this.currentState = this.targetState;
    }

    // Lightning discharge cycle driven by accumulated lightningCharge
    let fired: LightningEvent | null = null;
    if (v.lightningCharge > 0.35) {
      this.lightningCooldown -= safeDt * (0.45 + v.lightningCharge * 1.15);
      if (this.lightningCooldown <= 0) {
        fired = this.triggerLightning(camX, camZ);
      }
    }

    // Fugacious realistic multi-stroke discharge envelope:
    // razor-sharp return stroke + brief secondary dart restrike, back to darkness in ~0.30s!
    if (this.lightningAge < 0.38) {
      this.lightningAge += safeDt;
      const t = this.lightningAge;
      const leader = t < 0.022 ? 0.42 + (t / 0.022) * 0.58 : 0.0;
      const mainStroke = t >= 0.022 ? Math.exp(-(t - 0.022) * 28.0) : leader;
      const restrike = t > 0.088 && t < 0.22 ? Math.exp(-(t - 0.088) * 34.0) * 0.68 : 0.0;
      this.lightningFlash = this.lastLightning.intensity * Math.min(1.25, mainStroke + restrike);
    } else {
      this.lightningFlash = 0;
    }

    return fired;
  }

  private advanceWeatherState(): void {
    const options = TRANSITION_WEIGHTS[this.targetState];
    const r = this.rand();
    let acc = 0;
    let next: WeatherStateName = options[options.length - 1][0];
    for (let i = 0; i < options.length; i++) {
      acc += options[i][1];
      if (r <= acc) {
        next = options[i][0];
        break;
      }
    }
    this.setWeather(next, false);
  }
}
