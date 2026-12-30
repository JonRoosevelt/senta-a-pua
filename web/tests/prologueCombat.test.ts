import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { predictBallisticImpact, bombReleaseState, spawnBullet } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import {
  createPrologueCombatState,
  damagePrologueFlak,
  damagePrologueTruck,
  flakCenter,
  hangarCenter,
  stepPrologueCombat,
  resetPrologueCombatState,
  type PrologueFlakNode,
} from '../src/mission/prologueCombat.ts';
import { PROLOGUE_CONFIG } from '../src/mission/prologueConfig.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;

function placePlayer(state: GameState, x: number, y: number, z: number, yaw = 180): void {
  const p = state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = yaw;
  p.rotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.speed = 62;
  p.throttle = 0.8;
  const yawRad = (yaw * Math.PI) / 180;
  p.velocity.x = -Math.sin(yawRad) * 62;
  p.velocity.y = 0;
  p.velocity.z = -Math.cos(yawRad) * 62;
}

describe('Prologue combat systems (guns, bombs, flak)', () => {
  it('.50 cal bursts destroy a perimeter flak via aim lock and hit detection', () => {
    const state = createInitialGameState();
    const combat = createPrologueCombatState();
    const rng = createRng(7);
    const flak = combat.flaks[0]!;
    const center = flakCenter(flak);
    let damaged = 0;
    for (let i = 0; i < 120 && !flak.destroyed; i += 1) {
      placePlayer(state, center.x, 20, center.z - 250, 180);
      state.player.rotationDeg.x = Math.atan2(center.y - state.player.pos.y, 250) * 180 / Math.PI;
      state.player.ammo = state.player.maxAmmo;
      stepPrologueCombat(
        state,
        combat,
        { fire: true, bomb: false },
        FIXED_DT,
        rng,
        { onPlayerDamage: (a) => (damaged += a) },
      );
    }
    expect(combat.lockedTargetId === `flak:${flak.id}` || flak.destroyed).toBe(true);
    expect(flak.destroyed).toBe(true);
    expect(combat.stats.volleysFired).toBeGreaterThanOrEqual(2);
    expect(combat.stats.roundsHit).toBeGreaterThan(0);
    expect(combat.events.some((e) => e.type === 'target_destroyed' && e.id === flak.id)).toBe(true);
    expect(damaged).toBeGreaterThanOrEqual(0);
  });

  it('a 500 lb bomb released on a dive pass detonates and destroys the munitions hangar', () => {
    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    session.newCampaign();
    session.launchMission();
    state.mission.invincible = true;
    const { prologue } = session;

    // Walk the flow to HANGAR_ATTACK using real combat damage to flak/trucks.
    const hold = (sec: number, x = 0, y = 160, z = 800, bomb = false, fire = false) => {
      const n = Math.round(sec / FIXED_DT);
      for (let i = 0; i < n; i += 1) {
        placePlayer(state, x, y, z, 180);
        session.step(FIXED_DT, { ...createFlightInput(), bomb, fire });
      }
    };
    hold(0.1);
    expect(prologue.phase).toBe('SUPPRESS_FLAK');
    for (const f of prologue.combat.flaks) damagePrologueFlak(prologue.combat, f, 999);
    hold(0.05);
    expect(prologue.phase).toBe('DISABLE_SUPPORT');
    for (const t of prologue.combat.trucks) damagePrologueTruck(prologue.combat, t, 999);
    hold(0.05);
    expect(prologue.phase).toBe('HANGAR_ATTACK');

    // Compute a release point whose ballistic ground impact lands on the hangar.
    const target = hangarCenter(prologue.combat.hangar);
    const yaw = 180;
    let releaseZ = target.z - 300;
    for (let iter = 0; iter < 8; iter += 1) {
      placePlayer(state, target.x, 140, releaseZ, yaw);
      const rel = bombReleaseState(state.player);
      const impact = predictBallisticImpact(rel.pos, rel.vel, 0);
      releaseZ += target.z - impact.pos.z;
    }
    placePlayer(state, target.x, 140, releaseZ, yaw);
    const rel = bombReleaseState(state.player);
    const predicted = predictBallisticImpact(rel.pos, rel.vel, 0);
    expect(Math.abs(predicted.pos.z - target.z)).toBeLessThan(8);
    expect(Math.hypot(predicted.pos.x - target.x, predicted.pos.z - target.z)).toBeLessThan(
      BOMB_CONFIG.blastRadius,
    );

    session.step(FIXED_DT, { ...createFlightInput(), bomb: true });
    expect(prologue.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
    expect(prologue.combat.stats.bombsDropped).toBe(1);
    // Fly on past the blast while the bomb falls; pulse restarts test input latch via neutral.
    const maxSteps = Math.round(10 / FIXED_DT);
    for (let i = 0; i < maxSteps && prologue.phase === 'HANGAR_ATTACK'; i += 1) {
      placePlayer(state, target.x, 140, releaseZ + 40 + i * 0.2, yaw);
      state.mission.invincible = true;
      session.step(FIXED_DT, createFlightInput());
    }
    expect(prologue.combat.hangar.destroyed).toBe(true);
    expect(prologue.phase).toBe('BLAST');
    expect(prologue.combat.stats.bombsHit).toBe(1);
    const events = session.takeEvents();
    expect(events.some((e) => e.type === 'radio' && e.id === 'pro_hit_blind')).toBe(true);
    expect(prologue.destroyedTargetIds.has(PROLOGUE_CONFIG.hangarId)).toBe(true);
  });

  it('perimeter flak fires at a nearby player and applies damage', () => {
    const state = createInitialGameState();
    const combat = createPrologueCombatState();
    const rng = createRng(11);
    const flak: PrologueFlakNode = combat.flaks[0]!;
    let totalDamage = 0;
    for (let i = 0; i < Math.round(8 / FIXED_DT); i += 1) {
      placePlayer(state, flak.pos.x, 60, flak.pos.z - 120, 180);
      // Keep the player stationary in front of the battery.
      state.player.pos.z = flak.pos.z - 120;
      stepPrologueCombat(
        state,
        combat,
        { fire: false, bomb: false },
        FIXED_DT,
        rng,
        { onPlayerDamage: (a) => (totalDamage += a) },
      );
    }
    expect(flak.shotsFired).toBeGreaterThanOrEqual(2);
    expect(combat.stats.flakShotsFired).toBeGreaterThanOrEqual(2);
    expect(combat.events.some((e) => e.type === 'flak_shot')).toBe(true);
    expect(totalDamage).toBeGreaterThan(0);
    expect(totalDamage).toBeLessThanOrEqual(PROLOGUE_CONFIG.flakMaxDamage * 4);
  });
});

it.each([false, true])('credits only impacts inside the depot radius with assist %s', assist => {
  const radius = assist ? PROLOGUE_CONFIG.hangarTouchBombRadius : PROLOGUE_CONFIG.hangarBombRadius;
  for (const offset of [-0.1, 0.1]) {
    const combat = createPrologueCombatState();
    const state = createInitialGameState();
    const bomb = combat.bombs.items[0]!;
    combat.bombTouchAssist = assist;
    bomb.active = true;
    bomb.ttl = 1;
    Object.assign(bomb.pos, { ...combat.hangar.pos, x: combat.hangar.pos.x + radius + offset, y: 0.001 });
    bomb.vel.y = -10;
    stepPrologueCombat(state, combat, { bomb: false, fire: false }, FIXED_DT,
      createRng(1), { onPlayerDamage: () => {} }, !assist, 'HANGAR_ATTACK');
    expect(combat.hangar.destroyed).toBe(offset < 0);
    expect(combat.missReason).toBe(offset < 0 ? '' : 'Fora do eixo. Realinhe.');
  }
});

it('counts collateral once without depot credit or protected exit', () => {
  const state = createInitialGameState();
  const session = createMissionSession(state, { saveManager: new SaveManager(new MemoryStorage()) });
  session.newCampaign();
  session.launchMission();
  const { combat, flow } = session.prologue;
  flow.phase = 'HANGAR_ATTACK';
  const truck = combat.trucks[2]!;
  const bomb = combat.bombs.items[0]!;
  function dropOnTruck() {
    bomb.active = true;
    bomb.ttl = 1;
    Object.assign(bomb.pos, { ...truck.pos, y: 0.001 });
    Object.assign(bomb.vel, { y: -10, z: -60 });
    session.step(FIXED_DT, createFlightInput());
  }
  dropOnTruck();
  expect(truck.destroyed).toBe(true);
  expect(combat.stats.bombsHit).toBe(1);
  expect(combat.hangar.destroyed).toBe(false);
  expect(state.mission.objectives.progress.prologue_hangar).toBe(0);
  expect(flow.phase).toBe('HANGAR_ATTACK');
  expect(combat.missReason).toBe('Curta. Solte mais tarde.');
  const score = state.mission.score;
  dropOnTruck();
  expect(bomb.active).toBe(false);
  expect(combat.stats.bombsHit).toBe(1);
  expect(state.mission.score).toBe(score);
  expect(state.mission.objectives.progress.prologue_trucks).toBe(1);
  expect(combat.trucks.filter(t => !t.destroyed)).toHaveLength(2);
});

it('fits each Suzzara cab and rear corner, ignores wrecks and restores the hit volume on reset', () => {
  const state = createInitialGameState();
  const c = createPrologueCombatState();
  const rng = createRng(7);
  const { truckScale, truckLength, truckWidth, truckHeight } = PROLOGUE_CONFIG;
  const { bulletSpeed, bulletDamage, bulletTtlSec, bulletRadius } = WEAPONS_CONFIG;
  const half = truckLength * truckScale / 2;
  for (let i = 0; i < c.trucks.length; i++) {
    function fire(x: number, z: number) {
      const t = c.trucks[i]!;
      const cos = Math.cos(t.yaw), sin = Math.sin(t.yaw);
      const start = { x: t.pos.x + cos * x + sin * z, y: t.pos.y + truckHeight * truckScale + 1,
        z: t.pos.z - sin * x + cos * z };
      spawnBullet(c.playerBullets, start, { x: 0, y: -bulletSpeed, z: 0 }, bulletTtlSec, bulletDamage);
      const hits = c.stats.roundsHit;
      stepPrologueCombat(state, c, { fire: false, bomb: false }, FIXED_DT, rng, { onPlayerDamage: () => {} });
      return c.stats.roundsHit - hits;
    }
    for (const sign of [-1, 1]) {
      expect(fire(sign * truckWidth * truckScale / 2, sign * half)).toBe(1);
      expect(fire(0, sign * (half + bulletRadius + 0.1))).toBe(0);
      expect(fire(sign * (truckWidth * truckScale / 2 + bulletRadius + 0.1), 0)).toBe(0);
    }
    damagePrologueTruck(c, c.trucks[i]!, 999);
    expect(fire(0, 0)).toBe(0);
    resetPrologueCombatState(c);
    expect(fire(0, 0)).toBe(1);
  }
});
