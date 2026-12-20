/**
 * Hyperrealistic 3D Volumetric Ray-Marched Combustion, Ground Ember Bed & Pyroclastic Smoke Shaders.
 *
 * 1. VOLUMETRIC FIRE (createVolumetricFireMaterial):
 *    - Continuous, optically thick multi-lobe volumetric combustion (ZERO screen-door stippling,
 *      ZERO checkerboard IGN dots, ZERO razor-thin missed sheets!).
 *    - Rendered inside BackSide flared bounding volumes with wide ground-hugging root skirts
 *      and turbulence-broken base transitions so flames melt organically into sloped terrain.
 *    - Strict ascending smoothstep(lo, hi, x) everywhere (100% WebGL2 / Android Adreno compliant).
 *    - Single-pass Premultiplied-Alpha Radiative Transfer (ONE, ONE_MINUS_SRC_ALPHA) with
 *      AgX-safe Planck blackbody fire cores + dense opaque velvet-black carbon soot curls.
 *
 * 2. GROUND EMBER BED (createEmberBedMaterial):
 *    - Irregular domain-warped scorched soot & glowing coal bed laid directly along the exact
 *      terrain slope normal underneath every fire, eliminating any "pasted sticker" look!
 *
 * 3. PYROCLASTIC SMOKE (createPyroclasticSmokeMaterial):
 *    - Samples 512x512 2x2 Perlin-Worley cauliflower atlas with 4-step directional
 *      optical-depth self-shadowing, Wrenninge 3-octave scattering & night-fog extinction.
 */

import * as THREE from 'three';

function buildCommonGlsl(useLut: boolean): string {
  const bbFn = useLut
    ? /* glsl */ `
  uniform sampler2D uBlackbodyLut;
  vec3 pyroBlackbodyAgX(float kelvin) {
    float u = clamp((kelvin - 600.0) / 3800.0, 0.0, 1.0);
    vec4 s = texture2D(uBlackbodyLut, vec2(u, 0.5));
    return s.rgb * (s.a * 8.0);
  }`
    : /* glsl */ `
  // Physical Planck blackbody radiation mapped with AgX chrominance preservation
  vec3 pyroBlackbodyAgX(float kelvin) {
    float T = clamp(kelvin, 600.0, 4400.0);
    vec3 lam = vec3(0.615, 0.542, 0.460);
    vec3 ex = clamp(14.38777 / (lam * (T * 0.001)), 0.001, 50.0);
    vec3 rad = 1.0 / (lam * lam * lam * lam * lam * (exp(ex) - 1.0));
    float mx = max(max(rad.r, rad.g), max(rad.b, 1e-6));
    vec3 col = rad / mx;
    float k = clamp((2850.0 - T) / 1950.0, 0.0, 1.0);
    col.g = pow(max(col.g, 0.0), 1.0 + 0.58 * k);
    col.b = pow(max(col.b, 0.0), 1.0 + 1.24 * k);
    float tr = T / 1720.0;
    float sb = tr * tr * tr * tr;
    float mag = sb / (1.0 + sb * 0.14);
    return col * mag;
  }`;

  return /* glsl */ `
  // Subtle hash used strictly for gentle sub-step smoothing (never aggressive screen-door dithering)
  float ignSmooth(vec2 fragCoord, float phase) {
    return fract(52.9829189 * fract(dot(fragCoord + vec2(phase * 7.1, phase * 4.3), vec2(0.06711056, 0.00583715))));
  }
  ${bbFn}

  float hgPhase(float cosTheta, float g) {
    float gg = g * g;
    float denom = pow(max(0.001, 1.0 + gg - 2.0 * g * clamp(cosTheta, -1.0, 1.0)), 1.5);
    return (1.0 - gg) / (12.56637 * denom);
  }

  float dualLobeHG(float cosTheta, float gF, float gB, float backW) {
    return mix(hgPhase(cosTheta, gF), hgPhase(cosTheta, gB), backW);
  }
`;
}

// Bounding cylinder coordinates: wider ground skirt r=0.78, y in [0, 1]
const VOL_FIRE_VERT = /* glsl */ `
  attribute vec4 aFireData; // x=phase, y=life01, z=intensity, w=seed

  varying vec3 vLocalPos;
  varying vec3 vLocalCamPos;
  varying vec3 vWorldPos;
  varying vec4 vFireData;
  varying float vCamDist;
  varying float vScaleXZ;

  void main() {
    vFireData = aFireData;
    vLocalPos = position;

    mat4 instM = modelMatrix * instanceMatrix;
    vec3 origin = instM[3].xyz;
    vec3 bx = instM[0].xyz;
    vec3 by = instM[1].xyz;
    vec3 bz = instM[2].xyz;
    float sx = max(0.001, length(bx));
    float sy = max(0.001, length(by));
    float sz = max(0.001, length(bz));
    vScaleXZ = 0.5 * (sx + sz);
    vCamDist = length(origin - cameraPosition);

    vec3 camOff = cameraPosition - origin;
    vLocalCamPos = vec3(
      dot(camOff, bx) / (sx * sx),
      dot(camOff, by) / (sy * sy),
      dot(camOff, bz) / (sz * sz)
    );

    vec4 wp = instM * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

function buildVolFireFrag(useLut: boolean): string {
  return /* glsl */ `
  uniform float uTime;
  uniform vec2 uWindXZ;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform sampler2D uNoiseTex;

  varying vec3 vLocalPos;
  varying vec3 vLocalCamPos;
  varying vec3 vWorldPos;
  varying vec4 vFireData;
  varying float vCamDist;
  varying float vScaleXZ;

  ${buildCommonGlsl(useLut)}

  // Exact ray-cylinder + vertical slab clipping in local unit space (y in [0, 1])
  vec2 intersectFireVolume(vec3 ro, vec3 rd, float R) {
    float a = rd.x * rd.x + rd.z * rd.z;
    float b = 2.0 * (ro.x * rd.x + ro.z * rd.z);
    float c = ro.x * ro.x + ro.z * ro.z - R * R;
    float t0 = 0.0;
    float t1 = 100.0;

    if (a > 1e-6) {
      float disc = b * b - 4.0 * a * c;
      if (disc < 0.0) return vec2(1.0, 0.0);
      float sq = sqrt(disc);
      t0 = max(t0, (-b - sq) / (2.0 * a));
      t1 = min(t1, (-b + sq) / (2.0 * a));
    } else if (c > 0.0) {
      return vec2(1.0, 0.0);
    }

    if (abs(rd.y) > 1e-5) {
      float ty0 = (0.0 - ro.y) / rd.y;
      float ty1 = (1.0 - ro.y) / rd.y;
      t0 = max(t0, min(ty0, ty1));
      t1 = min(t1, max(ty0, ty1));
    } else if (ro.y < 0.0 || ro.y > 1.0) {
      return vec2(1.0, 0.0);
    }

    return vec2(t0, t1);
  }

  // Asymmetric Cetegen pool-fire puffing wave: sharp surge, slower vortex relaxation
  float evalCetegenPuff(float timeSec, float diameter, float phase) {
    float freq = 0.48 * sqrt(9.81 / max(0.35, diameter));
    float u = fract(timeSec * freq + phase);
    return u < 0.28
      ? sin((u / 0.28) * 1.5707963)
      : pow(max(0.0, 1.0 - (u - 0.28) / 0.72), 1.45);
  }

  // Smooth multi-scale curl-advected combustion turbulence
  // Returns vec3(billow, ridge, curlMag)
  vec3 sampleCombustionField(vec3 p, float yWarp, float t, float seed) {
    vec2 sOff = vec2(fract(seed * 0.317), fract(seed * 0.583));

    // Macro Kelvin-Helmholtz billowing vortex bends main flames organically
    vec2 uvMacro = vec2(p.x * 0.68 + p.z * 0.46, yWarp * 0.62 - t * 0.92) + sOff;
    vec4 nMacro = texture2D(uNoiseTex, uvMacro);
    vec2 curlMacro = (nMacro.ba - 0.5) * (0.24 + yWarp * 0.56);

    // Secondary orthogonal fast upward filament tongues
    vec2 uvFine = vec2(p.z * 0.96 - p.x * 0.62, yWarp * 1.12 - t * 1.78) + curlMacro + sOff * 1.73;
    vec4 nFine = texture2D(uNoiseTex, uvFine);
    vec2 curlFine = (nFine.ba - 0.5) * 0.14;

    // Fine snapping tip licks
    vec2 uvLick = vec2((p.x - p.z) * 1.28, yWarp * 1.55 - t * 2.28) + curlFine + curlMacro * 0.45 + sOff * 2.91;
    vec4 nLick = texture2D(uNoiseTex, uvLick);

    float billow = nMacro.r * 0.58 + nFine.r * 0.30 + nLick.r * 0.12;
    float ridge = mix(nFine.g, nLick.g, 0.42) * (0.62 + 0.38 * nMacro.r);
    return vec3(billow, ridge, length(curlMacro));
  }

  void main() {
    float phase = vFireData.x;
    float life01 = vFireData.y;
    float intensity = vFireData.z;
    float seed = vFireData.w;
    if (intensity <= 0.01 || life01 >= 1.0) discard;

    vec3 ro = vLocalCamPos;
    vec3 rdRaw = vLocalPos - vLocalCamPos;
    float distBack = length(rdRaw);
    if (distBack <= 1e-4) discard;
    vec3 rd = rdRaw / distBack;

    vec2 hit = intersectFireVolume(ro, rd, 0.76);
    float tStart = max(0.0, hit.x);
    float tEnd = min(distBack, hit.y);
    float rayLen = tEnd - tStart;
    if (rayLen <= 0.002) discard;

    // Adaptive silky step budget (NO screen-door mesh!)
    const int MAX_STEPS = 16;
    int stepCount = vCamDist < 24.0 ? 16 : (vCamDist < 56.0 ? 10 : 6);
    float dt = rayLen / float(stepCount);
    // Mid-point centered integration with very subtle 0.28 jitter eliminates BOTH banding AND dot stipple!
    float j = (ignSmooth(gl_FragCoord.xy, phase) - 0.5) * 0.28;
    float tCur = tStart + dt * (0.5 + j);

    float fadeOut = 1.0 - smoothstep(0.68, 1.0, life01);
    float puff = evalCetegenPuff(uTime, max(0.55, vScaleXZ * 1.15), phase);
    float localTime = uTime * (1.02 + fract(seed * 2.13) * 0.34) + phase * 13.7;
    vec2 windShift = clamp(uWindXZ * 0.048, vec2(-0.36), vec2(0.36));
    float leanSeed = (fract(seed * 4.71) - 0.5) * 0.14;
    // Slight distance fullness avoids tiny pointy pyramid dots in the crater background
    float distBoost = smoothstep(26.0, 72.0, vCamDist) * 0.12;

    // Asymmetric 3-lobe fuel bed offsets (completely breaks circular cone symmetry!)
    float a0 = fract(seed * 3.17) * 6.28318;
    float a1 = a0 + 2.12 + (fract(seed * 7.13) - 0.5) * 0.55;
    float a2 = a0 + 4.16 + (fract(seed * 11.41) - 0.5) * 0.55;
    vec2 lobe1Off = vec2(cos(a1), sin(a1)) * (0.18 + fract(seed * 5.2) * 0.08);
    vec2 lobe2Off = vec2(cos(a2), sin(a2)) * (0.17 + fract(seed * 8.9) * 0.08);
    float lobe1H = 0.66 + fract(seed * 6.7) * 0.22;
    float lobe2H = 0.54 + fract(seed * 9.3) * 0.24;

    vec3 accumL = vec3(0.0);
    float trans = 1.0;

    for (int i = 0; i < MAX_STEPS; i++) {
      if (i >= stepCount) break;
      vec3 p = ro + rd * tCur;
      // 100% lossless early skip outside radialHull zero boundary (0.75^2 = 0.5625)
      if (dot(p.xz, p.xz) >= 0.5625) {
        tCur += dt;
        continue;
      }
      float y = clamp(p.y, 0.0, 1.0);

      // Buoyancy stretch + progressive wind lean (roots hug terrain, tips whip sideways!)
      float yWarp = pow(max(y, 0.0001), 0.72);
      float shear = y * y;
      float flutter = sin(localTime * 5.8 - yWarp * 7.8 + seed * 9.1) * shear * 0.10;
      vec3 q = p;
      q.x -= (windShift.x + leanSeed) * shear + flutter;
      q.z -= (windShift.y - leanSeed * 0.55) * shear - flutter * 0.5;

      vec3 turb = sampleCombustionField(q, yWarp, localTime, seed);
      float billow = turb.x;
      float ridge = turb.y;
      float curlMag = turb.z;

      // Ground-hugging lateral base flare smoothly joins the flame skirt into the ember bed!
      float baseFlare = exp(-y * 8.2) * 0.24;
      vec2 ribbonWarp = vec2(billow - 0.5, ridge - 0.5) * (0.15 + yWarp * 0.44);
      vec2 qp = q.xz + ribbonWarp;

      float girthPulse = mix(0.88, 1.18, puff) + distBoost;
      float reachPulse = mix(0.84, 1.12, puff);

      float r0 = (mix(0.36, 0.075, pow(max(y, 0.0001), 0.74)) + baseFlare) * girthPulse;
      float f0 = max(0.0, 1.0 - length(qp) / max(0.04, r0)) * (1.0 - smoothstep(0.14, reachPulse, y));

      float r1 = (mix(0.24, 0.055, pow(max(min(1.0, y / lobe1H), 0.0001), 0.72)) + baseFlare * 0.72) * girthPulse;
      vec2 o1 = lobe1Off * (1.0 - y * 0.46) + vec2(sin(localTime * 2.0 + seed), cos(localTime * 1.8 + seed)) * 0.055 * y;
      float f1 = max(0.0, 1.0 - length(qp - o1) / max(0.035, r1)) * (1.0 - smoothstep(0.10, lobe1H * reachPulse, y)) * 0.94;

      float r2 = (mix(0.21, 0.05, pow(max(min(1.0, y / lobe2H), 0.0001), 0.74)) + baseFlare * 0.65) * girthPulse;
      vec2 o2 = lobe2Off * (1.0 - y * 0.42) - vec2(cos(localTime * 2.3 + seed), sin(localTime * 2.1 + seed)) * 0.05 * y;
      float f2 = max(0.0, 1.0 - length(qp - o2) / max(0.035, r2)) * (1.0 - smoothstep(0.10, lobe2H * reachPulse, y)) * 0.88;

      float macroFuel = max(f0, max(f1, f2));

      // Rayleigh-Taylor breakup tears upper tips into detached curling pockets
      float pinchWave = sin(yWarp * 9.8 - localTime * 4.8 + billow * 4.2 + seed * 7.1) * 0.5 + 0.5;
      float pinchMask = mix(1.0, smoothstep(0.22, 0.74, pinchWave * 0.64 + ridge * 0.62), smoothstep(0.42, 0.88, y));

      // Organic turbulence-broken root anchor (ZERO razor straight horizontal line cut!)
      float rootStart = 0.015 + (1.0 - billow) * 0.095;
      float rootFade = smoothstep(rootStart, rootStart + 0.14, y);
      float topFade = 1.0 - smoothstep(0.46, 0.98, y - (ridge - 0.50) * 0.42);
      float radialHull = 1.0 - smoothstep(0.56, 0.75, length(p.xz));

      // Continuous, optically dense combustion field (guaranteed wider than ray step dt!)
      float rawDens = macroFuel * (0.58 + billow * 0.48 + ridge * 0.42) * pinchMask * rootFade * topFade * radialHull;
      float fuel = clamp(rawDens * (1.28 + puff * 0.22), 0.0, 1.0) * fadeOut;

      if (fuel > 0.018) {
        // SOLID opaque incandescent inner core (stops background tree bleeding through!)
        float coreZone = smoothstep(0.28, 0.76, fuel) * (1.0 - smoothstep(0.32, 0.88, y));
        // Saturated vermilion-tangerine roaring outer mantle
        float mantleZone = smoothstep(0.06, 0.42, fuel);
        // Dark velvet carbon-soot wisps curling off cooling upper tongues & flanks
        float sootCurl = smoothstep(0.03, 0.26, fuel) * (1.0 - coreZone * 0.92) *
                         smoothstep(0.18, 0.72, y + (1.0 - billow) * 0.26 + curlMag * 0.20);

        float fireRho = (coreZone * 3.15 + mantleZone * 1.48) * intensity * fadeOut;
        float sootRho = sootCurl * 3.25 * fadeOut;

        // Strong Beer-Lambert optical extinction gives real weighty volume & occlusion!
        float stepExt = (fireRho * 1.95 + sootRho * 4.4) * dt;
        float stepTrans = exp(-stepExt);

        // Physically grounded AgX-safe blackbody temperature:
        // Outer fringe deep blood-crimson (960K) -> roaring tangerine (1550K) -> blinding gold-white core (2750K)!
        float heat = clamp(coreZone * (0.72 + 0.28 * ridge) + mantleZone * 0.36 * (1.0 - y * 0.52) + puff * 0.14 * coreZone, 0.0, 1.0);
        float kelvin = 940.0 + heat * heat * 1840.0;
        vec3 fireCol = pyroBlackbodyAgX(kelvin);

        // Subtle cobalt-blue hydrocarbon oxygen flame lip strictly at cool bottom fuel edge
        float blueLip = (1.0 - smoothstep(0.03, 0.16, y)) * smoothstep(0.08, 0.36, mantleZone) * (1.0 - coreZone * 0.88);
        fireCol = mix(fireCol, vec3(0.16, 0.38, 1.55), blueLip * 0.38);

        // Velvet black carbon soot rim lit faintly red where touching active flame
        vec3 sootCol = mix(vec3(0.008, 0.007, 0.009), vec3(0.20, 0.028, 0.007), mantleZone * 0.48);

        float emitScale = 0.86 + intensity * 0.38 + coreZone * 0.26;
        vec3 stepFire = fireCol * emitScale * (1.0 - exp(-fireRho * dt * 2.55));
        vec3 stepSoot = sootCol * (1.0 - exp(-sootRho * dt * 3.2));

        accumL += trans * (stepFire + stepSoot);
        trans *= stepTrans;
        if (trans < 0.02) break;
      }

      tCur += dt;
    }

    float alpha = clamp(1.0 - trans, 0.0, 0.985);
    if (alpha < 0.012) discard;

    // Seamless integration into night forest atmospheric mist
    float fogDist = vCamDist * uFogDensity;
    float fogT = 1.0 - exp(-(fogDist * fogDist));
    accumL = mix(accumL, uFogColor * alpha * 0.52, clamp(fogT * 0.62, 0.0, 0.78));

    gl_FragColor = vec4(accumL, alpha);
  }
  `;
}

export interface VolumetricFireMaterialBundle {
  material: THREE.ShaderMaterial;
  uniforms: {
    uTime: { value: number };
    uWindXZ: { value: THREE.Vector2 };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uNoiseTex: { value: THREE.Texture };
    uBlackbodyLut?: { value: THREE.Texture };
  };
}

export function createVolumetricFireMaterial(
  noiseAtlas: THREE.Texture,
  blackbodyLut?: THREE.Texture
): VolumetricFireMaterialBundle {
  const uniforms: VolumetricFireMaterialBundle['uniforms'] = {
    uTime: { value: 0 },
    uWindXZ: { value: new THREE.Vector2(1.2, 0.4) },
    uFogColor: { value: new THREE.Color(0x0a111c) },
    uFogDensity: { value: 0.0085 },
    uNoiseTex: { value: noiseAtlas },
  };
  if (blackbodyLut) {
    uniforms.uBlackbodyLut = { value: blackbodyLut };
  }

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VOL_FIRE_VERT,
    fragmentShader: buildVolFireFrag(Boolean(blackbodyLut)),
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    side: THREE.BackSide,
  });

  return { material, uniforms };
}

/**
 * Generates a flared bounding cylinder wider at the base skirt so lateral
 * ground-hugging flame tongues never clip against the hull.
 * Bottom center anchored at y = 0, top at y = 1.
 */
export function buildFireVolumeGeo(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.68, 0.76, 1.0, 14, 1, false);
  geo.translate(0, 0.5, 0);
  return geo;
}

// ---------------------------------------------------------------------------
// GROUND EMBER & CHARRED SOOT BED (Terrain-Slope-Aligned Contact Grounding!)
// ---------------------------------------------------------------------------

const EMBER_BED_VERT = /* glsl */ `
  attribute vec4 aBedData; // x=phase, y=life01, z=intensity, w=seed
  varying vec2 vUv;
  varying vec4 vBedData;
  varying float vCamDist;

  void main() {
    vUv = uv;
    vBedData = aBedData;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vCamDist = length(wp.xyz - cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

function buildEmberBedFrag(useLut: boolean): string {
  return /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoiseTex;

  varying vec2 vUv;
  varying vec4 vBedData;
  varying float vCamDist;

  ${buildCommonGlsl(useLut)}

  void main() {
    float phase = vBedData.x;
    float life01 = vBedData.y;
    float intensity = vBedData.z;
    float seed = vBedData.w;
    if (intensity <= 0.01 || life01 >= 1.0) discard;

    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Heavily domain-warped organic soot footprint (zero geometric circles!)
    vec2 sOff = vec2(fract(seed * 0.413), fract(seed * 0.719));
    vec4 n0 = texture2D(uNoiseTex, vUv * 1.65 + sOff);
    vec2 warp = (n0.ba - 0.5) * 0.28;
    vec4 n1 = texture2D(uNoiseTex, vUv * 2.85 + warp + sOff * 1.7 + vec2(uTime * 0.03, -uTime * 0.02));

    float rw = r + (n0.r - 0.5) * 0.34 + (n1.r - 0.5) * 0.14;
    float scorchMask = 1.0 - smoothstep(0.24, 0.96, rw);
    if (scorchMask <= 0.01) discard;

    float fadeOut = 1.0 - smoothstep(0.72, 1.0, life01);
    float breath = 0.80 + 0.20 * sin(uTime * (3.1 + fract(seed * 2.7) * 2.4) + phase * 6.28318);

    // Cracked glowing coal bed strictly inside the charred footprint heart
    float coalCore = (1.0 - smoothstep(0.06, 0.62, rw)) * smoothstep(0.22, 0.82, n1.g * 0.68 + n0.r * 0.32);
    float glowAmt = coalCore * intensity * fadeOut * breath;
    vec3 sootCol = vec3(0.012, 0.010, 0.011);
    vec3 emberCol = pyroBlackbodyAgX(980.0 + glowAmt * 1180.0) * glowAmt * 1.42;

    float sootAlpha = scorchMask * (0.68 + 0.22 * n0.r) * (1.0 - smoothstep(0.84, 1.0, life01));
    float alpha = clamp(max(sootAlpha, glowAmt * 0.90), 0.0, 0.92);
    vec3 col = sootCol * sootAlpha + emberCol;

    gl_FragColor = vec4(col, alpha);
  }
  `;
}

export interface EmberBedMaterialBundle {
  material: THREE.ShaderMaterial;
  uniforms: {
    uTime: { value: number };
    uNoiseTex: { value: THREE.Texture };
    uBlackbodyLut?: { value: THREE.Texture };
  };
}

export function createEmberBedMaterial(
  noiseAtlas: THREE.Texture,
  blackbodyLut?: THREE.Texture
): EmberBedMaterialBundle {
  const uniforms: EmberBedMaterialBundle['uniforms'] = {
    uTime: { value: 0 },
    uNoiseTex: { value: noiseAtlas },
  };
  if (blackbodyLut) {
    uniforms.uBlackbodyLut = { value: blackbodyLut };
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: EMBER_BED_VERT,
    fragmentShader: buildEmberBedFrag(Boolean(blackbodyLut)),
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    side: THREE.FrontSide,
  });
  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// PHYSICALLY-BASED PYROCLASTIC SMOKE SHADER (Ambient + Mushroom Cloud Plume)
// ---------------------------------------------------------------------------

const SMOKE_VERT = /* glsl */ `
  attribute vec4 aSmokeData; // x=phase/seed, y=life01, z=heat, w=opacity
  varying vec2 vUv;
  varying vec4 vSmokeData;
  varying vec3 vWorldPos;
  varying float vCamDist;

  void main() {
    vUv = uv;
    vSmokeData = aSmokeData;
    vec3 worldCenter = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float sc = length(instanceMatrix[0].xyz);
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float dirSign = fract(aSmokeData.x * 7.31) > 0.5 ? 1.0 : -1.0;
    float ang = aSmokeData.x * 6.28318 + aSmokeData.y * 0.82 * dirSign;
    float c = cos(ang), s = sin(ang);
    vec2 lp = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * sc;
    vec3 wp = worldCenter + right * lp.x + up * lp.y;
    vWorldPos = wp;
    vCamDist = length(wp - cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

function buildSmokeFragment(isPlume: boolean, useLut: boolean): string {
  return /* glsl */ `
    uniform float uTime;
    uniform vec3 uMoonDir;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform sampler2D uSmokeTex;
    uniform sampler2D uNoiseTex;
    uniform vec3 uFireCorePos;
    uniform vec3 uFireCoreColor;
    uniform float uFireCoreIntensity;

    varying vec2 vUv;
    varying vec4 vSmokeData;
    varying vec3 vWorldPos;
    varying float vCamDist;

    ${buildCommonGlsl(useLut)}

    vec2 atlasUv(vec2 localUv, vec2 tileOff) {
      vec2 clamped = clamp(localUv, vec2(0.015), vec2(0.985));
      return tileOff + clamped * 0.5;
    }

    void main() {
      float seed = vSmokeData.x;
      float life = vSmokeData.y;
      float heat = vSmokeData.z;
      float op = vSmokeData.w;
      if (op <= 0.005 || life >= 1.0) discard;

      float nearFade = smoothstep(0.85, 3.2, vCamDist);
      if (nearFade <= 0.01) discard;

      float tileIdx = floor(fract(seed * 13.73) * 4.0);
      vec2 tileOff = vec2(mod(tileIdx, 2.0) * 0.5, floor(tileIdx * 0.5) * 0.5);
      float flipX = fract(seed * 5.19) > 0.5 ? -1.0 : 1.0;

      vec4 nSample = texture2D(uNoiseTex, vUv * 0.92 + vec2(seed * 3.7, -uTime * ${isPlume ? '0.11' : '0.055'}));
      vec2 curl = (nSample.ba - 0.5) * (0.065 + life * 0.14);
      vec2 baseUv = vUv;
      baseUv.x = (baseUv.x - 0.5) * flipX + 0.5;
      vec2 wUv = baseUv + curl;

      vec4 puff = texture2D(uSmokeTex, atlasUv(wUv, tileOff));

      float erodeThresh = mix(0.03, 0.52, pow(max(0.0, life), 1.35));
      float rawDens = puff.r * (0.68 + nSample.r * 0.58);
      float density = smoothstep(erodeThresh, erodeThresh + 0.42, rawDens);
      float lifeEnv = smoothstep(0.0, ${isPlume ? '0.08' : '0.14'}, life) * (1.0 - smoothstep(0.62, 1.0, life));

      float opticalThick = density * (0.85 + puff.a * 0.65);
      float alpha = clamp((1.0 - exp(-opticalThick * 2.15)) * lifeEnv * op * nearFade, 0.0, 0.92);
      if (alpha < 0.014) discard;

      vec2 nxy = puff.gb * 2.0 - 1.0;
      nxy.x *= flipX;
      float nz = sqrt(max(0.05, 1.0 - clamp(dot(nxy, nxy), 0.0, 0.95)));
      vec3 nrm = normalize(vec3(nxy.x, nxy.y, nz));
      float ao = puff.a;

      float heatCool = heat * (1.0 - smoothstep(${isPlume ? '0.18, 0.82' : '0.06, 0.62'}, life));
      bool sampleFireShadow = heatCool > 0.005;
      float tauMoon = 0.0;
      float tauFire = 0.0;
      vec2 moonStep = vec2(-0.075 * flipX, 0.088);
      vec2 fireStep = vec2(0.0, -0.105);
      for (int s = 1; s <= 4; s++) {
        float fs = float(s) * 0.72;
        tauMoon += texture2D(uSmokeTex, atlasUv(wUv + moonStep * fs, tileOff)).r * 0.46;
        if (sampleFireShadow) {
          tauFire += texture2D(uSmokeTex, atlasUv(wUv + fireStep * fs, tileOff)).r * 0.56;
        }
      }

      vec3 viewDir = normalize(vWorldPos - cameraPosition);
      float cosMoon = dot(viewDir, normalize(uMoonDir));
      float cosFire = dot(viewDir, vec3(0.0, -0.88, 0.47));

      float moonScatter =
        0.55 * dualLobeHG(cosMoon, 0.62, -0.22, 0.28) * exp(-tauMoon * 1.45) +
        0.30 * hgPhase(cosMoon, 0.30) * exp(-tauMoon * 0.62) +
        0.15 * hgPhase(cosMoon, 0.14) * exp(-tauMoon * 0.28);

      float moonFace = clamp(dot(nrm, normalize(vec3(-0.32, 0.85, 0.42))) * 0.5 + 0.5, 0.0, 1.0);
      float underFace = clamp(dot(nrm, normalize(vec3(0.0, -0.94, 0.34))) * 0.58 + 0.42, 0.0, 1.0);

      vec3 sootCore = vec3(0.020, 0.025, 0.034);
      vec3 sootRim = vec3(0.112, 0.136, 0.178);
      vec3 col = mix(sootCore, sootRim, clamp(moonFace * ao * 0.62 + moonScatter * 1.15, 0.0, 1.0));

      float thinEdge = pow(clamp(1.0 - density * 0.78, 0.0, 1.0), 1.6);
      col += vec3(0.056, 0.076, 0.112) * thinEdge * moonScatter * 0.90;

      if (sampleFireShadow) {
        float crease = pow(clamp(1.0 - ao, 0.0, 1.0), 1.65);
        float fireTrans = exp(-tauFire * ${isPlume ? '1.05' : '1.45'});
        float fireScatter = dualLobeHG(cosFire, 0.52, -0.25, 0.35);

        float underGlowMask = clamp(
          heatCool * (
            underFace * fireTrans * ${isPlume ? '0.88' : '0.62'} +
            crease * ${isPlume ? '1.05' : '0.52'} * smoothstep(0.08, 0.58, heatCool) +
            thinEdge * fireScatter * 0.45 * underFace
          ),
          0.0,
          ${isPlume ? '1.35' : '0.82'}
        );
        float glowKelvin = 950.0 + clamp(underGlowMask * 0.95 + nSample.g * 0.25, 0.0, 1.25) * ${isPlume ? '1150.0' : '760.0'};
        vec3 fireTint = pyroBlackbodyAgX(glowKelvin);
        col += fireTint * pow(max(0.0, underGlowMask), ${isPlume ? '1.35' : '1.55'}) * ${isPlume ? '0.85' : '0.52'};
      }

      ${isPlume ? /* glsl */ `
      // Real 3D internal fireball under-lighting from the detonation core epicenter!
      if (uFireCoreIntensity > 0.005) {
        vec3 toCore = uFireCorePos - vWorldPos;
        float cDist = max(0.5, length(toCore));
        vec3 cDir = toCore / cDist;
        float coreAtt = 1.0 / (1.0 + cDist * cDist * 0.0042);
        // Inner & lower-facing cauliflower lobes catch fierce orange-gold light; upper dome stays cold!
        float faceDot = clamp(dot(normalize(vec3(nxy.x, nxy.y, nz)), vec3(0.0, cDir.y, 0.42)) * 0.6 + 0.4, 0.0, 1.0);
        float underWeight = 1.0 - smoothstep(-0.35, 0.65, -cDir.y);
        float transCore = exp(-tauMoon * 0.55);
        col += uFireCoreColor * (uFireCoreIntensity * coreAtt * (0.28 + 0.72 * faceDot) * (0.35 + 0.65 * underWeight) * (0.45 + 0.55 * transCore));
      }` : ''}

      float fogDist = vCamDist * uFogDensity;
      float fogT = 1.0 - exp(-(fogDist * fogDist));
      col = mix(col, uFogColor, clamp(fogT * 0.72, 0.0, 0.84));

      gl_FragColor = vec4(col, alpha);
    }
  `;
}

export interface PyroclasticSmokeMaterialBundle {
  material: THREE.ShaderMaterial;
  uniforms: {
    uTime: { value: number };
    uMoonDir: { value: THREE.Vector3 };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uSmokeTex: { value: THREE.Texture };
    uNoiseTex: { value: THREE.Texture };
    uFireCorePos: { value: THREE.Vector3 };
    uFireCoreColor: { value: THREE.Color };
    uFireCoreIntensity: { value: number };
    uBlackbodyLut?: { value: THREE.Texture };
  };
}

export function createPyroclasticSmokeMaterial(
  smokeAtlas: THREE.Texture,
  noiseAtlas: THREE.Texture,
  isPlume = false,
  blackbodyLut?: THREE.Texture
): PyroclasticSmokeMaterialBundle {
  const uniforms: PyroclasticSmokeMaterialBundle['uniforms'] = {
    uTime: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(-0.32, 0.82, 0.46).normalize() },
    uFogColor: { value: new THREE.Color(0x0a111c) },
    uFogDensity: { value: 0.0085 },
    uSmokeTex: { value: smokeAtlas },
    uNoiseTex: { value: noiseAtlas },
    uFireCorePos: { value: new THREE.Vector3(0, -999, 0) },
    uFireCoreColor: { value: new THREE.Color(1.0, 0.46, 0.14) },
    uFireCoreIntensity: { value: 0 },
  };
  if (blackbodyLut) {
    uniforms.uBlackbodyLut = { value: blackbodyLut };
  }

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SMOKE_VERT,
    fragmentShader: buildSmokeFragment(isPlume, Boolean(blackbodyLut)),
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  return { material, uniforms };
}
