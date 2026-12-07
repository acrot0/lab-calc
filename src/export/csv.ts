/**
 * Hardened CSV serializer for history records and 96-well plate maps.
 *
 * Security & correctness guarantees over v2:
 * - `escapeCsvField` is applied to BOTH headers AND cells (custom metadata field
 *   labels like `=HYPERLINK(...)` or `Sample, ID` can never break columns or
 *   trigger spreadsheet formula execution).
 * - Distinguishes legitimate finite negative numbers (e.g. `-12.34`, `-1.5e-4`)
 *   from formula injection (`-1+1`, `-cmd|...`, `-SUM(A1)`).
 * - Neutralises leading whitespace + `= + - @ \t \r` (e.g. `"  =1+1"`, `"\t+1"`).
 * - Prepends UTF-8 BOM (`\uFEFF`) by default so Windows Excel reads CJK headers
 *   and cells cleanly without mojibake.
 */

import { fieldLabel } from '../ui/field-labels.mjs';
import { getTemplate, fieldOf as templateField, labelOf } from '../ui/field-template.mjs';
import { KINDS_ZH, KINDS_EN } from '../ui/locales/kinds.mjs';

export const UTF8_BOM = '\uFEFF';

export const CSV_COLUMNS_ZH = ['时间', '类型', '说明', '输入', '结果'] as const;
export const CSV_COLUMNS_EN = ['Time', 'Type', 'Summary', 'Inputs', 'Results'] as const;

export type ExportLocale = 'zh' | 'en';

export interface HistoryEntryLike {
  id?: string;
  at?: string;
  kind?: string;
  summary?: string;
  inputs?: Record<string, unknown> | null;
  outputs?: Record<string, unknown> | null;
  note?: string;
  meta?: Record<string, unknown> | null;
  deletedAt?: string | null;
  groupId?: string | null;
  [key: string]: unknown;
}

export interface PlateWellLike {
  id: string;
  role: string;
  stepIndex?: number | null;
  replicateIndex?: number | null;
  conc?: number | string | null;
  initialStockUl?: number | string | null;
  diluentUl?: number | string | null;
  transferOutUl?: number | string | null;
}

export interface PlateResultLike {
  wells: PlateWellLike[];
  rows?: number;
  cols?: number;
}

export interface CsvSerializeOptions {
  bom?: boolean;
}

/**
 * Pure finite negative numeric literal (no leading whitespace, no operators
 * beyond scientific exponent sign): `-12.34`, `-.5`, `-3.2e-5`, `-100`.
 */
const PURE_NEGATIVE_NUMBER_RE = /^-(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Leading tab/CR or optional leading whitespace (incl. NBSP/BOM) followed by a
 * spreadsheet formula trigger (`=`, `+`, `-`, `@`).
 */
const FORMULA_INJECTION_RE = /^(?:[\t\r]|[\s\u00A0\uFEFF]*[=+\-@])/;

/**
 * Neutralise spreadsheet formula injection while keeping valid bare negative
 * numbers (`-12.34`, `-1e-5`) intact as numbers.
 */
export function neutraliseCsvFormula(raw: string): string {
  if (raw.length === 0) return raw;
  if (PURE_NEGATIVE_NUMBER_RE.test(raw)) return raw;
  if (FORMULA_INJECTION_RE.test(raw)) return `'${raw}`;
  return raw;
}

/**
 * RFC 4180 + OWASP CSV-injection hardened cell/header serializer.
 */
export function escapeCsvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return Object.is(value, -0) ? '0' : String(value);
  }
  const safe = neutraliseCsvFormula(String(value));
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Serialize any header + row matrix to hardened RFC 4180 CSV with optional BOM.
 * Both headers and data cells pass through `escapeCsvField`.
 */
export function serializeCsvRows(
  headers: ReadonlyArray<unknown>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: CsvSerializeOptions = {},
): string {
  const { bom = true } = options;
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(headers.map((h) => escapeCsvField(h)).join(','));
  }
  for (let i = 0; i < rows.length; i += 1) {
    lines.push(rows[i]!.map((c) => escapeCsvField(c)).join(','));
  }
  const body = `${lines.join('\n')}\n`;
  return bom ? `${UTF8_BOM}${body}` : body;
}

interface MetaFieldDef {
  key: string;
  label: { zh?: string; en?: string };
}

function usedMetaFields(entries: ReadonlyArray<HistoryEntryLike>): MetaFieldDef[] {
  const seen = new Set<string>();
  for (const e of entries) {
    if (e?.meta && typeof e.meta === 'object') {
      for (const k of Object.keys(e.meta)) seen.add(k);
    }
  }
  const template = (getTemplate() as MetaFieldDef[]) ?? [];
  const ordered = template.filter((f) => seen.has(f.key));
  const orphans = [...seen]
    .filter((k) => !templateField(template, k))
    .map((k): MetaFieldDef => ({ key: k, label: { zh: k, en: k } }));
  return [...ordered, ...orphans];
}

function columnsForLocale(locale: ExportLocale): readonly string[] {
  return locale === 'en' ? CSV_COLUMNS_EN : CSV_COLUMNS_ZH;
}

export function formatKindName(kind: string | null | undefined, locale: ExportLocale = 'zh'): string {
  if (kind === null || kind === undefined) return '';
  const kinds = (locale === 'en' ? KINDS_EN : KINDS_ZH) as Record<string, string>;
  return kinds[kind] ?? kind;
}

export function formatLocalStamp(at: string | null | undefined, locale: ExportLocale = 'zh'): string {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  return d.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function flattenRecordFields(
  obj: Record<string, unknown> | null | undefined,
  locale: ExportLocale = 'zh',
): string {
  if (!obj || typeof obj !== 'object') return '';
  return Object.entries(obj)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${fieldLabel(k, locale)}=${String(v)}`)
    .join('; ');
}

/**
 * Serialize calculation history entries to hardened UTF-8 BOM CSV.
 * Both headers (including user-defined metadata field headings) and data cells
 * are passed through `escapeCsvField`.
 */
export function toCsv(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  locale: ExportLocale = 'zh',
  options: CsvSerializeOptions = {},
): string {
  const list = entries ?? [];
  const fields = usedMetaFields(list);
  const noteLabel = locale === 'en' ? 'Note' : '备注';
  const metaHeaders = fields.map((f) => labelOf(f, locale) as string);
  const headers = [...columnsForLocale(locale), noteLabel, ...metaHeaders];

  const rows: unknown[][] = [];
  for (const e of list) {
    rows.push([
      formatLocalStamp(e?.at, locale),
      formatKindName(e?.kind, locale),
      e?.summary ?? '',
      flattenRecordFields(e?.inputs, locale),
      flattenRecordFields(e?.outputs, locale),
      e?.note ?? '',
      ...fields.map((f) => e?.meta?.[f.key] ?? ''),
    ]);
  }
  return serializeCsvRows(headers, rows, options);
}

const DEFAULT_ROW_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const DEFAULT_PLATE_COLS = 12;

/**
 * Hardened 96-well plate dilution map CSV exporter.
 * Escapes all headers and cells with `escapeCsvField` and prepends UTF-8 BOM.
 */
export function plateMapToCsv(
  plateResult: PlateResultLike,
  options: CsvSerializeOptions = {},
): string {
  if (!plateResult || !Array.isArray(plateResult.wells)) {
    throw new Error('plateMapToCsv requires a plateResult with a wells array');
  }
  const { bom = true } = options;
  const cols = plateResult.cols ?? DEFAULT_PLATE_COLS;
  const rowLabels = DEFAULT_ROW_LABELS.slice(0, plateResult.rows ?? DEFAULT_ROW_LABELS.length);

  const byId = new Map<string, PlateWellLike>();
  for (const w of plateResult.wells) {
    if (w && w.id) byId.set(w.id, w);
  }

  const lines: string[] = [];
  const colHeaders = Array.from({ length: cols }, (_, i) => String(i + 1));
  lines.push(['Row', ...colHeaders].map((h) => escapeCsvField(h)).join(','));

  for (const rowLabel of rowLabels) {
    const cells: unknown[] = [rowLabel];
    for (let col = 1; col <= cols; col += 1) {
      const well = byId.get(`${rowLabel}${col}`);
      if (!well || well.role === 'empty') {
        cells.push('');
      } else if (well.role === 'blank') {
        cells.push('BLANK');
      } else {
        cells.push(well.conc === null || well.conc === undefined ? '' : well.conc);
      }
    }
    lines.push(cells.map((c) => escapeCsvField(c)).join(','));
  }

  lines.push('');
  lines.push(
    ['Well', 'Role', 'Step', 'Replicate', 'Conc', 'InitialStock_uL', 'Diluent_uL', 'TransferOut_uL']
      .map((h) => escapeCsvField(h))
      .join(','),
  );

  for (const well of plateResult.wells) {
    if (!well || well.role === 'empty') continue;
    lines.push(
      [
        well.id,
        well.role,
        well.stepIndex !== null && well.stepIndex !== undefined ? well.stepIndex + 1 : '',
        well.replicateIndex !== null && well.replicateIndex !== undefined ? well.replicateIndex + 1 : '',
        well.conc !== null && well.conc !== undefined ? well.conc : '',
        well.initialStockUl ?? '',
        well.diluentUl ?? '',
        well.transferOutUl ?? '',
      ]
        .map((c) => escapeCsvField(c))
        .join(','),
    );
  }

  const body = `${lines.join('\n')}\n`;
  return bom ? `${UTF8_BOM}${body}` : body;
}
