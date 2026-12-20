/**
 * Procedural multi-part PBR landmarks & atmospheric storytelling POIs for "Umbra".
 * Reuses procedural PBR textures/helpers from textures.ts and flame VFX from vfx.ts.
 * Includes real colliders, elevated walkable decks (bridges, boardwalk, fire lookout
 * stairs & platform), and strategic warm leading-line lantern definitions.
 */

import * as THREE from 'three';
import type { CircleCollider, ObbCollider } from '../types';
import type { TextureLibrary } from '../textures';
import { applyWeatherSurfaceUniforms, type WeatherSurfaceUniforms } from '../atmosphere/surfaceWetness';
import { createRealisticFlame, type RealisticFlameHandle } from '../vfx';
import { getGroundHeight } from './terrainField';
import { SWAMP_CENTER, WORLD_POI_COORDS, queryRiver } from './splinesAndWater';
import { createMulberry32 } from './seed';
import type { WalkableDeck } from './worldCollision';

export interface LanternNodeDef {
  id: string;
  x: number;
  y: number;
  z: number;
  pivotGroup: THREE.Group;
  flame: RealisticFlameHandle;
  color: number;
  intensity: number;
  distance: number;
  phase: number;
  swayScale: number;
  haloSprite: THREE.Sprite;
}

export interface LandmarkBuildBundle {
  group: THREE.Group;
  circles: CircleCollider[];
  obbs: ObbCollider[];
  decks: WalkableDeck[];
  lanterns: LanternNodeDef[];
  /** Strict exclusion zones so vegetation scatter never spawns inside structures */
  exclusionZones: Array<{ x: number; z: number; r: number }>;
  dispose: () => void;
}

export function makeLanternHaloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0.0, 'rgba(255, 224, 155, 0.95)');
  g.addColorStop(0.28, 'rgba(255, 166, 70, 0.45)');
  g.addColorStop(0.68, 'rgba(220, 96, 20, 0.08)');
  g.addColorStop(1.0, 'rgba(180, 60, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Helper to create a warm timber-post oil lantern (2200–2600 K) that pivots softly in wind
 * and stays visible from kilometers away via an emissive halo sprite while sharing the
 * smart nearest-N PointLight pool in WorldManager.
 */
export function buildLeadingLantern(
  id: string,
  x: number,
  groundY: number,
  z: number,
  postHeight: number,
  rotY: number,
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  glassMat: THREE.Material,
  haloTex: THREE.CanvasTexture,
  phase: number,
  mountOnPost = true
): { group: THREE.Group; node: LanternNodeDef } {
  const root = new THREE.Group();
  root.position.set(x, groundY, z);
  root.rotation.y = rotY;

  let lx = 0;
  let ly = postHeight;
  if (mountOnPost) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.1, postHeight + 0.6, 8), woodMat);
    post.position.y = postHeight * 0.5 - 0.15;
    post.castShadow = true;
    root.add(post);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.08, 0.08), ironMat);
    arm.position.set(0.32, postHeight - 0.12, 0);
    root.add(arm);

    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.06), ironMat);
    brace.position.set(0.18, postHeight - 0.32, 0);
    brace.rotation.z = 0.72;
    root.add(brace);
    lx = 0.64;
    ly = postHeight - 0.18;
  }

  const pivotGroup = new THREE.Group();
  pivotGroup.position.set(lx, ly, 0);
  root.add(pivotGroup);

  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6), ironMat);
  chain.position.y = -0.11;
  pivotGroup.add(chain);

  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.12, 6), ironMat);
  cap.position.y = -0.26;
  pivotGroup.add(cap);

  const globe = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.085, 0.22, 8), glassMat);
  globe.position.y = -0.39;
  pivotGroup.add(globe);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.06, 8), ironMat);
  base.position.y = -0.52;
  pivotGroup.add(base);

  const flame = createRealisticFlame({
    height: 0.11,
    width: 0.056,
    phase,
    brightness: 1.55,
    glowScale: 0.36,
  });
  flame.group.position.y = -0.45;
  pivotGroup.add(flame.group);

  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    color: 0xffb35a,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.position.y = -0.39;
  haloSprite.scale.set(0.78, 0.78, 1);
  pivotGroup.add(haloSprite);

  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const wx = x + lx * cos;
  const wz = z - lx * sin;
  const wy = groundY + ly - 0.39;

  return {
    group: root,
    node: {
      id,
      x: wx,
      y: wy,
      z: wz,
      pivotGroup,
      flame,
      color: 0xffa64a, // ~2350 K warm oil lantern
      intensity: 16.0,
      distance: 22.0,
      phase,
      swayScale: mountOnPost ? 1.0 : 0.45,
      haloSprite,
    },
  };
}

/** Builds all new expanded open-world POIs, bridges, boardwalk, ruins, sawmill, folklore, and lanterns. */
export function buildExpandedLandmarks(
  textures: TextureLibrary,
  weatherUniforms: WeatherSurfaceUniforms
): LandmarkBuildBundle {
  const group = new THREE.Group();
  group.name = 'ExpandedLandmarks';

  const circles: CircleCollider[] = [];
  const obbs: ObbCollider[] = [];
  const decks: WalkableDeck[] = [];
  const lanterns: LanternNodeDef[] = [];
  const exclusionZones: Array<{ x: number; z: number; r: number }> = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const haloTex = makeLanternHaloTexture();
  disposables.push(haloTex);

  // Shared PBR Materials wired directly to dynamic SkyWeatherSystem wetness/cloud shadows
  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    roughnessMap: textures.wood.roughnessMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.9,
    metalness: 0.03,
    color: 0x8f7964,
  });
  applyWeatherSurfaceUniforms(woodMat, weatherUniforms, { porosity: 0.82, puddleAmount: 0.1, variantId: 'lm_wood' });

  const darkTimberMat = new THREE.MeshStandardMaterial({
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    roughnessMap: textures.wood.roughnessMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.93,
    metalness: 0.03,
    color: 0x5c4b3c,
  });
  applyWeatherSurfaceUniforms(darkTimberMat, weatherUniforms, { porosity: 0.88, puddleAmount: 0.06, variantId: 'lm_dtim' });

  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    roughnessMap: textures.stone.roughnessMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.92,
    metalness: 0.05,
    color: 0x848782,
  });
  applyWeatherSurfaceUniforms(stoneMat, weatherUniforms, { porosity: 0.8, puddleAmount: 0.18, variantId: 'lm_stone' });

  const mossyStoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    roughnessMap: textures.stone.roughnessMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughness: 0.95,
    metalness: 0.04,
    color: 0x626f5e,
  });
  applyWeatherSurfaceUniforms(mossyStoneMat, weatherUniforms, { porosity: 0.92, puddleAmount: 0.18, variantId: 'lm_mstone' });

  const rustMat = new THREE.MeshStandardMaterial({
    map: textures.rustMetal.map,
    normalMap: textures.rustMetal.normalMap,
    roughnessMap: textures.rustMetal.roughnessMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.68,
    metalness: 0.78,
    color: 0x764532,
  });
  applyWeatherSurfaceUniforms(rustMat, weatherUniforms, { porosity: 0.45, puddleAmount: 0.08, variantId: 'lm_rust' });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x26282a,
    roughness: 0.56,
    metalness: 0.86,
  });
  const lanternGlassMat = new THREE.MeshBasicMaterial({
    color: 0xffd088,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const tarpMat = new THREE.MeshStandardMaterial({
    color: 0x4c4a3c,
    roughness: 0.96,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  applyWeatherSurfaceUniforms(tarpMat, weatherUniforms, { porosity: 0.9, puddleAmount: 0.1, variantId: 'lm_tarp' });

  disposables.push(woodMat, darkTimberMat, stoneMat, mossyStoneMat, rustMat, ironMat, lanternGlassMat, tarpMat);

  const rng = createMulberry32(99123);

  // =========================================================================
  // 1. FIRE LOOKOUT TOWER (Torre de Vigilancia Forestal)
  // =========================================================================
  {
    const tx = WORLD_POI_COORDS.fire_lookout.x;
    const tz = WORLD_POI_COORDS.fire_lookout.z;
    const gy = getGroundHeight(tx, tz);
    const tower = new THREE.Group();
    tower.position.set(tx, gy, tz);
    exclusionZones.push({ x: tx, z: tz, r: 13 });

    const deckH = 9.2;
    const baseHalf = 3.2;
    const topHalf = 2.65;

    // 4 concrete footing pads sunk below terrain
    const footGeo = new THREE.BoxGeometry(0.95, 1.4, 0.95);
    const corners: Array<[number, number]> = [
      [-1, -1], [1, -1], [-1, 1], [1, 1],
    ];
    for (const [sx, sz] of corners) {
      const foot = new THREE.Mesh(footGeo, stoneMat);
      foot.position.set(sx * baseHalf, -0.15, sz * baseHalf);
      foot.castShadow = true;
      foot.receiveShadow = true;
      tower.add(foot);
      circles.push({ x: tx + sx * baseHalf, z: tz + sz * baseHalf, r: 0.55, kind: 'pillar' });

      // Sloped structural timber corner leg
      const pBot = new THREE.Vector3(sx * baseHalf, 0.2, sz * baseHalf);
      const pTop = new THREE.Vector3(sx * topHalf, deckH, sz * topHalf);
      const dir = new THREE.Vector3().subVectors(pTop, pBot);
      const legLen = dir.length();
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.32, legLen, 0.32), darkTimberMat);
      leg.position.copy(pBot).addScaledVector(dir, 0.5);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      leg.castShadow = true;
      tower.add(leg);
    }

    // Horizontal beams + X cross-bracing on 3 tiers
    for (let tier = 0; tier < 3; tier++) {
      const y0 = 0.6 + tier * 2.85;
      const y1 = y0 + 2.85;
      const t0 = y0 / deckH;
      const t1 = y1 / deckH;
      const w0 = baseHalf + (topHalf - baseHalf) * t0;
      const w1 = baseHalf + (topHalf - baseHalf) * t1;
      const sides: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [
        [new THREE.Vector3(-w0, y0, -w0), new THREE.Vector3(w0, y0, -w0), new THREE.Vector3(-w1, y1, -w1), new THREE.Vector3(w1, y1, -w1)],
        [new THREE.Vector3(-w0, y0, w0), new THREE.Vector3(w0, y0, w0), new THREE.Vector3(-w1, y1, w1), new THREE.Vector3(w1, y1, w1)],
        [new THREE.Vector3(-w0, y0, -w0), new THREE.Vector3(-w0, y0, w0), new THREE.Vector3(-w1, y1, -w1), new THREE.Vector3(-w1, y1, w1)],
        [new THREE.Vector3(w0, y0, -w0), new THREE.Vector3(w0, y0, w0), new THREE.Vector3(w1, y1, -w1), new THREE.Vector3(w1, y1, w1)],
      ];
      for (const [a0, b0, a1, b1] of sides) {
        // Horizontal girth
        const gDir = new THREE.Vector3().subVectors(b1, a1);
        const girth = new THREE.Mesh(new THREE.BoxGeometry(gDir.length(), 0.16, 0.16), woodMat);
        girth.position.copy(a1).addScaledVector(gDir, 0.5);
        girth.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), gDir.clone().normalize());
        tower.add(girth);

        // X braces
        for (const [pA, pB] of [[a0, b1], [b0, a1]] as const) {
          const d = new THREE.Vector3().subVectors(pB, pA);
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.11, d.length(), 0.11), rustMat);
          brace.position.copy(pA).addScaledVector(d, 0.5);
          brace.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
          tower.add(brace);
        }
      }
    }

    // Elevated wooden walkway platform + lookout cab
    const platW = 6.8;
    const plat = new THREE.Mesh(new THREE.BoxGeometry(platW, 0.34, platW), woodMat);
    plat.position.y = deckH;
    plat.castShadow = true;
    plat.receiveShadow = true;
    tower.add(plat);

    // Walkable elevated platform deck collider
    decks.push({
      id: 'lookout_deck',
      cx: tx,
      cz: tz,
      rotY: 0,
      halfLen: platW * 0.48,
      halfWid: platW * 0.48,
      yStart: gy + deckH + 0.17,
      yEnd: gy + deckH + 0.17,
      surface: 'wood',
      stepUpLimit: 1.65,
    });

    // Catwalk railings (open gap on +Z south side for stair landing)
    const railH = 1.05;
    const makeRail = (rx: number, rz: number, len: number, rotY: number) => {
      const top = new THREE.Mesh(new THREE.BoxGeometry(len, 0.1, 0.1), woodMat);
      top.position.set(rx, deckH + railH, rz);
      top.rotation.y = rotY;
      tower.add(top);
      const mid = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.08), rustMat);
      mid.position.set(rx, deckH + railH * 0.52, rz);
      mid.rotation.y = rotY;
      tower.add(mid);
    };
    makeRail(0, -platW * 0.47, platW * 0.94, 0);
    makeRail(-platW * 0.47, 0, platW * 0.94, Math.PI / 2);
    makeRail(platW * 0.47, 0, platW * 0.94, Math.PI / 2);
    makeRail(-1.85, platW * 0.47, 2.7, 0);
    makeRail(1.85, platW * 0.47, 2.7, 0);

    // Lookout cab knee walls & corner mullions (panoramic open windows)
    const cabHalf = 2.05;
    const wallLow = 1.05;
    const cabRoofY = deckH + 3.1;
    for (const [sx, sz] of corners) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.05, 0.18), darkTimberMat);
      post.position.set(sx * cabHalf, deckH + 1.62, sz * cabHalf);
      post.castShadow = true;
      tower.add(post);
    }
    const kneeN = new THREE.Mesh(new THREE.BoxGeometry(cabHalf * 2, wallLow, 0.16), woodMat);
    kneeN.position.set(0, deckH + wallLow * 0.5 + 0.12, -cabHalf);
    tower.add(kneeN);
    const kneeE = new THREE.Mesh(new THREE.BoxGeometry(0.16, wallLow, cabHalf * 2), woodMat);
    kneeE.position.set(cabHalf, deckH + wallLow * 0.5 + 0.12, 0);
    tower.add(kneeE);
    const kneeW = new THREE.Mesh(new THREE.BoxGeometry(0.16, wallLow, cabHalf * 2), woodMat);
    kneeW.position.set(-cabHalf, deckH + wallLow * 0.5 + 0.12, 0);
    tower.add(kneeW);

    // Corrugated rusted pyramidal hip roof + radio mast
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.35, 1.85, 4), rustMat);
    roof.rotation.y = Math.PI * 0.25;
    roof.position.y = cabRoofY + 0.85;
    roof.castShadow = true;
    tower.add(roof);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 5.2, 6), ironMat);
    antenna.position.set(0.4, cabRoofY + 3.8, -0.3);
    tower.add(antenna);

    // Walkable straight timber staircase descending smoothly along +Z south approach
    const stairSteps = 26;
    const stairStartZ = platW * 0.48 + 0.2;
    const stairRun = 13.8;
    const stepGeo = new THREE.BoxGeometry(1.55, 0.1, 0.48);
    for (let i = 0; i < stairSteps; i++) {
      const f = i / (stairSteps - 1);
      const sy = deckH * (1 - f);
      const sz = stairStartZ + f * stairRun;
      const step = new THREE.Mesh(stepGeo, woodMat);
      step.position.set(0, sy, sz);
      step.receiveShadow = true;
      tower.add(step);
    }
    // Stringer beams & stair handrail
    const sLen = Math.hypot(stairRun, deckH);
    const sPitch = Math.atan2(deckH, stairRun);
    for (const sx of [-0.82, 0.82]) {
      const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, sLen), darkTimberMat);
      stringer.position.set(sx, deckH * 0.5 - 0.1, stairStartZ + stairRun * 0.5);
      stringer.rotation.x = sPitch;
      tower.add(stringer);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, sLen), rustMat);
      rail.position.set(sx, deckH * 0.5 + 0.92, stairStartZ + stairRun * 0.5);
      rail.rotation.x = sPitch;
      tower.add(rail);
    }
    // Smooth inclined ramp collider matching stairs (rotY = -PI/2 maps local +X -> world +Z)
    decks.push({
      id: 'lookout_stairs',
      cx: tx,
      cz: tz + stairStartZ + stairRun * 0.5,
      rotY: -Math.PI / 2,
      halfLen: stairRun * 0.52,
      halfWid: 0.92,
      yStart: gy + deckH + 0.17,
      yEnd: gy + 0.08,
      surface: 'wood',
      isRamp: true,
      stepUpLimit: 1.55,
    });

    // Hanging cab lantern + base approach lantern
    const topL = buildLeadingLantern(
      'lantern_lookout_top',
      tx,
      gy + cabRoofY - 0.1,
      tz,
      0.0,
      0,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      1.1,
      false
    );
    group.add(topL.group);
    lanterns.push(topL.node);

    const botL = buildLeadingLantern(
      'lantern_lookout_base',
      tx - 1.6,
      getGroundHeight(tx - 1.6, tz + stairStartZ + stairRun + 1.2),
      tz + stairStartZ + stairRun + 1.2,
      2.35,
      0.2,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      2.3,
      true
    );
    group.add(botL.group);
    lanterns.push(botL.node);

    group.add(tower);
  }

  // =========================================================================
  // 2. SEMI-COLLAPSED STONE CRYPT / CHAPEL RUINS (far north cemetery road)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.crypt_ruins.x;
    const cz = WORLD_POI_COORDS.crypt_ruins.z;
    const gy = getGroundHeight(cx, cz);
    const crypt = new THREE.Group();
    crypt.position.set(cx, gy, cz);
    exclusionZones.push({ x: cx, z: cz, r: 17 });

    // Thick stone foundation plinth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(15.5, 1.4, 21.0), stoneMat);
    plinth.position.y = -0.35;
    plinth.receiveShadow = true;
    crypt.add(plinth);
    decks.push({
      id: 'crypt_floor',
      cx,
      cz,
      rotY: 0,
      halfLen: 7.4,
      halfWid: 10.2,
      yStart: gy + 0.36,
      yEnd: gy + 0.36,
      surface: 'stone',
      stepUpLimit: 1.2,
    });

    // Broken side walls with jagged heights
    const wallSegs: Array<[number, number, number, number, number]> = [
      [-6.5, -5.0, 0.85, 4.8, 7.2],
      [-6.5, 4.5, 0.85, 3.1, 6.2],
      [6.5, -5.5, 0.85, 5.2, 7.5],
      [6.5, 4.2, 0.85, 2.4, 5.4],
      [-3.5, -9.8, 5.4, 5.8, 0.95],
      [3.5, -9.8, 5.4, 4.3, 0.95],
    ];
    for (const [wx, wz, ww, wh, wd] of wallSegs) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, wd), mossyStoneMat);
      m.position.set(wx, wh * 0.5 + 0.15, wz);
      m.castShadow = true;
      m.receiveShadow = true;
      crypt.add(m);
      obbs.push({ x: cx + wx, z: cz + wz, halfW: ww * 0.5 + 0.1, halfD: wd * 0.5 + 0.1, rotY: 0, kind: 'wall' });
    }

    // 3 weathered Gothic stone transverse arches framing open sky
    for (let i = 0; i < 3; i++) {
      const az = -6.8 + i * 5.6;
      const arch = new THREE.Mesh(new THREE.TorusGeometry(6.1, 0.52, 8, 18, Math.PI), stoneMat);
      arch.position.set(0, 3.6, az);
      arch.castShadow = true;
      crypt.add(arch);
      // Slight collapse on southernmost rib
      if (i === 2) arch.rotation.z = 0.08;
      // Buttress piers
      for (const sx of [-6.1, 6.1]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.1, 4.2, 1.1), stoneMat);
        pier.position.set(sx, 2.1, az);
        pier.castShadow = true;
        crypt.add(pier);
      }
    }

    // Accessible sunken stone niche/altar tomb at north apse
    const sarc = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.15, 1.45), stoneMat);
    sarc.position.set(0, 0.92, -7.2);
    sarc.castShadow = true;
    crypt.add(sarc);
    obbs.push({ x: cx, z: cz - 7.2, halfW: 1.5, halfD: 0.85, rotY: 0, kind: 'altar' });

    const lid = new THREE.Mesh(new THREE.BoxGeometry(2.95, 0.24, 1.58), mossyStoneMat);
    lid.position.set(0.18, 1.58, -7.12);
    lid.rotation.y = 0.14; // shifted open eerily
    crypt.add(lid);

    // Scattered stone rubble blocks
    const rubbleGeo = new THREE.DodecahedronGeometry(0.6, 0);
    for (let i = 0; i < 24; i++) {
      const rx = (rng() - 0.5) * 14.5;
      const rz = (rng() - 0.5) * 19.0;
      if (Math.abs(rx) < 2.2 && rz > -5) continue; // keep center walkway clear
      const r = new THREE.Mesh(rubbleGeo, i % 2 === 0 ? stoneMat : mossyStoneMat);
      const sc = 0.55 + rng() * 1.1;
      r.scale.set(sc * 1.2, sc * 0.72, sc);
      r.position.set(rx, 0.35 + sc * 0.12, rz);
      r.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      crypt.add(r);
    }

    const cl = buildLeadingLantern(
      'lantern_crypt_entry',
      cx - 3.6,
      gy,
      cz + 10.6,
      2.4,
      0.1,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      3.7,
      true
    );
    group.add(cl.group);
    lanterns.push(cl.node);

    const cl2 = buildLeadingLantern(
      'lantern_crypt_altar',
      cx + 2.5,
      gy + 0.35,
      cz - 6.6,
      1.95,
      -2.2,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      4.9,
      true
    );
    group.add(cl2.group);
    lanterns.push(cl2.node);

    group.add(crypt);
  }

  // =========================================================================
  // 3. AGED WOODEN BRIDGES (bridge_south, bridge_west) & SWAMP BOARDWALK
  // =========================================================================
  const buildWoodenBridge = (id: string, cx: number, cz: number, length: number, width: number, rotY: number) => {
    const r = queryRiver(cx, cz);
    const deckY = Math.max(r.waterY + 1.45, getGroundHeight(cx, cz) + 0.4);
    const bridge = new THREE.Group();
    bridge.position.set(cx, deckY, cz);
    bridge.rotation.y = rotY;
    exclusionZones.push({ x: cx, z: cz, r: length * 0.6 });

    // Plank deck with realistic individual plank variation
    const plankCount = Math.floor(length / 0.42);
    const plankGeo = new THREE.BoxGeometry(0.36, 0.11, width);
    for (let i = 0; i < plankCount; i++) {
      const px = -length * 0.5 + (i + 0.5) * (length / plankCount);
      const plank = new THREE.Mesh(plankGeo, i % 3 === 0 ? darkTimberMat : woodMat);
      plank.position.set(px, (rng() - 0.5) * 0.025, (rng() - 0.5) * 0.08);
      plank.receiveShadow = true;
      bridge.add(plank);
    }

    // Stringers & deep timber pilings anchored into riverbed
    for (const sz of [-width * 0.42, width * 0.42]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(length, 0.28, 0.22), darkTimberMat);
      beam.position.set(0, -0.18, sz);
      bridge.add(beam);

      for (const px of [-length * 0.36, 0, length * 0.36]) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 4.6, 8), darkTimberMat);
        pile.position.set(px, -2.3, sz);
        bridge.add(pile);
      }

      // Weathered railings with deliberate missing/broken gap for horror realism
      const posts = 5;
      for (let p = 0; p < posts; p++) {
        const px = -length * 0.44 + (p / (posts - 1)) * (length * 0.88);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.05, 0.14), woodMat);
        post.position.set(px, 0.52, sz);
        post.rotation.z = (rng() - 0.5) * 0.08;
        bridge.add(post);
      }
      const railLen = length * 0.44;
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(railLen, 0.09, 0.09), woodMat);
      r1.position.set(-length * 0.24, 0.96, sz);
      bridge.add(r1);
      if (sz > 0) {
        const r2 = new THREE.Mesh(new THREE.BoxGeometry(railLen * 0.85, 0.09, 0.09), woodMat);
        r2.position.set(length * 0.25, 0.92, sz);
        r2.rotation.z = -0.06;
        bridge.add(r2);
      }
    }

    // Stone bank abutments
    for (const sx of [-length * 0.5, length * 0.5]) {
      const ab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, width + 0.9), mossyStoneMat);
      ab.position.set(sx, -1.05, 0);
      ab.receiveShadow = true;
      bridge.add(ab);
    }

    decks.push({
      id,
      cx,
      cz,
      rotY,
      halfLen: length * 0.52,
      halfWid: width * 0.52,
      yStart: deckY + 0.06,
      yEnd: deckY + 0.06,
      surface: 'wood',
      stepUpLimit: 1.4,
    });

    // Warm guiding bridge lantern at entry
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const lx = cx - (length * 0.46) * cos + (width * 0.52) * sin;
    const lz = cz + (length * 0.46) * sin + (width * 0.52) * cos;
    const bl = buildLeadingLantern(
      `lantern_${id}`,
      lx,
      getGroundHeight(lx, lz),
      lz,
      2.3,
      rotY,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      id.length * 0.71,
      true
    );
    group.add(bl.group);
    lanterns.push(bl.node);

    group.add(bridge);
  };

  buildWoodenBridge('bridge_south', WORLD_POI_COORDS.bridge_south.x, WORLD_POI_COORDS.bridge_south.z, 17.5, 3.6, 0.52);
  buildWoodenBridge('bridge_west', WORLD_POI_COORDS.bridge_west.x, WORLD_POI_COORDS.bridge_west.z, 14.5, 3.2, -0.05);

  // Swamp Marsh Boardwalk (zigzagging wet planks across black swamp water)
  {
    const bx = WORLD_POI_COORDS.swamp_boardwalk.x;
    const bz = WORLD_POI_COORDS.swamp_boardwalk.z;
    const waterY = SWAMP_CENTER.waterY;
    const deckY = waterY + 0.34;
    const bw = new THREE.Group();
    const len = 34.0;
    const wid = 2.4;
    const rotY = -0.35;
    bw.position.set(bx, deckY, bz);
    bw.rotation.y = rotY;
    exclusionZones.push({ x: bx, z: bz, r: 19 });

    for (let i = 0; i < 64; i++) {
      const px = -len * 0.5 + (i / 63) * len;
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, wid + (rng() - 0.5) * 0.16), i % 4 === 0 ? darkTimberMat : woodMat);
      p.position.set(px, (rng() - 0.5) * 0.025, 0);
      p.rotation.y = (rng() - 0.5) * 0.04;
      p.receiveShadow = true;
      bw.add(p);
    }
    for (let i = 0; i < 9; i++) {
      const px = -len * 0.45 + (i / 8) * (len * 0.9);
      for (const sz of [-1.1, 1.1]) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 2.8, 6), darkTimberMat);
        pile.position.set(px, -1.0, sz);
        bw.add(pile);
      }
    }
    decks.push({
      id: 'swamp_boardwalk_deck',
      cx: bx,
      cz: bz,
      rotY,
      halfLen: len * 0.52,
      halfWid: wid * 0.56,
      yStart: deckY + 0.06,
      yEnd: deckY + 0.06,
      surface: 'wood',
      stepUpLimit: 1.3,
    });

    const swL = buildLeadingLantern(
      'lantern_swamp_walk',
      bx + 12.0,
      deckY,
      bz - 4.2,
      2.15,
      0.8,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      5.5,
      true
    );
    group.add(swL.group);
    lanterns.push(swL.node);
    group.add(bw);
  }

  // =========================================================================
  // 4. ABANDONED SAWMILL / SHED (Aserradero Abandonado)
  // =========================================================================
  {
    const sx = WORLD_POI_COORDS.sawmill.x;
    const sz = WORLD_POI_COORDS.sawmill.z;
    const gy = getGroundHeight(sx, sz);
    const mill = new THREE.Group();
    mill.position.set(sx, gy, sz);
    exclusionZones.push({ x: sx, z: sz, r: 21 });

    // Raised timber platform floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(15.0, 0.42, 9.2), woodMat);
    floor.position.y = 0.21;
    floor.receiveShadow = true;
    mill.add(floor);
    decks.push({
      id: 'sawmill_floor',
      cx: sx,
      cz: sz,
      rotY: 0,
      halfLen: 7.4,
      halfWid: 4.5,
      yStart: gy + 0.42,
      yEnd: gy + 0.42,
      surface: 'wood',
      stepUpLimit: 1.1,
    });

    // Heavy structural posts & open shed roof
    for (const px of [-6.8, -2.2, 2.2, 6.8]) {
      for (const pz of [-4.0, 4.0]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.6, 0.28), darkTimberMat);
        post.position.set(px, 2.5, pz);
        post.castShadow = true;
        mill.add(post);
        circles.push({ x: sx + px, z: sz + pz, r: 0.24, kind: 'pillar' });
      }
    }
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(16.4, 0.14, 5.8), rustMat);
    roofL.position.set(0, 5.2, -2.4);
    roofL.rotation.x = 0.26;
    roofL.castShadow = true;
    mill.add(roofL);
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(16.4, 0.14, 5.8), rustMat);
    roofR.position.set(0, 5.2, 2.4);
    roofR.rotation.x = -0.26;
    roofR.castShadow = true;
    mill.add(roofR);

    // Saw bench + rusted circular blade
    const bench = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.9, 1.3), darkTimberMat);
    bench.position.set(0, 0.85, 0);
    mill.add(bench);
    obbs.push({ x: sx, z: sz, halfW: 2.85, halfD: 0.72, rotY: 0, kind: 'prop' as 'altar' });

    const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.04, 24), rustMat);
    blade.rotation.x = Math.PI / 2;
    blade.position.set(0.4, 1.32, 0.0);
    mill.add(blade);

    // Stacked felled timber piles outside
    const logGeo = new THREE.CylinderGeometry(0.26, 0.29, 5.8, 10);
    logGeo.rotateZ(Math.PI / 2);
    for (const [ox, oz] of [[-4.5, 9.2], [5.8, 8.6], [10.6, -1.8]]) {
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 4 - row; col++) {
          const log = new THREE.Mesh(logGeo, darkTimberMat);
          log.position.set(ox, 0.26 + row * 0.44, oz + (col - (3 - row) * 0.5) * 0.52);
          log.castShadow = true;
          mill.add(log);
        }
      }
      obbs.push({ x: sx + ox, z: sz + oz, halfW: 2.95, halfD: 1.15, rotY: 0, kind: 'fence' });
    }

    // Rusted oil barrels
    const barrelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.92, 12);
    for (const [bx, bz] of [[-6.1, -3.1], [-5.3, -3.2], [6.0, 3.1]]) {
      const b = new THREE.Mesh(barrelGeo, rustMat);
      b.position.set(bx, 0.88, bz);
      mill.add(b);
      circles.push({ x: sx + bx, z: sz + bz, r: 0.38, kind: 'barrel' });
    }

    const ml = buildLeadingLantern(
      'lantern_sawmill',
      sx - 7.1,
      gy,
      sz + 4.9,
      2.5,
      -0.3,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      2.8,
      true
    );
    group.add(ml.group);
    lanterns.push(ml.node);
    group.add(mill);
  }

  // =========================================================================
  // 5. ABANDONED CAMPSITE (Campamento Abandonado)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.campsite.x;
    const cz = WORLD_POI_COORDS.campsite.z;
    const gy = getGroundHeight(cx, cz);
    const camp = new THREE.Group();
    camp.position.set(cx, gy, cz);
    exclusionZones.push({ x: cx, z: cz, r: 10 });

    // Stone campfire ring + charred logs
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), stoneMat);
      st.position.set(Math.cos(a) * 0.95, 0.14, Math.sin(a) * 0.95);
      st.scale.set(1.2, 0.72, 1.0);
      camp.add(st);
    }
    const ash = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.85, 0.08, 12), new THREE.MeshStandardMaterial({ color: 0x1a1918, roughness: 0.98 }));
    ash.position.y = 0.04;
    camp.add(ash);
    for (let i = 0; i < 3; i++) {
      const charLog = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.15, 6), ironMat);
      charLog.rotation.set(0.18, (i * 2.1) + 0.4, Math.PI * 0.46);
      charLog.position.y = 0.16;
      camp.add(charLog);
    }

    // Sitting log benches
    for (const ang of [0.8, 2.9, 5.1]) {
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.23, 2.2, 8), darkTimberMat);
      seat.rotation.z = Math.PI / 2;
      seat.rotation.y = ang + Math.PI / 2;
      seat.position.set(Math.cos(ang) * 2.75, 0.22, Math.sin(ang) * 2.75);
      camp.add(seat);
    }

    // Torn canvas lean-to shelter
    const tarp = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 2.8, 4, 3), tarpMat);
    tarp.position.set(-4.0, 1.25, -2.5);
    tarp.rotation.set(-0.68, 0.42, 0);
    camp.add(tarp);

    const cl = buildLeadingLantern(
      'lantern_campsite',
      cx + 2.4,
      gy,
      cz + 2.6,
      1.95,
      -0.6,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      6.1,
      true
    );
    group.add(cl.group);
    lanterns.push(cl.node);
    group.add(camp);
  }

  // =========================================================================
  // 6. FOLKLORE MONOLITH CIRCLE (Círculo de Monolitos)
  // =========================================================================
  {
    const mx = WORLD_POI_COORDS.monoliths.x;
    const mz = WORLD_POI_COORDS.monoliths.z;
    const gy = getGroundHeight(mx, mz);
    const ring = new THREE.Group();
    ring.position.set(mx, gy, mz);
    exclusionZones.push({ x: mx, z: mz, r: 16 });

    const count = 9;
    const radius = 10.5;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const sx = Math.cos(a) * radius;
      const sz = Math.sin(a) * radius;
      const h = 3.2 + (i % 3) * 1.45;
      const mGeo = new THREE.BoxGeometry(1.15 + rng() * 0.45, h, 0.8 + rng() * 0.35, 2, 4, 2);
      const mp = mGeo.attributes.position;
      const seedOff = i * 7.13;
      for (let v = 0; v < mp.count; v++) {
        const ox = mp.getX(v);
        const py = mp.getY(v);
        const oz = mp.getZ(v);
        const topT = Math.max(0, (py + h * 0.5) / h);
        const taper = 1.0 - topT * 0.30;
        const jx = Math.sin(py * 2.1 + oz * 3.7 + seedOff) * 0.09;
        const jz = Math.cos(py * 1.9 + ox * 3.1 - seedOff) * 0.08;
        mp.setXYZ(v, ox * taper + jx, py, oz * taper + jz);
      }
      mGeo.computeVertexNormals();
      const mono = new THREE.Mesh(mGeo, mossyStoneMat);
      mono.position.set(sx, h * 0.44, sz);
      mono.rotation.set((rng() - 0.5) * 0.14, -a + Math.PI * 0.5, (rng() - 0.5) * 0.12);
      mono.castShadow = true;
      mono.receiveShadow = true;
      ring.add(mono);
      circles.push({ x: mx + sx, z: mz + sz, r: 0.9, kind: 'rock' });
    }
    // Central mossy stone altar slab
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.2, 0.9, 7), stoneMat);
    altar.position.y = 0.42;
    ring.add(altar);
    circles.push({ x: mx, z: mz, r: 2.0, kind: 'rock' });

    const mL = buildLeadingLantern(
      'lantern_monoliths',
      mx + 2.8,
      gy,
      mz + 8.5,
      2.05,
      0.3,
      woodMat,
      ironMat,
      lanternGlassMat,
      haloTex,
      7.4,
      true
    );
    group.add(mL.group);
    lanterns.push(mL.node);
    group.add(ring);
  }

  // =========================================================================
  // 7. MOSSY FOREST WELL (Pozo Musgoso) & HIGH RIDGE OVERLOOK CAIRN
  // =========================================================================
  {
    const wx = WORLD_POI_COORDS.north_well.x;
    const wz = WORLD_POI_COORDS.north_well.z;
    const gy = getGroundHeight(wx, wz);
    const well = new THREE.Group();
    well.position.set(wx, gy, wz);
    exclusionZones.push({ x: wx, z: wz, r: 8 });

    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.34, 8, 16), mossyStoneMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.72;
    well.add(rim);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.58, 1.2, 16, 1, true), mossyStoneMat);
    shaft.position.y = 0.25;
    well.add(shaft);
    circles.push({ x: wx, z: wz, r: 1.7, kind: 'well' });

    const wL = buildLeadingLantern('lantern_north_well', wx + 2.4, gy, wz + 2.2, 2.2, 0.5, woodMat, ironMat, lanternGlassMat, haloTex, 8.2, true);
    group.add(wL.group);
    lanterns.push(wL.node);
    group.add(well);
  }

  {
    const ox = WORLD_POI_COORDS.overlook.x;
    const oz = WORLD_POI_COORDS.overlook.z;
    const gy = getGroundHeight(ox, oz);
    const ov = new THREE.Group();
    ov.position.set(ox, gy, oz);
    exclusionZones.push({ x: ox, z: oz, r: 12 });

    // Stacked stone summit cairn
    for (let i = 0; i < 6; i++) {
      const r = 1.25 - i * 0.17;
      const disk = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), stoneMat);
      disk.scale.set(1.2, 0.42, 1.1);
      disk.position.y = 0.25 + i * 0.48;
      ov.add(disk);
    }
    circles.push({ x: ox, z: oz, r: 1.3, kind: 'rock' });

    const oL = buildLeadingLantern('lantern_overlook', ox - 3.0, gy, oz + 3.0, 2.55, -0.7, woodMat, ironMat, lanternGlassMat, haloTex, 9.1, true);
    group.add(oL.group);
    lanterns.push(oL.node);
    group.add(ov);
  }

  // Strategic trailside leading-line lanterns guiding sightlines through deep forest darkness
  const trailGuides: ReadonlyArray<[string, number, number, number]> = [
    ['guide_east_1', 58, 13, 0.3],
    ['guide_east_2', 92, 31, 0.45],
    ['guide_west_1', -86, -18, 0.0],
    ['guide_north_1', -6, -74, 1.4],
    ['guide_north_2', -12, -138, 1.5],
    ['guide_north_3', -16, -196, 1.5],
    ['guide_lookout_1', 102, -68, -0.6],
    ['guide_lookout_2', 168, -108, -0.6],
    ['guide_swamp_1', -68, 48, 0.7],
    ['guide_swamp_2', -128, 108, 0.75],
    ['guide_mono_1', -176, -58, 0.8],
    ['guide_well_1', -64, -72, 0.65],
  ];
  for (let i = 0; i < trailGuides.length; i++) {
    const [gid, gx, gz, rot] = trailGuides[i];
    const lgy = getGroundHeight(gx, gz);
    const gl = buildLeadingLantern(gid, gx, lgy, gz, 2.45, rot, woodMat, ironMat, lanternGlassMat, haloTex, i * 1.37, true);
    group.add(gl.group);
    lanterns.push(gl.node);
    circles.push({ x: gx, z: gz, r: 0.22, kind: 'prop' });
  }

  return {
    group,
    circles,
    obbs,
    decks,
    lanterns,
    exclusionZones,
    dispose: () => {
      for (const l of lanterns) {
        l.flame.dispose();
        (l.haloSprite.material as THREE.Material).dispose();
      }
      for (const d of disposables) d.dispose();
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry) {
          mesh.geometry.dispose();
        }
      });
    },
  };
}
