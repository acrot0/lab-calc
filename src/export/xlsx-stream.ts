/**
 * Streaming ZIP/XLSX builder using native `CompressionStream('deflate-raw')`
 * with automatic stored (method 0) fallback when unavailable.
 *
 * Fixes carried forward from v2 audit:
 * - Sheet names are sanitized and truncated to <= 31 UTF-16 code units without
 *   Excel-forbidden characters `[]:*?/\` or leading/trailing apostrophes, with
 *   case-insensitive collision deduplication (fixing `src/ui/xlsx.mjs:338`).
 * - Fixes missing `L.storage` title key in `toXlsxNotes` (fixing `src/ui/export.mjs:820`).
 * - Keeps 100% compatibility with existing workbook sheet layouts (`record` & `data`
 *   views + `Notes` / `说明` sheet).
 */

declare const __APP_VERSION__: string | undefined;

import { fieldLabel } from '../ui/field-labels.mjs';
import { getTemplate, fieldOf as templateField, labelOf } from '../ui/field-template.mjs';
import { DISCLAIMER_POINTS } from '../ui/disclaimer.mjs';
import {
  CSV_COLUMNS_EN,
  CSV_COLUMNS_ZH,
  flattenRecordFields,
  formatKindName,
  formatLocalStamp,
  type ExportLocale,
  type HistoryEntryLike,
} from './csv';

/* ============================================================================
 * CRC-32
 * ========================================================================== */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

/* ============================================================================
 * Streaming ZIP Builder (`deflate-raw` via CompressionStream + stored fallback)
 * ========================================================================== */

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

function u16(v: number): [number, number] {
  return [v & 0xff, (v >> 8) & 0xff];
}

function u32(v: number): [number, number, number, number] {
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
}

export function concatBytes(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    total += parts[i]!.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!;
    out.set(p, at);
    at += p.length;
  }
  return out;
}

let deflateRawSupported: boolean | null = null;

function canUseDeflateRaw(): boolean {
  if (deflateRawSupported !== null) return deflateRawSupported;
  try {
    if (typeof CompressionStream !== 'function') {
      deflateRawSupported = false;
      return false;
    }
    // Probe whether this engine supports the 'deflate-raw' format specifically.
    // eslint-disable-next-line no-new
    new CompressionStream('deflate-raw');
    deflateRawSupported = true;
  } catch {
    deflateRawSupported = false;
  }
  return deflateRawSupported;
}

async function compressDeflateRaw(raw: Uint8Array): Promise<Uint8Array | null> {
  if (!canUseDeflateRaw() || raw.byteLength === 0) return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const writePromise = writer.write(copy).then(() => writer.close());

    const reader = cs.readable.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    await writePromise;
    return concatBytes(chunks);
  } catch {
    deflateRawSupported = false;
    return null;
  }
}

function dosTimestamp(now: Date): { dosTime: [number, number]; dosDate: [number, number] } {
  const year = Math.max(1980, now.getFullYear());
  const dosTime = u16(
    (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2),
  );
  const dosDate = u16(
    ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
  );
  return { dosTime, dosDate };
}

function buildLocalHeader(
  nameBytes: Uint8Array,
  method: number,
  dosTime: [number, number],
  dosDate: [number, number],
  sum: number,
  compressedLen: number,
  uncompressedLen: number,
): Uint8Array {
  return new Uint8Array([
    0x50, 0x4b, 0x03, 0x04,
    ...u16(20),
    ...u16(0x0800),
    ...u16(method),
    ...dosTime,
    ...dosDate,
    ...u32(sum),
    ...u32(compressedLen),
    ...u32(uncompressedLen),
    ...u16(nameBytes.length),
    ...u16(0),
  ]);
}

function buildCentralHeader(
  nameBytes: Uint8Array,
  method: number,
  dosTime: [number, number],
  dosDate: [number, number],
  sum: number,
  compressedLen: number,
  uncompressedLen: number,
  localOffset: number,
): Uint8Array {
  return new Uint8Array([
    0x50, 0x4b, 0x01, 0x02,
    ...u16(20),
    ...u16(20),
    ...u16(0x0800),
    ...u16(method),
    ...dosTime,
    ...dosDate,
    ...u32(sum),
    ...u32(compressedLen),
    ...u32(uncompressedLen),
    ...u16(nameBytes.length),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(localOffset),
  ]);
}

function buildEndOfCentralDirectory(
  count: number,
  centralSize: number,
  centralOffset: number,
): Uint8Array {
  return new Uint8Array([
    0x50, 0x4b, 0x05, 0x06,
    ...u16(0),
    ...u16(0),
    ...u16(count),
    ...u16(count),
    ...u32(centralSize),
    ...u32(centralOffset),
    ...u16(0),
  ]);
}

/**
 * Stream a ZIP archive entry-by-entry using `CompressionStream('deflate-raw')`
 * (automatically falling back to stored method 0 if unavailable or if deflate
 * does not shrink the entry).
 */
export async function* streamZipEntries(
  files: ReadonlyArray<ZipEntryInput>,
  options: { now?: Date; compress?: boolean } = {},
): AsyncGenerator<Uint8Array, void, void> {
  const now = options.now ?? new Date();
  const useDeflate = options.compress !== false;
  const { dosTime, dosDate } = dosTimestamp(now);

  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = utf8(f.name);
    const raw = f.data;
    const sum = crc32(raw);

    let method = 0;
    let payload = raw;
    if (useDeflate) {
      const deflated = await compressDeflateRaw(raw);
      if (deflated && deflated.byteLength < raw.byteLength) {
        method = 8;
        payload = deflated;
      }
    }

    const local = buildLocalHeader(
      nameBytes,
      method,
      dosTime,
      dosDate,
      sum,
      payload.byteLength,
      raw.byteLength,
    );
    yield local;
    yield nameBytes;
    yield payload;

    const central = buildCentralHeader(
      nameBytes,
      method,
      dosTime,
      dosDate,
      sum,
      payload.byteLength,
      raw.byteLength,
      offset,
    );
    centralParts.push(central, nameBytes);
    offset += local.byteLength + nameBytes.byteLength + payload.byteLength;
  }

  const centralStart = offset;
  let centralLength = 0;
  for (const part of centralParts) {
    centralLength += part.byteLength;
    yield part;
  }

  yield buildEndOfCentralDirectory(files.length, centralLength, centralStart);
}

/**
 * Build a compressed (deflate-raw when supported) ZIP as a `Uint8Array`.
 */
export async function zipAsync(
  files: ReadonlyArray<ZipEntryInput>,
  options: { now?: Date; compress?: boolean } = {},
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of streamZipEntries(files, options)) {
    chunks.push(chunk);
  }
  return concatBytes(chunks);
}

/**
 * Synchronous stored-only ZIP builder (100% compatible with legacy `zip()`).
 */
export function zipStored(files: ReadonlyArray<ZipEntryInput>, now = new Date()): Uint8Array {
  const { dosTime, dosDate } = dosTimestamp(now);
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = utf8(f.name);
    const raw = f.data;
    const sum = crc32(raw);

    const local = buildLocalHeader(nameBytes, 0, dosTime, dosDate, sum, raw.byteLength, raw.byteLength);
    localParts.push(local, nameBytes, raw);

    const central = buildCentralHeader(
      nameBytes,
      0,
      dosTime,
      dosDate,
      sum,
      raw.byteLength,
      raw.byteLength,
      offset,
    );
    centralParts.push(central, nameBytes);
    offset += local.byteLength + nameBytes.byteLength + raw.byteLength;
  }

  const centralBytes = concatBytes(centralParts);
  const eocd = buildEndOfCentralDirectory(files.length, centralBytes.byteLength, offset);
  return concatBytes([...localParts, centralBytes, eocd]);
}

/* ============================================================================
 * SpreadsheetML
 * ========================================================================== */

export const MAX_SHEET_NAME_LENGTH = 31;

/**
 * Sanitize and truncate an Excel worksheet tab name:
 * - Strips XML control chars and Excel-forbidden `[]:*?/\`
 * - Strips leading/trailing single quotes (`'`)
 * - Truncates to <= 31 UTF-16 code units
 * - Deduplicates case-insensitive collisions against `usedLowerNames`
 */
export function sanitizeSheetName(
  rawName: string | null | undefined,
  usedLowerNames?: Set<string>,
): string {
  const cleaned = String(rawName ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F]/g, '')
    .replace(/[\[\]:*?/\\]/g, '_')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim();

  const base = (cleaned || 'Sheet').slice(0, MAX_SHEET_NAME_LENGTH);
  if (!usedLowerNames) return base;

  let candidate = base;
  let suffix = 2;
  while (usedLowerNames.has(candidate.toLowerCase())) {
    const tag = `_${suffix}`;
    candidate = `${base.slice(0, MAX_SHEET_NAME_LENGTH - tag.length)}${tag}`;
    suffix += 1;
  }
  usedLowerNames.add(candidate.toLowerCase());
  return candidate;
}

export function escapeXml(value: unknown): string {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function columnName(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const STYLES_XML = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  + '<fonts count="2">'
  + '<font><sz val="11"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="11"/><color rgb="FF1A1A1A"/><name val="Calibri"/></font>'
  + '</fonts>'
  + '<fills count="3">'
  + '<fill><patternFill patternType="none"/></fill>'
  + '<fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill>'
  + '</fills>'
  + '<borders count="2">'
  + '<border><left/><right/><top/><bottom/><diagonal/></border>'
  + '<border><left/><right/><top/><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>'
  + '</borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="2">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
  + '</cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '</styleSheet>';

const HEADER_STYLE = 1;

export interface SheetSpec {
  name: string;
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
  widths?: ReadonlyArray<number>;
  headerRows?: number;
}

export interface WorkbookOptions {
  sheetName?: string;
  widths?: ReadonlyArray<number>;
  headerRows?: number;
  extraSheets?: ReadonlyArray<SheetSpec>;
  now?: Date;
  compress?: boolean;
}

export function sheetXml(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  widths: ReadonlyArray<number> = [],
  options: { headerRows?: number } = {},
): string {
  const headerRows = options.headerRows ?? 0;
  const cols = widths.length > 0
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';

  const body = rows.map((row, r) => {
    const isHeader = r < headerRows;
    const cells = row.map((value, c) => {
      if (value === null || value === undefined || value === '') {
        return isHeader ? `<c r="${columnName(c)}${r + 1}" s="${HEADER_STYLE}"/>` : '';
      }
      const ref = `${columnName(c)}${r + 1}`;
      const style = isHeader ? ` s="${HEADER_STYLE}"` : '';
      if (typeof value === 'number' && Number.isFinite(value)) {
        return `<c r="${ref}"${style}><v>${Object.is(value, -0) ? 0 : value}</v></c>`;
      }
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');

  const pane = headerRows > 0
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRows}" topLeftCell="A${headerRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '';

  return `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `${pane}${cols}<sheetData>${body}</sheetData></worksheet>`;
}

export function workbookParts(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: WorkbookOptions = {},
): ZipEntryInput[] {
  const {
    sheetName = 'History',
    widths = [],
    headerRows = 1,
    extraSheets = [],
  } = options;

  const usedNames = new Set<string>();
  const sheets = [
    {
      name: sanitizeSheetName(sheetName, usedNames),
      rows,
      widths,
      headerRows,
    },
    ...extraSheets.map((s) => ({
      name: sanitizeSheetName(s.name, usedNames),
      rows: s.rows,
      widths: s.widths ?? [],
      headerRows: s.headerRows ?? 0,
    })),
  ];

  const overrides = sheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('');

  const sheetTags = sheets
    .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');

  const styleRid = sheets.length + 1;
  const relTags = sheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('')
    + `<Relationship Id="rId${styleRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;

  return [
    {
      name: '[Content_Types].xml',
      data: utf8(
        `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + `${overrides}</Types>`,
      ),
    },
    {
      name: '_rels/.rels',
      data: utf8(
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        + '</Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: utf8(
        `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" `
        + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + `<sheets>${sheetTags}</sheets></workbook>`,
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: utf8(
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
        + `${relTags}</Relationships>`,
      ),
    },
    { name: 'xl/styles.xml', data: utf8(STYLES_XML) },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: utf8(sheetXml(s.rows, s.widths, { headerRows: s.headerRows })),
    })),
  ];
}

/**
 * Async compressed XLSX builder using native `CompressionStream('deflate-raw')`
 * with automatic stored fallback.
 */
export async function toXlsxAsync(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: WorkbookOptions = {},
): Promise<Uint8Array> {
  return zipAsync(workbookParts(rows, options), {
    now: options.now ?? new Date(),
    compress: options.compress !== false,
  });
}

/**
 * Streaming `ReadableStream<Uint8Array>` XLSX builder.
 */
export function toXlsxStream(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: WorkbookOptions = {},
): ReadableStream<Uint8Array> {
  const parts = workbookParts(rows, options);
  const iter = streamZipEntries(parts, {
    now: options.now ?? new Date(),
    compress: options.compress !== false,
  });
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iter.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
  });
}

/**
 * Synchronous XLSX builder (stored ZIP entries, 100% compatible with legacy `toXlsx`).
 */
export function toXlsx(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: WorkbookOptions = {},
): Uint8Array {
  return zipStored(workbookParts(rows, options), options.now ?? new Date());
}

/* ============================================================================
 * History Workbook Planning & Notes Sheet (fixes missing `L.storage`)
 * ========================================================================== */

export const XLSX_VIEWS = ['record', 'data'] as const;
export type XlsxView = (typeof XLSX_VIEWS)[number];

const SHEET_NAMES: Record<XlsxView, Record<ExportLocale, string>> = {
  record: { zh: '记录', en: 'Records' },
  data: { zh: '计算结果', en: 'Results' },
};

const DETAIL_META: Record<ExportLocale, readonly string[]> = {
  zh: ['时间', '类型', '说明'],
  en: ['Time', 'Type', 'Summary'],
};

interface MetaFieldDef {
  key: string;
  label: { zh?: string; en?: string };
}

interface DisclaimerPoint {
  titleZh?: string;
  titleEn: string;
  zh: string;
  en: string;
}

function usedMetaFields(
  entries: ReadonlyArray<HistoryEntryLike>,
  template: readonly MetaFieldDef[] = getTemplate().filter((field) => field !== null),
): MetaFieldDef[] {
  const seen = new Set<string>();
  for (const e of entries) {
    if (e?.meta && typeof e.meta === 'object') {
      for (const k of Object.keys(e.meta)) seen.add(k);
    }
  }
  const ordered = template.filter((f) => seen.has(f.key));
  const orphans = [...seen]
    .filter((k) => !templateField(template, k))
    .map((k): MetaFieldDef => ({ key: k, label: { zh: k, en: k } }));
  return [...ordered, ...orphans];
}

function cellScalar(v: unknown): string | number {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function detailColumns(entries: ReadonlyArray<HistoryEntryLike> | null | undefined): {
  inputKeys: string[];
  outputKeys: string[];
} {
  const inputKeys = new Set<string>();
  const outputKeys = new Set<string>();
  for (const e of entries ?? []) {
    for (const k of Object.keys(e?.inputs ?? {})) {
      inputKeys.add(k);
    }
    for (const k of Object.keys(e?.outputs ?? {})) {
      outputKeys.add(k);
    }
  }
  return { inputKeys: [...inputKeys], outputKeys: [...outputKeys] };
}

interface RowOptions {
  template?: readonly MetaFieldDef[];
  limit?: number;
}

export function toXlsxRows(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  locale: ExportLocale = 'zh',
  options: RowOptions = {},
): unknown[][] {
  const list = entries ?? [];
  const fields = usedMetaFields(list, options.template);
  const noteLabel = locale === 'en' ? 'Note' : '备注';
  const baseCols = locale === 'en' ? CSV_COLUMNS_EN : CSV_COLUMNS_ZH;
  const rows: unknown[][] = [
    [...baseCols, noteLabel, ...fields.map((f) => labelOf(f, locale))],
  ];
  for (const e of options.limit === undefined ? list : list.slice(0, options.limit)) {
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
  return rows;
}

export function toXlsxDetailedRows(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  locale: ExportLocale = 'zh',
  only?: RowOptions & { inputKeys?: string[]; outputKeys?: string[] },
): unknown[][] {
  const list = entries ?? [];
  const derived = only?.inputKeys && only.outputKeys ? only : detailColumns(list);
  const inputKeys = only?.inputKeys ?? derived.inputKeys ?? [];
  const outputKeys = only?.outputKeys ?? derived.outputKeys ?? [];
  const io = locale === 'en' ? { in: 'in', out: 'out' } : { in: '输入', out: '结果' };
  const fields = usedMetaFields(list, only?.template);
  const noteLabel = locale === 'en' ? 'Note' : '备注';
  const header: unknown[] = [
    ...(DETAIL_META[locale] ?? DETAIL_META.zh),
    noteLabel,
    ...inputKeys.map((k) => `${fieldLabel(k, locale)}（${io.in}）`),
    ...outputKeys.map((k) => `${fieldLabel(k, locale)}（${io.out}）`),
    ...fields.map((f) => labelOf(f, locale)),
  ];
  const rows: unknown[][] = [header];
  for (const e of only?.limit === undefined ? list : list.slice(0, only.limit)) {
    rows.push([
      formatLocalStamp(e?.at, locale),
      formatKindName(e?.kind, locale),
      e?.summary ?? '',
      e?.note ?? '',
      ...inputKeys.map((k) => cellScalar(e?.inputs?.[k])),
      ...outputKeys.map((k) => cellScalar(e?.outputs?.[k])),
      ...fields.map((f) => e?.meta?.[f.key] ?? ''),
    ]);
  }
  return rows;
}

export function widthsFor(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: { min?: number; max?: number } = {},
): number[] {
  const { min = 8, max = 42 } = options;
  const widest: number[] = [];
  const cap = max - 2;
  for (const row of rows) {
    for (let c = 0; c < row.length; c += 1) {
      const previous = widest[c] ?? 0;
      if (previous >= cap) {
        widest[c] = previous;
        continue;
      }
      let width = 0;
      for (const ch of String(row[c] ?? '')) {
        width += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/.test(ch) ? 2 : 1;
        if (width >= cap) break;
      }
      widest[c] = Math.max(previous, width);
    }
  }
  return widest.map((width) => Math.min(max, Math.max(min, width + 2)));
}

export interface XlsxNotesDetail {
  exported?: string;
  timeZone?: string;
  inputKeys?: string[];
  outputKeys?: string[];
  appVersion?: string;
}

/**
 * Build the Notes (`说明` / `Notes`) sheet rows.
 * Fixes v2 `export.mjs:820` where `L.storage` was undefined.
 */
export function toXlsxNotes(
  locale: ExportLocale,
  count: number,
  detail: XlsxNotesDetail = {},
): unknown[][] {
  const zh = locale !== 'en';
  const points = DISCLAIMER_POINTS as DisclaimerPoint[];
  const findPoint = (titleEn: string): DisclaimerPoint | undefined =>
    points.find((p) => p.titleEn === titleEn);

  const L = zh
    ? {
      title: '说明',
      item: '项目',
      value: '内容',
      fields: '字段与单位',
      io: '来源',
      in: '输入',
      out: '结果',
      limits: '已校正的与未建模的',
      verify: '核对结果',
      storage: '记录存放',
      note: '说明',
    }
    : {
      title: 'Notes',
      item: 'Item',
      value: 'Value',
      fields: 'Fields and units',
      io: 'Side',
      in: 'input',
      out: 'output',
      limits: 'Corrected and not modelled',
      verify: 'Verify results',
      storage: 'Where the records live',
      note: 'Note',
    };

  const pointRows = (p: DisclaimerPoint | undefined): unknown[][] => {
    if (!p) return [];
    return [
      [p.titleZh && zh ? p.titleZh : p.titleEn, ''],
      [L.note, zh ? p.zh : p.en],
    ];
  };

  const fieldRows: unknown[][] = detail.inputKeys || detail.outputKeys
    ? [
      [],
      [L.fields, ''],
      [zh ? '字段' : 'Field', L.io],
      ...(detail.inputKeys ?? []).map((k) => [fieldLabel(k, locale), L.in]),
      ...(detail.outputKeys ?? []).map((k) => [fieldLabel(k, locale), L.out]),
    ]
    : [];

  const appVersion = detail.appVersion
    ?? (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');

  return [
    [L.title, ''],
    [L.item, L.value],
    [zh ? '软件' : 'Software', 'Lab Calc'],
    [zh ? '版本' : 'Version', appVersion],
    ...(detail.exported ? [[zh ? '导出时间' : 'Exported', detail.exported]] : []),
    [zh ? '记录条数' : 'Records', count ?? 0],
    ...(detail.timeZone ? [[zh ? '时区' : 'Time zone', detail.timeZone]] : []),
    ...fieldRows,
    [],
    [zh ? '用途限制' : 'Intended use', ''],
    ...pointRows(findPoint('Educational use only')),
    [],
    ...pointRows(findPoint('Not for clinical, diagnostic, or production use')),
    [],
    [L.limits, ''],
    ...pointRows(findPoint('The model is simplified')),
    [],
    [zh ? '不确定度' : 'Uncertainty', ''],
    ...pointRows(findPoint('Results carry an uncertainty')),
    [],
    [L.verify, ''],
    ...pointRows(findPoint('Verify results yourself')),
    [],
    [L.storage, ''],
    ...pointRows(findPoint('Records are stored locally — back them up')),
  ];
}

export interface XlsxPlanOptions {
  view?: XlsxView;
  columns?: { inputs?: string[]; outputs?: string[] };
  now?: Date;
  locale?: ExportLocale;
  appVersion?: string;
  template?: readonly MetaFieldDef[];
}

export interface XlsxPlanResult {
  view: XlsxView;
  rows: unknown[][];
  widths: number[];
  notes: unknown[][];
  noteWidths: number[];
  sheetName: string;
  noteSheetName: string;
  filename: string;
}

export function xlsxPlan(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  options: XlsxPlanOptions = {},
): XlsxPlanResult {
  const {
    view = 'record',
    columns,
    now = new Date(),
    locale = 'zh',
    appVersion,
    template,
  } = options;
  const zh = locale !== 'en';
  const which: XlsxView = XLSX_VIEWS.includes(view) ? view : 'record';
  const { inputKeys: allIn, outputKeys: allOut } = detailColumns(entries);
  const keep = (requested: string[] | undefined, known: string[]): string[] =>
    requested ? requested.filter((k) => known.includes(k)) : known;

  const inputKeys = which === 'data' ? keep(columns?.inputs, allIn) : allIn;
  const outputKeys = which === 'data' ? keep(columns?.outputs, allOut) : allOut;

  const rows = which === 'data'
    ? toXlsxDetailedRows(entries, locale, { inputKeys, outputKeys, template })
    : toXlsxRows(entries, locale, { template });

  const notes = toXlsxNotes(locale, entries?.length ?? 0, {
    exported: formatLocalStamp(now.toISOString(), locale),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
    inputKeys,
    outputKeys,
    appVersion,
  });

  const day = now.toISOString().slice(0, 10);
  const tag: Record<XlsxView, string> = {
    record: zh ? '记录' : 'records',
    data: zh ? '详细' : 'detailed',
  };

  return {
    view: which,
    rows,
    widths: widthsFor(rows),
    notes,
    noteWidths: widthsFor(notes, { min: 10, max: 60 }),
    sheetName: SHEET_NAMES[which][zh ? 'zh' : 'en'],
    noteSheetName: zh ? '说明' : 'Notes',
    filename: `lab-calc-${tag[which]}-${day}.xlsx`,
  };
}

export async function buildHistoryWorkbook(entries: readonly HistoryEntryLike[], options: XlsxPlanOptions) {
  const plan = xlsxPlan(entries, options);
  const bytes = await toXlsxAsync(plan.rows, {
    sheetName: plan.sheetName,
    widths: plan.widths,
    extraSheets: [{ name: plan.noteSheetName, rows: plan.notes, widths: plan.noteWidths }],
    now: options.now,
  });
  return { bytes, filename: plan.filename };
}
