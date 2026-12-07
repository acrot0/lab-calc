import React, { useMemo, useState } from 'react';
import { colligative, osmoticPressure, molarMassFromFreezingPoint, SOLVENTS, DILUTE_LIMIT } from '../../core/physical-electro';
import { WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const MODES = ['shift', 'osmotic', 'unknown'];
const SOLUTES = [
  { formula: 'NaCl', name: null, i: 2 }, { formula: 'KCl', name: null, i: 2 },
  { formula: 'CaCl₂', name: null, i: 3 }, { formula: 'MgSO₄', name: null, i: 2 },
  { formula: 'C₆H₁₂O₆', name: 'solute_glucose', i: 1 }, { formula: 'C₁₂H₂₂O₁₁', name: 'solute_sucrose', i: 1 },
  { formula: 'CO(NH₂)₂', name: 'solute_urea', i: 1 },
];

function computeColligative(s) {
  const { mode, solvent } = s;
  if (mode === 'shift') {
    const inputs = { mode, solvent, molality: n(s.molality), i: n(s.iFactor) };
    const r = colligative(inputs);
    return { inputs, rawOutputs: r, outputs: { mode, ...r } };
  }
  if (mode === 'osmotic') {
    const inputs = { mode, molarity: n(s.molarity), i: n(s.iFactor), tempC: n(s.tempC) };
    const r = osmoticPressure(inputs);
    return { inputs, rawOutputs: r, outputs: { mode, ...r } };
  }
  const inputs = { mode, solvent, deltaTf: n(s.deltaTf), massG: n(s.massG), solventKg: n(s.solventKg), i: n(s.iFactor) };
  const r = molarMassFromFreezingPoint(inputs);
  return { inputs, rawOutputs: r, outputs: { mode, ...r } };
}

export default function ColligativeTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    mode: restored?.mode ?? 'shift',
    solvent: restored?.solvent ?? 'water',
    molality: restored?.molality != null ? String(restored.molality) : '0.5',
    iFactor: restored?.i != null ? String(restored.i) : '1',
    molarity: restored?.molarity != null ? String(restored.molarity) : '0.15',
    tempC: restored?.tempC != null ? String(restored.tempC) : '25',
    deltaTf: restored?.deltaTf != null ? String(restored.deltaTf) : '1.28',
    massG: restored?.massG != null ? String(restored.massG) : '1',
    solventKg: restored?.solventKg != null ? String(restored.solventKg) : '0.02',
  }));
  const [submittedErr, setSubmittedErr] = useState(null);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v })); setSubmittedErr(null); };

  const live = useMemo(() => {
    const ready = String(f.iFactor).trim() && (f.mode === 'shift' ? String(f.molality).trim() : f.mode === 'osmotic' ? (String(f.molarity).trim() && String(f.tempC).trim()) : (String(f.deltaTf).trim() && String(f.massG).trim() && String(f.solventKg).trim()));
    if (!ready) return { res: null, err: null };
    try { return { res: computeColligative(f), err: null }; } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f, t]);

  const shown = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;
  const solventName = t(`colligative.solvent_${f.solvent}`);

  function run() {
    try {
      const res = computeColligative(f);
      setSubmittedErr(null);
      saveRecord({ kind: 'colligative', inputs: res.inputs, outputs: res.rawOutputs, summary: recordSummary({ kind: 'colligative', inputs: res.inputs, outputs: res.rawOutputs }, t) });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const worked = useMemo(() => {
    if (!shown) return [];
    const i = fmt(n(f.iFactor), 3);
    if (shown.mode === 'shift') return [
      { term: 'ΔTf', value: t('common.worked_DeltaTf') },
      { term: '', value: t('common.worked_DeltaTfStep', { i, kf: fmt(shown.kf, 4), m: fmtSci(n(f.molality), 4), dtf: fmt(shown.deltaTf, 4) }) },
      { term: 'ΔTb', value: t('common.worked_DeltaTbStep', { i, kb: fmt(shown.kb, 4), m: fmtSci(n(f.molality), 4), dtb: fmt(shown.deltaTb, 4) }) },
    ];
    if (shown.mode === 'osmotic') return [
      { term: 'π', value: t('common.worked_Pi') },
      { term: '', value: t('common.worked_PiStep', { i, m: fmtSci(n(f.molarity), 4), temp: fmt(shown.tempK, 2), pi: fmt(shown.atm, 4) }) },
    ];
    return [
      { term: 'M', value: t('common.worked_MolarMassFromKf') },
      { term: '', value: t('common.worked_MolarMassStep', { i, kf: fmt(shown.kf, 4), mass: fmt(n(f.massG), 4), dtf: fmt(n(f.deltaTf), 4), solvent: fmt(n(f.solventKg), 4), M: fmt(shown.molarMass, 4) }) },
    ];
  }, [shown, f, t]);

  const card = shown?.mode === 'shift' ? {
    title: t('colligative.deltaTf'), value: fmt(shown.deltaTf, 4), raw: shown.deltaTf, unit: 'K',
    note: t('colligative.shiftNote', { solvent: solventName, kf: shown.kf, kb: shown.kb }),
    warning: shown.diluteWarning ? errorMessage(shown.diluteWarning, t) : t('colligative.diluteNote', { limit: DILUTE_LIMIT }),
    rows: [
      { label: t('colligative.boilingPoint'), value: fmt(shown.boilingPoint, 3), unit: '°C', raw: shown.boilingPoint },
      { label: t('colligative.freezingPoint'), value: fmt(shown.freezingPoint, 3), unit: '°C', raw: shown.freezingPoint },
      { label: t('colligative.deltaTb'), value: fmt(shown.deltaTb, 4), unit: 'K', raw: shown.deltaTb },
      { label: t('colligative.deltaTf'), value: fmt(shown.deltaTf, 4), unit: 'K', raw: shown.deltaTf },
    ],
  } : shown?.mode === 'osmotic' ? {
    title: t('colligative.mode_osmotic'), value: fmt(shown.atm, 4), raw: shown.atm, unit: 'atm',
    note: t('colligative.osmoticNote', { osmolarity: fmtSci(shown.osmolarity, 4), tempK: fmt(shown.tempK, 2) }),
    rows: [
      { label: t('colligative.kPa'), value: fmt(shown.kPa, 2), unit: 'kPa', raw: shown.kPa },
      { label: t('colligative.osmolarity'), value: fmtSci(shown.osmolarity, 4), unit: 'osmol/L', raw: shown.osmolarity },
    ],
  } : shown?.mode === 'unknown' ? {
    title: t('colligative.mode_unknown'), value: fmt(shown.molarMass, 3), raw: shown.molarMass, unit: 'g/mol',
    note: t('colligative.unknownNote', { kf: fmt(shown.kf, 2), solvent: solventName }),
    rows: [
      { label: t('colligative.molality'), value: fmtSci(shown.molality, 5), unit: 'mol/kg', raw: shown.molality },
      { label: t('colligative.moles'), value: fmtSci(shown.moles, 5), unit: 'mol', raw: shown.moles },
    ],
  } : null;

  return (
    <div className="lc-workbench" data-has-output={Boolean(card || err) ? 'true' : 'false'}>
      <WorkbenchForm title={t('tabs.colligative')} headerAction={<ApparatusArt tab="colligative" size={36} />} actions={<button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>}>
        <div className="lc-form-grid">
          <FieldControl kind="select" id="coll-mode" label={t('colligative.mode')} value={f.mode} onChange={set('mode')} fullWidth={f.mode === 'osmotic'} options={MODES.map((m) => ({ value: m, label: t(`colligative.mode_${m}`) }))} />
          {f.mode !== 'osmotic' && <FieldControl kind="select" id="coll-solvent" label={t('colligative.solvent')} value={f.solvent} onChange={set('solvent')} options={Object.keys(SOLVENTS).map((k) => ({ value: k, label: t(`colligative.solvent_${k}`) }))} />}
          {f.mode === 'shift' && <FieldControl kind="number" label={t('colligative.molality')} value={f.molality} onChange={set('molality')} min="0" hint={t('colligative.molalityHint')} />}
          {f.mode === 'osmotic' && <><FieldControl kind="number" label={t('colligative.molarity')} value={f.molarity} onChange={set('molarity')} min="0" /><FieldControl kind="number" label={t('colligative.tempC')} value={f.tempC} onChange={set('tempC')} hint={t('colligative.tempCHint')} /></>}
          {f.mode === 'unknown' && <><FieldControl kind="number" label={t('colligative.deltaTf')} value={f.deltaTf} onChange={set('deltaTf')} min="0" hint={t('colligative.deltaTfHint')} /><FieldControl kind="number" label={t('colligative.solventMass')} value={f.solventKg} onChange={set('solventKg')} min="0" /><FieldControl kind="number" label={t('colligative.soluteMass')} value={f.massG} onChange={set('massG')} min="0" /></>}
          <FieldControl kind="number" label={t('colligative.iFactor')} value={f.iFactor} onChange={set('iFactor')} min="0" hint={t('colligative.iFactorHint')} />
        </div>
        <div className="lc-chips">
          {SOLUTES.map((s) => (
            <button key={s.formula} type="button" className="lc-chip" data-selected={f.iFactor === String(s.i) || undefined} onClick={() => set('iFactor')(String(s.i))}>
              {s.name ? `${s.formula} ${t(`colligative.${s.name}`)}` : s.formula} · i = {s.i}
            </button>
          ))}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {card ? <ResultCard {...card} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard> : !err && <div className="lc-empty"><ApparatusArt tab="colligative" size={56} /></div>}
      </WorkbenchOutput>
    </div>
  );
}
