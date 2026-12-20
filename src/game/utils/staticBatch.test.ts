import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { batchStaticMeshes } from './staticBatch';

function countTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const g = (o as THREE.Mesh).geometry;
      const count = g.index ? g.index.count : g.attributes.position.count;
      tris += count / 3;
    }
  });
  return tris;
}

test('batchStaticMeshes merges matching opaque static meshes preserving exact triangles and bounds', () => {
  const root = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ name: 'stone' });
  const matB = new THREE.MeshStandardMaterial({ name: 'iron' });

  for (let i = 0; i < 6; i++) {
    const sub = new THREE.Group();
    sub.position.set(i * 2, 0, -i);
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), matA);
    m.castShadow = true;
    m.receiveShadow = true;
    sub.add(m);
    root.add(sub);
  }
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 3, 6), matB);
    m.position.set(-i, 1.5, 2);
    m.castShadow = true;
    root.add(m);
  }

  root.updateMatrixWorld(true);
  const trisBefore = countTriangles(root);
  const boxBefore = new THREE.Box3().setFromObject(root);

  const res = batchStaticMeshes(root);
  assert.equal(res.beforeMeshes, 10);
  assert.equal(res.afterMeshes, 2);
  assert.equal(res.mergedMeshes.length, 2);
  assert.equal(res.removedGroups, 6);

  root.updateMatrixWorld(true);
  const trisAfter = countTriangles(root);
  const boxAfter = new THREE.Box3().setFromObject(root);

  assert.equal(trisAfter, trisBefore);
  assert.ok(boxBefore.min.distanceTo(boxAfter.min) < 1e-4);
  assert.ok(boxBefore.max.distanceTo(boxAfter.max) < 1e-4);

  res.dispose();
  assert.equal(countTriangles(root), 0);
});

test('batchStaticMeshes respects skipObjects, skipMaterials, transparent, and negative-scale mirrors', () => {
  const root = new THREE.Group();
  const sharedMat = new THREE.MeshStandardMaterial({ name: 'wood' });
  const skipMat = new THREE.MeshStandardMaterial({ name: 'sway' });
  const transMat = new THREE.MeshStandardMaterial({ name: 'glass', transparent: true, opacity: 0.5 });

  // 2 normal batchable meshes
  const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
  const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
  b.position.x = 3;
  root.add(a, b);

  // Skipped animated pivot subtree
  const pivot = new THREE.Group();
  pivot.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat));
  pivot.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat));
  root.add(pivot);

  // Skipped material
  const s1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), skipMat);
  const s2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), skipMat);
  root.add(s1, s2);

  // Transparent meshes
  const t1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), transMat);
  const t2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), transMat);
  root.add(t1, t2);

  // Negative-scale mirrored mesh
  const mir = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
  mir.scale.x = -1;
  root.add(mir);

  const trisBefore = countTriangles(root);
  const res = batchStaticMeshes(root, {
    skipObjects: new Set([pivot]),
    skipMaterials: new Set([skipMat]),
  });

  assert.equal(res.mergedMeshes.length, 1);
  assert.equal(countTriangles(root), trisBefore);
  assert.equal(pivot.children.length, 2);
  assert.equal(mir.parent, root);
  assert.equal(s1.parent, root);
  assert.equal(t1.parent, root);
  res.dispose();
});
