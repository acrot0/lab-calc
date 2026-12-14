import words from '../../locales/instruments/PlateTools.mjs';
import { useRef } from 'react';
import { FieldControl } from '../../primitives/FieldControl';
import { useI18n } from '../../preferences-bindings.jsx';

function options(labels) {
  return Object.entries(labels).map(([value,label])=>({value,label}));
}
export function PlateSettings({model,onLoad}) {
  const { locale, t }=useI18n();
  const zh=locale==='zh';
  const { editor,edit,formatChange,undo,canUndo,canRedo }=model;
  const { format,unit,positive,negative,mode,matrix }=editor;
  const input=useRef(null);
  const update=(k,v)=>edit({matrix:{...matrix,[k]:v}});
  const curves=options({linear:words.linear[zh ? 0 : 1],twofold:words.twofold[zh ? 0 : 1],log:words.log[zh ? 0 : 1]});
  return <>
    <div className="lc-plate-tools">
      <button type="button" className="lc-btn" aria-pressed={mode==='serial'} onClick={()=>edit({mode:'serial',heat:'role'})}>{words.series[zh ? 0 : 1]}</button>
      <button type="button" className="lc-btn" data-plate-matrix aria-pressed={mode==='matrix'} onClick={()=>edit({mode:'matrix',heat:'A'})}>
        {words.checkerboard[zh ? 0 : 1]} A × B
      </button>
      <button type="button" className="lc-btn" disabled={!canUndo} onClick={()=>undo()}>{words.undo[zh ? 0 : 1]}</button>
      <button type="button" className="lc-btn" disabled={!canRedo} onClick={()=>undo(true)}>{words.redo[zh ? 0 : 1]}</button>
      <button type="button" className="lc-btn" onClick={()=>input.current?.click()}>{words.load[zh ? 0 : 1]} CSV / JSON</button>
      <input type="file" hidden ref={input} accept=".csv,.json" onChange={e=>{onLoad(e.target.files[0]);e.target.value='';}} />
    </div>
    <div className="lc-form-grid">
      <FieldControl kind="segmented" label={t('plateStudio.format')} value={String(format)}
        onChange={next=>formatChange(Number(next))} options={options({96:'96',384:'384'})}/>
      <FieldControl kind="select" label={t('plateStudio.concentrationUnit')} value={unit} onChange={unit=>edit({unit})}
        options={['M','mM','µM','mg/mL'].map(value=>({value,label:value}))}/>
      {mode==='serial' ? <>
        <FieldControl kind="number" label={t('plateStudio.positive')} value={positive} onChange={positive=>edit({positive})} min="0" step="1" />
        <FieldControl kind="number" label={t('plateStudio.negative')} value={negative} onChange={negative=>edit({negative})} min="0" step="1" />
      </> : <FieldControl kind="number" label={words.finalDMSO[zh ? 0 : 1]} unit="%" value={matrix.dmsoPct} onChange={v=>update('dmsoPct',v)} min="0" max="100" />}
      <FieldControl kind="number" label={words.deadVolumePerTrough[zh ? 0 : 1]} unit="µL" value={editor.dead} onChange={dead=>edit({dead})} min="0"/>
    </div>
    {mode==='matrix' && <div className="lc-plate-controls">
      {['A','B'].map(axis=><div key={axis} className="lc-form-grid">
        <FieldControl kind="number" label={axis+(words.stock[zh ? 0 : 1])} unit={unit} value={matrix['stock'+axis]} onChange={v=>update('stock'+axis,v)} min="0"/>
        <FieldControl kind="number" label={axis+(words.maxVolume[zh ? 0 : 1])} unit="%" value={matrix['maxPct'+axis]} onChange={v=>update('maxPct'+axis,v)} min="0" max="100"/>
        <FieldControl kind="select" label={axis+(axis==='A'?(words.columns[zh ? 0 : 1]):(words.rows[zh ? 0 : 1]))} options={curves} value={matrix['curve'+axis]} onChange={v=>update('curve'+axis,v)}/>
      </div>)}
      <p className="lc-result-note">{words.bothStocksUseNeatDMSOADecreasesAcrossColumnsAndBDo[zh ? 0 : 1]}</p>
    </div>}
  </>;
}

export function PlateActions({model}) {
  const { locale,t }=useI18n();
  const zh=locale==='zh';
  const {editor,edit,apply,fillRing}=model;
  const {mode,tool,stride,paint,selection,heat,palette}=editor;
  return <>
    <div className="lc-plate-tools">
      <button type="button" className="lc-btn" aria-pressed={tool==='box'} onClick={()=>edit({tool:'box'})}>{words.marquee[zh ? 0 : 1]}</button>
      <button type="button" className="lc-btn" aria-pressed={tool==='paint'} onClick={()=>edit({tool:'paint'})}>{words.brush[zh ? 0 : 1]}</button>
      <button type="button" className="lc-btn" aria-pressed={stride} onClick={()=>edit({stride:!stride})}>{words.stride2[zh ? 0 : 1]}</button>
      <select aria-label={words.wellAssignment[zh ? 0 : 1]} value={paint} onChange={e=>edit({paint:e.target.value})}>
        <option value="blank">{t('plateStudio.blank')}</option>
        <option value="empty">{t('plateStudio.empty')}</option>
        <option value="edge">{words.water[zh ? 0 : 1]}</option>
        <option value="reset">{words.original[zh ? 0 : 1]}</option>
      </select>
      <button type="button" className="lc-btn" onClick={()=>apply(selection.ids,paint)}>{words.apply[zh ? 0 : 1]} · {selection.ids.length}</button>
      <button type="button" className="lc-btn" onClick={fillRing}>{words.waterPerimeter[zh ? 0 : 1]}</button>
    </div>
    <div className="lc-plate-tools">
      {options({role:words.roles[zh ? 0 : 1],A:mode==='matrix'?'A':words.concentration[zh ? 0 : 1],...(mode==='matrix'?{B:'B',DMSO:'DMSO %'}:{}),
        volume:words.volume[zh ? 0 : 1],channel:words.channel[zh ? 0 : 1]}).map(({value,label})=>
        <button type="button" className="lc-btn lc-btn--sm" key={value} aria-pressed={heat===value} onClick={()=>edit({heat:value})}>{label}</button>)}
      <select aria-label={words.palette[zh ? 0 : 1]} value={palette} onChange={e=>edit({palette:e.target.value})}>
        <option value="viridis">Viridis</option><option value="cividis">Cividis</option>
      </select>
    </div>
  </>;
}
