/**
 * Five hyperrealistic, enterable/explorable procedural PBR settlements, camps & citadel
 * for "Umbra: Terror en el bosque":
 *  - Ciudadela de Piedra (ruined fortress, voussoir arch gate, ragged heraldic banners,
 *    animated iron braziers, walkable stone parapet stair & vaulted keep altar)
 *  - Aldea del Vado (4 gabled cottages with corner posts, shuttered windows & ajar doors,
 *    cobbled square, stone wellhead with bucket/rope, cartwheel, firewood racks & fences)
 *  - Campamento de los Topógrafos (3 A-frame canvas tents with guy-ropes & ground stakes,
 *    live flickering campfire, cartography desk with drawn topo map, brass theodolite)
 *  - Fuerte de la Empalizada (vertical bark-textured palisade with interior bracing rails,
 *    overhead timber gatehouse & ajar double gates, sentry deck railings & guardhouse)
 *  - Caserío de las Brumas (3 gabled stilt-shacks, X-braced boardwalk with rope railings,
 *    sculpted hollow wooden rowboat, draped drying nets, anchor & coiled rope)
 */

import * as THREE from 'three';
import type { CircleCollider, ObbCollider } from '../types';
import type { TextureLibrary } from '../textures';
import { applyWeatherSurfaceUniforms, type WeatherSurfaceUniforms } from '../atmosphere/surfaceWetness';
import { getGroundHeight } from './terrainField';
import { WORLD_POI_COORDS } from './splinesAndWater';
import { createMulberry32 } from './seed';
import type { WalkableDeck } from './worldCollision';
import { buildLeadingLantern, makeLanternHaloTexture, type LanternNodeDef } from './landmarks';
import { createRealisticFlame, type RealisticFlameHandle } from '../vfx';
import {
  buildArcheryTarget,
  buildDockCrane,
  buildFishTrapsAndRack,
  buildFurnishedCottageInterior,
  buildHangingLantern,
  buildHayAndChoppingBlock,
  buildMarketStall,
  buildNoticeBoard,
  buildPorchOverhang,
  buildRadioMast,
  buildSmithyAwning,
  buildWatchtower,
  buildWoodenWagon,
  createDetailMaterials,
  type SettlementMaterialSet,
} from './settlementDetails';

export interface SettlementFlameEntry {
  flame: RealisticFlameHandle;
  x: number;
  z: number;
  phase: number;
  swayScale: number;
  baseIntensity: number;
}

export interface SettlementsBuildBundle {
  group: THREE.Group;
  circles: CircleCollider[];
  obbs: ObbCollider[];
  decks: WalkableDeck[];
  lanterns: LanternNodeDef[];
  flames: SettlementFlameEntry[];
  skipBatchObjects: Set<THREE.Object3D>;
  exclusionZones: Array<{ x: number; z: number; r: number }>;
  dispose: () => void;
}

// --- World-space UV helpers (eliminates stretched stripes on wide boxes & logs) ---

function makeBox(w: number, h: number, d: number, tileU = 2.0, tileV = 1.4): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // Face vertex order in Three.js BoxGeometry: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z (4 verts each)
  const dims: ReadonlyArray<[number, number]> = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f];
    const uScale = su / tileU;
    const vScale = sv / tileV;
    const base = f * 4;
    for (let i = 0; i < 4; i++) {
      uv.setXY(base + i, uv.getX(base + i) * uScale, uv.getY(base + i) * vScale);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function makeCyl(
  rTop: number,
  rBot: number,
  h: number,
  segs: number,
  tileU = 1.1,
  tileV = 1.8,
  openEnded = false
): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, openEnded);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const avgR = (rTop + rBot) * 0.5;
  const circ = Math.max(0.25, 2 * Math.PI * avgR);
  const uScale = circ / tileU;
  const vScale = h / tileV;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  }
  uv.needsUpdate = true;
  return geo;
}

function makeGableGeo(width: number, height: number, depth: number, tileU = 2.0, tileV = 1.4): THREE.ExtrudeGeometry {
  const hw = width * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, height);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth * 0.5);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / tileU, uv.getY(i) / tileV);
  }
  uv.needsUpdate = true;
  return geo;
}

/** Creates a weathered crimson heraldic banner texture with torn frayed bottom edge (alphaTest). */
function makeRaggedBannerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 384);

  // Build tattered banner silhouette
  ctx.beginPath();
  ctx.moveTo(4, 4);
  ctx.lineTo(124, 4);
  ctx.lineTo(124, 290);
  ctx.lineTo(106, 336);
  ctx.lineTo(92, 310);
  ctx.lineTo(78, 368);
  ctx.lineTo(64, 326);
  ctx.lineTo(48, 376);
  ctx.lineTo(32, 314);
  ctx.lineTo(16, 344);
  ctx.lineTo(4, 286);
  ctx.closePath();
  ctx.clip();

  // Aged dyed wool gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 384);
  grad.addColorStop(0, '#5a1e18');
  grad.addColorStop(0.55, '#6e261f');
  grad.addColorStop(1, '#32100d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 384);

  // Woven cloth grain lines
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  for (let y = 0; y < 384; y += 3) {
    ctx.fillRect(0, y, 128, 1);
  }
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = 'rgba(255,220,190,0.03)';
    ctx.fillRect(x, 0, 1, 384);
  }

  // Faded gold-ochre trim border
  ctx.strokeStyle = 'rgba(182, 146, 86, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(13, 12, 102, 270);

  // Ancient valley heraldic diamond-chevron emblem
  ctx.strokeStyle = 'rgba(210, 184, 134, 0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(64, 66);
  ctx.lineTo(94, 124);
  ctx.lineTo(64, 182);
  ctx.lineTo(34, 124);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(64, 88);
  ctx.lineTo(80, 124);
  ctx.lineTo(64, 160);
  ctx.lineTo(48, 124);
  ctx.closePath();
  ctx.fillStyle = 'rgba(186, 154, 96, 0.35)';
  ctx.fill();

  // Horizontal soot & damp weathering streaks
  for (let i = 0; i < 6; i++) {
    const sy = 190 + i * 32;
    const sg = ctx.createLinearGradient(0, sy, 0, sy + 28);
    sg.addColorStop(0, 'rgba(10,8,7,0)');
    sg.addColorStop(0.5, 'rgba(10,8,7,0.28)');
    sg.addColorStop(1, 'rgba(10,8,7,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, sy, 128, 28);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Creates a hand-drawn weathered parchment topographic map for the survey desk. */
function makeFieldMapTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  // Aged stained parchment
  const bg = ctx.createRadialGradient(256, 160, 40, 256, 160, 310);
  bg.addColorStop(0, '#c8b893');
  bg.addColorStop(0.7, '#ae9d78');
  bg.addColorStop(1, '#7a6949');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 320);

  // Subtle folded crease lines
  ctx.strokeStyle = 'rgba(72, 58, 38, 0.3)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 320);
  ctx.moveTo(0, 160);
  ctx.lineTo(512, 160);
  ctx.stroke();

  // Neat outer map border
  ctx.strokeStyle = 'rgba(54, 42, 26, 0.72)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, 484, 292);

  // Hand-drawn elevation contour ovals
  ctx.strokeStyle = 'rgba(78, 56, 34, 0.42)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.ellipse(165, 118, 28 + i * 20, 18 + i * 14, -0.35, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.ellipse(368, 206, 22 + i * 18, 16 + i * 12, 0.25, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Ink river curve
  ctx.strokeStyle = 'rgba(42, 74, 88, 0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(310, 16);
  ctx.bezierCurveTo(280, 95, 348, 175, 295, 304);
  ctx.stroke();

  // Dashed survey trail route
  ctx.strokeStyle = 'rgba(48, 32, 20, 0.78)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(118, 268);
  ctx.quadraticCurveTo(212, 198, 168, 108);
  ctx.lineTo(368, 196);
  ctx.stroke();
  ctx.setLineDash([]);

  // Red ink X marking the Citadel
  ctx.strokeStyle = '#8b241c';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(156, 94);
  ctx.lineTo(180, 118);
  ctx.moveTo(180, 94);
  ctx.lineTo(156, 118);
  ctx.stroke();

  // Tiny compass rose
  ctx.strokeStyle = 'rgba(44, 34, 22, 0.78)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(444, 62, 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(444, 34);
  ctx.lineTo(444, 90);
  ctx.moveTo(416, 62);
  ctx.lineTo(472, 62);
  ctx.stroke();
  ctx.fillStyle = '#3b2b1a';
  ctx.font = 'bold 12px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', 444, 31);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Creates a subtle weathered fishing-net / linen cloth texture with ragged edges. */
function makeDrapedNetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(138, 124, 98, 0.85)';
  ctx.lineWidth = 3;
  for (let i = -128; i < 256; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 128, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + 128, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(92, 82, 62, 0.42)';
  ctx.fillRect(0, 0, 128, 18);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates weathered olive-khaki expedition duck-cloth tent canvas (zero moire grid!). */
function makeTentCanvasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  // Base aged waxed cotton duck cloth
  const base = ctx.createLinearGradient(0, 0, 0, 384);
  base.addColorStop(0, '#9a8e74');
  base.addColorStop(0.55, '#897d63');
  base.addColorStop(0.88, '#665d48');
  base.addColorStop(1, '#474032'); // damp muddy lower hem
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 384);

  // Subtle soft vertical weave streaks (non-periodic, zero plaid moire!)
  for (let x = 0; x < 512; x += 2) {
    ctx.fillStyle = x % 4 === 0 ? 'rgba(255,245,220,0.03)' : 'rgba(20,16,10,0.04)';
    ctx.fillRect(x, 0, 1, 384);
  }
  for (let y = 0; y < 384; y += 3) {
    ctx.fillStyle = 'rgba(24,20,12,0.035)';
    ctx.fillRect(0, y, 512, 1);
  }

  // Heavy stitched panel seam lines
  ctx.strokeStyle = 'rgba(42,36,24,0.34)';
  ctx.lineWidth = 2;
  for (const sx of [128, 256, 384]) {
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, 384);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(32,28,18,0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 352);
  ctx.lineTo(512, 352);
  ctx.stroke();

  // Subtle organic mildew & rain mottling patches
  for (let i = 0; i < 18; i++) {
    const px = ((i * 97) % 480) + 16;
    const py = 180 + ((i * 61) % 190);
    const rg = ctx.createRadialGradient(px, py, 6, px, py, 44);
    rg.addColorStop(0, 'rgba(38,40,28,0.16)');
    rg.addColorStop(1, 'rgba(38,40,28,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(px, py, 44, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function addLocalObb(
  obbs: ObbCollider[],
  originX: number,
  originZ: number,
  groupRotY: number,
  localX: number,
  localZ: number,
  hx: number,
  hz: number,
  localRotY = 0
): void {
  const c = Math.cos(groupRotY);
  const s = Math.sin(groupRotY);
  const wx = originX + localX * c + localZ * s;
  const wz = originZ - localX * s + localZ * c;
  obbs.push({ x: wx, z: wz, halfW: hx, halfD: hz, rotY: groupRotY + localRotY, kind: 'wall' });
}

function addLocalCircle(
  circles: CircleCollider[],
  originX: number,
  originZ: number,
  groupRotY: number,
  localX: number,
  localZ: number,
  r: number
): void {
  const c = Math.cos(groupRotY);
  const s = Math.sin(groupRotY);
  const wx = originX + localX * c + localZ * s;
  const wz = originZ - localX * s + localZ * c;
  circles.push({ x: wx, z: wz, r, kind: 'prop' });
}

/** Draws a taut rope cylinder between two 3D points. */
function makeRopeSpan(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(0.05, dir.length());
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 5), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

export function buildSettlements(
  textures: TextureLibrary,
  weatherUniforms: WeatherSurfaceUniforms
): SettlementsBuildBundle {
  const group = new THREE.Group();
  group.name = 'ValleySettlements';

  const circles: CircleCollider[] = [];
  const obbs: ObbCollider[] = [];
  const decks: WalkableDeck[] = [];
  const lanterns: LanternNodeDef[] = [];
  const flames: SettlementFlameEntry[] = [];
  const skipBatchObjects = new Set<THREE.Object3D>();
  const exclusionZones: Array<{ x: number; z: number; r: number }> = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const haloTex = makeLanternHaloTexture();
  const bannerTex = makeRaggedBannerTexture();
  const fieldMapTex = makeFieldMapTexture();
  const netTex = makeDrapedNetTexture();
  const tentCanvasTex = makeTentCanvasTexture();
  disposables.push(haloTex, bannerTex, fieldMapTex, netTex, tentCanvasTex);

  // Shared dry/weathered PBR Materials wired to SkyWeatherSystem
  // (Calibrated matte roughness without glossy brick/plank highlights or moire aliasing!)
  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughness: 0.94,
    metalness: 0.02,
    color: 0x6f736e,
  });
  applyWeatherSurfaceUniforms(stoneMat, weatherUniforms, { porosity: 0.94, puddleAmount: 0.01, variantId: 'st_stone' });

  const mossyStoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    normalScale: new THREE.Vector2(0.78, 0.78),
    roughness: 0.96,
    metalness: 0.02,
    color: 0x52604d,
  });
  applyWeatherSurfaceUniforms(mossyStoneMat, weatherUniforms, { porosity: 0.95, puddleAmount: 0.01, variantId: 'st_moss' });

  const darkWoodMat = new THREE.MeshStandardMaterial({
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    normalScale: new THREE.Vector2(0.68, 0.68),
    roughness: 0.95,
    metalness: 0.01,
    color: 0x5b4634,
  });
  applyWeatherSurfaceUniforms(darkWoodMat, weatherUniforms, { porosity: 0.94, puddleAmount: 0.01, variantId: 'st_dwood' });

  const plankMat = new THREE.MeshStandardMaterial({
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    normalScale: new THREE.Vector2(0.66, 0.66),
    roughness: 0.93,
    metalness: 0.01,
    color: 0x7a654f,
  });
  applyWeatherSurfaceUniforms(plankMat, weatherUniforms, { porosity: 0.92, puddleAmount: 0.02, variantId: 'st_plank' });

  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.bark.map,
    normalMap: textures.bark.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.97,
    metalness: 0.01,
    color: 0x614e3d,
  });
  applyWeatherSurfaceUniforms(barkMat, weatherUniforms, { porosity: 0.94, puddleAmount: 0.01, variantId: 'st_bark' });

  const splitWoodMat = new THREE.MeshStandardMaterial({
    color: 0x8e7251,
    roughness: 0.95,
    metalness: 0.0,
  });

  const shingleMat = new THREE.MeshStandardMaterial({
    map: textures.bark.map,
    normalMap: textures.bark.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.96,
    metalness: 0.01,
    color: 0x423a35,
  });
  applyWeatherSurfaceUniforms(shingleMat, weatherUniforms, { porosity: 0.92, puddleAmount: 0.02, variantId: 'st_shingle' });

  const canvasMat = new THREE.MeshStandardMaterial({
    map: tentCanvasTex,
    roughness: 0.96,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applyWeatherSurfaceUniforms(canvasMat, weatherUniforms, { porosity: 0.95, puddleAmount: 0.01, variantId: 'st_canvas' });

  const tarpMat = new THREE.MeshStandardMaterial({
    map: textures.cargoFabric.map,
    normalMap: textures.cargoFabric.normalMap,
    roughness: 0.92,
    color: 0x4b5349,
    side: THREE.DoubleSide,
  });

  const rustIronMat = new THREE.MeshStandardMaterial({
    map: textures.rustMetal.map,
    normalMap: textures.rustMetal.normalMap,
    roughnessMap: textures.rustMetal.roughnessMap,
    roughness: 0.76,
    metalness: 0.74,
    color: 0x5c4237,
  });
  applyWeatherSurfaceUniforms(rustIronMat, weatherUniforms, { porosity: 0.35, puddleAmount: 0.06, variantId: 'st_iron' });

  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    alphaTest: 0.45,
    roughness: 0.95,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const netMat = new THREE.MeshStandardMaterial({
    map: netTex,
    alphaTest: 0.3,
    roughness: 0.95,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const lanternGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffd088,
    emissive: 0xffa644,
    emissiveIntensity: 1.5,
    roughness: 0.25,
    metalness: 0.05,
    transparent: true,
    opacity: 0.84,
  });

  const windowGlassMat = new THREE.MeshStandardMaterial({
    color: 0x161f28,
    roughness: 0.18,
    metalness: 0.35,
  });

  const emberMat = new THREE.MeshStandardMaterial({
    color: 0x26100a,
    emissive: 0xe6521f,
    emissiveIntensity: 1.35,
    roughness: 0.92,
  });

  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0x6e5f45,
    roughness: 0.98,
    metalness: 0.0,
  });

  const fieldMapMat = new THREE.MeshStandardMaterial({
    map: fieldMapTex,
    roughness: 0.95,
    metalness: 0.0,
  });

  const bedrollMat = new THREE.MeshStandardMaterial({
    map: textures.cargoFabric.map,
    color: 0x684b3e,
    roughness: 0.96,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xb6904c,
    roughness: 0.38,
    metalness: 0.88,
  });

  const rangePoleRedMat = new THREE.MeshStandardMaterial({ color: 0x8e2e24, roughness: 0.82 });
  const rangePoleWhiteMat = new THREE.MeshStandardMaterial({ color: 0xd0c9ba, roughness: 0.85 });

  const detailMats = createDetailMaterials();
  const matSet: SettlementMaterialSet = {
    stoneMat,
    mossyStoneMat,
    darkWoodMat,
    plankMat,
    barkMat,
    splitWoodMat,
    shingleMat,
    canvasMat,
    tarpMat,
    rustIronMat,
    bannerMat,
    netMat,
    lanternGlassMat,
    windowGlassMat,
    emberMat,
    ropeMat,
    fieldMapMat,
    bedrollMat,
    brassMat,
    rugMat: detailMats.rugMat,
    quiltMat: detailMats.quiltMat,
    corrugatedMat: detailMats.corrugatedMat,
    hayMat: detailMats.hayMat,
    noticeMat: detailMats.noticeMat,
    targetMat: detailMats.targetMat,
    sackMat: detailMats.sackMat,
    ceramicMat: detailMats.ceramicMat,
    beaconRedMat: detailMats.beaconRedMat,
    charMat: detailMats.charMat,
  };

  disposables.push(
    stoneMat,
    mossyStoneMat,
    darkWoodMat,
    plankMat,
    barkMat,
    splitWoodMat,
    shingleMat,
    canvasMat,
    tarpMat,
    rustIronMat,
    bannerMat,
    netMat,
    lanternGlassMat,
    windowGlassMat,
    emberMat,
    ropeMat,
    fieldMapMat,
    bedrollMat,
    brassMat,
    rangePoleRedMat,
    rangePoleWhiteMat,
    ...detailMats.disposables
  );

  // --- Shared Hyperreal Micro-Prop Builders ---

  const buildBarrel = (x: number, y: number, z: number, parent: THREE.Group, tilt = 0) => {
    const b = new THREE.Group();
    b.position.set(x, y, z);
    b.rotation.z = tilt;
    const body = new THREE.Mesh(makeCyl(0.32, 0.3, 0.86, 12, 0.9, 1.0), darkWoodMat);
    body.position.y = 0.43;
    body.castShadow = true;
    body.receiveShadow = true;
    b.add(body);
    for (const hy of [0.15, 0.43, 0.71]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.318, 0.018, 6, 12), rustIronMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = hy;
      b.add(hoop);
    }
    const lidRim = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.025, 6, 12), darkWoodMat);
    lidRim.rotation.x = Math.PI / 2;
    lidRim.position.y = 0.86;
    b.add(lidRim);
    parent.add(b);
  };

  const buildCrate = (x: number, y: number, z: number, rotY: number, s: number, parent: THREE.Group) => {
    const cg = new THREE.Group();
    cg.position.set(x, y, z);
    cg.rotation.y = rotY;
    const body = new THREE.Mesh(makeBox(0.9 * s, 0.72 * s, 0.78 * s, 0.9, 0.75), plankMat);
    body.position.y = 0.36 * s;
    body.castShadow = true;
    body.receiveShadow = true;
    cg.add(body);
    // Corner framing slats & iron band
    for (const sx of [-0.43 * s, 0.43 * s]) {
      for (const sz of [-0.37 * s, 0.37 * s]) {
        const slat = new THREE.Mesh(makeBox(0.08 * s, 0.74 * s, 0.08 * s, 0.4, 0.7), darkWoodMat);
        slat.position.set(sx, 0.37 * s, sz);
        cg.add(slat);
      }
    }
    const ironStrap = new THREE.Mesh(makeBox(0.93 * s, 0.055 * s, 0.81 * s, 0.8, 0.2), rustIronMat);
    ironStrap.position.y = 0.62 * s;
    cg.add(ironStrap);
    parent.add(cg);
  };

  const buildFirewoodRack = (x: number, y: number, z: number, rotY: number, parent: THREE.Group) => {
    const rg = new THREE.Group();
    rg.position.set(x, y, z);
    rg.rotation.y = rotY;
    for (const sx of [-0.85, 0.85]) {
      const p = new THREE.Mesh(makeCyl(0.045, 0.05, 1.05, 6, 0.5, 1.0), barkMat);
      p.position.set(sx, 0.52, 0);
      p.castShadow = true;
      rg.add(p);
    }
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 5; col++) {
        const lx = -0.64 + col * 0.32 + (row % 2) * 0.06;
        const log = new THREE.Mesh(makeCyl(0.095, 0.105, 0.62, 6, 0.5, 0.7), row === 0 && col % 2 === 0 ? splitWoodMat : barkMat);
        log.rotation.x = Math.PI / 2;
        log.position.set(lx, 0.1 + row * 0.18, 0);
        log.castShadow = true;
        rg.add(log);
      }
    }
    parent.add(rg);
  };

  const buildWindow = (
    parent: THREE.Group,
    x: number,
    y: number,
    z: number,
    rotY: number,
    w = 0.96,
    h = 0.92,
    shutters = true
  ) => {
    const wg = new THREE.Group();
    wg.position.set(x, y, z);
    wg.rotation.y = rotY;

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), windowGlassMat);
    glass.position.z = 0.01;
    wg.add(glass);

    // Timber surround frame + projecting sill
    const topF = new THREE.Mesh(makeBox(w + 0.18, 0.09, 0.12, 1.0, 0.4), darkWoodMat);
    topF.position.set(0, h * 0.5 + 0.04, 0.04);
    wg.add(topF);
    const sill = new THREE.Mesh(makeBox(w + 0.24, 0.1, 0.2, 1.0, 0.4), darkWoodMat);
    sill.position.set(0, -h * 0.5 - 0.04, 0.08);
    wg.add(sill);
    for (const sx of [-1, 1]) {
      const jamb = new THREE.Mesh(makeBox(0.09, h + 0.08, 0.12, 0.4, 1.0), darkWoodMat);
      jamb.position.set(sx * (w * 0.5 + 0.045), 0, 0.04);
      wg.add(jamb);
    }
    // Mullion crossbars
    const mv = new THREE.Mesh(makeBox(0.045, h, 0.05, 0.4, 1.0), darkWoodMat);
    mv.position.z = 0.03;
    wg.add(mv);
    const mh = new THREE.Mesh(makeBox(w, 0.045, 0.05, 1.0, 0.4), darkWoodMat);
    mh.position.z = 0.03;
    wg.add(mh);

    if (shutters) {
      for (const sx of [-1, 1]) {
        const sh = new THREE.Mesh(makeBox(w * 0.46, h + 0.02, 0.045, 0.8, 0.9), plankMat);
        sh.position.set(sx * (w * 0.5 + 0.28), 0, 0.07);
        sh.rotation.y = sx * -0.26;
        wg.add(sh);
      }
    }
    parent.add(wg);
  };

  const buildWellhead = (x: number, y: number, z: number, parent: THREE.Group) => {
    const w = new THREE.Group();
    w.position.set(x, y, z);

    // Cobbled courtyard apron around well
    const apron = new THREE.Mesh(makeCyl(3.35, 3.6, 0.12, 16, 2.2, 2.2), mossyStoneMat);
    apron.position.y = 0.03;
    apron.receiveShadow = true;
    w.add(apron);

    const rim = new THREE.Mesh(makeCyl(1.15, 1.25, 0.92, 14, 1.8, 1.2, true), mossyStoneMat);
    rim.position.y = 0.46;
    rim.castShadow = true;
    rim.receiveShadow = true;
    w.add(rim);
    const cap = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.17, 8, 16), stoneMat);
    cap.rotation.x = Math.PI / 2;
    cap.position.y = 0.92;
    cap.castShadow = true;
    w.add(cap);
    const pit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.98, 0.98, 0.1, 14),
      new THREE.MeshBasicMaterial({ color: 0x05070a })
    );
    pit.position.y = 0.25;
    w.add(pit);
    for (const sx of [-1.05, 1.05]) {
      const post = new THREE.Mesh(makeCyl(0.085, 0.105, 2.55, 8, 0.6, 1.5), barkMat);
      post.position.set(sx, 1.62, 0);
      post.castShadow = true;
      w.add(post);
    }
    // Pitched shingle roof instead of flat cone
    for (const side of [-1, 1]) {
      const roof = new THREE.Mesh(makeBox(2.85, 0.12, 1.45, 1.8, 1.2), shingleMat);
      roof.position.set(0, 3.05, side * 0.56);
      roof.rotation.x = side * 0.58;
      roof.castShadow = true;
      w.add(roof);
    }
    const ridge = new THREE.Mesh(makeBox(2.95, 0.14, 0.18, 2.0, 0.4), darkWoodMat);
    ridge.position.y = 3.44;
    w.add(ridge);

    const roller = new THREE.Mesh(makeCyl(0.095, 0.095, 2.15, 8, 0.6, 1.5), darkWoodMat);
    roller.rotation.z = Math.PI / 2;
    roller.position.y = 1.98;
    w.add(roller);
    // Iron crank handle
    const crankArm = new THREE.Mesh(makeBox(0.06, 0.34, 0.06, 0.4, 0.4), rustIronMat);
    crankArm.position.set(1.18, 2.12, 0);
    w.add(crankArm);
    const crankGrip = new THREE.Mesh(makeCyl(0.032, 0.032, 0.28, 6, 0.4, 0.4), darkWoodMat);
    crankGrip.rotation.z = Math.PI / 2;
    crankGrip.position.set(1.32, 2.26, 0);
    w.add(crankGrip);
    // Hanging rope & wooden bucket
    const ropeCoil = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.025, 6, 12), ropeMat);
    ropeCoil.rotation.y = Math.PI / 2;
    ropeCoil.position.set(0, 1.98, 0);
    w.add(ropeCoil);
    const ropeDrop = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.85, 5), ropeMat);
    ropeDrop.position.set(0, 1.52, 0);
    w.add(ropeDrop);
    const bucket = new THREE.Mesh(makeCyl(0.19, 0.15, 0.32, 8, 0.7, 0.5), darkWoodMat);
    bucket.position.set(0, 1.05, 0);
    w.add(bucket);
    const bHoop = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.014, 5, 10), rustIronMat);
    bHoop.rotation.x = Math.PI / 2;
    bHoop.position.set(0, 1.13, 0);
    w.add(bHoop);

    parent.add(w);
  };

  const addAnimatedFlame = (
    parent: THREE.Group,
    localX: number,
    localY: number,
    localZ: number,
    worldX: number,
    worldZ: number,
    height: number,
    width: number,
    phase: number
  ) => {
    const f = createRealisticFlame({
      height,
      width,
      phase,
      showWick: false,
      showGlow: true,
      glowScale: 1.9,
      brightness: 1.35,
    });
    f.group.position.set(localX, localY, localZ);
    parent.add(f.group);
    skipBatchObjects.add(f.group);
    flames.push({
      flame: f,
      x: worldX,
      z: worldZ,
      phase,
      swayScale: 0.9,
      baseIntensity: 1.1,
    });
    disposables.push(f);
  };

  // =========================================================================
  // 1. CIUDADELA DE PIEDRA (Ruined fortress, voussoir arch, live braziers, walkable parapet)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.citadel.x;
    const cz = WORLD_POI_COORDS.citadel.z;
    const gy = getGroundHeight(cx, cz);
    const rng = createMulberry32(91041);
    const cg = new THREE.Group();
    cg.name = 'CiudadelaDePiedra';
    cg.position.set(cx, gy, cz);
    group.add(cg);
    exclusionZones.push({ x: cx, z: cz, r: 30 });

    // Courtyard cobbled flagstones with proper world-space stone UVs
    const floor = new THREE.Mesh(makeCyl(19.5, 20.6, 0.26, 20, 3.8, 3.8), stoneMat);
    floor.position.y = 0.04;
    floor.receiveShadow = true;
    cg.add(floor);

    // Mossy stone ground-transition boulders hugging outer wall skirt
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      if (Math.abs(Math.sin(a)) < 0.34 && Math.cos(a) > 0.7) continue; // Keep gate open
      const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.9 + rng() * 0.75, 1), mossyStoneMat);
      b.scale.set(1.3, 0.55, 1.1);
      b.position.set(Math.sin(a) * 20.4, 0.14, Math.cos(a) * 20.4);
      b.rotation.y = rng() * Math.PI;
      b.receiveShadow = true;
      cg.add(b);
    }

    // Dodecagonal curtain walls with proper masonry UV scale
    const wallR = 19.0;
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const sx = Math.sin(ang) * wallR;
      const sz = Math.cos(ang) * wallR;
      if (i === 0 || i === 11 || i === 1) continue;
      const segLen = (2 * Math.PI * wallR) / segs + 0.85;
      const segH = 4.65 + (rng() - 0.5) * 1.15;
      const mat = rng() > 0.42 ? stoneMat : mossyStoneMat;
      const wall = new THREE.Mesh(makeBox(segLen, segH, 1.65, 3.2, 2.8), mat);
      wall.position.set(sx, segH * 0.5 - 0.35, sz);
      wall.rotation.y = ang;
      wall.castShadow = true;
      wall.receiveShadow = true;
      cg.add(wall);
      addLocalObb(obbs, cx, cz, 0, sx, sz, segLen * 0.5, 0.9, ang);

      // Stone coping ledge + weathered merlons
      const ledge = new THREE.Mesh(makeBox(segLen + 0.2, 0.28, 1.95, 3.2, 0.8), stoneMat);
      ledge.position.set(sx, segH - 0.24, sz);
      ledge.rotation.y = ang;
      cg.add(ledge);

      for (let m = -1; m <= 1; m += 1) {
        if (rng() < 0.22) continue;
        const mh = 1.05 + rng() * 0.35;
        const merlon = new THREE.Mesh(makeBox(1.55, mh, 1.72, 1.8, 1.4), stoneMat);
        merlon.position.set(
          sx + Math.cos(ang) * m * 3.0,
          segH - 0.1 + mh * 0.5,
          sz - Math.sin(ang) * m * 3.0
        );
        merlon.rotation.y = ang;
        merlon.castShadow = true;
        cg.add(merlon);
      }
    }

    // Southern arched gatehouse piers (clean stone UVs!), voussoir arch & projecting keystone
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(makeBox(2.9, 7.6, 3.2, 2.8, 2.6), stoneMat);
      pier.position.set(side * 4.5, 3.5, 18.2);
      pier.castShadow = true;
      pier.receiveShadow = true;
      cg.add(pier);
      addLocalObb(obbs, cx, cz, 0, side * 4.5, 18.2, 1.5, 1.65);

      // Base plinth & upper corbel cap
      const baseP = new THREE.Mesh(makeBox(3.45, 0.85, 3.7, 2.6, 1.1), mossyStoneMat);
      baseP.position.set(side * 4.5, 0.25, 18.2);
      cg.add(baseP);
      const cap = new THREE.Mesh(makeBox(3.45, 0.65, 3.75, 2.6, 0.9), mossyStoneMat);
      cap.position.set(side * 4.5, 7.42, 18.2);
      cg.add(cap);

      // Merlon teeth crowning each gate pier
      for (const mx of [-1.05, 1.05]) {
        const gm = new THREE.Mesh(makeBox(0.95, 0.9, 0.95, 1.4, 1.2), stoneMat);
        gm.position.set(side * 4.5 + mx, 8.15, 19.35);
        gm.castShadow = true;
        cg.add(gm);
      }

      // Torn crimson heraldic banners (alphaTest cutout!)
      const bRod = new THREE.Mesh(makeCyl(0.055, 0.055, 1.45, 6, 0.6, 1.2), rustIronMat);
      bRod.rotation.z = Math.PI / 2;
      bRod.position.set(side * 4.5, 6.45, 19.95);
      cg.add(bRod);
      for (const rx of [-0.52, 0.52]) {
        const bracket = new THREE.Mesh(makeBox(0.08, 0.14, 0.26, 0.4, 0.4), rustIronMat);
        bracket.position.set(side * 4.5 + rx, 6.45, 19.86);
        cg.add(bracket);
      }
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 3.3), bannerMat);
      banner.position.set(side * 4.5, 4.82, 19.93);
      banner.rotation.z = side * 0.03;
      cg.add(banner);
    }

    // Multi-block stone voussoir arch across southern gate opening
    const archSpanR = 3.1;
    const archCenterY = 4.25;
    const vCount = 9;
    for (let i = 0; i < vCount; i++) {
      const t = i / (vCount - 1);
      const a = Math.PI * (0.08 + t * 0.84);
      const isKey = i === Math.floor(vCount / 2);
      const vBlock = new THREE.Mesh(
        makeBox(isKey ? 0.92 : 0.78, isKey ? 1.25 : 0.98, 2.85, 1.6, 1.4),
        isKey ? mossyStoneMat : stoneMat
      );
      vBlock.position.set(
        Math.cos(a) * archSpanR,
        archCenterY + Math.sin(a) * 2.05,
        18.2
      );
      vBlock.rotation.z = a - Math.PI * 0.5;
      vBlock.castShadow = true;
      cg.add(vBlock);
    }
    const upperWall = new THREE.Mesh(makeBox(11.6, 1.35, 2.65, 3.0, 1.5), stoneMat);
    upperWall.position.set(0, 6.85, 18.2);
    upperWall.castShadow = true;
    cg.add(upperWall);

    // Raised rusted iron portcullis gate spikes
    for (let px = -2.4; px <= 2.4; px += 0.8) {
      const bar = new THREE.Mesh(makeCyl(0.055, 0.04, 2.1, 6, 0.4, 1.2), rustIronMat);
      bar.position.set(px, 4.95, 18.2);
      cg.add(bar);
    }
    for (const cy of [4.35, 5.25]) {
      const cross = new THREE.Mesh(makeBox(5.8, 0.1, 0.1, 2.0, 0.4), rustIronMat);
      cross.position.set(0, cy, 18.2);
      cg.add(cross);
    }

    // Twin cylindrical watchtowers (SW & NW) with corbels, arrow slits & conical slate cap
    const towerDefs: ReadonlyArray<{ x: number; z: number; h: number; capped: boolean }> = [
      { x: -15.2, z: 10.5, h: 10.6, capped: false },
      { x: 15.4, z: -8.5, h: 11.4, capped: true },
    ];
    for (const t of towerDefs) {
      const cyl = new THREE.Mesh(makeCyl(3.1, 3.55, t.h, 16, 3.2, 3.0), mossyStoneMat);
      cyl.position.set(t.x, t.h * 0.5 - 0.35, t.z);
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      cg.add(cyl);

      // Base batter ring + upper corbel collar
      const batter = new THREE.Mesh(makeCyl(3.55, 4.05, 1.35, 16, 3.0, 1.6), stoneMat);
      batter.position.set(t.x, 0.32, t.z);
      cg.add(batter);
      const collar = new THREE.Mesh(makeCyl(3.7, 3.2, 0.85, 16, 3.0, 1.0), stoneMat);
      collar.position.set(t.x, t.h - 0.45, t.z);
      cg.add(collar);

      // Dark arrow-slit windows facing courtyard
      const slitAng = Math.atan2(-t.x, -t.z);
      for (const sy of [5.0, 8.1]) {
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.15, 0.3), windowGlassMat);
        slit.position.set(t.x + Math.sin(slitAng) * 3.18, sy, t.z + Math.cos(slitAng) * 3.18);
        slit.rotation.y = slitAng;
        cg.add(slit);
      }

      if (t.capped) {
        const capRoof = new THREE.Mesh(new THREE.ConeGeometry(4.1, 3.8, 12), shingleMat);
        capRoof.position.set(t.x, t.h + 1.85, t.z);
        capRoof.castShadow = true;
        cg.add(capRoof);
      } else {
        for (let m = 0; m < 8; m++) {
          const ma = (m / 8) * Math.PI * 2;
          const mBlock = new THREE.Mesh(makeBox(1.15, 1.1, 0.85, 1.4, 1.2), stoneMat);
          mBlock.position.set(t.x + Math.sin(ma) * 3.3, t.h + 0.45, t.z + Math.cos(ma) * 3.3);
          mBlock.rotation.y = ma;
          cg.add(mBlock);
        }
      }
      addLocalCircle(circles, cx, cz, 0, t.x, t.z, 3.55);
    }

    // Walkable stone staircase + parapet lookout deck along inner east wall!
    const stairX = 12.6;
    const stairBaseZ = 9.0;
    const stairSteps = 9;
    for (let s = 0; s < stairSteps; s++) {
      const sh = (s + 1) * 0.36;
      const stepMesh = new THREE.Mesh(makeBox(2.2, sh, 0.72, 1.8, 1.2), stoneMat);
      stepMesh.position.set(stairX, sh * 0.5, stairBaseZ - s * 0.72);
      stepMesh.castShadow = true;
      stepMesh.receiveShadow = true;
      cg.add(stepMesh);
    }
    const paraDeck = new THREE.Mesh(makeBox(2.8, 0.45, 7.6, 2.2, 2.2), stoneMat);
    paraDeck.position.set(stairX, 3.22, -1.2);
    paraDeck.castShadow = true;
    paraDeck.receiveShadow = true;
    cg.add(paraDeck);
    for (const pz of [-4.2, -1.2, 1.8]) {
      const sup = new THREE.Mesh(makeBox(2.4, 3.0, 0.9, 1.8, 2.2), mossyStoneMat);
      sup.position.set(stairX, 1.5, pz);
      cg.add(sup);
    }
    decks.push({
      id: 'citadel_stair_ramp',
      cx: cx + stairX,
      cz: cz + (stairBaseZ - (stairSteps * 0.72) * 0.5 + 0.36),
      rotY: 0,
      halfLen: (stairSteps * 0.72) * 0.5,
      halfWid: 1.15,
      yStart: gy + 0.25,
      yEnd: gy + 3.45,
      surface: 'stone',
      isRamp: true,
      stepUpLimit: 0.9,
    });
    decks.push({
      id: 'citadel_parapet_deck',
      cx: cx + stairX,
      cz: cz - 1.2,
      rotY: 0,
      halfLen: 3.8,
      halfWid: 1.4,
      yStart: gy + 3.45,
      yEnd: gy + 3.45,
      surface: 'stone',
      isRamp: false,
      stepUpLimit: 0.7,
    });

    // Inner ruined vaulted keep walls + offering stone altar plinth
    const keepBack = new THREE.Mesh(makeBox(13.0, 7.0, 1.3, 3.2, 2.8), stoneMat);
    keepBack.position.set(0, 3.3, -10.5);
    keepBack.castShadow = true;
    keepBack.receiveShadow = true;
    cg.add(keepBack);
    addLocalObb(obbs, cx, cz, 0, 0, -10.5, 6.5, 0.7);

    // Recessed lancet window on keep back wall
    const lancet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.8, 0.35), windowGlassMat);
    lancet.position.set(0, 4.4, -9.82);
    cg.add(lancet);

    for (const side of [-1, 1]) {
      const sideW = new THREE.Mesh(makeBox(1.3, 5.6, 8.4, 2.8, 2.6), mossyStoneMat);
      sideW.position.set(side * 6.0, 2.6, -6.6);
      sideW.castShadow = true;
      sideW.receiveShadow = true;
      cg.add(sideW);
      addLocalObb(obbs, cx, cz, 0, side * 6.0, -6.6, 0.7, 4.2);

      // Vault rib arches firmly seated atop keep side walls
      const rib = new THREE.Mesh(new THREE.TorusGeometry(6.0, 0.38, 6, 18, Math.PI), stoneMat);
      rib.position.set(0, 3.7, -6.6 + side * 2.2);
      rib.castShadow = true;
      cg.add(rib);
    }

    // Raised altar dais & carved stone offering table inside keep
    const dais = new THREE.Mesh(makeBox(6.4, 0.34, 3.8, 2.4, 2.0), stoneMat);
    dais.position.set(0, 0.25, -8.2);
    dais.receiveShadow = true;
    cg.add(dais);
    const altar = new THREE.Mesh(makeBox(2.4, 0.92, 1.05, 1.8, 1.1), mossyStoneMat);
    altar.position.set(0, 0.88, -8.2);
    altar.castShadow = true;
    cg.add(altar);
    const altarSlab = new THREE.Mesh(makeBox(2.65, 0.16, 1.28, 1.8, 0.6), stoneMat);
    altarSlab.position.set(0, 1.4, -8.2);
    cg.add(altarSlab);
    addLocalObb(obbs, cx, cz, 0, 0, -8.2, 1.3, 0.65);

    // Central courtyard plinth + cracked obelisk
    const plinth = new THREE.Mesh(makeCyl(3.2, 3.75, 0.78, 8, 2.4, 1.0), stoneMat);
    plinth.position.set(0, 0.36, 2.0);
    plinth.receiveShadow = true;
    cg.add(plinth);
    const plinthStep = new THREE.Mesh(makeCyl(2.2, 2.5, 0.45, 8, 2.0, 0.7), mossyStoneMat);
    plinthStep.position.set(0, 0.94, 2.0);
    cg.add(plinthStep);
    const obelisk = new THREE.Mesh(makeCyl(0.45, 0.85, 5.4, 4, 1.2, 2.5), mossyStoneMat);
    obelisk.position.set(0, 3.45, 2.0);
    obelisk.rotation.set(0.05, Math.PI / 4, -0.04);
    obelisk.castShadow = true;
    cg.add(obelisk);
    addLocalCircle(circles, cx, cz, 0, 0, 2.0, 1.35);

    // 4 Iron tripod braziers with REAL animated flickering flames!
    const braziers: ReadonlyArray<[number, number, number]> = [
      [-5.2, 12.2, 0.4],
      [5.2, 12.2, 2.1],
      [-3.8, -2.5, 3.8],
      [3.8, -2.5, 5.2],
    ];
    for (const [bx, bz, phase] of braziers) {
      const bowl = new THREE.Mesh(makeCyl(0.56, 0.28, 0.36, 8, 0.9, 0.5), rustIronMat);
      bowl.position.set(bx, 1.05, bz);
      bowl.castShadow = true;
      cg.add(bowl);
      for (let leg = 0; leg < 3; leg++) {
        const la = (leg / 3) * Math.PI * 2;
        const lMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 1.12, 6), rustIronMat);
        lMesh.position.set(bx + Math.cos(la) * 0.34, 0.52, bz + Math.sin(la) * 0.34);
        lMesh.rotation.z = Math.cos(la) * 0.2;
        lMesh.rotation.x = -Math.sin(la) * 0.2;
        cg.add(lMesh);
      }
      const coal = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), emberMat);
      coal.scale.set(1.15, 0.55, 1.15);
      coal.position.set(bx, 1.24, bz);
      cg.add(coal);
      addAnimatedFlame(cg, bx, 1.32, bz, cx + bx, cz + bz, 0.62, 0.32, phase);
      addLocalCircle(circles, cx, cz, 0, bx, bz, 0.58);
    }

    // Scattered rubble, barrels & supply crates
    buildBarrel(-7.2, 0.16, 4.5, cg);
    buildBarrel(-6.4, 0.16, 5.2, cg, 0.16);
    buildCrate(7.0, 0.16, 3.2, 0.35, 1.15, cg);
    buildCrate(8.2, 0.16, 4.0, -0.4, 0.9, cg);
    buildFirewoodRack(-8.6, 0.16, -2.6, 0.85, cg);
    for (let r = 0; r < 6; r++) {
      const rb = new THREE.Mesh(makeBox(0.8 + rng() * 0.5, 0.45, 0.6 + rng() * 0.4, 1.2, 0.9), stoneMat);
      rb.position.set(-7 + rng() * 14, 0.28, -5 + rng() * 12);
      if (Math.hypot(rb.position.x, rb.position.z - 2) < 4.5) rb.position.x += 5.5;
      rb.rotation.set(rng() * 0.2, rng() * Math.PI, rng() * 0.2);
      rb.castShadow = true;
      cg.add(rb);
    }

    // --- Hyperreal Courtyard, Armory, Keep & Storytelling Upgrades for Ciudadela ---
    // Cloister buttresses & weathered mossy benches flanking the courtyard
    for (const side of [-1, 1]) {
      for (const bz of [-2.0, 5.5]) {
        const benchTop = new THREE.Mesh(makeBox(2.4, 0.14, 0.56, 1.8, 0.5), stoneMat);
        benchTop.position.set(side * 6.8, 0.58, bz);
        benchTop.castShadow = true;
        cg.add(benchTop);
        for (const lx of [-0.9, 0.9]) {
          const leg = new THREE.Mesh(makeBox(0.28, 0.5, 0.48, 0.5, 0.5), mossyStoneMat);
          leg.position.set(side * 6.8 + lx, 0.25, bz);
          cg.add(leg);
        }
      }
      // Fallen fluted stone column drums beside walls
      const drum = new THREE.Mesh(makeCyl(0.54, 0.58, 1.35, 12, 1.5, 1.2), mossyStoneMat);
      drum.rotation.z = Math.PI / 2;
      drum.rotation.y = side * 0.42;
      drum.position.set(side * 9.8, 0.56, 10.6);
      drum.castShadow = true;
      cg.add(drum);

      // Wall-mounted iron torch sconces & candles flanking the keep altar
      const candle = new THREE.Mesh(makeCyl(0.055, 0.065, 0.34, 6, 0.3, 0.3), canvasMat);
      candle.position.set(side * 0.95, 1.65, -8.2);
      cg.add(candle);
      addAnimatedFlame(cg, side * 0.95, 1.84, -8.2, cx + side * 0.95, cz - 8.2, 0.18, 0.08, side + 3.0);

      // Interior ragged banners hanging inside keep
      const kRod = new THREE.Mesh(makeCyl(0.045, 0.045, 1.25, 6, 0.4, 0.8), rustIronMat);
      kRod.rotation.z = Math.PI / 2;
      kRod.position.set(side * 3.8, 5.2, -9.7);
      cg.add(kRod);
      const kBanner = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.6), bannerMat);
      kBanner.position.set(side * 3.8, 3.9, -9.68);
      cg.add(kBanner);

      // Exterior stone buttresses bracing keep side walls
      const butt = new THREE.Mesh(makeBox(1.45, 4.4, 1.25, 1.4, 2.0), mossyStoneMat);
      butt.position.set(side * 7.25, 2.0, -7.8);
      butt.rotation.z = side * 0.12;
      butt.castShadow = true;
      cg.add(butt);
    }

    // Covered timber smithy / armory lean-to inside western courtyard
    buildSmithyAwning(cg, -11.4, 0.16, 1.5, Math.PI / 2, cx - 11.4, cz + 1.5, matSet, makeBox, makeCyl, addAnimatedFlame);
    // Ruined cargo wagon, supply market stall, training target & hay bales
    buildWoodenWagon(cg, 9.8, 0.16, 12.6, -2.55, matSet, makeBox, makeCyl);
    addLocalObb(obbs, cx, cz, 0, 9.8, 12.6, 1.15, 1.75, -2.55);
    buildMarketStall(cg, -10.8, 0.16, -6.2, 0.92, matSet, makeBox, makeCyl);
    addLocalObb(obbs, cx, cz, 0, -10.8, -6.2, 2.0, 1.1, 0.92);
    buildArcheryTarget(cg, -8.5, 0.16, 12.8, 0.45, matSet, makeBox, makeCyl);
    buildHayAndChoppingBlock(cg, 10.2, 0.16, 1.8, matSet, makeBox, makeCyl);
    buildNoticeBoard(cg, 3.8, 0.16, 15.2, -2.9, matSet, makeBox, makeCyl);

    // Covered timber roof cap over east parapet lookout corner
    for (const px of [11.3, 13.9]) {
      for (const pz of [-4.6, 1.4]) {
        const pPost = new THREE.Mesh(makeCyl(0.095, 0.11, 2.6, 6, 0.5, 1.4), barkMat);
        pPost.position.set(px, 4.7, pz);
        cg.add(pPost);
      }
    }
    const pRoof = new THREE.Mesh(makeBox(3.4, 0.16, 6.8, 2.0, 2.2), shingleMat);
    pRoof.position.set(12.6, 6.08, -1.6);
    pRoof.rotation.z = -0.14;
    pRoof.castShadow = true;
    cg.add(pRoof);
    buildHangingLantern(cg, 11.6, 5.9, -1.6, 0.55, matSet);

    const l1 = buildLeadingLantern('citadel_gate_l', cx - 5.4, gy, cz + 21.4, 3.4, 0.3, barkMat, rustIronMat, lanternGlassMat, haloTex, 1.1);
    const l2 = buildLeadingLantern('citadel_gate_r', cx + 5.4, gy, cz + 21.4, 3.4, Math.PI - 0.3, barkMat, rustIronMat, lanternGlassMat, haloTex, 2.7);
    const l3 = buildLeadingLantern('citadel_keep', cx + 2.2, gy, cz - 2.6, 2.9, -0.6, barkMat, rustIronMat, lanternGlassMat, haloTex, 4.1);
    group.add(l1.group, l2.group, l3.group);
    lanterns.push(l1.node, l2.node, l3.node);
  }

  // =========================================================================
  // 2. ALDEA DEL VADO (4 gabled cottages with corner posts, windows & ajar doors)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.river_hamlet.x;
    const cz = WORLD_POI_COORDS.river_hamlet.z;
    const gy = getGroundHeight(cx, cz);
    const hg = new THREE.Group();
    hg.name = 'AldeaDelVado';
    hg.position.set(cx, gy, cz);
    group.add(hg);
    exclusionZones.push({ x: cx, z: cz, r: 24 });

    // Central stone wellhead with cobbled square apron, pulley rope & bucket
    buildWellhead(0, 0, 0, hg);
    addLocalCircle(circles, cx, cz, 0, 0, 0, 1.35);

    const cottages: ReadonlyArray<{ x: number; z: number; rotY: number; w: number; d: number }> = [
      { x: -9.5, z: -7.5, rotY: 0.68, w: 6.2, d: 5.0 },
      { x: 9.8, z: -6.8, rotY: -0.78, w: 5.8, d: 4.8 },
      { x: -8.6, z: 9.2, rotY: 2.32, w: 5.4, d: 4.6 },
      { x: 9.6, z: 8.6, rotY: -2.4, w: 6.0, d: 4.9 },
    ];
    let cottageIdx = 0;
    for (const h of cottages) {
      const idx = cottageIdx++;
      const house = new THREE.Group();
      house.position.set(h.x, 0, h.z);
      house.rotation.y = h.rotY;

      const hw = h.w * 0.5;
      const hd = h.d * 0.5;
      const wallH = 3.0;
      const gableH = 1.65;

      // Stone foundation plinth
      const plinth = new THREE.Mesh(makeBox(h.w + 0.55, 0.44, h.d + 0.55, 2.4, 0.8), mossyStoneMat);
      plinth.position.y = 0.14;
      plinth.receiveShadow = true;
      house.add(plinth);
      // Timber floor inside
      const fl = new THREE.Mesh(makeBox(h.w - 0.15, 0.12, h.d - 0.15, 2.2, 1.8), plankMat);
      fl.position.y = 0.36;
      fl.receiveShadow = true;
      house.add(fl);
      // Back wall
      const back = new THREE.Mesh(makeBox(h.w, wallH, 0.32, 3.6, 2.8), darkWoodMat);
      back.position.set(0, 0.35 + wallH * 0.5, -hd);
      back.castShadow = true;
      back.receiveShadow = true;
      house.add(back);
      // Left & right walls
      for (const side of [-1, 1]) {
        const sw = new THREE.Mesh(makeBox(0.32, wallH, h.d, 3.6, 2.8), darkWoodMat);
        sw.position.set(side * hw, 0.35 + wallH * 0.5, 0);
        sw.castShadow = true;
        sw.receiveShadow = true;
        house.add(sw);
      }
      // Corner timber bark posts anchoring walls cleanly
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const cPost = new THREE.Mesh(makeCyl(0.14, 0.16, wallH + 0.12, 7, 0.6, 1.6), barkMat);
          cPost.position.set(sx * (hw + 0.08), 0.35 + wallH * 0.5, sz * (hd + 0.08));
          cPost.castShadow = true;
          house.add(cPost);
        }
      }

      // Front wall split around wide enterable doorway (1.55m opening)
      const wingW = (h.w - 1.55) * 0.5;
      for (const side of [-1, 1]) {
        const fw = new THREE.Mesh(makeBox(wingW, wallH, 0.32, 3.6, 2.8), plankMat);
        fw.position.set(side * (0.775 + wingW * 0.5), 0.35 + wallH * 0.5, hd);
        fw.castShadow = true;
        fw.receiveShadow = true;
        house.add(fw);
      }
      const doorLintel = new THREE.Mesh(makeBox(1.75, 0.72, 0.38, 1.6, 0.6), darkWoodMat);
      doorLintel.position.set(0, 0.35 + wallH - 0.36, hd);
      house.add(doorLintel);
      // Heavy timber door frame & plank door swung ajar into cottage!
      for (const sx of [-1, 1]) {
        const dJamb = new THREE.Mesh(makeBox(0.14, wallH - 0.72, 0.38, 0.4, 1.5), barkMat);
        dJamb.position.set(sx * 0.8, 0.35 + (wallH - 0.72) * 0.5, hd);
        house.add(dJamb);
      }
      const doorPivot = new THREE.Group();
      doorPivot.position.set(-0.74, 0.36, hd - 0.06);
      doorPivot.rotation.y = 0.88; // Slightly ajar inviting exploration
      const doorPanel = new THREE.Mesh(makeBox(1.42, wallH - 0.78, 0.09, 1.2, 1.5), darkWoodMat);
      doorPanel.position.set(0.71, (wallH - 0.78) * 0.5, 0);
      doorPanel.castShadow = true;
      doorPivot.add(doorPanel);
      for (const hy of [0.48, 1.72]) {
        const strap = new THREE.Mesh(makeBox(0.85, 0.07, 0.12, 0.6, 0.2), rustIronMat);
        strap.position.set(0.45, hy, 0);
        doorPivot.add(strap);
      }
      house.add(doorPivot);

      // Framed shuttered windows on front flanks & sides
      buildWindow(house, -(0.775 + wingW * 0.5), 1.9, hd + 0.17, 0, 0.86, 0.84, true);
      buildWindow(house, 0.775 + wingW * 0.5, 1.9, hd + 0.17, 0, 0.86, 0.84, true);
      buildWindow(house, -hw - 0.17, 1.9, 0, -Math.PI / 2, 0.96, 0.88, true);
      buildWindow(house, hw + 0.17, 1.9, 0, Math.PI / 2, 0.96, 0.88, true);

      // SOLID triangular gable walls sealing BOTH attic ends (zero open sky gaps!)
      const gableGeo = makeGableGeo(h.d + 0.04, gableH, 0.32, 3.6, 2.8);
      for (const side of [-1, 1]) {
        const gable = new THREE.Mesh(gableGeo, darkWoodMat);
        gable.rotation.y = Math.PI / 2;
        gable.position.set(side * hw, 0.35 + wallH - 0.02, 0);
        gable.castShadow = true;
        gable.receiveShadow = true;
        house.add(gable);
      }

      // Pitched shingle roof aligned precisely to gable triangle + ridge beam + fascia!
      const slopeHalf = Math.hypot(hd + 0.38, gableH);
      const slopeAng = Math.atan2(gableH, hd + 0.38);
      for (const side of [-1, 1]) {
        const roofSlope = new THREE.Mesh(makeBox(h.w + 0.95, 0.16, slopeHalf, 2.2, 1.6), shingleMat);
        roofSlope.position.set(0, 0.35 + wallH + gableH * 0.5 + 0.04, side * ((hd + 0.38) * 0.5));
        roofSlope.rotation.x = side * slopeAng;
        roofSlope.castShadow = true;
        roofSlope.receiveShadow = true;
        house.add(roofSlope);
      }
      const ridgeBeam = new THREE.Mesh(makeBox(h.w + 1.05, 0.18, 0.22, 2.4, 0.4), darkWoodMat);
      ridgeBeam.position.set(0, 0.35 + wallH + gableH + 0.08, 0);
      house.add(ridgeBeam);

      // Stone chimney with projecting flue cap
      const chim = new THREE.Mesh(makeBox(0.95, 5.1, 0.95, 1.6, 1.8), stoneMat);
      chim.position.set(hw - 0.65, 2.55, -hd + 0.35);
      chim.castShadow = true;
      house.add(chim);
      const chimCap = new THREE.Mesh(makeBox(1.18, 0.22, 1.18, 1.6, 0.6), mossyStoneMat);
      chimCap.position.set(hw - 0.65, 5.2, -hd + 0.35);
      house.add(chimCap);

      // Stepped timber porch + interior table & stool
      const porch = new THREE.Mesh(makeBox(2.9, 0.18, 1.5, 1.8, 1.1), plankMat);
      porch.position.set(0, 0.26, hd + 0.8);
      porch.receiveShadow = true;
      house.add(porch);
      buildPorchOverhang(house, 3.05, 1.5, hd, 0.35, 2.75, matSet, makeBox, makeCyl);
      const step = new THREE.Mesh(makeBox(2.4, 0.14, 0.45, 1.6, 0.6), stoneMat);
      step.position.set(0, 0.09, hd + 1.68);
      house.add(step);
      const tbl = new THREE.Mesh(makeBox(1.35, 0.1, 0.78, 1.4, 0.8), plankMat);
      tbl.position.set(-hw * 0.4, 1.12, -hd * 0.35);
      house.add(tbl);
      const tblLeg = new THREE.Mesh(makeBox(0.14, 0.74, 0.62, 0.6, 0.8), darkWoodMat);
      tblLeg.position.set(-hw * 0.4, 0.74, -hd * 0.35);
      house.add(tblLeg);

      // Full hyperreal furnished cottage interior (hearth, bed, rug, chairs, rafters, lantern, shelves!)
      buildFurnishedCottageInterior(
        house,
        h.w,
        h.d,
        0.42,
        wallH,
        matSet,
        makeBox,
        makeCyl,
        idx === 0 || idx === 3,
        cx + h.x,
        cz + h.z,
        addAnimatedFlame,
        idx * 1.9 + 0.5
      );

      hg.add(house);

      const c = Math.cos(h.rotY);
      const s = Math.sin(h.rotY);
      const pushWall = (lx: number, lz: number, hx: number, hz: number) => {
        obbs.push({
          x: cx + h.x + lx * c + lz * s,
          z: cz + h.z - lx * s + lz * c,
          halfW: hx,
          halfD: hz,
          rotY: h.rotY,
          kind: 'cabin',
        });
      };
      pushWall(0, -hd, hw + 0.1, 0.22);
      pushWall(-hw, 0, 0.22, hd + 0.1);
      pushWall(hw, 0, 0.22, hd + 0.1);
      pushWall(-(0.775 + wingW * 0.5), hd, wingW * 0.5, 0.22);
      pushWall(0.775 + wingW * 0.5, hd, wingW * 0.5, 0.22);
    }

    // Split-rail wooden fence framing square edges
    const fences: ReadonlyArray<[number, number, number]> = [
      [-12.8, 0.8, 1.45],
      [13.0, 0.6, -1.52],
      [0.8, -12.6, 0.08],
    ];
    for (const [fx, fz, fy] of fences) {
      const f = new THREE.Group();
      f.position.set(fx, 0, fz);
      f.rotation.y = fy;
      for (const px of [-2.4, 0, 2.4]) {
        const p = new THREE.Mesh(makeCyl(0.08, 0.095, 1.15, 6, 0.5, 1.0), barkMat);
        p.position.set(px, 0.55, 0);
        p.castShadow = true;
        f.add(p);
      }
      for (const ry of [0.42, 0.82]) {
        const rail = new THREE.Mesh(makeBox(5.1, 0.09, 0.07, 2.2, 0.3), plankMat);
        rail.position.y = ry;
        f.add(rail);
      }
      hg.add(f);
    }

    // Leaning spoked cartwheel + firewood rack + barrels & crates
    const wheelG = new THREE.Group();
    wheelG.position.set(-4.8, 0.66, -3.5);
    wheelG.rotation.set(-0.22, 0.6, 0);
    wheelG.add(new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.065, 6, 16), darkWoodMat));
    wheelG.add(new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.025, 6, 16), rustIronMat));
    for (let sp = 0; sp < 8; sp++) {
      const spoke = new THREE.Mesh(makeBox(0.06, 1.24, 0.06, 0.4, 1.0), plankMat);
      spoke.rotation.z = (sp / 8) * Math.PI;
      wheelG.add(spoke);
    }
    hg.add(wheelG);

    buildFirewoodRack(-4.6, 0, 4.6, 0.72, hg);
    buildBarrel(-4.2, 0, -2.5, hg);
    buildBarrel(-3.5, 0, -3.1, hg);
    buildCrate(3.8, 0, 2.2, 0.22, 1.0, hg);
    buildCrate(4.6, 0, 1.4, -0.5, 0.82, hg);

    // Cobbled stepping-stone paths radiating from central well to all 4 cottages
    for (const h of cottages) {
      const ang = Math.atan2(h.x, h.z);
      for (let d = 3.6; d < 9.2; d += 1.35) {
        const stone = new THREE.Mesh(makeCyl(0.46, 0.54, 0.08, 7, 0.8, 0.4), stoneMat);
        stone.position.set(Math.sin(ang) * d + Math.cos(ang) * Math.sin(d) * 0.22, 0.02, Math.cos(ang) * d);
        stone.rotation.y = d;
        stone.receiveShadow = true;
        hg.add(stone);
      }
    }

    // Village cargo wagon, market stall, smithy forge, noticeboard & hay/chopping depot
    buildWoodenWagon(hg, -0.8, 0, -9.2, 1.18, matSet, makeBox, makeCyl);
    addLocalObb(obbs, cx, cz, 0, -0.8, -9.2, 1.05, 1.75, 1.18);
    buildMarketStall(hg, 2.2, 0, 8.8, -3.05, matSet, makeBox, makeCyl);
    addLocalObb(obbs, cx, cz, 0, 2.2, 8.8, 1.95, 0.95, -3.05);
    buildSmithyAwning(hg, -14.2, 0, 2.0, Math.PI / 2, cx - 14.2, cz + 2.0, matSet, makeBox, makeCyl, addAnimatedFlame);
    buildNoticeBoard(hg, 4.4, 0, -3.2, -0.6, matSet, makeBox, makeCyl);
    buildHayAndChoppingBlock(hg, 13.8, 0, 1.8, matSet, makeBox, makeCyl);

    // Clothesline rope stretched between east cottages with draped weathered linen
    hg.add(makeRopeSpan(new THREE.Vector3(10.8, 2.85, -3.8), new THREE.Vector3(10.6, 2.75, 5.2), 0.014, ropeMat));
    for (let cIdx = 0; cIdx < 3; cIdx++) {
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.25), cIdx === 1 ? detailMats.quiltMat : canvasMat);
      cloth.position.set(10.72, 2.18, -1.6 + cIdx * 2.1);
      cloth.rotation.y = Math.PI / 2 + 0.08;
      hg.add(cloth);
    }

    const hl1 = buildLeadingLantern('hamlet_well', cx + 2.4, gy, cz + 2.2, 3.0, -0.8, barkMat, rustIronMat, lanternGlassMat, haloTex, 0.6);
    const hl2 = buildLeadingLantern('hamlet_west', cx - 12.2, gy, cz - 1.2, 3.1, 0.2, barkMat, rustIronMat, lanternGlassMat, haloTex, 3.1);
    group.add(hl1.group, hl2.group);
    lanterns.push(hl1.node, hl2.node);
  }

  // =========================================================================
  // 3. CAMPAMENTO DE LOS TOPÓGRAFOS (Guy-roped A-frame tents, live fire, drawn map)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.survey_camp.x;
    const cz = WORLD_POI_COORDS.survey_camp.z;
    const gy = getGroundHeight(cx, cz);
    const sg = new THREE.Group();
    sg.name = 'CampamentoTopografos';
    sg.position.set(cx, gy, cz);
    group.add(sg);
    exclusionZones.push({ x: cx, z: cz, r: 19 });

    // Central stone campfire ring + charred logs + iron tripod + kettle + LIVE flame
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), stoneMat);
      st.position.set(Math.cos(a) * 0.94, 0.11, Math.sin(a) * 0.94);
      st.castShadow = true;
      sg.add(st);
    }
    const coals = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.74, 0.13, 12), emberMat);
    coals.position.y = 0.07;
    sg.add(coals);
    for (let l = 0; l < 3; l++) {
      const la = (l / 3) * Math.PI * 2 + 0.3;
      const cLog = new THREE.Mesh(makeCyl(0.065, 0.075, 1.05, 6, 0.4, 0.8), barkMat);
      cLog.rotation.set(Math.PI / 2 - 0.18, la, 0);
      cLog.position.set(Math.cos(la) * 0.18, 0.18, Math.sin(la) * 0.18);
      sg.add(cLog);
    }
    addAnimatedFlame(sg, 0, 0.24, 0, cx, cz, 0.56, 0.3, 1.4);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 2.45, 6), rustIronMat);
      pole.position.set(Math.cos(a) * 0.62, 1.08, Math.sin(a) * 0.62);
      pole.rotation.z = -Math.cos(a) * 0.42;
      pole.rotation.x = Math.sin(a) * 0.42;
      pole.castShadow = true;
      sg.add(pole);
    }
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.15, 5), rustIronMat);
    chain.position.y = 1.48;
    sg.add(chain);
    const kettle = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 10), rustIronMat);
    kettle.position.y = 0.88;
    kettle.castShadow = true;
    sg.add(kettle);
    // Log benches around fire
    for (const [lx, lz, lr] of [
      [-1.85, 1.15, -0.55],
      [1.85, -1.05, -0.62],
    ]) {
      const bench = new THREE.Mesh(makeCyl(0.18, 0.2, 1.85, 8, 0.7, 1.2), barkMat);
      bench.rotation.z = Math.PI / 2;
      bench.rotation.y = lr;
      bench.position.set(lx, 0.2, lz);
      bench.castShadow = true;
      sg.add(bench);
    }
    addLocalCircle(circles, cx, cz, 0, 0, 0, 1.0);

    // 3 full A-frame ridge tents with back canvas wall, tarp, bedrolls & guy-ropes
    const tents: ReadonlyArray<{ x: number; z: number; rotY: number }> = [
      { x: -6.8, z: -4.2, rotY: 0.72 },
      { x: 6.4, z: -3.5, rotY: -0.95 },
      { x: -5.4, z: 6.6, rotY: 2.35 },
    ];
    const backFlapGeo = makeGableGeo(3.25, 2.08, 0.05, 1.8, 1.4);
    for (const t of tents) {
      const tg = new THREE.Group();
      tg.position.set(t.x, 0, t.z);
      tg.rotation.y = t.rotY;

      // Ground tarp
      const tarp = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.04, 4.15), tarpMat);
      tarp.position.y = 0.02;
      tarp.receiveShadow = true;
      tg.add(tarp);

      // Vertical ridge poles + horizontal crossbar
      for (const pz of [-1.85, 1.85]) {
        const p = new THREE.Mesh(makeCyl(0.045, 0.055, 2.18, 7, 0.4, 1.2), barkMat);
        p.position.set(0, 1.09, pz);
        p.castShadow = true;
        tg.add(p);
      }
      const ridgeBar = new THREE.Mesh(makeCyl(0.042, 0.042, 3.95, 7, 0.4, 1.6), barkMat);
      ridgeBar.rotation.x = Math.PI / 2;
      ridgeBar.position.y = 2.1;
      tg.add(ridgeBar);

      // Sloped canvas walls
      for (const side of [-1, 1]) {
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 2.66), canvasMat);
        panel.position.set(side * 0.84, 1.04, 0);
        panel.rotation.order = 'YXZ';
        panel.rotation.y = Math.PI / 2;
        panel.rotation.x = -side * 0.65;
        panel.castShadow = true;
        panel.receiveShadow = true;
        tg.add(panel);
      }
      // Solid triangular rear canvas wall
      const backFlap = new THREE.Mesh(backFlapGeo, canvasMat);
      backFlap.position.set(0, 0.02, -1.88);
      backFlap.castShadow = true;
      tg.add(backFlap);

      // Tied-back front triangular entrance flaps
      for (const side of [-1, 1]) {
        const flap = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 2.1), canvasMat);
        flap.position.set(side * 1.15, 0.96, 1.88);
        flap.rotation.y = side * -0.42;
        flap.rotation.z = side * 0.3;
        tg.add(flap);
      }

      // Guy-ropes tied to hammered wooden ground stakes!
      for (const side of [-1, 1]) {
        for (const gz of [-1.8, 0, 1.8]) {
          const anchor = new THREE.Vector3(side * 1.6, 0.14, gz);
          const stakePos = new THREE.Vector3(side * 2.55, 0.08, gz);
          tg.add(makeRopeSpan(anchor, stakePos, 0.012, ropeMat));
          const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.02, 0.32, 5), darkWoodMat);
          stake.position.set(stakePos.x, 0.14, stakePos.z);
          stake.rotation.z = side * 0.25;
          tg.add(stake);
        }
      }
      // Front/rear ridge guy-ropes
      for (const gz of [-1, 1]) {
        tg.add(
          makeRopeSpan(
            new THREE.Vector3(0, 2.08, gz * 1.9),
            new THREE.Vector3(0, 0.08, gz * 3.15),
            0.013,
            ropeMat
          )
        );
      }

      // Rolled wool bedroll & wooden chest inside tent
      const matRoll = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 2.2), bedrollMat);
      matRoll.position.set(-0.35, 0.06, -0.35);
      tg.add(matRoll);
      const pillow = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.65, 8), canvasMat);
      pillow.rotation.z = Math.PI / 2;
      pillow.position.set(-0.35, 0.18, -1.22);
      tg.add(pillow);

      sg.add(tg);
      const c = Math.cos(t.rotY);
      const s = Math.sin(t.rotY);
      obbs.push({ x: cx + t.x - 1.3 * c, z: cz + t.z + 1.3 * s, halfW: 0.28, halfD: 1.85, rotY: t.rotY, kind: 'cabin' });
      obbs.push({ x: cx + t.x + 1.3 * c, z: cz + t.z - 1.3 * s, halfW: 0.28, halfD: 1.85, rotY: t.rotY, kind: 'cabin' });
    }

    // Wooden field cartography desk with DRAWN topographic map, scroll tube, compass & stool
    const desk = new THREE.Group();
    desk.position.set(5.4, 0, 4.8);
    desk.rotation.y = -0.6;
    const top = new THREE.Mesh(makeBox(2.2, 0.1, 1.15, 1.8, 1.0), plankMat);
    top.position.y = 0.88;
    top.castShadow = true;
    top.receiveShadow = true;
    desk.add(top);
    for (const sx of [-0.92, 0.92]) {
      for (const sz of [-0.46, 0.46]) {
        const leg = new THREE.Mesh(makeBox(0.1, 0.86, 0.1, 0.4, 0.8), darkWoodMat);
        leg.position.set(sx, 0.43, sz);
        desk.add(leg);
      }
    }
    const mapSheet = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.78), fieldMapMat);
    mapSheet.rotation.x = -Math.PI / 2;
    mapSheet.rotation.z = 0.06;
    mapSheet.position.set(-0.22, 0.94, 0.02);
    desk.add(mapSheet);
    // Brass compass & rolled scroll
    const compass = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.035, 12), brassMat);
    compass.position.set(0.68, 0.95, 0.22);
    desk.add(compass);
    const scroll = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.62, 8), canvasMat);
    scroll.rotation.z = Math.PI / 2;
    scroll.rotation.y = 0.28;
    scroll.position.set(0.62, 0.97, -0.26);
    desk.add(scroll);
    // Camp stool in front of desk
    const stoolTop = new THREE.Mesh(makeCyl(0.24, 0.24, 0.06, 10, 0.5, 0.5), plankMat);
    stoolTop.position.set(-0.1, 0.52, 0.95);
    desk.add(stoolTop);
    for (let i = 0; i < 3; i++) {
      const sa = (i / 3) * Math.PI * 2;
      const sl = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.54, 5), darkWoodMat);
      sl.position.set(-0.1 + Math.cos(sa) * 0.14, 0.26, 0.95 + Math.sin(sa) * 0.14);
      desk.add(sl);
    }
    sg.add(desk);
    obbs.push({ x: cx + 5.4, z: cz + 4.8, halfW: 1.15, halfD: 0.65, rotY: -0.6, kind: 'altar' });

    // Detailed brass survey theodolite + painted red/white range pole
    const tripod = new THREE.Group();
    tripod.position.set(1.2, 0, -5.8);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(makeCyl(0.026, 0.034, 1.78, 6, 0.4, 1.0), darkWoodMat);
      leg.position.set(Math.cos(a) * 0.36, 0.82, Math.sin(a) * 0.36);
      leg.rotation.z = -Math.cos(a) * 0.24;
      leg.rotation.x = Math.sin(a) * 0.24;
      leg.castShadow = true;
      tripod.add(leg);
    }
    const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.08, 12), brassMat);
    basePlate.position.y = 1.56;
    tripod.add(basePlate);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.095, 0.62, 12), brassMat);
    scope.rotation.x = Math.PI / 2;
    scope.position.y = 1.72;
    tripod.add(scope);
    const lensHood = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.12, 12), rustIronMat);
    lensHood.rotation.x = Math.PI / 2;
    lensHood.position.set(0, 1.72, -0.34);
    tripod.add(lensHood);
    sg.add(tripod);

    // Striped survey range pole beside theodolite
    for (let seg = 0; seg < 5; seg++) {
      const rSeg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.024, 0.45, 6),
        seg % 2 === 0 ? rangePoleRedMat : rangePoleWhiteMat
      );
      rSeg.position.set(2.45, 0.22 + seg * 0.45, -6.1);
      sg.add(rSeg);
    }

    buildBarrel(7.6, 0, 2.0, sg);
    buildBarrel(8.3, 0, 1.4, sg);
    buildCrate(3.4, 0, -5.2, 0.4, 1.0, sg);
    buildCrate(4.3, 0, -5.6, -0.2, 0.85, sg);
    buildFirewoodRack(-2.8, 0, -6.4, 0.35, sg);

    // --- Hyperreal Expedition Upgrades for Campamento de los Topógrafos ---
    buildRadioMast(sg, 8.8, 0, -8.2, matSet, makeBox, makeRopeSpan);
    addLocalCircle(circles, cx, cz, 0, 8.8, -8.2, 1.15);

    // Large canvas command pavilion sheltering the field desk & supply crates
    const pavG = new THREE.Group();
    pavG.position.set(5.4, 0, 4.8);
    pavG.rotation.y = -0.6;
    for (const sx of [-2.45, 2.45]) {
      for (const sz of [-1.85, 1.85]) {
        const pp = new THREE.Mesh(makeCyl(0.06, 0.07, 2.75, 6, 0.4, 1.4), barkMat);
        pp.position.set(sx, 1.37, sz);
        pp.castShadow = true;
        pavG.add(pp);
      }
    }
    const ridgeBeam = new THREE.Mesh(makeBox(5.85, 0.14, 0.14, 2.0, 0.3), darkWoodMat);
    ridgeBeam.position.set(0, 3.36, 0);
    ridgeBeam.castShadow = true;
    pavG.add(ridgeBeam);
    for (const side of [-1, 1]) {
      const slope = new THREE.Mesh(makeBox(5.8, 0.1, 2.55, 2.0, 1.2), canvasMat);
      slope.position.set(0, 2.98, side * 1.12);
      slope.rotation.x = side * 0.36;
      slope.castShadow = true;
      slope.receiveShadow = true;
      pavG.add(slope);
      const eave = new THREE.Mesh(makeBox(5.86, 0.11, 0.1, 2.0, 0.25), darkWoodMat);
      eave.position.set(0, 2.54, side * 2.3);
      pavG.add(eave);
    }
    for (const sx of [-2.45, 2.45]) {
      const king = new THREE.Mesh(makeCyl(0.055, 0.06, 0.68, 6, 0.3, 0.6), barkMat);
      king.position.set(sx, 3.04, 0);
      pavG.add(king);
      const tie = new THREE.Mesh(makeBox(0.11, 0.11, 3.9, 0.4, 1.4), darkWoodMat);
      tie.position.set(sx, 2.66, 0);
      pavG.add(tie);
    }
    buildHangingLantern(pavG, 0, 3.28, 0, 0.62, matSet);
    sg.add(pavG);

    // Wooden duckboard walkways connecting the 3 tents around campfire
    for (const [wx, wz, wr, wl] of [
      [-3.8, -2.4, 0.68, 3.8],
      [3.6, -1.9, -0.95, 3.8],
      [-3.0, 3.8, 2.35, 3.6],
    ]) {
      const duck = new THREE.Mesh(makeBox(1.1, 0.08, wl, 0.8, 1.8), plankMat);
      duck.position.set(wx, 0.05, wz);
      duck.rotation.y = wr;
      duck.receiveShadow = true;
      sg.add(duck);
    }

    // Supply depot pallet with stacked burlap sacks, noticeboard & chopping block
    buildHayAndChoppingBlock(sg, -1.2, 0, -7.8, matSet, makeBox, makeCyl);
    buildNoticeBoard(sg, -9.2, 0, -1.2, 1.25, matSet, makeBox, makeCyl);
    buildArcheryTarget(sg, 9.5, 0, -1.5, -1.65, matSet, makeBox, makeCyl);
    const pallet = new THREE.Mesh(makeBox(1.65, 0.14, 1.15, 1.2, 0.8), darkWoodMat);
    pallet.position.set(3.12, 0.07, 7.6);
    pallet.receiveShadow = true;
    sg.add(pallet);
    for (let s = 0; s < 4; s++) {
      const sk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 1), detailMats.sackMat);
      sk.scale.set(1.22, 0.64, 1.32);
      sk.position.set(2.78 + (s % 2) * 0.64, 0.28 + Math.floor(s / 2) * 0.3, 7.56 + (s === 3 ? 0.08 : 0));
      sk.rotation.y = s * 0.45;
      sk.castShadow = true;
      sg.add(sk);
    }

    const cl1 = buildLeadingLantern('survey_camp_l', cx + 1.8, gy, cz + 2.2, 2.7, 0.9, barkMat, rustIronMat, lanternGlassMat, haloTex, 1.8);
    const cl2 = buildLeadingLantern('survey_camp_entry', cx - 8.2, gy, cz + 1.2, 2.9, 0.2, barkMat, rustIronMat, lanternGlassMat, haloTex, 5.2);
    group.add(cl1.group, cl2.group);
    lanterns.push(cl1.node, cl2.node);
  }

  // =========================================================================
  // 4. FUERTE DE LA EMPALIZADA (Vertical bark logs, bracing rails, gatehouse)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.palisade_fort.x;
    const cz = WORLD_POI_COORDS.palisade_fort.z;
    const gy = getGroundHeight(cx, cz);
    const rng = createMulberry32(73319);
    const fg = new THREE.Group();
    fg.name = 'FuerteEmpalizada';
    fg.position.set(cx, gy, cz);
    group.add(fg);
    exclusionZones.push({ x: cx, z: cz, r: 24 });

    // Vertical BARK-textured sharpened log palisade ring (ZERO horizontal stripes!)
    const fortR = 14.5;
    const logCount = 62;
    for (let i = 0; i < logCount; i++) {
      const ang = (i / logCount) * Math.PI * 2;
      if (Math.abs(ang - Math.PI * 0.5) < 0.25) continue; // Wide eastern gate
      const lx = Math.sin(ang) * fortR;
      const lz = Math.cos(ang) * fortR;
      const h = 3.55 + (rng() - 0.5) * 0.65;
      const log = new THREE.Mesh(makeCyl(0.28, 0.34, h, 7, 1.2, 2.2), barkMat);
      log.position.set(lx, h * 0.5 - 0.25, lz);
      log.rotation.set((rng() - 0.5) * 0.04, rng() * Math.PI * 2, (rng() - 0.5) * 0.04);
      log.castShadow = true;
      log.receiveShadow = true;
      fg.add(log);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.68, 7), splitWoodMat);
      tip.position.set(lx, h - 0.25 + 0.34, lz);
      fg.add(tip);
      if (i % 3 === 0) {
        addLocalCircle(circles, cx, cz, 0, lx, lz, 0.95);
      }
    }

    // Horizontal interior bracing rails binding logs together
    const railSegs = 24;
    for (let r = 0; r < railSegs; r++) {
      const a0 = (r / railSegs) * Math.PI * 2;
      const a1 = ((r + 1) / railSegs) * Math.PI * 2;
      const midA = (a0 + a1) * 0.5;
      if (Math.abs(midA - Math.PI * 0.5) < 0.3) continue;
      const innerR = fortR - 0.34;
      for (const ry of [1.1, 2.45]) {
        const rail = makeRopeSpan(
          new THREE.Vector3(Math.sin(a0) * innerR, ry, Math.cos(a0) * innerR),
          new THREE.Vector3(Math.sin(a1) * innerR, ry, Math.cos(a1) * innerR),
          0.095,
          plankMat
        );
        fg.add(rail);
      }
    }

    // Dual-post timber gatehouse with cross-braced overhead watch platform & AJAR double gates!
    for (const side of [-1, 1]) {
      for (const ox of [-0.65, 0.65]) {
        const gp = new THREE.Mesh(makeCyl(0.28, 0.34, 5.8, 8, 0.9, 2.2), barkMat);
        gp.position.set(fortR + ox, 2.75, side * 3.85);
        gp.castShadow = true;
        fg.add(gp);
      }
      // Diagonal bracing strut
      const brace = makeRopeSpan(
        new THREE.Vector3(fortR, 3.6, side * 3.8),
        new THREE.Vector3(fortR, 4.9, side * 2.2),
        0.11,
        darkWoodMat
      );
      fg.add(brace);

      // Heavy plank gate door swung ajar inward
      const gatePivot = new THREE.Group();
      gatePivot.position.set(fortR, 0.05, side * 3.4);
      gatePivot.rotation.y = side * 0.72;
      const leaf = new THREE.Mesh(makeBox(0.22, 3.6, 3.25, 0.6, 1.6), darkWoodMat);
      leaf.position.set(-1.35, 1.8, -side * 1.15);
      leaf.rotation.y = side * 0.7;
      leaf.castShadow = true;
      gatePivot.add(leaf);
      fg.add(gatePivot);
    }
    // Overhead watch deck + timber rail spanning gatehouse
    const watchDeck = new THREE.Mesh(makeBox(2.4, 0.28, 8.9, 2.0, 2.2), plankMat);
    watchDeck.position.set(fortR, 4.95, 0);
    watchDeck.castShadow = true;
    fg.add(watchDeck);
    for (const sx of [-1.08, 1.08]) {
      const rail = new THREE.Mesh(makeBox(0.12, 0.92, 8.7, 0.5, 0.8), darkWoodMat);
      rail.position.set(fortR + sx, 5.55, 0);
      fg.add(rail);
    }

    // Raised wooden sentry walkway inside western curve with railings & real stair treads!
    const deck = new THREE.Mesh(makeBox(2.6, 0.22, 10.6, 2.0, 2.2), plankMat);
    deck.position.set(-11.2, 2.1, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    fg.add(deck);
    // Front railing + balusters
    for (const pz of [-4.8, -2.4, 0, 2.4, 4.8]) {
      const leg = new THREE.Mesh(makeCyl(0.13, 0.15, 2.2, 7, 0.6, 1.4), barkMat);
      leg.position.set(-10.1, 1.0, pz);
      fg.add(leg);
      const bal = new THREE.Mesh(makeCyl(0.055, 0.06, 1.02, 6, 0.4, 0.9), barkMat);
      bal.position.set(-10.0, 2.7, pz);
      fg.add(bal);
    }
    const topRail = new THREE.Mesh(makeBox(0.12, 0.12, 10.2, 0.5, 2.2), darkWoodMat);
    topRail.position.set(-10.0, 3.18, 0);
    fg.add(topRail);

    // Real stair treads up to sentry platform
    for (let st = 0; st < 8; st++) {
      const tread = new THREE.Mesh(makeBox(2.05, 0.12, 0.62, 1.6, 0.5), plankMat);
      tread.position.set(-10.8, 0.28 + st * 0.26, 9.6 - st * 0.62);
      tread.receiveShadow = true;
      fg.add(tread);
    }
    decks.push({
      id: 'fort_sentry_deck',
      cx: cx - 11.2,
      cz,
      rotY: 0,
      halfLen: 5.3,
      halfWid: 1.3,
      yStart: gy + 2.21,
      yEnd: gy + 2.21,
      surface: 'wood',
      isRamp: false,
      stepUpLimit: 0.7,
    });
    decks.push({
      id: 'fort_sentry_ramp',
      cx: cx - 10.8,
      cz: cz + 7.5,
      rotY: 0,
      halfLen: 2.8,
      halfWid: 1.05,
      yStart: gy + 2.21,
      yEnd: gy + 0.08,
      surface: 'wood',
      isRamp: true,
      stepUpLimit: 1.2,
    });

    // Central enterable gabled guardhouse shack + window + weapon rack + workbench
    const gh = new THREE.Group();
    gh.position.set(-1.5, 0, -2.0);
    const floor = new THREE.Mesh(makeBox(6.4, 0.25, 5.2, 2.2, 1.8), plankMat);
    floor.position.y = 0.12;
    floor.receiveShadow = true;
    gh.add(floor);
    // Furnish the guardhouse interior cleanly (rug, cot, hanging lantern, shelves!)
    buildHangingLantern(gh, 0, 3.02, 0.4, 0.68, matSet);
    const ghRug = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.7), detailMats.rugMat);
    ghRug.rotation.x = -Math.PI / 2;
    ghRug.position.set(0.2, 0.26, 0.35);
    gh.add(ghRug);
    const cotFrame = new THREE.Mesh(makeBox(1.15, 0.26, 1.95, 1.0, 1.6), darkWoodMat);
    cotFrame.position.set(-2.2, 0.38, 0.8);
    gh.add(cotFrame);
    const cotQuilt = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.16, 1.48), detailMats.quiltMat);
    cotQuilt.position.set(-2.2, 0.56, 0.98);
    gh.add(cotQuilt);
    const ghJug = new THREE.Mesh(makeCyl(0.06, 0.09, 0.25, 8, 0.3, 0.3), detailMats.ceramicMat);
    ghJug.position.set(-1.6, 1.12, -1.9);
    gh.add(ghJug);
    const bWall = new THREE.Mesh(makeBox(6.2, 3.0, 0.3, 2.1, 1.45), darkWoodMat);
    bWall.position.set(0, 1.62, -2.45);
    bWall.castShadow = true;
    gh.add(bWall);
    const lWall = new THREE.Mesh(makeBox(0.3, 3.0, 5.0, 2.1, 1.45), darkWoodMat);
    lWall.position.set(-3.0, 1.62, 0);
    lWall.castShadow = true;
    gh.add(lWall);
    const rWall = new THREE.Mesh(makeBox(0.3, 3.0, 5.0, 2.1, 1.45), darkWoodMat);
    rWall.position.set(3.0, 1.62, 0);
    rWall.castShadow = true;
    gh.add(rWall);
    for (const side of [-1, 1]) {
      const fw = new THREE.Mesh(makeBox(2.15, 3.0, 0.3, 2.0, 1.45), plankMat);
      fw.position.set(side * 2.05, 1.62, 2.45);
      fw.castShadow = true;
      gh.add(fw);
    }
    const gLintel = new THREE.Mesh(makeBox(1.9, 0.65, 0.36, 1.4, 0.6), darkWoodMat);
    gLintel.position.set(0, 2.8, 2.45);
    gh.add(gLintel);
    // Corner posts + framed window + gables + pitched roof
    for (const sx of [-3.06, 3.06]) {
      for (const sz of [-2.52, 2.52]) {
        const cp = new THREE.Mesh(makeCyl(0.13, 0.15, 3.12, 7, 0.6, 1.5), barkMat);
        cp.position.set(sx, 1.62, sz);
        gh.add(cp);
      }
    }
    buildWindow(gh, 3.16, 1.85, 0, Math.PI / 2, 0.92, 0.85, false);
    const ghGable = makeGableGeo(5.1, 1.5, 0.3, 2.0, 1.4);
    for (const side of [-1, 1]) {
      const gg = new THREE.Mesh(ghGable, darkWoodMat);
      gg.rotation.y = Math.PI / 2;
      gg.position.set(side * 3.0, 3.1, 0);
      gh.add(gg);
    }
    const ghSlope = Math.hypot(2.95, 1.5);
    const ghAng = Math.atan2(1.5, 2.95);
    for (const side of [-1, 1]) {
      const rf = new THREE.Mesh(makeBox(7.1, 0.18, ghSlope, 2.2, 1.5), shingleMat);
      rf.position.set(0, 3.88, side * 1.45);
      rf.rotation.x = side * ghAng;
      rf.castShadow = true;
      gh.add(rf);
    }
    // Interior workbench & weapon rack leaning beside doorway
    const bench = new THREE.Mesh(makeBox(2.2, 0.1, 0.72, 1.6, 0.6), plankMat);
    bench.position.set(-1.3, 0.95, -1.9);
    gh.add(bench);
    for (const bx of [-2.2, -0.4]) {
      const bLeg = new THREE.Mesh(makeBox(0.12, 0.88, 0.64, 0.4, 0.8), darkWoodMat);
      bLeg.position.set(bx, 0.5, -1.9);
      gh.add(bLeg);
    }
    for (let sp = 0; sp < 3; sp++) {
      const spear = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 2.2, 5), barkMat);
      spear.position.set(1.8 + sp * 0.28, 1.15, -2.18);
      spear.rotation.x = 0.14;
      gh.add(spear);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.2, 5), rustIronMat);
      tip.position.set(1.8 + sp * 0.28, 2.26, -2.02);
      gh.add(tip);
    }
    fg.add(gh);

    addLocalObb(obbs, cx, cz, 0, -1.5, -4.45, 3.2, 0.22);
    addLocalObb(obbs, cx, cz, 0, -4.5, -2.0, 0.22, 2.6);
    addLocalObb(obbs, cx, cz, 0, 1.5, -2.0, 0.22, 2.6);

    buildCrate(4.8, 0, -5.2, 0.3, 1.0, fg);
    buildBarrel(5.6, 0, -4.2, fg);
    buildBarrel(6.3, 0, -4.5, fg);
    buildFirewoodRack(5.2, 0, 5.2, -0.65, fg);

    // --- Hyperreal Garrison Upgrades for Fuerte de la Empalizada ---
    // Twin covered timber watchtowers flanking eastern gate & northwest perimeter
    buildWatchtower(fg, 8.6, 0, -8.8, -0.78, 3.4, matSet, makeBox, makeCyl, makeRopeSpan);
    addLocalObb(obbs, cx, cz, 0, 8.6, -8.8, 1.75, 1.75, -0.78);
    buildWatchtower(fg, 8.2, 0, 9.2, -2.35, 3.4, matSet, makeBox, makeCyl, makeRopeSpan);
    addLocalObb(obbs, cx, cz, 0, 8.2, 9.2, 1.75, 1.75, -2.35);

    // Covered military smithy / armory forge awning
    buildSmithyAwning(fg, -6.2, 0, -8.8, 0.38, cx - 6.2, cz - 8.8, matSet, makeBox, makeCyl, addAnimatedFlame);

    // Central courtyard rally campfire + live flame + radial log benches
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), stoneMat);
      st.position.set(4.2 + Math.cos(a) * 0.96, 0.11, -0.2 + Math.sin(a) * 0.96);
      fg.add(st);
    }
    const fCoals = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.76, 0.14, 12), emberMat);
    fCoals.position.set(4.2, 0.08, -0.2);
    fg.add(fCoals);
    addAnimatedFlame(fg, 4.2, 0.24, -0.2, cx + 4.2, cz - 0.2, 0.62, 0.34, 0.7);
    for (let b = 0; b < 3; b++) {
      const ba = (b / 3) * Math.PI * 2 + 0.3;
      const lb = new THREE.Mesh(makeCyl(0.18, 0.2, 1.9, 8, 0.7, 1.2), barkMat);
      lb.rotation.z = Math.PI / 2;
      lb.rotation.y = -ba;
      lb.position.set(4.2 + Math.cos(ba) * 2.15, 0.2, -0.2 + Math.sin(ba) * 2.15);
      fg.add(lb);
    }

    // Supply wagon, archery targets, noticeboard, hay bales & tall banner flagpole
    buildWoodenWagon(fg, -4.2, 0, 8.2, 0.55, matSet, makeBox, makeCyl);
    addLocalObb(obbs, cx, cz, 0, -4.2, 8.2, 1.05, 1.75, 0.55);
    buildArcheryTarget(fg, -1.8, 0, -10.8, 0.05, matSet, makeBox, makeCyl);
    buildArcheryTarget(fg, 1.2, 0, -11.0, -0.1, matSet, makeBox, makeCyl);
    buildHayAndChoppingBlock(fg, 1.8, 0, 7.6, matSet, makeBox, makeCyl);
    buildNoticeBoard(fg, 10.2, 0, 4.2, -1.9, matSet, makeBox, makeCyl);

    // Tall timber garrison flagpole with torn crimson banner
    const fPole = new THREE.Mesh(makeCyl(0.08, 0.13, 8.2, 8, 0.5, 2.4), barkMat);
    fPole.position.set(6.8, 4.1, 3.8);
    fPole.castShadow = true;
    fg.add(fPole);
    const fBanner = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 3.2), bannerMat);
    fBanner.position.set(7.6, 6.45, 3.8);
    fBanner.rotation.z = -0.15;
    fg.add(fBanner);
    buildHangingLantern(fg, fortR, 4.82, 0, 0.48, matSet);

    const fl1 = buildLeadingLantern('fort_gate_l', cx + fortR + 1.8, gy, cz + 4.4, 3.2, 2.8, barkMat, rustIronMat, lanternGlassMat, haloTex, 0.9);
    const fl2 = buildLeadingLantern('fort_yard', cx + 3.2, gy, cz + 2.2, 2.9, -1.2, barkMat, rustIronMat, lanternGlassMat, haloTex, 3.7);
    group.add(fl1.group, fl2.group);
    lanterns.push(fl1.node, fl2.node);
  }

  // =========================================================================
  // 5. CASERÍO DE LAS BRUMAS (Gabled stilt-shacks, X-bracing, rope railings, hollow rowboat)
  // =========================================================================
  {
    const cx = WORLD_POI_COORDS.marsh_hamlet.x;
    const cz = WORLD_POI_COORDS.marsh_hamlet.z;
    const gy = getGroundHeight(cx, cz);
    const mg = new THREE.Group();
    mg.name = 'CaserioDeLasBrumas';
    mg.position.set(cx, gy, cz);
    group.add(mg);
    exclusionZones.push({ x: cx, z: cz, r: 22 });

    const deckH = 1.05;
    const mainWalk = new THREE.Mesh(makeBox(18.5, 0.2, 2.8, 2.2, 1.8), plankMat);
    mainWalk.position.set(0, deckH, 0);
    mainWalk.castShadow = true;
    mainWalk.receiveShadow = true;
    mg.add(mainWalk);

    // Piling pairs with cross-bracing X-struts & rope stanchion railings!
    for (let px = -8; px <= 8; px += 4) {
      for (const pz of [-1.22, 1.22]) {
        const pile = new THREE.Mesh(makeCyl(0.14, 0.16, deckH + 1.9, 7, 0.6, 1.6), barkMat);
        pile.position.set(px, deckH * 0.5 - 0.15, pz);
        pile.castShadow = true;
        mg.add(pile);
      }
      // X-brace between piling pair
      mg.add(
        makeRopeSpan(new THREE.Vector3(px, 0.05, -1.15), new THREE.Vector3(px, deckH - 0.1, 1.15), 0.055, darkWoodMat)
      );
      mg.add(
        makeRopeSpan(new THREE.Vector3(px, 0.05, 1.15), new THREE.Vector3(px, deckH - 0.1, -1.15), 0.055, darkWoodMat)
      );
      // Rope rails spanning between posts (leave spurs open at -5.8, 0, +5.8)
      if (px < 8) {
        for (const pz of [-1.22, 1.22]) {
          const skipNorth = pz < 0 && (px === -4 || px === 4);
          const skipSouth = pz > 0 && px === 0;
          if (!skipNorth && !skipSouth) {
            mg.add(
              makeRopeSpan(new THREE.Vector3(px, deckH + 0.85, pz), new THREE.Vector3(px + 4, deckH + 0.85, pz), 0.025, ropeMat)
            );
          }
        }
      }
    }

    decks.push({
      id: 'marsh_hamlet_walk',
      cx,
      cz,
      rotY: 0,
      halfLen: 9.25,
      halfWid: 1.4,
      yStart: gy + deckH + 0.1,
      yEnd: gy + deckH + 0.1,
      surface: 'wood',
      isRamp: false,
      stepUpLimit: 0.7,
    });
    for (const side of [-1, 1]) {
      const ramp = new THREE.Mesh(makeBox(3.4, 0.16, 2.6, 1.8, 1.6), plankMat);
      ramp.position.set(side * 10.6, deckH * 0.5, 0);
      ramp.rotation.z = side * -0.32;
      ramp.receiveShadow = true;
      mg.add(ramp);
      decks.push({
        id: `marsh_hamlet_ramp_${side > 0 ? 'e' : 'w'}`,
        cx: cx + side * 10.6,
        cz,
        rotY: Math.PI / 2,
        halfLen: 1.7,
        halfWid: 1.35,
        yStart: side > 0 ? gy + 0.05 : gy + deckH + 0.1,
        yEnd: side > 0 ? gy + deckH + 0.1 : gy + 0.05,
        surface: 'wood',
        isRamp: true,
        stepUpLimit: 1.0,
      });
    }

    // 3 weathered gabled stilt-shacks with shuttered windows & corner posts
    const shacks: ReadonlyArray<{ x: number; z: number; rotY: number }> = [
      { x: -5.8, z: -5.4, rotY: 0 },
      { x: 5.8, z: -5.2, rotY: 0 },
      { x: 0.0, z: 5.8, rotY: Math.PI },
    ];
    const shackGable = makeGableGeo(4.1, 1.25, 0.24, 3.6, 2.7);
    for (const sh of shacks) {
      const sg = new THREE.Group();
      sg.position.set(sh.x, 0, sh.z);
      sg.rotation.y = sh.rotY;

      for (const sx of [-2.2, 2.2]) {
        for (const sz of [-1.8, 1.8]) {
          const st = new THREE.Mesh(makeCyl(0.14, 0.17, deckH + 1.0, 7, 0.6, 1.5), barkMat);
          st.position.set(sx, deckH * 0.5 - 0.4, sz);
          sg.add(st);
        }
        // X-brace under each shack flank
        sg.add(
          makeRopeSpan(new THREE.Vector3(sx, 0.05, -1.75), new THREE.Vector3(sx, deckH - 0.05, 1.75), 0.05, darkWoodMat)
        );
      }

      const sf = new THREE.Mesh(makeBox(5.0, 0.18, 4.4, 2.0, 1.6), plankMat);
      sf.position.y = deckH;
      sf.castShadow = true;
      sf.receiveShadow = true;
      sg.add(sf);
      const spur = new THREE.Mesh(makeBox(2.2, 0.18, 2.6, 1.6, 1.6), plankMat);
      spur.position.set(0, deckH, 3.3);
      spur.receiveShadow = true;
      sg.add(spur);

      const bW = new THREE.Mesh(makeBox(4.8, 2.65, 0.24, 3.6, 2.7), darkWoodMat);
      bW.position.set(0, deckH + 1.4, -2.0);
      bW.castShadow = true;
      sg.add(bW);
      for (const side of [-1, 1]) {
        const sW = new THREE.Mesh(makeBox(0.24, 2.65, 4.0, 3.6, 2.7), darkWoodMat);
        sW.position.set(side * 2.3, deckH + 1.4, 0);
        sW.castShadow = true;
        sg.add(sW);
        const fW = new THREE.Mesh(makeBox(1.55, 2.65, 0.24, 3.6, 2.7), plankMat);
        fW.position.set(side * 1.65, deckH + 1.4, 2.0);
        sg.add(fW);

        // Corner bark posts
        for (const sz of [-2.05, 2.05]) {
          const cp = new THREE.Mesh(makeCyl(0.11, 0.125, 2.75, 6, 0.5, 1.3), barkMat);
          cp.position.set(side * 2.35, deckH + 1.4, sz);
          sg.add(cp);
        }

        // Solid gable triangle wall sealing shack attic!
        const gg = new THREE.Mesh(shackGable, darkWoodMat);
        gg.rotation.y = Math.PI / 2;
        gg.position.set(side * 2.3, deckH + 2.7, 0);
        sg.add(gg);
      }
      buildWindow(sg, 2.43, deckH + 1.65, 0, Math.PI / 2, 0.84, 0.78, true);
      buildWindow(sg, -2.43, deckH + 1.65, 0, -Math.PI / 2, 0.84, 0.78, true);

      const lint = new THREE.Mesh(makeBox(1.78, 0.58, 0.3, 1.4, 0.5), darkWoodMat);
      lint.position.set(0, deckH + 2.46, 2.0);
      sg.add(lint);

      // Pitched shingle roof matched tightly to gable slope
      const sSlope = Math.hypot(2.45, 1.25);
      const sAng = Math.atan2(1.25, 2.45);
      for (const side of [-1, 1]) {
        const rf = new THREE.Mesh(makeBox(5.6, 0.15, sSlope, 2.0, 1.4), shingleMat);
        rf.position.set(0, deckH + 3.35, side * 1.18);
        rf.rotation.x = side * sAng;
        rf.castShadow = true;
        sg.add(rf);
      }

      // Covered porch overhang + patched corrugated lean-to shed + woodstove + furnished interior!
      buildPorchOverhang(sg, 2.4, 1.4, 2.0, deckH, deckH + 2.48, matSet, makeBox, makeCyl);
      const leanRoof = new THREE.Mesh(makeBox(1.5, 0.08, 3.4, 1.2, 1.8), detailMats.corrugatedMat);
      leanRoof.position.set(3.05, deckH + 1.95, 0);
      leanRoof.rotation.z = -0.28;
      leanRoof.castShadow = true;
      sg.add(leanRoof);
      // Exposed woodstove chimney pipe piercing shack roof
      const stove = new THREE.Mesh(makeCyl(0.28, 0.3, 0.62, 10, 0.6, 0.6), rustIronMat);
      stove.position.set(1.55, deckH + 0.42, -1.25);
      sg.add(stove);
      const pipe = new THREE.Mesh(makeCyl(0.085, 0.085, 4.1, 8, 0.4, 1.6), rustIronMat);
      pipe.position.set(1.55, deckH + 2.55, -1.25);
      sg.add(pipe);
      // Shack interior rug, bunk cot, hanging lantern & crate table
      buildHangingLantern(sg, 0, deckH + 2.65, 0.1, 0.62, matSet);
      const sRug = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.45), detailMats.rugMat);
      sRug.rotation.x = -Math.PI / 2;
      sRug.position.set(0, deckH + 0.11, 0.25);
      sg.add(sRug);
      const bunk = new THREE.Mesh(makeBox(1.02, 0.26, 1.85, 0.9, 1.4), darkWoodMat);
      bunk.position.set(-1.55, deckH + 0.32, -0.8);
      sg.add(bunk);
      const bunkQ = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.16, 1.38), detailMats.quiltMat);
      bunkQ.position.set(-1.55, deckH + 0.49, -0.62);
      sg.add(bunkQ);
      const sTbl = new THREE.Mesh(makeBox(0.95, 0.65, 0.68, 0.9, 0.6), plankMat);
      sTbl.position.set(1.25, deckH + 0.42, 0.4);
      sg.add(sTbl);
      const sBottle = new THREE.Mesh(makeCyl(0.045, 0.075, 0.24, 7, 0.3, 0.3), detailMats.ceramicMat);
      sBottle.position.set(1.25, deckH + 0.87, 0.4);
      sg.add(sBottle);

      mg.add(sg);
    }

    // Sculpted HOLLOW wooden rowboat (multi-panel hull, gunwales, thwart benches & oars!)
    const boat = new THREE.Group();
    boat.position.set(-7.5, 0.14, 6.4);
    boat.rotation.set(0.04, 0.42, 0.1);
    // Flat tapered hull bottom
    const bBottom = new THREE.Mesh(makeBox(1.18, 0.08, 3.65, 1.2, 2.0), darkWoodMat);
    bBottom.position.y = 0.05;
    bBottom.receiveShadow = true;
    boat.add(bBottom);
    // Flared planked sides
    for (const side of [-1, 1]) {
      const hullSide = new THREE.Mesh(makeBox(0.08, 0.48, 3.9, 2.0, 0.6), plankMat);
      hullSide.position.set(side * 0.66, 0.28, 0);
      hullSide.rotation.z = side * -0.26;
      hullSide.castShadow = true;
      boat.add(hullSide);
      // Curved bow nose meeting smoothly
      const bow = new THREE.Mesh(makeBox(0.08, 0.5, 0.88, 0.8, 0.6), plankMat);
      bow.position.set(side * 0.36, 0.32, 2.15);
      bow.rotation.y = side * -0.68;
      boat.add(bow);
    }
    const transom = new THREE.Mesh(makeBox(1.38, 0.5, 0.09, 1.2, 0.6), darkWoodMat);
    transom.position.set(0, 0.28, -1.94);
    boat.add(transom);
    // Thwart benches inside hull
    for (const bz of [-0.9, 0.35]) {
      const seat = new THREE.Mesh(makeBox(1.32, 0.06, 0.32, 1.2, 0.4), plankMat);
      seat.position.set(0, 0.36, bz);
      boat.add(seat);
    }
    // Resting wooden oar inside boat
    const oar = new THREE.Mesh(makeCyl(0.025, 0.028, 2.5, 6, 0.3, 1.2), splitWoodMat);
    oar.rotation.x = Math.PI / 2 - 0.06;
    oar.rotation.z = 0.14;
    oar.position.set(0.28, 0.39, -0.15);
    boat.add(oar);
    const blade = new THREE.Mesh(makeBox(0.18, 0.03, 0.55, 0.4, 0.6), plankMat);
    blade.position.set(0.12, 0.32, -1.32);
    blade.rotation.y = 0.14;
    boat.add(blade);
    mg.add(boat);
    addLocalCircle(circles, cx, cz, 0, -7.5, 6.4, 1.5);

    // Drying rack with DRAPED translucent fishing net + coiled hemp rope + anchor
    for (const sx of [-1.85, 1.85]) {
      const rp = new THREE.Mesh(makeCyl(0.06, 0.08, 2.25, 6, 0.5, 1.2), barkMat);
      rp.position.set(7.8 + sx, 1.12, 5.4);
      rp.castShadow = true;
      mg.add(rp);
    }
    const cross = new THREE.Mesh(makeCyl(0.048, 0.048, 4.1, 6, 0.5, 1.6), barkMat);
    cross.rotation.z = Math.PI / 2;
    cross.position.set(7.8, 2.04, 5.4);
    mg.add(cross);
    const drapedNet = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.42), netMat);
    drapedNet.position.set(7.8, 1.33, 5.48);
    drapedNet.rotation.x = 0.09;
    mg.add(drapedNet);

    // Coiled rope & rusted anchor resting on main boardwalk
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.065, 6, 14), ropeMat);
    coil.rotation.x = Math.PI / 2;
    coil.position.set(-4.2, deckH + 0.14, 0.72);
    mg.add(coil);
    const anchorStem = new THREE.Mesh(makeBox(0.08, 0.85, 0.08, 0.3, 0.8), rustIronMat);
    anchorStem.rotation.x = Math.PI / 2 - 0.1;
    anchorStem.position.set(4.5, deckH + 0.16, 0.85);
    mg.add(anchorStem);
    const anchorFluke = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 5, 10, Math.PI), rustIronMat);
    anchorFluke.rotation.x = Math.PI / 2;
    anchorFluke.position.set(4.5, deckH + 0.14, 1.15);
    mg.add(anchorFluke);

    buildBarrel(-8.2, deckH + 0.1, -0.78, mg);
    buildCrate(7.2, deckH + 0.1, -0.75, 0.2, 0.78, mg);

    // Dockside jib crane, wooden slat fish-traps, mooring bollards, noticeboard & second sunken skiff!
    buildDockCrane(mg, -6.2, deckH + 0.1, 1.1, 0.35, matSet, makeBox, makeCyl, makeRopeSpan);
    buildFishTrapsAndRack(mg, 3.6, deckH + 0.1, -0.62, 0.15, matSet, makeBox, makeCyl);
    buildFishTrapsAndRack(mg, -3.2, 0.05, 5.2, 1.1, matSet, makeBox, makeCyl);
    buildNoticeBoard(mg, -9.8, 0, -2.5, 0.35, matSet, makeBox, makeCyl);
    buildHayAndChoppingBlock(mg, 10.6, 0, -3.8, matSet, makeBox, makeCyl);

    // Second rotting half-sunken skiff tilted along eastern shore
    const skiff2 = boat.clone();
    skiff2.position.set(8.8, -0.05, 8.6);
    skiff2.rotation.set(-0.08, -1.12, -0.19);
    mg.add(skiff2);

    const ml1 = buildLeadingLantern('marsh_walk_w', cx - 8.6, gy + deckH, cz - 1.2, 2.5, 0.4, barkMat, rustIronMat, lanternGlassMat, haloTex, 2.2);
    const ml2 = buildLeadingLantern('marsh_walk_e', cx + 8.6, gy + deckH, cz + 1.2, 2.5, Math.PI - 0.4, barkMat, rustIronMat, lanternGlassMat, haloTex, 4.8);
    group.add(ml1.group, ml2.group);
    lanterns.push(ml1.node, ml2.node);
  }

  return {
    group,
    circles,
    obbs,
    decks,
    lanterns,
    flames,
    skipBatchObjects,
    exclusionZones,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
