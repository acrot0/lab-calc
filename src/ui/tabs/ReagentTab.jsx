import React, { useEffect, useMemo, useRef, useState } from 'react';
import { molarityFromPercent, volumeForMolarity, normality, equivalentWeight, molality, moleFraction, ionicStrength, activityCoefficient, withinDaviesRange } from '../../core/aqueous';
import { molarMass } from '../../core/formula';
import { glasswareUncertainty, productUncertainty } from '../../core/uncertainty';
import { WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const STOCKS = [
  { name: 'stock_hcl', display: 'HCl', formula: 'HCl', percent: 37, density: 1.19 },
  { name: 'stock_h2so4', display: 'H₂SO₄', formula: 'H2SO4', percent: 98, density: 1.84 },
  { name: 'stock_hno3', display: 'HNO₃', formula: 'HNO3', percent: 70, density: 1.42 },
  { name: 'stock_nh3', display: 'NH₃', formula: 'NH3', percent: 28, density: 0.90 },
  { name: 'stock_h3po4', display: 'H₃PO₄', formula: 'H3PO4', percent: 85, density: 1.69 },
  { name: 'stock_acetate', display: 'CH₃COOH', formula: 'C2H4O2', percent: 99.7, density: 1.05 },
];
const MODES = ['stock', 'volume', 'normality', 'molality', 'ionic'];

function computeReagent(s) {
  const { mode, formula } = s;
  if (mode === 'stock') {
    const inputs = { mode, percent: n(s.percent), density: n(s.density), formula };
    const r = molarityFromPercent(inputs);
    return { inputs, rawOutputs: r, outputs: { mode, ...r } };
  }
  if (mode === 'volume') {
    const inputs = { mode, percent: n(s.percent), density: n(s.density), formula, targetMolarity: n(s.targetM), targetVolumeMl: n(s.targetV) };
    const r = volumeForMolarity(inputs);
    return { inputs, rawOutputs: r, outputs: { mode, ...r } };
  }
  if (mode === 'normality') {
    const inputs = { mode, formula, molarity: n(s.molarity), n: n(s.nEq) };
    const r = { normality: normality({ molarity: inputs.molarity, n: inputs.n }), equivalentWeight: equivalentWeight({ formula, n: inputs.n }) };
    return { inputs, rawOutputs: r, outputs: { mode, ...r } };
  }
  if (mode === 'molality') {
    const inputs = { mode, moles: n(s.moles), solventKg: n(s.solventKg) };
    const r = { molality: molality({ molesSolute: inputs.moles, solventKg: inputs.solventKg }), moleFraction: moleFraction({ molesSolute: inputs.moles, molesSolvent: inputs.solventKg * 55.51 }) };
    return { inputs, rawOutputs: r, outputs: { mode, ...r } };
  }
  const parsed = s.ions.map((x) => ({ conc: n(x.conc), charge: n(x.charge) }));
  const inputs = { mode, ions: parsed };
  const I = ionicStrength(parsed);
  const r = { ionicStrength: I, gammaMono: activityCoefficient({ ionicStrength: I, charge: 1 }), gammaDi: activityCoefficient({ ionicStrength: I, charge: 2 }), activityOutOfRange: !withinDaviesRange(I) };
  return { inputs, rawOutputs: r, outputs: { mode, ...r } };
}

const makeInitial = (r) => ({
  mode: r?.mode ?? 'stock', formula: r?.formula ?? 'HCl',
  percent: r?.percent != null ? String(r.percent) : '37', density: r?.density != null ? String(r.density) : '1.19',
  targetM: r?.targetMolarity != null ? String(r.targetMolarity) : '1', targetV: r?.targetVolumeMl != null ? String(r.targetVolumeMl) : '1000',
  molarity: r?.molarity != null ? String(r.molarity) : '1', nEq: r?.n != null ? String(r.n) : '1',
  moles: r?.moles != null ? String(r.moles) : '1', solventKg: r?.solventKg != null ? String(r.solventKg) : '1',
  ions: r?.ions ?? [{ conc: '0.1', charge: '1' }, { conc: '0.1', charge: '-1' }],
  deliver: 'pipette', pipetteMl: '25', flaskMl: '100', flaskGrade: 'A', tempC: '20',
});

export default function ReagentTab({ onRecord, onSave, restored, resetSignal }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => makeInitial(restored));
  const [uncOpen, setUncOpen] = useState(false);
  const [submittedErr, setSubmittedErr] = useState(null);
  const mountedRef = useRef(false);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v })); setSubmittedErr(null); };

  useEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; return; }
    setF(makeInitial(null));
    setSubmittedErr(null);
  }, [resetSignal]);

  const live = useMemo(() => {
    const ready = f.mode === 'stock' ? (f.formula.trim() && String(f.percent).trim() && String(f.density).trim())
      : f.mode === 'volume' ? (f.formula.trim() && String(f.percent).trim() && String(f.density).trim() && String(f.targetM).trim() && String(f.targetV).trim())
      : f.mode === 'normality' ? (f.formula.trim() && String(f.molarity).trim() && String(f.nEq).trim())
      : f.mode === 'molality' ? (String(f.moles).trim() && String(f.solventKg).trim())
      : (f.ions.length > 0 && f.ions.every((x) => String(x.conc).trim() && String(x.charge).trim()));
    if (!ready) return { res: null, err: null };
    try { return { res: computeReagent(f), err: null }; } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f, t]);

  const shown = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;

  const budget = useMemo(() => {
    if (!shown || shown.mode !== 'volume') return null;
    try {
      const pipette = glasswareUncertainty({ kind: f.deliver, nominalMl: n(f.pipetteMl), grade: f.flaskGrade, temperatureC: n(f.tempC) });
      const flask = glasswareUncertainty({ kind: 'flask', nominalMl: n(f.flaskMl), grade: f.flaskGrade, temperatureC: n(f.tempC) });
      const combined = productUncertainty([{ value: shown.volumeMl, unc: pipette.unc, power: 1 }, { value: n(f.targetV), unc: flask.unc, power: 1 }]);
      return { pipette, flask, overCapacity: shown.volumeMl > n(f.pipetteMl), delivered: { value: shown.volumeMl, unc: pipette.unc }, relative: combined.value === 0 ? 0 : combined.unc / combined.value };
    } catch { return null; }
  }, [shown, f.deliver, f.pipetteMl, f.flaskMl, f.flaskGrade, f.tempC, f.targetV]);

  const worked = useMemo(() => {
    if (!shown) return [];
    if (f.mode === 'stock') return [
      { term: t('common.worked_StockMolarity'), value: '' },
      { term: 'C', value: t('common.worked_StockStep', { density: fmt(n(f.density), 4), percent: fmt(n(f.percent), 4), molarMass: fmt(shown.molarMass ?? 0, 4), conc: fmtSci(shown.molarity ?? 0, 4) }) },
      { term: t('reagent.gramsPerL'), value: t('common.worked_GramsPerL', { density: fmt(n(f.density), 4), percent: fmt(n(f.percent), 4), grams: fmt(shown.gramsPerL ?? 0, 4) }) },
    ];
    if (f.mode === 'volume') return [
      { term: t('common.worked_StockVolume'), value: '' },
      { term: 'V₁', value: t('common.worked_StockVolumeStep', { target: fmtSci(n(f.targetM), 4), targetVol: fmt(n(f.targetV), 4), stock: fmt(shown.stockMolarity ?? 0, 4), vol: fmt(shown.volumeMl ?? 0, 4) }) },
    ];
    if (f.mode === 'normality') {
      const M = (() => { try { return molarMass(f.formula); } catch { return 0; } })();
      return [
        {
          term: 'N',
          value: t('common.worked_Normality', {
            conc: fmtSci(n(f.molarity), 4),
            n: fmt(n(f.nEq), 4),
            normality: fmtSci(shown.normality ?? 0, 4),
          }),
        },
        { term: t('reagent.equivalentWeight'), value: t('common.worked_EquivalentWeight', { molarMass: fmt(M, 4), n: fmt(n(f.nEq), 4), eq: fmt(shown.equivalentWeight ?? 0, 4) }) },
      ];
    }
    if (f.mode === 'molality') return [
      { term: 'm', value: t('common.worked_Molality', { moles: fmtSci(n(f.moles), 4), solvent: fmtSci(n(f.solventKg), 4), molality: fmtSci(shown.molality ?? 0, 4) }) },
      { term: 'x', value: t('common.worked_MoleFraction', { moles: fmtSci(n(f.moles), 4), solventMoles: fmtSci(n(f.solventKg) * 55.51, 4), x: fmtSci(shown.moleFraction ?? 0, 4) }) },
    ];
    return [
      { term: t('common.worked_Ionic'), value: '' },
      { term: 'I', value: t('common.worked_IonicStep', { sum: fmtSci((shown.ionicStrength ?? 0) * 2, 4), I: fmtSci(shown.ionicStrength ?? 0, 4) }) },
    ];
  }, [shown, f, t]);

  function run() {
    try {
      const res = computeReagent(f);
      setSubmittedErr(null);
      saveRecord({ kind: 'reagent', inputs: res.inputs, outputs: res.rawOutputs, summary: recordSummary({ kind: 'reagent', inputs: res.inputs, outputs: res.rawOutputs }, t) });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const measured = f.mode === 'volume' && uncOpen && budget ? fmtMeasured(budget.delivered.value, budget.delivered.unc, { unit: ' mL' }) : null;
  const card = shown?.mode === 'stock' ? {
    title: t('reagent.mode_stock'), value: fmt(shown.molarity, 2), raw: shown.molarity, unit: 'mol/L', note: t('reagent.stockNote', { percent: f.percent, density: f.density }),
    rows: [{ label: t('reagent.gramsPerL'), value: fmt(shown.gramsPerL, 1), unit: 'g/L', raw: shown.gramsPerL }, { label: t('common.molarMass'), value: fmt(shown.molarMass, 2), unit: 'g/mol', raw: shown.molarMass }],
  } : shown?.mode === 'volume' ? {
    title: t('reagent.mode_volume'), value: fmt(shown.volumeMl, 3), raw: shown.volumeMl, unit: 'mL', uncertainty: measured?.uncText || undefined, note: t('reagent.volumeNote', { molarity: f.targetM, volume: f.targetV }),
    warning: uncOpen && budget?.overCapacity ? t('unc.uncDeliverCapacity', { size: fmt(n(f.pipetteMl), 0), kind: t(f.deliver === 'burette' ? 'unc.uncDeliverBurette' : 'unc.uncDeliverPipette'), volume: fmt(budget.delivered.value, 1) }) : null,
    rows: [{ label: t('reagent.stockMolarity'), value: fmt(shown.stockMolarity, 2), unit: 'mol/L', raw: shown.stockMolarity }, { label: t('reagent.volume'), value: fmt(shown.volumeMl, 3), unit: 'mL', raw: shown.volumeMl }],
  } : shown?.mode === 'normality' ? {
    title: t('reagent.mode_normality'), value: fmt(shown.normality, 4), raw: shown.normality, unit: 'N', note: t('reagent.normalityNote', { n: f.nEq }),
    rows: [{ label: t('reagent.normality'), value: fmt(shown.normality, 4), unit: 'N', raw: shown.normality }, { label: t('reagent.equivalentWeight'), value: fmt(shown.equivalentWeight, 3), unit: 'g/eq', raw: shown.equivalentWeight }],
  } : shown?.mode === 'molality' ? {
    title: t('reagent.mode_molality'), value: fmtSci(shown.molality, 4), raw: shown.molality, unit: 'mol/kg', note: t('reagent.molalityNote'),
    rows: [{ label: t('reagent.molality'), value: fmtSci(shown.molality, 4), unit: 'mol/kg', raw: shown.molality }, { label: t('reagent.moleFraction'), value: fmtSci(shown.moleFraction, 5), raw: shown.moleFraction }, { label: t('reagent.solventMoles'), value: fmtSci(n(f.solventKg) * 55.51, 3), unit: 'mol' }],
  } : shown?.mode === 'ionic' ? {
    title: t('reagent.mode_ionic'), value: fmtSci(shown.ionicStrength, 4), raw: shown.ionicStrength, unit: 'mol/L', note: t('reagent.ionicNote'),
    warning: shown.activityOutOfRange ? `${t('reagent.ionicWarning')} · ${t('reagent.activityOutOfRange', { max: '0.5' })}` : t('reagent.ionicWarning'),
    rows: [{ label: t('reagent.ionicStrength'), value: fmtSci(shown.ionicStrength, 4), unit: 'mol/L', raw: shown.ionicStrength }, { label: t('reagent.gammaMono'), value: fmt(shown.gammaMono, 4), raw: shown.gammaMono }, { label: t('reagent.gammaDi'), value: fmt(shown.gammaDi, 4), raw: shown.gammaDi }],
  } : null;

  return (
    <div className="lc-workbench" data-has-output={Boolean(card || err) ? 'true' : 'false'}>
      <WorkbenchForm
        title={t('tabs.reagent')} headerAction={<ApparatusArt tab="reagent" size={36} />}
        actions={
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>
            {f.mode === 'volume' && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>}
          </>
        }
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="reagent-mode" label={t('reagent.mode')} value={f.mode} onChange={set('mode')} fullWidth options={MODES.map((m) => ({ value: m, label: t(`reagent.mode_${m}`) }))} />
          {(f.mode === 'stock' || f.mode === 'volume') && (
            <>
              <div className="lc-chips lc-field--full">
                {STOCKS.map((s) => (
                  <button key={s.name} type="button" className="lc-chip" onClick={() => setF((p) => ({ ...p, formula: s.formula, percent: String(s.percent), density: String(s.density) }))}>{`${t(`reagent.${s.name}`)} ${s.display} ${s.percent}%`}</button>
                ))}
              </div>
              <FieldControl kind="text" label={t('common.formula')} value={f.formula} onChange={set('formula')} hint={t('reagent.formulaHint')} fullWidth />
              <FieldControl kind="number" label={t('reagent.percent')} value={f.percent} onChange={set('percent')} min="0" />
              <FieldControl kind="number" label={t('reagent.density')} value={f.density} onChange={set('density')} min="0" hint={t('reagent.densityHint')} />
            </>
          )}
          {f.mode === 'volume' && (
            <>
              <FieldControl kind="number" label={t('reagent.targetMolarity')} value={f.targetM} onChange={set('targetM')} min="0" />
              <FieldControl kind="number" label={t('reagent.targetVolume')} value={f.targetV} onChange={set('targetV')} min="0" />
            </>
          )}
          {f.mode === 'normality' && (
            <>
              <FieldControl kind="text" label={t('common.formula')} value={f.formula} onChange={set('formula')} hint={t('reagent.formulaHint')} fullWidth />
              <FieldControl kind="number" label={t('reagent.molarity')} value={f.molarity} onChange={set('molarity')} min="0" />
              <FieldControl kind="number" label={t('reagent.equivalents')} value={f.nEq} onChange={set('nEq')} min="1" step="1" hint={t('reagent.equivalentsHint')} />
            </>
          )}
          {f.mode === 'molality' && (
            <>
              <FieldControl kind="number" label={t('reagent.molesSolute')} value={f.moles} onChange={set('moles')} min="0" hint={t('reagent.molesSoluteHint')} />
              <FieldControl kind="number" label={t('reagent.solventMass')} value={f.solventKg} onChange={set('solventKg')} min="0" hint={t('reagent.solventMassHint')} />
            </>
          )}
          {f.mode === 'ionic' && (
            <FieldControl
              kind="table" label={t('reagent.mode_ionic')} value={f.ions} onChange={set('ions')} fullWidth
              columns={[{ key: 'conc', label: t('reagent.ionConc'), placeholder: '0.1' }, { key: 'charge', label: t('reagent.ionCharge'), placeholder: '1' }]}
            />
          )}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {card ? (
          <ResultCard {...card} onSave={run} locale={locale}>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            {f.mode === 'volume' && uncOpen && (
              <UncertaintyBudget
                className="unc-panel" defaultOpen locale={locale} combinedRelative={budget?.relative ?? NaN}
                sources={budget ? [
                  { id: 'deliver', label: `${t(f.deliver === 'burette' ? 'unc.uncDeliverBurette' : 'unc.uncDeliverPipette')} · ${fmt(n(f.pipetteMl), 0)} mL`, value: budget.delivered.value, standardUnc: budget.pipette.unc, unit: 'mL' },
                  { id: 'flask', label: t('unc.uncFlask'), value: n(f.targetV), standardUnc: budget.flask.unc, unit: 'mL' },
                ] : []}
                controls={
                  <div className="lc-form-grid">
                    <FieldControl kind="select" label={t('unc.uncDeliverInstrument')} value={f.deliver} onChange={set('deliver')} options={[{ value: 'pipette', label: t('unc.uncDeliverPipette') }, { value: 'burette', label: t('unc.uncDeliverBurette') }]} />
                    <FieldControl kind="number" label={t(f.deliver === 'burette' ? 'unc.uncBuretteSize' : 'unc.uncPipetteSize')} value={f.pipetteMl} onChange={set('pipetteMl')} min="0.1" />
                    <FieldControl kind="number" label={t('unc.uncFlaskSize')} value={f.flaskMl} onChange={set('flaskMl')} min="1" />
                    <FieldControl kind="select" label={t('unc.uncGrade')} value={f.flaskGrade} onChange={set('flaskGrade')} options={[{ value: 'A', label: t('unc.uncGradeA') }, { value: 'B', label: t('unc.uncGradeB') }]} />
                    <FieldControl kind="number" label={t('unc.uncTemp')} value={f.tempC} onChange={set('tempC')} fullWidth />
                  </div>
                }
              />
            )}
          </ResultCard>
        ) : !err && <div className="lc-empty"><ApparatusArt tab="reagent" size={56} /></div>}
      </WorkbenchOutput>
    </div>
  );
}
