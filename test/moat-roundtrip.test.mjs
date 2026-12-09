import { expect, it } from 'vitest';
import { parseBundle, toBundle } from '../src/export/bundle';
import { recipeShareLink, readRecipeShare } from '../src/runtime/share-recipe';
import { scientificCheck } from '../src/runtime/scientific-check';
import { canonicalizeJcs, sha256Hex } from '../src/runtime/ledger';
import { planReplay } from '../src/ui/history.mjs';

const recipe = { type: 'mixture', id: 'salt-mix', name: '盐溶液', favorite: true, components: [
  { name: 'NaCl', basis: 'molar', formula: 'NaCl', value: .2 },
] };

it('round-trips recipe ingredients, names and bookmarks through backups and restores only the share allowlist', () => {
  expect(parseBundle(toBundle([], new Date('2026-12-09T00:00:00.000Z'), { customRecipes: [recipe] })).customRecipes).toEqual([recipe]);
  const { name, components } = recipe;
  const inputs = { name, components, targetVolumeMl: 2500, tabMode: 'mixtures' };
  const draft = { kind: 'benchRecipe', inputs: { ...inputs, existingBatchLot: 'private' } };
  const hash = new URL(recipeShareLink(draft)).hash;
  expect(readRecipeShare(hash)).toEqual({ tab: 'buffer', kind: 'benchRecipe', inputs });
  expect(planReplay({ kind: 'benchRecipe', inputs })).toEqual({ tab: 'buffer', inputs });
  expect(recipeShareLink({ ...draft, inputs: { ...inputs, components: [{ ...components[0], hidden: true }] } })).toBeNull();
});

it('runs eight independently specified reference calculations and authenticates the exact report text data', async () => {
  const { sha256, ...report } = await scientificCheck('v3.2.0', new Date('2026-12-09T00:00:00.000Z'));
  expect(report.results).toHaveLength(8);
  for (const item of report.results) expect(item.pass, `${item.name}: ${item.actual} vs ${item.expected}`).toBe(true);
  expect(report.startedAt).toBe('2026-12-09T00:00:00.000Z');
  expect(sha256).toBe(await sha256Hex(canonicalizeJcs(report)));
});
