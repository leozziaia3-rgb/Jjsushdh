import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CharacterFogWakeTracker,
  evalCharacterFogInteraction,
  MAX_FOG_WAKE_NODES,
} from './characterFogWake';

test('character body parts fog smoothly above boots while ground mist lingers near hem', () => {
  const tracker = new CharacterFogWakeTracker();
  tracker.reset(0, 0, 0);
  const snap = tracker.getSnapshot();

  const atAnkles = evalCharacterFogInteraction(0, 0.12, 0, snap, 0.5);
  const atTorso = evalCharacterFogInteraction(0, 1.05, 0, snap, 0.5);
  const atHood = evalCharacterFogInteraction(0, 1.65, 0, snap, 0.5);
  const highAbove = evalCharacterFogInteraction(0, 3.8, 0, snap, 0.5);
  const farAway = evalCharacterFogInteraction(8.0, 1.0, 0, snap, 0.5);

  assert.ok(atTorso.densityMul < atAnkles.densityMul, 'torso should clear more fog than ankle/hem');
  assert.ok(atHood.densityMul < 0.35, 'hood silhouette should remain clearly legible');
  assert.ok(atAnkles.densityMul > 0.4 && atAnkles.densityMul < 0.85, 'ground mist should linger around boots');
  assert.equal(highAbove.densityMul, 1.0, 'fog high above player must stay unaffected');
  assert.equal(farAway.densityMul, 1.0, 'fog far from player must stay unaffected');
});

test('vertical profile is strictly continuous with zero hard horizontal slice cutoffs', () => {
  const tracker = new CharacterFogWakeTracker();
  tracker.reset(0, 0, 0);
  const snap = tracker.getSnapshot();

  let prev = evalCharacterFogInteraction(0.25, -0.5, 0.1, snap, 0.5).densityMul;
  for (let y = -0.45; y <= 3.5; y += 0.05) {
    const cur = evalCharacterFogInteraction(0.25, y, 0.1, snap, 0.5).densityMul;
    assert.ok(Number.isFinite(cur));
    assert.ok(
      Math.abs(cur - prev) < 0.08,
      `Hard vertical jump detected at y=${y.toFixed(2)}: ${prev.toFixed(3)} -> ${cur.toFixed(3)}`
    );
    prev = cur;
  }
});

test('moving character generates shoulder vortex ridge and wind-drifted trailing wake', () => {
  const tracker = new CharacterFogWakeTracker();
  tracker.reset(0, 0, 0);

  // Sprint north (-Z) across ~3m in small timesteps
  let z = 0;
  for (let i = 0; i < 40; i++) {
    z -= 5.0 * 0.016;
    tracker.update(0.016, 0, 0, z, 0, -5.0, false, 3.0, 0);
  }

  const snap = tracker.getSnapshot();
  assert.ok(snap.speed01 > 0.85, 'expected smoothed sprint speed close to 1');
  const activeNodes = snap.wakeNodes.filter((n) => n.strength > 0.05);
  assert.ok(activeNodes.length >= 3 && activeNodes.length <= MAX_FOG_WAKE_NODES);

  // Trailing wake behind player stays parted
  const behind = evalCharacterFogInteraction(0, 1.0, z + 1.4, snap, 0.5);
  assert.ok(behind.densityMul < 0.65, `expected parted wake behind player, got ${behind.densityMul}`);

  // Flanking shoulder zone slightly behind player picks up compressed swirling ridge
  const flank = evalCharacterFogInteraction(1.15, 1.15, z + 0.6, snap, 0.5);
  assert.ok(flank.swirlAmt > 0.25, `expected active shoulder swirl, got ${flank.swirlAmt}`);
  assert.ok(flank.densityMul > behind.densityMul + 0.35);

  // Let time pass while standing still -> wake nodes drift downwind (+X) and decay cleanly
  const startNodeX = activeNodes[0].x;
  for (let i = 0; i < 240; i++) {
    tracker.update(0.02, 0, 0, z, 0, 0, false, 4.0, 0);
  }
  const decayed = tracker.getSnapshot();
  assert.ok(decayed.wakeNodes.every((n) => n.strength === 0), 'wake nodes must fully decay over time');
  assert.ok(decayed.wakeNodes.some((n) => n.x > startNodeX), 'wake nodes should drift downwind before fading');
});

test('crouching smoothly lowers the fog clearing height envelope', () => {
  const tracker = new CharacterFogWakeTracker();
  tracker.reset(0, 0, 0);
  const standH = tracker.playerHeight;
  for (let i = 0; i < 40; i++) {
    tracker.update(0.02, 0, 0, 0, 0, 0, true, 0, 0);
  }
  assert.ok(tracker.playerHeight < standH - 0.5);
  assert.ok(tracker.playerHeight > 1.2);
});
