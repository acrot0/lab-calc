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
    <small>{locale==='zh'?'已剔除序号':'Excluded rows'} · {exclusions.indices.map(i=>i+1).join(', ')}</small>
    <button type="button" onClick={onReset ?? exclusions.reset}>{locale==='zh'?'全部恢复':'Restore all'}</button>
  </div>;
}
