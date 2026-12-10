import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyLabPackImport, planLabPackImport, sealLabPack, verifyLabPack } from '../../src/core/labpack';
import { OFFICIAL_PACKS } from '../../src/core/official-packs';
import { evaluateWorkflow } from '../../src/core/bench';
import { generateSerialPlatePlan } from '../../src/core/plate-studio';
import { scaleBenchRecipe } from '../../src/core/recipes';

const recipe = (id, name, value) => ({ type: 'mixture', id, name, components: [{ name: 'NaCl', basis: 'mass', value }] });
const payload = (records) => ({ schema: 'lab-calc-pack/v1', id: 'training-library', name: 'Training library',
  description: 'A calibration and teaching collection', createdAt: '2026-12-10T00:00:00.000Z', recipes: records });

describe('portable LabPack contracts', () => {
  it('preserves canonical content, rejects edits and imports idempotently across 500 generated packs', async () => {
    await fc.assert(fc.asyncProperty(fc.nat(), fc.double({ min: 0.01, max: 500, noNaN: true }), async (n, amount) => {
      const source = payload([recipe('baseline-' + n, 'Salt ' + n, amount)]);
      const pack = await sealLabPack(source);
      expect(await verifyLabPack(JSON.parse(JSON.stringify(pack)))).toEqual({ valid: true, pack });
      expect((await sealLabPack(Object.fromEntries(Object.entries(source).reverse()))).integrity.digest).toBe(pack.integrity.digest);
      expect(await verifyLabPack({ ...pack, payload: { ...pack.payload, description: source.description + ' x' } }))
        .toEqual({ valid: false, reason: 'digest-mismatch' });
      const first = planLabPackImport(pack, {});
      expect(first).toMatchObject({ added: 1, conflict: 0, unchanged: 0 });
      const imported = applyLabPackImport(pack, {});
      expect(planLabPackImport(pack, imported)).toMatchObject({ added: 0, conflict: 0, unchanged: 1 });

      const original = { ...recipe('local-' + n, 'SALT ' + n, amount + 1), favorite: true };
      const existing = { recipes: [original] };
      const conflict = planLabPackImport(pack, existing);
      expect(conflict).toMatchObject({ added: 0, conflict: 1 });
      expect(applyLabPackImport(pack, existing).recipes).toEqual([original]);
      const adopted = applyLabPackImport(pack, existing, { [conflict.rows[0].key]: 'replace' });
      expect(adopted.recipes).toEqual([{ ...source.recipes[0], id: original.id, favorite: true }]);
      expect(planLabPackImport(pack, adopted)).toMatchObject({ added: 0, conflict: 0, unchanged: 1 });
    }), { numRuns: 500 });
  }, 30_000);

  it('withholds destructive replacements when identifiers and names match different local entries', async () => {
    const pack = await sealLabPack(payload([recipe('a', 'Second bottle', 3)]));
    const existing = { recipes: [recipe('a', 'First bottle', 1), recipe('b', 'Second bottle', 2)] };
    const plan = planLabPackImport(pack, existing);
    expect(plan.rows[0]).toMatchObject({ status: 'conflict', replaceable: false, localMatches: [0, 1] });
    expect(applyLabPackImport(pack, existing, { [plan.rows[0].key]: 'replace' }).recipes).toEqual(existing.recipes);
    await expect(sealLabPack(payload([recipe('a', 'Same', 1), recipe('b', 'same', 2)]))).rejects.toThrow();
  });

  it('rejects invalid envelopes, unbounded values and reserved draft identifiers', async () => {
    expect(await verifyLabPack(JSON.parse('{"payload":{"__proto__":{}},"integrity":{"algorithm":"SHA-256","digest":"x"}}')))
      .toEqual({ valid: false, reason: 'invalid-format' });
    await expect(sealLabPack({ ...payload([recipe('current', 'Reserved', 1)]) })).rejects.toThrow();
    await expect(sealLabPack({ ...payload([recipe('a', 'Invalid', 1)]), description: 'x'.repeat(5000) })).rejects.toThrow();
  });

  it('seals the five catalog packs and opens each record through the existing calculator contracts', async () => {
    expect(OFFICIAL_PACKS).toHaveLength(5);
    for (const content of OFFICIAL_PACKS) {
      const pack = await sealLabPack(content);
      expect((await verifyLabPack(pack)).valid, content.id).toBe(true);
      for (const item of content.recipes ?? []) expect(scaleBenchRecipe(item, 100).exceedsVolume).toBe(false);
      for (const item of content.workflows ?? []) expect(evaluateWorkflow(item.steps).ok, item.name).toBe(true);
      for (const item of content.plateTemplates ?? []) {
        expect(generateSerialPlatePlan({ ...item, activePipettes: ['P20', 'P200'] }).wells).toHaveLength(item.format);
      }
    }
  });
});
