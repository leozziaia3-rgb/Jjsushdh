import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHawkingCollapseBlast,
  computeOrbitalAcceleration,
  evaluateSingularityShockwave,
  evaluateSingularityState,
} from './singularityPhysics.ts';

test('singularity escalates monotonically through Capture -> Accretion -> Critical with jets & Kerr spin', () => {
  const p1 = evaluateSingularityState(0.5, 0);
  const p2 = evaluateSingularityState(2.1, 8);
  const p3 = evaluateSingularityState(3.7, 20);

  assert.equal(p1.phase, 1);
  assert.equal(p2.phase, 2);
  assert.equal(p3.phase, 3);
  assert.ok(p1.radius < p2.radius && p2.radius < p3.radius);
  assert.ok(p1.pullRadius < p2.pullRadius && p2.pullRadius < p3.pullRadius);
  assert.ok(p1.jetIntensity === 0 && p3.jetIntensity > 0.9, 'polar jets ignite strictly in Phase 3');
  assert.ok(p1.gwRipple === 0 && p3.gwRipple > 0.9, 'spacetime GW ripples ignite near Phase 3');
  assert.ok(p1.kerrSpin < p2.kerrSpin && p2.kerrSpin < p3.kerrSpin);
  assert.ok(p1.groundVortexStrength < p3.groundVortexStrength);
  assert.ok(p3.holdTremor > p1.holdTremor);
  assert.ok(p3.damageMultiplier > p2.damageMultiplier && p2.damageMultiplier > p1.damageMultiplier);
  assert.ok(p3.fovPullDeg < p1.fovPullDeg, 'FOV tension pulls tighter at critical mass');
});

test('orbital field pulls outer debris inward, repels inner horizon penetration, and swirls tangentially', () => {
  const [axOut, , azOut] = computeOrbitalAcceleration(10, 2, 0, 0, 2, 0, 1.2, 16, 40, 50);
  assert.ok(axOut < 0, 'outer body must be pulled inward toward center (-X)');
  assert.ok(Math.abs(azOut) > 10, 'body must receive strong Keplerian tangential swirl');

  const [axIn] = computeOrbitalAcceleration(0.8, 2, 0, 0, 2, 0, 1.2, 16, 40, 50);
  assert.ok(axIn > 0, 'body inside orbital band pushed outward gently so it orbits cleanly');

  const [axFar, ayFar, azFar] = computeOrbitalAcceleration(50, 2, 0, 0, 2, 0, 1.2, 16, 40, 50);
  assert.equal(axFar, 0);
  assert.equal(ayFar, 0);
  assert.equal(azFar, 0);
});

test('Hawking collapse scales sharply from short Tidal Pulse to full Critical shrapnel burst', () => {
  const tap = computeHawkingCollapseBlast(0.18, 0);
  const full = computeHawkingCollapseBlast(3.6, 22);

  assert.ok(full.damage > tap.damage * 4);
  assert.ok(full.ejectSpeed > tap.ejectSpeed * 2);
  assert.ok(full.blastRadius > tap.blastRadius);
  assert.ok(full.silenceSec > tap.silenceSec);
});

test('Hawking shockwave exhibits monotonic radius, prompt white-blue flash, and brief negative dip', () => {
  const s0 = evaluateSingularityShockwave(0.01, 1.0, 0.9);
  const sDip = evaluateSingularityShockwave(0.17, 1.0, 0.9);
  const sMid = evaluateSingularityShockwave(0.55, 1.0, 0.9);
  const sEnd = evaluateSingularityShockwave(1.1, 1.0, 0.9);

  assert.ok(s0.radius < sDip.radius && sDip.radius < sMid.radius);
  assert.ok(s0.flash > 0.5, 'prompt Hawking flash must be strongly positive');
  assert.ok(sDip.flash < -0.1, 'brief vacuum compression dip must be negative');
  assert.ok(s0.strength > sMid.strength && sEnd.strength === 0);
});
