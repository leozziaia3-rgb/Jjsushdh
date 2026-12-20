import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { InteractionPrompt } from '../game/types';

interface TouchControlsProps {
  visible: boolean;
  battery: number;
  stamina: number;
  flashlightOn: boolean;
  crouching: boolean;
  sprinting: boolean;
  prompt: InteractionPrompt | null;
  inVehicle?: boolean;
  onMove: (x: number, y: number) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onSprintHeld: (held: boolean) => void;
  onToggleCrouch: () => void;
  onToggleFlashlight: () => void;
  onInteractHeld: (held: boolean) => void;
  onToggleVehicle?: () => void;
  meteorActive?: boolean;
  meteorCharge?: number;
  meteorTier?: number;
  meteorTierLabel?: string;
  meteorCooldown?: number;
  onMeteorDown?: () => void;
  onMeteorUp?: () => void;
  singularityActive?: boolean;
  singularityCharge?: number;
  singularityPhase?: number;
  singularityLabel?: string;
  singularityCooldown?: number;
  onSingularityDown?: () => void;
  onSingularityUp?: () => void;
}

const JOY_RADIUS = 46;
const DEADZONE = 0.08;

function RingArc({
  radius,
  stroke,
  progress,
  color,
}: {
  radius: number;
  stroke: number;
  progress: number;
  color: string;
}) {
  const c = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  return (
    <svg
      className="pointer-events-none absolute inset-0 w-full h-full -rotate-90"
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <circle
        cx="32"
        cy="32"
        r={radius}
        fill="none"
        stroke="rgba(230, 226, 216, 0.14)"
        strokeWidth={stroke}
      />
      <circle
        cx="32"
        cy="32"
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeDasharray={c}
        strokeDashoffset={c * (1 - clamped)}
        strokeLinecap="round"
      />
    </svg>
  );
}

export const TouchControls: React.FC<TouchControlsProps> = ({
  visible,
  battery,
  stamina,
  flashlightOn,
  crouching,
  sprinting,
  prompt,
  inVehicle = false,
  onMove,
  onLookDelta,
  onSprintHeld,
  onToggleCrouch,
  onToggleFlashlight,
  onInteractHeld,
  onToggleVehicle,
  meteorActive = false,
  meteorCharge = 0,
  meteorTier = 0,
  meteorTierLabel = '',
  meteorCooldown = 0,
  onMeteorDown,
  onMeteorUp,
  singularityActive = false,
  singularityCharge = 0,
  singularityPhase = 0,
  singularityLabel = '',
  singularityCooldown = 0,
  onSingularityDown,
  onSingularityUp,
}) => {
  const joyRef = useRef<HTMLDivElement | null>(null);
  const joyPointerId = useRef<number | null>(null);
  const lookPointerId = useRef<number | null>(null);
  const lastLookPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const [puck, setPuck] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [joyActive, setJoyActive] = useState(false);

  // Dedicated multi-touch state for driving buttons (active only when inVehicle)
  const carInputsRef = useRef({ left: false, right: false, gas: false, brake: false });
  const [carPressed, setCarPressed] = useState({ left: false, right: false, gas: false, brake: false });

  const emitCarMove = useCallback(() => {
    const c = carInputsRef.current;
    const steer = (c.right ? 1 : 0) - (c.left ? 1 : 0);
    const throttle = (c.gas ? 1 : 0) - (c.brake ? 1 : 0);
    onMove(steer, throttle);
  }, [onMove]);

  const setCarBtn = useCallback(
    (key: 'left' | 'right' | 'gas' | 'brake', held: boolean) => {
      if (carInputsRef.current[key] === held) return;
      carInputsRef.current[key] = held;
      setCarPressed({ ...carInputsRef.current });
      emitCarMove();
    },
    [emitCarMove]
  );

  useEffect(() => {
    if (!visible || !inVehicle) {
      const c = carInputsRef.current;
      if (c.left || c.right || c.gas || c.brake) {
        carInputsRef.current = { left: false, right: false, gas: false, brake: false };
        setCarPressed({ left: false, right: false, gas: false, brake: false });
        onMove(0, 0);
      }
    }
  }, [visible, inVehicle, onMove]);

  const updateJoyFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const el = joyRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > JOY_RADIUS) {
        dx = (dx / dist) * JOY_RADIUS;
        dy = (dy / dist) * JOY_RADIUS;
      }
      setPuck({ x: dx, y: dy });
      let nx = dx / JOY_RADIUS;
      let ny = -dy / JOY_RADIUS; // Up = positive forward
      if (Math.hypot(nx, ny) < DEADZONE) {
        nx = 0;
        ny = 0;
      }
      onMove(nx, ny);
    },
    [onMove]
  );

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    joyPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setJoyActive(true);
    updateJoyFromClient(e.clientX, e.clientY);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    updateJoyFromClient(e.clientX, e.clientY);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    joyPointerId.current = null;
    setJoyActive(false);
    setPuck({ x: 0, y: 0 });
    onMove(0, 0);
  };

  // Full-surface look drag handler (behind buttons & joystick)
  const handleLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== null) return;
    lookPointerId.current = e.pointerId;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    const dx = e.clientX - lastLookPos.current.x;
    const dy = e.clientY - lastLookPos.current.y;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    onLookDelta(dx, dy);
  };

  const handleLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    lookPointerId.current = null;
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none safe-area-hud">
      {/* Invisible drag surface for smooth camera look on touch/mouse */}
      <div
        className="absolute inset-0 pointer-events-auto"
        data-testid="look-pad"
        onPointerDown={handleLookDown}
        onPointerMove={handleLookMove}
        onPointerUp={handleLookUp}
        onPointerCancel={handleLookUp}
        style={{ touchAction: 'none' }}
      />

      {/* Left Thumb: Steering Buttons when in vehicle, Virtual Joystick on foot */}
      {inVehicle ? (
        <div
          data-testid="car-steer-controls"
          className="pointer-events-none fixed bottom-6 left-4 sm:bottom-8 sm:left-7 flex items-center gap-3"
        >
          <button
            type="button"
            data-testid="btn-steer-left"
            aria-label="Girar a la izquierda"
            aria-pressed={carPressed.left}
            onPointerDown={(e) => {
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore capture fallback
              }
              setCarBtn('left', true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              setCarBtn('left', false);
            }}
            onPointerCancel={() => setCarBtn('left', false)}
            className="pointer-events-auto touch-btn w-[68px] h-[68px] sm:w-[74px] sm:h-[74px] rounded-full flex items-center justify-center text-[#f6efe0]"
            style={{
              touchAction: 'none',
              background: carPressed.left ? 'rgba(226, 180, 109, 0.38)' : 'rgba(12, 15, 22, 0.72)',
              border: `1.5px solid ${carPressed.left ? 'rgba(226, 180, 109, 0.92)' : 'rgba(230, 226, 216, 0.3)'}`,
              boxShadow: '0 4px 16px rgba(0,0,0,0.55)',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>

          <button
            type="button"
            data-testid="btn-steer-right"
            aria-label="Girar a la derecha"
            aria-pressed={carPressed.right}
            onPointerDown={(e) => {
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore capture fallback
              }
              setCarBtn('right', true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              setCarBtn('right', false);
            }}
            onPointerCancel={() => setCarBtn('right', false)}
            className="pointer-events-auto touch-btn w-[68px] h-[68px] sm:w-[74px] sm:h-[74px] rounded-full flex items-center justify-center text-[#f6efe0]"
            style={{
              touchAction: 'none',
              background: carPressed.right ? 'rgba(226, 180, 109, 0.38)' : 'rgba(12, 15, 22, 0.72)',
              border: `1.5px solid ${carPressed.right ? 'rgba(226, 180, 109, 0.92)' : 'rgba(230, 226, 216, 0.3)'}`,
              boxShadow: '0 4px 16px rgba(0,0,0,0.55)',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      ) : (
        <div
          ref={joyRef}
          data-testid="virtual-joystick"
          role="application"
          aria-label="Joystick de movimiento"
          onPointerDown={handleJoyDown}
          onPointerMove={handleJoyMove}
          onPointerUp={handleJoyUp}
          onPointerCancel={handleJoyUp}
          className="pointer-events-auto fixed bottom-6 left-5 sm:bottom-8 sm:left-7 w-[116px] h-[116px] rounded-full flex items-center justify-center"
          style={{
            touchAction: 'none',
            background: joyActive ? 'rgba(14, 18, 26, 0.56)' : 'rgba(10, 13, 18, 0.36)',
            border: `1px solid ${joyActive ? 'rgba(226, 180, 109, 0.55)' : 'rgba(230, 226, 216, 0.24)'}`,
            boxShadow: 'inset 0 0 24px rgba(0,0,0,0.45)',
          }}
        >
          {/* Etched compass ticks inside ring */}
          <svg className="pointer-events-none absolute inset-0 w-full h-full opacity-45" viewBox="0 0 116 116" aria-hidden="true">
            <line x1="58" y1="10" x2="58" y2="18" stroke="#e6e2d8" strokeWidth="1.2" />
            <line x1="58" y1="98" x2="58" y2="106" stroke="#e6e2d8" strokeWidth="1.2" />
            <line x1="10" y1="58" x2="18" y2="58" stroke="#e6e2d8" strokeWidth="1.2" />
            <line x1="98" y1="58" x2="106" y2="58" stroke="#e6e2d8" strokeWidth="1.2" />
            <circle cx="58" cy="58" r="24" fill="none" stroke="rgba(230,226,216,0.16)" strokeWidth="1" strokeDasharray="3 4" />
          </svg>

          {/* Thumbstick puck */}
          <div
            className="pointer-events-none w-12 h-12 rounded-full transition-opacity duration-150"
            style={{
              transform: `translate3d(${puck.x}px, ${puck.y}px, 0)`,
              background: joyActive
                ? 'radial-gradient(circle at 35% 30%, rgba(226, 180, 109, 0.92), rgba(145, 98, 42, 0.85))'
                : 'radial-gradient(circle at 35% 30%, rgba(230, 226, 216, 0.45), rgba(65, 72, 84, 0.65))',
              border: '1px solid rgba(255, 250, 238, 0.45)',
              boxShadow: '0 4px 14px rgba(0, 0, 0, 0.55)',
            }}
          />
        </div>
      )}

      {/* Right Thumb: Gas/Brake + Salir/Faros in vehicle, Action cluster on foot */}
      <div className="pointer-events-none fixed bottom-6 right-4 sm:bottom-8 sm:right-7 flex flex-col items-end gap-3">
        {/* Contextual Vehicle Controls (Salir, Faros, Freno & Acelerar) */}
        {inVehicle && (
          <>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                data-testid="btn-flashlight"
                aria-label={flashlightOn ? 'Apagar faros' : 'Encender faros'}
                aria-pressed={flashlightOn}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onToggleFlashlight();
                }}
                className="pointer-events-auto touch-btn relative w-[48px] h-[48px] rounded-full flex items-center justify-center text-[#f6efe0]"
                style={{
                  background: flashlightOn ? 'rgba(226, 180, 109, 0.28)' : 'rgba(12, 15, 22, 0.68)',
                  border: `1px solid ${flashlightOn ? 'rgba(226, 180, 109, 0.7)' : 'rgba(230, 226, 216, 0.24)'}`,
                  boxShadow: '0 4px 14px rgba(0,0,0,0.5)',
                  touchAction: 'none',
                }}
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 4h6l1 4-2 2v8a2 2 0 01-2 2h0a2 2 0 01-2-2v-8L8 8l1-4z" />
                  {flashlightOn && <path d="M12 1v1M5 5l1 1M19 5l-1 1" />}
                </svg>
              </button>

              {onToggleVehicle && (
                <button
                  type="button"
                  data-testid="btn-exit-vehicle"
                  aria-label="Salir del coche"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onToggleVehicle();
                  }}
                  className="pointer-events-auto touch-btn relative flex items-center gap-2 h-12 px-4 rounded-full text-xs font-semibold tracking-wide text-[#0b0d12] whitespace-nowrap"
                  style={{
                    background: 'rgba(226, 180, 109, 0.94)',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.55)',
                    touchAction: 'none',
                  }}
                >
                  <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
                  </svg>
                  <span>Salir</span>
                </button>
              )}
            </div>

            <div data-testid="car-pedal-controls" className="flex items-end gap-3">
              <button
                type="button"
                data-testid="btn-brake"
                aria-label="Frenar o marcha atrás"
                aria-pressed={carPressed.brake}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore capture fallback
                  }
                  setCarBtn('brake', true);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  setCarBtn('brake', false);
                }}
                onPointerCancel={() => setCarBtn('brake', false)}
                className="pointer-events-auto touch-btn w-[68px] h-[68px] rounded-2xl flex flex-col items-center justify-center gap-1 text-[#f6efe0]"
                style={{
                  touchAction: 'none',
                  background: carPressed.brake ? 'rgba(186, 46, 38, 0.62)' : 'rgba(28, 12, 14, 0.72)',
                  border: `1.5px solid ${carPressed.brake ? 'rgba(242, 108, 96, 0.95)' : 'rgba(220, 96, 86, 0.5)'}`,
                  boxShadow: '0 4px 16px rgba(0,0,0,0.55)',
                }}
              >
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 9l6 6 6-6" />
                </svg>
                <span className="font-mono-num text-[9px] font-bold tracking-[0.14em] uppercase">Freno</span>
              </button>

              <button
                type="button"
                data-testid="btn-gas"
                aria-label="Acelerar"
                aria-pressed={carPressed.gas}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore capture fallback
                  }
                  setCarBtn('gas', true);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  setCarBtn('gas', false);
                }}
                onPointerCancel={() => setCarBtn('gas', false)}
                className="pointer-events-auto touch-btn w-[78px] h-[78px] rounded-2xl flex flex-col items-center justify-center gap-1 text-[#f6efe0]"
                style={{
                  touchAction: 'none',
                  background: carPressed.gas ? 'rgba(226, 180, 109, 0.45)' : 'rgba(12, 16, 22, 0.76)',
                  border: `1.5px solid ${carPressed.gas ? 'rgba(226, 180, 109, 0.95)' : 'rgba(226, 180, 109, 0.58)'}`,
                  boxShadow: '0 4px 18px rgba(0,0,0,0.6)',
                }}
              >
                <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 15l6-6 6 6" />
                </svg>
                <span className="font-mono-num text-[10px] font-bold tracking-[0.14em] uppercase">Gas</span>
              </button>
            </div>
          </>
        )}

        {/* Contextual Interact / Pickup / Enter Vehicle Button */}
        {!inVehicle && prompt && (
          <button
            type="button"
            data-testid="btn-interact"
            aria-label={`${prompt.actionText}: ${prompt.label}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onInteractHeld(true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              onInteractHeld(false);
            }}
            onPointerCancel={() => onInteractHeld(false)}
            onPointerLeave={() => onInteractHeld(false)}
            className="pointer-events-auto touch-btn relative flex items-center gap-2.5 h-12 px-4 rounded-full text-xs font-semibold tracking-wide text-[#0b0d12] whitespace-nowrap"
            style={{
              background: 'rgba(226, 180, 109, 0.92)',
              boxShadow: '0 4px 20px rgba(0,0,0,0.55)',
              touchAction: 'none',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
            </svg>
            <span>{prompt.actionText}</span>
            {prompt.progress > 0 && (
              <span className="font-mono-num text-[11px]">{Math.round(prompt.progress * 100)}%</span>
            )}
          </button>
        )}

        {/* Upper row: Star button & Crouch (hidden while driving to declutter cockpit view) */}
        {!inVehicle && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="btn-star"
            aria-label={meteorActive ? `Meteoro nivel ${meteorTier}` : 'Invocar meteoro'}
            onPointerDown={(e) => {
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore capture fallback
              }
              onMeteorDown?.();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              onMeteorUp?.();
            }}
            onPointerCancel={(e) => {
              e.stopPropagation();
              onMeteorUp?.();
            }}
            className="pointer-events-auto touch-btn relative w-[52px] h-[52px] rounded-full flex items-center justify-center text-[#f1ede4] transition-transform duration-100"
            style={{
              transform: meteorActive ? `scale(${1.05 + meteorCharge * 0.14})` : 'scale(1)',
              background: meteorActive
                ? meteorTier >= 5
                  ? 'rgba(186, 48, 18, 0.94)'
                  : 'rgba(138, 28, 20, 0.92)'
                : meteorCooldown > 0
                  ? 'rgba(58, 22, 20, 0.62)'
                  : 'rgba(92, 24, 22, 0.78)',
              border: `1.5px solid ${
                meteorActive
                  ? meteorTier >= 4
                    ? 'rgba(255, 224, 128, 0.95)'
                    : 'rgba(255, 132, 72, 0.92)'
                  : 'rgba(232, 92, 76, 0.6)'
              }`,
              boxShadow: meteorActive
                ? `0 0 ${14 + meteorCharge * 20}px rgba(255, 102, 34, 0.75), 0 4px 12px rgba(0,0,0,0.5)`
                : '0 4px 12px rgba(0,0,0,0.45)',
              touchAction: 'none',
            }}
          >
            {(meteorActive || meteorCooldown > 0) && (
              <RingArc
                radius={28}
                stroke={3.0}
                progress={meteorActive ? meteorCharge : 1 - meteorCooldown}
                color={
                  meteorActive
                    ? meteorTier >= 5
                      ? '#fef08a'
                      : meteorTier >= 3
                        ? '#fb923c'
                        : '#f87171'
                    : 'rgba(230,226,216,0.35)'
                }
              />
            )}
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill={meteorActive ? 'rgba(255,214,120,0.85)' : 'none'} stroke="currentColor" strokeWidth="1.9">
              <path d="M12 3l2.2 4.5L19 9l-3.5 3.2L16.5 17 12 14.5 7.5 17l1-4.8L5 9l4.8-1.5L12 3z" strokeLinejoin="round" />
            </svg>
            {meteorActive && meteorTierLabel && (
              <span
                data-testid="meteor-tier-badge"
                className="pointer-events-none absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 rounded-full bg-[#190908] border border-[#fb923c] text-[10px] font-bold text-[#fde68a] flex items-center justify-center leading-none"
                style={{ fontFamily: 'Cinzel, Georgia, serif' }}
              >
                {meteorTierLabel}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="btn-crouch"
            aria-label={crouching ? 'Levantarse' : 'Agacharse'}
            aria-pressed={crouching}
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleCrouch();
            }}
            className="pointer-events-auto touch-btn relative w-[52px] h-[52px] rounded-full flex items-center justify-center text-[#f1ede4]"
            style={{
              background: crouching ? 'rgba(226, 180, 109, 0.34)' : 'rgba(14, 18, 26, 0.64)',
              border: `1px solid ${crouching ? 'rgba(226, 180, 109, 0.8)' : 'rgba(230, 226, 216, 0.28)'}`,
              boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
              touchAction: 'none',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="6" r="2.2" />
              <path d="M9 12l3-2 3 2M7 18l3-4h4l3 4" />
            </svg>
          </button>
        </div>
        )}

        {/* Lower row: Flashlight & Sprint (on foot only) */}
        {!inVehicle && (
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            data-testid="btn-flashlight"
            aria-label={singularityActive ? `Singularidad ${singularityLabel}` : 'Horizonte de Eventos'}
            aria-pressed={singularityActive}
            onPointerDown={(e) => {
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore synthetic events without active pointerId
              }
              onSingularityDown?.();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              onSingularityUp?.();
            }}
            onPointerCancel={(e) => {
              e.stopPropagation();
              onSingularityUp?.();
            }}
            className="pointer-events-auto relative w-[60px] h-[60px] rounded-full flex items-center justify-center active:scale-95 transition-transform"
            style={{
              background: singularityActive
                ? singularityPhase >= 3
                  ? 'radial-gradient(circle, rgba(8,10,20,0.96) 28%, rgba(84,118,245,0.42) 100%)'
                  : singularityPhase >= 2
                  ? 'radial-gradient(circle, rgba(8,8,12,0.96) 28%, rgba(226,158,72,0.38) 100%)'
                  : 'radial-gradient(circle, rgba(8,8,14,0.95) 28%, rgba(164,186,232,0.30) 100%)'
                : 'rgba(10, 13, 22, 0.72)',
              border: `1px solid ${
                singularityActive
                  ? singularityPhase >= 3
                    ? 'rgba(130, 175, 255, 0.92)'
                    : singularityPhase >= 2
                    ? 'rgba(244, 186, 98, 0.85)'
                    : 'rgba(196, 214, 245, 0.72)'
                  : 'rgba(182, 200, 232, 0.34)'
              }`,
              boxShadow: singularityActive
                ? singularityPhase >= 3
                  ? '0 0 24px rgba(108, 152, 255, 0.65), inset 0 0 10px rgba(0,0,0,0.9)'
                  : '0 0 16px rgba(232, 168, 86, 0.42), inset 0 0 8px rgba(0,0,0,0.85)'
                : '0 4px 14px rgba(0,0,0,0.52)',
              color: singularityActive ? '#eef4ff' : 'rgba(220, 230, 248, 0.9)',
            }}
          >
            <RingArc
              radius={27}
              stroke={singularityActive ? 3.2 : 2.6}
              progress={singularityActive ? Math.max(0.08, singularityCharge) : 1 - singularityCooldown}
              color={
                singularityActive
                  ? singularityPhase >= 3
                    ? '#8bb8ff'
                    : singularityPhase >= 2
                    ? '#f5b864'
                    : '#c8d8f5'
                  : singularityCooldown > 0.02
                  ? 'rgba(130, 148, 182, 0.45)'
                  : 'rgba(168, 194, 242, 0.65)'
              }
            />
            {singularityActive && singularityLabel && (
              <span
                className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] tracking-[0.18em] font-semibold"
                style={{
                  color: singularityPhase >= 3 ? '#9ec6ff' : singularityPhase >= 2 ? '#f8ca7e' : '#dce6fa',
                  textShadow: '0 1px 6px rgba(0,0,0,0.92)',
                }}
              >
                {singularityLabel}
              </span>
            )}
            {/* Minimalist Event Horizon & tilted accretion ring icon */}
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.6">
              <ellipse cx="12" cy="12" rx="9.5" ry="3.2" transform="rotate(-18 12 12)" />
              <circle cx="12" cy="12" r="4.1" fill="#05060a" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>

          <button
            type="button"
            data-testid="btn-sprint"
            aria-label="Correr"
            onPointerDown={(e) => {
              e.stopPropagation();
              onSprintHeld(true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              onSprintHeld(false);
            }}
            onPointerCancel={() => onSprintHeld(false)}
            onPointerLeave={() => onSprintHeld(false)}
            className="pointer-events-auto touch-btn relative w-[64px] h-[64px] rounded-full flex items-center justify-center text-[#f6efe0]"
            style={{
              background: sprinting ? 'rgba(226, 180, 109, 0.34)' : 'rgba(12, 15, 22, 0.68)',
              border: `1px solid ${sprinting ? 'rgba(226, 180, 109, 0.85)' : 'rgba(230, 226, 216, 0.28)'}`,
              boxShadow: '0 4px 16px rgba(0,0,0,0.55)',
              touchAction: 'none',
            }}
          >
            <RingArc
              radius={28}
              stroke={2.6}
              progress={stamina / 100}
              color={stamina < 25 ? '#c95c48' : '#e6e2d8'}
            />
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="14" cy="5.5" r="2" />
              <path d="M7 18l3-5 3 2 2-4M9 11l3-2 4 1.5M14 19l-1-4" />
            </svg>
          </button>
        </div>
        )}
      </div>
    </div>
  );
};
