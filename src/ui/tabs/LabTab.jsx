import { useLedgerData } from '../state/ledger-data.jsx';
import { benchHaptic } from '../../runtime/haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { moleConvert, cfuPerMl, nucleicAcid, masterMix, inVivoFormulation, sdsPageGel, SDS_PAGE_RANGES, COUNTABLE_MIN, COUNTABLE_MAX } from '../../core/molbio';
import { normalizeActivePipettes, equalizeConcentrations } from '../../core/bench';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, WorkedSteps } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import DiagramToolbar from '../components/DiagramToolbar.jsx';
import BenchMode from '../components/BenchMode.jsx';
import { chartColors } from '../chart-colors.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import { saveFile } from '../../runtime/save-file';

const MODES = ['moles', 'cfu', 'nucleic', 'mix', 'invivo', 'gel'];
const ALL_MODES = [...MODES, 'equalizer'];
const NA_KINDS = ['dsDNA', 'ssDNA', 'RNA'];
const GEL_PCT_PRESETS = [8, 10, 12, 15];
const GEL_THICKNESS = [{ key: '075', resMl: 5, stackMl: 2 }, { key: '100', resMl: 7.5, stackMl: 3 }, { key: '150', resMl: 10, stackMl: 4 }];
const GEL_AXIS_TICKS = [5, 10, 15, 25, 40, 70, 100, 150, 250];
const DEFAULT_DIR = { moles: 'mass', nucleic: 'conc' };
const DEFAULT_EQ_TEXT = 'S1, 120, 30\nS2, 240, 25\nS3, 45, 20\nS4, 1500, 15\nS5, 80, 10\nS6, 320, 40';
const fmtGelVol = (ml) => (ml >= 1 ? `${fmtSci(ml, 3)} mL` : `${fmtSci(ml * 1000, 3)} µL`);
const strOr = (v, fb) => (v != null ? String(v) : fb);

function parseEqualizerSamples(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((line, i) => {
    const parts = line.split(/[\t,;]+/).map((p) => p.trim()).filter(Boolean);
    const cols = parts.length >= 2 ? parts : line.split(/\s+/).filter(Boolean);
    if (cols.length < 2) return null;
    const conc = Number(cols[1]);
    if (!Number.isFinite(conc) || conc <= 0) return null;
    const vol = cols[2] !== undefined && cols[2] !== '' ? Number(cols[2]) : undefined;
    return { id: cols[0] || `Sample-${i + 1}`, conc, ...(Number.isFinite(vol) ? { volume: vol } : {}), ...(cols[3] ? { sourceWell: cols[3] } : {}) };
  }).filter(Boolean);
}

const makeInitial = (r) => ({
  mode: r?.mode ?? 'moles',
  dir: r?.massG != null ? 'mass' : r?.concNgPerUl != null ? 'conc' : r?.copiesPerUl != null ? 'copies' : 'mass',
  formula: r?.formula ?? 'NaCl', massG: strOr(r?.massG, '5.844'), moles: strOr(r?.moles, '0.1'), volumeMl: strOr(r?.volumeMl, '500'),
  colonies: strOr(r?.colonies, '150'), dilutionFactor: strOr(r?.dilutionFactor, '10000'), platedVolume: strOr(r?.platedVolumeMl, '0.1'),
  naKind: r?.kind ?? 'dsDNA', lengthBp: strOr(r?.lengthBp, '1000'), concNg: strOr(r?.concNgPerUl, '100'), copies: strOr(r?.copiesPerUl, '1e10'), volumeUl: strOr(r?.volumeUl, '50'),
  components: r?.components ?? [{ name: '2× Master Mix', perReaction: '10' }, { name: 'Primer F', perReaction: '0.5' }, { name: 'Primer R', perReaction: '0.5' }, { name: 'Template', perReaction: '1' }],
  reactions: strOr(r?.reactions, '24'), excess: strOr(r?.excessPercent, '10'),
  reactionVolumeUl: strOr(r?.reactionVolumeUl, ''),
  doseMgKg: strOr(r?.doseMgKg, '10'), weightG: strOr(r?.weightG, '20'), doseVolumeUl: strOr(r?.doseVolumeUl, '200'), animalCount: strOr(r?.animalCount, '6'),
  overagePct: strOr(r?.overagePct, '10'), dmsoPct: strOr(r?.dmsoPct, '10'), peg300Pct: strOr(r?.peg300Pct, '40'), tween80Pct: strOr(r?.tween80Pct, '5'),
  resolvingPct: strOr(r?.resolvingPct, '10'), resolvingVolumeMl: strOr(r?.resolvingVolumeMl, '10'), stackingPct: strOr(r?.stackingPct, '4'),
  stackingVolumeMl: strOr(r?.stackingVolumeMl, '4'), gelCount: strOr(r?.gelCount, '1'), acrylamideStockPct: r?.acrylamideStockPct === 40 ? 40 : 30,
  eqSamplesText: r?.eqSamplesText ?? DEFAULT_EQ_TEXT, eqTargetConc: strOr(r?.targetConc, '50'), eqTargetVolUl: strOr(r?.targetVolumeUl, '20'),
  eqMinPipetteUl: strOr(r?.minPipetteUl, '1'), eqPlateFormat: r?.plateFormat === 384 ? '384' : '96',
});

function computeLab(s, activePipettes) {
  const { mode } = s;
  const dir = mode === 'moles' && s.dir !== 'mass' && s.dir !== 'moles' ? 'mass' : mode === 'nucleic' && s.dir !== 'conc' && s.dir !== 'copies' ? 'conc' : s.dir;
  if (mode === 'moles') {
    const inputs = { mode, formula: s.formula, volumeMl: s.volumeMl === '' ? undefined : n(s.volumeMl), ...(dir === 'mass' ? { massG: n(s.massG) } : { moles: n(s.moles) }) };
    return { inputs, outputs: moleConvert(inputs) };
  }
  if (mode === 'cfu') {
    const inputs = { mode, colonies: n(s.colonies), dilutionFactor: n(s.dilutionFactor), platedVolumeMl: n(s.platedVolume) };
    return { inputs, outputs: cfuPerMl(inputs) };
  }
  if (mode === 'nucleic') {
    const inputs = { mode, kind: s.naKind, lengthBp: n(s.lengthBp), volumeUl: s.volumeUl === '' ? undefined : n(s.volumeUl), ...(dir === 'conc' ? { concNgPerUl: n(s.concNg) } : { copiesPerUl: n(s.copies) }) };
    return { inputs, outputs: nucleicAcid(inputs) };
  }
  if (mode === 'invivo') {
    const inputs = { mode, doseMgKg: n(s.doseMgKg), weightG: n(s.weightG), doseVolumeUl: n(s.doseVolumeUl), animalCount: n(s.animalCount), overagePct: n(s.overagePct), dmsoPct: n(s.dmsoPct), peg300Pct: n(s.peg300Pct), tween80Pct: n(s.tween80Pct) };
    return { inputs, outputs: inVivoFormulation(inputs) };
  }
  if (mode === 'gel') {
    const inputs = { mode, resolvingPct: n(s.resolvingPct), resolvingVolumeMl: n(s.resolvingVolumeMl), stackingPct: n(s.stackingPct), stackingVolumeMl: n(s.stackingVolumeMl), gelCount: n(s.gelCount), acrylamideStockPct: s.acrylamideStockPct };
    return { inputs, outputs: sdsPageGel({ ...inputs, pipetteRack: activePipettes }) };
  }
  if (mode === 'equalizer') {
    const samples = parseEqualizerSamples(s.eqSamplesText);
    const inputs = { mode, samples, targetConc: n(s.eqTargetConc), targetVolumeUl: n(s.eqTargetVolUl), minPipetteUl: n(s.eqMinPipetteUl), plateFormat: Number(s.eqPlateFormat) === 384 ? 384 : 96 };
    return { inputs, outputs: equalizeConcentrations(inputs) };
  }
  const inputs = { mode, components: s.components.map((c) => ({ name: c.name, perReaction: n(c.perReaction) })), reactions: n(s.reactions), excessPercent: n(s.excess),
    ...(s.reactionVolumeUl.trim() ? { reactionVolumeUl: n(s.reactionVolumeUl) } : {}) };
  return { inputs, outputs: masterMix(inputs) };
}

export default function LabTab({ onRecord, onSave, restored, resetSignal, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [f, setF] = useState(() => makeInitial(restored));
  const [activePipettes] = useLedgerData('activePipettes', normalizeActivePipettes);
  const [benchOpen, setBenchOpen] = useState(false);
  const [submittedErr, setSubmittedErr] = useState(null);
  const [checklist, setChecklist] = useState({ key: '', rows: [] });
  const mountedRef = useRef(false);
  const gelSvgRef = useRef(null);
  const zh = locale === 'zh';

  const set = (k) => (v) => {
    setF((s) => (k === 'mode' && DEFAULT_DIR[v] ? { ...s, mode: v, dir: DEFAULT_DIR[v] } : { ...s, [k]: v }));
    setSubmittedErr(null);
  };

  useEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; return; }
    setF(makeInitial(null));
    setSubmittedErr(null);
  }, [resetSignal]);

  const live = useMemo(() => {
    try {
      const { inputs, outputs } = computeLab(f, activePipettes);
      return { res: { inputs, rawOutputs: outputs, outputs: { mode: f.mode, ...outputs } }, err: null };
    } catch (e) { return { res: null, err: errorMessage(e, t) }; }
  }, [f, activePipettes, t]);

  const shown = live.res?.outputs ?? null;
  const mixKey = shown?.mode === 'mix' ? JSON.stringify(live.res.inputs) : '';
  const checkedRows = checklist.key === mixKey ? checklist.rows : [];
  const err = submittedErr ?? live.err;
  const effectiveDir = f.mode === 'moles' && f.dir !== 'mass' && f.dir !== 'moles' ? 'mass' : f.mode === 'nucleic' && f.dir !== 'conc' && f.dir !== 'copies' ? 'conc' : f.dir;

  const worked = useMemo(() => {
    if (!shown) return [];
    if (shown.mode === 'moles') return [
      { term: t('common.worked_LabMoles'), value: t('common.worked_LabMolesStep', { mass: fmtSci(shown.massG ?? n(f.massG), 4), molarMass: fmt(shown.molarMass ?? 0, 4), moles: fmtSci(shown.moles ?? 0, 4) }) },
      { term: t('lab.particles'), value: t('common.worked_LabParticles', { moles: fmtSci(shown.moles ?? 0, 4), particles: fmtSci(shown.particles ?? 0, 4) }) },
      ...(shown.molarity != null ? [{ term: 'C', value: t('common.worked_LabMolarity', { moles: fmtSci(shown.moles ?? 0, 4), volume: fmt(n(f.volumeMl) / 1000, 4), conc: fmtSci(shown.molarity, 4) }) }] : []),
    ];
    if (shown.mode === 'cfu') return [{ term: t('common.worked_Cfu'), value: '' }, { term: 'CFU/mL', value: t('common.worked_CfuStep', { colonies: fmtSci(n(f.colonies), 4), plated: fmt(n(f.platedVolume), 4), dilution: fmtSci(n(f.dilutionFactor), 4), cfu: fmtSci(shown.cfuPerMl ?? 0, 4) }) }];
    if (shown.mode === 'nucleic') return [
      { term: t('common.worked_NaPmol'), value: '' },
      {
        term: 'pmol/µL',
        value: t('common.worked_NaStep', {
          conc: fmtSci(shown.concNgPerUl ?? 0, 4),
          bp: fmt(n(f.lengthBp), 4),
          pmol: fmtSci(shown.pmolPerUl ?? 0, 4),
        }),
      },
      { term: 'copies/µL', value: t('common.worked_NaCopies', { copies: fmtSci(shown.copiesPerUl ?? 0, 4) }) },
    ];
    if (shown.mode === 'invivo') return [
      { term: 'C', value: t('common.worked_invivoConc', { dose: fmt(n(f.doseMgKg), 3), weight: fmt(n(f.weightG), 2), volUl: fmt(n(f.doseVolumeUl), 1), conc: fmtSci(shown.workingConcMgMl ?? 0, 4) }) },
      { term: 'V', value: t('common.worked_invivoVolume', { volUl: fmt(n(f.doseVolumeUl), 1), animals: fmt(n(f.animalCount), 0), overage: fmt(n(f.overagePct), 1), totalMl: fmt(shown.totalVolumeMl ?? 0, 3) }) },
      { term: 'm', value: t('common.worked_invivoMass', { conc: fmtSci(shown.workingConcMgMl ?? 0, 4), totalMl: fmt(shown.totalVolumeMl ?? 0, 3), mass: fmtSci(shown.totalCompoundMg ?? 0, 4) }) },
      ...(shown.dmsoStockConcMgMl != null ? [{
        term: 'DMSO',
        value: t('common.worked_invivoDmsoStock', {
          mass: fmtSci(shown.totalCompoundMg ?? 0, 4),
          dmsoMl: fmtSci(shown.dmsoMl ?? 0, 3),
          stockConc: fmtSci(shown.dmsoStockConcMgMl, 4),
        }),
      }] : []),
    ];
    if (shown.mode === 'gel') return [
      { term: 'V', value: t('lab.gelWorkedTotal', { resVol: fmtSci(shown.resolvingVolumeMl, 3), count: shown.gelCount, resTotal: fmtSci(shown.totalResolvingMl, 3), stackVol: fmtSci(shown.stackingVolumeMl, 3), stackTotal: fmtSci(shown.totalStackingMl, 3) }) },
      { term: '%T', value: t('lab.gelWorkedAcry', { stock: shown.acrylamideStockPct, resAcry: fmtGelVol(shown.resolving.acrylamideMl), stackAcry: fmtGelVol(shown.stacking.acrylamideMl) }) },
      { term: 'Buffer', value: t('lab.gelWorkedAdditives', { resTris: fmtGelVol(shown.resolving.trisMl), resSds: fmtGelVol(shown.resolving.sdsMl), resAps: fmtGelVol(shown.resolving.apsMl), resTemed: fmtGelVol(shown.resolving.temedMl), stackTris: fmtGelVol(shown.stacking.trisMl), stackSds: fmtGelVol(shown.stacking.sdsMl), stackAps: fmtGelVol(shown.stacking.apsMl), stackTemed: fmtGelVol(shown.stacking.temedMl) }) },
      { term: 'ddH₂O', value: t('lab.gelWorkedWater', { resWater: fmtGelVol(shown.resolving.waterMl), stackWater: fmtGelVol(shown.stacking.waterMl) }) },
    ];
    if (shown.mode === 'equalizer') return [
      { term: 'V_s', value: 'V_s = V_target × C_target / C_i', detail: `V_target = ${fmt(shown.targetVolumeUl, 2)} µL, C_target = ${fmtSci(shown.targetConc, 4)}` },
      { term: 'V_d', value: 'V_d = V_target − V_s', detail: t('uiV3.labEqWorkedDetail', { diluent: fmt(shown.totalDiluentUl, 2), minPip: shown.minPipetteUl }) },
    ];
    return [{ term: 'n', value: t('common.worked_MixStep', { reactions: fmt(n(f.reactions), 4), excess: fmt(n(f.excess), 4), total: fmt(shown.totalReactions ?? 0, 2) }) }];
  }, [shown, f, t, zh]);

  const benchData = useMemo(() => {
    if (!shown) return null;
    if (shown.mode === 'gel') return {
      title: t('lab.gelBenchTitle', { resPct: shown.resolvingPct, stackPct: shown.stackingPct, count: shown.gelCount }),
      steps: [
        t('lab.gelBenchResolvingBase', { pct: shown.resolvingPct, water: fmtGelVol(shown.resolving.waterMl), acry: fmtGelVol(shown.resolving.acrylamideMl), tris: fmtGelVol(shown.resolving.trisMl), sds: fmtGelVol(shown.resolving.sdsMl) }),
        t('lab.gelBenchResolvingInit', { aps: fmtGelVol(shown.resolving.apsMl), temed: fmtGelVol(shown.resolving.temedMl) }),
        t('lab.gelBenchPourOverlay', { perGel: fmtSci(shown.resolvingVolumeMl, 3), count: shown.gelCount }),
        t('lab.gelBenchStackingBase', { pct: shown.stackingPct, water: fmtGelVol(shown.stacking.waterMl), acry: fmtGelVol(shown.stacking.acrylamideMl), tris: fmtGelVol(shown.stacking.trisMl), sds: fmtGelVol(shown.stacking.sdsMl) }),
        t('lab.gelBenchStackingInit', { aps: fmtGelVol(shown.stacking.apsMl), temed: fmtGelVol(shown.stacking.temedMl) }),
        t('lab.gelBenchInsertComb', { perGel: fmtSci(shown.stackingVolumeMl, 3) }),
      ],
    };
    if (shown.mode === 'mix') return {
      title: t('lab.mixBenchTitle', { reactions: fmt(shown.totalReactions, 1) }),
      steps: [
        t('lab.mixBenchPrep', { reactions: fmt(n(f.reactions), 0), excess: fmt(n(f.excess), 1), total: fmt(shown.totalReactions, 1) }),
        ...(shown.rows ?? []).map((r) => t('lab.mixBenchAdd', { name: r.name || t('lab.componentName'), total: fmt(r.total, 2), perRxn: fmt(r.perReaction, 2) })),
        t('lab.mixBenchAliquot', { totalVol: fmt(shown.totalVolume, 2) }),
      ],
    };
    return null;
  }, [shown, f.reactions, f.excess, t]);

  function run() {
    try {
      const { inputs, outputs } = computeLab(f, activePipettes);
      setSubmittedErr(null);
      const summary = f.mode === 'equalizer'
        ? t('uiV3.labEqSummary', { n: outputs.samples.length, conc: outputs.targetConc, vol: outputs.targetVolumeUl })
        : recordSummary({ kind: 'lab', inputs, outputs }, t);
      saveRecord({ kind: 'lab', inputs, outputs: f.mode === 'mix' ? { ...outputs, checkedRows } : outputs, summary });
    } catch (e) { setSubmittedErr(errorMessage(e, t)); }
  }

  function exportEqCsv() {
    if (shown?.mode !== 'equalizer' || !shown.csv) return;
    saveFile(new Blob([shown.csv], { type: 'text/csv;charset=utf-8' }), `equalizer-${shown.plateFormat}w.csv`, 'text/csv;charset=utf-8');
  }

  const eqLabel = t('uiV3.labEqLabel');

  return (
    <Workbench hasOutput={Boolean(shown || err)}>
      <WorkbenchForm
        title={t('tabs.lab')} headerAction={<ApparatusArt tab="lab" size={36} />}
        actions={
          <>
            <button type="button" className="lc-btn lc-btn--primary primary" onClick={run}>{t('common.calc')}</button>
            {benchData && <button type="button" className="lc-btn lc-btn--ghost" onClick={(e) => { e.currentTarget.focus(); setBenchOpen(true); }}><Icons.scale size={ICON_SIZE.inline} aria-hidden="true" /> {t('bench.open')}</button>}
            {shown?.mode === 'equalizer' && <button type="button" className="lc-btn lc-btn--ghost" onClick={exportEqCsv}>{t('uiV3.labEqExportCsv')}</button>}
          </>
        }
      >
        <div className="lc-form-grid">
          <FieldControl kind="select" id="lab-mode" label={t('lab.mode')} value={f.mode} onChange={set('mode')} fullWidth options={ALL_MODES.map((m) => ({ value: m, label: m === 'equalizer' ? eqLabel : t(`lab.mode_${m}`) }))} />
          {f.mode === 'moles' && (
            <>
              <FieldControl kind="text" label={t('common.formula')} value={f.formula} onChange={set('formula')} hint={t('lab.formulaHint')} fullWidth />
              <FieldControl kind="segmented" label={t('lab.direction')} value={effectiveDir} onChange={set('dir')} fullWidth options={[{ value: 'mass', label: t('lab.dirMass') }, { value: 'moles', label: t('lab.dirMoles') }]} />
              {effectiveDir === 'mass' ? <FieldControl kind="number" label={t('lab.mass')} value={f.massG} onChange={set('massG')} min="0" /> : <FieldControl kind="number" label={t('lab.moles')} value={f.moles} onChange={set('moles')} min="0" />}
              <FieldControl kind="number" label={t('lab.volumeOptional')} value={f.volumeMl} onChange={set('volumeMl')} min="0" hint={t('lab.volumeOptionalHint')} />
            </>
          )}
          {f.mode === 'cfu' && (
            <>
              <FieldControl kind="number" label={t('lab.colonies')} value={f.colonies} onChange={set('colonies')} min="0" step="1" />
              <FieldControl kind="number" label={t('lab.platedVolume')} value={f.platedVolume} onChange={set('platedVolume')} min="0" hint={t('lab.platedVolumeHint')} />
              <FieldControl kind="number" label={t('lab.dilutionFactor')} value={f.dilutionFactor} onChange={set('dilutionFactor')} min="0" hint={t('lab.dilutionFactorHint')} fullWidth />
            </>
          )}
          {f.mode === 'nucleic' && (
            <>
              <FieldControl kind="select" id="na-kind" label={t('lab.naKind')} value={f.naKind} onChange={set('naKind')} options={NA_KINDS.map((k) => ({ value: k, label: t(`lab.na_${k}`) }))} />
              <FieldControl kind="number" label={t('lab.lengthBp')} value={f.lengthBp} onChange={set('lengthBp')} min="1" hint={t('lab.lengthBpHint')} />
              <FieldControl kind="segmented" label={t('lab.direction')} value={effectiveDir} onChange={set('dir')} fullWidth options={[{ value: 'conc', label: t('lab.dirConc') }, { value: 'copies', label: t('lab.dirCopies') }]} />
              {effectiveDir === 'conc' ? <FieldControl kind="number" label={t('lab.concNg')} value={f.concNg} onChange={set('concNg')} min="0" /> : <FieldControl kind="number" label={t('lab.copies')} value={f.copies} onChange={set('copies')} min="0" />}
              <FieldControl kind="number" label={t('lab.volumeUl')} value={f.volumeUl} onChange={set('volumeUl')} min="0" hint={t('lab.volumeUlHint')} />
            </>
          )}
          {f.mode === 'mix' && (
            <>
              <FieldControl kind="table" label={t('lab.mode_mix')} value={f.components} onChange={set('components')} fullWidth columns={[{ key: 'name', label: t('lab.componentName'), placeholder: 'Reagent' }, { key: 'perReaction', label: t('lab.perReaction'), placeholder: '1' }]} />
              <FieldControl kind="number" label={t('lab.reactions')} value={f.reactions} onChange={set('reactions')} min="1" step="1" />
              <FieldControl kind="number" label={t('lab.excess')} value={f.excess} onChange={set('excess')} min="0" hint={t('lab.excessHint')} />
              <FieldControl kind="number" label={t('bench.mixVolume')} value={f.reactionVolumeUl} onChange={set('reactionVolumeUl')} min="0" unit="µL" />
              <FieldControl kind="chips" label={t('lab.excess')} value={f.excess} onChange={set('excess')} fullWidth
                options={[5, 10, 15].map((pct) => ({ value: String(pct), label: `+${pct}%` }))} />
            </>
          )}
          {f.mode === 'invivo' && (
            <>
              <FieldControl kind="number" label={t('lab.invivoDose')} value={f.doseMgKg} onChange={set('doseMgKg')} min="0" />
              <FieldControl kind="number" label={t('lab.invivoWeight')} value={f.weightG} onChange={set('weightG')} min="0" />
              <FieldControl kind="number" label={t('lab.invivoDoseVol')} value={f.doseVolumeUl} onChange={set('doseVolumeUl')} min="0" />
              <FieldControl kind="number" label={t('lab.invivoAnimalCount')} value={f.animalCount} onChange={set('animalCount')} min="1" step="1" />
              <FieldControl kind="number" label={t('lab.invivoOverage')} value={f.overagePct} onChange={set('overagePct')} min="0" hint={t('lab.invivoOverageHint')} fullWidth />
              <FieldControl kind="number" label={t('lab.invivoDmsoPct')} value={f.dmsoPct} onChange={set('dmsoPct')} min="0" />
              <FieldControl kind="number" label={t('lab.invivoPeg300Pct')} value={f.peg300Pct} onChange={set('peg300Pct')} min="0" />
              <FieldControl kind="number" label={t('lab.invivoTween80Pct')} value={f.tween80Pct} onChange={set('tween80Pct')} min="0" fullWidth hint={t('lab.invivoSalineHint', { pct: fmt(Math.max(0, 100 - (n(f.dmsoPct) || 0) - (n(f.peg300Pct) || 0) - (n(f.tween80Pct) || 0)), 1) })} />
            </>
          )}
          {f.mode === 'gel' && (
            <>
              <div className="lc-chips lc-field--full" role="group" aria-label={t('lab.gelPctPresets')}>
                {GEL_PCT_PRESETS.map((pct) => <button key={pct} type="button" className="lc-chip" aria-pressed={n(f.resolvingPct) === pct} onClick={() => set('resolvingPct')(String(pct))}>{t(`lab.gelPreset_${pct}`)}</button>)}
                {GEL_THICKNESS.map((p) => <button key={p.key} type="button" className="lc-chip" aria-pressed={n(f.resolvingVolumeMl) === p.resMl && n(f.stackingVolumeMl) === p.stackMl} onClick={() => setF((s) => ({ ...s, resolvingVolumeMl: String(p.resMl), stackingVolumeMl: String(p.stackMl) }))}>{t(`lab.gelThickness_${p.key}`)}</button>)}
              </div>
              <FieldControl kind="number" id="gel-resolving-pct" label={t('lab.gelResolvingPct')} value={f.resolvingPct} onChange={set('resolvingPct')} min="5" max="20" />
              <FieldControl kind="number" id="gel-resolving-vol" label={t('lab.gelResolvingVol')} value={f.resolvingVolumeMl} onChange={set('resolvingVolumeMl')} min="0" />
              <FieldControl kind="number" id="gel-stacking-pct" label={t('lab.gelStackingPct')} value={f.stackingPct} onChange={set('stackingPct')} min="3" max="6" />
              <FieldControl kind="number" id="gel-stacking-vol" label={t('lab.gelStackingVol')} value={f.stackingVolumeMl} onChange={set('stackingVolumeMl')} min="0" />
              <FieldControl kind="number" id="gel-count" label={t('lab.gelCount')} value={f.gelCount} onChange={set('gelCount')} min="1" step="1" hint={t('lab.gelCountHint')} />
              <FieldControl kind="segmented" label={t('lab.gelStockPct')} value={String(f.acrylamideStockPct)} onChange={(v) => set('acrylamideStockPct')(Number(v))} options={[{ value: '30', label: t('lab.gelStock30') }, { value: '40', label: t('lab.gelStock40') }]} />
            </>
          )}
          {f.mode === 'equalizer' && (
            <>
              <FieldControl kind="textarea" id="lab-eq-samples" label={t('uiV3.labEqSamples')} value={f.eqSamplesText} onChange={set('eqSamplesText')} rows={6} hint={t('uiV3.labEqSamplesHint')} fullWidth />
              <FieldControl kind="number" id="lab-eq-target-conc" label={t('uiV3.labEqTargetConc')} value={f.eqTargetConc} onChange={set('eqTargetConc')} min="0" />
              <FieldControl kind="number" id="lab-eq-target-vol" label={t('uiV3.labEqTargetVol')} value={f.eqTargetVolUl} onChange={set('eqTargetVolUl')} min="0" />
              <FieldControl kind="number" id="lab-eq-min-pip" label={t('uiV3.labEqMinPip')} value={f.eqMinPipetteUl} onChange={set('eqMinPipetteUl')} min="0.1" />
              <FieldControl kind="segmented" label={t('uiV3.labEqPlateFormat')} value={f.eqPlateFormat} onChange={set('eqPlateFormat')} options={[{ value: '96', label: '96-well' }, { value: '384', label: '384-well' }]} />
            </>
          )}
        </div>
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {shown?.mode === 'moles' && <ResultCard title={t('lab.mode_moles')} value={fmtSci(shown.moles, 4)} raw={shown.moles} unit="mol" note={t('lab.molesNote', { molarMass: fmt(shown.molarMass, 2) })} rows={[{ label: t('lab.mass'), value: fmtSci(shown.massG, 4), unit: 'g', raw: shown.massG }, { label: t('lab.particles'), value: fmtSci(shown.particles), raw: shown.particles }, ...(shown.molarity != null ? [{ label: t('lab.molarity'), value: fmtSci(shown.molarity, 4), unit: 'mol/L', raw: shown.molarity }] : [])]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'cfu' && <ResultCard title={t('lab.mode_cfu')} value={fmtSci(shown.cfuPerMl)} raw={shown.cfuPerMl} unit="CFU/mL" warning={shown.countWarning ? errorMessage(shown.countWarning, t) : null} note={t('lab.cfuNote', { min: COUNTABLE_MIN, max: COUNTABLE_MAX })} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'nucleic' && <ResultCard title={t('lab.mode_nucleic')} value={fmtSci(shown.pmolPerUl, 4)} raw={shown.pmolPerUl} unit="pmol/µL" note={t('lab.naNote', { kind: t(`lab.na_${f.naKind}`), residue: shown.residueMass })} rows={[{ label: t('lab.concNg'), value: fmtSci(shown.concNgPerUl, 3), unit: 'ng/µL', raw: shown.concNgPerUl }, { label: t('lab.copies'), value: fmtSci(shown.copiesPerUl), unit: 'copies/µL', raw: shown.copiesPerUl }, ...(shown.totalNg != null ? [{ label: t('lab.totalMass'), value: fmtSci(shown.totalNg, 3), unit: 'ng', raw: shown.totalNg }, { label: t('lab.totalPmol'), value: fmtSci(shown.totalPmol, 3), unit: 'pmol', raw: shown.totalPmol }] : [])]} onSave={run} locale={locale}><WorkedSteps steps={worked} label={t('common.worked')} locale={locale} /></ResultCard>}
        {shown?.mode === 'mix' && (
          <ResultCard title={t('lab.mode_mix')} value={fmt(shown.totalReactions, 1)} raw={shown.totalReactions} unit={t('lab.reactionUnits')} note={t('lab.mixNote', { excess: f.excess })} rows={[{ label: t('lab.total'), value: fmt(shown.totalVolume, 2), unit: 'µL', raw: shown.totalVolume }]} onSave={run} locale={locale}
            recipe={{ kind: 'lab', inputs: live.res.inputs }}>
            <fieldset className="bench-pipette-checklist">
              <legend>{t('bench.pipetteChecklist')}</legend>
              {shown.rows.map((row, i) => row.total > 0 && (
                <label key={i} className={checkedRows.includes(i) ? 'is-checked' : undefined}>
                  <input type="checkbox" checked={checkedRows.includes(i)} onChange={(event) => {
                    const next = event.target.checked;
                    setChecklist({ key: mixKey, rows: next ? [...checkedRows, i] : checkedRows.filter((index) => index !== i) });
                    benchHaptic('check');
                  }} />
                  <span>{row.isDiluent ? t('bench.mixDiluent') : row.name || t('lab.componentName')} · {fmtSci(row.total, 5)} µL</span>
                </label>
              ))}
            </fieldset>
            <table className="series-table">
              <thead><tr><th>{t('lab.colComponent')}</th><th>{t('lab.colPerReaction')}</th><th>{t('lab.colTotal')}</th></tr></thead>
              <tbody>
                {shown.rows.map((r, i) => <tr key={i}><th scope="row">{r.name}</th><td className="mono">{fmt(r.perReaction, 2)} µL</td><td className="mono">{fmt(r.total, 2)} µL</td></tr>)}
                <tr><th scope="row">{t('lab.total')}</th><td /><td className="mono">{fmt(shown.totalVolume, 2)} µL</td></tr>
              </tbody>
            </table>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'invivo' && (() => {
          const volMap = { dmso: shown.dmsoMl, peg300: shown.peg300Ml, tween80: shown.tween80Ml, saline: shown.salineMl };
          return (
            <ResultCard
              title={t('lab.mode_invivo')} value={fmtSci(shown.workingConcMgMl, 4)} raw={shown.workingConcMgMl} unit="mg/mL"
              warning={shown.warnings?.includes('high_dmso') ? t('lab.invivoHighDmsoWarn', { pct: fmt(n(f.dmsoPct), 1) }) : null}
              note={t('lab.invivoNote', { dosePerAnimal: fmt(shown.dosePerAnimalMg, 4), overage: fmt(n(f.overagePct), 1) })}
              rows={[{ label: t('lab.invivoTotalCompound'), value: fmt(shown.totalCompoundMg, 4), unit: 'mg', raw: shown.totalCompoundMg }, { label: t('lab.invivoTotalVolume'), value: fmt(shown.totalVolumeMl, 3), unit: 'mL', raw: shown.totalVolumeMl }, { label: t('lab.invivoSalinePct'), value: `${fmt(shown.salinePct, 1)}%`, raw: shown.salinePct }, ...(shown.dmsoStockConcMgMl != null ? [{ label: t('lab.invivoDmsoStockConc'), value: fmtSci(shown.dmsoStockConcMgMl, 4), unit: 'mg/mL', raw: shown.dmsoStockConcMgMl }] : [])]}
              onSave={run} locale={locale}
            >
              <div className="result-note">{t('lab.invivoOrderTitle')}</div>
              <ol className="order-steps">
                {shown.orderOfAddition.map((sv, idx) => <li key={sv} className="order-step"><span className="order-step-label">{`${idx + 1}. ${t(`lab.invivoSolvent_${sv}`)}`}</span><strong className="order-step-vol mono">{`${fmt(volMap[sv], 3)} mL`}</strong></li>)}
              </ol>
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
          );
        })()}
        {shown?.mode === 'gel' && (
          <ResultCard
            title={t('lab.mode_gel')} value={fmtSci(shown.totalResolvingMl + shown.totalStackingMl, 3)} raw={shown.totalResolvingMl + shown.totalStackingMl} unit="mL"
            warning={t('lab.gelSafetyWarn')}
            note={t('lab.gelResultNote', { count: shown.gelCount, resPct: shown.resolvingPct, stackPct: shown.stackingPct, stockPct: shown.acrylamideStockPct })}
            rows={[{ label: t('lab.gelTotalResolving'), value: fmtSci(shown.totalResolvingMl, 3), unit: 'mL', raw: shown.totalResolvingMl }, { label: t('lab.gelTotalStacking'), value: fmtSci(shown.totalStackingMl, 3), unit: 'mL', raw: shown.totalStackingMl }, { label: t('lab.gelTargetRange'), value: `${shown.separationRange.minKda}–${shown.separationRange.maxKda} kDa` }]}
            onSave={run} locale={locale}
          >
            <GelLayerTable title={t('lab.gelResolvingTitle', { pct: shown.resolvingPct })} layerName="resolving" layer={shown.resolving} stockPct={shown.acrylamideStockPct} t={t} />
            <GelLayerTable title={t('lab.gelStackingTitle', { pct: shown.stackingPct })} layerName="stacking" layer={shown.stacking} stockPct={shown.acrylamideStockPct} t={t} />
            <GelSeparationRuler svgRef={gelSvgRef} resolvingPct={shown.resolvingPct} separationRange={shown.separationRange} theme={theme} t={t} />
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {shown?.mode === 'equalizer' && (
          <ResultCard
            title={eqLabel} value={`${shown.okCount}/${shown.samples.length}`} raw={shown.okCount} unit={t('uiV3.labEqReady')}
            warning={shown.flaggedCount > 0 ? t('uiV3.labEqFlaggedWarn', { n: shown.flaggedCount }) : null}
            rows={[
              { label: t('uiV3.labEqTotalDiluent'), value: fmt(shown.totalDiluentUl, 2), unit: 'µL', raw: shown.totalDiluentUl },
              { label: t('uiV3.labEqTotalSample'), value: fmt(shown.totalSampleUl, 2), unit: 'µL', raw: shown.totalSampleUl },
              { label: t('uiV3.labEqPlates'), value: `${shown.plateMap.plateCount} × ${shown.plateFormat}-well`, raw: shown.plateMap.plateCount },
            ]}
            onSave={run} locale={locale}
          >
            <div style={{ overflowX: 'auto' }}>
              <table className="series-table">
                <thead><tr><th>{t('uiV3.labEqColWell')}</th><th>{t('uiV3.labEqColSample')}</th><th>{t('uiV3.labEqColConc')}</th><th>{t('uiV3.labEqColSampleUl')}</th><th>{t('uiV3.labEqColDiluentUl')}</th><th>{t('uiV3.labEqColStatus')}</th></tr></thead>
                <tbody>
                  {shown.samples.map((p) => (
                    <tr key={`${p.destWell}-${p.index}`}>
                      <th scope="row" className="mono">{p.destWell}</th><td>{p.id}</td><td className="mono">{fmtSci(p.conc, 4)}</td>
                      <td className="mono">{fmt(p.sampleVolumeUl, 2)}</td><td className="mono">{fmt(p.diluentVolumeUl, 2)}</td>
                      <td><span className={`inv-badge ${p.status === 'ok' ? 'is-ok' : p.status === 'sub_threshold' ? 'is-expiring' : 'is-expired'}`}>{p.status === 'ok' ? 'OK' : p.status === 'under_concentrated' ? t('uiV3.labEqUnderConc') : p.status === 'insufficient_volume' ? t('uiV3.labEqLowVol') : t('uiV3.labEqSubMin', { factor: p.recommendedIntermediateDilution })}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div aria-label={t('uiV3.labEqPlatePreview')} style={{ display: 'grid', gridTemplateColumns: `repeat(${shown.plateMap.cols}, minmax(0, 1fr))`, gap: '2px', marginTop: 'var(--s3)' }}>
              {shown.plateMap.grid.flatMap((row, r) => row.map((cell, cIdx) => (
                <span key={`${r}-${cIdx}`} title={cell ? `${cell.destWell} ${cell.id}: ${fmt(cell.sampleVolumeUl, 2)} + ${fmt(cell.diluentVolumeUl, 2)} µL (${cell.status})` : `${String.fromCharCode(65 + r)}${cIdx + 1}`} style={{ height: shown.plateFormat === 384 ? '8px' : '14px', borderRadius: '3px', background: !cell ? 'var(--surface-3)' : cell.status === 'ok' ? 'var(--accent)' : cell.status === 'sub_threshold' ? 'var(--warn-ink)' : 'var(--err-ink)', opacity: cell ? 0.85 : 0.35 }} />
              )))}
            </div>
            <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
          </ResultCard>
        )}
        {!shown && !err && <div className="lc-empty"><ApparatusArt tab="lab" size={56} /></div>}
      </WorkbenchOutput>
      {benchData && <BenchMode key={f.mode} open={benchOpen} onClose={() => setBenchOpen(false)} title={benchData.title} steps={benchData.steps} />}
    </Workbench>
  );
}

function GelLayerTable({ title, layerName, layer, stockPct, t }) {
  return (
    <div style={{ marginTop: 'var(--s3)' }}>
      <div className="gel-layer-head"><strong>{title}</strong><span className="result-note" style={{ margin: 0 }}>{t('lab.gelLayerTotal', { vol: fmtSci(layer.totalMl, 3) })}</span></div>
      <table className="series-table gel-table">
        <thead><tr><th>{t('lab.gelColReagent')}</th><th>{t('lab.gelColVolume')}</th><th>{t('lab.gelColPipette')}</th></tr></thead>
        <tbody>
          {layer.reagents.map((r) => {
            const pip = r.pipette, dec = pip && pip.stepUl < 0.1 ? 2 : 1;
            const label = r.key === 'tris' ? t('lab.gel_reagent_tris', { molarity: layerName === 'resolving' ? '1.5' : '0.5', ph: layerName === 'resolving' ? '8.8' : '6.8' }) : t(`lab.gel_reagent_${r.key}`, { pct: stockPct });
            return (
              <tr key={r.key}>
                <th scope="row">{label}{r.addLast && <span className="gel-add-last-badge" style={{ marginLeft: 'var(--s2)' }}>{t('lab.gelAddLast')}</span>}</th>
                <td className="mono">{fmtGelVol(r.volumeMl)}</td>
                <td>{pip ? <span className={`pipette-badge is-${pip.status}`} title={t(`pipette.status_${pip.status}`)}>{(pip.status === 'below_min' || pip.status === 'low_range') && <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />}{pip.status === 'multi_dispense' ? `${pip.pipette.label} ×${pip.splits} · ${pip.perSplitUl.toFixed(dec)} µL` : `${pip.pipette.label} · ${pip.dialedUl.toFixed(dec)} µL`}</span> : '—'}</td>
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
  const svgW = 540, svgH = 210, pad = { l: 64, r: 24, t: 28, b: 40 }, plotW = svgW - pad.l - pad.r, plotH = svgH - pad.t - pad.b;
  const minLog = Math.log10(4), maxLog = Math.log10(250);
  const xOf = (kda) => pad.l + ((Math.log10(Math.max(4, Math.min(250, kda))) - minLog) / (maxLog - minLog)) * plotW;
  const hasExact = SDS_PAGE_RANGES.some((e) => e.pct === resolvingPct);
  const rows = hasExact
    ? SDS_PAGE_RANGES.map((e) => ({ ...e, isActive: e.pct === resolvingPct, isCustom: false }))
    : [...SDS_PAGE_RANGES.map((e) => ({ ...e, isActive: false, isCustom: false })), { pct: resolvingPct, minKda: separationRange.minKda, maxKda: separationRange.maxKda, isActive: true, isCustom: true }];
  const rowGap = rows.length > 6 ? 5 : 7, rowH = Math.floor((plotH - 8 - (rows.length - 1) * rowGap) / rows.length);
  const topOffset = pad.t + Math.max(4, Math.floor((plotH - (rows.length * rowH + (rows.length - 1) * rowGap)) / 2));
  const bandX1 = xOf(separationRange.minKda), bandX2 = xOf(separationRange.maxKda);

  return (
    <figure className="diagram">
      <svg ref={svgRef} viewBox={`0 0 ${svgW} ${svgH}`} className="diagram-svg" role="img" aria-label={t('lab.gelRulerAria', { pct: resolvingPct, min: separationRange.minKda, max: separationRange.maxKda })} preserveAspectRatio="xMidYMid meet">
        <text x={pad.l} y={17} fill={colors.label} fontSize="10.5" fontWeight="600">{t('lab.gelRulerTitle')}</text>
        <text x={svgW - pad.r} y={17} textAnchor="end" fill={colors.curve} fontSize="10.5" fontWeight="600" fontFamily="var(--font-num)">{`${resolvingPct}%T · ${separationRange.minKda}–${separationRange.maxKda} kDa`}</text>
        {GEL_AXIS_TICKS.map((tk) => <line key={tk} x1={xOf(tk)} y1={pad.t} x2={xOf(tk)} y2={pad.t + plotH} stroke={colors.grid} strokeWidth="1" />)}
        <rect x={bandX1} y={pad.t} width={Math.max(2, bandX2 - bandX1)} height={plotH} fill={colors.band} />
        <line x1={bandX1} y1={pad.t} x2={bandX1} y2={pad.t + plotH} stroke={colors.eq} strokeWidth="1" strokeDasharray="3 3" />
        <line x1={bandX2} y1={pad.t} x2={bandX2} y2={pad.t + plotH} stroke={colors.eq} strokeWidth="1" strokeDasharray="3 3" />
        {rows.map((e, i) => {
          const y = topOffset + i * (rowH + rowGap), x1 = xOf(e.minKda), x2 = xOf(e.maxKda), midY = y + rowH / 2 + 3.5;
          const placeRight = x2 + 6 <= svgW - pad.r - 48;
          return (
            <g key={`${e.pct}-${e.isCustom ? 'c' : 's'}`}>
              <text x={pad.l - 8} y={midY} textAnchor="end" fill={e.isActive ? colors.curve : colors.label} fontSize="10" fontWeight={e.isActive ? '700' : '500'} fontFamily="var(--font-num)">{e.isCustom ? `${e.pct}%*` : `${e.pct}%`}</text>
              <rect x={x1} y={y} width={Math.max(4, x2 - x1)} height={rowH} rx={3} fill={e.isActive ? colors.curve : colors.label} fillOpacity={e.isActive ? 0.88 : 0.22} stroke={e.isActive ? colors.curve : colors.axis} strokeOpacity={e.isActive ? 1 : 0.45} strokeWidth={e.isActive ? 1.2 : 0.75} />
              <text x={placeRight ? x2 + 6 : x1 - 6} y={midY} textAnchor={placeRight ? 'start' : 'end'} fill={e.isActive ? colors.curve : colors.label} fontSize={e.isActive ? '9.5' : '9'} fontWeight={e.isActive ? '700' : '400'} fontFamily="var(--font-num)">{e.isActive ? `${e.minKda}–${e.maxKda} kDa` : `${e.minKda}–${e.maxKda}`}</text>
            </g>
          );
        })}
        <line x1={pad.l} y1={pad.t + plotH} x2={svgW - pad.r} y2={pad.t + plotH} stroke={colors.axis} strokeWidth="1" />
        {GEL_AXIS_TICKS.map((tk) => (
          <g key={`tk-${tk}`}><line x1={xOf(tk)} y1={pad.t + plotH} x2={xOf(tk)} y2={pad.t + plotH + 4} stroke={colors.axis} strokeWidth="1" /><text x={xOf(tk)} y={pad.t + plotH + 15} textAnchor="middle" fill={colors.label} fontSize="9.5" fontFamily="var(--font-num)">{tk}</text></g>
        ))}
        <text x={pad.l + plotW / 2} y={svgH - 6} textAnchor="middle" fill={colors.label} fontSize="10">{t('lab.gelRulerAxis')}</text>
      </svg>
      <div className="diagram-foot"><figcaption className="diagram-caption">{t('lab.gelRulerCaption', { pct: resolvingPct, min: separationRange.minKda, max: separationRange.maxKda })}</figcaption></div>
      <DiagramToolbar svgRef={svgRef} filenameBase="sds-page-range" title={t('lab.gelRulerTitle')} theme={theme} />
    </figure>
  );
}
