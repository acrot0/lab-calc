/**
 * Thin forwarding facade delegating to `src/runtime/save-file.ts`.
 */
export {
  saveFile,
  saveFilePositional,
  sanitizeFilename,
  SAVE_FAILED,
  SAVE_VIA_DOWNLOAD,
  SAVE_VIA_SHARE,
  SAVE_VIA_TAURI,
  CHUNKED_THRESHOLD_BYTES,
  CHUNK_SIZE_BYTES,
} from '../runtime/save-file';
