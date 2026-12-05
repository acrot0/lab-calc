import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  colligative, osmoticPressure, molarMassFromFreezingPoint, SOLVENTS, DILUTE_LIMIT,
} from '../../calc/colligative.mjs';
import { NumField, Result, Warn, Err } from '../components/Fields.jsx';
import { fmt, fmtSci, n, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

/**
 * Colligative properties: boiling point, freezing point, osmotic pressure, and
 * the reverse direction — molar mass of an unknown from the melting point drop.
 *
 * The van 't Hoff factor is a first-class input rather than a hidden default of
 * 1, because using 1 for a salt halves the predicted effect and the number
 * still looks reasonable.
 */
const MODES = ['shift', 'osmotic', 'unknown'];

/**
 * Common solutes, with the factor each one dissociates to.
 *
 * `name` is null for the ones whose formula is their name — NaCl is written the
 * same way in every language, so translating it would add a key that says
 * nothing. Only the three that have an ordinary-language name carry one.
 */
const SOLUTES = [
  { formula: 'NaCl', name: null, i: 2 },
  { formula: 'KCl', name: null, i: 2 },
  { formula: 'CaCl₂', name: null, i: 3 },
  { formula: 'MgSO₄', name: null, i: 2 },
  { formula: 'C₆H₁₂O₆', name: 'solute_glucose', i: 1 },
  { formula: 'C₁₂H₂₂O₁₁', name: 'solute_sucrose', i: 1 },
  { formula: 'CO(NH₂)₂', name: 'solute_urea', i: 1 },
];

function hasRequiredColligativeInputs({ mode, molality, iFactor, molarity, tempC, deltaTf, massG, solventKg }) {
  if (!String(iFactor).trim()) return false;
  if (mode === 'shift') return Boolean(String(molality).trim());
  if (mode === 'osmotic') return Boolean(String(molarity).trim() && String(tempC).trim());
  return Boolean(String(deltaTf).trim() && String(massG).trim() && String(solventKg).trim());
}

function computeColligative({ mode, solvent, molality, iFactor, molarity, tempC, deltaTf, massG, solventKg }) {
  let inputs;
  let r;
  if (mode === 'shift') {
    inputs = { mode, solvent, molality: n(molality), i: n(iFactor) };
    r = colligative(inputs);
  } else if (mode === 'osmotic') {
    inputs = { mode, molarity: n(molarity), i: n(iFactor), tempC: n(tempC) };
    r = osmoticPressure(inputs);
  } else {
    inputs = { mode, solvent, deltaTf: n(deltaTf), massG: n(massG), solventKg: n(solventKg), i: n(iFactor) };
    r = molarMassFromFreezingPoint(inputs);
  }
  return { inputs, rawOutputs: r, outputs: { mode, ...r } };
}

export default function ColligativeTab({ onRecord, restored }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(restored?.mode ?? 'shift');
  const [solvent, setSolvent] = useState(restored?.solvent ?? 'water');
  const [molality, setMolality] = useState(restored?.molality != null ? String(restored.molality) : '0.5');
  const [iFactor, setIFactor] = useState(restored?.i != null ? String(restored.i) : '1');
  const [molarity, setMolarity] = useState(restored?.molarity != null ? String(restored.molarity) : '0.15');
  const [tempC, setTempC] = useState(restored?.tempC != null ? String(restored.tempC) : '25');
  const [deltaTf, setDeltaTf] = useState(restored?.deltaTf != null ? String(restored.deltaTf) : '1.28');
  const [massG, setMassG] = useState(restored?.massG != null ? String(restored.massG) : '1');
  const [solventKg, setSolventKg] = useState(restored?.solventKg != null ? String(restored.solventKg) : '0.02');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    const spec = { mode, solvent, molality, iFactor, molarity, tempC, deltaTf, massG, solventKg };
    if (!hasRequiredColligativeInputs(spec)) return null;
    return computeColligative(spec);
  }, [mode, solvent, molality, iFactor, molarity, tempC, deltaTf, massG, solventKg]);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError ? errorMessage(liveError, t) : null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const sync = () => setAutoSave(loadAutoSave());
    const onStorage = (e) => {
      if (!e.key || e.key === AUTO_SAVE_KEY) sync();
    };
    window.addEventListener('lab-calc:autosave-change', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('lab-calc:autosave-change', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    setSubmittedErr(null);
  }, [mode, solvent, molality, iFactor, molarity, tempC, deltaTf, massG, solventKg]);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (!autoSave || !liveResult?.outputs) return;
    const stamp = JSON.stringify(liveResult.inputs);
    if (stamp === lastSavedStampRef.current) return;
    lastSavedStampRef.current = stamp;
    onRecord({
      kind: 'colligative',
      inputs: liveResult.inputs,
      outputs: liveResult.rawOutputs,
      summary: recordSummary({ kind: 'colligative', inputs: liveResult.inputs, outputs: liveResult.rawOutputs }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  function run() {
    try {
      const res = computeColligative({ mode, solvent, molality, iFactor, molarity, tempC, deltaTf, massG, solventKg });
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify(res.inputs);
      onRecord({
        kind: 'colligative',
        inputs: res.inputs,
        outputs: res.rawOutputs,
        summary: recordSummary({ kind: 'colligative', inputs: res.inputs, outputs: res.rawOutputs }, t),
      });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  const shown = shownFor(out, 'mode', mode);
  /*
   * The colligative laws, with the van't Hoff factor visible.
   *
   * i is the term students drop. A 0.1 mol/kg NaCl solution depresses the
   * freezing point twice as far as 0.1 mol/kg glucose, and the reason is this
   * one number — so the derivation shows it as a factor rather than folding it
   * into the result.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    const i = n(iFactor);

    if (shown.mode === 'shift') {
      return [
        { term: 'ΔTf', value: t('common.worked_DeltaTf') },
        {
          term: '',
          value: t('common.worked_DeltaTfStep', {
            i: fmt(i, 3), kf: fmt(shown.kf, 4), m: fmtSci(n(molality), 4), dtf: fmt(shown.deltaTf, 4),
          }),
        },
        {
          term: 'ΔTb',
          value: t('common.worked_DeltaTbStep', {
            i: fmt(i, 3), kb: fmt(shown.kb, 4), m: fmtSci(n(molality), 4), dtb: fmt(shown.deltaTb, 4),
          }),
        },
      ];
    }

    if (shown.mode === 'osmotic') {
      return [
        { term: 'π', value: t('common.worked_Pi') },
        {
          term: '',
          value: t('common.worked_PiStep', {
            i: fmt(i, 3), m: fmtSci(n(molarity), 4), temp: fmt(shown.tempK, 2), pi: fmt(shown.atm, 4),
          }),
        },
      ];
    }

    return [
      { term: 'M', value: t('common.worked_MolarMassFromKf') },
      {
        term: '',
        value: t('common.worked_MolarMassStep', {
          i: fmt(i, 3), kf: fmt(shown.kf, 4), mass: fmt(n(massG), 4),
          dtf: fmt(n(deltaTf), 4), solvent: fmt(n(solventKg), 4), M: fmt(shown.molarMass, 4),
        }),
      },
    ];
  }, [shown, iFactor, molality, molarity, massG, deltaTf, solventKg, t]);

  const solventName = t(`colligative.solvent_${solvent}`);

  return (
    <Card>
      <div className="field">
        <label htmlFor="coll-mode">{t('colligative.mode')}</label>
        <select id="coll-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => <option key={m} value={m}>{t(`colligative.mode_${m}`)}</option>)}
        </select>
      </div>

      {mode !== 'osmotic' && (
        <div className="field">
          <label htmlFor="coll-solvent">{t('colligative.solvent')}</label>
          <select id="coll-solvent" value={solvent} onChange={(e) => setSolvent(e.target.value)}>
            {Object.keys(SOLVENTS).map((k) => <option key={k} value={k}>{t(`colligative.solvent_${k}`)}</option>)}
          </select>
        </div>
      )}

      {mode === 'shift' && (
        <NumField label={t('colligative.molality')} value={molality} onChange={setMolality} min="0"
          hint={t('colligative.molalityHint')} />
      )}

      {mode === 'osmotic' && (
        <div className="row">
          <NumField label={t('colligative.molarity')} value={molarity} onChange={setMolarity} min="0" />
          <NumField label={t('colligative.tempC')} value={tempC} onChange={setTempC} hint={t('colligative.tempCHint')} />
        </div>
      )}

      {mode === 'unknown' && (
        <>
          <div className="row">
            <NumField label={t('colligative.deltaTf')} value={deltaTf} onChange={setDeltaTf} min="0"
              hint={t('colligative.deltaTfHint')} />
            <NumField label={t('colligative.solventMass')} value={solventKg} onChange={setSolventKg} min="0" />
          </div>
          <NumField label={t('colligative.soluteMass')} value={massG} onChange={setMassG} min="0" />
        </>
      )}

      <div className="stock-chips">
        {SOLUTES.map((s) => (
          <button key={s.formula} className="chip" onClick={() => setIFactor(String(s.i))}>
            {s.name ? `${s.formula} ${t(`colligative.${s.name}`)}` : s.formula} · i = {s.i}
          </button>
        ))}
      </div>
      <NumField label={t('colligative.iFactor')} value={iFactor} onChange={setIFactor} min="0"
        hint={t('colligative.iFactorHint')} />

      <button className="primary" onClick={run} style={{ marginTop: 'var(--s4)' }}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}

      {shown?.mode === 'shift' && (
        <Result value={fmt(shown.deltaTf, 4)} unit="K"
          note={t('colligative.shiftNote', { solvent: solventName, kf: shown.kf, kb: shown.kb })}
          rows={[
            [t('colligative.boilingPoint'), `${fmt(shown.boilingPoint, 3)} °C`],
            [t('colligative.freezingPoint'), `${fmt(shown.freezingPoint, 3)} °C`],
            [t('colligative.deltaTb'), `${fmt(shown.deltaTb, 4)} K`],
            [t('colligative.deltaTf'), `${fmt(shown.deltaTf, 4)} K`],
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}
      {shown?.mode === 'shift' && shown.diluteWarning && (
        <Warn>{errorMessage(shown.diluteWarning, t)}</Warn>
      )}
      {shown?.mode === 'shift' && !shown.diluteWarning && (
        <Warn>{t('colligative.diluteNote', { limit: DILUTE_LIMIT })}</Warn>
      )}

      {shown?.mode === 'osmotic' && (
        <Result value={fmt(shown.atm, 4)} unit="atm"
          note={t('colligative.osmoticNote', { osmolarity: fmtSci(shown.osmolarity, 4), tempK: fmt(shown.tempK, 2) })}
          rows={[
            [t('colligative.kPa'), `${fmt(shown.kPa, 2)} kPa`],
            [t('colligative.osmolarity'), `${fmtSci(shown.osmolarity, 4)} osmol/L`],
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}

      {shown?.mode === 'unknown' && (
        <Result value={fmt(shown.molarMass, 3)} unit="g/mol"
          note={t('colligative.unknownNote', { kf: fmt(shown.kf, 2), solvent: solventName })}
          rows={[
            [t('colligative.molality'), `${fmtSci(shown.molality, 5)} mol/kg`],
            [t('colligative.moles'), `${fmtSci(shown.moles, 5)} mol`],
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}
    </Card>
  );
}
