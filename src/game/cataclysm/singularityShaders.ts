/**
 * Photorealistic DNGR / Interstellar Relativistic Singularity Shaders ("Horizonte de Eventos").
 *
 * Components (all rendered on VFX_OVERLAY_LAYER = 1 -> zero black-pixel smoke bugs, zero extra RT):
 *   1. Unified 3D Schwarzschild/Kerr Geodesic Ray-Marched Black Hole (SINGLE volumetric pass!):
 *      - Exact null-geodesic curved ray bending (a = -1.5 * r_s * h^2 * r / |r|^5)
 *      - Analytic equatorial disk-crossing interpolation (zero banding from ANY camera angle!)
 *      - Seamless natural upper + lower Gargantua bent back-disk arches + nested photon sub-rings
 *      - True Keplerian differential shear + MRI turbulent gas streaks + dark dust lanes
 *      - Special-Relativistic Doppler beaming (I ~ D^2.2) + gravitational redshift via Planck blackbodyLut
 *      - Exact front-to-back radiative transfer (CustomBlending: One, OneMinusSrcAlpha)
 *        -> obsidian black void swallows scene, front filaments cross cleanly over void!
 *   2. Multi-Layer Relativistic Polar Plasma Jets (standing Mach shock diamonds + helical sheath).
 *   3. Terrain-Hugging Ground Gravitational Dust Vortex & Eclipse Reflection Pool.
 *   4. Dual-Layer Hawking Collapse Detonation (Cherenkov Ionization Shell + Equatorial Shatter Ring).
 *   5. Spaghettified Tidal Inflow Plasma Streaks (ripping matter off the ground into orbit).
 *
 * Strict ascending smoothstep(lo, hi, x) everywhere (100% WebGL2 / Android Adreno safe).
 */

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// 1. UNIFIED 3D GEODESIC RAY-MARCHED KERR BLACK HOLE (DNGR / INTERSTELLAR)
// ---------------------------------------------------------------------------

const KERR_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const KERR_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uCharge;
  uniform float uDoppler;
  uniform float uJet;
  uniform float uOpacity;
  uniform float uPinch;
  uniform float uHorizonRadius;
  uniform vec3 uCenter;
  uniform vec3 uDiskNormal;
  uniform sampler2D uNoiseTex;
  uniform sampler2D uBlackbodyLut;
  varying vec3 vWorldPos;

  // Lightweight procedural hash for ultra-fine azimuthal plasma striations (zero extra tex taps)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  // Evaluates Planck blackbody chroma from pre-baked LUT [0..1]
  vec3 blackbody(float t) {
    return texture2D(uBlackbodyLut, vec2(clamp(t, 0.04, 0.98), 0.5)).rgb;
  }

  // Samples high-detail MRI-turbulent accretion disk at exact 3D point hit (normalized r_s space)
  // Returns vec4(hdrRadianceRGB, opticalAlpha)
  vec4 sampleAccretionDisk(vec3 hit, vec3 rayDir, float rs, float diskIn, float diskOut, float isPlaneHit) {
    float hr = length(hit.xz);
    if (hr < diskIn * 0.90 || hr > diskOut * 1.02) return vec4(0.0);

    float rn = (hr - diskIn) / max(0.01, diskOut - diskIn);
    float innerEdge = smoothstep(0.0, 0.08, rn);
    float outerEdge = 1.0 - smoothstep(0.62, 1.0, rn);
    float edgeMask = innerEdge * outerEdge;
    if (edgeMask < 0.004) return vec4(0.0);

    float ang = atan(hit.z, hit.x);
    // True Keplerian differential shear: inner gas orbits dramatically faster than outer rim!
    float omega = uSpeed * (0.28 + 1.15 / max(0.24, pow(hr, 1.35)));
    float twist = ang * 0.4774648 + hr * 1.68 - uTime * omega * 0.13;

    // 3-octave domain-warped logarithmic spiral filaments from seamless noiseAtlas
    vec4 n0 = texture2D(uNoiseTex, vec2(fract(twist), hr * 0.62 - uTime * 0.045));
    vec2 warp = (n0.ba - 0.5) * 0.24;
    vec4 n1 = texture2D(uNoiseTex, vec2(fract(twist * 1.92 + 0.37 + warp.x), hr * 1.18 + warp.y));
    vec4 n2 = texture2D(uNoiseTex, vec2(fract(twist * 3.65 - 0.19 - warp.y * 0.6), hr * 2.15 + uTime * 0.03));

    // Crisp concentric ring density striations (iconic Interstellar vinyl-record grooves!)
    float grooveA = 0.52 + 0.48 * sin(hr * 21.0 - uTime * 2.4 + n0.r * 5.2);
    float grooveB = 0.58 + 0.42 * sin(hr * 43.0 + uTime * 1.6 + n1.g * 6.5);
    float fineStreak = smoothstep(0.14, 0.90, n0.r * 0.42 + n1.g * 0.36 + n2.r * 0.22);
    float ribbons = fineStreak * mix(0.62, 1.25, grooveA * grooveB);

    // Dark cooler dust lanes in outer band physically absorb background bent light!
    float dustBand = smoothstep(0.28, 0.72, rn) * (1.0 - smoothstep(0.32, 0.78, ribbons));

    // Scorching ISCO (innermost stable circular orbit) edge right outside shadow
    float iscoD = (rn - 0.09) / 0.095;
    float isco = exp(-(iscoD * iscoD));
    float flareD = (rn - 0.04) / 0.045;
    float innerFlare = exp(-(flareD * flareD));

    // Special-Relativistic Doppler Beaming + Gravitational Redshift!
    vec3 tangVel = vec3(-hit.z, 0.0, hit.x) / max(0.01, hr);
    float cosTheta = dot(tangVel, -rayDir); // +1 rushing toward camera ray
    float beta = clamp(0.46 / sqrt(max(0.32, hr)), 0.08, 0.56) * uDoppler;
    float gamma = inversesqrt(max(0.25, 1.0 - beta * beta));
    float D = 1.0 / max(0.22, gamma * (1.0 - beta * cosTheta));
    float gRed = sqrt(clamp(1.0 - rs / max(rs * 1.04, hr), 0.14, 1.0));
    float shift = clamp(D * gRed, 0.32, 2.30);
    float beamPow = mix(1.0, pow(shift, 2.15), uDoppler);

    // Planck temperature mapping: hot white-blue near ISCO & approaching side; crimson-amber receding!
    float baseTemp = mix(0.22, 0.78, exp(-rn * 2.55)) + isco * 0.22 + uCharge * 0.08;
    float obsTemp = clamp(baseTemp * mix(1.0, shift, 0.58), 0.08, 0.98);
    vec3 bbCol = blackbody(obsTemp);
    // Subtle relativistic blueshift cyan-white lift when strongly approaching or Phase 3 critical
    vec3 blueLift = vec3(0.72, 0.90, 1.48);
    float blueMix = clamp((shift - 1.12) * 0.65 * uDoppler + uJet * innerFlare * 0.55, 0.0, 0.72);
    vec3 plasmaCol = mix(bbCol, blueLift * (0.95 + 0.35 * obsTemp), blueMix);

    // Cool rusty-amber tint for dense outer absorbing dust filaments
    vec3 dustCol = vec3(0.48, 0.14, 0.05) * (0.5 + 0.5 * beamPow);
    vec3 col = mix(plasmaCol, dustCol, dustBand * 0.68);

    float densityScale = isPlaneHit > 0.5 ? 1.0 : 0.28;
    float brightness = (ribbons * 1.38 + isco * 1.55 + innerFlare * 2.15) * edgeMask * beamPow * densityScale;
    float alpha = clamp((ribbons * 0.58 + isco * 0.55 + dustBand * 0.42) * edgeMask * (isPlaneHit > 0.5 ? 0.92 : 0.22), 0.0, 0.94);

    // Boost white-gold incandescent sheen at peak ISCO
    col = col * (1.25 + uCharge * 0.85) + vec3(0.95, 0.92, 1.08) * innerFlare * 0.95 * beamPow;
    return vec4(col * brightness, alpha);
  }

  void main() {
    if (uOpacity <= 0.005 || uHorizonRadius <= 0.01) discard;

    // Build orthonormal disk-aligned basis (local Y = Kerr spin axis)
    vec3 up = normalize(uDiskNormal);
    vec3 helper = abs(up.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 bx = normalize(cross(helper, up));
    vec3 bz = cross(up, bx);

    vec3 relCam = cameraPosition - uCenter;
    vec3 dirW = normalize(vWorldPos - cameraPosition);

    // Normalized ray space where apparent Schwarzschild shadow radius ≈ 1.0
    float invR = 1.0 / max(0.05, uHorizonRadius);
    vec3 ro = vec3(dot(relCam, bx), dot(relCam, up), dot(relCam, bz)) * invR;
    vec3 rd = normalize(vec3(dot(dirW, bx), dot(dirW, up), dot(dirW, bz)));

    // Calibrated Schwarzschild metric constants:
    // shadow b_crit = 2.598 * rs -> with rs = 0.385, apparent shadow radius = 1.00!
    float rs = 0.385 * mix(1.0, 0.48, clamp(uPinch, 0.0, 1.0));
    float diskIn = rs * 2.55;     // ~0.98 (kisses black shadow with razor drama!)
    float diskOut = 3.55;
    float boundR = 4.65;

    // Fast analytic entry into outer bounding sphere
    float b = dot(ro, rd);
    float c = dot(ro, ro) - boundR * boundR;
    float disc = b * b - c;
    if (disc < 0.0) discard;
    float tStart = max(0.0, -b - sqrt(disc));

    vec3 p = ro + rd * tStart;
    vec3 v = rd;
    vec3 hVec = cross(p, v);
    float h2 = dot(hVec, hVec);

    vec3 accum = vec3(0.0);
    float trans = 1.0;
    float minR = length(p);
    bool absorbed = false;
    float dither = (hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 91.0) - 0.5) * 0.04;

    // 30 adaptive null-geodesic steps: crisp photon sub-rings & zero slice banding!
    const int STEPS = 30;
    float gravFactor = 1.5 * rs * h2 * mix(1.0, 1.48, clamp(uPinch, 0.0, 1.0));
    for (int i = 0; i < STEPS; i++) {
      float r2 = dot(p, p);
      float r = sqrt(max(1e-4, r2));
      if (r < minR) minR = r;

      // Plunged past the event horizon -> pure obsidian lightless void!
      if (r <= rs * 1.04) {
        absorbed = true;
        break;
      }
      if (r > boundR * 1.08 && dot(p, v) > 0.0 && i > 2) break;

      float dt = clamp(0.105 + (r - rs) * 0.145, 0.055, 0.42);
      if (i == 0) dt = max(0.04, dt + dither);

      // Symplectic geodesic curvature bend (light physically curves over & under the shadow!)
      vec3 acc = -gravFactor * p / max(0.008, r2 * r2 * r);
      vec3 nextV = normalize(v + acc * dt);
      vec3 nextP = p + nextV * dt;

      // 1) Analytic equatorial plane crossing (razor-sharp primary disk + upper & lower bent back-arches!)
      if (p.y * nextP.y <= 0.0 && abs(p.y - nextP.y) > 1e-5) {
        float tHit = clamp(p.y / (p.y - nextP.y), 0.0, 1.0);
        vec3 hit = mix(p, nextP, tHit);
        vec4 ds = sampleAccretionDisk(hit, nextV, rs, diskIn, diskOut, 1.0);
        if (ds.a > 0.002) {
          accum += trans * ds.rgb;
          trans *= (1.0 - ds.a);
          if (trans < 0.015) break;
        }
      }

      // 2) Thin 3D volumetric gas slab thickness around equator (gives authentic volumetric body!)
      float hr = length(p.xz);
      float slabH = mix(0.11, 0.24, clamp((hr - diskIn) / max(0.01, diskOut - diskIn), 0.0, 1.0));
      if (abs(p.y) < slabH && hr > diskIn * 0.94 && hr < diskOut) {
        float yNorm = p.y / (slabH * 0.52);
        float vMask = exp(-(yNorm * yNorm));
        vec4 vs = sampleAccretionDisk(p, nextV, rs, diskIn, diskOut, 0.0);
        float va = clamp(vs.a * vMask * dt * 2.1, 0.0, 0.65);
        accum += trans * vs.rgb * vMask * dt * 2.45;
        trans *= (1.0 - va);
        if (trans < 0.015) break;
      }

      // 3) Subtle swirling ionized ergosphere corona right outside photon sphere
      if (r < rs * 3.1 && r > rs * 1.15) {
        float ergD = (r - rs * 1.82) / (rs * 0.55);
        float ergFade = exp(-(ergD * ergD));
        float spinAng = atan(p.z, p.x) - uTime * (1.8 + uCharge * 2.4);
        vec4 en = texture2D(uNoiseTex, vec2(fract(spinAng * 0.3183), p.y * 0.8 + uTime * 0.1));
        vec3 ergCol = mix(vec3(1.15, 0.68, 0.32), vec3(0.55, 0.88, 1.65), clamp(uJet * 0.72 + 0.18, 0.0, 1.0));
        float ea = ergFade * (0.3 + 0.7 * en.r) * dt * (0.28 + uCharge * 0.38);
        accum += trans * ergCol * ea * 1.4;
      }

      p = nextP;
      v = nextV;
    }

    // Razor-sharp nested n=1 / n=2 Photon Ring glowing intensely right around grazing geodesics!
    float photonDist = (minR - rs * 1.48) / max(0.05, rs * 0.38);
    if (photonDist > -0.25 && photonDist < 3.6) {
      float rzD = (photonDist - 0.12) / 0.19;
      float hlD = (photonDist - 0.38) / 0.78;
      float razor = exp(-(rzD * rzD));
      float halo = exp(-(hlD * hlD)) * 0.42;
      // Match left/right Doppler beaming on the photon sphere!
      float dopSide = clamp(dot(normalize(vec3(-ro.z, 0.0, ro.x)), -rd), -1.0, 1.0);
      vec3 pWarm = vec3(2.65, 1.62, 0.82);
      vec3 pCold = vec3(1.45, 2.05, 3.85);
      vec3 pCol = mix(pWarm, pCold, clamp((dopSide * 0.5 + 0.5) * uDoppler * 0.6 + uJet * 0.55, 0.0, 1.0));
      float ringBoost = (razor * 2.15 + halo) * (0.82 + uCharge * 1.05 + uPinch * 1.35);
      accum += trans * pCol * ringBoost;
    }

    // Event Horizon swallows everything behind it into absolute zero blackness!
    if (absorbed) {
      trans = 0.0;
    }

    float outAlpha = clamp((1.0 - trans) * uOpacity, 0.0, 1.0);
    vec3 outRgb = accum * uOpacity;
    if (outAlpha < 0.004 && dot(outRgb, outRgb) < 0.0001) discard;
    gl_FragColor = vec4(outRgb, outAlpha);
  }
`;

export function createKerrBlackHoleMaterial(
  noiseTex: THREE.Texture,
  blackbodyLut: THREE.Texture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSpeed: { value: 3.0 },
      uCharge: { value: 0 },
      uDoppler: { value: 0 },
      uJet: { value: 0 },
      uOpacity: { value: 0 },
      uPinch: { value: 0 },
      uHorizonRadius: { value: 1.0 },
      uCenter: { value: new THREE.Vector3() },
      uDiskNormal: { value: new THREE.Vector3(0.18, 0.96, 0.14).normalize() },
      uNoiseTex: { value: noiseTex },
      uBlackbodyLut: { value: blackbodyLut },
    },
    vertexShader: KERR_VERT,
    fragmentShader: KERR_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    // Exact optical front-to-back radiative transfer!
    // (0,0,0,1) = pure obsidian void; HDR glow + low alpha = additive luminous haze!
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}

// ---------------------------------------------------------------------------
// 2. MULTI-LAYER RELATIVISTIC POLAR PLASMA JETS (Mach Shock Diamonds!)
// ---------------------------------------------------------------------------

const JET_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const POLAR_JET_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uIsCore;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    if (uIntensity <= 0.005) discard;
    float h = vUv.y; // 0=launch collar at pole, 1=far relativistic tip

    // Counter-rotating magnetic helical filaments rushing outward at near-c
    vec4 n0 = texture2D(uNoiseTex, vec2(fract(vUv.x * 2.0 - h * 0.85 - uTime * 0.55), h * 2.1 - uTime * 4.4));
    vec4 n1 = texture2D(uNoiseTex, vec2(fract(vUv.x * 4.0 + h * 0.65 + uTime * 0.42), h * 3.8 - uTime * 6.8));
    float helix = smoothstep(0.16, 0.88, n0.r * 0.58 + n1.g * 0.42);

    // Standing recollimation Mach shock diamonds inside the relativistic jet spine!
    float diamondWave = pow(max(0.0, sin(h * 26.0 - uTime * 11.5) * 0.5 + 0.5), 3.4);
    float knots = mix(0.65, 1.75, diamondWave * (1.0 - smoothstep(0.35, 0.92, h)));

    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    float beamExp = uIsCore > 0.5 ? 2.45 : 1.35;
    float coreBeam = pow(ndv, beamExp);

    // Scorching bright launch cone right above the ergosphere pole
    float launchFlare = exp(-h * 7.5) * 1.65;
    float fadeLen = smoothstep(0.0, 0.045, h) * (1.0 - smoothstep(0.42, 1.0, h));

    vec3 sheathCol = vec3(0.68, 0.92, 2.95);
    vec3 coreCol = vec3(2.85, 3.25, 4.35);
    vec3 col = mix(sheathCol, coreCol, clamp(coreBeam * (uIsCore > 0.5 ? 0.92 : 0.45) + launchFlare * 0.35, 0.0, 1.0));

    float strength = uIsCore > 0.5 ? 1.85 : 1.10;
    float a = clamp((coreBeam * (0.45 + 0.55 * helix) * knots + launchFlare * coreBeam) * fadeLen * uIntensity * strength, 0.0, 0.96);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col * a, a);
  }
`;

export function createPolarJetMaterial(noiseTex: THREE.Texture, isCore: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: JET_VERT,
    fragmentShader: POLAR_JET_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------------------
// 3. TERRAIN-HUGGING GROUND GRAVITATIONAL VORTEX & ECLIPSE POOL
// ---------------------------------------------------------------------------

const GROUND_VORTEX_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uStrength;
  uniform float uJet;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;

  void main() {
    if (uStrength <= 0.005) discard;
    vec2 q = vUv * 2.0 - 1.0;
    float r = length(q);
    if (r > 1.0) discard;

    float ang = atan(q.y, q.x);
    float swirl = ang * 0.4774648 + r * 3.1 - uTime * (1.25 + uStrength * 1.45);
    vec4 n0 = texture2D(uNoiseTex, vec2(fract(swirl), r * 1.65 + uTime * 0.55));
    vec4 n1 = texture2D(uNoiseTex, vec2(fract(swirl * 2.1 + 0.4), r * 2.8 + uTime * 0.9));

    // Radial suction dust streaks whipping straight inward along damp forest soil!
    float dustStreak = smoothstep(0.22, 0.86, n0.r * 0.55 + n1.g * 0.45);
    float rimMask = smoothstep(0.06, 0.34, r) * (1.0 - smoothstep(0.48, 0.99, r));

    // Eerie central dark eclipse shadow pool right under the black hole!
    float ecD = r / 0.34;
    float eclipsePool = exp(-(ecD * ecD)) * 0.56;
    // Shimmering hot plasma scorch/reflection ring wrapping around the eclipse
    float grD = (r - 0.38) / 0.14;
    float glowRing = exp(-(grD * grD)) * (0.45 + 0.55 * n1.g);
    vec3 rimTint = mix(vec3(1.55, 0.95, 0.42), vec3(0.75, 1.18, 2.35), clamp(uJet * 0.78, 0.0, 1.0));
    vec3 dustCol = vec3(0.06, 0.055, 0.065);

    vec3 col = dustCol * (dustStreak * rimMask * 0.65) + rimTint * (glowRing * 1.15 + dustStreak * rimMask * 0.22);
    float a = clamp((eclipsePool + dustStreak * rimMask * 0.52 + glowRing * 0.42) * uStrength, 0.0, 0.86);
    if (a < 0.008) discard;
    // Premultiplied radiative transfer: darkens eclipse pool AND glows warm/cyan around rim!
    gl_FragColor = vec4(col * uStrength, a);
  }
`;

export function createGroundVortexMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: 0 },
      uJet: { value: 0 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: KERR_VERT,
    fragmentShader: GROUND_VORTEX_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}

// ---------------------------------------------------------------------------
// 4. DUAL-LAYER HAWKING COLLAPSE (Cherenkov Shell + Equatorial Shatter Ring)
// ---------------------------------------------------------------------------

const SHELL_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const HAWKING_SHELL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform sampler2D uNoiseTex;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.005) discard;
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    // Razor-sharp Fresnel ionization shell + subtle rippling plasma caustics
    float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), 2.85);
    float innerRim = pow(clamp(1.0 - ndv, 0.0, 1.0), 6.2);
    vec4 n = texture2D(uNoiseTex, vec2(fract(vUv.x * 2.5 + uTime * 0.65), fract(vUv.y * 2.5 - uTime * 0.5)));
    float caustic = 0.58 + 0.42 * smoothstep(0.20, 0.86, n.r * 0.6 + n.g * 0.4);

    vec3 col = mix(vec3(0.72, 0.92, 3.15), vec3(3.35, 3.55, 4.45), innerRim);
    float a = clamp((rim * 1.15 * caustic + innerRim * 1.45) * uOpacity, 0.0, 0.94);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col * a, a);
  }
`;

export function createHawkingShellMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: SHELL_VERT,
    fragmentShader: HAWKING_SHELL_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
  });
}

const HAWKING_RING_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.005) discard;
    vec2 q = vUv * 2.0 - 1.0;
    float r = length(q);
    if (r < 0.22 || r > 1.0) discard;

    float ang = atan(q.y, q.x);
    vec4 n0 = texture2D(uNoiseTex, vec2(fract(ang * 0.4774648 + uTime * 0.35), r * 2.8));
    vec4 n1 = texture2D(uNoiseTex, vec2(fract(ang * 0.9549296 - uTime * 0.55), r * 4.2));
    float rzD = (r - 0.87) / 0.042;
    float scD = (r - 0.72) / 0.075;
    float wkD = (r - 0.58) / 0.16;
    float razor = exp(-(rzD * rzD));
    float secondary = exp(-(scD * scD)) * 0.62 * (0.35 + 0.65 * n0.r);
    float wake = exp(-(wkD * wkD)) * 0.38 * (0.35 + 0.65 * n1.g);

    vec3 col = mix(vec3(1.12, 0.78, 3.25), vec3(3.1, 3.4, 4.5), razor);
    vec3 goldTail = vec3(2.45, 1.45, 0.68) * wake;
    float a = clamp((razor * 1.55 + secondary + wake) * uOpacity, 0.0, 0.96);
    if (a < 0.01) discard;
    gl_FragColor = vec4((col * (razor * 1.55 + secondary) + goldTail) * uOpacity, a);
  }
`;

export function createHawkingRingMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: SHELL_VERT,
    fragmentShader: HAWKING_RING_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------------------
// 5. SPAGHETTIFIED TIDAL INFLOW STREAMS (Instanced Stretched Plasma Ribbons)
// ---------------------------------------------------------------------------

const STREAM_VERT = /* glsl */ `
  attribute float aPhase;
  varying vec2 vUv;
  varying float vPhase;
  void main() {
    vUv = uv;
    vPhase = aPhase;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const STREAM_FRAG = /* glsl */ `
  uniform float uStrength;
  uniform float uJet;
  varying vec2 vUv;
  varying float vPhase;

  void main() {
    if (uStrength <= 0.01) discard;
    // Tapered razor-thin incandescent needle pulled straight along tidal axis
    float along = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
    float acD = (vUv.x - 0.5) / 0.16;
    float across = exp(-(acD * acD));
    float headHot = smoothstep(0.42, 0.92, vUv.y);
    vec3 warm = vec3(2.45, 1.38, 0.52);
    vec3 cold = vec3(1.15, 1.85, 3.65);
    vec3 col = mix(warm, cold, clamp(uJet * 0.65 + headHot * 0.35 + vPhase * 0.15, 0.0, 1.0));
    float a = clamp(along * across * uStrength * (0.65 + 0.55 * headHot), 0.0, 0.92);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col * a * 1.65, a);
  }
`;

export function createTidalStreamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uStrength: { value: 0 },
      uJet: { value: 0 },
    },
    vertexShader: STREAM_VERT,
    fragmentShader: STREAM_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}
