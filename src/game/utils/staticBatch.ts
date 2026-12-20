/**
 * Lossless static mesh batcher using Three.js BufferGeometryUtils.mergeGeometries.
 * Merges static opaque meshes sharing identical material & shadow/render flags
 * into single draw calls with mathematically identical triangles, normals, UVs,
 * and world-space transforms.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface StaticBatchOptions {
  /** Subtrees (and all their descendants) that must never be merged (doors, swaying pivots, flames, etc.). */
  skipObjects?: Set<THREE.Object3D>;
  /** Materials that must never be merged (e.g., object-space wind-sway shaders). */
  skipMaterials?: Set<THREE.Material>;
  /** Dispose unique geometries owned only by merged-away meshes (safe for self-contained builders). */
  freeSourceGeometries?: boolean;
}

export interface StaticBatchResult {
  mergedMeshes: THREE.Mesh[];
  mergedGeometries: THREE.BufferGeometry[];
  beforeMeshes: number;
  afterMeshes: number;
  removedGroups: number;
  dispose: () => void;
}

interface BatchBucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
  hasUv: boolean;
  hasUv1: boolean;
  hasColor: boolean;
  entries: THREE.Mesh[];
}

function isObjectOrAncestorSkipped(
  obj: THREE.Object3D,
  root: THREE.Object3D,
  skipObjects?: Set<THREE.Object3D>
): boolean {
  if (!skipObjects || skipObjects.size === 0) return false;
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (skipObjects.has(cur)) return true;
    if (cur === root) break;
    cur = cur.parent;
  }
  return false;
}

function isEligibleStaticMesh(
  obj: THREE.Object3D,
  root: THREE.Object3D,
  skipObjects?: Set<THREE.Object3D>,
  skipMaterials?: Set<THREE.Material>
): obj is THREE.Mesh {
  if (!(obj as THREE.Mesh).isMesh) return false;
  if ((obj as THREE.InstancedMesh).isInstancedMesh) return false;
  if ((obj as THREE.SkinnedMesh).isSkinnedMesh) return false;
  if (!obj.visible) return false;
  if (obj.userData?.noBatch || obj.userData?.chapelFlame || obj.userData?.dynamic) return false;
  if (isObjectOrAncestorSkipped(obj, root, skipObjects)) return false;

  const mesh = obj as THREE.Mesh;
  // Never batch meshes that themselves carry non-mesh children (e.g., lights, sprites, anchors)
  if (mesh.children.length > 0) return false;

  const mat = mesh.material;
  if (!mat || Array.isArray(mat)) return false;
  if (mat.transparent) return false;
  if ((mat as THREE.ShaderMaterial).isShaderMaterial) return false;
  if (skipMaterials?.has(mat)) return false;

  const geo = mesh.geometry;
  if (!geo || !geo.attributes.position || !geo.attributes.normal) return false;
  if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) return false;

  return true;
}

/**
 * Normalizes a geometry clone into non-indexed space with only the bucket's exact attribute set
 * and applies `relMatrix` directly to position/normal vectors.
 */
function prepareNormalizedGeometry(
  source: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  hasUv: boolean,
  hasUv1: boolean,
  hasColor: boolean
): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();

  // Keep only exact matching attributes so mergeGeometries never fails on extras (tangent, uv2, etc.)
  const allowed = new Set<string>(['position', 'normal']);
  if (hasUv) allowed.add('uv');
  if (hasUv1) allowed.add('uv1');
  if (hasColor) allowed.add('color');

  for (const attrName of Object.keys(g.attributes)) {
    if (!allowed.has(attrName)) {
      g.deleteAttribute(attrName);
    }
  }
  g.clearGroups();
  g.applyMatrix4(relMatrix);
  return g;
}

/**
 * Merges eligible static opaque descendant meshes of `root` in-place.
 * Leaves skipped subtrees, lights, transparent meshes, instanced meshes, and negative-scale mirrors untouched.
 */
export function batchStaticMeshes(
  root: THREE.Object3D,
  options: StaticBatchOptions = {}
): StaticBatchResult {
  const { skipObjects, skipMaterials } = options;

  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();

  const buckets = new Map<string, BatchBucket>();
  const allVisitedMeshes: THREE.Mesh[] = [];

  const visit = (node: THREE.Object3D): void => {
    if (node !== root && (skipObjects?.has(node) || node.userData?.noBatch || node.userData?.dynamic)) {
      return;
    }
    if (!node.visible) return;

    if ((node as THREE.Mesh).isMesh) {
      allVisitedMeshes.push(node as THREE.Mesh);
      if (isEligibleStaticMesh(node, root, skipObjects, skipMaterials)) {
        // Skip mirrored/negative-determinant transforms so triangle winding is never inverted
        relMatrix.multiplyMatrices(rootInv, node.matrixWorld);
        if (relMatrix.determinant() > 1e-6) {
          const mat = node.material as THREE.Material;
          const geo = node.geometry;
          const hasUv = Boolean(geo.attributes.uv);
          const hasUv1 = Boolean(geo.attributes.uv1);
          const hasColor = Boolean(geo.attributes.color);
          const key = `${mat.uuid}|${node.castShadow ? 1 : 0}|${node.receiveShadow ? 1 : 0}|${node.renderOrder}|${hasUv ? 1 : 0}|${hasUv1 ? 1 : 0}|${hasColor ? 1 : 0}`;
          let bucket = buckets.get(key);
          if (!bucket) {
            bucket = {
              material: mat,
              castShadow: node.castShadow,
              receiveShadow: node.receiveShadow,
              renderOrder: node.renderOrder,
              hasUv,
              hasUv1,
              hasColor,
              entries: [],
            };
            buckets.set(key, bucket);
          }
          bucket.entries.push(node);
        }
      }
    }

    // Iterate snapshot because we won't mutate until pass 2
    for (let i = 0; i < node.children.length; i++) {
      visit(node.children[i]);
    }
  };

  visit(root);

  const mergedMeshes: THREE.Mesh[] = [];
  const mergedGeometries: THREE.BufferGeometry[] = [];
  const removedMeshes = new Set<THREE.Mesh>();

  for (const bucket of buckets.values()) {
    if (bucket.entries.length < 2) continue;

    const prepared: THREE.BufferGeometry[] = [];
    let failed = false;
    for (const mesh of bucket.entries) {
      relMatrix.multiplyMatrices(rootInv, mesh.matrixWorld);
      const pg = prepareNormalizedGeometry(
        mesh.geometry,
        relMatrix,
        bucket.hasUv,
        bucket.hasUv1,
        bucket.hasColor
      );
      prepared.push(pg);
    }

    const merged = mergeGeometries(prepared, false);
    for (const pg of prepared) pg.dispose();

    if (!merged) {
      failed = true;
    }

    if (failed || !merged) continue;

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    const batchMesh = new THREE.Mesh(merged, bucket.material);
    batchMesh.name = `Batched_${bucket.material.name || bucket.material.uuid.slice(0, 6)}`;
    batchMesh.castShadow = bucket.castShadow;
    batchMesh.receiveShadow = bucket.receiveShadow;
    batchMesh.renderOrder = bucket.renderOrder;
    batchMesh.userData.isBatched = true;
    root.add(batchMesh);

    mergedMeshes.push(batchMesh);
    mergedGeometries.push(merged);

    for (const mesh of bucket.entries) {
      mesh.parent?.remove(mesh);
      removedMeshes.add(mesh);
    }
  }

  // Prune empty plain groups bottom-up so traversal stays lean
  let removedGroups = 0;
  const pruneEmptyGroups = (node: THREE.Object3D): void => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (child.userData?.isBatched || skipObjects?.has(child)) continue;
      if ((child as THREE.Group).isGroup) {
        pruneEmptyGroups(child);
        if (child.children.length === 0 && !child.userData?.keepGroup) {
          node.remove(child);
          removedGroups++;
        }
      }
    }
  };
  if (removedMeshes.size > 0) {
    pruneEmptyGroups(root);
    if (options.freeSourceGeometries) {
      const survivingGeos = new Set<THREE.BufferGeometry>();
      root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          survivingGeos.add((o as THREE.Mesh).geometry);
        }
      });
      const disposedGeos = new Set<THREE.BufferGeometry>();
      for (const m of removedMeshes) {
        const g = m.geometry;
        if (!survivingGeos.has(g) && !disposedGeos.has(g)) {
          disposedGeos.add(g);
          g.dispose();
        }
      }
    }
  }

  const beforeMeshes = allVisitedMeshes.length;
  const afterMeshes = beforeMeshes - removedMeshes.size + mergedMeshes.length;

  return {
    mergedMeshes,
    mergedGeometries,
    beforeMeshes,
    afterMeshes,
    removedGroups,
    dispose: () => {
      for (const m of mergedMeshes) {
        m.parent?.remove(m);
      }
      for (const g of mergedGeometries) {
        g.dispose();
      }
    },
  };
}
