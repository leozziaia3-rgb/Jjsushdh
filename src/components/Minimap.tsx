import React, { useEffect, useRef } from 'react';
import {
  TOPO_CANVAS_HALF_SPAN,
  WORLD_MAP_POIS,
  getStaticTopoCanvas,
} from '../game/world/mapProjection';
import { getTrailSegments } from '../game/world/splinesAndWater';
import { DEFAULT_WORLD_SEED } from '../game/world/seed';
import { WORLD_TRAP_DEFS } from '../game/world/trapLogic';

interface MinimapProps {
  px: number;
  pz: number;
  yawDeg: number;
  worldSeed?: number;
  discoveredTrapIds?: string[];
  sprungTrapIds?: string[];
  trailHistory?: Array<{ x: number; z: number }>;
  waypoint?: { x: number; z: number; label: string } | null;
  onOpenFullMap: () => void;
}

const VIEW_RADIUS_M = 115; // Crisp local cartographic window around the player

export const Minimap: React.FC<MinimapProps> = ({
  px,
  pz,
  yawDeg,
  worldSeed = DEFAULT_WORLD_SEED,
  discoveredTrapIds = [],
  sprungTrapIds = [],
  trailHistory = [],
  waypoint = null,
  onOpenFullMap,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssSize = 136;
    if (canvas.width !== cssSize * dpr || canvas.height !== cssSize * dpr) {
      canvas.width = cssSize * dpr;
      canvas.height = cssSize * dpr;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const half = cssSize / 2;
    const scale = half / VIEW_RADIUS_M; // px per world meter

    // Clear + circular clip
    ctx.clearRect(0, 0, cssSize, cssSize);
    ctx.beginPath();
    ctx.arc(half, half, half - 1, 0, Math.PI * 2);
    ctx.clip();

    // Obsidian base fill
    ctx.fillStyle = '#090d12';
    ctx.fillRect(0, 0, cssSize, cssSize);

    // Draw cached topographic relief chunk aligned to player position (north-up)
    const topo = getStaticTopoCanvas(worldSeed);
    const topoScale = topo.width / (TOPO_CANVAS_HALF_SPAN * 2); // base px per meter
    const sx = (px - VIEW_RADIUS_M + TOPO_CANVAS_HALF_SPAN) * topoScale;
    const sz = (pz - VIEW_RADIUS_M + TOPO_CANVAS_HALF_SPAN) * topoScale;
    const sw = VIEW_RADIUS_M * 2 * topoScale;
    ctx.drawImage(topo, sx, sz, sw, sw, 0, 0, cssSize, cssSize);

    // Draw subtle nearby mysterious paths (faint oxidized teal dashes)
    const segs = getTrailSegments();
    ctx.save();
    ctx.strokeStyle = 'rgba(126, 198, 186, 0.44)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([2.5, 3]);
    ctx.beginPath();
    for (const s of segs) {
      if (s.tier !== 'mysterious') continue;
      const dx = (s.ax + s.bx) * 0.5 - px;
      const dz = (s.az + s.bz) * 0.5 - pz;
      if (Math.abs(dx) > VIEW_RADIUS_M + 20 || Math.abs(dz) > VIEW_RADIUS_M + 20) continue;
      ctx.moveTo(half + (s.ax - px) * scale, half + (s.az - pz) * scale);
      ctx.lineTo(half + (s.bx - px) * scale, half + (s.bz - pz) * scale);
    }
    ctx.stroke();
    ctx.restore();

    // Subtle walked breadcrumb trail
    if (trailHistory.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 180, 109, 0.36)';
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < trailHistory.length; i++) {
        const pt = trailHistory[i];
        const mx = half + (pt.x - px) * scale;
        const my = half + (pt.z - pz) * scale;
        if (i === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Draw discovered POIs / settlements in view
    for (const poi of WORLD_MAP_POIS) {
      const dx = poi.x - px;
      const dz = poi.z - pz;
      if (Math.hypot(dx, dz) > VIEW_RADIUS_M - 6) continue;
      const mx = half + dx * scale;
      const my = half + dz * scale;

      ctx.beginPath();
      if (poi.category === 'citadel') {
        ctx.fillStyle = '#e2b46d';
        ctx.fillRect(mx - 3.5, my - 3.5, 7, 7);
        ctx.strokeStyle = '#090d12';
        ctx.lineWidth = 1;
        ctx.strokeRect(mx - 3.5, my - 3.5, 7, 7);
      } else if (poi.category === 'settlement') {
        ctx.fillStyle = '#e6e2d8';
        ctx.arc(mx, my, 2.7, 0, Math.PI * 2);
        ctx.fill();
      } else if (poi.category === 'camp') {
        ctx.fillStyle = '#e2b46d';
        ctx.moveTo(mx, my - 3.4);
        ctx.lineTo(mx + 3.2, my + 2.4);
        ctx.lineTo(mx - 3.2, my + 2.4);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(230, 226, 216, 0.55)';
        ctx.arc(mx, my, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw discovered traps within view
    if (discoveredTrapIds.length > 0) {
      const discSet = new Set(discoveredTrapIds);
      const sprungSet = new Set(sprungTrapIds);
      for (const tr of WORLD_TRAP_DEFS) {
        if (!discSet.has(tr.id)) continue;
        const dx = tr.x - px;
        const dz = tr.z - pz;
        if (Math.hypot(dx, dz) > VIEW_RADIUS_M - 6) continue;
        const mx = half + dx * scale;
        const my = half + dz * scale;
        ctx.strokeStyle = sprungSet.has(tr.id) ? 'rgba(180, 175, 165, 0.65)' : '#d65c50';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mx - 2.6, my - 2.6);
        ctx.lineTo(mx + 2.6, my + 2.6);
        ctx.moveTo(mx + 2.6, my - 2.6);
        ctx.lineTo(mx - 2.6, my + 2.6);
        ctx.stroke();
      }
    }

    // Soft radial vignette inside brass bezel
    const vig = ctx.createRadialGradient(half, half, half * 0.64, half, half, half);
    vig.addColorStop(0, 'rgba(6, 8, 12, 0)');
    vig.addColorStop(1, 'rgba(6, 8, 12, 0.68)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, cssSize, cssSize);

    // Player heading cone (north-up, 0 deg = -Z = up)
    const yawRad = (yawDeg * Math.PI) / 180;
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(yawRad);

    const cone = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
    cone.addColorStop(0, 'rgba(226, 180, 109, 0.44)');
    cone.addColorStop(1, 'rgba(226, 180, 109, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 26, -Math.PI * 0.5 - 0.52, -Math.PI * 0.5 + 0.52);
    ctx.closePath();
    ctx.fill();

    // Crisp player directional arrow
    ctx.fillStyle = '#f5efe2';
    ctx.strokeStyle = '#090d12';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.2, 4.5);
    ctx.lineTo(0, 2.2);
    ctx.lineTo(-4.2, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Active waypoint pin (or rim directional arrow if beyond radar radius)
    if (waypoint) {
      const dx = waypoint.x - px;
      const dz = waypoint.z - pz;
      const dist = Math.hypot(dx, dz);
      const maxR = half - 10;
      const ux = dist > 0.01 ? dx / dist : 0;
      const uz = dist > 0.01 ? dz / dist : -1;
      const drawR = Math.min(dist * scale, maxR);
      const wx = half + ux * drawR;
      const wy = half + uz * drawR;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(Math.atan2(dx, -dz));
      ctx.fillStyle = '#8ad3c7';
      ctx.strokeStyle = '#090d12';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.lineTo(3.8, 0);
      ctx.lineTo(0, 4.5);
      ctx.lineTo(-3.8, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Crisp cardinal rim ticks (N / E / S / O)
    ctx.fillStyle = '#e2b46d';
    ctx.font = '600 8px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('N', half, 3);
    ctx.fillStyle = 'rgba(230,226,216,0.52)';
    ctx.textBaseline = 'bottom';
    ctx.fillText('S', half, cssSize - 3);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillText('E', cssSize - 4, half);
    ctx.textAlign = 'left';
    ctx.fillText('O', 4, half);

    ctx.restore();
  }, [px, pz, yawDeg, worldSeed, discoveredTrapIds, sprungTrapIds, trailHistory, waypoint]);

  return (
    <button
      type="button"
      tabIndex={-1}
      data-testid="minimap-btn"
      aria-label="Abrir mapa de localización"
      title="Localización (L)"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.currentTarget.blur();
        onOpenFullMap();
      }}
      className="pointer-events-auto fixed left-3 top-[116px] w-[78px] h-[78px] sm:left-5 sm:top-[88px] sm:w-[92px] sm:h-[92px] lg:left-6 lg:top-[108px] lg:w-[132px] lg:h-[132px] [@media(max-height:460px)]:top-[84px] [@media(max-height:460px)]:left-4 [@media(max-height:460px)]:w-[76px] [@media(max-height:460px)]:h-[76px] rounded-full p-[3px] cursor-pointer transition-transform active:scale-95"
      style={{
        background: 'rgba(10, 12, 18, 0.88)',
        border: '1px solid rgba(226, 180, 109, 0.42)',
        boxShadow: '0 8px 26px rgba(0,0,0,0.68), inset 0 0 0 1px rgba(230,226,216,0.12)',
      }}
    >
      <canvas ref={canvasRef} className="w-full h-full rounded-full block" />
      <span className="hidden lg:block absolute -bottom-5 left-1/2 -translate-x-1/2 font-mono-num text-[9px] tracking-[0.14em] uppercase text-[#c7c2b6]/80 hud-text-shadow whitespace-nowrap">
        L · Mapa
      </span>
    </button>
  );
};
