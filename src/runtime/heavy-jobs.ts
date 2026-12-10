import { fitFourPL, fitFivePL } from '../core/spectro-calib';
import { fitEnzymeInhibition, fitMichaelisMenten } from '../core/kinetics';
import { monteCarloUncertainty, type MonteCarloOptions } from '../core/uncertainty';
import { molarMass, parseFormula } from '../core/formula';
import { monoisotopicMass, adductMasses, isotopeDistribution } from '../core/elements';
import type { CalcPayload } from './calc-protocol';

export function computeCurveFit({ x, y, model, options }: CalcPayload<'curveFit'>) {
  const points = Array.from({ length: Math.min(x.length, y.length) }, (_, i) => ({ x: x[i]!, y: y[i]! }));
  return { fit: model === '5pl' ? fitFivePL(points, options) : fitFourPL(points, options) };
}

export function computeKinetics({ mode, data, enzymeConcM }: CalcPayload<'kinetics'>) {
  if (mode === 'mm') {
    const pts = data as Parameters<typeof fitMichaelisMenten>[0];
    return { mode, pts, fit: fitMichaelisMenten(pts, { enzymeConcM: enzymeConcM as number | null }) };
  }
  return { mode, fit: fitEnzymeInhibition(data as Parameters<typeof fitEnzymeInhibition>[0]) };
}

export function computeMonteCarlo(payload: CalcPayload<'monteCarlo'>) {
  const { operation, powers, factor, ...options } = payload as unknown as Omit<MonteCarloOptions, 'evaluate'> & {
    operation: 'sum' | 'product' | 'concentration';
    powers?: number[];
    factor?: number;
  };
  const result = monteCarloUncertainty({
    ...options,
    evaluate(sample) {
      if (operation === 'concentration') return sample[0]! / (sample[1]! * sample[2]!);
      if (operation === 'product') return sample.reduce((acc, x, i) => acc * x ** (powers?.[i] ?? 1), factor ?? 1);
      return sample.reduce((acc, x) => acc + x, 0);
    },
  });
  return { result, mean: result.mean, sd: result.unc };
}

export function computeHrms(payload: CalcPayload<'hrms'>) {
  const { formula = 'C6H12O6', resolution, maxPeaks, threshold } = payload as {
    formula?: string; resolution?: number; maxPeaks?: number; threshold?: number;
  };
  const counts: Record<string, number> = {};
  for (const { element, count } of parseFormula(formula)) counts[element] = (counts[element] ?? 0) + count;
  const mono = monoisotopicMass(counts);
  const adducts = adductMasses(counts);
  const dist = isotopeDistribution(counts, { resolution, maxPeaks, threshold });
  return { formula, mono, adducts, dist, avgMw: molarMass(formula), masses: Float64Array.from(dist.peaks, (peak) => peak.mass) };
}
