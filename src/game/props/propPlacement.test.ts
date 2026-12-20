import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CABIN_TABLETOP_Y_OFFSET,
  clampSlopeTilt,
  hashId,
  resolvePickupPlacement,
} from './propPlacement';

test('hashId is deterministic and bounded in [0, 1)', () => {
  const a = hashId('fuse-crossroads');
  const b = hashId('fuse-crossroads');
  const c = hashId('bat-1');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(a >= 0 && a < 1);
  assert.ok(c >= 0 && c < 1);
});

test('indoor cabin pickups rest flush on tabletop with zero extra pedestal height', () => {
  assert.ok(Math.abs(CABIN_TABLETOP_Y_OFFSET - 1.4225) < 1e-4);
  for (const [id, kind] of [
    ['fuse-cabin', 'fuse'],
    ['bat-lumber', 'battery'],
    ['bat-infirmary', 'battery'],
  ] as const) {
    const spec = resolvePickupPlacement(id, kind);
    assert.equal(spec.restKind, 'tabletop');
    assert.equal(spec.pickupSeatY, 0);
    assert.equal(spec.alignToSlope, false);
  }
});

test('outdoor fuses sit inside pelican cases or stone altar rests with subtle LED indicators', () => {
  const outdoorFuse = resolvePickupPlacement('fuse-crossroads', 'fuse');
  assert.equal(outdoorFuse.restKind, 'pelican_case');
  assert.ok(outdoorFuse.pickupSeatY > 0.3);
  assert.ok(outdoorFuse.ledColor !== null);

  const chapelFuse = resolvePickupPlacement('fuse-chapel', 'fuse');
  assert.equal(chapelFuse.restKind, 'stone_altar');
  assert.ok(chapelFuse.pickupSeatY > 0);
});

test('outdoor batteries use crates', () => {
  const bat = resolvePickupPlacement('bat-1', 'battery');
  assert.equal(bat.restKind, 'wood_crate');
  assert.ok(bat.pickupSeatY > 0.25);
});

test('clampSlopeTilt bounds steep terrain normals safely', () => {
  const flat = clampSlopeTilt(0, 1, 0, 0.18);
  assert.equal(flat.rx, 0);
  assert.equal(flat.rz, 0);

  const steep = clampSlopeTilt(0.95, 0.3, -0.95, 0.18);
  assert.ok(Math.abs(steep.rx) <= 0.18 + 1e-9);
  assert.ok(Math.abs(steep.rz) <= 0.18 + 1e-9);
});
