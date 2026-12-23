import { expect } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import type { SegundaTrainId } from '../src/combat/segundaTrain.ts';
import { SEGUNDA_LOOK_SEC } from '../src/mission/segundaSession.ts';
import { PISA_BASE, PISA_FINAL, PISA_TAKEOFF } from '../src/mission/segundaRunway.ts';
import type { MissionSession } from '../src/mission/session.ts';

export function flyPisaDeparture(session: MissionSession): void {
  const { player } = session.state;
  const input = createFlightInput();
  input.throttleDelta = 1;
  for (let frame = 0; frame < 45 / FIXED_DT; frame++) {
    if (session.segunda.phase !== 'takeoff' && session.segunda.phase !== 'climb') break;
    input.pitch = player.speed >= FLIGHT_CONFIG.takeoffRotateSpeed
      ? Math.max(-1, Math.min(1, (10 - player.rotationDeg.x) * 0.035))
      : 0;
    session.step(FIXED_DT, input);
  }
  expect(['intercept', 'memory', 'search']).toContain(session.segunda.phase);
}

export function landAtPisa(session: MissionSession): void {
  const { player } = session.state;
  const input = createFlightInput();
  const { revision } = session.segunda;
  const { health, ammo } = player;
  const score = session.state.mission.score;
  let turned = false;
  let aligned = false;
  for (let frame = 0; frame < 110 / FIXED_DT; frame++) {
    const phase = session.segunda.phase;
    if (phase !== 'inbound' && phase !== 'final') break;
    if (player.pos.x >= PISA_BASE.x - 58) turned = true;
    if (phase === 'final') aligned = true;
    const targetPitch = turned ? -3 : Math.max(-3, Math.min(1, (PISA_BASE.y - player.pos.y) * 0.18));
    input.pitch = (targetPitch - player.rotationDeg.x) * 0.035;
    input.yaw = turned ? Math.max(-1, Math.min(1, player.rotationDeg.y * 0.25)) : 0;
    input.throttleDelta = (PISA_FINAL.throttle - player.throttle) / (FLIGHT_CONFIG.throttleRate * FIXED_DT);
    session.step(FIXED_DT, input);
  }
  expect(aligned).toBe(true);
  expect(session.segunda.revision).toBe(revision);
  expect(session.state.mission.score).toBe(score);
  expect(player).toMatchObject({ health, ammo });
  expect(session.segunda.phase).toBe('rollout');
  expect(player.speed).toBeGreaterThan(0);
  expect(player.pos.y).toBe(PISA_TAKEOFF.pos.y);
  expect(session.segundaDebrief).toBeNull();
  input.pitch = input.yaw = 0;
  input.throttleDelta = -1;
  for (let frame = 0; frame < 20 / FIXED_DT; frame++) {
    if (session.segunda.phase !== 'rollout') break;
    session.step(FIXED_DT, input);
  }
  expect(session.segunda.phase).toBe('complete');
  expect(player.speed).toBe(0);
}

export function confirmCargo(session: MissionSession, id: SegundaTrainId): void {
  if (session.segunda.searchTarget !== id) return;
  const idle = createFlightInput();
  session.observeSegundaCargo(id, true);
  for (let frame = 0; frame < Math.ceil(SEGUNDA_LOOK_SEC / FIXED_DT); frame++) {
    session.step(FIXED_DT, idle);
    session.observeSegundaCargo(id, true);
  }
  expect(session.segunda.searchTarget).toBeNull();
}
