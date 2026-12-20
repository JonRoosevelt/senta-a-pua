import type { FlightInput } from '../core/input.ts';
import type { Rng } from '../core/rng.ts';
import type { GameState } from '../core/state.ts';
import { BOMB_CONFIG, ENEMY_CONFIG, WEAPONS_CONFIG } from './config.ts';
import { activateFighter, stepEnemyFighter } from './enemyFighter.ts';
import {
  applyBombAssist,
  getAimCandidates,
  startTrucks,
  stepBombsAndBlasts,
  stepEnemyBullets,
  stepExplosions,
  stepFlak,
  stepPlayerBullets,
  stepTrain,
  stepTrucks,
  type CombatState,
} from './targets.ts';
import {
  defaultConvergencePoint,
  findAimAssistTarget,
  spawnBomb,
  spawnPlayerVolley,
  type AimCandidate,
} from './weapons.ts';

export interface CombatCallbacks {
  onPlayerDamage: (amount: number) => void;
}

export function stepCombat(
  state: GameState,
  combat: CombatState,
  input: FlightInput,
  dt: number,
  rng: Rng,
  groundY: number,
  callbacks: CombatCallbacks,
  touchAssist = false,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const player = state.player;
  const wcfg = WEAPONS_CONFIG;

  combat.timeSec += dt;
  if (combat.hitMarkerSec > 0) combat.hitMarkerSec = Math.max(0, combat.hitMarkerSec - dt);
  if (combat.shakeIntensity > 0) {
    combat.shakeIntensity = Math.max(0, combat.shakeIntensity - BOMB_CONFIG.shakeDecayPerSec * dt);
  }

  stepTrain(combat, dt);
  if (combat.strikeStarted && !combat.trucksStarted) startTrucks(combat, groundHeightAt);
  stepTrucks(combat, dt, groundHeightAt);

  if (combat.attackStarted) {
    combat.attackElapsedSec += dt;
    if (!combat.fighter.active && combat.attackElapsedSec >= ENEMY_CONFIG.spawnDelaySec) {
      activateFighter(combat, player.pos);
    }
  }

  if (combat.fireCooldownSec > 0) {
    combat.fireCooldownSec = Math.max(0, combat.fireCooldownSec - dt);
  }

  const canFire = !player.isDead && !player.isOnGround;
  if (canFire) {
    const candidates: AimCandidate[] = getAimCandidates(combat, player.pos, []);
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
    }
  } else {
    combat.lockedTargetId = '';
    combat.lockedTargetPos = null;
  }
  combat.prevFire = input.fire;

  if (input.bomb && !combat.prevBomb && canFire && combat.bombsRemaining > 0) {
    const bomb = spawnBomb(combat.bombs, player);
    if (touchAssist) applyBombAssist(combat, bomb, groundHeightAt);
    combat.bombsRemaining -= 1;
    combat.stats.bombsDropped += 1;
  }
  combat.prevBomb = input.bomb;

  stepPlayerBullets(combat, dt, groundY, groundHeightAt);
  stepEnemyBullets(
    combat,
    dt,
    groundY,
    player.pos,
    !player.isDead,
    (amount) => {
      callbacks.onPlayerDamage(amount);
    },
    groundHeightAt,
  );
  stepBombsAndBlasts(combat, dt, groundY, player.pos, groundHeightAt);
  stepFlak(
    combat,
    player,
    dt,
    rng,
    groundY,
    (amount) => {
      callbacks.onPlayerDamage(amount);
    },
    groundHeightAt,
  );
  stepEnemyFighter(combat, player.isDead ? null : player.pos, dt, groundY, groundHeightAt);
  stepExplosions(combat, dt);
}
