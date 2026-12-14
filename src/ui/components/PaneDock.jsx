import words from '../locales/instruments/PaneDock.mjs';
import { Suspense, useEffect, useState } from 'react';
import { useI18n } from '../preferences-bindings';
import { readNumberField } from '../field-input.mjs';
import { fillFieldById } from '../field-bridge.mjs';

export function PaneDivider({ratio,setRatio}) {
  const update = v => setRatio(Math.round(Math.max(35,Math.min(65,v))));
  return <div className="pane-divider" role="separator" aria-orientation="vertical" tabIndex={0}
    aria-valuenow={ratio} aria-valuemin={35} aria-valuemax={65}
    onDoubleClick={() => update(50)}
    onKeyDown={e => {
      if (e.key==='Home') update(50);
      if (['ArrowRight','ArrowLeft'].includes(e.key)) update(ratio+(e.key==='ArrowRight'?1:-1));
    }}
    onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const box=e.currentTarget.parentElement.getBoundingClientRect();
      update(100*(e.clientX-box.left)/box.width);
    }} />;
}

export function SecondPane({sheetRef,tabs, secondary, setSecondary, record, prefill, resolved, canDeduct, t}) {
  const options = tabs.filter(x => x.id!=='dashboard');
  const Tab = options.find(x=>x.id===secondary).Component;
  return <div className="work second-work" data-pane="secondary">
    <select className="control pane-selector" aria-label={t('tabs.'+secondary)} value={secondary} onChange={e=>setSecondary(e.target.value)}>
      {options.map(x=><option key={x.id} value={x.id}>{t('tabs.'+x.id)}</option>)}
    </select>
    <Suspense fallback={<p>{t('tabs.'+secondary)}…</p>}>
      <Tab paneId="secondary" sheetRef={sheetRef} key={secondary} onRecord={record} onPrefill={prefill} canDeduct={canDeduct} restored={null} resetSignal={0} theme={resolved} />
    </Suspense>
  </div>;
}

export function TransferMenu({ tabs, goTo }) {
  const [token,setToken] = useState(null);
  const [targets,setTargets] = useState([]);
  const {t,locale}=useI18n();
  useEffect(() => {
    const send = e => setToken(e.detail);
    window.addEventListener('lab:transfer',send);
    return () => window.removeEventListener('lab:transfer',send);
  },[]);
  useEffect(()=>{
    if (!token) return;
    const pane = document.querySelector('[data-dual]') ?
      (token.from==='primary'?'secondary':'primary'):'primary';
    const root = document.querySelector('[data-pane="'+pane+'"]');
    if (!root) return;
    const refresh=()=>setTargets([...root.querySelectorAll('input[data-quantity]:enabled, .pad-editor')].flatMap(el=>{
      if (el.classList.contains('pad-editor')) return [{el,text:token.text,label:'ChemPad',append:true}];
      const unit=el.dataset.quantity;
      const text=unit==='formula' ? (/^[A-Za-z(]/.test(token.text)?token.text:null) : readNumberField(token.text,unit);
      return text==null ? [] : [{el, text:String(text),label:el.labels?.[0]?.textContent || unit}];
    }));
    refresh();
    const observer=new MutationObserver(refresh);
    observer.observe(root,{childList:true,subtree:true});
    return ()=>observer.disconnect();
  },[token]);
  if (!token) return null;
  return <aside className="token-menu">
    <strong>{token.text}</strong>
    {!document.querySelector('[data-dual]') && <select className="control" value="" onChange={e=>{goTo(e.target.value);setToken({...token});}}>
      <option value="" disabled>{words.chooseTool[locale==='en' ? 1 : 0]}</option>
      {tabs.map(x=><option key={x.id} value={x.id}>{t('tabs.'+x.id)}</option>)}
    </select>}
    {targets.length===0 && <span>{words.noCompatibleField[locale==='en' ? 1 : 0]}</span>}
    {targets.map(({el,text,label,append})=><button type="button" className="control" key={el.id} onClick={()=>{
      if (append) {
        el.dispatchEvent(new CustomEvent('lab:append',{detail:text}));
        setToken(null);
      } else if (fillFieldById(el.dataset.bridge,text)) {el.blur();el.scrollIntoView({block:'center'});setToken(null);}
    }}>{label} ← {text}</button>)}
    <button type="button" className="control" onClick={()=>setToken(null)}>×</button>
  </aside>;
}
