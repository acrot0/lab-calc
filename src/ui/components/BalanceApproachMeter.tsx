import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../preferences-bindings';
import { feedback } from '../workspace-dock';

type Frame = { mass:number; stable:boolean; simulated:boolean };
type Props = { target:number; actual?:number; fieldId:string; accept:(n:number,demo:boolean)=>void };
const fmt = (n:number) => Number(n.toPrecision(7));

export default function BalanceApproachMeter({target,actual,fieldId,accept}:Props){
  const {locale}=useI18n();
  const en=locale==='en';
  const [frame,setFrame]=useState<Frame|null>(null);
  const [demo,setDemo]=useState(false);
  const locked=useRef(false);
  useEffect(()=>{
    const receive=(e:Event)=>{
      const data=(e as CustomEvent).detail;
      if(data.fieldId===fieldId) {setDemo(false); setFrame(data);}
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
  const mass=frame?.mass??actual??0;
  const delta=target-mass;
  const state=delta<-.005*target?'over':Math.abs(delta)<=.005*target&&frame?.stable?'lock':'open';
  useEffect(()=>{
    if(state==='lock'&&!locked.current)feedback('lock');
    locked.current=state==='lock';
  },[state]);
  if(!(target>0))return null;
  return <section className="meter lc-field--full" data-state={state}>
    <header><strong>{frame?.simulated ? (en?'SIMULATION':'模拟读数') : (en?'Balance':'天平')} · ±0.5%</strong>
      <span>{en?'Target':'目标'} {fmt(target)} g</span></header>
    <footer><b>{fmt(mass)} g</b>
      <span>{state==='lock'?'✓ ':''}Δ {delta>0?'+':''}{fmt(delta*1000)} mg</span>
    </footer>
    <div className="meter-track"><i style={{left:Math.min(99,Math.max(0,50-400*delta/target))+'%'}} /></div>
    <footer>
      <button type="button" className="control" onClick={()=>{setFrame(null);setDemo(!demo);}}>
        {demo?(en?'Stop':'停止'):(en?'Demo stream':'模拟称量')}</button>
      {state==='over' && (frame?.stable??true) && <button className="control primary" type="button" onClick={()=>accept(mass,!!frame?.simulated)}>
        {frame?.simulated ? (en?'Simulate retarget':'模拟反推定容') : (en?'Accept mass & retarget':'接受实称并反推定容')}
      </button>}
    </footer>
  </section>;
}
