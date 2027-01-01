// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { createPrologueCombatState } from '../src/mission/prologueCombat.ts';
import { createPrologueFlowState } from '../src/mission/prologueFlow.ts';
import { createSuffolkCombatState } from '../src/mission/suffolkCombat.ts';
import { SUFFOLK_CONFIG } from '../src/mission/suffolkConfig.ts';
import { createSuffolkFlowState } from '../src/mission/suffolkFlow.ts';
import { HudShell } from '../src/ui/hud.ts';
import {
  touchControlRects,
  touchTipRect,
  waypointLabelOverlapsTouchChrome,
} from '../src/ui/hudData.ts';
import { buildPrologueHudOverlay } from '../src/ui/prologueHud.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';
import { buildSuffolkHudOverlay, getSuffolkHint } from '../src/ui/suffolkHud.ts';

function makeCallbacks(): ScreenCallbacks {
  return {
    onContinue: vi.fn(),
    onNewGame: vi.fn(),
    onQuit: vi.fn(),
    onLaunch: vi.fn(),
    onBackToMenu: vi.fn(),
    onRetry: vi.fn(),
    onReorganize: vi.fn(),
    onFarewellBack: vi.fn(),
    onResume: vi.fn(),
    onRestartCheckpoint: vi.fn(),
    onToggleSound: vi.fn(),
    onToggleInvertPitch: vi.fn(),
    onPauseMenu: vi.fn(),
    onRewindCheckpoint: vi.fn(),
    onRestartMission: vi.fn(),
    onToggleInputMode: vi.fn(),
    onPlayBriefingAudio: vi.fn(),
    onStopBriefingAudio: vi.fn(),
    onRetryBriefingAudio: vi.fn(),
    onGetBriefingAudioTime: vi.fn(() => null),
    onBriefingSlideChime: vi.fn(),
    onFlashbackComplete: vi.fn(),
    onSuffolkContinue: vi.fn(),
  };
}

function makeRoot(): HTMLElement {
  const root = document.createElement('div');
  document.body.appendChild(root);
  return root;
}

async function loadCss(): Promise<{ screens: string; hud: string }> {
  const fs = (await import(/* @vite-ignore */ 'node:fs')) as { readFileSync(p: string, enc: string): string };
  const path = (await import(/* @vite-ignore */ 'node:path')) as { resolve(...parts: string[]): string };
  const screens = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/screens.css'), 'utf8');
  const hud = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/hud.css'), 'utf8');
  (window as unknown as { __cssCache?: Record<string, string> }).__cssCache = { 'screens.css': screens, 'hud.css': hud };
  return { screens, hud };
}

function rule(css: string, selector: string, from = 0): string {
  const idx = css.indexOf(`${selector} {`, from);
  expect(idx, selector).toBeGreaterThanOrEqual(0);
  return css.slice(idx, css.indexOf('}', idx));
}

it('shares Piave typography and separates scene captions from flight calls', async () => {
  const { screens, hud } = await loadCss();
  const captions = screens.slice(screens.indexOf('.cutscene-caption,'), screens.indexOf('#pause-radio p {'));
  for (const selector of ['.cutscene-caption', '.blast-caption', '.segunda-diary-caption', '.segunda-memory-caption',
    '.hud-radio', '.hud-spotter-subtitle']) expect(captions).toContain(selector);
  expect(rule(screens, '#pause-radio p')).toContain('font: 600 var(--caption-size)/1.35 sans-serif');
  expect(rule(screens, '.blast-caption')).toContain('bottom: var(--caption-bottom)');
  expect(rule(screens, '.cutscene-bottom', screens.indexOf('#pause-radio p'))).toContain('align-items: center');
  expect(hud).toMatch(/\.hud-radio,\s*\.hud-spotter-subtitle\s*\{[^}]*top: var\(--caption-top\)/);
  expect(rule(screens, '.segunda-memory-heading')).toContain('grid-column: 2');
  expect(rule(screens, '.segunda-memory:not([hidden])')).toContain('padding: var(--caption-top)');
  expect(rule(screens, '.briefing-cutscene.is-tactical-plate .cutscene-bottom')).toContain('left: auto');
  expect(rule(hud, '.hud-radio')).toContain('height: calc(2lh + 12px)');
  expect(hud).not.toMatch(/\.hud-radio\s*\{[^}]*(?:bottom:|font-size:)/);
  expect(screens).not.toMatch(/\.cutscene-caption\s*\{[^}]*(?:font[-:]|line-clamp)/);
});

it('keeps captions visible when the spotter closes and the flashback opens', async () => {
  const { screens, hud } = await loadCss();
  expect(rule(hud, '.hud-radio.is-visible')).not.toContain('transition: opacity');
  expect(rule(hud, '.hud-radio.is-visible.is-fading')).toContain('transition: opacity');
  expect(rule(screens, '.screen--flashback.is-visible')).toContain('animation: none');
});

describe('Wave 21 #1: briefing topbar/emblems layout & menu copy', () => {
  it('shows the neutral Air Force subtitle on the main menu', () => {
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks());
    const state = createInitialGameState();
    state.mission.screen = 'menu';
    screens.sync(state, null, false, null, null);
    const tagline = root.querySelector('.menu-tagline')!;
    expect(tagline.textContent).toBe('FORÇA AÉREA BRASILEIRA');
    expect(root.querySelector('[data-role="menu-emblem"]')!.getAttribute('src')).toContain(
      '/emblems/emblem_senta_a_pua.png',
    );
    root.remove();
  });

  it('keeps topbar emblems/eyebrow flexible and controls non-shrinking so SOM/PULAR never collide', async () => {
    const { screens: css } = await loadCss();
    expect(rule(css, '.cutscene-topbar')).toContain('min-width: 0');
    const eyebrow = rule(css, '.cutscene-eyebrow--emblems');
    expect(eyebrow).toContain('flex: 1 1 auto');
    expect(eyebrow).toContain('min-width: 0');
    expect(eyebrow).toContain('overflow: hidden');
    expect(rule(css, '.cutscene-eyebrow--emblems > span')).toContain('text-overflow: ellipsis');
    expect(rule(css, '.cutscene-dots')).toContain('flex: 0 0 auto');
    expect(rule(css, '.cutscene-controls')).toContain('flex: 0 0 auto');
    // 56x56 briefing-card emblem lives inside the card and the card eyebrow never runs under it.
    expect(rule(css, '.briefing-card-emblem')).toContain('width: 56px');
    expect(css).toContain('max-width: calc(100% - 68px)');

    for (const chapter of ['prologue', 'suffolk', 'piave'] as const) {
      const root = makeRoot();
      const screens = new AppScreens(root, makeCallbacks());
      const state = createInitialGameState();
      state.mission.screen = 'briefing';
      setChapter(state, chapter);
      screens.sync(state, null, false, null, null);
      const briefing = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
      const topbar = briefing.querySelector('.cutscene-topbar')!;
      const children = Array.from(topbar.children);
      expect(children[0]!.classList.contains('cutscene-eyebrow--emblems')).toBe(true);
      expect(children[1]!.classList.contains('cutscene-dots')).toBe(true);
      expect(children[2]!.classList.contains('cutscene-controls')).toBe(true);
      expect(children[0]!.querySelector('.cutscene-mini-emblem')!.getAttribute('src')).toContain(
        '/emblems/emblem_fab_roundel.png',
      );
      expect(children[0]!.querySelector('.cutscene-mini-flag')!.getAttribute('src')).toContain(
        '/emblems/flag_brazil_1944.png',
      );
      // Controls hold sound + skip and contain no emblem images.
      const controls = children[2]!;
      expect(controls.querySelector('[data-role="cutscene-sound"]')).not.toBeNull();
      expect(controls.querySelector('[data-action="cutscene-skip"]')).not.toBeNull();
      expect(controls.querySelectorAll('img')).toHaveLength(0);
      // 56x56 emblem is on the card only, never inside the topbar/controls.
      const cardEmblem = briefing.querySelector<HTMLImageElement>('[data-role="briefing-card"] .briefing-card-emblem')!;
      expect(cardEmblem.getAttribute('src')).toContain('/emblems/emblem_senta_a_pua.png');
      expect(topbar.querySelector('.briefing-card-emblem')).toBeNull();
      root.remove();
    }
  });
});

describe('Wave 21 #2: flashback badge + chapter label restack', () => {
  it('stacks the chapter label inside the top-left column below the badge (no absolute overlap)', async () => {
    const { screens: css } = await loadCss();
    expect(rule(css, '.screen--flashback .cutscene-topbar')).toContain('align-items: flex-start');
    const topLeft = rule(css, '.flashback-top-left');
    expect(topLeft).toContain('flex-direction: column');
    expect(topLeft).toContain('align-items: flex-start');
    const chapterRule = rule(css, '.flashback-chapter');
    expect(chapterRule).toContain('position: static');
    expect(chapterRule).not.toContain('position: absolute');
    expect(rule(css, '.campaign-frame .flashback-top-left')).toContain('max-width: none');
    expect(rule(css, '.campaign-frame .cutscene-topbar')).toContain('grid-row: 1');

    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks());
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.state = 'FLASHBACK_LIFE';
    setChapter(state, 'prologue');
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    const fb = root.querySelector<HTMLElement>('[data-screen="flashback"]')!;
    const topbar = fb.querySelector('.cutscene-topbar')!;
    const column = topbar.querySelector<HTMLElement>('.flashback-top-left')!;
    expect(column).not.toBeNull();
    expect(column.children[0]!.classList.contains('flashback-badge')).toBe(true);
    const chapterEl = column.querySelector<HTMLElement>('[data-role="fb-chapter"]')!;
    expect(column.children[1]).toBe(chapterEl);
    expect(chapterEl.textContent).toBe('A VIDA NUM INSTANTE · I');
    // Not a sibling of the topbar column anymore (old absolute placement removed).
    expect(fb.querySelectorAll('[data-role="fb-chapter"]')).toHaveLength(1);
    // Bottom subtitle container and caption remain in the safe bottom zone.
    expect(fb.querySelector('.cutscene-bottom [data-role="fb-caption"]')).not.toBeNull();
    expect(rule(css, '\n.cutscene-stamp')).toContain('bottom: var(--scene-strip)');
    expect(css).toContain('--scene-strip: calc(var(--caption-bottom) + 4.05 * var(--caption-size)');
    // Slide change updates the stacked chapter label.
    fb.querySelector<HTMLButtonElement>('[data-role="fb-next"]')!.click();
    expect(chapterEl.textContent).toBe('A VIDA NUM INSTANTE · II');
    root.remove();
  });
});

describe('Wave 21 #4/#5: clean objective rows & touch HUD stacking', () => {
  it('keeps Suffolk objective labels clean and moves control hints to the tip line', () => {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.touchAssist = false;
    const p = state.player;
    p.isOnGround = true;
    p.pos.x = SUFFOLK_CONFIG.takeoffSpawn.x;
    p.pos.y = SUFFOLK_CONFIG.takeoffSpawn.y;
    p.pos.z = SUFFOLK_CONFIG.takeoffSpawn.z;
    const combat = createSuffolkCombatState();
    const flow = createSuffolkFlowState();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 6000);
    camera.updateMatrixWorld();
    const overlay = buildSuffolkHudOverlay(state, combat, flow, camera, 1280, 720, 0, false, {
      mode: 'keyboard',
    });
    expect(overlay.primaryObjectives.map((o) => o.label)).toEqual([
      'Decolar da pista',
      'Passar pelos portões costeiros',
      'Destruir alvos na faixa de tiro',
      'Bomba no círculo quadriculado',
      'Portão de liberação',
      'Pousar e parar na pista',
    ]);
    expect(overlay.primaryObjectives[0]!.detail).toBe('');
    expect(overlay.primaryObjectives[1]!.detail).toBe('0/4');
    expect(overlay.primaryObjectives[2]!.detail).toBe('0/6 (mín. 3)');
    expect(overlay.primaryObjectives[3]!.detail).toBe('0/1');
    const root = document.createElement('div');
    const hud = new HudShell(root);
    hud.update(buildWorldRenderState(state, 1), { ...overlay, tip: overlay.lesson ?? null });
    expect(root.querySelector('.hud-tip.is-visible')?.textContent).toBe(getSuffolkHint('TAKEOFF', 'keyboard'));
    for (const row of overlay.primaryObjectives) {
      expect(row.label).not.toContain('Shift/F');
      expect(row.detail).not.toContain('Shift/F');
    }
  });

  it('shows the Suffolk bomb sight only during DIVE_BOMB and moves the touch waypoint label clear of the tip', async () => {
    const { hud: css } = await loadCss();
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.touchAssist = true;
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.altitudeAgl = 120;
    p.speed = 58;
    p.throttle = 0.82;
    const combat = createSuffolkCombatState();
    const flow = createSuffolkFlowState();
    flow.phase = 'WAYPOINTS';
    flow.nextRingIndex = 0;
    const ring = SUFFOLK_CONFIG.navRings[0]!;
    p.pos.x = 0;
    p.pos.y = 120;
    p.pos.z = 760;
    p.prevPos.x = 0;
    p.prevPos.y = 120;
    p.prevPos.z = 760;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = -58;

    // Ring dead ahead slightly below the horizon -> marker lands at bottom centre over the tip pill.
    const lowCam = new THREE.PerspectiveCamera(60, 844 / 390, 0.1, 6000);
    lowCam.position.set(0, 120, 760);
    lowCam.lookAt(0, 120 + 0.31 * 180, ring.z);
    lowCam.updateMatrixWorld();
    const lowOverlay = buildSuffolkHudOverlay(state, combat, flow, lowCam, 844, 390, 0, false, {
      mode: 'touch',
    });
    expect(lowOverlay.bombSight).toBeNull();
    expect(lowOverlay.waypoint).not.toBeNull();
    expect(lowOverlay.waypoint!.label).toBe('PORTÃO 1');
    expect(lowOverlay.waypoint!.y).toBeGreaterThan(280);
    expect(lowOverlay.waypoint!.y).toBeLessThan(320);

    // Ring centred in the viewport -> label is above the tip pill and stays visible.
    const centerCam = new THREE.PerspectiveCamera(60, 844 / 390, 0.1, 6000);
    centerCam.position.set(0, 120, 760);
    centerCam.lookAt(0, 120, ring.z);
    centerCam.updateMatrixWorld();
    const centerOverlay = buildSuffolkHudOverlay(state, combat, flow, centerCam, 844, 390, 0, false, {
      mode: 'touch',
    });
    expect(centerOverlay.waypoint!.labelHidden).toBe(false);
    expect(centerOverlay.waypoint!.label).toBe('PORTÃO 1');

    const root = makeRoot();
    const hud = new HudShell(root);
    const style = document.createElement('style');
    style.textContent = css;
    root.appendChild(style);
    const waypoint = root.querySelector<HTMLElement>('.hud-waypoint')!;
    const label = root.querySelector<HTMLElement>('.hud-waypoint-label')!;
    const tip = root.querySelector<HTMLElement>('.hud-tip')!;
    const viewportWidth = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(844);
    const viewportHeight = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(390);
    document.body.classList.add('is-touch');
    try {
      // Happy DOM has no layout. Model the box sizes and read the actual HUD positioning styles.
      const baseTop = Number.parseFloat(getComputedStyle(label).top);
      const tipBox = new DOMRect((844 - 280) / 2, 390 - 54 - 24, 280, 24);
      const labelBox = (top: number) => {
        const [x, y] = waypoint.style.transform.match(/-?[\d.]+(?=px)/g)!.map(Number);
        return new DOMRect(x! - 62, y! + top, 124, 14);
      };
      vi.spyOn(tip, 'getBoundingClientRect').mockReturnValue(tipBox);
      vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() => {
        const top = getComputedStyle(label).top.match(/-?[\d.]+(?=px)/g)!.map(Number);
        return labelBox(top.reduce((sum, value) => sum + value, 0));
      });

      const render = buildWorldRenderState(state, 1);
      hud.update(render, { ...lowOverlay, tip: lowOverlay.lesson ?? null });
      expect(tip.classList.contains('is-visible')).toBe(true);
      expect(tip.textContent).toBe(getSuffolkHint('WAYPOINTS', 'touch'));
      expect(waypoint.classList.contains('is-visible')).toBe(true);
      expect(waypoint.classList.contains('is-label-suppressed')).toBe(false);
      expect(label.classList.contains('is-under-chrome')).toBe(false);
      expect(label.textContent).toMatch(/^PORTÃO 1 · /);
      const defaultLabel = labelBox(baseTop);
      expect(defaultLabel.left).toBeGreaterThan(tipBox.left);
      expect(defaultLabel.right).toBeLessThan(tipBox.right);
      expect(defaultLabel.top).toBeLessThan(tipBox.bottom);
      expect(defaultLabel.bottom).toBeGreaterThan(tipBox.top);
      const movedLabel = label.getBoundingClientRect();
      expect(movedLabel.bottom).toBeLessThanOrEqual(tip.getBoundingClientRect().top - 4);
      expect(movedLabel.top).toBeGreaterThanOrEqual(4);
      expect(movedLabel.left).toBe(defaultLabel.left);

      hud.update(render, { ...centerOverlay, tip: centerOverlay.lesson ?? null });
      expect(label.getBoundingClientRect().top).toBe(labelBox(baseTop).top);
      expect(label.classList.contains('is-under-chrome')).toBe(false);
    } finally {
      document.body.classList.remove('is-touch');
      viewportWidth.mockRestore();
      viewportHeight.mockRestore();
      root.remove();
    }

    // Desktop/large viewport (touchAssist off) never suppresses the waypoint label.
    state.mission.touchAssist = false;
    const desktopOverlay = buildSuffolkHudOverlay(state, combat, flow, lowCam, 1280, 720, 0, false, {
      mode: 'keyboard',
    });
    expect(desktopOverlay.waypoint!.labelHidden).toBeUndefined();
    expect(desktopOverlay.bombSight).toBeNull();
    state.mission.touchAssist = true;

    // DIVE_BOMB: bomb sight returns; GUNNERY and CLEARANCE stay clean.
    flow.phase = 'DIVE_BOMB';
    flow.nextRingIndex = 4;
    const dive = buildSuffolkHudOverlay(state, combat, flow, centerCam, 844, 390, 0, false, {
      mode: 'touch',
    });
    expect(dive.bombSight).not.toBeNull();
    expect(dive.waypoint?.onScreen).toBe(false);
    expect(dive.waypoint?.angleRad).toBeTypeOf('number');
    for (const phase of ['GUNNERY', 'CLEARANCE'] as const) {
      flow.phase = phase;
      expect(
        buildSuffolkHudOverlay(state, combat, flow, centerCam, 844, 390, 0, false, { mode: 'touch' }).bombSight,
      ).toBeNull();
    }
  });

  it('measures the touch tip + control zones and the HUD CSS stacking fixes', async () => {
    const { hud } = await loadCss();
    const tip = touchTipRect(844, 390);
    expect(tip.left).toBe(422 - 148);
    expect(tip.right).toBe(422 + 148);
    expect(tip.bottom).toBe(390 - 52);
    expect(tip.top).toBe(390 - 52 - 28);
    // Label at bottom centre overlaps the tip zone; label near the top does not.
    expect(
      waypointLabelOverlapsTouchChrome(
        { x: 422, y: 300, label: 'PORTÃO 1', distanceM: 810 },
        844,
        390,
        true,
      ),
    ).toBe(true);
    expect(
      waypointLabelOverlapsTouchChrome(
        { x: 422, y: 300, label: 'PORTÃO 1', distanceM: 810 },
        844,
        390,
        false,
      ),
    ).toBe(false);
    expect(
      waypointLabelOverlapsTouchChrome(
        { x: 422, y: 180, label: 'PORTÃO 1', distanceM: 810 },
        844,
        390,
        true,
      ),
    ).toBe(false);
    // Waypoint near the throttle cluster is suppressed too.
    const cluster = touchControlRects(844, 390)[1]!;
    expect(cluster.left).toBeGreaterThan(600);
    expect(
      waypointLabelOverlapsTouchChrome(
        { x: 700, y: 280, label: 'PORTÃO 1', distanceM: 810 },
        844,
        390,
        true,
      ),
    ).toBe(true);

    // CSS: suppressed waypoint label hidden; mobile bombsight label sits above the marker.
    expect(rule(hud, '.hud-waypoint.is-label-suppressed .hud-waypoint-label')).toContain('display: none');
    const touchBomb = rule(hud, 'body.is-touch .hud-bombsight-label');
    expect(touchBomb).toContain('bottom: 16px');
    expect(touchBomb).toContain('top: auto');
    // Objective grid columns shrink cleanly and details right-align without overlap.
    const objRule = rule(hud, '.hud-objective');
    expect(objRule).toContain('minmax(0, 1fr)');
    expect(rule(hud, '.hud-objective-label')).toContain('min-width: 0');
    const detailRule = rule(hud, '.hud-objective-detail');
    expect(detailRule).toContain('justify-self: end');
    expect(detailRule).toContain('max-width: 150px');
    expect(detailRule).toContain('text-overflow: ellipsis');
    // Banner legibility while entering: faster, brighter fade instead of near-invisible grey.
    const bannerRule = rule(hud, '.hud-banner');
    expect(bannerRule).toContain('transition: opacity 0.12s ease');
    expect(bannerRule).toContain('rgba(18, 22, 26, 0.84)');
    expect(rule(hud, '.hud-banner-text')).toContain('color: #f6f0e0');
    const bannerAnim = rule(hud, '.hud-banner.is-visible.is-animating');
    expect(bannerAnim).toContain('0.16s');
    const keyframesIdx = hud.indexOf('@keyframes hud-banner-in');
    const keyframes = hud.slice(keyframesIdx, hud.indexOf('}', hud.indexOf('to {', keyframesIdx)) + 1);
    expect(keyframes).toContain('opacity: 0.72');
  });

  it('renders the suppressed waypoint class in HudShell and clean Prologue HUD rows', () => {
    const root = makeRoot();
    const hud = new HudShell(root, {});
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.state = 'PROLOGUE_APPROACH';
    state.mission.stateLabel = 'Aproximação';
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.pos.x = 0;
    p.pos.y = 210;
    p.pos.z = 220;
    p.prevPos.x = 0;
    p.prevPos.y = 210;
    p.prevPos.z = 220;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 180;
    p.rotationDeg.z = 0;
    p.speed = 62;
    p.throttle = 0.82;
    p.velocity.z = 62;
    p.velocity.y = 0;
    p.velocity.x = 0;
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    camera.position.set(0, 215, 200);
    camera.lookAt(0, 150, 900);
    camera.updateMatrixWorld();
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    expect(overlay.primaryObjectives[0]!.label).toBe('Siga a estrada até o pátio');
    expect(overlay.primaryObjectives[0]!.detail).toBe('');
    expect(overlay.primaryObjectives[3]!.label).toBe('Depósito do meio');
    expect(overlay.primaryObjectives[3]!.detail).toBe('0/1');
    // APPROACH shows the waypoint only (no ghost bomb sight).
    expect(overlay.bombSight).toBeNull();
    expect(overlay.waypoint?.label).toBe('SUZZARA');
    expect(overlay.waypoint?.labelHidden).toBeUndefined();
    hud.update(buildWorldRenderState(state, 1), overlay);
    const wpEl = root.querySelector<HTMLElement>('.hud-waypoint')!;
    expect(wpEl.classList.contains('is-visible')).toBe(true);
    expect(wpEl.classList.contains('is-label-suppressed')).toBe(false);

    // Suppressed state from the overlay maps to the HUD class that hides the label.
    hud.update(buildWorldRenderState(state, 1), {
      ...overlay,
      waypoint: { ...overlay.waypoint!, labelHidden: true },
    });
    expect(wpEl.classList.contains('is-label-suppressed')).toBe(true);
    expect(root.querySelector('.hud-waypoint-label')!.textContent).toBe('SUZZARA · 680 m');

    flow.phase = 'HANGAR_ATTACK';
    state.mission.state = 'PROLOGUE_HANGAR_ATTACK';
    state.mission.stateLabel = 'Ataque ao Depósito';
    combat.hangar.destroyed = true;
    const doneOverlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    expect(doneOverlay.primaryObjectives[3]!.done).toBe(true);
    expect(doneOverlay.primaryObjectives[3]!.detail).toBe('1/1');
    root.remove();
  });
});
