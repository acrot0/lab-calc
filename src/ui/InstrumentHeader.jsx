import { Icons, ICON_SIZE } from './icons.jsx';
import SettingsMenu from './components/SettingsMenu.jsx';
import BrandMark from './components/BrandMark.jsx';

import InstrumentSwitches from './components/InstrumentSwitches.jsx';
export default function InstrumentHeader({ t, locale, todayCount, pulseKey, activeGroup, active, setQuickJumpOpen, pending, saveFailed, historyCollapsed, setHistoryCollapsed, mobileHistoryOpen, setMobileHistoryOpen, scenario, runScenario, calcOpen, setCalcOpen, settingsOpen, setSettingsOpen, dual, command }) {
  return (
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
            <InstrumentSwitches dual={dual} command={command} />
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
            {active.id !== 'dashboard' && !dual && (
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
            <button type="button" className="control" onClick={(e) => { e.currentTarget.focus(); setCalcOpen((v) => !v); }} aria-label={t('convert.calcOpen')} aria-expanded={calcOpen} title={`${t('convert.calcOpen')} (Ctrl+Shift+\\)`}>
              <Icons.calc size={ICON_SIZE.control} aria-hidden="true" />
              <span className="control-label">{t('convert.calcOpen')}</span>
            </button>
            <SettingsMenu open={settingsOpen} onOpenChange={setSettingsOpen} />
          </div>
        </header>
  );
}
