import { waitingForSpeech, type SpeechClock } from '../audio/radioQueue.ts';
import type { RunwayReturnPhase } from './runwayReturn.ts';
import type { BannerState } from './missionFlow.ts';
import type { SuffolkBullseyeImpact } from './suffolkCombat.ts';
import {
  SUFFOLK_BANNERS,
  SUFFOLK_CONFIG,
  SUFFOLK_PHASE_RANK,
  SUFFOLK_RADIO_LINES,
  type SuffolkPhase,
  type SuffolkRadioId,
  type SuffolkRadioLine,
} from './suffolkConfig.ts';

export interface SuffolkRadioCue extends SuffolkRadioLine, SpeechClock {
  remainingSec: number;
}

export interface SuffolkBombDropState {
  impact: SuffolkBullseyeImpact;
  qualified: boolean;
  recovered: boolean;
}

export interface SuffolkFlowState {
  phase: SuffolkPhase;
  stateTimerSec: number;
  landing: { phase: RunwayReturnPhase; circuitLeg: number };
  elapsedSec: number;
  radio: SuffolkRadioCue | null;
  queuedRadio: SuffolkRadioLine[];
  radioSerial: number;
  banner: BannerState | null;
  bannerSerial: number;
  nextRingIndex: number;
  clearancePassed: boolean;
  panelsDestroyed: number;
  bombDrop: SuffolkBombDropState | null;
  cuesPlayed: Record<SuffolkRadioId, boolean>;
}

export interface SuffolkFlowInputs {
  playerX: number;
  playerY: number;
  playerZ: number;
  altitudeAgl: number;
  onGround: boolean;
  landingComplete?: boolean;
  panelsDestroyed: number;
  bullseyeImpact: SuffolkBullseyeImpact | null;
}

export interface SuffolkFlowStepResult {
  transition: SuffolkPhase | null;
  previous: SuffolkPhase | null;
  natural: boolean;
  ringPassed: string | null;
}

function emptyCues(): Record<SuffolkRadioId, boolean> {
  return {
    suf_takeoff: false,
    suf_rings: false,
    suf_gunnery: false,
    suf_bombing: false,
    suf_clearance: false,
    suf_final: false,
    suf_go_around: false,
  };
}

export function createSuffolkFlowState(): SuffolkFlowState {
  return {
    phase: 'TAKEOFF',
    landing: { phase: 'final', circuitLeg: 0 },
    stateTimerSec: 0,
    elapsedSec: 0,
    radio: null,
    queuedRadio: [],
    radioSerial: 0,
    banner: null,
    bannerSerial: 0,
    nextRingIndex: 0,
    clearancePassed: false,
    panelsDestroyed: 0,
    bombDrop: null,
    cuesPlayed: emptyCues(),
  };
}

export function resetSuffolkFlowState(flow: SuffolkFlowState, phase: SuffolkPhase = 'TAKEOFF'): void {
  flow.phase = phase;
  flow.landing = { phase: 'final', circuitLeg: 0 };
  flow.stateTimerSec = 0;
  flow.elapsedSec = 0;
  flow.radio = null;
  flow.queuedRadio = [];
  flow.radioSerial = 0;
  flow.banner = null;
  flow.bannerSerial = 0;
  flow.cuesPlayed = emptyCues();
  flow.bombDrop = null;
  flow.panelsDestroyed = 0;
  flow.nextRingIndex = phase === 'TAKEOFF' || phase === 'WAYPOINTS' ? 0 : SUFFOLK_CONFIG.ringsRequired;
  flow.clearancePassed = suffolkPhaseOrdinal(phase) >= suffolkPhaseOrdinal('FINAL');
}

export function showSuffolkBanner(
  flow: SuffolkFlowState,
  title: string,
  text: string,
  durationSec: number = SUFFOLK_CONFIG.bannerDefaultSec,
): void {
  flow.bannerSerial += 1;
  flow.banner = { title, text, remainingSec: durationSec, seq: flow.bannerSerial };
}

export function playSuffolkRadio(flow: SuffolkFlowState, line: SuffolkRadioLine): void {
  if (flow.radio?.id === line.id) return;
  if (flow.queuedRadio.some((q) => q.id === line.id)) return;
  if (!flow.radio || flow.radio.remainingSec <= 0) {
    flow.radio = { ...line, remainingSec: line.durationSec };
    flow.radioSerial += 1;
    return;
  }
  if (flow.queuedRadio.length < 4) flow.queuedRadio.push(line);
}

export function clearSuffolkRadio(flow: SuffolkFlowState): void {
  flow.radio = null;
  flow.queuedRadio = [];
}

export function suffolkPhaseOrdinal(phase: SuffolkPhase): number {
  return SUFFOLK_PHASE_RANK[phase];
}

/** Ring state for SuffolkWorld.setRingState; nav rings are enforced in strict order. */
export function suffolkRingState(
  flow: SuffolkFlowState,
  ringId: string,
): 'active' | 'passed' | 'upcoming' {
  const idx = SUFFOLK_CONFIG.navRings.findIndex((r) => r.id === ringId);
  if (idx >= 0) {
    if (idx < flow.nextRingIndex) return 'passed';
    if (flow.phase === 'WAYPOINTS' && idx === flow.nextRingIndex) return 'active';
    if (suffolkPhaseOrdinal(flow.phase) >= suffolkPhaseOrdinal('GUNNERY')) {
      return 'passed';
    }
    return 'upcoming';
  }
  if (ringId === SUFFOLK_CONFIG.clearanceRing.id) {
    if (flow.clearancePassed) return 'passed';
    if (flow.phase === 'CLEARANCE') return 'active';
    return 'upcoming';
  }
  return 'upcoming';
}

function dist3(x: number, y: number, z: number, target: { x: number; y: number; z: number }): number {
  return Math.hypot(x - target.x, y - target.y, z - target.z);
}

export function stepSuffolkFlow(
  flow: SuffolkFlowState,
  inputs: SuffolkFlowInputs,
  dt: number,
): SuffolkFlowStepResult {
  const none: SuffolkFlowStepResult = { transition: null, previous: null, natural: false, ringPassed: null };
  const previousRadio = flow.radio;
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
  const promotedRadio = flow.radio !== previousRadio ? flow.radio : null;
  if (flow.banner) {
    flow.banner.remainingSec -= dt;
    if (flow.banner.remainingSec <= 0) flow.banner = null;
  }
  flow.panelsDestroyed = Math.max(flow.panelsDestroyed, inputs.panelsDestroyed);
  if (flow.phase === 'DONE') return none;
  flow.stateTimerSec += dt;
  flow.elapsedSec += dt;
  const cfg = SUFFOLK_CONFIG;

  const enter = (
    next: SuffolkPhase,
    radio?: SuffolkRadioLine,
  ): SuffolkFlowStepResult => {
    const previous = flow.phase;
    flow.phase = next;
    flow.stateTimerSec = 0;
    flow.queuedRadio.length = 0;
    if (next === 'FINAL' || next === 'CLEARANCE' || flow.radio?.waitSec || flow.radio === promotedRadio) flow.radio = null;
    if (flow.banner?.title === 'Checkpoint') flow.banner = null;
    const banner = SUFFOLK_BANNERS[next];
    if (banner && banner.text.length > 0) showSuffolkBanner(flow, banner.title, banner.text);
    if (radio) {
      playSuffolkRadio(flow, radio);
      flow.cuesPlayed[radio.id] = true;
    }
    return { transition: next, previous, natural: true, ringPassed: null };
  };

  switch (flow.phase) {
    case 'TAKEOFF': {
      if (!inputs.onGround && inputs.playerY > cfg.takeoffCompleteAltitude) {
        return enter('WAYPOINTS', SUFFOLK_RADIO_LINES.suf_rings);
      }
      break;
    }
    case 'WAYPOINTS': {
      const ring = cfg.navRings[flow.nextRingIndex];
      if (ring && dist3(inputs.playerX, inputs.playerY, inputs.playerZ, ring) <= cfg.ringPassRadius) {
        const ringPassed = ring.id;
        flow.nextRingIndex += 1;
        if (flow.nextRingIndex >= cfg.ringsRequired) {
          const result = enter('GUNNERY', SUFFOLK_RADIO_LINES.suf_gunnery);
          return { ...result, ringPassed };
        }
        showSuffolkBanner(
          flow,
          'PORTÃO',
          `${flow.nextRingIndex}/${cfg.ringsRequired} — próximo portão à frente`,
        );
        return { transition: null, previous: null, natural: false, ringPassed };
      }
      break;
    }
    case 'GUNNERY': {
      if (flow.panelsDestroyed >= cfg.gunneryRequired) {
        return enter('DIVE_BOMB', SUFFOLK_RADIO_LINES.suf_bombing);
      }
      break;
    }
    case 'DIVE_BOMB': {
      if (!flow.bombDrop && inputs.bullseyeImpact && inputs.bullseyeImpact.withinInner) {
        flow.bombDrop = { impact: inputs.bullseyeImpact, qualified: true, recovered: false };
      }
      if (flow.bombDrop && inputs.altitudeAgl >= cfg.diveRecoverMinAltitudeAgl) {
        flow.bombDrop.recovered = true;
        return enter('CLEARANCE', SUFFOLK_RADIO_LINES.suf_clearance);
      }
      break;
    }
    case 'CLEARANCE': {
      const ring = cfg.clearanceRing;
      if (dist3(inputs.playerX, inputs.playerY, inputs.playerZ, ring) <= cfg.ringPassRadius) {
        flow.clearancePassed = true;
        const result = enter('FINAL', SUFFOLK_RADIO_LINES.suf_final);
        return { ...result, ringPassed: ring.id };
      }
      break;
    }
    case 'FINAL':
      if (inputs.landingComplete) return enter('DEBRIEF');
      break;
    default:
      break;
  }
  return none;
}

export function completeSuffolkFlow(flow: SuffolkFlowState): SuffolkPhase {
  flow.phase = 'DONE';
  return flow.phase;
}
