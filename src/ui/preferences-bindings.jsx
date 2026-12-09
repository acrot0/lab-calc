import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import {
  createMemoryStorage, createPreferencesStore, PreferencesScope, PREFS_STORAGE_KEY,
  usePreferencesStore, usePreferenceSelector,
} from './state/preferences-store';
import { applyTheme, chromeColor, nextTheme, resolveTheme, THEMES } from './theme.mjs';
import { applyDensity } from './density.mjs';
import { applyMaterial } from './material.mjs';
import { applyIconStyle, nextIconStyle, STYLE_WEIGHT } from './icon-style.mjs';
import { emptyOverrides, withOverride, clearOverride } from './custom-theme.mjs';
import { BAR_SIZE, clampBar, moveItem } from './nav-order.mjs';
import { setTemplate } from './field-template.mjs';
import { makeTranslator } from './i18n.mjs';
import { zh } from './locales/zh.mjs';

const NO_TABS = [];
const DICTIONARY_CHANGES = new Set();
let english = null;
let englishLoading = null;
if (typeof process !== 'undefined' && process.env?.VITEST && process.getBuiltinModule) {
  const { createRequire } = process.getBuiltinModule('node:module');
  const require = createRequire(import.meta.url);
  english = require('./locales/en.mjs').en;
}
const subscribeDictionary = (listener) => {
  DICTIONARY_CHANGES.add(listener);
  return () => DICTIONARY_CHANGES.delete(listener);
};
const readEnglish = () => english;

function systemMatches(query) {
  try { return globalThis.matchMedia?.(query) ?? null; } catch { return null; }
}

function useSystemPreference(query) {
  const subscribe = useCallback((listener) => {
    const media = systemMatches(query);
    media?.addEventListener?.('change', listener);
    return () => media?.removeEventListener?.('change', listener);
  }, [query]);
  const snapshot = useCallback(() => systemMatches(query)?.matches ?? false, [query]);
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

function PreferencesEffects({ store, listenForChanges }) {
  const locale = usePreferenceSelector((state) => state.locale);
  const theme = useTheme();
  const density = usePreferenceSelector((state) => state.density);
  const icon = useIconStyleName();
  const { material } = useMaterial();
  const fields = usePreferenceSelector((state) => state.fields);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);
  useEffect(() => {
    applyTheme(document.documentElement, theme.resolved, theme.preference, theme.overrides);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', chromeColor(theme.resolved));
  }, [theme.resolved, theme.preference, theme.overrides]);
  useEffect(() => { applyDensity(document.documentElement, density); }, [density]);
  useEffect(() => { applyIconStyle(document.documentElement, icon); }, [icon]);
  useEffect(() => { applyMaterial(document.documentElement, material); }, [material]);
  useEffect(() => { setTemplate(fields); }, [fields]);
  useEffect(() => { store.finishMigration(); }, [store]);
  useEffect(() => {
    if (!listenForChanges) return undefined;
    const receive = (event) => { if (event.key === PREFS_STORAGE_KEY) store.reload(); };
    window.addEventListener('storage', receive);
    return () => window.removeEventListener('storage', receive);
  }, [store, listenForChanges]);
  return null;
}

export function PreferencesProvider({ children, store: legacy, allIds = NO_TABS }) {
  const store = useMemo(() => {
    const prefs = createPreferencesStore(legacy === null ? createMemoryStorage() : legacy, allIds);
    // Legacy history normalization needs the installed field definitions on its first read.
    setTemplate(prefs.getSnapshot().fields);
    return prefs;
  }, [legacy, allIds]);
  return (
    <PreferencesScope.Provider value={store}>
      <PreferencesEffects store={store} listenForChanges={legacy !== null} />
      {children}
    </PreferencesScope.Provider>
  );
}

export function useI18n() {
  const locale = usePreferenceSelector((state) => state.locale);
  const { setLocale } = usePreferencesStore();
  const en = useSyncExternalStore(subscribeDictionary, readEnglish, readEnglish);
  useEffect(() => {
    if (locale !== 'en' || english || englishLoading) return;
    englishLoading = import('./locales/en.mjs').then(({ en: dictionary }) => {
      english = dictionary;
      for (const listener of DICTIONARY_CHANGES) listener();
    }).catch(() => { englishLoading = null; });
  }, [locale]);
  const dict = locale === 'en' ? (en ?? zh) : zh;
  return useMemo(() => ({ locale, setLocale, dict, t: makeTranslator(dict, zh) }), [locale, setLocale, dict]);
}

export function useTheme() {
  const store = usePreferencesStore();
  const preference = usePreferenceSelector((state) => state.theme);
  const overrides = usePreferenceSelector((state) => state.overrides);
  const osDark = useSystemPreference('(prefers-color-scheme: dark)');
  const resolved = resolveTheme(preference, osDark);
  return useMemo(() => ({
    preference, resolved, themes: THEMES, overrides,
    setPreference: (next, event) => {
      const root = globalThis.document?.documentElement;
      if (!root || !document.startViewTransition || systemMatches('(prefers-reduced-motion: reduce)')?.matches ||
          ['reduced', 'off'].includes(root.dataset.motion)) {
        store.setTheme(next);
        return;
      }
      const x = event?.clientX > 0 ? event.clientX : innerWidth / 2;
      const y = event?.clientY > 0 ? event.clientY : innerHeight / 2;
      root.style.setProperty('--vt-x', `${Math.round(x)}px`);
      root.style.setProperty('--vt-y', `${Math.round(y)}px`);
      root.style.setProperty('--vt-r', `${Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)))}px`);
      document.startViewTransition(() => flushSync(() => store.setTheme(next)));
    },
    cycle: () => store.setTheme(nextTheme(store.getSnapshot().theme)),
    setOverride: (key, value) => store.update((previous) => ({
      ...previous,
      overrides: value === null ? clearOverride(previous.overrides, key) : withOverride(previous.overrides, key, value),
    })),
    resetOverrides: () => store.update({ overrides: emptyOverrides() }),
  }), [store, preference, resolved, overrides]);
}

/** @internal */
export function useMaterial() {
  const systemSolid = useSystemPreference('(prefers-reduced-transparency: reduce)');
  return { systemSolid, material: systemSolid ? 'solid' : 'frosted' };
}

export function useFields() {
  const store = usePreferencesStore();
  const fields = usePreferenceSelector((state) => state.fields);
  return useMemo(() => ({
    fields, active: fields.filter((field) => !field.retired),
    update: (next) => {
      const installed = setTemplate(next);
      store.update({ fields: installed });
      return installed;
    },
  }), [store, fields]);
}

export function useNavOrder() {
  const store = usePreferencesStore();
  const nav = usePreferenceSelector((state) => state.nav);
  return useMemo(() => ({
    ...nav,
    setOrder: (order) => store.setNav({ order }),
    move: (from, to) => store.setNav({ order: moveItem(store.getSnapshot().nav.order, from, to) }),
    setSize: (size) => store.setNav({ size: clampBar(size) }),
    reset: () => store.setNav({ order: [], size: BAR_SIZE }),
  }), [store, nav]);
}

/** @internal */
export function useIconStyleName() {
  return usePreferenceSelector((state) => state.iconStyle);
}

export function useIconWeight() {
  return STYLE_WEIGHT[useIconStyleName()];
}

export function useIconStyleToggle() {
  const { setIconStyle } = usePreferencesStore();
  const style = useIconStyleName();
  return { style, cycle: () => setIconStyle(nextIconStyle(style)) };
}
