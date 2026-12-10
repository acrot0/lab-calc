import { computeMonteCarlo } from '../../runtime/heavy-jobs';
import { useLiveCalculation } from '../use-background-job.mjs';
import { useMemo, useState } from 'react';
import { molarMassUncertainty, productUncertainty, quantity, relativeUncertainty, roundPair, significantFigures, sumUncertainty } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget, SciPlot, PlotToolbar } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const MODES = ['molarMass', 'propagate', 'weigh'];

function parseTerms(text) {
  const terms = [], bad = [];
  for (const line of String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(/[\s,;]+/).filter(Boolean);
    const group = parts.length && parts[parts.length - 1].startsWith('@') && parts[parts.length - 1].length > 1 ? parts.pop().slice(1) : null;
    const numeric = parts.filter((p) => Number.isFinite(Number(p)));
    if (numeric.length < 1) { bad.push(line); continue; }
    const hasLabel = numeric.length < parts.length;
    const nums = parts.slice(hasLabel ? 1 : 0).map(Number);
    terms.push({ label: hasLabel ? parts[0] : null, group, value: nums[0], unc: nums[1] ?? 0, power: nums[2] ?? 1, factor: 1 });
  }
  return { terms, bad };
}

function buildGroupCorrelation(terms) {
  return terms.some((x) => x.group) ? terms.map((a, i) => terms.map((b, j) => (i === j || (a.group && a.group === b.group) ? 1 : 0))) : null;
}

export default function UncertaintyTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    mode: restored?.mode ?? 'molarMass',
    formula: restored?.formula ?? 'NaCl',
    op: restored?.op ?? 'product',
    termText: restored?.termText ?? 'mass, 5.844, 0.001\nvolume, 250, 0.15',
    scaleFactor: restored?.scaleFactor ?? '1',
    targetMass: restored?.targetMass ?? '5.844',
    balanceUnc: restored?.balanceUnc ?? '0.001',
    volumeMl: restored?.volumeMl ?? '250',
    volumeUnc: restored?.volumeUnc ?? '0.15',
    mcEnabled: false,
    mcTrials: '20000',
  }));
  const [edited, setEdited] = useState(false);
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);
  const set = (k) => (v) => {
    if (k !== 'mcEnabled' && k !== 'mcTrials') setEdited(true);
    setF((s) => ({ ...s, [k]: v }));
  };

  const parsed = useMemo(() => parseTerms(f.termText), [f.termText]);
  const mmLive = useMemo(() => {
    if (!f.formula.trim()) return null;
    try { return molarMassUncertainty(f.formula.trim()); } catch { return null; }
  }, [f.formula]);

  function run() {
    try {
      const { mode, op } = f;
      let res;
      if (mode === 'molarMass') {
        const r = molarMassUncertainty(f.formula.trim());
        res = { mode, mm: r, record: { molarMass: r.molarMass, unc: r.unc } };
      } else if (mode === 'propagate') {
        const terms = parsed.terms.map((x) => ({ label: x.label, value: x.value, unc: x.unc, power: x.power, group: x.group }));
        const factor = n(f.scaleFactor), hasGroups = terms.some((x) => x.group), opts = hasGroups ? { correlated: true } : {};
        const combined = op === 'sum' ? sumUncertainty(terms, opts) : productUncertainty(terms, { factor, ...opts });
        const independent = hasGroups ? (op === 'sum' ? sumUncertainty(terms) : productUncertainty(terms, { factor })) : null;
        res = { mode, op, factor, terms, combined, independent, correlated: hasGroups, groups: [...new Set(terms.map((x) => x.group).filter(Boolean))], relative: relativeUncertainty(combined), quoted: roundPair(combined), record: { value: combined.value, unc: combined.unc } };
      } else {
        const mm = molarMassUncertainty(f.formula.trim() || 'NaCl');
        const mass = quantity(n(f.targetMass), n(f.balanceUnc)), volL = quantity(n(f.volumeMl) / 1000, n(f.volumeUnc) / 1000);
        const conc = productUncertainty([{ value: mass.value, unc: mass.unc }, { value: volL.value, unc: volL.unc, power: -1 }, { value: mm.molarMass, unc: mm.unc, power: -1 }]);
        res = { mode, mm, mass, volL, conc, quoted: roundPair(conc), relative: relativeUncertainty(conc), contributions: [{ key: 'mass', rel: mass.unc / mass.value }, { key: 'volume', rel: volL.unc / volL.value }, { key: 'molarMass', rel: mm.molarMass ? mm.unc / mm.molarMass : 0 }], record: { conc: conc.value, unc: conc.unc } };
      }
      setOut(res); setErr(null); setEdited(false);
      saveRecord({ kind: 'uncertainty', inputs: { mode }, outputs: res.record ?? {}, summary: recordSummary({ kind: 'uncertainty', inputs: { mode }, outputs: res.record ?? {} }, t) });
    } catch (e) { setErr(errorMessage(e, t)); setOut(null); }
  }

  const mcPayload = useMemo(() => {
    if (!f.mcEnabled || edited || !out || out.mode === 'molarMass') return null;
    const options = { trials: Number(f.mcTrials) || 20000, coverage: 0.95, seed: 42 };
    if (out.mode === 'propagate') {
      return {
        ...options, operation: out.op, factor: out.factor,
        inputs: out.terms.map(({ value, unc }) => ({ value, unc, distribution: 'normal' })),
        powers: out.terms.map((term) => term.power ?? 1),
        correlations: buildGroupCorrelation(out.terms),
      };
    }
    return {
      ...options, operation: 'concentration',
      inputs: [{ value: out.mass.value, unc: out.mass.unc }, { value: out.volL.value, unc: out.volL.unc }, { value: out.mm.molarMass, unc: out.mm.unc }],
    };
  }, [f.mcEnabled, f.mcTrials, edited, out]);
  const mcJob = useLiveCalculation('monteCarlo', computeMonteCarlo, mcPayload);
  const mcResult = mcJob.value?.result;

  const mcPlotSpec = useMemo(() => {
    if (!mcResult?.histogram?.length) return null;
    const [lo, hi] = mcResult.shortestInterval;
    return {
      title: t('uiV3.uncMcHistTitle'),
      xLabel: out?.mode === 'weigh' ? 'C' : 'y', xUnit: out?.mode === 'weigh' ? 'mol/L' : undefined, yLabel: t('uiV3.uncMcDensity'),
      series: [{ id: 'mc-hist', label: `N = ${mcResult.trials.toLocaleString()}`, kind: 'area', data: mcResult.histogram.flatMap((b) => [{ x: b.binStart, y: b.density }, { x: b.binEnd, y: b.density }]) }],
      referenceLines: [{ axis: 'x', value: lo, label: '95% lo' }, { axis: 'x', value: mcResult.mean, label: 'μ' }, { axis: 'x', value: hi, label: '95% hi' }],
    };
  }, [mcResult, out, t]);

  const worked = useMemo(() => {
    if (f.mode === 'molarMass') {
      if (!mmLive) return [];
      const squares = mmLive.contributions.map((c) => (c.count * c.atomicUncertainty).toFixed(6)).join(' + ');
      return [
        { term: t('common.formula'), value: t('common.worked_MolarMassUnc') },
        ...mmLive.contributions.map((c) => ({ term: c.element, value: t('common.worked_MolarMassTerm', { element: c.element, count: c.count, atomic: fmtSci(c.atomicUncertainty, 3), contribution: fmtSci(c.count * c.atomicUncertainty, 3) }) })),
        { term: 'u(M)', value: t('common.worked_MolarMassCombine', { squares, unc: fmtSci(mmLive.unc, 3) }) },
      ];
    }
    if (!out) return [];
    if (out.mode === 'propagate') return [
      { term: t('common.formula'), value: out.op === 'sum' ? t('common.worked_PropagateSum') : t('common.worked_PropagateProduct') },
      ...out.terms.map((x) => { const rel = x.value !== 0 ? Math.abs(x.unc / x.value) : 0; return { term: x.label || String(x.value), value: t('common.worked_PropagateTerm', { label: x.label || '—', power: x.power ?? 1, rel: fmtSci(rel, 3), contrib: fmtSci(Math.abs((x.power ?? 1) * rel), 3) }) }; }),
      ...(out.op === 'product' && out.factor !== 1 ? [{ term: t('uncertainty.scaleFactor'), value: t('common.worked_PropagateScale', { factor: fmt(out.factor, 6) }) }] : []),
      ...(out.correlated ? [{ term: t('uncertainty.correlated'), value: t('common.worked_PropagateCorrelated', { groups: out.groups.join(', ') }) }] : []),
      { term: 'u(y)', value: t('common.worked_PropagateCombine', { unc: fmt(out.combined.unc, 6), value: fmt(out.combined.value, 8), figures: String(significantFigures(out.combined) ?? '—') }) },
    ];
    const totalVar = out.contributions.reduce((s, c) => s + (c.rel ?? 0) ** 2, 0);
    const nameOf = { mass: t('uncertainty.massTerm'), volume: t('uncertainty.volumeTerm'), molarMass: t('uncertainty.mmTerm') };
    const dom = out.contributions.reduce((a, b) => ((a?.rel ?? 0) >= (b?.rel ?? 0) ? a : b), null);
    return [
      { term: t('common.formula'), value: t('common.worked_WeighChain') },
      ...out.contributions.map((c) => ({ term: nameOf[c.key] ?? c.key, value: t('common.worked_WeighTerm', { name: nameOf[c.key] ?? c.key, rel: fmtSci(c.rel, 3), share: totalVar > 0 ? `${fmt(((c.rel ?? 0) ** 2 / totalVar) * 100, 2)}%` : '—' }) })),
      ...(dom ? [{ term: t('uncertainty.dominant'), value: t('common.worked_WeighDominant', { name: nameOf[dom.key] ?? dom.key }) }] : []),
      { term: 'u(C)', value: t('common.worked_WeighCombine', { sum: out.contributions.map((c) => (c.rel ?? 0).toFixed(8)).join(' + '), rel: fmt(out.relative * 100, 4), unc: fmtSci(out.quoted.unc, 3) }) },
    ];
  }, [f.mode, mmLive, out, t]);

  const budgetSources = useMemo(() => {
    if (out?.mode === 'propagate') return out.terms.map((x, i) => ({ id: `t-${i}`, label: x.label || `#${i + 1}`, value: x.value, standardUnc: x.unc, sensitivity: out.op === 'sum' ? 1 : (x.value !== 0 ? Math.abs(x.power ?? 1) / Math.abs(x.value) : 0) }));
    if (out?.mode === 'weigh') return [{ id: 'mass', label: t('uncertainty.contrib_mass'), value: out.mass.value, standardUnc: out.mass.unc, unit: 'g' }, { id: 'volume', label: t('uncertainty.contrib_volume'), value: out.volL.value, standardUnc: out.volL.unc, unit: 'L' }, { id: 'molarMass', label: t('uncertainty.contrib_molarMass'), value: out.mm.molarMass, standardUnc: out.mm.unc, unit: 'g/mol' }];
    return [];
  }, [out, t]);

  const mcCoverage = mcResult ? { low: mcResult.shortestInterval[0], high: mcResult.shortestInterval[1], unit: out?.mode === 'weigh' ? 'mol/L' : undefined, coveragePct: 95, trials: mcResult.trials } : null;

  return (
    <Workbench hasOutput={Boolean((f.mode === 'molarMass' && mmLive) || out || err)}>
      <WorkbenchForm title={t('tabs.uncertainty')} headerAction={<ApparatusArt tab="uncertainty" size={36} />} actions={f.mode !== 'molarMass' ? <button type="button" className="lc-btn lc-btn--primary primary" onClick={run} disabled={f.mode === 'propagate' && parsed.terms.length === 0}>{t('common.calc')}</button> : null}>
        <div className="lc-form-grid">
          <FieldControl kind="select" id="unc-mode" label={t('uncertainty.mode')} value={f.mode} onChange={(v) => { setF((s) => ({ ...s, mode: v })); setOut(null); setErr(null); }} fullWidth options={MODES.map((m) => ({ value: m, label: t(`uncertainty.mode_${m}`) }))} />
          {(f.mode === 'molarMass' || f.mode === 'weigh') && <FieldControl kind="text" label={t('common.formula')} value={f.formula} onChange={set('formula')} placeholder={t('common.formulaPlaceholder')} fullWidth />}
          {f.mode === 'propagate' && (
            <>
              <FieldControl kind="select" id="unc-op" label={t('uncertainty.operation')} value={f.op} onChange={set('op')} fullWidth options={[{ value: 'product', label: t('uncertainty.op_product') }, { value: 'sum', label: t('uncertainty.op_sum') }]} />
              <FieldControl kind="textarea" label={t('uncertainty.terms')} value={f.termText} onChange={set('termText')} rows={4} fullWidth hint={t('uncertainty.termsHint')} error={parsed.bad.length ? t('uncertainty.badLines', { lines: parsed.bad.join(' / ') }) : null} />
              {f.op === 'product' && <FieldControl kind="number" label={t('uncertainty.scaleFactor')} value={f.scaleFactor} onChange={set('scaleFactor')} hint={t('uncertainty.scaleHint')} fullWidth />}
            </>
          )}
          {f.mode === 'weigh' && (
            <>
              <FieldControl kind="number" label={t('uncertainty.targetMass')} value={f.targetMass} onChange={set('targetMass')} min="0" />
              <FieldControl kind="number" label={t('uncertainty.balanceUnc')} value={f.balanceUnc} onChange={set('balanceUnc')} min="0" hint={t('uncertainty.balanceHint')} />
              <FieldControl kind="number" label={t('uncertainty.volume')} value={f.volumeMl} onChange={set('volumeMl')} min="0" />
              <FieldControl kind="number" label={t('uncertainty.volumeUnc')} value={f.volumeUnc} onChange={set('volumeUnc')} min="0" hint={t('uncertainty.volumeHint')} />
            </>
          )}
          {f.mode !== 'molarMass' && (
            <>
              <FieldControl kind="toggle" label={t('uiV3.uncMcToggle')} value={f.mcEnabled} onChange={set('mcEnabled')} fullWidth={!f.mcEnabled} />
              {f.mcEnabled && <FieldControl kind="segmented" label={t('uiV3.uncMcTrials')} value={f.mcTrials} onChange={set('mcTrials')} options={[{ value: '5000', label: '5k' }, { value: '20000', label: '20k' }, { value: '50000', label: '50k' }]} />}
            </>
          )}
        </div>
        { mcJob.waiting && <p className="lc-calc-pending" role="status">{t('common.backgroundCalculation')}</p>}
        {mcJob.error && <div className="lc-banner lc-banner--err" role="alert">{errorMessage(mcJob.error, t)}</div>}
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {f.mode === 'molarMass' && mmLive && (
          <ResultCard title={t('uncertainty.mode_molarMass')} value={`${fmt(mmLive.molarMass, 6)} ± ${fmt(mmLive.unc, 3)}`} raw={mmLive.molarMass} unit="g/mol" note={t('uncertainty.mmNote', { rel: mmLive.molarMass ? fmt((mmLive.unc / mmLive.molarMass) * 100, 4) : '0' })} warning={mmLive.unknownElements.length > 0 ? t('uncertainty.unknownElements', { elements: mmLive.unknownElements.join(', ') }) : null} rows={mmLive.contributions.map((c) => ({ label: c.element, value: `×${c.count} · ±${fmtSci(c.count * c.atomicUncertainty, 3)}`, raw: c.count * c.atomicUncertainty }))} locale={locale}>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {out?.mode === 'propagate' && (
          <ResultCard title={t('uncertainty.mode_propagate')} value={`${fmt(out.quoted.value, 6)} ± ${fmt(out.quoted.unc, 4)}`} raw={out.combined.value} note={t('uncertainty.propagateNote', { rel: fmt(out.relative * 100, 4), rule: out.op === 'sum' ? t('uncertainty.ruleSum') : t('uncertainty.ruleProduct') })} warning={out.correlated ? t('uncertainty.correlatedNote', { groups: out.groups.join(', '), correlated: fmt(out.combined.unc, 8), independent: fmt(out.independent.unc, 8), ratio: out.independent.unc > 0 ? fmt(out.combined.unc / out.independent.unc, 3) : '—' }) : null} rows={[{ label: t('uncertainty.rawValue'), value: fmt(out.combined.value, 8), raw: out.combined.value }, { label: t('uncertainty.rawUnc'), value: fmt(out.combined.unc, 8), raw: out.combined.unc }, { label: t('uncertainty.figures'), value: String(significantFigures(out.combined) ?? '—') }]} onSave={run} locale={locale}>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            <UncertaintyBudget sources={budgetSources} combinedRelative={out.relative} monteCarlo={mcCoverage} defaultOpen locale={locale} />
          </ResultCard>
        )}
        {out?.mode === 'weigh' && (
          <ResultCard provenance="uncertainty" title={t('uncertainty.mode_weigh')} value={`${fmtSci(out.quoted.value, 4)} ± ${fmtSci(out.quoted.unc, 3)}`} raw={out.conc.value} unit="mol/L" note={t('uncertainty.weighNote')} rows={[{ label: t('uncertainty.massTerm'), value: `±${fmt(out.mass.unc, 5)}`, unit: 'g', raw: out.mass.unc }, { label: t('uncertainty.volumeTerm'), value: `±${fmt(n(f.volumeUnc), 4)}`, unit: 'mL', raw: n(f.volumeUnc) }, { label: t('uncertainty.mmTerm'), value: `±${fmt(out.mm.unc, 4)}`, unit: 'g/mol', raw: out.mm.unc }]} onSave={run} locale={locale}>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            <UncertaintyBudget sources={budgetSources} combinedRelative={out.relative} monteCarlo={mcCoverage} defaultOpen locale={locale} />
          </ResultCard>
        )}
        {mcPlotSpec && <div className="lc-plot-wrap"><PlotToolbar spec={mcPlotSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...mcPlotSpec} height={240} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
        {!(f.mode === 'molarMass' && mmLive) && !out && !err && <div className="lc-empty"><ApparatusArt tab="uncertainty" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
