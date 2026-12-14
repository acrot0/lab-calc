import { useRef } from 'react';
import { feedback } from '../workspace-dock';

const detents: Record<string,number[]> = {
  mL:[1,2,5,10,25,50,100,250,500,1000], uL:[.5,1,2,5,10,20,50,100,200,500,1000],
  C:[0,4,20,25,37,65,95,100], pH:[0,4,7,10,14],
};
type Props = {
  label:string; unit:string; value:number; increment:number; min?:string|number; max?:string|number;
  disabled?:boolean; reset:()=>void; write:(n:number)=>void;
};
const gear=(e:{shiftKey:boolean;altKey:boolean})=> e.shiftKey ? 10 : e.altKey ? .1 : 1;

export default function ScrubHandle({label,unit,value,increment,min,max,disabled,reset,write}:Props) {
  const drag=useRef({x:0,start:0,step:0,last:0});
  const base=Number.isFinite(value)?value:0;
  const step=increment>0?increment:10**(Math.floor(Math.log10(Math.abs(base)||1))-2);
  const lo=Number(min??-Number.MAX_VALUE),hi=Number(max??Number.MAX_VALUE);
  const stops=detents[unit.replace(/[µμ]/g,'u').replace('°','') || (/pH/.test(label)?'pH':'')] ?? [];
  function change(n:number){
    const next=Math.max(lo,Math.min(hi,Number(n.toPrecision(13))));
    if(Number.isFinite(next) && next!==drag.current.last) {
      if(stops.includes(next)) feedback('tick');
      drag.current.last=next;
      write(next);
    }
  }
  return <span role="slider" tabIndex={disabled?-1:0} aria-disabled={disabled} className="scrub"
    aria-label={'↔ '+label} aria-valuenow={base} aria-valuemin={lo} aria-valuemax={hi}
    aria-valuetext={base+' '+unit} title="↔ · Shift ×10 · Alt ×0.1 · 2× ↺"
    onPointerDown={e=>{
      if(disabled||e.button!==0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={x:e.clientX,start:base,step,last:base};
    }}
    onPointerMove={e=>{
      if(disabled||!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const d=drag.current, tick=d.step*gear(e);
      const n=d.start+Math.round((e.clientX-d.x)/4)*tick;
      change(e.altKey?n:stops.find(s=>Math.abs(s-n)<=tick*.65)??n);
    }}
    onDoubleClick={()=>{if(!disabled) reset();}}
    onKeyDown={e=>{
      if(disabled) return;
      const dir=['ArrowRight','ArrowUp'].includes(e.key)?1:['ArrowLeft','ArrowDown'].includes(e.key)?-1:0;
      if(!dir)return;
      e.preventDefault();
      drag.current.last=base;
      change(base+dir*gear(e)*step);
    }}>
      <svg width="30" height="14" viewBox="0 0 30 14" fill="none" stroke="currentColor" aria-hidden="true"><path d="M5 4L2 7L5 10M25 4L28 7L25 10M10 3V11M15 1V13M20 3V11"/></svg>
  </span>;
}
