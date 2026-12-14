import words from '../locales/instruments/TitrationProbe.mjs';
import { useState } from 'react';
import { titrationProbe } from '../../core/equilibrium';
import { SciPlot, PlotToolbar } from '../primitives';
import { useI18n } from '../preferences-bindings.jsx';

export default function TitrationProbe({spec, recipe, initial, ...props}) {
  const {locale} = useI18n();
  const [volume,setVolume] = useState(initial);
  const [target,setTarget] = useState('');
  const resolve = (v,axis)=>{
    try { return titrationProbe(recipe,v,axis); } catch { return null; }
  };
  const result = target.trim()==='' ? resolve(volume,'x') : resolve(Number(target),'y');
  const inRange = result && result.x<=spec.series[0].data.at(-1).x+1e-8;
  return <div className="lc-plot-wrap">
    <PlotToolbar spec={spec} locale={locale} zoomed={props.zoomed} onResetZoom={props.onResetZoom}/>
    <div className="sp-tools">
      <label>{words.targetPH[locale==='zh' ? 0 : 1]}
        <input type="text" inputMode="decimal" value={target} size={8}
          placeholder={resolve(volume,'x')?.y.toFixed(4)} onChange={e=>setTarget(e.target.value)}/>
      </label>
      <output>{inRange ? 'V = '+result.x.toFixed(5)+' mL' : words.outsideThisTrace[locale==='zh' ? 0 : 1]}</output>
    </div>
    <SciPlot {...spec} height={270} onZoomChange={props.onZoomChange} resetZoomSignal={props.resetZoomSignal}
      draggableMarker={inRange?result.x:undefined} resolveMarker={resolve}
      onMarkerDrag={x=>{setVolume(x);setTarget('');}}/>
  </div>;
}
