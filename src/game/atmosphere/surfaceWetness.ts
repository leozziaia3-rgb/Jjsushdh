import * as THREE from 'three';
import { getSharedNoiseTexture } from '../utils/noiseTexture';

export interface WeatherSurfaceUniforms {
  uWeatherTime: { value: number };
  uWetness: { value: number };
  uRainIntensity: { value: number };
  uWindVec: { value: THREE.Vector2 };
  uGustTurb: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  uMoonColor: { value: THREE.Color };
  uSkyZenithColor: { value: THREE.Color };
  uFlashPos: { value: THREE.Vector3 };
  uFlashDir: { value: THREE.Vector3 };
  uFlashOn: { value: number };
  uFogTint: { value: THREE.Color };
  uHeightFogDensity: { value: number };
  uWeatherMapTex: { value: THREE.Texture | null };
  uCloudCoverage: { value: number };
  uCloudOffset: { value: THREE.Vector2 };
  uCloudShadowStrength: { value: number };
  uCemeteryCenter: { value: THREE.Vector2 };
  uLightningFlash: { value: number };
  uNoiseTex: { value: THREE.Texture | null };
  uCamFadeTarget: { value: THREE.Vector3 };
  uCamFadeRadius: { value: number };
  uCamFadeActive: { value: number };
}

export interface WeatherSurfaceOptions {
  /** Porous darkening response (0 = metal/glass, 0.7..1.0 = wood/stone/soil). */
  porosity?: number;
  /** Upward-facing micro-depression puddle strength (0 for vertical cabin logs/walls). */
  puddleAmount?: number;
  /** Enable damped concentric rain ripples on puddles. */
  enableRipples?: boolean;
  /** Enable sun-projected moving cloud shadows from weather map. */
  enableCloudShadow?: boolean;
  /** Enable forest & cemetery basin exponential height fog tint. */
  enableHeightFog?: boolean;
  /** Cache key discriminator so different configurations compile cleanly without collision. */
  variantId?: string;
}

export function createWeatherSurfaceUniforms(): WeatherSurfaceUniforms {
  return {
    uWeatherTime: { value: 0 },
    uWetness: { value: 0.85 },
    uRainIntensity: { value: 0.85 },
    uWindVec: { value: new THREE.Vector2(-6.0, -3.2) },
    uGustTurb: { value: 0.7 },
    uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
    uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
    uMoonColor: { value: new THREE.Color(0x8bb2e6) },
    uSkyZenithColor: { value: new THREE.Color(0x16243a) },
    uFlashPos: { value: new THREE.Vector3(0, 2, 36) },
    uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
    uFlashOn: { value: 1.0 },
    uFogTint: { value: new THREE.Color(0x0c1420) },
    uHeightFogDensity: { value: 0.015 },
    uWeatherMapTex: { value: null },
    uCloudCoverage: { value: 0.6 },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
    uCloudShadowStrength: { value: 0.45 },
    uCemeteryCenter: { value: new THREE.Vector2(-28, -2) },
    uLightningFlash: { value: 0.0 },
    uNoiseTex: { value: getSharedNoiseTexture() },
    uCamFadeTarget: { value: new THREE.Vector3(0, 1.2, 36) },
    uCamFadeRadius: { value: 1.25 },
    uCamFadeActive: { value: 0.0 },
  };
}

/**
 * Safely injects physical surface wetness (dielectric porosity darkening, upward-facing
 * micro-puddles with flattened normal & low roughness, damped capillary rain ripples,
 * projected cloud shadows, and ground-hugging height fog) into any MeshStandardMaterial
 * or MeshPhysicalMaterial via chained onBeforeCompile.
 */
export function applyWeatherSurfaceUniforms(
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  uniforms: WeatherSurfaceUniforms,
  options: WeatherSurfaceOptions = {}
): void {
  const porosity = options.porosity ?? 0.72;
  const puddleAmount = options.puddleAmount ?? 0.0;
  const hasMicro = porosity > 0.35;
  const hasPuddle = puddleAmount > 0.01;
  const hasRipples = hasPuddle && (options.enableRipples ?? puddleAmount > 0.05);
  const enableCloudShadow = options.enableCloudShadow ?? true;
  const enableHeightFog = options.enableHeightFog ?? true;

  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);

  material.customProgramCacheKey = () => {
    const base = prevKey ? prevKey() : '';
    return `${base}|umbraWet_u2`;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile(shader, renderer);
    }

    shader.uniforms.uMatPorosity = { value: porosity };
    shader.uniforms.uMatPuddle = { value: puddleAmount };
    shader.uniforms.uWetEnableMicro = { value: hasMicro ? 1.0 : 0.0 };
    shader.uniforms.uWetEnablePuddle = { value: hasPuddle ? 1.0 : 0.0 };
    shader.uniforms.uWetEnableRipples = { value: hasRipples ? 1.0 : 0.0 };
    shader.uniforms.uWetEnableCloudShadow = { value: enableCloudShadow ? 1.0 : 0.0 };
    shader.uniforms.uWetEnableHeightFog = { value: enableHeightFog ? 1.0 : 0.0 };
    shader.uniforms.uWeatherTime = uniforms.uWeatherTime;
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uRainIntensity = uniforms.uRainIntensity;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uMoonDir = uniforms.uMoonDir;
    shader.uniforms.uMoonColor = uniforms.uMoonColor;
    shader.uniforms.uFlashPos = uniforms.uFlashPos;
    shader.uniforms.uFlashDir = uniforms.uFlashDir;
    shader.uniforms.uFlashOn = uniforms.uFlashOn;
    shader.uniforms.uLightningFlash = uniforms.uLightningFlash;
    shader.uniforms.uWindVec = uniforms.uWindVec;
    shader.uniforms.uFogTint = uniforms.uFogTint;
    shader.uniforms.uHeightFogDensity = uniforms.uHeightFogDensity;
    shader.uniforms.uWeatherMapTex = uniforms.uWeatherMapTex;
    shader.uniforms.uCloudCoverage = uniforms.uCloudCoverage;
    shader.uniforms.uCloudOffset = uniforms.uCloudOffset;
    shader.uniforms.uCloudShadowStrength = uniforms.uCloudShadowStrength;
    shader.uniforms.uCemeteryCenter = uniforms.uCemeteryCenter;
    shader.uniforms.uNoiseTex = uniforms.uNoiseTex;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWetWorldPos;
         varying vec3 vWetWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vec4 wetWp = vec4(transformed, 1.0);
         #ifdef USE_INSTANCING
           wetWp = instanceMatrix * wetWp;
         #endif
         wetWp = modelMatrix * wetWp;
         vWetWorldPos = wetWp.xyz;
         vec3 wetWn = objectNormal;
         #ifdef USE_INSTANCING
           wetWn = mat3(instanceMatrix) * wetWn;
         #endif
         vWetWorldNormal = normalize(mat3(modelMatrix) * wetWn);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uMatPorosity;
         uniform float uMatPuddle;
         uniform float uWetEnableMicro;
         uniform float uWetEnablePuddle;
         uniform float uWetEnableRipples;
         uniform float uWetEnableCloudShadow;
         uniform float uWetEnableHeightFog;
         uniform float uWeatherTime;
         uniform float uWetness;
         uniform float uRainIntensity;
         uniform vec3 uSunDir;
         uniform vec3 uMoonDir;
         uniform vec3 uMoonColor;
         uniform vec3 uFlashPos;
         uniform vec3 uFlashDir;
         uniform float uFlashOn;
         uniform float uLightningFlash;
         uniform vec2 uWindVec;
         uniform vec3 uFogTint;
         uniform float uHeightFogDensity;
         uniform sampler2D uWeatherMapTex;
         uniform float uCloudCoverage;
         uniform vec2 uCloudOffset;
         uniform float uCloudShadowStrength;
         uniform vec2 uCemeteryCenter;
         uniform sampler2D uNoiseTex;
         varying vec3 vWetWorldPos;
         varying vec3 vWetWorldNormal;

         vec2 wHash22(vec2 p) {
           vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
           p3 += dot(p3, p3.yzx + 33.33);
           return fract((p3.xx + p3.yz) * p3.zy);
         }
         float wNoise(vec2 p) {
           return texture2D(uNoiseTex, p * 0.0625).r;
         }
         vec2 wRainRipple(vec2 uv, float tVal) {
           vec2 cell = floor(uv);
           vec2 fuv = fract(uv);
           vec2 qBase = step(vec2(0.5), fuv) - 1.0;
           vec2 g = vec2(0.0);
           for (int j = 0; j <= 1; j++) {
             for (int i = 0; i <= 1; i++) {
               vec2 off = qBase + vec2(float(i), float(j));
               vec2 rnd = wHash22(cell + off);
               float life = fract(tVal + rnd.x);
               vec2 d = fuv - (off + 0.18 + rnd * 0.64);
               float dist = length(d);
               float diff = dist - life * 0.58;
               float env = exp(-diff * diff * 56.0) * smoothstep(0.0, 0.035, dist) * (1.0 - life) * (1.0 - life);
               g += (d / max(dist, 0.002)) * (cos(diff * 54.0) * env);
             }
           }
           return g;
         }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         float wUp = smoothstep(0.62, 0.94, vWetWorldNormal.y);
         float wPuddle = 0.0;
         if (uMatPuddle > 0.005 && wUp > 0.01 && uWetness > 0.01) {
           vec2 wSample = texture2D(uNoiseTex, vWetWorldPos.xz * 0.02625 + vec2(0.106, -0.194)).rb;
           float wMicro = wSample.x * 0.6 + wSample.y * 0.4;
           wPuddle = uMatPuddle * wUp * smoothstep(0.46, 0.68, wMicro + uWetness * 0.34 - 0.16) * uWetness;
         }
         float wSurf = clamp(uWetness * (0.55 + 0.45 * wUp), 0.0, 1.0);
         // Dielectric porosity darkening (internal scatter trapped by water film)
         vec3 wDark = pow(max(diffuseColor.rgb, vec3(0.001)), vec3(1.18)) * (1.0 - uMatPorosity * 0.38);
         diffuseColor.rgb = mix(diffuseColor.rgb, wDark, wSurf * 0.85);
         diffuseColor.rgb *= mix(1.0, 0.72, wPuddle);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         float wWetRough = mix(roughnessFactor, max(0.28, roughnessFactor * 0.62), wSurf);
         roughnessFactor = mix(wWetRough, mix(0.09, 0.042, uWetness), wPuddle);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         if (uWetEnableMicro > 0.5) {
           float wCamD = length(vWetWorldPos - cameraPosition);
           float wMicFade = smoothstep(12.0, 2.2, wCamD) * (1.0 - clamp(wPuddle * 1.4, 0.0, 1.0));
           if (wMicFade > 0.01) {
             vec2 wMp = vWetWorldPos.xz + vWetWorldPos.y * vec2(0.73, -0.59);
             float mE = 0.016;
             float m0 = wNoise(wMp * 29.0);
             float mx = wNoise((wMp + vec2(mE, 0.0)) * 29.0);
             float mz = wNoise((wMp + vec2(0.0, mE)) * 29.0);
             vec3 mGradW = vec3(-(mx - m0), -(mx - m0) * 0.32, -(mz - m0)) * (0.46 * uMatPorosity * wMicFade);
             normal = normalize(normal + mat3(viewMatrix) * mGradW);
           }
         }
         if (uWetEnablePuddle > 0.5 && wPuddle > 0.02) {
           vec3 wFlatW = vec3(0.0, 1.0, 0.0);
           if (uWetEnableRipples > 0.5 && uRainIntensity > 0.04 && length(vWetWorldPos - cameraPosition) < 18.0) {
             vec2 wRip = wRainRipple(vWetWorldPos.xz * 2.15, uWeatherTime * 0.96) * 0.15 * uRainIntensity;
             wFlatW = normalize(vec3(-wRip.x, 1.0, -wRip.y));
           }
           vec3 wFlatV = normalize(mat3(viewMatrix) * wFlatW);
           normal = normalize(mix(normal, wFlatV, wPuddle * 0.82));
         }`
      )
      .replace(
        '#include <dithering_fragment>',
        `if (uWetEnableCloudShadow > 0.5 && uCloudShadowStrength > 0.01 && uSunDir.y > 0.03) {
           vec2 sunProj = vWetWorldPos.xz - uSunDir.xz * (85.0 / max(0.22, uSunDir.y));
           vec2 wmUv = sunProj * 0.0028 + uCloudOffset;
           float wmRaw = texture2D(uWeatherMapTex, wmUv).r;
           float wmCov = smoothstep(1.0 - uCloudCoverage * 1.08, 1.0 - uCloudCoverage * 0.42 + 0.12, wmRaw);
           float cShade = 1.0 - wmCov * uCloudShadowStrength * smoothstep(0.02, 0.22, uSunDir.y);
           gl_FragColor.rgb *= cShade;
         }
         if (uWetEnableHeightFog > 0.5) {
           vec3 wToHit = vWetWorldPos - cameraPosition;
           float wDist = length(wToHit);
           vec3 wRd = wToHit / max(wDist, 0.001);
           vec2 wWDir = normalize(uWindVec + vec2(0.0001));
           float cemBias = exp(-dot(vWetWorldPos.xz - uCemeteryCenter, vWetWorldPos.xz - uCemeteryCenter) / 1450.0);
           float cryptBias = exp(-dot(vWetWorldPos.xz - vec2(-18.0, -248.0), vWetWorldPos.xz - vec2(-18.0, -248.0)) / 2200.0);
           float swBias = exp(-dot(vWetWorldPos.xz - vec2(-168.0, 150.0), vWetWorldPos.xz - vec2(-168.0, 150.0)) / 4600.0);
           vec2 wMid = mix(cameraPosition.xz, vWetWorldPos.xz, 0.45);
           float fogDrift = mix(0.64, 1.42, wNoise(wMid * 0.042 + wWDir * uWeatherTime * 0.035));
           float wK = 0.34;
           float wDy = vWetWorldPos.y - cameraPosition.y;
           float wKDy = wK * wDy;
           float wHAvg = abs(wKDy) < 0.001 ? (1.0 - 0.5 * wKDy + wKDy * wKDy * 0.1667) : (1.0 - exp(-wKDy)) / wKDy;
           float wStart = exp(-wK * max(-3.0, cameraPosition.y - 0.25));
           float wSigma = uHeightFogDensity * 2.05 * fogDrift * (1.0 + cemBias * 0.9 + cryptBias * 0.8 + swBias * 1.15);
           float wTau = max(0.0, wSigma * min(wDist, 140.0) * wStart * max(0.0, wHAvg));
           float hFog = 1.0 - exp(-wTau);

           float wMoonVis = smoothstep(-0.04, 0.22, uMoonDir.y);
           vec3 coolFogCol = uFogTint * 0.88 + uMoonColor * (0.042 * wMoonVis);
           coolFogCol += vec3(0.18, 0.26, 0.42) * (uLightningFlash / (1.0 + uLightningFlash * 0.78)) * 0.44;
           if (uFlashOn > 0.02 && wDist < 42.0) {
             vec3 wFp = mix(cameraPosition, vWetWorldPos, 0.55) - uFlashPos;
             float wFd = length(wFp);
             float wCone = smoothstep(0.70, 0.94, dot(wFp / max(wFd, 0.001), normalize(uFlashDir)));
             coolFogCol += vec3(0.95, 0.82, 0.58) * (wCone / (1.0 + wFd * wFd * 0.042)) * uFlashOn * 0.24;
           }
           coolFogCol = coolFogCol / (vec3(1.0) + coolFogCol * 0.65);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, coolFogCol, clamp(hFog * 0.38, 0.0, 0.38));
         }
         #include <dithering_fragment>`
      );
  };

  material.needsUpdate = true;
}

/**
 * AAA camera-to-target sightline screen-door dither dissolve (Witcher 3 / RDR2 / Elden Ring).
 * Safely chains onto any MeshStandardMaterial / MeshPhysicalMaterial `onBeforeCompile` hook
 * and dissolves any trunk, branch, pine bough, fern, or occluder sitting directly between
 * `cameraPosition` and `uCamFadeTarget` via Interleaved Gradient Noise (IGN) `discard`.
 * Zero sorting glitches, zero extra render passes, shadows stay 100% solid!
 */
export function applyCameraFadeDither(
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  uniforms: WeatherSurfaceUniforms,
  cacheTag = 'camFade_v1'
): void {
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);

  material.customProgramCacheKey = () => {
    const base = prevKey ? prevKey() : '';
    return `${base}|${cacheTag}`;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile(shader, renderer);
    }

    shader.uniforms.uCamFadeTarget = uniforms.uCamFadeTarget;
    shader.uniforms.uCamFadeRadius = uniforms.uCamFadeRadius;
    shader.uniforms.uCamFadeActive = uniforms.uCamFadeActive;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vCamFadeWPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vec4 _cfWp = vec4(transformed, 1.0);
         #ifdef USE_INSTANCING
           _cfWp = instanceMatrix * _cfWp;
         #endif
         vCamFadeWPos = (modelMatrix * _cfWp).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uCamFadeTarget;
         uniform float uCamFadeRadius;
         uniform float uCamFadeActive;
         varying vec3 vCamFadeWPos;`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
         if (uCamFadeActive > 0.5) {
           vec3 _cfSeg = uCamFadeTarget - cameraPosition;
           float _cfLenSq = dot(_cfSeg, _cfSeg);
           if (_cfLenSq > 0.25) {
             vec3 _cfToFrag = vCamFadeWPos - cameraPosition;
             float _cfProj = dot(_cfToFrag, _cfSeg) / _cfLenSq;
             float _cfDistCam = length(_cfToFrag);
             // Fade aggressively right in front of the lens (<1.75m) OR inside the sightline capsule
             if (_cfProj > 0.02 && _cfProj < 0.94) {
               vec3 _cfClosest = cameraPosition + _cfSeg * _cfProj;
               float _cfRayDist = length(vCamFadeWPos - _cfClosest);
               float _cfRad = uCamFadeRadius * mix(1.22, 0.72, _cfProj);
               float _cfMask = smoothstep(_cfRad * 0.24, _cfRad, _cfRayDist);
               float _cfNear = smoothstep(0.35, 1.75, _cfDistCam);
               float _cfVis = min(_cfMask, _cfNear);
               if (_cfVis < 0.995) {
                 float _cfIgn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
                 if (_cfVis < _cfIgn) discard;
               }
             }
           }
         }`
      );
  };

  material.needsUpdate = true;
}
