import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { loadHistory, saveHistory, normalizeHistory } from './history.mjs';
import { loadGroups, saveGroups, migrateGroups } from './groups.mjs';

import { ledgerWriteFailure } from '../runtime/ledger';

const CHANNEL = 'lab-calc-records-v2';

function normalized(book) {
  return { entries: normalizeHistory(book.entries), groups: migrateGroups(book.groups), revision: book.revision };
}

function createRecordBook(store, ledger) {
  const readLegacy = () => ({ entries: loadHistory(store), groups: loadGroups(store), revision: 0 });
  let committed = readLegacy();
  let view = { ...committed, ready: false, saveFailed: false, failure: null, pending: 0 };
  let mode = 'opening';
  let starting;
  let flushing;
  let mountedChannel;
  let failure = null;
  let legacyNeedsCheck = true;
  const commands = [];
  const listeners = new Set();

  function publish() {
    const draft = commands.reduce((current, command) => command.update(current), committed);
    view = { ...draft, ready: mode !== 'opening', saveFailed: Boolean(failure), failure, pending: commands.length };
    for (const listener of listeners) listener();
  }

  function adopt(book) {
    if (book.revision >= committed.revision) committed = normalized(book);
  }

  async function refresh() {
    if (mode !== 'primary') return;
    try {
      adopt(await ledger.readRecords());
      if (!commands.length) failure = null;
      publish();
    } catch (error) {
      failure = ledgerWriteFailure(error);
      publish();
    }
  }

  async function writeQueued() {
    if (mode === 'opening' || mode === 'recovery') return;
    while (commands.length || (mode === 'legacy' && legacyNeedsCheck)) {
      const command = commands[0];
      try {
        if (mode === 'primary') {
          const saved = await ledger.updateRecords(command.type, command.payload,
            (book) => command.update(normalized(book)), command.updateDomains);
          adopt(saved);
        } else {
          const current = readLegacy();
          const next = command ? command.update(current) : current;
          const historyOK = saveHistory(store, next.entries);
          const groupsOK = saveGroups(store, next.groups);
          if (!historyOK || !groupsOK) throw new Error('Legacy record write failed');
          committed = next;
          legacyNeedsCheck = false;
          if (command && !ledger?.readRecords) await ledger?.appendEvent?.({
            type: command.type, payload: command.payload,
            snapshots: { history: next.entries, groups: next.groups },
          });
        }
        if (command) commands.shift();
        failure = null;
        if (mode === 'primary') {
          try { mountedChannel?.postMessage(committed.revision); } catch { /* focus also refreshes */ }
        }
      } catch (error) {
        failure = ledgerWriteFailure(error);
        break;
      }
    }
    publish();
  }

  function flush() {
    if (flushing || mode === 'opening') return flushing;
    flushing = Promise.resolve().then(writeQueued).finally(() => {
      flushing = null;
      if (commands.length && !failure) void flush();
    });
    return flushing;
  }

  function start() {
    return starting ??= (async () => {
      try {
        if (!ledger?.readRecords) {
          mode = 'legacy';
        } else {
          const info = await ledger.init();
          if (info.status === 'idb_primary') {
            adopt(await ledger.readRecords());
            mode = 'primary';
          } else if (info.reason === 'forced_legacy_flag' || info.reason === 'IndexedDB unavailable') {
            mode = 'legacy';
          } else {
            mode = 'recovery';
            failure = 'blocked';
          }
        }
      } catch {
        mode = 'recovery';
        failure = 'blocked';
      }
      publish();
      await flush();
    })();
  }

  return {
    start,
    refresh,
    retry: flush,
    sync: () => { void refresh(); void flush(); },
    setChannel: (channel) => { mountedChannel = channel; },
    getSnapshot: () => view,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    edit(type, payload, update, updateDomains) {
      commands.push({ type, payload, update, updateDomains });
      publish();
      void flush();
    },
  };
}

export function useRecords(store, ledger) {
  const book = useMemo(() => createRecordBook(store, ledger), [store, ledger]);
  useEffect(() => {
    void book.start();
    let channel;
    if (ledger && typeof globalThis.BroadcastChannel === 'function') {
      try {
        channel = new globalThis.BroadcastChannel(CHANNEL);
        channel.onmessage = book.refresh;
        book.setChannel(channel);
      } catch { /* focus also refreshes */ }
    }
    globalThis.addEventListener?.('focus', book.sync);
    const stopLedger = ledger?.subscribeChanges?.(book.refresh);
    return () => {
      stopLedger?.();
      channel?.close();
      book.setChannel(null);
      globalThis.removeEventListener?.('focus', book.sync);
    };
  }, [book, ledger]);
  const state = useSyncExternalStore(book.subscribe, book.getSnapshot, book.getSnapshot);
  return { ...state, edit: book.edit, retry: book.retry };
}
