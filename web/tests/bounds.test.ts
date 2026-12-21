import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BOMB_CONFIG } from '../src/combat/config.ts';
import { damagePillar } from '../src/combat/targets.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import {
  BANNER_OUT_OF_BOUNDS,
  OPERATIONS_BOUNDS,
  OPERATIONS_CENTER,
  OUT_OF_BOUNDS_RADIO_TEXT,
  bearingDegTo,
  isOutsideOperationsArea,
  returnHeadingDeg,
} from '../src/mission/bounds.ts';
import { clearRadio, playRadio, RADIO_LINES } from '../src/mission/missionFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';

const FIXED_NOW = 1_700_000_000;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeSession(): { state: GameState; session: MissionSession } {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: mgr });
  session.bootToMenu();
  session.newGame();
  session.launchMission();
  state.mission.invincible = true;
  return { state, session };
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

function holdOutOfBounds(
  session: MissionSession,
  seconds: number,
  until?: () => boolean,
): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) {
    if (until?.()) return;
    teleportAir(session, -2600, 300, 1200, 180);
    session.step(FIXED_DT, makeInput());
  }
}

describe('Operations area bounds (Wave 6)', () => {
  it('defines the playable corridor well inside the terrain edge', () => {
    expect(OPERATIONS_BOUNDS).toEqual(WORLD_CONFIG.operationsArea);
    expect(OPERATIONS_BOUNDS).toMatchObject({
      minX: -1750,
      maxX: 1750,
      minZ: -1350,
      maxZ: 3950,
      maxAlt: 1100,
      countdownSec: 10,
    });
    expect(OPERATIONS_CENTER).toEqual({ x: 0, z: 1300 });
    expect(isOutsideOperationsArea({ x: 0, y: 100, z: 0 })).toBe(false);
    expect(isOutsideOperationsArea({ x: 80, y: 150, z: 3500 })).toBe(false);
    expect(isOutsideOperationsArea({ x: -1750, y: 100, z: -1350 })).toBe(false);
    expect(isOutsideOperationsArea({ x: 1750, y: 100, z: 3950 })).toBe(false);
    expect(isOutsideOperationsArea({ x: -1750.1, y: 100, z: 0 })).toBe(true);
    expect(isOutsideOperationsArea({ x: 1750.1, y: 100, z: 0 })).toBe(true);
    expect(isOutsideOperationsArea({ x: 0, y: 100, z: -1350.1 })).toBe(true);
    expect(isOutsideOperationsArea({ x: 0, y: 100, z: 3950.1 })).toBe(true);
    expect(isOutsideOperationsArea({ x: 0, y: 1100.1, z: 0 })).toBe(true);
  });

  it('computes the bearing back toward the mission center', () => {
    expect(returnHeadingDeg({ x: 0, z: 100 })).toBeCloseTo(0, 5);
    expect(returnHeadingDeg({ x: 0, z: 2500 })).toBeCloseTo(180, 5);
    expect(returnHeadingDeg({ x: -3000, z: 1300 })).toBeCloseTo(90, 5);
    expect(returnHeadingDeg({ x: 3000, z: 1300 })).toBeCloseTo(270, 5);
    expect(bearingDegTo({ x: 0, z: 0 }, { x: 0, z: 0 })).toBe(0);
    expect(OUT_OF_BOUNDS_RADIO_TEXT).toBe(
      'Atenção, Jambock! Fora da área de operações. Retorne imediatamente!',
    );
    expect(BANNER_OUT_OF_BOUNDS).toEqual({
      title: 'FORA DA ÁREA',
      text: 'RETORNANDO AO CHECKPOINT',
    });
  });

  it('starts the 10 s warning with a one-shot callout on an idle radio and clears on re-entry', () => {
    const { state, session } = makeSession();
    clearRadio(session.flow);
    teleportAir(session, -2600, 300, 1200, 180);
    session.step(FIXED_DT, makeInput());
    expect(state.mission.outOfBounds).toBe(true);
    expect(state.mission.outOfBoundsCountdownSec).toBeGreaterThan(9.9);
    expect(state.mission.outOfBoundsCountdownSec).toBeLessThan(10);
    expect(state.mission.returnHeadingDeg).toBeCloseTo(
      bearingDegTo(state.player.pos, OPERATIONS_CENTER),
      3,
    );
    expect(state.mission.returnHeadingDeg).toBeGreaterThan(60);
    expect(state.mission.returnHeadingDeg).toBeLessThan(110);
    expect(session.flow.radio?.id).toBe('out_of_bounds');
    expect(session.flow.radio?.text).toBe(OUT_OF_BOUNDS_RADIO_TEXT);
    expect(session.flow.radio?.priority).toBe(true);
    const serial = session.flow.radioSerial;

    holdOutOfBounds(session, 3);
    expect(state.mission.outOfBounds).toBe(true);
    expect(state.mission.outOfBoundsCountdownSec).toBeGreaterThan(6.5);
    expect(state.mission.outOfBoundsCountdownSec).toBeLessThan(7.5);
    expect(session.flow.radioSerial).toBe(serial);
    expect(state.player.isDead).toBe(false);
    expect(state.mission.deathsAtCheckpoint).toBe(0);

    teleportAir(session, 0, 300, 1200, 180);
    session.step(FIXED_DT, makeInput());
    expect(state.mission.outOfBounds).toBe(false);
    expect(state.mission.outOfBoundsCountdownSec).toBe(10);
    expect(state.mission.returnHeadingDeg).toBe(0);

    for (let i = 0; i < Math.round(4.5 / FIXED_DT); i += 1) {
      teleportAir(session, 0, 300, 1200, 180);
      session.step(FIXED_DT, makeInput());
    }
    const activeRadio = session.flow.radio;
    expect(activeRadio?.id).toBe(RADIO_LINES.formUp.id);
    const serialBeforeReexit = session.flow.radioSerial;
    teleportAir(session, -2600, 300, 1200, 180);
    session.step(FIXED_DT, makeInput());
    const overlay = buildHudOverlay(state, session.combat, session.flow, new THREE.PerspectiveCamera(), 640, 320, 0);
    expect(overlay.outOfBounds).toBe(true);
    expect(overlay.outOfBoundsCountdownSec).toBeCloseTo(OPERATIONS_BOUNDS.countdownSec - FIXED_DT, 5);
    expect(overlay.returnHeadingDeg).toBeCloseTo(bearingDegTo(state.player.pos, OPERATIONS_CENTER), 3);
    expect(session.flow.radio).toBe(activeRadio);
    expect(session.flow.radioSerial).toBe(serialBeforeReexit);
    expect(session.flow.queuedRadio[0]).toBe(RADIO_LINES.outOfBounds);

    holdOutOfBounds(
      session,
      RADIO_LINES.formUp.durationSec + FIXED_DT,
      () => session.flow.radio?.id === RADIO_LINES.outOfBounds.id,
    );
    expect(session.flow.radio?.id).toBe(RADIO_LINES.outOfBounds.id);
    expect(session.flow.radioSerial).toBe(serialBeforeReexit + 1);
  });

  it('shows the boundary warning immediately and drops pending speech when the pilot returns', () => {
    const { state, session } = makeSession();
    clearRadio(session.flow);
    playRadio(session.flow, RADIO_LINES.formUp);
    holdOutOfBounds(session, FIXED_DT);
    const overlay = buildHudOverlay(state, session.combat, session.flow, new THREE.PerspectiveCamera(), 640, 320, 0);
    expect(overlay.outOfBounds).toBe(true);
    expect(overlay.outOfBoundsCountdownSec).toBeLessThan(OPERATIONS_BOUNDS.countdownSec);
    expect(session.flow.radio?.id).toBe(RADIO_LINES.formUp.id);
    expect(session.flow.queuedRadio).toContain(RADIO_LINES.outOfBounds);

    teleportAir(session, 0, 300, 1200, 180);
    session.step(FIXED_DT, makeInput());
    expect(state.mission.outOfBounds).toBe(false);
    expect(session.flow.queuedRadio).not.toContain(RADIO_LINES.outOfBounds);
    expect(session.flow.radio?.id).toBe(RADIO_LINES.formUp.id);

    holdOutOfBounds(session, RADIO_LINES.formUp.durationSec + FIXED_DT);
    expect(state.mission.outOfBounds).toBe(true);
    expect(session.flow.radio?.id).toBe(RADIO_LINES.outOfBounds.id);
  });

  it('penalizes after 10 s out: respawns at the active checkpoint, preserves destroyed targets and refills ordnance', () => {
    const { state, session } = makeSession();
    damagePillar(session.combat, session.combat.pillars[0]!, 100, 'bomb');
    damagePillar(session.combat, session.combat.pillars[1]!, 100, 'bomb');
    expect(session.combat.pillars[0]!.destroyed).toBe(true);
    expect(session.combat.pillars[1]!.destroyed).toBe(true);
    state.player.ammo = 16;
    session.combat.bombsRemaining = 0;
    state.player.health = 37;
    let checkpointAtDeath = state.mission.checkpointId;

    let diedAt = -1;
    const start = state.mission.simTimeMs / 1000;
    for (let i = 0; i < Math.round(12 / FIXED_DT); i += 1) {
      teleportAir(session, -2600, 300, 1200, 180);
      session.step(FIXED_DT, makeInput());
      if (state.player.isDead) {
        diedAt = state.mission.simTimeMs / 1000 - start;
        checkpointAtDeath = state.mission.checkpointId;
        break;
      }
    }
    expect(diedAt).toBeGreaterThan(9.5);
    expect(diedAt).toBeLessThan(10.5);
    expect(state.player.isDead).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(state.mission.deathsTotal).toBe(1);
    expect(state.mission.outOfBounds).toBe(false);
    expect(state.mission.outOfBoundsCountdownSec).toBe(10);
    expect(session.flow.banner).toBeNull();

    let respawnSteps = 0;
    while (state.player.isDead && respawnSteps < 200) {
      session.step(FIXED_DT, makeInput());
      respawnSteps += 1;
    }
    expect(state.player.isDead).toBe(false);
    expect(respawnSteps).toBeGreaterThan(80);
    expect(respawnSteps).toBeLessThan(110);
    expect(state.mission.checkpointId).toBe(checkpointAtDeath);
    expect(state.mission.checkpointId).toBe('form_up');
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(session.combat.pillars[0]!.destroyed).toBe(true);
    expect(session.combat.pillars[1]!.destroyed).toBe(true);
    expect(session.combat.pillars[2]!.destroyed).toBe(false);
    expect(session.flow.state).toBe('FORM_UP');
    expect(state.mission.state).toBe('FORM_UP');
    expect(session.flow.banner).toMatchObject(BANNER_OUT_OF_BOUNDS);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
  });

  it('counts the boundary abort as a death toward the 3-deaths-per-pilot rule', () => {
    const { state, session } = makeSession();
    teleportAir(session, 0, 150, 500, 180);
    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('FORM_UP');
    state.mission.deathsAtCheckpoint = 2;
    holdOutOfBounds(session, 11, () => state.player.isDead);
    expect(state.player.isDead).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.pilotsRemaining).toBe(5);
    expect(state.mission.deadPilots).toHaveLength(1);
    expect(session.flow.pilotLost?.name).toBe(state.mission.deadPilots[0]);
    for (let i = 0; i < 140 && state.player.isDead; i += 1) {
      session.step(FIXED_DT, makeInput());
    }
    expect(state.player.isDead).toBe(false);
    expect(state.mission.pilotsRemaining).toBe(5);
  });

  it('never triggers while paused, on the ground or during Spotter Recon', () => {
    const paused = makeSession();
    teleportAir(paused.session, -2600, 300, 1200, 180);
    paused.session.pause();
    for (let i = 0; i < Math.round(12 / FIXED_DT); i += 1) {
      paused.session.step(FIXED_DT, makeInput());
    }
    expect(paused.state.mission.outOfBounds).toBe(false);
    expect(paused.state.mission.deathsAtCheckpoint).toBe(0);
    expect(paused.state.player.isDead).toBe(false);
    paused.session.resume();
    paused.session.step(FIXED_DT, makeInput());
    expect(paused.state.mission.outOfBounds).toBe(true);

    const ground = makeSession();
    const gp = ground.state.player;
    for (let i = 0; i < Math.round(12 / FIXED_DT); i += 1) {
      gp.pos.x = -3000;
      gp.pos.y = 1.6;
      gp.pos.z = 1000;
      gp.isOnGround = true;
      gp.takeoffMode = true;
      gp.speed = 0;
      gp.velocity.x = 0;
      gp.velocity.y = 0;
      gp.velocity.z = 0;
      ground.session.step(FIXED_DT, makeInput());
    }
    expect(ground.state.mission.outOfBounds).toBe(false);
    expect(ground.state.mission.deathsAtCheckpoint).toBe(0);
    expect(ground.state.player.isDead).toBe(false);

    const recon = makeSession();
    recon.state.mission.reconActive = true;
    holdOutOfBounds(recon.session, 12);
    expect(recon.state.mission.outOfBounds).toBe(false);
    expect(recon.state.mission.deathsAtCheckpoint).toBe(0);
    expect(recon.state.player.isDead).toBe(false);
    recon.state.mission.reconActive = false;
    teleportAir(recon.session, -2600, 300, 1200, 180);
    recon.session.step(FIXED_DT, makeInput());
    expect(recon.state.mission.outOfBounds).toBe(true);
  });

  it('exposes flat OOB fields on HudOverlayData for the warning overlay', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.outOfBounds = true;
    state.mission.outOfBoundsCountdownSec = 4.25;
    state.mission.returnHeadingDeg = 92.5;
    const session = createMissionSession(state);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    camera.position.set(0, 120, -400);
    camera.lookAt(80, 16, 2450);
    camera.updateMatrixWorld();
    const overlay = buildHudOverlay(
      state,
      session.combat,
      session.flow,
      camera,
      1280,
      720,
      0,
    );
    expect(overlay.outOfBounds).toBe(true);
    expect(overlay.outOfBoundsCountdownSec).toBe(4.25);
    expect(overlay.returnHeadingDeg).toBe(92.5);

    state.mission.outOfBounds = false;
    state.mission.outOfBoundsCountdownSec = 10;
    state.mission.returnHeadingDeg = 0;
    const clear = buildHudOverlay(state, session.combat, session.flow, camera, 1280, 720, 0);
    expect(clear.outOfBounds).toBe(false);
    expect(clear.outOfBoundsCountdownSec).toBe(10);
    expect(clear.returnHeadingDeg).toBe(0);
  });
});
