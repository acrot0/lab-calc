import { useExclusions, RestorePoints } from '../primitives/use-exclusions.jsx';
import { computeCurveFit } from '../../runtime/heavy-jobs';
import { useBackgroundJob } from '../use-background-job.mjs';
import { isAbortError } from '../../runtime/calc-protocol';
import { useMemo, useState } from 'react';
import {
  beerLambert, standardCurve, predictFromCurve, interpolateFourPL, interpolateFivePL, LINEAR_ABSORBANCE_MAX,
} from '../../core/spectro-calib';
import { arrayMinMax } from '../../core/branded';
import { productUncertainty, spectrophotometerUncertainty, cuvetteUncertainty, SPECTROPHOTOMETER_ACCURACY_A } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';

const WEIGHT_KEY_SUFFIX = { none: 'none', '1/x': '1x', '1/x2': '1x2' };
const LOGISTIC_WEIGHT_SUFFIX = { none: 'none', '1/y': '1y', '1/y2': '1y2' };
const LOGISTIC_PRESETS = [
  { id: 'elisa', labelKey: 'spectro.fourPlPresetElisa', ptsText: '0.5, 0.08\n1.5, 0.16\n5, 0.45\n15, 1.18\n50, 2.02\n150, 2.38\n500, 2.48', reading: '1.10' },
  { id: 'inhibition', labelKey: 'spectro.fourPlPresetInhib', ptsText: '0.001, 98.5\n0.01, 96.2\n0.1, 83.4\n0.5, 48.2\n2, 17.6\n10, 6.8\n100, 4.9', reading: '50' },
  { id: 'asym5pl', labelKey: 'uiV3.spectro5plPreset', ptsText: '0.1, 0.06\n0.5, 0.11\n2, 0.28\n8, 0.85\n20, 2.35\n30, 1.62\n120, 2.18\n500, 2.42', reading: '1.20' },
];

function parsePoints(text) {
  const pts = [];
  for (const line of String(text ?? '').split('\n')) {
    const parts = line.trim().split(/[\s,，\t;]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const x = Number(parts[0]), y = Number(parts[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) pts.push({ x, y });
  }
  return pts;
}

function buildBeerPlotSpec(eps, pathCm, shown, t) {
  const { conc: concVal, absorbance: absVal } = shown;
  if (!Number.isFinite(concVal) || !Number.isFinite(absVal) || !(eps > 0) || !(pathCm > 0)) return null;
  const maxC = Math.max(concVal * 1.6, LINEAR_ABSORBANCE_MAX / (eps * pathCm));
  const curve = Array.from({ length: 41 }, (_, i) => { const c = (maxC * i) / 40; return { x: c, y: eps * pathCm * c }; });
  return {
    title: t('uiV3.spectroBeerTitle'),
    xLabel: t('uiV3.spectroBeerX'), xUnit: 'mol/L',
    yLabel: t('uiV3.spectroBeerY'), yUnit: 'AU',
    series: [
      { id: 'beer-line', label: 'A = εcl', kind: 'line', data: curve },
      { id: 'beer-pt', label: t('uiV3.spectroBeerPoint'), kind: 'scatter', data: [{ x: concVal, y: absVal }] },
    ],
    referenceLines: [
      { axis: 'y', value: LINEAR_ABSORBANCE_MAX, label: `A = ${LINEAR_ABSORBANCE_MAX} AU` },
      { axis: 'x', value: concVal, label: `c = ${fmtSci(concVal, 3)}` },
    ],
  };
}

function buildCurveSpecs(shown, readingVal, t) {
  const { fit, pred, points, allPoints } = shown;
  const { min: xMin, max: xMax } = arrayMinMax(points.map((p) => p.x));
  const span = Math.max(xMax - xMin, 1e-9);
  const lo = Math.min(xMin, pred?.value ?? xMin) - span * 0.05;
  const hi = Math.max(xMax, pred?.value ?? xMax) + span * 0.05;
  return {
    calSpec: {
      title: t('uiV3.spectroCalTitle'),
      xLabel: t('uiV3.spectroCalX'), yLabel: t('uiV3.spectroCalY'),
      annotations: [`y = ${fmt(fit.slope, 4)}x ${fit.intercept < 0 ? '−' : '+'} ${fmt(Math.abs(fit.intercept), 4)}, R² = ${fmt(fit.r2, 5)}`],
      series: [
        { id: 'fit', label: `y = ${fmt(fit.slope, 4)}x + ${fmt(fit.intercept, 4)} (R²=${fmt(fit.r2, 5)})`, kind: 'line', data: [{ x: lo, y: fit.slope * lo + fit.intercept }, { x: hi, y: fit.slope * hi + fit.intercept }] },
        { id: 'std', label: t('uiV3.spectroCalStds'), kind: 'scatter', data: allPoints },
        ...(pred && Number.isFinite(pred.value) && Number.isFinite(readingVal) ? [{ id: 'sample', label: t('uiV3.spectroCalSample'), kind: 'scatter', data: [{ x: pred.value, y: readingVal }] }] : []),
      ],
      referenceLines: pred && Number.isFinite(pred.value) ? [{ axis: 'x', value: pred.value, label: `x = ${fmtSci(pred.value, 4)}` }] : [],
    },
    resSpec: {
      title: t('uiV3.spectroResTitle'),
      xLabel: t('uiV3.spectroCalX'), yLabel: t('uiV3.spectroResY'),
      series: [{ id: 'resid', label: 'e_i', kind: 'scatter', data: points.map((p, i) => ({ x: p.x, y: fit.residuals[i] ?? 0 })) }],
      referenceLines: [{ axis: 'y', value: 0, label: '0' }],
    },
  };
}

function buildLogisticPlotSpec(shown, isFivePl, t) {
  const { fit, pred, points, reading } = shown;
  const halfLabel = fit.direction === 'decreasing' ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
  const outlierSet = new Set(fit.outlierIndices ?? []);
  const inliers = [], outliers = [];
  points.forEach((p, idx) => (outlierSet.has(idx) ? outliers : inliers).push({ x: Math.log10(p.x), y: p.y }));
  const curveData = (fit.curvePoints ?? []).map((p) => ({ x: Math.log10(p.x), y: p.y }));
  const ciLo = (fit.curvePoints ?? []).filter((p) => Number.isFinite(p.yLo)).map((p) => ({ x: Math.log10(p.x), y: p.yLo }));
  const ciHi = (fit.curvePoints ?? []).filter((p) => Number.isFinite(p.yHi)).map((p) => ({ x: Math.log10(p.x), y: p.yHi }));
  return {
    title: isFivePl ? t('uiV3.spectro5plTitle') : t('uiV3.spectro4plTitle'),
    xLabel: 'log₁₀(x)', yLabel: t('uiV3.spectroLogY'),
    annotations: [`R² = ${fmt(fit.r2, 5)}`],
    series: [
      { id: 'curve', label: isFivePl ? '5PL' : '4PL', kind: 'line', color: OKABE_ITO_PALETTE[0], data: curveData },
      ...(ciLo.length > 1 ? [{ id: 'ci-lo', label: '95% CI (lo)', kind: 'line', dashed: true, strokeWidth: 1, color: OKABE_ITO_PALETTE[5], data: ciLo }] : []),
      ...(ciHi.length > 1 ? [{ id: 'ci-hi', label: '95% CI (hi)', kind: 'line', dashed: true, strokeWidth: 1, color: OKABE_ITO_PALETTE[5], data: ciHi }] : []),
      { id: 'inliers', label: t('uiV3.spectroInliers'), kind: 'scatter', color: OKABE_ITO_PALETTE[2], data: inliers },
      ...(outliers.length > 0 ? [{ id: 'outliers', label: t('uiV3.spectroRoutOutliers'), kind: 'scatter', color: OKABE_ITO_PALETTE[1], data: outliers }] : []),
      ...(pred && !pred.outOfAsymptote && Number.isFinite(pred.logValue) && Number.isFinite(reading) ? [{ id: 'sample', label: t('uiV3.spectroSampleInterp'), kind: 'scatter', color: OKABE_ITO_PALETTE[3], data: [{ x: pred.logValue, y: reading }] }] : []),
    ],
    referenceLines: [
      { axis: 'x', value: fit.logEc50, label: `log₁₀(${halfLabel}) = ${fmt(fit.logEc50, 3)}` },
      ...(pred && !pred.outOfAsymptote && Number.isFinite(pred.logValue) ? [{ axis: 'x', value: pred.logValue, label: `Sample = ${fmtSci(pred.value, 3)}` }] : []),
    ],
  };
}

export default function SpectroTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const exclusions = useExclusions(restored);
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const isLogRestored = restored?.mode === 'fourpl' || restored?.mode === 'fivepl';

  const [f, setF] = useState(() => ({
    mode: restored?.mode ?? 'absorbance',
    epsilon: restored?.epsilon != null ? String(restored.epsilon) : '15000',
    conc: restored?.conc != null ? String(restored.conc) : '0.00005',
    path: restored?.pathCm != null ? String(restored.pathCm) : '1',
    absorbance: restored?.absorbance != null ? String(restored.absorbance) : '0.75',
    ptsText: !isLogRestored && restored?.ptsText != null ? restored.ptsText : '0, 0.02\n0.2, 0.11\n0.4, 0.21\n0.6, 0.31\n0.8, 0.41',
    reading: !isLogRestored && restored?.reading != null ? String(restored.reading) : '0.25',
    weight: !isLogRestored && restored?.weight != null ? restored.weight : 'none',
    logPtsText: isLogRestored && restored?.ptsText != null ? restored.ptsText : LOGISTIC_PRESETS[0].ptsText,
    logReading: isLogRestored ? (restored?.reading != null ? String(restored.reading) : '') : LOGISTIC_PRESETS[0].reading,
    logWeight: isLogRestored && restored?.weight != null ? restored.weight : 'none',
    robust: Boolean(restored?.robust),
    pathTolMm: '0.05',
    accuracyA: String(SPECTROPHOTOMETER_ACCURACY_A),
  }));

  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);
  const [uncOpen, setUncOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  const fitJob = useBackgroundJob('curveFit', computeCurveFit);
  const set = (k) => (v) => {
    if(k==='ptsText') exclusions.reset();
    fitJob.cancel();
    setF((s) => ({ ...s, [k]: v }));
    if (k === 'mode' || !['fourpl', 'fivepl'].includes(f.mode)) setOut(null);
    setErr(null);
  };
  const isBeerMode = f.mode === 'absorbance' || f.mode === 'concentration';
  const isLogisticMode = f.mode === 'fourpl' || f.mode === 'fivepl';
  const shown = out && out.mode === f.mode ? out : null;

  function refit(indices, reading, save=false) {
    try {
      const allPoints = parsePoints(f.ptsText).map((p,i)=>({...p,excluded:indices.includes(i)}));
      const points = allPoints.filter(p=>!p.excluded);
      const fit = standardCurve(points,{weight:f.weight});
      const pred = predictFromCurve(fit, n(reading));
      const result = { fit, pred, points };
      exclusions.set(indices);
      setF(prev=>({...prev, reading}));
      setOut({ mode:'curve', ...result, allPoints }); setErr(null);
      if(save) {
        const inputs = { mode:'curve', ptsText:f.ptsText, weight:f.weight, reading:n(reading),
          ...(indices.length?{excludedIndices:indices}:{}) };
        saveRecord({ kind:'spectro', inputs, outputs:result, summary:recordSummary({kind:'spectro',inputs,outputs:result},t) });
      }
    } catch(error) { setErr(errorMessage(error,t)); }
  }

  async function run() {
    try {
      let r, inputs;
      if (f.mode === 'absorbance') {
        inputs = { mode: f.mode, epsilon: n(f.epsilon), conc: n(f.conc), pathCm: n(f.path) };
        r = { ...beerLambert(inputs), conc: inputs.conc };
      } else if (f.mode === 'concentration') {
        inputs = { mode: f.mode, epsilon: n(f.epsilon), absorbance: n(f.absorbance), pathCm: n(f.path) };
        r = { ...beerLambert(inputs), absorbance: inputs.absorbance };
      } else if (isLogisticMode) {
        const pts = parsePoints(f.logPtsText);
        const { fit } = await fitJob.run({
          x: pts.map((point) => point.x), y: pts.map((point) => point.y),
          model: f.mode === 'fivepl' ? '5pl' : '4pl',
          options: { weight: f.logWeight, robust: f.robust },
        });
        const hasReading = String(f.logReading).trim() !== '';
        const readingVal = hasReading ? n(f.logReading) : null;
        const pred = hasReading ? (f.mode === 'fivepl' ? interpolateFivePL(fit, readingVal) : interpolateFourPL(fit, readingVal)) : null;
        inputs = { mode: f.mode, ptsText: f.logPtsText, weight: f.logWeight, robust: f.robust, reading: readingVal };
        r = { fit, pred, points: pts, reading: readingVal };
      } else {
        return refit(exclusions.indices, f.reading, true);
      }
      setOut({ mode: f.mode, ...r }); setErr(null);
      saveRecord({ kind: 'spectro', inputs, outputs: r, summary: recordSummary({ kind: 'spectro', inputs, outputs: r }, t) });
    } catch (e) { if (!isAbortError(e)) { setErr(errorMessage(e, t)); setOut(null); } }
  }

  const budget = useMemo(() => {
    if (!shown || !isBeerMode) return null;
    const pathCm = n(f.path);
    if (!Number.isFinite(pathCm) || pathCm <= 0) return null;
    try {
      const readingAbs = f.mode === 'absorbance' ? shown.absorbance : n(f.absorbance);
      const meter = spectrophotometerUncertainty({ absorbance: readingAbs, accuracyA: n(f.accuracyA) });
      const usesCell = f.mode === 'concentration';
      const cell = usesCell ? cuvetteUncertainty({ pathMm: pathCm * 10, toleranceMm: n(f.pathTolMm) }) : null;
      const combined = productUncertainty(usesCell ? [{ value: readingAbs, unc: meter.unc, power: 1 }, { value: pathCm, unc: cell.unc / 10, power: 1 }] : [{ value: readingAbs, unc: meter.unc, power: 1 }]);
      const relative = f.mode === 'absorbance' ? (readingAbs === 0 ? 0 : meter.unc / readingAbs) : (combined.value === 0 ? 0 : combined.unc / combined.value);
      return { meter, cell, usesCell, relative };
    } catch { return null; }
  }, [shown, isBeerMode, f.mode, f.path, f.absorbance, f.accuracyA, f.pathTolMm]);

  const worked = useMemo(() => {
    if (!shown) return [];
    if (f.mode === 'absorbance') return [
      { term: 'A = ε · c · l', value: t('common.worked_Beer') },
      {
        term: 'A',
        value: t('common.worked_BeerConc', {
          epsilon: fmtSci(n(f.epsilon), 4),
          path: fmt(n(f.path), 4),
          conc: fmtSci(n(f.conc), 4),
          abs: fmt(shown.absorbance ?? 0, 4),
        }),
      },
    ];
    if (f.mode === 'concentration') return [
      {
        term: 'c',
        value: t('common.worked_BeerSolve', {
          abs: fmt(n(f.absorbance), 4),
          epsilon: fmtSci(n(f.epsilon), 4),
          path: fmt(n(f.path), 4),
          conc: fmtSci(shown.conc ?? 0, 4),
        }),
      },
    ];
    if (f.mode === 'curve') return [
      { term: 'y = k·x + b', value: t('common.worked_CurveFit') },
      { term: 'k, b', value: t('common.worked_CurveFitStep', { slope: fmt(shown.fit.slope, 5), intercept: fmt(shown.fit.intercept, 5) }) },
      { term: 'c', value: t('common.worked_CurvePredict', { reading: fmt(n(f.reading), 4), intercept: fmt(shown.fit.intercept, 5), slope: fmt(shown.fit.slope, 5), conc: fmtSci(shown.pred.value, 4) }) },
    ];
    const fit = shown.fit, isFivePl = f.mode === 'fivepl';
    const halfLabel = fit.direction === 'decreasing' ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
    return [
      { term: isFivePl ? '5PL' : t('spectro.fourPlWorkedModel'), value: isFivePl ? 'y = d + (a − d) / (1 + (x / c)^b)^g' : `y = Bottom + (Top − Bottom) / (1 + 10^((log₁₀(${halfLabel}) − log₁₀(x)) · HillSlope))` },
      { term: halfLabel, value: isFivePl ? `${halfLabel} = ${fmtSci(fit.ec50, 4)}, c = ${fmtSci(fit.c, 4)}, b = ${fmt(fit.b, 3)}, g = ${fmt(fit.g, 3)}, a = ${fmtSci(fit.a, 3)}, d = ${fmtSci(fit.d, 3)}` : t('spectro.fourPlWorkedParams', { ec50: fmtSci(fit.ec50, 4), logEc50: fmt(fit.logEc50, 4), hillSlope: fmt(fit.hillSlope, 4), bottom: fmtSci(fit.bottom, 4), top: fmtSci(fit.top, 4) }) },
      { term: 'R² / AICc', value: `R² = ${fmt(fit.r2, 5)}, RMSE = ${fmtSci(fit.rmse, 4)}, AICc = ${Number.isFinite(fit.aicc) ? fmt(fit.aicc, 2) : '—'} (${fit.inlierCount ?? fit.n}/${fit.n})` },
      ...(shown.pred ? [{ term: t('spectro.fourPlWorkedSample'), value: shown.pred.outOfAsymptote ? t('spectro.fourPlWorkedOutOfAsymptote', { reading: fmtSci(shown.reading, 4), bottom: fmtSci(fit.bottom, 4), top: fmtSci(fit.top, 4) }) : t('spectro.fourPlWorkedInterp', { reading: fmtSci(shown.reading, 4), value: fmtSci(shown.pred.value, 4), logValue: fmt(shown.pred.logValue, 4) }) }] : []),
    ];
  }, [shown, f, t]);

  const beerSpec = useMemo(() => (shown && isBeerMode ? buildBeerPlotSpec(n(f.epsilon), n(f.path), shown, t) : null), [shown, isBeerMode, f.epsilon, f.path, t]);
  const curveSpecs = useMemo(() => (shown?.mode === 'curve' ? buildCurveSpecs(shown, n(f.reading), t) : null), [shown, f.reading, t]);
  const logisticSpec = useMemo(() => (shown && isLogisticMode ? buildLogisticPlotSpec(shown, f.mode === 'fivepl', t) : null), [shown, isLogisticMode, f.mode, t]);
  const warnMsg = (w) => (w ? errorMessage({ code: w.code, params: w.params }, t) : null);

  return (
    <Workbench hasOutput={Boolean(shown || err)}>
      <WorkbenchForm
        title={t('tabs.spectro')} headerAction={<ApparatusArt tab="spectro" size={36} />}
        actions={<><button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>{isBeerMode && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>}</>}
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="spectro-mode" label={t('spectro.mode')} value={f.mode} onChange={set('mode')} fullWidth options={[
            { value: 'absorbance', label: t('spectro.mode_absorbance') },
            { value: 'concentration', label: t('spectro.mode_concentration') },
            { value: 'curve', label: t('spectro.mode_curve') },
            { value: 'fourpl', label: t('spectro.mode_fourpl') },
            { value: 'fivepl', label: t('uiV3.spectroMode5pl') },
          ]} />
          {isBeerMode && (
            <>
              <FieldControl kind="number" label={t('spectro.epsilon')} value={f.epsilon} onChange={set('epsilon')} min="0" hint={t('spectro.epsilonHint')} />
              <FieldControl kind="number" label={t('spectro.path')} value={f.path} onChange={set('path')} min="0" hint={t('spectro.pathHint')} />
              {f.mode === 'absorbance'
                ? <FieldControl kind="number" label={t('spectro.conc')} value={f.conc} onChange={set('conc')} min="0" hint={t('spectro.concHint')} fullWidth />
                : <FieldControl kind="number" label={t('spectro.absorbance')} value={f.absorbance} onChange={set('absorbance')} min="0" fullWidth />}
            </>
          )}
          {f.mode === 'curve' && (
            <>
              <FieldControl kind="textarea" id="std-points" label={t('spectro.points')} value={f.ptsText} onChange={set('ptsText')} rows={5} hint={t('spectro.pointsHint')} fullWidth />
              <FieldControl kind="number" label={t('spectro.reading')} value={f.reading} onChange={set('reading')} hint={t('spectro.readingHint')} fullWidth />
              <FieldControl kind="segmented" label={t('spectro.weightLabel')} value={f.weight} onChange={set('weight')} hint={t('spectro.weightHint')} fullWidth options={[{ value: 'none', label: t('spectro.weight_none') }, { value: '1/x', label: t('spectro.weight_1x') }, { value: '1/x2', label: t('spectro.weight_1x2') }]} />
            </>
          )}
          {isLogisticMode && (
            <>
              <FieldControl kind="chips" label={t('spectro.fourPlPresets')} value={LOGISTIC_PRESETS.find((p) => f.logPtsText.trim() === p.ptsText)?.id ?? ''} onChange={(id) => { const p = LOGISTIC_PRESETS.find((x) => x.id === id); if (p) { fitJob.cancel(); setF((s) => ({ ...s, logPtsText: p.ptsText, logReading: p.reading })); setErr(null); } }} fullWidth options={LOGISTIC_PRESETS.map((p) => ({ value: p.id, label: t(p.labelKey) }))} />
              <FieldControl kind="textarea" id="fourpl-points" label={t('spectro.fourPlPoints')} value={f.logPtsText} onChange={set('logPtsText')} rows={6} hint={t('spectro.fourPlPointsHint')} fullWidth />
              <FieldControl kind="number" id="fourpl-reading" label={t('spectro.fourPlReading')} value={f.logReading} onChange={set('logReading')} hint={t('spectro.fourPlReadingHint')} fullWidth />
              <FieldControl kind="segmented" label={t('spectro.weightLabel')} value={f.logWeight} onChange={set('logWeight')} hint={t('spectro.fourPlWeightHint')} fullWidth options={[{ value: 'none', label: t('spectro.weight_none') }, { value: '1/y', label: t('spectro.fourPlWeight_1y') }, { value: '1/y2', label: t('spectro.fourPlWeight_1y2') }]} />
              <FieldControl kind="toggle" label={t('uiV3.spectroRoutToggle')} value={f.robust} onChange={set('robust')} hint={t('uiV3.spectroRoutHint')} fullWidth />
            </>
          )}
        </div>
        { fitJob.waiting && <p className="lc-calc-pending" role="status">{t('common.backgroundCalculation')}</p>}
        {f.mode==='curve' && <RestorePoints locale={locale} exclusions={exclusions} onReset={()=>refit([],f.reading)}/>}
      </WorkbenchForm>

      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {shown && isBeerMode && (
          <>
            <ResultCard
              title={f.mode === 'absorbance' ? t('spectro.absorbance') : t('spectro.conc')}
              value={f.mode === 'absorbance'
                ? fmt(shown.absorbance, 5)
                : fmtSci(shown.conc, 4)}
              raw={f.mode === 'absorbance' ? shown.absorbance : shown.conc} unit={f.mode === 'absorbance' ? 'AU' : 'mol/L'}
              uncertainty={uncOpen && budget ? (f.mode === 'absorbance' ? fmtMeasured(shown.absorbance, budget.meter.unc, { unit: ' AU' }).uncText : fmtMeasured(shown.conc, budget.relative * shown.conc, { unit: ' mol/L' }).uncText) : undefined}
              uncertaintyDetail={uncOpen && budget ? `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%` : undefined}
              note={f.mode === 'absorbance' ? t('spectro.absNote') : t('spectro.concNote')}
              warning={[warnMsg(shown.linearityWarning), t('spectro.warning', { max: LINEAR_ABSORBANCE_MAX })].filter(Boolean).join(' · ')}
              rows={f.mode === 'absorbance'
                ? [{ label: t('spectro.absorbance'), value: fmt(shown.absorbance, 5), unit: 'AU', raw: shown.absorbance }]
                : [
                    { label: t('spectro.conc'), value: fmtSci(shown.conc, 4), unit: 'mol/L', raw: shown.conc },
                    { label: t('spectro.concUm'), value: fmtSci(shown.conc * 1e6, 4), unit: 'µmol/L', raw: shown.conc * 1e6 },
                  ]}
              onSave={run} onToggleUncertainty={() => setUncOpen((v) => !v)} uncertaintyOpen={uncOpen} locale={locale}
            >
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
            {beerSpec && <div className="lc-plot-wrap"><PlotToolbar spec={beerSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...beerSpec} height={240} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}
        {isBeerMode && uncOpen && (
          <UncertaintyBudget
            open={uncOpen} onToggle={() => setUncOpen((v) => !v)}
            sources={budget ? [{ id: 'meter', label: t('unc.uncPhoto'), value: budget.meter.value, standardUnc: budget.meter.unc, unit: 'AU', distribution: 'rectangular' }, ...(budget.cell ? [{ id: 'cell', label: t('unc.uncCuvette'), value: budget.cell.value, standardUnc: budget.cell.unc, unit: 'mm', distribution: 'rectangular' }] : [])] : []}
            combinedRelative={budget?.relative ?? NaN} locale={locale}
            controls={<div className="lc-form-grid">{f.mode === 'concentration' && <FieldControl kind="number" label={t('unc.uncCuvettePathTol')} value={f.pathTolMm} onChange={(v) => setF((s) => ({ ...s, pathTolMm: v }))} min="0" />}<FieldControl kind="number" label={t('unc.uncPhotoAccuracy')} value={f.accuracyA} onChange={(v) => setF((s) => ({ ...s, accuracyA: v }))} min="0" /></div>}
          />
        )}

        {shown?.mode === 'curve' && (
          <>
            <ResultCard
              title={t('spectro.predictedConc')} value={fmtSci(shown.pred.value, 6)} raw={shown.pred.value}
              note={t('spectro.curveNote', { r2: fmt(shown.fit.r2, 5) })}
              warning={[shown.pred.outOfRange && t('spectro.outOfRange', { min: fmt(shown.fit.xMin, 4), max: fmt(shown.fit.xMax, 4) }), shown.fit.r2 < 0.99 && t('spectro.lowR2', { r2: fmt(shown.fit.r2, 5) })].filter(Boolean).join(' · ') || null}
              rows={[
                { label: t('spectro.slope'), value: fmt(shown.fit.slope, 5), raw: shown.fit.slope },
                { label: t('spectro.intercept'), value: fmt(shown.fit.intercept, 5), raw: shown.fit.intercept },
                { label: t('spectro.r2'), value: fmt(shown.fit.r2, 5), raw: shown.fit.r2 },
                ...(shown.fit.n>2 && shown.fit.slope!==0 && f.weight==='none' ? [
                  {label:'LOD ≈ 3.3 sᵧ/|b|',value:fmtSci(3.3*shown.fit.standardError/Math.abs(shown.fit.slope),4)},
                  {label:'LOQ ≈ 10 sᵧ/|b|',value:fmtSci(10*shown.fit.standardError/Math.abs(shown.fit.slope),4)}
                ]:[]),
                { label: t('spectro.range'), value: `${fmt(shown.fit.xMin, 4)} – ${fmt(shown.fit.xMax, 4)}` },
                { label: t('spectro.slopeError'), value: `± ${fmtSci(shown.fit.slopeStdError, 3)}` },
                { label: t('spectro.residError'), value: fmtSci(shown.fit.standardError, 3), raw: shown.fit.standardError },
                { label: t('spectro.weightMethod'), value: t(`spectro.weight_${WEIGHT_KEY_SUFFIX[shown.fit.weight ?? 'none'] ?? 'none'}`) },
              ]}
              onSave={run} locale={locale}
            >
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
            {curveSpecs && (
              <>
                <div className="lc-plot-wrap"><PlotToolbar spec={curveSpecs.calSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...curveSpecs.calSpec}
                  pointSeries="std" excludedIndices={exclusions.indices} onTogglePoint={i=>refit(exclusions.toggle(i),f.reading)}
                  draggableMarker={shown.pred.value} onMarkerDrag={(_,y)=>refit(exclusions.indices,String(Number(y.toPrecision(9))))} height={260} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>
                <div className="lc-plot-wrap"><PlotToolbar spec={curveSpecs.resSpec} locale={locale} /><SciPlot {...curveSpecs.resSpec} height={190} /></div>
              </>
            )}
            {shown.fit.backCalc?.length > 0 && (
              <div className="lc-workbench-panel">
                <div className="hint">{t('spectro.backCalcTitle')}</div>
                <div style={{ overflowX: 'auto' }}>
                  <table className="series-table">
                    <thead><tr><th scope="col">{t('spectro.backCalcNominal')}</th><th scope="col">{t('spectro.backCalcMeasured')}</th><th scope="col">{t('spectro.backCalcConc')}</th><th scope="col">{t('spectro.backCalcRe')}</th></tr></thead>
                    <tbody>
                      {shown.fit.backCalc.map((row, idx) => {
                        const highRe = row.rePct != null && Math.abs(row.rePct) > 15;
                        return (
                          <tr key={idx} style={highRe ? { background: 'var(--warn-soft)', color: 'var(--warn-ink)' } : undefined}>
                            <td className="num">{fmt(row.x, 4)}</td><td className="num">{fmt(row.y, 4)}</td><td className="num">{row.xCalc != null ? fmt(row.xCalc, 4) : '—'}</td>
                            <td className="num">{highRe && <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />} {row.rePct != null ? `${row.rePct >= 0 ? '+' : ''}${fmt(row.rePct, 1)}%` : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {shown && isLogisticMode && (() => {
          const { fit, pred } = shown, isFivePl = f.mode === 'fivepl';
          const halfLabel = fit.direction === 'decreasing' ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
          const logLabel = fit.direction === 'decreasing' ? t('spectro.fourPlLogIc50') : t('spectro.fourPlLogEc50');
          const wSuffix = LOGISTIC_WEIGHT_SUFFIX[fit.weight ?? 'none'] ?? 'none';
          const weightText = wSuffix === 'none' ? t('spectro.weight_none') : t(`spectro.fourPlWeight_${wSuffix}`);
          const outlierCount = fit.outlierIndices?.length ?? 0;
          return (
            <>
              <ResultCard
                title={`${isFivePl ? '5PL ' : '4PL '}${halfLabel}`} value={fmtSci(fit.ec50, 4)} raw={fit.ec50} unit={halfLabel}
                note={`${t('spectro.fourPlNote', { n: fit.n, weight: weightText })}${fit.robust ? t('uiV3.spectroRoutNote', { n: outlierCount }) : ''}`}
                warning={[
                  outlierCount > 0 && t('uiV3.spectroRoutWarn', { n: outlierCount, rows: fit.outlierIndices.map((i) => i + 1).join(', ') }),
                  pred?.outOfAsymptote && t('spectro.fourPlOutOfAsymptote', { reading: fmtSci(shown.reading, 4), bottom: fmtSci(fit.bottom, 3), top: fmtSci(fit.top, 3) }),
                  pred && !pred.outOfAsymptote && pred.outOfRange && t('spectro.fourPlOutOfRange', { min: fmtSci(pred.range[0], 4), max: fmtSci(pred.range[1], 4) }),
                ].filter(Boolean).join(' · ') || null}
                rows={[
                  ...(fit.ci95?.ec50 ? [{ label: t('spectro.fourPlEc50Ci95', { label: halfLabel }), value: `${fmtSci(fit.ci95.ec50[0], 4)} – ${fmtSci(fit.ci95.ec50[1], 4)}` }] : []),
                  { label: logLabel, value: fit.se?.logEc50 != null ? `${fmt(fit.logEc50, 3)} ± ${fmt(fit.se.logEc50, 3)}` : fmt(fit.logEc50, 3), raw: fit.logEc50 },
                  ...(isFivePl
                    ? [{ label: 'c', value: fmtSci(fit.c, 4), raw: fit.c }, { label: 'b', value: fmt(fit.b, 3), raw: fit.b }, { label: t('uiV3.spectroAsymG'), value: fmt(fit.g, 3), raw: fit.g }]
                    : [{ label: t('spectro.fourPlHillSlope'), value: fit.se?.hillSlope != null ? `${fmt(fit.hillSlope, 3)} ± ${fmt(fit.se.hillSlope, 3)}` : fmt(fit.hillSlope, 3), raw: fit.hillSlope }]),
                  { label: t('spectro.fourPlBottom'), value: fmtSci(fit.bottom, 3), raw: fit.bottom },
                  { label: t('spectro.fourPlTop'), value: fmtSci(fit.top, 3), raw: fit.top },
                  { label: t('spectro.r2'), value: fmt(fit.r2, 5), raw: fit.r2 },
                  { label: t('spectro.fourPlRmse'), value: fmtSci(fit.rmse, 3), raw: fit.rmse },
                  { label: 'AICc', value: Number.isFinite(fit.aicc) ? fmt(fit.aicc, 2) : '—', raw: Number.isFinite(fit.aicc) ? fit.aicc : undefined },
                ]}
                onSave={run} locale={locale}
              >
                <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
              </ResultCard>
              {pred && !pred.outOfAsymptote && <ResultCard title={t('spectro.fourPlInterpTitle')} value={fmtSci(pred.value, 4)} raw={pred.value} unit={t('spectro.fourPlInterpUnit')} note={t('spectro.fourPlInterpNote', { reading: fmtSci(shown.reading, 4), logValue: fmt(pred.logValue, 3) })} locale={locale} />}
              {logisticSpec && <div className="lc-plot-wrap"><PlotToolbar spec={logisticSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...logisticSpec} height={280} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
              {fit.backCalc?.length > 0 && (
                <div className="lc-workbench-panel">
                  <div className="hint">{t('spectro.backCalcTitle')}</div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="series-table">
                      <thead><tr><th scope="col">{t('spectro.backCalcNominal')}</th><th scope="col">{t('spectro.backCalcMeasured')}</th><th scope="col">{t('spectro.fourPlBackCalcFitted')}</th><th scope="col">{t('spectro.backCalcConc')}</th><th scope="col">{t('spectro.backCalcRe')}</th></tr></thead>
                      <tbody>
                        {fit.backCalc.map((row, idx) => {
                          const hasRe = row.rePct != null, flagged = Boolean(row.isOutlier), highRe = hasRe && !row.pass15;
                          return (
                            <tr key={idx} style={flagged || highRe ? { background: 'var(--warn-soft)', color: 'var(--warn-ink)' } : undefined}>
                              <td className="num">{fmtSci(row.x, 4)}</td><td className="num">{fmtSci(row.y, 4)}</td><td className="num">{fmtSci(row.yHat, 4)}</td><td className="num">{row.xCalc != null ? fmtSci(row.xCalc, 4) : '—'}</td>
                              <td className="num">{flagged && <strong>[ROUT] </strong>}{hasRe ? `${row.rePct >= 0 ? '+' : ''}${fmt(row.rePct, 1)}% (${row.pass15 ? t('spectro.fourPlRePass') : t('spectro.fourPlReFail')})` : '—'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          );
        })()}
        {!shown && !err && <div className="lc-empty"><ApparatusArt tab="spectro" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
