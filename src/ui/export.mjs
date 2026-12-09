/**
 * Thin forwarding facade delegating CSV, XLSX, Markdown, and ALCOA+ Bundle
 * serialization to `src/export/{csv,xlsx-stream,bundle}` and file delivery to
 * `src/runtime/save-file.ts`.
 */
import {
  CSV_COLUMNS_ZH,
  UTF8_BOM,
  escapeCsvField,
  formatLocalStamp,
  toCsv as toCsvV3,
} from '../export/csv';
import {
  XLSX_VIEWS,
  detailColumns,
  toXlsxRows,
  toXlsxDetailedRows,
  toXlsxNotes,
  xlsxPlan,
  buildHistoryWorkbook,
} from '../export/xlsx-stream';
import {
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  toBundle,
  toSealedBundle as toSealedBundleV3,
  parseBundle,
  toMarkdown,
} from '../export/bundle';
import { saveFile } from '../runtime/save-file';
import { getTemplate } from './field-template.mjs';
import { createBackgroundCalculation } from '../runtime/browser-calculations.mjs';

export {
  CSV_COLUMNS_ZH as CSV_COLUMNS,
  UTF8_BOM,
  escapeCsvField,
  formatLocalStamp as localStamp,
  XLSX_VIEWS,
  detailColumns,
  toXlsxNotes,
  xlsxPlan,
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  toBundle,
  parseBundle,
  toMarkdown,
};

export function toCsv(entries, locale = 'zh', opts = {}) {
  return toCsvV3(entries, locale, { bom: false, ...opts });
}

const EXT = { csv: 'csv', markdown: 'md', md: 'md', json: 'json', xlsx: 'xlsx' };

export function exportFilename(format, now = new Date()) {
  const d = now.toISOString().slice(0, 10);
  return `lab-calc-${d}.${EXT[format] ?? 'txt'}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value < 100 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
}

export function exportPreview(entries, { format = 'csv', locale = 'zh', columns, limit = 3 } = {}) {
  const list = entries ?? [];
  const rowLimit = Math.max(0, Math.trunc(Number(limit)) || 0);
  let rows;
  if (format === 'xlsxData') {
    const { inputKeys, outputKeys } = detailColumns(list);
    const keep = (requested, known) => requested ? requested.filter((key) => known.includes(key)) : known;
    rows = toXlsxDetailedRows(list, locale, {
      inputKeys: keep(columns?.inputs, inputKeys), outputKeys: keep(columns?.outputs, outputKeys), limit: rowLimit,
    });
  } else {
    rows = toXlsxRows(list, locale, { limit: rowLimit });
  }
  return {
    format: format === 'xlsx' || format === 'xlsxData' || format === 'markdown' ? format : 'csv',
    columns: rows[0].map(String),
    total: list.length,
    rows: rows.slice(1).map((row) => row.map((cell) => (cell == null ? '' : String(cell)))),
  };
}

export function bundlePreview(entries, now = new Date(), extras = null) {
  const all = entries ?? [];
  const json = toBundle(all, now, extras);
  return {
    format: 'json',
    total: all.length,
    deleted: all.filter((e) => e && e.deletedAt).length,
    live: all.filter((e) => e && !e.deletedAt).length,
    inventory: extras?.inventory?.length ?? 0,
    timers: extras?.timers?.length ?? 0,
    bytes: new TextEncoder().encode(json).length,
    filename: exportFilename('json', now),
  };
}

export async function toSealedBundle(entries, opts = {}) {
  return toSealedBundleV3(entries, opts);
}

export function downloadCsv(entries, locale = 'zh') {
  return saveFile(toCsvV3(entries, locale, { bom: true }), exportFilename('csv'), 'text/csv;charset=utf-8');
}

export function downloadMarkdown(entries, locale = 'zh') {
  return saveFile(toMarkdown(entries, locale), exportFilename('markdown'), 'text/markdown;charset=utf-8');
}

export function downloadBundle(entries, extras = null) {
  return downloadSealedBundle(entries, { extras });
}

export async function downloadSealedBundle(entries, opts = {}) {
  const content = await toSealedBundle(entries, opts);
  return saveFile(content, exportFilename('json'), 'application/json;charset=utf-8');
}

let workbookTail = Promise.resolve();
let workbookWorker;
let queuedWorkbooks = 0;

export function downloadXlsx(entries, { view = 'record', columns, now = new Date(), locale = 'zh' } = {}) {
  // Metadata and selection belong to the requesting view, even when it waits.
  const request = {
    entries: entries ?? [],
    options: { view, columns, now, locale, template: getTemplate() },
  };
  queuedWorkbooks += 1;
  const result = workbookTail.then(async () => {
    workbookWorker ??= createBackgroundCalculation('xlsxExport',
      ({ entries: items, options }) => buildHistoryWorkbook(items, options), 30000);
    const { bytes, filename } = await workbookWorker.run(request);
    return saveFile(bytes, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }).finally(() => {
    queuedWorkbooks -= 1;
    if (queuedWorkbooks === 0) {
      workbookWorker?.dispose();
      workbookWorker = undefined;
    }
  });
  // The caller gets its own error; later exports still get their turn.
  workbookTail = result.catch(() => {});
  return result;
}

export function mergeEntries(existing, incoming, max = Infinity) {
  const seen = new Set();
  const merged = [];
  for (const e of [...(existing ?? []), ...(incoming ?? [])]) {
    if (!e || typeof e.id !== 'string' || seen.has(e.id)) continue;
    seen.add(e.id);
    merged.push(e);
  }
  merged.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  return merged.slice(0, max);
}
