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
import { createCombatState, damageTrainCar, startTrucks, type CombatState } from '../src/combat/targets.ts';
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
  STAR_RANK_LABELS,
  STAR_TIERS,
  computeMissionRating,
  evaluateSecondaryGroups,
  type RatingSummary,
} from '../src/mission/rules.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';

function summary(partial: Partial<RatingSummary> = {}): RatingSummary {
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
    roundsFired: 160,
    roundsHit: 64,
    bombsDropped: 2,
    bombsHit: 2,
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
    expect(MISSION_RULES.resources.ammo).toBe(720);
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
    const missOne = computeMissionRating(summary({ flaksDestroyed: 1 }));
    expect(missOne.secondariesHit).toBe(4);
    expect(missOne.groups.flak).toBe(false);
    expect(computeMissionRating(summary({ boxcarsDestroyed: 2 })).secondariesHit).toBe(4);
    expect(computeMissionRating(summary({ trucksDestroyed: 2 })).secondariesHit).toBe(4);
    expect(computeMissionRating(summary({ fightersDestroyed: 0 })).secondariesHit).toBe(4);
    expect(computeMissionRating(summary({ locomotiveDestroyed: false })).secondariesHit).toBe(4);
  });

  it('derives the 1-5 star rating config, tiers and rank labels', () => {
    const cfg = MISSION_RULES.rating;
    expect(cfg.weights).toEqual({ objectives: 40, hull: 25, pilots: 20, efficiency: 15 });
    expect(cfg.weights.objectives + cfg.weights.hull + cfg.weights.pilots + cfg.weights.efficiency).toBe(
      100,
    );
    expect(cfg.objectives.bridgeBasePts).toBe(16);
    expect(cfg.objectives.bridgeBasePts + cfg.objectives.perSecondaryPts * 5).toBeCloseTo(40, 6);
    expect(cfg.tiers.five).toEqual({
      minScore: 88,
      maxPilotsLost: 0,
      minIntegrityPct: 65,
      minSecondaries: 4,
    });
    expect(cfg.tiers.four).toEqual({ minScore: 72, maxPilotsLost: 1 });
    expect(cfg.tiers.three.minScore).toBe(54);
    expect(cfg.tiers.two.minScore).toBe(36);
    expect(cfg.tiers.one.minScore).toBe(0);
    expect(cfg.pilotLossCaps).toEqual({ oneLostMaxStars: 4, twoLostMaxStars: 3 });
    expect(STAR_RANK_LABELS).toEqual({
      1: 'RETORNO NO LIMITE',
      2: 'RETORNO COM AVARIAS',
      3: 'MISSÃO CUMPRIDA',
      4: 'PILOTO DISTINTO',
      5: 'ÁS DO PIAVE',
    });
    expect(STAR_TIERS.map((t) => [t.stars, t.rankLabel, t.minScore])).toEqual([
      [1, 'RETORNO NO LIMITE', 0],
      [2, 'RETORNO COM AVARIAS', 36],
      [3, 'MISSÃO CUMPRIDA', 54],
      [4, 'PILOTO DISTINTO', 72],
      [5, 'ÁS DO PIAVE', 88],
    ]);
  });

  it('awards 5 stars (ÁS DO PIAVE) at 88+ with no pilot losses, hull >= 65 and >= 4 secondaries', () => {
    const perfect = computeMissionRating(summary());
    expect(perfect.stars).toBe(5);
    expect(perfect.rankLabel).toBe('ÁS DO PIAVE');
    expect(perfect.score).toBe(100);
    expect(perfect.secondariesHit).toBe(5);
    expect(perfect.groups).toEqual({
      flak: true,
      loco: true,
      boxcars: true,
      trucks: true,
      fighters: true,
    });
    expect(perfect.factors).toEqual({
      objectivesPts: 40,
      objectivesPct: 100,
      objectivesLabel: 'Ponte + 5/5',
      hullPts: 25,
      hullPct: 100,
      pilotsPts: 20,
      pilotsLost: 0,
      efficiencyPts: 15,
      efficiencyPct: 100,
    });

    // Secondary count gate: 3 groups still scores >= 88 but is capped to 4 stars.
    const threeGroups = computeMissionRating(summary({ boxcarsDestroyed: 2, fightersDestroyed: 0 }));
    expect(threeGroups.secondariesHit).toBe(3);
    expect(threeGroups.score).toBeGreaterThanOrEqual(88);
    expect(threeGroups.stars).toBe(4);

    // Hull gate: 64% fails the 65% 5-star floor even with score >= 88.
    const hullGate = computeMissionRating(summary({ integrityPct: 64 }));
    expect(hullGate.score).toBeGreaterThanOrEqual(88);
    expect(hullGate.stars).toBe(4);
    expect(computeMissionRating(summary({ integrityPct: 65 })).stars).toBe(5);

    // Worst-case hull across the mission (telemetry min) feeds the hull factor.
    const damaged = computeMissionRating(summary({ integrityPct: 100, minIntegrityPct: 60 }));
    expect(damaged.factors.hullPct).toBe(60);
    expect(damaged.factors.hullPts).toBe(15);
    expect(damaged.stars).toBe(4);

    // Exact 4-of-5 secondaries still earns 5 stars when flown cleanly.
    expect(computeMissionRating(summary({ flaksDestroyed: 1 })).stars).toBe(5);
  });

  it('awards 4 stars (PILOTO DISTINTO) at score >= 72 with at most 1 pilot lost', () => {
    // 2 secondaries: 25.6 + 25 + 20 + 15 = 85.6 -> 4 stars.
    const twoGroups = computeMissionRating(
      summary({ flaksDestroyed: 2, locomotiveDestroyed: true, boxcarsDestroyed: 0, trucksDestroyed: 0, fightersDestroyed: 0 }),
    );
    expect(twoGroups.secondariesHit).toBe(2);
    expect(twoGroups.score).toBeCloseTo(85.6, 6);
    expect(twoGroups.stars).toBe(4);
    expect(twoGroups.rankLabel).toBe('PILOTO DISTINTO');

    // Exact 72 boundary: 0 secondaries (16) + hull 100 (25) + pilots 20 + efficiency 11.
    const boundary = computeMissionRating(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        roundsFired: 100,
        roundsHit: 17,
        bombsDropped: 2,
        bombsHit: 2,
      }),
    );
    expect(boundary.score).toBeCloseTo(72, 6);
    expect(boundary.stars).toBe(4);

    // Just under 72 drops to 3 stars.
    const below = computeMissionRating(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 80,
      }),
    );
    expect(below.score).toBeCloseTo(71, 6);
    expect(below.stars).toBe(3);
  });

  it('awards 3 stars (MISSÃO CUMPRIDA) at score 54-71.9 and 2 stars at 36-53.9', () => {
    const three = computeMissionRating(
      summary({
        flaksDestroyed: 1,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 40,
      }),
    );
    // 16 + 10 + 20 + 15 = 61
    expect(three.score).toBe(61);
    expect(three.stars).toBe(3);
    expect(three.rankLabel).toBe('MISSÃO CUMPRIDA');

    // Exact 54 boundary: 0 secondaries (16) + hull 20% (5) + pilots 20 + efficiency 13.
    const boundary = computeMissionRating(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 20,
        roundsFired: 50,
        roundsHit: 15,
        bombsDropped: 2,
        bombsHit: 2,
      }),
    );
    expect(boundary.score).toBe(54.3);
    expect(boundary.stars).toBe(3);

    // Heavy damage (hull 0) with no secondaries: 16 + 0 + 20 + 15 = 51 -> 2 stars.
    const two = computeMissionRating(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 0,
      }),
    );
    expect(two.score).toBe(51);
    expect(two.stars).toBe(2);
    expect(two.rankLabel).toBe('RETORNO COM AVARIAS');

    // Exact 36 boundary: 0 secondaries + hull 0 + clean pilots + zero efficiency (every shot missed).
    const lowBoundary = computeMissionRating(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 0,
        roundsFired: 100,
        roundsHit: 0,
        bombsDropped: 2,
        bombsHit: 0,
      }),
    );
    expect(lowBoundary.score).toBe(36);
    expect(lowBoundary.stars).toBe(2);
  });

  it('awards 1 star (RETORNO NO LIMITE) below 36 and enforces pilot-loss caps', () => {
    // 16 + 0 + 10 + 0 = 26 -> 1 star.
    const one = computeMissionRating(
      summary({
        flaksDestroyed: 0,
        locomotiveDestroyed: false,
        boxcarsDestroyed: 0,
        trucksDestroyed: 0,
        fightersDestroyed: 0,
        integrityPct: 0,
        pilotsLost: 1,
        roundsFired: 100,
        roundsHit: 0,
        bombsDropped: 2,
        bombsHit: 0,
      }),
    );
    expect(one.score).toBe(26);
    expect(one.stars).toBe(1);
    expect(one.rankLabel).toBe('RETORNO NO LIMITE');
    expect(one.factors.pilotsPts).toBe(10);

    // 1 pilot lost with a near-perfect run: 40 + 25 + 10 + 15 = 90 -> capped at 4 stars.
    const oneLost = computeMissionRating(summary({ pilotsLost: 1 }));
    expect(oneLost.score).toBe(90);
    expect(oneLost.stars).toBe(4);

    // 2 pilots lost: pilots factor scores 0 and stars are capped at 3 even at score 80.
    const twoLost = computeMissionRating(summary({ pilotsLost: 2 }));
    expect(twoLost.factors.pilotsPts).toBe(0);
    expect(twoLost.score).toBe(80);
    expect(twoLost.stars).toBe(3);

    // 3+ pilots lost behave like 2+ (zero points, 3-star cap).
    const threeLost = computeMissionRating(summary({ pilotsLost: 3 }));
    expect(threeLost.factors.pilotsPts).toBe(0);
    expect(threeLost.stars).toBe(3);
  });

  it('scores combat efficiency from telemetry without dividing by zero', () => {
    // Bombs-only clean bridge kill (0 rounds fired): full efficiency 15.
    const bombsOnly = computeMissionRating(
      summary({ roundsFired: 0, roundsHit: 0, bombsDropped: 2, bombsHit: 2 }),
    );
    expect(bombsOnly.factors.efficiencyPts).toBe(15);
    expect(bombsOnly.factors.efficiencyPct).toBe(100);
    expect(bombsOnly.stars).toBe(5);

    // Zero shots and zero bombs is also full efficiency (no NaN, no divide by zero).
    const noOrdnance = computeMissionRating(summary({ roundsFired: 0, roundsHit: 0, bombsDropped: 0, bombsHit: 0 }));
    expect(noOrdnance.factors.efficiencyPts).toBe(15);
    expect(Number.isFinite(noOrdnance.score)).toBe(true);

    // Missing telemetry fields default to zero shots / zero bombs -> full efficiency.
    const legacy = computeMissionRating({
      outcome: 'debrief',
      bridgeDestroyed: true,
      flaksDestroyed: 3,
      locomotiveDestroyed: true,
      boxcarsDestroyed: 5,
      trucksDestroyed: 6,
      fightersDestroyed: 1,
      pilotsLost: 0,
      integrityPct: 100,
    });
    expect(legacy.factors.efficiencyPts).toBe(15);

    // 20% gun accuracy + 1/2 bombs: guns 3.5 + bombs 4 = 7.5 -> 50%.
    const partial = computeMissionRating(
      summary({ roundsFired: 100, roundsHit: 20, bombsDropped: 2, bombsHit: 1 }),
    );
    expect(partial.factors.efficiencyPts).toBe(7.5);
    expect(partial.factors.efficiencyPct).toBe(50);

    // Accuracy above 40% clamps at the 7-point gun cap.
    const sharp = computeMissionRating(summary({ roundsFired: 100, roundsHit: 90, bombsDropped: 2, bombsHit: 2 }));
    expect(sharp.factors.efficiencyPts).toBe(15);
    expect(sharp.factors.efficiencyPct).toBe(100);

    // More hits than fired or hits than bombs dropped are clamped defensively.
    const weird = computeMissionRating(summary({ roundsFired: 10, roundsHit: 99, bombsDropped: 1, bombsHit: 5 }));
    expect(weird.factors.efficiencyPts).toBe(15);
  });

  it('skipping secondary targets stays fair and never reaches 5 stars', () => {
    const skipBase = {
      flaksDestroyed: 0,
      locomotiveDestroyed: false,
      boxcarsDestroyed: 0,
      trucksDestroyed: 0,
      fightersDestroyed: 0,
    };
    const cleanSkip = computeMissionRating(summary(skipBase));
    // 16 (Ponte + 0/5) + 25 + 20 + 15 = 76 -> 4 stars max without secondaries.
    expect(cleanSkip.secondariesHit).toBe(0);
    expect(cleanSkip.score).toBe(76);
    expect(cleanSkip.stars).toBe(4);
    expect(cleanSkip.factors.objectivesLabel).toBe('Ponte + 0/5');
    expect(cleanSkip.factors.objectivesPts).toBe(16);

    // Typical Flak-damaged skip (hull 75): 16 + 18.75 + 20 + 15 = 69.75 -> 3 stars.
    const damagedSkip = computeMissionRating(summary({ ...skipBase, integrityPct: 75 }));
    expect(damagedSkip.stars).toBe(3);

    // Heavy damage skip (hull 30): 16 + 7.5 + 20 + 15 = 58.5 -> 3 stars; hull 0 + 0 eff -> 2 stars.
    expect(computeMissionRating(summary({ ...skipBase, integrityPct: 30 })).stars).toBe(3);
    const roughSkip = computeMissionRating(
      summary({ ...skipBase, integrityPct: 0, roundsFired: 100, roundsHit: 0, bombsDropped: 1, bombsHit: 0 }),
    );
    expect(roughSkip.score).toBe(36);
    expect(roughSkip.stars).toBe(2);
  });

  it('returns stars: null when the mission did not end in debrief or the bridge is intact', () => {
    const gameOver = computeMissionRating(summary({ outcome: 'game_over' }));
    expect(gameOver.stars).toBeNull();
    expect(gameOver.rankLabel).toBeNull();

    const ordnance = computeMissionRating(summary({ outcome: 'out_of_ordnance' }));
    expect(ordnance.stars).toBeNull();
    expect(ordnance.rankLabel).toBeNull();

    const intact = computeMissionRating(summary({ bridgeDestroyed: false }));
    expect(intact.stars).toBeNull();
    expect(intact.rankLabel).toBeNull();
    expect(intact.factors.objectivesPts).toBe(0);
    expect(intact.factors.objectivesLabel).toBe('Ponte intacta');
    expect(intact.secondariesHit).toBe(5);
    expect(intact.groups).toEqual({
      flak: true,
      loco: true,
      boxcars: true,
      trucks: true,
      fighters: true,
    });

    const dead = computeMissionRating(summary({ outcome: 'game_over', pilotsLost: 6, integrityPct: 0 }));
    expect(dead.stars).toBeNull();
    expect(dead.factors.pilotsPts).toBe(0);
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

  it('splits primary objectives, five secondary groups and pilot pips', () => {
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
    expect(overlay.pilotsRemaining).toBe(6);
    expect(overlay.pilotsTotal).toBe(6);
    expect(overlay.deathsAtCheckpoint).toBe(0);
    expect(overlay.maxDeathsAtCheckpoint).toBe(3);
    // Undiscovered groups stay hidden in the HUD and in the world.
    expect(overlay.secondaryReveals).toEqual([]);
    expect(overlay.secondary).toEqual([]);
    expect(overlay.flakMarkers).toEqual([]);
    expect(overlay.pilotLost).toBeNull();
    expect(overlay.banner).toBeNull();

    const down = overlayFor('TARGET_RUN', (c, s, f) => {
      s.player.pos.x = 80;
      s.player.pos.y = 100;
      s.player.pos.z = 2600;
      f.discovered.train = true;
      f.discovered.flak = true;
      f.discovered.trucks = true;
      f.discovered.fighters = true;
      f.discoverySeq.train = 1;
      f.discoverySeq.flak = 2;
      f.discoverySeq.trucks = 3;
      f.discoverySeq.fighters = 4;
      damageTrainCar(c, c.train.loco, 999, 'gun');
      startTrucks(c);
    });
    expect(down.overlay.secondaryReveals.map((r) => r.id)).toEqual([
      'flak',
      'train',
      'trucks',
      'fighters',
    ]);
    expect(down.overlay.secondaryReveals.map((r) => r.label)).toEqual([
      'Baterias Flak',
      'Trem de suprimentos',
      'Comboio de caminhões',
      'Caça inimigo',
    ]);
    expect(down.overlay.secondaryReveals.map((r) => r.countLabel)).toEqual([
      '0/3',
      'Loco ✓ · 0/5',
      '0/6 · 6 fuga',
      '0/1',
    ]);
    expect(down.overlay.secondaryReveals.find((r) => r.id === 'train')).toMatchObject({
      done: true,
      missed: false,
      isNew: false,
    });
    expect(down.overlay.secondaryGroups.find((g) => g.id === 'loco')?.done).toBe(true);
    expect(down.overlay.objectives.find((o) => o.id === 'train')?.detail).toBe('Loco ✓ · 0/5');
    expect(down.overlay.secondary.some((m) => m.kind === 'train')).toBe(true);
    expect(down.overlay.secondary.some((m) => m.kind === 'convoy')).toBe(true);
    expect(down.overlay.flakMarkers.length).toBeGreaterThan(0);

    const escaped = overlayFor('TARGET_RUN', (c, s, f) => {
      s.player.pos.x = 80;
      s.player.pos.y = 100;
      s.player.pos.z = 2600;
      f.discovered.train = true;
      f.discoverySeq.train = 1;
      c.train.escaped = true;
    });
    expect(escaped.overlay.secondaryReveals).toHaveLength(1);
    expect(escaped.overlay.secondaryReveals[0]).toMatchObject({
      id: 'train',
      countLabel: 'Escapou',
      done: false,
      missed: true,
    });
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
