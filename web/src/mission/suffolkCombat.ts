import { BOMB_CONFIG, WEAPONS_CONFIG } from '../combat/config.ts';
import type { ExplosionKind } from '../combat/targets.ts';
import {
  advanceBullets,
  blastDamageAt,
  createBombPool,
  createBulletPool,
  defaultConvergencePoint,
  selectGunAim,
  resetBombPool,
  resetBulletPool,
  spawnBomb,
  spawnPlayerVolley,
  stepBombs,
  type AimCandidate,
  type GunAim,
  type BombPool,
  type BulletPool,
} from '../combat/weapons.ts';
import { distVec3, segmentSphereHit } from '../core/math.ts';
import type { Rng } from '../core/rng.ts';
import type { GameState, Vec3 } from '../core/state.ts';
import { sampleSuffolkHeight } from '../world/theatreHeights.ts';
import { SUFFOLK_CONFIG } from './suffolkConfig.ts';

export interface SuffolkPanelNode {
  id: string;
  pos: Vec3;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
}

export interface SuffolkBullseyeImpact {
  x: number;
  z: number;
  distance: number;
  withinOuter: boolean;
  withinInner: boolean;
  direct: boolean;
  timeSec: number;
}

export type SuffolkCombatEvent =
  | { type: 'volley' }
  | { type: 'bomb_drop' }
  | { type: 'panel_destroyed'; id: string }
  | { type: 'bullseye_impact'; impact: SuffolkBullseyeImpact }
  | { type: 'explosion'; kind: ExplosionKind; pos: Vec3; distance: number };

export interface SuffolkCombatStats {
  volleysFired: number;
  roundsFired: number;
  roundsHit: number;
  bombsDropped: number;
  bullseyeHits: number;
}

export interface SuffolkCombatState {
  panels: SuffolkPanelNode[];
  playerBullets: BulletPool;
  bombs: BombPool;
  bombsRemaining: number;
  fireCooldownSec: number;
  prevBomb: boolean;
  lockedTargetId: string;
  lockedTargetPos: Vec3 | null;
  gunAim: GunAim | null;
  hitMarkerSec: number;
  lastBullseyeImpact: SuffolkBullseyeImpact | null;
  events: SuffolkCombatEvent[];
  nextEventId: number;
  timeSec: number;
  stats: SuffolkCombatStats;
}

function createPanels(): SuffolkPanelNode[] {
  return SUFFOLK_CONFIG.gunneryTargets.map((t) => ({
    id: t.id,
    pos: { x: t.x, y: t.y, z: t.z },
    health: SUFFOLK_CONFIG.gunneryPanelHealth,
    maxHealth: SUFFOLK_CONFIG.gunneryPanelHealth,
    destroyed: false,
    destroyedAtSec: 0,
  }));
}

export function createSuffolkCombatState(): SuffolkCombatState {
  return {
    panels: createPanels(),
    playerBullets: createBulletPool(WEAPONS_CONFIG.bulletPoolSize),
    bombs: createBombPool(BOMB_CONFIG.poolSize),
    bombsRemaining: BOMB_CONFIG.count,
    fireCooldownSec: 0,
    prevBomb: false,
    lockedTargetId: '',
    lockedTargetPos: null,
    gunAim: null,
    hitMarkerSec: 0,
    lastBullseyeImpact: null,
    events: [],
    nextEventId: 1,
    timeSec: 0,
    stats: { volleysFired: 0, roundsFired: 0, roundsHit: 0, bombsDropped: 0, bullseyeHits: 0 },
  };
}

export function clearSuffolkProjectiles(combat: SuffolkCombatState): void {
  resetBulletPool(combat.playerBullets);
  resetBombPool(combat.bombs);
  combat.fireCooldownSec = 0;
  combat.prevBomb = false;
  combat.lockedTargetId = '';
  combat.lockedTargetPos = null;
  combat.gunAim = null;
}

export function resetSuffolkCombatState(combat: SuffolkCombatState): void {
  combat.panels = createPanels();
  clearSuffolkProjectiles(combat);
  combat.bombsRemaining = BOMB_CONFIG.count;
  combat.hitMarkerSec = 0;
  combat.lastBullseyeImpact = null;
  combat.events = [];
  combat.timeSec = 0;
  combat.stats = { volleysFired: 0, roundsFired: 0, roundsHit: 0, bombsDropped: 0, bullseyeHits: 0 };
}

export function suffolkGroundHeight(x: number, z: number): number {
  return Math.max(0, sampleSuffolkHeight(x, z));
}

export function countSuffolkPanelsDestroyed(combat: SuffolkCombatState): number {
  let n = 0;
  for (const p of combat.panels) if (p.destroyed) n += 1;
  return n;
}

export function getSuffolkAimCandidates(combat: SuffolkCombatState): AimCandidate[] {
  const out: AimCandidate[] = [];
  for (const panel of combat.panels) {
    if (!panel.destroyed) out.push({ id: `panel:${panel.id}`, pos: panel.pos });
  }
  return out;
}

export function damageSuffolkPanel(
  combat: SuffolkCombatState,
  panel: SuffolkPanelNode,
  amount: number,
  playerPos?: Vec3,
): boolean {
  if (panel.destroyed || !(amount > 0)) return false;
  panel.health = Math.max(0, panel.health - amount);
  if (panel.health > 0) return false;
  panel.destroyed = true;
  panel.destroyedAtSec = combat.timeSec;
  const distance = playerPos ? distVec3(playerPos, panel.pos) : 0;
  combat.events.push({ type: 'panel_destroyed', id: panel.id });
  combat.events.push({ type: 'explosion', kind: 'truck', pos: { ...panel.pos }, distance });
  return true;
}

function applySuffolkBlast(combat: SuffolkCombatState, center: Vec3, playerPos?: Vec3): void {
  const cfg = BOMB_CONFIG;
  for (const panel of combat.panels) {
    if (panel.destroyed) continue;
    const dmg = blastDamageAt(distVec3(center, panel.pos), cfg.blastRadius, cfg.maxDamage, cfg.minDamageRatio);
    if (dmg > 0) damageSuffolkPanel(combat, panel, dmg, playerPos);
  }
}

function recordBullseyeImpact(combat: SuffolkCombatState, pos: Vec3, playerPos?: Vec3): void {
  const cfg = SUFFOLK_CONFIG;
  const bx = cfg.bullseye.x;
  const bz = cfg.bullseye.z;
  const distance = Math.hypot(pos.x - bx, pos.z - bz);
  const impact: SuffolkBullseyeImpact = {
    x: pos.x,
    z: pos.z,
    distance,
    withinOuter: distance <= cfg.bullseyeOuterRadius,
    withinInner: distance <= cfg.bullseyeQualifyRadius,
    direct: distance <= cfg.bullseyeDirectRadius,
    timeSec: combat.timeSec,
  };
  combat.lastBullseyeImpact = impact;
  if (impact.withinOuter) combat.stats.bullseyeHits += 1;
  const playerDistance = playerPos ? distVec3(playerPos, pos) : 0;
  combat.events.push({ type: 'explosion', kind: 'truck', pos: { ...pos }, distance: playerDistance });
  combat.events.push({ type: 'bullseye_impact', impact });
  applySuffolkBlast(combat, pos, playerPos);
}

export interface SuffolkCombatCallbacks {
  onPlayerDamage?: (amount: number) => void;
}

export function stepSuffolkCombat(
  state: GameState,
  combat: SuffolkCombatState,
  input: { fire: boolean; bomb: boolean },
  dt: number,
  rng: Rng,
  allowOrdnance = true,
): void {
  const player = state.player;
  const wcfg = WEAPONS_CONFIG;
  combat.timeSec += dt;
  if (combat.hitMarkerSec > 0) combat.hitMarkerSec = Math.max(0, combat.hitMarkerSec - dt);
  if (combat.fireCooldownSec > 0) combat.fireCooldownSec = Math.max(0, combat.fireCooldownSec - dt);

  const canFire = allowOrdnance && !player.isDead && !player.isOnGround;
  if (canFire) {
    const candidates = getSuffolkAimCandidates(combat);
    const aim = selectGunAim(player, candidates, combat.lockedTargetId);
    combat.gunAim = aim;
    combat.lockedTargetId = aim?.aligned ? aim.id : '';
    combat.lockedTargetPos = aim?.aligned ? aim.pos : null;

    if (input.fire && combat.fireCooldownSec <= 0 && player.ammo >= wcfg.roundsPerVolley) {
      const aimPoint = aim?.aligned ? aim.pos : defaultConvergencePoint(player);
      const spawned = spawnPlayerVolley(combat.playerBullets, player, aimPoint, rng);
      player.ammo = Math.max(0, player.ammo - wcfg.roundsPerVolley);
      combat.fireCooldownSec = wcfg.volleyIntervalSec;
      combat.stats.volleysFired += 1;
      combat.stats.roundsFired += spawned;
      combat.events.push({ type: 'volley' });
    }
  } else {
    combat.lockedTargetId = '';
    combat.lockedTargetPos = null;
    combat.gunAim = null;
  }

  if (input.bomb && !combat.prevBomb && canFire && combat.bombsRemaining > 0) {
    spawnBomb(combat.bombs, player);
    combat.bombsRemaining -= 1;
    combat.stats.bombsDropped += 1;
    combat.events.push({ type: 'bomb_drop' });
  }
  combat.prevBomb = input.bomb;

  stepSuffolkBullets(combat, dt, player.pos);
  stepSuffolkBombs(combat, dt, player.pos);
}

function stepSuffolkBullets(combat: SuffolkCombatState, dt: number, playerPos: Vec3): void {
  const cfg = WEAPONS_CONFIG;
  const pad = cfg.bulletRadius;
  const hitRadius = SUFFOLK_CONFIG.gunneryPanelHitRadius + pad;
  let hits = 0;
  advanceBullets(
    combat.playerBullets,
    dt,
    SUFFOLK_CONFIG.groundY,
    (b, p0, p1) => {
      let bestT = 2;
      let index = -1;
      for (let i = 0; i < combat.panels.length; i += 1) {
        const panel = combat.panels[i]!;
        if (panel.destroyed) continue;
        const h = segmentSphereHit(p0, p1, panel.pos, hitRadius);
        if (h.hit && h.t < bestT) {
          bestT = h.t;
          index = i;
        }
      }
      if (index < 0) return false;
      hits += 1;
      damageSuffolkPanel(combat, combat.panels[index]!, b.damage, playerPos);
      return true;
    },
    suffolkGroundHeight,
  );
  if (hits > 0) {
    combat.stats.roundsHit += hits;
    combat.hitMarkerSec = cfg.hitMarkerSec;
  }
}

function stepSuffolkBombs(combat: SuffolkCombatState, dt: number, playerPos: Vec3): void {
  stepBombs(
    combat.bombs,
    dt,
    SUFFOLK_CONFIG.groundY,
    (_b, p0, p1) => {
      const floor = Math.max(SUFFOLK_CONFIG.groundY, suffolkGroundHeight(p1.x, p1.z));
      if (p1.y > floor) return false;
      const t = p0.y > p1.y ? Math.max(0, Math.min(1, (p0.y - floor) / (p0.y - p1.y))) : 1;
      const impact: Vec3 = {
        x: p0.x + (p1.x - p0.x) * t,
        y: floor,
        z: p0.z + (p1.z - p0.z) * t,
      };
      recordBullseyeImpact(combat, impact, playerPos);
      return true;
    },
    suffolkGroundHeight,
  );
  for (const b of combat.bombs.items) {
    if (b.active && b.ttl <= 0) {
      const floor = Math.max(SUFFOLK_CONFIG.groundY, suffolkGroundHeight(b.pos.x, b.pos.z));
      recordBullseyeImpact(combat, { x: b.pos.x, y: floor, z: b.pos.z }, playerPos);
      b.active = false;
    }
  }
}
