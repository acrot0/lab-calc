import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  nernst, nernstLine, cellFromHalfCells, STANDARD_POTENTIALS,
} from '../../calc/electro.mjs';
import { NumField, Result, Warn, Err } from '../components/Fields.jsx';
import NernstPlot from '../components/NernstPlot.jsx';
import { fmt, n, fmtSci, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

/**
 * Electrochemistry — cell potential under non-standard conditions.
 *
 * The half-cell picker exists because the sign convention is the thing people
 * get wrong: both tabulated potentials are reductions, so the cell is
 * E_cathode − E_anode and never the sum.
 */
const MODES = ['nernst', 'cell'];

function computeElectro({ mode, e0, electrons, q, tempC, cathode, anode }) {
  let inputs;
  let r;
  if (mode === 'cell') {
    inputs = { mode, cathode, anode };
    const cell = cellFromHalfCells(inputs);
    r = { ...cell, ...nernst({ e0: cell.e0, n: n(electrons), q: n(q), tempC: n(tempC) }), e0: cell.e0 };
  } else {
    inputs = { mode, e0: n(e0), n: n(electrons), q: n(q), tempC: n(tempC) };
    r = nernst(inputs);
  }
  return { inputs, rawOutputs: r, outputs: { mode, ...r } };
}

export default function ElectroTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(restored?.mode ?? 'nernst');
  const [e0, setE0] = useState(restored?.e0 != null ? String(restored.e0) : '1.1037');
  const [electrons, setElectrons] = useState(restored?.n != null ? String(restored.n) : '2');
  const [q, setQ] = useState(restored?.q != null ? String(restored.q) : '1');
  const [tempC, setTempC] = useState(restored?.tempC != null ? String(restored.tempC) : '25');
  const [cathode, setCathode] = useState(restored?.cathode ?? 'Cu2+/Cu');
  const [anode, setAnode] = useState(restored?.anode ?? 'Zn2+/Zn');
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const [showLine, setShowLine] = useState(false);

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!String(electrons).trim() || !String(q).trim() || !String(tempC).trim()) return null;
    if (mode !== 'cell' && !String(e0).trim()) return null;
    return computeElectro({ mode, e0, electrons, q, tempC, cathode, anode });
  }, [mode, e0, electrons, q, tempC, cathode, anode]);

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

  useEffect(() => {
    setSubmittedErr(null);
  }, [mode, e0, electrons, q, tempC, cathode, anode]);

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
      kind: 'electro',
      inputs: liveResult.inputs,
      outputs: liveResult.rawOutputs,
      summary: recordSummary({ kind: 'electro', inputs: liveResult.inputs, outputs: liveResult.rawOutputs }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  const halves = Object.keys(STANDARD_POTENTIALS);

  function run() {
    try {
      const res = computeElectro({ mode, e0, electrons, q, tempC, cathode, anode });
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify(res.inputs);
      onRecord({
        kind: 'electro',
        inputs: res.inputs,
        outputs: res.rawOutputs,
        summary: recordSummary({ kind: 'electro', inputs: res.inputs, outputs: res.rawOutputs }, t),
      });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  const shown = shownFor(out, 'mode', mode);

  /*
   * The Nernst line, drawn from the same result the tab just reported rather
   * than recomputed from the fields: E° differs between the two modes (typed
   * in one, derived from two half cells in the other), and reading it off the
   * result is what keeps the chart and the number from disagreeing.
   */
  const line = useMemo(() => {
    if (!shown) return null;
    try {
      return nernstLine({ e0: shown.e0, n: shown.n, q: shown.q, tempC: n(tempC) });
    } catch {
      return null;
    }
  }, [shown, tempC]);

  /*
   * Nernst, term by term.
   *
   * The two constants that produce the familiar "0.05916 V per decade" are
   * shown rather than quoted: RT/nF at this temperature, then the log term,
   * then the subtraction. A student who has only memorised the shortcut cannot
   * tell what happens at another temperature; one who has seen it as RT/nF can.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    const lnQ = Math.log(n(q));

    if (mode === 'cell') {
      return [
        {
          term: 'E°',
          value: t('electro.cellNote', {
            cathode: shown.cathode,
            anode: shown.anode,
            ec: fmt(shown.cathodePotential, 4),
            ea: fmt(shown.anodePotential, 4),
          }),
        },
        {
          term: t('electro.e0'),
          value: `${fmt(shown.cathodePotential, 4)} V − ${fmt(shown.anodePotential, 4)} V = ${fmt(shown.e0, 4)} V`,
        },
        {
          term: t('electro.deltaG'),
          value: `ΔG° = −nFE° = −${shown.n} × 96485 C/mol × ${fmt(shown.e0, 4)} V = ${fmt(shown.deltaGKJ, 4)} kJ/mol`,
        },
        {
          term: t('electro.equilibriumK'),
          value: `lg K = nE° / 0.05916 = ${shown.n} × ${fmt(shown.e0, 4)} ÷ 0.05916 = ${fmt((shown.n * shown.e0) / 0.05916, 4)}`,
        },
      ];
    }

    return [
      { term: 'E', value: t('common.worked_Nernst') },
      {
        term: 'RT/nF',
        value: t('common.worked_NernstStep', {
          slope: fmt(shown.slope, 6), temp: fmt(shown.tempK, 2), lnq: fmt(lnQ, 4),
        }),
      },
      {
        term: t('electro.deltaG'),
        value: t('common.worked_NernstResult', {
          e0: fmt(shown.e0, 4), slope: fmt(shown.slope, 6), lnq: fmt(lnQ, 4), e: fmt(shown.e, 4),
        }),
      },
      {
        term: t('electro.equilibriumK'),
        value: `lg K = E° / (RT/nF × ln10) = ${fmt(shown.e0, 4)} ÷ ${fmt(shown.slope * Math.LN10, 6)} = ${fmt(shown.e0 / (shown.slope * Math.LN10), 4)}`,
      },
    ];
  }, [shown, mode, q, t]);

  return (
    <Card>
      <div className="field">
        <label htmlFor="ec-mode">{t('electro.mode')}</label>
        <select id="ec-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => <option key={m} value={m}>{t(`electro.mode_${m}`)}</option>)}
        </select>
      </div>

      {mode === 'cell' ? (
        <div className="row">
          <div className="field">
            <label htmlFor="ec-cathode">{t('electro.cathode')}</label>
            <select id="ec-cathode" value={cathode} onChange={(e) => setCathode(e.target.value)}>
              {halves.map((h) => <option key={h} value={h}>{h} ({STANDARD_POTENTIALS[h]} V)</option>)}
            </select>
            <div className="hint">{t('electro.cathodeHint')}</div>
          </div>
          <div className="field">
            <label htmlFor="ec-anode">{t('electro.anode')}</label>
            <select id="ec-anode" value={anode} onChange={(e) => setAnode(e.target.value)}>
              {halves.map((h) => <option key={h} value={h}>{h} ({STANDARD_POTENTIALS[h]} V)</option>)}
            </select>
            <div className="hint">{t('electro.anodeHint')}</div>
          </div>
        </div>
      ) : (
        <NumField label={t('electro.e0')} value={e0} onChange={setE0}
          hint={t('electro.e0Hint')} />
      )}

      <div className="row">
        <NumField label={t('electro.electrons')} value={electrons} onChange={setElectrons} min="0"
          hint={t('electro.electronsHint')} />
        <NumField label={t('electro.q')} value={q} onChange={setQ} min="0"
          hint={t('electro.qHint')} />
      </div>
      <NumField label={t('electro.tempC')} value={tempC} onChange={setTempC}
        hint={t('electro.tempCHint')} />

      <div className="row row-actions" style={{ marginTop: 'var(--s4)' }}>
        <button className="primary" onClick={run}>{t('common.calc')}</button>
        {line && (
          <button className="link-btn" onClick={() => setShowLine((v) => !v)}>
            {showLine ? t('diagram.hide') : t('electro.showNernst')}
          </button>
        )}
      </div>
      {showLine && line && <NernstPlot line={line} theme={theme} />}
      {err && <Err>{err}</Err>}

      {shown && (
        <>
          <Result value={fmt(shown.e, 4)} unit="V"
            note={mode === 'cell'
              ? t('electro.cellNote', {
                  cathode: shown.cathode, anode: shown.anode,
                  ec: fmt(shown.cathodePotential, 4), ea: fmt(shown.anodePotential, 4),
                })
              : t('electro.nernstNote', { e0: fmt(shown.e0, 4), n: shown.n, slope: fmt(shown.slope, 5) })}
            rows={[
              [t('electro.deltaG'), `${fmt(shown.deltaGKJ, 3)} kJ/mol`],
              [t('electro.equilibriumK'), shown.equilibriumK == null ? '—' : fmtSci(shown.equilibriumK)],
              [t('electro.logQ'), fmt(shown.logQ, 4)],
              [t('electro.tempK'), `${fmt(shown.tempK, 2)} K`],
            ]}
            worked={worked}
            workedLabel={t('common.worked')} />
          <Warn>{shown.spontaneous ? t('electro.spontaneous') : t('electro.notSpontaneous')}</Warn>
        </>
      )}
    </Card>
  );
}
