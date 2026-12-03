import React, {
  createContext, useContext, useState, useEffect, useCallback, useMemo,
} from 'react';
import { flushSync } from 'react-dom';
import {
  detectTheme, resolveTheme, loadTheme, saveTheme, nextTheme, applyTheme, chromeColor,
  THEMES, THEME_GROUPS,
} from './theme.mjs';
import { PALETTES } from './palettes.mjs';
import {
  loadOverrides, saveOverrides, withOverride, clearOverride, emptyOverrides,
} from './custom-theme.mjs';
import { useI18n } from './LocaleContext.jsx';

const Ctx = createContext(null);

const prefersDark = () => (
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : undefined
);

function canViewTransition() {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') return false;
  const ds = document.documentElement?.dataset;
  if (ds?.motion === 'reduced' || ds?.motion === 'off') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  }
  return true;
}

export function ThemeProvider({ store, children }) {
  const [preference, setPreference] = useState(() => detectTheme(prefersDark(), store ? loadTheme(store) : null));
  const [osDark, setOsDark] = useState(prefersDark);
  /*
   * The user's token overrides.
   *
   * Held here rather than in the settings menu because `applyTheme` needs them
   * on every palette change — a user who customises the accent keeps it when
   * they switch palette, and that only works if both live in the same effect.
   */
  const [overrides, setOverrides] = useState(() => (store ? loadOverrides(store) : emptyOverrides()));

  // Follow the OS live: a user on "system" who flips their OS theme at dusk
  // should not have to reload the page.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => setOsDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved = resolveTheme(preference, osDark);

  useEffect(() => {
    applyTheme(
      typeof document !== 'undefined' ? document.documentElement : null,
      resolved,
      preference,
      overrides,
    );
    // The browser paints the mobile status bar from this tag, so leaving it at
    // the build-time default gives a Catppuccin theme a blue-black chrome.
    if (typeof document !== 'undefined') {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', chromeColor(resolved));
    }
  }, [resolved, preference, overrides]);

  useEffect(() => { if (store) saveTheme(store, preference); }, [store, preference]);
  /*
   * Gated the same way the history save is, and for the same reason: this
   * effect runs on mount, before the load has landed, and an ungated save
   * writes the empty initial value over whatever was stored. That bug cost the
   * history list its entire contents on every page load — see the note in
   * `App.jsx`.
   */
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (store) setOverrides(loadOverrides(store));
    setHydrated(true);
  }, [store]);
  useEffect(() => {
    if (!store || !hydrated) return;
    saveOverrides(store, overrides);
  }, [store, overrides, hydrated]);

  const setOverride = useCallback((key, value) => {
    setOverrides((prev) => (value === null ? clearOverride(prev, key) : withOverride(prev, key, value)));
  }, []);
  const resetOverrides = useCallback(() => setOverrides(emptyOverrides()), []);

  const setPreferenceWithTransition = useCallback((next, event) => {
    if (!canViewTransition()) {
      setPreference(next);
      return;
    }
    const root = document.documentElement;
    const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const h = typeof window !== 'undefined' ? window.innerHeight : 800;
    const x = typeof event?.clientX === 'number' && event.clientX > 0 ? event.clientX : w / 2;
    const y = typeof event?.clientY === 'number' && event.clientY > 0 ? event.clientY : h / 2;
    const maxR = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
    root.style.setProperty('--vt-x', `${Math.round(x)}px`);
    root.style.setProperty('--vt-y', `${Math.round(y)}px`);
    root.style.setProperty('--vt-r', `${Math.ceil(maxR)}px`);
    document.startViewTransition(() => {
      flushSync(() => {
        setPreference(next);
      });
    });
  }, []);

  const cycle = useCallback(() => setPreference((p) => nextTheme(p)), []);

  const value = useMemo(() => ({
    preference, resolved, setPreference: setPreferenceWithTransition, cycle, themes: THEMES,
    overrides, setOverride, resetOverrides,
  }), [preference, resolved, setPreferenceWithTransition, cycle, overrides, setOverride, resetOverrides]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme must be used inside a ThemeProvider');
  return v;
}

/** The label for a theme key in the current locale. */
export function labelOf(key, locale) {
  const t = THEMES[key];
  return t ? (locale === 'zh' ? t.zh : t.en) : key;
}

/**
 * A swatch showing a palette's own colours.
 *
 * Three bars — background, surface and accent — drawn from the palette
 * registry rather than from the active theme, so the menu shows what each
 * option *is* before it is chosen. A list of names alone asks the reader to
 * remember what "Catppuccin Mocha" looks like.
 */
function Swatch({ themeKey }) {
  const p = PALETTES[themeKey];
  if (!p) return <span className="swatch swatch-system" aria-hidden="true" />;
  const { tokens } = p;
  return (
    <span className="swatch" aria-hidden="true" style={{ background: tokens.bg }}>
      <span className="swatch-bar" style={{ background: tokens.surface3 }} />
      <span className="swatch-bar" style={{ background: tokens.accent }} />
    </span>
  );
}

/**
 * The theme list, rendered flat.
 *
 * The same list the menu shows, without the menu. It exists because the theme
 * picker now lives inside the settings popover, and a menu that opens a menu is
 * a thing to get wrong — the inner one has to close the outer one on an outside
 * click, and the two compete for the same Escape key. Flat, there is one
 * overlay and one Escape.
 *
 * Grouped by scheme, which is the distinction that matters most: a user looking
 * for a light theme should not have to read the dark ones to find it.
 */
export function ThemePicker() {
  const { preference, resolved, setPreference } = useTheme();
  const { locale, t } = useI18n();

  return (
    <>
      {THEME_GROUPS.map((group) => (
        <div className="theme-group" key={group.id}>
          <div className="theme-group-label">{t(`theme.group_${group.id}`)}</div>
          {group.keys.map((key) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={preference === key}
              className={`theme-item${preference === key ? ' is-on' : ''}`}
              key={key}
              onClick={(e) => setPreference(key, e)}
            >
              <Swatch themeKey={key === 'system' ? resolved : key} />
              <span className="theme-name">{labelOf(key, locale)}</span>
              {PALETTES[key]?.credit && (
                <span className="theme-credit">{PALETTES[key].credit}</span>
              )}
            </button>
          ))}
        </div>
      ))}
    </>
  );
}
