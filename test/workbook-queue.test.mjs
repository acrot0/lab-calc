import { expect, it, vi } from 'vitest';
import { createBackgroundCalculation } from '../src/runtime/browser-calculations.mjs';
import { saveFile } from '../src/runtime/save-file';
import { downloadXlsx } from '../src/ui/export.mjs';

vi.mock('../src/runtime/browser-calculations.mjs', () => ({ createBackgroundCalculation: vi.fn() }));
vi.mock('../src/runtime/save-file', () => ({ saveFile: vi.fn() }));

it('serializes workbooks and saves, reuses one Worker and drains the queue after a rejection', async () => {
  const failed = Promise.withResolvers();
  const saving = Promise.withResolvers();
  const payload = { bytes: new Uint8Array([1]), filename: 'records.xlsx' };
  const dispose = vi.fn();
  const run = vi.fn().mockReturnValueOnce(failed.promise).mockResolvedValue(payload);
  createBackgroundCalculation.mockReturnValue({ run, dispose });
  saveFile.mockReturnValueOnce(saving.promise).mockResolvedValue('download');

  const first = downloadXlsx([{ id: 'first' }]);
  const firstError = expect(first).rejects.toThrow('generation failed');
  const second = downloadXlsx([{ id: 'second' }], { locale: 'en', view: 'data' });
  const third = downloadXlsx([{ id: 'third' }]);

  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  expect(createBackgroundCalculation).toHaveBeenCalledTimes(1);
  failed.reject(new Error('generation failed'));
  await firstError;
  await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[1][0]).toMatchObject({
    entries: [{ id: 'second' }],
    options: { locale: 'en', view: 'data' },
  });
  expect(dispose).toHaveBeenCalledTimes(0);

  saving.resolve('download');
  await expect(Promise.all([second, third])).resolves.toEqual(['download', 'download']);
  expect(run).toHaveBeenCalledTimes(3);
  expect(saveFile).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(1);

  await expect(downloadXlsx([])).resolves.toBe('download');
  expect(createBackgroundCalculation).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(2);
});
