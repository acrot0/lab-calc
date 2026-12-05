import React, { useState, useMemo, useRef } from 'react';
import {
  EDTA_FORMATION, conditionalLogK, edtaTitration, gravimetricFactor,
  gravimetricPercent, recoveryBias, redoxEquivalence, spikeRecovery,
} from '../../calc/analytical.mjs';
import {
  detectionLimit, hplcMethodTransfer, resolution, theoreticalPlates,
} from '../../calc/instrumental.mjs';
import { speciate } from '../../calc/equilibrium.mjs';
import { EQUILIBRIUM_PRESETS, presetById } from '../../calc/equilibrium-presets.mjs';
import { NumField, TextField, Result, Err, Warn } from '../components/Fields.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import DiagramToolbar from '../components/DiagramToolbar.jsx';
import { Icons } from '../icons.jsx';
import { niceTicks } from '../components/chart-axis.mjs';

const MODES = [
  'edta', 'redox', 'gravimetric', 'recovery', 'lod', 'chromatography', 'equilibrium', 'hplcTransfer',
];

const DEFAULT_GRADIENT_ROWS = [
  { timeMin: '0', pctB: '5' },
  { timeMin: '20', pctB: '95' },
  { timeMin: '25', pctB: '95' },
];

const HPLC_SVG = {
  w: 480,
  h: 264,
  pad: { l: 54, r: 22, t: 34, b: 48 },
};

/** The metals the conditional-constant table covers, in the order shown. */
const METALS = Object.keys(EDTA_FORMATION);

/**
 * Parse a comma-separated list of numbers, reporting anything unreadable.
 *
 * Separate from the stats tab's version because the two differ in what they do
 * with a bad entry: there it is a whole column, here it is a short list of
 * replicates, and the error names the offending value either way.
 */
function parseNumbers(text) {
  const parts = String(text ?? '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  const values = [];
  const bad = [];
  for (const p of parts) {
    const v = Number(p);
    if (Number.isFinite(v)) values.push(v); else bad.push(p);
  }
  return { values, bad };
}

export default function AnalyticalTab({ onRecord, restored, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const [mode, setMode] = useState(
    restored?.mode === 'gradient' || restored?.mode === 'isocratic'
      ? 'hplcTransfer'
      : (restored?.mode ?? 'edta'),
  );
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);
  const hplcSvgRef = useRef(null);

  /*
   * Equilibrium. The preset id is the only state — the system itself lives in
   * `equilibrium-presets.mjs`, because a user editing four equilibrium
   * constants in text fields is a user who will mistype one and get a
   * confidently wrong answer. The pH is adjustable because it is the variable
   * these systems actually turn on.
   */
  const [eqPreset, setEqPreset] = useState(restored?.eqPreset ?? EQUILIBRIUM_PRESETS[0].id);
  const [eqPh, setEqPh] = useState(restored?.eqPh ?? '7');

  // EDTA
  const [metal, setMetal] = useState(restored?.metal ?? 'Ca');
  const [edtaPh, setEdtaPh] = useState(restored?.edtaPh ?? '10');
  const [edtaConc, setEdtaConc] = useState(restored?.edtaConc ?? '0.01');
  const [edtaVol, setEdtaVol] = useState(restored?.edtaVol ?? '25');
  const [sampleVol, setSampleVol] = useState(restored?.sampleVol ?? '50');

  // Redox
  const [e1, setE1] = useState(restored?.e1 ?? '1.51');
  const [n1, setN1] = useState(restored?.n1 ?? '5');
  const [e2, setE2] = useState(restored?.e2 ?? '0.771');
  const [n2, setN2] = useState(restored?.n2 ?? '1');

  // Gravimetric
  const [sought, setSought] = useState(restored?.sought ?? 'Fe');
  const [weighed, setWeighed] = useState(restored?.weighed ?? 'Fe2O3');
  const [soughtCount, setSoughtCount] = useState(restored?.soughtCount ?? '2');
  const [sampleMass, setSampleMass] = useState(restored?.sampleMass ?? '0.5');
  const [pptMass, setPptMass] = useState(restored?.pptMass ?? '0.25');

  // Recovery
  const [recoveries, setRecoveries] = useState(
    restored?.recoveries ?? '98.2, 97.5, 99.1, 98.8, 98.4',
  );
  const [unspiked, setUnspiked] = useState(restored?.unspiked ?? '10.0');
  const [spiked, setSpiked] = useState(restored?.spiked ?? '14.9');
  const [added, setAdded] = useState(restored?.added ?? '5.0');

  // Detection limit
  const [blanks, setBlanks] = useState(
    restored?.blanks ?? '0.001, -0.001, 0.002, -0.002, 0, 0.001, -0.001',
  );
  const [slope, setSlope] = useState(restored?.slope ?? '0.05');
  const [slopeSe, setSlopeSe] = useState(restored?.slopeSe ?? '0.001');

  // Chromatography
  const [t1, setT1] = useState(restored?.t1 ?? '5.0');
  const [t2, setT2] = useState(restored?.t2 ?? '6.2');
  const [w1, setW1] = useState(restored?.w1 ?? '0.5');
  const [w2, setW2] = useState(restored?.w2 ?? '0.6');

  // HPLC method transfer (USP <621>)
  const [transferMode, setTransferMode] = useState(
    restored?.transferMode ?? (restored?.mode === 'isocratic' ? 'isocratic' : 'gradient'),
  );
  const [hplcL1, setHplcL1] = useState(restored?.L1 != null ? String(restored.L1) : '250');
  const [hplcDc1, setHplcDc1] = useState(restored?.dc1 != null ? String(restored.dc1) : '4.6');
  const [hplcDp1, setHplcDp1] = useState(restored?.dp1 != null ? String(restored.dp1) : '5');
  const [hplcF1, setHplcF1] = useState(restored?.F1 != null ? String(restored.F1) : '1.0');
  const [hplcVinj1, setHplcVinj1] = useState(restored?.vinj1 != null ? String(restored.vinj1) : '10');
  const [hplcRunTime1, setHplcRunTime1] = useState(
    restored?.runTime1 != null ? String(restored.runTime1) : '30',
  );
  const [hplcDwell1, setHplcDwell1] = useState(restored?.dwell1 != null ? String(restored.dwell1) : '');
  const [hplcL2, setHplcL2] = useState(restored?.L2 != null ? String(restored.L2) : '50');
  const [hplcDc2, setHplcDc2] = useState(restored?.dc2 != null ? String(restored.dc2) : '2.1');
  const [hplcDp2, setHplcDp2] = useState(restored?.dp2 != null ? String(restored.dp2) : '1.7');
  const [hplcF2, setHplcF2] = useState(restored?.F2 != null ? String(restored.F2) : '');
  const [hplcDwell2, setHplcDwell2] = useState(restored?.dwell2 != null ? String(restored.dwell2) : '');
  const [gradientRows, setGradientRows] = useState(() => (
    Array.isArray(restored?.gradientSteps) && restored.gradientSteps.length >= 2
      ? restored.gradientSteps.map((s) => ({ timeMin: String(s.timeMin), pctB: String(s.pctB) }))
      : DEFAULT_GRADIENT_ROWS
  ));

  const parsedRecoveries = useMemo(() => parseNumbers(recoveries), [recoveries]);
  const parsedBlanks = useMemo(() => parseNumbers(blanks), [blanks]);

  function updateGradientRow(index, key, value) {
    setGradientRows((prev) => prev.map((row, idx) => (
      idx === index ? { ...row, [key]: value } : row
    )));
  }

  function addGradientRow() {
    setGradientRows((prev) => {
      const last = prev[prev.length - 1];
      const lastTime = Number(last?.timeMin);
      const nextTime = Number.isFinite(lastTime) ? String(lastTime + 5) : '';
      return [...prev, { timeMin: nextTime, pctB: last?.pctB ?? '95' }];
    });
  }

  function removeGradientRow(index) {
    setGradientRows((prev) => (prev.length <= 2 ? prev : prev.filter((_, idx) => idx !== index)));
  }

  function run() {
    try {
      const result = compute();
      setOut(result);
      setErr(null);
      /*
       * The equilibrium mode records the pH as an input, not only as an
       * output: the pH is what the user set, and a replay that restored the
       * preset without it would recompute a different answer than the one
       * stored beside it.
       */
      const inputs = mode === 'hplcTransfer'
        ? { ...result.inputs, mode: 'hplcTransfer', hplcMode: result.inputs.mode }
        : mode === 'equilibrium'
          ? { mode, eqPreset, eqPh }
          : { mode };
      onRecord({
        kind: 'analytical',
        inputs,
        outputs: result.record ?? {},
        summary: recordSummary({ kind: 'analytical', inputs, outputs: result.record ?? {} }, t),
      });
    } catch (e) {
      setErr(errorMessage(e, t));
      setOut(null);
    }
  }

  function compute() {
    if (mode === 'edta') {
      const cond = conditionalLogK({ metal, pH: n(edtaPh) });
      const tit = edtaTitration({
        titrantConc: n(edtaConc),
        titrantVolumeMl: n(edtaVol),
        sampleVolumeMl: n(sampleVol),
        metal,
      });
      return { mode, cond, tit, record: { conditionalLogK: cond.conditionalLogK, sampleConc: tit.sampleConc } };
    }
    if (mode === 'redox') {
      const eq = redoxEquivalence({
        halfCell1: { potential: n(e1), electrons: Number(n1), label: t('analytical.oxidant') },
        halfCell2: { potential: n(e2), electrons: Number(n2), label: t('analytical.reductant') },
      });
      return { mode, eq, record: { potential: eq.potential } };
    }
    if (mode === 'gravimetric') {
      const f = gravimetricFactor({
        sought, weighed, soughtCount: Number(soughtCount),
      });
      const pct = gravimetricPercent({
        sampleMassG: n(sampleMass), precipitateMassG: n(pptMass), factor: f.factor,
      });
      return { mode, f, pct, record: { factor: f.factor, percent: pct.percent } };
    }
    if (mode === 'recovery') {
      const bias = recoveryBias({ recoveries: parsedRecoveries.values });
      const spike = spikeRecovery({
        unspiked: n(unspiked), spiked: n(spiked), added: n(added),
      });
      return { mode, bias, spike, record: { mean: bias.mean, recovery: spike.recovery } };
    }
    if (mode === 'lod') {
      const lod = detectionLimit({
        blankReadings: parsedBlanks.values,
        slope: n(slope),
        slopeStdError: slopeSe.trim() ? n(slopeSe) : null,
      });
      return { mode, lod, record: { lod: lod.lod, loq: lod.loq } };
    }
    if (mode === 'chromatography') {
      const res = resolution({ t1: n(t1), t2: n(t2), w1: n(w1), w2: n(w2) });
      const plates = theoreticalPlates({ retentionTime: n(t1), width: n(w1), widthBasis: 'baseline' });
      return { mode, res, plates, record: { resolution: res.resolution, plates: plates.plates } };
    }
    if (mode === 'equilibrium') {
      const preset = presetById(eqPreset);
      /*
       * The preset's own pH is overridden by the field rather than the field
       * being initialised from the preset and then forgotten. The two stay in
       * step because the field is re-seeded whenever the preset changes — see
       * the `onChange` on the preset select.
       */
      const spec = { ...preset.spec, ph: n(eqPh) };
      const res = speciate(spec);
      const top = res.species[0];
      return {
        mode,
        preset,
        res,
        record: {
          preset: eqPreset,
          ph: res.ph,
          topSpecies: top?.label ?? '',
          topConc: top?.conc ?? 0,
        },
      };
    }
    if (mode === 'hplcTransfer') {
      const parsedSteps = transferMode === 'gradient'
        ? gradientRows.map((row) => ({
          timeMin: n(row.timeMin),
          pctB: n(row.pctB),
        }))
        : undefined;
      const transferInputs = {
        mode: transferMode,
        L1: n(hplcL1),
        dc1: n(hplcDc1),
        dp1: n(hplcDp1),
        L2: n(hplcL2),
        dc2: n(hplcDc2),
        dp2: n(hplcDp2),
        F1: n(hplcF1),
        ...(String(hplcF2).trim() !== '' ? { F2: n(hplcF2) } : {}),
        vinj1: n(hplcVinj1),
        runTime1: n(hplcRunTime1),
        ...(String(hplcDwell1).trim() !== '' ? { dwell1: n(hplcDwell1) } : {}),
        ...(String(hplcDwell2).trim() !== '' ? { dwell2: n(hplcDwell2) } : {}),
        ...(parsedSteps ? { gradientSteps: parsedSteps } : {}),
      };
      const res = hplcMethodTransfer(transferInputs);
      return {
        mode,
        inputs: transferInputs,
        origGradient: parsedSteps ?? null,
        res,
        record: {
          lDp1: res.lDp1,
          lDp2: res.lDp2,
          lDpChangePct: res.lDpChangePct,
          usp621Pass: res.usp621Pass,
          scaledF2: res.scaledF2,
          F2: res.F2,
          vinj2: res.vinj2,
          timeScale: res.timeScale,
          effectiveRunTime1: res.effectiveRunTime1,
          effectiveRunTime2: res.effectiveRunTime2,
          pressureRatio: res.pressureRatio,
          highPressureWarning: res.highPressureWarning,
          solventSavedMl: res.solventSavedMl,
          solventSavedPct: res.solventSavedPct,
          speedupFactor: res.speedupFactor,
          dwellDeltaMin: res.dwellDeltaMin,
        },
      };
    }
    return { mode };
  }

  /*
   * The working, one derivation per mode.
   *
   * Six modes share one result panel, so this is the longest of the four tabs
   * that were missing it — and the one where the gap was widest, because the
   * modes disagree about what the number even means. A resolution of 1.5 and a
   * recovery of 98% are both unitless percentages of a sort, and neither is
   * interpretable without the formula that produced it.
   *
   * Each derivation opens with the symbolic form, which is what the user would
   * write on paper, and then substitutes. That order matters: a substitution
   * with no formula above it is a calculation nobody can check.
   */
  const worked = useMemo(() => {
    if (!out) return null;
    if (out.mode === 'edta') {
      /* Bounded: v/vs are bench-scale mL, never trace. */
      return [
        { term: t('common.formula'), value: t('common.worked_EdtaConc', {
          c: fmtSci(n(edtaConc), 5), v: fmt(n(edtaVol), 5), vs: fmt(n(sampleVol), 5),
        }) },
        { term: t('analytical.alphaY'), value: t('common.worked_EdtaAlpha', {
          ph: fmt(n(edtaPh), 4), alpha: fmtSci(out.cond.alpha, 4),
        }) },
        { term: t('analytical.conditionalLogK'), value: t('common.worked_EdtaConditional', {
          logK: fmt(out.cond.logK, 3), alpha: fmtSci(out.cond.alpha, 4),
          cond: fmt(out.cond.conditionalLogK, 3),
        }) },
        /* Bounded: bench-scale volume, as above. */
        { term: t('analytical.moles'), value: t('common.worked_EdtaMoles', {
          conc: fmtSci(n(edtaConc), 5), vol: fmt(n(edtaVol), 5),
          moles: fmtSci(out.tit.molesMetal, 4),
        }) },
      ];
    }
    if (out.mode === 'redox') {
      const sum = Number(n1) + Number(n2);
      return [
        { term: t('common.formula'), value: t('common.worked_RedoxPotential', {
          n1: fmt(Number(n1), 0), e1: fmt(n(e1), 4),
          n2: fmt(Number(n2), 0), e2: fmt(n(e2), 4),
          sum: fmt(sum, 0),
        }) },
        { term: t('analytical.naiveMean'), value: t('common.worked_RedoxNaive', {
          naive: fmt(out.eq.naiveMean, 4),
        }) },
      ];
    }
    if (out.mode === 'gravimetric') {
      return [
        { term: t('common.formula'), value: t('common.worked_GravFactor', {
          mSought: fmt(out.f.molarMassSought, 4),
          mWeighed: fmt(out.f.molarMassWeighed, 4),
          factor: fmt(out.f.factor, 6),
        }) },
        { term: t('analytical.analyteMass'), value: t('common.worked_GravAnalyte', {
          mppt: fmt(n(pptMass), 5), factor: fmt(out.f.factor, 6),
          mass: fmtSci(out.pct.analyteMassG, 6),
        }) },
        { term: t('analytical.analyteMass'), value: t('common.worked_GravPercent', {
          mass: fmtSci(out.pct.analyteMassG, 6), sample: fmtSci(n(sampleMass), 5),
          pct: fmt(out.pct.percent, 5),
        }) },
      ];
    }
    if (out.mode === 'recovery') {
      return [
        { term: t('common.formula'), value: t('common.worked_Recovery', {
          spiked: fmt(n(spiked), 5), unspiked: fmt(n(unspiked), 5), added: fmt(n(added), 5),
        }) },
        { term: t('analytical.recoveryMean'), value: t('common.worked_RecoveryMean', {
          mean: fmt(out.bias.mean, 5), sd: fmt(out.bias.sd, 5),
        }) },
      ];
    }
    if (out.mode === 'lod') {
      const steps = [
        { term: t('common.formula'), value: t('common.worked_LodBlank', {
          mean: fmtSci(out.lod.blankMean, 4), sd: fmtSci(out.lod.blankSd, 4), n: out.lod.n,
        }) },
        { term: 'LOD', value: t('common.worked_LodSd', {
          sd: fmtSci(out.lod.blankSd, 4), slope: fmt(n(slope), 5), lod: fmtSci(out.lod.lod, 4),
        }) },
        { term: 'LOQ', value: t('common.worked_LoqSd', {
          sd: fmtSci(out.lod.blankSd, 4), slope: fmt(n(slope), 5), loq: fmtSci(out.lod.loq, 4),
        }) },
      ];
      return steps;
    }
    if (out.mode === 'chromatography') {
      return [
        { term: t('common.formula'), value: t('common.worked_Resolution', {
          t1: fmt(n(t1), 4), t2: fmt(n(t2), 4),
          w1: fmt(n(w1), 4), w2: fmt(n(w2), 4), r: fmt(out.res.resolution, 4),
        }) },
        { term: t('analytical.plates'), value: t('common.worked_Plates', {
          tr: fmt(n(t1), 4), w: fmt(n(w1), 4), n: fmt(out.plates.plates, 0),
        }) },
      ];
    }
    if (out.mode === 'equilibrium') {
      /*
       * This derivation is different in kind from the others on this tab, and
       * the difference is worth stating in the panel rather than only in the
       * source: there is no closed form to substitute into. The steps below
       * are the equations the solver iterated, and the numbers are the
       * converged values — so what the reader can check is that the
       * equilibrium constants are satisfied, which is the only check available
       * for a system with no analytic solution.
       */
      const free = Object.entries(out.res.free)
        .map(([id, v]) => `${id} = ${fmtSci(v, 4)} M`)
        .join('，');
      return [
        { term: t('common.formula'), value: t('common.worked_EquilibriumMassAction') },
        { term: t('analytical.eqFree'), value: free },
        ...out.preset.spec.complexes?.slice(0, 3).map((cx) => ({
          term: cx.label ?? cx.id,
          value: t('common.worked_EquilibriumComplex', {
            logK: fmt(cx.logK, 3),
            conc: fmtSci(out.res.species.find((s) => s.id === cx.id)?.conc ?? 0, 4),
          }),
        })) ?? [],
        ...(out.preset.spec.solids ?? []).map((s) => {
          const state = out.res.solids.find((x) => x.id === s.id);
          return {
            term: s.id,
            value: state?.present
              ? t('common.worked_EquilibriumSolid', {
                logKsp: fmt(s.logKsp, 3), mass: fmtSci(state.precipitated, 4),
              })
              : t('analytical.equilibriumNoSolidFormed'),
          };
        }),
        { term: t('analytical.eqResidual'), value: fmtSci(out.res.residual, 3) },
      ];
    }
    if (out.mode === 'hplcTransfer') {
      return out.res.worked.map((step) => ({
        term: step.label,
        value: step.result,
        detail: step.expr,
      }));
    }
    return null;
  }, [out, t, edtaConc, edtaVol, sampleVol, edtaPh, e1, e2, n1, n2, pptMass, sampleMass, spiked, unspiked, added, slope, t1, t2, w1, w2]);

  return (
    <Card>
      <div className="field">
        <label htmlFor="analytical-mode">{t('analytical.mode')}</label>
        <select id="analytical-mode" value={mode} onChange={(e) => { setMode(e.target.value); setOut(null); setErr(null); }}>
          {MODES.map((m) => <option key={m} value={m}>{t(`analytical.mode_${m}`)}</option>)}
        </select>
      </div>

      {mode === 'edta' && (
        <>
          <div className="field">
            <label htmlFor="edta-metal">{t('analytical.metal')}</label>
            <select id="edta-metal" value={metal} onChange={(e) => setMetal(e.target.value)}>
              {METALS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <NumField label={t('analytical.ph')} value={edtaPh} onChange={setEdtaPh}
            hint={t('analytical.phHint')} />
          <NumField label={t('analytical.titrantConc')} value={edtaConc} onChange={setEdtaConc} min="0" />
          <NumField label={t('analytical.titrantVol')} value={edtaVol} onChange={setEdtaVol} min="0" />
          <NumField label={t('analytical.sampleVol')} value={sampleVol} onChange={setSampleVol} min="0" />
        </>
      )}

      {mode === 'redox' && (
        <>
          <NumField label={t('analytical.oxidantE')} value={e1} onChange={setE1}
            hint={t('analytical.potentialHint')} />
          <NumField label={t('analytical.oxidantN')} value={n1} onChange={setN1} min="1" />
          <NumField label={t('analytical.reductantE')} value={e2} onChange={setE2} />
          <NumField label={t('analytical.reductantN')} value={n2} onChange={setN2} min="1" />
        </>
      )}

      {mode === 'gravimetric' && (
        <>
          <TextField label={t('analytical.sought')} value={sought} onChange={setSought}
            hint={t('analytical.formulaHint')} />
          <NumField label={t('analytical.soughtCount')} value={soughtCount} onChange={setSoughtCount} min="1" />
          <TextField label={t('analytical.weighed')} value={weighed} onChange={setWeighed}
            hint={t('analytical.formulaHint')} />
          <NumField label={t('analytical.sampleMass')} value={sampleMass} onChange={setSampleMass} min="0" />
          <NumField label={t('analytical.pptMass')} value={pptMass} onChange={setPptMass} min="0" />
        </>
      )}

      {mode === 'recovery' && (
        <>
          <TextField
            label={t('analytical.recoveries')} value={recoveries} onChange={setRecoveries} rows={3}
            hint={t('analytical.recoveriesHint')}
            error={parsedRecoveries.bad.length
              ? t('stats.badNumbers', { values: parsedRecoveries.bad.join(', ') }) : null}
          />
          <NumField label={t('analytical.unspiked')} value={unspiked} onChange={setUnspiked} />
          <NumField label={t('analytical.spiked')} value={spiked} onChange={setSpiked} />
          <NumField label={t('analytical.added')} value={added} onChange={setAdded} min="0" />
        </>
      )}

      {mode === 'lod' && (
        <>
          <TextField
            label={t('analytical.blanks')} value={blanks} onChange={setBlanks} rows={3}
            hint={t('analytical.blanksHint')}
            error={parsedBlanks.bad.length
              ? t('stats.badNumbers', { values: parsedBlanks.bad.join(', ') }) : null}
          />
          <NumField label={t('analytical.slope')} value={slope} onChange={setSlope} min="0"
            hint={t('analytical.slopeHint')} />
          <NumField label={t('analytical.slopeSe')} value={slopeSe} onChange={setSlopeSe} min="0"
            hint={t('analytical.slopeSeHint')} />
        </>
      )}

      {mode === 'chromatography' && (
        <>
          <NumField label={t('analytical.t1')} value={t1} onChange={setT1} min="0" />
          <NumField label={t('analytical.t2')} value={t2} onChange={setT2} min="0" />
          <NumField label={t('analytical.w1')} value={w1} onChange={setW1} min="0" />
          <NumField label={t('analytical.w2')} value={w2} onChange={setW2} min="0" />
        </>
      )}

      {mode === 'equilibrium' && (
        <>
          <div className="field">
            <label htmlFor="eq-preset">{t('analytical.eqPreset')}</label>
            <select
              id="eq-preset"
              value={eqPreset}
              onChange={(e) => {
                /*
                 * Re-seed the pH from the chosen preset. Without this the pH
                 * field keeps the previous system's value, and switching from
                 * the AgCl-in-ammonia preset at pH 9.5 to the copper one would
                 * silently compute copper at 9.5 while the label says pH 10.
                 */
                const next = presetById(e.target.value);
                setEqPreset(next.id);
                setEqPh(String(next.spec.ph));
                setOut(null);
              }}
            >
              {EQUILIBRIUM_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label[locale] ?? p.label.zh}</option>
              ))}
            </select>
            <div className="hint">{presetById(eqPreset).question[locale] ?? presetById(eqPreset).question.zh}</div>
          </div>
          <NumField label={t('analytical.eqPh')} value={eqPh} onChange={setEqPh}
            hint={t('analytical.eqPhHint')} />
        </>
      )}

      {mode === 'hplcTransfer' && (
        <>
          <div className="field">
            <label htmlFor="hplc-transfer-mode">{t('analytical.hplcMode')}</label>
            <select
              id="hplc-transfer-mode"
              value={transferMode}
              onChange={(e) => { setTransferMode(e.target.value); setOut(null); setErr(null); }}
            >
              <option value="gradient">{t('analytical.hplcMode_gradient')}</option>
              <option value="isocratic">{t('analytical.hplcMode_isocratic')}</option>
            </select>
          </div>

          <div className="hplc-columns-grid">
            <fieldset className="hplc-col-group">
              <legend>{t('analytical.hplcOriginalCol')}</legend>
              <div className="row">
                <NumField label={t('analytical.hplcL1')} value={hplcL1} onChange={setHplcL1} min="0" />
                <NumField label={t('analytical.hplcDc1')} value={hplcDc1} onChange={setHplcDc1} min="0" />
              </div>
              <div className="row">
                <NumField label={t('analytical.hplcDp1')} value={hplcDp1} onChange={setHplcDp1} min="0" />
                <NumField label={t('analytical.hplcF1')} value={hplcF1} onChange={setHplcF1} min="0" />
              </div>
              <div className="row">
                <NumField label={t('analytical.hplcVinj1')} value={hplcVinj1} onChange={setHplcVinj1} min="0" />
                <NumField
                  label={t('analytical.hplcRunTime1')}
                  value={hplcRunTime1}
                  onChange={setHplcRunTime1}
                  min="0"
                  hint={transferMode === 'gradient' ? t('analytical.hplcRunTimeHint') : undefined}
                />
              </div>
              <NumField
                label={t('analytical.hplcDwell1')}
                value={hplcDwell1}
                onChange={setHplcDwell1}
                min="0"
                hint={t('analytical.hplcDwellHint')}
              />
            </fieldset>

            <fieldset className="hplc-col-group">
              <legend>{t('analytical.hplcTargetCol')}</legend>
              <div className="row">
                <NumField label={t('analytical.hplcL2')} value={hplcL2} onChange={setHplcL2} min="0" />
                <NumField label={t('analytical.hplcDc2')} value={hplcDc2} onChange={setHplcDc2} min="0" />
              </div>
              <div className="row">
                <NumField label={t('analytical.hplcDp2')} value={hplcDp2} onChange={setHplcDp2} min="0" />
                <NumField
                  label={t('analytical.hplcF2Custom')}
                  value={hplcF2}
                  onChange={setHplcF2}
                  min="0"
                  hint={t('analytical.hplcF2CustomHint')}
                />
              </div>
              <NumField
                label={t('analytical.hplcDwell2')}
                value={hplcDwell2}
                onChange={setHplcDwell2}
                min="0"
                hint={t('analytical.hplcDwellHint')}
              />
            </fieldset>
          </div>

          {transferMode === 'gradient' && (
            <div className="hplc-gradient-editor">
              <div className="hplc-gradient-head">
                <span className="field-label">{t('analytical.hplcGradientTable')}</span>
                <button type="button" className="ghost" onClick={addGradientRow}>
                  <Icons.add />
                  <span>{t('analytical.hplcAddStep')}</span>
                </button>
              </div>
              <table className="series-table hplc-gradient-input-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">{t('analytical.hplcColTimeMin')}</th>
                    <th scope="col">{t('analytical.hplcColPctB')}</th>
                    <th scope="col" className="sr-only">{t('analytical.hplcRemoveStep')}</th>
                  </tr>
                </thead>
                <tbody>
                  {gradientRows.map((row, idx) => (
                    <tr key={idx}>
                      <th scope="row">{idx + 1}</th>
                      <td>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={row.timeMin}
                          aria-label={`${t('analytical.hplcColTimeMin')} ${idx + 1}`}
                          onChange={(e) => updateGradientRow(idx, 'timeMin', e.target.value)}
                          style={{ fontFamily: 'var(--font-num)' }}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={row.pctB}
                          aria-label={`${t('analytical.hplcColPctB')} ${idx + 1}`}
                          onChange={(e) => updateGradientRow(idx, 'pctB', e.target.value)}
                          style={{ fontFamily: 'var(--font-num)' }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => removeGradientRow(idx)}
                          disabled={gradientRows.length <= 2}
                          aria-label={t('analytical.hplcRemoveStep')}
                          title={t('analytical.hplcRemoveStep')}
                        >
                          <Icons.remove />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <button className="primary" onClick={run}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}

      {out?.mode === 'equilibrium' && (
        <>
          {/*
            * A stalled solve is not a result. The residual is printed with it
            * because "did not converge" without a number gives the user no way
            * to tell a near miss from a system that is not solving at all.
            */}
          {out.res.converged ? (
            <>
              <Result
                /*
                 * fmtSci rather than fmt: a speciation answer has no lower
                 * bound. The dominant species in the AgCl-in-water preset is
                 * 1.3e-5 M, and a system with a smaller Ksp would put it far
                 * lower; `fmt` would print 0.0000 for a number that is the
                 * entire point of the calculation. The guard in
                 * `test/ui-strings.test.mjs` caught this exact line.
                 */
                value={fmtSci(out.res.species[0]?.conc, 4)}
                unit="mol/L"
                note={t('analytical.eqNote', {
                  species: out.res.species[0]?.label ?? '',
                  ph: fmt(out.res.ph, 2),
                })}
                worked={worked} workedLabel={t('common.worked')}
                rows={[
                  ...out.res.species.slice(0, 6).map((s) => [
                    s.label,
                    `${fmtSci(s.conc, 3)} mol/L`,
                  ]),
                  [
                    t('analytical.eqSolids'),
                    out.res.solids.filter((s) => s.present).length > 0
                      ? out.res.solids.filter((s) => s.present)
                        .map((s) => `${s.id} ${fmtSci(s.precipitated, 3)} mol/L`).join('、')
                      : t('analytical.eqNoSolid'),
                  ],
                ]}
              />
              {/*
                * The charge imbalance is reported as a figure, never as a
                * warning, and the first version of this got that wrong.
                *
                * A fixed-pH speciation cannot be electrically neutral in
                * general. The model supplies no counter-ion, and holding the
                * pH constant means whatever charge the solution carries is
                * balanced by an acid or base the model never sees — so a
                * non-zero imbalance is a property of the *method*, not a
                * mistake in the input. Warning about it would tell the user to
                * fix something that is not broken.
                *
                * The figure is still worth showing, because it does bound what
                * the model is claiming: 0.033 mol/L of excess cation means the
                * answer describes a solution that would need that much
                * hydroxide (or a counter-ion) to exist, and a reader comparing
                * against a real preparation should know that.
                */}
              <div className="hint">{t('analytical.eqChargeBalance', {
                value: fmtSci(out.res.chargeBalance, 3),
              })}</div>
            </>
          ) : (
            <Err>{t('analytical.equilibriumNotConverged', {
              residual: fmtSci(out.res.residual, 3),
            })}</Err>
          )}
          <div className="hint">{out.preset.source}</div>
        </>
      )}

      {out?.mode === 'edta' && (
        <>
          <Result
            value={fmt(out.tit.sampleMm, 5)}
            unit="mmol/L"
            note={t('analytical.edtaNote', { logK: fmt(out.cond.conditionalLogK, 3) })}
            worked={worked} workedLabel={t('common.worked')}
            rows={[
              [t('analytical.logK'), fmt(out.cond.logK, 3)],
              [t('analytical.alphaY'), fmtSci(out.cond.alpha, 4)],
              [t('analytical.conditionalLogK'), fmt(out.cond.conditionalLogK, 3)],
              [t('analytical.moles'), `${fmtSci(out.tit.molesMetal, 4)} mol`],
              ...(out.tit.massConcGPerL !== undefined
                ? [[t('analytical.massConc'), `${fmtSci(out.tit.massConcGPerL, 5)} g/L`]]
                : []),
            ]}
          />
          {!out.cond.sharp && <Warn>{t('analytical.notSharp', { logK: fmt(out.cond.conditionalLogK, 3) })}</Warn>}
          {!out.cond.valid && <Warn>{t('analytical.phTooHigh')}</Warn>}
        </>
      )}

      {out?.mode === 'redox' && (
        <>
          <Result
            value={fmt(out.eq.potential, 4)}
            unit="V"
            note={t('analytical.redoxNote', {
              n1: out.eq.electrons1, n2: out.eq.electrons2,
            })}
            worked={worked} workedLabel={t('common.worked')}
            rows={[
              [t('analytical.naiveMean'), `${fmt(out.eq.naiveMean, 4)} V`],
              [t('analytical.difference'), `${fmt((out.eq.potential - out.eq.naiveMean) * 1000, 4)} mV`],
            ]}
          />
          {!out.eq.symmetric && <Warn>{t('analytical.asymmetric')}</Warn>}
        </>
      )}

      {out?.mode === 'gravimetric' && (
        <>
          <Result
            value={fmt(out.pct.percent, 5)}
            unit="%"
            note={t('analytical.gravimetricNote', { ratio: out.f.ratio })}
            worked={worked} workedLabel={t('common.worked')}
            rows={[
              [t('analytical.factor'), fmt(out.f.factor, 6)],
              [t('analytical.analyteMass'), `${fmtSci(out.pct.analyteMassG, 6)} g`],
              [t('analytical.mSought'), `${fmt(out.f.molarMassSought, 4)} g/mol`],
              [t('analytical.mWeighed'), `${fmt(out.f.molarMassWeighed, 4)} g/mol`],
            ]}
          />
        </>
      )}

      {out?.mode === 'recovery' && (
        <>
          <Result
            value={fmt(out.spike.recovery, 4)}
            unit="%"
            note={out.spike.acceptable ? t('analytical.recoveryOk') : t('analytical.recoveryBad')}
            worked={worked} workedLabel={t('common.worked')}
            rows={[
              [t('analytical.found'), fmt(out.spike.found, 5)],
              [t('analytical.added'), fmt(out.spike.added, 5)],
              [t('analytical.recoveryMean'), `${fmt(out.bias.mean, 5)}%`],
              [t('analytical.recoverySd'), `${fmt(out.bias.sd, 5)}%`],
            ]}
          />
          {out.bias.biased
            ? (
              <Warn>
                {t('analytical.biasFound', {
                  bias: fmt(out.bias.percentBias, 3),
                  t: fmt(out.bias.t, 4),
                  crit: fmt(out.bias.critical, 4),
                })}
              </Warn>
            )
            : <div className="hint">{t('analytical.noBias', { t: fmt(out.bias.t, 4) })}</div>}
        </>
      )}

      {out?.mode === 'lod' && (
        <>
          <Result
            value={fmtSci(out.lod.lod, 4)}
            unit={t('analytical.concUnit')}
            note={t('analytical.lodNote', { loq: fmtSci(out.lod.loq, 4) })}
            worked={worked} workedLabel={t('common.worked')}
            rows={[
              [t('analytical.blankMean'), fmtSci(out.lod.blankMean, 4)],
              [t('analytical.blankSd'), fmtSci(out.lod.blankSd, 4)],
              [t('analytical.nBlanks'), String(out.lod.n)],
            ]}
          />
          {!out.lod.replicatesAdequate && <Warn>{t('analytical.fewBlanks', { n: out.lod.n })}</Warn>}
          {!out.lod.slopeSupported && <Warn>{t('analytical.slopeUnsupported')}</Warn>}
          {out.lod.note === 'zeroBlankSpread' && <Warn>{t('analytical.zeroSpread')}</Warn>}
        </>
      )}

      {out?.mode === 'chromatography' && (
        <>
          <Result
            value={fmt(out.res.resolution, 4)}
            note={out.res.baselineResolved
              ? t('analytical.resolved')
              : out.res.marginal ? t('analytical.marginal') : t('analytical.merged')}
            worked={worked} workedLabel={t('common.worked')}
            rows={[
              [t('analytical.plates'), fmt(out.plates.plates, 0)],
              [t('analytical.t1'), fmt(n(t1), 4)],
              [t('analytical.t2'), fmt(n(t2), 4)],
            ]}
          />
          {!out.res.baselineResolved && <Warn>{t('analytical.notResolved')}</Warn>}
        </>
      )}

      {out?.mode === 'hplcTransfer' && (() => {
        const res = out.res;
        const deltaSign = res.lDpChangePct >= 0 ? '+' : '';
        const metricsRows = [
          ...(res.isocraticFlowRange
            ? [[
              t('analytical.hplcIsocraticRange'),
              `${fmt(res.isocraticFlowRange.min, 3)} – ${fmt(res.isocraticFlowRange.max, 3)} mL/min`,
            ]]
            : []),
          [t('analytical.hplcScaledF2'), `${fmt(res.scaledF2, 3)} mL/min`],
          [t('analytical.hplcVinj2'), `${fmtSci(res.vinj2, 3)} µL`],
          [
            t('analytical.hplcRunTime2'),
            `${fmt(res.effectiveRunTime2, 2)} min (${fmt(res.speedupFactor, 2)}×)`,
          ],
          [
            t('analytical.hplcPressureRatio'),
            `${fmt(res.pressureRatio, 2)}×${res.highPressureWarning ? ` (${t('analytical.hplcHighPressureTag')})` : ''}`,
          ],
          [
            t('analytical.hplcSolventSaved'),
            `${fmtSci(res.solventSavedMl, 3)} mL (${fmt(res.solventSavedPct, 1)}%)`,
          ],
          [
            t('analytical.hplcVoidVolumes'),
            `${fmtSci(res.vm1, 3)} → ${fmtSci(res.vm2, 3)} mL`,
          ],
          ...(res.dwellDeltaMin !== null
            ? [[
              t('analytical.hplcDwellDelta'),
              `${res.dwellDeltaMin >= 0 ? '+' : ''}${fmt(res.dwellDeltaMin, 3)} min`,
            ]]
            : []),
        ];

        const { w: svgW, h: svgH, pad } = HPLC_SVG;
        const plotW = svgW - pad.l - pad.r;
        const plotH = svgH - pad.t - pad.b;
        const origPts = out.origGradient ?? [];
        const scaledPts = res.scaledGradient ?? [];
        const xMax = Math.max(
          res.effectiveRunTime1,
          res.effectiveRunTime2,
          ...origPts.map((p) => p.timeMin),
          ...scaledPts.map((p) => p.timeMin),
          1,
        );
        const xTicks = niceTicks(xMax, 5);
        const xDomainMax = Math.max(xMax, xTicks[xTicks.length - 1] ?? xMax);
        const xOf = (tVal) => pad.l + (tVal / xDomainMax) * plotW;
        const yOf = (pctVal) => pad.t + plotH - (pctVal / 100) * plotH;
        const pathOf = (pts) => pts
          .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.timeMin).toFixed(2)},${yOf(p.pctB).toFixed(2)}`)
          .join(' ');
        const yTicks = [0, 25, 50, 75, 100];

        return (
          <>
            <div className="hplc-badge-row">
              <span className={`usp-badge ${res.usp621Pass ? 'is-pass' : 'is-warn'}`}>
                {res.usp621Pass ? <Icons.check /> : <Icons.warning />}
                <span>
                  {t(res.usp621Pass ? 'analytical.hplcUspPass' : 'analytical.hplcUspWarn')}
                  {' · L/dp '}
                  {`${fmt(res.lDp1, 0)} → ${fmt(res.lDp2, 0)} (${deltaSign}${fmt(res.lDpChangePct, 1)}%)`}
                </span>
              </span>
              {res.highPressureWarning && (
                <span className="usp-badge is-warn">
                  <Icons.warning />
                  <span>{t('analytical.hplcHighPressureBadge', { ratio: fmt(res.pressureRatio, 2) })}</span>
                </span>
              )}
            </div>

            <Result
              value={fmt(res.F2, 3)}
              unit="mL/min"
              note={t('analytical.hplcNote', {
                time1: fmt(res.effectiveRunTime1, 2),
                time2: fmt(res.effectiveRunTime2, 2),
                speedup: fmt(res.speedupFactor, 2),
              })}
              rows={metricsRows}
              worked={worked}
              workedLabel={t('common.worked')}
            />

            {!res.usp621Pass && (
              <Warn>
                {t('analytical.hplcUspOutOfRange', {
                  pct: `${deltaSign}${fmt(res.lDpChangePct, 1)}%`,
                })}
              </Warn>
            )}
            {res.highPressureWarning && (
              <Warn>
                {t('analytical.hplcHighPressureWarn', { ratio: fmt(res.pressureRatio, 2) })}
              </Warn>
            )}
            {res.dwellWarning && (
              <Warn>
                {t('analytical.hplcDwellWarn', { delta: fmt(res.dwellDeltaMin, 3) })}
              </Warn>
            )}

            {scaledPts.length >= 2 && (
              <div className="result">
                <div className="result-note">{t('analytical.hplcScaledGradientTitle')}</div>
                <table className="series-table">
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">{t('analytical.hplcColOrigTime')}</th>
                      <th scope="col">{t('analytical.hplcColScaledTime')}</th>
                      <th scope="col">{t('analytical.hplcColPctB')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scaledPts.map((step, idx) => (
                      <tr key={idx}>
                        <th scope="row">{idx + 1}</th>
                        <td style={{ fontFamily: 'var(--font-num)' }}>
                          {`${fmt(origPts[idx]?.timeMin ?? 0, 2)} min`}
                        </td>
                        <td style={{ fontFamily: 'var(--font-num)' }}>
                          {`${fmt(step.timeMin, 2)} min`}
                        </td>
                        <td style={{ fontFamily: 'var(--font-num)' }}>
                          {`${fmt(step.pctB, 1)}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <figure className="diagram">
                  <svg
                    ref={hplcSvgRef}
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="diagram-svg"
                    role="img"
                    aria-label={t('analytical.hplcDiagramTitle')}
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <g className="diagram-key">
                      <line
                        x1={pad.l}
                        y1={16}
                        x2={pad.l + 22}
                        y2={16}
                        className="diagram-line diagram-line-alt"
                      />
                      <text x={pad.l + 28} y={19}>
                        {t('analytical.hplcLegendOriginal', { time: fmt(res.effectiveRunTime1, 1) })}
                      </text>
                      <line
                        x1={pad.l + plotW * 0.5}
                        y1={16}
                        x2={pad.l + plotW * 0.5 + 22}
                        y2={16}
                        className="diagram-line"
                      />
                      <text x={pad.l + plotW * 0.5 + 28} y={19}>
                        {t('analytical.hplcLegendScaled', { time: fmt(res.effectiveRunTime2, 1) })}
                      </text>
                    </g>

                    {yTicks.slice(1).map((pctVal) => (
                      <line
                        key={`gy-${pctVal}`}
                        x1={pad.l}
                        y1={yOf(pctVal)}
                        x2={pad.l + plotW}
                        y2={yOf(pctVal)}
                        stroke="var(--border)"
                        strokeWidth="1"
                        strokeDasharray="2 3"
                      />
                    ))}

                    <g className="diagram-axis">
                      <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} />
                      <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} />
                      {xTicks.map((tVal) => (
                        <g key={`xt-${tVal}`}>
                          <line x1={xOf(tVal)} y1={pad.t + plotH} x2={xOf(tVal)} y2={pad.t + plotH + 4} />
                          <text x={xOf(tVal)} y={pad.t + plotH + 15} textAnchor="middle">
                            {fmt(tVal, 1)}
                          </text>
                        </g>
                      ))}
                      {yTicks.map((pctVal) => (
                        <g key={`yt-${pctVal}`}>
                          <line x1={pad.l - 4} y1={yOf(pctVal)} x2={pad.l} y2={yOf(pctVal)} />
                          <text x={pad.l - 7} y={yOf(pctVal) + 3} textAnchor="end">
                            {pctVal}
                          </text>
                        </g>
                      ))}
                      <text x={pad.l + plotW / 2} y={svgH - 8} textAnchor="middle" className="diagram-axis-label">
                        {t('analytical.hplcAxisTime')}
                      </text>
                      <text
                        x={14}
                        y={pad.t + plotH / 2}
                        textAnchor="middle"
                        className="diagram-axis-label"
                        transform={`rotate(-90 14 ${pad.t + plotH / 2})`}
                      >
                        {t('analytical.hplcAxisPctB')}
                      </text>
                    </g>

                    <path d={pathOf(origPts)} className="diagram-line diagram-line-alt" />
                    <path d={pathOf(scaledPts)} className="diagram-line" />

                    {origPts.map((p, idx) => (
                      <circle
                        key={`op-${idx}`}
                        cx={xOf(p.timeMin)}
                        cy={yOf(p.pctB)}
                        r="2.8"
                        fill="var(--surface-2)"
                        stroke="var(--text-mid)"
                        strokeWidth="1.4"
                      />
                    ))}
                    {scaledPts.map((p, idx) => (
                      <circle
                        key={`sp-${idx}`}
                        cx={xOf(p.timeMin)}
                        cy={yOf(p.pctB)}
                        r="3"
                        fill="var(--accent)"
                      />
                    ))}
                  </svg>
                  <div className="diagram-foot">
                    <figcaption className="diagram-caption">
                      {t('analytical.hplcDiagramCaption')}
                    </figcaption>
                  </div>
                  <DiagramToolbar
                    svgRef={hplcSvgRef}
                    filenameBase="hplc-gradient-transfer"
                    title={t('analytical.hplcDiagramTitle')}
                    theme={theme}
                  />
                </figure>
              </div>
            )}
          </>
        );
      })()}
    </Card>
  );
}
