/**
 * Hyperrealistic 3-Archetype GPU Velocity-Streaked Spark & Ember Engine.
 * Single InstancedMesh draw call (560 particles) rendering:
 *  - Archetype A (kind = 0): Pyrotechnic velocity-aligned needle sparks stretched by
 *    simulated camera shutter exposure (~1/31s) with hot head & trailing ruby tail.
 *  - Archetype B (kind = 1): Tumbling irregular charred ash flakes ("pavesas") with
 *    3D rotation, aerodynamic flutter, and wind-fed oxygen flaring along the leading edge.
 *  - Archetype C (kind = 2): Ballistic bouncing cinders with quadratic air drag,
 *    live crater ground collisions, and impact shattering into secondary micro-sparks.
 *
 * All particles couple to active fire thermal plumes (inflow suction -> core updraft -> crown flare).
 */

import * as THREE from 'three';
import {
  sampleThermalPlumeVelocity,
  sparkTemperatureKelvin,
  stepSparkBallistic,
  type ThermalPlumeSource,
} from './pyroPhysics';

export enum SparkKind {
  Needle = 0,
  AshFlake = 1,
  Cinder = 2,
}

const SPARK_VERT = /* glsl */ `
  attribute vec3 aSparkPos;
  attribute vec3 aSparkVel;
  attribute vec4 aSparkMeta;    // x=kind, y=life01, z=size, w=phase
  attribute vec3 aSparkThermal; // x=kelvin, y=alpha, z=tumbleAngle

  varying vec2 vUv;
  varying float vKind;
  varying float vLife;
  varying float vPhase;
  varying float vKelvin;
  varying float vAlpha;
  varying float vOxyFlare;
  varying float vSpeedNorm;

  void main() {
    vUv = uv;
    float kind = aSparkMeta.x;
    float life = aSparkMeta.y;
    float size = aSparkMeta.z;
    float phase = aSparkMeta.w;
    float kelvin = aSparkThermal.x;
    float alpha = aSparkThermal.y;
    float tumble = aSparkThermal.z;

    vKind = kind;
    vLife = life;
    vPhase = phase;
    vKelvin = kelvin;
    vAlpha = alpha;

    if (alpha <= 0.005 || life >= 1.0 || size <= 0.0001) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vOxyFlare = 0.0;
      vSpeedNorm = 0.0;
      return;
    }

    vec3 center = aSparkPos;
    vec3 vel = aSparkVel;
    float speed = length(vel);
    vSpeedNorm = clamp(speed / 14.0, 0.0, 1.0);

    vec3 toCamRaw = cameraPosition - center;
    float camDist = max(0.5, length(toCamRaw));
    vec3 toCam = toCamRaw / camDist;

    vec3 worldPos;
    if (kind > 0.5 && kind < 1.5) {
      // ------------------------------------------------------------------
      // Archetype B: 3D Tumbling Carbon Ash Flake ("Pavesa")
      // ------------------------------------------------------------------
      float a1 = tumble;
      float a2 = tumble * 0.63 + phase * 6.28318;
      float c1 = cos(a1), s1 = sin(a1);
      float c2 = cos(a2), s2 = sin(a2);

      // Orthonormal rotating 3D flake basis (genuinely flips edge-on!)
      vec3 ax = normalize(vec3(c1, s1 * c2, s1 * s2));
      vec3 ay = normalize(vec3(-s1 * c2, c1, s2 * 0.55));
      ay = normalize(ay - ax * dot(ay, ax));
      vec3 flakeN = normalize(cross(ax, ay));

      // Oxygen-fed flaring when tumbling broadside into incoming airflow
      float align = speed > 0.08 ? abs(dot(flakeN, vel / speed)) : 0.4;
      vOxyFlare = clamp(0.18 + align * (0.55 + 0.45 * vSpeedNorm), 0.0, 1.0);

      float flakeSz = max(size, camDist * 0.0022);
      worldPos = center + ax * (position.x * flakeSz * 1.35) + ay * (position.y * flakeSz * 0.92);
    } else {
      // ------------------------------------------------------------------
      // Archetype A (Needle Spark) & Archetype C (Bouncing Cinder)
      // Stretched along exact screen-plane projected velocity vector!
      // ------------------------------------------------------------------
      bool isCinder = kind > 1.5;
      vec3 vProj = vel - toCam * dot(vel, toCam);
      float vProjLen = length(vProj);
      vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      vec3 streakDir = vProjLen > 0.12 ? vProj / vProjLen : normalize(camUp);
      vec3 perpDir = cross(toCam, streakDir);
      float pLen = length(perpDir);
      perpDir = pLen > 1e-4 ? perpDir / pLen : vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);

      float shutter = isCinder ? 0.024 : 0.038;
      float minLen = size * (isCinder ? 1.25 : 1.75);
      float maxLen = size * (isCinder ? 7.5 : 22.0);
      float streakLen = clamp(vProjLen * shutter, minLen, maxLen);

      // Keep ultra-thin needles crisp at mobile DPI without bloating into snowballs
      float minThick = camDist * (isCinder ? 0.0024 : 0.0017);
      float thick = max(size * (isCinder ? 0.48 : 0.24), minThick);

      vOxyFlare = 1.0;
      worldPos = center + streakDir * (position.x * streakLen) + perpDir * (position.y * thick);
    }

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPARK_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vKind;
  varying float vLife;
  varying float vPhase;
  varying float vKelvin;
  varying float vAlpha;
  varying float vOxyFlare;
  varying float vSpeedNorm;

  // Physical Planck blackbody radiation mapped with AgX chrominance preservation
  vec3 sparkBlackbodyAgX(float kelvin) {
    float T = clamp(kelvin, 600.0, 3800.0);
    vec3 lam = vec3(0.615, 0.542, 0.460);
    vec3 ex = clamp(14.38777 / (lam * (T * 0.001)), 0.001, 50.0);
    vec3 rad = 1.0 / (lam * lam * lam * lam * lam * (exp(ex) - 1.0));
    float mx = max(max(rad.r, rad.g), max(rad.b, 1e-6));
    vec3 col = rad / mx;
    float k = clamp((2750.0 - T) / 1850.0, 0.0, 1.0);
    col.g = pow(max(col.g, 0.0), 1.0 + 0.58 * k);
    col.b = pow(max(col.b, 0.0), 1.0 + 1.22 * k);
    return col;
  }

  void main() {
    if (vAlpha <= 0.005) discard;

    if (vKind > 0.5 && vKind < 1.5) {
      // ------------------------------------------------------------------
      // Archetype B: Irregular Jagged Carbon Ash Flake ("Pavesa")
      // Dark matte soot body + incandescent crimson-orange oxygen-fed rim!
      // ------------------------------------------------------------------
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      float ang = atan(p.y, p.x);
      float jag = 0.72 +
        0.16 * sin(ang * 3.0 + vPhase * 17.3) +
        0.11 * cos(ang * 5.0 - vPhase * 29.1) +
        0.06 * sin(ang * 9.0 + vPhase * 41.7);
      float edge = jag - r;
      if (edge <= 0.0) discard;

      float bodyMask = smoothstep(0.0, 0.16, edge);
      // Glowing ember creeps along the windward outer edge of the charred flake
      float rimMask = smoothstep(0.28, 0.02, edge) * smoothstep(0.0, 0.07, edge);
      float windBias = smoothstep(-0.2, 0.85, p.x * cos(vPhase * 6.28) + p.y * sin(vPhase * 6.28));
      float glow = clamp(rimMask * (0.42 + 0.85 * windBias) * vOxyFlare * (1.0 - vLife * 0.65), 0.0, 1.0);
      float emberCore = smoothstep(0.45, 0.05, r) * (0.18 + 0.45 * vOxyFlare) * (1.0 - vLife);

      vec3 sootCol = vec3(0.016, 0.013, 0.014);
      vec3 bb = sparkBlackbodyAgX(vKelvin);
      vec3 emitCol = bb * (glow * 2.4 + emberCore * 0.95);
      // Premultiplied alpha so cooling soot flakes genuinely occlude bright flames behind!
      float a = clamp(bodyMask * vAlpha * 0.92, 0.0, 0.95);
      gl_FragColor = vec4((sootCol + emitCol) * a, a);
      return;
    }

    // --------------------------------------------------------------------
    // Archetype A (Needle Spark) & Archetype C (Bouncing Cinder)
    // Bright concentrated leading head at u=0.82 fading smoothly to tail!
    // --------------------------------------------------------------------
    bool isCinder = vKind > 1.5;
    float u = vUv.x;
    float v = abs(vUv.y * 2.0 - 1.0);

    // Taper width sharply from hot head down along the motion-blurred tail
    float headPos = 0.84;
    float along = u <= headPos
      ? pow(clamp(u / headPos, 0.0, 1.0), isCinder ? 1.8 : 2.35)
      : exp(-pow((u - headPos) / 0.14, 2.0) * 3.2);
    float widthShape = mix(0.24, 1.0, along);
    float across = exp(-pow(v / max(0.08, widthShape), 2.0) * (isCinder ? 3.8 : 5.4));

    float energy = along * across;
    if (energy < 0.015) discard;

    // Head burns hotter than cooling tail along the shutter streak!
    float tailCool = mix(0.62, 1.08, clamp(u / headPos, 0.0, 1.0));
    vec3 bb = sparkBlackbodyAgX(vKelvin * tailCool);
    float brightness = (isCinder ? 2.4 : 2.85) * (0.68 + 0.55 * vSpeedNorm) * energy;
    float a = clamp(energy * vAlpha, 0.0, 1.0);

    // Premultiplied additive-like glow for blinding incandescent needles
    gl_FragColor = vec4(bb * brightness * vAlpha, a * 0.25);
  }
`;

interface SparkRecord {
  active: boolean;
  kind: SparkKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
  phase: number;
  initialKelvin: number;
  tumble: number;
  tumbleSpeed: number;
  bouncesLeft: number;
}

export class SparkSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly posAttr: THREE.InstancedBufferAttribute;
  private readonly velAttr: THREE.InstancedBufferAttribute;
  private readonly metaAttr: THREE.InstancedBufferAttribute;
  private readonly thermalAttr: THREE.InstancedBufferAttribute;
  private readonly sparks: SparkRecord[] = [];
  private readonly activeIndices: number[] = [];
  private readonly activeFlags: Uint8Array;
  private cursor = 0;
  private simTime = 0;

  constructor(private readonly capacity = 560) {
    this.activeFlags = new Uint8Array(capacity);
    this.geometry = new THREE.PlaneGeometry(1, 1);

    this.posAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.velAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.metaAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.thermalAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);

    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.velAttr.setUsage(THREE.DynamicDrawUsage);
    this.metaAttr.setUsage(THREE.DynamicDrawUsage);
    this.thermalAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('aSparkPos', this.posAttr);
    this.geometry.setAttribute('aSparkVel', this.velAttr);
    this.geometry.setAttribute('aSparkMeta', this.metaAttr);
    this.geometry.setAttribute('aSparkThermal', this.thermalAttr);

    this.material = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      // Premultiplied alpha supports glowing needles AND dark cooling carbon ash flakes in 1 pass!
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = 'CataclysmSparkSystem';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 16;
    this.mesh.count = 0;
    this.mesh.visible = false;

    const id = new THREE.Matrix4();
    for (let i = 0; i < capacity; i++) {
      this.mesh.setMatrixAt(i, id);
      this.sparks.push({
        active: false,
        kind: SparkKind.Needle,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1,
        size: 0.08,
        phase: Math.random(),
        initialKelvin: 2500,
        tumble: 0,
        tumbleSpeed: 0,
        bouncesLeft: 0,
      });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public spawn(
    kind: SparkKind,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    size: number,
    initialKelvin?: number
  ): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    const s = this.sparks[idx];
    if (!this.activeFlags[idx]) {
      this.activeFlags[idx] = 1;
      this.activeIndices.push(idx);
    }
    if (idx + 1 > this.mesh.count) this.mesh.count = idx + 1;
    this.mesh.visible = true;
    s.active = true;
    s.kind = kind;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.age = 0;
    s.maxAge = Math.max(0.15, maxAge);
    s.size = size;
    s.phase = Math.random();
    s.tumble = Math.random() * Math.PI * 2;
    s.tumbleSpeed =
      kind === SparkKind.AshFlake
        ? (Math.random() > 0.5 ? 1 : -1) * (2.6 + Math.random() * 5.2)
        : 0;
    s.bouncesLeft = kind === SparkKind.Cinder ? 1 + (Math.random() < 0.55 ? 1 : 0) : 0;
    s.initialKelvin =
      initialKelvin ??
      (kind === SparkKind.Needle
        ? 2550 + Math.random() * 580
        : kind === SparkKind.AshFlake
        ? 1420 + Math.random() * 480
        : 2050 + Math.random() * 520);
  }

  /**
   * Fires a crisp clustered crackle pop burst synchronized with flame puffing surges.
   */
  public spawnCrackleBurst(
    x: number,
    y: number,
    z: number,
    scale: number,
    windX: number,
    windZ: number,
    count = 6
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spread = 1.6 + Math.random() * (4.2 + scale * 1.4);
      const isFlake = Math.random() < 0.24;
      const isCinder = !isFlake && Math.random() < 0.28;
      const kind = isFlake ? SparkKind.AshFlake : isCinder ? SparkKind.Cinder : SparkKind.Needle;
      this.spawn(
        kind,
        x + (Math.random() - 0.5) * scale * 0.42,
        y + Math.random() * scale * 0.35,
        z + (Math.random() - 0.5) * scale * 0.42,
        Math.cos(a) * spread + windX * 0.45,
        isFlake ? 2.4 + Math.random() * 3.4 : 5.4 + Math.random() * 7.8,
        Math.sin(a) * spread + windZ * 0.45,
        isFlake ? 2.4 + Math.random() * 3.2 : isCinder ? 1.5 + Math.random() * 1.8 : 0.45 + Math.random() * 0.85,
        isFlake ? 0.095 + Math.random() * 0.085 : isCinder ? 0.07 + Math.random() * 0.045 : 0.048 + Math.random() * 0.036
      );
    }
  }

  public update(
    dt: number,
    windX: number,
    windZ: number,
    plumes: readonly ThermalPlumeSource[],
    getGroundHeight: (x: number, z: number) => number
  ): void {
    this.simTime += dt;
    const posArr = this.posAttr.array as Float32Array;
    const velArr = this.velAttr.array as Float32Array;
    const metaArr = this.metaAttr.array as Float32Array;
    const thermArr = this.thermalAttr.array as Float32Array;

    const maxPlumes = Math.min(plumes.length, 10);
    let maxDirtyIdx = -1;
    let maxActiveIdx = -1;
    let dirty = false;

    for (let ai = this.activeIndices.length - 1; ai >= 0; ai--) {
      const i = this.activeIndices[ai];
      const s = this.sparks[i];
      if (!s.active) {
        this.activeFlags[i] = 0;
        const last = this.activeIndices.pop()!;
        if (ai < this.activeIndices.length) this.activeIndices[ai] = last;
        continue;
      }
      dirty = true;
      if (i > maxDirtyIdx) maxDirtyIdx = i;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.activeFlags[i] = 0;
        const last = this.activeIndices.pop()!;
        if (ai < this.activeIndices.length) this.activeIndices[ai] = last;
        thermArr[i * 3 + 1] = 0;
        posArr[i * 3 + 1] = -999;
        continue;
      }

      const life01 = s.age / s.maxAge;

      // Coupled thermal plume suction / updraft / mushroom crown divergence
      let px = 0;
      let py = 0;
      let pz = 0;
      if (s.kind !== SparkKind.Cinder && maxPlumes > 0) {
        for (let k = 0; k < maxPlumes; k++) {
          const plume = plumes[k];
          const dx = s.x - plume.x;
          const dz = s.z - plume.z;
          const maxR = 14.0 + plume.scale * 4.5;
          if (dx * dx + dz * dz > maxR * maxR) continue;
          const [ux, uy, uz] = sampleThermalPlumeVelocity(s.x, s.y, s.z, plume);
          px += ux;
          py += uy;
          pz += uz;
        }
        const gain = s.kind === SparkKind.AshFlake ? 0.92 : 0.65;
        px *= gain;
        py *= gain;
        pz *= gain;
      }

      if (s.kind === SparkKind.Cinder) {
        const gy = getGroundHeight(s.x, s.z);
        const res = stepSparkBallistic(s, dt, gy, 0.22, 10.6, 0.44);
        if (res.shouldShatter) {
          // Impact shatters cinder into 2-3 hot tiny radial needle sparks!
          const shards = 2 + (Math.random() < 0.5 ? 1 : 0);
          for (let k = 0; k < shards; k++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.8 + Math.random() * (res.impactSpeed * 0.55);
            this.spawn(
              SparkKind.Needle,
              s.x,
              gy + 0.06,
              s.z,
              Math.cos(ang) * spd,
              1.6 + Math.random() * 3.4,
              Math.sin(ang) * spd,
              0.24 + Math.random() * 0.34,
              0.036 + Math.random() * 0.025,
              2750
            );
          }
        }
      } else {
        // Lightweight analytical 3D helical curl swirl (serpentine whips & dancing flakes!)
        const freq = s.kind === SparkKind.AshFlake ? 2.4 : 6.8;
        const amp = s.kind === SparkKind.AshFlake ? 3.8 : 6.4;
        const sx = Math.sin(this.simTime * freq + s.y * 0.9 + s.phase * 19.3) * amp;
        const sz = Math.cos(this.simTime * (freq * 0.87) + s.x * 0.8 + s.phase * 13.7) * amp;
        const targetVx = windX * 0.65 + px + sx;
        const targetVz = windZ * 0.65 + pz + sz;
        const dragRate = s.kind === SparkKind.AshFlake ? 2.4 : 1.7;
        s.vx += (targetVx - s.vx) * dt * dragRate;
        s.vz += (targetVz - s.vz) * dt * dragRate;

        const grav = s.kind === SparkKind.AshFlake ? 1.15 : 2.35;
        s.vy += (py - grav) * dt;
        // Gentle aerodynamic damping stops vertical speed from exploding
        s.vy *= Math.max(0.0, 1.0 - dt * (s.kind === SparkKind.AshFlake ? 1.1 : 0.45));

        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        s.tumble += s.tumbleSpeed * dt;
      }

      const coolExp = s.kind === SparkKind.Needle ? 1.25 : s.kind === SparkKind.AshFlake ? 0.95 : 1.1;
      const kelvin = sparkTemperatureKelvin(life01, s.initialKelvin, coolExp);
      // Fast flickering crackle twinkle right near end-of-life
      const twinkle =
        s.kind === SparkKind.Needle
          ? 0.78 + 0.22 * Math.sin(this.simTime * 28.0 + s.phase * 47.0)
          : 1.0;
      const fade = (1.0 - Math.pow(life01, s.kind === SparkKind.AshFlake ? 1.85 : 2.15)) * twinkle;

      posArr[i * 3] = s.x;
      posArr[i * 3 + 1] = s.y;
      posArr[i * 3 + 2] = s.z;
      velArr[i * 3] = s.vx;
      velArr[i * 3 + 1] = s.vy;
      velArr[i * 3 + 2] = s.vz;
      metaArr[i * 4] = s.kind;
      metaArr[i * 4 + 1] = life01;
      metaArr[i * 4 + 2] = s.size;
      metaArr[i * 4 + 3] = s.phase;
      thermArr[i * 3] = kelvin;
      thermArr[i * 3 + 1] = Math.max(0, fade);
      thermArr[i * 3 + 2] = s.tumble;
      if (i > maxActiveIdx) maxActiveIdx = i;
    }

    const nextCount = maxActiveIdx + 1;
    this.mesh.count = nextCount;
    this.mesh.visible = nextCount > 0;

    if (dirty && maxDirtyIdx >= 0) {
      const cnt = maxDirtyIdx + 1;
      this.posAttr.clearUpdateRanges();
      this.posAttr.addUpdateRange(0, cnt * 3);
      this.posAttr.needsUpdate = true;
      this.velAttr.clearUpdateRanges();
      this.velAttr.addUpdateRange(0, cnt * 3);
      this.velAttr.needsUpdate = true;
      this.metaAttr.clearUpdateRanges();
      this.metaAttr.addUpdateRange(0, cnt * 4);
      this.metaAttr.needsUpdate = true;
      this.thermalAttr.clearUpdateRanges();
      this.thermalAttr.addUpdateRange(0, cnt * 3);
      this.thermalAttr.needsUpdate = true;
    }
  }

  public reset(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.sparks[i].active = false;
    }
    this.activeIndices.length = 0;
    this.activeFlags.fill(0);
    (this.thermalAttr.array as Float32Array).fill(0);
    this.thermalAttr.clearUpdateRanges();
    this.thermalAttr.needsUpdate = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
