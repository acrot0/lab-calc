import words from '../../locales/instruments/WorkflowCanvas.mjs';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { evaluateWorkflow } from '../../../core/bench';
import { unitFactor } from '../../../core/dag';
import { useI18n } from '../../preferences-bindings.jsx';
import { fmtSci } from '../../format.mjs';
import { workflowLayout, wirePath, NODE_WIDTH, PITCH, HEADER, type LocatedStep, type Position } from './workflow-layout';

type Vertex = ReturnType<typeof workflowLayout>[number];
type Pin = Vertex['outputs'][number];
type Source = { id: string; pin: Pin };
type Drag = { at: Position; mode: 'pan' | 'move' | 'wire'; id?:string; origin: Position };
type Props = {
  steps: LocatedStep[];
  evaluation: ReturnType<typeof evaluateWorkflow>;
  selected: string;
  onSelect: (id:string) => void;
  onWire: (index:number, target:string, source:string, output:string) => void;
  reaches: (from:string,to:string) => boolean;
  onDisconnect: (index:number, key:string, value:unknown) => void;
};

function endPoint(node: Vertex, port: string, output: boolean) {
  const i = (output ? node.outputs : node.inputs).findIndex(pin => pin.key === port);
  return { x: node.x + (output ? NODE_WIDTH : 0), y: node.y + (i < 0 ? HEADER / 2 : HEADER + (i + .5) * PITCH) };
}

export default function WorkflowCanvas({ steps, evaluation, selected, onSelect, onWire, reaches, onDisconnect }: Props) {
  const { locale, t } = useI18n();
  const zh = locale === 'zh';
  const layout = useMemo(() => workflowLayout(steps,evaluation.executionOrder,evaluation.edgeDiagnostics),[steps,evaluation]);
  const [moved, setMoved] = useState<Map<string,Position>>(new Map());
  const [pan,setPan] = useState({x:0,y:0});
  const [source,setSource] = useState<Source | null>(null);
  const [mouse,setMouse] = useState<Position | null>(null);
  const [message,setMessage] = useState('');
  const [zoom,setZoom] = useState(1);
  const [size,setSize] = useState({width:740,height:330});
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const signature = JSON.stringify(steps.map(({id,type,titleKey}) => [id,type,titleKey]));
  const reset = () => {
    setPan({x:0,y:0}); setMoved(new Map()); setSource(null); setZoom(1); setMessage(''); setMouse(null);
  };
  useEffect(reset,[signature]);
  useEffect(() => {
    if (!stage.current || !globalThis.ResizeObserver) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({width:entry.contentRect.width,height:entry.contentRect.height});
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  },[]);
  const width = layout.reduce((m,node)=>Math.max(m,node.x+NODE_WIDTH),1);
  const height = layout.reduce((m,node)=>Math.max(m,node.y+node.height),1);
  const fit = Math.max(.55, Math.min(1.12, (size.width-56)/width, (size.height-44)/height));
  const scale = fit * zoom;
  const offset = {
    x:Math.max(22,(size.width-width*fit)/2)+pan.x,
    y:Math.max(18,(size.height-height*fit)/2)+pan.y,
  };
  const nodes = layout.map(node => ({...node,...moved.get(node.id)}));
  const byId = new Map(nodes.map(node => [node.id,node]));
  const connect = (node:Vertex, pin:Pin) => {
    if (!source) {
      onSelect(node.id);
      const link = evaluation.edgeDiagnostics.find(edge => edge.toStepId === node.id && edge.toInput === pin.key);
      if (link) onDisconnect(node.index,pin.key,(evaluation.steps[node.index]?.pipedFields as Record<string, {value:unknown}> | undefined)?.[pin.key]?.value);
      return;
    }
    if (reaches(node.id, source.id)) setMessage(t('workflow.linkCycle'));
    else if (unitFactor(source.pin,pin) == null) setMessage(t('workflow.linkDimension'));
    else {
      onWire(node.index,pin.key,source.id,source.pin.key);
      onSelect(node.id); setMessage('');
    }
    setSource(null);
  };
  function begin(e:PointerEvent,mode:Drag['mode'],node?:Vertex,pin?:Pin) {
    if (e.button !== 0 || !stage.current) return;
    e.stopPropagation();
    stage.current.setPointerCapture(e.pointerId);
    const at = {x:e.clientX,y:e.clientY};
    const origin = node ? {x:node.x,y:node.y} : pan;
    drag.current = {at,mode,id:node?.id,origin};
    setSource(node && pin ? {id:node.id,pin} : null);
    setMessage('');
    if (node) onSelect(node.id);
  }
  function move(e:PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx=e.clientX-d.at.x, dy=e.clientY-d.at.y;
    if (d.mode === 'pan') setPan({x:d.origin.x+dx,y:d.origin.y+dy});
    if (d.mode === 'move' && d.id) {
      const id = d.id;
      setMoved(prev=> new Map(prev).set(id,{x:d.origin.x+dx/scale,y:d.origin.y+dy/scale}));
    }
    if (d.mode === 'wire' && stage.current) {
      const r=stage.current.getBoundingClientRect();
      setMouse({x:(e.clientX-r.left-offset.x)/scale,y:(e.clientY-r.top-offset.y)/scale});
    }
  }
  function release(e:PointerEvent) {
    const d = drag.current;
    drag.current=null;
    setMouse(null);
    if (d?.mode !== 'wire') return;
    const target = document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-dag-input]');
    if (!target || !stage.current?.contains(target)) {
      if (Math.hypot(e.clientX-d.at.x,e.clientY-d.at.y)>5) setSource(null);
      return;
    }
    const node = byId.get(target.dataset.node ?? '');
    const pin = node?.inputs.find(p=>p.key===target.dataset.dagInput);
    if (node && pin) connect(node,pin);
  }
  const changeZoom = (ratio:number) => {
    const next = Math.max(.55,Math.min(3,zoom*ratio));
    const anchor = {x:size.width/2-offset.x,y:size.height/2-offset.y};
    setPan({x:pan.x+anchor.x*(1-next/zoom), y:pan.y+anchor.y*(1-next/zoom)});
    setZoom(next);
  };
  const origin = source && byId.get(source.id);
  const label = (pin: Pin) => t('workflow.field.' + pin.key);
  return <div className="lc-dag" onKeyDown={e => {if (e.key==='Escape'){ setSource(null); setMouse(null); drag.current=null; }}}>
    <div className="lc-dag-tools">
      <span role="status">{message || (source
        ? label(source.pin) + ' → ' + (words.chooseInput[zh ? 0 : 1])
        : words.moveByTitleDragOutputToInputClickALinkedInputToDet[zh ? 0 : 1])}</span>
      <button type="button" className="lc-btn lc-btn--sm" onClick={()=>changeZoom(.8)} aria-label={words.zoomOut[zh ? 0 : 1]}>−</button>
      <output>{Math.round(scale*100)}%</output>
      <button type="button" className="lc-btn lc-btn--sm" onClick={()=>changeZoom(1.25)} aria-label={words.zoomIn[zh ? 0 : 1]}>+</button>
      <button type="button" className="lc-btn lc-btn--sm" onClick={reset}>{words.autoLayout[zh ? 0 : 1]}</button>
    </div>
    <div ref={stage} className="lc-dag-stage" onPointerDown={e=>begin(e,'pan')} onPointerMove={move}
      onPointerUp={release} onLostPointerCapture={()=>{drag.current=null;setMouse(null);}}
      onPointerCancel={()=>{drag.current=null;setMouse(null);setSource(null);}}
      style={{backgroundPosition:offset.x+'px '+offset.y+'px',backgroundSize:24*scale+'px '+24*scale+'px'}}>
      <div className="lc-dag-world" style={{transform:'translate('+offset.x+'px,'+offset.y+'px) scale('+scale+')'}}>
        <svg aria-hidden="true" className="lc-dag-wires">
          {evaluation.edgeDiagnostics.map((edge,index)=>{
            const a = byId.get(edge.fromStepId), b = byId.get(edge.toStepId);
            if (!a || !b) return null;
            const pin=a.outputs.find(p=>p.key===edge.fromPort);
            return <path key={index} d={wirePath(endPoint(a,edge.fromPort,true),endPoint(b,edge.toInput,false))}
              data-dimension={edge.factor == null ? 'invalid' : pin?.dimension} />;
          })}
          {origin && source && mouse && <path d={wirePath(endPoint(origin,source.pin.key,true),mouse)} strokeDasharray="5 4"/>}
        </svg>
        {nodes.map(node=>{
          const result = evaluation.steps[node.index]!;
          const draw = (pin:Pin,output:boolean) => {
            const value = (output && !result.error ? result.output?.[pin.key] : undefined) ?? result.effectiveInputs[pin.key];
            const caption = (typeof value === 'number' ? fmtSci(value,4)+' ' : '') + pin.unit.replace('uL','µL');
            const linked = !output && evaluation.edgeDiagnostics.some(edge=>edge.toStepId===node.id && edge.toInput===pin.key);
            const armed = source && (output ? node.id===source.id && pin.key===source.pin.key :
              !reaches(node.id,source.id) && unitFactor(source.pin,pin)!=null);
            const title = label(pin)+' · '+caption+(linked?' · '+t('workflow.unlink'):'');
            return <button type="button" key={pin.key} data-dimension={pin.dimension} data-node={node.id}
              data-dag-input={!output?pin.key:undefined} data-dag-output={output?pin.key:undefined} title={title}
              data-armed={Boolean(armed)} data-linked={linked} aria-label={title}
              onPointerDown={e=>{ e.stopPropagation(); if(output)begin(e,'wire',node,pin); }}
              onClick={e=>{ if (!output) connect(node,pin); else if (!e.detail) setSource({id:node.id,pin}); }}>
              <span>{label(pin)}</span><b>{caption}</b>
            </button>;
          };
          return <div key={node.id} className="lc-dag-node" data-selected={selected===node.id} data-error={Boolean(result.error)}
            style={{left:node.x,top:node.y,width:NODE_WIDTH,height:node.height}}>
            <button type="button" className="lc-dag-grip" style={{height:HEADER}}
              onPointerDown={e=>begin(e,'move',node)} onClick={()=>onSelect(node.id)}>
              <span>{String(node.index+1).padStart(2,'0')}</span>
              <strong>{t('workflow.stepType.'+node.type)}</strong>
              <small>{result.error?'!':node.type}</small>
            </button>
            <div className="lc-dag-ports" style={{lineHeight:PITCH+'px'}}>
              <div>{node.inputs.map(p=>draw(p,false))}</div>
              <div>{node.outputs.map(p=>draw(p,true))}</div>
            </div>
          </div>;
        })}
      </div>
    </div>
  </div>;
}
