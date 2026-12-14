import { useCallback, useEffect, useState } from 'react';
import type { DragEvent, MouseEvent } from 'react';
import { usePreferencesStore } from './state/preferences-store';
import { addTimer } from './timers.mjs';

export function openTool(tab: string, inputs: unknown) {
  window.dispatchEvent(new CustomEvent('lab:open', { detail: { tab, inputs } }));
}
export function tokenProps(text: string) {
  return {
    draggable: true,
    onDragStart(e: DragEvent) {
      e.dataTransfer.setData('text/plain', text);
      e.dataTransfer.effectAllowed = 'copy';
    },
    onClick(e: MouseEvent) {
      const from = e.currentTarget.closest<HTMLElement>('[data-pane]')?.dataset.pane;
      window.dispatchEvent(new CustomEvent('lab:transfer', { detail: { text, from } }));
    },
  };
}

export function feedback(kind: 'tick'|'step'|'lock'|'warn'|'timer') {
  if (globalThis.document?.documentElement.dataset.audio === 'on') {
    void import('../runtime/tactile-audio').then(m => m.play(kind)).catch(() => {});
  }
}

export function useDock(prefill: (tab:string, inputs: unknown)=>void, saveTimers: Function) {
  const [requested, setRequested] = useState(false);
  const [wide, setWide] = useState(() => (globalThis.innerWidth ?? 0) >= 1024);
  const [ratio, setRatio] = useState(50);
  const [secondary, setSecondary] = useState('weigh');
  const store = usePreferencesStore();
  useEffect(() => {
    const resize = () => setWide(window.innerWidth >= 1024);
    const receive = (event: Event) => {
      const {tab, inputs} = (event as CustomEvent).detail;
      prefill(tab, inputs);
    };
    window.addEventListener('resize', resize);
    window.addEventListener('lab:open', receive);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('lab:open', receive);
    };
  }, [prefill]);
  const command = useCallback((name:string, seconds=300) => {
    const state = store.getSnapshot();
    switch (name) {
      case 'split':
        if (window.innerWidth >= 1024) setRequested(v => !v);
        break;
      case 'timer':
        void saveTimers((items: unknown[]) => addTimer(items, {label: 'T · '+seconds+' s', ms: seconds*1000}));
        prefill('timers', null);
        break;
      case 'plate': prefill('series', {showPlate:true}); break;
      case 'chempad': prefill('chempad', null); break;
      case 'darkroom': store.setTheme(state.theme === 'darkroom' ? 'dark' : 'darkroom'); break;
      case 'glove': store.update({ glove: !state.glove }); break;
      case 'sound': store.update({ sound: !state.sound }); feedback('tick'); break;
    }
  }, [prefill, store, saveTimers]);
  return { dual: requested && wide, secondary, setSecondary, ratio, setRatio, command };
}
