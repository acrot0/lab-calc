import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import AppRoot from './AppRoot.jsx';
import { resolveStore } from './history.mjs';
import { createAuditLedger } from '../runtime/ledger';
import { createStorageLedgerAdapter, historyStore } from './state/history-store';

// Single shared store initialization across all providers, ledger, and App.
const store = resolveStore();
historyStore.setAdapter(createStorageLedgerAdapter(store));
const ledger = createAuditLedger({ storage: store });
ledger.init().catch(() => {
  // Ledger automatically activates legacy_fallback if IndexedDB is unavailable.
});

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppRoot store={store} ledger={ledger} />
  </React.StrictMode>,
);

/**
 * Service Worker lifecycle & Tauri self-healing.
 *
 * - When `__NO_SW__` is true (Tauri / desktop build), actively unregister any
 *   stale Service Workers AND purge all Cache Storage entries left behind by
 *   older releases so upgraded desktop shells never boot to a blank screen.
 * - When `__NO_SW__` is false (web PWA), register `./sw.js` and announce
 *   waiting updates via `lab-calc:sw-update` so the user can trigger
 *   `SKIP_WAITING` cleanly.
 */
if (__NO_SW__) {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  }
  if (typeof globalThis !== 'undefined' && 'caches' in globalThis) {
    globalThis.caches.keys()
      .then((keys) => Promise.all(keys.map((k) => globalThis.caches.delete(k))))
      .catch(() => {});
  }
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });

    const announceUpdate = (worker) => {
      if (!worker) return;
      const applyUpdate = () => {
        worker.postMessage({ type: 'SKIP_WAITING' });
      };
      window.dispatchEvent(new CustomEvent('lab-calc:sw-update', { detail: { applyUpdate } }));
    };

    navigator.serviceWorker.register('./sw.js').then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        announceUpdate(reg.waiting);
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            announceUpdate(installing);
          }
        });
      });
    }).catch(() => {
      // Failed SW registration only costs offline caching; the app runs normally.
    });
  });
}
