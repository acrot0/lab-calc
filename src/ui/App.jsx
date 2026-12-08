import React, { useState, useMemo, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Icons, ICON_SIZE } from './icons.jsx';
import {
  resolveStore, loadHistory, saveHistory, addEntry, removeEntry, restoreEntry, clearHistory,
  planReplay, replayInputs, setEntryMeta, setEntryNote, visibleEntries, deletedEntries, MAX_ENTRIES,
} from './history.mjs';
import { scaleInputs, recompute } from './scale-inputs.mjs';
import { recordSummary } from './summaries.mjs';
import {
  loadGroups, saveGroups, createGroup, renameGroup, removeGroup, setGroupNote, assignGroup,
} from './groups.mjs';
import { SAVE_FAILED } from './save-file.mjs';
import { PERSIST_UNKNOWN, requestPersistence, shouldRequest } from './durability.mjs';
import { hasAcknowledged, acknowledge } from './disclaimer.mjs';
import { useI18n } from './LocaleContext.jsx';
import { useTheme } from './ThemeContext.jsx';
import { useFields } from './FieldsContext.jsx';
import { defaultsOf } from './field-template.mjs';
import { tabDirection } from './tab-motion.mjs';
import { scenarioFor } from './scenarios.mjs';
import SettingsMenu from './components/SettingsMenu.jsx';
import HistoryPanel from './components/HistoryPanel.jsx';
import NavRail from './components/NavRail.jsx';
import MobileNav from './components/MobileNav.jsx';
import { NavOrderProvider } from './NavOrderContext.jsx';
import BrandMark from './components/BrandMark.jsx';
import { loadInventory, saveInventory, loadTimers, saveTimers, mergeById } from './storage-backup.mjs';
import InstallPrompt from './components/InstallPrompt.jsx';
import { installBackNav } from './back-nav.mjs';
import {
  cycleTab, isTyping, matchShortcut, shouldIgnore, worksWhileTyping,
} from './shortcuts.mjs';
import { groupOf } from './nav-groups.mjs';

const NoticeModal = lazy(() => import('./components/NoticeModal.jsx'));
const NavEditor = lazy(() => import('./components/NavEditor.jsx'));
const CalculatorDrawer = lazy(() => import('./components/CalculatorDrawer.jsx'));
const QuickJump = lazy(() => import('./components/QuickJump.jsx'));

function CardSkeleton({ label }) {
  return (
    <div className="card is-loading" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="skeleton-row" />
      <div className="skeleton-row" />
      <div className="skeleton-row is-short" />
    </div>
  );
}

const TABS = [
  { id: 'dashboard', icon: Icons.dashboard, Component: lazy(() => import('./tabs/DashboardTab.jsx')) },
  { id: 'workflow', icon: Icons.branch, Component: lazy(() => import('./tabs/WorkflowTab.jsx')) },
  { id: 'weigh', icon: Icons.weigh, Component: lazy(() => import('./tabs/WeighTab.jsx')) },
  { id: 'dilute', icon: Icons.dilute, Component: lazy(() => import('./tabs/DiluteTab.jsx')) },
  { id: 'buffer', icon: Icons.buffer, Component: lazy(() => import('./tabs/BufferTab.jsx')) },
  { id: 'series', icon: Icons.series, Component: lazy(() => import('./tabs/SeriesTab.jsx')) },
  { id: 'ph', icon: Icons.ph, Component: lazy(() => import('./tabs/PhTab.jsx')) },
  { id: 'percent', icon: Icons.percent, Component: lazy(() => import('./tabs/PercentTab.jsx')) },
  { id: 'curve', icon: Icons.curve, Component: lazy(() => import('./tabs/CurveTab.jsx')) },
  { id: 'kinetics', icon: Icons.kinetics, Component: lazy(() => import('./tabs/KineticsTab.jsx')) },
  { id: 'reagent', icon: Icons.reagent, Component: lazy(() => import('./tabs/ReagentTab.jsx')) },
  { id: 'spectro', icon: Icons.spectro, Component: lazy(() => import('./tabs/SpectroTab.jsx')) },
  { id: 'lab', icon: Icons.lab, Component: lazy(() => import('./tabs/LabTab.jsx')) },
  { id: 'colligative', icon: Icons.colligative, Component: lazy(() => import('./tabs/ColligativeTab.jsx')) },
  { id: 'bio', icon: Icons.dna, Component: lazy(() => import('./tabs/BioTab.jsx')) },
  { id: 'reaction', icon: Icons.reaction, Component: lazy(() => import('./tabs/ReactionTab.jsx')) },
  { id: 'electro', icon: Icons.electro, Component: lazy(() => import('./tabs/ElectroTab.jsx')) },
  { id: 'elements', icon: Icons.elements, Component: lazy(() => import('./tabs/ElementsTab.jsx')) },
  { id: 'convert', icon: Icons.convert, Component: lazy(() => import('./tabs/ConvertTab.jsx')) },
  { id: 'uncertainty', icon: Icons.uncertainty, Component: lazy(() => import('./tabs/UncertaintyTab.jsx')) },
  { id: 'stats', icon: Icons.stats, Component: lazy(() => import('./tabs/StatsTab.jsx')) },
  { id: 'analytical', icon: Icons.analytical, Component: lazy(() => import('./tabs/AnalyticalTab.jsx')) },
  { id: 'physical', icon: Icons.physical, Component: lazy(() => import('./tabs/PhysicalTab.jsx')) },
  { id: 'inventory', icon: Icons.beaker, Component: lazy(() => import('./tabs/InventoryTab.jsx')) },
  { id: 'timers', icon: Icons.timers, Component: lazy(() => import('./tabs/TimersTab.jsx')) },
];

const TAB_IDS = TABS.map((item) => item.id);

function initialTab() {
  try {
    const want = new URLSearchParams(globalThis.location?.search ?? '').get('tab');
    return TABS.some((x) => x.id === want) ? want : 'dashboard';
  } catch {
    return 'weigh';
  }
}

function useRecordState() {
  const current = useRef([]);
  const [value, setValue] = useState(current.current);
  const update = useCallback((next) => {
    // Evaluate record actions once so React cannot replay ledger writes.
    current.current = typeof next === 'function' ? next(current.current) : next;
    setValue(current.current);
  }, []);
  return [value, update];
}

export default function App({ store: storeProp, ledger = null }) {
  const { t, locale } = useI18n();
  const { resolved } = useTheme();
  const { fields } = useFields();
  const store = useMemo(() => storeProp ?? resolveStore(), [storeProp]);

  const [tab, setTab] = useState(initialTab);
  const [tabDir, setTabDir] = useState(0);
  const [entries, setEntries] = useRecordState();
  const [groups, setGroups] = useRecordState();
  const [restored, setRestored] = useState(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [ackd, setAckd] = useState(true);
  const [calcOpen, setCalcOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [navEditorOpen, setNavEditorOpen] = useState(false);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const [persistence, setPersistence] = useState(PERSIST_UNKNOWN);
  const [swUpdateFn, setSwUpdateFn] = useState(null);

  const goTo = useCallback((next) => {
    setTab((prev) => {
      setTabDir(tabDirection(prev, next, TAB_IDS));
      return next;
    });
  }, []);

  const latest = useRef({ goTo });
  latest.current.goTo = goTo;
  const tabRef = useRef(tab);
  tabRef.current = tab;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (shouldIgnore(e)) return;
      const action = matchShortcut(e);
      if (!action) return;
      if (isTyping(document.activeElement) && !worksWhileTyping(action)) return;
      e.preventDefault();
      switch (action) {
        case 'quickJump': setQuickJumpOpen((v) => !v); break;
        case 'calc': setCalcOpen((v) => !v); break;
        case 'toggleHistory': setHistoryCollapsed((v) => !v); break;
        case 'nextTab': latest.current.goTo(cycleTab(TAB_IDS, tabRef.current, 1)); break;
        case 'prevTab': latest.current.goTo(cycleTab(TAB_IDS, tabRef.current, -1)); break;
        case 'focusWork': document.querySelector('.work input, .work select, .work button')?.focus(); break;
        case 'help': setSettingsOpen((v) => !v); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // PWA Service Worker update notification
  useEffect(() => {
    const onSwUpdate = (e) => {
      const fn = e?.detail?.applyUpdate;
      if (typeof fn === 'function') setSwUpdateFn(() => fn);
    };
    window.addEventListener('lab-calc:sw-update', onSwUpdate);
    return () => window.removeEventListener('lab-calc:sw-update', onSwUpdate);
  }, []);

  // System back-gesture layer stack
  const openRef = useRef({});
  openRef.current = { notice: noticeOpen && ackd, quickJump: quickJumpOpen, calc: calcOpen };
  const backNavRef = useRef(null);
  useEffect(() => {
    const nav = installBackNav({
      win: typeof window !== 'undefined' ? window : globalThis,
      getOpen: () => openRef.current,
      close: (layer) => {
        if (layer === 'notice') setNoticeOpen(false);
        else if (layer === 'quickJump') setQuickJumpOpen(false);
        else if (layer === 'calc') setCalcOpen(false);
      },
    });
    backNavRef.current = nav;
    return () => { nav.stop(); backNavRef.current = null; };
  }, []);
  useEffect(() => { backNavRef.current?.resync(); }, [noticeOpen, quickJumpOpen, calcOpen, ackd]);

  // Single-store hydration & persistence (gated on `hydrated` to prevent mount wipe)
  useEffect(() => {
    setEntries(loadHistory(store));
    setGroups(loadGroups(store));
    const acked = hasAcknowledged(store);
    setAckd(acked);
    if (!acked) setNoticeOpen(true);
    setHydrated(true);
  }, [store]);

  useEffect(() => {
    if (!hydrated) return;
    setSaveFailed(!saveHistory(store, entries));
  }, [store, entries, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    saveGroups(store, groups);
  }, [store, groups, hydrated]);

  useEffect(() => {
    if (!hydrated || saveFailed || !shouldRequest(persistence)) return undefined;
    let cancelled = false;
    requestPersistence().then((result) => {
      if (!cancelled) setPersistence(result);
    });
    return () => { cancelled = true; };
  }, [hydrated, saveFailed, persistence]);

  const appendLedgerEvent = useCallback((type, payload, snapshots) => {
    if (!ledger) return;
    ledger.appendEvent({ type, payload, snapshots }).catch(() => {});
  }, [ledger]);

  const fieldDefaults = useMemo(() => defaultsOf(fields), [fields]);
  const record = useCallback((entry) => {
    setEntries((prev) => {
      const seeded = Object.keys(fieldDefaults).length > 0
        ? { ...entry, meta: { ...fieldDefaults, ...(entry?.meta ?? {}) } }
        : entry;
      const next = addEntry(prev, seeded);
      appendLedgerEvent('HISTORY_ADD', seeded, { history: next });
      return next;
    });
    setPulseKey((k) => k + 1);
  }, [fieldDefaults, appendLedgerEvent]);

  const scaleRecord = useCallback((entry, factor) => {
    const scaled = scaleInputs(replayInputs(entry), factor);
    const outputs = recompute(entry?.kind, scaled);
    if (!outputs) return;
    setEntries((prev) => {
      const item = {
        kind: entry.kind,
        inputs: scaled,
        outputs,
        summary: recordSummary({ kind: entry.kind, inputs: scaled, outputs }, t),
        scaledFrom: { id: entry.id, factor },
      };
      const next = addEntry(prev, item);
      appendLedgerEvent('HISTORY_ADD', item, { history: next });
      return next;
    });
    setPulseKey((k) => k + 1);
  }, [t, appendLedgerEvent]);

  const remove = useCallback((id) => setEntries((prev) => {
    const next = removeEntry(prev, id);
    appendLedgerEvent('HISTORY_REMOVE', { id }, { history: next });
    return next;
  }), [appendLedgerEvent]);

  const restore = useCallback((id) => setEntries((prev) => {
    const next = restoreEntry(prev, id);
    appendLedgerEvent('HISTORY_RESTORE', { id }, { history: next });
    return next;
  }), [appendLedgerEvent]);

  const clear = useCallback(() => setEntries((prev) => {
    const next = clearHistory(prev);
    appendLedgerEvent('HISTORY_CLEAR', { count: prev.length }, { history: next });
    return next;
  }), [appendLedgerEvent]);

  const visible = useMemo(() => visibleEntries(entries), [entries]);
  const deleted = useMemo(() => deletedEntries(entries), [entries]);
  const todayCount = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    let count = 0;
    for (const e of visible) {
      if (!e?.at) continue;
      const dt = new Date(e.at);
      if (dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d) count += 1;
    }
    return count;
  }, [visible]);

  const makeGroup = useCallback((name) => {
    let made = null;
    setGroups((prev) => {
      const r = createGroup(prev, name);
      made = r.group;
      appendLedgerEvent('GROUPS_SET', { action: 'create', group: made }, { groups: r.groups });
      return r.groups;
    });
    return made;
  }, [appendLedgerEvent]);

  const rename = useCallback((id, name) => setGroups((prev) => renameGroup(prev, id, name)), []);
  const noteGroup = useCallback((id, note) => setGroups((prev) => setGroupNote(prev, id, note)), []);
  const dropGroup = useCallback((id) => {
    setEntries((prev) => removeGroup([], id, prev).entries);
    setGroups((prev) => removeGroup(prev, id, []).groups);
  }, []);
  const setRecordGroup = useCallback((id, groupId) => {
    setEntries((prev) => assignGroup(prev, id, groupId));
  }, []);
  const setMeta = useCallback((id, patch) => setEntries((prev) => setEntryMeta(prev, id, patch)), []);
  const setNote = useCallback((id, note) => setEntries((prev) => setEntryNote(prev, id, note)), []);

  const exportExtras = useCallback(() => ({
    inventory: loadInventory(store),
    timers: loadTimers(store),
  }), [store]);

  const importExtras = useCallback((result) => {
    if (!result?.ok) return;
    if (result.inventory?.length) saveInventory(store, mergeById(loadInventory(store), result.inventory));
    if (result.timers?.length) saveTimers(store, mergeById(loadTimers(store), result.timers));
  }, [store]);

  const importEntries = useCallback(async (incoming) => {
    const { mergeEntries } = await import('./export.mjs');
    setEntries((prev) => {
      const next = mergeEntries(prev, incoming, MAX_ENTRIES);
      appendLedgerEvent('BUNDLE_IMPORT', { count: incoming?.length ?? 0 }, { history: next });
      return next;
    });
  }, [appendLedgerEvent]);

  const replay = useCallback((entry) => {
    const plan = planReplay(entry);
    if (!plan) return;
    goTo(plan.tab);
    setRestored(plan.inputs);
    setResetSignal((k) => k + 1);
  }, [goTo]);

  const prefill = useCallback((targetTab, inputs) => {
    goTo(targetTab);
    setRestored(inputs ?? null);
    setResetSignal((k) => k + 1);
  }, [goTo]);

  const acceptNotice = useCallback(() => {
    acknowledge(store);
    setAckd(true);
    setNoticeOpen(false);
  }, [store]);

  const active = TABS.find((x) => x.id === tab) ?? TABS[0];
  const activeGroup = groupOf(active.id);
  const hideHistory = active.id === 'dashboard' || historyCollapsed;
  const ActiveTab = active.Component;
  const scenario = scenarioFor(active.id);

  const runScenario = useCallback(() => {
    if (!scenario) return;
    setRestored(scenario.inputs);
    setResetSignal((k) => k + 1);
  }, [scenario]);

  return (
    <NavOrderProvider allIds={TAB_IDS} store={store}>
      <div
        className={`root-layout app${hideHistory ? ' is-history-hidden' : ''}`}
        data-history-open={String(!hideHistory)}
      >
        <header className="topbar">
          <div className="brand">
            <BrandMark size={30} count={todayCount} pulseKey={pulseKey} />
            <div className="brand-text"><h1>{t('app.title')}</h1></div>
          </div>
          <nav className="topbar-crumb" aria-label={t(`tabs.${active.id}`)}>
            <span className="nav-group-dot" style={{ background: `var(${activeGroup.varName})` }} aria-hidden="true" />
            <span className="topbar-crumb-group">{t(`app.navGroup_${activeGroup.id}`)}</span>
            <span className="topbar-crumb-sep" aria-hidden="true">›</span>
            <span className="topbar-crumb-tab">{t(`tabs.${active.id}`)}</span>
          </nav>
          <div className="topbar-actions">
            <button type="button" className="control icon-control" onClick={() => setQuickJumpOpen(true)} aria-haspopup="dialog" title={`${t('quickJump.title')} (Ctrl+K)`}>
              <Icons.search size={ICON_SIZE.control} aria-hidden="true" />
              <span className="sr-only">{t('quickJump.title')}</span>
            </button>
            {active.id !== 'dashboard' && (
              <button type="button" className={`control icon-control${historyCollapsed ? '' : ' is-on'}`} onClick={() => setHistoryCollapsed((v) => !v)} aria-pressed={!historyCollapsed} title={`${historyCollapsed ? t('app.showHistory') : t('app.hideHistory')} (])`}>
                <Icons.history size={ICON_SIZE.control} aria-hidden="true" />
                <span className="sr-only">{t('app.toggleHistory')}</span>
              </button>
            )}
            {scenario && (
              <button type="button" className="control example-btn" onClick={runScenario} title={scenario.why[locale] ?? scenario.why.zh}>
                <Icons.example size={ICON_SIZE.control} aria-hidden="true" />
                <span className="control-label">{t('app.example')}</span>
              </button>
            )}
            <button type="button" className="control" onClick={() => setCalcOpen((v) => !v)} aria-expanded={calcOpen} title={`${t('convert.calcOpen')} (Ctrl+\\)`}>
              <Icons.calc size={ICON_SIZE.control} aria-hidden="true" />
              <span className="control-label">{t('convert.calcOpen')}</span>
            </button>
            <SettingsMenu open={settingsOpen} onOpenChange={setSettingsOpen} />
          </div>
        </header>

        {swUpdateFn && (
          <div className="sw-update-banner" role="status">
            <span>{locale === 'en' ? 'A new version is ready.' : '发现新版本，刷新即可更新。'}</span>
            <button type="button" className="control" onClick={swUpdateFn}>
              {locale === 'en' ? 'Reload' : '立即刷新'}
            </button>
          </div>
        )}

        {saveFailed && (
          <div className="save-failed" role="alert">
            <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />
            <div className="save-failed-text">
              <strong>{t('history.saveFailedTitle')}</strong>
              <span>{t('history.saveFailedBody')}</span>
            </div>
            <button type="button" className="save-failed-export" onClick={async () => {
              const { downloadBundle } = await import('./export.mjs');
              setExportFailed((await downloadBundle(entries)) === SAVE_FAILED);
            }}>
              {t('history.saveFailedExport')}
            </button>
            {exportFailed && <span className="save-failed-note">{t('history.exportFailed')}</span>}
          </div>
        )}

        <MobileNav tabs={TABS} current={tab} onSelect={goTo} onEditNav={() => setNavEditorOpen(true)} />

        <div className="shell">
          <NavRail tabs={TABS} current={tab} onSelect={goTo} onEditNav={() => setNavEditorOpen(true)} />
          <main className={`split${active.id === 'elements' || hideHistory ? ' is-wide' : ''}`}>
            <div className="work" data-dir={tabDir}>
              <Suspense fallback={<CardSkeleton label={t(`tabs.${active.id}`)} />}>
                {active.id === 'dashboard'
                  ? <ActiveTab entries={visible} onReplay={replay} onGoTo={goTo} resetSignal={resetSignal} />
                  : <ActiveTab onRecord={record} restored={restored} resetSignal={resetSignal} theme={resolved} />}
              </Suspense>
            </div>
            {!hideHistory && (
              <HistoryPanel
                entries={visible} allEntries={entries} deleted={deleted} groups={groups}
                onRemove={remove} onRestore={restore} onReplay={replay} onClear={clear}
                onImport={importEntries} onMeta={setMeta} onNote={setNote} onScale={scaleRecord}
                tour={visible.length === 0} tourTabs={TABS} onGoTo={goTo}
                onExportExtras={exportExtras} onImportExtras={importExtras}
                onCreateGroup={makeGroup} onRenameGroup={rename} onDeleteGroup={dropGroup}
                onGroupNote={noteGroup} onSetRecordGroup={setRecordGroup}
              />
            )}
          </main>
        </div>

        <InstallPrompt />

        <footer className="footer">
          <Icons.notice size={ICON_SIZE.inline} aria-hidden="true" />
          <span>{t('disclaimer.footer')}</span>
          <span className="sep">·</span>
          <button className="link-btn" onClick={() => setNoticeOpen(true)}>{t('disclaimer.footerLink')}</button>
          <span className="grow" />
          <span>{t('app.footerVersion')}</span>
        </footer>

        {noticeOpen && (
          <Suspense fallback={null}>
            <NoticeModal open={noticeOpen} mustAcknowledge={!ackd} onAcknowledge={acceptNotice} onClose={() => setNoticeOpen(false)} />
          </Suspense>
        )}

        {calcOpen && (
          <Suspense fallback={null}>
            <CalculatorDrawer open={calcOpen} onClose={() => setCalcOpen(false)} store={store} />
          </Suspense>
        )}

        {quickJumpOpen && (
          <Suspense fallback={null}>
            <QuickJump open={quickJumpOpen} onClose={() => setQuickJumpOpen(false)} tabs={TABS} current={tab} entries={visible} onGoTo={goTo} onReplay={replay} onPrefill={prefill} />
          </Suspense>
        )}

        {navEditorOpen && (
          <Suspense fallback={null}>
            <NavEditor tabs={TABS} onClose={() => setNavEditorOpen(false)} />
          </Suspense>
        )}
      </div>
    </NavOrderProvider>
  );
}
