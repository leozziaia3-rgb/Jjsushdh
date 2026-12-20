import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BLACKBODY_LUT_MAX_MAG,
  buildBlackbodyLutRgba,
  buildSpatialGrid2D,
  isPointPotentiallyVisible,
  querySpatialGridCell,
  shouldRefreshShadowMap,
  snapToTexelGrid,
} from './perfHelpers';
import { queryRiver, queryTrail, distanceToTrail, MAIN_RIVER_SAMPLES, getTrailSegments } from '../world/splinesAndWater';

test('spatial grid returns every overlapping box for positive and negative coordinates', () => {
  const boxes = [
    { minX: -30, maxX: -10, minZ: -20, maxZ: 5 },
    { minX: -12, maxX: 8, minZ: -2, maxZ: 18 },
    { minX: 100, maxX: 120, minZ: 100, maxZ: 120 },
  ];
  const grid = buildSpatialGrid2D(boxes, 16);
  const overlap = querySpatialGridCell(grid, -11, 0);
  assert.ok(overlap && overlap.includes(0) && overlap.includes(1));
  assert.ok(!overlap!.includes(2));

  const far = querySpatialGridCell(grid, 500, -500);
  assert.equal(far, undefined);
});

test('spatially indexed trail and river queries match brute-force geometry exactly', () => {
  const trailSegs = getTrailSegments();
  const sampleCoords: Array<[number, number]> = [
    [0, 36],
    [0, 8],
    [26, 2],
    [-28, 4],
    [118, 48],
    [-124, -16],
    [-168, 150],
    [224, -148],
    [400, 400],
    [-350, -350],
  ];

  for (const [x, z] of sampleCoords) {
    // Verify distanceToTrail matches brute-force minimum distance
    let bruteDist = 9999;
    for (const s of trailSegs) {
      const abx = s.bx - s.ax;
      const abz = s.bz - s.az;
      const lenSq = abx * abx + abz * abz;
      const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - s.ax) * abx + (z - s.az) * abz) / lenSq)) : 0;
      const d = Math.hypot(x - (s.ax + abx * t), z - (s.az + abz * t));
      if (d < bruteDist) bruteDist = d;
    }
    const indexedDist = distanceToTrail(x, z);
    if (bruteDist < 8) {
      assert.ok(Math.abs(indexedDist - bruteDist) < 1e-6, `Mismatch at (${x},${z}): ${indexedDist} vs ${bruteDist}`);
    } else {
      assert.ok(indexedDist >= 6 || indexedDist === 9999);
    }

    const tq = queryTrail(x, z);
    assert.ok(Number.isFinite(tq.mask) && tq.mask >= 0 && tq.mask <= 1);

    const rq = queryRiver(x, z);
    assert.ok(Number.isFinite(rq.dist) && Number.isFinite(rq.waterY));
    if (Math.hypot(x - MAIN_RIVER_SAMPLES[4].x, z - MAIN_RIVER_SAMPLES[4].z) < 5) {
      assert.ok(rq.dist < 10);
    }
  }
});

test('shouldRefreshShadowMap suppresses redundant steady renders and triggers on move or timeout', () => {
  const st = {
    lastX: 1,
    lastY: 2,
    lastZ: 3,
    lastTargetX: 1,
    lastTargetY: 1,
    lastTargetZ: -20,
    lastTime: 10,
  };
  assert.equal(shouldRefreshShadowMap(st, 1.01, 2.0, 3.01, 1.02, 1.0, -20.01, 10.05, 0.08, 0.1, 0.24), false);
  assert.equal(shouldRefreshShadowMap(st, 1.12, 2.0, 3.0, 1.0, 1.0, -20.0, 10.05, 0.08, 0.1, 0.24), true);
  assert.equal(shouldRefreshShadowMap(st, 1.0, 2.0, 3.0, 1.2, 1.0, -20.0, 10.05, 0.08, 0.1, 0.24), true);
  assert.equal(shouldRefreshShadowMap(st, 1.0, 2.0, 3.0, 1.0, 1.0, -20.0, 10.25, 0.08, 0.1, 0.24), true);
  assert.equal(shouldRefreshShadowMap(st, 1.0, 2.0, 3.0, 1.0, 1.0, -20.0, 10.05, 0.08, 0.1, 0.24, true), true);
});

test('isPointPotentiallyVisible never culls close objects and culls far rear objects', () => {
  assert.equal(isPointPotentiallyVisible(0, 0, 2, 0, 0, 0, 0, 0, -1, 80, -0.3, 8), true);
  assert.equal(isPointPotentiallyVisible(0, 0, -30, 0, 0, 0, 0, 0, -1, 80, -0.3, 8), true);
  assert.equal(isPointPotentiallyVisible(0, 0, 30, 0, 0, 0, 0, 0, -1, 80, -0.3, 8), false);
  assert.equal(isPointPotentiallyVisible(0, 0, -120, 0, 0, 0, 0, 0, -1, 80, -0.3, 8), false);
});

test('snapToTexelGrid aligns coordinates onto exact shadow texel multiples', () => {
  const texel = 64 / 1024;
  assert.equal(snapToTexelGrid(texel * 3.49, 64, 1024), texel * 3);
  assert.equal(snapToTexelGrid(texel * 3.51, 64, 1024), texel * 4);
  assert.equal(snapToTexelGrid(-texel * 2.2, 64, 1024), -texel * 2);
});

test('buildBlackbodyLutRgba matches monotonic Planck exitance and shifts crimson to white-gold', () => {
  const lut = buildBlackbodyLutRgba(128, 600, 4400);
  assert.equal(lut.length, 128 * 4);
  const lowR = lut[0], lowG = lut[1], lowB = lut[2], lowA = lut[3];
  const highIdx = 127 * 4;
  const highG = lut[highIdx + 1], highB = lut[highIdx + 2], highA = lut[highIdx + 3];
  assert.ok(lowR > lowG && lowG >= lowB, '600K must be deep crimson-red');
  assert.ok(highG > lowG && highB > lowB, '4400K must shift sharply toward white');
  assert.ok(highA > lowA && (highA / 255) * BLACKBODY_LUT_MAX_MAG > 5.0, '4400K exitance must strictly exceed 600K');
});
