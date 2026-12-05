import React, { useState, useMemo, useEffect, useRef } from 'react';
import { stockFromSolid, molarMass, molarMassBreakdown, hydrateConvert } from '../../calc/solution.mjs';
import { TextField, NumField, Result, Err } from '../components/Fields.jsx';
import { UncertaintyPanel, Contribution } from '../components/UncertaintyPanel.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { molarMassUncertainty, productUncertainty } from '../../calc/uncertainty.mjs';
import { glasswareUncertainty, weighingUncertainty } from '../../calc/instruments.mjs';
import Card from '../components/Card.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import BottleLabelModal from '../components/BottleLabelModal.jsx';
import TabEmpty from '../components/TabEmpty.jsx';
import { ArtBalance } from '../components/Illustrations.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { loadInventory, expiryStatus, daysLeft } from '../inventory.mjs';

/**
 * The uncertainty budget for a "weigh out a solid" calculation.
 *
 *   C = m / (M × V)   ⟹   m = C × M × V
 *
 * The mass to weigh is a product of three measured quantities, so the relative
 * uncertainties add in quadrature — which is why a 0.2% flask and a 0.01% molar
 * mass produce a result whose error is dominated by the balance.
 *
 * The balance term is on the *reading*, not on the target mass. A user weighing
 * 14.61 g does not know in advance that they will land on 14.61 g; what they do
 * is tare, add until the display reads the target, and the display's own
 * uncertainty applies to that reading. So the term is the balance's uncertainty
 * evaluated at the target mass, which is what `weighingUncertainty` is given.
 */
function weighBudget({ formula, molarity, volumeMl, flaskMl, flaskGrade, tempC, readabilityG, linearityG }) {
  const mm = molarMassUncertainty(formula);
  const flask = glasswareUncertainty({
    kind: 'flask', nominalMl: flaskMl, grade: flaskGrade, temperatureC: tempC,
  });
  // The balance's uncertainty is essentially constant in absolute terms, so it
  // is evaluated at the mass being weighed rather than at a nominal 1 g.
  const targetMass = molarity * (volumeMl / 1000) * mm.molarMass;
  const balance = weighingUncertainty({
    massG: targetMass, readabilityG, linearityG, tared: true,
  });

  /*
   * The concentration the user actually achieves depends on the mass they
   * actually weighed, so the balance belongs in this product.
   *
   * Leaving it out is tempting — the mass is the *result*, not an input — and
   * it is wrong: at 14.61 g the balance contributes 0.0012%, which hides
   * inside the flask's 0.029%, but at 58 µg it is the largest term by orders of
   * magnitude. Omitting it would report a small sample as well-determined when
   * the balance is exactly what makes it not.
   *
   * The molarity term carries no uncertainty of its own: it is the target the
   * user chose, and the question is how well the preparation hits it.
   */
  const combined = productUncertainty([
    { value: targetMass, unc: balance.unc, power: 1 },
    { value: mm.molarMass, unc: mm.unc, power: 1 },
    { value: volumeMl, unc: flask.unc, power: 1 },
  ]);

  return {
    molarMass: mm,
    flask,
    balance,
    // The balance contributes to the mass, and the mass is what the result
    // names — so it is reported as its own line rather than folded into the
    // concentration, where the user would not see the number they can act on.
    mass: { value: targetMass, unc: balance.unc },
    concentration: combined,
    relative: combined.value === 0 ? 0 : combined.unc / combined.value,
  };
}

const HYDRATE_PRESETS = [
  { formula: 'MgCl2', waters: 6, label: 'MgCl2·6H2O' },
  { formula: 'CaCl2', waters: 2, label: 'CaCl2·2H2O' },
  { formula: 'CuSO4', waters: 5, label: 'CuSO4·5H2O' },
  { formula: 'Na2HPO4', waters: 12, label: 'Na2HPO4·12H2O' },
  { formula: 'FeSO4', waters: 7, label: 'FeSO4·7H2O' },
  { formula: 'CoCl2', waters: 6, label: 'CoCl2·6H2O' },
];

export default function WeighTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [formula, setFormula] = useState(restored?.formula ?? 'NaCl');
  const [molarity, setMolarity] = useState(restored?.molarity != null ? String(restored.molarity) : '0.5');
  const [volume, setVolume] = useState(restored?.volumeMl != null ? String(restored.volumeMl) : '500');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const [shelfItems, setShelfItems] = useState(() => loadInventory(
    typeof localStorage !== 'undefined' ? localStorage : null,
  ));
  const [selectedBottleId, setSelectedBottleId] = useState('');
  const [labelOpen, setLabelOpen] = useState(false);

  /*
   * The instrument panel is collapsed by default and its values are the ones
   * an ordinary teaching lab has: a class A flask, a four-place balance. They
   * are defaults rather than blanks because a budget with missing inputs is
   * worse than useless — it reports an uncertainty smaller than the real one,
   * and the user has no way to tell it was incomplete.
   */
  const [uncOpen, setUncOpen] = useState(false);
  const [flaskMl, setFlaskMl] = useState('500');
  const [flaskGrade, setFlaskGrade] = useState('A');
  const [tempC, setTempC] = useState('20');
  const [readabilityG, setReadabilityG] = useState('0.0001');
  const [linearityG, setLinearityG] = useState('0.0002');

  const [showHydrate, setShowHydrate] = useState(false);
  const [hydFormula, setHydFormula] = useState('MgCl2');
  const [hydWaters, setHydWaters] = useState('6');
  const [hydMassG, setHydMassG] = useState('1.000');

  // The specific reason is kept, not just "it failed": "subscript cannot be
  // zero" tells the user what to fix, and a bare "unparseable" does not. The
  // error carries a code, so it is translated rather than shown raw.
  const parsed = useMemo(() => {
    try { return { mass: molarMass(formula), error: null }; } catch (e) {
      return { mass: null, error: formula.trim() ? errorMessage(e, t) : null };
    }
  }, [formula, t]);
  const M = parsed.mass;

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!formula.trim() || !String(molarity).trim() || !String(volume).trim()) return null;
    const inputs = { formula, molarity: n(molarity), volumeMl: n(volume) };
    return { inputs, outputs: stockFromSolid(inputs) };
  }, [formula, molarity, volume]);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError && M ? errorMessage(liveError, t) : null);

  // The derivation, rebuilt whenever the formula or the inputs change. Kept
  // next to the result rather than in the calc layer, because what counts as
  // a step worth showing is a presentation decision.
  const worked = useMemo(() => {
    if (!M || !out) return null;
    const { terms, total } = molarMassBreakdown(formula);
    const volumeL = out.finalVolumeMl / 1000;
    return [
      {
        term: t('common.formula'),
        value: formula,
        detail: t('common.molarMass'),
      },
      {
        term: t('common.worked_MolarMass'),
        detail: t('common.worked_FormulaMass', { formula }),
      },
      ...terms.map((tm) => ({
        term: '',
        value: tm.count === 1
          ? t('common.worked_TermSingle', {
            element: tm.element, atomic: fmt(tm.atomic, 4),
          })
          : t('common.worked_Term', {
            element: tm.element,
            atomic: fmt(tm.atomic, 4),
            count: tm.count,
            contribution: fmt(tm.contribution, 4),
          }),
      })),
      { term: '', value: t('common.worked_Total', { total: fmt(total, 4) }) },
      {
        term: t('weigh.amount'),
        value: t('common.worked_Moles', {
          conc: fmtSci(n(molarity), 4),
          volume: fmt(volumeL, 4),
          moles: fmtSci(out.moles, 4),
        }),
      },
      {
        term: t('weigh.unit'),
        value: t('common.worked_Mass', {
          moles: fmtSci(out.moles, 4),
          molarMass: fmt(out.molarMass, 4),
          mass: fmtSci(out.massG, 4),
        }),
      },
    ];
  }, [formula, M, out, molarity, t]);

  /*
   * The budget is recomputed from the inputs on every render rather than
   * stored, so it cannot go stale against the result above it. It is cheap —
   * a handful of multiplications — and the alternative is a result and an
   * uncertainty that disagree because one was updated and the other was not.
   *
   * Returns null when any input is unusable, which is the honest answer: a
   * budget missing a term reports less uncertainty than there is.
   */
  const budget = useMemo(() => {
    const spec = {
      formula,
      molarity: n(molarity),
      volumeMl: n(volume),
      flaskMl: n(flaskMl),
      flaskGrade,
      tempC: n(tempC),
      readabilityG: n(readabilityG),
      linearityG: n(linearityG),
    };
    if (!Object.values(spec).every((v) => typeof v === 'string' || Number.isFinite(v))) return null;
    if (!(spec.molarity > 0) || !(spec.volumeMl > 0) || !(spec.flaskMl > 0)) return null;
    if (!(spec.readabilityG > 0)) return null;
    try {
      return weighBudget(spec);
    } catch {
      // An out-of-table flask size, or a formula with an element the weight
      // table does not cover. The main result still stands; the budget simply
      // is not available, and the panel says so rather than showing a zero.
      return null;
    }
  }, [formula, molarity, volume, flaskMl, flaskGrade, tempC, readabilityG, linearityG]);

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
    if (typeof window === 'undefined') return undefined;
    const syncShelf = () => setShelfItems(loadInventory(
      typeof localStorage !== 'undefined' ? localStorage : null,
    ));
    syncShelf();
    window.addEventListener('focus', syncShelf);
    window.addEventListener('storage', syncShelf);
    window.addEventListener('lab-calc:storage', syncShelf);
    return () => {
      window.removeEventListener('focus', syncShelf);
      window.removeEventListener('storage', syncShelf);
      window.removeEventListener('lab-calc:storage', syncShelf);
    };
  }, []);

  const selectedBottle = useMemo(
    () => shelfItems.find((item) => item.id === selectedBottleId) ?? null,
    [shelfItems, selectedBottleId],
  );
  const bottleStatus = selectedBottle ? expiryStatus(selectedBottle) : 'none';
  const bottleDays = selectedBottle?.expiry ? daysLeft(selectedBottle.expiry) : null;
  const purityPct = selectedBottle?.purity ? Number(selectedBottle.purity) : NaN;
  const hasPurityCorrection = Number.isFinite(purityPct) && purityPct > 0 && purityPct < 100;
  const actualMassG = out && hasPurityCorrection ? out.massG / (purityPct / 100) : null;

  const bottleMeta = useMemo(() => (selectedBottle ? {
    reagentName: selectedBottle.name,
    reagentLot: selectedBottle.lot,
    reagentLocation: selectedBottle.location,
    reagentPurity: selectedBottle.purity || undefined,
  } : null), [selectedBottle]);

  const labelInitial = useMemo(() => {
    if (!out) return null;
    const title = selectedBottle?.name
      ? (formula && !selectedBottle.name.includes(formula) ? `${selectedBottle.name} (${formula})` : selectedBottle.name)
      : formula;
    const massText = actualMassG !== null
      ? `${fmtSci(actualMassG, 4)} ${t('weigh.unit')} (${selectedBottle.purity}%)`
      : `${fmtSci(out.massG, 3)} ${t('weigh.unit')}`;
    return {
      title,
      concentration: `${fmtSci(n(molarity), 4)} mol/L · ${out.finalVolumeMl} mL`,
      summary: `${massText} · ${t('weigh.note', { volume: out.finalVolumeMl })}`,
      lot: selectedBottle?.lot ?? '',
      location: selectedBottle?.location ?? '',
      storage: 'RT',
    };
  }, [out, selectedBottle, formula, actualMassG, molarity, t]);

  function handlePickBottle(e) {
    const id = e.target.value;
    setSelectedBottleId(id);
    const bottle = shelfItems.find((item) => item.id === id);
    if (bottle?.formula) {
      setFormula(bottle.formula);
    }
  }

  function handleFormulaChange(next) {
    setFormula(next);
    if (selectedBottle?.formula && next.trim() !== selectedBottle.formula.trim()) {
      setSelectedBottleId('');
    }
  }

  useEffect(() => { setSubmittedErr(null); }, [formula, molarity, volume]);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (!autoSave || !liveResult?.outputs) return;
    const stamp = JSON.stringify({ inputs: liveResult.inputs, bottleId: selectedBottle?.id ?? '' });
    if (stamp === lastSavedStampRef.current) return;
    lastSavedStampRef.current = stamp;
    const entry = {
      kind: 'stockFromSolid',
      inputs: liveResult.inputs,
      outputs: liveResult.outputs,
      summary: recordSummary({ kind: 'stockFromSolid', inputs: liveResult.inputs, outputs: liveResult.outputs }, t),
    };
    if (bottleMeta) entry.meta = { ...(entry.meta || {}), ...bottleMeta };
    onRecord(entry);
  }, [autoSave, liveResult, onRecord, t, selectedBottle, bottleMeta]);

  function run() {
    try {
      const inputs = { formula, molarity: n(molarity), volumeMl: n(volume) };
      const r = stockFromSolid(inputs);
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify({ inputs, bottleId: selectedBottle?.id ?? '' });
      const entry = {
        kind: 'stockFromSolid',
        inputs,
        outputs: r,
        summary: recordSummary({ kind: 'stockFromSolid', inputs, outputs: r }, t),
      };
      if (bottleMeta) entry.meta = { ...(entry.meta || {}), ...bottleMeta };
      onRecord(entry);
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  const hydrateCalc = useMemo(() => {
    if (!hydFormula.trim() || !String(hydWaters).trim() || !String(hydMassG).trim()) {
      return { result: null, error: null };
    }
    try {
      const result = hydrateConvert({
        anhydrousFormula: hydFormula,
        waters: n(hydWaters),
        massG: n(hydMassG),
      });
      return { result, error: null };
    } catch (e) {
      return { result: null, error: errorMessage(e, t) };
    }
  }, [hydFormula, hydWaters, hydMassG, t]);

  function handleUseWeighedMass() {
    if (!(out?.massG > 0)) return;
    const trimmed = formula.trim();
    const match = /[·.](\d*(?:\.\d+)?)H2O$/i.exec(trimmed);
    if (match) {
      const stripped = trimmed.slice(0, match.index).trim();
      if (stripped) setHydFormula(stripped);
      const w = match[1] === '' ? 1 : Number(match[1]);
      if (Number.isFinite(w) && w >= 0) setHydWaters(String(w));
    } else if (trimmed) {
      setHydFormula(trimmed);
    }
    setHydMassG(String(Number(out.massG.toPrecision(6))));
  }

  return (
    <Card>
      {shelfItems.length > 0 && (
        <div className="shelf-picker-row">
          <label className="sr-only" htmlFor="weigh-shelf-picker">{t('shelf.label')}</label>
          <select
            id="weigh-shelf-picker"
            className="shelf-picker"
            value={selectedBottleId}
            onChange={handlePickBottle}
            aria-label={t('shelf.pick')}
          >
            <option value="">{t('shelf.pick')}</option>
            {shelfItems.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.formula ? ` (${item.formula})` : ''}
                {item.purity ? ` · ${item.purity}%` : ''}
                {item.lot ? ` · ${item.lot}` : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      {selectedBottle && (bottleStatus === 'expired' || bottleStatus === 'expiring') && (
        <div className={`shelf-expiry-warn is-${bottleStatus}`} role="alert">
          <Icons.warning size={ICON_SIZE.control} aria-hidden="true" />
          <span>
            {bottleStatus === 'expired'
              ? t('shelf.expiredWarn', { name: selectedBottle.name })
              : t('shelf.expiringWarn', { name: selectedBottle.name, n: Math.max(bottleDays ?? 0, 0) })}
          </span>
        </div>
      )}
      <TextField
        label={t('common.formula')} value={formula} onChange={handleFormulaChange}
        placeholder={t('common.formulaPlaceholder')}
        hint={M
          ? `${t('common.molarMass')} ${M.toFixed(3)} g/mol`
          : t('common.formulaPlaceholder')}
        error={parsed.error}
      />
      <div className="row">
        <NumField label={t('weigh.targetMolarity')} value={molarity} onChange={setMolarity} min="0" />
        <NumField label={t('weigh.finalVolume')} value={volume} onChange={setVolume} min="0" />
      </div>
      <div className="row row-actions">
        <button className="primary" onClick={run} disabled={!M}>{t('common.calc')}</button>
        {/* The bench steps, drawn. Beside Calculate rather than in the results
            because it answers "what do I do with this", which is the question
            after reading the number, not part of it. */}
        <ProcedureFlow
          kind="stockFromSolid"
          inputs={{ formula, molarity: n(molarity), volumeMl: n(volume) }}
          outputs={out}
          theme={theme}
        />
      </div>
      {err && <Err>{err}</Err>}
      {/* Before a calculation the result panel renders nothing, leaving 389px of
          card empty (measured at 1440×900). A balance says what the tab is
          about without repeating the field labels above it. */}
      {!out && <TabEmpty art={<ArtBalance />} hint={t('empty.weigh')} />}
      {out && (
        <div className="result-actions">
          <button
            type="button"
            className="control bottle-label-btn"
            onClick={() => setLabelOpen(true)}
          >
            <Icons.meta aria-hidden="true" />
            <span>{t('label.button')}</span>
          </button>
        </div>
      )}
      <Result
        value={out ? fmtSci(out.massG, 3) : null}
        unit={t('weigh.unit')}
        note={out ? t('weigh.note', { volume: out.finalVolumeMl }) : null}
        rows={out ? [
          ...(actualMassG !== null
            ? [[t('weigh.actualMass', { purity: selectedBottle.purity }), `${fmtSci(actualMassG, 4)} ${t('weigh.unit')}`]]
            : []),
          [t('common.molarMass'), `${fmt(out.molarMass, 3)} g/mol`],
          [t('weigh.amount'), `${fmtSci(out.moles, 4)} mol`],
          [t('weigh.finalVolume'), `${out.finalVolumeMl} mL`],
        ] : null}
        unc={out && uncOpen && budget ? {
          ...fmtMeasured(out.massG, budget.balance.unc, { unit: ` ${t('weigh.unit')}` }),
          detail: `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%`,
        } : null}
        worked={worked}
        workedLabel={t('common.worked')}
      />

      <UncertaintyPanel
        open={uncOpen}
        onToggle={() => setUncOpen((v) => !v)}
        budget={budget}
        state={{ flaskMl, setFlaskMl, flaskGrade, setFlaskGrade, tempC, setTempC,
          readabilityG, setReadabilityG, linearityG, setLinearityG }}
      >
        <Contribution
          label={t('unc.uncBalance')} value={budget?.mass.value}
          unc={budget?.balance.unc} unit={t('weigh.unit')}
        />
        <Contribution
          label={t('common.molarMass')} value={budget?.molarMass.molarMass}
          unc={budget?.molarMass.unc} unit="g/mol"
        />
      </UncertaintyPanel>

      <div className="unc-panel">
        <button
          type="button"
          className="link-btn unc-toggle"
          aria-expanded={showHydrate}
          onClick={() => setShowHydrate((v) => !v)}
        >
          <Icons.caret
            size={ICON_SIZE.inline}
            aria-hidden="true"
            style={{
              transform: showHydrate ? 'rotate(0deg)' : 'rotate(-90deg)',
              transition: 'transform var(--dur-fx-m) var(--ease)',
            }}
          />
          <Icons.convert size={ICON_SIZE.inline} aria-hidden="true" />
          <span>{t('weigh.hydrateTitle')}</span>
        </button>

        {showHydrate && (
          <div className="unc-body">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--s2)' }}>
              <p className="unc-intro" style={{ flex: '1 1 200px' }}>{t('weigh.hydrateIntro')}</p>
              <button
                type="button"
                className="control"
                disabled={!(out?.massG > 0)}
                onClick={handleUseWeighedMass}
              >
                <Icons.weigh size={ICON_SIZE.control} aria-hidden="true" />
                <span>{t('weigh.hydrateUseMain')}</span>
              </button>
            </div>

            <div className="chip-row" role="group" aria-label={t('weigh.hydratePresets')}>
              {HYDRATE_PRESETS.map((preset) => {
                const active = hydFormula.trim() === preset.formula && Number(hydWaters) === preset.waters;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`chip${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => {
                      setHydFormula(preset.formula);
                      setHydWaters(String(preset.waters));
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <TextField
              id="weigh-hydrate-formula"
              label={t('weigh.hydrateAnhydrousFormula')}
              value={hydFormula}
              onChange={setHydFormula}
              placeholder={t('weigh.hydrateFormulaPlaceholder')}
            />
            <div className="row">
              <NumField
                id="weigh-hydrate-waters"
                label={t('weigh.hydrateWaters')}
                value={hydWaters}
                onChange={setHydWaters}
                min="0"
                step="1"
              />
              <NumField
                id="weigh-hydrate-mass"
                label={t('weigh.hydrateMassG')}
                value={hydMassG}
                onChange={setHydMassG}
                min="0"
              />
            </div>

            {hydrateCalc.error && <Err>{hydrateCalc.error}</Err>}

            {hydrateCalc.result && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 'var(--s3)',
                }}
              >
                <div
                  style={{
                    padding: 'var(--s3) var(--s4)',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--r-sm)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--s1)',
                  }}
                >
                  <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)' }}>
                    {t('weigh.hydrateWeighLabel')}
                  </span>
                  <strong
                    style={{
                      fontFamily: 'var(--font-num)',
                      fontVariantNumeric: 'tabular-nums slashed-zero',
                      fontSize: 'var(--t-md)',
                      fontWeight: 600,
                      color: 'var(--text)',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {`${fmtSci(hydrateCalc.result.hydrateMassG, 4)} ${t('weigh.unit')} ${hydrateCalc.result.hydrateFormula}`}
                  </strong>
                  <span
                    style={{
                      fontSize: 'var(--t-xs)',
                      color: 'var(--text-mid)',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.5,
                    }}
                  >
                    {`×${fmt(hydrateCalc.result.factor, 4)} · ${t('weigh.hydrateMwRange', {
                      anh: fmt(hydrateCalc.result.anhydrousMw, 2),
                      hyd: fmt(hydrateCalc.result.hydrateMw, 2),
                    })} · ${t('weigh.hydrateWaterPct', {
                      pct: fmt(hydrateCalc.result.waterMassPct, 1),
                    })}`}
                  </span>
                </div>

                <div
                  style={{
                    padding: 'var(--s3) var(--s4)',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--r-sm)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--s1)',
                  }}
                >
                  <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)' }}>
                    {t('weigh.hydrateReverseLabel')}
                  </span>
                  <strong
                    style={{
                      fontFamily: 'var(--font-num)',
                      fontVariantNumeric: 'tabular-nums slashed-zero',
                      fontSize: 'var(--t-md)',
                      fontWeight: 600,
                      color: 'var(--text)',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {`${fmtSci(hydrateCalc.result.anhydrousMassG, 4)} ${t('weigh.unit')} ${hydrateCalc.result.anhydrousFormula}`}
                  </strong>
                  <span
                    style={{
                      fontSize: 'var(--t-xs)',
                      color: 'var(--text-mid)',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.5,
                    }}
                  >
                    {t('weigh.hydrateInputSummary', {
                      mass: fmtSci(hydrateCalc.result.inputMassG, 4),
                      unit: t('weigh.unit'),
                      hydrate: hydrateCalc.result.hydrateFormula,
                    })}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <BottleLabelModal
        open={labelOpen}
        onClose={() => setLabelOpen(false)}
        initial={labelInitial}
      />
    </Card>
  );
}
