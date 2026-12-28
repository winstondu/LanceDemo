/**
 * Where the phone keeps its identity. USER DECISION: nothing is persisted in the browser.
 * No localStorage, sessionStorage, IndexedDB, cookies or Cache API, anywhere in the app or
 * its libraries. The installation id, its secret, the session token and all app state live in
 * JavaScript memory only, so every browser tab is its own separate phone and a reload gives a
 * brand-new, unbound phone.
 *
 * The interface exists so a native build can swap in SecureStore later without touching callers.
 */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
  clear(): void;
}

export class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();
  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.values.set(key, value);
  }
  delete(key: string): void {
    this.values.delete(key);
  }
  clear(): void {
    this.values.clear();
  }
}

/** The one store of this tab. Memory only: see above. */
export const storage: KeyValueStore = new MemoryStore();
