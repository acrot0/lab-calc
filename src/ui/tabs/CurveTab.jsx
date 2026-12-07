import React, { useEffect, useMemo, useState } from 'react';
import { titrationCurve, findEquivalencePoint, equivalenceVolumes, locateEquivalencePoint, speciationCurve, speciate, speciationSweep, EQUILIBRIUM_PRESETS } from '../../core/equilibrium';
import { productUncertainty, glasswareUncertainty } from '../../core/uncertainty';
import { WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const ACID_TYPES = ['weakAcid', 'strongAcid', 'polyprotic'];
const ACTIVITY_MODELS = [
  { value: 'ideal', zh: '理想溶液 (γ = 1)', en: 'Ideal (γ = 1)' },
  { value: 'davies', zh: 'Davies 活度模型', en: 'Davies Activity' },
  { value: 'edebye', zh: '扩展 Debye–Hückel', en: 'Extended Debye–Hückel' },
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

function buildTitrationSpec(out, locale) {
  if (!out?.points?.length) return null;
  return {
    title: locale === 'zh' ? '酸碱滴定曲线 (pH vs V)' : 'Acid–Base Titration Curve',
    xLabel: locale === 'zh' ? '滴定剂体积 V' : 'Titrant Volume V', xUnit: 'mL', yLabel: 'pH', yDomain: [0, 14],
    series: [{ id: 'ph', label: 'pH(V)', kind: 'line', color: OKABE_ITO_PALETTE[0], data: out.points.map((p) => ({ x: p.volumeMl, y: p.ph })) }],
    referenceLines: [...(out.eqVolumes ?? []).map((v, i) => ({ axis: 'x', value: v, label: `Veq${out.eqVolumes.length > 1 ? i + 1 : ''} = ${fmt(v, 2)} mL` })), { axis: 'y', value: 7, label: 'pH 7' }],
  };
}

function buildAcidSpeciationSpec(acidType, pka, pkaList, locale) {
  if (acidType === 'strongAcid') return null;
  try {
    const spec = acidType === 'polyprotic' ? { pKas: parsePkaList(pkaList) } : { pKa: n(pka) };
    if (acidType === 'polyprotic' && !spec.pKas) return null;
    const curve = speciationCurve(spec);
    if (!curve?.points?.length || !curve.labels?.length) return null;
    return {
      title: locale === 'zh' ? '酸碱物种分布分数 α(pH)' : 'Acid–Base Speciation Fractions α(pH)',
      xLabel: 'pH', yLabel: locale === 'zh' ? '分布分数 α' : 'Fraction α', xDomain: [0, 14], yDomain: [0, 1.05],
      series: curve.labels.map((lbl, idx) => ({ id: `alpha-${idx}`, label: lbl, kind: 'line', color: OKABE_ITO_PALETTE[idx % OKABE_ITO_PALETTE.length], data: curve.points.map((pt) => ({ x: pt.ph, y: pt.fractions[idx] ?? 0 })) })),
    };
  } catch { return null; }
}

function buildMeasuredSpecs(rows, located, locale) {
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
      title: locale === 'zh' ? '实测滴定曲线与化学计量点' : 'Measured Titration & Equivalence Point',
      xLabel: 'V', xUnit: 'mL', yLabel: 'pH',
      series: [
        { id: 'obs-l', label: 'pH', kind: 'line', color: OKABE_ITO_PALETTE[0], data: sorted.map((r) => ({ x: r.volumeMl, y: r.ph })) },
        { id: 'obs-p', label: locale === 'zh' ? '测点' : 'Samples', kind: 'scatter', color: OKABE_ITO_PALETTE[1], data: sorted.map((r) => ({ x: r.volumeMl, y: r.ph })) },
      ],
      referenceLines: [{ axis: 'x', value: located.volumeMl, label: `Veq = ${fmt(located.volumeMl, 2)} mL` }],
    },
    derivSpec: deriv.length > 1 ? {
      title: locale === 'zh' ? '一阶微商曲线 ΔpH / ΔV' : 'First Derivative ΔpH / ΔV',
      xLabel: 'V', xUnit: 'mL', yLabel: 'ΔpH / ΔV',
      series: [{ id: 'dpdv', label: 'ΔpH/ΔV', kind: 'line', color: OKABE_ITO_PALETTE[2], data: deriv }],
      referenceLines: [{ axis: 'x', value: located.volumeMl, label: `Veq = ${fmt(located.volumeMl, 2)} mL` }],
    } : null,
  };
}

export default function CurveTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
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
  const [located, setLocated] = useState(null);
  const [err, setErr] = useState(null);
  const [uncOpen, setUncOpen] = useState(false);
  const [buretteMl, setBuretteMl] = useState('50');
  const [titrantRelPct, setTitrantRelPct] = useState('0.1');
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  useEffect(() => { setOut(null); setErr(null); }, [acidType, pka, pkaList, conc, volume, titrant]);
  useEffect(() => { setLocated(null); setErr(null); }, [rowsText]);

  const activePreset = useMemo(() => EQUILIBRIUM_PRESETS.find((p) => p.id === presetId) ?? EQUILIBRIUM_PRESETS[0], [presetId]);

  const eqOutcome = useMemo(() => {
    if (mode !== 'speciation') return null;
    try {
      const phVal = n(eqPh), tempVal = n(eqTempC);
      const baseSpec = { ...activePreset.spec, activityModel, temperatureC: Number.isFinite(tempVal) ? tempVal : 25 };
      return { point: speciate({ ...baseSpec, ph: phVal }), sweep: speciationSweep(baseSpec, SWEEP_PH_GRID), err: null };
    } catch (e) { return { point: null, sweep: null, err: errorMessage(e, t) }; }
  }, [mode, activePreset, eqPh, activityModel, eqTempC, t]);

  const eqPlotSpec = useMemo(() => {
    if (!eqOutcome?.sweep?.length) return null;
    const speciesIds = eqOutcome.sweep[0].species.filter((sp) => sp.id !== 'H' && sp.id !== 'OH').slice(0, 7);
    const phVal = n(eqPh);
    return {
      title: `${locale === 'zh' ? activePreset.label.zh : activePreset.label.en} (${activityModel})`,
      xLabel: 'pH', yLabel: 'log₁₀[Species]', yUnit: 'mol/L', xDomain: [1, 13], yDomain: [-12, 0.5],
      series: speciesIds.map((sp, idx) => ({
        id: sp.id, label: sp.label || sp.id, kind: 'line', color: OKABE_ITO_PALETTE[idx % OKABE_ITO_PALETTE.length],
        data: eqOutcome.sweep.map((res) => { const found = res.species.find((s) => s.id === sp.id); return { x: res.ph, y: found ? Math.max(-12, found.logC) : -12 }; }),
      })),
      referenceLines: Number.isFinite(phVal) ? [{ axis: 'x', value: phVal, label: `pH = ${fmt(phVal, 2)}` }] : [],
    };
  }, [eqOutcome, activePreset, activityModel, eqPh, locale]);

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

  function runModel() {
    try {
      const base = { conc: n(conc), volumeMl: n(volume), titrantConc: n(titrant) };
      const spec = acidType === 'strongAcid' ? { ...base, strongAcid: true }
        : acidType === 'polyprotic' ? (() => { const pKas = parsePkaList(pkaList); if (!pKas) throw new Error('pkaListInvalid'); return { ...base, pKas }; })()
        : { ...base, pKa: n(pka) };
      const eqVolumes = equivalenceVolumes(spec), first = findEquivalencePoint(spec), points = titrationCurve({ ...spec, points: 200 });
      setOut({ points, eqVolumes, first }); setErr(null);
      const inputs = acidType === 'polyprotic' ? { acidType, pKas: parsePkaList(pkaList), ...base } : { acidType, pKa: acidType === 'strongAcid' ? null : n(pka), ...base };
      saveRecord({ kind: 'titrationCurve', inputs, outputs: { equivalenceMl: first.volumeMl, equivalencePh: first.ph }, summary: recordSummary({ kind: 'titrationCurve', inputs, outputs: { equivalenceMl: first.volumeMl, equivalencePh: first.ph } }, t) });
    } catch (e) { setErr(e.message === 'pkaListInvalid' ? t('curve.pkaListHint') : errorMessage(e, t)); setOut(null); }
  }

  function runMeasured() {
    try {
      const rows = parseRows(rowsText), r = locateEquivalencePoint(rows, { initialVolumeMl: 0 });
      setLocated({ ...r, rows }); setErr(null);
      const inputs = { mode: 'measured', rowsText, initialVolumeMl: 0 };
      const outputs = { volumeMl: r.volumeMl, method: r.method, granR2: r.gran?.r2 ?? null };
      saveRecord({ kind: 'titrationCurve', inputs, outputs, summary: recordSummary({ kind: 'titrationCurve', inputs, outputs }, t) });
    } catch (e) { setErr(errorMessage(e, t)); setLocated(null); }
  }

  const titrationSpec = useMemo(() => buildTitrationSpec(out, locale), [out, locale]);
  const acidAlphaSpec = useMemo(() => (out ? buildAcidSpeciationSpec(acidType, pka, pkaList, locale) : null), [out, acidType, pka, pkaList, locale]);
  const measuredSpecs = useMemo(() => (located ? buildMeasuredSpecs(located.rows, located, locale) : null), [located, locale]);
  const activeErr = mode === 'speciation' ? eqOutcome?.err : err;
  const hasOutput = Boolean((mode === 'model' && out) || (mode === 'measured' && located) || (mode === 'speciation' && eqOutcome?.point) || activeErr);

  return (
    <div className="lc-workbench" data-has-output={hasOutput ? 'true' : 'false'}>
      <WorkbenchForm
        title={t('tabs.curve')} headerAction={<ApparatusArt tab="curve" size={36} />}
        actions={
          mode === 'model' ? (<><button type="button" className="lc-btn lc-btn--primary primary" onClick={runModel}>{t('curve.run')}</button>{out && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>}</>)
          : mode === 'measured' ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={runMeasured}>{t('curve.locate')}</button>
          : eqOutcome?.point ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={() => saveRecord({ kind: 'titrationCurve', inputs: { mode: 'speciation', presetId, eqPh: n(eqPh), activityModel, temperatureC: n(eqTempC) }, outputs: { ionicStrength: eqOutcome.point.ionicStrength, activityModel }, summary: `${locale === 'zh' ? activePreset.label.zh : activePreset.label.en} @ pH ${fmt(n(eqPh), 2)} (${activityModel}, I=${fmtSci(eqOutcome.point.ionicStrength, 3)} M)` })}>{t('common.save')}</button> : null
        }
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="curve-mode" label={t('curve.mode')} value={mode} onChange={(v) => { setMode(v); setErr(null); }} fullWidth options={[
            { value: 'model', label: t('curve.mode_model') },
            { value: 'measured', label: t('curve.mode_measured') },
            { value: 'speciation', label: locale === 'zh' ? '多平衡物种分布与活度耦合 (Davies / Debye–Hückel)' : 'Multi-Equilibrium Speciation & Activity Coupling' },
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
          {mode === 'measured' && <FieldControl kind="textarea" id="titration-rows" label={t('curve.rows')} value={rowsText} onChange={setRowsText} rows={8} hint={t('curve.rowsHint')} fullWidth />}
          {mode === 'speciation' && (
            <>
              <FieldControl kind="select" id="eq-preset" label={locale === 'zh' ? '体系预设' : 'Equilibrium System'} value={presetId} onChange={(id) => { setPresetId(id); const found = EQUILIBRIUM_PRESETS.find((p) => p.id === id); if (found) setEqPh(String(found.spec.ph)); }} hint={locale === 'zh' ? activePreset.question.zh : activePreset.question.en} fullWidth options={EQUILIBRIUM_PRESETS.map((p) => ({ value: p.id, label: locale === 'zh' ? p.label.zh : p.label.en }))} />
              <FieldControl kind="segmented" label={locale === 'zh' ? '离子活度耦合模型' : 'Activity Coefficient Model'} value={activityModel} onChange={setActivityModel} hint={locale === 'zh' ? '实时耦合 Davies (I ≤ 0.5 M) 或扩展 Debye–Hückel (I ≤ 0.1 M) 活度系数' : 'Couples Davies (I ≤ 0.5 M) or Extended Debye–Hückel (I ≤ 0.1 M) activity coefficients'} fullWidth options={ACTIVITY_MODELS.map((m) => ({ value: m.value, label: locale === 'zh' ? m.zh : m.en }))} />
              <FieldControl kind="number" label="pH" value={eqPh} onChange={setEqPh} min="0" max="14" />
              <FieldControl kind="number" label={locale === 'zh' ? '温度 (°C)' : 'Temperature (°C)'} value={eqTempC} onChange={setEqTempC} />
            </>
          )}
        </div>
      </WorkbenchForm>

      <WorkbenchOutput>
        {activeErr && <div className="lc-banner lc-banner--err msg-err" role="alert">{activeErr}</div>}
        {mode === 'model' && out && (
          <>
            <ResultCard
              title={t('curve.equivalenceVolume')} value={fmt(out.first.volumeMl, 3)} raw={out.first.volumeMl} unit={t('curve.equivalenceUnit')}
              uncertainty={uncOpen && budget ? fmtMeasured(budget.volume.value, budget.volume.unc, { unit: ' mL' }).text : undefined}
              note={t('curve.equivalenceNote', { ph: fmt(out.first.ph, 3) })} warning={t('curve.warning')}
              rows={[
                { label: t('curve.equivalenceVolume'), value: fmt(out.first.volumeMl, 3), unit: 'mL', raw: out.first.volumeMl },
                { label: t('curve.equivalencePh'), value: fmt(out.first.ph, 3), raw: out.first.ph },
                ...(out.eqVolumes.length > 1 ? [{ label: t('curve.allEquivalence'), value: `${out.eqVolumes.map((v) => fmt(v, 1)).join(' / ')} mL` }] : [{ label: t('curve.halfEquivalence'), value: t('curve.halfEquivalenceValue', { pka: acidType === 'polyprotic' ? (parsePkaList(pkaList) ?? [])[0] : fmt(n(pka), 2) }) }]),
              ]}
              onSave={runModel} onToggleUncertainty={() => setUncOpen((v) => !v)} uncertaintyOpen={uncOpen} locale={locale}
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
            {titrationSpec && <div className="lc-plot-wrap"><PlotToolbar spec={titrationSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...titrationSpec} height={270} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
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
              ]}
              onSave={runMeasured} locale={locale}
            >
              <WorkedSteps label={t('common.worked')} locale={locale} steps={[
                { term: t('curve.byDerivativeTerm'), value: t('curve.worked_Derivative', { n: located.rows.length, volume: fmt(located.derivative.sampledVolumeMl, 3), slope: fmtSci(located.derivative.maxSlope, 4), refined: fmt(located.derivative.volumeMl, 3) }) },
                ...(located.gran.side ? [{ term: t('curve.byGranTerm'), value: t('curve.worked_Gran', { side: t(`curve.side_${located.gran.side}`), r2: fmt(located.gran.r2, 5), volume: fmt(located.gran.volumeMl, 3) }) }] : []),
                { term: t('curve.chosenTerm'), value: t('curve.worked_Chosen', { method: t(`curve.method_${located.method}`), reason: located.method === 'gran' ? t('curve.reasonGran') : t('curve.reasonDerivative') }) },
              ]} />
            </ResultCard>
            {measuredSpecs?.curveSpec && <div className="lc-plot-wrap"><PlotToolbar spec={measuredSpecs.curveSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...measuredSpecs.curveSpec} height={260} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
            {measuredSpecs?.derivSpec && <div className="lc-plot-wrap"><PlotToolbar spec={measuredSpecs.derivSpec} locale={locale} /><SciPlot {...measuredSpecs.derivSpec} height={200} /></div>}
          </>
        )}

        {mode === 'speciation' && eqOutcome?.point && (
          <>
            <ResultCard
              title={locale === 'zh' ? `${activePreset.label.zh} · 离子强度 I` : `${activePreset.label.en} · Ionic Strength I`}
              value={fmtSci(eqOutcome.point.ionicStrength, 4)} raw={eqOutcome.point.ionicStrength} unit="mol/L"
              note={`${activePreset.source} · ${eqOutcome.point.activityModel} @ ${fmt(eqOutcome.point.temperatureC, 1)} °C (${eqOutcome.point.iterations} iter)`}
              warning={!eqOutcome.point.withinActivityRange ? (locale === 'zh' ? `当前离子强度 I = ${fmtSci(eqOutcome.point.ionicStrength, 3)} M 超出 ${eqOutcome.point.activityModel} 推荐适用范围` : `Ionic strength I = ${fmtSci(eqOutcome.point.ionicStrength, 3)} M exceeds ${eqOutcome.point.activityModel} validity range`) : null}
              rows={[
                ...eqOutcome.point.species.filter((s) => s.id !== 'H' && s.id !== 'OH').slice(0, 6).map((s) => ({ label: s.label || s.id, value: `${fmtSci(s.conc, 4)} (logC ${fmt(s.logC, 2)})`, unit: 'mol/L', raw: s.conc })),
                ...eqOutcome.point.solids.map((sol) => ({ label: `${sol.id} (s)`, value: sol.present ? `${locale === 'zh' ? '沉淀析出' : 'Precipitated'} ${fmtSci(sol.precipitated, 4)} mol/L (SI=${fmt(sol.saturationIndex, 2)})` : `${locale === 'zh' ? '全部溶解' : 'Dissolved'} (SI=${fmt(sol.saturationIndex, 2)})` })),
              ]}
              locale={locale}
            />
            {eqPlotSpec && <div className="lc-plot-wrap"><PlotToolbar spec={eqPlotSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...eqPlotSpec} height={290} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}
        {!hasOutput && <div className="lc-empty"><ApparatusArt tab="curve" size={56} /></div>}
      </WorkbenchOutput>
    </div>
  );
}
