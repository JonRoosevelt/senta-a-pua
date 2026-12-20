import type { PlayerState } from '../core/state.ts';
import { BOMB_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from './config.ts';
import type { CombatState } from './targets.ts';

export interface OrdnanceStatus {
  winnable: boolean;
  bridgeDestroyed: boolean;
  totalPillars: number;
  pillarsDestroyed: number;
  intactPillars: number;
  pillarsNeeded: number;
  remainingPillarHealth: number;
  ammoRemaining: number;
  ammoRoundsUsable: number;
  liveBullets: number;
  bulletsAvailable: number;
  bulletsNeeded: number;
  bombsRemaining: number;
  liveBombs: number;
  bombsAvailable: number;
  totalBombs: number;
}

export function hasLivePlayerProjectiles(combat: CombatState): boolean {
  for (const b of combat.playerBullets.items) {
    if (b.active) return true;
  }
  for (const b of combat.bombs.items) {
    if (b.active) return true;
  }
  return false;
}

/**
 * Exact winnability check for the remaining bridge pillars:
 * - Bridge already destroyed (>= bridgeDestroyThreshold pillars down): always winnable (egress/RTB only).
 * - Each bomb puts BOMB_CONFIG.maxDamage (160) on one pillar, which one-shots any intact pillar
 *   (pillarHealth 100), so each remaining or in-flight bomb covers one intact pillar outright.
 * - Remaining gunfire comes in volleys of roundsPerVolley; leftover rounds below a full volley cannot
 *   fire. Each round/bullet deals bulletDamage (3); a pillar with h health needs ceil(h / bulletDamage)
 *   hits. Bombs take the highest-health pillars, bullets take the cheapest remaining ones.
 */
export function inspectOrdnance(combat: CombatState, player: PlayerState): OrdnanceStatus {
  const wcfg = WEAPONS_CONFIG;
  const totalPillars = combat.pillars.length;
  const destroyed = combat.pillars.filter((p) => p.destroyed).length;
  const intactHealths = combat.pillars
    .filter((p) => !p.destroyed)
    .map((p) => Math.max(0, p.health))
    .sort((a, b) => a - b);
  const bridgeDestroyed = destroyed >= TARGETS_CONFIG.bridgeDestroyThreshold;
  const pillarsNeeded = bridgeDestroyed
    ? 0
    : Math.max(0, TARGETS_CONFIG.bridgeDestroyThreshold - destroyed);
  const remainingPillarHealth = intactHealths.reduce((sum, h) => sum + h, 0);

  const ammoRemaining = Math.max(0, Math.floor(player.ammo));
  const usableVolleys = Math.floor(ammoRemaining / wcfg.roundsPerVolley);
  const ammoRoundsUsable = usableVolleys * wcfg.roundsPerVolley;

  let liveBullets = 0;
  for (const b of combat.playerBullets.items) {
    if (!b.active) continue;
    if (wcfg.bulletDamage > 0) {
      liveBullets += Math.max(0, Math.floor(b.damage / wcfg.bulletDamage));
    }
  }
  const bulletsAvailable = liveBullets + ammoRoundsUsable;

  const bombsRemaining = Math.max(0, Math.floor(combat.bombsRemaining));
  let liveBombs = 0;
  for (const b of combat.bombs.items) {
    if (b.active) liveBombs += 1;
  }
  const bombsAvailable = bombsRemaining + liveBombs;

  let bulletsNeeded = 0;
  let winnable: boolean;
  if (bridgeDestroyed || pillarsNeeded <= 0) {
    winnable = true;
  } else if (intactHealths.length < pillarsNeeded) {
    winnable = false;
  } else if (bombsAvailable >= pillarsNeeded) {
    winnable = true;
  } else {
    const viaBullets = pillarsNeeded - bombsAvailable;
    if (wcfg.bulletDamage <= 0) {
      winnable = false;
    } else {
      for (let i = 0; i < viaBullets; i += 1) {
        bulletsNeeded += Math.ceil(intactHealths[i]! / wcfg.bulletDamage);
      }
      winnable = bulletsAvailable >= bulletsNeeded;
    }
  }

  return {
    winnable,
    bridgeDestroyed,
    totalPillars,
    pillarsDestroyed: destroyed,
    intactPillars: intactHealths.length,
    pillarsNeeded,
    remainingPillarHealth,
    ammoRemaining,
    ammoRoundsUsable,
    liveBullets,
    bulletsAvailable,
    bulletsNeeded,
    bombsRemaining,
    liveBombs,
    bombsAvailable,
    totalBombs: BOMB_CONFIG.count,
  };
}

export function isMissionWinnable(combat: CombatState, player: PlayerState): boolean {
  return inspectOrdnance(combat, player).winnable;
}
