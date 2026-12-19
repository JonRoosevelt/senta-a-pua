import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { damagePillar, startTrucks } from '../src/combat/targets.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { MISSION_FLOW_CONFIG, createMissionFlowState, type MissionFlowState } from '../src/mission/missionFlow.ts';
import { bearingDegTo } from '../src/mission/bounds.ts';
import { createMissionSession } from '../src/mission/session.ts';
import {
  bombSightLabelRect,
  bombSightLabelText,
  buildHudOverlay,
  labelRectsOverlap,
  separateSecondaryLabels,
  shouldSuppressTargetLabel,
  targetLabelRect,
  targetLabelText,
  type HudBombSight,
  type HudSecondaryMarker,
  type HudTargetMarker,
  type HudWorldBracket,
} from '../src/ui/hudData.ts';

function cameraFor(px: number, py: number, pz: number, lx: number, ly: number, lz: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
  camera.position.set(px, py, pz);
  camera.lookAt(lx, ly, lz);
  camera.updateMatrixWorld();
  return camera;
}

function makeOverlay(
  state: GameState,
  flow: MissionFlowState,
  camera: THREE.PerspectiveCamera,
  width = 1280,
  height = 720,
) {
  const session = createMissionSession(state);
  return buildHudOverlay(state, session.combat, flow, camera, width, height, 0);
}

describe('Wave 6 HUD polish and egress waypoint', () => {
  it('points the EGRESS waypoint south toward home with ROMPER CONTATO — VOE PARA O SUL', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.player.isOnGround = false;
    state.player.pos.x = 80;
    state.player.pos.y = 150;
    state.player.pos.z = 1800;
    state.player.rotationDeg.y = 0;
    const flow = createMissionFlowState('EGRESS');
    const camera = cameraFor(80, 180, 1900, 80, 130, 1200);
    const overlay = makeOverlay(state, flow, camera);
    expect(overlay.waypoint).not.toBeNull();
    expect(overlay.waypoint!.label).toBe('ROMPER CONTATO — VOE PARA O SUL');
    const expectedBearing = bearingDegTo(state.player.pos, MISSION_FLOW_CONFIG.egressSouthPoint);
    expect(overlay.waypoint!.bearingDeg).toBeCloseTo(expectedBearing, 5);
    expect(overlay.waypoint!.bearingDeg).toBeGreaterThan(150);
    expect(overlay.waypoint!.bearingDeg).toBeLessThan(210);
    expect(overlay.waypoint!.distanceM).toBeGreaterThan(1000);
    expect(overlay.target).toBeNull();
    expect(overlay.objectives.find((o) => o.id === 'egress')?.label).toBe('Romper contato / retornar');
  });

  it('does not show a Piave target marker during EGRESS or RETURN_TO_BASE', () => {
    for (const phase of ['EGRESS', 'RETURN_TO_BASE'] as const) {
      const state = createInitialGameState();
      state.mission.screen = 'mission';
      state.player.isOnGround = false;
      state.player.pos.x = 80;
      state.player.pos.y = 150;
      state.player.pos.z = 1900;
      const flow = createMissionFlowState(phase);
      const camera = cameraFor(80, 170, 2000, 80, 140, 2400);
      const overlay = makeOverlay(state, flow, camera);
      expect(overlay.target).toBeNull();
      expect(overlay.flakMarkers).toHaveLength(0);
      expect(overlay.waypoint === null || overlay.waypoint.bearingDeg > 90).toBe(true);
    }
  });

  it('separates a secondary COMBOIO label within 85x26 px of a FLAK label by at least 26 px', () => {
    const flak: HudWorldBracket = {
      id: 'flak:flak_south',
      label: 'FLAK 1',
      kind: 'flak',
      x: 500,
      y: 300,
      onScreen: true,
      distanceM: 400,
      locked: false,
    };
    const convoy: HudSecondaryMarker = {
      id: 'secondary:convoy',
      kind: 'convoy',
      label: 'COMBOIO',
      x: 560,
      y: 312,
      onScreen: true,
      distanceM: 800,
      locked: false,
    };
    const train: HudSecondaryMarker = {
      id: 'secondary:train',
      kind: 'train',
      label: 'TREM',
      x: 800,
      y: 200,
      onScreen: true,
      distanceM: 700,
      locked: false,
    };
    separateSecondaryLabels([convoy, train], [flak], 720);
    expect(Math.abs(convoy.x - flak.x)).toBeLessThanOrEqual(85);
    expect(Math.abs(convoy.y - flak.y)).toBeGreaterThan(26);
    expect(convoy.y).toBeGreaterThan(flak.y);
    expect(convoy.y).toBeCloseTo(flak.y + 28, 5);
    expect(convoy.x).toBe(560);
    expect(train.x).toBe(800);
    expect(train.y).toBe(200);

    const below: HudSecondaryMarker = {
      ...convoy,
      id: 'secondary:convoy',
      x: 480,
      y: 288,
    };
    separateSecondaryLabels([below], [flak], 720);
    expect(below.y).toBeLessThan(flak.y - 26);
    expect(below.y).toBeCloseTo(flak.y - 28, 5);
  });

  it('shifts secondary labels in the real HUD overlay pass and keeps offscreen markers untouched', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.player.isOnGround = false;
    state.player.pos.x = 80;
    state.player.pos.y = 120;
    state.player.pos.z = 1900;
    const flow = createMissionFlowState('TARGET_RUN');
    const session = createMissionSession(state);
    startTrucks(session.combat);
    const camera = cameraFor(0, 140, 1500, -40, 12, 2180);
    const overlay = buildHudOverlay(state, session.combat, flow, camera, 1280, 720, 0);
    for (const secondary of overlay.secondary) {
      if (!secondary.onScreen) continue;
      for (const flak of overlay.flakMarkers) {
        if (!flak.onScreen) continue;
        const collides = Math.abs(secondary.x - flak.x) <= 85 && Math.abs(secondary.y - flak.y) <= 26;
        expect(collides).toBe(false);
      }
    }
  });

  it('suppresses PONTE PIAVE when SOLTAR BOMBA! is active near the center reticle', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.altitudeAgl = 140;
    p.pos.x = 80;
    p.pos.y = 150;
    p.pos.z = 2780;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    p.speed = 60;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = -60;
    state.mission.touchAssist = false;
    const flow = createMissionFlowState('ATTACK_TARGET');
    const session = createMissionSession(state);
    damagePillar(session.combat, session.combat.pillars[1]!, 40, 'bomb');
    const camera = cameraFor(80, 190, 2920, 80, 40, 2450);
    const overlay = buildHudOverlay(state, session.combat, flow, camera, 1280, 720, 0);
    expect(overlay.bombSight).not.toBeNull();
    expect(overlay.bombSight!.onTarget).toBe(true);
    expect(overlay.bombSight!.released).toBe(false);
    expect(overlay.target).not.toBeNull();
    expect(overlay.target!.onScreen).toBe(true);
    expect(overlay.target!.labelHidden).toBe(true);
    expect(overlay.bombSight!.onScreen).toBe(true);
  });

  it('suppresses PONTE PIAVE with NO ALVO at live Δy = -72 px and leaves far distances visible', () => {
    const target: HudTargetMarker = {
      x: 640,
      y: 428,
      onScreen: true,
      angleRad: Math.PI / 2,
      distanceM: 190,
      locked: false,
      labelHidden: false,
    };
    const bombSight: HudBombSight = {
      x: 640,
      y: 500,
      onScreen: true,
      angleRad: Math.PI / 2,
      onTarget: true,
      released: true,
      timeSec: 4.3,
    };
    expect(target.y - bombSight.y).toBe(-72);
    expect(targetLabelText(target.distanceM)).toBe('PONTE PIAVE · 190 m');
    expect(bombSightLabelText(bombSight)).toBe('NO ALVO');
    expect(labelRectsOverlap(targetLabelRect(target), bombSightLabelRect(bombSight))).toBe(false);
    expect(shouldSuppressTargetLabel(target, bombSight)).toBe(true);
    target.labelHidden = shouldSuppressTargetLabel(target, bombSight);
    expect(target.labelHidden).toBe(true);
    expect(target.x).toBe(640);
    expect(target.y).toBe(428);

    const farTarget: HudTargetMarker = { ...target, y: 402, distanceM: 750, labelHidden: false };
    const farSight: HudBombSight = {
      ...bombSight,
      y: 578,
      onTarget: false,
      released: false,
      timeSec: 4.3,
    };
    expect(bombSightLabelText(farSight)).toBe('IMPACTO 4.3s');
    expect(shouldSuppressTargetLabel(farTarget, farSight)).toBe(false);
  });

  it('suppresses PONTE PIAVE when a released bomb is on target (NO ALVO) in the attack overlay', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.altitudeAgl = 140;
    p.pos.x = 80;
    p.pos.y = 150;
    p.pos.z = 2780;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    p.speed = 60;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = -60;
    state.mission.touchAssist = false;
    const flow = createMissionFlowState('ATTACK_TARGET');
    const session = createMissionSession(state);
    damagePillar(session.combat, session.combat.pillars[1]!, 40, 'bomb');
    const pillar = session.combat.pillars[1]!;
    session.combat.bombsRemaining = 0;
    const bomb = session.combat.bombs.items[0]!;
    bomb.active = true;
    bomb.pos.x = pillar.pos.x;
    bomb.pos.y = 150;
    bomb.pos.z = pillar.pos.z;
    bomb.prevPos.x = bomb.pos.x;
    bomb.prevPos.y = bomb.pos.y;
    bomb.prevPos.z = bomb.pos.z;
    bomb.vel.x = 0;
    bomb.vel.y = 0;
    bomb.vel.z = 0;
    bomb.ttl = 20;
    const camera = cameraFor(80, 190, 2920, 80, 40, 2450);
    const overlay = buildHudOverlay(state, session.combat, flow, camera, 1280, 720, 0);
    expect(overlay.target).not.toBeNull();
    expect(overlay.bombSight).not.toBeNull();
    expect(overlay.bombSight!.released).toBe(true);
    expect(overlay.bombSight!.onTarget).toBe(true);
    expect(bombSightLabelText(overlay.bombSight!)).toBe('NO ALVO');
    expect(
      labelRectsOverlap(
        targetLabelRect(overlay.target!),
        bombSightLabelRect(overlay.bombSight!),
      ),
    ).toBe(true);
    expect(overlay.target!.labelHidden).toBe(true);
    expect(overlay.target!.onScreen).toBe(true);
  });

  it('suppresses PONTE PIAVE when released IMPACTO and target clamp to the same offscreen corner', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.altitudeAgl = 150;
    p.pos.x = 80;
    p.pos.y = 150;
    p.pos.z = 3175;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    p.speed = 60;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = 60;
    state.mission.touchAssist = false;
    const flow = createMissionFlowState('SUPPRESS_DEFENSES');
    const session = createMissionSession(state);
    session.combat.bombsRemaining = 0;
    const bomb = session.combat.bombs.items[0]!;
    bomb.active = true;
    bomb.pos.x = 80;
    bomb.pos.y = 150;
    bomb.pos.z = 3000;
    bomb.prevPos.x = bomb.pos.x;
    bomb.prevPos.y = bomb.pos.y;
    bomb.prevPos.z = bomb.pos.z;
    bomb.vel.x = 0;
    bomb.vel.y = 0;
    bomb.vel.z = -60;
    bomb.ttl = 20;
    const camera = cameraFor(80, 190, 3175, 80, 190, 3500);
    const overlay = buildHudOverlay(state, session.combat, flow, camera, 1280, 720, 0);
    expect(overlay.target).not.toBeNull();
    expect(overlay.bombSight).not.toBeNull();
    expect(overlay.target!.onScreen).toBe(false);
    expect(overlay.bombSight!.onScreen).toBe(false);
    expect(overlay.target!.x).toBeCloseTo(overlay.bombSight!.x, 5);
    expect(overlay.target!.y).toBeCloseTo(overlay.bombSight!.y, 5);
    expect(overlay.bombSight!.released).toBe(true);
    expect(overlay.bombSight!.onTarget).toBe(false);
    expect(bombSightLabelText(overlay.bombSight!)).toBe('IMPACTO 5.4s');
    expect(
      labelRectsOverlap(
        targetLabelRect(overlay.target!),
        bombSightLabelRect(overlay.bombSight!),
      ),
    ).toBe(true);
    expect(overlay.target!.labelHidden).toBe(true);
    expect(Number.isFinite(overlay.target!.x)).toBe(true);
    expect(Number.isFinite(overlay.target!.y)).toBe(true);
  });
});
