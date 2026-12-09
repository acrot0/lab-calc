import { useEffect, useMemo, useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { WorkbenchPanel } from '../primitives';
import { recordSummary } from '../summaries.mjs';
import { KIND_TO_TAB } from '../history.mjs';
import { sortForDisplay, expiryStatus, daysLeft, normalizeInventory } from '../inventory.mjs';
import { formatRemaining, normalizeTimers } from '../timers.mjs';
import { useLedgerData } from '../state/ledger-data.jsx';
import { uiFallback } from '../quick-jump.mjs';
import { savedBenchRecipes } from '../../core/recipes';

const QUICK_TABS = ['weigh', 'dilute', 'buffer', 'curve'];
const DAY_MS = 86400000;
const RING_R = 9;
const RING_CIRC = 2 * Math.PI * RING_R;

const COCKPIT_CSS = `
.dash-cockpit {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--s4);
}
@media (min-width: 720px) {
  .dash-cockpit {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.dash-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--s3);
  padding: var(--s4);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
}
.dash-cell-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s2);
  flex-wrap: wrap;
}
.dash-cell-head h2 {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin: 0;
  font-size: var(--t-sm);
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--text);
}
.dash-cell-head h2 > svg { color: var(--text-dim); flex: none; }
.dash-head-actions {
  display: flex;
  align-items: center;
  gap: var(--s1);
  flex-wrap: wrap;
}
.dash-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--r-full);
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text-mid);
  font: inherit;
  font-size: var(--t-xs);
  font-weight: 500;
  line-height: 1.5;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease);
}
.dash-pill:hover {
  border-color: var(--accent-line, var(--accent));
  background: var(--accent-soft);
  color: var(--text);
}
.dash-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--r-full);
  font-size: var(--t-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dash-badge.is-expired {
  background: var(--err-soft);
  border: 1px solid var(--err-line);
  color: var(--err-ink);
}
.dash-badge.is-expiring {
  background: var(--warn-soft);
  border: 1px solid var(--warn-line);
  color: var(--warn-ink);
}
.dash-timer-ring {
  flex: none;
  display: block;
}
.dash-pulse-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s2);
}
.dash-stat {
  min-width: 0;
  padding: var(--s2) var(--s3);
  border-radius: var(--r-sm);
  border: 1px solid var(--border);
  background: var(--surface);
}
.dash-stat-label {
  display: block;
  font-size: var(--t-xs);
  color: var(--text-dim);
}
.dash-stat-val {
  display: block;
  margin-top: 2px;
  font-size: var(--t-lg);
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.dash-subhead {
  font-size: var(--t-xs);
  font-weight: 500;
  color: var(--text-dim);
  margin: 0 0 var(--s1);
}
.dash-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s2);
}
.dash-chip-count {
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}
`;

function TimerRing({ leftMs, totalMs }) {
  const ratio = totalMs > 0 ? Math.max(0, Math.min(1, leftMs / totalMs)) : 0;
  const offset = RING_CIRC * (1 - ratio);
  const stroke = ratio <= 0.15 ? 'var(--warn)' : 'var(--accent)';
  return (
    <svg
      className="dash-timer-ring"
      width={22}
      height={22}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r={RING_R}
        fill="none"
        stroke="var(--border-strong)"
        strokeWidth="2.5"
      />
      <circle
        cx="12"
        cy="12"
        r={RING_R}
        fill="none"
        stroke={stroke}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={RING_CIRC}
        strokeDashoffset={offset}
        transform="rotate(-90 12 12)"
      />
    </svg>
  );
}

/**
 * The home screen: a 2x2 bench cockpit covering recent calculations,
 * reagent expiry alerts, active bench timers, and weekly pulse.
 */
export default function DashboardTab({ entries = [], onReplay, onGoTo, onPrefill, recentTabs = [] }) {
  const { t, locale } = useI18n();
  const tx = (key, params) => uiFallback(t, locale, key, params);
  const [now, setNow] = useState(() => Date.now());

  const [inventory] = useLedgerData('inventory', normalizeInventory);
  const [timers] = useLedgerData('timers', normalizeTimers);
  const [recipes] = useLedgerData('customRecipes');
  const favorites = savedBenchRecipes(recipes).filter((item) => item.favorite).slice(0, 6);
  const shortcuts = [...new Set([...recentTabs.filter((id) => id !== 'dashboard'), ...QUICK_TABS])].slice(0, 4);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const recent = useMemo(() => entries.slice(0, 5), [entries]);
  const shelfWarnings = useMemo(
    () => sortForDisplay(inventory.filter(
      (x) => ['expired', 'expiring'].includes(expiryStatus(x, now)),
    ), now).slice(0, 5),
    [inventory, now],
  );
  const running = useMemo(
    () => timers.filter((x) => x.endAt > now).slice(0, 4),
    [timers, now],
  );

  const pulse = useMemo(() => {
    const todayDate = new Date(now);
    const startOfDay = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate(),
    ).getTime();
    const weekAgo = now - 7 * DAY_MS;

    let todayCount = 0;
    let weekCount = 0;
    const tabCounts = new Map();

    for (const e of entries) {
      if (!e) continue;
      const ms = Date.parse(e.at);
      if (Number.isFinite(ms)) {
        if (ms >= startOfDay && ms <= now + 60000) todayCount += 1;
        if (ms >= weekAgo && ms <= now + 60000) weekCount += 1;
      }
      const tabId = KIND_TO_TAB[e.kind];
      if (tabId) tabCounts.set(tabId, (tabCounts.get(tabId) ?? 0) + 1);
    }

    const topTabs = [...tabCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, count]) => ({ id, count }));

    return { todayCount, weekCount, topTabs };
  }, [entries, now]);

  function ago(iso) {
    const ms = now - Date.parse(iso);
    if (!Number.isFinite(ms) || ms < 0) return '';
    const min = Math.floor(ms / 60000);
    if (min < 1) return t('dash.justNow');
    if (min < 60) return t('dash.minAgo', { n: min });
    const h = Math.floor(min / 60);
    if (h < 24) return t('dash.hourAgo', { n: h });
    return t('dash.dayAgo', { n: Math.floor(h / 24) });
  }

  return (
    <WorkbenchPanel className="dash-card">
      <style>{COCKPIT_CSS}</style>
      <div className="moat-launch">
        <section>
          <h2>{tx('dash.quickJump')}</h2>
          <div className="dash-chips">
            {shortcuts.map((id) => {
              const Glyph = Icons[id];
              return <button key={id} type="button" className="lc-btn lc-btn--ghost" onClick={() => onGoTo?.(id)}>
                {Glyph && <Glyph size={ICON_SIZE.inline} aria-hidden="true" />}{t(`tabs.${id}`)}
              </button>;
            })}
          </div>
        </section>
        <section>
          <h2>{t('moat.favorites')}</h2>
          {favorites.length ? <div className="dash-chips">{favorites.map(({ id, name }) => (
            <button key={id} type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill?.('buffer', { tabMode: 'mixtures', recipeId: id })}>{name}</button>
          ))}</div> : <p className="dash-empty">{t('moat.noFavorites')}</p>}
          <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill?.('buffer', { tabMode: 'mixtures' })}>{t('moat.mixtures')}</button>
        </section>
      </div>
      <div className="dash-cockpit">
        {/* Block 1: Recent calculations */}
        <section className="dash-cell" aria-label={t('dash.recent')}>
          <div className="dash-cell-head">
            <h2>
              <Icons.history size={ICON_SIZE.inline} aria-hidden="true" />
              {t('dash.recent')}
            </h2>
            <div className="dash-head-actions">
              <button type="button" className="dash-pill" onClick={() => onGoTo?.('weigh')}>
                <Icons.add size={ICON_SIZE.inline} aria-hidden="true" />
                {tx('dash.newWeigh')}
              </button>
              <button type="button" className="dash-pill" onClick={() => onGoTo?.('dilute')}>
                <Icons.add size={ICON_SIZE.inline} aria-hidden="true" />
                {tx('dash.newDilute')}
              </button>
            </div>
          </div>

          {recent.length === 0 ? (
            <p className="dash-empty">{t('dash.recentEmpty')}</p>
          ) : (
            <ul className="dash-list">
              {recent.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className="dash-row"
                    onClick={() => onReplay?.(e)}
                    title={t('history.replay')}
                  >
                    <span className="dash-main">{recordSummary(e, t)}</span>
                    <span className="dash-aside">{ago(e.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Block 2: Reagent alerts */}
        <section className="dash-cell" aria-label={t('dash.shelf')}>
          <div className="dash-cell-head">
            <h2>
              <Icons.beaker size={ICON_SIZE.inline} aria-hidden="true" />
              {t('dash.shelf')}
            </h2>
            <button type="button" className="dash-pill" onClick={() => onGoTo?.('inventory')}>
              {t('tabs.inventory')}
            </button>
          </div>

          {shelfWarnings.length === 0 ? (
            <p className="dash-empty">{t('dash.shelfOk')}</p>
          ) : (
            <ul className="dash-list">
              {shelfWarnings.map((item) => {
                const status = expiryStatus(item, now);
                const d = daysLeft(item.expiry, now);
                const StatusIcon = status === 'expired' ? Icons.warning : Icons.notice;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`dash-row is-${status}`}
                      onClick={() => onGoTo?.('inventory')}
                    >
                      <span className="dash-main">{item.name}</span>
                      <span className={`dash-badge is-${status}`}>
                        <StatusIcon size={ICON_SIZE.inline} aria-hidden="true" />
                        {status === 'expired'
                          ? t('inv.expired')
                          : t('inv.expiring', { n: Math.max(d ?? 0, 0) })}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Block 3: Running timers */}
        <section className="dash-cell" aria-label={t('dash.timers')}>
          <div className="dash-cell-head">
            <h2>
              <Icons.timers size={ICON_SIZE.inline} aria-hidden="true" />
              {t('dash.timers')}
            </h2>
            <button type="button" className="dash-pill" onClick={() => onGoTo?.('timers')}>
              {t('tabs.timers')}
            </button>
          </div>

          {running.length === 0 ? (
            <p className="dash-empty">{t('dash.timersEmpty')}</p>
          ) : (
            <ul className="dash-list">
              {running.map((timer) => {
                const left = timer.endAt - now;
                return (
                  <li key={timer.id}>
                    <button
                      type="button"
                      className={`dash-row${left <= 0 ? ' is-expired' : ''}`}
                      onClick={() => onGoTo?.('timers')}
                    >
                      <TimerRing leftMs={left} totalMs={timer.totalMs} />
                      <span className="dash-main">{timer.label}</span>
                      <span className="dash-aside">
                        {left <= 0
                          ? t('timers.overdue', { time: formatRemaining(-left) })
                          : formatRemaining(left)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Block 4: Bench pulse */}
        <section className="dash-cell" aria-label={tx('dash.pulse')}>
          <div className="dash-cell-head">
            <h2>
              <Icons.trend size={ICON_SIZE.inline} aria-hidden="true" />
              {tx('dash.pulse')}
            </h2>
          </div>

          <div className="dash-pulse-metrics">
            <div className="dash-stat">
              <span className="dash-stat-label">{tx('dash.todayCount')}</span>
              <span className="dash-stat-val">{pulse.todayCount}</span>
            </div>
            <div className="dash-stat">
              <span className="dash-stat-label">{tx('dash.weekCount')}</span>
              <span className="dash-stat-val">{pulse.weekCount}</span>
            </div>
          </div>

          {pulse.topTabs.length > 0 ? (
            <div>
              <p className="dash-subhead">{tx('dash.topKinds')}</p>
              <div className="dash-chips">
                {pulse.topTabs.map(({ id, count }) => {
                  const TabIcon = Icons[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      className="dash-pill"
                      onClick={() => onGoTo?.(id)}
                    >
                      {TabIcon && <TabIcon size={ICON_SIZE.inline} aria-hidden="true" />}
                      <span>{t(`tabs.${id}`)}</span>
                      <span className="dash-chip-count">×{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="dash-empty">{tx('dash.pulseEmpty')}</p>
          )}

        </section>
      </div>
    </WorkbenchPanel>
  );
}
