import type * as THREE from 'three';
import { BOMB_CONFIG } from '../combat/config.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import {
  getControlHints,
  type ControllerBrand,
  type FlightControlScheme,
  type InputMode,
} from '../core/input.ts';
import { DEG_TO_RAD, wrapDegrees } from '../core/math.ts';
import type { ActiveMicroTip, MicroTipId } from '../core/spotterGuidance.ts';
import type { GameState, MissionState, Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import { bombReleaseState, predictBallisticImpact } from '../combat/weapons.ts';
import {
  countSuffolkPanelsDestroyed,
  suffolkGroundHeight,
  type SuffolkCombatState,
} from '../mission/suffolkCombat.ts';
import { SUFFOLK_FINAL_ENTRY_Z, SUFFOLK_RETURN } from '../mission/campaignRunways.ts';
import { runwayReturnTask } from '../mission/runwayReturn.ts';
import { SUFFOLK_CONFIG, SUFFOLK_STATE_BY_PHASE, type SuffolkPhase } from '../mission/suffolkConfig.ts';
import type { SuffolkFlowState } from '../mission/suffolkFlow.ts';
import { HUD_EDGE_PADDING_PX, projectGunSight, projectHudPoint } from './hudProjection.ts';
import type { HudObjectiveRow, HudOverlayData, HudWaypoint } from './hudData.ts';
import { bombReleaseCommand, bombReleaseReady, waypointLabelOverlapsTouchChrome } from './hudData.ts';

function hintKey(
  rows: ReadonlyArray<{ action: string; keys: string }>,
  ...actions: string[]
): string {
  for (const action of actions) {
    const row = rows.find((r) => r.action === action);
    if (row) return row.keys;
  }
  return '';
}

/** Phase-specific tutorial control hint text adapted to keyboard / gamepad / touch. */
export function getSuffolkHint(
  phase: SuffolkPhase,
  mode: InputMode = 'keyboard',
  brand: ControllerBrand = 'generic',
  scheme: FlightControlScheme = 'classic',
): string {
  const rows = getControlHints(mode, brand, scheme).rows;
  const pitch = hintKey(rows, 'Arfagem', 'Voar');
  const throttle = hintKey(rows, 'Manete');
  const fire = hintKey(rows, 'Metralhar');
  switch (phase) {
    case 'TAKEOFF':
      return `${throttle} acelera · ${pitch} sobe`;
    case 'WAYPOINTS':
      return 'Alinhe com o portão';
    case 'GUNNERY':
      return `${fire} · Use rajadas curtas`;
    case 'DIVE_BOMB':
      return 'Ponha o losango no círculo';
    case 'CLEARANCE':
      return 'Alinhe com o portão de liberação';
    default:
      return '';
  }
}

const SUFFOLK_LESSON_IDS: Partial<Record<SuffolkPhase, MicroTipId>> = {
  TAKEOFF: 'suffolkTakeoff',
  WAYPOINTS: 'suffolkWaypoints',
  GUNNERY: 'suffolkGunnery',
  DIVE_BOMB: 'suffolkBomb',
  CLEARANCE: 'suffolkClearance',
};

export interface SuffolkHudExtras {
  mode?: InputMode;
  brand?: ControllerBrand;
  scheme?: FlightControlScheme;
}

export function buildSuffolkHudOverlay(
  state: GameState,
  combat: SuffolkCombatState,
  flow: SuffolkFlowState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  respawnSec: number,
  muted = false,
  extras: SuffolkHudExtras = {},
): HudOverlayData {
  const player = state.player;
  const mode = extras.mode ?? 'keyboard';
  const brand = extras.brand ?? 'generic';
  const scheme = extras.scheme ?? 'classic';
  const phase = flow.phase;
  const cfg = SUFFOLK_CONFIG;
  const panelsDestroyed = Math.max(countSuffolkPanelsDestroyed(combat), state.mission.objectives.progress.suffolk_gunnery ?? 0);
  const onFinal = phase === 'FINAL';
  const landing = flow.landing;
  const homeLeg = onFinal && landing.phase === 'final' && player.pos.z > SUFFOLK_FINAL_ENTRY_Z;
  let landingTask = landing.phase === 'go_around' && landing.circuitLeg === 0
    ? 'Arremeta. Potência máxima e suba em frente'
    : runwayReturnTask(SUFFOLK_RETURN.runway, landing, player);
  if (mode === 'touch' && landing.phase === 'rollout') landingTask = 'Manete toda para baixo. Siga reto';
  if (homeLeg) {
    const target = SUFFOLK_RETURN.final.pos;
    const distance = player.pos.z - target.z;
    const headingError = Math.abs(wrapDegrees(player.rotationDeg.y - SUFFOLK_RETURN.runway.headingDeg));
    const glideHeight = target.y - distance * Math.tan(SUFFOLK_RETURN.final.pitch * DEG_TO_RAD);
    if (headingError >= 90) landingTask = 'Dê meia-volta rumo à pista';
    else if (headingError > FLIGHT_CONFIG.runway.maxHeadingErrorDeg ||
        Math.abs(player.pos.x - target.x) > SUFFOLK_RETURN.runway.width / 2) landingTask = 'Siga o marcador e alinhe com a pista';
    else if (player.pos.y > glideHeight) landingTask = 'Desça de leve para a aproximação';
    else if (player.speed > FLIGHT_CONFIG.runway.maxTouchdownSpeed) landingTask = 'Reduza para 300 MPH';
    else landingTask = 'Mantenha o rumo para a pista';
  }
  const hint = getSuffolkHint(phase, mode, brand, scheme);
  let tip: ActiveMicroTip | null = null;

  const objectives: HudObjectiveRow[] = [
    {
      id: 'suffolk_takeoff',
      label: 'Decolar da pista',
      done: phase !== 'TAKEOFF',
      detail: '',
    },
    {
      id: 'suffolk_rings',
      label: 'Passar pelos portões costeiros',
      done: flow.nextRingIndex >= cfg.ringsRequired && phase !== 'WAYPOINTS',
      detail: `${Math.min(flow.nextRingIndex, cfg.ringsRequired)}/${cfg.ringsRequired}`,
    },
    {
      id: 'suffolk_gunnery',
      label: 'Destruir alvos na faixa de tiro',
      done: panelsDestroyed >= cfg.gunneryRequired,
      detail: `${panelsDestroyed}/${cfg.gunneryTargets.length} (mín. ${cfg.gunneryRequired})`,
    },
    {
      id: 'suffolk_bomb',
      label: 'Bomba no círculo quadriculado',
      done: flow.bombDrop?.recovered ?? state.mission.objectives.completed.includes('suffolk_bomb'),
      detail: flow.bombDrop
        ? `${Math.round(flow.bombDrop.impact.distance)} m · ${flow.bombDrop.recovered ? 'recuperado' : `suba até ${cfg.diveRecoverMinAltitudeAgl} m`}`
        : state.mission.objectives.completed.includes('suffolk_bomb') ? 'Recuperado' : '0/1',
    },
    {
      id: 'suffolk_clearance',
      label: 'Portão de liberação',
      done: flow.clearancePassed,
      detail: '',
    },
    {
      id: 'suffolk_landing',
      label: 'Pousar e parar na pista',
      done: phase === 'DEBRIEF' || phase === 'DONE',
      detail: '',
    },
  ];

  const movingAway = (target: Pick<Vec3, 'x' | 'z'>) =>
    (player.pos.x - target.x) * player.velocity.x + (player.pos.z - target.z) * player.velocity.z > 0;
  const activeBomb = phase === 'DIVE_BOMB' ? combat.bombs.items.find((b) => b.active) : undefined;
  const lastImpact = combat.lastBullseyeImpact;
  const low = player.altitudeAgl < cfg.diveRecoverMinAltitudeAgl;
  const returnToCircle = lastImpact?.withinInner === false && combat.bombsRemaining > 0 &&
    (movingAway(cfg.bullseye) || (low && combat.timeSec - lastImpact.timeSec < cfg.bannerDefaultSec));
  let returnCue = '';
  let task = {
    TAKEOFF: { label: 'Decolar', detail: '' },
    WAYPOINTS: { label: 'Passar pelos portões', detail: objectives[1]!.detail },
    GUNNERY: { label: 'Destruir alvos', detail: `${Math.min(panelsDestroyed, cfg.gunneryRequired)}/${cfg.gunneryRequired}` },
    DIVE_BOMB: { label: 'Acertar o círculo', detail: '0/1' },
    CLEARANCE: { label: 'Passar pelo portão de liberação', detail: '' },
    FINAL: { label: landingTask, detail: '' },
    DEBRIEF: null,
    DONE: null,
  }[phase];

  let waypoint: HudWaypoint | null = null;
  const setWaypoint = (pos: Vec3, label: string): void => {
    const p = projectHudPoint(pos, camera, width, height);
    const dx = pos.x - player.pos.x;
    const dy = pos.y - player.pos.y;
    const dz = pos.z - player.pos.z;
    waypoint = {
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      angleRad: p.angleRad,
      distanceM: Math.hypot(dx, dy, dz),
      label,
      bearingDeg: ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360,
    };
  };
  if (phase === 'WAYPOINTS') {
    const ring = cfg.navRings[flow.nextRingIndex];
    if (ring) {
      setWaypoint(ring, `PORTÃO ${flow.nextRingIndex + 1}`);
      if (movingAway(ring)) returnCue = `Volte ao portão ${flow.nextRingIndex + 1}`;
    }
  } else if (phase === 'GUNNERY') {
    let best: Vec3 | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const panel of combat.panels) {
      if (panel.destroyed) continue;
      const d = Math.hypot(panel.pos.x - player.pos.x, panel.pos.y - player.pos.y, panel.pos.z - player.pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = panel.pos;
      }
    }
    if (best) {
      setWaypoint(best, 'FAIXA DE TIRO');
      if (movingAway(best)) {
        const remaining = cfg.gunneryRequired - panelsDestroyed;
        returnCue = 'Suba e volte à faixa';
        if (task) task.detail = remaining === 1 ? 'Falta 1' : `Faltam ${remaining}`;
      }
    }
  } else if (phase === 'DIVE_BOMB') {
    if (flow.bombDrop || activeBomb) {
      tip = { id: 'takeoff', text: 'Puxe para cima' };
      task = flow.bombDrop
        ? { label: 'Recuperar altitude', detail: `${cfg.diveRecoverMinAltitudeAgl} m` }
        : { label: 'Suba e aguarde o impacto', detail: '' };
    } else if (combat.bombsRemaining > 0) {
      if (returnToCircle) {
        returnCue = low ? 'Errou. Suba antes de voltar' : 'Errou. Volte ao círculo';
        if (task) task.detail = '';
      }
      if (!returnToCircle || !low) {
        setWaypoint({ x: cfg.bullseye.x, y: 0, z: cfg.bullseye.z }, 'CÍRCULO DE BOMBARDEIO');
      }
    }
  } else if (phase === 'CLEARANCE') {
    const ring = cfg.clearanceRing;
    setWaypoint({ x: ring.x, y: ring.y, z: ring.z }, 'PORTÃO DE LIBERAÇÃO');
  } else if (onFinal && !player.isDead) {
    if (homeLeg) setWaypoint(SUFFOLK_RETURN.final.pos, 'APROXIMAÇÃO');
    else if (landing.phase === 'final') setWaypoint(SUFFOLK_RETURN.runway.center, 'PISTA');
    if (landing.phase === 'go_around') setWaypoint(SUFFOLK_RETURN.circuit[landing.circuitLeg]!, 'CIRCUITO');
  }

  if (returnCue && task) task.label = returnCue;

  const gunSight = !onFinal && !player.isDead && !player.isOnGround && !state.mission.paused
    ? projectGunSight(combat.gunAim, () => 'ALVO', player, camera, width, height)
    : null;
  let aimLock: HudOverlayData['aimLock'] = null;
  if (combat.lockedTargetId && combat.lockedTargetPos) {
    const p = projectHudPoint(combat.lockedTargetPos, camera, width, height);
    aimLock = {
      id: combat.lockedTargetId,
      label: 'ALVO',
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      firing: combat.fireCooldownSec > 0,
    };
  }

  let bombSight: HudOverlayData['bombSight'] = null;
  // Only the bombing pass shows the predictive sight (no ghost IMPACTO label during rings/clearance).
  if (phase === 'DIVE_BOMB' && !player.isDead && !player.isOnGround && !flow.bombDrop && !returnCue) {
    let from: { pos: Vec3; vel: Vec3 } | null = null;
    if (activeBomb) {
      from = { pos: { ...activeBomb.pos }, vel: { ...activeBomb.vel } };
    } else if (combat.bombsRemaining > 0) {
      from = bombReleaseState(player);
    }
    if (from) {
      const impact = predictBallisticImpact(from.pos, from.vel, cfg.groundY, 20, suffolkGroundHeight);
      const margin = state.mission.touchAssist ? HUD_EDGE_PADDING_PX : undefined;
      const p = projectHudPoint(impact.pos, camera, width, height, margin, margin);
      const onTarget = Math.hypot(impact.pos.x - cfg.bullseye.x, impact.pos.z - cfg.bullseye.z) <=
        cfg.bullseyeQualifyRadius;
      bombSight = {
        x: p.x,
        y: p.y,
        onScreen: p.onScreen,
        angleRad: p.angleRad,
        onTarget,
        releaseCommand: state.mission.paused ? null : bombReleaseCommand('CÍRCULO', mode, brand, scheme),
        released: Boolean(activeBomb),
        timeSec: impact.timeSec,
        showImpactDiamond: true,
        showInFlightLabel: Boolean(activeBomb && onTarget),
      };
    }
  }

  const finalTime = flow.radio?.id === 'suf_final' ? flow.radio.durationSec - flow.radio.remainingSec : null;
  const radio = flow.radio && !flow.radio.waitSec && (finalTime === null || (finalTime >= 0.18 && finalTime < 3.233))
    ? {
        speaker: flow.radio.speaker,
        text: flow.radio.text,
        remainingSec: Math.max(0, flow.radio.remainingSec),
        durationSec: flow.radio.durationSec,
      }
    : null;
  const banner =
    flow.banner && flow.banner.remainingSec > 0 &&
    (flow.banner.title === 'BOMBA FORA DO ALVO' || flow.banner.title === 'BOMBARDEO' ||
      flow.banner.title === 'TREINAMENTO CONCLUÍDO' || flow.banner.title === 'FALHA AO SALVAR')
      ? { title: flow.banner.title, text: flow.banner.text, seq: flow.banner.seq }
      : null;
  const lessonId = SUFFOLK_LESSON_IDS[phase];
  const teachExercise = phase !== 'DIVE_BOMB' || (bombSight && !bombReleaseReady(bombSight));
  const lesson = lessonId && hint && !tip && !returnCue && !player.isDead && teachExercise ? { id: lessonId, text: hint } : null;
  const activeWaypoint = waypoint as HudWaypoint | null;
  if (activeWaypoint && bombSight && (activeWaypoint.onScreen || state.mission.touchAssist)) {
    activeWaypoint.labelHidden = true;
  } else if (activeWaypoint !== null && state.mission.touchAssist) {
    activeWaypoint.labelHidden = waypointLabelOverlapsTouchChrome(
      activeWaypoint,
      width,
      height,
      false,
    );
  }
  const stateEnum: MissionState = SUFFOLK_STATE_BY_PHASE[phase];
  return {
    state: stateEnum,
    stateLabel: state.mission.stateLabel,
    speedMph: Math.round(hudSpeedMph(player.speed)),
    altitudeM: Math.round(Math.max(0, player.altitudeAgl)),
    throttle: player.throttle,
    ammo: player.ammo,
    maxAmmo: player.maxAmmo,
    bombs: combat.bombsRemaining,
    maxBombs: BOMB_CONFIG.count,
    health: player.health,
    maxHealth: player.maxHealth,
    radio,
    task,
    compactReturn: Boolean(returnCue),
    objectives,
    primaryObjectives: objectives,
    secondaryGroups: [],
    secondaryReveals: [],
    pilotsRemaining: state.mission.pilotsRemaining,
    pilotsTotal: WORLD_CONFIG.mission.totalPilots,
    deathsAtCheckpoint: state.mission.deathsAtCheckpoint,
    maxDeathsAtCheckpoint: state.mission.maxDeathsAtCheckpoint,
    outOfBounds: false,
    outOfBoundsCountdownSec: 0,
    returnHeadingDeg: 0,
    pilotLost: null,
    target: null,
    flakMarkers: [],
    aimLock,
    gunMode: phase === 'GUNNERY' && !player.isOnGround,
    gunSight,
    spotter: null,
    waypoint: activeWaypoint,
    secondary: [],
    tip,
    lesson,
    pauseInstruction: onFinal
      ? mode === 'touch'
        ? 'Nivele as asas. Ao tocar, arraste a manete até embaixo. Se precisar, arremeta com potência máxima.'
        : 'Alinhe com a pista e nivele as asas. Ao tocar, leve a manete ao mínimo. Se precisar, arremeta com potência máxima.'
      : tip?.text ?? (returnCue || hint),
    criticalTip: tip !== null,
    bombSight,
    flakWarning: false,
    hitMarker: combat.hitMarkerSec > 0 && !player.isDead,
    stall: !player.isOnGround && !player.isDead && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6,
    dead: player.isDead,
    respawnSec: Math.max(0, respawnSec),
    banner,
    checkpointNotice: flow.banner?.title === 'Checkpoint' ? flow.banner.seq : undefined,
    muted,
  };
}
