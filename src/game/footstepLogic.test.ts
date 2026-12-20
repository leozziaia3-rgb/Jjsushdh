import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceBootWetness,
  computeStepEnergy,
  detectHeelStrike,
  detectToeOff,
  footprintDuration,
} from './footstepLogic.ts';

test('detectHeelStrike triggers left at 0/2π wrap and right at π crossing', () => {
  assert.equal(detectHeelStrike(Math.PI * 1.92, Math.PI * 2.04, 1, 0.9), 'left');
  assert.equal(detectHeelStrike(Math.PI * 0.92, Math.PI * 1.05, 1, 0.9), 'right');
  assert.equal(detectHeelStrike(Math.PI * 0.3, Math.PI * 0.42, 1, 0.9), null);
});

test('detectHeelStrike ignores idle motion and extreme reset jumps', () => {
  assert.equal(detectHeelStrike(Math.PI * 1.95, Math.PI * 2.05, 1, 0.05), null);
  assert.equal(detectHeelStrike(0, Math.PI * 1.5, 1, 1.0), null);
});

test('detectHeelStrike works cleanly when walking backward', () => {
  // rig.gaitPhase always advances positively; strideDir=-1 reverses effective normalized cycle
  assert.equal(detectHeelStrike(Math.PI * 1.92, Math.PI * 2.04, -1, 0.85), 'left');
  assert.equal(detectHeelStrike(Math.PI * 0.94, Math.PI * 1.08, -1, 0.85), 'right');
});

test('puddle soak carries wet/muddy footprints onto dry wood porch and decays cleanly', () => {
  let state = { water: 0, mud: 0 };
  const stepPuddle = advanceBootWetness(state, 'puddle', 0.8);
  assert.equal(stepPuddle.kind, 'puddle');
  assert.ok(stepPuddle.splashStrength > 0.9);
  assert.equal(stepPuddle.next.water, 1.0);
  state = stepPuddle.next;

  // Next steps on dry wood porch should leave decaying wet_transfer prints
  const alphas: number[] = [];
  for (let i = 0; i < 6; i++) {
    const res = advanceBootWetness(state, 'wood', 0);
    if (res.kind === 'wet_transfer') alphas.push(res.imprintAlpha);
    state = res.next;
  }
  assert.ok(alphas.length >= 4, `expected >= 4 wet transfer prints, got ${alphas.length}`);
  assert.ok(alphas[0] > alphas[alphas.length - 1], 'wet prints must progressively fade/dry');

  // Eventually completely dry boots leave no print on wood
  const dryRes = advanceBootWetness({ water: 0.04, mud: 0.04 }, 'wood', 0);
  assert.equal(dryRes.kind, 'none');
  assert.equal(dryRes.imprintAlpha, 0);
});

test('mud/moss and wet gravel produce persistent mud prints and higher sprint step energy', () => {
  const mudRes = advanceBootWetness({ water: 0, mud: 0 }, 'moss', 0.1);
  assert.equal(mudRes.kind, 'mud');
  assert.equal(mudRes.next.mud, 1.0);
  assert.ok(footprintDuration('mud') > footprintDuration('puddle'));
  assert.ok(computeStepEnergy(true, false, 6.2) > computeStepEnergy(false, false, 4.0));
  assert.ok(computeStepEnergy(false, false, 4.0) > computeStepEnergy(false, true, 2.2));
});

test('detectToeOff fires at pL=0.25/0.75 forward & backward and ignores idle/jumps', () => {
  assert.equal(detectToeOff(Math.PI * 0.42, Math.PI * 0.56, 1, 0.9), 'left');
  assert.equal(detectToeOff(Math.PI * 1.42, Math.PI * 1.56, 1, 0.9), 'right');
  // Backward walking with monotonically advancing gaitPhase
  assert.equal(detectToeOff(Math.PI * 1.42, Math.PI * 1.56, -1, 0.85), 'left');
  assert.equal(detectToeOff(Math.PI * 0.42, Math.PI * 0.56, -1, 0.85), 'right');
  // Idle & huge jumps ignored
  assert.equal(detectToeOff(Math.PI * 0.45, Math.PI * 0.55, 1, 0.1), null);
  assert.equal(detectToeOff(0, Math.PI * 1.8, 1, 1.0), null);
});
