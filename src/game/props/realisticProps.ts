/**
 * Museum-grade multi-part photorealistic pickup & tool models for UMBRA:
 *  1. High-voltage ceramic & borosilicate cartridge fuse/relay in a bakelite cradle (~18 parts)
 *  2. Rugged 6V field lead-acid battery pack with ribbed casing, vinyl label, wing-nuts & bail handle (~22 parts)
 *  3. Professional anodized-aluminum tactical flashlight with diamond knurling, cooling fins,
 *     concave orange-peel parabolic reflector, visible emitter die & recessed tempered lens (~14 parts)
 *  4. Physical grounded resting props (open weatherproof Pelican-style equipment case,
 *     damp slatted timber supply crate, stone altar plinth) so zero items float or spin!
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getSharedPropTextures } from './propTextures';
import type { PickupRestKind } from './propPlacement';

export interface RealisticFlashlightHandle {
  group: THREE.Group;
  emitterMat: THREE.MeshBasicMaterial;
  reflectorMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  setOn: (on: boolean) => void;
}

let cachedLedGlowTex: THREE.CanvasTexture | null = null;
function getLedGlowTexture(): THREE.CanvasTexture {
  if (cachedLedGlowTex) return cachedLedGlowTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.42)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.08)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  cachedLedGlowTex = t;
  return t;
}

/**
 * 1. Industrial HV Cartridge Fuse & Relay Assembly (resting horizontal, bottom flush at y = 0).
 * Replaces the old floating glowing cylinder with authentic glazed porcelain, knurled brass caps,
 * thick glass sight tube, visible copper/tungsten filament helix, spring-steel jaws & bakelite cradle.
 */
export function buildRealisticFuseRelay(scale = 1.0): { group: THREE.Group; core: THREE.Mesh; ledMesh: THREE.Mesh } {
  const tex = getSharedPropTextures();
  const group = new THREE.Group();

  const bakeliteMat = new THREE.MeshPhysicalMaterial({
    color: 0x261a14,
    roughness: 0.44,
    metalness: 0.05,
    bumpMap: tex.bakeliteBump,
    bumpScale: 0.004,
    clearcoat: 0.42,
    clearcoatRoughness: 0.28,
  });
  const brassMat = new THREE.MeshPhysicalMaterial({
    color: 0xb68d4c,
    roughness: 0.34,
    metalness: 0.9,
    bumpMap: tex.knurlBump,
    bumpScale: 0.008,
    roughnessMap: tex.knurlRoughness,
    clearcoat: 0.18,
  });
  const smoothBrassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc29852,
    roughness: 0.28,
    metalness: 0.92,
    clearcoat: 0.2,
  });
  const steelMat = new THREE.MeshPhysicalMaterial({
    color: 0x5c626a,
    roughness: 0.38,
    metalness: 0.88,
    clearcoat: 0.16,
  });
  const ceramicMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.fuseCeramicMap,
    bumpMap: tex.fuseCeramicBump,
    bumpScale: 0.012,
    roughness: 0.32,
    metalness: 0.04,
    clearcoat: 0.56,
    clearcoatRoughness: 0.22,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdce6e4,
    roughness: 0.1,
    metalness: 0.02,
    transparent: true,
    opacity: 0.34,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    depthWrite: false,
  });
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xbe6e3e,
    roughness: 0.34,
    metalness: 0.9,
  });
  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x6f231b,
    roughness: 0.68,
    metalness: 0.08,
  });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x181a1c, roughness: 0.88, metalness: 0.04 });

  // Rubber isolation feet (bottom at y = 0)
  const footGeo = new THREE.CylinderGeometry(0.016, 0.018, 0.014, 10);
  for (const fx of [-0.145, 0.145]) {
    for (const fz of [-0.056, 0.056]) {
      const foot = new THREE.Mesh(footGeo, rubberMat);
      foot.position.set(fx, 0.007, fz);
      group.add(foot);
    }
  }

  // Beveled dark bakelite mounting cradle baseplate
  const cradle = new THREE.Mesh(new RoundedBoxGeometry(0.35, 0.028, 0.145, 3, 0.006), bakeliteMat);
  cradle.position.y = 0.028;
  cradle.castShadow = true;
  cradle.receiveShadow = true;
  group.add(cradle);

  // Corner slotted mounting screws
  const screwGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 0.007, 10);
  for (const sx of [-0.15, 0.15]) {
    for (const sz of [-0.052, 0.052]) {
      const sc = new THREE.Mesh(screwGeo, steelMat);
      sc.position.set(sx, 0.044, sz);
      group.add(sc);
    }
  }

  // Terminal insulator barriers at both ends
  for (const s of [-1, 1]) {
    const riser = new THREE.Mesh(new RoundedBoxGeometry(0.042, 0.052, 0.095, 2, 0.005), bakeliteMat);
    riser.position.set(s * 0.128, 0.062, 0);
    riser.castShadow = true;
    group.add(riser);

    // Paired spring-steel retaining jaws gripping the brass end-cap
    for (const jz of [-1, 1]) {
      const jaw = new THREE.Mesh(new RoundedBoxGeometry(0.032, 0.058, 0.006, 2, 0.001), steelMat);
      jaw.position.set(s * 0.128, 0.118, jz * 0.041);
      jaw.rotation.x = jz * -0.1;
      group.add(jaw);
    }
    const clampNut = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.018, 6), smoothBrassMat);
    clampNut.position.set(s * 0.162, 0.05, 0);
    group.add(clampNut);
  }

  // Main HV cartridge body centered at y = 0.125 along X axis
  const tubeY = 0.125;

  // Inner visible copper/tungsten helical fuse element (shows real physical filament inside sight window!)
  const helixPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 26; i++) {
    const t = i / 26;
    const x = -0.088 + t * 0.176;
    const ang = t * Math.PI * 10;
    const rad = Math.sin(t * Math.PI) * 0.014;
    helixPts.push(new THREE.Vector3(x, tubeY + Math.sin(ang) * rad, Math.cos(ang) * rad));
  }
  const helixCurve = new THREE.CatmullRomCurve3(helixPts);
  const filament = new THREE.Mesh(new THREE.TubeGeometry(helixCurve, 34, 0.0036, 6, false), copperMat);
  group.add(filament);

  // Subtle internal warm brass core busbar backing strip
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0085, 0.0085, 0.18, 10),
    copperMat
  );
  core.rotation.z = Math.PI / 2;
  core.position.y = tubeY;
  group.add(core);

  // Glazed ceramic outer collar rings flanking the clear borosilicate inspection window
  for (const s of [-1, 1]) {
    const ceramicSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.041, 0.068, 20), ceramicMat);
    ceramicSleeve.rotation.z = Math.PI / 2;
    ceramicSleeve.position.set(s * 0.066, tubeY, 0);
    ceramicSleeve.castShadow = true;
    group.add(ceramicSleeve);
  }

  // Central clear borosilicate glass inspection cylinder
  const glassTube = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.039, 0.068, 20), glassMat);
  glassTube.rotation.z = Math.PI / 2;
  glassTube.position.y = tubeY;
  group.add(glassTube);

  // Knurled machined brass end-caps with chamfered shoulder collars
  for (const s of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.056, 22), brassMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(s * 0.126, tubeY, 0);
    cap.castShadow = true;
    group.add(cap);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0435, 0.0045, 7, 22), smoothBrassMat);
    rim.rotation.y = Math.PI / 2;
    rim.position.set(s * 0.099, tubeY, 0);
    group.add(rim);

    const endPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.034, 0.018, 12), smoothBrassMat);
    endPlug.rotation.z = s * -Math.PI / 2;
    endPlug.position.set(s * 0.16, tubeY, 0);
    group.add(endPlug);
  }

  // Insulated cloth-braided test wire looping along front base edge
  const wireCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.16, 0.048, 0.01),
    new THREE.Vector3(-0.12, 0.046, 0.064),
    new THREE.Vector3(0.0, 0.045, 0.068),
    new THREE.Vector3(0.12, 0.046, 0.064),
    new THREE.Vector3(0.16, 0.048, 0.01),
  ]);
  const wire = new THREE.Mesh(new THREE.TubeGeometry(wireCurve, 22, 0.0045, 6, false), wireMat);
  group.add(wire);

  // Tiny 2.5 mm recessed amber status LED on bakelite cradle (diegetic glint, never sci-fi neon!)
  const ledBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.01, 0.008, 10), steelMat);
  ledBezel.position.set(-0.088, 0.044, 0.056);
  group.add(ledBezel);
  const ledMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.0055, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff8a3a })
  );
  ledMesh.position.set(-0.088, 0.049, 0.056);
  group.add(ledMesh);
  const ledGlint = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getLedGlowTexture(),
      color: 0xff7a28,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  ledGlint.scale.set(0.095, 0.095, 1);
  ledGlint.position.set(-0.088, 0.052, 0.056);
  group.add(ledGlint);

  group.scale.setScalar(scale);
  return { group, core, ledMesh };
}

/**
 * 2. Rugged 6V Field Lead-Acid Battery Pack (bottom flush at y = 0).
 * Replaces the plastic-box placeholder with molded ribbed polypropylene, peeling vinyl label,
 * vent plugs, color-coded brass wing-nut terminals with verdigris ring, copper strap & folding steel bail handle.
 */
export function buildRealisticBatteryPack(scale = 1.0): { group: THREE.Group; core: THREE.Mesh; ledMesh: THREE.Mesh } {
  const tex = getSharedPropTextures();
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x222925,
    roughness: 0.62,
    metalness: 0.06,
    bumpMap: tex.batteryBodyBump,
    bumpScale: 0.0045,
    roughnessMap: tex.batteryBodyRough,
    clearcoat: 0.28,
    clearcoatRoughness: 0.34,
  });
  const lidMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a1e1c,
    roughness: 0.48,
    metalness: 0.08,
    bumpMap: tex.batteryBodyBump,
    bumpScale: 0.003,
    clearcoat: 0.38,
    clearcoatRoughness: 0.28,
  });
  const labelMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.batteryLabelMap,
    roughness: 0.64,
    metalness: 0.02,
    clearcoat: 0.24,
    clearcoatRoughness: 0.42,
  });
  const brassMat = new THREE.MeshPhysicalMaterial({
    color: 0xba924c,
    roughness: 0.34,
    metalness: 0.9,
    bumpMap: tex.knurlBump,
    bumpScale: 0.006,
    clearcoat: 0.16,
  });
  const verdigrisMat = new THREE.MeshStandardMaterial({ color: 0x4b7c68, roughness: 0.88, metalness: 0.1 });
  const redCollarMat = new THREE.MeshStandardMaterial({ color: 0x8f231a, roughness: 0.56, metalness: 0.04 });
  const blkCollarMat = new THREE.MeshStandardMaterial({ color: 0x141618, roughness: 0.68, metalness: 0.04 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x565d64, roughness: 0.42, metalness: 0.86 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x161718, roughness: 0.9, metalness: 0.02 });
  const copperMat = new THREE.MeshStandardMaterial({ color: 0xb8663a, roughness: 0.4, metalness: 0.88 });

  // Damp rubber base pad feet (flush y = 0)
  for (const fx of [-0.095, 0.095]) {
    for (const fz of [-0.062, 0.062]) {
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.046, 0.014, 0.036, 2, 0.003), rubberMat);
      foot.position.set(fx, 0.007, fz);
      group.add(foot);
    }
  }

  // Primary molded polypropylene housing
  const core = new THREE.Mesh(new RoundedBoxGeometry(0.245, 0.195, 0.165, 3, 0.009), bodyMat);
  core.position.y = 0.11;
  core.castShadow = true;
  core.receiveShadow = true;
  group.add(core);

  // Structural vertical reinforcement ribs on sides & back
  for (const rx of [-0.09, -0.03, 0.03, 0.09]) {
    const ribBack = new THREE.Mesh(new RoundedBoxGeometry(0.012, 0.165, 0.012, 2, 0.003), bodyMat);
    ribBack.position.set(rx, 0.106, -0.083);
    group.add(ribBack);
  }
  for (const sx of [-1, 1]) {
    for (const rz of [-0.045, 0, 0.045]) {
      const ribSide = new THREE.Mesh(new RoundedBoxGeometry(0.012, 0.165, 0.012, 2, 0.003), bodyMat);
      ribSide.position.set(sx * 0.123, 0.106, rz);
      group.add(ribSide);
    }
  }

  // Weathered front vinyl polarity & spec label
  const frontLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.205, 0.148), labelMat);
  frontLabel.position.set(0, 0.112, 0.084);
  group.add(frontLabel);

  // Overhanging upper molded lid lip with sealing seam
  const lid = new THREE.Mesh(new RoundedBoxGeometry(0.258, 0.036, 0.178, 3, 0.008), lidMat);
  lid.position.y = 0.214;
  lid.castShadow = true;
  group.add(lid);

  // 3 recessed coin-slot electrolyte vent caps on top lid
  for (const vx of [-0.056, 0, 0.056]) {
    const plug = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.011, 12), lidMat);
    plug.position.set(vx, 0.236, -0.028);
    group.add(plug);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.004, 0.004), rubberMat);
    slot.position.set(vx, 0.242, -0.028);
    group.add(slot);
  }

  // Heavy threaded brass terminal posts (+ red / - black collars + verdigris ring + wing nuts)
  for (const side of [-1, 1]) {
    const tx = side * 0.072;
    const tz = 0.036;
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.027, 0.014, 14),
      side > 0 ? redCollarMat : blkCollarMat
    );
    collar.position.set(tx, 0.237, tz);
    group.add(collar);

    const corrosion = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.004, 6, 12), verdigrisMat);
    corrosion.rotation.x = Math.PI / 2;
    corrosion.position.set(tx, 0.244, tz);
    group.add(corrosion);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.034, 12), brassMat);
    post.position.set(tx, 0.256, tz);
    group.add(post);

    // Wing-nut wings
    const wing = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.016, 0.007, 2, 0.002), brassMat);
    wing.position.set(tx, 0.264, tz);
    wing.rotation.y = side > 0 ? 0.35 : -0.5;
    group.add(wing);
  }

  // Braided copper test shunt strap tucked against rear terminal edge
  const shunt = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.005, 0.016, 2, 0.001), copperMat);
  shunt.position.set(0, 0.236, -0.068);
  group.add(shunt);

  // Folding steel wire bail handle leaning naturally toward the back edge
  const bailPivot = new THREE.Group();
  bailPivot.position.set(0, 0.214, 0);
  bailPivot.rotation.x = -0.58;
  const bailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.132, 0, 0),
    new THREE.Vector3(-0.136, 0.088, 0),
    new THREE.Vector3(-0.075, 0.122, 0),
    new THREE.Vector3(0.075, 0.122, 0),
    new THREE.Vector3(0.136, 0.088, 0),
    new THREE.Vector3(0.132, 0, 0),
  ]);
  const bailWire = new THREE.Mesh(new THREE.TubeGeometry(bailCurve, 26, 0.005, 7, false), steelMat);
  bailPivot.add(bailWire);

  // Ribbed black rubber hand grip sleeve centered on bail handle
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.108, 12), rubberMat);
  grip.rotation.z = Math.PI / 2;
  grip.position.set(0, 0.121, 0);
  bailPivot.add(grip);
  group.add(bailPivot);

  // Tiny 2.5 mm charge-ready LED on front upper bezel (realistic subtle diegetic cue)
  const ledMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.0052, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x62d98e })
  );
  ledMesh.position.set(0.098, 0.218, 0.089);
  group.add(ledMesh);
  const batGlint = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getLedGlowTexture(),
      color: 0x5be08c,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  batGlint.scale.set(0.075, 0.075, 1);
  batGlint.position.set(0.098, 0.221, 0.094);
  group.add(batGlint);

  group.scale.setScalar(scale);
  return { group, core, ledMesh };
}

/**
 * 3. Professional Tactical Flashlight (barrel oriented along -Z forward, matching player rig & camera).
 * Features diamond-knurled anodized aluminum, rubber traction sleeve, radial cooling fins,
 * brushed steel/brass bezel crown, concave orange-peel reflector, real emitter die & recessed glass optic.
 */
export function buildRealisticFlashlight(scale = 1.0): RealisticFlashlightHandle {
  const tex = getSharedPropTextures();
  const group = new THREE.Group();

  const anodMat = new THREE.MeshPhysicalMaterial({
    color: 0x1d2126,
    roughness: 0.42,
    metalness: 0.86,
    bumpMap: tex.knurlBump,
    bumpScale: 0.0065,
    roughnessMap: tex.knurlRoughness,
    clearcoat: 0.26,
    clearcoatRoughness: 0.24,
  });
  const smoothMetalMat = new THREE.MeshPhysicalMaterial({
    color: 0x2a2f36,
    roughness: 0.34,
    metalness: 0.9,
    clearcoat: 0.22,
  });
  const rubberMat = new THREE.MeshPhysicalMaterial({
    color: 0x141618,
    roughness: 0.82,
    metalness: 0.04,
    clearcoat: 0.18,
    clearcoatRoughness: 0.5,
  });
  const bezelMat = new THREE.MeshPhysicalMaterial({
    color: 0xb28c50,
    roughness: 0.28,
    metalness: 0.94,
    clearcoat: 0.3,
    clearcoatRoughness: 0.18,
  });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x707780, roughness: 0.32, metalness: 0.92 });

  // Main diamond-knurled anodized aluminum barrel
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0255, 0.0235, 0.19, 20), anodMat);
  barrel.rotation.x = Math.PI / 2;
  group.add(barrel);

  // Tactile rubberized grip sleeve with axial grooves
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0285, 0.0278, 0.088, 18), rubberMat);
  grip.rotation.x = Math.PI / 2;
  grip.position.z = 0.022;
  group.add(grip);

  for (const rz of [-0.012, 0.008, 0.028, 0.048]) {
    const oRing = new THREE.Mesh(new THREE.TorusGeometry(0.0288, 0.0024, 6, 18), smoothMetalMat);
    oRing.position.z = rz;
    group.add(oRing);
  }

  // Tail cap with knurled rim, raised rubber clicky button & steel lanyard D-ring
  const tailCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0262, 0.0242, 0.036, 18), anodMat);
  tailCap.rotation.x = Math.PI / 2;
  tailCap.position.z = 0.106;
  group.add(tailCap);

  const clicky = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.009, 12), rubberMat);
  clicky.rotation.x = Math.PI / 2;
  clicky.position.z = 0.127;
  group.add(clicky);

  const lanyardRing = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.0022, 6, 14), steelMat);
  lanyardRing.position.set(0.02, 0, 0.122);
  lanyardRing.rotation.y = Math.PI / 2;
  group.add(lanyardRing);

  // Tapered lamp head + 4 radial aluminum cooling heat-sink fins
  const headNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.0265, 0.038, 22), smoothMetalMat);
  headNeck.rotation.x = Math.PI / 2;
  headNeck.position.z = -0.105;
  group.add(headNeck);

  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.0425, 0.0415, 0.0055, 22), anodMat);
    fin.rotation.x = Math.PI / 2;
    fin.position.z = -0.092 - i * 0.011;
    group.add(fin);
  }

  // Machined aged-brass bezel collar surrounding recessed glass optic
  const bezelOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.043, 0.044, 24, 1, true), bezelMat);
  bezelOuter.rotation.x = Math.PI / 2;
  bezelOuter.position.z = -0.148;
  bezelOuter.material = bezelMat.clone();
  bezelOuter.material.side = THREE.DoubleSide;
  group.add(bezelOuter);

  const bezelLip = new THREE.Mesh(new THREE.TorusGeometry(0.0468, 0.0036, 8, 24), steelMat);
  bezelLip.position.z = -0.17;
  group.add(bezelLip);

  // Concave parabolic orange-peel reflector seated behind glass lens
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.reflectorMap,
    emissive: new THREE.Color(0xffe7b8),
    emissiveIntensity: 0.72,
    roughness: 0.18,
    metalness: 0.85,
  });
  const reflector = new THREE.Mesh(new THREE.CircleGeometry(0.042, 22), reflectorMat);
  reflector.position.z = -0.148;
  reflector.rotation.y = Math.PI;
  group.add(reflector);

  // Actual central emitter phosphor die
  const emitterMat = new THREE.MeshBasicMaterial({ color: 0xfff5de });
  const emitter = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 0.012), emitterMat);
  emitter.position.z = -0.147;
  emitter.rotation.y = Math.PI;
  group.add(emitter);

  // Recessed tempered glass optic lens catching moonlight & rain sheen
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xeaf4ff,
    roughness: 0.06,
    metalness: 0.04,
    transparent: true,
    opacity: 0.28,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    depthWrite: false,
  });
  const glassLens = new THREE.Mesh(new THREE.CircleGeometry(0.0445, 22), glassMat);
  glassLens.position.z = -0.165;
  glassLens.rotation.y = Math.PI;
  group.add(glassLens);

  group.scale.setScalar(scale);

  return {
    group,
    emitterMat,
    reflectorMat,
    glassMat,
    setOn: (on: boolean) => {
      emitterMat.color.setHex(on ? 0xfff5de : 0x5c5238);
      reflectorMat.emissiveIntensity = on ? 0.78 : 0.0;
      glassMat.opacity = on ? 0.16 : 0.42;
    },
  };
}

/**
 * 4. Grounded Resting Props — physical real-world supports so pickups sit on damp crates,
 * open Pelican-style weatherproof equipment cases, or carved stone plinths (bottom flush at y = 0).
 */
export function buildPickupRestProp(restKind: PickupRestKind): THREE.Group | null {
  if (restKind === 'tabletop' || restKind === 'ground_tripod') return null;

  const tex = getSharedPropTextures();
  const g = new THREE.Group();

  const crateWoodMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tex.crateWoodMap,
    bumpMap: tex.crateWoodBump,
    bumpScale: 0.014,
    roughness: 0.78,
    metalness: 0.04,
    clearcoat: 0.24,
    clearcoatRoughness: 0.42,
  });
  const darkIronMat = new THREE.MeshStandardMaterial({ color: 0x35393e, roughness: 0.56, metalness: 0.82 });
  const pelicanMat = new THREE.MeshPhysicalMaterial({
    color: 0x262d28,
    roughness: 0.58,
    metalness: 0.06,
    bumpMap: tex.pelicanBump,
    bumpScale: 0.006,
    clearcoat: 0.34,
    clearcoatRoughness: 0.32,
  });
  const foamMat = new THREE.MeshStandardMaterial({ color: 0x171819, roughness: 0.96, metalness: 0.0 });
  const stoneMat = new THREE.MeshPhysicalMaterial({
    color: 0x525654,
    roughness: 0.76,
    metalness: 0.04,
    bumpMap: tex.pelicanBump,
    bumpScale: 0.012,
    clearcoat: 0.32,
    clearcoatRoughness: 0.38,
  });

  if (restKind === 'stone_altar') {
    const plinth = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.145, 0.42, 3, 0.02), stoneMat);
    plinth.position.y = 0.0725;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);
    const bevel = new THREE.Mesh(new RoundedBoxGeometry(0.54, 0.03, 0.34, 2, 0.01), stoneMat);
    bevel.position.y = 0.138;
    g.add(bevel);
    return g;
  }

  // Slatted timber field crate (used by outdoor batteries and as base beneath Pelican case)
  const crateW = restKind === 'pelican_case' ? 0.64 : 0.56;
  const crateD = restKind === 'pelican_case' ? 0.48 : 0.42;
  const crateH = 0.39;

  const crateBox = new THREE.Mesh(new RoundedBoxGeometry(crateW, crateH, crateD, 2, 0.008), crateWoodMat);
  crateBox.position.y = crateH * 0.5;
  crateBox.castShadow = true;
  crateBox.receiveShadow = true;
  g.add(crateBox);

  // Corner iron L-brackets
  const brkGeo = new THREE.BoxGeometry(0.055, 0.04, 0.055);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const py of [0.035, crateH - 0.035]) {
        const brk = new THREE.Mesh(brkGeo, darkIronMat);
        brk.position.set(sx * (crateW * 0.5 - 0.014), py, sz * (crateD * 0.5 - 0.014));
        g.add(brk);
      }
    }
  }

  if (restKind === 'wood_crate') {
    return g;
  }

  // Open weatherproof Pelican-style equipment case resting on top of the timber crate
  const caseY = crateH;
  const caseBase = new THREE.Mesh(new RoundedBoxGeometry(0.48, 0.095, 0.33, 3, 0.012), pelicanMat);
  caseBase.position.y = caseY + 0.0475;
  caseBase.castShadow = true;
  caseBase.receiveShadow = true;
  g.add(caseBase);

  // Dark die-cut foam bed inside the open case (pickup rests inside at y = crateH + 0.095!)
  const foam = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.025, 0.28), foamMat);
  foam.position.y = caseY + 0.088;
  g.add(foam);

  // Front double-throw latch clasps
  for (const lx of [-0.135, 0.135]) {
    const latch = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.05, 0.016, 2, 0.003), darkIronMat);
    latch.position.set(lx, caseY + 0.068, 0.168);
    g.add(latch);
  }

  // Hinged lid propped open ~106° at the rear edge
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, caseY + 0.092, -0.156);
  lidPivot.rotation.x = -1.85;
  const lidShell = new THREE.Mesh(new RoundedBoxGeometry(0.48, 0.048, 0.33, 3, 0.012), pelicanMat);
  lidShell.position.set(0, 0.024, 0.156);
  lidShell.castShadow = true;
  lidPivot.add(lidShell);
  const lidFoam = new THREE.Mesh(new THREE.BoxGeometry(0.425, 0.016, 0.275), foamMat);
  lidFoam.position.set(0, 0.006, 0.156);
  lidPivot.add(lidFoam);
  // Structural top lid ribs
  for (const rx of [-0.14, -0.05, 0.05, 0.14]) {
    const rib = new THREE.Mesh(new RoundedBoxGeometry(0.022, 0.012, 0.27, 2, 0.003), pelicanMat);
    rib.position.set(rx, 0.05, 0.156);
    lidPivot.add(rib);
  }
  g.add(lidPivot);

  return g;
}
