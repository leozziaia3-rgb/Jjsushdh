import * as THREE from 'three';

export interface FloatRtSupport {
  renderType: THREE.TextureDataType;
  canFilter: boolean;
}

/**
 * Safely probes WebGL2 float / half-float render-target capabilities.
 * Never assumes EXT_color_buffer_float or HalfFloatType FBOs are universally writable.
 */
export function probeFloatRenderTargetSupport(renderer: THREE.WebGLRenderer): FloatRtSupport {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  if (isWebGL2) {
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalf = gl.getExtension('EXT_color_buffer_half_float');
    if (extHalf || extFloat) {
      return { renderType: THREE.HalfFloatType, canFilter: true };
    }
    return { renderType: THREE.UnsignedByteType, canFilter: true };
  }
  const extHalf = gl.getExtension('EXT_color_buffer_half_float');
  const extLin = gl.getExtension('OES_texture_half_float_linear');
  if (extHalf && extLin) {
    return { renderType: THREE.HalfFloatType, canFilter: true };
  }
  return { renderType: THREE.UnsignedByteType, canFilter: true };
}

// Common GLSL 300 es atmospheric physics header (Hillaire 2020 planetary geometry in km)
const ATMOS_COMMON_GLSL = /* glsl */ `
precision highp float;
precision highp int;

const float PI = 3.14159265359;
const float INV_PI = 0.31830988618;
const float GROUND_RADIUS = 6360.0;      // Earth radius (km)
const float ATMOS_RADIUS  = 6460.0;      // Top of atmosphere (km)
const float RAYLEIGH_H    = 8.0;         // Rayleigh scale height (km)
const float MIE_H         = 1.2;         // Mie aerosol scale height (km)
const float OZONE_CENTER  = 25.0;        // Ozone Chappuis peak altitude (km)
const float OZONE_WIDTH   = 15.0;        // Ozone half-width (km)

uniform float uTurbidity;
uniform float uOzoneScale;
uniform float uHumidity;
uniform float uFogDensity;

// Interleaved Gradient Noise (Jimenez 2014) to eliminate gradient banding in HDR sky/fog
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 raySphereIntersect(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

// Rayleigh phase function: (3 / 16pi) * (1 + cos^2 theta)
float rayleighPhase(float cosTheta) {
  return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

// Cornette-Shanks Mie phase function (g modulated between 0.76 and 0.85 by humidity & fog)
float miePhaseCS(float cosTheta, float g) {
  float g2 = g * g;
  float num = 3.0 * (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  float denom = (8.0 * PI) * (2.0 + g2) * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5);
  return num / denom;
}

// Returns Rayleigh (x), Mie (y), Ozone (z) relative densities at altitude h (km)
vec3 getAtmosphereCoefficients(float hKm, out vec3 betaR, out vec3 betaMExt, out vec3 betaMSca, out vec3 betaO) {
  float rhoR = exp(-max(0.0, hKm) / RAYLEIGH_H);
  float rhoM = exp(-max(0.0, hKm) / MIE_H);
  float rhoO = max(0.0, 1.0 - abs(hKm - OZONE_CENTER) / OZONE_WIDTH);

  // Rayleigh scattering at sea level (1/km)
  betaR = vec3(5.802e-3, 13.558e-3, 33.100e-3) * rhoR;

  // Mie scattering + absorption scaled by atmospheric turbidity (calibrated for boreal forest haze)
  float turb = max(1.2, uTurbidity);
  float mieScaBase = 3.996e-3 * (0.48 + (turb - 1.5) * 0.42);
  float mieAbsBase = 0.440e-3 * (0.55 + (turb - 1.5) * 0.36);
  betaMSca = vec3(mieScaBase) * rhoM;
  betaMExt = vec3(mieScaBase + mieAbsBase) * rhoM;

  // Ozone Chappuis band absorption (peaks ~550-600nm -> rich deep twilight indigo/violet!)
  betaO = vec3(0.650e-3, 1.881e-3, 0.085e-3) * rhoO * max(0.2, uOzoneScale) * 1.25;

  return betaR + betaMExt + betaO;
}

vec2 transmittanceParamsToUv(float r, float mu) {
  float H = sqrt(ATMOS_RADIUS * ATMOS_RADIUS - GROUND_RADIUS * GROUND_RADIUS);
  float rho = sqrt(max(0.0, r * r - GROUND_RADIUS * GROUND_RADIUS));
  float disc = r * r * (mu * mu - 1.0) + ATMOS_RADIUS * ATMOS_RADIUS;
  float d = max(0.0, -r * mu + sqrt(max(0.0, disc)));
  float dMin = ATMOS_RADIUS - r;
  float dMax = rho + H;
  float u = clamp((d - dMin) / max(1e-4, dMax - dMin), 0.0, 1.0);
  float v = clamp(rho / H, 0.0, 1.0);
  return vec2(u, v);
}

void uvToTransmittanceParams(vec2 uv, out float r, out float mu) {
  float H = sqrt(ATMOS_RADIUS * ATMOS_RADIUS - GROUND_RADIUS * GROUND_RADIUS);
  float rho = H * uv.y;
  r = sqrt(rho * rho + GROUND_RADIUS * GROUND_RADIUS);
  float dMin = ATMOS_RADIUS - r;
  float dMax = rho + H;
  float d = dMin + uv.x * (dMax - dMin);
  mu = d == 0.0 ? 1.0 : (H * H - rho * rho - d * d) / (2.0 * r * d);
  mu = clamp(mu, -1.0, 1.0);
}
`;

const FULLSCREEN_VERT_GLSL3 = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// 1. Transmittance LUT (256 x 64)
const TRANSMITTANCE_FRAG = /* glsl */ `
${ATMOS_COMMON_GLSL}
in vec2 vUv;
out vec4 fragColor;

void main() {
  float r, mu;
  uvToTransmittanceParams(vUv, r, mu);
  vec3 ro = vec3(0.0, r, 0.0);
  vec3 rd = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);

  vec2 hitAtm = raySphereIntersect(ro, rd, ATMOS_RADIUS);
  if (hitAtm.y <= 0.0) {
    fragColor = vec4(1.0);
    return;
  }

  const int STEPS = 36;
  float tMax = hitAtm.y;
  float dt = tMax / float(STEPS);
  vec3 tau = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + 0.5) * dt;
    vec3 p = ro + rd * t;
    float h = length(p) - GROUND_RADIUS;
    vec3 bR, bMExt, bMSca, bO;
    vec3 sigmaT = getAtmosphereCoefficients(h, bR, bMExt, bMSca, bO);
    tau += sigmaT * dt;
  }
  fragColor = vec4(exp(-tau), 1.0);
}
`;

// 2. Multi-Scattering LUT (32 x 32) — Hillaire (2020) geometric series Psi_ms / (1 - f_ms)
const MULTISCATTER_FRAG = /* glsl */ `
${ATMOS_COMMON_GLSL}
uniform sampler2D uTransmittanceLut;
in vec2 vUv;
out vec4 fragColor;

vec3 sampleTransmittance(float r, float mu) {
  return texture(uTransmittanceLut, transmittanceParamsToUv(r, mu)).rgb;
}

void main() {
  float cosSunZenith = vUv.x * 2.0 - 1.0;
  float sinSunZenith = sqrt(max(0.0, 1.0 - cosSunZenith * cosSunZenith));
  float altKm = max(0.05, vUv.y * (ATMOS_RADIUS - GROUND_RADIUS - 0.1));
  float r0 = GROUND_RADIUS + altKm;
  vec3 ro = vec3(0.0, r0, 0.0);
  vec3 sunDir = normalize(vec3(sinSunZenith, cosSunZenith, 0.0));

  // Fibonacci-like 16-direction spherical quadrature (fast & isotropic)
  const int DIR_SAMPLES = 16;
  const int MARCH_STEPS = 12;
  const float ISO_PHASE = 1.0 / (4.0 * PI);

  vec3 lumTotal = vec3(0.0);
  vec3 fMsTotal = vec3(0.0);

  for (int dIdx = 0; dIdx < DIR_SAMPLES; dIdx++) {
    float fi = float(dIdx);
    float z = 1.0 - 2.0 * (fi + 0.5) / float(DIR_SAMPLES);
    float phi = fi * 2.399963229728653; // golden angle
    float sinT = sqrt(max(0.0, 1.0 - z * z));
    vec3 rd = vec3(sinT * cos(phi), z, sinT * sin(phi));

    vec2 hitG = raySphereIntersect(ro, rd, GROUND_RADIUS);
    vec2 hitA = raySphereIntersect(ro, rd, ATMOS_RADIUS);
    float tMax = hitG.x > 0.0 ? min(hitG.x, hitA.y) : hitA.y;
    if (tMax <= 0.0) continue;

    float dt = tMax / float(MARCH_STEPS);
    vec3 trans = vec3(1.0);
    vec3 lum = vec3(0.0);
    vec3 fMs = vec3(0.0);

    for (int s = 0; s < MARCH_STEPS; s++) {
      float t = (float(s) + 0.5) * dt;
      vec3 p = ro + rd * t;
      float r = length(p);
      float h = r - GROUND_RADIUS;
      vec3 up = p / r;

      vec3 bR, bMExt, bMSca, bO;
      vec3 sigmaT = getAtmosphereCoefficients(h, bR, bMExt, bMSca, bO);
      vec3 sigmaS = bR + bMSca;
      vec3 stepT = exp(-sigmaT * dt);

      float muSun = dot(up, sunDir);
      vec2 hitSunG = raySphereIntersect(p, sunDir, GROUND_RADIUS);
      float earthShadow = hitSunG.x > 0.0 ? 0.0 : 1.0;
      vec3 tSun = sampleTransmittance(r, muSun);

      vec3 sIn = tSun * sigmaS * ISO_PHASE * earthShadow;
      vec3 sInt = (sIn - sIn * stepT) / max(sigmaT, vec3(1e-6));
      lum += trans * sInt;

      vec3 msInt = (sigmaS - sigmaS * stepT) / max(sigmaT, vec3(1e-6));
      fMs += trans * msInt;

      trans *= stepT;
    }

    // Subtle ground diffuse bounce albedo (~0.14 damp boreal forest)
    if (hitG.x > 0.0) {
      vec3 gp = ro + rd * hitG.x;
      float gr = length(gp);
      vec3 gUp = gp / gr;
      float nDotL = max(0.0, dot(gUp, sunDir));
      vec3 tGround = sampleTransmittance(gr, nDotL);
      lum += trans * tGround * nDotL * vec3(0.10, 0.12, 0.09) * INV_PI;
    }

    lumTotal += lum * (1.0 / float(DIR_SAMPLES));
    fMsTotal += fMs * (1.0 / float(DIR_SAMPLES));
  }

  vec3 psiMs = lumTotal / max(vec3(0.05), vec3(1.0) - min(vec3(0.92), fMsTotal));
  fragColor = vec4(psiMs, 1.0);
}
`;

// 3. Sky-View LUT (256 x 128) — nonlinear horizon latitude mapping
const SKYVIEW_FRAG = /* glsl */ `
${ATMOS_COMMON_GLSL}
uniform sampler2D uTransmittanceLut;
uniform sampler2D uMultiScatterLut;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uMoonIllum;
in vec2 vUv;
out vec4 fragColor;

vec3 sampleTransmittance(float r, float mu) {
  return texture(uTransmittanceLut, transmittanceParamsToUv(r, mu)).rgb;
}

vec3 sampleMultiScatter(float r, float muSun) {
  float u = clamp(muSun * 0.5 + 0.5, 0.0, 1.0);
  float v = clamp((r - GROUND_RADIUS) / (ATMOS_RADIUS - GROUND_RADIUS), 0.0, 1.0);
  return texture(uMultiScatterLut, vec2(u, v)).rgb;
}

void main() {
  // Nonlinear elevation mapping concentrates texels cleanly around the horizon!
  float v = vUv.y;
  float lat;
  if (v < 0.5) {
    float c = 1.0 - 2.0 * v;
    lat = -(c * c) * (PI * 0.5);
  } else {
    float c = 2.0 * v - 1.0;
    lat = (c * c) * (PI * 0.5);
  }
  float lon = vUv.x * 2.0 * PI;
  float cosLat = cos(lat);
  vec3 rd = normalize(vec3(cosLat * sin(lon), sin(lat), -cosLat * cos(lon)));

  vec3 ro = vec3(0.0, GROUND_RADIUS + 0.12, 0.0); // 120m forest ridge viewpoint
  vec2 hitG = raySphereIntersect(ro, rd, GROUND_RADIUS);
  vec2 hitA = raySphereIntersect(ro, rd, ATMOS_RADIUS);
  float tMax = hitG.x > 0.0 ? min(hitG.x, hitA.y) : hitA.y;
  if (tMax <= 0.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Clamp very long horizon paths for crisp, stable real-time integration
  tMax = min(tMax, 190.0);
  const int STEPS = 28;
  float dt = tMax / float(STEPS);

  vec3 sunDir = normalize(uSunDir);
  vec3 moonDir = normalize(uMoonDir);
  float cosThetaSun = dot(rd, sunDir);
  float cosThetaMoon = dot(rd, moonDir);

  // Cornette-Shanks anisotropy modulated between 0.76 and 0.85 by humidity & fog
  float mieG = mix(0.76, 0.85, clamp(uHumidity * 0.75 + uFogDensity * 0.35, 0.0, 1.0));
  float pR_sun = rayleighPhase(cosThetaSun);
  float pM_sun = miePhaseCS(cosThetaSun, mieG);
  float pR_moon = rayleighPhase(cosThetaMoon);
  float pM_moon = miePhaseCS(cosThetaMoon, mieG * 0.96);

  // Physical moon sky contribution (faint cool night Rayleigh + Mie aureole)
  float moonScale = max(0.0, uMoonIllum) * smoothstep(-0.08, 0.08, moonDir.y) * 0.022;
  vec3 moonTint = vec3(0.70, 0.86, 1.24);
  vec3 sunTint = vec3(1.0, 0.97, 0.92) * 18.0; // HDR solar radiance

  vec3 lum = vec3(0.0);
  vec3 trans = vec3(1.0);
  float jitter = ign(gl_FragCoord.xy) - 0.5;

  for (int i = 0; i < STEPS; i++) {
    // Slightly denser sampling near viewer / lower troposphere
    float f0 = float(i) / float(STEPS);
    float f1 = float(i + 1) / float(STEPS);
    float t0 = (f0 * f0 * 0.55 + f0 * 0.45) * tMax;
    float t1 = (f1 * f1 * 0.55 + f1 * 0.45) * tMax;
    float stepDt = max(0.02, t1 - t0);
    float t = clamp(mix(t0, t1, 0.5 + jitter * 0.35), 0.01, tMax);

    vec3 p = ro + rd * t;
    float r = length(p);
    float h = r - GROUND_RADIUS;
    vec3 up = p / r;

    vec3 bR, bMExt, bMSca, bO;
    vec3 sigmaT = getAtmosphereCoefficients(h, bR, bMExt, bMSca, bO);
    vec3 stepT = exp(-sigmaT * stepDt);

    // Sun single + multi-scattering
    float muSun = dot(up, sunDir);
    vec2 hitSunG = raySphereIntersect(p, sunDir, GROUND_RADIUS);
    float sunVis = hitSunG.x > 0.0 ? 0.0 : 1.0;
    vec3 tSun = sampleTransmittance(r, muSun);
    vec3 psiSun = sampleMultiScatter(r, muSun);
    vec3 sunPhase = bR * pR_sun + bMSca * pM_sun;
    vec3 sSun = (tSun * sunPhase * sunVis + psiSun * (bR + bMSca) * 1.15) * sunTint;

    // Moon single + subtle multi-scattering (keeps boreal night legible & eerie!)
    float muMoon = dot(up, moonDir);
    vec3 tMoon = sampleTransmittance(r, muMoon);
    vec3 moonPhase = bR * pR_moon + bMSca * pM_moon;
    vec3 sMoon = tMoon * moonPhase * moonTint * (moonScale * 18.0);
    if (muMoon > -0.15) {
      sMoon += sampleMultiScatter(r, muMoon) * (bR + bMSca) * moonTint * (moonScale * 14.0);
    }

    vec3 sTotal = sSun + sMoon;
    vec3 sInt = (sTotal - sTotal * stepT) / max(sigmaT, vec3(1e-6));
    lum += trans * sInt;
    trans *= stepT;
  }

  // Deep boreal twilight / starlight ambient floor so overcast moonless nights stay atmospheric slate-blue, never murky brown-black
  float nightLift = smoothstep(0.06, -0.22, sunDir.y);
  vec3 horizonGlow = vec3(0.0068, 0.0118, 0.0240) * nightLift * exp(-abs(rd.y) * 2.5);
  vec3 zenithLift = vec3(0.0028, 0.0058, 0.0142) * nightLift;
  lum += (horizonGlow + zenithLift) * (0.72 + 0.55 * (1.0 - max(0.0, uMoonIllum) * 0.4));

  // Sub-horizon ground scatter bounce (prevents ugly seam below horizon line)
  if (rd.y < 0.0) {
    float gFade = smoothstep(-0.32, 0.0, rd.y);
    lum = mix(lum * 0.24, lum, gFade);
  }

  fragColor = vec4(max(lum, vec3(0.0)), 1.0);
}
`;

export class AtmosphereLuts {
  public readonly transmittanceRt: THREE.WebGLRenderTarget;
  public readonly multiScatterRt: THREE.WebGLRenderTarget;
  public readonly skyViewRt: THREE.WebGLRenderTarget;
  public readonly isHalfFloat: boolean;

  private readonly quadScene: THREE.Scene;
  private readonly quadCam: THREE.OrthographicCamera;
  private readonly quadMesh: THREE.Mesh;

  private readonly transMat: THREE.RawShaderMaterial;
  private readonly multiMat: THREE.RawShaderMaterial;
  private readonly skyViewMat: THREE.RawShaderMaterial;

  private lastTurbidity = -1;
  private lastOzone = -1;
  private dirtyStaticLuts = true;
  private lastSkySunX = -99;
  private lastSkySunY = -99;
  private lastSkyMoonY = -99;
  private lastSkyHumidity = -1;
  private lastSkyFog = -1;
  private skyViewCooldown = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    const support = probeFloatRenderTargetSupport(renderer);
    this.isHalfFloat = support.renderType === THREE.HalfFloatType;

    const rtOpts = (w: number, h: number, wrapS: THREE.Wrapping): THREE.RenderTargetOptions => ({
      type: support.renderType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.transmittanceRt = new THREE.WebGLRenderTarget(256, 64, rtOpts(256, 64, THREE.ClampToEdgeWrapping));
    this.multiScatterRt = new THREE.WebGLRenderTarget(32, 32, rtOpts(32, 32, THREE.ClampToEdgeWrapping));
    this.skyViewRt = new THREE.WebGLRenderTarget(256, 128, rtOpts(256, 128, THREE.RepeatWrapping));

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const geo = new THREE.PlaneGeometry(2, 2);

    this.transMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT_GLSL3,
      fragmentShader: TRANSMITTANCE_FRAG,
      uniforms: {
        uTurbidity: { value: 2.5 },
        uOzoneScale: { value: 1.0 },
        uHumidity: { value: 0.6 },
        uFogDensity: { value: 0.4 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.multiMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT_GLSL3,
      fragmentShader: MULTISCATTER_FRAG,
      uniforms: {
        uTurbidity: { value: 2.5 },
        uOzoneScale: { value: 1.0 },
        uHumidity: { value: 0.6 },
        uFogDensity: { value: 0.4 },
        uTransmittanceLut: { value: this.transmittanceRt.texture },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.skyViewMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT_GLSL3,
      fragmentShader: SKYVIEW_FRAG,
      uniforms: {
        uTurbidity: { value: 2.5 },
        uOzoneScale: { value: 1.0 },
        uHumidity: { value: 0.6 },
        uFogDensity: { value: 0.4 },
        uTransmittanceLut: { value: this.transmittanceRt.texture },
        uMultiScatterLut: { value: this.multiScatterRt.texture },
        uSunDir: { value: new THREE.Vector3(0.2, 0.4, -0.8) },
        uMoonDir: { value: new THREE.Vector3(-0.3, 0.6, -0.7) },
        uMoonIllum: { value: 0.85 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(geo, this.transMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  public update(
    renderer: THREE.WebGLRenderer,
    sunDir: THREE.Vector3,
    moonDir: THREE.Vector3,
    moonIllum: number,
    turbidity: number,
    ozoneScale: number,
    humidity: number,
    fogDensity: number,
    dt = 0.016,
    forceSkyView = false
  ): void {
    const staticDirty =
      this.dirtyStaticLuts ||
      Math.abs(turbidity - this.lastTurbidity) > 0.12 ||
      Math.abs(ozoneScale - this.lastOzone) > 0.05;

    this.skyViewCooldown -= dt;
    const skyDirty =
      forceSkyView ||
      staticDirty ||
      this.skyViewCooldown <= 0 ||
      Math.abs(sunDir.x - this.lastSkySunX) > 0.008 ||
      Math.abs(sunDir.y - this.lastSkySunY) > 0.005 ||
      Math.abs(moonDir.y - this.lastSkyMoonY) > 0.01 ||
      Math.abs(humidity - this.lastSkyHumidity) > 0.04 ||
      Math.abs(fogDensity - this.lastSkyFog) > 0.04;

    if (!staticDirty && !skyDirty) return;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // Recompute Transmittance + Multi-Scattering ONLY when turbidity/ozone change meaningfully
    if (staticDirty) {
      this.lastTurbidity = turbidity;
      this.lastOzone = ozoneScale;
      this.dirtyStaticLuts = false;

      this.transMat.uniforms.uTurbidity.value = turbidity;
      this.transMat.uniforms.uOzoneScale.value = ozoneScale;
      this.quadMesh.material = this.transMat;
      renderer.setRenderTarget(this.transmittanceRt);
      renderer.render(this.quadScene, this.quadCam);

      this.multiMat.uniforms.uTurbidity.value = turbidity;
      this.multiMat.uniforms.uOzoneScale.value = ozoneScale;
      this.quadMesh.material = this.multiMat;
      renderer.setRenderTarget(this.multiScatterRt);
      renderer.render(this.quadScene, this.quadCam);
    }

    // Update Sky-View LUT when atmosphere/celestial direction changes meaningfully (~6-8Hz)
    if (skyDirty) {
      this.lastSkySunX = sunDir.x;
      this.lastSkySunY = sunDir.y;
      this.lastSkyMoonY = moonDir.y;
      this.lastSkyHumidity = humidity;
      this.lastSkyFog = fogDensity;
      this.skyViewCooldown = 0.16;

      this.skyViewMat.uniforms.uTurbidity.value = turbidity;
      this.skyViewMat.uniforms.uOzoneScale.value = ozoneScale;
      this.skyViewMat.uniforms.uHumidity.value = humidity;
      this.skyViewMat.uniforms.uFogDensity.value = fogDensity;
      this.skyViewMat.uniforms.uSunDir.value.copy(sunDir);
      this.skyViewMat.uniforms.uMoonDir.value.copy(moonDir);
      this.skyViewMat.uniforms.uMoonIllum.value = moonIllum;
      this.quadMesh.material = this.skyViewMat;
      renderer.setRenderTarget(this.skyViewRt);
      renderer.render(this.quadScene, this.quadCam);
    }

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
  }

  public dispose(): void {
    this.quadMesh.geometry.dispose();
    this.transMat.dispose();
    this.multiMat.dispose();
    this.skyViewMat.dispose();
    this.transmittanceRt.dispose();
    this.multiScatterRt.dispose();
    this.skyViewRt.dispose();
  }
}

/** Shared GLSL 300 es snippet for sampling the Sky-View LUT using identical nonlinear latitude mapping. */
export const SKYVIEW_SAMPLE_GLSL = /* glsl */ `
vec2 dirToSkyViewUv(vec3 rd) {
  float lon = atan(rd.x, -rd.z);
  float u = fract(lon / (2.0 * 3.14159265359));
  float lat = asin(clamp(rd.y, -1.0, 1.0));
  float s = sqrt(abs(lat) / (0.5 * 3.14159265359));
  float v = lat >= 0.0 ? 0.5 + 0.5 * s : 0.5 - 0.5 * s;
  return vec2(u, clamp(v, 0.002, 0.998));
}
`;
