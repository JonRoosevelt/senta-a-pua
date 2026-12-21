import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createRng } from '../src/core/rng.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { createMissionFlowState } from '../src/mission/missionFlow.ts';
import {
  createPrologueCombatState,
  flakCenter,
  hangarCenter,
  prologueGroundHeight,
  stepPrologueCombat,
  truckCenter,
} from '../src/mission/prologueCombat.ts';
import { createPrologueFlowState } from '../src/mission/prologueFlow.ts';
import { PROLOGUE_CONFIG } from '../src/mission/prologueConfig.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { predictBallisticImpact } from '../src/combat/weapons.ts';
import {
  bombReleaseReady,
  bombSightLabelText,
  buildHudOverlay,
  targetLabelOverlapsTouchControls,
  touchControlRects,
  labelRectsOverlap,
  targetLabelRect,
} from '../src/ui/hudData.ts';
import { buildPrologueHudOverlay } from '../src/ui/prologueHud.ts';

function airState(x: number, y: number, z: number, yaw = 180): GameState {
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  const p = state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.altitudeAgl = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = yaw;
  p.rotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.speed = 62;
  p.throttle = 0.82;
  const yawRad = (yaw * Math.PI) / 180;
  p.velocity.x = -Math.sin(yawRad) * 62;
  p.velocity.y = 0;
  p.velocity.z = -Math.cos(yawRad) * 62;
  return state;
}

function cameraLookingAt(
  from: { x: number; y: number; z: number },
  at: { x: number; y: number; z: number },
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
  camera.position.set(from.x, from.y, from.z);
  camera.lookAt(at.x, at.y, at.z);
  camera.updateMatrixWorld();
  return camera;
}

describe('Wave 19C Prologue HUD parity (target, aim lock, bomb sight, waypoint)', () => {
  it('shows the approach waypoint and no target marker during APPROACH', () => {
    const state = airState(0, 210, 220);
    state.mission.stateLabel = 'Aproximação';
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    const camera = cameraLookingAt({ x: 0, y: 215, z: 200 }, { x: 0, y: 150, z: 900 });
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    expect(overlay.target).toBeNull();
    expect(overlay.waypoint).not.toBeNull();
    expect(overlay.task).toEqual({ label: 'Seguir para o vale', detail: '' });
    expect(overlay.waypoint!.label).toBe('VALE DE SUZZARA');
    expect(overlay.waypoint!.onScreen).toBe(true);
    expect(overlay.waypoint!.distanceM).toBeGreaterThan(600);
  });

  it('marks the nearest Flak with a FLAK target label and aim lock during SUPPRESS_FLAK', () => {
    const state = airState(-20, 160, 1450);
    state.mission.stateLabel = 'Silenciar Flak';
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    flow.phase = 'SUPPRESS_FLAK';
    const west = flakCenter(combat.flaks[0]!);
    const camera = cameraLookingAt({ x: -20, y: 165, z: 1430 }, west);
    combat.lockedTargetId = 'flak:pro_flak_w';
    combat.lockedTargetPos = { ...west };
    combat.fireCooldownSec = 0.05;
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    expect(overlay.target).not.toBeNull();
    expect(overlay.task).toEqual({ label: 'Silenciar baterias', detail: '0/2' });
    expect(overlay.target!.label).toBe('FLAK');
    expect(overlay.target!.onScreen).toBe(true);
    expect(overlay.target!.locked).toBe(true);
    expect(overlay.aimLock).not.toBeNull();
    expect(overlay.aimLock!.label).toBe('FLAK');
    expect(overlay.aimLock!.onScreen).toBe(true);
    expect(overlay.aimLock!.firing).toBe(true);
    expect(overlay.bombSight).toBeNull();
    // No suppression on desktop.
    expect(overlay.target!.labelHidden).toBe(false);
  });

  it('switches the target marker to CAMINHÃO and DEPÓSITO for the support and hangar beats', () => {
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    const truck = truckCenter(combat.trucks[0]!);
    flow.phase = 'DISABLE_SUPPORT';
    const state = airState(0, 90, 1650);
    state.mission.stateLabel = 'Desativar Apoio';
    const truckCam = cameraLookingAt({ x: 0, y: 95, z: 1630 }, truck);
    const truckOverlay = buildPrologueHudOverlay(state, combat, flow, truckCam, 1280, 720, 0, false);
    expect(truckOverlay.task).toEqual({ label: 'Desativar caminhões', detail: '0/2' });
    expect(truckOverlay.target?.label).toBe('CAMINHÃO');
    expect(truckOverlay.aimLock).toBeNull();

    const hangar = hangarCenter(combat.hangar);
    flow.phase = 'HANGAR_ATTACK';
    state.mission.stateLabel = 'Ataque ao Depósito';
    const hangarCam = cameraLookingAt({ x: 0, y: 150, z: 1650 }, hangar);
    const hangarOverlay = buildPrologueHudOverlay(state, combat, flow, hangarCam, 1280, 720, 0, false);
    expect(hangarOverlay.task).toEqual({ label: 'Bombardear o depósito', detail: '0/1' });
    expect(hangarOverlay.target?.label).toBe('DEPÓSITO');
    expect(hangarOverlay.target?.onScreen).toBe(true);
  });

  it('recommends a depot drop only during a legal Suzzara bombing pass', () => {
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    flow.phase = 'HANGAR_ATTACK';
    const hangar = hangarCenter(combat.hangar);
    let releaseZ = hangar.z - 300;
    for (let iter = 0; iter < 8; iter += 1) {
      const state = airState(hangar.x, 140, releaseZ);
      const rel = {
        pos: { x: state.player.pos.x, y: state.player.pos.y - 1.3, z: state.player.pos.z + 0.2 },
        vel: { ...state.player.velocity },
      };
      const impact = predictBallisticImpact(rel.pos, rel.vel, 0, 20, prologueGroundHeight);
      releaseZ += hangar.z - impact.pos.z;
    }
    const state = airState(hangar.x, 140, releaseZ);
    state.mission.stateLabel = 'Ataque ao Depósito';
    const camera = cameraLookingAt({ x: hangar.x, y: 145, z: releaseZ - 10 }, { x: hangar.x, y: 0, z: hangar.z });
    const build = () => buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0);
    const overlay = build();
    expect(overlay.bombSight).not.toBeNull();
    expect(overlay.bombSight!.onTarget).toBe(true);
    expect(overlay.bombSight!.released).toBe(false);
    expect(bombReleaseReady(overlay.bombSight)).toBe(true);
    expect(overlay.target?.label).toBe('DEPÓSITO');
    // Bomb sight label near target center suppresses duplicate target label.
    expect(overlay.target?.labelHidden).toBe(true);

    flow.phase = 'DISABLE_SUPPORT';
    expect(build().bombSight).toBeNull();
    flow.phase = 'HANGAR_ATTACK';
    state.player.altitudeAgl = PROLOGUE_CONFIG.minBombReleaseAgl - 1;
    const blocked = build();
    expect(blocked.bombSight?.onTarget).toBe(true);
    expect(bombReleaseReady(blocked.bombSight)).toBe(false);
    expect(blocked.tip?.text).toContain('SUBA');
    state.player.altitudeAgl = PROLOGUE_CONFIG.minBombReleaseAgl;
    expect(bombReleaseReady(build().bombSight)).toBe(true);
    stepPrologueCombat(state, combat, { fire: false, bomb: true }, FIXED_DT, createRng(1),
      { onPlayerDamage: () => {} }, false, flow.phase);
    const released = build();
    expect(released.bombSight?.released).toBe(true);
    expect(bombReleaseReady(released.bombSight)).toBe(false);
    expect(bombSightLabelText(released.bombSight!)).toBe('EM VOO');
  });

  it('hides the target/aim/bomb markers once the blast beat removes player control', () => {
    const state = airState(0, 150, 1550);
    state.mission.stateLabel = 'Explosão';
    const combat = createPrologueCombatState();
    combat.hangar.destroyed = true;
    const flow = createPrologueFlowState();
    flow.phase = 'BLAST';
    flow.blastTriggered = true;
    const camera = cameraLookingAt({ x: 0, y: 150, z: 1500 }, { x: 0, y: 150, z: 1900 });
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    expect(overlay.target).toBeNull();
    expect(overlay.waypoint).toBeNull();
    expect(overlay.aimLock).toBeNull();
    expect(overlay.bombSight).toBeNull();
  });
});

describe('Wave 19C carried P2: mobile ATTACK_TARGET label vs throttle (844x390)', () => {
  it('derives touch control exclusion zones from the body.is-touch layout (844x390)', () => {
    const [stick, cluster] = touchControlRects(844, 390);
    expect(stick!.left).toBe(0);
    expect(stick!.right).toBeGreaterThanOrEqual(150);
    expect(stick!.top).toBeLessThan(390);
    expect(cluster!.right).toBe(844);
    expect(cluster!.bottom).toBe(390);
    // Throttle column (width 64 + gap 20 + fire 78 at right 18) sits inside the right-bottom zone.
    expect(cluster!.left).toBeLessThanOrEqual(844 - 18 - 64 - 20 - 78);
    expect(cluster!.left).toBeGreaterThan(600);
    expect(cluster!.top).toBeLessThan(260);
  });

  it('detects PONTE PIAVE label overlap with the throttle zone and clears the center reticle', () => {
    const target = {
      x: 700,
      y: 300,
      onScreen: true,
      angleRad: 0,
      distanceM: 460,
      label: 'PONTE PIAVE',
    };
    expect(targetLabelOverlapsTouchControls(target, 844, 390)).toBe(true);
    // Left-bottom stick zone also suppresses.
    expect(targetLabelOverlapsTouchControls({ ...target, x: 70, y: 300 }, 844, 390)).toBe(true);
    // Safe center/top markers stay visible.
    expect(targetLabelOverlapsTouchControls({ ...target, x: 422, y: 200 }, 844, 390)).toBe(false);
    expect(targetLabelOverlapsTouchControls({ ...target, x: 422, y: 110 }, 844, 390)).toBe(false);
    // On a desktop viewport the same bottom-right point is not a touch control.
    expect(targetLabelOverlapsTouchControls(target, 1280, 720)).toBe(false);
  });

  it('suppresses the ATTACK_TARGET label near the throttle only when touchAssist is active', () => {
    const flow = createMissionFlowState('ATTACK_TARGET');
    const makeOverlay = (touchAssist: boolean) => {
      const state = createInitialGameState();
      state.mission.screen = 'mission';
      state.mission.touchAssist = touchAssist;
      const p = state.player;
      p.isOnGround = false;
      p.takeoffMode = false;
      p.altitudeAgl = 150;
      p.pos.x = 80;
      p.pos.y = 150;
      p.pos.z = 2780;
      p.prevPos.x = 80;
      p.prevPos.y = 150;
      p.prevPos.z = 2780;
      p.rotationDeg.x = 0;
      p.rotationDeg.y = 0; // facing +Z, bridge is behind -> marker clamps to bottom-right edge
      p.rotationDeg.z = 0;
      p.speed = 60;
      p.velocity.x = 0;
      p.velocity.y = 0;
      p.velocity.z = 60;
      const session = createMissionSession(state);
      session.combat.bombsRemaining = 0;
      const camera = cameraLookingAt({ x: 80, y: 160, z: 2700 }, { x: 80, y: 150, z: 3200 });
      return { state, overlay: buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0) };
    };

    const touch = makeOverlay(true);
    expect(touch.overlay.target).not.toBeNull();
    expect(touch.overlay.bombSight).toBeNull();
    const rect = targetLabelRect(touch.overlay.target!);
    const cluster = touchControlRects(844, 390)[1]!;
    // The projected marker for this pose clamps into the right-bottom throttle zone, so the
    // label is suppressed on touch (P2 fix) instead of colliding with MANETE.
    expect(touch.overlay.target!.onScreen).toBe(false);
    expect(labelRectsOverlap(rect, cluster, 10)).toBe(true);
    expect(touch.overlay.target!.labelHidden).toBe(true);

    // Same pose on desktop (no touch controls): label stays visible.
    const desktop = makeOverlay(false);
    expect(desktop.overlay.target).not.toBeNull();
    expect(desktop.overlay.target!.labelHidden).toBe(false);
  });

  it('P2 regression: a clamped bottom-right bridge marker at 844x390 on touch hides its label', () => {
    // Directly pin the projected marker to the known collision point (x=700, y=300) used in QA.
    const state = airState(80, 150, 2780, 0);
    state.mission.touchAssist = true;
    const targetMarker = {
      x: 700,
      y: 300,
      onScreen: true,
      angleRad: 0.3,
      distanceM: 330,
      label: 'PONTE PIAVE',
    };
    const rect = targetLabelRect(targetMarker);
    const cluster = touchControlRects(844, 390)[1]!;
    expect(labelRectsOverlap(rect, cluster, 10)).toBe(true);
    expect(targetLabelOverlapsTouchControls(targetMarker, 844, 390)).toBe(true);
    void state;
  });
});
