import * as THREE from 'three';
import type { TextureLibrary } from './textures';
import { LANDMARK_POSITIONS, groundHeightAt } from './physics';
import type { EnemyArchetype, InteractableKind } from './types';
import {
  createRealisticFlame,
  type RealisticFlameHandle,
} from './vfx';
import {
  applyCameraFadeDither,
  applyWeatherSurfaceUniforms,
  type WeatherSurfaceUniforms,
} from './atmosphere/surfaceWetness';
import {
  buildRealisticBatteryPack,
  buildRealisticFlashlight,
  buildRealisticFuseRelay,
} from './props/realisticProps';

export interface MaterialBank {
  stone: THREE.MeshPhysicalMaterial;
  darkStone: THREE.MeshPhysicalMaterial;
  wood: THREE.MeshPhysicalMaterial;
  roofShingle: THREE.MeshPhysicalMaterial;
  rustIron: THREE.MeshPhysicalMaterial;
  brass: THREE.MeshPhysicalMaterial;
  bark: THREE.MeshStandardMaterial;
  pineNeedles: THREE.MeshStandardMaterial;
  fernMat: THREE.MeshStandardMaterial;
  rock: THREE.MeshPhysicalMaterial;
  lanternGlass: THREE.MeshPhysicalMaterial;
  lanternGlowMat: THREE.SpriteMaterial;
  lanternFlame: THREE.MeshBasicMaterial;
  beaconRed: THREE.MeshBasicMaterial;
  beaconOff: THREE.MeshStandardMaterial;
  fuseCore: THREE.MeshStandardMaterial;
  batteryBody: THREE.MeshStandardMaterial;
  flesh: THREE.MeshPhysicalMaterial;
  shroud: THREE.MeshPhysicalMaterial;
  houndSkin: THREE.MeshPhysicalMaterial;
  eyeGlow: THREE.MeshBasicMaterial;
  sentinelEye: THREE.MeshBasicMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  windowGlow: THREE.Material;
  dispose: () => void;
}

export function createMaterialBank(
  tex: TextureLibrary,
  weatherUniforms?: WeatherSurfaceUniforms
): MaterialBank {
  const stone = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.stone.map,
    normalMap: tex.stone.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: tex.stone.roughnessMap,
    roughness: 0.9,
    metalness: 0.04,
    clearcoat: 0.22, // Rain-slicked masonry catches warm lantern bounce & moon rim
    clearcoatRoughness: 0.42,
  });

  const darkStone = new THREE.MeshPhysicalMaterial({
    color: 0x9ca3ab,
    map: tex.stone.map,
    normalMap: tex.stone.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: tex.stone.roughnessMap,
    roughness: 0.84,
    metalness: 0.08,
    clearcoat: 0.28,
    clearcoatRoughness: 0.36,
  });

  const wood = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.wood.map,
    normalMap: tex.wood.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: tex.wood.roughnessMap,
    roughness: 0.86,
    metalness: 0.02,
    clearcoat: 0.14,
    clearcoatRoughness: 0.48,
  });

  const roofShingle = new THREE.MeshPhysicalMaterial({
    color: 0x626973,
    map: tex.wood.map,
    normalMap: tex.wood.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.48, // Wet slate/wood shingles gleam faintly under moonlight & lightning
    metalness: 0.1,
    clearcoat: 0.42,
    clearcoatRoughness: 0.28,
  });

  const rustIron = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.rustMetal.map,
    normalMap: tex.rustMetal.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: tex.rustMetal.roughnessMap,
    roughness: 0.66,
    metalness: 0.86,
    clearcoat: 0.38, // Wet rainwater film over pitted iron
    clearcoatRoughness: 0.2,
  });

  const brass = new THREE.MeshPhysicalMaterial({
    color: 0xc2954d,
    roughness: 0.32,
    metalness: 0.92,
    clearcoat: 0.42,
    clearcoatRoughness: 0.18,
  });

  const bark = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.bark.map,
    normalMap: tex.bark.normalMap,
    normalScale: new THREE.Vector2(1.75, 1.75),
    roughnessMap: tex.bark.roughnessMap,
    roughness: 0.92,
    metalness: 0.0,
  });

  // Living storm-sway shader injected cleanly into pine foliage & ferns (zero CPU overhead!)
  const injectWindSway = (
    mat: THREE.MeshStandardMaterial,
    amp: number,
    axisScale: number,
    useZ = false
  ) => {
    mat.userData.uTime = { value: 0 };
    mat.customProgramCacheKey = () => `umbra_wind_sway_${amp.toFixed(4)}_${axisScale.toFixed(3)}_${useZ ? 1 : 0}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = mat.userData.uTime;
      shader.uniforms.uWindVec = weatherUniforms ? weatherUniforms.uWindVec : { value: new THREE.Vector2(-3.0, -1.5) };
      shader.uniforms.uGustTurb = weatherUniforms ? weatherUniforms.uGustTurb : { value: 0.5 };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform vec2 uWindVec;
           uniform float uGustTurb;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vec3 wpWind = vec3(0.0);
           #ifdef USE_INSTANCING
             wpWind = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
           #else
             wpWind = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
           #endif
           float hWeight = clamp(${useZ ? 'position.z' : 'position.y'} * ${axisScale.toFixed(3)}, 0.0, 1.0);
           float wAmp = 0.35 + uGustTurb * 1.15;
           vec2 wDir = normalize(uWindVec + vec2(0.001, 0.0));
           float gust = (sin(uTime * 1.45 + wpWind.x * 0.22 + wpWind.z * 0.17) * 0.65
                       + sin(uTime * 2.95 + wpWind.z * 0.41 + position.x * 0.8) * 0.35) * wAmp;
           transformed.x += (gust * 0.85 + wDir.x * 0.28 * uGustTurb) * hWeight * ${amp.toFixed(4)};
           transformed.y += cos(uTime * 1.75 + wpWind.z * 0.27 + position.z * 0.5) * hWeight * ${(amp * (useZ ? 0.38 : 0.0)).toFixed(4)} * wAmp;
           transformed.z += (cos(uTime * 1.15 + wpWind.x * 0.19) * 0.55 + wDir.y * 0.28 * uGustTurb) * hWeight * ${amp.toFixed(4)};`
        );
    };
  };

  const pineNeedles = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.pineBranch,
    alphaTest: 0.36,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  injectWindSway(pineNeedles, 0.22, 0.32, true);

  const fernMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.fern,
    alphaTest: 0.35,
    roughness: 0.58,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  injectWindSway(fernMat, 0.085, 1.25, false);

  const rock = new THREE.MeshPhysicalMaterial({
    color: 0x767d85,
    map: tex.stone.map,
    normalMap: tex.stone.normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughnessMap: tex.stone.roughnessMap,
    roughness: 0.62,
    metalness: 0.05,
    clearcoat: 0.3,
    clearcoatRoughness: 0.32,
  });

  const lanternGlass = new THREE.MeshPhysicalMaterial({
    color: 0xffeed6,
    emissive: 0xff8a2b,
    emissiveIntensity: 0.16,
    roughness: 0.08,
    metalness: 0.06,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  });

  const lanternFlame = new THREE.MeshBasicMaterial({ color: 0xffe4ad });
  const beaconRed = new THREE.MeshBasicMaterial({ color: 0xff2b2b });
  const beaconOff = new THREE.MeshStandardMaterial({ color: 0x3b1515, roughness: 0.3 });

  const fuseCore = new THREE.MeshStandardMaterial({
    color: 0xffdfa2,
    emissive: 0xffa63d,
    emissiveIntensity: 2.2,
    roughness: 0.15,
    metalness: 0.25,
  });

  const batteryBody = new THREE.MeshStandardMaterial({
    color: 0x67b5a8,
    emissive: 0x266e64,
    emissiveIntensity: 0.9,
    roughness: 0.32,
    metalness: 0.6,
  });

  // Advanced wet organic PBR for Stalker
  const flesh = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.flesh.map,
    normalMap: tex.flesh.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: tex.flesh.roughnessMap,
    roughness: 0.44,
    metalness: 0.04,
    clearcoat: 0.58, // Wet rain-slicked pale horror skin
    clearcoatRoughness: 0.22,
  });

  // Tattered cloth shroud with velvet sheen
  const shroud = new THREE.MeshPhysicalMaterial({
    color: 0x1e2024,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.72,
    sheenColor: new THREE.Color(0x4c586b),
    sheenRoughness: 0.65,
    side: THREE.DoubleSide,
  });

  // Obsidian rain-slicked Hound skin
  const houndSkin = new THREE.MeshPhysicalMaterial({
    color: 0x242022,
    normalMap: tex.flesh.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.34,
    metalness: 0.12,
    clearcoat: 0.78,
    clearcoatRoughness: 0.18,
  });

  const eyeGlow = new THREE.MeshBasicMaterial({ color: 0xffe9b5 });
  const sentinelEye = new THREE.MeshBasicMaterial({ color: 0x9be2ff });
  const windowGlow = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: weatherUniforms ? weatherUniforms.uWeatherTime : { value: 0 },
      uRainIntensity: weatherUniforms ? weatherUniforms.uRainIntensity : { value: 0.65 },
      uMoonDir: weatherUniforms ? weatherUniforms.uMoonDir : { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
      uMoonColor: weatherUniforms ? weatherUniforms.uMoonColor : { value: new THREE.Color(0x8bb2e6) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uRainIntensity;
      uniform vec3 uMoonDir;
      uniform vec3 uMoonColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float winHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndotv = abs(dot(N, V));
        float fresnel = pow(1.0 - ndotv, 3.0);

        // Subtle interior parallax depth behind glass (curtain/rafter/mullion silhouette)
        vec2 pUv = vUv + (vec2(V.x, V.y) * 0.085);
        float mullionX = 1.0 - smoothstep(0.025, 0.055, abs(fract(vUv.x * 2.0 + 0.5) - 0.5));
        float mullionY = 1.0 - smoothstep(0.025, 0.055, abs(fract(vUv.y * 2.0 + 0.5) - 0.5));
        float woodBars = clamp(max(mullionX, mullionY) * 0.85, 0.0, 0.85);

        float drapeL = smoothstep(0.28, 0.04, pUv.x + sin(pUv.y * 9.0) * 0.025);
        float drapeR = smoothstep(0.72, 0.96, pUv.x - sin(pUv.y * 8.5 + 1.1) * 0.025);
        float curtains = clamp(drapeL + drapeR, 0.0, 0.72);

        // Warm hearth / candle interior bounce with organic flicker
        float flicker = 0.86
          + sin(uTime * 5.3 + vWorldPos.x * 1.7) * 0.075
          + cos(uTime * 11.7 + vWorldPos.z * 2.3) * 0.045;
        vec2 center = vUv - vec2(0.5, 0.44);
        float glowCore = exp(-dot(center * vec2(1.4, 1.8), center * vec2(1.4, 1.8)) * 3.1);
        vec3 warmCol = mix(vec3(0.42, 0.16, 0.045), vec3(1.55, 0.82, 0.28), glowCore) * flicker;
        warmCol *= mix(0.68, 1.12, smoothstep(1.0, 0.15, vUv.y));
        warmCol *= (1.0 - curtains * 0.62) * (1.0 - woodBars * 0.78);

        // Animated rainwater streaks sliding down outer glass pane
        float rCol = floor(vUv.x * 26.0);
        float rRnd = winHash(vec2(rCol, 19.3));
        float rSpeed = 0.45 + rRnd * 0.55;
        float rY = fract(vUv.y + uTime * rSpeed + rRnd * 7.0);
        float rDrop = smoothstep(0.14, 0.0, abs(fract(vUv.x * 26.0) - 0.5))
                    * smoothstep(0.0, 0.08, rY) * smoothstep(0.42, 0.05, rY);
        float rainSheen = rDrop * uRainIntensity;

        // Moonlight grazing Fresnel reflection on wet glass + raindrop glint
        vec3 moonRef = uMoonColor * (0.14 + 0.52 * fresnel + rainSheen * 0.75) * max(0.2, 0.5 + 0.5 * dot(N, normalize(uMoonDir)));
        vec3 col = warmCol * (1.0 + rainSheen * 0.32) + moonRef;
        float alpha = clamp(0.84 + woodBars * 0.12 + fresnel * 0.08, 0.0, 0.96);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const contactShadow = new THREE.MeshBasicMaterial({
    map: tex.contactShadow,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });

  const lanternGlowMat = new THREE.SpriteMaterial({
    map: tex.lanternGlow,
    color: 0xffb363,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // Wire shared dynamic weather surface wetness, cloud shadows & height fog to outdoor materials
  if (weatherUniforms) {
    applyWeatherSurfaceUniforms(stone, weatherUniforms, { porosity: 0.78, puddleAmount: 0.55, enableRipples: true });
    applyWeatherSurfaceUniforms(darkStone, weatherUniforms, { porosity: 0.72, puddleAmount: 0.65, enableRipples: true });
    applyWeatherSurfaceUniforms(wood, weatherUniforms, { porosity: 0.85, puddleAmount: 0.35, enableRipples: true });
    applyWeatherSurfaceUniforms(roofShingle, weatherUniforms, { porosity: 0.55, puddleAmount: 0.25, enableRipples: false });
    applyWeatherSurfaceUniforms(rustIron, weatherUniforms, { porosity: 0.12, puddleAmount: 0.15, enableRipples: false });
    applyWeatherSurfaceUniforms(bark, weatherUniforms, { porosity: 0.82, puddleAmount: 0.0, enableRipples: false });
    applyWeatherSurfaceUniforms(rock, weatherUniforms, { porosity: 0.65, puddleAmount: 0.55, enableRipples: true });
    applyWeatherSurfaceUniforms(flesh, weatherUniforms, { porosity: 0.35, puddleAmount: 0.0, enableRipples: false });
    applyWeatherSurfaceUniforms(houndSkin, weatherUniforms, { porosity: 0.28, puddleAmount: 0.0, enableRipples: false });

    // Dissolve static clearing trees/branches/ferns/boulders only when blocking the camera-to-target sightline
    applyCameraFadeDither(bark, weatherUniforms, 'mod_cf_bark');
    applyCameraFadeDither(pineNeedles, weatherUniforms, 'mod_cf_pine');
    applyCameraFadeDither(fernMat, weatherUniforms, 'mod_cf_fern');
    applyCameraFadeDither(rock, weatherUniforms, 'mod_cf_rock');
  }

  const all = [
    stone, darkStone, wood, roofShingle, rustIron, brass, bark, pineNeedles, fernMat, rock,
    lanternGlass, lanternGlowMat, lanternFlame, beaconRed, beaconOff, fuseCore, batteryBody,
    flesh, shroud, houndSkin, eyeGlow, sentinelEye, contactShadow, windowGlow,
  ];
  return {
    stone, darkStone, wood, roofShingle, rustIron, brass, bark, pineNeedles, fernMat, rock,
    lanternGlass, lanternGlowMat, lanternFlame, beaconRed, beaconOff, fuseCore, batteryBody,
    flesh, shroud, houndSkin, eyeGlow, sentinelEye, contactShadow, windowGlow,
    dispose: () => {
      all.forEach((m) => m.dispose());
    },
  };
}

function addShadowDisc(parent: THREE.Object3D, mat: THREE.Material, radius: number, yOffset = 0.03): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CircleGeometry(radius, 18), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = yOffset;
  m.renderOrder = 1;
  parent.add(m);
  return m;
}

/** Museum-grade composite vintage brass & rusted-iron hurricane oil lantern with ultra-realistic animated GLSL flame */
export function buildOilLantern(mat: MaterialBank, postHeight = 2.6, phase = 0): {
  group: THREE.Group;
  flame: THREE.Group;
  flameHandle: RealisticFlameHandle;
  glass: THREE.Mesh;
  pivot: THREE.Group;
} {
  const group = new THREE.Group();

  // Weathered stone plinth & timber post
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.35, 8), mat.darkStone);
  base.position.y = 0.175;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.095, postHeight, 8), mat.wood);
  post.position.y = postHeight / 2;
  post.castShadow = true;
  group.add(post);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.07, 0.07), mat.rustIron);
  arm.position.set(0.32, postHeight - 0.14, 0);
  arm.castShadow = true;
  group.add(arm);

  const brace = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 0.05), mat.rustIron);
  brace.position.set(0.18, postHeight - 0.32, 0);
  brace.rotation.z = Math.PI * 0.25;
  group.add(brace);

  // Hanging lantern pivot (sways gently in storm wind!)
  const pivot = new THREE.Group();
  pivot.position.set(0.62, postHeight - 0.18, 0);
  group.add(pivot);

  // Linked forged hanging chain
  for (let i = 0; i < 3; i++) {
    const link = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0055, 6, 12), mat.rustIron);
    link.position.y = -0.045 - i * 0.052;
    link.rotation.y = i % 2 === 0 ? 0 : Math.PI / 2;
    pivot.add(link);
  }
  const topRing = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.006, 6, 14), mat.rustIron);
  topRing.position.y = -0.195;
  pivot.add(topRing);

  // Ventilated stepped chimney hood cap
  const hoodTop = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.068, 0.055, 12), mat.rustIron);
  hoodTop.position.y = -0.228;
  pivot.add(hoodTop);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.175, 0.095, 12), mat.rustIron);
  cap.position.y = -0.268;
  pivot.add(cap);
  const capRim = new THREE.Mesh(new THREE.TorusGeometry(0.168, 0.009, 6, 20), mat.brass);
  capRim.rotation.x = Math.PI / 2;
  capRim.position.y = -0.312;
  pivot.add(capRim);

  // Bulging crystal-clear vintage hurricane glass globe (LatheGeometry!)
  const globePts = [
    new THREE.Vector2(0.088, -0.525),
    new THREE.Vector2(0.118, -0.465),
    new THREE.Vector2(0.124, -0.415),
    new THREE.Vector2(0.114, -0.365),
    new THREE.Vector2(0.082, -0.312),
  ];
  const glassGeo = new THREE.LatheGeometry(globePts, 20);
  const glass = new THREE.Mesh(glassGeo, mat.lanternGlass);
  glass.renderOrder = 10;
  pivot.add(glass);

  // Subtle smoked soot ring at upper chimney neck inside glass
  const sootMat = new THREE.MeshBasicMaterial({
    color: 0x160f0a,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sootBand = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.098, 0.052, 16, 1, true), sootMat);
  sootBand.position.y = -0.335;
  pivot.add(sootBand);

  // 4 curved protective iron wire cage ribs + waist hoop
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(ca * 0.145, -0.312, sa * 0.145),
      new THREE.Vector3(ca * 0.142, -0.418, sa * 0.142),
      new THREE.Vector3(ca * 0.132, -0.525, sa * 0.132),
    ]);
    pivot.add(new THREE.Mesh(new THREE.TubeGeometry(ribCurve, 8, 0.0055, 5, false), mat.rustIron));
  }
  const guardRing = new THREE.Mesh(new THREE.TorusGeometry(0.138, 0.0055, 6, 20), mat.rustIron);
  guardRing.rotation.x = Math.PI / 2;
  guardRing.position.y = -0.422;
  pivot.add(guardRing);

  // Turned brass oil reservoir fount, filler cap, burner gallery & wick-adjust thumbwheel!
  const fountPts = [
    new THREE.Vector2(0.004, -0.595),
    new THREE.Vector2(0.118, -0.595),
    new THREE.Vector2(0.138, -0.57),
    new THREE.Vector2(0.142, -0.54),
    new THREE.Vector2(0.125, -0.522),
    new THREE.Vector2(0.068, -0.512),
    new THREE.Vector2(0.056, -0.492),
    new THREE.Vector2(0.004, -0.492),
  ];
  const pan = new THREE.Mesh(new THREE.LatheGeometry(fountPts, 18), mat.brass);
  pivot.add(pan);

  // Brass wick slot cone rising cleanly from burner gallery
  const burnerCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.048, 0.026, 12), mat.brass);
  burnerCollar.position.y = -0.482;
  pivot.add(burnerCollar);

  // Tiny knurled wick-adjuster stem & thumbwheel protruding slightly off brass burner
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.14, 6), mat.brass);
  stem.rotation.z = Math.PI / 2;
  stem.position.set(0.075, -0.502, 0.02);
  pivot.add(stem);
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.007, 10), mat.brass);
  wheel.rotation.z = Math.PI / 2;
  wheel.position.set(0.145, -0.502, 0.02);
  pivot.add(wheel);

  // Oil filler cap plug on reservoir shoulder
  const fillCap = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.022, 10), mat.brass);
  fillCap.position.set(-0.095, -0.515, 0.048);
  pivot.add(fillCap);

  // ULTRA-REALISTIC ANIMATED VOLUMETRIC GLSL OIL FLAME sitting precisely on the braided wick!
  const flameHandle = createRealisticFlame({
    height: 0.118,
    width: 0.054,
    phase,
    showWick: true,
    showGlow: true,
    glowScale: 0.34,
    brightness: 1.55,
  });
  flameHandle.group.position.set(0, -0.472, 0);
  pivot.add(flameHandle.group);

  // Subtle outer mist glow around the hanging lantern without glaring bloom halo
  const haloMat = mat.lanternGlowMat.clone();
  haloMat.opacity = 0.12;
  const halo = new THREE.Sprite(haloMat);
  halo.position.y = -0.42;
  halo.scale.set(0.72, 0.72, 1);
  halo.renderOrder = 6;
  pivot.add(halo);

  return { group, flame: flameHandle.group, flameHandle, glass, pivot };
}

/** Scales BoxGeometry UVs proportionally to real-world meters so stone bricks never stretch. */
function scaleBoxUVs(geo: THREE.BoxGeometry, w: number, h: number, d: number, tileMeters = 2.4): THREE.BoxGeometry {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // Three.js BoxGeometry face order (4 verts each): +X, -X (d,h), +Y, -Y (w,d), +Z, -Z (w,h)
  const scales: Array<[number, number]> = [
    [d / tileMeters, h / tileMeters],
    [d / tileMeters, h / tileMeters],
    [w / tileMeters, d / tileMeters],
    [w / tileMeters, d / tileMeters],
    [w / tileMeters, h / tileMeters],
    [w / tileMeters, h / tileMeters],
  ];
  for (let face = 0; face < 6; face++) {
    const [sx, sy] = scales[face];
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v;
      uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** Landmark 1: Puerta de Hierro (Spawn framing archway) */
export function buildGateLandmark(mat: MaterialBank): {
  group: THREE.Group;
  leftDoor: THREE.Group;
  rightDoor: THREE.Group;
} {
  const group = new THREE.Group();
  const gx = LANDMARK_POSITIONS.gate.x;
  const gz = LANDMARK_POSITIONS.gate.z;
  group.position.set(gx, groundHeightAt(gx, gz), gz);

  const buildPillar = (px: number) => {
    const p = new THREE.Group();
    p.position.x = px;
    const plinth = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(1.6, 0.55, 1.6), 1.6, 0.55, 1.6, 2.2), mat.darkStone);
    plinth.position.y = 0.25;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    p.add(plinth);

    const shaft = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(1.25, 3.6, 1.25), 1.25, 3.6, 1.25, 2.2), mat.stone);
    shaft.position.y = 2.25;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    p.add(shaft);

    const cornice = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(1.55, 0.28, 1.55), 1.55, 0.28, 1.55, 2.2), mat.darkStone);
    cornice.position.y = 4.1;
    cornice.castShadow = true;
    p.add(cornice);

    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.72, 4), mat.rustIron);
    finial.rotation.y = Math.PI / 4;
    finial.position.y = 4.58;
    p.add(finial);
    group.add(p);
  };

  buildPillar(-3.9);
  buildPillar(3.9);

  // Curved iron arch sign frame overhead
  const arch = new THREE.Mesh(new THREE.TorusGeometry(3.9, 0.09, 8, 28, Math.PI), mat.rustIron);
  arch.position.y = 4.05;
  arch.castShadow = true;
  group.add(arch);

  const archInner = new THREE.Mesh(new THREE.TorusGeometry(3.55, 0.045, 6, 24, Math.PI), mat.rustIron);
  archInner.position.y = 4.05;
  group.add(archInner);

  // Side fence walls + iron spikes
  for (const side of [-1, 1]) {
    const lowWall = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(9.0, 0.95, 0.55), 9.0, 0.95, 0.55, 2.4), mat.stone);
    lowWall.position.set(side * 9.0, 0.45, 0);
    lowWall.castShadow = true;
    lowWall.receiveShadow = true;
    group.add(lowWall);

    for (let i = 0; i < 12; i++) {
      const rx = side * (5.1 + i * 0.7);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.85, 6), mat.rustIron);
      bar.position.set(rx, 1.85, 0);
      bar.castShadow = true;
      group.add(bar);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.22, 4), mat.rustIron);
      tip.position.set(rx, 2.86, 0);
      group.add(tip);
    }
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.08, 0.08), mat.rustIron);
    topRail.position.set(side * 9.0, 2.55, 0);
    group.add(topRail);
  }

  // Swinging double gates (ajar inviting the player in!)
  const makeDoor = (hingeX: number, dir: number): THREE.Group => {
    const d = new THREE.Group();
    d.position.set(hingeX, 0, 0);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.08), mat.rustIron);
    frame.position.set(dir * 1.3, 0.45, 0);
    d.add(frame);
    const top = frame.clone();
    top.position.y = 2.85;
    d.add(top);
    const mid = frame.clone();
    mid.position.y = 1.65;
    d.add(mid);
    for (let i = 0; i < 7; i++) {
      const barH = 2.55 + Math.sin((i / 6) * Math.PI * 0.5) * 0.75;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, barH, 6), mat.rustIron);
      bar.position.set(dir * (0.25 + i * 0.36), 0.35 + barH / 2, 0);
      bar.castShadow = true;
      d.add(bar);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.2, 4), mat.rustIron);
      tip.position.set(bar.position.x, 0.35 + barH + 0.09, 0);
      d.add(tip);
    }
    return d;
  };

  const leftDoor = makeDoor(-3.2, 1);
  leftDoor.rotation.y = 0.85;
  const rightDoor = makeDoor(3.2, -1);
  rightDoor.rotation.y = -1.12;
  group.add(leftDoor, rightDoor);

  return { group, leftDoor, rightDoor };
}

/** Landmark 2: Capilla en Ruinas (Tall Gothic Silhouette) */
export function buildChapelLandmark(mat: MaterialBank): THREE.Group {
  const group = new THREE.Group();
  const cx = LANDMARK_POSITIONS.chapel.x;
  const cz = LANDMARK_POSITIONS.chapel.z;
  group.position.set(cx, groundHeightAt(cx, cz), cz);

  // Flagstone floor slab
  const floor = new THREE.Mesh(new THREE.BoxGeometry(11.0, 0.36, 15.2), mat.darkStone);
  floor.position.y = 0.08;
  floor.receiveShadow = true;
  group.add(floor);

  // Side nave walls with external buttresses
  for (const s of [-1, 1]) {
    const wall = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(0.92, 6.2, 14.4), 0.92, 6.2, 14.4, 2.8), mat.stone);
    wall.position.set(s * 5.1, 3.1, 0);
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);

    for (let i = -2; i <= 2; i++) {
      const butt = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(1.1, 4.6, 0.85), 1.1, 4.6, 0.85, 2.6), mat.darkStone);
      butt.position.set(s * 5.75, 2.3, i * 2.8);
      butt.castShadow = true;
      group.add(butt);
      const cap = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(1.25, 0.5, 1.0), 1.25, 0.5, 1.0, 2.6), mat.darkStone);
      cap.position.set(s * 5.72, 4.65, i * 2.8);
      cap.rotation.z = -s * 0.38;
      group.add(cap);
    }
  }

  // Rear apse wall + tall rose window frame
  const backWall = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(10.8, 7.6, 1.0), 10.8, 7.6, 1.0, 2.8), mat.stone);
  backWall.position.set(0, 3.8, -6.8);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  group.add(backWall);

  const roseOuter = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.18, 8, 24), mat.darkStone);
  roseOuter.position.set(0, 5.2, -6.25);
  group.add(roseOuter);
  const roseGlow = new THREE.Mesh(new THREE.CircleGeometry(1.62, 20), mat.windowGlow);
  roseGlow.position.set(0, 5.2, -6.27);
  group.add(roseGlow);

  // Front facade with wide 4.4m doorway facing south (+Z)
  for (const s of [-1, 1]) {
    const fWall = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(3.3, 6.2, 0.95), 3.3, 6.2, 0.95, 2.8), mat.stone);
    fWall.position.set(s * 3.85, 3.1, 6.8);
    fWall.castShadow = true;
    fWall.receiveShadow = true;
    group.add(fWall);
  }
  const lintel = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(5.6, 1.85, 1.05), 5.6, 1.85, 1.05, 2.8), mat.stone);
  lintel.position.set(0, 5.3, 6.8);
  lintel.castShadow = true;
  group.add(lintel);

  // Tall Gothic Bell Tower silhouette rising above the mist
  const tower = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(4.4, 13.5, 4.4), 4.4, 13.5, 4.4, 3.0), mat.stone);
  tower.position.set(0, 6.8, -8.8);
  tower.castShadow = true;
  tower.receiveShadow = true;
  group.add(tower);

  const towerCornice = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(5.1, 0.55, 5.1), 5.1, 0.55, 5.1, 2.8), mat.darkStone);
  towerCornice.position.set(0, 13.4, -8.8);
  group.add(towerCornice);

  const spire = new THREE.Mesh(new THREE.ConeGeometry(3.3, 6.8, 4), mat.roofShingle);
  spire.rotation.y = Math.PI / 4;
  spire.position.set(0, 16.95, -8.8);
  spire.castShadow = true;
  group.add(spire);

  // Iron cross atop spire
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.9, 0.14), mat.rustIron);
  crossV.position.set(0, 21.1, -8.8);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 0.14), mat.rustIron);
  crossH.position.set(0, 21.45, -8.8);
  group.add(crossV, crossH);

  // Pitched partially collapsed roof beams (dramatic moonlight shafts!)
  for (let i = 0; i < 6; i++) {
    const z = -5.0 + i * 2.2;
    const beamL = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.28, 0.28), mat.wood);
    beamL.position.set(-2.5, 7.6, z);
    beamL.rotation.z = 0.52;
    beamL.castShadow = true;
    const beamR = beamL.clone();
    beamR.position.x = 2.5;
    beamR.rotation.z = -0.52;
    if (i !== 2) group.add(beamL);
    if (i !== 3 && i !== 4) group.add(beamR);
  }

  // Stone Altar & pews
  const altarBase = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.95, 1.35), mat.darkStone);
  altarBase.position.set(0, 0.58, -3.9);
  altarBase.castShadow = true;
  altarBase.receiveShadow = true;
  group.add(altarBase);
  const altarTop = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.18, 1.6), mat.stone);
  altarTop.position.set(0, 1.12, -3.9);
  group.add(altarTop);

  // Warm candles flanking altar with realistic animated GLSL flames
  for (const s of [-1, 1]) {
    const cand = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.45, 10), mat.brass);
    cand.position.set(s * 1.15, 1.42, -3.9);
    const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.22, 8), mat.stone);
    wax.position.set(s * 1.15, 1.72, -3.9);
    const cf = createRealisticFlame({
      height: 0.12,
      width: 0.055,
      phase: s > 0 ? 2.4 : 5.8,
      showWick: true,
      showGlow: true,
      glowScale: 0.42,
    });
    cf.group.position.set(s * 1.15, 1.83, -3.9);
    cf.group.userData.chapelFlame = cf;
    group.add(cand, wax, cf.group);
  }

  for (let p = 0; p < 3; p++) {
    for (const s of [-1, 1]) {
      const pew = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 0.6), mat.wood);
      pew.position.set(s * 2.55, 0.45, 0.5 + p * 1.9);
      pew.rotation.y = p === 1 && s === -1 ? 0.18 : 0;
      pew.castShadow = true;
      pew.receiveShadow = true;
      group.add(pew);
    }
  }

  return group;
}

/** Landmark 3: Cabaña del Guardabosques */
export function buildCabinLandmark(mat: MaterialBank): THREE.Group {
  const group = new THREE.Group();
  const bx = LANDMARK_POSITIONS.cabin.x;
  const bz = LANDMARK_POSITIONS.cabin.z;
  group.position.set(bx, groundHeightAt(bx, bz), bz);

  // Stone foundation
  const found = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.65, 7.6), mat.darkStone);
  found.position.set(-0.2, 0.25, 0);
  found.receiveShadow = true;
  found.castShadow = true;
  group.add(found);

  // Porch deck facing west (-X)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 7.5), mat.wood);
  deck.position.set(-3.1, 0.56, 0);
  deck.receiveShadow = true;
  group.add(deck);

  // Main timber cabin body
  const body = new THREE.Mesh(new THREE.BoxGeometry(6.0, 3.6, 6.7), mat.wood);
  body.position.set(1.0, 2.35, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Corner log trim beams
  for (const sx of [-1.95, 3.95]) {
    for (const sz of [-3.3, 3.3]) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 3.7, 8), mat.bark);
      log.position.set(sx, 2.38, sz);
      log.castShadow = true;
      group.add(log);
    }
  }

  // Pitched shingle roof overhanging porch
  for (const sz of [-1, 1]) {
    const slope = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.26, 4.8), mat.roofShingle);
    slope.position.set(0.2, 4.95, sz * 1.95);
    slope.rotation.x = sz * 0.54;
    slope.castShadow = true;
    slope.receiveShadow = true;
    group.add(slope);
  }
  // Gable stone chimney
  const chimney = new THREE.Mesh(scaleBoxUVs(new THREE.BoxGeometry(1.1, 5.4, 1.1), 1.1, 5.4, 1.1, 2.2), mat.stone);
  chimney.position.set(2.4, 4.4, -2.5);
  chimney.castShadow = true;
  group.add(chimney);

  // Front door + porch posts + warm glowing boarded window
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.3, 1.25), mat.rustIron);
  door.position.set(-2.02, 1.78, -0.4);
  group.add(door);

  const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.15, 1.45), mat.bark);
  winFrame.position.set(-2.01, 2.35, 1.85);
  const winGlow = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.9), mat.windowGlow);
  winGlow.rotation.y = -Math.PI / 2;
  winGlow.position.set(-2.1, 2.35, 1.85);
  group.add(winFrame, winGlow);

  for (const pz of [-3.2, -1.6, 3.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 3.0, 8), mat.wood);
    post.position.set(-4.0, 2.1, pz);
    post.castShadow = true;
    group.add(post);
  }

  // Barrel & firewood stack on porch
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.34, 0.92, 12), mat.rustIron);
  barrel.position.set(-3.4, 1.1, 2.7);
  barrel.castShadow = true;
  group.add(barrel);

  return group;
}

/** Landmark 4: Cementerio Antiguo (Mausoleum + Stone perimeter) */
export function buildCemeteryLandmark(mat: MaterialBank): THREE.Group {
  const group = new THREE.Group();
  const mx = LANDMARK_POSITIONS.cemetery.x;
  const mz = LANDMARK_POSITIONS.cemetery.z;
  group.position.set(mx, groundHeightAt(mx, mz), mz);

  // Mausoleum at west edge
  const mBase = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.6, 6.8), mat.darkStone);
  mBase.position.set(-4.2, 0.28, 0);
  mBase.receiveShadow = true;
  group.add(mBase);

  const mBody = new THREE.Mesh(new THREE.BoxGeometry(4.8, 3.6, 5.8), mat.stone);
  mBody.position.set(-4.35, 2.35, 0);
  mBody.castShadow = true;
  mBody.receiveShadow = true;
  group.add(mBody);

  // Classical pediment roof
  const mRoof = new THREE.Mesh(new THREE.ConeGeometry(4.1, 2.2, 4), mat.roofShingle);
  mRoof.rotation.y = Math.PI / 4;
  mRoof.scale.set(1.05, 1, 1.15);
  mRoof.position.set(-4.35, 5.2, 0);
  mRoof.castShadow = true;
  group.add(mRoof);

  // Front columns + recessed iron crypt door
  for (const cz of [-1.75, 1.75]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 3.5, 12), mat.darkStone);
    col.position.set(-1.55, 2.3, cz);
    col.castShadow = true;
    group.add(col);
  }
  const cryptDoor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.35, 1.5), mat.rustIron);
  cryptDoor.position.set(-1.92, 1.75, 0);
  group.add(cryptDoor);

  // Perimeter low stone walls
  const northW = new THREE.Mesh(new THREE.BoxGeometry(15.2, 1.15, 0.62), mat.stone);
  northW.position.set(0, 0.55, -8.2);
  northW.castShadow = true;
  northW.receiveShadow = true;
  const southW = northW.clone();
  southW.position.z = 8.2;
  group.add(northW, southW);

  for (const sz of [-5.2, 5.2]) {
    const eastW = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.15, 6.0), mat.stone);
    eastW.position.set(7.2, 0.55, sz);
    eastW.castShadow = true;
    group.add(eastW);
  }

  return group;
}

/** Landmark 5: Pozo del Eco (Ancient Stone Well) */
export function buildWellLandmark(mat: MaterialBank): THREE.Group {
  const group = new THREE.Group();
  const wx = LANDMARK_POSITIONS.shrine.x;
  const wz = LANDMARK_POSITIONS.shrine.z;
  group.position.set(wx, groundHeightAt(wx, wz), wz);

  const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.58, 1.25, 16, 1, true), mat.stone);
  ring.position.y = 0.6;
  ring.castShadow = true;
  ring.receiveShadow = true;
  group.add(ring);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.44, 0.22, 8, 20), mat.darkStone);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 1.22;
  group.add(rim);

  const darkWater = new THREE.Mesh(
    new THREE.CircleGeometry(1.3, 18),
    new THREE.MeshStandardMaterial({ color: 0x05090e, roughness: 0.05, metalness: 0.6 })
  );
  darkWater.rotation.x = -Math.PI / 2;
  darkWater.position.y = 0.5;
  group.add(darkWater);

  for (const sx of [-1.25, 1.25]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 2.8, 8), mat.wood);
    post.position.set(sx, 2.0, 0);
    post.castShadow = true;
    group.add(post);
  }
  const crank = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.6, 8), mat.rustIron);
  crank.rotation.z = Math.PI / 2;
  crank.position.set(0, 2.25, 0);
  group.add(crank);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.15, 1.25, 4), mat.roofShingle);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 3.65;
  roof.castShadow = true;
  group.add(roof);

  return group;
}

/** Landmark 6: Torre de Radio & Diesel Generator (Objective & tall red-beacon landmark!) */
export function buildRadioTowerLandmark(mat: MaterialBank): {
  group: THREE.Group;
  beaconMesh: THREE.Mesh;
  statusLamp: THREE.Mesh;
  genFlywheel: THREE.Mesh;
} {
  const group = new THREE.Group();
  const rx = LANDMARK_POSITIONS.generator.x;
  const rz = LANDMARK_POSITIONS.generator.z;
  group.position.set(rx, groundHeightAt(rx, rz), rz);

  // Concrete pad
  const slab = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.36, 8.8), mat.darkStone);
  slab.position.y = 0.08;
  slab.receiveShadow = true;
  group.add(slab);

  // Steel Lattice Radio Tower (26m tall landmark beacon visible from spawn!)
  const tx = 2.8;
  const tz = -2.6;
  const towerH = 26;
  const legPositions = [
    [-1.1, -1.1],
    [1.1, -1.1],
    [-1.1, 1.1],
    [1.1, 1.1],
  ];
  for (const [lx, lz] of legPositions) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.11, towerH, 6), mat.rustIron);
    leg.position.set(tx + lx * 0.55, towerH / 2, tz + lz * 0.55);
    leg.rotation.z = lx * 0.032;
    leg.rotation.x = -lz * 0.032;
    leg.castShadow = true;
    group.add(leg);
  }
  // Cross braces
  for (let i = 1; i < 7; i++) {
    const y = i * 3.6;
    const w = 2.15 * (1 - i * 0.11);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, w), mat.rustIron);
    bar.position.set(tx, y, tz);
    group.add(bar);
  }
  // Antenna mast + blinking aviation red beacon
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 5.2, 6), mat.rustIron);
  mast.position.set(tx, towerH + 2.4, tz);
  group.add(mast);

  const beaconMesh = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 12), mat.beaconRed);
  beaconMesh.position.set(tx, towerH + 5.1, tz);
  group.add(beaconMesh);

  // Diesel Generator Unit
  const gx = -1.5;
  const gz = 1.0;
  const genBase = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.35, 1.75), mat.darkStone);
  genBase.position.set(gx, 0.4, gz);
  genBase.castShadow = true;
  group.add(genBase);

  const engineHull = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.25, 1.45), mat.rustIron);
  engineHull.position.set(gx, 1.2, gz);
  engineHull.castShadow = true;
  engineHull.receiveShadow = true;
  group.add(engineHull);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.85, 8), mat.rustIron);
  exhaust.position.set(gx - 0.85, 2.35, gz - 0.4);
  exhaust.castShadow = true;
  group.add(exhaust);

  const genFlywheel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.18, 16), mat.brass);
  genFlywheel.rotation.x = Math.PI / 2;
  genFlywheel.position.set(gx + 0.45, 1.15, gz + 0.78);
  group.add(genFlywheel);

  const controlBox = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.65, 0.25), mat.darkStone);
  controlBox.position.set(gx - 0.55, 1.38, gz + 0.78);
  group.add(controlBox);

  const statusLamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), mat.beaconRed);
  statusLamp.position.set(gx - 0.55, 1.56, gz + 0.92);
  group.add(statusLamp);

  // Fuel drums
  for (const [dx, dz] of [
    [1.4, 2.2],
    [2.3, 1.6],
  ]) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.05, 14), mat.rustIron);
    drum.position.set(dx, 0.76, dz);
    drum.castShadow = true;
    drum.receiveShadow = true;
    group.add(drum);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.16, 14), mat.brass);
    band.position.set(dx, 0.76, dz);
    group.add(band);
  }

  return { group, beaconMesh, statusLamp, genFlywheel };
}

/** Museum-grade photorealistic multi-part pickup models (HV Fuse Relay, 6V Battery), bottom flush at y = 0 */
export function buildInteractableMesh(kind: InteractableKind, _mat: MaterialBank): {
  group: THREE.Group;
  core: THREE.Mesh;
} {
  const group = new THREE.Group();

  if (kind === 'fuse') {
    const built = buildRealisticFuseRelay(1.08);
    group.add(built.group);
    return { group, core: built.core };
  }

  const built = buildRealisticBatteryPack(1.05);
  group.add(built.group);
  return { group, core: built.core };
}

/** First-person professional tactical flashlight rig (knurled aluminum, cooling fins, reflector & glass optic) */
export function buildFlashlightRig(_mat: MaterialBank): THREE.Group {
  const built = buildRealisticFlashlight(0.82);
  built.group.rotation.set(0.03, 0.08, 0);
  built.group.position.set(0.24, -0.22, -0.44);
  return built.group;
}

export interface ArticulatedCreature {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  eyes: THREE.Mesh[];
  archetype: EnemyArchetype;
  telegraphRing?: THREE.Mesh;
}

/**
 * Articulated hierarchical multi-part horror entities with joint pivots
 * so procedural gait cycles, breathing, head-tracking, and attack windups look deeply lifelike!
 */
export function buildCreatureModel(archetype: EnemyArchetype, mat: MaterialBank): ArticulatedCreature {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  addShadowDisc(root, mat.contactShadow, archetype === 'stalker' ? 1.1 : archetype === 'hound' ? 0.95 : 1.3);

  const eyes: THREE.Mesh[] = [];

  if (archetype === 'stalker') {
    // Tall weeping elongated nightmare (2.75m tall!)
    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.28, 10), mat.shroud);
    pelvis.position.y = 1.18;
    body.add(pelvis);

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.18, 0.95, 12), mat.flesh);
    torso.position.y = 1.72;
    torso.castShadow = true;
    body.add(torso);

    // Tattered shroud cloak hanging behind shoulders
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.85, 10, 1, true), mat.shroud);
    cloak.position.set(0, 1.25, 0.16);
    cloak.rotation.x = 0.14;
    body.add(cloak);

    // Rib ridges
    for (let i = 0; i < 4; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.23 - i * 0.015, 0.025, 6, 12), mat.flesh);
      rib.rotation.x = Math.PI / 2;
      rib.position.set(0, 1.55 + i * 0.14, -0.06);
      body.add(rib);
    }

    // Elongated neck + gaunt skull
    const head = new THREE.Group();
    head.position.set(0, 2.24, -0.08);
    body.add(head);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.34, 8), mat.flesh);
    neck.position.y = 0.14;
    head.add(neck);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 14), mat.flesh);
    skull.scale.set(0.84, 1.22, 0.96);
    skull.position.y = 0.38;
    skull.castShadow = true;
    head.add(skull);

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.14), mat.flesh);
    jaw.position.set(0, 0.18, -0.08);
    head.add(jaw);

    for (const sx of [-0.075, 0.075]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), mat.eyeGlow);
      eye.position.set(sx, 0.42, -0.17);
      head.add(eye);
      eyes.push(eye);
    }

    const makeArm = (sx: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(sx * 0.36, 2.08, 0);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.045, 0.85, 8), mat.flesh);
      upper.position.y = -0.42;
      upper.castShadow = true;
      g.add(upper);
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.032, 0.92, 8), mat.flesh);
      fore.position.set(0, -1.18, -0.14);
      fore.rotation.x = 0.32;
      g.add(fore);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.24, 5), mat.darkStone);
        claw.position.set(c * 0.03, -1.62, -0.28);
        claw.rotation.x = Math.PI * 0.78;
        g.add(claw);
      }
      body.add(g);
      return g;
    };

    const makeLeg = (sx: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(sx * 0.18, 1.15, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.055, 0.62, 8), mat.flesh);
      thigh.position.y = -0.31;
      thigh.castShadow = true;
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.038, 0.62, 8), mat.flesh);
      shin.position.set(0, -0.88, 0.04);
      g.add(thigh, shin);
      root.add(g);
      return g;
    };

    return {
      root,
      body,
      head,
      armL: makeArm(-1),
      armR: makeArm(1),
      legL: makeLeg(-1),
      legR: makeLeg(1),
      eyes,
      archetype,
    };
  }

  if (archetype === 'hound') {
    // Low fast obsidian quadruped stalker
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 1.05), mat.houndSkin);
    spine.position.y = 0.64;
    spine.castShadow = true;
    body.add(spine);

    // Jagged spine ridges
    for (let i = 0; i < 5; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.26, 5), mat.darkStone);
      spike.position.set(0, 0.88, -0.35 + i * 0.2);
      spike.rotation.x = -0.35;
      body.add(spike);
    }

    const head = new THREE.Group();
    head.position.set(0, 0.72, -0.58);
    body.add(head);

    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.44), mat.houndSkin);
    skull.position.z = -0.18;
    skull.castShadow = true;
    head.add(skull);

    for (const sx of [-0.095, 0.095]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), mat.beaconRed);
      eye.position.set(sx, 0.04, -0.39);
      head.add(eye);
      eyes.push(eye);
    }

    const makeLeg = (px: number, pz: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(px, 0.56, pz);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.038, 0.62, 8), mat.houndSkin);
      leg.position.y = -0.28;
      leg.castShadow = true;
      g.add(leg);
      body.add(g);
      return g;
    };

    return {
      root,
      body,
      head,
      armL: makeLeg(-0.26, -0.36),
      armR: makeLeg(0.26, -0.36),
      legL: makeLeg(-0.26, 0.38),
      legR: makeLeg(0.26, 0.38),
      eyes,
      archetype,
    };
  }

  // Sentinel: hovering hooded monolith guarding relics with shock ring telegraph
  const robe = new THREE.Mesh(new THREE.ConeGeometry(0.72, 2.45, 10), mat.shroud);
  robe.position.y = 1.65;
  robe.castShadow = true;
  body.add(robe);

  const shoulders = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.35, 0.5), mat.rustIron);
  shoulders.position.y = 2.48;
  body.add(shoulders);

  const head = new THREE.Group();
  head.position.set(0, 2.75, 0);
  body.add(head);

  const cowl = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.68, 8), mat.shroud);
  cowl.position.y = 0.25;
  head.add(cowl);

  const coreEye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), mat.sentinelEye);
  coreEye.position.set(0, 0.14, -0.22);
  head.add(coreEye);
  eyes.push(coreEye);

  const armL = new THREE.Group();
  armL.position.set(-0.62, 2.4, 0);
  const censerL = new THREE.Mesh(new THREE.OctahedronGeometry(0.18), mat.brass);
  censerL.position.y = -0.6;
  armL.add(censerL);
  body.add(armL);

  const armR = new THREE.Group();
  armR.position.set(0.62, 2.4, 0);
  const censerR = censerL.clone();
  armR.add(censerR);
  body.add(armR);

  const telegraphRing = new THREE.Mesh(
    new THREE.RingGeometry(1.8, 2.15, 28),
    new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  telegraphRing.rotation.x = -Math.PI / 2;
  telegraphRing.position.y = 0.08;
  root.add(telegraphRing);

  return {
    root,
    body,
    head,
    armL,
    armR,
    legL: new THREE.Group(),
    legR: new THREE.Group(),
    eyes,
    archetype,
    telegraphRing,
  };
}
