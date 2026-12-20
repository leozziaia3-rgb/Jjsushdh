import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  TOPO_CANVAS_HALF_SPAN,
  WORLD_MAP_POIS,
  computeBearingAndDistance,
  getNearestPoi,
  getStaticTopoCanvas,
  type MapPoiCategory,
  type WorldMapPoi,
} from '../game/world/mapProjection';
import { getTrailSegments } from '../game/world/splinesAndWater';
import { getGroundHeight } from '../game/world/terrainField';
import { DEFAULT_WORLD_SEED } from '../game/world/seed';
import { WORLD_TRAP_DEFS } from '../game/world/trapLogic';

interface WorldMapModalProps {
  open: boolean;
  px: number;
  py: number;
  pz: number;
  yawDeg: number;
  zoneName: string;
  biomeLabel?: string;
  nearestTrailDist?: number;
  worldSeed?: number;
  discoveredTrapIds?: string[];
  sprungTrapIds?: string[];
  trailHistory?: Array<{ x: number; z: number }>;
  waypoint?: { x: number; z: number; label: string } | null;
  onSetWaypoint?: (wp: { x: number; z: number; label: string } | null) => void;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<MapPoiCategory, string> = {
  citadel: 'Ciudadela',
  settlement: 'Asentamiento',
  camp: 'Campamento',
  landmark: 'Punto de referencia',
};

export const WorldMapModal: React.FC<WorldMapModalProps> = ({
  open,
  px,
  py,
  pz,
  yawDeg,
  zoneName,
  biomeLabel = 'Bosque Antiguo',
  nearestTrailDist = 0,
  worldSeed = DEFAULT_WORLD_SEED,
  discoveredTrapIds = [],
  sprungTrapIds = [],
  trailHistory = [],
  waypoint = null,
  onSetWaypoint,
  onClose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number; cx: number; cz: number }>({
    active: false,
    x: 0,
    y: 0,
    cx: 0,
    cz: 0,
  });

  // View camera state in world meters
  const [center, setCenter] = useState<{ x: number; z: number }>({ x: px, z: pz });
  const [zoom, setZoom] = useState<number>(1.35); // 0.65 = full valley, 3.6 = close zoom
  const [selectedPoi, setSelectedPoi] = useState<WorldMapPoi | null>(null);

  // Layer toggles
  const [showMysterious, setShowMysterious] = useState(true);
  const [showSettlements, setShowSettlements] = useState(true);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [showTraps, setShowTraps] = useState(true);

  useEffect(() => {
    if (open) {
      setCenter({ x: px, z: pz });
      setZoom(1.42);
      setSelectedPoi(null);
    }
    // Intentional: only recenter when opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const nearest = useMemo(() => getNearestPoi(px, pz), [px, pz]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    const host = containerRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = host.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#070a0f';
    ctx.fillRect(0, 0, w, h);

    // Base pixels per world meter
    const baseFit = Math.min(w, h) / (TOPO_CANVAS_HALF_SPAN * 2);
    const scale = baseFit * zoom;

    const toScreen = (wx: number, wz: number) => ({
      x: w * 0.5 + (wx - center.x) * scale,
      y: h * 0.5 + (wz - center.z) * scale,
    });

    // Draw cached topographic relief canvas
    const topo = getStaticTopoCanvas(worldSeed);
    const tl = toScreen(-TOPO_CANVAS_HALF_SPAN, -TOPO_CANVAS_HALF_SPAN);
    const drawW = TOPO_CANVAS_HALF_SPAN * 2 * scale;
    ctx.drawImage(topo, tl.x, tl.y, drawW, drawW);

    // Optional layer: mysterious forgotten trails
    if (showMysterious) {
      const segs = getTrailSegments();
      ctx.save();
      ctx.strokeStyle = 'rgba(116, 198, 185, 0.72)';
      ctx.lineWidth = Math.max(1.2, Math.min(2.4, 1.5 * zoom));
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (const s of segs) {
        if (s.tier !== 'mysterious') continue;
        const a = toScreen(s.ax, s.az);
        const b = toScreen(s.bx, s.bz);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Player walked breadcrumb path (amber antique ink)
    if (trailHistory.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 180, 109, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < trailHistory.length; i++) {
        const pt = toScreen(trailHistory[i].x, trailHistory[i].z);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Dashed bearing line + diamond pin for active waypoint
    if (waypoint) {
      const pA = toScreen(px, pz);
      const pB = toScreen(waypoint.x, waypoint.z);
      ctx.save();
      ctx.strokeStyle = 'rgba(138, 211, 199, 0.55)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.translate(pB.x, pB.y);
      ctx.fillStyle = '#8ad3c7';
      ctx.strokeStyle = '#070a0f';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(7, 0);
      ctx.lineTo(0, 8);
      ctx.lineTo(-7, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Discovered traps layer
    if (showTraps && discoveredTrapIds.length > 0) {
      const discSet = new Set(discoveredTrapIds);
      const sprungSet = new Set(sprungTrapIds);
      for (const tr of WORLD_TRAP_DEFS) {
        if (!discSet.has(tr.id)) continue;
        const sp = toScreen(tr.x, tr.z);
        if (sp.x < -12 || sp.x > w + 12 || sp.y < -12 || sp.y > h + 12) continue;
        ctx.strokeStyle = sprungSet.has(tr.id) ? 'rgba(185, 180, 170, 0.6)' : '#d65c50';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(sp.x - 4, sp.y - 4);
        ctx.lineTo(sp.x + 4, sp.y + 4);
        ctx.moveTo(sp.x + 4, sp.y - 4);
        ctx.lineTo(sp.x - 4, sp.y + 4);
        ctx.stroke();
      }
    }

    // POIs & Settlements
    ctx.font = '500 10px Manrope, sans-serif';
    ctx.textAlign = 'center';
    for (const poi of WORLD_MAP_POIS) {
      const isSett = poi.category === 'citadel' || poi.category === 'settlement' || poi.category === 'camp';
      if (isSett && !showSettlements) continue;
      if (!isSett && !showLandmarks) continue;

      const sp = toScreen(poi.x, poi.z);
      if (sp.x < -24 || sp.x > w + 24 || sp.y < -24 || sp.y > h + 24) continue;
      const isSel = selectedPoi?.id === poi.id;

      ctx.save();
      if (isSel) {
        ctx.strokeStyle = '#e2b46d';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 11, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (poi.category === 'citadel') {
        ctx.fillStyle = '#e2b46d';
        ctx.fillRect(sp.x - 5.5, sp.y - 5.5, 11, 11);
        ctx.strokeStyle = '#070a0f';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sp.x - 5.5, sp.y - 5.5, 11, 11);
      } else if (poi.category === 'settlement') {
        ctx.fillStyle = '#efe9dc';
        ctx.strokeStyle = '#070a0f';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (poi.category === 'camp') {
        ctx.fillStyle = '#e2b46d';
        ctx.strokeStyle = '#070a0f';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y - 5.5);
        ctx.lineTo(sp.x + 5, sp.y + 4);
        ctx.lineTo(sp.x - 5, sp.y + 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(220, 214, 200, 0.8)';
        ctx.strokeStyle = '#070a0f';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 3.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Hide dense inner cabin cluster labels until zoomed in so major settlements stay legible
      const isInnerCabin = poi.id.startsWith('cabin_');
      const showLabel = isSel || (isInnerCabin ? zoom >= 1.95 : isSett || zoom >= 1.45);
      if (showLabel) {
        ctx.fillStyle = isSel ? '#f4e6c9' : isSett ? '#e8e2d6' : 'rgba(216, 210, 198, 0.78)';
        ctx.shadowColor = 'rgba(0,0,0,0.92)';
        ctx.shadowBlur = 4;
        ctx.fillText(poi.name, sp.x, sp.y + (isSett ? 16 : 13));
      }
      ctx.restore();
    }

    // Exact Player Marker + Heading Cone
    const pScr = toScreen(px, pz);
    const yawRad = (yawDeg * Math.PI) / 180;
    ctx.save();
    ctx.translate(pScr.x, pScr.y);

    // Subtle locating ring around exact position
    ctx.strokeStyle = 'rgba(226, 180, 109, 0.45)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.stroke();

    ctx.rotate(yawRad);
    const cone = ctx.createRadialGradient(0, 0, 2, 0, 0, 42);
    cone.addColorStop(0, 'rgba(226, 180, 109, 0.48)');
    cone.addColorStop(1, 'rgba(226, 180, 109, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 42, -Math.PI * 0.5 - 0.5, -Math.PI * 0.5 + 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#f6efe0';
    ctx.strokeStyle = '#070a0f';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Scale bar bottom-left of canvas
    const barMeters = zoom >= 2.2 ? 50 : zoom >= 1.1 ? 100 : 200;
    const barPx = barMeters * scale;
    ctx.strokeStyle = 'rgba(230, 226, 216, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(18, h - 18);
    ctx.lineTo(18 + barPx, h - 18);
    ctx.moveTo(18, h - 22);
    ctx.lineTo(18, h - 14);
    ctx.moveTo(18 + barPx, h - 22);
    ctx.lineTo(18 + barPx, h - 14);
    ctx.stroke();
    ctx.fillStyle = '#e6e2d8';
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${barMeters} m`, 18, h - 26);

    ctx.restore();
  }, [
    open,
    px,
    pz,
    yawDeg,
    center,
    zoom,
    worldSeed,
    showMysterious,
    showSettlements,
    showLandmarks,
    showTraps,
    discoveredTrapIds,
    sprungTrapIds,
    trailHistory,
    waypoint,
    selectedPoi,
  ]);

  if (!open) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY, cx: center.x, cz: center.z };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const baseFit = Math.min(rect.width, rect.height) / (TOPO_CANVAS_HALF_SPAN * 2);
    const scale = baseFit * zoom;
    const dx = (e.clientX - dragRef.current.x) / scale;
    const dz = (e.clientY - dragRef.current.y) / scale;
    setCenter({
      x: Math.max(-TOPO_CANVAS_HALF_SPAN, Math.min(TOPO_CANVAS_HALF_SPAN, dragRef.current.cx - dx)),
      z: Math.max(-TOPO_CANVAS_HALF_SPAN, Math.min(TOPO_CANVAS_HALF_SPAN, dragRef.current.cz - dz)),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const moved = Math.hypot(e.clientX - dragRef.current.x, e.clientY - dragRef.current.y);
    dragRef.current.active = false;
    if (moved < 6 && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const baseFit = Math.min(rect.width, rect.height) / (TOPO_CANVAS_HALF_SPAN * 2);
      const scale = baseFit * zoom;
      const wx = center.x + (e.clientX - rect.left - rect.width * 0.5) / scale;
      const wz = center.z + (e.clientY - rect.top - rect.height * 0.5) / scale;
      let hit: WorldMapPoi | null = null;
      let bestD = 22 / zoom;
      for (const poi of WORLD_MAP_POIS) {
        const d = Math.hypot(poi.x - wx, poi.z - wz);
        if (d < bestD) {
          bestD = d;
          hit = poi;
        }
      }
      setSelectedPoi(hit);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    setZoom((z) => Math.max(0.7, Math.min(3.8, z * factor)));
  };

  const selectedInfo = selectedPoi
    ? {
        ...computeBearingAndDistance(px, pz, selectedPoi.x, selectedPoi.z),
        elevation: Math.round(getGroundHeight(selectedPoi.x, selectedPoi.z)),
      }
    : null;

  return (
    <div
      data-testid="world-map-modal"
      className="fixed inset-0 z-50 flex flex-col p-3 sm:p-6 pointer-events-auto"
      style={{ background: 'rgba(6, 8, 12, 0.94)' }}
    >
      {/* Top Field Atlas Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#e6e2d8]/15">
        <div>
          <h2 className="font-display text-lg sm:text-2xl tracking-[0.18em] text-[#f0eadc]">
            Localización
          </h2>
          <p className="text-[11px] sm:text-xs text-[#b8b1a3]">
            {zoneName} · {biomeLabel}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCenter({ x: px, z: pz });
              setZoom(1.65);
            }}
            className="px-3 py-1.5 text-[11px] uppercase tracking-[0.12em] text-[#e6e2d8] border border-[#e2b46d]/40 cursor-pointer hover:bg-[#e2b46d]/12"
          >
            Centrar en mí
          </button>
          <button
            type="button"
            onClick={() => {
              setCenter({ x: 0, z: -20 });
              setZoom(0.95);
            }}
            className="hidden sm:inline-block px-3 py-1.5 text-[11px] uppercase tracking-[0.12em] text-[#c7c2b6] border border-[#e6e2d8]/20 cursor-pointer hover:bg-white/5"
          >
            Ver valle
          </button>
          <button
            type="button"
            data-testid="btn-close-map"
            onClick={onClose}
            className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0b0d12] cursor-pointer"
            style={{ background: '#e2b46d' }}
          >
            Volver
          </button>
        </div>
      </div>

      {/* Main Cartographic Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 pt-3">
        {/* Interactive Topographic Canvas */}
        <div
          ref={containerRef}
          className="relative flex-1 min-h-[260px] overflow-hidden border border-[#e2b46d]/28"
          style={{ background: '#070a0f' }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              dragRef.current.active = false;
            }}
            onWheel={handleWheel}
            className="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
          />

          {/* Compact zoom buttons top-right of map */}
          <div className="absolute top-3 right-3 flex flex-col gap-1">
            <button
              type="button"
              aria-label="Acercar mapa"
              onClick={() => setZoom((z) => Math.min(3.8, z * 1.28))}
              className="w-8 h-8 flex items-center justify-center text-sm font-mono-num text-[#e6e2d8] bg-[#0e1218] border border-[#e6e2d8]/22 cursor-pointer"
            >
              +
            </button>
            <button
              type="button"
              aria-label="Alejar mapa"
              onClick={() => setZoom((z) => Math.max(0.7, z * 0.78))}
              className="w-8 h-8 flex items-center justify-center text-sm font-mono-num text-[#e6e2d8] bg-[#0e1218] border border-[#e6e2d8]/22 cursor-pointer"
            >
              −
            </button>
          </div>

          {/* Antique Brass Compass Rose ornament */}
          <div className="absolute top-3 left-3 pointer-events-none flex flex-col items-center">
            <svg viewBox="0 0 64 64" className="w-12 h-12 opacity-85 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
              <circle cx="32" cy="32" r="24" fill="rgba(7,10,15,0.6)" stroke="rgba(226,180,109,0.55)" strokeWidth="1" />
              <polygon points="32,8 37,32 32,27 27,32" fill="#e2b46d" />
              <polygon points="32,56 37,32 32,37 27,32" fill="rgba(230,226,216,0.45)" />
              <polygon points="8,32 32,27 27,32 32,37" fill="rgba(230,226,216,0.4)" />
              <polygon points="56,32 32,27 37,32 32,37" fill="rgba(230,226,216,0.4)" />
              <text x="32" y="7" textAnchor="middle" fill="#e2b46d" fontSize="8" fontFamily="IBM Plex Mono, monospace" fontWeight="600">N</text>
            </svg>
          </div>
        </div>

        {/* Right Telemetry & Layers Panel */}
        <aside
          className="w-full lg:w-[290px] shrink-0 flex flex-col gap-3 p-4 overflow-y-auto border border-[#e6e2d8]/15"
          style={{ background: '#0e1218' }}
        >
          {/* Exact Player Coordinates */}
          <div className="border-b border-[#e6e2d8]/12 pb-3">
            <div className="text-[10px] tracking-[0.18em] uppercase text-[#e2b46d] mb-2">
              Posición exacta
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono-num text-xs text-[#f0eadc]">
              <div>
                <div className="text-[9px] text-[#9e9789]">ESTE (X)</div>
                <div>{Math.round(px)} m</div>
              </div>
              <div>
                <div className="text-[9px] text-[#9e9789]">NORTE (Z)</div>
                <div>{Math.round(-pz)} m</div>
              </div>
              <div>
                <div className="text-[9px] text-[#9e9789]">ALTITUD</div>
                <div>{Math.round(py)} m</div>
              </div>
            </div>
            <div className="mt-2.5 text-[11px] text-[#c7c2b6] space-y-1">
              <div>
                Referencia más cercana: <span className="text-[#f0eadc]">{nearest.poi.name}</span>{' '}
                <span className="font-mono-num text-[#e2b46d] whitespace-nowrap">
                  ({Math.round(nearest.distance)} m {nearest.cardinalES})
                </span>
              </div>
              <div>
                Distancia al camino:{' '}
                <span className="font-mono-num text-[#f0eadc]">
                  {nearestTrailDist > 500 ? '—' : `${Math.round(nearestTrailDist)} m`}
                </span>
              </div>
            </div>
          </div>

          {/* Selected POI Inspector */}
          {selectedPoi && selectedInfo && (
            <div className="border-b border-[#e6e2d8]/12 pb-3">
              <div className="text-[10px] tracking-[0.18em] uppercase text-[#8ad3c7] mb-1">
                {CATEGORY_LABELS[selectedPoi.category]}
              </div>
              <div className="font-display text-sm text-[#f0eadc] tracking-wide mb-1">
                {selectedPoi.name}
              </div>
              <p className="text-[11px] text-[#c7c2b6] leading-relaxed mb-2">
                {selectedPoi.descriptionES}
              </p>
              <div className="flex gap-4 font-mono-num text-[10px] text-[#e2b46d] mb-2.5">
                <span>{Math.round(selectedInfo.distance)} m {selectedInfo.cardinalES}</span>
                <span>Cota {selectedInfo.elevation} m</span>
              </div>
              {onSetWaypoint && (
                <button
                  type="button"
                  onClick={() => {
                    const isSame = waypoint && Math.hypot(waypoint.x - selectedPoi.x, waypoint.z - selectedPoi.z) < 1;
                    onSetWaypoint(
                      isSame ? null : { x: selectedPoi.x, z: selectedPoi.z, label: selectedPoi.name }
                    );
                  }}
                  className="w-full py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] border border-[#8ad3c7]/55 text-[#8ad3c7] cursor-pointer hover:bg-[#8ad3c7]/12"
                >
                  {waypoint && Math.hypot(waypoint.x - selectedPoi.x, waypoint.z - selectedPoi.z) < 1
                    ? 'Quitar destino'
                    : 'Fijar destino'}
                </button>
              )}
            </div>
          )}

          {/* Layer Toggles */}
          <div className="border-b border-[#e6e2d8]/12 pb-3">
            <div className="text-[10px] tracking-[0.18em] uppercase text-[#c7c2b6] mb-2">
              Capas
            </div>
            <div className="space-y-2 text-xs text-[#dfd9cc]">
              <label className="flex items-center justify-between cursor-pointer">
                <span>Caminos sutiles</span>
                <input type="checkbox" className="accent-[#e2b46d] w-3.5 h-3.5 cursor-pointer" checked={showMysterious} onChange={(e) => setShowMysterious(e.target.checked)} />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>Asentamientos y fuertes</span>
                <input type="checkbox" className="accent-[#e2b46d] w-3.5 h-3.5 cursor-pointer" checked={showSettlements} onChange={(e) => setShowSettlements(e.target.checked)} />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>Puntos de referencia</span>
                <input type="checkbox" className="accent-[#e2b46d] w-3.5 h-3.5 cursor-pointer" checked={showLandmarks} onChange={(e) => setShowLandmarks(e.target.checked)} />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>Trampas descubiertas ({discoveredTrapIds.length})</span>
                <input type="checkbox" className="accent-[#e2b46d] w-3.5 h-3.5 cursor-pointer" checked={showTraps} onChange={(e) => setShowTraps(e.target.checked)} />
              </label>
            </div>
          </div>

          {/* Cartographic Legend */}
          <div className="text-[11px] text-[#b8b1a3] space-y-1.5">
            <div className="text-[10px] tracking-[0.18em] uppercase text-[#c7c2b6] mb-1">
              Leyenda
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block w-5 h-[2px] bg-[#e2c692]" />
              <span>Camino principal</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block w-5 border-t border-dashed border-[#baa27a]" />
              <span>Sendero secundario</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block w-5 border-t border-dashed border-[#74c6b9]" />
              <span>Senda sutil / misteriosa</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 bg-[#e2b46d] border border-black" />
              <span>Ciudadela</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#efe9dc]" />
              <span>Asentamiento</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block text-[#d65c50] font-mono-num leading-none">×</span>
              <span>Trampa hallada</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
