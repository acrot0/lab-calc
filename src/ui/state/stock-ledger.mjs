import { adjustStock } from '../inventory.mjs';
import { boundHistory } from '../history.mjs';

export function recordWithStock(ledger, record, movement) {
  const usage = { ...movement, restored: false };
  const row = { ...record, stockUsage: usage };
  let written = false;
  return ledger.updateRecords('HISTORY_ADD', row, (book) => {
    written = !book.entries.some((entry) => entry.id === row.id);
    return written ? { ...book, entries: boundHistory([row, ...book.entries]) } : book;
  }, ({ inventory }) => written ? { inventory: adjustStock(inventory, movement, -1) } : {});
}

export function reverseStock(ledger, recordId) {
  let usage;
  return ledger.updateRecords('HISTORY_UPDATE', { id: recordId, action: 'restore-stock' }, (book) => {
    const row = book.entries.find((entry) => entry.id === recordId);
    usage = row?.stockUsage?.restored === false ? row.stockUsage : null;
    return !usage ? book : { ...book, entries: book.entries.map((entry) => entry === row
      ? { ...row, stockUsage: { ...usage, restored: true } } : entry) };
  }, ({ inventory }) => usage ? { inventory: adjustStock(inventory, usage, 1) } : {});
}
