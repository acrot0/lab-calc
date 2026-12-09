import { useMemo, useState } from 'react';
import { EDTA_FORMATION, conditionalLogK, edtaTitration, gravimetricFactor, gravimetricPercent, recoveryBias, redoxEquivalence, spikeRecovery, detectionLimit, hplcMethodTransfer, resolution, theoreticalPlates } from '../../core/spectro-calib';
import { speciate, EQUILIBRIUM_PRESETS, presetById } from '../../core/equilibrium';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';

const MODES = ['edta', 'redox', 'gravimetric', 'recovery', 'lod', 'chromatography', 'equilibrium', 'hplcTransfer'];
const METALS = Object.keys(EDTA_FORMATION);
const DEFAULT_GRADIENT_ROWS = [{ timeMin: '0', pctB: '5' }, { timeMin: '20', pctB: '95' }, { timeMin: '25', pctB: '95' }];

function parseNumbers(text) {
  const values = [], bad = [];
  for (const p of String(text ?? '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const v = Number(p);
    if (Number.isFinite(v)) values.push(v); else bad.push(p);
  }
  return { values, bad };
}

function buildHplcPlotSpec(origPts, scaledPts, res, t) {
  if (!scaledPts?.length || scaledPts.length < 2) return null;
  return {
    title: t('analytical.hplcDiagramTitle'), xLabel: t('analytical.hplcAxisTime'), yLabel: t('analytical.hplcAxisPctB'), yDomain: [0, 105],
    series: [
      ...(origPts?.length >= 2 ? [{ id: 'orig', label: t('analytical.hplcLegendOriginal', { time: fmt(res.effectiveRunTime1, 1) }), kind: 'line', dashed: true, color: OKABE_ITO_PALETTE[7], data: origPts.map((p) => ({ x: p.timeMin, y: p.pctB })) }] : []),
      { id: 'scaled', label: t('analytical.hplcLegendScaled', { time: fmt(res.effectiveRunTime2, 1) }), kind: 'line', color: OKABE_ITO_PALETTE[0], data: scaledPts.map((p) => ({ x: p.timeMin, y: p.pctB })) },
      { id: 'scaled-pts', label: 'Steps', kind: 'scatter', color: OKABE_ITO_PALETTE[1], data: scaledPts.map((p) => ({ x: p.timeMin, y: p.pctB })) },
    ],
  };
}

export default function AnalyticalTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    mode: restored?.mode === 'gradient' || restored?.mode === 'isocratic' ? 'hplcTransfer' : (restored?.mode ?? 'edta'),
    eqPreset: restored?.eqPreset ?? EQUILIBRIUM_PRESETS[0].id, eqPh: restored?.eqPh ?? '7',
    metal: restored?.metal ?? 'Ca', edtaPh: restored?.edtaPh ?? '10', edtaConc: restored?.edtaConc ?? '0.01', edtaVol: restored?.edtaVol ?? '25', sampleVol: restored?.sampleVol ?? '50',
    e1: restored?.e1 ?? '1.51', n1: restored?.n1 ?? '5', e2: restored?.e2 ?? '0.771', n2: restored?.n2 ?? '1',
    sought: restored?.sought ?? 'Fe', weighed: restored?.weighed ?? 'Fe2O3', soughtCount: restored?.soughtCount ?? '2', sampleMass: restored?.sampleMass ?? '0.5', pptMass: restored?.pptMass ?? '0.25',
    recoveries: restored?.recoveries ?? '98.2, 97.5, 99.1, 98.8, 98.4', unspiked: restored?.unspiked ?? '10.0', spiked: restored?.spiked ?? '14.9', added: restored?.added ?? '5.0',
    blanks: restored?.blanks ?? '0.001, -0.001, 0.002, -0.002, 0, 0.001, -0.001', slope: restored?.slope ?? '0.05', slopeSe: restored?.slopeSe ?? '0.001',
    t1: restored?.t1 ?? '5.0', t2: restored?.t2 ?? '6.2', w1: restored?.w1 ?? '0.5', w2: restored?.w2 ?? '0.6',
    transferMode: restored?.transferMode ?? (restored?.mode === 'isocratic' ? 'isocratic' : 'gradient'),
    L1: restored?.L1 != null ? String(restored.L1) : '250', dc1: restored?.dc1 != null ? String(restored.dc1) : '4.6', dp1: restored?.dp1 != null ? String(restored.dp1) : '5',
    F1: restored?.F1 != null ? String(restored.F1) : '1.0', vinj1: restored?.vinj1 != null ? String(restored.vinj1) : '10', runTime1: restored?.runTime1 != null ? String(restored.runTime1) : '30',
    dwell1: restored?.dwell1 != null ? String(restored.dwell1) : '', L2: restored?.L2 != null ? String(restored.L2) : '50', dc2: restored?.dc2 != null ? String(restored.dc2) : '2.1',
    dp2: restored?.dp2 != null ? String(restored.dp2) : '1.7', F2: restored?.F2 != null ? String(restored.F2) : '', dwell2: restored?.dwell2 != null ? String(restored.dwell2) : '',
  }));
  const [gradientRows, setGradientRows] = useState(() => Array.isArray(restored?.gradientSteps) && restored.gradientSteps.length >= 2 ? restored.gradientSteps.map((s) => ({ timeMin: String(s.timeMin), pctB: String(s.pctB) })) : DEFAULT_GRADIENT_ROWS);
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const parsedRecoveries = useMemo(() => parseNumbers(f.recoveries), [f.recoveries]);
  const parsedBlanks = useMemo(() => parseNumbers(f.blanks), [f.blanks]);

  function compute() {
    const { mode } = f;
    if (mode === 'edta') {
      const cond = conditionalLogK({ metal: f.metal, pH: n(f.edtaPh) });
      const tit = edtaTitration({ titrantConc: n(f.edtaConc), titrantVolumeMl: n(f.edtaVol), sampleVolumeMl: n(f.sampleVol), metal: f.metal });
      return { mode, cond, tit, record: { conditionalLogK: cond.conditionalLogK, sampleConc: tit.sampleConc } };
    }
    if (mode === 'redox') {
      const eq = redoxEquivalence({ halfCell1: { potential: n(f.e1), electrons: Number(f.n1), label: t('analytical.oxidant') }, halfCell2: { potential: n(f.e2), electrons: Number(f.n2), label: t('analytical.reductant') } });
      return { mode, eq, record: { potential: eq.potential } };
    }
    if (mode === 'gravimetric') {
      const fac = gravimetricFactor({ sought: f.sought, weighed: f.weighed, soughtCount: Number(f.soughtCount) });
      const pct = gravimetricPercent({ sampleMassG: n(f.sampleMass), precipitateMassG: n(f.pptMass), factor: fac.factor });
      return { mode, f: fac, pct, record: { factor: fac.factor, percent: pct.percent } };
    }
    if (mode === 'recovery') {
      const bias = recoveryBias({ recoveries: parsedRecoveries.values }), spike = spikeRecovery({ unspiked: n(f.unspiked), spiked: n(f.spiked), added: n(f.added) });
      return { mode, bias, spike, record: { mean: bias.mean, recovery: spike.recovery } };
    }
    if (mode === 'lod') {
      const lod = detectionLimit({ blankReadings: parsedBlanks.values, slope: n(f.slope), slopeStdError: f.slopeSe.trim() ? n(f.slopeSe) : null });
      return { mode, lod, record: { lod: lod.lod, loq: lod.loq } };
    }
    if (mode === 'chromatography') {
      const res = resolution({ t1: n(f.t1), t2: n(f.t2), w1: n(f.w1), w2: n(f.w2) });
      const plates = theoreticalPlates({ retentionTime: n(f.t1), width: n(f.w1), widthBasis: 'baseline' });
      return { mode, res, plates, record: { resolution: res.resolution, plates: plates.plates } };
    }
    if (mode === 'equilibrium') {
      const preset = presetById(f.eqPreset), res = speciate({ ...preset.spec, ph: n(f.eqPh) });
      return { mode, preset, res, record: { preset: f.eqPreset, ph: res.ph, topSpecies: res.species[0]?.label ?? '', topConc: res.species[0]?.conc ?? 0 } };
    }
    const parsedSteps = f.transferMode === 'gradient' ? gradientRows.map((row) => ({ timeMin: n(row.timeMin), pctB: n(row.pctB) })) : undefined;
    const transferInputs = {
      mode: f.transferMode, L1: n(f.L1), dc1: n(f.dc1), dp1: n(f.dp1), L2: n(f.L2), dc2: n(f.dc2), dp2: n(f.dp2), F1: n(f.F1),
      ...(String(f.F2).trim() ? { F2: n(f.F2) } : {}), vinj1: n(f.vinj1), runTime1: n(f.runTime1),
      ...(String(f.dwell1).trim() ? { dwell1: n(f.dwell1) } : {}), ...(String(f.dwell2).trim() ? { dwell2: n(f.dwell2) } : {}),
      ...(parsedSteps ? { gradientSteps: parsedSteps } : {}),
    };
    const res = hplcMethodTransfer(transferInputs);
    return { mode: 'hplcTransfer', inputs: transferInputs, origGradient: parsedSteps ?? null, res, record: { F2: res.F2, usp621Pass: res.usp621Pass, lDpChangePct: res.lDpChangePct } };
  }

  function run() {
    try {
      const result = compute();
      setOut(result); setErr(null);
      const inputs = f.mode === 'hplcTransfer' ? { ...result.inputs, mode: 'hplcTransfer', hplcMode: result.inputs.mode } : f.mode === 'equilibrium' ? { mode: f.mode, eqPreset: f.eqPreset, eqPh: f.eqPh } : { mode: f.mode };
      saveRecord({ kind: 'analytical', inputs, outputs: result.record ?? {}, summary: recordSummary({ kind: 'analytical', inputs, outputs: result.record ?? {} }, t) });
    } catch (e) { setErr(errorMessage(e, t)); setOut(null); }
  }

  const worked = useMemo(() => {
    if (!out) return [];
    if (out.mode === 'edta') return [{ term: t('common.formula'), value: t('common.worked_EdtaConc', { c: fmtSci(n(f.edtaConc), 5), v: fmt(n(f.edtaVol), 5), vs: fmt(n(f.sampleVol), 5) }) }, { term: t('analytical.alphaY'), value: t('common.worked_EdtaAlpha', { ph: fmt(n(f.edtaPh), 4), alpha: fmtSci(out.cond.alpha, 4) }) }, { term: t('analytical.conditionalLogK'), value: t('common.worked_EdtaConditional', { logK: fmt(out.cond.logK, 3), alpha: fmtSci(out.cond.alpha, 4), cond: fmt(out.cond.conditionalLogK, 3) }) }];
    if (out.mode === 'redox') return [{ term: t('common.formula'), value: t('common.worked_RedoxPotential', { n1: fmt(Number(f.n1), 0), e1: fmt(n(f.e1), 4), n2: fmt(Number(f.n2), 0), e2: fmt(n(f.e2), 4), sum: fmt(Number(f.n1) + Number(f.n2), 0) }) }, { term: t('analytical.naiveMean'), value: t('common.worked_RedoxNaive', { naive: fmt(out.eq.naiveMean, 4) }) }];
    if (out.mode === 'gravimetric') return [{ term: t('common.formula'), value: t('common.worked_GravFactor', { mSought: fmt(out.f.molarMassSought, 4), mWeighed: fmt(out.f.molarMassWeighed, 4), factor: fmt(out.f.factor, 6) }) }, { term: t('analytical.analyteMass'), value: t('common.worked_GravPercent', { mass: fmtSci(out.pct.analyteMassG, 6), sample: fmtSci(n(f.sampleMass), 5), pct: fmt(out.pct.percent, 5) }) }];
    if (out.mode === 'recovery') return [{ term: t('common.formula'), value: t('common.worked_Recovery', { spiked: fmt(n(f.spiked), 5), unspiked: fmt(n(f.unspiked), 5), added: fmt(n(f.added), 5) }) }, { term: t('analytical.recoveryMean'), value: t('common.worked_RecoveryMean', { mean: fmt(out.bias.mean, 5), sd: fmt(out.bias.sd, 5) }) }];
    if (out.mode === 'lod') return [{ term: t('common.formula'), value: t('common.worked_LodBlank', { mean: fmtSci(out.lod.blankMean, 4), sd: fmtSci(out.lod.blankSd, 4), n: out.lod.n }) }, { term: 'LOD', value: t('common.worked_LodSd', { sd: fmtSci(out.lod.blankSd, 4), slope: fmt(n(f.slope), 5), lod: fmtSci(out.lod.lod, 4) }) }, { term: 'LOQ', value: t('common.worked_LoqSd', { sd: fmtSci(out.lod.blankSd, 4), slope: fmt(n(f.slope), 5), loq: fmtSci(out.lod.loq, 4) }) }];
    if (out.mode === 'chromatography') return [{ term: t('common.formula'), value: t('common.worked_Resolution', { t1: fmt(n(f.t1), 4), t2: fmt(n(f.t2), 4), w1: fmt(n(f.w1), 4), w2: fmt(n(f.w2), 4), r: fmt(out.res.resolution, 4) }) }, { term: t('analytical.plates'), value: t('common.worked_Plates', { tr: fmt(n(f.t1), 4), w: fmt(n(f.w1), 4), n: fmt(out.plates.plates, 0) }) }];
    if (out.mode === 'equilibrium') return [{ term: t('common.formula'), value: t('common.worked_EquilibriumMassAction') }, { term: t('analytical.eqFree'), value: Object.entries(out.res.free).map(([id, v]) => `${id} = ${fmtSci(v, 4)} M`).join('，') }, { term: t('analytical.eqResidual'), value: fmtSci(out.res.residual, 3) }];
    if (out.mode === 'hplcTransfer') return (out.res.worked ?? []).map((s) => ({ term: s.label, value: s.result, detail: s.expr }));
    return [];
  }, [out, f, t]);

  const hplcSpec = useMemo(() => (out?.mode === 'hplcTransfer' ? buildHplcPlotSpec(out.origGradient, out.res.scaledGradient, out.res, t) : null), [out, t]);

  const card = useMemo(() => {
    if (!out) return null;
    if (out.mode === 'edta') return {
      title: t('analytical.mode_edta'), value: fmt(out.tit.sampleMm, 5), raw: out.tit.sampleMm, unit: 'mmol/L',
      note: t('analytical.edtaNote', { logK: fmt(out.cond.conditionalLogK, 3) }),
      warning: [!out.cond.sharp && t('analytical.notSharp', { logK: fmt(out.cond.conditionalLogK, 3) }), !out.cond.valid && t('analytical.phTooHigh')].filter(Boolean).join(' · ') || null,
      rows: [{ label: t('analytical.logK'), value: fmt(out.cond.logK, 3), raw: out.cond.logK }, { label: t('analytical.alphaY'), value: fmtSci(out.cond.alpha, 4), raw: out.cond.alpha }, { label: t('analytical.conditionalLogK'), value: fmt(out.cond.conditionalLogK, 3), raw: out.cond.conditionalLogK }, { label: t('analytical.moles'), value: fmtSci(out.tit.molesMetal, 4), unit: 'mol', raw: out.tit.molesMetal }, ...(out.tit.massConcGPerL !== undefined ? [{ label: t('analytical.massConc'), value: fmtSci(out.tit.massConcGPerL, 5), unit: 'g/L', raw: out.tit.massConcGPerL }] : [])],
    };
    if (out.mode === 'redox') return {
      title: t('analytical.mode_redox'), value: fmt(out.eq.potential, 4), raw: out.eq.potential, unit: 'V',
      note: t('analytical.redoxNote', { n1: out.eq.electrons1, n2: out.eq.electrons2 }), warning: !out.eq.symmetric ? t('analytical.asymmetric') : null,
      rows: [{ label: t('analytical.naiveMean'), value: fmt(out.eq.naiveMean, 4), unit: 'V', raw: out.eq.naiveMean }, { label: t('analytical.difference'), value: fmt((out.eq.potential - out.eq.naiveMean) * 1000, 4), unit: 'mV' }],
    };
    if (out.mode === 'gravimetric') return {
      title: t('analytical.mode_gravimetric'), value: fmt(out.pct.percent, 5), raw: out.pct.percent, unit: '%', note: t('analytical.gravimetricNote', { ratio: out.f.ratio }),
      rows: [{ label: t('analytical.factor'), value: fmt(out.f.factor, 6), raw: out.f.factor }, { label: t('analytical.analyteMass'), value: fmtSci(out.pct.analyteMassG, 6), unit: 'g', raw: out.pct.analyteMassG }, { label: t('analytical.mSought'), value: fmt(out.f.molarMassSought, 4), unit: 'g/mol' }, { label: t('analytical.mWeighed'), value: fmt(out.f.molarMassWeighed, 4), unit: 'g/mol' }],
    };
    if (out.mode === 'recovery') return {
      title: t('analytical.mode_recovery'), value: fmt(out.spike.recovery, 4), raw: out.spike.recovery, unit: '%',
      note: `${out.spike.acceptable ? t('analytical.recoveryOk') : t('analytical.recoveryBad')}${!out.bias.biased ? ` · ${t('analytical.noBias', { t: fmt(out.bias.t, 4) })}` : ''}`,
      warning: out.bias.biased ? t('analytical.biasFound', { bias: fmt(out.bias.percentBias, 3), t: fmt(out.bias.t, 4), crit: fmt(out.bias.critical, 4) }) : null,
      rows: [{ label: t('analytical.found'), value: fmt(out.spike.found, 5), raw: out.spike.found }, { label: t('analytical.added'), value: fmt(out.spike.added, 5), raw: out.spike.added }, { label: t('analytical.recoveryMean'), value: `${fmt(out.bias.mean, 5)}%`, raw: out.bias.mean }, { label: t('analytical.recoverySd'), value: `${fmt(out.bias.sd, 5)}%`, raw: out.bias.sd }],
    };
    if (out.mode === 'lod') return {
      title: t('analytical.mode_lod'), value: fmtSci(out.lod.lod, 4), raw: out.lod.lod, unit: t('analytical.concUnit'), note: t('analytical.lodNote', { loq: fmtSci(out.lod.loq, 4) }),
      warning: [!out.lod.replicatesAdequate && t('analytical.fewBlanks', { n: out.lod.n }), !out.lod.slopeSupported && t('analytical.slopeUnsupported'), out.lod.note === 'zeroBlankSpread' && t('analytical.zeroSpread')].filter(Boolean).join(' · ') || null,
      rows: [{ label: t('analytical.blankMean'), value: fmtSci(out.lod.blankMean, 4), raw: out.lod.blankMean }, { label: t('analytical.blankSd'), value: fmtSci(out.lod.blankSd, 4), raw: out.lod.blankSd }, { label: t('analytical.nBlanks'), value: String(out.lod.n) }],
    };
    if (out.mode === 'chromatography') return {
      title: t('analytical.mode_chromatography'), value: fmt(out.res.resolution, 4), raw: out.res.resolution,
      note: out.res.baselineResolved ? t('analytical.resolved') : out.res.marginal ? t('analytical.marginal') : t('analytical.merged'),
      warning: !out.res.baselineResolved ? t('analytical.notResolved') : null,
      rows: [{ label: t('analytical.plates'), value: fmt(out.plates.plates, 0), raw: out.plates.plates }, { label: t('analytical.t1'), value: fmt(n(f.t1), 4) }, { label: t('analytical.t2'), value: fmt(n(f.t2), 4) }],
    };
    if (out.mode === 'equilibrium' && out.res.converged) return {
      title: out.preset.label[locale] ?? out.preset.label.zh, value: fmtSci(out.res.species[0]?.conc, 4), raw: out.res.species[0]?.conc, unit: 'mol/L',
      note: `${t('analytical.eqNote', { species: out.res.species[0]?.label ?? '', ph: fmt(out.res.ph, 2) })} · ${t('analytical.eqChargeBalance', { value: fmtSci(out.res.chargeBalance, 3) })}`,
      rows: [...out.res.species.slice(0, 6).map((s) => ({ label: s.label, value: fmtSci(s.conc, 3), unit: 'mol/L', raw: s.conc })), { label: t('analytical.eqSolids'), value: out.res.solids.filter((s) => s.present).map((s) => `${s.id} ${fmtSci(s.precipitated, 3)} mol/L`).join('、') || t('analytical.eqNoSolid') }],
    };
    if (out.mode === 'hplcTransfer') {
      const r = out.res, sign = r.lDpChangePct >= 0 ? '+' : '';
      return {
        title: `${t('analytical.mode_hplcTransfer')} · L/dp ${fmt(r.lDp1, 0)} → ${fmt(r.lDp2, 0)} (${sign}${fmt(r.lDpChangePct, 1)}%)`,
        value: fmt(r.F2, 3), raw: r.F2, unit: 'mL/min',
        note: t('analytical.hplcNote', { time1: fmt(r.effectiveRunTime1, 2), time2: fmt(r.effectiveRunTime2, 2), speedup: fmt(r.speedupFactor, 2) }),
        warning: [!r.usp621Pass && t('analytical.hplcUspOutOfRange', { pct: `${sign}${fmt(r.lDpChangePct, 1)}%` }), r.highPressureWarning && t('analytical.hplcHighPressureWarn', { ratio: fmt(r.pressureRatio, 2) }), r.dwellWarning && t('analytical.hplcDwellWarn', { delta: fmt(r.dwellDeltaMin, 3) })].filter(Boolean).join(' · ') || null,
        rows: [
          ...(r.isocraticFlowRange ? [{ label: t('analytical.hplcIsocraticRange'), value: `${fmt(r.isocraticFlowRange.min, 3)} – ${fmt(r.isocraticFlowRange.max, 3)} mL/min` }] : []),
          { label: t('analytical.hplcScaledF2'), value: fmt(r.scaledF2, 3), unit: 'mL/min', raw: r.scaledF2 },
          { label: t('analytical.hplcVinj2'), value: fmtSci(r.vinj2, 3), unit: 'µL', raw: r.vinj2 },
          { label: t('analytical.hplcRunTime2'), value: `${fmt(r.effectiveRunTime2, 2)} min (${fmt(r.speedupFactor, 2)}×)`, raw: r.effectiveRunTime2 },
          { label: t('analytical.hplcPressureRatio'), value: `${fmt(r.pressureRatio, 2)}×`, raw: r.pressureRatio },
          { label: t('analytical.hplcSolventSaved'), value: `${fmtSci(r.solventSavedMl, 3)} mL (${fmt(r.solventSavedPct, 1)}%)` },
          { label: t('analytical.hplcVoidVolumes'), value: `${fmtSci(r.vm1, 3)} → ${fmtSci(r.vm2, 3)} mL` },
          ...(r.dwellDeltaMin !== null ? [{ label: t('analytical.hplcDwellDelta'), value: `${r.dwellDeltaMin >= 0 ? '+' : ''}${fmt(r.dwellDeltaMin, 3)} min` }] : []),
        ],
      };
    }
    return null;
  }, [out, f, locale, t]);

  return (
    <Workbench hasOutput={Boolean(out || err)}>
      <WorkbenchForm title={t('tabs.analytical')} headerAction={<ApparatusArt tab="analytical" size={36} />} actions={<button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>}>
        <div className="lc-form-grid">
          <FieldControl kind="select" id="analytical-mode" label={t('analytical.mode')} value={f.mode} onChange={(v) => { set('mode')(v); setOut(null); setErr(null); }} fullWidth options={MODES.map((m) => ({ value: m, label: t(`analytical.mode_${m}`) }))} />
          {f.mode === 'edta' && (<><FieldControl kind="select" id="edta-metal" label={t('analytical.metal')} value={f.metal} onChange={set('metal')} options={METALS.map((m) => ({ value: m, label: m }))} /><FieldControl kind="number" label={t('analytical.ph')} value={f.edtaPh} onChange={set('edtaPh')} hint={t('analytical.phHint')} /><FieldControl kind="number" label={t('analytical.titrantConc')} value={f.edtaConc} onChange={set('edtaConc')} min="0" /><FieldControl kind="number" label={t('analytical.titrantVol')} value={f.edtaVol} onChange={set('edtaVol')} min="0" /><FieldControl kind="number" label={t('analytical.sampleVol')} value={f.sampleVol} onChange={set('sampleVol')} min="0" fullWidth /></>)}
          {f.mode === 'redox' && (<><FieldControl kind="number" label={t('analytical.oxidantE')} value={f.e1} onChange={set('e1')} hint={t('analytical.potentialHint')} /><FieldControl kind="number" label={t('analytical.oxidantN')} value={f.n1} onChange={set('n1')} min="1" /><FieldControl kind="number" label={t('analytical.reductantE')} value={f.e2} onChange={set('e2')} /><FieldControl kind="number" label={t('analytical.reductantN')} value={f.n2} onChange={set('n2')} min="1" /></>)}
          {f.mode === 'gravimetric' && (<><FieldControl kind="text" label={t('analytical.sought')} value={f.sought} onChange={set('sought')} hint={t('analytical.formulaHint')} /><FieldControl kind="number" label={t('analytical.soughtCount')} value={f.soughtCount} onChange={set('soughtCount')} min="1" /><FieldControl kind="text" label={t('analytical.weighed')} value={f.weighed} onChange={set('weighed')} hint={t('analytical.formulaHint')} fullWidth /><FieldControl kind="number" label={t('analytical.sampleMass')} value={f.sampleMass} onChange={set('sampleMass')} min="0" /><FieldControl kind="number" label={t('analytical.pptMass')} value={f.pptMass} onChange={set('pptMass')} min="0" /></>)}
          {f.mode === 'recovery' && (<><FieldControl kind="textarea" label={t('analytical.recoveries')} value={f.recoveries} onChange={set('recoveries')} rows={3} hint={t('analytical.recoveriesHint')} error={parsedRecoveries.bad.length ? t('stats.badNumbers', { values: parsedRecoveries.bad.join(', ') }) : null} fullWidth /><FieldControl kind="number" label={t('analytical.unspiked')} value={f.unspiked} onChange={set('unspiked')} /><FieldControl kind="number" label={t('analytical.spiked')} value={f.spiked} onChange={set('spiked')} /><FieldControl kind="number" label={t('analytical.added')} value={f.added} onChange={set('added')} min="0" fullWidth /></>)}
          {f.mode === 'lod' && (<><FieldControl kind="textarea" label={t('analytical.blanks')} value={f.blanks} onChange={set('blanks')} rows={3} hint={t('analytical.blanksHint')} error={parsedBlanks.bad.length ? t('stats.badNumbers', { values: parsedBlanks.bad.join(', ') }) : null} fullWidth /><FieldControl kind="number" label={t('analytical.slope')} value={f.slope} onChange={set('slope')} min="0" hint={t('analytical.slopeHint')} /><FieldControl kind="number" label={t('analytical.slopeSe')} value={f.slopeSe} onChange={set('slopeSe')} min="0" hint={t('analytical.slopeSeHint')} /></>)}
          {f.mode === 'chromatography' && (<><FieldControl kind="number" label={t('analytical.t1')} value={f.t1} onChange={set('t1')} min="0" /><FieldControl kind="number" label={t('analytical.t2')} value={f.t2} onChange={set('t2')} min="0" /><FieldControl kind="number" label={t('analytical.w1')} value={f.w1} onChange={set('w1')} min="0" /><FieldControl kind="number" label={t('analytical.w2')} value={f.w2} onChange={set('w2')} min="0" /></>)}
          {f.mode === 'equilibrium' && (<><FieldControl kind="select" id="eq-preset" label={t('analytical.eqPreset')} value={f.eqPreset} onChange={(id) => { const next = presetById(id); setF((s) => ({ ...s, eqPreset: next.id, eqPh: String(next.spec.ph) })); setOut(null); }} hint={presetById(f.eqPreset)?.question[locale] ?? presetById(f.eqPreset)?.question.zh} fullWidth options={EQUILIBRIUM_PRESETS.map((p) => ({ value: p.id, label: p.label[locale] ?? p.label.zh }))} /><FieldControl kind="number" label={t('analytical.eqPh')} value={f.eqPh} onChange={set('eqPh')} hint={t('analytical.eqPhHint')} fullWidth /></>)}
          {f.mode === 'hplcTransfer' && (
            <>
              <FieldControl kind="select" id="hplc-transfer-mode" label={t('analytical.hplcMode')} value={f.transferMode} onChange={(v) => { set('transferMode')(v); setOut(null); setErr(null); }} fullWidth options={[{ value: 'gradient', label: t('analytical.hplcMode_gradient') }, { value: 'isocratic', label: t('analytical.hplcMode_isocratic') }]} />
              <FieldControl kind="number" label={t('analytical.hplcL1')} value={f.L1} onChange={set('L1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcDc1')} value={f.dc1} onChange={set('dc1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcDp1')} value={f.dp1} onChange={set('dp1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcF1')} value={f.F1} onChange={set('F1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcVinj1')} value={f.vinj1} onChange={set('vinj1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcRunTime1')} value={f.runTime1} onChange={set('runTime1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcL2')} value={f.L2} onChange={set('L2')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcDc2')} value={f.dc2} onChange={set('dc2')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcDp2')} value={f.dp2} onChange={set('dp2')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcF2Custom')} value={f.F2} onChange={set('F2')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcDwell1')} value={f.dwell1} onChange={set('dwell1')} min="0" />
              <FieldControl kind="number" label={t('analytical.hplcDwell2')} value={f.dwell2} onChange={set('dwell2')} min="0" />
              {f.transferMode === 'gradient' && (
                <div className="lc-field lc-field--full">
                  <div className="lc-workbench-header" style={{ marginBottom: 'var(--s2)' }}>
                    <span className="lc-field-label">{t('analytical.hplcGradientTable')}</span>
                    <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setGradientRows((prev) => [...prev, { timeMin: Number.isFinite(Number(prev.at(-1)?.timeMin)) ? String(Number(prev.at(-1).timeMin) + 5) : '', pctB: prev.at(-1)?.pctB ?? '95' }])}><Icons.add size={ICON_SIZE.inline} /> {t('analytical.hplcAddStep')}</button>
                  </div>
                  <table className="series-table">
                    <thead><tr><th scope="col">#</th><th scope="col">{t('analytical.hplcColTimeMin')}</th><th scope="col">{t('analytical.hplcColPctB')}</th><th scope="col" className="sr-only">{t('analytical.hplcRemoveStep')}</th></tr></thead>
                    <tbody>
                      {gradientRows.map((row, idx) => (
                        <tr key={idx}>
                          <th scope="row">{idx + 1}</th>
                          <td><input type="text" inputMode="decimal" className="lc-field-input num" value={row.timeMin} onChange={(e) => setGradientRows((p) => p.map((r, j) => (j === idx ? { ...r, timeMin: e.target.value } : r)))} /></td>
                          <td><input type="text" inputMode="decimal" className="lc-field-input num" value={row.pctB} onChange={(e) => setGradientRows((p) => p.map((r, j) => (j === idx ? { ...r, pctB: e.target.value } : r)))} /></td>
                          <td><button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" disabled={gradientRows.length <= 2} onClick={() => setGradientRows((p) => (p.length <= 2 ? p : p.filter((_, j) => j !== idx)))} aria-label={t('analytical.hplcRemoveStep')}>−</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </WorkbenchForm>

      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {out?.mode === 'equilibrium' && !out.res.converged && <div className="lc-banner lc-banner--err msg-err" role="alert">{t('analytical.equilibriumNotConverged', { residual: fmtSci(out.res.residual, 3) })}</div>}
        {card && <ResultCard {...card} provenance={out?.mode === 'hplcTransfer' ? 'hplc' : undefined} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {out?.mode === 'hplcTransfer' && out.res.scaledGradient?.length >= 2 && (
          <>
            <div className="lc-workbench-panel">
              <div className="hint">{t('analytical.hplcScaledGradientTitle')}</div>
              <div style={{ overflowX: 'auto' }}>
                <table className="series-table">
                  <thead><tr><th scope="col">#</th><th scope="col">{t('analytical.hplcColOrigTime')}</th><th scope="col">{t('analytical.hplcColScaledTime')}</th><th scope="col">{t('analytical.hplcColPctB')}</th></tr></thead>
                  <tbody>{out.res.scaledGradient.map((step, idx) => <tr key={idx}><th scope="row">{idx + 1}</th><td className="num">{`${fmt(out.origGradient?.[idx]?.timeMin ?? 0, 2)} min`}</td><td className="num">{`${fmt(step.timeMin, 2)} min`}</td><td className="num">{`${fmt(step.pctB, 1)}%`}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            {hplcSpec && <div className="lc-plot-wrap"><PlotToolbar spec={hplcSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...hplcSpec} height={250} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}
        {!out && !err && <div className="lc-empty"><ApparatusArt tab="analytical" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
