import * as THREE from 'three';
import type {
  EphemerisState,
  SkyWeatherSnapshot,
  UmbraSkyApi,
  WeatherStateName,
} from '../types';
import {
  CYCLE_DURATION_SEC,
  clamp01,
  createInitialEphemerisState,
  evaluateEphemeris,
  smoothstep,
  wrap01,
} from './ephemeris';
import { AtmosphereLuts, SKYVIEW_SAMPLE_GLSL } from './atmosphereLuts';
import {
  createVolumetricCloudAssets,
  sampleCloudShadowCPU,
  VOLUMETRIC_CLOUDS_GLSL,
  type VolumetricCloudAssets,
} from './volumetricClouds';
import { CELESTIAL_BODIES_GLSL } from './celestialBodies';
import {
  DynamicWeatherSystem,
  type LightningEvent,
} from './weatherSystem';
import {
  createWeatherSurfaceUniforms,
  type WeatherSurfaceUniforms,
} from './surfaceWetness';

const SKY_DOME_VERT_GLSL3 = /* glsl */ `
precision highp float;
in vec3 position;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldDir;
void main() {
  vWorldDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

function buildSkyDomeFragShader(useHalfResClouds: boolean): string {
  const cloudInclude = useHalfResClouds
    ? /* glsl */ `
uniform float uCloudCoverage;
uniform float uTime;
`
    : VOLUMETRIC_CLOUDS_GLSL;

  const cloudSample = useHalfResClouds
    ? `vec4 clouds = vec4(0.0, 0.0, 0.0, 1.0);
  if (rd.y > 0.0) {
    float _cAz = atan(rd.x, rd.z);
    float _cU = fract(_cAz * 0.15915494309);
    float _cLat = asin(clamp(rd.y, 0.0, 1.0));
    float _cV = clamp(sqrt(_cLat * 0.63661977237), 0.0, 1.0);
    clouds = texture(uCloudsTex, vec2(_cU, _cV));
  }`
    : `vec4 clouds = vec4(0.0, 0.0, 0.0, 1.0);
  if (uUseHalfResClouds > 0.5) {
    if (rd.y > 0.0) {
      float _cAz = atan(rd.x, rd.z);
      float _cU = fract(_cAz * 0.15915494309);
      float _cLat = asin(clamp(rd.y, 0.0, 1.0));
      float _cV = clamp(sqrt(_cLat * 0.63661977237), 0.0, 1.0);
      clouds = texture(uCloudsTex, vec2(_cU, _cV));
    }
  } else {
    clouds = renderVolumetricClouds(rd, uSunDir, uMoonDir, jitter);
  }`;

  return /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;

in vec3 vWorldDir;
out vec4 fragColor;

uniform sampler2D uSkyViewLut;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uTurbidity;
uniform float uHumidity;
uniform float uFogDensity;
uniform float uExposureScale;
uniform vec3 uHorizonFogColor;
uniform float uOutputLinear;
uniform sampler2D uCloudsTex;
uniform vec2 uDrawingBufferSize;
uniform float uUseHalfResClouds;

${SKYVIEW_SAMPLE_GLSL}
${cloudInclude}
${CELESTIAL_BODIES_GLSL}

// Interleaved Gradient Noise dithering to eliminate banding in HDR gradients
float skyIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Smooth AgX-matching fallback curve ONLY used when rendering directly without EffectComposer/OutputPass
vec3 skyToneMapAgxFallback(vec3 color) {
  const mat3 AgXInset = mat3(
    0.856627153315983, 0.137318972929847, 0.11189821299995,
    0.0951212405381588, 0.761241990602591, 0.0767994186031903,
    0.0482516061458583, 0.101439036467562, 0.811302368396859
  );
  const mat3 AgXOutset = mat3(
    1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
    -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
    -0.016493938717834573, -0.016493938717834257, 1.2519364065950405
  );
  vec3 c = AgXInset * max(color, vec3(0.0));
  c = clamp((log2(max(c, vec3(1e-6))) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
  vec3 x2 = c * c;
  vec3 x4 = x2 * x2;
  c = +15.5 * x4 * x2
      - 40.14 * x4 * c
      + 31.96 * x4
      - 6.868 * x2 * c
      + 0.4298 * x2
      + 0.1191 * c
      - 0.00232;
  c = AgXOutset * c;
  return clamp(pow(max(c, vec3(0.0)), vec3(2.2)), 0.0, 1.0);
}

// Exact linear -> sRGB transfer so fallback direct render matches MeshPhysicalMaterial output colorspace
vec3 skyLinearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

void main() {
  vec3 rd = normalize(vWorldDir);
  float jitter = skyIgn(gl_FragCoord.xy);

  // 1. Sample Hillaire (2020) Sky-View LUT with nonlinear horizon resolution
  vec3 skyCol = texture(uSkyViewLut, dirToSkyViewUv(rd)).rgb;

  // 2. Sample 0.5x HalfFloat volumetric clouds RT (bilinear upscale) or fall back inline
  ${cloudSample}
  float cloudTrans = clouds.a;

  // 3. Deep space stars, Milky Way, dark dust lanes & sporadic shooting stars (fully occluded by clouds)
  vec3 spaceCol = renderDeepSpace(rd, uSunDir, uMoonDir, cloudTrans);

  // 4. Hyperrealistic Solar disc + limb darkening + granulation + Mie corona
  vec3 sunDisc = renderSolarDisc(rd, uSunDir) * mix(0.18, 1.0, cloudTrans);

  // 5. Procedural 3D cratered Moon + Hapke BRDF + earthshine + 22-deg ice halo
  vec3 moonDisc = renderProceduralMoon(rd, uMoonDir, uSunDir, cloudTrans);

  // Combine physical linear HDR layers
  vec3 col = (skyCol + spaceCol + sunDisc + moonDisc) * cloudTrans + clouds.rgb;

  // 6. Soft aerial horizon coupling matching distant textured mountains cleanly
  float hazeBand = exp(-max(0.0, rd.y) * mix(18.0, 9.0, clamp(uFogDensity, 0.0, 1.0)));
  float hazeAmt = clamp(hazeBand * (0.28 + uFogDensity * 0.30), 0.0, 0.68);
  col = mix(col, uHorizonFogColor, hazeAmt);

  // Soft below-horizon ground bounce so no sharp black seam ever appears beneath distant ridges
  if (rd.y < 0.0) {
    float gFade = smoothstep(-0.22, 0.0, rd.y);
    col = mix(uHorizonFogColor * 0.65, col, gFade);
  }

  // Unified exposure: when EffectComposer + OutputPass is active, output true linear HDR
  // so bloom + AgX tone mapping apply identically to sky AND world geometry!
  vec3 exposed = max(col * 0.58, vec3(0.0));
  if (uOutputLinear > 0.5) {
    fragColor = vec4(exposed, 1.0);
    return;
  }

  vec3 mapped = skyToneMapAgxFallback(exposed * uExposureScale);
  mapped = skyLinearToSrgb(mapped);
  // Subtle IGN dither post-encoding (zero visible gradient banding at twilight/night)
  mapped += (jitter - 0.5) * (1.2 / 255.0);
  fragColor = vec4(clamp(mapped, 0.0, 1.0), 1.0);
}
`;
}

// Dedicated ultra-fast linear HDR sky shader for live PMREM IBL capture (zero 3D cloud raymarch!)
const IBL_SKY_FRAG_GLSL3 = /* glsl */ `
precision highp float;
in vec3 vWorldDir;
out vec4 fragColor;
uniform sampler2D uSkyViewLut;
uniform vec3 uHorizonFogColor;
uniform vec3 uAmbientSkyColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunLightColor;
uniform vec3 uMoonLightColor;
uniform float uCloudCoverage;
${SKYVIEW_SAMPLE_GLSL}
void main() {
  vec3 rd = normalize(vWorldDir);
  vec3 skyCol = texture(uSkyViewLut, dirToSkyViewUv(rd)).rgb;
  float upMix = smoothstep(-0.08, 0.55, rd.y);
  vec3 col = mix(uHorizonFogColor * 0.85, mix(skyCol, uAmbientSkyColor * 1.1, uCloudCoverage * 0.65), upMix);
  // Soft directional sun & moon glow lobes for sharper specular reflections on wet stone, metal & puddles
  float cloudAtten = mix(1.0, 0.25, clamp(uCloudCoverage, 0.0, 1.0));
  float sunElev = smoothstep(-0.06, 0.14, uSunDir.y);
  float sunLobe = pow(max(0.0, dot(rd, normalize(uSunDir))), 24.0) * 1.45 * sunElev * cloudAtten;
  float moonElev = smoothstep(-0.06, 0.12, uMoonDir.y);
  float moonLobe = pow(max(0.0, dot(rd, normalize(uMoonDir))), 32.0) * 0.72 * moonElev * mix(1.0, 0.35, uCloudCoverage);
  col += uSunLightColor * sunLobe + uMoonLightColor * moonLobe;
  if (rd.y < 0.0) col = mix(uHorizonFogColor * 0.28, uHorizonFogColor * 0.65, smoothstep(-0.6, 0.0, rd.y));
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

// Full 360° upper-hemisphere equirectangular cloud map — 100% world-locked (zero camera-turn cuts!)
const CLOUDS_PASS_VERT_GLSL3 = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const CLOUDS_PASS_FRAG_GLSL3 = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;

in vec2 vUv;
out vec4 fragColor;

uniform vec3 uSunDir;
uniform vec3 uMoonDir;

${VOLUMETRIC_CLOUDS_GLSL}

float cloudIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  float lon = vUv.x * (2.0 * 3.14159265359);
  float lat = (vUv.y * vUv.y) * (0.5 * 3.14159265359);
  float cosLat = cos(lat);
  vec3 rd = normalize(vec3(cosLat * sin(lon), sin(lat), cosLat * cos(lon)));
  float jitter = cloudIgn(gl_FragCoord.xy);
  fragColor = renderVolumetricClouds(rd, uSunDir, uMoonDir, 0.44 + 0.12 * jitter);
}
`;

export interface SkyWeatherSystemOptions {
  initialTime?: number; // 0..1 (default 0.04 ≈ 00:57 atmospheric night)
  initialWeather?: WeatherStateName;
  timeScale?: number;
  skyRadius?: number;
  onLightningStrike?: (ev: LightningEvent) => void;
}

export class SkyWeatherSystem {
  public readonly skyMesh: THREE.Mesh;
  public readonly surfaceUniforms: WeatherSurfaceUniforms;
  public readonly weather: DynamicWeatherSystem;
  public readonly luts: AtmosphereLuts;
  public readonly clouds: VolumetricCloudAssets;
  public readonly ephemeris: EphemerisState;

  public normalizedTime: number;
  public dayIndex = 0;
  public timeScale: number;
  public paused = false;
  public sunCloudOcclusion = 0;
  public exposureEv = 0;
  public currentExposure = 1.0;

  private readonly skyMat: THREE.RawShaderMaterial;
  private readonly cloudsMat: THREE.RawShaderMaterial;
  private readonly cloudsScene: THREE.Scene;
  private readonly cloudsCam: THREE.OrthographicCamera;
  private readonly cloudsMesh: THREE.Mesh;
  private readonly cloudsRt: THREE.WebGLRenderTarget | null;
  private readonly _bufSize = new THREE.Vector2();
  private readonly iblSkyMat: THREE.RawShaderMaterial;
  private readonly iblCubeRt: THREE.WebGLCubeRenderTarget;
  private readonly iblCubeCam: THREE.CubeCamera;
  private readonly iblScene: THREE.Scene;
  private readonly iblSkyMesh: THREE.Mesh;
  private readonly pmrem: THREE.PMREMGenerator;
  private envRt: THREE.WebGLRenderTarget | null = null;
  private iblTimer = 0;
  private iblLastSunY = -99;
  private iblLastCov = -99;
  private iblNeedsRefresh = true;
  private forceSkyViewNext = false;
  private snapExposure = false;

  private readonly sunShaftGroup: THREE.Group;
  private readonly sunShaftMat: THREE.ShaderMaterial;

  private cloudOffsetU = 0;
  private cloudOffsetV = 0;
  private shaderTime = 0;
  private readonly onLightningStrike?: (ev: LightningEvent) => void;

  // Zero-GC reusable scratch math objects
  private readonly _sunDir = new THREE.Vector3();
  private readonly _moonDir = new THREE.Vector3();
  private readonly _boltDir = new THREE.Vector3(0.3, 0.5, -0.8);
  private readonly _sunColor = new THREE.Color();
  private readonly _moonColor = new THREE.Color();
  private readonly _ambSkyColor = new THREE.Color();
  private readonly _horizonFogColor = new THREE.Color();
  private readonly _keyColor = new THREE.Color();
  private readonly _lightningTint = new THREE.Color(0.85, 0.92, 1.0);
  private readonly _hemiSky = new THREE.Color();
  private readonly _hemiGround = new THREE.Color();
  private readonly _tmpDir = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private _cloudsDirty = true;
  private _cloudCooldown = 0;
  private _lastCloudCov = -1;
  private _lastCloudFlash = -1;
  private _lastCloudSunY = -99;
  private _lastCloudOffsetU = -99;
  private _lastCloudOffsetV = -99;

  constructor(
    renderer: THREE.WebGLRenderer,
    options: SkyWeatherSystemOptions = {}
  ) {
    this.normalizedTime = wrap01(options.initialTime ?? 0.04);
    this.timeScale = options.timeScale ?? 1.0;
    this.onLightningStrike = options.onLightningStrike;

    this.ephemeris = createInitialEphemerisState();
    this.weather = new DynamicWeatherSystem(options.initialWeather ?? 'partlyCloudy', 4711);
    this.luts = new AtmosphereLuts(renderer);
    this.clouds = createVolumetricCloudAssets();
    this.surfaceUniforms = createWeatherSurfaceUniforms();
    this.surfaceUniforms.uWeatherMapTex.value = this.clouds.weatherMapTex;

    // Initial ephemeris evaluation
    evaluateEphemeris(
      this.normalizedTime,
      this.dayIndex,
      this.weather.vector.turbidity,
      this.weather.vector.ozone,
      this.ephemeris
    );
    this._sunDir.set(this.ephemeris.sunDir.x, this.ephemeris.sunDir.y, this.ephemeris.sunDir.z);
    this._moonDir.set(this.ephemeris.moonDir.x, this.ephemeris.moonDir.y, this.ephemeris.moonDir.z);

    // Build Sky Dome GLSL 300 es material
    const radius = options.skyRadius ?? 220;
    const skyGeo = new THREE.SphereGeometry(radius, 48, 32);
    this.skyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: SKY_DOME_VERT_GLSL3,
      fragmentShader: buildSkyDomeFragShader(this.luts.isHalfFloat),
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uSkyViewLut: { value: this.luts.skyViewRt.texture },
        uSunDir: { value: this._sunDir.clone() },
        uMoonDir: { value: this._moonDir.clone() },
        uTurbidity: { value: this.weather.vector.turbidity },
        uHumidity: { value: this.weather.vector.humidity },
        uFogDensity: { value: this.weather.vector.fogDensity },
        uExposureScale: { value: 1.0 },
        uHorizonFogColor: { value: new THREE.Color(0x0b1320) },
        uOutputLinear: { value: 0.0 },
        uCloudsTex: { value: null },
        uDrawingBufferSize: { value: new THREE.Vector2(1280, 720) },
        uUseHalfResClouds: { value: this.luts.isHalfFloat ? 1.0 : 0.0 },
        // Clouds
        uCloudBaseTex: { value: this.clouds.baseShapeTex },
        uCloudDetailTex: { value: this.clouds.detailErosionTex },
        uWeatherMapTex: { value: this.clouds.weatherMapTex },
        uCloudCoverage: { value: this.weather.vector.cloudCoverage },
        uCloudType: { value: this.weather.vector.cloudType },
        uCloudOffset: { value: new THREE.Vector2(0, 0) },
        uTime: { value: 0 },
        uSunLightColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uMoonLightColor: { value: new THREE.Color(0.5, 0.65, 0.92) },
        uLightningOriginDir: { value: this._boltDir.clone() },
        uLightningFlash: { value: 0 },
        uAmbientSkyColor: { value: new THREE.Color(0.06, 0.09, 0.14) },
        // Celestial
        uLstRad: { value: this.ephemeris.lstRad },
        uMoonPhaseAngle: { value: this.ephemeris.moonPhaseAngleRad },
        uMoonIllum: { value: this.ephemeris.moonIllumination },
        uSunCloudOcc: { value: 0 },
        uStarFade: { value: 1.0 },
        uSunDiscColor: { value: new THREE.Color(1, 0.94, 0.82) },
        uMoonDiscColor: { value: new THREE.Color(0.75, 0.85, 1.0) },
      },
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.skyMesh.frustumCulled = false;

    // Dedicated seamless 360° upper-hemisphere HalfFloat cloud map (world-locked, zero snapping on camera turn!)
    const isCoarseMobile =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(pointer: coarse)').matches) &&
      Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 900;
    const cw = isCoarseMobile ? 512 : 768;
    const ch = isCoarseMobile ? 256 : 384;
    this.cloudsRt = this.luts.isHalfFloat
      ? new THREE.WebGLRenderTarget(cw, ch, {
          type: THREE.HalfFloatType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.ClampToEdgeWrapping,
          depthBuffer: false,
          stencilBuffer: false,
        })
      : null;
    if (this.cloudsRt) {
      this.skyMat.uniforms.uCloudsTex.value = this.cloudsRt.texture;
    }
    this.cloudsScene = new THREE.Scene();
    this.cloudsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.cloudsMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: CLOUDS_PASS_VERT_GLSL3,
      fragmentShader: CLOUDS_PASS_FRAG_GLSL3,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uSunDir: { value: this._sunDir.clone() },
        uMoonDir: { value: this._moonDir.clone() },
        uCloudBaseTex: { value: this.clouds.baseShapeTex },
        uCloudDetailTex: { value: this.clouds.detailErosionTex },
        uWeatherMapTex: { value: this.clouds.weatherMapTex },
        uCloudCoverage: { value: this.weather.vector.cloudCoverage },
        uCloudType: { value: this.weather.vector.cloudType },
        uCloudOffset: { value: new THREE.Vector2(0, 0) },
        uTime: { value: 0 },
        uSunLightColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uMoonLightColor: { value: new THREE.Color(0.5, 0.65, 0.92) },
        uLightningOriginDir: { value: this._boltDir.clone() },
        uLightningFlash: { value: 0 },
        uAmbientSkyColor: { value: new THREE.Color(0.06, 0.09, 0.14) },
      },
    });
    this.cloudsMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.cloudsMat);
    this.cloudsMesh.frustumCulled = false;
    this.cloudsScene.add(this.cloudsMesh);

    // Dedicated ultra-lightweight linear HDR scene for amortized PMREM IBL cube capture (zero cloud raymarch!)
    this.iblScene = new THREE.Scene();
    this.iblSkyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: SKY_DOME_VERT_GLSL3,
      fragmentShader: IBL_SKY_FRAG_GLSL3,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uSkyViewLut: { value: this.luts.skyViewRt.texture },
        uHorizonFogColor: { value: new THREE.Color(0x0b1320) },
        uAmbientSkyColor: { value: new THREE.Color(0.06, 0.09, 0.14) },
        uSunDir: { value: this._sunDir.clone() },
        uMoonDir: { value: this._moonDir.clone() },
        uSunLightColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uMoonLightColor: { value: new THREE.Color(0.5, 0.65, 0.92) },
        uCloudCoverage: { value: this.weather.vector.cloudCoverage },
      },
    });
    this.iblSkyMesh = new THREE.Mesh(new THREE.SphereGeometry(20, 16, 10), this.iblSkyMat);
    this.iblScene.add(this.iblSkyMesh);
    this.iblCubeRt = new THREE.WebGLCubeRenderTarget(64, {
      type: this.luts.isHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.iblCubeCam = new THREE.CubeCamera(0.1, 40, this.iblCubeRt);
    this.iblScene.add(this.iblCubeCam);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileCubemapShader();

    // Subtle crepuscular god-rays / lunar shafts filtering through forest canopy
    this.sunShaftGroup = new THREE.Group();
    this.sunShaftMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0x8db2dc) },
        uOpacity: { value: 0.08 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float edgeX = sin(vUv.x * 3.14159265);
          edgeX = edgeX * edgeX;
          float fadeY = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
          float streak = 0.65 + 0.35 * sin(vUv.x * 18.0);
          float a = edgeX * fadeY * streak * uOpacity;
          if (a < 0.002) discard;
          gl_FragColor = vec4(uColor * a, a);
        }
      `,
    });
    const shaftGeo = new THREE.PlaneGeometry(14, 46);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(shaftGeo, this.sunShaftMat);
      const ang = (i / 6) * Math.PI * 2 + 0.4;
      const dist = 16 + (i % 3) * 11;
      m.position.set(Math.cos(ang) * dist, 18, Math.sin(ang) * dist);
      m.rotation.y = ang * 0.8;
      m.renderOrder = 4;
      this.sunShaftGroup.add(m);
    }

    // Prime LUTs immediately so frame 0 renders cleanly
    this.luts.update(
      renderer,
      this._sunDir,
      this._moonDir,
      this.ephemeris.moonIllumination,
      this.weather.vector.turbidity,
      this.weather.vector.ozone,
      this.weather.vector.humidity,
      this.weather.vector.fogDensity
    );
  }

  public attachToScene(scene: THREE.Scene): void {
    scene.add(this.skyMesh);
    scene.add(this.sunShaftGroup);
  }

  /**
   * Controls whether the sky dome outputs raw linear HDR (when EffectComposer + OutputPass
   * applies unified AgX tone mapping & sRGB conversion) or applies its AgX fallback directly.
   */
  public setLinearOutput(enabled: boolean): void {
    this.skyMat.uniforms.uOutputLinear.value = enabled ? 1.0 : 0.0;
  }

  public update(
    dt: number,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    keyLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    rimFillLight?: THREE.DirectionalLight
  ): LightningEvent | null {
    const safeDt = Math.max(0, Math.min(0.25, dt));
    this.shaderTime += safeDt;

    // 1. Advance exact 1200.0 s (20 min) real-time cycle
    if (!this.paused) {
      const next = this.normalizedTime + (safeDt * this.timeScale) / CYCLE_DURATION_SEC;
      if (next >= 1.0) {
        this.dayIndex += Math.floor(next);
      } else if (next < 0.0) {
        this.dayIndex += Math.floor(next);
      }
      this.normalizedTime = wrap01(next);
    }

    // 2. Step dynamic weather state machine
    const fired = this.weather.step(
      this.paused ? 0 : safeDt,
      this.ephemeris.sunElevationRad,
      camera.position.x,
      camera.position.z,
      this.timeScale
    );
    const pendingBolt = fired ?? this.weather.consumePendingLightning();
    if (pendingBolt && this.onLightningStrike) {
      this.onLightningStrike(pendingBolt);
      // NEVER trigger CubeCamera/PMREM rebuild on lightning — keeps strikes instantaneous & stutter-free!
    }

    const w = this.weather.vector;

    // 3. Recompute astronomical ephemerides
    evaluateEphemeris(this.normalizedTime, this.dayIndex, w.turbidity, w.ozone, this.ephemeris);
    const eph = this.ephemeris;
    this._sunDir.set(eph.sunDir.x, eph.sunDir.y, eph.sunDir.z);
    this._moonDir.set(eph.moonDir.x, eph.moonDir.y, eph.moonDir.z);

    // 4. Advance continuous cloud wind drift
    this.cloudOffsetU += w.windX * 0.0022 * safeDt;
    this.cloudOffsetV += w.windZ * 0.0022 * safeDt;

    // 5. Update Hillaire atmospheric LUTs (throttled ~6-8Hz for mobile GPU fluidity)
    this.luts.update(
      renderer,
      this._sunDir,
      this._moonDir,
      eph.moonIllumination,
      w.turbidity,
      w.ozone,
      w.humidity,
      w.fogDensity,
      safeDt,
      this.forceSkyViewNext
    );
    this.forceSkyViewNext = false;

    // 6. Compute physical sun cloud occlusion (attenuates direct sun, shadow, god rays & bloom)
    this.sunCloudOcclusion = sampleCloudShadowCPU(
      this.clouds,
      this._sunDir.x,
      this._sunDir.y,
      this._sunDir.z,
      w.cloudCoverage,
      this.cloudOffsetU,
      this.cloudOffsetV
    );
    const sunVis = 1.0 - this.sunCloudOcclusion * 0.88;

    // 7. Compute lightning direction & pulse
    const flash = this.weather.lightningFlash;
    if (flash > 0.01) {
      this._boltDir.set(
        this.weather.lastLightning.originX - camera.position.x,
        this.weather.lastLightning.originY,
        this.weather.lastLightning.originZ - camera.position.z
      ).normalize();
    }

    // 8. Derive physical linear sky colors from ephemeris (Planckian × optical transmittance)
    this._sunColor.setRGB(eph.sunColor.r, eph.sunColor.g, eph.sunColor.b);
    this._moonColor.setRGB(eph.moonColor.r, eph.moonColor.g, eph.moonColor.b);

    // Horizon fog color blended smoothly between day aerial scatter, warm golden hour, Chappuis blue-hour indigo, and cool boreal night
    const stormDarken = Math.max(0.28, 1.0 - w.cloudCoverage * 0.46 - w.precipitation * 0.14);
    const goldenWarm =
      smoothstep(-0.04, 0.08, eph.sunElevationRad) *
      (1.0 - smoothstep(0.11, 0.28, eph.sunElevationRad)) *
      (1.0 - w.cloudCoverage * 0.55);
    const blueHour =
      smoothstep(-0.18, -0.02, eph.sunElevationRad) *
      (1.0 - smoothstep(0.02, 0.12, eph.sunElevationRad));

    const dayFogR = (0.34 + goldenWarm * 0.46) * stormDarken;
    const dayFogG = (0.42 + goldenWarm * 0.16) * stormDarken;
    const dayFogB = (0.55 - goldenWarm * 0.18 + blueHour * 0.12) * stormDarken;

    const nightFogR = 0.015 + eph.moonIlluminance * 0.022 + flash * 0.068;
    const nightFogG = 0.024 + eph.moonIlluminance * 0.036 + flash * 0.088;
    const nightFogB = 0.042 + eph.moonIlluminance * 0.060 + flash * 0.140;

    const dMix = smoothstep(-0.08, 0.24, eph.sunElevationRad);
    this._horizonFogColor.setRGB(
      nightFogR + (dayFogR - nightFogR) * dMix + goldenWarm * 0.14 + blueHour * 0.02,
      nightFogG + (dayFogG - nightFogG) * dMix + goldenWarm * 0.045 + blueHour * 0.045,
      nightFogB + (dayFogB - nightFogB) * dMix + blueHour * 0.14
    );

    // Ambient sky illumination inside volumetric clouds (cool slate-blue floor at night for crisp storm folds)
    this._ambSkyColor.setRGB(
      0.026 + dMix * 0.42 * stormDarken + goldenWarm * 0.24 + blueHour * 0.06 + eph.moonIlluminance * 0.10,
      0.040 + dMix * 0.48 * stormDarken + goldenWarm * 0.11 + blueHour * 0.09 + eph.moonIlluminance * 0.14,
      0.072 + dMix * 0.62 * stormDarken + blueHour * 0.22 + eph.moonIlluminance * 0.22
    );

    // 9. Update Sky Dome uniforms
    this.skyMesh.position.copy(camera.position);
    const u = this.skyMat.uniforms;
    u.uSunDir.value.copy(this._sunDir);
    u.uMoonDir.value.copy(this._moonDir);
    u.uTurbidity.value = w.turbidity;
    u.uHumidity.value = w.humidity;
    u.uFogDensity.value = w.fogDensity;
    u.uHorizonFogColor.value.copy(this._horizonFogColor);
    u.uCloudCoverage.value = w.cloudCoverage;
    u.uCloudType.value = w.cloudType;
    u.uCloudOffset.value.set(this.cloudOffsetU, this.cloudOffsetV);
    u.uTime.value = this.shaderTime;
    u.uSunLightColor.value.copy(this._sunColor).multiplyScalar(0.95 + 1.15 * dMix);
    u.uMoonLightColor.value.copy(this._moonColor).multiplyScalar(0.45 + 0.85 * eph.moonIllumination);
    u.uLightningOriginDir.value.copy(this._boltDir);
    u.uLightningFlash.value = flash;
    u.uAmbientSkyColor.value.copy(this._ambSkyColor);
    u.uLstRad.value = eph.lstRad;
    u.uMoonPhaseAngle.value = eph.moonPhaseAngleRad;
    u.uMoonIllum.value = eph.moonIllumination;
    u.uSunCloudOcc.value = this.sunCloudOcclusion;
    u.uStarFade.value = (1.0 - smoothstep(-0.18, 0.02, eph.sunElevationRad)) * (1.0 - w.fogDensity * 0.35);
    u.uSunDiscColor.value.copy(this._sunColor).multiplyScalar(Math.max(0.15, eph.sunIlluminance + 0.35));
    u.uMoonDiscColor.value.copy(this._moonColor).multiplyScalar(0.95 + 0.55 * eph.moonIllumination);

    // 9b. Refresh seamless 360° upper-hemisphere cloud map on a smooth timer —
    // completely decoupled from camera rotation so sky pans are 100% fluid at native FPS!
    if (this.cloudsRt) {
      renderer.getDrawingBufferSize(this._bufSize);
      u.uDrawingBufferSize.value.set(Math.max(2, this._bufSize.x), Math.max(2, this._bufSize.y));

      this._cloudCooldown -= safeDt;
      const drifted =
        Math.abs(this.cloudOffsetU - this._lastCloudOffsetU) > 0.0005 ||
        Math.abs(this.cloudOffsetV - this._lastCloudOffsetV) > 0.0005;
      const stateChanged =
        Math.abs(w.cloudCoverage - this._lastCloudCov) > 0.012 ||
        Math.abs(flash - this._lastCloudFlash) > 0.04 ||
        Math.abs(this._sunDir.y - this._lastCloudSunY) > 0.006;

      if (this._cloudsDirty || stateChanged || (drifted && this._cloudCooldown <= 0)) {
        this._cloudsDirty = false;
        this._cloudCooldown = 0.14;
        this._lastCloudCov = w.cloudCoverage;
        this._lastCloudFlash = flash;
        this._lastCloudSunY = this._sunDir.y;
        this._lastCloudOffsetU = this.cloudOffsetU;
        this._lastCloudOffsetV = this.cloudOffsetV;

        const cu = this.cloudsMat.uniforms;
        cu.uSunDir.value.copy(this._sunDir);
        cu.uMoonDir.value.copy(this._moonDir);
        cu.uCloudCoverage.value = w.cloudCoverage;
        cu.uCloudType.value = w.cloudType;
        cu.uCloudOffset.value.set(this.cloudOffsetU, this.cloudOffsetV);
        cu.uTime.value = this.shaderTime;
        cu.uSunLightColor.value.copy(u.uSunLightColor.value);
        cu.uMoonLightColor.value.copy(u.uMoonLightColor.value);
        cu.uLightningOriginDir.value.copy(this._boltDir);
        cu.uLightningFlash.value = flash;
        cu.uAmbientSkyColor.value.copy(this._ambSkyColor);

        const prevTarget = renderer.getRenderTarget();
        const prevAutoClear = renderer.autoClear;
        renderer.autoClear = false;
        renderer.setRenderTarget(this.cloudsRt);
        renderer.render(this.cloudsScene, this.cloudsCam);
        renderer.setRenderTarget(prevTarget);
        renderer.autoClear = prevAutoClear;
      }
    }

    // 10. Drive primary shadow-casting DirectionalLight (Sun by day/twilight, Moon by night + lightning pulse)
    const useSunKey = eph.sunElevationRad > -0.02;
    const keyDir = useSunKey ? this._sunDir : this._moonDir;
    const keyElev = Math.max(0.14, keyDir.y);
    const keyDist = 62;
    keyLight.position.set(
      keyLight.target.position.x + keyDir.x * keyDist,
      keyLight.target.position.y + keyElev * keyDist,
      keyLight.target.position.z + keyDir.z * keyDist
    );

    if (useSunKey) {
      const sunInt = (0.35 + 3.25 * eph.sunIlluminance) * mixNum(0.32, 1.0, sunVis) + flash * 3.2;
      this._keyColor.copy(this._sunColor).lerp(this._lightningTint, flash * 0.45);
      keyLight.color.copy(this._keyColor);
      keyLight.intensity = sunInt;
    } else {
      const moonInt = (0.95 + 1.15 * eph.moonIlluminance) * (1.0 - w.cloudCoverage * 0.25) + flash * 4.4;
      this._keyColor.setRGB(
        0.54 + flash * 0.36,
        0.68 + flash * 0.26,
        0.92 + flash * 0.14
      );
      keyLight.color.copy(this._keyColor);
      keyLight.intensity = moonInt;
    }

    // Hemisphere sky/ground bounce
    this._hemiSky.setRGB(
      0.28 + dMix * 0.42 + eph.twilightFactor * 0.12,
      0.38 + dMix * 0.42 + eph.twilightFactor * 0.04,
      0.56 + dMix * 0.38 + eph.twilightFactor * 0.14
    );
    this._hemiGround.setRGB(
      0.07 + dMix * 0.14,
      0.07 + dMix * 0.13,
      0.06 + dMix * 0.10
    );
    hemiLight.color.copy(this._hemiSky);
    hemiLight.groundColor.copy(this._hemiGround);
    hemiLight.intensity = 0.54 + dMix * 0.72 * stormDarken + eph.twilightFactor * 0.25 + flash * 0.72;

    if (rimFillLight) {
      rimFillLight.intensity = 0.42 + (1.0 - dMix) * 0.42 + flash * 0.52;
      rimFillLight.color.copy(this._hemiSky);
    }

    // 11. Synchronize scene.fog & background cleanly — keeps mood without washing distant cabins & mountains flat grey
    const expFogDensity = 0.00068 + w.fogDensity * 0.0022 + (1.0 - dMix) * 0.0005;
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(this._horizonFogColor);
      scene.fog.density = expFogDensity;
    }
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(this._horizonFogColor);
    }

    // 12. Update shared surface wetness/cloud-shadow/wind uniforms (zero allocations)
    const su = this.surfaceUniforms;
    su.uWeatherTime.value = this.shaderTime;
    su.uWetness.value = w.wetness;
    su.uRainIntensity.value = w.precipitation;
    su.uWindVec.value.set(w.windX, w.windZ);
    su.uGustTurb.value = w.gustTurbulence;
    su.uSunDir.value.copy(this._sunDir);
    su.uMoonDir.value.copy(this._moonDir);
    su.uMoonColor.value.copy(this._moonColor).multiplyScalar(0.5 + 0.8 * eph.moonIllumination);
    su.uSkyZenithColor.value.copy(this._ambSkyColor);
    su.uFogTint.value.copy(this._horizonFogColor);
    su.uHeightFogDensity.value = expFogDensity * 0.36;
    su.uCloudCoverage.value = w.cloudCoverage;
    su.uCloudOffset.value.set(this.cloudOffsetU, this.cloudOffsetV);
    su.uCloudShadowStrength.value = dMix * 0.48 * smoothstep(0.18, 0.75, w.cloudCoverage);

    // 13. Update crepuscular god-rays / lunar shafts filtering between forest canopy
    this.sunShaftGroup.position.set(camera.position.x, 0, camera.position.z);
    const shaftStrength = useSunKey
      ? smoothstep(-0.02, 0.14, eph.sunElevationRad) * (1.0 - eph.sunElevationRad * 0.45) * sunVis * (0.35 + w.humidity * 0.65)
      : eph.moonIlluminance * (1.0 - w.cloudCoverage * 0.45) * (0.25 + w.fogDensity * 0.65) * 0.42;
    const shaftColor = useSunKey ? this._sunColor : this._moonColor;
    this.sunShaftMat.uniforms.uColor.value.copy(shaftColor);
    this.sunShaftMat.uniforms.uOpacity.value = clamp01(shaftStrength) * (useSunKey ? 0.08 : 0.048);
    this.sunShaftGroup.visible = shaftStrength > 0.015;
    if (this.sunShaftGroup.visible) {
      this._tmpDir.copy(keyDir).negate();
      this._tmpQuat.setFromUnitVectors(this._up, this._tmpDir);
      for (let i = 0; i < this.sunShaftGroup.children.length; i++) {
        const ch = this.sunShaftGroup.children[i];
        ch.rotation.z = this._tmpDir.x * 0.45;
        ch.rotation.x = this._tmpDir.z * 0.32;
      }
    }

    // 14. Smooth physical EV auto-exposure (never pumped/dipped by brief 250ms lightning strikes!)
    const sceneLum = Math.max(
      0.03,
      eph.sunIlluminance * mixNum(0.45, 1.0, sunVis) +
        eph.moonIlluminance * 0.16 +
        eph.twilightFactor * 0.14
    );
    const targetEv = Math.max(-0.55, Math.min(0.62, -0.34 * Math.log2(sceneLum / 0.22)));
    if (this.snapExposure) {
      this.exposureEv = targetEv;
      this.snapExposure = false;
    } else {
      const evDamp = 1.0 - Math.exp(-1.6 * safeDt);
      this.exposureEv += (targetEv - this.exposureEv) * evDamp;
    }
    this.currentExposure = Math.pow(2.0, this.exposureEv);
    renderer.toneMappingExposure = this.currentExposure;
    this.skyMat.uniforms.uExposureScale.value = this.currentExposure;

    // 15. Live IBL intensity reacts smoothly every frame (zero stall on lightning!)
    scene.environmentIntensity = 0.42 + dMix * 0.46 + eph.twilightFactor * 0.16 + flash * 0.65;

    // Amortized ultra-fast 32x32 linear HDR IBL refresh ONLY on meaningful sun/cloud shifts (~18s interval)
    this.iblTimer += safeDt;
    const sunDelta = Math.abs(eph.sunDir.y - this.iblLastSunY);
    const covDelta = Math.abs(w.cloudCoverage - this.iblLastCov);
    if (this.iblNeedsRefresh || sunDelta > 0.08 || covDelta > 0.15 || this.iblTimer > 18.0) {
      this.iblNeedsRefresh = false;
      this.iblTimer = 0;
      this.iblLastSunY = eph.sunDir.y;
      this.iblLastCov = w.cloudCoverage;

      this.iblSkyMat.uniforms.uHorizonFogColor.value.copy(this._horizonFogColor);
      this.iblSkyMat.uniforms.uAmbientSkyColor.value.copy(this._ambSkyColor);
      this.iblSkyMat.uniforms.uSunDir.value.copy(this._sunDir);
      this.iblSkyMat.uniforms.uMoonDir.value.copy(this._moonDir);
      this.iblSkyMat.uniforms.uSunLightColor.value.copy(this._sunColor).multiplyScalar(0.95 + 1.15 * dMix);
      this.iblSkyMat.uniforms.uMoonLightColor.value.copy(this._moonColor).multiplyScalar(0.45 + 0.85 * eph.moonIllumination);
      this.iblSkyMat.uniforms.uCloudCoverage.value = w.cloudCoverage;

      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = true;
      this.iblCubeCam.update(renderer, this.iblScene);
      const nextEnv = this.pmrem.fromCubemap(this.iblCubeRt.texture);
      if (this.envRt) this.envRt.dispose();
      this.envRt = nextEnv;
      scene.environment = nextEnv.texture;
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
    }

    return pendingBolt;
  }

  public getSnapshot(): SkyWeatherSnapshot {
    const eph = this.ephemeris;
    const w = this.weather.vector;
    return {
      time: this.normalizedTime,
      solarHour: eph.solarHour,
      timeScale: this.timeScale,
      paused: this.paused,
      weather: this.weather.currentState,
      targetWeather: this.weather.targetState,
      sunElevationDeg: (eph.sunElevationRad * 180) / Math.PI,
      moonElevationDeg: (eph.moonElevationRad * 180) / Math.PI,
      moonIllumination: eph.moonIllumination,
      cloudCoverage: w.cloudCoverage,
      cloudType: w.cloudType,
      precipitation: w.precipitation,
      wetness: w.wetness,
      fogDensity: w.fogDensity,
      humidity: w.humidity,
      turbidity: w.turbidity,
      windX: w.windX,
      windZ: w.windZ,
      gustTurbulence: w.gustTurbulence,
      lightningFlash: this.weather.lightningFlash,
      sunCloudOcclusion: this.sunCloudOcclusion,
      exposureEv: this.exposureEv,
    };
  }

  private syncEphemerisAndOcclusion(): void {
    const w = this.weather.vector;
    evaluateEphemeris(
      this.normalizedTime,
      this.dayIndex,
      w.turbidity,
      w.ozone,
      this.ephemeris
    );
    this._sunDir.set(this.ephemeris.sunDir.x, this.ephemeris.sunDir.y, this.ephemeris.sunDir.z);
    this._moonDir.set(this.ephemeris.moonDir.x, this.ephemeris.moonDir.y, this.ephemeris.moonDir.z);
    this.sunCloudOcclusion = sampleCloudShadowCPU(
      this.clouds,
      this._sunDir.x,
      this._sunDir.y,
      this._sunDir.z,
      w.cloudCoverage,
      this.cloudOffsetU,
      this.cloudOffsetV
    );
  }

  public getApi(): UmbraSkyApi {
    return {
      setTime: (t01: number) => {
        this.normalizedTime = wrap01(t01);
        this.syncEphemerisAndOcclusion();
        this.snapExposure = true;
        this.forceSkyViewNext = true;
        this.iblNeedsRefresh = true;
      },
      getTime: () => this.normalizedTime,
      setTimeScale: (scale: number) => {
        this.timeScale = Math.max(0, Math.min(240, Number.isFinite(scale) ? scale : 1));
      },
      setWeather: (state: WeatherStateName, instant = false) => {
        this.weather.setWeather(state, instant);
        if (instant) {
          this.syncEphemerisAndOcclusion();
          this.snapExposure = true;
        }
        this.forceSkyViewNext = true;
        this.iblNeedsRefresh = true;
      },
      triggerLightning: () => {
        this.weather.triggerLightning();
        this.syncEphemerisAndOcclusion();
      },
      setPaused: (paused: boolean) => {
        this.paused = Boolean(paused);
      },
      getState: () => this.getSnapshot(),
    };
  }

  public dispose(): void {
    this.luts.dispose();
    this.clouds.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.cloudsMesh.geometry.dispose();
    this.cloudsMat.dispose();
    this.cloudsRt?.dispose();
    this.iblSkyMesh.geometry.dispose();
    this.iblSkyMat.dispose();
    this.iblCubeRt.dispose();
    this.envRt?.dispose();
    this.pmrem.dispose();
    this.sunShaftMat.dispose();
    for (const ch of this.sunShaftGroup.children) {
      if (ch instanceof THREE.Mesh) ch.geometry.dispose();
    }
  }
}

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
