/**
 * Photorealistic weathered PBR props for UMBRA Phase 2 narrative & distant landmarks:
 * - 4 distinct expedition relics (military radio transceiver, HV breaker box,
 *   watertight swamp sample cylinder + leather satchel, engraved bronze crypt astrolabe)
 * - 8 aged field notes & vintage reel/cassette field recorders seated on wooden crates/stumps
 * - 6 carved wooden trail signposts with real weathered painted directional arms
 * - Environmental storytelling vignettes along distant trails (surveyor tripod, log stacks,
 *   oil drums, cairns & melted ritual candles at monoliths)
 *
 * Strictly grounded, non-glowing photorealistic craft (zero plastic spheres, zero starburst glare).
 */

import * as THREE from 'three';
import {
  computeSignArmYaw,
  type StoryNoteDef,
  type StoryRelicKind,
  type TrailSignpostDef,
} from '../narrative/valleyStory';
import { WORLD_POI_COORDS } from '../world/splinesAndWater';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finalizeCanvasTex(canvas: HTMLCanvasElement, isColor = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function createWeatheredPaperTex(title: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 320);
  const grad = ctx.createLinearGradient(0, 0, 256, 320);
  grad.addColorStop(0, '#c8b896');
  grad.addColorStop(0.5, '#b8a582');
  grad.addColorStop(1, '#8c7a5b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 320);

  // Damp water-stain corners & subtle creases
  for (let i = 0; i < 6; i++) {
    const rx = ((i * 73) % 256);
    const ry = ((i * 119) % 320);
    const rg = ctx.createRadialGradient(rx, ry, 4, rx, ry, 62);
    rg.addColorStop(0, 'rgba(62, 46, 30, 0.28)');
    rg.addColorStop(1, 'rgba(62, 46, 30, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, 256, 320);
  }
  ctx.strokeStyle = 'rgba(42, 34, 24, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 162);
  ctx.lineTo(256, 158);
  ctx.stroke();

  // Header & ruled handwriting lines
  ctx.fillStyle = '#251e16';
  ctx.font = 'bold 17px Georgia, serif';
  ctx.fillText(title.slice(0, 22), 20, 44);
  ctx.fillRect(20, 54, 180, 1.5);

  ctx.strokeStyle = 'rgba(34, 26, 20, 0.55)';
  ctx.lineWidth = 1.6;
  for (let row = 0; row < 12; row++) {
    const y = 82 + row * 17;
    const len = row === 11 ? 105 : 175 + ((row * 37) % 36);
    ctx.beginPath();
    ctx.moveTo(22, y);
    ctx.lineTo(22 + len, y + ((row % 3) - 1) * 0.8);
    ctx.stroke();
  }
  return finalizeCanvasTex(c, true);
}

function createRadioFaceTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.fillStyle = '#2f382e';
  ctx.fillRect(0, 0, 256, 128);

  // Scratches & panel screws
  ctx.strokeStyle = 'rgba(180, 188, 170, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(6, 6, 244, 116);

  // Analog backlit amber frequency scale
  ctx.fillStyle = '#18140d';
  ctx.fillRect(22, 22, 134, 46);
  ctx.fillStyle = '#a87d44';
  ctx.fillRect(28, 30, 122, 30);
  ctx.fillStyle = '#1a1208';
  ctx.font = 'bold 14px monospace';
  ctx.fillText('142.8 MHz', 36, 50);

  // Red dial needle
  ctx.fillStyle = '#992820';
  ctx.fillRect(102, 26, 2.5, 38);

  // Perforated speaker grille
  ctx.fillStyle = '#141714';
  for (let r = 0; r < 4; r++) {
    for (let col = 0; col < 11; col++) {
      ctx.beginPath();
      ctx.arc(28 + col * 11, 84 + r * 9, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Right-side VU meter
  ctx.fillStyle = '#c8be9d';
  ctx.fillRect(172, 22, 62, 42);
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(203, 60, 24, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
  ctx.strokeStyle = '#9e2620';
  ctx.beginPath();
  ctx.moveTo(203, 58);
  ctx.lineTo(217, 34);
  ctx.stroke();

  ctx.fillStyle = '#d4ccb8';
  ctx.font = 'bold 9px monospace';
  ctx.fillText('TX-4', 188, 92);
  return finalizeCanvasTex(c, true);
}

function createBreakerLabelTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#9e7828';
  ctx.fillRect(0, 0, 256, 256);

  // Edge rust grime
  const g = ctx.createRadialGradient(128, 128, 40, 128, 128, 175);
  g.addColorStop(0, 'rgba(65, 42, 18, 0)');
  g.addColorStop(1, 'rgba(54, 30, 16, 0.65)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Black/yellow hazard stencil band
  ctx.fillStyle = '#1d1a16';
  ctx.fillRect(18, 22, 220, 44);
  ctx.fillStyle = '#d4a644';
  ctx.font = 'bold 20px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('ALTA TENSIÓN', 128, 52);

  // Recessed warning emblem
  ctx.strokeStyle = '#1e1912';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 86);
  ctx.lineTo(174, 168);
  ctx.lineTo(82, 168);
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = '#1e1912';
  ctx.beginPath();
  ctx.moveTo(132, 108);
  ctx.lineTo(116, 138);
  ctx.lineTo(130, 138);
  ctx.lineTo(122, 160);
  ctx.lineTo(142, 130);
  ctx.lineTo(128, 130);
  ctx.closePath();
  ctx.fill();

  ctx.font = 'bold 14px monospace';
  ctx.fillText('SECTOR SUR · 220V', 128, 210);
  return finalizeCanvasTex(c, true);
}

function createSignboardTex(label: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 96);
  ctx.fillStyle = '#473626';
  ctx.fillRect(0, 0, 512, 96);

  // Aged horizontal wood grain streaks
  for (let y = 0; y < 96; y += 3) {
    const shade = (y * 17) % 19;
    ctx.fillStyle = `rgba(32, 22, 14, ${0.08 + shade * 0.01})`;
    ctx.fillRect(0, y, 512, 2);
  }
  // Subtle damp moss along bottom edge
  const mg = ctx.createLinearGradient(0, 74, 0, 96);
  mg.addColorStop(0, 'rgba(42, 54, 34, 0)');
  mg.addColorStop(1, 'rgba(34, 46, 26, 0.52)');
  ctx.fillStyle = mg;
  ctx.fillRect(0, 74, 512, 22);

  // Painted directional border & off-white stencil arrow text
  ctx.strokeStyle = 'rgba(218, 206, 182, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 8, 496, 80);

  ctx.fillStyle = '#ded4be';
  ctx.font = 'bold 31px Georgia, serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${label.toUpperCase()}  →`, 26, 49);
  return finalizeCanvasTex(c, true);
}

export interface StoryPropAssets {
  disposables: Array<{ dispose: () => void }>;
  darkWoodMat: THREE.MeshStandardMaterial;
  rustIronMat: THREE.MeshStandardMaterial;
  brassMat: THREE.MeshStandardMaterial;
  oliveSteelMat: THREE.MeshStandardMaterial;
  leatherMat: THREE.MeshStandardMaterial;
  tarpMat: THREE.MeshStandardMaterial;
  stoneMat: THREE.MeshStandardMaterial;
  candleMat: THREE.MeshStandardMaterial;
}

export function createStoryPropAssets(): StoryPropAssets {
  const darkWoodMat = new THREE.MeshStandardMaterial({
    color: 0x3b2c20,
    roughness: 0.9,
    metalness: 0.04,
  });
  const rustIronMat = new THREE.MeshStandardMaterial({
    color: 0x45352d,
    roughness: 0.68,
    metalness: 0.72,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0x9b7a3f,
    roughness: 0.38,
    metalness: 0.86,
  });
  const oliveSteelMat = new THREE.MeshStandardMaterial({
    color: 0x374035,
    roughness: 0.56,
    metalness: 0.62,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x402719,
    roughness: 0.74,
    metalness: 0.05,
  });
  const tarpMat = new THREE.MeshStandardMaterial({
    color: 0x394440,
    roughness: 0.86,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x4d4b47,
    roughness: 0.92,
    metalness: 0.04,
  });
  const candleMat = new THREE.MeshStandardMaterial({
    color: 0xbda98a,
    roughness: 0.65,
    metalness: 0.0,
  });
  return {
    darkWoodMat,
    rustIronMat,
    brassMat,
    oliveSteelMat,
    leatherMat,
    tarpMat,
    stoneMat,
    candleMat,
    disposables: [darkWoodMat, rustIronMat, brassMat, oliveSteelMat, leatherMat, tarpMat, stoneMat, candleMat],
  };
}

/** Builds a wooden field crate pedestal so distant relics & notes never lie invisible in tall grass. */
function buildSmallFieldCrate(assets: StoryPropAssets, w = 0.62, h = 0.44, d = 0.46): THREE.Group {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), assets.darkWoodMat);
  box.position.y = h * 0.5;
  box.castShadow = true;
  box.receiveShadow = true;
  g.add(box);
  // Metal corner straps
  for (const sx of [-1, 1]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.032, h + 0.01, d + 0.012), assets.rustIronMat);
    band.position.set(sx * (w * 0.46), h * 0.5, 0);
    g.add(band);
  }
  return g;
}

/** Builds one of the 4 unique photorealistic Phase 2 expedition relic props + its grounded rest stand. */
export function buildStoryRelicProp(
  kind: StoryRelicKind,
  assets: StoryPropAssets,
  contactShadowMat: THREE.Material
): { restGroup: THREE.Group; itemGroup: THREE.Group } {
  const restGroup = new THREE.Group();
  const itemGroup = new THREE.Group();

  const ao = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), contactShadowMat);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.014;
  ao.renderOrder = 1;
  restGroup.add(ao);

  if (kind === 'transceiver') {
    const crate = buildSmallFieldCrate(assets, 0.72, 0.52, 0.48);
    restGroup.add(crate);

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.26), assets.oliveSteelMat);
    body.position.y = 0.12;
    body.castShadow = true;
    itemGroup.add(body);

    const faceTex = createRadioFaceTex();
    assets.disposables.push(faceTex);
    const faceMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness: 0.48,
      metalness: 0.35,
      emissive: new THREE.Color(0x4a3114),
      emissiveMap: faceTex,
      emissiveIntensity: 0.32,
    });
    assets.disposables.push(faceMat);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.20), faceMat);
    face.position.set(0, 0.12, 0.132);
    itemGroup.add(face);

    // Knurled brass tuning knobs & telescoping whip antenna
    for (const kx of [-0.14, 0.15]) {
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.026, 12), assets.brassMat);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(kx, 0.06, 0.14);
      itemGroup.add(knob);
    }
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.009, 0.66, 8), assets.rustIronMat);
    ant.position.set(-0.18, 0.54, -0.06);
    ant.rotation.z = 0.08;
    itemGroup.add(ant);

    // Side handset resting on cradle
    const handset = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.22), assets.rustIronMat);
    handset.position.set(0.24, 0.16, 0.02);
    itemGroup.add(handset);

    itemGroup.position.y = 0.52;
  } else if (kind === 'breaker_key') {
    const crate = buildSmallFieldCrate(assets, 0.68, 0.46, 0.46);
    restGroup.add(crate);

    const lblTex = createBreakerLabelTex();
    assets.disposables.push(lblTex);
    const caseMat = new THREE.MeshStandardMaterial({
      map: lblTex,
      roughness: 0.52,
      metalness: 0.58,
    });
    assets.disposables.push(caseMat);

    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.20, 0.34), caseMat);
    box.position.y = 0.10;
    box.castShadow = true;
    itemGroup.add(box);

    // Heavy industrial handle & ceramic bushings
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.026, 0.032), assets.rustIronMat);
    handle.position.set(0, 0.12, 0.19);
    itemGroup.add(handle);
    for (const bx of [-0.11, 0.11]) {
      const bush = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.08, 10), assets.brassMat);
      bush.position.set(bx, 0.23, 0);
      itemGroup.add(bush);
    }
    itemGroup.position.y = 0.46;
  } else if (kind === 'sample_tube') {
    const crate = buildSmallFieldCrate(assets, 0.64, 0.38, 0.44);
    restGroup.add(crate);

    // Worn leather expedition satchel underneath
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.28), assets.leatherMat);
    bag.position.set(-0.02, 0.055, 0);
    bag.castShadow = true;
    itemGroup.add(bag);
    for (const sx of [-0.12, 0.10]) {
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.116, 0.286), assets.brassMat);
      buckle.position.set(sx, 0.056, 0);
      itemGroup.add(buckle);
    }
    // Ribbed watertight steel sample tube on top
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.38, 14), assets.oliveSteelMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(0.02, 0.165, 0.02);
    tube.castShadow = true;
    itemGroup.add(tube);
    for (const cx of [-0.16, 0, 0.18]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.012, 8, 16), assets.brassMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(cx, 0.165, 0.02);
      itemGroup.add(ring);
    }
    itemGroup.position.y = 0.38;
  } else {
    // Crypt Bronze Astrolabe Seal on carved stone altar plinth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.86, 0.72), assets.stoneMat);
    plinth.position.y = 0.43;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    restGroup.add(plinth);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.1, 0.84), assets.stoneMat);
    cap.position.y = 0.9;
    cap.castShadow = true;
    restGroup.add(cap);

    // Velvet cushion & multi-ring bronze astrolabe seal
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 10, 28), assets.brassMat);
    outerRing.rotation.x = Math.PI / 2;
    outerRing.position.y = 0.06;
    itemGroup.add(outerRing);

    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.016, 8, 22), assets.brassMat);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.rotation.y = 0.3;
    innerRing.position.y = 0.08;
    itemGroup.add(innerRing);

    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.018, 0.024), assets.rustIronMat);
    bar.position.y = 0.075;
    itemGroup.add(bar);

    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.054, 0.04, 16),
      new THREE.MeshStandardMaterial({ color: 0x1a1e22, roughness: 0.22, metalness: 0.88 })
    );
    core.position.y = 0.07;
    itemGroup.add(core);
    itemGroup.position.y = 0.95;
  }

  return { restGroup, itemGroup };
}

/** Builds a realistic aged parchment note or field cassette recorder resting on a weathered stump/crate. */
export function buildStoryNoteProp(
  note: StoryNoteDef,
  assets: StoryPropAssets,
  contactShadowMat: THREE.Material
): { restGroup: THREE.Group; itemGroup: THREE.Group } {
  const restGroup = new THREE.Group();
  const itemGroup = new THREE.Group();

  const ao = new THREE.Mesh(new THREE.CircleGeometry(0.42, 14), contactShadowMat);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.012;
  ao.renderOrder = 1;
  restGroup.add(ao);

  const stand = buildSmallFieldCrate(assets, 0.46, 0.44, 0.38);
  restGroup.add(stand);

  if (note.isTape) {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.19), assets.rustIronMat);
    body.position.y = 0.04;
    body.castShadow = true;
    itemGroup.add(body);
    for (const rx of [-0.06, 0.06]) {
      const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.018, 12), assets.brassMat);
      reel.position.set(rx, 0.086, -0.015);
      itemGroup.add(reel);
    }
    const tapeBtn = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.016, 0.025),
      new THREE.MeshStandardMaterial({ color: 0x8d2b22, roughness: 0.48 })
    );
    tapeBtn.position.set(0.08, 0.085, 0.06);
    itemGroup.add(tapeBtn);
  } else {
    const paperTex = createWeatheredPaperTex(note.title);
    assets.disposables.push(paperTex);
    const paperMat = new THREE.MeshStandardMaterial({
      map: paperTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    assets.disposables.push(paperMat);
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.012, 0.31), paperMat);
    sheet.position.y = 0.008;
    sheet.castShadow = true;
    itemGroup.add(sheet);

    // Subtle brass compass paperweight holding sheet against wind
    const weight = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.016, 12), assets.brassMat);
    weight.position.set(0.075, 0.022, -0.08);
    itemGroup.add(weight);
  }

  itemGroup.position.y = 0.44;
  return { restGroup, itemGroup };
}

/** Builds a tall weathered wooden directional trail signpost pointing accurately toward valley POIs. */
export function buildTrailSignpost(def: TrailSignpostDef, assets: StoryPropAssets): THREE.Group {
  const g = new THREE.Group();
  const postH = 2.65;
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, postH, 0.15), assets.darkWoodMat);
  post.position.y = postH * 0.5;
  post.castShadow = true;
  post.receiveShadow = true;
  g.add(post);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.06, 0.19), assets.rustIronMat);
  cap.position.y = postH + 0.02;
  g.add(cap);

  for (let i = 0; i < def.arms.length; i++) {
    const arm = def.arms[i];
    const tex = createSignboardTex(arm.label);
    assets.disposables.push(tex);
    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.88,
      metalness: 0.02,
    });
    assets.disposables.push(faceMat);

    const armGroup = new THREE.Group();
    const y = postH - 0.32 - i * 0.27;
    armGroup.position.y = y;
    armGroup.rotation.y = computeSignArmYaw(def.x, def.z, arm.targetX, arm.targetZ);

    const plank = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.20, 0.045),
      [assets.darkWoodMat, assets.darkWoodMat, assets.darkWoodMat, assets.darkWoodMat, faceMat, faceMat]
    );
    plank.position.x = 0.56;
    plank.castShadow = true;
    armGroup.add(plank);
    g.add(armGroup);
  }

  return g;
}

/**
 * Builds static atmospheric storytelling vignettes across distant trails & landmarks
 * so leaving the initial cabins feels eerie, inhabited, and richly grounded.
 */
export function buildStoryVignettes(
  assets: StoryPropAssets,
  groundHeightAt: (x: number, z: number) => number,
  contactShadowMat: THREE.Material
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'StoryVignettes';

  // 1. Abandoned surveyor tripod & folded tarp at Campamento Abandonado
  {
    const cx = WORLD_POI_COORDS.campsite.x - 1.8;
    const cz = WORLD_POI_COORDS.campsite.z + 1.4;
    const gy = groundHeightAt(cx, cz);
    const camp = new THREE.Group();
    camp.position.set(cx, gy, cz);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 1.58, 6), assets.darkWoodMat);
      leg.position.set(Math.cos(a) * 0.34, 0.68, Math.sin(a) * 0.34);
      leg.rotation.set(Math.sin(a) * 0.34, 0, -Math.cos(a) * 0.34);
      leg.castShadow = true;
      camp.add(leg);
    }
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.11, 12), assets.brassMat);
    head.position.y = 1.38;
    camp.add(head);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.36, 12), assets.oliveSteelMat);
    scope.rotation.z = Math.PI / 2;
    scope.position.y = 1.49;
    camp.add(scope);

    // Torn olive canvas tarp draped over low logs
    const tarp = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.8, 4, 3), assets.tarpMat);
    tarp.rotation.set(-Math.PI * 0.42, 0.4, 0.12);
    tarp.position.set(-2.2, 0.38, -1.6);
    tarp.castShadow = true;
    tarp.receiveShadow = true;
    camp.add(tarp);

    const ao = new THREE.Mesh(new THREE.CircleGeometry(1.4, 16), contactShadowMat);
    ao.rotation.x = -Math.PI / 2;
    ao.position.y = 0.02;
    camp.add(ao);
    root.add(camp);
  }

  // 2. Stacked logs & rusted oil drum near Aserradero & Puente Sur
  const logSpots: Array<[number, number, number]> = [
    [WORLD_POI_COORDS.bridge_south.x + 8.5, WORLD_POI_COORDS.bridge_south.z + 5.2, 0.42],
    [WORLD_POI_COORDS.sawmill.x - 9.2, WORLD_POI_COORDS.sawmill.z + 4.8, -0.55],
  ];
  for (const [lx, lz, yaw] of logSpots) {
    const gy = groundHeightAt(lx, lz);
    const pile = new THREE.Group();
    pile.position.set(lx, gy, lz);
    pile.rotation.y = yaw;
    const rows = [
      [-0.42, 0.24], [0, 0.24], [0.42, 0.24],
      [-0.21, 0.62], [0.21, 0.62],
    ];
    for (const [ox, oy] of rows) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 2.8, 9), assets.darkWoodMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(0, oy, ox);
      log.castShadow = true;
      log.receiveShadow = true;
      pile.add(log);
    }
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 14), assets.rustIronMat);
    drum.position.set(1.85, 0.44, 0.35);
    drum.castShadow = true;
    pile.add(drum);
    root.add(pile);
  }

  // 3. Stone cairn trail markers & melted wax stubs around Círculo de Monolitos
  const mx = WORLD_POI_COORDS.monoliths.x;
  const mz = WORLD_POI_COORDS.monoliths.z;
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 + 0.3;
    const rx = mx + Math.cos(ang) * 5.2;
    const rz = mz + Math.sin(ang) * 5.2;
    const gy = groundHeightAt(rx, rz);
    const cairn = new THREE.Group();
    cairn.position.set(rx, gy, rz);
    for (let s = 0; s < 3; s++) {
      const r = 0.28 - s * 0.06;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), assets.stoneMat);
      st.scale.set(1.2, 0.55, 1.0);
      st.position.y = s * 0.2 + 0.1;
      st.rotation.y = i * 1.1 + s * 0.8;
      cairn.add(st);
    }
    const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.12, 8), assets.candleMat);
    stub.position.set(0.06, 0.62, 0.04);
    cairn.add(stub);
    root.add(cairn);
  }

  // 4. Weathered stone cairns along the eerie north road toward Ruinas de la Cripta
  const cryptRoad: Array<[number, number]> = [
    [-8, -74], [-14, -138], [-19, -196],
  ];
  for (let i = 0; i < cryptRoad.length; i++) {
    const [cx, cz] = cryptRoad[i];
    const gy = groundHeightAt(cx, cz);
    const marker = new THREE.Group();
    marker.position.set(cx, gy, cz);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.52, 7), assets.stoneMat);
    base.position.y = 0.26;
    base.castShadow = true;
    marker.add(base);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.42, 6), assets.stoneMat);
    top.position.y = 0.72;
    top.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.06;
    marker.add(top);
    root.add(marker);
  }

  return root;
}
