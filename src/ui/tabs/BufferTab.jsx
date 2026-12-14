import ReactionGuard from '../components/ReactionGuard.jsx';
import IndicatorCell from '../components/IndicatorCell';
import { useLedgerData } from '../state/ledger-data.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bufferRecipe, bufferCapacity, bufferCapacityCurve, BUFFER_PRESETS, PKA_REFERENCE_C, bufferPreset, correctedBuffer, STANDARD_RECIPES, scaleRecipe, normalizeCustomRecipes, makeCustomRecipe } from '../../core/aqueous';
import { Workbench, WorkbenchForm, WorkbenchOutput, WorkbenchPanel, FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar, OKABE_ITO_PALETTE } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import BottleLabelModal from '../components/BottleLabelModal.jsx';
import RecipeLibrary from '../components/RecipeLibrary.jsx';
import { StockDeduction, StockPicker } from '../components/StockControls.jsx';
import { normalizeInventory } from '../inventory.mjs';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useLiveCalc } from '../use-live-calc.mjs';
import { usePreferenceSelector } from '../state/preferences-store';

const RECIPE_VOL_CHIPS = [100, 250, 500, 1000];

export default function BufferTab({ onRecord, onSave, canDeduct, restored, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [tabMode, setTabMode] = useState(restored?.tabMode ?? 'calc');
  const [preset, setPreset] = useState(restored?.preset ?? '');
  const [pka, setPka] = useState(restored?.pKa != null ? String(restored.pKa) : '4.76');
  const [ph, setPh] = useState(restored?.targetPh != null ? String(restored.targetPh) : '5.0');
  const [total, setTotal] = useState(restored?.totalConc != null ? String(restored.totalConc) : '0.1');
  const [tempC, setTempC] = useState(restored?.tempC != null ? String(restored.tempC) : String(PKA_REFERENCE_C));
  const [salt, setSalt] = useState(restored?.backgroundSalt != null ? String(restored.backgroundSalt) : '0');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [showCurve, setShowCurve] = useState(false);
  const autoSave = usePreferenceSelector((state) => state.autoSave);
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const [labelInitial, setLabelInitial] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  const [recipeRows, saveRecipes] = useLedgerData('customRecipes');
  const customRecipes = useMemo(() => normalizeCustomRecipes(recipeRows.filter((row) => row?.type !== 'mixture')), [recipeRows]);
  const [selectedRecipeId, setSelectedRecipeId] = useState(restored?.recipeId ?? STANDARD_RECIPES[0].id);
  const [targetVolMl, setTargetVolMl] = useState(String(restored?.targetVolumeMl ?? 500));
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customForm, setCustomForm] = useState({ name: '', ph: '7.4', notes: '' });
  const [customIngredients, setCustomIngredients] = useState([{ name: '', formula: '', amountPerL: '', unit: 'g' }]);
  const [customErr, setCustomErr] = useState(null);
  const [shelf] = useLedgerData('inventory', normalizeInventory);
  const [bottleId, setBottleId] = useState('');
  const [stockRole, setStockRole] = useState('');
  const [batchMl, setBatchMl] = useState('100');
  const selectedBottle = shelf.find((bottle) => bottle.id === bottleId);

  const chosen = bufferPreset(preset), tempUsable = Boolean(chosen);
  const sharedRecipe = restored?.sharedRecipe;
  const allRecipes = useMemo(() => [...STANDARD_RECIPES, ...customRecipes, ...(sharedRecipe ? [sharedRecipe] : [])], [customRecipes, sharedRecipe]);
  const selectedRecipe = useMemo(() => allRecipes.find((r) => r.id === selectedRecipeId) ?? STANDARD_RECIPES[0], [allRecipes, selectedRecipeId]);
  const isCustomSelected = useMemo(() => customRecipes.some((r) => r.id === selectedRecipe.id), [customRecipes, selectedRecipe]);

  const { scaled: scaledRecipe, error: recipeErr } = useMemo(() => {
    if (!String(targetVolMl).trim()) return { scaled: null, error: null };
    try { return { scaled: scaleRecipe(selectedRecipe, n(targetVolMl)), error: null }; }
    catch (e) { return { scaled: null, error: errorMessage(e, t) }; }
  }, [selectedRecipe, targetVolMl, t]);

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!String(pka).trim() || !String(ph).trim() || !String(total).trim()) return null;
    const inputs = { pKa: n(pka), targetPh: n(ph), totalConc: n(total), tempC: n(tempC), backgroundSalt: n(salt) };
    return { inputs, outputs: bufferRecipe(inputs) };
  }, [pka, ph, total, tempC, salt]);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError ? errorMessage(liveError, t) : null);

  const real = useMemo(() => {
    const pKa25 = n(pka), targetPh = n(ph), totalConc = n(total);
    if (![pKa25, targetPh, totalConc].every(Number.isFinite) || totalConc <= 0) return null;
    try { return correctedBuffer({ pKa25, deltaH: chosen?.deltaH ?? 0, tempC: tempUsable ? n(tempC) : PKA_REFERENCE_C, targetPh, totalConc, backgroundSalt: Math.max(0, n(salt) || 0), acidCharge: chosen?.acidCharge ?? 0, baseCharge: chosen?.baseCharge ?? -1 }); }
    catch { return null; }
  }, [pka, ph, total, tempC, salt, chosen, tempUsable]);

  const capacity = useMemo(() => {
    const pKa25 = n(pka), totalConc = n(total), workingPh = real?.ph ?? n(ph);
    if (![pKa25, totalConc, workingPh].every(Number.isFinite) || totalConc <= 0) return null;
    try { return bufferCapacity({ pKa: real?.pKa ?? pKa25, totalConc, ph: workingPh }); } catch { return null; }
  }, [pka, total, ph, real]);

  const capacityPlotSpec = useMemo(() => {
    const pKaUsed = real?.pKa ?? n(pka), totalConc = n(total), workingPh = real?.ph ?? n(ph);
    if (!Number.isFinite(pKaUsed) || !Number.isFinite(totalConc) || totalConc <= 0) return null;
    try {
      const curve = bufferCapacityCurve({ pKa: pKaUsed, totalConc, span: 3, points: 81 });
      return {
        title: t('uiV3.bufferCapTitle'),
        xLabel: 'pH', yLabel: 'β', yUnit: 'mol/(L·pH)',
        series: [
          { id: 'beta-total', label: t('uiV3.bufferCapTotal'), kind: 'line', color: OKABE_ITO_PALETTE[0], data: curve.points.map((pt) => ({ x: pt.ph, y: pt.total })) },
          { id: 'beta-pair', label: t('uiV3.bufferCapPair'), kind: 'line', dashed: true, color: OKABE_ITO_PALETTE[2], data: curve.points.map((pt) => ({ x: pt.ph, y: pt.buffer })) },
        ],
        referenceLines: [{ axis: 'x', value: pKaUsed, label: `pKa = ${fmt(pKaUsed, 2)}` }, ...(Number.isFinite(workingPh) ? [{ axis: 'x', value: workingPh, label: `pH = ${fmt(workingPh, 2)}` }] : [])],
      };
    } catch { return null; }
  }, [real, pka, total, ph, t]);

  useEffect(() => { setSubmittedErr(null); }, [preset, pka, ph, total, tempC, salt]);
  useEffect(() => {
    if (!didMountRef.current) { didMountRef.current = true; return; }
    if (!autoSave || !liveResult?.outputs) return;
    const stamp = JSON.stringify(liveResult.inputs);
    if (stamp === lastSavedStampRef.current) return;
    lastSavedStampRef.current = stamp;
    saveRecord({ kind: 'bufferRecipe', inputs: liveResult.inputs, outputs: liveResult.outputs, summary: recordSummary({ kind: 'bufferRecipe', inputs: liveResult.inputs, outputs: liveResult.outputs }, t) });
  }, [autoSave, liveResult, saveRecord, t]);

  const stockMl = out && stockRole && selectedBottle?.stockConc > 0 && n(batchMl) > 0
    ? out[stockRole === 'acid' ? 'acidConc' : 'baseConc'] * n(batchMl) / Number(selectedBottle.stockConc)
    : null;

  function run(movement) {
    try {
      const inputs = { pKa: n(pka), targetPh: n(ph), totalConc: n(total), tempC: n(tempC), backgroundSalt: n(salt) };
      const r = bufferRecipe(inputs);
      triggerNow(); setSubmittedErr(null); lastSavedStampRef.current = JSON.stringify(inputs);
      const entry = { kind: 'bufferRecipe', inputs, outputs: r, summary: recordSummary({ kind: 'bufferRecipe', inputs, outputs: r }, t) };
      if (stockMl !== null && stockMl <= n(batchMl)) {
        entry.inputs = { ...inputs, stockRole, stockConc: Number(selectedBottle.stockConc), volumeMl: n(batchMl) };
        entry.outputs = { ...r, stockMl };
        entry.meta = { reagentName: selectedBottle.name, reagentLot: selectedBottle.lot, reagentPurity: selectedBottle.purity };
      }
      if (movement?.unit === 'mL') saveRecord(entry, movement);
      else saveRecord(entry);
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  async function handleSaveCustomRecipe() {
    try {
      const created = makeCustomRecipe({ name: customForm.name, ph: String(customForm.ph).trim() === '' ? null : n(customForm.ph), notes: customForm.notes, ingredients: customIngredients.map((ing) => ({ name: ing.name, formula: ing.formula, amountPerL: n(ing.amountPerL), unit: ing.unit })) });
      if (!await saveRecipes((rows) => [...rows, created])) { setCustomErr(t('history.saveFailedTitle')); return; }
      setSelectedRecipeId(created.id);
      setCustomForm({ name: '', ph: '7.4', notes: '' }); setCustomIngredients([{ name: '', formula: '', amountPerL: '', unit: 'g' }]);
      setCustomErr(null); setShowCustomForm(false);
    } catch (e) { setCustomErr(errorMessage(e, t)); }
  }

  const calcLabelInitial = useMemo(() => out ? ({
    title: chosen ? t(`buffer.preset_${chosen.name}`) : t('buffer.labelCustomTitle'),
    concentration: `${fmtSci(n(total), 4)} mol/L · pH ${fmt(real?.ph ?? n(ph), 2)}`,
    summary: [`${t('buffer.acid')} ${fmtSci(out.acidConc, 3)} M`, `${t('buffer.base')} ${fmtSci(out.baseConc, 3)} M`, ...(n(salt) > 0 ? [`${t('buffer.backgroundSalt')} ${fmtSci(n(salt), 3)} M`] : [])].join(' · '),
    bottleId: selectedBottle?.id, expiry: selectedBottle?.expiry,
    lot: selectedBottle?.lot ?? '', location: selectedBottle?.location ?? '', storage: 'RT',
  }) : null, [out, chosen, real, ph, total, salt, selectedBottle, t]);

  const recipeLabelInitial = useMemo(() => scaledRecipe ? ({
    title: scaledRecipe.nameKey ? t(scaledRecipe.nameKey) : scaledRecipe.name,
    concentration: [...(scaledRecipe.ph != null ? [`pH ${fmt(scaledRecipe.ph, 2)}`] : []), `${fmt(scaledRecipe.targetVolumeMl, 1)} mL`].join(' · '),
    summary: scaledRecipe.ingredients.map((ing) => `${ing.name} ${fmt(ing.scaledAmount, 3)} ${ing.unit}`).join(', '),
    lot: '', location: '', storage: 'RT',
  }) : null, [scaledRecipe, t]);

  const hasOutput = Boolean((tabMode === 'calc' && (out || real || err)) || (tabMode === 'recipes' && (scaledRecipe || recipeErr)));
  const modeControl = <FieldControl kind="segmented" label={t('buffer.tabModeLabel')} value={tabMode} onChange={setTabMode} fullWidth options={[
    { value: 'calc', label: t('buffer.tabModeCalc') }, { value: 'recipes', label: t('buffer.tabModeRecipes') }, { value: 'mixtures', label: t('moat.mixtures') },
  ]} />;

  if (tabMode === 'mixtures') return <WorkbenchPanel>{modeControl}<RecipeLibrary restored={restored} onRecord={saveRecord} /></WorkbenchPanel>;

  return (
    <Workbench hasOutput={hasOutput}>
      <WorkbenchForm
        title={t('tabs.buffer')} headerAction={<ApparatusArt tab="buffer" size={36} />}
        actions={tabMode === 'calc' ? (
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.saveResult')}</button>
            {capacityPlotSpec && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setShowCurve((v) => !v)}>{showCurve ? t('diagram.hide') : t('diagram.show')}</button>}
            {out && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setLabelInitial(calcLabelInitial)}><Icons.meta size={ICON_SIZE.inline} aria-hidden="true" /> {t('label.button')}</button>}
            <ProcedureFlow kind="bufferRecipe" inputs={{ pKa: n(pka), targetPh: n(ph), totalConc: n(total), tempC: n(tempC), backgroundSalt: n(salt) }} outputs={out} theme={theme} />
          </>
        ) : (
          <>
            <button type="button" className="lc-btn lc-btn--ghost" aria-expanded={showCustomForm} onClick={() => { setShowCustomForm((v) => !v); setCustomErr(null); }}>{showCustomForm ? <Icons.close size={ICON_SIZE.inline} /> : <Icons.add size={ICON_SIZE.inline} />} {t('buffer.addCustomRecipe')}</button>
            {scaledRecipe && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setLabelInitial(recipeLabelInitial)}><Icons.meta size={ICON_SIZE.inline} aria-hidden="true" /> {t('label.button')}</button>}
            {isCustomSelected && <button type="button" className="lc-btn lc-btn--danger" onClick={async () => { if (await saveRecipes((rows) => rows.filter((row) => row?.id !== selectedRecipe.id))) setSelectedRecipeId(STANDARD_RECIPES[0].id); else setCustomErr(t('history.saveFailedTitle')); }}>{t('buffer.deleteRecipe')}</button>}
          </>
        )}
      >
        <div className="lc-form-grid">
          {modeControl}
          {tabMode === 'calc' && (
            <>
              <StockPicker id="buffer-stock-picker" items={shelf} bottle={selectedBottle} onChange={(id) => { setBottleId(id); setStockRole(''); }} />
              {selectedBottle && <>
                <FieldControl kind="select" label={t('bench.stockRole')} value={stockRole} onChange={setStockRole}
                  options={[{ value: '', label: t('shelf.pick') }, { value: 'acid', label: t('buffer.acid') }, { value: 'base', label: t('buffer.base') }]} />
                <FieldControl kind="number" label={t('buffer.recipeTargetVol')} value={batchMl} onChange={setBatchMl} min="0" />
              </>}
              <FieldControl kind="select" id="buffer-preset" label={t('buffer.preset')} value={preset} onChange={(name) => { setPreset(name); const p = bufferPreset(name); if (p) setPka(String(p.pKa25)); }} fullWidth options={[{ value: '', label: t('buffer.presetCustom') }, ...BUFFER_PRESETS.map((p) => ({ value: p.name, label: `${t(`buffer.preset_${p.name}`)} — pKa ${p.pKa25}` }))]} />
              <FieldControl kind="number" label={t('buffer.pka')} value={pka} onChange={setPka} hint={t('buffer.pkaHint')} />
              <FieldControl kind="number" label={t('buffer.targetPh')} value={ph} onChange={setPh} />
              <FieldControl kind="number" label={t('buffer.totalConc')} value={total} onChange={setTotal} min="0" hint={t('buffer.totalConcHint')} fullWidth />
              <FieldControl kind="number" label={t('buffer.tempC')} value={tempUsable ? tempC : String(PKA_REFERENCE_C)} onChange={setTempC} hint={tempUsable ? t('buffer.tempHint') : t('buffer.tempNeedsPreset')} disabled={!tempUsable} />
              <FieldControl kind="number" label={t('buffer.backgroundSalt')} value={salt} onChange={setSalt} min="0" hint={t('buffer.saltHint')} />
            </>
          )}
          {tabMode === 'recipes' && (
            <>
              <FieldControl kind="select" id="buffer-recipe-select" label={t('buffer.recipeSelect')} value={selectedRecipe.id} onChange={setSelectedRecipeId} fullWidth options={allRecipes.map((r) => ({ value: r.id, label: `${r.nameKey ? t(r.nameKey) : r.name}${r.ph != null ? ` (pH ${fmt(r.ph, 1)})` : ''}` }))} />
              <FieldControl kind="number" label={t('buffer.recipeTargetVol')} value={targetVolMl} onChange={setTargetVolMl} min="0" hint={t('buffer.recipeTargetVolHint')} fullWidth />
              <FieldControl kind="chips" label={t('buffer.recipeQuickVols')} value={String(n(targetVolMl))} onChange={setTargetVolMl} fullWidth options={RECIPE_VOL_CHIPS.map((v) => ({ value: String(v), label: `${v} mL` }))} />
              {showCustomForm && (
                <div className="lc-field lc-field--full lc-workbench-panel" style={{ padding: 'var(--s3)' }}>
                  <div className="lc-form-grid">
                    <FieldControl kind="text" id="custom-recipe-name" label={t('buffer.customName')} value={customForm.name} onChange={(v) => setCustomForm((s) => ({ ...s, name: v }))} placeholder={t('buffer.customNamePlaceholder')} />
                    <FieldControl kind="number" id="custom-recipe-ph" label={t('buffer.customPh')} value={customForm.ph} onChange={(v) => setCustomForm((s) => ({ ...s, ph: v }))} min="0" />
                    <FieldControl kind="text" id="custom-recipe-notes" label={t('buffer.customNotes')} value={customForm.notes} onChange={(v) => setCustomForm((s) => ({ ...s, notes: v }))} placeholder={t('buffer.customNotesPlaceholder')} fullWidth />
                  </div>
                  {customIngredients.map((ing, i) => (
                    <div className="mix-row" key={i} style={{ marginTop: 'var(--s2)' }}>
                      <FieldControl kind="text" label={t('buffer.colIngredient')} value={ing.name} onChange={(v) => setCustomIngredients((prev) => prev.map((r, j) => (j === i ? { ...r, name: v } : r)))} />
                      <FieldControl kind="number" label={t('buffer.customAmountPerL')} value={ing.amountPerL} min="0" unit={ing.unit} units={[{ value: 'g', label: 'g' }, { value: 'mL', label: 'mL' }]} onUnitChange={(u) => setCustomIngredients((prev) => prev.map((r, j) => (j === i ? { ...r, unit: u } : r)))} onChange={(v) => setCustomIngredients((prev) => prev.map((r, j) => (j === i ? { ...r, amountPerL: v } : r)))} />
                      {customIngredients.length > 1 && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setCustomIngredients((prev) => prev.filter((_, j) => j !== i))}>−</button>}
                    </div>
                  ))}
                  <div className="lc-workbench-actions" style={{ marginTop: 'var(--s3)' }}>
                    <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setCustomIngredients((prev) => [...prev, { name: '', formula: '', amountPerL: '', unit: 'g' }])}>+ {t('buffer.addIngredient')}</button>
                    <button type="button" className="lc-btn lc-btn--primary lc-btn--sm" onClick={handleSaveCustomRecipe}>{t('common.save')}</button>
                  </div>
                  {customErr && <div className="lc-banner lc-banner--err msg-err" role="alert">{customErr}</div>}
                </div>
              )}
            </>
          )}
        </div>
      </WorkbenchForm>

      <WorkbenchOutput>
        {tabMode==='recipes' && <ReactionGuard reagents={selectedRecipe.ingredients.map(r=>r.formula||r.name).filter(Boolean)}/>}
        {showCustomForm && tabMode==='recipes' && <ReactionGuard reagents={customIngredients.map(r=>r.formula||r.name).filter(Boolean)}/>}
        {tabMode === 'calc' && (
          <>
            {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
            {out && (
              <ResultCard
                provenance="buffer"
                title={t('buffer.ratioUnit')} value={fmt(out.ratio, 3)} raw={out.ratio} unit={t('buffer.ratioUnit')} locale={locale}
                recipe={{ kind: 'bufferRecipe', inputs: liveResult.inputs }}
                note={t('buffer.equation', { pka: fmt(out.pKa, 2), log: fmt(Math.log10(out.ratio), 3) })}
                warning={[!out.inRange && t('buffer.warning'), real && !real.inDaviesRange && t('buffer.tooSalty')].filter(Boolean).join(' · ') || null}
                rows={[{ label: t('buffer.acid'), value: fmtSci(out.acidConc, 4), unit: 'mol/L', raw: out.acidConc }, { label: t('buffer.base'), value: fmtSci(out.baseConc, 4), unit: 'mol/L', raw: out.baseConc }, { label: t('buffer.range'), value: out.inRange ? t('buffer.inRange') : t('buffer.outOfRange') }]}
              >
                {stockMl !== null && (stockMl <= n(batchMl)
                  ? <p>{t('bench.bufferTake', { ml: fmtSci(stockMl, 5) })}</p>
                  : <p role="alert" className="lc-banner lc-banner--warn">{t('bench.stockTooDilute')}</p>)}
                <StockDeduction allowed={canDeduct && stockMl <= n(batchMl)} bottle={selectedBottle} amount={stockMl} unit="mL" run={run} />
                <WorkedSteps label={t('common.worked')} locale={locale} steps={[{ term: 'pH', value: t('common.worked_Henderson') }, { term: t('buffer.ratioUnit'), value: t('common.worked_RatioStep', { ph: fmt(n(ph), 4), pka: fmt(out.pKa, 4), ratio: fmt(out.ratio, 4) }) }, { term: t('buffer.totalConc'), value: t('common.worked_ConcStep', { total: fmtSci(n(total), 4), acid: fmtSci(out.acidConc, 4), base: fmtSci(out.baseConc, 4) }) }]} />
              </ResultCard>
            )}
            {real && (
              <ResultCard
                title={`${t('tabs.buffer')} (Davies / T)`} value={fmt(real.ph, 3)} raw={real.ph} unit="pH" note={t('buffer.realNote', { ideal: fmt(real.idealPh, 3), temp: fmt(real.tempC, 0) })} locale={locale}
                rows={[{ label: t('buffer.pkaAtTemp'), value: fmt(real.pKa, 3), raw: real.pKa }, { label: t('buffer.tempShift'), value: `${real.pKaShift >= 0 ? '+' : ''}${fmt(real.pKaShift, 3)}` }, { label: t('buffer.ionicStrength'), value: fmtSci(real.ionicStrength, 4), unit: 'mol/L', raw: real.ionicStrength }, { label: t('buffer.gammaAcid'), value: fmt(real.gammaAcid, 3) }, { label: t('buffer.gammaBase'), value: fmt(real.gammaBase, 3) }, { label: t('buffer.activityShift'), value: `${real.activityShift >= 0 ? '+' : ''}${fmt(real.activityShift, 3)}` }]}
              >
                <WorkedSteps label={t('common.worked')} locale={locale} steps={[{ term: t('buffer.pkaAtTemp'), value: t('common.worked_VantHoff', { pka25: fmt(real.pKa25, 3), pka: fmt(real.pKa, 3), temp: fmt(real.tempC, 0) }) }, { term: t('buffer.ionicStrength'), value: t('common.worked_IonicStep', { I: fmtSci(real.ionicStrength, 4) }) }, { term: t('buffer.activityShift'), value: t('common.worked_ActivityStep', { gamma: fmt(real.gammaBase, 3), shift: fmt(real.activityShift, 3) }) }]} />
              </ResultCard>
            )}
            {capacity && (
              <ResultCard
                title={t('buffer.capacityOf')} value={fmtSci(capacity.total, 4)} raw={capacity.total} unit={t('buffer.capacityUnit')} note={t('buffer.capacityNote')} locale={locale}
                rows={[{ label: t('buffer.capacityMax'), value: fmtSci(capacity.maxCapacity, 4), raw: capacity.maxCapacity }, { label: t('buffer.capacityFraction'), value: `${fmt(capacity.fraction * 100, 1)}%` }, { label: t('buffer.capacityPair'), value: fmtSci(capacity.buffer, 4) }, { label: t('buffer.capacityWater'), value: fmtSci(capacity.water, 4) }]}
              />
            )}
            {out && <IndicatorCell ph={n(ph)} locale={locale}/>}
            {showCurve && capacityPlotSpec && <div className="lc-plot-wrap"><PlotToolbar spec={capacityPlotSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} /><SciPlot {...capacityPlotSpec} draggableMarker={n(ph)} onMarkerDrag={x=>setPh(x.toFixed(4))} height={240} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} /></div>}
          </>
        )}

        {tabMode === 'recipes' && (
          <>
            {recipeErr && <div className="lc-banner lc-banner--err msg-err" role="alert">{recipeErr}</div>}
            {scaledRecipe && (
              <>
                <ResultCard
                  recipe={selectedRecipe.nameKey ? {
                    kind: 'standardBuffer', inputs: { recipeId: selectedRecipe.id, targetVolumeMl: scaledRecipe.targetVolumeMl },
                  } : {
                    kind: 'customBuffer', inputs: { name: selectedRecipe.name, ph: selectedRecipe.ph,
                      ingredients: selectedRecipe.ingredients.map(({ name, formula, amountPerL, unit }) => ({ name, formula, amountPerL, unit })),
                      targetVolumeMl: scaledRecipe.targetVolumeMl },
                  }}
                  title={scaledRecipe.nameKey ? t(scaledRecipe.nameKey) : scaledRecipe.name} value={fmt(scaledRecipe.targetVolumeMl, 1)} raw={scaledRecipe.targetVolumeMl} unit="mL"
                  note={scaledRecipe.notesKey ? t(scaledRecipe.notesKey) : scaledRecipe.notes} locale={locale}
                  rows={[{ label: t('buffer.recipePh'), value: scaledRecipe.ph != null ? fmt(scaledRecipe.ph, 2) : '—' }, { label: t('buffer.recipeFactor'), value: `${fmt(scaledRecipe.factor, 4)}×` }, ...(scaledRecipe.citation ? [{ label: t('buffer.recipeCitation'), value: scaledRecipe.citation }] : [])]}
                >
                  <WorkedSteps label={t('common.worked')} locale={locale} steps={[{ term: t('buffer.recipeScaleFactor'), value: t('common.worked_RecipeScale', { vol: fmt(scaledRecipe.targetVolumeMl, 2), factor: fmt(scaledRecipe.factor, 4) }) }, ...scaledRecipe.ingredients.map((ing) => ({ term: ing.name, value: t('common.worked_RecipeIngredient', { base: fmt(ing.amountPerL, 3), factor: fmt(scaledRecipe.factor, 4), amount: fmt(ing.scaledAmount, 3), unit: ing.unit }) }))]} />
                </ResultCard>
                <div className="lc-workbench-panel">
                  <div style={{ overflowX: 'auto' }}>
                    <table className="series-table">
                      <thead><tr><th scope="col">{t('buffer.colIngredient')}</th><th scope="col">{t('buffer.colFormula')}</th><th scope="col">{t('buffer.colPerLitre')}</th><th scope="col">{t('buffer.colScaledAmount')}</th></tr></thead>
                      <tbody>{scaledRecipe.ingredients.map((ing, i) => <tr key={`${ing.name}-${i}`}><td>{ing.name}{ing.note && <div className="hint">{ing.note}</div>}</td><td className="num">{ing.formula || '—'}</td><td className="num">{`${fmt(ing.amountPerL, 3)} ${ing.unit}`}</td><td className="num"><strong>{`${fmt(ing.scaledAmount, 3)} ${ing.unit}`}</strong></td></tr>)}</tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </>
        )}
        {!hasOutput && <div className="lc-empty"><ApparatusArt tab="buffer" size={56} /></div>}
      </WorkbenchOutput>
      <BottleLabelModal open={Boolean(labelInitial)} onClose={() => setLabelInitial(null)} initial={labelInitial} />
    </Workbench>
  );
}
