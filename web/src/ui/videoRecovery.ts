import { PRIVATE_PREVIEW } from '../debug/gate.ts';

type Recovery = { url: string; download?: AbortController; blob?: Blob };
const pending = new WeakMap<HTMLElement, Recovery>();
const sources = new WeakMap<HTMLVideoElement, Recovery>();

function button(frame: HTMLElement) {
  return frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
}

function message(frame: HTMLElement, text: string, code = '') {
  const status = frame.querySelector<HTMLElement>('.campaign-failure')!;
  status.hidden = !text;
  status.textContent = __STAGING_BUILD__ && PRIVATE_PREVIEW && code ? text + ' · ' + code : text;
}

export function stopDownload(frame: HTMLElement) {
  const state = pending.get(frame);
  if (!state) return;
  state.download?.abort();
  state.download = undefined;
  message(frame, '');
  button(frame).disabled = false;
}

export function cancelRecovery(frame: HTMLElement) {
  stopDownload(frame);
  if (pending.delete(frame)) button(frame).textContent = 'TENTAR NOVAMENTE';
}

export function setVideoSource(video: HTMLVideoElement, url: string, blob?: Blob) {
  sources.set(video, { url, blob });
  video.src = blob ? URL.createObjectURL(blob) : url;
}

export function offerRetry(frame: HTMLElement, video: HTMLVideoElement, reason: 'blocked' | 'media' | 'stall', code: number, external = false) {
  const { url, blob } = sources.get(video)!;
  sources.delete(video);
  pending.set(frame, external ? { url: '' } : reason === 'blocked' ? { url: '', blob } : { url });
  const label = reason === 'blocked' ? 'Reprodução bloqueada' : reason === 'stall' ? 'Vídeo travado'
    : code === 3 ? 'Falha ao decodificar' : code === 2 ? 'Falha de rede' : 'Falha no vídeo';
  const text = external ? label + '. Depois de assistir, volte e toque em Pular.' : label;
  message(frame, text, (blob ? 'B' : 'V') + (reason === 'blocked' ? 'P' : reason === 'stall' ? 'S' : code));
  button(frame).hidden = external;
}

export function retryVideo(frame: HTMLElement, start: (blob?: Blob) => void) {
  const state = pending.get(frame);
  if (state?.download) return;
  if (!state?.url || state.blob) {
    cancelRecovery(frame);
    start(state?.blob);
    return;
  }
  const controller = new AbortController();
  state.download = controller;
  const retry = button(frame);
  retry.disabled = true;
  message(frame, 'Baixando vídeo…');
  const timer = window.setTimeout(() => {
    controller.abort();
    finish('Tempo esgotado', 'FT');
  }, 30000);

  const finish = (text: string, code: string) => {
    if (pending.get(frame) !== state) return;
    state.download = undefined;
    retry.disabled = false;
    message(frame, text, code);
  };

  const download = async () => {
    try {
      const response = await fetch(state.url, {
        credentials: 'same-origin', mode: 'same-origin', cache: 'reload', signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status !== 200 || !/^video\/mp4(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
        const denied = response.status === 401 || response.status === 403;
        finish(denied ? 'Acesso negado' : response.ok ? 'Vídeo inválido' : 'Falha no download', 'H' + response.status);
        return;
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (!blob.size) return finish('Vídeo vazio', 'F0');
      state.blob = blob;
      retry.textContent = 'REPRODUZIR';
      finish('Vídeo pronto', 'OK');
    } catch {
      if (!controller.signal.aborted) finish('Falha de rede', 'FN');
    } finally {
      window.clearTimeout(timer);
    }
  };
  controller.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  void download();
}
