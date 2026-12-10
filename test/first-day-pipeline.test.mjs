// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import AppRoot from '../src/ui/AppRoot.jsx';
import { memoryStore } from '../src/ui/history.mjs';
import { zh } from '../src/ui/locales/zh.mjs';
import '../src/ui/tabs/WeighTab.jsx';
import '../src/ui/tabs/DiluteTab.jsx';
import '../src/ui/tabs/SeriesTab.jsx';
import '../src/ui/tabs/TimersTab.jsx';
import '../src/ui/components/QuickJump.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
let root;

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  document.body.replaceChildren();
  globalThis.history.replaceState(null, '', '/');
});

async function click(button) {
  expect(button).toBeTruthy();
  await act(async () => button.click());
}

async function type(input, value) {
  expect(input).toBeTruthy();
  await act(async () => {
    inputSetter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const inWorkbench = (text) => [...document.querySelectorAll('.work button')]
  .find((button) => button.textContent.trim() === text);
const field = (text) => [...document.querySelectorAll('.work label')]
  .find((label) => label.textContent.includes(text))?.control;

it('applies a search to the current tab and passes a stock through dilution, plate and timer setup', async () => {
  globalThis.history.replaceState(null, '', '/?tab=weigh');
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(React.createElement(AppRoot, {
    store: memoryStore({ 'lab-calc.preferences.v3': '{"locale":"zh"}' }),
  })));
  await vi.waitFor(() => expect(field('化学式')?.value).toBe('NaCl'));

  const openPalette = () => click(document.querySelector('[title$="(Ctrl+K)"]'));
  await openPalette();
  const query = await vi.waitFor(() => {
    const input = document.querySelector('.quick-jump [role="combobox"]');
    expect(input).toBeTruthy();
    return input;
  });
  await type(query, 'CuSO4·5H2O 0.42 M 500 mL');
  await act(async () => query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  await vi.waitFor(() => expect(field('化学式')?.value).toBe('CuSO4·5H2O'));

  await click(inWorkbench('用作稀释母液'));
  await vi.waitFor(() => expect(field('母液浓度')?.value).toBe('0.42'));
  expect(field('目标浓度').value).toBe('');
  await type(field('目标浓度'), '0.07');
  await type(field('目标体积'), '50');
  await click(inWorkbench('用作 96 孔板母液'));
  await vi.waitFor(() => expect(field('母液浓度')?.value).toBe('0.07'));
  const timerButton = await vi.waitFor(() => {
    const button = inWorkbench('设置孔板计时');
    expect(button).toBeTruthy();
    return button;
  });
  await click(timerButton);
  await vi.waitFor(() => {
    expect(document.querySelector('.timer-form input')?.value).toBe('CuSO4·5H2O');
    expect(document.querySelectorAll('.timer-form input')[1]?.value).toBe('');
  });

  await openPalette();
  const recent = [...document.querySelectorAll('.quick-jump-item .quick-jump-label')].slice(0, 4);
  expect(recent.map((label) => label.textContent)).toEqual(
    ['timers', 'series', 'dilute', 'weigh'].map((id) => zh.tabs[id]),
  );
});
