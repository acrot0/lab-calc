import words from '../locales/instruments/CompareDock.mjs';
import { useState, useEffect } from 'react';
import { useI18n } from '../preferences-bindings';
import { readNumberField } from '../field-input.mjs';
import { tokenProps } from '../workspace-dock';

type Reading={ label:string; value:number; unit:string };
type Snapshot={ title:string; readings:Reading[] };
type Item=Snapshot & {id:number};
let nextId=0;
export function pinResult(data:Snapshot) {
  window.dispatchEvent(new CustomEvent('lab:pin',{detail:{...data,id:++nextId}}));
}

function difference(row:Reading,base:Item,index:number) {
  const ref=base.readings.find(r=>r.label===row.label) ?? (index===0 ? base.readings[0] : undefined);
  if(!ref || (!!row.unit !== !!ref.unit)) return '';
  const v=ref.unit===row.unit?ref.value:readNumberField(ref.value+' '+ref.unit,row.unit);
  if(v===null || (!row.unit && ref.label!==row.label)) return '';
  const diff=Number((row.value-v).toPrecision(7));
  return (diff>0?'+':'')+diff;
}
export default function CompareDock(){
  const [items,setItems]=useState<Item[]>([]);
  const [fold,setFold]=useState(false);
  const {locale}=useI18n();
  const en=locale==='en';
  useEffect(()=>{
    const add=(e:Event)=>{
      setItems(rows=>[...rows.slice(-3),(e as CustomEvent<Item>).detail]);
      setFold(false);
    };
    window.addEventListener('lab:pin',add);
    return ()=>window.removeEventListener('lab:pin',add);
  },[]);
  const base=items[0];
  if(!base)return null;
  function csv(){
    const rows=[['Result','Reading','Value','Unit','Delta'],...items.flatMap(i=>i.readings.map((r,k)=>
      [i.title,r.label,r.value,r.unit,difference(r,items[0]!,k)]))];
    const safe=(v:string|number)=>typeof v==='string'&&/^\s*[=+@-]/.test(v)&&!Number.isFinite(Number(v))?"'"+v:v;
    const data=rows.map(row=>row.map(v=>'"'+String(safe(v)).replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\uFEFF',data],{type:'text/csv'}));
    link.download='comparison.csv';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  return <aside className="compare-dock" data-fold={fold}>
    <header><button type="button" aria-expanded={!fold} onClick={()=>setFold(!fold)}>{words.compare[en ? 1 : 0]} · {items.length}/4 {fold?'↑':'↓'}</button>
      <button type="button" onClick={csv}>CSV</button>
      <button type="button" onClick={()=>setItems([])}>{words.clear[en ? 1 : 0]}</button>
    </header>
    {!fold && <div>{items.map((i,idx)=><section key={i.id}>
      <strong>{idx+1} / {i.title}</strong>
      <button type="button" aria-label={words.unpin[en ? 1 : 0]} onClick={()=>setItems(items.filter(j=>j.id!==i.id))}>×</button>
      {i.readings.map((r,k)=>{
        const d=idx?difference(r,base,k):'';
        return <button type="button" key={k} {...tokenProps(r.value+' '+r.unit)}>
          {r.label} <b>{Number(r.value.toPrecision(8))} {r.unit}</b>{d&&<em>Δ {d}</em>}
        </button>;
      })}
    </section>)}</div>}
  </aside>;
}
