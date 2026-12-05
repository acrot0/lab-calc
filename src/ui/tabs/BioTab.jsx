import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  EXTINCTION, nucleicAcidConc, purityRatios, dilutionToTarget, oligoConc,
  seedingVolume, doublingTime, centrifuge, kFactor,
  michaelisMenten, catalyticEfficiency, ligationRatio, hemocytometer, primerPairTm,
  proteinParams, qpcrRelative, gibsonAssembly,
} from '../../calc/bio.mjs';
import { loadActivePipettes } from '../../calc/pipette.mjs';
import { NumField, Result, Warn, Err } from '../components/Fields.jsx';
import { UncertaintyPanel, Contribution } from '../components/UncertaintyPanel.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { Icons } from '../icons.jsx';
import KineticsPlot from '../components/KineticsPlot.jsx';
import { nucleicAcidInstrumentUncertainty } from '../../calc/instruments.mjs';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';
import { BioPrimerFields, BioPrimerResults } from './bio/BioPrimerSection.jsx';
import { DEFAULT_PROTEIN_SEQ, BioProteinFields, BioProteinResults } from './bio/BioProteinSection.jsx';
import { DEFAULT_QPCR_SAMPLES, BioQpcrFields, BioQpcrResults } from './bio/BioQpcrSection.jsx';
import { DEFAULT_GIBSON_INSERTS, BioGibsonFields, BioGibsonResults } from './bio/BioGibsonSection.jsx';

/**
 * Molecular biology: the nine calculations a wet lab does every day.
 *
 * Grouped into one tab with a mode selector rather than nine tabs. The rail is
 * already fifteen entries and a sixteenth would make it a menu; these also
 * share inputs — a dilution is the same dilution whether the answer wanted was
 * a volume or a concentration — so switching mode keeps what was typed.
 *
 * Each mode names its own units on every field, because that is where the
 * errors are: a concentration in ng/µL and one in µg/mL differ by a thousand,
 * and a field that does not say which is a field that gets both.
 */
const MODES = [
  'nucleic', 'purity', 'dilution', 'oligo', 'seeding', 'doubling',
  'centrifuge', 'kinetics', 'ligation', 'hemo', 'primerTm',
  'protein', 'qpcr', 'gibson',
];

/** Which nucleic acid types offer a coefficient, in the order a menu should list them. */
const NA_TYPES = ['dsDNA', 'rna', 'ssDNA', 'oligo'];

function hasValues(...vals) {
  return vals.every((v) => String(v ?? '').trim() !== '');
}

export default function BioTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(
    restored?.forward !== undefined && !restored?.mode
      ? 'primerTm'
      : (restored?.mode ?? 'nucleic'),
  );

  // Nucleic acid
  const [a260, setA260] = useState(restored?.a260 != null ? String(restored.a260) : '0.85');
  const [naType, setNaType] = useState(restored?.naType ?? 'dsDNA');
  const [pathCm, setPathCm] = useState(restored?.pathCm != null ? String(restored.pathCm) : '1');
  const [dilution, setDilution] = useState(restored?.dilution != null ? String(restored.dilution) : '1');

  // Purity
  const [a280, setA280] = useState(restored?.a280 != null ? String(restored.a280) : '0.47');
  const [a230, setA230] = useState(restored?.a230 != null ? String(restored.a230) : '0.4');

  // Dilution
  const [stockConc, setStockConc] = useState(restored?.stockConc != null ? String(restored.stockConc) : '1000');
  const [finalVol, setFinalVol] = useState(restored?.finalVol != null ? String(restored.finalVol) : '100');
  const [targetConc, setTargetConc] = useState(restored?.targetConc != null ? String(restored.targetConc) : '10');

  // Oligo
  const [sequence, setSequence] = useState(restored?.sequence ?? 'ATGCGTACGTAGCTAGCTAG');

  // Seeding
  const [stockDensity, setStockDensity] = useState(restored?.stockDensity != null ? String(restored.stockDensity) : '1000000');
  const [targetDensity, setTargetDensity] = useState(restored?.targetDensity != null ? String(restored.targetDensity) : '100000');
  const [cultureVol, setCultureVol] = useState(restored?.cultureVol != null ? String(restored.cultureVol) : '10');

  // Doubling
  const [cells0, setCells0] = useState(restored?.cells0 != null ? String(restored.cells0) : '100000');
  const [cells1, setCells1] = useState(restored?.cells1 != null ? String(restored.cells1) : '800000');
  const [hours, setHours] = useState(restored?.hours != null ? String(restored.hours) : '48');

  // Centrifuge
  const [radius, setRadius] = useState(restored?.radius != null ? String(restored.radius) : '10');
  const [rpm, setRpm] = useState(restored?.rpm != null ? String(restored.rpm) : '12000');

  // Kinetics
  const [kcat, setKcat] = useState(restored?.kcat != null ? String(restored.kcat) : '100');
  const [km, setKm] = useState(restored?.km != null ? String(restored.km) : '0.05');
  const [pointsText, setPointsText] = useState(
    restored?.pointsText ?? '0.5,2.5\n1,5\n2,6.7\n5,7.1\n10,8.3',
  );

  // DNA ligation molar ratio
  const [vectorBp, setVectorBp] = useState(restored?.vectorBp != null ? String(restored.vectorBp) : '4000');
  const [insertBp, setInsertBp] = useState(restored?.insertBp != null ? String(restored.insertBp) : '1000');
  const [vectorNg, setVectorNg] = useState(restored?.vectorNg != null ? String(restored.vectorNg) : '50');
  const [vectorConcNgUl, setVectorConcNgUl] = useState(restored?.vectorConcNgUl != null ? String(restored.vectorConcNgUl) : '');
  const [insertConcNgUl, setInsertConcNgUl] = useState(restored?.insertConcNgUl != null ? String(restored.insertConcNgUl) : '');

  // Hemocytometer cell counting
  const [liveCount, setLiveCount] = useState(restored?.liveCount != null ? String(restored.liveCount) : '120');
  const [deadCount, setDeadCount] = useState(restored?.deadCount != null ? String(restored.deadCount) : '8');
  const [squares, setSquares] = useState(restored?.squares != null ? String(restored.squares) : '4');
  const [dilutionFactor, setDilutionFactor] = useState(restored?.dilutionFactor != null ? String(restored.dilutionFactor) : '2');
  const [totalVolumeMl, setTotalVolumeMl] = useState(restored?.totalVolumeMl != null ? String(restored.totalVolumeMl) : '');

  // Primer pair Tm (SantaLucia 1998 + Owczarzy 2004)
  const [forward, setForward] = useState(restored?.forward ?? 'GTAAAACGACGGCCAGT');
  const [reverse, setReverse] = useState(restored?.reverse ?? '');
  const [oligoConcNm, setOligoConcNm] = useState(
    restored?.oligoConcNm != null ? String(restored.oligoConcNm) : '250',
  );
  const [naMm, setNaMm] = useState(restored?.naMm != null ? String(restored.naMm) : '50');

  // Protein parameters (ExPASy ProtParam + Pace 1995 A280)
  const [protSeq, setProtSeq] = useState(
    restored?.mode === 'protein' && restored?.sequence != null
      ? String(restored.sequence)
      : (restored?.protSeq ?? DEFAULT_PROTEIN_SEQ),
  );
  const [protA280, setProtA280] = useState(
    restored?.mode === 'protein'
      ? (restored.a280 != null ? String(restored.a280) : '')
      : '0.65',
  );
  const [protPath, setProtPath] = useState(
    restored?.mode === 'protein' && restored?.pathCm != null ? String(restored.pathCm) : '1',
  );
  const [protDil, setProtDil] = useState(
    restored?.mode === 'protein' && restored?.dilution != null ? String(restored.dilution) : '1',
  );
  const [protReduced, setProtReduced] = useState(
    restored?.mode === 'protein' ? Boolean(restored?.reduced) : false,
  );

  // qPCR relative quantification (Pfaffl 2001 + Livak 2^-ddCt)
  const [qpcrTargetEff, setQpcrTargetEff] = useState(
    restored?.mode === 'qpcr' && restored?.targetEff != null ? String(restored.targetEff) : '1.95',
  );
  const [qpcrRefEff, setQpcrRefEff] = useState(
    restored?.mode === 'qpcr' && restored?.refEff != null ? String(restored.refEff) : '2.00',
  );
  const [qpcrCtrlTarget, setQpcrCtrlTarget] = useState(
    restored?.mode === 'qpcr' && Array.isArray(restored?.controlTargetCt)
      ? restored.controlTargetCt.join(', ')
      : '24.2, 24.4, 24.1',
  );
  const [qpcrCtrlRef, setQpcrCtrlRef] = useState(
    restored?.mode === 'qpcr' && Array.isArray(restored?.controlRefCt)
      ? restored.controlRefCt.join(', ')
      : '18.5, 18.4, 18.6',
  );
  const [qpcrSamples, setQpcrSamples] = useState(() => {
    if (restored?.mode === 'qpcr' && Array.isArray(restored?.samples) && restored.samples.length > 0) {
      return restored.samples.map((s, idx) => ({
        name: s?.name ?? `Sample ${idx + 1}`,
        targetCt: Array.isArray(s?.targetCt) ? s.targetCt.join(', ') : String(s?.targetCt ?? ''),
        refCt: Array.isArray(s?.refCt) ? s.refCt.join(', ') : String(s?.refCt ?? ''),
      }));
    }
    return DEFAULT_QPCR_SAMPLES;
  });

  // Gibson Assembly / NEBuilder HiFi multi-fragment DNA assembly
  const [gibsonKit, setGibsonKit] = useState(
    restored?.mode === 'gibson' && (restored?.kit === 'nebuilder' || restored?.kit === 'gibson')
      ? restored.kit
      : 'nebuilder',
  );
  const [gibsonTotalVol, setGibsonTotalVol] = useState(
    restored?.mode === 'gibson' && restored?.totalVolumeUl != null ? String(restored.totalVolumeUl) : '20',
  );
  const [gibsonVecLen, setGibsonVecLen] = useState(
    restored?.mode === 'gibson' && restored?.vectorLengthBp != null ? String(restored.vectorLengthBp) : '5000',
  );
  const [gibsonVecConc, setGibsonVecConc] = useState(
    restored?.mode === 'gibson' && restored?.vectorConcNgUl != null ? String(restored.vectorConcNgUl) : '50',
  );
  const [gibsonVecPmol, setGibsonVecPmol] = useState(
    restored?.mode === 'gibson' && restored?.vectorPmol != null ? String(restored.vectorPmol) : '0.05',
  );
  const [gibsonInserts, setGibsonInserts] = useState(() => {
    if (restored?.mode === 'gibson' && Array.isArray(restored?.inserts) && restored.inserts.length > 0) {
      return restored.inserts.slice(0, 5).map((ins, idx) => ({
        name: ins?.name ?? `Insert ${idx + 1}`,
        lengthBp: ins?.lengthBp != null ? String(ins.lengthBp) : '',
        concNgUl: ins?.concNgUl != null ? String(ins.concNgUl) : '',
        ratio: ins?.ratio != null ? String(ins.ratio) : '',
      }));
    }
    return DEFAULT_GIBSON_INSERTS;
  });
  const [activePipettes, setActivePipettes] = useState(() => loadActivePipettes());

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncPipettes = () => setActivePipettes(loadActivePipettes());
    const onStorage = (e) => {
      if (!e.key || e.key === 'lab-calc:pipettes') syncPipettes();
    };
    window.addEventListener('lab-calc:pipettes-change', syncPipettes);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('lab-calc:pipettes-change', syncPipettes);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');

  /*
   * Which instrument read the A260, collapsed by default.
   *
   * The two classes differ by a factor of six in the uncertainty they carry —
   * 3% against 0.5% — and a tab that reports a concentration without saying
   * which one produced it is quoting a number whose trustworthiness is not on
   * screen. The default is the pedestal, because that is what a modern
   * molecular-biology bench actually has.
   */
  const [uncOpen, setUncOpen] = useState(false);
  const [instrument, setInstrument] = useState('pedestal');

  const computeBioEntry = useCallback((strict = false) => {
    let kind = 'bio';
    let inputs;
    let r;

    if (mode === 'nucleic') {
      if (!strict && !hasValues(a260, pathCm, dilution)) return null;
      inputs = { mode, a260: n(a260), naType, pathCm: n(pathCm), dilution: n(dilution) };
      r = nucleicAcidConc(n(a260), naType, n(pathCm), n(dilution));
    } else if (mode === 'purity') {
      if (!strict && !hasValues(a260, a280, a230)) return null;
      inputs = { mode, a260: n(a260), a280: n(a280), a230: n(a230) };
      r = purityRatios(n(a260), n(a280), n(a230));
    } else if (mode === 'dilution') {
      if (!strict && !hasValues(stockConc, finalVol, targetConc)) return null;
      inputs = { mode, stockConc: n(stockConc), finalVol: n(finalVol), targetConc: n(targetConc) };
      r = dilutionToTarget(n(stockConc), n(finalVol), n(targetConc));
    } else if (mode === 'oligo') {
      if (!strict && !hasValues(a260, sequence)) return null;
      inputs = { mode, a260: n(a260), sequence };
      r = oligoConc(n(a260), sequence);
    } else if (mode === 'seeding') {
      if (!strict && !hasValues(stockDensity, targetDensity, cultureVol)) return null;
      inputs = { mode, stockDensity: n(stockDensity), targetDensity: n(targetDensity), cultureVol: n(cultureVol) };
      r = seedingVolume(n(stockDensity), n(targetDensity), n(cultureVol));
    } else if (mode === 'doubling') {
      if (!strict && !hasValues(cells0, cells1, hours)) return null;
      inputs = { mode, cells0: n(cells0), cells1: n(cells1), hours: n(hours) };
      r = doublingTime(n(cells0), n(cells1), n(hours));
    } else if (mode === 'centrifuge') {
      if (!strict && !hasValues(radius, rpm)) return null;
      inputs = { mode, radius: n(radius), rpm: n(rpm) };
      const c = centrifuge(n(rpm), n(radius), 'rpm');
      r = { ...c, k: kFactor(n(radius)).k };
    } else if (mode === 'ligation') {
      if (!strict && !hasValues(vectorBp, insertBp, vectorNg)) return null;
      const vConc = String(vectorConcNgUl).trim() === '' ? null : n(vectorConcNgUl);
      const iConc = String(insertConcNgUl).trim() === '' ? null : n(insertConcNgUl);
      inputs = {
        mode,
        vectorBp: n(vectorBp),
        insertBp: n(insertBp),
        vectorNg: n(vectorNg),
        vectorConcNgUl: vConc,
        insertConcNgUl: iConc,
      };
      r = ligationRatio(inputs);
    } else if (mode === 'hemo') {
      if (!strict && !hasValues(liveCount, squares, dilutionFactor)) return null;
      const dead = String(deadCount).trim() === '' ? 0 : n(deadCount);
      const volMl = String(totalVolumeMl).trim() === '' ? null : n(totalVolumeMl);
      inputs = {
        mode,
        liveCount: n(liveCount),
        deadCount: dead,
        squares: n(squares),
        dilutionFactor: n(dilutionFactor),
        totalVolumeMl: volMl,
      };
      r = hemocytometer(inputs);
    } else if (mode === 'primerTm') {
      if (!strict && !hasValues(forward, oligoConcNm, naMm)) return null;
      kind = 'primerTm';
      const hasRev = String(reverse).trim() !== '';
      inputs = {
        forward: forward.trim(),
        ...(hasRev ? { reverse: reverse.trim() } : {}),
        oligoConcNm: n(oligoConcNm),
        naMm: n(naMm),
      };
      r = primerPairTm(inputs);
    } else if (mode === 'protein') {
      const seqStr = String(protSeq ?? '');
      const hasA280 = String(protA280 ?? '').trim() !== '';
      if (!strict && !seqStr.trim()) return null;
      if (!strict && hasA280 && !hasValues(protPath, protDil)) return null;
      const a280Val = hasA280 ? n(protA280) : null;
      const pathVal = hasA280 ? n(protPath) : (String(protPath).trim() === '' ? 1 : n(protPath));
      const dilVal = hasA280 ? n(protDil) : (String(protDil).trim() === '' ? 1 : n(protDil));
      inputs = {
        mode,
        sequence: seqStr,
        a280: a280Val,
        pathCm: pathVal,
        dilution: dilVal,
        reduced: protReduced,
      };
      r = proteinParams(inputs);
    } else if (mode === 'qpcr') {
      if (!strict && (
        !hasValues(qpcrTargetEff, qpcrRefEff, qpcrCtrlTarget, qpcrCtrlRef)
        || qpcrSamples.length === 0
        || qpcrSamples.some((s) => !hasValues(s.targetCt, s.refCt))
      )) {
        return null;
      }
      inputs = {
        mode,
        targetEff: n(qpcrTargetEff),
        refEff: n(qpcrRefEff),
        controlTargetCt: parseCtList(qpcrCtrlTarget),
        controlRefCt: parseCtList(qpcrCtrlRef),
        samples: qpcrSamples.map((s, idx) => ({
          name: String(s.name ?? '').trim() || `Sample ${idx + 1}`,
          targetCt: parseCtList(s.targetCt),
          refCt: parseCtList(s.refCt),
        })),
      };
      r = qpcrRelative(inputs);
    } else if (mode === 'gibson') {
      if (!strict && (
        !hasValues(gibsonTotalVol, gibsonVecLen, gibsonVecConc, gibsonVecPmol)
        || gibsonInserts.length === 0
        || gibsonInserts.some((ins) => !hasValues(ins.lengthBp, ins.concNgUl))
      )) {
        return null;
      }
      inputs = {
        mode,
        kit: gibsonKit,
        totalVolumeUl: n(gibsonTotalVol),
        vectorLengthBp: n(gibsonVecLen),
        vectorConcNgUl: n(gibsonVecConc),
        vectorPmol: n(gibsonVecPmol),
        inserts: gibsonInserts.map((ins, idx) => {
          const ratioStr = String(ins.ratio ?? '').trim();
          return {
            name: String(ins.name ?? '').trim() || `Insert ${idx + 1}`,
            lengthBp: n(ins.lengthBp),
            concNgUl: n(ins.concNgUl),
            ratio: ratioStr === '' ? null : n(ratioStr),
          };
        }),
      };
      r = gibsonAssembly({ ...inputs, pipetteRack: activePipettes });
    } else {
      if (!strict && !hasValues(kcat, km, pointsText)) return null;
      const pts = parsePoints(pointsText);
      inputs = { mode, kcat: n(kcat), km: n(km), points: pts };
      const fit = michaelisMenten(pts);
      r = { ...fit, ...catalyticEfficiency(n(kcat), n(km)) };
    }

    return { kind, mode, inputs, outputs: r };
  }, [
    mode, a260, naType, pathCm, dilution, a280, a230, stockConc, finalVol, targetConc,
    sequence, stockDensity, targetDensity, cultureVol, cells0, cells1, hours, radius, rpm,
    kcat, km, pointsText, vectorBp, insertBp, vectorNg, vectorConcNgUl, insertConcNgUl,
    liveCount, deadCount, squares, dilutionFactor, totalVolumeMl,
    forward, reverse, oligoConcNm, naMm,
    protSeq, protA280, protPath, protDil, protReduced,
    qpcrTargetEff, qpcrRefEff, qpcrCtrlTarget, qpcrCtrlRef, qpcrSamples,
    gibsonKit, gibsonTotalVol, gibsonVecLen, gibsonVecConc, gibsonVecPmol, gibsonInserts, activePipettes,
  ]);

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(
    () => computeBioEntry(false),
    [computeBioEntry],
  );

  const shown = liveResult?.mode === mode ? { mode, ...liveResult.outputs } : null;
  const err = submittedErr ?? (liveError ? errorMessage(liveError, t) : null);

  const budget = useMemo(() => {
    const shownOut = liveResult?.mode === 'nucleic' ? liveResult.outputs : null;
    if (!shownOut || mode !== 'nucleic') return null;
    try {
      return nucleicAcidInstrumentUncertainty({
        concentration: shownOut.concNgPerUl,
        kind: instrument,
      });
    } catch {
      return null;
    }
  }, [liveResult, mode, instrument]);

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
  }, [mode, a260, naType, pathCm, dilution, a280, a230, stockConc, finalVol, targetConc,
    sequence, stockDensity, targetDensity, cultureVol, cells0, cells1, hours, radius, rpm,
    kcat, km, pointsText, vectorBp, insertBp, vectorNg, vectorConcNgUl, insertConcNgUl,
    liveCount, deadCount, squares, dilutionFactor, totalVolumeMl,
    forward, reverse, oligoConcNm, naMm,
    protSeq, protA280, protPath, protDil, protReduced,
    qpcrTargetEff, qpcrRefEff, qpcrCtrlTarget, qpcrCtrlRef, qpcrSamples,
    gibsonKit, gibsonTotalVol, gibsonVecLen, gibsonVecConc, gibsonVecPmol, gibsonInserts]);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (!autoSave || !liveResult?.outputs) return;
    const stamp = JSON.stringify({ kind: liveResult.kind, inputs: liveResult.inputs });
    if (stamp === lastSavedStampRef.current) return;
    lastSavedStampRef.current = stamp;
    onRecord({
      kind: 'bio',
      inputs: liveResult.inputs,
      outputs: liveResult.outputs,
      summary: recordSummary({
        kind: 'bio',
        inputs: liveResult.inputs,
        outputs: liveResult.outputs,
      }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  function run() {
    try {
      const entry = computeBioEntry(true);
      triggerNow();
      setSubmittedErr(null);
      if (!entry) return;
      lastSavedStampRef.current = JSON.stringify({ kind: entry.kind, inputs: entry.inputs });
      onRecord({
        kind: 'bio',
        inputs: entry.inputs,
        outputs: entry.outputs,
        summary: recordSummary({
          kind: 'bio',
          inputs: entry.inputs,
          outputs: entry.outputs,
        }, t),
      });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  /*
   * The worked step for each mode.
   *
   * Not decoration: every one of these is a place a factor of ten hides. The
   * substitution line shows which coefficient was used and what the units were,
   * so a wrong answer is traceable to the number that caused it rather than
   * being an opaque result.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    const k = EXTINCTION[naType];

    if (shown.mode === 'nucleic') {
      return [
        { term: 'c', value: t('common.worked_bioNucleic') },
        {
          term: '',
          value: t('common.worked_bioNucleicStep', {
            a: fmt(n(a260), 4), k: fmt(k, 0), path: fmt(n(pathCm), 3),
            dil: fmtSci(n(dilution), 3), c: fmtSci(shown.concNgPerUl, 4),
          }),
        },
      ];
    }
    if (shown.mode === 'purity') {
      return [
        { term: 'A260/A280', value: t('common.worked_bioRatio280', { r: shown.ratio260280 === null ? '—' : fmt(shown.ratio260280, 3) }) },
        { term: 'A260/A230', value: t('common.worked_bioRatio230', { r: shown.ratio260230 === null ? '—' : fmt(shown.ratio260230, 3) }) },
      ];
    }
    if (shown.mode === 'dilution') {
      return [
        { term: 'V₁', value: t('common.worked_bioDilution') },
        {
          term: '',
          value: t('common.worked_bioDilutionStep', {
            c2: fmtSci(n(targetConc), 4), v2: fmtSci(n(finalVol), 4), c1: fmtSci(n(stockConc), 4),
            v1: fmt(shown.sampleUl, 4),
          }),
        },
      ];
    }
    if (shown.mode === 'oligo') {
      return [
        { term: 'M', value: t('common.worked_bioOligoMass', { m: fmt(shown.molarMass, 2) }) },
        {
          term: '',
          value: t('common.worked_bioOligoStep', {
            a: fmt(n(a260), 4), gc: fmt(shown.gc * 100, 1), c: fmt(shown.nmolPerUl, 4),
          }),
        },
      ];
    }
    if (shown.mode === 'seeding') {
      return [
        { term: 'V', value: t('common.worked_bioSeeding') },
        {
          term: '',
          value: t('common.worked_bioSeedingStep', {
            c2: fmtSci(n(targetDensity), 3), v2: fmt(n(cultureVol), 3), c1: fmtSci(n(stockDensity), 3),
            v: fmt(shown.volumeUl, 3),
          }),
        },
      ];
    }
    if (shown.mode === 'doubling') {
      return [
        { term: 'n', value: t('common.worked_bioDoublings', { n: fmt(shown.doublings, 3) }) },
        {
          term: '',
          value: t('common.worked_bioDoublingStep', {
            c1: fmtSci(n(cells0), 3), c2: fmtSci(n(cells1), 3), h: fmt(n(hours), 3),
            td: shown.doublingTimeH === Infinity ? '∞' : fmt(shown.doublingTimeH, 3),
          }),
        },
      ];
    }
    if (shown.mode === 'centrifuge') {
      return [
        { term: 'RCF', value: t('common.worked_bioRcf') },
        {
          term: '',
          value: t('common.worked_bioRcfStep', {
            r: fmt(n(radius), 3), rpm: fmt(n(rpm), 0), rcf: fmtSci(shown.rcf, 4),
          }),
        },
      ];
    }
    if (shown.mode === 'ligation') {
      const refRow = shown.rows.find((row) => row.ratio === 3) ?? shown.rows[0];
      return [
        {
          term: 'pmol',
          value: t('common.worked_bioLigationVector', {
            ng: fmt(shown.vectorNg, 2),
            bp: fmt(shown.vectorBp, 0),
            pmol: fmtSci(shown.vectorPmol, 4),
          }),
        },
        ...(refRow ? [{
          term: `${refRow.ratio}:1`,
          value: t('common.worked_bioLigationInsert', {
            vectorNg: fmt(shown.vectorNg, 2),
            insertBp: fmt(shown.insertBp, 0),
            vectorBp: fmt(shown.vectorBp, 0),
            ratio: refRow.ratio,
            insertNg: fmt(refRow.insertNg, 2),
          }),
        }] : []),
      ];
    }
    if (shown.mode === 'hemo') {
      return [
        { term: 'cells/mL', value: t('common.worked_bioHemo') },
        {
          term: 'live',
          value: t('common.worked_bioHemoStep', {
            live: fmt(n(liveCount), 0),
            squares: fmt(n(squares), 0),
            dil: fmt(n(dilutionFactor), 2),
            conc: fmtSci(shown.livePerMl, 4),
          }),
        },
        {
          term: '%',
          value: t('common.worked_bioHemoViability', {
            live: fmt(n(liveCount), 0),
            total: fmt(shown.totalCounted, 0),
            pct: fmt(shown.viabilityPct, 1),
          }),
        },
      ];
    }
    if (shown.mode === 'primerTm' || shown.mode === 'protein' || shown.mode === 'qpcr' || shown.mode === 'gibson') {
      return null;
    }
    return [
      { term: 'Vmax', value: t('common.worked_bioVmax', { v: fmt(shown.vmax, 4) }) },
      { term: 'Km', value: t('common.worked_bioKm', { k: fmt(shown.km, 4) }) },
      { term: 'kcat/Km', value: t('common.worked_bioEff', { e: fmtSci(shown.efficiency, 4) }) },
    ];
  }, [shown, naType, a260, pathCm, dilution, targetConc, finalVol, stockConc,
    targetDensity, cultureVol, stockDensity, cells0, cells1, hours, radius, rpm,
    liveCount, squares, dilutionFactor, t]);

  return (
    <Card>
      <div className="field">
        <label htmlFor="bio-mode">{t('bio.mode')}</label>
        <select id="bio-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => <option key={m} value={m}>{t(`bio.mode_${m}`)}</option>)}
        </select>
      </div>

      {/* --- Nucleic acid concentration --- */}
      {(mode === 'nucleic' || mode === 'purity' || mode === 'oligo') && (
        <NumField label={t('bio.a260')} value={a260} onChange={setA260} min="0"
          hint={t('bio.a260Hint')} />
      )}

      {mode === 'nucleic' && (
        <>
          <div className="field">
            <label htmlFor="bio-type">{t('bio.nucleicType')}</label>
            <select id="bio-type" value={naType} onChange={(e) => setNaType(e.target.value)}>
              {NA_TYPES.map((k) => (
                <option key={k} value={k}>{t(`bio.na_${k}`)} — {EXTINCTION[k]}</option>
              ))}
            </select>
          </div>
          <div className="row">
            <NumField label={t('bio.pathCm')} value={pathCm} onChange={setPathCm} min="0"
              hint={t('bio.pathCmHint')} />
            <NumField label={t('bio.dilution')} value={dilution} onChange={setDilution} min="0"
              hint={t('bio.dilutionHint')} />
          </div>
        </>
      )}

      {/* --- Purity --- */}
      {mode === 'purity' && (
        <div className="row">
          <NumField label={t('bio.a280')} value={a280} onChange={setA280} min="0" />
          <NumField label={t('bio.a230')} value={a230} onChange={setA230} min="0" />
        </div>
      )}

      {/* --- Dilution --- */}
      {mode === 'dilution' && (
        <>
          <div className="row">
            <NumField label={t('bio.stockConc')} value={stockConc} onChange={setStockConc} min="0" />
            <NumField label={t('bio.targetConc')} value={targetConc} onChange={setTargetConc} min="0" />
          </div>
          <NumField label={t('bio.finalVol')} value={finalVol} onChange={setFinalVol} min="0" />
        </>
      )}

      {/* --- Oligo --- */}
      {mode === 'oligo' && (
        <div className="field">
          <label htmlFor="bio-seq">{t('bio.sequence')}</label>
          <input
            id="bio-seq"
            type="text"
            value={sequence}
            spellCheck="false"
            placeholder="ATGCGTACGTAGCTAGCTAG"
            onChange={(e) => setSequence(e.target.value)}
            style={{ fontFamily: 'var(--font-num)', letterSpacing: '0.06em' }}
          />
          <div className="hint">{t('bio.sequenceHint')}</div>
        </div>
      )}

      {/* --- Seeding --- */}
      {mode === 'seeding' && (
        <>
          <div className="row">
            <NumField label={t('bio.stockDensity')} value={stockDensity} onChange={setStockDensity} min="0"
              hint={t('bio.densityHint')} />
            <NumField label={t('bio.targetDensity')} value={targetDensity} onChange={setTargetDensity} min="0" />
          </div>
          <NumField label={t('bio.cultureVol')} value={cultureVol} onChange={setCultureVol} min="0" />
        </>
      )}

      {/* --- Doubling time --- */}
      {mode === 'doubling' && (
        <>
          <div className="row">
            <NumField label={t('bio.cells0')} value={cells0} onChange={setCells0} min="0" />
            <NumField label={t('bio.cells1')} value={cells1} onChange={setCells1} min="0" />
          </div>
          <NumField label={t('bio.hours')} value={hours} onChange={setHours} min="0" />
        </>
      )}

      {/* --- Centrifuge --- */}
      {mode === 'centrifuge' && (
        <div className="row">
          <NumField label={t('bio.rpm')} value={rpm} onChange={setRpm} min="0" />
          <NumField label={t('bio.radius')} value={radius} onChange={setRadius} min="0"
            hint={t('bio.radiusHint')} />
        </div>
      )}

      {/* --- Kinetics --- */}
      {mode === 'kinetics' && (
        <>
          <div className="field">
            <label htmlFor="bio-points">{t('bio.kineticsPoints')}</label>
            <textarea
              id="bio-points"
              rows={5}
              value={pointsText}
              spellCheck="false"
              onChange={(e) => setPointsText(e.target.value)}
              style={{ fontFamily: 'var(--font-num)' }}
            />
            <div className="hint">{t('bio.kineticsPointsHint')}</div>
          </div>
          <div className="row">
            <NumField label={t('bio.kcat')} value={kcat} onChange={setKcat} min="0" hint={t('bio.kcatHint')} />
            <NumField label={t('bio.kmInput')} value={km} onChange={setKm} min="0" />
          </div>
        </>
      )}

      {/* --- Ligation --- */}
      {mode === 'ligation' && (
        <>
          <div className="row">
            <NumField label={t('bio.ligationVectorBp')} value={vectorBp} onChange={setVectorBp} min="1" step="1" />
            <NumField label={t('bio.ligationInsertBp')} value={insertBp} onChange={setInsertBp} min="1" step="1" />
          </div>
          <NumField label={t('bio.ligationVectorNg')} value={vectorNg} onChange={setVectorNg} min="0"
            hint={t('bio.ligationVectorNgHint')} />
          <div className="row">
            <NumField label={t('bio.ligationVectorConc')} value={vectorConcNgUl} onChange={setVectorConcNgUl} min="0"
              hint={t('bio.ligationConcOptionalHint')} />
            <NumField label={t('bio.ligationInsertConc')} value={insertConcNgUl} onChange={setInsertConcNgUl} min="0" />
          </div>
        </>
      )}

      {/* --- Hemocytometer --- */}
      {mode === 'hemo' && (
        <>
          <div className="row">
            <NumField label={t('bio.hemoLiveCount')} value={liveCount} onChange={setLiveCount} min="0" step="1" />
            <NumField label={t('bio.hemoDeadCount')} value={deadCount} onChange={setDeadCount} min="0" step="1" />
          </div>
          <div className="row">
            <NumField label={t('bio.hemoSquares')} value={squares} onChange={setSquares} min="1" step="1"
              hint={t('bio.hemoSquaresHint')} />
            <NumField label={t('bio.hemoDilution')} value={dilutionFactor} onChange={setDilutionFactor} min="0"
              hint={t('bio.hemoDilutionHint')} />
          </div>
          <NumField label={t('bio.hemoTotalVolume')} value={totalVolumeMl} onChange={setTotalVolumeMl} min="0"
            hint={t('bio.hemoTotalVolumeHint')} />
        </>
      )}

      {/* --- Primer Tm --- */}
      {mode === 'primerTm' && (
        <BioPrimerFields
          forward={forward}
          setForward={setForward}
          reverse={reverse}
          setReverse={setReverse}
          oligoConcNm={oligoConcNm}
          setOligoConcNm={setOligoConcNm}
          naMm={naMm}
          setNaMm={setNaMm}
        />
      )}

      {/* --- Protein parameters & A280 --- */}
      {mode === 'protein' && (
        <BioProteinFields
          protSeq={protSeq}
          setProtSeq={setProtSeq}
          protReduced={protReduced}
          setProtReduced={setProtReduced}
          protA280={protA280}
          setProtA280={setProtA280}
          protPath={protPath}
          setProtPath={setProtPath}
          protDil={protDil}
          setProtDil={setProtDil}
        />
      )}

      {/* --- qPCR Pfaffl & Livak --- */}
      {mode === 'qpcr' && (
        <BioQpcrFields
          targetEff={qpcrTargetEff}
          setTargetEff={setQpcrTargetEff}
          refEff={qpcrRefEff}
          setRefEff={setQpcrRefEff}
          ctrlTarget={qpcrCtrlTarget}
          setCtrlTarget={setQpcrCtrlTarget}
          ctrlRef={qpcrCtrlRef}
          setCtrlRef={setQpcrCtrlRef}
          samples={qpcrSamples}
          setSamples={setQpcrSamples}
        />
      )}

      {/* --- Gibson Assembly / NEBuilder HiFi --- */}
      {mode === 'gibson' && (
        <BioGibsonFields
          kit={gibsonKit}
          setKit={setGibsonKit}
          totalVol={gibsonTotalVol}
          setTotalVol={setGibsonTotalVol}
          vecPmol={gibsonVecPmol}
          setVecPmol={setGibsonVecPmol}
          vecLen={gibsonVecLen}
          setVecLen={setGibsonVecLen}
          vecConc={gibsonVecConc}
          setVecConc={setGibsonVecConc}
          inserts={gibsonInserts}
          setInserts={setGibsonInserts}
        />
      )}

      <button className="primary" onClick={run} style={{ marginTop: 'var(--s4)' }}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}

      {shown?.mode === 'nucleic' && (
        <>
          <Result
            value={fmtSci(shown.concNgPerUl, 4)}
            unit="ng/µL"
            note={t('bio.nucleicNote', { k: shown.coefficient, type: t(`bio.na_${naType}`) })}
            unc={uncOpen && budget ? {
              ...fmtMeasured(budget.value, budget.unc, { unit: ' ng/µL' }),
              detail: `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%`,
            } : null}
            rows={[
              [t('bio.concUgMl'), `${fmtSci(shown.concUgPerMl, 4)} µg/mL`],
              [t('bio.coefficient'), `${shown.coefficient} µg/mL per A260`],
            ]}
            worked={worked} workedLabel={t('common.worked')}
          />
          <UncertaintyPanel
            open={uncOpen}
            onToggle={() => setUncOpen((v) => !v)}
            budget={budget}
            state={{}}
            intro={t('unc.uncBioIntro')}
            caveats={(
              <>
                <p className="unc-caveat">{t('unc.uncBioNotModelled')}</p>
                <p className="unc-caveat">{t('unc.uncBioCoefficientNote')}</p>
              </>
            )}
            fields={(
              <label className="field">
                <span className="field-label">{t('unc.uncBioInstrument')}</span>
                <select value={instrument} onChange={(e) => setInstrument(e.target.value)}>
                  <option value="pedestal">{t('unc.uncBioPedestal')}</option>
                  <option value="cuvette">{t('unc.uncBioCuvette')}</option>
                </select>
              </label>
            )}
          >
            <Contribution
              label={t('unc.uncBioConc')} value={budget?.value}
              unc={budget?.unc} unit="ng/µL"
            />
          </UncertaintyPanel>
        </>
      )}

      {shown?.mode === 'purity' && (
        <Result
          value={shown.ratio260280 === null ? '—' : fmt(shown.ratio260280, 3)}
          unit="A260/A280"
          note={t(`bio.verdict_${shown.verdict}`)}
          rows={[
            [t('bio.ratio260230'), shown.ratio260230 === null ? '—' : fmt(shown.ratio260230, 3)],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'dilution' && (
        <Result
          value={fmt(shown.sampleUl, 4)}
          unit="µL"
          note={t('bio.dilutionNote', { diluent: fmt(shown.diluentUl, 4), total: fmt(shown.totalUl, 4) })}
          rows={[
            [t('bio.diluent'), `${fmt(shown.diluentUl, 4)} µL`],
            [t('bio.fold'), `1 : ${fmt(shown.fold, 4)}`],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'oligo' && (
        <Result
          value={fmt(shown.nmolPerUl, 4)}
          unit="nmol/µL"
          note={t('bio.oligoNote', { m: fmt(shown.molarMass, 2) })}
          rows={[
            [t('bio.concUgMl'), `${fmtSci(shown.ugPerMl, 4)} µg/mL`],
            [t('bio.gc'), `${fmt(shown.gc * 100, 1)} %`],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'seeding' && (
        <Result
          value={fmt(shown.volumeUl, 4)}
          unit="µL"
          note={t('bio.seedingNote', { cells: fmtSci(shown.cellsNeeded, 4), vol: fmt(n(cultureVol), 3) })}
          rows={[
            [t('bio.dilutionFold'), `1 : ${fmt(shown.dilution, 4)}`],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'doubling' && (
        <Result
          value={shown.doublingTimeH === Infinity ? '∞' : fmt(shown.doublingTimeH, 3)}
          unit="h"
          note={t('bio.doublingNote', { n: fmt(shown.doublings, 3) })}
          rows={[
            [t('bio.doublings'), fmt(shown.doublings, 3)],
            [t('bio.ratePerH'), `${fmt(shown.ratePerH, 4)} /h`],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'centrifuge' && (
        <Result
          value={fmtSci(shown.rcf, 4)}
          unit="× g"
          note={t('bio.rcfNote', { rpm: fmt(n(rpm), 0), radius: fmt(n(radius), 3) })}
          rows={[
            [t('bio.kFactor'), fmt(shown.k, 0)],
            [t('bio.timeAtRcf'), `${fmt(shown.k / 10000, 3)} min @ 10 000 × g`],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'kinetics' && (
        <Result
          value={fmt(shown.vmax, 4)}
          unit="Vmax"
          note={t('bio.kineticsNote', { n: shown.points, r2: fmt(shown.r2, 4) })}
          rows={[
            [t('bio.km'), fmt(shown.km, 4)],
            [t('bio.kcatOverKm'), `${fmtSci(shown.efficiency, 4)} M⁻¹s⁻¹`],
            [t('bio.r2'), fmt(shown.r2, 4)],
          ]}
          worked={worked} workedLabel={t('common.worked')}
        />
      )}

      {shown?.mode === 'kinetics' && (
        <KineticsPlot
          points={parsePoints(pointsText)}
          fit={shown}
          theme={theme}
        />
      )}

      {shown?.mode === 'kinetics' && shown.diffusionLimited && (
        <Warn>{t('bio.diffusionLimited')}</Warn>
      )}

      {shown?.mode === 'ligation' && (() => {
        const hasVectorVol = shown.rows.some((row) => row.vectorUl != null);
        const hasInsertVol = shown.rows.some((row) => row.insertUl != null);
        return (
          <div>
            <Result
              value={fmtSci(shown.vectorPmol, 4)}
              unit="pmol"
              note={t('bio.ligationNote', { bp: fmt(shown.vectorBp, 0), ng: fmt(shown.vectorNg, 2) })}
              rows={[
                [t('bio.ligationInsertBp'), `${fmt(shown.insertBp, 0)} bp`],
                ...(hasVectorVol ? [[t('bio.ligationVectorVol'), `${fmt(shown.rows[0].vectorUl, 2)} µL`]] : []),
              ]}
              worked={worked}
              workedLabel={t('common.worked')}
            />
            <div className="result">
              <div className="result-note">{t('bio.ligationTableTitle')}</div>
              <table className="series-table">
                <thead>
                  <tr>
                    <th scope="col">{t('bio.ligationColRatio')}</th>
                    <th scope="col">{t('bio.ligationColInsertNg')}</th>
                    <th scope="col">{t('bio.ligationColInsertPmol')}</th>
                    {hasVectorVol && <th scope="col">{t('bio.ligationColVectorUl')}</th>}
                    {hasInsertVol && <th scope="col">{t('bio.ligationColInsertUl')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((row) => (
                    <tr key={row.ratio}>
                      <th scope="row">{`${row.ratio}:1`}</th>
                      <td style={{ fontFamily: 'var(--font-num)' }}>{`${fmt(row.insertNg, 2)} ng`}</td>
                      <td style={{ fontFamily: 'var(--font-num)' }}>{`${fmtSci(row.insertPmol, 4)} pmol`}</td>
                      {hasVectorVol && (
                        <td style={{ fontFamily: 'var(--font-num)' }}>
                          {row.vectorUl != null ? `${fmt(row.vectorUl, 2)} µL` : '—'}
                        </td>
                      )}
                      {hasInsertVol && (
                        <td style={{ fontFamily: 'var(--font-num)' }}>
                          {row.insertUl != null ? `${fmt(row.insertUl, 2)} µL` : '—'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {shown?.mode === 'hemo' && (() => {
        const badgeClass = shown.viabilityPct >= 90
          ? 'inv-badge is-ok'
          : shown.viabilityPct >= 70
            ? 'inv-badge is-expiring'
            : 'inv-badge is-expired';
        const statusKey = shown.viabilityPct >= 90
          ? 'bio.hemoStatusHealthy'
          : shown.viabilityPct >= 70
            ? 'bio.hemoStatusFair'
            : 'bio.hemoStatusPoor';
        return (
          <div>
            <Result
              value={fmtSci(shown.livePerMl, 4)}
              unit="cells/mL"
              note={t('bio.hemoNote', { viability: fmt(shown.viabilityPct, 1), counted: fmt(shown.totalCounted, 0) })}
              rows={[
                [t('bio.hemoTotalPerMl'), `${fmtSci(shown.totalPerMl, 4)} cells/mL`],
                [t('bio.hemoDeadPerMl'), `${fmtSci(shown.deadPerMl, 4)} cells/mL`],
                [t('bio.hemoViability'), `${fmt(shown.viabilityPct, 1)}%`],
                ...(shown.totalLiveCells != null
                  ? [[t('bio.hemoTotalLive'), `${fmtSci(shown.totalLiveCells, 4)} cells`]]
                  : []),
              ]}
              worked={worked}
              workedLabel={t('common.worked')}
            />
            <div className="row" style={{ marginTop: 'var(--s3)', alignItems: 'center' }}>
              <span className={badgeClass}>
                {shown.viabilityPct >= 90 ? <Icons.check /> : <Icons.warning />}
                <span>{t(statusKey)}</span>
              </span>
            </div>
            {shown.viabilityPct < 70 && (
              <Warn>{t('bio.hemoLowViability', { pct: fmt(shown.viabilityPct, 1) })}</Warn>
            )}
          </div>
        );
      })()}

      {shown?.mode === 'primerTm' && (
        <BioPrimerResults shown={shown} />
      )}

      {shown?.mode === 'protein' && (
        <BioProteinResults
          shown={shown}
          protSeq={protSeq}
          protPath={protPath}
          protDil={protDil}
          theme={theme}
        />
      )}

      {shown?.mode === 'qpcr' && (
        <BioQpcrResults shown={shown} theme={theme} />
      )}

      {shown?.mode === 'gibson' && (
        <BioGibsonResults shown={shown} theme={theme} />
      )}
    </Card>
  );
}

/**
 * Parse the kinetics table: one `substrate, rate` pair per line.
 *
 * Comma or whitespace separated, because both are what gets pasted out of a
 * spreadsheet. A line that does not parse is dropped rather than throwing —
 * a stray header row is the common case, and the fit already refuses when too
 * few points survive.
 */
export function parsePoints(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/[,\t;]+|\s+/).filter(Boolean);
      return { s: Number(parts[0]), v: Number(parts[1]) };
    })
    .filter((p) => Number.isFinite(p.s) && Number.isFinite(p.v));
}

function parseCtList(text) {
  return String(text ?? '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s));
}
