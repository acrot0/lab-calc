import React, { useMemo, useState } from 'react';
import { percentToMolarity, molarityToPercent, preparePercentSolution } from '../../core/aqueous';
import { molarMass } from '../../core/formula';
import { glasswareUncertainty, weighingUncertainty, productUncertainty } from '../../core/uncertainty';
import { WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

function computePercent(s, molarMassVal) {
  if (s.mode === 'prepare') {
    const inputs = { percent: n(s.percent), volumeMl: n(s.volume), formula: s.formula };
    const r = preparePercentSolution(inputs);
    const conv = percentToMolarity({ percent: inputs.percent, formula: s.formula });
    return { inputs, outputs: { ...r, mode: s.mode, molarity: conv, molarMass: molarMassVal }, recordOutputs: { massG: r.massG, molarity: conv }, summaryOutputs: { massG: r.massG } };
  }
  const inputs = { molarity: n(s.molarity), formula: s.formula };
  const pct = molarityToPercent(inputs);
  return { inputs, outputs: { percent: pct, mode: s.mode, molarity: inputs.molarity, molarMass: molarMassVal }, recordOutputs: { percent: pct }, summaryOutputs: {} };
}

export default function PercentTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    mode: restored?.mode ?? 'prepare',
    formula: restored?.formula ?? 'NaCl',
    percent: restored?.percent != null ? String(restored.percent) : '10',
    volume: restored?.volumeMl != null ? String(restored.volumeMl) : '100',
    molarity: restored?.molarity != null ? String(restored.molarity) : '1',
    flaskMl: '100', flaskGrade: 'A', tempC: '20', readabilityG: '0.0001', linearityG: '0.0002',
  }));
  const [uncOpen, setUncOpen] = useState(false);
  const [submittedErr, setSubmittedErr] = useState(null);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v })); setSubmittedErr(null); };

  const M = useMemo(() => { try { return molarMass(f.formula); } catch { return null; } }, [f.formula]);
  const live = useMemo(() => {
    if (!f.formula.trim() || !M) return { res: null, err: null };
    if (f.mode === 'prepare' ? (!String(f.percent).trim() || !String(f.volume).trim()) : !String(f.molarity).trim()) return { res: null, err: null };
    try { return { res: computePercent(f, M), err: null }; } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f, M, t]);

  const shown = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;

  function run() {
    try {
      const res = computePercent(f, M);
      setSubmittedErr(null);
      saveRecord({ kind: 'percentSolution', inputs: res.inputs, outputs: res.recordOutputs, summary: recordSummary({ kind: 'percentSolution', inputs: res.inputs, outputs: res.summaryOutputs }, t) });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const budget = useMemo(() => {
    if (!shown || shown.mode !== 'prepare') return null;
    try {
      const flask = glasswareUncertainty({ kind: 'flask', nominalMl: n(f.flaskMl), grade: f.flaskGrade, temperatureC: n(f.tempC) });
      const balance = weighingUncertainty({ massG: shown.massG, readabilityG: n(f.readabilityG), linearityG: n(f.linearityG), tared: true });
      const combined = productUncertainty([{ value: shown.massG, unc: balance.unc, power: 1 }, { value: shown.volumeMl, unc: flask.unc, power: 1 }]);
      return { flask, balance, mass: { value: shown.massG, unc: balance.unc }, volume: { value: shown.volumeMl, unc: flask.unc }, relative: combined.value === 0 ? 0 : combined.unc / combined.value };
    } catch { return null; }
  }, [shown, f.flaskMl, f.flaskGrade, f.tempC, f.readabilityG, f.linearityG]);

  const worked = useMemo(() => {
    if (!shown) return [];
    if (f.mode === 'prepare') {
      const volMl = n(f.volume);
      return [
        { term: 'm', value: t('common.worked_PercentStep', { percent: fmt(n(f.percent), 4), volume: fmt(volMl, 4), grams: fmtSci(shown.massG ?? 0, 4), per100: fmtSci(volMl > 0 ? ((shown.massG ?? 0) / volMl) * 100 : 0, 4) }) },
        { term: 'C', value: t('common.worked_MolarityStep', { molarMass: fmt(shown.molarMass ?? 0, 4), conc: fmtSci(shown.molarity ?? 0, 4), percent: fmt(n(f.percent), 4) }) },
      ];
    }
    return [{ term: 'C → w/v%', value: t('common.worked_MolarityStep', { molarMass: fmt(shown.molarMass ?? 0, 4), conc: fmtSci(shown.molarity ?? 0, 4), percent: fmt(shown.percent ?? 0, 4) }) }];
  }, [shown, f.mode, f.percent, f.volume, t]);

  const solubilityMsg = shown?.solubilityWarning ? errorMessage({ code: shown.solubilityWarning.code, params: shown.solubilityWarning.params }, t) : null;
  const measured = uncOpen && budget ? fmtMeasured(budget.mass.value, budget.mass.unc, { unit: ' g' }) : null;

  return (
    <div className="lc-workbench" data-has-output={Boolean(shown || err) ? 'true' : 'false'}>
      <WorkbenchForm
        title={t('tabs.percent')} headerAction={<ApparatusArt tab="percent" size={36} />}
        actions={<><button type="button" className="lc-btn lc-btn--primary primary" onClick={run} disabled={!M}>{t('common.calc')}</button>{f.mode === 'prepare' && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>}</>}
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="pct-mode" label={t('percent.mode')} value={f.mode} onChange={set('mode')} fullWidth options={[{ value: 'prepare', label: t('percent.modePrepare') }, { value: 'toPercent', label: t('percent.modeToPercent') }]} />
          <FieldControl kind="text" label={t('common.formula')} value={f.formula} onChange={set('formula')} placeholder={t('common.formulaPlaceholder')} hint={M ? `${t('common.molarMass')} ${M.toFixed(3)} g/mol` : t('common.formulaPlaceholder')} error={f.formula && !M ? t('common.formulaUnparseable') : null} fullWidth />
          {f.mode === 'prepare' ? (
            <>
              <FieldControl kind="number" label={t('percent.percentLabel')} value={f.percent} onChange={set('percent')} min="0" hint={t('percent.percentHint')} />
              <FieldControl kind="number" label={t('percent.volumeLabel')} value={f.volume} onChange={set('volume')} min="0" />
            </>
          ) : <FieldControl kind="number" label={t('percent.molarityLabel')} value={f.molarity} onChange={set('molarity')} min="0" fullWidth />}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {shown ? (
          <ResultCard
            title={f.mode === 'prepare' ? t('percent.modePrepare') : t('percent.modeToPercent')}
            value={f.mode === 'prepare' ? fmtSci(shown.massG, 4) : fmt(shown.percent, 4)}
            raw={f.mode === 'prepare' ? shown.massG : shown.percent}
            unit={f.mode === 'prepare' ? t('percent.unit') : t('percent.unitPercent')}
            uncertainty={measured?.uncText || undefined} warning={solubilityMsg}
            note={f.mode === 'prepare' ? t('percent.notePrepare', { volume: shown.volumeMl, molarity: fmtSci(shown.molarity, 4) }) : t('percent.notePercent', { percent: fmt(shown.percent, 4), formula: f.formula })}
            rows={f.mode === 'prepare'
              ? [{ label: t('percent.unit'), value: fmtSci(shown.massG, 4), unit: 'g', raw: shown.massG }, { label: t('percent.equivalentConc'), value: fmtSci(shown.molarity, 4), unit: 'mol/L', raw: shown.molarity }, { label: t('common.molarMass'), value: fmt(shown.molarMass, 3), unit: 'g/mol', raw: shown.molarMass }]
              : [{ label: t('percent.unitPercent'), value: fmt(shown.percent, 4), unit: '%', raw: shown.percent }, { label: t('common.concentration'), value: shown.molarity, unit: 'mol/L', raw: shown.molarity }, { label: t('common.molarMass'), value: fmt(shown.molarMass, 3), unit: 'g/mol', raw: shown.molarMass }]}
            onSave={run} locale={locale}
          >
            {measured && <span className="sr-only"><span className="result-main">{measured.value}</span><span className="result-unc-value">{measured.uncValue}</span></span>}
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            {f.mode === 'prepare' && uncOpen && (
              <UncertaintyBudget
                className="unc-panel" defaultOpen locale={locale} combinedRelative={budget?.relative ?? NaN}
                sources={budget ? [{ id: 'balance', label: t('unc.uncBalance'), value: budget.mass.value, standardUnc: budget.balance.unc, unit: 'g' }, { id: 'flask', label: t('unc.uncFlask'), value: budget.volume.value, standardUnc: budget.flask.unc, unit: 'mL' }] : []}
                controls={
                  <div className="lc-form-grid">
                    <FieldControl kind="number" label={t('unc.uncFlaskSize')} value={f.flaskMl} onChange={set('flaskMl')} min="1" />
                    <FieldControl kind="select" label={t('unc.uncGrade')} value={f.flaskGrade} onChange={set('flaskGrade')} options={[{ value: 'A', label: t('unc.uncGradeA') }, { value: 'B', label: t('unc.uncGradeB') }]} />
                    <FieldControl kind="number" label={t('unc.uncTemp')} value={f.tempC} onChange={set('tempC')} />
                    <FieldControl kind="number" label={t('unc.uncReadability')} value={f.readabilityG} onChange={set('readabilityG')} min="0" />
                    <FieldControl kind="number" label={t('unc.uncLinearity')} value={f.linearityG} onChange={set('linearityG')} min="0" fullWidth />
                    {budget && <div className="lc-field lc-field--full unc-relative mono">{t('unc.uncRelative')} {fmtSci(budget.relative * 100, 3)}%</div>}
                  </div>
                }
              />
            )}
          </ResultCard>
        ) : !err && <div className="lc-empty"><ApparatusArt tab="percent" size={56} /></div>}
      </WorkbenchOutput>
    </div>
  );
}
