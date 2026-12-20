import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beerLambertTransmittance,
  blackbodyToLinearRgb,
  buoyancyAdvectionY,
  buoyancyVelocity,
  cetegenPuffFrequency,
  cetegenPuffPulse,
  dualLobeHenyeyGreenstein,
  henyeyGreenstein,
  mixtureFractionSheet,
  oxygenFlareFactor,
  planckSpectral,
  sampleThermalPlumeVelocity,
  sparkTemperatureKelvin,
  stefanBoltzmannRadiance,
  stepSparkBallistic,
  tileCurl2,
  tilePerlinWorley2,
  voronoi3Fracture,
  wrenningeMultiScatter,
} from './pyroPhysics';

test('Planck blackbody radiation shifts monotonically from deep red-crimson to white-gold', () => {
  const [r1, g1, b1] = blackbodyToLinearRgb(1050, 1.0);
  const [r2, g2, b2] = blackbodyToLinearRgb(1850, 1.0);
  const [r3, g3, b3] = blackbodyToLinearRgb(3400, 1.0);

  // At low lava temperatures red dominates heavily and blue is negligible
  assert.ok(r1 > 0.99 && g1 < 0.25 && b1 < 0.02, `unexpected 1050K rgb: ${r1}, ${g1}, ${b1}`);
  // Mid flame rises cleanly in green while staying rich amber-orange
  assert.ok(g2 > g1 && g2 < 0.72 && b2 < 0.25, `unexpected 1850K rgb: ${r2}, ${g2}, ${b2}`);
  // White-hot core approaches balanced incandescent gold/white
  assert.ok(g3 > g2 && b3 > b2 && b3 > 0.3, `unexpected 3400K rgb: ${r3}, ${g3}, ${b3}`);

  assert.ok(planckSpectral(615, 2200) > planckSpectral(615, 1200));
  assert.ok(stefanBoltzmannRadiance(2400) > stefanBoltzmannRadiance(1600));
  assert.ok(stefanBoltzmannRadiance(1600) > stefanBoltzmannRadiance(900));
});

test('3D Voronoi exact fracture returns uniform non-negative edge distance and stable cell IDs', () => {
  const a = voronoi3Fracture(0.23, -0.41, 0.77, 2.5, 42);
  const b = voronoi3Fracture(0.23, -0.41, 0.77, 2.5, 42);
  assert.equal(a.edge, b.edge);
  assert.equal(a.cellId, b.cellId);
  assert.ok(a.edge >= 0 && a.f2 >= a.f1);

  const bLen = Math.hypot(a.bisectorX, a.bisectorY, a.bisectorZ);
  assert.ok(Math.abs(bLen - 1.0) < 1e-5, `bisector must be unit length, got ${bLen}`);

  // Sampling many points on unit sphere must locate both deep plate interiors and sharp seams
  let minEdge = Infinity;
  let maxEdge = 0;
  for (let i = 0; i < 180; i++) {
    const phi = Math.acos(1 - 2 * ((i + 0.5) / 180));
    const th = i * 2.3999632;
    const res = voronoi3Fracture(Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th), 3.1, 7);
    if (res.edge < minEdge) minEdge = res.edge;
    if (res.edge > maxEdge) maxEdge = res.edge;
  }
  assert.ok(minEdge < 0.08, `expected sharp fracture seam near 0, got ${minEdge}`);
  assert.ok(maxEdge > 0.25, `expected wide basalt plate interior, got ${maxEdge}`);
});

test('Perlin-Worley density stays bounded in [0, 1] and is periodic across tile seams', () => {
  for (let i = 0; i < 20; i++) {
    const u = i / 20;
    const v0 = tilePerlinWorley2(u, 0, 4, 11);
    const v1 = tilePerlinWorley2(u, 1, 4, 11);
    assert.ok(v0 >= 0 && v0 <= 1);
    assert.ok(Math.abs(v0 - v1) < 1e-6, `tile seam mismatch at u=${u}: ${v0} vs ${v1}`);
  }
  const [vx, vy] = tileCurl2(0.32, 0.71, 4, 5);
  assert.ok(Number.isFinite(vx) && Number.isFinite(vy));
});

test('Optical transmittance and scattering laws preserve energy monotonicity', () => {
  assert.equal(beerLambertTransmittance(0, 2.0), 1.0);
  const tThin = beerLambertTransmittance(0.4, 1.5);
  const tThick = beerLambertTransmittance(2.5, 1.5);
  assert.ok(tThin > tThick && tThick > 0);

  // Forward scattering dominates when g > 0
  assert.ok(henyeyGreenstein(0.95, 0.65) > henyeyGreenstein(-0.95, 0.65));
  const dualF = dualLobeHenyeyGreenstein(0.9, 0.62, -0.22, 0.25);
  const dualM = dualLobeHenyeyGreenstein(0.0, 0.62, -0.22, 0.25);
  assert.ok(dualF > dualM);

  // Wrenninge multi-scattering exceeds single scattering at moderate/high optical depth
  const single = henyeyGreenstein(0.5, 0.58) * beerLambertTransmittance(1.8, 1.0);
  const multi = wrenningeMultiScatter(1.8, 0.5, 1.0, 3);
  assert.ok(multi > single);
});

test('Cetegen puffing frequency scales inversely with sqrt(D) and pulse stays bounded', () => {
  const fSmall = cetegenPuffFrequency(0.8);
  const fLarge = cetegenPuffFrequency(3.2);
  assert.ok(fSmall > fLarge && fSmall > 1.2 && fLarge > 0.5);
  assert.ok(Math.abs(fSmall / fLarge - 2.0) < 1e-5);

  for (let i = 0; i < 30; i++) {
    const p = cetegenPuffPulse(i * 0.13, 1.5, 0.27);
    assert.ok(p >= 0 && p <= 1);
  }
});

test('Buoyancy accelerates upward monotonically and mixture sheet peaks at stoichiometric zone', () => {
  assert.ok(buoyancyVelocity(1.0) > buoyancyVelocity(0.5));
  assert.ok(buoyancyVelocity(0.5) > buoyancyVelocity(0.0));
  assert.ok(buoyancyAdvectionY(0.5) > 0.5 && buoyancyAdvectionY(1.0) === 1.0);

  const [sheetSt, pyroSt, sootSt] = mixtureFractionSheet(0.58, 0.58, 0.19);
  const [sheetCore, pyroCore] = mixtureFractionSheet(0.95, 0.58, 0.19);
  const [sheetOut, , sootOut] = mixtureFractionSheet(0.15, 0.58, 0.19);
  assert.ok(sheetSt > 0.99 && pyroSt === 0 && sootSt === 0);
  assert.ok(sheetCore < 0.1 && pyroCore > 0.8);
  assert.ok(sheetOut < 0.1 && sootOut > 0.7);
});

test('Thermal plume suctions sparks inward at base, lifts inside core, and flares outward at crown', () => {
  const fire = { x: 0, y: 0, z: 0, scale: 2.0, intensity: 1.0 };
  const [bx, by] = sampleThermalPlumeVelocity(1.0, 0.3, 0, fire);
  const [, cy] = sampleThermalPlumeVelocity(0.1, 1.8, 0, fire);
  const [tx] = sampleThermalPlumeVelocity(1.2, 5.2, 0, fire);
  assert.ok(bx < 0 && by > 0, `expected base suction + lift, got bx=${bx}, by=${by}`);
  assert.ok(cy > 5.0, `expected strong core updraft, got cy=${cy}`);
  assert.ok(tx > 0, `expected crown outward expansion, got tx=${tx}`);
});

test('Spark cooling, oxygen flaring, and ballistic ground bounce shatter behave physically', () => {
  assert.ok(sparkTemperatureKelvin(0.0, 2900) > sparkTemperatureKelvin(0.5, 2900));
  assert.ok(sparkTemperatureKelvin(0.5, 2900) > sparkTemperatureKelvin(1.0, 2900));

  const windward = oxygenFlareFactor(0, 1, 0, 0, 6, 0);
  const leeward = oxygenFlareFactor(0, -1, 0, 0, 6, 0);
  assert.ok(windward > leeward && windward > 0.7);

  const cinder = { x: 0, y: 0.2, z: 0, vx: 3.0, vy: -6.5, vz: 0, bouncesLeft: 2 };
  const hit = stepSparkBallistic(cinder, 0.05, 0.0);
  assert.equal(hit.bounced, true);
  assert.equal(hit.shouldShatter, true);
  assert.ok(cinder.vy > 0 && cinder.bouncesLeft === 1);
});
