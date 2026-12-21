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
  rearmDistance: 520,
  rearmDelaySec: 2,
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
  truckHitRadius: 5.5,
  truckHealth: 16,
  respawnDelaySec: 1.5,
  wingFlakDelaySec: 1.8,
  blastDurationSec: 2.15,
  oilCanopyHitDelaySec: 0.12,
  bannerDefaultSec: 3.6,
  // Flashback is a pure cutscene handoff: leaving it (natural end or skip) lands on Suffolk briefing.
  flashbackDestination: 'suffolk',
} as const;

export type PrologueRadioId =
  | 'pro_contact'
  | 'pro_flak'
  | 'pro_wing_flak'
  | 'pro_trucks'
  | 'pro_hangar_attack'
  | 'pro_hit_blind';

export type PrologueRadioSpeaker = 'Controle' | 'Líder' | 'Ala 2';

export interface PrologueRadioLine {
  id: PrologueRadioId;
  speaker: PrologueRadioSpeaker;
  text: string;
  durationSec: number;
  priority?: boolean;
}

// Lines and durations match the recorded Sprint 2 radio MP3s (ship/MANIFEST.json).
export const PROLOGUE_RADIO_LINES: Readonly<Record<PrologueRadioId, PrologueRadioLine>> = {
  pro_contact: {
    id: 'pro_contact',
    speaker: 'Controle',
    text: 'Amarelo, Controle. Frente de Pádua confirmada. Depósitos de Suzzara à frente.',
    durationSec: 5.418,
  },
  pro_flak: {
    id: 'pro_flak',
    speaker: 'Líder',
    text: 'Atenção, ala! Antiaérea no perímetro. Vamos abrir caminho!',
    durationSec: 3.903,
  },
  pro_wing_flak: {
    id: 'pro_wing_flak',
    speaker: 'Ala 2',
    text: 'Visual na bateria! Entrando pela direita, líder!',
    durationSec: 4.182,
  },
  pro_trucks: {
    id: 'pro_trucks',
    speaker: 'Controle',
    text: 'Baterias silenciadas! Eliminem os caminhões no pátio para liberar o ataque ao hangar.',
    durationSec: 5.696,
  },
  pro_hangar_attack: {
    id: 'pro_hangar_attack',
    speaker: 'Líder',
    text: 'Pátio limpo! Hangar principal à vista. Mergulhando para soltar as bombas!',
    durationSec: 4.693,
  },
  pro_hit_blind: {
    id: 'pro_hit_blind',
    speaker: 'Líder',
    text: 'Impacto direto! Explosão secundária, fumaça e óleo cobriram o canopy! Perdi a visão, pensei ter chegado minha hora!',
    durationSec: 7.445,
    priority: true,
  },
};

export const PROLOGUE_BANNERS: Readonly<Record<ProloguePhase, { title: string; text: string }>> = {
  APPROACH: { title: 'PRÓLOGO', text: 'Aproximação ao depósito de Suzzara' },
  SUPPRESS_FLAK: { title: 'OBJETIVO', text: 'Silencie a Flak e varie o rumo' },
  DISABLE_SUPPORT: { title: 'OBJETIVO', text: 'Desative os caminhões de apoio (0/2)' },
  HANGAR_ATTACK: { title: 'OBJETIVO', text: 'Alinhe o impacto com o hangar' },
  BLAST: { title: 'IMPACTO', text: 'Depósito neutralizado' },
  FLASHBACK_LIFE: { title: 'A VIDA NUM INSTANTE', text: '' },
  DONE: { title: 'SUFFOLK FIELD', text: 'Treinamento' },
};
