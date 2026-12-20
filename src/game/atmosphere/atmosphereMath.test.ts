import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCalibratedFogAlpha,
  computeSlopeDrapeDelta,
  computeSquallStrength,
  computeToroidalFade,
  evaluateAnalyticHeightFog,
  getAtmosphereQualityProfile,
  sampleGustFrontFactor,
  sampleValleyFogAffinity,
  wrapToroidalCoord,
} from './atmosphereMath';

test('wrapToroidalCoord always stays inside [-span/2, span/2)', () => {
  const span = 64;
  for (let t = -200; t <= 200; t += 17.3) {
    const v = wrapToroidalCoord(12.5, t * 1.4, -33.2, span);
    assert.ok(v >= -span * 0.5 && v < span * 0.5, `Expected ${v} inside [-32, 32)`);
  }
});

test('computeToroidalFade reaches exact zero at wrap perimeter and near camera lens', () => {
  const half = 32;
  assert.equal(computeToroidalFade(0, 0, half, 2.6), 0);
  assert.equal(computeToroidalFade(31.5, 0, half, 2.6), 0);
  const mid = computeToroidalFade(12, 0, half, 2.6);
  assert.ok(mid > 0.8 && mid <= 1.0);
});

test('sampleValleyFogAffinity concentrates fog in swamp/cemetery/ravine and thins on high ridges', () => {
  const swamp = sampleValleyFogAffinity(-168, 150, -0.5, 80, 5);
  const cem = sampleValleyFogAffinity(-28, 4, 0.2, 40, 120);
  const ridge = sampleValleyFogAffinity(318, -248, 28, 120, 400);
  assert.ok(swamp > cem * 0.9);
  assert.ok(swamp > ridge * 2.0);
  assert.ok(cem > ridge * 1.6);
  assert.ok(ridge >= 0.18 && swamp <= 1.38);
});

test('computeCalibratedFogAlpha prevents opaque white block saturation', () => {
  const heavy = computeCalibratedFogAlpha(1.0, 1.38);
  assert.ok(heavy > 0.25 && heavy <= 0.42);
  const clear = computeCalibratedFogAlpha(0.0, 0.22);
  assert.ok(clear >= 0 && clear < 0.025);
});

test('computeSquallStrength stays off in dry weather and scales smoothly in storm gusts', () => {
  assert.equal(computeSquallStrength(0.0, 1.0), 0);
  assert.equal(computeSquallStrength(0.1, 0.8), 0);
  const light = computeSquallStrength(0.45, 0.3);
  const heavy = computeSquallStrength(0.95, 1.1);
  assert.ok(light > 0.05 && light < heavy);
  assert.ok(heavy <= 1.0);
});

test('getAtmosphereQualityProfile keeps fogCount synchronized and scales spray droplets', () => {
  const sw = getAtmosphereQualityProfile(true, false);
  const mob = getAtmosphereQualityProfile(false, true);
  const desk = getAtmosphereQualityProfile(false, false);
  assert.equal(sw.fogCount, sw.fogLowCount + sw.fogMidCount);
  assert.equal(mob.fogCount, mob.fogLowCount + mob.fogMidCount);
  assert.equal(desk.fogCount, desk.fogLowCount + desk.fogMidCount);
  assert.ok(sw.sprayDropCount < mob.sprayDropCount && mob.sprayDropCount < desk.sprayDropCount);
});

test('sampleGustFrontFactor produces bounded rolling waves along wind axis', () => {
  const vals: number[] = [];
  for (let i = 0; i < 40; i++) {
    const v = sampleGustFrontFactor(i * 4.5, 0, 1, 0, 3.2, 0.9);
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
    vals.push(v);
  }
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  assert.ok(maxV - minV > 0.25, `Expected clear gust wave contrast, got ${minV}..${maxV}`);
  assert.equal(sampleGustFrontFactor(0, 0, 0, 0, 0, 0.5) >= 0, true);
});

test('computeSlopeDrapeDelta clamps steep cliffs and avoids negative zero', () => {
  assert.equal(computeSlopeDrapeDelta(1.5, 1.5, 2.4), 0);
  assert.equal(computeSlopeDrapeDelta(0, 8.5, 2.4), 2.4);
  assert.equal(computeSlopeDrapeDelta(10, 1, 2.4), -2.4);
  assert.ok(Math.abs(computeSlopeDrapeDelta(1.0, 2.25, 2.4) - 1.25) < 1e-6);
});

test('evaluateAnalyticHeightFog is numerically safe for flat rays and monotone with distance', () => {
  const flat = evaluateAnalyticHeightFog(30, 1.6, 1.6, 0.025, 0.45);
  assert.ok(Number.isFinite(flat) && flat > 0 && flat < 1);
  const nearFog = evaluateAnalyticHeightFog(8, 1.6, 0.2, 0.025, 0.45);
  const farFog = evaluateAnalyticHeightFog(50, 1.6, 0.2, 0.025, 0.45);
  const highFog = evaluateAnalyticHeightFog(50, 14.0, 12.0, 0.025, 0.45);
  assert.ok(farFog > nearFog);
  assert.ok(farFog > highFog * 4);
  assert.equal(evaluateAnalyticHeightFog(0, 1.6, 1.6, 0.025, 0.45), 0);
  assert.equal(evaluateAnalyticHeightFog(20, 1.6, 1.6, 0, 0.45), 0);
});
