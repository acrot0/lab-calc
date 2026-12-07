import React, { useMemo, useState } from 'react';
import { arrhenius, concentrationAt, crossoverTemperature, degreeOfDissociation, equilibriumConstant, eutectic, fitOrder, gibbsEnergy, halfLife, molarConductivity, ostwaldDilutionLaw } from '../../core/physical-electro';
import { WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const MODES = ['kinetics', 'arrhenius', 'conductivity', 'thermo', 'phase'];

function parsePairs(text) {
  const pairs = [], bad = [];
  for (const line of String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(/[\s,;]+/).filter(Boolean);
    const [a, b] = parts.map(Number);
    if (parts.length === 2 && Number.isFinite(a) && Number.isFinite(b)) pairs.push([a, b]); else bad.push(line);
  }
  return { pairs, bad };
}

function parseComponent(text) {
  const parts = String(text).split(/[\s,;]+/).filter(Boolean).map(Number);
  if (parts.length < 2 || !parts.every(Number.isFinite)) throw Object.assign(new Error('bad'), { code: 'phaseComponentMissing', params: { name: 'A/B' } });
  return parts;
}

function buildPhaseSpec(eu, t) {
  if (!eu?.exists || !eu.curve?.length) return null;
  const toC = (k) => k - 273.15, xE = eu.xA, tE = eu.eutecticTempC;
  const liqB = [{ x: 0, y: eu.b.meltingC }, ...eu.curve.filter((p) => p.xA > 0 && p.xA < xE && Number.isFinite(p.tB)).map((p) => ({ x: p.xA, y: toC(p.tB) })), { x: xE, y: tE }];
  const liqA = [{ x: xE, y: tE }, ...eu.curve.filter((p) => p.xA > xE && p.xA < 1 && Number.isFinite(p.tA)).map((p) => ({ x: p.xA, y: toC(p.tA) })), { x: 1, y: eu.a.meltingC }];
  const metaB = eu.curve.filter((p) => p.xA >= xE && Number.isFinite(p.tB)).map((p) => ({ x: p.xA, y: toC(p.tB) }));
  const metaA = eu.curve.filter((p) => p.xA <= xE && Number.isFinite(p.tA)).map((p) => ({ x: p.xA, y: toC(p.tA) }));
  return {
    title: t('physical.mode_phase'), xLabel: 'x_A', yLabel: 'T', yUnit: '°C', xDomain: [0, 1],
    series: [
      { id: 'liq-b', label: `${eu.b.label} (Tm=${fmt(eu.b.meltingC, 2)} °C)`, kind: 'line', data: liqB },
      { id: 'liq-a', label: `${eu.a.label} (Tm=${fmt(eu.a.meltingC, 2)} °C)`, kind: 'line', data: liqA },
      ...(metaB.length > 1 ? [{ id: 'meta-b', label: `${eu.b.label} (metastable)`, kind: 'line', dashed: true, strokeWidth: 1.4, data: metaB }] : []),
      ...(metaA.length > 1 ? [{ id: 'meta-a', label: `${eu.a.label} (metastable)`, kind: 'line', dashed: true, strokeWidth: 1.4, data: metaA }] : []),
      { id: 'eutectic', label: t('physical.eutecticLabel', { temp: fmt(tE, 2) }), kind: 'scatter', data: [{ x: 0, y: eu.b.meltingC }, { x: xE, y: tE }, { x: 1, y: eu.a.meltingC }] },
    ],
    referenceLines: [{ axis: 'y', value: tE, label: `T_E = ${fmt(tE, 2)} °C` }, { axis: 'x', value: xE, label: `x_A = ${fmt(xE, 3)}` }],
  };
}

export default function PhysicalTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    mode: restored?.mode ?? 'kinetics',
    kinPoints: restored?.kinPoints ?? '0, 1.00\n10, 0.82\n20, 0.67\n30, 0.55\n40, 0.45',
    kinTime: restored?.kinTime ?? '60',
    arrPoints: restored?.arrPoints ?? '20, 0.0012\n30, 0.0035\n40, 0.0094\n50, 0.0235',
    condConc: restored?.condConc ?? '0.001',
    condKappa: restored?.condKappa ?? '0.0486',
    limiting: restored?.limiting ?? '390.7',
    deltaH: restored?.deltaH ?? '-50',
    deltaS: restored?.deltaS ?? '-100',
    tempC: restored?.tempC ?? '25',
    compA: restored?.compA ?? '80.2, 19.0',
    compB: restored?.compB ?? '5.5, 9.87',
  }));
  const [err, setErr] = useState(null);
  const [out, setOut] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));

  const parsedKin = useMemo(() => parsePairs(f.kinPoints), [f.kinPoints]);
  const parsedArr = useMemo(() => parsePairs(f.arrPoints), [f.arrPoints]);
  const modeError = f.mode === 'kinetics' && parsedKin.bad.length ? t('physical.badLines', { lines: parsedKin.bad.join(' / ') })
    : f.mode === 'arrhenius' && parsedArr.bad.length ? t('physical.badLines', { lines: parsedArr.bad.join(' / ') }) : null;

  function run() {
    try {
      const { mode } = f;
      let res;
      if (mode === 'kinetics') {
        const pts = parsedKin.pairs.map(([tt, c]) => ({ t: tt, c })), fit = fitOrder(pts);
        res = { mode, fit, at: concentrationAt({ order: fit.order, k: fit.k, initial: pts[0].c, time: n(f.kinTime) }), tHalf: halfLife({ order: fit.order, k: fit.k, initial: pts[0].c }), record: { order: fit.order, k: fit.k, r2: fit.r2 } };
      } else if (mode === 'arrhenius') {
        const fit = arrhenius(parsedArr.pairs.map(([tc, k]) => ({ tempC: tc, k })));
        res = { mode, fit, record: { EaKJ: fit.EaKJ, r2: fit.r2 } };
      } else if (mode === 'conductivity') {
        const mc = molarConductivity({ conductivityMsPerCm: n(f.condKappa), concMolPerL: n(f.condConc) });
        const dis = degreeOfDissociation({ lambda: mc.lambda, limiting: n(f.limiting) });
        const ost = dis.valid && !dis.complete ? ostwaldDilutionLaw({ alpha: dis.alpha, conc: n(f.condConc) }) : null;
        res = { mode, mc, dis, ost, record: { lambda: mc.lambda, alpha: dis.alpha } };
      } else if (mode === 'thermo') {
        const g = gibbsEnergy({ deltaH: n(f.deltaH), deltaS: n(f.deltaS), tempC: n(f.tempC) });
        const cross = crossoverTemperature({ deltaH: n(f.deltaH), deltaS: n(f.deltaS) });
        const eq = equilibriumConstant({ deltaG: g.deltaG, tempC: n(f.tempC) });
        res = { mode, g, cross, eq, record: { deltaG: g.deltaG, K: eq.K } };
      } else {
        const [mA, fA] = parseComponent(f.compA), [mB, fB] = parseComponent(f.compB);
        const eu = eutectic({ a: { label: 'A', meltingC: mA, fusionKJ: fA }, b: { label: 'B', meltingC: mB, fusionKJ: fB } });
        res = { mode, eu, record: eu.exists ? { eutecticC: eu.eutecticTempC, xA: eu.xA } : {} };
      }
      setOut(res); setErr(null);
      saveRecord({ kind: 'physical', inputs: { mode }, outputs: res.record ?? {}, summary: recordSummary({ kind: 'physical', inputs: { mode }, outputs: res.record ?? {} }, t) });
    } catch (e) { setErr(errorMessage(e, t)); setOut(null); }
  }

  const worked = useMemo(() => {
    if (!out) return [];
    if (out.mode === 'kinetics') return [
      { term: t('common.formula'), value: t('common.worked_KineticsOrder', { order: out.fit.order }) },
      { term: t('physical.k'), value: t('common.worked_KineticsRate', { k: fmtSci(out.fit.k, 4), order: out.fit.order }) },
      { term: t('physical.halfLife'), value: t('common.worked_KineticsHalfLife', { half: fmt(out.tHalf, 4), unit: t('physical.timeUnit') }) },
      { term: `t = ${fmt(n(f.kinTime), 4)}`, value: t('common.worked_KineticsExtrapolate', { time: fmtSci(n(f.kinTime), 4), conc: fmtSci(out.at.conc, 5), unit: t('physical.concUnit'), r2: fmt(out.fit.r2, 5) }) },
    ];
    if (out.mode === 'arrhenius') return [
      { term: t('common.formula'), value: t('common.worked_ArrheniusLinear') },
      { term: t('physical.k'), value: t('common.worked_ArrheniusSlope', { slope: fmtSci(out.fit.slope, 4), ea: fmt(out.fit.EaKJ, 4) }) },
      { term: t('physical.preExponential'), value: t('common.worked_ArrheniusIntercept', { lnA: fmt(out.fit.lnA, 5), A: fmtSci(out.fit.A, 4) }) },
      { term: t('physical.tempSpan'), value: t('common.worked_ArrheniusSpan', { span: fmt(out.fit.tempSpanC, 3), n: out.fit.n }) },
    ];
    if (out.mode === 'conductivity') return [
      {
        term: t('common.formula'),
        value: t('common.worked_CondLambda', {
          kappa: fmtSci(out.mc.kappaSPerCm, 6),
          conc: fmtSci(n(f.condConc), 5),
          lambda: fmtSci(out.mc.lambda, 5),
        }),
      },
      { term: t('physical.alpha'), value: t('common.worked_CondAlpha', { lambda: fmt(out.mc.lambda, 5), limiting: fmt(n(f.limiting), 5), percent: fmt(out.dis.percent, 4) }) },
      ...(out.ost ? [{ term: t('physical.ka'), value: t('common.worked_CondKa', { conc: fmtSci(n(f.condConc), 5), alpha: fmt(out.dis.alpha, 5), ka: fmtSci(out.ost.Ka, 4) }) }] : []),
    ];
    if (out.mode === 'thermo') return [
      { term: t('common.formula'), value: t('common.worked_ThermoGibbs', { dh: fmt(n(f.deltaH), 5), temp: fmt(out.g.tempK, 4), ds: fmt(n(f.deltaS), 5), dg: fmt(out.g.deltaG, 4) }) },
      { term: t('physical.entropyTerm'), value: t('common.worked_ThermoEntropyTerm', { temp: fmt(out.g.tempK, 4), ds: fmt(n(f.deltaS), 5), term: fmt(out.g.entropyTermKJ, 4) }) },
      { term: t('physical.driving'), value: t('common.worked_ThermoDriving', { dh: fmt(Math.abs(n(f.deltaH)), 4), term: fmt(Math.abs(out.g.entropyTermKJ), 4), which: t(`physical.driving_${out.g.driving}`) }) },
      { term: t('physical.k'), value: t('common.worked_ThermoK', { dg: fmt(out.g.deltaG, 4), temp: fmt(out.g.tempK, 4), K: fmtSci(out.eq.K, 4) }) },
      ...(out.cross.exists ? [{ term: t('physical.crossover'), value: t('common.worked_ThermoCrossover', { dh: fmt(n(f.deltaH), 5), ds: fmt(n(f.deltaS), 5), temp: fmt(out.cross.tempK ?? 0, 4), tempC: fmt(out.cross.tempC, 4) }) }] : []),
    ];
    return out.mode === 'phase' && out.eu.exists ? [
      { term: t('common.formula'), value: t('common.worked_EutecticLines', { ta: fmt(out.eu.a.meltingC, 4), tb: fmt(out.eu.b.meltingC, 4) }) },
      { term: t('physical.eutecticLabel', { temp: fmt(out.eu.eutecticTempC, 4) }), value: t('common.worked_Eutectic', { xa: fmt(out.eu.xA, 4), temp: fmt(out.eu.eutecticTempC, 4) }) },
    ] : [];
  }, [out, f, t]);

  const phaseSpec = useMemo(() => (out?.mode === 'phase' ? buildPhaseSpec(out.eu, t) : null), [out, t]);

  const card = out?.mode === 'kinetics' ? {
    title: t('physical.mode_kinetics'), value: fmtSci(out.at.conc, 5), raw: out.at.conc, unit: t('physical.concUnit'),
    note: t('physical.kineticsNote', { order: out.fit.order, r2: fmt(out.fit.r2, 5) }),
    warning: [!out.fit.reliable && t('physical.fitWeak', { r2: fmt(out.fit.r2, 4) }), out.fit.residualPattern?.curved && t('physical.residualCurved'), out.at.exhausted && t('physical.exhausted')].filter(Boolean).join(' · ') || null,
    rows: [{ label: t('physical.order'), value: String(out.fit.order) }, { label: t('physical.k'), value: fmtSci(out.fit.k, 4), raw: out.fit.k }, { label: t('physical.r2'), value: fmt(out.fit.r2, 5), raw: out.fit.r2 }, { label: t('physical.halfLife'), value: fmt(out.tHalf, 4), unit: t('physical.timeUnit'), raw: out.tHalf }],
  } : out?.mode === 'arrhenius' ? {
    title: t('physical.mode_arrhenius'), value: fmt(out.fit.EaKJ, 4), raw: out.fit.EaKJ, unit: t('physical.eaUnit'),
    note: out.fit.EaUncertaintyKJ === null ? t('physical.noUncertainty') : t('physical.eaNote', { unc: fmt(out.fit.EaUncertaintyKJ, 3), span: fmt(out.fit.tempSpanC, 3) }),
    warning: !out.fit.rangeAdequate ? t('physical.rangeNarrow', { span: fmt(out.fit.tempSpanC, 3) }) : null,
    rows: [{ label: t('physical.preExponential'), value: fmtSci(out.fit.A, 4), raw: out.fit.A }, { label: t('physical.r2'), value: fmt(out.fit.r2, 5), raw: out.fit.r2 }, { label: t('physical.tempSpan'), value: fmt(out.fit.tempSpanC, 3), unit: '°C', raw: out.fit.tempSpanC }, { label: t('physical.nPoints'), value: String(out.fit.n) }],
  } : out?.mode === 'conductivity' ? {
    title: t('physical.mode_conductivity'), value: fmt(out.mc.lambda, 5), raw: out.mc.lambda, unit: 'S·cm²/mol', note: t('physical.condNote'),
    warning: !out.dis.valid ? t('physical.alphaInvalid') : null,
    rows: [{ label: t('physical.kappa'), value: fmt(out.mc.kappaSPerCm, 6), unit: 'S/cm', raw: out.mc.kappaSPerCm }, { label: t('physical.alpha'), value: `${fmt(out.dis.percent, 4)}%`, raw: out.dis.percent }, ...(out.ost ? [{ label: t('physical.ka'), value: fmtSci(out.ost.Ka, 4), raw: out.ost.Ka }, { label: t('physical.pka'), value: fmt(out.ost.pKa, 4), raw: out.ost.pKa }] : [])],
  } : out?.mode === 'thermo' ? {
    title: t('physical.mode_thermo'), value: fmt(out.g.deltaG, 4), raw: out.g.deltaG, unit: 'kJ/mol',
    note: out.g.spontaneous ? t('physical.spontaneous') : t('physical.notSpontaneous'),
    warning: out.cross.exists ? (out.cross.direction === 'spontaneousAbove' ? t('physical.crossAbove', { temp: fmt(out.cross.tempC, 4) }) : t('physical.crossBelow', { temp: fmt(out.cross.tempC, 4) })) : t('physical.crossNone'),
    rows: [{ label: t('physical.entropyTerm'), value: fmt(out.g.entropyTermKJ, 4), unit: 'kJ/mol', raw: out.g.entropyTermKJ }, { label: t('physical.driving'), value: t(`physical.driving_${out.g.driving}`) }, { label: t('physical.k'), value: fmtSci(out.eq.K, 4), raw: out.eq.K }, ...(out.cross.exists ? [{ label: t('physical.crossover'), value: fmt(out.cross.tempC, 4), unit: '°C', raw: out.cross.tempC }] : [])],
  } : out?.mode === 'phase' && out.eu.exists ? {
    title: t('physical.mode_phase'), value: fmt(out.eu.eutecticTempC, 4), raw: out.eu.eutecticTempC, unit: '°C',
    note: t('physical.eutecticNote', { x: fmt(out.eu.xA * 100, 3), xb: fmt(out.eu.xB * 100, 3) }),
    rows: [{ label: t('physical.meltingA'), value: fmt(out.eu.a.meltingC, 4), unit: '°C', raw: out.eu.a.meltingC }, { label: t('physical.meltingB'), value: fmt(out.eu.b.meltingC, 4), unit: '°C', raw: out.eu.b.meltingC }],
  } : null;

  return (
    <div className="lc-workbench" data-has-output={Boolean(out || err || modeError) ? 'true' : 'false'}>
      <WorkbenchForm title={t('tabs.physical')} headerAction={<ApparatusArt tab="physical" size={36} />} actions={<button type="button" className="lc-btn lc-btn--primary primary" onClick={run} disabled={Boolean(modeError)}>{t('common.calc')}</button>}>
        <div className="lc-form-grid">
          <FieldControl kind="select" id="physical-mode" label={t('physical.mode')} value={f.mode} onChange={(v) => { setF((s) => ({ ...s, mode: v })); setOut(null); setErr(null); }} fullWidth options={MODES.map((m) => ({ value: m, label: t(`physical.mode_${m}`) }))} />
          {f.mode === 'kinetics' && <><FieldControl kind="textarea" label={t('physical.concTime')} value={f.kinPoints} onChange={set('kinPoints')} rows={5} fullWidth hint={t('physical.concTimeHint')} error={parsedKin.bad.length ? t('physical.badLines', { lines: parsedKin.bad.join(' / ') }) : null} /><FieldControl kind="number" label={t('physical.predictAt')} value={f.kinTime} onChange={set('kinTime')} min="0" fullWidth /></>}
          {f.mode === 'arrhenius' && <FieldControl kind="textarea" label={t('physical.tempRate')} value={f.arrPoints} onChange={set('arrPoints')} rows={4} fullWidth hint={t('physical.tempRateHint')} error={parsedArr.bad.length ? t('physical.badLines', { lines: parsedArr.bad.join(' / ') }) : null} />}
          {f.mode === 'conductivity' && <><FieldControl kind="number" label={t('physical.conductivity')} value={f.condKappa} onChange={set('condKappa')} min="0" hint={t('physical.conductivityHint')} /><FieldControl kind="number" label={t('physical.concMol')} value={f.condConc} onChange={set('condConc')} min="0" /><FieldControl kind="number" label={t('physical.limiting')} value={f.limiting} onChange={set('limiting')} min="0" hint={t('physical.limitingHint')} fullWidth /></>}
          {f.mode === 'thermo' && <><FieldControl kind="number" label={t('physical.deltaH')} value={f.deltaH} onChange={set('deltaH')} hint={t('physical.deltaHHint')} /><FieldControl kind="number" label={t('physical.deltaS')} value={f.deltaS} onChange={set('deltaS')} hint={t('physical.deltaSHint')} /><FieldControl kind="number" label={t('physical.temp')} value={f.tempC} onChange={set('tempC')} fullWidth /></>}
          {f.mode === 'phase' && <><FieldControl kind="text" label={t('physical.componentA')} value={f.compA} onChange={set('compA')} hint={t('physical.componentHint')} /><FieldControl kind="text" label={t('physical.componentB')} value={f.compB} onChange={set('compB')} hint={t('physical.componentHint')} /></>}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {modeError && <div className="lc-banner lc-banner--err msg-err" role="alert">{modeError}</div>}
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {card && <ResultCard {...card} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {out?.mode === 'phase' && !out.eu.exists && <div className="lc-banner lc-banner--warn" role="status">{t('physical.noEutectic')}</div>}
        {phaseSpec && <div className="lc-plot-wrap"><PlotToolbar spec={phaseSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...phaseSpec} height={290} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
        {!out && !err && !modeError && <div className="lc-empty"><ApparatusArt tab="physical" size={56} /></div>}
      </WorkbenchOutput>
    </div>
  );
}
