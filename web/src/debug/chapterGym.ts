import type { MissionSession } from '../mission/session.ts';
import { LAB_URL } from './gate.ts';
import './suzzaraGym.css';

export function chapterGym(
  session: MissionSession,
  chapter: 'suzzara' | 'suffolk' | 'piave',
  title: string,
  buttons: string,
  start: (entry: string) => void,
  readResult: () => string,
) {
  const menu = document.createElement('dialog');
  menu.id = chapter + '-gym';
  menu.innerHTML = `<strong>${title} · Treino</strong>
    <output></output>
    ${buttons}
    <a href="${LAB_URL}">Voltar ao Gym</a>`;
  const tools = document.createElement('details');
  tools.id = chapter + '-tools';
  tools.innerHTML = `<summary>Gym</summary><output></output>
    <button>Reiniciar</button><a href="${LAB_URL}">Voltar ao Gym</a>`;
  tools.querySelector('button')!.onclick = () => location.reload();
  tools.hidden = true;
  document.body.append(menu, tools);
  menu.oncancel = event => event.preventDefault();
  menu.onkeydown = event => event.stopPropagation();
  menu.showModal();
  for (const button of menu.querySelectorAll('button')) {
    button.onclick = () => {
      menu.close();
      tools.hidden = false;
      start(button.dataset.entry!);
    };
  }
  let issues = () => '';
  const output = tools.querySelector('output')!;
  return {
    bindAssets(retry: () => void, read: () => string) {
      issues = read;
      const button = document.createElement('button');
      button.textContent = 'Tentar carregar recursos';
      button.onclick = retry;
      output.after(button);
    },
    choosing() {
      if (menu.open) return true;
      const done = session.state.mission.screen === 'menu';
      if (tools.open || done) {
        const missing = issues();
        const result = readResult() + (missing ? '\nRecursos indisponíveis · ' + missing : '');
        if (output.textContent !== result) output.textContent = result;
        if (done) {
          menu.querySelector('output')!.textContent = result;
          tools.open = false;
          tools.hidden = true;
          menu.showModal();
        }
      }
      return done;
    },
  };
}
