import { useOverlayFocus } from '../use-overlay-focus.mjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluate } from '../../core/expression';
import { DIMENSION_KEYS } from '../../core/units';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { canFill, currentFieldLabel, fillField, fillFieldById, getLatestResults, listFields, onFieldChange, onFieldsListChange, onResultsChange } from '../field-bridge.mjs';
import { ACTIONS, asQuantity } from './calculator-actions.mjs';

/**
 * How many past expressions to keep.
 *
 * Session-scoped and never persisted. The history is there to save re-typing
 * within one sitting; writing it to storage would put a student's working on
 * disk with no way to clear it, which is not a thing this app should do without
 * being asked.
 */
const HISTORY_LIMIT = 12;

export function useCalculator(open, onClose) {
  const { t } = useI18n();
  const [src, setSrc] = useState('');
  const [degrees, setDegrees] = useState(false);
  // Whether a numeric field is currently claiming the fill target. Tracked in
  // state so the button appears and disappears as focus moves.
  const [canFillHere, setCanFillHere] = useState(false);
  // What that field is called. The target survives losing focus, so by the
  // time the button is visible the field may have been focused several tabs
  // ago — without its name the button cannot say where the value will land.
  const [fillTarget, setFillTarget] = useState(null);
  const [fields, setFields] = useState([]);
  const [selectedFieldId, setSelectedFieldId] = useState('');
  const [latestResults, setLatestResults] = useState([]);
  const lastActiveIdRef = useRef(null);
  const [filled, setFilled] = useState(false);
  // Which of the window's two panels is showing: the calculator or the unit
  // converter. See the note on `.calc-tabs`.
  const [panel, setPanel] = useState('calc');
  /*
   * Memory, the previous answer, and the recent expressions.
   *
   * All three are session-scoped: they live here and are never written to
   * storage. The previous answer is held as the whole result rather than as a
   * number so its unit survives — see `asQuantity`.
   */
  const [memory, setMemory] = useState(null);
  const [last, setLast] = useState(null);
  const [history, setHistory] = useState([]);
  // Closed by default: the window opens with the whole keypad visible, and the
  // history is the one thing in it that is not part of a calculation. See the
  // note on `.calc-history`.
  const [historyOpen, setHistoryOpen] = useState(false);
  const inputRef = useRef(null);
  /*
   * Focus the field when the window opens — on a device with a pointer.
   *
   * The focus exists so a hardware keyboard can be typed into without a click.
   * On a touch device it does the opposite of help: focusing summons the
   * software keyboard immediately, which on a phone covers the bottom half of
   * the keypad the user just opened. Someone who opened this window came to
   * press its keys, and the keys should be what is on screen.
   *
   * The field is still reachable by tapping it, which is how a touch user would
   * have got to it anyway. Restoring focus on close is left to the browser: the
   * window is opened by a shortcut or a button, and both keep their own focus.
   */
  const closeRef = useRef(null);
  const isTouch = globalThis.matchMedia?.('(pointer: coarse)')?.matches;
  useOverlayFocus(open, isTouch ? closeRef : inputRef);

  /*
   * Degrees are a conversion at the edge, not a parser mode.
   *
   * When the toggle is on, a bare number inside a trig call is converted to
   * radians before evaluation. Doing it here rather than in the parser keeps
   * the parser's meaning fixed: `sin(pi/2)` is 1 whether or not the toggle is
   * on, because it is already in radians and only bare degrees are rewritten.
   */
  const source = useMemo(() => {
    if (!degrees) return src;
    return src.replace(
      /\b(sin|cos|tan)\(\s*(-?\d+(?:\.\d+)?)\s*\)/g,
      (_, fn, n) => `${fn}((${n})*pi/180)`,
    );
  }, [src, degrees]);

  /*
   * The memory and the previous answer, as the engine's variable map.
   *
   * `ans` is the more recently useful of the two when they disagree, and it is
   * the one a user types without thinking, so it is always the last result.
   */
  const vars = useMemo(() => {
    const out = {};
    const a = asQuantity(last);
    if (a) out.ans = a;
    const m = asQuantity(memory);
    if (m) out.mem = m;
    return out;
  }, [last, memory]);

  const live = useMemo(() => {
    const text = source.trim();
    if (text === '') return null;
    try {
      const r = evaluate(text, vars);
      return {
        value: r.value, unit: r.unit, dimension: r.dimension, exponents: r.exponents, error: null,
      };
    } catch (e) {
      return { value: null, error: errorMessage(e, t) };
    }
  }, [source, vars, t]);

  /*
   * A committed answer, held against the entry that produced it.
   *
   * ## Why the readout freezes on `=`
   *
   * `ans` is the previous answer, and `=` is what updates it. That makes the
   * live evaluation self-referential: with `ans * 2` in the entry, pressing `=`
   * sets `ans` to 40 — and the entry, still reading `ans * 2`, immediately
   * re-evaluates against the *new* `ans` and shows 80. The number under the
   * user's finger changes the moment they ask for it, and `M+` then stores the
   * wrong one. Measured: `5 g / 250 mL`, `=`, `ans × 2`, `=`, `M+` put 80 g/L
   * in the memory where the answer on screen was 40.
   *
   * The fix is the behaviour every physical calculator already has: press `=`
   * and the answer is the answer. It stays put until the entry is edited, at
   * which point it goes live again. The frozen value is keyed on the entry text
   * that produced it, so an edit of any kind — a key, a backspace, a paste —
   * releases it without anything having to remember to.
   */
  const [committed, setCommitted] = useState(null);

  const result = useMemo(
    () => (committed && committed.src === src ? committed.result : live),
    [committed, src, live],
  );

  /*
   * The last good result, and the recent expressions.
   *
   * Recorded on `=` rather than on every keystroke: a history of every
   * intermediate state of one expression is not a history. `=` also moves the
   * result into `ans`, which is what makes a chained calculation work without
   * retyping — `5 g / 250 mL`, `=`, then `ans * 2`.
   */
  const evaluateNow = useCallback(() => {
    const text = src.trim();
    if (text === '' || result?.error || result?.value == null) return;
    const next = {
      value: result.value,
      unit: result.unit ?? null,
      exponents: result.exponents ?? [0, 0, 0, 0, 0, 0],
      dimension: result.dimension ?? null,
    };
    setCommitted({ src, result: next });
    setLast(next);
    setHistory((h) => {
      // A repeated expression is moved to the front rather than duplicated:
      // pressing `=` twice on the same sum is a common accident, and two
      // identical rows make the list look broken.
      const without = h.filter((x) => x.text !== text);
      return [{ text, ...next }, ...without].slice(0, HISTORY_LIMIT);
    });
  }, [src, result]);

  /*
   * What the actions need in order to run.
   *
   * Built once per render and handed to whichever action a key names. The
   * registry itself lives in `calculator-actions.mjs` so the key tables can be
   * checked against it without rendering anything — see `test/keypad.test.mjs`.
   */
  const actionCtx = useMemo(() => ({
    setSrc,
    setMemory,
    result,
    last,
    memory,
    commit: evaluateNow,
    // Twelve significant figures, which is more than any bench measurement
    // justifies and short enough that a recalled value does not push the rest
    // of the entry out of the box.
    formatNumber: (v) => Number(v.toPrecision(12)).toString(),
  }), [result, last, memory, evaluateNow]);

  /*
   * What a key does when pressed.
   *
   * The focus handling is separate from the insertion, because the keypad is
   * shared: the drawer wants focus returned to its entry, and the panel on the
   * convert tab wants the same. Handing it in as `onFocus` rather than having
   * the keypad reach for a ref means the shared component holds no opinion
   * about which surface it is in.
   */
  const press = useCallback((k) => {
    if (k.action) {
      ACTIONS[k.action]?.(actionCtx);
      return;
    }
    setSrc((s) => s + k.insert);
  }, [actionCtx]);

  // The entry keeps focus so a hardware keyboard can carry on typing after an
  // on-screen key is pressed, which is how a hybrid device is used.
  const focusEntry = useCallback(() => inputRef.current?.focus(), []);

  // Escape closes, which is what every overlay in this app does.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (e.key === 'Escape' && !e.defaultPrevented && winRef.current?.contains(target)) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  /*
   * Watch which field is claiming the fill target.
   *
   * Re-read on every render while open as well as on subscription, because the
   * target can be claimed by a field that mounted before this window opened —
   * the user focuses an input, then opens the calculator, and no change event
   * fires in between.
   */
  useEffect(() => {
    if (!open) return undefined;
    const syncTarget = () => {
      setCanFillHere(canFill());
      setFillTarget(currentFieldLabel());
    };
    const syncFields = (nextList) => {
      const snapshot = Array.isArray(nextList) ? nextList : listFields();
      setFields(snapshot);
      const active = snapshot.find((f) => f.active) ?? null;
      const activeId = active?.id ?? null;
      setSelectedFieldId((prev) => {
        if (activeId && activeId !== lastActiveIdRef.current) {
          lastActiveIdRef.current = activeId;
          return activeId;
        }
        if (!activeId) lastActiveIdRef.current = null;
        if (prev && snapshot.some((f) => f.id === prev)) return prev;
        return activeId ?? snapshot[0]?.id ?? '';
      });
    };
    syncTarget();
    syncFields();
    setLatestResults(getLatestResults());
    const offField = onFieldChange(syncTarget);
    const offList = onFieldsListChange(syncFields);
    const offResults = onResultsChange(setLatestResults);
    return () => {
      lastActiveIdRef.current = null;
      offField();
      offList();
      offResults();
    };
  }, [open]);

  const selectedField = fields.length > 0
    ? (fields.find((f) => f.id === selectedFieldId) ?? fields.find((f) => f.active) ?? fields[0])
    : null;
  const hasTarget = canFillHere || Boolean(selectedField);
  const targetDisplayLabel = selectedField?.label ?? fillTarget;
  const applyFill = (text) => {
    const ok = selectedField ? fillFieldById(selectedField.id, text) : fillField(text);
    if (ok) {
      setFilled(true);
      window.setTimeout(() => setFilled(false), 1600);
    }
  };

  const dimLabel = result?.dimension
    ? (DIMENSION_KEYS.includes(result.dimension)
      ? t(`convert.dim_${result.dimension}`)
      : result.dimension)
    : null;

  return { degrees, setDegrees, panel, setPanel, filled, hasTarget, applyFill, inputRef, src, setSrc, evaluateNow, result, dimLabel, memory, fields, selectedField, setSelectedFieldId, targetDisplayLabel, latestResults, focusEntry, press, history, historyOpen, setHistoryOpen, setHistory, closeRef, t };
}
