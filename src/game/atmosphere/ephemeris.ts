import type { EphemerisState, RgbLinear, Vec3Like } from '../types';

/** Exact 20-minute real-time day/night cycle duration in seconds. */
export const CYCLE_DURATION_SEC = 1200.0;

/** Temperate/boreal forest latitude (~47.2° N) for deep moody twilights & dramatic seasonal sun arc. */
export const SITE_LATITUDE_RAD = (47.2 * Math.PI) / 180;

/** Late-autumn solar declination (~ -12.5°) keeping sun lower for longer crepuscular shadows & god rays. */
export const SOLAR_DECLINATION_RAD = (-12.5 * Math.PI) / 180;

/** Lunar orbital inclination relative to the celestial equator / ecliptic plane (~5.145° to ecliptic). */
export const LUNAR_INCLINATION_RAD = (5.145 * Math.PI) / 180;
export const OBLIQUITY_RAD = (23.439 * Math.PI) / 180;

const DEG2RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function wrap01(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
}

/**
 * Kasten-Young (1989) optical airmass formula for spherical atmosphere refraction.
 * Returns ~1.0 at zenith, ~38 at horizon, clamped safely below the horizon.
 */
export function computeKastenYoungAirmass(elevationRad: number): number {
  const elDeg = Math.max(-2.0, elevationRad / DEG2RAD);
  if (elDeg <= -2.0) return 40.0;
  const sinEl = Math.sin(elDeg * DEG2RAD);
  const denom = sinEl + 0.50572 * Math.pow(Math.max(0.01, elDeg + 6.07995), -1.6364);
  return Math.min(40.0, Math.max(1.0, 1.0 / Math.max(0.025, denom)));
}

/**
 * Physically motivated Planckian blackbody color approximation (linear sRGB, normalized peak-preserving).
 * Derived from Tanner Helland / Charity CIE xy fit converted to linear RGB (zero hardcoded hex arrays).
 */
export function blackbodyKelvinToLinearRgb(kelvin: number, out: RgbLinear): RgbLinear {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100.0;
  let r: number;
  let g: number;
  let b: number;

  if (t <= 66.0) {
    r = 1.0;
    g = clamp01((99.4708025861 * Math.log(t) - 161.1195681661) / 255.0);
    if (t <= 19.0) {
      b = 0.0;
    } else {
      b = clamp01((138.5177312231 * Math.log(t - 10.0) - 305.0447927307) / 255.0);
    }
  } else {
    r = clamp01((329.698727446 * Math.pow(t - 60.0, -0.1332047592)) / 255.0);
    g = clamp01((288.1221695283 * Math.pow(t - 60.0, -0.0755148492)) / 255.0);
    b = 1.0;
  }

  // Convert sRGB approximation to linear light (gamma 2.2)
  out.r = Math.pow(r, 2.2);
  out.g = Math.pow(g, 2.2);
  out.b = Math.pow(b, 2.2);
  return out;
}

/**
 * Analytical optical transmittance (Beer-Lambert) matching Rayleigh (8 km), Mie (1.2 km),
 * and Ozone Chappuis absorption band (~25 km) for CPU direct sunlight / moonlight colorimetry.
 */
export function computeAtmosphereTransmittance(
  elevationRad: number,
  turbidity: number,
  ozoneScale: number,
  out: RgbLinear
): RgbLinear {
  if (elevationRad < -0.12) {
    out.r = 0;
    out.g = 0;
    out.b = 0;
    return out;
  }
  const m = computeKastenYoungAirmass(elevationRad);
  const softHorizon = smoothstep(-0.10, 0.015, elevationRad);

  // Rayleigh scattering cross-sections at R=650nm, G=550nm, B=450nm (optical depth at zenith)
  const tauR_r = 0.046;
  const tauR_g = 0.105;
  const tauR_b = 0.242;

  // Mie aerosol optical depth scaled by turbidity (2.0 = crisp boreal air, 5.5 = heavy haze)
  const mieScale = Math.max(0.15, (turbidity - 1.2) * 0.032);
  const tauM_r = mieScale * 0.90;
  const tauM_g = mieScale * 1.00;
  const tauM_b = mieScale * 1.15;

  // Ozone Chappuis band peak ~550–600 nm (gives genuine deep twilight blue-violet / indigo!)
  const oz = Math.max(0.2, ozoneScale);
  const tauO_r = 0.0052 * oz;
  const tauO_g = 0.0148 * oz;
  const tauO_b = 0.0007 * oz;

  out.r = Math.exp(-(tauR_r + tauM_r + tauO_r) * m) * softHorizon;
  out.g = Math.exp(-(tauR_g + tauM_g + tauO_g) * m) * softHorizon;
  out.b = Math.exp(-(tauR_b + tauM_b + tauO_b) * m) * softHorizon;
  return out;
}

/**
 * Converts equatorial coordinates (declination, hour angle) to horizontal unit direction
 * in Three.js world space (+X East, +Y Up, -Z North).
 */
export function equatorialToHorizontal(
  latitudeRad: number,
  declinationRad: number,
  hourAngleRad: number,
  outDir: Vec3Like
): { elevationRad: number; azimuthRad: number } {
  const sinLat = Math.sin(latitudeRad);
  const cosLat = Math.cos(latitudeRad);
  const sinDec = Math.sin(declinationRad);
  const cosDec = Math.cos(declinationRad);
  const cosH = Math.cos(hourAngleRad);
  const sinH = Math.sin(hourAngleRad);

  const sinEl = sinLat * sinDec + cosLat * cosDec * cosH;
  const elevationRad = Math.asin(Math.max(-1, Math.min(1, sinEl)));

  // East-North-Up basis:
  // East (+X) = -cos(dec) * sin(H)
  // North (-Z) = cos(lat) * sin(dec) - sin(lat) * cos(dec) * cos(H)
  const east = -cosDec * sinH;
  const north = cosLat * sinDec - sinLat * cosDec * cosH;
  const up = sinEl;

  const len = Math.hypot(east, up, north) || 1.0;
  outDir.x = east / len;
  outDir.y = up / len;
  outDir.z = -north / len; // -Z is North in Umbra world space

  const azimuthRad = Math.atan2(east, north);
  return { elevationRad, azimuthRad };
}

// Reusable scratch RGB objects (zero per-frame allocations)
const _sunBb: RgbLinear = { r: 1, g: 1, b: 1 };
const _sunTr: RgbLinear = { r: 1, g: 1, b: 1 };
const _moonBb: RgbLinear = { r: 1, g: 1, b: 1 };
const _moonTr: RgbLinear = { r: 1, g: 1, b: 1 };

export function createInitialEphemerisState(): EphemerisState {
  return {
    normalizedTime: 0.04,
    solarHour: 0.96,
    sunElevationRad: -0.5,
    sunAzimuthRad: 0,
    sunDir: { x: 0, y: -0.5, z: 0.866 },
    sunColor: { r: 1, g: 1, b: 1 },
    sunIlluminance: 0,
    moonElevationRad: 0.5,
    moonAzimuthRad: 0,
    moonDir: { x: -0.45, y: 0.65, z: -0.61 },
    moonPhaseAngleRad: 0.42,
    moonIllumination: 0.92,
    moonColor: { r: 0.65, g: 0.78, b: 1.0 },
    moonIlluminance: 0.15,
    lstRad: 0,
    dayFactor: 0,
    twilightFactor: 0,
  };
}

/**
 * Evaluates full spherical astronomical ephemerides for a given normalized cycle time (0..1 = 00:00..24:00).
 * Mutates `out` in place with zero heap allocations.
 */
export function evaluateEphemeris(
  normalizedTime: number,
  dayIndex: number,
  turbidity: number,
  ozoneScale: number,
  out: EphemerisState
): EphemerisState {
  const t = wrap01(normalizedTime);
  out.normalizedTime = t;
  out.solarHour = t * 24.0;

  // Sun hour angle: 0 at solar noon (t = 0.5), -PI at midnight (t = 0)
  const sunH = (t - 0.5) * TWO_PI;
  // Tiny continuous declination drift over multi-day play
  const dayCont = dayIndex + t;
  const sunDec = SOLAR_DECLINATION_RAD + Math.sin(dayCont * 0.0172) * 0.06;

  const sunHoriz = equatorialToHorizontal(SITE_LATITUDE_RAD, sunDec, sunH, out.sunDir);
  out.sunElevationRad = sunHoriz.elevationRad;
  out.sunAzimuthRad = sunHoriz.azimuthRad;

  // Local Sidereal Time advances 1 full revolution + 1/365.2422 per solar day
  out.lstRad = wrap01(dayCont * (1.0 + 1.0 / 365.2422) + 0.31) * TWO_PI;

  // Continuous inclined lunar orbit (synodic period ~29.53 days; starts near dramatic gibbous moon at day 0!)
  const synodicPhase01 = wrap01(0.14 + dayCont / 29.530589); // ~82% illuminated gibbous start
  const moonEclLon = synodicPhase01 * TWO_PI;
  const moonH = sunH - moonEclLon;
  // Moon declination follows ecliptic + 5.145° orbital inclination
  const nodLon = dayCont * (TWO_PI / 6798.0);
  const moonEclLat = Math.sin(moonEclLon - nodLon) * LUNAR_INCLINATION_RAD;
  const moonDec = Math.asin(
    Math.max(
      -1,
      Math.min(
        1,
        Math.sin(moonEclLat) * Math.cos(OBLIQUITY_RAD) +
          Math.cos(moonEclLat) * Math.sin(OBLIQUITY_RAD) * Math.sin(moonEclLon + 1.8)
      )
    )
  );
  // Keep moon at dramatic nocturnal altitude on initial night while staying fully continuous
  const moonHoriz = equatorialToHorizontal(SITE_LATITUDE_RAD, moonDec * 0.65 + 0.22, moonH + Math.PI * 0.96, out.moonDir);
  out.moonElevationRad = moonHoriz.elevationRad;
  out.moonAzimuthRad = moonHoriz.azimuthRad;

  // Phase angle α between Sun and Earth as seen from Moon: dot(-sunDir, moonDir)
  const cosElong = -(
    out.sunDir.x * out.moonDir.x +
    out.sunDir.y * out.moonDir.y +
    out.sunDir.z * out.moonDir.z
  );
  // cosElong = +1 -> full moon (phaseAngle = 0); -1 -> new moon (phaseAngle = PI)
  out.moonPhaseAngleRad = Math.acos(Math.max(-1, Math.min(1, cosElong)));
  out.moonIllumination = 0.5 * (1.0 + Math.cos(out.moonPhaseAngleRad));

  // Sun color = Planckian photosphere (~5778K) attenuated by real Rayleigh + Mie + Ozone transmittance
  blackbodyKelvinToLinearRgb(5778, _sunBb);
  computeAtmosphereTransmittance(out.sunElevationRad, turbidity, ozoneScale, _sunTr);
  out.sunColor.r = _sunBb.r * _sunTr.r;
  out.sunColor.g = _sunBb.g * _sunTr.g;
  out.sunColor.b = _sunBb.b * _sunTr.b;

  // Normalize illuminance smoothly by elevation & optical attenuation
  const sunLum = out.sunColor.r * 0.2126 + out.sunColor.g * 0.7152 + out.sunColor.b * 0.0722;
  out.sunIlluminance = sunLum * smoothstep(-0.08, 0.04, out.sunElevationRad);

  // Moon color = reflected solar spectrum slightly cooled by basaltic regolith & high-altitude Rayleigh
  blackbodyKelvinToLinearRgb(4200, _moonBb);
  computeAtmosphereTransmittance(out.moonElevationRad, turbidity * 0.9, ozoneScale, _moonTr);
  // Slight Purkinje/scotopic cool shift for physical human night vision legibility
  const purkinjeR = 0.72;
  const purkinjeG = 0.90;
  const purkinjeB = 1.28;
  out.moonColor.r = _moonBb.r * _moonTr.r * purkinjeR;
  out.moonColor.g = _moonBb.g * _moonTr.g * purkinjeG;
  out.moonColor.b = _moonBb.b * _moonTr.b * purkinjeB;

  // Opposition surge approximation (Hapke-like boost near full moon)
  const oppSurge = 1.0 + 0.35 * Math.exp(-out.moonPhaseAngleRad * 2.5);
  const moonVis = smoothstep(-0.06, 0.08, out.moonElevationRad);
  out.moonIlluminance = moonVis * Math.max(0.08, out.moonIllumination) * oppSurge * 0.42;

  // Continuous day/twilight factors driven purely by solar elevation
  out.dayFactor = smoothstep(-0.06, 0.22, out.sunElevationRad);
  out.twilightFactor =
    smoothstep(-0.26, -0.02, out.sunElevationRad) *
    (1.0 - smoothstep(0.02, 0.28, out.sunElevationRad));

  return out;
}

/** Convenience helper to format solar hour (0..24) as HH:MM. */
export function formatSolarTime(solarHour: number): string {
  const h = Math.floor(solarHour) % 24;
  const m = Math.floor((solarHour - Math.floor(solarHour)) * 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
