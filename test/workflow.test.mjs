import { describe, it, expect } from 'vitest';
import { WORKFLOW_STEP_TYPES, WORKFLOW_PRESETS, evaluateWorkflow, scaleWorkflowSteps } from '../src/core/bench';
import {
  CAPABILITY_REGISTRY,
  capabilityFor,
  procedureFor,
  procedureForWorkflow,
} from '../src/ui/procedure.mjs';
import { hasScalableCapability } from '../src/ui/scale-inputs.mjs';

describe('WORKFLOW_STEP_TYPES & WORKFLOW_PRESETS', () => {
  it('exposes all 7 frozen bench step types', () => {
    expect(Object.isFrozen(WORKFLOW_STEP_TYPES)).toBe(true);
    expect([...WORKFLOW_STEP_TYPES]).toEqual([
      'weigh',
      'dilute',
      'buffer',
      'series',
      'plate',
      'gel',
      'gibson',
    ]);
  });

  it('provides 4 frozen flagship bio+chem presets that all execute with zero errors', () => {
    expect(Object.isFrozen(WORKFLOW_PRESETS)).toBe(true);
    expect(WORKFLOW_PRESETS.map((p) => p.id)).toEqual([
      'drug-plate',
      'sds-page-prep',
      'std-curve-prep',
      'gibson-prep',
    ]);

    for (const preset of WORKFLOW_PRESETS) {
      const res = evaluateWorkflow(preset.steps);
      expect(res.ok, `${preset.id} failed`).toBe(true);
      expect(res.failedCount, `${preset.id} failedCount`).toBe(0);
      expect(res.totalSteps).toBe(preset.steps.length);
      expect(res.mergedBenchSteps.length).toBeGreaterThan(0);

      for (const step of res.steps) {
        expect(step.error).toBeNull();
        expect(step.warnings).toEqual([]);
        expect(step.output).toBeTruthy();
      }
    }
  });

  it('orders mergedBenchSteps monotonically by stepIndex with required fields', () => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === 'std-curve-prep');
    const res = evaluateWorkflow(preset.steps);

    let prevIdx = -1;
    for (const item of res.mergedBenchSteps) {
      expect(item.stepIndex).toBeGreaterThanOrEqual(prevIdx);
      expect(typeof item.stepId).toBe('string');
      expect(WORKFLOW_STEP_TYPES).toContain(item.type);
      expect(typeof item.label).toBe('string');
      expect(item.label.length).toBeGreaterThan(0);
      expect(typeof item.detail).toBe('string');
      expect(item.detail.length).toBeGreaterThan(0);
      prevIdx = item.stepIndex;
    }
    expect(new Set(res.mergedBenchSteps.map((s) => s.stepIndex)).size).toBe(3);
  });
});

describe('reactive upstream-to-downstream piping', () => {
  it('cascades molarity to plate topConc with scale=1000 in drug-plate', () => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === 'drug-plate');
    const edited = preset.steps.map((s) => (
      s.id === 'step-1'
        ? { ...s, inputs: { ...s.inputs, molarity: 0.025 } }
        : s
    ));
    const res = evaluateWorkflow(edited);

    expect(res.ok).toBe(true);
    expect(res.steps[0].output.massG).toBeCloseTo(0.025 * 0.001 * 350, 8);
    expect(res.steps[1].effectiveInputs.topConc).toBe(25);
    expect(res.steps[1].pipedFields.topConc).toMatchObject({
      sourceStepId: 'step-1',
      sourceField: 'molarity',
      scale: 1000,
      rawValue: 0.025,
      value: 25,
    });
    expect(res.steps[1].output.stockConc).toBe(25);
  });

  it('cascades multi-hop changes through std-curve-prep', () => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === 'std-curve-prep');
    const edited = preset.steps.map((s) => {
      if (s.id === 'step-1') return { ...s, inputs: { ...s.inputs, molarity: 0.5 } };
      if (s.id === 'step-2') return { ...s, inputs: { ...s.inputs, targetConc: 0.025 } };
      return s;
    });
    const res = evaluateWorkflow(edited);

    expect(res.ok).toBe(true);
    expect(res.steps[1].effectiveInputs.stockConc).toBe(0.5);
    expect(res.steps[1].output.foldDilution).toBe(20);
    expect(res.steps[2].effectiveInputs.startConc).toBe(0.025);
    expect(res.steps[2].output.stockConc).toBe(0.025);
  });

  it('cascades diluted vector concentration into gibson assembly', () => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === 'gibson-prep');
    const edited = preset.steps.map((s) => (
      s.id === 'step-1'
        ? { ...s, inputs: { ...s.inputs, targetConc: 100 } }
        : s
    ));
    const res = evaluateWorkflow(edited);

    expect(res.ok).toBe(true);
    expect(res.steps[1].effectiveInputs.vectorConcNgUl).toBe(100);
    expect(res.steps[1].output.vector.concNgUl).toBe(100);
    // Vector volume halves when concentration doubles from 50 to 100 ng/uL.
    expect(res.steps[1].output.vector.volumeUl).toBeCloseTo(1.625, 6);
  });
});

describe('scaleWorkflowSteps & scaled evaluation', () => {
  it('scales volumes and masses while preserving concentrations without mutating input', () => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === 'std-curve-prep');
    const before = evaluateWorkflow(preset.steps);
    const scaledSteps = scaleWorkflowSteps(preset.steps, 2);

    // Input remains untouched.
    expect(preset.steps[0].inputs.volumeMl).toBe(100);
    expect(scaledSteps[0].inputs.volumeMl).toBe(200);
    expect(scaledSteps[0].inputs.molarity).toBe(0.1);
    expect(scaledSteps[1].inputs.targetVolumeMl).toBe(100);
    expect(scaledSteps[1].inputs.targetConc).toBe(0.01);
    expect(scaledSteps[2].inputs.stepVolumeMl).toBe(2);
    expect(scaledSteps[2].inputs.factor).toBe(2);
    expect(scaledSteps[2].inputs.steps).toBe(6);

    const after = evaluateWorkflow(preset.steps, { scaleFactor: 2 });
    expect(after.ok).toBe(true);
    expect(after.scaleFactor).toBe(2);
    expect(after.steps[0].output.massG).toBeCloseTo(before.steps[0].output.massG * 2, 6);
    expect(after.steps[1].output.stockVolumeMl).toBeCloseTo(before.steps[1].output.stockVolumeMl * 2, 6);
    expect(after.steps[2].output.finalConc).toBeCloseTo(before.steps[2].output.finalConc, 12);
  });

  it('preserves bp lengths, percentages, ng/uL, and scales gelCount & Gibson volume', () => {
    const sdsPreset = WORKFLOW_PRESETS.find((p) => p.id === 'sds-page-prep');
    const sdsScaled = evaluateWorkflow(sdsPreset.steps, { scaleFactor: 2 });
    expect(sdsScaled.ok).toBe(true);
    expect(sdsScaled.steps[1].output.acidConc).toBeCloseTo(
      evaluateWorkflow(sdsPreset.steps).steps[1].output.acidConc,
      8,
    );
    expect(sdsScaled.steps[2].output.gelCount).toBe(4);
    expect(sdsScaled.steps[2].output.resolvingPct).toBe(10);
    expect(sdsScaled.steps[2].output.totalResolvingMl).toBe(20);

    // Edge case: gelCount = 1 halved falls back to scaling per-gel volume rather than throwing.
    const singleGelScaled = evaluateWorkflow(
      [{ id: 'g1', type: 'gel', inputs: { resolvingPct: 10, resolvingVolumeMl: 10, stackingPct: 4, stackingVolumeMl: 4, gelCount: 1 }, links: [] }],
      { scaleFactor: 0.5 },
    );
    expect(singleGelScaled.ok).toBe(true);
    expect(singleGelScaled.steps[0].output.totalResolvingMl).toBe(5);

    const gibsonPreset = WORKFLOW_PRESETS.find((p) => p.id === 'gibson-prep');
    const gibsonScaled = evaluateWorkflow(gibsonPreset.steps, { scaleFactor: 2 });
    expect(gibsonScaled.ok).toBe(true);
    expect(gibsonScaled.steps[1].effectiveInputs.vectorLengthBp).toBe(5000);
    expect(gibsonScaled.steps[1].effectiveInputs.vectorConcNgUl).toBe(50);
    expect(gibsonScaled.steps[1].effectiveInputs.inserts[0].lengthBp).toBe(1200);
    expect(gibsonScaled.steps[1].effectiveInputs.inserts[0].concNgUl).toBe(40);
    expect(gibsonScaled.steps[1].output.totalVolumeUl).toBe(40);
    expect(gibsonScaled.steps[1].output.masterMixUl).toBe(20);
  });

  it('rejects non-positive or non-finite scaleFactor with CalcError', () => {
    const preset = WORKFLOW_PRESETS[0];
    for (const bad of [0, -1, NaN, Infinity]) {
      expect(() => scaleWorkflowSteps(preset.steps, bad)).toThrow();
      expect(() => evaluateWorkflow(preset.steps, { scaleFactor: bad })).toThrow();
    }
  });
});

describe('link warnings & error isolation', () => {
  it('throws workflowCycle on cyclic and self-referencing links (Kahn DAG)', () => {
    const cyclicSteps = [
      {
        id: 's1',
        type: 'weigh',
        inputs: { formula: 'NaCl', molarity: 1, volumeMl: 100 },
        links: [{ targetField: 'volumeMl', sourceStepId: 's2', sourceField: 'targetVolumeMl' }],
      },
      {
        id: 's2',
        type: 'dilute',
        inputs: { stockConc: 1, targetConc: 0.1, targetVolumeMl: 50 },
        links: [{ targetField: 'stockConc', sourceStepId: 's1', sourceField: 'molarity' }],
      },
    ];
    expect(() => evaluateWorkflow(cyclicSteps)).toThrow(/workflowCycle/);

    const selfLoop = [
      {
        id: 's1',
        type: 'weigh',
        inputs: { formula: 'NaCl', molarity: 1, volumeMl: 100 },
        links: [{ targetField: 'molarity', sourceStepId: 's1', sourceField: 'molarity' }],
      },
    ];
    expect(() => evaluateWorkflow(selfLoop)).toThrow(/workflowCycle/);
  });

  it('resolves non-cyclic forward links in topological order and warns on missing step/field', () => {
    const steps = [
      {
        id: 's1',
        type: 'dilute',
        inputs: { stockConc: 1, targetConc: 0.1, targetVolumeMl: 50 },
        links: [
          { targetField: 'stockConc', sourceStepId: 's2', sourceField: 'molarity' },
          { targetField: 'targetVolumeMl', sourceStepId: 'does-not-exist', sourceField: 'volumeMl' },
          { targetField: 'targetConc', sourceStepId: 's2', sourceField: 'noSuchField' },
        ],
      },
      {
        id: 's2',
        type: 'weigh',
        inputs: { formula: 'NaCl', molarity: 2, volumeMl: 100 },
        links: [],
      },
    ];

    const res = evaluateWorkflow(steps);
    expect(res.ok).toBe(true);
    expect(res.executionOrder).toEqual(['s2', 's1']);
    expect(res.steps[0].effectiveInputs.stockConc).toBe(2);
    expect(res.steps[0].warnings.map((w) => w.reason)).toEqual([
      'missingSourceStep',
      'missingSourceField',
    ]);
  });

  it('records step error without crashing remaining independent steps', () => {
    const steps = [
      { id: 'bad', type: 'unknownStep', inputs: {}, links: [] },
      { id: 'good', type: 'weigh', inputs: { formula: 'NaCl', molarity: 0.5, volumeMl: 100 }, links: [] },
    ];
    const res = evaluateWorkflow(steps);
    expect(res.ok).toBe(false);
    expect(res.failedCount).toBe(1);
    expect(res.steps[0].error.code).toBe('unknownWorkflowStepType');
    expect(res.steps[1].error).toBeNull();
    expect(res.steps[1].output.finalVolumeMl).toBe(100);
  });
});

describe('CAPABILITY_REGISTRY & procedureForWorkflow', () => {
  it('registers legacy and newer wet-lab capabilities cleanly', () => {
    expect(Object.isFrozen(CAPABILITY_REGISTRY)).toBe(true);
    for (const kind of ['stockFromSolid', 'dilution', 'bufferRecipe', 'dilutionSeries', 'workflow', 'gibson', 'gel', 'pcrMix', 'plate', 'hydrate', 'stoich']) {
      expect(capabilityFor(kind), kind).toBeTruthy();
      expect(hasScalableCapability(kind), kind).toBe(true);
    }
    expect(capabilityFor('nernst')).toBeNull();
    expect(hasScalableCapability('nernst')).toBe(false);
  });

  it('renders bilingual workflow procedures from evaluated workflow results or records', () => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === 'drug-plate');
    const result = evaluateWorkflow(preset.steps, { scaleFactor: 2 });

    const zh = procedureForWorkflow(result, 'zh');
    const en = procedureForWorkflow(result, 'en');
    expect(zh.title).toContain('2 步');
    expect(zh.title).toContain('×2');
    expect(en.title).toContain('2 steps');
    expect(zh.steps.length).toBe(result.mergedBenchSteps.length);

    const fromRecord = procedureFor({ kind: 'workflow', outputs: result }, 'en');
    expect(fromRecord).toEqual(en);
    expect(procedureForWorkflow(null)).toBeNull();
  });
});
