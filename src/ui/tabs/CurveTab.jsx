import TitrationProbe from '../components/TitrationProbe.jsx';
import { useExclusions, RestorePoints } from '../primitives/use-exclusions.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { locateEquivalencePoint, speciationCurve, speciate, EQUILIBRIUM_PRESETS } from '../../core/equilibrium';
import { productUncertainty, glasswareUncertainty } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { createBackgroundCalculation } from '../../runtime/browser-calculations.mjs';
import { computeTitration, computeEquilibrium } from '../../runtime/curve-jobs';
import { isAbortError } from '../../runtime/calc-protocol';

const ACID_TYPES = ['weakAcid', 'strongAcid', 'polyprotic'];
const ACTIVITY_MODELS = [
  { value: 'ideal', labelKey: 'uiV3.curveActivityIdeal' },
  { value: 'davies', labelKey: 'uiV3.curveActivityDavies' },
  { value: 'edebye', labelKey: 'uiV3.curveActivityEdebye' },
];
const DEFAULT_TITRATION_ROWS = '0, 2.88\n4, 3.71\n8, 4.04\n12, 4.26\n16, 4.43\n20, 4.58\n24, 4.73\n28, 4.87\n32, 5.01\n36, 5.17\n40, 5.36\n44, 5.63\n46, 5.82\n48, 6.14\n50, 9.01\n52, 11.29\n54, 11.58\n58, 11.87\n62, 12.03\n66, 12.14\n70, 12.22';
const SWEEP_PH_GRID = Array.from({ length: 49 }, (_, i) => 1 + i * 0.25);

function parsePkaList(text) {
  const nums = String(text ?? '').split(/[,，\s]+/).filter(Boolean).map(Number);
  return nums.length && nums.every(Number.isFinite) ? nums : null;
}

function parseRows(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const p = line.split(/[\s,;]+/).filter(Boolean);
    return { volumeMl: Number(p[0]), ph: Number(p[1]) };
  });
}

function buildTitrationSpec(out, t) {
  if (!out?.volumes.length) return null;
  return {
    title: t('uiV3.curveTitrationTitle'),
    xLabel: t('uiV3.curveTitrantVol'), xUnit: 'mL', yLabel: 'pH', yDomain: [0, 14],
    series: [{ id: 'ph', label: 'pH(V)', kind: 'line', color: OKABE_ITO_PALETTE[0], data: Array.from(out.volumes, (volume, i) => ({ x: volume, y: out.pH[i] })) }],
    referenceLines: [...(out.eqVolumes ?? []).map((v, i) => ({ axis: 'x', value: v, label: `Veq${out.eqVolumes.length > 1 ? i + 1 : ''} = ${fmt(v, 2)} mL` })), { axis: 'y', value: 7, label: 'pH 7' }],
  };
}

function buildAcidSpeciationSpec(acidType, pka, pkaList, t) {
  if (acidType === 'strongAcid') return null;
  try {
    const spec = acidType === 'polyprotic' ? { pKas: parsePkaList(pkaList) } : { pKa: n(pka) };
    if (acidType === 'polyprotic' && !spec.pKas) return null;
    const curve = speciationCurve(spec);
    if (!curve?.points?.length || !curve.labels?.length) return null;
    return {
      title: t('uiV3.curveAlphaTitle'),
      xLabel: 'pH', yLabel: t('uiV3.curveAlphaY'), xDomain: [0, 14], yDomain: [0, 1.05],
      series: curve.labels.map((lbl, idx) => ({ id: `alpha-${idx}`, label: lbl, kind: 'line', color: OKABE_ITO_PALETTE[idx % OKABE_ITO_PALETTE.length], data: curve.points.map((pt) => ({ x: pt.ph, y: pt.fractions[idx] ?? 0 })) })),
    };
  } catch { return null; }
}

function buildMeasuredSpecs(rows, located, t) {
  if (!rows?.length || !located) return null;
  const sorted = [...rows].filter((r) => Number.isFinite(r.volumeMl) && Number.isFinite(r.ph)).sort((a, b) => a.volumeMl - b.volumeMl);
  if (sorted.length < 2) return null;
  const deriv = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const dv = sorted[i].volumeMl - sorted[i - 1].volumeMl;
    if (dv > 0) deriv.push({ x: (sorted[i].volumeMl + sorted[i - 1].volumeMl) / 2, y: (sorted[i].ph - sorted[i - 1].ph) / dv });
  }
  return {
    curveSpec: {
      title: t('uiV3.curveMeasuredTitle'),
      xLabel: 'V', xUnit: 'mL', yLabel: 'pH',
      series: [
        { id: 'obs-l', label: 'pH', kind: 'line', color: OKABE_ITO_PALETTE[0], data: sorted.map((r) => ({ x: r.volumeMl, y: r.ph })) },
        { id: 'obs-p', label: t('uiV3.curveSamples'), kind: 'scatter', color: OKABE_ITO_PALETTE[1], data: located.original.map((r,i) => ({ x: r.volumeMl, y: r.ph, excluded:located.excluded.includes(i) })) },
      ],
      referenceLines: [{ axis: 'x', value: located.volumeMl, label: `Veq = ${fmt(located.volumeMl, 2)} mL` }],
    },
    derivSpec: deriv.length > 1 ? {
      title: t('uiV3.curveDerivTitle'),
      xLabel: 'V', xUnit: 'mL', yLabel: 'ΔpH / ΔV',
      series: [{ id: 'dpdv', label: 'ΔpH/ΔV', kind: 'line', color: OKABE_ITO_PALETTE[2], data: deriv }],
      referenceLines: [{ axis: 'x', value: located.volumeMl, label: `Veq = ${fmt(located.volumeMl, 2)} mL` }],
    } : null,
  };
}

export default function CurveTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const exclusions = useExclusions(restored);
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [mode, setMode] = useState(restored?.mode ?? 'model');
  const [acidType, setAcidType] = useState(restored?.acidType ?? 'weakAcid');
  const [pka, setPka] = useState(restored?.pKa != null ? String(restored.pKa) : '4.76');
  const [pkaList, setPkaList] = useState(restored?.pKas ? restored.pKas.join(', ') : '2.15, 7.20, 12.35');
  const [conc, setConc] = useState(restored?.conc != null ? String(restored.conc) : '0.1');
  const [volume, setVolume] = useState(restored?.volumeMl != null ? String(restored.volumeMl) : '25');
  const [titrant, setTitrant] = useState(restored?.titrantConc != null ? String(restored.titrantConc) : '0.1');
  const [rowsText, setRowsText] = useState(restored?.rowsText ?? DEFAULT_TITRATION_ROWS);
  const [presetId, setPresetId] = useState(restored?.presetId ?? EQUILIBRIUM_PRESETS[3].id);
  const [eqPh, setEqPh] = useState(restored?.eqPh != null ? String(restored.eqPh) : String(EQUILIBRIUM_PRESETS[3].spec.ph));
  const [activityModel, setActivityModel] = useState(restored?.activityModel ?? 'davies');
  const [eqTempC, setEqTempC] = useState(restored?.temperatureC != null ? String(restored.temperatureC) : '25');
  const [out, setOut] = useState(null);
  const [sweepState, setSweepState] = useState(null);
  const [modelPending, setModelPending] = useState(false);
  const jobs = useRef(null);
  const modelRequest = useRef(null);
  const [probeV,setProbeV] = useState(null);
  const [located, setLocated] = useState(null);
  const [err, setErr] = useState(null);
  const [uncOpen, setUncOpen] = useState(false);
  const [buretteMl, setBuretteMl] = useState('50');
  const [titrantRelPct, setTitrantRelPct] = useState('0.1');
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  useEffect(() => {
    const titration = createBackgroundCalculation('titration', computeTitration, 10000);
    const equilibrium = createBackgroundCalculation('equilibrium', computeEquilibrium, 10000);
    jobs.current = { titration, equilibrium };
    return () => { titration.dispose(); equilibrium.dispose(); jobs.current = null; };
  }, []);
  useEffect(() => {
    setModelPending(false);
    return () => modelRequest.current?.abort();
  }, [mode, acidType, pka, pkaList, conc, volume, titrant]);
  useEffect(() => { setOut(null); setErr(null); }, [acidType, pka, pkaList, conc, volume, titrant]);
  useEffect(() => { setLocated(null); setErr(null); }, [rowsText]);

  const activePreset = useMemo(() => EQUILIBRIUM_PRESETS.find((p) => p.id === presetId) ?? EQUILIBRIUM_PRESETS[0], [presetId]);

  const equilibriumSpec = useMemo(() => {
    if (mode !== 'speciation') return null;
    const temp = n(eqTempC);
    return { ...activePreset.spec, activityModel, temperatureC: Number.isFinite(temp) ? temp : 25 };
  }, [mode, activePreset, activityModel, eqTempC]);

  useEffect(() => {
    if (!equilibriumSpec) return undefined;
    const request = new AbortController();
    jobs.current.equilibrium.run({ spec: equilibriumSpec, pHValues: SWEEP_PH_GRID }, request.signal)
      .then(({ sweep }) => {
        if (!request.signal.aborted) setSweepState({ spec: equilibriumSpec, points: sweep });
      })
      .catch((error) => {
        if (!request.signal.aborted && !isAbortError(error)) setSweepState({ spec: equilibriumSpec, error });
      });
    return () => request.abort();
  }, [equilibriumSpec]);
  const eqSweep = sweepState?.spec === equilibriumSpec ? sweepState : null;

  const eqOutcome = useMemo(() => {
    if (!equilibriumSpec) return null;
    try {
      const point = speciate({ ...equilibriumSpec, ph: n(eqPh) });
      if (eqSweep?.error) throw eqSweep.error;
      return { point, err: null };
    } catch (error) { return { point: null, err: errorMessage(error, t) }; }
  }, [equilibriumSpec, eqPh, eqSweep, t]);

  const eqPlotSpec = useMemo(() => {
    const sweep = eqSweep?.points;
    if (!eqOutcome?.point || !sweep?.length) return null;
    const speciesIds = sweep[0].species.filter((sp) => sp.id !== 'H' && sp.id !== 'OH').slice(0, 7);
    const phVal = n(eqPh);
    return {
      title: `${locale === 'zh' ? activePreset.label.zh : activePreset.label.en} (${activityModel})`,
      xLabel: 'pH', yLabel: 'log₁₀[Species]', yUnit: 'mol/L', xDomain: [1, 13], yDomain: [-12, 0.5],
      series: speciesIds.map((sp, idx) => ({
        id: sp.id, label: sp.label || sp.id, kind: 'line', color: OKABE_ITO_PALETTE[idx % OKABE_ITO_PALETTE.length],
        data: sweep.map((res) => { const found = res.species.find((s) => s.id === sp.id); return { x: res.ph, y: found ? Math.max(-12, found.logC) : -12 }; }),
      })),
      referenceLines: Number.isFinite(phVal) ? [{ axis: 'x', value: phVal, label: `pH = ${fmt(phVal, 2)}` }] : [],
    };
  }, [eqOutcome, eqSweep, activePreset, activityModel, eqPh, locale]);

  const budget = useMemo(() => {
    if (!out) return null;
    try {
      const burette = glasswareUncertainty({ kind: 'burette', nominalMl: n(buretteMl) });
      const delivered = { value: out.first.volumeMl, unc: burette.unc * Math.SQRT2 };
      const titrantConc = { value: n(titrant), unc: Math.abs(n(titrant)) * (Math.max(0, n(titrantRelPct) || 0) / 100) };
      const combined = productUncertainty([{ value: delivered.value, unc: delivered.unc, power: 1 }, { value: titrantConc.value, unc: titrantConc.unc, power: 1 }]);
      const relative = combined.value === 0 ? 0 : combined.unc / combined.value;
      return { delivered, titrant: titrantConc, volume: { value: out.first.volumeMl, unc: relative * out.first.volumeMl }, relative };
    } catch { return null; }
  }, [out, buretteMl, titrantRelPct, titrant]);

  async function runModel() {
    modelRequest.current?.abort();
    const request = new AbortController();
    modelRequest.current = request;
    setModelPending(true);
    setOut(null);
    setErr(null);
    try {
      const base = { conc: n(conc), volumeMl: n(volume), titrantConc: n(titrant) };
      const pKas = acidType === 'polyprotic' ? parsePkaList(pkaList) : null;
      if (acidType === 'polyprotic' && !pKas) throw new Error('pkaListInvalid');
      const acid = pKas ? { pKas } : acidType === 'strongAcid' ? { strongAcid: true } : { pKa: n(pka) };
      const result = await jobs.current.titration.run({ ...base, ...acid, points: 200 }, request.signal);
      if (request.signal.aborted) return;
      setProbeV(null); setOut(result);
      const inputs = { acidType, ...base, ...(pKas ? { pKas } : { pKa: acid.pKa ?? null }) };
      const outputs = { equivalenceMl: result.first.volumeMl, equivalencePh: result.first.ph };
      saveRecord({ kind: 'titrationCurve', inputs, outputs, summary: recordSummary({ kind: 'titrationCurve', inputs, outputs }, t) });
    } catch (error) {
      if (!request.signal.aborted && !isAbortError(error)) {
        setErr(error.message === 'pkaListInvalid' ? t('curve.pkaListHint') : errorMessage(error, t));
      }
    } finally {
      if (modelRequest.current === request && !request.signal.aborted) {
        modelRequest.current = null;
        setModelPending(false);
      }
    }
  }

  function runMeasured(next=exclusions.indices, save=false) {
    try {
      const original = parseRows(rowsText);
      const rows = original.filter((_,i)=>!next.includes(i)), r = locateEquivalencePoint(rows, { initialVolumeMl: 0 });
      exclusions.set(next);
      setLocated({ ...r, rows, original, excluded:next }); setErr(null);
      if(!save) return;
      const inputs = { mode: 'measured', rowsText, initialVolumeMl: 0, ...(next.length?{excludedIndices:next}:{}) };
      const outputs = { volumeMl: r.volumeMl, method: r.method, granR2: r.gran?.r2 ?? null };
      saveRecord({ kind: 'titrationCurve', inputs, outputs, summary: recordSummary({ kind: 'titrationCurve', inputs, outputs }, t) });
    } catch (e) { setErr(errorMessage(e, t)); if(save)setLocated(null); }
  }

  const titrationSpec = useMemo(() => buildTitrationSpec(out, t), [out, t]);
  const acidAlphaSpec = useMemo(() => (out ? buildAcidSpeciationSpec(acidType, pka, pkaList, t) : null), [out, acidType, pka, pkaList, t]);
  const measuredSpecs = useMemo(() => (located ? buildMeasuredSpecs(located.rows, located, t) : null), [located, t]);
  const activeErr = mode === 'speciation' ? eqOutcome?.err : err;
  const pending = mode === 'model' ? modelPending : Boolean(equilibriumSpec && !eqSweep && !activeErr);
  const hasOutput = Boolean((mode === 'model' && out) || (mode === 'measured' && located) || (mode === 'speciation' && eqOutcome?.point) || activeErr);

  return (
    <Workbench hasOutput={hasOutput}>
      <WorkbenchForm
        title={t('tabs.curve')} headerAction={<ApparatusArt tab="curve" size={36} />}
        actions={
          mode === 'model' ? (<><button type="button" className="lc-btn lc-btn--primary primary" onClick={runModel} disabled={modelPending}>{t('curve.run')}</button>{out && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>}</>)
          : mode === 'measured' ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={()=>runMeasured(exclusions.indices,true)}>{t('curve.locate')}</button>
          : eqOutcome?.point ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={() => saveRecord({ kind: 'titrationCurve', inputs: { mode: 'speciation', presetId, eqPh: n(eqPh), activityModel, temperatureC: n(eqTempC) }, outputs: { ionicStrength: eqOutcome.point.ionicStrength, activityModel }, summary: `${locale === 'zh' ? activePreset.label.zh : activePreset.label.en} @ pH ${fmt(n(eqPh), 2)} (${activityModel}, I=${fmtSci(eqOutcome.point.ionicStrength, 3)} M)` })}>{t('common.saveResult')}</button> : null
        }
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="curve-mode" label={t('curve.mode')} value={mode} onChange={(v) => { setMode(v); setErr(null); }} fullWidth options={[
            { value: 'model', label: t('curve.mode_model') },
            { value: 'measured', label: t('curve.mode_measured') },
            { value: 'speciation', label: t('uiV3.curveModeSpeciation') },
          ]} />
          {mode === 'model' && (
            <>
              <FieldControl kind="select" id="acid-type" label={t('curve.acidType')} value={acidType} onChange={setAcidType} fullWidth options={ACID_TYPES.map((k) => ({ value: k, label: t(`curve.${k}`) }))} />
              {acidType === 'weakAcid' && <FieldControl kind="number" label={t('curve.pka')} value={pka} onChange={setPka} hint={t('curve.pkaHint')} fullWidth />}
              {acidType === 'polyprotic' && <FieldControl kind="text" id="pka-list" label={t('curve.pkaList')} value={pkaList} onChange={setPkaList} placeholder={t('curve.pkaListHint')} hint={t('curve.pkaListHint')} fullWidth />}
              <FieldControl kind="number" label={t('curve.acidConc')} value={conc} onChange={setConc} min="0" />
              <FieldControl kind="number" label={t('curve.acidVolume')} value={volume} onChange={setVolume} min="0" />
              <FieldControl kind="number" label={t('curve.titrantConc')} value={titrant} onChange={setTitrant} min="0" hint={t('curve.titrantHint')} fullWidth />
            </>
          )}
          {mode === 'measured' && <FieldControl kind="textarea" id="titration-rows" label={t('curve.rows')} value={rowsText} onChange={v=>{exclusions.reset();setRowsText(v);}} rows={8} hint={t('curve.rowsHint')} fullWidth />}
          {mode === 'speciation' && (
            <>
              <FieldControl kind="select" id="eq-preset" label={t('uiV3.curvePreset')} value={presetId} onChange={(id) => { setPresetId(id); const found = EQUILIBRIUM_PRESETS.find((p) => p.id === id); if (found) setEqPh(String(found.spec.ph)); }} hint={locale === 'zh' ? activePreset.question.zh : activePreset.question.en} fullWidth options={EQUILIBRIUM_PRESETS.map((p) => ({ value: p.id, label: locale === 'zh' ? p.label.zh : p.label.en }))} />
              <FieldControl kind="segmented" label={t('uiV3.curveActivityModel')} value={activityModel} onChange={setActivityModel} hint={t('uiV3.curveActivityHint')} fullWidth options={ACTIVITY_MODELS.map((m) => ({ value: m.value, label: t(m.labelKey) }))} />
              <FieldControl kind="number" label="pH" value={eqPh} onChange={setEqPh} min="0" max="14" />
              <FieldControl kind="number" label={t('uiV3.curveTempC')} value={eqTempC} onChange={setEqTempC} />
            </>
          )}
        </div>
        {mode==='measured' && <RestorePoints exclusions={exclusions} locale={locale} onReset={()=>runMeasured([])}/>}
      </WorkbenchForm>

      <WorkbenchOutput>
        {pending && <span role="status">{t('curve.computing')}</span>}
        {activeErr && <div className="lc-banner lc-banner--err msg-err" role="alert">{activeErr}</div>}
        {mode === 'model' && out && (
          <>
            <ResultCard
              title={t('curve.equivalenceVolume')} value={fmt(out.first.volumeMl, 3)} raw={out.first.volumeMl} unit={t('curve.equivalenceUnit')}
              uncertainty={uncOpen && budget ? fmtMeasured(budget.volume.value, budget.volume.unc, { unit: ' mL' }).uncText : undefined}
              uncertaintyDetail={uncOpen && budget ? `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%` : undefined}
              note={t('curve.equivalenceNote', { ph: fmt(out.first.ph, 3) })} warning={t('curve.warning')}
              rows={[
                { label: t('curve.equivalenceVolume'), value: fmt(out.first.volumeMl, 3), unit: 'mL', raw: out.first.volumeMl },
                { label: t('curve.equivalencePh'), value: fmt(out.first.ph, 3), raw: out.first.ph },
                ...(out.eqVolumes.length > 1 ? [{ label: t('curve.allEquivalence'), value: `${out.eqVolumes.map((v) => fmt(v, 1)).join(' / ')} mL` }] : [{ label: t('curve.halfEquivalence'), value: t('curve.halfEquivalenceValue', { pka: acidType === 'polyprotic' ? (parsePkaList(pkaList) ?? [])[0] : fmt(n(pka), 2) }) }]),
              ]} onToggleUncertainty={() => setUncOpen((v) => !v)} uncertaintyOpen={uncOpen} locale={locale}
            >
              <WorkedSteps label={t('common.worked')} locale={locale} steps={[
                { term: 'n', value: t('common.worked_EquivMoles', { conc: fmtSci(n(conc), 4), volume: fmt(n(volume) / 1000, 4), moles: fmtSci(n(conc) * (n(volume) / 1000), 4) }) },
                { term: 'Veq', value: t('common.worked_EquivVolume', { moles: fmtSci(n(conc) * (n(volume) / 1000), 4), titrant: fmtSci(n(titrant), 4), volume: fmt(out.first.volumeMl, 3) }) },
                { term: 'pH', value: t('common.worked_EquivPh', { ph: fmt(out.first.ph, 3) }) },
              ]} />
            </ResultCard>
            {uncOpen && budget && (
              <UncertaintyBudget
                sources={[{ id: 'burette', label: t('unc.uncBurette'), value: budget.delivered.value, standardUnc: budget.delivered.unc, unit: 'mL', distribution: 'triangular' }, { id: 'titrant', label: t('unc.uncTitrant'), value: budget.titrant.value, standardUnc: budget.titrant.unc, unit: 'mol/L', distribution: 'normal' }]}
                combinedRelative={budget.relative} defaultOpen locale={locale}
                controls={<div className="lc-form-grid"><FieldControl kind="number" label={t('unc.uncBuretteSize')} value={buretteMl} onChange={setBuretteMl} min="0" /><FieldControl kind="number" label={t('unc.uncTitrantRel')} value={titrantRelPct} onChange={setTitrantRelPct} min="0" /></div>}
              />
            )}
            {titrationSpec && <TitrationProbe spec={titrationSpec} initial={restored?.probeMl ?? out.first.volumeMl}
              recipe={{conc:n(conc),volumeMl:n(volume),titrantConc:n(titrant),
                ...(acidType==='polyprotic'?{pKas:parsePkaList(pkaList)}:acidType==='strongAcid'?{strongAcid:true}:{pKa:n(pka)})}}
              zoomed={zoomed} onResetZoom={()=>setResetZoomSignal(s=>s+1)} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal}/>}
            {acidAlphaSpec && <div className="lc-plot-wrap"><PlotToolbar spec={acidAlphaSpec} locale={locale} /><SciPlot {...acidAlphaSpec} height={230} /></div>}
          </>
        )}

        {mode === 'measured' && located && (
          <>
            <ResultCard
              title={t('curve.equivalenceVolume')} value={fmt(located.volumeMl, 2)} raw={located.volumeMl} unit={t('curve.equivalenceUnit')}
              note={t('curve.locatedNote', { method: t(`curve.method_${located.method}`) })} warning={[!located.agree && t('curve.disagreeWarn'), t('curve.measuredWarning')].filter(Boolean).join(' · ')}
              rows={[
                { label: t('curve.byDerivative'), value: fmt(located.derivative.volumeMl, 3), unit: 'mL', raw: located.derivative.volumeMl },
                { label: t('curve.byGran'), value: located.gran.volumeMl != null ? fmt(located.gran.volumeMl, 3) : '—', unit: located.gran.volumeMl != null ? 'mL' : '', raw: located.gran.volumeMl ?? undefined },
                { label: t('curve.agree'), value: located.agree ? t('curve.agreeYes') : t('curve.agreeNo') },
                { label: t('curve.granFit'), value: located.gran.r2 != null ? fmt(located.gran.r2, 5) : '—', raw: located.gran.r2 ?? undefined },
              ]} locale={locale}
            >
              <WorkedSteps label={t('common.worked')} locale={locale} steps={[
                { term: t('curve.byDerivativeTerm'), value: t('curve.worked_Derivative', { n: located.rows.length, volume: fmt(located.derivative.sampledVolumeMl, 3), slope: fmtSci(located.derivative.maxSlope, 4), refined: fmt(located.derivative.volumeMl, 3) }) },
                ...(located.gran.side ? [{ term: t('curve.byGranTerm'), value: t('curve.worked_Gran', { side: t(`curve.side_${located.gran.side}`), r2: fmt(located.gran.r2, 5), volume: fmt(located.gran.volumeMl, 3) }) }] : []),
                { term: t('curve.chosenTerm'), value: t('curve.worked_Chosen', { method: t(`curve.method_${located.method}`), reason: located.method === 'gran' ? t('curve.reasonGran') : t('curve.reasonDerivative') }) },
              ]} />
            </ResultCard>
            {measuredSpecs?.curveSpec && <div className="lc-plot-wrap"><PlotToolbar spec={measuredSpecs.curveSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...measuredSpecs.curveSpec} pointSeries="obs-p" excludedIndices={exclusions.indices}
              onTogglePoint={i=>runMeasured(exclusions.toggle(i))} draggableMarker={probeV ?? located.volumeMl} onMarkerDrag={setProbeV} height={260} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
            {measuredSpecs?.derivSpec && <div className="lc-plot-wrap"><PlotToolbar spec={measuredSpecs.derivSpec} locale={locale} /><SciPlot {...measuredSpecs.derivSpec} height={200} /></div>}
          </>
        )}

        {mode === 'speciation' && eqOutcome?.point && (
          <>
            <ResultCard
              title={t('uiV3.curveIonicTitle', { label: locale === 'zh' ? activePreset.label.zh : activePreset.label.en })}
              value={fmtSci(eqOutcome.point.ionicStrength, 4)} raw={eqOutcome.point.ionicStrength} unit="mol/L"
              note={`${activePreset.source} · ${eqOutcome.point.activityModel} @ ${fmt(eqOutcome.point.temperatureC, 1)} °C (${eqOutcome.point.iterations} iter)`}
              warning={!eqOutcome.point.withinActivityRange ? t('uiV3.curveIonicWarn', { i: fmtSci(eqOutcome.point.ionicStrength, 4), model: eqOutcome.point.activityModel }) : null}
              rows={[
                ...eqOutcome.point.species.filter((s) => s.id !== 'H' && s.id !== 'OH').slice(0, 6).map((s) => {
                  const logText = fmt(s.logC, 2);
                  return { label: s.label || s.id, value: `${fmtSci(s.conc, 4)} (logC ${logText})`, unit: 'mol/L', raw: s.conc };
                }),
                ...eqOutcome.point.solids.map((sol) => ({ label: `${sol.id} (s)`, value: sol.present ? t('uiV3.curvePrecipitated', { amt: fmtSci(sol.precipitated, 4), si: fmt(sol.saturationIndex, 2) }) : t('uiV3.curveDissolved', { si: fmt(sol.saturationIndex, 2) }) })),
              ]}
              locale={locale}
            />
            {eqPlotSpec && <div className="lc-plot-wrap"><PlotToolbar spec={eqPlotSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...eqPlotSpec} draggableMarker={n(eqPh)} onMarkerDrag={x=>setEqPh(x.toFixed(4))} height={290} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}
        {!hasOutput && !pending && <div className="lc-empty"><ApparatusArt tab="curve" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
