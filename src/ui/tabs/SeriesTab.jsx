import { useLedgerData } from '../state/ledger-data.jsx';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { dilutionSeries } from '../../core/aqueous';
import { planPipetteTransfer, normalizeActivePipettes } from '../../core/bench';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import DilutionDiagram from '../components/diagrams/DilutionDiagram.jsx';
import ProcedureFlow from '../components/ProcedureFlow.jsx';
import { Icons } from '../icons.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
const PlateMap = lazy(() => import('../components/PlateMap.jsx'));

const makeInitial = (r) => ({
  stock: r?.stockConc != null ? String(r.stockConc) : '1000',
  factor: r?.factor != null ? String(r.factor) : '10',
  steps: r?.steps != null ? String(r.steps) : '5',
  vol: r?.stepVolumeMl != null ? String(r.stepVolumeMl) : '100',
  replicates: '3', blankWells: '1', wellVolUl: '100', overagePct: '10', direction: 'across',
});

export default function SeriesTab({ onRecord, onSave, onPrefill, restored, resetSignal, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => makeInitial(restored));
  const [submittedErr, setSubmittedErr] = useState(null);
  const [showDiagram, setShowDiagram] = useState(false);
  const [showPlate, setShowPlate] = useState(restored?.showPlate === true);
  const [plateTemplate, setPlateTemplate] = useState(null);
  const [savedWorkflows] = useLedgerData('workflows');
  const savedPlates = savedWorkflows.filter((value) => value?.type === 'plate-template' && (value.format === 96 || value.format === 384));
  const [activePipettes] = useLedgerData('activePipettes', normalizeActivePipettes);
  const mountedRef = useRef(false);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v })); setSubmittedErr(null); };

  useEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; return; }
    setF(makeInitial(null));
    setSubmittedErr(null);
  }, [resetSignal]);

  const live = useMemo(() => {
    if (!String(f.stock).trim() || !String(f.factor).trim() || !String(f.steps).trim() || !String(f.vol).trim()) return { res: null, err: null };
    try {
      const inputs = { stockConc: n(f.stock), factor: n(f.factor), steps: n(f.steps), stepVolumeMl: n(f.vol) };
      return { res: { inputs, outputs: dilutionSeries(inputs) }, err: null };
    } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f.stock, f.factor, f.steps, f.vol, t]);

  const out = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;

  const plateSpec = useMemo(() => ({
    stockConc: n(f.stock), factor: n(f.factor), steps: n(f.steps), wellVolumeUl: n(f.wellVolUl),
    replicates: n(f.replicates), blankWells: n(f.blankWells), direction: f.direction,
    overagePct: n(f.overagePct), activePipettes,
  }), [f, activePipettes]);

  function restorePlateSpec(template) {
    setF(current=>({...current,
      stock:String(template.stockConc),factor:String(template.factor),steps:String(template.steps),
      wellVolUl:String(template.wellVolumeUl),replicates:String(template.replicates),blankWells:String(template.blankWells??0),
      overagePct:String(template.overagePct),direction:template.direction,
    }));
    setSubmittedErr(null);
  }

  function applyPlateTemplate(id) {
    const template = savedPlates.find((item) => item.id === id);
    if (!template) return;
    restorePlateSpec(template);
    setPlateTemplate(template);
    setSubmittedErr(null);
    setShowPlate(true);
  }

  const worked = useMemo(() => {
    if (!out?.length) return [];
    const fac = n(f.factor), first = out[0], last = out[out.length - 1];
    return [
      { term: t('common.worked_SeriesFold'), value: '' },
      { term: `${t('series.colTube')} 1`, value: t('common.worked_SeriesStep', { stock: fmtSci(n(f.stock), 4), factor: fmtSci(fac, 4), c1: fmtSci(first.conc, 4), take: fmt(first.stockVolumeMl, 3), diluent: fmt(first.diluentVolumeMl, 3) }) },
      { term: `${t('series.colTube')} ${last.step}`, value: t('common.worked_SeriesLast', { step: last.step, stock: fmtSci(n(f.stock), 4), factor: fmtSci(fac, 4), conc: fmtSci(last.conc, 4) }) },
      { term: 'Σ', value: t('common.worked_SeriesTotal', { factor: fmtSci(fac, 4), step: last.step, fold: fmtSci(Math.pow(fac, last.step), 4) }) },
    ];
  }, [out, f.stock, f.factor, t]);

  function run() {
    try {
      const inputs = { stockConc: n(f.stock), factor: n(f.factor), steps: n(f.steps), stepVolumeMl: n(f.vol) };
      const r = dilutionSeries(inputs);
      setSubmittedErr(null);
      saveRecord({ kind: 'dilutionSeries', inputs, outputs: { series: r }, summary: recordSummary({ kind: 'dilutionSeries', inputs, outputs: { series: r } }, t) });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const lastStep = out?.length ? out[out.length - 1] : null;
  const noteParts = t('series.note').split(/<\/?em>/);

  return (
    <Workbench hasOutput={Boolean(out || err || showDiagram)}>
      <WorkbenchForm
        title={t('tabs.series')} headerAction={<ApparatusArt tab="series" size={36} />}
        actions={
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.saveResult')}</button>
            <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setShowDiagram((v) => !v)}>{showDiagram ? t('diagram.hide') : t('diagram.show')}</button>
            <button type="button" className="lc-btn lc-btn--ghost" aria-expanded={showPlate} onClick={() => setShowPlate((v) => !v)}>{showPlate ? t('series.hidePlate') : t('series.showPlate')}</button>
            <ProcedureFlow kind="dilutionSeries" inputs={{ stockConc: n(f.stock), factor: n(f.factor), steps: n(f.steps), stepVolumeMl: n(f.vol) }} outputs={out ? { series: out } : null} theme={theme} />
          </>
        }
      >
        <div className="lc-form-grid">
          <FieldControl kind="number" label={t('series.stockConc')} value={f.stock} onChange={set('stock')} min="0" />
          <FieldControl kind="number" label={t('series.factor')} value={f.factor} onChange={set('factor')} min="1" hint={t('series.factorHint')} />
          <FieldControl kind="number" label={t('series.steps')} value={f.steps} onChange={set('steps')} min="1" step="1" />
          <FieldControl kind="number" label={t('series.stepVolume')} value={f.vol} onChange={set('vol')} min="0" />
          {savedPlates.length > 0 && <FieldControl kind="select" fullWidth label={t('labpack.plateTemplates')}
            value={plateTemplate?.id ?? ''} onChange={applyPlateTemplate}
            options={[{ value: '', label: t('labpack.chooseTemplate') }, ...savedPlates.map(({ id, name }) => ({ value: id, label: name }))]} />}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {showDiagram && <DilutionDiagram factor={n(f.factor)} steps={n(f.steps)} theme={theme} />}
        {out && lastStep ? (
          <ResultCard
            title={`${t('tabs.series')} (${out.length})`} value={fmtSci(lastStep.conc, 4)} raw={lastStep.conc}
            recipe={{ kind: 'dilutionSeries', inputs: live.res.inputs }}
            rows={[
              { label: `${t('series.colTube')} 1`, value: fmtSci(out[0].conc, 4), raw: out[0].conc },
              { label: `${t('series.colTube')} ${lastStep.step}`, value: fmtSci(lastStep.conc, 4), raw: lastStep.conc },
              { label: t('series.colTake'), value: fmt(out[0].stockVolumeMl, 2), unit: 'mL', raw: out[0].stockVolumeMl },
              { label: t('series.colDiluent'), value: fmt(out[0].diluentVolumeMl, 2), unit: 'mL', raw: out[0].diluentVolumeMl },
            ]} locale={locale}
          >
            <div className="result-note">{noteParts.map((part, i) => (i === 1 ? <em key={i}>{part}</em> : part))}</div>
            <div style={{ overflowX: 'auto' }}>
              <table className="series-table">
                <thead>
                  <tr>
                    <th scope="col">{t('series.colTube')}</th><th scope="col">{t('series.colConc')}</th>
                    <th scope="col">{t('series.colSource')}</th><th scope="col">{t('series.colTake')}</th>
                    <th scope="col">{t('series.colDiluent')}</th><th scope="col">{t('series.colPipette')}</th>
                  </tr>
                </thead>
                <tbody>
                  {out.map((s) => {
                    const pip = planPipetteTransfer(s.stockVolumeMl * 1000, activePipettes);
                    const dec = pip && pip.stepUl < 0.1 ? 2 : 1;
                    return (
                      <tr key={s.step}>
                        <th scope="row">{s.step}</th>
                        <td className="mono">{fmtSci(s.conc, 4)}</td>
                        <td>{s.step === 1 ? t('series.stock') : t('series.fromTube', { n: s.step - 1 })}</td>
                        <td className="mono">{fmt(s.stockVolumeMl, 2)} mL</td>
                        <td className="mono">{fmt(s.diluentVolumeMl, 2)} mL</td>
                        <td>
                          {pip ? (
                            <span className={`pipette-badge is-${pip.status}`} title={t(`pipette.status_${pip.status}`)}>
                              {(pip.status === 'below_min' || pip.status === 'low_range') && <Icons.warning aria-hidden="true" />}
                              {pip.status === 'multi_dispense' ? `${pip.pipette.label} ×${pip.splits} · ${pip.perSplitUl.toFixed(dec)} µL` : `${pip.pipette.label} · ${pip.dialedUl.toFixed(dec)} µL`}
                            </span>
                          ) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {showPlate && (
              <section aria-label={t('plateStudio.title')} className="lc-studio-section">
                <div className="lc-form-grid">
                  <FieldControl kind="number" id="series-plate-replicates" label={t('series.plateReplicates')} value={f.replicates} onChange={set('replicates')} min="1" step="1" />
                  <FieldControl kind="number" id="series-plate-blanks" label={t('series.plateBlankWells')} value={f.blankWells} onChange={set('blankWells')} min="0" step="1" />
                  <FieldControl kind="number" id="series-plate-well-vol" label={t('series.plateWellVolume')} value={f.wellVolUl} onChange={set('wellVolUl')} min="0" />
                  <FieldControl kind="number" id="series-plate-overage" label={t('series.plateOverage')} value={f.overagePct} onChange={set('overagePct')} min="0" />
                  <FieldControl kind="segmented" label={t('series.plateDirection')} value={f.direction} onChange={set('direction')} fullWidth options={[{ value: 'across', label: t('series.plateAcross') }, { value: 'down', label: t('series.plateDown') }]} />
                </div>
                <Suspense fallback={<p role="status">{t('plateStudio.loading')}</p>}>
                  <PlateMap key={plateTemplate?.id ?? ''} spec={plateSpec} onRestoreSpec={restorePlateSpec} theme={theme} onPrefill={onPrefill}
                    timerLabel={plateTemplate?.name ?? restored?.title} initialFormat={plateTemplate?.format ?? 96} />
                </Suspense>
              </section>
            )}
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        ) : !err && !showDiagram && <div className="lc-empty"><ApparatusArt tab="series" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
