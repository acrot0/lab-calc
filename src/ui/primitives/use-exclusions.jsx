import words from '../locales/instruments/use-exclusions.mjs';
import { useState } from 'react';

export function useExclusions(restored) {
  const [indices, set] = useState(() => Array.isArray(restored?.excludedIndices)
    ? restored.excludedIndices.filter(i => Number.isSafeInteger(i) && i >= 0) : []);
  const reset = () => set([]);
  const active = rows => rows.filter((_,i) => !indices.includes(i));
  const toggle = i => indices.includes(i) ? indices.filter(j => j!==i) : [...indices,i].sort((a,b)=>a-b);
  const record = indices.length ? { excludedIndices:indices } : {};
  return { indices, reset, active, toggle, set, record };
}
export function RestorePoints({ exclusions, locale, onReset }) {
  if(!exclusions.indices.length) return null;
  return <div className="sp-tools">
    <small>{words.excludedRows[locale==='zh' ? 0 : 1]} · {exclusions.indices.map(i=>i+1).join(', ')}</small>
    <button type="button" onClick={onReset ?? exclusions.reset}>{words.restoreAll[locale==='zh' ? 0 : 1]}</button>
  </div>;
}
