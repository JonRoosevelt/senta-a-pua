// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { CAMPAIGN_ORDER } from '../src/mission/catalog.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { isPrivatePreviewHost, previewHosts, STAGING_HOST } from '../src/mission/previewMissions.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { stateIndex } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import type { SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { playHistoricalIntro } from '../src/ui/historicalIntro.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

function legacyPiave(missionIndex: number): SaveSnapshotV1 {
  return {
    version: 1,
    mission_id: 'piave',
    checkpoint_id: 'target_run',
    state: stateIndex('TARGET_RUN'),
    player: { position: [80, 100, 1600], rotation: [0, 180, 0], speed: 60, health: 100 },
    objectives: { progress: { pillar_1: 1 }, completed: ['pillar_1'] },
    campaign: { mission_index: missionIndex, pilot_index: 2, dead_pilots: ['A', 'B'], score: 9 },
    deaths_at_checkpoint: 1,
    flags: {},
    saved_at: 1700000000,
  };
}

function mountMenu(session: MissionSession, onStart?: () => void) {
  const root = document.createElement('div');
  document.body.append(root);
  const callbacks: ScreenCallbacks = {
    onStart,
    getSelectableChapters: () => session.getSelectableChapters(),
    onSelectChapter: vi.fn((chapter) => { session.startChapterReplay(chapter); }),
    onContinue: () => { session.continueFromMenu(); },
    onNewGame: () => session.newCampaign(),
    onLaunch: () => session.launchMission(),
    onBackToMenu: () => session.returnToMenu(),
    onFlashbackComplete: () => { session.completePrologueFlashback(); },
    onQuit: vi.fn(),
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
  };
  const screens = new AppScreens(root, callbacks);
  const render = () => screens.sync(session.state, null, false, null, null, {
    replay: session.isReplay,
    piaveBriefing: session.piaveBriefing,
    flashbackActive: session.isFlashbackActive(),
  });
  const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => {
    button(selector).click();
    render();
  };
  render();
  return { root, callbacks, button, click, render, screens };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  document.body.replaceChildren();
});

describe('mission selection', () => {
  it('plays the historical film only after accepting replacement and hands off once', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    storage.setItem(save.key, JSON.stringify(legacyPiave(0)));
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.bootToMenu();
    const ui = mountMenu(session);
    const before = storage.dump();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const done = vi.fn(ui.render);
    let intro!: ReturnType<typeof playHistoricalIntro>;
    ui.callbacks.onNewGame = vi.fn(source => {
      expect(source).toBe('menu');
      session.newCampaign();
      intro = playHistoricalIntro('/briefing/historical-intro.mp4', true, () => false, done);
    });
    ui.click('[data-action="start"]');
    ui.click('[data-action="new-game"]');
    ui.click('[data-action="confirm-cancel"]');
    expect(storage.dump()).toEqual(before);
    expect(ui.callbacks.onNewGame).not.toHaveBeenCalled();
    ui.click('[data-action="new-game"]');
    ui.button('[data-action="confirm-accept"]').click();
    expect(ui.callbacks.onNewGame).toHaveBeenCalledOnce();
    expect(save.hasSave()).toBe(false);
    const dialog = document.querySelector('dialog.historical-intro')!;
    const video = dialog.querySelector('video')!;
    expect(video.muted).toBe(true);
    dialog.querySelector<HTMLButtonElement>('[data-action="toggle-sound"]')!.click();
    expect(video.muted).toBe(false);
    intro.togglePause();
    intro.suspend(true);
    intro.suspend(false);
    expect(play).toHaveBeenCalledOnce();
    intro.togglePause();
    expect(play).toHaveBeenCalledTimes(2);
    const caption = dialog.querySelector('.cutscene-caption')!;
    for (const [time, text] of [[21.42, 'A bordo dos seus P-47,'], [23.5, ''], [33.23, 'Senta a Pua!'], [34.155, '']] as const) {
      Object.defineProperty(video, 'currentTime', { configurable: true, value: time });
      intro.tick(performance.now());
      expect(caption.textContent).toBe(text);
    }
    dialog.querySelector<HTMLButtonElement>('[data-action="intro-skip"]')!.click();
    video.dispatchEvent(new Event('ended'));
    expect(done).toHaveBeenCalledOnce();
    expect(dialog.isConnected).toBe(false);
    expect(getChapter(session.state)).toBe('prologue');
    expect(ui.root.querySelector('.campaign-video')?.getAttribute('src')).toContain('suzzara/formation.mp4');
  });

  it('retries blocked playback muted and exits if the retry fails', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Gesture required', 'NotAllowedError'))
      .mockRejectedValueOnce(new Error('Unavailable'));
    const done = vi.fn();
    playHistoricalIntro('/briefing/historical-intro.mp4', false, () => true, done);
    const video = document.querySelector('dialog video') as HTMLVideoElement;
    await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(play).toHaveBeenCalledTimes(2);
    expect(video.muted).toBe(true);
  });

  it.each(['ended', 'error', 'stall', 'Escape'])('clears the historical film once on %s', reason => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const done = vi.fn();
    const intro = playHistoricalIntro('/briefing/historical-intro.mp4', false, () => true, done);
    const video = document.querySelector('dialog video')!;
    if (reason === 'stall') intro.tick(performance.now() + 11000);
    else if (reason === 'Escape') intro.key(new KeyboardEvent('keydown', { key: reason }));
    else video.dispatchEvent(new Event(reason));
    expect(done).toHaveBeenCalledOnce();
    expect(video.isConnected).toBe(false);
    intro.finish();
    expect(done).toHaveBeenCalledOnce();
  });

  it.each([false, true])('opens once and focuses the first available action with save=%s', saved => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    if (saved) storage.setItem(save.key, JSON.stringify(legacyPiave(0)));
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.bootToMenu();
    const before = storage.dump();
    const start = vi.fn();
    const ui = mountMenu(session, start);
    expect(document.activeElement).toBe(ui.button('[data-action="start"]'));
    expect(ui.button('.menu-card').hidden).toBe(true);
    if (saved) ui.screens.handleGamepadConfirm();
    else ui.click('[data-action="start"]');
    expect(start).toHaveBeenCalledOnce();
    expect(storage.dump()).toEqual(before);
    const action = saved ? '[data-action="continue"]' : '[data-action="new-game"]';
    expect(document.activeElement).toBe(ui.button(action));
    ui.click(action);
    expect(getChapter(session.state)).toBe(saved ? 'piave' : 'prologue');
    expect(session.state.mission.screen).toBe('briefing');
    session.returnToMenu();
    ui.render();
    expect(ui.button('.menu-card').hidden).toBe(false);
    expect(ui.screens.isOpening()).toBe(false);
  });

  it('keeps locked chapter metadata out of the picker and returns focus on Escape', () => {
    const session = createMissionSession(createInitialGameState());
    session.bootToMenu();
    const ui = mountMenu(session);
    const open = '[data-action="open-missions"]';
    ui.click(open);
    const picker = ui.root.querySelector<HTMLElement>('[data-screen="missions"]')!;
    expect(picker.hidden).toBe(false);
    expect(document.activeElement).toBe(ui.button('[data-chapter="prologue"]'));
    expect(picker.querySelectorAll('[data-action="select-chapter"]')).toHaveLength(1);
    expect(picker.querySelectorAll('.mission-entry-locked')).toHaveLength(3);
    expect(picker.innerHTML).not.toMatch(/Suffolk|Piave|Segunda Passagem|Long Island|Vêneto|Pisa|<img/i);
    expect(picker.querySelector('p')?.textContent).toContain('Novo Jogo ou Continuar');
    expect(picker.querySelector('[data-role="mission-unlock-hint"]')?.textContent).toContain('última missão liberada');
    const prologue = ui.button('[data-chapter="prologue"]');
    prologue.dataset.chapter = 'piave';
    prologue.click();
    expect(ui.callbacks.onSelectChapter).not.toHaveBeenCalled();
    expect(session.startChapterReplay('piave')).toBe(false);

    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(picker.hidden).toBe(true);
    expect(document.activeElement).toBe(ui.button(open));
    ui.click('[data-action="new-game"]');
    expect(getChapter(session.state)).toBe('prologue');
    expect(session.state.mission.campaignStarted).toBe(true);
  });

  it.each([
    ['prologue', 'prologue_approach', 'PRÓLOGO · ROBERTO PESSOA RAMOS'],
    ['suffolk', 'suffolk_takeoff', 'TREINAMENTO · SUFFOLK FIELD'],
    ['piave', 'takeoff', 'PONTE DO PIAVE · MISSÃO FICTÍCIA'],
    ['segunda', 'segunda_takeoff', 'MISSÃO 02 · A SEGUNDA PASSAGEM'],
  ] as const)('opens %s briefing and starts at %s on a clean Preview', async (chapter, checkpoint, story) => {
    vi.stubEnv('BASE_URL', './');
    const base = document.createElement('base');
    base.href = 'https://example.test/game/';
    document.body.append(base);
    const storage = new MemoryStorage();
    const session = createMissionSession(createInitialGameState(), { storage, previewMissions: true });
    session.bootToMenu();
    const ui = mountMenu(session);
    ui.click('[data-action="open-missions"]');
    expect(ui.root.querySelectorAll('[data-action="select-chapter"]')).toHaveLength(CAMPAIGN_ORDER.length);
    ui.click(`[data-chapter="${chapter}"]`);
    expect(getChapter(session.state)).toBe(chapter);
    expect(session.state.mission.screen).toBe('briefing');
    expect(ui.root.querySelector('[data-role="cutscene-eyebrow"]')?.textContent).toBe(story);
    const art = { prologue: 'ritorno', suffolk: 'suffolk', piave: 'piave', segunda: 'ostiglia' };
    const briefing = ui.button('[data-screen="briefing"]');
    const expectedArt = `url("https://example.test/game/opening/${art[chapter]}.webp")`;
    expect(briefing.style.getPropertyValue('--chapter-art')).toBe(expectedArt);
    if (chapter === 'piave') {
      expect(ui.screens.piave.scene).toBe(0);
      expect(ui.root.querySelector('[data-frame="print"], [data-frame="inah"]')).toBeNull();
      ui.button('[data-frame="room"]').dispatchEvent(new Event('load'));
      await Promise.resolve();
      ui.screens.tickBriefing(0);
      expect(ui.button('[data-role="briefing-cutscene"]').dataset.picture).toBe('room');
    } else {
      expect(ui.button('.chapter-loading').hidden).toBe(false);
      ui.button('.cutscene-plate.is-active').dispatchEvent(new Event(chapter === 'suffolk' ? 'error' : 'load'));
      await Promise.resolve();
    }
    expect(ui.button('.chapter-loading').hidden).toBe(true);
    ui.click('[data-action="cutscene-skip"]');
    if (chapter === 'segunda') ui.click('[data-action="cutscene-skip"]');
    expect(briefing.style.getPropertyValue('--chapter-art')).toBe(expectedArt);
    ui.click('[data-role="briefing-card"]:not([hidden]) [data-action="launch"]');
    expect(session.state.mission.screen).toBe('mission');
    expect(session.state.mission.checkpointId).toBe(checkpoint);
    expect(storage.dump()).toEqual({});
  });

  it.each([undefined, 'suffolk', 'invalid'])(
    'keeps Preview status and picker read-only with a legacy save and unlock %s',
    (unlock) => {
      const storage = new MemoryStorage();
      const save = new SaveManager(storage);
      storage.setItem(save.key, JSON.stringify(legacyPiave(0)));
      if (unlock !== undefined) storage.setItem(`${save.key}.chapters`, unlock);
      const before = storage.dump();

      const session = createMissionSession(createInitialGameState(), { saveManager: save, previewMissions: true });
      session.bootToMenu();
      expect(session.state.save).toMatchObject({ status: 'valid', continueVisible: true });
      expect(storage.dump()).toEqual(before);
      const ui = mountMenu(session);
      ui.click('[data-action="open-missions"]');
      expect(ui.root.querySelectorAll('[data-action="select-chapter"]')).toHaveLength(CAMPAIGN_ORDER.length);
      expect(storage.dump()).toEqual(before);
      ui.click('[data-chapter="piave"]');
      expect(session.isReplay).toBe(true);
      session.returnToMenu();
      expect(storage.dump()).toEqual(before);

      const production = createMissionSession(createInitialGameState(), { saveManager: save });
      production.bootToMenu();
      expect(storage.getItem(`${save.key}.chapters`)).toBe('piave');
    },
  );

  it('retains a completed legacy Piave unlock across New Game and reload', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    const active = legacyPiave(0);
    storage.setItem(save.key, JSON.stringify({ ...active, state: 999 }));
    expect(save.getUnlockedChapters()).toEqual(['prologue']);
    storage.setItem(save.key, JSON.stringify(active));
    expect(save.getUnlockedChapters()).toEqual(['prologue', 'suffolk', 'piave']);
    const complete = legacyPiave(1);
    storage.setItem(save.key, JSON.stringify(complete));

    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.bootToMenu();
    expect(session.getSelectableChapters()).toEqual(CAMPAIGN_ORDER);
    const ui = mountMenu(session);
    ui.click('[data-action="continue"]');
    expect(getChapter(session.state)).toBe('segunda');
    expect(session.state.mission).toMatchObject({ pilotIndex: 2, score: 9, campaignStarted: true });
    session.returnToMenu();
    session.newCampaign();
    expect(new SaveManager(storage).getUnlockedChapters()).toEqual(CAMPAIGN_ORDER);
    expect(save.loadSave()).toBeNull();
  });

  it('keeps campaign checkpoint and pilot stats through replay death, restart and Continue', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    const legacy = legacyPiave(0);
    storage.setItem(save.key, JSON.stringify(legacy));
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.bootToMenu();
    expect(session.continueFromMenu()).toBe(true);
    session.launchMission();
    session.returnToMenu();
    const original = storage.dump();

    expect(session.startChapterReplay('piave')).toBe(true);
    session.launchMission();
    expect(session.state.mission).toMatchObject({ checkpointId: 'takeoff', pilotIndex: 0, score: 0 });
    expect(session.jumpToCheckpoint('navigate')).toBe(true);
    session.killPlayer();
    const idle = createFlightInput();
    for (let frame = 0; frame < 300 && session.state.player.isDead; frame += 1) {
      session.step(FIXED_DT, idle);
    }
    expect(session.state.player.isDead).toBe(false);
    expect(session.state.mission.checkpointId).toBe('takeoff');
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(storage.dump()).toEqual(original);

    session.returnToMenu();
    expect(session.state.mission).toMatchObject({ checkpointId: 'target_run', pilotIndex: 2, score: 9 });
    expect(session.continueFromMenu()).toBe(true);
    session.launchMission();
    expect(session.state.mission).toMatchObject({
      checkpointId: 'target_run', pilotIndex: 2, deadPilots: ['A', 'B'], score: 9, deathsAtCheckpoint: 1,
    });
    expect(save.loadSave()).toEqual(legacy);
  });

  it.each([
    { entry: 'fresh production', previewMissions: false, hasPiaveSave: false, unlocksTraining: true },
    { entry: 'protected Preview', previewMissions: true, hasPiaveSave: false, unlocksTraining: false },
    { entry: 'earlier production replay', previewMissions: false, hasPiaveSave: true, unlocksTraining: false },
  ])('handles Suzzara completion from Missões on $entry', ({ previewMissions, hasPiaveSave, unlocksTraining }) => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    if (hasPiaveSave) storage.setItem(save.key, JSON.stringify(legacyPiave(0)));
    const session = createMissionSession(createInitialGameState(), { storage, previewMissions });
    session.bootToMenu();
    const original = storage.dump();
    const ui = mountMenu(session);
    ui.click('[data-action="open-missions"]');
    ui.click('[data-chapter="prologue"]');
    ui.click('[data-action="cutscene-skip"]');
    ui.click('[data-role="briefing-card"]:not([hidden]) [data-action="launch"]');
    expect(session.state.mission.screen).toBe('mission');
    expect(storage.dump()).toEqual(original);

    session.killPlayer();
    expect(session.state.player.isDead).toBe(true);
    expect(session.completePrologueFlashback()).toBe(false);
    expect(storage.dump()).toEqual(original);
    expect(session.restartCheckpointFromPause()).toBe(false);
    for (let frame = 0; frame < 300 && session.state.player.isDead; frame += 1) {
      session.step(FIXED_DT, createFlightInput());
    }
    expect(session.state.player.isDead).toBe(false);
    session.prologue.flow.phase = 'FLASHBACK_LIFE';
    ui.render();
    ui.click('[data-action="flashback-skip"]');
    expect(session.state.mission.screen).toBe('menu');
    expect(storage.dump()).toEqual(unlocksTraining ? { [`${save.key}.chapters`]: 'suffolk' } : original);
    if (unlocksTraining) {
      expect(new SaveManager(storage).getUnlockedChapters()).toEqual(['prologue', 'suffolk']);
      ui.click('[data-action="open-missions"]');
      expect(ui.button('[data-chapter="suffolk"]')).toBeTruthy();
      expect(ui.root.querySelectorAll('.mission-entry-locked')).toHaveLength(2);
      expect(ui.button('[data-action="continue"]').hidden).toBe(true);
    }
  });

  it.each([false, true])('continues the campaign into training (Preview %s)', (previewMissions) => {
    const storage = new MemoryStorage();
    const session = createMissionSession(createInitialGameState(), { storage, previewMissions });
    session.bootToMenu();
    session.newCampaign();
    session.launchMission();
    session.prologue.flow.phase = 'FLASHBACK_LIFE';
    expect(session.completePrologueFlashback()).toBe(true);
    expect(getChapter(session.state)).toBe('suffolk');
    expect(new SaveManager(storage).getUnlockedChapters()).toEqual(['prologue', 'suffolk']);
  });

  it('matches only the current HTTPS deployment, Git branch and staging PWA', () => {
    const env = {
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_REF: 'feature/test',
      VERCEL_URL: 'senta-a-npk12wjhx-jonroosevelts-projects.vercel.app',
      VERCEL_BRANCH_URL: 'senta-a-pua-git-feature-test-jonroosevelts-projects.vercel.app',
    };
    const hosts = previewHosts(env);
    const allowed = (url: string) => isPrivatePreviewHost(new URL(url), hosts);
    expect(allowed('https://' + env.VERCEL_URL)).toBe(true);
    expect(allowed('https://' + env.VERCEL_BRANCH_URL)).toBe(true);
    expect(allowed('https://' + STAGING_HOST)).toBe(false);
    expect(allowed('https://senta-a-123456789-jonroosevelts-projects.vercel.app')).toBe(false);
    expect(allowed('https://senta-a-pua.vercel.app/?debug=1&preview=1')).toBe(false);
    expect(allowed('http://' + env.VERCEL_URL)).toBe(false);
    expect(allowed('https://' + env.VERCEL_URL + '.example.org')).toBe(false);
    expect(allowed('https://' + env.VERCEL_URL + ':8443')).toBe(false);
    expect(previewHosts({ ...env, VERCEL_GIT_COMMIT_REF: 'staging' })).toContain(STAGING_HOST);
    expect(previewHosts({ ...env, VERCEL_GIT_COMMIT_REF: 'main' })).toEqual([]);
    expect(previewHosts({ ...env, VERCEL_ENV: 'production' })).toEqual([]);
    expect(previewHosts({ ...env, VERCEL_URL: undefined, VERCEL_BRANCH_URL: 'other.vercel.app' })).toEqual([]);
  });
});
