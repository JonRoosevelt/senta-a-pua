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

export function prepareFrame(frame: HTMLElement, passage: CampaignPassage, sequence: readonly CampaignPassage[]): void {
  frame.dataset.template = passage.template;
  frame.classList.toggle('is-briefing-map', passage.template === 'briefing' && !!passage.map);
  frame.querySelector('.campaign-video')?.remove();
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

export function prepareVideo(frame: HTMLElement, slide: BriefingSlide, url: (src: string) => string): void {
  if (!slide.video || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const video = document.createElement('video');
  video.className = 'campaign-video';
  video.setAttribute('aria-hidden', 'true');
  video.muted = true;
  video.playsInline = true;
  video.hidden = true;
  video.onloadeddata = () => { video.hidden = false; };
  video.onerror = () => video.remove();
  video.src = url(slide.video);
  frame.querySelector('.cutscene-vignette')!.before(video);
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
  const video = slide.video && plate.parentElement!.querySelector<HTMLVideoElement>('.campaign-video');
  if (video && !video.hidden && !video.seeking && Math.abs(video.currentTime - elapsed) > 1 / 30) {
    video.currentTime = Math.min(elapsed, video.duration);
  }
  const { from, to } = slide.kenBurns;
  if (from === to) return;
  plate.style.animationDelay = `-${elapsed}s`;
}
