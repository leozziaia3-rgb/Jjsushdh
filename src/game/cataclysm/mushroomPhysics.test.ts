import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBlastCameraImpulse,
  didShockwaveCrossListener,
  evaluateMushroomTimeline,
  evaluateShockwaveRadius,
  evaluateShockwaveState,
  sampleMushroomVortexVelocity,
} from './mushroomPhysics.ts';

test('Sedov-Taylor shockwave radius grows monotonically and starts supersonic', () => {
  const r0 = evaluateShockwaveRadius(0, 60, 3.0);
  const rEarly = evaluateShockwaveRadius(0.15, 60, 3.0);
  const rMid = evaluateShockwaveRadius(1.2, 60, 3.0);
  const rEnd = evaluateShockwaveRadius(3.0, 60, 3.0);

  assert.equal(r0, 0);
  assert.ok(rEarly > 12, `expected rapid supersonic expansion, got ${rEarly}`);
  assert.ok(rMid > rEarly && rEnd > rMid);
  assert.ok(Math.abs(rEnd - 60) < 0.01);

  const stEarly = evaluateShockwaveState(0.2, 60, 3.0, 5);
  const stLate = evaluateShockwaveState(2.2, 60, 3.0, 5);
  assert.ok(stEarly.speed > stLate.speed);
  assert.ok(stEarly.precursorRadius > stEarly.radius, 'precursor wave leads base surge');
  assert.ok(stEarly.precursorAlpha > 0);
  assert.ok(stLate.surgeHeight > 6, 'base surge wall must tower above ground');
  assert.ok(stEarly.refractStrength > stLate.refractStrength);
});

test('6-act mushroom cloud timeline transitions smoothly from prompt flash to tall anvil', () => {
  const t0 = evaluateMushroomTimeline(0.02, 16, 18, 5, true);
  const tDip = evaluateMushroomTimeline(0.145, 16, 18, 5, true);
  const tMid = evaluateMushroomTimeline(3.5, 16, 18, 5, true);
  const tLate = evaluateMushroomTimeline(11.0, 16, 18, 5, true);

  assert.ok(t0.flash01 > 0.7, 'prompt flash should peak immediately');
  assert.ok(t0.thermalFlash01 > tDip.thermalFlash01, 'dust dip lowers exposure right after prompt flash');
  assert.ok(t0.fireballKelvin > tMid.fireballKelvin && tMid.fireballKelvin > tLate.fireballKelvin);
  assert.ok(tMid.capY > t0.capY * 2, 'cap must rise dramatically');
  assert.ok(tMid.pedestalFlare > 2.0, 'ground suction pedestal anchors stem');
  assert.ok(tLate.capMajorR > tMid.capMajorR, 'anvil must spread horizontally late in life');
  assert.ok(tMid.wilsonAlpha1 > 0.2, 'lower Wilson collar must appear during buoyant rise');
  assert.ok(tMid.wilsonAlpha2 > 0.15, 'upper Wilson collar must appear during buoyant rise');
  assert.ok(tMid.wilsonAlpha3 > 0.15, 'high-altitude pileus crown veil must form on high tier');
  assert.ok(tMid.suction01 > 0.1, 'negative pressure suction phase active during stem rise');
});

test('poloidal vortex-ring velocity pushes inner spine up and outer lip down', () => {
  const [, vUpInner] = sampleMushroomVortexVelocity(7.0, 20, 0, 0, 20, 0, 10, 5, 12);
  const [, vUpOuter] = sampleMushroomVortexVelocity(13.0, 20, 0, 0, 20, 0, 10, 5, 12);
  assert.ok(vUpInner > 0, `inner edge must rise, got ${vUpInner}`);
  assert.ok(vUpOuter < 0, `outer lip must roll downward, got ${vUpOuter}`);
});

test('didShockwaveCrossListener triggers exactly on pressure front arrival', () => {
  assert.equal(didShockwaveCrossListener(18, 22, 25), false);
  assert.equal(didShockwaveCrossListener(22, 27, 25), true);
  assert.equal(didShockwaveCrossListener(27, 32, 25), false);
});

test('computeBlastCameraImpulse tilts away from side blast and kicks head back head-on', () => {
  // Blast coming straight from the front (dir = -fwd)
  const front = computeBlastCameraImpulse(0, 1, 0, -1, 1, 0, 1.0);
  assert.ok(front.pitchKick > 0.08, 'head-on blast should snap pitch sharply');
  assert.ok(front.fovKick > 7, 'head-on blast should widen FOV strongly');
  assert.ok(Math.abs(front.rollKick) < 1e-4);

  // Blast pushing player strictly to the right (dir = +right)
  const side = computeBlastCameraImpulse(1, 0, 0, -1, 1, 0, 1.0);
  assert.ok(side.rollKick < -0.08, 'rightward blast should roll horizon left');
  assert.ok(side.fovKick > 3);
});
