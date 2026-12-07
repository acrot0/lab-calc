import { useSyncExternalStore } from 'react';

export type LocaleId = 'zh' | 'en';

export type ThemeId =
  | 'system'
  | 'dark'
  | 'light'
  | 'warm'
  | 'nord'
  | 'classic'
  | 'catppuccin-latte'
  | 'catppuccin-mocha'
  | 'rose-pine'
  | 'rose-pine-dawn'
  | 'gruvbox-dark'
  | 'gruvbox'
  | 'gruvbox-light'
  | 'solarized-light'
  | 'solarized-dark';

export type DensityId = 'compact' | 'comfortable' | 'spacious';
export type IconStyleId = 'linear' | 'filled' | 'duotone';

export interface NavPreferences {
  readonly pinned: readonly string[];
  readonly hidden: readonly string[];
  readonly order: readonly string[];
  readonly collapsedGroups: readonly string[];
}

export interface CalcPosition {
  readonly x: number;
  readonly y: number;
}

export interface PreferencesState {
  readonly locale: LocaleId;
  readonly theme: ThemeId;
  readonly customAccent: string | null;
  /** Single canonical density setting — resolves SettingsMenu vs CustomisePanel drift. */
  readonly density: DensityId;
  readonly iconStyle: IconStyleId;
  readonly nav: NavPreferences;
  readonly autoSave: boolean;
  readonly calcPos: CalcPosition | null;
  readonly installDismissed: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFS_STORAGE_KEY = 'lab-calc.preferences.v3';

const LIGHT_THEMES = new Set<ThemeId>([
  'light',
  'warm',
  'classic',
  'catppuccin-latte',
  'rose-pine-dawn',
  'gruvbox-light',
  'solarized-light',
]);

const VALID_THEMES = new Set<ThemeId>([
  'system',
  'dark',
  'light',
  'warm',
  'nord',
  'classic',
  'catppuccin-latte',
  'catppuccin-mocha',
  'rose-pine',
  'rose-pine-dawn',
  'gruvbox-dark',
  'gruvbox',
  'gruvbox-light',
  'solarized-light',
  'solarized-dark',
]);

export const DENSITY_MULTIPLIERS: Record<DensityId, { readonly space: number; readonly type: number }> = {
  compact: { space: 0.82, type: 0.94 },
  comfortable: { space: 1, type: 1 },
  spacious: { space: 1.16, type: 1.04 },
};

export const DEFAULT_PREFERENCES: PreferencesState = {
  locale: 'zh',
  theme: 'system',
  customAccent: null,
  density: 'comfortable',
  iconStyle: 'linear',
  nav: {
    pinned: [],
    hidden: [],
    order: [],
    collapsedGroups: [],
  },
  autoSave: true,
  calcPos: null,
  installDismissed: false,
};

/** In-memory StorageLike fallback so no call ever crashes when localStorage is blocked. */
export function createMemoryStorage(initial?: Record<string, string>): StorageLike {
  const map = new Map<string, string>(initial ? Object.entries(initial) : []);
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

export function resolveSafeStorage(candidate?: StorageLike | null): StorageLike {
  try {
    const store = candidate ?? (typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined);
    if (!store) return createMemoryStorage();
    const probeKey = '__lc_prefs_probe__';
    store.setItem(probeKey, '1');
    store.removeItem(probeKey);
    return store;
  } catch {
    return createMemoryStorage();
  }
}

function isValidHex(hex: unknown): hex is string {
  return typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex.trim());
}

function sanitizeStringArray(val: unknown): readonly string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string' && item.trim() !== '' && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function sanitizePreferences(raw: unknown): PreferencesState {
  if (!raw || typeof raw !== 'object') return DEFAULT_PREFERENCES;
  const obj = raw as Record<string, unknown>;

  const locale: LocaleId = obj.locale === 'en' ? 'en' : 'zh';
  const theme: ThemeId = typeof obj.theme === 'string' && VALID_THEMES.has(obj.theme as ThemeId)
    ? (obj.theme as ThemeId)
    : DEFAULT_PREFERENCES.theme;
  const customAccent = isValidHex(obj.customAccent) ? obj.customAccent.trim().toLowerCase() : null;
  const density: DensityId =
    obj.density === 'compact' || obj.density === 'spacious' || obj.density === 'comfortable'
      ? obj.density
      : DEFAULT_PREFERENCES.density;
  const iconStyle: IconStyleId =
    obj.iconStyle === 'filled' || obj.iconStyle === 'duotone' || obj.iconStyle === 'linear'
      ? obj.iconStyle
      : DEFAULT_PREFERENCES.iconStyle;

  const rawNav = (obj.nav && typeof obj.nav === 'object' ? obj.nav : {}) as Record<string, unknown>;
  const nav: NavPreferences = {
    pinned: sanitizeStringArray(rawNav.pinned),
    hidden: sanitizeStringArray(rawNav.hidden),
    order: sanitizeStringArray(rawNav.order),
    collapsedGroups: sanitizeStringArray(rawNav.collapsedGroups),
  };

  let calcPos: CalcPosition | null = null;
  if (obj.calcPos && typeof obj.calcPos === 'object') {
    const pos = obj.calcPos as Record<string, unknown>;
    if (typeof pos.x === 'number' && Number.isFinite(pos.x) && typeof pos.y === 'number' && Number.isFinite(pos.y)) {
      calcPos = { x: pos.x, y: pos.y };
    }
  }

  return {
    locale,
    theme,
    customAccent,
    density,
    iconStyle,
    nav,
    autoSave: typeof obj.autoSave === 'boolean' ? obj.autoSave : DEFAULT_PREFERENCES.autoSave,
    calcPos,
    installDismissed: typeof obj.installDismissed === 'boolean' ? obj.installDismissed : false,
  };
}

export function resolveConcreteTheme(theme: ThemeId, osPrefersDark: boolean): Exclude<ThemeId, 'system'> {
  if (theme === 'system') return osPrefersDark ? 'dark' : 'light';
  return theme;
}

/** Apply active preferences cleanly to documentElement dataset & CSS custom properties. */
export function applyPreferencesToDom(state: PreferencesState, root?: HTMLElement | null): void {
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;

  let osDark = true;
  try {
    osDark = typeof globalThis.matchMedia === 'function'
      ? globalThis.matchMedia('(prefers-color-scheme: dark)').matches
      : true;
  } catch {
    osDark = true;
  }

  const resolved = resolveConcreteTheme(state.theme, osDark);
  const scheme = LIGHT_THEMES.has(resolved) ? 'light' : 'dark';
  const mult = DENSITY_MULTIPLIERS[state.density];

  el.lang = state.locale === 'zh' ? 'zh-CN' : 'en';
  el.dataset.theme = resolved;
  el.dataset.themePref = state.theme;
  el.dataset.themeScheme = scheme;
  el.dataset.density = state.density;
  el.dataset.iconStyle = state.iconStyle;

  el.style.setProperty('--density-space', String(mult.space));
  el.style.setProperty('--density-type', String(mult.type));
  el.style.setProperty('color-scheme', scheme);

  if (state.customAccent) {
    el.style.setProperty('--accent', state.customAccent);
  } else {
    el.style.removeProperty('--accent');
  }
}

export interface PreferencesStore {
  getSnapshot(): PreferencesState;
  subscribe(listener: () => void): () => void;
  update(patch: Partial<PreferencesState> | ((prev: PreferencesState) => PreferencesState)): void;
  setLocale(locale: LocaleId): void;
  setTheme(theme: ThemeId): void;
  setCustomAccent(hex: string | null): void;
  setDensity(density: DensityId): void;
  setIconStyle(iconStyle: IconStyleId): void;
  setNav(patch: Partial<NavPreferences>): void;
  setAutoSave(enabled: boolean): void;
  setCalcPos(pos: CalcPosition | null): void;
  dismissInstall(): void;
  reset(): void;
}

export function createPreferencesStore(storageCandidate?: StorageLike | null): PreferencesStore {
  const storage = resolveSafeStorage(storageCandidate);
  const listeners = new Set<() => void>();

  let state: PreferencesState = (() => {
    try {
      const raw = storage.getItem(PREFS_STORAGE_KEY);
      if (raw) return sanitizePreferences(JSON.parse(raw));
    } catch {
      // Ignore corrupt payloads and fall back to defaults.
    }
    return DEFAULT_PREFERENCES;
  })();

  const persist = (next: PreferencesState): void => {
    try {
      storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Keep running in memory when storage quota or policy blocks writes.
    }
  };

  const commit = (next: PreferencesState): void => {
    state = sanitizePreferences(next);
    persist(state);
    applyPreferencesToDom(state);
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: (patch) => {
      const next = typeof patch === 'function' ? patch(state) : { ...state, ...patch };
      commit(next);
    },
    setLocale: (locale) => commit({ ...state, locale }),
    setTheme: (theme) => commit({ ...state, theme }),
    setCustomAccent: (customAccent) => commit({ ...state, customAccent }),
    setDensity: (density) => commit({ ...state, density }),
    setIconStyle: (iconStyle) => commit({ ...state, iconStyle }),
    setNav: (patch) => commit({ ...state, nav: { ...state.nav, ...patch } }),
    setAutoSave: (autoSave) => commit({ ...state, autoSave }),
    setCalcPos: (calcPos) => commit({ ...state, calcPos }),
    dismissInstall: () => commit({ ...state, installDismissed: true }),
    reset: () => commit(DEFAULT_PREFERENCES),
  };
}

export const preferencesStore = createPreferencesStore();

export function usePreferences(): PreferencesState {
  return useSyncExternalStore(
    preferencesStore.subscribe,
    preferencesStore.getSnapshot,
    () => DEFAULT_PREFERENCES,
  );
}

export function usePreferenceSelector<T>(selector: (state: PreferencesState) => T): T {
  return useSyncExternalStore(
    preferencesStore.subscribe,
    () => selector(preferencesStore.getSnapshot()),
    () => selector(DEFAULT_PREFERENCES),
  );
}
