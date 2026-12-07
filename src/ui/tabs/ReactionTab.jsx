import React, { useEffect, useMemo, useState } from 'react';
import { balanceEquation, limitingReagent, empiricalFormula, percentComposition, yieldSweep, stoichiometryTable, parseFormula, ATOMIC_WEIGHTS, molarMass } from '../../core/formula';
import { monoisotopicMass, adductMasses, isotopeDistribution } from '../../core/elements';
import { arrayMin } from '../../core/branded';
import { loadActivePipettes } from '../../core/bench';
import { loadInventory } from '../inventory.mjs';
import { WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';

const MODES = ['balance', 'limiting', 'formula', 'stoichiometry', 'hrms'];
const SCALE_PRESETS = [0.5, 1, 2, 5, 10];
const STOICH_UNITS = ['g', 'mg', 'mmol', 'mol'];
const LIMITING_UNITS = ['mg', 'g', 'kg', 'mol'];
const LIMITING_STATES = ['solid', 'liquid'];
const REAGENT_STATES = ['solid', 'liquid', 'solution'];
const ADDUCT_KEYS = ['[M+H]+', '[M+Na]+', '[M+K]+', '[M+NH4]+', '[M-H]-', '[M+Cl]-', '[M+HCOO]-', '[M+2H]2+'];
const HRMS_PRESETS = [
  { id: 'caffeine', label: 'Caffeine (C8H10N4O2)', formula: 'C8H10N4O2' },
  { id: 'aspirin', label: 'Aspirin (C9H8O4)', formula: 'C9H8O4' },
  { id: 'bromobenz', label: 'C6H5Br (Br)', formula: 'C6H5Br' },
  { id: 'dichlor', label: 'C6H4Cl2 (Cl₂)', formula: 'C6H4Cl2' },
];

const parsedFormulaMw = (formula) => { try { return formula?.trim() ? molarMass(formula.trim()) : null; } catch { return null; } };
const optionalNum = (raw) => (String(raw ?? '').trim() === '' ? undefined : n(raw));
const makeDefaultReagent = () => ({ bottleId: '', name: '', formula: '', mw: '', eq: '1', state: 'solid', purityPct: '100', densityGml: '', molarityM: '' });
const splitSide = (eq, side) => {
  const parts = String(eq).split(/\s*(?:->|→|=>|=)\s*/);
  const str = side === 0 ? parts[0] : (parts.length === 2 ? parts[1] : '');
  return str ? str.split('+').map((s) => s.trim().replace(/^\d+/, '')).filter(Boolean) : [];
};

function formulaToCounts(formula) {
  const counts = {};
  for (const { element, count } of parseFormula(String(formula ?? '').trim())) counts[element] = (counts[element] ?? 0) + count;
  return counts;
}

function applyBottle(prev, bottle, isReagent) {
  if (!bottle) return { ...prev, bottleId: '' };
  return {
    ...prev, bottleId: bottle.id, name: bottle.name || prev.name, formula: bottle.formula || prev.formula,
    purityPct: bottle.purity || prev.purityPct || '100',
    state: isReagent && bottle.stockConc ? 'solution' : bottle.density ? 'liquid' : prev.state,
    densityGml: bottle.density || prev.densityGml, ...(isReagent ? { molarityM: bottle.stockConc || prev.molarityM } : {}),
  };
}

function buildYieldPlotSpec(sweep, locale) {
  if (!sweep?.points?.length) return null;
  const rising = sweep.points.filter((p) => p.molesVary <= sweep.cornerMoles + 1e-12).map((p) => ({ x: p.molesVary, y: p.massProduct }));
  const plateau = sweep.points.filter((p) => p.molesVary >= sweep.cornerMoles - 1e-12).map((p) => ({ x: p.molesVary, y: p.massProduct }));
  return {
    title: locale === 'zh' ? `产率扫描：${sweep.varyOf} → ${sweep.yieldOf}` : `Yield Sweep: ${sweep.varyOf} → ${sweep.yieldOf}`,
    xLabel: sweep.varyOf, xUnit: 'mol', yLabel: sweep.yieldOf, yUnit: 'g',
    series: [
      ...(rising.length ? [{ id: 'rising', label: locale === 'zh' ? `${sweep.varyOf} 限量区` : `${sweep.varyOf}-limited`, kind: 'line', color: OKABE_ITO_PALETTE[0], data: rising }] : []),
      ...(plateau.length ? [{ id: 'plateau', label: locale === 'zh' ? '平台过量区' : 'Excess plateau', kind: 'line', color: OKABE_ITO_PALETTE[1], data: plateau }] : []),
    ],
    referenceLines: [
      { axis: 'x', value: sweep.cornerMoles, label: `n* = ${fmtSci(sweep.cornerMoles, 3)} mol` },
      { axis: 'y', value: sweep.maxMassProduct, label: `max = ${fmtSci(sweep.maxMassProduct, 3)} g` },
    ],
  };
}

function buildIsotopeStickSpec(hrms, formula, locale) {
  const peaks = hrms?.dist?.peaks;
  if (!peaks?.length) return null;
  const sticks = [];
  for (const p of peaks) sticks.push({ x: p.mass, y: 0 }, { x: p.mass, y: p.intensity }, { x: p.mass, y: 0 });
  return {
    title: locale === 'zh' ? `${formula} 同位素精细峰簇谱 (HRMS)` : `${formula} HRMS Isotope Distribution`,
    xLabel: 'm / z (Da)', yLabel: locale === 'zh' ? '相对丰度' : 'Rel. Intensity', yUnit: '%',
    xDomain: [peaks[0].mass - 0.5, peaks[peaks.length - 1].mass + 0.5], yDomain: [0, 108],
    series: [
      { id: 'sticks', label: locale === 'zh' ? '同位素峰' : 'Isotope sticks', kind: 'line', color: OKABE_ITO_PALETTE[0], strokeWidth: 1.8, data: sticks },
      { id: 'tips', label: locale === 'zh' ? '峰顶' : 'Peak centroids', kind: 'scatter', color: OKABE_ITO_PALETTE[1], data: peaks.map((p) => ({ x: p.mass, y: p.intensity })) },
    ],
    referenceLines: [{ axis: 'x', value: hrms.dist.monoisotopic, label: `M_mono = ${hrms.dist.monoisotopic.toFixed(4)}` }],
  };
}

export default function ReactionTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [mode, setMode] = useState(restored?.mode ?? (restored?.limiting ? 'stoichiometry' : 'balance'));
  const [equation, setEquation] = useState(restored?.equation ?? 'Fe + O2 -> Fe2O3');
  const [amounts, setAmounts] = useState(() => {
    const seed = {};
    for (const f of splitSide(restored?.equation ?? 'Fe + O2 -> Fe2O3', 0)) seed[f] = restored?.amounts?.find((a) => a.formula === f)?.amount ?? '10';
    return seed;
  });
  const [unit, setUnit] = useState(restored?.unit ?? 'g');
  const [yieldOf, setYieldOf] = useState(restored?.yieldOf ?? '');
  const [actualG, setActualG] = useState(restored?.actualG != null ? String(restored.actualG) : '');
  const [entries, setEntries] = useState(() => restored?.entries?.length ? restored.entries.map((e) => ({ element: e.element, amount: String(e.amount) })) : [{ element: 'C', amount: '40' }, { element: 'H', amount: '6.72' }, { element: 'O', amount: '53.28' }]);
  const [molarMassGmol, setMolarMassGmol] = useState(restored?.molarMassGmol != null ? String(restored.molarMassGmol) : '');
  const [hrmsFormula, setHrmsFormula] = useState(restored?.hrmsFormula ?? 'C8H10N4O2');
  const [hrmsResDa, setHrmsResDa] = useState('0.01');
  const [activePipettes, setActivePipettes] = useState(() => loadActivePipettes());
  const [shelfItems, setShelfItems] = useState(() => loadInventory());
  const [scale, setScale] = useState(restored?.scale != null ? String(restored.scale) : '1');
  const [limiting, setLimiting] = useState(() => ({
    bottleId: '', name: restored?.limiting?.name ?? 'Benzaldehyde', formula: restored?.limiting?.formula ?? 'C7H6O',
    mw: restored?.limiting?.mw != null ? String(restored.limiting.mw) : '', amount: restored?.limiting?.amount != null ? String(restored.limiting.amount) : '10',
    amountUnit: restored?.limiting?.amountUnit ?? 'mmol', purityPct: restored?.limiting?.purityPct != null ? String(restored.limiting.purityPct) : '99',
    state: restored?.limiting?.state ?? 'liquid', densityGml: restored?.limiting?.densityGml != null ? String(restored.limiting.densityGml) : '1.044',
  }));
  const [reagents, setReagents] = useState(() => Array.isArray(restored?.reagents)
    ? restored.reagents.map((r) => ({ bottleId: '', name: r.name ?? '', formula: r.formula ?? '', mw: r.mw != null ? String(r.mw) : '', eq: r.eq != null ? String(r.eq) : '1', state: r.state ?? 'solid', purityPct: r.purityPct != null ? String(r.purityPct) : '100', densityGml: r.densityGml != null ? String(r.densityGml) : '', molarityM: r.molarityM != null ? String(r.molarityM) : '' }))
    : [{ bottleId: '', name: 'NaBH4', formula: 'NaBH4', mw: '', eq: '0.5', state: 'solid', purityPct: '98', densityGml: '', molarityM: '' }]);
  const [product, setProduct] = useState(() => ({
    name: restored?.product?.name ?? 'Benzyl alcohol', formula: restored?.product?.formula ?? 'C7H8O',
    mw: restored?.product?.mw != null ? String(restored.product.mw) : '', eq: restored?.product?.eq != null ? String(restored.product.eq) : '1',
    actualMassG: restored?.product?.actualMassG != null ? String(restored.product.actualMassG) : '',
  }));
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  const reactants = splitSide(equation, 0), products = splitSide(equation, 1);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncPipettes = (e) => setActivePipettes(Array.isArray(e?.detail) ? e.detail : loadActivePipettes());
    const syncShelf = () => setShelfItems(loadInventory());
    const onStorage = (e) => { if (!e.key || e.key === 'lab-calc:pipettes') syncPipettes(); syncShelf(); };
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

  useEffect(() => {
    setAmounts((prev) => { const next = {}; for (const f of reactants) next[f] = prev[f] ?? '10'; return next; });
  }, [equation]);
  useEffect(() => { setOut(null); setErr(null); }, [mode, equation, unit, yieldOf, actualG, molarMassGmol, entries, scale, limiting, reagents, product]);

  const hrmsLive = useMemo(() => {
    if (mode !== 'hrms' || !hrmsFormula.trim()) return null;
    try {
      const counts = formulaToCounts(hrmsFormula);
      const mono = monoisotopicMass(counts), adducts = adductMasses(counts);
      const dist = isotopeDistribution(counts, { resolution: Math.max(0.0005, n(hrmsResDa) || 0.01), maxPeaks: 24, threshold: 0.001 });
      return { res: { counts, mono, adducts, dist, avgMw: molarMass(hrmsFormula.trim()) }, err: null };
    } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [mode, hrmsFormula, hrmsResDa, t]);

  function buildStoichInputs() {
    const limMw = optionalNum(limiting.mw), limPurity = String(limiting.purityPct).trim() === '' ? 100 : n(limiting.purityPct);
    const limPayload = { name: limiting.name.trim(), formula: limiting.formula.trim() || undefined, ...(limMw !== undefined ? { mw: limMw } : {}), amount: n(limiting.amount), amountUnit: limiting.amountUnit, purityPct: limPurity, state: limiting.state, ...(limiting.state === 'liquid' && String(limiting.densityGml).trim() ? { densityGml: n(limiting.densityGml) } : {}) };
    const reagentPayload = reagents.map((r) => {
      const rMw = optionalNum(r.mw), base = { name: r.name.trim(), formula: r.formula.trim() || undefined, ...(rMw !== undefined ? { mw: rMw } : {}), eq: n(r.eq), state: r.state };
      if (r.state === 'solution') return { ...base, molarityM: n(r.molarityM) };
      const rPurity = String(r.purityPct).trim() === '' ? 100 : n(r.purityPct);
      return r.state === 'liquid' ? { ...base, purityPct: rPurity, densityGml: n(r.densityGml) } : { ...base, purityPct: rPurity };
    });
    const prodMw = optionalNum(product.mw);
    const productPayload = (product.formula.trim() || String(product.mw).trim()) ? { name: product.name.trim(), formula: product.formula.trim() || undefined, ...(prodMw !== undefined ? { mw: prodMw } : {}), eq: String(product.eq).trim() === '' ? 1 : n(product.eq), ...(String(product.actualMassG).trim() ? { actualMassG: n(product.actualMassG) } : {}) } : undefined;
    return { scale: n(scale), limiting: limPayload, reagents: reagentPayload, ...(productPayload ? { product: productPayload } : {}), activePipettes };
  }

  function run() {
    if (mode === 'hrms') {
      if (!hrmsLive?.res) return;
      saveRecord({ kind: 'reaction', inputs: { mode: 'hrms', hrmsFormula }, outputs: { monoisotopic: hrmsLive.res.mono, averageMass: hrmsLive.res.avgMw }, summary: `HRMS ${hrmsFormula.trim()}: M_mono = ${hrmsLive.res.mono.toFixed(4)} Da, [M+H]+ = ${hrmsLive.res.adducts['[M+H]+'].toFixed(4)}` });
      return;
    }
    try {
      let inputs, r;
      if (mode === 'stoichiometry') { inputs = { mode, ...buildStoichInputs() }; r = stoichiometryTable(inputs); }
      else if (mode === 'balance') { inputs = { mode, equation }; r = balanceEquation(inputs); }
      else if (mode === 'limiting') {
        const list = reactants.map((f) => ({ formula: f, amount: n(amounts[f]), unit }));
        inputs = { mode, equation, amounts: list, unit, ...(yieldOf.trim() && actualG.trim() ? { yieldOf: yieldOf.trim(), actualG: n(actualG) } : {}) };
        r = limitingReagent(inputs);
      } else {
        const list = entries.filter((e) => e.element.trim()).map((e) => ({ element: e.element.trim(), amount: n(e.amount) }));
        inputs = { mode, entries: list, ...(molarMassGmol.trim() ? { molarMassGmol: n(molarMassGmol) } : {}) };
        r = empiricalFormula(inputs);
      }
      setOut({ mode, ...r }); setErr(null);
      saveRecord({ kind: 'reaction', inputs, outputs: r, summary: recordSummary({ kind: 'reaction', inputs, outputs: r }, t) });
    } catch (e) { setErr(errorMessage(e, t)); setOut(null); }
  }

  const shown = out && out.mode === mode ? out : null;
  const sweep = useMemo(() => {
    if (!shown || shown.mode !== 'limiting') return null;
    const list = reactants.map((f) => ({ formula: f, amount: n(amounts[f]), unit }));
    const target = shown.products?.[0]?.formula;
    if (list.length < 2 || !target || !list.every((a) => Number.isFinite(a.amount) && a.amount > 0)) return null;
    const excessFormula = shown.excess?.[0]?.formula ?? list[0].formula;
    try { return yieldSweep({ equation: shown.equation ?? equation, amounts: list.filter((a) => a.formula !== excessFormula), varyOf: excessFormula, yieldOf: target }); } catch { return null; }
  }, [shown, reactants, amounts, unit, equation]);

  const yieldSpec = useMemo(() => buildYieldPlotSpec(sweep, locale), [sweep, locale]);
  const hrmsSpec = useMemo(() => (hrmsLive?.res ? buildIsotopeStickSpec(hrmsLive.res, hrmsFormula.trim(), locale) : null), [hrmsLive, hrmsFormula, locale]);
  const composition = useMemo(() => { if (mode !== 'formula' || !shown?.formula) return null; try { return percentComposition({ formula: shown.formula }); } catch { return null; } }, [mode, shown]);

  const worked = useMemo(() => {
    if (!shown) return [];
    if (mode === 'stoichiometry') return shown.worked ?? [];
    if (mode === 'balance') return [{ term: t('common.worked_Balance'), value: shown.equation }, ...(shown.balanced ?? []).map((b) => ({ term: b.element, value: t('common.worked_BalanceRow', { element: b.element, left: b.left, right: b.right }) }))];
    if (mode === 'limiting') return [...(shown.reactants ?? []).map((r) => ({ term: r.formula, value: t('common.worked_LimitingMoles', { formula: r.formula, amount: fmtSci(n(amounts[r.formula]), 4), unit, moles: fmtSci(r.extent * r.coefficient, 4) }) })), { term: t('reaction.limitingUnit'), value: t('common.worked_LimitingWinner', { formula: shown.limiting, extent: fmtSci(shown.extent, 5) }) }];
    const ratios = shown.ratios ?? [], minR = ratios.length ? arrayMin(ratios.map((r) => r.ratio || Infinity)) : 1;
    return [...ratios.map((r, i) => ({ term: r.element, value: t('common.worked_FormulaMoles', { element: r.element, amount: fmtSci(n(entries[i]?.amount) || 0, 4), atomic: fmt(ATOMIC_WEIGHTS[r.element] ?? 1, 4), mol: fmtSci((n(entries[i]?.amount) || 0) / (ATOMIC_WEIGHTS[r.element] ?? 1), 4) }) })), { term: '÷ min', value: ratios.map((r) => `${r.element}: ${fmt(r.ratio / (minR || 1), 3)}`).join(' · ') }];
  }, [shown, mode, amounts, unit, entries, t]);

  const activeErr = mode === 'hrms' ? hrmsLive?.err : err;
  const hasOutput = Boolean((mode === 'hrms' ? hrmsLive?.res : shown) || activeErr);

  return (
    <div className="lc-workbench" data-has-output={hasOutput ? 'true' : 'false'}>
      <WorkbenchForm title={t('tabs.reaction')} headerAction={<ApparatusArt tab="reaction" size={36} />} actions={<button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{mode === 'hrms' ? t('common.save') : t('common.calc')}</button>}>
        <div className="lc-form-grid">
          <FieldControl kind="select" id="rx-mode" label={t('reaction.mode')} value={mode} onChange={setMode} fullWidth options={MODES.map((m) => ({ value: m, label: m === 'hrms' ? (locale === 'zh' ? 'HRMS 单同位素质量与同位素峰簇' : 'HRMS Monoisotopic Mass & Isotope Pattern') : t(`reaction.mode_${m}`) }))} />
          {(mode === 'balance' || mode === 'limiting') && (
            <>
              <FieldControl kind="text" label={t('reaction.equation')} value={equation} onChange={setEquation} hint={locale === 'zh' ? `${t('reaction.equationHint')}（支持离子氧化还原，如 MnO4- + Fe2+ + H+ -> Mn2+ + Fe3+ + H2O）` : `${t('reaction.equationHint')} (supports ionic redox)`} placeholder="Fe + O2 -> Fe2O3" fullWidth />
              {mode === 'balance' && <FieldControl kind="chips" label={locale === 'zh' ? '快捷示例' : 'Examples'} value="" onChange={setEquation} fullWidth options={[{ value: 'Fe + O2 -> Fe2O3', label: 'Fe + O₂' }, { value: 'MnO4- + Fe2+ + H+ -> Mn2+ + Fe3+ + H2O', label: 'MnO₄⁻ + Fe²⁺' }, { value: 'Cr2O7^2- + C2O4^2- + H+ -> Cr3+ + CO2 + H2O', label: 'Cr₂O₇²⁻ + C₂O₄²⁻' }]} />}
            </>
          )}
          {mode === 'limiting' && (
            <>
              {reactants.map((f) => <FieldControl key={f} kind="number" id={`rx-amt-${f}`} label={f} value={amounts[f] ?? ''} onChange={(v) => setAmounts((p) => ({ ...p, [f]: v }))} min="0" />)}
              <FieldControl kind="select" id="rx-unit" label={t('reaction.unit')} value={unit} onChange={setUnit} options={LIMITING_UNITS.map((u) => ({ value: u, label: u === 'g' || u === 'mol' ? t(`reaction.unit_${u}`) : u }))} />
              <FieldControl kind="select" id="rx-yield-of" label={t('reaction.yieldOf')} value={yieldOf} onChange={setYieldOf} options={[{ value: '', label: t('reaction.none') }, ...products.map((f) => ({ value: f, label: f }))]} />
              <FieldControl kind="number" label={t('reaction.actualG')} value={actualG} onChange={setActualG} min="0" hint={t('reaction.actualGHint')} fullWidth />
            </>
          )}
          {mode === 'formula' && (
            <>
              <div className="lc-field lc-field--full">
                <div className="hint">{t('reaction.compositionHint')}</div>
                {entries.map((e, idx) => (
                  <div className="mix-row" key={idx} style={{ marginTop: 'var(--s2)' }}>
                    <FieldControl kind="select" id={`rx-el-${idx}`} label={t('reaction.element')} value={e.element} onChange={(val) => setEntries((p) => p.map((x, j) => (j === idx ? { ...x, element: val } : x)))} options={Object.keys(ATOMIC_WEIGHTS).map((el) => ({ value: el, label: el }))} />
                    <FieldControl kind="number" id={`rx-amt-el-${idx}`} label={t('reaction.amount')} value={e.amount} min="0" onChange={(v) => setEntries((p) => p.map((x, j) => (j === idx ? { ...x, amount: v } : x)))} />
                    <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" aria-label={t('reaction.removeRow')} onClick={() => setEntries((p) => (p.length > 1 ? p.filter((_, j) => j !== idx) : p))}>−</button>
                  </div>
                ))}
                <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" style={{ marginTop: 'var(--s2)' }} onClick={() => setEntries((p) => [...p, { element: 'N', amount: '10' }])}>+ {t('reaction.addRow')}</button>
              </div>
              <FieldControl kind="number" label={t('reaction.molarMassGmol')} value={molarMassGmol} onChange={setMolarMassGmol} min="0" hint={t('reaction.molarMassHint')} fullWidth />
            </>
          )}
          {mode === 'stoichiometry' && (
            <>
              <FieldControl kind="number" id="rx-stoich-scale" label={t('reaction.stoichScale')} value={scale} onChange={setScale} min="0" />
              <FieldControl kind="chips" label={t('reaction.stoichScalePresets')} value={String(n(scale))} onChange={setScale} options={SCALE_PRESETS.map((s) => ({ value: String(s), label: `${s}×` }))} />
              {shelfItems.length > 0 && <FieldControl kind="select" id="rx-stoich-lim-shelf" label={`${t('reaction.stoichLimitingTitle')} · ${t('shelf.label')}`} value={limiting.bottleId} onChange={(id) => setLimiting((prev) => applyBottle(prev, shelfItems.find((i) => i.id === id), false))} fullWidth options={[{ value: '', label: t('shelf.pick') }, ...shelfItems.map((i) => ({ value: i.id, label: `${i.name}${i.formula ? ` (${i.formula})` : ''}` }))]} />}
              <FieldControl kind="text" id="rx-stoich-lim-name" label={`${t('reaction.stoichLimitingTitle')} · ${t('reaction.stoichName')}`} value={limiting.name} onChange={(v) => setLimiting((p) => ({ ...p, name: v }))} />
              <FieldControl kind="text" id="rx-stoich-lim-formula" label={t('common.formula')} value={limiting.formula} onChange={(v) => setLimiting((p) => ({ ...p, formula: v }))} hint={parsedFormulaMw(limiting.formula) ? `${fmt(parsedFormulaMw(limiting.formula), 2)} g/mol` : undefined} />
              <FieldControl kind="number" id="rx-stoich-lim-amt" label={t('reaction.stoichAmount')} value={limiting.amount} onChange={(v) => setLimiting((p) => ({ ...p, amount: v }))} unit={limiting.amountUnit} units={STOICH_UNITS.map((u) => ({ value: u, label: t(`reaction.stoichUnit_${u}`) }))} onUnitChange={(u) => setLimiting((p) => ({ ...p, amountUnit: u }))} min="0" />
              <FieldControl kind="number" id="rx-stoich-lim-purity" label={t('reaction.stoichPurity')} value={limiting.purityPct} onChange={(v) => setLimiting((p) => ({ ...p, purityPct: v }))} min="0" />
              <FieldControl kind="select" id="rx-stoich-lim-state" label={t('reaction.stoichState')} value={limiting.state} onChange={(v) => setLimiting((p) => ({ ...p, state: v }))} options={LIMITING_STATES.map((st) => ({ value: st, label: t(`reaction.stoichState_${st}`) }))} />
              {limiting.state === 'liquid' && <FieldControl kind="number" id="rx-stoich-lim-density" label={t('reaction.stoichDensity')} value={limiting.densityGml} onChange={(v) => setLimiting((p) => ({ ...p, densityGml: v }))} min="0" />}
              <div className="lc-field lc-field--full">
                <div className="lc-workbench-header" style={{ marginBottom: 'var(--s2)' }}>
                  <span className="lc-field-label">{t('reaction.stoichReagentsTitle')}</span>
                  <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setReagents((prev) => [...prev, makeDefaultReagent()])}>+ {t('reaction.stoichAddReagent')}</button>
                </div>
                {reagents.map((r, idx) => (
                  <div key={idx} className="lc-workbench-panel" style={{ marginBottom: 'var(--s2)', padding: 'var(--s3)' }}>
                    <div className="lc-form-grid">
                      {shelfItems.length > 0 && <FieldControl kind="select" label={t('shelf.label')} value={r.bottleId} onChange={(id) => setReagents((prev) => prev.map((x, j) => (j === idx ? applyBottle(x, shelfItems.find((i) => i.id === id), true) : x)))} fullWidth options={[{ value: '', label: t('shelf.pick') }, ...shelfItems.map((i) => ({ value: i.id, label: `${i.name}${i.formula ? ` (${i.formula})` : ''}` }))]} />}
                      <FieldControl kind="text" label={t('reaction.stoichName')} value={r.name} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, name: v } : x)))} />
                      <FieldControl kind="text" label={t('common.formula')} value={r.formula} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, formula: v } : x)))} hint={parsedFormulaMw(r.formula) ? `${fmt(parsedFormulaMw(r.formula), 2)} g/mol` : undefined} />
                      <FieldControl kind="number" label={t('reaction.stoichEq')} value={r.eq} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, eq: v } : x)))} min="0" />
                      <FieldControl kind="select" label={t('reaction.stoichState')} value={r.state} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, state: v } : x)))} options={REAGENT_STATES.map((st) => ({ value: st, label: t(`reaction.stoichState_${st}`) }))} />
                      {r.state !== 'solution' && <FieldControl kind="number" label={t('reaction.stoichPurity')} value={r.purityPct} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, purityPct: v } : x)))} min="0" />}
                      {r.state === 'liquid' && <FieldControl kind="number" label={t('reaction.stoichDensity')} value={r.densityGml} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, densityGml: v } : x)))} min="0" />}
                      {r.state === 'solution' && <FieldControl kind="number" label={t('reaction.stoichMolarity')} value={r.molarityM} onChange={(v) => setReagents((prev) => prev.map((x, j) => (j === idx ? { ...x, molarityM: v } : x)))} min="0" />}
                    </div>
                    <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" style={{ marginTop: 'var(--s2)' }} onClick={() => setReagents((prev) => prev.filter((_, j) => j !== idx))}>{t('reaction.stoichRemoveReagent')}</button>
                  </div>
                ))}
              </div>
              <FieldControl kind="text" id="rx-stoich-prod-name" label={`${t('reaction.stoichProductTitle')} · ${t('reaction.stoichName')}`} value={product.name} onChange={(v) => setProduct((p) => ({ ...p, name: v }))} />
              <FieldControl kind="text" id="rx-stoich-prod-formula" label={t('common.formula')} value={product.formula} onChange={(v) => setProduct((p) => ({ ...p, formula: v }))} hint={parsedFormulaMw(product.formula) ? `${fmt(parsedFormulaMw(product.formula), 2)} g/mol` : undefined} />
              <FieldControl kind="number" id="rx-stoich-prod-eq" label={t('reaction.stoichEq')} value={product.eq} onChange={(v) => setProduct((p) => ({ ...p, eq: v }))} min="0" />
              <FieldControl kind="number" id="rx-stoich-prod-actual" label={t('reaction.actualG')} value={product.actualMassG} onChange={(v) => setProduct((p) => ({ ...p, actualMassG: v }))} min="0" />
            </>
          )}
          {mode === 'hrms' && (
            <>
              <FieldControl kind="chips" label={locale === 'zh' ? '常见分子预设' : 'Presets'} value={HRMS_PRESETS.find((p) => p.formula === hrmsFormula.trim())?.id ?? ''} onChange={(id) => { const p = HRMS_PRESETS.find((x) => x.id === id); if (p) setHrmsFormula(p.formula); }} fullWidth options={HRMS_PRESETS.map((p) => ({ value: p.id, label: p.label }))} />
              <FieldControl kind="text" id="rx-hrms-formula" label={locale === 'zh' ? '分子式 (支持常见缩写与水合物)' : 'Molecular Formula'} value={hrmsFormula} onChange={setHrmsFormula} placeholder="C8H10N4O2" fullWidth />
              <FieldControl kind="number" label={locale === 'zh' ? '峰合并分辨率 (Da)' : 'Peak Merge Resolution (Da)'} value={hrmsResDa} onChange={setHrmsResDa} min="0.0005" hint={locale === 'zh' ? '默认 0.01 Da，高分辨 Orbitrap/FT-ICR 可设为 0.001 Da' : 'Default 0.01 Da; set 0.001 Da for ultra-high-res'} fullWidth />
            </>
          )}
        </div>
      </WorkbenchForm>

      <WorkbenchOutput>
        {activeErr && <div className="lc-banner lc-banner--err msg-err" role="alert">{activeErr}</div>}
        {shown?.mode === 'balance' && (
          <ResultCard title={t('reaction.mode_balance')} value={shown.equation} note={t('reaction.balanceNote')} warning={t('reaction.disclaimer')} rows={[...shown.reactants, ...shown.products].map((s) => ({ label: s.formula, value: String(s.coefficient), raw: s.coefficient }))} onSave={run} locale={locale}>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'limiting' && (
          <>
            <ResultCard
              title={t('reaction.mode_limiting')} value={shown.limiting} unit={t('reaction.limitingUnit')} note={t('reaction.extentNote', { extent: fmtSci(shown.extent, 5) })} onSave={run} locale={locale}
              rows={[
                ...shown.products.map((p) => ({ label: `${p.formula} ${t('reaction.theoretical')}`, value: `${fmtSci(p.massG, 4)} g / ${fmtSci(p.moles, 5)} mol`, raw: p.massG })),
                ...shown.excess.map((x) => ({ label: t('reaction.excessLeft', { formula: x.formula }), value: `${fmtSci(x.massG, 4)} g / ${fmtSci(x.molesLeft, 5)} mol`, raw: x.massG })),
                ...(shown.percentYield != null ? [{ label: t('reaction.percentYield'), value: `${fmt(shown.percentYield, 2)} %`, raw: shown.percentYield }] : []),
              ]}
            >
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
            {yieldSpec && <div className="lc-plot-wrap"><PlotToolbar spec={yieldSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...yieldSpec} height={260} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}
        {shown?.mode === 'formula' && (
          <ResultCard
            title={t('reaction.mode_formula')} value={shown.formula} onSave={run} locale={locale}
            note={shown.molecularFormula ? t('reaction.formulaNoteMolecular', { empirical: shown.empiricalFormula, n: shown.multiplier, M: fmt(shown.molecularMass, 3) }) : t('reaction.formulaNote', { M: fmt(shown.molarMass, 3) })}
            rows={[...shown.ratios.map((r) => ({ label: `${r.element} :`, value: fmt(r.ratio, 4), raw: r.ratio })), ...(composition ?? []).map((c) => ({ label: `${c.element} · ${t('reaction.massPercent')}`, value: `${fmt(c.massPercent, 2)} %`, raw: c.massPercent }))]}
          >
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'stoichiometry' && (
          <>
            <div className="lc-workbench-panel">
              <div style={{ overflowX: 'auto' }}>
                <table className="series-table stoich-table">
                  <thead><tr><th scope="col">{t('reaction.stoichColReagent')}</th><th scope="col">{t('reaction.stoichColEq')}</th><th scope="col">{t('reaction.stoichColMmol')}</th><th scope="col">{t('reaction.stoichColMass')}</th><th scope="col">{t('reaction.stoichColVolume')}</th><th scope="col">{t('reaction.stoichColPipette')}</th></tr></thead>
                  <tbody>
                    {[{ ...shown.limiting, isLimiting: true }, ...shown.reagents.map((r) => ({ ...r, isLimiting: false }))].map((row, idx) => {
                      const pip = row.pipette, dec = pip && pip.stepUl < 0.1 ? 2 : 1;
                      const massStr = row.grossMassG == null ? '—' : row.grossMassG < 1 ? `${fmtSci(row.grossMassG * 1000, 4)} mg` : `${fmtSci(row.grossMassG, 4)} g`;
                      const volStr = row.volumeMl == null ? '—' : row.volumeMl < 1 ? `${fmtSci(row.volumeUl, 4)} µL` : `${fmtSci(row.volumeMl, 4)} mL`;
                      return (
                        <tr key={idx} className={row.isLimiting ? 'is-limiting' : undefined}>
                          <th scope="row"><strong>{row.name || row.formula || t('reaction.stoichReagentFallback', { n: idx })}</strong><div className="hint">{[row.formula, row.mw != null ? `${fmtSci(row.mw, 4)} g/mol` : '', row.isLimiting ? t('reaction.stoichLimitingTag') : ''].filter(Boolean).join(' · ')}</div></th>
                          <td className="num">{fmt(row.eq, 2)}</td><td className="num">{fmtSci(row.mmol, 4)}</td><td className="num">{massStr}</td><td className="num">{volStr}</td>
                          <td className="num">{pip ? <span className={`pipette-badge is-${pip.status}`} title={t(`pipette.status_${pip.status}`)}>{(pip.status === 'below_min' || pip.status === 'low_range') && <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />}{pip.status === 'multi_dispense' ? `${pip.pipette.label} ×${pip.splits} · ${pip.perSplitUl.toFixed(dec)} µL` : `${pip.pipette.label} · ${pip.dialedUl.toFixed(dec)} µL`}</span> : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            {shown.product && (
              <ResultCard
                title={t('reaction.stoichProductTitle')} value={fmtSci(shown.product.theoreticalMassG, 4)} raw={shown.product.theoreticalMassG} unit="g" onSave={run} locale={locale}
                note={t('reaction.stoichProductSummary', { name: shown.product.name || shown.product.formula || t('reaction.stoichProductDefault'), mmol: fmtSci(shown.product.theoreticalMmol, 4) })}
                rows={[{ label: t('reaction.stoichTheoreticalMmol'), value: fmtSci(shown.product.theoreticalMmol, 4), unit: 'mmol', raw: shown.product.theoreticalMmol }, { label: t('reaction.stoichYieldPct'), value: shown.product.yieldPct != null ? `${fmt(shown.product.yieldPct, 1)}%` : '—' }, { label: t('reaction.stoichAtomEconomy'), value: shown.product.atomEconomyPct != null ? `${fmt(shown.product.atomEconomyPct, 1)}%` : '—' }]}
              >
                <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
              </ResultCard>
            )}
          </>
        )}
        {mode === 'hrms' && hrmsLive?.res && (
          <>
            <ResultCard
              title={locale === 'zh' ? '单同位素精确质量 M_mono' : 'Monoisotopic Exact Mass M_mono'} value={hrmsLive.res.mono.toFixed(5)} raw={hrmsLive.res.mono} unit="Da" onSave={run} locale={locale}
              note={locale === 'zh' ? `平均分子量 ${hrmsLive.res.avgMw.toFixed(4)} Da · 基峰 ${hrmsLive.res.dist.basePeakMass.toFixed(5)} Da（${hrmsLive.res.dist.peaks.length} 峰）` : `Average MW ${hrmsLive.res.avgMw.toFixed(4)} Da · Base peak ${hrmsLive.res.dist.basePeakMass.toFixed(5)} Da (${hrmsLive.res.dist.peaks.length} peaks)`}
              rows={[
                { label: locale === 'zh' ? '平均分子量 (IUPAC)' : 'Average MW', value: hrmsLive.res.avgMw.toFixed(4), unit: 'Da', raw: hrmsLive.res.avgMw },
                { label: locale === 'zh' ? '同位素基峰 (100%)' : 'Base Peak', value: hrmsLive.res.dist.basePeakMass.toFixed(5), unit: 'Da', raw: hrmsLive.res.dist.basePeakMass },
                { label: '[M+H]+', value: hrmsLive.res.adducts['[M+H]+'].toFixed(5), unit: 'm/z', raw: hrmsLive.res.adducts['[M+H]+'] },
                { label: '[M+Na]+', value: hrmsLive.res.adducts['[M+Na]+'].toFixed(5), unit: 'm/z', raw: hrmsLive.res.adducts['[M+Na]+'] },
              ]}
            />
            <div className="lc-workbench-panel">
              <div className="lc-field-label" style={{ marginBottom: 'var(--s2)' }}>{locale === 'zh' ? 'ESI / MALDI 加合离子精确 m/z' : 'ESI / MALDI Adduct Ion Exact m/z'}</div>
              <div style={{ overflowX: 'auto' }}>
                <table className="series-table">
                  <thead><tr><th scope="col">{locale === 'zh' ? '加合离子' : 'Adduct'}</th><th scope="col">{locale === 'zh' ? '极性' : 'Polarity'}</th><th scope="col">m/z (e⁻ corrected)</th></tr></thead>
                  <tbody>{ADDUCT_KEYS.map((key) => <tr key={key}><td className="num"><strong>{key}</strong></td><td>{key.endsWith('-') ? 'Negative (−)' : 'Positive (+)'}</td><td className="num">{hrmsLive.res.adducts[key].toFixed(5)}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            {hrmsSpec && <div className="lc-plot-wrap"><PlotToolbar spec={hrmsSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...hrmsSpec} height={260} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}
        {!hasOutput && <div className="lc-empty"><ApparatusArt tab="reaction" size={56} /></div>}
      </WorkbenchOutput>
    </div>
  );
}
