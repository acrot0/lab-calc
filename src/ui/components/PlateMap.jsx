import words from '../locales/instruments/PlateMap.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildMultichannelGuide, exportOpentronsPythonProtocol, exportOpentronsTransferCsv } from '../../core/plate-studio';
import { exportPlateDocument } from '../../core/plate-document';
import { SAVE_FAILED, saveFile } from '../../runtime/save-file';
import { errorMessage } from '../errors.mjs';
import { fmtSci } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { FieldControl } from '../primitives/FieldControl';
import BenchMode from './BenchMode.jsx';
import DiagramToolbar from './DiagramToolbar.jsx';
import { usePlateEditor } from './plate/usePlateEditor';
import PlateGrid, { roleLabel } from './plate/PlateGrid.jsx';
import { PlateSettings, PlateActions } from './plate/PlateTools.jsx';

const volume = (n) => fmtSci(n, 8) + ' µL';

function reagentLabel(reagent, t) {
  if (['A','B','DMSO'].includes(reagent)) return reagent;
  if (reagent==='water') return 'H₂O';
  return reagent.startsWith('stock-dilution-') ? t('plateStudio.preparedStock') : t(`plateStudio.${reagent}`);
}

function matrixCsv(plate) {
  const header = ['Row', ...Array.from({ length: plate.cols }, (_, i) => i + 1)].join(',');
  const rows = Array.from({ length: plate.rows }, (_, row) => {
    const cells = plate.wells.slice(row * plate.cols, (row + 1) * plate.cols)
      .map((well) => well.role === 'blank' ? 'BLANK' : well.conc ?? '');
    return [String.fromCharCode(65 + row), ...cells].join(',');
  });
  return [header, ...rows].join('\r\n') + '\r\n';
}


export default function PlateMap({ spec, theme, onPrefill, onRestoreSpec, timerLabel, initialFormat = 96 }) {
  const {t,locale}=useI18n();
  const zh=locale==='zh';
  const model=usePlateEditor(spec,initialFormat,onRestoreSpec);
  const {editor,plate,doc,edit,undo,issue,setIssue,supplies}=model;
  const {selection,channels,partial,format,unit,mode}=editor;
  const [guide,setGuide]=useState(null);
  const [play,setPlay]=useState(-1);
  const svgRef=useRef(null);
  const area=useRef(null);
  const selected=plate?.wells.find(w=>w.id===selection.cursor);
  const stockTransfer=selected?.transfers.find(s=>s.reagent!=='diluent' && s.reagent!=='water');
  const invalidManual=plate?.wells.some(w=>!w.manualExact);
  const sequence=useMemo(()=>plate && !invalidManual ? buildMultichannelGuide(plate,channels,partial) : [],[plate,channels,partial,invalidManual]);
  const preview=sequence[play];
  useEffect(()=>setPlay(-1),[sequence]);
  useEffect(()=>{
    if (!preview) return;
    const timer=setTimeout(()=>setPlay(i=>i+1<sequence.length?i+1:-1),1100);
    return ()=>clearTimeout(timer);
  },[preview,sequence]);
  const load=file=>file&&model.load(file,words.chooseACompletePlateDesignCSVOrJSONFile[zh ? 0 : 1]);
  const full=supplies?.sources.some(row=>row.over);
  const sums=doc.matrix && doc.matrix.maxPctA+doc.matrix.maxPctB;
  const error=doc.matrix && doc.matrix.dmsoPct<sums ?
    words.dMSOMustCoverTheSumOfBothStockVolumeFractions[zh ? 0 : 1]
    : errorMessage(model.error,t);

  async function download(render, filename, mime) {
    setIssue(null);
    try {
      const outcome = await saveFile({ content: render(plate), filename, mime });
      if (outcome === SAVE_FAILED) setIssue(t('history.exportFailed'));
    } catch (error) { setIssue(errorMessage(error, t)); }
  }


  function openGuide() {
    setPlay(-1);
    setGuide({steps:sequence, plate,
      labels:sequence.map(row=>volume(row.volumeUl)+' · '+reagentLabel(row.reagent,t)+' · '+row.wells.join(', '))});
  }
  return (
    <div ref={area} className="lc-studio" data-plate-mode={mode}
      onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();}}
      onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();load(e.dataTransfer.files[0]);}}}
      onKeyDown={e=>{
        if (!(e.ctrlKey||e.metaKey) || e.key.toLowerCase()!=='z' || e.target.closest('input,textarea,select')) return;
        e.preventDefault(); e.stopPropagation(); undo(e.shiftKey);
      }}>
      <PlateSettings model={model} onLoad={load} />
      {editor.rack && <p className="lc-result-note">{words.importedPipettes[zh ? 0 : 1]} · {editor.rack.join(', ')}{' '}
        <button type="button" className="link-btn" onClick={()=>edit({rack:null})}>{words.useLocalRack[zh ? 0 : 1]}</button></p>}
      {error && <p className="lc-banner lc-banner--err" role="alert">{error}</p>}
      {plate && <>
        <PlateActions model={model} />
        <figure className="lc-studio-figure" onPointerDown={e=>{if(e.target.closest('svg')) area.current.querySelector('.lc-studio-grid svg')?.focus({preventScroll:true});}}>
          <PlateGrid plate={plate} model={model} theme={theme} svgRef={svgRef} highlight={preview?.wells} />
          <figcaption>{preview ? (play+1)+' / '+sequence.length+' · '+reagentLabel(preview.reagent,t)+' · '+volume(preview.volumeUl)+' · '+preview.wells.join(', ')
            : editor.tool==='box'? t('plateStudio.selectHelp') : words.paintWellsByDraggingOrClickACoordinateToFillARowOr[zh ? 0 : 1]}</figcaption>
        </figure>
        {selected && <div className="lc-studio-inspector" aria-live="polite">
          <div><strong>{selected.id}</strong> · {roleLabel(selected.role,t,zh)}{selected.conc != null && ' · ' + (doc.matrix?'A ':'')+fmtSci(selected.conc, 6) + ' ' + unit}
            {doc.matrix && selected.conc!=null && ' · B '+fmtSci(selected.concB,6)+' '+unit+' · DMSO '+fmtSci(selected.dmsoPct,4)+'%'}</div>
          {selected.transfers.map((step) => (
            <div key={step.reagent}>
              {reagentLabel(step.reagent, t)} · {step.sourceWell} · {volume(step.volumeUl)}
              {step.dial.snappedUl != null ? ' → ' + volume(step.dial.snappedUl) + ' (' + step.dial.pipetteId + ')' : ' · ' + t('plateStudio.noDial')}
            </div>
          ))}
          {!selected.manualExact && <div>{t('plateStudio.manualMismatch')}</div>}
          {!doc.matrix && selected.manualExact && stockTransfer && selected.diluentUl > 0 && <div>
            {t('plateStudio.dialConcentration')} · {fmtSci(stockTransfer.concentration * stockTransfer.dial.snappedUl / plate.wellVolumeUl, 6)} {unit}
          </div>}
        </div>}

        <div className="lc-plate-budget">
          <strong>{words.samples[zh ? 0 : 1]} · {supplies.samples}/{format}</strong>
          <span>{words.maxDialError[zh ? 0 : 1]} · {fmtSci(supplies.maxError,4)}%</span>
          {supplies.unavailable>0 && <span>{words.outOfRange[zh ? 0 : 1]} · {supplies.unavailable}</span>}
          {supplies.tips.map(row=><span key={row.pipette}>{row.pipette} · {row.count} {words.tips[zh ? 0 : 1]} / {row.boxes} {words.boxesLeft[zh ? 0 : 1]} {row.left}</span>)}
        </div>
        {full && <p className="lc-banner lc-banner--warn">{words.sourceCapacityExceededIncludingReserveAndDeadVolum[zh ? 0 : 1]}</p>}
        <details className="lc-studio-sources">
          <summary>{t('plateStudio.sources')} · {volume(supplies.sources.reduce((n,row)=>n+row.loadUl,0))}</summary>
          <ul>{supplies.sources.map(source=><li key={source.reagent}>
            {reagentLabel(source.reagent,t)} · {t(`plateStudio.${source.sourceDeck}`)} {source.sourceWell} · {fmtSci(source.concentration,6)} {unit} · {volume(source.loadUl)}
          </li>)}</ul>
        </details>
        <div className="lc-studio-actions">
          {['csv','json'].map(kind=><button key={kind} type="button" className="lc-btn lc-btn--sm"
            onClick={()=>void download(()=>exportPlateDocument(doc,kind),'plate-design-'+format+'.'+kind,kind==='csv'?'text/csv;charset=utf-8':'application/json')}>
            {words.design[zh ? 0 : 1]} {kind.toUpperCase()}</button>)}
          <button type="button" disabled={full} className="lc-btn lc-btn--sm" onClick={()=>void download(plan=>exportOpentronsPythonProtocol(plan,'Flex'),'lab_calc_flex.py','text/x-python;charset=utf-8')}>Flex Python</button>
          <DiagramToolbar svgRef={svgRef} filenameBase={`plate-map-${format}`} theme={theme} />
          <button type="button" className="lc-btn lc-btn--sm" onClick={() => void download(matrixCsv, `plate-map-${format}.csv`, 'text/csv;charset=utf-8')}>
            <Icons.csv size={ICON_SIZE.inline} aria-hidden="true" /> {t('series.plateExportCsv')}
          </button>
          <button type="button" className="lc-btn lc-btn--sm" onClick={() => void download(exportOpentronsTransferCsv, 'transfer_map.csv', 'text/csv;charset=utf-8')}>Opentrons CSV</button>
          <button type="button" className="lc-btn lc-btn--sm" disabled={full} onClick={() => void download(exportOpentronsPythonProtocol, 'lab_calc_plate.py', 'text/x-python;charset=utf-8')}>Opentrons Python</button>
          {onPrefill && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill('timers', { label: timerLabel || t('plateStudio.title') })}>{t('timers.usePlateLabel')}</button>}
          {onPrefill && <button type="button" className="lc-btn lc-btn--ghost" disabled={!supplies.samples} onClick={() => onPrefill('lab', { mode: 'mix', reactions: supplies.samples })}>{t('bench.mixFromPlate')}</button>}
        </div>
        <div className="lc-studio-actions">

          <FieldControl kind="select" label={t('plateStudio.channels')} value={String(channels)} onChange={key=>edit({channels:Number(key)})}
            options={[{value:'8',label:'8'},{value:'12',label:'12'}]}/>
          <FieldControl kind="toggle" label={t('plateStudio.partialTips')} value={partial} onChange={partial=>edit({partial})}/>
          <button type="button" className="lc-btn" disabled={!sequence.length} aria-pressed={Boolean(preview)}
            onClick={()=>{setPlay(preview?-1:0);if(!preview)svgRef.current?.scrollIntoView({block:'center'});}}>
            {preview?(words.stop[zh ? 0 : 1]):(words.preview[zh ? 0 : 1])} · {channels}
          </button>
          <button type="button" className="lc-btn" disabled={!sequence.length || full} onClick={openGuide}>{t('plateStudio.guide')}</button>
          {invalidManual && <p className="lc-result-note">{t('plateStudio.manualMismatch')}</p>}
        </div>
      </>}
      {issue && <p className="lc-result-note" role="alert">{issue}</p>}
      {guide && <BenchMode open onClose={() => setGuide(null)} steps={guide.labels} title={t('plateStudio.guide')}
        renderGuide={(index) => {
          const step = guide.steps[index];
          return <>
            <div className="lc-studio-readout">
              <strong>{volume(step.volumeUl)}</strong> · {reagentLabel(step.reagent, t)}
              <div>{t(`plateStudio.${step.sourceDeck}`)} {step.sourceWell} → {step.wells.join(', ')} · {step.mode === 'multi'
                ? t('plateStudio.nozzles', { list: step.nozzles.join(', '), channels }) : t('plateStudio.singleChannel')}</div>
            </div>
            <PlateGrid plate={guide.plate} theme={theme} highlight={step.wells} />
          </>;
        }} />}
    </div>
  );
}
