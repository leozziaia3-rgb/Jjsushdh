import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { TextureLibrary } from './textures';
import type { MaterialBank } from './models';
import { CABIN_DIM, CABIN_SPECS, groundHeightAt, type CabinArchetype, type CabinSpec } from './physics';
import { createRealisticFlame, type RealisticFlameHandle } from './vfx';
import { applyWeatherSurfaceUniforms, type WeatherSurfaceUniforms } from './atmosphere/surfaceWetness';

export interface AnimatedCabin {
  spec: CabinSpec;
  root: THREE.Group;
  emberLight: THREE.PointLight;
  emberMesh: THREE.Mesh;
  ceilingLanternPivot: THREE.Group;
  tableLampMesh?: THREE.Mesh;
  lampFlames: RealisticFlameHandle[];
  baseEmberIntensity: number;
  phase: number;
}

export interface CabinsBundle {
  group: THREE.Group;
  cabins: AnimatedCabin[];
  dispose: () => void;
}

function latheProp(points: Array<[number, number]>, segs = 14): THREE.LatheGeometry {
  const vecs = points.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y));
  const geo = new THREE.LatheGeometry(vecs, segs);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds sculpted wooden chair with turned angled legs, stretcher rungs, beveled plank seat & slatted backrest.
 */
function buildSculptedChair(woodMat: THREE.Material, darkWoodMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();

  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.048, 0.44, 2, 0.012), woodMat);
  seat.position.y = 0.46;
  seat.castShadow = true;
  seat.receiveShadow = true;
  g.add(seat);

  const legGeo = latheProp(
    [
      [0.018, 0],
      [0.024, 0.2],
      [0.02, 0.34],
      [0.026, 0.46],
    ],
    8
  );

  for (const sx of [-0.17, 0.17]) {
    for (const sz of [-0.16, 0.16]) {
      const leg = new THREE.Mesh(legGeo, darkWoodMat);
      leg.position.set(sx, 0, sz);
      leg.rotation.z = sx * -0.18;
      leg.rotation.x = sz * 0.16;
      leg.castShadow = true;
      g.add(leg);
    }
  }
  // Cross rungs
  for (const sz of [-0.15, 0.15]) {
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 7), darkWoodMat);
    rung.rotation.z = Math.PI / 2;
    rung.position.set(0, 0.18, sz);
    g.add(rung);
  }
  // Slatted curved backrest
  for (const sx of [-0.19, 0.19]) {
    const stile = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.52, 8), darkWoodMat);
    stile.position.set(sx, 0.71, -0.19);
    stile.rotation.x = -0.12;
    g.add(stile);
  }
  const crest = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.095, 0.028, 2, 0.008), woodMat);
  crest.position.set(0, 0.94, -0.22);
  crest.rotation.x = -0.12;
  g.add(crest);
  for (const sx of [-0.09, 0, 0.09]) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.42, 0.018), woodMat);
    slat.position.set(sx, 0.70, -0.195);
    slat.rotation.x = -0.12;
    g.add(slat);
  }

  return g;
}

/**
 * Builds brass hurricane oil lamp with turned base, glass globe, 4 wire guard bars, curved handle & glowing wick.
 */
function buildHurricaneLamp(
  brassMat: THREE.Material,
  glassMat: THREE.Material,
  phase = 0
): { group: THREE.Group; flameHandle: RealisticFlameHandle } {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    latheProp(
      [
        [0.088, 0],
        [0.092, 0.02],
        [0.078, 0.055],
        [0.052, 0.085],
        [0.058, 0.1],
      ],
      14
    ),
    brassMat
  );
  base.castShadow = true;
  g.add(base);

  const flameHandle = createRealisticFlame({
    height: 0.115,
    width: 0.054,
    phase,
    showWick: true,
    showGlow: true,
    glowScale: 0.42,
  });
  flameHandle.group.position.y = 0.105;
  g.add(flameHandle.group);

  const globe = new THREE.Mesh(
    latheProp(
      [
        [0.048, 0.095],
        [0.068, 0.165],
        [0.066, 0.225],
        [0.042, 0.285],
      ],
      14
    ),
    glassMat
  );
  globe.renderOrder = 10;
  g.add(globe);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.062, 0.048, 12), brassMat);
  cap.position.y = 0.305;
  g.add(cap);
  const topRing = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.004, 6, 12), brassMat);
  topRing.position.y = 0.34;
  g.add(topRing);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.21, 5), brassMat);
    wire.position.set(Math.cos(a) * 0.072, 0.195, Math.sin(a) * 0.072);
    g.add(wire);
  }
  return { group: g, flameHandle };
}

/**
 * Builds mounted carved wooden trophy shield with branching stag antlers (TubeGeometry curves).
 */
function buildAntlerMount(woodMat: THREE.Material, boneMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const shield = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.42, 0.04, 2, 0.015), woodMat);
  g.add(shield);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), boneMat);
  skull.scale.set(0.85, 1.2, 1.0);
  skull.position.set(0, 0.02, 0.05);
  g.add(skull);

  for (const sx of [-1, 1]) {
    const beam = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.04, 0.06, 0.06),
      new THREE.Vector3(sx * 0.18, 0.18, 0.12),
      new THREE.Vector3(sx * 0.36, 0.26, 0.18),
      new THREE.Vector3(sx * 0.46, 0.42, 0.15),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(beam, 12, 0.014, 6, false), boneMat));

    const tine1 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.18, 0.18, 0.12),
      new THREE.Vector3(sx * 0.16, 0.32, 0.16),
    ]);
    const tine2 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.32, 0.24, 0.17),
      new THREE.Vector3(sx * 0.34, 0.40, 0.22),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(tine1, 6, 0.009, 5, false), boneMat));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(tine2, 6, 0.009, 5, false), boneMat));
  }
  return g;
}

/**
 * Builds sculpted timber bed / infirmary cot with lumpy creased mattress, folded draped blanket & pillow.
 */
function buildSculptedBed(
  frameMat: THREE.Material,
  mattressMat: THREE.Material,
  blanketMat: THREE.Material,
  pillowMat: THREE.Material,
  isInfirmary: boolean
): THREE.Group {
  const g = new THREE.Group();
  const bw = 2.02;
  const bd = 1.05;

  // Frame side rails & turned corner posts
  for (const sx of [-bw * 0.48, bw * 0.48]) {
    const h = sx < 0 ? 0.92 : 0.68;
    for (const sz of [-bd * 0.46, bd * 0.46]) {
      const post = new THREE.Mesh(
        latheProp(
          [
            [0.036, 0],
            [0.044, 0.24],
            [0.038, h - 0.1],
            [0.052, h - 0.03],
            [0.025, h],
          ],
          10
        ),
        frameMat
      );
      post.position.set(sx, 0, sz);
      post.castShadow = true;
      g.add(post);
    }
    const board = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.34, bd * 0.9, 2, 0.01), frameMat);
    board.position.set(sx, 0.56, 0);
    g.add(board);
  }
  const baseFrame = new THREE.Mesh(new RoundedBoxGeometry(bw, 0.1, bd, 2, 0.015), frameMat);
  baseFrame.position.y = 0.34;
  g.add(baseFrame);

  // Soft lumpy creased mattress (vertex-displaced RoundedBoxGeometry!)
  const matGeo = new RoundedBoxGeometry(bw - 0.12, 0.18, bd - 0.1, 4, 0.05);
  const mp = matGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < mp.count; i++) {
    const x = mp.getX(i);
    const y = mp.getY(i);
    const z = mp.getZ(i);
    if (y > 0) {
      const dip = Math.sin(x * 2.8) * Math.cos(z * 3.4) * 0.014;
      mp.setY(i, y + dip);
    }
  }
  matGeo.computeVertexNormals();
  const mattress = new THREE.Mesh(matGeo, mattressMat);
  mattress.position.y = 0.46;
  mattress.castShadow = true;
  mattress.receiveShadow = true;
  g.add(mattress);

  // Rumpled draped wool blanket folded asymmetrically over the mattress edge
  const blanketLen = isInfirmary ? 1.15 : 1.32;
  const bGeo = new RoundedBoxGeometry(blanketLen, 0.09, bd + 0.08, 4, 0.032);
  const bp = bGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bp.count; i++) {
    const x = bp.getX(i);
    const y = bp.getY(i);
    const z = bp.getZ(i);
    const fold = Math.sin(x * 6.5 + z * 3.0) * 0.016;
    const drape = Math.abs(z) > bd * 0.44 && y < 0 ? -0.14 : 0;
    bp.setY(i, y + fold + drape);
  }
  bGeo.computeVertexNormals();
  const blanket = new THREE.Mesh(bGeo, blanketMat);
  blanket.position.set(0.28, 0.565, -0.02);
  blanket.rotation.y = 0.04;
  blanket.castShadow = true;
  g.add(blanket);

  // Soft creased pillow
  const pGeo = new RoundedBoxGeometry(0.42, 0.14, 0.62, 3, 0.055);
  const pp = pGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i);
    const z = pp.getZ(i);
    pp.setY(i, pp.getY(i) * (0.65 + 0.45 * Math.cos(x * 4.5) * Math.cos(z * 3.2)));
  }
  pGeo.computeVertexNormals();
  const pillow = new THREE.Mesh(pGeo, pillowMat);
  pillow.position.set(-0.68, 0.585, 0.04);
  pillow.rotation.set(0, -0.12, 0.06);
  g.add(pillow);

  return g;
}

/**
 * Builds floor-to-ceiling timber shelving cabinet packed with glass jars, leather books, tin cans & slatted crates!
 */
function buildApothecaryShelf(
  woodMat: THREE.Material,
  darkWoodMat: THREE.Material,
  jarGlassAmber: THREE.Material,
  jarGlassGreen: THREE.Material,
  ironMat: THREE.Material,
  bookMats: THREE.Material[],
  seed: number
): THREE.Group {
  const g = new THREE.Group();
  const w = 1.65;
  const h = 2.45;
  const d = 0.44;

  // Back plank panel & side uprights
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), darkWoodMat);
  back.position.set(0, h * 0.5, -d * 0.46);
  g.add(back);

  for (const sx of [-w * 0.48, w * 0.48]) {
    const side = new THREE.Mesh(new RoundedBoxGeometry(0.055, h, d, 2, 0.008), woodMat);
    side.position.set(sx, h * 0.5, 0);
    side.castShadow = true;
    g.add(side);
  }
  // Crown molding cornice at top
  const crown = new THREE.Mesh(new RoundedBoxGeometry(w + 0.12, 0.08, d + 0.08, 2, 0.012), darkWoodMat);
  crown.position.set(0, h + 0.02, 0.02);
  g.add(crown);

  const jarGeo = latheProp(
    [
      [0.042, 0],
      [0.046, 0.12],
      [0.032, 0.155],
      [0.028, 0.185],
    ],
    10
  );
  const bottleGeo = latheProp(
    [
      [0.035, 0],
      [0.036, 0.16],
      [0.015, 0.21],
      [0.016, 0.26],
    ],
    10
  );

  const shelfYs = [0.18, 0.72, 1.24, 1.76, 2.26];
  shelfYs.forEach((sy, sIdx) => {
    const shelf = new THREE.Mesh(new RoundedBoxGeometry(w - 0.04, 0.045, d - 0.02, 2, 0.006), woodMat);
    shelf.position.set(0, sy, 0);
    shelf.receiveShadow = true;
    g.add(shelf);

    if (sIdx === 0) {
      // Bottom shelf: slatted wooden storage crates
      for (const cx of [-0.42, 0.36]) {
        const crate = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.38, 0.36, 2, 0.01), darkWoodMat);
        crate.position.set(cx, sy + 0.21, 0.01);
        g.add(crate);
      }
      return;
    }

    if (sIdx === 4) return;

    // Clutter shelves with books, jars, bottles, tins
    let cursor = -w * 0.4;
    let idx = 0;
    while (cursor < w * 0.36) {
      const hVal = Math.sin((seed + sIdx * 17 + idx * 31) * 12.9898) * 43758.5453;
      const r = hVal - Math.floor(hVal);
      if (r < 0.35) {
        // Glass jar or bottle
        const isBottle = r > 0.18;
        const m = new THREE.Mesh(
          isBottle ? bottleGeo : jarGeo,
          idx % 2 === 0 ? jarGlassAmber : jarGlassGreen
        );
        m.position.set(cursor + 0.06, sy + 0.022, (r - 0.17) * 0.28);
        m.scale.setScalar(0.85 + r * 0.9);
        g.add(m);
        cursor += 0.15;
      } else if (r < 0.72) {
        // Row of dusty leather books (slight varied lean!)
        const count = 2 + (idx % 3);
        for (let b = 0; b < count; b++) {
          const bh = 0.22 + ((idx + b) % 3) * 0.04;
          const book = new THREE.Mesh(
            new RoundedBoxGeometry(0.038, bh, 0.22, 1, 0.005),
            bookMats[(idx + b + sIdx) % bookMats.length]
          );
          book.position.set(cursor + b * 0.045, sy + bh * 0.5 + 0.022, -0.02);
          if (b === count - 1 && r > 0.55) book.rotation.z = -0.18;
          g.add(book);
        }
        cursor += count * 0.055 + 0.08;
      } else {
        // Tin ration can
        const can = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.13, 10), ironMat);
        can.position.set(cursor + 0.07, sy + 0.088, 0.02);
        g.add(can);
        cursor += 0.16;
      }
      idx++;
    }
  });

  return g;
}

/**
 * Builds sculpted heavy timber workbench / map table cluttered with map, hurricane lamp, bottles, mug & toolbox.
 */
function buildWorkbenchTable(
  archetype: CabinArchetype,
  woodMat: THREE.Material,
  darkWoodMat: THREE.Material,
  brassMat: THREE.Material,
  ironMat: THREE.Material,
  glassAmber: THREE.Material,
  clearGlass: THREE.Material,
  glassGreen: THREE.Material,
  _flameMat: THREE.Material
): { group: THREE.Group; lampFlame: RealisticFlameHandle } {
  const g = new THREE.Group();
  const tw = 1.18;
  const td = 2.02;
  const th = 0.82;

  // Thick beveled plank slab top
  const top = new THREE.Mesh(new RoundedBoxGeometry(tw, 0.085, td, 3, 0.016), woodMat);
  top.position.y = th;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);

  // Turned lathe trestle legs + lower stretcher beam
  const legGeo = latheProp(
    [
      [0.042, 0],
      [0.052, 0.14],
      [0.038, 0.36],
      [0.056, 0.54],
      [0.046, th - 0.04],
    ],
    10
  );
  for (const sx of [-tw * 0.38, tw * 0.38]) {
    for (const sz of [-td * 0.38, td * 0.38]) {
      const leg = new THREE.Mesh(legGeo, darkWoodMat);
      leg.position.set(sx, 0, sz);
      leg.castShadow = true;
      g.add(leg);
    }
  }
  const stretcher = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.08, td * 0.78, 2, 0.01), darkWoodMat);
  stretcher.position.y = 0.24;
  g.add(stretcher);

  // Unrolled curled paper map / ledger resting on table
  const paperMat = new THREE.MeshStandardMaterial({
    color: archetype === 'infirmary' ? 0xd2cfc4 : 0xcbb692,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const mapGeo = new THREE.PlaneGeometry(0.56, 0.74, 8, 8);
  mapGeo.rotateX(-Math.PI / 2);
  const mp = mapGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < mp.count; i++) {
    const z = mp.getZ(i);
    const curl = Math.abs(z) > 0.3 ? Math.pow((Math.abs(z) - 0.3) / 0.07, 2) * 0.038 : 0;
    mp.setY(i, curl + Math.sin(mp.getX(i) * 8) * 0.004);
  }
  mapGeo.computeVertexNormals();
  const mapMesh = new THREE.Mesh(mapGeo, paperMat);
  mapMesh.position.set(-0.08, th + 0.046, -0.35);
  mapMesh.rotation.y = 0.14;
  g.add(mapMesh);

  // Brass hurricane lamp sitting near north end of table
  const lamp = buildHurricaneLamp(brassMat, clearGlass, 1.4);
  lamp.group.position.set(0.28, th + 0.042, -0.68);
  g.add(lamp.group);

  // Wet translucent glass bottles (amber & emerald)
  const botGeo = latheProp(
    [
      [0.04, 0],
      [0.042, 0.18],
      [0.016, 0.24],
      [0.017, 0.30],
    ],
    12
  );
  const b1 = new THREE.Mesh(botGeo, glassAmber);
  b1.position.set(0.32, th + 0.042, 0.42);
  g.add(b1);
  const b2 = new THREE.Mesh(botGeo, glassGreen);
  b2.position.set(0.20, th + 0.042, 0.56);
  b2.scale.setScalar(0.84);
  g.add(b2);

  // Enamel tin coffee mug
  const mugMat = new THREE.MeshStandardMaterial({ color: 0x3b4d5a, roughness: 0.36, metalness: 0.35 });
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.095, 12, 1, true), mugMat);
  mug.position.set(-0.26, th + 0.09, 0.22);
  g.add(mug);

  // Open wooden toolbox / medical case
  const box = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.16, 0.52, 2, 0.014), archetype === 'infirmary' ? ironMat : darkWoodMat);
  box.position.set(0.18, th + 0.122, 0.72);
  box.rotation.y = -0.22;
  g.add(box);

  return { group: g, lampFlame: lamp.flameHandle };
}

/**
 * Builds sculpted split firewood log stack or iron stove cradle.
 */
function buildFirewoodStack(barkMat: THREE.Material, cutWoodMat: THREE.Material, rows = 3, cols = 5): THREE.Group {
  const g = new THREE.Group();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const logR = 0.068 + ((r * 7 + c * 3) % 3) * 0.012;
      const log = new THREE.Mesh(new THREE.CylinderGeometry(logR, logR * 1.06, 0.58, 7), barkMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(0, logR + r * 0.132, (c - (cols - 1) * 0.5) * 0.145 + (r % 2) * 0.04);
      log.castShadow = true;
      g.add(log);

      const endCap = new THREE.Mesh(new THREE.CircleGeometry(logR * 0.92, 7), cutWoodMat);
      endCap.rotation.y = -Math.PI / 2;
      endCap.position.set(-0.292, log.position.y, log.position.z);
      g.add(endCap);
    }
  }
  return g;
}

/**
 * Builds ALL 4 richly detailed, fully enterable cabins sharing exact dimensions & rotations with physics.ts!
 */
export function buildAllCabins(
  tex: TextureLibrary,
  matBank: MaterialBank,
  weatherUniforms?: WeatherSurfaceUniforms
): CabinsBundle {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(r: T): T => {
    disposables.push(r);
    return r;
  };

  // Dedicated high-craft interior PBR materials
  const plankMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.interiorPlanks.map,
      normalMap: tex.interiorPlanks.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: tex.interiorPlanks.roughnessMap,
      roughness: 0.91,
      metalness: 0.0,
    })
  );

  const logWallMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.logWall.map,
      normalMap: tex.logWall.normalMap,
      normalScale: new THREE.Vector2(0.62, 0.62),
      roughnessMap: tex.logWall.roughnessMap,
      roughness: 0.93,
      metalness: 0.0,
    })
  );

  const darkWoodMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x5c4636,
      map: tex.wood.map,
      normalMap: tex.wood.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.9,
      metalness: 0.0,
    })
  );

  const furnitureWoodMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xa07b5a,
      map: tex.wood.map,
      normalMap: tex.wood.normalMap,
      normalScale: new THREE.Vector2(0.52, 0.52),
      roughness: 0.82,
      metalness: 0.0,
    })
  );

  const fireplaceStoneMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x9c968b,
      map: tex.stone.map,
      normalMap: tex.stone.normalMap,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughness: 0.94,
      metalness: 0.0,
    })
  );

  if (weatherUniforms) {
    applyWeatherSurfaceUniforms(logWallMat, weatherUniforms, { porosity: 0.85, puddleAmount: 0.0, enableRipples: false });
    applyWeatherSurfaceUniforms(darkWoodMat, weatherUniforms, { porosity: 0.78, puddleAmount: 0.0, enableRipples: false });
    applyWeatherSurfaceUniforms(fireplaceStoneMat, weatherUniforms, { porosity: 0.65, puddleAmount: 0.0, enableRipples: false, enableCloudShadow: false });
  }

  const windowGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x6f8faf,
      roughness: 0.16,
      metalness: 0.08,
      transparent: true,
      opacity: 0.34,
      envMapIntensity: 1.45, // Crisp live IBL sky/cloud reflections in cabin windows
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      side: THREE.DoubleSide,
    })
  );
  if (weatherUniforms) {
    windowGlassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWeatherTime = weatherUniforms.uWeatherTime;
      shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec2 vWinUv;`
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
           vWinUv = uv;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWeatherTime;
           uniform float uRainIntensity;
           varying vec2 vWinUv;
           float cWinHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`
        )
        .replace(
          '#include <dithering_fragment>',
          `{
             float colId = floor(vWinUv.x * 22.0);
             float rnd = cWinHash(vec2(colId, 11.7));
             float spd = 0.42 + rnd * 0.58;
             float ry = fract(vWinUv.y + uWeatherTime * spd + rnd * 5.0);
             float streak = smoothstep(0.16, 0.0, abs(fract(vWinUv.x * 22.0) - 0.5))
                          * smoothstep(0.0, 0.07, ry) * smoothstep(0.45, 0.04, ry);
             float rVal = streak * uRainIntensity;
             gl_FragColor.rgb += vec3(0.18, 0.24, 0.34) * rVal;
             gl_FragColor.a = clamp(gl_FragColor.a + rVal * 0.22, 0.0, 0.92);
           }
           #include <dithering_fragment>`
        );
    };
    windowGlassMat.customProgramCacheKey = () => 'umbra_cabin_win_rain_v1';
  }

  const curtainMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3b2f2c,
      roughness: 0.96,
      side: THREE.DoubleSide,
    })
  );

  // Dedicated painterly nocturnal valley/pine oil canvas texture (replaces reused rug texture!)
  const paintCanvas = document.createElement('canvas');
  paintCanvas.width = 256;
  paintCanvas.height = 192;
  const pCtx = paintCanvas.getContext('2d');
  if (pCtx) {
    const grad = pCtx.createLinearGradient(0, 0, 0, 192);
    grad.addColorStop(0, '#101b2e');
    grad.addColorStop(0.52, '#223347');
    grad.addColorStop(0.72, '#3a4b55');
    grad.addColorStop(1, '#12171b');
    pCtx.fillStyle = grad;
    pCtx.fillRect(0, 0, 256, 192);
    // Pale misty moon halo
    const mGrad = pCtx.createRadialGradient(176, 48, 4, 176, 48, 42);
    mGrad.addColorStop(0, 'rgba(225,222,204,0.88)');
    mGrad.addColorStop(0.35, 'rgba(165,180,192,0.32)');
    mGrad.addColorStop(1, 'rgba(165,180,192,0)');
    pCtx.fillStyle = mGrad;
    pCtx.fillRect(110, 0, 130, 110);
    // Distant mountain ridge
    pCtx.fillStyle = '#182433';
    pCtx.beginPath();
    pCtx.moveTo(0, 118);
    pCtx.lineTo(42, 82);
    pCtx.lineTo(96, 108);
    pCtx.lineTo(148, 74);
    pCtx.lineTo(212, 98);
    pCtx.lineTo(256, 86);
    pCtx.lineTo(256, 192);
    pCtx.lineTo(0, 192);
    pCtx.closePath();
    pCtx.fill();
    // Dark foreground pine silhouettes
    pCtx.fillStyle = '#0d1417';
    for (let i = 0; i < 14; i++) {
      const tx = i * 20 + ((i * 13) % 9);
      const th = 42 + ((i * 23) % 38);
      pCtx.beginPath();
      pCtx.moveTo(tx, 145 - th);
      pCtx.lineTo(tx - 11, 148);
      pCtx.lineTo(tx + 11, 148);
      pCtx.closePath();
      pCtx.fill();
    }
    // Misty dark lake strip with faint amber cabin reflection
    pCtx.fillStyle = '#1c2a34';
    pCtx.fillRect(0, 142, 256, 50);
    const refGrad = pCtx.createRadialGradient(84, 152, 2, 84, 156, 30);
    refGrad.addColorStop(0, 'rgba(218,144,68,0.55)');
    refGrad.addColorStop(1, 'rgba(218,144,68,0)');
    pCtx.fillStyle = refGrad;
    pCtx.fillRect(46, 142, 76, 40);
    // Warm aged oil varnish vignette
    const vig = pCtx.createRadialGradient(128, 96, 46, 128, 96, 155);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(20,14,8,0.52)');
    pCtx.fillStyle = vig;
    pCtx.fillRect(0, 0, 256, 192);
  }
  const paintingTex = track(new THREE.CanvasTexture(paintCanvas));
  paintingTex.colorSpace = THREE.SRGBColorSpace;
  const paintingMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: paintingTex,
      roughness: 0.78,
      metalness: 0.0,
    })
  );

  const rugMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.wovenRug.map,
      normalMap: tex.wovenRug.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: tex.wovenRug.roughnessMap,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.DoubleSide,
    })
  );

  const plasterMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd9d5c8,
      map: tex.agedPlaster.map,
      normalMap: tex.agedPlaster.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: tex.agedPlaster.roughnessMap,
      roughness: 0.96,
      metalness: 0.0,
    })
  );

  const glassAmber = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xc27b2b,
      roughness: 0.14,
      metalness: 0.05,
      transparent: true,
      opacity: 0.72,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    })
  );

  const glassGreen = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x3b6e52,
      roughness: 0.14,
      metalness: 0.05,
      transparent: true,
      opacity: 0.74,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    })
  );

  const mattressMat = track(new THREE.MeshStandardMaterial({ color: 0xa49b89, roughness: 0.96 }));
  const blanketRanger = track(new THREE.MeshStandardMaterial({ color: 0x455846, roughness: 0.96 }));
  const blanketCrimson = track(new THREE.MeshStandardMaterial({ color: 0x6b2f2a, roughness: 0.96 }));
  const pillowMat = track(new THREE.MeshStandardMaterial({ color: 0xbcb5a6, roughness: 0.96 }));
  const boneMat = track(new THREE.MeshStandardMaterial({ color: 0xc2b69f, roughness: 0.72 }));
  const cutWoodMat = track(new THREE.MeshStandardMaterial({ color: 0x9c7b52, roughness: 0.9 }));
  const emberMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x2a1408,
      emissive: 0xff5a18,
      emissiveIntensity: 2.2,
      roughness: 0.9,
    })
  );
  const bookMats = [
    track(new THREE.MeshStandardMaterial({ color: 0x5c2620, roughness: 0.9 })),
    track(new THREE.MeshStandardMaterial({ color: 0x2b3e30, roughness: 0.9 })),
    track(new THREE.MeshStandardMaterial({ color: 0x2b3346, roughness: 0.9 })),
    track(new THREE.MeshStandardMaterial({ color: 0x6e5130, roughness: 0.9 })),
  ];

  const { centerX, halfW, halfD, wallThick, wallHeight, floorY, doorHalfW, doorHeight } = CABIN_DIM;
  const frontX = centerX - halfW;
  const backX = centerX + halfW;
  const sideFlankLen = halfD - doorHalfW;

  const root = new THREE.Group();
  const animatedCabins: AnimatedCabin[] = [];

  CABIN_SPECS.forEach((spec, cIdx) => {
    const g = new THREE.Group();
    const gy = groundHeightAt(spec.x, spec.z);
    g.position.set(spec.x, gy, spec.z);
    g.rotation.y = spec.rotY;
    root.add(g);

    const wallMat = spec.archetype === 'infirmary' ? plasterMat : logWallMat;

    // 1. Riverstone foundation piers & perimeter skirting
    const found = new THREE.Mesh(
      new RoundedBoxGeometry(halfW * 2 + 2.8, floorY + 0.35, halfD * 2 + 0.7, 2, 0.06),
      matBank.darkStone
    );
    found.position.set(centerX - 1.15, floorY * 0.5 - 0.16, 0);
    found.receiveShadow = true;
    found.castShadow = true;
    g.add(found);

    // Wide-plank interior floor slab
    const floor = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.1, 0.08, halfD * 2 + 0.1), plankMat);
    floor.position.set(centerX, floorY, 0);
    floor.receiveShadow = true;
    g.add(floor);

    // Raised front porch deck (-X) + wide timber steps down to gravel
    const porch = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.12, halfD * 2 + 0.3), matBank.wood);
    porch.position.set(frontX - 1.25, floorY - 0.02, 0);
    porch.receiveShadow = true;
    g.add(porch);
    const step1 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 2.75), darkWoodMat);
    step1.position.set(frontX - 2.65, floorY * 0.52, 0);
    step1.receiveShadow = true;
    g.add(step1);

    // 2. Real HOLLOW walls around 2.3m open front doorway + open framed windows!
    const addWall = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, m: THREE.Material = wallMat) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
      mesh.position.set(lx, ly, lz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    };

    const wallMidY = floorY + wallHeight * 0.5;
    // Back east solid wall
    addWall(backX, wallMidY, 0, wallThick, wallHeight, halfD * 2 + wallThick);
    // North & south side walls split slightly for real open window holes looking out at the rain!
    for (const sz of [-1, 1]) {
      const wz = sz * halfD;
      // Lower wainscot wall below windows
      addWall(centerX, floorY + 0.65, wz, halfW * 2, 1.3, wallThick);
      // Upper wall lintel above windows
      addWall(centerX, floorY + wallHeight - 0.65, wz, halfW * 2, 1.3, wallThick);
      // Flanks around centered 1.8m window opening
      addWall(centerX - 2.4, floorY + 1.95, wz, 3.0, 1.3, wallThick);
      addWall(centerX + 2.4, floorY + 1.95, wz, 3.0, 1.3, wallThick);
      // Window frame sill, cross mullions, wet translucent glass pane & draped side curtains
      addWall(centerX, floorY + 1.32, wz, 1.9, 0.08, wallThick + 0.14, darkWoodMat);
      addWall(centerX, floorY + 2.58, wz, 1.9, 0.08, wallThick + 0.12, darkWoodMat);
      addWall(centerX, floorY + 1.95, wz, 0.06, 1.25, 0.08, darkWoodMat);
      addWall(centerX, floorY + 1.95, wz, 1.8, 0.06, 0.08, darkWoodMat);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.78, 1.22), windowGlassMat);
      pane.position.set(centerX, floorY + 1.95, wz);
      g.add(pane);
      const curtainZ = wz - sz * (wallThick * 0.5 + 0.06);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.35, 6), matBank.rustIron);
      rod.rotation.z = Math.PI * 0.5;
      rod.position.set(centerX, floorY + 2.68, curtainZ);
      g.add(rod);
      for (const cxOff of [-0.95, 0.95]) {
        const drape = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 1.48, 3, 2), curtainMat);
        drape.position.set(centerX + cxOff, floorY + 1.92, curtainZ);
        g.add(drape);
      }
    }

    // Front west wall left & right flanks around wide clear 2.3m open doorway!
    addWall(frontX, wallMidY, -(doorHalfW + sideFlankLen * 0.5), wallThick, wallHeight, sideFlankLen);
    addWall(frontX, wallMidY, +(doorHalfW + sideFlankLen * 0.5), wallThick, wallHeight, sideFlankLen);
    // Header lintel above open doorway
    addWall(frontX, floorY + doorHeight + (wallHeight - doorHeight) * 0.5, 0, wallThick, wallHeight - doorHeight, doorHalfW * 2 + 0.1);
    // Thick door jamb trim posts
    for (const dz of [-doorHalfW, doorHalfW]) {
      addWall(frontX, floorY + doorHeight * 0.5, dz, wallThick + 0.1, doorHeight, 0.12, darkWoodMat);
    }

    // Heavy overlapping corner saddle-notched log trims
    for (const sx of [frontX, backX]) {
      for (const sz of [-halfD, halfD]) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, wallHeight + 0.2, 8), matBank.bark);
        log.position.set(sx, wallMidY, sz);
        log.castShadow = true;
        g.add(log);
      }
    }

    // Propped-open wooden plank front door on rusty iron strap hinges (leaves doorway 100% clear!)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(frontX + 0.12, floorY, -doorHalfW + 0.06);
    doorPivot.rotation.y = -2.05; // swung wide open inward against north-front wall
    const doorPanel = new THREE.Mesh(new RoundedBoxGeometry(0.1, doorHeight - 0.08, 1.15, 2, 0.012), darkWoodMat);
    doorPanel.position.set(0, (doorHeight - 0.08) * 0.5, 0.58);
    doorPanel.castShadow = true;
    doorPivot.add(doorPanel);
    for (const hy of [0.55, 1.95]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.72), matBank.rustIron);
      strap.position.set(0, hy, 0.36);
      doorPivot.add(strap);
    }
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), matBank.brass);
    knob.position.set(-0.08, 1.05, 1.0);
    doorPivot.add(knob);
    g.add(doorPivot);

    // 3. Exposed interior timber A-frame roof rafters + ridge beam + shingle pitched roof
    const ridgeY = floorY + wallHeight + 1.55;
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 3.2, 0.24, 0.22), darkWoodMat);
    ridge.position.set(centerX - 1.0, ridgeY - 0.1, 0);
    g.add(ridge);

    for (let i = 0; i < 5; i++) {
      const rx = frontX + 0.35 + (i / 4) * (halfW * 2 - 0.7);
      // Horizontal tie-beam visible right overhead inside cabin!
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, halfD * 2 + 0.1), darkWoodMat);
      tie.position.set(rx, floorY + wallHeight - 0.08, 0);
      g.add(tie);
      for (const sz of [-1, 1]) {
        const rafter = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 4.35), darkWoodMat);
        rafter.position.set(rx, floorY + wallHeight + 0.65, sz * 1.9);
        rafter.rotation.x = sz * 0.44;
        g.add(rafter);
      }
    }

    // Exterior gable shingle slopes overhanging front porch + dark tongue-and-groove interior ceiling sheathing
    for (const sz of [-1, 1]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 3.6, 0.22, 4.85), matBank.roofShingle);
      roof.position.set(centerX - 1.0, floorY + wallHeight + 0.85, sz * 2.02);
      roof.rotation.x = sz * 0.44;
      roof.castShadow = true;
      roof.receiveShadow = true;
      g.add(roof);

      const ceiling = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.2, 0.08, 4.4), darkWoodMat);
      ceiling.position.set(centerX, floorY + wallHeight + 0.72, sz * 1.96);
      ceiling.rotation.x = sz * 0.44;
      ceiling.receiveShadow = true;
      g.add(ceiling);
    }

    // Front gable triangle infill (above open doorway lintel)
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-halfD - 0.2, 0);
    gableShape.lineTo(halfD + 0.2, 0);
    gableShape.lineTo(0, 1.6);
    gableShape.closePath();
    const gableGeo = track(new THREE.ExtrudeGeometry(gableShape, { depth: wallThick, bevelEnabled: false }));
    gableGeo.rotateY(Math.PI / 2);
    for (const gx of [frontX - wallThick * 0.5, backX - wallThick * 0.5]) {
      const gab = new THREE.Mesh(gableGeo, wallMat);
      gab.position.set(gx, floorY + wallHeight - 0.02, 0);
      g.add(gab);
    }

    // Porch posts with diagonal knee-braces & exterior side railings
    for (const pz of [-3.1, 3.1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, wallHeight - 0.15, 8), darkWoodMat);
      post.position.set(frontX - 2.1, floorY + (wallHeight - 0.15) * 0.5, pz);
      post.castShadow = true;
      g.add(post);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.1), darkWoodMat);
      brace.position.set(frontX - 1.8, floorY + wallHeight - 0.65, pz);
      brace.rotation.z = -0.68;
      g.add(brace);
    }
    for (const sz of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.1, 0.12), darkWoodMat);
      rail.position.set(frontX - 1.05, floorY + 0.95, sz * 3.1);
      g.add(rail);
    }

    // Exterior porch props: rainwater barrel, split firewood stack, rustic porch bench
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.33, 0.88, 14), matBank.rustIron);
    barrel.position.set(frontX - 1.5, floorY + 0.44, 2.55);
    barrel.castShadow = true;
    g.add(barrel);
    const porchWood = buildFirewoodStack(matBank.bark, cutWoodMat, 3, 5);
    porchWood.position.set(frontX - 0.72, floorY + 0.02, -2.65);
    porchWood.rotation.y = Math.PI * 0.5;
    g.add(porchWood);

    // 4. === INTERIOR SCULPTED FURNISHINGS ===

    // 4A. Vintage Woven Mountain Rug centered on aged wide-plank floorboards
    const rugGeo = new THREE.PlaneGeometry(3.55, 2.55, 8, 6);
    rugGeo.rotateX(-Math.PI / 2);
    const rp = rugGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rp.count; i++) {
      const rx = rp.getX(i);
      const rz = rp.getZ(i);
      const curl = rx < -1.5 && rz > 0.95 ? 0.045 : 0;
      rp.setY(i, curl + Math.sin(rx * 3.2 + rz * 2.1) * 0.004);
    }
    rugGeo.computeVertexNormals();
    const rug = new THREE.Mesh(rugGeo, rugMat);
    rug.position.set(centerX - 0.45, floorY + 0.052, -0.2);
    rug.rotation.y = 0.06;
    rug.receiveShadow = true;
    g.add(rug);

    // 4B. Built-in Fieldstone Hearth / Cast-Iron Woodstove + Chimney + Glowing Flickering Embers!
    const hearthX = backX - 0.72;
    const hearthZ = -1.9;
    const hearthApron = new THREE.Mesh(new RoundedBoxGeometry(1.42, 0.2, 2.05, 2, 0.03), matBank.darkStone);
    hearthApron.position.set(hearthX, floorY + 0.1, hearthZ);
    hearthApron.receiveShadow = true;
    g.add(hearthApron);

    if (spec.archetype === 'lumber' || spec.archetype === 'infirmary') {
      // Heavy cast-iron potbelly woodstove + rising iron stovepipe
      const stove = new THREE.Mesh(
        latheProp(
          [
            [0.36, 0],
            [0.42, 0.35],
            [0.38, 0.78],
            [0.44, 0.88],
            [0.14, 1.05],
          ],
          14
        ),
        matBank.rustIron
      );
      stove.position.set(hearthX, floorY + 0.2, hearthZ);
      stove.castShadow = true;
      g.add(stove);
      const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 4.4, 10), matBank.rustIron);
      flue.position.set(hearthX, floorY + 3.2, hearthZ);
      g.add(flue);
    } else {
      // Tall sculpted matte riverstone fireplace with recessed firebox, timber mantel & rising stone chimney
      const fLeft = new THREE.Mesh(new RoundedBoxGeometry(0.85, 1.65, 0.48, 2, 0.05), fireplaceStoneMat);
      fLeft.position.set(hearthX + 0.1, floorY + 0.92, hearthZ - 0.62);
      g.add(fLeft);
      const fRight = fLeft.clone();
      fRight.position.z = hearthZ + 0.62;
      g.add(fRight);
      const hood = new THREE.Mesh(new RoundedBoxGeometry(0.95, 3.8, 1.72, 2, 0.06), fireplaceStoneMat);
      hood.position.set(hearthX + 0.16, floorY + 3.5, hearthZ);
      hood.castShadow = true;
      g.add(hood);
      const mantel = new THREE.Mesh(new RoundedBoxGeometry(1.08, 0.14, 1.98, 2, 0.025), darkWoodMat);
      mantel.position.set(hearthX + 0.02, floorY + 1.78, hearthZ);
      g.add(mantel);
      // Brass candlesticks resting on mantel
      for (const mz of [-0.62, 0.62]) {
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.048, 0.22, 8), matBank.brass);
        stick.position.set(hearthX - 0.12, floorY + 1.96, hearthZ + mz);
        g.add(stick);
        const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.12, 6), pillowMat);
        wax.position.set(hearthX - 0.12, floorY + 2.12, hearthZ + mz);
        g.add(wax);
      }
      // Wrought-iron fireplace grate bars
      for (let b = -2; b <= 2; b++) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.36, 6), matBank.rustIron);
        bar.position.set(hearthX - 0.32, floorY + 0.36, hearthZ + b * 0.18);
        g.add(bar);
      }
    }

    // Glowing stacked charred logs & pulsing ember coal bed + subtle flame tongues
    const emberMesh = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), emberMat.clone());
    emberMesh.scale.set(0.95, 0.35, 1.15);
    emberMesh.position.set(hearthX - 0.08, floorY + 0.28, hearthZ);
    g.add(emberMesh);
    for (let i = 0; i < 3; i++) {
      const fLog = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.68, 7), matBank.bark);
      fLog.rotation.set(0.15, (i - 1) * 0.42, Math.PI / 2 - 0.22);
      fLog.position.set(hearthX - 0.05, floorY + 0.36 + i * 0.04, hearthZ);
      g.add(fLog);
      const tongue = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.28 + (i % 2) * 0.1, 6), matBank.lanternFlame);
      tongue.position.set(hearthX - 0.06, floorY + 0.48 + (i % 2) * 0.04, hearthZ + (i - 1) * 0.14);
      g.add(tongue);
    }

    // Warm interior hearth bounce PointLight (engine dynamically toggles nearest 2 cabins active for smooth mobile FPS!)
    const emberLight = new THREE.PointLight(0xff8c3a, 14, 15, 1.55);
    emberLight.position.set(hearthX - 0.55, floorY + 1.25, hearthZ);
    emberLight.castShadow = false;
    g.add(emberLight);

    // Extra split firewood stacked right beside hearth
    const indoorWood = buildFirewoodStack(matBank.bark, cutWoodMat, 3, 4);
    indoorWood.position.set(hearthX - 0.1, floorY + 0.02, hearthZ - 1.25);
    g.add(indoorWood);

    // 4C. Heavy Carved Workbench / Map Table + Clutter Props (center-east)
    const table = buildWorkbenchTable(
      spec.archetype,
      furnitureWoodMat,
      darkWoodMat,
      matBank.brass,
      matBank.rustIron,
      glassAmber,
      matBank.lanternGlass,
      glassGreen,
      matBank.lanternFlame
    );
    table.group.position.set(centerX + 0.5, floorY + 0.04, 0.65);
    g.add(table.group);

    // Hand-crafted slatted chair pulled slightly askew beside table
    const chair = buildSculptedChair(furnitureWoodMat, darkWoodMat);
    chair.position.set(centerX - 0.42, floorY + 0.04, 0.55);
    chair.rotation.y = Math.PI * 0.42;
    g.add(chair);

    // 4D. Sculpted Bed / Infirmary Cot (back-south-west corner)
    const bed = buildSculptedBed(
      spec.archetype === 'infirmary' ? matBank.rustIron : darkWoodMat,
      mattressMat,
      spec.archetype === 'hunter' || spec.archetype === 'infirmary' ? blanketCrimson : blanketRanger,
      pillowMat,
      spec.archetype === 'infirmary'
    );
    bed.position.set(centerX - 1.15, floorY + 0.04, 2.35);
    g.add(bed);

    // 4E. Floor-to-Ceiling Apothecary / Supply Shelving Unit against back wall
    const shelf = buildApothecaryShelf(
      furnitureWoodMat,
      darkWoodMat,
      glassAmber,
      glassGreen,
      matBank.rustIron,
      bookMats,
      cIdx * 17 + 5
    );
    shelf.position.set(backX - 0.46, floorY + 0.04, 1.85);
    shelf.rotation.y = -Math.PI / 2;
    g.add(shelf);

    // 4F. Wall Trophy / Crooked Framed Painting & Coat Hooks
    if (spec.archetype === 'ranger' || spec.archetype === 'hunter') {
      const mount = buildAntlerMount(darkWoodMat, boneMat);
      mount.position.set(backX - 0.25, floorY + 2.55, -1.9);
      mount.rotation.y = -Math.PI / 2;
      g.add(mount);
    }
    const frame = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.72, 0.96, 2, 0.01), darkWoodMat);
    frame.position.set(backX - 0.22, floorY + 2.15, 0.2);
    frame.rotation.x = 0.07; // slightly crooked for eerie horror mood
    g.add(frame);
    const canvasImg = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.6), paintingMat);
    canvasImg.rotation.y = -Math.PI / 2;
    canvasImg.position.set(backX - 0.256, floorY + 2.15, 0.2);
    canvasImg.rotation.x = 0.07;
    g.add(canvasImg);

    // 4G. Hanging Swaying Wrought-Iron Ceiling Lantern suspended from center ridge beam!
    const ceilingLanternPivot = new THREE.Group();
    ceilingLanternPivot.position.set(centerX - 0.3, ridgeY - 0.22, -0.15);
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.55, 6), matBank.rustIron);
    chain.position.y = -0.77;
    ceilingLanternPivot.add(chain);
    const ceilLamp = buildHurricaneLamp(matBank.brass, matBank.lanternGlass, cIdx * 2.1 + 0.7);
    ceilLamp.group.position.y = -1.86;
    ceilingLanternPivot.add(ceilLamp.group);
    g.add(ceilingLanternPivot);

    // Extra corner wooden shipping crates
    for (let k = 0; k < 2; k++) {
      const crate = new THREE.Mesh(new RoundedBoxGeometry(0.68, 0.56, 0.68, 2, 0.015), darkWoodMat);
      crate.position.set(backX - 0.85, floorY + 0.32 + k * 0.56, 2.88);
      crate.rotation.y = k * 0.24;
      crate.castShadow = true;
      g.add(crate);
    }

    animatedCabins.push({
      spec,
      root: g,
      emberLight,
      emberMesh,
      ceilingLanternPivot,
      lampFlames: [table.lampFlame, ceilLamp.flameHandle],
      baseEmberIntensity: 14,
      phase: cIdx * 1.9,
    });
  });

  return {
    group: root,
    cabins: animatedCabins,
    dispose: () => {
      for (const c of animatedCabins) {
        for (const f of c.lampFlames) f.dispose();
      }
      for (const d of disposables) d.dispose();
    },
  };
}
