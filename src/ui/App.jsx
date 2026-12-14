import words from './locales/instruments/App.mjs';
import { Component, useState, useMemo, useEffect, useCallback, useRef, useSyncExternalStore, lazy, Suspense } from 'react';
import { Icons, ICON_SIZE } from './icons.jsx';
import { resolveStore, planReplay } from './history.mjs';
import { SAVE_FAILED } from '../runtime/save-file';
import { PERSIST_UNKNOWN, requestPersistence, shouldRequest } from './durability.mjs';
import { usePreferenceSelector, usePreferencesStore } from './state/preferences-store';
import { useI18n, useTheme } from './preferences-bindings.jsx';
import { tabDirection } from './tab-motion.mjs';
import { useExitPresence } from './state/exit-presence.mjs';
import { scenarioFor } from './scenarios.mjs';
import NavRail from './components/NavRail.jsx';
import MobileNav from './components/MobileNav.jsx';
import InstallPrompt from './components/InstallPrompt.jsx';
import { groupOf } from './nav-groups.mjs';
import { useRecords } from './use-records.mjs';
import { downloadSealedBundle } from './export.mjs';
import { BenchToaster, benchError, offerBenchUndo } from './components/BenchToaster.jsx';
import BenchOnboarding from './components/BenchOnboarding.jsx';
import { addItem } from './inventory.mjs';

import { useRecordActions } from './use-record-actions';
import { useOverlayNavigation } from './use-overlay-navigation';
import { useGlobalShortcuts } from './use-global-shortcuts';
import InstrumentHeader from './InstrumentHeader';
import { useDock } from './workspace-dock';
import { PaneDivider, SecondPane, TransferMenu } from './components/PaneDock';
import CompareDock from './components/CompareDock';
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
  { id: 'chempad', icon: Icons.chempad, Component: lazy(() => import('./tabs/ChemPadTab.jsx')) },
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
  const leftSheet = useRef(null);
  const rightSheet = useRef(null);
  const closeMobileHistory = useCallback(() => setMobileHistoryOpen(false), []);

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

  // PWA Service Worker update notification
  useEffect(() => {
    const onSwUpdate = (e) => {
      const fn = e?.detail?.applyUpdate;
      if (typeof fn === 'function') setSwUpdateFn(() => fn);
    };
    window.addEventListener('lab-calc:sw-update', onSwUpdate);
    return () => window.removeEventListener('lab-calc:sw-update', onSwUpdate);
  }, []);

  useOverlayNavigation({ benchLayer, noticeOpen, quickJumpOpen, calcOpen, navEditorOpen, settingsOpen, mobileHistoryOpen, mobileNavOpen, labPackOpen, ackd, setBenchLayer, setNoticeOpen, setQuickJumpOpen, setCalcOpen, setNavEditorOpen, setSettingsOpen, setMobileHistoryOpen, setMobileNavOpen, setLabPackOpen });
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

  const { record, scaleRecord, remove, restore, restoreMany, clear, visible, deleted, todayCount, makeGroup, rename, noteGroup, dropGroup, setRecordGroup, setMeta, setNote, inventory, saveInventory, customRecipes, exportExtras, exportBackup, importEntries, saveTimers } = useRecordActions({ entries, groups, edit, pending, ledger, setPulseKey, t });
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

  const { dual, command, ratio, setRatio, secondary, setSecondary } = useDock(prefill, saveTimers);
  useGlobalShortcuts({ goTo, tabRef, TAB_IDS, setQuickJumpOpen, setCalcOpen, setHistoryCollapsed, setSettingsOpen, command });
  const active = TABS.find((x) => x.id === tab) ?? TABS[0];
  const toolUnavailable = { message: t('app.toolLoadFailed'), reload: t('app.toolReload'), close: t('disclaimer.close') };
  const activeGroup = groupOf(active.id);
  const hideHistory = dual || active.id === 'dashboard' || historyCollapsed;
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
        <InstrumentHeader {...{ t, locale, todayCount, pulseKey, activeGroup, active, setQuickJumpOpen, pending, saveFailed, historyCollapsed, setHistoryCollapsed, mobileHistoryOpen, setMobileHistoryOpen, scenario, runScenario, calcOpen, setCalcOpen, settingsOpen, setSettingsOpen, dual, command }} />

        {swUpdateFn && (
          <div className="sw-update-banner" role="status">
            <span>{words.aNewVersionIsReady[locale === 'en' ? 1 : 0]}</span>
            <button type="button" className="control" onClick={swUpdateFn}>
              {words.reload[locale === 'en' ? 1 : 0]}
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
          <main data-dual={dual || undefined} style={dual ? { gridTemplateColumns: 'minmax(0,' + ratio + 'fr) 12px minmax(0,' + (100-ratio) + 'fr)' } : undefined} className={`split${active.id === 'elements' || hideHistory ? ' is-wide' : ''}`}>
            <div data-pane="primary" ref={workRef} className="work" data-tab-dir={tabDir}>
              {active.id === 'dashboard' && ready && ackd && entries.length === 0 && !onboardingDone && (
                <BenchOnboarding onChoose={finishOnboarding} />
              )}
              <ToolLoadBoundary key={active.id} {...toolUnavailable}>
                <Suspense fallback={<CardSkeleton label={t(`tabs.${active.id}`)} />}>
                  {active.id === 'dashboard'
                    ? <ActiveTab entries={visible} onReplay={replay} onGoTo={goTo} onPrefill={prefill} recentTabs={recentTabs} />
                    : <ActiveTab sheetRef={leftSheet} key={resetSignal} onRecord={record} onPrefill={prefill} canDeduct={ready && ledger?.status === 'idb_primary'} restored={restored} resetSignal={resetSignal} theme={resolved} />}
                </Suspense>
              </ToolLoadBoundary>
            </div>
            {dual && <>
              <PaneDivider ratio={ratio} setRatio={setRatio} />
              <ToolLoadBoundary key={'second-'+secondary} {...toolUnavailable} onClose={() => command('split')}>
                <SecondPane sheetRef={rightSheet} {...{ secondary, setSecondary, record, prefill, resolved, t }} tabs={TABS} canDeduct={ready && ledger?.status === 'idb_primary'} />
              </ToolLoadBoundary>
            </>}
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

        <svg width="0" height="0" aria-hidden="true" className="optical-filter">
          <defs><filter id="red-channel" colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values="1 .65 .35 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" />
          </filter></defs>
        </svg>
        <CompareDock />
        <TransferMenu tabs={TABS} goTo={goTo} />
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
              <QuickJump onCommand={command} open={quickJumpOpen} closing={!quickJumpOpen} onClose={() => setQuickJumpOpen(false)} tabs={TABS} current={tab} recent={recentTabs} entries={visible}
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
