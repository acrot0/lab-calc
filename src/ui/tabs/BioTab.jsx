import { useLedgerData } from '../state/ledger-data.jsx';
import { StockDeduction, StockPicker } from '../components/StockControls.jsx';
import { normalizeInventory } from '../inventory.mjs';
import { chamberSquareTotals } from '../../core/molbio';
import CellPlatePlanner from '../components/CellPlatePlanner.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXTINCTION, nucleicAcidConc, purityRatios, dilutionToTarget, oligoConc, seedingVolume, doublingTime, centrifuge, kFactor, michaelisMenten, catalyticEfficiency, ligationRatio, hemocytometer, primerPairTm, proteinParams, qpcrRelative, gibsonAssembly } from '../../core/molbio';
import { normalizeActivePipettes } from '../../core/bench';
import { nucleicAcidInstrumentUncertainty } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps, UncertaintyBudget, InstrumentPlot } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { Icons } from '../icons.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { BioPrimerFields, BioPrimerResults } from './bio/BioPrimerSection.jsx';
import { DEFAULT_PROTEIN_SEQ, BioProteinFields, BioProteinResults } from './bio/BioProteinSection.jsx';
import { DEFAULT_QPCR_SAMPLES, BioQpcrFields, BioQpcrResults } from './bio/BioQpcrSection.jsx';
import { DEFAULT_GIBSON_INSERTS, BioGibsonFields, BioGibsonResults } from './bio/BioGibsonSection.jsx';

const MODES = ['nucleic', 'purity', 'dilution', 'oligo', 'seeding', 'doubling', 'centrifuge', 'kinetics', 'ligation', 'hemo', 'primerTm', 'protein', 'qpcr', 'gibson'];
const NA_TYPES = ['dsDNA', 'rna', 'ssDNA', 'oligo'];
const hasValues = (...vals) => vals.every((v) => String(v ?? '').trim() !== '');
const strOr = (val, fallback) => (val != null ? String(val) : fallback);

function makeInitial(r) {
  const isProt = r?.mode === 'protein', isQpcr = r?.mode === 'qpcr', isGib = r?.mode === 'gibson';
  return {
    mode: r?.forward !== undefined && !r?.mode ? 'primerTm' : (r?.mode ?? 'nucleic'),
    a260: strOr(r?.a260, '0.85'), naType: r?.naType ?? 'dsDNA', pathCm: strOr(r?.pathCm, '1'), dilution: strOr(r?.dilution, '1'),
    a280: strOr(r?.a280, '0.47'), a230: strOr(r?.a230, '0.4'),
    stockConc: strOr(r?.stockConc, '1000'), finalVol: strOr(r?.finalVol, '100'), targetConc: strOr(r?.targetConc, '10'),
    sequence: r?.sequence ?? 'ATGCGTACGTAGCTAGCTAG',
    stockDensity: strOr(r?.stockDensity, '1000000'), targetDensity: strOr(r?.targetDensity, '100000'), cultureVol: strOr(r?.cultureVol, '10'),
    cells0: strOr(r?.cells0, '100000'), cells1: strOr(r?.cells1, '800000'), hours: strOr(r?.hours, '48'),
    radius: strOr(r?.radius, '10'), rpm: strOr(r?.rpm, '12000'),
    kcat: strOr(r?.kcat, '100'), km: strOr(r?.km, '0.05'), pointsText: r?.pointsText ?? '0.5,2.5\n1,5\n2,6.7\n5,7.1\n10,8.3',
    vectorBp: strOr(r?.vectorBp, '4000'), insertBp: strOr(r?.insertBp, '1000'), vectorNg: strOr(r?.vectorNg, '50'), vectorConcNgUl: strOr(r?.vectorConcNgUl, ''), insertConcNgUl: strOr(r?.insertConcNgUl, ''), ratioPreset: r?.ratioPreset === 5 ? '5' : '3',
    liveCount: strOr(r?.liveCount, '120'), deadCount: strOr(r?.deadCount, '8'), squares: strOr(r?.squares, '4'), dilutionFactor: strOr(r?.dilutionFactor, '2'), totalVolumeMl: strOr(r?.totalVolumeMl, ''),
    forward: r?.forward ?? 'GTAAAACGACGGCCAGT', reverse: r?.reverse ?? '', oligoConcNm: strOr(r?.oligoConcNm, '250'), naMm: strOr(r?.naMm, '50'),
    protSeq: isProt && r?.sequence != null ? String(r.sequence) : (r?.protSeq ?? DEFAULT_PROTEIN_SEQ),
    protA280: isProt ? strOr(r?.a280, '') : '0.65', protPath: isProt ? strOr(r?.pathCm, '1') : '1', protDil: isProt ? strOr(r?.dilution, '1') : '1', protReduced: isProt ? Boolean(r?.reduced) : false,
    qpcrTargetEff: isQpcr ? strOr(r?.targetEff, '1.95') : '1.95', qpcrRefEff: isQpcr ? strOr(r?.refEff, '2.00') : '2.00',
    qpcrCtrlTarget: isQpcr && Array.isArray(r?.controlTargetCt) ? r.controlTargetCt.join(', ') : '24.2, 24.4, 24.1',
    qpcrCtrlRef: isQpcr && Array.isArray(r?.controlRefCt) ? r.controlRefCt.join(', ') : '18.5, 18.4, 18.6',
    qpcrSamples: isQpcr && Array.isArray(r?.samples) && r.samples.length > 0
      ? r.samples.map((s, i) => ({ name: s?.name ?? `Sample ${i + 1}`, targetCt: Array.isArray(s?.targetCt) ? s.targetCt.join(', ') : String(s?.targetCt ?? ''), refCt: Array.isArray(s?.refCt) ? s.refCt.join(', ') : String(s?.refCt ?? '') }))
      : DEFAULT_QPCR_SAMPLES,
    gibsonKit: isGib && (r?.kit === 'nebuilder' || r?.kit === 'gibson') ? r.kit : 'nebuilder',
    gibsonTotalVol: isGib ? strOr(r?.totalVolumeUl, '20') : '20', gibsonVecLen: isGib ? strOr(r?.vectorLengthBp, '5000') : '5000',
    gibsonVecConc: isGib ? strOr(r?.vectorConcNgUl, '50') : '50', gibsonVecPmol: isGib ? strOr(r?.vectorPmol, '0.05') : '0.05',
    gibsonInserts: isGib && Array.isArray(r?.inserts) && r.inserts.length > 0
      ? r.inserts.slice(0, 5).map((ins, i) => ({ name: ins?.name ?? `Insert ${i + 1}`, lengthBp: strOr(ins?.lengthBp, ''), concNgUl: strOr(ins?.concNgUl, ''), ratio: strOr(ins?.ratio, '') }))
      : DEFAULT_GIBSON_INSERTS,
    instrument: 'pedestal',
  };
}

function computeBioEntry(f, activePipettes, strict) {
  const { mode } = f;
  let kind = 'bio', inputs, r;
  if (mode === 'nucleic') {
    if (!strict && !hasValues(f.a260, f.pathCm, f.dilution)) return null;
    inputs = { mode, a260: n(f.a260), naType: f.naType, pathCm: n(f.pathCm), dilution: n(f.dilution) };
    r = nucleicAcidConc(inputs.a260, f.naType, inputs.pathCm, inputs.dilution);
  } else if (mode === 'purity') {
    if (!strict && !hasValues(f.a260, f.a280, f.a230)) return null;
    inputs = { mode, a260: n(f.a260), a280: n(f.a280), a230: n(f.a230) };
    r = purityRatios(inputs.a260, inputs.a280, inputs.a230);
  } else if (mode === 'dilution') {
    if (!strict && !hasValues(f.stockConc, f.finalVol, f.targetConc)) return null;
    inputs = { mode, stockConc: n(f.stockConc), finalVol: n(f.finalVol), targetConc: n(f.targetConc) };
    r = dilutionToTarget(inputs.stockConc, inputs.finalVol, inputs.targetConc);
  } else if (mode === 'oligo') {
    if (!strict && !hasValues(f.a260, f.sequence)) return null;
    inputs = { mode, a260: n(f.a260), sequence: f.sequence };
    r = oligoConc(inputs.a260, f.sequence);
  } else if (mode === 'seeding') {
    if (!strict && !hasValues(f.stockDensity, f.targetDensity, f.cultureVol)) return null;
    inputs = { mode, stockDensity: n(f.stockDensity), targetDensity: n(f.targetDensity), cultureVol: n(f.cultureVol) };
    r = seedingVolume(inputs.stockDensity, inputs.targetDensity, inputs.cultureVol);
  } else if (mode === 'doubling') {
    if (!strict && !hasValues(f.cells0, f.cells1, f.hours)) return null;
    inputs = { mode, cells0: n(f.cells0), cells1: n(f.cells1), hours: n(f.hours) };
    r = doublingTime(inputs.cells0, inputs.cells1, inputs.hours);
  } else if (mode === 'centrifuge') {
    if (!strict && !hasValues(f.radius, f.rpm)) return null;
    inputs = { mode, radius: n(f.radius), rpm: n(f.rpm) };
    r = { ...centrifuge(inputs.rpm, inputs.radius, 'rpm'), k: kFactor(inputs.radius).k };
  } else if (mode === 'ligation') {
    if (!strict && !hasValues(f.vectorBp, f.insertBp, f.vectorNg)) return null;
    inputs = { mode, vectorBp: n(f.vectorBp), insertBp: n(f.insertBp), vectorNg: n(f.vectorNg), vectorConcNgUl: String(f.vectorConcNgUl).trim() ? n(f.vectorConcNgUl) : null, insertConcNgUl: String(f.insertConcNgUl).trim() ? n(f.insertConcNgUl) : null };
    r = ligationRatio(inputs);
    inputs.ratioPreset = f.ratioPreset === '5' ? 5 : 3;
  } else if (mode === 'hemo') {
    const counts = f.countRows;
    if (!strict && (!hasValues(f.dilutionFactor) || (counts.length
      ? counts.some((row) => !hasValues(row.live, row.dead)) : !hasValues(f.liveCount, f.squares)))) return null;
    const totaled = counts.length
      ? chamberSquareTotals(counts.map((row) => ({ live: hasValues(row.live) ? n(row.live) : NaN, dead: hasValues(row.dead) ? n(row.dead) : NaN })))
      : { liveCount: n(f.liveCount), deadCount: String(f.deadCount).trim() ? n(f.deadCount) : 0, squares: n(f.squares) };
    inputs = { mode, ...totaled, ...(counts.length ? { countRows: counts } : {}), dilutionFactor: n(f.dilutionFactor), totalVolumeMl: String(f.totalVolumeMl).trim() ? n(f.totalVolumeMl) : null };
    r = hemocytometer(inputs);
  } else if (mode === 'primerTm') {
    if (!strict && !hasValues(f.forward, f.oligoConcNm, f.naMm)) return null;
    kind = 'primerTm';
    inputs = { forward: f.forward.trim(), ...(String(f.reverse).trim() ? { reverse: f.reverse.trim() } : {}), oligoConcNm: n(f.oligoConcNm), naMm: n(f.naMm) };
    r = primerPairTm(inputs);
  } else if (mode === 'protein') {
    const hasA280 = String(f.protA280 ?? '').trim() !== '';
    if (!strict && (!String(f.protSeq ?? '').trim() || (hasA280 && !hasValues(f.protPath, f.protDil)))) return null;
    inputs = { mode, sequence: String(f.protSeq ?? ''), a280: hasA280 ? n(f.protA280) : null, pathCm: String(f.protPath).trim() ? n(f.protPath) : 1, dilution: String(f.protDil).trim() ? n(f.protDil) : 1, reduced: f.protReduced };
    r = proteinParams(inputs);
  } else if (mode === 'qpcr') {
    if (!strict && (!hasValues(f.qpcrTargetEff, f.qpcrRefEff, f.qpcrCtrlTarget, f.qpcrCtrlRef) || !f.qpcrSamples.length || f.qpcrSamples.some((s) => !hasValues(s.targetCt, s.refCt)))) return null;
    inputs = { mode, targetEff: n(f.qpcrTargetEff), refEff: n(f.qpcrRefEff), controlTargetCt: parseCtList(f.qpcrCtrlTarget), controlRefCt: parseCtList(f.qpcrCtrlRef), samples: f.qpcrSamples.map((s, i) => ({ name: String(s.name ?? '').trim() || `Sample ${i + 1}`, targetCt: parseCtList(s.targetCt), refCt: parseCtList(s.refCt) })) };
    r = qpcrRelative(inputs);
  } else if (mode === 'gibson') {
    if (!strict && (!hasValues(f.gibsonTotalVol, f.gibsonVecLen, f.gibsonVecConc, f.gibsonVecPmol) || !f.gibsonInserts.length || f.gibsonInserts.some((ins) => !hasValues(ins.lengthBp, ins.concNgUl)))) return null;
    inputs = { mode, kit: f.gibsonKit, totalVolumeUl: n(f.gibsonTotalVol), vectorLengthBp: n(f.gibsonVecLen), vectorConcNgUl: n(f.gibsonVecConc), vectorPmol: n(f.gibsonVecPmol), inserts: f.gibsonInserts.map((ins, i) => ({ name: String(ins.name ?? '').trim() || `Insert ${i + 1}`, lengthBp: n(ins.lengthBp), concNgUl: n(ins.concNgUl), ratio: String(ins.ratio ?? '').trim() === '' ? null : n(ins.ratio) })) };
    r = gibsonAssembly({ ...inputs, pipetteRack: activePipettes });
  } else {
    if (!strict && !hasValues(f.kcat, f.km, f.pointsText)) return null;
    const pts = parsePoints(f.pointsText);
    inputs = { mode, kcat: n(f.kcat), km: n(f.km), points: pts };
    r = { ...michaelisMenten(pts), ...catalyticEfficiency(inputs.kcat, inputs.km) };
  }
  return { kind, mode, inputs, outputs: r };
}

export default function BioTab({ onRecord, onSave, canDeduct, restored, resetSignal, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => ({ ...makeInitial(restored), countRows: Array.isArray(restored?.countRows) ? restored.countRows.slice(0, 4) : [] }));
  const [uncOpen, setUncOpen] = useState(false);
  const [submittedErr, setSubmittedErr] = useState(null);
  const [activePipettes] = useLedgerData('activePipettes', normalizeActivePipettes);
  const [inventory] = useLedgerData('inventory', normalizeInventory);
  const [bottleId, setBottleId] = useState('');
  const selectedBottle = inventory.find((bottle) => bottle.id === bottleId);
  const mountedRef = useRef(false);

  const set = useCallback((k) => (v) => {
    setF((s) => ({ ...s, [k]: typeof v === 'function' ? v(s[k]) : v }));
    setSubmittedErr(null);
  }, []);

  useEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; return; }
    setF({ ...makeInitial(null), countRows: [] });
    setSubmittedErr(null);
  }, [resetSignal]);

  const live = useMemo(() => {
    try { return { entry: computeBioEntry(f, activePipettes, false), err: null }; }
    catch (e) { return { entry: null, err: errorMessage(e, t) }; }
  }, [f, activePipettes, t]);

  const shown = live.entry?.mode === f.mode ? { mode: f.mode, ...live.entry.outputs } : null;
  const err = submittedErr ?? live.err;

  const budget = useMemo(() => {
    if (!shown || shown.mode !== 'nucleic') return null;
    try { return nucleicAcidInstrumentUncertainty({ concentration: shown.concNgPerUl, kind: f.instrument }); } catch { return null; }
  }, [shown, f.instrument]);

  const worked = useMemo(() => {
    if (!shown || ['primerTm', 'protein', 'qpcr', 'gibson'].includes(shown.mode)) return [];
    const k = EXTINCTION[f.naType];
    if (shown.mode === 'nucleic') return [
      { term: 'c', value: t('common.worked_bioNucleic') },
      {
        term: '',
        value: t('common.worked_bioNucleicStep', {
          a: fmt(n(f.a260), 4),
          k: fmt(k, 0),
          path: fmt(n(f.pathCm), 3),
          dil: fmtSci(n(f.dilution), 3),
          c: fmtSci(shown.concNgPerUl, 4),
        }),
      },
    ];
    if (shown.mode === 'purity') return [{ term: 'A260/A280', value: t('common.worked_bioRatio280', { r: shown.ratio260280 === null ? '—' : fmt(shown.ratio260280, 3) }) }, { term: 'A260/A230', value: t('common.worked_bioRatio230', { r: shown.ratio260230 === null ? '—' : fmt(shown.ratio260230, 3) }) }];
    if (shown.mode === 'dilution') return [{ term: 'V₁', value: t('common.worked_bioDilution') }, { term: '', value: t('common.worked_bioDilutionStep', { c2: fmtSci(n(f.targetConc), 4), v2: fmtSci(n(f.finalVol), 4), c1: fmtSci(n(f.stockConc), 4), v1: fmtSci(shown.sampleUl, 4) }) }];
    if (shown.mode === 'oligo') return [{ term: 'M', value: t('common.worked_bioOligoMass', { m: fmt(shown.molarMass, 2) }) }, { term: '', value: t('common.worked_bioOligoStep', { a: fmt(n(f.a260), 4), gc: fmt(shown.gc * 100, 1), c: fmt(shown.nmolPerUl, 4) }) }];
    if (shown.mode === 'seeding') return [{ term: 'V', value: t('common.worked_bioSeeding') }, { term: '', value: t('common.worked_bioSeedingStep', { c2: fmtSci(n(f.targetDensity), 3), v2: fmt(n(f.cultureVol), 3), c1: fmtSci(n(f.stockDensity), 3), v: fmt(shown.volumeUl, 3) }) }];
    if (shown.mode === 'doubling') return [{ term: 'n', value: t('common.worked_bioDoublings', { n: fmt(shown.doublings, 3) }) }, { term: '', value: t('common.worked_bioDoublingStep', { c1: fmtSci(n(f.cells0), 3), c2: fmtSci(n(f.cells1), 3), h: fmt(n(f.hours), 3), td: shown.doublingTimeH === Infinity ? '∞' : fmt(shown.doublingTimeH, 3) }) }];
    if (shown.mode === 'centrifuge') return [{ term: 'RCF', value: t('common.worked_bioRcf') }, { term: '', value: t('common.worked_bioRcfStep', { r: fmt(n(f.radius), 3), rpm: fmt(n(f.rpm), 0), rcf: fmtSci(shown.rcf, 4) }) }];
    if (shown.mode === 'ligation') {
      const refRow = shown.rows.find((row) => row.ratio === Number(f.ratioPreset)) ?? shown.rows[0];
      return [
        {
          term: 'pmol',
          value: t('common.worked_bioLigationVector', {
            ng: fmtSci(shown.vectorNg, 2),
            bp: fmt(shown.vectorBp, 0),
            pmol: fmtSci(shown.vectorPmol, 4),
          }),
        },
        ...(refRow ? [{
          term: `${refRow.ratio}:1`,
          value: t('common.worked_bioLigationInsert', {
            vectorNg: fmtSci(shown.vectorNg, 2),
            insertBp: fmt(shown.insertBp, 0),
            vectorBp: fmt(shown.vectorBp, 0),
            ratio: refRow.ratio,
            insertNg: fmtSci(refRow.insertNg, 2),
          }),
        }] : []),
      ];
    }
    if (shown.mode === 'hemo') return [
      { term: 'cells/mL', value: t('common.worked_bioHemo') },
      {
        term: 'live',
        value: t('common.worked_bioHemoStep', {
          live: fmt(n(f.liveCount), 0),
          squares: fmt(n(f.squares), 0),
          dil: fmt(n(f.dilutionFactor), 2),
          conc: fmtSci(shown.livePerMl, 4),
        }),
      },
      {
        term: '%',
        value: t('common.worked_bioHemoViability', {
          live: fmt(n(f.liveCount), 0),
          total: fmt(shown.totalCounted, 0),
          pct: fmt(shown.viabilityPct, 1),
        }),
      },
    ];
    return [{ term: 'Vmax', value: t('common.worked_bioVmax', { v: fmt(shown.vmax, 4) }) }, { term: 'Km', value: t('common.worked_bioKm', { k: fmt(shown.km, 4) }) }, { term: 'kcat/Km', value: t('common.worked_bioEff', { e: fmtSci(shown.efficiency, 4) }) }];
  }, [shown, f, t]);

  function run(movement) {
    try {
      const entry = computeBioEntry(f, activePipettes, true);
      setSubmittedErr(null);
      if (!entry) return;
      const record = { kind: 'bio', inputs: entry.inputs, outputs: entry.outputs, summary: recordSummary({ kind: 'bio', inputs: entry.inputs, outputs: entry.outputs }, t) };
      if (entry.mode === 'dilution' && selectedBottle) record.meta = {
        reagentName: selectedBottle.name, reagentLot: selectedBottle.lot, reagentPurity: selectedBottle.purity,
      };
      if (movement?.unit === 'mL') saveRecord(record, movement);
      else saveRecord(record);
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  const measured = f.mode === 'nucleic' && uncOpen && budget ? fmtMeasured(budget.value, budget.unc, { unit: ' ng/µL' }) : null;
  const setTargetEff = useMemo(() => set('qpcrTargetEff'), [set]);
  const setRefEff = useMemo(() => set('qpcrRefEff'), [set]);

  return (
    <Workbench hasOutput={Boolean(shown || err)}>
      <WorkbenchForm
        title={t('tabs.bio')} headerAction={<ApparatusArt tab="bio" size={36} />}
        actions={
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>
            {f.mode === 'nucleic' && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => setUncOpen((v) => !v)}>{uncOpen ? t('unc.uncHide') : t('unc.uncShow')}</button>}
          </>
        }
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="bio-mode" label={t('bio.mode')} value={f.mode} onChange={set('mode')} fullWidth options={MODES.map((m) => ({ value: m, label: t(`bio.mode_${m}`) }))} />
          {(f.mode === 'nucleic' || f.mode === 'purity' || f.mode === 'oligo') && <FieldControl kind="number" label={t('bio.a260')} value={f.a260} onChange={set('a260')} min="0" hint={t('bio.a260Hint')} fullWidth />}
          {f.mode === 'nucleic' && (
            <>
              <FieldControl kind="select" id="bio-type" label={t('bio.nucleicType')} value={f.naType} onChange={set('naType')} fullWidth options={NA_TYPES.map((k) => ({ value: k, label: `${t(`bio.na_${k}`)} — ${EXTINCTION[k]}` }))} />
              <FieldControl kind="number" label={t('bio.pathCm')} value={f.pathCm} onChange={set('pathCm')} min="0" hint={t('bio.pathCmHint')} />
              <FieldControl kind="number" label={t('bio.dilution')} value={f.dilution} onChange={set('dilution')} min="0" hint={t('bio.dilutionHint')} />
            </>
          )}
          {f.mode === 'purity' && (<><FieldControl kind="number" label={t('bio.a280')} value={f.a280} onChange={set('a280')} min="0" /><FieldControl kind="number" label={t('bio.a230')} value={f.a230} onChange={set('a230')} min="0" /></>)}
          {f.mode === 'dilution' && (<>
            <StockPicker id="bio-stock-picker" items={inventory} bottle={selectedBottle} onChange={(id) => {
              setBottleId(id);
              const bottle = inventory.find((item) => item.id === id);
              if (bottle?.stockConc) set('stockConc')(String(bottle.stockConc));
            }} />
            <FieldControl kind="number" label={t('bio.stockConc')} value={f.stockConc} onChange={(value) => {
              setBottleId('');
              set('stockConc')(value);
            }} min="0" />
            <FieldControl kind="number" label={t('bio.targetConc')} value={f.targetConc} onChange={set('targetConc')} min="0" unit={selectedBottle?.stockConc ? 'mol/L' : undefined} />
            <FieldControl kind="number" label={t('bio.finalVol')} value={f.finalVol} onChange={set('finalVol')} min="0" fullWidth />
          </>)}
          {f.mode === 'oligo' && <FieldControl kind="text" id="bio-seq" label={t('bio.sequence')} value={f.sequence} onChange={set('sequence')} placeholder="ATGCGTACGTAGCTAGCTAG" hint={t('bio.sequenceHint')} fullWidth />}
          {f.mode === 'seeding' && (<><FieldControl kind="number" label={t('bio.stockDensity')} value={f.stockDensity} onChange={set('stockDensity')} min="0" hint={t('bio.densityHint')} /><FieldControl kind="number" label={t('bio.targetDensity')} value={f.targetDensity} onChange={set('targetDensity')} min="0" /><FieldControl kind="number" label={t('bio.cultureVol')} value={f.cultureVol} onChange={set('cultureVol')} min="0" fullWidth /></>)}
          {f.mode === 'doubling' && (<><FieldControl kind="number" label={t('bio.cells0')} value={f.cells0} onChange={set('cells0')} min="0" /><FieldControl kind="number" label={t('bio.cells1')} value={f.cells1} onChange={set('cells1')} min="0" /><FieldControl kind="number" label={t('bio.hours')} value={f.hours} onChange={set('hours')} min="0" fullWidth /></>)}
          {f.mode === 'centrifuge' && (<><FieldControl kind="number" label={t('bio.rpm')} value={f.rpm} onChange={set('rpm')} min="0" /><FieldControl kind="number" label={t('bio.radius')} value={f.radius} onChange={set('radius')} min="0" hint={t('bio.radiusHint')} /></>)}
          {f.mode === 'kinetics' && (<><FieldControl kind="textarea" id="bio-points" label={t('bio.kineticsPoints')} value={f.pointsText} onChange={set('pointsText')} rows={5} hint={t('bio.kineticsPointsHint')} fullWidth /><FieldControl kind="number" label={t('bio.kcat')} value={f.kcat} onChange={set('kcat')} min="0" hint={t('bio.kcatHint')} /><FieldControl kind="number" label={t('bio.kmInput')} value={f.km} onChange={set('km')} min="0" /></>)}
          {f.mode === 'ligation' && (<><FieldControl kind="number" label={t('bio.ligationVectorBp')} value={f.vectorBp} onChange={set('vectorBp')} min="1" step="1" /><FieldControl kind="number" label={t('bio.ligationInsertBp')} value={f.insertBp} onChange={set('insertBp')} min="1" step="1" /><FieldControl kind="number" label={t('bio.ligationVectorNg')} value={f.vectorNg} onChange={set('vectorNg')} min="0" hint={t('bio.ligationVectorNgHint')} fullWidth /><FieldControl kind="number" label={t('bio.ligationVectorConc')} value={f.vectorConcNgUl} onChange={set('vectorConcNgUl')} min="0" hint={t('bio.ligationConcOptionalHint')} /><FieldControl kind="number" label={t('bio.ligationInsertConc')} value={f.insertConcNgUl} onChange={set('insertConcNgUl')} min="0" /></>)}
          {f.mode === 'hemo' && (<>
            <FieldControl kind="toggle" label={t('bench.fourSquares')} value={f.countRows.length > 0}
              onChange={(enabled) => set('countRows')(enabled ? Array.from({ length: 4 }, () => ({ live: '', dead: '' })) : [])} fullWidth />
            {f.countRows.length ? f.countRows.map((row, i) => (
              <div className="lc-field--full mix-row" key={i}>
                <span>{i + 1}</span>
                {['live', 'dead'].map((key) => <FieldControl key={key} kind="number"
                  label={key === 'live' ? t('bio.hemoLiveCount') : t('bio.hemoDeadCount')} value={row[key]} min="0" step="1"
                  onChange={(value) => set('countRows')((rows) => rows.map((item, j) => i === j ? { ...item, [key]: value } : item))} />)}
              </div>
            )) : <>
              <FieldControl kind="number" label={t('bio.hemoLiveCount')} value={f.liveCount} onChange={set('liveCount')} min="0" step="1" />
              <FieldControl kind="number" label={t('bio.hemoDeadCount')} value={f.deadCount} onChange={set('deadCount')} min="0" step="1" />
              <FieldControl kind="number" label={t('bio.hemoSquares')} value={f.squares} onChange={set('squares')} min="1" step="1" hint={t('bio.hemoSquaresHint')} />
            </>}
            <FieldControl kind="number" label={t('bio.hemoDilution')} value={f.dilutionFactor} onChange={set('dilutionFactor')} min="0" hint={t('bio.hemoDilutionHint')} />
            <FieldControl kind="number" label={t('bio.hemoTotalVolume')} value={f.totalVolumeMl} onChange={set('totalVolumeMl')} min="0" hint={t('bio.hemoTotalVolumeHint')} fullWidth />
          </>)}
          {f.mode === 'primerTm' && <BioPrimerFields forward={f.forward} setForward={set('forward')} reverse={f.reverse} setReverse={set('reverse')} oligoConcNm={f.oligoConcNm} setOligoConcNm={set('oligoConcNm')} naMm={f.naMm} setNaMm={set('naMm')} />}
          {f.mode === 'protein' && <BioProteinFields protSeq={f.protSeq} setProtSeq={set('protSeq')} protReduced={f.protReduced} setProtReduced={set('protReduced')} protA280={f.protA280} setProtA280={set('protA280')} protPath={f.protPath} setProtPath={set('protPath')} protDil={f.protDil} setProtDil={set('protDil')} />}
          {f.mode === 'qpcr' && <BioQpcrFields targetEff={f.qpcrTargetEff} setTargetEff={setTargetEff} refEff={f.qpcrRefEff} setRefEff={setRefEff} ctrlTarget={f.qpcrCtrlTarget} setCtrlTarget={set('qpcrCtrlTarget')} ctrlRef={f.qpcrCtrlRef} setCtrlRef={set('qpcrCtrlRef')} samples={f.qpcrSamples} setSamples={set('qpcrSamples')} />}
          {f.mode === 'gibson' && <BioGibsonFields kit={f.gibsonKit} setKit={set('gibsonKit')} totalVol={f.gibsonTotalVol} setTotalVol={set('gibsonTotalVol')} vecPmol={f.gibsonVecPmol} setVecPmol={set('gibsonVecPmol')} vecLen={f.gibsonVecLen} setVecLen={set('gibsonVecLen')} vecConc={f.gibsonVecConc} setVecConc={set('gibsonVecConc')} inserts={f.gibsonInserts} setInserts={set('gibsonInserts')} />}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {shown?.mode === 'nucleic' && (
          <ResultCard title={t('bio.mode_nucleic')} value={fmtSci(shown.concNgPerUl, 4)} raw={shown.concNgPerUl} unit="ng/µL" uncertainty={measured?.uncText || undefined} note={t('bio.nucleicNote', { k: shown.coefficient, type: t(`bio.na_${f.naType}`) })} rows={[{ label: t('bio.concUgMl'), value: fmtSci(shown.concUgPerMl, 4), unit: 'µg/mL', raw: shown.concUgPerMl }, { label: t('bio.coefficient'), value: `${shown.coefficient} µg/mL per A260`, raw: shown.coefficient }]} onSave={run} locale={locale}>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            {uncOpen && (
              <UncertaintyBudget
                className="unc-panel" defaultOpen locale={locale} combinedRelative={budget?.relative ?? NaN}
                sources={budget ? [{ id: 'instrument', label: t('unc.uncBioConc'), value: budget.value, standardUnc: budget.unc, unit: 'ng/µL' }] : []}
                controls={<div className="lc-form-grid"><FieldControl kind="select" label={t('unc.uncBioInstrument')} value={f.instrument} onChange={set('instrument')} fullWidth options={[{ value: 'pedestal', label: t('unc.uncBioPedestal') }, { value: 'cuvette', label: t('unc.uncBioCuvette') }]} /></div>}
              />
            )}
          </ResultCard>
        )}
        {shown?.mode === 'purity' && <ResultCard title={t('bio.mode_purity')} value={shown.ratio260280 === null ? '—' : fmt(shown.ratio260280, 3)} raw={shown.ratio260280 ?? undefined} unit="A260/A280" note={t(`bio.verdict_${shown.verdict}`)} rows={[{ label: t('bio.ratio260230'), value: shown.ratio260230 === null ? '—' : fmt(shown.ratio260230, 3), raw: shown.ratio260230 ?? undefined }]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'dilution' && (
          <ResultCard title={t('bio.mode_dilution')} value={fmtSci(shown.sampleUl, 4)} raw={shown.sampleUl} unit="µL"
            note={t('bio.dilutionNote', { diluent: fmtSci(shown.diluentUl, 4), total: fmtSci(shown.totalUl, 4) })}
            rows={[
              { label: t('bio.diluent'), value: fmtSci(shown.diluentUl, 4), unit: 'µL', raw: shown.diluentUl },
              { label: t('bio.fold'), value: `1 : ${fmtSci(shown.fold, 4)}`, raw: shown.fold },
            ]}
            onSave={run} locale={locale}>
            <StockDeduction allowed={canDeduct && Boolean(selectedBottle?.stockConc)} bottle={selectedBottle} amount={shown.sampleUl / 1000} unit="mL" run={run} />
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'oligo' && <ResultCard title={t('bio.mode_oligo')} value={fmt(shown.nmolPerUl, 4)} raw={shown.nmolPerUl} unit="nmol/µL" note={t('bio.oligoNote', { m: fmt(shown.molarMass, 2) })} rows={[{ label: t('bio.concUgMl'), value: fmtSci(shown.ugPerMl, 4), unit: 'µg/mL', raw: shown.ugPerMl }, { label: t('bio.gc'), value: `${fmt(shown.gc * 100, 1)} %`, raw: shown.gc * 100 }]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'seeding' && <ResultCard title={t('bio.mode_seeding')} value={fmt(shown.volumeUl, 4)} raw={shown.volumeUl} unit="µL" note={t('bio.seedingNote', { cells: fmtSci(shown.cellsNeeded, 4), vol: fmt(n(f.cultureVol), 3) })} rows={[{ label: t('bio.dilutionFold'), value: `1 : ${fmt(shown.dilution, 4)}`, raw: shown.dilution }]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'doubling' && <ResultCard title={t('bio.mode_doubling')} value={shown.doublingTimeH === Infinity ? '∞' : fmt(shown.doublingTimeH, 3)} raw={Number.isFinite(shown.doublingTimeH) ? shown.doublingTimeH : undefined} unit="h" note={t('bio.doublingNote', { n: fmt(shown.doublings, 3) })} rows={[{ label: t('bio.doublings'), value: fmt(shown.doublings, 3), raw: shown.doublings }, { label: t('bio.ratePerH'), value: `${fmt(shown.ratePerH, 4)} /h`, raw: shown.ratePerH }]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'centrifuge' && <ResultCard title={t('bio.mode_centrifuge')} value={fmtSci(shown.rcf, 4)} raw={shown.rcf} unit="× g" note={t('bio.rcfNote', { rpm: fmt(n(f.rpm), 0), radius: fmt(n(f.radius), 3) })} rows={[{ label: t('bio.kFactor'), value: fmt(shown.k, 0), raw: shown.k }, { label: t('bio.timeAtRcf'), value: `${fmt(shown.k / 10000, 3)} min @ 10 000 × g` }]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'kinetics' && (
          <ResultCard title={t('bio.mode_kinetics')} value={fmt(shown.vmax, 4)} raw={shown.vmax} unit="Vmax" warning={shown.diffusionLimited ? t('bio.diffusionLimited') : null} note={t('bio.kineticsNote', { n: shown.points, r2: fmt(shown.r2, 4) })} rows={[{ label: t('bio.km'), value: fmt(shown.km, 4), raw: shown.km }, { label: t('bio.kcatOverKm'), value: `${fmtSci(shown.efficiency, 4)} M⁻¹s⁻¹`, raw: shown.efficiency }, { label: t('bio.r2'), value: fmt(shown.r2, 4), raw: shown.r2 }]} onSave={run} locale={locale}>
            <InstrumentPlot spec={kineticsPlotSpec(parsePoints(f.pointsText), shown, t)} locale={locale} />
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'ligation' && (() => {
          const hasV = shown.rows.some((r) => r.vectorUl != null), hasI = shown.rows.some((r) => r.insertUl != null);
          return (
            <ResultCard
              title={t('bio.mode_ligation')}
              value={fmtSci(shown.vectorPmol, 4)}
              raw={shown.vectorPmol}
              unit="pmol"
              note={t('bio.ligationNote', { bp: fmt(shown.vectorBp, 0), ng: fmtSci(shown.vectorNg, 2) })}
              rows={[
                { label: t('bio.ligationInsertBp'), value: `${fmt(shown.insertBp, 0)} bp`, raw: shown.insertBp },
                ...(hasV ? [{ label: t('bio.ligationVectorVol'), value: fmtSci(shown.rows[0].vectorUl, 2), unit: 'µL', raw: shown.rows[0].vectorUl }] : []),
              ]}
              onSave={run}
              locale={locale}
            >
              <FieldControl kind="chips" label={t('bio.ligationColRatio')} value={f.ratioPreset} onChange={set('ratioPreset')}
                options={[3, 5].map((ratio) => ({ value: String(ratio), label: `1:${ratio}` }))} />
              <table className="series-table">
                <thead><tr><th>{t('bio.ligationColRatio')}</th><th>{t('bio.ligationColInsertNg')}</th><th>{t('bio.ligationColInsertPmol')}</th>{hasV && <th>{t('bio.ligationColVectorUl')}</th>}{hasI && <th>{t('bio.ligationColInsertUl')}</th>}</tr></thead>
                <tbody>
                  {shown.rows.map((r) => (
                    <tr key={r.ratio}>
                      <th scope="row">{`${r.ratio}:1`}</th>
                      <td className="mono">{`${fmtSci(r.insertNg, 2)} ng`}</td>
                      <td className="mono">{`${fmtSci(r.insertPmol, 4)} pmol`}</td>
                      {hasV && <td className="mono">{r.vectorUl != null ? `${fmtSci(r.vectorUl, 2)} µL` : '—'}</td>}
                      {hasI && <td className="mono">{r.insertUl != null ? `${fmtSci(r.insertUl, 2)} µL` : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
          );
        })()}
        {shown?.mode === 'hemo' && (
          <ResultCard
            title={t('bio.mode_hemo')} value={fmtSci(shown.livePerMl, 4)} raw={shown.livePerMl} unit="cells/mL"
            warning={shown.viabilityPct < 70 ? t('bio.hemoLowViability', { pct: fmt(shown.viabilityPct, 1) }) : null}
            note={t('bio.hemoNote', { viability: fmt(shown.viabilityPct, 1), counted: fmt(shown.totalCounted, 0) })}
            rows={[{ label: t('bio.hemoTotalPerMl'), value: fmtSci(shown.totalPerMl, 4), unit: 'cells/mL', raw: shown.totalPerMl }, { label: t('bio.hemoDeadPerMl'), value: fmtSci(shown.deadPerMl, 4), unit: 'cells/mL', raw: shown.deadPerMl }, { label: t('bio.hemoViability'), value: `${fmt(shown.viabilityPct, 1)}%`, raw: shown.viabilityPct }, ...(shown.totalLiveCells != null ? [{ label: t('bio.hemoTotalLive'), value: fmtSci(shown.totalLiveCells, 4), unit: 'cells', raw: shown.totalLiveCells }] : [])]}
            onSave={run} locale={locale}
          >
            <div><span className={`inv-badge ${shown.viabilityPct >= 90 ? 'is-ok' : shown.viabilityPct >= 70 ? 'is-expiring' : 'is-expired'}`}>{shown.viabilityPct >= 90 ? <Icons.check /> : <Icons.warning />}<span>{t(shown.viabilityPct >= 90 ? 'bio.hemoStatusHealthy' : shown.viabilityPct >= 70 ? 'bio.hemoStatusFair' : 'bio.hemoStatusPoor')}</span></span></div>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'hemo' && <CellPlatePlanner livePerMl={shown.livePerMl} initial={restored?.plateSetup}
          onSave={(plateSetup, plate) => {
            const inputs = { ...live.entry.inputs, plateSetup };
            const outputs = { ...live.entry.outputs, plate };
            saveRecord({ kind: 'bio', inputs, outputs, summary: recordSummary({ kind: 'bio', inputs, outputs }, t) });
          }} />}
        {shown?.mode === 'primerTm' && <BioPrimerResults shown={shown} onSave={run} />}
        {shown?.mode === 'protein' && <BioProteinResults shown={shown} protSeq={f.protSeq} protPath={f.protPath} protDil={f.protDil} onSave={run} theme={theme} />}
        {shown?.mode === 'qpcr' && <BioQpcrResults shown={shown} onSave={run} theme={theme} />}
        {shown?.mode === 'gibson' && <BioGibsonResults shown={shown} onSave={run} theme={theme} />}
        {!shown && !err && <div className="lc-empty"><ApparatusArt tab="bio" size={56} /></div>}
      </WorkbenchOutput>
    </Workbench>
  );
}

function kineticsPlotSpec(points, fit, t) {
  let max = 0;
  for (const { s } of points) max = Math.max(max, s);
  const rate = (s) => (fit.vmax * s) / (fit.km + s);
  const extent = max * 1.08;
  const referenceLines = [{ axis: 'y', value: fit.vmax, label: 'Vmax' }];
  if (fit.km <= extent) referenceLines.push({ axis: 'x', value: fit.km, label: `Km ${fmtSci(fit.km, 4)}` });
  return {
    title: t('bio.mode_kinetics'), xLabel: t('bio.axisSubstrate'), yLabel: t('bio.axisRate'),
    xDomain: [0, extent], referenceLines,
    series: [
      { id: 'fit', label: t('uiV3.kineticsFitted'), data: Array.from({ length: 161 }, (_, i) => {
        const x = i * extent / 160;
        return { x, y: rate(x) };
      }) },
      { id: 'samples', label: t('uiV3.kineticsObserved'), kind: 'scatter',
        data: points.map(({ s, v }) => ({ x: s, y: v, residualTo: rate(s) })) },
    ],
  };
}

export function parsePoints(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const p = l.split(/[,\t;]+|\s+/).filter(Boolean);
    return { s: Number(p[0]), v: Number(p[1]) };
  }).filter((p) => Number.isFinite(p.s) && Number.isFinite(p.v));
}

function parseCtList(text) {
  return String(text ?? '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean).map(Number);
}
