import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  moleConvert, cfuPerMl, nucleicAcid, masterMix, inVivoFormulation, COUNTABLE_MIN, COUNTABLE_MAX,
} from '../../calc/lab.mjs';
import { NumField, TextField, Result, Warn, Err, Worked } from '../components/Fields.jsx';
import { fmt, fmtSci, n, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

/**
 * Everyday bench arithmetic: moles, plating, nucleic acids, master mixes.
 *
 * Four modes, one kind (`lab`) in the history — the summary branches on `mode`,
 * the same shape the reagent tab uses.
 */
const MODES = ['moles', 'cfu', 'nucleic', 'mix', 'invivo'];
const NA_KINDS = ['dsDNA', 'ssDNA', 'RNA'];

/**
 * Which direction each mode's two-way choice starts on.
 *
 * Switching mode has to reset the direction, because the two modes share one
 * piece of state: leaving `conc` selected while the moles mode is showing means
 * neither segment is highlighted and the calculation silently takes the
 * fallback branch — a wrong answer with no visible cause.
 */
const DEFAULT_DIR = { moles: 'mass', nucleic: 'conc' };

function hasRequiredLabInputs(mode, dir, s) {
  if (mode === 'moles') {
    return Boolean(s.formula.trim() && (dir === 'mass' ? String(s.massG).trim() : String(s.moles).trim()));
  }
  if (mode === 'cfu') {
    return Boolean(String(s.colonies).trim() && String(s.dilutionFactor).trim() && String(s.platedVolumeMl).trim());
  }
  if (mode === 'nucleic') {
    return Boolean(String(s.lengthBp).trim() && (dir === 'conc' ? String(s.concNgPerUl).trim() : String(s.copiesPerUl).trim()));
  }
  if (mode === 'invivo') {
    return Boolean(
      String(s.doseMgKg).trim() && String(s.weightG).trim() && String(s.doseVolumeUl).trim()
      && String(s.animalCount).trim() && String(s.overagePct).trim() && String(s.dmsoPct).trim()
      && String(s.peg300Pct).trim() && String(s.tween80Pct).trim(),
    );
  }
  return s.components.length > 0
    && s.components.every((c) => String(c.perReaction).trim() !== '')
    && String(s.reactions).trim() !== ''
    && String(s.excess).trim() !== '';
}

/** Turn the raw string state into calc inputs plus the result. */
function compute(mode, dir, s) {
  if (mode === 'moles') {
    const inputs = {
      mode,
      formula: s.formula,
      volumeMl: s.volumeMl === '' ? undefined : n(s.volumeMl),
    };
    // The direction picks which of mass/moles is the given one; sending both
    // would be over-determined and the calc layer refuses it.
    if (dir === 'mass') inputs.massG = n(s.massG);
    else inputs.moles = n(s.moles);
    return { inputs, outputs: moleConvert(inputs) };
  }

  if (mode === 'cfu') {
    const inputs = {
      mode,
      colonies: n(s.colonies),
      dilutionFactor: n(s.dilutionFactor),
      platedVolumeMl: n(s.platedVolumeMl),
    };
    return { inputs, outputs: cfuPerMl(inputs) };
  }

  if (mode === 'nucleic') {
    const inputs = {
      mode,
      kind: s.naKind,
      lengthBp: n(s.lengthBp),
      volumeUl: s.volumeUl === '' ? undefined : n(s.volumeUl),
    };
    if (dir === 'conc') inputs.concNgPerUl = n(s.concNgPerUl);
    else inputs.copiesPerUl = n(s.copiesPerUl);
    return { inputs, outputs: nucleicAcid(inputs) };
  }

  if (mode === 'invivo') {
    const inputs = {
      mode,
      doseMgKg: n(s.doseMgKg),
      weightG: n(s.weightG),
      doseVolumeUl: n(s.doseVolumeUl),
      animalCount: n(s.animalCount),
      overagePct: n(s.overagePct),
      dmsoPct: n(s.dmsoPct),
      peg300Pct: n(s.peg300Pct),
      tween80Pct: n(s.tween80Pct),
    };
    return { inputs, outputs: inVivoFormulation(inputs) };
  }

  const components = s.components.map((c) => ({ name: c.name, perReaction: n(c.perReaction) }));
  const inputs = { mode, components, reactions: n(s.reactions), excessPercent: n(s.excess) };
  return { inputs, outputs: masterMix(inputs) };
}

export default function LabTab({ onRecord, restored }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(restored?.mode ?? 'moles');
  const [dir, setDir] = useState(restored?.massG != null ? 'mass' : restored?.concNgPerUl != null ? 'conc' : restored?.copiesPerUl != null ? 'copies' : 'mass');
  const [formula, setFormula] = useState(restored?.formula ?? 'NaCl');
  const [massG, setMassG] = useState(restored?.massG != null ? String(restored.massG) : '5.844');
  const [moles, setMoles] = useState(restored?.moles != null ? String(restored.moles) : '0.1');
  const [volumeMl, setVolumeMl] = useState(restored?.volumeMl != null ? String(restored.volumeMl) : '500');
  const [colonies, setColonies] = useState(restored?.colonies != null ? String(restored.colonies) : '150');
  const [dilutionFactor, setDilutionFactor] = useState(restored?.dilutionFactor != null ? String(restored.dilutionFactor) : '10000');
  const [platedVolume, setPlatedVolume] = useState(restored?.platedVolumeMl != null ? String(restored.platedVolumeMl) : '0.1');
  const [naKind, setNaKind] = useState(restored?.kind ?? 'dsDNA');
  const [lengthBp, setLengthBp] = useState(restored?.lengthBp != null ? String(restored.lengthBp) : '1000');
  const [concNg, setConcNg] = useState(restored?.concNgPerUl != null ? String(restored.concNgPerUl) : '100');
  const [copies, setCopies] = useState(restored?.copiesPerUl != null ? String(restored.copiesPerUl) : '1e10');
  const [volumeUl, setVolumeUl] = useState(restored?.volumeUl != null ? String(restored.volumeUl) : '50');
  const [components, setComponents] = useState(restored?.components ?? [
    { name: '2× Master Mix', perReaction: '10' },
    { name: 'Primer F', perReaction: '0.5' },
    { name: 'Primer R', perReaction: '0.5' },
    { name: 'Template', perReaction: '1' },
  ]);
  const [reactions, setReactions] = useState(restored?.reactions != null ? String(restored.reactions) : '24');
  const [excess, setExcess] = useState(restored?.excessPercent != null ? String(restored.excessPercent) : '10');
  const [doseMgKg, setDoseMgKg] = useState(restored?.doseMgKg != null ? String(restored.doseMgKg) : '10');
  const [weightG, setWeightG] = useState(restored?.weightG != null ? String(restored.weightG) : '20');
  const [doseVolumeUl, setDoseVolumeUl] = useState(restored?.doseVolumeUl != null ? String(restored.doseVolumeUl) : '200');
  const [animalCount, setAnimalCount] = useState(restored?.animalCount != null ? String(restored.animalCount) : '6');
  const [overagePct, setOveragePct] = useState(restored?.overagePct != null ? String(restored.overagePct) : '10');
  const [dmsoPct, setDmsoPct] = useState(restored?.dmsoPct != null ? String(restored.dmsoPct) : '10');
  const [peg300Pct, setPeg300Pct] = useState(restored?.peg300Pct != null ? String(restored.peg300Pct) : '40');
  const [tween80Pct, setTween80Pct] = useState(restored?.tween80Pct != null ? String(restored.tween80Pct) : '5');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');

  const effectiveDir = mode === 'moles' && dir !== 'mass' && dir !== 'moles'
    ? 'mass'
    : mode === 'nucleic' && dir !== 'conc' && dir !== 'copies'
      ? 'conc'
      : dir;

  const labSpec = {
    formula, massG, moles, volumeMl, colonies, dilutionFactor, platedVolumeMl: platedVolume,
    naKind, lengthBp, concNgPerUl: concNg, copiesPerUl: copies, volumeUl,
    components, reactions, excess,
    doseMgKg, weightG, doseVolumeUl, animalCount, overagePct, dmsoPct, peg300Pct, tween80Pct,
  };

  const deps = [mode, effectiveDir, formula, massG, moles, volumeMl, colonies, dilutionFactor, platedVolume,
    naKind, lengthBp, concNg, copies, volumeUl, components, reactions, excess,
    doseMgKg, weightG, doseVolumeUl, animalCount, overagePct, dmsoPct, peg300Pct, tween80Pct];

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!hasRequiredLabInputs(mode, effectiveDir, labSpec)) return null;
    const { inputs, outputs } = compute(mode, effectiveDir, labSpec);
    return { inputs, rawOutputs: outputs, outputs: { mode, ...outputs } };
  }, deps);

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

  useEffect(() => { setSubmittedErr(null); }, deps);

  // Switching between the two modes that own the direction selector must also
  // reset the direction itself, or the leftover value belongs to the mode that
  // is no longer on screen. Runs on the mode only, so the user's own choice
  // within a mode is not overridden.
  useEffect(() => {
    const d = DEFAULT_DIR[mode];
    if (d) setDir(d);
  }, [mode]);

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
      kind: 'lab',
      inputs: liveResult.inputs,
      outputs: liveResult.rawOutputs,
      summary: recordSummary({ kind: 'lab', inputs: liveResult.inputs, outputs: liveResult.rawOutputs }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  function run() {
    try {
      const { inputs, outputs } = compute(mode, effectiveDir, labSpec);
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify(inputs);
      onRecord({ kind: 'lab', inputs, outputs, summary: recordSummary({ kind: 'lab', inputs, outputs }, t) });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  const shown = shownFor(out, 'mode', mode);

  /*
   * Each mode's arithmetic, written out.
   *
   * These four are the bench calculations people most often do from memory and
   * get wrong by a factor of ten, so the point is to show the unit handling —
   * where the 10⁶ or the 10⁹ comes from — not just the answer.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    if (mode === 'moles') {
      const steps = [
        {
          term: t('common.worked_LabMoles'),
          value: t('common.worked_LabMolesStep', {
            mass: fmtSci(n(massG), 4),
            molarMass: fmt(shown.molarMass ?? 0, 4),
            moles: fmtSci(shown.moles ?? 0, 4),
          }),
        },
        {
          term: t('lab.particles'),
          value: t('common.worked_LabParticles', {
            moles: fmtSci(shown.moles ?? 0, 4),
            particles: fmtSci(shown.particles ?? 0, 4),
          }),
        },
      ];
      if (shown.molarity != null) {
        steps.push({
          term: 'C',
          value: t('common.worked_LabMolarity', {
            moles: fmtSci(shown.moles ?? 0, 4),
            volume: fmt(n(volumeMl) / 1000, 4),
            conc: fmtSci(shown.molarity, 4),
          }),
        });
      }
      return steps;
    }
    if (mode === 'cfu') {
      return [
        { term: t('common.worked_Cfu'), value: '' },
        {
          term: 'CFU/mL',
          value: t('common.worked_CfuStep', {
            colonies: fmtSci(n(colonies), 4),
            plated: fmt(n(platedVolume), 4),
            dilution: fmtSci(n(dilutionFactor), 4),
            cfu: fmtSci(shown.cfuPerMl ?? 0, 4),
          }),
        },
      ];
    }
    if (mode === 'nucleic') {
      return [
        { term: t('common.worked_NaPmol'), value: '' },
        {
          term: 'pmol/µL',
          value: t('common.worked_NaStep', {
            conc: fmtSci(shown.concNgPerUl ?? 0, 4),
            bp: fmt(n(lengthBp), 4),
            pmol: fmtSci(shown.pmolPerUl ?? 0, 4),
          }),
        },
        {
          term: 'copies/µL',
          value: t('common.worked_NaCopies', {
            copies: fmtSci(shown.copiesPerUl ?? 0, 4),
          }),
        },
      ];
    }
    if (mode === 'invivo') {
      const steps = [
        {
          term: 'C',
          value: t('common.worked_invivoConc', {
            dose: fmt(n(doseMgKg), 3),
            weight: fmt(n(weightG), 2),
            volUl: fmt(n(doseVolumeUl), 1),
            conc: fmtSci(shown.workingConcMgMl ?? 0, 4),
          }),
        },
        {
          term: 'V',
          value: t('common.worked_invivoVolume', {
            volUl: fmt(n(doseVolumeUl), 1),
            animals: fmt(n(animalCount), 0),
            overage: fmt(n(overagePct), 1),
            totalMl: fmt(shown.totalVolumeMl ?? 0, 3),
          }),
        },
        {
          term: 'm',
          value: t('common.worked_invivoMass', {
            conc: fmtSci(shown.workingConcMgMl ?? 0, 4),
            totalMl: fmt(shown.totalVolumeMl ?? 0, 3),
            mass: fmt(shown.totalCompoundMg ?? 0, 4),
          }),
        },
      ];
      if (shown.dmsoStockConcMgMl != null) {
        steps.push({
          term: 'DMSO',
          value: t('common.worked_invivoDmsoStock', {
            mass: fmt(shown.totalCompoundMg ?? 0, 4),
            dmsoMl: fmt(shown.dmsoMl ?? 0, 3),
            stockConc: fmtSci(shown.dmsoStockConcMgMl, 4),
          }),
        });
      }
      return steps;
    }
    return [
      {
        term: 'n',
        value: t('common.worked_MixStep', {
          reactions: fmt(n(reactions), 4),
          excess: fmt(n(excess), 4),
          total: fmt(shown.totalReactions ?? 0, 2),
        }),
      },
    ];
  }, [shown, mode, massG, volumeMl, colonies, platedVolume, dilutionFactor, lengthBp, reactions, excess,
    doseMgKg, weightG, doseVolumeUl, animalCount, overagePct, t]);
  const setComponent = (i, patch) => setComponents(components.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <Card>
      <div className="field">
        <label htmlFor="lab-mode">{t('lab.mode')}</label>
        <select id="lab-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => <option key={m} value={m}>{t(`lab.mode_${m}`)}</option>)}
        </select>
      </div>

      {mode === 'moles' && (
        <>
          <TextField label={t('common.formula')} value={formula} onChange={setFormula}
            hint={t('lab.formulaHint')} />
          <Direction id="moles-dir" label={t('lab.direction')} value={dir} onChange={setDir}
            options={[['mass', t('lab.dirMass')], ['moles', t('lab.dirMoles')]]} t={t} />
          {dir === 'mass'
            ? <NumField label={t('lab.mass')} value={massG} onChange={setMassG} min="0" />
            : <NumField label={t('lab.moles')} value={moles} onChange={setMoles} min="0" />}
          <NumField label={t('lab.volumeOptional')} value={volumeMl} onChange={setVolumeMl} min="0"
            hint={t('lab.volumeOptionalHint')} />
        </>
      )}

      {mode === 'cfu' && (
        <>
          <div className="row">
            <NumField label={t('lab.colonies')} value={colonies} onChange={setColonies} min="0" step="1" />
            <NumField label={t('lab.platedVolume')} value={platedVolume} onChange={setPlatedVolume} min="0"
              hint={t('lab.platedVolumeHint')} />
          </div>
          <NumField label={t('lab.dilutionFactor')} value={dilutionFactor} onChange={setDilutionFactor} min="0"
            hint={t('lab.dilutionFactorHint')} />
        </>
      )}

      {mode === 'nucleic' && (
        <>
          <div className="field">
            <label htmlFor="na-kind">{t('lab.naKind')}</label>
            <select id="na-kind" value={naKind} onChange={(e) => setNaKind(e.target.value)}>
              {NA_KINDS.map((k) => <option key={k} value={k}>{t(`lab.na_${k}`)}</option>)}
            </select>
          </div>
          <NumField label={t('lab.lengthBp')} value={lengthBp} onChange={setLengthBp} min="1"
            hint={t('lab.lengthBpHint')} />
          <Direction id="na-dir" label={t('lab.direction')} value={dir} onChange={setDir}
            options={[['conc', t('lab.dirConc')], ['copies', t('lab.dirCopies')]]} t={t} />
          {dir === 'conc'
            ? <NumField label={t('lab.concNg')} value={concNg} onChange={setConcNg} min="0" />
            : <NumField label={t('lab.copies')} value={copies} onChange={setCopies} min="0" />}
          <NumField label={t('lab.volumeUl')} value={volumeUl} onChange={setVolumeUl} min="0"
            hint={t('lab.volumeUlHint')} />
        </>
      )}

      {mode === 'mix' && (
        <>
          <div className="ion-list">
            {components.map((c, i) => (
              // Explicit ids: every row carries the same two labels, so a
              // derived id would repeat and strand all but the first row.
              <div className="mix-row" key={i}>
                <TextField id={`mix-name-${i}`} label={t('lab.componentName')} value={c.name}
                  onChange={(v) => setComponent(i, { name: v })} />
                <NumField id={`mix-vol-${i}`} label={t('lab.perReaction')} value={c.perReaction} min="0"
                  onChange={(v) => setComponent(i, { perReaction: v })} />
                {components.length > 1 && (
                  <button className="icon-btn ion-del" aria-label={t('lab.removeComponent')}
                    onClick={() => setComponents(components.filter((_, j) => j !== i))}>×</button>
                )}
              </div>
            ))}
          </div>
          <button className="control" onClick={() => setComponents([...components, { name: '', perReaction: '1' }])}>
            + {t('lab.addComponent')}
          </button>
          <div className="row">
            <NumField label={t('lab.reactions')} value={reactions} onChange={setReactions} min="1" step="1" />
            <NumField label={t('lab.excess')} value={excess} onChange={setExcess} min="0"
              hint={t('lab.excessHint')} />
          </div>
        </>
      )}

      {mode === 'invivo' && (
        <>
          <div className="row">
            <NumField label={t('lab.invivoDose')} value={doseMgKg} onChange={setDoseMgKg} min="0" />
            <NumField label={t('lab.invivoWeight')} value={weightG} onChange={setWeightG} min="0" />
          </div>
          <div className="row">
            <NumField label={t('lab.invivoDoseVol')} value={doseVolumeUl} onChange={setDoseVolumeUl} min="0" />
            <NumField label={t('lab.invivoAnimalCount')} value={animalCount} onChange={setAnimalCount} min="1" step="1" />
          </div>
          <NumField label={t('lab.invivoOverage')} value={overagePct} onChange={setOveragePct} min="0"
            hint={t('lab.invivoOverageHint')} />
          <div className="row">
            <NumField label={t('lab.invivoDmsoPct')} value={dmsoPct} onChange={setDmsoPct} min="0" />
            <NumField label={t('lab.invivoPeg300Pct')} value={peg300Pct} onChange={setPeg300Pct} min="0" />
          </div>
          <NumField
            label={t('lab.invivoTween80Pct')}
            value={tween80Pct}
            onChange={setTween80Pct}
            min="0"
            hint={t('lab.invivoSalineHint', {
              pct: fmt(Math.max(0, 100 - (n(dmsoPct) || 0) - (n(peg300Pct) || 0) - (n(tween80Pct) || 0)), 1),
            })}
          />
        </>
      )}

      <button className="primary" onClick={run} style={{ marginTop: 'var(--s4)' }}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}

      {shown?.mode === 'moles' && (
        <Result value={fmtSci(shown.moles, 4)} unit="mol"
          note={t('lab.molesNote', { molarMass: fmt(shown.molarMass, 2) })}
          rows={[
            [t('lab.mass'), `${fmtSci(shown.massG, 4)} g`],
            // Particles and copy numbers run to 1e22, where a plain decimal is
            // a wall of digits and Number#toString falls back to "6.02e+22".
            // The same is true downwards: a nanogram of solute is 1e-11 mol,
            // which fmt rounds to "0" and reads as an empty tube.
            [t('lab.particles'), fmtSci(shown.particles)],
            ...(shown.molarity != null
              ? [[t('lab.molarity'), `${fmtSci(shown.molarity, 4)} mol/L`]]
              : []),
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}

      {shown?.mode === 'cfu' && (
        <Result value={fmtSci(shown.cfuPerMl)} unit="CFU/mL"
          note={t('lab.cfuNote', { min: COUNTABLE_MIN, max: COUNTABLE_MAX })}
          worked={worked} workedLabel={t('common.worked')} />
      )}
      {shown?.mode === 'cfu' && shown.countWarning && (
        <Warn>{errorMessage(shown.countWarning, t)}</Warn>
      )}

      {shown?.mode === 'nucleic' && (
        <Result value={fmtSci(shown.pmolPerUl, 4)} unit="pmol/µL"
          note={t('lab.naNote', { kind: t(`lab.na_${naKind}`), residue: shown.residueMass })}
          rows={[
            [t('lab.concNg'), `${fmtSci(shown.concNgPerUl, 3)} ng/µL`],
            [t('lab.copies'), `${fmtSci(shown.copiesPerUl)} copies/µL`],
            ...(shown.totalNg != null
              ? [[t('lab.totalMass'), `${fmtSci(shown.totalNg, 3)} ng`], [t('lab.totalPmol'), `${fmtSci(shown.totalPmol, 3)} pmol`]]
              : []),
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}

      {shown?.mode === 'mix' && (
        <div className="result">
          <div className="result-main">
            {fmt(shown.totalReactions, 1)}<span className="unit">{t('lab.reactionUnits')}</span>
          </div>
          <div className="result-note">{t('lab.mixNote', { excess })}</div>
          <table className="series-table">
            <thead>
              <tr>
                <th scope="col">{t('lab.colComponent')}</th>
                <th scope="col">{t('lab.colPerReaction')}</th>
                <th scope="col">{t('lab.colTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.rows.map((r, i) => (
                <tr key={i}>
                  <th scope="row">{r.name}</th>
                  <td>{fmt(r.perReaction, 2)} µL</td>
                  <td>{fmt(r.total, 2)} µL</td>
                </tr>
              ))}
              <tr>
                <th scope="row">{t('lab.total')}</th>
                <td />
                <td>{fmt(shown.totalVolume, 2)} µL</td>
              </tr>
            </tbody>
          </table>
          <Worked steps={worked} label={t('common.worked')} />
        </div>
      )}

      {shown?.mode === 'invivo' && (() => {
        const volMap = {
          dmso: shown.dmsoMl,
          peg300: shown.peg300Ml,
          tween80: shown.tween80Ml,
          saline: shown.salineMl,
        };
        return (
          <div>
            <Result
              value={fmtSci(shown.workingConcMgMl, 4)}
              unit="mg/mL"
              note={t('lab.invivoNote', {
                dosePerAnimal: fmt(shown.dosePerAnimalMg, 4),
                overage: fmt(n(overagePct), 1),
              })}
              rows={[
                [t('lab.invivoTotalCompound'), `${fmt(shown.totalCompoundMg, 4)} mg`],
                [t('lab.invivoTotalVolume'), `${fmt(shown.totalVolumeMl, 3)} mL`],
                [t('lab.invivoSalinePct'), `${fmt(shown.salinePct, 1)}%`],
                ...(shown.dmsoStockConcMgMl != null
                  ? [[t('lab.invivoDmsoStockConc'), `${fmtSci(shown.dmsoStockConcMgMl, 4)} mg/mL`]]
                  : []),
              ]}
              worked={worked}
              workedLabel={t('common.worked')}
            />
            {shown.warnings?.includes('high_dmso') && (
              <Warn>{t('lab.invivoHighDmsoWarn', { pct: fmt(n(dmsoPct), 1) })}</Warn>
            )}
            <div className="result">
              <div className="result-note">{t('lab.invivoOrderTitle')}</div>
              <ol className="order-steps">
                {shown.orderOfAddition.map((solvent, idx) => (
                  <li key={solvent} className="order-step">
                    <span className="order-step-label">{`${idx + 1}. ${t(`lab.invivoSolvent_${solvent}`)}`}</span>
                    <strong className="order-step-vol" style={{ fontFamily: 'var(--font-num)' }}>
                      {`${fmt(volMap[solvent], 3)} mL`}
                    </strong>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        );
      })()}
    </Card>
  );
}

/** A two-option radio pair, used where the input direction is a real choice. */
function Direction({ id, label, value, onChange, options, t }) {
  return (
    <div className="field">
      <span className="field-label" id={`${id}-label`}>{label}</span>
      <div className="seg" role="radiogroup" aria-labelledby={`${id}-label`}>
        {options.map(([v, text]) => (
          <button key={v} role="radio" aria-checked={value === v}
            className={`seg-btn${value === v ? ' is-on' : ''}`} onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
      <span className="sr-only">{t('lab.directionHint')}</span>
    </div>
  );
}
