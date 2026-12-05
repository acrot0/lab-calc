import React, { useState, useEffect, useMemo, useRef } from 'react';
import { bufferRecipe, bufferCapacity } from '../../calc/buffer.mjs';
import { BUFFER_PRESETS, PKA_REFERENCE_C, bufferPreset, correctedBuffer } from '../../calc/activity.mjs';
import {
  STANDARD_RECIPES, scaleRecipe, loadCustomRecipes, addCustomRecipe, removeCustomRecipe,
} from '../../calc/recipes.mjs';
import { NumField, TextField, Result, Warn, Err } from '../components/Fields.jsx';
import BufferDiagram from '../components/diagrams/BufferDiagram.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import BottleLabelModal from '../components/BottleLabelModal.jsx';
import { Icons } from '../icons.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

const RECIPE_VOL_CHIPS = [100, 250, 500, 1000];

export default function BufferTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [tabMode, setTabMode] = useState(restored?.tabMode ?? 'calc');
  const [preset, setPreset] = useState(restored?.preset ?? '');
  const [pka, setPka] = useState(restored?.pKa != null ? String(restored.pKa) : '4.76');
  const [ph, setPh] = useState(restored?.targetPh != null ? String(restored.targetPh) : '5.0');
  const [total, setTotal] = useState(restored?.totalConc != null ? String(restored.totalConc) : '0.1');
  const [tempC, setTempC] = useState(restored?.tempC != null ? String(restored.tempC) : String(PKA_REFERENCE_C));
  const [salt, setSalt] = useState(restored?.backgroundSalt != null ? String(restored.backgroundSalt) : '0');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [real, setReal] = useState(null);
  const [showDiagram, setShowDiagram] = useState(false);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const [labelInitial, setLabelInitial] = useState(null);

  // Standard & custom recipe library state
  const [customRecipes, setCustomRecipes] = useState(() => loadCustomRecipes());
  const [selectedRecipeId, setSelectedRecipeId] = useState(STANDARD_RECIPES[0].id);
  const [targetVolMl, setTargetVolMl] = useState('500');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPh, setCustomPh] = useState('7.4');
  const [customNotes, setCustomNotes] = useState('');
  const [customIngredients, setCustomIngredients] = useState([
    { name: '', formula: '', amountPerL: '', unit: 'g' },
  ]);
  const [customErr, setCustomErr] = useState(null);

  const allRecipes = useMemo(
    () => [...STANDARD_RECIPES, ...customRecipes],
    [customRecipes],
  );
  const selectedRecipe = useMemo(
    () => allRecipes.find((r) => r.id === selectedRecipeId) ?? STANDARD_RECIPES[0],
    [allRecipes, selectedRecipeId],
  );
  const isCustomSelected = useMemo(
    () => customRecipes.some((r) => r.id === selectedRecipe.id),
    [customRecipes, selectedRecipe],
  );

  const { scaled: scaledRecipe, error: recipeErr } = useMemo(() => {
    const vol = n(targetVolMl);
    if (!String(targetVolMl).trim()) return { scaled: null, error: null };
    try {
      return { scaled: scaleRecipe(selectedRecipe, vol), error: null };
    } catch (e) {
      return { scaled: null, error: errorMessage(e, t) };
    }
  }, [selectedRecipe, targetVolMl, t]);

  const recipeWorked = useMemo(() => {
    if (!scaledRecipe) return null;
    const steps = [
      {
        term: t('buffer.recipeScaleFactor'),
        value: t('common.worked_RecipeScale', {
          vol: fmt(scaledRecipe.targetVolumeMl, 2),
          factor: fmt(scaledRecipe.factor, 4),
        }),
      },
      ...scaledRecipe.ingredients.map((ing) => ({
        term: ing.name,
        value: t('common.worked_RecipeIngredient', {
          base: fmt(ing.amountPerL, 3),
          factor: fmt(scaledRecipe.factor, 4),
          amount: fmt(ing.scaledAmount, 3),
          unit: ing.unit,
        }),
      })),
    ];
    return steps;
  }, [scaledRecipe, t]);

  function handleSaveCustomRecipe() {
    try {
      const phVal = String(customPh).trim() === '' ? null : n(customPh);
      const created = addCustomRecipe({
        name: customName,
        ph: phVal,
        notes: customNotes,
        ingredients: customIngredients.map((ing) => ({
          name: ing.name,
          formula: ing.formula,
          amountPerL: n(ing.amountPerL),
          unit: ing.unit,
        })),
      });
      setCustomRecipes(loadCustomRecipes());
      setSelectedRecipeId(created.id);
      setCustomName('');
      setCustomPh('7.4');
      setCustomNotes('');
      setCustomIngredients([{ name: '', formula: '', amountPerL: '', unit: 'g' }]);
      setCustomErr(null);
      setShowCustomForm(false);
    } catch (e) {
      setCustomErr(errorMessage(e, t));
    }
  }

  function handleDeleteCustomRecipe() {
    if (!isCustomSelected) return;
    const next = removeCustomRecipe(selectedRecipe.id);
    setCustomRecipes(next);
    setSelectedRecipeId(STANDARD_RECIPES[0].id);
  }

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!String(pka).trim() || !String(ph).trim() || !String(total).trim()) return null;
    const inputs = {
      pKa: n(pka), targetPh: n(ph), totalConc: n(total),
      tempC: n(tempC), backgroundSalt: n(salt),
    };
    return { inputs, outputs: bufferRecipe(inputs) };
  }, [pka, ph, total, tempC, salt]);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError ? errorMessage(liveError, t) : null);

  /*
   * Loading a preset sets the pKa and the temperature parameters together.
   *
   * ΔH and the two charges are not derivable from a pKa, and a buffer whose
   * name is known but whose ΔH is not is a buffer whose temperature correction
   * cannot be computed. Picking from this list is what makes the correction
   * available at all; typing a pKa by hand still works and simply gets the
   * ideal model with the activity correction, which is what a pKa alone
   * supports.
   */
  const chosen = bufferPreset(preset);

  function applyPreset(name) {
    setPreset(name);
    const p = bufferPreset(name);
    if (!p) return;
    setPka(String(p.pKa25));
  }

  // The temperature correction needs a ΔH; without a preset there is none, and
  // the field is disabled rather than silently ignored.
  const tempUsable = Boolean(chosen);

  // Henderson-Hasselbalch rearranged for the ratio, then the ratio applied to
  // the total concentration — the two steps the equation hides.
  const worked = useMemo(() => {
    if (!out) return null;
    const ratio = out.ratio;
    return [
      { term: 'pH', value: t('common.worked_Henderson') },
      {
        term: t('buffer.ratioUnit'),
        value: t('common.worked_RatioStep', {
          ph: fmt(n(ph), 4), pka: fmt(out.pKa, 4), ratio: fmt(ratio, 4),
        }),
      },
      {
        term: t('buffer.totalConc'),
        value: t('common.worked_ConcStep', {
          total: fmtSci(n(total), 4),
          acid: fmtSci(out.acidConc, 4),
          base: fmtSci(out.baseConc, 4),
        }),
      },
    ];
  }, [out, ph, total, t]);

  const calcLabelInitial = useMemo(() => {
    if (!out) return null;
    const name = chosen ? t(`buffer.preset_${chosen.name}`) : t('buffer.labelCustomTitle');
    const workingPh = real?.ph ?? n(ph);
    const parts = [
      `${t('buffer.acid')} ${fmtSci(out.acidConc, 3)} M`,
      `${t('buffer.base')} ${fmtSci(out.baseConc, 3)} M`,
    ];
    if (n(salt) > 0) {
      parts.push(`${t('buffer.backgroundSalt')} ${fmt(n(salt), 3)} M`);
    }
    return {
      title: name,
      concentration: `${fmtSci(n(total), 4)} mol/L · pH ${fmt(workingPh, 2)}`,
      summary: parts.join(' · '),
      lot: '',
      location: '',
      storage: 'RT',
    };
  }, [out, chosen, real, ph, total, salt, t]);

  const recipeLabelInitial = useMemo(() => {
    if (!scaledRecipe) return null;
    const name = scaledRecipe.nameKey ? t(scaledRecipe.nameKey) : scaledRecipe.name;
    const concParts = [];
    if (scaledRecipe.ph != null) concParts.push(`pH ${fmt(scaledRecipe.ph, 2)}`);
    concParts.push(`${fmt(scaledRecipe.targetVolumeMl, 1)} mL`);
    const summary = scaledRecipe.ingredients
      .map((ing) => `${ing.name} ${fmt(ing.scaledAmount, 3)} ${ing.unit}`)
      .join(', ');
    return {
      title: name,
      concentration: concParts.join(' · '),
      summary,
      lot: '',
      location: '',
      storage: 'RT',
    };
  }, [scaledRecipe, t]);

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

  useEffect(() => { setSubmittedErr(null); }, [preset, pka, ph, total, tempC, salt]);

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
      kind: 'bufferRecipe',
      inputs: liveResult.inputs,
      outputs: liveResult.outputs,
      summary: recordSummary({ kind: 'bufferRecipe', inputs: liveResult.inputs, outputs: liveResult.outputs }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  /*
   * Buffer capacity at the pH the solution will actually sit at.
   *
   * `real.ph` when the activity correction is available, the target otherwise.
   * Using the target when a corrected reading exists would quote the capacity
   * of a solution nobody is going to have — the corrected pH can be a tenth of
   * a unit away, and β falls steeply on either side of the peak.
   */
  const capacity = useMemo(() => {
    const pKa25 = n(pka);
    const totalConc = n(total);
    const workingPh = real?.ph ?? n(ph);
    if (![pKa25, totalConc, workingPh].every(Number.isFinite) || totalConc <= 0) return null;
    try {
      return bufferCapacity({ pKa: real?.pKa ?? pKa25, totalConc, ph: workingPh });
    } catch {
      return null;
    }
  }, [pka, total, ph, real]);

  const capacityWorked = useMemo(() => {
    if (!capacity) return null;
    const workingPh = real?.ph ?? n(ph);
    const pkaUsed = real?.pKa ?? n(pka);
    return [
      { term: t('common.formula'), value: t('common.worked_BufferCapacity') },
      { term: t('buffer.capacityRatio'), value: t('common.worked_BufferCapacityRatio', {
        ph: fmt(workingPh, 3), pka: fmt(pkaUsed, 3), ratio: fmt(capacity.ratio, 4),
      }) },
      { term: `${t('buffer.acid')} / ${t('buffer.base')}`, value: t('common.worked_BufferCapacitySplit', {
        total: fmtSci(n(total), 4), ratio: fmt(capacity.ratio, 4),
        base: fmtSci(capacity.baseConc, 4), acid: fmtSci(capacity.acidConc, 4),
      }) },
      { term: t('buffer.capacityPair'), value: t('common.worked_BufferCapacityPair', {
        total: fmtSci(n(total), 4), pair: fmtSci(capacity.buffer, 4),
      }) },
      { term: t('buffer.capacityWater'), value: t('common.worked_BufferCapacityWater', {
        water: fmtSci(capacity.water, 4),
      }) },
      { term: t('buffer.capacityOf'), value: t('common.worked_BufferCapacityTotal', {
        pair: fmtSci(capacity.buffer, 4), water: fmtSci(capacity.water, 4),
        total: fmtSci(capacity.total, 4),
      }) },
      { term: t('buffer.capacityMax'), value: t('common.worked_BufferCapacityMax', {
        max: fmtSci(capacity.maxCapacity, 4), pct: `${fmt(capacity.fraction * 100, 1)}%`,
      }) },
    ];
  }, [capacity, real, pka, ph, total, t]);

  function run() {
    try {
      const inputs = {
        pKa: n(pka), targetPh: n(ph), totalConc: n(total),
        tempC: n(tempC), backgroundSalt: n(salt),
      };
      const r = bufferRecipe(inputs);
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify(inputs);
      onRecord({
        kind: 'bufferRecipe', inputs, outputs: r,
        summary: recordSummary({ kind: 'bufferRecipe', inputs, outputs: r }, t),
      });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  /*
   * The corrected model runs alongside the ideal one rather than replacing it.
   *
   * Both answers are shown because the difference is the point: a user who sees
   * "5.00 by the recipe, 4.91 as it will read" has learned something a single
   * number cannot tell them. It runs on the same effect as nothing else — it
   * does not need the Calculate button, because it is a model evaluation rather
   * than a record-worthy calculation, and requiring a press to see it would
   * make the ideal number look like the answer.
   */
  useEffect(() => {
    const pKa25 = n(pka);
    const targetPh = n(ph);
    const totalConc = n(total);
    if (![pKa25, targetPh, totalConc].every(Number.isFinite) || totalConc <= 0) {
      setReal(null);
      return;
    }
    try {
      setReal(correctedBuffer({
        pKa25,
        deltaH: chosen?.deltaH ?? 0,
        tempC: tempUsable ? n(tempC) : PKA_REFERENCE_C,
        targetPh,
        totalConc,
        backgroundSalt: Math.max(0, n(salt) || 0),
        acidCharge: chosen?.acidCharge ?? 0,
        baseCharge: chosen?.baseCharge ?? -1,
      }));
    } catch {
      setReal(null);
    }
  }, [pka, ph, total, tempC, salt, chosen, tempUsable]);

  return (
    <Card>
      <div className="field">
        <div className="seg" role="group" aria-label={t('buffer.tabModeLabel')}>
          <button
            type="button"
            className={`seg-btn${tabMode === 'calc' ? ' is-on' : ''}`}
            aria-pressed={tabMode === 'calc'}
            onClick={() => setTabMode('calc')}
          >
            {t('buffer.tabModeCalc')}
          </button>
          <button
            type="button"
            className={`seg-btn${tabMode === 'recipes' ? ' is-on' : ''}`}
            aria-pressed={tabMode === 'recipes'}
            onClick={() => setTabMode('recipes')}
          >
            {t('buffer.tabModeRecipes')}
          </button>
        </div>
      </div>

      {tabMode === 'calc' && (
        <>
          <div className="field">
        <label htmlFor="buffer-preset">{t('buffer.preset')}</label>
        <select id="buffer-preset" value={preset} onChange={(e) => applyPreset(e.target.value)}>
          <option value="">{t('buffer.presetCustom')}</option>
          {BUFFER_PRESETS.map((p) => (
            <option key={p.name} value={p.name}>
              {`${t(`buffer.preset_${p.name}`)} — pKa ${p.pKa25}`}
            </option>
          ))}
        </select>
      </div>

      <div className="row">
        <NumField label={t('buffer.pka')} value={pka} onChange={setPka} hint={t('buffer.pkaHint')} />
        <NumField label={t('buffer.targetPh')} value={ph} onChange={setPh} />
      </div>
      <NumField label={t('buffer.totalConc')} value={total} onChange={setTotal} min="0" hint={t('buffer.totalConcHint')} />

      {/* The two fields that turn the ideal answer into the real one. Both are
          inert without a preset, because ΔH and the charges are what a preset
          carries and a bare pKa does not. */}
      <div className="row">
        <NumField
          label={t('buffer.tempC')}
          value={tempUsable ? tempC : String(PKA_REFERENCE_C)}
          onChange={setTempC}
          hint={tempUsable ? t('buffer.tempHint') : t('buffer.tempNeedsPreset')}
          disabled={!tempUsable}
        />
        <NumField label={t('buffer.backgroundSalt')} value={salt} onChange={setSalt} min="0"
          hint={t('buffer.saltHint')} />
      </div>

      <div className="row row-actions">
        <button className="primary" onClick={run}>{t('common.calc')}</button>
        {/* Collapsed by default. The diagram explains the equation, which is
            worth reading once — not on every visit, and not while typing a
            number into the field above it. */}
        <button className="link-btn" onClick={() => setShowDiagram((v) => !v)}>
          {showDiagram ? t('diagram.hide') : t('diagram.show')}
        </button>
        {/* The bench steps, drawn. Separate from the equation diagram because
            they answer different questions: that one says why the pH holds,
            this one says what to do with your hands, in what order. */}
        <ProcedureFlow
          kind="bufferRecipe"
          inputs={{
            pKa: n(pka), targetPh: n(ph), totalConc: n(total),
            tempC: n(tempC), backgroundSalt: n(salt),
          }}
          outputs={out}
          theme={theme}
        />
      </div>
      {showDiagram && <BufferDiagram pka={n(pka) || 4.76} theme={theme} />}
      {err && <Err>{err}</Err>}
      {out && !out.inRange && <Warn>{t('buffer.warning')}</Warn>}

      {real && !real.inDaviesRange && <Warn>{t('buffer.tooSalty')}</Warn>}

      {out && (
        <div className="result-actions">
          <button
            type="button"
            className="control bottle-label-btn"
            onClick={() => setLabelInitial(calcLabelInitial)}
          >
            <Icons.meta aria-hidden="true" />
            <span>{t('label.button')}</span>
          </button>
        </div>
      )}

      <Result
        value={out ? fmt(out.ratio, 3) : null}
        unit={t('buffer.ratioUnit')}
        note={out ? t('buffer.equation', { pka: fmt(out.pKa, 2), log: fmt(Math.log10(out.ratio), 3) }) : null}
        rows={out ? [
          [t('buffer.acid'), `${fmtSci(out.acidConc, 4)} mol/L`],
          [t('buffer.base'), `${fmtSci(out.baseConc, 4)} mol/L`],
          [t('buffer.range'), out.inRange ? t('buffer.inRange') : t('buffer.outOfRange')],
        ] : null}
        worked={worked}
        workedLabel={t('common.worked')}
      />

      {/* The corrected reading, in its own result block so the two numbers sit
          side by side rather than one replacing the other. */}
      {real && (
        <Result
          value={fmt(real.ph, 3)}
          unit="pH"
          note={t('buffer.realNote', {
            ideal: fmt(real.idealPh, 3),
            temp: fmt(real.tempC, 0),
          })}
          rows={[
            [t('buffer.pkaAtTemp'), fmt(real.pKa, 3)],
            [t('buffer.tempShift'), `${real.pKaShift >= 0 ? '+' : ''}${fmt(real.pKaShift, 3)}`],
            [t('buffer.ionicStrength'), `${fmtSci(real.ionicStrength, 4)} mol/L`],
            [t('buffer.gammaAcid'), fmt(real.gammaAcid, 3)],
            [t('buffer.gammaBase'), fmt(real.gammaBase, 3)],
            [t('buffer.activityShift'), `${real.activityShift >= 0 ? '+' : ''}${fmt(real.activityShift, 3)}`],
            [t('buffer.idealPh'), fmt(real.idealPh, 3)],
          ]}
          worked={[
            { term: t('buffer.pkaAtTemp'), value: t('common.worked_VantHoff', { pka25: fmt(real.pKa25, 3), pka: fmt(real.pKa, 3), temp: fmt(real.tempC, 0) }) },
            { term: t('buffer.ionicStrength'), value: t('common.worked_IonicStep', { I: fmtSci(real.ionicStrength, 4) }) },
            { term: t('buffer.activityShift'), value: t('common.worked_ActivityStep', { gamma: fmt(real.gammaBase, 3), shift: fmt(real.activityShift, 3) }) },
          ]}
          workedLabel={t('common.worked')}
        />
      )}

      {/*
        Buffer capacity — how much the buffer actually resists.

        The tab has always answered "what do I weigh out", and the `inRange`
        flag has always been a yes/no against pKa ± 1. This is the number behind
        that flag: β at the working pH, and what fraction of the best this pair
        can do. It is what turns "within range ✓" into "it will hold, but only
        at 40% of its strength".

        It is computed from the same `pKa` and `totalConc` the recipe used, and
        from the *working* pH rather than the target — those differ once the
        activity correction is on, and the capacity that matters is the one at
        the pH the solution will actually sit at.
      */}
      {capacity && (
        <Result
          value={fmtSci(capacity.total, 4)}
          unit={t('buffer.capacityUnit')}
          note={t('buffer.capacityNote')}
          rows={[
            [t('buffer.capacityMax'), fmtSci(capacity.maxCapacity, 4)],
            [t('buffer.capacityFraction'), `${fmt(capacity.fraction * 100, 1)}%`],
            [t('buffer.capacityPair'), fmtSci(capacity.buffer, 4)],
            [t('buffer.capacityWater'), fmtSci(capacity.water, 4)],
            [t('buffer.capacityAcid'), `${fmtSci(capacity.acidConc, 4)} mol/L`],
            [t('buffer.capacityBase'), `${fmtSci(capacity.baseConc, 4)} mol/L`],
          ]}
          worked={capacityWorked}
          workedLabel={t('common.worked')}
        />
      )}
        </>
      )}

      {tabMode === 'recipes' && (
        <>
          <div className="field">
            <label htmlFor="buffer-recipe-select">{t('buffer.recipeSelect')}</label>
            <div className="row" style={{ alignItems: 'center' }}>
              <select
                id="buffer-recipe-select"
                value={selectedRecipe.id}
                onChange={(e) => setSelectedRecipeId(e.target.value)}
              >
                <optgroup label={t('buffer.recipeStandardGroup')}>
                  {STANDARD_RECIPES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {`${t(r.nameKey)} (pH ${fmt(r.ph, 1)})`}
                    </option>
                  ))}
                </optgroup>
                {customRecipes.length > 0 && (
                  <optgroup label={t('buffer.recipeCustomGroup')}>
                    {customRecipes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.ph != null ? `${r.name} (pH ${fmt(r.ph, 1)})` : r.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {isCustomSelected && (
                <button
                  type="button"
                  className="control"
                  onClick={handleDeleteCustomRecipe}
                  aria-label={t('buffer.deleteRecipe')}
                >
                  <Icons.remove />
                  <span>{t('buffer.deleteRecipe')}</span>
                </button>
              )}
            </div>
          </div>

          <NumField
            label={t('buffer.recipeTargetVol')}
            value={targetVolMl}
            onChange={setTargetVolMl}
            min="0"
            hint={t('buffer.recipeTargetVolHint')}
          />

          <div className="stock-chips" role="group" aria-label={t('buffer.recipeQuickVols')}>
            {RECIPE_VOL_CHIPS.map((vol) => (
              <button
                key={vol}
                type="button"
                className="chip"
                aria-pressed={n(targetVolMl) === vol}
                onClick={() => setTargetVolMl(String(vol))}
              >
                {vol} mL
              </button>
            ))}
          </div>

          <div className="row row-actions">
            <button
              type="button"
              className="control"
              aria-expanded={showCustomForm}
              onClick={() => {
                setShowCustomForm((v) => !v);
                setCustomErr(null);
              }}
            >
              {showCustomForm ? <Icons.close /> : <Icons.add />}
              <span>{t('buffer.addCustomRecipe')}</span>
            </button>
          </div>

          {showCustomForm && (
            <div className="result" style={{ marginTop: 'var(--s4)' }}>
              <div className="row">
                <TextField
                  id="custom-recipe-name"
                  label={t('buffer.customName')}
                  value={customName}
                  onChange={setCustomName}
                  placeholder={t('buffer.customNamePlaceholder')}
                />
                <NumField
                  id="custom-recipe-ph"
                  label={t('buffer.customPh')}
                  value={customPh}
                  onChange={setCustomPh}
                  min="0"
                />
              </div>
              <TextField
                id="custom-recipe-notes"
                label={t('buffer.customNotes')}
                value={customNotes}
                onChange={setCustomNotes}
                placeholder={t('buffer.customNotesPlaceholder')}
              />
              <div className="ion-list">
                {customIngredients.map((ing, i) => (
                  <div className="mix-row" key={i}>
                    <TextField
                      id={`custom-ing-name-${i}`}
                      label={t('buffer.colIngredient')}
                      value={ing.name}
                      onChange={(v) => setCustomIngredients((prev) => prev.map((row, j) => (j === i ? { ...row, name: v } : row)))}
                    />
                    <NumField
                      id={`custom-ing-amt-${i}`}
                      label={t('buffer.customAmountPerL')}
                      value={ing.amountPerL}
                      min="0"
                      onChange={(v) => setCustomIngredients((prev) => prev.map((row, j) => (j === i ? { ...row, amountPerL: v } : row)))}
                    />
                    <div className="field">
                      <label htmlFor={`custom-ing-unit-${i}`}>{t('buffer.customUnit')}</label>
                      <select
                        id={`custom-ing-unit-${i}`}
                        value={ing.unit}
                        onChange={(e) => setCustomIngredients((prev) => prev.map((row, j) => (j === i ? { ...row, unit: e.target.value } : row)))}
                      >
                        <option value="g">g</option>
                        <option value="mL">mL</option>
                      </select>
                    </div>
                    {customIngredients.length > 1 && (
                      <button
                        type="button"
                        className="icon-btn ion-del"
                        aria-label={t('buffer.removeIngredient')}
                        onClick={() => setCustomIngredients((prev) => prev.filter((_, j) => j !== i))}
                      >
                        <Icons.close />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="row row-actions">
                <button
                  type="button"
                  className="control"
                  onClick={() => setCustomIngredients((prev) => [...prev, { name: '', formula: '', amountPerL: '', unit: 'g' }])}
                >
                  <Icons.add />
                  <span>{t('buffer.addIngredient')}</span>
                </button>
                <button type="button" className="primary" onClick={handleSaveCustomRecipe}>
                  {t('common.save')}
                </button>
              </div>
              {customErr && <Err>{customErr}</Err>}
            </div>
          )}

          {recipeErr && <Err>{recipeErr}</Err>}

          {scaledRecipe && (
            <div>
              <div className="result-actions">
                <button
                  type="button"
                  className="control bottle-label-btn"
                  onClick={() => setLabelInitial(recipeLabelInitial)}
                >
                  <Icons.meta aria-hidden="true" />
                  <span>{t('label.button')}</span>
                </button>
              </div>
              <Result
                value={fmt(scaledRecipe.targetVolumeMl, 1)}
                unit="mL"
                note={scaledRecipe.nameKey ? t(scaledRecipe.nameKey) : scaledRecipe.name}
                rows={[
                  [t('buffer.recipePh'), scaledRecipe.ph != null ? fmt(scaledRecipe.ph, 2) : '—'],
                  [t('buffer.recipeFactor'), `${fmt(scaledRecipe.factor, 4)}×`],
                  ...(scaledRecipe.citation ? [[t('buffer.recipeCitation'), scaledRecipe.citation]] : []),
                ]}
                worked={recipeWorked}
                workedLabel={t('common.worked')}
              />
              <div className="result">
                <table className="series-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('buffer.colIngredient')}</th>
                      <th scope="col">{t('buffer.colFormula')}</th>
                      <th scope="col">{t('buffer.colPerLitre')}</th>
                      <th scope="col">{t('buffer.colScaledAmount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scaledRecipe.ingredients.map((ing, i) => (
                      <tr key={`${ing.name}-${i}`}>
                        <td>
                          {ing.name}
                          {ing.note && <div className="hint">{ing.note}</div>}
                        </td>
                        <td style={{ fontFamily: 'var(--font-num)' }}>{ing.formula || '—'}</td>
                        <td style={{ fontFamily: 'var(--font-num)' }}>{`${fmt(ing.amountPerL, 3)} ${ing.unit}`}</td>
                        <td style={{ fontFamily: 'var(--font-num)' }}>
                          <strong>{`${fmt(ing.scaledAmount, 3)} ${ing.unit}`}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(scaledRecipe.notesKey || scaledRecipe.notes) && (
                  <div className="result-note" style={{ marginTop: 'var(--s3)' }}>
                    {scaledRecipe.notesKey ? t(scaledRecipe.notesKey) : scaledRecipe.notes}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
      <BottleLabelModal
        open={Boolean(labelInitial)}
        onClose={() => setLabelInitial(null)}
        initial={labelInitial}
      />
    </Card>
  );
}
