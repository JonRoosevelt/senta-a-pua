import { FIXED_DT } from '../core/clock.ts';
import { createFlightInput } from '../core/input.ts';
import { damagePrologueFlak, damagePrologueHangar, damagePrologueTruck } from '../mission/prologueCombat.ts';
import { PROLOGUE_CONFIG } from '../mission/prologueConfig.ts';
import type { MissionSession } from '../mission/session.ts';
import type { ScreenCallbacks } from '../ui/screens.ts';
import { LAB_URL } from './gate.ts';
import './suzzaraGym.css';

function prepareRoof(session: MissionSession) {
  const { player } = session.state;
  const { combat } = session.prologue;
  const input = createFlightInput();
  Object.assign(player.pos, { x: PROLOGUE_CONFIG.approachGate.x, z: PROLOGUE_CONFIG.approachGate.z });
  session.step(FIXED_DT, input);
  for (const gun of combat.flaks) damagePrologueFlak(combat, gun, gun.health);
  session.step(FIXED_DT, input);
  for (const truck of combat.trucks.slice(0, PROLOGUE_CONFIG.trucksRequired)) {
    damagePrologueTruck(combat, truck, truck.health);
  }
  session.step(FIXED_DT, input);
  session.takeEvents();
}

function exerciseResult(session: MissionSession) {
  const { combat, flow } = session.prologue;
  const credit = session.state.mission.objectives.completed.includes('prologue_hangar');
  return [
    `Lançadas ${combat.stats.bombsDropped} · Com dano ${combat.stats.bombsHit}`,
    combat.hangar.destroyed ? 'Depósito destruído' : 'Depósito intacto',
    credit ? 'Objetivo cumprido' : 'Objetivo pendente',
    flow.blastTriggered ? 'Saída protegida' : 'Sem saída protegida',
  ].join('\n');
}

export function installSuzzaraGym(
  session: MissionSession,
  actions: Pick<ScreenCallbacks, 'onNewGame' | 'onLaunch'>,
  resetWorld: () => void,
  snap: () => void,
) {
  const menu = document.createElement('dialog');
  menu.id = 'suzzara-gym';
  menu.innerHTML = `<strong>Suzzara · Treino</strong>
    <output></output>
    <button data-entry="orders">Abertura e ordens</button>
    <button data-entry="approach">Aproximação</button>
    <button data-entry="roof">Ataque ao depósito</button>
    <button data-entry="diary">Impacto simulado e diário</button>
    <a href="${LAB_URL}">Voltar ao Gym</a>`;
  const tools = document.createElement('details');
  tools.id = 'suzzara-tools';
  tools.innerHTML = `<summary>Gym</summary><output></output>
    <button>Reiniciar</button><a href="${LAB_URL}">Voltar ao Gym</a>`;
  tools.querySelector('button')!.onclick = () => location.reload();
  tools.hidden = true;
  document.body.append(menu, tools);
  menu.oncancel = event => event.preventDefault();
  menu.onkeydown = event => event.stopPropagation();
  menu.showModal();
  let simulated = false;
  for (const button of menu.querySelectorAll('button')) {
    button.onclick = () => {
      menu.close();
      tools.hidden = false;
      const entry = button.dataset.entry;
      simulated = entry === 'diary';
      if (entry === 'orders') return actions.onNewGame();
      resetWorld();
      session.newCampaign();
      actions.onLaunch();
      if (entry === 'approach') return;
      prepareRoof(session);
      snap();
      if (simulated) {
        const { combat } = session.prologue;
        damagePrologueHangar(combat, combat.hangar.health);
      }
    };
  }
  const output = tools.querySelector('output')!;
  return {
    choosing() {
      if (menu.open) return true;
      const done = session.state.mission.screen === 'menu';
      if (tools.open || done) {
        const result = (simulated ? 'Impacto simulado\n' : '') + exerciseResult(session);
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
