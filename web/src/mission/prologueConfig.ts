import { CAST, type Speaker } from '../audio/characters.ts';
import { SPRINT2_RADIO_DURATIONS } from '../audio/sprint2AudioManifest.ts';
import { PROLOGUE_LAYOUT } from '../world/theatreHeights.ts';
import type { MissionState } from './states.ts';

export type ProloguePhase =
  | 'APPROACH'
  | 'SUPPRESS_FLAK'
  | 'DISABLE_SUPPORT'
  | 'HANGAR_ATTACK'
  | 'BLAST'
  | 'FLASHBACK_LIFE'
  | 'DONE';

export const PROLOGUE_PHASE_ORDER: ReadonlyArray<ProloguePhase> = [
  'APPROACH',
  'SUPPRESS_FLAK',
  'DISABLE_SUPPORT',
  'HANGAR_ATTACK',
  'BLAST',
  'FLASHBACK_LIFE',
  'DONE',
];

export const PROLOGUE_STATE_BY_PHASE: Readonly<Record<ProloguePhase, MissionState>> = {
  APPROACH: 'PROLOGUE_APPROACH',
  SUPPRESS_FLAK: 'PROLOGUE_SUPPRESS_FLAK',
  DISABLE_SUPPORT: 'PROLOGUE_DISABLE_SUPPORT',
  HANGAR_ATTACK: 'PROLOGUE_HANGAR_ATTACK',
  BLAST: 'PROLOGUE_BLAST',
  FLASHBACK_LIFE: 'FLASHBACK_LIFE',
  DONE: 'SUFFOLK_BRIEFING',
};

export const PROLOGUE_CONFIG = {
  airStart: PROLOGUE_LAYOUT.airStartPos,
  airStartYawDeg: 180,
  airStartPitchDeg: -4,
  airStartSpeed: 62,
  airStartThrottle: 0.82,
  approachGate: { x: PROLOGUE_LAYOUT.compoundCenter.x, z: 900, radius: 260 },
  flakRequired: 2,
  trucksRequired: 2,
  hangarId: 'munitions_hangar',
  hangarPos: PROLOGUE_LAYOUT.munitionsHangarPos,
  hangarHitOffsetY: 5,
  hangarHealth: 100,
  hangarBombRadius: 22,
  hangarTouchBombRadius: 30,
  minBombReleaseAgl: 55,
  flakHitOffsetY: 7,
  flakHitRadius: 9,
  flakHealth: 40,
  flakFireIntervalSec: 3.2,
  flakFirstShotDelaySec: 1.6,
  flakMaxRange: 780,
  flakFuseSec: 1.4,
  flakBurstRadius: 54,
  flakMaxDamage: 14,
  truckHitOffsetY: 1.8,
  truckScale: 1.38,
  truckWidth: 2.55,
  truckLength: 6.05,
  truckHeight: 2.8 * 6.05 / 7.6,
  truckHealth: 16,
  respawnDelaySec: 1.5,
  wingFlakDelaySec: 1.8,
  blastDurationSec: 2.15,
  oilCanopyHitDelaySec: 0.12,
  metalStrikeSec: SPRINT2_RADIO_DURATIONS.pro_hit_blind,
  bannerDefaultSec: 3.6,
  // Flashback is a pure cutscene handoff: leaving it (natural end or skip) lands on Suffolk briefing.
  flashbackDestination: 'suffolk',
} as const;

export type PrologueRadioId =
  | 'pro_flak'
  | 'pro_wing_flak'
  | 'pro_hit_blind';

export type PrologueRadioSpeaker = Speaker<'control' | 'leader' | 'wing2'>;

export interface PrologueRadioLine {
  id: PrologueRadioId;
  speaker: PrologueRadioSpeaker;
  text: string;
  durationSec: number;
  priority?: boolean;
  captionPages?: readonly [string, string];
}

const perimeterCaption = ['Atenção, ala! Antiaérea no perímetro.', 'Vamos abrir caminho!'] as const;

export const PROLOGUE_RADIO_LINES: Readonly<Record<PrologueRadioId, PrologueRadioLine>> = {
  pro_flak: {
    id: 'pro_flak',
    speaker: CAST.leader.name,
    text: perimeterCaption.join(' '),
    captionPages: perimeterCaption,
    durationSec: 3.903,
  },
  pro_wing_flak: {
    id: 'pro_wing_flak',
    speaker: CAST.wing2.name,
    text: 'Visual na bateria! Entrando pela direita, líder!',
    durationSec: 4.182,
  },
  pro_hit_blind: {
    id: 'pro_hit_blind',
    speaker: CAST.leader.name,
    text: 'Impacto direto!',
    durationSec: SPRINT2_RADIO_DURATIONS.pro_hit_blind,
    priority: true,
  },
};

export const PROLOGUE_BANNERS: Readonly<Record<ProloguePhase, { title: string; text: string }>> = {
  APPROACH: { title: 'PRÓLOGO', text: 'Siga a estrada até o pátio' },
  SUPPRESS_FLAK: { title: 'OBJETIVO', text: 'Canhões' },
  DISABLE_SUPPORT: { title: 'OBJETIVO', text: 'Caminhões' },
  HANGAR_ATTACK: { title: 'OBJETIVO', text: 'Bombardeie o depósito do meio' },
  BLAST: { title: 'IMPACTO', text: 'Depósito neutralizado' },
  FLASHBACK_LIFE: { title: 'A VIDA NUM INSTANTE', text: '' },
  DONE: { title: 'SUFFOLK FIELD', text: 'Treinamento' },
};
