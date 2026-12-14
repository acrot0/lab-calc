import fc from 'fast-check';
import { expect, it } from 'vitest';
import { compileIntent } from '../../src/core/intent-compiler';
import { evaluatePad } from '../../src/core/chempad';
import { molarMass } from '../../src/core/formula';

it('compiles deterministic mixtures with stock conservation', {timeout:30_000}, ()=>{
  fc.assert(fc.property(fc.integer({min:1,max:1000}),fc.integer({min:1,max:100}), (vol,c)=>{
    const query=vol+' mL: '+c+' mM NaCl + 500 mM -> '+c+' mM Tris';
    const intent=compileIntent(query);
    expect(intent.kind).toBe('mix');
    expect(intent).toEqual(compileIntent(query));
    const [,solid,liquid,water]=evaluatePad(intent.source);
    expect(solid.result.value).toBeCloseTo(molarMass('NaCl')*c*vol/1e6,8);
    expect(liquid.result.value).toBeCloseTo(c*vol/500,8);
    expect(liquid.result.value+water.result.value).toBeCloseTo(vol,8);
  }),{numRuns:320});
});
it('balances arbitrary alkane combustion and survives Unicode noise',{timeout:30_000},()=>{
  fc.assert(fc.property(fc.integer({min:1,max:100}),fc.string({unit:'grapheme'}), (n,text)=>{
    expect(()=>compileIntent(text)).not.toThrow();
    const query='C'+n+'H'+(2*n+2)+' + O2 -> CO2 + H2O';
    const {equation}=compileIntent(query);
    const sum=rows=>rows.reduce((acc,row)=>acc+row.coefficient*molarMass(row.formula),0);
    expect(sum(equation.reactants)).toBeCloseTo(sum(equation.products),7);
    for(const row of equation.balanced) expect(row.left).toEqual(row.right);
  }),{numRuns:300});
});
it('recognises bilingual commands, physical conversions, limiting reagents and stock',()=>{
  expect(compileIntent('> 计时 5分钟').seconds).toBe(300);
  expect(compileIntent('25 uM of 42 kDa in 200 uL to ug').answer).toBe('210 ug');
  expect(compileIntent('pH 7.4 to [H+]').answer).toContain('3.981');
  expect(compileIntent('1500 rpm 8.5 cm to rcf').answer).toContain('213');
  expect(compileIntent('2 H2 + O2 -> 2 H2O | 5 g H2, 32 g O2').answer).toContain('限量 O2');
  expect(compileIntent('500 mL: 50 mM Tris + 150 mM NaCl + 1 mM EDTA').kind).toBe('mix');
  expect(compileIntent('配制250毫升: 20 mM 氯化钠 + 0.1% SDS').kind).toBe('mix');
  expect(compileIntent('100 mL: 20 mM NaCl', [{formula:'NaCl',stockConc:0.2}]).answer).toContain('10 mL');
  expect(compileIntent('100 mL: 10x PBS + 5% v/v EtOH').answer).toContain('85 mL');
});
