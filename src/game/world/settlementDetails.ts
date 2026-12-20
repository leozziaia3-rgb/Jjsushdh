/**
 * High-craft modular PBR textures, furnished interiors, architectural addons,
 * and hyperrealistic storytelling prop builders for the 5 settlements & citadel
 * of "Umbra: Terror en el bosque".
 *
 * Pure Three.js + CanvasTexture helpers — zero extra shadow maps, fully batched
 * via parent settlements group (only live flames are skipped from batching).
 */

import * as THREE from 'three';

export interface SettlementMaterialSet {
  stoneMat: THREE.MeshStandardMaterial;
  mossyStoneMat: THREE.MeshStandardMaterial;
  darkWoodMat: THREE.MeshStandardMaterial;
  plankMat: THREE.MeshStandardMaterial;
  barkMat: THREE.MeshStandardMaterial;
  splitWoodMat: THREE.MeshStandardMaterial;
  shingleMat: THREE.MeshStandardMaterial;
  canvasMat: THREE.MeshStandardMaterial;
  tarpMat: THREE.MeshStandardMaterial;
  rustIronMat: THREE.MeshStandardMaterial;
  bannerMat: THREE.MeshStandardMaterial;
  netMat: THREE.MeshStandardMaterial;
  lanternGlassMat: THREE.MeshStandardMaterial;
  windowGlassMat: THREE.MeshStandardMaterial;
  emberMat: THREE.MeshStandardMaterial;
  ropeMat: THREE.MeshStandardMaterial;
  fieldMapMat: THREE.MeshStandardMaterial;
  bedrollMat: THREE.MeshStandardMaterial;
  brassMat: THREE.MeshStandardMaterial;
  // Extended hyperrealism materials created in createDetailMaterials()
  rugMat: THREE.MeshStandardMaterial;
  quiltMat: THREE.MeshStandardMaterial;
  corrugatedMat: THREE.MeshStandardMaterial;
  hayMat: THREE.MeshStandardMaterial;
  noticeMat: THREE.MeshStandardMaterial;
  targetMat: THREE.MeshStandardMaterial;
  sackMat: THREE.MeshStandardMaterial;
  ceramicMat: THREE.MeshStandardMaterial;
  beaconRedMat: THREE.MeshBasicMaterial;
  charMat: THREE.MeshStandardMaterial;
}

export interface SettlementDetailTextures {
  rugMat: THREE.MeshStandardMaterial;
  quiltMat: THREE.MeshStandardMaterial;
  corrugatedMat: THREE.MeshStandardMaterial;
  hayMat: THREE.MeshStandardMaterial;
  noticeMat: THREE.MeshStandardMaterial;
  targetMat: THREE.MeshStandardMaterial;
  sackMat: THREE.MeshStandardMaterial;
  ceramicMat: THREE.MeshStandardMaterial;
  beaconRedMat: THREE.MeshBasicMaterial;
  charMat: THREE.MeshStandardMaterial;
  disposables: Array<{ dispose: () => void }>;
}

export interface DetailBoxFn {
  (w: number, h: number, d: number, tileU?: number, tileV?: number): THREE.BoxGeometry;
}

export interface DetailCylFn {
  (rTop: number, rBot: number, h: number, segs: number, tileU?: number, tileV?: number, openEnded?: boolean): THREE.CylinderGeometry;
}

export interface DetailRopeFn {
  (a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material): THREE.Mesh;
}

export interface DetailFlameFn {
  (parent: THREE.Group, lx: number, ly: number, lz: number, wx: number, wz: number, h: number, w: number, phase: number): void;
}

// --- Procedural hyperrealistic canvas textures (deterministic, zero moiré) ---

function makeWovenRugTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#4e211b';
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = '#9c7844';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 236, 172);
  ctx.strokeStyle = '#2d1410';
  ctx.lineWidth = 3;
  ctx.strokeRect(22, 22, 212, 148);
  // Central medallion diamond
  ctx.fillStyle = '#6f3224';
  ctx.beginPath();
  ctx.moveTo(128, 42);
  ctx.lineTo(188, 96);
  ctx.lineTo(128, 150);
  ctx.lineTo(68, 96);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#a8844c';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#2a221c';
  ctx.beginPath();
  ctx.arc(128, 96, 18, 0, Math.PI * 2);
  ctx.fill();
  // Subtle damp wear patches & wool threads
  for (let y = 0; y < 192; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(0,0,0,0.12)' : 'rgba(255,220,180,0.03)';
    ctx.fillRect(0, y, 256, 1);
  }
  const g = ctx.createRadialGradient(128, 96, 18, 128, 96, 130);
  g.addColorStop(0, 'rgba(18,12,8,0)');
  g.addColorStop(1, 'rgba(10,8,6,0.48)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 192);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeQuiltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#4f5547';
  ctx.fillRect(0, 0, 128, 128);
  // Subtle muted tartan bands
  for (let i = 0; i < 128; i += 32) {
    ctx.fillStyle = 'rgba(108, 42, 34, 0.42)';
    ctx.fillRect(i, 0, 10, 128);
    ctx.fillRect(0, i, 128, 10);
    ctx.fillStyle = 'rgba(184, 152, 92, 0.16)';
    ctx.fillRect(i + 15, 0, 2, 128);
    ctx.fillRect(0, i + 15, 128, 2);
  }
  ctx.fillStyle = 'rgba(12,10,8,0.22)';
  ctx.fillRect(0, 96, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCorrugatedRustTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  for (let x = 0; x < 256; x++) {
    const wave = Math.sin((x / 256) * Math.PI * 2 * 14);
    const v = 54 + Math.round(wave * 18);
    ctx.fillStyle = `rgb(${v + 12}, ${v + 8}, ${v + 4})`;
    ctx.fillRect(x, 0, 1, 256);
  }
  // Rust drip streaks
  for (let i = 0; i < 26; i++) {
    const rx = (i * 47) % 256;
    const rh = 45 + ((i * 73) % 175);
    const grad = ctx.createLinearGradient(rx, 0, rx, rh);
    grad.addColorStop(0, 'rgba(98, 44, 22, 0.72)');
    grad.addColorStop(1, 'rgba(98, 44, 22, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(rx - 4, 0, 9 + (i % 6), rh);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function makeHayTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#7c6438';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 260; i++) {
    const sx = (i * 53) % 128;
    const sy = (i * 37) % 128;
    const len = 10 + (i % 16);
    const ang = ((i * 19) % 100) / 100 * Math.PI;
    ctx.strokeStyle = i % 3 === 0 ? '#a88c4f' : i % 3 === 1 ? '#5c4928' : '#8e733e';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeNoticeBoardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#3b2e22';
  ctx.fillRect(0, 0, 256, 160);
  // Cork/plank lines
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 2;
  for (let y = 26; y < 160; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  const sheets: ReadonlyArray<[number, number, number, number, number, string]> = [
    [18, 18, 66, 84, -0.05, '#c4b490'],
    [98, 24, 72, 92, 0.04, '#b8a682'],
    [182, 16, 56, 72, -0.08, '#9f947c'],
    [34, 112, 82, 34, 0.02, '#b0a286'],
  ];
  for (const [x, y, w, h, rot, col] of sheets) {
    ctx.save();
    ctx.translate(x + w * 0.5, y + h * 0.5);
    ctx.rotate(rot);
    ctx.fillStyle = col;
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    ctx.fillStyle = 'rgba(42,30,18,0.55)';
    for (let ly = -h * 0.34; ly < h * 0.36; ly += 8) {
      ctx.fillRect(-w * 0.36, ly, w * 0.72, 2);
    }
    // Rust pin tack
    ctx.fillStyle = '#7e2a20';
    ctx.beginPath();
    ctx.arc(0, -h * 0.42, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeTargetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#7b633b';
  ctx.fillRect(0, 0, 128, 128);
  const rings: ReadonlyArray<[number, string]> = [
    [56, '#c8bc9e'],
    [43, '#2d2824'],
    [30, '#a84434'],
    [18, '#c8bc9e'],
    [8, '#8d241c'],
  ];
  for (const [r, col] of rings) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(64, 64, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createDetailMaterials(): SettlementDetailTextures {
  const rugTex = makeWovenRugTexture();
  const quiltTex = makeQuiltTexture();
  const corrTex = makeCorrugatedRustTexture();
  const hayTex = makeHayTexture();
  const noticeTex = makeNoticeBoardTexture();
  const targetTex = makeTargetTexture();

  const rugMat = new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.98, metalness: 0.0 });
  const quiltMat = new THREE.MeshStandardMaterial({ map: quiltTex, roughness: 0.96, metalness: 0.0 });
  const corrugatedMat = new THREE.MeshStandardMaterial({
    map: corrTex,
    roughness: 0.68,
    metalness: 0.64,
    side: THREE.DoubleSide,
  });
  const hayMat = new THREE.MeshStandardMaterial({ map: hayTex, roughness: 0.98, metalness: 0.0 });
  const noticeMat = new THREE.MeshStandardMaterial({ map: noticeTex, roughness: 0.92, metalness: 0.0 });
  const targetMat = new THREE.MeshStandardMaterial({ map: targetTex, roughness: 0.95, metalness: 0.0 });
  const sackMat = new THREE.MeshStandardMaterial({ color: 0x564936, roughness: 0.99, metalness: 0.0 });
  const ceramicMat = new THREE.MeshStandardMaterial({ color: 0x625042, roughness: 0.56, metalness: 0.06 });
  const beaconRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b28 });
  const charMat = new THREE.MeshStandardMaterial({ color: 0x1a1715, roughness: 0.98, metalness: 0.0 });

  return {
    rugMat,
    quiltMat,
    corrugatedMat,
    hayMat,
    noticeMat,
    targetMat,
    sackMat,
    ceramicMat,
    beaconRedMat,
    charMat,
    disposables: [
      rugTex,
      quiltTex,
      corrTex,
      hayTex,
      noticeTex,
      targetTex,
      rugMat,
      quiltMat,
      corrugatedMat,
      hayMat,
      noticeMat,
      targetMat,
      sackMat,
      ceramicMat,
      beaconRedMat,
      charMat,
    ],
  };
}

// --- High-Craft Interior & Prop Builders ---

export function buildHangingLantern(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  chainLen: number,
  mats: SettlementMaterialSet
): void {
  const lg = new THREE.Group();
  lg.position.set(x, y, z);
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, chainLen, 5), mats.rustIronMat);
  chain.position.y = -chainLen * 0.5;
  lg.add(chain);
  const hood = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.12, 6), mats.rustIronMat);
  hood.position.y = -chainLen - 0.04;
  lg.add(hood);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.2, 6), mats.lanternGlassMat);
  glass.position.y = -chainLen - 0.18;
  lg.add(glass);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.045, 6), mats.rustIronMat);
  base.position.y = -chainLen - 0.29;
  lg.add(base);
  parent.add(lg);
}

/**
 * Fully furnishes the interior of an Aldea del Vado cottage:
 * stone hearth fireplace + cold/warm coals + ceiling beams + woven rug +
 * timber bed with quilt & pillow + trestle table + 2 chairs + ceramic jug + wall shelves!
 */
export function buildFurnishedCottageInterior(
  house: THREE.Group,
  w: number,
  d: number,
  floorTopY: number,
  wallH: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn,
  warmHearth = false,
  worldX = 0,
  worldZ = 0,
  addFlame?: DetailFlameFn,
  phase = 0
): void {
  const hw = w * 0.5;
  const hd = d * 0.5;

  // Exposed overhead timber tie-beams / rafters
  for (let i = -1; i <= 1; i++) {
    const beam = new THREE.Mesh(makeBox(0.2, 0.2, d - 0.3, 0.6, 2.0), mats.darkWoodMat);
    beam.position.set(i * (w * 0.28), floorTopY + wallH - 0.2, 0);
    house.add(beam);
  }
  // Hanging oil lantern over central room
  buildHangingLantern(house, 0, floorTopY + wallH - 0.25, 0.2, 0.72, mats);

  // Woven wool rug grounding the room
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.9), mats.rugMat);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0.15, floorTopY + 0.015, 0.15);
  rug.receiveShadow = true;
  house.add(rug);

  // Stone hearth fireplace anchored to rear-right wall (matches exterior chimney!)
  const hx = hw - 1.15;
  const hz = -hd + 0.52;
  const hearthBase = new THREE.Mesh(makeBox(1.55, 0.16, 1.05, 1.4, 0.5), mats.mossyStoneMat);
  hearthBase.position.set(hx, floorTopY + 0.08, hz);
  house.add(hearthBase);
  for (const sx of [-0.55, 0.55]) {
    const cheek = new THREE.Mesh(makeBox(0.32, 1.18, 0.78, 0.8, 1.2), mats.stoneMat);
    cheek.position.set(hx + sx, floorTopY + 0.72, hz - 0.08);
    house.add(cheek);
  }
  const mantle = new THREE.Mesh(makeBox(1.58, 0.14, 0.68, 1.4, 0.4), mats.darkWoodMat);
  mantle.position.set(hx, floorTopY + 1.36, hz - 0.08);
  house.add(mantle);
  const flue = new THREE.Mesh(makeBox(1.12, wallH - 1.2, 0.58, 1.2, 1.6), mats.stoneMat);
  flue.position.set(hx, floorTopY + 1.38 + (wallH - 1.2) * 0.5, hz - 0.16);
  house.add(flue);
  const embers = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.36, 0.08, 10),
    warmHearth ? mats.emberMat : mats.charMat
  );
  embers.position.set(hx, floorTopY + 0.19, hz - 0.04);
  house.add(embers);
  if (warmHearth && addFlame) {
    addFlame(house, hx, floorTopY + 0.25, hz - 0.04, worldX, worldZ, 0.38, 0.2, phase);
  }

  // Timber frame bed along left-back wall with mattress, tartan quilt & pillow
  const bx = -hw + 1.15;
  const bz = -hd + 1.25;
  const bedFrame = new THREE.Mesh(makeBox(1.32, 0.28, 2.02, 1.2, 1.6), mats.darkWoodMat);
  bedFrame.position.set(bx, floorTopY + 0.26, bz);
  house.add(bedFrame);
  const headBoard = new THREE.Mesh(makeBox(1.34, 0.88, 0.12, 1.2, 0.9), mats.darkWoodMat);
  headBoard.position.set(bx, floorTopY + 0.52, bz - 0.96);
  house.add(headBoard);
  const mattress = new THREE.Mesh(makeBox(1.2, 0.2, 1.88, 1.0, 1.4), mats.canvasMat);
  mattress.position.set(bx, floorTopY + 0.44, bz);
  house.add(mattress);
  const quilt = new THREE.Mesh(makeBox(1.24, 0.22, 1.32, 1.0, 1.0), mats.quiltMat);
  quilt.position.set(bx, floorTopY + 0.46, bz + 0.28);
  house.add(quilt);
  const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.36), mats.canvasMat);
  pillow.position.set(bx, floorTopY + 0.58, bz - 0.68);
  house.add(pillow);

  // Wooden chairs flanking the table (table sits near -hw*0.4, -hd*0.35 in settlements.ts)
  const makeChair = (cx: number, cz: number, rotY: number) => {
    const ch = new THREE.Group();
    ch.position.set(cx, floorTopY, cz);
    ch.rotation.y = rotY;
    const seat = new THREE.Mesh(makeBox(0.46, 0.06, 0.46, 0.5, 0.5), mats.plankMat);
    seat.position.y = 0.46;
    ch.add(seat);
    for (const sx of [-0.18, 0.18]) {
      for (const sz of [-0.18, 0.18]) {
        const leg = new THREE.Mesh(makeBox(0.055, 0.46, 0.055, 0.3, 0.5), mats.darkWoodMat);
        leg.position.set(sx, 0.23, sz);
        ch.add(leg);
      }
      const post = new THREE.Mesh(makeBox(0.05, 0.54, 0.05, 0.3, 0.5), mats.darkWoodMat);
      post.position.set(sx, 0.72, -0.18);
      ch.add(post);
    }
    const slat = new THREE.Mesh(makeBox(0.42, 0.16, 0.04, 0.4, 0.3), mats.plankMat);
    slat.position.set(0, 0.84, -0.18);
    ch.add(slat);
    house.add(ch);
  };
  makeChair(0.22, 0.88, 0.28);
  makeChair(0.95, -0.25, -1.65);

  // Props on tabletop (tabletop at y ≈ floorTopY + 0.76)
  const jug = new THREE.Mesh(makeCyl(0.055, 0.095, 0.26, 8, 0.4, 0.4), mats.ceramicMat);
  jug.position.set(-hw * 0.4 + 0.28, 1.3, -hd * 0.35 - 0.1);
  house.add(jug);
  const mug = new THREE.Mesh(makeCyl(0.045, 0.04, 0.11, 8, 0.3, 0.2), mats.rustIronMat);
  mug.position.set(-hw * 0.4 - 0.18, 1.22, -hd * 0.35 + 0.15);
  house.add(mug);
  const note = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.22), mats.fieldMapMat);
  note.rotation.x = -Math.PI / 2;
  note.rotation.z = 0.22;
  note.position.set(-hw * 0.4 - 0.05, 1.18, -hd * 0.35 - 0.06);
  house.add(note);

  // Right-wall wooden shelf unit with jars & folded cloth
  const shelfX = hw - 0.38;
  for (const sy of [0.85, 1.48, 2.02]) {
    const plank = new THREE.Mesh(makeBox(0.36, 0.055, 1.65, 0.5, 1.2), mats.plankMat);
    plank.position.set(shelfX, floorTopY + sy, 0.4);
    house.add(plank);
  }
  for (const sz of [-0.36, 1.16]) {
    const up = new THREE.Mesh(makeBox(0.32, 2.15, 0.065, 0.4, 1.6), mats.darkWoodMat);
    up.position.set(shelfX, floorTopY + 1.07, sz);
    house.add(up);
  }
  for (let j = 0; j < 3; j++) {
    const jar = new THREE.Mesh(makeCyl(0.06, 0.085, 0.24, 8, 0.3, 0.3), mats.ceramicMat);
    jar.position.set(shelfX, floorTopY + 1.63, -0.05 + j * 0.36);
    house.add(jar);
  }
}

/** Covered timber porch awning with support posts, railings & hanging oil lantern. */
export function buildPorchOverhang(
  house: THREE.Group,
  porchW: number,
  porchD: number,
  frontZ: number,
  baseY: number,
  eaveY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const hw = porchW * 0.5;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(makeCyl(0.09, 0.105, eaveY - baseY - 0.1, 7, 0.5, 1.5), mats.barkMat);
    post.position.set(side * (hw - 0.14), baseY + (eaveY - baseY) * 0.5, frontZ + porchD - 0.16);
    post.castShadow = true;
    house.add(post);

    // Side railing segment
    const rail = new THREE.Mesh(makeBox(0.09, 0.08, porchD - 0.24, 0.4, 1.0), mats.darkWoodMat);
    rail.position.set(side * (hw - 0.14), baseY + 0.88, frontZ + porchD * 0.5);
    house.add(rail);
    const lowRail = new THREE.Mesh(makeBox(0.08, 0.07, porchD - 0.24, 0.4, 1.0), mats.plankMat);
    lowRail.position.set(side * (hw - 0.14), baseY + 0.36, frontZ + porchD * 0.5);
    house.add(lowRail);
  }
  const awning = new THREE.Mesh(makeBox(porchW + 0.32, 0.11, porchD + 0.35, 1.8, 1.2), mats.shingleMat);
  awning.position.set(0, eaveY + 0.02, frontZ + porchD * 0.5 + 0.04);
  awning.rotation.x = 0.26;
  awning.castShadow = true;
  awning.receiveShadow = true;
  house.add(awning);

  buildHangingLantern(house, hw - 0.35, eaveY - 0.08, frontZ + porchD - 0.28, 0.42, mats);
}

/** Detailed 4-wheeled wooden village cargo wagon with slatted sides, axle beams & canvas sacks. */
export function buildWoodenWagon(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const wg = new THREE.Group();
  wg.position.set(x, y, z);
  wg.rotation.y = rotY;

  const bed = new THREE.Mesh(makeBox(1.82, 0.14, 3.35, 1.6, 2.2), mats.plankMat);
  bed.position.y = 0.84;
  bed.castShadow = true;
  bed.receiveShadow = true;
  wg.add(bed);

  // Slatted cargo side rails
  for (const side of [-1, 1]) {
    for (const ry of [1.14, 1.44]) {
      const rail = new THREE.Mesh(makeBox(0.08, 0.14, 3.25, 0.4, 2.0), mats.darkWoodMat);
      rail.position.set(side * 0.88, ry, 0);
      rail.castShadow = true;
      wg.add(rail);
    }
    for (const rz of [-1.45, -0.5, 0.5, 1.45]) {
      const stake = new THREE.Mesh(makeBox(0.085, 0.72, 0.085, 0.3, 0.7), mats.darkWoodMat);
      stake.position.set(side * 0.88, 1.2, rz);
      wg.add(stake);
    }
  }
  const tail = new THREE.Mesh(makeBox(1.78, 0.58, 0.09, 1.4, 0.6), mats.darkWoodMat);
  tail.position.set(0, 1.18, -1.62);
  wg.add(tail);

  // 4 iron-rimmed spoked wheels + axles
  for (const az of [-1.05, 1.05]) {
    const axle = new THREE.Mesh(makeCyl(0.065, 0.065, 2.2, 6, 0.5, 1.2), mats.darkWoodMat);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, 0.62, az);
    wg.add(axle);

    for (const sx of [-1.04, 1.04]) {
      const wh = new THREE.Group();
      wh.position.set(sx, 0.62, az);
      wh.rotation.y = Math.PI / 2;
      wh.add(new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.055, 6, 14), mats.darkWoodMat));
      wh.add(new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.022, 6, 14), mats.rustIronMat));
      for (let sp = 0; sp < 6; sp++) {
        const spoke = new THREE.Mesh(makeBox(0.055, 1.14, 0.045, 0.3, 0.8), mats.plankMat);
        spoke.rotation.z = (sp / 6) * Math.PI;
        wh.add(spoke);
      }
      wg.add(wh);
    }
  }

  // Forward hitch shafts resting toward ground
  for (const sx of [-0.52, 0.52]) {
    const shaft = new THREE.Mesh(makeBox(0.09, 0.09, 1.95, 0.3, 1.2), mats.darkWoodMat);
    shaft.position.set(sx, 0.56, 2.48);
    shaft.rotation.x = 0.28;
    wg.add(shaft);
  }

  // Burlap sacks & tarp cargo pile in wagon bed
  for (let i = 0; i < 4; i++) {
    const sack = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 1), mats.sackMat);
    sack.scale.set(1.15, 0.72, 1.35);
    sack.position.set((i % 2 === 0 ? -0.34 : 0.36), 1.12 + Math.floor(i / 2) * 0.22, -0.75 + i * 0.42);
    sack.rotation.y = i * 0.7;
    sack.castShadow = true;
    wg.add(sack);
  }
  parent.add(wg);
}

/** Weathered village wooden market stall with canvas awning, counter, lantern & supplies. */
export function buildMarketStall(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const sg = new THREE.Group();
  sg.position.set(x, y, z);
  sg.rotation.y = rotY;

  for (const sx of [-1.75, 1.75]) {
    const frontP = new THREE.Mesh(makeCyl(0.075, 0.085, 2.65, 6, 0.5, 1.5), mats.barkMat);
    frontP.position.set(sx, 1.32, 0.85);
    frontP.castShadow = true;
    sg.add(frontP);
    const backP = new THREE.Mesh(makeCyl(0.075, 0.085, 2.25, 6, 0.5, 1.4), mats.barkMat);
    backP.position.set(sx, 1.12, -0.85);
    backP.castShadow = true;
    sg.add(backP);
  }
  const awning = new THREE.Mesh(makeBox(4.05, 0.11, 2.35, 1.6, 1.2), mats.canvasMat);
  awning.position.set(0, 2.48, 0.04);
  awning.rotation.x = -0.22;
  awning.castShadow = true;
  sg.add(awning);
  const awningTrim = new THREE.Mesh(makeBox(4.14, 0.13, 0.12, 1.8, 0.3), mats.darkWoodMat);
  awningTrim.position.set(0, 2.24, 1.18);
  sg.add(awningTrim);

  const counter = new THREE.Mesh(makeBox(3.55, 0.1, 1.05, 2.0, 0.8), mats.plankMat);
  counter.position.set(0, 0.94, 0.35);
  counter.castShadow = true;
  counter.receiveShadow = true;
  sg.add(counter);
  const apron = new THREE.Mesh(makeBox(3.48, 0.88, 0.1, 2.0, 0.7), mats.darkWoodMat);
  apron.position.set(0, 0.46, 0.78);
  sg.add(apron);

  // Ceramic jugs, folded cloth bolts & sack on counter
  for (let i = 0; i < 3; i++) {
    const jug = new THREE.Mesh(makeCyl(0.06, 0.1, 0.28, 8, 0.3, 0.3), mats.ceramicMat);
    jug.position.set(-1.15 + i * 0.28, 1.13, 0.28 + (i % 2) * 0.12);
    sg.add(jug);
  }
  const bolt = new THREE.Mesh(makeCyl(0.11, 0.11, 0.72, 8, 0.4, 0.6), mats.quiltMat);
  bolt.rotation.z = Math.PI / 2;
  bolt.position.set(0.85, 1.1, 0.32);
  sg.add(bolt);

  buildHangingLantern(sg, 1.35, 2.55, 0.82, 0.45, mats);
  parent.add(sg);
}

/** Covered 4-post timber watchtower with X-bracing, elevated deck, railings, pitched roof & ladder. */
export function buildWatchtower(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  deckY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn,
  makeRope: DetailRopeFn
): void {
  const tg = new THREE.Group();
  tg.position.set(x, y, z);
  tg.rotation.y = rotY;
  const hw = 1.65;
  const totalH = deckY + 2.65;

  for (const sx of [-hw, hw]) {
    for (const sz of [-hw, hw]) {
      const p = new THREE.Mesh(makeCyl(0.14, 0.18, totalH, 7, 0.6, 2.2), mats.barkMat);
      p.position.set(sx, totalH * 0.5 - 0.15, sz);
      p.castShadow = true;
      tg.add(p);
    }
    // Cross X-braces on left & right sides
    tg.add(makeRope(new THREE.Vector3(sx, 0.2, -hw), new THREE.Vector3(sx, deckY - 0.15, hw), 0.065, mats.darkWoodMat));
    tg.add(makeRope(new THREE.Vector3(sx, 0.2, hw), new THREE.Vector3(sx, deckY - 0.15, -hw), 0.065, mats.darkWoodMat));
  }
  tg.add(makeRope(new THREE.Vector3(-hw, 0.2, -hw), new THREE.Vector3(hw, deckY - 0.15, -hw), 0.065, mats.darkWoodMat));
  tg.add(makeRope(new THREE.Vector3(hw, 0.2, -hw), new THREE.Vector3(-hw, deckY - 0.15, -hw), 0.065, mats.darkWoodMat));

  // Platform deck + chest-high parapet planks
  const deck = new THREE.Mesh(makeBox(hw * 2 + 0.55, 0.22, hw * 2 + 0.55, 2.0, 2.0), mats.plankMat);
  deck.position.y = deckY;
  deck.castShadow = true;
  deck.receiveShadow = true;
  tg.add(deck);
  for (const side of [-1, 1]) {
    const pRailX = new THREE.Mesh(makeBox(hw * 2 + 0.4, 0.88, 0.12, 1.8, 0.8), mats.darkWoodMat);
    pRailX.position.set(0, deckY + 0.55, side * (hw + 0.16));
    tg.add(pRailX);
    const pRailZ = new THREE.Mesh(makeBox(0.12, 0.88, hw * 2 + 0.4, 1.8, 0.8), mats.darkWoodMat);
    pRailZ.position.set(side * (hw + 0.16), deckY + 0.55, 0);
    tg.add(pRailZ);
  }
  // Steep pyramidal shingle roof cap
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.95, 1.85, 4), mats.shingleMat);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = totalH + 0.72;
  roof.castShadow = true;
  tg.add(roof);

  // Diagonal timber ladder leading up front face
  for (const lx of [-0.36, 0.36]) {
    tg.add(makeRope(new THREE.Vector3(lx, 0.0, hw + 1.15), new THREE.Vector3(lx, deckY + 0.2, hw + 0.22), 0.045, mats.darkWoodMat));
  }
  const rungs = 11;
  for (let i = 1; i <= rungs; i++) {
    const t = i / (rungs + 1);
    const ry = t * deckY;
    const rz = hw + 1.15 + t * (0.22 - 1.15);
    const rung = new THREE.Mesh(makeBox(0.76, 0.05, 0.05, 0.4, 0.2), mats.plankMat);
    rung.position.set(0, ry, rz);
    tg.add(rung);
  }
  buildHangingLantern(tg, 0, totalH - 0.12, hw - 0.1, 0.65, mats);
  parent.add(tg);
}

/** Open timber forge/smithy awning with stone hearth, live flame, iron anvil, quench barrel & weapons. */
export function buildSmithyAwning(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  worldX: number,
  worldZ: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn,
  addFlame: DetailFlameFn
): void {
  const sg = new THREE.Group();
  sg.position.set(x, y, z);
  sg.rotation.y = rotY;

  for (const sx of [-2.4, 2.4]) {
    const fp = new THREE.Mesh(makeCyl(0.11, 0.13, 3.05, 7, 0.5, 1.5), mats.barkMat);
    fp.position.set(sx, 1.52, 1.55);
    fp.castShadow = true;
    sg.add(fp);
    const bp = new THREE.Mesh(makeCyl(0.11, 0.13, 2.45, 7, 0.5, 1.4), mats.barkMat);
    bp.position.set(sx, 1.22, -1.55);
    bp.castShadow = true;
    sg.add(bp);
  }
  const roof = new THREE.Mesh(makeBox(5.5, 0.14, 3.9, 2.2, 1.8), mats.corrugatedMat);
  roof.position.set(0, 2.82, 0);
  roof.rotation.x = -0.18;
  roof.castShadow = true;
  sg.add(roof);

  // Stone forge pit + glowing coals + animated flame
  const forgeBase = new THREE.Mesh(makeBox(1.55, 0.96, 1.25, 1.4, 1.0), mats.stoneMat);
  forgeBase.position.set(-1.35, 0.48, -0.55);
  forgeBase.castShadow = true;
  sg.add(forgeBase);
  const coals = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.12, 10), mats.emberMat);
  coals.position.set(-1.35, 1.0, -0.55);
  sg.add(coals);
  addFlame(sg, -1.35, 1.06, -0.55, worldX, worldZ, 0.44, 0.25, 2.9);

  // Iron anvil on oak stump block
  const stump = new THREE.Mesh(makeCyl(0.28, 0.34, 0.62, 10, 0.7, 0.7), mats.barkMat);
  stump.position.set(0.35, 0.31, 0.22);
  sg.add(stump);
  const anvilBody = new THREE.Mesh(makeBox(0.58, 0.28, 0.24, 0.6, 0.4), mats.rustIronMat);
  anvilBody.position.set(0.35, 0.76, 0.22);
  sg.add(anvilBody);
  const horn = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.34, 6), mats.rustIronMat);
  horn.rotation.z = -Math.PI / 2;
  horn.position.set(0.76, 0.78, 0.22);
  sg.add(horn);

  // Quench barrel beside anvil
  const qBarrel = new THREE.Mesh(makeCyl(0.3, 0.28, 0.78, 10, 0.8, 0.8), mats.darkWoodMat);
  qBarrel.position.set(1.55, 0.39, -0.65);
  sg.add(qBarrel);
  const waterDisk = new THREE.Mesh(
    new THREE.CircleGeometry(0.26, 10),
    new THREE.MeshStandardMaterial({ color: 0x0c1418, roughness: 0.1, metalness: 0.4 })
  );
  waterDisk.rotation.x = -Math.PI / 2;
  waterDisk.position.set(1.55, 0.79, -0.65);
  sg.add(waterDisk);

  parent.add(sg);
}

/** Wooden archery / combat training target with protruding arrows. */
export function buildArcheryTarget(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const ag = new THREE.Group();
  ag.position.set(x, y, z);
  ag.rotation.y = rotY;
  for (const sx of [-0.52, 0.52]) {
    const leg = new THREE.Mesh(makeBox(0.08, 1.9, 0.08, 0.3, 1.2), mats.darkWoodMat);
    leg.position.set(sx, 0.88, -0.18);
    leg.rotation.x = 0.22;
    ag.add(leg);
  }
  const backLeg = new THREE.Mesh(makeBox(0.08, 1.7, 0.08, 0.3, 1.2), mats.darkWoodMat);
  backLeg.position.set(0, 0.76, -0.68);
  backLeg.rotation.x = -0.36;
  ag.add(backLeg);
  const disc = new THREE.Mesh(makeCyl(0.68, 0.68, 0.18, 18, 1.0, 1.0), mats.hayMat);
  disc.rotation.x = Math.PI / 2;
  disc.position.set(0, 1.25, 0.04);
  disc.castShadow = true;
  ag.add(disc);
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.66, 18), mats.targetMat);
  face.position.set(0, 1.25, 0.14);
  ag.add(face);
  // 3 protruding arrows stuck in the target
  for (const [ax, ay, rx, ry] of [
    [0.08, 1.28, -0.1, 0.12],
    [-0.18, 1.42, -0.15, -0.08],
    [0.24, 1.08, -0.04, 0.18],
  ]) {
    const arrow = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.68, 5), mats.splitWoodMat);
    arrow.rotation.set(Math.PI / 2 + rx, ry, 0);
    arrow.position.set(ax, ay, 0.42);
    ag.add(arrow);
  }
  parent.add(ag);
}

/** Lattice steel expedition radio mast with guy-wires and glowing red warning beacon. */
export function buildRadioMast(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeRope: DetailRopeFn
): void {
  const rg = new THREE.Group();
  rg.position.set(x, y, z);
  const h = 13.5;
  const plinth = new THREE.Mesh(makeBox(1.8, 0.45, 1.8, 1.4, 0.6), mats.stoneMat);
  plinth.position.y = 0.2;
  rg.add(plinth);
  for (const sx of [-0.45, 0.45]) {
    for (const sz of [-0.45, 0.45]) {
      rg.add(makeRope(new THREE.Vector3(sx, 0.4, sz), new THREE.Vector3(sx * 0.28, h, sz * 0.28), 0.042, mats.rustIronMat));
    }
  }
  for (let i = 1; i <= 5; i++) {
    const t = i / 5;
    const w = 0.9 * (1 - t * 0.72);
    const ring = new THREE.Mesh(makeBox(w, 0.06, w, 0.8, 0.2), mats.rustIronMat);
    ring.position.y = 0.4 + t * (h - 0.8);
    rg.add(ring);
  }
  // 3 taut steel guy-wires anchored into ground stakes
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    rg.add(makeRope(new THREE.Vector3(0, h * 0.72, 0), new THREE.Vector3(Math.cos(a) * 6.2, 0.08, Math.sin(a) * 6.2), 0.014, mats.rustIronMat));
    const stake = new THREE.Mesh(makeBox(0.12, 0.45, 0.12, 0.3, 0.4), mats.darkWoodMat);
    stake.position.set(Math.cos(a) * 6.2, 0.18, Math.sin(a) * 6.2);
    rg.add(stake);
  }
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 2.2, 5), mats.rustIronMat);
  antenna.position.y = h + 1.1;
  rg.add(antenna);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), mats.beaconRedMat);
  beacon.position.y = h + 2.22;
  rg.add(beacon);

  // Field battery generator crate beside mast
  const genBox = new THREE.Mesh(makeBox(1.15, 0.72, 0.76, 1.0, 0.7), mats.rustIronMat);
  genBox.position.set(1.4, 0.36, 0.4);
  genBox.castShadow = true;
  rg.add(genBox);
  parent.add(rg);
}

/** Roofed wooden village bulletin noticeboard with pinned parchment orders & notices. */
export function buildNoticeBoard(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const ng = new THREE.Group();
  ng.position.set(x, y, z);
  ng.rotation.y = rotY;
  for (const sx of [-1.05, 1.05]) {
    const post = new THREE.Mesh(makeCyl(0.08, 0.09, 2.35, 6, 0.4, 1.4), mats.barkMat);
    post.position.set(sx, 1.17, 0);
    post.castShadow = true;
    ng.add(post);
  }
  const frame = new THREE.Mesh(makeBox(2.2, 1.28, 0.12, 1.4, 1.0), mats.darkWoodMat);
  frame.position.set(0, 1.56, 0);
  ng.add(frame);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.08), mats.noticeMat);
  board.position.set(0, 1.56, 0.07);
  ng.add(board);
  const hood = new THREE.Mesh(makeBox(2.55, 0.12, 0.72, 1.6, 0.5), mats.shingleMat);
  hood.position.set(0, 2.34, 0.08);
  hood.rotation.x = 0.25;
  ng.add(hood);
  parent.add(ng);
}

/** Timber dockside jib crane with iron pulley & hanging hemp rope over a marsh crate. */
export function buildDockCrane(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn,
  makeRope: DetailRopeFn
): void {
  const cg = new THREE.Group();
  cg.position.set(x, y, z);
  cg.rotation.y = rotY;
  const mast = new THREE.Mesh(makeCyl(0.14, 0.17, 4.6, 7, 0.6, 2.0), mats.barkMat);
  mast.position.y = 2.3;
  mast.castShadow = true;
  cg.add(mast);
  const jib = makeRope(new THREE.Vector3(0, 4.35, 0), new THREE.Vector3(0, 4.35, 2.85), 0.1, mats.darkWoodMat);
  cg.add(jib);
  cg.add(makeRope(new THREE.Vector3(0, 2.15, 0), new THREE.Vector3(0, 4.32, 1.95), 0.08, mats.darkWoodMat));
  const pulley = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.04, 6, 10), mats.rustIronMat);
  pulley.rotation.y = Math.PI / 2;
  pulley.position.set(0, 4.18, 2.75);
  cg.add(pulley);
  cg.add(makeRope(new THREE.Vector3(0, 4.15, 2.75), new THREE.Vector3(0, 1.65, 2.75), 0.02, mats.ropeMat));
  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.028, 6, 10, Math.PI * 1.4), mats.rustIronMat);
  hook.position.set(0, 1.56, 2.75);
  cg.add(hook);
  // Hand winch drum at waist height
  const drum = new THREE.Mesh(makeCyl(0.14, 0.14, 0.42, 8, 0.4, 0.4), mats.ropeMat);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, 1.25, 0.24);
  cg.add(drum);
  parent.add(cg);
}

/** Stacked golden dry hay bales & chopping block with wedged iron axe. */
export function buildHayAndChoppingBlock(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const hg = new THREE.Group();
  hg.position.set(x, y, z);
  const b1 = new THREE.Mesh(makeBox(1.15, 0.56, 0.72, 1.2, 0.8), mats.hayMat);
  b1.position.set(0, 0.28, 0);
  b1.castShadow = true;
  hg.add(b1);
  const b2 = new THREE.Mesh(makeBox(1.12, 0.54, 0.7, 1.2, 0.8), mats.hayMat);
  b2.position.set(0.32, 0.82, 0.06);
  b2.rotation.y = 0.25;
  b2.castShadow = true;
  hg.add(b2);
  const b3 = new THREE.Mesh(makeBox(1.12, 0.56, 0.72, 1.2, 0.8), mats.hayMat);
  b3.position.set(-0.75, 0.28, 0.85);
  b3.rotation.y = 0.7;
  hg.add(b3);

  // Oak chopping stump with wedged iron axe
  const stump = new THREE.Mesh(makeCyl(0.32, 0.36, 0.52, 10, 0.7, 0.6), mats.barkMat);
  stump.position.set(1.65, 0.26, 0.95);
  stump.castShadow = true;
  hg.add(stump);
  const axeHead = new THREE.Mesh(makeBox(0.05, 0.18, 0.22, 0.2, 0.2), mats.rustIronMat);
  axeHead.position.set(1.65, 0.58, 0.95);
  axeHead.rotation.x = 0.32;
  hg.add(axeHead);
  const axeHandle = new THREE.Mesh(makeCyl(0.025, 0.028, 0.72, 6, 0.2, 0.6), mats.splitWoodMat);
  axeHandle.position.set(1.65, 0.78, 1.18);
  axeHandle.rotation.x = 0.98;
  hg.add(axeHandle);
  parent.add(hg);
}

/** Wooden slat marsh fish-trap cages & hanging smoked fish drying line. */
export function buildFishTrapsAndRack(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  mats: SettlementMaterialSet,
  makeBox: DetailBoxFn,
  makeCyl: DetailCylFn
): void {
  const fg = new THREE.Group();
  fg.position.set(x, y, z);
  fg.rotation.y = rotY;
  // Two slat wooden fish traps
  for (const [tx, tz, ry] of [
    [-0.55, 0.25, 0.2],
    [0.52, -0.18, -0.45],
  ]) {
    const trap = new THREE.Mesh(makeCyl(0.28, 0.34, 0.92, 8, 0.9, 0.8), mats.plankMat);
    trap.rotation.z = Math.PI / 2;
    trap.rotation.y = ry;
    trap.position.set(tx, 0.28, tz);
    trap.castShadow = true;
    fg.add(trap);
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.022, 5, 10), mats.darkWoodMat);
    hoop.rotation.y = Math.PI / 2 + ry;
    hoop.position.set(tx, 0.28, tz);
    fg.add(hoop);
  }
  // Low mooring bollard with coiled hawser rope
  const bollard = new THREE.Mesh(makeCyl(0.14, 0.16, 0.56, 8, 0.5, 0.6), mats.darkWoodMat);
  bollard.position.set(1.45, 0.28, 0.52);
  fg.add(bollard);
  const coil = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.038, 6, 12), mats.ropeMat);
  coil.rotation.x = Math.PI / 2;
  coil.position.set(1.45, 0.42, 0.52);
  fg.add(coil);
  const crate = new THREE.Mesh(makeBox(0.82, 0.42, 0.54, 0.8, 0.5), mats.plankMat);
  crate.position.set(-1.35, 0.21, -0.35);
  fg.add(crate);
  parent.add(fg);
}
