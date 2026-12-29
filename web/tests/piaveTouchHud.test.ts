// @vitest-environment happy-dom
import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { FLAK_CONFIG } from '../src/combat/config.ts';
import { getAimCandidates, revealFlak } from '../src/combat/targets.ts';
import { selectGunAim } from '../src/combat/weapons.ts';
import { createFlightInput } from '../src/core/input.ts';
import { MicroTipsController, RECON_VANTAGE_LOOK, RECON_VANTAGE_POS, SpotterReconController, TIPS_STORAGE_KEY, type MicroTipContext } from '../src/core/spotterGuidance.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { createMissionFlowState, playRadio, RADIO_LINES, type MissionFlowState } from '../src/mission/missionFlow.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { createSuffolkCombatState } from '../src/mission/suffolkCombat.ts';
import { createSuffolkFlowState } from '../src/mission/suffolkFlow.ts';
import { TouchControls } from '../src/platform/touchControls.ts';
import { ChaseCameraController } from '../src/render/camera.ts';
import { HudShell } from '../src/ui/hud.ts';
import { buildSuffolkHudOverlay } from '../src/ui/suffolkHud.ts';
import { bombReleaseReady, buildHudOverlay, formatDistance, labelRectsOverlap, targetLabelRect, touchControlRects } from '../src/ui/hudData.ts';

const width = 844;
const height = 390;

function makeApproach(phase: MissionFlowState['state'], viewportWidth = width, viewportHeight = height, revealEast = false) {
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  state.mission.touchAssist = true;
  state.player.isOnGround = false;
  state.player.pos = { x: 80, y: 85.85369, z: 1417.38337 };
  state.player.rotationDeg = { x: 2.49891, y: 180, z: 0 };
  state.player.speed = 58.71168;
  const pitch = THREE.MathUtils.degToRad(state.player.rotationDeg.x);
  state.player.velocity = { x: 0, y: Math.sin(pitch) * state.player.speed, z: Math.cos(pitch) * state.player.speed };
  const session = createMissionSession(state);
  if (revealEast) revealFlak(session.combat, session.combat.flaks.find((flak) => flak.id === 'flak_east')!);
  const flak = session.combat.flaks[0]!;
  const target = new THREE.Vector3(flak.pos.x, flak.pos.y + FLAK_CONFIG.hitOffsetY, flak.pos.z)
    .sub(new THREE.Vector3(state.player.pos.x, state.player.pos.y, state.player.pos.z));
  state.player.rotationDeg.x = THREE.MathUtils.radToDeg(Math.atan2(target.y, Math.hypot(target.x, target.z)));
  state.player.rotationDeg.y = THREE.MathUtils.radToDeg(Math.atan2(-target.x, -target.z));
  session.combat.gunAim = selectGunAim(state.player, getAimCandidates(session.combat, []));
  const flow = createMissionFlowState(phase);
  flow.discovered.flak = true;
  const camera = new THREE.PerspectiveCamera(49.60192997387166, viewportWidth / viewportHeight, 0.1, 12000);
  camera.position.set(80.00070917190638, 89.02214823099865, 1398.3253279504554);
  camera.quaternion.set(5.812793365335933e-8, 0.9999727662800059, -0.007380151507746494, 0.000007876037578968226);
  const overlay = buildHudOverlay(state, session.combat, flow, camera, viewportWidth, viewportHeight, 0);
  return { state, overlay };
}

it('shows one speaker label during recon and after the camera returns', () => {
  const { state } = makeApproach('SUPPRESS_DEFENSES');
  const { combat, flow } = createMissionSession(state);
  playRadio(flow, RADIO_LINES.spotterRecon);
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const camera = new THREE.PerspectiveCamera();
  const update = (reconActive: boolean) => {
    const overlay = buildHudOverlay(state, combat, flow, camera, width, height, 0, false, { reconActive });
    hud.update(buildWorldRenderState(state, 1), overlay);
  };
  update(false);
  expect(root.querySelector('.hud-radio.is-visible')).not.toBeNull();
  update(true);
  expect(root.querySelector('.hud-radio.is-visible')).toBeNull();
  expect(root.classList.contains('has-gun-sight')).toBe(false);
  expect(root.querySelector('.hud-spotter-subtitle')?.textContent)
    .toBe('[Ala 2] Antiaérea nas margens. De olho na ponte!');
  update(false);
  expect(root.classList.contains('has-gun-sight')).toBe(true);
  expect(root.querySelector('.hud-radio-tag')?.textContent).toBe('[Ala 2]');
  expect(root.querySelector('.hud-radio-text')?.textContent)
    .toBe('Antiaérea nas margens. De olho na ponte!');
});

it('points down above the recon footer and restores the projected box when the caption shrinks', () => {
  const { state, overlay } = makeApproach('TARGET_RUN');
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const footer = root.querySelector('.hud-spotter-footer')!;
  const bounds = vi.spyOn(footer, 'getBoundingClientRect');
  const render = buildWorldRenderState(state, 1);
  const spotter = { active: true, progress: 0.5, subtitle: 'Ala 2', brackets: [
    { id: 'flak_2', kind: 'flak' as const, label: 'FLAK 2', x: 310, y: 240, onScreen: true, locked: false, distanceM: 200 },
  ] };
  bounds.mockReturnValue(new DOMRect(44, 220, 552, 79));
  hud.update(render, { ...overlay, spotter });
  const marker = root.querySelector<HTMLElement>('.hud-spotter-bracket.is-visible')!;
  expect(marker.classList.contains('is-below')).toBe(true);
  expect(marker.style.transform).toBe('translate3d(310px, 210px, 0)');
  expect(marker.textContent).toContain('FLAK 2');
  bounds.mockReturnValue(new DOMRect(44, 260, 552, 39));
  hud.update(render, { ...overlay, spotter });
  expect(marker.classList.contains('is-below')).toBe(false);
  expect(marker.style.transform).toBe('translate3d(310px, 240px, 0)');
});

it('keeps the bridge alone at a shared recon anchor, restores Flak, pauses and skips', () => {
  const { state } = makeApproach('SUPPRESS_DEFENSES');
  const session = createMissionSession(state);
  const root = document.createElement('div');
  const recon = new SpotterReconController();
  const camera = new ChaseCameraController(width / height);
  const hud = new HudShell(root, {
    onPause: () => session.togglePause(),
    onSkipRecon: () => recon.skip(),
  });
  const render = buildWorldRenderState(state, 1);
  camera.snapToPlayer(render.player);
  const chase = camera.camera.position.clone();
  const draw = (dt: number) => {
    recon.step(state.mission.paused ? 0 : dt);
    camera.update(render.player, 0, 0, {
      pos: RECON_VANTAGE_POS, lookAt: RECON_VANTAGE_LOOK, blendAlpha: recon.getBlendAlpha(),
    });
    const overlay = buildHudOverlay(state, session.combat, session.flow, camera.camera, width, height, 0, false,
      { reconActive: recon.isActive(), reconProgress: recon.getProgress() });
    hud.update(render, overlay);
    return [...root.querySelectorAll('.hud-spotter-bracket.is-visible .hud-spotter-bracket-label')]
      .map(label => label.textContent);
  };
  let separated = false;
  root.querySelectorAll('.hud-spotter-bracket').forEach((node, i) => {
    const x = () => separated ? 120 + i * 120 : 120;
    vi.spyOn(node.querySelector('.hud-spotter-bracket-box')!, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(x() - 7, 289, 14, 9));
    vi.spyOn(node.querySelector('.hud-spotter-bracket-label')!, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(x() - 20, 271, 40, 14));
  });
  recon.trigger();
  expect(draw(0.05)).toEqual(['PONTE']);
  const position = camera.camera.position.clone();
  const progress = recon.getProgress();
  root.querySelector<HTMLButtonElement>('.hud-pause')!.click();
  expect(state.mission.paused).toBe(true);
  for (let i = 0; i < 5; i++) draw(0.1);
  expect(recon.getProgress()).toBe(progress);
  expect(camera.camera.position.equals(position)).toBe(true);
  session.resume();
  separated = true;
  expect(draw(0.1)).toEqual(['PONTE', 'FLAK 1', 'FLAK 2', 'FLAK 3']);
  expect(recon.getProgress()).toBeGreaterThan(progress);
  while (recon.getProgress() < 0.94) draw(0.1);
  separated = false;
  expect(draw(0)).toEqual(['PONTE']);
  root.querySelector<HTMLButtonElement>('.hud-spotter-skip')!.click();
  expect(draw(0)).toEqual([]);
  expect(camera.camera.position.equals(chase)).toBe(true);
  expect(root.classList.contains('is-spotter-active')).toBe(false);
});

it('gives the final waypoint position priority over the train and restores it when clear', () => {
  const { state, overlay } = makeApproach('NAVIGATE');
  const root = document.createElement('div');
  const hud = new HudShell(root);
  overlay.secondary = [{ id: 'secondary:train', kind: 'train', label: 'TREM', x: 385.5, y: 237.5,
    onScreen: true, distanceM: 550, locked: false }];
  overlay.gunSight = null;
  overlay.waypoint = { ...overlay.waypoint!, x: 422, y: 204, labelHidden: false };
  const waypoint = root.querySelector('.hud-waypoint-label')!;
  const train = root.querySelector('.hud-secondary-bracket')!;
  const label = train.querySelector('.hud-secondary-bracket-label')!;
  const bounds = vi.spyOn(waypoint, 'getBoundingClientRect').mockReturnValue(new DOMRect(317.8, 217, 208.4, 15));
  vi.spyOn(label, 'getBoundingClientRect').mockReturnValue(new DOMRect(354.5, 218.5, 62, 12));
  const draw = () => hud.update(buildWorldRenderState(state, 1), overlay);
  draw();
  expect(waypoint.classList.contains('is-under-chrome')).toBe(false);
  expect(label.classList.contains('is-under-chrome')).toBe(true);
  bounds.mockReturnValue(new DOMRect(317.8, 135, 208.4, 15));
  draw();
  expect(label.classList.contains('is-under-chrome')).toBe(false);
  expect(train.matches('.is-visible:not(.is-under-chrome)')).toBe(true);
});

it('discards a checkpoint notice interrupted by radio or pause without hiding the caption', () => {
  const { state, overlay } = makeApproach('TARGET_RUN');
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const render = buildWorldRenderState(state, 1);
  overlay.aimLock = null;
  overlay.bombSight = null;
  overlay.secondaryReveals = [];
  overlay.checkpointNotice = 1;
  hud.update(render, overlay);
  const checkpoint = root.querySelector<HTMLElement>('.hud-checkpoint')!;
  expect(checkpoint.hidden).toBe(false);

  const text = 'Jambock, aqui Controle. Mantenha o rumo e procure pela ponte.';
  overlay.radio = { speaker: 'Controle', text, remainingSec: 1, durationSec: 1 };
  hud.update(render, overlay);
  expect(checkpoint.hidden).toBe(true);
  expect(root.querySelector('.hud-radio-text')?.textContent).toBe(text);
  overlay.radio = null;
  hud.update(render, overlay);
  expect(checkpoint.hidden).toBe(true);

  overlay.checkpointNotice = 2;
  overlay.guidancePaused = true;
  hud.update(render, overlay);
  overlay.guidancePaused = false;
  hud.update(render, overlay);
  expect(checkpoint.hidden).toBe(true);
});

it('replaces the sole task on chapter handoff, discovery and attack', () => {
  const { state, overlay } = makeApproach('TAKEOFF');
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const render = buildWorldRenderState(state, 1);
  const labels = () => Array.from(root.querySelectorAll('.hud-objective-label'), (row) => row.textContent);
  const suffolk = buildSuffolkHudOverlay(
    state, createSuffolkCombatState(), createSuffolkFlowState(), new THREE.PerspectiveCamera(), width, height, 0,
  );

  hud.update(render, suffolk);
  expect(labels()).toEqual(['Decolar']);
  hud.update(render, overlay);
  expect(labels()).toEqual(['Decolar']);
  hud.update(render, makeApproach('TARGET_RUN').overlay);
  expect(labels()).toEqual(['Localizar a ponte']);
  hud.update(render, makeApproach('ATTACK_TARGET').overlay);
  expect(labels()).toEqual(['Destruir pilares']);
  expect(root.querySelector('.hud-objective-detail')?.textContent).toBe('0/2');
  expect(root.querySelector('.hud-secondary-list')).toBeNull();
});

it('keeps the shifted 844 × 390 Piave range clear of a hidden sight and ignores hidden Flak captions', () => {
  const { state, overlay } = makeApproach('TARGET_RUN');
  const target = overlay.target!;
  expect(target.onScreen).toBe(true);
  expect(overlay.bombSight?.onScreen).toBe(false);
  expect(Math.round(target.y)).toBe(228);
  expect(Math.round(overlay.bombSight!.y)).toBe(306);
  expect(Math.abs(target.y - overlay.bombSight!.y)).toBeLessThan(90);
  expect(target.labelHidden).toBe(false);
  expect(targetLabelRect(target).bottom).toBeLessThan(target.y - 15);
  overlay.aimLock = null;

  const root = document.createElement('div');
  document.body.appendChild(root);
  document.body.classList.add('is-touch', 'touch-active');
  const viewport = [
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width),
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height),
  ];
  try {
    const hud = new HudShell(root);
    const render = buildWorldRenderState(state, 1);
    const marker = root.querySelector('.hud-target')!;
    const flak = root.querySelector('.hud-flak-bracket-label')!;
    const { left, top, right, bottom } = targetLabelRect(target);
    const bounds = new DOMRect(left, top, right - left, bottom - top);
    vi.spyOn(root.querySelector('.hud-target-label')!, 'getBoundingClientRect').mockReturnValue(bounds);
    const flakBounds = vi.spyOn(flak, 'getBoundingClientRect').mockReturnValue(bounds);
    expect(overlay.flakMarkers.length).toBeGreaterThan(0);

    hud.update(render, overlay);
    expect(marker.classList.contains('is-under-prompt')).toBe(false);
    expect(flak.hasAttribute('hidden')).toBe(true);
    expect(flakBounds).not.toHaveBeenCalled();
    expect(flak.parentElement?.classList.contains('is-visible')).toBe(true);
  } finally {
    viewport.forEach((spy) => spy.mockRestore());
    document.body.classList.remove('is-touch', 'touch-active');
    root.remove();
  }
});

it('keeps the compact Piave range visible through the native Flak warning with MANETE held', () => {
  const w = 640, h = 320;
  const sideInset = 44, bottomInset = 21;
  const { state, overlay } = makeApproach('TARGET_RUN', w, h);
  const target = overlay.target = {
    ...overlay.target!, onScreen: true, labelHidden: false, labelTopOffset: -40,
  };
  const sight = overlay.gunSight = {
    ...overlay.gunSight!, id: 'flak:flak_south', label: 'FLAK', onScreen: true, aligned: false,
  };
  overlay.gunMode = true;
  overlay.aimLock = null;
  overlay.bombSight = null;
  const otherFlak = { id: 'flak:flak_east', kind: 'flak' as const, label: 'FLAK 2',
    onScreen: true, locked: false, distanceM: 900, x: 0, y: 0 };
  overlay.flakMarkers = [{ ...otherFlak, id: sight.id }, otherFlak];

  const root = document.createElement('div');
  const touchRoot = document.createElement('div');
  document.body.append(root, touchRoot);
  document.body.classList.add('is-touch');
  const viewport = [
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(w),
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(h),
  ];
  const touch = new TouchControls(touchRoot, {
    base: { sample: createFlightInput },
    getThrottle: () => 0.75,
    getOnGround: () => false,
  });
  try {
    touch.setVisible(true);
    const hud = new HudShell(root);
    const render = buildWorldRenderState(state, 1);
    const marker = root.querySelector('.hud-target')!;
    const label = root.querySelector<HTMLElement>('.hud-target-label')!;
    const throttle = touchRoot.querySelector('.touch-throttle')!;
    const lever = new DOMRect(w - sideInset - 162, h - bottomInset - 125, 64, 124);
    const stick = new DOMRect(sideInset, h - bottomInset - 124, 124, 124);
    const fire = new DOMRect(w - sideInset - 78, h - bottomInset - 153, 78, 78);
    const bomb = new DOMRect(w - sideInset - 69, h - bottomInset - 61, 60, 60);
    const controls = [lever, stick, fire, bomb];
    for (const [selector, rect] of [
      ['.touch-throttle', lever], ['.touch-stick', stick], ['.touch-btn--fire', fire], ['.touch-btn--bomb', bomb],
    ] as const) {
      vi.spyOn(touchRoot.querySelector(selector)!, 'getBoundingClientRect').mockReturnValue(rect);
    }
    const radio = new DOMRect(182.1796875, 10, 275.640625, 23.21875);
    const flakWarning = new DOMRect(275.6171875, 86.390625, 88.765625, 30);
    const compass = new DOMRect(sideInset, 10, 190, 44);
    const task = new DOMRect(sideInset, 52, 248, 31);
    const flight = new DOMRect(223, h - bottomInset - 35, 194, 35);
    const reticle = new DOMRect(298, 139, 44, 42);
    const ring = () => new DOMRect(sight.x - 9, sight.y - 9, 18, 18);
    const gunLabel = () => new DOMRect(sight.x - 17.203125, sight.y + 14, 34.40625, 15);
    const otherBox = () => new DOMRect(otherFlak.x - 11, otherFlak.y - 11, 22, 22);
    for (const [selector, rect] of [
      ['.hud-radio', () => radio], ['.hud-warning--flak', () => flakWarning],
      ['.hud-compass', () => compass], ['.hud-state', () => task], ['.hud-flight', () => flight],
      ['.hud-gun-sight-ring', ring], ['.hud-gun-sight-label', gunLabel], ['.hud-flak-bracket-box', otherBox],
    ] as const) {
      vi.spyOn(root.querySelector(selector)!, 'getBoundingClientRect').mockImplementation(rect);
    }
    vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() => {
      const [dx = 0, dy = 0] = label.style.translate.split(' ').map(value => Number.parseFloat(value) || 0);
      return new DOMRect(Math.round(target.x * 2) / 2 - 76.0703125 + dx,
        Math.round(target.y * 2) / 2 + target.labelTopOffset + dy, 152.140625, 15);
    });

    const pointer = { pointerId: 3, pointerType: 'touch', clientX: lever.left + 32, bubbles: true };
    throttle.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientY: lever.top + lever.height * 0.25 }));
    throttle.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: lever.top + lever.height * 0.1875 }));

    // Bruno's native-offset-frames.json, frames 123, 124, 180, 181, 211 and 212.
    for (const [x, y, distanceM, gunX, gunY, flakX, flakY, caption, warning] of [
      [250.0433, 189.1733, 930.8262, 286, 210, 215.5, 188, true, false],
      [249.9689, 189.2065, 928.9365, 286, 210.5, 215.5, 188, true, true],
      [245.9964, 191.183, 881.8851, 283, 214, 210.5, 189.5, true, true],
      [245.9139, 191.2263, 880.9477, 283, 214, 210.5, 189.5, false, true],
      [244.0158, 192.6697, 856.623, 282, 216.5, 208.5, 190.5, false, true],
      [243.9415, 192.0237, 855.6893, 281.5, 216, 208, 190, false, false],
    ] as const) {
      Object.assign(target, { x, y, distanceM });
      Object.assign(sight, { x: gunX, y: gunY });
      Object.assign(otherFlak, { x: flakX, y: flakY });
      overlay.radio = caption ? { ...RADIO_LINES.targetRun, remainingSec: 0.4 } : null;
      overlay.flakWarning = warning;
      expect(touch.sample(1 / 60).throttleDelta).toBeGreaterThan(0);
      hud.update(render, overlay);
      expect(root.querySelector('.hud-radio.is-visible') !== null).toBe(caption);
      expect(root.querySelector('.hud-warning--flak.is-visible') !== null).toBe(warning);
      expect(root.querySelector('.hud-gun-sight.is-visible .hud-gun-sight-label')?.textContent).toBe('FLAK');
      expect(root.querySelectorAll('.hud-flak-bracket.is-visible')).toHaveLength(1);
      expect(marker.matches('.is-visible.is-onscreen')).toBe(true);
      expect(marker.matches('.is-under-prompt, .is-under-controls, .is-label-suppressed')).toBe(false);
      expect(label.textContent).toBe(`PONTE PIAVE · ${formatDistance(distanceM)}`);
      const range = label.getBoundingClientRect();
      const chrome = [compass, task, flight, reticle, ring(), gunLabel(), otherBox(),
        new DOMRect(x - 15, y - 15, 30, 30), ...(caption ? [radio] : []), ...(warning ? [flakWarning] : [])];
      expect(chrome.some(rect => labelRectsOverlap(range, rect, 4))).toBe(false);
      expect(controls.some(rect => labelRectsOverlap(range, rect))).toBe(false);
      expect(range.left).toBeGreaterThanOrEqual(sideInset);
      expect(range.right).toBeLessThanOrEqual(w - sideInset);
      expect(range.bottom).toBeLessThanOrEqual(h - bottomInset);
      if (!warning) expect((range.left + range.right) / 2).toBe(Math.round(x * 2) / 2);
    }
    throttle.dispatchEvent(new PointerEvent('pointerup', pointer));
  } finally {
    touch.dispose();
    viewport.forEach(spy => spy.mockRestore());
    document.body.classList.remove('is-touch');
    root.remove();
    touchRoot.remove();
  }
});

it.each([
  { width: 844, height: 390 },
  { width: 1280, height: 720 },
])('keeps the Piave range clear of the lead circle and its label at $width × $height', ({ width, height }) => {
  const { state, overlay } = makeApproach('TARGET_RUN', width, height);
  expect(overlay.aimLock).not.toBeNull();
  const root = document.createElement('div');
  document.body.appendChild(root);
  document.body.classList.add('is-touch', 'touch-active');
  const viewport = [
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width),
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height),
  ];
  try {
    const hud = new HudShell(root);
    const render = buildWorldRenderState(state, 1);
    const lock = root.querySelector<HTMLElement>('.hud-gun-sight')!;
    const ring = lock.querySelector('.hud-gun-sight-ring')!;
    const tag = root.querySelector('.hud-gun-sight-label')!;
    const marker = root.querySelector('.hud-target')!;
    const label = root.querySelector<HTMLElement>('.hud-target-label')!;
    const flak = root.querySelector('.hud-flak-bracket-label')!;
    const x = width / 2;
    const y = height / 2;
    const ringSize = height <= 430 ? 18 : 22;
    const ringBounds = new DOMRect(x - ringSize / 2, y - ringSize / 2, ringSize, ringSize);
    const tagBounds = new DOMRect(x - 18, ringBounds.bottom + 5, 36, 15);
    const flakBounds = new DOMRect(x - 87, y + 10, 83, 14);
    vi.spyOn(ring, 'getBoundingClientRect').mockReturnValue(ringBounds);
    vi.spyOn(tag, 'getBoundingClientRect').mockReturnValue(tagBounds);
    vi.spyOn(flak, 'getBoundingClientRect').mockReturnValue(flakBounds);
    vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() =>
      new DOMRect(x - 83.6, y + 3 + (Number.parseFloat(label.style.translate.split(' ')[1] ?? '') || 0), 167.1, 15),
    );
    expect(labelRectsOverlap(label.getBoundingClientRect(), ringBounds, 0)).toBe(true);
    expect(labelRectsOverlap(label.getBoundingClientRect(), tagBounds, 0)).toBe(true);

    hud.update(render, overlay);
    expect(label.textContent).toBe('PONTE PIAVE · 1.03 km');
    expect(marker.classList.contains('is-under-prompt')).toBe(false);
    expect(lock.classList.contains('is-visible')).toBe(true);
    expect(lock.classList.contains('is-aligned')).toBe(true);
    expect(tag.textContent).toBe('FLAK');
    expect(flak.parentElement?.classList.contains('is-visible')).toBe(true);
    expect(label.getBoundingClientRect().top).toBeGreaterThanOrEqual(4);
    expect(label.getBoundingClientRect().bottom).toBeLessThanOrEqual(ringBounds.top - 4);
    expect(labelRectsOverlap(label.getBoundingClientRect(), tagBounds, 0)).toBe(false);
    expect(labelRectsOverlap(label.getBoundingClientRect(), flakBounds, 0)).toBe(false);
    const raisedTop = label.getBoundingClientRect().top;
    hud.update(render, overlay);
    expect(label.getBoundingClientRect().top).toBe(raisedTop);

    const sight = overlay.gunSight;
    const locked = overlay.aimLock;
    overlay.gunSight = null;
    overlay.aimLock = null;
    hud.update(render, overlay);
    expect(lock.classList.contains('is-visible')).toBe(false);
    // Label stays raised clear of the central reticle even without a gun sight.
    expect(label.getBoundingClientRect().bottom).toBeLessThan(y - (height <= 430 ? 21 : 25));
    overlay.gunSight = sight;
    overlay.aimLock = locked;

    overlay.target = { ...overlay.target!, onScreen: false, labelTopOffset: undefined };
    hud.update(render, overlay);
    expect(marker.classList.contains('is-offscreen')).toBe(true);
    expect(label.style.translate).toBe('');
    expect(lock.classList.contains('is-visible')).toBe(true);

    overlay.gunSight = null;
    overlay.aimLock = null;
    hud.update(render, overlay);
    expect(label.style.translate).toBe('');
    expect(marker.classList.contains('is-under-prompt')).toBe(false);
  } finally {
    viewport.forEach((spy) => spy.mockRestore());
    document.body.classList.remove('is-touch', 'touch-active');
    root.remove();
  }
});

it.each([
  { width: 640, height: 320, touch: true, binding: 'FOGO' },
  { width: 844, height: 390, touch: true, binding: 'FOGO' },
  { width: 1280, height: 720, touch: false, binding: 'ESPAÇO' },
])('replaces the selected Flak bracket with one sight at $width × $height in both approach phases', ({ width, height, touch, binding }) => {
  const { state, overlay } = makeApproach('TARGET_RUN', width, height, true);
  expect(overlay.flakMarkers).toHaveLength(3);
  const root = document.createElement('div');
  document.body.appendChild(root);
  document.body.classList.toggle('is-touch', touch);
  document.body.classList.toggle('touch-active', touch);
  const viewport = [
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width),
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height),
  ];
  try {
    const hud = new HudShell(root);
    const render = buildWorldRenderState(state, 1);
    const visibleBrackets = () => [...root.querySelectorAll('.hud-flak-bracket.is-visible')];
    let storedTips: string | null = null;
    const storage = {
      getItem: (key: string) => key === TIPS_STORAGE_KEY ? storedTips : null,
      setItem: (_key: string, value: string) => { storedTips = value; },
    };
    const tips = new MicroTipsController(storage);
    const ctx: MicroTipContext = {
      missionState: 'TARGET_RUN',
      isOnGround: false,
      altitudeAgl: state.player.altitudeAgl,
      speed: state.player.speed,
      aimLocked: true,
      bombOnTarget: false,
      roundsFired: 0,
      bombsDropped: 0,
      isTouch: touch,
      suppressed: false,
    };
    overlay.flakWarning = true;
    overlay.stall = true;
    const sight = overlay.gunSight!;
    const setLock = (index: number | null, firing = false) => {
      const marker = index === null ? null : overlay.flakMarkers[index]!;
      overlay.gunSight = marker ? { ...sight, id: marker.id, x: marker.x, y: marker.y } : null;
      overlay.aimLock = marker ? { ...marker, firing } : null;
      overlay.flakMarkers.forEach((marker, i) => { marker.locked = i === index; });
    };
    const expectApproach = (selection: number, danger = true) => {
      const brackets = visibleBrackets();
      expect(brackets).toHaveLength(2);
      expect(brackets.map((bracket) => bracket.querySelector('.hud-flak-bracket-label')?.textContent)).toEqual(
        overlay.flakMarkers.filter((_, index) => index !== selection)
          .map(({ label, distanceM }) => `${label} · ${formatDistance(distanceM)}`),
      );
      expect(brackets.every((bracket) => !bracket.classList.contains('is-locked'))).toBe(true);
      expect(root.querySelectorAll('.hud-flak-bracket.is-visible .hud-flak-bracket-box')).toHaveLength(2);
      expect(root.querySelectorAll('.hud-flak-bracket.is-visible :is(.hud-flak-bracket-label, .hud-flak-bracket-tag):not([hidden])')).toHaveLength(0);
      expect(root.querySelectorAll('.hud-gun-sight.is-visible .hud-gun-sight-label')).toHaveLength(1);
      expect(root.querySelector('.hud-gun-sight.is-visible.is-aligned .hud-gun-sight-label')?.textContent).toBe('FLAK');
      expect(root.querySelector('.hud-target-label')?.textContent).toMatch(/^PONTE PIAVE · /);
      expect(Boolean(root.querySelector('.hud-warning--flak.is-visible'))).toBe(danger);
      expect(Boolean(root.querySelector('.hud-warning--stall.is-visible'))).toBe(danger);
    };

    setLock(0);
    overlay.flakWarning = false;
    overlay.stall = false;
    overlay.tip = tips.update(ctx, 1 / 60);
    hud.update(render, overlay);
    expectApproach(0, false);
    expect(root.querySelector('.hud-tip.is-visible')?.textContent).toBe(`SEGURE ${binding}`);

    setLock(0, true);
    overlay.tip = tips.update({ ...ctx, roundsFired: 1 }, 1 / 60);
    hud.update(render, overlay);
    expectApproach(0, false);
    expect(root.querySelector('.hud-tip.is-visible')).toBeNull();

    setLock(null);
    hud.update(render, overlay);
    expect(root.querySelector('.hud-gun-sight.is-visible')).toBeNull();
    expect(visibleBrackets()).toHaveLength(3);
    expect(root.querySelector('.hud-flak-bracket.is-locked')).toBeNull();

    setLock(1);
    overlay.flakWarning = true;
    overlay.stall = true;
    const veteran = new MicroTipsController(storage);
    for (const phase of ['TARGET_RUN', 'SUPPRESS_DEFENSES'] as const) {
      overlay.state = phase;
      overlay.tip = veteran.update({ ...ctx, missionState: phase }, 1 / 60);
      hud.update(render, overlay);
      expectApproach(1);
      expect(root.querySelector('.hud-tip.is-visible')).toBeNull();
    }

    overlay.state = 'ATTACK_TARGET';
    hud.update(render, overlay);
    expect(root.querySelectorAll('.hud-flak-bracket.is-visible .hud-flak-bracket-label:not([hidden])')).toHaveLength(0);
    expect(root.querySelector('.hud-flak-bracket.is-locked .hud-flak-bracket-tag:not([hidden])')).toBeNull();
  } finally {
    viewport.forEach((spy) => spy.mockRestore());
    document.body.classList.remove('is-touch', 'touch-active');
    root.remove();
  }
});

it('keeps the Piave distance and unselected Flak brackets visible through checkpoint and gun lock transitions at 640 × 320', () => {
  const viewportWidth = 640;
  const viewportHeight = 320;
  const { state, overlay } = makeApproach('TARGET_RUN', viewportWidth, viewportHeight, true);
  expect(overlay.aimLock).not.toBeNull();
  expect(overlay.flakMarkers.map(({ id }) => id)).toEqual(['flak:flak_south', 'flak:flak_north', 'flak:flak_east']);
  overlay.flakMarkers[0]!.locked = true;
  overlay.banner = { seq: 1, title: 'CHECKPOINT', text: 'CORRIDA AO ALVO' };
  overlay.radio = { speaker: 'Controle', text: 'Jambock, aqui Controle.', remainingSec: 1, durationSec: 2 };
  overlay.tip = { id: 'flakLock', text: 'ALVO NO CONE · SEGURE FOGO' };

  const root = document.createElement('div');
  document.body.appendChild(root);
  document.body.classList.add('is-touch', 'touch-active');
  const viewport = [
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(viewportWidth),
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(viewportHeight),
  ];
  try {
    const hud = new HudShell(root);
    const label = root.querySelector<HTMLElement>('.hud-target-label')!;
    const marker = label.parentElement!;
    const bannerEl = root.querySelector<HTMLElement>('.hud-banner')!;
    let baseLeft = 236.45;
    let baseTop = 145.5;
    vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() =>
      marker.classList.contains('is-label-suppressed') ? new DOMRect() :
        new DOMRect(baseLeft, baseTop + (Number.parseFloat(label.style.translate.split(' ')[1] ?? '') || 0), 167.1, 15),
    );
    const ring = new DOMRect(311, 151, 18, 18);
    const banner = new DOMRect(180, 84, 280, 53);
    const obstacles = {
      '.hud-gun-sight-ring': ring,
      '.hud-gun-sight-label': new DOMRect(304, 174, 32, 15),
      '.hud-flak-bracket-box': new DOMRect(340, 168, 22, 22),
      '.hud-banner': banner,
      '.hud-radio': new DOMRect(179, 10, 282, 69),
      '.hud-state': new DOMRect(14, 52, 248, 112),
      '.hud-tip': new DOMRect(241, 261, 158, 23),
      '.hud-flight': new DOMRect(124, 287, 392, 23),
    };
    let bannerBounds = banner;
    let radioBounds = obstacles['.hud-radio'];
    for (const [selector, rect] of Object.entries(obstacles)) {
      const element = root.querySelector(selector)!;
      vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => {
        if (selector === '.hud-banner') return bannerBounds;
        if (selector === '.hud-radio') return element.classList.contains('is-visible') ? radioBounds : new DOMRect();
        return rect;
      });
    }
    const flakLabels = root.querySelectorAll('.hud-flak-bracket-label');
    const hiddenTextBounds = [...flakLabels, root.querySelector('.hud-flak-bracket-tag')!].map((element) =>
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(236, 4, 168, 312)),
    );
    const initial = label.getBoundingClientRect();
    const raised = new DOMRect(initial.left, ring.top - 10 - initial.height, initial.width, initial.height);
    expect(labelRectsOverlap(initial, ring, 0)).toBe(true);
    expect(labelRectsOverlap(raised, banner, 0)).toBe(true);

    const render = buildWorldRenderState(state, 1);
    hud.update(render, overlay);

    expect(label.textContent).toBe('PONTE PIAVE · 1.03 km');
    expect(marker.classList.contains('is-visible')).toBe(true);
    expect(marker.matches('.is-label-suppressed, .is-under-controls, .is-under-prompt')).toBe(false);
    expect(root.querySelector('.hud-gun-sight.is-visible.is-aligned')).not.toBeNull();
    expect(root.querySelector('.hud-banner.is-visible')).not.toBeNull();
    expect([...flakLabels].filter((flak) => flak.parentElement?.classList.contains('is-visible'))).toHaveLength(2);
    const placed = label.getBoundingClientRect();
    expect(placed.top).toBeGreaterThan(obstacles['.hud-gun-sight-label'].bottom);
    for (const rect of [...Object.values(obstacles), ...touchControlRects(viewportWidth, viewportHeight)]) {
      expect(labelRectsOverlap(placed, rect, 0)).toBe(false);
    }
    hiddenTextBounds.forEach((bounds) => expect(bounds).not.toHaveBeenCalled());

    overlay.tip = { id: 'takeoff', text: 'Use as metralhadoras' };
    hud.update(render, overlay);
    expect(root.querySelector('.hud-tip.is-visible')?.textContent).toBe(overlay.tip.text);
    expect(marker.classList.contains('is-under-prompt')).toBe(false);
    expect(labelRectsOverlap(label.getBoundingClientRect(), obstacles['.hud-tip'], 0)).toBe(false);

    const checkpoint = overlay.banner;
    const lock = overlay.aimLock;
    const sight = overlay.gunSight;
    const radio = overlay.radio!;
    const expectClear = (...activeChrome: DOMRect[]) => {
      hud.update(render, overlay);
      expect(marker.matches('.is-label-suppressed, .is-under-controls, .is-under-prompt')).toBe(false);
      expect(label.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(root.querySelectorAll('.hud-flak-bracket.is-visible')).toHaveLength(overlay.gunSight ? 2 : 3);
      for (const rect of [...activeChrome, obstacles['.hud-flak-bracket-box'], ...touchControlRects(viewportWidth, viewportHeight)]) {
        expect(labelRectsOverlap(label.getBoundingClientRect(), rect, 0)).toBe(false);
      }
    };
    const lockTag = obstacles['.hud-gun-sight-label'];
    const tip = obstacles['.hud-tip'];

    baseTop = 108;
    overlay.target!.y = 148;
    const unshifted = new DOMRect(baseLeft, baseTop, 167.1, 15);
    expect(labelRectsOverlap(unshifted, ring, 0)).toBe(false);
    expect(labelRectsOverlap(unshifted, banner, 0)).toBe(true);
    overlay.banner = null;
    overlay.gunSight = null;
    overlay.aimLock = null;
    overlay.radio = null;
    expectClear(tip);
    bannerBounds = new DOMRect(183, 79, 274, 52);
    overlay.banner = { ...checkpoint!, seq: 2 };
    overlay.radio = radio;
    expectClear(bannerBounds, radioBounds, tip);

    bannerBounds = banner;
    radioBounds = new DOMRect(179, 10, 282, 91);
    overlay.gunSight = sight;
    overlay.aimLock = lock;
    expectClear(bannerBounds, radioBounds, ring, lockTag, tip);
    overlay.aimLock = { ...lock!, firing: true };
    expectClear(bannerBounds, radioBounds, ring, lockTag, tip);

    overlay.banner = null;
    overlay.gunSight = null;
    overlay.aimLock = null;
    overlay.flakMarkers[0]!.locked = false;
    overlay.radio = null;
    baseLeft = 267;
    overlay.target!.x = baseLeft + 167.1 / 2;
    bannerEl.style.opacity = '0.5';
    expectClear(bannerBounds, tip);
    bannerEl.style.opacity = '0';
    expectClear(tip);
    expect(label.getBoundingClientRect().top).toBe(baseTop);

    radioBounds = new DOMRect(179, 10, 282, 109);
    overlay.radio = { ...radio, text: 'Jambock, aqui Controle. Inteligência informa movimentação ferroviária inimiga sobre o Rio Piave.' };
    expectClear(radioBounds, tip);
    expect(label.getBoundingClientRect().top).toBeGreaterThan(radioBounds.bottom);
    overlay.radio = null;
    expectClear(tip);
    expect(label.getBoundingClientRect().top).toBe(baseTop);
  } finally {
    viewport.forEach((spy) => spy.mockRestore());
    document.body.classList.remove('is-touch', 'touch-active');
    root.remove();
  }
});

it.each([[640, 320], [844, 390]])('keeps the edge bearing clear through release at %i × %i', (w, h) => {
  const { state, overlay } = makeApproach('ATTACK_TARGET', w, h);
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const x = w / 2 - 4;
  const y = h - 84;
  overlay.target = { ...overlay.target!, x, y, onScreen: false };
  overlay.bombSight = { x, y, onScreen: false, angleRad: 1.6, onTarget: true, releaseCommand: 'PILAR · TOQUE BOMBA',
    released: false, timeSec: 4, showImpactDiamond: true, pillarImpact: 'lethal' };
  const tip = root.querySelector<HTMLElement>('.hud-tip')!;
  const diamond = root.querySelector('.hud-target-diamond')!;
  const bounds = vi.spyOn(diamond, 'getBoundingClientRect').mockReturnValue(new DOMRect(x - 8, y - 8, 16, 16));
  vi.spyOn(tip, 'getBoundingClientRect').mockImplementation(() => {
    const [dx, dy] = tip.style.translate.split(' ').map(Number.parseFloat);
    const released = overlay.bombSight!.released;
    const half = released ? 28 : 61;
    return new DOMRect(w / 2 - half + (dx || 0), h - (w === 640 ? 86 : released ? 92 : 76) + (dy || 0), half * 2, 23);
  });
  for (const released of [false, true]) {
    Object.assign(overlay.bombSight, { released, showImpactDiamond: !released, showInFlightLabel: released });
    hud.update(buildWorldRenderState(state, 1), overlay);
    expect(tip.textContent).toBe(released ? 'EM VOO' : 'PILAR · TOQUE BOMBA');
    expect(diamond.parentElement!.matches('.is-visible.is-offscreen:not(.is-under-controls)')).toBe(true);
    expect(diamond.classList.contains('is-under-bomb-prompt')).toBe(false);
    expect(labelRectsOverlap(tip.getBoundingClientRect(), diamond.getBoundingClientRect(), 4)).toBe(false);
  }
  bounds.mockReturnValue(new DOMRect(100, 100, 16, 16));
  hud.update(buildWorldRenderState(state, 1), overlay);
  expect(tip.style.translate).toBe('');
});

it.each([
  { viewportWidth: 844, viewportHeight: 390, sideInset: 0 },
  { viewportWidth: 640, viewportHeight: 320, sideInset: 44 },
])('keeps the ready cue and released countdown readable at $viewportWidth × $viewportHeight with $sideInset px insets', ({
  viewportWidth, viewportHeight, sideInset,
}) => {
  const { state, overlay } = makeApproach('ATTACK_TARGET', viewportWidth, viewportHeight);
  expect(overlay.flakMarkers.length).toBeGreaterThan(0);
  expect(overlay.flakWarning).toBe(false);
  overlay.aimLock = null;
  overlay.target = { ...overlay.target!, x: viewportWidth / 2, y: 206, onScreen: true, labelHidden: false };
  overlay.bombSight = {
    x: viewportWidth / 2, y: viewportHeight - 84, onScreen: false, angleRad: Math.PI / 2,
    onTarget: true, releaseCommand: 'PILAR · TOQUE BOMBA', released: false,
    timeSec: 4.3, showImpactDiamond: true, pillarImpact: 'lethal',
  };
  const root = document.createElement('div');
  root.id = 'hud-root';
  const touchRoot = document.createElement('div');
  touchRoot.id = 'touch-root';
  document.body.append(root, touchRoot);
  document.body.classList.add('is-touch');
  const viewport = [
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(viewportWidth),
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(viewportHeight),
  ];
  const touch = new TouchControls(touchRoot, {
    base: { sample: createFlightInput },
    getThrottle: () => 0.834,
    getOnGround: () => false,
  });
  try {
    touch.setVisible(true);
    const hud = new HudShell(root);
    const throttle = touchRoot.querySelector('.touch-throttle')!;
    const ring = root.querySelector('.hud-bombsight-ring')!;
    const label = root.querySelector('.hud-bombsight-label')!;
    const tip = root.querySelector('.hud-tip')!;
    const center = viewportWidth / 2;
    const throttleLeft = viewportWidth - Math.max(18, sideInset) - 78 - 20 - 64;
    const throttleBounds = new DOMRect(throttleLeft, viewportHeight - 146, 64, 124);
    const tipBounds = new DOMRect(center - 80, viewportHeight - 59, 160, 23);
    const clearRing = new DOMRect(center - 12, 176, 24, 24);
    const clearLabel = new DOMRect(center - 55, 152, 110, 16);
    vi.spyOn(throttle, 'getBoundingClientRect').mockReturnValue(throttleBounds);
    vi.spyOn(tip, 'getBoundingClientRect').mockReturnValue(tipBounds);
    const ringBounds = vi.spyOn(ring, 'getBoundingClientRect').mockReturnValue(clearRing);
    const labelBounds = vi.spyOn(label, 'getBoundingClientRect').mockReturnValue(clearLabel);
    const render = buildWorldRenderState(state, 1);
    const pointer = {
      pointerId: 1, pointerType: 'touch', clientX: throttleBounds.left + 32, clientY: throttleBounds.top + 51, bubbles: true,
    };
    const sight = overlay.bombSight;
    const bombButton = touchRoot.querySelector('.touch-btn--bomb')!;
    const expectReadyCue = (fallback: boolean) => {
      hud.update(render, overlay);
      touch.setHudLockHighlights(overlay);
      expect(bombButton.classList.contains('is-locked')).toBe(true);
      expect(ring.parentElement?.matches('.has-impact-diamond.is-on-target')).toBe(true);
      expect(tip.classList.contains('is-visible')).toBe(fallback);
      expect(label.classList.contains('is-under-chrome')).toBe(fallback);
      if (fallback) {
        expect(tip.textContent).toBe('PILAR · TOQUE BOMBA');
        expect(labelRectsOverlap(tipBounds, throttleBounds)).toBe(false);
      } else {
        expect(label.textContent).toBe('PILAR · TOQUE BOMBA');
      }
    };

    throttle.dispatchEvent(new PointerEvent('pointerdown', pointer));
    expect(touch.sample(1 / 60).throttleDelta).toBeLessThan(0);
    expectReadyCue(true);
    sight.onScreen = true;
    expectReadyCue(false);
    expect(ring.classList.contains('is-under-chrome')).toBe(false);

    for (const blocked of ['flakWarning', 'stall', 'outOfBounds', 'criticalTip', 'guidancePaused'] as const) {
      overlay[blocked] = true;
      hud.update(render, overlay);
      touch.setHudLockHighlights(overlay);
      expect(bombButton.classList.contains('is-locked')).toBe(false);
      expect(ring.parentElement?.matches('.has-impact-diamond:not(.is-on-target)')).toBe(true);
      expect(label.textContent).toBe('IMPACTO 4.3s');
      expect(tip.classList.contains('is-visible')).toBe(false);
      if (blocked === 'flakWarning') {
        expect(root.querySelector('.hud-warning--flak.is-visible')).not.toBeNull();
      }
      overlay[blocked] = false;
      expectReadyCue(false);
    }

    labelBounds.mockReturnValue(throttleBounds);
    expectReadyCue(true);
    expect(ring.classList.contains('is-under-chrome')).toBe(false);
    ringBounds.mockReturnValue(throttleBounds);
    expectReadyCue(true);
    expect(ring.classList.contains('is-under-chrome')).toBe(true);

    sight.onScreen = false;
    expectReadyCue(true);
    throttle.dispatchEvent(new PointerEvent('pointerup', pointer));
    expectReadyCue(true);
    ringBounds.mockReturnValue(clearRing);
    labelBounds.mockReturnValue(clearLabel);
    sight.onScreen = true;
    expectReadyCue(false);

    sight.onScreen = false;
    expect(bombReleaseReady(sight)).toBe(true);
    for (const [impact, text] of [['partial', 'MIRE NO PILAR'], ['none', 'DANO PREVISTO']] as const) {
      sight.pillarImpact = impact;
      hud.update(render, overlay);
      touch.setHudLockHighlights(overlay);
      expect(bombReleaseReady(sight)).toBe(false);
      expect(bombButton.classList.contains('is-locked')).toBe(false);
      expect(tip.classList.contains('is-visible')).toBe(false);
      expect(label.textContent).toBe(text);
      expect(ring.parentElement?.matches('.has-impact-diamond:not(.is-on-target)')).toBe(true);
    }

    sight.pillarImpact = 'lethal';
    const command = sight.releaseCommand;
    sight.releaseCommand = null;
    overlay.tip = { id: 'bombLock', text: 'PILAR · TOQUE BOMBA' };
    hud.update(render, overlay);
    touch.setHudLockHighlights(overlay);
    expect(tip.textContent).toBe('');
    expect(bombButton.classList.contains('is-locked')).toBe(false);
    sight.releaseCommand = command;
    expectReadyCue(true);

    Object.assign(sight, { released: true, showInFlightLabel: true, showImpactDiamond: false, onScreen: true });
    const bridgeBounds = new DOMRect(center - 5, 201, 10, 10);
    const diamond = root.querySelector('.hud-target-diamond')!;
    const bridgeLabelBounds = new DOMRect(center - 80, 220, 160, 15);
    vi.spyOn(diamond, 'getBoundingClientRect').mockReturnValue(bridgeBounds);
    vi.spyOn(root.querySelector('.hud-target-label')!, 'getBoundingClientRect').mockReturnValue(bridgeLabelBounds);
    const marker = root.querySelector('.hud-target')!;
    const expectReleasedCaption = (occluded: boolean, text: string) => {
      hud.update(render, overlay);
      touch.setHudLockHighlights(overlay);
      expect(bombReleaseReady(sight)).toBe(false);
      const safeInFlightTip = occluded && Boolean(sight.showInFlightLabel);
      expect(tip.classList.contains('is-visible')).toBe(safeInFlightTip);
      if (safeInFlightTip) expect(tip.textContent).toBe('EM VOO');
      expect(bombButton.classList.contains('is-locked')).toBe(false);
      expect(label.textContent).toBe(text);
      expect(label.classList.contains('is-under-chrome')).toBe(occluded);
      expect(ring.classList.contains('is-under-chrome')).toBe(false);
      expect(marker.matches('.is-label-suppressed, .is-under-controls')).toBe(false);
      expect(diamond.classList.contains('is-under-bomb-prompt')).toBe(false);
    };

    labelBounds.mockReturnValue(bridgeBounds);
    expectReleasedCaption(true, 'EM VOO');
    expect(ring.parentElement?.matches('.is-in-flight:not(.is-on-target)')).toBe(true);

    Object.assign(sight, { showInFlightLabel: false, onTarget: false });
    expectReleasedCaption(true, 'IMPACTO 4.3s');
    for (const obstacle of [bridgeLabelBounds, throttleBounds]) {
      labelBounds.mockReturnValue(clearLabel);
      expectReleasedCaption(false, 'IMPACTO 4.3s');
      labelBounds.mockReturnValue(obstacle);
      expectReleasedCaption(true, 'IMPACTO 4.3s');
    }
    labelBounds.mockReturnValue(clearLabel);
    expectReleasedCaption(false, 'IMPACTO 4.3s');

    Object.assign(sight, { showInFlightLabel: true, onTarget: true });
    expectReleasedCaption(false, 'EM VOO');
    labelBounds.mockReturnValue(throttleBounds);
    expectReleasedCaption(true, 'EM VOO');
  } finally {
    touch.dispose();
    viewport.forEach((spy) => spy.mockRestore());
    document.body.classList.remove('is-touch');
    root.remove();
    touchRoot.remove();
  }
});

it('keeps bomb prediction without a competing gun lock on the bridge run', () => {
  const { overlay } = makeApproach('ATTACK_TARGET');
  expect(overlay.bombSight).not.toBeNull();
  expect(overlay.gunMode).toBe(false);
  expect(overlay.gunSight).toBeNull();
  expect(overlay.aimLock).toBeNull();
});

it.each([[1000, 480, 0], [640, 320, 21], [844, 390, 21]])(
  'keeps the Piave impact at its projected point and clears instruments at %i × %i',
  (w, h, bottomInset) => {
    const { state, overlay } = makeApproach('ATTACK_TARGET', w, h);
    const root = document.createElement('div');
    const hud = new HudShell(root);
    const flight = bottomInset ? new DOMRect(w / 2 - 97, h - bottomInset - 35, 194, 35) : new DOMRect(96, 356, 213, 100);
    const ammo = new DOMRect(w - 44 - 118, 64, 118, 54);
    const ring = root.querySelector('.hud-bombsight-ring')!;
    const label = root.querySelector('.hud-bombsight-label')!;
    const sight = overlay.bombSight = {
      x: 154, y: 396, onScreen: true, angleRad: 0, onTarget: false,
      releaseCommand: null, released: false, timeSec: 4.2, showImpactDiamond: true,
    };
    overlay.target = null;
    overlay.tip = null;
    overlay.aimLock = null;
    const spies = [
      vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(w),
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(h),
    ];
    if (bottomInset) document.body.classList.add('is-touch', 'touch-active');
    try {
      vi.spyOn(root.querySelector('.hud-flight')!, 'getBoundingClientRect').mockReturnValue(flight);
      vi.spyOn(root.querySelector('.hud-ordinance')!, 'getBoundingClientRect').mockReturnValue(ammo);
      vi.spyOn(ring, 'getBoundingClientRect').mockImplementation(() => new DOMRect(sight.x - 11, sight.y - 11, 22, 22));
      vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() => new DOMRect(sight.x - 45, sight.y - 30, 90, 14));
      const check = (x: number, y: number, hideRing: boolean, hideLabel: boolean) => {
        Object.assign(sight, { x, y });
        hud.update(buildWorldRenderState(state, 1), overlay);
        expect(ring.parentElement!.style.transform).toBe(`translate3d(${x}px, ${y}px, 0)`);
        expect(ring.classList.contains('is-under-chrome')).toBe(hideRing);
        expect(label.classList.contains('is-under-chrome')).toBe(hideLabel);
      };
      check(flight.left + 58, flight.top + (bottomInset ? 20 : 40), true, true);
      expect(label.textContent).toBe('IMPACTO 4.2s');
      check(ammo.left + 40, ammo.top + 32, true, true);
      check(ammo.left - 24, ammo.top + 32, false, true);
      if (bottomInset) check(w - 90, h - 90, true, true);
      check(w / 2, h / 2, false, false);
    } finally {
      spies.forEach(spy => spy.mockRestore());
      if (bottomInset) document.body.classList.remove('is-touch', 'touch-active');
    }
  },
);
