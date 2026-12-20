import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CABIN_DIM,
  CABIN_SPECS,
  LANDMARK_POSITIONS,
  PLAYER_RADIUS,
  SPAWN_POINT,
  TOTAL_FUSES,
  WORLD_RADIUS,
  bearingDeg,
  buildCompassTargets,
  buildLandmarkColliders,
  cabinLocalToWorld,
  computeDetectionRange,
  createInitialInteractables,
  generateWorldProps,
  groundHeightAt,
  hasLineOfSight,
  normalizeAngleDeg,
  pathMaskAt,
  resolveCameraSpringArm,
  resolveCollisions,
  surfaceTypeAt,
  walkHeightAt,
} from './physics';

test('terrain heightfield is continuous and finite across expanded playable valley', () => {
  assert.ok(WORLD_RADIUS >= 95, 'Valley radius should be expanded');
  for (let x = -90; x <= 90; x += 15) {
    for (let z = -90; z <= 90; z += 15) {
      const h = groundHeightAt(x, z);
      assert.equal(Number.isFinite(h), true, `Non-finite height at ${x},${z}`);
    }
  }
  // Outer cliffs rise substantially above valley center
  assert.ok(groundHeightAt(110, 0) > groundHeightAt(0, 0) + 4);
  assert.ok(groundHeightAt(0, -110) > groundHeightAt(0, 0) + 4);
});

test('all 4 cabins are hollow, enterable via clear doorways, block exterior walls, and elevate floor height', () => {
  assert.equal(CABIN_SPECS.length, 4);
  const { circles, obbs } = buildLandmarkColliders();

  for (const spec of CABIN_SPECS) {
    const outsidePorch = cabinLocalToWorld(spec, CABIN_DIM.centerX - CABIN_DIM.halfW - 3.6, 0);
    const onPorch = cabinLocalToWorld(spec, CABIN_DIM.centerX - CABIN_DIM.halfW - 1.1, 0);
    const threshold = cabinLocalToWorld(spec, CABIN_DIM.centerX - CABIN_DIM.halfW, 0);
    const interiorCenter = cabinLocalToWorld(spec, CABIN_DIM.centerX - 0.6, -0.3);

    // Clear unobstructed path straight through front doorway onto the rug
    assert.equal(
      hasLineOfSight(outsidePorch.x, outsidePorch.z, interiorCenter.x, interiorCenter.z, obbs),
      true,
      `Doorway must be unobstructed for ${spec.name}`
    );
    const resThresh = resolveCollisions(threshold.x, threshold.z, PLAYER_RADIUS, circles, obbs);
    assert.equal(resThresh.collided, false, `Door threshold must be walkable for ${spec.name}`);

    const resCenter = resolveCollisions(interiorCenter.x, interiorCenter.z, PLAYER_RADIUS, circles, obbs);
    assert.equal(resCenter.collided, false, `Interior center must be hollow/walkable for ${spec.name}`);

    // Back wall must block solid line-of-sight
    const behindBack = cabinLocalToWorld(spec, CABIN_DIM.centerX + CABIN_DIM.halfW + 2.0, 0);
    assert.equal(
      hasLineOfSight(interiorCenter.x, interiorCenter.z, behindBack.x, behindBack.z, obbs),
      false,
      `Back wall must block LOS for ${spec.name}`
    );

    // Floor height rises smoothly above base terrain inside cabin and porch
    const baseTerrain = groundHeightAt(spec.x, spec.z);
    assert.ok(
      walkHeightAt(interiorCenter.x, interiorCenter.z) >= baseTerrain + CABIN_DIM.floorY,
      `Interior floor must be elevated for ${spec.name}`
    );
    assert.ok(
      walkHeightAt(onPorch.x, onPorch.z) >= baseTerrain + CABIN_DIM.floorY * 0.8,
      `Porch deck must be elevated for ${spec.name}`
    );
    assert.equal(
      surfaceTypeAt(interiorCenter.x, interiorCenter.z),
      'wood',
      `Interior surface must register as wood for ${spec.name}`
    );
  }
});

test('spawn point sits on an open clear path facing unobstructed north', () => {
  const { circles, obbs } = buildLandmarkColliders();
  const props = generateWorldProps();
  const allCircles = [...circles, ...props.treeColliders, ...props.boulderColliders];

  const resolved = resolveCollisions(SPAWN_POINT.x, SPAWN_POINT.z, PLAYER_RADIUS, allCircles, obbs);
  assert.equal(resolved.collided, false, 'Spawn must not overlap any collider');
  assert.ok(pathMaskAt(SPAWN_POINT.x, SPAWN_POINT.z) > 0.7, 'Spawn should be on the gravel path');

  // Check clear sightline through the iron gate ahead
  const los = hasLineOfSight(SPAWN_POINT.x, SPAWN_POINT.z, 0, 12, obbs);
  assert.equal(los, true, 'Sightline from spawn through gate must be clear');
});

test('collision solver ejects player smoothly from circle and OBB obstacles', () => {
  const resCircle = resolveCollisions(0.1, 0, 0.5, [{ x: 0, z: 0, r: 1.0 }], []);
  assert.equal(resCircle.collided, true);
  assert.ok(Math.hypot(resCircle.x, resCircle.z) >= 1.49);

  const resObb = resolveCollisions(0, 0.2, 0.5, [], [{ x: 0, z: 0, halfW: 2, halfD: 1, rotY: 0 }]);
  assert.equal(resObb.collided, true);
  assert.ok(resObb.z >= 1.49);
});

test('line-of-sight blocks through solid walls and passes through open gaps', () => {
  const obbs = [{ x: 0, z: 0, halfW: 3, halfD: 0.5, rotY: 0, kind: 'wall' as const }];
  assert.equal(hasLineOfSight(0, 5, 0, -5, obbs), false);
  assert.equal(hasLineOfSight(6, 5, 6, -5, obbs), true);
  const fence = [{ x: 0, z: 0, halfW: 3, halfD: 0.2, rotY: 0, kind: 'fence' as const }];
  assert.equal(hasLineOfSight(0, 5, 0, -5, fence), true);
});

test('compass bearing and target switching from fuses to generator works accurately', () => {
  assert.equal(Math.round(bearingDeg(0, 0, 0, -10)), 0); // North
  assert.equal(Math.round(bearingDeg(0, 0, 10, 0)), 90); // East
  assert.equal(Math.round(normalizeAngleDeg(270)), -90);

  const items = createInitialInteractables();
  const fuses = items.filter((i) => i.kind === 'fuse');
  assert.equal(fuses.length, TOTAL_FUSES);

  const midTargets = buildCompassTargets(0, 0, 0, items, 2);
  assert.ok(midTargets.length >= 1);
  assert.equal(midTargets.every((t) => t.kind === 'fuse'), true);

  const endTargets = buildCompassTargets(0, 0, 0, items, TOTAL_FUSES);
  assert.equal(endTargets.length, 1);
  assert.equal(endTargets[0].kind, 'generator');
  assert.ok(
    Math.abs(endTargets[0].distance - Math.hypot(LANDMARK_POSITIONS.generator.x - 1.5, LANDMARK_POSITIONS.generator.z + 2.5)) < 0.01
  );
});

test('stealth crouch and flashlight toggle materially change enemy detection range', () => {
  const loud = computeDetectionRange('stalker', true, false, true);
  const walk = computeDetectionRange('stalker', true, false, false);
  const stealth = computeDetectionRange('stalker', false, true, false);
  assert.ok(loud > walk);
  assert.ok(walk > stealth);
});

test('3rd-person camera spring-arm clears walls, tree trunks, and terrain', () => {
  const obbs = [{ x: 0, z: 2, halfW: 3, halfD: 0.4, rotY: 0, kind: 'wall' as const }];
  const wallHit = resolveCameraSpringArm(0, 1.6, 0, 0, 1.6, 4, [], obbs, 0.3);
  assert.ok(wallHit.hitFraction < 0.5, 'Spring arm must stop before clipping through solid wall');
  assert.ok(wallHit.z < 1.5, 'Camera Z must remain in front of wall face');

  const trunkHit = resolveCameraSpringArm(0, 1.6, 0, 0, 1.6, 4, [{ x: 0, z: 2, r: 0.5 }], [], 0.3);
  assert.ok(trunkHit.hitFraction < 0.5, 'Spring arm must pull in ahead of tree trunk');

  const openHit = resolveCameraSpringArm(0, 1.6, 0, 0, -4.0, 3, [], [], 0.3);
  assert.equal(openHit.hitFraction, 1.0, 'Unobstructed spring arm extends full length');
  assert.ok(openHit.y >= groundHeightAt(0, 3) + 0.4, 'Camera stays cleanly above ground heightfield');
});
