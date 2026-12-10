// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { WorkbenchForm } from '../src/ui/primitives/CalculatorWorkbench';

it('steps through usable fields and saves through the single primary action', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const save = vi.fn();
  const press = (field: HTMLElement, options: KeyboardEventInit = {}) => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options }));
  };
  try {
    await act(async () => {
      root.render(<WorkbenchForm actions={<button className="lc-btn--primary" onClick={save}>Save</button>}>
        <input id="first" />
        <input disabled />
        <div hidden><input /></div>
        <textarea id="notes" />
        <input id="last" defaultValue="42" />
      </WorkbenchForm>);
    });
    const first = container.querySelector<HTMLInputElement>('#first')!;
    const notes = container.querySelector<HTMLTextAreaElement>('#notes')!;
    const last = container.querySelector<HTMLInputElement>('#last')!;
    const primary = container.querySelector<HTMLButtonElement>('button')!;
    first.focus();
    press(first, { isComposing: true });
    expect(document.activeElement).toBe(first);
    press(first);
    expect(document.activeElement).toBe(notes);
    press(notes);
    expect(document.activeElement).toBe(notes);
    press(notes, { ctrlKey: true });
    press(notes, { metaKey: true });
    press(notes, { ctrlKey: true, repeat: true });
    expect(save).toHaveBeenCalledTimes(2);
    last.focus();
    press(last);
    expect(document.activeElement).toBe(primary);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
