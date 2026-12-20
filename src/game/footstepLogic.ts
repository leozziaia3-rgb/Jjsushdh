import type { SurfaceType } from './types';

export type FootstepSide = 'left' | 'right';
export type FootstepKind = 'puddle' | 'mud' | 'gravel' | 'wet_transfer' | 'none';

export interface BootWetnessState {
  water: number; // 0..1 standing water carried on boot soles
  mud: number;   // 0..1 wet mud/silt carried in boot tread lugs
}

export interface FootstepResolution {
  next: BootWetnessState;
  kind: FootstepKind;
  imprintAlpha: number;
  splashStrength: number;
}

/**
 * Pure gait-phase heel-strike detector synced directly with `solveGaitPose()` in `gait.ts`.
 * Left boot strikes at normalized cycle pL = 0.0 (phase = 2π·k).
 * Right boot strikes at normalized cycle pL = 0.5 (phase = 2π·k + π).
 * Returns null if idle or if no heel-strike boundary was crossed during this frame.
 */
export function detectHeelStrike(
  prevPhaseRad: number,
  nextPhaseRad: number,
  strideDir: number,
  moveBlend: number
): FootstepSide | null {
  if (moveBlend < 0.14) return null;
  if (!Number.isFinite(prevPhaseRad) || !Number.isFinite(nextPhaseRad)) return null;
  const delta = nextPhaseRad - prevPhaseRad;
  if (Math.abs(delta) < 1e-4) return null;
  // Ignore extreme jumps caused by resets or teleports
  if (Math.abs(delta) > Math.PI * 0.9) return null;

  const twoPi = Math.PI * 2;
  const prevNorm = (((prevPhaseRad * strideDir) / twoPi) % 1 + 1) % 1;
  const nextNorm = (((nextPhaseRad * strideDir) / twoPi) % 1 + 1) % 1;

  // Forward cycle progression wraps 0.99 -> 0.01 for left heel strike, crosses 0.5 for right
  if (strideDir >= 0) {
    if (prevNorm > 0.72 && nextNorm < 0.28) return 'left';
    if (prevNorm < 0.5 && nextNorm >= 0.5) return 'right';
  } else {
    // Walking backward: phase decreases in effective stride coordinate
    if (prevNorm < 0.28 && nextNorm > 0.72) return 'left';
    if (prevNorm >= 0.5 && nextNorm < 0.5) return 'right';
  }
  return null;
}

/**
 * Detects the push-off toe-off flick synced with `solveGaitPose()` in `gait.ts`.
 * Left toe-off occurs around pL = 0.25, right toe-off around pL = 0.75.
 * Used to kick a subtle backward rooster-tail arc of water droplets & wet mud off the lifting boot.
 */
export function detectToeOff(
  prevPhaseRad: number,
  nextPhaseRad: number,
  strideDir: number,
  moveBlend: number
): FootstepSide | null {
  if (moveBlend < 0.22) return null;
  if (!Number.isFinite(prevPhaseRad) || !Number.isFinite(nextPhaseRad)) return null;
  const delta = nextPhaseRad - prevPhaseRad;
  if (Math.abs(delta) < 1e-4 || Math.abs(delta) > Math.PI * 0.9) return null;

  const twoPi = Math.PI * 2;
  const prevNorm = (((prevPhaseRad * strideDir) / twoPi) % 1 + 1) % 1;
  const nextNorm = (((nextPhaseRad * strideDir) / twoPi) % 1 + 1) % 1;

  if (strideDir >= 0) {
    if (prevNorm < 0.25 && nextNorm >= 0.25) return 'left';
    if (prevNorm < 0.75 && nextNorm >= 0.75) return 'right';
  } else {
    if (prevNorm >= 0.25 && nextNorm < 0.25) return 'left';
    if (prevNorm >= 0.75 && nextNorm < 0.75) return 'right';
  }
  return null;
}

/**
 * Tracks boot sole water/mud carry-over across footsteps so walking out of a puddle
 * or muddy trail onto wooden cabin porches or chapel stone naturally tracks damp footprints
 * that progressively dry over 4–6 steps.
 */
export function advanceBootWetness(
  prev: BootWetnessState,
  surface: SurfaceType,
  puddleMask: number
): FootstepResolution {
  const water = Math.max(0, Math.min(1, prev.water));
  const mud = Math.max(0, Math.min(1, prev.mud));
  const p = Math.max(0, Math.min(1, puddleMask));

  if (surface === 'puddle' || surface === 'water_shallow' || p > 0.52) {
    return {
      next: {
        water: 1.0,
        mud: Math.max(mud * 0.72, 0.35),
      },
      kind: 'puddle',
      imprintAlpha: 0.72,
      splashStrength: 0.78 + p * 0.38,
    };
  }

  if (surface === 'moss' || surface === 'mud' || surface === 'grass' || surface === 'leaves') {
    const soaked = p > 0.22 || surface === 'mud';
    return {
      next: {
        water: soaked ? Math.max(water * 0.85, 0.65) : Math.max(water * 0.78, 0.32),
        mud: surface === 'leaves' ? Math.max(mud * 0.86, 0.65) : 1.0,
      },
      kind: 'mud',
      imprintAlpha: surface === 'grass' ? 0.84 : 0.94,
      splashStrength: soaked ? 0.85 : 0.56,
    };
  }

  if (surface === 'gravel') {
    const soaked = p > 0.18;
    return {
      next: {
        water: soaked ? Math.max(water * 0.88, 0.62) : Math.max(water * 0.76, 0.26),
        mud: Math.max(mud * 0.84, 0.78),
      },
      kind: soaked ? 'mud' : 'gravel',
      imprintAlpha: soaked ? 0.92 : 0.82,
      splashStrength: soaked ? 0.74 : 0.44,
    };
  }

  // Solid interior/dry surfaces ('wood' | 'stone'): transfer wet/muddy sole prints if carried!
  const carry = Math.max(water, mud * 0.9);
  if (carry > 0.16) {
    return {
      next: {
        water: water * 0.68,
        mud: mud * 0.72,
      },
      kind: 'wet_transfer',
      imprintAlpha: Math.min(0.76, carry * 0.78),
      splashStrength: water > 0.5 ? 0.22 : 0.08,
    };
  }

  return {
    next: { water: water * 0.5, mud: mud * 0.55 },
    kind: 'none',
    imprintAlpha: 0,
    splashStrength: 0,
  };
}

/** How long (seconds) a footprint lingers before melting back into rain-soaked earth or drying */
export function footprintDuration(kind: FootstepKind): number {
  switch (kind) {
    case 'mud':
      return 38;
    case 'gravel':
      return 32;
    case 'puddle':
      return 14;
    case 'wet_transfer':
      return 22;
    default:
      return 0;
  }
}

/** Computes realistic step impact energy from movement state */
export function computeStepEnergy(sprinting: boolean, crouching: boolean, speed: number): number {
  const speedNorm = Math.max(0.25, Math.min(1.25, speed / 4.2));
  if (crouching) return 0.42 * speedNorm;
  if (sprinting) return Math.min(1.45, 1.15 * speedNorm);
  return 0.82 * speedNorm;
}
