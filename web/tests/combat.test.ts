import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, ENEMY_CONFIG, FLAK_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { activateFighter, stepEnemyFighterAI } from '../src/combat/enemyFighter.ts';
import { stepCombat } from '../src/combat/simulation.ts';
import { getCombatTelemetry } from '../src/combat/telemetry.ts';
import {
  countDestroyedFlaks,
  countDestroyedPillars,
  createCombatState,
  damageFlak,
  damagePillar,
  isBridgeDestroyed,
  stepExplosions,
  stepFlak,
  type CombatState,
} from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import {
  DEG_TO_RAD,
  quatFromAxisAngle,
  quatFromEulerYXZDeg,
  quatMul,
  quatRotateVec,
  quatToEulerYXZDeg,
  wrapDegrees,
} from '../src/core/math.ts';
import { createRng, type Rng } from '../src/core/rng.ts';
import {
  createInitialGameState,
  snapshotPlayerPrevious,
  type GameState,
  type Vec3,
} from '../src/core/state.ts';
import { getAimCandidates } from '../src/combat/targets.ts';
import {
  defaultConvergencePoint,
  selectGunAim,
  predictBallisticImpact,
} from '../src/combat/weapons.ts';

const GROUND_Y = WORLD_CONFIG.runway.y;

interface Harness {
  state: GameState;
  combat: CombatState;
  rng: Rng;
  damageTaken: number;
  step: (input?: Partial<FlightInput>, steps?: number) => void;
}

function makeHarness(): Harness {
  const state = createInitialGameState();
  state.mission.state = 'ATTACK_TARGET';
  const p = state.player;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 0;
  p.speed = 0;
  p.throttle = 0;
  p.velocity.x = 0;
  p.velocity.y = 0;
  p.velocity.z = 0;
  const combat = createCombatState();
  const rng = createRng(state.mission.rngSeed);
  const harness: Harness = {
    state,
    combat,
    rng,
    damageTaken: 0,
    step(input, steps = 1) {
      const frame = { ...createFlightInput(), ...input };
      for (let i = 0; i < steps; i += 1) {
        snapshotPlayerPrevious(state.player);
        stepCombat(state, combat, frame, FIXED_DT, rng, GROUND_Y, {
          onPlayerDamage: (amount) => {
            harness.damageTaken += amount;
          },
        });
      }
    },
  };
  return harness;
}

function placePlayer(
  state: GameState,
  pos: Vec3,
  rotationDeg: Vec3,
  velocity: Vec3 = { x: 0, y: 0, z: 0 },
): void {
  const p = state.player;
  p.pos.x = pos.x;
  p.pos.y = pos.y;
  p.pos.z = pos.z;
  p.rotationDeg.x = rotationDeg.x;
  p.rotationDeg.y = rotationDeg.y;
  p.rotationDeg.z = rotationDeg.z;
  p.velocity.x = velocity.x;
  p.velocity.y = velocity.y;
  p.velocity.z = velocity.z;
  snapshotPlayerPrevious(p);
}

describe('dive-bombing ordnance (2x 500 lb)', () => {
  it('ballistic drop from above destroys the central bridge pillar', () => {
    const h = makeHarness();
    const pillar = h.combat.pillars[1]!;
    expect(pillar.id).toBe('pillar_center');
    expect(pillar.pos).toEqual({ x: TARGETS_CONFIG.bridgePos.x, y: 8, z: 2450 });
    expect(h.combat.pillars.map((p) => p.pos.z)).toEqual([2370, 2450, 2530]);

    // Nose straight down over the pillar, zero airspeed.
    placePlayer(h.state, { x: 80, y: 500, z: 2450 }, { x: -90, y: 180, z: 0 });
    h.step({ bomb: true }, 1);
    expect(h.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
    expect(h.combat.stats.bombsDropped).toBe(1);
    expect(h.combat.bombs.items.some((b) => b.active)).toBe(true);

    // Holding bomb must not release the second one (rising-edge trigger).
    h.step({ bomb: true }, 2);
    expect(h.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);

    let detonation: { x: number; y: number; z: number } | null = null;
    for (let i = 0; i < 60 * 12 && !detonation; i += 1) {
      h.step({ bomb: false });
      const bombEvt = h.combat.explosions.find((e) => e.kind === 'bomb');
      if (bombEvt) detonation = { ...bombEvt.pos };
    }
    expect(detonation).not.toBeNull();
    // Hit sphere of the pier: detonated at the top of the pillar radius, not underground.
    expect(detonation!.y).toBeGreaterThan(15);
    expect(detonation!.y).toBeLessThan(22);

    expect(pillar.destroyed).toBe(true);
    expect(pillar.health).toBe(0);
    expect(pillar.destroyedBy).toBe('bomb');
    expect(countDestroyedPillars(h.combat)).toBe(1);
    expect(isBridgeDestroyed(h.combat)).toBe(false);
    expect(h.combat.explosions.some((e) => e.kind === 'pillar')).toBe(true);
    expect(h.combat.stats.bombsDropped).toBe(1);
    expect(h.combat.stats.bombsHit).toBe(1);
    expect(getCombatTelemetry(h.combat, h.state.player)).toMatchObject({
      bombsDropped: 1,
      bombsHit: 1,
      bombsHitPct: 100,
    });
  });

  it('inherits aircraft velocity and follows a ballistic arc', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 0, y: 300, z: 1000 }, { x: 0, y: 180, z: 0 }, { x: 0, y: 0, z: 50 });
    h.step({ bomb: true }, 1);
    const bomb = h.combat.bombs.items.find((b) => b.active)!;
    expect(bomb).toBeDefined();
    expect(bomb.vel.z).toBeGreaterThan(49.9);
    expect(bomb.vel.z).toBeLessThanOrEqual(50);
    expect(bomb.vel.y).toBeCloseTo(-BOMB_CONFIG.gravity * FIXED_DT, 1);

    let impact: { x: number; y: number; z: number } | null = null;
    for (let i = 0; i < 60 * 12 && !impact; i += 1) {
      h.step({ bomb: false });
      const evt = h.combat.explosions.find((e) => e.kind === 'bomb');
      if (evt) impact = { ...evt.pos };
    }
    expect(impact).not.toBeNull();
    // ~7.8 s fall at ~50 m/s carries the bomb several hundred metres downrange (+Z).
    expect(impact!.z).toBeGreaterThan(1300);
    expect(impact!.z).toBeLessThan(1600);
    expect(impact!.y).toBeLessThan(GROUND_Y + 1);
  });

  it('ballistic predictor lands within blast accuracy of the real bomb impact', () => {
    const h = makeHarness();
    // Dive-release setup: level flight at 300 m, 50 m/s toward +Z.
    placePlayer(h.state, { x: 0, y: 300, z: 1000 }, { x: 0, y: 180, z: 0 }, { x: 0, y: 0, z: 50 });
    const releasePos = { x: 0, y: 300 + BOMB_CONFIG.launchOffset.y, z: 1000 - BOMB_CONFIG.launchOffset.z };
    const releaseVel = { x: 0, y: 0, z: 50 };
    const predictedGround = predictBallisticImpact(releasePos, releaseVel, GROUND_Y + 0.2);
    const predictedPillarPlane = predictBallisticImpact(releasePos, releaseVel, TARGETS_CONFIG.pillarCenterY);
    expect(predictedGround.timeSec).toBeGreaterThan(5);
    expect(predictedGround.pos.z).toBeGreaterThan(1300);

    h.step({ bomb: true }, 1);
    let impact: { x: number; y: number; z: number } | null = null;
    for (let i = 0; i < 60 * 12 && !impact; i += 1) {
      h.step({ bomb: false });
      const evt = h.combat.explosions.find((e) => e.kind === 'bomb');
      if (evt) impact = { ...evt.pos };
    }
    expect(impact).not.toBeNull();
    // Predictor agrees with the live integrator at ground level to within a metre or two.
    expect(Math.abs(impact!.x - predictedGround.pos.x)).toBeLessThan(1.5);
    expect(Math.abs(impact!.z - predictedGround.pos.z)).toBeLessThan(2.5);
    expect(Math.abs(impact!.y - (GROUND_Y + 0.2))).toBeLessThan(0.5);
    // The HUD sight solves to pillar-centre height (y=8), which lands slightly further downrange.
    expect(Math.abs(impact!.z - predictedPillarPlane.pos.z)).toBeLessThan(12);
  });

  it('kills nearby pillars through blast falloff and destroys a Flak position', () => {
    const h = makeHarness();
    const pillar = h.combat.pillars[0]!;
    const flak = h.combat.flaks[0]!;
    // Drop straight onto the Flak emplacement.
    placePlayer(
      h.state,
      { x: flak.pos.x, y: 400, z: flak.pos.z },
      { x: -90, y: 180, z: 0 },
    );
    h.step({ bomb: true }, 1);
    h.step({ bomb: false }, 60 * 11);
    expect(flak.destroyed).toBe(true);
    expect(countDestroyedFlaks(h.combat)).toBe(1);
    expect(pillar.destroyed).toBe(false);
    // Bridge pillar is ~230 m away: outside the 42 m blast radius.
    expect(pillar.health).toBe(pillar.maxHealth);
  });
});

describe('8x .50 cal wing machine guns', () => {
  it('locks aim assist on a pillar in the cone and damages it with gunfire', () => {
    const h = makeHarness();
    const pillar = h.combat.pillars[1]!;
    placePlayer(h.state, { x: 80, y: 150, z: 2450 }, { x: -90, y: 180, z: 0 });

    const candidates = getAimCandidates(h.combat, []);
    const lock = selectGunAim(h.state.player, candidates);
    expect(lock).toMatchObject({ id: 'pillar:pillar_center', aligned: true });

    // 0.2 s trigger pull -> 3 salvos = 24 rounds.
    h.step({ fire: true }, 12);
    h.step({ fire: false }, 40);
    expect(h.state.player.ammo).toBe(WORLD_CONFIG.mission.maxAmmo - 3 * WEAPONS_CONFIG.roundsPerVolley);
    expect(h.combat.stats.volleysFired).toBe(3);
    expect(h.combat.stats.roundsFired).toBe(24);
    expect(pillar.health).toBeLessThan(pillar.maxHealth);
    expect(pillar.health).toBeGreaterThan(0);
    expect(pillar.destroyed).toBe(false);
    expect(h.combat.stats.roundsHit).toBe(24);
    const telemetry = getCombatTelemetry(h.combat, h.state.player);
    expect(telemetry).toMatchObject({ roundsFired: 24, roundsHit: 24, roundsHitPct: 100 });
    expect(h.combat.lockedTargetId).toBe('pillar:pillar_center');

    // Keep the trigger down: the remaining burst finishes the pillar.
    h.step({ fire: true }, 40);
    expect(pillar.destroyed).toBe(true);
    expect(pillar.destroyedBy).toBe('gun');
    expect(h.state.player.ammo).toBeLessThan(WORLD_CONFIG.mission.maxAmmo - 24);
    expect(h.combat.explosions.some((e) => e.kind === 'pillar')).toBe(true);
  });

  it('does not fire on the ground and never drops ammo below zero', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 80, y: GROUND_Y + 1.5, z: 2410 }, { x: 0, y: 180, z: 0 });
    h.state.player.isOnGround = true;
    h.step({ fire: true }, 30);
    expect(h.combat.stats.volleysFired).toBe(0);
    expect(h.state.player.ammo).toBe(WORLD_CONFIG.mission.maxAmmo);

    h.state.player.isOnGround = false;
    h.state.player.ammo = 8;
    placePlayer(h.state, { x: 80, y: 150, z: 2450 }, { x: -90, y: 180, z: 0 });
    h.step({ fire: true }, 60);
    expect(h.state.player.ammo).toBe(0);
    expect(h.combat.stats.volleysFired).toBe(1);
  });

  it('does not select targets behind the nose or beyond bullet travel', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 80, y: 150, z: 2450 }, { x: 90, y: 180, z: 0 });
    let candidates = getAimCandidates(h.combat, []);
    expect(selectGunAim(h.state.player, candidates)).toBeNull();

    placePlayer(h.state, { x: 80, y: 1500, z: 2450 }, { x: -90, y: 180, z: 0 });
    candidates = getAimCandidates(h.combat, []);
    expect(selectGunAim(h.state.player, candidates)).toBeNull();

    const conv = defaultConvergencePoint(h.state.player);
    expect(conv.y).toBeCloseTo(1500 - WEAPONS_CONFIG.convergenceDistance, 3);
  });

  it('assists a narrow band of crossing shots and leaves wider misses manual', () => {
    const { state } = makeHarness();
    placePlayer(state, { x: 0, y: 100, z: 0 }, { x: 0, y: 0, z: 0 });
    const range = WEAPONS_CONFIG.convergenceDistance;
    const crossing = (deg: number) => {
      const x = range * Math.tan(deg * Math.PI / 180);
      const time = Math.hypot(x, range) / WEAPONS_CONFIG.bulletSpeed;
      const positionAt = (t: number) => ({ x: x + 14 * (t - time), y: 100, z: -range });
      return selectGunAim(state.player, [{ id: 'moving', pos: positionAt(0), positionAt }])!;
    };
    const shots = Array.from({ length: 20 }, (_, i) => crossing((i + 0.5) / 10));
    expect(shots.filter(shot => shot.aligned)).toHaveLength(12);
    expect(shots.at(-1)?.aligned).toBe(false);
    expect(defaultConvergencePoint(state.player).x).toBe(0);
  });

  it('keeps the previous aligned part until it leaves the correction allowance', () => {
    const { state } = makeHarness();
    placePlayer(state, { x: 0, y: 100, z: 0 }, { x: 0, y: 0, z: 0 });
    const { player } = state;
    const range = WEAPONS_CONFIG.convergenceDistance;
    const edge = Math.tan(WEAPONS_CONFIG.aimAssistDeg * Math.PI / 180) * range;
    const engine = { id: 'engine', pos: { x: 0, y: 100, z: -range } };
    const wagon = { id: 'wagon', pos: { x: edge * 0.9, y: 100, z: -range } };

    expect(selectGunAim(player, [engine, wagon])?.id).toBe(engine.id);
    expect(selectGunAim(player, [engine, wagon], wagon.id)?.id).toBe(wagon.id);
    wagon.pos.x = edge * 1.1;
    expect(selectGunAim(player, [engine, wagon], wagon.id)?.id).toBe(engine.id);
  });

  it('destroys the Bf-109 with a sustained burst when converged on it', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 900, y: 400, z: 2200 }, { x: 0, y: 180, z: 0 }, { x: 0, y: 0, z: 50 });
    h.combat.fighter.active = true;
    h.combat.fighter.alive = true;
    h.combat.fighter.pos = { x: 900, y: 400, z: 2500 };
    h.combat.fighter.rotationDeg = { x: 0, y: 0, z: 0 };
    h.combat.fighter.velocity = { x: 0, y: 0, z: -40 };
    h.combat.fighter.health = h.combat.fighter.maxHealth;
    snapshotPlayerPrevious(h.state.player);

    // Park the fighter 300 m dead ahead in world space so bullets converge on it.
    let killed = false;
    for (let i = 0; i < 240 && !killed; i += 1) {
      const f = h.combat.fighter;
      f.pos.x = 900;
      f.pos.y = 400;
      f.pos.z = 2500;
      f.velocity.x = 0;
      f.velocity.y = 0;
      f.velocity.z = 0;
      h.step({ fire: true }, 1);
      killed = !f.alive;
    }
    expect(killed).toBe(true);
    expect(h.combat.fighter.health).toBe(0);
    expect(h.combat.explosions.some((e) => e.kind === 'fighter')).toBe(true);
  });
});

describe('Flak 88 emplacements', () => {
  it('fires lead-predicted shells with timed bursts and damages the player', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 80, y: 200, z: 2410 }, { x: 0, y: 180, z: 0 });
    let sawShellInFlight = false;
    let sawFlakBurst = false;
    for (let i = 0; i < 60 * 14; i += 1) {
      h.step({}, 1);
      if (h.combat.flakShells.some((s) => s.active && s.fuseRemaining > 0)) sawShellInFlight = true;
      if (h.combat.explosions.some((e) => e.kind === 'flak')) sawFlakBurst = true;
    }
    expect(sawShellInFlight).toBe(true);
    expect(sawFlakBurst).toBe(true);
    expect(h.combat.flaks[0]!.shotsFired).toBeGreaterThan(0);
    expect(h.combat.flaks[1]!.shotsFired).toBeGreaterThan(0);
    expect(h.damageTaken).toBeGreaterThan(0);
  });

  it('shells burst at the predicted point after their fuse elapses', () => {
    const h = makeHarness();
    const flak = h.combat.flaks[0]!;
    const player = h.state.player;
    placePlayer(h.state, { x: 80, y: 220, z: 2410 }, { x: 0, y: 180, z: 0 }, { x: 0, y: 0, z: 50 });
    const rng = createRng(1234);
    let damage = 0;
    // Run until one shell is launched, then advance manually to inspect its burst.
    for (let i = 0; i < 60 * 4; i += 1) {
      stepFlak(h.combat, player, FIXED_DT, rng, GROUND_Y, (a) => (damage += a));
      if (h.combat.flakShells.some((s) => s.active)) break;
    }
    const shell = h.combat.flakShells.find((s) => s.active)!;
    expect(shell).toBeDefined();
    const fuse = shell.fuseRemaining;
    expect(fuse).toBeGreaterThan(0.5);
    const burstPos = { ...shell.burstPos };
    // Burst point leads the moving target (+Z).
    expect(burstPos.z).toBeGreaterThan(2410);
    expect(Math.abs(burstPos.x - 80)).toBeLessThanOrEqual(FLAK_CONFIG.spreadMeters);

    const before = h.combat.explosions.filter((e) => e.kind === 'flak').length;
    for (let i = 0; i < Math.ceil(fuse / FIXED_DT) - 2; i += 1) {
      stepFlak(h.combat, player, FIXED_DT, rng, GROUND_Y, (a) => (damage += a));
    }
    // Fuse not elapsed yet: no burst at the predicted point.
    expect(
      h.combat.explosions.some(
        (e) => e.kind === 'flak' && Math.abs(e.pos.z - burstPos.z) < 1e-6 && Math.abs(e.pos.x - burstPos.x) < 1e-6,
      ),
    ).toBe(false);
    for (let i = 0; i < 4; i += 1) {
      stepFlak(h.combat, player, FIXED_DT, rng, GROUND_Y, (a) => (damage += a));
    }
    const bursts = h.combat.explosions.filter((e) => e.kind === 'flak');
    expect(bursts.length).toBeGreaterThanOrEqual(before + 1);
    const exact = bursts.find(
      (e) => Math.abs(e.pos.x - burstPos.x) < 1e-6 && Math.abs(e.pos.z - burstPos.z) < 1e-6,
    );
    expect(exact).toBeDefined();
    expect(exact!.pos.y).toBeCloseTo(burstPos.y, 5);
    expect(flak.shotsFired).toBeGreaterThanOrEqual(1);
  });

  it('stops firing once all three emplacements are destroyed (third starts hidden, revealed on approach)', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 80, y: 200, z: 2410 }, { x: 0, y: 180, z: 0 });
    expect(h.combat.flaks[2]!.hidden).toBe(true);
    expect(TARGETS_CONFIG.flakPositions.length).toBe(3);
    h.step({}, 60 * 3);
    expect(h.combat.flaks[0]!.shotsFired).toBeGreaterThan(0);
    // Closing within revealRange exposes the hidden emplacement.
    expect(h.combat.flaks[2]!.hidden).toBe(false);
    expect(h.combat.flaks[2]!.revealed).toBe(true);
    damageFlak(h.combat, h.combat.flaks[0]!, 999);
    damageFlak(h.combat, h.combat.flaks[1]!, 999);
    damageFlak(h.combat, h.combat.flaks[2]!, 999);
    expect(countDestroyedFlaks(h.combat)).toBe(3);
    const before = h.combat.flaks.map((f) => f.shotsFired);
    h.combat.flakShells.forEach((s) => (s.active = false));
    h.step({}, 60 * 8);
    expect(h.combat.flaks.map((f) => f.shotsFired)).toEqual(before);
    expect(h.combat.flakShells.some((s) => s.active)).toBe(false);
  });

  it('hidden Flak ignores fire while far away and reveals under a nearby blast', () => {
    const h = makeHarness();
    const hidden = h.combat.flaks[2]!;
    // 1200 m south of the emplacement: outside revealRange (900) and revealStrikeRange (520).
    placePlayer(h.state, { x: hidden.pos.x, y: 200, z: hidden.pos.z - 1200 }, { x: 0, y: 180, z: 0 });
    h.step({}, 60 * 2);
    expect(hidden.hidden).toBe(true);
    expect(hidden.shotsFired).toBe(0);
    // Hidden gun is immune to gunfire.
    damageFlak(h.combat, hidden, 999);
    expect(hidden.destroyed).toBe(false);
    // Bombing the bridge triggers strike + reveals hidden gun within 520 m of the blast point.
    placePlayer(h.state, { x: 80, y: 380, z: 2450 }, { x: -82, y: 180, z: 0 });
    h.step({ bomb: true }, 1);
    h.step({ bomb: false }, 60 * 10);
    expect(h.combat.strikeStarted).toBe(true);
    expect(hidden.hidden).toBe(false);
  });
});

describe('Bf-109 reactive fighter AI', () => {
  function forwardOfEnemy(rotDeg: Vec3): Vec3 {
    const q = quatFromEulerYXZDeg(rotDeg.x, rotDeg.y, rotDeg.z);
    return quatRotateVec(q, { x: 0, y: 0, z: -1 });
  }

  it('transitions CHASE -> EXTEND -> RETURN -> CHASE deterministically', () => {
    const combat = createCombatState();
    const enemy = combat.fighter;
    const aiState = (): string => enemy.aiState;
    activateFighter(combat, { x: 0, y: 300, z: 400 });
    enemy.pos.x = 0;
    enemy.pos.y = 300;
    enemy.pos.z = 0;
    enemy.rotationDeg.x = 0;
    enemy.rotationDeg.y = 180;
    enemy.rotationDeg.z = 0;
    enemy.velocity.x = 0;
    enemy.velocity.y = 0;
    enemy.velocity.z = ENEMY_CONFIG.speed;
    enemy.aiState = 'CHASE';
    enemy.stateTimer = 0;
    enemy.fireTimer = 0;

    // CHASE: target 300 m dead ahead -> aligned, in range, within the 15 deg cone.
    let shots = 0;
    let target: Vec3 = { x: 0, y: 300, z: 300 };
    for (let i = 0; i < 45; i += 1) {
      if (stepEnemyFighterAI(enemy, target, FIXED_DT).firedShot) shots += 1;
    }
    expect(enemy.aiState).toBe('CHASE');
    expect(shots).toBe(1);

    // Merge: hold the target 40 m ahead -> EXTEND once chase timer passes 1.5 s.
    for (let i = 0; i < 70; i += 1) {
      const fwd = forwardOfEnemy(enemy.rotationDeg);
      target = { x: enemy.pos.x + fwd.x * 40, y: enemy.pos.y + fwd.y * 40, z: enemy.pos.z + fwd.z * 40 };
      stepEnemyFighterAI(enemy, target, FIXED_DT);
    }
    expect(enemy.aiState).toBe('EXTEND');
    expect(enemy.stateTimer).toBeLessThan(0.5);

    // EXTEND: flies straight at extend speed and ignores the target for 3.2 s.
    const rotAtExtend = { ...enemy.rotationDeg };
    const posAtExtend = { ...enemy.pos };
    let firedDuringExtend = false;
    target = { x: 4000, y: 300, z: 0 };
    for (let i = 0; i < 150; i += 1) {
      if (stepEnemyFighterAI(enemy, target, FIXED_DT).firedShot) firedDuringExtend = true;
    }
    expect(enemy.aiState).toBe('EXTEND');
    expect(firedDuringExtend).toBe(false);
    expect(enemy.rotationDeg.y).toBeCloseTo(rotAtExtend.y, 6);
    const traveled = Math.hypot(enemy.pos.x - posAtExtend.x, enemy.pos.z - posAtExtend.z);
    expect(traveled).toBeGreaterThan(ENEMY_CONFIG.extendSpeed * 2.4);
    expect(enemy.velocity.z).toBeGreaterThan(70);

    // Timer crosses 3.2 s -> RETURN.
    for (let i = 0; i < 30 && aiState() === 'EXTEND'; i += 1) {
      stepEnemyFighterAI(enemy, target, FIXED_DT);
    }
    expect(enemy.aiState).toBe('RETURN');

    // RETURN: target dead ahead is not reacquired before the 1.8 s settle window.
    for (let i = 0; i < 100; i += 1) {
      const fwd = forwardOfEnemy(enemy.rotationDeg);
      target = { x: enemy.pos.x + fwd.x * 300, y: enemy.pos.y + fwd.y * 300, z: enemy.pos.z + fwd.z * 300 };
      stepEnemyFighterAI(enemy, target, FIXED_DT);
    }
    expect(enemy.aiState).toBe('RETURN');
    expect(enemy.stateTimer).toBeGreaterThan(1.6);
    expect(enemy.stateTimer).toBeLessThan(1.8);
    for (let i = 0; i < 20; i += 1) {
      const fwd = forwardOfEnemy(enemy.rotationDeg);
      target = { x: enemy.pos.x + fwd.x * 300, y: enemy.pos.y + fwd.y * 300, z: enemy.pos.z + fwd.z * 300 };
      stepEnemyFighterAI(enemy, target, FIXED_DT);
    }
    expect(enemy.aiState).toBe('CHASE');
  });

  it('RETURN does not reacquire a target that is behind it', () => {
    const combat = createCombatState();
    const enemy = combat.fighter;
    const aiState = (): string => enemy.aiState;
    enemy.active = true;
    enemy.alive = true;
    enemy.pos.x = 0;
    enemy.pos.y = 300;
    enemy.pos.z = 0;
    enemy.rotationDeg.x = 0;
    enemy.rotationDeg.y = 180;
    enemy.rotationDeg.z = 0;
    enemy.aiState = 'RETURN';
    enemy.stateTimer = 0;
    // Target 600 m behind the fighter (fighter faces +Z).
    let reacquired = false;
    for (let i = 0; i < 60 * 1.5; i += 1) {
      stepEnemyFighterAI(enemy, { x: 0, y: 300, z: -600 }, FIXED_DT);
      if (aiState() === 'CHASE') reacquired = true;
    }
    expect(reacquired).toBe(false);
    // It is turning toward the target: heading rotates away from 180 deg.
    expect(Math.abs(wrapDegrees(enemy.rotationDeg.y - 180))).toBeGreaterThan(20);
  });

  it('scrambles after attack starts, fires at the player and damages them', () => {
    const h = makeHarness();
    placePlayer(h.state, { x: 620, y: 320, z: 2650 }, { x: 0, y: 180, z: 0 });
    h.combat.attackStarted = true;

    // Before the scramble delay the fighter is not active.
    h.step({}, 60);
    expect(h.combat.fighter.active).toBe(false);

    h.step({}, 60 * 4);
    expect(h.combat.fighter.active).toBe(true);
    expect(h.combat.fighter.alive).toBe(true);
    expect(h.damageTaken).toBeGreaterThan(0);
  });

  it('is fully deterministic for a scripted engagement from the same seed', () => {
    const run = () => {
      const h = makeHarness();
      placePlayer(h.state, { x: 80, y: 260, z: 1900 }, { x: 0, y: 180, z: 0 }, { x: 0, y: 0, z: 55 });
      h.combat.attackStarted = true;
      for (let i = 0; i < 60 * 8; i += 1) {
        h.state.player.pos.z += 55 * FIXED_DT;
        h.step({ fire: i % 40 < 20, bomb: i === 30 }, 1);
        stepExplosions(h.combat, FIXED_DT);
      }
      return JSON.stringify({ fighter: h.combat.fighter, flaks: h.combat.flaks, shells: h.combat.flakShells, dmg: h.damageTaken });
    };
    expect(run()).toBe(run());
  });
});

describe('target helpers', () => {
  it('reports bridge destroyed at 2 of 3 pillars', () => {
    const combat = createCombatState();
    damagePillar(combat, combat.pillars[0]!, 60, 'gun');
    expect(combat.pillars[0]!.destroyed).toBe(false);
    damagePillar(combat, combat.pillars[0]!, 60, 'gun');
    expect(countDestroyedPillars(combat)).toBe(1);
    expect(isBridgeDestroyed(combat)).toBe(false);
    damagePillar(combat, combat.pillars[2]!, 120, 'bomb');
    expect(countDestroyedPillars(combat)).toBe(2);
    expect(isBridgeDestroyed(combat)).toBe(true);
    // Quaternion helper sanity used by AI steering.
    const q = quatMul(quatFromAxisAngle(0, 1, 0, 90 * DEG_TO_RAD), quatFromEulerYXZDeg(0, 180, 0));
    const e = quatToEulerYXZDeg(q, { x: 0, y: 0, z: 0 });
    expect(Math.abs(Math.abs(wrapDegrees(e.y)) - 90)).toBeLessThan(1e-6);
  });
});
