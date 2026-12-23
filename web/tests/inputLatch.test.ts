import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, GamepadUiTracker, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { BrowserInputSource } from '../src/platform/browserInput.ts';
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

function setupAirborne(): { state: GameState; session: MissionSession } {
  const { state, session } = makeSession();
  launchNewGame(session);
  state.mission.invincible = true;
  session.step(FIXED_DT, makeInput());
  teleportAir(session, 0, 120, 600);
  return { state, session };
}

describe.each(['prologue', 'suffolk'] as const)('%s pause ordnance', (chapter) => {
  it.each([
    { action: 'resume', beforePause: [0] },
    { action: 'resume', beforePause: [] },
    { action: 'resume', beforePause: [0, 2] },
    { action: 'restart', beforePause: [0] },
    { action: 'restart', beforePause: [0, 2] },
  ])('blocks A and X after $action with $beforePause held before pause', ({ action, beforePause }) => {
    const { state, session } = makeSession();
    session.newGame(chapter);
    session.launchMission();
    state.mission.invincible = true;
    const combat = chapter === 'prologue' ? session.prologue.combat : session.suffolk.combat;
    const stageBombingPass = (): void => {
      if (chapter === 'prologue') session.prologue.flow.phase = 'HANGAR_ATTACK';
      else session.suffolk.flow.phase = 'DIVE_BOMB';
      teleportAir(session, -600, chapter === 'prologue' ? 125 : 100, 1000);
    };
    const ordnance = () => ({
      volleys: combat.stats.volleysFired,
      ammo: state.player.ammo,
      drops: combat.stats.bombsDropped,
      stock: combat.bombsRemaining,
    });
    const pad = {
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    };
    const ui = new GamepadUiTracker();
    const source = new BrowserInputSource(new EventTarget() as Window, () => [pad]);
    const stepPad = (pressed: number[], seconds = FIXED_DT): void => {
      for (const [index, button] of pad.buttons.entries()) {
        button.pressed = pressed.includes(index);
        button.value = Number(button.pressed);
      }
      if (ui.sample(source.getActiveGamepad()).pause) {
        expect(state.mission.paused ? session.resume() : session.pause()).toBe(true);
        source.clearHeldActions();
      }
      stepFor(session, seconds, source.sample(FIXED_DT));
    };
    try {
      stageBombingPass();
      stepPad([]);
      stepPad(beforePause);
      expect(combat.stats.volleysFired).toBe(Number(beforePause.includes(0)));
      expect(combat.stats.bombsDropped).toBe(Number(beforePause.includes(2)));
      stepPad([...beforePause, 9]);
      const paused = ordnance();
      stepPad([0, 2], 0.3);
      expect(ordnance()).toEqual(paused);
      expect(state.mission.paused).toBe(true);

      if (action === 'restart') {
        const writes = state.save.writeCount;
        expect(session.restartCheckpointFromPause()).toBe(true);
        expect(state.save.writeCount).toBe(writes);
        expect(combat.stats.bombsDropped).toBe(0);
        stageBombingPass();
      }
      const beforeResume = ordnance();
      stepPad(action === 'resume' ? [0, 2, 9] : [0, 2], 0.3);
      expect(state.mission.paused).toBe(false);
      expect(ordnance()).toEqual(beforeResume);

      stepPad([], 6);
      expect(ordnance()).toEqual(beforeResume);
      expect(combat.bombs.items.some((bomb) => bomb.active)).toBe(false);
      stageBombingPass();
      stepPad([0, 2]);
      expect(ordnance()).toEqual({
        volleys: beforeResume.volleys + 1,
        ammo: beforeResume.ammo - WEAPONS_CONFIG.roundsPerVolley,
        drops: beforeResume.drops + 1,
        stock: beforeResume.stock - 1,
      });
    } finally {
      source.dispose();
    }
  });
});

describe('post-respawn fire latch (held input never drains ammo involuntarily)', () => {
  it('holding FOGO across death and respawn fires 0 bullets until a fresh press', () => {
    const { state, session } = setupAirborne();
    const fire = makeInput({ fire: true });

    stepFor(session, 0.2, fire);
    const savedAmmo = state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley;
    const volleysBefore = session.combat.stats.volleysFired;
    expect(volleysBefore).toBeGreaterThan(0);
    expect(state.player.ammo).toBeLessThan(savedAmmo);

    session.killPlayer();
    expect(state.player.isDead).toBe(true);
    for (let i = 0; i < 150 && state.player.isDead; i += 1) session.step(FIXED_DT, fire);
    expect(state.mission.screen).toBe('mission');
    expect(state.player.isDead).toBe(false);
    expect(state.player.ammo).toBe(savedAmmo);

    // Same finger/key is still held down after respawn: must not fire or spend ammo.
    teleportAir(session, 0, 120, 600);
    const volleysAtRespawn = session.combat.stats.volleysFired;
    stepFor(session, 0.4, fire);
    expect(session.combat.stats.volleysFired).toBe(volleysAtRespawn);
    expect(state.player.ammo).toBe(savedAmmo);

    // Release for one frame, then press fresh: firing resumes.
    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.2, fire);
    expect(session.combat.stats.volleysFired).toBeGreaterThan(volleysAtRespawn);
    expect(state.player.ammo).toBeLessThan(savedAmmo);
  });

  it('holding BOMBA across death and respawn does not drop a free bomb until re-pressed', () => {
    const { state, session } = setupAirborne();
    const bomb = makeInput({ bomb: true });
    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.1, bomb);
    expect(session.combat.stats.bombsDropped).toBe(1);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);

    session.killPlayer();
    for (let i = 0; i < 150 && state.player.isDead; i += 1) session.step(FIXED_DT, bomb);
    expect(state.player.isDead).toBe(false);
    // Respawn restores a full combat state (fresh bomb load and counters).
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(session.combat.stats.bombsDropped).toBe(0);
    teleportAir(session, 0, 120, 600);
    stepFor(session, 0.4, bomb);
    expect(session.combat.stats.bombsDropped).toBe(0);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);

    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.1, bomb);
    expect(session.combat.stats.bombsDropped).toBe(1);
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
  });

  it('holding FOGO through pause and resume requires a fresh press', () => {
    const { state, session } = setupAirborne();
    const fire = makeInput({ fire: true });
    stepFor(session, 0.2, fire);
    const volleysBefore = session.combat.stats.volleysFired;
    const ammoBefore = state.player.ammo;
    expect(volleysBefore).toBeGreaterThan(0);

    expect(session.pause()).toBe(true);
    stepFor(session, 0.5, fire);
    expect(session.combat.stats.volleysFired).toBe(volleysBefore);
    expect(state.player.ammo).toBe(ammoBefore);

    expect(session.resume()).toBe(true);
    stepFor(session, 0.3, fire);
    expect(session.combat.stats.volleysFired).toBe(volleysBefore);
    expect(state.player.ammo).toBe(ammoBefore);

    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.2, fire);
    expect(session.combat.stats.volleysFired).toBeGreaterThan(volleysBefore);
    expect(state.player.ammo).toBeLessThan(ammoBefore);
  });

  it('holding FOGO across jumpToCheckpoint requires a fresh press', () => {
    const { state, session } = setupAirborne();
    const fire = makeInput({ fire: true });
    stepFor(session, 0.2, fire);
    expect(session.combat.stats.volleysFired).toBeGreaterThan(0);

    expect(session.jumpToCheckpoint('navigate')).toBe(true);
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    stepFor(session, 0.4, fire);
    expect(session.combat.stats.volleysFired).toBe(0);
    expect(state.player.ammo).toBe(state.player.maxAmmo);

    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.15, fire);
    expect(session.combat.stats.volleysFired).toBeGreaterThan(0);
    expect(state.player.ammo).toBeLessThan(state.player.maxAmmo);
  });

  it('holding FOGO across a screen change (menu -> briefing -> mission) requires a fresh press', () => {
    const { state, session } = setupAirborne();
    const fire = makeInput({ fire: true });
    stepFor(session, 0.2, fire);

    session.returnToMenu();
    session.newGame();
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    // Takeoff starts on the ground; lift off while the button is still held.
    teleportAir(session, 0, 120, 600);
    stepFor(session, 0.4, fire);
    expect(session.combat.stats.volleysFired).toBe(0);
    expect(state.player.ammo).toBe(state.player.maxAmmo);

    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.2, fire);
    const spent = state.player.maxAmmo - state.player.ammo;
    expect(session.combat.stats.volleysFired).toBeGreaterThan(0);
    expect(spent).toBeGreaterThanOrEqual(WEAPONS_CONFIG.roundsPerVolley);
  });

  it('holding FOGO across a manual pause-menu checkpoint restart requires a fresh press', () => {
    const { state, session } = setupAirborne();
    const fire = makeInput({ fire: true });
    stepFor(session, 0.2, fire);
    const savedAmmo = state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley;
    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(state.mission.screen).toBe('mission');
    teleportAir(session, 0, 120, 600);
    stepFor(session, 0.4, fire);
    expect(session.combat.stats.volleysFired).toBe(0);
    expect(state.player.ammo).toBe(savedAmmo);

    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.15, fire);
    expect(session.combat.stats.volleysFired).toBeGreaterThan(0);
  });

  it('R-key aircraft reset while holding FOGO also requires a fresh press', () => {
    const { state, session } = setupAirborne();
    const fire = makeInput({ fire: true });
    stepFor(session, 0.2, fire);
    session.step(FIXED_DT, makeInput({ fire: true, reset: true }));
    const volleysAfterReset = session.combat.stats.volleysFired;
    session.step(FIXED_DT, fire);
    teleportAir(session, 0, 120, 600);
    stepFor(session, 0.3, fire);
    expect(session.combat.stats.volleysFired).toBe(volleysAfterReset);
    expect(state.player.ammo).toBe(state.player.maxAmmo);

    session.step(FIXED_DT, makeInput());
    stepFor(session, 0.15, fire);
    expect(session.combat.stats.volleysFired).toBeGreaterThan(0);
  });
});
