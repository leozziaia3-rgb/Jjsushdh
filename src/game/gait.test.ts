import test from 'node:test';
import assert from 'node:assert/strict';
import {
  solveGaitPose,
  computeLegReachDown,
  strideRadPerMeter,
} from './gait.ts';

test('gait solver produces finite poses across walk, sprint, crouch and idle', () => {
  const configs = [
    { move: 0, sprint: 0, crouch: 0 },
    { move: 1, sprint: 0, crouch: 0 },
    { move: 1, sprint: 1, crouch: 0 },
    { move: 1, sprint: 0, crouch: 1 },
    { move: 0.5, sprint: 0.3, crouch: 0.2 },
  ];

  for (const w of configs) {
    for (let i = 0; i <= 24; i++) {
      const phase = (i / 24) * Math.PI * 2;
      const pose = solveGaitPose(phase, 1, w);
      assert.ok(Number.isFinite(pose.pelvisY) && pose.pelvisY > 0.35 && pose.pelvisY < 1.25);
      assert.ok(Number.isFinite(pose.leftLeg.hipX) && Number.isFinite(pose.rightLeg.kneeX));
      assert.ok(pose.leftLeg.kneeX <= 0.001 && pose.rightLeg.kneeX <= 0.001, 'knees must only bend backward (-X)');
      assert.ok(Number.isFinite(pose.leftArmX) && Number.isFinite(pose.leftElbowX));
    }
  }
});

test('walking gait shows inverted-pendulum passing rise and keeps stance boot pinned to ground', () => {
  const walkW = { move: 1, sprint: 0, crouch: 0 };
  const loadDrop = solveGaitPose(0.125 * Math.PI * 2, 1, walkW);
  const midStance = solveGaitPose(0.25 * Math.PI * 2, 1, walkW);

  // Pelvis must be HIGHER at mid-stance vertical passing than at loading-response weight acceptance
  assert.ok(
    midStance.pelvisY > loadDrop.pelvisY + 0.03,
    `Expected midStance pelvisY (${midStance.pelvisY.toFixed(3)}) > loadDrop (${loadDrop.pelvisY.toFixed(3)})`
  );

  // Ground contact check: lowest boot sole stays planted at y = 0 (tolerance < 2 mm)
  for (let i = 0; i < 16; i++) {
    const p = (i / 16) * Math.PI * 2;
    const pose = solveGaitPose(p, 1, walkW);
    const maxReach = Math.max(computeLegReachDown(pose.leftLeg), computeLegReachDown(pose.rightLeg));
    assert.ok(Math.abs(pose.pelvisY - maxReach) < 0.002, 'stance boot must rest flush on ground while walking');
  }
});

test('walk shows heel-strike dorsiflexion and toe-off plantarflexion', () => {
  const walkW = { move: 1, sprint: 0, crouch: 0 };
  const strike = solveGaitPose(0, 1, walkW);
  const toeOff = solveGaitPose(0.5 * Math.PI * 2, 1, walkW);
  assert.ok(strike.leftLeg.ankleX > 0.1, 'toes should lift UP (dorsiflex) at heel strike');
  assert.ok(toeOff.leftLeg.ankleX < -0.25, 'toes should push DOWN (plantarflex) at toe-off');
});

test('sprint drives deeper knee heel-kick, forward lean, elbow tuck, and brief flight lift than walk', () => {
  const walkW = { move: 1, sprint: 0, crouch: 0 };
  const runW = { move: 1, sprint: 1, crouch: 0 };

  let walkMaxKneeFlex = 0;
  let runMaxKneeFlex = 0;
  let runMaxFlight = 0;
  let runMaxElbow = 0;
  for (let i = 0; i < 32; i++) {
    const p = (i / 32) * Math.PI * 2;
    const pw = solveGaitPose(p, 1, walkW);
    const pr = solveGaitPose(p, 1, runW);
    walkMaxKneeFlex = Math.max(walkMaxKneeFlex, -pw.leftLeg.kneeX);
    runMaxKneeFlex = Math.max(runMaxKneeFlex, -pr.leftLeg.kneeX);
    runMaxFlight = Math.max(runMaxFlight, pr.flightLift);
    runMaxElbow = Math.max(runMaxElbow, pr.leftElbowX);
  }

  assert.ok(walkMaxKneeFlex > 0.85, `walk swing knee flexion ${walkMaxKneeFlex.toFixed(2)} rad`);
  assert.ok(runMaxKneeFlex > 1.45, `sprint heel kick ${runMaxKneeFlex.toFixed(2)} rad`);
  assert.ok(runMaxKneeFlex > walkMaxKneeFlex + 0.4, 'sprint knee kick must significantly exceed walk');
  assert.ok(runMaxFlight > 0.03, 'sprint should include athletic airborne lift');
  assert.ok(runMaxElbow > 1.3, 'sprint arm pump should hold bent athletic elbow');
  assert.ok(solveGaitPose(0, 1, runW).spineRotX < solveGaitPose(0, 1, walkW).spineRotX - 0.15, 'sprint leans deeper forward');
});

test('gait wraps seamlessly across 0 -> 2π boundary and strideRate scales smoothly', () => {
  const w = { move: 1, sprint: 0.6, crouch: 0 };
  const a = solveGaitPose(0, 1, w);
  const b = solveGaitPose(Math.PI * 2, 1, w);
  assert.ok(Math.abs(a.pelvisY - b.pelvisY) < 1e-6);
  assert.ok(Math.abs(a.leftLeg.hipX - b.leftLeg.hipX) < 1e-6);
  assert.ok(Math.abs(a.leftLeg.kneeX - b.leftLeg.kneeX) < 1e-6);
  assert.ok(strideRadPerMeter(0, 0) > strideRadPerMeter(1, 0), 'running stride length exceeds walking stride length');
});
