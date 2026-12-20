import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdaptiveVerticalFov,
  computeAoSize,
  computeCameraFraming,
  computePhysicalSize,
} from './viewportMath.ts';

function horizontalFovDeg(vFovDeg: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((vFovDeg * Math.PI) / 360) * aspect) * 180) / Math.PI;
}

test('computeAdaptiveVerticalFov leaves portrait and standard 16:9 untouched', () => {
  assert.equal(computeAdaptiveVerticalFov(62, 412 / 915), 62);
  assert.equal(computeAdaptiveVerticalFov(69, 412 / 915), 69);
  assert.equal(computeAdaptiveVerticalFov(62, 4 / 3), 62);
  assert.equal(computeAdaptiveVerticalFov(62, 16 / 9), 62);
});

test('computeAdaptiveVerticalFov caps extreme horizontal FOV on 20:9 landscape phones', () => {
  const aspect = 915 / 412;
  const walkVfov = computeAdaptiveVerticalFov(62, aspect);
  const sprintVfov = computeAdaptiveVerticalFov(69, aspect);
  const carVfov = computeAdaptiveVerticalFov(75, aspect);

  assert.ok(walkVfov < 52 && walkVfov > 48, `expected ~49.5°, got ${walkVfov}`);
  assert.ok(Math.abs(horizontalFovDeg(walkVfov, aspect) - 94) < 0.05);
  assert.ok(sprintVfov > walkVfov, 'sprint FOV kick must remain visible in ultrawide landscape');
  assert.ok(carVfov > sprintVfov, 'vehicle high-speed FOV kick must remain visible');
  assert.ok(horizontalFovDeg(carVfov, aspect) < 103);
});

test('computeAdaptiveVerticalFov honors safety floor on absurdly wide aspects', () => {
  assert.equal(computeAdaptiveVerticalFov(62, 5.0), 42);
});

test('computePhysicalSize always produces floored integer pixel dimensions', () => {
  const res = computePhysicalSize(915, 412, 1.25);
  assert.deepEqual(res, {
    width: 915,
    height: 412,
    pixelWidth: 1143,
    pixelHeight: 515,
  });
  assert.ok(Number.isInteger(res.pixelWidth));
  assert.ok(Number.isInteger(res.pixelHeight));
});

test('computeAoSize scales from physical pixels rather than logical CSS pixels', () => {
  const phys = computePhysicalSize(915, 412, 1.25);
  const ao = computeAoSize(phys.pixelWidth, phys.pixelHeight, 0.42);
  assert.deepEqual(ao, { width: 480, height: 216 });
  assert.ok(ao.height > 200, 'mobile landscape AO height should stay sharp above 200px');
});

test('computeCameraFraming pulls back gently on ultrawide landscape', () => {
  const p = computeCameraFraming(412 / 915);
  const d = computeCameraFraming(16 / 9);
  const u = computeCameraFraming(915 / 412);
  assert.equal(p.isPortrait, true);
  assert.equal(p.onFootBaseDist, 3.55);
  assert.equal(d.isUltrawideLandscape, false);
  assert.equal(u.isUltrawideLandscape, true);
  assert.ok(u.onFootBaseDist > d.onFootBaseDist);
  assert.ok(u.vehicleBaseDist > d.vehicleBaseDist);
});
