import type { StorageAdapter } from '../save/storage.ts';

class BrowserLocalStorageAdapter implements StorageAdapter {
  readonly kind = 'localStorage' as const;

  getItem(key: string): string | null {
    return window.localStorage.getItem(key);
  }

  setItem(key: string, value: string): void {
    window.localStorage.setItem(key, value);
  }

  removeItem(key: string): void {
    window.localStorage.removeItem(key);
  }

  keys(): string[] {
    const out: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key !== null) out.push(key);
    }
    return out;
  }
}

class UnavailableStorage implements StorageAdapter {
  readonly kind = 'unavailable' as const;

  getItem(): string | null {
    return null;
  }

  setItem(): void {
    throw new Error('storage unavailable');
  }

  removeItem(): void {
    // no-op
  }

  keys(): string[] {
    return [];
  }
}

export function createBrowserStorageAdapter(): StorageAdapter {
  try {
    const probe = '__sap_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return new BrowserLocalStorageAdapter();
  } catch {
    return new UnavailableStorage();
  }
}
