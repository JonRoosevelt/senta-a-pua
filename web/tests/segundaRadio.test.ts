import { expect, it, vi } from 'vitest';
import { SEGUNDA_RADIO } from '../src/audio/segundaAudio.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { SEGUNDA_DEFENSE } from '../src/combat/segundaDefense.ts';
import { SEGUNDA_TRAIN, segundaCarHitCenter } from '../src/combat/segundaTrain.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { RAD_TO_DEG } from '../src/core/math.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { SEGUNDA_LOOK_SEC, SegundaSession } from '../src/mission/segundaSession.ts';

function stop(train: SegundaSession['train']) {
  train.engineHealth = 0;
  train.speed = 0;
  train.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec;
}

it.each(['finish hint', 'early sighting', 'pull up', 'engine hit'] as const)(
  'handles the opening search radio handoff: %s', outcome => {
    const state = createInitialGameState();
    const session = new SegundaSession();
    const input = createFlightInput();
    session.start(state, true, null, 'search');
    // Recorded cue start at 29.950 s and identification at 35.133 s.
    const playedSec = outcome === 'early sighting' ? SEGUNDA_LOOK_SEC : 311 * FIXED_DT;
    const hint = {
      ...SEGUNDA_RADIO.search_hint, key: 'search_hint' as const, captionOnly: false,
      remainingSec: SEGUNDA_RADIO.search_hint.durationSec - playedSec,
    };
    session.radio = hint;
    const engine = segundaCarHitCenter(SEGUNDA_TRAIN.cars[0]!, session.train.headS, 0);
    state.player.pos = { x: engine.x + 145, y: engine.y + 35, z: engine.z };
    state.player.rotationDeg = { x: Math.atan2(-35, 145) * RAD_TO_DEG, y: 90, z: 0 };

    for (let frame = 0; frame <= Math.ceil(SEGUNDA_LOOK_SEC / FIXED_DT); frame++) {
      session.observeCargo('opening', true, frame * FIXED_DT);
    }
    expect(session.train.identified).toBe(true);
    expect(session.getGuidance(state.player)).toMatchObject({ kind: 'intercept', trainId: 'opening' });
    expect(session.radio).toBe(outcome === 'early sighting' ? null : hint);

    if (outcome === 'pull up') state.player.speed = FLIGHT_CONFIG.liftFullSpeed - 12;
    if (outcome === 'engine hit') session.train.engineHealth = 0;
    const ticks = outcome === 'finish hint' ? Math.ceil(hint.remainingSec / FIXED_DT) : 1;
    for (let tick = 1; tick < ticks; tick++) {
      session.step(state, input, FIXED_DT);
      expect(session.radio).toBe(hint);
      expect(session.gunAim).not.toBeNull();
    }
    session.step(state, input, FIXED_DT);
    if (outcome === 'pull up' || outcome === 'engine hit') {
      expect(session.radio).toBeNull();
      if (outcome === 'pull up') {
        expect(session.needsPullUp(state.player)).toBe(true);
        state.player.speed = FLIGHT_CONFIG.liftFullSpeed;
        session.step(state, input, FIXED_DT);
        expect(session.radio?.key).toBe('spot_opening');
      } else {
        expect(session.phase).toBe('braking');
      }
      return;
    }
    const spot = session.radio;
    expect(spot).toMatchObject({ key: 'spot_opening', remainingSec: SEGUNDA_RADIO.spot_opening.durationSec });
    session.step(state, input, FIXED_DT);
    expect(session.radio).toBe(spot);
  },
);

it('keeps the runway call through early liftoff and issues a fresh call on replay', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, false, null, 'takeoff');
  const first = session.radio;
  expect(first).toMatchObject({ ...SEGUNDA_RADIO.runway, captionOnly: false });
  state.player.speed = FLIGHT_CONFIG.takeoffClimbSpeed + 1;
  state.player.throttle = 1;
  state.player.rotationDeg.x = 12;
  session.step(state, createFlightInput(), FIXED_DT);
  expect(session.phase).toBe('climb');
  expect(session.radio).toBe(first);
  session.crash(state, 'ground');
  expect(session.radio).toBeNull();
  session.start(state, false, null, 'takeoff');
  expect(session.radio).not.toBe(first);
  expect(session.radio?.remainingSec).toBe(SEGUNDA_RADIO.runway.durationSec);
});

it.each([
  ['runway', 'delayed'],
  ['spot_opening', 'delayed'],
  ['aligned', 'canceled'],
  ['east', 'delayed'],
  ['break', 'canceled'],
  ['final', 'on time'],
  ['final', 'delayed'],
  ['final', 'replaced'],
  ['final', 'canceled'],
  ['final', 'failed'],
  ['stop', 'on time'],
  ['stop', 'delayed'],
  ['stop_east', 'replaced'],
  ['hit', 'replaced'],
  ['clearance', 'on time'],
  ['clearance', 'delayed'],
  ['search_hint', 'on time'],
  ['search_hint', 'delayed'],
  ['spot_west', 'replaced'],
  ['crossing', 'canceled'],
] as const)(
  'handles a %s decode %s without replaying stale instructions', async (key, outcome) => {
    const sound = new SoundEngine();
    const line = SEGUNDA_RADIO[key];
    const cue = { ...line, remainingSec: line.durationSec - FIXED_DT };
    const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn() };
    const urgentSource = { start: vi.fn(), stop: vi.fn(), connect: vi.fn() };
    const ctx = {
      currentTime: 4, createBufferSource: vi.fn().mockReturnValueOnce(source).mockReturnValue(urgentSource),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
    };
    const buffer = { duration: line.durationSec };
    let decode!: (value: typeof buffer | null) => void;
    const loading = new Promise<typeof buffer | null>(resolve => { decode = resolve; });
    const load = vi.fn(() => loading);
    const chime = vi.fn();
    const urgent = SEGUNDA_RADIO.go_around;
    const radioBuffers = new Map([[urgent.audio.url, { duration: urgent.durationSec }]]);
    const goAround = () => sound.syncRadio({ ...urgent, remainingSec: urgent.durationSec });
    Object.assign(sound, { ctx, master: {}, loadRadioBuffer: load, playRadioChime: chime, radioBuffers });
    sound.syncRadio(cue);
    if (outcome === 'delayed') cue.remainingSec = line.durationSec - 1.2;
    if (outcome === 'replaced') {
      ctx.createBufferSource.mockReset().mockReturnValue(urgentSource);
      goAround();
      expect(urgentSource.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime, 0);
    }
    if (outcome === 'canceled') sound.syncRadio(null);
    decode(outcome === 'failed' ? null : buffer);
    await loading;
    expect(load).toHaveBeenCalledExactlyOnceWith(line.audio.url, line.audio.url);
    expect(chime).not.toHaveBeenCalled();
    if (outcome === 'on time' || outcome === 'delayed') {
      expect(cue.remainingSec).toBe(line.durationSec);
      expect(source.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime, cue.durationSec - cue.remainingSec);
      goAround();
      expect(source.stop).toHaveBeenCalledOnce();
      expect(urgentSource.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime, 0);
      expect(source.stop.mock.invocationCallOrder[0]).toBeLessThan(urgentSource.start.mock.invocationCallOrder[0]!);
    } else {
      expect(ctx.createBufferSource).toHaveBeenCalledTimes(outcome === 'replaced' ? 1 : 0);
    }
  },
);

it('queues the wingman follow-up behind Controle and restores a one-stop retry silently', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  const input = createFlightInput();
  session.start(state, true, null, 'search');
  session.train.identified = true;
  session.phase = 'intercept';
  expect(session.formation.wingmen.map(({ id, callsign }) => [id, callsign])).toContainEqual(['wing2', 'Joel']);
  expect(session.formation.wingmen.map(({ id, callsign }) => [id, callsign])).toContainEqual(['wing3', 'Ismar']);
  stop(session.train);
  session.step(state, input, FIXED_DT);
  const firstCall = session.radio;
  expect(firstCall).toMatchObject({ ...SEGUNDA_RADIO.stop, captionOnly: false });

  const frames = Math.ceil(SEGUNDA_RADIO.stop.durationSec / FIXED_DT);
  for (let frame = 1; frame < frames; frame++) {
    session.step(state, input, FIXED_DT);
    expect(session.radio).toBe(firstCall);
  }
  session.step(state, input, FIXED_DT);
  expect(session.radio).toMatchObject({ key: 'break', speaker: 'Joel', remainingSec: 2.66 });
  const covering = session.radio;
  for (let frame = 0; frame < Math.floor(SEGUNDA_RADIO.break.durationSec / FIXED_DT); frame++) {
    session.step(state, input, FIXED_DT);
    expect(session.radio).toBe(covering);
  }

  const retry = session.captureRetry();
  for (let frame = 0; frame <= Math.ceil(SEGUNDA_LOOK_SEC / FIXED_DT); frame++) {
    session.observeCargo('west', true, frame * FIXED_DT);
    session.step(state, input, FIXED_DT);
  }
  expect(session.westTrain.identified).toBe(true);
  expect(session.radio?.key).toBe('spot_west');
  session.crash(state, 'ground');
  expect(session.radio).toBeNull();
  session.start(state, false, retry);
  session.step(state, input, FIXED_DT);
  expect(session.requiredStops).toBe(1);
  expect(session.radio).toBeNull();
});

it('drops the obsolete canal order on western recognition', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  const input = createFlightInput();
  session.start(state, true, null, 'search');
  session.train.identified = true;
  session.phase = 'intercept';
  stop(session.train);
  session.step(state, input, FIXED_DT);
  const first = session.radio;
  expect(first?.key).toBe('stop');
  for (let frame = 0; frame <= Math.ceil(SEGUNDA_LOOK_SEC / FIXED_DT); frame++) {
    session.observeCargo('west', true, frame * FIXED_DT);
    session.step(state, input, FIXED_DT);
  }
  expect(session.westTrain.identified).toBe(true);
  expect(session.radio).not.toBe(first);
  expect(session.radio?.key).toBe('spot_west');
});

it('preempts the reunion on a real crossing shot and clears the warning when the gun is disabled', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  const input = createFlightInput();
  session.start(state, true);
  state.mission.invincible = true;
  stop(session.train);
  stop(session.westTrain);
  session.start(state, true, session.captureRetry());
  const defenses = session.defenses!;
  defenses.damage('wagon', SEGUNDA_DEFENSE.health);

  const crossing = SEGUNDA_DEFENSE.crossing.base;
  state.player.pos = { x: crossing.x - 350, y: 100, z: crossing.z };
  state.player.rotationDeg.y = -90;
  const formation = vi.spyOn(session.formation, 'step').mockReturnValue(undefined);
  defenses.crossing.nextShotSec = 2 * FIXED_DT;
  formation.mockReturnValueOnce('rejoined');
  session.formation.wingmen.forEach(wingman => { wingman.joined = true; });
  session.step(state, input, FIXED_DT);
  expect(session.radio?.key).toBe('rejoined');

  let sawWarning = false;
  for (let frame = 0; frame < Math.ceil(SEGUNDA_DEFENSE.warningSec / FIXED_DT) + 4; frame++) {
    session.step(state, input, FIXED_DT);
    if (defenses.crossing.shotAge === 0) break;
    sawWarning ||= defenses.crossing.warning;
    expect(session.radio?.key).not.toBe('crossing');
  }
  expect(sawWarning).toBe(true);
  expect(defenses.crossing.shotAge).toBe(0);
  expect(session.radio).toMatchObject({ ...SEGUNDA_RADIO.crossing, key: 'crossing', captionOnly: false });

  defenses.damage('crossing', SEGUNDA_DEFENSE.health);
  session.step(state, input, FIXED_DT);
  expect(session.radio).toBeNull();
});

it('plays only the current stop clip across a paused decode, mute and resume', async () => {
  const sound = new SoundEngine();
  const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn() };
  const ctx = {
    currentTime: 4, createBufferSource: () => source,
    createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
    suspend: vi.fn(async () => undefined), resume: vi.fn(async () => undefined),
  };
  const master = { gain: { setTargetAtTime: vi.fn() } };
  const stop = SEGUNDA_RADIO.stop;
  const buffer = { duration: stop.durationSec };
  let decode!: (value: typeof buffer) => void;
  const loading = new Promise<typeof buffer>(resolve => { decode = resolve; });
  const chime = vi.fn();
  const load = vi.fn(() => loading);
  Object.assign(sound, { ctx, master, loadRadioBuffer: load, playRadioChime: chime });
  const first = { ...stop, remainingSec: stop.durationSec };
  sound.syncRadio(first);
  sound.syncRadio(null);
  const retry = { ...first, remainingSec: stop.durationSec - FIXED_DT };
  sound.syncRadio(retry);
  sound.setPaused(true);
  expect(sound.toggleMute()).toBe(true);
  expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime, expect.any(Number));
  decode(buffer);
  await loading;
  sound.setPaused(false);
  sound.syncRadio(retry);
  expect(sound.toggleMute()).toBe(false);
  expect(master.gain.setTargetAtTime.mock.lastCall?.[0]).toBeGreaterThan(0);
  expect(ctx.suspend).toHaveBeenCalledOnce();
  expect(ctx.resume).toHaveBeenCalledOnce();
  expect(source.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime, stop.durationSec - retry.remainingSec);
  expect(source.stop).not.toHaveBeenCalled();
  expect(chime).not.toHaveBeenCalled();

  sound.syncRadio({ ...SEGUNDA_RADIO.crossing, remainingSec: 1, captionOnly: true });
  expect(source.stop).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledTimes(2);
  expect(chime).not.toHaveBeenCalled();
});

it('finishes Joel’s join after early identification before calling the wagon', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'search');
  const join = { ...SEGUNDA_RADIO.joined, key: 'joined' as const, remainingSec: FIXED_DT * 2, captionOnly: false };
  session.radio = join;
  for (let frame = 0; frame <= Math.ceil(SEGUNDA_LOOK_SEC / FIXED_DT); frame++) {
    session.observeCargo('opening', true, frame * FIXED_DT);
  }
  session.step(state, createFlightInput(), FIXED_DT);
  expect(session.radio).toBe(join);
  session.step(state, createFlightInput(), FIXED_DT);
  expect(session.radio?.key).toBe('spot_opening');
});

it('lets the decoded join tail finish when its caption clock expires', () => {
  const sound = new SoundEngine();
  const line = SEGUNDA_RADIO.joined;
  const cue = { ...line, remainingSec: line.durationSec };
  const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn() };
  const ctx = { currentTime: 4, createBufferSource: () => source, createGain: () => ({ gain: {}, connect: vi.fn() }) };
  Object.assign(sound, { ctx, master: {}, radioBuffers: new Map([[line.audio.url, { duration: line.durationSec }]]) });
  sound.syncRadio(cue);
  expect(source.start).toHaveBeenCalledWith(4, 0);
  cue.remainingSec -= line.durationSec;
  sound.syncRadio(null);
  expect(source.stop).not.toHaveBeenCalled();
});
