import { titrationProbe } from '../../src/core/equilibrium';
import { it, expect } from 'vitest';
import fc from 'fast-check';
import { solveTrace, integrateTrace } from '../../src/core/plot-backsolve';

it('recovers a target on either direction of a sampled monotone curve', { timeout: 30_000 }, () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 100 }), fc.boolean(), fc.integer({min: 0,max: 10000}), (k, inverse, v) => {
    const trace = Array.from({length:101}, (_,x) => ({x, y:(inverse ? -1 : 1)*k*x*x}));
    const target = (inverse ? -1 : 1)*k*v;
    const point = solveTrace(trace,target,'y');
    expect(Math.abs(solveTrace(trace,point.x).y-target)).toBeLessThan(1e-6);
  }), { numRuns: 500 });
});
it('clips trapezoids, integrates positive data monotonically, and preserves orientation', { timeout: 30_000 }, () => {
  fc.assert(fc.property(fc.integer({min:0,max:99}),fc.integer({min:0,max:99}), (a,b) => {
    const trace = [{x:0,y:0},{x:50,y:100},{x:100,y:200}];
    expect(integrateTrace(trace,a,b)).toBeCloseTo(b*b-a*a, 8);
    expect(integrateTrace(trace,a,a)).toBe(0);
    expect(integrateTrace(trace,0,a+0.5)).toBeGreaterThanOrEqual(integrateTrace(trace,0,a));
  }), { numRuns: 500 });
});

it('inverts charge balance for weak-acid titration without interpolation error', { timeout:30_000 },()=>{
  fc.assert(fc.property(fc.integer({min:1,max:120}),fc.integer({min:10,max:100}),fc.integer({min:1,max:3500}),
    (v,k,x)=>{
      const spec = {pKa:k/10,volumeMl:v,conc:0.1,titrantConc:0.1};
      const direct=titrationProbe(spec,v*x/2000,'x');
      const inverse=titrationProbe(spec,direct.y,'y');
      expect(Math.abs(titrationProbe(spec,inverse.x,'x').y-direct.y)).toBeLessThan(1e-6);
    }),{numRuns:400});
});
