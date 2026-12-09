/**
 * Unified cross-platform file saver (Web Blob, Tauri Desktop, Capacitor Android).
 *
 * Key hardening over v2 `src/ui/save-file.mjs`:
 * - Strict typed object API `saveFile({ content, filename, mime })` plus a guarded
 *   legacy positional compatibility overload `saveFile(content, filename, mime?)`
 *   that rejects swapped `(filename, content)` calls and unsafe path segments.
 * - Capacitor Android exports > 1 MiB stream into `Directory.Cache` in 256 KiB
 *   chunks via `Filesystem.writeFile` + `Filesystem.appendFile` to eliminate
 *   WebView whole-file Base64 OOM crashes.
 * - Never throws: every error path resolves to `SAVE_FAILED`.
 */

export const SAVE_VIA_DOWNLOAD = 'download' as const;
export const SAVE_VIA_TAURI = 'tauri' as const;
export const SAVE_VIA_SHARE = 'share' as const;
export const SAVE_FAILED = 'failed' as const;

export type SaveOutcome =
  | typeof SAVE_VIA_DOWNLOAD
  | typeof SAVE_VIA_TAURI
  | typeof SAVE_VIA_SHARE
  | 'cancelled'
  | typeof SAVE_FAILED;

export type SaveContent = Blob | Uint8Array | ArrayBufferView | ArrayBuffer | string;

export interface SaveFileRequest {
  content: SaveContent;
  filename: string;
  mime?: string;
}

export const CHUNKED_THRESHOLD_BYTES = 1024 * 1024; // 1 MiB
export const CHUNK_SIZE_BYTES = 256 * 1024; // 256 KiB

interface CapacitorLike {
  isNativePlatform?: () => boolean;
}

interface TauriSaverGlobal {
  __TAURI_INTERNALS__?: unknown;
  __TAURI__?: unknown;
  __LAB_CALC_TAURI_SAVE__?: (req: {
    bytes: Uint8Array;
    filename: string;
    mime: string;
  }) => Promise<boolean>;
}

function isCapacitorNative(capacitor?: CapacitorLike): boolean {
  const cap = capacitor ?? (globalThis as unknown as { Capacitor?: CapacitorLike }).Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

export function isTauriRuntime(): boolean {
  const g = globalThis as unknown as TauriSaverGlobal;
  return Boolean(g.__TAURI_INTERNALS__ || g.__TAURI__);
}

export async function openNativeBackup(): Promise<{ name: string; text(): Promise<string> } | null> {
  const [{ open }, { readTextFile, stat }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs'),
  ]);
  const file = await open({ multiple: false, filters: [{ name: 'Lab Calc', extensions: ['labcalc', 'json'] }] });
  if (!file) return null;
  const details = await stat(file);
  if (!details.isFile || details.size > 16 * 1024 * 1024) throw new Error('Invalid Lab Calc backup size');
  return { name: file.split(/[\\/]/).at(-1) ?? '', text: () => readTextFile(file) };
}

const FILENAME_EXT_RE = /^[^\\/\r\n\0]{1,255}\.[A-Za-z0-9]{1,10}$/;

function isValidFilename(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 255) return false;
  if (/[\r\n\0]/.test(trimmed)) return false;
  return true;
}

/**
 * Strip path traversal segments (`../`, leading slashes, colons) so native
 * cache writes always stay strictly inside the app's cache root.
 */
export function sanitizeFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() ?? '';
  const cleaned = base
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .replace(/^\.+/, '');
  return cleaned || 'lab-calc-export.bin';
}

function normalizeToRequest(
  first: SaveFileRequest | SaveContent,
  second?: string,
  third?: string,
): SaveFileRequest | null {
  if (
    first !== null
    && typeof first === 'object'
    && 'content' in first
    && 'filename' in first
    && !(first instanceof Blob)
    && !(first instanceof ArrayBuffer)
    && !ArrayBuffer.isView(first)
  ) {
    const req = first as SaveFileRequest;
    if (!isValidFilename(req.filename)) return null;
    return {
      content: req.content,
      filename: sanitizeFilename(req.filename),
      mime: req.mime ?? 'application/octet-stream',
    };
  }

  // Legacy positional signature: (content, filename, mime?)
  if (!isValidFilename(second)) return null;

  // Guard against accidental swapped positional arguments: saveFile('out.csv', bigText)
  if (
    typeof first === 'string'
    && FILENAME_EXT_RE.test(first.trim())
    && !FILENAME_EXT_RE.test(second.trim())
    && (second.length > 64 || second.includes(',') || second.includes('{'))
  ) {
    return null;
  }

  return {
    content: first as SaveContent,
    filename: sanitizeFilename(second),
    mime: third ?? 'application/octet-stream',
  };
}

function toBlob(content: SaveContent, mime: string): Blob {
  if (content instanceof Blob) return content;
  if (content instanceof ArrayBuffer) return new Blob([content], { type: mime });
  if (ArrayBuffer.isView(content)) {
    const copy = new Uint8Array(content.byteLength);
    copy.set(new Uint8Array(content.buffer, content.byteOffset, content.byteLength));
    return new Blob([copy], { type: mime });
  }
  return new Blob([content], { type: mime });
}

async function toUint8Array(content: SaveContent): Promise<Uint8Array> {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  if (ArrayBuffer.isView(content)) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  }
  if (typeof content === 'string') {
    return new TextEncoder().encode(content);
  }
  if (typeof content.arrayBuffer === 'function') {
    return new Uint8Array(await content.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read Blob'));
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(content);
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const SLICE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += SLICE) {
    const sub = bytes.subarray(i, Math.min(i + SLICE, bytes.length));
    let chunk = '';
    for (let j = 0; j < sub.length; j += 1) {
      chunk += String.fromCharCode(sub[j]!);
    }
    binary += chunk;
  }
  return btoa(binary);
}

/**
 * Capacitor Android native route:
 * - <= 1 MiB: single `Filesystem.writeFile`
 * - > 1 MiB: 256 KiB chunked `writeFile` + sequential `appendFile`
 *   to avoid WebView Base64 OOM crashes.
 */
async function shareOutCapacitor(filename: string, content: SaveContent): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);

  const bytes = await toUint8Array(content);
  let uri: string;

  if (bytes.byteLength <= CHUNKED_THRESHOLD_BYTES) {
    const res = await Filesystem.writeFile({
      path: filename,
      data: bytesToBase64(bytes),
      directory: Directory.Cache,
      recursive: true,
    });
    uri = res.uri;
  } else {
    const firstChunk = bytes.subarray(0, CHUNK_SIZE_BYTES);
    const firstRes = await Filesystem.writeFile({
      path: filename,
      data: bytesToBase64(firstChunk),
      directory: Directory.Cache,
      recursive: true,
    });
    uri = firstRes.uri;

    for (let offset = CHUNK_SIZE_BYTES; offset < bytes.byteLength; offset += CHUNK_SIZE_BYTES) {
      const slice = bytes.subarray(offset, Math.min(offset + CHUNK_SIZE_BYTES, bytes.byteLength));
      await Filesystem.appendFile({
        path: filename,
        data: bytesToBase64(slice),
        directory: Directory.Cache,
      });
    }
  }

  await Share.share({ title: filename, url: uri });
}

function downloadInBrowser(blob: Blob, filename: string): void {
  const win = globalThis;
  const url = win.URL.createObjectURL(blob);
  const a = win.document.createElement('a');
  a.href = url;
  a.download = filename;
  win.document.body.appendChild(a);
  a.click();
  a.remove();
  win.setTimeout(() => {
    try {
      win.URL?.revokeObjectURL?.(url);
    } catch {
      // ignore cleanup failure
    }
  }, 0);
}

/**
 * Save a file across Web, Tauri Desktop, and Capacitor Android.
 *
 * Preferred typed signature: `saveFile({ content, filename, mime })`
 * Legacy positional signature: `saveFile(content, filename, mime?)`
 */
export async function saveFile(request: SaveFileRequest): Promise<SaveOutcome>;
export async function saveFile(
  content: SaveContent,
  filename: string,
  mime?: string,
): Promise<SaveOutcome>;
export async function saveFile(
  first: SaveFileRequest | SaveContent,
  second?: string,
  third?: string,
): Promise<SaveOutcome> {
  const req = normalizeToRequest(first, second, third);
  if (!req) return SAVE_FAILED;

  const mime = req.mime ?? 'application/octet-stream';

  let nativeCapacitor = false;
  try {
    nativeCapacitor = isCapacitorNative();
  } catch {
    nativeCapacitor = false;
  }

  if (nativeCapacitor) {
    try {
      await shareOutCapacitor(req.filename, req.content);
      return SAVE_VIA_SHARE;
    } catch {
      return SAVE_FAILED;
    }
  }

  if (isTauriRuntime()) {
    const customHook = (globalThis as unknown as TauriSaverGlobal).__LAB_CALC_TAURI_SAVE__;
    if (typeof customHook === 'function') {
      try {
        const bytes = await toUint8Array(req.content);
        const ok = await customHook({ bytes, filename: req.filename, mime });
        return ok ? SAVE_VIA_TAURI : SAVE_FAILED;
      } catch {
        return SAVE_FAILED;
      }
    }
    try {
      const [{ save }, { writeFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs'),
      ]);
      const extension = req.filename.split('.').at(-1);
      const file = await save({
        defaultPath: req.filename,
        filters: extension && /^[a-z0-9]{1,10}$/i.test(extension)
          ? [{ name: 'Lab Calc', extensions: [extension] }] : undefined,
      });
      if (!file) return 'cancelled';
      await writeFile(file, await toUint8Array(req.content));
      return SAVE_VIA_TAURI;
    } catch {
      return SAVE_FAILED;
    }
  }

  try {
    if (typeof document === 'undefined') return SAVE_FAILED;
    downloadInBrowser(toBlob(req.content, mime), req.filename);
    return SAVE_VIA_DOWNLOAD;
  } catch {
    return SAVE_FAILED;
  }
}
