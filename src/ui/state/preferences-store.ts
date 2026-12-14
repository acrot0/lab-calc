import { createContext, useContext, useSyncExternalStore } from 'react';
import { resolveSafeStorage, type StorageLike } from '../../runtime/browser-storage';
import { migrateOverrides, loadOverrides } from '../custom-theme.mjs';
import { DENSITY_SCALE, loadDensity } from '../density.mjs';
import { loadIconStyle } from '../icon-style.mjs';
import { detectLocale, loadLocale } from '../i18n.mjs';
import { loadTheme, THEMES } from '../theme.mjs';
import { loadNav, clampBar, reconcile, BAR_SIZE } from '../nav-order.mjs';
import { loadTemplate, resolveTemplate } from '../field-template.mjs';
export { createMemoryStorage, resolveSafeStorage, type StorageLike } from '../../runtime/browser-storage';

export type LocaleId = 'zh' | 'en';

export type ThemeId =
  | 'system'
  | 'darkroom'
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
  readonly size: number;
  readonly collapsedGroups: readonly string[];
}

export interface CalcPosition {
  readonly x: number;
  readonly y: number;
}

export interface PreferencesState {
  readonly locale: LocaleId;
  readonly glove: boolean;
  readonly sound: boolean;
  readonly theme: ThemeId;
  readonly customAccent: string | null;
  /** Single canonical density setting — resolves SettingsMenu vs CustomisePanel drift. */
  readonly density: DensityId;
  readonly iconStyle: IconStyleId;
  readonly nav: NavPreferences;
  readonly autoSave: boolean;
  readonly railOpen: boolean;
  readonly desktopShortcut: boolean;
  readonly onboardingDone: boolean;
  readonly calcPos: CalcPosition | null;
  readonly installDismissed: boolean;
  readonly disclaimerAccepted: boolean;
  readonly overrides: Readonly<Record<string, string>>;
  readonly fields: readonly unknown[];
}

export const PREFS_STORAGE_KEY = 'lab-calc.preferences.v3';

const LIGHT_THEMES = new Set<ThemeId>([
  'light',
  'warm',
  'classic',
  'catppuccin-latte',
  'rose-pine-dawn',
  'gruvbox-light',
  'solarized-light',
]);

export const DENSITY_MULTIPLIERS = DENSITY_SCALE;

export const DEFAULT_PREFERENCES: PreferencesState = {
  locale: 'zh',
  glove: false, sound: false,
  theme: 'system',
  customAccent: null,
  density: 'comfortable',
  iconStyle: 'linear',
  nav: {
    pinned: [],
    hidden: [],
    order: [],
    size: BAR_SIZE,
    collapsedGroups: [],
  },
  autoSave: false,
  railOpen: false,
  desktopShortcut: false,
  onboardingDone: false,
  calcPos: null,
  installDismissed: false,
  disclaimerAccepted: false,
  overrides: {},
  fields: [],
};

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

function sanitizePreferences(raw: unknown, defaults = DEFAULT_PREFERENCES, allIds: readonly string[] = []): PreferencesState {
  const obj = raw && typeof raw === 'object' ? { ...defaults, ...raw } as Record<string, unknown> : { ...defaults };

  const locale: LocaleId = obj.locale === 'en' ? 'en' : 'zh';
  const theme: ThemeId = typeof obj.theme === 'string' && Object.hasOwn(THEMES, obj.theme)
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
    order: allIds.length > 0 ? reconcile(rawNav.order, allIds) : sanitizeStringArray(rawNav.order),
    size: clampBar(rawNav.size),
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
    glove: obj.glove === true, sound: obj.sound === true,
    theme,
    customAccent,
    density,
    iconStyle,
    nav,
    autoSave: typeof obj.autoSave === 'boolean' ? obj.autoSave : DEFAULT_PREFERENCES.autoSave,
    railOpen: obj.railOpen === true,
    desktopShortcut: obj.desktopShortcut === true,
    onboardingDone: obj.onboardingDone === true,
    calcPos,
    installDismissed: typeof obj.installDismissed === 'boolean' ? obj.installDismissed : false,
    disclaimerAccepted: obj.disclaimerAccepted === true,
    overrides: migrateOverrides(obj.overrides),
    fields: resolveTemplate(Array.isArray(obj.fields) ? obj.fields : []),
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
  el.dataset.ergonomics = state.glove ? 'glove' : 'normal';
  el.dataset.audio = state.sound ? 'on' : 'off';
  el.dataset.theme = resolved;
  el.dataset.themePref = state.theme;
  el.dataset.themeScheme = scheme;
  el.dataset.density = state.density;
  el.dataset.iconStyle = state.iconStyle;

  el.style.setProperty('--density-space', String(mult.space));
  el.style.setProperty('--density-type', String(mult.type));
  el.style.setProperty('color-scheme', scheme);

  if (resolved !== 'darkroom' && state.customAccent) {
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
  reload(): void;
  finishMigration(): void;
  reset(): void;
}

export function createPreferencesStore(storageCandidate?: StorageLike | null, allIds: readonly string[] = []): PreferencesStore {
  const storage = resolveSafeStorage(storageCandidate);
  const readable = storageCandidate ?? storage;
  const listeners = new Set<() => void>();

  let state: PreferencesState = (() => {
    const storageValue = (key: string) => {
      try { return readable.getItem(key); } catch { return null; }
    };
    const overrides = loadOverrides(readable) as Record<string, string>;
    const legacyDensity = overrides['--density'];
    delete overrides['--density'];
    const autoSave = storageValue('lab-calc.autoSave.v1');
    const legacy = sanitizePreferences({
      locale: detectLocale(globalThis.navigator?.language ?? '', loadLocale(readable)),
      theme: loadTheme(readable) ?? 'system',
      density: legacyDensity ?? loadDensity(readable),
      iconStyle: loadIconStyle(readable),
      nav: { ...DEFAULT_PREFERENCES.nav, ...loadNav(readable, allIds) },
      autoSave: autoSave === '1' || autoSave === 'true',
      installDismissed: storageValue('lab-calc.installDismissed.v1') === '1',
      disclaimerAccepted: storageValue('lab-calc.disclaimer-ack.v1') === '1',
      fields: loadTemplate(readable),
      overrides,
    }, DEFAULT_PREFERENCES, allIds);
    try {
      const raw = readable.getItem(PREFS_STORAGE_KEY);
      if (raw) return sanitizePreferences(JSON.parse(raw), legacy, allIds);
    } catch {
      // Ignore corrupt payloads and fall back to defaults.
    }
    return legacy;
  })();

  const persist = (next: PreferencesState): void => {
    try {
      storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Keep running in memory when storage quota or policy blocks writes.
    }
  };

  const commit = (next: PreferencesState): void => {
    const clean = sanitizePreferences(next, DEFAULT_PREFERENCES, allIds);
    state = {
      ...clean,
      nav: next.nav === state.nav ? state.nav : clean.nav,
      fields: next.fields === state.fields ? state.fields : clean.fields,
      overrides: next.overrides === state.overrides ? state.overrides : clean.overrides,
    };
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
    finishMigration: () => {
      try { if (storage.getItem(PREFS_STORAGE_KEY) === null) persist(state); }
      catch { /* The session keeps its loaded preferences. */ }
    },
    reload: () => {
      try {
        const raw = storage.getItem(PREFS_STORAGE_KEY);
        if (!raw) return;
        state = sanitizePreferences(JSON.parse(raw), state, allIds);
        for (const listener of listeners) listener();
      } catch {
        // Keep the current session when an external write cannot be read.
      }
    },
    reset: () => commit({ ...DEFAULT_PREFERENCES, nav: { ...DEFAULT_PREFERENCES.nav, order: allIds } }),
  };
}

export const preferencesStore = createPreferencesStore();
export const PreferencesScope = createContext<PreferencesStore>(preferencesStore);

export function usePreferencesStore(): PreferencesStore {
  return useContext(PreferencesScope);
}

export function usePreferences(): PreferencesState {
  const store = usePreferencesStore();
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}

export function usePreferenceSelector<T>(selector: (state: PreferencesState) => T): T {
  const store = usePreferencesStore();
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getSnapshot()),
    () => selector(store.getSnapshot()),
  );
}
