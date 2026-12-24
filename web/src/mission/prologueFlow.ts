import { waitingForSpeech, type SpeechClock } from '../audio/radioQueue.ts';
import type { BannerState } from './missionFlow.ts';
import {
  PROLOGUE_BANNERS,
  PROLOGUE_CONFIG,
  PROLOGUE_PHASE_ORDER,
  PROLOGUE_RADIO_LINES,
  type ProloguePhase,
  type PrologueRadioId,
  type PrologueRadioLine,
} from './prologueConfig.ts';

export interface PrologueRadioCue extends PrologueRadioLine, SpeechClock {
  remainingSec: number;
  playing?: boolean;
}

export interface PrologueFlowState {
  phase: ProloguePhase;
  stateTimerSec: number;
  elapsedSec: number;
  blastTimerSec: number;
  radio: PrologueRadioCue | null;
  queuedRadio: PrologueRadioLine[];
  radioSerial: number;
  banner: BannerState | null;
  bannerSerial: number;
  cuesPlayed: Record<PrologueRadioId, boolean>;
  blastTriggered: boolean;
  flashbackCompleted: boolean;
}

export interface PrologueFlowInputs {
  playerX: number;
  playerZ: number;
  flakDestroyed: number;
  trucksDestroyed: number;
  hangarDestroyed: boolean;
  playerDead: boolean;
}

export interface PrologueFlowStepResult {
  transition: ProloguePhase | null;
  previous: ProloguePhase | null;
  natural: boolean;
}

function emptyCues(): Record<PrologueRadioId, boolean> {
  return {
    pro_flak: false,
    pro_wing_flak: false,
    pro_hit_blind: false,
  };
}

export function createPrologueFlowState(): PrologueFlowState {
  return {
    phase: 'APPROACH',
    stateTimerSec: 0,
    elapsedSec: 0,
    blastTimerSec: 0,
    radio: null,
    queuedRadio: [],
    radioSerial: 0,
    banner: null,
    bannerSerial: 0,
    cuesPlayed: emptyCues(),
    blastTriggered: false,
    flashbackCompleted: false,
  };
}

export function resetPrologueFlowState(flow: PrologueFlowState): void {
  flow.phase = 'APPROACH';
  flow.stateTimerSec = 0;
  flow.elapsedSec = 0;
  flow.blastTimerSec = 0;
  flow.radio = null;
  flow.queuedRadio = [];
  flow.radioSerial = 0;
  flow.banner = null;
  flow.bannerSerial = 0;
  flow.cuesPlayed = emptyCues();
  flow.blastTriggered = false;
  flow.flashbackCompleted = false;
}

export function showPrologueBanner(
  flow: PrologueFlowState,
  title: string,
  text: string,
  durationSec: number = PROLOGUE_CONFIG.bannerDefaultSec,
): void {
  flow.bannerSerial += 1;
  flow.banner = { title, text, remainingSec: durationSec, seq: flow.bannerSerial };
}

export function playPrologueRadio(flow: PrologueFlowState, line: PrologueRadioLine): void {
  if (flow.radio?.id === line.id) return;
  if (flow.queuedRadio.some((q) => q.id === line.id)) return;
  if (!flow.radio || flow.radio.remainingSec <= 0) {
    flow.radio = { ...line, remainingSec: line.durationSec };
    flow.radioSerial += 1;
    return;
  }
  if (flow.queuedRadio.length < 4) flow.queuedRadio.push(line);
}

export function clearPrologueRadio(flow: PrologueFlowState): void {
  flow.radio = null;
  flow.queuedRadio = [];
}

export function playPrologueCueOnce(flow: PrologueFlowState, id: PrologueRadioId): boolean {
  if (flow.cuesPlayed[id]) return false;
  flow.cuesPlayed[id] = true;
  playPrologueRadio(flow, PROLOGUE_RADIO_LINES[id]);
  return true;
}

export function prologuePhaseOrdinal(phase: ProloguePhase): number {
  const idx = PROLOGUE_PHASE_ORDER.indexOf(phase);
  return idx < 0 ? 0 : idx;
}

function tickTimers(flow: PrologueFlowState, dt: number): void {
  if (flow.radio) {
    if (!waitingForSpeech(flow.radio, dt)) {
      flow.radio.remainingSec -= dt;
      if (flow.radio.playing) flow.radio.remainingSec = Math.max(0, flow.radio.remainingSec);
    }
    if (flow.radio.remainingSec <= 0 && !flow.radio.playing) {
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
}

export function stepPrologueFlow(
  flow: PrologueFlowState,
  inputs: PrologueFlowInputs,
  dt: number,
): PrologueFlowStepResult {
  const none: PrologueFlowStepResult = { transition: null, previous: null, natural: false };
  const previousRadio = flow.radio;
  tickTimers(flow, dt);
  const promotedRadio = flow.radio !== previousRadio ? flow.radio : null;
  if (flow.phase === 'DONE' || inputs.playerDead) return none;

  flow.stateTimerSec += dt;
  flow.elapsedSec += dt;
  const cfg = PROLOGUE_CONFIG;

  const enter = (next: ProloguePhase, radio?: PrologueRadioLine): PrologueFlowStepResult => {
    const previous = flow.phase;
    flow.phase = next;
    flow.stateTimerSec = 0;
    flow.queuedRadio.length = 0;
    if (flow.radio?.waitSec || flow.radio === promotedRadio || next === 'DISABLE_SUPPORT' || next === 'HANGAR_ATTACK') flow.radio = null;
    if (next === 'BLAST') {
      flow.blastTriggered = true;
      flow.blastTimerSec = 0;
      clearPrologueRadio(flow);
    }
    const banner = PROLOGUE_BANNERS[next];
    if (banner && banner.text.length > 0) showPrologueBanner(flow, banner.title, banner.text);
    if (radio) {
      playPrologueRadio(flow, radio);
      flow.cuesPlayed[radio.id] = true;
    }
    return { transition: next, previous, natural: true };
  };

  switch (flow.phase) {
    case 'APPROACH': {
      const dx = inputs.playerX - cfg.approachGate.x;
      const dz = inputs.playerZ - cfg.approachGate.z;
      if (Math.hypot(dx, dz) <= cfg.approachGate.radius) {
        return enter('SUPPRESS_FLAK', PROLOGUE_RADIO_LINES.pro_flak);
      }
      break;
    }
    case 'SUPPRESS_FLAK': {
      if (inputs.flakDestroyed >= cfg.flakRequired) {
        return enter(inputs.trucksDestroyed >= cfg.trucksRequired ? 'HANGAR_ATTACK' : 'DISABLE_SUPPORT');
      }
      if (!flow.cuesPlayed.pro_wing_flak && flow.stateTimerSec >= cfg.wingFlakDelaySec) {
        playPrologueCueOnce(flow, 'pro_wing_flak');
      }
      break;
    }
    case 'DISABLE_SUPPORT': {
      if (inputs.trucksDestroyed >= cfg.trucksRequired) {
        return enter('HANGAR_ATTACK');
      }
      break;
    }
    case 'HANGAR_ATTACK': {
      if (inputs.hangarDestroyed) {
        const result = enter('BLAST', PROLOGUE_RADIO_LINES.pro_hit_blind);
        flow.cuesPlayed.pro_hit_blind = true;
        return result;
      }
      break;
    }
    case 'BLAST': {
      if (flow.radio) {
        flow.blastTimerSec = Math.max(0, cfg.metalStrikeSec - Math.max(0, flow.radio.remainingSec));
        break;
      }
      flow.blastTimerSec = previousRadio
        ? cfg.metalStrikeSec + Math.max(0, -previousRadio.remainingSec)
        : flow.blastTimerSec + dt;
      if (flow.blastTimerSec >= cfg.blastDurationSec) {
        clearPrologueRadio(flow);
        const previous = flow.phase;
        flow.phase = 'FLASHBACK_LIFE';
        flow.stateTimerSec = 0;
        return { transition: 'FLASHBACK_LIFE', previous, natural: true };
      }
      break;
    }
    default:
      break;
  }
  return none;
}

/** Leaving the flashback (natural end OR skip) must always land in Suffolk briefing. */
export function completePrologueFlashback(flow: PrologueFlowState): ProloguePhase {
  if (flow.phase !== 'DONE') {
    clearPrologueRadio(flow);
    flow.phase = 'DONE';
    flow.stateTimerSec = 0;
  }
  flow.flashbackCompleted = true;
  return flow.phase;
}
