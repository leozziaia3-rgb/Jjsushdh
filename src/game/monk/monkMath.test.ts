import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BELT_Y,
  computeChainFrames,
  createVerletChain,
  evalBeltSurfacePoint,
  evalLegGait,
  evalRobePoint,
  evalShoulderCapeSurface,
  r128Color,
  sampleVerletChain,
  solveKneeIK,
  stepSpring1D,
} from './monkMath';

describe('monkMath', () => {
  it('evaluates robe surface smoothly around waist and hem', () => {
    const hem = { x: 0, y: 0, z: 0 };
    const belt = { x: 0, y: 0, z: 0 };
    evalRobePoint(0, 0.05, hem);
    evalRobePoint(0, BELT_Y, belt);

    assert.ok(Number.isFinite(hem.x) && Number.isFinite(hem.y) && Number.isFinite(hem.z));
    assert.ok(Number.isFinite(belt.x) && Number.isFinite(belt.y) && Number.isFinite(belt.z));
    // Skirt flares wider at the hem than at the cinched belt
    assert.ok(Math.hypot(hem.x, hem.z) > Math.hypot(belt.x, belt.z) * 2);
  });

  it('offsets belt surface outward over front and back scapular panels', () => {
    const rawFront = { x: 0, y: 0, z: 0 };
    const beltFront = { x: 0, y: 0, z: 0 };
    const rawSide = { x: 0, y: 0, z: 0 };
    const beltSide = { x: 0, y: 0, z: 0 };

    evalRobePoint(0, BELT_Y, rawFront);
    evalBeltSurfacePoint(0, BELT_Y, beltFront);
    evalRobePoint(Math.PI / 2, BELT_Y, rawSide);
    evalBeltSurfacePoint(Math.PI / 2, BELT_Y, beltSide);

    const rDiffFront = Math.hypot(beltFront.x, beltFront.z) - Math.hypot(rawFront.x, rawFront.z);
    const rDiffSide = Math.hypot(beltSide.x, beltSide.z) - Math.hypot(rawSide.x, rawSide.z);

    assert.ok(rDiffFront > 0.008);
    assert.ok(Math.abs(rDiffSide) < 1e-6);
  });

  it('evaluates shoulder cape surface from hem (v=0) to collar (v=1)', () => {
    const hem = { x: 0, y: 0, z: 0 };
    const collar = { x: 0, y: 0, z: 0 };
    evalShoulderCapeSurface(Math.PI, 0, hem);
    evalShoulderCapeSurface(Math.PI, 1, collar);

    assert.ok(collar.y > hem.y + 0.25);
    assert.ok(Math.hypot(hem.x, hem.z) > Math.hypot(collar.x, collar.z));
    assert.ok(hem.z < 0 && collar.z < 0);
  });

  it('matches stance and swing phases in evalLegGait', () => {
    const strike = evalLegGait(0, 0.205);
    assert.equal(strike.z, 0.205);
    assert.equal(strike.plantContact, 1.0);

    const midSwing = evalLegGait(Math.PI * 2 * 0.8, 0.205);
    assert.ok(midSwing.y > 0.06);
    assert.equal(midSwing.plantContact, 0.0);

    const idle = evalLegGait(1.2, 0);
    assert.equal(idle.z, 0);
  });

  it('solves 2-bone knee IK with forward bend', () => {
    const knee = { x: 0, y: 0, z: 0 };
    solveKneeIK(-0.105, 0.94, 0, -0.105, 0.09, 0.1, 0.45, 0.44, knee);
    assert.ok(Number.isFinite(knee.x) && Number.isFinite(knee.y) && Number.isFinite(knee.z));
    assert.ok(knee.y > 0.2 && knee.y < 0.8);
    assert.ok(knee.z > 0.05);
  });

  it('converges damped 1D spring toward target', () => {
    const s = { x: 0, v: 0 };
    for (let i = 0; i < 200; i++) {
      stepSpring1D(s, 1.0, 26.0, 6.0, 0.016);
    }
    assert.ok(Math.abs(s.x - 1.0) < 0.02);
  });

  it('builds and samples orthonormal Verlet chain frames', () => {
    const chain = createVerletChain(4, [0.1, 0.1, 0.1], [0.01, 0.01, 0.01, 0.01]);
    for (let i = 0; i < chain.nodes.length; i++) {
      chain.nodes[i].y = -i * 0.1;
    }
    computeChainFrames(chain, 0, 1);

    const p = { x: 0, y: 0, z: 0 };
    const f = { nx: 0, ny: 0, nz: 0, tx: 0, ty: 0, tz: 0, bx: 0, by: 0, bz: 0 };
    sampleVerletChain(chain, 0.5, undefined, p, f);

    assert.ok(Math.abs(p.y + 0.15) < 1e-6);
    const nLen = Math.hypot(f.nx, f.ny, f.nz);
    const tLen = Math.hypot(f.tx, f.ty, f.tz);
    const bLen = Math.hypot(f.bx, f.by, f.bz);
    assert.ok(Math.abs(nLen - 1) < 1e-5);
    assert.ok(Math.abs(tLen - 1) < 1e-5);
    assert.ok(Math.abs(bLen - 1) < 1e-5);
  });

  it('preserves r128 linear RGB values from hex color', () => {
    const c = r128Color(0x161413);
    assert.ok(Math.abs(c.r - 0x16 / 255) < 1e-6);
    assert.ok(Math.abs(c.g - 0x14 / 255) < 1e-6);
    assert.ok(Math.abs(c.b - 0x13 / 255) < 1e-6);
  });
});
