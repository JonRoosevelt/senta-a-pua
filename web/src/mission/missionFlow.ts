import { LIVE_EVENTS_CONFIG, TARGETS_CONFIG } from '../combat/config.ts';
import {
  activateSmokeColumn,
  countDestroyedFlaks,
  countDestroyedPillars,
  countKilledFighters,
  isBridgeDestroyed,
  trainCars,
  type CombatState,
} from '../combat/targets.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { OUT_OF_BOUNDS_RADIO_TEXT } from './bounds.ts';
import type { GameState, MissionState, Vec3 } from '../core/state.ts';
import { getStateLabel } from './states.ts';

export interface RadioLine {
  id: string;
  text: string;
  durationSec: number;
  priority?: boolean;
}

export interface RadioCue extends RadioLine {
  remainingSec: number;
}

export interface BannerState {
  title: string;
  text: string;
  remainingSec: number;
  seq: number;
}

export interface FlowStepResult {
  transition: MissionState | null;
  previous: MissionState | null;
  natural: boolean;
}

export interface MissionFlowState {
  state: MissionState;
  stateTimerSec: number;
  missionElapsedSec: number;
  radio: RadioCue | null;
  queuedRadio: RadioLine[];
  radioSerial: number;
  banner: BannerState | null;
  bannerSerial: number;
  firstHitCuePlayed: boolean;
  flakCuePlayed: boolean;
  fighterCuePlayed: boolean;
  trucksCuePlayed: boolean;
  reconSmokeCuePlayed: boolean;
  reconFlakCuePlayed: boolean;
  wingTargetCuePlayed: boolean;
  wingFlakCuePlayed: boolean;
  pilotLost: { name: string; remainingSec: number; seq: number } | null;
  pilotLostSerial: number;
}

export type PhaseState =
  | 'TAKEOFF'
  | 'FORM_UP'
  | 'NAVIGATE'
  | 'TARGET_RUN'
  | 'SUPPRESS_DEFENSES'
  | 'ATTACK_TARGET'
  | 'GERMAN_RESPONSE'
  | 'EGRESS'
  | 'RETURN_TO_BASE';

export const MISSION_FLOW_CONFIG = {
  takeoffAltitude: WORLD_CONFIG.runway.y + 15,
  formationPoint: WORLD_CONFIG.landmarks.formationPoint,
  formationRadius: WORLD_CONFIG.landmarks.formationRadius,
  ipPoint: WORLD_CONFIG.landmarks.ipPoint,
  ipRadius: 200,
  // Below the 854 m distance of the natural TARGET_RUN entry point so a restored TARGET_RUN save stays put.
  suppressGateRadius: 750,
  attackCommitRadius: 650,
  suppressFlaksRequired: 2,
  germanResponseDurationSec: 8.0,
  egressExitZ: 1650,
  egressSouthPoint: { x: 0, y: 140, z: 600 },
  returnConfirmDelaySec: 2.0,
  baseReturnCenter: { x: 0, z: -300 },
  baseReturnRadius: 600,
  respawnDelaySec: 1.5,
  bannerDefaultSec: 3.5,
  bridgeMarkerPos: {
    x: TARGETS_CONFIG.bridgePos.x,
    y: TARGETS_CONFIG.pillarCenterY + 14,
    z: TARGETS_CONFIG.bridgePos.z,
  },
  flakTotal: TARGETS_CONFIG.flakPositions.length,
  pillarTotal: TARGETS_CONFIG.pillarOffsetsZ.length,
  pillarNeeded: TARGETS_CONFIG.bridgeDestroyThreshold,
  truckTotal: 6,
  boxcarTotal: 5,
} as const;

export const RADIO_LINES = {
  takeoff: {
    id: 'takeoff',
    text: 'Senta a Púa, aqui Controle. Inteligência informa movimentação ferroviária inimiga sobre o Rio Piave. Sua missão é interromper esse tráfego.',
    durationSec: 6.0,
  },
  formUp: {
    id: 'form_up',
    text: 'Formem na minha asa. Rumo ao Piave',
    durationSec: 4.0,
  },
  navigate: {
    id: 'navigate',
    text: 'Mantenha o rumo. O alvo deve estar a poucos minutos.',
    durationSec: 4.0,
  },
  targetRun: {
    id: 'target_run',
    text: 'Alvo localizado.',
    durationSec: 4.0,
  },
  suppress: {
    id: 'suppress',
    text: 'Artilharia antiaérea na área do alvo. Suprima as defesas!',
    durationSec: 4.0,
  },
  attack: {
    id: 'attack',
    text: 'Corredor aberto! Ataque a ponte!',
    durationSec: 3.5,
    priority: true,
  },
  firstHit: {
    id: 'first_hit',
    text: 'Bom impacto! Continue o ataque!',
    durationSec: 3.2,
  },
  germanResponse: {
    id: 'german_response',
    text: 'Reação alemã! Caças inimigos decolando e comboio fugindo pelo vale. Mantenha a pressão!',
    durationSec: 4.2,
    priority: true,
  },
  egress: {
    id: 'egress',
    text: 'Objetivo neutralizado. Rompa contato e retorne.',
    durationSec: 4.5,
    priority: true,
  },
  returnToBase: {
    id: 'return_to_base',
    text: 'Retorne à base. A missão está cumprida.',
    durationSec: 3.5,
  },
  flakCleared: {
    id: 'flak_cleared',
    text: 'Baterias antiaéreas neutralizadas.',
    durationSec: 2.8,
  },
  fighterDown: {
    id: 'fighter_down',
    text: 'Caça inimigo abatido!',
    durationSec: 2.6,
  },
  trucksFleeing: {
    id: 'trucks_fleeing',
    text: 'Caminhões de suprimento deixando o depósito!',
    durationSec: 3.0,
  },
  reconSmoke: {
    id: 'recon_smoke',
    text: 'Fumaça da locomotiva às 12 horas!',
    durationSec: 3.0,
  },
  reconFlak: {
    id: 'recon_flak',
    text: 'Baterias Flak abrindo fogo na margem norte!',
    durationSec: 3.2,
  },
  wingTarget: {
    id: 'wing_target',
    text: 'Ala 2: Alvo confirmado, boa caça!',
    durationSec: 2.6,
  },
  wingFlak: {
    id: 'wing_flak',
    text: 'Ala 3: Flak na margem norte, abram os olhos!',
    durationSec: 2.8,
  },
  outOfBounds: {
    id: 'out_of_bounds',
    text: OUT_OF_BOUNDS_RADIO_TEXT,
    durationSec: 3.8,
    priority: true,
  },
} as const satisfies Record<string, RadioLine>;

export const BANNER_MISSION_START = {
  title: 'MISSÃO',
  text: 'Decole da pista',
} as const;

export const BANNER_FORM_UP = {
  title: 'MISSÃO',
  text: 'Forme com o esquadrão',
} as const;

export const BANNER_MISSION_COMPLETE = {
  title: 'MISSÃO CUMPRIDA',
  text: 'RETORNO À BASE CONFIRMADO',
} as const;

export const PHASE_ORDER: ReadonlyArray<MissionState> = [
  'TAKEOFF',
  'FORM_UP',
  'NAVIGATE',
  'TARGET_RUN',
  'SUPPRESS_DEFENSES',
  'ATTACK_TARGET',
  'GERMAN_RESPONSE',
  'EGRESS',
  'RETURN_TO_BASE',
  'DEBRIEFING',
];

export function phaseOrdinal(state: MissionState): number {
  const idx = PHASE_ORDER.indexOf(state);
  return idx < 0 ? 0 : idx;
}

export function createMissionFlowState(startState: MissionState = 'TAKEOFF'): MissionFlowState {
  return {
    state: startState,
    stateTimerSec: 0,
    missionElapsedSec: 0,
    radio: null,
    queuedRadio: [],
    radioSerial: 0,
    banner: null,
    bannerSerial: 0,
    firstHitCuePlayed: false,
    flakCuePlayed: false,
    fighterCuePlayed: false,
    trucksCuePlayed: false,
    reconSmokeCuePlayed: false,
    reconFlakCuePlayed: false,
    wingTargetCuePlayed: false,
    wingFlakCuePlayed: false,
    pilotLost: null,
    pilotLostSerial: 0,
  };
}

export function showPilotLost(
  flow: MissionFlowState,
  name: string,
  durationSec = 3.2,
): void {
  flow.pilotLostSerial += 1;
  flow.pilotLost = { name, remainingSec: durationSec, seq: flow.pilotLostSerial };
}

export function clearPilotLost(flow: MissionFlowState): void {
  flow.pilotLost = null;
}

export function showBanner(
  flow: MissionFlowState,
  title: string,
  text: string,
  durationSec: number = MISSION_FLOW_CONFIG.bannerDefaultSec,
): void {
  flow.bannerSerial += 1;
  flow.banner = { title, text, remainingSec: durationSec, seq: flow.bannerSerial };
}

export function clearBanner(flow: MissionFlowState): void {
  flow.banner = null;
}

export function playRadio(flow: MissionFlowState, line: RadioLine | null | undefined): void {
  if (!line) return;
  if (flow.radio) {
    if (flow.radio.id === line.id) return;
    if (flow.queuedRadio.some((q) => q.id === line.id)) return;
  }
  if (!flow.radio || flow.radio.remainingSec <= 0) {
    flow.radio = { ...line, remainingSec: line.durationSec };
    flow.radioSerial += 1;
    return;
  }
  if (line.priority) {
    flow.queuedRadio = [];
    flow.radio = { ...line, remainingSec: line.durationSec };
    flow.radioSerial += 1;
    return;
  }
  if (flow.queuedRadio.length < 4) flow.queuedRadio.push(line);
}

export function clearRadio(flow: MissionFlowState): void {
  flow.radio = null;
  flow.queuedRadio = [];
}

export function applyMissionState(state: GameState, next: MissionState): void {
  state.mission.state = next;
  state.mission.stateLabel = getStateLabel(next);
}

function dist2D(a: Vec3, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function stepMissionFlow(
  flow: MissionFlowState,
  state: GameState,
  combat: CombatState,
  dt: number,
): FlowStepResult {
  const cfg = MISSION_FLOW_CONFIG;
  const player = state.player;

  if (flow.radio) {
    flow.radio.remainingSec -= dt;
    if (flow.radio.remainingSec <= 0) {
      flow.radio = null;
      const next = flow.queuedRadio.shift();
      if (next) {
        flow.radio = { ...next, remainingSec: next.durationSec };
        flow.radioSerial += 1;
      }
    }
  }
  if (flow.banner) {
    flow.banner.remainingSec -= dt;
    if (flow.banner.remainingSec <= 0) flow.banner = null;
  }
  if (flow.pilotLost) {
    flow.pilotLost.remainingSec -= dt;
    if (flow.pilotLost.remainingSec <= 0) flow.pilotLost = null;
  }

  if (!player.isDead) {
    flow.stateTimerSec += dt;
    flow.missionElapsedSec += dt;
  }

  const pillarsDestroyed = countDestroyedPillars(combat);
  const flaksDestroyed = countDestroyedFlaks(combat);
  const fightersKilled = countKilledFighters(combat);
  const bridgeDown = isBridgeDestroyed(combat);
  const flaksCleared = flaksDestroyed >= cfg.flakTotal;
  const flakEngaged =
    flaksDestroyed >= 1 || combat.flaks.some((f) => !f.hidden && f.health < f.maxHealth);

  const landedHit =
    combat.pillars.some((p) => p.health < p.maxHealth) ||
    (combat.train.started && trainCars(combat.train).some((c) => c.health < c.maxHealth));
  if (landedHit && !flow.firstHitCuePlayed) {
    flow.firstHitCuePlayed = true;
    playRadio(flow, RADIO_LINES.firstHit);
  }
  if (flaksCleared && !flow.flakCuePlayed) {
    flow.flakCuePlayed = true;
    playRadio(flow, RADIO_LINES.flakCleared);
  }
  if (fightersKilled >= 1 && !flow.fighterCuePlayed) {
    flow.fighterCuePlayed = true;
    playRadio(flow, RADIO_LINES.fighterDown);
  }
  if (combat.trucksStarted && !flow.trucksCuePlayed) {
    flow.trucksCuePlayed = true;
    playRadio(flow, RADIO_LINES.trucksFleeing);
  }

  if (!player.isDead && flow.state === 'NAVIGATE') {
    if (!flow.reconSmokeCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.reconSmokeDelaySec) {
      flow.reconSmokeCuePlayed = true;
      playRadio(flow, RADIO_LINES.reconSmoke);
      for (const id of LIVE_EVENTS_CONFIG.reconSmokeIds) activateSmokeColumn(combat, id);
    }
  }
  if (!player.isDead && flow.state === 'TARGET_RUN') {
    if (!flow.reconFlakCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.reconFlakDelaySec) {
      flow.reconFlakCuePlayed = true;
      playRadio(flow, RADIO_LINES.reconFlak);
      for (const id of LIVE_EVENTS_CONFIG.reconFlakIds) activateSmokeColumn(combat, id);
    }
    if (!flow.wingTargetCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.wingTargetDelaySec) {
      flow.wingTargetCuePlayed = true;
      playRadio(flow, RADIO_LINES.wingTarget);
    }
  }
  if (
    !flow.wingFlakCuePlayed &&
    flow.reconFlakCuePlayed &&
    (flow.state === 'TARGET_RUN' || flow.state === 'SUPPRESS_DEFENSES' || flow.state === 'ATTACK_TARGET') &&
    combat.flaks.some((f) => !f.hidden && f.shotsFired > 0)
  ) {
    flow.wingFlakCuePlayed = true;
    playRadio(flow, RADIO_LINES.wingFlak);
  }

  state.mission.stateLabel = getStateLabel(flow.state);
  void pillarsDestroyed;

  const none: FlowStepResult = { transition: null, previous: null, natural: false };
  if (player.isDead || flow.state === 'DEBRIEFING') return none;

  const enter = (next: MissionState, cue?: RadioLine, banner?: { title: string; text: string }): FlowStepResult => {
    const previous = flow.state;
    flow.state = next;
    flow.stateTimerSec = 0;
    applyMissionState(state, next);
    if (banner) showBanner(flow, banner.title, banner.text);
    if (cue) playRadio(flow, cue);
    return { transition: next, previous, natural: true };
  };

  switch (flow.state) {
    case 'TAKEOFF': {
      if (!player.isOnGround && player.pos.y > cfg.takeoffAltitude) {
        return enter('FORM_UP', RADIO_LINES.formUp, BANNER_FORM_UP);
      }
      break;
    }
    case 'FORM_UP': {
      if (dist3(player.pos, cfg.formationPoint) <= cfg.formationRadius) {
        return enter('NAVIGATE', RADIO_LINES.navigate);
      }
      break;
    }
    case 'NAVIGATE': {
      if (dist3(player.pos, cfg.ipPoint) <= cfg.ipRadius) {
        return enter('TARGET_RUN', RADIO_LINES.targetRun);
      }
      break;
    }
    case 'TARGET_RUN': {
      if (bridgeDown) return enter('GERMAN_RESPONSE', RADIO_LINES.germanResponse);
      if (flakEngaged || dist2D(player.pos, cfg.bridgeMarkerPos) <= cfg.suppressGateRadius) {
        return enter('SUPPRESS_DEFENSES', RADIO_LINES.suppress);
      }
      break;
    }
    case 'SUPPRESS_DEFENSES': {
      if (bridgeDown) return enter('GERMAN_RESPONSE', RADIO_LINES.germanResponse);
      if (flaksDestroyed >= cfg.suppressFlaksRequired || dist2D(player.pos, cfg.bridgeMarkerPos) <= cfg.attackCommitRadius) {
        return enter('ATTACK_TARGET', RADIO_LINES.attack);
      }
      break;
    }
    case 'ATTACK_TARGET': {
      if (bridgeDown) return enter('GERMAN_RESPONSE', RADIO_LINES.germanResponse);
      break;
    }
    case 'GERMAN_RESPONSE': {
      if (flow.stateTimerSec >= cfg.germanResponseDurationSec) {
        return enter('EGRESS', RADIO_LINES.egress);
      }
      break;
    }
    case 'EGRESS': {
      if (player.pos.z <= cfg.egressExitZ) {
        return enter('RETURN_TO_BASE', RADIO_LINES.returnToBase, BANNER_MISSION_COMPLETE);
      }
      break;
    }
    case 'RETURN_TO_BASE': {
      if (flow.stateTimerSec >= cfg.returnConfirmDelaySec) {
        return enter('DEBRIEFING');
      }
      break;
    }
    default:
      break;
  }
  return none;
}
