import { useState, useMemo } from 'react';
import { useI18n } from '../preferences-bindings.jsx';
import { gaussianEnvelope, isotopeSim } from '../../core/isotope-sim';
import { InstrumentPlot } from '../primitives';

export default function IsotopeSpectrum({formula}) {
  const { locale } = useI18n();
  const zh = locale==='zh';
  const [resolution,setResolution] = useState(30000);
  const [adduct,setAdduct] = useState('[M]');
  const data = useMemo(()=>{
    try { return isotopeSim(formula,adduct); }
    catch (error) { return {error:error.message}; }
  },[formula,adduct]);

  const plot = useMemo(()=>{
    if (!data.peaks) return null;
    const peaks = data.peaks.filter(p=>p.intensity>=0.01).sort((a,b)=>b.intensity-a.intensity).slice(0,128);
    const envelope = gaussianEnvelope(peaks,resolution);
    const padding = Math.max(0.01, 0.04*(envelope.at(-1).x-envelope[0].x));
    return {
      title:formula+' · '+adduct+' · R '+resolution, xLabel:adduct==='[M]'?'M':'m/z',
      xUnit:adduct==='[M]'?'Da':undefined, yLabel:'I', yUnit:'%', yDomain:[0,105],
      xDomain:[envelope[0].x-padding,envelope.at(-1).x+padding],
      series:[
        {id:'envelope', label:zh?'高斯包络':'Gaussian', kind:'line', data:envelope},
        {id:'peaks', label:zh?'精确峰':'Exact peaks', kind:'scatter',
          data:peaks.map(p=>({x:p.mass,y:p.intensity,residualTo:0}))}
      ],
    };
  },[data,formula,adduct,resolution,zh]);
  const problem = {
    neutral: zh?'请使用中性化学式':'Use a neutral formula',
    missing: zh?'缺少天然丰度数据':'No natural abundance data',
    deprotonation: zh?'分子不含可移除的氢':'No H available for removal',
    size: zh?'原子数超出计算范围':'Atom count outside range',
    isotopeExpansion: zh?'峰组合过多，请简化化学式':'Too many peaks. Simplify the formula.',
  };
  return <div className="sp-panel">
    <div className="sp-tools">
      {['[M]','[M+H]+','[M+Na]+','[M-H]-'].map(id=><button key={id} type="button" aria-pressed={adduct===id} onClick={()=>setAdduct(id)}>{id}</button>)}
      <label>R <input type="range" min={5000} max={100000} step={1000} value={resolution} onChange={e=>setResolution(+e.target.value)}/> {resolution}</label>
    </div>
    {!plot ? <p role="status">{problem[data.error] ?? (zh?'请检查化学式':'Check the formula')}</p> :
      <>
        <div className="sp-metric">
          <strong>{adduct==='[M]'?'M':'m/z'} {data.mz.toFixed(7)}</strong>
          <span>{zh?'单同位素质量':'Monoisotopic'} {data.monoisotopic.toFixed(7)} Da</span>
          <span>{zh?'平均质量':'Average'} {data.average.toFixed(5)} Da</span>
        </div>
        <InstrumentPlot key={formula+adduct} spec={plot} locale={locale}/>
        <div className="sp-metric">{data.composition.map(c=><span key={c.element}>{c.element} {c.massPercent.toFixed(3)}%</span>)}</div>
        <small>{zh?'中性分子质量分数 · 显示相对强度 ≥ 0.01% 的前 128 个峰 · 卷积保留概率':'Neutral mass fractions · Top 128 peaks ≥ 0.01% · Retained probability'} {(100*data.coverage).toFixed(5)}%</small>
      </>}
  </div>;
}
