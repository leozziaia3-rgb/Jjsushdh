import { useCallback, useEffect, useRef, useState } from 'react';
import { UmbraEngine } from './game/engine';
import { TouchControls } from './components/TouchControls';
import { Hud } from './components/Hud';
import type { GameSettings, HudSnapshot } from './game/types';

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  health: 100,
  maxHealth: 100,
  stamina: 100,
  battery: 100,
  flashlightOn: false,
  crouching: false,
  sprinting: false,
  fuses: 0,
  totalFuses: 5,
  yawDeg: 0,
  threatLevel: 0,
  hurtFlash: 0,
  generatorActive: false,
  generatorProgress: 0,
  elapsedSec: 0,
  prompt: null,
  compassTargets: [],
  zoneName: 'Puerta de Hierro',
  stats: {
    elapsedSec: 0,
    fusesCollected: 0,
    totalFuses: 5,
    healthLeft: 100,
    damageTaken: 0,
  },
  hintMessage: null,
  inVehicle: false,
  vehicleSpeedKmh: 0,
  px: 0,
  py: 0,
  pz: 36,
  biomeLabel: 'Bosque Antiguo',
  nearestTrailDist: 0,
  discoveredTrapIds: [],
  sprungTrapIds: [],
};

const STORAGE_KEY = 'umbra_settings_v1';

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { sensitivity: 1.0, muted: false, quality: 'high' };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      sensitivity: typeof parsed.sensitivity === 'number' ? Math.max(0.4, Math.min(2.0, parsed.sensitivity)) : 1.0,
      muted: Boolean(parsed.muted),
      quality: parsed.quality === 'balanced' ? 'balanced' : 'high',
    };
  } catch {
    return { sensitivity: 1.0, muted: false, quality: 'high' };
  }
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<UmbraEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [settings, setSettings] = useState<GameSettings>(loadSettings);
  const [loadState, setLoadState] = useState<{ ready: boolean; progress: number; label: string }>({
    ready: false,
    progress: 0,
    label: 'Inicializando motor…',
  });

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let cancelled = false;
    const engine = new UmbraEngine(
      mount,
      (snapshot) => setHud(snapshot),
      loadSettings(),
      (next) => {
        setSettings(next);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      },
      { deferInit: true }
    );
    engineRef.current = engine;
    void engine.initAsync((progress, label) => {
      if (cancelled) return;
      setLoadState({ ready: progress >= 100, progress, label });
    });
    return () => {
      cancelled = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = useCallback(() => engineRef.current?.startGame(), []);
  const handleResume = useCallback(() => engineRef.current?.togglePause(), []);
  const handleRestart = useCallback(() => engineRef.current?.restartGame(), []);
  const handleTitle = useCallback(() => engineRef.current?.returnToTitle(), []);
  const handleMove = useCallback((x: number, y: number) => engineRef.current?.setTouchMove(x, y), []);
  const handleLookDelta = useCallback((dx: number, dy: number) => engineRef.current?.addLookDelta(dx, dy), []);
  const handleSprintHeld = useCallback((h: boolean) => engineRef.current?.setSprintHeld(h), []);
  const handleToggleCrouch = useCallback(() => engineRef.current?.toggleCrouch(), []);
  const handleToggleFlashlight = useCallback(() => engineRef.current?.toggleFlashlight(), []);
  const handleInteractHeld = useCallback((h: boolean) => engineRef.current?.setInteractHeld(h), []);
  const handleToggleVehicle = useCallback(() => engineRef.current?.toggleVehicle(), []);
  const handleMeteorDown = useCallback(() => engineRef.current?.pressMeteorPower(), []);
  const handleMeteorUp = useCallback(() => engineRef.current?.releaseMeteorPower(), []);
  const handleSingularityDown = useCallback(() => engineRef.current?.pressSingularityPower(), []);
  const handleSingularityUp = useCallback(() => engineRef.current?.releaseSingularityPower(), []);
  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    engineRef.current?.updateSettings(partial);
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#06080c]">
      {/* Isolated WebGL canvas host — React HUD updates never tear down the 3D scene */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full" />

      <TouchControls
        visible={loadState.ready && hud.phase === 'playing'}
        battery={hud.battery}
        stamina={hud.stamina}
        flashlightOn={hud.flashlightOn}
        crouching={hud.crouching}
        sprinting={hud.sprinting}
        prompt={hud.prompt}
        inVehicle={hud.inVehicle}
        onMove={handleMove}
        onLookDelta={handleLookDelta}
        onSprintHeld={handleSprintHeld}
        onToggleCrouch={handleToggleCrouch}
        onToggleFlashlight={handleToggleFlashlight}
        onInteractHeld={handleInteractHeld}
        onToggleVehicle={handleToggleVehicle}
        meteorActive={hud.meteorActive}
        meteorCharge={hud.meteorCharge}
        meteorTier={hud.meteorTier}
        meteorTierLabel={hud.meteorTierLabel}
        meteorCooldown={hud.meteorCooldown}
        onMeteorDown={handleMeteorDown}
        onMeteorUp={handleMeteorUp}
        singularityActive={hud.singularityActive}
        singularityCharge={hud.singularityCharge}
        singularityPhase={hud.singularityPhase}
        singularityLabel={hud.singularityLabel}
        singularityCooldown={hud.singularityCooldown}
        onSingularityDown={handleSingularityDown}
        onSingularityUp={handleSingularityUp}
      />

      {loadState.ready && (
        <Hud
          hud={hud}
          settings={settings}
          onStart={handleStart}
          onResume={handleResume}
          onRestart={handleRestart}
          onTitle={handleTitle}
          onUpdateSettings={handleUpdateSettings}
        />
      )}

      {!loadState.ready && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#06080c] text-[#e6dfd3] px-6 select-none"
          role="status"
          aria-live="polite"
        >
          <h1
            className="text-4xl sm:text-5xl tracking-[0.28em] font-semibold text-[#efe8dc] mb-6"
            style={{ fontFamily: 'Cinzel, Georgia, serif' }}
          >
            UMBRA
          </h1>
          <div className="w-64 sm:w-72 h-[2px] bg-white/15 overflow-hidden mb-3">
            <div
              className="h-full bg-[#d8a25e] transition-[width] duration-150 ease-out"
              style={{ width: `${Math.max(4, Math.min(100, loadState.progress))}%` }}
            />
          </div>
          <p
            className="text-xs uppercase tracking-[0.2em] text-[#a9a194]"
            style={{ fontFamily: '"IBM Plex Mono", ui-monospace, monospace' }}
          >
            {loadState.label}
          </p>
        </div>
      )}
    </main>
  );
}
