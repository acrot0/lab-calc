import words from '../locales/instruments/ChemPadEditor.mjs';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { tokenProps } from '../workspace-dock';
import type { evaluatePad } from '../../core/chempad';

type Line = ReturnType<typeof evaluatePad>[number];
const literal=/(?<![\w.])(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi;
function Literal({value,update,en}: {value:string;update:(v:string)=>void;en:boolean}) {
  const drag=useRef<{x:number;initial:number;step:number;raw:string}|null>(null);
  const step=(v:number)=>10**Math.max(-9,Math.floor(Math.log10(Math.abs(v)||1))-1);
  const nudged=(v:number)=>update(Number(v.toPrecision(9)).toString());
  const gear=(e:KeyboardEvent|PointerEvent)=>e.shiftKey?10:e.altKey?0.1:1;
  return <button type="button" className="pad-knob" role="slider" aria-valuenow={Number(value)}
    aria-valuetext={value} aria-label={words.dragNumber[en ? 1 : 0]}
    onPointerDown={e=>{
      if(e.button!==0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={x:e.clientX,initial:Number(value),step:step(Number(value)),raw:value};
    }}
    onPointerMove={e=>{
      const d=drag.current;
      if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      nudged(Math.max(0,d.initial+Math.round((e.clientX-d.x)/6)*gear(e)*d.step));
    }}
    onPointerCancel={()=>{ if(drag.current) update(drag.current.raw); }}
    onKeyDown={e=>{
      if(!['ArrowLeft','ArrowDown','ArrowUp','ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      nudged(Math.max(0,Number(value)+step(Number(value))*gear(e)*(['ArrowDown','ArrowLeft'].includes(e.key)?-1:1)));
    }}>{value}</button>;
}

type Props={ rows:Line[]; source:string; setSource:(text:string)=>void; en:boolean; format:(row:Line)=>string };
export default function ChemPadEditor({rows,source,setSource,en,format}:Props) {
  const [active,setActive]=useState(-1);
  const inputs=useRef<(HTMLInputElement|null)[]>([]);
  const lines=source.split('\n');
  const focus=(n:number,pos?:number)=>requestAnimationFrame(()=>{
    const el=inputs.current[n];
    if(!el) return;
    el.focus(); el.setSelectionRange(pos??el.value.length,pos??el.value.length);
  });
  function replace(i:number,line:string,count=1) {
    const copy=lines.slice();
    copy.splice(i,count,line);
    setSource(copy.join('\n'));
  }
  function keys(e:KeyboardEvent<HTMLInputElement>,i:number) {
    if(e.nativeEvent.isComposing) return;
    const {selectionStart,selectionEnd,value}=e.currentTarget;
    if(e.key==='Enter'){
      e.preventDefault();
      replace(i,value.slice(0,selectionStart??0)+'\n'+value.slice(selectionEnd??0));
      focus(i+1,0);
    } else if(e.key==='Backspace' && !selectionStart && !selectionEnd && i>0){
      e.preventDefault();
      replace(i-1,lines[i-1]+value,2); focus(i-1,lines[i-1]!.length);
    } else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault(); focus(i+(e.key==='ArrowDown'?1:-1),selectionStart??0);
    }
  }
  const editorRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const editor=editorRef.current;
    const append=(e:Event)=>{
      const text=String((e as CustomEvent).detail).trim();
      if(!text || /[\r\n]/.test(text))return;
      const entry=/^[A-Z][a-zA-Z\d().·]*$/.test(text)?'MW('+text+')':text;
      setSource((source.trimEnd() ? source.trimEnd()+'\n' : '')+entry);
    };
    editor?.addEventListener('lab:append',append);
    return ()=>editor?.removeEventListener('lab:append',append);
  },[source,setSource]);
  return <div className="pad-editor" ref={editorRef}>
    {rows.map((row,i)=>{
      const value=lines[i]??'';
      const result=format(row);
      const literals=[...value.split('#')[0]!.matchAll(literal)].filter(m=>Number.isFinite(Number(m[0])));
      return <div key={i} className="pad-line" data-error={row.error||undefined}
        data-active={active===i||undefined} data-comment={value.trimStart().startsWith('#')||undefined}>
        <span className="pad-index">{String(i+1).padStart(2,'0')}</span>
        <input value={value} ref={el=>{inputs.current[i]=el;}} spellCheck={false} autoCapitalize="off"
          autoComplete="off" aria-label={(words.expression[en ? 1 : 0])+(i+1)} aria-invalid={!!row.error}
          placeholder={words.expressionOrNote[en ? 1 : 0]}
          onFocus={()=>setActive(i)} onKeyDown={e=>keys(e,i)}
          onChange={e=>replace(i,e.target.value)}
          onPaste={e=>{
            const text=e.clipboardData.getData('text/plain').replace(/\r/g,'');
            if(!text.includes('\n')) return;
            e.preventDefault();
            const {selectionStart,selectionEnd}=e.currentTarget;
            replace(i,value.slice(0,selectionStart??0)+text+value.slice(selectionEnd??0));
            focus(i+text.split('\n').length-1,text.split('\n').at(-1)?.length);
          }}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{
            e.preventDefault();
            const text=e.dataTransfer.getData('text/plain').trim();
            if(!text) return;
            const dropped=/^[A-Z][a-zA-Z\d().·]*$/.test(text)?'MW('+text+')':text;
            const head=value.match(/^\s*\w+\s*=\s*/)?.[0]??'';
            replace(i,head+dropped); focus(i);
          }}/>
        {row.result ? <button key={result} type="button" className="pad-answer"
          {...tokenProps((row.result.value+' '+(row.result.unit??'')).trim())}
          title={words.sendOrDragTheValue[en ? 1 : 0]}>{result}</button>
          : <span className="pad-diagnostic">{result}</span>}
        {active===i && literals.length>0 && <div className="pad-knobs">
          <small>{words.drag[en ? 1 : 0]}</small>
          {literals.map((m,j)=><Literal key={j} en={en} value={m[0]} update={text=>
            replace(i,value.slice(0,m.index)+text+value.slice(m.index+m[0].length))}/>)}
          <small>Shift ×10 · Alt ×0.1</small>
        </div>}
      </div>;
    })}
    <button type="button" className="pad-newline" onClick={()=>{setSource(source+'\n');focus(lines.length,0);}}>
      {words.addLine[en ? 1 : 0]} <kbd>Enter</kbd>
    </button>
  </div>;
}
