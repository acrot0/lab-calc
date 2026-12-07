import React, { useMemo } from 'react';
import App from './App.jsx';
import { resolveStore } from './history.mjs';
import { LocaleProvider } from './LocaleContext.jsx';
import { ThemeProvider } from './ThemeContext.jsx';
import { MaterialProvider } from './MaterialContext.jsx';
import { IconStyleProvider } from './IconStyleContext.jsx';
import { DensityProvider } from './DensityContext.jsx';
import { FieldsProvider } from './FieldsContext.jsx';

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
    <LocaleProvider store={store}>
      <ThemeProvider store={store}>
        <MaterialProvider store={store}>
          <IconStyleProvider store={store}>
            <DensityProvider store={store}>
              <FieldsProvider store={store}>
                <App store={store} ledger={ledger} />
              </FieldsProvider>
            </DensityProvider>
          </IconStyleProvider>
        </MaterialProvider>
      </ThemeProvider>
    </LocaleProvider>
  );
}
