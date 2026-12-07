/// <reference lib="webworker" />
/**
 * Lab Calc v3 dedicated compute & streaming export Web Worker.
 * Wires all 7 Latest-Wins Transferable channels onto the pure TS scientific core.
 */
import { attachCalcWorkerServer, type CalcHandlerMap } from './calc-protocol';
import { titrationCurve, speciationSweep, speciate } from '../core/equilibrium';
import { fitFourPL, fitFivePL } from '../core/spectro-calib';
import { fitEnzymeInhibition, fitMichaelisMenten } from '../core/kinetics';
import { monteCarloUncertainty } from '../core/uncertainty';
import { parseFormula } from '../core/formula';
import { monoisotopicMass, adductMasses, isotopeDistribution } from '../core/elements';
import { toXlsxAsync } from '../export/xlsx-stream';

export const calcHandlers: CalcHandlerMap = {
  titration(payload) {
    const rows = titrationCurve(payload as unknown as Parameters<typeof titrationCurve>[0]);
    const volumes = new Float64Array(rows.length);
    const pH = new Float64Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      volumes[i] = rows[i]!.volumeMl;
      pH[i] = rows[i]!.ph;
    }
    return { rows, volumes, pH };
  },
  equilibrium(payload) {
    const p = payload as unknown as { spec?: Parameters<typeof speciate>[0]; pHValues?: number[] } & Parameters<typeof speciate>[0];
    if (p.spec && Array.isArray(p.pHValues)) {
      const sweep = speciationSweep(p.spec, p.pHValues);
      const pHGrid = Float64Array.from(p.pHValues);
      return { sweep, pHGrid };
    }
    const result = speciate(p);
    return { result };
  },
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
  async xlsxExport(payload) {
    const opts = (payload.options ?? {}) as Parameters<typeof toXlsxAsync>[1] & { filename?: string };
    const bytes = await toXlsxAsync(payload.rows, opts);
    return { bytes, filename: opts?.filename };
  },
};

if (typeof self !== 'undefined' && typeof (self as unknown as DedicatedWorkerGlobalScope).postMessage === 'function') {
  attachCalcWorkerServer(calcHandlers);
}
