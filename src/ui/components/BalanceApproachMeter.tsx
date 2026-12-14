import words from '../locales/instruments/BalanceApproachMeter.mjs';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../preferences-bindings';
import { feedback } from '../workspace-dock';

type Frame = { mass:number; stable:boolean; simulated:boolean };
type Props = { preview?:number; target:number; actual?:number; fieldId:string; accept:(n:number,demo:boolean)=>void };
const fmt = (n:number) => Number(n.toPrecision(7));

export default function BalanceApproachMeter({preview,target,actual,fieldId,accept}:Props){
  const {locale}=useI18n();
  const en=locale==='en';
  const [frame,setFrame]=useState<Frame|null>(null);
  const [demo,setDemo]=useState(false);
  const [proposed,setProposed]=useState(false);
  const locked=useRef(false);
  const meter=useRef<HTMLElement>(null);
  useEffect(()=>{
    const receive=(e:Event)=>{
      const data=(e as CustomEvent).detail;
      if(data.fieldId===fieldId) {setDemo(false); setProposed(false); setFrame(data);}
    };
    window.addEventListener('lab:balance',receive);
    return ()=>window.removeEventListener('lab:balance',receive);
  },[fieldId]);
  useEffect(()=>{
    if(!demo)return;
    let i=0;
    const positions=[.83,.917,.96,.985,.994,.999,1.001,1.001,1.001,1.001,1.012,1.012];
    const id=setInterval(()=>{
      setFrame({mass:target*positions[i]!,stable:i>=6 && i!==10,simulated:true});
      if(++i===positions.length){clearInterval(id);setDemo(false);}
    },350);
    return ()=>clearInterval(id);
  },[demo,target]);
  useEffect(()=>{ if(actual!=null && actual!==frame?.mass && !demo) setFrame(null); },[actual]);
  const mass=frame?.mass??actual??0;
  const delta=target-mass;
  const state=delta<-.005*target?'over':Math.abs(delta)<=.005*target&&frame?.stable?'lock':'open';
  useEffect(()=>{
    if(state==='lock'&&!locked.current && (!document.querySelector('.bench-overlay .meter') || meter.current?.closest('.bench-overlay')))feedback('lock');
    locked.current=state==='lock';
  },[state]);
  if(!(target>0))return null;
  return <section ref={meter} className="meter lc-field--full" data-state={state}>
    <header><strong>{frame?.simulated ? (words.sIMULATION[en ? 1 : 0]) : (words.balance[en ? 1 : 0])} · ±0.5%</strong>
      <span>{words.target[en ? 1 : 0]} {fmt(target)} g</span></header>
    <footer><b>{fmt(mass)} g</b>
      <span>{state==='lock'?'✓ ':''}Δ {delta>0?'+':''}{fmt(delta*1000)} mg</span>
    </footer>
    {preview!=null && proposed && <output>{words.volume[en ? 1 : 0]} · {fmt(preview)} mL</output>}
    <div className="meter-track"><i style={{left:Math.min(99,Math.max(0,50-400*delta/target))+'%'}} /></div>
    <footer>
      <button type="button" className="control" onClick={()=>{setProposed(false);setFrame(null);setDemo(!demo);}}>
        {demo?(words.stop[en ? 1 : 0]):(words.demoStream[en ? 1 : 0])}</button>
      {state==='over' && (frame?.stable??true) && <button className="control primary" type="button" onClick={()=>{setProposed(true);accept(mass,!!frame?.simulated);}}>
        {frame?.simulated ? (words.simulateRetarget[en ? 1 : 0]) : (words.acceptMassRetarget[en ? 1 : 0])}
      </button>}
    </footer>
  </section>;
}
