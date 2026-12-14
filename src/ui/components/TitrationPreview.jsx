import { useState, useMemo } from 'react';
import { titrationCurve } from '../../core/equilibrium';
import { useI18n } from '../preferences-bindings';

const presets = [[4.76, 'CH₃COOH', 'dash.acetic'], [3.75,'HCOOH','dash.formic']];
const x = ml => 44 + ml*14;
const y = ph => 215 - ph*14;

// The preview and the full-size inspector share the same equilibrium solver.
export default function TitrationPreview({onPrefill}) {
  const {t}=useI18n();
  const [choice,setChoice]=useState(0);
  const [index,setIndex]=useState(125);
  const [pKa,formula,caption]=presets[choice];
  const recipe=useMemo(()=>({conc:.1,volumeMl:25,titrantConc:.1,pKa}),[pKa]);
  const data=useMemo(()=>titrationCurve({...recipe,points:451}),[recipe]);
  const path=useMemo(()=>data.map((p,i)=>(i?'L':'M')+x(p.volumeMl).toFixed(2)+' '+y(p.ph).toFixed(2)).join(' '),[data]);
  const point=data[index], at=x(point.volumeMl), level=y(point.ph);
  const update=e=>{
    const svg=e.currentTarget;
    const m=svg.getScreenCTM();
    if(!m)return;
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse());
    setIndex(Math.max(0,Math.min(450,Math.round((p.x-44)/1.4))));
  };
  return <section className="dash-trace" aria-label={t('dash.preview')}>
    <div className="trace-settings">
      <div className="trace-heading"><h2>{t('dash.preview')}</h2>
        <select value={choice} aria-label={t('dash.acid')} onChange={e=>setChoice(Number(e.target.value))}>
          {presets.map(([,f,key],i)=><option key={f} value={i}>{t(key)}</option>)}
        </select>
      </div>
      <div className="trace-value"><span>pH</span> {point.ph.toFixed(3)}</div>
      <div className="trace-meta">{formula} · 0.100 M · 25.0 mL</div>
      <div className="trace-meta">NaOH · 0.100 M · <b>{point.volumeMl.toFixed(1)} mL</b></div>
      <button className="lc-btn lc-btn--primary" type="button" onClick={()=>onPrefill?.('curve',{...recipe,probeMl:point.volumeMl})}>{t('dash.inspect')} ↗</button>
    </div>
    <svg className="trace-chart" viewBox="0 0 710 253" role="slider" aria-label={t('dash.titrant')}
      aria-valuemin="0" aria-valuemax="45" aria-valuenow={point.volumeMl} aria-valuetext={point.volumeMl.toFixed(1)+' mL, pH '+point.ph.toFixed(3)}
      tabIndex={0} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);update(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) update(e);}}
      onKeyDown={e=>{
        const dir={ArrowLeft:-1,ArrowRight:1,ArrowDown:-1,ArrowUp:1}[e.key];
        if(!dir)return;
        e.preventDefault();setIndex(i=>Math.min(450,Math.max(0,i+dir*(e.shiftKey?10:1))));
      }}>
      <title>{t('dash.scrub')}</title>
      {[0,3,7,11,14].map(v=><g key={v}><path d={'M44 '+y(v)+'h630'} stroke="var(--border-strong)" strokeDasharray={v===7?'5 4':undefined}/><text x="28" y={y(v)+4} textAnchor="end">{v}</text></g>)}
      {Array.from({length:46},(_,v)=><g key={v}>
        <path d={'M'+x(v)+' 215v'+(v%5===0?'8':'4')} stroke="currentColor"/>
        {v%5===0 && <><path d={'M'+x(v)+' 19v196'} stroke="var(--border)"/><text x={x(v)} y="241" textAnchor="middle">{v}</text></>}
      </g>)}
      <path d={path+' L674 215 H44Z'} fill="var(--accent)" opacity=".07"/>
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinejoin="round"/>
      <path d={'M'+at+' 19V215'} stroke="var(--signal)" strokeDasharray="3 3"/>
      <circle cx={at} cy={level} r="10" fill="var(--signal)" opacity=".19"/>
      <circle cx={at} cy={level} r="5" fill="var(--signal)" stroke="var(--surface)" strokeWidth="2"/>
      <text x={at+(at>564?-12:12)} textAnchor={at>564?'end':'start'} y={level-13} className="trace-cursor">{point.volumeMl.toFixed(1)} mL</text>
    </svg>
  </section>;
}
