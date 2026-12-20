/**
 * Hyperrealistic Cinema-Grade Shaders & Sculpted Hull Geometries for the Cataclysm Power.
 * Zero toy cones, zero flat laser beacons, zero expanding red rune discs, zero pinwheel portals!
 */

import * as THREE from 'three';

// Shared AgX-safe blackbody radiator helper
const BLACKBODY_GLSL = /* glsl */ `
  vec3 mvBlackbodyAgX(float kelvin) {
    float T = clamp(kelvin, 650.0, 7200.0);
    vec3 lam = vec3(0.615, 0.542, 0.460);
    vec3 ex = clamp(14.38777 / (lam * (T * 0.001)), 0.001, 50.0);
    vec3 rad = 1.0 / (lam * lam * lam * lam * lam * (exp(ex) - 1.0));
    float mx = max(max(rad.r, rad.g), max(rad.b, 1e-6));
    vec3 col = rad / mx;
    float k = clamp((2850.0 - T) / 1950.0, 0.0, 1.0);
    col.g = pow(max(col.g, 0.0), 1.0 + 0.58 * k);
    col.b = pow(max(col.b, 0.0), 1.0 + 1.24 * k);
    return col;
  }
`;

// ---------------------------------------------------------------------------
// 1. CASTER VOLUMETRIC CRIMSON MIST AURA (Replaces flat expanding red circle!)
// ---------------------------------------------------------------------------

/**
 * Open curved hourglass/bell funnel that hugs the monk's feet, billows softly
 * around the waist/cloak, and dissolves upward behind the shoulders.
 */
export function buildCasterAuraGeo(radiusBottom = 1.55, radiusMid = 1.05, radiusTop = 1.38, height = 2.65): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const segs = 14;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const r =
      t < 0.45
        ? THREE.MathUtils.lerp(radiusBottom, radiusMid, Math.sin((t / 0.45) * Math.PI * 0.5))
        : THREE.MathUtils.lerp(radiusMid, radiusTop, Math.pow((t - 0.45) / 0.55, 1.15));
    pts.push(new THREE.Vector2(r, t * height));
  }
  const geo = new THREE.LatheGeometry(pts, 28);
  return geo;
}

export const CASTER_AURA_VERT = /* glsl */ `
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

export const CASTER_AURA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uCharge;
  uniform float uBreath;
  uniform float uLayerSign; // +1 outer CCW, -1 inner CW
  uniform sampler2D uNoiseTex;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    if (uCharge <= 0.005) discard;
    float h = vUv.y;

    // Soft grazing fade eliminates hard cylinder silhouette edges!
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    float rimSoft = pow(clamp(ndv, 0.0, 1.0), 1.45);
    float edgeGlow = pow(clamp(1.0 - ndv, 0.0, 1.0), 2.2) * 0.48;

    // Height envelope climbs organically up the cloak as charge builds (0 -> 1)
    float maxH = mix(0.28, 1.0, pow(uCharge, 0.72));
    float vertEnv = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(maxH * 0.18, maxH, h));
    if (vertEnv <= 0.005) discard;

    // Dual-stage curl-advected swirling mist ribbons wrapping around body
    float swirlSpeed = (0.32 + uCharge * 0.92) * uLayerSign;
    vec2 uvA = vec2(vUv.x * 2.0 + uTime * swirlSpeed + h * 0.65 * uLayerSign, h * 0.92 - uTime * (0.38 + uCharge * 0.65));
    vec4 nA = texture2D(uNoiseTex, uvA);
    vec2 curl = (nA.ba - 0.5) * (0.28 + h * 0.42);
    vec2 uvB = vec2(vUv.x * 3.0 - uTime * swirlSpeed * 0.62, h * 1.65 - uTime * (0.72 + uCharge * 0.95)) + curl;
    vec4 nB = texture2D(uNoiseTex, uvB);

    float mist = smoothstep(0.24 - uCharge * 0.10, 0.88, nA.r * 0.58 + nB.r * 0.42);
    float emberVeins = pow(max(0.0, nB.g), 2.2) * (1.0 - smoothstep(0.0, 0.55, h)) * uCharge;

    float density = mist * vertEnv * (rimSoft * 0.85 + edgeGlow * 0.65) * (0.38 + uBreath * 0.62);
    float alpha = clamp(density * (0.58 + uCharge * 0.36), 0.0, 0.82);
    if (alpha < 0.012) discard;

    // Brooding blood-smoke mist with smoldering ember highlights deep in the swirl
    vec3 darkMist = vec3(0.11, 0.012, 0.010);
    vec3 crimsonGlow = vec3(0.95, 0.09, 0.028);
    vec3 hotVein = vec3(2.25, 0.68, 0.14);
    vec3 col = mix(darkMist, crimsonGlow, clamp(mist * (0.45 + uCharge * 0.55) + edgeGlow * 0.45, 0.0, 1.0));
    col = mix(col, hotVein, clamp(emberVeins * 1.25, 0.0, 1.0));

    // Premultiplied radiative blend keeps dark smoky mist opaque & crimson veins luminous
    gl_FragColor = vec4(col * alpha, alpha * 0.72);
  }
`;

// ---------------------------------------------------------------------------
// 2. TARGET GROUND MIASMA (Replaces flat cartoon hexagram/rune circle!)
// ---------------------------------------------------------------------------

export const TARGET_MIASMA_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const TARGET_MIASMA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uCharge;
  uniform float uOpacity;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.01) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Domain-warp radial coordinates heavily so there is NO circular decal edge!
    float ang = atan(p.y, p.x);
    vec4 n0 = texture2D(uNoiseTex, vUv * 1.85 + vec2(uTime * 0.08, -uTime * 0.06));
    vec2 warp = (n0.ba - 0.5) * 0.36;
    vec4 n1 = texture2D(uNoiseTex, vUv * 2.6 + warp + vec2(-uTime * 0.14, uTime * 0.11));

    float rWarped = r + (n0.r - 0.5) * 0.32 + (n1.r - 0.5) * 0.14;
    float outerFade = 1.0 - smoothstep(0.18, 0.96, rWarped);

    // Inward suction streaks dragging crimson smoke & ash straight toward drop epicenter!
    float pullFlow = texture2D(uNoiseTex, vec2(ang * 0.65 + n0.r * 0.25, r * 1.8 + uTime * (0.55 + uCharge * 1.25))).g;
    float fissures = pow(max(0.0, n1.g), 2.8) * (1.0 - smoothstep(0.04, 0.78, rWarped)) * (0.45 + uCharge * 0.85);
    float coreHeat = exp(-rWarped * rWarped * 6.8) * (0.35 + uCharge * 0.85);
    float miasma = smoothstep(0.18, 0.82, n0.r * 0.55 + pullFlow * 0.45) * outerFade;

    float alpha = clamp((miasma * 0.68 + fissures * 0.72 + coreHeat * 0.55) * uOpacity, 0.0, 0.88);
    if (alpha < 0.015) discard;

    vec3 darkAsh = vec3(0.045, 0.009, 0.008);
    vec3 bloodMist = vec3(0.85, 0.075, 0.022);
    vec3 moltenCrack = vec3(2.45, 0.92, 0.24);
    vec3 col = mix(darkAsh, bloodMist, clamp(miasma * (0.35 + uCharge * 0.65), 0.0, 1.0));
    col = mix(col, moltenCrack, clamp(fissures * 0.85 + coreHeat * 0.72, 0.0, 1.0));

    gl_FragColor = vec4(col * alpha, alpha * 0.82);
  }
`;

// ---------------------------------------------------------------------------
// 3. ZENITH STORM VORTEX (Replaces flat spinning spiral sky disc!)
// ---------------------------------------------------------------------------

export const ZENITH_VORTEX_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpen;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;

  void main() {
    if (uOpen <= 0.01) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float a = atan(p.y, p.x);

    // Spiraling inward storm cloud layers (zero mechanical sine pinwheel!)
    float twist = a + r * 3.8 - uTime * (0.42 + uOpen * 0.55);
    vec2 uv1 = vec2(cos(twist), sin(twist)) * (r * 1.15) + vec2(0.5);
    vec4 n1 = texture2D(uNoiseTex, uv1 * 1.6);
    vec2 curl = (n1.ba - 0.5) * 0.34;
    vec4 n2 = texture2D(uNoiseTex, uv1 * 2.7 + curl - vec2(uTime * 0.09, uTime * 0.06));

    float edgeBreak = r + (n1.r - 0.5) * 0.28;
    float cloudMask = (1.0 - smoothstep(0.32, 0.98, edgeBreak)) * smoothstep(0.05, 0.82, n1.r * 0.58 + n2.r * 0.42);

    // Deep pitch-black storm eye tearing open with blazing magma-lightning fissures inside!
    float eyeOpen = 1.0 - smoothstep(0.04 * uOpen, 0.42 * uOpen, edgeBreak);
    float innerRim = exp(-pow((edgeBreak - 0.28 * uOpen) / 0.14, 2.0));
    float fissures = pow(max(0.0, n2.g), 2.4) * (innerRim * 1.35 + (1.0 - smoothstep(0.15, 0.72, edgeBreak)) * 0.55);

    vec3 sootCloud = vec3(0.012, 0.011, 0.018);
    vec3 rimEmber = vec3(1.65, 0.24, 0.04);
    vec3 tearWhite = vec3(2.85, 1.95, 1.05);

    vec3 col = mix(sootCloud, rimEmber, clamp(fissures * 0.95 + innerRim * 0.65, 0.0, 1.0));
    col = mix(col, tearWhite, clamp(eyeOpen * fissures * 1.35, 0.0, 1.0));
    col = mix(col, vec3(0.004, 0.003, 0.006), eyeOpen * (1.0 - fissures * 0.65));

    float alpha = clamp((cloudMask * 0.92 + innerRim * 0.52 + eyeOpen * 0.75) * uOpen, 0.0, 0.94);
    if (alpha < 0.015) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// ---------------------------------------------------------------------------
// 4. BAROMETRIC DOWNWASH COLUMN (Replaces sci-fi laser beam cylinder!)
// ---------------------------------------------------------------------------

export const DOWNWASH_VERT = /* glsl */ `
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

export const DOWNWASH_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uCharge;
  uniform float uOpacity;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity <= 0.01) discard;
    float edge = pow(abs(dot(normalize(vNormalW), normalize(vViewDir))), 2.8);
    float h = vUv.y;
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 2.2, h * 3.8 + uTime * (1.8 + uCharge * 3.2)));
    float streak = pow(max(0.0, n.g), 2.3) * edge;
    float vFade = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.75, 1.0, h));
    float alpha = (streak * 0.42 + edge * 0.06 * uCharge) * vFade * uOpacity;
    if (alpha < 0.01) discard;
    vec3 col = mix(vec3(0.95, 0.14, 0.03), vec3(1.85, 0.88, 0.42), streak * 0.72);
    gl_FragColor = vec4(col, alpha);
  }
`;

// ---------------------------------------------------------------------------
// 5. PARABOLIC IONIZED BOW-SHOCK CAP (Replaces ConeGeometry party-hat!)
// ---------------------------------------------------------------------------

/**
 * Rounded blunt hypersonic stagnation shock shell facing straight down (-Y)
 * wrapping cleanly around the plunging meteor's lower leading face.
 */
export function buildParabolicBowShockGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const segs = 18;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0=nose apex (-Y), 1=flared trailing rim (+Y)
    const r = Math.pow(t, 0.56) * 1.95;
    const y = -0.82 + t * t * 2.65;
    pts.push(new THREE.Vector2(Math.max(0.002, r), y));
  }
  return new THREE.LatheGeometry(pts, 28);
}

export const BOW_SHOCK_VERT = /* glsl */ `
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

export const BOW_SHOCK_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  ${BLACKBODY_GLSL}

  void main() {
    if (uOpacity <= 0.01) discard;
    float t = vUv.y; // 0=nose stagnation apex, 1=trailing skirt
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    // Soft Fresnel rolloff prevents hard plastic shell edges
    float edgeSoft = smoothstep(0.02, 0.46, ndv) + pow(max(0.0, 1.0 - ndv), 3.6) * 0.42;

    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 2.8, t * 2.2 - uTime * 4.8));
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 5.2 + (n1.b - 0.5) * 0.35, t * 4.1 - uTime * 6.8));
    float shred = smoothstep(0.14, 0.88, n1.r * 0.48 + n2.g * 0.52);

    // Ionized nose cap stays blazing white-blue (~6400K), fading through gold -> crimson at rim
    float kelvin = mix(6400.0, 1250.0, pow(t, 0.72));
    vec3 col = mvBlackbodyAgX(kelvin) * mix(2.65, 1.15, t);
    // Faint electric cyan air ionization strictly at blunt bow compression nose
    col = mix(col, vec3(1.15, 1.55, 2.65), (1.0 - smoothstep(0.0, 0.28, t)) * 0.42);

    float fadeTail = (1.0 - smoothstep(0.28, 1.0, t)) * (0.45 + shred * 0.85);
    float alpha = clamp(fadeTail * edgeSoft * uOpacity, 0.0, 0.96);
    if (alpha < 0.015) discard;
    gl_FragColor = vec4(col * alpha, alpha * 0.52);
  }
`;

// ---------------------------------------------------------------------------
// 6. TURBULENT ABLATION WAKE (Replaces rigid cylinder tube!)
// ---------------------------------------------------------------------------

/**
 * Wide flaring turbulent wake skirt tapering upward straight toward the storm vortex.
 */
export function buildTurbulentWakeGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const segs = 12;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const r = THREE.MathUtils.lerp(1.22, 0.28, Math.pow(t, 0.85)) * (1.0 + Math.sin(t * Math.PI) * 0.26);
    pts.push(new THREE.Vector2(r, t * 42.0));
  }
  return new THREE.LatheGeometry(pts, 20);
}

export const ABLAT_WAKE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  ${BLACKBODY_GLSL}

  void main() {
    if (uOpacity <= 0.01) discard;
    float y = vUv.y;
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    float softHull = pow(clamp(ndv, 0.0, 1.0), 1.35);

    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 2.4, y * 1.9 - uTime * 3.6));
    vec2 curl = (n1.ba - 0.5) * (0.28 + y * 0.45);
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 3.8, y * 3.4 - uTime * 5.2) + curl);

    float ribbon = smoothstep(0.24, 0.92, n1.g * 0.48 + n2.g * 0.52);
    float soot = smoothstep(0.18, 0.78, n2.r) * smoothstep(0.12, 0.65, y);
    float vEnv = smoothstep(0.0, 0.06, y) * (1.0 - smoothstep(0.32, 1.0, y));

    float kelvin = mix(2850.0, 880.0, pow(y, 0.62));
    vec3 plasmaCol = mvBlackbodyAgX(kelvin) * (1.85 * (1.0 - y * 0.55));
    vec3 sootCol = vec3(0.018, 0.015, 0.020);

    vec3 col = mix(sootCol, plasmaCol, ribbon * (1.0 - soot * 0.72));
    float alpha = clamp(vEnv * softHull * (ribbon * 0.82 + soot * 0.52) * uOpacity, 0.0, 0.90);
    if (alpha < 0.015) discard;
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

// ---------------------------------------------------------------------------
// 7. ULTRA-THIN SHOCK DOME & ERODED GROUND DUST WALL (Replaces toy discs!)
// ---------------------------------------------------------------------------

export const SHOCK_DOME_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const SHOCK_DOME_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uFlash;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    if (uOpacity <= 0.005) discard;
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    // Razor-sharp condensation front with faint Prandtl-Glauert vapor sheen
    float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), 8.2);
    float edgeBand = exp(-pow((ndv - 0.10) / 0.032, 2.0)) * 0.28;
    vec3 vaporCol = mix(vec3(0.75, 0.82, 0.92), vec3(1.95, 1.25, 0.55), uFlash);
    float a = clamp((rim * 0.58 + edgeBand) * uOpacity, 0.0, 0.82);
    if (a < 0.01) discard;
    gl_FragColor = vec4(vaporCol, a);
  }
`;

export const DUST_WALL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColor;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.01) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    vec4 n = texture2D(uNoiseTex, vUv * 3.2 + vec2(uTime * 0.04, -uTime * 0.03));
    float rw = r + (n.r - 0.5) * 0.16;
    float ring = exp(-pow((rw - 0.82) / 0.11, 2.0));
    float dust = smoothstep(0.18, 0.88, n.r * 0.65 + n.g * 0.35);
    float a = ring * dust * uOpacity;
    if (a < 0.012) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

// ---------------------------------------------------------------------------
// 8. FRACTAL TAPERED PLASMA LIGHTNING RIBBON (White-Blue Core + Crimson Halo!)
// ---------------------------------------------------------------------------

export const FRACTAL_BOLT_VERT = /* glsl */ `
  attribute vec3 aBoltA;
  attribute vec3 aBoltB;
  attribute vec3 aBoltMeta;  // x=alpha, y=halfWidth, z=depth (0=trunk, 1=sec, 2=tert)
  attribute vec3 aBoltExtra; // x=returnFlash, y=beadGlow, z=beadEnergy

  varying vec2 vUv;
  varying float vAlpha;
  varying float vDepth;
  varying float vReturnFlash;
  varying float vBeadGlow;
  varying float vBeadEnergy;

  void main() {
    vUv = uv;
    vAlpha = aBoltMeta.x;
    vDepth = aBoltMeta.z;
    vReturnFlash = aBoltExtra.x;
    vBeadGlow = aBoltExtra.y;
    vBeadEnergy = aBoltExtra.z;
    if (aBoltMeta.x <= 0.004 || aBoltMeta.y <= 0.001) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      return;
    }
    vec3 segPos = mix(aBoltA, aBoltB, uv.y);
    vec3 segDir = aBoltB - aBoltA;
    float segLen = max(0.001, length(segDir));
    segDir /= segLen;
    vec3 toCam = normalize(cameraPosition - segPos);
    vec3 side = cross(segDir, toCam);
    float sLen = length(side);
    side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);

    // Widen corona smoothly during peak return stroke so flashes bloom naturally without fake screen glare!
    float widthBoost = 1.0 + vReturnFlash * (vDepth < 0.5 ? 1.15 : 0.65);
    float hw = aBoltMeta.y * widthBoost;
    // Slight end overlap welds high-density micro-joints seamlessly with zero pixel cracks
    vec3 wp = segPos + side * (position.x * 2.0 * hw) + segDir * ((uv.y - 0.5) * hw * 0.72);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

export const FRACTAL_BOLT_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vAlpha;
  varying float vDepth;
  varying float vReturnFlash;
  varying float vBeadGlow;
  varying float vBeadEnergy;

  void main() {
    if (vAlpha <= 0.004) discard;
    float d = abs(vUv.x * 2.0 - 1.0);

    // Natural axial plasma beading along the segment length (bright hot knots at sharp kinks!)
    float axialPinch = sin(vUv.y * 3.14159265);
    float beadNode = exp(-pow((vUv.y - 0.5) / 0.24, 2.0)) * vBeadEnergy;
    float coreSharp = mix(52.0, 26.0, vReturnFlash * 0.65);

    float core = exp(-d * d * coreSharp) * (0.85 + 0.35 * axialPinch + 0.65 * vReturnFlash);
    float innerGlow = exp(-d * d * 10.5) * (0.58 + 0.42 * vReturnFlash);
    float corona = exp(-d * d * 2.35) * (0.36 + 0.34 * vReturnFlash);

    // Residual glowing plasma beads linger after main current stops!
    float beadMask = exp(-d * d * 18.0) * beadNode * vBeadGlow * 1.95;

    float intensity = (core * 2.05 + innerGlow + corona + beadMask) * vAlpha;
    if (intensity < 0.01) discard;

    // Physical ionized nitrogen core (blue-white) framed by crimson-violet volcanic ash corona
    vec3 volcanicCorona = mix(
      vec3(0.75, 0.28, 1.45),
      vec3(1.45, 0.26, 0.14),
      clamp(0.45 - vDepth * 0.22 + vBeadGlow * 0.35, 0.0, 0.72)
    );
    vec3 innerIon = mix(vec3(1.35, 1.75, 3.15), vec3(2.25, 2.45, 3.65), vReturnFlash);
    vec3 coreWhite = mix(vec3(2.85, 3.05, 3.85), vec3(4.2, 4.15, 4.5), vReturnFlash);
    vec3 beadCol = vec3(2.85, 1.85, 1.25);

    vec3 col = mix(volcanicCorona, innerIon, clamp(innerGlow * 1.45, 0.0, 1.0));
    col = mix(col, coreWhite, clamp(core * 1.32, 0.0, 1.0));
    col = mix(col, beadCol, clamp(beadMask * 0.72, 0.0, 0.85));

    gl_FragColor = vec4(col * vAlpha, min(1.0, intensity));
  }
`;
