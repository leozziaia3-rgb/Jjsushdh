/**
 * True Depth-Aware Screen-Space Volumetric Valley Fog Pass (`VolumetricFogPass`).
 *
 * Eliminates ALL hard intersection cuts against the player character, stone pillars,
 * low stone walls, iron fence bars, cabins, hypercar, tombstones, tree trunks, and terrain!
 *
 * Next-level character interaction:
 *  - Smooth 3D noise-warped displacement envelope centered on the moving protagonist:
 *      * Keeps delicate cold ground mist curling softly around boots & swaying robe hem
 *      * Parts thick valley mist organically across torso, shoulders, and pointed hood
 *        so silhouettes stay razor legible with zero hard vertical or spherical cuts
 *      * Forms subtle directional bow-wave & shoulder vortex ridges when walking/sprinting
 *      * Drifts and heals a persistent trailing wake tunnel behind footsteps (`uWakePts[8]`)
 *      * Curls volumetric noise tangentially around the moving cloak inside the wake eddy
 *  - Exact full-resolution (1:1) scene DepthTexture from EffectComposer's readBuffer
 *    (zero extra scene render passes, zero WebGL feedback loops).
 *  - Smooth C2 vertical height taper, basin pooling, oriented cabin keep-outs, Mie
 *    moon/sun/fire/lantern forward scattering, and filmic contrast preservation.
 */

import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { CABIN_DIM, CABIN_SPECS } from '../physics';
import { getSharedNoiseTexture } from '../utils/noiseTexture';
import { MAX_FOG_WAKE_NODES, type CharacterFogSnapshot } from './characterFogWake';
import type { LocalRainLightCandidate } from './rainMath';

const MAX_FOG_LIGHTS = 8;
const HEIGHTMAP_SPAN = 720; // [-360..+360] meters
const HEIGHTMAP_HALF = HEIGHTMAP_SPAN * 0.5;
const HEIGHTMAP_MIN_Y = -10;
const HEIGHTMAP_RANGE_Y = 64; // [-10..+54] meters

export interface VolumetricFogUpdateParams {
  time: number;
  camera: THREE.PerspectiveCamera;
  fogTint: THREE.Color;
  fogDensity: number; // 0..1 from WeatherSystem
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
  characterWake?: CharacterFogSnapshot;
}

/**
 * Bakes a compact 128x128 bilinear-filterable RGBA8 heightfield covering the playable valley
 * so screen-space raymarching hugs every hill, hollow, ditch, ravine, and basin identically on
 * desktop, iOS Safari, and Android Chrome (no float-linear extension required).
 */
export function bakeTerrainHeightMap(
  groundHeightAt: (x: number, z: number) => number,
  size = 128
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let iz = 0; iz < size; iz++) {
    const wz = (iz / (size - 1)) * HEIGHTMAP_SPAN - HEIGHTMAP_HALF;
    for (let ix = 0; ix < size; ix++) {
      const wx = (ix / (size - 1)) * HEIGHTMAP_SPAN - HEIGHTMAP_HALF;
      const y = groundHeightAt(wx, wz);
      const enc = Math.max(0, Math.min(255, Math.round(((y - HEIGHTMAP_MIN_Y) / HEIGHTMAP_RANGE_Y) * 255)));
      const idx = (iz * size + ix) * 4;
      data[idx] = enc;
      data[idx + 1] = enc;
      data[idx + 2] = enc;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const VolumetricFogShader = {
  name: 'UmbraVolumetricFogPass',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uHeightMap: { value: null as THREE.Texture | null },
    uNoiseTex: { value: null as THREE.Texture | null },
    uInvViewProj: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uFogTint: { value: new THREE.Color(0x0b121c) },
    uFogDensity: { value: 0.5 },
    uRainIntensity: { value: 0.0 },
    uGustTurb: { value: 0.2 },
    uWindDir: { value: new THREE.Vector2(-0.88, -0.47) },
    uFlash: { value: 0.0 },
    uFlashPos: { value: new THREE.Vector3() },
    uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
    uFlashOn: { value: 0.0 },
    uFlashCos: { value: Math.cos(Math.PI / 5.2) },
    uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
    uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
    uActiveLightCount: { value: 0 },
    uLightPos: { value: Array.from({ length: MAX_FOG_LIGHTS }, () => new THREE.Vector4(0, -100, 0, 1)) },
    uLightCol: { value: Array.from({ length: MAX_FOG_LIGHTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uCabinCenter: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uCabinBasis: { value: Array.from({ length: 4 }, () => new THREE.Vector4(1, 0, 3.8, 3.3)) },
    // Live protagonist displacement & trailing wake tunnel
    uPlayerActive: { value: 0.0 },
    uPlayerPos: { value: new THREE.Vector3(0, -100, 0) },
    uPlayerMeta: { value: new THREE.Vector4(1.88, 0.0, 0.0, -1.0) }, // height, speed01, dirX, dirZ
    uWakeActiveCount: { value: 0 },
    uWakePts: { value: Array.from({ length: MAX_FOG_WAKE_NODES }, () => new THREE.Vector4(0, -100, 0, 0)) },
    uWakeMeta: { value: Array.from({ length: MAX_FOG_WAKE_NODES }, () => new THREE.Vector4(0.78, 0, 0, -1)) },
    uSteps: { value: 12 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;

    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform sampler2D uHeightMap;
    uniform sampler2D uNoiseTex;
    uniform mat4 uInvViewProj;
    uniform vec3 uCamPos;
    uniform float uTime;
    uniform vec3 uFogTint;
    uniform float uFogDensity;
    uniform float uRainIntensity;
    uniform float uGustTurb;
    uniform vec2 uWindDir;
    uniform float uFlash;
    uniform vec3 uFlashPos;
    uniform vec3 uFlashDir;
    uniform float uFlashOn;
    uniform float uFlashCos;
    uniform vec3 uSunDir;
    uniform vec3 uMoonDir;
    uniform int uActiveLightCount;
    uniform vec4 uLightPos[${MAX_FOG_LIGHTS}];
    uniform vec4 uLightCol[${MAX_FOG_LIGHTS}];
    uniform vec4 uCabinCenter[4];
    uniform vec4 uCabinBasis[4];
    uniform float uPlayerActive;
    uniform vec3 uPlayerPos;
    uniform vec4 uPlayerMeta;
    uniform int uWakeActiveCount;
    uniform vec4 uWakePts[${MAX_FOG_WAKE_NODES}];
    uniform vec4 uWakeMeta[${MAX_FOG_WAKE_NODES}];
    uniform int uSteps;

    varying vec2 vUv;

    float ign(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    float phaseHG(float cosTheta, float g) {
      float g2 = g * g;
      return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.08, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
    }

    float sampleGroundY(vec2 xz) {
      vec2 hUv = clamp((xz + ${HEIGHTMAP_HALF.toFixed(1)}) / ${HEIGHTMAP_SPAN.toFixed(1)}, 0.0, 1.0);
      return texture2D(uHeightMap, hUv).r * ${HEIGHTMAP_RANGE_Y.toFixed(1)} + (${HEIGHTMAP_MIN_Y.toFixed(1)});
    }

    float sampleCabinKeepout(vec3 p, vec4 cabinHitMask) {
      float keep = 1.0;
      for (int i = 0; i < 4; i++) {
        float cabinActive = i == 0 ? cabinHitMask.x : (i == 1 ? cabinHitMask.y : (i == 2 ? cabinHitMask.z : cabinHitMask.w));
        if (cabinActive < 0.5) continue;
        vec4 cc = uCabinCenter[i];
        vec2 d = p.xz - cc.xy;
        if (dot(d, d) > 38.0) continue;
        vec4 cb = uCabinBasis[i];
        float lx = d.x * cb.x - d.y * cb.y - cc.z;
        float lz = d.x * cb.y + d.y * cb.x;
        float insideXZ = (1.0 - smoothstep(cb.z - 0.55, cb.z + 0.35, abs(lx)))
                       * (1.0 - smoothstep(cb.w - 0.55, cb.w + 0.35, abs(lz)));
        float insideY = smoothstep(cc.w - 0.3, cc.w + 0.2, p.y) * (1.0 - smoothstep(cc.w + 3.4, cc.w + 4.4, p.y));
        keep *= (1.0 - insideXZ * insideY * 0.92);
      }
      return keep;
    }

    // Returns vec2(densityMultiplier, swirlAmount) for C2-smooth character & wake displacement.
    // Noise-perturbed distance prevents any sterile sphere or horizontal cut look.
    vec2 evalCharacterWake(vec3 p, float noisePerturb, out vec2 swirlShift) {
      swirlShift = vec2(0.0);
      float nWarp = (noisePerturb - 0.5) * 0.48;
      vec2 relXZ = p.xz - uPlayerPos.xz;
      float relY = p.y - uPlayerPos.y;
      float distXZ = length(relXZ);
      float pHeight = uPlayerMeta.x;
      float pSpeed = uPlayerMeta.y;
      vec2 pDir = uPlayerMeta.zw;

      // Ground mist softly curls around boots/hem (relY < 0.35), torso/shoulders/hood part clearly
      float lowerKeep = smoothstep(-0.05, 0.72, relY);
      float bodyTop = pHeight + 0.32;
      float upperFade = 1.0 - smoothstep(bodyTop - 0.12, bodyTop + 1.05, relY);
      float bodyVertEnv = smoothstep(-0.42, 0.28, relY) * upperFade;

      float clearing = 0.0;
      float ridge = 0.0;
      float swirl = 0.0;

      if (bodyVertEnv > 0.001 && distXZ < 4.2) {
        float waistT = (relY - 0.85) / 0.58;
        float waistWide = 0.92 + 0.24 * exp(-(waistT * waistT));
        float effDist = distXZ + nWarp * 0.52;

        float coreClear = 1.0 - smoothstep(0.32 * waistWide, 1.55 * waistWide, effDist);
        float hemToHeadWeight = 0.28 + 0.58 * lowerKeep;
        clearing = max(clearing, coreClear * bodyVertEnv * hemToHeadWeight);

        vec2 radialDir = distXZ > 0.01 ? (relXZ / distXZ) : vec2(0.0, 1.0);
        if (pSpeed > 0.04) {
          float fwd = dot(relXZ, pDir);
          float lat = abs(-relXZ.x * pDir.y + relXZ.y * pDir.x);
          float flankT = (lat - 1.15) / 0.58;
          float flankBand = exp(-(flankT * flankT));
          float wakeZone = smoothstep(0.95, 0.05, fwd) * smoothstep(-2.4, -0.35, fwd);
          float shoulderRidge = flankBand * wakeZone * pSpeed * bodyVertEnv * (0.42 + 0.58 * lowerKeep);
          ridge = max(ridge, shoulderRidge * 0.44);
          float sWeight = (coreClear * 0.55 + shoulderRidge) * pSpeed * bodyVertEnv;
          swirl = max(swirl, sWeight);
          // Tangential curl pushes cold wisps around the cape flanks as the monk walks
          vec2 tang = vec2(-radialDir.y, radialDir.x) * (dot(relXZ, vec2(-pDir.y, pDir.x)) >= 0.0 ? 1.0 : -1.0);
          swirlShift += (radialDir * 0.022 + tang * 0.032 - pDir * 0.026) * sWeight;
        } else {
          float idleT = (effDist - 1.08) / 0.52;
          float idleRing = exp(-(idleT * idleT)) * bodyVertEnv;
          float sWeight = idleRing * 0.16;
          swirl = max(swirl, sWeight);
          swirlShift += radialDir * (sin(uTime * 0.85 + relY * 3.1) * 0.012 * sWeight);
        }
      }

      // Drifting trailing wake tunnel left behind walking/sprinting footsteps
      for (int i = 0; i < ${MAX_FOG_WAKE_NODES}; i++) {
        if (i >= uWakeActiveCount) break;
        vec4 wp = uWakePts[i];
        if (wp.w <= 0.01) continue;
        float wy = p.y - wp.y;
        if (wy < -0.5 || wy > pHeight + 0.95) continue;
        vec4 wm = uWakeMeta[i];
        float wRad = wm.x;
        vec2 wRel = p.xz - wp.xz;
        float wDist = length(wRel);
        float wd = wDist + nWarp * 0.44;
        float wVert = smoothstep(-0.35, 0.28, wy) * (1.0 - smoothstep(pHeight * 0.72, pHeight + 0.9, wy));
        float wCore = (1.0 - smoothstep(wRad * 0.22, wRad * 1.15, wd)) * wp.w * wVert;
        float rimT = (wd - wRad * 0.98) / (0.38 + wRad * 0.28);
        float wRim = exp(-(rimT * rimT)) * wp.w * wVert;
        clearing = max(clearing, wCore * 0.70);
        // Use max() so overlapping trail node rims never stack into a solid fog wall inside the wake core
        ridge = max(ridge, wRim * 0.28);
        swirl = max(swirl, wRim * 0.82);
        if (wRim > 0.02 && wDist > 0.01) {
          vec2 wOut = wRel / wDist;
          swirlShift += wOut * (0.018 * wRim);
        }
      }

      // Keep the inner parted core crisp by suppressing residual edge ridges where clearing is strongest
      ridge *= (1.0 - clearing * 0.85);
      return vec2(clamp((1.0 - clearing) + ridge, 0.12, 1.52), clamp(swirl, 0.0, 1.0));
    }

    float evalFogDensity(
      vec3 p,
      vec2 driftOffA,
      vec2 driftOffB,
      vec2 driftOffStorm,
      float baseSigma,
      vec4 cabinHitMask,
      bool anyCabinHit,
      bool rayNearPlayer,
      out float wakeSwirl
    ) {
      wakeSwirl = 0.0;
      float gy = sampleGroundY(p.xz);
      float h = max(0.0, p.y - gy);
      // C2-smooth vertical top taper (eliminates any hard vertical cutoff plane!)
      if (h > 14.0) return 0.0;
      float topFade = 1.0 - smoothstep(6.8, 13.5, h);

      // Two-scale cold-air stratification: dense ankle-to-waist blanket + soft mid-canopy veil
      float lowBlanket = exp(-h * 0.78);
      float midVeil = exp(-h * 0.24) * 0.38;
      float vertProfile = (lowBlanket + midVeil) * topFade;

      // Natural basin pooling (cemetery hollow, northern crypt ruins, dead swamp)
      vec2 dCem = p.xz - vec2(-28.0, 4.0);
      vec2 dCrypt = p.xz - vec2(-18.0, -248.0);
      vec2 dSwamp = p.xz - vec2(-168.0, 150.0);
      float basin = 0.50
        + exp(-dot(dCem, dCem) / 2600.0) * 0.76
        + exp(-dot(dCrypt, dCrypt) / 3600.0) * 0.72
        + exp(-dot(dSwamp, dSwamp) / 5600.0) * 0.98;

      // Smooth 3D wind-drifted volumetric noise with vertical curl shear
      vec2 uvA = p.xz * 0.0105 - driftOffA + vec2(p.y * 0.018, -p.y * 0.013);
      vec2 uvB = p.xz * 0.026 - driftOffB + vec2(0.37 - p.y * 0.014, -0.61 + p.y * 0.016);
      float nA = texture2D(uNoiseTex, uvA).r;
      float nB = texture2D(uNoiseTex, uvB).g;
      float baseNoise = nA * 0.62 + nB * 0.38;

      // Character displacement & curling wake eddy feedback
      float charMul = 1.0;
      if (rayNearPlayer) {
        vec2 swirlShift = vec2(0.0);
        vec2 cw = evalCharacterWake(p, baseNoise, swirlShift);
        charMul = cw.x;
        wakeSwirl = cw.y;
        if (wakeSwirl > 0.02) {
          float eddy = texture2D(uNoiseTex, uvB + swirlShift * 2.4 + vec2(uTime * 0.045, -uTime * 0.032)).b;
          baseNoise = mix(baseNoise, eddy, wakeSwirl * 0.52);
        }
      }
      float billow = mix(0.42, 1.58, baseNoise);

      // Subtle low-lying wind shear modulation during active rainstorms
      float stormWisp = 1.0;
      if (uRainIntensity > 0.12 && h < 2.4) {
        float w = texture2D(uNoiseTex, p.xz * 0.034 - driftOffStorm).b;
        stormWisp = 1.0 + uRainIntensity * uGustTurb * (w - 0.35) * 0.42 * (1.0 - smoothstep(0.4, 2.4, h));
      }

      float keep = anyCabinHit ? sampleCabinKeepout(p, cabinHitMask) : 1.0;
      return max(0.0, baseSigma * vertProfile * basin * billow * stormWisp * keep * charMul);
    }

    vec3 evalStepScatter(
      vec3 p,
      vec3 rd,
      vec3 baseAmb,
      float wakeSwirl,
      bool anyLightHit,
      bool rayNearFlash,
      vec4 lightMaskA,
      vec4 lightMaskB
    ) {
      vec3 amb = baseAmb;
      if (wakeSwirl > 0.0) {
        amb += vec3(0.015, 0.024, 0.039) * (wakeSwirl * 0.34);
      }

      vec3 loc = vec3(0.0);
      // Mounted tactical flashlight / headlight true 3D volumetric cone shaft
      if (rayNearFlash) {
        vec3 toP = p - uFlashPos;
        float fDistSq = dot(toP, toP);
        if (fDistSq < 1444.0) {
          float fDist = sqrt(fDistSq);
          vec3 fDir = toP / max(fDist, 0.001);
          float cone = smoothstep(uFlashCos - 0.14, uFlashCos + 0.12, dot(fDir, uFlashDir));
          float att = 1.0 / (1.0 + fDistSq * 0.042);
          float fwd = 0.55 + 0.95 * phaseHG(dot(rd, fDir), 0.52);
          loc += vec3(0.72, 0.60, 0.40) * cone * att * fwd * 0.46 * uFlashOn;
        }
      }

      // Practical point lights (oil lanterns, chapel brazier, active fires!) culled per-ray
      if (anyLightHit) {
        for (int i = 0; i < ${MAX_FOG_LIGHTS}; i++) {
          if (i >= uActiveLightCount) break;
          float lMask = i < 4
            ? (i == 0 ? lightMaskA.x : (i == 1 ? lightMaskA.y : (i == 2 ? lightMaskA.z : lightMaskA.w)))
            : (i == 4 ? lightMaskB.x : (i == 5 ? lightMaskB.y : (i == 6 ? lightMaskB.z : lightMaskB.w)));
          if (lMask < 0.5) continue;
          vec4 lp = uLightPos[i];
          vec4 lc = uLightCol[i];
          vec3 d = p - lp.xyz;
          float distSq = dot(d, d);
          float dist = sqrt(max(distSq, 1e-6));
          float nd = dist * lp.w;
          if (nd < 1.45) {
            float fall = clamp(1.0 - nd * 0.69, 0.0, 1.0);
            float fwd = 0.72 + 0.62 * phaseHG(dot(rd, d / dist), 0.42);
            fall = (fall * fall * fwd) / (1.0 + distSq * 0.16);
            loc += lc.rgb * (fall * 0.24);
          }
        }
      }

      vec3 total = amb + loc;
      return total / (vec3(1.0) + total * 0.70);
    }

    void main() {
      vec4 sceneCol = texture2D(tDiffuse, vUv);
      float rawDepth = texture2D(tDepth, vUv).x;

      float d = clamp(uFogDensity, 0.0, 1.0);
      if (d < 0.02) {
        gl_FragColor = sceneCol;
        return;
      }

      // Reconstruct exact 1:1 world-space ray endpoint with single precomputed uInvViewProj matrix
      vec4 clipPos = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 worldPosH = uInvViewProj * clipPos;
      vec3 worldHit = worldPosH.xyz / max(worldPosH.w, 1e-6);
      vec3 toHit = worldHit - uCamPos;
      float sceneDist = length(toHit);
      vec3 rd = toHit / max(sceneDist, 1e-4);

      bool isSky = rawDepth >= 0.9999;
      float maxDist = isSky ? 108.0 : min(sceneDist, 108.0);
      float nearStart = 0.65;
      if (maxDist <= nearStart + 0.04) {
        gl_FragColor = sceneCol;
        return;
      }
      // Smooth onset so fog never begins abruptly across the character or close tree trunks
      float nearFade = smoothstep(0.0, 1.85, maxDist - nearStart);

      // Keep high night sky crisp (avoid washing out moon/clouds/lightning)
      float skyClear = isSky ? (1.0 - smoothstep(0.05, 0.24, rd.y)) : 1.0;
      if (skyClear < 0.01) {
        gl_FragColor = sceneCol;
        return;
      }

      // Compute per-ray cabin proximity mask once (skips 40 OBB transforms/pixel in open forest!)
      vec2 segEndXZ = uCamPos.xz + rd.xz * maxDist;
      vec2 segV = segEndXZ - uCamPos.xz;
      float segLenSq = max(dot(segV, segV), 1e-6);
      vec4 cabinHitMask = vec4(0.0);
      for (int ci = 0; ci < 4; ci++) {
        vec2 cXZ = uCabinCenter[ci].xy;
        float tSeg = clamp(dot(cXZ - uCamPos.xz, segV) / segLenSq, 0.0, 1.0);
        vec2 diff = (uCamPos.xz + segV * tSeg) - cXZ;
        if (dot(diff, diff) <= 42.25) {
          if (ci == 0) cabinHitMask.x = 1.0;
          else if (ci == 1) cabinHitMask.y = 1.0;
          else if (ci == 2) cabinHitMask.z = 1.0;
          else cabinHitMask.w = 1.0;
        }
      }
      bool anyCabinHit = (cabinHitMask.x + cabinHitMask.y + cabinHitMask.z + cabinHitMask.w) > 0.5;

      // Per-ray bounding check for player displacement & wake tunnel (zero cost on distant pixels!)
      bool rayNearPlayer = false;
      if (uPlayerActive > 0.5) {
        float tP = clamp(dot(uPlayerPos.xz - uCamPos.xz, segV) / segLenSq, 0.0, 1.0);
        vec2 pDiff = (uCamPos.xz + segV * tP) - uPlayerPos.xz;
        if (dot(pDiff, pDiff) <= 110.25) {
          rayNearPlayer = true;
        }
      }

      // Lossless 3D per-ray light & flashlight bounding tests (skips up to 96 distance checks/pixel!)
      vec3 seg3D = rd * maxDist;
      float seg3DLenSq = max(dot(seg3D, seg3D), 1e-6);
      bool rayNearFlash = false;
      if (uFlashOn > 0.05) {
        float tF = clamp(dot(uFlashPos - uCamPos, seg3D) / seg3DLenSq, 0.0, 1.0);
        vec3 fDiff = (uCamPos + seg3D * tF) - uFlashPos;
        rayNearFlash = dot(fDiff, fDiff) < 1444.0;
      }
      vec4 lightMaskA = vec4(0.0);
      vec4 lightMaskB = vec4(0.0);
      float lightHitSum = 0.0;
      for (int li = 0; li < ${MAX_FOG_LIGHTS}; li++) {
        if (li >= uActiveLightCount) break;
        vec4 lc = uLightCol[li];
        if (lc.w <= 0.01) continue;
        vec4 lp = uLightPos[li];
        float tL = clamp(dot(lp.xyz - uCamPos, seg3D) / seg3DLenSq, 0.0, 1.0);
        vec3 lDiff = (uCamPos + seg3D * tL) - lp.xyz;
        float maxRad = 1.45 / max(lp.w, 1e-4);
        if (dot(lDiff, lDiff) < maxRad * maxRad) {
          lightHitSum += 1.0;
          if (li == 0) lightMaskA.x = 1.0;
          else if (li == 1) lightMaskA.y = 1.0;
          else if (li == 2) lightMaskA.z = 1.0;
          else if (li == 3) lightMaskA.w = 1.0;
          else if (li == 4) lightMaskB.x = 1.0;
          else if (li == 5) lightMaskB.y = 1.0;
          else if (li == 6) lightMaskB.z = 1.0;
          else lightMaskB.w = 1.0;
        }
      }
      bool anyLightHit = lightHitSum > 0.5;

      float baseSigma = (0.005 + d * 0.029) * skyClear;
      vec2 wDir = normalize(uWindDir + vec2(0.0001));
      float driftSpeed = 0.018 + uGustTurb * 0.024;
      vec2 driftOffA = wDir * (uTime * driftSpeed);
      vec2 driftOffB = wDir * (uTime * driftSpeed * 1.72);
      vec2 driftOffStorm = wDir * (uTime * 0.068);

      float sunVis = smoothstep(-0.04, 0.22, uSunDir.y);
      float moonVis = smoothstep(-0.04, 0.2, uMoonDir.y);
      float mieSun = phaseHG(dot(rd, uSunDir), 0.58) * sunVis;
      float mieMoon = phaseHG(dot(rd, uMoonDir), 0.54) * moonVis;

      // Hoist ray-constant ambient scattering outside the raymarch loop (exact same math!)
      vec3 baseAmb = uFogTint * (0.90 + mieMoon * 0.68 + mieSun * 0.58);
      baseAmb += vec3(0.015, 0.024, 0.039) * (0.62 + moonVis * 0.50);
      baseAmb += vec3(0.14, 0.21, 0.34) * (uFlash / (1.0 + uFlash * 0.85)) * 0.62;

      float rayLen = maxDist - nearStart;
      // Spatially static IGN eliminates banding without temporal salt-and-pepper fizz on thin bars
      float jitter = ign(gl_FragCoord.xy);
      float stepsF = float(uSteps);

      float transmittance = 1.0;
      vec3 accumScatter = vec3(0.0);
      float prevT = nearStart;

      for (int i = 0; i < 12; i++) {
        if (i >= uSteps) break;
        float uEnd = (float(i) + 1.0) / stepsF;
        float uSample = (float(i) + jitter) / stepsF;
        // Stronger exponential spacing packs high precision into 1..22m around the monk, trees & fence!
        float tEnd = nearStart + pow(uEnd, 1.72) * rayLen;
        float t = nearStart + pow(uSample, 1.72) * rayLen;
        float dt = max(0.0, tEnd - prevT);
        prevT = tEnd;

        vec3 p = uCamPos + rd * t;
        float wakeSwirl = 0.0;
        float sigma = evalFogDensity(
          p, driftOffA, driftOffB, driftOffStorm, baseSigma, cabinHitMask, anyCabinHit, rayNearPlayer, wakeSwirl
        );
        if (sigma > 0.0002) {
          float stepT = exp(-sigma * dt);
          vec3 col = evalStepScatter(p, rd, baseAmb, wakeSwirl, anyLightHit, rayNearFlash, lightMaskA, lightMaskB);
          accumScatter += transmittance * (1.0 - stepT) * col;
          transmittance *= stepT;
          if (transmittance < 0.20) break;
        }
      }

      // Soft asymptotic contrast floor keeps deep forest silhouettes & dark wool robes rich (no milky slabs!)
      float minTrans = mix(0.62, 0.34, d);
      float softT = minTrans + (1.0 - minTrans) * transmittance;
      float finalT = mix(1.0, softT, nearFade);
      float blendAmt = (1.0 - transmittance) > 1e-4 ? (1.0 - finalT) / (1.0 - transmittance) : 0.0;
      vec3 outRgb = sceneCol.rgb * finalT + accumScatter * blendAmt;
      gl_FragColor = vec4(max(outRgb, vec3(0.0)), sceneCol.a);
    }
  `,
};

export class VolumetricFogPass extends ShaderPass {
  private readonly heightMapTex: THREE.DataTexture;
  private readonly lightPosArr: THREE.Vector4[];
  private readonly lightColArr: THREE.Vector4[];
  private readonly wakePtsArr: THREE.Vector4[];
  private readonly wakeMetaArr: THREE.Vector4[];
  private activeCamera: THREE.PerspectiveCamera | null = null;

  constructor(groundHeightAt: (x: number, z: number) => number, highQuality: boolean) {
    super(VolumetricFogShader);
    this.heightMapTex = bakeTerrainHeightMap(groundHeightAt, 128);
    this.uniforms.uHeightMap.value = this.heightMapTex;
    this.uniforms.uNoiseTex.value = getSharedNoiseTexture();
    this.uniforms.uSteps.value = highQuality ? 12 : 9;

    this.lightPosArr = this.uniforms.uLightPos.value as THREE.Vector4[];
    this.lightColArr = this.uniforms.uLightCol.value as THREE.Vector4[];
    this.wakePtsArr = this.uniforms.uWakePts.value as THREE.Vector4[];
    this.wakeMetaArr = this.uniforms.uWakeMeta.value as THREE.Vector4[];

    // Upload the 4 static cabin interior keep-out boxes once
    const cabinCenters = this.uniforms.uCabinCenter.value as THREE.Vector4[];
    const cabinBases = this.uniforms.uCabinBasis.value as THREE.Vector4[];
    for (let i = 0; i < Math.min(4, CABIN_SPECS.length); i++) {
      const c = CABIN_SPECS[i];
      const floorY = groundHeightAt(c.x, c.z) + CABIN_DIM.floorY;
      cabinCenters[i].set(c.x, c.z, CABIN_DIM.centerX, floorY);
      cabinBases[i].set(Math.cos(c.rotY), Math.sin(c.rotY), CABIN_DIM.halfW, CABIN_DIM.halfD);
    }
  }

  public setQuality(highQuality: boolean): void {
    this.uniforms.uSteps.value = highQuality ? 12 : 9;
  }

  public update(params: VolumetricFogUpdateParams): void {
    const u = this.uniforms;
    this.activeCamera = params.camera;
    u.uTime.value = params.time;
    u.uInvViewProj.value.multiplyMatrices(params.camera.matrixWorld, params.camera.projectionMatrixInverse);
    u.uCamPos.value.copy(params.camera.position);
    u.uFogTint.value.copy(params.fogTint);
    u.uFogDensity.value = params.fogDensity;
    u.uRainIntensity.value = params.rainIntensity;
    u.uGustTurb.value = params.gustTurbulence;
    const wMag = Math.max(0.001, Math.hypot(params.windX, params.windZ));
    u.uWindDir.value.set(params.windX / wMag, params.windZ / wMag);
    u.uFlash.value = params.flash;
    u.uFlashPos.value.copy(params.flashlightPos);
    u.uFlashDir.value.copy(params.flashlightDir).normalize();
    u.uFlashOn.value = params.flashlightOn ? 1.0 : 0.0;
    u.uSunDir.value.copy(params.sunDir);
    u.uMoonDir.value.copy(params.moonDir);

    const nLights = Math.min(MAX_FOG_LIGHTS, params.localLights.length);
    u.uActiveLightCount.value = nLights;
    for (let i = 0; i < nLights; i++) {
      const l = params.localLights[i];
      this.lightPosArr[i].set(l.x, l.y, l.z, 1 / Math.max(1, l.range));
      this.lightColArr[i].set(l.r * l.intensity, l.g * l.intensity, l.b * l.intensity, 1.0);
    }

    const cw = params.characterWake;
    if (cw) {
      u.uPlayerActive.value = 1.0;
      u.uPlayerPos.value.set(cw.playerX, cw.playerY, cw.playerZ);
      u.uPlayerMeta.value.set(cw.playerHeight, cw.speed01, cw.dirX, cw.dirZ);
      let activeWake = 0;
      for (let i = 0; i < Math.min(MAX_FOG_WAKE_NODES, cw.wakeNodes.length); i++) {
        const wn = cw.wakeNodes[i];
        if (wn.strength <= 0.01) continue;
        this.wakePtsArr[activeWake].set(wn.x, wn.y, wn.z, wn.strength);
        this.wakeMetaArr[activeWake].set(wn.radius, Math.min(1, wn.age / 3.8), wn.dirX, wn.dirZ);
        activeWake++;
      }
      u.uWakeActiveCount.value = activeWake;
    } else {
      u.uPlayerActive.value = 0.0;
      u.uWakeActiveCount.value = 0;
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime = 0,
    maskActive = false
  ): void {
    // Sync camera matrices at exact render time (updateAtmosphere runs before updateCameraRig!)
    // so raymarched fog stays 0-frame locked to protagonist, stone pillars, walls & iron fence bars.
    if (this.activeCamera) {
      this.uniforms.uInvViewProj.value.multiplyMatrices(
        this.activeCamera.matrixWorld,
        this.activeCamera.projectionMatrixInverse
      );
      this.uniforms.uCamPos.value.copy(this.activeCamera.position);
    }
    this.uniforms.tDepth.value = readBuffer.depthTexture;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }

  override dispose(): void {
    this.heightMapTex.dispose();
    super.dispose();
  }
}
