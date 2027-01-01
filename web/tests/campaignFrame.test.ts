// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { CAST } from '../src/audio/characters.ts';
import { SEGUNDA_DIARY } from '../src/audio/segundaAudio.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import {
  BRIEFING_SLIDES_BY_CHAPTER, FLASHBACK_SLIDES, MARCH_EPILOGUE, SUFFOLK_REFLECTION,
  type CampaignPassage,
} from '../src/ui/briefingScript.ts';
import { SUFFOLK_CONFIG } from '../src/mission/suffolkConfig.ts';
import { clearVideo, campaignFrame, pauseVideo, prepareFrame, preparePlate, prepareVideo, renderCaption, syncPicture, syncTacticalKey, updateTacticalKey } from '../src/ui/campaignFrame.ts';
import { PIAVE_CLOSING, opening } from '../src/ui/piavePresentation.ts';
import { AppScreens, BLAST_PASSAGES, type ScreenCallbacks } from '../src/ui/screens.ts';

const passages: CampaignPassage[] = [
  ...Object.values(BRIEFING_SLIDES_BY_CHAPTER).flat(), ...FLASHBACK_SLIDES, SUFFOLK_REFLECTION,
  ...MARCH_EPILOGUE, ...opening, PIAVE_CLOSING, SEGUNDA_DIARY, ...Object.values(BLAST_PASSAGES),
];

it.each(passages.map((passage, index) => ({ passage, index })))('checks campaign passage $index', ({ passage }) => {
  expect(['cutscene', 'briefing']).toContain(passage.template);
  expect(passage.durationSec).toBeGreaterThan(0);
  let previous = 0;
  for (const cue of passage.captions) {
    expect(cue.startSec).toBeGreaterThanOrEqual(previous);
    expect(cue.endSec).toBeGreaterThan(cue.startSec);
    expect(cue.endSec).toBeLessThanOrEqual(passage.durationSec);
    expect(cue.text.trim()).not.toBe('');
    if (cue.text !== '[Estalo de metal]') expect(Object.values(CAST).map(person => person.name)).toContain(passage.speaker);
    previous = cue.endSec;
  }
  const host = document.createElement('div');
  host.innerHTML = campaignFrame(passage.template, 'Título');
  expect(!!host.querySelector('[data-action="launch"]')).toBe(passage.template === 'briefing');
});

it.each(['cutscene', 'briefing'] as const)('renders an unknown %s without ID-specific markup', template => {
  const host = document.createElement('div');
  host.innerHTML = campaignFrame(template, 'Capítulo');
  const frame = host.querySelector<HTMLElement>('.campaign-frame')!;
  const slide = { ...FLASHBACK_SLIDES[0]!, id: 'future-' + template, template };
  frame.dataset.slideId = slide.id;
  prepareFrame(frame, slide, [slide]);
  for (const selector of ['.cutscene-topbar', '.cutscene-stage', '.campaign-strip', '.cutscene-bottom-actions']) {
    expect(frame.querySelectorAll(selector)).toHaveLength(1);
  }
  renderCaption(frame.querySelector('.cutscene-caption')!, slide.speaker, 'Olá.');
  expect(frame.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  expect(frame.querySelector('[aria-live]')!.textContent).toBe('Ramos: Olá.');
});

it('pauses for reading, restores focus and restarts only the current passage', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const state = createInitialGameState();
  setChapter(state, 'segunda');
  state.mission.screen = 'briefing';
  const onLaunch = vi.fn();
  const onPauseBriefing = vi.fn();
  const screens = new AppScreens(host, { onLaunch, onPauseBriefing } as unknown as ScreenCallbacks);
  screens.sync(state, null);
  const frame = screens.campaignFrame!;
  const click = (action: string) => frame.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
  expect(frame.dataset.template).toBe('cutscene');
  click('launch');
  expect(onLaunch).not.toHaveBeenCalled();
  click('campaign-read');
  screens.tickBriefing(20);
  expect(onPauseBriefing).toHaveBeenLastCalledWith(true);
  click('campaign-read');
  expect(document.activeElement?.getAttribute('data-action')).toBe('campaign-read');
  expect(screens.campaignPaused).toBe(true);
  click('campaign-pause');
  screens.tickBriefing(3);
  expect(frame.querySelector('.cutscene-caption')!.textContent).toContain('aquecimento');
  click('campaign-pause');
  click('campaign-replay');
  expect(frame.querySelector('.cutscene-caption')!.textContent).toContain('Éramos cinco');
  screens.advanceCutscene();
  expect(frame.dataset.template).toBe('briefing');
  expect(onLaunch).not.toHaveBeenCalled();
  host.remove();
});

it.each(['prologue', 'suffolk'] as const)('keeps %s orders readable without pictures', chapter => {
  const host = document.createElement('div');
  const state = createInitialGameState();
  setChapter(state, chapter);
  state.mission.screen = 'briefing';
  const screens = new AppScreens(host, {} as ScreenCallbacks);
  screens.sync(state, null);
  const frame = screens.campaignFrame!;
  frame.querySelector('.cutscene-stage')!.remove();
  frame.querySelector<HTMLButtonElement>('[data-action="campaign-read"]')!.click();
  const reading = frame.querySelector<HTMLElement>('.campaign-reading')!;
  expect(reading.hidden).toBe(false);
  if (chapter === 'prologue') {
    expect(reading.textContent?.match(/2 dos 3 caminhões/g)).toHaveLength(1);
    expect(reading.textContent).toContain('acima da entrada escura');
  } else {
    expect(reading.textContent).toContain(`${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo`);
    expect(reading.textContent).toContain('Vire para o interior no quarto');
  }
});

it('advances three instructions by cue time even when captions repeat', () => {
  const host = document.createElement('div');
  host.innerHTML = campaignFrame('briefing', 'Mapa');
  const frame = host.querySelector<HTMLElement>('.campaign-frame')!;
  const slide = {
    ...BRIEFING_SLIDES_BY_CHAPTER.suffolk[2]!, id: 'future', image: 'chart.webp', imageAlt: 'Primeira rota',
    tacticalKey: { title: 'Rota', lines: ['A', 'B', 'C'] },
    captions: [0, 1, 2].map(startSec => ({ startSec, endSec: startSec + 1, text: 'Siga.' })),
  };
  prepareFrame(frame, slide, [slide, { ...slide, imageAlt: 'Segunda rota' }]);
  const reading = frame.querySelector('.campaign-reading')!;
  expect(reading.textContent).toContain('Primeira rota');
  expect(reading.textContent).toContain('Segunda rota');
  updateTacticalKey(frame, slide.tacticalKey);
  for (const captions of [slide.captions, slide.captions.slice(0, 1)]) {
    slide.tacticalKey.lines.forEach((line, time) => {
      syncTacticalKey(frame, { ...slide, captions, durationSec: 3 }, time);
      expect(frame.querySelector('li.active')?.textContent).toBe(line);
    });
  }
});

it('offers shared controls only during scripted impact and clears pause on exit', () => {
  const host = document.createElement('div');
  const state = createInitialGameState();
  setChapter(state, 'prologue');
  state.mission.screen = 'mission';
  const onReplayBlast = vi.fn();
  const screens = new AppScreens(host, { onReplayBlast } as unknown as ScreenCallbacks);
  screens.sync(state, null);
  expect(screens.campaignFrame).toBeNull();
  screens.sync(state, null, false, null, null, { blastCue: 'pending' });
  expect(screens.campaignFrame?.querySelector('.cue-announcement')?.textContent).toBe('');
  screens.sync(state, null, false, null, null, { blastCue: 'metal' });
  const frame = screens.campaignFrame!;
  const click = (action: string) => frame.querySelector<HTMLButtonElement>(`[data-action="campaign-${action}"]`)!.click();
  expect(frame.querySelector('[data-action="launch"]')).toBeNull();
  click('read');
  expect(screens.campaignPaused).toBe(true);
  expect(frame.querySelector('.campaign-reading')?.textContent).toContain('Líder: Impacto direto![Estalo de metal]');
  click('replay');
  expect(onReplayBlast).toHaveBeenCalledOnce();
  expect(screens.campaignPaused).toBe(false);
  click('pause');
  expect(screens.campaignPaused).toBe(true);
  screens.sync(state, null);
  expect(screens.campaignPaused).toBe(false);
  expect(screens.campaignFrame).toBeNull();
});

it('insets only briefing maps and resets framing when the next story starts', () => {
  const frame = document.createElement('div');
  frame.innerHTML = campaignFrame('briefing', 'Mapa');
  for (const slide of [...Object.values(BRIEFING_SLIDES_BY_CHAPTER).flat(), ...FLASHBACK_SLIDES]) {
    prepareFrame(frame, slide, [slide]);
    expect(frame.classList.contains('is-briefing-map'), slide.id).toBe(
      slide.template === 'briefing' && slide.image.endsWith('.svg'),
    );
  }
  const route = BRIEFING_SLIDES_BY_CHAPTER.suffolk[2]!;
  prepareFrame(frame, { ...route, template: 'cutscene' }, [route]);
  expect(frame.classList.contains('is-briefing-map')).toBe(false);
});

it('covers every pan at both endpoints without shrinking the still', () => {
  const plate = document.createElement('img');
  for (const slide of [...Object.values(BRIEFING_SLIDES_BY_CHAPTER).flat(), ...FLASHBACK_SLIDES]) {
    preparePlate(plate, slide);
    for (const key of ['from', 'to'] as const) {
      const pose = slide.kenBurns[key];
      const scale = Number(plate.style.getPropertyValue(`--kb-${key}-scale`));
      expect((scale - 1) * 50 + 1e-6).toBeGreaterThanOrEqual(
        Math.max(Math.abs(pose.translateXPct), Math.abs(pose.translateYPct)),
      );
    }
  }
});

it('keeps focus in the full-screen diary and returns to results after skipping a replay', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const state = createInitialGameState();
  setChapter(state, 'segunda');
  state.mission.screen = 'debrief';
  const screens = new AppScreens(host, {} as ScreenCallbacks);
  screens.sync(state, null, false, null, null, {
    segundaDebrief: { outcome: 'complete', stopped: true, stops: 2, integrityPct: 90 },
  });
  const replay = host.querySelector<HTMLButtonElement>('[data-action="diary-retry-audio"]')!;
  const results = host.querySelector('[data-role="debrief-actions"]')!;
  replay.click();
  expect(results.closest('[hidden]')).not.toBeNull();
  expect(document.activeElement?.getAttribute('data-action')).toBe('campaign-pause');
  screens.campaignFrame!.querySelector<HTMLButtonElement>('[data-action="diary-skip"]')!.click();
  expect(results.closest('[hidden]')).toBeNull();
  expect(document.activeElement).toBe(replay);
  expect(screens.flashbackSlideId).toBeUndefined();
  host.remove();
});

it('wires approved Suzzara opening clips with A/B still fallbacks while preserving the ring epilogue and other chapters', () => {
  const [intro01, intro05, brief02, brief03] = BRIEFING_SLIDES_BY_CHAPTER.prologue;
  expect(intro01!.image).toBe('/briefing/suzzara/formation.webp');
  expect(intro01!.video).toBe('/briefing/suzzara/formation.mp4');
  expect(intro05!.image).toBe('/briefing/suzzara/diary.webp');
  expect(intro05!.video).toBe('/briefing/suzzara/diary.mp4');
  expect(brief02!.video).toBeUndefined();
  expect(brief03!.video).toBeUndefined();
  expect(MARCH_EPILOGUE[2]!.id).toBe('ring');
  expect(MARCH_EPILOGUE[2]!.image).toBe('/briefing/suzzara/04-ruth.webp');
  expect(MARCH_EPILOGUE[2]!.video).toBeUndefined();
  for (const chapter of ['suffolk', 'piave', 'segunda'] as const) {
    for (const slide of BRIEFING_SLIDES_BY_CHAPTER[chapter]) {
      expect(slide.video, slide.id).toBeUndefined();
    }
  }
});

it('avoids hidden preload and paused subframe seeking, and falls back on reduced motion or error', () => {
  const slide = BRIEFING_SLIDES_BY_CHAPTER.prologue[0]!;
  const host = document.createElement('div');
  host.innerHTML = campaignFrame('cutscene', 'Suzzara');
  const frame = host.querySelector<HTMLElement>('.campaign-frame')!;
  const plate = frame.querySelector<HTMLImageElement>('.cutscene-plate--a')!;

  const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
  prepareVideo(frame, slide, src => src);
  expect(frame.querySelector('.campaign-video')).toBeNull();

  matchMedia.mockReturnValue({ matches: false } as MediaQueryList);
  prepareVideo(frame, slide, src => src);
  const video = frame.querySelector<HTMLVideoElement>('.campaign-video')!;
  expect(video).not.toBeNull();
  expect(video.hidden).toBe(false);
  expect(video.muted).toBe(true);
  expect(video.playsInline).toBe(true);
  expect(video.preload).toBe('auto');
  expect(video.classList.contains('is-ready')).toBe(false);

  const playSpy = vi.spyOn(video, 'play').mockImplementation(() => Promise.resolve());
  const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
  let currentTime = 0;
  let seeks = 0;
  Object.defineProperties(video, {
    readyState: { value: 4, configurable: true },
    duration: { value: slide.durationSec, configurable: true },
    paused: { value: true, configurable: true },
    ended: { value: false, configurable: true },
    seeking: { value: false, configurable: true },
    seekable: { value: { length: 1, start: () => 0, end: () => slide.durationSec }, configurable: true },
    currentTime: {
      get: () => currentTime,
      set: (value: number) => { seeks += 1; currentTime = value; },
      configurable: true,
    },
  });

  video.onloadeddata?.(new Event('loadeddata'));
  expect(video.classList.contains('is-ready')).toBe(true);

  syncPicture(plate, slide, 0.04);
  expect(seeks).toBe(0);
  expect(playSpy).toHaveBeenCalledTimes(1);

  Object.defineProperty(video, 'paused', { value: false, configurable: true });
  syncPicture(plate, slide, 1.2);
  expect(seeks).toBe(1);
  expect(currentTime).toBe(1.2);

  pauseVideo(frame);
  expect(pauseSpy).toHaveBeenCalledTimes(1);

  video.onerror?.(new Event('error'));
  expect(frame.querySelector('.campaign-video')).toBeNull();
  clearVideo(frame);
  matchMedia.mockRestore();
});

it('pauses Suzzara opening video during pause/read/pending audio and clears it on next, skip and menu exit', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const state = createInitialGameState();
  setChapter(state, 'prologue');
  state.mission.screen = 'briefing';
  let audioTime: number | 'pending' | null = null;
  const screens = new AppScreens(host, {
    onGetBriefingAudioTime: () => audioTime,
    onStopBriefingAudio: vi.fn(),
    onBackToMenu: vi.fn(),
    onLaunch: vi.fn(),
  } as unknown as ScreenCallbacks);
  const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
  screens.sync(state, null);

  const frame = screens.campaignFrame!;
  const video1 = frame.querySelector<HTMLVideoElement>('.campaign-video')!;
  expect(video1.getAttribute('src')).toContain('/briefing/suzzara/formation.mp4');
  const pause1 = vi.spyOn(video1, 'pause').mockImplementation(() => {});
  Object.defineProperty(video1, 'paused', { value: false, configurable: true });

  audioTime = 'pending';
  screens.tickBriefing(0.05);
  expect(pause1).toHaveBeenCalledTimes(1);

  audioTime = null;
  frame.querySelector<HTMLButtonElement>('[data-action="campaign-pause"]')!.click();
  expect(pause1).toHaveBeenCalledTimes(2);
  frame.querySelector<HTMLButtonElement>('[data-action="campaign-pause"]')!.click();

  frame.querySelector<HTMLButtonElement>('[data-action="campaign-read"]')!.click();
  expect(pause1).toHaveBeenCalledTimes(3);
  frame.querySelector<HTMLButtonElement>('[data-action="campaign-read"]')!.click();
  frame.querySelector<HTMLButtonElement>('[data-action="campaign-pause"]')!.click();

  frame.querySelector<HTMLButtonElement>('[data-action="cutscene-next"]')!.click();
  const video2 = frame.querySelector<HTMLVideoElement>('.campaign-video')!;
  expect(video2).not.toBe(video1);
  expect(video2.getAttribute('src')).toContain('/briefing/suzzara/diary.mp4');
  expect(video2.muted).toBe(true);
  Object.defineProperties(video2, {
    readyState: { value: 4, configurable: true },
    duration: { value: BRIEFING_SLIDES_BY_CHAPTER.prologue[1]!.durationSec, configurable: true },
    paused: { value: false, configurable: true },
    ended: { value: true, configurable: true },
    seeking: { value: false, configurable: true },
    currentTime: { value: BRIEFING_SLIDES_BY_CHAPTER.prologue[1]!.durationSec, configurable: true },
  });
  const play2 = vi.spyOn(video2, 'play').mockImplementation(() => Promise.resolve());
  screens.tickBriefing(BRIEFING_SLIDES_BY_CHAPTER.prologue[1]!.durationSec);
  expect(frame.querySelector('.cutscene-caption')!.textContent).toBe('');
  expect(frame.dataset.slideId).toBe('intro_05');
  expect(play2).not.toHaveBeenCalled();

  frame.querySelector<HTMLButtonElement>('[data-action="campaign-pause"]')!.click();
  frame.querySelector<HTMLButtonElement>('[data-action="campaign-replay"]')!.click();
  const replayed = frame.querySelector<HTMLVideoElement>('.campaign-video')!;
  expect(replayed).not.toBe(video2);
  expect(replayed.getAttribute('src')).toContain('/briefing/suzzara/diary.mp4');

  frame.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
  expect(frame.querySelector('.campaign-video')).toBeNull();

  host.querySelector<HTMLButtonElement>('[data-action="replay-briefing"]')!.click();
  expect(frame.querySelector('.campaign-video')?.getAttribute('src')).toContain('/briefing/suzzara/formation.mp4');
  screens.show('menu');
  expect(frame.querySelector('.campaign-video')).toBeNull();

  matchMedia.mockRestore();
  host.remove();
});
