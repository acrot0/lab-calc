import 'fake-indexeddb/auto';
import { it, expect, vi } from 'vitest';
import { createAuditLedger, LEGACY_KEYS } from '../src/runtime/ledger';
import { toSealedBundle, parseBundle, verifyRawBundle } from '../src/export/bundle';
import { createMemoryStorage } from '../src/runtime/browser-storage';
import { recordWithStock, reverseStock } from '../src/ui/state/stock-ledger.mjs';

it('promotes auxiliary data once and preserves concurrent writes from two windows', async () => {
  const inventory = [{ id: 'salt', name: 'Salt' }];
  const legacyStorage = createMemoryStorage({
    [LEGACY_KEYS.inventory]: JSON.stringify(inventory),
    [LEGACY_KEYS.timers]: JSON.stringify([{ id: 'timer', endAt: Date.now() + 60000 }]),
  });
  const options = { dbName: 'domain-two-windows', legacyStorage };
  const left = createAuditLedger(options);
  const right = createAuditLedger(options);
  const heard = vi.fn();
  const stopLeft = left.subscribeChanges(() => {});
  const stopRight = right.subscribeChanges(heard);
  try {
    await Promise.all([left.init(), right.init()]);
    legacyStorage.setItem(LEGACY_KEYS.inventory, '[]');
    expect(await right.getSnapshot('inventory', [])).toEqual(inventory);
    await Promise.all([
      left.updateDomain('inventory', (current) => [...current, { id: 'water', name: 'Water' }]),
      right.updateDomain('inventory', (current) => [...current, { id: 'buffer', name: 'Buffer' }]),
    ]);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    expect((await left.getSnapshot('inventory', [])).map(({ id }) => id).sort())
      .toEqual(['buffer', 'salt', 'water']);
    expect(await right.verifyChain()).toMatchObject({ valid: true });
  } finally {
    stopLeft();
    stopRight();
    left.close();
    right.close();
  }
});

it('restores history and auxiliary snapshots in the same signed event and round-trips workflow drafts', async () => {
  const ledger = createAuditLedger({ dbName: 'domain-bundle-import' });
  try {
    await ledger.init();
    const draft = { id: 'current', steps: [], scaleFactor: 1 };
    const recipe = { id: 'recipe-1', type: 'mixture', name: 'Salt', favorite: true, components: [{ name: 'NaCl', basis: 'mass', value: 1 }] };
    const entry = { id: 'weigh-entry', kind: 'stockFromSolid', at: '2026-12-09T00:00:00Z', summary: 'Salt', inputs: {}, outputs: {} };
    await ledger.updateRecords('BUNDLE_IMPORT', { ids: [entry.id] },
      (current) => ({ entries: [...current.entries, entry], groups: current.groups }),
      () => ({ workflows: [draft], customRecipes: [recipe] }));
    const snapshots = await ledger.getAllSnapshots();
    expect(snapshots.history).toEqual([entry]);
    const signed = await toSealedBundle(snapshots.history, {
      extras: snapshots,
      signingContext: await ledger.getSigningContext(),
    });
    expect(await verifyRawBundle(signed)).toMatchObject({ valid: true, signatureVerified: true });
    expect(parseBundle(signed).workflows).toEqual([draft]);
    expect(parseBundle(signed).customRecipes).toEqual([recipe]);
  } finally {
    ledger.close();
  }
});

it('commits a calculation with stock consumption only once across two windows and reverses the same movement at most once', async () => {
  const left = createAuditLedger({ dbName: 'stock-consumption-test' });
  const right = createAuditLedger({ dbName: 'stock-consumption-test' });
  const record = (id) => ({ id, kind: 'stockFromSolid', at: '2026-12-09T00:00:00Z', inputs: {}, outputs: {} });
  const movement = { id: 'bottle', unit: 'g', amount: 3 };
  try {
    await Promise.all([left.init(), right.init()]);
    await left.updateDomain('inventory', () => [{ id: 'bottle', name: 'Salt', stockUnit: 'g', remaining: 5 }]);
    const results = await Promise.allSettled([
      recordWithStock(left, record('left'), movement),
      recordWithStock(right, record('right'), movement),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const used = await left.getAllSnapshots();
    expect(used.inventory[0].remaining).toBe(2);
    expect(used.history).toHaveLength(1);
    expect(used.history[0].stockUsage).toEqual({ ...movement, restored: false });
    await Promise.all([reverseStock(left, used.history[0].id), reverseStock(right, used.history[0].id)]);
    const restored = await right.getAllSnapshots();
    expect(restored.inventory[0].remaining).toBe(5);
    expect(restored.history[0].stockUsage.restored).toBe(true);
    expect(await left.verifyChain()).toMatchObject({ valid: true });
  } finally { left.close(); right.close(); }
});
