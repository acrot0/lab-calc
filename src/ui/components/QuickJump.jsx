import words from '../locales/instruments/QuickJump.mjs';
import { useOverlayFocus } from '../use-overlay-focus.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n, useNavOrder } from '../preferences-bindings.jsx';

import { ActiveIndicator } from '../primitives/ActiveIndicator';
import { searchQuickJump, moveSelection, instantEval, uiFallback } from '../quick-jump.mjs';
import { makeBenchSearch } from '../bench-search.mjs';
import { scaleKind } from '../scale-inputs.mjs';
import { STANDARD_RECIPES } from '../../core/aqueous';
import { compileIntent } from '../../core/intent-compiler';
import ReactionGuard from './ReactionGuard.jsx';

const EMPTY_RECENT_TABS = [];

function highlightMatch(text, query) {
  const needle = query.trim();
  const index = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (index < 0) return text;
  const end = index + needle.length;
  return <>{text.slice(0, index)}<mark>{text.slice(index, end)}</mark>{text.slice(end)}</>;
}

/**
 * The quick-jump palette: one box that searches every tab and every saved
 * calculation.
 *
 * Rendered as a centred modal rather than a dropdown because it is reachable
 * from the keyboard alone (`Ctrl+P`) and must be the one thing in focus while
 * it is open — a dropdown anchored to the topbar would drag the eye across
 * the screen for something that is fundamentally a command, not a navigation
 * menu.
 *
 * ## The two lists
 *
 * Tabs first, history below. A tab is a destination; a record is a
 * destination *plus* a replay. Selecting a record runs the same `replay` path
 * the history panel uses, so the palette is not a second implementation of
 * restoration — it is a second doorway into the one that exists.
 */
export default function QuickJump({
  open, closing = false, onClose, tabs, current, recent = EMPTY_RECENT_TABS, entries, onGoTo, onReplay, onPrefill, onScale,
  groups = EMPTY_RECENT_TABS, inventory = EMPTY_RECENT_TABS, recipes = EMPTY_RECENT_TABS, onCommand,
}) {
  const { t, locale } = useI18n();
  const tx = (key, params) => uiFallback(t, locale, key, params);
  const { order } = useNavOrder();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef(null);
  useOverlayFocus(open, inputRef);
  const listRef = useRef(null);
  const copyTimerRef = useRef(null);

  const emptyQuery = !query.trim();
  const orderedTabs = useMemo(() => {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const seen = new Set();
    const out = [];
    for (const id of emptyQuery ? [...recent, ...order] : order) {
      const tab = byId.get(id);
      if (tab && !seen.has(id)) { out.push(tab); seen.add(id); }
    }
    for (const tab of tabs) {
      if (!seen.has(tab.id)) { out.push(tab); seen.add(tab.id); }
    }
    return out;
  }, [tabs, order, emptyQuery, recent]);

  const intent = useMemo(() => compileIntent(query,inventory,locale), [query,inventory,locale]);
  const instant = useMemo(() => intent ? null : instantEval(query), [query,intent]);
  const en = locale==='en';

  const search = useMemo(() => makeBenchSearch({
    tabs, entries, groups, inventory, recipes: [...STANDARD_RECIPES, ...recipes],
  }, t), [tabs, entries, groups, inventory, recipes, t]);
  const results = useMemo(() => {
    const direct = searchQuickJump(orderedTabs, entries, query, t);
    if (!query.trim() || query.trim().startsWith('#')) return { ...direct, extras: [] };
    const fuzzy = search(query.trim().slice(0, 160));
    const merge = (exact, additional, limit) => {
      const seen = new Set(exact.map(({ id }) => id));
      return [...exact, ...additional.filter(({ id }) => !seen.has(id))].slice(0, limit);
    };
    return {
      tabs: merge(direct.tabs, fuzzy.filter((r) => r.kind === 'tab').map((r) => ({ id: r.recordId })), 7),
      history: merge(direct.history, fuzzy.filter((r) => r.kind === 'history')
        .map((r) => ({ id: r.recordId, entry: r.item, summary: r.title })), 6),
      extras: fuzzy.filter((r) => r.kind === 'inventory' || r.kind === 'recipe' || r.kind === 'tool').slice(0, 8),
    };
  }, [orderedTabs, entries, query, search, t]);

  const rows = useMemo(() => [
    ...results.tabs.map((r) => ({ kind: 'tab', ...r })),
    ...results.history.map((r) => ({ kind: 'history', ...r })),
    ...results.extras,
  ], [results]);
  const offset = intent || instant?.prefillInputs ? 1 : 0;
  const resultIndex = selected - offset;

  /*
   * Every change of the query resets the cursor to the first row: a cursor
   * left where it was points at a row that may no longer exist, and pointing
   * at nothing is how Enter comes to do the wrong thing silently.
   */
  useEffect(() => { setSelected(0); setCopied(false); }, [query]);

  // Focus the box on open, and clear it so the palette opens ready for a new
  // query rather than showing the last one. Both happen in the same effect
  // because they are one gesture: the palette opening.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(0);
    setCopied(false);
  }, [open]);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  // Keep the highlighted row in view when the cursor moves past the list's
  // edge. `scrollIntoView({ block: 'nearest' })` moves the list the minimum
  // needed, so it does not jump when the cursor is already visible.
  useEffect(() => {
    listRef.current
      ?.querySelectorAll('[data-qj-index]')
      // jsdom does not implement `scrollIntoView`; guard rather than stub, so
      // the component itself is honest in any environment.
      ?.[resultIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [resultIndex]);


  function choose(row) {
    if (!row) return;
    if (row.kind === 'tab') onGoTo(row.id);
    else if (row.kind === 'history') onReplay(row.entry);
    else if (row.kind === 'recipe') onPrefill?.('buffer', { tabMode: row.item.type === 'mixture' ? 'mixtures' : 'recipes', recipeId: row.recordId });
    else if (row.kind === 'tool') onPrefill?.('convert', { mode: row.recordId });
    else if (row.item.stockConc) {
      onPrefill?.('dilute', { inventoryId: row.recordId, stockConc: Number(row.item.stockConc), targetConc: '', targetVolumeMl: '', title: row.title });
    } else if (row.item.formula) {
      onPrefill?.('weigh', { inventoryId: row.recordId, formula: row.item.formula });
    } else onPrefill?.('inventory', { inventoryId: row.recordId, inventoryName: row.title });
    onClose();
  }

  function openInstantPrefill() {
    if (!instant?.prefillInputs) return;
    if (onPrefill) onPrefill(instant.kind, instant.prefillInputs);
    else if (instant.kind === 'buffer') onGoTo?.('buffer');
    else if (onReplay) onReplay({ kind: 'stockFromSolid', inputs: instant.prefillInputs });
    else onGoTo?.('weigh');
    onClose();
  }

  function acceptIntent(bench=false) {
    if (!intent || intent.kind==='invalid' || (bench && intent.blocked)) return;
    if (intent.command) onCommand?.(intent.command,intent.seconds);
    else if (intent.source) onPrefill?.('chempad',{source:intent.source,bench:bench && intent.kind==='mix'});
    onClose();
  }

  async function copyInstant() {
    const answer=intent?.answer??instant?.answerText;
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer);
    } catch {
      return;
    }
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
  }

  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (intent && (e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='c' &&
        e.target.selectionStart===e.target.selectionEnd) {
      e.preventDefault();
      void copyInstant();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((i) => moveSelection(i, 1, rows.length + offset));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((i) => moveSelection(i, -1, rows.length + offset));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (resultIndex < 0 && intent) acceptIntent(e.shiftKey);
      else if (resultIndex < 0) openInstantPrefill();
      else if (rows[resultIndex]) choose(rows[resultIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  const listId = 'quick-jump-list';

  if (!open && !closing) return null;
  return (
    <div
      className="scrim lc-overlay-motion"
      data-exiting={!open || undefined}
      inert={!open}
      aria-hidden={!open}
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="quick-jump"
        role="dialog"
        aria-modal="true"
        aria-label={t('quickJump.title')}
      >
        <div className="quick-jump-input">
          <Icons.search size={ICON_SIZE.inline} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={rows[resultIndex] ? `${listId}-${resultIndex}` : undefined}
            aria-autocomplete="list"
            placeholder={t('quickJump.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>

        {intent && <section className="pad-intent" data-current={resultIndex<0 || undefined}>
          <output>{intent.answer}</output>
          {intent.reagents && <ReactionGuard reagents={intent.reagents}/>}
          {intent.kind!=='invalid' && <div className="pad-tools">
            <button type="button" className="lc-btn lc-btn--primary lc-btn--sm" onClick={()=>acceptIntent()}>
              {intent.command?(words.run[en ? 1 : 0]):'ChemPad'} <kbd>Enter</kbd>
            </button>
            {intent.kind==='mix' && !intent.blocked && <button type="button" className="lc-btn lc-btn--sm" onClick={()=>acceptIntent(true)}>
              {words.bench[en ? 1 : 0]} <kbd>Shift + Enter</kbd>
            </button>}
            {!intent.command && <button type="button" className="lc-btn lc-btn--sm" onClick={copyInstant}>
              {copied?tx('quickJump.copied'):tx('quickJump.copy')}
            </button>}
          </div>}
        </section>}
        {emptyQuery && <div className="pad-hints">
          {['250 mL: 50 mM Tris + 150 mM NaCl', 'Fe2O3 + CO -> Fe + CO2', '> darkroom'].map(text=>
            <button key={text} type="button" onClick={()=>{setQuery(text);inputRef.current?.focus();}}>{text}</button>)}
        </div>}
        {instant && (
          <div
            className="quick-jump-instant"
            data-current={resultIndex < 0 || undefined}
            role="region"
            aria-label={tx('quickJump.instantTitle')}
            style={{
              margin: 'var(--s2) var(--s3) 0',
              padding: 'var(--s3)',
              borderRadius: 'var(--r-md)',
              border: '1px solid var(--accent-line, var(--border-strong))',
              background: 'var(--accent-soft)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--s3)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ minWidth: 0, flex: '1 1 180px' }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--s2)',
                fontSize: 'var(--t-xs)',
                color: 'var(--text-dim)',
                marginBottom: '2px',
              }}>
                <Icons.example size={ICON_SIZE.inline} aria-hidden="true" />
                <span style={{ fontWeight: 600, color: 'var(--accent)' }}>
                  {tx('quickJump.instantTitle')}
                </span>
                {instant.detailText && (
                  <span style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}>
                    {instant.detailText}
                  </span>
                )}
              </div>
              <div
                className="quick-jump-instant-val"
                style={{
                  fontSize: 'var(--t-lg)',
                  fontWeight: 600,
                  color: 'var(--text)',
                  fontVariantNumeric: 'tabular-nums slashed-zero',
                }}
              >
                {instant.answerText}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', flex: 'none' }}>
              <button
                type="button"
                className="quick-jump-instant-btn"
                onClick={copyInstant}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: 'var(--r-sm)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--surface)',
                  color: 'var(--text)',
                  fontSize: 'var(--t-xs)',
                  fontWeight: 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {copied && <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />}
                {copied ? tx('quickJump.copied') : tx('quickJump.copy')}
              </button>
              {instant.prefillInputs && (
                <button
                  type="button"
                  className="quick-jump-instant-btn is-primary"
                  onClick={openInstantPrefill}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '5px 10px',
                    borderRadius: 'var(--r-sm)',
                    border: '1px solid var(--accent)',
                    background: 'var(--accent)',
                    color: 'var(--accent-ink)',
                    fontSize: 'var(--t-xs)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Icons.weigh size={ICON_SIZE.inline} aria-hidden="true" />
                  {instant.kind === 'buffer' ? t('tabs.buffer') : tx('quickJump.openWeigh')}
                </button>
              )}
            </div>
          </div>
        )}

        <div
          ref={listRef}
          className="quick-jump-list"
          id={listId}
          role="listbox"
          aria-label={t('quickJump.results', { n: rows.length })}
        >
          <ActiveIndicator revision={`${query}:${resultIndex}`} selector='[aria-selected="true"]' />
          {/*
           * Groups inside a listbox are `role=group` with their own label —
           * a bare presentation div between the options is invalid APG and
           * drops the heading from the accessibility tree.
           */}
          {results.tabs.length > 0 && (
            <div className="quick-jump-group" role="group" aria-label={t('quickJump.tabsGroup')}>
              {t('quickJump.tabsGroup')}
            </div>
          )}
          {results.tabs.map((r, i) => {
            const TabIcon = tabs.find((tab) => tab.id === r.id)?.icon;
            return (
              <button
                type="button"
                key={r.id}
                role="option"
                id={`${listId}-${i}`}
                aria-selected={resultIndex === i}
                data-qj-index={i}
                data-qj-kind="tab"
                className={`quick-jump-item${resultIndex === i ? ' is-selected' : ''}`}
                onMouseEnter={() => setSelected(i + offset)}
                onClick={() => choose(rows[i])}
              >
                {TabIcon && <TabIcon size={ICON_SIZE.inline} aria-hidden="true" />}
                <span className="quick-jump-label">{highlightMatch(t(`tabs.${r.id}`), query)}</span>
                {r.id === current && (
                  <span className="quick-jump-now">{t('quickJump.current')}</span>
                )}
              </button>
            );
          })}

          {results.history.length > 0 && (
            <div className="quick-jump-group" role="group" aria-label={t('quickJump.historyGroup')}>
              {t('quickJump.historyGroup')}
            </div>
          )}
          {results.history.map((r, j) => {
            const i = results.tabs.length + j;
            return (
              <button
                type="button"
                key={r.id}
                role="option"
                id={`${listId}-${i}`}
                aria-selected={resultIndex === i}
                data-qj-index={i}
                className={`quick-jump-item${resultIndex === i ? ' is-selected' : ''}`}
                onMouseEnter={() => setSelected(i + offset)}
                onClick={() => choose(rows[i])}
              >
                <Icons.history size={ICON_SIZE.inline} aria-hidden="true" />
                <span className="quick-jump-label">{highlightMatch(r.summary, query)}</span>
              </button>
            );
          })}

          {results.extras.length > 0 && (
            <div className="quick-jump-group" role="group" aria-label={t('bench.searchSources')}>
              {t('bench.searchSources')}
            </div>
          )}
          {results.extras.map((r, j) => {
            const i = results.tabs.length + results.history.length + j;
            const Icon = r.kind === 'inventory' ? Icons.inventory : Icons.buffer;
            return (
              <button type="button" key={r.id} role="option" id={`${listId}-${i}`}
                aria-selected={resultIndex === i} data-qj-index={i}
                className={`quick-jump-item${resultIndex === i ? ' is-selected' : ''}`}
                onMouseEnter={() => setSelected(i + offset)} onClick={() => choose(r)}>
                <Icon size={ICON_SIZE.inline} aria-hidden="true" />
                <span className="quick-jump-label">{highlightMatch(r.title, query)}</span>
                <span>{r.kind === 'inventory' ? t('tabs.inventory') : t('buffer.tabModeRecipes')}</span>
              </button>
            );
          })}

          {rows.length === 0 && !instant && !intent && (
            <div className="quick-jump-empty" role="status">{t('quickJump.noMatch', { query })}</div>
          )}
        </div>

        <div className="quick-jump-foot" role="presentation">
          {rows[resultIndex]?.kind === 'history' && onScale && scaleKind(rows[resultIndex].entry?.kind) && (
            <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => {
              onScale(rows[resultIndex].entry, 2);
              onClose();
            }}>{t('bench.reuseDouble')}</button>
          )}
          <span><kbd>↑</kbd><kbd>↓</kbd> {t('quickJump.navigate')}</span>
          <span><kbd>↵</kbd> {t('quickJump.open')}</span>
          <span className="quick-jump-taghint">{t('quickJump.tagHint')}</span>
        </div>
      </div>
    </div>
  );
}
