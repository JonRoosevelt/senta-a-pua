import { cancelRecovery, offerRetry, setVideoSource } from './videoRecovery.ts';
import type { BriefingSlide, CampaignPassage } from './briefingScript.ts';

export function captionStrip(role: string): string {
  return `<div class="campaign-strip">
    <div class="cue-measure" aria-hidden="true"></div>
    <div class="cue-visible" aria-hidden="true"><div class="cue-speaker"></div><div class="${role === 'segunda-diary-caption' ? role : 'cutscene-caption'}" data-role="${role}"></div></div>
    <div class="cue-announcement" aria-live="polite" aria-atomic="true"></div>
  </div>`;
}

export function renderCaption(node: HTMLElement, speaker: string | null, text: string): string {
  const visual = node.parentElement!;
  const label = text && speaker ? speaker : '';
  if (node.textContent === text && visual.firstElementChild!.textContent === label) return text;
  visual.firstElementChild!.textContent = label;
  node.textContent = text;
  visual.nextElementSibling!.textContent = label ? `${label}: ${text}` : text;
  return text;
}

export function frameControls(): string {
  return `<button type="button" class="cutscene-ctrl-btn" data-action="campaign-pause">PAUSAR</button>
    <button type="button" class="cutscene-ctrl-btn" data-action="campaign-read" aria-expanded="false">LER</button>
    <button type="button" class="cutscene-ctrl-btn" data-action="campaign-replay" hidden>REPETIR</button>`;
}

export function campaignFrame(template: CampaignPassage['template'], heading: string, art = '', loading = ''): string {
  const mixed = template === 'briefing';
  const role = mixed ? 'cutscene' : 'fb';
  const action = mixed ? 'cutscene' : 'flashback';
  const prefix = mixed ? '' : 'fb-';
  return `<div class="briefing-cutscene campaign-frame ${mixed ? '' : 'flashback-cutscene'}" data-template="${template}" data-role="${mixed ? 'briefing' : 'flashback'}-cutscene">
    <div class="briefing-save-warning" role="alert" hidden></div>
    <div class="cutscene-topbar">
      ${heading}
      <div class="cutscene-dots" data-role="${role}-dots" aria-hidden="true">${mixed ? '<span class="cutscene-dot"></span>'.repeat(4) : ''}</div>
      <div class="cutscene-controls" data-nav-layout="row">
        ${frameControls()}
        <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--audio" data-action="cutscene-retry-audio" data-role="${role}-audio-prompt" hidden>OUVIR</button>
        <button type="button" class="cutscene-ctrl-btn" data-action="toggle-sound" data-role="${role}-sound">SOM: LIGADO</button>
        <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--skip" data-action="${action}-skip" data-role="${role}-skip" aria-label="Pular cena">PULAR</button>
        ${mixed ? '<button type="button" class="cutscene-ctrl-btn mission-replay-back" data-action="back" data-role="mission-replay-back" hidden>MENU</button>' : ''}
      </div>
    </div>
    <div class="cutscene-stamp" data-role="${role}-stamp" hidden></div>
    ${mixed ? '' : '<div class="flashback-title-card" data-role="fb-titlecard" hidden></div>'}
    <div class="cutscene-stage">
      ${loading}
      <div class="cutscene-art">
        ${['a', 'b'].map(slot => `<img class="cutscene-plate cutscene-plate--${slot}" data-role="${prefix}plate-${slot}" alt="" decoding="async" aria-hidden="true" />`).join('')}
        ${art}
        <div class="cutscene-vignette"></div>
        <div class="chart-fallback"></div>
      </div>
      <aside class="cutscene-tactical-key" aria-label="Legenda do diagrama" tabindex="0" hidden></aside>
    </div>
    <div class="campaign-recovery" role="group" aria-label="Reprodução">
      <span class="campaign-failure" role="status" hidden></span>
      <button type="button" class="cutscene-ctrl-btn" data-action="campaign-retry" hidden>TENTAR NOVAMENTE</button>
      <button type="button" class="cutscene-ctrl-btn" data-action="campaign-browser" hidden>ABRIR NO NAVEGADOR</button>
      <button type="button" class="cutscene-ctrl-btn" data-action="campaign-animate" hidden>VER ANIMAÇÃO</button>
      <button type="button" class="cutscene-ctrl-btn" data-action="campaign-stills" hidden>SEGUIR COM FOTOS</button>
    </div>
    <div class="campaign-loading" role="status" hidden>Carregando…</div>
    <div class="campaign-reading" tabindex="0" hidden></div>
    <div class="cutscene-bottom">
      ${captionStrip(role + '-caption')}
      <div class="cutscene-bottom-actions cutscene-briefing-actions" data-nav-layout="row">
        ${mixed ? '<p class="cutscene-pause-hint" data-role="cutscene-pause-hint" hidden></p>' : ''}
        <button type="button" class="screen-btn cutscene-next-btn" data-action="${action}-next" data-role="${role}-next">PRÓXIMO</button>
        ${mixed ? '<button type="button" class="screen-btn screen-btn--primary cutscene-launch-btn" data-action="launch" data-role="cutscene-launch" hidden>DECOLAR</button>' : ''}
      </div>
      <div class="screen-prompt-bar cutscene-prompt-bar" data-role="${action}-prompt"></div>
    </div>
  </div>`;
}

export function updateTacticalKey(cutscene: HTMLElement, key?: CampaignPassage['tacticalKey']): void {
  const legend = cutscene.querySelector<HTMLElement>('.cutscene-tactical-key')!;
  cutscene.classList.toggle('is-tactical-plate', key !== undefined);
  legend.hidden = key === undefined;
  legend.replaceChildren();
  if (!key) return;

  const { title, lines } = key;
  const heading = document.createElement('h2');
  heading.textContent = title;
  const list = document.createElement('ul');
  for (const line of lines) {
    const item = document.createElement('li');
    item.textContent = line;
    list.append(item);
  }
  legend.append(heading, list);
  list.children[key.byCue?.[0] ?? 0]?.classList.add('active');
}

export function syncTacticalKey(frame: HTMLElement, slide: BriefingSlide, elapsed: number): void {
  const key = slide.tacticalKey;
  if (!key) return;
  let cue = 0;
  while (slide.captions[cue + 1] && elapsed >= slide.captions[cue + 1]!.startSec) cue++;
  const index = key.lines.length > slide.captions.length
    ? Math.floor(elapsed / slide.durationSec * key.lines.length) : cue;
  const page = key.byCue?.[cue] ?? Math.min(index, key.lines.length - 1);
  const items = frame.querySelectorAll('.cutscene-tactical-key li');
  if (!items[page]?.classList.contains('active')) {
    items.forEach((item, index) => item.classList.toggle('active', index === page));
  }
}

export function clearVideo(frame: HTMLElement): void {
  cancelRecovery(frame);
  frame.querySelectorAll<HTMLButtonElement>('.campaign-recovery button').forEach(button => button.hidden = true);
  const video = frame.querySelector<HTMLVideoElement>('.campaign-video');
  if (!video) return;
  video.onended = video.onloadedmetadata = video.onloadeddata = video.onerror = null;
  video.pause();
  if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src);
  video.removeAttribute('src');
  video.load?.();
  video.remove();
}

export function pauseVideo(frame: HTMLElement): void {
  const video = frame.querySelector<HTMLVideoElement>('.campaign-video');
  if (video && !video.paused) video.pause();
}

export function prepareFrame(frame: HTMLElement, passage: CampaignPassage, sequence: readonly CampaignPassage[]): void {
  frame.dataset.template = passage.template;
  frame.classList.toggle('is-briefing-map', passage.template === 'briefing' && !!passage.map);
  clearVideo(frame);
  const measure = frame.querySelector<HTMLElement>('.cue-measure')!;
  const reading = frame.querySelector<HTMLElement>('.campaign-reading')!;
  measure.replaceChildren();
  reading.replaceChildren();
  const notes = new Set<string>();
  for (const part of sequence) {
    for (const cue of part.captions) {
      const probe = document.createElement('span');
      probe.textContent = cue.text;
      measure.append(probe);
      const line = document.createElement('p');
      const spoken = !('audio' in part) || !!part.audio;
      line.textContent = (spoken && part.speaker ? part.speaker + ': ' : '') + cue.text;
      reading.append(line);
    }
    const key = part.tacticalKey;
    for (const text of [key?.title, part.imageAlt, ...(key?.lines ?? [])]) {
      if (!text || notes.has(text)) continue;
      notes.add(text);
      const note = document.createElement('p');
      note.textContent = text;
      reading.append(note);
    }
  }
  reading.scrollTop = 0;
}

const VIDEO_DRIFT_TOLERANCE_SEC = 0.35;

function canSeekTo(video: HTMLVideoElement, target: number): boolean {
  const { seekable } = video;
  if (!seekable) return false;
  for (let i = 0; i < seekable.length; i += 1) {
    if (target >= seekable.start(i) - 0.05 && target <= seekable.end(i) + 0.05) return true;
  }
  return false;
}

export function prepareVideo(frame: HTMLElement, slide: BriefingSlide, url: (src: string) => string, animate = false, blob?: Blob): void {
  if (!slide.video) return;
  const diary = slide.id === 'intro_05';
  if (!animate && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    if (diary) frame.querySelector<HTMLButtonElement>('[data-action="campaign-animate"]')!.hidden = false;
    return;
  }
  const video = document.createElement('video');
  video.className = 'campaign-video';
  video.setAttribute('aria-hidden', 'true');
  // Keep laid out (opacity: 0 until loadeddata) because WebKit defers preload on display:none media.
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.disableRemotePlayback = true;
  const reveal = () => { video.classList.add('is-ready'); };
  video.onloadeddata = reveal;
  video.onerror = () => failPicture(video);
  setVideoSource(video, url(slide.video), blob);
  frame.querySelector('.cutscene-vignette')!.before(video);
  video.load?.();
  if (diary) playPicture(video);
  if (video.readyState >= 2) reveal();
}

export function failPicture(video: HTMLVideoElement, reason: 'blocked' | 'media' | 'stall' = 'media'): void {
  const frame = video.closest<HTMLElement>('.campaign-frame');
  if (!frame) return;
  const code = video.error?.code ?? 0;
  clearVideo(frame);
  if (frame.dataset.slideId === 'intro_05') {
    offerRetry(frame, video, reason, code);
  }
}

function playPicture(video: HTMLVideoElement): void {
  void video.play().catch(error => {
    if (error.name !== 'AbortError') failPicture(video, error.name === 'NotAllowedError' ? 'blocked' : 'media');
  });
}

export function preparePlate(plate: HTMLImageElement, slide: BriefingSlide): void {
  for (const key of ['from', 'to'] as const) {
    const pose = slide.kenBurns[key];
    // Translation follows scaling, so each edge needs half the extra width or height.
    const shift = Math.max(Math.abs(pose.translateXPct), Math.abs(pose.translateYPct));
    plate.style.setProperty(`--kb-${key}-scale`, String(Math.max(pose.scale, 1 + shift / 50)));
    plate.style.setProperty(`--kb-${key}-x`, `${pose.translateXPct}%`);
    plate.style.setProperty(`--kb-${key}-y`, `${pose.translateYPct}%`);
  }
  plate.style.setProperty('--kb-dur', `${slide.durationSec}s`);
  plate.style.animationDelay = '0s';
}

export function syncPicture(plate: HTMLImageElement, slide: BriefingSlide, elapsed: number): void {
  const video = slide.video ? plate.parentElement!.querySelector<HTMLVideoElement>('.campaign-video') : null;
  if (video && video.readyState >= 2) {
    video.classList.add('is-ready');
    const target = Math.min(elapsed, slide.durationSec);
    // WebKit can stall indefinitely on a paused sub-frame seek.
    if (video.paused && !video.ended) {
      playPicture(video);
    } else if (!video.ended && !video.seeking && canSeekTo(video, target) &&
      (Math.abs(video.currentTime - target) > VIDEO_DRIFT_TOLERANCE_SEC || elapsed >= slide.durationSec)) {
      video.currentTime = target;
    }
  }
  const { from, to } = slide.kenBurns;
  if (from === to) return;
  plate.style.animationDelay = `-${elapsed}s`;
}
