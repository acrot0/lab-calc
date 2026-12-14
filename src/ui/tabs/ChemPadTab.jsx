import { lazy, Suspense, useMemo, useRef, useState } from 'react';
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
  ['缓冲液配料','Buffer components','n = 12 * 1.1\nvol = n * 25 mL to mL\nTrisBase = weigh(Tris, 50 mM, vol) to g\nsalt = weigh(NaCl, 150 mM, vol) to g\npKa(Tris, 25 C)'],
  ['批量与余量','Batch allowance','count = 24\nreserve = 0.1\nsample = 10 mL\ntotal = count * sample * (1 + reserve) to mL'],
  ['当量与理论产量','Theoretical yield','amount = 5 mmol\nequiv = 1.2\nreagent = amount * equiv * MW(NaCl) to mg\nyieldMax = amount * MW(AgCl) to mg'],
  ['分装体积','Aliquot planning','portions = 8 * 12\nvolume = 150 uL\nneeded = portions * volume to mL\nbatches = needed / 5 mL'],
  ['梯度标曲','Calibration series','stock = 100 mM\nvol = 25 mL\ndilute(stock -> 1 mM, vol) to uL\ndilute(stock -> 2 mM, vol) to uL\ndilute(stock -> 5 mM, vol) to uL'],
];
const diagnostics={
  cycle:['循环引用，请断开依赖','Break the reference cycle'],
  duplicate:['变量重名','Duplicate name'],
  reserved:['保留名称，请更名','Reserved name'],
  incompatibleUnits:['量纲不匹配，请核对单位','Check dimensions and units'],
  unknownBuffer:['未知缓冲剂','Unknown buffer'],
  diluteUp:['目标浓度超过母液','Target exceeds stock'],
  unknownUnit:['未知单位','Unknown unit'],
  unknownIdentifier:['未定义变量','Unknown variable'],
};
function initial(en,index=0) {
  const item=templates[index];
  return '# '+item[en?1:0]+'\n'+item[2];
}
function titleOf(source) {
  return source.split('\n')[0].replace(/^#\s*/,'').trim().replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'').slice(0,60)||'ChemPad';
}
const valid=s=>typeof s==='string' && s.length<=24000 && s.split('\n').length<=256;

export default function ChemPadTab({restored,onRecord}) {
  const en=useI18n().locale==='en';
  const [source,write]=useState(()=>valid(restored?.source)?restored.source:initial(en));
  const [overlay,setOverlay]=useState(restored?.bench?'bench':'');
  const [notice,setNotice]=useState('');
  const [previous,setPrevious]=useState(null);
  const [formulaChoice,choose]=useState('');
  const picker=useRef(null);
  const setSource=s=>{
    if(!valid(s)) {setNotice(en?'Limit: 256 lines and 24,000 characters.':'最多 256 行、24,000 个字符。'); return;}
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
  const format=row=>row.error ? (diagnostics[row.error]?.[en?1:0]??(en?'Check expression':'请核对表达式'))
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
    setNotice(en?'Sent to ledger.':'已提交到账本。');
  }
  async function exportSheet(type){
    try {
      const {saveNotebook}=await import('../chempad-files.mjs');
      await saveNotebook(type,source,rows,title,format);
    } catch {setNotice(en?'Could not save this sheet.':'文件未保存，请检查存储权限。');}
  }
  async function restore(file) {
    if(!file) return;
    try {
      const {loadNotebook}=await import('../chempad-files.mjs');
      load(await loadNotebook(file));
    } catch {setNotice(en?'Invalid ChemPad file or checksum.':'无法打开，请检查演算本格式和校验值。');}
  }
  return <WorkbenchPanel className="pad">
    <header className="pad-head">
      <h2>ChemPad</h2>
      <select className="control" aria-label={en?'Load template':'载入模板'} value="" onChange={e=>load(initial(en,Number(e.target.value)))}>
        <option value="" disabled>{en?'Templates':'选择模板'}</option>
        {templates.map((item,i)=><option value={i} key={i}>{item[en?1:0]}</option>)}
      </select>
      <button type="button" className="lc-btn lc-btn--ghost" onClick={()=>load('')}>{en?'New':'新建'}</button>
      {previous!==null && <button type="button" className="lc-btn lc-btn--ghost" onClick={()=>load(previous)}>{en?'Previous sheet':'上一页'}</button>}
    </header>
    <div className="pad-caption">
      <span>{en?'Expression':'表达式'}</span><span>{en?'Result':'结果'} · {solved.length}</span>
    </div>
    <ChemPadEditor {...{source,setSource,rows,format,en}}/>
    <div className="pad-tools">
      <button type="button" disabled={!ready} className="lc-btn lc-btn--primary" onClick={save}>{en?'Save to ledger':'记入账本'}</button>
      <button type="button" disabled={blocked} className="lc-btn" onClick={()=>setOverlay('bench')}>{en?'Bench mode':'湿台模式'}</button>
      <button type="button" disabled={blocked} className="lc-btn" onClick={()=>setOverlay('label')}>{en?'Label · PDF / QR':'瓶签 · PDF / QR'}</button>
      <select className="control" aria-label={en?'Export':'导出'} value="" onChange={e=>void exportSheet(e.target.value)}>
        <option disabled value="">{en?'Export':'导出'}</option>
        <option value="md">Markdown</option>
        <option value="csv">CSV</option>
        <option value="pack" disabled={!ready}>.labpack</option>
      </select>
      <input ref={picker} type="file" hidden accept=".json,.labpack" onChange={e=>{void restore(e.target.files[0]);e.target.value='';}}/>
      <button type="button" className="lc-btn lc-btn--ghost" onClick={()=>picker.current.click()}>{en?'Open .labpack':'打开 .labpack'}</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    <ReactionGuard reagents={reagents}/>
    {physical.map((item,i)=><ReactionGuard {...item} key={i} onStock={s=>load(s)}/>)}
    {solved.some(r=>r.name==='balance' && r.result.value<0) && <p role="alert">{en?'Liquid volume exceeds the target.':'液体合计超过目标体积。'}</p>}
    <details className="pad-help">
      <summary>{en?'Syntax and limits':'语法与适用范围'}</summary>
      <p>{en?'Select a line to drag its numbers. Paste multiple lines or press Enter. Drag a result to a compatible field.':'选中一行，横拖下方数字即可微调。可粘贴多行、回车换行，结果可拖入对应单位的输入框。'}</p>
      <code>MW(CuSO4·5H2O) · weigh(NaCl, 50 mM, 1 L) to mg · dilute(1 M -&gt; 10 mM, 20 mL) in uL · pKa(Tris, 4 C)</code>
      <p>{en?'Tris means free base and EDTA means free acid. Check salt form, pH and SDS. The pair screen is partial. Final volume includes dissolved solids. Open notebook packs here.':'Tris 指游离碱，EDTA 指游离酸。请核对盐型、pH 和安全数据表。相容性筛查仅覆盖部分组合。定容时需考虑溶质体积。演算本文件可在此重新打开。'}</p>
    </details>
    {formula && <>
      {formulas.length>1 && <select className="control" aria-label={en?'Isotope formula':'同位素分析对象'} value={formula} onChange={e=>choose(e.target.value)}>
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
