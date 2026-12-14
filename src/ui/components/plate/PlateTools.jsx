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
  const curves=options({linear:zh?'线性':'Linear',twofold:zh?'倍比':'Twofold',log:zh?'对数':'Log'});
  return <>
    <div className="lc-plate-tools">
      <button type="button" className="lc-btn" aria-pressed={mode==='serial'} onClick={()=>edit({mode:'serial',heat:'role'})}>{zh?'梯度':'Series'}</button>
      <button type="button" className="lc-btn" data-plate-matrix aria-pressed={mode==='matrix'} onClick={()=>edit({mode:'matrix',heat:'A'})}>
        {zh?'正交棋盘格':'Checkerboard'} A × B
      </button>
      <button type="button" className="lc-btn" disabled={!canUndo} onClick={()=>undo()}>{zh?'撤销':'Undo'}</button>
      <button type="button" className="lc-btn" disabled={!canRedo} onClick={()=>undo(true)}>{zh?'重做':'Redo'}</button>
      <button type="button" className="lc-btn" onClick={()=>input.current?.click()}>{zh?'导入':'Load'} CSV / JSON</button>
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
      </> : <FieldControl kind="number" label={zh?'每孔 DMSO':'Final DMSO'} unit="%" value={matrix.dmsoPct} onChange={v=>update('dmsoPct',v)} min="0" max="100" />}
      <FieldControl kind="number" label={zh?'每槽死体积':'Dead volume per trough'} unit="µL" value={editor.dead} onChange={dead=>edit({dead})} min="0"/>
    </div>
    {mode==='matrix' && <div className="lc-plate-controls">
      {['A','B'].map(axis=><div key={axis} className="lc-form-grid">
        <FieldControl kind="number" label={axis+(zh?' 母液':' stock')} unit={unit} value={matrix['stock'+axis]} onChange={v=>update('stock'+axis,v)} min="0"/>
        <FieldControl kind="number" label={axis+(zh?' 最大体积分数':' max volume')} unit="%" value={matrix['maxPct'+axis]} onChange={v=>update('maxPct'+axis,v)} min="0" max="100"/>
        <FieldControl kind="select" label={axis+(axis==='A'?(zh?' 列梯度':' columns'):(zh?' 行梯度':' rows'))} options={curves} value={matrix['curve'+axis]} onChange={v=>update('curve'+axis,v)}/>
      </div>)}
      <p className="lc-result-note">{zh?'两种母液均按纯 DMSO 作溶剂。A、B 从左上角向右、向下递减，空白孔保留同等比例的 DMSO。':'Both stocks use neat DMSO. A decreases across columns and B down rows. Blanks retain the target solvent fraction.'}</p>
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
      <button type="button" className="lc-btn" aria-pressed={tool==='box'} onClick={()=>edit({tool:'box'})}>{zh?'框选':'Marquee'}</button>
      <button type="button" className="lc-btn" aria-pressed={tool==='paint'} onClick={()=>edit({tool:'paint'})}>{zh?'画笔':'Brush'}</button>
      <button type="button" className="lc-btn" aria-pressed={stride} onClick={()=>edit({stride:!stride})}>{zh?'隔行列':'Stride 2'}</button>
      <select aria-label={zh?'孔位用途':'Well assignment'} value={paint} onChange={e=>edit({paint:e.target.value})}>
        <option value="blank">{t('plateStudio.blank')}</option>
        <option value="empty">{t('plateStudio.empty')}</option>
        <option value="edge">{zh?'水孔':'Water'}</option>
        <option value="reset">{zh?'恢复原值':'Original'}</option>
      </select>
      <button type="button" className="lc-btn" onClick={()=>apply(selection.ids,paint)}>{zh?'应用到选区':'Apply'} · {selection.ids.length}</button>
      <button type="button" className="lc-btn" onClick={fillRing}>{zh?'外圈填水':'Water perimeter'}</button>
    </div>
    <div className="lc-plate-tools">
      {options({role:zh?'分区':'Roles',A:mode==='matrix'?'A':zh?'浓度':'Concentration',...(mode==='matrix'?{B:'B',DMSO:'DMSO %'}:{}),
        volume:zh?'终体积':'Volume',channel:zh?'通道':'Channel'}).map(({value,label})=>
        <button type="button" className="lc-btn lc-btn--sm" key={value} aria-pressed={heat===value} onClick={()=>edit({heat:value})}>{label}</button>)}
      <select aria-label={zh?'色阶':'Palette'} value={palette} onChange={e=>edit({palette:e.target.value})}>
        <option value="viridis">Viridis</option><option value="cividis">Cividis</option>
      </select>
    </div>
  </>;
}
