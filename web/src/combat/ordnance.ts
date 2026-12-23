import { distVec3 } from '../core/math.ts';
import type { PlayerState } from '../core/state.ts';
import { BOMB_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from './config.ts';
import type { CombatState } from './targets.ts';

export interface OrdnanceStatus {
  shortage?: 'guns' | 'hangar' | 'panels' | 'bullseye';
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

export function usableRounds(ammo: number): number {
  return Math.floor(ammo / WEAPONS_CONFIG.roundsPerVolley) * WEAPONS_CONFIG.gunMounts.length;
}

export function requiredHits(targets: { health: number; destroyed: boolean }[], required: number): number {
  const hits = targets.map(t => t.destroyed ? 0 : Math.ceil(t.health / WEAPONS_CONFIG.bulletDamage));
  return hits.sort((a, b) => a - b).slice(0, required).reduce((sum, n) => sum + n, 0);
}

// Invert blastDamageAt. A shared impact must lie inside both damage radii.
function sharedBlastHits(combat: CombatState, best: number, touch: boolean): number {
  const { maxDamage, minDamageRatio, blastRadius, touchHitMargin } = BOMB_CONFIG;
  const radius = (hp: number) => hp <= maxDamage * minDamageRatio
    ? blastRadius + (touch ? touchHitMargin : 0)
    : blastRadius * (1 - hp / maxDamage) / (1 - minDamageRatio);
  const damage = WEAPONS_CONFIG.bulletDamage;
  for (const a of combat.pillars) {
    for (const b of combat.pillars) {
      if (a === b || a.destroyed || b.destroyed) continue;
      const gap = distVec3(a.pos, b.pos);
      for (let hits = 0; hits < best; hits++) {
        const distance = gap - radius(a.health - hits * damage);
        if (distance >= radius(0)) continue;
        const blast = maxDamage * Math.max(minDamageRatio, 1 - (1 - minDamageRatio) * distance / blastRadius);
        best = Math.min(best, hits + Math.max(0, Math.ceil((b.health - blast) / damage)));
      }
    }
  }
  return best;
}

export function inspectOrdnance(combat: CombatState, player: PlayerState, touch = false, includeLive = true): OrdnanceStatus {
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
  const ammoRoundsUsable = usableRounds(ammoRemaining);

  let liveBullets = 0;
  for (const b of combat.playerBullets.items) {
    if (!includeLive || !b.active) continue;
    if (wcfg.bulletDamage > 0) {
      liveBullets += Math.max(0, Math.floor(b.damage / wcfg.bulletDamage));
    }
  }
  const bulletsAvailable = liveBullets + ammoRoundsUsable;

  const bombsRemaining = Math.max(0, Math.floor(combat.bombsRemaining));
  let liveBombs = 0;
  for (const b of combat.bombs.items) {
    if (includeLive && b.active) liveBombs += 1;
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
      if (bombsAvailable === 1 && pillarsNeeded === 2) {
        bulletsNeeded = sharedBlastHits(combat, bulletsNeeded, touch);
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

export function restoreLoadout(value: unknown, player: PlayerState, combat: { bombsRemaining: number },
  targets: { health: number; destroyed: boolean }[], maxHealth: number): void {
  if (!value || typeof value !== 'object') return;
  const { ammo, bombs, health } = value as Record<string, unknown>;
  if (typeof ammo !== 'number' || !Number.isInteger(ammo) || ammo < 0 || ammo > player.maxAmmo ||
      typeof bombs !== 'number' || !Number.isInteger(bombs) || bombs < 0 || bombs > BOMB_CONFIG.count ||
      !Array.isArray(health) || health.length !== targets.length ||
      !health.every(h => Number.isFinite(h) && h >= 0 && h <= maxHealth)) return;
  player.ammo = ammo;
  combat.bombsRemaining = bombs;
  targets.forEach((target, i) => {
    if (target.destroyed) return;
    target.health = health[i];
    target.destroyed = target.health === 0;
  });
}
