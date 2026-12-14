import words from '../../locales/instruments/PlateGrid.mjs';
import { useId, useMemo, useRef, useState } from 'react';
import { fmtSci } from '../../format.mjs';
import { sequentialColor } from '../../palette.mjs';
import { useI18n } from '../../preferences-bindings.jsx';

const left=42, top=42, pitch=26;
const letter=row=>String.fromCharCode(65+row);
const wellId=(row,col)=>letter(row)+(col+1);
const inRange=(value,a,b)=>value>=Math.min(a,b) && value<=Math.max(a,b);
function color(level,palette) {
  if (palette==='cividis') return sequentialColor(level);
  const k=Math.min(3,Math.floor(level*4));
  return 'color-mix(in srgb, var(--seq-'+k+'), var(--seq-'+(k+1)+') '+((level*4-k)*100)+'%)';
}
function metric(well,heat,channels,format) {
  if(well.role==='empty') return null;
  switch(heat) {
    case 'A':return well.conc;
    case 'B':return well.concB;
    case 'volume':return well.transfers.reduce((sum,step)=>sum+step.volumeUl,0);
    case 'DMSO':return well.dmsoPct;
    case 'channel':return Math.floor((channels===8?well.row:well.col)/(format===384?2:1))%channels+1;
    default:return null;
  }
}
export function roleLabel(role,t,zh) {
  return role==='edge' ? words.waterGuard[zh ? 0 : 1] : t('plateStudio.'+role);
}

export default function PlateGrid({plate,model,svgRef,highlight,theme}) {
  const {locale,t}=useI18n();
  const zh=locale==='zh';
  const titleId=useId();
  const pointer=useRef(null);
  const [hover,setHover]=useState(null);
  const {rows,cols,wells,format}=plate;
  const {selection,tool,stride,heat,channels,palette,paint}=model?.editor??{heat:'role'};
  const activePalette=theme==='darkroom'?'viridis':palette;
  const selected=new Set(highlight??selection.ids);
  const width=left+cols*pitch, height=top+rows*pitch;
  const values=useMemo(()=>wells.map(w=>metric(w,heat,channels,format)),[wells,heat,channels,format]);
  const valid=values.filter(Number.isFinite);
  const low=valid.reduce((m,v)=>Math.min(m,v),Infinity), high=valid.reduce((m,v)=>Math.max(m,v),-Infinity);
  const unit={A:plate.concentrationUnit,B:plate.concentrationUnit,DMSO:'%',volume:'µL',channel:''}[heat];
  const range=(anchor,end)=>{
    const a=wells.find(w=>w.id===anchor)??end;
    return wells.filter(w=>inRange(w.row,a.row,end.row)&&inRange(w.col,a.col,end.col)
      &&(!stride||((w.row-a.row)%2===0&&(w.col-a.col)%2===0))).map(w=>w.id);
  };
  function selectAxis(index,row) {
    const ids=wells.filter(w=>(row?w.row:w.col)===index && (!stride || (row?w.col:w.row)%2===0)).map(w=>w.id);
    model.select({anchor:ids[0],cursor:ids[0],ids});
    if(tool==='paint') model.apply(ids,paint);
  }
  function pickByKey(e,well) {
    const delta={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]}[e.key];
    if (e.key==='Enter'||e.key===' ') {
      e.preventDefault();
      const ids=e.shiftKey?range(selection.anchor,well):[well.id];
      model.select({anchor:e.shiftKey?selection.anchor:well.id,cursor:well.id,ids});
      if(tool==='paint') model.apply(ids,paint);
      return;
    }
    if(!delta)return;
    e.preventDefault();
    const step=stride?2:1;
    const row=Math.max(0,Math.min(rows-1,well.row+step*delta[0]));
    const col=Math.max(0,Math.min(cols-1,well.col+step*delta[1]));
    const id=wellId(row,col);
    const anchor=e.shiftKey?selection.anchor:id;
    model.select({anchor,cursor:id,ids:range(anchor,wells[row*cols+col])});
    e.currentTarget.ownerSVGElement.querySelector('[data-well="'+id+'"]')?.focus();
  }
  function begin(e,well) {
    if(e.button!==0)return;
    e.currentTarget.ownerSVGElement.setPointerCapture(e.pointerId);
    const anchor=e.shiftKey&&tool==='box'?selection.anchor:well.id;
    const ids=tool==='box'?range(anchor,well):[well.id];
    pointer.current={anchor,ids,previous:well};
    setHover(well);
    model.select({anchor,cursor:well.id,ids});
  }
  function move(e) {
    if(!pointer.current)return;
    const local=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM().inverse());
    const col=Math.round((local.x-left)/pitch),row=Math.round((local.y-top)/pitch);
    if(col<0||col>=cols||row<0||row>=rows)return;
    const well=wells[row*cols+col];
    const {anchor,ids,previous}=pointer.current;
    if(well.id===previous.id)return;
    setHover(well);
    let next;
    if(tool==='paint') {
      const path=new Set(ids);
      const n=Math.max(Math.abs(previous.row-row),Math.abs(previous.col-col));
      const origin=wells.find(w=>w.id===anchor);
      for(let i=1;i<=n;i++){
        const r=Math.round(previous.row+(row-previous.row)*i/n);
        const c=Math.round(previous.col+(col-previous.col)*i/n);
        if(!stride||((r-origin.row)%2===0&&(c-origin.col)%2===0))path.add(wellId(r,c));
      }
      next=[...path];
    } else next=range(anchor,well);
    pointer.current={anchor,ids:next,previous:well};
    model.select({anchor,cursor:well.id,ids:next});
  }
  function finish() {
    if(tool==='paint'&&pointer.current)model.apply(pointer.current.ids,paint);
    pointer.current=null;
  }
  const axis=(index,row)=>{
    const title=row?letter(index):String(index+1);
    const active=hover && (row?hover.row:hover.col)===index;
    const act=()=>selectAxis(index,row);
    return <g key={index} className="lc-plate-axis" data-hover={Boolean(active)}
      transform={'translate('+(row?17:left+index*pitch)+' '+(row?top+index*pitch:17)+')'}
      role={model?'button':undefined} tabIndex={model?0:undefined}
      aria-label={model?title+(row?(words.row[zh ? 0 : 1]):(words.column[zh ? 0 : 1])):undefined}
      onClick={model?act:undefined} onKeyDown={model?e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}}:undefined}>
      <rect x="-11" y="-11" width="22" height="22" rx="4" fill="transparent"/>
      <text y="3.5" className="lc-studio-coordinate">{title}</text>
    </g>;
  };
  const hovered=hover && wells.find(w=>w.id===hover.id);
  return <>
    <div className="lc-studio-grid" data-format={format}>
      <svg ref={svgRef} viewBox={'0 0 '+width+' '+height} role={model?'group':'img'} aria-labelledby={titleId}
        onPointerMove={model?move:undefined} onPointerUp={finish} onPointerCancel={()=>{pointer.current=null;}}
        onPointerLeave={()=>setHover(null)}>
        <title id={titleId}>{t('plateStudio.gridLabel',{count:format})}</title>
        <path d={'M30 4H'+(width-5)+'V'+(height-5)+'H5V29Z'} fill="var(--surface-2)" stroke="var(--rule-strong)" />
        {hovered && <g data-export-ignore="true" fill="var(--accent-soft)" pointerEvents="none">
          <rect x="27" y={top+hover.row*pitch-13} width={cols*pitch} height="26"/>
          <rect x={left+hover.col*pitch-13} y="27" width="26" height={rows*pitch}/>
        </g>}
        {Array.from({length:cols},(_,i)=>axis(i,false))}
        {Array.from({length:rows},(_,i)=>axis(i,true))}
        {wells.map((well,index)=>{
          const on=selected.has(well.id);
          const value=values[index];
          const level=Number.isFinite(value)?(high===low ? .5 : (value-low)/(high-low)):null;
          const marker=well.role==='sample'?well.stepIndex==null?null:well.stepIndex+1:
            {blank:'B',positive:'+',negative:'−',edge:'W'}[well.role];
          const label=well.id+' · '+roleLabel(well.role,t,zh)+(well.conc==null?'':' · '+fmtSci(well.conc,5)+' '+plate.concentrationUnit)
            +(well.concB==null?'':' · B '+fmtSci(well.concB,5)+' '+plate.concentrationUnit);
          return <g key={well.id} data-well={well.id} className="lc-studio-well" data-role={well.role}
            transform={'translate('+(left+well.col*pitch)+' '+(top+well.row*pitch)+')'}
            role={model?'button':undefined} tabIndex={model?(selection.cursor===well.id?0:-1):undefined}
            aria-label={model?label:undefined} aria-pressed={model?on:undefined}
            onFocus={model?()=>setHover(well):undefined} onPointerEnter={model?()=>setHover(well):undefined}
            onKeyDown={model?e=>pickByKey(e,well):undefined}
            onPointerDown={model?e=>begin(e,well):undefined}
            onClick={model?e=>{if(e.detail===0)model.select({anchor:well.id,cursor:well.id,ids:[well.id]});}:undefined}>
            <title>{label}</title>
            <rect x="-13" y="-13" width="26" height="26" fill="transparent" data-export-ignore="true"/>
            <circle r="9.2" className="lc-studio-well-fill" style={level==null?undefined:{fill:color(level,activePalette),stroke:'var(--rule-strong)'}}/>
            {marker && level==null && <text y="3.5" className="lc-studio-coordinate">{marker}</text>}
            {on && <circle r="11.5" className="lc-studio-well-selection" data-export-ignore="true"/>}
          </g>;
        })}
      </svg>
    </div>
    {valid.length>0 && <div className="lc-plate-range">
      <span>{fmtSci(low,4)}</span>
      <div>{Array.from({length:41},(_,i)=><i key={i} style={{background:color(low===high ? .5 : i/40,activePalette)}}/>)}</div>
      <span>{fmtSci(high,4)} {unit}</span>
    </div>}
  </>;
}
