import { STABLE_ISOTOPES, adductMasses, isotopeDistribution } from './elements';
import { parseFormula, percentComposition } from './formula';

type Adduct = '[M]' | '[M+H]+' | '[M+Na]+' | '[M-H]-';

/** Neutral species and singly charged ions. Preserve raw coverage before normalization. */
export function isotopeSim(formula: string, adduct: Adduct = '[M]') {
  const atoms = parseFormula(formula);
  if (atoms.charge) throw new RangeError('neutral');
  const counts: Record<string, number> = {};
  for (const { element, count } of atoms) {
    if (!Object.hasOwn(STABLE_ISOTOPES, element)) throw new RangeError('missing');
    if (!Number.isSafeInteger(count) || count < 1 || count > 10000) throw new RangeError('size');
    counts[element] = count;
  }
  if (adduct === '[M-H]-' && !counts.H) throw new RangeError('deprotonation');
  const result = isotopeDistribution(counts, { resolution: 1e-8, threshold: 1e-9, maxPeaks: 2048 });
  const shift = adduct === '[M]' ? 0 : adductMasses(counts)[adduct] - result.monoisotopic;
  const coverage = result.peaks.reduce((sum, p) => sum + p.probability, 0);
  if (!(coverage > 0)) throw new RangeError('size');
  const peaks = result.peaks.map(p => ({
    mass: p.mass + shift, probability: p.probability / coverage, intensity: p.intensity,
  }));
  return { peaks, coverage, monoisotopic: result.monoisotopic, average: result.averageMass,
    mz: result.monoisotopic + shift, composition: percentComposition({ formula }) };
}

/** Sample each peak at its own FWHM scale, avoiding aliasing for large m/z spans. */
export function gaussianEnvelope(peaks: readonly { mass: number; intensity: number }[], resolution: number) {
  if (!(resolution >= 5000 && resolution <= 100000)) throw new RangeError('resolution');
  const visible = peaks.filter(p => p.intensity >= 0.01).sort((a,b) => b.intensity-a.intensity).slice(0, 128);
  const positions = new Set<number>();
  const lines = visible.map(p => {
    const sigma = p.mass / (resolution * Math.sqrt(8 * Math.log(2)));
    for (let i = -16; i <= 16; i++) positions.add(p.mass + i * sigma / 4);
    return { ...p, sigma };
  });
  const samples = [...positions].sort((a,b) => a-b).map(x => {
    let y = 0;
    for (const {mass,sigma,intensity} of lines) {
      const deviation = (x - mass) / sigma;
      if (Math.abs(deviation) <= 5) y += intensity * Math.exp(-0.5 * deviation * deviation);
    }
    return { x, y };
  });
  const highest = samples.reduce((max,p)=>Math.max(max,p.y),0);
  return samples.map(({x,y}) => ({x, y: 100 * y / highest}));
}
