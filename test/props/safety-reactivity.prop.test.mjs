import { expect, it } from 'vitest';
import fc from 'fast-check';
import { assessMixtureSafety,physicalGuards } from '../../src/core/safety-reactivity';
import { evaluatePad } from '../../src/core/chempad';

const pairs=[['NaClO','HCl'],['NaCN','H2SO4'],['HNO3','EtOH'],['NaN3','Cu'],['CHCl3','NaOH']];
it('detects the entire golden set in either direction', ()=>{
  for(const pair of pairs){
    const warnings=assessMixtureSafety(pair);
    expect(warnings.some(w=>w.severity==='danger')).toBe(true);
    expect(warnings).toEqual(assessMixtureSafety([...pair].reverse()));
  }
});
it('pair screens are symmetric across known and unknown identities',{timeout:30_000},()=>{
  const name=fc.oneof(fc.constantFrom(...pairs.flat(),'H2O','KCl','NH4Cl','Na','Na2S','NaNO2','CuSO4·5H2O'),fc.string());
  fc.assert(fc.property(name,name,(a,b)=>{expect(assessMixtureSafety([a,b])).toEqual(assessMixtureSafety([b,a]));}),{numRuns:500});
});
it('screens solubility separately from small-mass advice',()=>{
  expect(physicalGuards('NaCl',40900,100).near).toBe(true);
  expect(physicalGuards('KCl',18640,100).near).toBe(false);
  const stock=physicalGuards('NaCl',1,10);
  expect(stock.small).toBe(true);
  const rows=evaluatePad(stock.source);
  expect(rows[2].result.value).toBeGreaterThanOrEqual(5);
  expect(rows[3].result.value).toBeCloseTo(1);
});
