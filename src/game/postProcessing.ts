/**
 * Lightweight HDR post-processing pipeline for UMBRA:
 * Half-float EffectComposer -> RenderPass -> GTAOPass (opaque-only, distance-culled contact AO!)
 * -> 0.33x selective UnrealBloomPass
 * -> single-pass film finish (perceptual FXAA-lite edge AA, micro-sharpen, halation, split tint,
 *    lens vignette, film grain, unified AgX tone mapping + sRGB encoding).
 * Eliminates the 3 full-res HalfFloat SMAAPass passes to drastically reduce mobile TBDR bandwidth.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { VolumetricFogPass, type VolumetricFogUpdateParams } from './atmosphere/volumetricFogPass';
import { computeAoSize, computePhysicalSize } from './utils/viewportMath';

/**
 * Dedicated render layer for non-depth-writing volumetric VFX (pyroclastic smoke, volumetric fire,
 * mushroom plumes, sparks, lightning bolts, zenith vortex). Rendered strictly AFTER VolumetricFogPass
 * and OpaqueOnlyGTAOPass directly onto rt1 (which retains the untouched 1:1 opaque scene depthTexture),
 * eliminating distant-tree black-pixel X-ray cutouts, blocky half-res AO blobs, and double fogging.
 */
export const VFX_OVERLAY_LAYER = 1;

/**
 * Zero-extra-RT overlay pass that draws VFX_OVERLAY_LAYER meshes straight into readBuffer (rt1)
 * using hardware depthTest against the untouched 1:1 opaque scene depth buffer.
 */
class VolumetricVfxOverlayPass extends Pass {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;

  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;
    const prevMask = this.camera.layers.mask;
    const prevBackground = this.scene.background;

    try {
      renderer.autoClear = false;
      renderer.shadowMap.autoUpdate = false;
      this.scene.background = null;
      this.camera.layers.set(VFX_OVERLAY_LAYER);
      renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
      renderer.render(this.scene, this.camera);
    } finally {
      this.camera.layers.mask = prevMask;
      this.scene.background = prevBackground;
      renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  }
}

/**
 * GTAOPass extension that hides transparent & alpha-tested meshes during the normal/depth G-buffer
 * render and skips distant terrain chunks outside the contact-AO radius (~92m).
 */
class OpaqueOnlyGTAOPass extends GTAOPass {
  private readonly _aoHidden: THREE.Object3D[] = [];
  private readonly _aoSkipCache: THREE.Object3D[] = [];
  private _cacheValid = false;
  private _terrainGroup: THREE.Object3D | null = null;

  public invalidateCache(): void {
    this._cacheValid = false;
    this._terrainGroup = null;
  }

  private rebuildSkipCache(): void {
    const cache = this._aoSkipCache;
    cache.length = 0;
    this.scene.traverse((obj) => {
      if ((obj as THREE.Sprite).isSprite) {
        cache.push(obj);
        return;
      }
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        if (mesh.userData?.skipAO) {
          cache.push(obj);
          return;
        }
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (!mat || Array.isArray(mat)) return;
        const isCutout = (mat as THREE.MeshStandardMaterial).alphaTest > 0;
        const isTransparent = mat.transparent && !isCutout;
        const isSky = mat.side === THREE.BackSide && !mat.depthWrite;
        // Skipping alpha-tested dense foliage/grass cuts G-buffer overdraw dramatically and prevents noisy blade halos
        if (isCutout || isTransparent || !mat.depthWrite || isSky) {
          cache.push(obj);
        }
      }
    });
    this._terrainGroup = this.scene.getObjectByName('TerrainGroup') ?? null;
    this._cacheValid = true;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime = 0,
    maskActive = false
  ): void {
    if (!this._cacheValid) {
      this.rebuildSkipCache();
    }
    const cache = this._aoSkipCache;
    const hidden = this._aoHidden;
    hidden.length = 0;
    for (let i = 0; i < cache.length; i++) {
      const obj = cache[i];
      if (!obj.visible) continue;
      obj.visible = false;
      hidden.push(obj);
    }
    // Distance-cull far terrain chunks (>92m) — GTAO radius is 0.62m so distant chunks contribute zero visible AO
    const tg = this._terrainGroup;
    if (tg && tg.children.length > 0) {
      const cx = this.camera.position.x;
      const cz = this.camera.position.z;
      const kids = tg.children;
      for (let i = 0; i < kids.length; i++) {
        const ch = kids[i];
        if (!ch.visible) continue;
        const r = ch.userData?.aoCullRadius as number | undefined;
        if (r === undefined) continue;
        const dx = (ch.userData.aoCullX as number) - cx;
        const dz = (ch.userData.aoCullZ as number) - cz;
        const maxD = 92 + r;
        if (dx * dx + dz * dz > maxD * maxD) {
          ch.visible = false;
          hidden.push(ch);
        }
      }
    }
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      for (let i = 0; i < hidden.length; i++) {
        hidden[i].visible = true;
      }
      hidden.length = 0;
    }
  }
}

const CinematicFinishShader = {
  name: 'UmbraCinematicFinish',
  uniforms: {
    tDiffuse: { value: null },
    toneMappingExposure: { value: 1.0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uInvResolution: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uTime: { value: 0.0 },
    uLightningLift: { value: 0.0 },
    uVignetteStrength: { value: 0.34 },
    uGrainStrength: { value: 0.022 },
    uHalationStrength: { value: 0.0 },
    uHeatHazeStrength: { value: 0.0 },
    uSharpenStrength: { value: 0.12 },
    uShockCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uShockRadius: { value: 0.0 },
    uShockWidth: { value: 0.05 },
    uShockStrength: { value: 0.0 },
    uShockAspect: { value: 1.777 },
    uShockFlash: { value: 0.0 },
    uSingCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uSingRadius: { value: 0.0 },
    uSingStrength: { value: 0.0 },
    uSingAspect: { value: 1.777 },
    uSingJet: { value: 0.0 },
    uSingSpin: { value: 0.0 },
    uSingRipple: { value: 0.0 },
    uSingPinch: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    precision highp float;
    uniform mat4 modelViewMatrix;
    uniform mat4 projectionMatrix;
    attribute vec3 position;
    attribute vec2 uv;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform vec2 uInvResolution;
    uniform float uTime;
    uniform float uLightningLift;
    uniform float uVignetteStrength;
    uniform float uGrainStrength;
    uniform float uHalationStrength;
    uniform float uHeatHazeStrength;
    uniform float uSharpenStrength;
    uniform vec2 uShockCenter;
    uniform float uShockRadius;
    uniform float uShockWidth;
    uniform float uShockStrength;
    uniform float uShockAspect;
    uniform float uShockFlash;
    uniform vec2 uSingCenter;
    uniform float uSingRadius;
    uniform float uSingStrength;
    uniform float uSingAspect;
    uniform float uSingJet;
    uniform float uSingSpin;
    uniform float uSingRipple;
    uniform float uSingPinch;
    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>
    varying vec2 vUv;

    float filmHash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float perceptualLuma(vec3 c) {
      float l = dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
      return l / (1.0 + l);
    }

    vec3 halationTap(vec2 uv) {
      vec3 c = max(texture2D(tDiffuse, uv).rgb, vec3(0.0));
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // Strict high threshold wraps only blinding flame sheets & spark needles (no puddle glare!)
      float mask = smoothstep(1.36, 2.85, l);
      return c * mask;
    }

    void main() {
      vec2 texelStep = uInvResolution;
      vec2 sampleUv = vUv;
      float shockEdgeGlow = 0.0;
      float shockDisp = 0.0;
      vec2 shockDir = vec2(0.0);
      float singDimMask = 0.0;
      vec2 singDir = vec2(0.0);
      float singChroma = 0.0;
      // True Kerr frame-dragging + Einstein lensing + GW ripples on background trees/cabins/moon!
      // (The unified 3D ray-marched black hole renders its own exact obsidian shadow & photon rings!)
      if (uSingStrength > 0.004 && uSingRadius > 0.002) {
        vec2 sd = vUv - uSingCenter;
        sd.x *= uSingAspect;
        float sDist = length(sd);
        float sr = max(0.004, uSingRadius);
        float normR = sDist / sr;
        if (normR < 8.2 && sDist > 0.0005) {
          vec2 nRad = sd / sDist;
          singDir = vec2(nRad.x / max(0.1, uSingAspect), nRad.y);
          // Schwarzschild deflection + dramatic implosion pinch right before Hawking release
          float pinchBoost = 1.0 + uSingPinch * 1.15;
          float einstein = (sr * sr) / max(sr * 0.58, sDist);
          float falloff = 1.0 - smoothstep(2.4, 8.2, normR);
          float bend = einstein * uSingStrength * 0.86 * pinchBoost * falloff;
          // Kerr frame-dragging: twist background trees & fog slightly tangentially into the spin!
          vec2 nTang = vec2(-nRad.y / max(0.1, uSingAspect), nRad.x);
          float swirlFall = exp(-max(0.0, normR - 0.85) * 0.56) * (1.0 - smoothstep(4.2, 7.8, normR));
          float twist = uSingSpin * uSingStrength * 0.036 * sr * max(0.0, swirlFall);
          // Concentric spacetime gravitational-wave ripples radiating outward in Phase 3 Critical!
          float gwWave = sin(normR * 7.2 - uTime * 11.5) * uSingRipple * exp(-max(0.0, normR - 1.2) * 0.34) * falloff;
          sampleUv = clamp(
            sampleUv - singDir * (bend + gwWave * 0.011) + nTang * twist,
            vec2(0.001),
            vec2(0.999)
          );
          // Prism dispersion strictly along bent light just outside the 3D shadow
          float chD = (normR - 1.22) / 0.42;
          singChroma = exp(-(chD * chD)) * uSingStrength * (0.013 + uSingPinch * 0.012);
          // Localized moonlight & atmospheric darkening around the gravity well
          singDimMask = (1.0 - smoothstep(0.95, 4.2, normR)) * uSingStrength * (0.30 + uSingPinch * 0.24);
        }
      }
      // True optical N-wave atmospheric shockwave refraction (zero cost when idle!)
      if (uShockStrength > 0.005) {
        vec2 dv = vUv - uShockCenter;
        dv.x *= uShockAspect;
        float rDist = length(dv);
        float w = max(0.015, uShockWidth);
        float s = (rDist - uShockRadius) / w;
        if (abs(s) < 2.8 && rDist > 0.002) {
          shockDir = dv / rDist;
          shockDir.x /= max(0.1, uShockAspect);
          // Physical N-wave + subtle trailing rarefaction ripple
          float env = exp(-(s * s) * 1.45);
          float trail = 0.22 * sin(s * 3.1) * exp(-max(0.0, -s) * 1.15);
          float nWave = (-s * env + (s < 0.0 ? trail : 0.0));
          shockDisp = nWave * uShockStrength * 0.056;
          sampleUv = clamp(sampleUv + shockDir * shockDisp, vec2(0.001), vec2(0.999));
          // Razor-sharp refractive sheen along peak supersonic compression jump
          shockEdgeGlow = exp(-pow((s + 0.14) / 0.22, 2.0)) * uShockStrength * 0.46;
        }
      }
      // Lightweight rising refractive heat-haze strictly directly above intense warm fires
      if (uHeatHazeStrength > 0.005) {
        float probeDist = texelStep.y * 22.0;
        vec3 b1 = max(texture2D(tDiffuse, clamp(sampleUv - vec2(0.0, probeDist), vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
        vec3 b2 = max(texture2D(tDiffuse, clamp(sampleUv - vec2(0.0, probeDist * 2.2), vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
        float fireBelow =
          smoothstep(0.62, 1.55, b1.r - b1.b * 0.85) * 0.65 +
          smoothstep(0.62, 1.55, b2.r - b2.b * 0.85) * 0.35;
        if (fireBelow > 0.01) {
          float w1 = sin(sampleUv.y * 115.0 - uTime * 11.5 + sampleUv.x * 38.0);
          float w2 = cos(sampleUv.y * 195.0 - uTime * 16.2 - sampleUv.x * 64.0);
          vec2 distort = vec2(w1 * 0.68 + w2 * 0.32, w2 * 0.28) * texelStep * 2.2 * fireBelow * uHeatHazeStrength;
          sampleUv = clamp(sampleUv + distort, vec2(0.001), vec2(0.999));
        }
      }
      vec4 texel = texture2D(tDiffuse, sampleUv);
      vec3 col = max(texel.rgb, vec3(0.0));
      // Ultra-subtle optical dispersion strictly along the peak shock compression line
      if (shockEdgeGlow > 0.02) {
        vec2 chromaOff = shockDir * (abs(shockDisp) * 0.28 + texelStep.x * 0.65);
        float cR = max(texture2D(tDiffuse, clamp(sampleUv + chromaOff, vec2(0.001), vec2(0.999))).r, 0.0);
        float cB = max(texture2D(tDiffuse, clamp(sampleUv - chromaOff, vec2(0.001), vec2(0.999))).b, 0.0);
        col.r = mix(col.r, cR, 0.55);
        col.b = mix(col.b, cB, 0.55);
      }
      // Relativistic prism split along Einstein Ring photon edge (warm gold inside, cyan-violet outside)
      if (singChroma > 0.0005) {
        vec2 sOff = singDir * singChroma;
        float sR = max(texture2D(tDiffuse, clamp(sampleUv + sOff, vec2(0.001), vec2(0.999))).r, 0.0);
        float sB = max(texture2D(tDiffuse, clamp(sampleUv - sOff, vec2(0.001), vec2(0.999))).b, 0.0);
        col.r = mix(col.r, sR, 0.65);
        col.b = mix(col.b, sB, 0.65);
      }

      // Single-pass neighbor taps shared between perceptual FXAA-lite edge AA and micro-sharpen
      vec3 n = max(texture2D(tDiffuse, clamp(sampleUv + vec2(0.0, texelStep.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
      vec3 s = max(texture2D(tDiffuse, clamp(sampleUv - vec2(0.0, texelStep.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
      vec3 e = max(texture2D(tDiffuse, clamp(sampleUv + vec2(texelStep.x, 0.0), vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
      vec3 w = max(texture2D(tDiffuse, clamp(sampleUv - vec2(texelStep.x, 0.0), vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
      vec3 avgCross = (n + s + e + w) * 0.25;

      float lM = perceptualLuma(col);
      float lN = perceptualLuma(n);
      float lS = perceptualLuma(s);
      float lE = perceptualLuma(e);
      float lW = perceptualLuma(w);
      float lMin = min(lM, min(min(lN, lS), min(lE, lW)));
      float lMax = max(lM, max(max(lN, lS), max(lE, lW)));
      float contrast = lMax - lMin;

      // Perceptual FXAA-lite strictly along high-contrast edges (iron railings, branches, silhouettes)
      if (contrast > max(0.045, lMax * 0.14)) {
        float dirH = abs((lW + lE) - 2.0 * lM);
        float dirV = abs((lN + lS) - 2.0 * lM);
        vec2 blendDir = dirH > dirV ? vec2(0.0, texelStep.y) : vec2(texelStep.x, 0.0);
        float edgeBlend = smoothstep(0.045, 0.28, contrast) * 0.58;
        vec3 along = 0.5 * (
          max(texture2D(tDiffuse, clamp(sampleUv + blendDir, vec2(0.001), vec2(0.999))).rgb, vec3(0.0)) +
          max(texture2D(tDiffuse, clamp(sampleUv - blendDir, vec2(0.001), vec2(0.999))).rgb, vec3(0.0))
        );
        col = mix(col, mix(along, avgCross, 0.35), edgeBlend);
      } else if (uSharpenStrength > 0.005) {
        // Gentle optical micro-sharpen on interior surfaces (brick mortar & bark grain)
        vec3 detail = clamp(col - avgCross, vec3(-0.22), vec3(0.22));
        col = max(col + detail * uSharpenStrength, vec3(0.0));
      }

      // Authentic celluloid warm halation bleed strictly around intense HDR flames & needle sparks
      if (uHalationStrength > 0.005) {
        vec2 hr = texelStep * 5.2;
        vec3 hSum =
          halationTap(sampleUv + vec2( hr.x,  hr.y)) +
          halationTap(sampleUv + vec2(-hr.x,  hr.y)) +
          halationTap(sampleUv + vec2( hr.x, -hr.y)) +
          halationTap(sampleUv + vec2(-hr.x, -hr.y));
        col += (hSum * 0.25) * vec3(1.0, 0.29, 0.08) * uHalationStrength;
      }

      // Delicate filmic split-toning in linear HDR: cool slate-blue shadows, warm amber highlights
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.02, 0.28, lum);
      float highlightMask = smoothstep(0.55, 1.85, lum);
      col *= mix(vec3(1.0), vec3(0.95, 0.985, 1.06), shadowMask * 0.35);
      col *= mix(vec3(1.0), vec3(1.045, 1.01, 0.96), highlightMask * 0.26);

      // Subtle atmospheric lift during lightning strikes (never blows out highlights)
      col += vec3(0.012, 0.018, 0.032) * clamp(uLightningLift, 0.0, 1.0);
      // Crisp refractive sheen along the supersonic shock crest & prompt thermal flash
      if (shockEdgeGlow > 0.004) {
        col += vec3(0.75, 0.88, 1.08) * shockEdgeGlow;
      }
      if (abs(uShockFlash) > 0.004) {
        if (uShockFlash > 0.0) {
          float f = clamp(uShockFlash, 0.0, 1.35);
          // Brief camera sensor bleach + slight desaturation during peak nuclear flash
          float fLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(col, vec3(fLum), clamp(f * 0.42, 0.0, 0.55));
          col = col * (1.0 + f * 1.45) + vec3(0.38, 0.42, 0.54) * f * 0.78;
        } else {
          // Brief dark dust-occlusion dip right after the blinding prompt flash
          float d = clamp(-uShockFlash, 0.0, 0.55);
          col *= (1.0 - d * 0.62);
        }
      }

      // Apply localized gravity-well moonlight absorption (exact void & photon rings are drawn by 3D raymarch!)
      if (singDimMask > 0.003) {
        col *= (1.0 - singDimMask);
      }

      // Soft optical lens vignette framing the forest horizon without darkening gameplay readability
      vec2 centered = vUv - 0.5;
      float distSq = dot(centered * vec2(1.08, 0.96), centered * vec2(1.08, 0.96));
      float vig = 1.0 - smoothstep(0.18, 0.76, distSq) * uVignetteStrength;
      col *= vig;

      // Ultra-fine animated analog grain (stronger subtly in deep shadows, near-zero on bright sky)
      float g = filmHash(gl_FragCoord.xy + fract(uTime * 13.37) * 197.0) - 0.5;
      float gMask = mix(1.0, 0.35, smoothstep(0.08, 0.65, lum));
      col += g * uGrainStrength * gMask * (0.04 + lum * 0.14);

      gl_FragColor = vec4(max(col, vec3(0.0)), texel.a);
      #ifdef LINEAR_TONE_MAPPING
        gl_FragColor.rgb = LinearToneMapping(gl_FragColor.rgb);
      #elif defined(REINHARD_TONE_MAPPING)
        gl_FragColor.rgb = ReinhardToneMapping(gl_FragColor.rgb);
      #elif defined(CINEON_TONE_MAPPING)
        gl_FragColor.rgb = CineonToneMapping(gl_FragColor.rgb);
      #elif defined(ACES_FILMIC_TONE_MAPPING)
        gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb);
      #elif defined(AGX_TONE_MAPPING)
        gl_FragColor.rgb = AgXToneMapping(gl_FragColor.rgb);
      #elif defined(NEUTRAL_TONE_MAPPING)
        gl_FragColor.rgb = NeutralToneMapping(gl_FragColor.rgb);
      #elif defined(CUSTOM_TONE_MAPPING)
        gl_FragColor.rgb = CustomToneMapping(gl_FragColor.rgb);
      #endif
      #ifdef SRGB_TRANSFER
        gl_FragColor = sRGBTransferOETF(gl_FragColor);
      #endif
    }
  `,
};

export class UmbraPostPipeline {
  public readonly composer: EffectComposer;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly depthTex1: THREE.DepthTexture;
  private readonly gtaoPass: OpaqueOnlyGTAOPass;
  private readonly fogPass: VolumetricFogPass;
  private readonly vfxOverlayPass: VolumetricVfxOverlayPass;
  private readonly finishPass: ShaderPass;
  private _highQuality: boolean;
  private _outputColorSpace: string | null = null;
  private _toneMapping: THREE.ToneMapping | null = null;
  private _lastPW = 0;
  private _lastPH = 0;
  private _lastAoW = 0;
  private _lastAoH = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    highQuality: boolean,
    groundHeightAt: (x: number, z: number) => number
  ) {
    this.renderer = renderer;
    this._highQuality = highQuality;
    const pr = renderer.getPixelRatio();
    const { pixelWidth: pw, pixelHeight: ph } = computePhysicalSize(width, height, pr);
    const aoScale = highQuality ? 0.5 : 0.42;
    const { width: aoW, height: aoH } = computeAoSize(pw, ph, aoScale);
    this._lastPW = pw;
    this._lastPH = ph;
    this._lastAoW = aoW;
    this._lastAoH = aoH;

    // Separate 1:1 full-resolution DepthTextures on both ping-pong targets -> zero feedback loops!
    this.depthTex1 = new THREE.DepthTexture(pw, ph, THREE.UnsignedIntType);
    this.depthTex1.format = THREE.DepthFormat;
    this.depthTex1.minFilter = THREE.NearestFilter;
    this.depthTex1.magFilter = THREE.NearestFilter;

    // Perceptual FXAA-lite in finishPass smooths edges without HalfFloat MSAA or 3-pass SMAA overhead
    this.renderTarget = new THREE.WebGLRenderTarget(pw, ph, {
      type: THREE.HalfFloatType,
      samples: 0,
      depthTexture: this.depthTex1,
    });

    // Keep EffectComposer internal pixelRatio at 1 and always pass exact floored physical (pw, ph)
    // so ping-pong targets never overshoot or acquire fractional dimensions.
    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(1);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // Full-resolution 1:1 depth-aware raymarched volumetric valley fog (reads RenderPass readBuffer.depthTexture,
    // writes to separate writeBuffer -> zero WebGL feedback loops & zero billboard cuts on pillars/fences/walls!)
    this.fogPass = new VolumetricFogPass(groundHeightAt, highQuality);
    this.composer.addPass(this.fogPass);

    // Subtle opaque-only contact ambient occlusion grounding trunks, boulders, gate plinths, bridges & boots.
    // Push directly into composer.passes so addPass() doesn't inflate GTAO targets to full (pw, ph).
    this.gtaoPass = new OpaqueOnlyGTAOPass(scene, camera, aoW, aoH);
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = highQuality ? 0.66 : 0.52;
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.62,
      distanceExponent: 1.5,
      thickness: 1.2,
      scale: 1.0,
      samples: highQuality ? 8 : 6,
      distanceFallOff: 1.0,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10.0,
      depthPhi: 2.0,
      normalPhi: 3.0,
      radius: 4.0,
      radiusExponent: 1.0,
      rings: 1.0,
      samples: highQuality ? 6 : 4,
    });
    this.composer.passes.push(this.gtaoPass);

    // Draw volumetric VFX (smoke, fire, plumes, sparks, lightning, zenith vortex) AFTER fog & GTAO
    // directly into rt1 using its untouched 1:1 opaque scene depthTexture (zero extra RT, zero X-ray cuts).
    this.vfxOverlayPass = new VolumetricVfxOverlayPass(scene, camera);
    this.composer.passes.push(this.vfxOverlayPass);

    const finishMat = new THREE.RawShaderMaterial({
      name: CinematicFinishShader.name,
      uniforms: THREE.UniformsUtils.clone(CinematicFinishShader.uniforms),
      vertexShader: CinematicFinishShader.vertexShader,
      fragmentShader: CinematicFinishShader.fragmentShader,
    });
    this.finishPass = new ShaderPass(finishMat);
    this.finishPass.uniforms.uResolution.value.set(pw, ph);
    this.finishPass.uniforms.uInvResolution.value.set(1 / pw, 1 / ph);
    this.finishPass.uniforms.uSharpenStrength.value = highQuality ? 0.12 : 0.06;
    this.syncFinishOutputDefines();
    this.composer.addPass(this.finishPass);
  }

  private syncFinishOutputDefines(): void {
    const mat = this.finishPass.material as THREE.ShaderMaterial;
    this.finishPass.uniforms.toneMappingExposure.value = this.renderer.toneMappingExposure;
    if (this._outputColorSpace === this.renderer.outputColorSpace && this._toneMapping === this.renderer.toneMapping) {
      return;
    }
    this._outputColorSpace = this.renderer.outputColorSpace;
    this._toneMapping = this.renderer.toneMapping;
    const defines: Record<string, string> = {};
    if (THREE.ColorManagement.getTransfer(this.renderer.outputColorSpace as THREE.ColorSpace) === THREE.SRGBTransfer) {
      defines.SRGB_TRANSFER = '';
    }
    if (this._toneMapping === THREE.LinearToneMapping) defines.LINEAR_TONE_MAPPING = '';
    else if (this._toneMapping === THREE.ReinhardToneMapping) defines.REINHARD_TONE_MAPPING = '';
    else if (this._toneMapping === THREE.CineonToneMapping) defines.CINEON_TONE_MAPPING = '';
    else if (this._toneMapping === THREE.ACESFilmicToneMapping) defines.ACES_FILMIC_TONE_MAPPING = '';
    else if (this._toneMapping === THREE.AgXToneMapping) defines.AGX_TONE_MAPPING = '';
    else if (this._toneMapping === THREE.NeutralToneMapping) defines.NEUTRAL_TONE_MAPPING = '';
    else if (this._toneMapping === THREE.CustomToneMapping) defines.CUSTOM_TONE_MAPPING = '';
    mat.defines = defines;
    mat.needsUpdate = true;
  }

  public invalidateAOCache(): void {
    this.gtaoPass.invalidateCache();
  }

  public update(time: number, lightningFlash: number): void {
    this.finishPass.uniforms.uTime.value = time;
    this.finishPass.uniforms.uLightningLift.value = lightningFlash;
  }

  /** Modulates fire-only warm halation & rising heat-haze distortion by active fire heat [0..1]. */
  public setFireOptics(heat01: number): void {
    const h = Math.max(0, Math.min(1, heat01));
    this.finishPass.uniforms.uHalationStrength.value = h * (this._highQuality ? 0.34 : 0.24);
    this.finishPass.uniforms.uHeatHazeStrength.value = h * (this._highQuality ? 0.72 : 0.45);
  }

  /** Drives single-pass screen-space optical shockwave refraction & thermal radiation flash. */
  public setShockwaveOptics(params: {
    centerX: number;
    centerY: number;
    radius: number;
    width: number;
    strength: number;
    aspect: number;
    flash: number;
  }): void {
    const u = this.finishPass.uniforms;
    u.uShockCenter.value.set(params.centerX, params.centerY);
    u.uShockRadius.value = params.radius;
    u.uShockWidth.value = params.width;
    u.uShockStrength.value = Math.max(0, Math.min(1.4, params.strength));
    u.uShockAspect.value = Math.max(0.25, params.aspect);
    u.uShockFlash.value = Math.max(-0.55, Math.min(1.35, params.flash));
  }

  /** Drives single-pass screen-space Kerr frame-drag lensing & GW ripples (zero cost when idle). */
  public setSingularityOptics(params: {
    centerX: number;
    centerY: number;
    radius: number;
    strength: number;
    aspect: number;
    jet: number;
    spin?: number;
    ripple?: number;
    pinch?: number;
  }): void {
    const u = this.finishPass.uniforms;
    u.uSingCenter.value.set(params.centerX, params.centerY);
    u.uSingRadius.value = Math.max(0, Math.min(0.45, params.radius));
    u.uSingStrength.value = Math.max(0, Math.min(1.35, params.strength));
    u.uSingAspect.value = Math.max(0.25, params.aspect);
    u.uSingJet.value = Math.max(0, Math.min(1.0, params.jet));
    u.uSingSpin.value = Math.max(0, Math.min(1.2, params.spin ?? 0));
    u.uSingRipple.value = Math.max(0, Math.min(1.2, params.ripple ?? 0));
    u.uSingPinch.value = Math.max(0, Math.min(1.0, params.pinch ?? 0));
  }

  public updateFog(params: VolumetricFogUpdateParams): void {
    this.fogPass.update(params);
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    const { pixelWidth: pw, pixelHeight: ph } = computePhysicalSize(width, height, pixelRatio);
    const aoScale = this._highQuality ? 0.5 : 0.42;
    const { width: aoW, height: aoH } = computeAoSize(pw, ph, aoScale);
    if (
      pw === this._lastPW &&
      ph === this._lastPH &&
      aoW === this._lastAoW &&
      aoH === this._lastAoH
    ) {
      return;
    }

    if (pw !== this._lastPW || ph !== this._lastPH) {
      this._lastPW = pw;
      this._lastPH = ph;
      // Resize each target exactly once at integer physical resolution (no triple FBO churn).
      this.composer.renderTarget1.setSize(pw, ph);
      this.composer.renderTarget2.setSize(pw, ph);
      this.fogPass.setSize(pw, ph);
      this.finishPass.setSize(pw, ph);
      this.finishPass.uniforms.uResolution.value.set(pw, ph);
      this.finishPass.uniforms.uInvResolution.value.set(1 / pw, 1 / ph);
    }

    if (aoW !== this._lastAoW || aoH !== this._lastAoH) {
      this._lastAoW = aoW;
      this._lastAoH = aoH;
      this.gtaoPass.setSize(aoW, aoH);
    }
  }

  public setQuality(highQuality: boolean): void {
    this._highQuality = highQuality;
    this.fogPass.setQuality(highQuality);
    this.gtaoPass.blendIntensity = highQuality ? 0.66 : 0.52;
    this.gtaoPass.updateGtaoMaterial({ samples: highQuality ? 8 : 6 });
    this.gtaoPass.updatePdMaterial({ rings: 1.0, samples: highQuality ? 6 : 4 });
    const aoScale = highQuality ? 0.5 : 0.42;
    if (this._lastPW > 0 && this._lastPH > 0) {
      const { width: aoW, height: aoH } = computeAoSize(this._lastPW, this._lastPH, aoScale);
      if (aoW !== this._lastAoW || aoH !== this._lastAoH) {
        this._lastAoW = aoW;
        this._lastAoH = aoH;
        this.gtaoPass.setSize(aoW, aoH);
      }
    }
    this.finishPass.uniforms.uSharpenStrength.value = highQuality ? 0.12 : 0.06;
    this.finishPass.uniforms.uHalationStrength.value = 0.0;
  }

  public render(): void {
    this.syncFinishOutputDefines();
    this.composer.render();
  }

  public dispose(): void {
    // Stock GTAOPass.dispose() omits gtaoMaterial & blendMaterial in r187
    this.gtaoPass.gtaoMaterial?.dispose();
    this.gtaoPass.blendMaterial?.dispose();
    this.gtaoPass.dispose();
    this.fogPass.dispose();
    this.finishPass.material.dispose();
    this.depthTex1.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
  }
}
