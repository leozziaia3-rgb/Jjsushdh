/**
 * Pure narrative, chapter progression, lore notes, distant expedition relics,
 * and directional trail signpost definitions for UMBRA — Valle del Olvido.
 * Zero Three.js dependencies so every state transition is 100% unit-testable.
 */

import { WORLD_POI_COORDS } from '../world/splinesAndWater';

export type StoryRelicKind = 'transceiver' | 'breaker_key' | 'sample_tube' | 'crypt_seal';

export interface StoryRelicDef {
  id: string;
  kind: StoryRelicKind;
  act: 2 | 3;
  title: string;
  locationName: string;
  x: number;
  z: number;
  yaw: number;
  summary: string;
  useTerrainY: boolean;
}

export interface StoryNoteDef {
  id: string;
  title: string;
  locationName: string;
  author: string;
  date: string;
  x: number;
  z: number;
  yaw: number;
  isTape: boolean;
  body: string;
  hint?: string;
}

export interface TrailSignArm {
  label: string;
  targetX: number;
  targetZ: number;
}

export interface TrailSignpostDef {
  id: string;
  x: number;
  z: number;
  arms: TrailSignArm[];
}

export interface StoryProgressState {
  act: 1 | 2 | 3 | 4;
  chapterTitle: string;
  objectiveText: string;
  act2Found: number;
  act2Total: number;
  cryptSealFound: boolean;
  notesFound: number;
  notesTotal: number;
  relicsFound: number;
  relicsTotal: number;
  trueEndingReady: boolean;
  activeCompassIds: string[];
}

export const STORY_RELICS: readonly StoryRelicDef[] = [
  {
    id: 'relic-lookout',
    kind: 'transceiver',
    act: 2,
    title: 'Transceptor de Vigilancia',
    locationName: 'Torre de Vigilancia',
    x: WORLD_POI_COORDS.fire_lookout.x - 1.6,
    z: WORLD_POI_COORDS.fire_lookout.z - 1.2,
    yaw: 0.35,
    summary:
      'Equipo de onda corta hallado en la plataforma del mirador. La cinta de calibración guarda la frecuencia exacta de evacuación: 142.8 MHz.',
    useTerrainY: true,
  },
  {
    id: 'relic-sawmill',
    kind: 'breaker_key',
    act: 2,
    title: 'Llave de Alta Tensión',
    locationName: 'Aserradero Abandonado',
    x: WORLD_POI_COORDS.sawmill.x + 2.4,
    z: WORLD_POI_COORDS.sawmill.z - 1.4,
    yaw: -0.62,
    summary:
      'Disyuntor maestro protegido en una caja de acero amarilla junto a la mesa de corte. Permite derivar la carga hacia el transmisor del valle.',
    useTerrainY: true,
  },
  {
    id: 'relic-swamp',
    kind: 'sample_tube',
    act: 2,
    title: 'Cilindro de la Ciénaga',
    locationName: 'Pasarela de la Ciénaga',
    x: WORLD_POI_COORDS.swamp_boardwalk.x + 3.2,
    z: WORLD_POI_COORDS.swamp_boardwalk.z - 0.8,
    yaw: 1.15,
    summary:
      'Estuche estanco de la expedición médica. Contiene un cuadrante con la contraseña de cifrado de la torre y la ubicación del sello en la Cripta.',
    useTerrainY: true,
  },
  {
    id: 'relic-crypt',
    kind: 'crypt_seal',
    act: 3,
    title: 'Sello de Bronce del Norte',
    locationName: 'Ruinas de la Cripta',
    x: WORLD_POI_COORDS.crypt_ruins.x,
    z: WORLD_POI_COORDS.crypt_ruins.z - 4.2,
    yaw: 0.0,
    summary:
      'Astrolabio de bronce ennegrecido hallado sobre el estrado de piedra. Sus grabados coinciden exactamente con el patrón magnético de la torre de radio.',
    useTerrainY: true,
  },
];

export const STORY_NOTES: readonly StoryNoteDef[] = [
  {
    id: 'note-crossroads',
    title: 'Orden de Evacuación',
    locationName: 'Cruce del Valle',
    author: 'Oficial M. Salgado',
    date: '14 Oct · 21:40',
    x: 3.1,
    z: 10.6,
    yaw: -0.45,
    isTape: false,
    body:
      'Si alguien cruza la Puerta de Hierro después del corte de línea: la radio principal no responde porque retiraron los 5 relés y dispersaron el equipo en los confines del valle. Busca el transceptor en la Torre de Vigilancia al este, la llave del disyuntor tras el puente del Aserradero y el cilindro estanco en la Pasarela de la Ciénaga.',
    hint: 'Sigue los postes indicadores en el cruce.',
  },
  {
    id: 'note-ranger',
    title: 'Último Turno del Puesto',
    locationName: 'Cabaña del Guardabosques',
    author: 'Guardabosques J. Ferrer',
    date: '14 Oct · 19:05',
    x: 20.4,
    z: 4.8,
    yaw: 0.72,
    isTape: false,
    body:
      'La niebla subió desde la ciénaga en menos de diez minutos. No era una tormenta normal: las brújulas bailaban hacia el norte, en dirección a las Ruinas de la Cripta. Subimos la radio de emergencia a la Torre de Vigilancia para intentar esquivar el fondo del valle.',
  },
  {
    id: 'note-lumber',
    title: 'Albarán del Aserradero',
    locationName: 'Cabaña de los Leñadores',
    author: 'Capataz R. Núñez',
    date: '13 Oct · 17:30',
    x: -33.2,
    z: 22.8,
    yaw: -0.9,
    isTape: false,
    body:
      'Dejamos el generador auxiliar cortado y la llave de alta tensión bajo techo en el aserradero grande, cruzando el puente sur del arroyo. Cuando empezaron los chasquidos metálicos entre los pinos, nadie quiso bajar a recogerla.',
  },
  {
    id: 'note-infirmary',
    title: 'Informe Clínico n.º 14',
    locationName: 'Cabaña del Médico',
    author: 'Dra. E. Morales',
    date: '14 Oct · 16:12',
    x: -51.6,
    z: -14.8,
    yaw: 0.42,
    isTape: false,
    body:
      'Las muestras del pozo musgoso y de la Ciénaga Muerta muestran sedimentos ferromagnéticos imposibles. Guardé el cilindro sellado junto con el código de la torre en la pasarela de madera. Si cae la noche, no pises el agua estancada.',
  },
  {
    id: 'note-hunter',
    title: 'Diario de la Cresta',
    locationName: 'Refugio del Lago Seco',
    author: 'Guía T. Paredes',
    date: '12 Oct · 06:50',
    x: 49.5,
    z: -24.5,
    yaw: -0.35,
    isTape: false,
    body:
      'Desde el Mirador de la Cresta, más allá de la Torre de Vigilancia, el valle parece partido en dos. El aire se calma cuando el cielo despeja, pero basta una nube baja para que la garganta del río se llene de escarcha y silencio.',
  },
  {
    id: 'note-campsite',
    title: 'Cinta del Topógrafo',
    locationName: 'Campamento Abandonado',
    author: 'Ing. L. Ortega',
    date: '14 Oct · 22:18',
    x: WORLD_POI_COORDS.campsite.x + 2.1,
    z: WORLD_POI_COORDS.campsite.z - 1.6,
    yaw: 0.65,
    isTape: true,
    body:
      '[Estática de cinta magnética] ...Plantamos el trípode junto al desvío de la ciénaga. El nivel óptico marca una depresión artificial bajo los monolitos del noroeste. Hay una estructura enterrada en línea recta hacia la cripta del norte. Corto transmisión.',
  },
  {
    id: 'note-monoliths',
    title: 'Calco de los Monolitos',
    locationName: 'Círculo de Monolitos',
    author: 'Arq. S. Domínguez',
    date: '11 Oct · 14:22',
    x: WORLD_POI_COORDS.monoliths.x + 2.8,
    z: WORLD_POI_COORDS.monoliths.z + 1.4,
    yaw: -1.15,
    isTape: false,
    body:
      'Las siete piedras talladas no son tumbas: son hitos acústicos orientados al norte magnético. La señal que creíamos atmosférica se concentra en las Ruinas de la Cripta. Allí dejaron el anillo de bronce que cierra el circuito.',
  },
  {
    id: 'note-overlook',
    title: 'Carta sin Enviar',
    locationName: 'Mirador de la Cresta',
    author: 'Oficial M. Salgado',
    date: '15 Oct · 04:05',
    x: WORLD_POI_COORDS.overlook.x - 1.8,
    z: WORLD_POI_COORDS.overlook.z + 2.0,
    yaw: 0.25,
    isTape: false,
    body:
      'Si logras encender la torre con los relés y la frecuencia completa, el valle entero oirá la portadora. Desde aquí arriba las nubes se abren un momento y todo parece tranquilo. No mires atrás al cruzar el puente.',
  },
];

export const TRAIL_SIGNPOSTS: readonly TrailSignpostDef[] = [
  {
    id: 'sign-crossroads',
    x: 2.8,
    z: 6.2,
    arms: [
      { label: 'Torre de Vigilancia', targetX: WORLD_POI_COORDS.fire_lookout.x, targetZ: WORLD_POI_COORDS.fire_lookout.z },
      { label: 'Aserradero', targetX: WORLD_POI_COORDS.sawmill.x, targetZ: WORLD_POI_COORDS.sawmill.z },
      { label: 'Ciénaga · Campamento', targetX: WORLD_POI_COORDS.swamp_boardwalk.x, targetZ: WORLD_POI_COORDS.swamp_boardwalk.z },
      { label: 'Cripta del Norte', targetX: WORLD_POI_COORDS.crypt_ruins.x, targetZ: WORLD_POI_COORDS.crypt_ruins.z },
    ],
  },
  {
    id: 'sign-gate-west',
    x: -18.5,
    z: 23.2,
    arms: [
      { label: 'Cabaña Leñadores', targetX: WORLD_POI_COORDS.cabin_lumber.x, targetZ: WORLD_POI_COORDS.cabin_lumber.z },
      { label: 'Campamento', targetX: WORLD_POI_COORDS.campsite.x, targetZ: WORLD_POI_COORDS.campsite.z },
    ],
  },
  {
    id: 'sign-east-bridge',
    x: 109.5,
    z: 40.5,
    arms: [
      { label: 'Aserradero Abandonado', targetX: WORLD_POI_COORDS.sawmill.x, targetZ: WORLD_POI_COORDS.sawmill.z },
      { label: 'Torre de Vigilancia', targetX: WORLD_POI_COORDS.fire_lookout.x, targetZ: WORLD_POI_COORDS.fire_lookout.z },
    ],
  },
  {
    id: 'sign-west-bridge',
    x: -115.2,
    z: -13.0,
    arms: [
      { label: 'Círculo de Monolitos', targetX: WORLD_POI_COORDS.monoliths.x, targetZ: WORLD_POI_COORDS.monoliths.z },
      { label: 'Ciénaga Muerta', targetX: WORLD_POI_COORDS.swamp_boardwalk.x, targetZ: WORLD_POI_COORDS.swamp_boardwalk.z },
    ],
  },
  {
    id: 'sign-north-chapel',
    x: -5.2,
    z: -36.5,
    arms: [
      { label: 'Ruinas de la Cripta', targetX: WORLD_POI_COORDS.crypt_ruins.x, targetZ: WORLD_POI_COORDS.crypt_ruins.z },
      { label: 'Torre de Radio', targetX: WORLD_POI_COORDS.generator.x, targetZ: WORLD_POI_COORDS.generator.z },
    ],
  },
  {
    id: 'sign-hunter-ridge',
    x: 68.0,
    z: -37.0,
    arms: [
      { label: 'Torre de Vigilancia', targetX: WORLD_POI_COORDS.fire_lookout.x, targetZ: WORLD_POI_COORDS.fire_lookout.z },
      { label: 'Mirador de la Cresta', targetX: WORLD_POI_COORDS.overlook.x, targetZ: WORLD_POI_COORDS.overlook.z },
    ],
  },
];

export const TOTAL_STORY_RELICS = STORY_RELICS.length;
export const TOTAL_STORY_NOTES = STORY_NOTES.length;

/** Evaluates current narrative chapter, Spanish objective line, and active compass target IDs. */
export function evaluateStoryProgress(
  collectedRelicIds: ReadonlySet<string>,
  collectedNoteIds: ReadonlySet<string>,
  fusesCollected: number,
  totalFuses: number
): StoryProgressState {
  const act2Relics = STORY_RELICS.filter((r) => r.act === 2);
  const act2Found = act2Relics.filter((r) => collectedRelicIds.has(r.id)).length;
  const cryptRelic = STORY_RELICS.find((r) => r.act === 3)!;
  const cryptSealFound = collectedRelicIds.has(cryptRelic.id);
  const notesFound = STORY_NOTES.filter((n) => collectedNoteIds.has(n.id)).length;
  const relicsFound = STORY_RELICS.filter((r) => collectedRelicIds.has(r.id)).length;
  const trueEndingReady = act2Found === act2Relics.length && cryptSealFound;

  if (fusesCollected >= totalFuses && trueEndingReady) {
    return {
      act: 4,
      chapterTitle: 'Cap. IV · La Señal del Amanecer',
      objectiveText: 'Regresa a la Torre de Radio para transmitir la señal completa',
      act2Found,
      act2Total: act2Relics.length,
      cryptSealFound,
      notesFound,
      notesTotal: STORY_NOTES.length,
      relicsFound,
      relicsTotal: STORY_RELICS.length,
      trueEndingReady,
      activeCompassIds: [],
    };
  }

  if (act2Found < act2Relics.length) {
    const started = notesFound > 0 || fusesCollected > 0 || act2Found > 0;
    const remainingIds = act2Relics.filter((r) => !collectedRelicIds.has(r.id)).map((r) => r.id);
    if (!started) {
      return {
        act: 1,
        chapterTitle: 'Cap. I · Las Voces del Claro',
        objectiveText: 'Lee la orden en el Cruce del Valle o busca los relés',
        act2Found,
        act2Total: act2Relics.length,
        cryptSealFound,
        notesFound,
        notesTotal: STORY_NOTES.length,
        relicsFound,
        relicsTotal: STORY_RELICS.length,
        trueEndingReady,
        activeCompassIds: ['note-crossroads'],
      };
    }
    return {
      act: 2,
      chapterTitle: 'Cap. II · Ecos en los Confines',
      objectiveText: `Explora el valle (${act2Found}/${act2Relics.length} reliquias) y reúne los ${totalFuses} relés`,
      act2Found,
      act2Total: act2Relics.length,
      cryptSealFound,
      notesFound,
      notesTotal: STORY_NOTES.length,
      relicsFound,
      relicsTotal: STORY_RELICS.length,
      trueEndingReady,
      activeCompassIds: remainingIds,
    };
  }

  if (!cryptSealFound) {
    return {
      act: 3,
      chapterTitle: 'Cap. III · El Sello del Norte',
      objectiveText: 'Recupera el Sello de Bronce en las Ruinas de la Cripta',
      act2Found,
      act2Total: act2Relics.length,
      cryptSealFound,
      notesFound,
      notesTotal: STORY_NOTES.length,
      relicsFound,
      relicsTotal: STORY_RELICS.length,
      trueEndingReady,
      activeCompassIds: [cryptRelic.id],
    };
  }

  return {
    act: 4,
    chapterTitle: 'Cap. IV · La Señal del Amanecer',
    objectiveText:
      fusesCollected < totalFuses
        ? `Faltan ${totalFuses - fusesCollected} relés para encender la Torre de Radio`
        : 'Activa el generador en la Torre de Radio',
    act2Found,
    act2Total: act2Relics.length,
    cryptSealFound,
    notesFound,
    notesTotal: STORY_NOTES.length,
    relicsFound,
    relicsTotal: STORY_RELICS.length,
    trueEndingReady,
    activeCompassIds: [],
  };
}

/** Computes world yaw (radians) for a directional sign arm pointing from (sx, sz) toward (tx, tz). */
export function computeSignArmYaw(sx: number, sz: number, tx: number, tz: number): number {
  return Math.atan2(-(tz - sz), tx - sx);
}
