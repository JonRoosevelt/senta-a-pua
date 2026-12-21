import { describe, expect, it } from 'vitest';
import {
  buildWorldRenderState,
  createInitialGameState,
  getStateLabel,
  snapshotPlayerPrevious,
  stepIdleBootstrap,
} from '../src/core/state.ts';
import {
  MISSION_STATE_ORDER,
  STATE_LABELS,
  stateFromIndex,
  stateIndex,
  type MissionState,
} from '../src/mission/states.ts';

describe('GameState & WorldRenderState contracts', () => {
  it('initializes P-47 on the runway matching Mission 1 takeoff spawn at the title menu', () => {
    const state = createInitialGameState();

    expect(state.player.pos).toEqual({ x: 0, y: 1.6, z: -690 });
    expect(state.player.rotationDeg).toEqual({ x: 0, y: 180, z: 0 });
    expect(state.player.isOnGround).toBe(true);
    expect(state.player.takeoffMode).toBe(true);
    expect(state.player.health).toBe(100);
    expect(state.mission.screen).toBe('menu');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(state.mission.stateLabel).toBe('Decolagem');
    expect(state.mission.checkpointId).toBe('');
    expect(state.mission.campaignStarted).toBe(false);
    expect(state.mission.hasPendingRestore).toBe(false);
  });

  it('translates all MissionState keys to pt-BR and falls back for unknown', () => {
    const keys = Object.keys(STATE_LABELS) as MissionState[];
    // 12 legacy Piave states (0..11) + 14 Sprint 2 states appended at indices 12..25.
    expect(keys).toHaveLength(26);
    expect(keys).toHaveLength(MISSION_STATE_ORDER.length);
    for (const k of keys) {
      expect(getStateLabel(k)).toBe(STATE_LABELS[k]);
      expect(getStateLabel(k)).not.toBe(k);
    }
    expect(getStateLabel('UNKNOWN_STATE')).toBe('Desconhecido');
  });

  it('keeps Godot v1 state indices 0..9 stable and appends Phase 2 states', () => {
    expect(stateIndex('TAKEOFF')).toBe(0);
    expect(stateIndex('FORM_UP')).toBe(1);
    expect(stateIndex('NAVIGATE')).toBe(2);
    expect(stateIndex('TARGET_RUN')).toBe(3);
    expect(stateIndex('TARGET_RUN_ANALYSIS')).toBe(4);
    expect(stateIndex('TARGET_IDENTIFIED')).toBe(5);
    expect(stateIndex('ATTACK_TARGET')).toBe(6);
    expect(stateIndex('EGRESS')).toBe(7);
    expect(stateIndex('RETURN_TO_BASE')).toBe(8);
    expect(stateIndex('DEBRIEFING')).toBe(9);
    expect(stateIndex('SUPPRESS_DEFENSES')).toBe(10);
    expect(stateIndex('GERMAN_RESPONSE')).toBe(11);
    for (const key of MISSION_STATE_ORDER) {
      expect(stateFromIndex(stateIndex(key))).toBe(key);
    }
    expect(stateFromIndex(-1)).toBeNull();
    expect(stateFromIndex(99)).toBeNull();
    expect(stateFromIndex(1.5)).toBeNull();
  });

  it('interpolates position and wraps shortest angular path across 0/360', () => {
    const state = createInitialGameState();
    state.player.pos = { x: 0, y: 10, z: 0 };
    state.player.rotationDeg = { x: 0, y: 350, z: 0 };
    snapshotPlayerPrevious(state.player);

    state.player.pos = { x: 20, y: 30, z: 40 };
    state.player.rotationDeg = { x: 10, y: 10, z: -20 };

    const render = buildWorldRenderState(state, 0.5);
    expect(render.player.pos).toEqual({ x: 10, y: 20, z: 20 });
    expect(render.player.rotationDeg.x).toBeCloseTo(5, 6);
    expect(((render.player.rotationDeg.y % 360) + 360) % 360).toBeCloseTo(0, 6);
    expect(render.player.rotationDeg.z).toBeCloseTo(-10, 6);
  });

  it('advances idle bootstrap propeller and simulation clock deterministically', () => {
    const state = createInitialGameState();
    stepIdleBootstrap(state, 1 / 60);
    expect(state.player.propAngle).toBeGreaterThan(0);
    expect(state.mission.simTimeMs).toBeCloseTo(1000 / 60, 4);
  });
});
