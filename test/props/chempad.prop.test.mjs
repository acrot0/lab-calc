import fc from 'fast-check';
import { it, expect, vi } from 'vitest';
import { evaluatePad } from '../../src/core/chempad';
import { molarMass } from '../../src/core/formula';
import { saveNotebook, loadNotebook } from '../../src/ui/chempad-files.mjs';
import { verifyLabPack } from '../../src/core/labpack';
import { saveFile } from '../../src/runtime/save-file';

vi.mock('../../src/runtime/save-file',()=>({saveFile:vi.fn(async()=>'download'),SAVE_FAILED:'failed'}));

it('keeps dimensions and resolves forward dependencies deterministically', {timeout:30_000}, ()=>{
  fc.assert(fc.property(fc.integer({min:1,max:500}),fc.integer({min:1,max:2000}), (n,c)=>{
    const source='weigh(NaCl, '+c+' mM, vol) to mg\nvol = n * 25 mL\nn = '+n+' * 1.1\ndilute(2 M -> '+c+' mM, vol) in uL';
    const result=evaluatePad(source);
    expect(result).toEqual(evaluatePad(source));
    expect(result[0].result?.value).toBeCloseTo(molarMass('NaCl')*n*1.1*25*c/1000,7);
    expect(result[3].result?.value).toBeCloseTo(n*1.1*25*c/2,6);
    expect(result[3].result?.unit).toBe('uL');
  }),{numRuns:350});
});

it('reports cycles and mismatches locally for arbitrary text', {timeout:30_000}, ()=>{
  fc.assert(fc.property(fc.string({unit:'grapheme'}),s=>{
    expect(()=>evaluatePad(s)).not.toThrow();
    const rows=evaluatePad('one=two+1\ntwo=one*2\n5 g + 2 mM\n500 uL to mL\n#'+s);
    expect(rows[0].error).toBe('cycle');
    expect(rows[1].error).toBe('cycle');
    expect(rows[2].error).toBe('incompatibleUnits');
    expect(rows[3].result?.value).toBeCloseTo(0.5,10);
  }),{numRuns:300});
});
it('resolves hydrate and temperature functions',()=>{
  const rows=evaluatePad('MW(CuSO4·5H2O)\npKa(Tris, 4 C)\nMW(NaCl) * 1 mmol to mg');
  expect(rows[0].result?.value).toBeCloseTo(molarMass('CuSO4·5H2O'));
  expect(rows[1].result?.value).toBeGreaterThan(8.06);
  expect(rows[2].result?.value).toBeCloseTo(molarMass('NaCl'));
});
it('round-trips worksheets, verifies executable workflows and rejects changed content',async()=>{
  for(const source of ['# NaCl\nvol = 500 mL\nweigh(NaCl, 0.1 M, vol)', 'MW(KCl)']){
    await saveNotebook('pack',source,evaluatePad(source),'ChemPad',()=>null);
    const archive=JSON.parse(saveFile.mock.calls.at(-1)[0].content);
    if(source.includes('weigh')) expect((await verifyLabPack(archive)).valid).toBe(true);
    const file={size:2048,text:async()=>JSON.stringify(archive)};
    expect(await loadNotebook(file)).toBe(source);
    archive.payload.createdAt='2020-01-01T00:00:00.000Z';
    await expect(loadNotebook(file)).rejects.toThrow();
  }
});
