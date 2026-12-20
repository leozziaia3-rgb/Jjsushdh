import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAR_DIMS,
  carForward,
  computeCarExitPosition,
  createCarState,
  stepCarPhysics,
} from './carPhysics';

const flatGround = () => 0;
const noCol = (x: number, z: number) => ({ x, z, collided: false });

test('car accelerates forward along local +Z, clamps max speed, brakes and reverses cleanly', () => {
  const car = createCarState(0, 0, 0, 0);
  for (let i = 0; i < 160; i++) {
    stepCarPhysics(car, { throttle: 1, steer: 0, handbrake: false }, 0.05, flatGround, noCol);
  }
  assert.ok(car.speed > CAR_DIMS.maxSpeed * 0.96 && car.speed <= CAR_DIMS.maxSpeed);
  assert.ok(car.z > 40, 'car should travel forward along +Z');
  assert.ok(car.wheelSpin > 10, 'wheels should rotate forward');

  // Braking triggers braking flag and decelerates cleanly
  stepCarPhysics(car, { throttle: -1, steer: 0, handbrake: false }, 0.05, flatGround, noCol);
  assert.equal(car.braking, true);

  // Sustained reverse reaches negative speed capped by maxReverseSpeed
  for (let i = 0; i < 120; i++) {
    stepCarPhysics(car, { throttle: -1, steer: 0, handbrake: false }, 0.05, flatGround, noCol);
  }
  assert.ok(car.speed < -2 && car.speed >= -CAR_DIMS.maxReverseSpeed);
  assert.equal(car.reversing, true);
});

test('steering right turns clockwise (negative yaw) and steering left turns counter-clockwise', () => {
  const rightCar = createCarState(0, 0, 0, 0);
  for (let i = 0; i < 30; i++) {
    stepCarPhysics(rightCar, { throttle: 1, steer: 1, handbrake: false }, 0.05, flatGround, noCol);
  }
  assert.ok(rightCar.yaw < -0.2, `expected negative yaw on right steer, got ${rightCar.yaw}`);
  const fwdR = carForward(rightCar.yaw);
  assert.ok(fwdR.x < 0, 'right turn from +Z should point toward -X');

  const leftCar = createCarState(0, 0, 0, 0);
  for (let i = 0; i < 30; i++) {
    stepCarPhysics(leftCar, { throttle: 1, steer: -1, handbrake: false }, 0.05, flatGround, noCol);
  }
  assert.ok(leftCar.yaw > 0.2, `expected positive yaw on left steer, got ${leftCar.yaw}`);
});

test('car aligns pitch and roll to 4-wheel terrain slope and bleeds speed on collision', () => {
  const car = createCarState(0, 0, 0, 0);
  const uphill = (_x: number, z: number) => z * 0.2;
  for (let i = 0; i < 30; i++) {
    stepCarPhysics(car, { throttle: 0, steer: 0, handbrake: false }, 0.05, uphill, noCol);
  }
  assert.ok(car.pitch < -0.1, `expected nose-up negative X pitch on +Z uphill, got ${car.pitch}`);

  car.speed = 18;
  const hitWall = (x: number, z: number) => ({ x, z: Math.min(z, 0.2), collided: z > 0.2 });
  stepCarPhysics(car, { throttle: 0.5, steer: 0, handbrake: false }, 0.05, flatGround, hitWall);
  assert.ok(car.speed < 18, 'impact should bleed speed');
});

test('computeCarExitPosition places player beside driver door and falls back when blocked', () => {
  const car = createCarState(10, 20, 0, 1.5);
  const open = computeCarExitPosition(car, noCol, () => 1.5);
  assert.ok(Math.abs(open.x - (10 + CAR_DIMS.driverDoorLocalX)) < 0.01);
  assert.equal(open.y, 1.5);

  const driverBlocked = (x: number, z: number) =>
    x < 9.5 ? { x: 10.2, z, collided: true } : { x, z, collided: false };
  const alt = computeCarExitPosition(car, driverBlocked, () => 1.5);
  assert.ok(alt.x > 11, 'should fall back to passenger side when driver door is blocked');
});

test('deep water applies realistic hydrodynamic drag that slows the vehicle', () => {
  const dry = createCarState(0, 0, 0, 0);
  const wet = createCarState(0, 0, 0, 0);
  for (let i = 0; i < 90; i++) {
    stepCarPhysics(dry, { throttle: 1, steer: 0, handbrake: false }, 0.05, flatGround, noCol, () => 0);
    stepCarPhysics(wet, { throttle: 1, steer: 0, handbrake: false }, 0.05, flatGround, noCol, () => 0.95);
  }
  assert.ok(
    wet.speed < dry.speed * 0.78,
    `Expected deep water drag to slow car meaningfully (wet=${wet.speed.toFixed(2)}, dry=${dry.speed.toFixed(2)})`
  );
});
