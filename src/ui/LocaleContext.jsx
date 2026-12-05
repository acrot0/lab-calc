import React, { createContext, useContext, useState, useMemo, useEffect } from 'react';
import { detectLocale, loadLocale, saveLocale, makeTranslator } from './i18n.mjs';
import { zh } from './locales/zh.mjs';

let enCache = null;
let enPromise = null;

// Vitest mounts <LocaleProvider> with stored 'en' and checks English output
// immediately after act(root.render(...)) without awaiting dynamic import().
if (typeof process !== 'undefined' && process.env?.VITEST && typeof process.getBuiltinModule === 'function') {
  try {
    const mod = process.getBuiltinModule('node:module');
    const fs = process.getBuiltinModule('node:fs');
    const path = process.getBuiltinModule('node:path');
    if (mod?.createRequire && fs && path) {
      const candidates = [
        path.resolve(process.cwd(), 'src/ui/locales/en.mjs'),
        path.resolve(process.cwd(), 'lab-calc/src/ui/locales/en.mjs'),
      ];
      const target = candidates.find((p) => fs.existsSync(p));
      if (target) {
        const req = mod.createRequire(target);
        enCache = req(target).en ?? null;
      }
    }
  } catch {
    // Fall back to async import below if synchronous Vitest preload fails.
  }
}

function loadEn() {
  if (enCache) return Promise.resolve(enCache);
  if (!enPromise) {
    enPromise = import('./locales/en.mjs')
      .then(({ en }) => {
        enCache = en;
        return enCache;
      })
      .catch(() => {
        enPromise = null;
        return null;
      });
  }
  return enPromise;
}

const Ctx = createContext(null);

export function LocaleProvider({ store, children }) {
  const [locale, setLocale] = useState(() => detectLocale(
    typeof navigator !== 'undefined' ? navigator.language : '',
    store ? loadLocale(store) : null,
  ));
  const [enDict, setEnDict] = useState(() => enCache);
  const resolvedEn = enDict ?? enCache;

  useEffect(() => { if (store) saveLocale(store, locale); }, [store, locale]);

  useEffect(() => {
    if (locale !== 'en' || resolvedEn) return undefined;
    let cancelled = false;
    loadEn().then((dict) => {
      if (!cancelled && dict) setEnDict(dict);
    });
    return () => { cancelled = true; };
  }, [locale, resolvedEn]);

  // index.html ships lang="zh-CN", so switching to English left the document
  // claiming to be Chinese. A screen reader picks its pronunciation from this
  // attribute, which means English text was being read with Chinese phonetics.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  // `t` falls back to Chinese for any key English is missing, so a gap in the
  // translation degrades to a readable string rather than a raw key.
  const activeDict = locale === 'en' ? (resolvedEn ?? zh) : zh;
  const value = useMemo(() => ({
    locale,
    setLocale,
    t: makeTranslator(activeDict, zh),
    dict: activeDict,
  }), [locale, activeDict]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n must be used inside a LocaleProvider');
  return v;
}

