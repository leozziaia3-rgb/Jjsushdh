import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { MaterialBank } from './models';
import { LANDMARK_POSITIONS, createRng, groundHeightAt } from './physics';
import {
  createMausoleumPlaqueTexture,
  createRealisticFlame,
  type RealisticFlameHandle,
} from './vfx';
import { applyWeatherSurfaceUniforms, type WeatherSurfaceUniforms } from './atmosphere/surfaceWetness';

export interface CemeteryBundle {
  group: THREE.Group;
  flames: Array<{ handle: RealisticFlameHandle; phase: number; light?: THREE.PointLight; baseIntensity?: number }>;
  dispose: () => void;
}

/**
 * Helper to create a beveled rounded-arch Victorian headstone shape.
 */
function makeVictorianArchGeo(w: number, h: number, depth: number): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const shoulder = h * 0.62;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(hw, shoulder);
  s.quadraticCurveTo(hw * 0.92, shoulder + h * 0.14, hw * 0.62, shoulder + h * 0.16);
  s.absarc(0, shoulder + h * 0.16, hw * 0.62, 0, Math.PI, false);
  s.quadraticCurveTo(-hw * 0.92, shoulder + h * 0.14, -hw, shoulder);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to create a Gothic pointed-arch tablet silhouette.
 */
function makeGothicPointedGeo(w: number, h: number, depth: number): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const shoulder = h * 0.56;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(hw, shoulder);
  s.quadraticCurveTo(hw * 0.88, h * 0.82, 0, h);
  s.quadraticCurveTo(-hw * 0.88, h * 0.82, -hw, shoulder);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.018,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Carved stone funerary urn turned via LatheGeometry.
 */
function buildStoneUrn(mat: THREE.Material): THREE.Mesh {
  const pts = [
    new THREE.Vector2(0.002, 0),
    new THREE.Vector2(0.14, 0),
    new THREE.Vector2(0.13, 0.06),
    new THREE.Vector2(0.06, 0.14),
    new THREE.Vector2(0.11, 0.24),
    new THREE.Vector2(0.21, 0.36),
    new THREE.Vector2(0.22, 0.44),
    new THREE.Vector2(0.17, 0.48),
    new THREE.Vector2(0.19, 0.53),
    new THREE.Vector2(0.002, 0.53),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Gnarled dead cemetery oak/willow silhouette framing the Gothic skyline.
 */
function buildDeadTree(
  barkMat: THREE.Material,
  seed: number,
  heightScale = 1.0
): THREE.Group {
  const rng = createRng(seed);
  const g = new THREE.Group();

  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.15, 0),
    new THREE.Vector3((rng() - 0.5) * 0.45, 1.4, (rng() - 0.5) * 0.45),
    new THREE.Vector3((rng() - 0.5) * 0.85, 3.1, (rng() - 0.5) * 0.7),
    new THREE.Vector3((rng() - 0.5) * 0.9, 4.7, (rng() - 0.5) * 0.9),
  ]);
  const trunkGeo = new THREE.TubeGeometry(trunkCurve, 10, 0.32, 7, false);
  // Taper trunk upward organically
  const tp = trunkGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const t = Math.max(0, Math.min(1, y / 4.7));
    const c = trunkCurve.getPoint(t);
    const scale = 1.28 * (1 - t * 0.65);
    tp.setXYZ(i, c.x + (tp.getX(i) - c.x) * scale, y, c.z + (tp.getZ(i) - c.z) * scale);
  }
  trunkGeo.computeVertexNormals();
  const trunk = new THREE.Mesh(trunkGeo, barkMat);
  trunk.castShadow = true;
  g.add(trunk);

  // Flared surface roots gripping grave soil
  for (let r = 0; r < 4; r++) {
    const ang = (r / 4) * Math.PI * 2 + rng() * 0.6;
    const rc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(ang) * 0.25, 0.55, Math.sin(ang) * 0.25),
      new THREE.Vector3(Math.cos(ang) * 0.75, 0.16, Math.sin(ang) * 0.75),
      new THREE.Vector3(Math.cos(ang) * 1.35, -0.18, Math.sin(ang) * 1.35),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(rc, 6, 0.1, 5, false), barkMat));
  }

  // Main gnarled reaching bare limbs + secondary twigs
  for (let b = 0; b < 5; b++) {
    const ang = (b / 5) * Math.PI * 2 + rng() * 0.55;
    const startT = 0.55 + rng() * 0.42;
    const startPt = trunkCurve.getPoint(startT);
    const reach = 1.8 + rng() * 1.8;
    const midPt = new THREE.Vector3(
      startPt.x + Math.cos(ang) * reach * 0.55,
      startPt.y + 0.8 + rng() * 0.9,
      startPt.z + Math.sin(ang) * reach * 0.55
    );
    const endPt = new THREE.Vector3(
      startPt.x + Math.cos(ang + (rng() - 0.5) * 0.5) * reach,
      startPt.y + 1.5 + rng() * 1.6 - (b === 0 ? 0.8 : 0),
      startPt.z + Math.sin(ang + (rng() - 0.5) * 0.5) * reach
    );
    const bc = new THREE.CatmullRomCurve3([startPt, midPt, endPt]);
    const limbGeo = new THREE.TubeGeometry(bc, 8, 0.1, 6, false);
    const lp = limbGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < lp.count; i++) {
      const lx = lp.getX(i);
      const ly = lp.getY(i);
      const lz = lp.getZ(i);
      const t = Math.max(0, Math.min(1, (ly - startPt.y) / Math.max(0.2, endPt.y - startPt.y)));
      const cp = bc.getPoint(t);
      const s = 1 - t * 0.72;
      lp.setXYZ(i, cp.x + (lx - cp.x) * s, cp.y + (ly - cp.y) * s, cp.z + (lz - cp.z) * s);
    }
    limbGeo.computeVertexNormals();
    const limb = new THREE.Mesh(limbGeo, barkMat);
    limb.castShadow = true;
    g.add(limb);

    // Secondary clawing twig fork
    const twigEnd = new THREE.Vector3(
      midPt.x + Math.cos(ang + 0.65) * (0.9 + rng() * 0.8),
      midPt.y + 0.8 + rng() * 0.9,
      midPt.z + Math.sin(ang + 0.65) * (0.9 + rng() * 0.8)
    );
    const tc = new THREE.CatmullRomCurve3([midPt, twigEnd]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(tc, 4, 0.036, 5, false), barkMat));
  }

  g.scale.setScalar(heightScale);
  return g;
}

/**
 * Melting wax vigil candle cluster with real animated GLSL flame.
 */
function addVigilCandle(
  parent: THREE.Group,
  waxMat: THREE.Material,
  x: number,
  y: number,
  z: number,
  height: number,
  phase: number,
  flamesOut: CemeteryBundle['flames'],
  disposables: Array<{ dispose: () => void }>,
  withLight = false
): void {
  const cGeo = new THREE.CylinderGeometry(0.032, 0.038, height, 8);
  const candle = new THREE.Mesh(cGeo, waxMat);
  candle.position.set(x, y + height * 0.5, z);
  parent.add(candle);
  disposables.push(cGeo);

  // Wax drip puddle at base
  const dripGeo = new THREE.CylinderGeometry(0.06, 0.075, 0.018, 8);
  const drip = new THREE.Mesh(dripGeo, waxMat);
  drip.position.set(x, y + 0.008, z);
  parent.add(drip);
  disposables.push(dripGeo);

  const flame = createRealisticFlame({
    height: 0.095,
    width: 0.044,
    phase,
    showWick: true,
    showGlow: true,
    glowScale: 0.36,
    brightness: 1.55,
  });
  flame.group.position.set(x, y + height + 0.005, z);
  parent.add(flame.group);

  let light: THREE.PointLight | undefined;
  if (withLight) {
    light = new THREE.PointLight(0xff9c42, 3.2, 7.5, 1.85);
    light.position.set(x, y + height + 0.14, z);
    parent.add(light);
  }
  flamesOut.push({ handle: flame, phase, light, baseIntensity: withLight ? 3.2 : undefined });
}

/**
 * Builds the elevated, ultra-detailed Cementerio Antiguo landmark:
 * - Grand Gothic Mausoleum with stepped plinth, fluted pilasters, Doric columns, carved pediment,
 *   engraved "MEMENTO MORI" plaque, wrought-iron crypt gate revealing interior sarcophagus + candle,
 *   stone corner urn finials, twin flaming funeral braziers, and ivy creepers
 * - Beveled stone walls topped with full wrought-iron spear fencing & stone gate piers
 * - Ajar wrought-iron cemetery entrance gate & cobbled flagstone walkway
 * - 5 distinct sculpted Gothic/Victorian monument types + sarcophagus chest tomb
 * - Freshly dug open grave with soil mound, wooden planks & gravedigger's shovel
 * - Gnarled dead trees framing the skyline & flickering vigil candles
 */
export function buildHyperDetailedCemetery(
  mat: MaterialBank,
  isSoftwareGl: boolean,
  weatherUniforms?: WeatherSurfaceUniforms
): CemeteryBundle {
  const group = new THREE.Group();
  const mx = LANDMARK_POSITIONS.cemetery.x;
  const mz = LANDMARK_POSITIONS.cemetery.z;
  const baseY = groundHeightAt(mx, mz);
  group.position.set(mx, baseY, mz);

  const flames: CemeteryBundle['flames'] = [];
  const disposables: Array<{ dispose: () => void }> = [];
  const rng = createRng(99371);

  // Dedicated procedural weathered granite / lichen-stained limestone (NO brick mortar lines!)
  const makeGraniteSet = (baseHex: string, speckDark: string, speckLight: string, mossTint: string) => {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, size, size);

    const b = document.createElement('canvas');
    b.width = size;
    b.height = size;
    const bctx = b.getContext('2d')!;
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, size, size);

    const r = createRng(44109);
    // Broad weathered mottling
    for (let i = 0; i < 65; i++) {
      const gx = r() * size;
      const gy = r() * size;
      const rad = 18 + r() * 44;
      const grad = ctx.createRadialGradient(gx, gy, 2, gx, gy, rad);
      grad.addColorStop(0, r() > 0.45 ? speckDark : speckLight);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.16 + r() * 0.14;
      ctx.fillStyle = grad;
      ctx.fillRect(gx - rad, gy - rad, rad * 2, rad * 2);

      bctx.globalAlpha = 0.12;
      bctx.fillStyle = r() > 0.5 ? '#555555' : '#aaaaaa';
      bctx.beginPath();
      bctx.arc(gx, gy, rad * 0.55, 0, Math.PI * 2);
      bctx.fill();
    }
    // Fine mineral speckles & quartz flecks
    for (let i = 0; i < 1900; i++) {
      const px = r() * size;
      const py = r() * size;
      const s = 1 + r() * 2.2;
      ctx.globalAlpha = 0.18 + r() * 0.25;
      ctx.fillStyle = r() > 0.42 ? speckDark : speckLight;
      ctx.fillRect(px, py, s, s);
      bctx.globalAlpha = 0.22;
      bctx.fillStyle = r() > 0.5 ? '#666666' : '#9c9c9c';
      bctx.fillRect(px, py, s, s);
    }
    // Vertical damp rain streaks & moss lichen blotches toward bottom
    for (let i = 0; i < 28; i++) {
      const sx = r() * size;
      const w = 3 + r() * 14;
      const h = 55 + r() * 165;
      const g = ctx.createLinearGradient(sx, 0, sx, h);
      g.addColorStop(0, mossTint);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.22 + r() * 0.2;
      ctx.fillStyle = g;
      ctx.fillRect(sx, r() * 90, w, h);
    }
    // Hairline stone fissures
    ctx.strokeStyle = 'rgba(18, 22, 20, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.55;
    bctx.strokeStyle = '#303030';
    bctx.lineWidth = 1.5;
    bctx.globalAlpha = 0.5;
    for (let i = 0; i < 6; i++) {
      let cx = r() * size;
      let cy = r() * size;
      ctx.beginPath();
      bctx.beginPath();
      ctx.moveTo(cx, cy);
      bctx.moveTo(cx, cy);
      for (let s = 0; s < 5; s++) {
        cx += (r() - 0.5) * 32;
        cy += 10 + r() * 22;
        ctx.lineTo(cx, cy);
        bctx.lineTo(cx, cy);
      }
      ctx.stroke();
      bctx.stroke();
    }

    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = isSoftwareGl ? 1 : 4;
    const bump = new THREE.CanvasTexture(b);
    bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
    disposables.push(map, bump);
    return { map, bump };
  };

  const graniteTex = makeGraniteSet('#5e6660', '#2b322e', '#929b94', '#263423');
  const marbleTex = makeGraniteSet('#8e9591', '#4b524f', '#bcc3be', '#374636');

  const mossStoneMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: graniteTex.map,
    bumpMap: graniteTex.bump,
    bumpScale: 0.045,
    roughness: 0.80,
    metalness: 0.03,
    clearcoat: 0.28,
    clearcoatRoughness: 0.42,
  });
  const paleMarbleMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: marbleTex.map,
    bumpMap: marbleTex.bump,
    bumpScale: 0.025,
    roughness: 0.56,
    metalness: 0.06,
    clearcoat: 0.36,
    clearcoatRoughness: 0.28,
  });
  const darkGraniteMat = new THREE.MeshPhysicalMaterial({
    color: 0x626965,
    map: graniteTex.map,
    bumpMap: graniteTex.bump,
    bumpScale: 0.035,
    roughness: 0.86,
    metalness: 0.03,
    clearcoat: 0.22,
    clearcoatRoughness: 0.48,
  });
  const mudMat = new THREE.MeshStandardMaterial({
    color: 0x1a1512,
    roughness: 0.94,
    metalness: 0.0,
  });
  const darkVoidMat = new THREE.MeshBasicMaterial({ color: 0x050608 });
  const waxMat = new THREE.MeshStandardMaterial({ color: 0xd8cbb2, roughness: 0.68, metalness: 0.0 });
  const ivyMat = new THREE.MeshStandardMaterial({ color: 0x1e2c1d, roughness: 0.85, metalness: 0.0 });
  const plaqueTex = createMausoleumPlaqueTexture(isSoftwareGl ? 1 : 4);
  const plaqueMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: plaqueTex,
    roughness: 0.74,
    metalness: 0.04,
    clearcoat: 0.2,
  });
  if (weatherUniforms) {
    applyWeatherSurfaceUniforms(mossStoneMat, weatherUniforms, { porosity: 0.82, puddleAmount: 0.55, enableRipples: true });
    applyWeatherSurfaceUniforms(paleMarbleMat, weatherUniforms, { porosity: 0.62, puddleAmount: 0.45, enableRipples: true });
    applyWeatherSurfaceUniforms(darkGraniteMat, weatherUniforms, { porosity: 0.74, puddleAmount: 0.62, enableRipples: true });
    applyWeatherSurfaceUniforms(mudMat, weatherUniforms, { porosity: 0.90, puddleAmount: 0.75, enableRipples: true });
    applyWeatherSurfaceUniforms(plaqueMat, weatherUniforms, { porosity: 0.68, puddleAmount: 0.0, enableRipples: false });
  }
  disposables.push(mossStoneMat, paleMarbleMat, darkGraniteMat, mudMat, darkVoidMat, waxMat, ivyMat, plaqueTex, plaqueMat);

  // =========================================================================
  // 1. GRAND GOTHIC MAUSOLEUM (aligned cleanly with physics collider mx-4.2, mz)
  // =========================================================================
  const mGroup = new THREE.Group();
  mGroup.position.set(-4.35, 0, 0);
  group.add(mGroup);

  // 2-tier stepped flagstone plinth foundation
  const plinth1 = new THREE.Mesh(new RoundedBoxGeometry(6.35, 0.38, 7.25, 2, 0.04), mat.darkStone);
  plinth1.position.y = 0.16;
  plinth1.receiveShadow = true;
  plinth1.castShadow = !isSoftwareGl;
  mGroup.add(plinth1);

  const plinth2 = new THREE.Mesh(new RoundedBoxGeometry(5.65, 0.34, 6.45, 2, 0.03), mat.stone);
  plinth2.position.y = 0.48;
  plinth2.receiveShadow = true;
  plinth2.castShadow = !isSoftwareGl;
  mGroup.add(plinth2);

  // 3 worn stone entrance steps facing east (+X)
  for (let i = 0; i < 3; i++) {
    const step = new THREE.Mesh(
      new RoundedBoxGeometry(0.46, 0.21, 2.85 + (2 - i) * 0.24, 2, 0.025),
      mat.darkStone
    );
    step.position.set(3.25 - i * 0.34, 0.105 + i * 0.2, 0);
    step.receiveShadow = true;
    mGroup.add(step);
  }

  // Main masonry chamber body
  const mBody = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.65, 5.5), mat.stone);
  mBody.position.set(-0.2, 2.45, 0);
  mBody.castShadow = !isSoftwareGl;
  mBody.receiveShadow = true;
  mGroup.add(mBody);

  // Corner rusticated pilasters with molded bases & capitals
  for (const sx of [-2.42, 2.02]) {
    for (const sz of [-2.68, 2.68]) {
      const pil = new THREE.Mesh(new RoundedBoxGeometry(0.48, 3.72, 0.48, 2, 0.03), mossStoneMat);
      pil.position.set(sx, 2.48, sz);
      pil.castShadow = !isSoftwareGl;
      mGroup.add(pil);
      const pBase = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.28, 0.62), mat.darkStone);
      pBase.position.set(sx, 0.78, sz);
      const pCap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 0.62), mat.darkStone);
      pCap.position.set(sx, 4.25, sz);
      mGroup.add(pBase, pCap);
    }
  }

  // Side recessed blind Gothic lancet windows
  for (const sz of [-2.76, 2.76]) {
    for (const wx of [-1.05, 0.55]) {
      const recess = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.85, 0.14), darkVoidMat);
      recess.position.set(wx, 2.45, sz);
      mGroup.add(recess);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.16, 0.26), mat.darkStone);
      sill.position.set(wx, 1.48, sz);
      mGroup.add(sill);
      for (const bx of [-0.25, 0, 0.25]) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.85, 6), mat.rustIron);
        bar.position.set(wx + bx, 2.45, sz + (sz > 0 ? 0.05 : -0.05));
        mGroup.add(bar);
      }
    }
  }

  // Front Doric portico columns flanking the recessed crypt gate
  for (const cz of [-1.62, 1.62]) {
    const colBase = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.26, 0.66), mat.darkStone);
    colBase.position.set(2.58, 0.76, cz);
    const colShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 3.35, 16), paleMarbleMat);
    colShaft.position.set(2.58, 2.52, cz);
    colShaft.castShadow = !isSoftwareGl;
    const colRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 6, 16), mat.darkStone);
    colRing.rotation.x = Math.PI / 2;
    colRing.position.set(2.58, 4.02, cz);
    const colCap = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.24, 0.64), mat.darkStone);
    colCap.position.set(2.58, 4.22, cz);
    mGroup.add(colBase, colShaft, colRing, colCap);
  }

  // Layered entablature cornice + dentil molding teeth wrapping all 4 sides
  const frieze = new THREE.Mesh(new THREE.BoxGeometry(5.68, 0.42, 6.2), mat.darkStone);
  frieze.position.set(0.12, 4.46, 0);
  frieze.castShadow = !isSoftwareGl;
  mGroup.add(frieze);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(6.18, 0.28, 6.68), mat.stone);
  cornice.position.set(0.12, 4.76, 0);
  cornice.castShadow = !isSoftwareGl;
  mGroup.add(cornice);

  // Dentil stone blocks under east portico cornice
  for (let i = -7; i <= 7; i++) {
    const dTooth = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.18), paleMarbleMat);
    dTooth.position.set(3.02, 4.58, i * 0.36);
    mGroup.add(dTooth);
  }

  // Engraved "MEMENTO MORI · MDCCCLXXXIV" stone lintel plaque above doorway
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 2.38), plaqueMat);
  plaque.position.set(2.96, 4.18, 0);
  mGroup.add(plaque);

  // Triangular Classical Gable Pediment facing east + matching rear gable
  const pedShape = new THREE.Shape();
  pedShape.moveTo(-3.2, 0);
  pedShape.lineTo(3.2, 0);
  pedShape.lineTo(0, 1.85);
  pedShape.closePath();
  const pedGeo = new THREE.ExtrudeGeometry(pedShape, {
    depth: 5.9,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  pedGeo.translate(0, 0, -2.95);
  pedGeo.rotateY(Math.PI / 2);
  const pediment = new THREE.Mesh(pedGeo, mat.stone);
  pediment.position.set(0.12, 4.86, 0);
  pediment.castShadow = !isSoftwareGl;
  mGroup.add(pediment);

  // Recessed dark tympanum + relief carved stone cross on front pediment
  const relCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 0.16), paleMarbleMat);
  relCrossV.position.set(3.12, 5.56, 0);
  const relCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.62), paleMarbleMat);
  relCrossH.position.set(3.12, 5.72, 0);
  mGroup.add(relCrossV, relCrossH);

  // Pitched ribbed slate roof slopes + heavy ridge beam + iron cresting finials
  for (const s of [-1, 1]) {
    const slope = new THREE.Mesh(new THREE.BoxGeometry(6.35, 0.24, 3.85), mat.roofShingle);
    slope.position.set(0.12, 5.82, s * 1.68);
    slope.rotation.x = s * 0.52;
    slope.castShadow = !isSoftwareGl;
    slope.receiveShadow = true;
    mGroup.add(slope);
  }
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(6.48, 0.28, 0.36), mat.darkStone);
  ridge.position.set(0.12, 6.84, 0);
  mGroup.add(ridge);

  // Towering weathered iron Gothic cross atop pediment peak
  const mCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.55, 0.1), mat.rustIron);
  mCrossV.position.set(3.05, 7.55, 0);
  const mCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.78), mat.rustIron);
  mCrossH.position.set(3.05, 7.82, 0);
  const mCrossRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.032, 6, 16), mat.rustIron);
  mCrossRing.rotation.y = Math.PI / 2;
  mCrossRing.position.set(3.05, 7.82, 0);
  mGroup.add(mCrossV, mCrossH, mCrossRing);

  // 4 Carved Stone Corner Urn Finials along cornice
  for (const sx of [-2.68, 2.9]) {
    for (const sz of [-3.05, 3.05]) {
      const urn = buildStoneUrn(mossStoneMat);
      urn.position.set(sx, 4.9, sz);
      mGroup.add(urn);
    }
  }

  // Deeply recessed vaulted crypt doorway + ornate wrought-iron bars + interior sarcophagus & candle!
  const doorArch = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.65, 1.75), darkVoidMat);
  doorArch.position.set(2.02, 1.98, 0);
  mGroup.add(doorArch);

  // Interior stone sarcophagus visible between iron bars
  const innerTomb = new THREE.Mesh(new RoundedBoxGeometry(1.1, 0.72, 1.25, 2, 0.05), paleMarbleMat);
  innerTomb.position.set(1.62, 1.02, 0);
  mGroup.add(innerTomb);
  addVigilCandle(mGroup, waxMat, 1.92, 1.38, -0.25, 0.24, 1.3, flames, disposables, false);
  addVigilCandle(mGroup, waxMat, 1.92, 1.38, 0.28, 0.19, 3.7, flames, disposables, false);

  // Outer carved stone door jambs & arched frame
  for (const jz of [-0.95, 0.95]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.75, 0.26), mat.darkStone);
    jamb.position.set(2.18, 2.02, jz);
    mGroup.add(jamb);
  }
  const doorLintel = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.3, 2.2), mat.darkStone);
  doorLintel.position.set(2.18, 3.42, 0);
  mGroup.add(doorLintel);

  // Ornate wrought-iron crypt gate bars (vertical spears + transom crossbars + central lock plate)
  for (let i = -3; i <= 3; i++) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.62, 6), mat.rustIron);
    bar.position.set(2.26, 1.96, i * 0.23);
    mGroup.add(bar);
    const spear = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 4), mat.rustIron);
    spear.position.set(2.26, 3.3, i * 0.23);
    mGroup.add(spear);
  }
  for (const hy of [1.18, 2.15, 2.95]) {
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 1.72), mat.rustIron);
    hBar.position.set(2.26, hy, 0);
    mGroup.add(hBar);
  }
  const lockPlate = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.28, 0.18), mat.brass);
  lockPlate.position.set(2.3, 1.65, 0.08);
  mGroup.add(lockPlate);

  // Twin carved stone funeral braziers flanking mausoleum stairs with live animated flames!
  for (const [idx, bz] of [-2.35, 2.35].entries()) {
    const ped = new THREE.Mesh(new RoundedBoxGeometry(0.68, 0.88, 0.68, 2, 0.03), mossStoneMat);
    ped.position.set(3.45, 0.44, bz);
    ped.castShadow = !isSoftwareGl;
    mGroup.add(ped);

    const bowlPts = [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(0.24, 0),
      new THREE.Vector2(0.16, 0.12),
      new THREE.Vector2(0.36, 0.28),
      new THREE.Vector2(0.42, 0.42),
      new THREE.Vector2(0.34, 0.42),
      new THREE.Vector2(0.22, 0.28),
      new THREE.Vector2(0.01, 0.22),
    ];
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlPts, 14), mat.rustIron);
    bowl.position.set(3.45, 0.88, bz);
    mGroup.add(bowl);

    // Dark charred coals bed
    const coal = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.24, 0.08, 10), mudMat);
    coal.position.set(3.45, 1.22, bz);
    mGroup.add(coal);

    const brazFlame = createRealisticFlame({
      height: 0.48,
      width: 0.28,
      phase: idx * 4.1 + 0.7,
      showWick: false,
      showGlow: true,
      glowScale: 1.45,
      brightness: 1.65,
    });
    brazFlame.group.position.set(3.45, 1.24, bz);
    mGroup.add(brazFlame.group);

    // Only one gentle warm point light shared visually across steps (light budget friendly!)
    const light = idx === 0 ? new THREE.PointLight(0xff8c36, 5.2, 13.5, 1.8) : undefined;
    if (light) {
      light.position.set(3.45, 1.55, 0);
      mGroup.add(light);
    }
    flames.push({ handle: brazFlame, phase: idx * 4.1 + 0.7, light, baseIntensity: light ? 5.2 : undefined });
  }

  // Climbing dark ivy tendrils across south-east corner & side wall
  for (let i = 0; i < 6; i++) {
    const ivy = new THREE.CatmullRomCurve3([
      new THREE.Vector3(2.2 - i * 0.45, 0.65, 2.78),
      new THREE.Vector3(2.15 - i * 0.42 + (rng() - 0.5) * 0.3, 1.8 + rng() * 0.5, 2.81),
      new THREE.Vector3(2.1 - i * 0.4 + (rng() - 0.5) * 0.4, 3.0 + rng() * 1.1, 2.79),
    ]);
    mGroup.add(new THREE.Mesh(new THREE.TubeGeometry(ivy, 8, 0.04 + rng() * 0.02, 5, false), ivyMat));
  }

  // =========================================================================
  // 2. WROUGHT-IRON & STONE PERIMETER ENCLOSURE + AJAR ENTRANCE GATE
  // =========================================================================
  const addWallSegment = (cx: number, cz: number, lenX: number, lenZ: number) => {
    const w = new THREE.Mesh(new THREE.BoxGeometry(lenX, 1.05, lenZ), mat.stone);
    w.position.set(cx, 0.5, cz);
    w.castShadow = !isSoftwareGl;
    w.receiveShadow = true;
    group.add(w);

    // Beveled overhanging stone coping cap
    const cap = new THREE.Mesh(new THREE.BoxGeometry(lenX + 0.14, 0.16, lenZ + 0.18), mat.darkStone);
    cap.position.set(cx, 1.08, cz);
    cap.receiveShadow = true;
    group.add(cap);

    // Wrought-iron railings atop stone wall
    const horiz = lenX > lenZ;
    const span = horiz ? lenX - 0.6 : lenZ - 0.6;
    const pickets = Math.max(4, Math.floor(span / 0.48));
    for (let i = 0; i <= pickets; i++) {
      const off = -span * 0.5 + (i / pickets) * span;
      const px = horiz ? cx + off : cx;
      const pz = horiz ? cz : cz + off;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.25, 5), mat.rustIron);
      bar.position.set(px, 1.76, pz);
      group.add(bar);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.16, 4), mat.rustIron);
      tip.position.set(px, 2.45, pz);
      group.add(tip);
    }
    const rLow = new THREE.Mesh(new THREE.BoxGeometry(horiz ? span : 0.05, 0.06, horiz ? 0.05 : span), mat.rustIron);
    rLow.position.set(cx, 1.38, cz);
    const rTop = rLow.clone();
    rTop.position.y = 2.18;
    group.add(rLow, rTop);
  };

  addWallSegment(0, -8.2, 14.8, 0.58);
  addWallSegment(0, 8.2, 14.8, 0.58);
  addWallSegment(7.2, -5.2, 0.58, 5.8);
  addWallSegment(7.2, 5.2, 0.58, 5.8);

  // Corner & entrance stone piers with pyramidal caps & iron sphere finials
  const piers: Array<[number, number, boolean]> = [
    [-7.3, -8.2, false],
    [-7.3, 8.2, false],
    [7.2, -8.2, false],
    [7.2, 8.2, false],
    [7.2, -2.2, true],
    [7.2, 2.2, true],
  ];
  for (const [px, pz, isGate] of piers) {
    const h = isGate ? 3.1 : 2.55;
    const p = new THREE.Mesh(new RoundedBoxGeometry(0.88, h, 0.88, 2, 0.03), mat.stone);
    p.position.set(px, h * 0.5, pz);
    p.castShadow = !isSoftwareGl;
    p.receiveShadow = true;
    group.add(p);

    const pCap = new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.45, 4), mat.darkStone);
    pCap.rotation.y = Math.PI / 4;
    pCap.position.set(px, h + 0.22, pz);
    group.add(pCap);

    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), mat.rustIron);
    orb.position.set(px, h + 0.52, pz);
    group.add(orb);
  }

  // Ajar wrought-iron cemetery entrance gates on east side (+X)
  for (const [side, ang] of [[-1, 0.65], [1, -0.92]] as const) {
    const hinge = new THREE.Group();
    hinge.position.set(7.2, 0, side * 1.9);
    hinge.rotation.y = ang;
    const gateW = 1.85;
    for (let i = 0; i < 6; i++) {
      const gz = -side * (0.2 + i * 0.31);
      const bh = 2.0 + (i / 5) * 0.45;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, bh, 5), mat.rustIron);
      bar.position.set(0, 0.25 + bh * 0.5, gz);
      hinge.add(bar);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 4), mat.rustIron);
      tip.position.set(0, 0.32 + bh, gz);
      hinge.add(tip);
    }
    const gRailTop = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, gateW), mat.rustIron);
    gRailTop.position.set(0, 2.05, -side * gateW * 0.5);
    const gRailBot = gRailTop.clone();
    gRailBot.position.y = 0.55;
    hinge.add(gRailTop, gRailBot);
    group.add(hinge);
  }

  // Overhead curved cemetery wrought-iron arch above east entrance
  const cArch = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.075, 8, 22, Math.PI), mat.rustIron);
  cArch.rotation.y = Math.PI / 2;
  cArch.position.set(7.2, 3.05, 0);
  group.add(cArch);

  // =========================================================================
  // 3. COBBLED WORN FLAGSTONE WALKWAY (East gate -> Mausoleum steps)
  // =========================================================================
  const stoneGeo = new RoundedBoxGeometry(0.92, 0.055, 0.72, 2, 0.015);
  disposables.push(stoneGeo);
  for (let i = 0; i < 12; i++) {
    const px = 6.8 - i * 0.74;
    const pz = (i % 2 === 0 ? -0.38 : 0.36) + (rng() - 0.5) * 0.14;
    const slab = new THREE.Mesh(stoneGeo, i % 3 === 0 ? mossStoneMat : darkGraniteMat);
    slab.position.set(px, 0.008, pz);
    slab.rotation.y = (rng() - 0.5) * 0.25;
    slab.scale.set(0.75 + rng() * 0.45, 1, 0.75 + rng() * 0.4);
    slab.receiveShadow = true;
    group.add(slab);
  }

  // =========================================================================
  // 4. DIVERSE SCULPTED HEADSTONES, CELTIC CROSSES, OBELISKS & CHEST TOMB
  // =========================================================================
  const archGeoA = makeVictorianArchGeo(0.74, 1.32, 0.14);
  const gothicGeoB = makeGothicPointedGeo(0.68, 1.48, 0.15);
  disposables.push(archGeoA, gothicGeoB);

  const graveSites: Array<{ x: number; z: number; kind: number; tiltZ: number; tiltX: number; yaw: number; scale: number }> = [
    // North rows
    { x: 0.4, z: -5.4, kind: 2, tiltZ: 0.05, tiltX: -0.04, yaw: Math.PI * 0.52, scale: 1.08 },
    { x: 2.8, z: -5.5, kind: 0, tiltZ: -0.11, tiltX: 0.06, yaw: Math.PI * 0.46, scale: 0.96 },
    { x: 5.1, z: -5.2, kind: 1, tiltZ: 0.08, tiltX: -0.05, yaw: Math.PI * 0.55, scale: 1.02 },
    { x: 0.8, z: -3.0, kind: 1, tiltZ: -0.06, tiltX: 0.04, yaw: Math.PI * 0.49, scale: 0.92 },
    { x: 3.1, z: -2.9, kind: 3, tiltZ: 0.04, tiltX: -0.02, yaw: Math.PI * 0.51, scale: 1.05 },
    { x: 5.2, z: -3.0, kind: 0, tiltZ: -0.09, tiltX: 0.08, yaw: Math.PI * 0.45, scale: 0.9 },
    // South rows (leaving open walkway along z≈0 & clear space around mausoleum fuse mx-0.6, mz+0.2!)
    { x: 0.5, z: 2.8, kind: 4, tiltZ: 0.0, tiltX: 0.0, yaw: Math.PI * 0.5, scale: 1.0 },
    { x: 3.2, z: 2.9, kind: 0, tiltZ: 0.14, tiltX: 0.07, yaw: Math.PI * 0.56, scale: 0.95 },
    { x: 5.3, z: 2.8, kind: 2, tiltZ: -0.06, tiltX: -0.03, yaw: Math.PI * 0.48, scale: 1.0 },
    { x: 0.8, z: 5.6, kind: 3, tiltZ: -0.08, tiltX: 0.05, yaw: Math.PI * 0.53, scale: 0.95 },
    { x: 3.1, z: 5.4, kind: 1, tiltZ: 0.1, tiltX: -0.07, yaw: Math.PI * 0.47, scale: 1.04 },
    { x: 5.1, z: 5.5, kind: 0, tiltZ: -0.04, tiltX: 0.03, yaw: Math.PI * 0.5, scale: 0.88 },
  ];

  graveSites.forEach((gs, idx) => {
    const gg = new THREE.Group();
    gg.position.set(gs.x, -0.04, gs.z);
    gg.rotation.set(gs.tiltX, gs.yaw, gs.tiltZ);
    gg.scale.setScalar(gs.scale);

    const gMat = idx % 3 === 0 ? mossStoneMat : idx % 3 === 1 ? darkGraniteMat : paleMarbleMat;

    if (gs.kind === 0) {
      // Victorian rounded arch stele on stepped base
      const base = new THREE.Mesh(new RoundedBoxGeometry(0.96, 0.22, 0.36, 2, 0.02), darkGraniteMat);
      base.position.y = 0.11;
      const slab = new THREE.Mesh(archGeoA, gMat);
      slab.position.y = 0.2;
      slab.castShadow = !isSoftwareGl;
      slab.receiveShadow = true;
      gg.add(base, slab);
    } else if (gs.kind === 1) {
      // Gothic pointed-arch tablet with relief cross
      const base = new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.24, 0.38, 2, 0.02), darkGraniteMat);
      base.position.y = 0.12;
      const slab = new THREE.Mesh(gothicGeoB, gMat);
      slab.position.y = 0.22;
      slab.castShadow = !isSoftwareGl;
      const cv = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.48, 0.04), paleMarbleMat);
      cv.position.set(0, 1.02, 0.095);
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.04), paleMarbleMat);
      ch.position.set(0, 1.12, 0.095);
      gg.add(base, slab, cv, ch);
    } else if (gs.kind === 2) {
      // Tall weathered Celtic Ring-Cross monument on 3-tier pedestal
      for (let t = 0; t < 3; t++) {
        const w = 0.88 - t * 0.18;
        const step = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, w * 0.72), mat.darkStone);
        step.position.y = 0.09 + t * 0.17;
        gg.add(step);
      }
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.48, 0.14), mossStoneMat);
      shaft.position.y = 1.24;
      shaft.castShadow = !isSoftwareGl;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.2, 0.14), mossStoneMat);
      arm.position.y = 1.56;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.052, 8, 18), mossStoneMat);
      ring.position.y = 1.56;
      gg.add(shaft, arm, ring);
    } else if (gs.kind === 3) {
      // Leaning stone Obelisk monument with bronze plaque
      const base = new THREE.Mesh(new RoundedBoxGeometry(0.82, 0.36, 0.82, 2, 0.03), mat.darkStone);
      base.position.y = 0.18;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.42, 0.58), gMat);
      plinth.position.y = 0.56;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.24, 1.58, 4), gMat);
      shaft.rotation.y = Math.PI / 4;
      shaft.position.y = 1.54;
      shaft.castShadow = !isSoftwareGl;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.155, 0.34, 4), gMat);
      tip.rotation.y = Math.PI / 4;
      tip.position.y = 2.48;
      const bp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.04), mat.brass);
      bp.position.set(0, 0.58, 0.3);
      gg.add(base, plinth, shaft, tip, bp);
    } else {
      // Carved stone Chest Sarcophagus / Ledger Tomb
      const base = new THREE.Mesh(new RoundedBoxGeometry(1.12, 0.18, 2.08, 2, 0.03), mat.darkStone);
      base.position.y = 0.09;
      const chest = new THREE.Mesh(new RoundedBoxGeometry(0.88, 0.62, 1.82, 2, 0.04), mossStoneMat);
      chest.position.y = 0.48;
      chest.castShadow = !isSoftwareGl;
      const lid = new THREE.Mesh(new RoundedBoxGeometry(1.04, 0.18, 1.98, 2, 0.04), paleMarbleMat);
      lid.position.y = 0.86;
      gg.add(base, chest, lid);
      for (const sx of [-0.42, 0.42]) {
        for (const sz of [-0.88, 0.88]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.62, 8), mat.darkStone);
          col.position.set(sx, 0.48, sz);
          gg.add(col);
        }
      }
      addVigilCandle(gg, waxMat, -0.25, 0.95, 0.62, 0.22, idx * 2.1, flames, disposables, false);
    }

    // Subtle sunken mossy earth mound in front of standing headstones
    if (gs.kind !== 4) {
      const mound = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 6), mudMat);
      mound.scale.set(0.95, 0.22, 2.15);
      mound.position.set(0, 0.0, 0.88);
      mound.receiveShadow = true;
      gg.add(mound);
    }

    // Add flickering vigil candles beside a few foreground graves
    if (idx === 1 || idx === 3 || idx === 7) {
      addVigilCandle(gg, waxMat, 0.36, 0.02, 0.28, 0.18, idx * 1.9, flames, disposables, false);
      addVigilCandle(gg, waxMat, -0.32, 0.02, 0.32, 0.14, idx * 2.7 + 1, flames, disposables, false);
    }

    group.add(gg);
  });

  // =========================================================================
  // 5. FRESH OPEN GRAVE VIGNETTE (spoil mound, shovel, boards & vigil candle)
  // =========================================================================
  const og = new THREE.Group();
  og.position.set(2.2, 0, -4.1);
  og.rotation.y = 0.08;
  group.add(og);

  const pit = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.08, 0.92), darkVoidMat);
  pit.position.y = 0.02;
  og.add(pit);

  const spoil = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 8), mudMat);
  spoil.scale.set(1.38, 0.45, 0.9);
  spoil.position.set(-0.2, 0.04, 1.02);
  spoil.receiveShadow = true;
  og.add(spoil);

  // Gravedigger's wooden shovel thrust upright into the fresh mound
  const shovelHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.38, 7), mat.wood);
  shovelHandle.position.set(0.32, 0.65, 1.05);
  shovelHandle.rotation.set(0.18, 0.2, -0.26);
  const shovelBlade = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.32, 0.03, 2, 0.01), mat.rustIron);
  shovelBlade.position.set(0.49, 0.22, 0.98);
  shovelBlade.rotation.set(0.18, 0.2, -0.26);
  og.add(shovelHandle, shovelBlade);

  // Wet wooden grave-edge shoring planks
  const plank = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.05, 0.24), mat.wood);
  plank.position.set(0, 0.04, -0.62);
  plank.rotation.y = 0.08;
  og.add(plank);

  // Broken fallen headstone fragment lying near moss wall
  const brokenHalf = new THREE.Mesh(new RoundedBoxGeometry(0.58, 0.14, 0.62, 2, 0.02), mossStoneMat);
  brokenHalf.position.set(-1.35, 0.08, 6.35);
  brokenHalf.rotation.set(0.08, 0.62, -0.05);
  group.add(brokenHalf);

  // =========================================================================
  // 6. GNARLED DEAD WEEPING TREES FRAMING THE CEMETERY SKYLINE
  // =========================================================================
  const deadTreePlacements: Array<[number, number, number, number]> = [
    [-8.1, -8.8, 1201, 1.32],
    [-8.0, 8.6, 2309, 1.18],
    [8.2, -8.9, 3417, 1.24],
    [8.1, 8.7, 4523, 1.12],
  ];
  for (const [tx, tz, seed, sc] of deadTreePlacements) {
    const dt = buildDeadTree(mat.bark, seed, sc);
    dt.position.set(tx, -0.08, tz);
    group.add(dt);
  }

  return {
    group,
    flames,
    dispose: () => {
      for (const f of flames) f.handle.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
