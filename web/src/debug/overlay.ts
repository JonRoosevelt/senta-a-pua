import { WORLD_CONFIG } from '../core/config.ts';
import { CheckpointRegistry } from '../mission/checkpoints.ts';
import type { CheckpointHudView } from '../mission/session.ts';
import type { StatsSnapshot } from './stats.ts';

function pad4(n: number): string {
  return String(Math.round(n)).padStart(4, ' ');
}

export interface DebugOverlayOptions {
  onSelect: (checkpointId: string) => void;
  getCheckpointHud?: () => CheckpointHudView;
}

const QA_THROTTLE_MS = 250;

export class DebugOverlay {
  private readonly root: HTMLDivElement;
  private readonly hudPre: HTMLPreElement;
  private readonly selector: HTMLDivElement;
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly enabledIds: string[] = [];
  private readonly options: DebugOverlayOptions;
  private visible = true;
  private onMissionScreen = false;
  private lastQaRenderTs = 0;
  private lastQaLine = '';
  private lastFullText = '';
  private lastCheckpointRevision = -1;
  private checkpointLine = 'Checkpoint: — | Mortes: 0/3 | Save: não';
  private stateLine = 'State: —';
  private playerLine = 'Player: (   0,    0,    0),';
  private formationLine = '';
  private distanceLine = '';
  private radiusLine = '';
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;

  constructor(options: DebugOverlayOptions) {
    this.options = options;
    this.root = document.createElement('div');
    this.root.dataset.debug = 'root';
    Object.assign(this.root.style, {
      position: 'fixed',
      top: '24px',
      right: '24px',
      zIndex: '1000',
      background: 'rgba(30, 36, 43, 0.90)',
      border: '1.5px solid #e6dec8',
      borderRadius: '2px',
      padding: '10px 12px',
      color: '#e6dec8',
      fontFamily: "'JetBrains Mono', 'SFMono-Regular', ui-monospace, monospace",
      fontSize: '11px',
      lineHeight: '1.45',
      pointerEvents: 'auto',
      maxWidth: '520px',
      display: 'none',
    });

    this.hudPre = document.createElement('pre');
    this.hudPre.dataset.debug = 'hud';
    this.hudPre.style.margin = '0';
    this.hudPre.style.whiteSpace = 'pre-wrap';
    this.root.appendChild(this.hudPre);

    this.selector = document.createElement('div');
    this.selector.dataset.debug = 'selector';
    this.selector.setAttribute('role', 'listbox');
    this.selector.setAttribute('aria-label', 'Checkpoints');
    Object.assign(this.selector.style, {
      marginTop: '8px',
      paddingTop: '8px',
      borderTop: '1px solid rgba(230, 222, 200, 0.3)',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      minWidth: '220px',
    });

    const enabled = CheckpointRegistry.getEnabled();
    for (let i = 0; i < enabled.length; i += 1) {
      const def = enabled[i]!;
      this.enabledIds.push(def.id);
      const row = document.createElement('div');
      row.setAttribute('role', 'presentation');
      row.style.cssText = 'display: flex; align-items: center; gap: 6px;';
      const key = document.createElement('span');
      key.setAttribute('aria-hidden', 'true');
      key.textContent = String(i + 1);
      key.style.cssText = 'opacity: 0.6; font-size: 10px; min-width: 10px; text-align: right;';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.checkpointId = def.id;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');
      btn.style.cssText =
        'all: unset; flex: 1; cursor: pointer; padding: 3px 6px; border: 1px solid rgba(230,222,200,0.35); ' +
        'font-family: inherit; font-size: 11px; color: #e6dec8; background: rgba(230,222,200,0.05);';
      btn.textContent = def.displayName;
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.options.onSelect(def.id);
        btn.blur();
      });
      this.buttons.push(btn);
      row.append(key, btn);
      this.selector.appendChild(row);
    }
    this.root.appendChild(this.selector);
    document.body.appendChild(this.root);

    this.onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'F9') {
        if (event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        if (!this.onMissionScreen) return;
        this.visible = !this.visible;
        this.applyVisibility();
        return;
      }
      if (!this.visible || !this.onMissionScreen) return;
      const digit = this.digitIndex(event.code);
      if (digit === null) return;
      const id = this.enabledIds[digit];
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      this.options.onSelect(id);
    };
    this.onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'F9') {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });
  }

  private digitIndex(code: string): number | null {
    switch (code) {
      case 'Digit1':
      case 'Numpad1':
        return 0;
      case 'Digit2':
      case 'Numpad2':
        return 1;
      case 'Digit3':
      case 'Numpad3':
        return 2;
      case 'Digit4':
      case 'Numpad4':
        return 3;
      default:
        return null;
    }
  }

  isSelectorOpen(): boolean {
    return this.visible && this.onMissionScreen;
  }

  private applyVisibility(): void {
    const show = this.visible && this.onMissionScreen;
    this.root.style.display = show ? 'block' : 'none';
  }

  private refreshCheckpointLine(stats: StatsSnapshot): void {
    const view = this.options.getCheckpointHud?.();
    if (view) {
      if (view.revision !== this.lastCheckpointRevision) {
        this.lastCheckpointRevision = view.revision;
        const saveText = view.hasSave ? 'sim' : 'não';
        this.checkpointLine = `Checkpoint: ${view.displayName} | Mortes: ${view.deathsAtCheckpoint}/${view.maxDeathsAtCheckpoint} | Save: ${saveText}`;
      }
      return;
    }
    const m = stats.mission;
    const saveText = stats.save.status === 'valid' ? 'sim' : 'não';
    this.checkpointLine = `Checkpoint: ${m.checkpointLabel || '—'} | Mortes: ${m.deathsAtCheckpoint}/${m.maxDeathsAtCheckpoint} | Save: ${saveText}`;
  }

  update(stats: StatsSnapshot, nowMs: number): void {
    this.onMissionScreen = stats.mission.screen === 'mission';
    this.applyVisibility();
    if (!this.onMissionScreen || !this.visible) return;

    this.refreshCheckpointLine(stats);

    const m = stats.mission;
    const p = stats.player;
    const f = WORLD_CONFIG.landmarks.formationPoint;
    const px = p?.pos.x ?? 0;
    const py = p?.pos.y ?? 0;
    const pz = p?.pos.z ?? 0;
    const dist = Math.hypot(px - f.x, py - f.y, pz - f.z);

    let dirty = false;
    const stateLine = `State: ${m.stateLabel}`;
    if (stateLine !== this.stateLine) {
      this.stateLine = stateLine;
      dirty = true;
    }
    const playerLine = `Player: (${pad4(px)}, ${pad4(py)}, ${pad4(pz)}),`;
    if (playerLine !== this.playerLine) {
      this.playerLine = playerLine;
      dirty = true;
    }
    const formationLine = `Formation: (${pad4(f.x)}, ${pad4(f.y)}, ${pad4(f.z)}),`;
    if (formationLine !== this.formationLine) {
      this.formationLine = formationLine;
      dirty = true;
    }
    const distanceLine = `Distance: ${dist.toFixed(1)},`;
    if (distanceLine !== this.distanceLine) {
      this.distanceLine = distanceLine;
      dirty = true;
    }
    const radiusLine = `Radius: ${WORLD_CONFIG.landmarks.formationRadius.toFixed(1)}`;
    if (radiusLine !== this.radiusLine) {
      this.radiusLine = radiusLine;
      dirty = true;
    }

    if (nowMs - this.lastQaRenderTs >= QA_THROTTLE_MS) {
      this.lastQaRenderTs = nowMs;
      const perf = stats.perf;
      const qaLine =
        `[QA] FPS ${perf.fpsMean.toFixed(1)} | frame p50/p95/p99 ${perf.frameMsP50.toFixed(1)}/${perf.frameMsP95.toFixed(1)}/${perf.frameMsP99.toFixed(1)} ms | ` +
        `cpu p95 ${perf.cpuMsP95.toFixed(1)} ms | DC ${perf.drawCalls} | tris ${perf.triangles} | geo ${perf.geometries} | tex ${perf.textures}`;
      if (qaLine !== this.lastQaLine) {
        this.lastQaLine = qaLine;
        dirty = true;
      }
    }

    if (dirty) {
      const text =
        `${this.checkpointLine}\n${this.stateLine}\n${this.playerLine}\n${this.formationLine}\n${this.distanceLine}\n${this.radiusLine}\n${this.lastQaLine}`;
      if (text !== this.lastFullText) {
        this.lastFullText = text;
        this.hudPre.textContent = text;
      }
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown, { capture: true });
    window.removeEventListener('keyup', this.onKeyUp, { capture: true });
    this.root.remove();
  }
}
