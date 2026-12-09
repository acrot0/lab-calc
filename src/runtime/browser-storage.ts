export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function browserStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createMemoryStorage(initial?: Record<string, string>): StorageLike {
  const values = new Map(Object.entries(initial ?? {}));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

export function resolveSafeStorage(candidate?: StorageLike | null, probe = '__lc_prefs_probe__'): StorageLike {
  try {
    const store = candidate ?? browserStorage();
    if (store) {
      store.setItem(probe, '1');
      store.removeItem(probe);
      return store;
    }
  } catch {
    // Blocked storage must not make a calculator unusable.
  }
  return createMemoryStorage();
}
