import { VOICEOVER_GAIN } from '../audio/soundEngine.ts';
import { captionStrip, clearVideo, renderCaption } from './campaignFrame.ts';

const cues = [
  [3.540, 8.715, 'Na Segunda Guerra Mundial, o Brasil enviou pra Itália o Primeiro Grupo de Aviação de Caça.'],
  [10.050, 11.885, '“Senta a Pua!” era o lema do grupo.'],
  [13.470, 16.945, 'No dia a dia, era um jeito de dizer pra seguir em frente.'],
  [17.920, 20.505, 'Em combate, significava atacar com força.'],
  [21.420, 23.500, 'A bordo dos seus P-47,'],
  [24.350, 29.605, 'os brasileiros atacavam trens e pontes pra cortar o abastecimento das tropas alemãs.'],
  [30.070, 32.325, 'Longe de casa, o grito era brasileiro.'],
  [33.230, 34.155, 'Senta a Pua!'],
] as const;

export function playHistoricalIntro(src: string, muted: boolean, toggleMute: () => boolean, done: () => void) {
  const dialog = document.createElement('dialog');
  dialog.className = 'historical-intro campaign-frame';
  dialog.setAttribute('aria-label', 'Abertura histórica');
  dialog.innerHTML = `
    <video class="campaign-video is-ready" playsinline disablepictureinpicture></video>
    <div class="cutscene-controls">
      <button class="cutscene-ctrl-btn" data-action="campaign-pause">PAUSAR</button>
      <button class="cutscene-ctrl-btn" data-action="toggle-sound"></button>
      <button class="cutscene-ctrl-btn" data-action="intro-skip" autofocus>PULAR</button>
    </div>
    <div class="campaign-loading" role="status">Carregando…</div>
    ${captionStrip('historical-caption')}`;
  const video = dialog.querySelector('video')!;
  const caption = dialog.querySelector<HTMLElement>('.cutscene-caption')!;
  const loading = dialog.querySelector<HTMLElement>('.campaign-loading')!;
  const pause = dialog.querySelector<HTMLButtonElement>('[data-action="campaign-pause"]')!;
  const sound = dialog.querySelector<HTMLButtonElement>('[data-action="toggle-sound"]')!;
  const skip = dialog.querySelector<HTMLButtonElement>('[data-action="intro-skip"]')!;
  let manual = false;
  let suspended = false;
  let lastTime = 0;
  let lastProgress = performance.now();

  function finish() {
    if (!dialog.open) return;
    dialog.close();
    video.onended = null;
    clearVideo(dialog);
    dialog.remove();
    done();
  }

  function playback() {
    if (manual || suspended) {
      video.pause();
      return;
    }
    lastProgress = performance.now();
    void video.play().catch(error => {
      if (!dialog.open || manual || suspended || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError' && !video.muted) {
        setMuted(true);
        playback();
      } else finish();
    });
  }

  function setMuted(value: boolean) {
    video.muted = value;
    sound.textContent = value ? 'SOM: MUDO' : 'SOM: LIGADO';
    sound.setAttribute('aria-pressed', String(value));
  }

  function togglePause() {
    manual = !manual;
    pause.textContent = manual ? 'RETOMAR' : 'PAUSAR';
    playback();
  }

  document.body.append(dialog);
  dialog.showModal();
  skip.focus();
  skip.onclick = dialog.oncancel = finish;
  pause.onclick = togglePause;
  sound.onclick = () => {
    if (video.muted && !muted) setMuted(false);
    else setMuted(muted = toggleMute());
  };
  video.onended = video.onerror = finish;
  video.volume = VOICEOVER_GAIN;
  setMuted(muted);
  video.src = src;
  playback();

  return {
    finish, togglePause,
    suspend(value: boolean) {
      if (suspended === value) return;
      suspended = value;
      playback();
    },
    key(event: KeyboardEvent) {
      if (event.key === 'Tab') return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyP') togglePause();
      if (event.code === 'KeyM') sound.click();
      if (event.key === 'Escape') finish();
      if (event.key === 'Enter' || event.code === 'Space') {
        const focused = document.activeElement;
        if (focused instanceof HTMLButtonElement && dialog.contains(focused)) focused.click();
        else finish();
      }
    },
    tick(now: number) {
      if (manual || suspended) return;
      const time = video.currentTime;
      if (time !== lastTime) {
        lastProgress = now;
        lastTime = time;
        const cue = cues.find(([start, end]) => time >= start && time < end);
        renderCaption(caption, null, cue?.[2] ?? '');
      }
      loading.hidden = time > 0 && now - lastProgress < 1000;
      if (now - lastProgress >= 10000) finish();
    },
  };
}
