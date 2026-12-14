import { useMemo, useCallback } from 'react';
import { addEntry, boundHistory, removeEntry, restoreEntry, clearHistory, replayInputs, setEntryMeta, setEntryNote, visibleEntries, deletedEntries } from './history.mjs';
import { scaleInputs, recompute } from './scale-inputs.mjs';
import { recordSummary } from './summaries.mjs';
import { createGroup, renameGroup, removeGroup, setGroupNote, assignGroup, migrateGroups, MAX_GROUPS } from './groups.mjs';
import { useFields } from './preferences-bindings.jsx';
import { defaultsOf } from './field-template.mjs';
import { mergeDomainRows } from '../runtime/ledger';
import { useLedgerData } from './state/ledger-data.jsx';
import { mergeEntries } from './export.mjs';
import { benchError, offerBenchUndo } from './components/BenchToaster.jsx';
import { benchHaptic } from '../runtime/haptics';
import { recordWithStock, reverseStock } from './state/stock-ledger.mjs';

export function useRecordActions({ entries, groups, edit, pending, ledger, setPulseKey, t }) {
  const { fields, update: updateFields } = useFields();
  const changeHistory = useCallback((type, payload, update) => {
    edit(type, payload, (book) => ({ ...book, entries: update(book.entries) }));
  }, [edit]);

  const fieldDefaults = useMemo(() => defaultsOf(fields), [fields]);
  const saveRecord = useCallback((entry) => {
    const [row] = addEntry([], entry);
    changeHistory('HISTORY_ADD', row, (list) => boundHistory([row, ...list.filter((item) => item.id !== row.id)]));
    benchHaptic('save');
    setPulseKey((k) => k + 1);
  }, [changeHistory]);

  const record = useCallback((entry, movement) => {
    const seeded = Object.keys(fieldDefaults).length > 0
      ? { ...entry, meta: { ...fieldDefaults, ...(entry?.meta ?? {}) } }
      : entry;
    if (!movement) { saveRecord(seeded); return; }
    if (ledger?.status !== 'idb_primary') { benchError(t('bench.stockFailed')); return; }
    const [row] = addEntry([], seeded);
    void recordWithStock(ledger, row, movement).then(() => {
      setPulseKey((key) => key + 1);
      benchHaptic('save');
      offerBenchUndo(t('bench.stockSaved'), t('history.undo'), async () => {
        try { await reverseStock(ledger, row.id); } catch { benchError(t('bench.stockFailed')); }
      });
    }).catch(() => benchError(t('bench.stockFailed')));
  }, [fieldDefaults, ledger, saveRecord, t]);

  const scaleRecord = useCallback((entry, factor) => {
    const inputs = scaleInputs(replayInputs(entry), factor);
    const outputs = recompute(entry?.kind, inputs);
    if (!outputs) return;
    saveRecord({
      kind: entry.kind, inputs, outputs,
      summary: recordSummary({ kind: entry.kind, inputs, outputs }, t),
      scaledFrom: { id: entry.id, factor },
    });
  }, [t, saveRecord]);

  const remove = useCallback((id) => {
    const now = new Date();
    changeHistory('HISTORY_REMOVE', { id }, (list) => removeEntry(list, id, now));
  }, [changeHistory]);
  const restore = useCallback((id) => changeHistory('HISTORY_RESTORE', { id },
    (list) => restoreEntry(list, id)), [changeHistory]);
  const restoreMany = useCallback((ids) => {
    const selected = new Set(ids);
    changeHistory('HISTORY_RESTORE', { ids }, (list) => boundHistory(list.map((entry) => {
      if (!entry.deletedAt || !selected.has(entry.id)) return entry;
      const { deletedAt: _, ...restored } = entry;
      return restored;
    })));
  }, [changeHistory]);
  const clear = useCallback(() => {
    const ids = [...new Set(visibleEntries(entries).map((entry) => entry.id))];
    const selected = new Set(ids);
    const now = new Date();
    changeHistory('HISTORY_CLEAR', { ids }, (list) => boundHistory(list.map((entry) =>
      selected.has(entry.id) ? clearHistory([entry], now)[0] : entry)));
  }, [changeHistory, entries]);

  const visible = useMemo(() => visibleEntries(entries), [entries]);
  const deleted = useMemo(() => deletedEntries(entries), [entries]);
  const todayCount = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    let count = 0;
    for (const e of visible) {
      if (!e?.at) continue;
      const dt = new Date(e.at);
      if (dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d) count += 1;
    }
    return count;
  }, [visible]);

  const changeGroups = useCallback((payload, update) => {
    edit('GROUPS_SET', payload, (book) => ({ ...book, groups: update(book.groups) }));
  }, [edit]);
  const makeGroup = useCallback((name) => {
    const { group } = createGroup(groups, name);
    if (!group) return null;
    changeGroups({ action: 'create', group }, (list) => list.length < MAX_GROUPS && !list.some((g) => g.id === group.id)
      ? [...list, group] : list);
    return group;
  }, [changeGroups, groups]);
  const rename = useCallback((id, name) => changeGroups({ action: 'rename', id, name },
    (list) => renameGroup(list, id, name)), [changeGroups]);
  const noteGroup = useCallback((id, note) => changeGroups({ action: 'note', id, note },
    (list) => setGroupNote(list, id, note)), [changeGroups]);
  const dropGroup = useCallback((id) => {
    edit('GROUPS_SET', { action: 'remove', id }, (book) => {
      const { entries, groups } = removeGroup(book.groups, id, book.entries);
      return { ...book, entries, groups };
    });
  }, [edit]);
  const setRecordGroup = useCallback((id, groupId) => {
    edit('HISTORY_UPDATE', { id, groupId }, (book) => {
      if (groupId && !book.groups.some((group) => group.id === groupId)) return book;
      return { ...book, entries: assignGroup(book.entries, id, groupId) };
    });
  }, [edit]);
  const setMeta = useCallback((id, patch) => changeHistory('HISTORY_UPDATE', { id, patch },
    (list) => setEntryMeta(list, id, patch)), [changeHistory]);
  const setNote = useCallback((id, note) => changeHistory('HISTORY_UPDATE', { id, note },
    (list) => setEntryNote(list, id, note)), [changeHistory]);

  const [inventory, saveInventory] = useLedgerData('inventory');
  const [timers, saveTimers] = useLedgerData('timers');
  const [workflows, saveWorkflows] = useLedgerData('workflows');
  const [customRecipes, saveRecipes] = useLedgerData('customRecipes');
  const [activePipettes, savePipettes] = useLedgerData('activePipettes');
  const exportExtras = useCallback(() => ({
    groups, inventory, timers, workflows, fieldTemplate: fields, customRecipes, activePipettes,
  }), [groups, inventory, timers, workflows, fields, customRecipes, activePipettes]);
  const exportBackup = useCallback(async () => {
    if (pending > 0) return { entries, extras: exportExtras() };
    if (ledger?.status !== 'idb_primary' || !ledger.captureBackup) return { entries, extras: exportExtras() };
    const { snapshots, signingContext } = await ledger.captureBackup();
    return {
      entries: snapshots.history, signingContext,
      extras: { ...snapshots, fieldTemplate: fields },
    };
  }, [ledger, entries, exportExtras, fields, pending]);

  const importEntries = useCallback((incoming, restoredGroups = [], extras = {}) => {
    const groups = migrateGroups(restoredGroups);
    if (extras.fieldTemplate?.length) {
      const byKey = new Map([...fields, ...extras.fieldTemplate]
        .filter((field) => typeof field?.key === 'string')
        .map((field) => [field.key, field]));
      updateFields([...byKey.values()]);
    }
    const mergeDomains = (domains) => ({
      ...(extras.inventory?.length ? { inventory: mergeDomainRows(domains.inventory, extras.inventory) } : {}),
      ...(extras.timers?.length ? { timers: mergeDomainRows(domains.timers, extras.timers) } : {}),
      ...(extras.workflows?.length ? { workflows: mergeDomainRows(domains.workflows, extras.workflows) } : {}),
      ...(extras.customRecipes?.length ? { customRecipes: mergeDomainRows(domains.customRecipes, extras.customRecipes) } : {}),
      ...(extras.activePipettes?.length ? { activePipettes: [...new Set([...(domains.activePipettes ?? []), ...extras.activePipettes])] } : {}),
    });
    edit('BUNDLE_IMPORT', { ids: incoming.map((entry) => entry.id), groupIds: groups.map((group) => group.id) },
      (book) => ({
        ...book,
        entries: boundHistory(mergeEntries(book.entries, incoming)),
        groups: migrateGroups([...book.groups, ...groups]),
      }), mergeDomains);
    if (ledger?.status !== 'idb_primary') {
      if (extras.inventory?.length) void saveInventory((rows) => mergeDomainRows(rows, extras.inventory));
      if (extras.timers?.length) void saveTimers((rows) => mergeDomainRows(rows, extras.timers));
      if (extras.workflows?.length) void saveWorkflows((rows) => mergeDomainRows(rows, extras.workflows));
      if (extras.customRecipes?.length) void saveRecipes((rows) => mergeDomainRows(rows, extras.customRecipes));
      if (extras.activePipettes?.length) void savePipettes((rows) => [...new Set([...rows, ...extras.activePipettes])]);
    }
  }, [edit, ledger, fields, updateFields, saveInventory, saveTimers, saveWorkflows, saveRecipes, savePipettes]);

  return { record, scaleRecord, remove, restore, restoreMany, clear, visible, deleted, todayCount, makeGroup, rename, noteGroup, dropGroup, setRecordGroup, setMeta, setNote, inventory, saveInventory, customRecipes, exportExtras, exportBackup, importEntries, saveTimers };
}
