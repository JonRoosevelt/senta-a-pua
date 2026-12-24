// @vitest-environment happy-dom
import * as THREE from 'three';
import { HudShell } from '../src/ui/hud.ts';
import { buildSuffolkHudOverlay } from '../src/ui/suffolkHud.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { BOMB_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { installSuffolkGym } from '../src/debug/suffolkGym.ts';
import { getMissionDefById } from '../src/mission/catalog.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SUFFOLK_CONFIG as cfg } from '../src/mission/suffolkConfig.ts';
import { MemoryStorage } from '../src/save/storage.ts';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const prior = getMissionDefById('prologue')!.objectives.length;

function open(entry: string) {
  const storage = new MemoryStorage();
  storage.setItem(WORLD_CONFIG.storageKey, 'campaign');
  storage.setItem(WORLD_CONFIG.storageKey + '.chapters', 'suffolk');
  vi.stubGlobal('localStorage', storage);
  const session = createMissionSession(createInitialGameState(), { storage: new MemoryStorage() });
  session.bootToMenu();
  const gym = installSuffolkGym(session, { onLaunch: () => session.launchMission() }, vi.fn());
  const menu = document.querySelector<HTMLDialogElement>('#suffolk-gym')!;
  const tools = document.querySelector<HTMLDetailsElement>('#suffolk-tools')!;
  const select = (name: string) => menu.querySelector<HTMLButtonElement>(`[data-entry="${name}"]`)!.click();
  expect(gym.choosing()).toBe(true);
  select(entry);
  tools.open = true;
  expect(gym.choosing()).toBe(false);
  expect(tools.querySelector('a')!.getAttribute('href')).toBe('/?gym=lab');
  return { session, gym, tools, menu, select, storage };
}

it('opens Suffolk orders before the runway and keeps the first save in memory', () => {
  const { session } = open('orders');
  expect(session.isSuffolkChapter()).toBe(true);
  expect(session.state.mission.screen).toBe('briefing');
  expect(session.save.saveFileExists()).toBe(false);
  session.launchMission();
  expect(session.state.player.isOnGround).toBe(true);
  expect(session.save.loadSave()?.campaign.score).toBe(prior);
});

it.each([
  ['takeoff', 'TAKEOFF', 0], ['gates', 'WAYPOINTS', 1], ['boards', 'GUNNERY', 2],
  ['dive', 'DIVE_BOMB', 3], ['exit', 'CLEARANCE', 4], ['final', 'FINAL', 5],
  ['around', 'FINAL', 5], ['stop', 'FINAL', 5],
] as const)('restores %s with matching objectives, score and stores', (entry, phase, count) => {
  const { session, tools } = open(entry);
  const { combat, flow } = session.suffolk;
  expect(flow.phase).toBe(phase);
  expect(session.state.mission.score).toBe(prior + count);
  expect(session.state.mission.objectives.completed).toHaveLength(count);
  expect(session.save.loadSave()?.progress?.phase).toBe('SUFFOLK_' + phase);
  expect(flow.nextRingIndex).toBe(count >= 2 ? cfg.ringsRequired : 0);
  expect(combat.panels.filter(p => p.destroyed)).toHaveLength(count >= 3 ? cfg.gunneryRequired : 0);
  expect(combat.bombsRemaining).toBe(BOMB_CONFIG.count - Number(count >= 4));
  if (count >= 4) expect(tools.textContent).toContain('Impacto simulado');
  if (entry === 'around') expect(flow.landing.phase).toBe('go_around');
});

it('withholds low-hit credit until recovery and clears the simulated hit on retry', () => {
  const { session, tools } = open('low');
  const { combat, flow } = session.suffolk;
  expect(tools.textContent).toContain('Impacto simulado');
  expect(flow.bombDrop?.recovered).toBe(false);
  expect(combat.stats.bombsDropped).toBe(1);
  expect(session.state.mission.score).toBe(prior + 3);
  session.pause();
  session.restartCheckpointFromPause();
  expect(flow.bombDrop).toBeNull();
  expect(combat.lastBullseyeImpact).toBeNull();
  expect(combat.bombsRemaining).toBe(BOMB_CONFIG.count);
  expect(combat.bombs.items.some(b => b.active)).toBe(false);
});

it('credits the simulated hit once after climbing', () => {
  const { session } = open('low');
  session.state.player.pos.y = cfg.diveRecoverMinAltitudeAgl + 10;
  session.step(FIXED_DT, createFlightInput());
  session.step(FIXED_DT, createFlightInput());
  expect(session.suffolk.phase).toBe('CLEARANCE');
  expect(session.state.mission.score).toBe(prior + 4);
});

it('waits for a full stop, keeps unlocks private and returns to a fresh range', () => {
  const { session, gym, menu, select, storage } = open('stop');
  expect(session.suffolk.flow.landing.phase).toBe('rollout');
  expect(session.getSuffolkDebrief()).toBeNull();
  expect(session.state.player.speed).toBeGreaterThan(0);
  for (let t = 0; t < 20 && !session.getSuffolkDebrief(); t += FIXED_DT) session.step(FIXED_DT, createFlightInput());
  expect(session.state.player.speed).toBe(0);
  expect(session.getSuffolkDebrief()).toMatchObject({ score: prior + 5, bombQualified: true, bombDistanceM: null });
  expect(session.save.getUnlockedChapters()).toContain('piave');
  session.returnToMenu();
  expect(gym.choosing()).toBe(true);
  expect(menu.textContent).toContain('Parado na pista');
  select('boards');
  expect(session.suffolk.panelsDestroyed).toBe(0);
  expect(session.suffolk.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
  expect(storage.dump()).toEqual({ [WORLD_CONFIG.storageKey]: 'campaign', [WORLD_CONFIG.storageKey + '.chapters']: 'suffolk' });
});

it.each([
  [640, 320, 223, 264, 194, 35, 287.5],
  [844, 390, 226, 346, 392, 23, 362.5],
] as const)('keeps Dive guidance clear of instruments at %ix%i on entry and retry',
  (width, height, left, top, stripWidth, stripHeight, impactY) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    const { session } = open('dive');
    const { state, suffolk } = session;
    const root = document.createElement('div');
    document.body.append(root);
    document.body.classList.add('is-touch', 'touch-active');
    try {
      const hud = new HudShell(root);
      const camera = new THREE.PerspectiveCamera(50, width / height);
      const x = width / 2;
      const ring = root.querySelector('.hud-bombsight-ring')!;
      const marker = root.querySelector('.hud-waypoint')!;
      const bounds = vi.spyOn(ring, 'getBoundingClientRect');
      vi.spyOn(root.querySelector('.hud-flight')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(left, top, stripWidth, stripHeight));
      vi.spyOn(root.querySelector('.hud-bombsight-label')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(73, 96, 161, 14));
      const tip = () => root.querySelector('.hud-tip.is-visible')?.textContent;
      for (const retry of [false, true]) {
        if (retry) {
          session.pause();
          session.restartCheckpointFromPause();
        }
        state.mission.touchAssist = true;
        camera.position.copy(state.player.pos);
        camera.lookAt(cfg.bullseye.x, state.player.pos.y, cfg.bullseye.z);
        const overlay = buildSuffolkHudOverlay(state, suffolk.combat, suffolk.flow, camera,
          width, height, 0, false, { mode: 'touch' });
        expect(overlay.waypoint?.onScreen).toBe(false);
        const sight = overlay.bombSight!;
        const draw = (y: number) => {
          Object.assign(sight, { x, y, onScreen: true });
          bounds.mockReturnValue(new DOMRect(x - 11, y - 11, 22, 22));
          hud.update(buildWorldRenderState(state, 1), overlay);
          expect(root.querySelector<HTMLElement>('.hud-bombsight')!.style.transform)
            .toBe(`translate3d(${x}px, ${y}px, 0)`);
        };
        sight.onTarget = false;
        overlay.tip = retry ? null : overlay.lesson!;
        draw(impactY);
        expect(marker.matches('.is-visible.is-offscreen.is-label-suppressed')).toBe(true);
        expect(ring.classList.contains('is-under-chrome')).toBe(true);
        expect(tip()).toBe('Alinhe com o círculo');
        overlay.tip = overlay.lesson!;
        draw(height / 2);
        expect(ring.classList.contains('is-under-chrome')).toBe(false);
        expect(tip()).toBe('Ponha o losango no círculo');
        sight.onTarget = true;
        draw(impactY);
        expect(tip()).toBe('CÍRCULO · TOQUE BOMBA');
        draw(height / 2);
        expect(tip()).toBeUndefined();
        expect(root.querySelector('.hud-bombsight-label:not(.is-under-chrome)')?.textContent)
          .toBe('CÍRCULO · TOQUE BOMBA');
      }
    } finally {
      document.body.classList.remove('is-touch', 'touch-active');
    }
  });
