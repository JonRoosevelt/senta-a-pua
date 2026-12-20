import { describe, expect, it } from 'vitest';
import { damagePillar } from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { SAVE_VERSION } from '../src/save/saveSchema.ts';

const FIXED_NOW = 1_700_000_000;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function teleportAir(
  session: MissionSession,
  x: number,
  y: number,
  z: number,
  rotY = 180,
): void {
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
  p.speed = 60;
  p.throttle = 0.8;
}

function holdStep(
  session: MissionSession,
  x: number,
  y: number,
  z: number,
  rotY: number,
  seconds: number,
  until?: () => boolean,
): number {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) {
    if (until?.()) return i * FIXED_DT;
    teleportAir(session, x, y, z, rotY);
    session.step(FIXED_DT, makeInput());
  }
  return steps * FIXED_DT;
}

function completeMissionOne(session: MissionSession, state: GameState): void {
  session.newGame();
  session.launchMission();
  state.mission.invincible = true;

  holdStep(session, 0, 150, 500, 180, 0.2);
  expect(session.flow.state).toBe('FORM_UP');
  holdStep(session, 0, 80, 975.778, 180, 0.2);
  expect(session.flow.state).toBe('NAVIGATE');
  holdStep(session, 0, 80, 1600, 180, 0.2);
  expect(session.flow.state).toBe('TARGET_RUN');

  damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
  damagePillar(session.combat, session.combat.pillars[1]!, 999, 'bomb');
  holdStep(session, 80, 150, 3000, 0, 0.2);
  expect(session.flow.state).toBe('GERMAN_RESPONSE');

  holdStep(session, 80, 150, 3000, 0, 9.0, () => session.flow.state === 'EGRESS');
  expect(session.flow.state).toBe('EGRESS');
  holdStep(session, 80, 150, 1600, 0, 0.2);
  expect(session.flow.state).toBe('RETURN_TO_BASE');
  expect(session.flow.banner).toMatchObject({
    title: 'MISSÃO CUMPRIDA',
    text: 'RETORNO À BASE CONFIRMADO',
  });

  holdStep(session, 80, 150, 1600, 0, 3.0, () => session.flow.state === 'DEBRIEFING');
  expect(session.flow.state).toBe('DEBRIEFING');
  expect(state.mission.screen).toBe('debrief');
  expect(state.mission.missionIndex).toBe(1);
}

describe('Mission 1 completion save regression (Wave 6)', () => {
  it('writes a valid, non-resumable completed save and never shows the invalid-save banner', () => {
    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    completeMissionOne(session, state);

    expect(mgr.saveFileExists()).toBe(true);
    expect(mgr.hasSave()).toBe(false);
    const status = mgr.readStatus();
    expect(status.status).toBe('valid');
    expect(status.completed).toBe(true);
    expect(status.isInvalid).toBe(false);
    expect(status.canContinue).toBe(false);
    expect(status.lastCheckpointId).not.toBe('');

    const loaded = mgr.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.campaign.completed).toBe(true);
    expect(loaded!.campaign.mission_index).toBe(1);
    expect(loaded!.checkpoint_id).toBe('target_run');
    expect(loaded!.state).toBe(3);

    session.returnToMenu();
    expect(state.mission.screen).toBe('menu');
    expect(state.save.status).toBe('valid');
    expect(state.save.continueVisible).toBe(false);
    expect(state.save.invalidSaveNotice).toBe(false);
    expect(state.save.completedNotice).toBe(true);
    expect(session.continueFromMenu()).toBe(false);
    expect(state.mission.screen).toBe('menu');

    const reloadedState = createInitialGameState();
    const reloadedMgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const reloaded = createMissionSession(reloadedState, { saveManager: reloadedMgr });
    reloaded.bootToMenu();
    expect(reloadedMgr.load()).not.toBeNull();
    expect(reloadedMgr.readStatus()).toMatchObject({
      status: 'valid',
      completed: true,
      canContinue: false,
      isInvalid: false,
    });
    expect(reloadedState.save.continueVisible).toBe(false);
    expect(reloadedState.save.invalidSaveNotice).toBe(false);
    expect(reloadedState.save.completedNotice).toBe(true);
    expect(reloaded.continueFromMenu()).toBe(false);
    expect(reloadedState.mission.screen).toBe('menu');
  });

  it('migrates a legacy Wave 5 closed-campaign snapshot to a valid completed save', () => {
    const storage = new MemoryStorage();
    const now = FIXED_NOW;
    const legacy = {
      version: SAVE_VERSION,
      mission_id: 'piave',
      checkpoint_id: 'target_run',
      state: 9,
      player: { position: [0, 150, 150], rotation: [0, 0, 0], speed: 60, health: 100 },
      objectives: { progress: { pillar_1: 1 }, completed: ['pillar_1'] },
      campaign: {
        mission_index: 1,
        pilot_index: 0,
        dead_pilots: [],
        score: 1,
        pilots_lost_this_mission: 0,
      },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: now,
      progress: {
        phase: 'DEBRIEFING',
        destroyed: {
          pillars: ['pillar_south', 'pillar_north'],
          flaks: [],
          train: [],
          trucks: [],
          fighter: false,
        },
      },
    };
    storage.setItem('senta_a_pua_save.v1', JSON.stringify(legacy));
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const loaded = mgr.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.campaign.completed).toBe(true);
    const status = mgr.readStatus();
    expect(status).toMatchObject({
      status: 'valid',
      completed: true,
      canContinue: false,
      isInvalid: false,
    });
    expect(mgr.hasSave()).toBe(false);

    const state = createInitialGameState();
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    expect(state.save.status).toBe('valid');
    expect(state.save.continueVisible).toBe(false);
    expect(state.save.invalidSaveNotice).toBe(false);
    expect(state.save.completedNotice).toBe(true);
  });
});
