import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  EXTINCTION, nucleicAcidConc, purityRatios, dilutionToTarget, oligoConc,
  seedingVolume, doublingTime, centrifuge, kFactor,
  michaelisMenten, catalyticEfficiency, ligationRatio, hemocytometer, primerPairTm,
  proteinParams, qpcrEfficiency, qpcrRelative, gibsonAssembly,
} from '../../calc/bio.mjs';
import { loadActivePipettes } from '../../calc/pipette.mjs';
import { chartColors } from '../chart-colors.mjs';
import { paletteOf } from '../palettes.mjs';
import { NumField, Result, Warn, Err } from '../components/Fields.jsx';
import { UncertaintyPanel, Contribution } from '../components/UncertaintyPanel.jsx';
import { fmt, fmtSci, fmtMeasured, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { Icons } from '../icons.jsx';
import KineticsPlot from '../components/KineticsPlot.jsx';
import DiagramToolbar from '../components/DiagramToolbar.jsx';
import { nucleicAcidInstrumentUncertainty } from '../../calc/instruments.mjs';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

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

const DEFAULT_PROTEIN_SEQ = 'KVFERCELARTLKRLGMDGYRGISLANWMCLAKWESGYNT';
const DEFAULT_QPCR_SAMPLES = [
  { name: 'Treated 1', targetCt: '21.8, 21.9, 21.7', refCt: '18.6, 18.5, 18.7' },
  { name: 'Treated 2', targetCt: '26.1, 26.3, 26.0', refCt: '18.4, 18.5, 18.3' },
];
const DEFAULT_GIBSON_INSERTS = [
  { name: 'Insert 1', lengthBp: '1200', concNgUl: '40', ratio: '' },
  { name: 'Insert 2', lengthBp: '800', concNgUl: '35', ratio: '' },
];

const OKABE_ITO_DARK = ['#56B4E9', '#E69F00', '#009E73', '#CC79A7', '#F0E442', '#D55E00'];
const OKABE_ITO_LIGHT = ['#0072B2', '#B45309', '#006B4F', '#9D3B74', '#7A6B00', '#B84300'];

function describeArc(cx, cy, r, startAngle, endAngle) {
  const x0 = cx + r * Math.cos(startAngle);
  const y0 = cy + r * Math.sin(startAngle);
  const x1 = cx + r * Math.cos(endAngle);
  const y1 = cy + r * Math.sin(endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function renderPipetteBadge(pip, t) {
  if (!pip) return '—';
  const decimals = pip.stepUl < 0.01 ? 3 : (pip.stepUl < 0.1 ? 2 : 1);
  return (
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
  );
}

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
  const [copiedPrimer, setCopiedPrimer] = useState(null);
  const copyTimerRef = useRef(null);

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
  const [hydroHover, setHydroHover] = useState(null);
  const protSvgRef = useRef(null);

  // qPCR relative quantification (Pfaffl 2001 + Livak 2^-ddCt)
  const [qpcrTargetEff, setQpcrTargetEff] = useState(
    restored?.mode === 'qpcr' && restored?.targetEff != null ? String(restored.targetEff) : '1.95',
  );
  const [qpcrRefEff, setQpcrRefEff] = useState(
    restored?.mode === 'qpcr' && restored?.refEff != null ? String(restored.refEff) : '2.00',
  );
  const [qpcrTargetSlope, setQpcrTargetSlope] = useState('');
  const [qpcrRefSlope, setQpcrRefSlope] = useState('');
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
  const qpcrSvgRef = useRef(null);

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
  const gibsonSvgRef = useRef(null);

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

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  async function handleCopyRevComp(key, seq) {
    try {
      await navigator?.clipboard?.writeText?.(seq);
    } catch {
      // Clipboard may be unavailable in restricted contexts; still surface feedback.
    }
    setCopiedPrimer(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedPrimer(null), 1500);
  }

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
    setHydroHover(null);
  }, [protSeq]);

  const targetSlopeInfo = useMemo(() => {
    if (String(qpcrTargetSlope).trim() === '') return null;
    try {
      return qpcrEfficiency(n(qpcrTargetSlope));
    } catch {
      return null;
    }
  }, [qpcrTargetSlope]);

  const refSlopeInfo = useMemo(() => {
    if (String(qpcrRefSlope).trim() === '') return null;
    try {
      return qpcrEfficiency(n(qpcrRefSlope));
    } catch {
      return null;
    }
  }, [qpcrRefSlope]);

  useEffect(() => {
    if (targetSlopeInfo) {
      setQpcrTargetEff(targetSlopeInfo.efficiency.toFixed(4));
    }
  }, [targetSlopeInfo]);

  useEffect(() => {
    if (refSlopeInfo) {
      setQpcrRefEff(refSlopeInfo.efficiency.toFixed(4));
    }
  }, [refSlopeInfo]);

  function updateQpcrSample(index, field, val) {
    setQpcrSamples((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: val } : row)));
  }

  function addQpcrSample() {
    setQpcrSamples((prev) => [
      ...prev,
      { name: `Sample ${prev.length + 1}`, targetCt: '22.0, 22.1, 21.9', refCt: '18.5, 18.6, 18.4' },
    ]);
  }

  function removeQpcrSample(index) {
    setQpcrSamples((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  }

  function updateGibsonInsert(index, field, val) {
    setGibsonInserts((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: val } : row)));
  }

  function addGibsonInsert() {
    setGibsonInserts((prev) => {
      if (prev.length >= 5) return prev;
      return [
        ...prev,
        { name: `Insert ${prev.length + 1}`, lengthBp: '600', concNgUl: '30', ratio: '' },
      ];
    });
  }

  function removeGibsonInsert(index) {
    setGibsonInserts((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  }

  function resetGibsonRatios() {
    setGibsonInserts((prev) => prev.map((row) => ({ ...row, ratio: '' })));
  }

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
    if (shown.mode === 'primerTm') {
      return [
        ...(shown.worked ?? []),
        ...(shown.forward?.worked ?? []).map((step) => ({
          term: `${t('bio.primerFwdTag')} · ${step.term}`,
          value: step.value,
          detail: step.detail,
        })),
        ...(shown.reverse?.worked ?? []).map((step) => ({
          term: `${t('bio.primerRevTag')} · ${step.term}`,
          value: step.value,
          detail: step.detail,
        })),
      ];
    }
    if (shown.mode === 'protein') {
      const activeExt = shown.reduced ? shown.extReduced : shown.extOxidized;
      return [
        {
          term: 'MW',
          value: t('common.worked_bioProtMw', {
            len: fmt(shown.length, 0),
            mwDa: fmt(shown.mwDa, 2),
            mwKda: fmt(shown.mwKda, 3),
          }),
        },
        {
          term: 'ε280',
          value: t('common.worked_bioProtExt', {
            w: fmt(shown.counts.W, 0),
            y: fmt(shown.counts.Y, 0),
            ss: fmt(Math.floor(shown.counts.C / 2), 0),
            ext: fmtSci(activeExt, 4),
          }),
        },
        ...(shown.concMgMl != null ? [{
          term: 'c',
          value: t('common.worked_bioProtConc', {
            a: fmt(shown.a280, 4),
            dil: fmt(n(protDil), 2),
            ext: fmtSci(activeExt, 4),
            path: fmt(n(protPath), 2),
            um: fmtSci(shown.concUm, 4),
            mg: fmtSci(shown.concMgMl, 4),
          }),
        }] : []),
        {
          term: 'pI / GRAVY',
          value: t('common.worked_bioProtPiGravy', {
            pI: fmt(shown.pI, 2),
            q: `${shown.netCharge74 >= 0 ? '+' : ''}${fmt(shown.netCharge74, 2)}`,
            gravy: fmt(shown.gravy, 3),
          }),
        },
      ];
    }
    if (shown.mode === 'qpcr') {
      const firstRow = shown.results?.[0];
      return [
        {
          term: 'ΔCt (Ctrl)',
          value: t('common.worked_bioQpcrCtrl', {
            target: fmt(shown.controlTarget.mean, 2),
            ref: fmt(shown.controlRef.mean, 2),
            dct: fmt(shown.controlDeltaCt, 2),
          }),
        },
        ...(firstRow ? [
          {
            term: 'Livak',
            value: t('common.worked_bioQpcrLivak', {
              name: firstRow.name,
              ddct: fmt(firstRow.ddCt, 2),
              fc: fmt(firstRow.livakFoldChange, 3),
            }),
          },
          {
            term: 'Pfaffl',
            value: t('common.worked_bioQpcrPfaffl', {
              name: firstRow.name,
              et: fmt(shown.targetEff, 3),
              dt: fmt(firstRow.dCtTarget, 2),
              er: fmt(shown.refEff, 3),
              dr: fmt(firstRow.dCtRef, 2),
              fc: fmt(firstRow.pfafflFoldChange, 3),
            }),
          },
        ] : []),
      ];
    }
    if (shown.mode === 'gibson') {
      const firstIns = shown.inserts?.[0];
      return [
        {
          term: 'Vector',
          value: t('common.worked_bioGibsonVec', {
            pmol: fmtSci(shown.vector.pmol, 3),
            bp: fmt(shown.vector.lengthBp, 0),
            ng: fmtSci(shown.vector.massNg, 2),
            conc: fmtSci(shown.vector.concNgUl, 2),
            vol: fmtSci(shown.vector.volumeUl, 2),
          }),
        },
        ...(firstIns ? [{
          term: firstIns.name,
          value: t('common.worked_bioGibsonIns', {
            ratio: fmt(firstIns.usedRatio, 2),
            pmol: fmtSci(firstIns.pmol, 3),
            bp: fmt(firstIns.lengthBp, 0),
            ng: fmtSci(firstIns.massNg, 2),
            vol: fmtSci(firstIns.volumeUl, 2),
          }),
        }] : []),
        {
          term: 'Mix',
          value: t('common.worked_bioGibsonMix', {
            total: fmtSci(shown.totalVolumeUl, 2),
            mm: fmtSci(shown.masterMixUl, 2),
            dna: fmtSci(shown.dnaVolumeUl, 2),
            water: fmtSci(shown.waterUl, 2),
          }),
        },
      ];
    }
    return [
      { term: 'Vmax', value: t('common.worked_bioVmax', { v: fmt(shown.vmax, 4) }) },
      { term: 'Km', value: t('common.worked_bioKm', { k: fmt(shown.km, 4) }) },
      { term: 'kcat/Km', value: t('common.worked_bioEff', { e: fmtSci(shown.efficiency, 4) }) },
    ];
  }, [shown, naType, a260, pathCm, dilution, targetConc, finalVol, stockConc,
    targetDensity, cultureVol, stockDensity, cells0, cells1, hours, radius, rpm,
    liveCount, squares, dilutionFactor, protPath, protDil, t]);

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
        <>
          <div className="field">
            <label htmlFor="bio-primer-fwd">{t('bio.primerForward')}</label>
            <input
              id="bio-primer-fwd"
              type="text"
              value={forward}
              spellCheck="false"
              placeholder="GTAAAACGACGGCCAGT"
              onChange={(e) => setForward(e.target.value)}
              style={{ fontFamily: 'var(--font-num)', letterSpacing: '0.06em' }}
            />
            <div className="hint">{t('bio.primerSeqHint')}</div>
          </div>
          <div className="field">
            <label htmlFor="bio-primer-rev">{t('bio.primerReverse')}</label>
            <input
              id="bio-primer-rev"
              type="text"
              value={reverse}
              spellCheck="false"
              placeholder="CAGGAAACAGCTATGAC"
              onChange={(e) => setReverse(e.target.value)}
              style={{ fontFamily: 'var(--font-num)', letterSpacing: '0.06em' }}
            />
            <div className="hint">{t('bio.primerReverseHint')}</div>
          </div>
          <div className="row">
            <NumField label={t('bio.primerOligoConc')} value={oligoConcNm} onChange={setOligoConcNm} min="0"
              hint={t('bio.primerOligoConcHint')} />
            <NumField label={t('bio.primerNaMm')} value={naMm} onChange={setNaMm} min="0"
              hint={t('bio.primerNaMmHint')} />
          </div>
        </>
      )}

      {/* --- Protein parameters & A280 --- */}
      {mode === 'protein' && (
        <>
          <div className="field">
            <label htmlFor="bio-prot-seq">{t('bio.protSequence')}</label>
            <textarea
              id="bio-prot-seq"
              rows={4}
              value={protSeq}
              spellCheck="false"
              placeholder={DEFAULT_PROTEIN_SEQ}
              onChange={(e) => setProtSeq(e.target.value)}
              style={{ fontFamily: 'var(--font-code)', letterSpacing: '0.04em' }}
            />
            <div className="hint">{t('bio.protSequenceHint')}</div>
          </div>

          <div className="field">
            <span className="field-label">{t('bio.protCysteineState')}</span>
            <div className="chip-row" role="group" aria-label={t('bio.protCysteineState')}>
              <button
                type="button"
                className={`chip${!protReduced ? ' is-active' : ''}`}
                aria-pressed={!protReduced}
                onClick={() => setProtReduced(false)}
              >
                {t('bio.protOxidized')}
              </button>
              <button
                type="button"
                className={`chip${protReduced ? ' is-active' : ''}`}
                aria-pressed={protReduced}
                onClick={() => setProtReduced(true)}
              >
                {t('bio.protReduced')}
              </button>
            </div>
          </div>

          <NumField
            label={t('bio.protA280')}
            value={protA280}
            onChange={setProtA280}
            min="0"
            hint={t('bio.protA280Hint')}
          />
          <div className="row">
            <NumField label={t('bio.protPathCm')} value={protPath} onChange={setProtPath} min="0" />
            <NumField label={t('bio.protDilution')} value={protDil} onChange={setProtDil} min="0" />
          </div>
        </>
      )}

      {/* --- qPCR Pfaffl & Livak --- */}
      {mode === 'qpcr' && (
        <>
          <div className="row">
            <NumField
              label={t('bio.qpcrTargetEff')}
              value={qpcrTargetEff}
              onChange={setQpcrTargetEff}
              min="1"
              hint={t('bio.qpcrTargetEffHint')}
            />
            <NumField
              label={t('bio.qpcrRefEff')}
              value={qpcrRefEff}
              onChange={setQpcrRefEff}
              min="1"
              hint={t('bio.qpcrRefEffHint')}
            />
          </div>

          <div className="row">
            <div style={{ minWidth: 0 }}>
              <NumField
                label={t('bio.qpcrTargetSlope')}
                value={qpcrTargetSlope}
                onChange={setQpcrTargetSlope}
                hint={t('bio.qpcrSlopeHint')}
              />
              {targetSlopeInfo && (
                <div className="chip-row" style={{ marginTop: 'calc(-1 * var(--s2))', marginBottom: 'var(--s3)', alignItems: 'center' }}>
                  <span className="primer-stat-badge">
                    {`E = ${fmt(targetSlopeInfo.efficiency, 3)} (${fmt(targetSlopeInfo.efficiencyPct, 1)}%)`}
                  </span>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => setQpcrTargetEff(targetSlopeInfo.efficiency.toFixed(4))}
                  >
                    {t('bio.qpcrApplySlope')}
                  </button>
                </div>
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <NumField
                label={t('bio.qpcrRefSlope')}
                value={qpcrRefSlope}
                onChange={setQpcrRefSlope}
                hint={t('bio.qpcrSlopeHint')}
              />
              {refSlopeInfo && (
                <div className="chip-row" style={{ marginTop: 'calc(-1 * var(--s2))', marginBottom: 'var(--s3)', alignItems: 'center' }}>
                  <span className="primer-stat-badge">
                    {`E = ${fmt(refSlopeInfo.efficiency, 3)} (${fmt(refSlopeInfo.efficiencyPct, 1)}%)`}
                  </span>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => setQpcrRefEff(refSlopeInfo.efficiency.toFixed(4))}
                  >
                    {t('bio.qpcrApplySlope')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="row">
            <div className="field">
              <label htmlFor="bio-qpcr-ctrl-target">{t('bio.qpcrCtrlTarget')}</label>
              <input
                id="bio-qpcr-ctrl-target"
                type="text"
                value={qpcrCtrlTarget}
                spellCheck="false"
                onChange={(e) => setQpcrCtrlTarget(e.target.value)}
                style={{ fontFamily: 'var(--font-num)' }}
              />
              <div className="hint">{t('bio.qpcrCtHint')}</div>
            </div>
            <div className="field">
              <label htmlFor="bio-qpcr-ctrl-ref">{t('bio.qpcrCtrlRef')}</label>
              <input
                id="bio-qpcr-ctrl-ref"
                type="text"
                value={qpcrCtrlRef}
                spellCheck="false"
                onChange={(e) => setQpcrCtrlRef(e.target.value)}
                style={{ fontFamily: 'var(--font-num)' }}
              />
              <div className="hint">{t('bio.qpcrCtHint')}</div>
            </div>
          </div>

          <div style={{ marginTop: 'var(--s2)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--s2)', marginBottom: 'var(--s2)' }}>
              <span className="field-label">{t('bio.qpcrSamplesLabel')}</span>
              <button type="button" className="ghost" onClick={addQpcrSample}>
                <Icons.add />
                <span>{t('bio.qpcrAddSample')}</span>
              </button>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="series-table">
                <thead>
                  <tr>
                    <th scope="col">{t('bio.qpcrColSample')}</th>
                    <th scope="col">{t('bio.qpcrColTargetCt')}</th>
                    <th scope="col">{t('bio.qpcrColRefCt')}</th>
                    <th scope="col" className="sr-only">{t('bio.qpcrRemoveSample')}</th>
                  </tr>
                </thead>
                <tbody>
                  {qpcrSamples.map((row, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          type="text"
                          value={row.name}
                          aria-label={`${t('bio.qpcrColSample')} ${idx + 1}`}
                          onChange={(e) => updateQpcrSample(idx, 'name', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          value={row.targetCt}
                          spellCheck="false"
                          aria-label={`${t('bio.qpcrColTargetCt')} ${idx + 1}`}
                          onChange={(e) => updateQpcrSample(idx, 'targetCt', e.target.value)}
                          style={{ fontFamily: 'var(--font-num)' }}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          value={row.refCt}
                          spellCheck="false"
                          aria-label={`${t('bio.qpcrColRefCt')} ${idx + 1}`}
                          onChange={(e) => updateQpcrSample(idx, 'refCt', e.target.value)}
                          style={{ fontFamily: 'var(--font-num)' }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => removeQpcrSample(idx)}
                          disabled={qpcrSamples.length <= 1}
                          aria-label={t('bio.qpcrRemoveSample')}
                          title={t('bio.qpcrRemoveSample')}
                        >
                          <Icons.remove />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* --- Gibson Assembly / NEBuilder HiFi --- */}
      {mode === 'gibson' && (
        <>
          <div className="field">
            <span className="field-label">{t('bio.gibsonKit')}</span>
            <div className="seg" role="radiogroup" aria-label={t('bio.gibsonKit')}>
              <button
                type="button"
                role="radio"
                aria-checked={gibsonKit === 'nebuilder'}
                className={`seg-btn${gibsonKit === 'nebuilder' ? ' is-on' : ''}`}
                onClick={() => setGibsonKit('nebuilder')}
              >
                {t('bio.gibsonKitNebuilder')}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={gibsonKit === 'gibson'}
                className={`seg-btn${gibsonKit === 'gibson' ? ' is-on' : ''}`}
                onClick={() => setGibsonKit('gibson')}
              >
                {t('bio.gibsonKitGibson')}
              </button>
            </div>
          </div>

          <div className="row">
            <NumField
              id="bio-gibson-total-vol"
              label={t('bio.gibsonTotalVolumeUl')}
              value={gibsonTotalVol}
              onChange={setGibsonTotalVol}
              min="1"
              hint={t('bio.gibsonTotalVolumeHint')}
            />
            <NumField
              id="bio-gibson-vec-pmol"
              label={t('bio.gibsonVectorPmol')}
              value={gibsonVecPmol}
              onChange={setGibsonVecPmol}
              min="0"
              hint={t('bio.gibsonVectorPmolHint')}
            />
          </div>

          <div className="row">
            <NumField
              id="bio-gibson-vec-len"
              label={t('bio.gibsonVectorLengthBp')}
              value={gibsonVecLen}
              onChange={setGibsonVecLen}
              min="1"
              step="1"
            />
            <NumField
              id="bio-gibson-vec-conc"
              label={t('bio.gibsonVectorConcNgUl')}
              value={gibsonVecConc}
              onChange={setGibsonVecConc}
              min="0"
            />
          </div>

          <div style={{ marginTop: 'var(--s2)' }}>
            <div
              className="gibson-inserts-head"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--s2)',
                marginBottom: 'var(--s2)',
              }}
            >
              <span className="field-label">{t('bio.gibsonInsertsLabel')}</span>
              <div
                className="gibson-inserts-actions"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s2)' }}
              >
                <button
                  type="button"
                  className="ghost"
                  onClick={resetGibsonRatios}
                  disabled={gibsonInserts.every((ins) => String(ins.ratio ?? '').trim() === '')}
                >
                  <Icons.replay />
                  <span>{t('bio.gibsonResetRatios')}</span>
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={addGibsonInsert}
                  disabled={gibsonInserts.length >= 5}
                >
                  <Icons.add />
                  <span>{t('bio.gibsonAddInsert')}</span>
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="series-table">
                <thead>
                  <tr>
                    <th scope="col">{t('bio.gibsonColFragment')}</th>
                    <th scope="col">{t('bio.gibsonColLengthBp')}</th>
                    <th scope="col">{t('bio.gibsonColConcNgUl')}</th>
                    <th scope="col">{t('bio.gibsonColRatioInput')}</th>
                    <th scope="col" className="sr-only">{t('bio.gibsonRemoveInsert')}</th>
                  </tr>
                </thead>
                <tbody>
                  {gibsonInserts.map((ins, idx) => {
                    const totalFragments = 1 + gibsonInserts.length;
                    const parsedLen = n(ins.lengthBp);
                    const autoRatio = totalFragments <= 3
                      ? (Number.isFinite(parsedLen) && parsedLen > 0 && parsedLen < 200 ? 5 : 2)
                      : 1;
                    return (
                      <tr key={idx}>
                        <td>
                          <input
                            type="text"
                            value={ins.name}
                            aria-label={`${t('bio.gibsonColFragment')} ${idx + 1}`}
                            onChange={(e) => updateGibsonInsert(idx, 'name', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={ins.lengthBp}
                            spellCheck="false"
                            aria-label={`${t('bio.gibsonColLengthBp')} ${idx + 1}`}
                            onChange={(e) => updateGibsonInsert(idx, 'lengthBp', e.target.value)}
                            style={{ fontFamily: 'var(--font-num)' }}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={ins.concNgUl}
                            spellCheck="false"
                            aria-label={`${t('bio.gibsonColConcNgUl')} ${idx + 1}`}
                            onChange={(e) => updateGibsonInsert(idx, 'concNgUl', e.target.value)}
                            style={{ fontFamily: 'var(--font-num)' }}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={ins.ratio}
                            spellCheck="false"
                            placeholder={t('bio.gibsonAutoRatioPlaceholder', { ratio: autoRatio })}
                            aria-label={`${t('bio.gibsonColRatioInput')} ${idx + 1}`}
                            onChange={(e) => updateGibsonInsert(idx, 'ratio', e.target.value)}
                            style={{ fontFamily: 'var(--font-num)' }}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => removeGibsonInsert(idx)}
                            disabled={gibsonInserts.length <= 1}
                            aria-label={t('bio.gibsonRemoveInsert')}
                            title={t('bio.gibsonRemoveInsert')}
                          >
                            <Icons.remove />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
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

      {shown?.mode === 'primerTm' && (() => {
        const primers = [
          { key: 'fwd', label: t('bio.primerFwd'), data: shown.forward },
          ...(shown.reverse ? [{ key: 'rev', label: t('bio.primerRev'), data: shown.reverse }] : []),
        ];
        return (
          <div className="primer-results">
            <Result
              value={fmt(shown.taTaqC, 1)}
              unit="°C"
              note={t('bio.primerSummaryNote', {
                taTaq: fmt(shown.taTaqC, 1),
                taHf: fmt(shown.taHighFidelityC, 1),
              })}
              rows={[
                [t('bio.primerTaTaq'), `${fmt(shown.taTaqC, 1)} °C`],
                [t('bio.primerTaHighFidelity'), `${fmt(shown.taHighFidelityC, 1)} °C`],
                ...(shown.reverse
                  ? [[t('bio.primerDeltaTm'), `${fmt(shown.deltaTmC, 2)} °C`]]
                  : []),
              ]}
              worked={worked}
            />

            {shown.mismatchWarning && (
              <Warn>{t('bio.primerMismatchWarn', { delta: fmt(shown.deltaTmC, 2) })}</Warn>
            )}

            <div className="primer-cards-grid">
              {primers.map(({ key, label, data }) => (
                <div className="primer-card" key={key}>
                  <div className="primer-card-head">
                    <span className="primer-card-title">{label}</span>
                    <div className="primer-card-badges">
                      <span className="primer-stat-badge">{`${data.length} nt`}</span>
                      <span className="primer-stat-badge">{`${fmt(data.gcPct, 1)}% GC`}</span>
                      <span className={`primer-clamp-badge ${data.gcClamp3Prime ? 'is-ok' : 'is-none'}`}>
                        {data.gcClamp3Prime && <Icons.check />}
                        <span>
                          {t(data.gcClamp3Prime ? 'bio.primerGcClampYes' : 'bio.primerGcClampNo')}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="primer-tm-row">
                    <div className="primer-tm-primary">
                      <span>{t('bio.primerTmNn')}</span>
                      <strong>{`${fmt(data.tmC, 2)} °C`}</strong>
                    </div>
                    <div className="primer-tm-secondary">
                      <span>{t('bio.primerTmWallace')}</span>
                      <strong>{`${fmt(data.tmWallaceC, 1)} °C`}</strong>
                    </div>
                  </div>

                  <div className="primer-props-grid">
                    <div>
                      <span>{t('bio.primerMw')}</span>
                      <strong>{`${fmtSci(data.mw, 4)} g/mol`}</strong>
                    </div>
                    <div>
                      <span>{t('bio.primerEpsilon260')}</span>
                      <strong>{`${fmtSci(data.epsilon260, 4)} L/(mol·cm)`}</strong>
                    </div>
                    <div>
                      <span>{t('bio.primerDeltaH')}</span>
                      <strong>{`${fmt(data.dH, 2)} kcal/mol`}</strong>
                    </div>
                    <div>
                      <span>{t('bio.primerDeltaS')}</span>
                      <strong>{`${fmt(data.dS, 2)} cal/(mol·K)`}</strong>
                    </div>
                    <div>
                      <span>{t('bio.primerDeltaG37')}</span>
                      <strong>{`${fmt(data.dG37, 2)} kcal/mol`}</strong>
                    </div>
                    {data.isSelfComp && (
                      <div>
                        <span>{t('bio.primerSelfComp')}</span>
                        <strong>{t('bio.primerSelfCompYes')}</strong>
                      </div>
                    )}
                  </div>

                  <div className="primer-revcomp-row">
                    <span className="primer-revcomp-label">{t('bio.primerRevComp')}</span>
                    <code className="primer-revcomp-seq">{data.revComp}</code>
                    <button
                      type="button"
                      className={`copy-result-btn${copiedPrimer === key ? ' is-copied' : ''}`}
                      onClick={() => handleCopyRevComp(key, data.revComp)}
                      aria-label={copiedPrimer === key ? t('common.copied') : t('bio.primerCopyRevComp')}
                      title={copiedPrimer === key ? t('common.copied') : t('bio.primerCopyRevComp')}
                    >
                      {copiedPrimer === key ? <Icons.check /> : <Icons.copy />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {shown?.mode === 'protein' && (() => {
        const profile = shown.hydropathyProfile ?? [];
        const hasConc = shown.concMgMl != null;
        const svgW = 520;
        const svgH = 240;
        const pad = { l: 48, r: 18, t: 24, b: 38 };
        const plotW = svgW - pad.l - pad.r;
        const plotH = svgH - pad.t - pad.b;
        const posMin = profile.length ? profile[0].pos : 1;
        const posMax = profile.length ? profile[profile.length - 1].pos : 1;
        const xOf = (pos) => (posMax === posMin
          ? pad.l + plotW / 2
          : pad.l + ((pos - posMin) / (posMax - posMin)) * plotW);
        const yOf = (score) => pad.t + ((4.5 - Math.max(-4.5, Math.min(4.5, score))) / 9) * plotH;
        const zeroY = yOf(0);
        const yTicks = [-4, -2, 0, 2, 4];
        const xTickCount = Math.min(6, Math.max(2, profile.length));
        const xTicks = profile.length <= 1
          ? (profile.length === 1 ? [posMin] : [])
          : Array.from({ length: xTickCount }, (_, i) => (
            Math.round(posMin + (i / (xTickCount - 1)) * (posMax - posMin))
          )).filter((v, idx, arr) => idx === 0 || v !== arr[idx - 1]);
        const pathD = profile.map((pt, idx) => (
          `${idx === 0 ? 'M' : 'L'} ${xOf(pt.pos).toFixed(2)} ${yOf(pt.score).toFixed(2)}`
        )).join(' ');
        const hoverPt = hydroHover != null ? profile[hydroHover] : null;
        const hoverX = hoverPt ? xOf(hoverPt.pos) : null;
        const hoverY = hoverPt ? yOf(hoverPt.score) : null;

        function handleHydroMove(e) {
          if (!profile.length) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (!rect || rect.width === 0) return;
          const vx = ((e.clientX - rect.left) / rect.width) * svgW;
          let bestIdx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < profile.length; i++) {
            const dist = Math.abs(xOf(profile[i].pos) - vx);
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = i;
            }
          }
          setHydroHover(bestIdx);
        }

        return (
          <div>
            <Result
              value={hasConc ? fmtSci(shown.concMgMl, 4) : fmtSci(shown.mwKda, 2)}
              unit={hasConc ? 'mg/mL' : 'kDa'}
              worked={worked}
              workedLabel={t('common.worked')}
              note={hasConc
                ? t('bio.protConcNote', {
                  um: fmtSci(shown.concUm, 4),
                  mwKda: fmt(shown.mwKda, 2),
                  pI: fmt(shown.pI, 2),
                })
                : t('bio.protResultNote', {
                  len: shown.length,
                  mwDa: fmt(shown.mwDa, 1),
                  pI: fmt(shown.pI, 2),
                })}
              rows={[
                ...(hasConc ? [[t('bio.protConcUm'), `${fmtSci(shown.concUm, 4)} µM`]] : []),
                [t('bio.protMw'), `${fmt(shown.mwKda, 2)} kDa (${fmt(shown.mwDa, 1)} Da)`],
                [t('bio.protLength'), `${shown.length} aa`],
                [t('bio.protPi'), fmt(shown.pI, 2)],
                [t('bio.protCharge74'), `${shown.netCharge74 >= 0 ? '+' : ''}${fmt(shown.netCharge74, 2)}`],
                [t('bio.protExtOx'), `${fmtSci(shown.extOxidized, 4)} M⁻¹ cm⁻¹ (Abs 0.1%: ${fmt(shown.abs01Oxidized, 3)})`],
                [t('bio.protExtRed'), `${fmtSci(shown.extReduced, 4)} M⁻¹ cm⁻¹ (Abs 0.1%: ${fmt(shown.abs01Reduced, 3)})`],
                [t('bio.protGravy'), fmt(shown.gravy, 3)],
                [t('bio.protResidues'), `W ${shown.counts.W} · Y ${shown.counts.Y} · C ${shown.counts.C} · +R/K ${shown.counts.positive} · -D/E ${shown.counts.negative}`],
              ]}
            />

            {shown.zeroExtinction && (
              <Warn>{t('bio.protZeroExtWarn')}</Warn>
            )}

            {profile.length > 0 && (
              <figure className="diagram">
                <svg
                  ref={protSvgRef}
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="diagram-svg"
                  role="img"
                  aria-label={t('bio.protHydroTitle')}
                  preserveAspectRatio="xMidYMid meet"
                  onMouseMove={handleHydroMove}
                  onMouseLeave={() => setHydroHover(null)}
                >
                  <rect
                    x={pad.l}
                    y={pad.t}
                    width={plotW}
                    height={Math.max(0, zeroY - pad.t)}
                    className="diagram-band"
                  />

                  <g className="diagram-key">
                    <text x={pad.l + 6} y={pad.t + 12}>
                      {t('bio.protHydroPhobic')}
                    </text>
                    <text x={pad.l + 6} y={pad.t + plotH - 6}>
                      {t('bio.protHydroPhilic')}
                    </text>
                  </g>

                  {yTicks.map((val) => (
                    <line
                      key={`gy-${val}`}
                      data-role={val === 0 ? undefined : 'grid'}
                      x1={pad.l}
                      y1={yOf(val)}
                      x2={pad.l + plotW}
                      y2={yOf(val)}
                      stroke={val === 0 ? 'var(--border-strong)' : 'var(--border)'}
                      strokeWidth={val === 0 ? '1.2' : '1'}
                      strokeDasharray={val === 0 ? '4 3' : '2 3'}
                    />
                  ))}

                  <g className="diagram-axis">
                    <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} />
                    <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} />
                    {xTicks.map((pos) => (
                      <g key={`xt-${pos}`}>
                        <line x1={xOf(pos)} y1={pad.t + plotH} x2={xOf(pos)} y2={pad.t + plotH + 4} />
                        <text x={xOf(pos)} y={pad.t + plotH + 15} textAnchor="middle">
                          {pos}
                        </text>
                      </g>
                    ))}
                    {yTicks.map((val) => (
                      <g key={`yt-${val}`}>
                        <line x1={pad.l - 4} y1={yOf(val)} x2={pad.l} y2={yOf(val)} />
                        <text x={pad.l - 7} y={yOf(val) + 3} textAnchor="end">
                          {val > 0 ? `+${val}` : val}
                        </text>
                      </g>
                    ))}
                    <text x={pad.l + plotW / 2} y={svgH - 6} textAnchor="middle" className="diagram-axis-label">
                      {t('bio.protHydroAxisX')}
                    </text>
                    <text
                      x={14}
                      y={pad.t + plotH / 2}
                      textAnchor="middle"
                      className="diagram-axis-label"
                      transform={`rotate(-90 14 ${pad.t + plotH / 2})`}
                    >
                      {t('bio.protHydroAxisY')}
                    </text>
                  </g>

                  {profile.length > 1 ? (
                    <path d={pathD} className="diagram-line" />
                  ) : (
                    <circle cx={xOf(profile[0].pos)} cy={yOf(profile[0].score)} r="4" fill="var(--accent)" />
                  )}

                  {hoverPt && (
                    <g data-export-ignore="true">
                      <line
                        x1={hoverX}
                        y1={pad.t}
                        x2={hoverX}
                        y2={pad.t + plotH}
                        stroke="var(--text-dim)"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                      <line
                        x1={pad.l}
                        y1={hoverY}
                        x2={pad.l + plotW}
                        y2={hoverY}
                        stroke="var(--text-dim)"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={hoverX}
                        cy={hoverY}
                        r="4"
                        fill="var(--accent)"
                        stroke="var(--surface-2)"
                        strokeWidth="2"
                      />
                      {(() => {
                        const label = `#${hoverPt.pos} ${hoverPt.residue} · ${hoverPt.score >= 0 ? '+' : ''}${fmt(hoverPt.score, 2)}`;
                        const boxW = Math.max(92, label.length * 6.5 + 14);
                        const placeLeft = hoverX > pad.l + plotW * 0.55;
                        const boxX = placeLeft ? pad.l + 8 : pad.l + plotW - boxW - 8;
                        const boxY = pad.t + 6;
                        return (
                          <>
                            <rect
                              x={boxX}
                              y={boxY}
                              width={boxW}
                              height={20}
                              rx={4}
                              fill="var(--surface)"
                              stroke="var(--border-strong)"
                              strokeWidth="1"
                            />
                            <text
                              x={boxX + boxW / 2}
                              y={boxY + 13}
                              textAnchor="middle"
                              fill="var(--text)"
                              fontSize="10"
                              fontFamily="var(--font-num)"
                            >
                              {label}
                            </text>
                          </>
                        );
                      })()}
                    </g>
                  )}
                </svg>
                <div className="diagram-foot">
                  <figcaption className="diagram-caption">
                    {t('bio.protHydroCaption')}
                  </figcaption>
                </div>
                <DiagramToolbar
                  svgRef={protSvgRef}
                  filenameBase="protein-hydropathy"
                  title={t('bio.protHydroTitle')}
                  theme={theme}
                />
              </figure>
            )}
          </div>
        );
      })()}

      {shown?.mode === 'qpcr' && (() => {
        const miqeOk = shown.targetMiqeOk && shown.refMiqeOk;
        const firstRow = shown.results?.[0];
        const chartRows = [
          { name: t('bio.qpcrChartBaseline'), fc: 1.0, isControl: true },
          ...(shown.results ?? []).map((row) => ({
            name: row.name,
            fc: row.pfafflFoldChange,
            isControl: false,
          })),
        ];
        const maxFc = Math.max(1.5, ...chartRows.map((r) => (Number.isFinite(r.fc) ? r.fc : 1)));
        const xMax = maxFc * 1.15;
        const svgW = 520;
        const barH = 22;
        const rowGap = 10;
        const pad = { l: 112, r: 62, t: 28, b: 36 };
        const plotW = svgW - pad.l - pad.r;
        const plotH = Math.max(70, chartRows.length * (barH + rowGap) - rowGap);
        const svgH = pad.t + pad.b + plotH;
        const xOf = (v) => pad.l + (Math.max(0, v) / xMax) * plotW;
        const xTickVals = Array.from({ length: 5 }, (_, i) => (i / 4) * xMax);
        const baseLineX = xOf(1.0);

        return (
          <div>
            <div className="row" style={{ marginTop: 'var(--s3)', alignItems: 'center' }}>
              <span className={`inv-badge ${miqeOk ? 'is-ok' : 'is-expiring'}`}>
                {miqeOk ? <Icons.check /> : <Icons.warning />}
                <span>
                  {t(miqeOk ? 'bio.qpcrMiqeOk' : 'bio.qpcrMiqeWarnBadge', {
                    target: fmt(shown.targetEffPct, 1),
                    ref: fmt(shown.refEffPct, 1),
                  })}
                </span>
              </span>
            </div>

            {!miqeOk && (
              <Warn>
                {t('bio.qpcrMiqeWarn', {
                  target: fmt(shown.targetEffPct, 1),
                  ref: fmt(shown.refEffPct, 1),
                })}
              </Warn>
            )}

            <Result
              value={firstRow ? fmt(firstRow.pfafflFoldChange, 3) : '—'}
              unit="×"
              worked={worked}
              workedLabel={t('common.worked')}
              note={t('bio.qpcrNote', {
                targetEff: fmt(shown.targetEffPct, 1),
                refEff: fmt(shown.refEffPct, 1),
                ctrlDeltaCt: fmt(shown.controlDeltaCt, 2),
              })}
              rows={[
                [t('bio.qpcrCtrlDeltaCt'), fmt(shown.controlDeltaCt, 2)],
                [t('bio.qpcrTargetEffPct'), `${fmt(shown.targetEffPct, 1)}% (${fmt(shown.targetEff, 3)})`],
                [t('bio.qpcrRefEffPct'), `${fmt(shown.refEffPct, 1)}% (${fmt(shown.refEff, 3)})`],
                ...(firstRow ? [[
                  firstRow.name,
                  `${fmt(firstRow.pfafflFoldChange, 3)}× (${t('bio.qpcrColLivak')} ${fmt(firstRow.livakFoldChange, 3)}×)`,
                ]] : []),
              ]}
            />

            <div className="result" style={{ overflowX: 'auto' }}>
              <div className="result-note">{t('bio.qpcrTableTitle')}</div>
              <table className="series-table">
                <thead>
                  <tr>
                    <th scope="col">{t('bio.qpcrColSample')}</th>
                    <th scope="col">{`${t('bio.qpcrColTargetCt')} (${t('bio.qpcrColCtMeanSd')})`}</th>
                    <th scope="col">{`${t('bio.qpcrColRefCt')} (${t('bio.qpcrColCtMeanSd')})`}</th>
                    <th scope="col">{t('bio.qpcrColDdCt')}</th>
                    <th scope="col">{t('bio.qpcrColLivak')}</th>
                    <th scope="col">{t('bio.qpcrColPfaffl')}</th>
                    <th scope="col">{t('bio.qpcrColLog2Fc')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.results.map((row, idx) => (
                    <tr key={`${row.name}-${idx}`}>
                      <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>{row.name}</th>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${fmt(row.targetMean, 2)} ± ${fmt(row.targetSd, 2)}`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${fmt(row.refMean, 2)} ± ${fmt(row.refSd, 2)}`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${row.ddCt >= 0 ? '+' : ''}${fmt(row.ddCt, 2)}`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${fmt(row.livakFoldChange, 3)}×`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                        {`${fmt(row.pfafflFoldChange, 3)}×`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${row.log2FoldChange >= 0 ? '+' : ''}${fmt(row.log2FoldChange, 2)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <figure className="diagram">
              <svg
                ref={qpcrSvgRef}
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="diagram-svg"
                role="img"
                aria-label={t('bio.qpcrChartTitle')}
                preserveAspectRatio="xMidYMid meet"
              >
                {xTickVals.slice(1).map((val, idx) => (
                  <line
                    key={`gx-${idx}`}
                    data-role="grid"
                    x1={xOf(val)}
                    y1={pad.t}
                    x2={xOf(val)}
                    y2={pad.t + plotH}
                    stroke="var(--border)"
                    strokeWidth="1"
                    strokeDasharray="2 3"
                  />
                ))}

                <line
                  x1={baseLineX}
                  y1={pad.t - 4}
                  x2={baseLineX}
                  y2={pad.t + plotH}
                  className="diagram-guide"
                />
                <text
                  x={baseLineX}
                  y={pad.t - 9}
                  textAnchor="middle"
                  fill="var(--text-dim)"
                  fontSize="9"
                >
                  {t('bio.qpcrChartBaseline')}
                </text>

                {chartRows.map((row, idx) => {
                  const y = pad.t + idx * (barH + rowGap);
                  const w = Math.max(2, xOf(row.fc) - pad.l);
                  const shortName = row.name.length > 14 ? `${row.name.slice(0, 13)}…` : row.name;
                  return (
                    <g key={`bar-${idx}`}>
                      <text
                        x={pad.l - 8}
                        y={y + barH / 2 + 3}
                        textAnchor="end"
                        fill={row.isControl ? 'var(--text-dim)' : 'var(--text)'}
                        fontSize="10"
                        fontWeight={row.isControl ? '400' : '600'}
                      >
                        {shortName}
                      </text>
                      <rect
                        x={pad.l}
                        y={y + 2}
                        width={w}
                        height={barH - 4}
                        rx={3}
                        fill={row.isControl ? 'var(--text-dim)' : 'var(--accent)'}
                        fillOpacity={row.isControl ? 0.35 : (row.fc >= 1 ? 0.9 : 0.55)}
                        stroke={row.isControl ? 'var(--border-strong)' : 'none'}
                        strokeWidth={row.isControl ? '1' : '0'}
                      />
                      <text
                        x={pad.l + w + 6}
                        y={y + barH / 2 + 3}
                        textAnchor="start"
                        fill="var(--text-mid)"
                        fontSize="10"
                        fontFamily="var(--font-num)"
                      >
                        {`${fmt(row.fc, 2)}×`}
                      </text>
                    </g>
                  );
                })}

                <g className="diagram-axis">
                  <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} />
                  <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} />
                  {xTickVals.map((val, idx) => (
                    <g key={`xt-${idx}`}>
                      <line x1={xOf(val)} y1={pad.t + plotH} x2={xOf(val)} y2={pad.t + plotH + 4} />
                      <text x={xOf(val)} y={pad.t + plotH + 15} textAnchor="middle">
                        {fmt(val, 2)}
                      </text>
                    </g>
                  ))}
                  <text x={pad.l + plotW / 2} y={svgH - 6} textAnchor="middle" className="diagram-axis-label">
                    {t('bio.qpcrChartAxisX')}
                  </text>
                </g>
              </svg>
              <div className="diagram-foot">
                <figcaption className="diagram-caption">
                  {t('bio.qpcrChartCaption')}
                </figcaption>
              </div>
              <DiagramToolbar
                svgRef={qpcrSvgRef}
                filenameBase="qpcr-fold-change"
                title={t('bio.qpcrChartTitle')}
                theme={theme}
              />
            </figure>
          </div>
        );
      })()}

      {shown?.mode === 'gibson' && (() => {
        const c = chartColors(theme);
        const isLight = (paletteOf(theme)?.scheme ?? (theme === 'light' ? 'light' : 'dark')) === 'light';
        const catPalette = isLight ? OKABE_ITO_LIGHT : OKABE_ITO_DARK;

        const pmolBadgeClass = shown.pmolStatus === 'optimal'
          ? 'inv-badge is-ok'
          : (shown.pmolStatus === 'low' ? 'inv-badge is-expiring' : 'inv-badge is-expired');

        const fragments = [
          {
            key: 'vector',
            name: t('bio.gibsonVectorRow'),
            lengthBp: shown.vector.lengthBp,
            ratioLabel: '1×',
            pmol: shown.vector.pmol,
            massNg: shown.vector.massNg,
            volumeUl: shown.vector.volumeUl,
            pipette: shown.vector.pipette,
            color: catPalette[0],
          },
          ...shown.inserts.map((ins, idx) => ({
            key: `insert-${idx}`,
            name: ins.name,
            lengthBp: ins.lengthBp,
            ratioLabel: `${fmt(ins.usedRatio, 2)}×`,
            pmol: ins.pmol,
            massNg: ins.massNg,
            volumeUl: ins.volumeUl,
            pipette: ins.pipette,
            color: catPalette[(idx + 1) % catPalette.length],
          })),
        ];

        // Circular plasmid map geometry (viewBox="0 0 540 240")
        const svgW = 540;
        const svgH = 240;
        const cx = 114;
        const cy = 120;
        const ringR = 76;
        const gapAngle = 0.032;
        const minArc = 0.14;
        const totalGap = gapAngle * fragments.length;
        const availAngle = Math.PI * 2 - totalGap;
        const rawAngles = fragments.map((f) => (f.lengthBp / shown.assembledLengthBp) * availAngle);
        const clampedAngles = rawAngles.map((a) => Math.max(minArc, a));
        const clampedSum = clampedAngles.reduce((s, a) => s + a, 0);
        const scale = clampedSum > 0 ? availAngle / clampedSum : 1;
        const arcAngles = clampedAngles.map((a) => a * scale);

        let cursor = -Math.PI / 2;
        const arcs = fragments.map((frag, idx) => {
          const start = cursor + gapAngle / 2;
          const end = start + arcAngles[idx];
          const junction = cursor;
          cursor = end + gapAngle / 2;
          return { ...frag, start, end, junction };
        });

        const mixedTotalUl = shown.masterMixUl + shown.dnaVolumeUl + shown.waterUl;

        return (
          <div>
            <div
              className="gibson-status-row"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 'var(--s2)',
                marginTop: 'var(--s3)',
              }}
            >
              <span className={pmolBadgeClass}>
                {shown.pmolStatus === 'optimal' ? <Icons.check /> : <Icons.warning />}
                <span>
                  {t(`bio.gibsonPmolBadge_${shown.pmolStatus}`, {
                    total: fmtSci(shown.totalPmol, 3),
                    min: fmtSci(shown.pmolRange[0], 2),
                    max: fmtSci(shown.pmolRange[1], 2),
                  })}
                </span>
              </span>
              <span className="primer-stat-badge">
                {`${shown.incubationTempC} °C · ${shown.incubationMin} min`}
              </span>
            </div>

            <Result
              value={fmt(shown.assembledLengthBp, 0)}
              unit="bp"
              worked={worked}
              workedLabel={t('common.worked')}
              note={t('bio.gibsonResultNote', {
                kit: t(shown.kit === 'nebuilder' ? 'bio.gibsonKitNebuilder' : 'bio.gibsonKitGibson'),
                fragments: shown.totalFragments,
                temp: shown.incubationTempC,
                min: shown.incubationMin,
              })}
              rows={[
                [
                  t('bio.gibsonKpiSize'),
                  `${fmt(shown.assembledLengthBp / 1000, 2)} kb (${shown.totalFragments} ${t('bio.gibsonFragmentsUnit')})`,
                ],
                [t('bio.gibsonKpiTotalDna'), `${fmtSci(shown.totalPmol, 3)} pmol`],
                [t('bio.gibsonKpiIncubation'), `${shown.incubationTempC} °C · ${shown.incubationMin} min`],
                [
                  t('bio.gibsonKpiRecommendedRange'),
                  `${fmtSci(shown.pmolRange[0], 2)}–${fmtSci(shown.pmolRange[1], 2)} pmol`,
                ],
              ]}
            />

            {shown.volumeOverflow && (
              <Warn>
                {t('bio.gibsonOverflowWarn', {
                  dna: fmtSci(shown.dnaVolumeUl, 2),
                  limit: fmtSci(shown.totalVolumeUl / 2, 2),
                })}
              </Warn>
            )}

            {shown.lowVolumeWarning && (
              <Warn>{t('bio.gibsonLowVolumeWarn')}</Warn>
            )}

            {shown.pmolStatus !== 'optimal' && (
              <Warn>
                {t(shown.pmolStatus === 'low' ? 'bio.gibsonPmolLowWarn' : 'bio.gibsonPmolHighWarn', {
                  total: fmtSci(shown.totalPmol, 3),
                  min: fmtSci(shown.pmolRange[0], 2),
                  max: fmtSci(shown.pmolRange[1], 2),
                  fragments: shown.totalFragments,
                })}
              </Warn>
            )}

            <div className="result gibson-recipe-card" style={{ overflowX: 'auto' }}>
              <div className="result-note">{t('bio.gibsonRecipeTitle')}</div>
              <table className="series-table">
                <thead>
                  <tr>
                    <th scope="col">{t('bio.gibsonColComponent')}</th>
                    <th scope="col">{t('bio.gibsonColLengthBp')}</th>
                    <th scope="col">{t('bio.gibsonColRatio')}</th>
                    <th scope="col">{t('bio.gibsonColPmol')}</th>
                    <th scope="col">{t('bio.gibsonColMassNg')}</th>
                    <th scope="col">{t('bio.gibsonColVolumeUl')}</th>
                    <th scope="col">{t('bio.gibsonColPipette')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                      {t(shown.kit === 'nebuilder' ? 'bio.gibsonMasterMixNebuilder' : 'bio.gibsonMasterMixGibson')}
                    </th>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                    <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                      {`${fmtSci(shown.masterMixUl, 2)} µL`}
                    </td>
                    <td>{renderPipetteBadge(shown.masterMixPipette, t)}</td>
                  </tr>

                  {fragments.map((frag) => (
                    <tr key={frag.key}>
                      <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <span
                            aria-hidden="true"
                            style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '2px',
                              background: frag.color,
                              flex: '0 0 auto',
                            }}
                          />
                          <span>{frag.name}</span>
                        </span>
                      </th>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${fmt(frag.lengthBp, 0)} bp`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {frag.ratioLabel}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${fmtSci(frag.pmol, 3)} pmol`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                        {`${fmtSci(frag.massNg, 2)} ng`}
                      </td>
                      <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                        {`${fmtSci(frag.volumeUl, 2)} µL`}
                      </td>
                      <td>{renderPipetteBadge(frag.pipette, t)}</td>
                    </tr>
                  ))}

                  <tr>
                    <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                      {t('bio.gibsonWaterRow')}
                    </th>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                    <td
                      style={{
                        fontFamily: 'var(--font-num)',
                        fontVariantNumeric: 'tabular-nums',
                        color: shown.volumeOverflow ? 'var(--err-ink)' : undefined,
                      }}
                    >
                      {`${fmtSci(shown.waterUl, 2)} µL`}
                    </td>
                    <td>{shown.waterPipette ? renderPipetteBadge(shown.waterPipette, t) : '—'}</td>
                  </tr>

                  <tr className="gibson-total-row" style={{ borderTop: '1px solid var(--border-strong)', fontWeight: 600 }}>
                    <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                      {t('bio.gibsonTotalRow')}
                    </th>
                    <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                      {`${fmt(shown.assembledLengthBp, 0)} bp`}
                    </td>
                    <td>—</td>
                    <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                      {`${fmtSci(shown.totalPmol, 3)} pmol`}
                    </td>
                    <td>—</td>
                    <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                      {`${fmtSci(mixedTotalUl, 2)} µL`}
                    </td>
                    <td>—</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <figure className="diagram">
              <svg
                ref={gibsonSvgRef}
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="diagram-svg"
                role="img"
                aria-label={t('bio.gibsonMapTitle')}
                preserveAspectRatio="xMidYMid meet"
              >
                {/* Subtle circular backbone track */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={ringR}
                  fill="none"
                  data-role="grid"
                  stroke={c.grid}
                  strokeWidth="14"
                />

                {/* Proportional fragment arcs */}
                {arcs.map((arc) => (
                  <path
                    key={`arc-${arc.key}`}
                    d={describeArc(cx, cy, ringR, arc.start, arc.end)}
                    fill="none"
                    stroke={arc.color}
                    strokeWidth="12"
                    strokeLinecap="butt"
                  />
                ))}

                {/* Overlap junction notches */}
                {arcs.map((arc) => {
                  const cos = Math.cos(arc.junction);
                  const sin = Math.sin(arc.junction);
                  const rIn = ringR - 9;
                  const rOut = ringR + 9;
                  return (
                    <g key={`junc-${arc.key}`}>
                      <line
                        x1={(cx + rIn * cos).toFixed(2)}
                        y1={(cy + rIn * sin).toFixed(2)}
                        x2={(cx + rOut * cos).toFixed(2)}
                        y2={(cy + rOut * sin).toFixed(2)}
                        stroke={c.axis}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                      <circle
                        cx={(cx + ringR * cos).toFixed(2)}
                        cy={(cy + ringR * sin).toFixed(2)}
                        r="2.2"
                        fill={c.axis}
                      />
                    </g>
                  );
                })}

                {/* Center plasmid summary */}
                <text
                  x={cx}
                  y={cy - 6}
                  textAnchor="middle"
                  fill="var(--text)"
                  fontSize="16"
                  fontWeight="700"
                  fontFamily="var(--font-num)"
                >
                  {`${fmt(shown.assembledLengthBp / 1000, 2)} kb`}
                </text>
                <text
                  x={cx}
                  y={cy + 11}
                  textAnchor="middle"
                  fill={c.label}
                  fontSize="10"
                  fontFamily="var(--font-num)"
                >
                  {`${fmt(shown.assembledLengthBp, 0)} bp`}
                </text>
                <text
                  x={cx}
                  y={cy + 25}
                  textAnchor="middle"
                  fill={c.label}
                  fontSize="9.5"
                  fontFamily="var(--font-num)"
                >
                  {`${shown.totalFragments} ${t('bio.gibsonFragmentsUnit')}`}
                </text>

                {/* Divider between circular map and fragment legend */}
                <line
                  data-role="grid"
                  x1="220"
                  y1="22"
                  x2="220"
                  y2="218"
                  stroke={c.grid}
                  strokeWidth="1"
                />

                {/* Legend header */}
                <text
                  x="234"
                  y="34"
                  fill="var(--text)"
                  fontSize="11"
                  fontWeight="600"
                >
                  {t('bio.gibsonMapLegendTitle')}
                </text>
                <text
                  x="398"
                  y="34"
                  textAnchor="end"
                  fill={c.label}
                  fontSize="9.5"
                >
                  {t('bio.gibsonMapColSize')}
                </text>
                <text
                  x="462"
                  y="34"
                  textAnchor="end"
                  fill={c.label}
                  fontSize="9.5"
                >
                  pmol
                </text>
                <text
                  x="524"
                  y="34"
                  textAnchor="end"
                  fill={c.label}
                  fontSize="9.5"
                >
                  µL
                </text>

                {/* Fragment legend rows */}
                {arcs.map((frag, idx) => {
                  const rowY = 58 + idx * 28;
                  const shortName = frag.name.length > 14 ? `${frag.name.slice(0, 13)}…` : frag.name;
                  return (
                    <g key={`leg-${frag.key}`}>
                      {idx > 0 && (
                        <line
                          data-role="grid"
                          x1="234"
                          y1={rowY - 15}
                          x2="524"
                          y2={rowY - 15}
                          stroke={c.grid}
                          strokeWidth="0.75"
                        />
                      )}
                      <rect
                        x="234"
                        y={rowY - 8}
                        width="10"
                        height="10"
                        rx="2.5"
                        fill={frag.color}
                      />
                      <text
                        x="250"
                        y={rowY}
                        fill="var(--text)"
                        fontSize="10.5"
                        fontWeight="600"
                      >
                        {shortName}
                      </text>
                      <text
                        x="398"
                        y={rowY}
                        textAnchor="end"
                        fill={c.label}
                        fontSize="10"
                        fontFamily="var(--font-num)"
                      >
                        {`${fmt(frag.lengthBp, 0)} bp`}
                      </text>
                      <text
                        x="462"
                        y={rowY}
                        textAnchor="end"
                        fill={c.label}
                        fontSize="10"
                        fontFamily="var(--font-num)"
                      >
                        {fmtSci(frag.pmol, 3)}
                      </text>
                      <text
                        x="524"
                        y={rowY}
                        textAnchor="end"
                        fill="var(--text)"
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="var(--font-num)"
                      >
                        {fmtSci(frag.volumeUl, 2)}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <div className="diagram-foot">
                <figcaption className="diagram-caption">
                  {t('bio.gibsonMapCaption')}
                </figcaption>
              </div>
              <DiagramToolbar
                svgRef={gibsonSvgRef}
                filenameBase="gibson-assembly"
                title={t('bio.gibsonMapTitle')}
                theme={theme}
              />
            </figure>
          </div>
        );
      })()}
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
