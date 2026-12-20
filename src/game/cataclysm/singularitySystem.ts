/**
 * Photorealistic Interactive Relativistic Singularity System ("Horizonte de Eventos").
 * Secondary power bound to the former flashlight button on foot (while car headlights stay intact).
 *
 * Upgraded DNGR / Interstellar Architecture (zero extra render targets, VFX_OVERLAY_LAYER = 1):
 *   1. Unified 3D Null-Geodesic Ray-Marched Kerr Black Hole (real curved light over/under shadow,
 *      exact obsidian void, nested photon sub-rings, Doppler beaming + blackbody LUT!).
 *   2. Dual-Layer Relativistic Polar Mach-Shock Jets aligned to the precessing Kerr spin axis.
 *   3. Terrain-Hugging Ground Dust Vortex & Eclipse Shadow Pool beneath the black hole.
 *   4. 24 Instanced Spaghettified Tidal Inflow Plasma Streams pulled into orbit.
 *   5. Dual-Layer Hawking Collapse (Cherenkov Sphere + Tilted Equatorial Shatter Ring +
 *      true screen-space N-wave refraction & signed optical flash/dip!).
 */

import * as THREE from 'three';
import { VFX_OVERLAY_LAYER } from '../postProcessing';
import type { DestructionSystem } from './destructionSystem';
import {
  computeHawkingCollapseBlast,
  computeOrbitalAcceleration,
  evaluateSingularityShockwave,
  evaluateSingularityState,
  type SingularityPhase,
} from './singularityPhysics';
import {
  createGroundVortexMaterial,
  createHawkingRingMaterial,
  createHawkingShellMaterial,
  createKerrBlackHoleMaterial,
  createPolarJetMaterial,
  createTidalStreamMaterial,
} from './singularityShaders';
import { SparkKind } from './sparkSystem';

export interface SingularityCallbacks {
  getGroundHeight: (x: number, z: number) => number;
  getPlayerAim: () => { px: number; py: number; pz: number; yaw: number; pitch: number };
  onStartAudio: () => void;
  onUpdateAudio: (charge01: number, phase: number, mass01: number) => void;
  onCollapseAudio: (power: number, phase: number, silenceSec: number) => void;
  onHawkingBurst: (recoilStrength: number, dirX: number, dirZ: number, damage: number) => void;
}

export interface SingularityHudState {
  active: boolean;
  collapsing: boolean;
  charge: number; // 0..1
  phase: SingularityPhase;
  phaseLabel: string;
  cooldownRatio: number; // 0..1 remaining
  capturedMass: number;
  fovPullDeg: number;
  holdTremor: number;
}

type SingMode = 'idle' | 'holding' | 'silence' | 'burst';

const COOLDOWN_SEC = 2.6;
const BOUND_SPHERE_NORM = 4.65;
const STREAM_COUNT = 24;

export class SingularitySystem {
  public readonly group = new THREE.Group();

  private readonly destruction: DestructionSystem;
  private readonly callbacks: SingularityCallbacks;

  private readonly kerrMesh: THREE.Mesh;
  private readonly kerrMat: THREE.ShaderMaterial;
  private readonly jetAxisGroup = new THREE.Group();
  private readonly jetUpCore: THREE.Mesh;
  private readonly jetDownCore: THREE.Mesh;
  private readonly jetUpSheath: THREE.Mesh;
  private readonly jetDownSheath: THREE.Mesh;
  private readonly jetCoreMat: THREE.ShaderMaterial;
  private readonly jetSheathMat: THREE.ShaderMaterial;
  private readonly vortexMesh: THREE.Mesh;
  private readonly vortexMat: THREE.ShaderMaterial;
  private readonly streamsMesh: THREE.InstancedMesh;
  private readonly streamMat: THREE.ShaderMaterial;
  private readonly shellMesh: THREE.Mesh;
  private readonly shellMat: THREE.ShaderMaterial;
  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;
  private readonly rimLight: THREE.PointLight;
  private readonly groundLight: THREE.PointLight;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly streamSeeds: Float32Array;
  private mode: SingMode = 'idle';
  private time = 0;
  private holdSec = 0;
  private cooldown = 0;
  private silenceTimer = 0;
  private silenceDur = 0.1;
  private burstAge = 0;
  private burstDur = 1.05;
  private burstMaxRadius = 18;
  private capturedMass = 0;
  private treesSnappedThisCast = 0;
  private phase: SingularityPhase = 0;
  private phaseLabel = '';
  private charge01 = 0;
  private lensStrength = 0;
  private lensRadiusWorld = 0;
  private kerrSpin = 0;
  private gwRipple = 0;
  private pinchAmount = 0;
  private jetIntensity = 0;
  private fovPullDeg = 0;
  private holdTremor = 0;
  private pendingBlast = computeHawkingCollapseBlast(0, 0);

  private posX = 0;
  private posY = 0;
  private posZ = 0;
  private sparkTimer = 0;
  private snapTimer = 0;

  private readonly _diskNormal = new THREE.Vector3(0.18, 0.97, 0.14).normalize();
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _axisQuat = new THREE.Quaternion();
  private readonly _camRight = new THREE.Vector3(1, 0, 0);
  private readonly _projVec = new THREE.Vector3();
  private readonly _projEdge = new THREE.Vector3();
  private readonly _dummyPos = new THREE.Vector3();
  private readonly _dummyEnd = new THREE.Vector3();
  private readonly _dummyDir = new THREE.Vector3();
  private readonly _dummyQuat = new THREE.Quaternion();
  private readonly _dummyScale = new THREE.Vector3();
  private readonly _dummyMat = new THREE.Matrix4();
  private readonly _terrainNormal = new THREE.Vector3(0, 1, 0);

  constructor(destruction: DestructionSystem, callbacks: SingularityCallbacks) {
    this.destruction = destruction;
    this.callbacks = callbacks;
    const noiseTex = destruction.vfxTextures.noiseAtlas;
    const blackbodyLut = destruction.vfxTextures.blackbodyLut;

    // 1. Unified 3D geodesic ray-marched Kerr black hole bounding sphere
    const kerrGeo = new THREE.SphereGeometry(BOUND_SPHERE_NORM, 36, 26);
    this.kerrMat = createKerrBlackHoleMaterial(noiseTex, blackbodyLut);
    this.kerrMesh = new THREE.Mesh(kerrGeo, this.kerrMat);
    this.kerrMesh.renderOrder = 17;
    this.kerrMesh.layers.set(VFX_OVERLAY_LAYER);
    this.kerrMesh.frustumCulled = false;
    this.kerrMesh.visible = false;
    this.group.add(this.kerrMesh);

    // 2. Dual-layer relativistic polar Mach-shock jets aligned to precessing Kerr spin axis
    const jetCoreGeo = new THREE.CylinderGeometry(0.08, 0.34, 1, 16, 1, true);
    jetCoreGeo.translate(0, 0.5, 0);
    const jetSheathGeo = new THREE.CylinderGeometry(0.24, 0.86, 1, 20, 1, true);
    jetSheathGeo.translate(0, 0.5, 0);
    this.jetCoreMat = createPolarJetMaterial(noiseTex, true);
    this.jetSheathMat = createPolarJetMaterial(noiseTex, false);

    this.jetUpCore = new THREE.Mesh(jetCoreGeo, this.jetCoreMat);
    this.jetUpSheath = new THREE.Mesh(jetSheathGeo, this.jetSheathMat);
    this.jetDownCore = new THREE.Mesh(jetCoreGeo, this.jetCoreMat);
    this.jetDownSheath = new THREE.Mesh(jetSheathGeo, this.jetSheathMat);
    this.jetDownCore.rotation.x = Math.PI;
    this.jetDownSheath.rotation.x = Math.PI;
    for (const jm of [this.jetUpCore, this.jetUpSheath, this.jetDownCore, this.jetDownSheath]) {
      jm.renderOrder = 16;
      jm.layers.set(VFX_OVERLAY_LAYER);
      this.jetAxisGroup.add(jm);
    }
    this.jetAxisGroup.visible = false;
    this.group.add(this.jetAxisGroup);

    // 3. Terrain-hugging ground gravitational vortex & eclipse shadow pool
    const vortexGeo = new THREE.PlaneGeometry(2, 2);
    vortexGeo.rotateX(-Math.PI / 2);
    this.vortexMat = createGroundVortexMaterial(noiseTex);
    this.vortexMesh = new THREE.Mesh(vortexGeo, this.vortexMat);
    this.vortexMesh.renderOrder = 15;
    this.vortexMesh.layers.set(VFX_OVERLAY_LAYER);
    this.vortexMesh.visible = false;
    this.group.add(this.vortexMesh);

    // 4. 24 Instanced spaghettified tidal inflow plasma streaks
    const streamGeo = new THREE.PlaneGeometry(1, 1);
    const phases = new Float32Array(STREAM_COUNT);
    this.streamSeeds = new Float32Array(STREAM_COUNT * 4);
    for (let i = 0; i < STREAM_COUNT; i++) {
      phases[i] = i / STREAM_COUNT;
      this.streamSeeds[i * 4 + 0] = (i / STREAM_COUNT) * Math.PI * 2 + Math.random() * 0.28; // angle
      this.streamSeeds[i * 4 + 1] = Math.random(); // radial cycle offset
      this.streamSeeds[i * 4 + 2] = 0.65 + Math.random() * 0.7; // speed factor
      this.streamSeeds[i * 4 + 3] = i % 3 === 0 ? -1 : 1; // from ground vs upper rim
    }
    streamGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    this.streamMat = createTidalStreamMaterial();
    this.streamsMesh = new THREE.InstancedMesh(streamGeo, this.streamMat, STREAM_COUNT);
    this.streamsMesh.renderOrder = 18;
    this.streamsMesh.layers.set(VFX_OVERLAY_LAYER);
    this.streamsMesh.frustumCulled = false;
    this.streamsMesh.visible = false;
    this.group.add(this.streamsMesh);

    // 5. Dual-layer Hawking collapse detonation (Cherenkov Sphere + Equatorial Shatter Ring)
    const shellGeo = new THREE.SphereGeometry(1, 32, 22);
    this.shellMat = createHawkingShellMaterial(noiseTex);
    this.shellMesh = new THREE.Mesh(shellGeo, this.shellMat);
    this.shellMesh.renderOrder = 19;
    this.shellMesh.layers.set(VFX_OVERLAY_LAYER);
    this.shellMesh.visible = false;
    this.group.add(this.shellMesh);

    const ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = createHawkingRingMaterial(noiseTex);
    this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.ringMesh.renderOrder = 19;
    this.ringMesh.layers.set(VFX_OVERLAY_LAYER);
    this.ringMesh.visible = false;
    this.group.add(this.ringMesh);

    // Restrained dynamic accretion light + shimmering forest-floor reflection pool
    this.rimLight = new THREE.PointLight(0x9fc8ff, 0, 32, 1.7);
    this.groundLight = new THREE.PointLight(0xffb86c, 0, 22, 1.8);
    this.group.add(this.rimLight, this.groundLight);

    this.disposables.push(
      kerrGeo, jetCoreGeo, jetSheathGeo, vortexGeo, streamGeo, shellGeo, ringGeo,
      this.kerrMat, this.jetCoreMat, this.jetSheathMat, this.vortexMat,
      this.streamMat, this.shellMat, this.ringMat
    );
  }

  public press(): void {
    if (this.mode !== 'idle' || this.cooldown > 0.05) return;
    const aim = this.callbacks.getPlayerAim();
    const fwdX = -Math.sin(aim.yaw);
    const fwdZ = -Math.cos(aim.yaw);
    const spawnDist = Math.max(9.5, Math.min(18.0, 12.5 + aim.pitch * 10));
    this.posX = aim.px + fwdX * spawnDist;
    this.posZ = aim.pz + fwdZ * spawnDist;
    const gy = this.callbacks.getGroundHeight(this.posX, this.posZ);
    this.posY = Math.max(gy + 3.4, aim.py + 2.2 + Math.max(0, aim.pitch * 5));

    this.mode = 'holding';
    this.holdSec = 0;
    this.capturedMass = 0;
    this.treesSnappedThisCast = 0;
    this.pinchAmount = 0;
    this.sparkTimer = 0;
    this.snapTimer = 0.25;
    this.kerrMesh.visible = true;
    this.vortexMesh.visible = true;
    this.streamsMesh.visible = true;
    this.shellMesh.visible = false;
    this.ringMesh.visible = false;
    this.callbacks.onStartAudio();
  }

  public release(): void {
    if (this.mode !== 'holding') return;
    const params = computeHawkingCollapseBlast(this.holdSec, this.capturedMass);
    this.pendingBlast = params;
    this.silenceDur = params.silenceSec;
    this.silenceTimer = params.silenceSec;
    this.mode = 'silence';
    this.fovPullDeg = 0;
    this.holdTremor = 0;
    this.callbacks.onCollapseAudio(params.shockStrength, Math.max(1, this.phase), params.silenceSec);
  }

  private updateTidalStreams(
    camera: THREE.PerspectiveCamera,
    radius: number,
    diskRadius: number,
    strength: number,
    jet: number
  ): void {
    this.streamMat.uniforms.uStrength.value = strength;
    this.streamMat.uniforms.uJet.value = jet;
    if (strength <= 0.01) {
      this.streamsMesh.visible = false;
      return;
    }
    this.streamsMesh.visible = true;
    const gy = this.callbacks.getGroundHeight(this.posX, this.posZ);
    for (let i = 0; i < STREAM_COUNT; i++) {
      const ang0 = this.streamSeeds[i * 4 + 0];
      const off = this.streamSeeds[i * 4 + 1];
      const spd = this.streamSeeds[i * 4 + 2];
      const modeSign = this.streamSeeds[i * 4 + 3];

      const cycle = (this.time * (0.68 + strength * 0.65) * spd + off) % 1.0;
      const pull = 1.0 - cycle; // 1 = outer rim, 0 = swallowed near ISCO!
      const swirlAng = ang0 + this.time * (1.2 + strength * 1.6) + (1.0 - pull) * 3.4;
      const rNow = radius * 1.25 + pull * diskRadius * 1.45;
      const rNext = radius * 1.15 + Math.max(0, pull - 0.14) * diskRadius * 1.45;
      const swNext = swirlAng + 0.42;

      const yStart = modeSign < 0
        ? THREE.MathUtils.lerp(this.posY, gy + 0.25, pull * 0.92)
        : this.posY + Math.sin(ang0 * 3.0) * pull * 1.85;
      const yEnd = modeSign < 0
        ? THREE.MathUtils.lerp(this.posY, gy + 0.25, Math.max(0, pull - 0.14) * 0.92)
        : this.posY + Math.sin(ang0 * 3.0) * Math.max(0, pull - 0.14) * 1.85;

      this._dummyPos.set(this.posX + Math.cos(swirlAng) * rNow, yStart, this.posZ + Math.sin(swirlAng) * rNow);
      this._dummyEnd.set(this.posX + Math.cos(swNext) * rNext, yEnd, this.posZ + Math.sin(swNext) * rNext);
      this._dummyDir.subVectors(this._dummyEnd, this._dummyPos);
      const len = Math.max(0.25, this._dummyDir.length());
      this._dummyDir.normalize();

      const midX = (this._dummyPos.x + this._dummyEnd.x) * 0.5;
      const midY = (this._dummyPos.y + this._dummyEnd.y) * 0.5;
      const midZ = (this._dummyPos.z + this._dummyEnd.z) * 0.5;

      // Align ribbon Y along inflow tangent, facing broadly toward camera
      const toCam = this._projEdge.subVectors(camera.position, this._dummyPos).normalize();
      const sideX = this._dummyDir.y * toCam.z - this._dummyDir.z * toCam.y;
      const sideY = this._dummyDir.z * toCam.x - this._dummyDir.x * toCam.z;
      const sideZ = this._dummyDir.x * toCam.y - this._dummyDir.y * toCam.x;
      this._projVec.set(sideX, sideY, sideZ).normalize();
      const norm = this._terrainNormal.crossVectors(this._projVec, this._dummyDir).normalize();
      this._dummyMat.makeBasis(this._projVec, this._dummyDir, norm);
      this._dummyQuat.setFromRotationMatrix(this._dummyMat);

      this._dummyPos.set(midX, midY, midZ);
      const width = 0.08 + (1.0 - pull) * 0.12 + strength * 0.05;
      this._dummyScale.set(width, len * (1.2 + strength * 0.7), 1);
      this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
      this.streamsMesh.setMatrixAt(i, this._dummyMat);
    }
    this.streamsMesh.instanceMatrix.needsUpdate = true;
  }

  private alignGroundVortex(scaleR: number, strength: number, jet: number): void {
    const gy = this.callbacks.getGroundHeight(this.posX, this.posZ);
    const e = 1.4;
    const hL = this.callbacks.getGroundHeight(this.posX - e, this.posZ);
    const hR = this.callbacks.getGroundHeight(this.posX + e, this.posZ);
    const hD = this.callbacks.getGroundHeight(this.posX, this.posZ - e);
    const hU = this.callbacks.getGroundHeight(this.posX, this.posZ + e);
    this._terrainNormal.set(hL - hR, 2 * e, hD - hU).normalize();

    this.vortexMesh.position.set(this.posX, gy + 0.14, this.posZ);
    this.vortexMesh.quaternion.setFromUnitVectors(this._upVec, this._terrainNormal);
    this.vortexMesh.scale.setScalar(scaleR);
    this.vortexMat.uniforms.uTime.value = this.time;
    this.vortexMat.uniforms.uStrength.value = strength;
    this.vortexMat.uniforms.uJet.value = jet;
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);

    if (this.mode === 'idle') {
      this.fovPullDeg = 0;
      this.lensStrength = 0;
      this.holdTremor = 0;
      this.pinchAmount = 0;
      this.rimLight.intensity = 0;
      this.groundLight.intensity = 0;
      return;
    }

    const aim = this.callbacks.getPlayerAim();
    this._camRight.setFromMatrixColumn(camera.matrixWorld, 0);

    // Subtle organic Kerr spin axis precession (~13° dramatic 3/4 silhouette)
    this._diskNormal.set(
      0.16 + Math.sin(this.time * 0.42) * 0.055,
      0.96,
      0.12 + Math.cos(this.time * 0.37) * 0.045
    ).normalize();
    this._axisQuat.setFromUnitVectors(this._upVec, this._diskNormal);

    if (this.mode === 'holding') {
      this.holdSec += dt;
      // Live camera steering with weighty gravitational inertia
      const fwdX = -Math.sin(aim.yaw);
      const fwdZ = -Math.cos(aim.yaw);
      const targetDist = Math.max(10.0, Math.min(22.0, 14.0 + aim.pitch * 13.0));
      const tx = aim.px + fwdX * targetDist;
      const tz = aim.pz + fwdZ * targetDist;
      const tgy = this.callbacks.getGroundHeight(tx, tz);
      const ty = Math.max(tgy + 3.5, aim.py + 2.3 + Math.max(-1.0, aim.pitch * 7.5));
      const steer = 1 - Math.exp(-4.6 * dt);
      this.posX += (tx - this.posX) * steer;
      this.posY += (ty - this.posY) * steer;
      this.posZ += (tz - this.posZ) * steer;

      const st = evaluateSingularityState(this.holdSec, this.capturedMass);
      this.phase = st.phase;
      this.phaseLabel = st.phaseLabel;
      this.charge01 = st.charge01;
      this.lensStrength = st.lensStrength;
      this.lensRadiusWorld = st.radius;
      this.kerrSpin = st.kerrSpin;
      this.gwRipple = st.gwRipple;
      this.pinchAmount = 0;
      this.jetIntensity = st.jetIntensity;
      this.fovPullDeg = st.fovPullDeg;
      this.holdTremor = st.holdTremor;

      // Apply real gravitational field to loose debris, smoke & up to 4 surgical trees
      this.snapTimer -= dt;
      const allowSnap = st.phase >= 2 && this.treesSnappedThisCast < 4 && this.snapTimer <= 0;
      const cap = this.destruction.applySingularityField(
        this.posX, this.posY, this.posZ,
        st.radius, st.pullRadius, st.gravityPower, st.swirlPower, dt,
        computeOrbitalAcceleration,
        allowSnap,
        allowSnap ? 1 : 0
      );
      if (allowSnap && cap > this.capturedMass + 2) {
        this.treesSnappedThisCast++;
        this.snapTimer = 0.62;
      }
      this.capturedMass = Math.max(this.capturedMass * Math.exp(-dt * 0.25), cap);

      this.callbacks.onUpdateAudio(st.charge01, st.phase, Math.min(1, this.capturedMass / 22));

      // Update unified 3D ray-marched Kerr black hole
      this.kerrMesh.visible = true;
      this.kerrMesh.position.set(this.posX, this.posY, this.posZ);
      this.kerrMesh.scale.setScalar(st.radius);
      const camDist = camera.position.distanceTo(this.kerrMesh.position);
      const inside = camDist < BOUND_SPHERE_NORM * st.radius * 1.12;
      this.kerrMat.side = inside ? THREE.BackSide : THREE.FrontSide;
      this.kerrMat.depthTest = !inside;
      const ku = this.kerrMat.uniforms;
      ku.uTime.value = this.time;
      ku.uSpeed.value = st.accretionSpeed;
      ku.uCharge.value = st.charge01;
      ku.uDoppler.value = st.dopplerStrength;
      ku.uJet.value = st.jetIntensity;
      ku.uOpacity.value = 1.0;
      ku.uPinch.value = 0.0;
      ku.uHorizonRadius.value = st.radius;
      ku.uCenter.value.set(this.posX, this.posY, this.posZ);
      ku.uDiskNormal.value.copy(this._diskNormal);

      // Dual-layer relativistic Mach-shock polar jets (Phase 3 Critical!)
      if (st.jetIntensity > 0.01) {
        const jLen = 15 + st.jetIntensity * 36;
        const jRad = st.radius * (0.62 + st.jetIntensity * 0.26);
        const gy = this.callbacks.getGroundHeight(this.posX, this.posZ);
        const downLen = Math.min(jLen, Math.max(2.6, this.posY - gy));
        this.jetAxisGroup.visible = true;
        this.jetAxisGroup.position.set(this.posX, this.posY, this.posZ);
        this.jetAxisGroup.quaternion.copy(this._axisQuat);

        this.jetUpCore.position.set(0, st.radius * 0.42, 0);
        this.jetUpSheath.position.set(0, st.radius * 0.36, 0);
        this.jetDownCore.position.set(0, -st.radius * 0.42, 0);
        this.jetDownSheath.position.set(0, -st.radius * 0.36, 0);

        this.jetUpCore.scale.set(jRad * 0.65, jLen, jRad * 0.65);
        this.jetUpSheath.scale.set(jRad * 1.18, jLen * 0.92, jRad * 1.18);
        this.jetDownCore.scale.set(jRad * 0.65, downLen, jRad * 0.65);
        this.jetDownSheath.scale.set(jRad * 1.18, downLen * 0.95, jRad * 1.18);

        this.jetCoreMat.uniforms.uTime.value = this.time;
        this.jetCoreMat.uniforms.uIntensity.value = st.jetIntensity;
        this.jetSheathMat.uniforms.uTime.value = this.time;
        this.jetSheathMat.uniforms.uIntensity.value = st.jetIntensity;
      } else {
        this.jetAxisGroup.visible = false;
      }

      // Ground-hugging dust vortex & eclipse reflection pool
      this.vortexMesh.visible = true;
      this.alignGroundVortex(st.pullRadius * 0.56, st.groundVortexStrength, st.jetIntensity);

      // Spaghettified tidal inflow plasma streams ripping off ground & rim into orbit
      this.updateTidalStreams(camera, st.radius, st.diskRadius, st.tidalStretch, st.jetIntensity);

      // Spiraling plasma embers & ash continuously feeding the accretion belt
      this.sparkTimer -= dt;
      if (this.sparkTimer <= 0) {
        this.sparkTimer = Math.max(0.02, 0.068 - st.charge01 * 0.042);
        const a = Math.random() * Math.PI * 2;
        const rr = st.diskRadius * (0.9 + Math.random() * 0.95);
        const sx = this.posX + Math.cos(a) * rr;
        const sz = this.posZ + Math.sin(a) * rr;
        const sy = Math.random() < 0.35
          ? this.callbacks.getGroundHeight(sx, sz) + 0.35
          : this.posY + (Math.random() - 0.5) * 1.6;
        const tang = st.accretionSpeed * 2.4;
        const isHot = Math.random() < 0.64;
        this.destruction.emitSpark(
          isHot ? SparkKind.Needle : SparkKind.AshFlake,
          sx, sy, sz,
          Math.sin(a) * tang - Math.cos(a) * 5.8,
          (this.posY - sy) * 3.4,
          -Math.cos(a) * tang - Math.sin(a) * 5.8,
          isHot ? 0.56 + Math.random() * 0.38 : 1.15,
          isHot ? 0.048 : 0.095,
          isHot ? (st.phase === 3 ? 5600 : 3400) : 1450
        );
      }

      // Dynamic accretion glow + shimmering damp forest floor reflection
      const gy = this.callbacks.getGroundHeight(this.posX, this.posZ);
      this.rimLight.position.set(this.posX, this.posY, this.posZ);
      this.rimLight.color.setRGB(
        0.84 - st.jetIntensity * 0.22,
        0.82 + st.jetIntensity * 0.12,
        1.0
      );
      this.rimLight.intensity = 12 + st.charge01 * 28 + st.jetIntensity * 16;

      this.groundLight.position.set(this.posX, gy + 1.1, this.posZ);
      this.groundLight.color.setRGB(
        0.95 - st.jetIntensity * 0.38,
        0.72 + st.jetIntensity * 0.18,
        0.48 + st.jetIntensity * 0.52
      );
      this.groundLight.intensity = (5 + st.charge01 * 14 + st.jetIntensity * 10) * (0.86 + Math.sin(this.time * 18.0) * 0.14);
      return;
    }

    if (this.mode === 'silence') {
      // Dramatic vacuum implosion: shadow crunches sharply inward while spacetime pinches tight!
      this.silenceTimer -= dt;
      const frac = Math.max(0.06, this.silenceTimer / Math.max(0.02, this.silenceDur));
      const pinch = 1.0 - frac;
      this.pinchAmount = pinch;
      this.kerrMesh.scale.setScalar(this.lensRadiusWorld * (0.48 + frac * 0.62));
      const ku = this.kerrMat.uniforms;
      ku.uPinch.value = pinch;
      ku.uOpacity.value = Math.min(1.0, frac * 1.45);
      ku.uHorizonRadius.value = this.lensRadiusWorld * (0.48 + frac * 0.62);
      this.jetAxisGroup.visible = false;
      this.streamsMesh.visible = false;
      this.vortexMat.uniforms.uStrength.value = frac * 0.7;
      this.rimLight.intensity *= 0.62;
      this.groundLight.intensity *= 0.5;

      if (this.silenceTimer <= 0) {
        this.mode = 'burst';
        this.burstAge = 0;
        this.burstMaxRadius = this.pendingBlast.blastRadius;
        this.burstDur = 0.9 + this.pendingBlast.shockStrength * 0.35;
        this.kerrMesh.visible = false;
        this.vortexMesh.visible = false;
        this.streamsMesh.visible = false;
        this.shellMesh.visible = true;
        this.shellMesh.position.set(this.posX, this.posY, this.posZ);
        this.shellMesh.scale.setScalar(0.6);
        this.ringMesh.visible = true;
        this.ringMesh.position.set(this.posX, this.posY, this.posZ);
        this.ringMesh.quaternion.copy(this._axisQuat);
        this.ringMesh.scale.setScalar(0.6);
        this.lensStrength = 0;
        this.pinchAmount = 0;
        this.kerrSpin = 0;
        this.gwRipple = 0;

        // Fire real shrapnel ejection across all orbiting debris!
        this.destruction.detonateHawkingBlast(
          this.posX, this.posY, this.posZ,
          this.pendingBlast.blastRadius,
          this.pendingBlast.ejectSpeed
        );
        const dx = aim.px - this.posX;
        const dz = aim.pz - this.posZ;
        const dist = Math.hypot(dx, dz) || 1;
        this.callbacks.onHawkingBurst(
          this.pendingBlast.recoilStrength,
          dx / dist,
          dz / dist,
          this.pendingBlast.damage
        );
        this.cooldown = COOLDOWN_SEC;
      }
      return;
    }

    if (this.mode === 'burst') {
      this.burstAge += dt;
      const t = Math.min(1, this.burstAge / this.burstDur);
      if (t >= 1) {
        this.shellMesh.visible = false;
        this.ringMesh.visible = false;
        this.rimLight.intensity = 0;
        this.groundLight.intensity = 0;
        this.mode = 'idle';
        this.phase = 0;
        this.phaseLabel = '';
        this.charge01 = 0;
        this.capturedMass = 0;
        return;
      }
      const easeFast = 1 - Math.pow(1 - t, 3.3);
      const easeRing = 1 - Math.pow(1 - t, 2.8);
      this.shellMesh.scale.setScalar(0.9 + easeFast * this.burstMaxRadius * 0.92);
      this.shellMat.uniforms.uTime.value = this.time;
      this.shellMat.uniforms.uOpacity.value = Math.pow(1 - t, 2.2) * 0.95;

      this.ringMesh.scale.setScalar(0.9 + easeRing * this.burstMaxRadius * 1.28);
      this.ringMat.uniforms.uTime.value = this.time;
      this.ringMat.uniforms.uOpacity.value = Math.pow(1 - t, 1.9) * 0.98;

      this.rimLight.color.setRGB(0.68, 0.78, 1.0);
      this.rimLight.intensity = Math.pow(1 - t, 2.1) * 38;
      this.groundLight.color.setRGB(0.65, 0.76, 1.0);
      this.groundLight.intensity = Math.pow(1 - t, 2.4) * 20;
    }
  }

  /** Computes screen-space Kerr frame-drag lensing & GW ripples (zero cost when idle!). */
  public getLensingOptics(
    camera: THREE.PerspectiveCamera,
    aspect: number
  ): {
    centerX: number;
    centerY: number;
    radius: number;
    strength: number;
    aspect: number;
    jet: number;
    spin: number;
    ripple: number;
    pinch: number;
  } {
    if ((this.mode !== 'holding' && this.mode !== 'silence') || this.lensStrength < 0.006) {
      return { centerX: 0.5, centerY: 0.5, radius: 0, strength: 0, aspect, jet: 0, spin: 0, ripple: 0, pinch: 0 };
    }
    this._projVec.set(this.posX, this.posY, this.posZ).project(camera);
    if (this._projVec.z > 1.0 || this._projVec.z < -1.0) {
      return { centerX: 0.5, centerY: 0.5, radius: 0, strength: 0, aspect, jet: 0, spin: 0, ripple: 0, pinch: 0 };
    }
    const cx = this._projVec.x * 0.5 + 0.5;
    const cy = this._projVec.y * 0.5 + 0.5;
    this._camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    this._projEdge
      .set(this.posX, this.posY, this.posZ)
      .addScaledVector(this._camRight, Math.max(0.25, this.lensRadiusWorld))
      .project(camera);
    const screenR = Math.hypot(
      (this._projEdge.x * 0.5 + 0.5 - cx) * aspect,
      this._projEdge.y * 0.5 + 0.5 - cy
    );
    return {
      centerX: cx,
      centerY: cy,
      radius: Math.max(0.015, Math.min(0.28, screenR)),
      strength: this.lensStrength,
      aspect,
      jet: this.jetIntensity,
      spin: this.kerrSpin,
      ripple: this.gwRipple,
      pinch: this.pinchAmount,
    };
  }

  /** Computes screen-space N-wave refraction & signed optical flash/dip on Hawking collapse. */
  public getShockwaveOptics(
    camera: THREE.PerspectiveCamera,
    aspect: number
  ): {
    centerX: number;
    centerY: number;
    radius: number;
    width: number;
    strength: number;
    aspect: number;
    flash: number;
  } {
    if (this.mode !== 'burst') {
      return { centerX: 0.5, centerY: 0.5, radius: 0, width: 0.05, strength: 0, aspect, flash: 0 };
    }
    this._projVec.set(this.posX, this.posY, this.posZ).project(camera);
    const inFront = this._projVec.z >= -1.0 && this._projVec.z <= 1.0;
    const cx = inFront ? this._projVec.x * 0.5 + 0.5 : 0.5;
    const cy = inFront ? this._projVec.y * 0.5 + 0.5 : 0.5;
    const sw = evaluateSingularityShockwave(this.burstAge, this.burstDur, this.pendingBlast.shockStrength);
    return {
      centerX: cx,
      centerY: cy,
      radius: sw.radius,
      width: sw.width,
      strength: sw.strength,
      aspect,
      flash: sw.flash,
    };
  }

  public getHudState(): SingularityHudState {
    return {
      active: this.mode === 'holding',
      collapsing: this.mode === 'silence' || this.mode === 'burst',
      charge: this.charge01,
      phase: this.phase,
      phaseLabel: this.phaseLabel,
      cooldownRatio: Math.min(1, this.cooldown / COOLDOWN_SEC),
      capturedMass: Math.round(this.capturedMass),
      fovPullDeg: this.fovPullDeg,
      holdTremor: this.holdTremor,
    };
  }

  public reset(): void {
    this.mode = 'idle';
    this.holdSec = 0;
    this.cooldown = 0;
    this.capturedMass = 0;
    this.phase = 0;
    this.phaseLabel = '';
    this.charge01 = 0;
    this.lensStrength = 0;
    this.kerrSpin = 0;
    this.gwRipple = 0;
    this.pinchAmount = 0;
    this.fovPullDeg = 0;
    this.holdTremor = 0;
    this.jetIntensity = 0;
    this.kerrMesh.visible = false;
    this.jetAxisGroup.visible = false;
    this.vortexMesh.visible = false;
    this.streamsMesh.visible = false;
    this.shellMesh.visible = false;
    this.ringMesh.visible = false;
    this.rimLight.intensity = 0;
    this.groundLight.intensity = 0;
  }

  public dispose(): void {
    this.reset();
    this.rimLight.dispose();
    this.groundLight.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
