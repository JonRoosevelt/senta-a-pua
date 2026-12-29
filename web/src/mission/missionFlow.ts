import { SEGUNDA_RADIO, type RadioClip } from '../audio/segundaAudio.ts';
import { inspectOrdnance } from '../combat/ordnance.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { PIAVE_FINAL_ENTRY_Z, PIAVE_RETURN } from './campaignRunways.ts';
import { CAST, type Speaker } from '../audio/characters.ts';
import { waitingForSpeech, type SpeechClock } from '../audio/radioQueue.ts';
import { LIVE_EVENTS_CONFIG, TARGETS_CONFIG } from '../combat/config.ts';
import {
  activateSmokeColumn,
  countDestroyedFlaks,
  countDestroyedPillars,
  countKilledFighters,
  isBridgeDestroyed,
  isTrainCarTargetable,
  trainCarCenter,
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
  audio?: RadioClip;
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
  immediate?: boolean;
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
  runwayReturn: { phase: RunwayReturnPhase; circuitLeg: number; call?: 'final' | 'go_around' };
  radio: RadioCue | null;
  queuedRadio: RadioLine[];
  radioSerial: number;
  banner: BannerState | null;
  bannerSerial: number;
  firstHitCuePlayed: boolean;
  flakCuePlayed: boolean;
  fighterCuePlayed: boolean;
  fighterAnnounced: boolean;
  trucksCuePlayed: boolean;
  reconSmokeCuePlayed: boolean;
  reconFlakCuePlayed: boolean;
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

export const PIAVE_RADIO = {
  runway: SEGUNDA_RADIO.runway,
  final: SEGUNDA_RADIO.final,
  goAround: SEGUNDA_RADIO.go_around,
  navigate: {
    id: 'piave_rumo', speaker: CAST.control.name, text: 'Mantenha o rumo, Jambock.', durationSec: 1.645667,
  },
  fighter: {
    id: 'piave_caca', speaker: CAST.wing3.name, text: 'Caça inimigo em voo!', durationSec: 1.200125,
  },
} as const satisfies Record<string, RadioLine>;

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
    fighterAnnounced: false,
    trucksCuePlayed: false,
    reconSmokeCuePlayed: false,
    reconFlakCuePlayed: false,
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
  if (line.id === RADIO_LINES.outOfBounds.id && flow.radio?.id !== line.id) clearRadio(flow);
  if (flow.radio) {
    if (flow.radio.id === line.id) return;
    if (flow.queuedRadio.some((q) => q.id === line.id)) return;
  }
  if (!flow.radio || flow.radio.remainingSec <= 0) {
    flow.radio = { ...line, immediate: true, remainingSec: line.durationSec };
    flow.radioSerial += 1;
    return;
  }
  if (line.priority) {
    flow.queuedRadio.unshift(line);
    if (flow.queuedRadio.length > 4) flow.queuedRadio.pop();
  } else if (flow.queuedRadio.length < 4) {
    flow.queuedRadio.push(line);
  }
}

function replaceCall(flow: MissionFlowState, line?: RadioLine): void {
  if (flow.radio?.id === RADIO_LINES.outOfBounds.id) return;
  clearRadio(flow);
  playRadio(flow, line);
}

function updateLandingRadio(flow: MissionFlowState, player: GameState['player']): void {
  const approach = flow.runwayReturn;
  if (approach.phase === 'rollout' || player.isOnGround) {
    clearRadio(flow);
    return;
  }
  if (approach.phase === 'go_around') {
    if (approach.circuitLeg !== 0) replaceCall(flow);
    else if (approach.call !== 'go_around') replaceCall(flow, PIAVE_RADIO.goAround);
    approach.call = 'go_around';
    return;
  }
  if (approach.call === 'go_around') {
    replaceCall(flow);
    delete approach.call;
  }
  if (player.pos.z > PIAVE_FINAL_ENTRY_Z) return;
  const reduce = player.throttle > PIAVE_RETURN.final.throttle && player.altitudeAgl >= 5 &&
    player.speed >= FLIGHT_CONFIG.liftFullSpeed + 2;
  if (approach.call !== 'final') {
    approach.call = 'final';
    replaceCall(flow, reduce ? PIAVE_RADIO.final : undefined);
  } else if (!reduce && flow.radio?.id === PIAVE_RADIO.final.id) clearRadio(flow);
}

export function advancePiaveRadio(flow: MissionFlowState, dt: number): void {
  if (flow.radio) {
    if (!waitingForSpeech(flow.radio, dt)) flow.radio.remainingSec -= dt;
    if (flow.radio.remainingSec <= 0) {
      flow.radio = null;
      const next = flow.queuedRadio.shift();
      if (next) {
        flow.radio = { ...next, immediate: true, remainingSec: next.durationSec };
        flow.radioSerial += 1;
      }
    }
  }
}

export function clearRadio(flow: MissionFlowState): void {
  flow.radio = null;
  flow.queuedRadio.length = 0;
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

  if (player.isDead || state.mission.reconActive) clearRadio(flow);
  if (!player.isOnGround && flow.radio?.id === PIAVE_RADIO.runway.id) clearRadio(flow);
  if (!state.mission.reconActive) advancePiaveRadio(flow, dt);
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
    replaceCall(flow, state.mission.reconActive ? undefined : cue);
    if (flow.banner?.title === 'Checkpoint') flow.banner = null;
    if (banner) showBanner(flow, banner.title, banner.text);
    if (discover) for (const id of discover) discoverGroup(flow, id);
    return { transition: next, previous, natural: true };
  };

  if (player.isDead) return none;
  if (flow.state === 'RETURN_TO_BASE') {
    updateLandingRadio(flow, player);
    return landingComplete && player.isOnGround && player.speed === 0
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

  const bombInFlight = combat.bombs.items.some(b => b.active);
  if (pillarsDestroyed >= 1 && !flow.firstHitCuePlayed) {
    flow.firstHitCuePlayed = true;
    if (!bridgeDown && !bombInFlight && !state.mission.reconActive &&
        flow.radio?.id !== RADIO_LINES.outOfBounds.id &&
        inspectOrdnance(combat, player, state.mission.touchAssist, false).winnable) {
      playRadio(flow, RADIO_LINES.firstHit);
    }
  }
  if (bombInFlight && (flow.radio?.id === RADIO_LINES.firstHit.id || flow.radio?.id === RADIO_LINES.attack.id)) {
    clearRadio(flow);
  }
  if (flaksCleared && !flow.flakCuePlayed) {
    flow.flakCuePlayed = true;
    if (!bridgeDown && !flow.radio && !state.mission.reconActive && flow.state === 'ATTACK_TARGET') playRadio(flow, RADIO_LINES.flakCleared);
  }
  if (combat.trucksStarted && !flow.trucksCuePlayed) {
    flow.trucksCuePlayed = true;
    discoverGroup(flow, 'trucks');
  }

  if (flow.state === 'NAVIGATE') {
    if (!flow.reconSmokeCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.reconSmokeDelaySec) {
      flow.reconSmokeCuePlayed = true;
      for (const id of LIVE_EVENTS_CONFIG.reconSmokeIds) activateSmokeColumn(combat, id);
      discoverGroup(flow, 'train');
    }
  }
  if (flow.state === 'TARGET_RUN') {
    if (!flow.reconFlakCuePlayed && flow.stateTimerSec >= LIVE_EVENTS_CONFIG.reconFlakDelaySec) {
      flow.reconFlakCuePlayed = true;
      for (const id of LIVE_EVENTS_CONFIG.reconFlakIds) activateSmokeColumn(combat, id);
      discoverGroup(flow, 'flak');
    }
  }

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
    if (discoverGroup(flow, 'flak')) flow.wingFlakCuePlayed = true;
  }
  if (
    combat.train.escaped ||
    trainCars(combat.train).some((c) => c.destroyed || c.health < c.maxHealth)
  ) {
    discoverGroup(flow, 'train');
  }
  if (
    !player.isOnGround &&
    stateOrd >= phaseOrdinal('NAVIGATE') &&
    !flow.discovered.train &&
    !combat.train.escaped &&
    trainCars(combat.train).some(
      (c) => isTrainCarTargetable(combat.train, c) && dist3(player.pos, trainCarCenter(combat, c)) <= DISCOVERY_PROXIMITY_CONFIG.trainM,
    )
  ) {
    discoverGroup(flow, 'train');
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
  if (combat.fighter.active) discoverGroup(flow, 'fighters');

  state.mission.stateLabel = getStateLabel(flow.state);
  const hasTime = (distance: number, seconds: number) => distance >= player.speed * seconds && distance > 0;
  const bridge = cfg.bridgeMarkerPos;
  const ahead = () => {
    const yaw = player.rotationDeg.y * Math.PI / 180;
    return (player.pos.x - bridge.x) * Math.sin(yaw) + (player.pos.z - bridge.z) * Math.cos(yaw) > 0;
  };
  if (bridgeDown && (flow.state === 'TARGET_RUN' || flow.state === 'SUPPRESS_DEFENSES' || flow.state === 'ATTACK_TARGET')) {
    return enter('GERMAN_RESPONSE', undefined, undefined, ['fighters', 'trucks']);
  }

  switch (flow.state) {
    case 'TAKEOFF': {
      if (!player.isOnGround && player.pos.y > cfg.takeoffAltitude) {
        const room = dist3(player.pos, cfg.formationPoint) - cfg.formationRadius;
        return enter('FORM_UP', hasTime(room, RADIO_LINES.formUp.durationSec) ? RADIO_LINES.formUp : undefined, BANNER_FORM_UP);
      }
      break;
    }
    case 'FORM_UP': {
      if (dist3(player.pos, cfg.formationPoint) <= cfg.formationRadius) {
        const room = dist3(player.pos, cfg.ipPoint) - cfg.ipRadius;
        return enter('NAVIGATE', hasTime(room, 1.646) ? PIAVE_RADIO.navigate : undefined);
      }
      break;
    }
    case 'NAVIGATE': {
      if (dist3(player.pos, cfg.ipPoint) <= cfg.ipRadius) {
        const room = dist2D(player.pos, bridge) - cfg.suppressGateRadius;
        return enter('TARGET_RUN', ahead() && !flakEngaged && hasTime(room, RADIO_LINES.targetRun.durationSec)
          ? RADIO_LINES.targetRun : undefined);
      }
      break;
    }
    case 'TARGET_RUN': {
      if (flakEngaged || dist2D(player.pos, cfg.bridgeMarkerPos) <= cfg.suppressGateRadius) {
        return enter('SUPPRESS_DEFENSES', undefined, undefined, ['flak']);
      }
      break;
    }
    case 'SUPPRESS_DEFENSES': {
      if (flaksDestroyed >= cfg.suppressFlaksRequired || dist2D(player.pos, cfg.bridgeMarkerPos) <= cfg.attackCommitRadius) {
        const actionable = !state.mission.reconActive && !bombInFlight && ahead() &&
          inspectOrdnance(combat, player, state.mission.touchAssist, false).winnable;
        return enter('ATTACK_TARGET', actionable ? RADIO_LINES.attack : undefined);
      }
      break;
    }
    case 'GERMAN_RESPONSE': {
      const remaining = cfg.germanResponseDurationSec - flow.stateTimerSec;
      if (remaining <= 0) {
        const room = player.pos.z - cfg.egressExitZ;
        return enter('EGRESS', hasTime(room, RADIO_LINES.egress.durationSec) ? RADIO_LINES.egress : undefined);
      }
      if (state.mission.reconActive) break;
      if (fightersKilled && !flow.fighterCuePlayed) {
        flow.fighterCuePlayed = true;
        replaceCall(flow, remaining >= RADIO_LINES.fighterDown.durationSec ? RADIO_LINES.fighterDown : undefined);
      } else if (combat.fighter.active && combat.fighter.alive && !flow.fighterAnnounced) {
        flow.fighterAnnounced = true;
        if (remaining >= PIAVE_RADIO.fighter.durationSec) replaceCall(flow, PIAVE_RADIO.fighter);
      }
      break;
    }
    case 'EGRESS': {
      if (player.pos.z <= cfg.egressExitZ) {
        const room = player.pos.z - PIAVE_FINAL_ENTRY_Z;
        return enter('RETURN_TO_BASE', hasTime(room, RADIO_LINES.returnToBase.durationSec) ? RADIO_LINES.returnToBase : undefined);
      }
      break;
    }
    default:
      break;
  }
  return none;
}
