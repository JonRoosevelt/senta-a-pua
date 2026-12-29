import type { FlightInput } from '../core/input.ts';
import type { Rng } from '../core/rng.ts';
import type { GameState } from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { BOMB_CONFIG, ENEMY_CONFIG, WEAPONS_CONFIG } from './config.ts';
import { activateFighter, stepEnemyFighter } from './enemyFighter.ts';
import { inspectOrdnance } from './ordnance.ts';
import {
  getAimCandidates,
  isBridgeDestroyed,
  isFlakWarningActive,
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
  selectGunAim,
  spawnBomb,
  spawnPlayerVolley,
} from './weapons.ts';

const PIAVE_BOMB_RESULT_HOLD_SEC = 1.5;
const PIAVE_PULL_UP_MAX_AGL_M = 120;
const PIAVE_PULL_UP_PITCH_DEG = -8;
const PIAVE_PULL_UP_SINK_MPS = -6;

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
    const candidates = getAimCandidates(combat, [], groundHeightAt);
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
      if (spawned > 0 && combat.bombsRemaining === 0) combat.gunRecoveryDismissed = true;
    }
  } else {
    combat.lockedTargetId = '';
    combat.lockedTargetPos = null;
    combat.gunAim = null;
  }
  combat.prevFire = input.fire;

  if (input.bomb && !combat.prevBomb && canFire && combat.bombsRemaining > 0) {
    spawnBomb(combat.bombs, player, touchAssist);
    combat.bombsRemaining -= 1;
    combat.stats.bombsDropped += 1;
    combat.lastBombImpact = null;
    if (
      player.altitudeAgl < PIAVE_PULL_UP_MAX_AGL_M &&
      (player.rotationDeg.x < PIAVE_PULL_UP_PITCH_DEG || player.velocity.y < PIAVE_PULL_UP_SINK_MPS)
    ) {
      combat.pullUpWarningActive = true;
    }
  }
  combat.prevBomb = input.bomb;
  if (
    combat.pullUpWarningActive &&
    (player.isDead || player.isOnGround || (player.rotationDeg.x >= 0 && player.velocity.y >= -1))
  ) {
    combat.pullUpWarningActive = false;
  }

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
  const impactSeqBefore = combat.lastBombImpactSeq;
  stepBombsAndBlasts(combat, dt, groundY, player.pos, groundHeightAt);
  if (combat.lastBombImpact && combat.lastBombImpactSeq !== impactSeqBefore) {
    combat.lastBombImpact.phase = state.mission.state;
  }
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

  const activeBomb = combat.bombs.items.some((b) => b.active);
  const bridgeDown = isBridgeDestroyed(combat);
  const phase = state.mission.state;
  const postCollapsePhase =
    phase === 'GERMAN_RESPONSE' ||
    phase === 'EGRESS' ||
    phase === 'RETURN_TO_BASE' ||
    phase === 'DEBRIEFING';
  const stall = !player.isOnGround && !player.isDead && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6;
  const danger =
    isFlakWarningActive(combat, player) ||
    stall ||
    state.mission.outOfBounds ||
    player.isDead ||
    combat.pullUpWarningActive ||
    state.mission.reconActive;
  const gunModeActive =
    !postCollapsePhase &&
    !player.isOnGround &&
    !state.mission.reconActive &&
    !activeBomb &&
    !(phase === 'ATTACK_TARGET' && combat.bombsRemaining > 0);
  const suppressRailLock =
    (phase === 'NAVIGATE' || phase === 'TARGET_RUN') &&
    Boolean(combat.gunAim?.id.startsWith('train:'));
  const gunLockActive =
    gunModeActive && Boolean(combat.gunAim?.aligned) && !suppressRailLock;

  if (combat.lastBombImpact) {
    const expired =
      combat.timeSec - combat.lastBombImpact.timeSec < 0 ||
      combat.timeSec - combat.lastBombImpact.timeSec > PIAVE_BOMB_RESULT_HOLD_SEC;
    const phaseChanged =
      combat.lastBombImpact.phase !== undefined && combat.lastBombImpact.phase !== phase;
    const lockInterrupted = gunLockActive && combat.lastBombImpactSeq === impactSeqBefore;
    if (danger || activeBomb || bridgeDown || postCollapsePhase || expired || phaseChanged || lockInterrupted) {
      combat.lastBombImpact = null;
    }
  }

  if (combat.bombsRemaining === 0 && !combat.gunRecoveryDismissed && !activeBomb &&
      (bridgeDown || postCollapsePhase || player.isDead || player.isOnGround ||
        !inspectOrdnance(combat, player, touchAssist, false).winnable)) {
    combat.gunRecoveryDismissed = true;
  }
}
