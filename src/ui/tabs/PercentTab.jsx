import React, { useState, useEffect, useMemo, useRef } from 'react';
import { percentToMolarity, molarityToPercent, preparePercentSolution } from '../../calc/titration.mjs';
import { molarMass } from '../../calc/solution.mjs';
import { NumField, TextField, Result, Warn, Err } from '../components/Fields.jsx';
import { UncertaintyPanel, Contribution } from '../components/UncertaintyPanel.jsx';
import { fmt, fmtSci, fmtMeasured, n, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { glasswareUncertainty, weighingUncertainty } from '../../calc/instruments.mjs';
import { productUncertainty } from '../../calc/uncertainty.mjs';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

/*
 * The budget for a percent solution.
 *
 *   mass = (p/100) × V
 *
 * The same shape as the weighing tab — a solid into a flask — so it gets the
 * same two terms and for the same reasons. `p` carries none of its own: it is
 * the concentration the user *chose*, and the question is how well the
 * preparation hits it, not whether the choice was right.
 *
 * A percent solution is w/v here, so the volume is the flask and the balance
 * reads the mass directly; there is no molar mass in the path.
 */
function percentBudget({ massG, volumeMl, flaskMl, flaskGrade, tempC, readabilityG, linearityG }) {
  const flask = glasswareUncertainty({
    kind: 'flask', nominalMl: flaskMl, grade: flaskGrade, temperatureC: tempC,
  });
  const balance = weighingUncertainty({
    massG, readabilityG, linearityG, tared: true,
  });
  return {
    flask,
    balance,
    mass: { value: massG, unc: balance.unc },
    volume: { value: volumeMl, unc: flask.unc },
  };
}

function computePercent({ mode, formula, percent, volume, molarity, molarMassVal }) {
  if (mode === 'prepare') {
    const inputs = { percent: n(percent), volumeMl: n(volume), formula };
    const r = preparePercentSolution(inputs);
    const conv = percentToMolarity({ percent: inputs.percent, formula });
    return {
      inputs,
      outputs: { ...r, mode, molarity: conv, molarMass: molarMassVal },
      recordOutputs: { massG: r.massG, molarity: conv },
      summaryOutputs: { massG: r.massG },
    };
  }
  const inputs = { molarity: n(molarity), formula };
  const pct = molarityToPercent(inputs);
  return {
    inputs,
    outputs: { percent: pct, mode, molarity: inputs.molarity, molarMass: molarMassVal },
    recordOutputs: { percent: pct },
    summaryOutputs: {},
  };
}

export default function PercentTab({ onRecord, restored }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(restored?.mode ?? 'prepare');
  const [formula, setFormula] = useState(restored?.formula ?? 'NaCl');
  const [percent, setPercent] = useState(restored?.percent != null ? String(restored.percent) : '10');
  const [volume, setVolume] = useState(restored?.volumeMl != null ? String(restored.volumeMl) : '100');
  const [molarity, setMolarity] = useState(restored?.molarity != null ? String(restored.molarity) : '1');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');

  /*
   * The glassware and the balance, collapsed by default.
   *
   * Defaults rather than blanks, for the reason the weighing tab states: a
   * budget with a missing input reports *less* uncertainty than there is, and
   * the user has no way to see that it was incomplete.
   */
  const [uncOpen, setUncOpen] = useState(false);
  const [flaskMl, setFlaskMl] = useState('100');
  const [flaskGrade, setFlaskGrade] = useState('A');
  const [tempC, setTempC] = useState('20');
  const [readabilityG, setReadabilityG] = useState('0.0001');
  const [linearityG, setLinearityG] = useState('0.0002');

  const M = useMemo(() => {
    try { return molarMass(formula); } catch { return null; }
  }, [formula]);

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!formula.trim() || !M) return null;
    if (mode === 'prepare') {
      if (!String(percent).trim() || !String(volume).trim()) return null;
    } else if (!String(molarity).trim()) {
      return null;
    }
    return computePercent({ mode, formula, percent, volume, molarity, molarMassVal: M });
  }, [mode, formula, percent, volume, molarity, M]);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError && M ? errorMessage(liveError, t) : null);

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

  useEffect(() => { setSubmittedErr(null); }, [mode, formula, percent, volume, molarity]);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (!autoSave || !liveResult?.outputs) return;
    const stamp = JSON.stringify({ mode: liveResult.outputs.mode, inputs: liveResult.inputs });
    if (stamp === lastSavedStampRef.current) return;
    lastSavedStampRef.current = stamp;
    onRecord({
      kind: 'percentSolution',
      inputs: liveResult.inputs,
      outputs: liveResult.recordOutputs,
      summary: recordSummary({ kind: 'percentSolution', inputs: liveResult.inputs, outputs: liveResult.summaryOutputs }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  function run() {
    try {
      const res = computePercent({ mode, formula, percent, volume, molarity, molarMassVal: M });
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify({ mode, inputs: res.inputs });
      onRecord({
        kind: 'percentSolution',
        inputs: res.inputs,
        outputs: res.recordOutputs,
        summary: recordSummary({ kind: 'percentSolution', inputs: res.inputs, outputs: res.summaryOutputs }, t),
      });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  // Gate the output on the mode that produced it: the reset effect runs after
  // render, so a mode switch would otherwise paint the previous direction's
  // result under the new direction's labels for one frame.
  const shown = shownFor(out, 'mode', mode);

  /*
   * The budget, with the relative figure computed on the *concentration*.
   *
   * The headline result is the mass to weigh, but what the preparation is
   * trying to hit is a concentration — and that is `mass / volume`, so both
   * instruments belong in the relative figure. The absolute figure printed
   * beside the mass is the balance's own term, because that is the reading the
   * user will watch on the display.
   */
  const budget = useMemo(() => {
    if (!shown || shown.mode !== 'prepare') return null;
    try {
      /*
       * Every instrument field arrives as a string — they are text inputs — and
       * the calc layer rejects a string with `mustBeFinite`. Converting here
       * rather than inside `percentBudget` keeps that module's contract the same
       * as the other budget helpers, which all take numbers.
       */
      const b = percentBudget({
        massG: shown.massG, volumeMl: shown.volumeMl,
        flaskMl: n(flaskMl), flaskGrade,
        tempC: n(tempC), readabilityG: n(readabilityG), linearityG: n(linearityG),
      });
      const combined = productUncertainty([
        { value: b.mass.value, unc: b.mass.unc, power: 1 },
        { value: b.volume.value, unc: b.volume.unc, power: 1 },
      ]);
      return {
        ...b,
        combined,
        relative: combined.value === 0 ? 0 : combined.unc / combined.value,
      };
    } catch {
      return null;
    }
  }, [shown, flaskMl, flaskGrade, tempC, readabilityG, linearityG]);


  /*
   * The conversion, shown.
   *
   * Percentage by mass and molarity are two views of one solution, and the
   * bridge between them is the molar mass alone — w/v% is grams per 100 mL, so
   * multiplying mol/L by g/mol and dividing by 10 lands in the right unit.
   * Density plays no part, which is worth knowing because it is the term people
   * reach for first and the reason a hand-check against a measured density
   * disagrees.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    if (mode === 'prepare') {
      const mass = shown.massG ?? 0;
      const volMl = n(volume);
      return [
        {
          term: 'm',
          value: t('common.worked_PercentStep', {
            percent: fmt(n(percent), 4),
            volume: fmt(volMl, 4),
            grams: fmtSci(mass, 4),
            per100: fmtSci(volMl > 0 ? (mass / volMl) * 100 : 0, 4),
          }),
        },
        {
          term: 'C',
          value: t('common.worked_MolarityStep', {
            molarMass: fmt(shown.molarMass ?? 0, 4),
            conc: fmtSci(shown.molarity ?? 0, 4),
            percent: fmt(n(percent), 4),
          }),
        },
      ];
    }
    return [
      {
        term: 'C → w/v%',
        value: t('common.worked_MolarityStep', {
          molarMass: fmt(shown.molarMass ?? 0, 4),
          conc: fmtSci(shown.molarity ?? 0, 4),
          percent: fmt(shown.percent ?? 0, 4),
        }),
      },
    ];
  }, [shown, mode, percent, volume, t]);


  // The solubility check returns a code plus params, so the message follows the
  // UI language rather than being frozen in whichever language produced it.
  const solubilityMsg = shown?.solubilityWarning
    ? errorMessage({ code: shown.solubilityWarning.code, params: shown.solubilityWarning.params }, t)
    : null;

  return (
    <Card>
      <div className="field">
        <label htmlFor="pct-mode">{t('percent.mode')}</label>
        <select id="pct-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="prepare">{t('percent.modePrepare')}</option>
          <option value="toPercent">{t('percent.modeToPercent')}</option>
        </select>
      </div>

      <TextField
        label={t('common.formula')} value={formula} onChange={setFormula}
        placeholder={t('common.formulaPlaceholder')}
        hint={M ? `${t('common.molarMass')} ${M.toFixed(3)} g/mol` : t('common.formulaPlaceholder')}
        error={formula && !M ? t('common.formulaUnparseable') : null}
      />

      {mode === 'prepare' ? (
        <>
          <NumField label={t('percent.percentLabel')} value={percent} onChange={setPercent} min="0" hint={t('percent.percentHint')} />
          <NumField label={t('percent.volumeLabel')} value={volume} onChange={setVolume} min="0" />
        </>
      ) : (
        <NumField label={t('percent.molarityLabel')} value={molarity} onChange={setMolarity} min="0" />
      )}

      <button className="primary" onClick={run} disabled={!M}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}
      {solubilityMsg && <Warn>{solubilityMsg}</Warn>}

      {mode === 'prepare' ? (
        <Result
          value={shown ? fmtSci(shown.massG, 4) : null}
          unit={t('percent.unit')}
          note={shown ? t('percent.notePrepare', { volume: shown.volumeMl, molarity: fmtSci(shown.molarity, 4) }) : null}
          rows={shown ? [
            [t('percent.unit'), `${fmtSci(shown.massG, 4)} g`],
            [t('percent.equivalentConc'), `${fmtSci(shown.molarity, 4)} mol/L`],
            [t('common.molarMass'), `${fmt(shown.molarMass, 3)} g/mol`],
          ] : null}
          unc={uncOpen && budget ? {
            ...fmtMeasured(budget.mass.value, budget.mass.unc, { unit: ' g' }),
            detail: `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%`,
          } : null}
          worked={worked}
          workedLabel={t('common.worked')}
        />
      ) : (
        <Result
          value={shown ? fmt(shown.percent, 4) : null}
          unit={t('percent.unitPercent')}
          note={shown ? t('percent.notePercent', { percent: fmt(shown.percent, 4), formula }) : null}
          rows={shown ? [
            [t('percent.unitPercent'), `${fmt(shown.percent, 4)} %`],
            [t('common.concentration'), `${shown.molarity} mol/L`],
            [t('common.molarMass'), `${fmt(shown.molarMass, 3)} g/mol`],
          ] : null}
          worked={worked}
          workedLabel={t('common.worked')}
        />
      )}

      {/*
        Only in prepare mode. The other direction is a unit conversion between
        two ways of naming one solution — there is no instrument in it, and a
        budget would have to invent one.
      */}
      {mode === 'prepare' && (
        <UncertaintyPanel
          open={uncOpen}
          onToggle={() => setUncOpen((v) => !v)}
          budget={budget}
          state={{ flaskMl, setFlaskMl, flaskGrade, setFlaskGrade, tempC, setTempC,
            readabilityG, setReadabilityG, linearityG, setLinearityG }}
        >
          <Contribution
            label={t('unc.uncBalance')} value={budget?.mass.value}
            unc={budget?.balance.unc} unit="g"
          />
        </UncertaintyPanel>
      )}
    </Card>
  );
}
