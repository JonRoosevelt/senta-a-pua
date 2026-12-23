import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import {
  hasLivePlayerProjectiles,
  inspectOrdnance,
  isMissionWinnable,
} from '../src/combat/ordnance.ts';
import { applyBlastDamage, createCombatState, damagePillar, type CombatState } from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeSession(): {
  state: GameState;
  session: MissionSession;
  storage: MemoryStorage;
  mgr: SaveManager;
} {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: mgr });
  session.bootToMenu();
  return { state, session, storage, mgr };
}

function stepFor(session: MissionSession, seconds: number, input: FlightInput = makeInput()): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) session.step(FIXED_DT, input);
}

function teleportAir(session: MissionSession, x: number, y: number, z: number, rotY = 180): void {
  const p = session.state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = rotY;
  p.rotationDeg.z = 0;
  p.prevRotationDeg.x = 0;
  p.prevRotationDeg.y = rotY;
  p.prevRotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.velocity.x = 0;
  p.velocity.y = 0;
  p.velocity.z = 0;
  p.speed = 55;
  p.throttle = 0.75;
}

function launchNewGame(session: MissionSession): void {
  session.newGame();
  session.launchMission();
}

function stripOrdnance(session: MissionSession): void {
  session.state.player.ammo = 0;
  session.combat.bombsRemaining = 0;
}

function freshCombat(): CombatState {
  return createCombatState();
}

describe('isMissionWinnable / inspectOrdnance (exact math)', () => {
  it('fresh mission with full ordnance and three intact pillars is winnable', () => {
    const combat = freshCombat();
    const player = createInitialGameState().player;
    const s = inspectOrdnance(combat, player);
    expect(s.winnable).toBe(true);
    expect(s.pillarsDestroyed).toBe(0);
    expect(s.pillarsNeeded).toBe(2);
    expect(s.intactPillars).toBe(3);
    expect(s.bombsAvailable).toBe(BOMB_CONFIG.count);
    expect(s.ammoRemaining).toBe(player.maxAmmo);
  });

  it('0 bombs + 0 ammo + 1 pillar left to destroy is unwinnable', () => {
    const combat = freshCombat();
    damagePillar(combat, combat.pillars[0]!, 100, 'gun');
    const player = createInitialGameState().player;
    player.ammo = 0;
    combat.bombsRemaining = 0;
    const s = inspectOrdnance(combat, player);
    expect(s.winnable).toBe(false);
    expect(s.pillarsNeeded).toBe(1);
    expect(s.intactPillars).toBe(2);
  });

  it('bridge destroyed with 0 ammo and 0 bombs is still winnable', () => {
    const combat = freshCombat();
    damagePillar(combat, combat.pillars[0]!, 100, 'gun');
    damagePillar(combat, combat.pillars[2]!, 100, 'gun');
    const player = createInitialGameState().player;
    player.ammo = 0;
    combat.bombsRemaining = 0;
    const s = inspectOrdnance(combat, player);
    expect(s.bridgeDestroyed).toBe(true);
    expect(s.pillarsNeeded).toBe(0);
    expect(s.winnable).toBe(true);
    expect(isMissionWinnable(combat, player)).toBe(true);
  });

  it('one pillar left to destroy: nothing left -> false; one bomb -> true; one bomb in flight -> true until it misses', () => {
    const combat = freshCombat();
    damagePillar(combat, combat.pillars[0]!, 100, 'gun');
    const player = createInitialGameState().player;
    player.ammo = 0;
    combat.bombsRemaining = 0;
    expect(isMissionWinnable(combat, player)).toBe(false);

    combat.bombsRemaining = 1;
    expect(isMissionWinnable(combat, player)).toBe(true);
    expect(inspectOrdnance(combat, player).pillarsNeeded).toBe(1);

    combat.bombsRemaining = 0;
    const bomb = combat.bombs.items[0]!;
    bomb.active = true;
    expect(hasLivePlayerProjectiles(combat)).toBe(true);
    expect(isMissionWinnable(combat, player)).toBe(true);
    expect(inspectOrdnance(combat, player).liveBombs).toBe(1);

    bomb.active = false;
    expect(hasLivePlayerProjectiles(combat)).toBe(false);
    expect(isMissionWinnable(combat, player)).toBe(false);
  });

  it('gunfire requires full volleys and exact hits per pillar health', () => {
    const combat = freshCombat();
    const player = createInitialGameState().player;
    combat.bombsRemaining = 0;
    const round = WEAPONS_CONFIG.bulletDamage;
    const volley = WEAPONS_CONFIG.roundsPerVolley;
    const hitsPerPillar = Math.ceil(100 / round);

    // Cheapest two tiers: 100 HP + 100 HP = 2 * 34 = 68 hits.
    const hitsNeeded = hitsPerPillar * 2;
    const volleysNeeded = Math.ceil(hitsNeeded / volley);

    player.ammo = volleysNeeded * volley;
    expect(inspectOrdnance(combat, player).winnable).toBe(true);
    expect(inspectOrdnance(combat, player).bulletsNeeded).toBe(68);
    expect(inspectOrdnance(combat, player).bulletsAvailable).toBe(72);

    // 71 rounds yields only 8 full volleys (64 usable rounds) — leftover rounds below a volley cannot fire.
    player.ammo = volleysNeeded * volley - 1;
    expect(inspectOrdnance(combat, player).ammoRoundsUsable).toBe(64);
    expect(isMissionWinnable(combat, player)).toBe(false);

    // 64 rounds is 4 hits short of the 68 required.
    player.ammo = 64;
    expect(isMissionWinnable(combat, player)).toBe(false);
    player.ammo = 63;
    expect(inspectOrdnance(combat, player).ammoRoundsUsable).toBe(56);
    expect(isMissionWinnable(combat, player)).toBe(false);
  });

  it('bombs cover the healthiest pillar and bullets cover the cheapest remaining ones', () => {
    const combat = freshCombat();
    // Two pillars to drop from three intact: 20 HP, 100 HP and 100 HP.
    combat.pillars[0]!.health = 20;
    combat.pillars[1]!.health = 100;
    combat.pillars[2]!.health = 100;
    const player = createInitialGameState().player;

    // One bomb removes the 100 HP pillar; the 20 HP pillar needs ceil(20/3) = 7 bullet hits.
    combat.bombsRemaining = 1;
    player.ammo = 7; // < 8 cannot fire a volley
    expect(isMissionWinnable(combat, player)).toBe(false);
    player.ammo = 8;
    const s = inspectOrdnance(combat, player);
    expect(s.bulletsNeeded).toBe(Math.ceil(20 / WEAPONS_CONFIG.bulletDamage));
    expect(s.winnable).toBe(true);
  });

  it('live player bullets count toward remaining hits', () => {
    const combat = freshCombat();
    damagePillar(combat, combat.pillars[0]!, 100, 'gun');
    combat.pillars[1]!.health = 100;
    combat.pillars[2]!.health = 6; // cheapest intact pillar: 6 HP -> 2 hits
    const player = createInitialGameState().player;
    player.ammo = 0;
    combat.bombsRemaining = 0;
    expect(isMissionWinnable(combat, player)).toBe(false);

    const b1 = combat.playerBullets.items[0]!;
    b1.active = true;
    b1.damage = WEAPONS_CONFIG.bulletDamage;
    expect(inspectOrdnance(combat, player).liveBullets).toBe(1);
    expect(isMissionWinnable(combat, player)).toBe(false);

    const b2 = combat.playerBullets.items[1]!;
    b2.active = true;
    b2.damage = WEAPONS_CONFIG.bulletDamage;
    expect(inspectOrdnance(combat, player).liveBullets).toBe(2);
    expect(isMissionWinnable(combat, player)).toBe(true);
  });
});

describe('checkpoint safeguard and out_of_ordnance recovery', () => {
  it('never autosaves an unwinnable checkpoint', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    expect(mgr.getLastCheckpoint()).toBe('takeoff');
    const writesAtTakeoff = state.save.writeCount;
    expect(writesAtTakeoff).toBe(1);

    stripOrdnance(session);
    teleportAir(session, 0, 100, 975.778);
    session.step(FIXED_DT, makeInput());

    expect(session.flow.state).toBe('FORM_UP');
    expect(state.save.writeCount).toBe(writesAtTakeoff);
    expect(mgr.getLastCheckpoint()).toBe('takeoff');
    expect(state.mission.checkpointId).toBe('takeoff');
  });

  it('still autosaves winnable checkpoints for comparison', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    teleportAir(session, 0, 100, 975.778);
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('NAVIGATE');
    expect(mgr.getLastCheckpoint()).toBe('navigate');
    expect(state.save.writeCount).toBeGreaterThanOrEqual(3);
  });

  it('triggers out_of_ordnance when remaining ordnance cannot finish the bridge, and freezes flight', () => {
    const { state, session } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    teleportAir(session, 0, 100, 2500);
    damagePillar(session.combat, session.combat.pillars[0]!, 100, 'gun');
    stripOrdnance(session);
    session.takeEvents();

    session.step(FIXED_DT, makeInput({ pitch: 1, fire: true }));
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(state.mission.paused).toBe(false);
    expect(session.takeEvents().some((e) => e.type === 'ordnance_empty')).toBe(true);
    expect(hasLivePlayerProjectiles(session.combat)).toBe(false);

    const status = session.getOrdnanceStatus();
    expect(status.winnable).toBe(false);
    expect(status.intactPillars).toBe(2);
    expect(status.pillarsNeeded).toBe(1);
    expect(status.ammoRemaining).toBe(0);
    expect(status.bombsRemaining).toBe(0);

    const pos = { ...state.player.pos };
    const simBefore = state.mission.simTimeMs;
    const clockBefore = state.mission.missionTimeMs;
    stepFor(session, 0.5, makeInput({ pitch: 1, fire: true, bomb: true }));
    session.tickMissionClock(1000);
    expect(state.player.pos).toEqual(pos);
    expect(state.mission.simTimeMs).toBe(simBefore);
    expect(state.mission.missionTimeMs).toBe(clockBefore);
    expect(state.mission.screen).toBe('out_of_ordnance');
  });

  it('does not trigger while a bomb is still in flight; triggers once it misses', () => {
    const { state, session } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    teleportAir(session, 0, 100, 2500);
    damagePillar(session.combat, session.combat.pillars[0]!, 100, 'gun');
    state.player.ammo = 0;
    session.combat.bombsRemaining = 0;
    const bomb = session.combat.bombs.items[0]!;
    bomb.active = true;
    bomb.pos.x = 0;
    bomb.pos.y = 120;
    bomb.pos.z = 2500;
    bomb.prevPos.x = 0;
    bomb.prevPos.y = 120;
    bomb.prevPos.z = 2500;
    bomb.vel.x = 0;
    bomb.vel.y = 0;
    bomb.vel.z = 0;
    bomb.ttl = 0.05;

    expectedTrue: {
      session.step(FIXED_DT, makeInput());
      expect(state.mission.screen).toBe('mission');
      expect(hasLivePlayerProjectiles(session.combat)).toBe(true);
    }
    let guard = 0;
    while (state.mission.screen === 'mission' && guard < 120) {
      session.step(FIXED_DT, makeInput());
      guard += 1;
    }
    expect(hasLivePlayerProjectiles(session.combat)).toBe(false);
    expect(state.mission.screen).toBe('out_of_ordnance');
  });

  it('VOLTAR AO CHECKPOINT rewinds to the last winnable checkpoint with full ordnance, no death and no writes', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    teleportAir(session, 0, 100, 975.778);
    stepFor(session, 0.1, makeInput());
    expect(mgr.getLastCheckpoint()).toBe('navigate');
    const writes = state.save.writeCount;
    const deaths = state.mission.deathsAtCheckpoint;
    const lost = state.mission.pilotsLostThisMission;

    stripOrdnance(session);
    teleportAir(session, 0, 100, 2500);
    damagePillar(session.combat, session.combat.pillars[0]!, 100, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');

    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.checkpointId).toBe('navigate');
    expect(session.flow.state).toBe('NAVIGATE');
    expect(state.player.isDead).toBe(false);
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(session.combat.pillars.every((p) => !p.destroyed)).toBe(true);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
    expect(state.save.writeCount).toBe(writes);
    expect(state.mission.deathsAtCheckpoint).toBe(deaths);
    expect(state.mission.pilotsLostThisMission).toBe(lost);
    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(false);
  });

  it('REINICIAR MISSÃO restarts Mission 1 from takeoff in campaign with full ordnance', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    teleportAir(session, 0, 100, 2500);
    damagePillar(session.combat, session.combat.pillars[0]!, 100, 'gun');
    stripOrdnance(session);
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');

    expect(session.restartMissionFromOutOfOrdnance()).toBe(true);
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.campaignStarted).toBe(true);
    expect(session.flow.state).toBe('TAKEOFF');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(state.mission.checkpointId).toBe('takeoff');
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(state.player.isDead).toBe(false);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(session.combat.pillars.every((p) => !p.destroyed)).toBe(true);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.pilotsLostThisMission).toBe(0);
    expect(mgr.getLastCheckpoint()).toBe('takeoff');
    expect(state.save.writeCount).toBe(2);
  });

  it('REINICIAR MISSÃO in a direct QA run restarts cleanly without writing storage', () => {
    const { state, session, mgr, storage } = makeSession();
    session.beginDirectMission();
    const writes = state.save.writeCount;
    state.mission.invincible = true;
    teleportAir(session, 0, 100, 2500);
    stripOrdnance(session);
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');

    expect(session.restartMissionFromOutOfOrdnance()).toBe(true);
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.campaignStarted).toBe(false);
    expect(session.flow.state).toBe('TAKEOFF');
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
    expect(state.save.writeCount).toBe(writes);
    expect(mgr.loadSave()).toBeNull();
    expect(storage.keys()).toEqual([]);
  });

  it('death respawn restore always yields winnable full ordnance even after emptying ammo', () => {
    const { state, session } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    teleportAir(session, 0, 100, 2500);
    stripOrdnance(session);
    damagePillar(session.combat, session.combat.pillars[0]!, 100, 'bomb');
    session.killPlayer();
    stepFor(session, 2.0, makeInput());
    expect(state.mission.screen).toBe('mission');
    expect(state.player.isDead).toBe(false);
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
  });
});

describe('chapter ammunition limits', () => {
  it('counts shared blast damage on adjacent pillars only', () => {
    const combat = freshCombat();
    const player = createInitialGameState().player;
    player.ammo = 0;
    combat.bombsRemaining = 1;
    combat.pillars[0]!.health = combat.pillars[2]!.health = 58;
    expect(isMissionWinnable(combat, player)).toBe(false);
    combat.pillars[1]!.health = 58;
    expect(isMissionWinnable(combat, player)).toBe(true);
    combat.pillars[1]!.health = 75;
    expect(inspectOrdnance(combat, player, true).winnable).toBe(false);
    combat.pillars[0]!.health = 55;
    expect(inspectOrdnance(combat, player, true).winnable).toBe(true);
  });

  it('restores partial damage and exact weapons on rewind and Continue', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    state.player.ammo = WEAPONS_CONFIG.roundsPerVolley;
    session.combat.bombsRemaining = 1;
    session.combat.pillars[0]!.health = 20;
    teleportAir(session, 0, 100, 975.778);
    stepFor(session, 0.1);
    expect(mgr.getLastCheckpoint()).toBe('navigate');
    session.combat.bombsRemaining = 0;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    const resumed = createMissionSession(createInitialGameState(), { saveManager: mgr });
    resumed.bootToMenu();
    expect(resumed.continueFromMenu()).toBe(true);
    resumed.launchMission();
    for (const run of [session, resumed]) {
      expect(run.state.player.ammo).toBe(WEAPONS_CONFIG.roundsPerVolley);
      expect(run.combat.bombsRemaining).toBe(1);
      expect(run.combat.pillars[0]!.health).toBe(20);
      expect(run.getOrdnanceStatus().winnable).toBe(true);
    }
  });

  it('keeps the previous checkpoint if only a flying bomb can finish the bridge', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    stripOrdnance(session);
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'gun');
    const bomb = session.combat.bombs.items[0]!;
    Object.assign(bomb, { active: true, ttl: 3, pos: { x: 0, y: 500, z: 0 } });
    teleportAir(session, 0, 100, 975.778);
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('mission');
    expect(mgr.getLastCheckpoint()).toBe('takeoff');
    bomb.active = false;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');
  });

  it('counts both future gun objectives and only two of the three trucks', () => {
    const { state, session } = makeSession();
    session.newCampaign();
    session.launchMission();
    const { combat, flow } = session.prologue;
    state.player.ammo = 32;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(session.prologue.phase).toBe('APPROACH');
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    flow.phase = 'DISABLE_SUPPORT';
    combat.trucks[0]!.destroyed = true;
    state.player.ammo = WEAPONS_CONFIG.roundsPerVolley;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('mission');
    combat.trucks[1]!.destroyed = true;
    state.player.ammo = 0;
    session.step(FIXED_DT, makeInput());
    expect(session.prologue.phase).toBe('HANGAR_ATTACK');
    expect(state.mission.screen).toBe('mission');
    state.player.ammo = state.player.maxAmmo;
    combat.bombsRemaining = 0;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(state.mission.objectives.completed).toEqual([]);
  });

  it('allows four volleys with one midpoint bomb but rejects three', () => {
    const combat = freshCombat();
    const player = createInitialGameState().player;
    combat.bombsRemaining = 1;
    player.ammo = 4 * WEAPONS_CONFIG.roundsPerVolley;
    expect(isMissionWinnable(combat, player)).toBe(true);
    player.ammo -= WEAPONS_CONFIG.roundsPerVolley;
    expect(isMissionWinnable(combat, player)).toBe(false);
    const { blastRadius, maxDamage, minDamageRatio } = BOMB_CONFIG;
    const midpoint = { ...combat.pillars[1]!.pos, y: TARGETS_CONFIG.deckHitY };
    midpoint.z = (midpoint.z + combat.pillars[0]!.pos.z) / 2;
    applyBlastDamage(combat, midpoint, blastRadius, maxDamage, minDamageRatio, 'bomb');
    combat.bombsRemaining = 0;
    expect(isMissionWinnable(combat, player)).toBe(false);
    player.ammo += WEAPONS_CONFIG.roundsPerVolley;
    expect(isMissionWinnable(combat, player)).toBe(true);
  });
});
