/// <reference lib="webworker" />
/**
 * Lab Calc v3 dedicated compute & streaming export Web Worker.
 * Wires all 7 Latest-Wins Transferable channels onto the pure TS scientific core.
 */
import { attachCalcWorkerServer, type CalcHandlerMap } from './calc-protocol';
import { computeEquilibrium, computeTitration } from './curve-jobs';
import { fitFourPL, fitFivePL } from '../core/spectro-calib';
import { fitEnzymeInhibition, fitMichaelisMenten } from '../core/kinetics';
import { monteCarloUncertainty } from '../core/uncertainty';
import { parseFormula } from '../core/formula';
import { monoisotopicMass, adductMasses, isotopeDistribution } from '../core/elements';
import { buildHistoryWorkbook } from '../export/xlsx-stream';

export const calcHandlers: CalcHandlerMap = {
  titration: computeTitration,
  equilibrium: computeEquilibrium,
  curveFit(payload) {
    const pts: Array<{ x: number; y: number }> = [];
    const n = Math.min(payload.x.length, payload.y.length);
    for (let i = 0; i < n; i++) {
      pts.push({ x: payload.x[i]!, y: payload.y[i]! });
    }
    const opts = (payload.options ?? {}) as { robust?: boolean };
    const fit = payload.model === '5pl' ? fitFivePL(pts, opts) : fitFourPL(pts, opts);
    return { fit };
  },
  kinetics(payload) {
    const p = payload as { mode?: string; data?: unknown };
    if (p.mode === 'mm') {
      const fit = fitMichaelisMenten(p.data as Parameters<typeof fitMichaelisMenten>[0]);
      return { fit };
    }
    const fit = fitEnzymeInhibition(p.data as Parameters<typeof fitEnzymeInhibition>[0]);
    return { fit };
  },
  monteCarlo(payload) {
    const p = payload as unknown as Parameters<typeof monteCarloUncertainty>[0];
    const result = monteCarloUncertainty(p);
    return {
      result,
      mean: result.mean,
      sd: result.unc,
    };
  },
  hrms(payload) {
    const p = payload as { formula?: string; threshold?: number; resolution?: number; maxPeaks?: number };
    const parsed = parseFormula(p.formula ?? 'C6H12O6');
    const counts: Record<string, number> = {};
    for (const item of parsed) counts[item.element] = (counts[item.element] ?? 0) + item.count;
    const mono = monoisotopicMass(counts);
    const adducts = adductMasses(counts);
    const dist = isotopeDistribution(counts, {
      threshold: p.threshold,
      resolution: p.resolution,
      maxPeaks: p.maxPeaks,
    });
    const masses = Float64Array.from(dist.peaks.map((pk) => pk.mass));
    return { mono, adducts, dist, masses };
  },
  xlsxExport: ({ entries, options }) => buildHistoryWorkbook(entries, options),
};

if (typeof self !== 'undefined' && typeof (self as unknown as DedicatedWorkerGlobalScope).postMessage === 'function') {
  attachCalcWorkerServer(calcHandlers);
}
