import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { memoryStore } from '../src/ui/history.mjs';

const name = 'record-ledger-test';
const key = 'lab-calc.history.v1';
const groupsKey = 'lab-calc.groups.v1';
const clients = [];
const row = (id) => ({ id, kind: 'stockFromSolid' });
const add = (id) => (book) => ({ ...book, entries: [row(id), ...book.entries] });

async function independentClient(store, dbName = name) {
  vi.resetModules();
  const { createAuditLedger } = await import('../src/runtime/ledger');
  const client = createAuditLedger({ dbName, legacyStorage: store });
  clients.push(client);
  return client;
}

function openDatabase(dbName, version, upgrade) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database upgrade blocked'));
    if (upgrade) request.onupgradeneeded = () => upgrade(request.result);
  });
}

function transact(db, names, populate) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
    populate(tx);
  });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', {});
});

afterEach(() => {
  for (const client of clients.splice(0)) client.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the authoritative record book', () => {
  it('releases a blocked open that succeeds late and closes a live connection for upgrades', async () => {
    const old = await openDatabase(name, 1);
    const blocked = await independentClient(memoryStore());
    expect((await blocked.init()).reason).toMatch(/blocked/);
    old.close();
    const newer = await openDatabase(name, 3);
    newer.close();

    const live = await independentClient(memoryStore(), 'live');
    expect((await live.init()).status).toBe('idb_primary');
    const upgraded = await openDatabase('live', 3);
    upgraded.close();
    await expect(live.readRecords()).rejects.toMatchObject({ name: 'InvalidStateError' });
  });

  it('retries an interrupted first promotion without deleting or duplicating the legacy source', async () => {
    const old = JSON.stringify([row('legacy')]);
    const store = memoryStore({ [key]: old });
    const ledger = await independentClient(store);
    const put = IDBObjectStore.prototype.put;
    const interrupt = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (value, ...args) {
      if (this.name === 'migration_meta') throw new DOMException('Interrupted', 'QuotaExceededError');
      return put.call(this, value, ...args);
    });
    expect((await ledger.init()).status).toBe('legacy_fallback');
    expect(store.getItem(key)).toBe(old);
    interrupt.mockRestore();
    const retry = await independentClient(store);
    expect((await retry.init()).status).toBe('idb_primary');
    expect(await retry.readRecords()).toEqual({ entries: [row('legacy')], groups: [], revision: 1 });
    expect(await retry.getEvents()).toHaveLength(1);
  });

  it('serializes concurrent activation and writes across clients without Web Locks', async () => {
    const legacy = JSON.stringify([row('legacy')]);
    const store = memoryStore({ [key]: legacy });
    const a = await independentClient(store);
    const b = await independentClient(store);
    const [first, second] = await Promise.all([a.init(), b.init()]);
    expect(first.status).toBe('idb_primary');
    expect(second.status).toBe('idb_primary');

    await Promise.all([
      a.updateRecords('HISTORY_ADD', { id: 'a' }, add('a')),
      b.updateRecords('HISTORY_ADD', { id: 'b' }, add('b')),
    ]);
    const final = await b.readRecords();
    expect(final.entries.map((entry) => entry.id).sort()).toEqual(['a', 'b', 'legacy']);
    expect(final.revision).toBe(3);
    expect((await a.getEvents()).map((event) => event.type)).toEqual([
      'MIGRATION_IMPORT_V1', 'HISTORY_ADD', 'HISTORY_ADD',
    ]);
    expect((await b.verifyChain()).valid).toBe(true);
    expect(store.getItem(key)).toBe(legacy);
  });

  it('rolls back the event, snapshots and head on a write failure, then accepts retry', async () => {
    const ledger = await independentClient(memoryStore());
    await ledger.init();
    const put = IDBObjectStore.prototype.put;
    const broken = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (value, ...args) {
      if (this.name === 'snapshots' && value.id === 'groups') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, value, ...args);
    });
    const update = (book) => ({ entries: [row('saved'), ...book.entries], groups: [{ id: 'g' }] });
    await expect(ledger.updateRecords('HISTORY_ADD', {}, update)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(await ledger.readRecords()).toEqual({ entries: [], groups: [], revision: 1 });
    expect(await ledger.getEvents()).toHaveLength(1);

    broken.mockRestore();
    await ledger.updateRecords('HISTORY_ADD', {}, update);
    ledger.close();
    const reopened = await independentClient(memoryStore());
    await reopened.init();
    expect(await reopened.readRecords()).toMatchObject({ entries: [row('saved')], groups: [{ id: 'g' }], revision: 2 });
    expect((await reopened.verifyChain()).valid).toBe(true);
  });

  it('uses the legacy UI snapshot once, preserving shadow records and an explicitly empty legacy key', async () => {
    const store = memoryStore({ [key]: '[]', 'lab-calc-history': JSON.stringify([row('stale-alt')]), [groupsKey]: '[]' });
    const v1 = await openDatabase(name, 1, (db) => {
      db.createObjectStore('events', { keyPath: 'seq' });
      db.createObjectStore('snapshots', { keyPath: 'id' });
      db.createObjectStore('keystore', { keyPath: 'kid' });
      db.createObjectStore('migration_meta', { keyPath: 'key' });
    });
    // Use a real genesis event to represent v1 metadata and its earlier shadow book.
    const fixture = await independentClient(memoryStore(), 'genesis-fixture');
    await fixture.init();
    const [first] = await fixture.getEvents();
    const fixtureDb = await openDatabase('genesis-fixture', 2);
    const keys = await new Promise((resolve) => {
      const request = fixtureDb.transaction('keystore').objectStore('keystore').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    fixtureDb.close();
    await transact(v1, ['events', 'snapshots', 'migration_meta', 'keystore'], (tx) => {
      tx.objectStore('events').add(first);
      tx.objectStore('snapshots').put({ id: 'history', seq: 1, updatedAt: first.ts, data: [row('shadow')] });
      tx.objectStore('migration_meta').put({
        key: 'status', status: 'idb_primary', migratedAt: first.ts, v1Count: 0, chainHead: first.hash, lastSeq: 1,
      });
      for (const item of keys) tx.objectStore('keystore').add(item);
    });
    v1.close();

    const ledger = await independentClient(store);
    await ledger.init();
    expect((await ledger.readRecords()).entries).toEqual([]);
    const [, promotion] = await ledger.getEvents();
    expect(promotion.payload.previous.history).toEqual([row('shadow')]);
    await ledger.updateRecords('HISTORY_ADD', { id: 'new' }, add('new'));
    ledger.close();

    const reopened = await independentClient(store);
    await reopened.init();
    expect((await reopened.readRecords()).entries).toEqual([row('new')]);
    expect((await reopened.verifyChain()).valid).toBe(true);
    expect(store.getItem(key)).toBe('[]');
  });
});
