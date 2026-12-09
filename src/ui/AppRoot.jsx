import { useMemo } from 'react';
import App, { TAB_IDS } from './App.jsx';
import { resolveStore } from './history.mjs';
import { PreferencesProvider } from './preferences-bindings.jsx';
import { LedgerDataProvider } from './state/ledger-data.jsx';

/**
 * Canonical provider tree for Lab Calc.
 *
 * Resolves a single shared store once (honoring an injected `store` prop in
 * `main.jsx` and tests) and passes that exact instance to every provider AND
 * `App`, eliminating dual `resolveStore()` divergence.
 */
export default function AppRoot({ store: storeProp, ledger = null }) {
  const store = useMemo(() => storeProp ?? resolveStore(), [storeProp]);
  return (
    <PreferencesProvider store={store} allIds={TAB_IDS}>
      <LedgerDataProvider ledger={ledger} legacy={store}>
        <App store={store} ledger={ledger} />
      </LedgerDataProvider>
    </PreferencesProvider>
  );
}
