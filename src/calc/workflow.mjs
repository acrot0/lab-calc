import { CalcError, fail, requireNonNegative, requirePositive } from './errors.mjs';
import { stockFromSolid, dilution } from './solution.mjs';
import { bufferRecipe, dilutionSeries, plateDilutionMap } from './buffer.mjs';
import { sdsPageGel } from './lab.mjs';
import { gibsonAssembly } from './bio.mjs';

/**
 * Reactive Protocol Chain DAG Engine.
 *
 * Pure, zero-I/O workflow evaluator supporting multi-step wet-lab preparations
 * with upstream-to-downstream parameter piping, batch scaling, and merged
 * BenchMode step generation.
 */

export const WORKFLOW_STEP_TYPES = Object.freeze([
  'weigh',
  'dilute',
  'buffer',
  'series',
  'plate',
  'gel',
  'gibson',
]);

const STEP_TYPE_SET = new Set(WORKFLOW_STEP_TYPES);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) {
      deepFreeze(v);
    }
  }
  return value;
}

export const WORKFLOW_PRESETS = deepFreeze([
  {
    id: 'drug-plate',
    category: 'chem',
    steps: [
      {
        id: 'step-1',
        type: 'weigh',
        titleKey: 'workflow.preset.drugPlate.step1',
        inputs: { formula: 'Compound A', mw: 350, molarity: 0.01, volumeMl: 1 },
        links: [],
      },
      {
        id: 'step-2',
        type: 'plate',
        titleKey: 'workflow.preset.drugPlate.step2',
        inputs: {
          topConc: 10,
          factor: 3,
          steps: 8,
          wellVolumeUl: 100,
          replicates: 3,
          blankWells: 1,
          direction: 'across',
          overagePct: 10,
        },
        links: [
          { targetField: 'topConc', sourceStepId: 'step-1', sourceField: 'molarity', scale: 1000 },
        ],
      },
    ],
  },
  {
    id: 'sds-page-prep',
    category: 'bio',
    steps: [
      {
        id: 'step-1',
        type: 'weigh',
        titleKey: 'workflow.preset.sdsPagePrep.step1',
        inputs: { formula: 'C4H11NO3', molarity: 1.5, volumeMl: 100 },
        links: [],
      },
      {
        id: 'step-2',
        type: 'buffer',
        titleKey: 'workflow.preset.sdsPagePrep.step2',
        inputs: { pKa: 8.06, targetPh: 8.8, totalMolarity: 0.375, volumeMl: 50 },
        links: [
          { targetField: 'totalMolarity', sourceStepId: 'step-1', sourceField: 'molarity', scale: 0.25 },
          { targetField: 'volumeMl', sourceStepId: 'step-1', sourceField: 'volumeMl', scale: 0.5 },
        ],
      },
      {
        id: 'step-3',
        type: 'gel',
        titleKey: 'workflow.preset.sdsPagePrep.step3',
        inputs: {
          resolvingPct: 10,
          resolvingVolumeMl: 5,
          stackingPct: 4,
          stackingVolumeMl: 2,
          gelCount: 2,
          acrylamideStockPct: 30,
        },
        links: [],
      },
    ],
  },
  {
    id: 'std-curve-prep',
    category: 'chem',
    steps: [
      {
        id: 'step-1',
        type: 'weigh',
        titleKey: 'workflow.preset.stdCurvePrep.step1',
        inputs: { formula: 'NaCl', molarity: 0.1, volumeMl: 100 },
        links: [],
      },
      {
        id: 'step-2',
        type: 'dilute',
        titleKey: 'workflow.preset.stdCurvePrep.step2',
        inputs: { stockConc: 0.1, targetConc: 0.01, targetVolumeMl: 50 },
        links: [
          { targetField: 'stockConc', sourceStepId: 'step-1', sourceField: 'molarity', scale: 1 },
        ],
      },
      {
        id: 'step-3',
        type: 'series',
        titleKey: 'workflow.preset.stdCurvePrep.step3',
        inputs: { startConc: 0.01, factor: 2, steps: 6, stepVolumeMl: 1 },
        links: [
          { targetField: 'startConc', sourceStepId: 'step-2', sourceField: 'targetConc', scale: 1 },
        ],
      },
    ],
  },
  {
    id: 'gibson-prep',
    category: 'bio',
    steps: [
      {
        id: 'step-1',
        type: 'dilute',
        titleKey: 'workflow.preset.gibsonPrep.step1',
        inputs: { stockConc: 200, targetConc: 50, targetVolumeMl: 0.02 },
        links: [],
      },
      {
        id: 'step-2',
        type: 'gibson',
        titleKey: 'workflow.preset.gibsonPrep.step2',
        inputs: {
          vectorLengthBp: 5000,
          vectorConcNgUl: 50,
          vectorPmol: 0.05,
          totalVolumeUl: 20,
          kit: 'nebuilder',
          inserts: [
            { name: 'Insert 1', lengthBp: 1200, concNgUl: 40, ratio: 2 },
            { name: 'Insert 2', lengthBp: 800, concNgUl: 35, ratio: 2 },
          ],
        },
        links: [
          { targetField: 'vectorConcNgUl', sourceStepId: 'step-1', sourceField: 'targetConc', scale: 1 },
        ],
      },
    ],
  },
]);

function tidy(n) {
  if (!Number.isFinite(n)) return n;
  return Number(n.toPrecision(6));
}

function fmtNum(v, decimals = 3) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs > 0 && abs < 0.001) {
    return Number(v.toExponential(decimals)).toString();
  }
  return Number(v.toFixed(decimals)).toString();
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = cloneValue(v);
    }
    return out;
  }
  return value;
}

function scaleField(inputs, key, factor) {
  if (typeof inputs[key] === 'number' && Number.isFinite(inputs[key])) {
    inputs[key] = tidy(inputs[key] * factor);
  }
}

/**
 * Scale extensive amount fields of workflow steps by `factor` while preserving
 * intensive properties (concentrations, pH, pKa, dilution factors, %, bp).
 */
export function scaleWorkflowSteps(steps, factor) {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) {
    throw new CalcError('scaleFactorInvalid', { value: factor });
  }
  const list = Array.isArray(steps) ? steps : [];
  return list.map((step) => {
    const cloned = {
      ...step,
      inputs: cloneValue(step?.inputs ?? {}),
      links: Array.isArray(step?.links) ? step.links.map((l) => ({ ...l })) : [],
    };
    if (factor === 1) return cloned;

    const inp = cloned.inputs;
    switch (cloned.type) {
      case 'weigh':
        scaleField(inp, 'volumeMl', factor);
        scaleField(inp, 'massG', factor);
        break;
      case 'dilute':
        scaleField(inp, 'targetVolumeMl', factor);
        scaleField(inp, 'volumeMl', factor);
        scaleField(inp, 'volumeUl', factor);
        break;
      case 'buffer':
        scaleField(inp, 'volumeMl', factor);
        break;
      case 'series':
        scaleField(inp, 'stepVolumeMl', factor);
        scaleField(inp, 'volumeMl', factor);
        break;
      case 'plate':
        scaleField(inp, 'wellVolumeUl', factor);
        break;
      case 'gel': {
        const currentCount = typeof inp.gelCount === 'number' && Number.isFinite(inp.gelCount)
          ? inp.gelCount
          : 1;
        const scaledCount = tidy(currentCount * factor);
        if (scaledCount >= 1 && scaledCount <= 20) {
          inp.gelCount = scaledCount;
        } else {
          const resVol = typeof inp.resolvingVolumeMl === 'number' ? inp.resolvingVolumeMl : 10;
          const stackVol = typeof inp.stackingVolumeMl === 'number' ? inp.stackingVolumeMl : 4;
          inp.gelCount = currentCount;
          inp.resolvingVolumeMl = tidy(resVol * factor);
          inp.stackingVolumeMl = tidy(stackVol * factor);
        }
        break;
      }
      case 'gibson': {
        const totalVol = typeof inp.totalVolumeUl === 'number' && Number.isFinite(inp.totalVolumeUl)
          ? inp.totalVolumeUl
          : 20;
        const pmol = typeof inp.vectorPmol === 'number' && Number.isFinite(inp.vectorPmol)
          ? inp.vectorPmol
          : 0.05;
        inp.totalVolumeUl = tidy(totalVol * factor);
        inp.vectorPmol = tidy(pmol * factor);
        break;
      }
      default:
        break;
    }
    return cloned;
  });
}

function runWeighStep(inputs) {
  if (typeof inputs.mw === 'number') {
    requirePositive(inputs.mw, 'mw');
    requireNonNegative(inputs.molarity, 'molarity');
    requirePositive(inputs.volumeMl, 'volume');
    const moles = inputs.molarity * (inputs.volumeMl / 1000);
    const massG = moles * inputs.mw;
    return {
      massG,
      molarMass: inputs.mw,
      moles,
      finalVolumeMl: inputs.volumeMl,
    };
  }
  return stockFromSolid({
    formula: inputs.formula,
    molarity: inputs.molarity,
    volumeMl: inputs.volumeMl,
  });
}

function runDiluteStep(inputs) {
  const targetVolumeMl = inputs.targetVolumeMl
    ?? (typeof inputs.volumeUl === 'number' ? inputs.volumeUl / 1000 : inputs.volumeMl);
  return dilution({
    stockConc: inputs.stockConc,
    targetConc: inputs.targetConc,
    targetVolumeMl,
  });
}

function runBufferStep(inputs) {
  const totalConc = inputs.totalConc ?? inputs.totalMolarity;
  if (inputs.volumeMl !== undefined) {
    requirePositive(inputs.volumeMl, 'volumeMl');
  }
  const res = bufferRecipe({
    pKa: inputs.pKa,
    targetPh: inputs.targetPh,
    totalConc,
  });
  return inputs.volumeMl !== undefined ? { ...res, volumeMl: inputs.volumeMl } : res;
}

function runSeriesStep(inputs) {
  const stockConc = inputs.stockConc ?? inputs.startConc;
  const stepVolumeMl = inputs.stepVolumeMl ?? inputs.volumeMl ?? 100;
  const series = dilutionSeries({
    stockConc,
    factor: inputs.factor,
    steps: inputs.steps,
    stepVolumeMl,
  });
  return {
    series,
    stockConc,
    factor: inputs.factor,
    steps: inputs.steps,
    stepVolumeMl,
    finalConc: series.length > 0 ? series[series.length - 1].conc : null,
  };
}

function runPlateStep(inputs) {
  const params = {
    stockConc: inputs.stockConc ?? inputs.topConc,
  };
  const optionalKeys = [
    'factor',
    'steps',
    'wellVolumeUl',
    'replicates',
    'blankWells',
    'direction',
    'overagePct',
    'activePipettes',
  ];
  for (const key of optionalKeys) {
    if (inputs[key] !== undefined) params[key] = inputs[key];
  }
  return plateDilutionMap(params);
}

function runGelStep(inputs) {
  const params = {};
  const keys = [
    'resolvingPct',
    'resolvingVolumeMl',
    'stackingPct',
    'stackingVolumeMl',
    'gelCount',
    'acrylamideStockPct',
    'pipetteRack',
  ];
  for (const key of keys) {
    if (inputs[key] !== undefined) params[key] = inputs[key];
  }
  return sdsPageGel(params);
}

function runGibsonStep(inputs) {
  const params = {
    vectorLengthBp: inputs.vectorLengthBp,
    vectorConcNgUl: inputs.vectorConcNgUl,
    inserts: inputs.inserts,
  };
  for (const key of ['vectorPmol', 'totalVolumeUl', 'kit', 'pipetteRack']) {
    if (inputs[key] !== undefined) params[key] = inputs[key];
  }
  return gibsonAssembly(params);
}

const STEP_RUNNERS = {
  weigh: runWeighStep,
  dilute: runDiluteStep,
  buffer: runBufferStep,
  series: runSeriesStep,
  plate: runPlateStep,
  gel: runGelStep,
  gibson: runGibsonStep,
};

function buildBenchStepsForStep(stepIndex, stepId, type, inputs, output) {
  const make = (label, detail) => ({ stepIndex, stepId, type, label, detail });
  switch (type) {
    case 'weigh': {
      const name = inputs.formula || 'Solute';
      return [
        make('Weigh solid', `${name}: ${fmtNum(output.massG, 4)} g (MW ${fmtNum(output.molarMass, 2)} g/mol)`),
        make('Dissolve & make up to mark', `${fmtNum(output.finalVolumeMl, 3)} mL -> ${fmtNum(inputs.molarity, 4)} mol/L`),
      ];
    }
    case 'dilute': {
      const targetVol = inputs.targetVolumeMl
        ?? (typeof inputs.volumeUl === 'number' ? inputs.volumeUl / 1000 : inputs.volumeMl);
      return [
        make('Pipette stock', `${fmtNum(output.stockVolumeMl, 4)} mL stock + ${fmtNum(output.diluentVolumeMl, 4)} mL diluent`),
        make('Mix diluted solution', `Final ${fmtNum(targetVol, 4)} mL (${fmtNum(inputs.targetConc, 4)}, ${fmtNum(output.foldDilution, 2)}x)`),
      ];
    }
    case 'buffer': {
      const ratioPart = output.acidConc != null
        ? `HA ${fmtNum(output.acidConc, 4)} M / A- ${fmtNum(output.baseConc, 4)} M`
        : `ratio ${fmtNum(output.ratio, 3)}`;
      const volPart = output.volumeMl != null ? `, ${fmtNum(output.volumeMl, 3)} mL` : '';
      return [
        make('Combine buffer components', `pH ${fmtNum(output.targetPh, 2)} (pKa ${fmtNum(output.pKa, 2)}), ${ratioPart}`),
        make('Adjust pH & dilute', `Target pH ${fmtNum(output.targetPh, 2)}${volPart}`),
      ];
    }
    case 'series':
      return [
        make('Aliquot diluent', `${output.steps} tubes × ${fmtNum(output.stepVolumeMl, 3)} mL (${fmtNum(output.factor, 2)}x serial)`),
        make('Perform serial transfer', `${fmtNum(output.series?.[0]?.stockVolumeMl, 4)} mL/step (${fmtNum(output.stockConc, 4)} -> ${fmtNum(output.finalConc, 4)})`),
      ];
    case 'plate':
      return [
        make('Dispense plate diluent', `${fmtNum(output.totalDiluentUl, 1)} uL total (${fmtNum(output.wellVolumeUl, 1)} uL/well, ${output.replicates} reps)`),
        make('Load top wells & serial transfer', `${fmtNum(output.totalStockUl, 1)} uL stock (${fmtNum(output.stockConc, 3)}), transfer ${fmtNum(output.transferUl, 2)} uL/step (${output.steps} steps, ${output.direction})`),
      ];
    case 'gel':
      return [
        make(
          'Cast resolving gel',
          `${output.resolvingPct}% (${fmtNum(output.totalResolvingMl, 2)} mL, ${output.gelCount} gel(s)): H2O ${fmtNum(output.resolving.waterMl, 3)} mL, Acry ${fmtNum(output.resolving.acrylamideMl, 3)} mL, Tris ${fmtNum(output.resolving.trisMl, 3)} mL, SDS ${fmtNum(output.resolving.sdsMl, 3)} mL, APS ${fmtNum(output.resolving.apsMl, 3)} mL, TEMED ${fmtNum(output.resolving.temedMl, 4)} mL`,
        ),
        make(
          'Cast stacking gel',
          `${output.stackingPct}% (${fmtNum(output.totalStackingMl, 2)} mL): H2O ${fmtNum(output.stacking.waterMl, 3)} mL, Acry ${fmtNum(output.stacking.acrylamideMl, 3)} mL, Tris ${fmtNum(output.stacking.trisMl, 3)} mL, SDS ${fmtNum(output.stacking.sdsMl, 3)} mL, APS ${fmtNum(output.stacking.apsMl, 3)} mL, TEMED ${fmtNum(output.stacking.temedMl, 4)} mL`,
        ),
      ];
    case 'gibson': {
      const insertText = output.inserts
        .map((ins) => `${ins.name} ${fmtNum(ins.volumeUl, 2)} uL`)
        .join(' + ');
      return [
        make(
          'Assemble DNA & Master Mix',
          `${fmtNum(output.masterMixUl, 2)} uL 2x MM + vector ${fmtNum(output.vector.volumeUl, 2)} uL + ${insertText} + H2O ${fmtNum(output.waterUl, 2)} uL`,
        ),
        make(
          'Incubate assembly',
          `${output.incubationTempC} C for ${output.incubationMin} min (${output.totalFragments} fragments, ${output.assembledLengthBp} bp)`,
        ),
      ];
    }
    default:
      return [];
  }
}

function resolveStepLinks(links, stepId, stepIndex, allStepIds, completedById, effectiveInputs) {
  const pipedFields = {};
  const warnings = [];

  for (const link of links) {
    const targetField = link?.targetField;
    const sourceStepId = link?.sourceStepId;
    const sourceField = link?.sourceField;
    const linkScale = link?.scale ?? 1;

    if (!targetField || !sourceStepId || !sourceField) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'invalidLinkSpec' });
      continue;
    }
    if (sourceStepId === stepId) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'selfLink' });
      continue;
    }

    const sourceIndex = allStepIds.indexOf(sourceStepId);
    if (sourceIndex >= stepIndex) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'forwardLink' });
      continue;
    }
    if (sourceIndex === -1 || !completedById.has(sourceStepId)) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'missingSourceStep' });
      continue;
    }
    if (typeof linkScale !== 'number' || !Number.isFinite(linkScale)) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'invalidLinkScale' });
      continue;
    }

    const sourceResult = completedById.get(sourceStepId);
    if (sourceResult.error) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'sourceStepFailed' });
      continue;
    }

    const rawValue = sourceResult.output?.[sourceField] !== undefined
      ? sourceResult.output[sourceField]
      : sourceResult.effectiveInputs?.[sourceField];

    if (rawValue === undefined || rawValue === null) {
      warnings.push({ targetField, sourceStepId, sourceField, reason: 'missingSourceField' });
      continue;
    }

    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
      if (linkScale !== 1) {
        warnings.push({ targetField, sourceStepId, sourceField, reason: 'nonNumericLinkScaled' });
        continue;
      }
      effectiveInputs[targetField] = rawValue;
      pipedFields[targetField] = {
        sourceStepId,
        sourceField,
        scale: linkScale,
        rawValue,
        value: rawValue,
      };
      continue;
    }

    const scaledValue = linkScale === 1 ? rawValue : tidy(rawValue * linkScale);
    effectiveInputs[targetField] = scaledValue;
    pipedFields[targetField] = {
      sourceStepId,
      sourceField,
      scale: linkScale,
      rawValue,
      value: scaledValue,
    };
  }

  return { pipedFields, warnings };
}

/**
 * Evaluate a multi-step protocol DAG sequentially.
 *
 * @param {Array<{ id?: string, type: string, titleKey?: string, inputs?: object, links?: Array }>} steps
 * @param {{ scaleFactor?: number }} [opts]
 */
export function evaluateWorkflow(steps, opts = {}) {
  const scaleFactor = opts?.scaleFactor ?? 1;
  if (typeof scaleFactor !== 'number' || !Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    throw new CalcError('scaleFactorInvalid', { value: scaleFactor });
  }

  const scaledSteps = scaleWorkflowSteps(steps, scaleFactor);
  const allStepIds = scaledSteps.map((s, idx) => s?.id ?? `step-${idx + 1}`);
  const completedById = new Map();
  const evaluatedSteps = [];
  const mergedBenchSteps = [];
  let failedCount = 0;

  for (let i = 0; i < scaledSteps.length; i += 1) {
    const step = scaledSteps[i] ?? {};
    const id = step.id ?? `step-${i + 1}`;
    const type = step.type;
    const titleKey = step.titleKey ?? null;
    const effectiveInputs = cloneValue(step.inputs ?? {});
    const links = Array.isArray(step.links) ? step.links : [];

    const { pipedFields, warnings } = resolveStepLinks(
      links,
      id,
      i,
      allStepIds,
      completedById,
      effectiveInputs,
    );

    let output = null;
    let error = null;
    let benchSteps = [];

    try {
      if (!STEP_TYPE_SET.has(type)) {
        fail('unknownWorkflowStepType', { type });
      }
      const runner = STEP_RUNNERS[type];
      output = runner(effectiveInputs);
      benchSteps = buildBenchStepsForStep(i, id, type, effectiveInputs, output);
      mergedBenchSteps.push(...benchSteps);
    } catch (err) {
      failedCount += 1;
      error = {
        code: err?.code ?? 'workflowStepError',
        params: err?.params ?? {},
        message: err?.message ?? String(err),
      };
    }

    const stepResult = {
      id,
      type,
      titleKey,
      effectiveInputs,
      pipedFields,
      warnings,
      output,
      error,
      benchSteps,
    };

    completedById.set(id, stepResult);
    evaluatedSteps.push(stepResult);
  }

  return {
    steps: evaluatedSteps,
    ok: failedCount === 0,
    totalSteps: evaluatedSteps.length,
    failedCount,
    scaleFactor,
    mergedBenchSteps,
  };
}
