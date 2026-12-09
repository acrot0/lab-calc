// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PreferencesProvider } from '../src/ui/preferences-bindings.jsx';
import { memoryStore } from '../src/ui/history.mjs';
import LabTab from '../src/ui/tabs/LabTab.jsx';
import AppRoot from '../src/ui/AppRoot.jsx';
import { recipeShareLink } from '../src/runtime/share-recipe';
import '../src/ui/tabs/WeighTab.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('records only the selected pipetting steps in a real workbench form', async () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const onRecord = vi.fn();
  try {
    await act(async () => root.render(React.createElement(PreferencesProvider, { store: memoryStore() },
      React.createElement(LabTab, { restored: { mode: 'mix', components: [{ name: 'A', perReaction: 2 }], reactionVolumeUl: 4 }, onRecord }))));
    const checks = [...container.querySelectorAll('.bench-pipette-checklist input')];
    expect(checks).toHaveLength(2);
    await act(async () => checks[1].click());
    expect(checks[1].checked).toBe(true);
    await act(async () => container.querySelector('.lc-workbench-actions button.primary').click());
    expect(onRecord).toHaveBeenCalledOnce();
    expect(onRecord.mock.calls[0][0].outputs).toMatchObject({ checkedRows: [1] });
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('asks for confirmation before applying a shared recipe and strips the hash afterward', async () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const url = new URL(recipeShareLink({ kind: 'stockFromSolid', inputs: { formula: 'CuSO4·5H2O', molarity: 0.12, volumeMl: 360 } }));
  const store = memoryStore({ 'lab-calc.preferences.v3': '{"locale":"zh","disclaimerAccepted":true}' });
  history.replaceState(null, '', '/?tab=weigh' + url.hash);
  const formula = () => [...container.querySelectorAll('.work label')]
    .find((label) => label.textContent === '化学式')?.control?.value;
  try {
    await act(async () => root.render(React.createElement(AppRoot, { store })));
    await vi.waitFor(() => expect(formula()).toBe('NaCl'));
    const confirm = [...document.querySelectorAll('button')].find((button) => button.textContent === '载入工作台');
    expect(confirm).toBeTruthy();
    await act(async () => confirm.click());
    await vi.waitFor(() => expect(formula()).toBe('CuSO4·5H2O'));
    expect(location.hash).toBe('');
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', '/');
    container.remove();
  }
});
