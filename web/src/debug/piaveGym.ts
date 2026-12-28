import { BOMB_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from '../combat/config.ts';
import { countDestroyedPillars, damagePillar, isBridgeDestroyed } from '../combat/targets.ts';
import { FIXED_DT } from '../core/clock.ts';
import { createFlightInput } from '../core/input.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { initObjectives } from '../mission/campaign.ts';
import { PIAVE_RETURN } from '../mission/campaignRunways.ts';
import {
  MISSION_ID_PIAVE,
  MISSION_ID_PROLOGUE,
  MISSION_ID_SUFFOLK,
  PIAVE_BRIDGE_OBJECTIVE,
  getMissionDefById,
} from '../mission/catalog.ts';
import { CheckpointRegistry, getPhaseRespawn } from '../mission/checkpoints.ts';
import { MISSION_FLOW_CONFIG } from '../mission/missionFlow.ts';
import type { MissionSession } from '../mission/session.ts';
import type { ScreenCallbacks } from '../ui/screens.ts';
import { chapterGym } from './chapterGym.ts';

const priorScore =
  getMissionDefById(MISSION_ID_PROLOGUE)!.objectives.length +
  getMissionDefById(MISSION_ID_SUFFOLK)!.objectives.length;

// Smallest full-volley ammo count that remains winnable with zero bombs against intact pillars.
export const PIAVE_GYM_LOW_AMMO =
  Math.ceil(
    (TARGETS_CONFIG.bridgeDestroyThreshold *
      Math.ceil(TARGETS_CONFIG.pillarHealth / WEAPONS_CONFIG.bulletDamage)) /
      WEAPONS_CONFIG.roundsPerVolley,
  ) * WEAPONS_CONFIG.roundsPerVolley;

function placeAirborne(
  session: MissionSession,
  pos: { x: number; y: number; z: number },
  yawDeg = 180,
) {
  const { player } = session.state;
  const speed = 60;
  const yawRad = (yawDeg * Math.PI) / 180;
  Object.assign(player, {
    isOnGround: false,
    takeoffMode: false,
    speed,
    throttle: 0.78,
    crashGraceTimer: FLIGHT_CONFIG.crashGraceSeconds,
  });
  Object.assign(player.pos, pos);
  Object.assign(player.rotationDeg, { x: 0, y: yawDeg, z: 0 });
  Object.assign(player.velocity, { x: -Math.sin(yawRad) * speed, y: 0, z: -Math.cos(yawRad) * speed });
}

function stageCheckpoint(session: MissionSession, entry: string) {
  const { combat, flow } = session;
  const tick = () => session.step(FIXED_DT, createFlightInput());
  placeAirborne(session, CheckpointRegistry.getById('form_up')!.spawnPosition);
  tick();
  placeAirborne(session, MISSION_FLOW_CONFIG.formationPoint);
  tick();
  placeAirborne(session, MISSION_FLOW_CONFIG.ipPoint);
  tick();
  if (entry === 'approach') return;
  placeAirborne(session, {
    x: TARGETS_CONFIG.bridgePos.x,
    y: 140,
    z: TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius,
  });
  tick();
  placeAirborne(session, {
    x: TARGETS_CONFIG.bridgePos.x,
    y: 140,
    z: TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius,
  });
  tick();
  if (entry === 'attack' || entry === 'ordnance') return;
  damagePillar(combat, combat.pillars[0]!, combat.pillars[0]!.maxHealth, 'bomb');
  combat.bombsRemaining = BOMB_CONFIG.count - 1;
  tick();
  if (entry === 'partial') return;
  damagePillar(combat, combat.pillars[1]!, combat.pillars[1]!.maxHealth, 'bomb');
  combat.bombsRemaining = 0;
  placeAirborne(session, getPhaseRespawn('EGRESS').position, 0);
  tick();
  flow.stateTimerSec = MISSION_FLOW_CONFIG.germanResponseDurationSec;
  tick();
  if (entry === 'egress') return;
  placeAirborne(session, { x: TARGETS_CONFIG.bridgePos.x, y: 145, z: MISSION_FLOW_CONFIG.egressExitZ }, 0);
  tick();
}

function stageFlight(session: MissionSession, entry: string) {
  stageCheckpoint(session, entry);
  session.takeEvents();
  if (!session.continueFromMenu()) throw new Error('Falha ao carregar o treino do Piave');
  if (session.state.mission.screen === 'briefing') session.launchMission();
  const { player } = session.state;
  if (entry === 'ordnance') {
    session.combat.bombsRemaining = 0;
    player.ammo = PIAVE_GYM_LOW_AMMO;
    session.step(FIXED_DT, createFlightInput());
  }
  if (entry === 'around') {
    player.pos.z = PIAVE_RETURN.endZ - 120;
    player.pos.y = PIAVE_RETURN.circuit[0].y;
    session.step(FIXED_DT, createFlightInput());
  }
  if (entry === 'stop') {
    const { center } = PIAVE_RETURN.runway;
    Object.assign(player.pos, center, { y: center.y + FLIGHT_CONFIG.wheelHeight });
    player.throttle = 0;
    session.step(FIXED_DT, createFlightInput());
  }
  session.takeEvents();
}

function result(session: MissionSession, staged: string) {
  const { mission, player } = session.state;
  if (mission.screen === 'briefing') return staged;
  const { flow, combat } = session;
  const pillars = countDestroyedPillars(combat);
  const bridge = isBridgeDestroyed(combat);
  const live = combat.bombs.items.filter(item => item.active).length;
  return [
    staged,
    `${mission.stateLabel} · ${mission.score} pts`,
    `Pilares ${pillars}/${combat.pillars.length} · Ponte ${bridge ? 'inoperante' : 'de pé'}`,
    `Munição ${player.ammo} · Bombas ${combat.bombsRemaining}`,
    `Lançadas desde o início do trecho ${combat.stats.bombsDropped} · No ar ${live}`,
    mission.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE) ? 'Ponte creditada' : '',
    mission.screen === 'out_of_ordnance' ? 'Munição esgotada' : '',
    flow.state === 'RETURN_TO_BASE' && flow.runwayReturn.phase === 'go_around'
      ? `Arremetida · Trecho ${flow.runwayReturn.circuitLeg + 1}` : '',
    flow.state === 'DEBRIEFING' ? 'Parado na pista' : '',
  ].filter(Boolean).join('\n');
}

export function installPiaveGym(
  session: MissionSession,
  actions: Pick<ScreenCallbacks, 'onLaunch' | 'onStart'>,
  snap: () => void,
) {
  let staged = '';
  return chapterGym(session, 'piave', 'Piave', `
    <div>Etapas anteriores simuladas, incluindo ${priorScore} pontos de Suzzara e Suffolk. Em parcial, esgotamento e retorno, o estado inicial de munição ou da ponte também é simulado.</div>
    <section>
      <button data-entry="orders">Ordens de voo</button>
      <button data-entry="takeoff">Decolagem</button>
      <button data-entry="approach">Aproximação da ponte</button>
      <button data-entry="attack">Ataque à ponte</button>
      <button data-entry="partial">1 pilar derrubado</button>
      <button data-entry="ordnance">Pouca munição</button>
      <button data-entry="egress">Romper contato</button>
      <button data-entry="final">Aproximação final</button>
      <button data-entry="around">Arremetida</button>
      <button data-entry="stop">Toque simulado e parada</button>
    </section>
  `, entry => {
    session.newGame(MISSION_ID_PIAVE);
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
      entry === 'partial' ? '1 pilar simulado' : '',
      entry === 'ordnance' ? 'Munição reduzida simulada' : '',
      mission.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE) ? 'Ponte destruída simulada' : '',
      entry === 'stop' ? 'Toque simulado' : '',
    ].filter(Boolean).join('\n');
  }, () => result(session, staged));
}
