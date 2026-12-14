import words from '../locales/instruments/ChemPadTab.mjs';
import { useEffect, lazy, Suspense, useMemo, useRef, useState } from 'react';
import { evaluatePad } from '../../core/chempad';
import { assessMixtureSafety, physicalGuards } from '../../core/safety-reactivity';
import { convert } from '../../core/units';
import { useI18n } from '../preferences-bindings.jsx';
import { WorkbenchPanel } from '../primitives';
import ChemPadEditor from '../components/ChemPadEditor';
import ReactionGuard from '../components/ReactionGuard.jsx';
import IsotopeLens from '../components/IsotopeLens.jsx';

const Label=lazy(()=>import('../components/BottleLabelModal.jsx'));
const Bench=lazy(()=>import('../components/BenchMode.jsx'));
const templates=[
  [...words.bufferComponents,'n = 12 * 1.1\nvol = n * 25 mL to mL\nTrisBase = weigh(Tris, 50 mM, vol) to g\nsalt = weigh(NaCl, 150 mM, vol) to g\npKa(Tris, 25 C)'],
  [...words.batchAllowance,'count = 24\nreserve = 0.1\nsample = 10 mL\ntotal = count * sample * (1 + reserve) to mL'],
  [...words.theoreticalYield,'amount = 5 mmol\nequiv = 1.2\nreagent = amount * equiv * MW(NaCl) to mg\nyieldMax = amount * MW(AgCl) to mg'],
  [...words.aliquotPlanning,'portions = 8 * 12\nvolume = 150 uL\nneeded = portions * volume to mL\nbatches = needed / 5 mL'],
  [...words.calibrationSeries,'stock = 100 mM\nvol = 25 mL\ndilute(stock -> 1 mM, vol) to uL\ndilute(stock -> 2 mM, vol) to uL\ndilute(stock -> 5 mM, vol) to uL'],
];
const diagnostics={
  cycle:[...words.breakTheReferenceCycle],
  duplicate:[...words.duplicateName],
  reserved:[...words.reservedName],
  incompatibleUnits:[...words.checkDimensionsAndUnits],
  unknownBuffer:[...words.unknownBuffer],
  diluteUp:[...words.targetExceedsStock],
  unknownUnit:[...words.unknownUnit],
  unknownIdentifier:[...words.unknownVariable],
};
function initial(en,index=0) {
  const item=templates[index];
  return '# '+item[en?1:0]+'\n'+item[2];
}
function titleOf(source) {
  return source.split('\n')[0].replace(/^#\s*/,'').trim().replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'').slice(0,60)||'ChemPad';
}
const valid=s=>typeof s==='string' && s.length<=24000 && s.split('\n').length<=256;

export default function ChemPadTab({restored,onRecord,sheetRef}) {
  const en=useI18n().locale==='en';
  const [source,write]=useState(()=>valid(restored?.source)?restored.source:sheetRef?.current??initial(en));
  const [overlay,setOverlay]=useState(restored?.bench?'bench':'');
  const [notice,setNotice]=useState('');
  const [previous,setPrevious]=useState(()=>valid(restored?.source) && sheetRef?.current!==restored.source ? sheetRef?.current??null : null);
  useEffect(()=>{if(sheetRef)sheetRef.current=source;},[sheetRef,source]);
  const [formulaChoice,choose]=useState('');
  const picker=useRef(null);
  const setSource=s=>{
    if(!valid(s)) {setNotice(words.limit256LinesAnd24000Characters[en ? 1 : 0]); return;}
    setNotice('');
    write(s);
  };
  function load(s){setPrevious(source);setSource(s);}
  const rows=useMemo(()=>evaluatePad(source),[source]);
  const solved=rows.filter(r=>r.result);
  const formulas=[...new Set(rows.flatMap(r=>r.formula?[r.formula]:[]))];
  const reagents=[...new Set(rows.flatMap(r=>[...r.reagents,...(r.raw.match(/#\s*@(\S+)/)?.slice(1)??[])]))];
  const formula=formulas.includes(formulaChoice)?formulaChoice:formulas[0];
  const title=titleOf(source);
  const format=row=>row.error ? (diagnostics[row.error]?.[en?1:0]??(words.checkExpression[en ? 1 : 0]))
    :row.result ? (Number(row.result.value.toPrecision(9))+' '+(row.result.unit??'')).trim():'';
  const ready=solved.length>0 && !rows.some(r=>r.error);
  const physical=solved.flatMap(r=>r.step?.type==='weigh'?[{
    reagents:[r.step.inputs.formula],massMg:convert(r.result.value,r.result.unit,'mg'),volumeMl:r.step.inputs.volumeMl,
  }]:[]);
  const blocked=!ready || assessMixtureSafety(reagents).length>0 ||
    physical.some(p=>physicalGuards(p.reagents[0],p.massMg,p.volumeMl).near) ||
    solved.some(r=>r.name==='balance' && r.result.value<0);
  const steps=solved.map(r=>r.raw+' = '+format(r));
  function save() {
    onRecord?.({kind:'chempad',inputs:{source},outputs:{steps},summary:title+' · '+format(solved.at(-1))});
    setNotice(words.sentToLedger[en ? 1 : 0]);
  }
  async function exportSheet(type){
    try {
      const {saveNotebook}=await import('../chempad-files.mjs');
      await saveNotebook(type,source,rows,title,format);
    } catch {setNotice(words.couldNotSaveThisSheet[en ? 1 : 0]);}
  }
  async function restore(file) {
    if(!file) return;
    try {
      const {loadNotebook}=await import('../chempad-files.mjs');
      load(await loadNotebook(file));
    } catch {setNotice(words.invalidChemPadFileOrChecksum[en ? 1 : 0]);}
  }
  return <WorkbenchPanel className="pad">
    <header className="pad-head">
      <h2>ChemPad</h2>
      <select className="control" aria-label={words.loadTemplate[en ? 1 : 0]} value="" onChange={e=>load(initial(en,Number(e.target.value)))}>
        <option value="" disabled>{words.templates[en ? 1 : 0]}</option>
        {templates.map((item,i)=><option value={i} key={i}>{item[en?1:0]}</option>)}
      </select>
      <button type="button" className="lc-btn lc-btn--ghost" onClick={()=>load('')}>{words.new[en ? 1 : 0]}</button>
      {previous!==null && <button type="button" className="lc-btn lc-btn--ghost" onClick={()=>load(previous)}>{words.previousSheet[en ? 1 : 0]}</button>}
    </header>
    <div className="pad-caption">
      <span>{words.expression[en ? 1 : 0]}</span><span>{words.result[en ? 1 : 0]} · {solved.length}</span>
    </div>
    <ChemPadEditor {...{source,setSource,rows,format,en}}/>
    <div className="pad-tools">
      <button type="button" disabled={!ready} className="lc-btn lc-btn--primary" onClick={save}>{words.saveToLedger[en ? 1 : 0]}</button>
      <button type="button" disabled={blocked} className="lc-btn" onClick={()=>setOverlay('bench')}>{words.benchMode[en ? 1 : 0]}</button>
      <button type="button" disabled={blocked} className="lc-btn" onClick={()=>setOverlay('label')}>{words.labelPDFQR[en ? 1 : 0]}</button>
      <select className="control" aria-label={words.export[en ? 1 : 0]} value="" onChange={e=>void exportSheet(e.target.value)}>
        <option disabled value="">{words.export[en ? 1 : 0]}</option>
        <option value="md">Markdown</option>
        <option value="csv">CSV</option>
        <option value="pack" disabled={!ready}>.labpack</option>
      </select>
      <input ref={picker} type="file" hidden accept=".json,.labpack" onChange={e=>{void restore(e.target.files[0]);e.target.value='';}}/>
      <button type="button" className="lc-btn lc-btn--ghost" onClick={()=>picker.current.click()}>{words.openLabpack[en ? 1 : 0]}</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    <ReactionGuard reagents={reagents}/>
    {physical.map((item,i)=><ReactionGuard {...item} key={i} onStock={s=>load(s)}/>)}
    {solved.some(r=>r.name==='balance' && r.result.value<0) && <p role="alert">{words.liquidVolumeExceedsTheTarget[en ? 1 : 0]}</p>}
    <details className="pad-help">
      <summary>{words.syntaxAndLimits[en ? 1 : 0]}</summary>
      <p>{words.selectALineToDragItsNumbersPasteMultipleLinesOrPre[en ? 1 : 0]}</p>
      <code>MW(CuSO4·5H2O) · weigh(NaCl, 50 mM, 1 L) to mg · dilute(1 M -&gt; 10 mM, 20 mL) in uL · pKa(Tris, 4 C)</code>
      <p>{words.trisMeansFreeBaseAndEDTAMeansFreeAcidCheckSaltForm[en ? 1 : 0]}</p>
    </details>
    {formula && <>
      {formulas.length>1 && <select className="control" aria-label={words.isotopeFormula[en ? 1 : 0]} value={formula} onChange={e=>choose(e.target.value)}>
        {formulas.map(f=><option key={f}>{f}</option>)}
      </select>}
      <IsotopeLens formula={formula}/>
    </>}
    {!blocked && overlay && <Suspense fallback={<span>…</span>}>
      {overlay==='bench'?<Bench open onClose={()=>setOverlay('')} title={title} steps={steps}/>:
        <Label open onClose={()=>setOverlay('')} initial={{title,concentration:format(solved.at(-1)),summary:steps.join(' · ')}}/>}
    </Suspense>}
  </WorkbenchPanel>;
}
