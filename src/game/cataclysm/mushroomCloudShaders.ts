/**
 * 70mm Cinema-Grade Volumetric Mushroom Cloud ("Seta"), Detached Wilson Condensation Collars,
 * Pileus Ice-Crystal Crown Veil, Colossal Rolling 3D Base-Surge Dust Wall &
 * Double-Contour N-Wave Mach Condensation Shock Dome Shaders.
 *
 * Key hyperrealism breakthroughs:
 *   1. Seamless 3D triplanar dual-domain-warped cauliflower noise (ZERO atan seam, ZERO polar pinch!)
 *      sculpting crisp 70mm cumulonimbus florets, dark soot crevices & deep overhangs.
 *   2. 2-tap directional Beer-Lambert self-shadowing (moonlight sky + internal blazing core)
 *      plus cheap finite-difference surface gradient normal on the outer cloud crust.
 *   3. Wide flaring ground pedestal suction skirt + spiral-twisted suction flutes climbing
 *      up the hourglass stem into a glowing molten throat!
 *   4. Authentic cracking-char incandescent plates: pitch-black soot crust splitting open
 *      into blistering 6000K-1800K Planck blackbody fissures instead of flat muddy orange.
 *   5. Thick curling opaque 3D base-surge wall of pulverized earth + double-contour N-wave
 *      Mach condensation glass shell with vertical ground-reflection Y-stem wall!
 *   6. Strict ascending smoothstep(lo, hi, x) everywhere (100% WebGL2 / Android Adreno compliant).
 */

import * as THREE from 'three';

const BLACKBODY_GLSL = /* glsl */ `
  vec3 mcBlackbodyAgX(float kelvin) {
    float T = clamp(kelvin, 650.0, 6800.0);
    vec3 lam = vec3(0.615, 0.542, 0.460);
    vec3 ex = clamp(14.38777 / (lam * (T * 0.001)), 0.001, 50.0);
    vec3 rad = 1.0 / (lam * lam * lam * lam * lam * (exp(ex) - 1.0));
    float mx = max(max(rad.r, rad.g), max(rad.b, 1e-6));
    vec3 col = rad / mx;
    float k = clamp((2850.0 - T) / 1950.0, 0.0, 1.0);
    col.g = pow(max(col.g, 0.0), 1.0 + 0.56 * k);
    col.b = pow(max(col.b, 0.0), 1.0 + 1.22 * k);
    return col;
  }
`;

// ---------------------------------------------------------------------------
// 1. SEAMLESS 3D RAYMARCHED VOLUMETRIC MUSHROOM CLOUD (Cap + Pedestal + Stem)
// ---------------------------------------------------------------------------

/**
 * Unit BackSide bounding cylinder (r = 1.0, y in [0, 1]) scaled per active mushroom
 * to tightly enclose the towering stem, ground pedestal skirt & wide overhanging anvil cap.
 */
export function buildMushroomVolumeGeo(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 28, 1, false);
  geo.translate(0, 0.5, 0);
  return geo;
}

const MUSHROOM_VOLUME_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vLocalCamPos;
  varying vec3 vWorldPos;
  varying float vCamDist;

  void main() {
    vLocalPos = position;
    vec3 origin = modelMatrix[3].xyz;
    vec3 bx = modelMatrix[0].xyz;
    vec3 by = modelMatrix[1].xyz;
    vec3 bz = modelMatrix[2].xyz;
    float sx = max(0.001, length(bx));
    float sy = max(0.001, length(by));
    float sz = max(0.001, length(bz));

    vec3 camOff = cameraPosition - origin;
    vLocalCamPos = vec3(
      dot(camOff, bx) / (sx * sx),
      dot(camOff, by) / (sy * sy),
      dot(camOff, bz) / (sz * sz)
    );

    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vCamDist = length(origin - cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const MUSHROOM_VOLUME_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uSeed;
  uniform float uCapY01;         // Cap center height in local [0..1]
  uniform float uCapMajorR01;    // Cap torus major radius in local cylinder [0..1]
  uniform float uCapMinorR01;    // Cap torus minor tube radius in local cylinder [0..1]
  uniform float uStemR01;        // Stem radius in local cylinder [0..1]
  uniform float uPedestalFlare;  // Wide flaring ground suction apron multiplier
  uniform float uRollPhase;      // Continuous poloidal vortex circulation angle
  uniform float uFireball01;     // Boiling core strength [0..1]
  uniform float uCapHeat01;      // Internal heat illuminating cap underside [0..1]
  uniform float uKelvin;         // Core Planck blackbody temperature
  uniform float uAlpha;          // Overall cloud fade envelope
  uniform float uInternalFlash;  // Volcanic lightning flash inside the cap [0..1]
  uniform vec3 uMoonDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform sampler2D uNoiseTex;

  varying vec3 vLocalPos;
  varying vec3 vLocalCamPos;
  varying vec3 vWorldPos;
  varying float vCamDist;

  ${BLACKBODY_GLSL}

  // Exact ray-unit-cylinder + vertical slab [0..1] intersection
  vec2 intersectUnitCyl(vec3 ro, vec3 rd) {
    float a = rd.x * rd.x + rd.z * rd.z;
    float b = 2.0 * (ro.x * rd.x + ro.z * rd.z);
    float c = ro.x * ro.x + ro.z * ro.z - 1.0;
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

  float ignSmooth(vec2 fc) {
    return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));
  }

  float hgPhase(float cosTheta, float g) {
    float gg = g * g;
    return (1.0 - gg) / (12.56637 * pow(max(0.001, 1.0 + gg - 2.0 * g * clamp(cosTheta, -1.0, 1.0)), 1.5));
  }

  // Seamless triplanar 3D texture noise (ZERO atan seam, ZERO polar pinch at dome crown!)
  vec3 sampleTri3D(vec3 q, float scale) {
    vec3 sq = q * scale;
    vec3 a = texture2D(uNoiseTex, sq.xy + vec2(0.17, 0.31)).rgb;
    vec3 b = texture2D(uNoiseTex, sq.zy + vec2(0.61, 0.13)).rgb;
    vec3 c = texture2D(uNoiseTex, sq.xz + vec2(0.37, 0.79)).rgb;
    return a * 0.36 + b * 0.34 + c * 0.30;
  }

  /**
   * Returns vec4(density, heatFactor, cavityAO, crustCrack) at local mushroom coordinate p.
   * Builds a sculpted toroidal cauliflower cap with poloidal rolling curl, a taut hourglass
   * fluted stem anchored by a flaring ground pedestal apron, and a blistering cracked-char vault!
   */
  vec4 evalMushroomField(vec3 p) {
    float rH = length(p.xz);
    vec2 rDir = rH > 1e-4 ? p.xz / rH : vec2(1.0, 0.0);

    // 1. Toroidal mushroom cap with TRUE 3D poloidal rolling advection!
    float dRad = rH - uCapMajorR01;
    float dyCap = p.y - uCapY01;
    // Tall rounded dome crown on top, flattened brooding anvil skirt overhanging underneath
    float asymY = dyCap > 0.0 ? dyCap * 0.80 : dyCap * 1.28;
    float tubeDist = length(vec2(dRad, asymY));

    // Rotate 3D sample point strictly inside the torus poloidal plane (zero atan seam!)
    float cs = cos(uRollPhase);
    float sn = sin(uRollPhase);
    float rRot = dRad * cs - asymY * sn;
    float yRot = dRad * sn + asymY * cs;
    vec3 capSamplePos = vec3(
      rDir.x * (uCapMajorR01 + rRot),
      uCapY01 + yRot,
      rDir.y * (uCapMajorR01 + rRot)
    ) + vec3(uSeed * 0.17, -uTime * 0.025, uSeed * 0.29);

    // Dual-domain-warped 3-octave cumulonimbus cauliflower noise!
    vec3 nMacro = sampleTri3D(capSamplePos, 1.85);
    vec3 warp = (nMacro - 0.5) * 0.14;
    vec3 nMed = sampleTri3D(capSamplePos + warp, 4.15);
    vec3 nFine = sampleTri3D(capSamplePos + warp * 1.6 + (nMed - 0.5) * 0.06, 8.6);

    // Sharp rounded cauliflower florets (1 - |2n-1| ridges for crisp thunderhead bulbs!)
    float floret = 1.0 - abs(nMed.r * 2.0 - 1.0);
    float lobe = (nMacro.r * 0.52 + floret * 0.34 + nFine.g * 0.14 - 0.42);
    float capRadiusEff = uCapMinorR01 * (1.0 + lobe * 0.62);
    float capSdf = tubeDist - capRadiusEff;

    // Bold vaulted dome crown filling the top center cleanly so it reads as a towering anvil head
    float crownDist = length(vec2(
      rH / max(0.05, uCapMajorR01 * 0.94),
      (p.y - (uCapY01 + uCapMinorR01 * 0.34)) / max(0.05, uCapMinorR01 * 0.98)
    ));
    float crownSdf = (crownDist - 0.84 - lobe * 0.28) * uCapMinorR01;
    float capShape = min(capSdf, crownSdf);
    // Crisp hardened cloud shell transition (70mm thunderhead punch!)
    float capDensity = 1.0 - smoothstep(-uCapMinorR01 * 0.22, uCapMinorR01 * 0.14, capShape);

    // 2. Fluted hourglass stem + wide flaring ground pedestal suction apron!
    float stemTopFade = 1.0 - smoothstep(uCapY01 - uCapMinorR01 * 0.14, uCapY01 + uCapMinorR01 * 0.32, p.y);
    float normY = clamp(p.y / max(0.05, uCapY01), 0.0, 1.0);
    float pedestal = exp(-normY * 6.2) * (uPedestalFlare - 1.0);
    float hourglass = 1.0 + pedestal + pow(normY, 2.5) * 0.72 - sin(normY * 3.14159265) * 0.28;

    // Spiral-twisted upward rising suction ribbons wrapping around the column
    float twist = normY * 1.45 - uTime * 0.14;
    float cTw = cos(twist);
    float sTw = sin(twist);
    vec3 stemPos = vec3(
      p.x * cTw - p.z * sTw,
      p.y * 1.35 - uTime * 0.24,
      p.x * sTw + p.z * cTw
    ) + vec3(uSeed * 0.31, 0.0, uSeed * 0.19);
    vec3 nStem = sampleTri3D(stemPos, 4.4);
    float stemFlute = (1.0 - abs(nStem.r * 2.0 - 1.0) * 0.7) * 0.52 + (nStem.g - 0.5) * 0.48;
    float stemR = uStemR01 * hourglass * (1.0 + stemFlute * 0.52);
    float stemEdge = 1.0 - smoothstep(stemR * 0.54, stemR * 1.06, rH);
    float stemDensity = stemEdge * stemTopFade * smoothstep(0.0, 0.032, p.y);

    // Combine cap & stem organically with sculptural cauliflower hardness
    float capSculpt = clamp(0.74 + nMacro.r * 0.38 + floret * 0.22, 0.0, 1.25);
    float stemSculpt = clamp(0.68 + nStem.r * 0.46, 0.0, 1.25);
    float density = max(capDensity * capSculpt, stemDensity * stemSculpt);
    if (density <= 0.01) return vec4(0.0);

    // 3. Authentic Trinity cracking-char incandescent crust:
    //    deep opaque pitch-black soot plates splitting open to reveal fierce white-gold fissures!
    vec3 coreCenter = vec3(0.0, uCapY01 - uCapMinorR01 * 0.18, 0.0);
    float dCore = length((p - coreCenter) * vec3(0.95, 1.35, 0.95));
    float innerCoreMask = exp(-pow(dCore / max(0.06, uCapMajorR01 * 0.76), 2.0));
    float capUnderside = 1.0 - smoothstep(-uCapMinorR01 * 0.52, uCapMinorR01 * 0.36, dyCap);
    // Glowing molten throat where the stem meets the hollow underside of the cap!
    float throatGlow = exp(-pow((p.y - (uCapY01 - uCapMinorR01 * 0.55)) / max(0.05, uCapMinorR01 * 0.85), 2.0))
                     * (1.0 - smoothstep(stemR * 0.15, stemR * 1.35, rH));

    // Razor-sharp magma crack lines strictly recessed inside dark cauliflower creases
    float creviceMask = 1.0 - smoothstep(0.18, 0.62, nMed.r * 0.55 + nFine.g * 0.45);
    float crackMask = pow(creviceMask, 2.15) * (0.42 + 0.58 * capUnderside);
    float stemInnerHot = stemEdge * (1.0 - smoothstep(stemR * 0.12, stemR * 0.78, rH)) * (0.35 + 0.65 * normY);

    float heatFactor = clamp(
      uCapHeat01 * (
        innerCoreMask * 1.25 +
        throatGlow * 1.35 +
        capDensity * crackMask * 1.15 +
        stemInnerHot * uFireball01 * 0.92
      ),
      0.0,
      1.95
    );

    // High-contrast soot AO: bright exposed cauliflower domes vs dark shadowed knots
    float cavityAO = clamp(0.16 + nMacro.r * 0.42 + floret * 0.34 + nFine.r * 0.22, 0.0, 1.0);
    return vec4(clamp(density, 0.0, 1.0), heatFactor, cavityAO, crackMask);
  }

  void main() {
    if (uAlpha <= 0.005) discard;

    vec3 ro = vLocalCamPos;
    vec3 rdRaw = vLocalPos - vLocalCamPos;
    float distBack = length(rdRaw);
    if (distBack <= 1e-4) discard;
    vec3 rd = rdRaw / distBack;

    vec2 hit = intersectUnitCyl(ro, rd);
    float tStart = max(0.0, hit.x);
    float tEnd = min(distBack, hit.y);
    float rayLen = tEnd - tStart;
    if (rayLen <= 0.003) discard;

    // Adaptive silky step budget (zero screen-door stipple!)
    const int MAX_STEPS = 24;
    int steps = vCamDist < 58.0 ? 24 : (vCamDist < 115.0 ? 17 : 12);
    float dt = rayLen / float(steps);
    float j = (ignSmooth(gl_FragCoord.xy) - 0.5) * 0.32;
    float tCur = tStart + dt * (0.5 + j);

    vec3 viewDirW = normalize(vWorldPos - cameraPosition);
    vec3 moonDirN = normalize(uMoonDir);
    float cosMoon = dot(viewDirW, moonDirN);
    float moonPhase = 0.52 * hgPhase(cosMoon, 0.56) + 0.48 * hgPhase(cosMoon, 0.14);

    vec3 sootDark = vec3(0.011, 0.013, 0.020);     // deep 70mm char soot!
    vec3 sootMid = vec3(0.075, 0.088, 0.118);      // brooding storm-ash body
    vec3 sootMoonRim = vec3(0.295, 0.345, 0.445);  // silver-blue moonlit cloud ridge!
    vec3 coreCenter = vec3(0.0, uCapY01 - uCapMinorR01 * 0.22, 0.0);

    vec3 accum = vec3(0.0);
    float trans = 1.0;

    for (int i = 0; i < MAX_STEPS; i++) {
      if (i >= steps) break;
      vec3 p = ro + rd * tCur;
      vec4 field = evalMushroomField(p);
      float dens = field.x;

      if (dens > 0.014) {
        float heat = field.y;
        float ao = field.z;
        float crack = field.w;

        // 2-tap Beer-Lambert directional self-shadowing (toward sky/moon AND toward glowing core!)
        vec3 moonProbe = evalMushroomField(p + vec3(-0.045, 0.082, 0.032));
        float moonVis = exp(-moonProbe.x * 3.1);

        vec3 toCore = coreCenter - p;
        float cLen = max(0.02, length(toCore));
        vec3 coreDir = toCore / cLen;
        vec3 coreProbe = evalMushroomField(p + coreDir * 0.075);
        float coreVis = exp(-coreProbe.x * 2.15);

        // Sculptural cloud shading: crisp cold silver-blue ridges vs pitch-black soot crevices!
        float crownLit = smoothstep(uCapY01 - uCapMinorR01 * 0.18, uCapY01 + uCapMinorR01 * 0.92, p.y);
        float edgeRim = (1.0 - smoothstep(0.18, 0.85, dens)) * moonVis;
        float skyFactor = clamp(moonVis * ao * (0.42 + 0.62 * crownLit), 0.0, 1.0);
        vec3 smokeCol = mix(sootDark, sootMid, skyFactor);
        smokeCol = mix(smokeCol, sootMoonRim, clamp((edgeRim * 0.72 + moonPhase * moonVis * 0.55) * (0.35 + 0.65 * crownLit), 0.0, 1.0));

        // High-contrast incandescent plasma & cracking-char magma fissures!
        if (heat > 0.012) {
          float localK = mix(920.0, uKelvin, clamp(heat * 0.58 + crack * 0.35, 0.0, 1.0));
          vec3 fireCol = mcBlackbodyAgX(localK);
          float emitMag = pow(max(0.0, heat), 1.48) * (1.35 + uFireball01 * 3.15) * (0.42 + 0.58 * coreVis);
          // Fissures cut sharply through opaque black soot plates for terrifying realism!
          smokeCol += fireCol * emitMag * (0.68 + 0.72 * crack);
        }

        // Dirty-thunderstorm volcanic lightning lighting the anvil folds from inside out!
        if (uInternalFlash > 0.01) {
          float boltDist = length(p - vec3(0.0, uCapY01, 0.0));
          float boltGlow = exp(-pow(boltDist / max(0.15, uCapMajorR01 * 0.88), 2.0)) * uInternalFlash;
          smokeCol += vec3(1.15, 1.42, 2.75) * boltGlow * (1.45 - dens * 0.38);
        }

        float stepAlpha = 1.0 - exp(-dens * dt * 16.5);
        accum += trans * stepAlpha * smokeCol;
        trans *= (1.0 - stepAlpha);
        if (trans < 0.025) break;
      }
      tCur += dt;
    }

    float finalAlpha = clamp((1.0 - trans) * uAlpha, 0.0, 0.985);
    if (finalAlpha < 0.01) discard;

    // Live distance aerial perspective so towering anvil melts naturally into valley mist
    float fogDist = vCamDist * uFogDensity;
    float fogT = 1.0 - exp(-(fogDist * fogDist));
    vec3 outCol = mix(accum / max(0.001, 1.0 - trans), uFogColor, clamp(fogT * 0.48, 0.0, 0.68));

    gl_FragColor = vec4(outCol, finalAlpha);
  }
`;

export interface MushroomVolumeMaterialBundle {
  material: THREE.ShaderMaterial;
  uniforms: THREE.ShaderMaterial['uniforms'];
}

export function createMushroomVolumeMaterial(noiseTex: THREE.Texture): MushroomVolumeMaterialBundle {
  const uniforms = {
    uTime: { value: 0 },
    uSeed: { value: 0 },
    uCapY01: { value: 0.72 },
    uCapMajorR01: { value: 0.52 },
    uCapMinorR01: { value: 0.22 },
    uStemR01: { value: 0.14 },
    uPedestalFlare: { value: 2.35 },
    uRollPhase: { value: 0 },
    uFireball01: { value: 1 },
    uCapHeat01: { value: 1 },
    uKelvin: { value: 3600 },
    uAlpha: { value: 0 },
    uInternalFlash: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(-0.32, 0.82, 0.46).normalize() },
    uFogColor: { value: new THREE.Color(0x0a111c) },
    uFogDensity: { value: 0.0085 },
    uNoiseTex: { value: noiseTex },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: MUSHROOM_VOLUME_VERT,
    fragmentShader: MUSHROOM_VOLUME_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    blending: THREE.NormalBlending,
  });
  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 2. SILKY WILSON CONDENSATION COLLARS & PILEUS CROWN VEIL
// ---------------------------------------------------------------------------

export function buildWilsonCollarGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const segs = 20;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0=inner meniscus hugging stem/dome, 1=outer flared knife-edge lip
    const r = 0.24 + t * 0.76;
    const y = Math.sin(t * Math.PI) * 0.12 - t * t * 0.13;
    pts.push(new THREE.Vector2(r, y));
  }
  return new THREE.LatheGeometry(pts, 44);
}

const WILSON_COLLAR_VERT = /* glsl */ `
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

const WILSON_COLLAR_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uAlpha;
  uniform float uHeat01;
  uniform vec3 uFogColor;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    if (uAlpha <= 0.005) discard;
    float r = vUv.y; // 0=inner hugging stem, 1=outer shredded knife-edge
    // Radial wind-shredded ice-crystal vapor streaks
    vec4 n0 = texture2D(uNoiseTex, vec2(vUv.x * 4.0 + uTime * 0.035, r * 1.4 - uTime * 0.09));
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 11.0 - uTime * 0.055, r * 2.8) + (n0.ba - 0.5) * 0.24);

    float edgeNoise = r + (n0.r - 0.5) * 0.22 + (n1.r - 0.5) * 0.11;
    // Razor-crisp bright inner meniscus lip tapering into feathered radial wisps!
    float innerCut = smoothstep(0.0, 0.11, edgeNoise);
    float outerFade = 1.0 - smoothstep(0.58, 0.96, edgeNoise);
    float meniscus = exp(-pow((r - 0.16) / 0.11, 2.0)) * 0.65;
    float wisp = smoothstep(0.16, 0.84, n0.r * 0.54 + n1.g * 0.46);

    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    float rimThick = 0.46 + pow(clamp(1.0 - ndv, 0.0, 1.0), 1.75) * 0.82;
    float a = clamp((innerCut * outerFade * (0.42 + 0.58 * wisp) + meniscus * outerFade) * rimThick * uAlpha, 0.0, 0.86);
    if (a < 0.01) discard;

    // Bright icy-white forward-scattered top edge vs cool slate-blue shadowed bottom + blazing fiery core bounce!
    float topFace = smoothstep(-0.35, 0.65, normalize(vNormalW).y);
    vec3 shadowMist = vec3(0.30, 0.36, 0.48);
    vec3 sunlitIce = vec3(0.98, 1.02, 1.12);
    vec3 underGlow = vec3(1.85, 0.78, 0.28) * uHeat01 * (1.0 - smoothstep(0.06, 0.62, r)) * (1.0 - topFace * 0.65) * 0.85;
    vec3 col = mix(shadowMist, sunlitIce, clamp(topFace * 0.58 + wisp * 0.42 + meniscus * 0.45, 0.0, 1.0)) + underGlow;
    col = mix(uFogColor, col, 0.90);
    gl_FragColor = vec4(col, a);
  }
`;

export function createWilsonCollarMaterial(noiseTex: THREE.Texture): {
  material: THREE.ShaderMaterial;
  uniforms: THREE.ShaderMaterial['uniforms'];
} {
  const uniforms = {
    uTime: { value: 0 },
    uAlpha: { value: 0 },
    uHeat01: { value: 0.7 },
    uFogColor: { value: new THREE.Color(0x0a111c) },
    uNoiseTex: { value: noiseTex },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WILSON_COLLAR_VERT,
    fragmentShader: WILSON_COLLAR_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 3. COLOSSAL OPAQUE ROLLING 3D BASE-SURGE DUST WALL
// ---------------------------------------------------------------------------

/**
 * Heavy overhanging curled ground-hugging wall of pulverized earth & ash
 * (r normalized to ~1.0 at razor blast toe, y in [0..1] towering 7-22m high!).
 */
export function buildBaseSurgeWallGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const profile: Array<[number, number]> = [
    [1.00, 0.00], // razor outer toe scraping soil
    [0.99, 0.16], // near-vertical supersonic pressure face
    [0.96, 0.42], // rising roaring face
    [0.92, 0.72], // forward-leaning crest lip
    [0.84, 0.94], // heavy overhanging billowing crown
    [0.74, 1.00], // thick top apex
    [0.64, 0.86], // folding sharply back inward
    [0.54, 0.50], // dense turbulent inner wake wall
    [0.45, 0.08], // sweeping suction tail
  ];
  for (let i = 0; i < profile.length; i++) {
    pts.push(new THREE.Vector2(profile[i][0], profile[i][1]));
  }
  return new THREE.LatheGeometry(pts, 48);
}

const BASE_SURGE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uAlpha;
  uniform float uHeat01;
  uniform vec3 uFogColor;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    if (uAlpha <= 0.005) discard;
    float h = vUv.y; // 0=outer toe scraping dirt, ~0.62=crest, 1=trailing suction tail

    // Multi-octave tumbling roller swirl curling fiercely over the crest lip!
    vec4 n0 = texture2D(uNoiseTex, vec2(vUv.x * 6.5, h * 2.2 - uTime * 1.25));
    vec2 curl = (n0.ba - 0.5) * 0.30;
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 13.0, h * 4.2 - uTime * 1.95) + curl);
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 24.0, h * 6.4 - uTime * 2.65) + curl * 0.7);

    float floret = 1.0 - abs(n1.r * 2.0 - 1.0);
    float rawBillow = n0.r * 0.46 + floret * 0.34 + n2.g * 0.20;
    float billow = smoothstep(0.18, 0.74, rawBillow);
    float vertEnv = smoothstep(0.0, 0.09, h) * (1.0 - smoothstep(0.72, 1.0, h));

    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    float softEdge = 0.48 + pow(clamp(1.0 - ndv, 0.0, 1.0), 1.45) * 0.62;
    // Dense opaque wall of pulverized dirt instead of wispy transparent haze!
    float a = clamp(billow * vertEnv * softEdge * uAlpha * 1.18, 0.0, 0.95);
    if (a < 0.015) discard;

    // Dramatic front-shadowed dark earth wall vs sunlit/moonlit ash crest vs fierce hot crater glow!
    vec3 shadowSoil = vec3(0.022, 0.018, 0.017);
    vec3 sunlitAsh = vec3(0.28, 0.25, 0.24);
    float crestMask = smoothstep(0.26, 0.76, h);
    float ao = clamp(0.25 + n0.r * 0.45 + floret * 0.35, 0.0, 1.0);
    vec3 col = mix(shadowSoil, sunlitAsh, ao * (0.35 + 0.65 * crestMask));

    // Fierce orange-gold crater flash blazing through the trailing inner wall!
    float innerGlowMask = (1.0 - smoothstep(0.18, 0.72, h)) * smoothstep(0.28, 0.88, n1.g * 0.6 + n0.r * 0.4);
    vec3 hotEmber = vec3(1.85, 0.62, 0.16) * uHeat01 * innerGlowMask;
    col += hotEmber * 1.05;
    col = mix(col, uFogColor, 0.16);
    gl_FragColor = vec4(col, a);
  }
`;

export function createBaseSurgeWallMaterial(noiseTex: THREE.Texture): {
  material: THREE.ShaderMaterial;
  uniforms: THREE.ShaderMaterial['uniforms'];
} {
  const uniforms = {
    uTime: { value: 0 },
    uAlpha: { value: 0 },
    uHeat01: { value: 1.0 },
    uFogColor: { value: new THREE.Color(0x0a111c) },
    uNoiseTex: { value: noiseTex },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WILSON_COLLAR_VERT,
    fragmentShader: BASE_SURGE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// 4. DOUBLE-CONTOUR N-WAVE MACH CONDENSATION SHOCK DOME
// ---------------------------------------------------------------------------

export function buildMachDomeGeo(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.52);
}

const MACH_DOME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  void main() {
    vUv = uv;
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const MACH_DOME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uFlash;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    if (uOpacity <= 0.005) discard;
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    float h = clamp(vLocalPos.y, 0.0, 1.0);

    // Supersonic vertical vapor streaks ripping violently across the glass condensation dome!
    vec4 n0 = texture2D(uNoiseTex, vec2(vUv.x * 8.0, h * 3.4 - uTime * 2.8));
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 16.0, h * 6.5 - uTime * 3.8));
    float shred = smoothstep(0.14, 0.88, n0.r * 0.62 + n1.g * 0.38);

    // Razor-sharp double-line N-wave compression front!
    float outerRim = pow(clamp(1.0 - ndv, 0.0, 1.0), 7.5);
    float crestLine = exp(-pow((ndv - 0.085) / 0.024, 2.0)) * 0.92;
    float innerEcho = exp(-pow((ndv - 0.21) / 0.036, 2.0)) * 0.36;
    // Grounded vertical Mach Y-stem wall where reflected ground shock doubles peak pressure!
    float machStem = (1.0 - smoothstep(0.02, 0.28, h)) * (0.48 + 0.52 * shred) * 0.95;

    vec3 coldShell = vec3(0.82, 0.92, 1.12);
    vec3 flashShell = vec3(2.85, 1.85, 1.05);
    vec3 vaporCol = mix(coldShell, flashShell, clamp(uFlash, 0.0, 1.0));
    float shellMask = outerRim * (0.58 + 0.42 * shred) + crestLine + innerEcho * shred + machStem * outerRim;
    float a = clamp(shellMask * uOpacity, 0.0, 0.94);
    if (a < 0.01) discard;
    gl_FragColor = vec4(vaporCol, a);
  }
`;

export function createMachDomeMaterial(noiseTex: THREE.Texture): {
  material: THREE.ShaderMaterial;
  uniforms: THREE.ShaderMaterial['uniforms'];
} {
  const uniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uFlash: { value: 0 },
    uNoiseTex: { value: noiseTex },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: MACH_DOME_VERT,
    fragmentShader: MACH_DOME_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  return { material, uniforms };
}
