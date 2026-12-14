import { useI18n } from '../preferences-bindings.jsx';
import { ELEMENTS, categoryOf, blockOf, propertiesOf } from '../../core/elements';
import { useState, useRef, useEffect } from 'react';
import { ELEMENT_CATEGORY_COLOR, BLOCK_COLOR, sequentialColor } from '../palette.mjs';
import { positionOf, valueOf } from '../heat.mjs';
import { fmt } from '../format.mjs';
import { phaseAt, PHASE_COLORS } from './PhaseControl.jsx';

export default function PeriodicGrid({ matched, colorBy, compare, toggleCompare, selected, setSelected, tempK, ranges, stateLabel }) {
  const { t } = useI18n();
  const [hover,setHover] = useState(null);
  const gridRef = useRef(null);
  // The table scrolls horizontally, so a tooltip positioned inside it would be
  // clipped at the edge. Fixed positioning escapes that, at the cost of going
  // stale when the page moves — hence hiding it on scroll rather than trying to
  // track the cell.
  useEffect(() => {
    if (!hover) return undefined;
    const hide = () => setHover(null);
    globalThis.addEventListener('scroll', hide, { passive: true, capture: true });
    return () => globalThis.removeEventListener('scroll', hide, { capture: true });
  }, [hover]);
  /** Bring the first search hit into view once, when the query settles. */
  useEffect(() => {
    if (!matched || matched.size === 0) return;
    const first = ELEMENTS.find((e) => matched.has(e.symbol));
    gridRef.current?.querySelector(`[data-symbol="${first.symbol}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [matched]);

  /**
   * Arrow-key navigation across the grid.
   *
   * Tab alone means 118 stops to reach the far end. Moving by group and period
   * follows the layout the eye already reads, and it steps over the unoccupied
   * cells — the gap between groups 2 and 3, and the empty row 9 — which would
   * otherwise swallow a keypress with no visible response.
   */
  function onKeyDown(e) {
    const delta = {
      ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    }[e.key];
    if (!delta || !selected) return;
    const [dGroup, dPeriod] = delta;

    const cur = selected;
    const candidates = ELEMENTS.filter((el) => {
      if (el.symbol === cur.symbol) return false;
      if (dPeriod !== 0) {
        return dPeriod > 0 ? el.period > cur.period : el.period < cur.period;
      }
      return el.period === cur.period
        && (dGroup > 0 ? el.group > cur.group : el.group < cur.group);
    });
    if (candidates.length === 0) return;
    e.preventDefault();

    // Nearest in the direction of travel, then nearest on the other axis, so
    // the cursor lands somewhere the eye can follow rather than jumping.
    const key = dPeriod !== 0
      ? (el) => [Math.abs(el.period - cur.period), Math.abs(el.group - cur.group)]
      : (el) => [Math.abs(el.group - cur.group), Math.abs(el.period - cur.period)];
    candidates.sort((a, b) => {
      const [a1, a2] = key(a);
      const [b1, b2] = key(b);
      return a1 - b1 || a2 - b2;
    });

    const next = candidates[0];
    setSelected(next);
    gridRef.current?.querySelector(`[data-symbol="${next.symbol}"]`)?.focus();
  }
  /** Inline style for one cell: background follows the chosen colouring. */
  function cellStyle(el) {
    const props = propertiesOf(el.number);
    if (colorBy === 'category') return tinted(ELEMENT_CATEGORY_COLOR[categoryOf(el)]);
    if (colorBy === 'block') return tinted(BLOCK_COLOR[blockOf(el)]);
    if (colorBy === 'state') {
      const st = phaseAt(props, tempK);
      if (st === 'unknown') return { background: 'transparent', borderColor: 'var(--border)' };
      const color = PHASE_COLORS[st];
      return {
        background: `color-mix(in srgb, ${color} 20%, transparent)`,
        borderColor: `color-mix(in srgb, ${color} 53.333%, transparent)`,
      };
    }
    // Viridis, not a rainbow. A rainbow ramp is not monotonic in lightness, so
    // it draws boundaries where the data is smooth and is unreadable in
    // greyscale; see the note in palette.mjs. Same function the legend uses, so
    // the two cannot drift apart.
    const pos = positionOf(valueOf(el, props, colorBy), ranges[colorBy]);
    // No measurement for this element: render it as an explicit gap rather
    // than a shade at the bottom of the ramp, which would assert a value.
    if (pos === null) return { background: 'transparent', borderColor: 'var(--border)' };
    return tinted(sequentialColor(pos));
  }

  const dim = (el) => (matched && !matched.has(el.symbol) ? ' is-dim' : '');
  return <>
      <div className="ptable-wrap">
        <div className="ptable" role="group" aria-label={t('elements.tableLabel')} ref={gridRef} onKeyDown={onKeyDown}>
          {/* Group numbers along the top, period numbers down the left. */}
          {Array.from({ length: 18 }, (_, i) => (
            <span className="paxis paxis-group" key={`g${i + 1}`} style={{ gridColumn: i + 2, gridRow: 1 }}>
              {i + 1}
            </span>
          ))}
          {[1, 2, 3, 4, 5, 6, 7].map((p) => (
            <span className="paxis paxis-period" key={`p${p}`} style={{ gridColumn: 1, gridRow: p + 1 }}>
              {p}
            </span>
          ))}
          {/* The detached rows are labelled by name, not by period: 9 and 10
              are this table's internal coordinates and mean nothing to a reader. */}
          <span className="paxis paxis-f" style={{ gridColumn: 1, gridRow: 10 }}>
            {t('elements.cat_lanthanide')}
          </span>
          <span className="paxis paxis-f" style={{ gridColumn: 1, gridRow: 11 }}>
            {t('elements.cat_actinide')}
          </span>

          {ELEMENTS.map((el, idx) => (
            <button
              key={el.symbol}
              type="button"
              data-symbol={el.symbol}
              // One tab stop for the whole grid; arrows move within it.
              tabIndex={selected?.symbol === el.symbol ? 0 : -1}
              className={`pcell${dim(el)}${selected?.symbol === el.symbol ? ' is-on' : ''}${compare.includes(el.symbol) ? ' is-cmp' : ''}`}
              // --i drives the staggered entrance; it is capped so the last
              // element does not arrive visibly late behind the first.
              style={{
                gridColumn: el.group + 1,
                gridRow: el.period + 1,
                '--i': Math.min(idx, 40),
                ...cellStyle(el),
              }}
              aria-label={`${el.number} ${el.symbol} ${el.zh}`}
              aria-pressed={selected?.symbol === el.symbol}
              onClick={(e) => {
                // Ctrl/Cmd-click adds to the comparison. A plain click still
                // selects, because that is what the cell has always done and
                // turning every click into a comparison would break the detail
                // panel for the reader who only wants to look one element up.
                if (e.ctrlKey || e.metaKey) { e.preventDefault(); toggleCompare(el.symbol); return; }
                setSelected(el);
              }}
              onMouseEnter={(e) => setHover({ el, rect: e.currentTarget.getBoundingClientRect() })}
              onMouseLeave={() => setHover(null)}
              onFocus={(e) => setHover({ el, rect: e.currentTarget.getBoundingClientRect() })}
              onBlur={() => setHover(null)}
            >
              {/* The number and the Chinese name are already in the button's
                  accessible name, so the visible copies are hidden from
                  assistive tech — otherwise the cell announces its contents
                  twice, and the visible text stops matching the label. */}
              <span className="pcell-z" aria-hidden="true">{el.number}</span>
              <span className="pcell-sym">{el.symbol}</span>
              <span className="pcell-name" aria-hidden="true">{el.zh}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Hover/focus readout. Placed above the cell when there is room, below
          when there is not, so it never runs off the top of the viewport. */}
      {hover && (() => {
        const { el, rect } = hover;
        const above = rect.top > 120;
        const hProps = propertiesOf(el.number);
        const hState = colorBy === 'state' ? phaseAt(hProps, tempK) : null;
        return (
          <div
            className="eltip"
            style={{
              left: Math.min(Math.max(rect.left + rect.width / 2, 90), globalThis.innerWidth - 90),
              top: above ? rect.top - 8 : rect.bottom + 8,
              transform: above ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
            }}
          >
            <strong>{el.symbol}</strong> {el.zh} · {el.name}
            <span className="eltip-row">
              {t('elements.mass')} {fmt(el.mass, 4)} g/mol
            </span>
            {hState ? (
              <span className="eltip-row">
                {`${stateLabel(hState)} @ ${tempK} K`}
                {hProps?.melt != null ? ` · mp ${fmt(hProps.melt, 4)} K` : ''}
                {hProps?.boil != null ? ` · bp ${fmt(hProps.boil, 4)} K` : ''}
              </span>
            ) : (
              <span className="eltip-row">{t(`elements.cat_${categoryOf(el)}`)}</span>
            )}
          </div>
        );
      })()}

  </>;
}
function tinted(color) {
  return { background: `${color}33`, borderColor: `${color}88` };
}
