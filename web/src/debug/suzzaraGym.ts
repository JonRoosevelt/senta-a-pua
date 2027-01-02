import { FIXED_DT } from '../core/clock.ts';
import { createFlightInput } from '../core/input.ts';
import { damagePrologueFlak, damagePrologueHangar, damagePrologueTruck } from '../mission/prologueCombat.ts';
import { PROLOGUE_CONFIG } from '../mission/prologueConfig.ts';
import type { MissionSession } from '../mission/session.ts';
import type { FilmExit } from '../ui/ramosFilm.ts';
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
    flow.blastTriggered ? 'Explosão acionada' : 'Sem explosão',
  ].join('\n');
}

function filmResult(exit: FilmExit) {
  const reason = { ended: 'Fim do vídeo', continue: 'Continuar', skip: 'Pular', stills: 'Fim das fotos' }[exit.reason];
  const failure = exit.failure && {
    early: 'Vídeo terminou cedo', blocked: 'Reprodução bloqueada', stall: 'Vídeo travado', media: 'Falha no vídeo',
  }[exit.failure];
  const image = exit.reduced ? 'Movimento reduzido' : exit.frames ? `Quadros confirmados: ${exit.frames}` : 'Sem confirmação de quadros';
  const sound = failure ? 'Sem áudio do vídeo' : exit.muted ? 'Mudo' : 'Som ativado, voz não verificada';
  return [`${reason} em ${exit.position.toFixed(2).replace('.', ',')} s`, failure, image, sound].filter(Boolean).join(' · ');
}

export function installSuzzaraGym(
  session: MissionSession,
  actions: Pick<ScreenCallbacks, 'onNewGame' | 'onLaunch' | 'onFilmExit'>,
  resetWorld: () => void,
  snap: () => void,
  enableSound: () => void,
) {
  let simulated = false;
  let direct = false;
  let outcome = '';
  actions.onFilmExit = exit => { outcome = filmResult(exit); };
  return chapterGym(session, 'suzzara', 'Suzzara', `
    <button data-entry="film">Ver filme de Ramos com som</button>
    <button data-entry="orders">Abertura e ordens</button>
    <button data-entry="approach">Aproximação</button>
    <button data-entry="roof">Ataque ao depósito</button>
    <button data-entry="diary">Impacto simulado e diário</button>
  `, entry => {
    outcome = '';
    direct = entry === 'film';
    simulated = entry === 'diary';
    if (entry === 'orders') return actions.onNewGame();
    resetWorld();
    if (direct) {
      session.startChapterReplay('prologue');
      enableSound();
      actions.onLaunch();
      session.prologue.flow.phase = session.state.mission.state = 'FLASHBACK_LIFE';
      snap();
      return;
    }
    session.newCampaign();
    actions.onLaunch();
    if (entry === 'approach') return;
    prepareRoof(session);
    snap();
    if (simulated) {
      const { combat } = session.prologue;
      damagePrologueHangar(combat, combat.hangar.health);
    }
  }, () => [outcome, simulated && 'Impacto simulado', !direct && exerciseResult(session)].filter(Boolean).join('\n'));
}
