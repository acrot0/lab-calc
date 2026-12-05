import React, { useState, useEffect, useMemo, useRef } from 'react';
import { dilution } from '../../calc/solution.mjs';
import { NumField, Result, Err } from '../components/Fields.jsx';
import { UncertaintyPanel } from '../components/UncertaintyPanel.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { productUncertainty } from '../../calc/uncertainty.mjs';
import { glasswareUncertainty } from '../../calc/instruments.mjs';
import Card from '../components/Card.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import BottleLabelModal from '../components/BottleLabelModal.jsx';
import TabEmpty from '../components/TabEmpty.jsx';
import { ArtFlask } from '../components/Illustrations.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { loadInventory, expiryStatus, daysLeft } from '../inventory.mjs';
import { loadActivePipettes, planPipetteTransfer, planAutoSerialDilution } from '../../calc/pipette.mjs';

/**
 * The uncertainty budget for a dilution.
 *
 *   C₂ = C₁ × V₁ / V₂
 *
 * Three measured volumes and a concentration, and the answer to "how well do I
 * know this dilution" is dominated by whichever is relatively worst — which is
 * almost always the pipette, because a 25 mL pipette is ±0.03 mL (0.12%) where
 * the stock concentration is whatever the person who made it achieved.
 *
 * That last term is the one this cannot know: the stock's own uncertainty is
 * not a property of any instrument on this bench, it is a property of how the
 * stock was made. It is left out, and the panel says so rather than reporting a
 * dilution as better-determined than the solution it came from.
 */
function diluteBudget({ stockConc, targetConc, targetVolumeMl, pipetteMl, flaskMl, flaskGrade, tempC }) {
  const pipette = glasswareUncertainty({
    kind: 'pipette', nominalMl: pipetteMl, grade: flaskGrade, temperatureC: tempC,
  });
  const flask = glasswareUncertainty({
    kind: 'flask', nominalMl: flaskMl, grade: flaskGrade, temperatureC: tempC,
  });
  // The stock volume is delivered by the pipette and the final volume is made
  // up in the flask, so the two instruments enter as a quotient.
  const delivered = (targetConc * targetVolumeMl) / stockConc;
  const combined = productUncertainty([
    { value: stockConc, unc: 0, power: 1 },
    { value: delivered, unc: pipette.unc, power: 1 },
    { value: targetVolumeMl, unc: flask.unc, power: -1 },
  ]);
  return {
    pipette,
    flask,
    delivered: { value: delivered, unc: pipette.unc },
    concentration: combined,
    relative: combined.value === 0 ? 0 : combined.unc / combined.value,
  };
}

export default function DiluteTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [stock, setStock] = useState(restored?.stockConc != null ? String(restored.stockConc) : '1');
  const [target, setTarget] = useState(restored?.targetConc != null ? String(restored.targetConc) : '0.1');
  const [volume, setVolume] = useState(restored?.targetVolumeMl != null ? String(restored.targetVolumeMl) : '100');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const [uncOpen, setUncOpen] = useState(false);
  const [flaskMl, setFlaskMl] = useState('100');
  const [pipetteMl, setPipetteMl] = useState('25');
  const [flaskGrade, setFlaskGrade] = useState('A');
  const [tempC, setTempC] = useState('20');
  const [shelfItems, setShelfItems] = useState(() => loadInventory(
    typeof localStorage !== 'undefined' ? localStorage : null,
  ));
  const [selectedBottleId, setSelectedBottleId] = useState('');
  const [labelOpen, setLabelOpen] = useState(false);
  const [activePipettes, setActivePipettes] = useState(() => loadActivePipettes());

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!String(stock).trim() || !String(target).trim() || !String(volume).trim()) return null;
    const inputs = { stockConc: n(stock), targetConc: n(target), targetVolumeMl: n(volume) };
    return { inputs, outputs: dilution(inputs) };
  }, [stock, target, volume]);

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

  // The derivation behind the result: C1V1 = C2V2, then the diluent as the
  // difference, then the factor — the order someone would do it by hand.
  const worked = useMemo(() => {
    if (!out) return null;
    const c1 = n(stock);
    const c2 = n(target);
    const v2 = n(volume);
    return [
      { term: t('dilute.fold'), value: t('common.worked_Dilution') },
      {
        term: '',
        value: t('common.worked_DilutionStep', {
          c2: fmtSci(c2, 4), v2: fmt(v2, 4), c1: fmtSci(c1, 4), v1: fmt(out.stockVolumeMl, 4),
        }),
      },
      {
        term: t('dilute.diluentVolume'),
        value: t('common.worked_DiluentStep', {
          v2: fmt(v2, 4), v1: fmt(out.stockVolumeMl, 4), diluent: fmt(out.diluentVolumeMl, 4),
        }),
      },
      ...(out.foldDilution
        ? [{
          term: t('dilute.fold'),
          value: t('common.worked_FoldStep', {
            c1: fmtSci(c1, 4), c2: fmtSci(c2, 4), fold: fmt(out.foldDilution, 4),
          }),
        }]
        : []),
    ];
  }, [out, stock, target, volume, t]);

  /*
   * Recomputed from the inputs rather than stored, so the budget cannot go
   * stale against the result above it.
   */
  const budget = useMemo(() => {
    const spec = {
      stockConc: n(stock),
      targetConc: n(target),
      targetVolumeMl: n(volume),
      pipetteMl: n(pipetteMl),
      flaskMl: n(flaskMl),
      flaskGrade,
      tempC: n(tempC),
    };
    if (!Number.isFinite(spec.stockConc) || !(spec.stockConc > 0)) return null;
    if (!(spec.targetConc >= 0) || !(spec.targetVolumeMl > 0)) return null;
    if (!(spec.pipetteMl > 0) || !(spec.flaskMl > 0)) return null;
    try {
      return diluteBudget(spec);
    } catch {
      // An instrument size the standard does not cover. The dilution itself is
      // unaffected, so the panel states what is missing rather than showing a
      // zero as if it were a measurement.
      return null;
    }
  }, [stock, target, volume, pipetteMl, flaskMl, flaskGrade, tempC]);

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

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncPipettes = () => setActivePipettes(loadActivePipettes());
    syncPipettes();
    window.addEventListener('lab-calc:pipettes-change', syncPipettes);
    window.addEventListener('storage', syncPipettes);
    return () => {
      window.removeEventListener('lab-calc:pipettes-change', syncPipettes);
      window.removeEventListener('storage', syncPipettes);
    };
  }, []);

  const selectedBottle = useMemo(
    () => shelfItems.find((item) => item.id === selectedBottleId) ?? null,
    [shelfItems, selectedBottleId],
  );
  const bottleStatus = selectedBottle ? expiryStatus(selectedBottle) : 'none';
  const bottleDays = selectedBottle?.expiry ? daysLeft(selectedBottle.expiry) : null;

  const bottleMeta = useMemo(() => (selectedBottle ? {
    reagentName: selectedBottle.name,
    reagentLot: selectedBottle.lot,
    reagentLocation: selectedBottle.location,
    reagentStockConc: selectedBottle.stockConc || undefined,
  } : null), [selectedBottle]);

  function handlePickBottle(e) {
    const id = e.target.value;
    setSelectedBottleId(id);
    const bottle = shelfItems.find((item) => item.id === id);
    if (bottle?.stockConc) {
      setStock(String(bottle.stockConc));
    }
  }

  function handleStockChange(next) {
    setStock(next);
    if (selectedBottle?.stockConc && next.trim() !== String(selectedBottle.stockConc).trim()) {
      setSelectedBottleId('');
    }
  }

  const pipettePlan = useMemo(() => {
    if (!out || !(out.stockVolumeMl > 0)) return null;
    return planPipetteTransfer(out.stockVolumeMl * 1000, activePipettes);
  }, [out, activePipettes]);

  const serialPlan = useMemo(() => {
    if (!out) return null;
    const c1M = n(stock);
    const c2M = n(target);
    const v2Ml = n(volume);
    if (!(c1M > 0) || !(c2M > 0) || !(v2Ml > 0) || c1M <= c2M) return null;
    try {
      return planAutoSerialDilution({
        stockConc: c1M,
        targetConc: c2M,
        finalVolumeMl: v2Ml,
        activeIds: activePipettes,
      });
    } catch {
      return null;
    }
  }, [out, stock, target, volume, activePipettes]);

  const labelInitial = useMemo(() => {
    if (!out) return null;
    return {
      title: selectedBottle?.name || t('dilute.labelDefaultTitle'),
      concentration: `${fmtSci(n(target), 4)} mol/L · ${fmt(n(volume), 1)} mL`,
      summary: `${fmt(out.stockVolumeMl, 3)} mL ${t('dilute.labelStockShort')} + ${fmt(out.diluentVolumeMl, 3)} mL ${t('dilute.labelDiluentShort')}`,
      lot: selectedBottle?.lot ?? '',
      location: selectedBottle?.location ?? '',
      storage: 'RT',
    };
  }, [out, selectedBottle, target, volume, t]);

  useEffect(() => { setSubmittedErr(null); }, [stock, target, volume]);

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
      kind: 'dilution',
      inputs: liveResult.inputs,
      outputs: liveResult.outputs,
      summary: recordSummary({ kind: 'dilution', inputs: liveResult.inputs, outputs: liveResult.outputs }, t),
    };
    if (bottleMeta) entry.meta = { ...(entry.meta || {}), ...bottleMeta };
    onRecord(entry);
  }, [autoSave, liveResult, onRecord, t, selectedBottle, bottleMeta]);

  function run() {
    try {
      const inputs = { stockConc: n(stock), targetConc: n(target), targetVolumeMl: n(volume) };
      const r = dilution(inputs);
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify({ inputs, bottleId: selectedBottle?.id ?? '' });
      const entry = {
        kind: 'dilution', inputs, outputs: r,
        summary: recordSummary({ kind: 'dilution', inputs, outputs: r }, t),
      };
      if (bottleMeta) entry.meta = { ...(entry.meta || {}), ...bottleMeta };
      onRecord(entry);
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  return (
    <Card>
      {shelfItems.length > 0 && (
        <div className="shelf-picker-row">
          <label className="sr-only" htmlFor="dilute-shelf-picker">{t('shelf.label')}</label>
          <select
            id="dilute-shelf-picker"
            className="shelf-picker"
            value={selectedBottleId}
            onChange={handlePickBottle}
            aria-label={t('shelf.pick')}
          >
            <option value="">{t('shelf.pick')}</option>
            {shelfItems.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.stockConc ? ` (${item.stockConc} M)` : ''}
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
      <div className="row">
        <NumField label={t('dilute.stockConc')} value={stock} onChange={handleStockChange} min="0" />
        <NumField label={t('dilute.targetConc')} value={target} onChange={setTarget} min="0" />
      </div>
      <NumField label={t('dilute.targetVolume')} value={volume} onChange={setVolume} min="0" />
      <div className="row row-actions">
        <button className="primary" onClick={run}>{t('common.calc')}</button>
        <ProcedureFlow
          kind="dilution"
          inputs={{ stockConc: n(stock), targetConc: n(target), targetVolumeMl: n(volume) }}
          outputs={out}
          theme={theme}
        />
      </div>
      {err && <Err>{err}</Err>}
      {/* 414px of card was empty here before a calculation. The flask is the
          instrument this tab is about: take stock, make it up to the mark. */}
      {!out && <TabEmpty art={<ArtFlask />} hint={t('empty.dilute')} />}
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
        value={out ? fmt(out.stockVolumeMl, 3) : null}
        unit={t('dilute.unit')}
        note={out ? t('dilute.note', { diluent: fmt(out.diluentVolumeMl, 3), volume: fmt(n(volume), 1) }) : null}
        rows={out ? [
          [t('dilute.stockVolume'), `${fmt(out.stockVolumeMl, 3)} mL`],
          [t('dilute.diluentVolume'), `${fmt(out.diluentVolumeMl, 3)} mL`],
          [t('dilute.fold'), out.foldDilution ? `${fmt(out.foldDilution, 2)}×` : '—'],
        ] : null}
        unc={out && uncOpen && budget ? {
          ...fmtMeasured(out.stockVolumeMl, budget.pipette.unc, { unit: ' mL' }),
          detail: `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%`,
        } : null}
        worked={worked}
        workedLabel={t('common.worked')}
      />

      {pipettePlan && (
        <div className={`pipette-card is-${pipettePlan.status}`}>
          <div className="pipette-card-head">
            <span className="pipette-card-title">
              <Icons.dilute size={ICON_SIZE.inline} aria-hidden="true" />
              {t('pipette.title')} · <strong>{pipettePlan.pipette.label}</strong>
            </span>
            <span className={`pipette-badge is-${pipettePlan.status}`}>
              {pipettePlan.status !== 'ok' && (
                <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />
              )}
              {t(`pipette.status_${pipettePlan.status}`)}
            </span>
          </div>
          <div className="pipette-card-metrics">
            <div>
              <span>{t('pipette.dialed')}</span>
              <strong>
                {pipettePlan.dialedUl.toFixed(pipettePlan.stepUl < 0.1 ? 2 : 1)} µL
                {pipettePlan.status === 'multi_dispense' && pipettePlan.perSplitUl != null
                  ? ` (${t('pipette.splits', { n: pipettePlan.splits, perSplit: pipettePlan.perSplitUl.toFixed(pipettePlan.stepUl < 0.1 ? 2 : 1) })})`
                  : ''}
              </strong>
            </div>
            <div>
              <span>{t('pipette.roundingErr')}</span>
              <strong>{pipettePlan.roundingErrPct >= 0 ? '+' : ''}{fmt(pipettePlan.roundingErrPct, 2)}%</strong>
            </div>
            <div>
              <span>{t('pipette.uncertainty')}</span>
              <strong>±{fmtSci(pipettePlan.combinedUncUl, 3)} µL</strong>
            </div>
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
            <thead>
              <tr>
                <th scope="col">{t('dilute.colStage')}</th>
                <th scope="col">{t('dilute.colTransfer')}</th>
                <th scope="col">{t('dilute.colPipette')}</th>
                <th scope="col">{t('dilute.colDiluent')}</th>
                <th scope="col">{t('dilute.colConc')}</th>
              </tr>
            </thead>
            <tbody>
              {serialPlan.stages.map((st, idx) => {
                const isLast = idx === serialPlan.stages.length - 1;
                const stageLabel = isLast ? t('dilute.stageFinal') : t('dilute.stageInt', { n: idx + 1 });
                const pip = st.pipette;
                const decimals = pip && pip.stepUl < 0.1 ? 2 : 1;
                return (
                  <tr key={st.label}>
                    <th scope="row">{stageLabel}</th>
                    <td>{st.transferUl.toFixed(decimals)} µL</td>
                    <td>
                      {pip ? (
                        <span className={`pipette-badge is-${pip.status}`} title={t(`pipette.status_${pip.status}`)}>
                          {pip.status !== 'ok' && <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />}
                          {pip.pipette.label}
                        </span>
                      ) : '—'}
                    </td>
                    <td>{fmt(st.diluentUl, 1)} µL</td>
                    <td>{fmtSci(st.targetConc, 4)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <UncertaintyPanel
        open={uncOpen}
        onToggle={() => setUncOpen((v) => !v)}
        budget={budget}
        balance={false}
        state={{ flaskMl, setFlaskMl, flaskGrade, setFlaskGrade, tempC, setTempC,
          pipetteMl, setPipetteMl }}
      />
      <BottleLabelModal
        open={labelOpen}
        onClose={() => setLabelOpen(false)}
        initial={labelInitial}
      />
    </Card>
  );
}
