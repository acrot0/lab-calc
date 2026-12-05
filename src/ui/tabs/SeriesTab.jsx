import React, { useState, useEffect, useMemo, useRef } from 'react';
import { dilutionSeries, plateDilutionMap, plateMapToCsv } from '../../calc/buffer.mjs';
import { NumField, Err, Worked } from '../components/Fields.jsx';
import DilutionDiagram from '../components/diagrams/DilutionDiagram.jsx';
import PlateMap from '../components/PlateMap.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { saveFile } from '../save-file.mjs';
import Card from '../components/Card.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import TabEmpty from '../components/TabEmpty.jsx';
import { ArtTubes } from '../components/Illustrations.jsx';
import { Icons } from '../icons.jsx';
import { planPipetteTransfer, loadActivePipettes } from '../../calc/pipette.mjs';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

export default function SeriesTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [stock, setStock] = useState(restored?.stockConc != null ? String(restored.stockConc) : '1000');
  const [factor, setFactor] = useState(restored?.factor != null ? String(restored.factor) : '10');
  const [steps, setSteps] = useState(restored?.steps != null ? String(restored.steps) : '5');
  const [vol, setVol] = useState(restored?.stepVolumeMl != null ? String(restored.stepVolumeMl) : '100');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const [activePipettes, setActivePipettes] = useState(() => loadActivePipettes());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const [showDiagram, setShowDiagram] = useState(false);
  const [showPlate, setShowPlate] = useState(false);
  const [replicates, setReplicates] = useState('3');
  const [blankWells, setBlankWells] = useState('1');
  const [wellVolUl, setWellVolUl] = useState('100');
  const [overagePct, setOveragePct] = useState('10');
  const [direction, setDirection] = useState('across');

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!String(stock).trim() || !String(factor).trim() || !String(steps).trim() || !String(vol).trim()) return null;
    const inputs = { stockConc: n(stock), factor: n(factor), steps: n(steps), stepVolumeMl: n(vol) };
    return { inputs, outputs: dilutionSeries(inputs) };
  }, [stock, factor, steps, vol]);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError ? errorMessage(liveError, t) : null);

  const plateState = useMemo(() => {
    if (!showPlate || !out) return { plate: null, error: null };
    try {
      const plate = plateDilutionMap({
        stockConc: n(stock),
        factor: n(factor),
        steps: n(steps),
        wellVolumeUl: n(wellVolUl),
        replicates: n(replicates),
        blankWells: n(blankWells),
        direction,
        overagePct: n(overagePct),
        activePipettes,
      });
      return { plate, error: null };
    } catch (e) {
      return { plate: null, error: errorMessage(e, t) };
    }
  }, [
    showPlate,
    out,
    stock,
    factor,
    steps,
    wellVolUl,
    replicates,
    blankWells,
    direction,
    overagePct,
    activePipettes,
    t,
  ]);

  function handleExportPlateCsv() {
    if (!plateState.plate) return;
    const blob = new Blob([plateMapToCsv(plateState.plate)], { type: 'text/csv;charset=utf-8' });
    saveFile(blob, 'plate-map-96.csv', 'text/csv;charset=utf-8');
  }

  /*
   * The series, shown as the recurrence it is.
   *
   * A table of tubes answers "what do I pipette", but not "why is tube 5 that
   * number" — the answer is that each tube divides the previous one by the
   * factor, and the last tube is the stock divided by factor^steps. Both are
   * written out here so the pattern is visible rather than inferred.
   */
  const worked = useMemo(() => {
    if (!out || out.length === 0) return null;
    const f = n(factor);
    const first = out[0];
    const last = out[out.length - 1];
    return [
      { term: t('common.worked_SeriesFold'), value: '' },
      {
        term: t('series.colTube') + ' 1',
        value: t('common.worked_SeriesStep', {
          stock: fmtSci(n(stock), 4),
          factor: fmtSci(f, 4),
          c1: fmtSci(first.conc, 4),
          take: fmt(first.stockVolumeMl, 3),
          diluent: fmt(first.diluentVolumeMl, 3),
        }),
      },
      {
        term: t('series.colTube') + ' ' + last.step,
        value: t('common.worked_SeriesLast', {
          step: last.step,
          stock: fmtSci(n(stock), 4),
          factor: fmtSci(f, 4),
          conc: fmtSci(last.conc, 4),
        }),
      },
      {
        term: 'Σ',
        value: t('common.worked_SeriesTotal', {
          factor: fmtSci(f, 4),
          step: last.step,
          fold: fmtSci(Math.pow(f, last.step), 4),
        }),
      },
    ];
  }, [out, stock, factor, t]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncAutoSave = () => setAutoSave(loadAutoSave());
    const onStorage = (e) => {
      if (!e.key || e.key === AUTO_SAVE_KEY) syncAutoSave();
      if (!e.key || e.key === 'lab-calc:pipettes') setActivePipettes(loadActivePipettes());
    };
    const syncPipettes = (e) => {
      setActivePipettes(Array.isArray(e?.detail) ? e.detail : loadActivePipettes());
    };
    window.addEventListener('lab-calc:autosave-change', syncAutoSave);
    window.addEventListener('lab-calc:pipettes-change', syncPipettes);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('lab-calc:autosave-change', syncAutoSave);
      window.removeEventListener('lab-calc:pipettes-change', syncPipettes);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => { setSubmittedErr(null); }, [stock, factor, steps, vol]);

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
      kind: 'dilutionSeries',
      inputs: liveResult.inputs,
      outputs: { series: liveResult.outputs },
      summary: recordSummary({ kind: 'dilutionSeries', inputs: liveResult.inputs, outputs: { series: liveResult.outputs } }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  function run() {
    try {
      const inputs = { stockConc: n(stock), factor: n(factor), steps: n(steps), stepVolumeMl: n(vol) };
      const r = dilutionSeries(inputs);
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify(inputs);
      onRecord({
        kind: 'dilutionSeries', inputs, outputs: { series: r },
        summary: recordSummary({ kind: 'dilutionSeries', inputs, outputs: { series: r } }, t),
      });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  return (
    <Card>
      <div className="row">
        <NumField label={t('series.stockConc')} value={stock} onChange={setStock} min="0" />
        <NumField label={t('series.factor')} value={factor} onChange={setFactor} min="1" hint={t('series.factorHint')} />
      </div>
      <div className="row">
        <NumField label={t('series.steps')} value={steps} onChange={setSteps} min="1" step="1" />
        <NumField label={t('series.stepVolume')} value={vol} onChange={setVol} min="0" />
      </div>
      <div className="row row-actions">
        <button className="primary" onClick={run}>{t('common.calc')}</button>
        <button className="link-btn" onClick={() => setShowDiagram((v) => !v)}>
          {showDiagram ? t('diagram.hide') : t('diagram.show')}
        </button>
        <button
          type="button"
          className="link-btn"
          aria-expanded={showPlate}
          onClick={() => setShowPlate((v) => !v)}
        >
          {showPlate ? t('series.hidePlate') : t('series.showPlate')}
        </button>
        {/* The bench steps, drawn. Separate from the recurrence diagram above:
            that one says why each tube is a tenth of the last, this one says
            what to pipette, in what order. */}
        <ProcedureFlow
          kind="dilutionSeries"
          inputs={{ stockConc: n(stock), factor: n(factor), steps: n(steps), stepVolumeMl: n(vol) }}
          outputs={out ? { series: out } : null}
          theme={theme}
        />
      </div>
      {/* Driven by the fields above rather than by the result, so the shape can
          be explored before committing to a calculation. */}
      {showDiagram && (
        <DilutionDiagram factor={n(factor)} steps={n(steps)} theme={theme} />
      )}
      {err && <Err>{err}</Err>}
      {/* 440px — the largest gap of any tab. The row of tubes is what makes a
          serial dilution different from the dilution tab next door: the number
          of steps is the point, and the colour steps down while the level does
          not. */}
      {!out && <TabEmpty art={<ArtTubes />} hint={t('empty.series')} />}
      {out && (
        <div className="result">
          {/* The note carries inline markup, so it is rendered as HTML rather
              than as a translated string with an <em> baked into it. */}
          <div className="result-note">
            {t('series.note').split(/<\/?em>/).map((part, i) => (i === 1 ? <em key={i}>{part}</em> : part))}
          </div>
          <table className="series-table">
            <thead>
              <tr>
                <th scope="col">{t('series.colTube')}</th>
                <th scope="col">{t('series.colConc')}</th>
                <th scope="col">{t('series.colSource')}</th>
                <th scope="col">{t('series.colTake')}</th>
                <th scope="col">{t('series.colDiluent')}</th>
                <th scope="col">{t('series.colPipette')}</th>
              </tr>
            </thead>
            <tbody>
              {out.map((s) => {
                const pip = planPipetteTransfer(s.stockVolumeMl * 1000, activePipettes);
                const decimals = pip && pip.stepUl < 0.1 ? 2 : 1;
                return (
                  <tr key={s.step}>
                    <th scope="row">{s.step}</th>
                    {/* A 1:100 series reaches 1e-16 by tube 8, and fmt would
                        render that as 0 — a row claiming no solute at all. */}
                    <td>{fmtSci(s.conc, 4)}</td>
                    <td>{s.step === 1 ? t('series.stock') : t('series.fromTube', { n: s.step - 1 })}</td>
                    <td>{fmt(s.stockVolumeMl, 2)} mL</td>
                    <td>{fmt(s.diluentVolumeMl, 2)} mL</td>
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

          {showPlate && (
            <section
              aria-label={t('series.plateTitle')}
              style={{
                marginTop: 'var(--s5)',
                paddingTop: 'var(--s4)',
                borderTop: '1px solid var(--border)',
              }}
            >
              <h3
                style={{
                  margin: '0 0 var(--s3)',
                  fontSize: 'var(--t-sm)',
                  fontWeight: 600,
                  color: 'var(--text)',
                }}
              >
                {t('series.plateTitle')}
              </h3>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))',
                  gap: '0 var(--s3)',
                }}
              >
                <NumField
                  id="series-plate-replicates"
                  label={t('series.plateReplicates')}
                  value={replicates}
                  onChange={setReplicates}
                  min="1"
                  step="1"
                />
                <NumField
                  id="series-plate-blanks"
                  label={t('series.plateBlankWells')}
                  value={blankWells}
                  onChange={setBlankWells}
                  min="0"
                  step="1"
                />
                <NumField
                  id="series-plate-well-vol"
                  label={t('series.plateWellVolume')}
                  value={wellVolUl}
                  onChange={setWellVolUl}
                  min="0"
                />
                <NumField
                  id="series-plate-overage"
                  label={t('series.plateOverage')}
                  value={overagePct}
                  onChange={setOveragePct}
                  min="0"
                />
              </div>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 'var(--s2)',
                  marginBottom: 'var(--s2)',
                }}
              >
                <span className="field-label" style={{ marginRight: 'var(--s1)' }}>
                  {t('series.plateDirection')}
                </span>
                <div className="chip-row" role="group" aria-label={t('series.plateDirection')}>
                  <button
                    type="button"
                    className={`chip${direction === 'across' ? ' is-on' : ''}`}
                    aria-pressed={direction === 'across'}
                    onClick={() => setDirection('across')}
                  >
                    {t('series.plateAcross')}
                  </button>
                  <button
                    type="button"
                    className={`chip${direction === 'down' ? ' is-on' : ''}`}
                    aria-pressed={direction === 'down'}
                    onClick={() => setDirection('down')}
                  >
                    {t('series.plateDown')}
                  </button>
                </div>
              </div>
              {plateState.error && <Err>{plateState.error}</Err>}
              {plateState.plate && (
                <PlateMap
                  plate={plateState.plate}
                  theme={theme}
                  onExportCsv={handleExportPlateCsv}
                />
              )}
            </section>
          )}

          <Worked steps={worked} label={t('common.worked')} />
        </div>
      )}
    </Card>
  );
}
