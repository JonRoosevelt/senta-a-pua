import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG, WINGMEN_CONFIG } from '../src/combat/config.ts';
import { damagePillar } from '../src/combat/targets.ts';
import { spawnBomb, spawnBullet } from '../src/combat/weapons.ts';
import { stepWingmen } from '../src/combat/wingmen.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { PIAVE_RETURN } from '../src/mission/campaignRunways.ts';
import { applyMissionState, clearBanner, clearRadio, discoverGroup, MISSION_FLOW_CONFIG, playRadio, RADIO_LINES } from '../src/mission/missionFlow.ts';
import { runwayReturnTask } from '../src/mission/runwayReturn.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { landAtPiave, setPiaveWheelContact } from './piaveLandingFixture.ts';

const idle = createFlightInput();

function setup(storage = new MemoryStorage()) {
  const state = createInitialGameState();
  const save = new SaveManager(storage);
  const session = createMissionSession(state, { saveManager: save });
  session.newGame();
  session.launchMission();
  return { session, state, save, storage };
}

function stageEscape(session: MissionSession): void {
  const { state, combat, flow } = session;
  const { player } = state;
  expect(session.jumpToCheckpoint('target_run')).toBe(true);
  clearRadio(flow);
  clearBanner(flow);
  for (const pillar of combat.pillars.slice(0, TARGETS_CONFIG.bridgeDestroyThreshold)) {
    damagePillar(combat, pillar, pillar.maxHealth, 'bomb');
  }
  applyMissionState(state, 'EGRESS');
  flow.state = 'EGRESS';
  flow.firstHitCuePlayed = true;
  flow.trucksCuePlayed = true;
  player.pos = { x: 80, y: 120, z: MISSION_FLOW_CONFIG.egressExitZ };
  player.rotationDeg = { x: 0, y: 0, z: 0 };
  player.crashGraceTimer = 0;
}

function returnHome(session: MissionSession): void {
  stageEscape(session);
  session.step(FIXED_DT, idle);
  expect(session.flow.state).toBe('RETURN_TO_BASE');
}

function finishDeathDelay(session: MissionSession): void {
  while (session.respawnTimerSec > 0) session.step(FIXED_DT, idle);
}

describe('Piave runway return', () => {
  it('starts on the original heading and needs throttle even with touch assist', () => {
    const { session, state } = setup();
    state.mission.touchAssist = true;
    for (let elapsed = 0; elapsed < 3; elapsed += FIXED_DT) session.step(FIXED_DT, idle);
    expect(state.player).toMatchObject({ speed: 0, throttle: 0, isOnGround: true });
    expect(Math.abs(state.player.rotationDeg.y)).toBe(180);
    const takeoff = { ...idle, throttleDelta: 1, pitch: 1 };
    for (let elapsed = 0; elapsed < 20 && state.player.isOnGround; elapsed += FIXED_DT) {
      session.step(FIXED_DT, takeoff);
    }
    expect(state.player.isOnGround).toBe(false);
  });

  it('flies home with damage and ammunition, disarms the threats, and credits only the stop', () => {
    const { session, state, save } = setup();
    stageEscape(session);
    const { player, mission } = state;
    const { combat, flow } = session;
    player.pos.z += 300;
    session.step(FIXED_DT, idle);
    expect(flow.radio).toMatchObject(RADIO_LINES.discoverTrain);
    for (let elapsed = 0; elapsed <= RADIO_LINES.discoverTrain.durationSec + FIXED_DT; elapsed += FIXED_DT) {
      session.step(FIXED_DT, idle);
    }
    expect(flow.state).toBe('EGRESS');
    expect(flow.discovered).toEqual({ flak: true, train: true, trucks: true, fighters: true });
    expect(flow.radio).toBeNull();
    const radioSerial = flow.radioSerial;
    player.pos.z = MISSION_FLOW_CONFIG.egressExitZ;
    player.health = 61;
    player.ammo = 103;
    combat.bombsRemaining = 1;
    combat.fighter.active = true;
    combat.fighter.pos = { x: 500, y: 150, z: 1900 };
    const away = { x: 500, y: 150, z: 1800 };
    const stationary = { x: 0, y: 0, z: 0 };
    spawnBullet(combat.playerBullets, away, stationary, 10, 1);
    spawnBullet(combat.enemyBullets, away, stationary, 10, 1000);
    spawnBomb(combat.bombs, player);
    const revision = session.piaveRunwaySpawnRevision;

    session.step(FIXED_DT, idle);
    expect(session.flow.state).toBe('RETURN_TO_BASE');
    expect(session.piaveRunwaySpawnRevision).toBe(revision);
    expect(player.pos.z).toBeCloseTo(MISSION_FLOW_CONFIG.egressExitZ + player.velocity.z * FIXED_DT);
    expect(flow.radio).toMatchObject(RADIO_LINES.returnToBase);
    expect(flow.radioSerial).toBe(radioSerial + 1);
    expect(session.flow.banner).toBeNull();
    expect(combat.fighter.active).toBe(false);
    expect(combat.wingmen.every((w) => w.active)).toBe(true);
    expect([...combat.playerBullets.items, ...combat.enemyBullets.items, ...combat.bombs.items, ...combat.flakShells]
      .every((round) => !round.active)).toBe(true);

    const points = mission.score;
    const writes = state.save.writeCount;
    for (let elapsed = 0; elapsed < 4; elapsed += FIXED_DT) {
      session.step(FIXED_DT, { ...idle, fire: true, bomb: true });
    }
    expect(flow.radio).toBeNull();
    expect(flow.radioSerial).toBe(radioSerial + 1);
    expect(player).toMatchObject({ health: 61, ammo: 103 });
    expect(combat.bombsRemaining).toBe(1);
    expect(combat.fighter.active).toBe(false);
    expect(state.save.writeCount).toBe(writes);
    expect(save.loadSave()?.progress?.phase).toBe('RETURN_TO_BASE');
    expect(session.takeEvents().some((event) => event.type === 'mission_complete')).toBe(false);

    landAtPiave(session);
    session.step(FIXED_DT, idle);
    expect(session.takeEvents().filter((event) => event.type === 'mission_complete')).toHaveLength(1);
    expect(state.save.writeCount).toBe(writes + 1);
    expect(mission.score).toBe(points);
    expect(save.readStatus().completed).toBe(true);
  });

  it('lets an on-air discovery finish and clears the pilot without playing a queued attack order', () => {
    const { session, state, save } = setup();
    stageEscape(session);
    const { flow } = session;
    state.player.pos.z += 300;
    session.step(FIXED_DT, idle);
    expect(flow.state).toBe('EGRESS');
    expect(flow.radio).toMatchObject(RADIO_LINES.discoverTrain);
    const discovery = flow.radio;
    const radioSerial = flow.radioSerial;
    playRadio(flow, RADIO_LINES.attack);
    expect(flow.queuedRadio).toEqual([RADIO_LINES.attack]);

    state.player.pos.z = MISSION_FLOW_CONFIG.egressExitZ;
    session.step(FIXED_DT, idle);
    expect(flow.state).toBe('RETURN_TO_BASE');
    expect(flow.radio).toBe(discovery);
    expect(flow.radioSerial).toBe(radioSerial);
    expect(flow.queuedRadio).toEqual([RADIO_LINES.returnToBase]);

    for (let elapsed = 0; elapsed <= RADIO_LINES.discoverTrain.durationSec && flow.radio === discovery; elapsed += FIXED_DT) {
      session.step(FIXED_DT, idle);
    }
    expect(flow.radio).toMatchObject(RADIO_LINES.returnToBase);
    expect(flow.radioSerial).toBe(radioSerial + 1);
    expect(flow.queuedRadio).toEqual([]);
    expect(session.getDebrief()).toBeNull();
    expect(save.readStatus().completed).toBe(false);
    expect(session.takeEvents().some((event) => event.type === 'mission_complete')).toBe(false);
  });

  it.each(['discovered', 'promoted', 'queued'] as const)('finishes train discovery %s on the gate tick before one clearance', (selection) => {
    const { session, state } = setup();
    stageEscape(session);
    const { flow } = session;
    expect(flow.discovered.train).toBe(false);
    expect(flow.radio).toBeNull();
    if (selection === 'promoted') {
      playRadio(flow, RADIO_LINES.egress);
      flow.radio!.remainingSec = FIXED_DT;
      discoverGroup(flow, 'train', RADIO_LINES.discoverTrain);
      playRadio(flow, RADIO_LINES.firstHit);
      expect(flow.queuedRadio).toEqual([RADIO_LINES.discoverTrain, RADIO_LINES.firstHit]);
    } else if (selection === 'queued') {
      playRadio(flow, RADIO_LINES.egress);
      playRadio(flow, RADIO_LINES.attack);
    }
    state.player.pos.z += state.player.speed * FIXED_DT / 2;
    const serial = flow.radioSerial;
    session.step(FIXED_DT, idle);

    expect(flow.state).toBe('RETURN_TO_BASE');
    expect(state.player.pos.z).toBeLessThanOrEqual(MISSION_FLOW_CONFIG.egressExitZ);
    expect(flow.discovered.train).toBe(true);
    if (selection !== 'promoted') expect(flow.discoveryAtSec.train).toBe(flow.missionElapsedSec);
    if (selection === 'queued') {
      expect(flow.radio).toMatchObject(RADIO_LINES.egress);
      expect(flow.queuedRadio).toEqual([RADIO_LINES.discoverTrain, RADIO_LINES.returnToBase]);
      expect(flow.radioSerial).toBe(serial);
      for (let frame = 0; frame <= Math.ceil(RADIO_LINES.egress.durationSec / FIXED_DT); frame++) {
        if (flow.radio?.id !== RADIO_LINES.egress.id) break;
        session.step(FIXED_DT, idle);
      }
    }
    expect(flow.radio).toMatchObject({ ...RADIO_LINES.discoverTrain, remainingSec: RADIO_LINES.discoverTrain.durationSec });
    expect(flow.queuedRadio).toEqual([RADIO_LINES.returnToBase]);
    expect(flow.radioSerial).toBe(serial + 1);

    for (let frame = 0; frame <= Math.ceil(RADIO_LINES.discoverTrain.durationSec / FIXED_DT); frame++) {
      if (flow.radio?.id !== RADIO_LINES.discoverTrain.id) break;
      session.step(FIXED_DT, idle);
    }
    expect(flow.radio).toMatchObject(RADIO_LINES.returnToBase);
    expect(flow.radio?.captionOnly).toBeFalsy();
    expect(flow.radio?.text).toBe('Jambock, pista livre para pouso.');
    expect(flow.queuedRadio).toEqual([]);
    expect(flow.radioSerial).toBe(serial + 2);
  });

  it('replaces an attack order still on air when the player escapes', () => {
    const { session } = setup();
    stageEscape(session);
    const { flow } = session;
    discoverGroup(flow, 'train');
    playRadio(flow, RADIO_LINES.firstHit);
    expect(flow.radio).toMatchObject(RADIO_LINES.firstHit);
    const radioSerial = flow.radioSerial;

    session.step(FIXED_DT, idle);
    expect(flow.state).toBe('RETURN_TO_BASE');
    expect(flow.radio).toMatchObject(RADIO_LINES.returnToBase);
    expect(flow.radioSerial).toBe(radioSerial + 1);
    expect(flow.queuedRadio).toEqual([]);
    expect(session.getDebrief()).toBeNull();
  });

  it('flies escorts out of the landing corridor before retiring them at a distance', () => {
    const { session, state } = setup();
    stageEscape(session);
    const escort = session.combat.wingmen[0]!;
    const start = { ...escort.pos };
    session.step(FIXED_DT, idle);
    expect(session.flow.state).toBe('RETURN_TO_BASE');
    expect(escort.active).toBe(true);
    expect(escort.prevPos).toEqual(start);
    expect(escort.pos).not.toEqual(start);

    for (let elapsed = 0; elapsed < 4; elapsed += FIXED_DT) session.step(FIXED_DT, idle);
    expect(escort.pos.x).toBeGreaterThan(start.x + PIAVE_RETURN.runway.width);
    expect(escort.active).toBe(true);

    const player = state.player;
    const distance = () => Math.hypot(escort.pos.x - player.pos.x, escort.pos.z - player.pos.z);
    const retireDistance = WINGMEN_CONFIG.departure.retireDistance;
    for (let elapsed = 0; elapsed < 220 && escort.active; elapsed += FIXED_DT) {
      expect(distance()).toBeLessThan(retireDistance);
      stepWingmen(session.combat.wingmen, state, 'RETURN_TO_BASE', FIXED_DT);
    }
    expect(escort.active).toBe(false);
    expect(distance()).toBeGreaterThanOrEqual(retireDistance);
  });

  it('lets active clearance finish during safe rollout', () => {
    const { session } = setup();
    returnHome(session);
    clearRadio(session.flow);
    playRadio(session.flow, RADIO_LINES.returnToBase);
    const active = session.flow.radio;
    setPiaveWheelContact(session);
    session.step(FIXED_DT, idle);
    expect(session.flow.runwayReturn.phase).toBe('rollout');
    expect(session.flow.radio).toBe(active);
    for (let t = 0; t < RADIO_LINES.returnToBase.durationSec; t += FIXED_DT) session.step(FIXED_DT, idle);
    expect(session.flow.radio).toBeNull();
  });

  it('cancels active clearance at touchdown and keeps the boundary warning', () => {
    const { session } = setup();
    returnHome(session);
    const { flow } = session;
    clearRadio(flow);
    playRadio(flow, RADIO_LINES.returnToBase);
    playRadio(flow, RADIO_LINES.outOfBounds);
    setPiaveWheelContact(session);
    session.step(FIXED_DT, idle);
    expect(flow.runwayReturn.phase).toBe('rollout');
    expect(flow.radio).toMatchObject(RADIO_LINES.outOfBounds);
    expect(session.getDebrief()).toBeNull();
  });

  it('calls for power while a level late final still has 100 m of pavement', () => {
    const { session, state } = setup();
    returnHome(session);
    const { runway, startZ, final } = PIAVE_RETURN;
    const { player } = state;
    player.pos = { x: runway.center.x, y: runway.center.y + FLIGHT_CONFIG.wheelHeight + 15, z: runway.center.z };
    player.rotationDeg = { x: 0, y: runway.headingDeg, z: 0 };
    player.speed = final.speed;
    player.throttle = final.throttle;
    session.step(FIXED_DT, idle);
    expect(session.flow.runwayReturn.phase).toBe('final');

    expect(session.flow.queuedRadio).toContainEqual(RADIO_LINES.returnToBase);
    player.pos.z = startZ + 100;
    expect(runwayReturnTask(runway, session.flow.runwayReturn, player)).toContain('Potência máxima');
    session.step(FIXED_DT, idle);
    expect(session.flow.runwayReturn.phase).toBe('go_around');
    expect(session.flow.radio).toMatchObject(RADIO_LINES.discoverTrain);
    expect(session.flow.queuedRadio).toEqual([]);
    expect(player.isOnGround).toBe(false);
  });

  it('counts a lethal shot on the escape tick before entering the return', () => {
    const { session, state, save } = setup();
    stageEscape(session);
    const { player } = state;
    const hit = { ...player.pos, z: player.pos.z - player.speed * FIXED_DT };
    spawnBullet(session.combat.enemyBullets, hit, { x: 0, y: 0, z: 0 }, 1, player.maxHealth);
    session.step(FIXED_DT, idle);
    expect(player.isDead).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(session.flow.state).toBe('EGRESS');
    expect(save.loadSave()?.progress?.phase).not.toBe('RETURN_TO_BASE');
  });

  it('repeats the western circuit without rewriting the final or replenishing the aircraft', () => {
    const { session, state, storage } = setup();
    const { player, mission } = state;
    returnHome(session);
    player.health = 47;
    player.ammo = 72;
    session.combat.bombsRemaining = 0;
    const score = mission.score;
    const disk = storage.dump();

    for (let lap = 0; lap < 2; lap++) {
      Object.assign(player.pos, { x: 0, y: 130, z: PIAVE_RETURN.endZ - 110 });
      player.speed = 44;
      session.step(FIXED_DT, idle);
      expect(session.flow.runwayReturn.phase).toBe('go_around');
      for (const target of PIAVE_RETURN.circuit) {
        Object.assign(player.pos, target, { y: 200 });
        player.speed = 40;
        player.throttle = PIAVE_RETURN.final.throttle;
        player.rotationDeg = { x: 0, y: PIAVE_RETURN.runway.headingDeg, z: 0 };
        session.step(FIXED_DT, idle);
      }
      expect(session.flow.runwayReturn.phase).toBe('final');
    }
    expect(player).toMatchObject({ health: 47, ammo: 72, isDead: false });
    expect(session.combat.bombsRemaining).toBe(0);
    expect(mission).toMatchObject({ score, deathsAtCheckpoint: 0 });
    expect(storage.dump()).toEqual(disk);
  });

  it.each(['apron', 'overrun', 'hard contact'] as const)('rejects %s and retries from final', (kind) => {
    const { session, state, save } = setup();
    returnHome(session);
    const { player, mission } = state;
    const { runway, startZ } = PIAVE_RETURN;
    if (kind === 'overrun') {
      setPiaveWheelContact(session);
      session.step(FIXED_DT, idle);
      player.pos.z = startZ + 0.01;
    } else {
      setPiaveWheelContact(session, kind === 'apron' ? runway.center.x + runway.width * 0.75 : runway.center.x);
      if (kind === 'hard contact') player.rotationDeg.x = -20;
    }
    session.step(FIXED_DT, idle);
    expect(player.isDead).toBe(true);
    expect(mission.deathsAtCheckpoint).toBe(1);
    expect(save.readStatus().completed).toBe(false);
    finishDeathDelay(session);
    expect(player.pos).toEqual(PIAVE_RETURN.final.pos);
    expect(session.combat.wingmen.every((w) => !w.active)).toBe(true);
    expect(player).toMatchObject({ health: player.maxHealth, ammo: player.maxAmmo, isDead: false });
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(session.flow.runwayReturn.phase).toBe('final');
    expect(save.loadSave()?.deaths_at_checkpoint).toBe(1);
  });

  it('restores legacy active final progress and preserves retry deaths through pause and R', () => {
    const { session, state, save } = setup();
    returnHome(session);
    session.killPlayer();
    const old = save.loadSave()!;
    expect(old.progress?.phase).toBe('RETURN_TO_BASE');
    expect(save.saveSnapshot({ ...old, player: { ...old.player, position: [0, 140, 600], speed: 60 } })).toBe(true);

    const restored = createMissionSession(createInitialGameState(), { saveManager: save });
    restored.bootToMenu();
    expect(restored.continueFromMenu()).toBe(true);
    const { player, mission } = restored.state;
    expect(mission).toMatchObject({ screen: 'mission', deathsAtCheckpoint: 1, score: state.mission.score });
    expect(restored.combat.pillars.filter((p) => p.destroyed)).toHaveLength(TARGETS_CONFIG.bridgeDestroyThreshold);
    expect(restored.combat.attackStarted).toBe(false);
    expect(player.pos).toEqual(PIAVE_RETURN.final.pos);
    expect(player.throttle).toBe(PIAVE_RETURN.final.throttle);
    expect(restored.combat.wingmen.every((w) => !w.active)).toBe(true);
    const writes = restored.state.save.writeCount;

    restored.step(FIXED_DT, { ...idle, reset: true, pitch: 1, throttleDelta: 1 });
    expect(player.pos).toEqual(PIAVE_RETURN.final.pos);
    expect(restored.pause()).toBe(true);
    expect(restored.restartCheckpointFromPause()).toBe(true);
    expect(restored.state.save.writeCount).toBe(writes);
    expect(mission.deathsAtCheckpoint).toBe(1);
    for (let attempt = 0; attempt < 2; attempt++) {
      restored.killPlayer();
      finishDeathDelay(restored);
    }
    expect(mission.pilotIndex).toBe(1);
    expect(mission.deathsAtCheckpoint).toBe(0);
    expect(player.pos).toEqual(PIAVE_RETURN.final.pos);
  });

  it('rejects pause, checkpoint restart and direct resets during the last pilot crash', () => {
    const { session, state, save } = setup();
    returnHome(session);
    const { mission, player } = state;
    mission.pilotIndex = WORLD_CONFIG.mission.totalPilots - 1;
    mission.pilotsRemaining = 1;
    for (let death = 1; death < mission.maxDeathsAtCheckpoint; death += 1) {
      session.killPlayer();
      finishDeathDelay(session);
    }
    session.killPlayer();
    expect(mission.pilotsRemaining).toBe(0);
    expect(session.pause()).toBe(false);
    expect(session.togglePause()).toBe(false);
    expect(session.restartCheckpointFromPause()).toBe(false);
    expect(session.jumpToCheckpoint('takeoff')).toBe(false);
    session.resetAircraftToPhaseSpawn();
    session.launchMission();
    session.step(FIXED_DT, { ...idle, reset: true });
    expect(player.isDead).toBe(true);
    expect(session.respawnTimerSec).toBeGreaterThan(0);
    finishDeathDelay(session);
    expect(mission.screen).toBe('game_over');
    expect(player.isDead).toBe(true);
    expect(save.readStatus().completed).toBe(false);
  });

  it('keeps pre-final replay deaths, target state and score away from the campaign save', () => {
    const { save, storage } = setup();
    const before = storage.dump();
    const session = createMissionSession(createInitialGameState(), { saveManager: save, previewMissions: true });
    session.bootToMenu();
    expect(session.startChapterReplay('piave')).toBe(true);
    session.launchMission();
    const { mission, player } = session.state;
    const { runway, endZ } = PIAVE_RETURN;
    for (let death = 1; death <= mission.maxDeathsAtCheckpoint; death += 1) {
      player.pos.x = runway.center.x;
      player.pos.z = endZ + 1;
      session.step(FIXED_DT, idle);
      expect(player.isDead).toBe(true);
      finishDeathDelay(session);
      expect(player.isDead).toBe(false);
      expect(mission.deathsAtCheckpoint).toBe(death % mission.maxDeathsAtCheckpoint);
    }
    expect(mission.pilotIndex).toBe(1);
    expect(mission.pilotsLostThisMission).toBe(1);

    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    const north = () => session.combat.pillars.find(({ id }) => id === 'pillar_north')!;
    expect(damagePillar(session.combat, north(), north().maxHealth, 'bomb')).toBe(true);
    session.step(FIXED_DT, idle);
    expect(mission.score).toBe(1);
    const objectives = mission.objectives;
    session.killPlayer();
    finishDeathDelay(session);
    expect(north().destroyed).toBe(true);
    expect(mission.objectives).toEqual(objectives);
    expect(mission.deathsAtCheckpoint).toBe(1);
    expect(mission.pilotIndex).toBe(1);
    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(damagePillar(session.combat, north(), north().maxHealth, 'bomb')).toBe(false);
    session.step(FIXED_DT, idle);
    expect(mission).toMatchObject({ score: 1, deathsAtCheckpoint: 1, pilotsLostThisMission: 1 });
    expect(storage.dump()).toEqual(before);
  });

  it('keeps the previous save when final cannot be written and still retries final locally', () => {
    class RejectFinal extends MemoryStorage {
      override setItem(key: string, value: string): void {
        if (value.includes('"phase":"RETURN_TO_BASE"')) throw new Error('Final save failed');
        super.setItem(key, value);
      }
    }
    const { session, storage } = setup(new RejectFinal());
    const previous = storage.dump();
    returnHome(session);
    expect(session.state.save.lastWriteOk).toBe(false);
    session.killPlayer();
    finishDeathDelay(session);
    expect(session.state.player.pos).toEqual(PIAVE_RETURN.final.pos);
    expect(storage.dump()).toEqual(previous);
  });

  it('retries and completes Preview Piave without changing either storage key', () => {
    const { save, storage } = setup();
    save.unlockNextChapter('suffolk');
    const before = storage.dump();
    const session = createMissionSession(createInitialGameState(), { saveManager: save, previewMissions: true });
    session.bootToMenu();
    expect(session.startChapterReplay('piave')).toBe(true);
    session.launchMission();
    returnHome(session);
    session.killPlayer();
    finishDeathDelay(session);
    expect(session.state.player.pos).toEqual(PIAVE_RETURN.final.pos);
    landAtPiave(session);
    expect(storage.dump()).toEqual(before);
  });
});
