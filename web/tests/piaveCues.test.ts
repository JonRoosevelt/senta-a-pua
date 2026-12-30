// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG } from '../src/combat/config.ts';
import { stepCombat } from '../src/combat/simulation.ts';
import {
  damagePillar,
  getAimCandidates,
  isBridgeDestroyed,
  revealFlak,
  startTrucks,
} from '../src/combat/targets.ts';
import { selectGunAim } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import {
  MISSION_ID_PIAVE,
  PIAVE_BRIDGE_OBJECTIVE,
} from '../src/mission/catalog.ts';
import {
  RADIO_LINES,
  createMissionFlowState,
  playRadio,
  clearRadio,
  type MissionFlowState,
} from '../src/mission/missionFlow.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { stateIndex } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { SAVE_VERSION, type SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { TouchControls } from '../src/platform/touchControls.ts';
import { HudShell } from '../src/ui/hud.ts';
import {
  BOMB_IMPACT_NOTICE_SEC,
  GUN_RECOVERY_NOTICE_SEC,
  bombReleaseActionable,
  bombReleaseReady,
  bombSightLabelText,
  buildHudOverlay,
  labelRectsOverlap,
} from '../src/ui/hudData.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';
import { samplePoValleyHeight } from '../src/world/poValleyHeight.ts';
import { landAtPiave } from './piaveLandingFixture.ts';

const GROUND_Y = WORLD_CONFIG.runway.y;

function cameraFor(px: number, py: number, pz: number, lx: number, ly: number, lz: number, aspect = 16 / 9): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(56, aspect, 0.1, 12000);
  camera.position.set(px, py, pz);
  camera.lookAt(lx, ly, lz);
  camera.updateMatrixWorld();
  return camera;
}

function makeAirState(pos = { x: 80, y: 110, z: 2050 }, rot = { x: 0, y: 180, z: 0 }, speed = 60) {
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  state.mission.touchAssist = true;
  state.player.isOnGround = false;
  state.player.takeoffMode = false;
  state.player.pos = { ...pos };
  state.player.prevPos = { ...pos };
  state.player.altitudeY = pos.y;
  state.player.altitudeAgl = pos.y - GROUND_Y;
  state.player.rotationDeg = { ...rot };
  state.player.prevRotationDeg = { ...rot };
  state.player.speed = speed;
  const yawRad = THREE.MathUtils.degToRad(rot.y);
  const pitchRad = THREE.MathUtils.degToRad(rot.x);
  state.player.velocity = {
    x: -Math.sin(yawRad) * Math.cos(pitchRad) * speed,
    y: Math.sin(pitchRad) * speed,
    z: -Math.cos(yawRad) * Math.cos(pitchRad) * speed,
  };
  return state;
}

function isResponding(flow: MissionFlowState): boolean {
  return flow.state === 'GERMAN_RESPONSE';
}

function makeScreenCallbacks(): ScreenCallbacks {
  return {
    onStart: () => {},
    onContinue: () => {},
    onNewGame: () => {},
    onQuit: () => {},
    onLaunch: () => {},
    onBackToMenu: () => {},
    onRetry: () => {},
    onReorganize: () => {},
    onFarewellBack: () => {},
    onResume: () => {},
    onRestartCheckpoint: () => {},
    onToggleSound: () => {},
    onToggleInputMode: () => {},
    onToggleInvertPitch: () => {},
    onPauseMenu: () => {},
    onRewindCheckpoint: () => {},
    onRestartMission: () => {},
    onPiaveContinue: () => {},
  };
}

function stepCombatSec(
  state: ReturnType<typeof createInitialGameState>,
  combat: ReturnType<typeof createMissionSession>['combat'],
  seconds: number,
  input: Partial<FlightInput> = {},
): void {
  const rng = createRng(7);
  const frameInput = { ...createFlightInput(), ...input };
  const steps = Math.max(1, Math.round(seconds / FIXED_DT));
  for (let i = 0; i < steps; i += 1) {
    stepCombat(
      state,
      combat,
      frameInput,
      FIXED_DT,
      rng,
      GROUND_Y,
      { onPlayerDamage: () => {} },
      state.mission.touchAssist,
      samplePoValleyHeight,
    );
    frameInput.bomb = false;
  }
}

describe('Piave display priorities, clearance and recon protections', () => {
  it.each([
    { width: 640, height: 320, leftInset: 44, rightInset: 44, bottomInset: 21 },
    { width: 844, height: 390, leftInset: 44, rightInset: 44, bottomInset: 21 },
  ])('protects reticle, live stick/throttle/button bounds, telemetry and captions at $width × $height', ({
    width, height, leftInset, rightInset, bottomInset,
  }) => {
    const state = makeAirState({ x: 80, y: 100, z: 1450 }, { x: 0, y: 180, z: 0 }, 60);
    const session = createMissionSession(state);
    revealFlak(session.combat, session.combat.flaks[2]!);
    startTrucks(session.combat, samplePoValleyHeight);
    const flow = createMissionFlowState('TARGET_RUN');
    flow.discovered.flak = true;
    flow.discovered.train = true;
    flow.discovered.trucks = true;
    const camera = cameraFor(80, 105, 1430, 80, 22, 2450, width / height);
    const overlay = buildHudOverlay(state, session.combat, flow, camera, width, height, 0);
    expect(overlay.target).not.toBeNull();
    overlay.aimLock = null;
    overlay.gunSight = null;
    overlay.flakMarkers = [
      { id: 'flak:flak_south', label: 'FLAK 1', kind: 'flak', x: leftInset + 70, y: height - bottomInset - 50, onScreen: true, distanceM: 380, locked: false },
      { id: 'flak:flak_north', label: 'FLAK 2', kind: 'flak', x: width - rightInset - 120, y: height - bottomInset - 60, onScreen: true, distanceM: 420, locked: false },
      { id: 'flak:flak_east', label: 'FLAK 3', kind: 'flak', x: width * 0.5, y: 90, onScreen: true, distanceM: 520, locked: false },
    ];
    overlay.secondary = [
      { id: 'secondary:train', kind: 'train', label: 'TREM', x: width - rightInset - 120, y: height - bottomInset - 60, onScreen: true, distanceM: 550, locked: false },
      { id: 'secondary:convoy', kind: 'convoy', label: 'COMBOIO', x: leftInset + 70, y: height - bottomInset - 50, onScreen: true, distanceM: 810, locked: false },
    ];

    const root = document.createElement('div');
    root.id = 'hud-root';
    const touchRoot = document.createElement('div');
    touchRoot.id = 'touch-root';
    document.body.append(root, touchRoot);
    document.body.classList.add('is-touch');
    const spies = [
      vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width),
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height),
    ];
    const touch = new TouchControls(touchRoot, {
      base: { sample: createFlightInput },
      getThrottle: () => 0.9,
      getOnGround: () => false,
    });
    try {
      touch.setVisible(true);
      const hud = new HudShell(root);
      const stickRect = new DOMRect(leftInset, height - bottomInset - 124, 124, 124);
      const knobRect = new DOMRect(leftInset + 40, height - bottomInset - 80, 60, 60);
      const throttleRect = new DOMRect(width - rightInset - 78 - 20 - 64, height - bottomInset - 124, 64, 124);
      const fireRect = new DOMRect(width - rightInset - 78, height - bottomInset - 152, 78, 78);
      const flightRect = new DOMRect(width / 2 - 97, height - bottomInset - 35, 194, 35);
      vi.spyOn(touchRoot.querySelector('.touch-stick')!, 'getBoundingClientRect').mockReturnValue(stickRect);
      vi.spyOn(touchRoot.querySelector('.touch-stick-knob')!, 'getBoundingClientRect').mockReturnValue(knobRect);
      vi.spyOn(touchRoot.querySelector('.touch-throttle')!, 'getBoundingClientRect').mockReturnValue(throttleRect);
      vi.spyOn(touchRoot.querySelector('.touch-btn--fire')!, 'getBoundingClientRect').mockReturnValue(fireRect);
      vi.spyOn(root.querySelector('.hud-flight')!, 'getBoundingClientRect').mockReturnValue(flightRect);

      const targetLabel = root.querySelector<HTMLElement>('.hud-target-label')!;
      const cx = width * 0.5;
      const cy = height * 0.5;
      // Place bridge text across the actual reticle center (e.g. 320,160 in 640x320 capture 028).
      vi.spyOn(targetLabel, 'getBoundingClientRect').mockImplementation(() => {
        const dy = Number.parseFloat(targetLabel.style.translate.split(' ')[1] ?? '') || 0;
        return new DOMRect(cx - 80, cy - 7 + dy, 160, 15);
      });

      hud.update(buildWorldRenderState(state, 1), overlay, 'touch');

      const marker = root.querySelector<HTMLElement>('.hud-target.is-piave.is-onscreen')!;
      const { x, y } = overlay.target!;
      expect(marker.style.transform).toBe(`translate3d(${Math.round(x * 2) / 2}px, ${Math.round(y * 2) / 2}px, 0)`);
      const css = readFileSync(resolve(process.cwd(), 'src/ui/hud.css'), 'utf8');
      expect(css).toMatch(/\.hud-target\.is-piave\.is-onscreen \.hud-target-diamond\s*\{\s*box-shadow: 0 0 0 2px var\(--bg-canvas\)/);

      // Bridge label shifted off the central reticle while the bridge diamond marker stays visible.
      const shifted = targetLabel.getBoundingClientRect();
      const reticleCenter = { left: cx - 22, right: cx + 22, top: cy - 10, bottom: cy + 10 };
      expect(labelRectsOverlap(shifted, reticleCenter, 0)).toBe(false);
      expect(root.querySelector('.hud-target')!.classList.contains('is-under-prompt')).toBe(false);
      expect(root.querySelector('.hud-target')!.classList.contains('is-under-controls')).toBe(false);

      // Numbered Flak labels stay hidden in live flight; Flak brackets under live stick/throttle hide.
      const flakSlots = [...root.querySelectorAll('.hud-flak-bracket')];
      expect(root.querySelectorAll('.hud-flak-bracket.is-visible .hud-flak-bracket-label:not([hidden])')).toHaveLength(0);
      expect(flakSlots[0]!.classList.contains('is-under-chrome')).toBe(true);
      expect(flakSlots[1]!.classList.contains('is-under-chrome')).toBe(true);
      expect(flakSlots[2]!.classList.contains('is-under-chrome')).toBe(false);

      // Secondary TREM/COMBOIO under live throttle/stick hide completely.
      const secSlots = [...root.querySelectorAll('.hud-secondary-bracket')];
      expect(secSlots[0]!.classList.contains('is-under-chrome')).toBe(true);
      expect(secSlots[1]!.classList.contains('is-under-chrome')).toBe(true);

      // Gun sight label overlapping telemetry strip flips above ring (capture 083 regression).
      overlay.gunMode = true;
      overlay.gunSight = {
        id: 'flak:flak_south',
        pos: { x: 0, y: 10, z: 2210 },
        aligned: true,
        timeSec: 0.4,
        errorDeg: 0,
        x: width / 2,
        y: flightRect.top - 10,
        onScreen: true,
        angleRad: 0,
        label: 'FLAK',
      };
      const sightRing = root.querySelector('.hud-gun-sight-ring')!;
      const sightLabel = root.querySelector<HTMLElement>('.hud-gun-sight-label')!;
      vi.spyOn(sightRing, 'getBoundingClientRect').mockReturnValue(new DOMRect(width / 2 - 9, flightRect.top - 19, 18, 18));
      vi.spyOn(sightLabel, 'getBoundingClientRect').mockReturnValue(new DOMRect(width / 2 - 18, flightRect.top + 2, 36, 15));
      hud.update(buildWorldRenderState(state, 1), overlay, 'touch');
      expect(root.querySelector('.hud-gun-sight')!.classList.contains('is-label-above')).toBe(true);
      expect(sightLabel.style.visibility).toBe('');
    } finally {
      touch.dispose();
      spies.forEach((s) => s.mockRestore());
      document.body.classList.remove('is-touch');
      root.remove();
      touchRoot.remove();
    }
  });

  it('respects the 28 clear 640 × 320 paired radio/task samples and hides telemetry during Spotter Recon', () => {
    const state = makeAirState({ x: 80, y: 100, z: 1000 }, { x: 0, y: 180, z: 0 }, 60);
    const session = createMissionSession(state);
    const flow = createMissionFlowState('NAVIGATE');
    const camera = cameraFor(80, 105, 980, 80, 80, 1600, 640 / 320);
    const root = document.createElement('div');
    root.id = 'hud-root';
    document.body.appendChild(root);
    try {
      const hud = new HudShell(root);
      const stateEl = root.querySelector<HTMLElement>('.hud-state')!;
      const radioEl = root.querySelector<HTMLElement>('.hud-radio')!;
      // Two-line caption ends at y 48.4, task starts at y 52 (3.6 px gap -> both stay visible).
      vi.spyOn(stateEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(44, 52, 248, 28));
      const radioBounds = vi.spyOn(radioEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(179, 10, 282, 38.4));
      const overlay = buildHudOverlay(state, session.combat, flow, camera, 640, 320, 0);
      overlay.radio = { speaker: 'Controle', text: 'Mantenha o rumo, Jambock.', remainingSec: 2, durationSec: 3 };
      hud.update(buildWorldRenderState(state, 1), overlay, 'touch');
      expect(hud.taskVisible).toBe(true);
      expect(radioEl.classList.contains('is-visible')).toBe(true);

      // Longer 3-line opening caption overlaps y 52 -> task yields cleanly.
      radioBounds.mockReturnValue(new DOMRect(179, 10, 282, 56));
      hud.update(buildWorldRenderState(state, 1), overlay, 'touch');
      expect(hud.taskVisible).toBe(false);

      // Recon CSS hides telemetry (.hud-flight), ordnance and throttle so digits never bleed through footer.
      const hudCss = readFileSync(resolve(process.cwd(), 'src/ui/hud.css'), 'utf8');
      expect(hudCss).toContain('#hud-root.is-spotter-active .hud-compass');
      expect(hudCss).not.toContain('#hud-root.is-spotter-active .hud-pause');
      expect(hudCss).toContain('#hud-root.is-spotter-active .hud-flight');
      expect(hudCss).toContain('#hud-root.is-spotter-active .hud-ordinance');
      expect(hudCss).toContain('bottom: calc(max(10px, env(safe-area-inset-bottom)) + 42px)');
    } finally {
      root.remove();
    }
  });

  it('keeps the BF-109 gun cue on a moving fighter at compact widths', () => {
    const state = makeAirState();
    const { combat } = createMissionSession(state);
    const flow = createMissionFlowState('GERMAN_RESPONSE');
    const { x, y, z } = state.player.pos;
    Object.assign(combat.fighter, { active: true, alive: true, pos: { x, y, z: z + 180 }, velocity: { x: 0, y: 0, z: 45 } });
    combat.gunAim = selectGunAim(state.player, getAimCandidates(combat, []));
    for (const [w, h] of [[640, 320], [844, 390]] as const) {
      const camera = cameraFor(x, y + 4, z - 20, x, y, z + 180, w / h);
      const overlay = buildHudOverlay(state, combat, flow, camera, w, h, 0);
      expect(overlay.aimLock).toMatchObject({ id: 'fighter', label: 'BF-109', onScreen: true });
    }
  });

  it('suppresses rail-car gun lock in NAVIGATE/TARGET_RUN and nearby TREM marker while preserving manual fire', () => {
    const state = makeAirState({ x: 80, y: 50, z: 1350 }, { x: -5, y: 180, z: 0 }, 60);
    const session = createMissionSession(state);
    const loco = session.combat.train.loco;
    const toLoco = new THREE.Vector3(loco.pos.x - state.player.pos.x, loco.pos.y - state.player.pos.y, loco.pos.z - state.player.pos.z);
    state.player.rotationDeg.x = THREE.MathUtils.radToDeg(Math.atan2(toLoco.y, Math.hypot(toLoco.x, toLoco.z)));
    state.player.rotationDeg.y = THREE.MathUtils.radToDeg(Math.atan2(-toLoco.x, -toLoco.z));
    session.combat.gunAim = selectGunAim(state.player, getAimCandidates(session.combat, []));
    expect(session.combat.gunAim?.id.startsWith('train:')).toBe(true);

    const camera = cameraFor(state.player.pos.x, state.player.pos.y + 4, state.player.pos.z - 20, loco.pos.x, loco.pos.y, loco.pos.z);
    for (const phase of ['NAVIGATE', 'TARGET_RUN'] as const) {
      const flow = createMissionFlowState(phase);
      flow.discovered.train = true;
      const overlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
      expect(overlay.gunSight).toBeNull();
      expect(overlay.aimLock).toBeNull();
    }

    // Manual fire still spends rounds and spawns bullets normally.
    const ammoBefore = state.player.ammo;
    stepCombatSec(state, session.combat, FIXED_DT, { fire: true });
    expect(state.player.ammo).toBeLessThan(ammoBefore);
    expect(session.combat.stats.roundsFired).toBeGreaterThan(0);

    // Approach suppresses TREM secondary marker when projected within 90 px of the bridge marker.
    session.combat.train.loco.pos = { x: TARGETS_CONFIG.bridgePos.x, y: TARGETS_CONFIG.pillarCenterY + 7, z: TARGETS_CONFIG.bridgePos.z };
    const approachFlow = createMissionFlowState('TARGET_RUN');
    approachFlow.discovered.train = true;
    const bridgeCam = cameraFor(80, 100, 1450, 80, 22, 2450, 844 / 390);
    const approachOverlay = buildHudOverlay(state, session.combat, approachFlow, bridgeCam, 844, 390, 0);
    expect(approachOverlay.secondary.some((m) => m.kind === 'train')).toBe(false);
  });

  it('clears bridge and bomb markers immediately in GERMAN_RESPONSE and shortens EGRESS to SUL', () => {
    const state = makeAirState({ x: 80, y: 120, z: 2350 }, { x: 0, y: 0, z: 0 }, 60);
    const session = createMissionSession(state);
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    damagePillar(session.combat, session.combat.pillars[1]!, 999, 'bomb');
    const camera = cameraFor(80, 130, 2400, 80, 100, 1800, 640 / 320);

    const responseOverlay = buildHudOverlay(state, session.combat, createMissionFlowState('GERMAN_RESPONSE'), camera, 640, 320, 0);
    expect(responseOverlay.task?.label).toBe('Sobreviver ao contra-ataque');
    expect(responseOverlay.target).toBeNull();
    expect(responseOverlay.bombSight).toBeNull();

    const egressOverlay = buildHudOverlay(state, session.combat, createMissionFlowState('EGRESS'), camera, 640, 320, 0);
    expect(egressOverlay.waypoint?.label).toBe('SUL');
    expect(egressOverlay.target).toBeNull();
  });

  it('preserves throttle across Spotter Recon while keeping held weapon inputs latched off', () => {
    const state = makeAirState({ x: 80, y: 110, z: 1700 }, { x: 0, y: 180, z: 0 }, 60);
    state.player.throttle = 0.82;
    const session = createMissionSession(state);
    const touchRoot = document.createElement('div');
    document.body.appendChild(touchRoot);
    const touch = new TouchControls(touchRoot, {
      base: { sample: createFlightInput },
      getThrottle: () => state.player.throttle,
      getOnGround: () => false,
      allowTakeoffThrottlePreset: () => false,
    });
    try {
      touch.setVisible(true);
      touch.syncThrottle();
      // Simulate recon entry/exit: clearHeldActions + suppressHeldInput + syncThrottle.
      touch.clearHeldActions();
      session.suppressHeldInput();
      touch.syncThrottle();
      const sampled = touch.sample(FIXED_DT);
      expect(sampled.throttleDelta).toBeCloseTo(0, 4);
      // Held fire/bomb input remains latched off until released once.
      const ammoBefore = state.player.ammo;
      const bombsBefore = session.combat.bombsRemaining;
      session.step(FIXED_DT, { ...createFlightInput(), fire: true, bomb: true });
      expect(state.player.ammo).toBe(ammoBefore);
      expect(session.combat.bombsRemaining).toBe(bombsBefore);
      // After releasing once, fresh press works normally.
      session.step(FIXED_DT, createFlightInput());
      session.step(FIXED_DT, { ...createFlightInput(), fire: true });
      expect(state.player.ammo).toBeLessThan(ammoBefore);
    } finally {
      touch.dispose();
      touchRoot.remove();
    }
  });
});

describe('Piave release vs impact, misses, partial damage, reversal and gun recovery', () => {
  it('distinguishes release vs impact, misses vs partial damage, and prioritizes danger and dive pull-up first', () => {
    const state = makeAirState({ x: 80, y: 95, z: 1900 }, { x: -12, y: 180, z: 0 }, 60);
    const session = createMissionSession(state);
    const flow = createMissionFlowState('ATTACK_TARGET');
    const camera = cameraFor(80, 105, 1870, 80, 20, 2450, 844 / 390);

    // Dive release below 120 m AGL triggers Puxe para cima (criticalTip) and clears release prompt immediately.
    stepCombatSec(state, session.combat, FIXED_DT, { bomb: true });
    expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
    expect(session.combat.pullUpWarningActive).toBe(true);
    const diveOverlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
    expect(diveOverlay.bombSight?.released).toBe(true);
    expect(bombSightLabelText(diveOverlay.bombSight!)).toBe('EM VOO');
    expect(bombReleaseReady(diveOverlay.bombSight)).toBe(false);
    expect(bombReleaseActionable(diveOverlay)).toBe(false);
    expect(diveOverlay.criticalTip).toBe(true);
    expect(diveOverlay.tip?.text).toBe('Puxe para cima');

    // Leveling out clears Puxe para cima; step until impact so we observe the fresh miss notice.
    state.player.rotationDeg.x = 2;
    state.player.velocity.y = 3;
    for (let i = 0; i < Math.round(6.0 / FIXED_DT) && !session.combat.lastBombImpact; i += 1) {
      stepCombatSec(state, session.combat, FIXED_DT);
    }
    expect(session.combat.pullUpWarningActive).toBe(false);
    expect(session.combat.lastBombImpact?.outcome).toBe('miss');
    expect(session.combat.pillars.every((p) => !p.destroyed)).toBe(true);

    const missOverlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
    expect(missOverlay.tip?.text).toBe('Bomba fora do alvo');
    expect(missOverlay.task?.detail).toBe('0/2');

    // Danger (stall) immediately beats AND consumes the miss notice; recovering within 0.5 s does not re-show it.
    state.player.speed = 15;
    const dangerOverlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
    expect(dangerOverlay.stall).toBe(true);
    expect(dangerOverlay.tip).toBeNull();
    state.player.speed = 60;
    stepCombatSec(state, session.combat, 0.25);
    expect(buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0).tip).toBeNull();

    // Level drop splashing a pillar partially (without killing it) does NOT trigger pull-up and shows Pilar danificado.
    const pillar = session.combat.pillars[0]!;
    state.player.pos = { x: pillar.pos.x, y: 100, z: pillar.pos.z - 220 };
    state.player.altitudeAgl = 100;
    state.player.rotationDeg = { x: 0, y: 180, z: 0 };
    state.player.velocity = { x: 0, y: 0, z: 60 };
    stepCombatSec(state, session.combat, FIXED_DT, { bomb: true });
    expect(session.combat.pullUpWarningActive).toBe(false);
    // Position the active bomb directly at the outer splash edge of pillar_south (34 m away -> partial damage).
    const activeBomb = session.combat.bombs.items.find((b) => b.active)!;
    activeBomb.pos = { x: pillar.pos.x + 34, y: GROUND_Y + 0.5, z: pillar.pos.z };
    activeBomb.prevPos = { x: pillar.pos.x + 34, y: GROUND_Y + 3, z: pillar.pos.z };
    activeBomb.vel = { x: 0, y: -30, z: 0 };
    stepCombatSec(state, session.combat, 0.25);
    expect(pillar.destroyed).toBe(false);
    expect(pillar.health).toBeLessThan(pillar.maxHealth);
    expect(session.combat.lastBombImpact?.outcome).toBe('partial');

    const partialOverlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
    expect(partialOverlay.tip?.text).toBe('Pilar danificado');
    expect(partialOverlay.task?.detail).toBe('0/2');
  });

  it('guides to a surviving pillar on reversal and shows viable gun recovery once until first burst', () => {
    const state = makeAirState({ x: 80, y: 120, z: 3100 }, { x: 0, y: 0, z: 0 }, 60);
    const session = createMissionSession(state);
    const flow = createMissionFlowState('ATTACK_TARGET');
    const camera = cameraFor(80, 130, 3140, 80, 20, 2450, 844 / 390);

    // Destroy south pillar -> reversal from north (z = 3100) guides to nearest surviving pillar (Pilar Norte).
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    const reversalOverlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
    expect(reversalOverlay.task).toEqual({ label: 'Destruir pilares', detail: '1/2' });
    expect(reversalOverlay.target?.label).toBe('PILAR NORTE');

    // Damage center pillar and spend both bombs -> prefers damaged surviving pillar and prompts gun recovery.
    damagePillar(session.combat, session.combat.pillars[1]!, 40, 'bomb');
    session.combat.bombsRemaining = 0;
    stepCombatSec(state, session.combat, 0.1);
    const gunOverlay = buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0);
    expect(gunOverlay.target?.label).toBe('PILAR CENTRAL');
    expect(gunOverlay.gunMode).toBe(true);
    expect(gunOverlay.tip?.text).toBe('Use as metralhadoras');

    // First gun burst dismisses the recovery hint permanently for this run.
    stepCombatSec(state, session.combat, FIXED_DT, { fire: true });
    expect(session.combat.gunRecoveryDismissed).toBe(true);
    expect(buildHudOverlay(state, session.combat, flow, camera, 844, 390, 0).tip).toBeNull();

    // Unwinnable ordnance never shows gun recovery; waits for late projectile then opens out_of_ordnance.
    const unwinnable = makeAirState({ x: 80, y: 120, z: 2050 }, { x: 0, y: 180, z: 0 }, 60);
    const s2 = createMissionSession(unwinnable);
    s2.launchMission();
    s2.flow.state = 'ATTACK_TARGET';
    unwinnable.mission.state = 'ATTACK_TARGET';
    unwinnable.player.isOnGround = false;
    unwinnable.player.pos = { x: 80, y: 120, z: 2050 };
    unwinnable.player.ammo = 0;
    s2.combat.bombsRemaining = 0;
    const lateBullet = s2.combat.playerBullets.items[0]!;
    lateBullet.active = true;
    lateBullet.ttl = 0.2;
    lateBullet.damage = 3;
    lateBullet.pos = { x: 80, y: 120, z: 2050 };
    lateBullet.prevPos = { x: 80, y: 120, z: 2050 };
    lateBullet.vel = { x: 0, y: 50, z: 0 };
    s2.step(FIXED_DT, createFlightInput());
    expect(unwinnable.mission.screen).toBe('mission');
    expect(buildHudOverlay(unwinnable, s2.combat, s2.flow, camera, 844, 390, 0).tip).toBeNull();
    for (let i = 0; i < 20 && unwinnable.mission.screen === 'mission'; i += 1) {
      s2.step(FIXED_DT, createFlightInput());
    }
    expect(unwinnable.mission.screen).toBe('out_of_ordnance');

    // Timeout also expires gun recovery after 3.0 s without firing.
    const timed = makeAirState({ x: 80, y: 120, z: 3100 }, { x: 0, y: 0, z: 0 }, 60);
    const s3 = createMissionSession(timed);
    damagePillar(s3.combat, s3.combat.pillars[0]!, 999, 'bomb');
    s3.combat.bombsRemaining = 0;
    stepCombatSec(timed, s3.combat, 0.1);
    expect(buildHudOverlay(timed, s3.combat, flow, camera, 844, 390, 0).tip?.text).toBe('Use as metralhadoras');
    for (let frame = 0; frame < GUN_RECOVERY_NOTICE_SEC / FIXED_DT + 1; frame++) {
      buildHudOverlay(timed, s3.combat, flow, camera, 844, 390, 0, false, { realDtSec: FIXED_DT });
    }
    expect(buildHudOverlay(timed, s3.combat, flow, camera, 844, 390, 0).tip).toBeNull();
  });

  it('keeps a visible edge bearing across a held throttle and shows the pillar name past invisible sights on 640 × 320', () => {
    const width = 640;
    const height = 320;
    const leftInset = 44;
    const rightInset = 44;
    const bottomInset = 21;
    const state = makeAirState({ x: 80, y: 120, z: 3100 }, { x: 0, y: 0, z: 0 }, 60);
    const session = createMissionSession(state);
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    const flow = createMissionFlowState('ATTACK_TARGET');
    const camera = cameraFor(80, 130, 3140, 80, 20, 2450, width / height);

    const root = document.createElement('div');
    root.id = 'hud-root';
    const touchRoot = document.createElement('div');
    touchRoot.id = 'touch-root';
    document.body.append(root, touchRoot);
    document.body.classList.add('is-touch');
    const spies = [
      vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width),
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height),
    ];
    const touch = new TouchControls(touchRoot, {
      base: { sample: createFlightInput },
      getThrottle: () => 0.85,
      getOnGround: () => false,
    });
    try {
      touch.setVisible(true);
      const hud = new HudShell(root);
      const stickRect = new DOMRect(leftInset, height - bottomInset - 124, 124, 124);
      const throttleLeft = width - rightInset - 78 - 20 - 64; // 434
      const throttleRect = new DOMRect(throttleLeft, height - bottomInset - 124, 64, 124);
      const throttleKnobRect = new DOMRect(throttleLeft - 4, 182, 72, 26);
      const fireRect = new DOMRect(width - rightInset - 78, height - bottomInset - 152, 78, 78);
      const flightRect = new DOMRect(width / 2 - 97, height - bottomInset - 35, 194, 35);
      const throttleEl = touchRoot.querySelector('.touch-throttle')!;
      vi.spyOn(touchRoot.querySelector('.touch-stick')!, 'getBoundingClientRect').mockReturnValue(stickRect);
      vi.spyOn(throttleEl, 'getBoundingClientRect').mockReturnValue(throttleRect);
      vi.spyOn(touchRoot.querySelector('.touch-throttle-knob')!, 'getBoundingClientRect').mockReturnValue(throttleKnobRect);
      vi.spyOn(touchRoot.querySelector('.touch-btn--fire')!, 'getBoundingClientRect').mockReturnValue(fireRect);
      vi.spyOn(root.querySelector('.hud-flight')!, 'getBoundingClientRect').mockReturnValue(flightRect);

      // Hold thumb on MANETE during the turn.
      throttleEl.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: throttleLeft + 32,
        clientY: 220,
        bubbles: true,
      }));

      const targetEl = root.querySelector<HTMLElement>('.hud-target')!;
      const targetLabel = root.querySelector<HTMLElement>('.hud-target-label')!;
      const bombRing = root.querySelector<HTMLElement>('.hud-bombsight-ring')!;
      const bombLabel = root.querySelector<HTMLElement>('.hud-bombsight-label')!;
      vi.spyOn(bombRing, 'getBoundingClientRect').mockReturnValue(new DOMRect(309.5, 225, 22, 22));
      vi.spyOn(bombLabel, 'getBoundingClientRect').mockReturnValue(new DOMRect(280, 208, 81, 14));

      let labelCenterX = 465;
      let labelBaseY = 209;
      vi.spyOn(targetLabel, 'getBoundingClientRect').mockImplementation(() => {
        const dy = Number.parseFloat(targetLabel.style.translate.split(' ')[1] ?? '') || 0;
        return new DOMRect(labelCenterX - 65, labelBaseY + dy, 130, 14);
      });

      const render = buildWorldRenderState(state, 1);

      // 1. Frame 055 case: onscreen pillar at (465, 195) inside held MANETE -> edge arrow stays visible.
      const insideThrottle = buildHudOverlay(state, session.combat, flow, camera, width, height, 0);
      insideThrottle.aimLock = null;
      insideThrottle.gunSight = null;
      insideThrottle.target = {
        x: 465,
        y: 195,
        onScreen: true,
        angleRad: Math.atan2(195 - height / 2, 465 - width / 2),
        distanceM: 540,
        locked: false,
        labelHidden: false,
        label: 'PILAR NORTE',
      };
      hud.update(render, insideThrottle, 'touch');
      expect(targetEl.classList.contains('is-visible')).toBe(true);
      expect(targetEl.classList.contains('is-offscreen')).toBe(true);
      expect(targetEl.classList.contains('is-under-controls')).toBe(false);
      const clampedX = Number.parseFloat(targetEl.style.transform.match(/translate3d\(([-0-9.]+)px/)?.[1] ?? '999');
      expect(clampedX).toBeLessThanOrEqual(throttleKnobRect.left - 20);

      // 2. Frame 056 case: real buildHudOverlay in ATTACK_TARGET with invisible offscreen bomb sight nearby.
      const turnCam = cameraFor(80, 120, 3050, 165, 105, 2450, width / height);
      const turnOverlay = buildHudOverlay(state, session.combat, flow, turnCam, width, height, 0);
      expect(turnOverlay.target?.label).toBe('PILAR NORTE');
      expect(turnOverlay.target?.onScreen).toBe(true);
      expect(turnOverlay.bombSight?.showImpactDiamond).toBe(true);
      expect(turnOverlay.bombSight?.onScreen).toBe(false);
      // Even when within 160x90 of an invisible offscreen sight, ATTACK_TARGET leaves live placement free to show the name.
      expect(turnOverlay.target?.labelHidden).toBe(false);
      turnOverlay.target = {
        ...turnOverlay.target!,
        x: 225.5,
        y: 194,
        onScreen: true,
        labelHidden: false,
      };
      turnOverlay.bombSight = {
        ...turnOverlay.bombSight!,
        x: 320.5,
        y: 236,
        onScreen: false,
      };
      labelCenterX = 225.5;
      labelBaseY = 208;
      hud.update(render, turnOverlay, 'touch');
      expect(targetEl.classList.contains('is-onscreen')).toBe(true);
      expect(targetEl.classList.contains('is-under-controls')).toBe(false);
      expect(targetEl.classList.contains('is-label-suppressed')).toBe(false);
      expect(targetEl.classList.contains('is-under-prompt')).toBe(false);
      expect(targetLabel.textContent).toContain('PILAR NORTE');

      // 3. Clear centreline after the turn -> diamond and name stay visible and clear of the reticle.
      const centerOverlay = buildHudOverlay(state, session.combat, flow, camera, width, height, 0);
      centerOverlay.target = {
        ...centerOverlay.target!,
        x: width / 2,
        y: height / 2,
        onScreen: true,
        labelHidden: false,
      };
      labelCenterX = width / 2;
      labelBaseY = height / 2 + 14;
      hud.update(render, centerOverlay, 'touch');
      expect(targetEl.classList.contains('is-onscreen')).toBe(true);
      expect(targetEl.classList.contains('is-under-controls')).toBe(false);
      expect(targetEl.classList.contains('is-under-prompt')).toBe(false);
      expect(
        labelRectsOverlap(
          targetLabel.getBoundingClientRect(),
          { left: width / 2 - 22, right: width / 2 + 22, top: height / 2 - 10, bottom: height / 2 + 10 },
          0,
        ),
      ).toBe(false);
    } finally {
      touch.dispose();
      spies.forEach((s) => s.mockRestore());
      document.body.classList.remove('is-touch');
      root.remove();
      touchRoot.remove();
    }
  });

  it('consumes bomb impact notices on stall, gun lock, lethal bomb lock and phase transitions without replaying them', () => {
    const camera = cameraFor(80, 120, 2920, 80, 40, 2450, 844 / 390);

    // 1. Miss -> brief stall -> recover within 0.5 s -> notice stays gone.
    const s1 = makeAirState({ x: 80, y: 120, z: 2050 }, { x: 0, y: 180, z: 0 }, 60);
    const sess1 = createMissionSession(s1);
    const flow1 = createMissionFlowState('ATTACK_TARGET');
    s1.mission.state = 'ATTACK_TARGET';
    sess1.combat.lastBombImpactSeq = 1;
    sess1.combat.lastBombImpact = { outcome: 'miss', timeSec: sess1.combat.timeSec, seq: 1, phase: 'ATTACK_TARGET' };
    expect(buildHudOverlay(s1, sess1.combat, flow1, camera, 844, 390, 0).tip?.text).toBe('Bomba fora do alvo');
    s1.player.speed = 15;
    stepCombatSec(s1, sess1.combat, 0.15);
    expect(buildHudOverlay(s1, sess1.combat, flow1, camera, 844, 390, 0).tip).toBeNull();
    s1.player.speed = 60;
    stepCombatSec(s1, sess1.combat, 0.25); // 0.4 s total (< 1.5 s)
    expect(buildHudOverlay(s1, sess1.combat, flow1, camera, 844, 390, 0).tip).toBeNull();
    expect(sess1.combat.lastBombImpact).toBeNull();

    // 2. Partial -> new gun lock -> break lock within 0.5 s -> notice stays gone.
    const s2 = makeAirState({ x: 80, y: 120, z: 2650 }, { x: 0, y: 0, z: 0 }, 60);
    const sess2 = createMissionSession(s2);
    const flow2 = createMissionFlowState('ATTACK_TARGET');
    s2.mission.state = 'ATTACK_TARGET';
    sess2.combat.bombsRemaining = 0;
    sess2.combat.gunRecoveryDismissed = true;
    sess2.combat.lastBombImpactSeq = 1;
    sess2.combat.lastBombImpact = { outcome: 'partial', timeSec: sess2.combat.timeSec, seq: 1, phase: 'ATTACK_TARGET' };
    expect(buildHudOverlay(s2, sess2.combat, flow2, camera, 844, 390, 0).tip?.text).toBe('Pilar danificado');
    const pillar = sess2.combat.pillars[1]!;
    const toPillar = new THREE.Vector3(
      pillar.pos.x - s2.player.pos.x,
      pillar.pos.y - s2.player.pos.y,
      pillar.pos.z - s2.player.pos.z,
    );
    s2.player.rotationDeg.x = THREE.MathUtils.radToDeg(Math.atan2(toPillar.y, Math.hypot(toPillar.x, toPillar.z)));
    s2.player.rotationDeg.y = THREE.MathUtils.radToDeg(Math.atan2(-toPillar.x, -toPillar.z));
    stepCombatSec(s2, sess2.combat, 0.1);
    expect(sess2.combat.gunAim?.aligned).toBe(true);
    expect(buildHudOverlay(s2, sess2.combat, flow2, camera, 844, 390, 0).tip).toBeNull();
    // Break lock within 0.5 s -> old partial notice stays consumed.
    s2.player.rotationDeg = { x: 20, y: 90, z: 0 };
    stepCombatSec(s2, sess2.combat, 0.2);
    expect(buildHudOverlay(s2, sess2.combat, flow2, camera, 844, 390, 0).tip).toBeNull();
    expect(sess2.combat.lastBombImpact).toBeNull();

    // 3. Miss -> new lethal bomb lock -> veer off within 0.5 s -> notice stays gone.
    const s3 = makeAirState({ x: 80, y: 150, z: 2780 }, { x: 0, y: 0, z: 0 }, 60);
    s3.mission.touchAssist = false;
    s3.mission.state = 'ATTACK_TARGET';
    const sess3 = createMissionSession(s3);
    const flow3 = createMissionFlowState('ATTACK_TARGET');
    damagePillar(sess3.combat, sess3.combat.pillars[1]!, 40, 'bomb');
    sess3.combat.lastBombImpactSeq = 1;
    sess3.combat.lastBombImpact = { outcome: 'miss', timeSec: sess3.combat.timeSec, seq: 1, phase: 'ATTACK_TARGET' };
    const lockOverlay = buildHudOverlay(s3, sess3.combat, flow3, camera, 1280, 720, 0);
    expect(bombReleaseReady(lockOverlay.bombSight)).toBe(true);
    expect(lockOverlay.tip).toBeNull();
    expect(sess3.combat.lastBombImpact).toBeNull();
    // Veer off target within 0.5 s -> miss notice must not return.
    s3.player.pos = { x: 400, y: 150, z: 2780 };
    stepCombatSec(s3, sess3.combat, 0.25);
    const offOverlay = buildHudOverlay(s3, sess3.combat, flow3, camera, 1280, 720, 0);
    expect(bombReleaseReady(offOverlay.bombSight)).toBe(false);
    expect(offOverlay.tip).toBeNull();

    // 4. Real session transition SUPPRESS_DEFENSES -> ATTACK_TARGET clears a late suppression splash.
    const s4 = makeAirState({ x: 80, y: 120, z: 2450 - 700 }, { x: 0, y: 180, z: 0 }, 60);
    const sess4 = createMissionSession(s4);
    sess4.launchMission();
    sess4.flow.state = 'SUPPRESS_DEFENSES';
    s4.mission.state = 'SUPPRESS_DEFENSES';
    s4.player.isOnGround = false;
    s4.player.takeoffMode = false;
    s4.player.pos = { x: 80, y: 120, z: 2450 - 700 };
    s4.player.rotationDeg = { x: 0, y: 180, z: 0 };
    s4.player.speed = 60;
    s4.player.velocity = { x: 0, y: 0, z: 60 };
    sess4.combat.lastBombImpactSeq = 1;
    sess4.combat.lastBombImpact = { outcome: 'partial', timeSec: sess4.combat.timeSec, seq: 1, phase: 'SUPPRESS_DEFENSES' };
    // Cross commit radius (<= 650 m from bridge) to enter ATTACK_TARGET naturally.
    s4.player.pos.z = 2450 - 640;
    sess4.step(FIXED_DT, createFlightInput());
    expect(sess4.flow.state).toBe('ATTACK_TARGET');
    expect(sess4.combat.lastBombImpact).toBeNull();
    expect(buildHudOverlay(s4, sess4.combat, sess4.flow, camera, 844, 390, 0).tip).toBeNull();
  });

  it('reports train-only vs partial bomb hits accurately and reserves first_hit praise for confirmed pillar kills with collapse cancel and restore alignment', () => {
    const camera = cameraFor(80, 120, 2920, 80, 40, 2450, 844 / 390);
    const state = makeAirState({ x: 80, y: 140, z: 1900 }, { x: 0, y: 180, z: 0 }, 60);
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => 1_700_000_000 });
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    session.flow.state = 'ATTACK_TARGET';
    state.mission.state = 'ATTACK_TARGET';
    state.mission.invincible = true;
    state.player.isOnGround = false;
    state.player.takeoffMode = false;
    state.player.pos = { x: 80, y: 140, z: 1900 };
    state.player.rotationDeg = { x: 0, y: 180, z: 0 };
    state.player.speed = 60;
    state.player.velocity = { x: 0, y: 0, z: 60 };
    clearRadio(session.flow);
    session.takeEvents();

    // 1. Train-only bomb hit far from bridge pillars -> bombsHit increments, outcome is 'secondary', HUD says 'Nenhum pilar atingido', NO first_hit speech.
    const loco = session.combat.train.loco;
    const trainBomb = session.combat.bombs.items[0]!;
    trainBomb.active = true;
    trainBomb.ttl = 2;
    trainBomb.touchAssist = false;
    trainBomb.pos = { x: loco.pos.x, y: loco.pos.y + 0.5, z: loco.pos.z };
    trainBomb.prevPos = { x: loco.pos.x, y: loco.pos.y + 4, z: loco.pos.z };
    trainBomb.vel = { x: 0, y: -30, z: 0 };
    session.step(FIXED_DT, createFlightInput());
    const trainEvents = session.takeEvents();
    expect(session.combat.stats.bombsHit).toBe(1);
    expect(session.combat.lastBombImpact?.outcome).toBe('secondary');
    expect(session.flow.firstHitCuePlayed).toBe(false);
    expect(session.flow.radio?.id).not.toBe(RADIO_LINES.firstHit.id);
    expect(session.flow.queuedRadio.some((q) => q.id === RADIO_LINES.firstHit.id)).toBe(false);
    expect(trainEvents.some((e) => e.type === 'radio' && e.id === RADIO_LINES.firstHit.id)).toBe(false);
    expect(buildHudOverlay(state, session.combat, session.flow, camera, 844, 390, 0).tip?.text)
      .toBe('Nenhum pilar atingido');

    // 2. Partial pillar splash -> outcome is 'partial', HUD says 'Pilar danificado', still NO first_hit speech.
    const p0 = session.combat.pillars[0]!;
    const partialBomb = session.combat.bombs.items[1]!;
    partialBomb.active = true;
    partialBomb.ttl = 2;
    partialBomb.touchAssist = false;
    partialBomb.pos = { x: p0.pos.x + 34, y: GROUND_Y + 0.5, z: p0.pos.z };
    partialBomb.prevPos = { x: p0.pos.x + 34, y: GROUND_Y + 4, z: p0.pos.z };
    partialBomb.vel = { x: 0, y: -30, z: 0 };
    session.step(FIXED_DT, createFlightInput());
    const partialEvents = session.takeEvents();
    expect(p0.destroyed).toBe(false);
    expect(p0.health).toBeLessThan(p0.maxHealth);
    expect(session.combat.lastBombImpact?.outcome).toBe('partial');
    expect(session.flow.firstHitCuePlayed).toBe(false);
    expect(session.flow.radio?.id).not.toBe(RADIO_LINES.firstHit.id);
    expect(partialEvents.some((e) => e.type === 'radio' && e.id === RADIO_LINES.firstHit.id)).toBe(false);
    expect(buildHudOverlay(state, session.combat, session.flow, camera, 844, 390, 0).tip?.text)
      .toBe('Pilar danificado');

    // 3. Confirmed first pillar kill -> plays first_hit and emits radio event.
    clearRadio(session.flow);
    damagePillar(session.combat, p0, p0.health, 'bomb');
    session.step(FIXED_DT, createFlightInput());
    const kill1Events = session.takeEvents();
    expect(session.flow.firstHitCuePlayed).toBe(true);
    expect(session.flow.radio?.id).toBe(RADIO_LINES.firstHit.id);
    expect(kill1Events.some((e) => e.type === 'radio' && e.id === RADIO_LINES.firstHit.id)).toBe(true);

    const p1 = session.combat.pillars[1]!;
    damagePillar(session.combat, p1, p1.health, 'bomb');
    session.step(FIXED_DT, createFlightInput());
    const collapseEvents = session.takeEvents();
    expect(session.flow.state).toBe('GERMAN_RESPONSE');
    expect(session.flow.radio).toBeNull();
    expect(session.flow.queuedRadio.some((q) => q.id === RADIO_LINES.firstHit.id)).toBe(false);
    expect(collapseEvents.filter(e => e.type === 'radio')).toEqual([]);

    // 5. Simultaneous 0 -> 2 pillar collapse never plays or queues first_hit.
    const simState = makeAirState({ x: 80, y: 140, z: 2200 }, { x: 0, y: 180, z: 0 }, 60);
    const simSession = createMissionSession(simState);
    simSession.launchMission();
    simSession.flow.state = 'ATTACK_TARGET';
    simState.mission.state = 'ATTACK_TARGET';
    simState.player.isOnGround = false;
    simState.player.pos = { x: 80, y: 140, z: 2200 };
    clearRadio(simSession.flow);
    simSession.takeEvents();
    damagePillar(simSession.combat, simSession.combat.pillars[0]!, 999, 'bomb');
    damagePillar(simSession.combat, simSession.combat.pillars[1]!, 999, 'bomb');
    simSession.step(FIXED_DT, createFlightInput());
    const simEvents = simSession.takeEvents();
    expect(simSession.flow.firstHitCuePlayed).toBe(true);
    expect(simSession.flow.radio).toBeNull();
    expect(simSession.flow.queuedRadio.some((q) => q.id === RADIO_LINES.firstHit.id)).toBe(false);
    expect(simEvents.some((e) => e.type === 'radio' && e.id === RADIO_LINES.firstHit.id)).toBe(false);

    // 6. Queued first_hit also cancels cleanly on collapse.
    const qState = makeAirState({ x: 80, y: 140, z: 2200 }, { x: 0, y: 180, z: 0 }, 60);
    const qSession = createMissionSession(qState);
    qSession.launchMission();
    qSession.flow.state = 'ATTACK_TARGET';
    qState.mission.state = 'ATTACK_TARGET';
    qState.player.isOnGround = false;
    qState.player.pos = { x: 80, y: 140, z: 2200 };
    clearRadio(qSession.flow);
    playRadio(qSession.flow, RADIO_LINES.attack);
    damagePillar(qSession.combat, qSession.combat.pillars[0]!, 999, 'bomb');
    qSession.step(FIXED_DT, createFlightInput());
    expect(qSession.flow.queuedRadio.some((q) => q.id === RADIO_LINES.firstHit.id)).toBe(true);
    damagePillar(qSession.combat, qSession.combat.pillars[1]!, 999, 'bomb');
    qSession.step(FIXED_DT, createFlightInput());
    expect(qSession.flow.state).toBe('GERMAN_RESPONSE');
    expect(qSession.flow.queuedRadio.some((q) => q.id === RADIO_LINES.firstHit.id)).toBe(false);

    // 7. Checkpoint restore aligns firstHitCuePlayed strictly with destroyed pillar count.
    const restoreStorage = new MemoryStorage();
    const restoreMgr = new SaveManager(restoreStorage, { now: () => 1_700_000_000 });
    const makeRestoreSnap = (pillars: string[], train: string[]): SaveSnapshotV1 => ({
      version: SAVE_VERSION,
      mission_id: MISSION_ID_PIAVE,
      checkpoint_id: 'target_run',
      state: stateIndex('TARGET_RUN'),
      player: { position: [80, 100, 1600], rotation: [0, 180, 0], speed: 55, health: 100 },
      objectives: { progress: {}, completed: [] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 9, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      progress: {
        phase: 'ATTACK_TARGET',
        destroyed: { pillars, flaks: [], train, trucks: [], fighter: false },
      },
      saved_at: 1_700_000_000,
    });
    restoreMgr.saveSnapshot(makeRestoreSnap([], ['loco']));
    const rState0 = createInitialGameState();
    const rSess0 = createMissionSession(rState0, { saveManager: restoreMgr });
    rSess0.bootToMenu();
    expect(rSess0.continueFromMenu()).toBe(true);
    rSess0.launchMission();
    expect(rSess0.flow.firstHitCuePlayed).toBe(false);

    restoreMgr.saveSnapshot(makeRestoreSnap(['pillar_south'], []));
    const rState1 = createInitialGameState();
    const rSess1 = createMissionSession(rState1, { saveManager: restoreMgr });
    rSess1.bootToMenu();
    expect(rSess1.continueFromMenu()).toBe(true);
    rSess1.launchMission();
    expect(rSess1.flow.firstHitCuePlayed).toBe(true);
  });

  it.each([false, true])('consumes a train-only hit once with simultaneous Flak = %s', (warning) => {
    const state = makeAirState();
    state.mission.state = 'ATTACK_TARGET';
    const { combat } = createMissionSession(state);
    const flow = createMissionFlowState('ATTACK_TARGET');
    const camera = cameraFor(80, 120, 2920, 80, 40, 2450);
    damagePillar(combat, combat.pillars[0]!, 999, 'bomb');
    combat.bombsRemaining = 0;
    const { pos } = combat.train.loco;
    Object.assign(combat.bombs.items[0]!, {
      active: true, ttl: 2, pos: { ...pos, y: pos.y + 0.5 }, prevPos: { ...pos, y: pos.y + 4 },
      vel: { x: 0, y: -30, z: 0 },
    });
    const shell = combat.flakShells[0]!;
    shell.active = warning;
    shell.fuseRemaining = 0.6;
    shell.burstPos = { ...state.player.pos };
    shell.pos = { ...shell.burstPos };
    stepCombatSec(state, combat, FIXED_DT);
    const hud = () => buildHudOverlay(state, combat, flow, camera, 844, 390, 0);
    expect(combat.stats.bombsHit).toBe(1);
    expect(hud().task?.detail).toBe('1/2');
    expect(hud().flakWarning).toBe(warning);
    expect(hud().tip?.text).toBe(warning ? undefined : 'Nenhum pilar atingido');
    shell.active = false;
    expect(hud().tip?.text).toBe(warning ? 'Use as metralhadoras' : 'Nenhum pilar atingido');
  });

  it.each(['burst', 'ammo'])('ends gun guidance during the first warning on %s', (reason) => {
    const state = makeAirState();
    state.mission.state = 'ATTACK_TARGET';
    const { combat } = createMissionSession(state);
    const flow = createMissionFlowState('ATTACK_TARGET');
    const camera = cameraFor(80, 120, 2920, 80, 40, 2450);
    combat.bombsRemaining = 0;
    const shell = combat.flakShells[0]!;
    Object.assign(shell, { active: true, fuseRemaining: 0.6, burstPos: { ...state.player.pos } });
    if (reason === 'ammo') state.player.ammo = 0;
    stepCombatSec(state, combat, FIXED_DT, { fire: reason === 'burst' });
    expect(combat.gunRecoveryDismissed).toBe(true);
    expect(combat.gunRecoveryVisibleSec).toBe(0);
    expect(buildHudOverlay(state, combat, flow, camera, 844, 390, 0).flakWarning).toBe(true);
    shell.active = false;
    state.player.ammo = state.player.maxAmmo;
    expect(buildHudOverlay(state, combat, flow, camera, 844, 390, 0).tip).toBeNull();
  });

  it('starts gun hint only on first eligible display after warnings and dismisses on an early burst during partial notice', () => {
    const camera = cameraFor(80, 130, 3140, 80, 20, 2450, 844 / 390);
    const flow = createMissionFlowState('ATTACK_TARGET');

    // Sequence A: 3.5 s of Flak warning (and stall/OOB) after depletion must NOT consume the 3.0 s gun hint.
    const sA = makeAirState({ x: 80, y: 120, z: 3100 }, { x: 0, y: 0, z: 0 }, 60);
    sA.mission.state = 'ATTACK_TARGET';
    const sessA = createMissionSession(sA);
    damagePillar(sessA.combat, sessA.combat.pillars[0]!, 999, 'bomb');
    sessA.combat.bombsRemaining = 0;

    // Hold a live imminent Flak shell within hudWarningRange for 3.5 s (> GUN_RECOVERY_NOTICE_SEC).
    const shell = sessA.combat.flakShells[0]!;
    const steps35 = Math.round(3.5 / FIXED_DT);
    for (let i = 0; i < steps35; i += 1) {
      shell.active = true;
      shell.fuseRemaining = 0.6;
      shell.burstPos = { x: sA.player.pos.x + 10, y: sA.player.pos.y, z: sA.player.pos.z };
      shell.pos = { ...shell.burstPos };
      shell.prevPos = { ...shell.burstPos };
      shell.vel = { x: 0, y: 0, z: 0 };
      stepCombatSec(sA, sessA.combat, FIXED_DT);
    }
    expect(sessA.combat.gunRecoveryVisibleSec).toBe(0);
    expect(sessA.combat.gunRecoveryDismissed).toBe(false);
    expect(buildHudOverlay(sA, sessA.combat, flow, camera, 844, 390, 0).tip).toBeNull();

    // Also hold stall and boundary warnings for another 1.5 s each -> still unconsumed.
    shell.active = false;
    sA.player.speed = 15;
    stepCombatSec(sA, sessA.combat, 1.5);
    sA.player.speed = 60;
    sA.mission.outOfBounds = true;
    stepCombatSec(sA, sessA.combat, 1.5);
    expect(sessA.combat.gunRecoveryVisibleSec).toBe(0);
    expect(sessA.combat.gunRecoveryDismissed).toBe(false);

    sA.mission.outOfBounds = false;
    const frame = (realDtSec = 0.1) =>
      buildHudOverlay(sA, sessA.combat, flow, camera, 844, 390, 0, false, { realDtSec }).tip?.text;
    for (let i = 0; i < 3; i++) {
      expect(frame()).toBe('Use as metralhadoras');
      shell.active = true;
      shell.fuseRemaining = 0.6;
      shell.burstPos = { ...sA.player.pos };
      for (let j = 0; j < 15; j++) expect(frame()).toBeUndefined();
      shell.active = false;
      sA.mission.paused = true;
      expect(frame()).toBeUndefined();
      sA.mission.paused = false;
    }
    expect(sessA.combat.gunRecoveryVisibleSec).toBeCloseTo(0.3);
    const remaining = Math.round((GUN_RECOVERY_NOTICE_SEC - sessA.combat.gunRecoveryVisibleSec) * 10);
    for (let i = 0; i < remaining; i++) expect(frame()).toBe('Use as metralhadoras');
    expect(sessA.combat.gunRecoveryVisibleSec).toBeCloseTo(GUN_RECOVERY_NOTICE_SEC);
    expect(sessA.combat.gunRecoveryDismissed).toBe(true);
    expect(frame()).toBeUndefined();

    // Sequence B: Firing during the preceding partial notice after bomb depletion dismisses the hint permanently.
    const sB = makeAirState({ x: 80, y: 120, z: 2150 }, { x: 0, y: 180, z: 0 }, 60);
    sB.mission.state = 'ATTACK_TARGET';
    const sessB = createMissionSession(sB);
    damagePillar(sessB.combat, sessB.combat.pillars[0]!, 999, 'bomb');
    sessB.combat.bombsRemaining = 1;
    // Drop final bomb -> bombsRemaining hits 0, lands partially on pillar_center.
    stepCombatSec(sB, sessB.combat, FIXED_DT, { bomb: true });
    expect(sessB.combat.bombsRemaining).toBe(0);
    const p1 = sessB.combat.pillars[1]!;
    const activeBomb = sessB.combat.bombs.items.find((b) => b.active)!;
    activeBomb.pos = { x: p1.pos.x + 34, y: GROUND_Y + 0.5, z: p1.pos.z };
    activeBomb.prevPos = { x: p1.pos.x + 34, y: GROUND_Y + 3, z: p1.pos.z };
    activeBomb.vel = { x: 0, y: -30, z: 0 };
    stepCombatSec(sB, sessB.combat, 0.25);
    expect(sessB.combat.lastBombImpact?.outcome).toBe('partial');
    expect(buildHudOverlay(sB, sessB.combat, flow, camera, 844, 390, 0).tip?.text).toBe('Pilar danificado');

    // Pilot fires an early gun burst during the partial notice -> dismisses gun recovery hint.
    stepCombatSec(sB, sessB.combat, FIXED_DT, { fire: true });
    expect(sessB.combat.stats.roundsFired).toBeGreaterThan(0);
    expect(sessB.combat.gunRecoveryDismissed).toBe(true);

    // Wait past the partial notice -> 'Use as metralhadoras' must NOT appear.
    stepCombatSec(sB, sessB.combat, BOMB_IMPACT_NOTICE_SEC + 0.2);
    expect(buildHudOverlay(sB, sessB.combat, flow, camera, 844, 390, 0).tip).toBeNull();
  });
});

describe('Piave Debrief supports, campaign points, neutral optionals and inset safety', () => {
  function suffolkSnapshot(score = 9): SaveSnapshotV1 {
    return {
      version: SAVE_VERSION,
      mission_id: MISSION_ID_PIAVE,
      checkpoint_id: 'piave_briefing',
      state: stateIndex('PIAVE_BRIEFING'),
      player: { position: [0, 1.6, -690], rotation: [0, 180, 0], speed: 0, health: 100 },
      objectives: { progress: {}, completed: [] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: 1_700_000_000,
    };
  }

  it('shows accurate supports (2/3), campaign 9 -> 10 pts, neutral optional locomotive and 8-row inset-safe debrief', () => {
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => 1_700_000_000 });
    mgr.saveSnapshot(suffolkSnapshot(9));
    const state = createInitialGameState();
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    expect(session.continueFromMenu()).toBe(true);
    session.launchMission();
    session.flow.state = 'ATTACK_TARGET';
    state.mission.state = 'ATTACK_TARGET';
    state.mission.invincible = true;
    state.player.isOnGround = false;
    state.player.takeoffMode = false;
    state.player.pos = { x: 80, y: 200, z: 2200 };
    state.player.rotationDeg = { x: 0, y: 0, z: 0 };
    state.player.speed = 60;
    state.player.throttle = 0.8;
    state.player.velocity = { x: 0, y: 0, z: -60 };
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    damagePillar(session.combat, session.combat.pillars[1]!, 999, 'bomb');
    expect(isBridgeDestroyed(session.combat)).toBe(true);
    session.step(FIXED_DT, createFlightInput());
    expect(state.mission.score).toBe(10);
    for (let i = 0; i < Math.round(9.5 / FIXED_DT) && isResponding(session.flow); i += 1) {
      state.player.pos = { x: 80, y: 200, z: 2200 };
      session.step(FIXED_DT, createFlightInput());
    }
    expect(session.flow.state).toBe('EGRESS');
    state.player.pos = { x: 0, y: 200, z: 1600 };
    session.step(FIXED_DT, createFlightInput());
    expect(session.flow.state).toBe('RETURN_TO_BASE');
    state.mission.invincible = false;
    landAtPiave(session);
    expect(state.mission.screen).toBe('debrief');

    const debrief = session.getDebrief()!;
    expect(debrief.pillarsDestroyed).toBe(2);
    expect(debrief.pillarsTotal).toBe(3);
    expect(debrief.campaignPoints).toEqual({ previous: 9, current: 10 });

    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      const screens = new AppScreens(root, makeScreenCallbacks());
      screens.sync(state, debrief, false, null, null);
      expect(root.querySelector('[data-role="debrief-pilot"]')?.textContent)
        .toBe('Seu voo · Campanha: 9 → 10 pts · Pilotos restantes: 6/6');
      const rows = [...root.querySelectorAll('.debrief-row')];
      expect(rows).toHaveLength(8);
      expect(rows[0]!.textContent).toContain('Destruída (2/3 pilares)');
      const locoRow = rows.find((r) => r.textContent?.includes('Locomotiva'))!;
      expect(locoRow.textContent).toContain('Intacta');
      expect(locoRow.querySelector('.debrief-value--neutral')).not.toBeNull();
      expect(locoRow.querySelector('.debrief-value--bad')).toBeNull();
      expect(rows.some((r) => r.textContent?.includes('Integridade do P-47'))).toBe(false);
      expect(root.querySelector('[data-action="piave-continue"]')).not.toBeNull();

      // Safe-area inset CSS rules protect debrief and out_of_ordnance at 640x320.
      const screensCss = readFileSync(resolve(process.cwd(), 'src/ui/screens.css'), 'utf8');
      expect(screensCss).toContain('.screen[data-screen="debrief"]');
      expect(screensCss).toContain('max(8px, env(safe-area-inset-bottom))');
      expect(screensCss).toContain('@media (max-height: 360px)');
    } finally {
      root.remove();
    }
  });

  it('avoids inferring unearned campaign delta on legacy credited saves and omits campaign points on replay', () => {
    // 1. Legacy already-credited RETURN_TO_BASE save (score 10, pillar_1 already completed before load).
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => 1_700_000_000 });
    mgr.saveSnapshot({
      version: SAVE_VERSION,
      mission_id: MISSION_ID_PIAVE,
      checkpoint_id: 'target_run',
      state: stateIndex('TARGET_RUN'),
      player: { position: [0, 35, 350], rotation: [0, 0, 0], speed: 40, health: 100 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 10, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      progress: {
        phase: 'RETURN_TO_BASE',
        destroyed: { pillars: ['pillar_south', 'pillar_center'], flaks: [], train: [], trucks: [], fighter: false },
      },
      saved_at: 1_700_000_000,
    });
    const state = createInitialGameState();
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    expect(session.continueFromMenu()).toBe(true);
    landAtPiave(session);
    expect(state.mission.screen).toBe('debrief');
    expect(session.getDebrief()!.campaignPoints).toEqual({ current: 10 });

    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      const screens = new AppScreens(root, makeScreenCallbacks());
      screens.sync(state, session.getDebrief(), false, null, null);
      const legacyPilot = root.querySelector('[data-role="debrief-pilot"]')?.textContent ?? '';
      expect(legacyPilot).toBe('Seu voo · Campanha: 10 pts · Pilotos restantes: 6/6');
      expect(legacyPilot).not.toContain('→');

      // 2. Replay run never displays or infers campaign points.
      const replayState = createInitialGameState();
      const replaySession = createMissionSession(replayState, { previewMissions: true });
      replaySession.bootToMenu();
      expect(replaySession.startChapterReplay(MISSION_ID_PIAVE)).toBe(true);
      replaySession.launchMission();
      replaySession.flow.state = 'ATTACK_TARGET';
      replayState.mission.state = 'ATTACK_TARGET';
      replayState.mission.invincible = true;
      replayState.player.isOnGround = false;
      replayState.player.takeoffMode = false;
      replayState.player.pos = { x: 80, y: 200, z: 2200 };
      replayState.player.rotationDeg = { x: 0, y: 0, z: 0 };
      replayState.player.speed = 60;
      replayState.player.throttle = 0.8;
      replayState.player.velocity = { x: 0, y: 0, z: -60 };
      damagePillar(replaySession.combat, replaySession.combat.pillars[0]!, 999, 'bomb');
      damagePillar(replaySession.combat, replaySession.combat.pillars[1]!, 999, 'bomb');
      damagePillar(replaySession.combat, replaySession.combat.pillars[2]!, 999, 'bomb');
      replaySession.step(FIXED_DT, createFlightInput());
      for (let i = 0; i < Math.round(9.5 / FIXED_DT) && isResponding(replaySession.flow); i += 1) {
        replayState.player.pos = { x: 80, y: 200, z: 2200 };
        replaySession.step(FIXED_DT, createFlightInput());
      }
      expect(replaySession.flow.state).toBe('EGRESS');
      replayState.player.pos = { x: 0, y: 200, z: 1600 };
      replaySession.step(FIXED_DT, createFlightInput());
      expect(replaySession.flow.state).toBe('RETURN_TO_BASE');
      replayState.mission.invincible = false;
      landAtPiave(replaySession);
      const replayDebrief = replaySession.getDebrief()!;
      expect(replayDebrief.pillarsDestroyed).toBe(3);
      expect(replayDebrief.campaignPoints).toBeUndefined();

      screens.sync(replayState, replayDebrief, false, null, null, { replay: true });
      const replayPilot = root.querySelector('[data-role="debrief-pilot"]')?.textContent ?? '';
      expect(replayPilot).toBe('Seu voo · Pilotos restantes: 6/6');
      expect(replayPilot).not.toContain('Campanha');
      expect(root.querySelector('.debrief-row')?.textContent).toContain('Destruída (3/3 pilares)');
      expect(root.querySelector('[data-action="piave-continue"]')).toBeNull();
    } finally {
      root.remove();
    }
  });
});
