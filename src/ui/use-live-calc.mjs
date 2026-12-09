import { browserStorage } from '../runtime/browser-storage';
import {
  useState, useEffect, useRef, useCallback,
} from 'react';

export const AUTO_SAVE_KEY = 'lab-calc.autoSave.v1';

/**
 * Load whether live calculation edits should automatically save to history.
 * Defaults to `false` so live previews do not pollute history on partial input.
 */
export function loadAutoSave(store) {
  try {
    const s = store === undefined ? browserStorage() : store;
    const raw = s?.getItem(AUTO_SAVE_KEY);
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

/** Persist the auto-save preference to storage. */
export function saveAutoSave(store, val) {
  try {
    const s = store === undefined ? browserStorage() : store;
    if (!s) return false;
    s.setItem(AUTO_SAVE_KEY, val ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}

/**
 * Debounced live calculation hook.
 *
 * Runs `computeFn()` synchronously on initial enabled render and after `delay`
 * ms whenever `deps` change, or immediately via `triggerNow()`.
 */
export function useLiveCalc(computeFn, deps = [], { delay = 200, enabled = true } = {}) {
  const computeRef = useRef(computeFn);
  computeRef.current = computeFn;

  const timerRef = useRef(null);
  const skipFirstRef = useRef(enabled);

  const [state, setState] = useState(() => {
    if (!enabled) return { result: null, error: null };
    try {
      return { result: computeFn() ?? null, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err : new Error(String(err)),
      };
    }
  });

  const runNow = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    try {
      const next = computeRef.current() ?? null;
      setState({ result: next, error: null });
      return next;
    } catch (err) {
      setState({
        result: null,
        error: err instanceof Error ? err : new Error(String(err)),
      });
      return null;
    }
  }, []);

  useEffect(() => {
    if (skipFirstRef.current) {
      skipFirstRef.current = false;
      return undefined;
    }
    if (!enabled) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return undefined;
    }
    if (delay <= 0) {
      runNow();
      return undefined;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      runNow();
    }, delay);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, delay, runNow, ...(Array.isArray(deps) ? deps : [])]);

  return {
    result: state.result,
    error: state.error,
    triggerNow: runNow,
  };
}
