import { CAST, type Speaker } from '../audio/characters.ts';
import { waitingForSpeech, type SpeechClock } from '../audio/radioQueue.ts';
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
import type { RunwayReturnPhase } from './runwayReturn.ts';
import { getStateLabel } from './states.ts';

export type RadioSpeaker = Speaker<'control' | 'wing2' | 'wing3'>;

export interface RadioLine {
  id: string;
  speaker: RadioSpeaker;
  text: string;
  durationSec: number;
  priority?: boolean;
  captionOnly?: boolean;
}

export type DiscoveryGroupId = 'flak' | 'train' | 'trucks' | 'fighters';

export const DISCOVERY_GROUP_IDS: ReadonlyArray<DiscoveryGroupId> = [
  'flak',
  'train',
  'trucks',
  'fighters',
];

export const DISCOVERY_NEW_BADGE_SEC = 2.4;
export const DISCOVERY_PROXIMITY_CONFIG = {
  trainM: 950,
  trucksM: 800,
} as const;

export interface RadioCue extends RadioLine, SpeechClock {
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
  runwayReturn: { phase: RunwayReturnPhase; circuitLeg: number };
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
  discovered: Record<DiscoveryGroupId, boolean>;
  discoverySeq: Record<DiscoveryGroupId, number>;
  discoveryAtSec: Record<DiscoveryGroupId, number | null>;
  discoverySerial: number;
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
  // Below the 850 m restored TARGET_RUN spawn and ~1050 m natural entry distance so a restored TARGET_RUN save stays put.
  suppressGateRadius: 750,
  attackCommitRadius: 650,
  suppressFlaksRequired: 2,
  germanResponseDurationSec: 8.0,
  egressExitZ: 1650,
  egressSouthPoint: { x: 0, y: 140, z: 600 },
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
    speaker: CAST.control.name,
    text: 'Jambock, aqui Controle. Inteligência informa movimentação ferroviária inimiga sobre o Rio Piave. Sua missão é interromper esse tráfego.',
    durationSec: 9.30,
  },
  formUp: {
    id: 'form_up',
    speaker: CAST.wing2.name,
    text: 'Na sua asa, Jambock. Rumo ao Piave!',
    durationSec: 3.14,
  },
  navigate: {
    id: 'navigate',
    speaker: CAST.control.name,
    text: 'Mantenha o rumo, Jambock. O alvo está a poucos minutos.',
    durationSec: 4.05,
  },
  targetRun: {
    id: 'target_run',
    speaker: CAST.wing2.name,
    text: 'Ponte do Piave à vista, na proa!',
    durationSec: 2.98,
  },
  spotterRecon: {
    id: 'piave_spotter_recon',
    speaker: CAST.wing2.name,
    text: 'Antiaérea nas margens. De olho na ponte!',
    durationSec: 2.88,
  },
  suppress: {
    id: 'suppress',
    speaker: CAST.control.name,
    text: 'Mantenha a ponte na mira!',
    durationSec: 2.136,
  },
  attack: {
    id: 'attack',
    speaker: CAST.control.name,
    text: 'Ataque os pilares!',
    durationSec: 1.728,
    priority: true,
  },
  firstHit: {
    id: 'first_hit',
    speaker: CAST.wing3.name,
    text: 'Bom impacto! Continue o ataque!',
    durationSec: 3.62,
  },
  germanResponse: {
    id: 'german_response',
    speaker: CAST.control.name,
    text: 'Caças decolando. Prepare-se pra sair.',
    durationSec: 2.904,
    priority: true,
  },
  egress: {
    id: 'egress',
    speaker: CAST.control.name,
    text: 'Objetivo neutralizado. Rompa contato e retorne à base.',
    durationSec: 4.17,
    priority: true,
  },
  returnToBase: {
    id: 'return_to_base',
    speaker: CAST.control.name,
    text: 'Jambock, pista livre para pouso.',
    durationSec: 3.49,
  },
  flakCleared: {
    id: 'flak_cleared',
    speaker: CAST.wing2.name,
    text: 'Baterias antiaéreas neutralizadas!',
    durationSec: 3.27,
  },
  fighterDown: {
    id: 'fighter_down',
    speaker: CAST.wing3.name,
    text: 'Caça inimigo abatido!',
    durationSec: 2.60,
  },
  trucksFleeing: {
    id: 'trucks_fleeing',
    speaker: CAST.wing2.name,
    text: 'Caminhões de suprimento deixando o depósito!',
    durationSec: 3.70,
  },
  reconSmoke: {
    id: 'recon_smoke',
    speaker: CAST.wing2.name,
    text: 'Fumaça de locomotiva na direção da ponte!',
    durationSec: 3.73,
  },
  reconFlak: {
    id: 'recon_flak',
    speaker: CAST.wing3.name,
    text: 'Baterias antiaéreas abrindo fogo na margem norte!',
    durationSec: 4.26,
  },
  wingTarget: {
    id: 'wing_target',
    speaker: CAST.wing2.name,
    text: 'Alvo confirmado, boa caça!',
    durationSec: 2.88,
  },
  wingFlak: {
    id: 'wing_flak',
    speaker: CAST.wing3.name,
    text: 'Artilharia antiaérea na margem norte, abram os olhos!',
    durationSec: 4.39,
  },
  discoverTrain: {
    id: 'discover_train',
    speaker: CAST.wing2.name,
    text: 'Trem de suprimentos na linha da ponte!',
    durationSec: 3.32,
  },
  discoverFighter: {
    id: 'discover_fighter',
    speaker: CAST.wing3.name,
    text: 'Caça inimigo em voo, vindo do norte!',
    durationSec: 3.65,
  },
  outOfBounds: {
    id: 'out_of_bounds',
    speaker: CAST.control.name,
    text: OUT_OF_BOUNDS_RADIO_TEXT,
    durationSec: 4.80,
    priority: true,
  },
} as const satisfies Record<string, RadioLine>;

const ATTACK_ORDER_IDS: readonly string[] = [
  RADIO_LINES.suppress.id,
  RADIO_LINES.spotterRecon.id,
  RADIO_LINES.attack.id,
  RADIO_LINES.firstHit.id,
  RADIO_LINES.germanResponse.id,
];

export const CHECKPOINT_NOTICE_SEC = 1.2;

export const BANNER_MISSION_START = {
  title: 'MISSÃO',
  text: 'Decole da pista',
} as const;

export const BANNER_FORM_UP = {
  title: 'MISSÃO',
  text: 'Forme com o esquadrão',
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
    runwayReturn: { phase: 'final', circuitLeg: 0 },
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
    discovered: emptyDiscoveryFlags(),
    discoverySeq: emptyDiscoverySeq(),
    discoveryAtSec: emptyDiscoveryAt(),
    discoverySerial: 0,
  };
}

function emptyDiscoveryFlags(): Record<DiscoveryGroupId, boolean> {
  return { flak: false, train: false, trucks: false, fighters: false };
}

function emptyDiscoverySeq(): Record<DiscoveryGroupId, number> {
  return { flak: 0, train: 0, trucks: 0, fighters: 0 };
}

function emptyDiscoveryAt(): Record<DiscoveryGroupId, number | null> {
  return { flak: null, train: null, trucks: null, fighters: null };
}

export function discoverGroup(
  flow: MissionFlowState,
  id: DiscoveryGroupId,
  cue?: RadioLine | null,
): boolean {
  if (flow.discovered[id]) return false;
  flow.discovered[id] = true;
  flow.discoverySerial += 1;
  flow.discoverySeq[id] = flow.discoverySerial;
  flow.discoveryAtSec[id] = flow.missionElapsedSec;
  if (cue) playRadio(flow, cue);
  return true;
}

export function resetDiscovery(flow: MissionFlowState): void {
  flow.discovered = emptyDiscoveryFlags();
  flow.discoverySeq = emptyDiscoverySeq();
  flow.discoveryAtSec = emptyDiscoveryAt();
}

/**
 * Re-derives discovery flags after a checkpoint restore or F9 jump. Restored groups are
 * already-known: discoveryAtSec stays null so the HUD does not replay the NOVO ALVO flash.
 */
export function restoreDiscovery(
  flow: MissionFlowState,
  combat: CombatState,
  phase: MissionState,
): void {
  resetDiscovery(flow);
  const mark = (id: DiscoveryGroupId): void => {
    if (flow.discovered[id]) return;
    flow.discovered[id] = true;
    flow.discoverySerial += 1;
    flow.discoverySeq[id] = flow.discoverySerial;
    flow.discoveryAtSec[id] = null;
  };
  const ord = phaseOrdinal(phase);
  if (ord >= phaseOrdinal('SUPPRESS_DEFENSES')) mark('flak');
  if (ord >= phaseOrdinal('GERMAN_RESPONSE')) {
    mark('trucks');
    mark('fighters');
  }
  if (combat.flaks.some((f) => f.destroyed || (!f.hidden && f.health < f.maxHealth))) mark('flak');
  if (
    combat.train.escaped ||
    trainCars(combat.train).some((c) => c.destroyed || c.health < c.maxHealth)
  ) {
    mark('train');
  }
  if (
    combat.trucksStarted ||
    combat.trucks.some((t) => t.destroyed || (t.active && t.health < t.maxHealth))
  ) {
    mark('trucks');
  }
  if (combat.fighter.active || combat.fighter.health < combat.fighter.maxHealth) mark('fighters');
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
  if (!flow.radio || flow.radio.remainingSec <= 0 || (flow.radio.waitSec && line.id === RADIO_LINES.outOfBounds.id)) {
    flow.radio = { ...line, remainingSec: line.durationSec };
    flow.radioSerial += 1;
    return;
  }
  if (line.priority) {
    const boundaryFirst = flow.queuedRadio[0]?.id === RADIO_LINES.outOfBounds.id;
    flow.queuedRadio.splice(boundaryFirst ? 1 : 0, 0, line);
    if (flow.queuedRadio.length > 4) flow.queuedRadio.pop();
  } else if (flow.queuedRadio.length < 4) {
    flow.queuedRadio.push(line);
  }
}

export function useSpotterRadio(flow: MissionFlowState): void {
  const cue = RADIO_LINES.spotterRecon;
  if (flow.radio?.id === RADIO_LINES.suppress.id) {
    flow.radio = { ...cue, remainingSec: cue.durationSec };
    return;
  }
  const index = flow.queuedRadio.findIndex(line => line.id === RADIO_LINES.suppress.id);
  if (index >= 0) flow.queuedRadio[index] = cue;
}

export function advancePiaveRadio(flow: MissionFlowState, dt: number): void {
  if (flow.radio) {
    if (!waitingForSpeech(flow.radio, dt)) flow.radio.remainingSec -= dt;
    if (flow.radio.remainingSec <= 0) {
      flow.radio = null;
      const next = flow.queuedRadio.shift();
      if (next) {
        flow.radio = { ...next, remainingSec: next.durationSec };
        flow.radioSerial += 1;
      }
    }
  }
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
  landingComplete = false,
): FlowStepResult {
  const cfg = MISSION_FLOW_CONFIG;
  const player = state.player;

  const previousRadio = flow.radio;
  if (flow.state === 'RETURN_TO_BASE' && flow.runwayReturn.phase !== 'final') {
    const clearance = RADIO_LINES.returnToBase.id;
    const queued = flow.queuedRadio.findIndex(line => line.id === clearance);
    if (queued >= 0) flow.queuedRadio.splice(queued, 1);
    if (flow.radio?.id === clearance && (flow.runwayReturn.phase === 'go_around' ||
        flow.radio.waitSec || flow.queuedRadio.some(line => line.priority))) flow.radio.remainingSec = 0;
  }
  if (!state.mission.reconActive) advancePiaveRadio(flow, dt);
  const promotedRadio = flow.radio !== previousRadio ? flow.radio : null;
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

  const none: FlowStepResult = { transition: null, previous: null, natural: false };

  const enter = (
    next: MissionState,
    cue?: RadioLine,
    banner?: { title: string; text: string },
    discover?: ReadonlyArray<DiscoveryGroupId>,
  ): FlowStepResult => {
    const previous = flow.state;
    flow.state = next;
    flow.stateTimerSec = 0;
    applyMissionState(state, next);
    const boundaryCall = flow.queuedRadio.find(({ id }) => id === RADIO_LINES.outOfBounds.id);
    const trainCall = next === 'RETURN_TO_BASE'
      ? flow.queuedRadio.find(({ id }) => id === RADIO_LINES.discoverTrain.id)
      : undefined;
    flow.queuedRadio.length = 0;
    const radioId = flow.radio?.id;
    const staleAttackOrder = (next === 'RETURN_TO_BASE' && radioId && ATTACK_ORDER_IDS.includes(radioId)) ||
      (next === 'ATTACK_TARGET' && radioId === RADIO_LINES.suppress.id);
    const keepTrainDiscovery = next === 'RETURN_TO_BASE' && radioId === RADIO_LINES.discoverTrain.id;
    // A call selected in this step hasn't reached the HUD or the audio engine yet.
    if (staleAttackOrder || (!keepTrainDiscovery && radioId !== RADIO_LINES.outOfBounds.id &&
      (flow.radio === promotedRadio || (cue?.priority && flow.radio !== previousRadio)))) flow.radio = null;
    if (boundaryCall) playRadio(flow, boundaryCall);
    if (trainCall) playRadio(flow, trainCall);
    if (flow.banner?.title === 'Checkpoint') flow.banner = null;
    if (banner) showBanner(flow, banner.title, banner.text);
    if (cue) playRadio(flow, cue);
    if (discover) for (const id of discover) discoverGroup(flow, id);
    return { transition: next, previous, natural: true };
  };

  if (flow.state === 'RETURN_TO_BASE') {
    return landingComplete && !player.isDead && player.isOnGround && player.speed === 0
      ? enter('DEBRIEFING') : none;
  }
  if (flow.state === 'DEBRIEFING') return none;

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
    discoverGroup(flow, 'trucks', RADIO_LINES.trucksFleeing);
  }

  if (!player.isDead && flow.state === 'NAVIGATE') {
    if (!flow.reconSmokeCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.reconSmokeDelaySec) {
      flow.reconSmokeCuePlayed = true;
      for (const id of LIVE_EVENTS_CONFIG.reconSmokeIds) activateSmokeColumn(combat, id);
      discoverGroup(flow, 'train', RADIO_LINES.reconSmoke);
    }
  }
  if (!player.isDead && flow.state === 'TARGET_RUN') {
    if (!flow.reconFlakCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.reconFlakDelaySec) {
      flow.reconFlakCuePlayed = true;
      for (const id of LIVE_EVENTS_CONFIG.reconFlakIds) activateSmokeColumn(combat, id);
      discoverGroup(flow, 'flak', RADIO_LINES.reconFlak);
    }
    if (!flow.wingTargetCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.wingTargetDelaySec) {
      flow.wingTargetCuePlayed = true;
      playRadio(flow, RADIO_LINES.wingTarget);
    }
  }

  // Dynamic hidden -> discovered secondary objectives (first discovery announces the group).
  const stateOrd = phaseOrdinal(flow.state);
  if (state.mission.reconActive) {
    discoverGroup(flow, 'flak');
    discoverGroup(flow, 'train');
  }
  if (stateOrd >= phaseOrdinal('SUPPRESS_DEFENSES')) discoverGroup(flow, 'flak');
  if (stateOrd >= phaseOrdinal('GERMAN_RESPONSE')) {
    discoverGroup(flow, 'trucks');
    discoverGroup(flow, 'fighters');
  }
  if (combat.flaks.some((f) => f.destroyed || (!f.hidden && f.health < f.maxHealth))) {
    discoverGroup(flow, 'flak');
  }
  if (
    !flow.discovered.flak &&
    combat.flaks.some((f) => !f.destroyed && !f.hidden && f.shotsFired > 0)
  ) {
    if (discoverGroup(flow, 'flak', RADIO_LINES.wingFlak)) flow.wingFlakCuePlayed = true;
  }
  if (
    combat.train.escaped ||
    trainCars(combat.train).some((c) => c.destroyed || c.health < c.maxHealth)
  ) {
    discoverGroup(flow, 'train');
  }
  if (
    !player.isDead &&
    !player.isOnGround &&
    stateOrd >= phaseOrdinal('NAVIGATE') &&
    !flow.discovered.train &&
    !combat.train.escaped &&
    trainCars(combat.train).some(
      (c) => !c.destroyed && dist3(player.pos, c.pos) <= DISCOVERY_PROXIMITY_CONFIG.trainM,
    )
  ) {
    discoverGroup(flow, 'train', RADIO_LINES.discoverTrain);
  }
  if (
    combat.trucksStarted &&
    combat.trucks.some(
      (t) =>
        t.active &&
        !t.destroyed &&
        !t.escaped &&
        dist3(player.pos, t.pos) <= DISCOVERY_PROXIMITY_CONFIG.trucksM,
    )
  ) {
    discoverGroup(flow, 'trucks');
  }
  if (combat.trucks.some((t) => t.destroyed || (t.active && t.health < t.maxHealth))) {
    discoverGroup(flow, 'trucks');
  }
  if (combat.fighter.active && (combat.fighter.health < combat.fighter.maxHealth || !combat.fighter.alive)) {
    discoverGroup(flow, 'fighters');
  } else if (combat.fighter.active && combat.fighter.alive) {
    discoverGroup(flow, 'fighters', RADIO_LINES.discoverFighter);
  }

  state.mission.stateLabel = getStateLabel(flow.state);
  void pillarsDestroyed;
  if (player.isDead) return none;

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
      if (bridgeDown) {
        return enter('GERMAN_RESPONSE', RADIO_LINES.germanResponse, undefined, ['fighters', 'trucks']);
      }
      if (flakEngaged || dist2D(player.pos, cfg.bridgeMarkerPos) <= cfg.suppressGateRadius) {
        return enter('SUPPRESS_DEFENSES', RADIO_LINES.suppress, undefined, ['flak']);
      }
      break;
    }
    case 'SUPPRESS_DEFENSES': {
      if (bridgeDown) {
        return enter('GERMAN_RESPONSE', RADIO_LINES.germanResponse, undefined, ['fighters', 'trucks']);
      }
      if (flaksDestroyed >= cfg.suppressFlaksRequired || dist2D(player.pos, cfg.bridgeMarkerPos) <= cfg.attackCommitRadius) {
        return enter('ATTACK_TARGET', RADIO_LINES.attack);
      }
      break;
    }
    case 'ATTACK_TARGET': {
      if (bridgeDown) {
        return enter('GERMAN_RESPONSE', RADIO_LINES.germanResponse, undefined, ['fighters', 'trucks']);
      }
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
        return enter('RETURN_TO_BASE', RADIO_LINES.returnToBase);
      }
      break;
    }
    default:
      break;
  }
  return none;
}
