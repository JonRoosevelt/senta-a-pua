import { describe, expect, it } from 'vitest';
import {
  BOMB_CONFIG,
  ENEMY_CONFIG,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
  WEAPONS_CONFIG,
} from '../src/combat/config.ts';
import * as THREE from 'three';
import { createCombatState, damageTrainCar, type CombatState } from '../src/combat/targets.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import {
  createMissionFlowState,
  showPilotLost,
  stepMissionFlow,
  type MissionFlowState,
} from '../src/mission/missionFlow.ts';
import {
  MISSION_RULES,
  SECONDARY_GROUPS,
  computeMissionGrade,
  evaluateSecondaryGroups,
  type GradeSummary,
} from '../src/mission/rules.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';

function summary(partial: Partial<GradeSummary> = {}): GradeSummary {
  return {
    outcome: 'debrief',
    bridgeDestroyed: true,
    flaksDestroyed: 3,
    locomotiveDestroyed: true,
    boxcarsDestroyed: 5,
    trucksDestroyed: 6,
    fightersDestroyed: 1,
    pilotsLost: 0,
    integrityPct: 100,
    ...partial,
  };
}

describe('Mission rules single source (Wave 5)', () => {
  it('derives all rule values from the combat and world configs', () => {
    expect(MISSION_RULES.victory.pillarsToDestroy).toBe(TARGETS_CONFIG.bridgeDestroyThreshold);
    expect(MISSION_RULES.victory.pillarsToDestroy).toBe(2);
    expect(MISSION_RULES.victory.pillarsTotal).toBe(TARGETS_CONFIG.pillarIds.length);
    expect(MISSION_RULES.victory.pillarsTotal).toBe(3);
    expect(MISSION_RULES.victory.pillarHealth).toBe(TARGETS_CONFIG.pillarHealth);
    expect(MISSION_RULES.victory.pillarHealth).toBe(100);
    expect(MISSION_RULES.victory.egressExitZ).toBe(1650);
    expect(MISSION_RULES.victory.returnConfirmDelaySec).toBe(2);
    expect(MISSION_RULES.victory.baseReturnRadius).toBe(600);

    expect(MISSION_RULES.failure.pilotsTotal).toBe(WORLD_CONFIG.mission.totalPilots);
    expect(MISSION_RULES.failure.pilotsTotal).toBe(6);
    expect(MISSION_RULES.failure.deathsPerPilot).toBe(WORLD_CONFIG.mission.maxDeathsAtCheckpoint);
    expect(MISSION_RULES.failure.deathsPerPilot).toBe(3);
    expect(MISSION_RULES.failure.outOfOrdnanceBeforeBridgeDown).toBe(true);

    expect(MISSION_RULES.resources.hullPct).toBe(100);
    expect(MISSION_RULES.resources.ammo).toBe(WORLD_CONFIG.mission.maxAmmo);
    expect(MISSION_RULES.resources.ammo).toBe(400);
    expect(MISSION_RULES.resources.roundsPerVolley).toBe(WEAPONS_CONFIG.roundsPerVolley);
    expect(MISSION_RULES.resources.roundsPerVolley).toBe(8);
    expect(MISSION_RULES.resources.bulletDamage).toBe(WEAPONS_CONFIG.bulletDamage);
    expect(MISSION_RULES.resources.bulletDamage).toBe(3);
    expect(MISSION_RULES.resources.bombs).toBe(BOMB_CONFIG.count);
    expect(MISSION_RULES.resources.bombs).toBe(2);
    expect(MISSION_RULES.resources.bombDamage).toBe(BOMB_CONFIG.maxDamage);
    expect(MISSION_RULES.resources.bombDamage).toBe(160);
    expect(MISSION_RULES.resources.bombBlastRadius).toBe(BOMB_CONFIG.blastRadius);
    expect(MISSION_RULES.resources.bombDamage).toBeGreaterThanOrEqual(TARGETS_CONFIG.pillarHealth);
    expect(MISSION_RULES.train.speed).toBe(TRAIN_CONFIG.speed);
    expect(MISSION_RULES.train.brakeTimeSec).toBe(TRAIN_CONFIG.brakeTimeSec);
    expect(MISSION_RULES.train.brakeTimeSec).toBeLessThanOrEqual(1.5);
    expect(MISSION_RULES.train.escapeZ).toBe(TRAIN_CONFIG.escapeZ);
    expect(MISSION_RULES.train.deckStartZ).toBe(2280);
    expect(MISSION_RULES.train.deckEndZ).toBe(2620);
  });

  it('defines five secondary groups matching config totals and thresholds', () => {
    expect(SECONDARY_GROUPS).toHaveLength(5);
    expect(MISSION_RULES.secondariesRequired).toBe(5);
    const byId = Object.fromEntries(SECONDARY_GROUPS.map((g) => [g.id, g]));
    expect(byId.flak).toMatchObject({
      total: TARGETS_CONFIG.flakPositions.length,
      threshold: 2,
    });
    expect(byId.loco).toMatchObject({ total: 1, threshold: 1 });
    expect(byId.boxcars).toMatchObject({
      total: TRAIN_CONFIG.boxcarCount,
      threshold: 3,
    });
    expect(byId.trucks).toMatchObject({ total: TRUCKS_CONFIG.count, threshold: 3 });
    expect(byId.fighters).toMatchObject({
      total: ENEMY_CONFIG.fighterCount,
      threshold: 1,
    });
  });

  it('evaluates each secondary group at its exact threshold', () => {
    expect(
      evaluateSecondaryGroups({
        flaksDestroyed: 1,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 2,
        trucksDestroyed: 2,
        fightersDestroyed: 0,
      }),
    ).toEqual({ flak: false, loco: false, boxcars: false, trucks: false, fighters: false });
    expect(
      evaluateSecondaryGroups({
        flaksDestroyed: 2,
        locomotiveDestroyed: true,
        boxcarsDestroyed: 3,
        trucksDestroyed: 3,
        fightersDestroyed: 1,
      }),
    ).toEqual({ flak: true, loco: true, boxcars: true, trucks: true, fighters: true });
    const missOne = computeMissionGrade(summary({ flaksDestroyed: 1 }));
    expect(missOne.secondariesHit).toBe(4);
    expect(missOne.groups.flak).toBe(false);
    expect(computeMissionGrade(summary({ boxcarsDestroyed: 2 })).secondariesHit).toBe(4);
    expect(computeMissionGrade(summary({ trucksDestroyed: 2 })).secondariesHit).toBe(4);
    expect(computeMissionGrade(summary({ fightersDestroyed: 0 })).secondariesHit).toBe(4);
    expect(computeMissionGrade(summary({ locomotiveDestroyed: false })).secondariesHit).toBe(4);
  });

  it('awards OURO at 0 pilots lost, integrity >= 60 and >= 4 secondary groups', () => {
    const perfect = computeMissionGrade(summary());
    expect(perfect.grade).toBe('ouro');
    expect(perfect.secondariesHit).toBe(5);
    expect(computeMissionGrade(summary({ integrityPct: 60 })).grade).toBe('ouro');
    expect(computeMissionGrade(summary({ flaksDestroyed: 1 })).grade).toBe('ouro');
    expect(computeMissionGrade(summary({ boxcarsDestroyed: 2 })).grade).toBe('ouro');
    expect(computeMissionGrade(summary({ integrityPct: 60, fightersDestroyed: 0 })).grade).toBe(
      'ouro',
    );
  });

  it('falls back to PRATA on low integrity, 3 groups or 1 pilot lost, then BRONZE', () => {
    const lowIntegrity = computeMissionGrade(summary({ integrityPct: 59 }));
    expect(lowIntegrity.grade).toBe('prata');
    expect(lowIntegrity.secondariesHit).toBe(5);

    const threeGroups = computeMissionGrade(
      summary({
        flaksDestroyed: 1,
        fightersDestroyed: 0,
        integrityPct: 100,
      }),
    );
    expect(threeGroups.grade).toBe('prata');
    expect(threeGroups.secondariesHit).toBe(3);

    const onePilot = computeMissionGrade(
      summary({
        pilotsLost: 1,
        flaksDestroyed: 1,
        boxcarsDestroyed: 2,
        trucksDestroyed: 3,
        fightersDestroyed: 0,
      }),
    );
    expect(onePilot.grade).toBe('prata');
    expect(onePilot.secondariesHit).toBe(2);

    const onePilotOneGroup = computeMissionGrade(
      summary({
        pilotsLost: 1,
        flaksDestroyed: 1,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
      }),
    );
    expect(onePilotOneGroup.grade).toBe('bronze');
    expect(onePilotOneGroup.secondariesHit).toBe(1);

    const twoPilots = computeMissionGrade(summary({ pilotsLost: 2 }));
    expect(twoPilots.grade).toBe('bronze');
    expect(twoPilots.secondariesHit).toBe(5);

    const noSecondaries = computeMissionGrade(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 100,
      }),
    );
    expect(noSecondaries.grade).toBe('bronze');
    expect(noSecondaries.secondariesHit).toBe(0);
  });

  it('returns no grade when the bridge is intact or the mission did not end in debrief', () => {
    expect(computeMissionGrade(summary({ bridgeDestroyed: false })).grade).toBeNull();
    expect(computeMissionGrade(summary({ outcome: 'game_over' })).grade).toBeNull();
    expect(computeMissionGrade(summary({ outcome: 'out_of_ordnance' })).grade).toBeNull();
    expect(
      computeMissionGrade(summary({ outcome: 'game_over', pilotsLost: 6, integrityPct: 0 })).grade,
    ).toBeNull();
    const intact = computeMissionGrade(summary({ bridgeDestroyed: false }));
    expect(intact.secondariesHit).toBe(5);
    expect(intact.groups).toEqual({
      flak: true,
      loco: true,
      boxcars: true,
      trucks: true,
      fighters: true,
    });
  });
});

describe('HUD rules data and pilot-lost cue', () => {
  function overlayFor(
    flowState: 'NAVIGATE' | 'TARGET_RUN',
    mutate?: (c: CombatState, s: GameState, f: MissionFlowState) => void,
  ) {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const combat = createCombatState();
    const flow = createMissionFlowState(flowState);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    camera.position.set(0, 120, -400);
    camera.lookAt(80, 16, 2450);
    camera.updateMatrixWorld();
    mutate?.(combat, state, flow);
    return { state, combat, flow, overlay: buildHudOverlay(state, combat, flow, camera, 1280, 720, 0) };
  }

  it('splits primary objectives, five secondary groups, pilot pips and train status', () => {
    const { overlay } = overlayFor('TARGET_RUN', (_c, s) => {
      s.player.pos.x = 80;
      s.player.pos.y = 100;
      s.player.pos.z = 2600;
    });
    expect(overlay.primaryObjectives.map((o) => o.id)).toEqual([
      'takeoff',
      'form_up',
      'navigate',
      'bridge',
      'egress',
    ]);
    expect(overlay.secondaryGroups.map((g) => g.id)).toEqual([
      'flak',
      'loco',
      'boxcars',
      'trucks',
      'fighters',
    ]);
    expect(overlay.secondaryGroups.map((g) => g.total)).toEqual([3, 1, 5, 6, 1]);
    expect(overlay.secondaryGroups.map((g) => g.threshold)).toEqual([2, 1, 3, 3, 1]);
    expect(overlay.secondaryGroups.every((g) => !g.done)).toBe(true);
    expect(overlay.secondaryLine).toBe('Flak 0/3 · Trem – · Comboio 0/6 · Caças 0/1');
    expect(overlay.pilotsRemaining).toBe(6);
    expect(overlay.pilotsTotal).toBe(6);
    expect(overlay.deathsAtCheckpoint).toBe(0);
    expect(overlay.maxDeathsAtCheckpoint).toBe(3);
    expect(overlay.secondaryStatus?.train).toBe('Loco – · 0/5');
    expect(overlay.secondary.some((m) => m.kind === 'train')).toBe(true);
    expect(overlay.pilotLost).toBeNull();
    expect(overlay.banner).toBeNull();

    const down = overlayFor('TARGET_RUN', (c, s) => {
      s.player.pos.x = 80;
      s.player.pos.y = 100;
      s.player.pos.z = 2600;
      damageTrainCar(c, c.train.loco, 999, 'gun');
    });
    expect(down.overlay.secondaryStatus?.train).toBe('Loco ✓ · 0/5');
    expect(down.overlay.secondaryGroups.find((g) => g.id === 'loco')?.done).toBe(true);
    expect(down.overlay.secondaryLine).toContain('Trem ✓');
    expect(down.overlay.objectives.find((o) => o.id === 'train')?.detail).toBe('Loco ✓ · 0/5');

    const escaped = overlayFor('TARGET_RUN', (c, s) => {
      s.player.pos.x = 80;
      s.player.pos.y = 100;
      s.player.pos.z = 2600;
      c.train.escaped = true;
    });
    expect(escaped.overlay.secondaryStatus?.train).toBe('Trem escapou');
    expect(escaped.overlay.secondaryLine).toContain('Trem escapou');
    expect(escaped.overlay.secondaryGroups.find((g) => g.id === 'loco')?.escaped).toBe(true);
    expect(escaped.overlay.secondary.some((m) => m.kind === 'train')).toBe(false);
  });

  it('exposes the one-shot pilot-lost banner and clears it after its duration', () => {
    const { overlay, flow, state, combat } = overlayFor('NAVIGATE', (_c, _s, f) => {
      showPilotLost(f, 'Ten. Rui Moreira Lima');
    });
    expect(overlay.pilotLost).toEqual({
      name: 'Ten. Rui Moreira Lima',
      text: 'PILOTO PERDIDO — Ten. Rui Moreira Lima',
      seq: 1,
    });
    expect(overlay.banner).toEqual({
      title: 'PILOTO PERDIDO',
      text: 'Ten. Rui Moreira Lima',
      seq: 100001,
    });
    expect(flow.pilotLost?.remainingSec).toBeGreaterThan(0);
    stepMissionFlow(flow, state, combat, 3.3);
    expect(flow.pilotLost).toBeNull();
    expect(flow.banner).toBeNull();
  });

  it('fires the pilot-lost banner when the third crash at a checkpoint costs a pilot', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    for (let crash = 1; crash <= 3; crash += 1) {
      session.killPlayer();
      expect(state.mission.deathsAtCheckpoint).toBe(crash === 3 ? 0 : crash);
      if (crash < 3) {
        for (let i = 0; i < 200 && state.player.isDead; i += 1) session.step(FIXED_DT, createFlightInput());
        expect(state.mission.pilotsRemaining).toBe(6);
        expect(session.flow.pilotLost).toBeNull();
      }
    }
    expect(state.mission.pilotsRemaining).toBe(5);
    expect(state.mission.deadPilots).toHaveLength(1);
    expect(session.flow.pilotLost?.name).toBe(state.mission.deadPilots[0]);
    expect(session.flow.pilotLost?.seq).toBe(1);
  });
});
