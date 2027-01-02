import type { MissionState, Screen } from '../core/state.ts';
import type { MemoryPhase } from '../mission/segundaMemoryFlight.ts';

export type MusicTrack = 'menu-choro' | 'menu' | 'briefing' | 'flight' | 'combat' | 'brazil';

const combat = new Set<MissionState>([
  'PROLOGUE_SUPPRESS_FLAK', 'PROLOGUE_DISABLE_SUPPORT', 'PROLOGUE_HANGAR_ATTACK',
  'SUFFOLK_GUNNERY', 'SUFFOLK_DIVE_BOMB',
  'TARGET_RUN', 'TARGET_RUN_ANALYSIS', 'TARGET_IDENTIFIED', 'SUPPRESS_DEFENSES',
  'ATTACK_TARGET', 'GERMAN_RESPONSE',
]);

export function campaignMusic(screen: Screen, state: MissionState, railAttack: boolean,
  memory?: MemoryPhase): MusicTrack | null {
  if (screen === 'boot' || screen === 'out_of_ordnance') return null;
  if (screen === 'menu') return 'menu-choro';
  if (screen === 'briefing' || screen === 'debrief') return 'briefing';
  if (screen !== 'mission') return 'menu';
  if (memory) {
    if (memory === 'approach' || memory === 'italy' || memory === 'finished' || memory === 'cancelled') return 'flight';
    return 'brazil';
  }
  if (state === 'PROLOGUE_BLAST' || state === 'FLASHBACK_LIFE') return null;
  return railAttack || combat.has(state) ? 'combat' : 'flight';
}
