// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFlightInput } from '../src/core/input.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createRng } from '../src/core/rng.ts';
import { buildWorldRenderState, createInitialGameState, type GameState } from '../src/core/state.ts';
import { createMissionFlowState } from '../src/mission/missionFlow.ts';
import {
  createPrologueCombatState,
  damagePrologueFlak,
  damagePrologueTruck,
  getPrologueAimCandidates,
  flakCenter,
  hangarCenter,
  prologueGroundHeight,
  stepPrologueCombat,
  truckCenter,
} from '../src/mission/prologueCombat.ts';
import { createPrologueFlowState } from '../src/mission/prologueFlow.ts';
import { PROLOGUE_CONFIG, PROLOGUE_RADIO_LINES } from '../src/mission/prologueConfig.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { predictBallisticImpact } from '../src/combat/weapons.ts';
import {
  bombReleaseReady,
  bombSightLabelText,
  buildHudOverlay,
  formatDistance,
  targetLabelOverlapsTouchControls,
  touchControlRects,
  labelRectsOverlap,
  targetLabelRect,
} from '../src/ui/hudData.ts';
import { HudShell } from '../src/ui/hud.ts';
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
  it('pages the perimeter call without repeating its full announcement', () => {
    const state = airState(0, 210, 220);
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    const camera = new THREE.PerspectiveCamera();
    const root = document.createElement('div');
    const shell = new HudShell(root);
    const line = PROLOGUE_RADIO_LINES.pro_flak;
    flow.radio = { ...line, remainingSec: line.durationSec };
    const update = () => shell.update(buildWorldRenderState(state, 1),
      buildPrologueHudOverlay(state, combat, flow, camera, 640, 320, 0, false));

    update();
    const radio = root.querySelector<HTMLElement>('.hud-radio')!;
    const text = radio.querySelector('.hud-radio-text')!;
    const announcement = radio.querySelector('.hud-radio-announcement')!;
    const firstPage = text.textContent;
    const announcementNode = announcement.firstChild;
    expect(firstPage).toBe(line.captionPages![0]);
    expect(text.getAttribute('aria-hidden')).toBe('true');
    expect(announcement.textContent).toBe(`[${line.speaker}] ${line.text}`);

    flow.radio.remainingSec = line.durationSec * 0.44;
    update();
    expect(text.textContent).toBe(line.captionPages![1]);
    expect(`${firstPage} ${text.textContent}`).toBe(line.text);
    expect(announcement.firstChild).toBe(announcementNode);

    flow.radio = null;
    update();
    expect(radio.classList.contains('is-visible')).toBe(false);
  });

  it('shows the approach waypoint and no target marker during APPROACH', () => {
    const state = airState(0, 210, 220);
    state.mission.stateLabel = 'Aproximação';
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    const camera = cameraLookingAt({ x: 0, y: 215, z: 200 }, { x: 0, y: 150, z: 900 });
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    expect(overlay.target).toBeNull();
    expect(overlay.waypoint).not.toBeNull();
    expect(overlay.task).toEqual({ label: 'Siga a estrada até o pátio', detail: '' });
    expect(overlay.waypoint!.label).toBe('SUZZARA');
    expect(overlay.waypoint!.onScreen).toBe(true);
    expect(overlay.waypoint!.distanceM).toBeGreaterThan(600);
  });

  it.each([[844, 390], [640, 320]])('keeps the Suzzara waypoint label clear of ordnance at %i × %i',
    (width, height) => {
      const state = airState(0, 75, 1540);
      const combat = createPrologueCombatState();
      const flow = createPrologueFlowState();
      const camera = cameraLookingAt(state.player.pos, { x: 0, y: 75, z: 1640 });
      const overlay = buildPrologueHudOverlay(state, combat, flow, camera, width, height, 0);
      const root = document.createElement('div');
      const shell = new HudShell(root);
      const ordnance = root.querySelector<HTMLElement>('.hud-ordinance')!;
      const marker = root.querySelector<HTMLElement>('.hud-waypoint')!;
      const label = root.querySelector<HTMLElement>('.hud-waypoint-label')!;
      const waypoint = overlay.waypoint!;
      Object.assign(waypoint, { x: width - 175, y: height - 84, onScreen: true });
      ordnance.getBoundingClientRect = () => new DOMRect(width - 172, height - 76, 148, 52);
      label.getBoundingClientRect = () => {
        const offset = Number(label.style.top.match(/\+ (-?[\d.]+)px/)?.[1] ?? 0);
        return new DOMRect(waypoint.x - 60, waypoint.y + 13 + offset, 120, 15);
      };

      expect(labelRectsOverlap(label.getBoundingClientRect(), ordnance.getBoundingClientRect())).toBe(true);
      shell.update(buildWorldRenderState(state, 1), overlay, 'keyboard');
      expect(marker.classList.contains('is-onscreen')).toBe(true);
      expect(marker.classList.contains('is-label-suppressed')).toBe(false);
      expect(label.classList.contains('is-under-chrome')).toBe(false);
      expect(label.getBoundingClientRect().bottom).toBeLessThan(waypoint.y);
      expect(labelRectsOverlap(label.getBoundingClientRect(), ordnance.getBoundingClientRect())).toBe(false);

      waypoint.x = width / 2;
      shell.update(buildWorldRenderState(state, 1), overlay, 'keyboard');
      expect(label.getBoundingClientRect().top).toBe(waypoint.y + 13);
    });

  it('clips the touch waypoint along its bearing at either edge of the control corridor', () => {
    const state = airState(0, 150, 300);
    const camera = cameraLookingAt(state.player.pos, { x: 0, y: 150, z: 900 });
    const overlay = buildPrologueHudOverlay(state, createPrologueCombatState(), createPrologueFlowState(),
      camera, window.innerWidth, window.innerHeight, 0);
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const root = document.createElement('div');
    const shell = new HudShell(root);
    root.insertAdjacentHTML('beforeend',
      '<div class="touch-controls"><div class="touch-stick"></div><div class="touch-right"></div></div>');
    document.body.append(root);
    document.body.classList.add('is-touch', 'touch-active');
    root.querySelector('.touch-stick')!.getBoundingClientRect = () => new DOMRect(cx - 220, cy, 120, 120);
    root.querySelector('.touch-right')!.getBoundingClientRect = () => new DOMRect(cx + 100, cy, 170, 120);
    const marker = root.querySelector<HTMLElement>('.hud-waypoint')!;
    const arrow = root.querySelector<HTMLElement>('.hud-waypoint-arrow')!;
    const render = buildWorldRenderState(state, 1);
    const waypoint = overlay.waypoint!;

    try {
      Object.assign(waypoint, { x: cx, y: cy, onScreen: true });
      shell.update(render, overlay, 'touch');
      expect(marker.style.transform).toBe(`translate3d(${cx}px, ${cy}px, 0)`);
      expect(marker.classList.contains('is-onscreen')).toBe(true);

      for (const side of [-1, 1]) {
        Object.assign(waypoint, { x: cx + side * 136, y: cy + 40, angleRad: Math.atan2(side * 136, -40) });
        shell.update(render, overlay, 'touch');
        expect(marker.classList.contains('is-visible')).toBe(true);
        expect(marker.classList.contains('is-offscreen')).toBe(true);
        expect(marker.style.transform).toBe(`translate3d(${cx + side * 68}px, ${cy + 20}px, 0)`);
        const rotation = Number(arrow.style.transform.match(/rotate\(([-.\d]+)rad\)/)?.[1]);
        expect(rotation + Math.PI / 2).toBeCloseTo(waypoint.angleRad, 2);
      }
    } finally {
      root.remove();
      document.body.classList.remove('is-touch', 'touch-active');
    }
  });

  it('keeps the Suzzara bearing continuous across the sides of the camera', () => {
    const gate = PROLOGUE_CONFIG.approachGate;
    const state = airState(gate.x + 300, 225, gate.z);
    const camera = cameraLookingAt(state.player.pos, { ...state.player.pos, z: gate.z + 100 });
    const flow = createPrologueFlowState();
    const combat = createPrologueCombatState();
    const waypointAt = (offset: number) => {
      camera.position.z = gate.z + offset;
      return buildPrologueHudOverlay(state, combat, flow, camera, 640, 320, 0).waypoint!;
    };
    const ahead = waypointAt(-1);
    const behind = waypointAt(1);
    expect(ahead.onScreen).toBe(false);
    expect(behind.onScreen).toBe(false);
    expect(behind.x).toBeCloseTo(ahead.x);
    expect(behind.y).toBeCloseTo(ahead.y);
    expect(behind.angleRad).toBeCloseTo(ahead.angleRad);
  });

  it('counts three early kills once each but caps the truck objective before the guns fall', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.newCampaign();
    session.launchMission();
    const { combat, flow } = session.prologue;
    state.player.pos.z = PROLOGUE_CONFIG.approachGate.z;
    session.step(FIXED_DT, createFlightInput());
    expect(flow.phase).toBe('SUPPRESS_FLAK');
    const camera = cameraLookingAt(state.player.pos, flakCenter(combat.flaks[0]!));
    const hud = () => buildPrologueHudOverlay(state, combat, flow, camera, 640, 320, 0, true);
    const score = state.mission.score;
    for (const [i, truck] of combat.trucks.entries()) {
      expect(damagePrologueTruck(combat, truck, truck.health)).toBe(true);
      expect(damagePrologueTruck(combat, truck, 16)).toBe(false);
      session.step(FIXED_DT, createFlightInput());
      expect(getPrologueAimCandidates(combat).some(c => c.id === 'truck:' + truck.id)).toBe(false);
      expect(state.mission.score).toBe(score + Number(i >= 1));
      expect(hud().task?.detail).toBe('0/2 · Caminhões ' + (i ? '2/2' : '1/2'));
    }
    expect(session.prologue.destroyedTargetIds.size).toBe(3);
    expect(state.mission.objectives.progress.prologue_trucks).toBe(2);
    expect(hud().objectives[2]).toMatchObject({ done: true, detail: '2/2' });
    for (const gun of combat.flaks) damagePrologueFlak(combat, gun, gun.health);
    session.step(FIXED_DT, createFlightInput());
    expect(flow.phase).toBe('HANGAR_ATTACK');
    expect(hud().task).toEqual({ label: 'Bombardeie o depósito do meio', detail: '0/1' });
  });

  it('marks the nearest gun with a CANHÃO target label and aim lock during SUPPRESS_FLAK', () => {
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
    expect(overlay.task).toEqual({ label: 'Canhões', detail: '0/2' });
    expect(overlay.target!.label).toBe('CANHÃO');
    expect(overlay.target!.onScreen).toBe(true);
    expect(overlay.target!.locked).toBe(true);
    expect(overlay.aimLock).not.toBeNull();
    expect(overlay.aimLock!.label).toBe('CANHÃO');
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
    expect(truckOverlay.task).toEqual({ label: 'Caminhões', detail: '0/2' });
    expect(truckOverlay.target?.label).toBe('CAMINHÃO');
    expect(truckOverlay.aimLock).toBeNull();

    const hangar = hangarCenter(combat.hangar);
    flow.phase = 'HANGAR_ATTACK';
    state.mission.stateLabel = 'Ataque ao Depósito';
    const hangarCam = cameraLookingAt({ x: 0, y: 150, z: 1650 }, hangar);
    const hangarOverlay = buildPrologueHudOverlay(state, combat, flow, hangarCam, 1280, 720, 0, false);
    expect(hangarOverlay.task).toEqual({ label: 'Bombardeie o depósito do meio', detail: '0/1' });
    expect(hangarOverlay.target?.label).toBe('DEPÓSITO DO MEIO');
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
    expect(overlay.target?.label).toBe('DEPÓSITO DO MEIO');
    expect(overlay.target?.labelHidden).toBe(true);

    flow.phase = 'DISABLE_SUPPORT';
    expect(build().bombSight).toBeNull();
    flow.phase = 'HANGAR_ATTACK';
    state.player.altitudeAgl = PROLOGUE_CONFIG.minBombReleaseAgl - 1;
    const blocked = build();
    expect(blocked.bombSight?.onTarget).toBe(true);
    expect(bombReleaseReady(blocked.bombSight)).toBe(false);
    expect(blocked.tip?.text).toContain('Suba!');
    state.player.altitudeAgl = PROLOGUE_CONFIG.minBombReleaseAgl;
    expect(bombReleaseReady(build().bombSight)).toBe(true);
    stepPrologueCombat(state, combat, { fire: false, bomb: true }, FIXED_DT, createRng(1),
      { onPlayerDamage: () => {} }, false, flow.phase);
    const released = build();
    expect(released.bombSight?.released).toBe(true);
    expect(bombReleaseReady(released.bombSight)).toBe(false);
    expect(bombSightLabelText(released.bombSight!)).toBe('EM VOO');
  });

  it.each([-1, 1])('clears the depot facade during a bombing approach from side %i', (side) => {
    const combat = createPrologueCombatState();
    const roof = hangarCenter(combat.hangar);
    const flow = createPrologueFlowState();
    flow.phase = 'HANGAR_ATTACK';
    const state = airState(roof.x, 75, roof.z + side * 200, side < 0 ? 180 : 0);
    state.player.velocity.y = -14;
    const camera = cameraLookingAt(state.player.pos, roof);
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1920, 1080, 0);

    expect(overlay.target).toMatchObject({ onScreen: true, label: 'DEPÓSITO DO MEIO', labelHidden: true });
    expect(overlay.bombSight).toMatchObject({ onScreen: true, showImpactDiamond: true, onTarget: false });
    expect(overlay.lesson?.text).toBe('Mire no centro do telhado');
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

describe('Suzzara recovery', () => {
  it.each([0, 1])('keeps gun %i in the sight after the other gun falls', index => {
    const combat = createPrologueCombatState();
    combat.flaks[1 - index]!.destroyed = true;
    const gun = flakCenter(combat.flaks[index]!);
    const state = airState(gun.x, 70, gun.z - 600);
    state.player.rotationDeg.x = Math.atan2(gun.y - state.player.pos.y, 600) * 180 / Math.PI;
    const flow = createPrologueFlowState();
    flow.phase = 'SUPPRESS_FLAK';
    const camera = cameraLookingAt(state.player.pos, gun);
    stepPrologueCombat(state, combat, { fire: true, bomb: false }, FIXED_DT, createRng(1),
      { onPlayerDamage: () => {} }, false, flow.phase);
    const hud = buildPrologueHudOverlay(state, combat, flow, camera, 640, 320, 0);
    expect(hud.aimLock?.id).toBe(`flak:${combat.flaks[index]!.id}`);
    expect(hud.gunSight?.id).toBe(hud.aimLock?.id);
    expect(hud.target?.locked).toBe(true);
    expect(hud.task?.detail).toBe('1/2');

    const truck = truckCenter(combat.trucks[index]!);
    state.player.pos.x = truck.x;
    state.player.rotationDeg.x = Math.atan2(truck.y - state.player.pos.y, truck.z - state.player.pos.z) * 180 / Math.PI;
    combat.trucks[2]!.destroyed = true;
    stepPrologueCombat(state, combat, { fire: false, bomb: false }, FIXED_DT, createRng(1),
      { onPlayerDamage: () => {} }, false, flow.phase);
    const offAxis = buildPrologueHudOverlay(state, combat, flow, camera, 640, 320, 0);
    expect(offAxis.gunSight?.id).toBe(hud.aimLock?.id);
    expect(offAxis.aimLock).toBeNull();
    expect(offAxis.task?.detail).toBe('1/2 · Caminhões 1/2');
  });

  it.each([
    { width: 640, height: 320, touch: true },
    { width: 699, height: 320, touch: true },
    { width: 700, height: 320, touch: true },
    { width: 844, height: 390, touch: true },
    { width: 1280, height: 720, touch: false },
  ].flatMap(view => [-1, 1].map(side => ({ ...view, side }))))(
    'shows one return order at $width x $height on side $side until the roof returns',
    ({ width, height, touch, side }) => {
      const combat = createPrologueCombatState();
      combat.bombsRemaining = 1;
      const flow = createPrologueFlowState();
      flow.phase = 'HANGAR_ATTACK';
      const roof = hangarCenter(combat.hangar);
      const min = PROLOGUE_CONFIG.minBombReleaseAgl;
      const state = airState(roof.x + side * 100, min, roof.z + 480);
      state.mission.touchAssist = touch;
      const pos = state.player.pos;
      const camera = cameraLookingAt(pos, { ...pos, z: pos.z + 1 });
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      const hud = () => buildPrologueHudOverlay(state, combat, flow, camera, width, height, 0);
      state.player.altitudeAgl = min - 1;
      const normalTask = { label: 'Bombardeie o depósito do meio', detail: '0/1' };
      expect(hud()).toMatchObject({
        target: null, task: normalTask, tip: { text: `Suba! Mínimo de ${min} m` },
      });
      state.player.altitudeAgl = min;
      combat.bombsRemaining = 0;
      expect(hud()).toMatchObject({ target: null, task: normalTask });
      combat.bombsRemaining = 1;
      const bomb = combat.bombs.items[0]!;
      bomb.active = true;
      expect(hud()).toMatchObject({ target: null, task: normalTask });
      bomb.active = false;
      const root = document.createElement('div');
      const shell = new HudShell(root);
      const panel = root.querySelector<HTMLElement>('.hud-state')!;
      panel.getBoundingClientRect = () => new DOMRect(44, 52, 248, 31);
      const radio = root.querySelector<HTMLElement>('.hud-radio')!;
      radio.getBoundingClientRect = () => touch && root.classList.contains('is-depot-run')
        ? new DOMRect(300, 40, width - 476, 39)
        : new DOMRect(width / 2 - 141, 10, 282, 69);
      combat.flaks[0]!.pendingBurst = { pos: roof, atSec: 1 };
      for (const range of [480, 517, 780, 1050]) {
        pos.z = roof.z + range;
        camera.position.z = pos.z;
        const overlay = hud();
        const { target, bombSight } = overlay;
        expect(bombSight).toBeNull();
        if (touch) {
          expect(target).toBeNull();
          expect(overlay.tip?.text).toBe('FLAK · MUDE O RUMO');
          overlay.radio = { speaker: 'Ala', text: 'Atenção!', durationSec: 2, remainingSec: 1 };
          shell.update(buildWorldRenderState(state, 1), overlay, 'touch');
          expect(shell.taskVisible).toBe(true);
          expect(panel.classList.contains('is-returning')).toBe(true);
          expect(panel.querySelector('.hud-objective-label')?.textContent)
            .toBe(side < 0 ? '◀ VOLTE AO PÁTIO' : 'VOLTE AO PÁTIO ▶');
          expect(panel.querySelector('.hud-objective-detail')?.textContent)
            .toBe(formatDistance(Math.hypot(100, pos.y - roof.y, range)));
          expect(root.querySelector('.hud-target.is-visible')).toBeNull();
          expect(root.querySelector('.hud-radio.is-visible')).not.toBeNull();
          continue;
        }
        expect(overlay.task).toEqual(normalTask);
        expect(target).toMatchObject({ onScreen: false, label: 'VOLTE AO PÁTIO', angleRad: side < 0 ? Math.PI : 0 });
        const { x, y } = target!;
        expect(x).toBe(side < 0 ? 112 : width - 112);
        expect(y).toBe(height * 0.35);
        expect(target!.distanceM).toBeCloseTo(Math.hypot(100, pos.y - roof.y, range));
        expect(target!.labelHidden).toBe(false);
        expect(labelRectsOverlap(targetLabelRect(target!), radio.getBoundingClientRect())).toBe(false);
      }
      camera.lookAt(roof.x, roof.y, roof.z);
      const line = PROLOGUE_RADIO_LINES.pro_wing_flak;
      flow.radio = { ...line, remainingSec: line.durationSec };
      const acquired = hud();
      expect(acquired.target?.onScreen).toBe(true);
      expect(acquired.bombSight?.released).toBe(false);
      expect(acquired.task).toEqual(normalTask);
      document.body.classList.toggle('is-touch', touch);
      try {
        shell.update(buildWorldRenderState(state, 1), acquired, touch ? 'touch' : 'keyboard');
        expect(shell.taskVisible).toBe(true);
        expect(root.querySelector('.hud-radio.is-visible')?.textContent).toContain(line.text);
        expect(root.querySelector('.hud-tip.is-visible')?.textContent).toBe('FLAK · MUDE O RUMO');
        const timer = root.querySelector<HTMLElement>('.hud-bombsight.is-visible .hud-bombsight-label')!;
        expect(timer.textContent).toContain('IMPACTO');
        expect(timer.style.translate.includes('safe-area-inset-right')).toBe(touch);
        acquired.radio = null;
        shell.update(buildWorldRenderState(state, 1), acquired, touch ? 'touch' : 'keyboard');
        expect(timer.style.translate.includes('safe-area-inset-left')).toBe(touch);
        expect(timer.style.translate).not.toContain('safe-area-inset-right');
      } finally {
        document.body.classList.remove('is-touch');
      }
      expect(panel.classList.contains('is-returning')).toBe(false);
      expect(panel.querySelector('.hud-objective-label')?.textContent).toBe(normalTask.label);
    },
  );

  it('requires a fresh press, keeps a falling miss visible and delays the turn until clear', () => {
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    flow.phase = 'HANGAR_ATTACK';
    const roof = hangarCenter(combat.hangar);
    const min = PROLOGUE_CONFIG.minBombReleaseAgl;
    const state = airState(0, min, roof.z - 100);
    const camera = cameraLookingAt(state.player.pos, roof);
    const hud = () => buildPrologueHudOverlay(state, combat, flow, camera, 640, 320, 0);
    const rng = createRng(1);
    const step = (bomb: boolean) => stepPrologueCombat(state, combat, { fire: false, bomb },
      FIXED_DT, rng, { onPlayerDamage: () => {} }, false, flow.phase);
    state.player.altitudeAgl = min - 0.01;
    expect(hud().altitudeM).toBe(min - 1);
    step(true);
    state.player.altitudeAgl = min;
    step(true);
    expect(combat.stats.bombsDropped).toBe(0);
    expect(hud().bombSight?.releaseCommand).toBeNull();
    step(false);
    step(true);
    state.player.altitudeAgl = min - 1;
    camera.lookAt(0, min, roof.z - 500);
    step(false);
    step(true);
    expect(combat.stats.bombsDropped).toBe(1);
    expect(hud().bombSight?.onTarget).toBe(false);
    expect(bombSightLabelText(hud().bombSight!)).toBe('EM VOO');
    expect(hud().tip?.text).toContain('Suba!');
    expect(hud().target).toBeNull();
    for (let i = 0; i < 8 / FIXED_DT; i++) step(false);
    expect(hud().target).toBeNull();
    state.player.altitudeAgl = min;
    expect(hud().tip?.text).toBe('Longa. Solte mais cedo.');
    expect(hud().target?.onScreen).toBe(false);
    expect(hud().bombSight).toBeNull();
    for (let i = 0; i < 4 / FIXED_DT; i++) step(false);
    state.mission.paused = true;
    expect(hud().pauseInstruction).toBe('Longa. Solte mais cedo.');
    state.mission.paused = false;
    camera.lookAt(roof.x, roof.y, roof.z);
    expect(hud().bombSight?.released).toBe(false);
  });
});
