import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLD_TRAP_DEFS,
  createInitialTrapStates,
  disarmTrap,
  evaluateTrapProximity,
  isSpawnSafeTrap,
  springTrap,
} from './trapLogic.ts';

test('all traps keep a fair safety buffer away from spawn', () => {
  assert.ok(WORLD_TRAP_DEFS.length >= 15);
  for (const t of WORLD_TRAP_DEFS) {
    assert.ok(isSpawnSafeTrap(t, 45), `Trap ${t.id} is too close to spawn`);
    assert.ok(t.damage > 0 && t.slowDuration > 0);
    assert.ok(t.disarmRadius > t.triggerRadius, `Trap ${t.id} disarm radius must exceed trigger radius`);
  }
});

test('trap state machine transitions cleanly between armed, sprung, and disarmed', () => {
  const states = createInitialTrapStates();
  const sample = WORLD_TRAP_DEFS[0];

  // Approach into discovery range but outside trigger
  const disc = evaluateTrapProximity(sample.x + 8, sample.z, states, 14);
  assert.equal(disc.newlyDiscovered.length, 1);
  assert.equal(disc.triggered.length, 0);
  assert.equal(states[sample.id].discovered, true);

  // Move into disarm range
  const disarmRes = evaluateTrapProximity(sample.x + 2.0, sample.z, states, 14);
  assert.equal(disarmRes.nearestDisarmable?.id, sample.id);
  assert.equal(disarmRes.triggered.length, 0);

  // Disarm works once
  assert.equal(disarmTrap(states, sample.id), true);
  assert.equal(states[sample.id].status, 'disarmed');
  assert.equal(disarmTrap(states, sample.id), false);
  assert.equal(springTrap(states, sample.id), false);

  // Second trap springs on contact and stays sprung
  const t2 = WORLD_TRAP_DEFS[1];
  const trig = evaluateTrapProximity(t2.x, t2.z, states, 14);
  assert.ok(trig.triggered.some((d) => d.id === t2.id));
  assert.equal(springTrap(states, t2.id), true);
  assert.equal(states[t2.id].status, 'sprung');
  assert.equal(springTrap(states, t2.id), false);
});
