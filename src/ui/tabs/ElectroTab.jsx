import { useMemo, useState } from 'react';
import { nernst, nernstLine, cellFromHalfCells, STANDARD_POTENTIALS } from '../../core/physical-electro';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const MODES = ['nernst', 'cell'];
const HALVES = Object.keys(STANDARD_POTENTIALS).map((h) => ({ value: h, label: `${h} (${STANDARD_POTENTIALS[h]} V)` }));

function computeElectro(s) {
  if (s.mode === 'cell') {
    const inputs = { mode: s.mode, cathode: s.cathode, anode: s.anode };
    const cell = cellFromHalfCells(inputs);
    const r = { ...cell, ...nernst({ e0: cell.e0, n: n(s.electrons), q: n(s.q), tempC: n(s.tempC) }), e0: cell.e0 };
    return { inputs, rawOutputs: r, outputs: { mode: s.mode, ...r } };
  }
  const inputs = { mode: s.mode, e0: n(s.e0), n: n(s.electrons), q: n(s.q), tempC: n(s.tempC) };
  const r = nernst(inputs);
  return { inputs, rawOutputs: r, outputs: { mode: s.mode, ...r } };
}

export default function ElectroTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    mode: restored?.mode ?? 'nernst',
    e0: restored?.e0 != null ? String(restored.e0) : '1.1037',
    electrons: restored?.n != null ? String(restored.n) : '2',
    q: restored?.q != null ? String(restored.q) : '1',
    tempC: restored?.tempC != null ? String(restored.tempC) : '25',
    cathode: restored?.cathode ?? 'Cu2+/Cu',
    anode: restored?.anode ?? 'Zn2+/Zn',
  }));
  const [submittedErr, setSubmittedErr] = useState(null);
  const [showLine, setShowLine] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v })); setSubmittedErr(null); };

  const live = useMemo(() => {
    if (!String(f.electrons).trim() || !String(f.q).trim() || !String(f.tempC).trim()) return { res: null, err: null };
    if (f.mode !== 'cell' && !String(f.e0).trim()) return { res: null, err: null };
    try { return { res: computeElectro(f), err: null }; } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f, t]);

  const shown = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;

  function run() {
    try {
      const res = computeElectro(f);
      setSubmittedErr(null);
      saveRecord({ kind: 'electro', inputs: res.inputs, outputs: res.rawOutputs, summary: recordSummary({ kind: 'electro', inputs: res.inputs, outputs: res.rawOutputs }, t) });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const plotSpec = useMemo(() => {
    if (!shown) return null;
    try {
      const line = nernstLine({ e0: shown.e0, n: shown.n, q: shown.q, tempC: n(f.tempC) });
      if (!line?.points?.length) return null;
      const op = line.operatingPoint;
      const series = [
        { id: 'nernst', label: 'E(log Q)', kind: 'line', data: line.points.map((p) => ({ x: p.logQ, y: p.e })) },
        { id: 'op', label: `Q (E = ${fmt(op.e, 4)} V)`, kind: 'scatter', data: [{ x: op.logQ, y: op.e }] },
      ];
      const referenceLines = [{ axis: 'x', value: op.logQ, label: `log Q = ${fmt(op.logQ, 3)}` }];
      if (line.zeroCrossing != null) {
        series.push({ id: 'eq', label: 'E = 0', kind: 'scatter', data: [{ x: line.zeroCrossing, y: 0 }] });
        referenceLines.push({ axis: 'y', value: 0, label: t('electro.crossingLabel', { logQ: fmt(line.zeroCrossing, 3) }) });
      }
      return { title: t('electro.showNernst'), xLabel: 'log₁₀ Q', yLabel: 'E', yUnit: 'V', xDomain: [line.logQMin, line.logQMax], series, referenceLines };
    } catch { return null; }
  }, [shown, f.tempC, t]);

  const worked = useMemo(() => {
    if (!shown) return [];
    if (f.mode === 'cell') return [
      { term: 'E°', value: t('electro.cellNote', { cathode: shown.cathode, anode: shown.anode, ec: fmt(shown.cathodePotential, 4), ea: fmt(shown.anodePotential, 4) }) },
      { term: t('electro.e0'), value: `${fmt(shown.cathodePotential, 4)} V − ${fmt(shown.anodePotential, 4)} V = ${fmt(shown.e0, 4)} V` },
      { term: t('electro.deltaG'), value: `ΔG° = −nFE° = −${shown.n} × 96485 C/mol × ${fmt(shown.e0, 4)} V = ${fmt(shown.deltaGKJ, 4)} kJ/mol` },
      { term: t('electro.equilibriumK'), value: `lg K = nE° / 0.05916 = ${shown.n} × ${fmt(shown.e0, 4)} ÷ 0.05916 = ${fmt((shown.n * shown.e0) / 0.05916, 4)}` },
    ];
    const lnQ = Math.log(n(f.q));
    return [
      { term: 'E', value: t('common.worked_Nernst') },
      { term: 'RT/nF', value: t('common.worked_NernstStep', { slope: fmt(shown.slope, 6), temp: fmt(shown.tempK, 2), lnq: fmt(lnQ, 4) }) },
      { term: t('electro.deltaG'), value: t('common.worked_NernstResult', { e0: fmt(shown.e0, 4), slope: fmt(shown.slope, 6), lnq: fmt(lnQ, 4), e: fmt(shown.e, 4) }) },
      { term: t('electro.equilibriumK'), value: `lg K = E° / (RT/nF × ln10) = ${fmt(shown.e0, 4)} ÷ ${fmt(shown.slope * Math.LN10, 6)} = ${fmt(shown.e0 / (shown.slope * Math.LN10), 4)}` },
    ];
  }, [shown, f.mode, f.q, t]);

  return (
    <Workbench hasOutput={Boolean(shown || err)}>
      <WorkbenchForm
        title={t('tabs.electro')}
        headerAction={<ApparatusArt tab="electro" size={36} />}
        actions={<><button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>{plotSpec && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setShowLine((v) => !v)}>{showLine ? t('diagram.hide') : t('electro.showNernst')}</button>}</>}
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="ec-mode" label={t('electro.mode')} value={f.mode} onChange={set('mode')} fullWidth options={MODES.map((m) => ({ value: m, label: t(`electro.mode_${m}`) }))} />
          {f.mode === 'cell' ? (
            <>
              <FieldControl kind="select" id="ec-cathode" label={t('electro.cathode')} value={f.cathode} onChange={set('cathode')} hint={t('electro.cathodeHint')} options={HALVES} />
              <FieldControl kind="select" id="ec-anode" label={t('electro.anode')} value={f.anode} onChange={set('anode')} hint={t('electro.anodeHint')} options={HALVES} />
            </>
          ) : <FieldControl kind="number" label={t('electro.e0')} value={f.e0} onChange={set('e0')} hint={t('electro.e0Hint')} fullWidth />}
          <FieldControl kind="number" label={t('electro.electrons')} value={f.electrons} onChange={set('electrons')} min="0" hint={t('electro.electronsHint')} />
          <FieldControl kind="number" label={t('electro.q')} value={f.q} onChange={set('q')} min="0" hint={t('electro.qHint')} />
          <FieldControl kind="number" label={t('electro.tempC')} value={f.tempC} onChange={set('tempC')} hint={t('electro.tempCHint')} fullWidth />
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {shown ? (
          <>
            <ResultCard
              provenance="constants"
              title={t('tabs.electro')} value={fmt(shown.e, 4)} raw={shown.e} unit="V"
              note={f.mode === 'cell' ? t('electro.cellNote', { cathode: shown.cathode, anode: shown.anode, ec: fmt(shown.cathodePotential, 4), ea: fmt(shown.anodePotential, 4) }) : t('electro.nernstNote', { e0: fmt(shown.e0, 4), n: shown.n, slope: fmt(shown.slope, 5) })}
              warning={shown.spontaneous ? t('electro.spontaneous') : t('electro.notSpontaneous')}
              rows={[
                { label: t('electro.deltaG'), value: fmt(shown.deltaGKJ, 3), unit: 'kJ/mol', raw: shown.deltaGKJ },
                { label: t('electro.equilibriumK'), value: shown.equilibriumK == null ? '—' : fmtSci(shown.equilibriumK), raw: shown.equilibriumK ?? undefined },
                { label: t('electro.logQ'), value: fmt(shown.logQ, 4), raw: shown.logQ },
                { label: t('electro.tempK'), value: fmt(shown.tempK, 2), unit: 'K', raw: shown.tempK },
              ]}
              onSave={run} locale={locale}
            >
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
            {showLine && plotSpec && (
              <div className="lc-plot-wrap">
                <PlotToolbar spec={plotSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((s) => s + 1)} locale={locale} />
                <SciPlot {...plotSpec} height={260} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} />
              </div>
            )}
          </>
        ) : !err && <div className="lc-empty"><ApparatusArt tab="electro" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
