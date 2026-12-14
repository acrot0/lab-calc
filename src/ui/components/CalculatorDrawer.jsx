import { fmt } from '../format.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { UNIT_KEYS } from './calculator-keys.mjs';
import CalculatorKeypad from './CalculatorKeypad.jsx';
import UnitConverter from './UnitConverter.jsx';

import { useCalculator } from './use-calculator';
import { useCalculatorPosition } from './use-calculator-position';
export default function CalculatorDrawer({ open, onClose, store }) {
  const { pos, winRef, headRef, onPointerDown } = useCalculatorPosition(open, store);
  const { degrees, setDegrees, panel, setPanel, filled, hasTarget, applyFill, inputRef, src, setSrc, evaluateNow, result, dimLabel, memory, fields, selectedField, setSelectedFieldId, targetDisplayLabel, latestResults, focusEntry, press, history, historyOpen, setHistoryOpen, setHistory, closeRef, t } = useCalculator(open, onClose);
  if (!open) return null;
  return (
    <>
      {/* No scrim: the window stays put while the form behind it is used. See
          the note where `.calc-scrim` used to be in styles.css. */}
      <aside
        ref={winRef}
        className="calc-drawer"
        role="dialog"
        aria-modal="false"
        aria-label={t('convert.calcTitle')}
        style={{ left: pos.x, top: pos.y }}
      >
        {/* Only `pointerdown` is bound here; the move and up handlers live on
            the window, because that is where a captured pointer's events are
            delivered. See the note on `onPointerMove`. */}
        <header
          className="calc-head"
          ref={headRef}
          onPointerDown={onPointerDown}
          style={{ cursor: 'grab' }}
        >
          <h2>{t('convert.calcTitle')}</h2>
          <div className="calc-head-actions">
            <button
              type="button"
              className={`calc-mode${degrees ? ' is-on' : ''}`}
              aria-pressed={degrees}
              onClick={() => setDegrees((v) => !v)}
              title={t('convert.calcAngleMode')}
            >
              {degrees ? 'DEG' : 'RAD'}
            </button>
            <button
              type="button"
              className="icon-btn"
              ref={closeRef}
              onClick={onClose}
              aria-label={t('convert.calcClose')}
              title={t('convert.calcClose')}
            >
              <Icons.close size={ICON_SIZE.control} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/*
          The panel switch.

          A calculator and a unit converter answer the same question at two
          levels — "what is 5 g over 250 mL" and "what is 25 °C in K" — and
          keeping them in one window means neither needs the other's screen.
          The tab strip is above the body so it reads as a property of the
          window rather than of the entry, which is what it is.

          The keypad is not rendered while the converter is showing: the digits
          and `=` would be dead keys there, and a key that does nothing reads as
          a broken window rather than as a different panel.
        */}
        <div className="calc-tabs" role="tablist" aria-label={t('convert.calcTitle')}>
          <button
            type="button"
            role="tab"
            className={`calc-tab${panel === 'calc' ? ' is-on' : ''}`}
            aria-selected={panel === 'calc'}
            onClick={() => setPanel('calc')}
          >
            <Icons.calc size={ICON_SIZE.inline} aria-hidden="true" />
            {t('convert.mode_calc')}
          </button>
          <button
            type="button"
            role="tab"
            className={`calc-tab${panel === 'units' ? ' is-on' : ''}`}
            aria-selected={panel === 'units'}
            onClick={() => setPanel('units')}
          >
            <Icons.convert size={ICON_SIZE.inline} aria-hidden="true" />
            {t('convert.mode_convert')}
          </button>
        </div>

        {panel === 'units' && (
          <div className="calc-body">
            <UnitConverter
              compact
              onFill={hasTarget ? (v) => applyFill(Number(v.toPrecision(12)).toString()) : null}
            />
            {filled && <p className="calc-filled-note">{t('convert.calcFilled')}</p>}
          </div>
        )}

        {panel === 'calc' && (
        <div className="calc-body">
          <input
            ref={inputRef}
            className="calc-input"
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck="false"
            value={src}
            placeholder={t('convert.calcPlaceholder')}
            onChange={(e) => setSrc(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') evaluateNow(); }}
            aria-label={t('convert.calcLabel')}
          />

          <div className="calc-readout" role="status" aria-live="polite">
            {result === null && <span className="calc-idle">{t('convert.calcEmpty')}</span>}
            {result?.error && <span className="calc-error">{result.error}</span>}
            {result && !result.error && (
              <>
                <span className="calc-value">{fmt(result.value, 10)}</span>
                {result.unit && <span className="calc-unit">{result.unit}</span>}
                {dimLabel && <span className="calc-dim">{dimLabel}</span>}
              </>
            )}
          </div>

          {/*
            The memory indicator.

            It only appears once something has been stored, and it shows the
            value rather than a bare "M" — a memory that says only that it is
            occupied leaves the user to recall what is in it, which on a
            calculator with an `M+` is the whole question.
          */}
          {memory && (
            <div className="calc-mem" role="status">
              <span className="calc-mem-tag">M</span>
              <span className="calc-mem-value">{fmt(memory.value, 8)}</span>
              {memory.unit && <span className="calc-mem-unit">{memory.unit}</span>}
            </div>
          )}

          {/* Filling the field behind the window is the reason the window can
              stay open at all.

              It is always present, and disabled when there is nowhere to write
              — rather than hidden. A button that comes and goes is a button the
              user has to work out the rules for; a disabled one with a reason
              beside it teaches the rule in one reading. The label names the
              destination, because the target survives losing focus and may be a
              field the user has since scrolled away from. */}
          <div className="calc-fill-row">
            {fields.length > 0 && (
              <select
                className="calc-target-select"
                aria-label={t('calc.targetField')}
                value={selectedField?.id ?? ''}
                onChange={(e) => setSelectedFieldId(e.target.value)}
              >
                {fields.map((f, idx) => (
                  <option key={f.id} value={f.id}>
                    {f.label ?? t('calc.unnamedField', { n: idx + 1 })}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="calc-fill"
              disabled={!hasTarget || !result || !!result.error}
              title={hasTarget ? undefined : t('convert.calcFillNoTarget')}
              onClick={() => {
                /*
                 * Write the value at the precision a person can use.
                 *
                 * `String(result.value)` gives all seventeen digits a double
                 * carries — `2.1389459274469544` for a perfectly ordinary
                 * dilution — which is unreadable in a form field, and false
                 * precision besides: the calculator's own readout shows ten
                 * significant figures, so the rest is noise the user cannot
                 * check. Twelve significant figures is more than any bench
                 * measurement justifies and short enough to read at a glance.
                 *
                 * `Number(...)` at the end strips the trailing zeros that
                 * `toPrecision` pads with, so 0.500000000000 comes back as 0.5.
                 */
                const text = Number(result.value.toPrecision(12)).toString();
                applyFill(text);
              }}
            >
              <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />
              {filled
                ? t('convert.calcFilled')
                : (targetDisplayLabel ? t('convert.calcFillInto', { field: targetDisplayLabel }) : t('convert.calcFill'))}
            </button>
          </div>
          {!hasTarget && (
            <p className="calc-fill-hint">{t('convert.calcFillNoTarget')}</p>
          )}

          {latestResults.length > 0 && (
            <div className="calc-result-chips" role="group" aria-label={t('calc.currentResults')}>
              <span className="calc-result-chips-label">{t('calc.useResult')}</span>
              {latestResults.slice(0, 5).map((item) => {
                const numText = Number(item.value.toPrecision(12)).toString();
                const valueWithUnit = item.unit ? `${numText} ${item.unit}` : numText;
                const chipText = item.label ? `${item.label}: ${valueWithUnit}` : valueWithUnit;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="calc-chip calc-result-chip"
                    title={chipText}
                    onClick={() => {
                      setSrc((s) => `${s}${numText}`);
                      focusEntry();
                    }}
                  >
                    {chipText}
                  </button>
                );
              })}
            </div>
          )}

          <div className="calc-units" role="group" aria-label={t('convert.calcUnits')}>
            {UNIT_KEYS.map((u) => (
              <button key={u} type="button" className="calc-chip" onClick={() => setSrc((s) => `${s} ${u}`)}>
                {u}
              </button>
            ))}
          </div>

          {/*
            The keypad, shared with the calculator panel on the convert tab.

            It owns its own function-page state, so the drawer no longer holds
            `fnPage` — two surfaces rendering the same pad from one source is
            the point, and a page held in each caller is how they drift.
          */}
          <CalculatorKeypad onKey={press} onFocus={focusEntry} idPrefix="drawer" />

          {/*
            The recent expressions, behind a disclosure.

            Below the keypad rather than above it, and closed until asked for.
            Both halves of that are about the same thing: the window's cap is
            sized so the whole keypad is on screen when it opens, and a list
            that grew under the keys as the user worked would push the keypad
            up the window and move the digits under the thumb — the exact
            failure the readout's `min-height` exists to prevent. Closed, it
            takes no height at all; opened, it is capped and scrolls inside
            itself, so the keypad moves once and then never again.

            Tapping a row puts the expression back in the entry rather than
            replaying it, so it can be edited before it is evaluated again —
            which is what "that sum again with a different number" needs.
          */}
          {history.length > 0 && (
            <div className={`calc-history${historyOpen ? ' is-open' : ''}`}>
              <button
                type="button"
                className="calc-history-toggle"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((v) => !v)}
              >
                <Icons.history size={ICON_SIZE.inline} aria-hidden="true" />
                {t('convert.calcHistory')}
                <span className="calc-history-count">{history.length}</span>
              </button>
              {historyOpen && (
                <>
                  <ul>
                    {history.map((h) => (
                      <li key={h.text}>
                        <button type="button" onClick={() => setSrc(h.text)} title={h.text}>
                          <span className="calc-history-src">{h.text}</span>
                          <span className="calc-history-out">
                            {fmt(h.value, 8)}{h.unit ? ` ${h.unit}` : ''}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="calc-history-clear"
                    onClick={() => setHistory([])}
                  >
                    {t('convert.calcHistoryClear')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        )}
      </aside>
    </>
  );
}
