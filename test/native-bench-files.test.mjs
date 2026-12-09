import { afterEach, expect, it, vi } from 'vitest';
import { openNativeBackup, saveFile, SAVE_VIA_TAURI } from '../src/runtime/save-file';

const plugin = vi.hoisted(() => ({
  save: vi.fn(), open: vi.fn(), writeFile: vi.fn(), readTextFile: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: plugin.save, open: plugin.open }));
vi.mock('@tauri-apps/plugin-fs', () => ({ readTextFile: plugin.readTextFile, writeFile: plugin.writeFile }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('writes only to the path approved in the native save dialog and does nothing when cancelled', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  plugin.save.mockResolvedValueOnce(null).mockResolvedValueOnce('C:\\Lab\\copy.labcalc');
  expect(await saveFile('book', 'book.labcalc')).toBe('cancelled');
  expect(plugin.writeFile).not.toHaveBeenCalled();
  expect(await saveFile('book', 'book.labcalc')).toBe(SAVE_VIA_TAURI);
  expect(plugin.writeFile).toHaveBeenCalledExactlyOnceWith('C:\\Lab\\copy.labcalc', new TextEncoder().encode('book'));
});

it('reads a native backup only after the user approves its file', async () => {
  plugin.open.mockResolvedValueOnce(null).mockResolvedValueOnce('C:\\Lab\\book.labcalc');
  await expect(openNativeBackup()).resolves.toBeNull();
  expect(plugin.readTextFile).not.toHaveBeenCalled();
  const approved = await openNativeBackup();
  plugin.readTextFile.mockResolvedValue('{"ok":1}');
  expect(approved.name).toBe('book.labcalc');
  await expect(approved.text()).resolves.toBe('{"ok":1}');
  expect(plugin.readTextFile).toHaveBeenCalledExactlyOnceWith('C:\\Lab\\book.labcalc');
});
