import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTerrainNormal,
  computeVerticalDescentProgress,
  computeVerticalDropCoords,
  evaluateDoubleFlashLight,
  evaluateLightningPhase,
  evaluateLightningRestrike,
  generateFractalLightning,
  generateGroundCrawlers,
} from './meteorVfxMath.ts';

test('computeVerticalDropCoords enforces pure vertical drop with zero diagonal offset', () => {
  const drop = computeVerticalDropCoords(14.5, -2.0, -38.25, 96);
  assert.equal(drop.startX, drop.targetX);
  assert.equal(drop.startZ, drop.targetZ);
  assert.equal(drop.startY, drop.targetY + 96);
});

test('computeVerticalDescentProgress is strictly monotonic from 0 to 1 with accelerating plunge', () => {
  assert.equal(computeVerticalDescentProgress(0), 0);
  assert.equal(computeVerticalDescentProgress(1), 1);
  let prev = -1;
  for (let i = 0; i <= 20; i++) {
    const p = computeVerticalDescentProgress(i / 20);
    assert.ok(p >= prev, `non-monotonic at step ${i}: ${p} < ${prev}`);
    prev = p;
  }
  const earlyDelta = computeVerticalDescentProgress(0.2) - computeVerticalDescentProgress(0.0);
  const lateDelta = computeVerticalDescentProgress(1.0) - computeVerticalDescentProgress(0.8);
  assert.ok(lateDelta > earlyDelta * 3, `expected steep late acceleration: ${lateDelta} vs ${earlyDelta}`);
});

test('computeTerrainNormal returns upward unit vector tilted perpendicular to slope', () => {
  const flat = computeTerrainNormal(5, 5, 5, 5, 0.5);
  assert.ok(Math.abs(flat[0]) < 1e-6 && Math.abs(flat[1] - 1) < 1e-6 && Math.abs(flat[2]) < 1e-6);

  // Slopes upward toward +X => normal tilts toward -X
  const tilted = computeTerrainNormal(4, 6, 5, 5, 0.5);
  const len = Math.hypot(tilted[0], tilted[1], tilted[2]);
  assert.ok(Math.abs(len - 1) < 1e-5, `normal not unit length: ${len}`);
  assert.ok(tilted[0] < -0.5, `expected -X tilt on +X uphill slope, got ${tilted[0]}`);
  assert.ok(tilted[1] > 0, 'normal must always point upward');
});

test('evaluateLightningRestrike produces distinct multi-pulse flicker bounded in [0, 1]', () => {
  assert.equal(evaluateLightningRestrike(-0.01, 0.3, 3, 0.2), 0);
  assert.equal(evaluateLightningRestrike(0.31, 0.3, 3, 0.2), 0);
  let peak = 0;
  let valleyAfterPeak = 1;
  for (let i = 0; i < 60; i++) {
    const v = evaluateLightningRestrike((i / 60) * 0.3, 0.3, 3, 0.5);
    assert.ok(v >= 0 && v <= 1, `out of bounds: ${v}`);
    if (i < 16 && v > peak) peak = v;
    if (i > 12 && i < 24 && v < valleyAfterPeak) valleyAfterPeak = v;
  }
  assert.ok(peak > 0.65, `expected strong initial stroke peak, got ${peak}`);
  assert.ok(valleyAfterPeak < peak * 0.75, 'expected distinct dark valley between re-strike pulses');
});

test('evaluateLightningPhase choreographs stepped leader -> return stroke -> restrike -> bead afterglow', () => {
  const leaderEarly = evaluateLightningPhase(0.02, 0.4, 3, 0.4);
  const leaderLate = evaluateLightningPhase(0.075, 0.4, 3, 0.4);
  const ret = evaluateLightningPhase(0.11, 0.4, 3, 0.4);
  const restrike = evaluateLightningPhase(0.20, 0.4, 3, 0.4);
  const glow = evaluateLightningPhase(0.35, 0.4, 3, 0.4);
  const done = evaluateLightningPhase(0.45, 0.4, 3, 0.4);

  assert.equal(leaderEarly.phase, 'leader');
  assert.ok(leaderLate.leaderProgress > leaderEarly.leaderProgress, 'leader must descend progressively');
  assert.equal(leaderEarly.returnFlash, 0);

  assert.equal(ret.phase, 'return');
  assert.ok(ret.returnFlash > 0.5, 'return stroke must flash brightly');
  assert.ok(ret.returnFront > 0, 'return front must climb upward from ground');

  assert.equal(restrike.phase, 'restrike');
  assert.equal(glow.phase, 'afterglow');
  assert.ok(glow.beadGlow > 0.1, 'afterglow must linger in glowing plasma beads');
  assert.equal(done.phase, 'done');
  assert.equal(done.intensity, 0);
});

test('evaluateDoubleFlashLight exhibits prompt blue-white flash, occlusion dip, and amber surge', () => {
  const prompt = evaluateDoubleFlashLight(0.025);
  const dip = evaluateDoubleFlashLight(0.095);
  const surge = evaluateDoubleFlashLight(0.24);
  assert.ok(prompt.intensity > 0.7, 'prompt flash should be bright');
  assert.ok(prompt.b > 0.7, 'prompt flash should be ionized blue-white');
  assert.ok(dip.intensity < prompt.intensity * 0.4, 'dust dip should darken briefly between flashes');
  assert.ok(surge.intensity > dip.intensity, 'second thermal surge should rise after dip');
  assert.ok(surge.r > surge.b * 3, 'thermal surge should shift deep amber-gold');
});

test('generateFractalLightning produces high-density tapered trunk, finer branches, progress & beads', () => {
  const maxSegs = 220;
  const segs = new Float32Array(maxSegs * 6);
  const widths = new Float32Array(maxSegs);
  const depths = new Float32Array(maxSegs);
  const progs = new Float32Array(maxSegs);
  const beads = new Float32Array(maxSegs);

  const resA = generateFractalLightning(0, 94, 0, 0, 0, 0, 10.5, 42, maxSegs, segs, widths, depths, progs, beads);
  assert.ok(resA.segmentCount > 45, `expected rich high-density fractal bolt (>45 segs), got ${resA.segmentCount}`);

  let trunkCount = 0;
  let maxTrunkW = 0;
  let branchCount = 0;
  let maxBranchW = 0;
  for (let i = 0; i < resA.segmentCount; i++) {
    assert.ok(progs[i] >= 0 && progs[i] <= 1, `progress out of range: ${progs[i]}`);
    assert.ok(beads[i] >= 0 && beads[i] <= 1, `bead out of range: ${beads[i]}`);
    if (depths[i] === 0) {
      trunkCount++;
      if (widths[i] > maxTrunkW) maxTrunkW = widths[i];
    } else {
      branchCount++;
      if (widths[i] > maxBranchW) maxBranchW = widths[i];
    }
  }
  assert.ok(trunkCount >= 32, `expected >= 32 finely kinked trunk segments, got ${trunkCount}`);
  assert.ok(branchCount > 0, 'expected secondary/tertiary branches');
  assert.ok(maxBranchW < maxTrunkW * 0.75, 'branches must be noticeably thinner than primary trunk');

  const segsB = new Float32Array(maxSegs * 6);
  const widthsB = new Float32Array(maxSegs);
  const depthsB = new Float32Array(maxSegs);
  const resB = generateFractalLightning(0, 94, 0, 0, 0, 0, 10.5, 42, maxSegs, segsB, widthsB, depthsB);
  assert.equal(resB.segmentCount, resA.segmentCount);
  assert.equal(segsB[0], segs[0]);
});

test('generateGroundCrawlers hugs terrain heightfield with radial arcs', () => {
  const maxSegs = 40;
  const segs = new Float32Array(maxSegs * 6);
  const widths = new Float32Array(maxSegs);
  const depths = new Float32Array(maxSegs);
  const progs = new Float32Array(maxSegs);
  const beads = new Float32Array(maxSegs);
  const flatY = (x: number, z: number) => 2.5 + x * 0.1 + z * 0.05;

  const res = generateGroundCrawlers(3, -4, 7.5, 19.2, maxSegs, flatY, segs, widths, depths, progs, beads);
  assert.ok(res.segmentCount >= 12, `expected multiple ground crawler segments, got ${res.segmentCount}`);
  for (let i = 0; i < res.segmentCount; i++) {
    const o = i * 6;
    const expectedY = flatY(segs[o], segs[o + 2]);
    assert.ok(Math.abs(segs[o + 1] - expectedY) < 0.45, 'crawler must stay hugged to terrain slope');
    assert.ok(progs[i] >= 0.88, 'crawlers must trigger right at ground-strike return moment');
  }
});
