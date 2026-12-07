import { useSyncExternalStore } from 'react';
import { createMemoryStorage, resolveSafeStorage, type StorageLike } from './preferences-store';

export interface HistoryEntry {
  readonly id: string;
  readonly kind: string;
  readonly createdAt: string;
  readonly summary: string;
  readonly inputs: Record<string, unknown>;
  readonly outputs: Record<string, unknown>;
  readonly groupId?: string | null;
  readonly note?: string;
  readonly meta?: Record<string, string>;
  readonly deletedAt?: string | null;
}

export interface ExperimentGroup {
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly createdAt: string;
}

export interface FieldTemplateItem {
  readonly key: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly type: 'text' | 'number' | 'date' | 'select';
  readonly builtin?: boolean;
  readonly retired?: boolean;
  readonly options?: readonly string[];
  readonly maxLength?: number;
}

export interface CustomRecipe {
  readonly id: string;
  readonly name: string;
  readonly formula?: string;
  readonly molarMass?: number;
  readonly stockConcM?: number;
  readonly notes?: string;
  readonly updatedAt: string;
}

export interface PipetteProfile {
  readonly id: string;
  readonly label: string;
  readonly minUl: number;
  readonly maxUl: number;
  readonly systematicPct: number;
  readonly randomPct: number;
}

export interface HistoryState {
  readonly entries: readonly HistoryEntry[];
  readonly groups: readonly ExperimentGroup[];
  readonly fieldTemplate: readonly FieldTemplateItem[];
  readonly customRecipes: readonly CustomRecipe[];
  readonly activePipettes: readonly PipetteProfile[];
  readonly storageError: string | null;
}

export interface LedgerSnapshot {
  entries: readonly HistoryEntry[];
  groups: readonly ExperimentGroup[];
  fieldTemplate: readonly FieldTemplateItem[];
  customRecipes: readonly CustomRecipe[];
  activePipettes: readonly PipetteProfile[];
}

/** Injectable persistence adapter (localStorage, IndexedDB, Tauri SQLite, or in-memory test double). */
export interface LedgerAdapter {
  load(): Partial<LedgerSnapshot>;
  save(snapshot: LedgerSnapshot): boolean;
}

const LEDGER_KEY = 'lab-calc.ledger.v3';
const MAX_VISIBLE_ENTRIES = 500;
const MAX_TOMBSTONES = 300;
const MAX_NOTE_LENGTH = 500;

export const DEFAULT_FIELD_TEMPLATE: readonly FieldTemplateItem[] = [
  { key: 'experiment', builtin: true, type: 'text', label: { zh: '实验号', en: 'Experiment' }, maxLength: 60 },
  { key: 'purpose', builtin: true, type: 'text', label: { zh: '用途', en: 'Purpose' }, maxLength: 120 },
  { key: 'operator', builtin: true, type: 'text', label: { zh: '操作人', en: 'Operator' }, maxLength: 60 },
];

export const DEFAULT_PIPETTES: readonly PipetteProfile[] = [
  { id: 'p10', label: 'P10 (0.5–10 µL)', minUl: 0.5, maxUl: 10, systematicPct: 1.0, randomPct: 0.5 },
  { id: 'p200', label: 'P200 (20–200 µL)', minUl: 20, maxUl: 200, systematicPct: 0.8, randomPct: 0.3 },
  { id: 'p1000', label: 'P1000 (100–1000 µL)', minUl: 100, maxUl: 1000, systematicPct: 0.6, randomPct: 0.2 },
];

export const INITIAL_HISTORY_STATE: HistoryState = {
  entries: [],
  groups: [],
  fieldTemplate: DEFAULT_FIELD_TEMPLATE,
  customRecipes: [],
  activePipettes: DEFAULT_PIPETTES,
  storageError: null,
};

export function createStorageLedgerAdapter(storageCandidate?: StorageLike | null): LedgerAdapter {
  const storage = resolveSafeStorage(storageCandidate);
  return {
    load() {
      try {
        const raw = storage.getItem(LEDGER_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        return parsed as Partial<LedgerSnapshot>;
      } catch {
        return {};
      }
    },
    save(snapshot) {
      try {
        storage.setItem(LEDGER_KEY, JSON.stringify(snapshot));
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function createMemoryLedgerAdapter(initial: Partial<LedgerSnapshot> = {}): LedgerAdapter {
  const store = createMemoryStorage();
  if (Object.keys(initial).length > 0) {
    store.setItem(LEDGER_KEY, JSON.stringify(initial));
  }
  return createStorageLedgerAdapter(store);
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function capEntries(entries: readonly HistoryEntry[]): readonly HistoryEntry[] {
  const live: HistoryEntry[] = [];
  const tombstones: HistoryEntry[] = [];
  for (const item of entries) {
    if (item.deletedAt) {
      if (tombstones.length < MAX_TOMBSTONES) tombstones.push(item);
    } else if (live.length < MAX_VISIBLE_ENTRIES) {
      live.push(item);
    }
  }
  return [...live, ...tombstones];
}

export interface HistoryStore {
  getSnapshot(): HistoryState;
  subscribe(listener: () => void): () => void;
  setAdapter(adapter: LedgerAdapter): void;
  addEntry(input: Omit<HistoryEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): HistoryEntry;
  updateEntry(id: string, patch: Partial<Pick<HistoryEntry, 'note' | 'groupId' | 'meta'>>): void;
  softDeleteEntry(id: string): void;
  restoreEntry(id: string): void;
  clearEntries(): void;
  addGroup(name: string, note?: string): ExperimentGroup | null;
  removeGroup(groupId: string): void;
  setFieldTemplate(fields: readonly FieldTemplateItem[]): void;
  upsertCustomRecipe(recipe: Omit<CustomRecipe, 'id' | 'updatedAt'> & { id?: string }): CustomRecipe;
  removeCustomRecipe(id: string): void;
  setActivePipettes(pipettes: readonly PipetteProfile[]): void;
}

export function createHistoryStore(initialAdapter?: LedgerAdapter): HistoryStore {
  let adapter: LedgerAdapter = initialAdapter ?? createStorageLedgerAdapter();
  const listeners = new Set<() => void>();

  const hydrate = (src: LedgerAdapter): HistoryState => {
    const loaded = src.load();
    return {
      entries: Array.isArray(loaded.entries) ? capEntries(loaded.entries) : [],
      groups: Array.isArray(loaded.groups) ? loaded.groups : [],
      fieldTemplate:
        Array.isArray(loaded.fieldTemplate) && loaded.fieldTemplate.length > 0
          ? loaded.fieldTemplate
          : DEFAULT_FIELD_TEMPLATE,
      customRecipes: Array.isArray(loaded.customRecipes) ? loaded.customRecipes : [],
      activePipettes:
        Array.isArray(loaded.activePipettes) && loaded.activePipettes.length > 0
          ? loaded.activePipettes
          : DEFAULT_PIPETTES,
      storageError: null,
    };
  };

  let state: HistoryState = hydrate(adapter);

  const emit = (): void => {
    for (const listener of listeners) listener();
  };

  const commit = (next: Omit<HistoryState, 'storageError'>): void => {
    const snapshot: LedgerSnapshot = {
      entries: capEntries(next.entries),
      groups: next.groups,
      fieldTemplate: next.fieldTemplate,
      customRecipes: next.customRecipes,
      activePipettes: next.activePipettes,
    };
    const ok = adapter.save(snapshot);
    state = {
      ...snapshot,
      storageError: ok ? null : 'Storage write failed (quota or privacy mode); changes kept in memory.',
    };
    emit();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setAdapter: (nextAdapter) => {
      adapter = nextAdapter;
      state = hydrate(adapter);
      emit();
    },
    addEntry: (input) => {
      const entry: HistoryEntry = {
        ...input,
        id: input.id ?? makeId('rec'),
        createdAt: input.createdAt ?? new Date().toISOString(),
        note: input.note ? input.note.slice(0, MAX_NOTE_LENGTH) : undefined,
        deletedAt: null,
      };
      commit({ ...state, entries: [entry, ...state.entries] });
      return entry;
    },
    updateEntry: (id, patch) => {
      const nextEntries = state.entries.map((entry) => {
        if (entry.id !== id) return entry;
        return {
          ...entry,
          ...patch,
          note: patch.note !== undefined ? patch.note.slice(0, MAX_NOTE_LENGTH) : entry.note,
        };
      });
      commit({ ...state, entries: nextEntries });
    },
    softDeleteEntry: (id) => {
      const now = new Date().toISOString();
      const nextEntries = state.entries.map((entry) =>
        entry.id === id ? { ...entry, deletedAt: now } : entry,
      );
      commit({ ...state, entries: nextEntries });
    },
    restoreEntry: (id) => {
      const nextEntries = state.entries.map((entry) =>
        entry.id === id ? { ...entry, deletedAt: null } : entry,
      );
      commit({ ...state, entries: nextEntries });
    },
    clearEntries: () => {
      const now = new Date().toISOString();
      const nextEntries = state.entries.map((entry) =>
        entry.deletedAt ? entry : { ...entry, deletedAt: now },
      );
      commit({ ...state, entries: nextEntries });
    },
    addGroup: (rawName, note = '') => {
      const name = rawName.trim().slice(0, 80);
      if (!name) return null;
      const group: ExperimentGroup = {
        id: makeId('grp'),
        name,
        note: note.slice(0, 2000),
        createdAt: new Date().toISOString(),
      };
      commit({ ...state, groups: [...state.groups, group] });
      return group;
    },
    removeGroup: (groupId) => {
      // Deleting a group orphans records into ungrouped without destroying calculation history.
      const nextGroups = state.groups.filter((g) => g.id !== groupId);
      const nextEntries = state.entries.map((e) =>
        e.groupId === groupId ? { ...e, groupId: null } : e,
      );
      commit({ ...state, groups: nextGroups, entries: nextEntries });
    },
    setFieldTemplate: (fieldTemplate) => {
      commit({ ...state, fieldTemplate });
    },
    upsertCustomRecipe: (input) => {
      const recipe: CustomRecipe = {
        ...input,
        id: input.id ?? makeId('rcp'),
        updatedAt: new Date().toISOString(),
      };
      const exists = state.customRecipes.some((r) => r.id === recipe.id);
      const nextRecipes = exists
        ? state.customRecipes.map((r) => (r.id === recipe.id ? recipe : r))
        : [recipe, ...state.customRecipes];
      commit({ ...state, customRecipes: nextRecipes });
      return recipe;
    },
    removeCustomRecipe: (id) => {
      commit({ ...state, customRecipes: state.customRecipes.filter((r) => r.id !== id) });
    },
    setActivePipettes: (activePipettes) => {
      commit({ ...state, activePipettes });
    },
  };
}

export const historyStore = createHistoryStore();

export function useHistoryState(): HistoryState {
  return useSyncExternalStore(
    historyStore.subscribe,
    historyStore.getSnapshot,
    () => INITIAL_HISTORY_STATE,
  );
}

export function useHistorySelector<T>(selector: (state: HistoryState) => T): T {
  return useSyncExternalStore(
    historyStore.subscribe,
    () => selector(historyStore.getSnapshot()),
    () => selector(INITIAL_HISTORY_STATE),
  );
}
