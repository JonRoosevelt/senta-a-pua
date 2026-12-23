export type MissionState =
  | 'TAKEOFF'
  | 'FORM_UP'
  | 'NAVIGATE'
  | 'TARGET_RUN'
  | 'TARGET_RUN_ANALYSIS'
  | 'TARGET_IDENTIFIED'
  | 'ATTACK_TARGET'
  | 'EGRESS'
  | 'RETURN_TO_BASE'
  | 'DEBRIEFING'
  | 'SUPPRESS_DEFENSES'
  | 'GERMAN_RESPONSE'
  | 'PROLOGUE_APPROACH'
  | 'PROLOGUE_SUPPRESS_FLAK'
  | 'PROLOGUE_DISABLE_SUPPORT'
  | 'PROLOGUE_HANGAR_ATTACK'
  | 'PROLOGUE_BLAST'
  | 'FLASHBACK_LIFE'
  | 'SUFFOLK_BRIEFING'
  | 'SUFFOLK_TAKEOFF'
  | 'SUFFOLK_WAYPOINTS'
  | 'SUFFOLK_GUNNERY'
  | 'SUFFOLK_DIVE_BOMB'
  | 'SUFFOLK_CLEARANCE'
  | 'SUFFOLK_DEBRIEF'
  | 'PIAVE_BRIEFING'
  | 'SEGUNDA_APPROACH'
  | 'SEGUNDA_RETRY'
  | 'SEGUNDA_TAKEOFF'
  | 'SEGUNDA_FINAL'
  | 'SUFFOLK_FINAL';

export type CheckpointId =
  | 'takeoff'
  | 'form_up'
  | 'navigate'
  | 'target_run'
  | 'target_identified'
  | 'attack_target'
  | 'egress'
  | 'return_to_base'
  | 'prologue_approach'
  | 'suffolk_briefing'
  | 'suffolk_takeoff'
  | 'piave_briefing'
  | 'segunda_approach'
  | 'segunda_retry'
  | 'segunda_debrief'
  | 'segunda_takeoff'
  | 'segunda_final';

export const STATE_LABELS: Record<MissionState, string> = {
  TAKEOFF: 'Decolagem',
  FORM_UP: 'Formação',
  NAVIGATE: 'Navegação',
  TARGET_RUN: 'Corrida ao Alvo',
  TARGET_RUN_ANALYSIS: 'Análise da Corrida',
  TARGET_IDENTIFIED: 'Alvo Identificado',
  ATTACK_TARGET: 'Ataque ao Alvo',
  EGRESS: 'Romper Contato',
  RETURN_TO_BASE: 'Retorno à Base',
  DEBRIEFING: 'Debriefing',
  SUPPRESS_DEFENSES: 'Supressão das Defesas',
  GERMAN_RESPONSE: 'Reação Alemã',
  PROLOGUE_APPROACH: 'Aproximação',
  PROLOGUE_SUPPRESS_FLAK: 'Silenciar Flak',
  PROLOGUE_DISABLE_SUPPORT: 'Desativar Apoio',
  PROLOGUE_HANGAR_ATTACK: 'Ataque ao Depósito',
  PROLOGUE_BLAST: 'Explosão',
  FLASHBACK_LIFE: 'A Vida Num Instante',
  SUFFOLK_BRIEFING: 'Briefing Suffolk',
  SUFFOLK_TAKEOFF: 'Decolagem Suffolk',
  SUFFOLK_WAYPOINTS: 'Portões Costeiros',
  SUFFOLK_GUNNERY: 'Faixa de Tiro',
  SUFFOLK_DIVE_BOMB: 'Bombardeio',
  SUFFOLK_CLEARANCE: 'Portão de Liberação',
  SUFFOLK_DEBRIEF: 'Debriefing Suffolk',
  PIAVE_BRIEFING: 'Briefing Piave',
  SEGUNDA_APPROACH: 'Reconhecimento',
  SEGUNDA_RETRY: 'Reconhecimento a oeste',
  SEGUNDA_TAKEOFF: 'Decolagem de Pisa',
  SEGUNDA_FINAL: 'Pouso em Pisa',
  SUFFOLK_FINAL: 'Pouso em Suffolk',
};

// Save v1 stores the Godot enum index. Original 0..9 keep their v1 numbering so old
// saves and the Godot oracle stay valid; Phase 2 states are appended.
export const MISSION_STATE_ORDER: ReadonlyArray<MissionState> = [
  'TAKEOFF',
  'FORM_UP',
  'NAVIGATE',
  'TARGET_RUN',
  'TARGET_RUN_ANALYSIS',
  'TARGET_IDENTIFIED',
  'ATTACK_TARGET',
  'EGRESS',
  'RETURN_TO_BASE',
  'DEBRIEFING',
  'SUPPRESS_DEFENSES',
  'GERMAN_RESPONSE',
  'PROLOGUE_APPROACH',
  'PROLOGUE_SUPPRESS_FLAK',
  'PROLOGUE_DISABLE_SUPPORT',
  'PROLOGUE_HANGAR_ATTACK',
  'PROLOGUE_BLAST',
  'FLASHBACK_LIFE',
  'SUFFOLK_BRIEFING',
  'SUFFOLK_TAKEOFF',
  'SUFFOLK_WAYPOINTS',
  'SUFFOLK_GUNNERY',
  'SUFFOLK_DIVE_BOMB',
  'SUFFOLK_CLEARANCE',
  'SUFFOLK_DEBRIEF',
  'PIAVE_BRIEFING',
  'SEGUNDA_APPROACH',
  'SEGUNDA_RETRY',
  'SEGUNDA_TAKEOFF',
  'SEGUNDA_FINAL',
  'SUFFOLK_FINAL',
];

const STATE_INDEX: Record<MissionState, number> = MISSION_STATE_ORDER.reduce(
  (acc, key, index) => {
    acc[key] = index;
    return acc;
  },
  {} as Record<MissionState, number>,
);

export function stateIndex(state: MissionState): number {
  return STATE_INDEX[state];
}

export function stateFromIndex(index: number): MissionState | null {
  if (!Number.isInteger(index) || index < 0 || index >= MISSION_STATE_ORDER.length) return null;
  return MISSION_STATE_ORDER[index] ?? null;
}

export function isMissionState(value: unknown): value is MissionState {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATE_LABELS, value);
}

export function getStateLabel(state: string): string {
  return (STATE_LABELS as Record<string, string>)[state] ?? 'Desconhecido';
}
