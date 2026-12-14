import words from '../locales/instruments/PhTab.mjs';
import TitrationProbe from '../components/TitrationProbe.jsx';
import IndicatorCell from '../components/IndicatorCell';
import { useMemo, useState } from 'react';
import { weakAcidPh, weakBasePh, weakAcidPhActivity, BUFFER_PRESETS } from '../../core/aqueous';
import { speciationCurve, titrationCurve } from '../../core/equilibrium';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, InstrumentPlot } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import HardwareControl from '../components/HardwareControl.jsx';
import { instrumentSourceFor } from '../field-bridge.mjs';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

function computePh(s) {
  const inputs = { kind: s.kind, pk: n(s.pk), conc: n(s.conc), charge: s.charge, salt: Math.max(0, n(s.salt) || 0) };
  const ph = s.kind === 'acid' ? weakAcidPh({ pKa: inputs.pk, conc: inputs.conc }) : weakBasePh({ pKb: inputs.pk, conc: inputs.conc });
  return { inputs, outputs: { ph, pOH: 14 - ph, ...inputs } };
}

export default function PhTab({ paneId, onRecord, onSave, restored }) {
  const instrumentId=paneId ? paneId+'-ph-measured-reading' : 'ph-measured-reading';
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({
    kind: restored?.kind ?? 'acid',
    pk: restored?.pk != null ? String(restored.pk) : '4.76',
    conc: restored?.conc != null ? String(restored.conc) : '0.1',
    charge: restored?.charge ?? 0,
    salt: restored?.salt != null ? String(restored.salt) : '0',
    preset: BUFFER_PRESETS.find((p) => p.name === restored?.preset)?.name ?? '',
    measured: restored?.measuredPh == null ? '' : String(restored.measuredPh),
  }));
  const [submittedErr, setSubmittedErr] = useState(null);
  const [showCurve, setShowCurve] = useState(false);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v, ...(k === 'pk' || k === 'kind' ? { preset: '' } : {}) })); setSubmittedErr(null); };

  const live = useMemo(() => {
    if (!String(f.pk).trim() || !String(f.conc).trim()) return { res: null, err: null };
    try { return { res: computePh(f), err: null }; } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f, t]);

  const shown = live.res?.outputs ?? null;
  const err = submittedErr ?? live.err;
  const measuredPh = f.measured.trim() === '' ? null : n(f.measured);

  function applyPreset(name) {
    const p = BUFFER_PRESETS.find((x) => x.name === name);
    if (!p) { setF((s) => ({ ...s, preset: '' })); return; }
    setF((s) => ({ ...s, kind: p.kind, pk: String(p.presetPk), charge: p.kind === 'acid' ? p.acidCharge : 0, preset: p.name }));
    setSubmittedErr(null);
  }

  function run() {
    try {
      const res = computePh(f);
      setSubmittedErr(null);
      const measurement = measuredPh !== null && Number.isFinite(measuredPh) ? { measuredPh } : {};
      const instrumentSource = instrumentSourceFor(instrumentId, measuredPh);
      saveRecord({ kind: 'phCalc', inputs: { ...res.inputs, ...measurement }, outputs: { ph: res.outputs.ph, ...measurement },
        ...(instrumentSource ? { instrumentSource } : {}), summary: recordSummary({ kind: 'phCalc', inputs: res.inputs, outputs: { ph: res.outputs.ph } }, t) });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const speciation = useMemo(() => {
    if (f.kind !== 'acid') return null;
    const pKa = n(f.pk);
    if (!Number.isFinite(pKa) || pKa <= 0 || pKa >= 14) return null;
    try { return speciationCurve({ pKa }); } catch { return null; }
  }, [f.kind, f.pk]);

  const titration = useMemo(() => {
    if(!showCurve || !speciation || !shown) return null;
    const recipe = {pKa:shown.pk,conc:shown.conc,volumeMl:25,titrantConc:0.1,points:181};
    try {
      const data = titrationCurve(recipe).map(p=>({x:p.volumeMl,y:p.ph}));
      return { recipe, spec:{title:words.label25MLWeakAcid01MStrongBase[locale==='zh' ? 0 : 1],
        xLabel:'V',xUnit:'mL',yLabel:'pH',series:[{id:'tit',label:'pH(V)',kind:'line',data}]} };
    } catch { return null; }
  }, [showCurve,speciation,shown,locale]);

  const real = useMemo(() => {
    const pkVal = n(f.pk), concVal = n(f.conc), saltVal = Math.max(0, n(f.salt) || 0);
    if (!Number.isFinite(pkVal) || pkVal <= 0 || !Number.isFinite(concVal) || concVal <= 0) return null;
    const isAcid = f.kind === 'acid';
    try {
      const idealPh = isAcid ? weakAcidPh({ pKa: pkVal, conc: concVal }) : weakBasePh({ pKb: pkVal, conc: concVal });
      const a = weakAcidPhActivity({ pKa: pkVal, conc: concVal, charge: isAcid ? f.charge : 0, ionicStrength: saltVal });
      const ph = isAcid ? a.ph : 14 - a.ph;
      return { idealPh, ph, shift: ph - idealPh, gammaH: a.gammaH, gammaAcid: a.gammaAcid, gammaBase: a.gammaBase, ionicStrength: a.ionicStrength, inDaviesRange: a.inDaviesRange };
    } catch { return null; }
  }, [f.kind, f.pk, f.conc, f.charge, f.salt]);

  const worked = useMemo(() => {
    if (!shown) return [];
    const isAcid = shown.kind === 'acid';
    const ka = isAcid ? 10 ** -shown.pk : 1e-14 / (10 ** -shown.pk);
    const h = Math.sqrt(ka * shown.conc);
    return [
      { term: isAcid ? 'pKa' : 'pKb', value: t('common.worked_WeakAcid'), detail: 'Ka = 10^(−pK)' },
      { term: 'Ka', value: t('common.worked_WeakAcidStep', { pka: fmtSci(shown.pk, 4), ka: fmtSci(ka, 4), conc: fmtSci(shown.conc, 4), h: fmtSci(h, 4) }) },
      { term: 'pH', value: t('common.worked_PhStep', { h: fmtSci(h, 4), ph: fmt(shown.ph, 4) }) },
    ];
  }, [shown, t]);

  const presetOptions = [{ value: '', label: t('ph.presetCustom') }, ...BUFFER_PRESETS.filter((p) => p.kind === f.kind).map((p) => ({ value: p.name, label: `${t(`buffer.preset_${p.name}`)} — ${f.kind === 'acid' ? 'pKa' : 'pKb'} ${fmt(p.presetPk, 2)}` }))];
  const plot = useMemo(() => {
    if (!showCurve || !speciation) return null;
    const { points, species, phMin, phMax, pKas } = speciation;
    const references = pKas.map((value) => ({ axis: 'x', value, label: `pKa ${fmt(value, 3)}` }));
    if (shown && shown.ph >= phMin && shown.ph <= phMax) {
      references.push({ axis: 'x', value: shown.ph, label: `pH ${fmt(shown.ph, 3)}` });
    }
    return {
      title: t('ph.showSpeciation'), xLabel: 'pH', yLabel: t('ph.axisFraction'),
      xDomain: [phMin, phMax], yDomain: [0, 1],
      series: species.map((label, index) => ({
        id: String(index), label, data: points.map(({ ph, fractions }) => ({ x: ph, y: fractions[index] })),
      })),
      referenceLines: references.filter(({ value }) => value >= phMin && value <= phMax),
    };
  }, [showCurve, speciation, shown, t]);

  return (
    <Workbench hasOutput={Boolean(shown || real || err)}>
      <WorkbenchForm
        title={t('tabs.ph')} headerAction={<ApparatusArt tab="ph" size={36} />}
        actions={<><button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.saveResult')}</button>{speciation && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setShowCurve((v) => !v)}>{showCurve ? t('diagram.hide') : t('ph.showSpeciation')}</button>}</>}
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="ph-kind" label={t('ph.kind')} value={f.kind} onChange={set('kind')} options={[{ value: 'acid', label: t('ph.acidOption') }, { value: 'base', label: t('ph.baseOption') }]} />
          <FieldControl kind="select" id="ph-preset" label={t('ph.preset')} value={f.preset} onChange={applyPreset} options={presetOptions} />
          <FieldControl kind="number" label={f.kind === 'acid' ? t('ph.pka') : t('ph.pkb')} value={f.pk} onChange={set('pk')} hint={t('ph.pkaHint')} />
          <FieldControl kind="number" label={t('ph.conc')} value={f.conc} onChange={set('conc')} min="0" />
          <FieldControl kind="select" id="ph-charge" label={t('ph.charge')} value={String(f.charge)} onChange={(v) => set('charge')(Number(v))} options={[{ value: '0', label: t('ph.charge0') }, { value: '-1', label: t('ph.chargeMinus1') }, { value: '1', label: t('ph.chargePlus1') }]} />
          <FieldControl kind="number" label={t('ph.salt')} value={f.salt} onChange={set('salt')} min="0" hint={t('ph.saltHint')} />
          <FieldControl kind="number" id={instrumentId} instrumentUnit="pH" label={t('instrument.measuredPh')} value={f.measured} onChange={set('measured')} />
          <HardwareControl kind="ph-meter" fieldId={instrumentId} />
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {shown && (
          <ResultCard
            title={shown.kind === 'acid' ? t('ph.weakAcid') : t('ph.weakBase')} value={fmt(shown.ph, 3)} raw={shown.ph} unit="pH" warning={t('ph.warning')}
            note={t('ph.note', { kind: shown.kind === 'acid' ? t('ph.weakAcid') : t('ph.weakBase'), pk: shown.pk })}
            rows={[{ label: 'pH', value: fmt(shown.ph, 3), raw: shown.ph }, { label: 'pOH', value: fmt(shown.pOH, 3), raw: shown.pOH }, { label: t('common.concentration'), value: shown.conc, unit: 'mol/L', raw: shown.conc },
              ...(measuredPh !== null && Number.isFinite(measuredPh) ? [{ label: t('instrument.measuredPh'), value: measuredPh, raw: measuredPh }] : [])]} locale={locale}
          >
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown && <IndicatorCell ph={shown.ph} locale={locale}/>}
        {real && (
          <ResultCard
            title={`${t('tabs.ph')} (Davies)`} value={fmt(real.ph, 3)} raw={real.ph} unit="pH" warning={!real.inDaviesRange ? t('ph.outOfRange') : null}
            note={t('ph.realNote', { ideal: fmt(real.idealPh, 3), gamma: fmt(real.gammaH, 3) })}
            rows={[
              { label: t('ph.ionicStrength'), value: fmtSci(real.ionicStrength, 4), unit: 'mol/L', raw: real.ionicStrength },
              { label: t('ph.gammaH'), value: fmt(real.gammaH, 3), raw: real.gammaH },
              { label: t('ph.gammaAcid'), value: fmt(real.gammaAcid, 3), raw: real.gammaAcid },
              { label: t('ph.gammaBase'), value: fmt(real.gammaBase, 3), raw: real.gammaBase },
              { label: t('ph.activityShift'), value: `${real.shift >= 0 ? '+' : ''}${fmt(real.shift, 3)}`, raw: real.shift },
              { label: t('ph.idealPh'), value: fmt(real.idealPh, 3), raw: real.idealPh },
            ]}
            locale={locale}
          >
            <WorkedSteps steps={[{ term: t('ph.ionicStrength'), value: t('common.worked_IonicStep', { I: fmtSci(real.ionicStrength, 4) }) }, { term: t('ph.gammaH'), value: t('common.worked_ActivityPhStep', { gamma: fmt(real.gammaH, 3), shift: fmt(real.shift, 3) }) }]} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {titration && <TitrationProbe key={shown.pk+'-'+shown.conc} {...titration} initial={shown.conc*250}/>}
        {plot && <InstrumentPlot spec={plot} locale={locale} draggableMarker={shown?.ph} onMarkerDrag={x=>{
          const conc = 10**(n(f.pk)-2*x);
          if (conc>0 && conc<=55.5) set('conc')(String(Number(conc.toPrecision(8))));
        }}/>}
        {!shown && !real && !err && <div className="lc-empty"><ApparatusArt tab="ph" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}
