import { useEffect, useMemo, useRef, useState } from 'react';
import { stockFromSolid, hydrateConvert, retargetFromActualMass } from '../../core/aqueous';
import { formatFormulaNotation, molarMass, molarMassBreakdown } from '../../core/formula';
import { molarMassUncertainty, productUncertainty, glasswareUncertainty, weighingUncertainty } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget } from '../primitives';
import { Collapse } from '../primitives/Collapse';
import ReactionGuard from '../components/ReactionGuard';
import IsotopeLens from '../components/IsotopeLens';
import BalanceApproachMeter from '../components/BalanceApproachMeter';
import { LiquidLevel } from '../primitives/ApparatusDiagram';
import HardwareControl from '../components/HardwareControl.jsx';
import { clearInstrumentSource, instrumentSourceFor } from '../field-bridge.mjs';
import { ApparatusArt } from '../components/Illustrations.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import BottleLabelModal from '../components/BottleLabelModal.jsx';
import { StockDeduction } from '../components/StockControls.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { normalizeInventory, expiryStatus, daysLeft } from '../inventory.mjs';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { gravimetricAuditLines } from '../gravimetric-audit.mjs';
import { recordSummary } from '../summaries.mjs';

import { useLedgerData } from '../state/ledger-data.jsx';
import { NormalityDisclosure } from '../components/PrecisionConversions.jsx';
const HYDRATE_PRESETS = [
  { formula: 'MgCl2', waters: 6, label: 'MgCl2·6H2O' }, { formula: 'CaCl2', waters: 2, label: 'CaCl2·2H2O' },
  { formula: 'CuSO4', waters: 5, label: 'CuSO4·5H2O' }, { formula: 'Na2HPO4', waters: 12, label: 'Na2HPO4·12H2O' },
  { formula: 'FeSO4', waters: 7, label: 'FeSO4·7H2O' }, { formula: 'CoCl2', waters: 6, label: 'CoCl2·6H2O' },
];

function weighBudget({ formula, molarity, volumeMl, flaskMl, flaskGrade, tempC, readabilityG, linearityG }) {
  const mm = molarMassUncertainty(formula);
  const flask = glasswareUncertainty({ kind: 'flask', nominalMl: flaskMl, grade: flaskGrade, temperatureC: tempC });
  const targetMass = molarity * (volumeMl / 1000) * mm.molarMass;
  const balance = weighingUncertainty({ massG: targetMass, readabilityG, linearityG, tared: true });
  const combined = productUncertainty([
    { value: targetMass, unc: balance.unc, power: 1 },
    { value: mm.molarMass, unc: mm.unc, power: 1 },
    { value: volumeMl, unc: flask.unc, power: 1 },
  ]);
  return { molarMass: mm, flask, balance, mass: { value: targetMass, unc: balance.unc }, concentration: combined, relative: combined.value === 0 ? 0 : combined.unc / combined.value };
}

const makeInitial = (r) => ({
  formula: r?.formula ?? 'NaCl',
  molarity: r?.molarity != null ? String(r.molarity) : '0.5',
  volume: r?.volumeMl != null ? String(r.volumeMl) : '500',
  actualMass: r?.actualMassG == null ? '' : String(r.actualMassG),
  purity: r?.purityPct == null ? '100' : String(r.purityPct),
  retargetMode: r?.retargetMode === 'lock-volume' ? 'lock-volume' : 'lock-concentration',
  flaskMl: '500', flaskGrade: 'A', tempC: '20', readabilityG: '0.0001', linearityG: '0.0002',
  hydFormula: 'MgCl2', hydWaters: '6', hydMassG: '1.000',
});

export default function WeighTab({ paneId, onRecord, onSave, onPrefill, canDeduct, restored, resetSignal, theme = 'dark' }) {
  const instrumentId=paneId ? paneId+'-weigh-actual-mass' : 'weigh-actual-mass';
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [simulation,setSimulation]=useState(null);
  const [f, setF] = useState(() => makeInitial(restored));
  const [submittedErr, setSubmittedErr] = useState(null);
  const [retargetOpen, setRetargetOpen] = useState(restored?.actualMassG != null);
  const [uncOpen, setUncOpen] = useState(false);
  const [showHydrate, setShowHydrate] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);
  const [shelfItems] = useLedgerData('inventory', normalizeInventory);
  const [selectedBottleId, setSelectedBottleId] = useState(restored?.inventoryId ?? '');
  const lastReset = useRef(resetSignal);
  const set = (k) => (v) => { setSimulation(null); setF((s) => ({ ...s, [k]: v })); setSubmittedErr(null); };

  useEffect(() => {
    if (lastReset.current === resetSignal) return;
    lastReset.current = resetSignal;
    setF(makeInitial(restored));
    setRetargetOpen(restored?.actualMassG != null);
    setSelectedBottleId(restored?.inventoryId ?? '');
    setSubmittedErr(null);
  }, [resetSignal]);


  const parsed = useMemo(() => {
    try { return { mass: molarMass(f.formula), error: null }; }
    catch (e) { return { mass: null, error: f.formula.trim() ? errorMessage(e, t) : null }; }
  }, [f.formula, t]);
  const M = parsed.mass;

  const live = useMemo(() => {
    if (!f.formula.trim() || !M || !String(f.molarity).trim() || !String(f.volume).trim()) return { res: null, err: null };
    try {
      const inputs = { formula: f.formula, molarity: n(f.molarity), volumeMl: n(f.volume) };
      return { res: { inputs, outputs: stockFromSolid(inputs) }, err: null };
    } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f.formula, f.molarity, f.volume, M, t]);

  const out = live.res?.outputs ?? null;

  const selectedBottle = useMemo(() => shelfItems.find((i) => i.id === selectedBottleId) ?? null, [shelfItems, selectedBottleId]);
  const bottleStatus = selectedBottle ? expiryStatus(selectedBottle) : 'none';
  const bottleDays = selectedBottle?.expiry ? daysLeft(selectedBottle.expiry) : null;
  const plannedBottlePurity = selectedBottle?.purity ? Number(selectedBottle.purity) : NaN;
  const purityPct = selectedBottle?.purity ? plannedBottlePurity : n(f.purity);
  const correctedPlannedMassG = out && plannedBottlePurity > 0 && plannedBottlePurity < 100 ? out.massG / (plannedBottlePurity / 100) : null;
  const retarget = useMemo(() => {
    if (!retargetOpen || !live.res || f.actualMass.trim() === '') return { result: null, error: null };
    try {
      return { result: retargetFromActualMass({
        formula: f.formula, plannedMolarity: live.res.inputs.molarity,
        plannedVolumeMl: live.res.inputs.volumeMl, actualMassG: n(f.actualMass),
        purityPct, mode: f.retargetMode,
      }), error: null };
    } catch (error) { return { result: null, error: errorMessage(error, t) }; }
  }, [retargetOpen, live.res, f.formula, f.actualMass, f.retargetMode, purityPct, t]);
  const actual = retarget.result;
  const audit = actual ? {
    planned: { massG: actual.plannedMassG, molarity: live.res.inputs.molarity, volumeMl: live.res.inputs.volumeMl },
    actual: { massG: n(f.actualMass), molarity: actual.actualMolarity, volumeMl: actual.actualVolumeMl },
    massDeltaPct: actual.massDeltaPct, retargetMode: actual.mode,
  } : null;
  const prepInputs = actual
    ? { ...live.res.inputs, molarity: actual.actualMolarity, volumeMl: actual.actualVolumeMl }
    : live.res?.inputs;
  const prepOut = actual ? { ...out, gravimetricAudit: audit } : out;
  const err = submittedErr ?? live.err;

  const bottleMeta = useMemo(() => (selectedBottle ? { reagentName: selectedBottle.name, reagentLot: selectedBottle.lot, reagentLocation: selectedBottle.location, reagentPurity: selectedBottle.purity || undefined } : null), [selectedBottle]);

  const budget = useMemo(() => {
    const spec = { formula: f.formula, molarity: n(f.molarity), volumeMl: n(f.volume), flaskMl: n(f.flaskMl), flaskGrade: f.flaskGrade, tempC: n(f.tempC), readabilityG: n(f.readabilityG), linearityG: n(f.linearityG) };
    if (!(spec.molarity > 0) || !(spec.volumeMl > 0) || !(spec.flaskMl > 0) || !(spec.readabilityG > 0) || !Number.isFinite(spec.tempC) || !Number.isFinite(spec.linearityG)) return null;
    try { return weighBudget(spec); } catch { return null; }
  }, [f]);

  const worked = useMemo(() => {
    if (!M || !out) return [];
    const { terms, total } = molarMassBreakdown(f.formula);
    return [
      { term: t('common.formula'), value: formatFormulaNotation(f.formula), detail: t('common.molarMass') },
      ...terms.map((tm) => ({ term: tm.element, value: tm.count === 1 ? t('common.worked_TermSingle', { element: tm.element, atomic: fmt(tm.atomic, 4) }) : t('common.worked_Term', { element: tm.element, atomic: fmt(tm.atomic, 4), count: tm.count, contribution: fmt(tm.contribution, 4) }) })),
      { term: 'M', value: t('common.worked_Total', { total: fmt(total, 4) }) },
      { term: t('weigh.amount'), value: t('common.worked_Moles', { conc: fmtSci(n(f.molarity), 4), volume: fmt(out.finalVolumeMl / 1000, 4), moles: fmtSci(out.moles, 4) }) },
      { term: t('weigh.unit'), value: t('common.worked_Mass', { moles: fmtSci(out.moles, 4), molarMass: fmt(out.molarMass, 4), mass: fmtSci(out.massG, 4) }) },
    ];
  }, [f.formula, f.molarity, M, out, t]);

  const hydrateCalc = useMemo(() => {
    if (!showHydrate || !f.hydFormula.trim() || !String(f.hydWaters).trim() || !String(f.hydMassG).trim()) return { result: null, error: null };
    try { return { result: hydrateConvert({ anhydrousFormula: f.hydFormula, waters: n(f.hydWaters), massG: n(f.hydMassG) }), error: null }; }
    catch (e) { return { result: null, error: errorMessage(e, t) }; }
  }, [showHydrate, f.hydFormula, f.hydWaters, f.hydMassG, t]);

  const labelInitial = useMemo(() => {
    if (!out) return null;
    const title = selectedBottle?.name ? (f.formula && !selectedBottle.name.includes(f.formula) ? `${selectedBottle.name} (${f.formula})` : selectedBottle.name) : f.formula;
    const massText = `${fmtSci(audit?.actual.massG ?? correctedPlannedMassG ?? out.massG, 4)} ${t('weigh.unit')}`;
    return { title, concentration: `${fmtSci(prepInputs.molarity, 4)} mol/L · ${fmtSci(prepInputs.volumeMl, 6)} mL`, summary: `${massText} · ${t('weigh.note', { volume: fmtSci(prepInputs.volumeMl, 6) })}`, bottleId: selectedBottle?.id, expiry: selectedBottle?.expiry, lot: selectedBottle?.lot ?? '', location: selectedBottle?.location ?? '', storage: 'RT' };
  }, [out, selectedBottle, f.formula, audit, correctedPlannedMassG, prepInputs, t]);

  function handlePickBottle(id) {
    setSimulation(null);
    if (id !== selectedBottleId) clearInstrumentSource(instrumentId);
    setSelectedBottleId(id);
    const b = shelfItems.find((i) => i.id === id);
    if (b?.formula) set('formula')(b.formula);
  }
  function handleFormulaChange(next) {
    clearInstrumentSource(instrumentId);
    set('formula')(next);
    if (selectedBottle?.formula && next.trim() !== selectedBottle.formula.trim()) setSelectedBottleId('');
  }
  function handleUseWeighedMass() {
    if (!(out?.massG > 0)) return;
    const trimmed = formatFormulaNotation(f.formula).trim(), match = /·(\d*(?:\.\d+)?)H2O$/i.exec(trimmed);
    setF((s) => ({ ...s, hydFormula: match ? (trimmed.slice(0, match.index).trim() || s.hydFormula) : (trimmed || s.hydFormula), hydWaters: match ? String(match[1] === '' ? 1 : Number(match[1])) : s.hydWaters, hydMassG: String(Number(out.massG.toPrecision(6))) }));
  }

  function run(movement) {
    try {
      const inputs = { formula: f.formula, molarity: n(f.molarity), volumeMl: n(f.volume) };
      const calculated = stockFromSolid(inputs);
      if (retargetOpen && !actual) return;
      if (audit) Object.assign(inputs, { actualMassG: audit.actual.massG, purityPct, retargetMode: actual.mode });
      const r = { ...calculated, ...(correctedPlannedMassG == null ? {} : { actualMassG: correctedPlannedMassG }),
        ...(audit ? { gravimetricAudit: audit } : {}),
        ...(budget ? { standardUncertaintyG: budget.balance.unc } : {}) };
      setSubmittedErr(null);
      const entry = { kind: 'stockFromSolid', inputs, outputs: r, summary: recordSummary({ kind: 'stockFromSolid', inputs, outputs: r }, t) };
      if (bottleMeta) entry.meta = { ...bottleMeta };
      const instrumentSource = audit && instrumentSourceFor(instrumentId, audit.actual.massG);
      if (instrumentSource) entry.instrumentSource = instrumentSource;
      if (movement?.unit === 'g') saveRecord(entry, movement);
      else saveRecord(entry);
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const balanceTarget=out && purityPct>0 && purityPct<=100 ? out.massG*100/purityPct : null;
  const balance=balanceTarget && <BalanceApproachMeter key={balanceTarget} target={balanceTarget}
    preview={simulation ?? actual?.actualVolumeMl}
    fieldId={instrumentId} actual={Number(f.actualMass)||0} accept={(mass,simulated)=>{
      if (simulated) {
        try {
          const retargeted=retargetFromActualMass({
            formula:f.formula,plannedMolarity:live.res.inputs.molarity,plannedVolumeMl:live.res.inputs.volumeMl,
            actualMassG:mass,purityPct,mode:'lock-concentration',
          });
          setSimulation(retargeted.actualVolumeMl);
        } catch (err) { setSubmittedErr(errorMessage(err,t)); }
        return;
      }
      setSimulation(null);
      setRetargetOpen(true);
      setF(state=>({...state,actualMass:String(mass),retargetMode:'lock-concentration'}));
    }}/>;
  const measured = out && uncOpen && budget ? fmtMeasured(out.massG, budget.balance.unc, { unit: ` ${t('weigh.unit')}` }) : null;
  const retargetValue = actual?.mode === 'lock-concentration' ? actual.actualVolumeMl : actual?.actualMolarity;

  return (
    <Workbench hasOutput={Boolean(out || err || showHydrate)}>
      <WorkbenchForm
        title={t('tabs.weigh')} headerAction={<ApparatusArt tab="weigh" size={36} />}
        presets={['NaCl', 'CuSO4·5H2O'].map((formula) => ({
          label: `${formula} · 0.1 M · 100 mL`,
          apply: () => {
            setSelectedBottleId('');
            setSubmittedErr(null);
            setF((state) => ({ ...state, formula, molarity: '0.1', volume: '100', actualMass: '' }));
          },
        }))}
        actions={
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run} disabled={!M || (retargetOpen && !actual)}>{t('common.saveResult')}</button>
            <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>
            <button type="button" className="lc-btn lc-btn--ghost" aria-expanded={showHydrate} onClick={() => setShowHydrate((v) => !v)}>{t('weigh.hydrateTitle')}</button>
            {out && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setLabelOpen(true)}><Icons.meta aria-hidden="true" /> {t('label.button')}</button>}
            <ProcedureFlow balance={balance} kind="stockFromSolid" inputs={live.res?.inputs} outputs={prepOut} theme={theme} />
          </>
        }
      >
        <div className="lc-form-grid">
          {shelfItems.length > 0 && (
            <FieldControl
              kind="select" id="weigh-shelf-picker" label={t('shelf.label')} value={selectedBottleId} onChange={handlePickBottle} fullWidth
              options={[{ value: '', label: t('shelf.pick') }, ...shelfItems.map((it) => ({ value: it.id, label: `${it.name}${it.formula ? ` (${it.formula})` : ''}${it.purity ? ` · ${it.purity}%` : ''}${it.lot ? ` · ${it.lot}` : ''}` }))]}
            />
          )}
          {shelfItems.length > 0 && <HardwareControl bottles={shelfItems} onChoose={(bottle) => handlePickBottle(bottle.id)} />}
          {selectedBottle && (bottleStatus === 'expired' || bottleStatus === 'expiring') && (
            <div className={`lc-banner lc-banner--warn lc-field--full shelf-expiry-warn is-${bottleStatus}`} role="alert">
              <Icons.warning size={ICON_SIZE.control} aria-hidden="true" />
              <span>{bottleStatus === 'expired' ? t('shelf.expiredWarn', { name: selectedBottle.name }) : t('shelf.expiringWarn', { name: selectedBottle.name, n: Math.max(bottleDays ?? 0, 0) })}</span>
            </div>
          )}
          <FieldControl kind="text" label={t('common.formula')} value={f.formula} onChange={handleFormulaChange} placeholder={t('common.formulaPlaceholder')} hint={M ? `${t('common.molarMass')} ${M.toFixed(3)} g/mol` : t('common.formulaPlaceholder')} error={parsed.error} fullWidth />
          <FieldControl kind="number" label={t('weigh.targetMolarity')} value={f.molarity} onChange={set('molarity')} min="0" />
          <FieldControl kind="number" label={t('weigh.finalVolume')} value={f.volume} onChange={set('volume')} min="0" />
          {out && <FieldControl kind="toggle" fullWidth label={t('weigh.retarget')} value={retargetOpen} onChange={setRetargetOpen} />}
          {out && <Collapse open={retargetOpen} className="lc-field--full lc-retarget-fields"><div className="lc-form-grid">
            <FieldControl kind="number" id={instrumentId} instrumentUnit="g" label={t('weigh.balanceReading')} value={f.actualMass} min="0" error={retarget.error} onChange={set('actualMass')} />
            <FieldControl kind="number" label={t('weigh.purityInput')} value={selectedBottle?.purity || f.purity} min="0" max="100" disabled={Boolean(selectedBottle?.purity)} onChange={set('purity')} />
            <FieldControl kind="segmented" fullWidth label={t('weigh.anchor')} value={f.retargetMode} onChange={set('retargetMode')} options={[
              { value: 'lock-concentration', label: t('weigh.lockConcentration') },
              { value: 'lock-volume', label: t('weigh.lockVolume') },
            ]} />
          </div></Collapse>}
          {out && retargetOpen && <HardwareControl kind="balance" fieldId={instrumentId} />}
          {retargetOpen && balance}
          <div className="lc-field--full"><NormalityDisclosure onApply={set('molarity')} /></div>
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {out ? (
          <ResultCard
            provenance="atomic"
            title={t(actual ? 'weigh.retarget' : 'tabs.weigh')}
            value={actual ? fmtSci(retargetValue, 6) : measured?.value ?? fmtSci(out.massG, 3)}
            raw={retargetValue ?? out.massG}
            unit={actual ? (actual.mode === 'lock-concentration' ? 'mL' : 'mol/L') : t('weigh.unit')}
            recipe={{ kind: 'stockFromSolid', inputs: prepInputs }}
            uncertainty={actual ? undefined : measured?.uncText || undefined}
            uncertaintyDetail={!actual && uncOpen && budget ? `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%` : undefined}
            note={actual ? undefined : t('weigh.note', { volume: out.finalVolumeMl })}
            rows={[
              ...(correctedPlannedMassG !== null && !audit ? [{ label: t('weigh.actualMass', { purity: selectedBottle.purity }), value: fmtSci(correctedPlannedMassG, 4), unit: t('weigh.unit'), raw: correctedPlannedMassG }] : []),
              { label: t('common.molarMass'), value: fmt(out.molarMass, 3), unit: 'g/mol', raw: out.molarMass },
              { label: t('weigh.targetMolarity'), value: fmtSci(prepInputs.molarity,6), unit:'M', raw:prepInputs.molarity },
              { label: t('weigh.amount'), value: fmtSci(actual?.actualMoles ?? out.moles, 4), unit: 'mol', raw: actual?.actualMoles ?? out.moles },
              { label: t('weigh.finalVolume'), value: fmtSci(prepInputs.volumeMl, 6), unit: 'mL', raw: prepInputs.volumeMl },
            ]} locale={locale}
          >
            <ReactionGuard reagents={[f.formula]} massMg={out.massG*1000} volumeMl={prepInputs.volumeMl} onStock={source=>onPrefill?.('chempad',{source})} />
            <LiquidLevel volume={prepInputs.volumeMl} capacity={n(f.flaskMl)} />
            <IsotopeLens formula={f.formula}/>
            {audit && <section className="lc-result-support" aria-label={t('weigh.retarget')}>
              <strong>{t('weigh.retargetResult', { volume: fmtSci(actual.actualVolumeMl, 6), concentration: fmtSci(actual.actualMolarity, 6) })}</strong>
              <div className={'lc-banner' + (actual.deviationSeverity === 'ok' ? '' : ' lc-banner--warn')}>
                <div>{gravimetricAuditLines(audit, locale).map((line) => <div key={line}>{line}</div>)}</div>
              </div>
              {actual.exceedsStandardFlask && <>
                <p className="lc-result-note">{t('weigh.flaskExceeded', { nearest: actual.nearestFlaskMl, delta: fmtSci(actual.volumeDeltaMl, 6) })}</p>
                <button type="button" className="lc-btn lc-btn--sm" onClick={() => set('retargetMode')('lock-volume')}>{t('weigh.lockVolume')}</button>
              </>}
            </section>}
            {(!retargetOpen || audit) && <StockDeduction allowed={canDeduct} bottle={selectedBottle} amount={audit?.actual.massG ?? correctedPlannedMassG ?? out.massG} unit="g" run={run} />}
            {onPrefill && live.res.inputs.molarity > 0 && (
              <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill('dilute', {
                stockConc: prepInputs.molarity, title: prepInputs.formula,
                targetConc: '', targetVolumeMl: '',
              })}>{t('dilute.useWeighedStock')}</button>
            )}
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            <UncertaintyBudget
              open={uncOpen} onToggle={() => setUncOpen((v) => !v)} locale={locale} combinedRelative={budget?.relative ?? NaN}
              sources={budget ? [
                { id: 'balance', label: t('unc.uncBalance'), value: budget.mass.value, standardUnc: budget.balance.unc, unit: t('weigh.unit') },
                { id: 'mm', label: t('common.molarMass'), value: budget.molarMass.molarMass, standardUnc: budget.molarMass.unc, unit: 'g/mol' },
                { id: 'flask', label: t('unc.uncFlask'), value: n(f.volume), standardUnc: budget.flask.unc, unit: 'mL' },
              ] : []}
              controls={
                <div className="lc-form-grid">
                  <FieldControl kind="number" label={t('unc.uncFlaskSize')} value={f.flaskMl} onChange={set('flaskMl')} min="1" />
                  <FieldControl kind="select" label={t('unc.uncGrade')} value={f.flaskGrade} onChange={set('flaskGrade')} options={[{ value: 'A', label: t('unc.uncGradeA') }, { value: 'B', label: t('unc.uncGradeB') }]} />
                  <FieldControl kind="number" label={t('unc.uncTemp')} value={f.tempC} onChange={set('tempC')} />
                  <FieldControl kind="number" label={t('unc.uncReadability')} value={f.readabilityG} onChange={set('readabilityG')} min="0" />
                  <FieldControl kind="number" label={t('unc.uncLinearity')} value={f.linearityG} onChange={set('linearityG')} min="0" fullWidth />
                </div>
              }
            />
          </ResultCard>
        ) : !err && !showHydrate && <div className="lc-empty"><ApparatusArt tab="weigh" size={56} /></div>}
        {showHydrate && (
          <section className="lc-result" aria-label={t('weigh.hydrateTitle')}>
            <header className="lc-result-head">
              <h3 className="lc-result-title">{t('weigh.hydrateTitle')}</h3>
              <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" disabled={!(out?.massG > 0)} onClick={handleUseWeighedMass}>{t('weigh.hydrateUseMain')}</button>
            </header>
            <p className="lc-result-note">{t('weigh.hydrateIntro')}</p>
            <div className="lc-chips" role="group" aria-label={t('weigh.hydratePresets')}>
              {HYDRATE_PRESETS.map((p) => (
                <button key={p.label} type="button" className="lc-chip" aria-pressed={f.hydFormula.trim() === p.formula && Number(f.hydWaters) === p.waters} onClick={() => setF((s) => ({ ...s, hydFormula: p.formula, hydWaters: String(p.waters) }))}>{p.label}</button>
              ))}
            </div>
            <div className="lc-form-grid">
              <FieldControl kind="text" id="weigh-hydrate-formula" label={t('weigh.hydrateAnhydrousFormula')} value={f.hydFormula} onChange={set('hydFormula')} placeholder={t('weigh.hydrateFormulaPlaceholder')} fullWidth />
              <FieldControl kind="number" id="weigh-hydrate-waters" label={t('weigh.hydrateWaters')} value={f.hydWaters} onChange={set('hydWaters')} min="0" step="1" />
              <FieldControl kind="number" id="weigh-hydrate-mass" label={t('weigh.hydrateMassG')} value={f.hydMassG} onChange={set('hydMassG')} min="0" />
            </div>
            {hydrateCalc.error && <div className="lc-banner lc-banner--err msg-err" role="alert">{hydrateCalc.error}</div>}
            {hydrateCalc.result && (
              <div className="lc-result-rows">
                <div className="lc-result-row">
                  <span className="lc-result-row-label">{t('weigh.hydrateWeighLabel')}</span>
                  <span className="lc-result-row-val">
                    {`${fmtSci(hydrateCalc.result.hydrateMassG, 4)} ${t('weigh.unit')} ${hydrateCalc.result.hydrateFormula} `}
                    {`(×${fmt(hydrateCalc.result.factor, 4)})`}
                  </span>
                </div>
                <div className="lc-result-row"><span className="lc-result-row-label">{t('weigh.hydrateReverseLabel')}</span><span className="lc-result-row-val">{`${fmtSci(hydrateCalc.result.anhydrousMassG, 4)} ${t('weigh.unit')} ${hydrateCalc.result.anhydrousFormula}`}</span></div>
              </div>
            )}
          </section>
        )}
      </WorkbenchOutput>
      <BottleLabelModal open={labelOpen} onClose={() => setLabelOpen(false)} initial={labelInitial} />
    </Workbench>
  );
}
