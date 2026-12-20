/**
 * Hyperrealistic Volumetric Valley Fog & Wind-Driven Ground Storm Squall System.
 *
 * Next-level multi-layered atmospheric architecture:
 *  1. Dual-Stratified, 2-Point Slope-Draped Valley Fog (`fogLowMesh` + `fogMidMesh`):
 *     - Low band: dense ankle-to-waist cold-air mist blanket conforming to ditches,
 *       hollows, cemetery, dead swamp, and stream ravines via per-instance left/right
 *       terrain height draping (`aSlopeY`) + soft ground-contact & view-grazing fade.
 *     - Mid band: broad mid-canopy silhouette veils creating rich foreground/midground/
 *       background separation behind trunks, gate pillars, cabins, and the chapel.
 *  2. Synchronized Aerodynamic Ground Storm Squalls (`squallMesh`):
 *     - Sleek, low wind-sheared vapor ribbons stretched along real gust wind vector,
 *       2-point slope-draped upwind/downwind so they bend smoothly over slopes with
 *       zero hard cutoffs, view-angle grazing fade, dual-scroll turbulent advection,
 *       and rolling `sampleGustFrontFactor()` surges synchronized with wet terrain ripples!
 *  3. Wind-Swept Near-Ground Micro-Spray (`squallSprayPts`):
 *     - Real terrain-following airborne water-mist droplets whipping horizontally across
 *       wet soil and puddles inside active storm gusts, sparkling softly inside the
 *       tactical flashlight cone, oil lanterns, crimson road flare, and lightning!
 *  4. Zero Wrap Popping (`computeToroidalFade` fades every instance/drop strictly to 0).
 */

import * as THREE from 'three';
import {
  computeCalibratedFogAlpha,
  computeSlopeDrapeDelta,
  computeSquallStrength,
  computeToroidalFade,
  getAtmosphereQualityProfile,
  sampleGustFrontFactor,
  sampleValleyFogAffinity,
  wrapToroidalCoord,
  type AtmosphereQualityProfile,
} from './atmosphereMath';
import { sampleStormGust, type LocalRainLightCandidate } from './rainMath';

const MAX_ATMO_LIGHTS = 8;

const ATMO_LIGHT_GLSL = /* glsl */ `
  uniform vec3 uCamPos;
  uniform vec3 uFogTint;
  uniform vec3 uFlashPos;
  uniform vec3 uFlashDir;
  uniform float uFlashOn;
  uniform float uFlashCos;
  uniform float uFlash;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform vec4 uLightPos[${MAX_ATMO_LIGHTS}];
  uniform vec4 uLightCol[${MAX_ATMO_LIGHTS}];

  float atmoPhaseHG(float cosTheta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.08, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  }

  vec3 evalAtmoScatter(vec3 worldPos, vec3 viewDir, float scatterGain, float warmBoost) {
    float sunVis = smoothstep(-0.04, 0.22, uSunDir.y);
    float moonVis = smoothstep(-0.04, 0.2, uMoonDir.y);
    float mieSun = atmoPhaseHG(dot(viewDir, uSunDir), 0.62) * sunVis;
    float mieMoon = atmoPhaseHG(dot(viewDir, uMoonDir), 0.56) * moonVis;

    // Grounded cool slate-indigo base matching night horizon (NEVER opaque white blocks)
    vec3 baseCol = uFogTint * (0.86 + mieMoon * 0.72 + mieSun * 0.68);
    baseCol += vec3(0.042, 0.062, 0.092) * (0.55 + moonVis * 0.48);
    // Filmically compressed cool-blue lightning reveal
    baseCol += vec3(0.28, 0.39, 0.58) * (uFlash / (1.0 + uFlash * 0.82)) * 0.72;

    // Mounted tactical flashlight cone / hypercar headlight forward Mie scattering
    vec3 localCol = vec3(0.0);
    if (uFlashOn > 0.05) {
      vec3 toP = worldPos - uFlashPos;
      float fDist = length(toP);
      if (fDist < 42.0) {
        vec3 fDir = toP / max(fDist, 0.001);
        float cAng = dot(fDir, uFlashDir);
        float cone = smoothstep(uFlashCos - 0.16, uFlashCos + 0.14, cAng);
        float atten = 1.0 / (1.0 + fDist * fDist * 0.032);
        float fwd = 0.65 + 1.42 * atmoPhaseHG(dot(viewDir, fDir), 0.48);
        localCol += vec3(0.98, 0.86, 0.62) * cone * atten * fwd * 0.76 * scatterGain * uFlashOn;
      }
    }

    // Closest practical scene point lights (oil lanterns, crimson flare, car taillights)
    for (int i = 0; i < ${MAX_ATMO_LIGHTS}; i++) {
      vec4 lp = uLightPos[i];
      vec4 lc = uLightCol[i];
      if (lc.w > 0.01) {
        vec3 d = worldPos - lp.xyz;
        float dist = length(d);
        float nd = dist * lp.w;
        if (nd < 1.38) {
          float fall = clamp(1.0 - nd * 0.72, 0.0, 1.0);
          fall = fall * fall / (1.0 + dist * dist * 0.11);
          localCol += lc.rgb * (fall * 0.46 * warmBoost);
        }
      }
    }

    vec3 total = baseCol + localCol;
    return total / (vec3(1.0) + total * 0.56);
  }
`;

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number): number {
  return (
    valueNoise(x, y) * 0.52 +
    valueNoise(x * 2.07 + 11.3, y * 2.07 - 5.1) * 0.28 +
    valueNoise(x * 4.19 - 3.7, y * 4.19 + 9.2) * 0.14 +
    valueNoise(x * 8.11 + 1.4, y * 8.11 + 4.8) * 0.06
  );
}

/**
 * Domain-warped organic vapor texture — wispy curl tendrils & dark internal pockets,
 * feathered completely to zero before reaching quad borders.
 */
function createOrganicVaporTexture(size: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const wx = fbm(nx * 4.0 + 1.3, ny * 4.0 + 7.1) - 0.5;
      const wy = fbm(nx * 4.0 + 8.4, ny * 4.0 + 2.6) - 0.5;
      const n = fbm((nx + wx * 0.42) * 5.2, (ny + wy * 0.42) * 4.8);
      const ridge = 1.0 - Math.abs(fbm((nx - wy * 0.24) * 7.4, (ny + wx * 0.24) * 7.4) * 2.0 - 1.0);
      const dx = nx - 0.5;
      const dy = ny - 0.5;
      const r = Math.hypot(dx, dy);
      const mask = Math.max(0, 1 - r / 0.485);
      const smoothEdge = mask * mask * (3 - 2 * mask);
      const density = Math.max(0, Math.min(1, (n * 0.78 + ridge * 0.26 - 0.26) / 0.62));
      const a = Math.round(density * density * smoothEdge * 255);
      const idx = (y * size + x) * 4;
      const lum = Math.round(166 + n * 76 + ridge * 16);
      data[idx] = Math.min(255, lum);
      data[idx + 1] = Math.min(255, lum + 4);
      data[idx + 2] = Math.min(255, lum + 16);
      data[idx + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Anisotropic wind-sheared filament/spindrift texture with long ragged horizontal tails
 * for ground-level storm air & water gusts sweeping across wet soil and puddles.
 */
function createSquallWispTexture(size: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    const edgeY = Math.sin(ny * Math.PI);
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const edgeX = Math.sin(nx * Math.PI);
      const warp = (fbm(nx * 2.8 + 4.1, ny * 7.2) - 0.5) * 0.24;
      const streak = fbm((nx + warp) * 2.9, (ny - warp * 0.35) * 12.8);
      const shred = fbm(nx * 6.8 + 1.9, ny * 21.0 + 3.7);
      const raw = Math.max(0, (streak * 0.64 + shred * 0.42 - 0.34) / 0.54);
      // Taper vertically toward top faster so gusts hug low and curl into wisps
      const vBias = Math.pow(edgeY, 2.2) * (1.22 - ny * 0.44);
      const alpha = raw * raw * (edgeX * edgeX) * vBias;
      const idx = (y * size + x) * 4;
      const lum = Math.round(162 + streak * 86);
      data[idx] = Math.min(255, lum);
      data[idx + 1] = Math.min(255, lum + 9);
      data[idx + 2] = Math.min(255, lum + 22);
      data[idx + 3] = Math.round(Math.min(1, alpha) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface VolumetricAtmosphereEnv {
  groundHeightAt: (x: number, z: number) => number;
  riverDistAt: (x: number, z: number) => number;
  swampDistAt: (x: number, z: number) => number;
}

export interface VolumetricAtmosphereUpdateParams {
  time: number;
  dt: number;
  camPos: THREE.Vector3;
  fogTint: THREE.Color;
  fogDensity: number;
  rainIntensity: number;
  windX: number;
  windZ: number;
  gustTurbulence: number;
  flash: number;
  flashlightOn: boolean;
  flashlightPos: THREE.Vector3;
  flashlightDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  localLights: ReadonlyArray<LocalRainLightCandidate>;
  playerPos?: THREE.Vector3;
}

interface RibbonSeed {
  offX: number;
  offZ: number;
  width: number;
  height: number;
  yLift: number;
  speed: number;
  phase: number;
}

interface SpraySeed {
  offX: number;
  offZ: number;
  yLift: number;
  speed: number;
  phase: number;
  size: number;
}

interface FogLayerHandle {
  mesh: THREE.Mesh;
  posAttr: THREE.InstancedBufferAttribute;
  alphaAttr: THREE.InstancedBufferAttribute;
  slopeAttr: THREE.InstancedBufferAttribute;
  seeds: RibbonSeed[];
}

export class VolumetricAtmosphereSystem {
  public readonly group = new THREE.Group();
  private readonly profile: AtmosphereQualityProfile;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly vaporTex: THREE.CanvasTexture;
  private readonly squallTex: THREE.CanvasTexture;

  private readonly fogLow: FogLayerHandle;
  private readonly fogMid: FogLayerHandle;

  private readonly squallMesh: THREE.Mesh;
  private readonly squallPosAttr: THREE.InstancedBufferAttribute;
  private readonly squallAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly squallSlopeAttr: THREE.InstancedBufferAttribute;
  private readonly squallSeeds: RibbonSeed[] = [];

  private readonly sprayPts: THREE.Points;
  private readonly sprayPosAttr: THREE.BufferAttribute;
  private readonly sprayAlphaAttr: THREE.BufferAttribute;
  private readonly spraySeeds: SpraySeed[] = [];

  private readonly lightPosArr: THREE.Vector4[] = [];
  private readonly lightColArr: THREE.Vector4[] = [];
  private readonly gustScratch = { x: 0, z: 0, gustStrength: 0 };
  private readonly sharedUniforms: Record<string, THREE.IUniform>;
  private readonly fogLowSpan = 74;
  private readonly fogMidSpan = 96;
  private readonly squallSpan = 42;
  private readonly spraySpan = 26;
  private accumFogDriftX = 0;
  private accumFogDriftZ = 0;
  private accumSquallDriftX = 0;
  private accumSquallDriftZ = 0;
  private accumSprayDriftX = 0;
  private accumSprayDriftZ = 0;
  private billboardsEnabled = true;

  constructor(
    isSoftwareGl: boolean,
    isMobile: boolean,
    private readonly env: VolumetricAtmosphereEnv
  ) {
    this.profile = getAtmosphereQualityProfile(isSoftwareGl, isMobile);
    this.vaporTex = createOrganicVaporTexture(this.profile.noiseTexSize);
    this.squallTex = createSquallWispTexture(this.profile.noiseTexSize);
    this.disposables.push(this.vaporTex, this.squallTex);

    for (let i = 0; i < MAX_ATMO_LIGHTS; i++) {
      this.lightPosArr.push(new THREE.Vector4(0, -100, 0, 1));
      this.lightColArr.push(new THREE.Vector4(0, 0, 0, 0));
    }

    this.sharedUniforms = {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uFogTint: { value: new THREE.Color(0x0b121c) },
      uWindDir: { value: new THREE.Vector2(-0.88, -0.47) },
      uWindSpeed: { value: 6.5 },
      uFlashPos: { value: new THREE.Vector3() },
      uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
      uFlashOn: { value: 1.0 },
      uFlashCos: { value: Math.cos(Math.PI / 5.0) },
      uFlash: { value: 0.0 },
      uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
      uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
      uLightPos: { value: this.lightPosArr },
      uLightCol: { value: this.lightColArr },
      uPlayerPos: { value: new THREE.Vector3(0, -100, 0) },
      uPlayerFadeOn: { value: 0.0 },
    };

    // Low dense ankle-to-waist valley blanket
    this.fogLow = this.buildValleyFogLayer(this.profile.fogLowCount, this.fogLowSpan, {
      minW: 12.0,
      maxW: 22.0,
      minH: 1.85,
      maxH: 3.15,
      minLift: 0.12,
      maxLift: 0.78,
      minSpd: 0.55,
      maxSpd: 1.15,
      maxAlpha: 0.38,
      topFadeEnd: 4.2,
      renderOrder: 3,
      skyTilt: 0.26,
    });

    // Broad mid-canopy silhouette veil for layered forest depth separation
    this.fogMid = this.buildValleyFogLayer(this.profile.fogMidCount, this.fogMidSpan, {
      minW: 17.5,
      maxW: 29.0,
      minH: 3.4,
      maxH: 5.4,
      minLift: 1.55,
      maxLift: 4.25,
      minSpd: 0.42,
      maxSpd: 0.88,
      maxAlpha: 0.28,
      topFadeEnd: 8.6,
      renderOrder: 2,
      skyTilt: 0.18,
    });

    const squallBuilt = this.buildGroundSquallLayer(this.profile.squallCount);
    this.squallMesh = squallBuilt.mesh;
    this.squallPosAttr = squallBuilt.posAttr;
    this.squallAlphaAttr = squallBuilt.alphaAttr;
    this.squallSlopeAttr = squallBuilt.slopeAttr;

    const sprayBuilt = this.buildMicroSprayLayer(this.profile.sprayDropCount);
    this.sprayPts = sprayBuilt.points;
    this.sprayPosAttr = sprayBuilt.posAttr;
    this.sprayAlphaAttr = sprayBuilt.alphaAttr;

    this.group.add(this.fogMid.mesh, this.fogLow.mesh, this.squallMesh, this.sprayPts);
  }

  private buildValleyFogLayer(
    count: number,
    span: number,
    cfg: {
      minW: number;
      maxW: number;
      minH: number;
      maxH: number;
      minLift: number;
      maxLift: number;
      minSpd: number;
      maxSpd: number;
      maxAlpha: number;
      topFadeEnd: number;
      renderOrder: number;
      skyTilt: number;
    }
  ): FogLayerHandle {
    const baseGeo = new THREE.PlaneGeometry(1, 1, 3, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const posArr = new Float32Array(count * 4);
    const sizeArr = new Float32Array(count * 3);
    const alphaArr = new Float32Array(count);
    const slopeArr = new Float32Array(count);
    const seeds: RibbonSeed[] = [];

    const cols = Math.ceil(Math.sqrt(count));
    for (let i = 0; i < count; i++) {
      const gx = (i % cols + (Math.random() - 0.5) * 0.88) / cols;
      const gz = (Math.floor(i / cols) + (Math.random() - 0.5) * 0.88) / cols;
      const seed: RibbonSeed = {
        offX: gx * span,
        offZ: gz * span,
        width: cfg.minW + Math.random() * (cfg.maxW - cfg.minW),
        height: cfg.minH + Math.random() * (cfg.maxH - cfg.minH),
        yLift: cfg.minLift + Math.random() * (cfg.maxLift - cfg.minLift),
        speed: cfg.minSpd + Math.random() * (cfg.maxSpd - cfg.minSpd),
        phase: Math.random() * Math.PI * 2,
      };
      seeds.push(seed);
      sizeArr[i * 3] = seed.width;
      sizeArr[i * 3 + 1] = seed.height;
      sizeArr[i * 3 + 2] = seed.phase;
    }

    const posAttr = new THREE.InstancedBufferAttribute(posArr, 4);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArr, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    const slopeAttr = new THREE.InstancedBufferAttribute(slopeArr, 1);
    slopeAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', posAttr);
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizeArr, 3));
    geo.setAttribute('aAlpha', alphaAttr);
    geo.setAttribute('aSlopeY', slopeAttr);
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        ...this.sharedUniforms,
        uVaporTex: { value: this.vaporTex },
        uMaxAlpha: { value: cfg.maxAlpha },
        uTopFadeEnd: { value: cfg.topFadeEnd },
        uSkyTilt: { value: cfg.skyTilt },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aPos;
        attribute vec3 aSize;
        attribute float aAlpha;
        attribute float aSlopeY;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform float uSkyTilt;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vSurfNorm;
        varying float vLocalGroundY;
        varying float vAlpha;
        varying float vPhase;

        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vPhase = aSize.z;
          if (aAlpha < 0.002) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec3 baseCenter = vec3(aPos.x, aPos.y + aPos.w + sin(uTime * 0.21 + aSize.z) * 0.18, aPos.z);
          vec3 toCam = vec3(uCamPos.x - baseCenter.x, 0.0, uCamPos.z - baseCenter.z);
          float hLen = max(length(toCam), 0.001);
          toCam /= hLen;
          vec3 right = vec3(-toCam.z, 0.0, toCam.x);
          vec3 up = normalize(vec3(toCam.x * uSkyTilt, 1.0 - uSkyTilt * 0.12, toCam.z * uSkyTilt));

          // 2-point terrain slope draping keeps wide fog banks glued smoothly to hills & ditches
          float slopeOff = position.x * aSlopeY;
          float bow = (position.x * position.x) * -1.35;
          vec3 wp = baseCenter
            + right * (position.x * aSize.x)
            + up * (position.y * aSize.y)
            + vec3(0.0, slopeOff, 0.0)
            + toCam * bow;
          vLocalGroundY = aPos.y + slopeOff;
          vSurfNorm = normalize(cross(right, up));
          vWorldPos = wp;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uVaporTex;
        uniform float uTime;
        uniform float uMaxAlpha;
        uniform float uTopFadeEnd;
        uniform vec3 uPlayerPos;
        uniform float uPlayerFadeOn;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vSurfNorm;
        varying float vLocalGroundY;
        varying float vAlpha;
        varying float vPhase;
        ${ATMO_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.002) discard;

          // Opposing dual-drift sampling produces organic breathing filaments
          vec2 uvA = vUv + vec2(sin(uTime * 0.06 + vPhase) * 0.055, cos(uTime * 0.045 + vPhase) * 0.025);
          vec2 uvB = (vUv - 0.5) * vec2(0.84, 0.90) + 0.5 + vec2(sin(uTime * 0.04 - vPhase) * 0.04, -0.02);
          float dA = texture2D(uVaporTex, clamp(uvA, 0.0, 1.0)).a;
          float dB = texture2D(uVaporTex, clamp(uvB, 0.0, 1.0)).a;
          float vapor = smoothstep(0.05, 0.68, dA * 0.66 + dB * 0.54);
          if (vapor < 0.02) discard;

          float hAboveGround = vWorldPos.y - vLocalGroundY;
          float groundSoft = smoothstep(-0.10, 0.58, hAboveGround);
          float topSoft = 1.0 - smoothstep(uTopFadeEnd * 0.42, uTopFadeEnd, hAboveGround);

          vec3 toHit = vWorldPos - uCamPos;
          float camD = length(toHit);
          vec3 rd = toHit / max(camD, 0.001);
          float camSoft = smoothstep(2.2, 7.2, camD);
          float grazeSoft = mix(0.42, 1.0, smoothstep(0.05, 0.32, abs(dot(vSurfNorm, rd))));

          // Part fallback billboard ribbons softly around the protagonist silhouette (zero horizontal cuts)
          float playerSoft = 1.0;
          if (uPlayerFadeOn > 0.5) {
            float pRelY = vWorldPos.y - uPlayerPos.y;
            float pVert = smoothstep(-0.2, 0.55, pRelY) * (1.0 - smoothstep(1.9, 2.9, pRelY));
            float pDistXZ = length(vWorldPos.xz - uPlayerPos.xz);
            float pClear = (1.0 - smoothstep(0.55, 2.15, pDistXZ)) * pVert * 0.85;
            playerSoft = 1.0 - pClear;
          }

          float alpha = clamp(vapor * vAlpha * groundSoft * topSoft * camSoft * grazeSoft * playerSoft, 0.0, uMaxAlpha);
          if (alpha < 0.004) discard;

          // Self-shadowed vertical density gradient: darker cool belly hugging soil, moon-silvered crest
          float heightGrad = mix(0.72, 1.24, smoothstep(0.08, 2.2, hAboveGround));
          vec3 col = evalAtmoScatter(vWorldPos, rd, 1.22, 1.26) * heightGrad;
          col += vec3(0.048, 0.068, 0.102) * heightGrad;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = cfg.renderOrder;
    this.disposables.push(geo, mat);
    return { mesh, posAttr, alphaAttr, slopeAttr, seeds };
  }

  private buildGroundSquallLayer(count: number): {
    mesh: THREE.Mesh;
    posAttr: THREE.InstancedBufferAttribute;
    alphaAttr: THREE.InstancedBufferAttribute;
    slopeAttr: THREE.InstancedBufferAttribute;
  } {
    // Sleeker, lower wind-sheared ribbon with extra segments for fluid terrain draping & curl wave
    const baseGeo = new THREE.PlaneGeometry(1, 1, 6, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const posArr = new Float32Array(count * 4);
    const sizeArr = new Float32Array(count * 4); // width, height, phase, speed
    const alphaArr = new Float32Array(count);
    const slopeArr = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const seed: RibbonSeed = {
        offX: Math.random() * this.squallSpan,
        offZ: Math.random() * this.squallSpan,
        width: 5.5 + Math.random() * 5.8,
        height: 0.45 + Math.random() * 0.44,
        yLift: 0.06 + Math.random() * 0.34,
        speed: 0.85 + Math.random() * 0.72,
        phase: Math.random() * Math.PI * 2,
      };
      this.squallSeeds.push(seed);
      sizeArr[i * 4] = seed.width;
      sizeArr[i * 4 + 1] = seed.height;
      sizeArr[i * 4 + 2] = seed.phase;
      sizeArr[i * 4 + 3] = seed.speed;
    }

    const posAttr = new THREE.InstancedBufferAttribute(posArr, 4);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArr, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    const slopeAttr = new THREE.InstancedBufferAttribute(slopeArr, 1);
    slopeAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', posAttr);
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizeArr, 4));
    geo.setAttribute('aAlpha', alphaAttr);
    geo.setAttribute('aSlopeY', slopeAttr);
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        ...this.sharedUniforms,
        uSquallTex: { value: this.squallTex },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aPos;
        attribute vec4 aSize;
        attribute float aAlpha;
        attribute float aSlopeY;
        uniform float uTime;
        uniform vec2 uWindDir;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vSurfNorm;
        varying float vLocalGroundY;
        varying float vAlpha;
        varying float vPhase;

        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vPhase = aSize.z;
          if (aAlpha < 0.002) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec2 wDir = normalize(uWindDir + vec2(0.0001, 0.0));
          vec3 axisX = vec3(wDir.x, 0.0, wDir.y);
          vec3 axisSide = vec3(-wDir.y, 0.0, wDir.x);

          // 2-point upwind/downwind slope draping keeps gusts skimming wet hills smoothly
          float slopeOff = position.x * aSlopeY;
          float wave = sin(position.x * 6.0 - uTime * 2.8 * aSize.w + aSize.z) * 0.22;
          float lift = position.y * aSize.y + sin(position.x * 3.8 - uTime * 1.9 + aSize.z) * 0.06;
          // Subtle lateral shear gives 3D thickness when viewed from overhead or side
          vec3 center = vec3(aPos.x, aPos.y + aPos.w, aPos.z);
          vec3 wp = center
            + axisX * (position.x * aSize.x)
            + axisSide * (wave + position.y * 0.42)
            + vec3(0.0, lift + slopeOff, 0.0);
          vLocalGroundY = aPos.y + slopeOff;
          vSurfNorm = normalize(cross(axisX, vec3(axisSide.x * 0.42, 0.91, axisSide.z * 0.42)));
          vWorldPos = wp;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSquallTex;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vSurfNorm;
        varying float vLocalGroundY;
        varying float vAlpha;
        varying float vPhase;
        ${ATMO_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.002) discard;

          // Opposing dual-scroll turbulent advection inside the feathered spindrift envelope
          float scrollA = fract(vUv.x - uTime * 0.22 - vPhase * 0.05);
          float scrollB = fract(vUv.x * 1.35 - uTime * 0.34 + vPhase * 0.13);
          float envX = sin(vUv.x * 3.14159265);
          float envY = sin(vUv.y * 3.14159265);
          float wA = texture2D(uSquallTex, vec2(mix(vUv.x, scrollA, 0.34), vUv.y)).a;
          float wB = texture2D(uSquallTex, vec2(mix(vUv.x, scrollB, 0.42), clamp(vUv.y * 0.88 + 0.06, 0.0, 1.0))).a;
          // Feather ends cleanly and break up solid horizontal streaks
          float density = smoothstep(0.14, 0.78, (wA * 0.66 + wB * 0.46) * (envX * envX * envY));
          if (density < 0.02) discard;

          float hAbove = vWorldPos.y - vLocalGroundY;
          float groundSoft = smoothstep(0.01, 0.24, hAbove);
          float topSoft = 1.0 - smoothstep(0.42, 1.05, hAbove);

          vec3 toHit = vWorldPos - uCamPos;
          float camD = length(toHit);
          vec3 rd = toHit / max(camD, 0.001);
          // Clear near-player zone so ribbons never smear across camera lens or protagonist silhouette
          float camSoft = smoothstep(4.6, 10.8, camD);
          float grazeSoft = mix(0.22, 1.0, smoothstep(0.08, 0.42, abs(dot(vSurfNorm, rd))));

          float alpha = clamp(density * vAlpha * groundSoft * topSoft * camSoft * grazeSoft, 0.0, 0.14);
          if (alpha < 0.004) discard;

          vec3 col = evalAtmoScatter(vWorldPos, rd, 0.92, 0.88);
          // Stay grounded in natural dark slate storm tone (no artificial white smear lift)
          col = mix(col, col * vec3(0.92, 1.02, 1.14), 0.42);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.disposables.push(geo, mat);
    return { mesh, posAttr, alphaAttr, slopeAttr };
  }

  private buildMicroSprayLayer(count: number): {
    points: THREE.Points;
    posAttr: THREE.BufferAttribute;
    alphaAttr: THREE.BufferAttribute;
  } {
    const geo = new THREE.BufferGeometry();
    const posArr = new Float32Array(count * 3);
    const alphaArr = new Float32Array(count);
    const sizeArr = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const seed: SpraySeed = {
        offX: Math.random() * this.spraySpan,
        offZ: Math.random() * this.spraySpan,
        yLift: 0.04 + Math.random() * 0.52,
        speed: 0.72 + Math.random() * 0.95,
        phase: Math.random() * Math.PI * 2,
        size: 0.9 + Math.random() * 1.15,
      };
      this.spraySeeds.push(seed);
      sizeArr[i] = seed.size;
    }

    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.BufferAttribute(alphaArr, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('position', posAttr);
    geo.setAttribute('aAlpha', alphaAttr);
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizeArr, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        ...this.sharedUniforms,
      },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        attribute float aSize;
        uniform vec2 uWindDir;
        varying float vAlpha;
        varying vec3 vWorldPos;
        varying vec2 vWindScreen;
        varying float vStreak;
        void main() {
          vAlpha = aAlpha;
          vWorldPos = position;
          if (aAlpha < 0.005) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vWindScreen = vec2(1.0, 0.0);
            vStreak = 0.0;
            return;
          }
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec4 mvTip = modelViewMatrix * vec4(position + vec3(uWindDir.x, -0.05, uWindDir.y), 1.0);
          vec4 clipA = projectionMatrix * mv;
          vec4 clipB = projectionMatrix * mvTip;
          vec2 sDir = (clipB.xy / max(0.001, clipB.w)) - (clipA.xy / max(0.001, clipA.w));
          float sLen = length(sDir);
          vWindScreen = sLen > 0.0005 ? (sDir / sLen) : vec2(1.0, 0.0);
          vStreak = clamp(sLen * 6.5, 0.0, 1.0);
          gl_Position = clipA;
          float dist = max(2.2, -mv.z);
          gl_PointSize = clamp(aSize * (10.0 / dist), 1.0, 3.2);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying vec3 vWorldPos;
        varying vec2 vWindScreen;
        varying float vStreak;
        ${ATMO_LIGHT_GLSL}

        void main() {
          if (vAlpha < 0.005) discard;
          // Project fine mist fleck along true screen-space wind direction (flip Y for gl_PointCoord)
          vec2 p = gl_PointCoord - 0.5;
          vec2 wDir = vec2(vWindScreen.x, -vWindScreen.y);
          vec2 wPerp = vec2(-wDir.y, wDir.x);
          float along = dot(p, wDir);
          float across = dot(p, wPerp) * mix(1.15, 2.9, vStreak);
          float r2 = along * along + across * across;
          if (r2 > 0.25) discard;
          float soft = pow(1.0 - r2 * 4.0, 2.2);
          float camSoft = smoothstep(4.2, 8.8, length(vWorldPos - uCamPos));
          vec3 rd = normalize(vWorldPos - uCamPos);
          vec3 col = evalAtmoScatter(vWorldPos, rd, 1.05, 0.95);
          col = col * vec3(1.02, 1.08, 1.16);
          gl_FragColor = vec4(col, clamp(soft * vAlpha * camSoft, 0.0, 0.16));
        }
      `,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 5;
    this.disposables.push(geo, mat);
    return { points, posAttr, alphaAttr };
  }

  private updateFogLayer(
    layer: FogLayerHandle,
    span: number,
    cx: number,
    cz: number,
    fogDensity: number,
    alphaScale: number
  ): void {
    const posArr = layer.posAttr.array as Float32Array;
    const alphaArr = layer.alphaAttr.array as Float32Array;
    const slopeArr = layer.slopeAttr.array as Float32Array;
    const halfSpan = span * 0.5;

    for (let i = 0; i < layer.seeds.length; i++) {
      const s = layer.seeds[i];
      const lx = wrapToroidalCoord(s.offX, this.accumFogDriftX * s.speed, cx, span);
      const lz = wrapToroidalCoord(s.offZ, this.accumFogDriftZ * s.speed, cz, span);
      const wrapFade = computeToroidalFade(lx, lz, halfSpan, 2.8);
      if (wrapFade <= 0.004) {
        alphaArr[i] = 0;
        continue;
      }
      const wx = cx + lx;
      const wz = cz + lz;
      const gy = this.env.groundHeightAt(wx, wz);

      // Horizontal camera-right axis for 2-point terrain slope draping
      const hLen = Math.hypot(lx, lz) || 1;
      const rightX = lz / hLen;
      const rightZ = -lx / hLen;
      const halfW = s.width * 0.42;
      const gL = this.env.groundHeightAt(wx - rightX * halfW, wz - rightZ * halfW);
      const gR = this.env.groundHeightAt(wx + rightX * halfW, wz + rightZ * halfW);

      const affinity = sampleValleyFogAffinity(
        wx,
        wz,
        gy,
        this.env.riverDistAt(wx, wz),
        this.env.swampDistAt(wx, wz)
      );

      posArr[i * 4] = wx;
      posArr[i * 4 + 1] = gy;
      posArr[i * 4 + 2] = wz;
      posArr[i * 4 + 3] = s.yLift;
      slopeArr[i] = computeSlopeDrapeDelta(gL, gR, 2.8);
      alphaArr[i] = computeCalibratedFogAlpha(fogDensity, affinity) * alphaScale * wrapFade;
    }

    layer.posAttr.needsUpdate = true;
    layer.alphaAttr.needsUpdate = true;
    layer.slopeAttr.needsUpdate = true;
  }

  public setBillboardsEnabled(enabled: boolean): void {
    this.billboardsEnabled = enabled;
    if (!enabled) {
      this.fogLow.mesh.visible = false;
      this.fogMid.mesh.visible = false;
      this.squallMesh.visible = false;
    } else {
      this.fogLow.mesh.visible = true;
      this.fogMid.mesh.visible = true;
    }
  }

  public update(params: VolumetricAtmosphereUpdateParams): void {
    const dt = Math.min(0.05, Math.max(0.001, params.dt));
    const u = this.sharedUniforms;
    const cx = params.camPos.x;
    const cz = params.camPos.z;

    const gust = sampleStormGust(
      params.time,
      params.windX,
      params.windZ,
      params.gustTurbulence,
      this.gustScratch
    );
    const wMag = Math.max(0.001, Math.hypot(gust.x, gust.z));
    const wDirX = gust.x / wMag;
    const wDirZ = gust.z / wMag;

    // Continuous drift integration avoids jumps when wind shifts direction
    this.accumFogDriftX += gust.x * dt * 0.14;
    this.accumFogDriftZ += gust.z * dt * 0.14;
    this.accumSquallDriftX += gust.x * dt * 0.86;
    this.accumSquallDriftZ += gust.z * dt * 0.86;
    this.accumSprayDriftX += gust.x * dt * 1.48;
    this.accumSprayDriftZ += gust.z * dt * 1.48;

    u.uTime.value = params.time;
    u.uCamPos.value.copy(params.camPos);
    u.uFogTint.value.copy(params.fogTint);
    u.uWindDir.value.set(wDirX, wDirZ);
    u.uWindSpeed.value = wMag;
    u.uFlashPos.value.copy(params.flashlightPos);
    u.uFlashDir.value.copy(params.flashlightDir).normalize();
    u.uFlashOn.value = params.flashlightOn ? 1.0 : 0.0;
    u.uFlash.value = params.flash;
    u.uSunDir.value.copy(params.sunDir);
    u.uMoonDir.value.copy(params.moonDir);
    if (params.playerPos) {
      u.uPlayerPos.value.copy(params.playerPos);
      u.uPlayerFadeOn.value = 1.0;
    } else {
      u.uPlayerFadeOn.value = 0.0;
    }

    const nLights = Math.min(MAX_ATMO_LIGHTS, params.localLights.length);
    for (let i = 0; i < MAX_ATMO_LIGHTS; i++) {
      if (i < nLights) {
        const l = params.localLights[i];
        this.lightPosArr[i].set(l.x, l.y, l.z, 1 / Math.max(1, l.range));
        this.lightColArr[i].set(l.r * l.intensity, l.g * l.intensity, l.b * l.intensity, 1.0);
      } else {
        this.lightColArr[i].set(0, 0, 0, 0);
      }
    }

    // 1. Update dual-stratified, slope-draped valley fog layers (software GL fallback only when screen-space fog pass is off)
    if (this.billboardsEnabled) {
      this.fogLow.mesh.visible = true;
      this.fogMid.mesh.visible = true;
      this.updateFogLayer(this.fogLow, this.fogLowSpan, cx, cz, params.fogDensity, 1.0);
      this.updateFogLayer(this.fogMid, this.fogMidSpan, cx, cz, params.fogDensity, 0.78);
    }

    // 2. Update Ground-Level Wind-Driven Storm Squall Ribbons + Airborne Micro-Spray
    const squallStrength = computeSquallStrength(params.rainIntensity, gust.gustStrength);
    const showStorm = squallStrength > 0.015;
    this.squallMesh.visible = this.billboardsEnabled && showStorm;
    this.sprayPts.visible = showStorm;

    if (showStorm) {
      if (this.billboardsEnabled) {
      const sPosArr = this.squallPosAttr.array as Float32Array;
      const sAlphaArr = this.squallAlphaAttr.array as Float32Array;
      const sSlopeArr = this.squallSlopeAttr.array as Float32Array;
      const halfSq = this.squallSpan * 0.5;

      for (let i = 0; i < this.squallSeeds.length; i++) {
        const s = this.squallSeeds[i];
        const lx = wrapToroidalCoord(s.offX, this.accumSquallDriftX * s.speed, cx, this.squallSpan);
        const lz = wrapToroidalCoord(s.offZ, this.accumSquallDriftZ * s.speed, cz, this.squallSpan);
        const wrapFade = computeToroidalFade(lx, lz, halfSq, 2.0);
        if (wrapFade <= 0.004) {
          sAlphaArr[i] = 0;
          continue;
        }
        const wx = cx + lx;
        const wz = cz + lz;
        const gy = this.env.groundHeightAt(wx, wz);

        // 2-point upwind/downwind slope draping
        const halfW = s.width * 0.44;
        const gUp = this.env.groundHeightAt(wx - wDirX * halfW, wz - wDirZ * halfW);
        const gDn = this.env.groundHeightAt(wx + wDirX * halfW, wz + wDirZ * halfW);

        // Shared travelling gust-front envelope matching wet terrain cat's-paw ripples!
        const gustWave = sampleGustFrontFactor(wx, wz, wDirX, wDirZ, params.time, gust.gustStrength);
        const pulse = 0.35 + gustWave * 0.95;

        sPosArr[i * 4] = wx;
        sPosArr[i * 4 + 1] = gy;
        sPosArr[i * 4 + 2] = wz;
        sPosArr[i * 4 + 3] = s.yLift;
        sSlopeArr[i] = computeSlopeDrapeDelta(gUp, gDn, 2.4);
        sAlphaArr[i] = squallStrength * 0.18 * pulse * wrapFade;
      }
      this.squallPosAttr.needsUpdate = true;
      this.squallAlphaAttr.needsUpdate = true;
      this.squallSlopeAttr.needsUpdate = true;
      }

      // Update terrain-following wind-sheared near-ground micro-spray droplets
      const pArr = this.sprayPosAttr.array as Float32Array;
      const pAlphaArr = this.sprayAlphaAttr.array as Float32Array;
      const halfSp = this.spraySpan * 0.5;
      for (let i = 0; i < this.spraySeeds.length; i++) {
        const s = this.spraySeeds[i];
        const lx = wrapToroidalCoord(s.offX, this.accumSprayDriftX * s.speed, cx, this.spraySpan);
        const lz = wrapToroidalCoord(s.offZ, this.accumSprayDriftZ * s.speed, cz, this.spraySpan);
        const wrapFade = computeToroidalFade(lx, lz, halfSp, 4.0);
        if (wrapFade <= 0.008) {
          pAlphaArr[i] = 0;
          continue;
        }
        const wx = cx + lx;
        const wz = cz + lz;
        const gy = this.env.groundHeightAt(wx, wz);
        const bob = Math.sin(params.time * 4.2 + s.phase) * 0.03;
        const gustWave = sampleGustFrontFactor(wx, wz, wDirX, wDirZ, params.time, gust.gustStrength);
        pArr[i * 3] = wx;
        pArr[i * 3 + 1] = gy + s.yLift + bob;
        pArr[i * 3 + 2] = wz;
        pAlphaArr[i] = squallStrength * (0.08 + gustWave * 0.14) * wrapFade;
      }
      this.sprayPosAttr.needsUpdate = true;
      this.sprayAlphaAttr.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
