import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORY_NOTES,
  STORY_RELICS,
  TOTAL_STORY_NOTES,
  TOTAL_STORY_RELICS,
  TRAIL_SIGNPOSTS,
  computeSignArmYaw,
  evaluateStoryProgress,
} from './valleyStory';

test('all story relics, notes, and signposts have unique IDs and finite world coordinates', () => {
  const ids = new Set<string>();
  for (const r of STORY_RELICS) {
    assert.equal(ids.has(r.id), false, `Duplicate relic id: ${r.id}`);
    ids.add(r.id);
    assert.ok(Number.isFinite(r.x) && Number.isFinite(r.z));
    assert.ok(r.summary.length > 20);
  }
  for (const n of STORY_NOTES) {
    assert.equal(ids.has(n.id), false, `Duplicate note id: ${n.id}`);
    ids.add(n.id);
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.z));
    assert.ok(n.body.length > 30);
  }
  for (const s of TRAIL_SIGNPOSTS) {
    assert.equal(ids.has(s.id), false, `Duplicate signpost id: ${s.id}`);
    ids.add(s.id);
    assert.ok(s.arms.length >= 2);
  }
  assert.equal(TOTAL_STORY_RELICS, 4);
  assert.equal(TOTAL_STORY_NOTES, 8);
});

test('story progression transitions cleanly from Act I -> II -> III -> IV', () => {
  const relics = new Set<string>();
  const notes = new Set<string>();

  const act1 = evaluateStoryProgress(relics, notes, 0, 5);
  assert.equal(act1.act, 1);
  assert.deepEqual(act1.activeCompassIds, ['note-crossroads']);

  notes.add('note-crossroads');
  const act2 = evaluateStoryProgress(relics, notes, 0, 5);
  assert.equal(act2.act, 2);
  assert.equal(act2.act2Found, 0);
  assert.equal(act2.activeCompassIds.length, 3);

  relics.add('relic-lookout');
  relics.add('relic-sawmill');
  const act2Mid = evaluateStoryProgress(relics, notes, 2, 5);
  assert.equal(act2Mid.act, 2);
  assert.equal(act2Mid.act2Found, 2);
  assert.deepEqual(act2Mid.activeCompassIds, ['relic-swamp']);

  relics.add('relic-swamp');
  const act3 = evaluateStoryProgress(relics, notes, 2, 5);
  assert.equal(act3.act, 3);
  assert.deepEqual(act3.activeCompassIds, ['relic-crypt']);

  relics.add('relic-crypt');
  const act4Waiting = evaluateStoryProgress(relics, notes, 4, 5);
  assert.equal(act4Waiting.act, 4);
  assert.equal(act4Waiting.trueEndingReady, true);
  assert.ok(act4Waiting.objectiveText.includes('1'));

  const act4Ready = evaluateStoryProgress(relics, notes, 5, 5);
  assert.equal(act4Ready.act, 4);
  assert.equal(act4Ready.trueEndingReady, true);
  assert.equal(act4Ready.activeCompassIds.length, 0);
});

test('computeSignArmYaw aims accurately east (+X) and north (-Z)', () => {
  const east = computeSignArmYaw(0, 0, 100, 0);
  assert.ok(Math.abs(east) < 1e-6);
  const north = computeSignArmYaw(0, 0, 0, -100);
  assert.ok(Math.abs(north - Math.PI / 2) < 1e-6);
});
