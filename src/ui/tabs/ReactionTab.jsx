import React, { useState, useEffect, useMemo } from 'react';
import {
  balanceEquation, limitingReagent, empiricalFormula, percentComposition, yieldSweep, stoichiometryTable,
} from '../../calc/reaction.mjs';
import { ATOMIC_WEIGHTS, molarMass } from '../../calc/solution.mjs';
import { loadActivePipettes } from '../../calc/pipette.mjs';
import { loadInventory } from '../inventory.mjs';
import { NumField, TextField, Result, Warn, Err, Worked } from '../components/Fields.jsx';
import YieldPlot from '../components/YieldPlot.jsx';
import { fmt, fmtSci, n, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import TabEmpty from '../components/TabEmpty.jsx';
import { ArtReaction } from '../components/Illustrations.jsx';
import { Icons } from '../icons.jsx';

/**
 * Reaction stoichiometry — balancing, limiting reagent, empirical formula,
 * and organic synthesis stoichiometry tables.
 *
 * All four modes answer questions about the same thing (what reacts with what,
 * and how much), so they share a tab rather than fragmenting across four.
 */
const MODES = ['balance', 'limiting', 'formula', 'stoichiometry'];
const SCALE_PRESETS = [0.5, 1, 2, 5, 10];
const STOICH_UNITS = ['g', 'mg', 'mmol', 'mol'];
const LIMITING_STATES = ['solid', 'liquid'];
const REAGENT_STATES = ['solid', 'liquid', 'solution'];

function parsedFormulaMw(formula) {
  if (!formula || !formula.trim()) return null;
  try {
    return molarMass(formula.trim());
  } catch {
    return null;
  }
}

function optionalNum(raw) {
  return String(raw ?? '').trim() === '' ? undefined : n(raw);
}

function makeDefaultReagent() {
  return {
    bottleId: '',
    name: '',
    formula: '',
    mw: '',
    eq: '1',
    state: 'solid',
    purityPct: '100',
    densityGml: '',
    molarityM: '',
  };
}

function applyBottleToLimiting(prev, bottle) {
  if (!bottle) return { ...prev, bottleId: '' };
  return {
    ...prev,
    bottleId: bottle.id,
    name: bottle.name || prev.name,
    formula: bottle.formula || prev.formula,
    purityPct: bottle.purity || prev.purityPct || '100',
    state: bottle.density ? 'liquid' : prev.state,
    densityGml: bottle.density || prev.densityGml,
  };
}

function applyBottleToReagent(prev, bottle) {
  if (!bottle) return { ...prev, bottleId: '' };
  const nextState = bottle.stockConc ? 'solution' : bottle.density ? 'liquid' : prev.state;
  return {
    ...prev,
    bottleId: bottle.id,
    name: bottle.name || prev.name,
    formula: bottle.formula || prev.formula,
    purityPct: bottle.purity || prev.purityPct || '100',
    state: nextState,
    densityGml: bottle.density || prev.densityGml,
    molarityM: bottle.stockConc || prev.molarityM,
  };
}

/** "Fe + O2 -> Fe2O3" → ['Fe', 'O2'] for the reagent rows. */
function reactantsOf(equation) {
  const [left] = String(equation).split(/\s*(?:->|→|=>|=)\s*/);
  if (!left) return [];
  return left.split('+').map((s) => s.trim().replace(/^\d+/, '')).filter((s) => s.length > 0);
}

function productsOf(equation) {
  const parts = String(equation).split(/\s*(?:->|→|=>|=)\s*/);
  if (parts.length !== 2) return [];
  return parts[1].split('+').map((s) => s.trim().replace(/^\d+/, '')).filter((s) => s.length > 0);
}

export default function ReactionTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(
    restored?.mode ?? (restored?.limiting ? 'stoichiometry' : 'balance'),
  );
  const [equation, setEquation] = useState(restored?.equation ?? 'Fe + O2 -> Fe2O3');

  // One amount per reactant, keyed by formula. Keyed rather than positional so
  // editing the equation does not shuffle a number onto the wrong reagent.
  const [amounts, setAmounts] = useState(() => {
    const seed = {};
    for (const f of reactantsOf(restored?.equation ?? 'Fe + O2 -> Fe2O3')) {
      seed[f] = restored?.amounts?.find((a) => a.formula === f)?.amount ?? '10';
    }
    return seed;
  });
  const [unit, setUnit] = useState(restored?.unit ?? 'g');
  const [yieldOf, setYieldOf] = useState(restored?.yieldOf ?? '');
  const [actualG, setActualG] = useState(restored?.actualG != null ? String(restored.actualG) : '');

  const [entries, setEntries] = useState(() => (
    restored?.entries?.length
      ? restored.entries.map((e) => ({ element: e.element, amount: String(e.amount) }))
      : [{ element: 'C', amount: '40' }, { element: 'H', amount: '6.72' }, { element: 'O', amount: '53.28' }]
  ));
  const [molarMassGmol, setMolarMassGmol] = useState(
    restored?.molarMassGmol != null ? String(restored.molarMassGmol) : '',
  );

  const [activePipettes, setActivePipettes] = useState(() => loadActivePipettes());
  const [shelfItems, setShelfItems] = useState(() => loadInventory(
    typeof localStorage !== 'undefined' ? localStorage : null,
  ));
  const [scale, setScale] = useState(restored?.scale != null ? String(restored.scale) : '1');
  const [limiting, setLimiting] = useState(() => ({
    bottleId: '',
    name: restored?.limiting?.name ?? 'Benzaldehyde',
    formula: restored?.limiting?.formula ?? 'C7H6O',
    mw: restored?.limiting?.mw != null ? String(restored.limiting.mw) : '',
    amount: restored?.limiting?.amount != null ? String(restored.limiting.amount) : '10',
    amountUnit: restored?.limiting?.amountUnit ?? 'mmol',
    purityPct: restored?.limiting?.purityPct != null ? String(restored.limiting.purityPct) : '99',
    state: restored?.limiting?.state ?? 'liquid',
    densityGml: restored?.limiting?.densityGml != null ? String(restored.limiting.densityGml) : '1.044',
  }));
  const [reagents, setReagents] = useState(() => (
    Array.isArray(restored?.reagents)
      ? restored.reagents.map((r) => ({
        bottleId: '',
        name: r.name ?? '',
        formula: r.formula ?? '',
        mw: r.mw != null ? String(r.mw) : '',
        eq: r.eq != null ? String(r.eq) : '1',
        state: r.state ?? 'solid',
        purityPct: r.purityPct != null ? String(r.purityPct) : '100',
        densityGml: r.densityGml != null ? String(r.densityGml) : '',
        molarityM: r.molarityM != null ? String(r.molarityM) : '',
      }))
      : [{
        bottleId: '',
        name: 'NaBH4',
        formula: 'NaBH4',
        mw: '',
        eq: '0.5',
        state: 'solid',
        purityPct: '98',
        densityGml: '',
        molarityM: '',
      }]
  ));
  const [product, setProduct] = useState(() => ({
    name: restored?.product?.name ?? 'Benzyl alcohol',
    formula: restored?.product?.formula ?? 'C7H8O',
    mw: restored?.product?.mw != null ? String(restored.product.mw) : '',
    eq: restored?.product?.eq != null ? String(restored.product.eq) : '1',
    actualMassG: restored?.product?.actualMassG != null ? String(restored.product.actualMassG) : '',
  }));

  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);

  const reactants = reactantsOf(equation);
  const products = productsOf(equation);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncPipettes = (e) => {
      setActivePipettes(Array.isArray(e?.detail) ? e.detail : loadActivePipettes());
    };
    const syncShelf = () => setShelfItems(loadInventory(
      typeof localStorage !== 'undefined' ? localStorage : null,
    ));
    const onStorage = (e) => {
      if (!e.key || e.key === 'lab-calc:pipettes') syncPipettes();
      syncShelf();
    };
    window.addEventListener('lab-calc:pipettes-change', syncPipettes);
    window.addEventListener('focus', syncShelf);
    window.addEventListener('storage', onStorage);
    window.addEventListener('lab-calc:storage', syncShelf);
    return () => {
      window.removeEventListener('lab-calc:pipettes-change', syncPipettes);
      window.removeEventListener('focus', syncShelf);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('lab-calc:storage', syncShelf);
    };
  }, []);

  // Drop amounts for reagents no longer in the equation, and seed new ones, so
  // editing the equation never leaves a stale number bound to nothing.
  useEffect(() => {
    setAmounts((prev) => {
      const next = {};
      for (const f of reactants) next[f] = prev[f] ?? '10';
      return next;
    });
  }, [equation]);

  useEffect(() => {
    setOut(null); setErr(null);
  }, [mode, equation, unit, yieldOf, actualG, molarMassGmol, entries, scale, limiting, reagents, product]);

  function buildStoichInputs() {
    const limMw = optionalNum(limiting.mw);
    const limPurity = String(limiting.purityPct).trim() === '' ? 100 : n(limiting.purityPct);
    const limPayload = {
      name: limiting.name.trim(),
      formula: limiting.formula.trim() || undefined,
      ...(limMw !== undefined ? { mw: limMw } : {}),
      amount: n(limiting.amount),
      amountUnit: limiting.amountUnit,
      purityPct: limPurity,
      state: limiting.state,
      ...(limiting.state === 'liquid' && String(limiting.densityGml).trim() !== ''
        ? { densityGml: n(limiting.densityGml) }
        : {}),
    };
    const reagentPayload = reagents.map((r) => {
      const rMw = optionalNum(r.mw);
      const base = {
        name: r.name.trim(),
        formula: r.formula.trim() || undefined,
        ...(rMw !== undefined ? { mw: rMw } : {}),
        eq: n(r.eq),
        state: r.state,
      };
      if (r.state === 'solution') {
        return { ...base, molarityM: n(r.molarityM) };
      }
      const rPurity = String(r.purityPct).trim() === '' ? 100 : n(r.purityPct);
      if (r.state === 'liquid') {
        return { ...base, purityPct: rPurity, densityGml: n(r.densityGml) };
      }
      return { ...base, purityPct: rPurity };
    });
    const hasProduct = Boolean(product.formula.trim() || String(product.mw).trim());
    const prodMw = optionalNum(product.mw);
    const productPayload = hasProduct ? {
      name: product.name.trim(),
      formula: product.formula.trim() || undefined,
      ...(prodMw !== undefined ? { mw: prodMw } : {}),
      eq: String(product.eq).trim() === '' ? 1 : n(product.eq),
      ...(String(product.actualMassG).trim() !== '' ? { actualMassG: n(product.actualMassG) } : {}),
    } : undefined;
    return {
      scale: n(scale),
      limiting: limPayload,
      reagents: reagentPayload,
      ...(productPayload ? { product: productPayload } : {}),
      activePipettes,
    };
  }

  useEffect(() => {
    setOut((prev) => {
      if (!prev || prev.mode !== 'stoichiometry') return prev;
      try {
        return { mode: 'stoichiometry', ...stoichiometryTable(buildStoichInputs()) };
      } catch {
        return prev;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePipettes]);

  function run() {
    try {
      if (mode === 'stoichiometry') {
        const inputs = { mode, ...buildStoichInputs() };
        const r = stoichiometryTable(inputs);
        setOut({ mode, ...r });
        setErr(null);
        onRecord({ kind: 'reaction', inputs, outputs: r, summary: recordSummary({ kind: 'reaction', inputs, outputs: r }, t) });
        return;
      }
      let inputs;
      let r;
      if (mode === 'balance') {
        inputs = { mode, equation };
        r = balanceEquation(inputs);
      } else if (mode === 'limiting') {
        const list = reactants.map((f) => ({ formula: f, amount: n(amounts[f]), unit }));
        inputs = { mode, equation, amounts: list, unit };
        if (yieldOf.trim().length > 0 && actualG.trim().length > 0) {
          inputs.yieldOf = yieldOf.trim();
          inputs.actualG = n(actualG);
        }
        r = limitingReagent(inputs);
      } else {
        const list = entries
          .filter((e) => e.element.trim().length > 0)
          .map((e) => ({ element: e.element.trim(), amount: n(e.amount) }));
        inputs = { mode, entries: list };
        if (molarMassGmol.trim().length > 0) inputs.molarMassGmol = n(molarMassGmol);
        r = empiricalFormula(inputs);
      }
      setOut({ mode, ...r });
      setErr(null);
      onRecord({ kind: 'reaction', inputs, outputs: r, summary: recordSummary({ kind: 'reaction', inputs, outputs: r }, t) });
    } catch (e) {
      setErr(errorMessage(e, t));
      setOut(null);
    }
  }

  const shown = shownFor(out, 'mode', mode);

  /*
   * The yield sweep, for the chart.
   *
   * Shown in limiting mode once a calculation has run, because the sweep needs
   * the same reactants and amounts the user already entered. One of them is
   * varied and the rest are held at what was typed, so the corner lands at the
   * balanced ratio between them.
   *
   * The varied reactant is the one that is **in excess** in the user's own
   * amounts. That is the instructive choice: the plateau is the answer to "why
   * did adding more of this do nothing", and asking that about the reactant
   * that was already limiting would show a line that only ever climbs.
   *
   * Nothing is drawn when there is only one reactant — a sweep of the sole
   * reagent has no ceiling and so no plateau, and the chart would be a straight
   * line restating the equation.
   */
  const sweep = useMemo(() => {
    if (!shown || shown.mode !== 'limiting') return null;
    const list = reactants.map((f) => ({ formula: f, amount: n(amounts[f]), unit }));
    if (list.length < 2) return null;
    if (!list.every((a) => Number.isFinite(a.amount) && a.amount > 0)) return null;
    const target = shown.products?.[0]?.formula;
    if (!target) return null;
    /*
     * The excess reactant, read from the result rather than recomputed. If
     * every reactant is limiting — a perfectly stoichiometric batch — there is
     * no excess row, and the first reactant is swept instead; the corner then
     * sits at the left edge and the chart honestly shows a line that only
     * climbs, which is what a stoichiometric batch does.
     */
    const excessFormula = shown.excess?.[0]?.formula ?? list[0].formula;
    try {
      return yieldSweep({
        equation: shown.equation ?? equation,
        amounts: list.filter((a) => a.formula !== excessFormula),
        varyOf: excessFormula,
        yieldOf: target,
      });
    } catch {
      return null;
    }
  }, [shown, reactants, amounts, unit, equation]);

  /*
   * The reasoning behind each mode's answer.
   *
   * Balancing is the one case where the result is not a number, so what is
   * shown is the check rather than a substitution: the per-element atom counts
   * on each side. For the other two the chain is short but every link matters
   * — moles, then extent, then the limiting reagent, then the yield.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    if (mode === 'stoichiometry') {
      return shown.worked ?? null;
    }
    if (mode === 'balance') {
      return [
        { term: t('common.worked_Balance'), value: '' },
        ...(shown.balanced ?? []).map((b) => ({
          term: b.element,
          value: t('common.worked_BalanceRow', { element: b.element, left: b.left, right: b.right }),
        })),
      ];
    }
    if (mode === 'limiting') {
      const steps = [];
      for (const r of shown.reactants ?? []) {
        steps.push({
          term: r.formula,
          value: t('common.worked_LimitingMoles', {
            formula: r.formula,
            amount: fmtSci(n(amounts[r.formula]), 4),
            unit,
            moles: fmtSci(r.extent * r.coefficient, 4),
          }),
        });
        steps.push({
          term: `ξ ${r.formula}`,
          value: t('common.worked_Extent', {
            moles: fmtSci(r.extent * r.coefficient, 4),
            coeff: r.coefficient,
            extent: fmtSci(r.extent, 5),
          }),
        });
      }
      steps.push({
        term: t('reaction.limitingUnit'),
        value: t('common.worked_LimitingWinner', {
          formula: shown.limiting,
          extent: fmtSci(shown.extent, 5),
        }),
      });
      for (const p of shown.products ?? []) {
        steps.push({
          term: p.formula,
          value: t('common.worked_Theoretical', {
            formula: p.formula,
            coeff: p.coefficient,
            extent: fmtSci(shown.extent, 5),
            molarMass: fmt(p.molarMass ?? 0, 4),
            mass: fmtSci(p.massG ?? 0, 4),
          }),
        });
      }
      if (shown.percentYield != null) {
        const row = (shown.products ?? []).find((p) => p.formula === shown.yieldOf);
        steps.push({
          term: t('reaction.percentYield'),
          value: t('common.worked_PercentYield', {
            actual: fmtSci(n(actualG), 4),
            theoretical: fmtSci(row?.massG ?? 0, 4),
            pct: fmt(shown.percentYield, 2),
          }),
        });
      }
      return steps;
    }
    // Empirical formula: the ratios only mean something once you can see the
    // division that produced them and the multiplier that scaled them back up.
    const ratios = shown.ratios ?? [];
    const min = Math.min(...ratios.map((r) => r.ratio || Infinity));
    const steps = ratios.map((r, i) => {
      const amount = n(entries[i]?.amount) || 0;
      const atomic = ATOMIC_WEIGHTS[r.element] ?? 1;
      return {
        term: r.element,
        value: t('common.worked_FormulaMoles', {
          element: r.element,
          amount: fmtSci(amount, 4),
          atomic: fmt(atomic, 4),
          mol: fmtSci(amount / atomic, 4),
        }),
      };
    });
    steps.push({
      term: '÷ min',
      value: ratios.map((r) => t('common.worked_FormulaRatio', {
        element: r.element,
        mol: fmtSci(r.ratio * min, 4),
        min: fmtSci(min, 4),
        ratio: fmt(r.ratio, 3),
      })).join('；'),
    });
    if (shown.multiplier != null) {
      steps.push({
        term: 'n',
        value: t('common.worked_FormulaMultiplier', {
          measured: fmt(n(molarMassGmol), 4),
          empirical: fmt(shown.molarMass / shown.multiplier, 4),
          n: shown.multiplier,
        }),
      });
    }
    return steps;
  }, [shown, mode, amounts, unit, entries, actualG, molarMassGmol, t]);
  const composition = mode === 'formula'
    ? (() => { try { return percentComposition({ formula: shown?.formula }); } catch { return null; } })()
    : null;

  return (
    /*
     * Full width, like the periodic table, and for a related reason: this tab's
     * headline result is a *sentence*, not a number.
     *
     * The two-column layout gives each side 269px of a 612px card. Measured
     * with a balanced equation as the result — `2KMnO4 + 16HCl -> 2KCl +
     * 2MnCl2 + 8H2O + 5Cl2` — the 34px headline wrapped to ten lines and 150px
     * tall. Every other tab's result is a number, which stays on one line at
     * that width (verified across six tabs: all 37px, one line).
     *
     * The layout exists so a tall result cannot push the Calculate button
     * down; that concern does not apply to a tab whose result is the width of
     * the column regardless.
     */
    <Card className="is-wide-result">
      <div className="field">
        <label htmlFor="rx-mode">{t('reaction.mode')}</label>
        <select id="rx-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => <option key={m} value={m}>{t(`reaction.mode_${m}`)}</option>)}
        </select>
      </div>

      {mode !== 'formula' && mode !== 'stoichiometry' && (
        <TextField label={t('reaction.equation')} value={equation} onChange={setEquation}
          hint={t('reaction.equationHint')} placeholder="Fe + O2 -> Fe2O3" />
      )}

      {mode === 'limiting' && (
        <>
          <div className="row">
            {reactants.map((f) => (
              <NumField key={f} id={`rx-amt-${f}`} label={f} value={amounts[f] ?? ''}
                onChange={(v) => setAmounts((p) => ({ ...p, [f]: v }))} min="0" />
            ))}
          </div>
          <div className="field">
            <label htmlFor="rx-unit">{t('reaction.unit')}</label>
            <select id="rx-unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="g">{t('reaction.unit_g')}</option>
              <option value="mol">{t('reaction.unit_mol')}</option>
            </select>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="rx-yield-of">{t('reaction.yieldOf')}</label>
              <select id="rx-yield-of" value={yieldOf} onChange={(e) => setYieldOf(e.target.value)}>
                <option value="">{t('reaction.none')}</option>
                {products.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
            <NumField label={t('reaction.actualG')} value={actualG} onChange={setActualG} min="0"
              hint={t('reaction.actualGHint')} />
          </div>
        </>
      )}

      {mode === 'formula' && (
        <>
          <div className="field">
            <label>{t('reaction.composition')}</label>
            <div className="hint">{t('reaction.compositionHint')}</div>
          </div>
          {entries.map((e, idx) => (
            <div className="mix-row" key={idx}>
              <div className="field">
                <label htmlFor={`rx-el-${idx}`}>{t('reaction.element')}</label>
                <select id={`rx-el-${idx}`} value={e.element}
                  onChange={(ev) => setEntries((p) => p.map((x, j) => (j === idx ? { ...x, element: ev.target.value } : x)))}>
                  {Object.keys(ATOMIC_WEIGHTS).map((el) => <option key={el} value={el}>{el}</option>)}
                </select>
              </div>
              <NumField id={`rx-amt-el-${idx}`} label={t('reaction.amount')} value={e.amount} min="0"
                onChange={(v) => setEntries((p) => p.map((x, j) => (j === idx ? { ...x, amount: v } : x)))} />
              <button className="chip" type="button"
                aria-label={t('reaction.removeRow')}
                onClick={() => setEntries((p) => (p.length > 1 ? p.filter((_, j) => j !== idx) : p))}>−</button>
            </div>
          ))}
          <button className="chip" type="button"
            onClick={() => setEntries((p) => [...p, { element: 'N', amount: '10' }])}>
            + {t('reaction.addRow')}
          </button>
          <NumField label={t('reaction.molarMassGmol')} value={molarMassGmol} onChange={setMolarMassGmol}
            min="0" hint={t('reaction.molarMassHint')} />
        </>
      )}

      {mode === 'stoichiometry' && (() => {
        const limMw = parsedFormulaMw(limiting.formula);
        const prodMw = parsedFormulaMw(product.formula);
        return (
          <div className="stoich-form">
            <div className="stoich-scale-row">
              <NumField
                id="rx-stoich-scale"
                label={t('reaction.stoichScale')}
                value={scale}
                onChange={setScale}
                min="0"
              />
              <div className="field">
                <span className="field-label">{t('reaction.stoichScalePresets')}</span>
                <div className="chip-row" role="group" aria-label={t('reaction.stoichScalePresets')}>
                  {SCALE_PRESETS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`chip${n(scale) === s ? ' is-on' : ''}`}
                      aria-pressed={n(scale) === s}
                      onClick={() => setScale(String(s))}
                    >
                      {`${s}×`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="stoich-section">
              <h3 className="stoich-section-title">{t('reaction.stoichLimitingTitle')}</h3>
              {shelfItems.length > 0 && (
                <div className="shelf-picker-row">
                  <label className="sr-only" htmlFor="rx-stoich-lim-shelf">{t('shelf.label')}</label>
                  <select
                    id="rx-stoich-lim-shelf"
                    className="shelf-picker"
                    value={limiting.bottleId}
                    aria-label={t('shelf.pick')}
                    onChange={(e) => {
                      const bottle = shelfItems.find((item) => item.id === e.target.value);
                      setLimiting((prev) => applyBottleToLimiting(prev, bottle));
                    }}
                  >
                    <option value="">{t('shelf.pick')}</option>
                    {shelfItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {item.formula ? ` (${item.formula})` : ''}
                        {item.purity ? ` · ${item.purity}%` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="row">
                <TextField
                  id="rx-stoich-lim-name"
                  label={t('reaction.stoichName')}
                  value={limiting.name}
                  onChange={(v) => setLimiting((p) => ({ ...p, name: v }))}
                />
                <TextField
                  id="rx-stoich-lim-formula"
                  label={t('common.formula')}
                  value={limiting.formula}
                  onChange={(v) => setLimiting((p) => ({ ...p, formula: v }))}
                  hint={limMw ? `${t('common.molarMass')} ${fmt(limMw, 2)} g/mol` : undefined}
                />
                <NumField
                  id="rx-stoich-lim-mw"
                  label={t('reaction.stoichMwOverride')}
                  value={limiting.mw}
                  onChange={(v) => setLimiting((p) => ({ ...p, mw: v }))}
                  min="0"
                />
              </div>
              <div className="row">
                <NumField
                  id="rx-stoich-lim-amt"
                  label={t('reaction.stoichAmount')}
                  value={limiting.amount}
                  onChange={(v) => setLimiting((p) => ({ ...p, amount: v }))}
                  min="0"
                />
                <div className="field">
                  <label htmlFor="rx-stoich-lim-unit">{t('reaction.unit')}</label>
                  <select
                    id="rx-stoich-lim-unit"
                    value={limiting.amountUnit}
                    onChange={(e) => setLimiting((p) => ({ ...p, amountUnit: e.target.value }))}
                  >
                    {STOICH_UNITS.map((u) => (
                      <option key={u} value={u}>{t(`reaction.stoichUnit_${u}`)}</option>
                    ))}
                  </select>
                </div>
                <NumField
                  id="rx-stoich-lim-purity"
                  label={t('reaction.stoichPurity')}
                  value={limiting.purityPct}
                  onChange={(v) => setLimiting((p) => ({ ...p, purityPct: v }))}
                  min="0"
                />
              </div>
              <div className="row">
                <div className="field">
                  <label htmlFor="rx-stoich-lim-state">{t('reaction.stoichState')}</label>
                  <select
                    id="rx-stoich-lim-state"
                    value={limiting.state}
                    onChange={(e) => setLimiting((p) => ({ ...p, state: e.target.value }))}
                  >
                    {LIMITING_STATES.map((st) => (
                      <option key={st} value={st}>{t(`reaction.stoichState_${st}`)}</option>
                    ))}
                  </select>
                </div>
                {limiting.state === 'liquid' && (
                  <NumField
                    id="rx-stoich-lim-density"
                    label={t('reaction.stoichDensity')}
                    value={limiting.densityGml}
                    onChange={(v) => setLimiting((p) => ({ ...p, densityGml: v }))}
                    min="0"
                  />
                )}
              </div>
            </div>

            <div className="stoich-section">
              <div className="stoich-section-head">
                <h3 className="stoich-section-title">{t('reaction.stoichReagentsTitle')}</h3>
                <button
                  type="button"
                  className="chip"
                  onClick={() => setReagents((prev) => [...prev, makeDefaultReagent()])}
                >
                  + {t('reaction.stoichAddReagent')}
                </button>
              </div>
              {reagents.map((r, idx) => {
                const rMw = parsedFormulaMw(r.formula);
                return (
                  <div className="stoich-reagent-card" key={idx}>
                    {shelfItems.length > 0 && (
                      <div className="shelf-picker-row">
                        <label className="sr-only" htmlFor={`rx-stoich-r-shelf-${idx}`}>{t('shelf.label')}</label>
                        <select
                          id={`rx-stoich-r-shelf-${idx}`}
                          className="shelf-picker"
                          value={r.bottleId}
                          aria-label={t('shelf.pick')}
                          onChange={(e) => {
                            const bottle = shelfItems.find((item) => item.id === e.target.value);
                            setReagents((prev) => prev.map((x, j) => (j === idx ? applyBottleToReagent(x, bottle) : x)));
                          }}
                        >
                          <option value="">{t('shelf.pick')}</option>
                          {shelfItems.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                              {item.formula ? ` (${item.formula})` : ''}
                              {item.purity ? ` · ${item.purity}%` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="row">
                      <TextField
                        id={`rx-stoich-r-name-${idx}`}
                        label={t('reaction.stoichName')}
                        value={r.name}
                        onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, name: v } : x)))}
                      />
                      <TextField
                        id={`rx-stoich-r-formula-${idx}`}
                        label={t('common.formula')}
                        value={r.formula}
                        onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, formula: v } : x)))}
                        hint={rMw ? `${t('common.molarMass')} ${fmt(rMw, 2)} g/mol` : undefined}
                      />
                      <NumField
                        id={`rx-stoich-r-mw-${idx}`}
                        label={t('reaction.stoichMwOverride')}
                        value={r.mw}
                        onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, mw: v } : x)))}
                        min="0"
                      />
                    </div>
                    <div className="row">
                      <NumField
                        id={`rx-stoich-r-eq-${idx}`}
                        label={t('reaction.stoichEq')}
                        value={r.eq}
                        onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, eq: v } : x)))}
                        min="0"
                      />
                      <div className="field">
                        <label htmlFor={`rx-stoich-r-state-${idx}`}>{t('reaction.stoichState')}</label>
                        <select
                          id={`rx-stoich-r-state-${idx}`}
                          value={r.state}
                          onChange={(e) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, state: e.target.value } : x)))}
                        >
                          {REAGENT_STATES.map((st) => (
                            <option key={st} value={st}>{t(`reaction.stoichState_${st}`)}</option>
                          ))}
                        </select>
                      </div>
                      {r.state !== 'solution' && (
                        <NumField
                          id={`rx-stoich-r-purity-${idx}`}
                          label={t('reaction.stoichPurity')}
                          value={r.purityPct}
                          onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, purityPct: v } : x)))}
                          min="0"
                        />
                      )}
                      {r.state === 'liquid' && (
                        <NumField
                          id={`rx-stoich-r-density-${idx}`}
                          label={t('reaction.stoichDensity')}
                          value={r.densityGml}
                          onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, densityGml: v } : x)))}
                          min="0"
                        />
                      )}
                      {r.state === 'solution' && (
                        <NumField
                          id={`rx-stoich-r-conc-${idx}`}
                          label={t('reaction.stoichMolarity')}
                          value={r.molarityM}
                          onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, molarityM: v } : x)))}
                          min="0"
                        />
                      )}
                      <button
                        type="button"
                        className="chip stoich-remove-btn"
                        aria-label={t('reaction.stoichRemoveReagent')}
                        onClick={() => setReagents((prev) => prev.filter((_, j) => j !== idx))}
                      >
                        −
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="stoich-section">
              <h3 className="stoich-section-title">{t('reaction.stoichProductTitle')}</h3>
              <div className="row">
                <TextField
                  id="rx-stoich-prod-name"
                  label={t('reaction.stoichName')}
                  value={product.name}
                  onChange={(v) => setProduct((p) => ({ ...p, name: v }))}
                />
                <TextField
                  id="rx-stoich-prod-formula"
                  label={t('common.formula')}
                  value={product.formula}
                  onChange={(v) => setProduct((p) => ({ ...p, formula: v }))}
                  hint={prodMw ? `${t('common.molarMass')} ${fmt(prodMw, 2)} g/mol` : undefined}
                />
                <NumField
                  id="rx-stoich-prod-mw"
                  label={t('reaction.stoichMwOverride')}
                  value={product.mw}
                  onChange={(v) => setProduct((p) => ({ ...p, mw: v }))}
                  min="0"
                />
              </div>
              <div className="row">
                <NumField
                  id="rx-stoich-prod-eq"
                  label={t('reaction.stoichEq')}
                  value={product.eq}
                  onChange={(v) => setProduct((p) => ({ ...p, eq: v }))}
                  min="0"
                />
                <NumField
                  id="rx-stoich-prod-actual"
                  label={t('reaction.actualG')}
                  value={product.actualMassG}
                  onChange={(v) => setProduct((p) => ({ ...p, actualMassG: v }))}
                  min="0"
                  hint={t('reaction.actualGHint')}
                />
              </div>
            </div>
          </div>
        );
      })()}

      <button className="primary" onClick={run} style={{ marginTop: 'var(--s4)' }}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}
      {/* 342px of card was empty here. `ArtReaction` was written for this
          screen and had never been rendered anywhere — the notice modal uses a
          warning icon instead, because a modal that says "not for clinical use"
          wants a warning mark rather than a picture of chemistry. */}
      {!shown && <TabEmpty art={<ArtReaction />} hint={t('empty.reaction')} />}

      {shown?.mode === 'balance' && (
        <Result value={shown.equation}
          note={t('reaction.balanceNote')}
          worked={worked} workedLabel={t('common.worked')}
          rows={[
            ...shown.reactants.map((s) => [s.formula, String(s.coefficient)]),
            ...shown.products.map((s) => [s.formula, String(s.coefficient)]),
          ]} />
      )}

      {shown?.mode === 'limiting' && (
        <>
          <Result value={shown.limiting} unit={t('reaction.limitingUnit')}
            note={t('reaction.extentNote', { extent: fmtSci(shown.extent, 5) })}
            worked={worked} workedLabel={t('common.worked')}
            rows={shown.products.map((p) => [
              `${p.formula} ${t('reaction.theoretical')}`,
              `${fmtSci(p.massG, 4)} g / ${fmtSci(p.moles, 5)} mol`,
            ])} />
          {shown.excess.length > 0 && (
            <div className="result-grid">
              {shown.excess.map((x) => (
                <div key={x.formula}>
                  <span>{t('reaction.excessLeft', { formula: x.formula })}</span>
                  <strong>{fmtSci(x.massG, 4)} g / {fmtSci(x.molesLeft, 5)} mol</strong>
                </div>
              ))}
            </div>
          )}
          {shown.percentYield != null && (
            <Result value={fmt(shown.percentYield, 2)} unit="%"
              note={t('reaction.percentYieldNote', { formula: shown.yieldOf ?? '' })}
              worked={worked} workedLabel={t('common.worked')} />
          )}
          {/* Below the numbers, because it explains them rather than replacing
              them: the table says how much this batch makes, the chart says
              what more of one reactant would do. */}
          {sweep && <YieldPlot sweep={sweep} theme={theme} />}
        </>
      )}

      {shown?.mode === 'formula' && (
        <>
          <Result value={shown.formula}
            note={shown.molecularFormula
              ? t('reaction.formulaNoteMolecular', { empirical: shown.empiricalFormula, n: shown.multiplier, M: fmt(shown.molecularMass, 3) })
              : t('reaction.formulaNote', { M: fmt(shown.molarMass, 3) })}
            worked={worked} workedLabel={t('common.worked')}
            rows={shown.ratios.map((r) => [`${r.element} :`, fmt(r.ratio, 4)])} />
          {composition && (
            <div className="result-grid">
              {composition.map((c) => (
                <div key={c.element}>
                  <span>{c.element} · {t('reaction.massPercent')}</span>
                  <strong>{fmt(c.massPercent, 2)} %</strong>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {shown?.mode === 'stoichiometry' && (() => {
        const tableRows = [
          { ...shown.limiting, isLimiting: true },
          ...shown.reagents.map((r) => ({ ...r, isLimiting: false })),
        ];
        return (
          <div className="result stoich-result">
            <table className="series-table stoich-table">
              <thead>
                <tr>
                  <th scope="col">{t('reaction.stoichColReagent')}</th>
                  <th scope="col">{t('reaction.stoichColEq')}</th>
                  <th scope="col">{t('reaction.stoichColMmol')}</th>
                  <th scope="col">{t('reaction.stoichColMass')}</th>
                  <th scope="col">{t('reaction.stoichColVolume')}</th>
                  <th scope="col">{t('reaction.stoichColPipette')}</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row, idx) => {
                  const pip = row.pipette;
                  const decimals = pip && pip.stepUl < 0.1 ? 2 : 1;
                  const massStr = row.grossMassG == null
                    ? '—'
                    : row.grossMassG < 1
                      ? `${fmtSci(row.grossMassG * 1000, 4)} mg`
                      : `${fmtSci(row.grossMassG, 4)} g`;
                  const volStr = row.volumeMl == null
                    ? '—'
                    : row.volumeMl < 1
                      ? `${fmtSci(row.volumeUl, 4)} µL`
                      : `${fmtSci(row.volumeMl, 4)} mL`;
                  return (
                    <tr key={idx} className={row.isLimiting ? 'is-limiting' : undefined}>
                      <th scope="row">
                        <div className="stoich-reagent-cell">
                          <strong>{row.name || row.formula || t('reaction.stoichReagentFallback', { n: idx })}</strong>
                          <span className="stoich-reagent-meta">
                            {row.formula ? `${row.formula} · ` : ''}
                            {row.mw != null ? `${fmtSci(row.mw, 4)} g/mol` : ''}
                            {row.isLimiting ? ` · ${t('reaction.stoichLimitingTag')}` : ''}
                          </span>
                        </div>
                      </th>
                      <td>{fmt(row.eq, 2)}</td>
                      <td>{fmtSci(row.mmol, 4)}</td>
                      <td>{massStr}</td>
                      <td>{volStr}</td>
                      <td>
                        {pip ? (
                          <span
                            className={`pipette-badge is-${pip.status}`}
                            title={t(`pipette.status_${pip.status}`)}
                          >
                            {(pip.status === 'below_min' || pip.status === 'low_range') && (
                              <Icons.warning aria-hidden="true" />
                            )}
                            {pip.status === 'multi_dispense'
                              ? `${pip.pipette.label} ×${pip.splits} · ${pip.perSplitUl.toFixed(decimals)} µL`
                              : `${pip.pipette.label} · ${pip.dialedUl.toFixed(decimals)} µL`}
                          </span>
                        ) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {shown.product && (
              <div className="stoich-product-card">
                <Result
                  value={fmtSci(shown.product.theoreticalMassG, 4)}
                  unit="g"
                  note={t('reaction.stoichProductSummary', {
                    name: shown.product.name || shown.product.formula || t('reaction.stoichProductDefault'),
                    mmol: fmtSci(shown.product.theoreticalMmol, 4),
                  })}
                  rows={[
                    [t('reaction.stoichTheoreticalMmol'), `${fmtSci(shown.product.theoreticalMmol, 4)} mmol`],
                    [t('reaction.stoichYieldPct'), shown.product.yieldPct != null ? `${fmt(shown.product.yieldPct, 1)}%` : '—'],
                    [t('reaction.stoichAtomEconomy'), shown.product.atomEconomyPct != null ? `${fmt(shown.product.atomEconomyPct, 1)}%` : '—'],
                  ]}
                  worked={worked}
                />
              </div>
            )}

            {!shown.product && <Worked steps={worked} label={t('common.worked')} />}
          </div>
        );
      })()}

      <Warn>{t('reaction.disclaimer')}</Warn>
    </Card>
  );
}
