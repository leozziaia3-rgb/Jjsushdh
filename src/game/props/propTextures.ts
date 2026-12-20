/**
 * High-craft procedural PBR CanvasTexture library for UMBRA hero pickups & usable tools:
 * - Ribbed glazed HV porcelain fuse cartridge + stamped amperage & scorch patina
 * - Machined diamond-knurled brass/anodized aluminum bump & roughness maps
 * - Weathered 6V lead-acid battery vinyl label & ribbed polypropylene casing
 * - Orange-peel parabolic flashlight reflector & emitter die graphic
 * - Weatherproof Pelican-style equipment case & damp stenciled timber crate maps
 */

import * as THREE from 'three';

export interface PropTextureBank {
  fuseCeramicMap: THREE.CanvasTexture;
  fuseCeramicBump: THREE.CanvasTexture;
  knurlBump: THREE.CanvasTexture;
  knurlRoughness: THREE.CanvasTexture;
  batteryLabelMap: THREE.CanvasTexture;
  batteryBodyBump: THREE.CanvasTexture;
  batteryBodyRough: THREE.CanvasTexture;
  reflectorMap: THREE.CanvasTexture;
  crateWoodMap: THREE.CanvasTexture;
  crateWoodBump: THREE.CanvasTexture;
  pelicanBump: THREE.CanvasTexture;
  bakeliteBump: THREE.CanvasTexture;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finalizeTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy = 4,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Aged glazed porcelain HV cartridge fuse label + faint scorch marks near ferrules */
function createFuseCeramicMaps(anisotropy: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const w = 512;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const rng = seededRand(197901);

  // Warm glazed ivory-bone ceramic base gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#7e6a54');
  grad.addColorStop(0.14, '#cfc5ae');
  grad.addColorStop(0.5, '#e2dac6');
  grad.addColorStop(0.86, '#cec3aa');
  grad.addColorStop(1.0, '#6c5a45');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Ribbed ceramic porcelain fins & grime tucked inside grooves
  for (let i = 0; i < 9; i++) {
    const ry = 28 + i * 24;
    ctx.fillStyle = 'rgba(65, 52, 38, 0.24)';
    ctx.fillRect(0, ry - 4, w, 5);
    ctx.fillStyle = 'rgba(255, 250, 238, 0.22)';
    ctx.fillRect(0, ry + 1, w, 6);

    bctx.fillStyle = '#383838';
    bctx.fillRect(0, ry - 4, w, 5);
    bctx.fillStyle = '#d8d8d8';
    bctx.fillRect(0, ry + 1, w, 8);
  }

  // Subtle glaze speckles & oil smears
  for (let i = 0; i < 900; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.6 + rng() * 2.2;
    ctx.fillStyle = rng() > 0.5 ? `rgba(74, 58, 42, ${0.04 + rng() * 0.12})` : `rgba(255, 252, 240, ${0.05 + rng() * 0.08})`;
    ctx.fillRect(x, y, r, r);
  }

  // Scorch/heat-tarnish streaks near end caps
  for (const edge of [0, 1]) {
    const sg = ctx.createLinearGradient(0, edge === 0 ? 0 : h, 0, edge === 0 ? 58 : h - 58);
    sg.addColorStop(0, 'rgba(32, 22, 16, 0.72)');
    sg.addColorStop(0.45, 'rgba(68, 46, 28, 0.26)');
    sg.addColorStop(1, 'rgba(68, 46, 28, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, edge === 0 ? 0 : h - 58, w, 58);
  }

  // Vintage industrial stamped typography across circumference
  for (const ox of [84, 340]) {
    ctx.save();
    ctx.translate(ox, h * 0.5);
    ctx.fillStyle = 'rgba(28, 24, 20, 0.86)';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('125A', 0, -14);
    ctx.fillStyle = 'rgba(138, 32, 22, 0.82)';
    ctx.fillRect(-44, -2, 88, 5);
    ctx.fillStyle = 'rgba(36, 30, 26, 0.78)';
    ctx.font = 'bold 17px monospace';
    ctx.fillText('2.4 kV · HV', 0, 22);
    ctx.font = '12px monospace';
    ctx.fillText('PROY. VELO · 79', 0, 40);
    ctx.restore();
  }

  return {
    map: finalizeTex(c, true, anisotropy),
    bump: finalizeTex(bc, false, anisotropy),
  };
}

/** Crisp machined diamond knurling for brass ferrules & tactical flashlight body */
function createKnurlMaps(anisotropy: number): { bump: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const s = 256;
  const [bc, bctx] = makeCanvas(s, s);
  const [rc, rctx] = makeCanvas(s, s);
  const rng = seededRand(88121);

  bctx.fillStyle = '#383838';
  bctx.fillRect(0, 0, s, s);
  rctx.fillStyle = '#888888';
  rctx.fillRect(0, 0, s, s);

  const step = 16;
  for (let y = 0; y < s; y += step) {
    for (let x = 0; x < s; x += step) {
      // Raised chamfered diamond pyramid
      const g = bctx.createRadialGradient(x + step * 0.5, y + step * 0.5, 1, x + step * 0.5, y + step * 0.5, step * 0.62);
      g.addColorStop(0, '#f2f2f2');
      g.addColorStop(0.55, '#a8a8a8');
      g.addColorStop(1, '#202020');
      bctx.fillStyle = g;
      bctx.beginPath();
      bctx.moveTo(x + step * 0.5, y + 1);
      bctx.lineTo(x + step - 1, y + step * 0.5);
      bctx.lineTo(x + step * 0.5, y + step - 1);
      bctx.lineTo(x + 1, y + step * 0.5);
      bctx.closePath();
      bctx.fill();

      // Burnished diamond tips have lower roughness than dark knurl valleys
      const edgeWear = rng() > 0.72 ? 32 : 58;
      rctx.fillStyle = `rgb(${edgeWear},${edgeWear},${edgeWear})`;
      rctx.beginPath();
      rctx.arc(x + step * 0.5, y + step * 0.5, step * 0.2, 0, Math.PI * 2);
      rctx.fill();
    }
  }

  return {
    bump: finalizeTex(bc, false, anisotropy, 3, 2),
    rough: finalizeTex(rc, false, anisotropy, 3, 2),
  };
}

/** Weathered 6V field lead-acid battery front vinyl label with polarity markings & grime */
function createBatteryLabelTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 384;
  const [c, ctx] = makeCanvas(w, h);
  const rng = seededRand(44192);

  // Faded matte industrial cream/olive label paper
  ctx.fillStyle = '#c5bfa8';
  ctx.fillRect(0, 0, w, h);

  // Outer worn charcoal border
  ctx.fillStyle = '#1f2320';
  ctx.fillRect(0, 0, w, 64);
  ctx.fillRect(0, h - 42, w, 42);
  ctx.strokeStyle = '#1f2320';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  // Industrial hazard stripe accent across upper divider
  ctx.save();
  ctx.beginPath();
  ctx.rect(10, 64, w - 20, 22);
  ctx.clip();
  ctx.fillStyle = '#d1982c';
  ctx.fillRect(10, 64, w - 20, 22);
  ctx.fillStyle = '#201e19';
  for (let x = -20; x < w + 40; x += 34) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 16, 64);
    ctx.lineTo(x + 2, 86);
    ctx.lineTo(x - 14, 86);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Header brand & voltage spec
  ctx.fillStyle = '#e8dfc6';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('VELO-POWER', 24, 44);
  ctx.fillStyle = '#d9a43b';
  ctx.font = 'bold 32px monospace';
  ctx.textAlign = 'right';
  ctx.fillText('6V · 18Ah', w - 24, 44);
  ctx.textAlign = 'left';

  // Main industrial spec block
  ctx.fillStyle = '#22211e';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('BATERÍA DE CAMPO', 26, 132);
  ctx.font = 'bold 17px monospace';
  ctx.fillStyle = '#403c33';
  ctx.fillText('PLOMO-ÁCIDO SELLADA · USO FORESTAL', 26, 160);

  // Polarity schematic badges
  ctx.fillStyle = '#99281d';
  ctx.fillRect(28, 186, 64, 52);
  ctx.fillStyle = '#f2ede0';
  ctx.font = 'bold 38px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('+', 60, 225);

  ctx.fillStyle = '#23272c';
  ctx.fillRect(108, 186, 64, 52);
  ctx.fillStyle = '#f2ede0';
  ctx.fillText('−', 140, 224);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#2b2822';
  ctx.font = '16px monospace';
  ctx.fillText('LOTE: 79-B / EST. NORTE', 194, 206);
  ctx.fillText('TEMP: -25°C / +50°C', 194, 232);

  // Warning footer strip
  ctx.fillStyle = '#8b241c';
  ctx.font = 'bold 17px sans-serif';
  ctx.fillText('PRECAUCIÓN: CONTIENE ELECTROLITO CORROSIVO', 26, 294);
  ctx.fillStyle = '#2e2b24';
  ctx.font = '14px monospace';
  ctx.fillText('MANTENIMIENTO · PROYECTO VELO · RECARGAR 7.2V MAX', 26, 320);

  ctx.fillStyle = '#d4ccb4';
  ctx.font = '14px monospace';
  ctx.fillText('S/N  0049-82-UMBRA-H', 26, h - 16);

  // Heavy moisture stains, mud splashes & corner scuffing
  for (let i = 0; i < 16; i++) {
    const sx = rng() * w;
    const sy = rng() * h;
    const sr = 18 + rng() * 68;
    const g = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
    g.addColorStop(0, `rgba(72, 54, 34, ${0.12 + rng() * 0.2})`);
    g.addColorStop(1, 'rgba(72, 54, 34, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
  }
  for (let i = 0; i < 550; i++) {
    const x = rng() * w;
    const y = rng() * h;
    ctx.fillStyle = rng() > 0.65 ? 'rgba(28, 22, 16, 0.22)' : 'rgba(225, 220, 205, 0.16)';
    ctx.fillRect(x, y, 1 + rng() * 3, 1 + rng() * 2);
  }

  // Torn/chipped lower-right corner showing dark polypropylene underneath
  ctx.fillStyle = '#242926';
  ctx.beginPath();
  ctx.moveTo(w - 58, h);
  ctx.lineTo(w, h - 46);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();

  return finalizeTex(c, true, anisotropy);
}

/** Molded pebble-grain polypropylene bump + scuff roughness maps */
function createPolypropMaps(anisotropy: number): { bump: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const s = 256;
  const [bc, bctx] = makeCanvas(s, s);
  const [rc, rctx] = makeCanvas(s, s);
  const rng = seededRand(20411);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, s, s);
  rctx.fillStyle = '#9e9e9e';
  rctx.fillRect(0, 0, s, s);

  for (let i = 0; i < 3800; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const v = 90 + Math.floor(rng() * 80);
    bctx.fillStyle = `rgb(${v},${v},${v})`;
    bctx.fillRect(x, y, 2, 2);
  }
  // Scratches & glossy handling polish patches
  for (let i = 0; i < 60; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const len = 12 + rng() * 44;
    const ang = rng() * Math.PI * 2;
    bctx.strokeStyle = 'rgba(42,42,42,0.45)';
    bctx.lineWidth = 1;
    bctx.beginPath();
    bctx.moveTo(x, y);
    bctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    bctx.stroke();

    rctx.strokeStyle = 'rgba(65,65,65,0.6)';
    rctx.lineWidth = 1.4;
    rctx.beginPath();
    rctx.moveTo(x, y);
    rctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    rctx.stroke();
  }

  return {
    bump: finalizeTex(bc, false, anisotropy, 2, 2),
    rough: finalizeTex(rc, false, anisotropy, 2, 2),
  };
}

/** Textured orange-peel parabolic flashlight reflector disc texture */
function createReflectorTexture(anisotropy: number): THREE.CanvasTexture {
  const s = 256;
  const [c, ctx] = makeCanvas(s, s);
  const cx = s * 0.5;
  const cy = s * 0.5;
  const rng = seededRand(99231);

  const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx);
  g.addColorStop(0.0, '#fff3cf');
  g.addColorStop(0.14, '#e8e2d0');
  g.addColorStop(0.28, '#9fa8b3');
  g.addColorStop(0.68, '#d4dce6');
  g.addColorStop(0.88, '#757e8a');
  g.addColorStop(1.0, '#3a3f46');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);

  // Subtle concentric machining rings + orange-peel stipple
  for (let r = 24; r < cx - 4; r += 9) {
    ctx.strokeStyle = r % 18 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(30,36,44,0.12)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 1600; i++) {
    const a = rng() * Math.PI * 2;
    const rad = 22 + rng() * (cx - 26);
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(40,48,58,0.09)';
    ctx.fillRect(x, y, 2, 2);
  }
  // Tiny square emitter phosphor die outline in center
  ctx.fillStyle = '#d4a33b';
  ctx.fillRect(cx - 11, cy - 11, 22, 22);
  ctx.fillStyle = '#fff9e6';
  ctx.fillRect(cx - 8, cy - 8, 16, 16);

  return finalizeTex(c, true, anisotropy);
}

/** Damp slatted wooden supply crate maps with faint stencil lettering */
function createCrateWoodMaps(anisotropy: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const s = 512;
  const [c, ctx] = makeCanvas(s, s);
  const [bc, bctx] = makeCanvas(s, s);
  const rng = seededRand(55813);

  ctx.fillStyle = '#4e3c2a';
  ctx.fillRect(0, 0, s, s);
  bctx.fillStyle = '#707070';
  bctx.fillRect(0, 0, s, s);

  const slats = 4;
  const slatH = s / slats;
  for (let i = 0; i < slats; i++) {
    const y0 = i * slatH;
    const tint = (rng() - 0.5) * 18;
    ctx.fillStyle = `rgb(${82 + tint}, ${63 + tint * 0.8}, ${43 + tint * 0.6})`;
    ctx.fillRect(0, y0 + 4, s, slatH - 8);

    // Fine wood grain fibers
    for (let g = 0; g < 90; g++) {
      const gy = y0 + 6 + rng() * (slatH - 12);
      ctx.fillStyle = rng() > 0.5 ? 'rgba(34, 24, 15, 0.22)' : 'rgba(130, 102, 72, 0.14)';
      ctx.fillRect(0, gy, s, 1 + rng() * 1.8);
      bctx.fillStyle = rng() > 0.5 ? '#585858' : '#969696';
      bctx.fillRect(0, gy, s, 1 + rng() * 1.5);
    }

    // Dark recessed plank gap seam
    ctx.fillStyle = '#1b140d';
    ctx.fillRect(0, y0, s, 5);
    bctx.fillStyle = '#161616';
    bctx.fillRect(0, y0, s, 6);

    // Rust nail heads along ends
    for (const nx of [28, s - 28]) {
      for (const ny of [y0 + 28, y0 + slatH - 28]) {
        ctx.fillStyle = '#2d241e';
        ctx.beginPath();
        ctx.arc(nx, ny, 4.5, 0, Math.PI * 2);
        ctx.fill();
        bctx.fillStyle = '#c8c8c8';
        bctx.beginPath();
        bctx.arc(nx, ny, 4.5, 0, Math.PI * 2);
        bctx.fill();
      }
    }
  }

  // Mossy damp staining near bottom edge
  const mg = ctx.createLinearGradient(0, s * 0.65, 0, s);
  mg.addColorStop(0, 'rgba(32, 42, 24, 0)');
  mg.addColorStop(1, 'rgba(30, 42, 22, 0.55)');
  ctx.fillStyle = mg;
  ctx.fillRect(0, s * 0.65, s, s * 0.35);

  // Subtle faded maintenance stencil
  ctx.fillStyle = 'rgba(210, 198, 170, 0.34)';
  ctx.font = 'bold 34px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('MANT. · VELO 79', s * 0.5, s * 0.44);
  ctx.font = 'bold 22px monospace';
  ctx.fillText('EQUIPO ELÉCTRICO', s * 0.5, s * 0.68);

  return {
    map: finalizeTex(c, true, anisotropy),
    bump: finalizeTex(bc, false, anisotropy),
  };
}

let cachedBank: PropTextureBank | null = null;

/** Returns a shared lazily-constructed procedural texture library for hero props. */
export function getSharedPropTextures(anisotropy = 4): PropTextureBank {
  if (cachedBank) return cachedBank;

  const fuse = createFuseCeramicMaps(anisotropy);
  const knurl = createKnurlMaps(anisotropy);
  const batteryLabelMap = createBatteryLabelTexture(anisotropy);
  const poly = createPolypropMaps(anisotropy);
  const reflectorMap = createReflectorTexture(anisotropy);
  const crate = createCrateWoodMaps(anisotropy);

  // Pelican case heavy dimpled molding bump
  const [pc, pctx] = makeCanvas(128, 128);
  const prng = seededRand(7123);
  pctx.fillStyle = '#7e7e7e';
  pctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1800; i++) {
    const v = 96 + Math.floor(prng() * 64);
    pctx.fillStyle = `rgb(${v},${v},${v})`;
    pctx.fillRect(prng() * 128, prng() * 128, 2, 2);
  }
  const pelicanBump = finalizeTex(pc, false, anisotropy, 2, 2);

  // Bakelite phenolic mottled sheen bump
  const [bkc, bkctx] = makeCanvas(128, 128);
  const brng = seededRand(9911);
  bkctx.fillStyle = '#808080';
  bkctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1200; i++) {
    const v = 104 + Math.floor(brng() * 48);
    bkctx.fillStyle = `rgb(${v},${v},${v})`;
    bkctx.fillRect(brng() * 128, brng() * 128, 2.5, 2.5);
  }
  const bakeliteBump = finalizeTex(bkc, false, anisotropy, 2, 2);

  const all: THREE.Texture[] = [
    fuse.map,
    fuse.bump,
    knurl.bump,
    knurl.rough,
    batteryLabelMap,
    poly.bump,
    poly.rough,
    reflectorMap,
    crate.map,
    crate.bump,
    pelicanBump,
    bakeliteBump,
  ];

  cachedBank = {
    fuseCeramicMap: fuse.map,
    fuseCeramicBump: fuse.bump,
    knurlBump: knurl.bump,
    knurlRoughness: knurl.rough,
    batteryLabelMap,
    batteryBodyBump: poly.bump,
    batteryBodyRough: poly.rough,
    reflectorMap,
    crateWoodMap: crate.map,
    crateWoodBump: crate.bump,
    pelicanBump,
    bakeliteBump,
    dispose: () => {
      all.forEach((t) => t.dispose());
      cachedBank = null;
    },
  };
  return cachedBank;
}
