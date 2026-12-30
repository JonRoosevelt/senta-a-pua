import { PerspectiveCamera, type Scene } from 'three';
import { segundaRailPoseAt } from '../combat/segundaRail.ts';
import { SEGUNDA_TRAIN } from '../combat/segundaTrain.ts';
import { resetCombatState } from '../combat/targets.ts';
import { createInitialGameState } from '../core/state.ts';
import { startMission } from '../mission/campaign.ts';
import { setChapter } from '../mission/chapter.ts';
import { getChapterCheckpointById } from '../mission/chapterCheckpoints.ts';
import { PISA_RUNWAY } from '../mission/segundaRunway.ts';
import type { SegundaEntry } from '../mission/segundaSession.ts';
import type { MissionSession } from '../mission/session.ts';
import './gym.css';

const stations = [
  ['takeoff', 'Pisa departure'], ['search', 'Verona search'],
  ['rail', 'Rail attack'], ['final', 'Pisa final'],
] as const;

export function enterStation(session: MissionSession, entry: SegundaEntry) {
  if (session.segundaLaunchStatus !== 'ready') return false;
  const { state } = session;
  const { touchAssist, invertPitch } = state.mission;
  Object.assign(state, createInitialGameState());
  Object.assign(state.mission, { touchAssist, invertPitch });
  state.save.storage = 'unavailable';
  setChapter(state, 'segunda');
  startMission(state);
  resetCombatState(session.combat);
  session.takeEvents();
  const id = entry === 'takeoff' || entry === 'final' ? entry : 'approach';
  return session.beginSegundaFlight(null, 'ready', getChapterCheckpointById('segunda_' + id)!, true, entry === 'rail');
}

type Mix = 'Full mix' | 'Radio solo' | 'Engine solo';
export function createMixer() {
  let buses: Record<Mix, GainNode> | undefined;
  let mode: Mix = 'Full mix';
  function select(next: Mix) {
    mode = next;
    if (!buses) return;
    for (const [name, bus] of Object.entries(buses)) {
      bus.gain.value = mode === 'Full mix' || name === mode ? 1 : 0;
    }
  }
  return {
    select,
    connect(ctx: AudioContext, output: GainNode) {
      const bus = () => {
        const node = ctx.createGain();
        node.connect(output);
        return node;
      };
      const engine = bus(), radio = bus(), other = bus();
      buses = { 'Full mix': other, 'Radio solo': radio, 'Engine solo': engine };
      select(mode);
      const ambience = ctx.createGain();
      ambience.connect(other);
      return { engine, radio, other, ambience };
    },
  };
}

export function bindVisibility(scene: Scene, chase: PerspectiveCamera) {
  const update = scene.onBeforeRender;
  scene.onBeforeRender = function (renderer, world, camera, ...rest) {
    if (camera !== chase) chase.updateMatrixWorld();
    update.call(this, renderer, world, chase, ...rest);
  };
}

export function installGym(session: MissionSession, actions: {
  pause: (open: boolean) => void;
  snap: () => void;
  retryAssets?: () => void;
  issues?: () => string;
  mist: (on: boolean) => void;
  mix: (mode: Mix) => void;
}) {
  const panel = document.createElement('dialog');
  const bar = document.createElement('div');
  panel.className = 'flight-gym';
  bar.className = 'flight-gym-bar';
  panel.setAttribute('aria-label', 'December flight gym');
  document.body.append(panel, bar);
  const status = document.createElement('output');
  panel.append(status);
  let current: SegundaEntry | undefined;
  let pendingTick: number | undefined;
  let mist = true;
  let observer = false;
  const view = new PerspectiveCamera(48, 1, 0.3, 16000);
  const button = (parent: HTMLElement, label: string, click: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = click;
    parent.append(b);
    return b;
  };
  function toggle(open: boolean) {
    actions.pause(open);
    bar.hidden = open;
    if (open) {
      bar.style.opacity = '';
      panel.showModal();
      (starts.find(b => b.getAttribute('aria-current') === 'true') ?? starts[0])?.focus();
    } else {
      panel.close();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
  }
  function launch(entry = current) {
    const start = performance.now();
    if (!entry || !enterStation(session, entry)) return;
    pendingTick = start;
    current = entry;
    starts.forEach((b, i) => b.setAttribute('aria-current', String(stations[i]![0] === current)));
    resume.disabled = repeat.disabled = hide.disabled = false;
    actions.snap();
    toggle(false);
  }
  const starts = stations.map(([entry, label], i) => button(panel, (i + 1) + ' · ' + label, () => launch(entry)));
  const repeat = button(panel, 'R · Repeat', () => launch());
  const resume = button(panel, 'Resume', () => toggle(false));
  const haze = button(panel, 'Mist on', () => {
    mist = !mist;
    actions.mist(mist);
    haze.textContent = mist ? 'Mist on' : 'Mist off';
  });
  const camera = button(panel, 'Observer', () => setObserver(!observer));
  function setObserver(on: boolean) {
    observer = on;
    camera.setAttribute('aria-pressed', String(on));
    session.segunda.clearLook();
  }
  const mixes = (['Full mix', 'Radio solo', 'Engine solo'] as const).map(mode => button(panel, mode, () => {
    actions.mix(mode);
    mixes.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === mode)));
  }));
  mixes[0]!.setAttribute('aria-pressed', 'true');
  const hide = button(panel, 'Hide labels', () => {
    toggle(false);
    bar.style.opacity = '0';
  });
  function exit() {
    const url = new URL(location.href);
    for (const key of ['gym', 'debug', 'fx', 'theatre']) url.searchParams.delete(key);
    location.replace(url.href);
  }
  button(panel, 'Exit gym', exit);
  button(bar, 'F9 · Gym', () => toggle(true));
  button(bar, 'Repeat', () => launch());
  // A second finger can release without a click while the first holds FOGO.
  let secondary: number | undefined;
  let suppressClick: number | undefined;
  bar.onpointerdown = event => {
    if (event.pointerType === 'touch' && !event.isPrimary) {
      secondary = suppressClick = event.pointerId;
    } else if (event.pointerId === suppressClick) suppressClick = undefined;
  };
  bar.onpointercancel = bar.onlostpointercapture = event => {
    if (event.pointerId === secondary) secondary = undefined;
  };
  bar.onpointerup = event => {
    if (event.pointerId !== secondary || !(event.target instanceof HTMLElement)) return;
    secondary = undefined;
    const rect = event.target.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) return;
    event.target.click();
  };
  bar.addEventListener('click', event => {
    if (event instanceof PointerEvent && event.pointerId === suppressClick) {
      event.stopPropagation();
      return;
    }
    if (bar.style.opacity !== '0') return;
    event.stopPropagation();
    toggle(true);
  }, true);
  repeat.disabled = resume.disabled = hide.disabled = true;
  panel.oncancel = event => {
    event.preventDefault();
    if (current) toggle(false);
  };
  window.addEventListener('keydown', event => {
    const index = Number(event.key) - 1;
    const shortcut = panel.open && panel.contains(document.activeElement) &&
      (event.code === 'KeyR' || starts[index]);
    if (event.code !== 'F9' && !shortcut) {
      if (panel.open) event.stopImmediatePropagation();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (shortcut) (event.code === 'KeyR' ? repeat : starts[index])?.click();
    else if (!panel.open || current) toggle(!panel.open);
  }, true);
  const issues = document.createElement('output');
  panel.append(issues);
  const retry = button(panel, 'Retry assets', () => {
    actions.retryAssets?.();
    if (session.segundaLaunchStatus !== 'ready') preload();
  });
  function preload() {
    const ready = session.segundaLaunchStatus;
    const loading = ready === 'loading' || ready === 'idle';
    starts.forEach(b => { b.disabled = ready !== 'ready'; });
    retry.hidden = loading;
    status.textContent = loading ? 'Loading December…' : ready === 'ready'
      ? 'December · F9' : 'December defenses unavailable.';
    if (loading) requestAnimationFrame(preload);
    else if (ready === 'ready') {
      performance.mark('gym-ready');
      starts[0]!.focus();
    }
  }
  toggle(true);
  preload();
  return {
    returnedToMenu() {
      if (panel.open) {
        const missing = actions.issues?.();
        const text = missing ? 'Unavailable · ' + missing : '';
        if (issues.textContent !== text) issues.textContent = text;
        issues.hidden = !missing;
      }
      if (!current || session.state.mission.screen !== 'menu') return false;
      exit();
      return true;
    },
    get choosing() { return panel.open; },
    tick(fire: boolean) {
      if (pendingTick !== undefined) {
        performance.measure('gym-first-tick', { start: pendingTick });
        pendingTick = undefined;
      }
      if (fire && observer) setObserver(false);
    },
    camera(aspect: number) {
      if (!observer || session.state.mission.screen !== 'mission') return;
      const { x, z } = PISA_RUNWAY.center;
      const rail = segundaRailPoseAt(SEGUNDA_TRAIN.startS + 160);
      if (session.segunda.atPisa) view.position.set(x + 38, 5, z + PISA_RUNWAY.length / 2 - 60);
      else view.position.set(rail.x + 45, rail.y + 12, rail.z);
      const p = session.state.player.pos;
      view.lookAt(p.x, p.y, p.z);
      view.aspect = aspect;
      view.updateProjectionMatrix();
      return view;
    },
  };
}
