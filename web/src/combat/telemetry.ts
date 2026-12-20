import type { PlayerState } from '../core/state.ts';
import type { CombatState } from './targets.ts';

export interface CombatTelemetry {
  roundsFired: number;
  roundsHit: number;
  roundsHitPct: number;
  bombsDropped: number;
  bombsHit: number;
  bombsHitPct: number;
  minIntegrityPct: number;
  damageTakenPct: number;
}

function ratioPct(part: number, whole: number): number {
  if (!(whole > 0)) return 0;
  const clamped = Math.max(0, Math.min(1, part / whole));
  return Math.round(clamped * 1000) / 10;
}

export function getCombatTelemetry(combat: CombatState, player: PlayerState): CombatTelemetry {
  const stats = combat.stats;
  const maxHealth = Math.max(1, player.maxHealth);
  const liveIntegrityPct = Math.round(Math.max(0, Math.min(1, player.health / maxHealth)) * 100);
  const minIntegrityPct = Math.max(0, Math.min(liveIntegrityPct, Math.round(stats.minIntegrityPct)));
  return {
    roundsFired: stats.roundsFired,
    roundsHit: stats.roundsHit,
    roundsHitPct: ratioPct(stats.roundsHit, stats.roundsFired),
    bombsDropped: stats.bombsDropped,
    bombsHit: stats.bombsHit,
    bombsHitPct: ratioPct(stats.bombsHit, stats.bombsDropped),
    minIntegrityPct,
    damageTakenPct: Math.max(0, 100 - minIntegrityPct),
  };
}
