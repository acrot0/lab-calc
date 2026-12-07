/**
 * Measurement uncertainty propagation (GUM linear quadrature + PSD-validated
 * correlations), Welch-Satterthwaite effective DOF, IUPAC atomic weight
 * uncertainties, laboratory instrument budgets, and JCGM 101 Monte Carlo
 * uncertainty propagation (shortest coverage interval + 32-bin histogram).
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { clamp, kahanSum } from './branded';
import { fail, requireFinite, requireInteger, requireNonNegative, requirePositive } from './errors';
import { molarMassBreakdown } from './formula';
import { choleskyDecompose, sampleCorrelatedNormals, xoshiro128ss, type PRNG } from './linalg-opt';
import { tQuantile } from './stats-dist';

/* ==========================================================================
   IUPAC 2021 Atomic Weight Uncertainties & GUM Primitives
   ========================================================================== */

export const ATOMIC_WEIGHT_UNCERTAINTY: Readonly<Record<string, number>> = {
  H: 0.0002, He: 0.000002, Li: 0.06, Be: 0, B: 0.02, C: 0.002, N: 0.001, O: 0.001, F: 0,
  Ne: 0.0006, Na: 0, Mg: 0.002, Al: 0, Si: 0.001, P: 0, S: 0.02, Cl: 0.01, Ar: 0.001,
  K: 0.0001, Ca: 0.004, Sc: 0, Ti: 0.0001, V: 0.0001, Cr: 0.0001, Mn: 0, Fe: 0.0001, Co: 0,
  Ni: 0.0001, Cu: 0.0001, Zn: 0.0001, Ga: 0.0001, Ge: 0.0001, As: 0.0001, Se: 0.0002,
  Br: 0.0001, Kr: 0.0001, Rb: 0.0001, Sr: 0.0001, Y: 0.0001, Zr: 0.0001, Nb: 0.0001,
  Mo: 0.0001, Ru: 0.0001, Rh: 0, Pd: 0.0001, Ag: 0.0001, Cd: 0.0001, In: 0.0001, Sn: 0.0001,
  Sb: 0.0001, Te: 0.0001, I: 0.0001, Xe: 0.0001, Cs: 0.0001, Ba: 0.0001, La: 0.0001,
  Ce: 0.0001, Pr: 0.0001, Nd: 0.0001, Sm: 0.0001, Eu: 0.0001, Gd: 0.0001, Tb: 0, Dy: 0.0001,
  Ho: 0, Er: 0.0001, Tm: 0, Yb: 0.0001, Lu: 0.0001, Hf: 0.0001, Ta: 0.0001, W: 0.0001,
  Re: 0.0001, Os: 0.0001, Ir: 0.0001, Pt: 0.0001, Au: 0.0001, Hg: 0.0001, Tl: 0.0001,
  Pb: 0.0001, Bi: 0.0001, Th: 0.0001, U: 0.0001,
};

const UNLISTED_ATOMIC_UNCERTAINTY = 0;

export interface Quantity { readonly value: number; readonly unc: number; }
export interface SumTerm { readonly value: number; readonly unc?: number; readonly factor?: number; readonly group?: string | number | null; }
export interface ProductTerm { readonly value: number; readonly unc?: number; readonly power?: number; readonly group?: string | number | null; }
export interface CorrelationOptions { readonly correlated?: boolean; readonly correlation?: ReadonlyArray<ReadonlyArray<number>> | null; }

export function quantity(value: number, unc = 0): Quantity {
  requireFinite(value, 'value');
  requireNonNegative(unc, 'uncertainty');
  return { value, unc };
}

export function relativeUncertainty({ value, unc }: Quantity): number {
  requireFinite(value, 'value');
  requireNonNegative(unc, 'uncertainty');
  if (unc === 0) return 0;
  if (value === 0) fail('uncertaintyZeroValue', { unc });
  return Math.abs(unc / value);
}

/** Validate shape, finiteness, [-1, 1], unit diagonal, symmetry, and PSD via Cholesky. */
function validateAndFlattenCorrelation(correlation: ReadonlyArray<ReadonlyArray<number>>, n: number): Float64Array {
  if (!Array.isArray(correlation) || correlation.length !== n || correlation.some((r) => !Array.isArray(r) || r.length !== n)) {
    fail('correlationMatrixShape', { n, got: Array.isArray(correlation) ? correlation.length : 0 });
  }
  const flat = new Float64Array(n * n), shifted = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const row = correlation[i]!;
    for (let j = 0; j < n; j++) {
      const r = row[j]!;
      requireFinite(r, 'correlation');
      if (r < -1 || r > 1) fail('correlationOutOfRange', { rho: r });
      flat[i * n + j] = r;
      shifted[i * n + j] = i === j ? r + 1e-12 : r;
    }
  }
  for (let i = 0; i < n; i++) {
    const diag = flat[i * n + i]!;
    if (Math.abs(diag - 1) > 1e-10) fail('correlationInvalidDiagonal', { index: i, value: diag });
    for (let j = i + 1; j < n; j++) {
      const a = flat[i * n + j]!, b = flat[j * n + i]!;
      if (Math.abs(a - b) > 1e-10) fail('correlationNotSymmetric', { i, j, a, b });
    }
  }
  if (choleskyDecompose(shifted, n) === null) fail('correlationNotPsd', { n });
  return flat;
}

function buildCorrelationFlat(
  terms: ReadonlyArray<{ readonly group?: string | number | null }>,
  { correlated = false, correlation = null }: CorrelationOptions = {},
): Float64Array {
  const n = terms.length;
  if (correlation !== null && correlation !== undefined) return validateAndFlattenCorrelation(correlation, n);
  const flat = new Float64Array(n * n);
  for (let i = 0; i < n; i++) flat[i * n + i] = 1;
  if (!correlated) return flat;
  for (let i = 0; i < n; i++) {
    const gi = terms[i]?.group;
    if (gi === undefined || gi === null) continue;
    for (let j = i + 1; j < n; j++) {
      if (terms[j]?.group === gi) { flat[i * n + j] = 1; flat[j * n + i] = 1; }
    }
  }
  return flat;
}

function quadraticFormFlat(x: Float64Array, rho: Float64Array, n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const xi = x[i]!;
    if (xi === 0) continue;
    const row = i * n;
    for (let j = 0; j < n; j++) {
      const rij = rho[row + j]!, xj = x[j]!;
      if (rij !== 0 && xj !== 0) sum += rij * xi * xj;
    }
  }
  return Math.max(0, sum);
}

export function sumUncertainty(terms: ReadonlyArray<SumTerm>, opts: CorrelationOptions = {}): Quantity {
  if (!Array.isArray(terms) || terms.length === 0) fail('uncertaintyNoTerms', {});
  const n = terms.length, rho = buildCorrelationFlat(terms, opts), factors = new Float64Array(n);
  let value = 0;
  for (let i = 0; i < n; i++) {
    const { value: v, unc = 0, factor = 1 } = terms[i] ?? ({} as SumTerm);
    requireFinite(v, 'value'); requireNonNegative(unc, 'uncertainty'); requireFinite(factor, 'factor');
    value += factor * v;
    factors[i] = factor * unc;
  }
  return { value, unc: Math.sqrt(quadraticFormFlat(factors, rho, n)) };
}

export function productUncertainty(
  terms: ReadonlyArray<ProductTerm>,
  options: CorrelationOptions & { readonly factor?: number } = {},
): Quantity {
  const { factor = 1, ...opts } = options ?? {};
  if (!Array.isArray(terms) || terms.length === 0) fail('uncertaintyNoTerms', {});
  requireFinite(factor, 'factor');
  const n = terms.length, rho = buildCorrelationFlat(terms, opts), sensitivities = new Float64Array(n);
  let value = factor;
  for (let i = 0; i < n; i++) {
    const { value: v, unc = 0, power = 1 } = terms[i] ?? ({} as ProductTerm);
    requireFinite(v, 'value'); requireNonNegative(unc, 'uncertainty'); requireFinite(power, 'power');
    if (v === 0) {
      if (unc === 0) { value = 0; sensitivities[i] = 0; continue; }
      fail('uncertaintyZeroValue', { unc });
    }
    value *= v ** power;
    sensitivities[i] = power * (unc / v);
  }
  return { value, unc: Math.abs(value) * Math.sqrt(quadraticFormFlat(sensitivities, rho, n)) };
}

export function uncertaintyFigures(unc: number): 1 | 2 {
  requireNonNegative(unc, 'uncertainty');
  if (unc === 0) return 1;
  return Math.floor(unc / 10 ** Math.floor(Math.log10(unc))) <= 2 ? 2 : 1;
}

export function significantFigures({ value, unc }: Quantity): number | null {
  requireFinite(value, 'value'); requireNonNegative(unc, 'uncertainty');
  if (unc === 0) return null;
  if (value === 0) return 1;
  return Math.max(1, Math.floor(Math.log10(Math.abs(value))) - Math.floor(Math.log10(unc)) + uncertaintyFigures(unc) - 1);
}

export function roundToSignificant(value: number, figures: number): number {
  requireFinite(value, 'value');
  if (!Number.isInteger(figures) || figures < 1) fail('mustBePositive', { name: 'figures', value: figures });
  if (value === 0) return 0;
  const factor = 10 ** (figures - 1 - Math.floor(Math.log10(Math.abs(value))));
  return Number((Math.round(value * factor) / factor).toPrecision(figures));
}

export function roundPair({ value, unc }: Quantity): Quantity {
  requireFinite(value, 'value'); requireNonNegative(unc, 'uncertainty');
  if (unc === 0) return { value, unc: 0 };
  const figures = uncertaintyFigures(unc), uncRounded = roundToSignificant(unc, figures);
  const scale = 10 ** (Math.floor(Math.log10(Math.abs(uncRounded))) - (figures - 1));
  return { value: Number((Math.round(value / scale) * scale).toPrecision(15)), unc: uncRounded };
}

export function molarMassUncertainty(formula: string) {
  const { terms, total } = molarMassBreakdown(formula) as {
    terms: Array<{ element: string; count: number; contribution: number }>;
    total: number;
  };
  const contributions = terms.map(({ element, count, contribution }) => ({
    element, count, contribution,
    atomicUncertainty: Object.hasOwn(ATOMIC_WEIGHT_UNCERTAINTY, element)
      ? ATOMIC_WEIGHT_UNCERTAINTY[element]!
      : UNLISTED_ATOMIC_UNCERTAINTY,
  }));
  const unknownElements = contributions.filter((c) => !Object.hasOwn(ATOMIC_WEIGHT_UNCERTAINTY, c.element)).map((c) => c.element);
  const { unc } = sumUncertainty(contributions.map((c) => ({ value: c.contribution, unc: c.count * c.atomicUncertainty })));
  return { molarMass: total, unc, contributions, unknownElements };
}

export function effectiveDegreesOfFreedom(components: ReadonlyArray<{ readonly unc?: number; readonly dof?: number }>): number | null {
  if (!Array.isArray(components) || components.length === 0) fail('uncertaintyNoTerms', {});
  let sumSq = 0, denom = 0;
  for (const c of components) {
    const { unc = 0, dof = Infinity } = c ?? {};
    requireNonNegative(unc, 'uncertainty');
    if (dof !== Infinity && (!Number.isFinite(dof) || dof <= 0)) fail('mustBePositive', { name: 'degreesOfFreedom', value: dof });
    sumSq += unc * unc;
    if (dof !== Infinity && unc > 0) denom += (unc ** 4) / dof;
  }
  if (sumSq === 0) return null;
  return denom === 0 ? Infinity : (sumSq * sumSq) / denom;
}

/* ==========================================================================
   Laboratory Instrument Uncertainty Budgets (ISO 1042 / 648 / Eurachem QUAM)
   ========================================================================== */

export const FLASK_TOLERANCE_ML: Readonly<Record<number, number>> = {
  5: 0.02, 10: 0.02, 25: 0.03, 50: 0.05, 100: 0.10, 250: 0.15, 500: 0.25, 1000: 0.40, 2000: 0.60,
};
export const PIPETTE_TOLERANCE_ML: Readonly<Record<number, number>> = {
  1: 0.007, 2: 0.010, 5: 0.015, 10: 0.020, 20: 0.030, 25: 0.030, 50: 0.050, 100: 0.080,
};
export const BURETTE_TOLERANCE_ML: Readonly<Record<number, number>> = { 10: 0.02, 25: 0.03, 50: 0.05, 100: 0.10 };

export type GlasswareKind = 'flask' | 'pipette' | 'burette';
const TABLES: Readonly<Record<GlasswareKind, Readonly<Record<number, number>>>> = {
  flask: FLASK_TOLERANCE_ML, pipette: PIPETTE_TOLERANCE_ML, burette: BURETTE_TOLERANCE_ML,
};
export const INSTRUMENT_KINDS: readonly GlasswareKind[] = ['flask', 'pipette', 'burette'];
export const CUVETTE_PATH_TOLERANCE_MM = 0.05;
export const SPECTROPHOTOMETER_ACCURACY_A = 0.003;
export const PEDESTAL_RELATIVE_ACCURACY = 0.03;
export const CUVETTE_RELATIVE_REPRODUCIBILITY = 0.005;

const WATER_MINUS_GLASS_EXPANSION = 2.1e-4;
const REFERENCE_TEMPERATURE_C = 20;

export function rectangularStandardUncertainty(halfWidth: number): number {
  requireNonNegative(halfWidth, 'halfWidth');
  return halfWidth / Math.sqrt(3);
}

export function toleranceFor(kind: string, nominalMl: number): number {
  if (!Object.hasOwn(TABLES, kind)) fail('unknownInstrument', { kind });
  const table = TABLES[kind as GlasswareKind];
  requirePositive(nominalMl, 'nominalMl');
  const sizes = Object.keys(table).map(Number).sort((a, b) => a - b);
  if (nominalMl < sizes[0]!) fail('noToleranceForSize', { kind, nominalMl, smallest: sizes[0] });
  let chosen = sizes[0]!;
  for (const size of sizes) if (size <= nominalMl) chosen = size;
  return table[chosen]!;
}

export interface UncertaintyComponent { readonly name: string; readonly unc: number; readonly counted?: number; }

export function glasswareUncertainty({ kind, nominalMl, temperatureC, grade = 'A' }: {
  kind: GlasswareKind; nominalMl: number; temperatureC?: number | null; grade?: 'A' | 'B';
}) {
  if (grade !== 'A' && grade !== 'B') fail('unknownGrade', { grade });
  const tolerance = toleranceFor(kind, nominalMl) * (grade === 'B' ? 2 : 1);
  const components: UncertaintyComponent[] = [{ name: 'tolerance', unc: rectangularStandardUncertainty(tolerance) }];
  if (temperatureC !== undefined && temperatureC !== null) {
    requireFinite(temperatureC, 'temperatureC');
    const delta = Math.abs(temperatureC - REFERENCE_TEMPERATURE_C);
    if (delta > 0) {
      components.push({ name: 'temperature', unc: rectangularStandardUncertainty(nominalMl * WATER_MINUS_GLASS_EXPANSION * delta) });
    }
  }
  const { unc } = sumUncertainty(components.map((c) => ({ value: 0, unc: c.unc })));
  return { value: nominalMl, unc, components, unit: 'mL' };
}

export function weighingUncertainty({ massG, readabilityG, linearityG = 0, repeatabilityG, tared = true, minimumWeightG }: {
  massG: number; readabilityG: number; linearityG?: number; repeatabilityG?: number | null; tared?: boolean; minimumWeightG?: number | null;
}) {
  requireNonNegative(massG, 'massG'); requirePositive(readabilityG, 'readabilityG'); requireNonNegative(linearityG, 'linearityG');
  if (repeatabilityG !== undefined && repeatabilityG !== null) requireNonNegative(repeatabilityG, 'repeatabilityG');
  const components: UncertaintyComponent[] = [{ name: 'readability', unc: rectangularStandardUncertainty(readabilityG / 2) }];
  if (linearityG > 0) components.push({ name: 'linearity', unc: rectangularStandardUncertainty(linearityG) * (tared ? Math.SQRT2 : 1), counted: tared ? 2 : 1 });
  if (repeatabilityG !== undefined && repeatabilityG !== null && repeatabilityG > 0) components.push({ name: 'repeatability', unc: repeatabilityG });
  const { unc } = sumUncertainty(components.map((c) => ({ value: 0, unc: c.unc })));
  const belowMinimumWeight = minimumWeightG !== undefined && minimumWeightG !== null && massG > 0 && massG < minimumWeightG;
  return { value: massG, unc, components, unit: 'g', belowMinimumWeight, minimumWeightG: minimumWeightG ?? null };
}

export function spectrophotometerUncertainty({ absorbance, accuracyA = SPECTROPHOTOMETER_ACCURACY_A, blanked = true }: {
  absorbance: number; accuracyA?: number; blanked?: boolean;
}) {
  requireNonNegative(absorbance, 'absorbance'); requirePositive(accuracyA, 'accuracyA');
  const components: UncertaintyComponent[] = [{ name: 'photometric', unc: rectangularStandardUncertainty(accuracyA) }];
  if (blanked) components.push({ name: 'blank', unc: rectangularStandardUncertainty(accuracyA), counted: 2 });
  const { unc } = sumUncertainty(components.map((c) => ({ value: 0, unc: c.unc })));
  return { value: absorbance, unc, components, unit: 'A' };
}

export function cuvetteUncertainty({ pathMm, toleranceMm = CUVETTE_PATH_TOLERANCE_MM }: { pathMm: number; toleranceMm?: number }) {
  requirePositive(pathMm, 'pathMm'); requireNonNegative(toleranceMm, 'toleranceMm');
  const components: UncertaintyComponent[] = [{ name: 'pathLength', unc: rectangularStandardUncertainty(toleranceMm) }];
  const { unc } = sumUncertainty(components.map((c) => ({ value: 0, unc: c.unc })));
  return { value: pathMm, unc, components, unit: 'mm' };
}

export function nucleicAcidInstrumentUncertainty({ concentration, kind = 'pedestal' }: {
  concentration: number; kind?: 'pedestal' | 'cuvette';
}) {
  requireNonNegative(concentration, 'concentration');
  if (kind !== 'pedestal' && kind !== 'cuvette') fail('unknownInstrument', { kind });
  const relative = kind === 'pedestal' ? PEDESTAL_RELATIVE_ACCURACY : CUVETTE_RELATIVE_REPRODUCIBILITY;
  return { value: concentration, unc: concentration * relative, relative, kind, unit: 'ng/uL' as const };
}

export type InstrumentSpec =
  | ({ readonly kind: 'balance' } & Parameters<typeof weighingUncertainty>[0])
  | ({ readonly kind: 'cuvette' } & Parameters<typeof cuvetteUncertainty>[0])
  | ({ readonly kind: 'spectrophotometer' } & Parameters<typeof spectrophotometerUncertainty>[0])
  | Parameters<typeof glasswareUncertainty>[0];

export function instrumentUncertainty(spec: InstrumentSpec) {
  const kind = (spec as { kind?: string } | null | undefined)?.kind;
  if (kind === 'balance') return weighingUncertainty(spec as Parameters<typeof weighingUncertainty>[0]);
  if (kind === 'cuvette') return cuvetteUncertainty(spec as Parameters<typeof cuvetteUncertainty>[0]);
  if (kind === 'spectrophotometer') return spectrophotometerUncertainty(spec as Parameters<typeof spectrophotometerUncertainty>[0]);
  if (typeof kind === 'string' && INSTRUMENT_KINDS.includes(kind as GlasswareKind)) {
    return glasswareUncertainty(spec as Parameters<typeof glasswareUncertainty>[0]);
  }
  fail('unknownInstrument', { kind });
}

/* ==========================================================================
   JCGM 101:2008 Monte Carlo Uncertainty Propagation
   ========================================================================== */

export type MonteCarloDistribution = 'normal' | 'rectangular' | 'triangular' | 't';
export interface MonteCarloInput {
  readonly name?: string;
  readonly value: number;
  readonly unc: number;
  readonly distribution?: MonteCarloDistribution;
  readonly halfWidth?: number;
  readonly dof?: number;
}
export interface MonteCarloOptions {
  readonly inputs: ReadonlyArray<MonteCarloInput>;
  readonly evaluate: (sample: readonly number[]) => number;
  readonly correlations?: ReadonlyArray<ReadonlyArray<number>> | null;
  readonly trials?: number;
  readonly coverage?: number;
  readonly seed?: number;
  readonly isAborted?: () => boolean;
}

const SQRT3 = Math.sqrt(3);
const SQRT6 = Math.sqrt(6);

function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erfcVal = poly * Math.exp(-x * x);
  return z >= 0 ? 1 - 0.5 * erfcVal : 0.5 * erfcVal;
}

function sampleGamma(shape: number, rng: PRNG): number {
  if (shape < 1) {
    let u = rng.nextFloat();
    while (u <= 0) u = rng.nextFloat();
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = rng.nextNormal(), v = 1 + c * x;
    while (v <= 0) { x = rng.nextNormal(); v = 1 + c * x; }
    v = v * v * v;
    let u = rng.nextFloat();
    while (u <= 0) u = rng.nextFloat();
    const x2 = x * x;
    if (u < 1 - 0.0331 * x2 * x2) return d * v;
    if (Math.log(u) < 0.5 * x2 + d * (1 - v + Math.log(v))) return d * v;
  }
}

/**
 * JCGM 101:2008 Monte Carlo uncertainty propagation with correlated sampling,
 * shortest coverage interval (§7.7.2), symmetric quantile interval (§7.7.1),
 * skewness, and 32-bin histogram data for `<SciPlot>`.
 */
export function monteCarloUncertainty({
  inputs, evaluate, correlations = null, trials = 20000, coverage = 0.95, seed = 42, isAborted,
}: MonteCarloOptions) {
  if (!Array.isArray(inputs) || inputs.length === 0) fail('uncertaintyNoTerms', {});
  if (typeof evaluate !== 'function') fail('mcInvalidEvaluator', {});
  requireInteger(trials, 'trials');
  if (trials < 10) fail('mustBePositive', { name: 'trials', value: trials });
  requireFinite(coverage, 'coverage');
  if (!(coverage > 0 && coverage < 1)) fail('statsBadProbability', { p: coverage });
  requireFinite(seed, 'seed');

  const k = inputs.length;
  const dists: MonteCarloDistribution[] = new Array(k);
  const means = new Float64Array(k), scales = new Float64Array(k), dofs = new Float64Array(k);

  for (let i = 0; i < k; i++) {
    const inp = inputs[i]!;
    requireFinite(inp.value, `inputs[${i}].value`);
    requireNonNegative(inp.unc, `inputs[${i}].unc`);
    const dist = inp.distribution ?? 'normal';
    if (dist !== 'normal' && dist !== 'rectangular' && dist !== 'triangular' && dist !== 't') {
      fail('mcUnknownDistribution', { distribution: dist, index: i });
    }
    dists[i] = dist;
    means[i] = inp.value;
    if (dist === 'rectangular') {
      const a = inp.halfWidth !== undefined ? inp.halfWidth : inp.unc * SQRT3;
      requireNonNegative(a, `inputs[${i}].halfWidth`);
      scales[i] = a;
    } else if (dist === 'triangular') {
      const a = inp.halfWidth !== undefined ? inp.halfWidth : inp.unc * SQRT6;
      requireNonNegative(a, `inputs[${i}].halfWidth`);
      scales[i] = a;
    } else if (dist === 't') {
      const dof = inp.dof ?? 10;
      requirePositive(dof, `inputs[${i}].dof`);
      scales[i] = inp.unc; dofs[i] = dof;
    } else {
      scales[i] = inp.unc;
    }
  }

  let cholL: Float64Array | null = null;
  if (correlations !== null && correlations !== undefined) {
    const corrFlat = validateAndFlattenCorrelation(correlations, k);
    cholL = choleskyDecompose(corrFlat, k);
    if (cholL === null) {
      const shifted = Float64Array.from(corrFlat);
      for (let i = 0; i < k; i++) shifted[i * k + i] = shifted[i * k + i]! + 1e-12;
      cholL = choleskyDecompose(shifted, k);
    }
  }

  const rng = xoshiro128ss(seed);
  const draws = new Float64Array(trials);
  const sampleBuf = new Array<number>(k);
  const zBuf = cholL ? new Float64Array(k) : null;
  const corrZBuf = cholL ? new Float64Array(k) : null;
  let completed = 0, aborted = false;

  for (let t = 0; t < trials; t++) {
    if ((t & 1023) === 0 && isAborted?.()) { aborted = true; break; }
    if (cholL && zBuf && corrZBuf) {
      rng.fillNormals(zBuf);
      sampleCorrelatedNormals(cholL, k, zBuf, corrZBuf);
      for (let i = 0; i < k; i++) {
        const dist = dists[i]!, mu = means[i]!, sc = scales[i]!;
        if (sc === 0) sampleBuf[i] = mu;
        else if (dist === 'normal') sampleBuf[i] = mu + sc * corrZBuf[i]!;
        else {
          const u = clamp(normalCdf(corrZBuf[i]!), 1e-12, 1 - 1e-12);
          if (dist === 'rectangular') sampleBuf[i] = mu + sc * (2 * u - 1);
          else if (dist === 'triangular') sampleBuf[i] = mu + sc * (u < 0.5 ? Math.sqrt(2 * u) - 1 : 1 - Math.sqrt(2 * (1 - u)));
          else sampleBuf[i] = mu + sc * tQuantile(u, Math.max(1, dofs[i]!));
        }
      }
    } else {
      for (let i = 0; i < k; i++) {
        const dist = dists[i]!, mu = means[i]!, sc = scales[i]!;
        if (sc === 0) sampleBuf[i] = mu;
        else if (dist === 'normal') sampleBuf[i] = mu + sc * rng.nextNormal();
        else if (dist === 'rectangular') sampleBuf[i] = mu + sc * (2 * rng.nextFloat() - 1);
        else if (dist === 'triangular') sampleBuf[i] = mu + sc * (rng.nextFloat() + rng.nextFloat() - 1);
        else sampleBuf[i] = mu + sc * (rng.nextNormal() / Math.sqrt((2 * sampleGamma(0.5 * dofs[i]!, rng)) / dofs[i]!));
      }
    }
    const y = evaluate(sampleBuf);
    if (typeof y !== 'number' || !Number.isFinite(y)) fail('mcNonFiniteOutput', { trial: t, value: y });
    draws[completed++] = y;
  }

  if (completed < 2) fail('mcInsufficientTrials', { completed });
  const active = completed === trials ? draws : draws.subarray(0, completed);
  const mean = kahanSum(active) / completed;
  let m2 = 0, m3 = 0, m4 = 0;
  for (let i = 0; i < completed; i++) {
    const d = active[i]! - mean, d2 = d * d;
    m2 += d2; m3 += d2 * d; m4 += d2 * d2;
  }
  const variance = m2 / (completed - 1), std = Math.sqrt(variance);
  const skewness = std > 0 ? (m3 / completed) / (std * std * std) : 0;
  const kurtosis = variance > 0 ? (m4 / completed) / (variance * variance) - 3 : 0;

  active.sort();
  const min = active[0]!, max = active[completed - 1]!, mid = completed >> 1;
  const median = (completed & 1) === 1 ? active[mid]! : 0.5 * (active[mid - 1]! + active[mid]!);

  const alpha = 0.5 * (1 - coverage);
  const symmetricInterval: [number, number] = [
    active[clamp(Math.floor(alpha * (completed - 1)), 0, completed - 1)]!,
    active[clamp(Math.ceil((1 - alpha) * (completed - 1)), 0, completed - 1)]!,
  ];

  const q = clamp(Math.round(coverage * completed), 1, completed - 1);
  let bestLo = active[0]!, bestHi = active[q]!, bestWidth = bestHi - bestLo;
  for (let r = 1; r + q < completed; r++) {
    const lo = active[r]!, hi = active[r + q]!, w = hi - lo;
    if (w < bestWidth) { bestWidth = w; bestLo = lo; bestHi = hi; }
  }
  const shortestInterval: [number, number] = [bestLo, bestHi];

  const binCount = 32, counts = new Uint32Array(binCount), span = max - min, binWidth = span > 0 ? span / binCount : 1;
  if (span > 0) {
    const invW = binCount / span;
    for (let i = 0; i < completed; i++) {
      const b = clamp(Math.floor((active[i]! - min) * invW), 0, binCount - 1);
      counts[b] = counts[b]! + 1;
    }
  } else counts[0] = completed;

  const histogram = Array.from({ length: binCount }, (_, b) => {
    const binStart = span > 0 ? min + b * binWidth : min;
    const binEnd = span > 0 ? (b === binCount - 1 ? max : min + (b + 1) * binWidth) : max;
    const count = counts[b]!;
    return { binStart, binEnd, center: 0.5 * (binStart + binEnd), count, density: span > 0 ? count / (completed * binWidth) : (b === 0 ? 1 : 0) };
  });

  return {
    mean, unc: std, std, variance, skewness, kurtosis, median, min, max, coverage,
    shortestInterval, shortestWidth: bestWidth, symmetricInterval, histogram,
    trials: completed, requestedTrials: trials, aborted,
  };
}
