import { FIXED_DT } from '../core/clock.ts';
import { createFlightInput } from '../core/input.ts';
import { damagePrologueFlak, damagePrologueHangar, damagePrologueTruck } from '../mission/prologueCombat.ts';
import { PROLOGUE_CONFIG } from '../mission/prologueConfig.ts';
import type { MissionSession } from '../mission/session.ts';
import type { ScreenCallbacks } from '../ui/screens.ts';
import { chapterGym } from './chapterGym.ts';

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
  let simulated = false;
  return chapterGym(session, 'suzzara', 'Suzzara', `
    <button data-entry="orders">Abertura e ordens</button>
    <button data-entry="approach">Aproximação</button>
    <button data-entry="roof">Ataque ao depósito</button>
    <button data-entry="diary">Impacto simulado e diário</button>
  `, entry => {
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
  }, () => (simulated ? 'Impacto simulado\n' : '') + exerciseResult(session));
}
