import { useExclusions, RestorePoints } from '../primitives/use-exclusions.jsx';
import { computeKinetics } from '../../runtime/heavy-jobs';
import { useLiveCalculation } from '../use-background-job.mjs';
import { useEffect, useMemo, useState } from 'react';
import { michaelisMentenCurve, batchInitialRates, evalInhibitionRate, chengPrusoff, INHIBITION_MODELS } from '../../core/kinetics';
import { arrayMax, arrayMin } from '../../core/branded';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { saveFile } from '../../runtime/save-file';
import { Icons, ICON_SIZE } from '../icons.jsx';

const DEFAULT_MM_DATA = '0.05, 0.025\n0.10, 0.042\n0.20, 0.064\n0.40, 0.088\n0.80, 0.108\n1.60, 0.121\n3.20, 0.129';
const DEFAULT_BATCH_DATA = 'time, blank_1, blank_2, S_0.1mM, S_0.4mM, S_1.6mM\n0, 0.012, 0.014, 0.015, 0.016, 0.018\n1, 0.013, 0.015, 0.032, 0.058, 0.095\n2, 0.014, 0.016, 0.050, 0.101, 0.171\n3, 0.015, 0.017, 0.068, 0.143, 0.248\n4, 0.016, 0.018, 0.085, 0.184, 0.323';
const INHIBITION_PRESETS = [
  { id: 'competitive', labelKey: 'kinetics.inhPresetCompetitive', text: '[S]\t0\t1\t3\t10\n2\t14.21\t10.35\t6.91\t3.06\n5\t29.78\t23.24\t15.68\t7.56\n10\t48.35\t38.42\t28.12\t14.01\n20\t68.12\t58.95\t44.92\t25.44\n40\t87.84\t78.15\t66.22\t41.45\n80\t100.40\t95.62\t84.48\t62.35' },
  { id: 'mixed', labelKey: 'kinetics.inhPresetMixed', text: '[S]\t0\t1.5\t5\t15\n2\t15.73\t10.81\t6.27\t2.84\n5\t32.31\t23.10\t13.81\t6.45\n10\t50.05\t37.04\t23.15\t11.14\n20\t68.68\t53.28\t34.82\t17.57\n40\t84.69\t67.98\t46.74\t24.60\n80\t95.55\t79.12\t56.19\t30.87' },
];
const INHIBITION_EQUATIONS = {
  competitive: 'v = Vmax·[S] / (Km·(1 + [I]/Ki) + [S])',
  noncompetitive: 'v = (Vmax / (1 + [I]/Ki)) · [S] / (Km + [S])',
  uncompetitive: "v = Vmax·[S] / (Km + [S]·(1 + [I]/Ki'))",
  mixed: 'v = Vmax·[S] / (Km·(1 + [I]/Ki) + [S]·(1 + [I]/(α·Ki)))',
};

function splitTableRow(line) {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  if (line.includes(',') || line.includes(';')) return line.split(/[,;]/).map((c) => c.trim());
  return line.trim().split(/\s+/);
}

function parseMmRows(text) {
  return String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const p = line.split(/[\s,;]+/).filter(Boolean);
    return { s: Number(p[0]), v: Number(p[1]) };
  });
}

function parseBatchTable(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return { times: [], series: [] };
  const cols = lines[0].split(/[\s,;]+/).filter(Boolean).slice(1).map((name) => ({ name, role: /blank|ctrl|control|空白/i.test(name) ? 'blank' : 'sample', values: [] }));
  const times = [];
  for (let r = 1; r < lines.length; r += 1) {
    const cells = lines[r].split(/[\s,;]+/).filter(Boolean);
    times.push(Number(cells[0]));
    cols.forEach((col, c) => col.values.push(Number(cells[c + 1])));
  }
  return { times, series: cols };
}

function parseInhibitionTable(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return { errorKey: 'kinetics.inhTableEmpty', points: [], inhibitorLevels: [] };
  const headerCells = splitTableRow(lines[0]);
  while (headerCells.length > 1 && headerCells[headerCells.length - 1] === '') headerCells.pop();
  const inhRaw = headerCells.slice(1);
  if (inhRaw.length < 2) return { errorKey: 'kinetics.inhHeaderError', points: [], inhibitorLevels: [] };
  const inhibitorCols = [];
  for (let c = 0; c < inhRaw.length; c += 1) {
    const val = Number(inhRaw[c]);
    if (inhRaw[c] === '' || !Number.isFinite(val) || val < 0) return { errorKey: 'kinetics.inhHeaderError', points: [], inhibitorLevels: [] };
    inhibitorCols.push(val);
  }
  const points = [];
  for (let r = 1; r < lines.length; r += 1) {
    const cells = splitTableRow(lines[r]);
    if (cells.every((c) => c === '')) continue;
    const sRaw = cells[0] ?? '', sVal = Number(sRaw);
    if (sRaw === '' || !Number.isFinite(sVal) || sVal < 0) return { errorKey: 'kinetics.inhRowError', errorParams: { row: r + 1 }, points: [], inhibitorLevels: [] };
    for (let c = 0; c < inhibitorCols.length; c += 1) {
      const cell = (cells[c + 1] ?? '').trim();
      if (cell === '' || /^(na|null|—|-)$/i.test(cell)) continue;
      const vVal = Number(cell);
      if (!Number.isFinite(vVal) || vVal < 0) return { errorKey: 'kinetics.inhCellError', errorParams: { row: r + 1, col: c + 2 }, points: [], inhibitorLevels: [] };
      points.push({ s: sVal, i: inhibitorCols[c], v: vVal });
    }
  }
  return { errorKey: null, points, inhibitorLevels: inhibitorCols };
}

function buildMmPlotSpec(pts, fit, t, excluded) {
  const maxS = Math.max(pts.length ? arrayMax(pts.map((p) => p.s)) : 0, fit.km * 2.2) * 1.08;
  const curve = michaelisMentenCurve({ vmax: fit.vmax, km: fit.km, maxS });
  return {
    title: t('uiV3.kineticsMmTitle'),
    xLabel: '[S]', xUnit: 'mM', yLabel: 'v₀',
    series: [
      { id: 'mm-curve', label: `Vmax=${fmtSci(fit.vmax, 3)}, Km=${fmtSci(fit.km, 3)}`, kind: 'line', color: OKABE_ITO_PALETTE[0], data: curve.map((p) => ({ x: p.s, y: p.v })) },
      { id: 'mm-pts', label: t('uiV3.kineticsObserved'), kind: 'scatter', color: OKABE_ITO_PALETTE[1], data: pts.map((p,i) => ({ x: p.s, y: p.v, excluded:excluded.includes(i) })) },
    ],
    referenceLines: [
      { axis: 'x', value: fit.km, label: `Km = ${fmtSci(fit.km, 3)}` },
      { axis: 'y', value: fit.vmax, label: `Vmax = ${fmtSci(fit.vmax, 3)}` },
      { axis: 'y', value: fit.vmax / 2, label: '½ Vmax' },
    ],
  };
}

function buildInhibitionPlotSpec(res, modelName, plotView, t) {
  const modelData = res.models[modelName];
  if (!modelData) return null;
  const series = [];
  if (plotView === 'lb') {
    const validPts = res.points.filter((p) => p.s > 0 && p.v > 0);
    const invSs = validPts.map((p) => 1 / p.s);
    const maxInvS = invSs.length > 0 ? arrayMax(invSs) : 1;
    const km = Math.max(modelData.params.km, 1e-12), alpha = modelData.params.alpha ?? 1;
    const negAnchor = modelName === 'mixed' ? Math.min(-1 / km, -1 / (alpha * km)) : -1 / km;
    const xMin = Math.max(-maxInvS * 0.9, Math.min(-maxInvS * 0.25, negAnchor * 1.25)), xMax = maxInvS * 1.1;
    res.inhibitorLevels.forEach((inh, idx) => {
      const color = OKABE_ITO_PALETTE[idx % OKABE_ITO_PALETTE.length];
      const app = modelData.apparentByInhibitor[idx];
      if (app && Number.isFinite(app.kmApp) && Number.isFinite(app.vmaxApp) && app.vmaxApp > 0) {
        const slope = app.kmApp / app.vmaxApp, intercept = 1 / app.vmaxApp;
        series.push({ id: `lb-l-${idx}`, label: `[I]=${fmt(inh, 3)}`, kind: 'line', color, data: [{ x: xMin, y: slope * xMin + intercept }, { x: xMax, y: slope * xMax + intercept }] });
      }
      const pts = validPts.filter((p) => p.i === inh).map((p) => ({ x: 1 / p.s, y: 1 / p.v }));
      if (pts.length) series.push({ id: `lb-p-${idx}`, label: `[I]=${fmt(inh, 3)} (obs)`, kind: 'scatter', color, data: pts });
    });
    const allY = series.flatMap((s) => s.data.map((p) => p.y)).filter(Number.isFinite);
    return {
      title: `${t(`kinetics.model_${modelName}`)} — Lineweaver–Burk`, xLabel: '1 / [S]', yLabel: '1 / v₀',
      xDomain: [xMin, xMax], yDomain: [allY.length ? Math.min(0, arrayMin(allY)) : 0, (allY.length ? arrayMax(allY) : 1) * 1.08],
      series, referenceLines: [{ axis: 'x', value: 0 }, { axis: 'y', value: 0 }],
    };
  }
  const sMax = Math.max(res.maxS * 1.1, 1e-9);
  res.inhibitorLevels.forEach((inh, idx) => {
    const color = OKABE_ITO_PALETTE[idx % OKABE_ITO_PALETTE.length];
    const lineData = Array.from({ length: 65 }, (_, k) => { const s = (sMax * k) / 64; return { x: s, y: evalInhibitionRate(modelName, s, inh, modelData.params) }; });
    series.push({ id: `inh-l-${idx}`, label: `[I]=${fmt(inh, 3)}`, kind: 'line', color, data: lineData });
    const pts = res.points.filter((p) => p.i === inh).map((p) => ({ x: p.s, y: p.v }));
    if (pts.length) series.push({ id: `inh-p-${idx}`, label: `[I]=${fmt(inh, 3)} (obs)`, kind: 'scatter', color, data: pts });
  });
  return { title: `${t(`kinetics.model_${modelName}`)} — Michaelis–Menten`, xLabel: '[S]', yLabel: 'v₀', xDomain: [0, sMax], series };
}

export default function KineticsTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const exclusions = useExclusions(restored);
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const isInhRestored = restored?.mode === 'inhibition';
  const [mode, setMode] = useState(restored?.mode ?? 'mm');
  const [probeS, setProbeS] = useState(null);
  const [mmText, setMmText] = useState(restored?.mmText ?? DEFAULT_MM_DATA);
  const [enzConc, setEnzConc] = useState(restored?.enzConc ?? '');
  const [batchText, setBatchText] = useState(restored?.batchText ?? DEFAULT_BATCH_DATA);
  const [extCoeff, setExtCoeff] = useState(restored?.extCoeff ?? '18500');
  const [pathLen, setPathLen] = useState(restored?.pathLen ?? '1');
  const [inhText, setInhText] = useState(isInhRestored && restored?.inhText != null ? restored.inhText : INHIBITION_PRESETS[0].text);
  const [selectedModel, setSelectedModel] = useState(isInhRestored && restored?.selectedModel ? restored.selectedModel : null);
  const [plotView, setPlotView] = useState('mm');
  const [cp, setCp] = useState({ ic50: '10', substrate: '15', km: '15', mode: 'competitive', alpha: '3' });
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  useEffect(() => { setSelectedModel(null); }, [inhText]);

  const kineticRequest = useMemo(() => {
    if (mode === 'mm') {
      try {
        const pts = exclusions.active(parseMmRows(mmText));
        return { payload: { mode, data: pts, enzymeConcM: enzConc === '' ? null : n(enzConc) } };
      } catch (error) { return { err: errorMessage(error, t) }; }
    }
    if (mode === 'inhibition') {
      const parsed = parseInhibitionTable(inhText);
      if (parsed.errorKey) return { err: t(parsed.errorKey, parsed.errorParams) };
      return { payload: { mode, data: parsed.points } };
    }
    return null;
  }, [mode, mmText, enzConc, inhText, t, exclusions.indices]);
  const kineticJob = useLiveCalculation('kinetics', computeKinetics, kineticRequest?.payload);
  const kineticError = kineticRequest?.err ?? (kineticJob.error ? errorMessage(kineticJob.error, t) : null);
  const fitted = kineticJob.value?.mode === mode ? kineticJob.value : null;
  const mmOutcome = useMemo(() => mode === 'mm' ? {
    res: fitted?.fit, pts: fitted?.pts ?? [], err: kineticError,
  } : null, [mode, fitted, kineticError]);
  const inhOutcome = useMemo(() => mode === 'inhibition' ? {
    res: fitted?.fit, err: kineticError,
  } : null, [mode, fitted, kineticError]);

  const batchOutcome = useMemo(() => {
    if (mode !== 'batch') return null;
    try {
      const parsed = parseBatchTable(batchText);
      return { parsed, res: batchInitialRates({ times: parsed.times, series: parsed.series, pathLengthCm: n(pathLen) || 1, extinctionCoeff: Number(extCoeff) > 0 ? Number(extCoeff) : 0 }), err: null };
    } catch (e) { return { parsed: null, res: null, err: errorMessage(e, t) }; }
  }, [mode, batchText, extCoeff, pathLen, t]);

  const cpOutcome = useMemo(() => {
    if (mode !== 'inhibition') return null;
    try { return { out: chengPrusoff({ ic50: n(cp.ic50), substrate: n(cp.substrate), km: n(cp.km), mode: cp.mode, alpha: cp.mode === 'mixed' ? n(cp.alpha) : 1 }), err: null }; }
    catch (e) { return { out: null, err: errorMessage(e, t) }; }
  }, [mode, cp, t]);

  const activeModelName = inhOutcome?.res ? (selectedModel && inhOutcome.res.models[selectedModel] ? selectedModel : inhOutcome.res.bestModel) : null;
  const activeModel = activeModelName ? inhOutcome.res.models[activeModelName] : null;
  const mmSpec = useMemo(() => (mmOutcome?.res ? buildMmPlotSpec(parseMmRows(mmText), mmOutcome.res, t, exclusions.indices) : null), [mmOutcome, mmText, t, exclusions.indices]);
  const inhSpec = useMemo(() => (inhOutcome?.res && activeModelName ? buildInhibitionPlotSpec(inhOutcome.res, activeModelName, plotView, t) : null), [inhOutcome, activeModelName, plotView, t]);
  const batchSpec = useMemo(() => {
    if (!batchOutcome?.parsed?.times?.length || !batchOutcome.res) return null;
    const { times, series } = batchOutcome.parsed;
    return {
      title: t('uiV3.kineticsBatchTitle'),
      xLabel: t('uiV3.kineticsBatchX'), yLabel: t('uiV3.kineticsBatchY'),
      series: series.map((col, idx) => ({ id: `batch-${idx}`, label: col.name, kind: 'line', dashed: col.role === 'blank', data: times.map((tt, i) => ({ x: tt, y: col.values[i] })) })),
    };
  }, [batchOutcome, t]);

  const handleExportSvg = (prefix) => (svgText, preset) => {
    saveFile({ content: svgText, filename: `${prefix}-${preset}.svg`, mime: 'image/svg+xml;charset=utf-8' });
  };

  const saveMmRecord = () => {
    if (!kineticJob.current || !mmOutcome?.res) return;
    saveRecord({ kind: 'kinetics', inputs: { mode: 'mm', mmText, enzConc, ...exclusions.record }, outputs: { vmax: mmOutcome.res.vmax, km: mmOutcome.res.km, r2: mmOutcome.res.r2 }, summary: `Michaelis-Menten: Km = ${fmtSci(mmOutcome.res.km, 4)}, Vmax = ${fmtSci(mmOutcome.res.vmax, 4)}, R² = ${fmt(mmOutcome.res.r2, 4)}` });
  };

  const saveInhRecord = () => {
    if (!kineticJob.current || !inhOutcome?.res || !activeModel || !activeModelName) return;
    saveRecord({
      kind: 'kinetics', inputs: { mode: 'inhibition', inhText, selectedModel: activeModelName },
      outputs: { bestModel: inhOutcome.res.bestModel, selectedModel: activeModelName, vmax: activeModel.params.vmax, km: activeModel.params.km, ki: activeModel.params.ki, alpha: activeModel.params.alpha ?? null, r2: activeModel.r2, aicc: activeModel.aicc, akaikeWeight: activeModel.akaikeWeight },
      summary: `${t(`kinetics.model_${activeModelName}`)}: Ki = ${fmtSci(activeModel.params.ki, 4)}, Km = ${fmtSci(activeModel.params.km, 4)}, Vmax = ${fmtSci(activeModel.params.vmax, 4)} (AICc w = ${fmt(activeModel.akaikeWeight * 100, 1)}%)`,
    });
  };

  const hasOutput = Boolean((mode === 'mm' && (mmOutcome?.res || mmOutcome?.err)) || (mode === 'batch' && (batchOutcome?.res || batchOutcome?.err)) || (mode === 'inhibition' && (inhOutcome?.res || inhOutcome?.err)));

  return (
    <Workbench hasOutput={hasOutput}>
      <WorkbenchForm
        title={t('kinetics.title')} headerAction={<ApparatusArt tab="kinetics" size={36} />}
        actions={mode === 'mm' && mmOutcome?.res ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={saveMmRecord} disabled={!kineticJob.current}>{t('common.save')}</button> : mode === 'inhibition' && activeModel ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={saveInhRecord} disabled={!kineticJob.current}>{t('common.save')}</button> : null}
      >
        <div className="lc-form-grid">
          <FieldControl kind="segmented" label={t('kinetics.title')} value={mode} onChange={setMode} fullWidth options={[{ value: 'mm', label: t('kinetics.modeMm') }, { value: 'batch', label: t('kinetics.modeBatch') }, { value: 'inhibition', label: t('kinetics.modeInhibition') }]} />
          {mode === 'mm' && (
            <>
              <FieldControl kind="textarea" id="mm-textarea" label={t('kinetics.mmInputLabel')} value={mmText} onChange={v=>{setMmText(v); exclusions.reset();setProbeS(null);}} rows={7} fullWidth />
              <RestorePoints exclusions={exclusions} locale={locale}/>
              <FieldControl kind="number" label={t('kinetics.enzymeConcLabel')} value={enzConc} onChange={setEnzConc} placeholder="e.g. 1e-6" fullWidth />
            </>
          )}
          {mode === 'batch' && (
            <>
              <FieldControl kind="textarea" id="batch-textarea" label={t('kinetics.batchInputLabel')} value={batchText} onChange={setBatchText} rows={7} fullWidth />
              <FieldControl kind="number" label={t('kinetics.extCoeff')} value={extCoeff} onChange={setExtCoeff} />
              <FieldControl kind="number" label={t('kinetics.pathLen')} value={pathLen} onChange={setPathLen} />
            </>
          )}
          {mode === 'inhibition' && (
            <>
              <FieldControl kind="chips" label={t('kinetics.inhPresetsLabel')} value={INHIBITION_PRESETS.find((p) => inhText.trim() === p.text)?.id ?? ''} onChange={(id) => { const p = INHIBITION_PRESETS.find((x) => x.id === id); if (p) setInhText(p.text); }} fullWidth options={INHIBITION_PRESETS.map((p) => ({ value: p.id, label: t(p.labelKey) }))} />
              <FieldControl kind="textarea" id="inh-textarea" label={t('kinetics.inhInputLabel')} value={inhText} onChange={setInhText} rows={8} hint={t('kinetics.inhInputHint')} fullWidth />
            </>
          )}
        </div>
        { kineticJob.waiting && <p className="lc-calc-pending" role="status">{t('common.backgroundCalculation')}</p>}
      </WorkbenchForm>

      <WorkbenchOutput>
        {mode === 'mm' && mmOutcome?.err && <div className="lc-banner lc-banner--err msg-err" role="alert">{mmOutcome.err}</div>}
        {mode === 'mm' && mmOutcome?.res && (
          <>
            <ResultCard
              title={t('kinetics.modeMm')} value={fmtSci(mmOutcome.res.km, 4)} raw={mmOutcome.res.km} unit="mM (Km)" onSave={saveMmRecord} locale={locale}
              rows={[
                { label: t('kinetics.km'), value: `${fmtSci(mmOutcome.res.km, 4)} ± ${fmtSci(mmOutcome.res.seKm, 3)}`, unit: 'mM', raw: mmOutcome.res.km },
                { label: t('kinetics.vmax'), value: `${fmtSci(mmOutcome.res.vmax, 4)} ± ${fmtSci(mmOutcome.res.seVmax, 3)}`, raw: mmOutcome.res.vmax },
                { label: 'R² / RMSE', value: `${fmt(mmOutcome.res.r2, 5)} / ${fmtSci(mmOutcome.res.rmse, 3)}`, raw: mmOutcome.res.r2 },
                ...(mmOutcome.res.kcat != null ? [{ label: 'kcat', value: fmtSci(mmOutcome.res.kcat, 4), unit: 's⁻¹', raw: mmOutcome.res.kcat }, { label: 'kcat / Km', value: fmtSci(mmOutcome.res.catalyticEfficiency, 4), unit: 'M⁻¹ s⁻¹', raw: mmOutcome.res.catalyticEfficiency }] : []),
              ]}
            >
              <WorkedSteps label={t('common.worked')} locale={locale} steps={[
                { term: 'Michaelis–Menten', value: 'v₀ = Vmax·[S] / (Km + [S])' },
                { term: 'Levenberg–Marquardt', value: `n = ${mmOutcome.res.n}, Km = ${fmtSci(mmOutcome.res.km, 4)} mM, Vmax = ${fmtSci(mmOutcome.res.vmax, 4)}` },
                ...(mmOutcome.res.kcat != null ? [{ term: 'kcat = Vmax / [E]', value: `${fmtSci(mmOutcome.res.kcat, 4)} s⁻¹`, detail: `kcat/Km = ${fmtSci(mmOutcome.res.catalyticEfficiency, 4)} M⁻¹ s⁻¹` }] : []),
              ]} />
            </ResultCard>
            {mmSpec && probeS!=null && <div className="sp-metric">
              [S] {fmt(probeS,5)} mM · v₀ {fmtSci(mmOutcome.res.vmax*probeS/(mmOutcome.res.km+probeS),5)}
              {' · '}v₀/Vmax {fmt(100*probeS/(mmOutcome.res.km+probeS),4)}%
            </div>}
            {mmSpec && <div className="lc-plot-wrap"><PlotToolbar spec={mmSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} onExportSvg={handleExportSvg('kinetics-mm')} locale={locale} /><SciPlot {...mmSpec}
              pointSeries="mm-pts" excludedIndices={exclusions.indices}
              onTogglePoint={i=>{ const next=exclusions.toggle(i); if(parseMmRows(mmText).length-next.length>=3) exclusions.set(next); }}
              draggableMarker={probeS ?? mmOutcome.res.km} onMarkerDrag={setProbeS} height={270} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}

        {mode === 'batch' && batchOutcome?.err && <div className="lc-banner lc-banner--err msg-err" role="alert">{batchOutcome.err}</div>}
        {mode === 'batch' && batchOutcome?.res && (
          <>
            <ResultCard
              title={t('kinetics.modeBatch')} value={fmtSci(batchOutcome.res.samples[0]?.netSlope ?? 0, 4)} raw={batchOutcome.res.samples[0]?.netSlope ?? 0} unit="/unit" locale={locale}
              rows={[
                { label: t('kinetics.blankSlope'), value: `${fmtSci(batchOutcome.res.blankSlope, 4)} (n=${batchOutcome.res.blankCount})`, raw: batchOutcome.res.blankSlope },
                ...batchOutcome.res.samples.map((s) => ({ label: `${s.name} (R²=${fmt(s.r2, 4)})`, value: s.rateMicromolarPerUnit != null ? `${fmtSci(s.netSlope, 4)} /unit | ${fmt(s.rateMicromolarPerUnit, 3)} µM/unit` : `${fmtSci(s.netSlope, 4)} /unit`, raw: s.netSlope })),
              ]}
            >
              <WorkedSteps label={t('common.worked')} locale={locale} steps={[
                { term: 'dA/dt', value: 'OLS linear slope per series' },
                ...batchOutcome.res.samples.map((s) => ({ term: s.name, value: `${fmtSci(s.rawSlope, 4)} − ${fmtSci(batchOutcome.res.blankSlope, 4)} = ${fmtSci(s.netSlope, 4)} /unit`, detail: s.rateMicromolarPerUnit != null ? `v₀ = ${fmt(s.rateMicromolarPerUnit, 3)} µM/unit` : undefined })),
              ]} />
            </ResultCard>
            {batchSpec && <div className="lc-plot-wrap"><PlotToolbar spec={batchSpec} onExportSvg={handleExportSvg('kinetics-batch')} locale={locale} /><SciPlot {...batchSpec} height={240} /></div>}
          </>
        )}

        {mode === 'inhibition' && inhOutcome?.err && <div className="lc-banner lc-banner--err msg-err" role="alert">{inhOutcome.err}</div>}
        {mode === 'inhibition' && inhOutcome?.res && activeModel && activeModelName && (
          <>
            <ResultCard
              title={t('kinetics.inhResultTitle')} value={fmtSci(activeModel.params.ki, 4)} raw={activeModel.params.ki} unit={activeModelName === 'uncompetitive' ? "Ki'" : 'Ki'} onSave={saveInhRecord} locale={locale}
              note={activeModelName === inhOutcome.res.bestModel ? t('kinetics.inhBestNote', { model: t(`kinetics.model_${activeModelName}`), weight: fmt(activeModel.akaikeWeight * 100, 1) }) : t('kinetics.inhSelectedNote', { model: t(`kinetics.model_${activeModelName}`), best: t(`kinetics.model_${inhOutcome.res.bestModel}`) })}
              rows={[
                { label: t('kinetics.vmax'), value: activeModel.se?.vmax != null ? `${fmtSci(activeModel.params.vmax, 4)} ± ${fmtSci(activeModel.se.vmax, 3)}` : fmtSci(activeModel.params.vmax, 4), raw: activeModel.params.vmax },
                { label: t('kinetics.km'), value: activeModel.se?.km != null ? `${fmtSci(activeModel.params.km, 4)} ± ${fmtSci(activeModel.se.km, 3)}` : fmtSci(activeModel.params.km, 4), raw: activeModel.params.km },
                ...(activeModel.ci95?.ki ? [{ label: t('kinetics.inhKiCi95'), value: `${fmtSci(activeModel.ci95.ki[0], 4)} – ${fmtSci(activeModel.ci95.ki[1], 4)}` }] : []),
                ...(activeModelName === 'mixed' ? [{ label: t('kinetics.inhAlpha'), value: fmt(activeModel.params.alpha, 3), raw: activeModel.params.alpha }, { label: t('kinetics.inhAlphaKi'), value: fmtSci(activeModel.params.alpha * activeModel.params.ki, 4) }] : []),
                { label: 'R² / AICc', value: `${fmt(activeModel.r2, 5)} / ${fmt(activeModel.aicc, 2)} (Δ${fmt(activeModel.deltaAicc ?? 0, 2)})`, raw: activeModel.r2 },
                { label: t('kinetics.inhColWeight'), value: `${fmt(activeModel.akaikeWeight * 100, 1)}%` },
              ]}
            >
              <WorkedSteps label={t('common.worked')} locale={locale} steps={[
                { term: t('kinetics.inhWorkedEquation', { model: t(`kinetics.model_${activeModelName}`) }), value: INHIBITION_EQUATIONS[activeModelName] },
                { term: t('kinetics.inhWorkedGlobalFit'), value: t('kinetics.inhWorkedGlobalFitVal', { n: inhOutcome.res.n, levels: inhOutcome.res.inhibitorLevels.length, dof: activeModel.dof, r2: fmt(activeModel.r2, 5), rmse: fmtSci(activeModel.rmse, 3) }) },
                { term: t('kinetics.inhWorkedAicc'), value: t('kinetics.inhWorkedAiccVal', { best: t(`kinetics.model_${inhOutcome.res.bestModel}`), aicc: fmt(activeModel.aicc, 2), delta: fmt(activeModel.deltaAicc ?? 0, 2), weight: fmt(activeModel.akaikeWeight * 100, 1) }) },
              ]} />
            </ResultCard>

            <div className="lc-workbench-panel">
              <div className="hint" style={{ marginBottom: 'var(--s2)' }}>{t('kinetics.inhComparisonTitle')} — {t('kinetics.inhComparisonHint')}</div>
              <div style={{ overflowX: 'auto' }}>
                <table className="series-table">
                  <thead><tr><th scope="col">{t('kinetics.inhColModel')}</th><th scope="col">{t('kinetics.vmax')}</th><th scope="col">{t('kinetics.km')}</th><th scope="col">{t('kinetics.inhColKi')}</th><th scope="col">{t('kinetics.inhColAlpha')}</th><th scope="col">R²</th><th scope="col">ΔAICc</th><th scope="col">{t('kinetics.inhColWeight')}</th></tr></thead>
                  <tbody>
                    {inhOutcome.res.ranking.map((entry) => {
                      const m = inhOutcome.res.models[entry.model], isBest = entry.model === inhOutcome.res.bestModel, isSel = entry.model === activeModelName;
                      return (
                        <tr key={entry.model} onClick={() => setSelectedModel(entry.model)} style={{ cursor: 'pointer', background: isSel ? 'var(--accent-soft)' : undefined }}>
                          <td><button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" aria-pressed={isSel} onClick={(e) => { e.stopPropagation(); setSelectedModel(entry.model); }}>{isBest && <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />} {t(`kinetics.model_${entry.model}`)}</button></td>
                          <td className="num">{fmtSci(m.params.vmax, 4)}</td><td className="num">{fmtSci(m.params.km, 4)}</td>
                          <td className="num">{fmtSci(m.params.ki, 4)}{entry.model === 'uncompetitive' ? " (Ki')" : ''}</td>
                          <td className="num">{entry.model === 'mixed' ? fmt(m.params.alpha, 3) : '—'}</td>
                          <td className="num">{fmt(m.r2, 5)}</td><td className="num">{fmt(m.deltaAicc ?? 0, 2)}</td><td className="num">{`${fmt(m.akaikeWeight * 100, 1)}%`}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {inhSpec && (
              <div className="lc-plot-wrap">
                <FieldControl kind="segmented" label={t('kinetics.inhPlotSwitchLabel')} value={plotView} onChange={setPlotView} options={[{ value: 'mm', label: t('kinetics.inhPlotMm') }, { value: 'lb', label: t('kinetics.inhPlotLb') }]} />
                <PlotToolbar spec={inhSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} onExportSvg={handleExportSvg(`kinetics-inh-${activeModelName}-${plotView}`)} locale={locale} />
                <SciPlot {...inhSpec} height={280} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} />
              </div>
            )}

            <div className="lc-workbench-panel">
              <div className="lc-workbench-header">
                <div><h3 className="lc-workbench-title">{t('kinetics.cpTitle')}</h3><p className="lc-workbench-subtitle">{t('kinetics.cpSubtitle')}</p></div>
                <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setCp((s) => ({ ...s, km: String(Number(activeModel.params.km.toPrecision(6))), mode: activeModelName, alpha: activeModelName === 'mixed' && Number.isFinite(activeModel.params.alpha) ? String(Number(activeModel.params.alpha.toPrecision(5))) : s.alpha }))}>{t('kinetics.cpFillFromFit')}</button>
              </div>
              <div className="lc-form-grid">
                <FieldControl kind="number" label={t('kinetics.cpIc50')} value={cp.ic50} onChange={(v) => setCp((s) => ({ ...s, ic50: v }))} min="0" />
                <FieldControl kind="number" label={t('kinetics.cpSubstrate')} value={cp.substrate} onChange={(v) => setCp((s) => ({ ...s, substrate: v }))} min="0" />
                <FieldControl kind="number" label={t('kinetics.cpKm')} value={cp.km} onChange={(v) => setCp((s) => ({ ...s, km: v }))} min="0" />
                <FieldControl kind="select" id="cp-mode-select" label={t('kinetics.cpMode')} value={cp.mode} onChange={(v) => setCp((s) => ({ ...s, mode: v }))} options={INHIBITION_MODELS.map((m) => ({ value: m, label: t(`kinetics.model_${m}`) }))} />
                {cp.mode === 'mixed' && <FieldControl kind="number" label={t('kinetics.cpAlpha')} value={cp.alpha} onChange={(v) => setCp((s) => ({ ...s, alpha: v }))} min="0" fullWidth />}
              </div>
              {cpOutcome?.err && <div className="lc-banner lc-banner--err msg-err" role="alert">{cpOutcome.err}</div>}
              {cpOutcome?.out && <ResultCard title={t('kinetics.cpKiResult')} value={fmtSci(cpOutcome.out.ki, 4)} raw={cpOutcome.out.ki} unit="Ki" rows={[...(cpOutcome.out.kiPrime != null ? [{ label: t('kinetics.cpKiPrimeResult'), value: fmtSci(cpOutcome.out.kiPrime, 4), raw: cpOutcome.out.kiPrime }] : []), { label: t('kinetics.cpSubstrateRatio'), value: fmt(cpOutcome.out.sOverKm, 3), raw: cpOutcome.out.sOverKm }]} locale={locale} />}
            </div>
          </>
        )}
        {!hasOutput && <div className="lc-empty"><ApparatusArt tab="kinetics" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
