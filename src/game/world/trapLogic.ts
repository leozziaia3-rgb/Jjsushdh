/**
 * Pure TypeScript trap logic & catalog for "Umbra: Terror en el bosque".
 * Zero Three.js dependencies so unit tests run directly via node:test.
 */

import { WORLD_POI_COORDS } from './splinesAndWater.ts';

export type TrapKind = 'bear_trap' | 'tripwire' | 'stake_pit';
export type TrapStatus = 'armed' | 'sprung' | 'disarmed';

export interface TrapDef {
  id: string;
  kind: TrapKind;
  x: number;
  z: number;
  rotY: number;
  triggerRadius: number;
  disarmRadius: number;
  damage: number;
  slowDuration: number; // seconds
  hintES: string;
}

export interface TrapRuntimeState {
  status: TrapStatus;
  discovered: boolean;
}

/**
 * Hand-curated fair trap placements along mysterious paths, settlement approaches,
 * and deep forest flanks. All traps maintain >= 45 m clear safety buffer around spawn!
 */
export const WORLD_TRAP_DEFS: readonly TrapDef[] = [
  // Mysterious pilgrim trace (monoliths -> citadel)
  { id: 'trap_bear_pilgrim_1', kind: 'bear_trap', x: -252, z: -148, rotY: 0.4, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_wire_pilgrim_2', kind: 'tripwire', x: -278, z: -206, rotY: 1.1, triggerRadius: 1.35, disarmRadius: 2.8, damage: 16, slowDuration: 2.6, hintES: 'Cable trampa' },
  { id: 'trap_pit_citadel_app', kind: 'stake_pit', x: -204, z: -298, rotY: 0.25, triggerRadius: 1.3, disarmRadius: 3.0, damage: 26, slowDuration: 3.6, hintES: 'Foso de estacas' },
  { id: 'trap_bear_citadel_gate', kind: 'bear_trap', x: -162, z: -286, rotY: -0.35, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },

  // Smuggler's bog & marsh hamlet approaches
  { id: 'trap_wire_bog_1', kind: 'tripwire', x: -112, z: 196, rotY: 0.8, triggerRadius: 1.35, disarmRadius: 2.8, damage: 16, slowDuration: 2.6, hintES: 'Cable trampa' },
  { id: 'trap_bear_bog_2', kind: 'bear_trap', x: -58, z: 238, rotY: -0.2, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_pit_marsh_trail', kind: 'stake_pit', x: 8, z: 228, rotY: 0.6, triggerRadius: 1.3, disarmRadius: 3.0, damage: 26, slowDuration: 3.6, hintES: 'Foso de estacas' },

  // Whispering crest trail (crypt -> overlook)
  { id: 'trap_bear_crest_1', kind: 'bear_trap', x: 46, z: -280, rotY: 0.15, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_wire_crest_2', kind: 'tripwire', x: 146, z: -270, rotY: 1.45, triggerRadius: 1.35, disarmRadius: 2.8, damage: 16, slowDuration: 2.6, hintES: 'Cable trampa' },
  { id: 'trap_pit_crest_3', kind: 'stake_pit', x: 248, z: -268, rotY: -0.4, triggerRadius: 1.3, disarmRadius: 3.0, damage: 26, slowDuration: 3.6, hintES: 'Foso de estacas' },

  // Trapper's cut & eastern wilds (hunter -> river_hamlet -> survey_camp)
  { id: 'trap_bear_trapper_1', kind: 'bear_trap', x: 118, z: -18, rotY: 0.72, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_wire_trapper_2', kind: 'tripwire', x: 192, z: 10, rotY: 0.3, triggerRadius: 1.35, disarmRadius: 2.8, damage: 16, slowDuration: 2.6, hintES: 'Cable trampa' },
  { id: 'trap_bear_survey_1', kind: 'bear_trap', x: 282, z: 106, rotY: 1.2, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_pit_east_wilds', kind: 'stake_pit', x: 368, z: -28, rotY: 0.5, triggerRadius: 1.3, disarmRadius: 3.0, damage: 26, slowDuration: 3.6, hintES: 'Foso de estacas' },

  // Forgotten watch loop (palisade_fort <-> monoliths <-> north_well)
  { id: 'trap_wire_fort_1', kind: 'tripwire', x: -322, z: -74, rotY: 0.15, triggerRadius: 1.35, disarmRadius: 2.8, damage: 16, slowDuration: 2.6, hintES: 'Cable trampa' },
  { id: 'trap_bear_fort_2', kind: 'bear_trap', x: -272, z: -112, rotY: -0.65, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_bear_well_detour', kind: 'bear_trap', x: -84, z: -184, rotY: 0.55, triggerRadius: 1.05, disarmRadius: 2.6, damage: 22, slowDuration: 3.2, hintES: 'Trampa para osos' },
  { id: 'trap_wire_sawmill_flank', kind: 'tripwire', x: 148, z: 164, rotY: -0.85, triggerRadius: 1.35, disarmRadius: 2.8, damage: 16, slowDuration: 2.6, hintES: 'Cable trampa' },
];

export function createInitialTrapStates(): Record<string, TrapRuntimeState> {
  const states: Record<string, TrapRuntimeState> = {};
  for (const t of WORLD_TRAP_DEFS) {
    states[t.id] = { status: 'armed', discovered: false };
  }
  return states;
}

export function isSpawnSafeTrap(def: TrapDef, minSpawnClearance = 45): boolean {
  const d = Math.hypot(def.x - WORLD_POI_COORDS.spawn.x, def.z - WORLD_POI_COORDS.spawn.z);
  return d >= minSpawnClearance;
}

export interface TrapStepResult {
  triggered: TrapDef[];
  newlyDiscovered: TrapDef[];
  nearestDisarmable: TrapDef | null;
}

/**
 * Pure update step checking discovery radius (for minimap reveal),
 * trigger radius (only armed traps), and nearest disarmable armed trap.
 */
export function evaluateTrapProximity(
  px: number,
  pz: number,
  states: Record<string, TrapRuntimeState>,
  discoveryRadius = 14.0
): TrapStepResult {
  const triggered: TrapDef[] = [];
  const newlyDiscovered: TrapDef[] = [];
  let nearestDisarmable: TrapDef | null = null;
  let bestDisarmD = Infinity;

  for (const def of WORLD_TRAP_DEFS) {
    const st = states[def.id];
    if (!st) continue;
    const d = Math.hypot(px - def.x, pz - def.z);
    if (!st.discovered && d <= discoveryRadius) {
      st.discovered = true;
      newlyDiscovered.push(def);
    }
    if (st.status !== 'armed') continue;
    if (d <= def.triggerRadius) {
      triggered.push(def);
    } else if (d <= def.disarmRadius && d < bestDisarmD) {
      bestDisarmD = d;
      nearestDisarmable = def;
    }
  }
  return { triggered, newlyDiscovered, nearestDisarmable };
}

export function springTrap(states: Record<string, TrapRuntimeState>, id: string): boolean {
  const st = states[id];
  if (!st || st.status !== 'armed') return false;
  st.status = 'sprung';
  st.discovered = true;
  return true;
}

export function disarmTrap(states: Record<string, TrapRuntimeState>, id: string): boolean {
  const st = states[id];
  if (!st || st.status !== 'armed') return false;
  st.status = 'disarmed';
  st.discovered = true;
  return true;
}
