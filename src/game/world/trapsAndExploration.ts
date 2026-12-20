/**
 * Hyperrealistic 3D PBR forest traps & trailside exploration vignettes.
 * - Traps (bear_trap, tripwire, stake_pit) stay unbatched so their jaws, wires,
 *   and camouflaged lids animate smoothly via update(dt) when sprung or disarmed.
 * - Trailside markers & vignettes (mossy cairns, tattered crimson ribbons, carved
 *   directional signposts, spoked overturned wagon, voussoir stone boundary arch,
 *   hunter's lean-to shelter, pilgrim milestone obelisks & bog culverts) guide the
 *   player organically through the valley without glowing UI breadcrumbs.
 */

import * as THREE from 'three';
import type { TextureLibrary } from '../textures';
import { applyWeatherSurfaceUniforms, type WeatherSurfaceUniforms } from '../atmosphere/surfaceWetness';
import { getGroundHeight } from './terrainField';
import { getTrailSegments } from './splinesAndWater';
import { createMulberry32 } from './seed';
import { WORLD_TRAP_DEFS, type TrapDef, type TrapStatus } from './trapLogic';

export interface TrapVisualHandle {
  def: TrapDef;
  group: THREE.Group;
  setVisualState: (status: TrapStatus) => void;
  updateAnim?: (dt: number) => void;
}

export interface TrapsAndVignettesBundle {
  trapsGroup: THREE.Group;
  vignettesGroup: THREE.Group;
  trapHandles: Map<string, TrapVisualHandle>;
  update: (dt: number) => void;
  dispose: () => void;
}

function makeBoxUV(w: number, h: number, d: number, tileU = 1.6, tileV = 1.2): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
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
    const base = f * 4;
    for (let i = 0; i < 4; i++) {
      uv.setXY(base + i, uv.getX(base + i) * (su / tileU), uv.getY(base + i) * (sv / tileV));
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** Weathered carved wood trail arrow sign canvas texture. */
function makeWaypostSignTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#534131';
  ctx.fillRect(0, 0, 256, 64);
  // Subtle wood grain
  ctx.fillStyle = 'rgba(20, 14, 9, 0.25)';
  for (let y = 0; y < 64; y += 4) ctx.fillRect(0, y, 256, 1.5);
  ctx.strokeStyle = 'rgba(26, 18, 12, 0.8)';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 252, 60);
  // Faded painted Spanish destination lettering
  ctx.fillStyle = 'rgba(218, 206, 182, 0.82)';
  ctx.font = 'bold 20px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 122, 33);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildTrapsAndExploration(
  textures: TextureLibrary,
  weatherUniforms: WeatherSurfaceUniforms
): TrapsAndVignettesBundle {
  const trapsGroup = new THREE.Group();
  trapsGroup.name = 'ForestTraps';

  const vignettesGroup = new THREE.Group();
  vignettesGroup.name = 'TrailVignettes';

  const trapHandles = new Map<string, TrapVisualHandle>();
  const updaters: Array<(dt: number) => void> = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const rustMat = new THREE.MeshStandardMaterial({
    map: textures.rustMetal.map,
    normalMap: textures.rustMetal.normalMap,
    roughnessMap: textures.rustMetal.roughnessMap,
    roughness: 0.72,
    metalness: 0.8,
    color: 0x5c3e32,
  });
  applyWeatherSurfaceUniforms(rustMat, weatherUniforms, { porosity: 0.35, puddleAmount: 0.08, variantId: 'tr_rust' });

  const steelEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x9aa0a6,
    roughness: 0.34,
    metalness: 0.92,
  });

  const stakeMat = new THREE.MeshStandardMaterial({
    map: textures.bark.map,
    normalMap: textures.bark.normalMap,
    roughness: 0.94,
    color: 0x564130,
  });

  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x867e72,
    roughness: 0.42,
    metalness: 0.86,
  });

  const leafCoverMat = new THREE.MeshStandardMaterial({
    map: textures.soil.map,
    normalMap: textures.soil.normalMap,
    roughness: 0.96,
    color: 0x453d2e,
  });

  const dirtBedMat = new THREE.MeshStandardMaterial({
    map: textures.soil.map,
    roughness: 0.98,
    color: 0x262018,
  });

  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    roughnessMap: textures.stone.roughnessMap,
    roughness: 0.95,
    color: 0x6c726b,
  });
  applyWeatherSurfaceUniforms(stoneMat, weatherUniforms, { porosity: 0.88, puddleAmount: 0.06, variantId: 'vg_stone' });

  const woodMat = new THREE.MeshStandardMaterial({
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    roughnessMap: textures.wood.roughnessMap,
    roughness: 0.93,
    color: 0x6b5642,
  });
  applyWeatherSurfaceUniforms(woodMat, weatherUniforms, { porosity: 0.88, puddleAmount: 0.05, variantId: 'vg_wood' });

  const ribbonMat = new THREE.MeshStandardMaterial({
    map: textures.cargoFabric.map,
    color: 0x7d2922,
    roughness: 0.96,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.bark.map,
    normalMap: textures.bark.normalMap,
    roughness: 0.95,
    color: 0x5d4b3a,
  });

  const tinMat = new THREE.MeshStandardMaterial({
    map: textures.rustMetal.map,
    color: 0x8e8071,
    roughness: 0.48,
    metalness: 0.82,
  });

  disposables.push(
    rustMat,
    steelEdgeMat,
    stakeMat,
    wireMat,
    leafCoverMat,
    dirtBedMat,
    stoneMat,
    woodMat,
    ribbonMat,
    barkMat,
    tinMat
  );

  // =========================================================================
  // 1. HYPERREALISTIC 3D TRAPS WITH SMOOTH SNAP/DISARM ANIMATION
  // =========================================================================
  const toothGeo = new THREE.ConeGeometry(0.022, 0.065, 4);
  const chainLinkGeo = new THREE.TorusGeometry(0.032, 0.008, 4, 8);
  disposables.push(toothGeo, chainLinkGeo);

  for (const def of WORLD_TRAP_DEFS) {
    const gy = getGroundHeight(def.x, def.z);
    const tg = new THREE.Group();
    tg.position.set(def.x, gy, def.z);
    tg.rotation.y = def.rotY;
    trapsGroup.add(tg);

    if (def.kind === 'bear_trap') {
      // Recessed disturbed dirt mound ring around trap frame
      const mound = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.62, 0.035, 14), dirtBedMat);
      mound.position.y = 0.015;
      mound.receiveShadow = true;
      tg.add(mound);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.37, 0.045, 14), rustMat);
      base.position.y = 0.035;
      base.receiveShadow = true;
      tg.add(base);

      // Crossed frame bar & pressure pan with latch dog
      const frameBar = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.035, 0.09), rustMat);
      frameBar.position.y = 0.04;
      tg.add(frameBar);

      const pan = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.15, 0.035, 12), steelEdgeMat);
      pan.position.y = 0.068;
      tg.add(pan);

      // Jaw pivots with SERRATED triangular steel teeth around both jaws
      const buildJawPivot = (flipY: number) => {
        const pivot = new THREE.Group();
        pivot.position.y = 0.068;
        pivot.rotation.y = flipY;
        const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.03, 6, 16, Math.PI), steelEdgeMat);
        jaw.castShadow = true;
        pivot.add(jaw);
        // 7 sharp forged teeth around each semicircle
        for (let t = 1; t <= 7; t++) {
          const a = (t / 8) * Math.PI;
          const tooth = new THREE.Mesh(toothGeo, steelEdgeMat);
          tooth.position.set(Math.cos(a) * 0.33, Math.sin(a) * 0.33, -0.045);
          tooth.rotation.x = -Math.PI * 0.5;
          pivot.add(tooth);
        }
        return pivot;
      };

      const jawLPivot = buildJawPivot(0);
      const jawRPivot = buildJawPivot(Math.PI);
      jawLPivot.rotation.x = Math.PI * 0.45;
      jawRPivot.rotation.x = Math.PI * 0.45;
      tg.add(jawLPivot, jawRPivot);

      // Twin curved coil/leaf spring shackles flanking pivot bolts
      for (const sx of [-0.43, 0.43]) {
        const spring = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.065, 0.12), rustMat);
        spring.position.set(sx, 0.055, 0);
        tg.add(spring);
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.09, 6), steelEdgeMat);
        bolt.position.set(sx * 0.78, 0.068, 0);
        tg.add(bolt);
      }

      // Anchor chain leading to hammered iron ground stake!
      for (let l = 0; l < 6; l++) {
        const link = new THREE.Mesh(chainLinkGeo, rustMat);
        link.position.set(0.49 + l * 0.075, 0.028, 0.04 + Math.sin(l) * 0.03);
        link.rotation.y = l % 2 === 0 ? 0.2 : Math.PI * 0.5;
        link.rotation.x = Math.PI * 0.45;
        tg.add(link);
      }
      const anchorStake = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.018, 0.26, 6), rustMat);
      anchorStake.position.set(0.95, 0.1, 0.06);
      anchorStake.rotation.z = -0.22;
      tg.add(anchorStake);

      let targetJaw = Math.PI * 0.45;
      let curJaw = Math.PI * 0.45;
      let targetTilt = 0;
      let curTilt = 0;

      const setVisualState = (status: TrapStatus) => {
        if (status === 'armed') {
          targetJaw = Math.PI * 0.45;
          pan.position.y = 0.068;
          targetTilt = 0;
        } else if (status === 'sprung') {
          targetJaw = 0.12;
          pan.position.y = 0.03;
          targetTilt = 0;
        } else {
          targetJaw = 0.18;
          pan.position.y = 0.025;
          targetTilt = 0.18;
        }
      };

      const updateAnim = (dt: number) => {
        const rate = targetJaw < curJaw ? 26 : 10; // Snaps shut violently, resets gently
        curJaw += (targetJaw - curJaw) * Math.min(1, dt * rate);
        curTilt += (targetTilt - curTilt) * Math.min(1, dt * 8);
        jawLPivot.rotation.x = curJaw;
        jawRPivot.rotation.x = curJaw;
        tg.rotation.z = curTilt;
      };
      updaters.push(updateAnim);
      trapHandles.set(def.id, { def, group: tg, setVisualState, updateAnim });
    } else if (def.kind === 'tripwire') {
      // Twin lashed mossy wooden stakes holding taut braided wire + tin-can rattle warning clue!
      for (const sx of [-1.25, 1.25]) {
        const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.058, 0.88, 6), stakeMat);
        stake.position.set(sx, 0.36, 0);
        stake.rotation.z = sx > 0 ? -0.09 : 0.09;
        stake.castShadow = true;
        tg.add(stake);

        // Twine lashing collar
        const lash = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.012, 5, 8), dirtBedMat);
        lash.rotation.x = Math.PI / 2;
        lash.position.set(sx, 0.28, 0);
        tg.add(lash);

        // Concealed angled iron spike board behind stake
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.26, 5), rustMat);
        spike.position.set(sx * 0.88, 0.18, 0.22);
        spike.rotation.x = 0.52;
        tg.add(spike);
      }
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 2.52, 6), wireMat);
      wire.rotation.z = Math.PI / 2;
      wire.position.set(0, 0.28, 0);
      tg.add(wire);

      // Subtle hanging rusted tin can clue near right stake
      const tinCan = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.11, 8), tinMat);
      tinCan.position.set(0.95, 0.21, 0);
      tg.add(tinCan);

      let targetY = 0.28;
      let curY = 0.28;
      let targetCanZ = 0;

      const setVisualState = (status: TrapStatus) => {
        if (status === 'armed') {
          wire.visible = true;
          tinCan.visible = true;
          targetY = 0.28;
          wire.rotation.x = 0;
          targetCanZ = 0;
        } else if (status === 'sprung') {
          wire.visible = true;
          tinCan.visible = true;
          targetY = 0.045;
          wire.rotation.x = 0.35;
          targetCanZ = 0.9;
        } else {
          wire.visible = false;
          tinCan.visible = true;
          targetY = 0.05;
          targetCanZ = 1.45;
        }
      };

      const updateAnim = (dt: number) => {
        curY += (targetY - curY) * Math.min(1, dt * 18);
        wire.position.y = curY;
        tinCan.position.y = Math.max(0.055, curY - 0.07);
        tinCan.rotation.z += (targetCanZ - tinCan.rotation.z) * Math.min(1, dt * 12);
      };
      updaters.push(updateAnim);
      trapHandles.set(def.id, { def, group: tg, setVisualState, updateAnim });
    } else {
      // Camouflaged stake pit: timber log rim + deep void + uneven fire-hardened spikes + split twig lid
      for (const side of [-1, 1]) {
        const rimX = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 2.25, 6), stakeMat);
        rimX.rotation.z = Math.PI / 2;
        rimX.position.set(0, 0.06, side * 1.02);
        rimX.receiveShadow = true;
        tg.add(rimX);
        const rimZ = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 2.25, 6), stakeMat);
        rimZ.rotation.x = Math.PI / 2;
        rimZ.position.set(side * 1.02, 0.06, 0);
        rimZ.receiveShadow = true;
        tg.add(rimZ);
      }

      const pitVoid = new THREE.Mesh(
        new THREE.BoxGeometry(1.86, 0.08, 1.86),
        new THREE.MeshBasicMaterial({ color: 0x050608 })
      );
      pitVoid.position.y = 0.04;
      tg.add(pitVoid);

      const stakesGroup = new THREE.Group();
      for (let ix = -1; ix <= 1; ix++) {
        for (let iz = -1; iz <= 1; iz++) {
          const sh = 0.48 + ((ix + iz + 4) % 3) * 0.1;
          const st = new THREE.Mesh(new THREE.ConeGeometry(0.068, sh, 5), stakeMat);
          st.position.set(ix * 0.48 + (iz % 2) * 0.08, sh * 0.42, iz * 0.48);
          st.rotation.set(ix * 0.08, 0, iz * -0.07);
          stakesGroup.add(st);
        }
      }
      stakesGroup.visible = false;
      tg.add(stakesGroup);

      // Two hinged fractured camouflage lid halves with scattered twigs!
      const lidLPivot = new THREE.Group();
      lidLPivot.position.set(-0.92, 0.1, 0);
      const lidL = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.055, 1.88), leafCoverMat);
      lidL.position.x = 0.46;
      lidL.receiveShadow = true;
      lidLPivot.add(lidL);

      const lidRPivot = new THREE.Group();
      lidRPivot.position.set(0.92, 0.1, 0);
      const lidR = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.055, 1.88), leafCoverMat);
      lidR.position.x = -0.46;
      lidR.receiveShadow = true;
      lidRPivot.add(lidR);
      for (const lz of [-0.55, 0, 0.55]) {
        const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.88, 5), stakeMat);
        twig.rotation.z = Math.PI / 2;
        twig.position.set(0.45, 0.04, lz);
        lidLPivot.add(twig);
        const twig2 = twig.clone();
        twig2.position.x = -0.45;
        lidRPivot.add(twig2);
      }
      tg.add(lidLPivot, lidRPivot);

      let targetAngle = 0;
      let curAngle = 0;

      const setVisualState = (status: TrapStatus) => {
        if (status === 'armed') {
          lidLPivot.visible = true;
          lidRPivot.visible = true;
          stakesGroup.visible = false;
          targetAngle = 0;
        } else if (status === 'sprung') {
          lidLPivot.visible = true;
          lidRPivot.visible = true;
          stakesGroup.visible = true;
          targetAngle = 1.05; // Collapses inward exposing spikes!
        } else {
          lidLPivot.visible = false;
          lidRPivot.visible = false;
          stakesGroup.visible = true;
          targetAngle = 0;
        }
      };

      const updateAnim = (dt: number) => {
        curAngle += (targetAngle - curAngle) * Math.min(1, dt * 16);
        lidLPivot.rotation.z = -curAngle;
        lidRPivot.rotation.z = curAngle;
      };
      updaters.push(updateAnim);
      trapHandles.set(def.id, { def, group: tg, setVisualState, updateAnim });
    }
  }

  // =========================================================================
  // 2. SUBTLE TRAILSIDE MARKERS & STORYTELLING VIGNETTES
  // =========================================================================
  const rng = createMulberry32(44209);
  const segs = getTrailSegments();

  const stoneGeo = new THREE.DodecahedronGeometry(0.24, 0);
  const postGeo = new THREE.CylinderGeometry(0.055, 0.075, 1.55, 6);
  const ribbonGeo = new THREE.PlaneGeometry(0.18, 0.66);
  const duckGeo = makeBoxUV(1.75, 0.09, 0.34, 1.4, 0.6);

  let cairnCount = 0;
  let postCount = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
    if (len < 1) continue;
    const tx = (s.bx - s.ax) / len;
    const tz = (s.bz - s.az) / len;
    const nx = -tz;
    const nz = tx;

    if (s.tier === 'mysterious' && i % 4 === 0 && cairnCount < 44) {
      const side = rng() > 0.5 ? 1 : -1;
      const mx = (s.ax + s.bx) * 0.5 + nx * side * (s.width + 0.95);
      const mz = (s.az + s.bz) * 0.5 + nz * side * (s.width + 0.95);
      const my = getGroundHeight(mx, mz);

      const cairn = new THREE.Group();
      cairn.position.set(mx, my, mz);
      const s1 = new THREE.Mesh(stoneGeo, stoneMat);
      s1.scale.set(1.3, 0.62, 1.15);
      s1.position.y = 0.12;
      cairn.add(s1);
      const s2 = new THREE.Mesh(stoneGeo, stoneMat);
      s2.scale.set(0.92, 0.56, 0.85);
      s2.position.set(0.03, 0.34, -0.02);
      cairn.add(s2);
      const s3 = new THREE.Mesh(stoneGeo, stoneMat);
      s3.scale.set(0.56, 0.45, 0.55);
      s3.position.set(-0.02, 0.52, 0.02);
      cairn.add(s3);
      vignettesGroup.add(cairn);

      if (cairnCount % 2 === 0) {
        const st = new THREE.Mesh(postGeo, barkMat);
        st.position.set(0.45, 0.65, 0.2);
        st.rotation.z = (rng() - 0.5) * 0.18;
        cairn.add(st);
        const rib = new THREE.Mesh(ribbonGeo, ribbonMat);
        rib.position.set(0.54, 1.05, 0.22);
        rib.rotation.z = -0.35;
        cairn.add(rib);
      }
      cairnCount++;
    } else if (s.tier === 'secondary' && i % 9 === 0 && postCount < 28) {
      const side = rng() > 0.5 ? 1 : -1;
      const mx = (s.ax + s.bx) * 0.5 + nx * side * (s.width + 1.1);
      const mz = (s.az + s.bz) * 0.5 + nz * side * (s.width + 1.1);
      const my = getGroundHeight(mx, mz);

      const post = new THREE.Mesh(postGeo, barkMat);
      post.position.set(mx, my + 0.62, mz);
      post.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI, (rng() - 0.5) * 0.08);
      post.castShadow = true;
      vignettesGroup.add(post);

      // Bog plank culvert across damp low stretches
      if (my < 1.9) {
        const rotY = Math.atan2(tx, tz);
        const midX = (s.ax + s.bx) * 0.5;
        const midZ = (s.az + s.bz) * 0.5;
        const midY = getGroundHeight(midX, midZ);
        for (let d = -2; d <= 2; d++) {
          const plank = new THREE.Mesh(duckGeo, woodMat);
          plank.position.set(midX + tx * d * 0.42, midY + 0.04, midZ + tz * d * 0.42);
          plank.rotation.y = rotY;
          plank.receiveShadow = true;
          vignettesGroup.add(plank);
        }
      }
      postCount++;
    }
  }

  // Carved directional wooden signposts at key valley forks
  const signDefs: ReadonlyArray<{ x: number; z: number; rotY: number; text: string }> = [
    { x: 11, z: -26, rotY: 0.15, text: 'CIUDADELA ↑' },
    { x: 76, z: 32, rotY: 1.4, text: 'ALDEA DEL VADO →' },
    { x: -78, z: -12, rotY: -1.5, text: '← EMPALIZADA' },
    { x: -24, z: 122, rotY: 2.9, text: 'BRUMAS ↓' },
    { x: 96, z: 98, rotY: 0.85, text: 'CAMPAMENTO →' },
  ];
  for (const sgDef of signDefs) {
    const sy = getGroundHeight(sgDef.x, sgDef.z);
    const sp = new THREE.Group();
    sp.position.set(sgDef.x, sy, sgDef.z);
    sp.rotation.y = sgDef.rotY;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 2.35, 7), barkMat);
    pole.position.y = 1.12;
    pole.castShadow = true;
    sp.add(pole);
    const tex = makeWaypostSignTexture(sgDef.text);
    disposables.push(tex);
    const sMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
    disposables.push(sMat);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.34, 0.06), sMat);
    plaque.position.set(0.22, 1.98, 0.08);
    plaque.rotation.z = -0.04;
    sp.add(plaque);
    vignettesGroup.add(sp);
  }

  // Storytelling vignette 1: Overturned spoked supply wagon with spilled crate & barrel
  {
    const wx = 178;
    const wz = 48;
    const wy = getGroundHeight(wx, wz);
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    wg.rotation.set(0.08, 0.55, 0.24);
    const bed = new THREE.Mesh(makeBoxUV(2.2, 0.2, 3.85, 1.6, 1.8), woodMat);
    bed.position.y = 0.72;
    bed.castShadow = true;
    wg.add(bed);
    for (const sx of [-1.04, 1.04]) {
      const rail = new THREE.Mesh(makeBoxUV(0.14, 0.68, 3.85, 0.6, 1.8), woodMat);
      rail.position.set(sx, 1.15, 0);
      wg.add(rail);
    }
    const buildSpokedWheel = (ox: number, oy: number, oz: number, flat = false) => {
      const wh = new THREE.Group();
      wh.position.set(ox, oy, oz);
      if (flat) wh.rotation.x = Math.PI / 2;
      else wh.rotation.y = Math.PI / 2;
      wh.add(new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.065, 6, 14), woodMat));
      wh.add(new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.025, 6, 14), rustMat));
      for (let sp = 0; sp < 8; sp++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.2, 0.055), woodMat);
        spoke.rotation.z = (sp / 8) * Math.PI;
        wh.add(spoke);
      }
      wg.add(wh);
    };
    buildSpokedWheel(-1.2, 0.62, -1.2);
    buildSpokedWheel(1.2, 0.62, -1.2);
    buildSpokedWheel(-1.2, 0.62, 1.2);
    buildSpokedWheel(2.35, 0.08, 1.1, true);
    // Spilled cargo crate
    const sc = new THREE.Mesh(makeBoxUV(0.85, 0.68, 0.75, 0.9, 0.7), woodMat);
    sc.position.set(2.1, 0.34, -0.75);
    sc.rotation.set(0.1, -0.45, 0.25);
    wg.add(sc);
    vignettesGroup.add(wg);
  }

  // Storytelling vignette 2: Ruined voussoir stone boundary arch along pilgrim road north
  {
    const ax = -11;
    const az = -132;
    const ay = getGroundHeight(ax, az);
    const ag = new THREE.Group();
    ag.position.set(ax, ay, az);
    ag.rotation.y = 0.14;
    for (const sx of [-3.4, 3.4]) {
      const p = new THREE.Mesh(makeBoxUV(1.2, 3.9, 1.2, 1.8, 1.8), stoneMat);
      p.position.set(sx, 1.75, 0);
      p.castShadow = true;
      ag.add(p);
      const cap = new THREE.Mesh(makeBoxUV(1.5, 0.35, 1.5, 1.6, 0.6), stoneMat);
      cap.position.set(sx, 3.8, 0);
      ag.add(cap);
    }
    // Partial curved stone voussoir blocks framing broken arch
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * (0.58 + (i / 6) * 0.4);
      const vb = new THREE.Mesh(makeBoxUV(0.68, 0.85, 1.18, 1.2, 1.0), stoneMat);
      vb.position.set(Math.cos(a) * 2.95, 3.6 + Math.sin(a) * 1.45, 0);
      vb.rotation.z = a - Math.PI * 0.5;
      vb.castShadow = true;
      ag.add(vb);
    }
    // Fallen stone blocks grounded beside east pier
    for (let r = 0; r < 4; r++) {
      const rb = new THREE.Mesh(makeBoxUV(0.72, 0.48, 0.65, 1.2, 0.9), stoneMat);
      rb.position.set(1.6 + r * 0.65, 0.22, (r % 2 === 0 ? 0.5 : -0.45));
      rb.rotation.set(0.12, r * 0.8, 0.08);
      ag.add(rb);
    }
    vignettesGroup.add(ag);
  }

  // Storytelling vignette 3: Abandoned hunter's lean-to shelter (northeast trapper shortcut)
  {
    const lx = 152;
    const lz = -78;
    const ly = getGroundHeight(lx, lz);
    const lg = new THREE.Group();
    lg.position.set(lx, ly, lz);
    lg.rotation.y = -0.65;
    for (const sx of [-1.6, 1.6]) {
      const fPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 2.05, 6), barkMat);
      fPost.position.set(sx, 0.98, 1.05);
      fPost.castShadow = true;
      lg.add(fPost);
      const slope = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.9, 6), barkMat);
      slope.position.set(sx, 1.05, -0.05);
      slope.rotation.x = 0.78;
      lg.add(slope);
    }
    const roof = new THREE.Mesh(makeBoxUV(3.6, 0.14, 2.85, 1.8, 1.6), barkMat);
    roof.position.set(0, 1.12, -0.02);
    roof.rotation.x = 0.78;
    roof.castShadow = true;
    lg.add(roof);
    const fireRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.09, 6, 10), stoneMat);
    fireRing.rotation.x = Math.PI / 2;
    fireRing.position.set(0, 0.06, 2.15);
    lg.add(fireRing);
    vignettesGroup.add(lg);
  }

  // Storytelling vignette 4: Pilgrim milestone obelisks along the northern citadel road
  for (const [mx, mz] of [
    [-4, -180],
    [8, -245],
    [16, -295],
  ]) {
    const my = getGroundHeight(mx, mz);
    const ms = new THREE.Mesh(makeBoxUV(0.62, 1.68, 0.42, 1.2, 1.4), stoneMat);
    ms.position.set(mx, my + 0.78, mz);
    ms.rotation.set(0.03, mx * 0.1, -0.03);
    ms.castShadow = true;
    vignettesGroup.add(ms);
  }

  disposables.push(stoneGeo, postGeo, ribbonGeo, duckGeo);

  return {
    trapsGroup,
    vignettesGroup,
    trapHandles,
    update: (dt: number) => {
      for (const fn of updaters) fn(dt);
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
