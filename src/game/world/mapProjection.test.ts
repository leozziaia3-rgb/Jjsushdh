import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLD_MAP_POIS,
  computeBearingAndDistance,
  getNearestPoi,
  mapNormToWorld,
  worldToMapNorm,
} from './mapProjection.ts';
import { WORLD_POI_COORDS } from './splinesAndWater.ts';

test('map projection round-trips world coordinates accurately', () => {
  for (const pt of [
    { x: 0, z: 0 },
    WORLD_POI_COORDS.citadel,
    WORLD_POI_COORDS.river_hamlet,
    WORLD_POI_COORDS.survey_camp,
    WORLD_POI_COORDS.palisade_fort,
    WORLD_POI_COORDS.marsh_hamlet,
  ]) {
    const uv = worldToMapNorm(pt.x, pt.z);
    const back = mapNormToWorld(uv.u, uv.v);
    assert.ok(Math.abs(back.x - pt.x) < 1e-6);
    assert.ok(Math.abs(back.z - pt.z) < 1e-6);
  }
});

test('bearing and distance compute cardinal directions properly (North = -Z, East = +X)', () => {
  const n = computeBearingAndDistance(0, 0, 0, -100);
  assert.equal(Math.round(n.distance), 100);
  assert.equal(n.cardinalES, 'N');

  const e = computeBearingAndDistance(0, 0, 100, 0);
  assert.equal(e.cardinalES, 'E');

  const s = computeBearingAndDistance(0, 0, 0, 100);
  assert.equal(s.cardinalES, 'S');

  const w = computeBearingAndDistance(0, 0, -100, 0);
  assert.equal(w.cardinalES, 'O');
});

test('all 5 new settlements/citadel exist in WORLD_MAP_POIS and resolve as nearest at center', () => {
  const ids = ['citadel', 'river_hamlet', 'survey_camp', 'palisade_fort', 'marsh_hamlet'] as const;
  for (const id of ids) {
    assert.ok(WORLD_MAP_POIS.some((p) => p.id === id), `Missing POI ${id} in WORLD_MAP_POIS`);
    const coord = WORLD_POI_COORDS[id];
    const near = getNearestPoi(coord.x, coord.z);
    assert.equal(near.poi.id, id);
    assert.ok(near.distance < 0.01);
  }
});
