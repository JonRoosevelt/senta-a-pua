import { expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState, type Vec3 } from '../src/core/state.ts';
import { stepPlayerFlight } from '../src/flight/flightModel.ts';
import { PIAVE_RETURN, SUFFOLK_RETURN } from '../src/mission/campaignRunways.ts';
import { samplePoValleyHeight } from '../src/world/poValleyHeight.ts';
import { sampleSuffolkHeight } from '../src/world/theatreHeights.ts';

for (const [name, route, groundHeightAt, apronX, width, start, end] of [
  ['Suffolk', SUFFOLK_RETURN, sampleSuffolkHeight, -60, 40, -720, 260],
  ['Piave', PIAVE_RETURN, samplePoValleyHeight, 50, 32, -700, 100],
] as const) {
  const { runway, final, circuit } = route;
  const options = { runway, groundY: runway.center.y, groundHeightAt, assist: true };

  it(`${name} final reaches the main strip on local terrain`, () => {
    expect(runway).toEqual({ center: { x: 0, y: 0.1, z: (start + end) / 2 }, headingDeg: 0, width, length: end - start });
    expect(final.pos).toEqual({ x: 0, y: 23.6, z: end + 300 });
    const { player } = createInitialGameState();
    player.pos = { ...final.pos };
    player.rotationDeg = { x: final.pitch, y: runway.headingDeg, z: 0 };
    player.speed = final.speed;
    player.throttle = final.throttle;
    player.isOnGround = player.takeoffMode = false;
    player.crashGraceTimer = 0;
    const input = createFlightInput();
    for (let frame = 0; frame < 20 / FIXED_DT; frame++) {
      const result = stepPlayerFlight(player, input, FIXED_DT, options);
      if (result.crashed || result.runwayStatus) {
        expect(result.runwayStatus).toBe('touchdown');
        return;
      }
    }
    throw new Error('Final missed the runway');
  });

  it(`${name} excludes the apron from rollout`, () => {
    const { player } = createInitialGameState();
    player.pos = { x: apronX, y: 1.6, z: -410 };
    player.isOnGround = true;
    player.takeoffMode = false;
    expect(stepPlayerFlight(player, createFlightInput(), FIXED_DT, options).crashed).toBe(true);
  });

  it(`${name} circuit clears terrain and stays inside map limits`, () => {
    const bounds = WORLD_CONFIG.operationsArea;
    let previous: Vec3 = { x: 0, y: 60, z: start };
    for (const point of circuit) {
      for (let i = 0; i <= 100; i++) {
        const x = previous.x + (point.x - previous.x) * i / 100;
        const z = previous.z + (point.z - previous.z) * i / 100;
        expect(x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ).toBe(true);
        expect(groundHeightAt(x, z) + 30).toBeLessThan(Math.min(previous.y, point.y));
      }
      previous = point;
    }
  });
}
