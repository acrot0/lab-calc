import words from '../locales/instruments/IsotopeSpectrum.mjs';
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
        {id:'envelope', label:words.gaussian[zh ? 0 : 1], kind:'line', data:envelope},
        {id:'peaks', label:words.exactPeaks[zh ? 0 : 1], kind:'scatter',
          data:peaks.map(p=>({x:p.mass,y:p.intensity,residualTo:0}))}
      ],
    };
  },[data,formula,adduct,resolution,zh]);
  const problem = {
    neutral: words.useANeutralFormula[zh ? 0 : 1],
    missing: words.noNaturalAbundanceData[zh ? 0 : 1],
    deprotonation: words.noHAvailableForRemoval[zh ? 0 : 1],
    size: words.atomCountOutsideRange[zh ? 0 : 1],
    isotopeExpansion: words.tooManyPeaksSimplifyTheFormula[zh ? 0 : 1],
  };
  return <div className="sp-panel">
    <div className="sp-tools">
      {['[M]','[M+H]+','[M+Na]+','[M-H]-'].map(id=><button key={id} type="button" aria-pressed={adduct===id} onClick={()=>setAdduct(id)}>{id}</button>)}
      <label>R <input type="range" min={5000} max={100000} step={1000} value={resolution} onChange={e=>setResolution(+e.target.value)}/> {resolution}</label>
    </div>
    {!plot ? <p role="status">{problem[data.error] ?? (words.checkTheFormula[zh ? 0 : 1])}</p> :
      <>
        <div className="sp-metric">
          <strong>{adduct==='[M]'?'M':'m/z'} {data.mz.toFixed(7)}</strong>
          <span>{words.monoisotopic[zh ? 0 : 1]} {data.monoisotopic.toFixed(7)} Da</span>
          <span>{words.average[zh ? 0 : 1]} {data.average.toFixed(5)} Da</span>
        </div>
        <InstrumentPlot key={formula+adduct} spec={plot} locale={locale}/>
        <div className="sp-metric">{data.composition.map(c=><span key={c.element}>{c.element} {c.massPercent.toFixed(3)}%</span>)}</div>
        <small>{words.neutralMassFractionsTop128Peaks001RetainedProbabil[zh ? 0 : 1]} {(100*data.coverage).toFixed(5)}%</small>
      </>}
  </div>;
}
