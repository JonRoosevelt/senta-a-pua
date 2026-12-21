import { BOMB_CONFIG, EXPLOSION_VISUALS, WEAPONS_CONFIG } from '../combat/config.ts';
import type { ExplosionKind } from '../combat/targets.ts';
import {
  advanceBullets,
  blastDamageAt,
  createBombPool,
  createBulletPool,
  defaultConvergencePoint,
  findAimAssistTarget,
  resetBombPool,
  resetBulletPool,
  spawnBomb,
  spawnPlayerVolley,
  stepBombs,
  type AimCandidate,
  type BombPool,
  type BulletPool,
} from '../combat/weapons.ts';
import { distVec3, segmentSphereHit } from '../core/math.ts';
import type { Rng } from '../core/rng.ts';
import type { GameState, PlayerState, Vec3 } from '../core/state.ts';
import { PROLOGUE_LAYOUT as LAYOUT, samplePrologueHeight } from '../world/theatreHeights.ts';
import { PROLOGUE_CONFIG, type ProloguePhase } from './prologueConfig.ts';

export interface PrologueFlakNode {
  id: string;
  pos: Vec3;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
  fireTimer: number;
  shotsFired: number;
  pendingBurst: { pos: Vec3; atSec: number } | null;
}

export interface PrologueTruckNode {
  id: string;
  pos: Vec3;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
}

export interface PrologueHangarNode {
  id: string;
  pos: Vec3;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
}

export interface PrologueExplosion {
  id: number;
  kind: ExplosionKind;
  pos: Vec3;
  ageSec: number;
  durationSec: number;
}

export type PrologueCombatEvent =
  | { type: 'volley' }
  | { type: 'bomb_drop' }
  | { type: 'flak_shot'; pos: Vec3; distance: number }
  | { type: 'explosion'; kind: ExplosionKind; pos: Vec3; distance: number; source: 'player' | 'flak' | 'bomb' }
  | { type: 'target_destroyed'; id: string };

export interface PrologueCombatStats {
  volleysFired: number;
  roundsFired: number;
  roundsHit: number;
  bombsDropped: number;
  bombsHit: number;
  flakShotsFired: number;
}

export interface PrologueCombatState {
  flaks: PrologueFlakNode[];
  trucks: PrologueTruckNode[];
  hangar: PrologueHangarNode;
  playerBullets: BulletPool;
  bombs: BombPool;
  bombsRemaining: number;
  fireCooldownSec: number;
  prevBomb: boolean;
  bombTouchAssist: boolean;
  rearmTimerSec: number;
  notice: { text: string; untilSec: number } | null;
  lockedTargetId: string;
  lockedTargetPos: Vec3 | null;
  hitMarkerSec: number;
  explosions: PrologueExplosion[];
  events: PrologueCombatEvent[];
  nextEventId: number;
  timeSec: number;
  stats: PrologueCombatStats;
}

function createFlaks(): PrologueFlakNode[] {
  return LAYOUT.flakPositions.map((def, index) => ({
    id: def.id,
    pos: { x: def.x, y: 0, z: def.z },
    health: PROLOGUE_CONFIG.flakHealth,
    maxHealth: PROLOGUE_CONFIG.flakHealth,
    destroyed: false,
    destroyedAtSec: 0,
    fireTimer: PROLOGUE_CONFIG.flakFirstShotDelaySec + index * 0.8,
    shotsFired: 0,
    pendingBurst: null,
  }));
}

function createTrucks(): PrologueTruckNode[] {
  return LAYOUT.truckPositions.map((def) => ({
    id: def.id,
    pos: { x: def.x, y: 0, z: def.z },
    health: PROLOGUE_CONFIG.truckHealth,
    maxHealth: PROLOGUE_CONFIG.truckHealth,
    destroyed: false,
    destroyedAtSec: 0,
  }));
}

function createHangar(): PrologueHangarNode {
  return {
    id: PROLOGUE_CONFIG.hangarId,
    pos: { x: LAYOUT.munitionsHangarPos.x, y: 0, z: LAYOUT.munitionsHangarPos.z },
    health: PROLOGUE_CONFIG.hangarHealth,
    maxHealth: PROLOGUE_CONFIG.hangarHealth,
    destroyed: false,
    destroyedAtSec: 0,
  };
}

export function createPrologueCombatState(): PrologueCombatState {
  return {
    flaks: createFlaks(),
    trucks: createTrucks(),
    hangar: createHangar(),
    playerBullets: createBulletPool(WEAPONS_CONFIG.bulletPoolSize),
    bombs: createBombPool(BOMB_CONFIG.poolSize),
    bombsRemaining: BOMB_CONFIG.count,
    fireCooldownSec: 0,
    prevBomb: false,
    bombTouchAssist: false,
    rearmTimerSec: 0,
    notice: null,
    lockedTargetId: '',
    lockedTargetPos: null,
    hitMarkerSec: 0,
    explosions: [],
    events: [],
    nextEventId: 1,
    timeSec: 0,
    stats: {
      volleysFired: 0,
      roundsFired: 0,
      roundsHit: 0,
      bombsDropped: 0,
      bombsHit: 0,
      flakShotsFired: 0,
    },
  };
}

export function resetPrologueCombatState(combat: PrologueCombatState): void {
  combat.flaks = createFlaks();
  combat.trucks = createTrucks();
  combat.hangar = createHangar();
  clearPrologueProjectiles(combat);
  combat.bombsRemaining = BOMB_CONFIG.count;
  combat.rearmTimerSec = 0;
  combat.notice = null;
  combat.hitMarkerSec = 0;
  combat.explosions = [];
  combat.events = [];
  combat.timeSec = 0;
  combat.stats = {
    volleysFired: 0,
    roundsFired: 0,
    roundsHit: 0,
    bombsDropped: 0,
    bombsHit: 0,
    flakShotsFired: 0,
  };
}

export function clearPrologueProjectiles(combat: PrologueCombatState): void {
  resetBulletPool(combat.playerBullets);
  resetBombPool(combat.bombs);
  combat.fireCooldownSec = 0;
  combat.prevBomb = false;
  combat.bombTouchAssist = false;
  combat.lockedTargetId = '';
  combat.lockedTargetPos = null;
}

export function prologueGroundHeight(x: number, z: number): number {
  return Math.max(0, samplePrologueHeight(x, z));
}

export function flakCenter(flak: PrologueFlakNode): Vec3 {
  return { x: flak.pos.x, y: flak.pos.y + PROLOGUE_CONFIG.flakHitOffsetY, z: flak.pos.z };
}

export function truckCenter(truck: PrologueTruckNode): Vec3 {
  return { x: truck.pos.x, y: truck.pos.y + PROLOGUE_CONFIG.truckHitOffsetY, z: truck.pos.z };
}

export function hangarCenter(hangar: PrologueHangarNode): Vec3 {
  return { x: hangar.pos.x, y: hangar.pos.y + PROLOGUE_CONFIG.hangarHitOffsetY, z: hangar.pos.z };
}

export function countPrologueFlaksDestroyed(combat: PrologueCombatState): number {
  let n = 0;
  for (const f of combat.flaks) if (f.destroyed) n += 1;
  return n;
}

export function countPrologueTrucksDestroyed(combat: PrologueCombatState): number {
  let n = 0;
  for (const t of combat.trucks) if (t.destroyed) n += 1;
  return n;
}

export function getPrologueAimCandidates(combat: PrologueCombatState): AimCandidate[] {
  const out: AimCandidate[] = [];
  for (const flak of combat.flaks) {
    if (!flak.destroyed) out.push({ id: `flak:${flak.id}`, pos: flakCenter(flak) });
  }
  for (const truck of combat.trucks) {
    if (!truck.destroyed) out.push({ id: `truck:${truck.id}`, pos: truckCenter(truck) });
  }
  return out;
}

function pushPrologueExplosion(
  combat: PrologueCombatState,
  kind: ExplosionKind,
  pos: Vec3,
  source: 'player' | 'flak' | 'bomb',
  playerPos?: Vec3,
): void {
  const vis = EXPLOSION_VISUALS[kind] ?? EXPLOSION_VISUALS.bomb!;
  const id = combat.nextEventId;
  combat.nextEventId += 1;
  combat.explosions.push({ id, kind, pos: { x: pos.x, y: pos.y, z: pos.z }, ageSec: 0, durationSec: vis.durationSec });
  if (combat.explosions.length > 32) combat.explosions.shift();
  const distance = playerPos ? distVec3(playerPos, pos) : 0;
  combat.events.push({ type: 'explosion', kind, pos: { x: pos.x, y: pos.y, z: pos.z }, distance, source });
}

export function damagePrologueFlak(
  combat: PrologueCombatState,
  flak: PrologueFlakNode,
  amount: number,
  playerPos?: Vec3,
): boolean {
  if (flak.destroyed || !(amount > 0)) return false;
  flak.health = Math.max(0, flak.health - amount);
  if (flak.health > 0) return false;
  flak.destroyed = true;
  flak.destroyedAtSec = combat.timeSec;
  pushPrologueExplosion(combat, 'flak_hit', flakCenter(flak), 'bomb', playerPos);
  combat.events.push({ type: 'target_destroyed', id: flak.id });
  return true;
}

export function damagePrologueTruck(
  combat: PrologueCombatState,
  truck: PrologueTruckNode,
  amount: number,
  playerPos?: Vec3,
): boolean {
  if (truck.destroyed || !(amount > 0)) return false;
  truck.health = Math.max(0, truck.health - amount);
  if (truck.health > 0) return false;
  truck.destroyed = true;
  truck.destroyedAtSec = combat.timeSec;
  pushPrologueExplosion(combat, 'truck', truckCenter(truck), 'bomb', playerPos);
  combat.events.push({ type: 'target_destroyed', id: truck.id });
  return true;
}

export function damagePrologueHangar(
  combat: PrologueCombatState,
  amount: number,
  playerPos?: Vec3,
): boolean {
  const hangar = combat.hangar;
  if (hangar.destroyed || !(amount > 0)) return false;
  hangar.health = Math.max(0, hangar.health - amount);
  if (hangar.health > 0) return false;
  hangar.destroyed = true;
  hangar.destroyedAtSec = combat.timeSec;
  pushPrologueExplosion(combat, 'pillar', hangarCenter(hangar), 'bomb', playerPos);
  combat.events.push({ type: 'target_destroyed', id: hangar.id });
  return true;
}

function applyPrologueBlast(
  combat: PrologueCombatState,
  center: Vec3,
  playerPos?: Vec3,
): boolean {
  const cfg = BOMB_CONFIG;
  let hit = false;
  for (const flak of combat.flaks) {
    if (flak.destroyed) continue;
    const dmg = blastDamageAt(distVec3(center, flakCenter(flak)), cfg.blastRadius, cfg.maxDamage, cfg.minDamageRatio);
    if (dmg > 0 && damagePrologueFlak(combat, flak, dmg, playerPos)) hit = true;
    else if (dmg > 0) hit = true;
  }
  for (const truck of combat.trucks) {
    if (truck.destroyed) continue;
    const dmg = blastDamageAt(distVec3(center, truckCenter(truck)), cfg.blastRadius, cfg.maxDamage, cfg.minDamageRatio);
    if (dmg > 0) {
      damagePrologueTruck(combat, truck, dmg, playerPos);
      hit = true;
    }
  }
  return hit;
}

export function prologueHangarImpactQualifies(impact: Vec3, hangar: PrologueHangarNode, touchAssist: boolean): boolean {
  const radius = touchAssist ? PROLOGUE_CONFIG.hangarTouchBombRadius : PROLOGUE_CONFIG.hangarBombRadius;
  return Math.hypot(impact.x - hangar.pos.x, impact.z - hangar.pos.z) <= radius;
}

function showStrikeNotice(combat: PrologueCombatState, text: string): void {
  combat.notice = { text, untilSec: combat.timeSec + 3 };
}

function detonatePrologueBomb(
  combat: PrologueCombatState,
  pos: Vec3,
  velocity: Vec3,
  playerPos: Vec3,
  touchAssist: boolean,
): void {
  pushPrologueExplosion(combat, 'bomb', pos, 'bomb', playerPos);
  const collateralHit = applyPrologueBlast(combat, pos, playerPos);
  if (prologueHangarImpactQualifies(pos, combat.hangar, touchAssist)) {
    damagePrologueHangar(combat, combat.hangar.health, playerPos);
    combat.stats.bombsHit += 1;
    return;
  }
  if (collateralHit) combat.stats.bombsHit += 1;
  const dx = pos.x - combat.hangar.pos.x;
  const dz = pos.z - combat.hangar.pos.z;
  const along = dx * velocity.x + dz * velocity.z;
  const across = dx * velocity.z - dz * velocity.x;
  if (Math.abs(across) >= Math.abs(along)) showStrikeNotice(combat, 'FORA DO EIXO · REALINHE');
  else if (along < 0) showStrikeNotice(combat, 'CURTA · SOLTE MAIS TARDE');
  else showStrikeNotice(combat, 'LONGA · SOLTE MAIS CEDO');
}

export interface PrologueCombatCallbacks {
  onPlayerDamage: (amount: number) => void;
}

export function stepPrologueCombat(
  state: GameState,
  combat: PrologueCombatState,
  input: { fire: boolean; bomb: boolean },
  dt: number,
  rng: Rng,
  callbacks: PrologueCombatCallbacks,
  touchAssist = false,
  phase: ProloguePhase = 'SUPPRESS_FLAK',
): void {
  const player = state.player;
  const wcfg = WEAPONS_CONFIG;
  combat.timeSec += dt;
  if (combat.hitMarkerSec > 0) combat.hitMarkerSec = Math.max(0, combat.hitMarkerSec - dt);
  if (combat.fireCooldownSec > 0) combat.fireCooldownSec = Math.max(0, combat.fireCooldownSec - dt);

  const canFire = !player.isDead && !player.isOnGround;
  if (canFire) {
    const candidates = phase === 'HANGAR_ATTACK' ? [] : getPrologueAimCandidates(combat);
    const lock = touchAssist
      ? findAimAssistTarget(player, candidates, wcfg.touchAimAssistMaxDist, wcfg.touchAimAssistDeg)
      : findAimAssistTarget(player, candidates);
    combat.lockedTargetId = lock ? lock.id : '';
    combat.lockedTargetPos = lock ? lock.pos : null;

    if (input.fire && combat.fireCooldownSec <= 0 && player.ammo >= wcfg.roundsPerVolley) {
      const aimPoint = lock ? lock.pos : defaultConvergencePoint(player);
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
  }

  if (input.bomb && !combat.prevBomb && canFire) {
    if (phase !== 'HANGAR_ATTACK') {
      showStrikeNotice(combat, 'GUARDE AS BOMBAS PARA O HANGAR');
    } else if (combat.bombs.items.some((bomb) => bomb.active)) {
      showStrikeNotice(combat, 'AGUARDE O IMPACTO');
    } else if (combat.bombsRemaining === 0) {
      showStrikeNotice(combat, 'SEM BOMBAS · AFASTE-SE');
    } else if (player.altitudeAgl < PROLOGUE_CONFIG.minBombReleaseAgl) {
      showStrikeNotice(combat, `SUBA A ${PROLOGUE_CONFIG.minBombReleaseAgl} M DO SOLO`);
    } else {
      spawnBomb(combat.bombs, player);
      combat.bombTouchAssist = touchAssist;
      combat.notice = null;
      combat.bombsRemaining -= 1;
      combat.stats.bombsDropped += 1;
      combat.events.push({ type: 'bomb_drop' });
    }
  }
  combat.prevBomb = input.bomb;

  stepPrologueBullets(combat, dt, player.pos);
  if (phase === 'HANGAR_ATTACK') stepPrologueBombs(combat, dt, player.pos);
  if (!combat.hangar.destroyed) {
    if (canFire) stepPrologueRearm(combat, player, dt, phase);
    stepPrologueFlak(combat, player, dt, rng, callbacks);
  }
  stepPrologueExplosions(combat, dt);
}

function stepPrologueBullets(combat: PrologueCombatState, dt: number, playerPos: Vec3): void {
  const cfg = WEAPONS_CONFIG;
  const pad = cfg.bulletRadius;
  let hits = 0;
  advanceBullets(
    combat.playerBullets,
    dt,
    0,
    (b, p0, p1) => {
      let bestT = 2;
      let kind = 0;
      let index = -1;
      for (let i = 0; i < combat.flaks.length; i += 1) {
        const flak = combat.flaks[i]!;
        if (flak.destroyed) continue;
        const h = segmentSphereHit(p0, p1, flakCenter(flak), PROLOGUE_CONFIG.flakHitRadius + pad);
        if (h.hit && h.t < bestT) {
          bestT = h.t;
          kind = 1;
          index = i;
        }
      }
      for (let i = 0; i < combat.trucks.length; i += 1) {
        const truck = combat.trucks[i]!;
        if (truck.destroyed) continue;
        const h = segmentSphereHit(p0, p1, truckCenter(truck), PROLOGUE_CONFIG.truckHitRadius + pad);
        if (h.hit && h.t < bestT) {
          bestT = h.t;
          kind = 2;
          index = i;
        }
      }
      if (kind === 0) return false;
      hits += 1;
      if (kind === 1) damagePrologueFlak(combat, combat.flaks[index]!, b.damage, playerPos);
      else damagePrologueTruck(combat, combat.trucks[index]!, b.damage, playerPos);
      return true;
    },
    prologueGroundHeight,
  );
  if (hits > 0) {
    combat.stats.roundsHit += hits;
    combat.hitMarkerSec = cfg.hitMarkerSec;
  }
}

function stepPrologueBombs(combat: PrologueCombatState, dt: number, playerPos: Vec3): void {
  stepBombs(
    combat.bombs,
    dt,
    0,
    (bomb, p0, p1) => {
      if (combat.hangar.destroyed) return true;
      const floor = prologueGroundHeight(p1.x, p1.z);
      if (p1.y > floor) {
        if (bomb.ttl <= 0) showStrikeNotice(combat, 'SEM IMPACTO · FAÇA OUTRA PASSAGEM');
        return false;
      }
      const t = p0.y > p1.y ? Math.max(0, Math.min(1, (p0.y - floor) / (p0.y - p1.y))) : 1;
      const impact: Vec3 = {
        x: p0.x + (p1.x - p0.x) * t,
        y: floor,
        z: p0.z + (p1.z - p0.z) * t,
      };
      detonatePrologueBomb(combat, impact, bomb.vel, playerPos, combat.bombTouchAssist);
      return true;
    },
    prologueGroundHeight,
  );
}

function stepPrologueRearm(combat: PrologueCombatState, player: PlayerState, dt: number, phase: ProloguePhase): void {
  const needsBomb = phase === 'HANGAR_ATTACK' && combat.bombsRemaining === 0 &&
    !combat.bombs.items.some((bomb) => bomb.active);
  const needsAmmo = (phase === 'SUPPRESS_FLAK' || phase === 'DISABLE_SUPPORT') &&
    player.ammo < WEAPONS_CONFIG.roundsPerVolley;
  const distance = Math.hypot(player.pos.x - combat.hangar.pos.x, player.pos.z - combat.hangar.pos.z);
  if ((!needsBomb && !needsAmmo) || distance < PROLOGUE_CONFIG.rearmDistance) {
    combat.rearmTimerSec = 0;
    return;
  }
  combat.rearmTimerSec += dt;
  if (combat.rearmTimerSec < PROLOGUE_CONFIG.rearmDelaySec) return;
  combat.rearmTimerSec = 0;
  if (needsBomb) combat.bombsRemaining = 1;
  else player.ammo = player.maxAmmo;
  showStrikeNotice(combat, needsBomb ? '1 BOMBA REPOSTA · RETORNE' : 'MUNIÇÃO REPOSTA · RETORNE');
}

function stepPrologueFlak(
  combat: PrologueCombatState,
  player: PlayerState,
  dt: number,
  rng: Rng,
  callbacks: PrologueCombatCallbacks,
): void {
  const cfg = PROLOGUE_CONFIG;
  const playerPos = player.pos;
  for (const flak of combat.flaks) {
    if (player.isDead) return;
    const burst = flak.pendingBurst;
    if (burst && combat.timeSec >= burst.atSec) {
      flak.pendingBurst = null;
      pushPrologueExplosion(combat, 'flak', burst.pos, 'flak', playerPos);
      const falloff = 1 - distVec3(playerPos, burst.pos) / cfg.flakBurstRadius;
      if (falloff > 0) callbacks.onPlayerDamage(cfg.flakMaxDamage * falloff);
      if (player.isDead) return;
    }
    if (flak.destroyed) continue;
    flak.fireTimer -= dt;
    if (flak.fireTimer > 0) continue;
    flak.fireTimer = cfg.flakFireIntervalSec + rng.range(-0.5, 0.5);
    const center = flakCenter(flak);
    const distance = distVec3(center, playerPos);
    if (distance > cfg.flakMaxRange) continue;
    flak.shotsFired += 1;
    combat.stats.flakShotsFired += 1;
    combat.events.push({ type: 'flak_shot', pos: center, distance });
    const lead = dt > 0 ? cfg.flakFuseSec / dt : 0;
    const x = playerPos.x + (playerPos.x - player.prevPos.x) * lead;
    const z = playerPos.z + (playerPos.z - player.prevPos.z) * lead;
    const y = playerPos.y + (playerPos.y - player.prevPos.y) * lead;
    flak.pendingBurst = {
      atSec: combat.timeSec + cfg.flakFuseSec,
      pos: { x, y: Math.max(prologueGroundHeight(x, z), y), z },
    };
  }
}

function stepPrologueExplosions(combat: PrologueCombatState, dt: number): void {
  for (const e of combat.explosions) e.ageSec += dt;
  if (combat.explosions.length > 0) {
    combat.explosions = combat.explosions.filter((e) => e.ageSec < e.durationSec);
  }
}
