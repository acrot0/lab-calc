import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  claimField,
  currentField,
  canFill,
  fillField,
  onFieldChange,
  registerField,
  listFields,
  fillFieldById,
  onFieldsListChange,
  publishResults,
  getLatestResults,
  clearResults,
  onResultsChange,
} from '../src/ui/field-bridge.mjs';

/**
 * A minimal stand-in for an input element.
 *
 * `fillField` goes through the prototype's `value` setter and dispatches a real
 * `input` event, because that is what React needs to notice the change. The
 * fake has to model both, or the test would pass against an implementation that
 * does not work in a browser.
 */
/*
 * The `value` setter lives on a prototype, not on the instance.
 *
 * That is where it lives on a real DOM node, and `fillField` walks the chain to
 * find it — so putting it on the instance would make the fake pass against an
 * implementation that does not work on a real element.
 */
const FakeProto = {
  get value() { return this._value; },
  set value(v) { this._value = v; },
};

function fakeInput() {
  const listeners = new Map();
  const el = Object.create(FakeProto);
  Object.assign(el, {
    isConnected: true,
    _value: '',
    events: [],
    dispatchEvent(e) {
      for (const fn of listeners.get(e.type) ?? []) fn(e);
      return true;
    },
    addEventListener(t, fn) { listeners.set(t, [...(listeners.get(t) ?? []), fn]); },
    removeEventListener(t, fn) {
      listeners.set(t, (listeners.get(t) ?? []).filter((f) => f !== fn));
    },
  });
  el.addEventListener('input', (e) => el.events.push(e.type));
  return el;
}

// The module keeps its target and registries in module scope, so each test starts clean.
const registeredCleanups = [];
beforeEach(() => {
  while (registeredCleanups.length > 0) registeredCleanups.pop()();
  claimField(null)();
  clearResults();
});

describe('claimField', () => {
  it('should make the field the current target', () => {
    const el = fakeInput();
    claimField(el);
    expect(currentField()).toBe(el);
  });

  it('should replace the previous target when a second field claims', () => {
    // Focus moving between fields is the normal case, not an error.
    const a = fakeInput();
    const b = fakeInput();
    claimField(a);
    claimField(b);
    expect(currentField()).toBe(b);
  });

  it('should release only if still the current target', () => {
    /*
     * Unmounting an old field must not wipe a newer one that has already taken
     * over — React runs cleanups in an order the component cannot control, and
     * a stale cleanup clearing the live target would silently disable the fill
     * button.
     */
    const a = fakeInput();
    const b = fakeInput();
    const releaseA = claimField(a);
    claimField(b);

    releaseA();
    expect(currentField()).toBe(b);
  });

  it('should clear the target when the current field releases', () => {
    const a = fakeInput();
    claimField(a)();
    expect(currentField()).toBeNull();
  });
});

describe('canFill', () => {
  it('should be false with no target', () => {
    expect(canFill()).toBe(false);
  });

  it('should be true for a live target', () => {
    claimField(fakeInput());
    expect(canFill()).toBe(true);
  });

  it('should be false once the target has left the document', () => {
    /*
     * A tab switch unmounts the field without any event this module can hook,
     * so liveness has to be checked on read. Without it a value would be
     * written into a detached node and vanish.
     */
    const el = fakeInput();
    claimField(el);
    el.isConnected = false;
    expect(canFill()).toBe(false);
  });
});

describe('fillField', () => {
  it('should write the value and dispatch a bubbling input event', () => {
    // React tracks the previous value on the node; a bare assignment leaves the
    // tracker stale and the next keystroke appears to be swallowed. The event
    // is what makes React see it as user input.
    const el = fakeInput();
    claimField(el);
    expect(fillField('12.5')).toBe(true);
    expect(el.value).toBe('12.5');
    expect(el.events).toEqual(['input']);
  });

  it('should refuse when nothing is claimed', () => {
    expect(fillField('1')).toBe(false);
  });

  it('should refuse when the target has been detached', () => {
    const el = fakeInput();
    claimField(el);
    el.isConnected = false;
    expect(fillField('1')).toBe(false);
    expect(el.value).toBe('');
  });

  it('should preserve full precision rather than a rounded readout', () => {
    // The calculator rounds to ten significant figures for display; writing the
    // rounded text back would lose precision on every round trip.
    const el = fakeInput();
    claimField(el);
    fillField('0.123456789012345');
    expect(el.value).toBe('0.123456789012345');
  });
});

describe('onFieldChange', () => {
  it('should notify subscribers when the target changes', () => {
    const seen = [];
    const off = onFieldChange((t) => seen.push(t));

    const el = fakeInput();
    claimField(el);
    claimField(null)();
    off();

    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]).toBe(el);
    expect(seen.at(-1)).toBeNull();
  });

  it('should stop notifying once unsubscribed', () => {
    const fn = vi.fn();
    onFieldChange(fn)();
    claimField(fakeInput());
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('live field registry', () => {
  function mountField(el, label) {
    const off = registerField(el, label);
    registeredCleanups.push(off);
    return off;
  }

  it('registers fields with stable ids in order and marks active target', () => {
    const a = fakeInput();
    const b = fakeInput();
    mountField(a, '目标浓度 (mol/L)');
    mountField(b, '定容体积 (mL)');
    claimField(b, '定容体积 (mL)');

    const fields = listFields();
    expect(fields).toHaveLength(2);
    expect(fields[0].id).toMatch(/^f-\d+$/);
    expect(fields[1].id).toMatch(/^f-\d+$/);
    expect(fields[0].id).not.toBe(fields[1].id);
    expect(fields[0]).toMatchObject({ label: '目标浓度 (mol/L)', el: a, active: false });
    expect(fields[1]).toMatchObject({ label: '定容体积 (mL)', el: b, active: true });
  });

  it('prunes disconnected elements automatically', () => {
    const a = fakeInput();
    const b = fakeInput();
    mountField(a, 'A');
    mountField(b, 'B');
    a.isConnected = false;

    const fields = listFields();
    expect(fields).toHaveLength(1);
    expect(fields[0].el).toBe(b);
  });

  it('unregisters cleanly on unmount and clears target if it was active', () => {
    const a = fakeInput();
    const offA = mountField(a, 'A');
    claimField(a, 'A');
    expect(listFields()).toHaveLength(1);

    offA();
    expect(listFields()).toHaveLength(0);
    expect(currentField()).toBeNull();
  });

  it('fillFieldById writes via native setter, dispatches input, and promotes target', () => {
    const a = fakeInput();
    const b = fakeInput();
    mountField(a, '质量 (g)');
    mountField(b, '体积 (mL)');
    claimField(b, '体积 (mL)');

    const [{ id: idA }] = listFields();
    expect(fillFieldById(idA, '2.5')).toBe(true);
    expect(a.value).toBe('2.5');
    expect(a.events).toEqual(['input']);
    expect(currentField()).toBe(a);
    expect(listFields().find((f) => f.id === idA)?.active).toBe(true);
  });

  it('fillFieldById returns false for unknown or disconnected fields', () => {
    const a = fakeInput();
    mountField(a, '质量 (g)');
    const [{ id }] = listFields();
    a.isConnected = false;

    expect(fillFieldById(id, '1')).toBe(false);
    expect(fillFieldById('f-999999', '1')).toBe(false);
    expect(listFields()).toHaveLength(0);
  });

  it('notifies onFieldsListChange on mount, focus, fillFieldById, and unmount', () => {
    const events = [];
    const off = onFieldsListChange((list) => events.push(list.map((f) => `${f.label}:${f.active}`)));

    const a = fakeInput();
    const offA = mountField(a, '浓度');
    claimField(a, '浓度');
    const idA = listFields()[0].id;
    fillFieldById(idA, '3');
    offA();
    off();

    expect(events).toEqual([
      ['浓度:false'],
      ['浓度:true'],
      ['浓度:true'],
      [],
    ]);
  });
});

describe('live result snapshot bus', () => {
  it('filters non-finite numbers, deduplicates, and caps at 8 items', () => {
    const items = [
      { label: '质量', value: 5.844, unit: 'g' },
      { label: '质量', value: 9.999, unit: 'g' }, // duplicate label+unit
      { label: '坏值', value: Number.NaN, unit: 'g' },
      { label: '无穷', value: Number.POSITIVE_INFINITY, unit: 'g' },
      { label: '非数', value: '12', unit: 'g' },
      { label: '浓度', value: 0.1, unit: 'mol/L' },
      { label: 'R3', value: 3, unit: 'mL' },
      { label: 'R4', value: 4, unit: 'mL' },
      { label: 'R5', value: 5, unit: 'mL' },
      { label: 'R6', value: 6, unit: 'mL' },
      { label: 'R7', value: 7, unit: 'mL' },
      { label: 'R8', value: 8, unit: 'mL' },
      { label: 'R9', value: 9, unit: 'mL' },
    ];
    const off = publishResults('weigh', items);
    const latest = getLatestResults();

    expect(latest).toHaveLength(8);
    expect(latest[0]).toMatchObject({ label: '质量', value: 5.844, unit: 'g' });
    expect(latest[0].id).toBe('weigh:0');
    expect(latest.some((x) => x.label === 'R9')).toBe(false);
    off();
  });

  it('tracks latest source and restores previous source when latest unmounts', () => {
    const offA = publishResults('weigh', [{ label: '质量', value: 1.2, unit: 'g' }]);
    const offB = publishResults('dilution', [{ label: '母液体积', value: 25, unit: 'mL' }]);

    expect(getLatestResults()).toEqual([
      { id: 'dilution:0', label: '母液体积', value: 25, unit: 'mL' },
    ]);

    offB();
    expect(getLatestResults()).toEqual([
      { id: 'weigh:0', label: '质量', value: 1.2, unit: 'g' },
    ]);

    offA();
    expect(getLatestResults()).toEqual([]);
  });

  it('ignores stale cleanup after re-publishing the same sourceId', () => {
    const offOld = publishResults('weigh', [{ label: '质量', value: 1, unit: 'g' }]);
    const offNew = publishResults('weigh', [{ label: '质量', value: 2, unit: 'g' }]);

    offOld();
    expect(getLatestResults()).toEqual([
      { id: 'weigh:0', label: '质量', value: 2, unit: 'g' },
    ]);

    offNew();
    expect(getLatestResults()).toEqual([]);
  });

  it('notifies onResultsChange and resets cleanly with clearResults', () => {
    const seen = [];
    const off = onResultsChange((list) => seen.push(list.length));

    publishResults('pH', [{ label: 'pH', value: 7.4, unit: '' }]);
    clearResults();
    off();
    publishResults('pH', [{ label: 'pH', value: 6.8, unit: '' }]);

    expect(seen).toEqual([1, 0]);
  });
});
