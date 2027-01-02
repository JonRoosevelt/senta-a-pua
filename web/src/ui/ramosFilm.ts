import { VOICEOVER_GAIN } from '../audio/soundEngine.ts';
import { FLASHBACK_SLIDES } from './briefingScript.ts';
import { clearVideo, prepareFrame, renderCaption } from './campaignFrame.ts';

const directory = import.meta.env.BASE_URL + 'briefing/suzzara/ramos-v6/';
const suzzara = 'Suzzara · 4 de março de 1945';
const titles: Record<number, string> = {
  0: suzzara + '. Narrativa inspirada no diário de Roberto Pessoa Ramos',
  2: suzzara,
  8: 'João Pessoa · Paraíba',
  9: 'Rio de Janeiro',
  10: 'Realengo · 1937',
  11: 'Escola Militar de Aviação · 1939–1940',
  12: 'Casamento · 12 de janeiro de 1941',
  13: 'Atlântico Sul · 1941–1944',
  16: 'Rumo ao norte. Natal · 2 de agosto de 1944. Natal → Miami → Nova Iorque → Suffolk Field, Long Island. Perdigão, Waldyr e Eustórgio.',
  17: 'Suffolk · Agosto de 1944',
};

// The recording includes the recovery immediately after "fim". The film resumes it after Suffolk.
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
  [41.121, 2, 'clearing', 2],
  [42.964, 3, 'flight', 2],
  [45.085, 4, 'shake', 2],
  [46.806, 5, 'recovery', 2],
  [49.313, 6, 'recovery', 2],
  [52.281, 7, 'recovery', 2],
] as const;
export const ramosCues = shots.map(([startSec, source, shot, title]) => {
  const cue = original[source]!;
  const endSec = Math.round((startSec + cue.endSec - cue.startSec) * 1000) / 1000;
  return { text: cue.text, startSec, endSec, shot, title };
});
const duration = ramosCues.at(-1)!.endSec;
const passages = [0, 4.601, 10.651, 16.591, 21.641, 32.491, 40.971];

export function playRamosFilm(frame: HTMLElement, muted: boolean, done: () => void) {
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
    const blind = time >= 40.971 && time < 41.121;
    const id = blind ? 0 : cue.title;
    if (title.dataset.id !== String(id)) {
      title.dataset.id = String(id);
      title.alt = titles[id]!;
      title.src = directory + 'title-' + id + '.png';
    }
    const shot = blind ? 'return' : cue.shot;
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
        frameRequest = undefined;
        frameStall = 0;
      });
    }
    frameStall += dt;
  }

  function fail() {
    if (closed || fallback) return;
    fallback = true;
    if (!reduced) preloadStills();
    frame.classList.remove('media-pending');
    stopVideo();
    retry.hidden = photos.hidden = false;
    draw();
  }

  function play() {
    if (closed || paused || fallback) return;
    const current = video;
    void current.play().catch(error => {
      if (current === video && !paused && error.name !== 'AbortError') fail();
    });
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

  function start(target: number) {
    fallback = revealed = false;
    retry.hidden = photos.hidden = true;
    animate.hidden = !reduced;
    video = document.createElement('video');
    video.className = 'campaign-video';
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.volume = VOICEOVER_GAIN;
    video.muted = muted;
    video.onerror = fail;
    video.onended = () => { if (!fallback && !closed) done(); };
    title.before(video);
    video.src = directory + 'film.mp4';
    if (target) seek(target);
    else draw();
    stalled = frameStall = 0;
    play();
  }

  if (reduced) preloadStills();
  start(0);
  return {
    replay() {
      if (fallback) start(passages[index]!);
      else seek(passages[index]!);
    },
    animate() {
      reduced = false;
      animate.hidden = true;
    },
    stills() {
      photos.hidden = true;
    },
    next: () => index + 1 < passages.length ? seek(passages[index + 1]!) : done(),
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
        if (Math.max(stalled, frameStall) >= 10) return fail();
      }
      if (time >= duration) done();
      else draw();
    },
    close() {
      closed = true;
      stopVideo();
      bottom.prepend(strip);
      stage.remove();
      frame.classList.remove('ramos-film', 'media-pending');
    },
  };
}
