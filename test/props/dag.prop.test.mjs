import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { collectStepLinks, evaluateWorkflow, unlinkWorkflowField } from '../../src/core/bench';
import { evaluateDag, unitFactor } from '../../src/core/dag';

const runs = { numRuns: 500 };
const mass = { key: 'value', dimension: 'mass', unit: 'g' };
const node = (id, revision = id) => ({ id, revision, inputs: { value: mass }, outputs: { value: mass } });
const edge = (fromStepId, toStepId, toInput = 'value') => ({ fromStepId, toStepId, fromPort: 'value', toInput, autoUnits: true });
const sizes = fc.integer({ min: 2, max: 24 });

describe('dimensional workflow DAG', () => {
  it('sorts shuffled branched DAGs deterministically and visits each step after its predecessors', () => {
    fc.assert(fc.property(sizes, fc.nat(), (size, seed) => {
      const nodes = Array.from({ length: size }, (_, i) => node(String(i))).reverse();
      const edges = nodes.slice(0, -1).map(({ id }) => edge(String((Number(id) - 1) % (seed % size + 1)), id));
      const run = () => evaluateDag(nodes, edges, (id) => id);
      const result = run();
      expect(result.cycle).toBeNull();
      expect(result.order).toEqual(run().order);
      expect(new Set(result.order).size).toBe(size);
      for (const { fromStepId, toStepId } of edges) {
        expect(result.order.indexOf(fromStepId)).toBeLessThan(result.order.indexOf(toStepId));
      }
    }), runs);
  });

  it('reports a closed directed cycle and skips every evaluation for invalid cyclic graphs', () => {
    fc.assert(fc.property(sizes, fc.boolean(), (size, selfLink) => {
      const nodes = Array.from({ length: size }, (_, i) => node(String(i)));
      const edges = nodes.slice(1).map(({ id }) => edge(String(Number(id) - 1), id));
      edges.push(selfLink ? edge('0', '0') : edge(String(size - 1), '0'));
      const result = evaluateDag(nodes, edges, () => { throw new Error('loop evaluated'); });
      expect(result.cycle[0]).toBe(result.cycle.at(-1));
      expect(result.cycle).toHaveLength(selfLink ? 2 : size + 1);
      for (let i = 1; i < result.cycle.length; i += 1) {
        expect(edges.some((e) => e.fromStepId === result.cycle[i - 1] && e.toStepId === result.cycle[i])).toBe(true);
      }
      expect(Object.keys(result.stepResults)).toHaveLength(0);
    }), runs);
  });

  it('converts volume and mass in both directions and rejects different physical quantities', () => {
    fc.assert(fc.property(
      fc.constantFrom(['volume', 'mL', 'µL'], ['volume', 'mL', 'μL'], ['mass', 'g', 'mg'], ['molarity', 'M', 'mM']),
      fc.integer({ min: 1, max: 1000 }),
      ([dimension, whole, milli], scale) => {
        const from = { key: 'value', dimension, unit: whole };
        const to = { ...from, unit: milli };
        const incompatible = { ...to, dimension: 'count', unit: 'count' };
        expect(unitFactor(from, to)).toBe(1000);
        expect(unitFactor(to, from)).toBe(0.001);
        expect(unitFactor(from, incompatible)).toBeNull();
        const nodes = [{ ...node('a'), outputs: { value: from } }, { ...node('b'), inputs: { value: to, bad: incompatible } }];
        const result = evaluateDag(nodes, [{ ...edge('a', 'b'), scale }, edge('a', 'b', 'bad')], (_, incoming) => incoming[0]?.factor);
        expect(result.edgeDiagnostics.map(({ status }) => status)).toEqual(['converted', 'dimension-mismatch']);
        expect(result.stepResults.b).toBe(scale * 1000);
      },
    ), runs);
    expect(unitFactor({ ...mass, dimension: 'ph', unit: 'pH' }, { ...mass, dimension: 'ratio', unit: 'fold' })).toBeNull();
  });

  it('recomputes all consumers of measured stock and reuses an unrelated step', () => {
    fc.assert(fc.property(fc.integer({ min: 300, max: 2000 }), (mg) => {
      const steps = [
        { id: 'a', type: 'weigh', inputs: { formula: 'NaCl', molarity: 0.1, volumeMl: 100, retargetMode: 'lock-volume' } },
        ...['b', 'c'].map((id, i) => ({ id, type: 'dilute', inputs: { stockConc: 0.1, targetConc: (i + 1) * 0.01, targetVolumeMl: 50 },
          links: [{ sourceStepId: 'a', sourceField: 'molarity', targetField: 'stockConc', autoUnits: true }] })),
        { id: 'other', type: 'weigh', inputs: { formula: 'KCl', molarity: 0.1, volumeMl: 50 } },
      ];
      const previous = evaluateWorkflow(steps);
      const updated = [{ ...steps[0], inputs: { ...steps[0].inputs, actualMassG: mg / 1000 } }, ...steps.slice(1)];
      const result = evaluateWorkflow(updated, { previous: previous.dag });
      const fresh = evaluateWorkflow(updated);
      expect(result.ok).toBe(true);
      expect(result.steps).toEqual(fresh.steps);
      expect(result.steps[3]).toBe(previous.steps[3]);
      for (const output of result.steps.slice(1, 3)) {
        expect(output.effectiveInputs.stockConc).toBe(result.steps[0].output.molarity);
        expect(output.retargeted).toBe(true);
        expect(output.output.stockVolumeMl).toBeCloseTo(output.effectiveInputs.targetConc * 50 / result.steps[0].output.molarity, 10);
      }
    }), runs);
  });

  it('unlinks legacy structured and inline references and rejects a broken new link', () => {
    const step = { id: 'b', type: 'dilute', inputs: { stockConc: '{{a.molarity}}', targetConc: 0.1, targetVolumeMl: 50 },
      refs: { targetVolumeMl: 'a.volumeMl' }, links: [{ targetField: 'targetConc', sourceStepId: 'removed', sourceField: 'molarity', autoUnits: true }] };
    const restored = unlinkWorkflowField(unlinkWorkflowField(step, 'stockConc', 1), 'targetVolumeMl');
    expect(restored.inputs.stockConc).toBe(1);
    expect(collectStepLinks(restored)).toEqual(step.links);
    expect(evaluateWorkflow([restored]).steps[0].error.code).toBe('workflowEdgeRejected');
  });
});
