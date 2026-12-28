import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { CheckpointRegistry } from '../src/mission/checkpoints.ts';
import { playRadio, RADIO_LINES } from '../src/mission/missionFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';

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
}

function flyToFormUp(session: MissionSession): void {
  teleportAir(session, 0, 40, 600, 180);
  stepFor(session, 0.1, makeInput());
}

function flyToNavigate(session: MissionSession): void {
  teleportAir(session, 0, 100, 975.778, 180);
  stepFor(session, 0.1, makeInput());
}

function launchNewGame(session: MissionSession): void {
  session.newGame();
  session.launchMission();
}

describe('Pause state gating', () => {
  it('togglePause/pause/resume only act while flying the mission', () => {
    const { state, session } = makeSession();
    // Menu
    expect(state.mission.screen).toBe('menu');
    expect(session.togglePause()).toBe(false);
    expect(session.pause()).toBe(false);
    expect(session.resume()).toBe(false);
    expect(state.mission.paused).toBe(false);

    // Briefing
    session.newGame();
    expect(state.mission.screen).toBe('briefing');
    expect(session.togglePause()).toBe(false);
    expect(session.pause()).toBe(false);
    expect(state.mission.paused).toBe(false);

    // Mission
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(session.pause()).toBe(true);
    expect(state.mission.paused).toBe(true);
    expect(session.pause()).toBe(false);
    expect(session.togglePause()).toBe(false);
    expect(state.mission.paused).toBe(false);
    expect(session.togglePause()).toBe(true);
    expect(state.mission.paused).toBe(true);
    expect(session.resume()).toBe(true);
    expect(state.mission.paused).toBe(false);
    expect(session.resume()).toBe(false);
    expect(session.togglePause()).toBe(true);

    // Leaving the mission through the menu action clears pause.
    session.returnToMenu();
    expect(state.mission.paused).toBe(false);
    expect(state.mission.screen).toBe('menu');
    expect(session.togglePause()).toBe(false);
  });

  it('rejects pause actions on debrief, game_over and briefing screens', () => {
    const { state, session } = makeSession();
    for (const screen of ['briefing', 'debrief', 'game_over', 'victory'] as const) {
      state.mission.screen = screen;
      state.mission.paused = false;
      expect(session.togglePause()).toBe(false);
      expect(session.pause()).toBe(false);
      expect(state.mission.paused).toBe(false);
      expect(session.restartCheckpointFromPause()).toBe(false);
      session.returnToMenuFromPause();
      expect(state.mission.screen).toBe(screen);
    }
  });

  it('resets paused on new game, continue, launch and return to menu', () => {
    const { state, session } = makeSession();
    session.newGame();
    state.mission.paused = true;
    session.launchMission();
    expect(state.mission.paused).toBe(false);
    expect(state.mission.screen).toBe('mission');

    session.pause();
    expect(state.mission.paused).toBe(true);
    session.newGame();
    expect(state.mission.paused).toBe(false);

    state.mission.paused = true;
    session.returnToMenu();
    expect(state.mission.paused).toBe(false);
    expect(state.mission.screen).toBe('menu');
  });
});

describe('Pause freezes simulation and timers', () => {
  it('step() is a no-op while paused and resumes cleanly', () => {
    const { state, session } = makeSession();
    launchNewGame(session);
    stepFor(session, 0.5, makeInput({ throttleDelta: 1 }));
    expect(session.flow.radio).not.toBeNull();
    expect(state.mission.simTimeMs).toBeGreaterThan(0);

    const frozen = {
      pos: { ...state.player.pos },
      rot: { ...state.player.rotationDeg },
      velocity: { ...state.player.velocity },
      speed: state.player.speed,
      throttle: state.player.throttle,
      propAngle: state.player.propAngle,
      simTimeMs: state.mission.simTimeMs,
      missionTimeMs: state.mission.missionTimeMs,
      elapsed: session.flow.missionElapsedSec,
      stateTimer: session.flow.stateTimerSec,
      radioRemaining: session.flow.radio?.remainingSec ?? 0,
      combatTime: session.combat.timeSec,
      reserve: session.combat.stats,
    };

    session.takeEvents();
    expect(session.pause()).toBe(true);
    session.tickMissionClock(1000);
    stepFor(session, 2, makeInput({ throttleDelta: 1, pitch: 0.8, fire: true, bomb: true }));

    expect(state.mission.simTimeMs).toBe(frozen.simTimeMs);
    expect(state.mission.missionTimeMs).toBe(frozen.missionTimeMs);
    expect(state.player.pos).toEqual(frozen.pos);
    expect(state.player.rotationDeg).toEqual(frozen.rot);
    expect(state.player.velocity).toEqual(frozen.velocity);
    expect(state.player.speed).toBe(frozen.speed);
    expect(state.player.throttle).toBe(frozen.throttle);
    expect(state.player.propAngle).toBe(frozen.propAngle);
    expect(session.flow.missionElapsedSec).toBe(frozen.elapsed);
    expect(session.flow.stateTimerSec).toBe(frozen.stateTimer);
    expect(session.flow.radio?.remainingSec).toBe(frozen.radioRemaining);
    expect(session.combat.timeSec).toBe(frozen.combatTime);
    expect(session.combat.stats.volleysFired).toBe(frozen.reserve.volleysFired);
    expect(session.combat.stats.bombsDropped).toBe(frozen.reserve.bombsDropped);
    expect(session.takeEvents()).toEqual([]);

    expect(session.resume()).toBe(true);
    session.tickMissionClock(250);
    stepFor(session, 0.5, makeInput({ throttleDelta: 1 }));
    expect(state.mission.missionTimeMs).toBe(frozen.missionTimeMs + 250);
    expect(state.mission.simTimeMs).toBeCloseTo(frozen.simTimeMs + 500, 3);
    expect(session.flow.missionElapsedSec).toBeGreaterThan(frozen.elapsed);
    expect(session.flow.radio?.remainingSec ?? 0).toBeLessThan(frozen.radioRemaining);
    expect(state.player.pos.z).not.toBe(frozen.pos.z);
    expect(state.player.propAngle).not.toBe(frozen.propAngle);
  });

  it('freezes combat, train and radio during TARGET_RUN and resumes cleanly', () => {
    const { state, session } = makeSession();
    launchNewGame(session);
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    expect(session.flow.radio).toBeNull();
    playRadio(session.flow, RADIO_LINES.targetRun);
    stepFor(session, 1, makeInput());
    expect(session.flow.state).toBe('TARGET_RUN');
    const train = session.combat.train;
    expect(train.started).toBe(true);
    const before = {
      headZ: train.headZ,
      locoZ: session.combat.train.loco.pos.z,
      combatTime: session.combat.timeSec,
      radio: session.flow.radio?.remainingSec ?? 0,
      banner: session.flow.banner?.remainingSec ?? 0,
      elapsed: session.flow.missionElapsedSec,
      simTimeMs: state.mission.simTimeMs,
    };

    session.pause();
    stepFor(session, 3, makeInput());
    expect(session.combat.train.headZ).toBe(before.headZ);
    expect(session.combat.train.loco.pos.z).toBe(before.locoZ);
    expect(session.combat.timeSec).toBe(before.combatTime);
    expect(session.flow.radio?.remainingSec ?? 0).toBe(before.radio);
    expect(session.flow.banner?.remainingSec ?? 0).toBe(before.banner);
    expect(session.flow.missionElapsedSec).toBe(before.elapsed);
    expect(state.mission.simTimeMs).toBe(before.simTimeMs);

    session.resume();
    stepFor(session, 0.1, makeInput());
    expect(session.combat.train.headZ).toBeGreaterThan(before.headZ);
    expect(session.combat.timeSec).toBeGreaterThan(before.combatTime);
    expect(session.flow.radio?.remainingSec ?? 1).toBeLessThan(before.radio);
    expect(session.flow.missionElapsedSec).toBeGreaterThan(before.elapsed);
  });

  it('rejects pause during the fatal hold and respawns automatically', () => {
    const { state, session } = makeSession();
    launchNewGame(session);
    stepFor(session, 0.2, makeInput());
    session.killPlayer();
    expect(state.player.isDead).toBe(true);
    expect(state.mission.screen).toBe('mission');
    stepFor(session, 0.5, makeInput());
    const respawnBefore = session.respawnTimerSec;
    expect(respawnBefore).toBeGreaterThan(0);
    const simBefore = state.mission.simTimeMs;

    expect(session.pause()).toBe(false);
    expect(state.mission.paused).toBe(false);
    stepFor(session, 0.25, makeInput());
    expect(state.player.isDead).toBe(true);
    expect(session.respawnTimerSec).toBeGreaterThan(0);
    expect(session.respawnTimerSec).toBeLessThan(respawnBefore);
    expect(state.mission.simTimeMs).toBeGreaterThan(simBefore);
    expect(state.mission.screen).toBe('mission');

    stepFor(session, 1, makeInput());
    expect(state.player.isDead).toBe(false);
    expect(session.respawnTimerSec).toBe(0);
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: 'Decolagem' });
  });
});

describe('Pause menu actions', () => {
  it('restartCheckpointFromPause restores the saved campaign snapshot without any write or death', () => {
    const { state, session, storage, mgr } = makeSession();
    launchNewGame(session);
    flyToFormUp(session);
    flyToNavigate(session);
    expect(session.flow.state).toBe('NAVIGATE');
    expect(state.mission.checkpointId).toBe('navigate');
    const snapshot = mgr.loadSave()!;
    expect(snapshot.checkpoint_id).toBe('navigate');

    stepFor(session, 1.5, makeInput());
    state.player.health = 37;
    state.mission.deathsAtCheckpoint = 1;
    const savedBytes = storage.dump();
    const writes = state.save.writeCount;

    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.paused).toBe(false);
    expect(state.mission.state).toBe('NAVIGATE');
    expect(state.mission.checkpointId).toBe('navigate');
    expect(session.flow.state).toBe('NAVIGATE');
    expect(session.flow.radio).toBeNull();
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: 'Navegação' });
    expect(state.player.pos.x).toBeCloseTo(snapshot.player.position[0], 3);
    expect(state.player.pos.y).toBeCloseTo(snapshot.player.position[1], 3);
    expect(state.player.pos.z).toBeCloseTo(snapshot.player.position[2], 3);
    expect(state.player.speed).toBeCloseTo(snapshot.player.speed, 3);
    expect(state.player.health).toBe(snapshot.player.health);
    expect(state.player.isDead).toBe(false);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(state.mission.deathsTotal).toBe(0);
    expect(storage.dump()).toEqual(savedBytes);
    expect(state.save.writeCount).toBe(writes);

    stepFor(session, 0.5, makeInput());
    expect(session.flow.state).toBe('NAVIGATE');
  });

  it('restartCheckpointFromPause in a direct run respawns at the current checkpoint spawn without writes', () => {
    const { state, session, storage } = makeSession();
    session.beginDirectMission();
    expect(state.mission.campaignStarted).toBe(false);
    expect(session.jumpToCheckpoint('form_up')).toBe(true);
    stepFor(session, 0.5, makeInput({ throttleDelta: 1 }));
    state.player.health = 22;
    const bytes = storage.dump();
    const writes = state.save.writeCount;

    session.pause();
    expect(session.restartCheckpointFromPause()).toBe(true);
    const def = CheckpointRegistry.getById('form_up')!;
    expect(state.mission.paused).toBe(false);
    expect(state.mission.checkpointId).toBe('form_up');
    expect(state.mission.state).toBe('FORM_UP');
    expect(session.flow.state).toBe('FORM_UP');
    expect(session.flow.radio).toBeNull();
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: def.displayName });
    expect(state.player.pos.x).toBeCloseTo(def.spawnPosition.x, 3);
    expect(state.player.pos.y).toBeCloseTo(def.spawnPosition.y, 3);
    expect(state.player.pos.z).toBeCloseTo(def.spawnPosition.z, 3);
    expect(state.player.speed).toBeCloseTo(def.spawnSpeed, 3);
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(storage.dump()).toEqual(bytes);
    expect(state.save.writeCount).toBe(writes);
  });

  it('restartCheckpointFromPause falls back to takeoff when no valid enabled checkpoint is current', () => {
    const { state, session, storage } = makeSession();
    session.beginDirectMission();
    session.jumpToCheckpoint('navigate');
    state.player.health = 15;
    session.pause();
    state.mission.checkpointId = 'egress';
    const bytes = storage.dump();

    expect(session.restartCheckpointFromPause()).toBe(true);
    const takeoff = CheckpointRegistry.getById('takeoff')!;
    expect(state.mission.paused).toBe(false);
    expect(state.mission.checkpointId).toBe('takeoff');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: takeoff.displayName });
    expect(session.flow.radio).toBeNull();
    expect(state.player.pos.z).toBeCloseTo(takeoff.spawnPosition.z, 3);
    expect(state.player.pos.y).toBeCloseTo(takeoff.spawnPosition.y, 3);
    expect(state.player.isOnGround).toBe(true);
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(storage.dump()).toEqual(bytes);
    // Takeoff radio only plays on clean mission start, not on checkpoint restart.
    expect(session.flow.radio).toBeNull();
  });

  it('restartCheckpointFromPause respawns at the current checkpoint when the campaign save is missing', () => {
    const { state, session, storage, mgr } = makeSession();
    launchNewGame(session);
    flyToFormUp(session);
    expect(state.mission.checkpointId).toBe('form_up');
    // Wipe the save behind the session's back (storage cleared externally).
    storage.removeItem(mgr.key);
    state.player.health = 12;
    session.pause();
    expect(state.mission.campaignStarted).toBe(true);

    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(state.mission.paused).toBe(false);
    expect(state.mission.state).toBe('FORM_UP');
    expect(state.mission.checkpointId).toBe('form_up');
    const def = CheckpointRegistry.getById('form_up')!;
    expect(state.player.pos.z).toBeCloseTo(def.spawnPosition.z, 3);
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: def.displayName });
  });

  it('returnToMenuFromPause clears pause, returns to the title menu and refreshes Continue', () => {
    const { state, session, storage } = makeSession();
    launchNewGame(session);
    flyToFormUp(session);
    const bytes = storage.dump();

    session.pause();
    session.returnToMenuFromPause();
    expect(state.mission.paused).toBe(false);
    expect(state.mission.screen).toBe('menu');
    expect(state.save.continueVisible).toBe(true);
    expect(state.save.invalidSaveNotice).toBe(false);
    expect(storage.dump()).toEqual(bytes);
    expect(session.continueFromMenu()).toBe(true);
    expect(state.mission.screen).toBe('briefing');
    expect(state.mission.paused).toBe(false);
    session.launchMission();
    expect(session.flow.state).toBe('FORM_UP');
    const overlay = buildHudOverlay(state, session.combat, session.flow, new PerspectiveCamera(), 640, 320, 0);
    expect(overlay.task).toEqual({ label: 'Entrar em formação', detail: '' });
    expect(overlay.primaryObjectives.find(({ id }) => id === 'takeoff')?.done).toBe(true);
  });
});

describe('SoundEngine pause', () => {
  it('tracks pause state without an AudioContext and keeps mute independent', () => {
    const sound = new SoundEngine();
    expect(sound.isPaused).toBe(false);
    expect(sound.isMuted).toBe(false);

    sound.setPaused(true);
    expect(sound.isPaused).toBe(true);
    expect(() =>
      sound.handleEvents([{ type: 'ui_confirm' }, { type: 'radio', id: RADIO_LINES.takeoff.id }]),
    ).not.toThrow();
    expect(sound.toggleMute()).toBe(true);
    expect(sound.isMuted).toBe(true);
    expect(sound.isPaused).toBe(true);

    sound.setPaused(false);
    expect(sound.isPaused).toBe(false);
    expect(sound.isMuted).toBe(true);
    sound.unlock();
    expect(sound.isPaused).toBe(false);
    sound.dispose();
  });
});
