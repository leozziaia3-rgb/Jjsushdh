import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CRATERS,
  METEOR_TIERS,
  chargeToTier,
  clearCraters,
  computeBlastDamage,
  consumeCataclysmLaunch,
  createCataclysmChargeState,
  evaluateSingleCraterDelta,
  getActiveCraters,
  getCraterHeightDelta,
  pressCataclysmButton,
  registerCrater,
  releaseCataclysmButton,
  stepCataclysmCharge,
  stepDebrisBody,
  type DebrisBodyState,
} from './cataclysmMath';

test('meteor tiers strictly escalate crater size, blast radius, satellites, and damage', () => {
  assert.equal(METEOR_TIERS.length, 5);
  for (let i = 1; i < METEOR_TIERS.length; i++) {
    const prev = METEOR_TIERS[i - 1];
    const curr = METEOR_TIERS[i];
    assert.ok(curr.craterRadius > prev.craterRadius);
    assert.ok(curr.craterDepth > prev.craterDepth);
    assert.ok(curr.blastRadius > prev.blastRadius);
    assert.ok(curr.meteorScale > prev.meteorScale);
    assert.ok(curr.structuralDamage > prev.structuralDamage);
    assert.ok(curr.satelliteCount >= prev.satelliteCount);
    assert.ok(curr.debrisCount > prev.debrisCount);
  }
  assert.equal(chargeToTier(0).tier, 1);
  assert.equal(chargeToTier(0.45).tier, 3);
  assert.equal(chargeToTier(1).tier, 5);
});

test('crater height profile excavates a deep bowl, raises an ejecta rim, and vanishes smoothly outside', () => {
  clearCraters();
  const centerDelta = evaluateSingleCraterDelta(0, 0, 12, 3.0, 1.2, 1.5);
  assert.ok(centerDelta < -2.7, `expected deep bowl at center, got ${centerDelta}`);

  const rimDelta = evaluateSingleCraterDelta(12.5, 0, 12, 3.0, 1.2, 1.5);
  assert.ok(rimDelta > 0.35, `expected raised rim near radius, got ${rimDelta}`);

  const farDelta = evaluateSingleCraterDelta(28, 0, 12, 3.0, 1.2, 1.5);
  assert.equal(farDelta, 0);

  registerCrater({ x: 10, z: -20, radius: 14, depth: 3.2, rimHeight: 1.4, createdAt: 0, intensity: 1, seed: 2.3 });
  assert.ok(getCraterHeightDelta(10, -20) < -2.9);
  assert.equal(getCraterHeightDelta(100, 100), 0);

  // Respects MAX_CRATERS FIFO cap
  for (let i = 0; i < MAX_CRATERS + 4; i++) {
    registerCrater({ x: i * 50, z: 0, radius: 8, depth: 1.5, rimHeight: 0.7, createdAt: i, intensity: 1, seed: i });
  }
  assert.equal(getActiveCraters().length, MAX_CRATERS);
  clearCraters();
});

test('cataclysm charge state machine supports both rapid multi-taps and hold-to-release', () => {
  const s = createCataclysmChargeState();

  // Single tap starts charge at tier 1 and leaves auto-launch countdown active
  assert.equal(pressCataclysmButton(s), true);
  assert.equal(s.active, true);
  assert.equal(releaseCataclysmButton(s, 0.08), false);

  // Rapid taps escalate charge
  const c1 = s.charge;
  pressCataclysmButton(s);
  releaseCataclysmButton(s, 0.09);
  pressCataclysmButton(s);
  releaseCataclysmButton(s, 0.09);
  pressCataclysmButton(s);
  releaseCataclysmButton(s, 0.09);
  assert.ok(s.charge > c1 + 0.5);
  assert.ok(chargeToTier(s.charge).tier >= 4);

  // Auto-launch fires when countdown expires
  assert.equal(stepCataclysmCharge(s, 1.0), false);
  assert.equal(stepCataclysmCharge(s, 0.6), true);
  const launched = consumeCataclysmLaunch(s);
  assert.ok(launched.tier >= 4);
  assert.equal(s.active, false);
  assert.ok(s.cooldown > 0);

  // Blocked during cooldown
  assert.equal(pressCataclysmButton(s), false);
  stepCataclysmCharge(s, 1.5);
  assert.equal(pressCataclysmButton(s), true);

  // Long hold raises charge to max and launches immediately on release
  stepCataclysmCharge(s, 2.2);
  assert.equal(s.charge, 1);
  assert.equal(releaseCataclysmButton(s, 2.2), true);
  assert.equal(consumeCataclysmLaunch(s).tier, 5);
});

test('blast damage falloff is monotonically non-increasing and bounded', () => {
  const d0 = computeBlastDamage(0, 30, 1.0);
  const d1 = computeBlastDamage(10, 30, 1.0);
  const d2 = computeBlastDamage(20, 30, 1.0);
  const d3 = computeBlastDamage(35, 30, 1.0);
  assert.equal(d0, 1.0);
  assert.ok(d0 > d1 && d1 > d2 && d2 > 0);
  assert.equal(d3, 0);
});

test('debris ballistic solver launches, bounces on cratered terrain, and settles cleanly', () => {
  const b: DebrisBodyState = {
    px: 0,
    py: 2.0,
    pz: 0,
    vx: 6,
    vy: 9,
    vz: -4,
    rx: 0,
    ry: 0,
    rz: 0,
    avx: 3,
    avy: -2,
    avz: 1.5,
    halfHeight: 0.25,
    restitution: 0.32,
    friction: 4.5,
    drag: 0.2,
    settled: false,
  };
  let sawBounce = false;
  for (let i = 0; i < 600; i++) {
    if (stepDebrisBody(b, 0.02, 0)) sawBounce = true;
    if (b.settled) break;
  }
  assert.equal(sawBounce, true);
  assert.equal(b.settled, true);
  assert.ok(Math.abs(b.py - 0.25) < 0.001);
  assert.ok(b.px > 1.0 && b.pz < -0.5);
});
