import { useOverlayFocus } from '../use-overlay-focus.mjs';
import LabPackButton from './LabPackButton.jsx';
import { useExitPresence } from '../state/exit-presence.mjs';
import { useLedgerData } from '../state/ledger-data.jsx';
import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n, useTheme } from '../preferences-bindings.jsx';
import { ThemePicker, labelOf, IconStyleToggle } from '../preference-controls.jsx';


import { LocaleSelect } from './LocaleSelect.jsx';
import { SHORTCUTS } from '../shortcuts.mjs';
import CustomisePanel from './CustomisePanel.jsx';
import FieldsPanel from './FieldsPanel.jsx';
import { ALL_PIPETTE_IDS, normalizeActivePipettes } from '../../core/bench';
import { usePreferencesStore, usePreferenceSelector } from '../state/preferences-store';
import { isTauriRuntime } from '../../runtime/save-file';

const CANONICAL_DENSITIES = ['comfortable', 'compact', 'spacious'];

function nextCanonicalDensity(current) {
  const idx = CANONICAL_DENSITIES.indexOf(current);
  return CANONICAL_DENSITIES[(idx + 1) % CANONICAL_DENSITIES.length];
}

/*
 * The update control is loaded on demand, and only when this build can use it.
 *
 * The component imports `@tauri-apps/plugin-updater` dynamically, but the
 * component itself still has to be fetched — and on the web build that fetch is
 * a request for a chunk that does nothing. Gating on the build constant keeps
 * it out of the web bundle entirely.
 *
 * Declared here rather than at module scope so the constant is read at render,
 * which is also what makes it stubbable in a test.
 */
const UpdatePanel = lazy(() => import('./UpdatePanel.jsx'));
const ScientificCheck = lazy(() => import('./ScientificCheck.jsx'));

/**
 * The four preference controls, behind one button.
 *
 * ## Why they were moved off the bar
 *
 * They are settings, and they sat in the topbar at the same weight as the
 * calculator button — which is a tool the user reaches for constantly. A row of
 * four dropdowns that change once a session crowds out the one control that is
 * used every minute, and on a 390px phone the four of them took the entire
 * second line of the header before wrapping.
 *
 * ## Why a popover and not a page
 *
 * Four controls do not need a screen, and a settings screen would be a place
 * the user has to come back from. The popover closes on an outside click or
 * Escape, like every other overlay here.
 *
 * ## Why the controls themselves are unchanged
 *
 * The theme picker, the icon style, the density and the language each already
 * had their own behaviour, their own persistence and their own labels. This
 * groups them; it does not reimplement them. The theme picker is the one that
 * had to change shape — it opened its own menu, and a menu inside a menu is a
 * thing to get wrong — so it renders flat here.
 */
export default function SettingsMenu({ open, onOpenChange }) {
  const [showSelfCheck, setShowSelfCheck] = useState(false);
  const { t } = useI18n();
  const [selfOpen, setSelfOpen] = useState(false);
  // Closed by default: see the note on the theme block below.
  const [themeOpen, setThemeOpen] = useState(false);
  const autoSave = usePreferenceSelector((s) => s.autoSave);
  const desktopShortcut = usePreferenceSelector((s) => s.desktopShortcut);
  const [shortcutError, setShortcutError] = useState(null);
  const [shortcutRetry, retryShortcut] = useState(0);
  const preferencesStore = usePreferencesStore();
  const density = usePreferenceSelector((s) => s.density);
  const [activePipettes, savePipettes] = useLedgerData('activePipettes', normalizeActivePipettes);
  const { preference, overrides, setOverride } = useTheme();
  const { locale } = useI18n();
  useEffect(() => {
    if (!isTauriRuntime()) return undefined;
    let active = true;
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('set_bench_shortcut', { enabled: desktopShortcut }))
      .then(() => { if (active) setShortcutError(null); })
      .catch((error) => { if (active) setShortcutError(error?.code === 'unregister_failed' ? 'bench.shortcutReleaseFailed' : 'bench.shortcutUnavailable'); });
    return () => { active = false; };
  }, [desktopShortcut, shortcutRetry]);
  // Ensure legacy `--density` token overrides never clash with canonical `--density-space`/`--density-type`.
  useEffect(() => {
    if (overrides && '--density' in overrides) {
      const legacy = overrides['--density'];
      const mapped = legacy === 'compact' || legacy === 'spacious' ? legacy : 'comfortable';
      preferencesStore.setDensity(mapped);
      setOverride('--density', null);
    }
  }, [overrides, setOverride]);
  // "System" is shown as itself rather than as the palette it currently means:
  // the setting the user chose is "follow the system", and showing the concrete
  // colour would make the choice look like it had changed on its own.
  const themeLabel = labelOf(preference, locale);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  // The panel is a portal, so it is not inside `wrapRef` and a containment test
  // against the wrap alone treats every click on a control as an outside click.
  const panelRef = useRef(null);

  /*
   * Controlled when the parent passes a flag, self-managed otherwise.
   *
   * The parent needs to control it because `?` opens this panel from anywhere —
   * a shortcut that can only open a panel it does not own would have to reach
   * into the component. The fallback keeps the component usable on its own,
   * which is what a test that renders it in isolation needs.
   */
  const isControlled = onOpenChange !== undefined;
  const openState = isControlled ? open : selfOpen;
  const present = useExitPresence(openState);
  const setOpen = isControlled ? onOpenChange : setSelfOpen;
  useOverlayFocus(openState, panelRef, btnRef, 'select, button');

  /*
   * Where to put the panel on a wide screen.
   *
   * As a portal it is positioned against the viewport, so the button's own
   * coordinates have to be read — a `right: 0` relative to the topbar is no
   * longer available. Measured on open rather than on every render: the button
   * does not move while the panel is up, and re-reading it on scroll would be
   * work for nothing.
   *
   * Below the phone breakpoint the CSS ignores this and pins the panel to the
   * bottom of the screen, where a sheet belongs.
   */
  const [anchor, setAnchor] = useState(null);
  useEffect(() => {
    if (!openState) { setAnchor(null); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setAnchor({ top: r.bottom + 6, right: Math.max(8, globalThis.innerWidth - r.right) });
  }, [openState]);

  /*
   * Close on an outside press, not on any press that misses the button.
   *
   * The panel lives in a portal, so it is a sibling of `wrapRef`, not a child.
   * Testing containment against the wrap alone therefore classified every press
   * *inside* the panel as an outside press: `mousedown` fired first and closed
   * the panel, so the `click` that follows landed on a removed node and no
   * control ever responded. The panel was reachable only for the instant
   * between opening it and touching it.
   *
   * Listening on `mousedown` in the capture phase and testing both refs is what
   * makes the distinction the intent always was: the button toggles, the panel
   * keeps its own clicks, and anything else dismisses.
   */
  useEffect(() => {
    if (!openState) return undefined;
    const onDown = (e) => {
      const target = e.target;
      if (wrapRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (e.key === 'Escape' && !e.defaultPrevented
        && (panelRef.current?.contains(target) || wrapRef.current?.contains(target))) setOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [openState, setOpen]);

  function toggleAutoSave() {
    const next = !autoSave;
    preferencesStore.setAutoSave(next);
  }

  function cycleDensity() {
    if (overrides && '--density' in overrides) setOverride('--density', null);
    preferencesStore.setDensity(nextCanonicalDensity(density));
  }

  const densityGap = density === 'compact' ? 1.5 : density === 'spacious' ? 4.5 : 3;

  function togglePipette(id) {
    void savePipettes((current) => {
      const enabled = current.includes(id);
      if (enabled && current.length <= 1) return current;
      return enabled ? current.filter((item) => item !== id)
        : ALL_PIPETTE_IDS.filter((item) => item === id || current.includes(item));
    });
  }

  return (
    <div className="settings-wrap" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={`control${openState ? ' is-on' : ''}`}
        onClick={(e) => { e.currentTarget.focus(); setOpen(!openState); }}
        aria-expanded={openState}
        aria-haspopup="dialog"
        title={t('app.settings')}
      >
        <Icons.settings size={ICON_SIZE.control} aria-hidden="true" />
        <span className="control-label">{t('app.settings')}</span>
      </button>

      {/*
        Rendered into `document.body`, not inside the topbar.

        `.topbar` has a `z-index`, which creates a stacking context — so a panel
        inside it is painted entirely within the topbar's layer, and no
        `z-index` on the panel itself can lift it above the phone's bottom
        navigation. Measured: the last row of the shortcut list was hit-tested
        as `BUTTON.mobile-nav-item`, i.e. the bar was painting over the sheet.

        As a portal the panel is a sibling of the topbar, where its own
        `z-index` is what decides. The click-outside check has to test the panel
        as well as the wrap for that reason — see the effect above.
      */}
      {present && createPortal(
        <div
          ref={panelRef}
          className="settings-menu"
          data-exiting={!openState || undefined}
          inert={!openState}
          aria-hidden={!openState}
          role="dialog"
          aria-label={t('app.settings')}
          style={anchor ? { top: anchor.top, right: anchor.right } : undefined}
        >
          <div className="settings-row">
            <span className="settings-label">{t('app.setLang')}</span>
            <LocaleSelect />
          </div>
          <div className="settings-row"><LabPackButton /></div>
          {isTauriRuntime() && (
            <div className="settings-row">
              <button type="button" className="control" aria-pressed={desktopShortcut && !shortcutError}
                onClick={() => {
                  if (shortcutError) retryShortcut((n) => n + 1);
                  else preferencesStore.update({ desktopShortcut: !desktopShortcut });
                  setShortcutError(null);
                }}>
                {t('bench.shortcut')}
              </button>
              {shortcutError && <span role="status">{t(shortcutError)}</span>}
            </div>
          )}
          <div className="settings-row">
            <span className="settings-label">{t('app.setIcons')}</span>
            <IconStyleToggle />
          </div>
          <div className="settings-row">
            <span className="settings-label">{t('app.setDensity')}</span>
            <button
              type="button"
              className="control"
              onClick={cycleDensity}
              title={t('density.switch')}
            >
              <svg width={ICON_SIZE.control} height={ICON_SIZE.control} viewBox="0 0 16 16" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <rect
                    key={i}
                    x="2"
                    y={3 + i * (densityGap + 1.6)}
                    width="12"
                    height="1.6"
                    rx="0.8"
                    fill="currentColor"
                  />
                ))}
              </svg>
              <span className="control-label">{t(`density.${density}`)}</span>
            </button>
          </div>
          <p className="settings-note">{t('app.densityNote')}</p>
          <details className="moat-provenance" onToggle={(event) => setShowSelfCheck(event.currentTarget.open)}>
            <summary>{t('moat.certificate')}</summary>
            {showSelfCheck && <Suspense fallback={null}><ScientificCheck /></Suspense>}
          </details>
          <div className="settings-row">
            <span className="settings-label">{t('app.setAutoSave')}</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoSave}
              className={`seg-btn settings-switch${autoSave ? ' is-on' : ''}`}
              onClick={toggleAutoSave}
            >
              {autoSave ? t('app.autoSaveOn') : t('app.autoSaveOff')}
            </button>
          </div>

          {/*
            The update row, desktop only.

            Rendered here rather than as its own screen because it is one
            setting among six, and because the user asked for an app that does
            not interrupt — a control they have to go looking for is the point.
            `Suspense` with a null fallback: the chunk is a few hundred bytes
            and the row appearing a frame late is invisible, while a spinner
            where a settings row will be is not.
          */}
          {typeof __TAURI_UPDATER__ !== 'undefined' && __TAURI_UPDATER__ && (
            <Suspense fallback={null}>
              <UpdatePanel />
            </Suspense>
          )}

          {/*
            The theme list, behind a disclosure.

            Eleven themes is most of the panel's height, and left open it pushed
            the shortcut list below the fold — so a user opening the settings to
            read the shortcuts had to scroll past a list of colours they did not
            come for. Closed, the panel fits without scrolling and every setting
            is visible at once; the current theme is on the button, so the
            closed state still says what is chosen.
          */}
          <div className="settings-block">
            <button
              type="button"
              className="settings-block-toggle"
              aria-expanded={themeOpen}
              onClick={() => setThemeOpen((v) => !v)}
            >
              <span className="settings-label">{t('app.setTheme')}</span>
              <span className="settings-current">{themeLabel}</span>
              <Icons.caret size={ICON_SIZE.inline} className="caret" aria-hidden="true" />
            </button>
            {themeOpen && <ThemePicker />}
          </div>

          {/*
            Customisation, directly under the theme list it layers on top of.
            Above the shortcut list because it is a setting and the shortcuts
            are reference material — the panel's own ordering rule.
          */}
          <CustomisePanel />

          {/*
            The record fields, under the customisation it is a second instance
            of: both change how the app looks or what it asks for, rather than
            what it computes.
          */}
          <FieldsPanel />

          <div className="settings-section">
            <div className="settings-section-head">
              <span className="settings-label">{t('app.setPipettes')}</span>
              <span className="settings-current">{activePipettes.join(' · ')}</span>
            </div>
            <div className="chip-row settings-pipette-rack" role="group" aria-label={t('app.setPipettes')}>
              {ALL_PIPETTE_IDS.map((id) => {
                const isOn = activePipettes.includes(id);
                const isLast = isOn && activePipettes.length <= 1;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`chip settings-pipette-chip${isOn ? ' is-on' : ''}`}
                    aria-pressed={isOn}
                    disabled={isLast}
                    onClick={() => togglePipette(id)}
                  >
                    {id}
                  </button>
                );
              })}
            </div>
            <p className="settings-note">{t('app.pipettesNote')}</p>
          </div>

          {/*
            The shortcut list.

            Here rather than in a help screen of its own: the settings popover
            is already the place a user goes to find out what the app can do,
            and a list of six keys does not need a screen. Reading it from
            `shortcuts.mjs` is what keeps it honest — the same table the handler
            matches against, so a shortcut that stops working disappears from
            the list at the same time.
          */}
          <div className="settings-shortcuts">
            <div className="settings-shortcuts-head">
              <Icons.shortcuts size={ICON_SIZE.inline} aria-hidden="true" />
              {t('app.shortcuts')}
            </div>
            <ul>
              {SHORTCUTS.map(({ action, keys, label }) => (
                <li key={action}>
                  <span className="settings-keys">
                    {keys.map((k) => <kbd key={k}>{k}</kbd>)}
                  </span>
                  <span className="settings-action">{t(label)}</span>
                </li>
              ))}
              {/* Escape is handled by each layer rather than by the dispatcher,
                  so it is listed here without being in the table above. */}
              <li>
                <span className="settings-keys"><kbd>Esc</kbd></span>
                <span className="settings-action">{t('app.scClose')}</span>
              </li>
            </ul>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
