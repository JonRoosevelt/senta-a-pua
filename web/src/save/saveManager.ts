import { WORLD_CONFIG } from '../core/config.ts';
import { SAVE_TMP_SUFFIX, SAVE_VERSION, MAX_SAVE_BYTES, validateSaveSchema, validateAndNormalize } from './saveSchema.ts';
import type { SaveSnapshotV1 } from './saveSchema.ts';
import type { StorageAdapter } from './storage.ts';
import { CAMPAIGN_ORDER, MISSION_ID_PIAVE, MISSION_ID_SUFFOLK, isChapterId, nextChapterId, type ChapterId } from '../mission/catalog.ts';
import { stateFromIndex, type MissionState } from '../mission/states.ts';

export interface SaveManagerOptions {
  key?: string;
  now?: () => number;
  maxBytes?: number;
}

export interface SaveFileStatus {
  status: 'none' | 'valid' | 'invalid';
  fileExists: boolean;
  lastCheckpointId: string;
  lastCheckpointState: MissionState | '';
  savedAt: number | null;
  schemaVersion: number | null;
  completed: boolean;
  canContinue: boolean;
  isInvalid: boolean;
}

export class SaveManager {
  private readonly storage: StorageAdapter;
  private readonly storageKey: string;
  private readonly nowFn: () => number;
  private readonly maxBytes: number;
  private furthestChapter = 0;

  constructor(storage: StorageAdapter, options: SaveManagerOptions = {}) {
    this.storage = storage;
    this.storageKey = options.key ?? WORLD_CONFIG.storageKey;
    this.nowFn = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.maxBytes = options.maxBytes ?? MAX_SAVE_BYTES;
  }

  get key(): string {
    return this.storageKey;
  }

  get tmpKey(): string {
    return `${this.storageKey}${SAVE_TMP_SUFFIX}`;
  }

  nowSeconds(): number {
    return this.nowFn();
  }

  /** Atomic write: validate the temporary value before committing to the main key. */
  saveSnapshot(data: unknown): boolean {
    const errors = validateSaveSchema(data);
    if (errors.length > 0) return false;
    let json: string;
    try {
      json = JSON.stringify(data);
    } catch {
      return false;
    }
    if (json.length > this.maxBytes) return false;

    const fail = (): boolean => {
      try {
        this.storage.removeItem(this.tmpKey);
      } catch {
        // best effort cleanup of the scratch key
      }
      return false;
    };

    try {
      this.storage.setItem(this.tmpKey, json);
      const readBack = this.storage.getItem(this.tmpKey);
      if (readBack === null || readBack !== json) return fail();
      let parsed: unknown;
      try {
        parsed = JSON.parse(readBack);
      } catch {
        return fail();
      }
      if (!validateSaveSchema(parsed).length) {
        // structural pass on read-back; semantic checks are applied on load only
      } else {
        return fail();
      }
      this.storage.setItem(this.storageKey, json);
    } catch {
      return fail();
    }
    try {
      this.storage.removeItem(this.tmpKey);
    } catch {
      // The main write committed. Temporary-key cleanup is best effort.
    }
    return true;
  }

  private get unlockKey(): string {
    return `${this.storageKey}.chapters`;
  }

  private storedChapterIndex(): number {
    try {
      const chapter = this.storage.getItem(this.unlockKey);
      return isChapterId(chapter) ? CAMPAIGN_ORDER.indexOf(chapter) : 0;
    } catch {
      return 0;
    }
  }

  private rememberUnlockedChapters(snapshot: SaveSnapshotV1 | null): void {
    const stored = this.storedChapterIndex();
    let earned = 0;
    if (snapshot && isChapterId(snapshot.mission_id)) {
      earned = CAMPAIGN_ORDER.indexOf(snapshot.mission_id);
      if ((snapshot.mission_id === MISSION_ID_PIAVE && snapshot.campaign.completed) ||
          (snapshot.mission_id === MISSION_ID_SUFFOLK && snapshot.progress?.phase === 'SUFFOLK_DEBRIEF')) {
        earned += 1;
      }
    }
    this.furthestChapter = Math.max(this.furthestChapter, stored, earned);
    if (this.furthestChapter <= stored) return;
    try {
      this.storage.setItem(this.unlockKey, CAMPAIGN_ORDER[this.furthestChapter]!);
    } catch {
      // Keep earned chapters available until reload if storage is unavailable.
    }
  }

  getUnlockedChapters(): readonly ChapterId[] {
    this.rememberUnlockedChapters(this.loadSave());
    return CAMPAIGN_ORDER.slice(0, this.furthestChapter + 1);
  }

  unlockNextChapter(completed: ChapterId): void {
    const next = nextChapterId(completed);
    if (!next || this.getUnlockedChapters().at(-1) !== completed) return;
    this.furthestChapter = CAMPAIGN_ORDER.indexOf(next);
    this.rememberUnlockedChapters(null);
  }

  private readRaw(): string | null {
    try {
      return this.storage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  saveFileExists(): boolean {
    return this.readRaw() !== null;
  }

  getLastCheckpoint(): string {
    const snapshot = this.loadSave();
    return snapshot ? snapshot.checkpoint_id : '';
  }

  loadSave(_quiet = true): SaveSnapshotV1 | null {
    const raw = this.readRaw();
    if (raw === null || raw.trim().length === 0) return null;
    if (raw.length > this.maxBytes) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const result = validateAndNormalize(parsed);
    return result.ok ? result.snapshot : null;
  }

  load(): SaveSnapshotV1 | null {
    return this.loadSave();
  }

  hasSave(): boolean {
    if (!this.saveFileExists()) return false;
    const snapshot = this.loadSave();
    return snapshot !== null && snapshot.campaign.completed !== true;
  }

  deleteSave(): void {
    this.rememberUnlockedChapters(this.loadSave());
    try {
      this.storage.removeItem(this.storageKey);
    } catch {
      // storage may be unavailable; key simply stays absent
    }
    try {
      this.storage.removeItem(this.tmpKey);
    } catch {
      // best effort
    }
  }

  readStatus(rememberUnlocks = true): SaveFileStatus {
    const raw = this.readRaw();
    if (raw === null) {
      return {
        status: 'none',
        fileExists: false,
        lastCheckpointId: '',
        lastCheckpointState: '',
        savedAt: null,
        schemaVersion: null,
        completed: false,
        canContinue: false,
        isInvalid: false,
      };
    }
    const snapshot = this.loadSave();
    if (snapshot) {
      if (rememberUnlocks) this.rememberUnlockedChapters(snapshot);
      const completed = snapshot.campaign.completed === true;
      return {
        status: 'valid',
        fileExists: true,
        lastCheckpointId: snapshot.checkpoint_id,
        lastCheckpointState: snapshot.mission_id === MISSION_ID_SUFFOLK && snapshot.progress
          ? snapshot.progress.phase : stateFromIndex(snapshot.state) ?? '',
        savedAt: snapshot.saved_at,
        schemaVersion: snapshot.version,
        completed,
        canContinue: !completed || snapshot.mission_id === MISSION_ID_PIAVE,
        isInvalid: false,
      };
    }
    return {
      status: 'invalid',
      fileExists: true,
      lastCheckpointId: '',
      lastCheckpointState: '',
      savedAt: null,
      schemaVersion: null,
      completed: false,
      canContinue: false,
      isInvalid: true,
    };
  }

  get schemaVersion(): number {
    return SAVE_VERSION;
  }

  get storageKind(): StorageAdapter['kind'] {
    return this.storage.kind;
  }
}
