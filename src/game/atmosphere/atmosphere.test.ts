import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CYCLE_DURATION_SEC,
  blackbodyKelvinToLinearRgb,
  computeAtmosphereTransmittance,
  computeKastenYoungAirmass,
  createInitialEphemerisState,
  evaluateEphemeris,
  formatSolarTime,
  wrap01,
} from './ephemeris.ts';
import {
  DynamicWeatherSystem,
  WEATHER_STATES,
  pickNaturalInitialWeather,
} from './weatherSystem.ts';

test('exact 20-minute (1200s) cycle duration and wrap01 continuity', () => {
  assert.equal(CYCLE_DURATION_SEC, 1200.0);
  assert.equal(wrap01(0), 0);
  assert.equal(wrap01(1.25), 0.25);
  assert.equal(wrap01(-0.1), 0.9);
  assert.equal(formatSolarTime(0), '00:00');
  assert.equal(formatSolarTime(12.5), '12:30');
});

test('spherical ephemeris yields continuous noon peak and midnight trough', () => {
  const eph = createInitialEphemerisState();
  evaluateEphemeris(0.0, 0, 2.5, 1.0, eph);
  const midnightElev = eph.sunElevationRad;
  evaluateEphemeris(0.25, 0, 2.5, 1.0, eph);
  const morningElev = eph.sunElevationRad;
  evaluateEphemeris(0.5, 0, 2.5, 1.0, eph);
  const noonElev = eph.sunElevationRad;
  evaluateEphemeris(0.75, 0, 2.5, 1.0, eph);
  const eveningElev = eph.sunElevationRad;

  assert.ok(midnightElev < -0.5, `expected deep night sun elevation, got ${midnightElev}`);
  assert.ok(noonElev > 0.35, `expected positive noon elevation, got ${noonElev}`);
  assert.ok(noonElev > morningElev && noonElev > eveningElev);
  assert.ok(Number.isFinite(eph.sunDir.x) && Number.isFinite(eph.sunDir.y) && Number.isFinite(eph.sunDir.z));
  const sunLen = Math.hypot(eph.sunDir.x, eph.sunDir.y, eph.sunDir.z);
  assert.ok(Math.abs(sunLen - 1.0) < 1e-5);
});

test('lunar orbit and illumination stay bounded and finite across cycle', () => {
  const eph = createInitialEphemerisState();
  for (let i = 0; i <= 24; i++) {
    evaluateEphemeris(i / 24, 0, 2.5, 1.0, eph);
    assert.ok(eph.moonIllumination >= 0 && eph.moonIllumination <= 1);
    assert.ok(eph.moonPhaseAngleRad >= 0 && eph.moonPhaseAngleRad <= Math.PI + 1e-5);
    const len = Math.hypot(eph.moonDir.x, eph.moonDir.y, eph.moonDir.z);
    assert.ok(Math.abs(len - 1.0) < 1e-5);
  }
});

test('Planckian blackbody shifts from warm red/amber at 3000K to blue-white at 20000K', () => {
  const warm = { r: 0, g: 0, b: 0 };
  const cool = { r: 0, g: 0, b: 0 };
  blackbodyKelvinToLinearRgb(3000, warm);
  blackbodyKelvinToLinearRgb(20000, cool);
  assert.ok(warm.r > warm.b * 2.0, `expected warm R > B at 3000K, got ${JSON.stringify(warm)}`);
  assert.ok(cool.b > cool.r * 1.15, `expected cool B > R at 20000K, got ${JSON.stringify(cool)}`);
});

test('optical transmittance and Kasten-Young airmass attenuate strongly near horizon', () => {
  const amZenith = computeKastenYoungAirmass(Math.PI * 0.45);
  const amHorizon = computeKastenYoungAirmass(0.02);
  assert.ok(amZenith >= 1.0 && amZenith < 1.2);
  assert.ok(amHorizon > 12.0);

  const trHigh = { r: 0, g: 0, b: 0 };
  const trLow = { r: 0, g: 0, b: 0 };
  computeAtmosphereTransmittance(0.8, 2.5, 1.0, trHigh);
  computeAtmosphereTransmittance(0.04, 2.5, 1.0, trLow);
  assert.ok(trHigh.b > trLow.b * 3.0, 'blue Rayleigh light should attenuate far more near horizon');
  assert.ok(trLow.r > trLow.b, 'sunset transmittance should remain red-dominant');
});

test('weather state machine covers all 7 mandatory states with smooth damping and asymmetric wetness', () => {
  const sys = new DynamicWeatherSystem('clear', 77);
  sys.autoCycle = false;

  for (const name of WEATHER_STATES) {
    sys.setWeather(name, true);
    assert.equal(sys.currentState, name);
    assert.ok(sys.vector.cloudCoverage >= 0 && sys.vector.cloudCoverage <= 1);
    assert.ok(sys.vector.precipitation >= 0 && sys.vector.precipitation <= 1);
  }

  // Asymmetric wetness: wets rapidly in heavy storm, dries much more slowly in clear sun
  sys.setWeather('clear', true);
  sys.vector.wetness = 0.0;
  sys.setWeather('thunderstorm', false);
  for (let i = 0; i < 40; i++) sys.step(0.25, -0.3, 0, 0, 1);
  const wetGain = sys.vector.wetness;
  assert.ok(wetGain > 0.35, `expected fast wetness gain in storm, got ${wetGain}`);

  sys.setWeather('clear', true);
  sys.vector.wetness = 1.0;
  for (let i = 0; i < 40; i++) sys.step(0.25, 0.5, 0, 0, 1);
  const dryLoss = 1.0 - sys.vector.wetness;
  assert.ok(dryLoss > 0 && dryLoss < wetGain, `expected slower drying (${dryLoss}) than wetting (${wetGain})`);

  // Lightning discharge produces non-zero flash envelope
  sys.setWeather('thunderstorm', true);
  const ev = sys.triggerLightning(0, 0);
  assert.ok(ev.distanceMeters > 0);
  sys.step(0.016, -0.4, 0, 0, 1);
  assert.ok(sys.lightningFlash > 0.3);
});

test('dynamic weather cycles naturally between dry skies, fog, rain, and storms without raining constantly', () => {
  const sys = new DynamicWeatherSystem(pickNaturalInitialWeather(42), 2025);
  let drySamples = 0;
  let wetSamples = 0;
  const seen = new Set<string>();

  for (let i = 0; i < 1600; i++) {
    // Advance 2.5s simulated per step (~4000s total)
    sys.step(0.25, 0.2, 0, 0, 10.0);
    seen.add(sys.targetState);
    if (sys.vector.precipitation < 0.08) drySamples++;
    else wetSamples++;
  }

  assert.ok(seen.size >= 5, `expected varied weather cycle, saw only: ${[...seen].join(', ')}`);
  assert.ok(drySamples > wetSamples, `expected majority dry/misty time (dry=${drySamples}, wet=${wetSamples})`);
  assert.ok(wetSamples > 0, 'expected dynamic rain/storm episodes to still occur');
});
