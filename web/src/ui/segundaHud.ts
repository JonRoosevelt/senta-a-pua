import { Vector3, type PerspectiveCamera } from 'three';
import { SEGUNDA_TRAIN, segundaCarPoseAt } from '../combat/segundaTrain.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import {
  getControlHints,
  type ControllerBrand,
  type FlightControlScheme,
  type InputMode,
} from '../core/input.ts';
import { RAD_TO_DEG, distVec3 } from '../core/math.ts';
import type { GameState } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import { SEGUNDA_COPY, type SegundaSession } from '../mission/segundaSession.ts';
import { formatDistance, touchControlRects, type HudLabelRect, type HudOverlayData, type HudWaypoint } from './hudData.ts';
import { HUD_EDGE_PADDING_PX, projectGunSight, projectHudDirection, projectHudPoint } from './hudProjection.ts';

const MARKER_COPY = {
  intercept: 'LOCOMOTIVA',
  recover: 'LOCOMOTIVA',
  braking: 'TREM FREANDO',
  departure: 'SAÍDA LESTE',
  regain_exit: 'RETORNO À ROTA',
  pisa_runway: 'PISTA DE PISA',
};

const TASK_COPY = {
  intercept: SEGUNDA_COPY.intercept,
  recover: SEGUNDA_COPY.recover,
  braking: 'Locomotiva atingida. Cesse fogo.',
  departure: SEGUNDA_COPY.departure,
  regain_exit: 'Volte a oeste e refaça a saída',
  pisa_runway: '',
};

const SIGHT_COPY: Record<string, string> = {
  loco: 'LOCOMOTIVA',
  west_loco: 'LOCOMOTIVA',
  wagon_gun: 'CANHÃO · OPCIONAL',
  crossing_gun: 'CANHÃO · OPCIONAL',
};

const STOP_DETAIL = 'Trem parado';

export function tickStopDetail(session: SegundaSession, overlay: HudOverlayData, dt: number): void {
  if (overlay.task?.detail === STOP_DETAIL && !overlay.guidancePaused && !overlay.flakWarning &&
      overlay.playerHitAngleRad === undefined && !overlay.stall) {
    session.stopDetailSec = Math.max(0, session.stopDetailSec - dt);
  }
}

const TRAIN_MARKER_OFFSET_PX = 32;
const NOSE_CLEARANCE_PX = 50;
const TOUCH_MARKER_CLEARANCE_PX = 14;
const TOUCH_SIDE_INSET_PX = 44;

function engineRects(
  session: SegundaSession, camera: PerspectiveCamera, width: number, height: number,
): HudLabelRect[] {
  const rects: HudLabelRect[] = [];
  const point = new Vector3();
  const engine = SEGUNDA_TRAIN.cars[0];
  const halfWidth = SEGUNDA_TRAIN.hitHalfWidth;
  // R5 cab reaches 5.18 m above the rail.
  const roof = 5.2;
  camera.updateMatrixWorld();
  for (const train of [session.train, session.westTrain]) {
    if (train.departed && !train.identified) continue;
    const pose = segundaCarPoseAt(engine, train.headS, 0, train.id);
    const sin = Math.sin(pose.headingRad);
    const cos = Math.cos(pose.headingRad);
    const rect = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const x of [-halfWidth, halfWidth]) {
      for (const y of [0, roof]) {
        for (const z of [-engine.halfLength, engine.halfLength]) {
          point.set(pose.x + x * cos + z * sin, pose.y + y, pose.z - x * sin + z * cos).project(camera);
          if (point.z < -1 || point.z > 1) continue;
          const sx = (point.x + 1) * width / 2;
          const sy = (1 - point.y) * height / 2;
          rect.left = Math.min(rect.left, sx);
          rect.right = Math.max(rect.right, sx);
          rect.top = Math.min(rect.top, sy);
          rect.bottom = Math.max(rect.bottom, sy);
        }
      }
    }
    if (rect.left < width && rect.right > 0 && rect.top < height && rect.bottom > 0) rects.push(rect);
  }
  return rects;
}

export function buildSegundaHudOverlay(
  state: GameState,
  session: SegundaSession,
  camera: PerspectiveCamera,
  width: number,
  height: number,
  muted: boolean,
  mode: InputMode,
  brand: ControllerBrand,
  scheme: FlightControlScheme = 'classic',
): HudOverlayData {
  const { player, mission } = state;
  const guidance = session.getGuidance(player);
  const stopCount = session.requiredStops;
  const stopped = stopCount === 2;
  const discoveredAll = session.train.identified && session.westTrain.identified;
  const progress = discoveredAll ? `${stopCount}/2` : '';
  const search = session.searchTarget;
  const searchCue = session.getSearchCue(player);
  const pisaTask = session.getPisaTask(player);
  const stall = !player.isDead && !player.isOnGround && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6;
  const climbing = session.needsPullUp(player);
  const gunMode = session.fireAvailable && !session.breakingEast && !mission.paused && !player.isDead && !player.isOnGround;
  const gunSight = gunMode
    ? projectGunSight(session.gunAim, id => SIGHT_COPY[id] ?? 'VAGÃO', player, camera, width, height)
    : null;
  const compactTouch = mode === 'touch' && width <= 960 && height <= 430 && width > height;
  const lowEngine = gunMode && player.altitudeAgl < 40;
  const engines = lowEngine || (compactTouch && (guidance?.kind === 'intercept' || guidance?.kind === 'braking'))
    ? engineRects(session, camera, width, height)
    : [];
  let waypoint: HudWaypoint | null = null;
  if (guidance) {
    const dx = guidance.pos.x - player.pos.x;
    const dz = guidance.pos.z - player.pos.z;
    const bearingDeg = (Math.atan2(dx, -dz) * RAD_TO_DEG + 360) % 360;
    const point = projectHudPoint(guidance.pos, camera, width, height);
    const centerX = width / 2;
    const centerY = height / 2;
    const trackingTrain = guidance.kind === 'intercept' || guidance.kind === 'braking';
    const controls = mode === 'touch' ? touchControlRects(width, height) : [];
    // The control estimates include an 18px right inset. Phones can use 44px.
    const sideClearance = TOUCH_MARKER_CLEARANCE_PX + TOUCH_SIDE_INSET_PX - 18;
    const blockedControl = (x: number, y: number) => controls.find((rect) =>
      x >= rect.left - sideClearance && x <= rect.right + sideClearance && y > rect.top - TOUCH_MARKER_CLEARANCE_PX,
    );
    if (guidance.kind === 'recover' && point.onScreen) {
      const side = Math.sin((bearingDeg + player.rotationDeg.y) / RAD_TO_DEG) >= 0 ? 1 : -1;
      const edge = HUD_EDGE_PADDING_PX + (mode === 'touch' ? TOUCH_SIDE_INSET_PX : 0);
      point.x = centerX + side * Math.max(0, centerX - edge);
      point.y = centerY;
      point.angleRad = side * Math.PI / 2;
      point.onScreen = false;
    } else if (point.onScreen && (session.phase === 'climb' || session.phase === 'takeoff') &&
        Math.abs(point.x - centerX) < NOSE_CLEARANCE_PX) {
      point.y = Math.min(point.y, centerY - NOSE_CLEARANCE_PX);
    } else if (trackingTrain && point.onScreen) {
      const side = point.x < centerX ? -1 : 1;
      const shifted = (direction: number) => {
        const x = point.x + direction * TRAIN_MARKER_OFFSET_PX;
        if (point.y < centerY - NOSE_CLEARANCE_PX) return x;
        return direction < 0 ? Math.min(x, centerX - NOSE_CLEARANCE_PX) : Math.max(x, centerX + NOSE_CLEARANCE_PX);
      };
      const x = [shifted(side), shifted(-side)].find((x) =>
        x >= HUD_EDGE_PADDING_PX && x <= width - HUD_EDGE_PADDING_PX && !blockedControl(x, point.y),
      );
      if (x === undefined) point.onScreen = false;
      else point.x = x;
    }
    const control = blockedControl(point.x, point.y);
    if (control) {
      point.y = Math.max(HUD_EDGE_PADDING_PX, control.top - TOUCH_MARKER_CLEARANCE_PX);
      point.onScreen = false;
    }
    if (compactTouch && trackingTrain && !point.onScreen) {
      for (const engine of engines) {
        const clearance = TOUCH_MARKER_CLEARANCE_PX;
        if (point.x >= engine.left - clearance && point.x <= engine.right + clearance &&
            point.y <= engine.bottom + clearance) {
          point.y = Math.max(HUD_EDGE_PADDING_PX, Math.min(point.y, engine.top - clearance));
        }
      }
    }
    waypoint = {
      ...point,
      label: MARKER_COPY[guidance.kind],
      distanceM: distVec3(player.pos, guidance.pos),
      bearingDeg,
      labelHidden: true,
      variant: 'segunda',
      aimId: guidance.kind === 'intercept' ? (guidance.trainId === 'west' ? 'west_loco' : 'loco') : undefined,
    };
  }

  const aimLock = gunSight?.aligned ? {
    ...gunSight,
    firing: session.events.some((event) => event.type === 'volley'),
    labelHidden: true,
  } : null;

  const objectives = session.atPisa && !stopped ? []
    : searchCue ? [
        ...(stopCount ? [{ id: 'stop', label: STOP_DETAIL, done: true, detail: '' }] : []),
        { id: 'search', ...searchCue, done: false },
      ]
    : [
        { id: 'stop', label: discoveredAll ? 'Locomotivas paradas' : SEGUNDA_COPY.intercept, done: stopped, detail: progress },
        ...(discoveredAll ? [{ id: 'exit', label: SEGUNDA_COPY.departure, done: session.atPisa, detail: '' }] : []),
      ];
  const fireKey = getControlHints(mode, brand, scheme).rows.find(({ action }) => action === 'Metralhar')?.keys ?? 'FOGO';
  const radio = session.radio;
  const playerHit = !session.atPisa && !mission.paused && !player.isDead ? session.defenses?.playerHit : null;
  const order = radio?.key === 'hit' || radio?.key === 'stop' || radio?.key === 'stop_east';
  const caption = radio && (!radio.waitSec || order) && !mission.paused ? radio.text : '';
  const confirmation = session.stopDetailSec > 0 && stopCount === 1;
  const result = stopped ? '2 trens parados' : confirmation ? STOP_DETAIL
    : discoveredAll && stopCount ? '1 de 2 parados' : '';
  const lowMiss = player.altitudeAgl < 40 && (guidance?.kind === 'recover' || session.keepWestRecoveryPrompt);
  const optionalGun = gunSight?.id === 'wagon_gun' || gunSight?.id === 'crossing_gun';
  const evasion = guidance?.kind === 'departure' && player.altitudeAgl >= 40 &&
    (session.defenses?.wagon.engaged || session.defenses?.crossing.engaged) ? 'Varie o rumo' : '';
  const critical = optionalGun || order || confirmation || climbing || session.atPisa || stopped || guidance?.kind === 'recover' ||
    session.breakingEast || session.keepWestRecoveryPrompt ||
    (searchCue && searchCue.label !== SEGUNDA_COPY.searchNear && searchCue.label !== SEGUNDA_COPY.reacquire);
  let task: HudOverlayData['task'] = null;
  if (pisaTask) task = { label: pisaTask, detail: '' };
  else if (session.breakingEast) task = {
    label: player.altitudeAgl < 40 ? 'Puxe para cima e saia a leste' : SEGUNDA_COPY.departure,
    detail: evasion || 'Trem freando',
  };
  else if (climbing || lowMiss) task = {
    label: 'Puxe para cima', detail: lowMiss ? '40 m antes da curva' : stopped ? '75 m ou mais' : '',
  };
  else if (guidance?.kind === 'braking') task = { label: 'Trem freando', detail: 'Cesse fogo' };
  else if (searchCue) task = { ...searchCue, detail: searchCue.detail || result };
  else if (guidance && waypoint) {
    let label = TASK_COPY[guidance.kind];
    if (guidance.kind === 'intercept' && stopCount === 1) {
      label = session.keepWestRecoveryPrompt ? SEGUNDA_COPY.recover
        : guidance.trainId === 'west' ? 'Pare a locomotiva a oeste' : 'Pare a outra locomotiva';
    }
    const bypass = guidance.kind === 'departure' && guidance.detour ? 'Contorne pelo sul' : '';
    task = { label, detail: evasion || bypass || result || [progress, formatDistance(waypoint.distanceM)].filter(Boolean).join(' · ') };
  }
  return {
    segundaLowEngines: lowEngine ? engines : undefined,
    state: mission.state,
    stateLabel: mission.stateLabel,
    speedMph: Math.round(hudSpeedMph(player.speed)),
    altitudeM: Math.floor(Math.max(0, player.altitudeAgl)),
    throttle: player.throttle,
    ammo: player.ammo,
    maxAmmo: player.maxAmmo,
    bombs: 0,
    maxBombs: 0,
    health: player.health,
    maxHealth: player.maxHealth,
    radio: radio && caption ? {
      speaker: radio.speaker,
      text: caption,
      remainingSec: radio.remainingSec,
      durationSec: radio.durationSec,
    } : null,
    replaceTaskWithRadio: critical ? false : mode === 'touch' ? true : undefined,
    task,
    objectives,
    primaryObjectives: objectives,
    secondaryGroups: [],
    secondaryReveals: [],
    pilotsRemaining: mission.pilotsRemaining,
    pilotsTotal: WORLD_CONFIG.mission.totalPilots,
    deathsAtCheckpoint: mission.deathsAtCheckpoint,
    maxDeathsAtCheckpoint: mission.maxDeathsAtCheckpoint,
    outOfBounds: false,
    outOfBoundsCountdownSec: 0,
    returnHeadingDeg: 0,
    pilotLost: null,
    target: null,
    flakMarkers: [],
    aimLock,
    gunMode: gunMode && (guidance?.kind !== 'braking' || !!gunSight),
    gunSight,
    spotter: null,
    waypoint,
    secondary: [],
    tip: null,
    pauseInstruction: session.atPisa
      ? 'Use a manete para ajustar a potência. Na pista, corrija o rumo com o manche ou o leme.'
      : search === 'opening' ? 'Siga a fumaça até a origem. Mantenha a carga à vista.'
      : search === 'west' ? 'Procure a fumaça a oeste do canal. Mantenha a carga à vista.'
      : guidance?.kind === 'braking' ? TASK_COPY.braking
      : guidance?.kind === 'regain_exit' ? 'Volte para oeste e cruze de novo a 75 m ou mais.'
      : guidance?.kind === 'departure' ? 'Saia a leste a 75 m ou mais.'
      : lowMiss ? 'Suba até 40 m antes da curva.'
      : guidance?.kind === 'recover' ? 'Faça a curva e volte a alinhar com a locomotiva.'
      : guidance?.kind === 'intercept' ? `${fireKey} para metralhar. Ponha o ponto no círculo da locomotiva.`
      : '',
    guidancePaused: mission.paused,
    bombSight: null,
    flakWarning: !session.atPisa && !mission.paused && !player.isDead && !!session.defenses?.warning,
    playerHitAngleRad: playerHit ? projectHudDirection(playerHit.direction, camera) : undefined,
    hitMarker: session.hitMarkerSec > 0 && !mission.paused && !player.isDead,
    stall,
    dead: player.isDead,
    respawnSec: 0,
    banner: null,
    muted,
  };
}
