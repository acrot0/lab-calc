/**
 * Bench operations:
 *   - Micropipette selection, ISO 8655-2 uncertainty, and auto serial dilution
 *   - Reactive Protocol Chain DAG Engine (true Kahn topological sort, duplicate-ID
 *     rejection, cycle detection, and `{{stepId.field}}` resolution)
 *   - Batch Concentration Equalizer (`equalizeConcentrations`) with 96/384-well
 *     map and CSV-formula-safe Opentrons / Hamilton liquid-handler export
 *
 * Pure module: zero DOM, React, Node, or browser-storage dependencies.
 */

import { bufferRecipe, dilution, dilutionSeries, plateDilutionMap, retargetFromActualMass, retargetWithMolarMass, stockFromSolid, type RetargetMode } from './aqueous';
import { arrayMin } from './branded';
import { CalcError, fail, requireNonNegative, requirePositive } from './errors';
import { evaluateDag, type DagEvalResult, type DagNode, type EdgeDiagnostic, type PortSpec } from './dag';
import { gibsonAssembly, sdsPageGel } from './molbio';

/* ==========================================================================
   Micropipette Selection, Uncertainty & Auto Serial Dilution (ISO 8655-2)
   ========================================================================== */

export interface PipetteSpec {
  readonly id: string; readonly label: string; readonly minUl: number; readonly maxUl: number;
  readonly stepUl: number; readonly sysErrUl: number; readonly rndErrUl: number;
}

export const PIPETTES: readonly PipetteSpec[] = Object.freeze([
  Object.freeze({ id: 'P2', label: 'P2', minUl: 0.2, maxUl: 2, stepUl: 0.002, sysErrUl: 0.030, rndErrUl: 0.014 }),
  Object.freeze({ id: 'P10', label: 'P10', minUl: 1, maxUl: 10, stepUl: 0.02, sysErrUl: 0.12, rndErrUl: 0.08 }),
  Object.freeze({ id: 'P20', label: 'P20', minUl: 2, maxUl: 20, stepUl: 0.02, sysErrUl: 0.20, rndErrUl: 0.10 }),
  Object.freeze({ id: 'P100', label: 'P100', minUl: 10, maxUl: 100, stepUl: 0.1, sysErrUl: 0.80, rndErrUl: 0.15 }),
  Object.freeze({ id: 'P200', label: 'P200', minUl: 20, maxUl: 200, stepUl: 0.2, sysErrUl: 1.60, rndErrUl: 0.60 }),
  Object.freeze({ id: 'P1000', label: 'P1000', minUl: 100, maxUl: 1000, stepUl: 2, sysErrUl: 8.00, rndErrUl: 3.00 }),
  Object.freeze({ id: 'P5000', label: 'P5000', minUl: 500, maxUl: 5000, stepUl: 5, sysErrUl: 30.0, rndErrUl: 7.5 }),
]);

export const ALL_PIPETTE_IDS: readonly string[] = Object.freeze(PIPETTES.map((p) => p.id));
export const PIPETTE_STORAGE_KEY = 'lab-calc:pipettes';
export const DEFAULT_ACTIVE_PIPETTES: readonly string[] = Object.freeze(['P10', 'P20', 'P200', 'P1000']);

const VALID_PIPETTE_SET = new Set<string>(ALL_PIPETTE_IDS);
const LOW_RANGE_FRACTION = 0.15;
const DEFAULT_INTERMEDIATE_UL = 1000;

export interface PipetteStorageLike {
  getItem?(key: string): string | null;
  setItem?(key: string, value: string): void;
}

function sanitizePipetteIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>(), valid: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && VALID_PIPETTE_SET.has(id) && !seen.has(id)) { seen.add(id); valid.push(id); }
  }
  return valid;
}

export function normalizeActivePipettes(ids: unknown): string[] {
  const valid = sanitizePipetteIds(ids);
  return valid.length ? valid : [...DEFAULT_ACTIVE_PIPETTES];
}

/** Pure injected-storage active pipette loader (zero global storage access). */
export function loadActivePipettes(storage?: PipetteStorageLike | null): string[] {
  try {
    const raw = storage?.getItem?.(PIPETTE_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ACTIVE_PIPETTES];
    return normalizeActivePipettes(JSON.parse(raw));
  } catch { return [...DEFAULT_ACTIVE_PIPETTES]; }
}

/** Pure injected-storage active pipette saver (zero global storage access). */
export function saveActivePipettes(ids: ReadonlyArray<string>, storage?: PipetteStorageLike | null): string[] {
  const toSave = normalizeActivePipettes(ids);
  try { storage?.setItem?.(PIPETTE_STORAGE_KEY, JSON.stringify(toSave)); } catch { /* ignore */ }
  return toSave;
}

function resolveActivePipettes(activeIds?: ReadonlyArray<string>): PipetteSpec[] {
  const ids = Array.isArray(activeIds) && activeIds.length > 0 ? activeIds : null;
  const filtered = ids ? PIPETTES.filter((p) => ids.includes(p.id)) : PIPETTES;
  const pool = filtered.length > 0 ? filtered : PIPETTES;
  return [...pool].sort((a, b) => a.maxUl - b.maxUl || a.minUl - b.minUl);
}

const roundToStep = (volumeUl: number, stepUl: number): number => Number((Math.round(volumeUl / stepUl) * stepUl).toFixed(4));

function computeCombinedUnc(pipette: PipetteSpec, rawUl: number, dialedUl: number, splits = 1): number {
  return Math.hypot((splits * pipette.sysErrUl) / Math.sqrt(3), Math.sqrt(splits) * pipette.rndErrUl, Math.abs(dialedUl - rawUl) / Math.sqrt(3));
}

export type PipetteTransferStatus = 'ok' | 'low_range' | 'below_min' | 'multi_dispense';
export interface PipetteTransferPlan {
  readonly pipette: PipetteSpec; readonly rawUl: number; readonly dialedUl: number; readonly stepUl: number;
  readonly roundingErrPct: number; readonly combinedUncUl: number; readonly status: PipetteTransferStatus;
  readonly splits: number; readonly perSplitUl?: number;
}

export function planPipetteTransfer(volumeUl: number, activeIds: ReadonlyArray<string> = DEFAULT_ACTIVE_PIPETTES): PipetteTransferPlan | null {
  if (typeof volumeUl !== 'number' || !Number.isFinite(volumeUl) || volumeUl <= 0) return null;
  const pool = resolveActivePipettes(activeIds);
  const smallest = pool[0]!, largest = pool[pool.length - 1]!;
  const inRange = pool.filter((p) => p.minUl <= volumeUl && volumeUl <= p.maxUl);
  if (inRange.length > 0) {
    const pipette = inRange[0]!, dialedUl = roundToStep(volumeUl, pipette.stepUl);
    return {
      pipette, rawUl: volumeUl, dialedUl, stepUl: pipette.stepUl,
      roundingErrPct: ((dialedUl - volumeUl) / volumeUl) * 100,
      combinedUncUl: computeCombinedUnc(pipette, volumeUl, dialedUl, 1),
      status: volumeUl < pipette.maxUl * LOW_RANGE_FRACTION ? 'low_range' : 'ok', splits: 1,
    };
  }
  if (volumeUl < smallest.minUl) {
    const dialedUl = roundToStep(volumeUl, smallest.stepUl);
    return {
      pipette: smallest, rawUl: volumeUl, dialedUl, stepUl: smallest.stepUl,
      roundingErrPct: ((dialedUl - volumeUl) / volumeUl) * 100,
      combinedUncUl: computeCombinedUnc(smallest, volumeUl, dialedUl, 1), status: 'below_min', splits: 1,
    };
  }
  const belowVol = pool.filter((p) => p.maxUl < volumeUl);
  const multiPipette = belowVol.length > 0 ? belowVol[belowVol.length - 1]! : largest;
  const splits = Math.ceil(volumeUl / multiPipette.maxUl);
  const perSplitUl = roundToStep(volumeUl / splits, multiPipette.stepUl);
  const dialedUl = Number((perSplitUl * splits).toFixed(4));
  return {
    pipette: multiPipette, rawUl: volumeUl, dialedUl, perSplitUl, stepUl: multiPipette.stepUl,
    roundingErrPct: ((dialedUl - volumeUl) / volumeUl) * 100,
    combinedUncUl: computeCombinedUnc(multiPipette, volumeUl, dialedUl, splits), status: 'multi_dispense', splits,
  };
}

export function planAutoSerialDilution({
  stockConc, targetConc, finalVolumeMl, activeIds = DEFAULT_ACTIVE_PIPETTES, maxStages = 3,
}: {
  stockConc: number; targetConc: number; finalVolumeMl: number; activeIds?: ReadonlyArray<string>; maxStages?: number;
} = {} as { stockConc: number; targetConc: number; finalVolumeMl: number }) {
  requirePositive(stockConc, 'stockConc'); requirePositive(targetConc, 'targetConc');
  requirePositive(finalVolumeMl, 'finalVolumeMl'); requirePositive(maxStages, 'maxStages');
  if (stockConc <= targetConc) fail('bio.dilutionIncreases', { stockConc, targetConc });

  const stageCap = Math.max(2, Math.floor(maxStages));
  const pool = resolveActivePipettes(activeIds);
  const minActiveUl = arrayMin(pool.map((p) => p.minUl));
  const finalUl = finalVolumeMl * 1000, df = stockConc / targetConc, singleUl = finalUl / df;

  if (singleUl >= minActiveUl) {
    const pipette = planPipetteTransfer(singleUl, activeIds)!;
    const actualTargetConc = stockConc * (pipette.dialedUl / (pipette.dialedUl > finalUl ? pipette.dialedUl : finalUl));
    return {
      needed: false, stageCount: 1, totalDf: df, actualTargetConc,
      totalErrPct: ((actualTargetConc - targetConc) / targetConc) * 100,
      stages: [{ label: 'Final', stockConc, targetConc, transferUl: singleUl, diluentUl: finalUl - singleUl, finalUl, pipette }],
    };
  }

  let chosenStages = stageCap;
  for (let n = 2; n <= stageCap; n++) {
    const sDf = Math.pow(df, 1 / n);
    if (DEFAULT_INTERMEDIATE_UL / sDf >= minActiveUl && finalUl / sDf >= minActiveUl) { chosenStages = n; break; }
  }
  const stageDf = Math.pow(df, 1 / chosenStages);
  const stages = [];
  let curStockConc = stockConc;
  for (let i = 0; i < chosenStages; i++) {
    const isLast = i === chosenStages - 1, stageFinalUl = isLast ? finalUl : DEFAULT_INTERMEDIATE_UL;
    const pipette = planPipetteTransfer(stageFinalUl / stageDf, activeIds)!;
    const transferUl = pipette.dialedUl, diluentUl = Number(Math.max(0, stageFinalUl - transferUl).toFixed(4));
    const achievedConc = curStockConc * (transferUl / (transferUl + diluentUl));
    stages.push({ label: isLast ? 'Final' : `Step ${i + 1}`, stockConc: curStockConc, targetConc: achievedConc, transferUl, diluentUl, finalUl: stageFinalUl, pipette });
    curStockConc = achievedConc;
  }
  return {
    needed: true, stageCount: stages.length, totalDf: df, actualTargetConc: curStockConc,
    totalErrPct: ((curStockConc - targetConc) / targetConc) * 100, stages,
  };
}

/* ==========================================================================
   Reactive Protocol Chain DAG Engine (True Kahn Topological Sort)
   ========================================================================== */

export type WorkflowStepType = 'weigh' | 'dilute' | 'buffer' | 'series' | 'plate' | 'gel' | 'gibson';
export const WORKFLOW_STEP_TYPES: readonly WorkflowStepType[] = Object.freeze([
  'weigh', 'dilute', 'buffer', 'series', 'plate', 'gel', 'gibson',
] as const);
const STEP_TYPE_SET = new Set<string>(WORKFLOW_STEP_TYPES);

export interface WorkflowLink { readonly targetField: string; readonly sourceStepId: string; readonly sourceField: string; readonly scale?: number; readonly autoUnits?: boolean; }
export interface WorkflowStepInput {
  readonly id?: string; readonly type: string; readonly titleKey?: string | null;
  readonly inputs?: Record<string, unknown>; readonly links?: ReadonlyArray<WorkflowLink>;
  readonly refs?: ReadonlyArray<WorkflowLink> | Record<string, string>;
}

const ports = (dimension: PortSpec['dimension'], unit: string, keys: string) =>
  Object.fromEntries(keys.split(' ').map((key) => [key, { key, dimension, unit }]));
const volume = (keys: string) => ports('volume', 'mL', keys);
const microlitres = (keys: string) => ports('volume', 'uL', keys);
const molarity = (keys: string) => ports('molarity', 'M', keys);
const count = (keys: string) => ports('count', 'count', keys);
const pH = (keys: string) => ports('ph', 'pH', keys);
const fold = (keys: string) => ports('ratio', 'fold', keys);
const bp = (keys: string) => ports('length_bp', 'bp', keys);
const dnaMassConc = (key: string) => ({ [key]: { key, dimension: 'mass-concentration' as const, unit: 'ng/uL' as const } });

export function workflowPorts(step: WorkflowStepInput): Pick<DagNode, 'inputs' | 'outputs'> {
  switch (step.type) {
    case 'weigh': return {
      inputs: { ...molarity('molarity'), ...volume('volumeMl'), ...ports('ratio', '%', 'purityPct') },
      outputs: { ...molarity('molarity'), ...volume('volumeMl finalVolumeMl'), ...ports('mass', 'g', 'massG') },
    };
    case 'dilute': {
      const legacyDna = step.titleKey === 'workflow.preset.gibsonPrep.step1' || step.inputs?.concentrationBasis === 'ng/uL';
      const concentrations = legacyDna ? { ...dnaMassConc('stockConc'), ...dnaMassConc('targetConc') } : molarity('stockConc targetConc');
      return {
        inputs: { ...concentrations, ...volume('targetVolumeMl volumeMl'), ...microlitres('volumeUl') },
        outputs: { ...concentrations, ...volume('targetVolumeMl stockVolumeMl diluentVolumeMl'), ...fold('foldDilution') },
      };
    }
    case 'buffer': return {
      inputs: { ...pH('targetPh'), ...molarity('totalConc totalMolarity'), ...volume('volumeMl') },
      outputs: { ...pH('targetPh'), ...molarity('totalConc totalMolarity acidConc baseConc'), ...volume('volumeMl'), ...fold('ratio') },
    };
    case 'series': return {
      inputs: { ...molarity('startConc stockConc'), ...fold('factor'), ...count('steps'), ...volume('stepVolumeMl volumeMl') },
      outputs: { ...molarity('stockConc finalConc'), ...volume('stepVolumeMl'), ...count('steps'), ...fold('factor') },
    };
    case 'plate': return {
      inputs: { ...ports('molarity', 'mM', 'topConc stockConc'), ...fold('factor'), ...ports('ratio', '%', 'overagePct'), ...count('steps replicates blankWells'), ...microlitres('wellVolumeUl') },
      outputs: { ...ports('molarity', 'mM', 'stockConc'), ...microlitres('transferUl totalStockUl totalDiluentUl wellVolumeUl'), ...count('steps replicates') },
    };
    case 'gel': return {
      inputs: { ...volume('resolvingVolumeMl stackingVolumeMl'), ...count('gelCount'), ...ports('ratio', '%', 'resolvingPct stackingPct acrylamideStockPct') },
      outputs: { ...volume('totalResolvingMl totalStackingMl'), ...count('gelCount') },
    };
    case 'gibson': return {
      inputs: { ...bp('vectorLengthBp overlapBp'), ...microlitres('totalVolumeUl'), ...dnaMassConc('vectorConcNgUl') },
      outputs: { ...microlitres('masterMixUl waterUl'), ...bp('assembledLengthBp') },
    };
    default: return { inputs: {}, outputs: {} };
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

export const WORKFLOW_PRESETS = deepFreeze([
  {
    id: 'drug-plate', category: 'chem' as const,
    steps: [
      { id: 'step-1', type: 'weigh', titleKey: 'workflow.preset.drugPlate.step1', inputs: { formula: 'Compound A', mw: 350, molarity: 0.01, volumeMl: 1 }, links: [] },
      { id: 'step-2', type: 'plate', titleKey: 'workflow.preset.drugPlate.step2', inputs: { topConc: 10, factor: 3, steps: 8, wellVolumeUl: 100, replicates: 3, blankWells: 1, direction: 'across', overagePct: 10 }, links: [{ targetField: 'topConc', sourceStepId: 'step-1', sourceField: 'molarity', scale: 1000 }] },
    ],
  },
  {
    id: 'sds-page-prep', category: 'bio' as const,
    steps: [
      { id: 'step-1', type: 'weigh', titleKey: 'workflow.preset.sdsPagePrep.step1', inputs: { formula: 'C4H11NO3', molarity: 1.5, volumeMl: 100 }, links: [] },
      { id: 'step-2', type: 'buffer', titleKey: 'workflow.preset.sdsPagePrep.step2', inputs: { pKa: 8.06, targetPh: 8.8, totalMolarity: 0.375, volumeMl: 50 }, links: [{ targetField: 'totalMolarity', sourceStepId: 'step-1', sourceField: 'molarity', scale: 0.25 }, { targetField: 'volumeMl', sourceStepId: 'step-1', sourceField: 'volumeMl', scale: 0.5 }] },
      { id: 'step-3', type: 'gel', titleKey: 'workflow.preset.sdsPagePrep.step3', inputs: { resolvingPct: 10, resolvingVolumeMl: 5, stackingPct: 4, stackingVolumeMl: 2, gelCount: 2, acrylamideStockPct: 30 }, links: [] },
    ],
  },
  {
    id: 'std-curve-prep', category: 'chem' as const,
    steps: [
      { id: 'step-1', type: 'weigh', titleKey: 'workflow.preset.stdCurvePrep.step1', inputs: { formula: 'NaCl', molarity: 0.1, volumeMl: 100 }, links: [] },
      { id: 'step-2', type: 'dilute', titleKey: 'workflow.preset.stdCurvePrep.step2', inputs: { stockConc: 0.1, targetConc: 0.01, targetVolumeMl: 50 }, links: [{ targetField: 'stockConc', sourceStepId: 'step-1', sourceField: 'molarity', scale: 1 }] },
      { id: 'step-3', type: 'series', titleKey: 'workflow.preset.stdCurvePrep.step3', inputs: { startConc: 0.01, factor: 2, steps: 6, stepVolumeMl: 1 }, links: [{ targetField: 'startConc', sourceStepId: 'step-2', sourceField: 'targetConc', scale: 1 }] },
    ],
  },
  {
    id: 'gibson-prep', category: 'bio' as const,
    steps: [
      { id: 'step-1', type: 'dilute', titleKey: 'workflow.preset.gibsonPrep.step1', inputs: { stockConc: 200, targetConc: 50, targetVolumeMl: 0.02 }, links: [] },
      { id: 'step-2', type: 'gibson', titleKey: 'workflow.preset.gibsonPrep.step2', inputs: { vectorLengthBp: 5000, vectorConcNgUl: 50, vectorPmol: 0.05, totalVolumeUl: 20, kit: 'nebuilder', inserts: [{ name: 'Insert 1', lengthBp: 1200, concNgUl: 40, ratio: 2 }, { name: 'Insert 2', lengthBp: 800, concNgUl: 35, ratio: 2 }] }, links: [{ targetField: 'vectorConcNgUl', sourceStepId: 'step-1', sourceField: 'targetConc', scale: 1 }] },
    ],
  },
]);

const tidy = (n: number): number => (Number.isFinite(n) ? Number(n.toPrecision(6)) : n);
const fmtNum = (v: unknown, d = 3): string =>
  typeof v !== 'number' || !Number.isFinite(v) ? '—' : (Math.abs(v) > 0 && Math.abs(v) < 0.001 ? Number(v.toExponential(d)).toString() : Number(v.toFixed(d)).toString());

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneValue) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = cloneValue(v);
    return out as T;
  }
  return value;
}

const scaleField = (inp: Record<string, unknown>, key: string, factor: number): void => {
  if (typeof inp[key] === 'number' && Number.isFinite(inp[key])) inp[key] = tidy((inp[key] as number) * factor);
};

export function scaleWorkflowSteps(steps: ReadonlyArray<WorkflowStepInput>, factor: number) {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) throw new CalcError('scaleFactorInvalid', { value: factor });
  return (Array.isArray(steps) ? steps : []).map((step) => {
    const cloned = {
      ...step,
      inputs: cloneValue((step?.inputs ?? {}) as Record<string, unknown>),
      links: Array.isArray(step?.links) ? step.links.map((l: WorkflowLink) => ({ ...l })) : [],
    };
    if (factor === 1) return cloned;
    const inp = cloned.inputs;
    switch (cloned.type) {
      case 'weigh': scaleField(inp, 'volumeMl', factor); scaleField(inp, 'massG', factor); break;
      case 'dilute': scaleField(inp, 'targetVolumeMl', factor); scaleField(inp, 'volumeMl', factor); scaleField(inp, 'volumeUl', factor); break;
      case 'buffer': scaleField(inp, 'volumeMl', factor); break;
      case 'series': scaleField(inp, 'stepVolumeMl', factor); scaleField(inp, 'volumeMl', factor); break;
      case 'plate': scaleField(inp, 'wellVolumeUl', factor); break;
      case 'gel': {
        const cur = typeof inp.gelCount === 'number' && Number.isFinite(inp.gelCount) ? inp.gelCount : 1;
        const sc = tidy(cur * factor);
        if (sc >= 1 && sc <= 20) inp.gelCount = sc;
        else {
          inp.gelCount = cur;
          inp.resolvingVolumeMl = tidy((typeof inp.resolvingVolumeMl === 'number' ? inp.resolvingVolumeMl : 10) * factor);
          inp.stackingVolumeMl = tidy((typeof inp.stackingVolumeMl === 'number' ? inp.stackingVolumeMl : 4) * factor);
        }
        break;
      }
      case 'gibson':
        inp.totalVolumeUl = tidy((typeof inp.totalVolumeUl === 'number' && Number.isFinite(inp.totalVolumeUl) ? inp.totalVolumeUl : 20) * factor);
        inp.vectorPmol = tidy((typeof inp.vectorPmol === 'number' && Number.isFinite(inp.vectorPmol) ? inp.vectorPmol : 0.05) * factor);
        break;
      default: break;
    }
    return cloned;
  });
}

const pickKeys = (src: Record<string, unknown>, keys: readonly string[]) => {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k];
  return out;
};

const STEP_RUNNERS: Readonly<Record<WorkflowStepType, (inp: Record<string, unknown>) => Record<string, unknown>>> = {
  weigh: (inp) => {
    if (inp.actualMassG !== undefined && inp.actualMassG !== '') {
      const args = {
        formula: inp.formula as string, plannedMolarity: inp.molarity as number,
        plannedVolumeMl: inp.volumeMl as number, actualMassG: inp.actualMassG as number,
        purityPct: inp.purityPct as number | undefined, mode: (inp.retargetMode ?? 'lock-concentration') as RetargetMode,
      };
      const actual = typeof inp.mw === 'number' ? retargetWithMolarMass(args, inp.mw) : retargetFromActualMass(args);
      return {
        massG: args.actualMassG, plannedMassG: actual.plannedMassG, molarMass: actual.molarMass, moles: actual.actualMoles,
        molarity: actual.actualMolarity, volumeMl: actual.actualVolumeMl, finalVolumeMl: actual.actualVolumeMl,
        gravimetricAudit: {
          planned: { massG: actual.plannedMassG, molarity: args.plannedMolarity, volumeMl: args.plannedVolumeMl },
          actual: { massG: args.actualMassG, molarity: actual.actualMolarity, volumeMl: actual.actualVolumeMl },
          massDeltaPct: actual.massDeltaPct, retargetMode: actual.mode,
        },
      };
    }
    if (typeof inp.mw === 'number') {
      requirePositive(inp.mw, 'mw'); requireNonNegative(inp.molarity, 'molarity'); requirePositive(inp.volumeMl, 'volume');
      const moles = (inp.molarity as number) * ((inp.volumeMl as number) / 1000);
      return { massG: moles * inp.mw, molarMass: inp.mw, moles, finalVolumeMl: inp.volumeMl };
    }
    return stockFromSolid({ formula: inp.formula as string, molarity: inp.molarity as number, volumeMl: inp.volumeMl as number }) as unknown as Record<string, unknown>;
  },
  dilute: (inp) => dilution({
    stockConc: inp.stockConc as number, targetConc: inp.targetConc as number,
    targetVolumeMl: (inp.targetVolumeMl ?? (typeof inp.volumeUl === 'number' ? inp.volumeUl / 1000 : inp.volumeMl)) as number,
  }) as unknown as Record<string, unknown>,
  buffer: (inp) => {
    if (inp.volumeMl !== undefined) requirePositive(inp.volumeMl, 'volumeMl');
    const res = bufferRecipe({ pKa: inp.pKa as number, targetPh: inp.targetPh as number, totalConc: (inp.totalConc ?? inp.totalMolarity) as number }) as unknown as Record<string, unknown>;
    return inp.volumeMl !== undefined ? { ...res, volumeMl: inp.volumeMl } : res;
  },
  series: (inp) => {
    const stockConc = (inp.stockConc ?? inp.startConc) as number, stepVolumeMl = (inp.stepVolumeMl ?? inp.volumeMl ?? 100) as number;
    const series = dilutionSeries({ stockConc, factor: inp.factor as number, steps: inp.steps as number, stepVolumeMl }) as Array<{ conc: number }>;
    return { series, stockConc, factor: inp.factor, steps: inp.steps, stepVolumeMl, finalConc: series.length > 0 ? series[series.length - 1]!.conc : null };
  },
  plate: (inp) => plateDilutionMap({
    stockConc: inp.stockConc ?? inp.topConc,
    ...pickKeys(inp, ['factor', 'steps', 'wellVolumeUl', 'replicates', 'blankWells', 'direction', 'overagePct', 'activePipettes']),
  } as Parameters<typeof plateDilutionMap>[0]) as unknown as Record<string, unknown>,
  gel: (inp) => sdsPageGel(pickKeys(inp, ['resolvingPct', 'resolvingVolumeMl', 'stackingPct', 'stackingVolumeMl', 'gelCount', 'acrylamideStockPct', 'pipetteRack']) as Parameters<typeof sdsPageGel>[0]) as unknown as Record<string, unknown>,
  gibson: (inp) => gibsonAssembly({
    vectorLengthBp: inp.vectorLengthBp, vectorConcNgUl: inp.vectorConcNgUl, inserts: inp.inserts,
    ...pickKeys(inp, ['vectorPmol', 'totalVolumeUl', 'kit', 'overlapBp', 'circular', 'pipetteRack']),
  } as Parameters<typeof gibsonAssembly>[0]) as unknown as Record<string, unknown>,
};

export interface WorkflowBenchStep { readonly stepIndex: number; readonly stepId: string; readonly type: string; readonly label: string; readonly detail: string; }

function buildBenchStepsForStep(stepIndex: number, stepId: string, type: string, inputs: Record<string, unknown>, output: Record<string, unknown>): WorkflowBenchStep[] {
  const make = (label: string, detail: string): WorkflowBenchStep => ({ stepIndex, stepId, type, label, detail });
  switch (type) {
    case 'weigh':
      return [
        make(output.gravimetricAudit ? 'Verify measured solid' : 'Weigh solid', `${inputs.formula || 'Solute'}: ${fmtNum(output.massG, 4)} g (MW ${fmtNum(output.molarMass, 2)} g/mol)`),
        make(output.gravimetricAudit ? 'Dissolve & use calibrated glassware' : 'Dissolve & make up to mark', `${fmtNum(output.finalVolumeMl, 3)} mL -> ${fmtNum(output.molarity ?? inputs.molarity, 4)} mol/L`),
      ];
    case 'dilute': {
      const tv = inputs.targetVolumeMl ?? (typeof inputs.volumeUl === 'number' ? inputs.volumeUl / 1000 : inputs.volumeMl);
      return [
        make('Pipette stock', `${fmtNum(output.stockVolumeMl, 4)} mL stock + ${fmtNum(output.diluentVolumeMl, 4)} mL diluent`),
        make('Mix diluted solution', `Final ${fmtNum(tv, 4)} mL (${fmtNum(inputs.targetConc, 4)}, ${fmtNum(output.foldDilution, 2)}x)`),
      ];
    }
    case 'buffer':
      return [
        make('Combine buffer components', `pH ${fmtNum(output.targetPh, 2)} (pKa ${fmtNum(output.pKa, 2)}), ${output.acidConc != null ? `HA ${fmtNum(output.acidConc, 4)} M / A- ${fmtNum(output.baseConc, 4)} M` : `ratio ${fmtNum(output.ratio, 3)}`}`),
        make('Adjust pH & dilute', `Target pH ${fmtNum(output.targetPh, 2)}${output.volumeMl != null ? `, ${fmtNum(output.volumeMl, 3)} mL` : ''}`),
      ];
    case 'series':
      return [
        make('Aliquot diluent', `${output.steps} tubes × ${fmtNum(output.stepVolumeMl, 3)} mL (${fmtNum(output.factor, 2)}x serial)`),
        make('Perform serial transfer', `${fmtNum((output.series as Array<{ stockVolumeMl?: number }> | undefined)?.[0]?.stockVolumeMl, 4)} mL/step (${fmtNum(output.stockConc, 4)} -> ${fmtNum(output.finalConc, 4)})`),
      ];
    case 'plate':
      return [
        make('Dispense plate diluent', `${fmtNum(output.totalDiluentUl, 1)} uL total (${fmtNum(output.wellVolumeUl, 1)} uL/well, ${output.replicates} reps)`),
        make('Load top wells & serial transfer', `${fmtNum(output.totalStockUl, 1)} uL stock (${fmtNum(output.stockConc, 3)}), transfer ${fmtNum(output.transferUl, 2)} uL/step (${output.steps} steps, ${output.direction})`),
      ];
    case 'gel': {
      const r = output.resolving as Record<string, unknown>, s = output.stacking as Record<string, unknown>;
      return [
        make('Cast resolving gel', `${output.resolvingPct}% (${fmtNum(output.totalResolvingMl, 2)} mL, ${output.gelCount} gel(s)): H2O ${fmtNum(r.waterMl, 3)} mL, Acry ${fmtNum(r.acrylamideMl, 3)} mL, Tris ${fmtNum(r.trisMl, 3)} mL, SDS ${fmtNum(r.sdsMl, 3)} mL, APS ${fmtNum(r.apsMl, 3)} mL, TEMED ${fmtNum(r.temedMl, 4)} mL`),
        make('Cast stacking gel', `${output.stackingPct}% (${fmtNum(output.totalStackingMl, 2)} mL): H2O ${fmtNum(s.waterMl, 3)} mL, Acry ${fmtNum(s.acrylamideMl, 3)} mL, Tris ${fmtNum(s.trisMl, 3)} mL, SDS ${fmtNum(s.sdsMl, 3)} mL, APS ${fmtNum(s.apsMl, 3)} mL, TEMED ${fmtNum(s.temedMl, 4)} mL`),
      ];
    }
    case 'gibson': {
      const ins = (output.inserts as Array<{ name: string; volumeUl: number }>).map((x) => `${x.name} ${fmtNum(x.volumeUl, 2)} uL`).join(' + ');
      return [
        make('Assemble DNA & Master Mix', `${fmtNum(output.masterMixUl, 2)} uL 2x MM + vector ${fmtNum((output.vector as { volumeUl: number }).volumeUl, 2)} uL + ${ins} + H2O ${fmtNum(output.waterUl, 2)} uL`),
        make('Incubate assembly', `${output.incubationTempC} C for ${output.incubationMin} min (${output.totalFragments} fragments, ${output.assembledLengthBp} bp)`),
      ];
    }
    default: return [];
  }
}

const TEMPLATE_REF_RE = /^\{\{\s*([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)\s*\}\}$/;

export function collectStepLinks(step: WorkflowStepInput): WorkflowLink[] {
  const combined: WorkflowLink[] = [];
  if (Array.isArray(step.links)) combined.push(...step.links);
  if (Array.isArray(step.refs)) combined.push(...step.refs);
  else if (step.refs && typeof step.refs === 'object') {
    for (const [targetField, refExpr] of Object.entries(step.refs)) {
      if (typeof refExpr === 'string') {
        const dot = refExpr.indexOf('.');
        if (dot > 0 && dot < refExpr.length - 1) {
          combined.push({ targetField, sourceStepId: refExpr.slice(0, dot), sourceField: refExpr.slice(dot + 1), scale: 1 });
        }
      }
    }
  }
  for (const [targetField, val] of Object.entries(step.inputs ?? {})) {
    if (typeof val === 'string') {
      const m = TEMPLATE_REF_RE.exec(val.trim());
      if (m) combined.push({ targetField, sourceStepId: m[1]!, sourceField: m[2]!, scale: 1 });
    }
  }
  return combined;
}

export function unlinkWorkflowField(step: WorkflowStepInput, targetField: string, inheritedValue?: number): WorkflowStepInput {
  const inputs = { ...step.inputs };
  if (inheritedValue !== undefined) {
    inputs[targetField] = inheritedValue;
  } else if (typeof inputs[targetField] === 'string' && TEMPLATE_REF_RE.test(inputs[targetField].trim())) {
    delete inputs[targetField];
  }
  const refs = Array.isArray(step.refs) ? step.refs.filter((ref) => ref?.targetField !== targetField)
    : step.refs && Object.fromEntries(Object.entries(step.refs).filter(([key]) => key !== targetField));
  return { ...step, inputs, refs, links: (step.links ?? []).filter((link) => link?.targetField !== targetField) };
}

export interface WorkflowStepResult {
  readonly id: string; readonly type: string; readonly titleKey: string | null;
  readonly effectiveInputs: Record<string, unknown>;
  readonly pipedFields: Record<string, { sourceStepId: string; sourceField: string; scale: number; rawValue: unknown; value: unknown }>;
  readonly warnings: Array<{ targetField: string | undefined; sourceStepId: string | undefined; sourceField: string | undefined; reason: string }>;
  readonly output: Record<string, unknown> | null;
  readonly retargeted?: boolean;
  readonly error: { code: string; params: Record<string, unknown>; message: string } | null;
  readonly benchSteps: WorkflowBenchStep[];
}

function resolveStepLinks(
  links: readonly EdgeDiagnostic[], completed: Readonly<Record<string, WorkflowStepResult>>,
  effectiveInputs: Record<string, unknown>,
) {
  const pipedFields: WorkflowStepResult['pipedFields'] = {};
  const warnings: WorkflowStepResult['warnings'] = [];
  for (const link of links) {
    const { toInput: targetField, fromStepId: sourceStepId, fromPort: sourceField, factor, status } = link;
    const warn = (reason: string) => warnings.push({ targetField, sourceStepId, sourceField, reason });
    if (factor === undefined) { warn(status); continue; }
    const source = completed[sourceStepId];
    if (!source || source.error) { warn('sourceStepFailed'); continue; }
    const rawValue = source.output && Object.hasOwn(source.output, sourceField) ? source.output[sourceField]
      : Object.hasOwn(source.effectiveInputs, sourceField) ? source.effectiveInputs[sourceField] : undefined;
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) { warn('missingSourceField'); continue; }
    const value = rawValue * factor;
    if (!Number.isFinite(value)) { warn('invalidLinkScale'); continue; }
    effectiveInputs[targetField] = value;
    pipedFields[targetField] = { sourceStepId, sourceField, scale: factor, rawValue, value };
  }
  return { pipedFields, warnings };
}

export function evaluateWorkflow(steps: ReadonlyArray<WorkflowStepInput>, opts: {
  readonly scaleFactor?: number;
  readonly previous?: DagEvalResult<WorkflowStepResult>;
  readonly reportCycle?: boolean;
} = {}) {
  const scaleFactor = opts.scaleFactor ?? 1;
  const scaled = scaleWorkflowSteps(steps, scaleFactor);
  const nodes = scaled.map((step, index) => ({
    id: step.id ?? 'step-' + (index + 1), ...workflowPorts(step), revision: JSON.stringify(step),
  }));
  const byId = new Map(nodes.map((node, index) => [node.id, scaled[index]!]));
  const edges = nodes.flatMap(({ id }, index) => collectStepLinks(scaled[index]!).map((link) => ({
    fromStepId: link?.sourceStepId, fromPort: link?.sourceField, toStepId: id, toInput: link?.targetField,
    scale: link?.scale, autoUnits: link?.autoUnits,
  })));
  const dag = evaluateDag<WorkflowStepResult>(nodes, edges, (id, links, completed) => {
    const step = byId.get(id)!, type = step.type;
    const eff = cloneValue(step.inputs);
    const { pipedFields, warnings } = resolveStepLinks(links, completed, eff);
    let output: Record<string, unknown> | null = null;
    let error: WorkflowStepResult['error'] = null;
    let benchSteps: WorkflowBenchStep[] = [];
    try {
      const blocked = warnings.find((item) => ['dimension-mismatch', 'sourceStepFailed', 'duplicateTarget', 'invalidLinkScale'].includes(item.reason)
        || links.some((link) => link.autoUnits && link.toInput === item.targetField));
      if (blocked) fail('workflowEdgeRejected', { field: blocked.targetField, reason: blocked.reason });
      if (!STEP_TYPE_SET.has(type)) fail('unknownWorkflowStepType', { type });
      output = STEP_RUNNERS[type as WorkflowStepType](eff);
      benchSteps = buildBenchStepsForStep(0, id, type, eff, output);
    } catch (err) {
      const cause = err as { code?: string; params?: Record<string, unknown>; message?: string };
      output = null;
      error = { code: cause?.code ?? 'workflowStepError', params: cause?.params ?? {}, message: cause?.message ?? String(err) };
    }
    const retargeted = Boolean(output?.gravimetricAudit || Object.values(pipedFields).some((edge) => completed[edge.sourceStepId]?.retargeted));
    return { id, type, titleKey: step.titleKey ?? null, effectiveInputs: eff, pipedFields, warnings, output, error, benchSteps, retargeted };
  }, opts.previous);
  if (dag.cycle && !opts.reportCycle) fail('workflowCycle', { cycle: dag.cycle });
  const evaluated = nodes.map(({ id }, index) => dag.stepResults[id] ?? {
    id, type: scaled[index]!.type, titleKey: scaled[index]!.titleKey ?? null, effectiveInputs: scaled[index]!.inputs,
    pipedFields: {}, warnings: [], output: null, error: null, benchSteps: [], retargeted: false,
  });
  const mergedBenchSteps = dag.cycle ? [] : dag.order.flatMap((id, stepIndex) =>
    dag.stepResults[id]?.benchSteps.map((step) => ({ ...step, stepIndex })) ?? []);
  const failedCount = dag.cycle ? nodes.length : evaluated.filter((step) => step.error).length;
  return {
    steps: evaluated, executionOrder: dag.order, cycle: dag.cycle, edgeDiagnostics: dag.edgeDiagnostics,
    ok: !dag.cycle && failedCount === 0, totalSteps: nodes.length, failedCount, scaleFactor, mergedBenchSteps, dag,
  };
}

/* ==========================================================================
   Batch Concentration Equalizer (96/384-Well Map + Opentrons/Hamilton CSV)
   ========================================================================== */

export interface EqualizationSampleInput {
  readonly id: string; readonly conc: number; readonly volume?: number | null;
  readonly sourceWell?: string | null; readonly unit?: string;
}
export type EqualizationStatus = 'ok' | 'under_concentrated' | 'insufficient_volume' | 'sub_threshold';

const ROW_LETTERS_384 = 'ABCDEFGHIJKLMNOP';
const CLEAN_DILUTION_FACTORS = [2, 4, 5, 10, 20, 25, 50, 100, 200, 500, 1000] as const;

function csvSafeCell(value: string | number): string {
  let text = String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function chooseIntermediateDilution(rawSampleUl: number, minPipetteUl: number, targetVolumeUl: number): number {
  const minF = minPipetteUl / rawSampleUl, maxF = targetVolumeUl / rawSampleUl;
  for (const cand of CLEAN_DILUTION_FACTORS) if (cand >= minF && cand <= maxF) return cand;
  return Math.max(2, Math.min(Math.ceil(minF), Math.max(2, Math.floor(maxF))));
}

/**
 * Batch concentration equalizer: computes `V_s = V_target * C_target / C_i` and
 * `V_d = V_target - V_s`, flags under-concentrated / insufficient-volume /
 * sub-threshold samples (with intermediate dilution factor), assigns well
 * coordinates (`A1..H12` or `A1..P24`), builds a plate map, and generates
 * CSV-formula-safe Opentrons / Hamilton transfer instructions.
 */
export function equalizeConcentrations({
  samples, targetConc, targetVolumeUl, minPipetteUl = 1, plateFormat = 96,
}: {
  samples: ReadonlyArray<EqualizationSampleInput>; targetConc: number; targetVolumeUl: number;
  minPipetteUl?: number; plateFormat?: 96 | 384;
}) {
  if (!Array.isArray(samples) || samples.length === 0) fail('equalizerNoSamples', {});
  requirePositive(targetConc, 'targetConc'); requirePositive(targetVolumeUl, 'targetVolumeUl');
  requirePositive(minPipetteUl, 'minPipetteUl');
  if (plateFormat !== 96 && plateFormat !== 384) fail('equalizerInvalidPlateFormat', { plateFormat });

  const rows = plateFormat === 384 ? 16 : 8, cols = plateFormat === 384 ? 24 : 12, perPlate = rows * cols;
  type Plan = {
    index: number; id: string; conc: number; unit: string | null; availableVolumeUl: number | null;
    sourceWell: string; destWell: string; plateIndex: number; row: number; col: number;
    rawSampleVolumeUl: number; sampleVolumeUl: number; diluentVolumeUl: number;
    achievedConc: number; dilutionFactor: number; status: EqualizationStatus;
    flags: { underConcentrated: boolean; insufficientVolume: boolean; subThreshold: boolean };
    recommendedIntermediateDilution: number | null;
  };
  const grid: Array<Array<Plan | null>> = Array.from({ length: rows }, () => new Array<Plan | null>(cols).fill(null));
  const plans: Plan[] = new Array(samples.length);
  let totalDiluentUl = 0, totalSampleUl = 0, okCount = 0, flaggedCount = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!s || typeof s !== 'object') fail('equalizerInvalidSample', { index: i });
    requirePositive(s.conc, `samples[${i}].conc`);
    if (s.volume !== undefined && s.volume !== null) requireNonNegative(s.volume, `samples[${i}].volume`);

    const id = typeof s.id === 'string' && s.id.trim().length > 0 ? s.id : `Sample-${i + 1}`;
    const plateIndex = Math.floor(i / perPlate), offset = i % perPlate;
    const row = Math.floor(offset / cols), col = (offset % cols) + 1;
    const destWell = `${ROW_LETTERS_384[row]!}${col}`;
    const sourceWell = typeof s.sourceWell === 'string' && s.sourceWell.trim().length > 0 ? s.sourceWell.trim() : destWell;

    const rawSampleVolumeUl = (targetVolumeUl * targetConc) / s.conc;
    const underConcentrated = s.conc < targetConc;
    const insufficientVolume = s.volume !== undefined && s.volume !== null && rawSampleVolumeUl > s.volume;
    const subThreshold = !underConcentrated && rawSampleVolumeUl < minPipetteUl;
    const sampleVolumeUl = underConcentrated ? 0 : rawSampleVolumeUl;
    const diluentVolumeUl = underConcentrated ? 0 : Math.max(0, targetVolumeUl - rawSampleVolumeUl);
    const status: EqualizationStatus = underConcentrated ? 'under_concentrated'
      : insufficientVolume ? 'insufficient_volume' : subThreshold ? 'sub_threshold' : 'ok';

    const plan: Plan = {
      index: i, id, conc: s.conc, unit: s.unit ?? null, availableVolumeUl: s.volume ?? null,
      sourceWell, destWell, plateIndex, row, col, rawSampleVolumeUl, sampleVolumeUl, diluentVolumeUl,
      achievedConc: underConcentrated ? s.conc : targetConc, dilutionFactor: s.conc / targetConc, status,
      flags: { underConcentrated, insufficientVolume, subThreshold },
      recommendedIntermediateDilution: subThreshold ? chooseIntermediateDilution(rawSampleVolumeUl, minPipetteUl, targetVolumeUl) : null,
    };
    plans[i] = plan;
    if (plateIndex === 0) grid[row]![col - 1] = plan;
    totalSampleUl += sampleVolumeUl; totalDiluentUl += diluentVolumeUl;
    if (status === 'ok') okCount++; else flaggedCount++;
  }

  const csvLines = ['SourceWell,DestWell,SampleVolume_uL,DiluentVolume_uL,SampleID'];
  for (const p of plans) {
    csvLines.push([csvSafeCell(p.sourceWell), csvSafeCell(p.destWell), p.sampleVolumeUl.toFixed(2), p.diluentVolumeUl.toFixed(2), csvSafeCell(p.id)].join(','));
  }

  return {
    targetConc, targetVolumeUl, minPipetteUl, plateFormat, samples: plans,
    totalDiluentUl, totalSampleUl, okCount, flaggedCount,
    plateMap: { format: plateFormat, rows, cols, plateCount: Math.ceil(samples.length / perPlate), grid },
    csv: csvLines.join('\n'),
  };
}
