import { useId, useState } from 'react';
import { STANDARD_RECIPES } from '../../core/aqueous';
import { isBenchRecipe, savedBenchRecipes, scaleBenchRecipe } from '../../core/recipes';
import { recipeShareLink } from '../../runtime/share-recipe';
import { useI18n } from '../preferences-bindings.jsx';
import { useLedgerData } from '../state/ledger-data.jsx';
import { normalizeInventory } from '../inventory.mjs';
import { FieldControl, ResultCard } from '../primitives';
import { fmtSci } from '../format.mjs';
import { offerBenchUndo } from './BenchToaster.jsx';
import BottleLabelModal from './BottleLabelModal.jsx';
import SopExport from './SopExport.jsx';
import LabPackButton from './LabPackButton.jsx';

const basisOptions = ['molar', 'mass', 'wv', 'stock', 'vv'];
const templateIds = ['pbs_10x', 'tbe_5x', 'tae_50x', 'tris_1m', 'ripa_1x', 'lb_miller'];
const emptyRow = () => ({ key: globalThis.crypto.randomUUID(), name: '', basis: 'mass', value: '', formula: '', stock: '' });
const blankRecipe = () => ({ name: '', components: [emptyRow()] });
const editable = (recipe) => ({
  name: recipe.name,
  components: recipe.components.map((row) => ({ ...emptyRow(), ...row, value: String(row.value), stock: row.stock == null ? '' : String(row.stock) })),
});
const numeric = (text) => String(text ?? '').trim() ? Number(text) : NaN;

export default function RecipeLibrary({ restored, onRecord }) {
  const { t, locale } = useI18n();
  const [allRecipes, write] = useLedgerData('customRecipes');
  const [inventory] = useLedgerData('inventory', normalizeInventory);
  const [id, setId] = useState(restored?.recipeId ?? '');
  const [draft, setDraft] = useState(() => isBenchRecipe(restored) ? editable(restored) : null);
  const [volume, setVolume] = useState(String(restored?.targetVolumeMl ?? 100));
  const [baseVolumeMl, setBaseVolumeMl] = useState(restored?.targetVolumeMl ?? 100);
  const [multiplier, setMultiplier] = useState(1);
  const [unit, setUnit] = useState('mL');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState('');
  const uid = useId();
  const recipes = savedBenchRecipes(allRecipes);
  const selected = recipes.find((entry) => entry.id === id);
  const form = draft ?? (selected ? editable(selected) : null);
  const targetVolumeMl = numeric(volume) * (unit === 'L' ? 1000 : 1);
  const recipe = form ? {
    name: form.name.trim(),
    components: form.components.map(({ name, basis, value, formula, stock }) => ({
      name: name.trim(), basis, value: numeric(value),
      ...(basis === 'molar' ? { formula: String(formula ?? '').trim() } : {}),
      ...(basis === 'stock' ? { stock: numeric(stock) } : {}),
    })),
  } : null;
  let scaled = null;
  if (isBenchRecipe(recipe)) {
    try { scaled = scaleBenchRecipe(recipe, targetVolumeMl); } catch { /* The form reports invalid inputs below. */ }
  }
  const inputs = recipe && { ...recipe, tabMode: 'mixtures', targetVolumeMl };
  const record = scaled && !scaled.exceedsVolume && {
    kind: 'benchRecipe', inputs, at: new Date().toISOString(), summary: `${recipe.name} · ${fmtSci(targetVolumeMl, 5)} mL`,
    outputs: { ...scaled, steps: scaled.components.map((row) => `${row.name}: ${fmtSci(row.amount, 5)} ${row.unit}`).concat(`${t('moat.solvent')} ${fmtSci(targetVolumeMl, 5)} mL`) },
  };

  function chooseTemplate(key) {
    const preset = STANDARD_RECIPES.find((item) => item.id === key);
    if (!preset) return;
    const factor = key === 'tbe_5x' ? 2 : 1;
    const name = t(preset.nameKey).replace(/5\s*[×x]/i, '10×');
    setId('');
    setDraft(editable({ name, components: preset.ingredients.map((row) => ({
      name: row.name, basis: row.unit === 'g' ? 'mass' : 'vv', value: row.amountPerL * factor / (row.unit === 'mL' ? 10 : 1),
    })) }));
    setNotice('');
  }

  function editRow(index, patch) {
    setDraft({ ...form, components: form.components.map((row, position) => position === index ? { ...row, ...patch } : row) });
  }

  async function saveRecipe() {
    if (!isBenchRecipe(recipe)) { setNotice(t('moat.invalidRecipe')); return; }
    setBusy(true);
    const nextId = selected?.id ?? globalThis.crypto.randomUUID();
    const next = { ...recipe, id: nextId, type: 'mixture' };
    const ok = await write((rows) => {
      const previous = rows.find((row) => row?.id === nextId);
      return [...rows.filter((row) => row?.id !== nextId), { ...next, ...(previous?.favorite ? { favorite: true } : {}) }];
    });
    if (ok) { setId(nextId); setDraft(null); }
    setNotice(t(ok ? 'moat.recipeSaved' : 'history.saveFailedTitle'));
    setBusy(false);
  }

  async function removeRecipe() {
    if (!selected) return;
    const removed = selected;
    setBusy(true);
    const ok = await write((rows) => rows.filter((row) => row?.id !== removed.id));
    if (ok) {
      setDraft(null);
      setId('');
      offerBenchUndo(t('moat.recipeRemoved'), t('history.undo'), () => write((rows) => rows.some((row) => row?.id === removed.id) ? rows : [...rows, removed]));
    } else setNotice(t('history.saveFailedTitle'));
    setBusy(false);
  }

  return <section className="moat-library" aria-label={t('moat.mixtures')}>
    <div className="lc-form-grid">
      <FieldControl kind="select" id={`${uid}-saved`} label={t('moat.mixtures')} value={id} onChange={(next) => { setId(next); setDraft(null); setNotice(''); }}
        options={[{ value: '', label: t('moat.newRecipe') }, ...recipes.map((entry) => ({ value: entry.id, label: entry.name }))]} />
      <FieldControl kind="select" label={t('moat.template')} value="" onChange={chooseTemplate}
        options={[{ value: '', label: t('moat.template') }, ...templateIds.map((key) => {
          const entry = STANDARD_RECIPES.find((candidate) => candidate.id === key);
          return { value: key, label: key === 'tbe_5x' ? '10× TBE' : t(entry.nameKey) };
        })]} />
    </div>
    {!form && <button type="button" className="lc-btn lc-btn--primary" onClick={() => setDraft(blankRecipe())}>{t('moat.newRecipe')}</button>}
    {form && <>
      <div className="lc-form-grid">
        <FieldControl kind="number" label={t('moat.volume')} value={volume} onChange={(value) => {
          setVolume(value);
          setBaseVolumeMl(numeric(value) * (unit === 'L' ? 1000 : 1));
          setMultiplier(1);
        }} min="0" />
        <FieldControl kind="segmented" label={t('moat.volumeUnit')} value={unit} onChange={(next) => {
          if (Number.isFinite(targetVolumeMl)) setVolume(String(targetVolumeMl / (next === 'L' ? 1000 : 1)));
          setUnit(next);
        }} options={[{ value: 'mL', label: 'mL' }, { value: 'L', label: 'L' }]} />
      </div>
      <div className="lc-workbench-actions" role="group" aria-label={t('moat.volumeMultiplier')}>
        <LabPackButton />
        {[1, 5, 10].map((factor) => <button type="button" key={factor} className="lc-btn lc-btn--ghost"
          aria-pressed={factor === multiplier} disabled={!Number.isFinite(baseVolumeMl) || baseVolumeMl <= 0} onClick={() => {
            setMultiplier(factor);
            setVolume(String(baseVolumeMl * factor / (unit === 'L' ? 1000 : 1)));
          }}>{factor}×</button>)}
        {selected && <>
          <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setDraft(editable(selected))}>{t('moat.edit')}</button>
          <button type="button" className="lc-btn lc-btn--ghost" aria-pressed={Boolean(selected.favorite)} disabled={busy} onClick={() => {
            void write((rows) => rows.map((row) => row?.id === selected.id ? { ...row, favorite: !row.favorite } : row))
              .then((ok) => { if (!ok) setNotice(t('history.saveFailedTitle')); });
          }}>{t('moat.favorite')}</button>
          <button type="button" className="lc-btn lc-btn--danger" disabled={busy} onClick={removeRecipe}>{t('buffer.deleteRecipe')}</button>
        </>}
      </div>
      {draft && <div className="moat-library">
        <FieldControl kind="text" label={t('moat.name')} value={draft.name} onChange={(name) => setDraft({ ...draft, name })} />
        {draft.components.map((row, index) => <fieldset className="moat-recipe-row" key={row.key}>
          <legend>{t('moat.ingredient', { number: index + 1 })}</legend>
          <div className="lc-form-grid">
            <FieldControl kind="text" label={t('moat.name')} value={row.name} onChange={(name) => editRow(index, { name })} />
            <FieldControl kind="select" label={t('moat.basis')} value={row.basis} onChange={(basis) => editRow(index, { basis })}
              options={basisOptions.map((basis) => ({ value: basis, label: t(`moat.${basis}`) }))} />
            <FieldControl kind="number" label={t('moat.strength')} value={row.value} onChange={(value) => editRow(index, { value })} min="0" />
            {row.basis === 'molar' && <FieldControl kind="text" label={t('common.formula')} value={row.formula} onChange={(formula) => editRow(index, { formula })} />}
            {row.basis === 'stock' && <>
              <FieldControl kind="number" label={t('moat.stockStrength')} value={row.stock} onChange={(stock) => editRow(index, { stock })} min="0" />
              {inventory.some((item) => item.stockConc > 0) && <FieldControl kind="select" label={t('shelf.label')} value="" onChange={(bottleId) => {
                const item = inventory.find((bottle) => bottle.id === bottleId);
                if (item) editRow(index, { name: item.name, stock: String(item.stockConc) });
              }} options={[{ value: '', label: t('shelf.pick') }, ...inventory.filter((item) => item.stockConc > 0).map((item) => ({ value: item.id, label: item.name }))]} />}
            </>}
          </div>
          <button type="button" className="lc-btn lc-btn--ghost" disabled={draft.components.length === 1} onClick={() => setDraft({ ...draft, components: draft.components.filter((item) => item.key !== row.key) })}>{t('moat.removeIngredient', { number: index + 1 })}</button>
        </fieldset>)}
        <div className="lc-workbench-actions">
          <button type="button" className="lc-btn lc-btn--ghost" disabled={draft.components.length >= 12} onClick={() => setDraft({ ...draft, components: [...draft.components, emptyRow()] })}>{t('moat.addIngredient')}</button>
          <button type="button" className="lc-btn lc-btn--primary" disabled={busy} onClick={saveRecipe}>{t('moat.saveRecipe')}</button>
        </div>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {scaled?.exceedsVolume && <p className="lc-banner lc-banner--warn" role="alert">{t('moat.surplus')}</p>}
      {form && !scaled && !draft && <p role="status">{t('moat.invalidRecipe')}</p>}
      {scaled && <ResultCard title={recipe.name} value={fmtSci(targetVolumeMl, 5)} unit="mL" locale={locale} provenance="mixture"
        rows={[...scaled.components.map((row) => ({ label: row.name, value: fmtSci(row.amount, 5), unit: row.unit })), ...(scaled.solventMl === null ? [] : [{ label: t('moat.solvent'), value: fmtSci(scaled.solventMl, 5), unit: 'mL' }])]}
        note={t('moat.solventNote')} recipe={record || undefined} onSave={record && onRecord ? () => onRecord(record) : undefined}>
        {record && <div className="lc-workbench-actions">
          <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setSheet('sop')}>{t('moat.getSop')}</button>
          <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setSheet('label')}>{t('label.button')}</button>
        </div>}
      </ResultCard>}
      {record && sheet === 'sop' && <SopExport entry={record} close={() => setSheet('')} />}
      {record && sheet === 'label' && <BottleLabelModal open onClose={() => setSheet('')} initial={{
        title: recipe.name, concentration: `${fmtSci(targetVolumeMl, 5)} mL`,
        summary: record.outputs.steps.join(' · '), recipeLink: recipeShareLink(record),
      }} />}
    </>}
  </section>;
}
