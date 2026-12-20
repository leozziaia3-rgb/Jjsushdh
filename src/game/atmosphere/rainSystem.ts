import * as THREE from 'three';
import {
  RAIN_SURFACE,
  getRainQualityProfile,
  isPointInsideCabin,
  sampleCarSurfaceHeightOffset,
  sampleStormGust,
  type LocalRainLightCandidate,
  type RainQualityProfile,
} from './rainMath';

const MAX_RAIN_LIGHTS = 8;

/**
 * Shared GLSL illumination chunk for rain streaks, storm curtains, spray mist,
 * 3D Worthington splash crowns, ejecta droplets, impact rings, and lens bokeh.
 * Responds dynamically to real flashlight position/cone, 8 closest scene lights
 * (lanterns, road flare, car headlights/taillights, cemetery braziers), lightning,
 * moon, and sun via Mie forward scattering.
 */
const RAIN_LIGHT_GLSL = /* glsl */ `
  uniform vec3 uCamPos;
  uniform vec3 uFlashPos;
  uniform vec3 uFlashDir;
  uniform float uFlashOn;
  uniform float uFlashCos;
  uniform float uFlash;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform vec3 uSkyColor;
  uniform vec4 uLightPos[${MAX_RAIN_LIGHTS}]; // xyz = pos, w = 1.0 / max(range, 1.0)
  uniform vec4 uLightCol[${MAX_RAIN_LIGHTS}]; // rgb = linear color * intensity, w = active

  // Henyey-Greenstein style forward-scatter phase
  float rainPhaseHG(float cosTheta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.05, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  }

  vec3 evalRainLighting(vec3 worldPos, vec3 viewDir, float scatterBoost) {
    // 1. Directional sky/moon/sun backlight (gives realistic cool-silver edges vs dark night void)
    float sunCos = dot(viewDir, uSunDir);
    float moonCos = dot(viewDir, uMoonDir);
    float sunVis = smoothstep(-0.04, 0.14, uSunDir.y);
    float moonVis = smoothstep(-0.04, 0.16, uMoonDir.y);
    float mieSun = rainPhaseHG(sunCos, 0.68) * sunVis * 2.2;
    float mieMoon = rainPhaseHG(moonCos, 0.56) * moonVis * 1.15;

    // Subtle cool-slate ambient night visibility so drops stay delicately legible even in shadow
    vec3 col = uSkyColor * (0.58 + mieMoon * 1.15 + mieSun * 1.25 + uFlash * 2.85);
    col += vec3(0.18, 0.24, 0.34) * (0.42 + moonVis * 0.35);
    col += vec3(0.62, 0.78, 1.05) * (uFlash * 1.45);

    // 2. Real mounted tactical flashlight cone (exact hand origin & aim vector!)
    if (uFlashOn > 0.5) {
      vec3 toDrop = worldPos - uFlashPos;
      float fDist = length(toDrop);
      if (fDist < 34.0) {
        vec3 fDir = toDrop / max(fDist, 0.001);
        float cAng = dot(fDir, uFlashDir);
        float cone = smoothstep(uFlashCos - 0.14, uFlashCos + 0.16, cAng);
        float core = smoothstep(0.955, 0.996, cAng);
        float atten = 1.0 / (1.0 + fDist * fDist * 0.055);
        float sideScatter = 0.62 + 0.85 * (1.0 - abs(dot(viewDir, fDir)));
        col += vec3(1.0, 0.92, 0.76) * (cone * 0.95 + core * 1.05) * atten * sideScatter * scatterBoost;
      }
    }

    // 3. Up to 8 real local scene point lights (amber oil lanterns, crimson flare, car lights, braziers)
    for (int i = 0; i < ${MAX_RAIN_LIGHTS}; i++) {
      vec4 lp = uLightPos[i];
      vec4 lc = uLightCol[i];
      if (lc.w > 0.01) {
        vec3 d = worldPos - lp.xyz;
        float dist = length(d);
        float normD = dist * lp.w;
        if (normD < 1.25) {
          float falloff = clamp(1.0 - normD * 0.8, 0.0, 1.0);
          falloff = falloff * falloff / (1.0 + dist * dist * 0.16);
          float lScatter = 0.65 + 0.45 * rainPhaseHG(dot(viewDir, normalize(d + vec3(0.0001))), 0.35);
          // Blend slightly toward neutral glass white so tinted flares never turn water into solid neon lasers
          float lLum = dot(lc.rgb, vec3(0.299, 0.587, 0.114));
          vec3 glassCol = mix(lc.rgb, vec3(lLum), 0.38);
          col += glassCol * (falloff * lScatter * 0.46 * scatterBoost);
        }
      }
    }

    // Filmic soft shoulder compression so close bright lights gleam like crystal, never clipped laser beams
    return col / (vec3(1.0) + col * 0.48);
  }
`;

export interface CabinSpecLite {
  x: number;
  z: number;
  rotY: number;
}

export interface CabinDimLite {
  centerX: number;
  halfW: number;
  halfD: number;
}

export interface HyperRainCarBounds {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface HyperRainUpdateParams {
  time: number;
  dt: number;
  camPos: THREE.Vector3;
  camFwd: THREE.Vector3;
  camQuat: THREE.Quaternion;
  windX: number;
  windZ: number;
  gustTurbulence: number;
  playerVx: number;
  playerVz: number;
  rainIntensity: number;
  flashlightOn: boolean;
  flashlightPos: THREE.Vector3;
  flashlightDir: THREE.Vector3;
  flash: number;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  skyColor: THREE.Color;
  localLights: ReadonlyArray<LocalRainLightCandidate>;
  car?: HyperRainCarBounds;
}

export interface HyperRainEnvSamplers {
  groundHeightAt: (x: number, z: number) => number;
  puddleMaskAt: (x: number, z: number) => number;
  surfaceTypeAt: (x: number, z: number) => string;
  cabins: ReadonlyArray<CabinSpecLite>;
  cabinDim: CabinDimLite;
}

interface SplashAnchor {
  x: number;
  y: number;
  z: number;
  surface: number;
  scale: number;
  rate: number;
  phase: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Builds a custom 3D fluted Worthington crown cup geometry (open hollow flared chalice)
 * so every raindrop splash has authentic 3D volume, silhouette ridges, and Fresnel highlights
 * from ANY camera angle (never a flat 2D billboard!).
 */
function buildWorthingtonCrownGeometry(radialSegs = 12, heightSegs = 4): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const verts: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs; // 0 = base seated on puddle, 1 = fluted jagged rim
    // Base narrow -> waist curves outward into classic milk/water crown chalice
    const r = 0.42 + Math.pow(v, 1.35) * 0.68;
    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const ang = u * Math.PI * 2;
      // Subtle organic rib fluting around perimeter
      const flute = 1.0 + Math.sin(ang * 7.0) * 0.14 * v + Math.cos(ang * 11.0) * 0.08 * v;
      verts.push(Math.cos(ang) * r * flute, v, Math.sin(ang) * r * flute);
      uvs.push(u, v);
    }
  }

  const row = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a subtle procedural horizontal-to-vertical soft rain-sheet texture for distant
 * storm curtain walls & low ground splash bounce mist.
 */
function createRainCurtainTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Layer many thin vertical streaks of varying opacity for authentic distant rain sheets
  for (let i = 0; i < 180; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const len = 34 + Math.random() * 92;
    const alpha = 0.05 + Math.random() * 0.22;
    const lw = 0.7 + Math.random() * 1.4;
    const g = ctx.createLinearGradient(x, y, x, y + len);
    g.addColorStop(0.0, 'rgba(210, 228, 250, 0)');
    g.addColorStop(0.28, `rgba(215, 232, 252, ${alpha * 0.75})`);
    g.addColorStop(0.84, `rgba(235, 244, 255, ${alpha})`);
    g.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + len);
    ctx.stroke();

    // Wrap top/bottom seamlessly
    if (y + len > h) {
      const g2 = ctx.createLinearGradient(x, y - h, x, y - h + len);
      g2.addColorStop(0.0, 'rgba(210, 228, 250, 0)');
      g2.addColorStop(0.28, `rgba(215, 232, 252, ${alpha * 0.75})`);
      g2.addColorStop(0.84, `rgba(235, 244, 255, ${alpha})`);
      g2.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
      ctx.strokeStyle = g2;
      ctx.beginPath();
      ctx.moveTo(x, y - h);
      ctx.lineTo(x, y - h + len);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft feathered noise cloud texture for ground splash spray mist.
 */
function createSprayMistTexture(): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(s * 0.5, s * 0.52, 4, s * 0.5, s * 0.5, s * 0.48);
  g.addColorStop(0.0, 'rgba(220, 232, 248, 0.55)');
  g.addColorStop(0.45, 'rgba(185, 208, 235, 0.24)');
  g.addColorStop(0.78, 'rgba(155, 182, 214, 0.06)');
  g.addColorStop(1.0, 'rgba(140, 170, 205, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Hyperrealistic 6-Layer Pure-GPU Storm Rain & Ground Impact System:
 *  1. Near-field optical hero streaks (refracted caustic head + tumbling glint + real local lights)
 *  2. Mid-field dense toroidal precipitation shell (size-stratified velocity + wind shear)
 *  3. Far wind-swept storm curtain sheets (billowing rain walls lit by lightning & moon)
 *  4. Low ground splash-bounce vapor mist drifting across wet paths
 *  5. 3D sculpted Worthington crown splashes + parabolic ballistic ejecta droplets + ground rings
 *     (aware of puddles, mud/gravel, hypercar roof/hood clearcoat, and cabin roof eave drips!)
 *  6. Subtle out-of-focus cinematic near-lens bokeh droplets when looking into strong lights
 */
export class HyperRainSystem {
  public readonly group = new THREE.Group();
  private readonly profile: RainQualityProfile;
  private readonly env: HyperRainEnvSamplers;

  // Shared uniform objects mutated in-place (Zero GC per frame!)
  private readonly sharedUniforms: Record<string, THREE.IUniform>;
  private readonly lightPosArr: THREE.Vector4[] = [];
  private readonly lightColArr: THREE.Vector4[] = [];
  private readonly cabinVecs: THREE.Vector4[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  // Meshes
  private nearMesh!: THREE.Mesh;
  private midMesh!: THREE.Mesh;
  private curtainMesh!: THREE.Mesh;
  private mistMesh!: THREE.Mesh;
  private crownMesh!: THREE.Mesh;
  private ringMesh!: THREE.Mesh;
  private ejectaMesh!: THREE.Mesh;
  private eaveDripMesh!: THREE.Mesh;
  private bokehMesh!: THREE.Mesh;

  // Impact anchor ring buffers (amortized updates, zero per-frame matrix uploads!)
  private readonly anchors: SplashAnchor[] = [];
  private crownPosAttr!: THREE.InstancedBufferAttribute;
  private crownDataAttr!: THREE.InstancedBufferAttribute; // x=scale, y=rate, z=phase, w=surfaceCode
  private crownNormAttr!: THREE.InstancedBufferAttribute;

  private ejectaPosAttr!: THREE.InstancedBufferAttribute;
  private ejectaDataAttr!: THREE.InstancedBufferAttribute;
  private ejectaSeedAttr!: THREE.InstancedBufferAttribute; // x=angle, y=speed, z=elev, w=size

  private refreshCursor = 0;
  private lastAnchorCamX = 1e9;
  private lastAnchorCamZ = 1e9;
  private readonly gustSample = { x: 0, z: 0, gustStrength: 0 };

  private readonly curtainTex: THREE.CanvasTexture;
  private readonly mistTex: THREE.CanvasTexture;

  constructor(
    isSoftwareGl: boolean,
    isMobile: boolean,
    env: HyperRainEnvSamplers
  ) {
    this.profile = getRainQualityProfile(isSoftwareGl, isMobile);
    this.env = env;

    for (let i = 0; i < MAX_RAIN_LIGHTS; i++) {
      this.lightPosArr.push(new THREE.Vector4(0, -100, 0, 0.1));
      this.lightColArr.push(new THREE.Vector4(0, 0, 0, 0));
    }
    for (let i = 0; i < 4; i++) {
      const c = env.cabins[i];
      if (c) {
        this.cabinVecs.push(new THREE.Vector4(c.x, c.z, Math.cos(c.rotY), Math.sin(c.rotY)));
      } else {
        this.cabinVecs.push(new THREE.Vector4(9999, 9999, 1, 0));
      }
    }

    this.sharedUniforms = {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uCamQuat: { value: new THREE.Quaternion() },
      uWindVel: { value: new THREE.Vector2(-6.2, -3.4) },
      uPlayerVel: { value: new THREE.Vector2(0, 0) },
      uGust: { value: 0.7 },
      uIntensity: { value: 0.9 },
      uFlashPos: { value: new THREE.Vector3(0, 2, 30) },
      uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
      uFlashOn: { value: 1.0 },
      uFlashCos: { value: Math.cos(Math.PI / 5.2) },
      uFlash: { value: 0.0 },
      uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
      uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
      uSkyColor: { value: new THREE.Color(0x6d90ba) },
      uLightPos: { value: this.lightPosArr },
      uLightCol: { value: this.lightColArr },
      uCabins: { value: this.cabinVecs },
      uCabinBox: { value: new THREE.Vector3(env.cabinDim.centerX, env.cabinDim.halfW + 0.32, env.cabinDim.halfD + 0.32) },
      uCheckCabins: { value: 1.0 },
    };

    this.curtainTex = createRainCurtainTexture();
    this.mistTex = createSprayMistTexture();
    this.disposables.push(this.curtainTex, this.mistTex);

    this.nearMesh = this.buildDropLayer(this.profile.near, true);
    this.midMesh = this.buildDropLayer(this.profile.mid, false);
    this.curtainMesh = this.buildStormCurtains(this.profile.farCurtains);
    this.mistMesh = this.buildGroundSprayMist(this.profile.sprayMist);
    // Legacy additive ground-mist slabs are superseded by VolumetricAtmosphereSystem (terrain-hugging, zero wrap pops)
    this.mistMesh.visible = false;
    this.buildImpactSystems();
    this.eaveDripMesh = this.buildCabinEaveDrips(this.profile.eaveDrips);
    this.bokehMesh = this.buildLensBokehDrops(this.profile.bokehDrops);

    this.group.add(
      this.curtainMesh,
      this.midMesh,
      this.nearMesh,
      this.ringMesh,
      this.crownMesh,
      this.ejectaMesh,
      this.eaveDripMesh,
      this.bokehMesh
    );
  }

  private buildDropLayer(cfg: RainQualityProfile['near'], isHeroNear: boolean): THREE.Mesh {
    // 4 vertical segments allow subtle aerodynamic curvature in strong storm gusts
    const baseGeo = new THREE.PlaneGeometry(1, 1, 1, 4);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const offsets = new Float32Array(cfg.count * 3);
    // x = size/diameter norm (0..1), y = phase, z = individual speed jitter, w = thickness
    const seeds = new Float32Array(cfg.count * 4);
    for (let i = 0; i < cfg.count; i++) {
      offsets[i * 3] = Math.random();
      offsets[i * 3 + 1] = Math.random();
      offsets[i * 3 + 2] = Math.random();
      // Skew slightly toward finer drops with fewer massive hero glistening streaks (realistic Marshall-Palmer PSD!)
      const diam = Math.pow(Math.random(), 1.45);
      seeds[i * 4] = diam;
      seeds[i * 4 + 1] = Math.random() * 120.0;
      seeds[i * 4 + 2] = 0.85 + Math.random() * 0.34;
      seeds[i * 4 + 3] = cfg.minThickness + diam * (cfg.maxThickness - cfg.minThickness);
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = cfg.count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        ...this.sharedUniforms,
        uBoxHalf: { value: new THREE.Vector3(cfg.halfX, cfg.halfY, cfg.halfZ) },
        uSpeedRange: { value: new THREE.Vector2(cfg.minFallSpeed, cfg.maxFallSpeed) },
        uLenRange: { value: new THREE.Vector2(cfg.minLength, cfg.maxLength) },
        uWindCoupling: { value: cfg.windCoupling },
        uIsNear: { value: isHeroNear ? 1.0 : 0.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec2 uWindVel;
        uniform vec2 uPlayerVel;
        uniform float uGust;
        uniform float uIntensity;
        uniform vec3 uBoxHalf;
        uniform vec2 uSpeedRange;
        uniform vec2 uLenRange;
        uniform float uWindCoupling;
        uniform float uIsNear;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vFade;
        varying float vDropId;
        varying float vDiam;

        void main() {
          vUv = uv;
          float diam = aSeed.x;
          float phase = aSeed.y;
          vDropId = phase;
          vDiam = diam;

          // Smooth density thinning during drizzle/overcast transitions
          float activeMask = smoothstep(aOffset.z * 0.94, aOffset.z * 0.94 + 0.08, uIntensity);
          if (activeMask < 0.015) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vFade = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }

          // Gunn-Kinzer inspired size-dependent fall speed + wind shear
          float fallSpeed = mix(uSpeedRange.x, uSpeedRange.y, pow(diam, 0.72)) * aSeed.z * (0.86 + uIntensity * 0.30);
          float driftScale = uWindCoupling * mix(1.38, 0.76, diam);
          float turbX = sin(uTime * 1.45 + phase * 0.31) * 0.85 * uGust;
          float turbZ = cos(uTime * 1.18 + phase * 0.43) * 0.72 * uGust;

          vec3 relVel = vec3(
            uWindVel.x * driftScale + turbX - uPlayerVel.x,
            -fallSpeed,
            uWindVel.y * driftScale + turbZ - uPlayerVel.y
          );

          vec3 span = uBoxHalf * 2.0;
          vec3 advected = aOffset * span + relVel * (uTime + phase * 0.73);
          vec3 local = mod(advected - uCamPos + uBoxHalf, span) - uBoxHalf;
          vec3 center = uCamPos + local;

          // Orient ribbon along exact velocity vector facing camera
          vec3 vDir = normalize(relVel);
          vec3 toCam = normalize(uCamPos - center + vec3(0.0, 0.0001, 0.0));
          vec3 right = normalize(cross(vDir, toCam) + vec3(0.0001, 0.0, 0.0));

          float speedMag = length(relVel);
          // Physical motion-blur streak length (~1/32s shutter feel)
          float streakLen = mix(uLenRange.x, uLenRange.y, diam) * (0.58 + speedMag * 0.044);
          float dist = length(local);

          // Near drops stay crisp optical filaments; distant mid-field widens slightly to fight subpixel aliasing
          float thick = aSeed.w * mix(1.0 + clamp(dist * 0.018, 0.0, 0.85), 1.0 + clamp(dist * 0.048, 0.0, 1.9), 1.0 - uIsNear);
          // Slight natural aerodynamic wobble bend along mid-streak
          float bow = sin(uv.y * 3.14159265) * (0.012 + uGust * 0.018) * sin(uTime * 6.5 + phase * 4.1);

          // Note: plane position.y = +0.5 (uv.y=1) is upper trailing tail; -0.5 (uv.y=0) is lower leading caustic head!
          vec3 worldPos = center
                        + right * (position.x * thick + bow)
                        - vDir * (position.y * streakLen);

          vWorldPos = worldPos;
          float innerCut = uIsNear > 0.5 ? smoothstep(0.65, 1.65, dist) : smoothstep(7.2, 11.5, dist);
          float outerCut = 1.0 - smoothstep(uBoxHalf.x * 0.62, uBoxHalf.x * 0.99, dist);
          float heightCut = smoothstep(-2.5, 0.8, center.y) * (1.0 - smoothstep(uBoxHalf.y * 0.72, uBoxHalf.y, local.y));
          vFade = innerCut * outerCut * heightCut * activeMask;
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uIsNear;
        uniform vec4 uCabins[4];
        uniform vec3 uCabinBox;
        uniform float uCheckCabins;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vFade;
        varying float vDropId;
        varying float vDiam;

        ${RAIN_LIGHT_GLSL}

        void main() {
          if (vFade < 0.01) discard;

          // Exclude dry cabin interiors cleanly
          if (uCheckCabins > 0.5) {
            for (int i = 0; i < 4; i++) {
              vec4 c = uCabins[i];
              float dx = vWorldPos.x - c.x;
              float dz = vWorldPos.z - c.y;
              float lx = dx * c.z - dz * c.w;
              float lz = dx * c.w + dz * c.z;
              if (abs(lx - uCabinBox.x) < uCabinBox.y && abs(lz) < uCabinBox.z && vWorldPos.y < 5.35) {
                discard;
              }
            }
          }

          // Cross-section optical refraction profile: sharp inner glass core + subtle feathered outer halo
          float rx = abs(vUv.x - 0.5) * 2.0;
          float coreFilament = exp(-rx * rx * 14.0);
          float softHalo = exp(-rx * rx * 3.8) * 0.34;
          float crossProfile = coreFilament + softHalo;

          // Motion-blurred falling raindrop profile:
          // vUv.y = 1 is the trailing upper tip -> vUv.y = 0 is the leading refracted caustic head!
          float tailTaper = smoothstep(1.0, 0.28, vUv.y) * smoothstep(0.0, 0.12, vUv.y);
          float headBead = exp(-pow((vUv.y - 0.14) / 0.11, 2.0)) * 1.55;
          float streakProfile = tailTaper * 0.62 + headBead;

          // High-frequency raindrop oscillation/wobble glint as deformed drops tumble through light
          float glint = 0.68 + 0.42 * pow(max(0.0, sin(vDropId * 43.1 + uTime * 26.0 + vUv.y * 14.0)), 4.0);

          vec3 viewDir = normalize(vWorldPos - uCamPos);
          vec3 lightCol = evalRainLighting(vWorldPos, viewDir, uIsNear > 0.5 ? 1.35 : 0.95);
          // Subtle cool refractive edge highlight on big hero drops
          vec3 edgeTint = mix(vec3(0.76, 0.88, 1.0), vec3(1.0), coreFilament);
          vec3 finalCol = lightCol * edgeTint * (0.85 + vDiam * 0.48) * glint;

          // Opacity driven by subtle silver night base + real luminance boost inside flashlight/lantern/flare beams
          float lum = dot(finalCol, vec3(0.299, 0.587, 0.114));
          float baseAlpha = uIsNear > 0.5 ? (0.20 + uIntensity * 0.28) : (0.14 + uIntensity * 0.22);
          float alpha = crossProfile * streakProfile * vFade * clamp(baseAlpha + lum * 0.28, 0.0, 0.76);
          if (alpha < 0.008) discard;

          gl_FragColor = vec4(finalCol * (0.82 + headBead * 0.35), alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = isHeroNear ? 8 : 6;
    this.disposables.push(geo, mat);
    return mesh;
  }

  /**
   * Tall wind-swept distant storm curtain sheets scrolling across the valley to create
   * dense, layered downpour parallax & dramatic lightning silhouettes.
   */
  private buildStormCurtains(count: number): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const seeds = new Float32Array(count * 4); // x=angle, y=radius(20..52), z=width/height seed, w=phase
    for (let i = 0; i < count; i++) {
      seeds[i * 4] = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
      seeds[i * 4 + 1] = 19.0 + Math.random() * 34.0;
      seeds[i * 4 + 2] = 0.7 + Math.random() * 0.75;
      seeds[i * 4 + 3] = Math.random() * 100.0;
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // Normal blending with soft terrain-contact fade prevents bright white vertical curtain cutoffs
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        ...this.sharedUniforms,
        uCurtainTex: { value: this.curtainTex },
        uGroundRefY: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec2 uWindVel;
        uniform float uIntensity;
        uniform float uGroundRefY;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        varying float vBaseY;

        void main() {
          vUv = uv;
          float ang = aSeed.x + sin(uTime * 0.032 + aSeed.w) * 0.12;
          float rad = aSeed.y;
          float baseGround = uGroundRefY - 1.5;
          vBaseY = baseGround;
          vec3 center = vec3(uCamPos.x + cos(ang) * rad, baseGround + 8.5 + aSeed.z * 2.5, uCamPos.z + sin(ang) * rad);

          vec3 toCam = normalize(vec3(uCamPos.x - center.x, 0.0, uCamPos.z - center.z) + vec3(0.0001, 0.0, 0.0));
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
          // Slant curtain slightly with real wind direction
          vec3 slantUp = normalize(vec3(-uWindVel.x * 0.042, 1.0, -uWindVel.y * 0.042));

          float w = 15.0 * aSeed.z;
          float h = 22.0 * aSeed.z;
          vec3 wp = center + right * (position.x * w) + slantUp * (position.y * h);
          vWorldPos = wp;

          // Scroll streak sheet downward rapidly with wind sway
          vUv.x = uv.x * (1.1 + aSeed.z * 0.45) + sin(uTime * 0.28 + aSeed.w) * 0.12;
          vUv.y = uv.y * 1.35 + uTime * (0.85 + aSeed.z * 0.22) + aSeed.w * 0.1;

          // Smooth perimeter envelope so curtain edges never read as flat rectangles
          float edgeX = sin(uv.x * 3.14159265);
          float edgeY = smoothstep(0.0, 0.34, uv.y) * smoothstep(1.0, 0.62, uv.y);
          vAlpha = edgeX * edgeX * edgeY * smoothstep(0.22, 0.88, uIntensity) * 0.22;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uCurtainTex;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        varying float vBaseY;
        ${RAIN_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.004) discard;
          float s1 = texture2D(uCurtainTex, vUv).a;
          float s2 = texture2D(uCurtainTex, vUv * vec2(1.55, 1.25) + vec2(0.37, uTime * 0.15)).a;
          // Soft bottom terrain fade eliminates abrupt horizontal cut across hills
          float groundFade = smoothstep(0.0, 3.8, vWorldPos.y - vBaseY);
          float mask = (s1 * 0.58 + s2 * 0.42) * vAlpha * groundFade;
          if (mask < 0.006) discard;
          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 col = evalRainLighting(vWorldPos, rd, 0.62) * vec3(0.76, 0.84, 0.96);
          float outAlpha = clamp(mask * (0.48 + (uFlash / (1.0 + uFlash)) * 0.55), 0.0, 0.26);
          gl_FragColor = vec4(col, outAlpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.disposables.push(geo, mat);
    return mesh;
  }

  /**
   * Subtle rolling vapor/bounce-mist cushion hugging wet forest paths and puddles
   * during heavy rain, illuminated softly by nearby amber lanterns, flare, and flashlight.
   */
  private buildGroundSprayMist(count: number): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const offsets = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 4); // x=scale, y=phase, z=speed, w=height
    for (let i = 0; i < count; i++) {
      offsets[i * 3] = Math.random();
      offsets[i * 3 + 1] = Math.random();
      offsets[i * 3 + 2] = Math.random();
      seeds[i * 4] = 2.6 + Math.random() * 3.8;
      seeds[i * 4 + 1] = Math.random() * 50;
      seeds[i * 4 + 2] = 0.55 + Math.random() * 0.65;
      seeds[i * 4 + 3] = 0.35 + Math.random() * 0.95;
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        ...this.sharedUniforms,
        uMistTex: { value: this.mistTex },
        uGroundRefY: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec2 uWindVel;
        uniform float uIntensity;
        uniform float uGroundRefY;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;

        void main() {
          vUv = uv;
          float span = 30.0;
          vec2 drift = uWindVel * (0.28 * aSeed.z * uTime);
          vec2 local = mod(aOffset.xz * span + drift - uCamPos.xz + span * 0.5, span) - span * 0.5;
          float dist = length(local);
          float wy = uGroundRefY + aSeed.w + sin(uTime * 0.6 + aSeed.y) * 0.14;
          vec3 center = vec3(uCamPos.x + local.x, wy, uCamPos.z + local.y);

          vec3 toCam = normalize(vec3(uCamPos.x - center.x, 0.0, uCamPos.z - center.z) + vec3(0.0001, 0.0, 0.0));
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
          float w = aSeed.x * 1.45;
          float h = aSeed.x * 0.42;
          vec3 wp = center + right * (position.x * w) + vec3(0.0, position.y * h, 0.0);
          vWorldPos = wp;

          float distFade = smoothstep(2.2, 5.5, dist) * (1.0 - smoothstep(10.0, 14.8, dist));
          vAlpha = distFade * smoothstep(0.32, 0.96, uIntensity) * 0.14;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMistTex;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        ${RAIN_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.004) discard;
          float m = texture2D(uMistTex, vUv).a;
          float a = m * vAlpha;
          if (a < 0.004) discard;
          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 col = evalRainLighting(vWorldPos, rd, 0.72);
          gl_FragColor = vec4(col * 0.55, a);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.disposables.push(geo, mat);
    return mesh;
  }

  /**
   * Builds the synchronized 3D Worthington crown splash mesh, ground-conforming concentric
   * impact ring mesh, and ballistic secondary ejecta droplet mesh (all pure GPU!).
   */
  private buildImpactSystems(): void {
    const N = this.profile.crownSplashes;
    const K = this.profile.ejectaPerSplash;

    const crownPosArr = new Float32Array(N * 3);
    const crownDataArr = new Float32Array(N * 4); // scale, rate, phase, surfaceCode
    const crownNormArr = new Float32Array(N * 3);

    const ejectaPosArr = new Float32Array(N * K * 3);
    const ejectaDataArr = new Float32Array(N * K * 4);
    const ejectaSeedArr = new Float32Array(N * K * 4); // angle, speed, elev, size

    for (let i = 0; i < N; i++) {
      this.anchors.push({
        x: 0,
        y: -99,
        z: 0,
        surface: RAIN_SURFACE.DRY_SKIP,
        scale: 1,
        rate: 2.8 + Math.random() * 2.2,
        phase: Math.random(),
        nx: 0,
        ny: 1,
        nz: 0,
      });
      crownPosArr[i * 3 + 1] = -99;
      crownNormArr[i * 3 + 1] = 1;
      for (let j = 0; j < K; j++) {
        const idx = i * K + j;
        ejectaPosArr[idx * 3 + 1] = -99;
        // Distribute secondary micro-droplets organically in a fluted ring around each crown
        const baseAng = (j / K) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
        ejectaSeedArr[idx * 4] = baseAng;
        ejectaSeedArr[idx * 4 + 1] = 0.85 + Math.random() * 1.15; // launch speed m/s
        ejectaSeedArr[idx * 4 + 2] = 0.72 + Math.random() * 0.62; // elevation rad (~41..77 deg)
        ejectaSeedArr[idx * 4 + 3] = 0.011 + Math.random() * 0.012; // droplet size
      }
    }

    this.crownPosAttr = new THREE.InstancedBufferAttribute(crownPosArr, 3);
    this.crownDataAttr = new THREE.InstancedBufferAttribute(crownDataArr, 4);
    this.crownNormAttr = new THREE.InstancedBufferAttribute(crownNormArr, 3);

    this.ejectaPosAttr = new THREE.InstancedBufferAttribute(ejectaPosArr, 3);
    this.ejectaDataAttr = new THREE.InstancedBufferAttribute(ejectaDataArr, 4);
    this.ejectaSeedAttr = new THREE.InstancedBufferAttribute(ejectaSeedArr, 4);

    // 1. 3D Fluted Worthington Crown Cups
    const crownBase = buildWorthingtonCrownGeometry(12, 4);
    const crownGeo = new THREE.InstancedBufferGeometry();
    crownGeo.index = crownBase.index;
    crownGeo.attributes.position = crownBase.attributes.position;
    crownGeo.attributes.normal = crownBase.attributes.normal;
    crownGeo.attributes.uv = crownBase.attributes.uv;
    crownBase.dispose();
    crownGeo.setAttribute('aAnchorPos', this.crownPosAttr);
    crownGeo.setAttribute('aSplashData', this.crownDataAttr);
    crownGeo.setAttribute('aAnchorNorm', this.crownNormAttr);
    crownGeo.instanceCount = N;

    const crownMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: this.sharedUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aAnchorPos;
        attribute vec4 aSplashData; // x=scale, y=rate, z=phase, w=surfaceCode
        attribute vec3 aAnchorNorm;
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying float vLife;
        varying float vSurf;
        varying float vSeed;

        void main() {
          vUv = uv;
          float surf = aSplashData.w;
          vSurf = surf;
          vSeed = aSplashData.z;

          if (surf < 0.5 || uIntensity < 0.04) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vLife = 1.0;
            vWorldPos = vec3(0.0);
            vWorldNorm = vec3(0.0, 1.0, 0.0);
            return;
          }

          float rate = aSplashData.y * (0.78 + uIntensity * 0.42);
          float u = fract(uTime * rate + aSplashData.z);
          vLife = u;
          // Thin out active splashes at low drizzle intensity
          float activeMask = step(fract(aSplashData.z * 7.13), clamp(uIntensity * 1.18, 0.0, 1.0));
          if (activeMask < 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vLife = 1.0;
            vWorldPos = vec3(0.0);
            vWorldNorm = vec3(0.0, 1.0, 0.0);
            return;
          }

          // Surface-specific physical splash geometry multipliers (authentic centimeter raindrop scale!)
          // Suppress large cup crowns on dry/damp soil so glossy chalices pop strictly in standing puddles & car metal
          float hMult = surf < 1.5 ? 0.62 : (surf < 2.5 ? 0.18 : (surf < 3.5 ? 0.42 : 0.46));
          float rMult = surf < 1.5 ? 0.54 : (surf < 2.5 ? 0.28 : (surf < 3.5 ? 0.48 : 0.52));

          // Authentic Worthington curve: fast vertical flare -> delicate scalloped rim -> surface-tension collapse
          float rise = 1.0 - exp(-u * 16.0);
          float fall = pow(max(0.0, 1.0 - max(0.0, u - 0.12) / 0.88), 1.45);
          float sc = aSplashData.x;
          float crownH = rise * fall * 0.125 * hMult * sc;
          float crownR = (0.014 + pow(u, 0.56) * 0.088) * rMult * sc;

          // Asymmetric multi-harmonic rim breakup (eliminates regular starfish flower symmetry!)
          float ang = uv.x * 6.2831853 + aSplashData.z * 21.0;
          float spike = 0.68
            + 0.24 * sin(ang * 5.0 + aSplashData.z * 9.0) * uv.y
            + 0.20 * cos(ang * 8.0 - aSplashData.z * 14.0 + u * 3.0) * uv.y
            + 0.14 * sin(ang * 13.0 + aSplashData.z * 5.0) * uv.y;
          float flareOut = 1.0 + uv.y * uv.y * (0.24 + u * 0.36);

          vec3 localP = vec3(
            position.x * crownR * flareOut,
            position.y * crownH * max(0.25, spike),
            position.z * crownR * flareOut
          );
          // Random yaw orientation per impact
          float cs = cos(aSplashData.z * 6.2831853);
          float sn = sin(aSplashData.z * 6.2831853);
          localP.xz = vec2(localP.x * cs - localP.z * sn, localP.x * sn + localP.z * cs);

          vec3 wp = aAnchorPos + localP;
          vWorldPos = wp;
          vec3 nRot = vec3(normal.x * cs - normal.z * sn, normal.y, normal.x * sn + normal.z * cs);
          vWorldNorm = normalize(nRot);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying float vLife;
        varying float vSurf;
        varying float vSeed;
        ${RAIN_LIGHT_GLSL}

        void main() {
          float dist = length(vWorldPos - uCamPos);
          if (dist > 18.0) discard;
          float distFade = smoothstep(18.0, 3.5, dist);

          // Asymmetric scalloped rim edge mimicking liquid sheet tearing into droplets
          float ang = vUv.x * 6.2831853;
          float rimWave = sin(ang * 5.0 + vSeed * 19.0) * 0.14
                        + cos(ang * 9.0 - vLife * 6.0 + vSeed * 11.0) * 0.11
                        + sin(ang * 14.0 + vSeed * 7.0) * 0.08;
          float edgeMask = smoothstep(0.98, 0.50, vUv.y + rimWave - vLife * 0.22);
          float baseSoft = smoothstep(0.0, 0.22, vUv.y);
          float rimBead = exp(-pow((vUv.y - 0.68 + rimWave * 0.45) / 0.10, 2.0)) * 0.95;

          // Physical Fresnel grazing highlight on thin curved water film
          vec3 viewDir = normalize(vWorldPos - uCamPos);
          float fresnel = pow(1.0 - abs(dot(normalize(vWorldNorm), -viewDir)), 2.5);

          float lifeAlpha = vLife < 0.08 ? vLife / 0.08 : pow(max(0.0, 1.0 - (vLife - 0.08) / 0.92), 1.45);
          vec3 lightCol = evalRainLighting(vWorldPos, viewDir, 1.25);

          // Only puddles and car metal get strong silver water glint; soil gets subtle damp mist
          float surfVis = vSurf < 1.5 ? 0.95 : (vSurf < 2.5 ? 0.22 : 0.58);
          vec3 surfTint = vSurf < 1.5
            ? vec3(0.90, 0.95, 1.02)
            : (vSurf < 2.5 ? vec3(0.72, 0.66, 0.58) : vec3(0.92, 0.95, 1.0));

          float alpha = (edgeMask * baseSoft * (0.20 + fresnel * 0.52) + rimBead * 0.42) * lifeAlpha * distFade * surfVis;
          alpha *= clamp(0.45 + uIntensity * 0.55, 0.0, 1.0);
          if (alpha < 0.01) discard;

          gl_FragColor = vec4(lightCol * surfTint * (0.72 + rimBead * 0.45 + fresnel * 0.55), clamp(alpha * 0.68, 0.0, 0.72));
        }
      `,
    });

    this.crownMesh = new THREE.Mesh(crownGeo, crownMat);
    this.crownMesh.frustumCulled = false;
    this.crownMesh.renderOrder = 7;
    this.disposables.push(crownGeo, crownMat);

    // 2. Ground-Conforming Concentric Capillary Impact Rings
    const ringBase = new THREE.PlaneGeometry(1, 1);
    ringBase.rotateX(-Math.PI / 2);
    const ringGeo = new THREE.InstancedBufferGeometry();
    ringGeo.index = ringBase.index;
    ringGeo.attributes.position = ringBase.attributes.position;
    ringGeo.attributes.uv = ringBase.attributes.uv;
    ringBase.dispose();
    ringGeo.setAttribute('aAnchorPos', this.crownPosAttr);
    ringGeo.setAttribute('aSplashData', this.crownDataAttr);
    ringGeo.setAttribute('aAnchorNorm', this.crownNormAttr);
    ringGeo.instanceCount = N;

    const ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      blending: THREE.AdditiveBlending,
      uniforms: this.sharedUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aAnchorPos;
        attribute vec4 aSplashData;
        attribute vec3 aAnchorNorm;
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vLife;
        varying float vSurf;

        void main() {
          vUv = uv;
          float surf = aSplashData.w;
          vSurf = surf;
          if (surf < 0.5 || uIntensity < 0.04) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vLife = 1.0;
            vWorldPos = vec3(0.0);
            return;
          }
          float activeMask = step(fract(aSplashData.z * 7.13), clamp(uIntensity * 1.18, 0.0, 1.0));
          if (activeMask < 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vLife = 1.0;
            vWorldPos = vec3(0.0);
            return;
          }
          float rate = aSplashData.y * (0.78 + uIntensity * 0.42);
          float u = fract(uTime * rate + aSplashData.z);
          vLife = u;

          float rMult = surf < 1.5 ? 0.92 : (surf < 2.5 ? 0.34 : (surf < 3.5 ? 0.54 : 0.58));
          float diam = (0.04 + pow(u, 0.62) * 0.34) * rMult * aSplashData.x;

          // Build tangent frame aligned to actual ground/hood normal
          vec3 n = normalize(aAnchorNorm + vec3(0.0, 0.001, 0.0));
          vec3 t = normalize(cross(abs(n.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), n));
          vec3 b = cross(n, t);
          vec3 wp = aAnchorPos + n * 0.010 + (t * position.x + b * position.z) * diam;
          vWorldPos = wp;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vLife;
        varying float vSurf;
        ${RAIN_LIGHT_GLSL}

        void main() {
          float dist = length(vWorldPos - uCamPos);
          if (dist > 19.0) discard;
          float distFade = smoothstep(19.0, 3.5, dist);

          float r = length(vUv - 0.5) * 2.0; // 0 center -> 1 edge
          // Razor-thin dual-crest capillary wave ring (real puddle impact!)
          float crest1 = exp(-pow((r - 0.78) / 0.048, 2.0));
          float crest2 = exp(-pow((r - 0.48) / 0.055, 2.0)) * 0.45;
          float impactFlash = exp(-r * r * 28.0) * (1.0 - smoothstep(0.0, 0.16, vLife)) * 0.72;

          float env = sin(min(1.0, vLife * 1.4) * 1.570796) * pow(max(0.0, 1.0 - vLife), 1.5);
          float surfWeight = vSurf < 1.5 ? 0.92 : (vSurf < 2.5 ? 0.16 : 0.42);
          float ringVal = (crest1 + crest2 + impactFlash) * env * distFade * surfWeight;
          if (ringVal < 0.01) discard;

          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 col = evalRainLighting(vWorldPos, rd, 1.15);
          gl_FragColor = vec4(col * 0.95, clamp(ringVal * (0.34 + uIntensity * 0.34), 0.0, 0.56));
        }
      `,
    });

    this.ringMesh = new THREE.Mesh(ringGeo, ringMat);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.renderOrder = 3;
    this.disposables.push(ringGeo, ringMat);

    // 3. Ballistic Secondary Ejecta Micro-Droplets (parabolic velocity-aligned water beads!)
    const ejBase = new THREE.PlaneGeometry(1, 1);
    const ejGeo = new THREE.InstancedBufferGeometry();
    ejGeo.index = ejBase.index;
    ejGeo.attributes.position = ejBase.attributes.position;
    ejGeo.attributes.uv = ejBase.attributes.uv;
    ejBase.dispose();
    ejGeo.setAttribute('aAnchorPos', this.ejectaPosAttr);
    ejGeo.setAttribute('aSplashData', this.ejectaDataAttr);
    ejGeo.setAttribute('aEjectaSeed', this.ejectaSeedAttr);
    ejGeo.instanceCount = N * K;

    const ejMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: this.sharedUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aAnchorPos;
        attribute vec4 aSplashData;
        attribute vec4 aEjectaSeed; // x=angle, y=speed, z=elev, w=size
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec2 uWindVel;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        varying float vSurf;

        void main() {
          vUv = uv;
          float surf = aSplashData.w;
          vSurf = surf;
          if (surf < 0.5 || uIntensity < 0.08) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vAlpha = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }
          float activeMask = step(fract(aSplashData.z * 7.13), clamp(uIntensity * 1.18, 0.0, 1.0));
          if (activeMask < 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vAlpha = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }

          float rate = aSplashData.y * (0.78 + uIntensity * 0.42);
          float u = fract(uTime * rate + aSplashData.z);
          float tSec = u * 0.34; // crisp real ballistic arc duration ~0.34s

          float surfSpd = surf < 1.5 ? 1.18 : (surf < 2.5 ? 0.72 : 1.08);
          float spd = aEjectaSeed.y * surfSpd * aSplashData.x;
          float elev = aEjectaSeed.z;
          float ang = aEjectaSeed.x + aSplashData.z * 6.2831853;
          float vh = spd * cos(elev);
          float vy0 = spd * sin(elev);

          // Exact parabolic projectile motion + subtle wind drift
          vec3 vel = vec3(
            cos(ang) * vh + uWindVel.x * 0.14 * tSec,
            vy0 - 9.81 * tSec,
            sin(ang) * vh + uWindVel.y * 0.14 * tSec
          );
          vec3 disp = vec3(
            cos(ang) * vh * tSec + uWindVel.x * 0.07 * tSec * tSec,
            vy0 * tSec - 4.905 * tSec * tSec,
            sin(ang) * vh * tSec + uWindVel.y * 0.07 * tSec * tSec
          );
          if (disp.y < 0.0 || u > 0.92) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vAlpha = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }

          vec3 center = aAnchorPos + vec3(0.0, 0.02, 0.0) + disp;
          vec3 toCam = normalize(uCamPos - center + vec3(0.0, 0.001, 0.0));
          float vMag = max(length(vel), 0.15);
          vec3 vDir = vel / vMag;
          vec3 right = normalize(cross(vDir, toCam) + vec3(0.0001, 0.0, 0.0));

          // Motion-stretch bead along instantaneous tangent (round at apex, streaked on launch/fall!)
          float sz = aEjectaSeed.w * aSplashData.x;
          float len = sz * (1.2 + vMag * 1.45);
          vec3 wp = center + right * (position.x * sz) + vDir * (position.y * len);
          vWorldPos = wp;

          float dist = length(center - uCamPos);
          float distFade = smoothstep(18.0, 2.5, dist);
          vAlpha = distFade * (1.0 - smoothstep(0.55, 0.92, u)) * smoothstep(0.0, 0.05, u);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        varying float vSurf;
        ${RAIN_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.01) discard;
          vec2 p = (vUv - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float bead = exp(-r2 * 4.2);
          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 lightCol = evalRainLighting(vWorldPos, rd, 1.85);
          vec3 tint = vSurf < 2.5 && vSurf > 1.5 ? vec3(0.82, 0.74, 0.64) : vec3(0.95, 0.98, 1.08);
          gl_FragColor = vec4(lightCol * tint * 1.35, clamp(bead * vAlpha * 0.92, 0.0, 0.95));
        }
      `,
    });

    this.ejectaMesh = new THREE.Mesh(ejGeo, ejMat);
    this.ejectaMesh.frustumCulled = false;
    this.ejectaMesh.renderOrder = 8;
    this.disposables.push(ejGeo, ejMat);
  }

  /**
   * Dedicated concentrated falling water drip lines running cleanly along all 4 cabin porch eaves!
   */
  private buildCabinEaveDrips(count: number): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const posArr = new Float32Array(count * 3);
    const seedArr = new Float32Array(count * 4); // x=rate, y=phase, z=dropHeight, w=size
    const cabins = this.env.cabins;
    const dim = this.env.cabinDim;

    for (let i = 0; i < count; i++) {
      const c = cabins[i % Math.max(1, cabins.length)];
      if (!c) {
        posArr[i * 3 + 1] = -99;
        continue;
      }
      // Distribute drips along the two long roof eaves (±halfD + 0.35m overhang) & front porch edge
      const side = i % 3;
      let lx = 0;
      let lz = 0;
      if (side === 0) {
        lx = dim.centerX + (Math.random() - 0.5) * dim.halfW * 2.0;
        lz = dim.halfD + 0.38;
      } else if (side === 1) {
        lx = dim.centerX + (Math.random() - 0.5) * dim.halfW * 2.0;
        lz = -(dim.halfD + 0.38);
      } else {
        lx = dim.centerX - dim.halfW - 0.42;
        lz = (Math.random() - 0.5) * dim.halfD * 2.1;
      }
      const cosR = Math.cos(c.rotY);
      const sinR = Math.sin(c.rotY);
      const wx = c.x + lx * cosR + lz * sinR;
      const wz = c.z - lx * sinR + lz * cosR;
      const gy = this.env.groundHeightAt(wx, wz);

      posArr[i * 3] = wx;
      posArr[i * 3 + 1] = gy + 3.05; // eave height
      posArr[i * 3 + 2] = wz;

      seedArr[i * 4] = 0.65 + Math.random() * 1.1; // drip cadence
      seedArr[i * 4 + 1] = Math.random() * 10.0;
      seedArr[i * 4 + 2] = 3.05; // fall drop height to ground
      seedArr[i * 4 + 3] = 0.014 + Math.random() * 0.012;
    }

    geo.setAttribute('aEavePos', new THREE.InstancedBufferAttribute(posArr, 3));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArr, 4));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: this.sharedUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aEavePos;
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;

        void main() {
          vUv = uv;
          float dist = length(aEavePos - uCamPos);
          if (dist > 34.0 || uIntensity < 0.08) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vAlpha = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }
          // Accelerating gravity fall from eave lip (real heavy roof runoff!)
          float u = fract(uTime * aSeed.x + aSeed.y);
          float yDrop = u * u * aSeed.z;
          vec3 center = aEavePos - vec3(0.0, yDrop, 0.0);

          vec3 toCam = normalize(vec3(uCamPos.x - center.x, 0.0, uCamPos.z - center.z) + vec3(0.0001, 0.0, 0.0));
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
          float len = 0.08 + u * 0.34;
          vec3 wp = center + right * (position.x * aSeed.w) + vec3(0.0, position.y * len, 0.0);
          vWorldPos = wp;

          float distFade = smoothstep(34.0, 8.0, dist);
          vAlpha = distFade * smoothstep(0.08, 0.45, uIntensity) * smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.88, u);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        ${RAIN_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.01) discard;
          float rx = abs(vUv.x - 0.5) * 2.0;
          float core = exp(-rx * rx * 10.0);
          float bead = exp(-pow((vUv.y - 0.14) / 0.18, 2.0)) * 1.4 + smoothstep(1.0, 0.25, vUv.y) * 0.5;
          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 col = evalRainLighting(vWorldPos, rd, 1.5);
          gl_FragColor = vec4(col, clamp(core * bead * vAlpha * 0.72, 0.0, 0.85));
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    this.disposables.push(geo, mat);
    return mesh;
  }

  /**
   * Subtle cinema lens out-of-focus close-range bokeh raindrops visible only when catching
   * strong forward light (flashlight, lanterns, crimson flare, lightning, bright moon).
   */
  private buildLensBokehDrops(count: number): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const seeds = new Float32Array(count * 4); // x=u, y=v, z=size, w=phase
    for (let i = 0; i < count; i++) {
      seeds[i * 4] = Math.random();
      seeds[i * 4 + 1] = Math.random();
      seeds[i * 4 + 2] = 0.08 + Math.random() * 0.14;
      seeds[i * 4 + 3] = Math.random() * 100.0;
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: this.sharedUniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec3 uCamFwd;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;

        void main() {
          vUv = uv;
          if (uIntensity < 0.22) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vAlpha = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }
          // Recycle quickly right in front of the lens (1.3m..2.5m frustum space)
          float span = 3.2;
          float rx = mod(aSeed.x * span + uTime * 0.85 + aSeed.w, span) - span * 0.5;
          float ry = mod(aSeed.y * span - uTime * (2.6 + aSeed.z * 8.0) + aSeed.w * 1.7, span) - span * 0.5;
          float rz = 1.45 + fract(aSeed.w * 0.37) * 1.3;

          vec3 fwd = normalize(uCamFwd);
          vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)) + vec3(0.0001, 0.0, 0.0));
          vec3 up = cross(right, fwd);
          vec3 center = uCamPos + fwd * rz + right * rx + up * ry;
          float sz = aSeed.z;
          vec3 wp = center + right * (position.x * sz) + up * (position.y * sz * 1.65);
          vWorldPos = wp;

          vAlpha = smoothstep(0.22, 0.9, uIntensity) * 0.14;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vAlpha;
        ${RAIN_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.004) discard;
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          // Out-of-focus aperture bokeh disc with faint bright optical edge ring
          float disc = smoothstep(1.0, 0.72, r) * (0.45 + 0.55 * smoothstep(0.35, 0.88, r));
          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 col = evalRainLighting(vWorldPos, rd, 1.15);
          float lum = dot(col, vec3(0.299, 0.587, 0.114));
          // Show ultra-subtle motion-blurred rain streaks near lens ONLY inside strong forward illumination
          float litGate = smoothstep(0.65, 1.85, lum);
          float a = disc * vAlpha * litGate * 0.45;
          if (a < 0.005) discard;
          gl_FragColor = vec4(col * 0.72, clamp(a, 0.0, 0.09));
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 9;
    this.disposables.push(geo, mat);
    return mesh;
  }

  /**
   * Assigns one impact anchor near the camera, classifying surface material accurately:
   *  - Hypercar top body (roof/hood/deck) -> METAL_CAR
   *  - Inside cabin -> DRY_SKIP
   *  - Standing puddle -> PUDDLE
   *  - Gravel/stone path -> HARD_STONE
   *  - Wet forest soil -> WET_SOIL
   */
  private placeAnchor(
    i: number,
    cx: number,
    cz: number,
    forceNearPuddle: boolean,
    car?: HyperRainCarBounds
  ): void {
    const a = this.anchors[i];
    const K = this.profile.ejectaPerSplash;

    // Reserve ~14 slots directly on the Rosso Magma hypercar roof/hood when camera is close!
    if (car && i < 14) {
      const dxC = car.x - cx;
      const dzC = car.z - cz;
      if (dxC * dxC + dzC * dzC < 26 * 26) {
        const lx = (Math.random() - 0.5) * 1.72;
        const lz = (Math.random() - 0.5) * 4.1;
        const cosY = Math.cos(car.yaw);
        const sinY = Math.sin(car.yaw);
        const wx = car.x + lx * cosY + lz * sinY;
        const wz = car.z - lx * sinY + lz * cosY;
        const offY = sampleCarSurfaceHeightOffset(wx, wz, car.x, car.z, car.yaw);
        if (offY !== null) {
          a.x = wx;
          a.y = car.y + offY + 0.015;
          a.z = wz;
          a.surface = RAIN_SURFACE.METAL_CAR;
          a.scale = 0.72 + Math.random() * 0.45;
          a.nx = 0;
          a.ny = 1;
          a.nz = 0;
          this.writeAnchorSlot(i, a, K);
          return;
        }
      }
    }

    // Bias ~65% of anchors into puddles & close foreground paths so ground impacts pop richly!
    let wx = cx;
    let wz = cz;
    let bestSurf: number = RAIN_SURFACE.WET_SOIL;
    const tries = forceNearPuddle ? 4 : 2;
    for (let t = 0; t < tries; t++) {
      const ang = Math.random() * Math.PI * 2;
      const r = t === 0 && i % 2 === 0
        ? 1.4 + Math.random() * 6.5
        : 2.2 + Math.random() * 14.5;
      const tx = cx + Math.cos(ang) * r;
      const tz = cz + Math.sin(ang) * r;
      const gy = this.env.groundHeightAt(tx, tz);
      if (isPointInsideCabin(tx, gy + 0.4, tz, this.env.cabins, this.env.cabinDim)) {
        continue;
      }
      const st = this.env.surfaceTypeAt(tx, tz);
      if (st === 'wood') {
        wx = tx;
        wz = tz;
        bestSurf = RAIN_SURFACE.WOOD_EAVE;
        break;
      }
      const pm = this.env.puddleMaskAt(tx, tz);
      if (pm > 0.24) {
        wx = tx;
        wz = tz;
        bestSurf = RAIN_SURFACE.PUDDLE;
        break;
      }
      wx = tx;
      wz = tz;
      bestSurf = st === 'gravel' || st === 'stone' ? RAIN_SURFACE.HARD_STONE : RAIN_SURFACE.WET_SOIL;
    }

    const gy = this.env.groundHeightAt(wx, wz);
    const inside = isPointInsideCabin(wx, gy + 0.3, wz, this.env.cabins, this.env.cabinDim);
    a.x = wx;
    a.y = gy + 0.01;
    a.z = wz;
    a.surface = inside ? RAIN_SURFACE.DRY_SKIP : bestSurf;
    a.scale = bestSurf === RAIN_SURFACE.PUDDLE ? 0.85 + Math.random() * 0.65 : 0.7 + Math.random() * 0.5;

    // Estimate gentle terrain normal from finite differences for flush concentric rings
    const e = 0.25;
    const hL = this.env.groundHeightAt(wx - e, wz);
    const hR = this.env.groundHeightAt(wx + e, wz);
    const hD = this.env.groundHeightAt(wx, wz - e);
    const hU = this.env.groundHeightAt(wx, wz + e);
    const nx = hL - hR;
    const nz = hD - hU;
    const ny = e * 2;
    const invLen = 1 / Math.hypot(nx, ny, nz);
    a.nx = nx * invLen;
    a.ny = ny * invLen;
    a.nz = nz * invLen;

    this.writeAnchorSlot(i, a, K);
  }

  private writeAnchorSlot(i: number, a: SplashAnchor, K: number): void {
    const pArr = this.crownPosAttr.array as Float32Array;
    const dArr = this.crownDataAttr.array as Float32Array;
    const nArr = this.crownNormAttr.array as Float32Array;

    pArr[i * 3] = a.x;
    pArr[i * 3 + 1] = a.y;
    pArr[i * 3 + 2] = a.z;
    dArr[i * 4] = a.scale;
    dArr[i * 4 + 1] = a.rate;
    dArr[i * 4 + 2] = a.phase;
    dArr[i * 4 + 3] = a.surface;
    nArr[i * 3] = a.nx;
    nArr[i * 3 + 1] = a.ny;
    nArr[i * 3 + 2] = a.nz;

    const epArr = this.ejectaPosAttr.array as Float32Array;
    const edArr = this.ejectaDataAttr.array as Float32Array;
    for (let j = 0; j < K; j++) {
      const idx = i * K + j;
      epArr[idx * 3] = a.x;
      epArr[idx * 3 + 1] = a.y;
      epArr[idx * 3 + 2] = a.z;
      edArr[idx * 4] = a.scale;
      edArr[idx * 4 + 1] = a.rate;
      edArr[idx * 4 + 2] = a.phase;
      edArr[idx * 4 + 3] = a.surface;
    }
  }

  public update(params: HyperRainUpdateParams): void {
    const active = params.rainIntensity > 0.015;
    this.group.visible = active;
    if (!active) return;

    const u = this.sharedUniforms;
    const gust = sampleStormGust(
      params.time,
      params.windX,
      params.windZ,
      params.gustTurbulence,
      this.gustSample
    );

    u.uTime.value = params.time;
    u.uCamPos.value.copy(params.camPos);
    u.uCamFwd.value.copy(params.camFwd);
    u.uCamQuat.value.copy(params.camQuat);
    u.uWindVel.value.set(gust.x, gust.z);
    u.uPlayerVel.value.set(params.playerVx, params.playerVz);
    u.uGust.value = gust.gustStrength;
    u.uIntensity.value = params.rainIntensity;
    u.uFlashPos.value.copy(params.flashlightPos);
    u.uFlashDir.value.copy(params.flashlightDir).normalize();
    u.uFlashOn.value = params.flashlightOn ? 1.0 : 0.0;
    u.uFlash.value = params.flash;
    u.uSunDir.value.copy(params.sunDir);
    u.uMoonDir.value.copy(params.moonDir);
    u.uSkyColor.value.copy(params.skyColor);

    // Update up to 8 real scene point lights for physical rain & splash illumination
    const nLights = Math.min(MAX_RAIN_LIGHTS, params.localLights.length);
    for (let i = 0; i < MAX_RAIN_LIGHTS; i++) {
      if (i < nLights) {
        const l = params.localLights[i];
        this.lightPosArr[i].set(l.x, l.y, l.z, 1 / Math.max(1.0, l.range));
        this.lightColArr[i].set(l.r * l.intensity, l.g * l.intensity, l.b * l.intensity, 1.0);
      } else {
        this.lightColArr[i].set(0, 0, 0, 0);
      }
    }

    // Quick cabin proximity test so GPU skips box loop far away from cabins
    let nearCabin = false;
    const cx = params.camPos.x;
    const cz = params.camPos.z;
    for (let i = 0; i < this.cabinVecs.length; i++) {
      const dx = cx - this.cabinVecs[i].x;
      const dz = cz - this.cabinVecs[i].y;
      if (dx * dx + dz * dz < 48 * 48) {
        nearCabin = true;
        break;
      }
    }
    u.uCheckCabins.value = nearCabin ? 1.0 : 0.0;

    // Keep storm curtain base softly seated near local ground elevation
    const curtainMat = this.curtainMesh.material as THREE.ShaderMaterial;
    if (curtainMat.uniforms.uGroundRefY) {
      curtainMat.uniforms.uGroundRefY.value = this.env.groundHeightAt(cx, cz);
    }

    // Populate or refresh ground-impact anchor ring smoothly (amortized!)
    const camMoved = Math.hypot(cx - this.lastAnchorCamX, cz - this.lastAnchorCamZ);
    const N = this.anchors.length;
    if (camMoved > 12.0 || this.lastAnchorCamX > 1e8) {
      for (let i = 0; i < N; i++) {
        this.placeAnchor(i, cx, cz, true, params.car);
      }
      this.crownPosAttr.needsUpdate = true;
      this.crownDataAttr.needsUpdate = true;
      this.crownNormAttr.needsUpdate = true;
      this.ejectaPosAttr.needsUpdate = true;
      this.ejectaDataAttr.needsUpdate = true;
      this.lastAnchorCamX = cx;
      this.lastAnchorCamZ = cz;
    } else {
      // Refresh 8 slots per frame so puddles, moving car, and walking player always feel alive!
      let dirty = false;
      for (let k = 0; k < 8; k++) {
        const idx = this.refreshCursor;
        this.refreshCursor = (this.refreshCursor + 1) % N;
        const a = this.anchors[idx];
        const dx = a.x - cx;
        const dz = a.z - cz;
        if (dx * dx + dz * dz > 16.5 * 16.5 || (params.car && idx < 14) || a.surface === RAIN_SURFACE.DRY_SKIP) {
          this.placeAnchor(idx, cx, cz, true, params.car);
          dirty = true;
        }
      }
      if (dirty) {
        this.crownPosAttr.needsUpdate = true;
        this.crownDataAttr.needsUpdate = true;
        this.crownNormAttr.needsUpdate = true;
        this.ejectaPosAttr.needsUpdate = true;
        this.ejectaDataAttr.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
