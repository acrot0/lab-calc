import { useId, useMemo, useRef, useState } from 'react';
import { buildMultichannelGuide, exportOpentronsPythonProtocol, exportOpentronsTransferCsv, generateSerialPlatePlan } from '../../core/plate-studio';
import { SAVE_FAILED, saveFile } from '../../runtime/save-file';
import { errorMessage } from '../errors.mjs';
import { fmtSci } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { FieldControl } from '../primitives/FieldControl';
import BenchMode from './BenchMode.jsx';
import DiagramToolbar from './DiagramToolbar.jsx';

const wellId = (row, col) => String.fromCharCode(65 + row) + (col + 1);
const volume = (n) => fmtSci(n, 8) + ' µL';

function reagentLabel(reagent, t) {
  return reagent.startsWith('stock-dilution-') ? t('plateStudio.preparedStock') : t(`plateStudio.${reagent}`);
}

function PlateGrid({ plate, anchor, cursor, onSelect, svgRef, t }) {
  const titleId = useId();
  const pointer = useRef(null);
  const gridRef = useRef(null);
  const interactive = Boolean(onSelect);
  const start = plate.wells.find((w) => w.id === anchor);
  const end = plate.wells.find((w) => w.id === cursor) ?? start;
  const left = 36, top = 36, pitch = 26;
  const width = left + plate.cols * pitch + 16;
  const height = top + plate.rows * pitch + 16;
  const stop = () => { pointer.current = null; };
  const pickByKey = (event, well) => {
    const delta = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(well.id, event.shiftKey ? anchor : well.id);
    }
    if (!delta) return;
    event.preventDefault();
    const row = Math.max(0, Math.min(plate.rows - 1, well.row + delta[0]));
    const col = Math.max(0, Math.min(plate.cols - 1, well.col + delta[1]));
    const id = wellId(row, col);
    onSelect(id, event.shiftKey ? anchor ?? well.id : id);
    gridRef.current?.querySelector('[data-well="' + id + '"]')?.focus();
  };
  return (
    <div ref={gridRef} className="lc-studio-grid" data-format={plate.format}>
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} role={interactive ? 'group' : 'img'}
        aria-labelledby={titleId} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}>
        <title id={titleId}>{t('plateStudio.gridLabel', { count: plate.format })}</title>
        <path d={`M28 9H${width - 7}V${height - 7}H9V28Z`} fill="var(--surface)" stroke="var(--rule-strong)" />
        {Array.from({ length: plate.cols }, (_, col) => (
          <text key={col} x={left + col * pitch} y="21" className="lc-studio-coordinate">{col + 1}</text>
        ))}
        {Array.from({ length: plate.rows }, (_, row) => (
          <text key={row} x="20" y={top + row * pitch + 4} className="lc-studio-coordinate">{String.fromCharCode(65 + row)}</text>
        ))}
        {plate.wells.map((well) => {
          const selected = Array.isArray(cursor) ? cursor.includes(well.id) : start && end
            && well.row >= Math.min(start.row, end.row) && well.row <= Math.max(start.row, end.row)
            && well.col >= Math.min(start.col, end.col) && well.col <= Math.max(start.col, end.col);
          const label = well.id + ' · ' + t(`plateStudio.${well.role}`) + (well.conc == null ? '' : ' · ' + fmtSci(well.conc, 5) + ' ' + plate.concentrationUnit);
          const marker = well.role === 'sample' ? well.stepIndex + 1 : { blank: 'B', positive: '+', negative: '−' }[well.role];
          return (
            <g key={well.id} className="lc-studio-well" data-well={well.id} data-role={well.role}
              transform={`translate(${left + well.col * pitch} ${top + well.row * pitch})`}
              role={interactive ? 'button' : undefined}
              tabIndex={interactive ? (well.id === (cursor ?? 'A1') ? 0 : -1) : undefined}
              aria-label={interactive ? label : undefined}
              aria-pressed={interactive ? Boolean(selected) : undefined}
              onKeyDown={interactive ? (event) => pickByKey(event, well) : undefined}
              onClick={interactive ? (event) => {
                if (event.nativeEvent.pointerType !== 'mouse' || event.detail === 0) onSelect(well.id, event.shiftKey ? anchor ?? well.id : well.id);
              } : undefined}
              onPointerDown={interactive ? (event) => {
                if (event.pointerType !== 'mouse' || event.button !== 0) return;
                const base = event.shiftKey ? anchor ?? well.id : well.id;
                pointer.current = base;
                onSelect(well.id, base);
              } : undefined}
              onPointerEnter={interactive ? (event) => {
                if (event.buttons === 1 && pointer.current) onSelect(well.id, pointer.current);
              } : undefined}>
              <rect x="-13" y="-13" width="26" height="26" fill="transparent" data-export-ignore="true" />
              <circle r="9.5" className="lc-studio-well-fill" />
              {marker && <text y="3.5" className="lc-studio-coordinate">{marker}</text>}
              {selected && <circle r="11.5" className="lc-studio-well-selection" data-export-ignore="true" />}
            </g>
          );
        })}
      </svg>
    </div>
  );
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

export default function PlateMap({ spec, theme, onPrefill, timerLabel, initialFormat = 96 }) {
  const { t } = useI18n();
  const [format, setFormat] = useState(initialFormat);
  const [unit, setUnit] = useState('mM');
  const [channels, setChannels] = useState(8);
  const [allowPartial, setAllowPartial] = useState(false);
  const [positive, setPositive] = useState('0');
  const [negative, setNegative] = useState('0');
  const [selection, setSelection] = useState({ anchor: 'A1', cursor: 'A1' });
  const [guide, setGuide] = useState(null);
  const [issue, setIssue] = useState(null);
  const svgRef = useRef(null);
  const state = useMemo(() => {
    try {
      return { plate: generateSerialPlatePlan({ ...spec, format, concentrationUnit: unit, positiveWells: Number(positive), negativeWells: Number(negative) }) };
    } catch (error) { return { error }; }
  }, [spec, format, unit, positive, negative]);
  const plate = state.plate;
  const selected = plate?.wells.find((well) => well.id === selection.cursor);
  const stockTransfer = selected?.transfers.find((step) => step.reagent !== 'diluent');
  const invalidManual = plate?.wells.some((well) => !well.manualExact);
  const select = (cursor, anchor) => setSelection({ cursor, anchor });

  async function download(render, filename, mime) {
    setIssue(null);
    try {
      const outcome = await saveFile({ content: render(plate), filename, mime });
      if (outcome === SAVE_FAILED) setIssue(t('history.exportFailed'));
    } catch (error) { setIssue(errorMessage(error, t)); }
  }

  function openGuide() {
    const steps = buildMultichannelGuide(plate, channels, allowPartial);
    setGuide({
      steps, plate,
      labels: steps.map((row) => volume(row.volumeUl) + ' · ' + reagentLabel(row.reagent, t) + ' · ' + row.wells.join(', ')),
    });
  }

  return (
    <div className="lc-studio">
      <div className="lc-form-grid">
        <FieldControl kind="segmented" label={t('plateStudio.format')} value={String(format)}
          onChange={(next) => { setFormat(Number(next)); select('A1', 'A1'); setIssue(null); }} options={[{ value: '96', label: '96' }, { value: '384', label: '384' }]} />
        <FieldControl kind="select" label={t('plateStudio.concentrationUnit')} value={unit} onChange={setUnit}
          options={['M', 'mM', 'µM', 'mg/mL'].map((key) => ({ value: key, label: key }))} />
        <FieldControl kind="number" label={t('plateStudio.positive')} value={positive} onChange={setPositive} min="0" step="1" />
        <FieldControl kind="number" label={t('plateStudio.negative')} value={negative} onChange={setNegative} min="0" step="1" />
      </div>
      {state.error && <p className="lc-result-note" role="alert">{errorMessage(state.error, t)}</p>}
      {plate && <>
        <figure className="lc-studio-figure">
          <PlateGrid plate={plate} t={t} {...selection} onSelect={select} svgRef={svgRef} />
          <figcaption>{t('plateStudio.selectHelp')}</figcaption>
        </figure>
        {selected && <div className="lc-studio-inspector" aria-live="polite">
          <div><strong>{selected.id}</strong> · {t(`plateStudio.${selected.role}`)}{selected.conc != null && ' · ' + fmtSci(selected.conc, 6) + ' ' + unit}</div>
          {selected.transfers.map((step) => (
            <div key={step.reagent}>
              {reagentLabel(step.reagent, t)} · {step.sourceWell} · {volume(step.volumeUl)}
              {step.dial.snappedUl != null ? ' → ' + volume(step.dial.snappedUl) + ' (' + step.dial.pipetteId + ')' : ' · ' + t('plateStudio.noDial')}
            </div>
          ))}
          {!selected.manualExact && <div>{t('plateStudio.manualMismatch')}</div>}
          {selected.manualExact && stockTransfer && selected.diluentUl > 0 && <div>
            {t('plateStudio.dialConcentration')} · {fmtSci(stockTransfer.concentration * stockTransfer.dial.snappedUl / plate.wellVolumeUl, 6)} {unit}
          </div>}
        </div>}
        <details className="lc-studio-sources">
          <summary>{t('plateStudio.sources')} · {volume(plate.totalConsumptionUl)}</summary>
          <ul>{plate.sources.map((source) => <li key={source.reagent}>
            {reagentLabel(source.reagent, t)} · {t(`plateStudio.${source.sourceDeck}`)} {source.sourceWell} · {fmtSci(source.concentration, 6)} {unit} · {volume(source.volumeUl)}
          </li>)}</ul>
        </details>
        <div className="lc-studio-actions">
          <DiagramToolbar svgRef={svgRef} filenameBase={`plate-map-${format}`} theme={theme} />
          <button type="button" className="lc-btn lc-btn--sm" onClick={() => void download(matrixCsv, `plate-map-${format}.csv`, 'text/csv;charset=utf-8')}>
            <Icons.csv size={ICON_SIZE.inline} aria-hidden="true" /> {t('series.plateExportCsv')}
          </button>
          <button type="button" className="lc-btn lc-btn--sm" onClick={() => void download(exportOpentronsTransferCsv, 'transfer_map.csv', 'text/csv;charset=utf-8')}>Opentrons CSV</button>
          <button type="button" className="lc-btn lc-btn--sm" onClick={() => void download(exportOpentronsPythonProtocol, 'lab_calc_plate.py', 'text/x-python;charset=utf-8')}>Opentrons Python</button>
          {onPrefill && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill('timers', { label: timerLabel || t('plateStudio.title') })}>{t('timers.usePlateLabel')}</button>}
          {onPrefill && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill('lab', { mode: 'mix', reactions: plate.steps * plate.replicates })}>{t('bench.mixFromPlate')}</button>}
        </div>
        <div className="lc-studio-actions">
          <FieldControl kind="select" label={t('plateStudio.channels')} value={String(channels)} onChange={(key) => setChannels(Number(key))}
            options={[{ value: '8', label: '8' }, { value: '12', label: '12' }]} />
          <FieldControl kind="toggle" label={t('plateStudio.partialTips')} value={allowPartial} onChange={setAllowPartial} />
          <button type="button" className="lc-btn" disabled={invalidManual} onClick={openGuide}>{t('plateStudio.guide')}</button>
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
            <PlateGrid plate={guide.plate} t={t} cursor={step.wells} />
          </>;
        }} />}
    </div>
  );
}
