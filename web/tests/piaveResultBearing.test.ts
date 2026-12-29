// @vitest-environment happy-dom
import { PerspectiveCamera } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { ENEMY_CONFIG } from '../src/combat/config.ts';
import { createCombatState } from '../src/combat/targets.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { createMissionFlowState } from '../src/mission/missionFlow.ts';
import { HudShell } from '../src/ui/hud.ts';
import { buildHudOverlay, clearPiaveBearing, labelRectsOverlap } from '../src/ui/hudData.ts';

const width = 844;
const height = 390;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.classList.remove('is-touch', 'touch-active');
  document.querySelector('.piave-test-controls')?.remove();
});

it.each([
  [0, 'Pilar Sul', 'TARGET_RUN'],
  [1, 'Pilar Central', 'SUPPRESS_DEFENSES'],
  [2, 'Pilar Norte', 'ATTACK_TARGET'],
] as const)('shows a live 2/2 with %s as the surviving pier index', (survivor, label, phase) => {
  const state = createInitialGameState();
  const combat = createCombatState();
  const flow = createMissionFlowState(phase);
  const camera = new PerspectiveCamera();
  const overlay = () => buildHudOverlay(state, combat, flow, camera, width, height, 0);
  const [first, second] = combat.pillars.filter((_, index) => index !== survivor);
  Object.assign(first!, { destroyed: true, destroyedAtSec: 0 });
  combat.timeSec = 10;
  expect(overlay().task?.label).not.toBe('Ponte destruída');

  Object.assign(second!, { destroyed: true, destroyedAtSec: 0 });
  flow.state = 'GERMAN_RESPONSE';
  expect(overlay().task?.label).toBe('Sobreviver ao contra-ataque');

  second!.destroyedAtSec = combat.timeSec;
  flow.state = phase;
  expect(overlay().task).toEqual({ label: 'Ponte destruída', detail: '2/2', labelSuffix: ` · ${label} de pé` });
  expect(overlay().target).toBeNull();
  flow.state = 'GERMAN_RESPONSE';
  combat.fighter.active = true;
  expect(overlay().task?.label).toBe('Sobreviver ao contra-ataque');

  combat.fighter.active = false;
  combat.timeSec = 10 + ENEMY_CONFIG.spawnDelaySec + 0.01;
  Object.assign(combat.pillars[survivor]!, { destroyed: true, destroyedAtSec: combat.timeSec });
  expect(overlay().task?.label).toBe('Sobreviver ao contra-ataque');
});

it('drops the survivor suffix when it would clip', () => {
  const state = createInitialGameState();
  const overlay = buildHudOverlay(state, createCombatState(), createMissionFlowState('GERMAN_RESPONSE'),
    new PerspectiveCamera(), width, height, 0);
  overlay.task = { label: 'Ponte destruída', detail: '2/2', labelSuffix: ' · Pilar Central de pé' };
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const task = root.querySelector('.hud-state')!;
  const label = root.querySelector<HTMLElement>('.hud-objective-label')!;
  const suffix = label.lastElementChild as HTMLElement;
  const availableWidth = vi.spyOn(label, 'clientWidth', 'get').mockReturnValue(160);
  vi.spyOn(label, 'scrollWidth', 'get').mockReturnValue(185);
  const draw = () => hud.update(buildWorldRenderState(state, 1), overlay);

  draw();
  expect(task.classList.contains('has-survivor')).toBe(true);
  expect(suffix.style.visibility).toBe('hidden');
  expect(root.querySelector('.hud-objective-detail')?.textContent).toBe('2/2');
  availableWidth.mockReturnValue(200);
  draw();
  expect(suffix.style.visibility).toBe('');

  overlay.task = { label: 'Sobreviver ao contra-ataque', detail: '' };
  draw();
  expect(task.classList.contains('has-survivor')).toBe(false);
  expect(suffix.textContent).toBe('');
});

it.each(['GERMAN_RESPONSE', 'EGRESS'] as const)('clears only the pillar gun cue after collapse in %s', (phase) => {
  const state = createInitialGameState();
  const combat = createCombatState();
  const flow = createMissionFlowState('ATTACK_TARGET');
  const camera = new PerspectiveCamera(50, width / height, 0.1, 1000);
  const [survivor, ...destroyed] = combat.pillars;
  const aim = { id: `pillar:${survivor!.id}`, pos: survivor!.pos, timeSec: 0.1, errorDeg: 0, aligned: true };
  state.player.isOnGround = false;
  state.player.pos = { ...aim.pos, z: aim.pos.z + 100 };
  state.player.rotationDeg = { x: 0, y: 0, z: 0 };
  camera.position.set(state.player.pos.x, state.player.pos.y, state.player.pos.z);
  combat.bombsRemaining = 0;
  combat.gunAim = aim;

  const root = document.createElement('div');
  const hud = new HudShell(root);
  const draw = () => {
    const overlay = buildHudOverlay(state, combat, flow, camera, width, height, 0);
    hud.update(buildWorldRenderState(state, 1), overlay);
    return overlay;
  };
  const cue = () => root.querySelector('.hud-gun-sight.is-visible');
  expect(draw().aimLock?.id).toBe(aim.id);
  expect(cue()?.querySelector('.hud-gun-sight-label')?.textContent).toBe('PONTE');
  expect(cue()?.querySelector('.hud-gun-sight-ring')).toBeTruthy();

  for (const pillar of destroyed) pillar.destroyed = true;
  flow.state = phase;
  expect(draw()).toMatchObject({ gunMode: true, gunSight: null, aimLock: null });
  expect(cue()).toBeNull();
  expect(combat.gunAim).toBe(aim);

  combat.gunAim = { ...aim, id: `flak:${combat.flaks[0]!.id}` };
  expect(draw().aimLock?.id).toBe(combat.gunAim.id);
  expect(cue()?.querySelector('.hud-gun-sight-label')?.textContent).toBe('FLAK');
});

it('keeps four pixels of clearance after rounding a shallow bearing', () => {
  const radius = 12;
  const marker = { x: 175, y: 215, onScreen: true, angleRad: Math.atan2(20, -247) };
  const panel = new DOMRect(164, 215.98, 250, 30);
  const placed = clearPiaveBearing(marker, width, height, radius, [panel])!;
  const x = Math.round(placed.x * 2) / 2;
  const y = Math.round(placed.y * 2) / 2;
  const silhouette = new DOMRect(x - radius, y - radius, radius * 2, radius * 2);
  expect(labelRectsOverlap(silhouette, panel, 4)).toBe(false);
});

it.each([false, true])('keeps the Piave bearing off ALT with touch active = %s', (touchActive) => {
  document.body.classList.toggle('is-touch', touchActive);
  document.body.classList.toggle('touch-active', touchActive);
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width);
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height);
  const state = createInitialGameState();
  const overlay = buildHudOverlay(state, createCombatState(), createMissionFlowState('EGRESS'),
    new PerspectiveCamera(), width, height, 0);
  const x = 175;
  const y = 307;
  overlay.waypoint = {
    x, y, onScreen: true, angleRad: Math.atan2(y - height / 2, x - width / 2),
    bearingDeg: 180, distanceM: 1000, label: 'SUL', labelHidden: true,
  };
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const alt = new DOMRect(164, 292, 55, 30);
  const panel = vi.spyOn(root.querySelector('.hud-flight')!, 'getBoundingClientRect').mockReturnValue(alt);
  const control = new DOMRect(215, 260, 45, 28);
  const controls = document.createElement('div');
  controls.className = 'touch-controls piave-test-controls';
  const stick = document.createElement('div');
  stick.className = 'touch-stick';
  controls.append(stick);
  if (touchActive) document.body.append(controls);
  const stickBounds = vi.spyOn(stick, 'getBoundingClientRect').mockReturnValue(control);
  const draw = () => hud.update(buildWorldRenderState(state, 1), overlay);
  const cue = root.querySelector<HTMLElement>('.hud-waypoint')!;
  draw();
  expect(cue.matches('.is-visible.is-offscreen.is-label-suppressed')).toBe(true);
  const [placedX, placedY] = cue.style.transform.slice('translate3d('.length).split(',').map(Number.parseFloat);
  expect(placedX).toBeGreaterThan(x);
  expect(placedY).toBeLessThan(y);
  expect(Math.abs((placedY! - y) / (placedX! - x) - (height / 2 - y) / (width / 2 - x))).toBeLessThan(0.02);
  const silhouette = new DOMRect(placedX! - 12, placedY! - 12, 24, 24);
  expect(labelRectsOverlap(silhouette, alt, 4)).toBe(false);
  if (touchActive) expect(labelRectsOverlap(silhouette, control, 4)).toBe(false);
  panel.mockReturnValue(new DOMRect(300, 340, 55, 30));
  stickBounds.mockReturnValue(new DOMRect(30, 240, 100, 100));
  draw();
  expect(cue.matches('.is-visible.is-onscreen')).toBe(true);
  expect(cue.style.transform).toBe('translate3d(175px, 307px, 0)');
});
