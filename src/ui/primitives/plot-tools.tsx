import words from '../locales/instruments/plot-tools.mjs';
import React, { useMemo, useRef, useState } from 'react';
import { solveTrace, integrateTrace } from '../../core/plot-backsolve';
import { type Bounds, type PlotPoint, type PlotSeries } from './plot-geometry';

export interface PlotTools {
  draggableMarker?: number;
  resolveMarker?: (value:number,axis:'x'|'y')=>XY|null;
  onMarkerDrag?: (x:number,y:number) => void;
  onTogglePoint?: (index:number, id:string) => void;
  excludedIndices?: readonly number[];
  pointSeries?: string;
  pickOnly?: boolean;
}
type Mode = 'probe'|'ab'|'box'|'pan';
type XY = { x:number; y:number };
type Config = PlotTools & {
  series: readonly PlotSeries[]; bounds: Bounds; width:number; height:number; w:number; h:number;
  sx:(x:number)=>number; sy:(y:number)=>number;
  zoom:(next:Bounds|null)=>void;
};
type Event = React.PointerEvent<SVGSVGElement>;
const fmt = (n:number) => Number(n.toPrecision(7)).toString();
const clamp = (v:number,a:number,b:number) => Math.min(b,Math.max(a,v));

export function usePlotTools(config: Config) {
  const { series, bounds, width, height, w, h, sx, sy, zoom, draggableMarker, onMarkerDrag,
    onTogglePoint, pointSeries, pickOnly, excludedIndices } = config;
  const [mode,setMode] = useState<Mode>('probe');
  const [cursors,setCursors] = useState<number[]>([]);
  const [brush,setBrush] = useState<[XY,XY] | null>(null);
  const [traceId,setTraceId] = useState('');
  const drag = useRef<{ start:XY; bounds:Bounds; mode:Mode; slot:number }|null>(null);
  const zh = !globalThis.document?.documentElement.lang.startsWith('en');
  const target = series.find(s=>mode==='ab' && s.id===traceId) ?? series.find(s=>s.kind!=='scatter') ?? series[0];
  const trace = useMemo(() => (target?.data ?? []).filter(p=>Number.isFinite(p.x+p.y)).sort((a,b)=>a.x-b.x), [target]);
  const first = trace[0], last = trace.at(-1);
  const position = (x:number) => first && last ? solveTrace(trace,clamp(x,first.x,last.x)) ?? first : null;
  const marker = Number.isFinite(draggableMarker) && onMarkerDrag
    ? (config.resolveMarker ? config.resolveMarker(draggableMarker!,'x') : position(draggableMarker!)) : null;
  const [a,b] = cursors.map(position);
  function coords(e:Event) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left)*width/rect.width, y:(e.clientY-rect.top)*height/rect.height };
  }
  function from({x,y}:XY, domain=bounds) {
    return { x: domain.xMin + clamp((x-sx(bounds.xMin))/w,0,1)*(domain.xMax-domain.xMin),
      y: domain.yMin + clamp((sy(bounds.yMin)-y)/h,0,1)*(domain.yMax-domain.yMin) };
  }
  function reset() { setBrush(null); setCursors([]); setMode('probe'); zoom(null); drag.current=null; }
  function apply(p:XY) {
    if (!drag.current) return;
    const {start,bounds:base,mode:kind,slot}=drag.current;
    const dx=p.x-start.x, dy=p.y-start.y;
    if (kind==='box') setBrush([start,p]);
    if (kind==='pan') {
      const tx=dx*(base.xMax-base.xMin)/w, ty=dy*(base.yMax-base.yMin)/h;
      zoom({ xMin:base.xMin-tx,xMax:base.xMax-tx,yMin:base.yMin+ty,yMax:base.yMax+ty });
    }
    if (kind==='ab') setCursors(prev=>slot===0?[from(p).x]:[prev[0]!,from(p).x]);
    if (kind==='probe' && onMarkerDrag) {
      const {x,y}=from(p,base);
      const byY = Math.abs(dy)>Math.abs(dx) && Math.abs(dy)>3;
      const pt = config.resolveMarker ? config.resolveMarker(byY?y:x,byY?'y':'x')
        : (byY ? solveTrace(trace,y,'y',x) : null) ?? position(x);
      if (pt && pt.x>=base.xMin && pt.x<=base.xMax) onMarkerDrag(pt.x,pt.y);
    }
  }
  function clickPoint(probe:XY) {
    if (!onTogglePoint) return false;
    let dist=12*12, selected=-1,id='';
    for(const s of series) {
      if(s.kind!=='scatter'||(pointSeries && s.id!==pointSeries)) continue;
      s.data.forEach((p,i)=>{
        const score=(sx(p.x)-probe.x)**2+(sy(p.y)-probe.y)**2;
        if(score<dist){dist=score;selected=i;id=s.id;}
      });
    }
    if(selected<0) return false;
    onTogglePoint(selected,id);
    return true;
  }
  function start(e:Event) {
    if(e.button!==0 || !e.isPrimary || !first) return;
    const p=coords(e), kind=e.altKey?'ab':e.shiftKey?'pan':mode;
    if(p.x<sx(bounds.xMin)-5 || p.x>sx(bounds.xMax)+5 || p.y<sy(bounds.yMax)-5 || p.y>sy(bounds.yMin)+5) return;
    if(kind==='probe' && (clickPoint(p)||!onMarkerDrag)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={ start:p,bounds,mode:kind,slot:cursors.length===1?1:0 };
    apply(p);
  }
  function finish(e:Event) {
    if(drag.current?.mode==='box'){
      const p=coords(e),q=drag.current.start;
      if(Math.abs(p.x-q.x)>5 && Math.abs(p.y-q.y)>5) {
        const s=from(p),t=from(q);
        zoom({xMin:Math.min(s.x,t.x),xMax:Math.max(s.x,t.x),yMin:Math.min(s.y,t.y),yMax:Math.max(s.y,t.y)});
      }
    }
    setBrush(null);drag.current=null;
  }
  function key(e:React.KeyboardEvent, sample?: PlotPoint & {seriesId:string;pointIndex:number}) {
    if(e.key==='Escape') reset();
    if(e.key!=='Enter'||!sample) return;
    if (mode==='ab') setCursors(prev=>prev.length===1?[prev[0]!,sample.x]:[sample.x]);
    else if (onTogglePoint && (!pointSeries || sample.seriesId===pointSeries)) onTogglePoint(sample.pointIndex,sample.seriesId);
    else onMarkerDrag?.(sample.x,sample.y);
    e.preventDefault();
  }
  const modes:Record<Mode,string>={probe:words.probe[zh ? 0 : 1],ab:'A/B',box:words.zoom[zh ? 0 : 1],pan:words.pan[zh ? 0 : 1]};
  return {
    key, move:(e:Event)=>{if(drag.current) apply(coords(e));},
    events:{onPointerDown:start,onPointerUp:finish,onDoubleClick:reset,
      onPointerCancel:()=>{drag.current=null;setBrush(null);}},
    strip:<div className="sp-tools">
      {(Object.keys(modes) as Mode[]).map(m=><button key={m} type="button" aria-pressed={mode===m}
        onClick={()=>{setMode(m);if(m!=='ab')setCursors([]);}}>{modes[m]}</button>)}
      <button type="button" onClick={reset}>{words.reset[zh ? 0 : 1]}</button>
      {mode==='ab' && series.length>1 && <select aria-label={words.trace[zh ? 0 : 1]} value={target?.id} onChange={e=>{setTraceId(e.target.value);setCursors([]);}}>
        {series.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select>}
      {mode==='probe' && onTogglePoint && !pickOnly && <small>{words.togglePoints[zh ? 0 : 1]} · {excludedIndices?.length ?? 0}</small>}
      {mode==='ab' && !b && <small>{words.placeCursor[zh ? 0 : 1]} {a?'B':'A'}</small>}
      {marker && mode==='probe' && <output>{words.drag[zh ? 0 : 1]} · x {fmt(marker.x)} · y {fmt(marker.y)}</output>}
      {a && b && <output>Δx {fmt(b.x-a.x)} · Δy {fmt(b.y-a.y)} · Δy/Δx {a.x===b.x?'—':fmt((b.y-a.y)/(b.x-a.x))} · AUC {fmt(integrateTrace(trace,a.x,b.x))}</output>}
    </div>,
    touch: (mode!=='probe'||onMarkerDrag?'none':'pan-y') as React.CSSProperties['touchAction'],
    overlay:<g pointerEvents="none">
      {brush && <rect x={Math.min(brush[0].x,brush[1].x)} y={Math.min(brush[0].y,brush[1].y)}
        width={Math.abs(brush[1].x-brush[0].x)} height={Math.abs(brush[1].y-brush[0].y)}
        fill="var(--accent)" fillOpacity={0.15} stroke="var(--accent)"/>}
      {[a,b,marker].map((p,i)=> p && <g key={i} transform={'translate('+sx(p.x)+' 0)'}>
        {i<2 && <><line y1={sy(bounds.yMax)} y2={sy(bounds.yMin)} stroke="var(--signal)" strokeDasharray={i?'4 3':undefined}/>
        <text x={5} y={sy(bounds.yMax)+16} fill="var(--ink)">{i?'B':'A'}</text></>}
        <circle cy={sy(p.y)} r={i===2?6:4} stroke="var(--signal)" strokeWidth={2.4} fill="var(--surface)" />
      </g>)}
    </g>,
  };
}
