import { expect } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { PIAVE_RETURN } from '../src/mission/campaignRunways.ts';
import type { MissionSession } from '../src/mission/session.ts';

export function setPiaveWheelContact(session: MissionSession, x = PIAVE_RETURN.runway.center.x): void {
  const { player } = session.state;
  const { runway, final } = PIAVE_RETURN;
  player.pos = { x, y: runway.center.y + FLIGHT_CONFIG.wheelHeight + 0.01, z: runway.center.z + 200 };
  player.rotationDeg = { x: final.pitch, y: runway.headingDeg, z: 0 };
  player.speed = final.speed;
  player.throttle = final.throttle;
  player.pitchRate = 0;
  player.rollRate = 0;
  player.crashGraceTimer = 0;
}

export function landAtPiave(session: MissionSession): void {
  const input = createFlightInput();
  setPiaveWheelContact(session);
  session.step(FIXED_DT, input);
  expect(session.flow.runwayReturn.phase).toBe('rollout');
  expect(session.state.player.speed).toBeGreaterThan(0);
  expect(session.getDebrief()).toBeNull();

  input.throttleDelta = -1;
  for (let frame = 0; frame < 20 / FIXED_DT && session.state.mission.screen === 'mission'; frame++) {
    session.step(FIXED_DT, input);
  }
  expect(session.flow.state).toBe('DEBRIEFING');
  expect(session.state.player.speed).toBe(0);
}
