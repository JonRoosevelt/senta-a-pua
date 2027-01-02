import { stopDownload, offerRetry, retryVideo, setVideoSource } from './videoRecovery.ts';
import { VOICEOVER_GAIN } from '../audio/soundEngine.ts';
import { FLASHBACK_SLIDES } from './briefingScript.ts';
import { clearVideo, prepareFrame, renderCaption } from './campaignFrame.ts';

const base = import.meta.env.BASE_URL + 'briefing/suzzara/';
const filmUrl = base + 'ramos-v7-mobile.mp4';
const directory = base + 'ramos-v6/';
const suzzara = 'Suzzara · 4 de março de 1945';
const titles: Record<number, string> = {
  0: suzzara + '. Narrativa inspirada no diário de Roberto Pessoa Ramos',
  8: 'João Pessoa · Paraíba',
  9: 'Rio de Janeiro',
  10: 'Realengo · 1937',
  11: 'Escola Militar de Aviação · 1939–1940',
  12: 'Casamento · 12 de janeiro de 1941',
  13: 'Atlântico Sul · 1941–1944',
  16: 'Rumo ao norte. Natal · 2 de agosto de 1944. Natal → Miami → Nova Iorque → Suffolk Field, Long Island. Perdigão, Waldyr e Eustórgio.',
  17: 'Suffolk · Agosto de 1944',
};

// The recording includes the recovery immediately after "fim". Skip those six lines.
const original = FLASHBACK_SLIDES.flatMap(slide => slide.captions);
const shots = [
  [0, 0, 'return', 0],
  [2.502, 1, 'return', 0],
  [4.601, 8, 'beach', 8],
  [6.673, 9, 'rio', 9],
  [10.651, 10, 'school', 10],
  [13.339, 11, 'training', 11],
  [16.591, 12, 'wedding', 12],
  [21.641, 13, 'mail', 13],
  [24.689, 14, 'natal', 13],
  [27.681, 15, 'patrol', 13],
  [32.491, 16, 'map', 16],
  [37.996, 17, 'taxi', 17],
] as const;
export const ramosCues = shots.map(([startSec, source, shot, title]) => {
  const cue = original[source]!;
  const endSec = Math.round((startSec + cue.endSec - cue.startSec) * 1000) / 1000;
  return { text: cue.text, startSec, endSec, shot, title };
});
const duration = 41.121;
const passages = [0, 4.601, 10.651, 16.591, 21.641, 32.491];

export interface FilmExit {
  reason: 'ended' | 'continue' | 'skip' | 'stills';
  position: number;
  frames: number;
  muted: boolean;
  reduced: boolean;
  failure?: 'blocked' | 'media' | 'stall' | 'early';
}

export function playRamosFilm(frame: HTMLElement, muted: boolean, done: (reason: FilmExit['reason']) => void) {
  const passage = { ...FLASHBACK_SLIDES[0]!, captions: ramosCues, durationSec: duration };
  prepareFrame(frame, passage, [passage]);
  const reading = frame.querySelector<HTMLElement>('.campaign-reading')!;
  const lines = Array.from(reading.children);
  ramosCues.forEach((cue, i) => {
    if (cue.title === ramosCues[i - 1]?.title) return;
    const label = document.createElement('p');
    label.textContent = titles[cue.title]!;
    lines[i]!.before(label);
  });
  const strip = frame.querySelector<HTMLElement>('.campaign-strip')!;
  const bottom = strip.parentElement!;
  const caption = strip.querySelector<HTMLElement>('.cutscene-caption')!;
  const next = frame.querySelector<HTMLButtonElement>('[data-role="fb-next"]')!;
  const stage = document.createElement('div');
  stage.className = 'ramos-stage';
  stage.innerHTML = '<div class="ramos-picture"><img alt=""><img></div>';
  const picture = stage.firstElementChild!;
  let video: HTMLVideoElement;
  const still = picture.querySelector('img')!;
  const title = picture.querySelectorAll('img')[1]!;
  const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
  const browser = frame.querySelector<HTMLButtonElement>('[data-action="campaign-browser"]')!;
  const animate = frame.querySelector<HTMLButtonElement>('[data-action="campaign-animate"]')!;
  const photos = frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!;
  let reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  still.decoding = 'sync';
  if (!reduced) still.src = directory + 'blind.jpg';
  picture.append(strip);
  frame.append(stage);
  delete frame.dataset.slide;
  frame.classList.add('ramos-film');
  for (const id of Object.keys(titles)) new Image().src = directory + 'title-' + id + '.png';
  let time = 0;
  let index = 0;
  let stalled = 0;
  let frameStall = 0;
  let frameRequest: number | undefined;
  let frames = 0;
  let failure: FilmExit['failure'];
  let blockedOnce = false;
  let fallback = false;
  let paused = false;
  let closed = false;
  let revealed = false;

  function preloadStills() {
    for (const shot of new Set(ramosCues.map(cue => cue.shot))) {
      new Image().src = directory + shot + '.jpg';
    }
  }

  function draw() {
    while (index > 0 && passages[index]! > time) index--;
    while (index + 1 < passages.length && passages[index + 1]! <= time) index++;
    if (frame.dataset.slide !== String(index)) {
      frame.dataset.slide = String(index);
      next.textContent = index === passages.length - 1 ? 'CONTINUAR' : 'PRÓXIMO';
    }
    const cue = ramosCues.find((_, i) => (ramosCues[i + 1]?.startSec ?? Infinity) > time)!;
    const { title: id, shot } = cue;
    if (title.dataset.id !== String(id)) {
      title.dataset.id = String(id);
      title.alt = titles[id]!;
      title.src = directory + 'title-' + id + '.png';
    }
    if ((fallback || reduced) && still.dataset.shot !== shot) {
      still.dataset.shot = shot;
      still.src = directory + shot + '.jpg';
    }
    if (picture.getAttribute('data-shot') !== shot) picture.setAttribute('data-shot', shot);
    renderCaption(caption, null, time < cue.endSec ? cue.text : '');
  }

  function stopVideo() {
    if (frameRequest !== undefined) video.cancelVideoFrameCallback?.(frameRequest);
    frameRequest = undefined;
    clearVideo(frame);
  }

  function watchFrames(dt: number) {
    if (reduced || document.hidden || video.paused || video.seeking || !video.requestVideoFrameCallback) {
      frameStall = 0;
      return;
    }
    if (frameRequest === undefined) {
      const current = video;
      frameRequest = current.requestVideoFrameCallback(() => {
        if (closed || fallback || current !== video) return;
        frames++;
        frameRequest = undefined;
        frameStall = 0;
      });
    }
    frameStall += dt;
  }

  function fail(reason: NonNullable<FilmExit['failure']>) {
    if (closed || fallback) return;
    failure = reason;
    fallback = true;
    if (!reduced) preloadStills();
    frame.classList.remove('media-pending');
    const code = video.error?.code ?? 0;
    const external = video.src.startsWith('blob:') || (reason === 'blocked' && blockedOnce);
    blockedOnce = reason === 'blocked';
    stopVideo();
    offerRetry(frame, video, reason === 'early' ? 'media' : reason, code, external);
    browser.hidden = !external;
    photos.hidden = false;
    draw();
  }

  function play() {
    if (closed || paused || fallback) return;
    const current = video;
    try {
      void current.play().catch(error => {
        if (current === video && !paused && error.name !== 'AbortError') fail(error.name === 'NotAllowedError' ? 'blocked' : 'media');
      });
    } catch (error) {
      fail(error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : 'media');
    }
  }

  function seek(target: number) {
    time = target;
    stalled = frameStall = 0;
    if (!fallback) {
      video.currentTime = target;
      if (!video.readyState) {
        video.onloadedmetadata = () => {
          if (video.currentTime < target) video.currentTime = target;
        };
      }
    }
    draw();
  }

  function start(target: number, blob?: Blob) {
    failure = undefined;
    frames = 0;
    fallback = revealed = false;
    retry.hidden = photos.hidden = true;
    animate.hidden = !reduced;
    video = document.createElement('video');
    video.className = 'campaign-video';
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.volume = VOICEOVER_GAIN;
    video.muted = muted;
    const current = video;
    video.onerror = () => { if (current === video) fail('media'); };
    video.onended = () => {
      if (current !== video || fallback || closed) return;
      // Allow rounding of the media clock within the final silent hold.
      const atEnd = (seconds: number) => Math.abs(seconds - duration) <= 0.05;
      if (!atEnd(current.currentTime) || !atEnd(current.duration)) {
        if (Number.isFinite(current.currentTime)) time = Math.min(duration, current.currentTime);
        return fail('early');
      }
      done('ended');
    };
    title.before(video);
    setVideoSource(video, filmUrl, blob);
    if (target) seek(target);
    else draw();
    stalled = frameStall = 0;
    play();
  }

  if (reduced) preloadStills();
  start(0);
  return {
    openInBrowser() {
      if (closed || browser.hidden) return;
      photos.hidden = false;
      window.open(filmUrl + '#t=' + time, '_blank', 'noopener');
    },
    replay() {
      if (fallback && browser.hidden) retryVideo(frame, blob => start(passages[index]!, blob));
      else seek(passages[index]!);
    },
    animate() {
      reduced = false;
      animate.hidden = true;
    },
    stills() {
      stopDownload(frame);
      photos.hidden = true;
    },
    next: () => index + 1 < passages.length ? seek(passages[index + 1]!) : done('continue'),
    mute(value: boolean) {
      muted = value;
      if (!fallback) video.muted = value;
    },
    pause(value: boolean) {
      if (value === paused) return;
      paused = value;
      stalled = frameStall = 0;
      if (paused) video.pause();
      else play();
    },
    tick(dt: number) {
      if (closed || paused) return;
      if (fallback && !photos.hidden) return;
      if (fallback) time += dt;
      else {
        watchFrames(dt);
        stalled = !document.hidden && time === video.currentTime ? stalled + dt : 0;
        time = video.currentTime;
        if (!reduced && !revealed && video.readyState >= 2) {
          video.classList.add('is-ready');
          revealed = true;
        }
        frame.classList.toggle('media-pending', stalled > 1);
        if (Math.max(stalled, frameStall) >= 10) return fail('stall');
      }
      if (fallback && time >= duration - 1e-9) done('stills');
      else draw();
    },
    close(reason?: FilmExit['reason'], report?: (exit: FilmExit) => void) {
      if (reason) report?.({ reason, position: fallback ? time : video.currentTime, frames, muted, reduced, failure });
      closed = true;
      stopVideo();
      bottom.prepend(strip);
      stage.remove();
      frame.classList.remove('ramos-film', 'media-pending');
    },
  };
}
