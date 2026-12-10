import { Component, useState, useMemo, useEffect, useCallback, useRef, useSyncExternalStore, lazy, Suspense } from 'react';
import { Icons, ICON_SIZE } from './icons.jsx';
import {
  resolveStore, addEntry, boundHistory, removeEntry, restoreEntry, clearHistory,
  planReplay, replayInputs, setEntryMeta, setEntryNote, visibleEntries, deletedEntries,
} from './history.mjs';
import { scaleInputs, recompute } from './scale-inputs.mjs';
import { recordSummary } from './summaries.mjs';
import {
  createGroup, renameGroup, removeGroup, setGroupNote, assignGroup, migrateGroups, MAX_GROUPS,
} from './groups.mjs';
import { SAVE_FAILED } from '../runtime/save-file';
import { PERSIST_UNKNOWN, requestPersistence, shouldRequest } from './durability.mjs';
import { usePreferenceSelector, usePreferencesStore } from './state/preferences-store';
import { useI18n, useTheme, useFields } from './preferences-bindings.jsx';


import { defaultsOf } from './field-template.mjs';
import { tabDirection } from './tab-motion.mjs';
import { useExitPresence } from './state/exit-presence.mjs';
import { scenarioFor } from './scenarios.mjs';
import SettingsMenu from './components/SettingsMenu.jsx';
import { LAB_PACK_OPEN } from './components/LabPackButton.jsx';
import NavRail from './components/NavRail.jsx';
import MobileNav from './components/MobileNav.jsx';
import BrandMark from './components/BrandMark.jsx';
import { mergeDomainRows } from '../runtime/ledger';
import { useLedgerData } from './state/ledger-data.jsx';
import InstallPrompt from './components/InstallPrompt.jsx';
import { BENCH_LAYER_EVENT, installBackNav } from './back-nav.mjs';
import {
  cycleTab, isTyping, matchShortcut, shouldIgnore, worksWhileTyping,
} from './shortcuts.mjs';
import { groupOf } from './nav-groups.mjs';
import { useRecords } from './use-records.mjs';
import { downloadSealedBundle, mergeEntries } from './export.mjs';
import { BenchToaster, benchError, offerBenchUndo } from './components/BenchToaster.jsx';
import { benchHaptic } from '../runtime/haptics';
import { recordWithStock, reverseStock } from './state/stock-ledger.mjs';
import BenchOnboarding from './components/BenchOnboarding.jsx';
import { addItem } from './inventory.mjs';

const NoticeModal = lazy(() => import('./components/NoticeModal.jsx'));
const RecipeReceiver = lazy(() => import('./components/RecipeShare.jsx').then(({ RecipeReceiver }) => ({ default: RecipeReceiver })));
const hasRecipeHash = () => globalThis.location?.hash.startsWith('#share=') ?? false;
function watchRecipeHash(callback) {
  globalThis.addEventListener?.('hashchange', callback);
  return () => globalThis.removeEventListener?.('hashchange', callback);
}
const HistoryPanel = lazy(() => import('./components/HistoryPanel.jsx'));
const NavEditor = lazy(() => import('./components/NavEditor.jsx'));
const CalculatorDrawer = lazy(() => import('./components/CalculatorDrawer.jsx'));
const QuickJump = lazy(() => import('./components/QuickJump.jsx'));
const LabPackModal = lazy(() => import('./components/LabPackModal.jsx'));

function CardSkeleton({ label }) {
  return (
    <div className="lc-workbench-panel is-loading" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="skeleton-row" />
      <div className="skeleton-row" />
      <div className="skeleton-row is-short" />
    </div>
  );
}

class ToolLoadBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError(error) {
    if (!/failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css|loading chunk .* failed/i.test(error?.message)) throw error;
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { message, reload, onClose, close } = this.props;
    const warning = <div className="lc-banner lc-banner--warn" role="alert">
      {message}
      <button type="button" className="control" onClick={() => window.location.reload()}>{reload}</button>
      {onClose && <button type="button" className="control" onClick={onClose} autoFocus>{close}</button>}
    </div>;
    return onClose ? <div className="scrim">{warning}</div> : warning;
  }
}

const TABS = [
  { id: 'dashboard', icon: Icons.dashboard, Component: lazy(() => import('./tabs/DashboardTab.jsx')) },
  { id: 'workflow', icon: Icons.workflow, Component: lazy(() => import('./tabs/WorkflowTab.jsx')) },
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
  { id: 'bio', icon: Icons.bio, Component: lazy(() => import('./tabs/BioTab.jsx')) },
  { id: 'reaction', icon: Icons.reaction, Component: lazy(() => import('./tabs/ReactionTab.jsx')) },
  { id: 'electro', icon: Icons.electro, Component: lazy(() => import('./tabs/ElectroTab.jsx')) },
  { id: 'elements', icon: Icons.elements, Component: lazy(() => import('./tabs/ElementsTab.jsx')) },
  { id: 'convert', icon: Icons.convert, Component: lazy(() => import('./tabs/ConvertTab.jsx')) },
  { id: 'uncertainty', icon: Icons.uncertainty, Component: lazy(() => import('./tabs/UncertaintyTab.jsx')) },
  { id: 'stats', icon: Icons.stats, Component: lazy(() => import('./tabs/StatsTab.jsx')) },
  { id: 'analytical', icon: Icons.analytical, Component: lazy(() => import('./tabs/AnalyticalTab.jsx')) },
  { id: 'physical', icon: Icons.physical, Component: lazy(() => import('./tabs/PhysicalTab.jsx')) },
  { id: 'inventory', icon: Icons.inventory, Component: lazy(() => import('./tabs/InventoryTab.jsx')) },
  { id: 'timers', icon: Icons.timers, Component: lazy(() => import('./tabs/TimersTab.jsx')) },
];

export const TAB_IDS = TABS.map((item) => item.id);

function initialTab() {
  try {
    const want = new URLSearchParams(globalThis.location?.search ?? '').get('tab');
    return TABS.some((x) => x.id === want) ? want : 'dashboard';
  } catch {
    return 'weigh';
  }
}

export default function App({ store: storeProp, ledger = null }) {
  const { t, locale } = useI18n();
  const { resolved } = useTheme();
  const { fields, update: updateFields } = useFields();
  const store = useMemo(() => storeProp ?? resolveStore(), [storeProp]);

  const [tab, setTab] = useState(initialTab);
  const hasIncomingRecipe = useSyncExternalStore(watchRecipeHash, hasRecipeHash, () => false);
  const [tabDir, setTabDir] = useState(0);
  const [recentTabs, setRecentTabs] = useState([]);
  const { entries, groups, ready, saveFailed, failure, pending, edit, retry } = useRecords(store, ledger);
  const [restored, setRestored] = useState(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const ackd = usePreferenceSelector((state) => state.disclaimerAccepted);
  const onboardingDone = usePreferenceSelector((state) => state.onboardingDone);
  const preferences = usePreferencesStore();
  const [calcOpen, setCalcOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [labPackOpen, setLabPackOpen] = useState(false);
  const [navEditorOpen, setNavEditorOpen] = useState(false);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const noticePresent = useExitPresence(noticeOpen);
  const jumpPresent = useExitPresence(quickJumpOpen);
  const historyPresent = useExitPresence(mobileHistoryOpen);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [benchLayer, setBenchLayer] = useState(null);
  const workRef = useRef(null);
  const closeMobileHistory = useCallback(() => setMobileHistoryOpen(false), []);

  useEffect(() => {
    if (!mobileHistoryOpen && !mobileNavOpen) return undefined;
    const mobile = globalThis.matchMedia?.('(width < 768px)');
    const onResize = () => {
      if (mobile?.matches) return;
      setMobileHistoryOpen(false);
      setMobileNavOpen(false);
    };
    mobile?.addEventListener?.('change', onResize);
    return () => mobile?.removeEventListener?.('change', onResize);
  }, [mobileHistoryOpen, mobileNavOpen]);
  const [pulseKey, setPulseKey] = useState(0);
  const [exportFailed, setExportFailed] = useState(false);
  const [persistence, setPersistence] = useState(PERSIST_UNKNOWN);
  const [swUpdateFn, setSwUpdateFn] = useState(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const goTo = useCallback((next) => {
    if (next !== tabRef.current) {
      setRestored(null);
      setMobileHistoryOpen(false);
      if (workRef.current) workRef.current.scrollTop = 0;
      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    }
    setRecentTabs((recent) => [next, ...recent.filter((id) => id !== next)].slice(0, 8));
    setTab((prev) => {
      setTabDir(tabDirection(prev, next, TAB_IDS));
      return next;
    });
  }, []);

  const latest = useRef({ goTo });
  latest.current.goTo = goTo;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || shouldIgnore(e)) return;
      const action = matchShortcut(e);
      if (!action || action === 'saveResult') return;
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
  const benchLayerRef = useRef(benchLayer);
  benchLayerRef.current = benchLayer;
  openRef.current = {
    benchMode: Boolean(benchLayer), notice: noticeOpen && ackd, quickJump: quickJumpOpen,
    calc: calcOpen, navEditor: navEditorOpen, settings: settingsOpen,
    mobileHistory: mobileHistoryOpen, mobileNavSheet: mobileNavOpen, labPack: labPackOpen,
  };
  const backNavRef = useRef(null);
  useEffect(() => {
    const onBenchLayer = ({ detail }) => setBenchLayer(detail);
    const nav = installBackNav({
      win: typeof window !== 'undefined' ? window : globalThis,
      getOpen: () => openRef.current,
      close: (layer) => {
        if (layer === 'benchMode') benchLayerRef.current?.close();
        else if (layer === 'notice') setNoticeOpen(false);
        else if (layer === 'quickJump') setQuickJumpOpen(false);
        else if (layer === 'calc') setCalcOpen(false);
        else if (layer === 'navEditor') setNavEditorOpen(false);
        else if (layer === 'settings') setSettingsOpen(false);
        else if (layer === 'labPack') setLabPackOpen(false);
        else if (layer === 'mobileHistory') setMobileHistoryOpen(false);
        else if (layer === 'mobileNavSheet') setMobileNavOpen(false);
      },
    });
    window.addEventListener(BENCH_LAYER_EVENT, onBenchLayer);
    backNavRef.current = nav;
    return () => {
      nav.stop();
      backNavRef.current = null;
      window.removeEventListener(BENCH_LAYER_EVENT, onBenchLayer);
    };
  }, []);
  useEffect(() => { backNavRef.current?.resync(); }, [
    benchLayer, noticeOpen, quickJumpOpen, calcOpen, navEditorOpen, settingsOpen, mobileHistoryOpen, mobileNavOpen, labPackOpen, ackd,
  ]);
  useEffect(() => {
    const open = () => { setSettingsOpen(false); setLabPackOpen(true); };
    window.addEventListener(LAB_PACK_OPEN, open);
    return () => window.removeEventListener(LAB_PACK_OPEN, open);
  }, []);

  useEffect(() => {
    if (!ackd) setNoticeOpen(true);
  }, [ackd]);

  useEffect(() => {
    if (!ready || saveFailed || !shouldRequest(persistence)) return undefined;
    let cancelled = false;
    requestPersistence().then((result) => {
      if (!cancelled) setPersistence(result);
    });
    return () => { cancelled = true; };
  }, [ready, saveFailed, persistence]);

  const changeHistory = useCallback((type, payload, update) => {
    edit(type, payload, (book) => ({ ...book, entries: update(book.entries) }));
  }, [edit]);

  const fieldDefaults = useMemo(() => defaultsOf(fields), [fields]);
  const saveRecord = useCallback((entry) => {
    const [row] = addEntry([], entry);
    changeHistory('HISTORY_ADD', row, (list) => boundHistory([row, ...list.filter((item) => item.id !== row.id)]));
    benchHaptic('save');
    setPulseKey((k) => k + 1);
  }, [changeHistory]);

  const record = useCallback((entry, movement) => {
    const seeded = Object.keys(fieldDefaults).length > 0
      ? { ...entry, meta: { ...fieldDefaults, ...(entry?.meta ?? {}) } }
      : entry;
    if (!movement) { saveRecord(seeded); return; }
    if (ledger?.status !== 'idb_primary') { benchError(t('bench.stockFailed')); return; }
    const [row] = addEntry([], seeded);
    void recordWithStock(ledger, row, movement).then(() => {
      setPulseKey((key) => key + 1);
      benchHaptic('save');
      offerBenchUndo(t('bench.stockSaved'), t('history.undo'), async () => {
        try { await reverseStock(ledger, row.id); } catch { benchError(t('bench.stockFailed')); }
      });
    }).catch(() => benchError(t('bench.stockFailed')));
  }, [fieldDefaults, ledger, saveRecord, t]);

  const scaleRecord = useCallback((entry, factor) => {
    const inputs = scaleInputs(replayInputs(entry), factor);
    const outputs = recompute(entry?.kind, inputs);
    if (!outputs) return;
    saveRecord({
      kind: entry.kind, inputs, outputs,
      summary: recordSummary({ kind: entry.kind, inputs, outputs }, t),
      scaledFrom: { id: entry.id, factor },
    });
  }, [t, saveRecord]);

  const remove = useCallback((id) => {
    const now = new Date();
    changeHistory('HISTORY_REMOVE', { id }, (list) => removeEntry(list, id, now));
  }, [changeHistory]);
  const restore = useCallback((id) => changeHistory('HISTORY_RESTORE', { id },
    (list) => restoreEntry(list, id)), [changeHistory]);
  const restoreMany = useCallback((ids) => {
    const selected = new Set(ids);
    changeHistory('HISTORY_RESTORE', { ids }, (list) => boundHistory(list.map((entry) => {
      if (!entry.deletedAt || !selected.has(entry.id)) return entry;
      const { deletedAt: _, ...restored } = entry;
      return restored;
    })));
  }, [changeHistory]);
  const clear = useCallback(() => {
    const ids = [...new Set(visibleEntries(entries).map((entry) => entry.id))];
    const selected = new Set(ids);
    const now = new Date();
    changeHistory('HISTORY_CLEAR', { ids }, (list) => boundHistory(list.map((entry) =>
      selected.has(entry.id) ? clearHistory([entry], now)[0] : entry)));
  }, [changeHistory, entries]);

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

  const changeGroups = useCallback((payload, update) => {
    edit('GROUPS_SET', payload, (book) => ({ ...book, groups: update(book.groups) }));
  }, [edit]);
  const makeGroup = useCallback((name) => {
    const { group } = createGroup(groups, name);
    if (!group) return null;
    changeGroups({ action: 'create', group }, (list) => list.length < MAX_GROUPS && !list.some((g) => g.id === group.id)
      ? [...list, group] : list);
    return group;
  }, [changeGroups, groups]);
  const rename = useCallback((id, name) => changeGroups({ action: 'rename', id, name },
    (list) => renameGroup(list, id, name)), [changeGroups]);
  const noteGroup = useCallback((id, note) => changeGroups({ action: 'note', id, note },
    (list) => setGroupNote(list, id, note)), [changeGroups]);
  const dropGroup = useCallback((id) => {
    edit('GROUPS_SET', { action: 'remove', id }, (book) => {
      const { entries, groups } = removeGroup(book.groups, id, book.entries);
      return { ...book, entries, groups };
    });
  }, [edit]);
  const setRecordGroup = useCallback((id, groupId) => {
    edit('HISTORY_UPDATE', { id, groupId }, (book) => {
      if (groupId && !book.groups.some((group) => group.id === groupId)) return book;
      return { ...book, entries: assignGroup(book.entries, id, groupId) };
    });
  }, [edit]);
  const setMeta = useCallback((id, patch) => changeHistory('HISTORY_UPDATE', { id, patch },
    (list) => setEntryMeta(list, id, patch)), [changeHistory]);
  const setNote = useCallback((id, note) => changeHistory('HISTORY_UPDATE', { id, note },
    (list) => setEntryNote(list, id, note)), [changeHistory]);

  const [inventory, saveInventory] = useLedgerData('inventory');
  const [timers, saveTimers] = useLedgerData('timers');
  const [workflows, saveWorkflows] = useLedgerData('workflows');
  const [customRecipes, saveRecipes] = useLedgerData('customRecipes');
  const [activePipettes, savePipettes] = useLedgerData('activePipettes');
  const exportExtras = useCallback(() => ({
    groups, inventory, timers, workflows, fieldTemplate: fields, customRecipes, activePipettes,
  }), [groups, inventory, timers, workflows, fields, customRecipes, activePipettes]);
  const exportBackup = useCallback(async () => {
    if (pending > 0) return { entries, extras: exportExtras() };
    if (ledger?.status !== 'idb_primary' || !ledger.captureBackup) return { entries, extras: exportExtras() };
    const { snapshots, signingContext } = await ledger.captureBackup();
    return {
      entries: snapshots.history, signingContext,
      extras: { ...snapshots, fieldTemplate: fields },
    };
  }, [ledger, entries, exportExtras, fields, pending]);

  const importEntries = useCallback((incoming, restoredGroups = [], extras = {}) => {
    const groups = migrateGroups(restoredGroups);
    if (extras.fieldTemplate?.length) {
      const byKey = new Map([...fields, ...extras.fieldTemplate]
        .filter((field) => typeof field?.key === 'string')
        .map((field) => [field.key, field]));
      updateFields([...byKey.values()]);
    }
    const mergeDomains = (domains) => ({
      ...(extras.inventory?.length ? { inventory: mergeDomainRows(domains.inventory, extras.inventory) } : {}),
      ...(extras.timers?.length ? { timers: mergeDomainRows(domains.timers, extras.timers) } : {}),
      ...(extras.workflows?.length ? { workflows: mergeDomainRows(domains.workflows, extras.workflows) } : {}),
      ...(extras.customRecipes?.length ? { customRecipes: mergeDomainRows(domains.customRecipes, extras.customRecipes) } : {}),
      ...(extras.activePipettes?.length ? { activePipettes: [...new Set([...(domains.activePipettes ?? []), ...extras.activePipettes])] } : {}),
    });
    edit('BUNDLE_IMPORT', { ids: incoming.map((entry) => entry.id), groupIds: groups.map((group) => group.id) },
      (book) => ({
        ...book,
        entries: boundHistory(mergeEntries(book.entries, incoming)),
        groups: migrateGroups([...book.groups, ...groups]),
      }), mergeDomains);
    if (ledger?.status !== 'idb_primary') {
      if (extras.inventory?.length) void saveInventory((rows) => mergeDomainRows(rows, extras.inventory));
      if (extras.timers?.length) void saveTimers((rows) => mergeDomainRows(rows, extras.timers));
      if (extras.workflows?.length) void saveWorkflows((rows) => mergeDomainRows(rows, extras.workflows));
      if (extras.customRecipes?.length) void saveRecipes((rows) => mergeDomainRows(rows, extras.customRecipes));
      if (extras.activePipettes?.length) void savePipettes((rows) => [...new Set([...rows, ...extras.activePipettes])]);
    }
  }, [edit, ledger, fields, updateFields, saveInventory, saveTimers, saveWorkflows, saveRecipes, savePipettes]);

  const prefill = useCallback((targetTab, inputs) => {
    goTo(targetTab);
    setRestored(inputs ?? null);
    setResetSignal((k) => k + 1);
  }, [goTo]);

  const replay = useCallback((entry) => {
    const plan = planReplay(entry);
    if (plan) prefill(plan.tab, plan.inputs);
  }, [prefill]);

  const acceptNotice = useCallback(() => {
    preferences.update({ disclaimerAccepted: true });
    setNoticeOpen(false);
  }, [preferences]);

  const finishOnboarding = useCallback((tools, examples) => {
    preferences.update((state) => ({
      ...state, onboardingDone: true,
      nav: tools.length ? { ...state.nav, pinned: tools, order: [...tools, ...state.nav.order.filter((id) => !tools.includes(id))] } : state.nav,
    }));
    if (examples) {
      void saveInventory((current) => [
        { name: 'NaCl', formula: 'NaCl' },
        { name: 'Tris-HCl', formula: 'C4H12ClNO3' },
        { name: '10× PBS' },
      ].reduce((list, draft) => list.some((item) => item.name === draft.name) ? list : addItem(list, draft), current))
        .then((saved) => { if (!saved) benchError(t('bench.stockFailed')); });
    }
  }, [preferences, saveInventory, t]);

  const active = TABS.find((x) => x.id === tab) ?? TABS[0];
  const toolUnavailable = { message: t('app.toolLoadFailed'), reload: t('app.toolReload'), close: t('disclaimer.close') };
  const activeGroup = groupOf(active.id);
  const hideHistory = active.id === 'dashboard' || historyCollapsed;
  const ActiveTab = active.Component;
  const scenario = scenarioFor(active.id);

  const runScenario = useCallback(() => {
    if (!scenario) return;
    prefill(scenario.tab, scenario.inputs);
  }, [prefill, scenario]);

  return (
    <>
      <div
        className={`root-layout app${hideHistory ? ' is-history-hidden' : ''}`}
        data-history-open={String(!hideHistory)}
      >
        <header className="topbar">
          <div className="topbar-identity">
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
          </div>
          <button type="button" className="control topbar-search" onClick={(e) => { e.currentTarget.focus(); setQuickJumpOpen(true); }} aria-haspopup="dialog"
            title={`${t('quickJump.title')} (Ctrl+K)`}>
            <Icons.search size={ICON_SIZE.control} aria-hidden="true" />
            <span>{t('quickJump.title')}</span>
            <kbd aria-hidden="true">Ctrl K</kbd>
          </button>
          <div className="topbar-actions">
            {pending > 0 && !saveFailed && (
              <span className="topbar-save-status" role="status" aria-live="polite">
                <span className="topbar-save-dot" aria-hidden="true" />
                <span className="topbar-save-label">{t('history.savingRecords')}</span>
              </span>
            )}
            <button type="button" className="control icon-control topbar-search-mobile" onClick={(e) => { e.currentTarget.focus(); setQuickJumpOpen(true); }} aria-haspopup="dialog" title={`${t('quickJump.title')} (Ctrl+K)`}>
              <Icons.search size={ICON_SIZE.control} aria-hidden="true" />
              <span className="sr-only">{t('quickJump.title')}</span>
            </button>
            {active.id !== 'dashboard' && (
              <button type="button" className={`control icon-control desktop-history-toggle${historyCollapsed ? '' : ' is-on'}`} onClick={() => setHistoryCollapsed((v) => !v)} aria-pressed={!historyCollapsed} title={`${historyCollapsed ? t('app.showHistory') : t('app.hideHistory')} (])`}>
                <Icons.history size={ICON_SIZE.control} aria-hidden="true" />
                <span className="sr-only">{t('app.toggleHistory')}</span>
              </button>
            )}
            {active.id !== 'dashboard' && (
              <button type="button" className="control icon-control mobile-history-toggle" aria-label={t('app.showHistory')} aria-haspopup="dialog" aria-expanded={mobileHistoryOpen} onClick={(e) => { e.currentTarget.focus(); setMobileHistoryOpen(true); }}>
                <Icons.history size={ICON_SIZE.control} aria-hidden="true" />
              </button>
            )}
            {scenario && (
              <button type="button" className="control example-btn" onClick={runScenario} aria-label={t('app.example')} title={scenario.why[locale] ?? scenario.why.zh}>
                <Icons.example size={ICON_SIZE.control} aria-hidden="true" />
                <span className="control-label">{t('app.example')}</span>
              </button>
            )}
            <button type="button" className="control" onClick={(e) => { e.currentTarget.focus(); setCalcOpen((v) => !v); }} aria-label={t('convert.calcOpen')} aria-expanded={calcOpen} title={`${t('convert.calcOpen')} (Ctrl+\\)`}>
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
              <span>{t(failure === 'quota' ? 'history.saveQuota' : failure === 'aborted' ? 'history.saveAborted' : 'history.saveFailedBody')}</span>
            </div>
            <button type="button" className="save-failed-export" onClick={async () => {
              try {
                const backup = await exportBackup();
                setExportFailed((await downloadSealedBundle(backup.entries, backup)) === SAVE_FAILED);
              } catch { setExportFailed(true); }
            }}>
              {t('history.saveFailedExport')}
            </button>
            {pending > 0 && failure !== 'blocked' && (
              <button type="button" className="control" onClick={() => void retry()}>{t('history.retrySave')}</button>
            )}
            {exportFailed && <span className="save-failed-note">{t('history.exportFailed')}</span>}
          </div>
        )}

        <MobileNav tabs={TABS} current={tab} onSelect={goTo} onEditNav={() => setNavEditorOpen(true)}
          open={mobileNavOpen} onOpenChange={setMobileNavOpen} />

        <div className="shell">
          <NavRail tabs={TABS} current={tab} onSelect={goTo} onEditNav={() => setNavEditorOpen(true)} />
          <main className={`split${active.id === 'elements' || hideHistory ? ' is-wide' : ''}`}>
            <div ref={workRef} className="work" data-tab-dir={tabDir}>
              {active.id === 'dashboard' && ready && ackd && entries.length === 0 && !onboardingDone && (
                <BenchOnboarding onChoose={finishOnboarding} />
              )}
              <ToolLoadBoundary key={active.id} {...toolUnavailable}>
                <Suspense fallback={<CardSkeleton label={t(`tabs.${active.id}`)} />}>
                  {active.id === 'dashboard'
                    ? <ActiveTab entries={visible} onReplay={replay} onGoTo={goTo} onPrefill={prefill} recentTabs={recentTabs} />
                    : <ActiveTab key={resetSignal} onRecord={record} onPrefill={prefill} canDeduct={ready && ledger?.status === 'idb_primary'} restored={restored} resetSignal={resetSignal} theme={resolved} />}
                </Suspense>
              </ToolLoadBoundary>
            </div>
            {active.id !== 'dashboard' && historyPresent && <div className="history-drawer-scrim" data-exiting={!mobileHistoryOpen || undefined} aria-hidden="true" onClick={closeMobileHistory} />}
            {(!hideHistory || (active.id !== 'dashboard' && historyPresent)) && (
              <Suspense fallback={null}>
                <HistoryPanel
                  entries={visible} allEntries={entries} deleted={deleted} groups={groups}
                  onCloseMobile={mobileHistoryOpen ? closeMobileHistory : undefined}
                  mobileClosing={historyPresent && !mobileHistoryOpen}
                  onRemove={remove} onRestore={restore} onRestoreMany={restoreMany} onReplay={replay} onClear={clear}
                  onImport={importEntries} onMeta={setMeta} onNote={setNote} onScale={scaleRecord}
                  tour={visible.length === 0} tourTabs={TABS} onGoTo={goTo}
                  onExportExtras={exportExtras} onExportBackup={exportBackup}
                  onOfferUndo={(message, action) => offerBenchUndo(message, t('history.undo'), action)}
                  onCreateGroup={makeGroup} onRenameGroup={rename} onDeleteGroup={dropGroup}
                  onGroupNote={noteGroup} onSetRecordGroup={setRecordGroup}
                />
              </Suspense>
            )}
          </main>
        </div>

        <InstallPrompt />
        <BenchToaster />
        {hasIncomingRecipe && ackd && !noticeOpen && <Suspense fallback={null}>
          <RecipeReceiver allowed onPrefill={prefill} />
        </Suspense>}

        <footer className="footer">
          <Icons.notice size={ICON_SIZE.inline} aria-hidden="true" />
          <span>{t('disclaimer.footer')}</span>
          <span className="sep">·</span>
          <button className="link-btn" onClick={(e) => { e.currentTarget.focus(); setNoticeOpen(true); }}>{t('disclaimer.footerLink')}</button>
          <span className="grow" />
          <span>{t('app.footerVersion')}</span>
        </footer>

        {noticePresent && (
          <Suspense fallback={null}>
            <NoticeModal open={noticeOpen} closing={!noticeOpen} mustAcknowledge={!ackd} onAcknowledge={acceptNotice} onClose={() => setNoticeOpen(false)} />
          </Suspense>
        )}

        {labPackOpen && <ToolLoadBoundary {...toolUnavailable} onClose={() => setLabPackOpen(false)}>
          <Suspense fallback={null}><LabPackModal onClose={() => setLabPackOpen(false)} /></Suspense>
        </ToolLoadBoundary>}
        {calcOpen && (
          <ToolLoadBoundary {...toolUnavailable} onClose={() => setCalcOpen(false)}>
            <Suspense fallback={null}>
              <CalculatorDrawer open={calcOpen} onClose={() => setCalcOpen(false)} store={store} />
            </Suspense>
          </ToolLoadBoundary>
        )}

        {jumpPresent && (
          <ToolLoadBoundary {...toolUnavailable} onClose={() => setQuickJumpOpen(false)}>
            <Suspense fallback={null}>
              <QuickJump open={quickJumpOpen} closing={!quickJumpOpen} onClose={() => setQuickJumpOpen(false)} tabs={TABS} current={tab} recent={recentTabs} entries={visible}
                groups={groups} inventory={inventory} recipes={customRecipes} onGoTo={goTo} onReplay={replay} onPrefill={prefill} onScale={scaleRecord} />
            </Suspense>
          </ToolLoadBoundary>
        )}

        {navEditorOpen && (
          <ToolLoadBoundary {...toolUnavailable} onClose={() => setNavEditorOpen(false)}>
            <Suspense fallback={null}>
              <NavEditor tabs={TABS} onClose={() => setNavEditorOpen(false)} />
            </Suspense>
          </ToolLoadBoundary>
        )}
      </div>
    </>
  );
}
