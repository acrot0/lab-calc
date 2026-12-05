import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  moleConvert, cfuPerMl, nucleicAcid, masterMix, inVivoFormulation, sdsPageGel,
  SDS_PAGE_RANGES, COUNTABLE_MIN, COUNTABLE_MAX,
} from '../../calc/lab.mjs';
import { loadActivePipettes } from '../../calc/pipette.mjs';
import { NumField, TextField, Result, Warn, Err, Worked } from '../components/Fields.jsx';
import DiagramToolbar from '../components/DiagramToolbar.jsx';
import BenchMode from '../components/BenchMode.jsx';
import { chartColors } from '../chart-colors.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { fmt, fmtSci, n, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { useLiveCalc, loadAutoSave, AUTO_SAVE_KEY } from '../use-live-calc.mjs';

/**
 * Everyday bench arithmetic: moles, plating, nucleic acids, master mixes,
 * in vivo dosing formulations, and Laemmli SDS-PAGE gel casting.
 */
const MODES = ['moles', 'cfu', 'nucleic', 'mix', 'invivo', 'gel'];
const NA_KINDS = ['dsDNA', 'ssDNA', 'RNA'];
const GEL_PCT_PRESETS = [8, 10, 12, 15];
const GEL_THICKNESS_PRESETS = [
  { key: '075', resMl: 5, stackMl: 2 },
  { key: '100', resMl: 7.5, stackMl: 3 },
  { key: '150', resMl: 10, stackMl: 4 },
];
const GEL_AXIS_TICKS = [5, 10, 15, 25, 40, 70, 100, 150, 250];
const GEL_AXIS_MIN = 4;
const GEL_AXIS_MAX = 250;

function formatGelVolume(volumeMl) {
  if (volumeMl >= 1) return `${fmtSci(volumeMl, 3)} mL`;
  return `${fmtSci(volumeMl * 1000, 3)} µL`;
}

/**
 * Which direction each mode's two-way choice starts on.
 *
 * Switching mode has to reset the direction, because the two modes share one
 * piece of state: leaving `conc` selected while the moles mode is showing means
 * neither segment is highlighted and the calculation silently takes the
 * fallback branch — a wrong answer with no visible cause.
 */
const DEFAULT_DIR = { moles: 'mass', nucleic: 'conc' };

function hasRequiredLabInputs(mode, dir, s) {
  if (mode === 'moles') {
    return Boolean(s.formula.trim() && (dir === 'mass' ? String(s.massG).trim() : String(s.moles).trim()));
  }
  if (mode === 'cfu') {
    return Boolean(String(s.colonies).trim() && String(s.dilutionFactor).trim() && String(s.platedVolumeMl).trim());
  }
  if (mode === 'nucleic') {
    return Boolean(String(s.lengthBp).trim() && (dir === 'conc' ? String(s.concNgPerUl).trim() : String(s.copiesPerUl).trim()));
  }
  if (mode === 'invivo') {
    return Boolean(
      String(s.doseMgKg).trim() && String(s.weightG).trim() && String(s.doseVolumeUl).trim()
      && String(s.animalCount).trim() && String(s.overagePct).trim() && String(s.dmsoPct).trim()
      && String(s.peg300Pct).trim() && String(s.tween80Pct).trim(),
    );
  }
  if (mode === 'gel') {
    return Boolean(
      String(s.resolvingPct).trim() && String(s.resolvingVolumeMl).trim()
      && String(s.stackingPct).trim() && String(s.stackingVolumeMl).trim()
      && String(s.gelCount).trim(),
    );
  }
  return s.components.length > 0
    && s.components.every((c) => String(c.perReaction).trim() !== '')
    && String(s.reactions).trim() !== ''
    && String(s.excess).trim() !== '';
}

/** Turn the raw string state into calc inputs plus the result. */
function compute(mode, dir, s) {
  if (mode === 'moles') {
    const inputs = {
      mode,
      formula: s.formula,
      volumeMl: s.volumeMl === '' ? undefined : n(s.volumeMl),
    };
    // The direction picks which of mass/moles is the given one; sending both
    // would be over-determined and the calc layer refuses it.
    if (dir === 'mass') inputs.massG = n(s.massG);
    else inputs.moles = n(s.moles);
    return { inputs, outputs: moleConvert(inputs) };
  }

  if (mode === 'cfu') {
    const inputs = {
      mode,
      colonies: n(s.colonies),
      dilutionFactor: n(s.dilutionFactor),
      platedVolumeMl: n(s.platedVolumeMl),
    };
    return { inputs, outputs: cfuPerMl(inputs) };
  }

  if (mode === 'nucleic') {
    const inputs = {
      mode,
      kind: s.naKind,
      lengthBp: n(s.lengthBp),
      volumeUl: s.volumeUl === '' ? undefined : n(s.volumeUl),
    };
    if (dir === 'conc') inputs.concNgPerUl = n(s.concNgPerUl);
    else inputs.copiesPerUl = n(s.copiesPerUl);
    return { inputs, outputs: nucleicAcid(inputs) };
  }

  if (mode === 'invivo') {
    const inputs = {
      mode,
      doseMgKg: n(s.doseMgKg),
      weightG: n(s.weightG),
      doseVolumeUl: n(s.doseVolumeUl),
      animalCount: n(s.animalCount),
      overagePct: n(s.overagePct),
      dmsoPct: n(s.dmsoPct),
      peg300Pct: n(s.peg300Pct),
      tween80Pct: n(s.tween80Pct),
    };
    return { inputs, outputs: inVivoFormulation(inputs) };
  }

  if (mode === 'gel') {
    const inputs = {
      mode,
      resolvingPct: n(s.resolvingPct),
      resolvingVolumeMl: n(s.resolvingVolumeMl),
      stackingPct: n(s.stackingPct),
      stackingVolumeMl: n(s.stackingVolumeMl),
      gelCount: n(s.gelCount),
      acrylamideStockPct: s.acrylamideStockPct,
    };
    return {
      inputs,
      outputs: sdsPageGel({ ...inputs, pipetteRack: s.activePipettes }),
    };
  }

  const components = s.components.map((c) => ({ name: c.name, perReaction: n(c.perReaction) }));
  const inputs = { mode, components, reactions: n(s.reactions), excessPercent: n(s.excess) };
  return { inputs, outputs: masterMix(inputs) };
}

export default function LabTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(restored?.mode ?? 'moles');
  const [dir, setDir] = useState(restored?.massG != null ? 'mass' : restored?.concNgPerUl != null ? 'conc' : restored?.copiesPerUl != null ? 'copies' : 'mass');
  const [formula, setFormula] = useState(restored?.formula ?? 'NaCl');
  const [massG, setMassG] = useState(restored?.massG != null ? String(restored.massG) : '5.844');
  const [moles, setMoles] = useState(restored?.moles != null ? String(restored.moles) : '0.1');
  const [volumeMl, setVolumeMl] = useState(restored?.volumeMl != null ? String(restored.volumeMl) : '500');
  const [colonies, setColonies] = useState(restored?.colonies != null ? String(restored.colonies) : '150');
  const [dilutionFactor, setDilutionFactor] = useState(restored?.dilutionFactor != null ? String(restored.dilutionFactor) : '10000');
  const [platedVolume, setPlatedVolume] = useState(restored?.platedVolumeMl != null ? String(restored.platedVolumeMl) : '0.1');
  const [naKind, setNaKind] = useState(restored?.kind ?? 'dsDNA');
  const [lengthBp, setLengthBp] = useState(restored?.lengthBp != null ? String(restored.lengthBp) : '1000');
  const [concNg, setConcNg] = useState(restored?.concNgPerUl != null ? String(restored.concNgPerUl) : '100');
  const [copies, setCopies] = useState(restored?.copiesPerUl != null ? String(restored.copiesPerUl) : '1e10');
  const [volumeUl, setVolumeUl] = useState(restored?.volumeUl != null ? String(restored.volumeUl) : '50');
  const [components, setComponents] = useState(restored?.components ?? [
    { name: '2× Master Mix', perReaction: '10' },
    { name: 'Primer F', perReaction: '0.5' },
    { name: 'Primer R', perReaction: '0.5' },
    { name: 'Template', perReaction: '1' },
  ]);
  const [reactions, setReactions] = useState(restored?.reactions != null ? String(restored.reactions) : '24');
  const [excess, setExcess] = useState(restored?.excessPercent != null ? String(restored.excessPercent) : '10');
  const [doseMgKg, setDoseMgKg] = useState(restored?.doseMgKg != null ? String(restored.doseMgKg) : '10');
  const [weightG, setWeightG] = useState(restored?.weightG != null ? String(restored.weightG) : '20');
  const [doseVolumeUl, setDoseVolumeUl] = useState(restored?.doseVolumeUl != null ? String(restored.doseVolumeUl) : '200');
  const [animalCount, setAnimalCount] = useState(restored?.animalCount != null ? String(restored.animalCount) : '6');
  const [overagePct, setOveragePct] = useState(restored?.overagePct != null ? String(restored.overagePct) : '10');
  const [dmsoPct, setDmsoPct] = useState(restored?.dmsoPct != null ? String(restored.dmsoPct) : '10');
  const [peg300Pct, setPeg300Pct] = useState(restored?.peg300Pct != null ? String(restored.peg300Pct) : '40');
  const [tween80Pct, setTween80Pct] = useState(restored?.tween80Pct != null ? String(restored.tween80Pct) : '5');
  const [resolvingPct, setResolvingPct] = useState(restored?.resolvingPct != null ? String(restored.resolvingPct) : '10');
  const [resolvingVolumeMl, setResolvingVolumeMl] = useState(restored?.resolvingVolumeMl != null ? String(restored.resolvingVolumeMl) : '10');
  const [stackingPct, setStackingPct] = useState(restored?.stackingPct != null ? String(restored.stackingPct) : '4');
  const [stackingVolumeMl, setStackingVolumeMl] = useState(restored?.stackingVolumeMl != null ? String(restored.stackingVolumeMl) : '4');
  const [gelCount, setGelCount] = useState(restored?.gelCount != null ? String(restored.gelCount) : '1');
  const [acrylamideStockPct, setAcrylamideStockPct] = useState(restored?.acrylamideStockPct === 40 ? 40 : 30);
  const [activePipettes, setActivePipettes] = useState(() => loadActivePipettes());
  const [benchOpen, setBenchOpen] = useState(false);
  const [submittedErr, setSubmittedErr] = useState(null);
  const [autoSave, setAutoSave] = useState(() => loadAutoSave());
  const didMountRef = useRef(false);
  const lastSavedStampRef = useRef('');
  const gelSvgRef = useRef(null);

  const effectiveDir = mode === 'moles' && dir !== 'mass' && dir !== 'moles'
    ? 'mass'
    : mode === 'nucleic' && dir !== 'conc' && dir !== 'copies'
      ? 'conc'
      : dir;

  const labSpec = {
    formula, massG, moles, volumeMl, colonies, dilutionFactor, platedVolumeMl: platedVolume,
    naKind, lengthBp, concNgPerUl: concNg, copiesPerUl: copies, volumeUl,
    components, reactions, excess,
    doseMgKg, weightG, doseVolumeUl, animalCount, overagePct, dmsoPct, peg300Pct, tween80Pct,
    resolvingPct, resolvingVolumeMl, stackingPct, stackingVolumeMl, gelCount, acrylamideStockPct,
    activePipettes,
  };

  const deps = [mode, effectiveDir, formula, massG, moles, volumeMl, colonies, dilutionFactor, platedVolume,
    naKind, lengthBp, concNg, copies, volumeUl, components, reactions, excess,
    doseMgKg, weightG, doseVolumeUl, animalCount, overagePct, dmsoPct, peg300Pct, tween80Pct,
    resolvingPct, resolvingVolumeMl, stackingPct, stackingVolumeMl, gelCount, acrylamideStockPct,
    activePipettes];

  const { result: liveResult, error: liveError, triggerNow } = useLiveCalc(() => {
    if (!hasRequiredLabInputs(mode, effectiveDir, labSpec)) return null;
    const { inputs, outputs } = compute(mode, effectiveDir, labSpec);
    return { inputs, rawOutputs: outputs, outputs: { mode, ...outputs } };
  }, deps);

  const out = liveResult?.outputs ?? null;
  const err = submittedErr ?? (liveError ? errorMessage(liveError, t) : null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const sync = () => setAutoSave(loadAutoSave());
    const syncPipettes = (e) => {
      setActivePipettes(Array.isArray(e?.detail) ? e.detail : loadActivePipettes());
    };
    const onStorage = (e) => {
      if (!e.key || e.key === AUTO_SAVE_KEY) sync();
      if (!e.key || e.key === 'lab-calc:pipettes') setActivePipettes(loadActivePipettes());
    };
    window.addEventListener('lab-calc:autosave-change', sync);
    window.addEventListener('lab-calc:pipettes-change', syncPipettes);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('lab-calc:autosave-change', sync);
      window.removeEventListener('lab-calc:pipettes-change', syncPipettes);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => { setSubmittedErr(null); }, deps);

  useEffect(() => { setBenchOpen(false); }, [mode]);

  // Switching between the two modes that own the direction selector must also
  // reset the direction itself, or the leftover value belongs to the mode that
  // is no longer on screen. Runs on the mode only, so the user's own choice
  // within a mode is not overridden.
  useEffect(() => {
    const d = DEFAULT_DIR[mode];
    if (d) setDir(d);
  }, [mode]);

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
      kind: 'lab',
      inputs: liveResult.inputs,
      outputs: liveResult.rawOutputs,
      summary: recordSummary({ kind: 'lab', inputs: liveResult.inputs, outputs: liveResult.rawOutputs }, t),
    });
  }, [autoSave, liveResult, onRecord, t]);

  function run() {
    try {
      const { inputs, outputs } = compute(mode, effectiveDir, labSpec);
      triggerNow();
      setSubmittedErr(null);
      lastSavedStampRef.current = JSON.stringify(inputs);
      onRecord({ kind: 'lab', inputs, outputs, summary: recordSummary({ kind: 'lab', inputs, outputs }, t) });
    } catch (e) {
      setSubmittedErr(errorMessage(e, t));
    }
  }

  const shown = shownFor(out, 'mode', mode);

  /*
   * Each mode's arithmetic, written out.
   *
   * These four are the bench calculations people most often do from memory and
   * get wrong by a factor of ten, so the point is to show the unit handling —
   * where the 10⁶ or the 10⁹ comes from — not just the answer.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    if (mode === 'moles') {
      const steps = [
        {
          term: t('common.worked_LabMoles'),
          value: t('common.worked_LabMolesStep', {
            mass: fmtSci(n(massG), 4),
            molarMass: fmt(shown.molarMass ?? 0, 4),
            moles: fmtSci(shown.moles ?? 0, 4),
          }),
        },
        {
          term: t('lab.particles'),
          value: t('common.worked_LabParticles', {
            moles: fmtSci(shown.moles ?? 0, 4),
            particles: fmtSci(shown.particles ?? 0, 4),
          }),
        },
      ];
      if (shown.molarity != null) {
        steps.push({
          term: 'C',
          value: t('common.worked_LabMolarity', {
            moles: fmtSci(shown.moles ?? 0, 4),
            volume: fmt(n(volumeMl) / 1000, 4),
            conc: fmtSci(shown.molarity, 4),
          }),
        });
      }
      return steps;
    }
    if (mode === 'cfu') {
      return [
        { term: t('common.worked_Cfu'), value: '' },
        {
          term: 'CFU/mL',
          value: t('common.worked_CfuStep', {
            colonies: fmtSci(n(colonies), 4),
            plated: fmt(n(platedVolume), 4),
            dilution: fmtSci(n(dilutionFactor), 4),
            cfu: fmtSci(shown.cfuPerMl ?? 0, 4),
          }),
        },
      ];
    }
    if (mode === 'nucleic') {
      return [
        { term: t('common.worked_NaPmol'), value: '' },
        {
          term: 'pmol/µL',
          value: t('common.worked_NaStep', {
            conc: fmtSci(shown.concNgPerUl ?? 0, 4),
            bp: fmt(n(lengthBp), 4),
            pmol: fmtSci(shown.pmolPerUl ?? 0, 4),
          }),
        },
        {
          term: 'copies/µL',
          value: t('common.worked_NaCopies', {
            copies: fmtSci(shown.copiesPerUl ?? 0, 4),
          }),
        },
      ];
    }
    if (mode === 'invivo') {
      const steps = [
        {
          term: 'C',
          value: t('common.worked_invivoConc', {
            dose: fmt(n(doseMgKg), 3),
            weight: fmt(n(weightG), 2),
            volUl: fmt(n(doseVolumeUl), 1),
            conc: fmtSci(shown.workingConcMgMl ?? 0, 4),
          }),
        },
        {
          term: 'V',
          value: t('common.worked_invivoVolume', {
            volUl: fmt(n(doseVolumeUl), 1),
            animals: fmt(n(animalCount), 0),
            overage: fmt(n(overagePct), 1),
            totalMl: fmt(shown.totalVolumeMl ?? 0, 3),
          }),
        },
        {
          term: 'm',
          value: t('common.worked_invivoMass', {
            conc: fmtSci(shown.workingConcMgMl ?? 0, 4),
            totalMl: fmt(shown.totalVolumeMl ?? 0, 3),
            mass: fmt(shown.totalCompoundMg ?? 0, 4),
          }),
        },
      ];
      if (shown.dmsoStockConcMgMl != null) {
        steps.push({
          term: 'DMSO',
          value: t('common.worked_invivoDmsoStock', {
            mass: fmt(shown.totalCompoundMg ?? 0, 4),
            dmsoMl: fmt(shown.dmsoMl ?? 0, 3),
            stockConc: fmtSci(shown.dmsoStockConcMgMl, 4),
          }),
        });
      }
      return steps;
    }
    if (mode === 'gel') {
      return [
        {
          term: 'V',
          value: t('lab.gelWorkedTotal', {
            resVol: fmtSci(shown.resolvingVolumeMl, 3),
            count: shown.gelCount,
            resTotal: fmtSci(shown.totalResolvingMl, 3),
            stackVol: fmtSci(shown.stackingVolumeMl, 3),
            stackTotal: fmtSci(shown.totalStackingMl, 3),
          }),
        },
        {
          term: '%T',
          value: t('lab.gelWorkedAcry', {
            stock: shown.acrylamideStockPct,
            resAcry: formatGelVolume(shown.resolving.acrylamideMl),
            stackAcry: formatGelVolume(shown.stacking.acrylamideMl),
          }),
        },
        {
          term: 'Buffer',
          value: t('lab.gelWorkedAdditives', {
            resTris: formatGelVolume(shown.resolving.trisMl),
            resSds: formatGelVolume(shown.resolving.sdsMl),
            resAps: formatGelVolume(shown.resolving.apsMl),
            resTemed: formatGelVolume(shown.resolving.temedMl),
            stackTris: formatGelVolume(shown.stacking.trisMl),
            stackSds: formatGelVolume(shown.stacking.sdsMl),
            stackAps: formatGelVolume(shown.stacking.apsMl),
            stackTemed: formatGelVolume(shown.stacking.temedMl),
          }),
        },
        {
          term: 'ddH₂O',
          value: t('lab.gelWorkedWater', {
            resWater: formatGelVolume(shown.resolving.waterMl),
            stackWater: formatGelVolume(shown.stacking.waterMl),
          }),
        },
      ];
    }
    return [
      {
        term: 'n',
        value: t('common.worked_MixStep', {
          reactions: fmt(n(reactions), 4),
          excess: fmt(n(excess), 4),
          total: fmt(shown.totalReactions ?? 0, 2),
        }),
      },
    ];
  }, [shown, mode, massG, volumeMl, colonies, platedVolume, dilutionFactor, lengthBp, reactions, excess,
    doseMgKg, weightG, doseVolumeUl, animalCount, overagePct, t]);

  const benchData = useMemo(() => {
    if (!shown) return null;
    if (shown.mode === 'gel') {
      return {
        title: t('lab.gelBenchTitle', {
          resPct: shown.resolvingPct,
          stackPct: shown.stackingPct,
          count: shown.gelCount,
        }),
        steps: [
          t('lab.gelBenchResolvingBase', {
            pct: shown.resolvingPct,
            water: formatGelVolume(shown.resolving.waterMl),
            acry: formatGelVolume(shown.resolving.acrylamideMl),
            tris: formatGelVolume(shown.resolving.trisMl),
            sds: formatGelVolume(shown.resolving.sdsMl),
          }),
          t('lab.gelBenchResolvingInit', {
            aps: formatGelVolume(shown.resolving.apsMl),
            temed: formatGelVolume(shown.resolving.temedMl),
          }),
          t('lab.gelBenchPourOverlay', {
            perGel: fmtSci(shown.resolvingVolumeMl, 3),
            count: shown.gelCount,
          }),
          t('lab.gelBenchStackingBase', {
            pct: shown.stackingPct,
            water: formatGelVolume(shown.stacking.waterMl),
            acry: formatGelVolume(shown.stacking.acrylamideMl),
            tris: formatGelVolume(shown.stacking.trisMl),
            sds: formatGelVolume(shown.stacking.sdsMl),
          }),
          t('lab.gelBenchStackingInit', {
            aps: formatGelVolume(shown.stacking.apsMl),
            temed: formatGelVolume(shown.stacking.temedMl),
          }),
          t('lab.gelBenchInsertComb', {
            perGel: fmtSci(shown.stackingVolumeMl, 3),
          }),
        ],
      };
    }
    if (shown.mode === 'mix') {
      return {
        title: t('lab.mixBenchTitle', { reactions: fmt(shown.totalReactions, 1) }),
        steps: [
          t('lab.mixBenchPrep', {
            reactions: fmt(n(reactions), 0),
            excess: fmt(n(excess), 1),
            total: fmt(shown.totalReactions, 1),
          }),
          ...(shown.rows ?? []).map((r) => t('lab.mixBenchAdd', {
            name: r.name || t('lab.componentName'),
            total: fmt(r.total, 2),
            perRxn: fmt(r.perReaction, 2),
          })),
          t('lab.mixBenchAliquot', { totalVol: fmt(shown.totalVolume, 2) }),
        ],
      };
    }
    return null;
  }, [shown, reactions, excess, t]);
  const setComponent = (i, patch) => setComponents(components.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <Card>
      <div className="field">
        <label htmlFor="lab-mode">{t('lab.mode')}</label>
        <select id="lab-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => <option key={m} value={m}>{t(`lab.mode_${m}`)}</option>)}
        </select>
      </div>

      {mode === 'moles' && (
        <>
          <TextField label={t('common.formula')} value={formula} onChange={setFormula}
            hint={t('lab.formulaHint')} />
          <Direction id="moles-dir" label={t('lab.direction')} value={dir} onChange={setDir}
            options={[['mass', t('lab.dirMass')], ['moles', t('lab.dirMoles')]]} t={t} />
          {dir === 'mass'
            ? <NumField label={t('lab.mass')} value={massG} onChange={setMassG} min="0" />
            : <NumField label={t('lab.moles')} value={moles} onChange={setMoles} min="0" />}
          <NumField label={t('lab.volumeOptional')} value={volumeMl} onChange={setVolumeMl} min="0"
            hint={t('lab.volumeOptionalHint')} />
        </>
      )}

      {mode === 'cfu' && (
        <>
          <div className="row">
            <NumField label={t('lab.colonies')} value={colonies} onChange={setColonies} min="0" step="1" />
            <NumField label={t('lab.platedVolume')} value={platedVolume} onChange={setPlatedVolume} min="0"
              hint={t('lab.platedVolumeHint')} />
          </div>
          <NumField label={t('lab.dilutionFactor')} value={dilutionFactor} onChange={setDilutionFactor} min="0"
            hint={t('lab.dilutionFactorHint')} />
        </>
      )}

      {mode === 'nucleic' && (
        <>
          <div className="field">
            <label htmlFor="na-kind">{t('lab.naKind')}</label>
            <select id="na-kind" value={naKind} onChange={(e) => setNaKind(e.target.value)}>
              {NA_KINDS.map((k) => <option key={k} value={k}>{t(`lab.na_${k}`)}</option>)}
            </select>
          </div>
          <NumField label={t('lab.lengthBp')} value={lengthBp} onChange={setLengthBp} min="1"
            hint={t('lab.lengthBpHint')} />
          <Direction id="na-dir" label={t('lab.direction')} value={dir} onChange={setDir}
            options={[['conc', t('lab.dirConc')], ['copies', t('lab.dirCopies')]]} t={t} />
          {dir === 'conc'
            ? <NumField label={t('lab.concNg')} value={concNg} onChange={setConcNg} min="0" />
            : <NumField label={t('lab.copies')} value={copies} onChange={setCopies} min="0" />}
          <NumField label={t('lab.volumeUl')} value={volumeUl} onChange={setVolumeUl} min="0"
            hint={t('lab.volumeUlHint')} />
        </>
      )}

      {mode === 'mix' && (
        <>
          <div className="ion-list">
            {components.map((c, i) => (
              // Explicit ids: every row carries the same two labels, so a
              // derived id would repeat and strand all but the first row.
              <div className="mix-row" key={i}>
                <TextField id={`mix-name-${i}`} label={t('lab.componentName')} value={c.name}
                  onChange={(v) => setComponent(i, { name: v })} />
                <NumField id={`mix-vol-${i}`} label={t('lab.perReaction')} value={c.perReaction} min="0"
                  onChange={(v) => setComponent(i, { perReaction: v })} />
                {components.length > 1 && (
                  <button className="icon-btn ion-del" aria-label={t('lab.removeComponent')}
                    onClick={() => setComponents(components.filter((_, j) => j !== i))}>×</button>
                )}
              </div>
            ))}
          </div>
          <button className="control" onClick={() => setComponents([...components, { name: '', perReaction: '1' }])}>
            + {t('lab.addComponent')}
          </button>
          <div className="row">
            <NumField label={t('lab.reactions')} value={reactions} onChange={setReactions} min="1" step="1" />
            <NumField label={t('lab.excess')} value={excess} onChange={setExcess} min="0"
              hint={t('lab.excessHint')} />
          </div>
        </>
      )}

      {mode === 'invivo' && (
        <>
          <div className="row">
            <NumField label={t('lab.invivoDose')} value={doseMgKg} onChange={setDoseMgKg} min="0" />
            <NumField label={t('lab.invivoWeight')} value={weightG} onChange={setWeightG} min="0" />
          </div>
          <div className="row">
            <NumField label={t('lab.invivoDoseVol')} value={doseVolumeUl} onChange={setDoseVolumeUl} min="0" />
            <NumField label={t('lab.invivoAnimalCount')} value={animalCount} onChange={setAnimalCount} min="1" step="1" />
          </div>
          <NumField label={t('lab.invivoOverage')} value={overagePct} onChange={setOveragePct} min="0"
            hint={t('lab.invivoOverageHint')} />
          <div className="row">
            <NumField label={t('lab.invivoDmsoPct')} value={dmsoPct} onChange={setDmsoPct} min="0" />
            <NumField label={t('lab.invivoPeg300Pct')} value={peg300Pct} onChange={setPeg300Pct} min="0" />
          </div>
          <NumField
            label={t('lab.invivoTween80Pct')}
            value={tween80Pct}
            onChange={setTween80Pct}
            min="0"
            hint={t('lab.invivoSalineHint', {
              pct: fmt(Math.max(0, 100 - (n(dmsoPct) || 0) - (n(peg300Pct) || 0) - (n(tween80Pct) || 0)), 1),
            })}
          />
        </>
      )}

      {mode === 'gel' && (
        <>
          <div className="field gel-presets">
            <span className="field-label">{t('lab.gelPctPresets')}</span>
            <div className="chip-row" role="group" aria-label={t('lab.gelPctPresets')}>
              {GEL_PCT_PRESETS.map((pct) => {
                const active = n(resolvingPct) === pct;
                return (
                  <button
                    key={pct}
                    type="button"
                    className={`chip${active ? ' is-on' : ''}`}
                    aria-pressed={active}
                    onClick={() => setResolvingPct(String(pct))}
                  >
                    {t(`lab.gelPreset_${pct}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field gel-presets">
            <span className="field-label">{t('lab.gelThicknessPresets')}</span>
            <div className="chip-row" role="group" aria-label={t('lab.gelThicknessPresets')}>
              {GEL_THICKNESS_PRESETS.map((preset) => {
                const active = n(resolvingVolumeMl) === preset.resMl && n(stackingVolumeMl) === preset.stackMl;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    className={`chip${active ? ' is-on' : ''}`}
                    aria-pressed={active}
                    onClick={() => {
                      setResolvingVolumeMl(String(preset.resMl));
                      setStackingVolumeMl(String(preset.stackMl));
                    }}
                  >
                    {t(`lab.gelThickness_${preset.key}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="row">
            <NumField id="gel-resolving-pct" label={t('lab.gelResolvingPct')} value={resolvingPct}
              onChange={setResolvingPct} min="5" max="20" />
            <NumField id="gel-resolving-vol" label={t('lab.gelResolvingVol')} value={resolvingVolumeMl}
              onChange={setResolvingVolumeMl} min="0" />
          </div>
          <div className="row">
            <NumField id="gel-stacking-pct" label={t('lab.gelStackingPct')} value={stackingPct}
              onChange={setStackingPct} min="3" max="6" />
            <NumField id="gel-stacking-vol" label={t('lab.gelStackingVol')} value={stackingVolumeMl}
              onChange={setStackingVolumeMl} min="0" />
          </div>
          <div className="row">
            <NumField id="gel-count" label={t('lab.gelCount')} value={gelCount}
              onChange={setGelCount} min="1" step="1" hint={t('lab.gelCountHint')} />
            <Direction
              id="gel-stock-pct"
              label={t('lab.gelStockPct')}
              value={acrylamideStockPct}
              onChange={setAcrylamideStockPct}
              options={[[30, t('lab.gelStock30')], [40, t('lab.gelStock40')]]}
            />
          </div>
        </>
      )}

      <button className="primary" onClick={run} style={{ marginTop: 'var(--s4)' }}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}

      {shown?.mode === 'moles' && (
        <Result value={fmtSci(shown.moles, 4)} unit="mol"
          note={t('lab.molesNote', { molarMass: fmt(shown.molarMass, 2) })}
          rows={[
            [t('lab.mass'), `${fmtSci(shown.massG, 4)} g`],
            // Particles and copy numbers run to 1e22, where a plain decimal is
            // a wall of digits and Number#toString falls back to "6.02e+22".
            // The same is true downwards: a nanogram of solute is 1e-11 mol,
            // which fmt rounds to "0" and reads as an empty tube.
            [t('lab.particles'), fmtSci(shown.particles)],
            ...(shown.molarity != null
              ? [[t('lab.molarity'), `${fmtSci(shown.molarity, 4)} mol/L`]]
              : []),
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}

      {shown?.mode === 'cfu' && (
        <Result value={fmtSci(shown.cfuPerMl)} unit="CFU/mL"
          note={t('lab.cfuNote', { min: COUNTABLE_MIN, max: COUNTABLE_MAX })}
          worked={worked} workedLabel={t('common.worked')} />
      )}
      {shown?.mode === 'cfu' && shown.countWarning && (
        <Warn>{errorMessage(shown.countWarning, t)}</Warn>
      )}

      {shown?.mode === 'nucleic' && (
        <Result value={fmtSci(shown.pmolPerUl, 4)} unit="pmol/µL"
          note={t('lab.naNote', { kind: t(`lab.na_${naKind}`), residue: shown.residueMass })}
          rows={[
            [t('lab.concNg'), `${fmtSci(shown.concNgPerUl, 3)} ng/µL`],
            [t('lab.copies'), `${fmtSci(shown.copiesPerUl)} copies/µL`],
            ...(shown.totalNg != null
              ? [[t('lab.totalMass'), `${fmtSci(shown.totalNg, 3)} ng`], [t('lab.totalPmol'), `${fmtSci(shown.totalPmol, 3)} pmol`]]
              : []),
          ]}
          worked={worked} workedLabel={t('common.worked')} />
      )}

      {shown?.mode === 'mix' && (
        <div className="result">
          <div className="result-main">
            {fmt(shown.totalReactions, 1)}<span className="unit">{t('lab.reactionUnits')}</span>
          </div>
          <div className="result-note">{t('lab.mixNote', { excess })}</div>
          <table className="series-table">
            <thead>
              <tr>
                <th scope="col">{t('lab.colComponent')}</th>
                <th scope="col">{t('lab.colPerReaction')}</th>
                <th scope="col">{t('lab.colTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.rows.map((r, i) => (
                <tr key={i}>
                  <th scope="row">{r.name}</th>
                  <td>{fmt(r.perReaction, 2)} µL</td>
                  <td>{fmt(r.total, 2)} µL</td>
                </tr>
              ))}
              <tr>
                <th scope="row">{t('lab.total')}</th>
                <td />
                <td>{fmt(shown.totalVolume, 2)} µL</td>
              </tr>
            </tbody>
          </table>
          <div className="result-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="button" className="link-btn" onClick={() => setBenchOpen(true)}>
              <Icons.scale size={ICON_SIZE.inline} aria-hidden="true" />
              {t('bench.open')}
            </button>
          </div>
          <Worked steps={worked} label={t('common.worked')} />
        </div>
      )}

      {shown?.mode === 'invivo' && (() => {
        const volMap = {
          dmso: shown.dmsoMl,
          peg300: shown.peg300Ml,
          tween80: shown.tween80Ml,
          saline: shown.salineMl,
        };
        return (
          <div>
            <Result
              value={fmtSci(shown.workingConcMgMl, 4)}
              unit="mg/mL"
              note={t('lab.invivoNote', {
                dosePerAnimal: fmt(shown.dosePerAnimalMg, 4),
                overage: fmt(n(overagePct), 1),
              })}
              rows={[
                [t('lab.invivoTotalCompound'), `${fmt(shown.totalCompoundMg, 4)} mg`],
                [t('lab.invivoTotalVolume'), `${fmt(shown.totalVolumeMl, 3)} mL`],
                [t('lab.invivoSalinePct'), `${fmt(shown.salinePct, 1)}%`],
                ...(shown.dmsoStockConcMgMl != null
                  ? [[t('lab.invivoDmsoStockConc'), `${fmtSci(shown.dmsoStockConcMgMl, 4)} mg/mL`]]
                  : []),
              ]}
              worked={worked}
              workedLabel={t('common.worked')}
            />
            {shown.warnings?.includes('high_dmso') && (
              <Warn>{t('lab.invivoHighDmsoWarn', { pct: fmt(n(dmsoPct), 1) })}</Warn>
            )}
            <div className="result">
              <div className="result-note">{t('lab.invivoOrderTitle')}</div>
              <ol className="order-steps">
                {shown.orderOfAddition.map((solvent, idx) => (
                  <li key={solvent} className="order-step">
                    <span className="order-step-label">{`${idx + 1}. ${t(`lab.invivoSolvent_${solvent}`)}`}</span>
                    <strong className="order-step-vol" style={{ fontFamily: 'var(--font-num)' }}>
                      {`${fmt(volMap[solvent], 3)} mL`}
                    </strong>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        );
      })()}

      {shown?.mode === 'gel' && (
        <div>
          <Result
            value={fmtSci(shown.totalResolvingMl + shown.totalStackingMl, 3)}
            unit="mL"
            note={t('lab.gelResultNote', {
              count: shown.gelCount,
              resPct: shown.resolvingPct,
              stackPct: shown.stackingPct,
              stockPct: shown.acrylamideStockPct,
            })}
            rows={[
              [t('lab.gelTotalResolving'), `${fmtSci(shown.totalResolvingMl, 3)} mL`],
              [t('lab.gelTotalStacking'), `${fmtSci(shown.totalStackingMl, 3)} mL`],
              [t('lab.gelTargetRange'), `${shown.separationRange.minKda}–${shown.separationRange.maxKda} kDa`],
            ]}
            worked={worked}
            workedLabel={t('common.worked')}
          />

          <div className="result-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="button" className="link-btn" onClick={() => setBenchOpen(true)}>
              <Icons.scale size={ICON_SIZE.inline} aria-hidden="true" />
              {t('bench.open')}
            </button>
          </div>

          <Warn>{t('lab.gelSafetyWarn')}</Warn>

          <GelLayerTable
            title={t('lab.gelResolvingTitle', { pct: shown.resolvingPct })}
            layerName="resolving"
            layer={shown.resolving}
            stockPct={shown.acrylamideStockPct}
            t={t}
          />
          <GelLayerTable
            title={t('lab.gelStackingTitle', { pct: shown.stackingPct })}
            layerName="stacking"
            layer={shown.stacking}
            stockPct={shown.acrylamideStockPct}
            t={t}
          />

          <GelSeparationRuler
            svgRef={gelSvgRef}
            resolvingPct={shown.resolvingPct}
            separationRange={shown.separationRange}
            theme={theme}
            t={t}
          />
        </div>
      )}

      {benchData && (
        <BenchMode
          key={mode}
          open={benchOpen}
          onClose={() => setBenchOpen(false)}
          title={benchData.title}
          steps={benchData.steps}
        />
      )}
    </Card>
  );
}

function GelLayerTable({ title, layerName, layer, stockPct, t }) {
  return (
    <div className="result gel-layer-card">
      <div className="gel-layer-head">
        <strong>{title}</strong>
        <span className="result-note" style={{ margin: 0 }}>
          {t('lab.gelLayerTotal', { vol: fmtSci(layer.totalMl, 3) })}
        </span>
      </div>
      <table className="series-table gel-table">
        <thead>
          <tr>
            <th scope="col">{t('lab.gelColReagent')}</th>
            <th scope="col">{t('lab.gelColVolume')}</th>
            <th scope="col">{t('lab.gelColPipette')}</th>
          </tr>
        </thead>
        <tbody>
          {layer.reagents.map((r) => {
            const pip = r.pipette;
            const decimals = pip && pip.stepUl < 0.1 ? 2 : 1;
            const reagentLabel = r.key === 'tris'
              ? t('lab.gel_reagent_tris', {
                molarity: layerName === 'resolving' ? '1.5' : '0.5',
                ph: layerName === 'resolving' ? '8.8' : '6.8',
              })
              : t(`lab.gel_reagent_${r.key}`, { pct: stockPct });
            return (
              <tr key={r.key}>
                <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                  <span>{reagentLabel}</span>
                  {r.addLast && (
                    <span className="gel-add-last-badge" style={{ marginLeft: 'var(--s2)' }}>
                      {t('lab.gelAddLast')}
                    </span>
                  )}
                </th>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatGelVolume(r.volumeMl)}
                </td>
                <td>
                  {pip ? (
                    <span
                      className={`pipette-badge is-${pip.status}`}
                      title={t(`pipette.status_${pip.status}`)}
                    >
                      {(pip.status === 'below_min' || pip.status === 'low_range') && (
                        <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />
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
    </div>
  );
}

function GelSeparationRuler({ svgRef, resolvingPct, separationRange, theme, t }) {
  const colors = useMemo(() => chartColors(theme), [theme]);
  const svgW = 540;
  const svgH = 210;
  const pad = { l: 64, r: 24, t: 28, b: 40 };
  const plotW = svgW - pad.l - pad.r;
  const plotH = svgH - pad.t - pad.b;

  const minLog = Math.log10(GEL_AXIS_MIN);
  const maxLog = Math.log10(GEL_AXIS_MAX);
  const xOf = (kda) => {
    const clamped = Math.max(GEL_AXIS_MIN, Math.min(GEL_AXIS_MAX, kda));
    return pad.l + ((Math.log10(clamped) - minLog) / (maxLog - minLog)) * plotW;
  };

  const hasExactMatch = SDS_PAGE_RANGES.some((entry) => entry.pct === resolvingPct);
  const rows = hasExactMatch
    ? SDS_PAGE_RANGES.map((entry) => ({ ...entry, isActive: entry.pct === resolvingPct, isCustom: false }))
    : [
      ...SDS_PAGE_RANGES.map((entry) => ({ ...entry, isActive: false, isCustom: false })),
      { pct: resolvingPct, minKda: separationRange.minKda, maxKda: separationRange.maxKda, isActive: true, isCustom: true },
    ];

  const rowGap = rows.length > 6 ? 5 : 7;
  const rowH = Math.floor((plotH - 8 - (rows.length - 1) * rowGap) / rows.length);
  const stackH = rows.length * rowH + (rows.length - 1) * rowGap;
  const topOffset = pad.t + Math.max(4, Math.floor((plotH - stackH) / 2));

  const bandX1 = xOf(separationRange.minKda);
  const bandX2 = xOf(separationRange.maxKda);
  const bandW = Math.max(2, bandX2 - bandX1);

  return (
    <figure className="diagram">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="diagram-svg"
        role="img"
        aria-label={t('lab.gelRulerAria', {
          pct: resolvingPct,
          min: separationRange.minKda,
          max: separationRange.maxKda,
        })}
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Header readout */}
        <text
          x={pad.l}
          y={17}
          fill={colors.label}
          fontSize="10.5"
          fontWeight="600"
        >
          {t('lab.gelRulerTitle')}
        </text>
        <text
          x={svgW - pad.r}
          y={17}
          textAnchor="end"
          fill={colors.curve}
          fontSize="10.5"
          fontWeight="600"
          fontFamily="var(--font-num)"
        >
          {`${resolvingPct}%T · ${separationRange.minKda}–${separationRange.maxKda} kDa`}
        </text>

        {/* Log10 vertical grid lines */}
        {GEL_AXIS_TICKS.map((tick) => {
          const x = xOf(tick);
          return (
            <line
              key={tick}
              x1={x}
              y1={pad.t}
              x2={x}
              y2={pad.t + plotH}
              stroke={colors.grid}
              strokeWidth="1"
            />
          );
        })}

        {/* Active optimal separation window band */}
        <rect
          x={bandX1}
          y={pad.t}
          width={bandW}
          height={plotH}
          fill={colors.band}
        />
        <line
          x1={bandX1}
          y1={pad.t}
          x2={bandX1}
          y2={pad.t + plotH}
          stroke={colors.eq}
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        <line
          x1={bandX2}
          y1={pad.t}
          x2={bandX2}
          y2={pad.t + plotH}
          stroke={colors.eq}
          strokeWidth="1"
          strokeDasharray="3 3"
        />

        {/* Horizontal %T range bars */}
        {rows.map((entry, idx) => {
          const y = topOffset + idx * (rowH + rowGap);
          const x1 = xOf(entry.minKda);
          const x2 = xOf(entry.maxKda);
          const barW = Math.max(4, x2 - x1);
          const midY = y + rowH / 2 + 3.5;
          const rangeLabel = `${entry.minKda}–${entry.maxKda}`;

          return (
            <g key={`${entry.pct}-${entry.isCustom ? 'custom' : 'std'}`}>
              <text
                x={pad.l - 8}
                y={midY}
                textAnchor="end"
                fill={entry.isActive ? colors.curve : colors.label}
                fontSize="10"
                fontWeight={entry.isActive ? '700' : '500'}
                fontFamily="var(--font-num)"
              >
                {entry.isCustom ? `${entry.pct}%*` : `${entry.pct}%`}
              </text>
              <rect
                x={x1}
                y={y}
                width={barW}
                height={rowH}
                rx={3}
                fill={entry.isActive ? colors.curve : colors.label}
                fillOpacity={entry.isActive ? 0.88 : 0.22}
                stroke={entry.isActive ? colors.curve : colors.axis}
                strokeOpacity={entry.isActive ? 1 : 0.45}
                strokeWidth={entry.isActive ? 1.2 : 0.75}
              />
              {entry.isActive ? (
                <text
                  x={x2 + 6 <= svgW - pad.r - 48 ? x2 + 6 : x1 - 6}
                  y={midY}
                  textAnchor={x2 + 6 <= svgW - pad.r - 48 ? 'start' : 'end'}
                  fill={colors.curve}
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="var(--font-num)"
                >
                  {`${rangeLabel} kDa`}
                </text>
              ) : (
                <text
                  x={x2 + 5 <= svgW - pad.r - 24 ? x2 + 5 : x1 - 5}
                  y={midY}
                  textAnchor={x2 + 5 <= svgW - pad.r - 24 ? 'start' : 'end'}
                  fill={colors.label}
                  fontSize="9"
                  fontFamily="var(--font-num)"
                >
                  {rangeLabel}
                </text>
              )}
            </g>
          );
        })}

        {/* Bottom log10 kDa axis */}
        <line
          x1={pad.l}
          y1={pad.t + plotH}
          x2={svgW - pad.r}
          y2={pad.t + plotH}
          stroke={colors.axis}
          strokeWidth="1"
        />
        {GEL_AXIS_TICKS.map((tick) => {
          const x = xOf(tick);
          return (
            <g key={`tick-${tick}`}>
              <line
                x1={x}
                y1={pad.t + plotH}
                x2={x}
                y2={pad.t + plotH + 4}
                stroke={colors.axis}
                strokeWidth="1"
              />
              <text
                x={x}
                y={pad.t + plotH + 15}
                textAnchor="middle"
                fill={colors.label}
                fontSize="9.5"
                fontFamily="var(--font-num)"
              >
                {tick}
              </text>
            </g>
          );
        })}
        <text
          x={pad.l + plotW / 2}
          y={svgH - 6}
          textAnchor="middle"
          fill={colors.label}
          fontSize="10"
        >
          {t('lab.gelRulerAxis')}
        </text>
      </svg>
      <div className="diagram-foot">
        <figcaption className="diagram-caption">
          {t('lab.gelRulerCaption', {
            pct: resolvingPct,
            min: separationRange.minKda,
            max: separationRange.maxKda,
          })}
        </figcaption>
      </div>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase="sds-page-range"
        title={t('lab.gelRulerTitle')}
        theme={theme}
      />
    </figure>
  );
}

/** A two-option radio pair, used where the input direction is a real choice. */
function Direction({ id, label, value, onChange, options, t }) {
  return (
    <div className="field">
      <span className="field-label" id={`${id}-label`}>{label}</span>
      <div className="seg" role="radiogroup" aria-labelledby={`${id}-label`}>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v}
            className={`seg-btn${value === v ? ' is-on' : ''}`} onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
      {t && <span className="sr-only">{t('lab.directionHint')}</span>}
    </div>
  );
}
