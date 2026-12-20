import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RAIN_SURFACE,
  computeDropTerminalSpeed,
  computeStreakLength,
  evaluateEjectaPosition,
  evaluateSplashCrown,
  getRainQualityProfile,
  isPointInsideCabin,
  sampleCarSurfaceHeightOffset,
  sampleStormGust,
  selectTopRainLights,
} from './rainMath';

test('rain quality profiles scale layer density cleanly across software, mobile, and desktop', () => {
  const sw = getRainQualityProfile(true, false);
  const mob = getRainQualityProfile(false, true);
  const desk = getRainQualityProfile(false, false);

  assert.ok(sw.near.count >= 600 && sw.mid.count >= 2000);
  assert.ok(desk.mid.count > mob.mid.count);
  assert.ok(mob.mid.count > sw.mid.count);
  assert.ok(desk.crownSplashes > sw.crownSplashes);
  assert.ok(desk.ejectaPerSplash >= 5);
});

test('drop terminal velocity and streak length scale monotonically with drop size and storm intensity', () => {
  const smallDrizzle = computeDropTerminalSpeed(0.1, 0.25);
  const heavyDrop = computeDropTerminalSpeed(0.95, 1.0);
  assert.ok(heavyDrop > smallDrizzle * 1.5);

  const shortStreak = computeStreakLength(smallDrizzle, 0.1);
  const longStreak = computeStreakLength(heavyDrop, 0.95);
  assert.ok(longStreak > shortStreak * 2.5);
  assert.ok(Number.isFinite(shortStreak) && Number.isFinite(longStreak));
});

test('storm gust sampling produces smooth bounded finite vectors', () => {
  const a = sampleStormGust(0.0, -6.0, -3.0, 0.9);
  const b = sampleStormGust(0.1, -6.0, -3.0, 0.9);
  assert.ok(Number.isFinite(a.x) && Number.isFinite(a.z));
  assert.ok(a.gustStrength >= 0 && a.gustStrength <= 1.5);
  // Smooth continuity across small timestep
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) < 0.8);
});

test('selectTopRainLights prioritizes close bright lights and ignores out-of-range emitters', () => {
  const lights = selectTopRainLights(
    [
      { x: 200, y: 2, z: 200, r: 1, g: 1, b: 1, intensity: 10, range: 20 }, // far
      { x: 2, y: 2, z: 2, r: 1, g: 0.7, b: 0.3, intensity: 3.5, range: 14 }, // close lantern
      { x: 1, y: 0.5, z: 3, r: 1, g: 0.15, b: 0.1, intensity: 9.0, range: 24 }, // blazing road flare
      { x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 0, range: 10 }, // off
      { x: 12, y: 2, z: 12, r: 1, g: 0.8, b: 0.5, intensity: 2.0, range: 14 }, // distant lantern
    ],
    0,
    1.7,
    0,
    2
  );
  assert.equal(lights.length, 2);
  assert.equal(lights[0].r, 1);
  assert.ok(lights[0].intensity >= 9.0);
  assert.equal(lights[1].x, 2);
});

test('evaluateSplashCrown produces asymmetric Worthington rise/collapse differentiated by surface', () => {
  const puddleEarly = evaluateSplashCrown(0.18, RAIN_SURFACE.PUDDLE);
  const puddleLate = evaluateSplashCrown(0.82, RAIN_SURFACE.PUDDLE);
  const mudEarly = evaluateSplashCrown(0.18, RAIN_SURFACE.WET_SOIL);
  const carEarly = evaluateSplashCrown(0.18, RAIN_SURFACE.METAL_CAR);

  assert.ok(puddleEarly.crownHeight > mudEarly.crownHeight * 1.4);
  assert.ok(puddleEarly.ringRadius < puddleLate.ringRadius);
  assert.ok(puddleEarly.ringOpacity > puddleLate.ringOpacity);
  assert.ok(puddleEarly.crownHeight > puddleLate.crownHeight);
  assert.ok(carEarly.crownRadius > mudEarly.crownRadius);
  assert.equal(evaluateSplashCrown(0.3, RAIN_SURFACE.DRY_SKIP).crownHeight, 0);
});

test('evaluateEjectaPosition follows ballistic arc returning to ground with wind drift', () => {
  const t0 = evaluateEjectaPosition(0, 0, 1.4, 1.0, -4, 0);
  const tMid = evaluateEjectaPosition(0.11, 0, 1.4, 1.0, -4, 0);
  const tLate = evaluateEjectaPosition(0.6, 0, 1.4, 1.0, -4, 0);

  assert.equal(t0.y, 0);
  assert.ok(tMid.y > 0.05);
  assert.equal(tLate.y, 0);
  assert.ok(tLate.x < tMid.x || tMid.x > 0);
});

test('isPointInsideCabin and sampleCarSurfaceHeightOffset classify shelters and vehicle body accurately', () => {
  const cabins = [{ x: 10, z: 0, rotY: 0 }];
  const dim = { centerX: 0, halfW: 3.5, halfD: 3.0 };
  assert.equal(isPointInsideCabin(10, 1.5, 0, cabins, dim), true);
  assert.equal(isPointInsideCabin(10, 7.0, 0, cabins, dim), false); // above roof
  assert.equal(isPointInsideCabin(20, 1.5, 0, cabins, dim), false);

  const roofH = sampleCarSurfaceHeightOffset(0, 0, 0, 0, 0);
  const hoodH = sampleCarSurfaceHeightOffset(0, 1.6, 0, 0, 0);
  const miss = sampleCarSurfaceHeightOffset(5, 0, 0, 0, 0);
  assert.ok(roofH !== null && hoodH !== null && roofH > hoodH);
  assert.equal(miss, null);
});
