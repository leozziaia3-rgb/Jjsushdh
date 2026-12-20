/**
 * Pure placement & resting-surface metadata for realistic grounded pickups.
 * Decoupled from Three.js so it can be deterministically unit-tested with node:test.
 */

export type PickupRestKind = 'pelican_case' | 'wood_crate' | 'stone_altar' | 'tabletop' | 'ground_tripod';

export interface PickupPlacementSpec {
  restKind: PickupRestKind;
  /** Height from the base of the resting support to where the pickup bottom sits (meters) */
  pickupSeatY: number;
  /** Slight organic resting yaw so props never look stamped on a grid (radians) */
  yaw: number;
  /** Whether the support prop aligns gently with local terrain slope */
  alignToSlope: boolean;
  /** Contact shadow disc radius (meters) */
  shadowRadius: number;
  /** Tiny diegetic indicator LED color (hex), or null for purely passive physical props */
  ledColor: number | null;
}

/** Deterministic hash in [0, 1) from string id */
export function hashId(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

/** Exact workbench tabletop height inside cabins relative to cabin base Y */
export const CABIN_TABLETOP_Y_OFFSET = 0.52 + 0.04 + 0.82 + 0.0425; // 1.4225 m

/** Resolves authentic physical rest props and grounding heights for every pickup ID. */
export function resolvePickupPlacement(id: string, kind: 'fuse' | 'battery'): PickupPlacementSpec {
  const r = hashId(id);
  const yaw = (r - 0.5) * Math.PI * 1.4;

  // Indoor cabin workbench pickups rest flush on the real timber tabletop
  if (id === 'fuse-cabin' || id === 'bat-lumber' || id === 'bat-infirmary') {
    return {
      restKind: 'tabletop',
      pickupSeatY: 0,
      yaw: (r - 0.5) * 0.65,
      alignToSlope: false,
      shadowRadius: 0.26,
      ledColor: kind === 'fuse' ? 0xff7a2a : 0x6cd48f,
    };
  }

  // Chapel altar stone & cemetery mausoleum plinth pickups
  if (id === 'fuse-chapel' || id === 'fuse-cemetery') {
    return {
      restKind: 'stone_altar',
      pickupSeatY: 0.145,
      yaw: id === 'fuse-chapel' ? 0.08 : -0.35,
      alignToSlope: false,
      shadowRadius: 0.36,
      ledColor: 0xff6e24,
    };
  }

  // Outdoor fuses rest inside an open weatherproof Pelican-style steel/polymer equipment case on a damp field crate
  if (kind === 'fuse') {
    return {
      restKind: 'pelican_case',
      pickupSeatY: 0.485,
      yaw,
      alignToSlope: true,
      shadowRadius: 0.52,
      ledColor: 0xff6a22,
    };
  }

  // Outdoor 6V lead-acid batteries rest on a weathered timber supply crate
  return {
    restKind: 'wood_crate',
    pickupSeatY: 0.39,
    yaw,
    alignToSlope: true,
    shadowRadius: 0.44,
    ledColor: 0x63d68b,
  };
}

/**
 * Computes a gentle slope-alignment quaternion tilt (clamped so crates/cases never look cartoonishly tipped).
 */
export function clampSlopeTilt(nx: number, ny: number, nz: number, maxRad = 0.18): { rx: number; rz: number } {
  const safeY = Math.max(0.25, ny);
  const rx = Math.max(-maxRad, Math.min(maxRad, Math.atan2(nz, safeY))) || 0;
  const rz = Math.max(-maxRad, Math.min(maxRad, -Math.atan2(nx, safeY))) || 0;
  return { rx, rz };
}
