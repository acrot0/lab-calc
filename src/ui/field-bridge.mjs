/**
 * The bridge that lets the calculator fill in the field you were editing.
 *
 * ## Why a module and not props
 *
 * The calculator is mounted at the app root and the fields live inside fifteen
 * different tabs, several levels down. Threading a callback from the root into
 * every `NumField` would mean every tab taking a prop it does not use, and a
 * new tab forgetting it would fail silently — the button would just never
 * appear.
 *
 * So the fields register themselves here and the calculator asks. The
 * dependency runs one way: the fields know about this module, the calculator
 * knows about this module, and neither knows about the other.
 *
 * ## What "the field you were editing" means
 *
 * Focus is the signal. When a numeric field takes focus it becomes the target;
 * when it loses focus it stays the target, because the user's next action is
 * clicking into the calculator — which is exactly the moment focus leaves. Only
 * a *different* numeric field taking focus replaces it.
 *
 * A target that has since unmounted (a tab change, a dynamic row removed) is
 * dropped rather than written to, so a value cannot land in a field that is no
 * longer on screen.
 */

/** The element currently accepting a filled value, or null. */
let target = null;
const instrumentSources = new WeakMap();

/**
 * What that field is called, in the reader's language.
 *
 * The button says 「填入 目标浓度 (mol/L)」 rather than 「填入字段」. A target
 * survives losing focus — the user's next action is clicking into the
 * calculator, which is the moment focus leaves — so by the time the button is
 * visible the field may have been focused several tabs ago, and a button that
 * does not name it gives no way to tell which box the number is about to land
 * in. The label is the same string the field renders above itself, passed in by
 * the field rather than looked up, so the two cannot disagree.
 */
let targetLabel = null;

/** Listeners, so the calculator can show or hide its fill button reactively. */
const listeners = new Set();

/** Listeners for live field registry changes (mount, unmount, focus). */
const listListeners = new Set();

/** Registered live fields keyed by stable id (`f-1`, `f-2`, ...). */
const fieldRegistry = new Map();
let nextFieldId = 1;

/** Max result chips retained per mounted result source. */
const MAX_RESULTS_PER_SOURCE = 8;

/** Live result snapshots keyed by `sourceId` in most-recent-last order. */
const resultsBySource = new Map();

/** Listeners for live result snapshot updates. */
const resultListeners = new Set();

function normalizeLabel(label) {
  return typeof label === 'string' && label.trim() !== '' ? label : null;
}

function pruneDisconnected(notify = true) {
  let removed = false;
  for (const [id, entry] of fieldRegistry) {
    if (!entry.el || !entry.el.isConnected) {
      fieldRegistry.delete(id);
      removed = true;
    }
  }
  if (removed && notify) {
    announceList();
  }
  return removed;
}

function buildFieldSnapshot() {
  pruneDisconnected(false);
  const out = [];
  for (const entry of fieldRegistry.values()) {
    out.push({
      id: entry.id,
      label: entry.label,
      el: entry.el,
      active: entry.el === target,
    });
  }
  return out;
}

function announceList() {
  if (listListeners.size === 0) return;
  const snapshot = buildFieldSnapshot();
  for (const fn of listListeners) fn(snapshot);
}

function announce() {
  for (const fn of listeners) fn(target);
  announceList();
}

function announceResults() {
  if (resultListeners.size === 0) return;
  const latest = getLatestResults();
  for (const fn of resultListeners) fn(latest);
}

/**
 * Register a field as the fill target.
 *
 * `label` is optional: a caller that does not have one still gets a working
 * fill, it just cannot be named. Returns the unregister function, so a caller
 * can pass it straight to an effect's cleanup.
 */
export function claimField(el, label) {
  target = el;
  targetLabel = normalizeLabel(label);
  announce();
  return () => {
    // Only clear if we are still the current target — otherwise unmounting an
    // old field would wipe a newer one that had already taken over.
    if (target === el) {
      target = null;
      targetLabel = null;
      announce();
    }
  };
}

/** The current target, or null. */
/** @internal */
export function currentField() {
  return target;
}

/** What the current target is called, or null when there is none. */
export function currentFieldLabel() {
  return target && target.isConnected ? targetLabel : null;
}

/**
 * Drop the target.
 *
 * Only for tests and for a caller that knows the whole form has gone; ordinary
 * unmounting goes through the release function `claimField` returns.
 */
/** @internal */
export function clearField() {
  target = null;
  targetLabel = null;
  announce();
}

/**
 * Whether a field can be filled right now.
 *
 * The element must still be in the document: a tab switch unmounts the field
 * without any event this module can hook, so liveness is checked on read
 * rather than trusted from registration time.
 */
export function canFill() {
  return !!(target && target.isConnected);
}

/*
 * Find the native `value` setter by walking up from the element itself.
 *
 * Not `instanceof HTMLInputElement`: that needs a DOM global, which is absent
 * outside a browser, and it says nothing about a `<textarea>` or a future
 * control. The setter lives on whichever prototype in the chain owns it, and
 * searching for it is both more general and testable without a DOM.
 *
 * Calling the *native* setter is the point. React installs its own `value`
 * property on the node to track the last rendered value; assigning through
 * that tracker updates the tracker without React seeing a change, and the
 * next keystroke is then diffed against a value React never learned about.
 * Bypassing to the prototype setter is what makes the assignment look like
 * user input.
 */
function writeElementValue(el, text) {
  if (!el || !el.isConnected) return false;
  const prev = el.value;
  // Walk starting from the prototype so we bypass the instance-level `value`
  // property React's `trackValueOnNode` defines directly on `<input>` /
  // `<textarea>` nodes. Calling React's own instance setter updates both the
  // DOM and React's `_valueTracker` in lockstep, causing React to see no delta
  // and silently swallow the subsequent `input` event (the box visibly shows
  // the filled number while the tab's state and result stay at their defaults).
  // Fall back to the own descriptor only for plain non-DOM test doubles.
  let proto = Object.getPrototypeOf(el);
  let setter = null;
  while (proto && !setter) {
    setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    proto = Object.getPrototypeOf(proto);
  }
  if (!setter) {
    setter = Object.getOwnPropertyDescriptor(el, 'value')?.set ?? null;
  }
  if (!setter) return false;

  setter.call(el, text);
  if (el._valueTracker && typeof el._valueTracker.setValue === 'function') {
    el._valueTracker.setValue(prev);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/**
 * Write a value into the target field.
 *
 * Dispatches a real `input` event rather than setting `.value` alone. React
 * tracks the previous value on the DOM node, and a bare assignment leaves that
 * tracker stale — the next keystroke would then be diffed against the old value
 * and the field would appear to swallow it. The native setter plus a bubbling
 * `input` event is what makes React see the change as user input.
 *
 * @returns {boolean} whether the value was written
 */
export function fillField(text) {
  return writeElementValue(currentField(), text);
}

export function fillInstrumentField(id, value, unit, source) {
  const el = currentField();
  if (!el || el.id !== id || el.disabled || el.readOnly || el.dataset.instrumentUnit !== unit
      || el.ownerDocument.activeElement !== el || el.closest('[inert]')) return false;
  const previous = instrumentSources.get(el);
  if (previous?.value === value && previous.source.raw === source.raw && previous.source.simulated === source.simulated) return true;
  if (!writeElementValue(el, String(value))) return false;
  instrumentSources.set(el, { value, source });
  el.addEventListener('input', () => instrumentSources.delete(el), { once: true });
  return true;
}

export function instrumentSourceFor(id, value) {
  const el = globalThis.document?.getElementById(id);
  const reading = el && instrumentSources.get(el);
  return reading && reading.value === value && Number(el.value) === value ? reading.source : undefined;
}

export function clearInstrumentSource(id) {
  const el = globalThis.document?.getElementById(id);
  if (el) instrumentSources.delete(el);
}

/** Subscribe to target changes. Returns an unsubscribe function. */
export function onFieldChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Register a mounted input/textarea in the live field registry.
 *
 * Returns an unregister cleanup function. Disconnected elements are pruned
 * automatically so unmounted tabs never linger in target dropdowns.
 */
export function registerField(el, label) {
  if (!el) return () => {};
  pruneDisconnected(false);

  const cleanLabel = normalizeLabel(label);
  let entry = null;
  for (const existing of fieldRegistry.values()) {
    if (existing.el === el) {
      entry = existing;
      entry.label = cleanLabel;
      break;
    }
  }

  if (!entry) {
    const id = `f-${nextFieldId++}`;
    entry = { id, label: cleanLabel, el };
    if (el.dataset) el.dataset.bridge = id;
    fieldRegistry.set(id, entry);
  }

  announceList();

  return () => {
    const current = fieldRegistry.get(entry.id);
    if (current && current.el === el) {
      fieldRegistry.delete(entry.id);
      if (target === el) {
        target = null;
        targetLabel = null;
        announce();
      } else {
        announceList();
      }
    }
  };
}

/**
 * List all currently connected registered fields in registration order.
 */
export function listFields() {
  return buildFieldSnapshot();
}

/**
 * Fill a specific registered field by `id` and promote it as the active target.
 *
 * @returns {boolean} whether the value was written
 */
export function fillFieldById(id, text) {
  pruneDisconnected(true);
  const entry = fieldRegistry.get(id);
  if (!entry || !writeElementValue(entry.el, text)) return false;

  target = entry.el;
  targetLabel = entry.label;
  announce();
  return true;
}

/**
 * Subscribe to mount, unmount, and focus changes of the live field registry.
 */
export function onFieldsListChange(fn) {
  listListeners.add(fn);
  return () => listListeners.delete(fn);
}

/**
 * Publish live numeric result items for a mounted panel (`sourceId`).
 *
 * Keeps finite numbers only, deduplicates by label+unit, caps at 8 items, and
 * returns a cleanup function that clears this source on unmount.
 */
export function publishResults(sourceId, items) {
  const key = String(sourceId ?? 'default');
  const rawList = Array.isArray(items) ? items : [];
  const seen = new Set();
  const normalized = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.value !== 'number' || !Number.isFinite(item.value)) continue;

    const label = typeof item.label === 'string'
      ? item.label.trim()
      : String(item.label ?? '').trim();
    const unit = typeof item.unit === 'string' ? item.unit.trim() : '';
    const dedupKey = label !== '' ? `${label}\0${unit}` : `\0${unit}\0${item.value}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    normalized.push({
      id: `${key}:${normalized.length}`,
      label,
      value: item.value,
      unit,
    });
    if (normalized.length >= MAX_RESULTS_PER_SOURCE) break;
  }

  resultsBySource.delete(key);
  resultsBySource.set(key, normalized);
  announceResults();

  return () => {
    if (resultsBySource.get(key) === normalized) {
      resultsBySource.delete(key);
      announceResults();
    }
  };
}

/**
 * Return up to 8 active result items from the most recently published source.
 */
export function getLatestResults() {
  let latest = null;
  for (const list of resultsBySource.values()) {
    latest = list;
  }
  return latest ? latest.map((item) => ({ ...item })) : [];
}

/**
 * Reset all published result snapshots (primarily for tests).
 */
/** @internal */
export function clearResults() {
  if (resultsBySource.size === 0) return;
  resultsBySource.clear();
  announceResults();
}

/**
 * Subscribe to live result snapshot updates. Returns an unsubscribe function.
 */
export function onResultsChange(fn) {
  resultListeners.add(fn);
  return () => resultListeners.delete(fn);
}
