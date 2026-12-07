/**
 * Thin forwarding facade delegating to `src/export/xlsx-stream.ts`.
 */
export {
  crc32,
  zipStored as zip,
  zipAsync,
  streamZipEntries,
  concatBytes as concat,
  escapeXml,
  columnName,
  sanitizeSheetName,
  sheetXml,
  workbookParts,
  toXlsx,
  toXlsxAsync,
  toXlsxStream,
} from '../export/xlsx-stream';
