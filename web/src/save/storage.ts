export interface StorageAdapter {
  readonly kind: 'localStorage' | 'memory' | 'unavailable';
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

export class MemoryStorage implements StorageAdapter {
  readonly kind = 'memory' as const;
  private readonly data = new Map<string, string>();

  getItem(key: string): string | null {
    const value = this.data.get(key);
    return value === undefined ? null : value;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  keys(): string[] {
    return [...this.data.keys()];
  }

  dump(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.data) out[k] = v;
    return out;
  }

  restore(snapshot: Record<string, string>): void {
    this.data.clear();
    for (const k of Object.keys(snapshot)) this.data.set(k, snapshot[k]!);
  }
}
