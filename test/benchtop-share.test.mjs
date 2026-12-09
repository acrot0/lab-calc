import { expect, it, vi } from 'vitest';
import { decodePDFRawStream, PDFDocument } from 'pdf-lib';
import { encodePng } from '../scripts/make-icons.mjs';
import { makeSopPdf } from '../src/runtime/pdf-report';
import { recipeShareLink, readRecipeShare } from '../src/runtime/share-recipe';
import { recipeQr } from '../src/runtime/recipe-qr';
import { makeBenchSearch } from '../src/ui/bench-search.mjs';
import { makeTranslator } from '../src/ui/i18n.mjs';
import { zh } from '../src/ui/locales/zh.mjs';

const stock = { kind: 'stockFromSolid', inputs: { formula: 'CuSO4·5H2O', molarity: 0.2, volumeMl: 250 } };
const hash = (payload) => '#share=v1.' + Buffer.from(payload).toString('base64url');

it('round-trips only supported recipe inputs and rejects injected keys and invalid values', () => {
  const url = recipeShareLink({ ...stock, inputs: { ...stock.inputs, operator: 'private', bottleId: 'local' } });
  expect(new URL(url).origin).toBe('https://acrot0.github.io');
  expect(readRecipeShare(new URL(url).hash)).toEqual({ tab: 'weigh', ...stock });
  for (const raw of [
    '{"kind":"stockFromSolid","inputs":{"formula":"NaCl","molarity":1,"volumeMl":100,"__proto__":{"polluted":true}}}',
    '{"kind":"constructor","inputs":{}}',
    '{"kind":"stockFromSolid","inputs":{"formula":"<script>","molarity":1,"volumeMl":100}}',
    '{"kind":"dilution","inputs":{"stockConc":0.1,"targetConc":2,"targetVolumeMl":100}}',
    '{"kind":"stockFromSolid","inputs":{"formula":"NaCl","molarity":1,"volumeMl":1e999}}',
  ]) expect(readRecipeShare(hash(raw))).toBeNull();
  expect(readRecipeShare('#share=v2.' + 'a'.repeat(32))).toBeNull();
  expect(readRecipeShare('#share=v1.' + 'a'.repeat(5000))).toBeNull();
  expect({}.polluted).toBeUndefined();
});

it('finds a Chinese group and stock lot with the same fuzzy index as tabs and common recipes', () => {
  const search = makeBenchSearch({
    tabs: [{ id: 'weigh' }], entries: [{ ...stock, id: 'record', groupId: 'group' }],
    groups: [{ id: 'group', name: '蓝色标准液' }],
    inventory: [{ id: 'bottle', name: '氯化钠', formula: 'NaCl', lot: 'LOT-1278' }],
    recipes: [{ id: 'buffer', name: 'Tris 缓冲液', ingredients: [{ name: 'Tris', formula: 'C4H11NO3' }] }],
  }, makeTranslator(zh));
  expect(search('标准液').map((item) => item.recordId)).toContain('record');
  expect(search('LOT-127').map((item) => item.recordId)).toContain('bottle');
  expect(search('Triss').map((item) => item.recordId)).toContain('buffer');
  expect(search('weigh').map((item) => item.recordId)).toContain('weigh');
});

it('builds a quiet-zone vector QR and an A4 preparation PDF with an integrity subject', async () => {
  const qr = await recipeQr('LC1|129|NaCl');
  expect(qr).toMatchObject({ path: expect.stringContaining('M4 4h1v1h-1z') });
  expect(qr.size).toBeGreaterThanOrEqual(29);
  const context = {
    scale: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(),
    measureText: (text) => ({ width: text.length * 6 }),
  };
  const png = encodePng(1, 1, Buffer.from([255, 255, 255, 255]));
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => context, toDataURL: () => 'data:image/png;base64,' + png.toString('base64') }),
  });
  try {
    const data = await makeSopPdf({ ...stock, outputs: { massG: 12.5, standardUncertaintyG: 0.02 } }, 'zh', {
      title: '实验配液与核验', inputs: '输入', outputs: '结果', checks: '称量核对', hazards: 'GHS', hazardsUnmarked: '未标注',
    });
    expect(Buffer.from(data).subarray(0, 5).toString()).toBe('%PDF-');
    const pdf = await PDFDocument.load(data);
    expect(pdf.getPageCount()).toBe(1);
    const page = pdf.getPages()[0];
    expect(page.getSize()).toEqual({ width: 595.28, height: 841.89 });
    const streams = page.node.Contents().asArray();
    const drawing = streams.map((stream) => Buffer.from(decodePDFRawStream(pdf.context.lookup(stream)).decode()).toString()).join('\n');
    expect(drawing).toMatch(/0 0 0 rg\n[\s\S]*?\nf\nQ/);
    expect(pdf.getTitle()).toBe('实验配液与核验');
    expect(pdf.getSubject()).toMatch(/^ALCOA\+ SHA-256 [0-9a-fA-F]{16}$/);
    expect(context.fillText.mock.calls.some(([line]) => String(line).includes('0.02'))).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
