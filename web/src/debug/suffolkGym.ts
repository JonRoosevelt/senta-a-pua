import { FIXED_DT } from '../core/clock.ts';
import { createFlightInput } from '../core/input.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { initObjectives } from '../mission/campaign.ts';
import { SUFFOLK_RETURN } from '../mission/campaignRunways.ts';
import { getMissionDefById } from '../mission/catalog.ts';
import type { MissionSession } from '../mission/session.ts';
import { damageSuffolkPanel } from '../mission/suffolkCombat.ts';
import { SUFFOLK_CONFIG as cfg, suffolkPhaseSpawn } from '../mission/suffolkConfig.ts';
import type { ScreenCallbacks } from '../ui/screens.ts';
import { chapterGym } from './chapterGym.ts';

const priorScore = getMissionDefById('prologue')!.objectives.length;

function stageImpact(session: MissionSession, low: boolean) {
  const { player } = session.state;
  const { x, z } = cfg.bullseye;
  Object.assign(player.pos, { x, z, y: cfg.diveRecoverMinAltitudeAgl + (low ? -15 : 30) });
  session.step(FIXED_DT, createFlightInput());
  session.step(FIXED_DT, { ...createFlightInput(), bomb: true });
  const bomb = session.suffolk.combat.bombs.items.find(item => item.active)!;
  Object.assign(bomb.pos, { x, z, y: cfg.groundY });
  Object.assign(bomb.vel, { x: 0, y: -10, z: 0 });
  session.step(FIXED_DT, createFlightInput());
}

function stageCheckpoint(session: MissionSession, entry: string) {
  const { player } = session.state;
  const { combat } = session.suffolk;
  const tick = () => session.step(FIXED_DT, createFlightInput());
  const spawn = suffolkPhaseSpawn('WAYPOINTS');
  Object.assign(player, { isOnGround: false, takeoffMode: false, speed: spawn.speed, throttle: cfg.airborneSpawnThrottle });
  Object.assign(player.pos, { x: spawn.x, y: spawn.y, z: spawn.z });
  player.velocity.z = spawn.speed;
  tick();
  if (entry === 'gates') return;
  for (const { x, y, z } of cfg.navRings) {
    Object.assign(player.pos, { x, y, z });
    tick();
  }
  if (entry === 'boards') return;
  for (const panel of combat.panels.slice(0, cfg.gunneryRequired)) damageSuffolkPanel(combat, panel, panel.health);
  tick();
  if (entry === 'dive' || entry === 'low') return;
  stageImpact(session, false);
  if (entry === 'exit') return;
  const { x, y, z } = cfg.clearanceRing;
  Object.assign(player.pos, { x, y, z });
  tick();
}

function stageFlight(session: MissionSession, entry: string) {
  stageCheckpoint(session, entry);
  session.takeEvents();
  if (!session.continueFromMenu()) throw new Error('Falha ao carregar o treino de Suffolk');
  if (session.state.mission.screen === 'briefing') session.launchMission();
  const { player } = session.state;
  if (entry === 'low') stageImpact(session, true);
  if (entry === 'around') {
    player.pos.z = SUFFOLK_RETURN.endZ - 120;
    player.pos.y = SUFFOLK_RETURN.circuit[0].y;
    session.step(FIXED_DT, createFlightInput());
  }
  if (entry === 'stop') {
    const { center } = SUFFOLK_RETURN.runway;
    Object.assign(player.pos, center, { y: center.y + FLIGHT_CONFIG.wheelHeight });
    player.throttle = 0;
    session.step(FIXED_DT, createFlightInput());
  }
}

function result(session: MissionSession, staged: string) {
  const { mission, player } = session.state;
  if (mission.screen === 'briefing') return staged;
  const { flow, combat } = session.suffolk;
  const impact = combat.lastBullseyeImpact;
  const live = combat.bombs.items.filter(item => item.active).length;
  return [
    staged,
    `${mission.stateLabel} · ${mission.score} pts`,
    `Portões ${flow.nextRingIndex}/${cfg.ringsRequired} · Placas ${flow.panelsDestroyed}/${combat.panels.length}`,
    `Munição ${player.ammo} · Bombas ${combat.bombsRemaining}`,
    `Lançadas desde o início do trecho ${combat.stats.bombsDropped} · No ar ${live}`,
    impact ? `Último impacto ${impact.distance.toFixed(1)} m` : '',
    flow.bombDrop && !flow.bombDrop.recovered ? `Acerto · Suba a ${cfg.diveRecoverMinAltitudeAgl} m` : '',
    mission.objectives.completed.includes('suffolk_bomb') ? 'Bombardeio concluído' : '',
    flow.clearancePassed ? 'Saída liberada' : '',
    flow.landing.phase === 'go_around' ? `Arremetida · Trecho ${flow.landing.circuitLeg + 1}` : '',
    flow.phase === 'DEBRIEF' ? 'Parado na pista' : '',
  ].filter(Boolean).join('\n');
}

export function installSuffolkGym(
  session: MissionSession,
  actions: Pick<ScreenCallbacks, 'onLaunch' | 'onStart'>,
  snap: () => void,
) {
  let staged = '';
  return chapterGym(session, 'suffolk', 'Suffolk', `
    <div>Etapas anteriores simuladas, incluindo ${priorScore} pontos de Suzzara. A partir da saída, o impacto também é simulado.</div>
    <section>
      <button data-entry="orders">Ordens de voo</button>
      <button data-entry="takeoff">Decolagem</button>
      <button data-entry="gates">Portões costeiros</button>
      <button data-entry="boards">Tiro nas placas</button>
      <button data-entry="dive">Mira de bombardeio</button>
      <button data-entry="low">Impacto simulado em voo baixo</button>
      <button data-entry="exit">Portão de saída</button>
      <button data-entry="final">Aproximação final</button>
      <button data-entry="around">Arremetida</button>
      <button data-entry="stop">Toque simulado e parada</button>
    </section>
  `, entry => {
    session.newGame('suffolk');
    initObjectives(session.state);
    session.state.mission.score = priorScore;
    if (entry === 'takeoff') actions.onLaunch();
    else {
      if (entry !== 'orders') {
        session.launchMission();
        stageFlight(session, entry);
      }
      actions.onStart?.();
      snap();
    }
    const { mission } = session.state;
    staged = [
      `Simulação inicial · ${mission.score} pts`,
      entry === 'low' || mission.objectives.completed.includes('suffolk_bomb') ? 'Impacto simulado' : '',
      entry === 'stop' ? 'Toque simulado' : '',
    ].filter(Boolean).join('\n');
  }, () => result(session, staged));
}
