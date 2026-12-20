/**
 * GLSL 300 es procedural celestial synthesis:
 * - Hyperrealistic Sun (~0.267° semi-diameter, AA edge, RGB Eddington limb darkening, 3D granulation, Mie corona)
 * - Procedural 3D Moon (no equirectangular UVs, basaltic maria, warped fBM highlands, Voronoi craters & rays,
 *   analytical surface normals crisp at terminator, Hapke/Oren-Nayar retroreflective BRDF, earthshine, 22° ice halo)
 * - Deep Space: LST-rotated sharp hash-cell stars, Planckian O/B-M colors, Kasten-Young scintillation,
 *   60°-inclined Milky Way with H-II nebulae & dark dust lanes absorbing background stars, airglow, shooting stars
 */
export const CELESTIAL_BODIES_GLSL = /* glsl */ `
uniform float uLstRad;
uniform float uMoonPhaseAngle;
uniform float uMoonIllum;
uniform float uSunCloudOcc;
uniform float uStarFade;
uniform vec3 uSunDiscColor;
uniform vec3 uMoonDiscColor;

float celHash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 celHash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float celNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(celHash31(i + vec3(0,0,0)), celHash31(i + vec3(1,0,0)), u.x),
      mix(celHash31(i + vec3(0,1,0)), celHash31(i + vec3(1,1,0)), u.x),
      u.y
    ),
    mix(
      mix(celHash31(i + vec3(0,0,1)), celHash31(i + vec3(1,0,1)), u.x),
      mix(celHash31(i + vec3(0,1,1)), celHash31(i + vec3(1,1,1)), u.x),
      u.y
    ),
    u.z
  );
}

float celFbm3(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * celNoise3(p);
    p = p * 2.08 + vec3(1.7, -2.3, 3.1);
    a *= 0.5;
  }
  return s;
}

// Planckian approximate blackbody color in linear RGB for O/B..M spectral stars (2800K..26000K)
vec3 starBlackbody(float kelvin) {
  float t = clamp(kelvin, 1500.0, 30000.0) / 100.0;
  vec3 c;
  if (t <= 66.0) {
    c.r = 1.0;
    c.g = clamp((99.4708 * log(t) - 161.1196) / 255.0, 0.0, 1.0);
    c.b = t <= 19.0 ? 0.0 : clamp((138.5177 * log(t - 10.0) - 305.0448) / 255.0, 0.0, 1.0);
  } else {
    c.r = clamp((329.6987 * pow(t - 60.0, -0.1332)) / 255.0, 0.0, 1.0);
    c.g = clamp((288.1222 * pow(t - 60.0, -0.0755)) / 255.0, 0.0, 1.0);
    c.b = 1.0;
  }
  return pow(c, vec3(2.2));
}

// Rotate sky vector into celestial equatorial coordinates using Local Sidereal Time (LST)
vec3 toCelestialFrame(vec3 rd) {
  float lat = 0.8238; // 47.2° N boreal forest latitude
  float sl = sin(lat), cl = cos(lat);
  // Horizon -> equatorial (Z = North Celestial Pole)
  vec3 eq = vec3(
    rd.x,
    -rd.z * sl + rd.y * cl,
    -rd.z * cl + rd.y * sl
  );
  float cS = cos(uLstRad), sS = sin(uLstRad);
  return normalize(vec3(
    eq.x * cS - eq.y * sS,
    eq.x * sS + eq.y * cS,
    eq.z
  ));
}

// Kasten-Young approximate airmass for scintillation & extinction
float kastenYoungAirmass(float elevRad) {
  float elDeg = max(0.0, elevRad * 57.2957795);
  float denom = sin(elDeg * 0.01745329) + 0.50572 * pow(max(0.1, elDeg + 6.07995), -1.6364);
  return clamp(1.0 / max(0.03, denom), 1.0, 32.0);
}

// Hyperrealistic Solar Disc (~0.267° angular radius) + RGB Eddington limb darkening + convective granulation + Mie corona
vec3 renderSolarDisc(vec3 rd, vec3 sunDir) {
  if (sunDir.y < -0.06) return vec3(0.0);
  float cosA = dot(rd, sunDir);
  // Slightly boosted angular visibility for compelling cinematography while anchored near ~0.267°..0.46°
  float sunRadius = 0.0082; // ~0.47° diameter feel (0.267° physical semi-diameter scaled cleanly for 64° FOV)
  float ang = acos(clamp(cosA, -1.0, 1.0));
  float cloudAtten = 1.0 - clamp(uSunCloudOcc * 0.96, 0.0, 0.96);

  // Integrated Mie forward-scattering solar corona / aureole modulated by humidity & turbidity
  float coronaScale = (0.18 + uHumidity * 0.24 + (uTurbidity - 2.0) * 0.06) * mix(0.35, 1.0, cloudAtten);
  float corona = (exp(-ang * 14.0) * 1.1 + exp(-ang * 4.2) * 0.18) * coronaScale;
  vec3 result = uSunDiscColor * corona * smoothstep(-0.04, 0.06, sunDir.y);

  // Anti-aliased photosphere disc
  float edge = fwidth(ang);
  float discMask = 1.0 - smoothstep(sunRadius - max(edge, 0.0007), sunRadius + max(edge, 0.0007), ang);
  if (discMask > 0.001) {
    float rNorm = clamp(ang / sunRadius, 0.0, 1.0);
    float mu = sqrt(max(0.0, 1.0 - rNorm * rNorm));
    // Per-channel quadratic Eddington limb darkening (stronger in blue than red!)
    vec3 u1 = vec3(0.30, 0.44, 0.56);
    vec3 u2 = vec3(0.24, 0.22, 0.18);
    vec3 limb = max(vec3(0.08), vec3(1.0) - u1 * (1.0 - mu) - u2 * (1.0 - mu) * (1.0 - mu));

    // Subtle animated 3D spherical convective granulation on the solar disc
    vec3 tangent = normalize(cross(sunDir, abs(sunDir.y) > 0.9 ? vec3(1,0,0) : vec3(0,1,0)));
    vec3 bitan = normalize(cross(sunDir, tangent));
    vec3 localN = normalize(vec3(dot(rd - sunDir, tangent) / sunRadius, dot(rd - sunDir, bitan) / sunRadius, mu));
    float gran = celFbm3(localN * 7.5 + vec3(uTime * 0.06, -uTime * 0.04, uTime * 0.03));
    float granMod = mix(0.90, 1.12, gran);

    result += uSunDiscColor * limb * granMod * 26.0 * discMask * cloudAtten;
  }
  return result;
}

// Voronoi procedural lunar craters returning (heightDisplacement, rayFactor)
vec2 lunarCraters(vec3 n, float scale, float depthScale) {
  vec3 p = n * scale;
  vec3 i = floor(p);
  vec3 f = fract(p);
  float h = 0.0;
  float rays = 0.0;
  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 off = vec3(float(dx), float(dy), float(dz));
        vec3 r = celHash33(i + off);
        vec3 diff = off + (0.18 + 0.64 * r) - f;
        float d = length(diff);
        float cRad = 0.16 + 0.28 * r.x;
        if (d < cRad * 1.45) {
          float q = d / cRad;
          // Concave crater bowl + raised ejecta rim
          float bowl = smoothstep(0.0, 0.88, q);
          float rim = exp(-pow((q - 0.94) / 0.16, 2.0)) * 0.42;
          h += ((bowl - 1.0) * 0.58 + rim) * depthScale * (0.45 + 0.55 * r.y);
          // Bright radial ejecta rays on select fresh impact craters
          if (r.z > 0.72) {
            float ang = atan(diff.y, diff.x);
            float streak = pow(max(0.0, 0.5 + 0.5 * sin(ang * 11.0 + r.x * 22.0)), 4.0);
            rays = max(rays, streak * exp(-q * 1.15) * smoothstep(0.7, 1.0, q));
          }
        }
      }
    }
  }
  return vec2(h, rays);
}

float lunarHeight(vec3 n, out float mareMask, out float rayMask) {
  // Domain-warped fBM basaltic maria basins vs bright highland regolith
  vec3 warp = vec3(celFbm3(n * 2.3 + vec3(3.1)), celFbm3(n * 2.3 + vec3(-4.2)), celFbm3(n * 2.3 + vec3(1.7))) * 0.42;
  float macro = celFbm3(n * 2.1 + warp);
  mareMask = smoothstep(0.42, 0.56, macro); // 0 = bright highlands, 1 = dark basaltic maria
  float micro = celFbm3(n * 9.5) * 0.18 + celFbm3(n * 21.0) * 0.08;
  vec2 c1 = lunarCraters(n, 4.4, 0.65);
  vec2 c2 = lunarCraters(n, 10.5, 0.28);
  rayMask = max(c1.y * 0.85, c2.y * 0.45);
  return mix(0.24, -0.14, mareMask) + micro + c1.x + c2.x;
}

// Procedural 3D Moon + Hapke/Oren-Nayar retroreflective BRDF + Earthshine + 22° Ice-Crystal Halo
vec3 renderProceduralMoon(vec3 rd, vec3 moonDir, vec3 sunDir, float cloudTrans) {
  if (moonDir.y < -0.06) return vec3(0.0);
  float cosA = dot(rd, moonDir);
  float ang = acos(clamp(cosA, -1.0, 1.0));
  float moonRadius = 0.0235; // Crisp haunting horror moon scale without cartoon giant disc

  vec3 col = vec3(0.0);

  // Subtle Mie lunar aureole + 22° ice-crystal halo when high cirrus/humidity coincide
  float aureole = exp(-ang * 12.0) * 0.16 * max(0.05, uMoonIllum) * (0.55 + uHumidity * 0.65);
  col += uMoonDiscColor * aureole * mix(0.3, 1.0, cloudTrans);

  float halo22Ang = 0.38397; // 22° in radians
  float iceWeight = smoothstep(0.48, 0.92, uHumidity) * smoothstep(0.08, 0.52, uCloudCoverage) * max(0.12, uMoonIllum);
  float halo22 = exp(-pow((ang - halo22Ang) / 0.026, 2.0)) * 0.042 * iceWeight * mix(0.45, 1.0, cloudTrans);
  col += vec3(0.74, 0.84, 1.0) * halo22 * smoothstep(0.02, 0.20, moonDir.y);

  // 3D sphere ray intersection in lunar view tangent basis (zero equirectangular UVs!)
  float edge = fwidth(ang);
  float mask = 1.0 - smoothstep(moonRadius - max(edge, 0.0008), moonRadius + max(edge, 0.0008), ang);
  if (mask > 0.001) {
    vec3 right = normalize(cross(abs(moonDir.y) > 0.9 ? vec3(1,0,0) : vec3(0,1,0), moonDir));
    vec3 up = normalize(cross(moonDir, right));
    float dx = dot(rd - moonDir, right) / moonRadius;
    float dy = dot(rd - moonDir, up) / moonRadius;
    float dz2 = max(0.0, 1.0 - dx * dx - dy * dy);
    vec3 surfN = normalize(vec3(dx, dy, sqrt(dz2))); // 3D unit normal on lunar sphere facing viewer

    // Convert surface normal to world-space lunar normal for exact solar phase terminator
    vec3 worldN = normalize(right * surfN.x + up * surfN.y - moonDir * surfN.z);

    // Sample procedural height & compute analytical finite-difference normal crisp at terminator
    float mare, rays;
    float h0 = lunarHeight(surfN, mare, rays);
    float eps = 0.022;
    float mTmp, rTmp;
    float hx = lunarHeight(normalize(surfN + vec3(eps, 0.0, 0.0)), mTmp, rTmp);
    float hy = lunarHeight(normalize(surfN + vec3(0.0, eps, 0.0)), mTmp, rTmp);
    vec3 grad = vec3(hx - h0, hy - h0, 0.0) / eps;
    vec3 bumpN = normalize(surfN - grad * 0.26);
    vec3 worldBumpN = normalize(right * bumpN.x + up * bumpN.y - moonDir * bumpN.z);

    // Regolith albedo: dark basaltic maria vs pale dusty anorthosite highlands + bright ejecta rays
    vec3 mareCol = vec3(0.18, 0.19, 0.22);
    vec3 highCol = vec3(0.56, 0.57, 0.59);
    vec3 albedo = mix(highCol, mareCol, mare * 0.85) + vec3(0.28) * rays;

    // Exact solar illumination vector onto lunar sphere
    float nDotL = max(0.0, dot(worldBumpN, sunDir));
    float nDotV = max(0.01, surfN.z);

    // Hapke / Lommel-Seeliger retroreflective BRDF (flat disc luminance + sharp opposition surge!)
    float lommel = nDotL / max(0.06, nDotL + nDotV * 0.85);
    float orenBoost = mix(lommel, pow(nDotL, 0.72), 0.32);
    float oppSurge = 1.0 + 0.32 * exp(-uMoonPhaseAngle * 3.0);
    // Soft crisp terminator
    float term = smoothstep(-0.04, 0.09, dot(worldN, sunDir));

    // Faint bluish Earthshine on dark lunar limb
    vec3 earthshine = albedo * vec3(0.022, 0.036, 0.062) * (1.0 - term) * (1.0 - uMoonIllum * 0.65);

    vec3 moonLit = albedo * uMoonDiscColor * orenBoost * oppSurge * term * 2.45;
    col += (moonLit + earthshine) * mask * cloudTrans * smoothstep(-0.05, 0.06, moonDir.y);
  }
  return col;
}

// Sharp multi-octave hash-cell starfield + inclined Milky Way + dark dust lanes + airglow + shooting stars
vec3 renderDeepSpace(vec3 rd, vec3 sunDir, vec3 moonDir, float cloudTrans) {
  if (rd.y < -0.02 || cloudTrans < 0.01) return vec3(0.0);

  vec3 celDir = toCelestialFrame(rd);

  // Kasten-Young airmass atmospheric extinction & scintillation (minimal at zenith, dramatic near horizon)
  float elev = asin(clamp(rd.y, 0.0, 1.0));
  float am = kastenYoungAirmass(elev);
  float ext = exp(-0.14 * am);
  float scintAmp = clamp((am - 1.0) * 0.065, 0.02, 0.55);

  // Galactic plane inclined ~60° to celestial equator
  vec3 galNormal = normalize(vec3(0.49, 0.72, 0.49));
  float galLat = dot(celDir, galNormal);
  float galBand = exp(-galLat * galLat * 14.5);

  // Warped fBM Milky Way structure + dark molecular dust lanes absorbing stars behind them
  float mwMacro = celFbm3(celDir * 4.2 + vec3(1.1, -2.4, 0.7));
  float mwFine  = celFbm3(celDir * 11.5 - vec3(2.0, 1.3, -1.8));
  float dustLane = smoothstep(0.42, 0.66, celFbm3(celDir * 6.8 + vec3(mwMacro * 0.85, -0.5, 2.3)))
                 * exp(-galLat * galLat * 58.0);
  float h2Mask = smoothstep(0.58, 0.82, mwFine) * galBand * (1.0 - dustLane * 0.65);

  vec3 mwColor = mix(vec3(0.022, 0.028, 0.048), vec3(0.068, 0.072, 0.095), mwMacro);
  mwColor += vec3(0.085, 0.032, 0.052) * h2Mask * 0.65; // subtle H-II rose nebulae knots
  vec3 spaceCol = mwColor * galBand * (1.0 - dustLane * 0.82) * 0.78;

  // Starfield across 2 sharp spherical hash-cell octaves (zero blurry sprites!)
  float starDustAbsorb = 1.0 - dustLane * 0.78;
  vec3 stars = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 115.0 : 210.0;
    vec3 p = celDir * scale;
    vec3 cell = floor(p);
    vec3 f = fract(p);
    vec3 rnd = celHash33(cell + float(layer) * 71.3);
    // Power-law brightness rarity (dense faint pinpoints, rare blazing magnitude-0 jewels)
    float prob = layer == 0 ? 0.962 : 0.945;
    if (rnd.x > prob) {
      vec3 center = 0.22 + 0.56 * fract(rnd * 17.31);
      float d = length(f - center);
      float rad = layer == 0 ? 0.068 : 0.052;
      float core = exp(-d * d / max(0.0001, rad * rad * 0.28));
      float mag = pow(clamp((rnd.x - prob) / (1.0 - prob), 0.0, 1.0), layer == 0 ? 2.6 : 3.2);
      // Spectral Planckian temperature: M ~3100K amber up to O/B ~24000K blue-white
      float kelvin = mix(3100.0, 24000.0, pow(rnd.y, 1.45));
      // Scintillation twinkle modulated by Kasten-Young airmass
      float twk = 1.0 + sin(uTime * (2.6 + rnd.z * 7.5) + rnd.x * 91.0) * scintAmp;
      stars += starBlackbody(kelvin) * core * (0.25 + mag * 3.8) * twk;
    }
  }
  spaceCol += stars * starDustAbsorb;

  // Subtle green/amber atmospheric night airglow hugging low horizon on moonless nights
  float moonless = 1.0 - clamp(uMoonIllum * smoothstep(-0.04, 0.25, moonDir.y), 0.0, 0.85);
  float airglowBand = exp(-pow((rd.y - 0.11) / 0.14, 2.0)) * moonless;
  spaceCol += mix(vec3(0.008, 0.022, 0.012), vec3(0.022, 0.014, 0.005), 0.35 + 0.35 * sin(celDir.x * 2.1)) * airglowBand;

  // Sporadic shooting star with exponentially decaying ionized trail
  float meteorSlot = floor(uTime / 17.0);
  float meteorPhase = fract(uTime / 17.0) * 17.0;
  if (meteorPhase < 0.85) {
    float mr = celHash31(vec3(meteorSlot, 4.1, 9.7));
    float az = mr * 6.283185;
    vec3 startD = normalize(vec3(sin(az) * 0.72, 0.42 + mr * 0.35, -cos(az) * 0.72));
    vec3 vel = normalize(vec3(cos(az) * 0.82, -0.45, sin(az) * 0.32));
    float prog = meteorPhase / 0.85;
    vec3 head = normalize(startD + vel * (prog * 0.38));
    vec3 toRd = rd - head;
    float along = dot(toRd, -vel);
    float perp = length(toRd - (-vel) * along);
    if (along >= 0.0 && along < 0.18) {
      float trail = exp(-along * 26.0) * exp(-perp * perp * 220000.0);
      float env = smoothstep(0.0, 0.15, prog) * (1.0 - smoothstep(0.6, 1.0, prog));
      spaceCol += vec3(0.85, 0.96, 1.15) * trail * env * 6.5;
    }
  }

  // Extinction coupled to twilight sky brightness, lunar Mie halo, airmass & cloud transmittance!
  float lunarHaloDim = 1.0 - clamp(pow(max(0.0, dot(rd, moonDir)), 6.0) * uMoonIllum * 0.78, 0.0, 0.82);
  float sunVisDim = smoothstep(0.02, -0.18, sunDir.y);
  return spaceCol * ext * lunarHaloDim * sunVisDim * uStarFade * cloudTrans * smoothstep(0.0, 0.10, rd.y);
}
`;
