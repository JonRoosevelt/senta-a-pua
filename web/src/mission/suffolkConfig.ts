import { BOMB_CONFIG } from '../combat/config.ts';
import { SUFFOLK_LAYOUT } from '../world/theatreHeights.ts';
import type { MissionState } from './states.ts';

export type SuffolkPhase =
  | 'TAKEOFF'
  | 'WAYPOINTS'
  | 'GUNNERY'
  | 'DIVE_BOMB'
  | 'CLEARANCE'
  | 'DEBRIEF'
  | 'DONE';

export const SUFFOLK_PHASE_ORDER: ReadonlyArray<SuffolkPhase> = [
  'TAKEOFF',
  'WAYPOINTS',
  'GUNNERY',
  'DIVE_BOMB',
  'CLEARANCE',
  'DEBRIEF',
  'DONE',
];

export const SUFFOLK_STATE_BY_PHASE: Readonly<Record<SuffolkPhase, MissionState>> = {
  TAKEOFF: 'SUFFOLK_TAKEOFF',
  WAYPOINTS: 'SUFFOLK_WAYPOINTS',
  GUNNERY: 'SUFFOLK_GUNNERY',
  DIVE_BOMB: 'SUFFOLK_DIVE_BOMB',
  CLEARANCE: 'SUFFOLK_CLEARANCE',
  DEBRIEF: 'SUFFOLK_DEBRIEF',
  DONE: 'PIAVE_BRIEFING',
};

const AIRBORNE_SPAWN_THROTTLE = 0.82;
const TAKEOFF_SPAWN_THROTTLE = 0.32;

// Visual ring torus radius in world/suffolkWorld.ts (TorusGeometry(16.0, 0.85)).
export const SUFFOLK_RING_VISUAL_RADIUS = 16;

export const SUFFOLK_CONFIG = {
  groundY: 0.1,
  runwayStart: SUFFOLK_LAYOUT.runwayStart,
  takeoffSpawn: { x: SUFFOLK_LAYOUT.runwayStart.x, y: 1.6, z: SUFFOLK_LAYOUT.runwayStart.z },
  spawnYawDeg: 180,
  takeoffSpawnThrottle: TAKEOFF_SPAWN_THROTTLE,
  airborneSpawnThrottle: AIRBORNE_SPAWN_THROTTLE,
  airborneSpawnSpeed: 58,
  takeoffCompleteAltitude: 0.1 + 15,
  ringPassRadius: SUFFOLK_RING_VISUAL_RADIUS + 8,
  navRings: SUFFOLK_LAYOUT.navRings,
  ringsRequired: SUFFOLK_LAYOUT.navRings.length,
  gunneryTargets: SUFFOLK_LAYOUT.gunneryTargets,
  gunneryRequired: 3,
  gunneryPanelHealth: 9,
  gunneryPanelHitRadius: 4.5,
  bullseye: SUFFOLK_LAYOUT.bombBullseye,
  bullseyeOuterRadius: SUFFOLK_LAYOUT.bombBullseye.outerRadius,
  bullseyeQualifyRadius: SUFFOLK_LAYOUT.bombBullseye.innerRadius,
  bullseyeDirectRadius: SUFFOLK_LAYOUT.bombBullseye.directRadius,
  diveRecoverMinAltitudeAgl: 50,
  missResupplyBombs: 1,
  bombShakeRange: BOMB_CONFIG.shakeRange,
  clearanceRing: SUFFOLK_LAYOUT.clearanceRing,
  respawnDelaySec: 1.5,
  bannerDefaultSec: 3.8,
} as const;

export interface SuffolkPhaseSpawn {
  x: number;
  y: number;
  z: number;
  speed: number;
  airborne: boolean;
}

export function suffolkPhaseSpawn(phase: SuffolkPhase): SuffolkPhaseSpawn {
  const cfg = SUFFOLK_CONFIG;
  switch (phase) {
    case 'TAKEOFF':
      return { ...cfg.takeoffSpawn, speed: 0, airborne: false };
    case 'WAYPOINTS':
      return { x: 0, y: 120, z: 300, speed: cfg.airborneSpawnSpeed, airborne: true };
    case 'GUNNERY':
      return { x: 0, y: 125, z: 2350, speed: cfg.airborneSpawnSpeed, airborne: true };
    case 'DIVE_BOMB':
      return { x: 0, y: 130, z: 3050, speed: cfg.airborneSpawnSpeed, airborne: true };
    case 'CLEARANCE':
    case 'DEBRIEF':
    case 'DONE':
      return { x: 0, y: 150, z: 3720, speed: cfg.airborneSpawnSpeed, airborne: true };
  }
}

export type SuffolkRadioId =
  | 'suf_takeoff'
  | 'suf_rings'
  | 'suf_gunnery'
  | 'suf_bombing'
  | 'suf_clearance'
  | 'suf_wingman';

export type SuffolkRadioSpeaker = 'Instrutor' | 'Ala 2';

export interface SuffolkRadioLine {
  id: SuffolkRadioId;
  speaker: SuffolkRadioSpeaker;
  text: string;
  durationSec: number;
}

// Lines and durations match the recorded Sprint 2 Suffolk radio MP3s (ship/MANIFEST.json).
export const SUFFOLK_RADIO_LINES: Readonly<Record<SuffolkRadioId, SuffolkRadioLine>> = {
  suf_takeoff: {
    id: 'suf_takeoff',
    speaker: 'Instrutor',
    text: 'Torre Suffolk para Pê quarenta e sete. Pista livre! Aplique potência progressiva, segure o eixo e decole com firmeza.',
    durationSec: 8.272,
  },
  suf_rings: {
    id: 'suf_rings',
    speaker: 'Instrutor',
    text: 'Bela decolagem! Quatro portões costeiros à frente. Incline suave nas curvas e passe pelo centro de cada arco.',
    durationSec: 7.749,
  },
  suf_gunnery: {
    id: 'suf_gunnery',
    speaker: 'Instrutor',
    text: 'Excelente controle! Faixa de tiro liberada. Mire nos alvos de madeira e dispare rajadas curtas de metralhadora.',
    durationSec: 8.016,
  },
  suf_bombing: {
    id: 'suf_bombing',
    speaker: 'Instrutor',
    text: 'Alvos destruídos! Agora alinhe no círculo quadriculado de bombardeio. Mergulhe estável, solte a bomba e puxe para cima!',
    durationSec: 8.179,
  },
  suf_clearance: {
    id: 'suf_clearance',
    speaker: 'Instrutor',
    text: 'Na mosca! Treinamento concluído com louvor. Você está pronto para a Itália, siga pelo portão final!',
    durationSec: 6.844,
  },
  suf_wingman: {
    id: 'suf_wingman',
    speaker: 'Ala 2',
    text: 'Belo voo, companheiro! Nos vemos nos céus da Itália. Senta a Pua!',
    durationSec: 4.351,
  },
};

export const SUFFOLK_BANNERS: Readonly<Record<SuffolkPhase, { title: string; text: string }>> = {
  TAKEOFF: { title: 'SUFFOLK FIELD', text: 'Acelere, alinhe e decole' },
  WAYPOINTS: { title: 'OBJETIVO', text: 'Atravesse os 4 portões costeiros' },
  GUNNERY: { title: 'OBJETIVO', text: 'Rajadas curtas nos alvos de madeira (0/3)' },
  DIVE_BOMB: { title: 'OBJETIVO', text: 'Bomba no círculo quadriculado e recupere' },
  CLEARANCE: { title: 'OBJETIVO', text: 'Passe pelo portão de liberação' },
  DEBRIEF: { title: 'TREINAMENTO CONCLUÍDO', text: 'Suffolk Field' },
  DONE: { title: 'PIAVE', text: 'Próxima missão' },
};

export const SUFFOLK_PHASE_RANK: Readonly<Record<SuffolkPhase, number>> = {
  TAKEOFF: 0,
  WAYPOINTS: 1,
  GUNNERY: 2,
  DIVE_BOMB: 3,
  CLEARANCE: 4,
  DEBRIEF: 5,
  DONE: 6,
};
