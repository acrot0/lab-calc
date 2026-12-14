import { it, expect } from 'vitest';
import fc from 'fast-check';
import { isotopeSim, gaussianEnvelope } from '../../src/core/isotope-sim';

it('CHNO neutral envelopes conserve probability with non-negative resolved intensities', { timeout: 30_000 }, () => {
  fc.assert(fc.property(fc.integer({min:1,max:30}),fc.integer({min:1,max:18}),fc.integer({min:5000,max:100000}),
    (c,n,r) => {
      const data = isotopeSim('C'+c+'H'+(2*c+2)+'N'+n+'O2');
      expect(data.coverage).toBeCloseTo(1,6);
      expect(Math.abs(data.peaks.reduce((s,p)=>s+p.probability,0)-1)).toBeLessThan(1e-6);
      expect(data.monoisotopic).toBeLessThanOrEqual(data.average);
      const env = gaussianEnvelope(data.peaks,r);
      expect(env.every(p=>Number.isFinite(p.y) && p.y >= 0)).toBe(true);
      expect(Math.max(...env.map(p=>p.y))).toBeCloseTo(100,8);
    }), { numRuns: 350 });
});

it('uses the principal isotope even above the average and corrects ion masses', () => {
  const fe = isotopeSim('Fe');
  expect(fe.monoisotopic).toBeGreaterThan(fe.average);
  expect(isotopeSim('C6H12O6','[M+H]+').mz).toBeCloseTo(181.070665,5);
  expect(isotopeSim('C6H12O6','[M-H]-').mz).toBeCloseTo(179.056112,5);
  expect(isotopeSim('C6H12O6','[M+Na]+').mz).toBeCloseTo(203.052608,5);
  expect(() => isotopeSim('Tc')).toThrow();
});
