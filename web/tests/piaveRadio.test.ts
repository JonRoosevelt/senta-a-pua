import { expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { damageFighter, damagePillar } from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { PIAVE_FINAL_ENTRY_Z, PIAVE_RETURN } from '../src/mission/campaignRunways.ts';
import {
  MISSION_FLOW_CONFIG, PIAVE_RADIO, RADIO_LINES, playRadio, stepMissionFlow,
} from '../src/mission/missionFlow.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';

function flight() {
  const state = createInitialGameState();
  const session = createMissionSession(state);
  session.newGame();
  session.launchMission();
  const { flow, combat } = session;
  const sound = new SoundEngine();
  const calls: string[] = [];
  const ctx = {
    state: 'running', currentTime: 0,
    suspend: vi.fn(async () => {}), resume: vi.fn(async () => {}),
    createGain: () => ({ gain: {}, connect() {} }),
    createBufferSource: () => ({
      buffer: { key: '' }, connect() {},
      start() { calls.push('start ' + this.buffer.key); },
      stop() { calls.push('stop ' + this.buffer.key); },
    }),
  };
  const radioBuffers = new Map<string, { key: string; duration: number }>();
  for (const line of [...Object.values(PIAVE_RADIO), ...Object.values(RADIO_LINES)]) {
    const key = 'audio' in line ? line.audio.url : line.id;
    radioBuffers.set(key, { key, duration: line.durationSec });
  }
  Object.assign(sound, { ctx, master: { gain: { setTargetAtTime() {} } }, radioBuffers });
  const sync = () => sound.syncRadio(flow.radio);
  const step = () => { stepMissionFlow(flow, state, combat, FIXED_DT); sync(); };
  const caption = () => buildHudOverlay(state, combat, flow, new PerspectiveCamera(), 640, 320, 0).radio;
  return { state, player: state.player, session, flow, combat, sound, calls, ctx, radioBuffers, sync, step, caption };
}

it('keeps one runway source across pause and cancels on liftoff before formation', () => {
  const { sync, step, caption, session, flow, player, sound, ctx, calls } = flight();
  sync();
  expect(caption()).toMatchObject({ speaker: 'Controle', text: 'Pista livre. Pode decolar.', durationSec: 2.472 });
  const before = flow.radio?.remainingSec;
  session.pause();
  sound.setPaused(true);
  session.step(1, createFlightInput());
  sync();
  expect(flow.radio?.remainingSec).toBe(before);
  session.resume();
  sound.setPaused(false);
  sync();
  expect(ctx.suspend).toHaveBeenCalledOnce();
  expect(ctx.resume).toHaveBeenCalledOnce();
  player.isOnGround = false;
  step();
  expect(caption()).toBeNull();
  const key = PIAVE_RADIO.runway.audio.url;
  expect(calls).toEqual(['start ' + key, 'stop ' + key]);
});

it.each(['ready', 'muted', 'late'] as const)('uses the same navigation clock when %s and cancels on jump', mode => {
  const { flow, session, sound, player, step, sync, caption, calls, radioBuffers } = flight();
  session.jumpToCheckpoint('form_up');
  if (mode === 'muted') sound.toggleMute();
  const key = PIAVE_RADIO.navigate.id;
  const buffer = radioBuffers.get(key)!;
  if (mode === 'late') radioBuffers.delete(key);
  player.pos = { ...MISSION_FLOW_CONFIG.formationPoint };
  step();
  expect(caption()).toMatchObject({ speaker: 'Controle', text: 'Mantenha o rumo, Jambock.', durationSec: 1.645667 });
  radioBuffers.set(key, buffer);
  step();
  expect(flow.radio?.remainingSec).toBeCloseTo(1.645667 - FIXED_DT);
  session.jumpToCheckpoint('target_run');
  sync();
  expect(caption()).toBeNull();
  expect(calls).toEqual(mode === 'late' ? [] : ['start ' + key, 'stop ' + key]);
});

it.each([false, true])('waits for airborne spawn and cuts speech on confirmed kill, late %s', late => {
  const { session, combat, flow, step, sync, caption, calls } = flight();
  session.jumpToCheckpoint('target_run');
  flow.state = 'ATTACK_TARGET';
  playRadio(flow, RADIO_LINES.attack);
  sync();
  for (const p of combat.pillars.slice(0, 2)) damagePillar(combat, p, p.maxHealth, 'bomb');
  step();
  expect(caption()).toBeNull();
  expect(calls).toEqual(['start attack', 'stop attack']);
  combat.fighter.active = true;
  combat.fighter.alive = true;
  step();
  step();
  expect(caption()).toMatchObject({ speaker: 'Ala 3', text: 'Caça inimigo em voo!', durationSec: 1.200125 });
  if (late) flow.stateTimerSec = MISSION_FLOW_CONFIG.germanResponseDurationSec - 1;
  damageFighter(combat, combat.fighter.maxHealth);
  step();
  step();
  expect(flow.radio?.id).toBe(late ? undefined : 'fighter_down');
  flow.stateTimerSec = MISSION_FLOW_CONFIG.germanResponseDurationSec;
  step();
  expect(flow.radio).toBeNull();
  expect(calls.slice(2)).toEqual(['start piave_caca', 'stop piave_caca',
    ...(late ? [] : ['start fighter_down', 'stop fighter_down'])]);
});

it('cancels final at low power and only repeats it after a circuit', () => {
  const { session, flow, step, player, caption, sync, calls } = flight();
  session.jumpToCheckpoint('target_run');
  flow.state = 'RETURN_TO_BASE';
  player.pos.z = PIAVE_FINAL_ENTRY_Z;
  player.altitudeAgl = 30;
  player.throttle = 0.7;
  playRadio(flow, RADIO_LINES.returnToBase);
  sync();
  step();
  expect(caption()).toMatchObject({ speaker: 'Controle', text: 'Pista à frente. Reduza a potência.', durationSec: 2.808 });
  player.throttle = PIAVE_RETURN.final.throttle;
  step();
  player.throttle = 0.7;
  step();
  expect(flow.radio).toBeNull();
  flow.runwayReturn.phase = 'go_around';
  step();
  expect(caption()).toMatchObject({ speaker: 'Controle', text: 'Arremeta. Potência máxima.', durationSec: 2.4 });
  flow.runwayReturn.circuitLeg = 1;
  step();
  expect(flow.radio).toBeNull();
  flow.runwayReturn.phase = 'final';
  step();
  expect(flow.radio?.id).toBe(PIAVE_RADIO.final.id);
  flow.runwayReturn.phase = 'go_around';
  flow.runwayReturn.circuitLeg = 0;
  step();
  expect(calls.slice(-2)).toEqual(['stop ' + PIAVE_RADIO.final.audio.url, 'start ' + PIAVE_RADIO.goAround.audio.url]);
  session.applyPlayerDamage(player.maxHealth);
  sync();
  expect(calls.at(-1)).toBe('stop ' + PIAVE_RADIO.goAround.audio.url);
  expect(flow.radio).toBeNull();
});
