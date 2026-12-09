import { useEffect, useMemo, useRef, useState } from 'react';
import { dilution } from '../../core/aqueous';
import { normalizeActivePipettes, planPipetteTransfer, planAutoSerialDilution } from '../../core/bench';
import { glasswareUncertainty, productUncertainty } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import BottleLabelModal from '../components/BottleLabelModal.jsx';
import { StockDeduction } from '../components/StockControls.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { normalizeInventory, expiryStatus, daysLeft } from '../inventory.mjs';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

import { useLedgerData } from '../state/ledger-data.jsx';
import { NormalityDisclosure } from '../components/PrecisionConversions.jsx';

function diluteBudget({ stockConc, targetConc, targetVolumeMl, pipetteMl, flaskMl, flaskGrade, tempC }) {
  const pipette = glasswareUncertainty({ kind: 'pipette', nominalMl: pipetteMl, grade: flaskGrade, temperatureC: tempC });
  const flask = glasswareUncertainty({ kind: 'flask', nominalMl: flaskMl, grade: flaskGrade, temperatureC: tempC });
  const delivered = (targetConc * targetVolumeMl) / stockConc;
  const combined = productUncertainty([
    { value: stockConc, unc: 0, power: 1 },
    { value: delivered, unc: pipette.unc, power: 1 },
    { value: targetVolumeMl, unc: flask.unc, power: -1 },
  ]);
  return { pipette, flask, delivered: { value: delivered, unc: pipette.unc }, concentration: combined, relative: combined.value === 0 ? 0 : combined.unc / combined.value };
}

const makeInitial = (r) => ({
  stock: r?.stockConc != null ? String(r.stockConc) : '1',
  stockTitle: r?.title ?? '',
  target: r?.targetConc != null ? String(r.targetConc) : '0.1',
  volume: r?.targetVolumeMl != null ? String(r.targetVolumeMl) : '100',
  flaskMl: '100', pipetteMl: '25', flaskGrade: 'A', tempC: '20',
});

export default function DiluteTab({ onRecord, onSave, onPrefill, canDeduct, restored, resetSignal, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => makeInitial(restored));
  const [submittedErr, setSubmittedErr] = useState(null);
  const [uncOpen, setUncOpen] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);
  const [shelfItems] = useLedgerData('inventory', normalizeInventory);
  const [selectedBottleId, setSelectedBottleId] = useState(restored?.inventoryId ?? '');
  const [activePipettes] = useLedgerData('activePipettes', normalizeActivePipettes);
  const mountedRef = useRef(false);
  const set = (k) => (v) => {
    setF((s) => ({ ...s, [k]: v, stockTitle: k === 'stock' ? '' : s.stockTitle }));
    setSubmittedErr(null);
  };

  useEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; return; }
    setF(makeInitial(null));
    setSelectedBottleId('');
    setSubmittedErr(null);
  }, [resetSignal]);

  const live = useMemo(() => {
    if (!String(f.stock).trim() || !String(f.target).trim() || !String(f.volume).trim()) return { res: null, err: null };
    try {
      const inputs = { stockConc: n(f.stock), targetConc: n(f.target), targetVolumeMl: n(f.volume) };
      return { res: { inputs, outputs: dilution(inputs) }, err: null };
    } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f.stock, f.target, f.volume, t]);

  const out = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;
  const selectedBottle = useMemo(() => shelfItems.find((item) => item.id === selectedBottleId) ?? null, [shelfItems, selectedBottleId]);
  const bottleStatus = selectedBottle ? expiryStatus(selectedBottle) : 'none';
  const bottleDays = selectedBottle?.expiry ? daysLeft(selectedBottle.expiry) : null;
  const bottleMeta = useMemo(() => (selectedBottle ? {
    reagentName: selectedBottle.name, reagentLot: selectedBottle.lot,
    reagentLocation: selectedBottle.location, reagentStockConc: selectedBottle.stockConc || undefined,
  } : null), [selectedBottle]);

  const budget = useMemo(() => {
    const spec = { stockConc: n(f.stock), targetConc: n(f.target), targetVolumeMl: n(f.volume), pipetteMl: n(f.pipetteMl), flaskMl: n(f.flaskMl), flaskGrade: f.flaskGrade, tempC: n(f.tempC) };
    if (!(spec.stockConc > 0) || !(spec.targetConc >= 0) || !(spec.targetVolumeMl > 0) || !(spec.pipetteMl > 0) || !(spec.flaskMl > 0)) return null;
    try { return diluteBudget(spec); } catch { return null; }
  }, [f]);

  const worked = useMemo(() => {
    if (!out) return [];
    const c1 = n(f.stock), c2 = n(f.target), v2 = n(f.volume);
    return [
      { term: t('dilute.fold'), value: t('common.worked_Dilution') },
      { term: 'V₁', value: t('common.worked_DilutionStep', { c2: fmtSci(c2, 4), v2: fmt(v2, 4), c1: fmtSci(c1, 4), v1: fmt(out.stockVolumeMl, 4) }) },
      { term: t('dilute.diluentVolume'), value: t('common.worked_DiluentStep', { v2: fmt(v2, 4), v1: fmt(out.stockVolumeMl, 4), diluent: fmt(out.diluentVolumeMl, 4) }) },
      ...(out.foldDilution ? [{ term: t('dilute.fold'), value: t('common.worked_FoldStep', { c1: fmtSci(c1, 4), c2: fmtSci(c2, 4), fold: fmt(out.foldDilution, 4) }) }] : []),
    ];
  }, [out, f.stock, f.target, f.volume, t]);

  const pipettePlan = useMemo(() => (out && out.stockVolumeMl > 0 ? planPipetteTransfer(out.stockVolumeMl * 1000, activePipettes) : null), [out, activePipettes]);
  const serialPlan = useMemo(() => {
    if (!out) return null;
    const c1 = n(f.stock), c2 = n(f.target), v2 = n(f.volume);
    if (!(c1 > 0) || !(c2 > 0) || !(v2 > 0) || c1 <= c2) return null;
    try { return planAutoSerialDilution({ stockConc: c1, targetConc: c2, finalVolumeMl: v2, activeIds: activePipettes }); } catch { return null; }
  }, [out, f.stock, f.target, f.volume, activePipettes]);

  const labelInitial = useMemo(() => (out ? {
    title: selectedBottle?.name || f.stockTitle || t('dilute.labelDefaultTitle'),
    concentration: `${fmtSci(n(f.target), 4)} mol/L · ${fmt(n(f.volume), 1)} mL`,
    summary: `${fmt(out.stockVolumeMl, 3)} mL ${t('dilute.labelStockShort')} + ${fmt(out.diluentVolumeMl, 3)} mL ${t('dilute.labelDiluentShort')}`,
    lot: selectedBottle?.lot ?? '', location: selectedBottle?.location ?? '', storage: 'RT',
    bottleId: selectedBottle?.id, expiry: selectedBottle?.expiry,
  } : null), [out, selectedBottle, f.stockTitle, f.target, f.volume, t]);

  function handlePickBottle(id) {
    setSelectedBottleId(id);
    const bottle = shelfItems.find((item) => item.id === id);
    if (bottle?.stockConc) set('stock')(String(bottle.stockConc));
  }

  function handleStockChange(next) {
    set('stock')(next);
    if (selectedBottle?.stockConc && next.trim() !== String(selectedBottle.stockConc).trim()) setSelectedBottleId('');
  }

  function run(movement) {
    try {
      const inputs = { stockConc: n(f.stock), targetConc: n(f.target), targetVolumeMl: n(f.volume) };
      const calculated = dilution(inputs);
      const r = { ...calculated, ...(budget ? { standardUncertaintyMl: budget.delivered.unc } : {}) };
      setSubmittedErr(null);
      const entry = { kind: 'dilution', inputs, outputs: r, summary: recordSummary({ kind: 'dilution', inputs, outputs: r }, t) };
      if (bottleMeta) entry.meta = { ...bottleMeta };
      if (movement?.unit === 'mL') saveRecord(entry, movement);
      else saveRecord(entry);
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const measured = out && uncOpen && budget ? fmtMeasured(out.stockVolumeMl, budget.pipette.unc, { unit: ' mL' }) : null;

  return (
    <Workbench hasOutput={Boolean(out || err)}>
      <WorkbenchForm
        title={t('tabs.dilute')} headerAction={<ApparatusArt tab="dilute" size={36} />}
        actions={
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>
            <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>
            {out && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setLabelOpen(true)}><Icons.meta aria-hidden="true" /> {t('label.button')}</button>}
            <ProcedureFlow kind="dilution" inputs={{ stockConc: n(f.stock), targetConc: n(f.target), targetVolumeMl: n(f.volume) }} outputs={out} theme={theme} />
          </>
        }
      >
        <div className="lc-form-grid">
          {shelfItems.length > 0 && (
            <FieldControl
              kind="select" id="dilute-shelf-picker" label={t('shelf.label')} value={selectedBottleId} onChange={handlePickBottle} fullWidth
              options={[{ value: '', label: t('shelf.pick') }, ...shelfItems.map((it) => ({ value: it.id, label: `${it.name}${it.stockConc ? ` (${it.stockConc} M)` : ''}${it.lot ? ` · ${it.lot}` : ''}` }))]}
            />
          )}
          {selectedBottle && (bottleStatus === 'expired' || bottleStatus === 'expiring') && (
            <div className={`lc-banner lc-banner--warn lc-field--full shelf-expiry-warn is-${bottleStatus}`} role="alert">
              <Icons.warning size={ICON_SIZE.control} aria-hidden="true" />
              <span>{bottleStatus === 'expired' ? t('shelf.expiredWarn', { name: selectedBottle.name }) : t('shelf.expiringWarn', { name: selectedBottle.name, n: Math.max(bottleDays ?? 0, 0) })}</span>
            </div>
          )}
          <FieldControl kind="number" label={t('dilute.stockConc')} value={f.stock} onChange={handleStockChange} min="0" />
          <FieldControl kind="number" label={t('dilute.targetConc')} value={f.target} onChange={set('target')} min="0" />
          <div className="lc-field--full"><NormalityDisclosure onApply={set('target')} /></div>
          <FieldControl kind="number" label={t('dilute.targetVolume')} value={f.volume} onChange={set('volume')} min="0" fullWidth />
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {out ? (
          <ResultCard
            provenance="dilution"
            title={t('dilute.stockVolume')} value={fmt(out.stockVolumeMl, 3)} raw={out.stockVolumeMl} unit={t('dilute.unit')}
            recipe={{ kind: 'dilution', inputs: live.res.inputs }}
            uncertainty={measured?.uncText || undefined}
            uncertaintyDetail={uncOpen && budget ? `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%` : undefined}
            note={t('dilute.note', { diluent: fmt(out.diluentVolumeMl, 3), volume: fmt(n(f.volume), 1) })}
            rows={[
              { label: t('dilute.stockVolume'), value: fmt(out.stockVolumeMl, 3), unit: 'mL', raw: out.stockVolumeMl },
              { label: t('dilute.diluentVolume'), value: fmt(out.diluentVolumeMl, 3), unit: 'mL', raw: out.diluentVolumeMl },
              { label: t('dilute.fold'), value: out.foldDilution ? `${fmt(out.foldDilution, 2)}×` : '—', raw: out.foldDilution ?? undefined },
            ]}
            onSave={run} locale={locale}
          >
            <StockDeduction allowed={canDeduct} bottle={selectedBottle} amount={out.stockVolumeMl} unit="mL" run={run} />
            {onPrefill && live.res.inputs.targetConc > 0 && (
              <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onPrefill('series', {
                stockConc: live.res.inputs.targetConc, showPlate: true, title: labelInitial.title,
              })}>{t('dilute.usePlateStock')}</button>
            )}
            {pipettePlan && (
              <div className={`pipette-card is-${pipettePlan.status}`}>
                <div className="pipette-card-head">
                  <span className="pipette-card-title"><Icons.dilute size={ICON_SIZE.inline} aria-hidden="true" /> {t('pipette.title')} · <strong>{pipettePlan.pipette.label}</strong></span>
                  <span className={`pipette-badge is-${pipettePlan.status}`}>{pipettePlan.status !== 'ok' && <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />}{t(`pipette.status_${pipettePlan.status}`)}</span>
                </div>
                <div className="pipette-card-metrics">
                  <div><span>{t('pipette.dialed')}</span><strong>{pipettePlan.dialedUl.toFixed(pipettePlan.stepUl < 0.1 ? 2 : 1)} µL{pipettePlan.status === 'multi_dispense' && pipettePlan.perSplitUl != null ? ` (${t('pipette.splits', { n: pipettePlan.splits, perSplit: pipettePlan.perSplitUl.toFixed(pipettePlan.stepUl < 0.1 ? 2 : 1) })})` : ''}</strong></div>
                  <div><span>{t('pipette.roundingErr')}</span><strong>{pipettePlan.roundingErrPct >= 0 ? '+' : ''}{fmt(pipettePlan.roundingErrPct, 2)}%</strong></div>
                  <div><span>{t('pipette.uncertainty')}</span><strong>±{fmtSci(pipettePlan.combinedUncUl, 3)} µL</strong></div>
                </div>
              </div>
            )}
            {serialPlan?.needed && (
              <div className="serial-plan">
                <div className="serial-plan-head">
                  <strong>{t('dilute.serialTitle')}</strong>
                  <span className="serial-plan-summary">
                    {t('dilute.serialSummary', {
                      stages: serialPlan.stageCount,
                      fold: fmtSci(serialPlan.totalDf, 3),
                      conc: fmtSci(serialPlan.actualTargetConc, 4),
                      err: `${serialPlan.totalErrPct >= 0 ? '+' : ''}${fmt(serialPlan.totalErrPct, 2)}`,
                    })}
                  </span>
                </div>
                <table className="series-table serial-plan-table">
                  <thead><tr><th>{t('dilute.colStage')}</th><th>{t('dilute.colTransfer')}</th><th>{t('dilute.colPipette')}</th><th>{t('dilute.colDiluent')}</th><th>{t('dilute.colConc')}</th></tr></thead>
                  <tbody>
                    {serialPlan.stages.map((st, idx) => {
                      const pip = st.pipette, dec = pip && pip.stepUl < 0.1 ? 2 : 1;
                      return (
                        <tr key={st.label}>
                          <th scope="row">{idx === serialPlan.stages.length - 1 ? t('dilute.stageFinal') : t('dilute.stageInt', { n: idx + 1 })}</th>
                          <td className="mono">{st.transferUl.toFixed(dec)} µL</td>
                          <td>{pip ? <span className={`pipette-badge is-${pip.status}`}>{pip.status !== 'ok' && <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />}{pip.pipette.label}</span> : '—'}</td>
                          <td className="mono">{fmt(st.diluentUl, 1)} µL</td>
                          <td className="mono">{fmtSci(st.targetConc, 4)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            <UncertaintyBudget
              open={uncOpen} onToggle={() => setUncOpen((v) => !v)} locale={locale} combinedRelative={budget?.relative ?? NaN}
              sources={budget ? [
                { id: 'pipette', label: t('unc.uncPipette'), value: budget.delivered.value, standardUnc: budget.pipette.unc, unit: 'mL' },
                { id: 'flask', label: t('unc.uncFlask'), value: n(f.volume), standardUnc: budget.flask.unc, unit: 'mL' },
              ] : []}
              controls={
                <div className="lc-form-grid">
                  <FieldControl kind="number" label={t('unc.uncPipetteSize')} value={f.pipetteMl} onChange={set('pipetteMl')} min="0.1" />
                  <FieldControl kind="number" label={t('unc.uncFlaskSize')} value={f.flaskMl} onChange={set('flaskMl')} min="1" />
                  <FieldControl kind="select" label={t('unc.uncGrade')} value={f.flaskGrade} onChange={set('flaskGrade')} options={[{ value: 'A', label: t('unc.uncGradeA') }, { value: 'B', label: t('unc.uncGradeB') }]} />
                  <FieldControl kind="number" label={t('unc.uncTemp')} value={f.tempC} onChange={set('tempC')} />
                </div>
              }
            />
          </ResultCard>
        ) : !err && <div className="lc-empty"><ApparatusArt tab="dilute" size={56} /></div>}
      </WorkbenchOutput>
      <BottleLabelModal open={labelOpen} onClose={() => setLabelOpen(false)} initial={labelInitial} />
    </Workbench>
  );
}
