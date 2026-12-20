import { describe, expect, it } from 'vitest';
import { ENEMY_CONFIG, FLAK_CONFIG, TARGETS_CONFIG, TRUCKS_CONFIG, WINGMEN_CONFIG } from '../src/combat/config.ts';
import { stepEnemyFighter } from '../src/combat/enemyFighter.ts';
import { railXAtZ, railYAtZ } from '../src/combat/railPath.ts';
import {
  createCombatState,
  startTrucks,
  stepBombsAndBlasts,
  stepFlak,
  stepPlayerBullets,
  stepTrucks,
} from '../src/combat/targets.ts';
import { stepWingmen } from '../src/combat/wingmen.ts';
import { predictBallisticImpact } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { stepPlayerFlight } from '../src/flight/flightModel.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { samplePoValleyHeight } from '../src/world/poValleyHeight.ts';

const GROUND_Y = WORLD_CONFIG.runway.y;
const MONTELLO = { x: -1220, z: 1340 };
const HILL_T = samplePoValleyHeight(MONTELLO.x, MONTELLO.z);

interface NodeFsSubset {
  readdirSync(path: URL): string[];
  readFileSync(path: URL, encoding: string): string;
}

describe('Wave 10 height grounding & collision sanity', () => {
  it('uses the real Veneto hill height for player crash and AGL', () => {
    expect(HILL_T).toBeGreaterThan(60);

    const state = createInitialGameState();
    const player = state.player;
    player.isOnGround = false;
    player.takeoffMode = false;
    player.crashGraceTimer = 0;
    player.speed = 60;
    player.throttle = 0.6;
    player.pos = { x: MONTELLO.x, y: HILL_T + 1.0, z: MONTELLO.z };
    player.prevPos = { ...player.pos };
    player.rotationDeg = { x: 0, y: 0, z: 0 };
    player.prevRotationDeg = { ...player.rotationDeg };
    player.velocity = { x: 0, y: 0, z: -60 };
    const input = createFlightInput();

    const hill = stepPlayerFlight(player, input, FIXED_DT, {
      groundY: GROUND_Y,
      groundHeightAt: samplePoValleyHeight,
    });
    expect(hill.crashed).toBe(true);

    // Same altitude over the flat central valley is well clear of the ground.
    const flatPlayer = createInitialGameState().player;
    flatPlayer.isOnGround = false;
    flatPlayer.takeoffMode = false;
    flatPlayer.crashGraceTimer = 0;
    flatPlayer.speed = 60;
    flatPlayer.throttle = 0.6;
    flatPlayer.pos = { x: 0, y: HILL_T + 1.0, z: 500 };
    flatPlayer.prevPos = { ...flatPlayer.pos };
    flatPlayer.rotationDeg = { x: 0, y: 0, z: 0 };
    flatPlayer.prevRotationDeg = { ...flatPlayer.rotationDeg };
    flatPlayer.velocity = { x: 0, y: 0, z: -60 };
    const flat = stepPlayerFlight(flatPlayer, input, FIXED_DT, {
      groundY: GROUND_Y,
      groundHeightAt: samplePoValleyHeight,
    });
    expect(flat.crashed).toBe(false);
    expect(flatPlayer.altitudeAgl).toBeGreaterThan(HILL_T - 10);
  });

  it('crashes the mission session player into Montello instead of the flat runway plane', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    const player = state.player;
    state.mission.invincible = false;
    player.isOnGround = false;
    player.takeoffMode = false;
    player.crashGraceTimer = 0;
    player.speed = 60;
    player.throttle = 0.6;
    player.pos = { x: MONTELLO.x, y: HILL_T + 0.5, z: MONTELLO.z };
    player.prevPos = { ...player.pos };
    player.velocity = { x: 0, y: 0, z: -60 };
    for (let i = 0; i < 4 && !player.isDead; i += 1) {
      session.step(FIXED_DT, createFlightInput());
    }
    expect(player.isDead).toBe(true);
  });

  it('grounds fleeing convoy trucks on the Montello slope along the full flee path', () => {
    const combat = createCombatState();
    expect(startTrucks(combat, samplePoValleyHeight)).toBe(true);
    let maxTruckY = 0;
    const steps = Math.ceil(TRUCKS_CONFIG.escapeDistance / TRUCKS_CONFIG.speed / FIXED_DT) + 5;
    for (let i = 0; i < steps; i += 1) {
      stepTrucks(combat, FIXED_DT, samplePoValleyHeight);
      if (i % 60 === 0) {
        for (const truck of combat.trucks) {
          const expected = Math.max(
            TRUCKS_CONFIG.spawn.y,
            samplePoValleyHeight(truck.pos.x, truck.pos.z),
          );
          expect(truck.pos.y).toBeCloseTo(expected, 6);
          expect(truck.pos.y + TRUCKS_CONFIG.hitOffsetY).toBeGreaterThan(
            samplePoValleyHeight(truck.pos.x, truck.pos.z),
          );
        }
      }
      maxTruckY = Math.max(maxTruckY, combat.trucks[0]!.pos.y);
    }
    const lead = combat.trucks[0]!;
    expect(lead.pos.x).toBeLessThan(-1400);
    expect(maxTruckY).toBeGreaterThan(20);
    expect(lead.pos.y).toBeGreaterThan(20);
    expect(lead.pos.y).toBeCloseTo(
      Math.max(TRUCKS_CONFIG.spawn.y, samplePoValleyHeight(lead.pos.x, lead.pos.z)),
      6,
    );
  });

  it('predicts and detonates bombs against Veneto hill elevation', () => {
    const impact = predictBallisticImpact(
      { x: MONTELLO.x, y: 220, z: MONTELLO.z },
      { x: 0, y: 0, z: 0 },
      0,
      14,
      samplePoValleyHeight,
    );
    expect(impact.pos.y).toBeGreaterThan(50);
    expect(
      Math.abs(impact.pos.y - samplePoValleyHeight(impact.pos.x, impact.pos.z)),
    ).toBeLessThanOrEqual(2);

    const terrainAtRelease = samplePoValleyHeight(MONTELLO.x, MONTELLO.z);
    const combat = createCombatState();
    const bomb = combat.bombs.items[0]!;
    bomb.active = true;
    bomb.pos = { x: MONTELLO.x, y: terrainAtRelease + 20, z: MONTELLO.z };
    bomb.prevPos = { ...bomb.pos };
    bomb.vel = { x: 0, y: -10, z: 0 };
    bomb.ttl = 14;
    const playerPos = { x: MONTELLO.x + 40, y: terrainAtRelease + 80, z: MONTELLO.z };
    for (let i = 0; i < 180 && bomb.active; i += 1) {
      stepBombsAndBlasts(combat, FIXED_DT, GROUND_Y, playerPos, samplePoValleyHeight);
    }
    expect(bomb.active).toBe(false);
    const blast = combat.explosions.find((e) => e.kind === 'bomb');
    expect(blast).toBeDefined();
    expect(blast!.pos.y).toBeGreaterThan(70);
    expect(blast!.pos.y).toBeGreaterThanOrEqual(
      samplePoValleyHeight(blast!.pos.x, blast!.pos.z) - 0.5,
    );

    // Player bullets terminate on hill terrain rather than passing through it.
    const hillCombat = createCombatState();
    const bullet = hillCombat.playerBullets.items[0]!;
    bullet.active = true;
    bullet.pos = { x: MONTELLO.x, y: terrainAtRelease + 0.5, z: MONTELLO.z };
    bullet.prevPos = { ...bullet.pos };
    bullet.vel = { x: 0, y: -60, z: 0 };
    bullet.ttl = 2;
    bullet.damage = 3;
    stepPlayerBullets(hillCombat, FIXED_DT, GROUND_Y, samplePoValleyHeight);
    expect(bullet.active).toBe(false);
  });

  it('keeps Flak emplacements on their pads and Flak bursts above terrain', () => {
    for (const flak of TARGETS_CONFIG.flakPositions) {
      const terrain = samplePoValleyHeight(flak.pos.x, flak.pos.z);
      expect(Math.abs(flak.pos.y - terrain)).toBeLessThanOrEqual(0.5);
    }

    const state = createInitialGameState();
    const player = state.player;
    const px = -900;
    const pz = 1500;
    const terrain = samplePoValleyHeight(px, pz);
    expect(terrain).toBeGreaterThan(20);
    player.isOnGround = false;
    player.isDead = false;
    player.pos = { x: px, y: terrain + 6, z: pz };
    player.prevPos = { ...player.pos };
    player.velocity = { x: 0, y: 0, z: 0 };
    player.speed = 0;
    const combat = createCombatState();
    const rng = createRng(5);
    for (let i = 0; i < Math.round(1.6 / FIXED_DT); i += 1) {
      stepFlak(combat, player, FIXED_DT, rng, GROUND_Y, () => undefined, samplePoValleyHeight);
    }
    const shell = combat.flakShells.find((s) => s.active);
    expect(shell).toBeDefined();
    const burstTerrain = samplePoValleyHeight(shell!.burstPos.x, shell!.burstPos.z);
    expect(shell!.burstPos.y).toBeGreaterThanOrEqual(
      burstTerrain + FLAK_CONFIG.minBurstHeight - 1e-6,
    );
  });

  it('clamps wingmen and crashes the Bf-109 against hill terrain', () => {
    const state = createInitialGameState();
    state.player.isOnGround = false;
    state.player.pos = { x: MONTELLO.x, y: HILL_T + 140, z: MONTELLO.z };
    state.player.prevPos = { ...state.player.pos };
    state.player.rotationDeg = { x: 0, y: 0, z: 0 };
    const combat = createCombatState();
    const wing = combat.wingmen[0]!;
    wing.active = true;
    wing.joined = true;
    wing.phase = 'FORMATION';
    wing.pos = { x: MONTELLO.x, y: 5, z: MONTELLO.z };
    wing.prevPos = { ...wing.pos };
    stepWingmen([wing], state, 'NAVIGATE', FIXED_DT, samplePoValleyHeight);
    expect(wing.pos.y).toBeGreaterThanOrEqual(
      samplePoValleyHeight(wing.pos.x, wing.pos.z) + WINGMEN_CONFIG.groundClearance - 0.01,
    );

    const fighterCombat = createCombatState();
    const f = fighterCombat.fighter;
    f.active = true;
    f.alive = true;
    f.speed = ENEMY_CONFIG.speed;
    f.pos = { x: MONTELLO.x, y: HILL_T + 2, z: MONTELLO.z };
    f.prevPos = { ...f.pos };
    f.rotationDeg = { x: 0, y: 0, z: 0 };
    f.prevRotationDeg = { ...f.rotationDeg };
    f.velocity = { x: 0, y: 0, z: -ENEMY_CONFIG.speed };
    stepEnemyFighter(fighterCombat, null, FIXED_DT, GROUND_Y, samplePoValleyHeight);
    expect(f.alive).toBe(false);
    const crash = fighterCombat.explosions.find((e) => e.kind === 'fighter');
    expect(crash).toBeDefined();
    expect(crash!.pos.y).toBeGreaterThan(60);
  });

  it('aligns railYAtZ with samplePoValleyHeight along the playable corridor (outside bridge/causeway)', () => {
    for (let z = -1200; z <= 3800; z += 25) {
      const rx = railXAtZ(z);
      const railY = railYAtZ(z, rx);
      const ground = samplePoValleyHeight(rx, z);
      if (z >= 1900 && z <= 3250) {
        // Intentionally elevated bridge approach / deck corridor.
        expect(railY).toBeGreaterThanOrEqual(ground - 0.05);
        continue;
      }
      const clearance = z < 1900 ? 0.8 : 1.1;
      expect(Math.abs(railY - clearance - ground)).toBeLessThanOrEqual(1.5);
    }
  });

  it('keeps poValleyHeight.ts and pure gameplay dirs free of Three.js imports', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
    const heightSrc = fs.readFileSync(new URL('../src/world/poValleyHeight.ts', import.meta.url), 'utf8');
    expect(heightSrc).not.toMatch(/from ['"]three['"]/);
    for (const dir of ['flight', 'combat', 'mission', 'save']) {
      const dirUrl = new URL(`../src/${dir}/`, import.meta.url);
      for (const name of fs.readdirSync(dirUrl).filter((f) => f.endsWith('.ts'))) {
        const text = fs.readFileSync(new URL(name, dirUrl), 'utf8');
        expect(text, `${dir}/${name}`).not.toMatch(/from ['"]three['"]/);
      }
    }
    expect(FLIGHT_CONFIG.wheelHeight).toBeGreaterThan(0);
  });
});
