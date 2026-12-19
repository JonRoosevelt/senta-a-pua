import { WORLD_CONFIG } from '../core/config.ts';
import { SAVE_TMP_SUFFIX, SAVE_VERSION, MAX_SAVE_BYTES, validateSaveSchema, validateAndNormalize } from './saveSchema.ts';
import type { SaveSnapshotV1 } from './saveSchema.ts';
import type { StorageAdapter } from './storage.ts';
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

  /** Atomic write: tmp key -> read back & validate -> swap to main key -> verify -> drop tmp. */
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
      const verify = this.storage.getItem(this.storageKey);
      if (verify !== json) return fail();
      this.storage.removeItem(this.tmpKey);
      return true;
    } catch {
      return fail();
    }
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

  readStatus(): SaveFileStatus {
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
      const completed = snapshot.campaign.completed === true;
      return {
        status: 'valid',
        fileExists: true,
        lastCheckpointId: snapshot.checkpoint_id,
        lastCheckpointState: stateFromIndex(snapshot.state) ?? '',
        savedAt: snapshot.saved_at,
        schemaVersion: snapshot.version,
        completed,
        canContinue: !completed,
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
