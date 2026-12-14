import { useMemo, useState } from 'react';
import { ELEMENTS, propertiesOf } from '../../core/elements';
import { COLOR_PROPERTIES, NUMERIC_KEYS, valueOf } from '../heat.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { SciPlot, PlotToolbar } from '../primitives';

function measure(el, key) {
  return key==='number' ? el.number : valueOf(el,propertiesOf(el.number),key);
}

export default function ElementScatter({selected,onSelect,matched}) {
  const { t, locale }=useI18n();
  const [x,setX]=useState('number'), [y,setY]=useState('ionization');
  const title = key => key==='number' ? (locale==='zh'?'原子序数':'Atomic number') : t('elements.by_'+key);
  const choice = (axis,value,set) => <label>{axis}
    <select value={value} onChange={e=>set(e.target.value)}>
      {['number',...NUMERIC_KEYS].map(k=><option key={k} value={k}>{title(k)}</option>)}
    </select>
  </label>;
  const points = useMemo(()=>ELEMENTS.filter(el=>!matched||matched.has(el.symbol))
    .map(el=>({x:measure(el,x),y:measure(el,y),el}))
    .filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)), [matched,x,y]);
  const focus=points.find(p=>p.el.symbol===selected?.symbol);
  const spec={
    xLabel:title(x),yLabel:title(y),xUnit:COLOR_PROPERTIES[x]?.unit,yUnit:COLOR_PROPERTIES[y]?.unit,
    title: title(y)+' × '+title(x),
    series:[{ id:'elements',label:locale==='zh'?'元素':'Elements',kind:'scatter',data:points },
      ...(focus?[{id:'focus',label:focus.el.symbol,kind:'scatter',data:[focus]}]:[])],
    referenceLines:focus?[{axis:'x',value:focus.x,label:focus.el.symbol},{axis:'y',value:focus.y}]:[],
  };
  return <section className="sp-panel">
    <div className="sp-tools">{choice('X',x,setX)}{choice('Y',y,setY)}</div>
    <div className="sp-metric">
      <strong>{focus?focus.el.symbol+' · '+focus.x+' / '+focus.y:(locale==='zh'?'当前元素无数据':'No data for selection')}</strong>
      <span>{locale==='zh'?'有效数据':'Available'} {points.length} / {matched?.size ?? ELEMENTS.length}</span>
    </div>
    {points.length>0 && <>
      <PlotToolbar spec={spec} locale={locale}/>
      <SciPlot key={x+y} {...spec} pickOnly pointSeries="elements" onTogglePoint={i=>onSelect(points[i].el)}/>
    </>}
  </section>;
}
