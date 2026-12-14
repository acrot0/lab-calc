/**
 * Titration curves, equivalence-point analysis, and general multi-equilibrium
 * aqueous speciation with KKT active-set precipitation and optional activity
 * coupling (Davies / Extended Debye-Hückel).
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { fail, requireFinite, requirePositive } from './errors';
import { arrayMinMax, clamp, hypotSafe } from './branded';
import { luSolveInPlace } from './linalg-opt';
import { linearFit } from './stats-dist';

/* ==========================================================================
   Constants
   ========================================================================== */

const KW = 1e-14;
const LOG_KW = -14;
const PKW = 14;
const LN10 = Math.LN10;

/** Most protons a single acid can realistically carry. */
const MAX_PROTONS = 6;
const MAX_CURVE_POINTS = 10000;

const NEWTON_MAX_ITER = 200;
const NEWTON_MAX_DAMPING = 40;
const NEWTON_TOL = 1e-11;
const KKT_SI_TOL = 1e-8;
const KKT_FRAC_TOL = 1e-11;

const DAVIES_B = 0.3;
const DAVIES_I_MAX = 0.5;
const EDEBYE_I_MAX = 0.1;

const SUP_DIGITS: Readonly<Record<number, string>> = {
  2: '²',
  3: '³',
  4: '⁴',
  5: '⁵',
  6: '⁶',
};

const SUB_DIGITS: readonly string[] = ['₀', '₁', '₂', '₃', '₄', '₅', '₆'];

/* ==========================================================================
   Public Types — Titration & Equivalence Analysis
   ========================================================================== */

export interface AcidSpec {
  readonly pKa?: number;
  readonly pKas?: ReadonlyArray<number>;
  readonly strongAcid?: boolean;
}

export interface NormalizedAcid {
  readonly pKas: number[];
  readonly strong: boolean;
}

export interface TitrationSpec extends AcidSpec {
  readonly conc: number;
  readonly volumeMl: number;
  readonly titrantConc: number;
  readonly points?: number;
  readonly overshoot?: number;
}

export interface WeakAcidCurveParamsInput {
  readonly pKa: number;
  readonly conc: number;
  readonly volumeMl: number;
}

export interface WeakAcidCurveParamsResult {
  readonly ka: number;
  readonly pKa: number;
  readonly conc: number;
  readonly volumeMl: number;
  readonly molesAnalyte: number;
}

export interface SpeciationCurveSpec extends AcidSpec {
  readonly points?: number;
  readonly phMin?: number;
  readonly phMax?: number;
}

export interface SpeciationCurvePoint {
  readonly ph: number;
  readonly fractions: number[];
}

export interface SpeciationCurveResult {
  readonly points: SpeciationCurvePoint[];
  readonly species: string[];
  readonly pKas: number[];
  readonly phMin: number;
  readonly phMax: number;
}

export interface EquivalencePointResult {
  readonly volumeMl: number;
  readonly ph: number;
}

export interface TitrationPoint {
  readonly volumeMl: number;
  readonly ph: number;
}

export interface TitrationRow {
  readonly volumeMl: number;
  readonly ph: number;
}

export interface DerivativePeak {
  readonly volumeMl: number;
  readonly slope: number;
}

export type DerivativeWarning = 'multiplePeaks' | 'peakNearStart' | null;

export interface DerivativeEquivalenceResult {
  readonly volumeMl: number;
  readonly ph: number;
  readonly maxSlope: number;
  readonly n: number;
  readonly sampledVolumeMl: number;
  readonly peaks: DerivativePeak[];
  readonly rivals: DerivativePeak[];
  readonly warning: DerivativeWarning;
}

export type GranSide = 'acid' | 'base';

export interface GranPointsOptions {
  readonly side: GranSide;
  readonly initialVolumeMl?: number;
  readonly equivalenceHint: number;
}

export interface GranPoint {
  readonly x: number;
  readonly y: number;
}

export interface GranSideFit {
  readonly side: GranSide;
  readonly volumeMl: number;
  readonly r2: number;
  readonly slope: number;
  readonly intercept: number;
  readonly slopeStdError: number;
  readonly n: number;
  readonly from: number;
  readonly to: number;
}

export interface GranEquivalenceOptions {
  readonly initialVolumeMl?: number;
  readonly equivalenceHint: number;
}

export interface GranEquivalenceResult {
  readonly volumeMl: number;
  readonly r2: number;
  readonly side: GranSide;
  readonly acid: GranSideFit | null;
  readonly base: GranSideFit | null;
  readonly agree: boolean | null;
  readonly n: number;
}

export interface LocateEquivalenceOptions {
  readonly initialVolumeMl?: number;
}

export interface LocateEquivalenceResult {
  readonly volumeMl: number;
  readonly method: 'gran' | 'derivative';
  readonly derivative: DerivativeEquivalenceResult;
  readonly gran: GranEquivalenceResult;
  readonly agree: boolean;
  readonly hintUsed: number;
}

/* ==========================================================================
   Public Types — Multi-Equilibrium Speciation & Presets
   ========================================================================== */

export type ActivityModel = 'ideal' | 'davies' | 'edebye';

export interface ProtonationSpec {
  readonly n: number;
  readonly logK: number;
  readonly label?: string;
  readonly ionSize?: number;
}

export interface EquilibriumComponentSpec {
  readonly id: string;
  readonly charge: number;
  readonly total: number;
  readonly label?: string;
  readonly protonations?: ReadonlyArray<ProtonationSpec>;
  readonly ionSize?: number;
}

export interface EquilibriumComplexSpec {
  readonly id: string;
  readonly metal: string;
  readonly ligands: Readonly<Record<string, number>>;
  readonly logK: number;
  readonly charge?: number;
  readonly label?: string;
  readonly stepwise?: ReadonlyArray<number>;
  readonly ionSize?: number;
}

export interface EquilibriumSolidSpec {
  readonly id: string;
  readonly logKsp?: number;
  readonly ksp?: number;
  readonly ions: Readonly<Record<string, number>>;
}

export interface SpeciateSpec {
  readonly ph: number;
  readonly components: ReadonlyArray<EquilibriumComponentSpec>;
  readonly complexes?: ReadonlyArray<EquilibriumComplexSpec>;
  readonly solids?: ReadonlyArray<EquilibriumSolidSpec>;
  readonly activityModel?: ActivityModel;
  readonly temperatureC?: number;
}

export type SpeciationSweepSpec = Omit<SpeciateSpec, 'ph'> & { readonly ph?: number };

export interface SpeciesConcentration {
  readonly id: string;
  readonly label: string;
  readonly charge: number;
  readonly logC: number;
  readonly conc: number;
}

export interface SolidPhaseResult {
  readonly id: string;
  readonly present: boolean;
  readonly precipitated: number;
  readonly saturationIndex: number;
}

export interface SpeciationResult {
  readonly ph: number;
  readonly converged: boolean;
  readonly iterations: number;
  readonly residual: number;
  readonly free: Record<string, number>;
  readonly species: SpeciesConcentration[];
  readonly solids: SolidPhaseResult[];
  readonly chargeBalance: number;
  readonly ionicStrength: number;
  readonly activityModel: ActivityModel;
  readonly temperatureC: number;
  readonly withinActivityRange: boolean;
}

export interface HydroxidePrecipitationInput {
  readonly ksp: number;
  readonly total: number;
  readonly n?: number;
  readonly phMin?: number;
  readonly phMax?: number;
  readonly pKw?: number;
  readonly metal?: string;
}

export interface EquilibriumPreset {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly question: { readonly zh: string; readonly en: string };
  readonly source: string;
  readonly spec: SpeciateSpec;
  readonly check: Readonly<Record<string, unknown>>;
}

/* ==========================================================================
   Part 1: Titration Curves & Acid-Base Speciation
   ========================================================================== */

/**
 * Normalize the accepted acid shapes:
 * - `{ pKa: 4.76 }`
 * - `{ pKas: [2.15, 7.20, 12.35] }`
 * - `{ strongAcid: true }`
 */
export function normalizeAcid(spec: AcidSpec | null | undefined): NormalizedAcid {
  if (!spec || typeof spec !== 'object') fail('acidParamsMissing');

  if (spec.strongAcid === true) return { pKas: [], strong: true };

  const raw = spec.pKas ?? (spec.pKa !== undefined ? [spec.pKa] : null);
  if (!Array.isArray(raw) || raw.length === 0) {
    fail('acidSpecMissing');
  }
  for (let i = 0; i < raw.length; i++) {
    requireFinite(raw[i], 'pka');
  }
  if (raw.length > MAX_PROTONS) {
    fail('tooManyProtons', { max: MAX_PROTONS, n: raw.length });
  }

  const pKas = [...raw].sort((a, b) => a - b);
  for (let i = 1; i < pKas.length; i++) {
    if (pKas[i] === pKas[i - 1]) {
      fail('duplicatePka');
    }
  }
  return { pKas, strong: false };
}

/**
 * Protonation state fractions α_0..α_n at hydrogen concentration `h`.
 * Uses shift-safe log normalization if direct multiplication overflows/underflows.
 */
function alphas(h: number, kas: ReadonlyArray<number>, strong: boolean): number[] {
  if (strong) return [1];
  const n = kas.length;
  const out = new Array<number>(n + 1);

  let term = 1;
  let D = 1;
  out[0] = 1;
  const invH = 1 / h;
  for (let i = 1; i <= n; i++) {
    term *= kas[i - 1]! * invH;
    out[i] = term;
    D += term;
  }

  if (Number.isFinite(D) && D > 0) {
    const invD = 1 / D;
    for (let i = 0; i <= n; i++) {
      out[i] = out[i]! * invD;
    }
    return out;
  }

  // Overflow/underflow fallback in log10 space
  const ph = -Math.log10(h);
  let maxLog = 0;
  let logTerm = 0;
  out[0] = 0;
  for (let i = 1; i <= n; i++) {
    logTerm += Math.log10(kas[i - 1]!) + ph;
    out[i] = logTerm;
    if (logTerm > maxLog) maxLog = logTerm;
  }
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const w = 10 ** (out[i]! - maxLog);
    out[i] = w;
    sum += w;
  }
  const invSum = 1 / sum;
  for (let i = 0; i <= n; i++) {
    out[i] = out[i]! * invSum;
  }
  return out;
}

/**
 * Fast inline charge-balance residual F(pH) = Kw/h + cAcid*zBar(h) - cBase - h
 * (strictly increasing in pH; zero heap allocations).
 */
function evalTitrationResidual(
  ph: number,
  kas: Float64Array,
  pKas: Float64Array,
  strong: boolean,
  cAcid: number,
  cBase: number,
): number {
  const h = Math.exp(-ph * LN10);
  const oh = KW / h;
  if (strong) return oh + cAcid - cBase - h;

  const n = kas.length;
  const invH = 1 / h;
  let term = 1;
  let s0 = 1;
  let s1 = 0;
  for (let i = 1; i <= n; i++) {
    term *= kas[i - 1]! * invH;
    s0 += term;
    s1 += i * term;
  }

  let zb: number;
  if (Number.isFinite(s0) && s0 > 0 && Number.isFinite(s1)) {
    zb = s1 / s0;
  } else {
    let maxLog = 0;
    let logW = 0;
    for (let i = 1; i <= n; i++) {
      logW += ph - pKas[i - 1]!;
      if (logW > maxLog) maxLog = logW;
    }
    let ls0 = Math.exp(-maxLog * LN10);
    let ls1 = 0;
    logW = 0;
    for (let i = 1; i <= n; i++) {
      logW += ph - pKas[i - 1]!;
      const w = Math.exp((logW - maxLog) * LN10);
      ls0 += w;
      ls1 += i * w;
    }
    zb = ls1 / ls0;
  }
  return oh + cAcid * zb - cBase - h;
}

/**
 * Safeguarded Newton-Bisection solver in pH space with optional warm start and
 * monotone lower bound. Solves `F(pH) = 0` with zero heap allocations.
 */
function solvePhNewton(
  kas: Float64Array,
  pKas: Float64Array,
  strong: boolean,
  cAcid: number,
  cBase: number,
  warmPh?: number,
  minPhHint?: number,
): number {
  const hHi = Math.max(1.0, cBase + cAcid + 1e-7);
  let phLo =
    minPhHint !== undefined && Number.isFinite(minPhHint)
      ? Math.max(-Math.log10(hHi), minPhHint)
      : -Math.log10(hHi);
  let phHi = 15.0;

  let fLo = evalTitrationResidual(phLo, kas, pKas, strong, cAcid, cBase);
  if (fLo >= 0 && minPhHint !== undefined) {
    phLo = -Math.log10(hHi);
    fLo = evalTitrationResidual(phLo, kas, pKas, strong, cAcid, cBase);
  }
  const fHi = evalTitrationResidual(phHi, kas, pKas, strong, cAcid, cBase);
  if (!(fLo < 0 && fHi > 0)) {
    fail('noSolution', { cAcid, cBase });
  }

  let ph =
    warmPh !== undefined && Number.isFinite(warmPh) && warmPh > phLo && warmPh < phHi
      ? warmPh
      : 0.5 * (phLo + phHi);

  const n = kas.length;

  for (let iter = 0; iter < 64; iter++) {
    const h = Math.exp(-ph * LN10);
    const oh = KW / h;
    let f: number;
    let df: number;

    if (strong) {
      f = oh + cAcid - cBase - h;
      df = LN10 * (oh + h);
    } else {
      const invH = 1 / h;
      let term = 1;
      let s0 = 1;
      let s1 = 0;
      let s2 = 0;
      for (let i = 1; i <= n; i++) {
        term *= kas[i - 1]! * invH;
        s0 += term;
        const it = i * term;
        s1 += it;
        s2 += i * it;
      }

      let zb: number;
      let variance: number;
      if (Number.isFinite(s0) && s0 > 0 && Number.isFinite(s2)) {
        const invS0 = 1 / s0;
        zb = s1 * invS0;
        variance = s2 * invS0 - zb * zb;
      } else {
        let maxLog = 0;
        let logW = 0;
        for (let i = 1; i <= n; i++) {
          logW += ph - pKas[i - 1]!;
          if (logW > maxLog) maxLog = logW;
        }
        let ls0 = Math.exp(-maxLog * LN10);
        let ls1 = 0;
        let ls2 = 0;
        logW = 0;
        for (let i = 1; i <= n; i++) {
          logW += ph - pKas[i - 1]!;
          const w = Math.exp((logW - maxLog) * LN10);
          ls0 += w;
          const iw = i * w;
          ls1 += iw;
          ls2 += i * iw;
        }
        const invLs0 = 1 / ls0;
        zb = ls1 * invLs0;
        variance = ls2 * invLs0 - zb * zb;
      }
      if (variance < 0) variance = 0;
      f = oh + cAcid * zb - cBase - h;
      df = LN10 * (oh + h + cAcid * variance);
    }

    if (f === 0) return ph;
    if (f < 0) phLo = ph;
    else phHi = ph;

    if (phHi - phLo <= 1e-12) {
      return 0.5 * (phLo + phHi);
    }

    let nextPh: number;
    if (df > 0 && Number.isFinite(df)) {
      const step = f / df;
      const cand = ph - step;
      if (cand > phLo && cand < phHi) {
        nextPh = cand;
        if (Math.abs(step) <= 1e-12 * (1 + Math.abs(ph))) {
          return nextPh;
        }
      } else {
        nextPh = 0.5 * (phLo + phHi);
      }
    } else {
      nextPh = 0.5 * (phLo + phHi);
    }

    if (nextPh === ph) return ph;
    ph = nextPh;
  }

  return 0.5 * (phLo + phHi);
}

interface PreparedTitration {
  readonly kas: Float64Array;
  readonly pKasArr: Float64Array;
  readonly pKas: number[];
  readonly strong: boolean;
  readonly conc: number;
  readonly volumeMl: number;
  readonly titrantConc: number;
  readonly molesAnalyte: number;
}

function prepareTitration(spec: TitrationSpec): PreparedTitration {
  const acid = normalizeAcid(spec);
  requirePositive(spec.conc, 'concentration');
  requirePositive(spec.volumeMl, 'volume');
  requirePositive(spec.titrantConc, 'titrantConc');
  const n = acid.pKas.length;
  const kas = new Float64Array(n);
  const pKasArr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const pk = acid.pKas[i]!;
    pKasArr[i] = pk;
    kas[i] = 10 ** -pk;
  }
  return {
    kas,
    pKasArr,
    pKas: acid.pKas,
    strong: acid.strong,
    conc: spec.conc,
    volumeMl: spec.volumeMl,
    titrantConc: spec.titrantConc,
    molesAnalyte: spec.conc * (spec.volumeMl / 1000),
  };
}

/** Working parameters of a monoprotic weak-acid titration. */
export function weakAcidCurveParams({
  pKa,
  conc,
  volumeMl,
}: WeakAcidCurveParamsInput): WeakAcidCurveParamsResult {
  requireFinite(pKa, 'pka');
  requirePositive(conc, 'concentration');
  requirePositive(volumeMl, 'volume');
  return {
    ka: 10 ** -pKa,
    pKa,
    conc,
    volumeMl,
    molesAnalyte: conc * (volumeMl / 1000),
  };
}

function speciesLabels(n: number, strong: boolean): string[] {
  if (strong) return ['A⁻'];
  const out = new Array<string>(n + 1);
  for (let i = 0; i <= n; i++) {
    const protons = n - i;
    const charge = i;
    const formula = protons === 0 ? 'A' : `H${protons === 1 ? '' : SUB_DIGITS[protons]!}A`;
    if (charge === 0) {
      out[i] = formula;
    } else {
      out[i] = `${formula}${charge === 1 ? '⁻' : `${SUP_DIGITS[charge]!}⁻`}`;
    }
  }
  return out;
}

/** Distribution of an acid over its protonation states as a function of pH. */
export function speciationCurve(spec: SpeciationCurveSpec): SpeciationCurveResult {
  const acid = normalizeAcid(spec);
  const kas = acid.pKas.map((v) => 10 ** -v);
  const points = spec.points ?? 120;
  if (!Number.isInteger(points) || points < 2) fail('pointsNotPositive', { points });
  if (points > MAX_CURVE_POINTS) fail('curveTooManyPoints', { max: MAX_CURVE_POINTS });

  const bounds = acid.strong ? { min: 0, max: 0 } : arrayMinMax(acid.pKas);
  const phMin = clamp(spec.phMin ?? bounds.min - 3, 0, 14);
  const phMax = clamp(spec.phMax ?? bounds.max + 3, 0, 14);
  if (!(phMax > phMin)) fail('phRangeEmpty', { phMin, phMax });

  const n = acid.strong ? 1 : acid.pKas.length;
  const out = new Array<SpeciationCurvePoint>(points);
  const invSpan = (phMax - phMin) / (points - 1);
  for (let i = 0; i < points; i++) {
    const ph = phMin + invSpan * i;
    out[i] = { ph, fractions: alphas(10 ** -ph, kas, acid.strong) };
  }

  return {
    points: out,
    species: speciesLabels(n, acid.strong),
    pKas: acid.pKas,
    phMin,
    phMax,
  };
}

/** Invert the same charge balance used by titrationCurve. Volumes are in mL. */
export function titrationProbe(spec: TitrationSpec, value: number, axis: 'x'|'y') {
  const p = prepareTitration(spec);
  if(!Number.isFinite(value)) return null;
  if(axis==='y') {
    const h = Math.exp(-value * LN10);
    const denominator = p.titrantConc + h - KW/h;
    if(!(denominator>0)) return null;
    const residual = evalTitrationResidual(value,p.kas,p.pKasArr,p.strong,p.conc,0);
    const x = p.volumeMl*residual/denominator;
    return x>=-1e-9 && Number.isFinite(x) ? {x:Math.max(0,x),y:value} : null;
  }
  if(value<0) return null;
  const total = p.volumeMl+value;
  const y = solvePhNewton(p.kas,p.pKasArr,p.strong,p.conc*p.volumeMl/total,p.titrantConc*value/total);
  return {x:value,y};
}

/** Every equivalence volume, in ascending order (mL). */
export function equivalenceVolumes(spec: TitrationSpec): number[] {
  const p = prepareTitration(spec);
  const count = p.strong ? 1 : p.kas.length;
  const perProtonMl = (p.molesAnalyte / p.titrantConc) * 1000;
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = perProtonMl * (i + 1);
  }
  return out;
}

/** First equivalence point (volume in mL and exact pH). */
export function findEquivalencePoint(spec: TitrationSpec): EquivalencePointResult {
  const p = prepareTitration(spec);
  const volumeMl = (p.molesAnalyte / p.titrantConc) * 1000;
  const totalVolumeL = (p.volumeMl + volumeMl) / 1000;
  const ph = solvePhNewton(
    p.kas,
    p.pKasArr,
    p.strong,
    p.molesAnalyte / totalVolumeL,
    p.molesAnalyte / totalVolumeL,
  );
  return { volumeMl, ph };
}

/**
 * Full titration curve sampled evenly in titrant volume from 0 to `overshoot` ×
 * the final equivalence volume.
 *
 * Uses analytic `zBar(h)` + `dzBar/dpH` with safeguarded Newton-Bisection
 * warm-started from `pH[i - 1]` (zero inner heap allocations).
 */
export function titrationCurve(
  spec: TitrationSpec,
  legacyPoints?: number,
): TitrationPoint[] {
  const points = typeof legacyPoints === 'number' ? legacyPoints : (spec.points ?? 120);
  const overshoot = spec.overshoot ?? 1.8;

  const p = prepareTitration(spec);
  if (!Number.isInteger(points) || points < 2) {
    fail('pointsNotPositive', { points });
  }
  if (points > MAX_CURVE_POINTS) fail('curveTooManyPoints', { max: MAX_CURVE_POINTS });
  requirePositive(overshoot, 'overshoot');

  const count = p.strong ? 1 : p.kas.length;
  const lastEq = ((p.molesAnalyte / p.titrantConc) * 1000) * count;
  const maxVolumeMl = lastEq * overshoot;
  const dv = maxVolumeMl / (points - 1);

  const out = new Array<TitrationPoint>(points);
  let prevPh: number | undefined;
  let prevPrevPh: number | undefined;
  for (let i = 0; i < points; i++) {
    const v = dv * i;
    const totalVolumeL = (p.volumeMl + v) / 1000;
    const cAcid = p.molesAnalyte / totalVolumeL;
    const cBase = (p.titrantConc * (v / 1000)) / totalVolumeL;
    // Linear tangent predictor from last two points, bounded below by prevPh
    const warm =
      prevPh !== undefined && prevPrevPh !== undefined
        ? prevPh + Math.min(0.5, Math.max(0, prevPh - prevPrevPh))
        : prevPh;
    const minHint = prevPh !== undefined ? prevPh - 1e-6 : undefined;
    const ph = solvePhNewton(p.kas, p.pKasArr, p.strong, cAcid, cBase, warm, minHint);
    prevPrevPh = prevPh;
    prevPh = ph;
    out[i] = { volumeMl: v, ph };
  }
  return out;
}

/* ==========================================================================
   Part 2: Locating Equivalence Points from Measured Data
   ========================================================================== */

function titrationRows(rows: ReadonlyArray<TitrationRow>): TitrationRow[] {
  if (!Array.isArray(rows) || rows.length < 3) {
    fail('curveTooFewPoints', { n: Array.isArray(rows) ? rows.length : 0 });
  }
  const clean = new Array<TitrationRow>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    requireFinite(r?.volumeMl, 'volume');
    requireFinite(r?.ph, 'ph');
    clean[i] = { volumeMl: r.volumeMl, ph: r.ph };
  }
  for (let i = 1; i < clean.length; i++) {
    if (clean[i]!.volumeMl <= clean[i - 1]!.volumeMl) {
      fail('curveVolumesNotIncreasing', { i: i + 1 });
    }
  }
  return clean;
}

/** Equivalence volume from the steepest first derivative with parabolic vertex refinement. */
export function equivalenceFromDerivative(
  rows: ReadonlyArray<TitrationRow>,
): DerivativeEquivalenceResult {
  const data = titrationRows(rows);
  const m = data.length - 1;
  const slopes = new Array<{ x: number; y: number; ph: number }>(m);
  for (let i = 1; i < data.length; i++) {
    const cur = data[i]!;
    const prev = data[i - 1]!;
    const dv = cur.volumeMl - prev.volumeMl;
    slopes[i - 1] = {
      x: (cur.volumeMl + prev.volumeMl) * 0.5,
      y: (cur.ph - prev.ph) / dv,
      ph: (cur.ph + prev.ph) * 0.5,
    };
  }

  let k = 0;
  for (let i = 1; i < m; i++) {
    if (slopes[i]!.y > slopes[k]!.y) k = i;
  }
  const best = slopes[k]!;

  const peaks: { x: number; y: number; ph: number }[] = [];
  for (let i = 0; i < m; i++) {
    const cur = slopes[i]!;
    const prev = i > 0 ? slopes[i - 1]!.y : -Infinity;
    const next = i + 1 < m ? slopes[i + 1]!.y : -Infinity;
    if (cur.y >= prev && cur.y > next) peaks.push(cur);
  }

  const rivals = peaks.filter((p) => p.y > best.y * 0.1 && p.x !== best.x);
  const significant = peaks.filter((p) => p.y >= best.y * 0.5);
  const nearStart = best.x < data[data.length - 1]!.volumeMl * 0.1;

  const warning: DerivativeWarning =
    significant.length > 1 ? 'multiplePeaks' : nearStart ? 'peakNearStart' : null;

  let refined = best.x;
  if (k > 0 && k < m - 1) {
    const a = slopes[k - 1]!;
    const b = slopes[k]!;
    const c = slopes[k + 1]!;
    const d1 = b.x - a.x;
    const d2 = c.x - b.x;
    if (Math.abs(d1 - d2) < 1e-9 && d1 > 0) {
      const denom = a.y - 2 * b.y + c.y;
      if (denom !== 0) {
        const shift = (0.5 * (a.y - c.y)) / denom;
        if (Math.abs(shift) <= 1) refined = b.x + shift * d1;
      }
    }
  }

  return {
    volumeMl: refined,
    ph: best.ph,
    maxSlope: best.y,
    n: data.length,
    sampledVolumeMl: best.x,
    peaks: peaks.map((p) => ({ volumeMl: p.x, slope: p.y })),
    rivals: rivals.map((p) => ({ volumeMl: p.x, slope: p.y })),
    warning,
  };
}

/** Gran plot coordinates for either the acid or base side of an equivalence hint. */
export function granPoints(
  rows: ReadonlyArray<TitrationRow>,
  { side, initialVolumeMl = 0, equivalenceHint }: GranPointsOptions,
): GranPoint[] {
  const data = titrationRows(rows);
  requirePositive(equivalenceHint, 'equivalenceHint');
  if (side !== 'acid' && side !== 'base') {
    fail('granSideUnknown', { side: String(side) });
  }
  const out: GranPoint[] = [];
  for (let i = 0; i < data.length; i++) {
    const r = data[i]!;
    if (side === 'acid' && r.volumeMl < equivalenceHint) {
      out.push({ x: r.volumeMl, y: r.volumeMl * 10 ** -r.ph });
    } else if (side === 'base' && r.volumeMl > equivalenceHint) {
      out.push({ x: r.volumeMl, y: (initialVolumeMl + r.volumeMl) * 10 ** r.ph });
    }
  }
  if (out.length < 3) fail('granTooFewPoints', { n: out.length, side });
  return out;
}

/** Equivalence volume by Gran extrapolation on both sides of a hint. */
export function equivalenceFromGran(
  rows: ReadonlyArray<TitrationRow>,
  { initialVolumeMl = 0, equivalenceHint }: GranEquivalenceOptions,
): GranEquivalenceResult {
  const data = titrationRows(rows);
  requirePositive(equivalenceHint, 'equivalenceHint');

  const fitSide = (side: GranSide): GranSideFit => {
    const all = granPoints(data, { side, initialVolumeMl, equivalenceHint });
    const lo = all[0]!.x;
    const hi = all[all.length - 1]!.x;
    const span = hi - lo;
    const windowed = all.filter(
      (p) => p.x >= lo + span * 0.25 && p.x <= hi - span * 0.25,
    );
    const use = windowed.length >= 3 ? windowed : all;
    const xs = use.map((p) => p.x);
    const ys = use.map((p) => p.y);
    const fit = linearFit(xs, ys);
    if (fit.slope === 0) fail('granFlatFit', { side });
    const n = use.length;
    const dof = n - 2;
    const slopeStdError =
      fit.sxx > 0 && dof > 0 ? Math.sqrt((fit.ssRes / dof) / fit.sxx) : 0;

    return {
      side,
      volumeMl: -fit.intercept / fit.slope,
      r2: fit.r2,
      slope: fit.slope,
      intercept: fit.intercept,
      slopeStdError,
      n,
      from: use[0]!.x,
      to: use[use.length - 1]!.x,
    };
  };

  const MIN_SIDE_POINTS = 3;
  let acidCount = 0;
  let baseCount = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!.volumeMl;
    if (v < equivalenceHint) acidCount++;
    else if (v > equivalenceHint) baseCount++;
  }

  const acid = acidCount >= MIN_SIDE_POINTS ? fitSide('acid') : null;
  const base = baseCount >= MIN_SIDE_POINTS ? fitSide('base') : null;
  if (!acid && !base) fail('granNoSide', {});

  const usable: GranSideFit[] = [];
  if (acid && Number.isFinite(acid.volumeMl)) usable.push(acid);
  if (base && Number.isFinite(base.volumeMl)) usable.push(base);
  if (usable.length === 0) fail('granNoSide', {});

  let chosen = usable[0]!;
  for (let i = 1; i < usable.length; i++) {
    if (usable[i]!.r2 > chosen.r2) chosen = usable[i]!;
  }

  return {
    volumeMl: chosen.volumeMl,
    r2: chosen.r2,
    side: chosen.side,
    acid,
    base,
    agree:
      acid && base
        ? Math.abs(acid.volumeMl - base.volumeMl) / Math.abs(chosen.volumeMl) < 0.02
        : null,
    n: chosen.n,
  };
}

/** Locate equivalence point by both derivative and Gran methods and reconcile them. */
export function locateEquivalencePoint(
  rows: ReadonlyArray<TitrationRow>,
  { initialVolumeMl = 0 }: LocateEquivalenceOptions = {},
): LocateEquivalenceResult {
  const data = titrationRows(rows);
  const derivative = equivalenceFromDerivative(data);

  const hint =
    derivative.warning === 'multiplePeaks' && derivative.peaks.length > 0
      ? derivative.peaks[derivative.peaks.length - 1]!.volumeMl
      : derivative.volumeMl;

  const gran = equivalenceFromGran(data, { initialVolumeMl, equivalenceHint: hint });
  const agree =
    Math.abs(derivative.volumeMl - gran.volumeMl) / Math.abs(gran.volumeMl) < 0.02;
  const preferred = derivative.warning ? gran.volumeMl : derivative.volumeMl;

  return {
    volumeMl: preferred,
    method: derivative.warning ? 'gran' : 'derivative',
    derivative,
    gran,
    agree,
    hintUsed: hint,
  };
}

/* ==========================================================================
   Part 3: Temperature-Dependent Activity Coefficients (Davies & Ext. D-H)
   ========================================================================== */

const DEFAULT_ION_SIZES: Readonly<Record<string, number>> = {
  H: 9.0,
  OH: 3.5,
  Ag: 2.5,
  Cl: 3.0,
  Na: 4.0,
  K: 3.0,
  Ca: 6.0,
  Mg: 8.0,
  Cu: 6.0,
  Zn: 6.0,
  Fe: 9.0,
  Al: 9.0,
  CO3: 4.5,
  HCO3: 4.0,
  SO4: 4.0,
  NH4: 2.5,
  Ac: 4.5,
};

function defaultIonSize(id: string, charge: number): number {
  if (Object.hasOwn(DEFAULT_ION_SIZES, id)) {
    return DEFAULT_ION_SIZES[id]!;
  }
  const absZ = Math.abs(charge);
  if (absZ === 0) return 0;
  if (absZ === 1) return 4.0;
  if (absZ === 2) return 6.0;
  if (absZ === 3) return 9.0;
  return 11.0;
}

/**
 * Temperature-dependent Debye-Hückel parameters A(T) and B(T) for liquid water
 * (Malmberg & Maryott dielectric correlation + Kell density approximation).
 * At 25 °C: A ≈ 0.5092 (mol/L)^(-1/2), B ≈ 0.3285 Å^-1 (mol/L)^(-1/2).
 */
function debyeHuckelParams(tempC: number): { A: number; B: number } {
  const t = clamp(tempC, 0, 100);
  const T = t + 273.15;
  // Malmberg & Maryott (1956) relative permittivity of liquid water
  const eps = 87.740 - 0.40008 * t + 9.398e-4 * t * t - 1.410e-6 * t * t * t;
  // Kell water density polynomial (g/cm³), accurate within 0.0005 across 0..100 °C
  const rho =
    0.99984 +
    6.794e-5 * t -
    9.095e-6 * t * t +
    1.0017e-7 * t * t * t -
    1.1201e-9 * t * t * t * t;
  const epsT = eps * T;
  const sqrtRho = Math.sqrt(rho);
  const A = (1.82483e6 * sqrtRho) / (epsT * Math.sqrt(epsT));
  const B = (50.2916 * sqrtRho) / Math.sqrt(epsT);
  return { A, B };
}

function log10ActivityCoeff(
  model: ActivityModel,
  charge: number,
  ionSize: number,
  ionicStrength: number,
  A: number,
  B: number,
): number {
  if (model === 'ideal' || charge === 0 || ionicStrength <= 0) return 0;
  const z2 = charge * charge;
  const sqrtI = Math.sqrt(ionicStrength);
  if (model === 'davies') {
    // Clamp effective I in extreme intermediate trials to prevent runaway divergence
    const effI = ionicStrength > 5 ? 5 : ionicStrength;
    const effSqrtI = Math.sqrt(effI);
    return -A * z2 * (effSqrtI / (1 + effSqrtI) - DAVIES_B * effI);
  }
  return (-A * z2 * sqrtI) / (1 + B * ionSize * sqrtI);
}

/* ==========================================================================
   Part 4: Compiled Multi-Equilibrium Speciation Engine (TypedArrays + KKT)
   ========================================================================== */

function isHydrogenKey(id: string): boolean {
  return id === 'H' || id === 'H+';
}

function isHydroxideKey(id: string): boolean {
  return id === 'OH' || id === 'OH-';
}

interface CompiledSystem {
  readonly nMasters: number;
  readonly nSpecies: number;
  readonly nSolids: number;
  readonly masterIds: string[];
  readonly masterIndex: Map<string, number>;
  readonly masterCharge: Int32Array;
  readonly masterIonSize: Float64Array;
  readonly added: Float64Array;

  readonly spIds: string[];
  readonly spLabels: string[];
  readonly spCharge: Int32Array;
  readonly spIonSize: Float64Array;
  readonly spLogK: Float64Array;
  readonly spNuH: Float64Array;
  readonly spRowPtr: Int32Array;
  readonly spMasterIdx: Int32Array;
  readonly spMasterNu: Float64Array;

  readonly solIds: string[];
  readonly solEffLogKsp: Float64Array;
  readonly solNuH: Float64Array;
  readonly solRowPtr: Int32Array;
  readonly solMasterIdx: Int32Array;
  readonly solMasterNu: Float64Array;
  readonly solLimit: Float64Array;

  readonly activityModel: ActivityModel;
  readonly temperatureC: number;
  readonly dhA: number;
  readonly dhB: number;
}

interface SolverWorkspace {
  readonly spLogC: Float64Array;
  readonly spLogGamma: Float64Array;
  readonly masterLogGamma: Float64Array;
  readonly r: Float64Array;
  readonly negR: Float64Array;
  readonly jac: Float64Array;
  readonly step: Float64Array;
  readonly perm: Int32Array;
  readonly x: Float64Array;
  readonly trialX: Float64Array;
  readonly trialR: Float64Array;
  readonly activeIndices: Int32Array;
  readonly siAll: Float64Array;
  readonly bestPx: Float64Array;
  readonly bestFractions: Float64Array;
}

function createWorkspace(sys: CompiledSystem): SolverWorkspace {
  const maxDim = sys.nMasters + sys.nSolids;
  return {
    spLogC: new Float64Array(sys.nSpecies),
    spLogGamma: new Float64Array(sys.nSpecies),
    masterLogGamma: new Float64Array(sys.nMasters),
    r: new Float64Array(maxDim),
    negR: new Float64Array(maxDim),
    jac: new Float64Array(maxDim * maxDim),
    step: new Float64Array(maxDim),
    perm: new Int32Array(maxDim),
    x: new Float64Array(maxDim),
    trialX: new Float64Array(maxDim),
    trialR: new Float64Array(maxDim),
    activeIndices: new Int32Array(sys.nSolids),
    siAll: new Float64Array(sys.nSolids),
    bestPx: new Float64Array(sys.nMasters),
    bestFractions: new Float64Array(sys.nSolids),
  };
}

function compileEquilibriumSystem(spec: SpeciationSweepSpec): CompiledSystem {
  const components = spec.components ?? [];
  if (components.length === 0) fail('equilibriumNoComponents');

  const activityModel: ActivityModel = spec.activityModel ?? 'ideal';
  if (activityModel !== 'ideal' && activityModel !== 'davies' && activityModel !== 'edebye') {
    fail('unknownActivityModel', { activityModel });
  }
  const temperatureC = spec.temperatureC ?? 25;
  requireFinite(temperatureC, 'temperature');
  if (temperatureC + 273.15 <= 0) {
    fail('temperatureBelowAbsoluteZero', { tempC: temperatureC });
  }
  const { A: dhA, B: dhB } = debyeHuckelParams(temperatureC);

  const nMasters = components.length;
  const masterIds = new Array<string>(nMasters);
  const masterIndex = new Map<string, number>();
  const masterCharge = new Int32Array(nMasters);
  const masterIonSize = new Float64Array(nMasters);
  const added = new Float64Array(nMasters);

  for (let i = 0; i < nMasters; i++) {
    const c = components[i]!;
    requirePositive(c.total, 'concentration');
    requireFinite(c.charge, 'charge');
    masterIds[i] = c.id;
    masterIndex.set(c.id, i);
    masterCharge[i] = c.charge;
    masterIonSize[i] = c.ionSize ?? defaultIonSize(c.id, c.charge);
    added[i] = c.total;
  }

  // Gather species into temporary flat lists, then pack into CSR TypedArrays
  const spIds: string[] = [];
  const spLabels: string[] = [];
  const spChargeList: number[] = [];
  const spIonSizeList: number[] = [];
  const spLogKList: number[] = [];
  const spNuHList: number[] = [];
  const spRowPtrList: number[] = [0];
  const spMasterIdxList: number[] = [];
  const spMasterNuList: number[] = [];

  // 1. Hydroxide ion: H2O <-> H+ + OH-  (composition H: -1, logK = -14)
  spIds.push('OH');
  spLabels.push('OH⁻');
  spChargeList.push(-1);
  spIonSizeList.push(defaultIonSize('OH', -1));
  spLogKList.push(LOG_KW);
  spNuHList.push(-1);
  spRowPtrList.push(spMasterIdxList.length);

  // 2. Free master ions and their protonation states
  for (let m = 0; m < nMasters; m++) {
    const c = components[m]!;
    spIds.push(c.id);
    spLabels.push(c.label ?? c.id);
    spChargeList.push(c.charge);
    spIonSizeList.push(masterIonSize[m]!);
    spLogKList.push(0);
    spNuHList.push(0);
    spMasterIdxList.push(m);
    spMasterNuList.push(1);
    spRowPtrList.push(spMasterIdxList.length);

    const prots = c.protonations ?? [];
    for (let k = 0; k < prots.length; k++) {
      const p = prots[k]!;
      requireFinite(p.logK, 'logK');
      requireFinite(p.n, 'n');
      const charge = c.charge + p.n;
      const id = `${c.id}_H${p.n}`;
      spIds.push(id);
      spLabels.push(p.label ?? `${c.label ?? c.id}H${p.n}`);
      spChargeList.push(charge);
      spIonSizeList.push(p.ionSize ?? defaultIonSize(id, charge));
      spLogKList.push(p.logK);
      spNuHList.push(p.n);
      spMasterIdxList.push(m);
      spMasterNuList.push(1);
      spRowPtrList.push(spMasterIdxList.length);
    }
  }

  // 3. Complexes (now supporting H / H+ / OH / OH- in ligands)
  const complexes = spec.complexes ?? [];
  for (let k = 0; k < complexes.length; k++) {
    const cx = complexes[k]!;
    requireFinite(cx.logK, 'logK');
    const composition = new Map([[cx.metal, 1]]);
    for (const [key, count] of Object.entries(cx.ligands)) {
      composition.set(key, (composition.get(key) ?? 0) + count);
    }

    let nuH = 0;
    let effLogK = cx.logK;
    for (const [key, nu] of composition) {
      requireFinite(nu, 'stoichiometry');
      if (nu === 0) continue;
      if (isHydrogenKey(key)) {
        nuH += nu;
      } else if (isHydroxideKey(key)) {
        // [OH-] = Kw / [H+] -> nu*log[OH-] = nu*logKw - (-nu)*pH
        nuH -= nu;
        effLogK += nu * LOG_KW;
      } else {
        const mIdx = masterIndex.get(key);
        if (mIdx === undefined) {
          fail('equilibriumUnknownComponent', { species: cx.id, component: key });
        }
        spMasterIdxList.push(mIdx);
        spMasterNuList.push(nu);
      }
    }

    const charge = cx.charge ?? 0;
    spIds.push(cx.id);
    spLabels.push(cx.label ?? cx.id);
    spChargeList.push(charge);
    spIonSizeList.push(cx.ionSize ?? defaultIonSize(cx.id, charge));
    spLogKList.push(effLogK);
    spNuHList.push(nuH);
    spRowPtrList.push(spMasterIdxList.length);
  }

  // 4. Solids (now supporting H / H+ / OH / OH- in ions for metal hydroxides)
  const rawSolids = spec.solids ?? [];
  const nSolids = rawSolids.length;
  const solIds = new Array<string>(nSolids);
  const solEffLogKsp = new Float64Array(nSolids);
  const solNuH = new Float64Array(nSolids);
  const solRowPtr = new Int32Array(nSolids + 1);
  const solMasterIdxList: number[] = [];
  const solMasterNuList: number[] = [];
  const solLimit = new Float64Array(nSolids);

  for (let s = 0; s < nSolids; s++) {
    const sol = rawSolids[s]!;
    const logKsp = sol.logKsp ?? Math.log10(sol.ksp ?? NaN);
    requireFinite(logKsp, 'ksp');

    solIds[s] = sol.id;
    let nuH = 0;
    let nuOH = 0;
    let limit = Infinity;
    let masterCount = 0;

    for (const key of Object.keys(sol.ions)) {
      if (!Object.hasOwn(sol.ions, key)) continue;
      const nu = sol.ions[key]!;
      requireFinite(nu, 'stoichiometry');
      if (nu === 0) continue;
      if (isHydrogenKey(key)) {
        nuH += nu;
      } else if (isHydroxideKey(key)) {
        nuOH += nu;
      } else {
        const mIdx = masterIndex.get(key);
        if (mIdx === undefined) {
          fail('equilibriumSolidIonMissing', { solid: sol.id, component: key });
        }
        solMasterIdxList.push(mIdx);
        solMasterNuList.push(nu);
        masterCount++;
        if (nu > 0) {
          const cap = added[mIdx]! / nu;
          if (cap < limit) limit = cap;
        }
      }
    }

    if (masterCount === 0 || !Number.isFinite(limit) || limit <= 0) {
      fail('equilibriumSolidIonMissing', { solid: sol.id, component: '' });
    }

    // logIp - logKsp = sum(nu_m * (-pX_m + logGamma_m)) - (nuH - nuOH)*pH - (logKsp - nuOH*logKw)
    solNuH[s] = nuH - nuOH;
    solEffLogKsp[s] = logKsp - nuOH * LOG_KW;
    solLimit[s] = limit;
    solRowPtr[s + 1] = solMasterIdxList.length;
  }

  return {
    nMasters,
    nSpecies: spIds.length,
    nSolids,
    masterIds,
    masterIndex,
    masterCharge,
    masterIonSize,
    added,
    spIds,
    spLabels,
    spCharge: Int32Array.from(spChargeList),
    spIonSize: Float64Array.from(spIonSizeList),
    spLogK: Float64Array.from(spLogKList),
    spNuH: Float64Array.from(spNuHList),
    spRowPtr: Int32Array.from(spRowPtrList),
    spMasterIdx: Int32Array.from(spMasterIdxList),
    spMasterNu: Float64Array.from(spMasterNuList),
    solIds,
    solEffLogKsp,
    solNuH,
    solRowPtr,
    solMasterIdx: Int32Array.from(solMasterIdxList),
    solMasterNu: Float64Array.from(solMasterNuList),
    solLimit,
    activityModel,
    temperatureC,
    dhA,
    dhB,
  };
}

function updateActivityCoefficients(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  ionicStrength: number,
): number {
  const { activityModel, dhA, dhB } = sys;
  if (activityModel === 'ideal') {
    ws.spLogGamma.fill(0);
    ws.masterLogGamma.fill(0);
    return 0;
  }
  for (let m = 0; m < sys.nMasters; m++) {
    ws.masterLogGamma[m] = log10ActivityCoeff(
      activityModel,
      sys.masterCharge[m]!,
      sys.masterIonSize[m]!,
      ionicStrength,
      dhA,
      dhB,
    );
  }
  for (let sp = 0; sp < sys.nSpecies; sp++) {
    ws.spLogGamma[sp] = log10ActivityCoeff(
      activityModel,
      sys.spCharge[sp]!,
      sys.spIonSize[sp]!,
      ionicStrength,
      dhA,
      dhB,
    );
  }
  return log10ActivityCoeff(activityModel, 1, 9.0, ionicStrength, dhA, dhB);
}

/**
 * Compute species log10 concentrations for current `x[0..nMasters-1]` (= pX).
 * Zero allocations.
 */
function computeSpeciesLogC(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  x: Float64Array,
  ph: number,
): void {
  const { nSpecies, spLogK, spNuH, spRowPtr, spMasterIdx, spMasterNu } = sys;
  const { spLogC, spLogGamma, masterLogGamma } = ws;

  for (let sp = 0; sp < nSpecies; sp++) {
    let logC = spLogK[sp]! - spNuH[sp]! * ph - spLogGamma[sp]!;
    const start = spRowPtr[sp]!;
    const end = spRowPtr[sp + 1]!;
    for (let k = start; k < end; k++) {
      const m = spMasterIdx[k]!;
      const nu = spMasterNu[k]!;
      logC += nu * (-x[m]! + masterLogGamma[m]!);
    }
    spLogC[sp] = logC;
  }
}

/**
 * Evaluate residuals (and optionally Jacobian) into `ws.r` (or `rOut`) and `ws.jac`.
 * Zero heap allocations; all loops run over flat CSR TypedArrays.
 */
function evaluateSystem(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  x: Float64Array,
  ph: number,
  nActive: number,
  computeJac: boolean,
  rOut: Float64Array,
): number {
  const { nMasters, nSpecies, added, spRowPtr, spMasterIdx, spMasterNu } = sys;
  const { solRowPtr, solMasterIdx, solMasterNu, solNuH, solEffLogKsp, solLimit } = sys;
  const { spLogC, masterLogGamma, activeIndices, jac } = ws;
  const dim = nMasters + nActive;

  computeSpeciesLogC(sys, ws, x, ph);

  if (computeJac) {
    jac.fill(0, 0, dim * dim);
  }

  // Mass-balance sums per master component
  for (let m = 0; m < nMasters; m++) {
    rOut[m] = 0;
  }

  for (let sp = 0; sp < nSpecies; sp++) {
    const start = spRowPtr[sp]!;
    const end = spRowPtr[sp + 1]!;
    if (start === end) continue;
    const lc = spLogC[sp]!;
    const c = lc > 300 ? Infinity : 10 ** lc;
    for (let k = start; k < end; k++) {
      const m = spMasterIdx[k]!;
      const nu = spMasterNu[k]!;
      const nuc = nu * c;
      rOut[m] = rOut[m]! + nuc;

      if (computeJac) {
        const rowOff = m * dim;
        const factor = -nuc * LN10;
        for (let k2 = start; k2 < end; k2++) {
          const m2 = spMasterIdx[k2]!;
          const nj = spMasterNu[k2]!;
          jac[rowOff + m2] = jac[rowOff + m2]! + factor * nj;
        }
      }
    }
  }

  // Subtract precipitated solids and normalize each mass-balance row by `added[m]`
  for (let a = 0; a < nActive; a++) {
    const s = activeIndices[a]!;
    const frac = x[nMasters + a]!;
    const lim = solLimit[s]!;
    const start = solRowPtr[s]!;
    const end = solRowPtr[s + 1]!;
    for (let k = start; k < end; k++) {
      const m = solMasterIdx[k]!;
      const nu = solMasterNu[k]!;
      // residual = (sum - (added - removed)) / added = (sum + removed - added) / added
      rOut[m] = rOut[m]! + nu * frac * lim;
      if (computeJac) {
        jac[m * dim + nMasters + a] = jac[m * dim + nMasters + a]! + nu * lim;
      }
    }
  }

  for (let m = 0; m < nMasters; m++) {
    const ref = added[m]!;
    const invRef = 1 / ref;
    const rawR = (rOut[m]! - ref) * invRef;
    rOut[m] = Number.isFinite(rawR) ? rawR : 1e12;
    if (computeJac) {
      const rowOff = m * dim;
      for (let col = 0; col < dim; col++) {
        const v = jac[rowOff + col]! * invRef;
        jac[rowOff + col] = Number.isFinite(v) ? v : 1e12;
      }
    }
  }

  // Active solid saturation equations: log10(IAP / Ksp) = 0
  for (let a = 0; a < nActive; a++) {
    const s = activeIndices[a]!;
    const row = nMasters + a;
    let logIp = -solNuH[s]! * ph;
    const start = solRowPtr[s]!;
    const end = solRowPtr[s + 1]!;
    const rowOff = row * dim;
    for (let k = start; k < end; k++) {
      const m = solMasterIdx[k]!;
      const nu = solMasterNu[k]!;
      logIp += nu * (-x[m]! + masterLogGamma[m]!);
      if (computeJac) {
        jac[rowOff + m] = jac[rowOff + m]! - nu;
      }
    }
    const si = logIp - solEffLogKsp[s]!;
    rOut[row] = Number.isFinite(si) ? si : 1e12;
  }

  return hypotSafe(rOut.subarray(0, dim));
}

/** Compute saturation index `log10(IAP / Ksp)` for every solid at `x[0..nMasters-1]`. */
function computeAllSaturationIndices(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  x: Float64Array,
  ph: number,
): void {
  const { nSolids, solRowPtr, solMasterIdx, solMasterNu, solNuH, solEffLogKsp } = sys;
  const { masterLogGamma, siAll } = ws;
  for (let s = 0; s < nSolids; s++) {
    let logIp = -solNuH[s]! * ph;
    const start = solRowPtr[s]!;
    const end = solRowPtr[s + 1]!;
    for (let k = start; k < end; k++) {
      const m = solMasterIdx[k]!;
      const nu = solMasterNu[k]!;
      logIp += nu * (-x[m]! + masterLogGamma[m]!);
    }
    siAll[s] = logIp - solEffLogKsp[s]!;
  }
}

interface NewtonOutcome {
  readonly converged: boolean;
  readonly iterations: number;
  readonly norm: number;
}

/**
 * Damped Newton-Raphson for a fixed active set of solids (`activeMask`).
 * Initial values must already be loaded in `ws.x[0..nMasters + nActive - 1]`.
 */
function runNewtonActiveSet(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  ph: number,
  nActive: number,
): NewtonOutcome {
  const { nMasters } = sys;
  const dim = nMasters + nActive;
  const { x, trialX, r, trialR, negR, jac, step, perm } = ws;

  let norm = evaluateSystem(sys, ws, x, ph, nActive, true, r);

  for (let iter = 0; iter < NEWTON_MAX_ITER; iter++) {
    if (norm < NEWTON_TOL) {
      return { converged: true, iterations: iter, norm };
    }

    for (let i = 0; i < dim; i++) {
      negR[i] = -r[i]!;
    }
    const ok = luSolveInPlace(jac, negR, step, dim, perm);
    if (!ok) {
      return { converged: false, iterations: iter, norm };
    }

    let accepted = false;
    let scale = 1;
    for (let d = 0; d < NEWTON_MAX_DAMPING; d++) {
      let negFrac = false;
      for (let i = 0; i < nMasters; i++) {
        trialX[i] = x[i]! + step[i]! * scale;
      }
      for (let a = 0; a < nActive; a++) {
        const idx = nMasters + a;
        const tf = x[idx]! + step[idx]! * scale;
        if (tf < 0) {
          negFrac = true;
          break;
        }
        trialX[idx] = tf;
      }

      if (negFrac) {
        scale *= 0.5;
        continue;
      }

      const nextNorm = evaluateSystem(sys, ws, trialX, ph, nActive, false, trialR);
      if (Number.isFinite(nextNorm) && nextNorm < norm) {
        for (let i = 0; i < dim; i++) {
          x[i] = trialX[i]!;
        }
        norm = evaluateSystem(sys, ws, x, ph, nActive, true, r);
        accepted = true;
        break;
      }
      scale *= 0.5;
    }

    if (!accepted) {
      return { converged: false, iterations: iter, norm };
    }
  }

  return { converged: false, iterations: NEWTON_MAX_ITER, norm };
}

interface ActiveSetSolveOutcome {
  readonly converged: boolean;
  readonly iterations: number;
  readonly norm: number;
  readonly activeMask: number;
}

function loadActiveIndices(ws: SolverWorkspace, nSolids: number, mask: number): number {
  let nActive = 0;
  for (let s = 0; s < nSolids; s++) {
    if ((mask & (1 << s)) !== 0) {
      ws.activeIndices[nActive++] = s;
    }
  }
  return nActive;
}

function checkKktFeasible(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  ph: number,
  mask: number,
  nActive: number,
): { feasible: boolean; dropMask: number; addSolid: number; maxSi: number } {
  const { nMasters, nSolids } = sys;
  const { x, activeIndices, siAll } = ws;

  let dropMask = 0;
  for (let a = 0; a < nActive; a++) {
    const s = activeIndices[a]!;
    const frac = x[nMasters + a]!;
    if (!Number.isFinite(frac) || frac < -KKT_FRAC_TOL || frac > 1 + KKT_FRAC_TOL) {
      dropMask |= 1 << s;
    }
  }

  computeAllSaturationIndices(sys, ws, x, ph);

  let addSolid = -1;
  let maxSi = KKT_SI_TOL;
  for (let s = 0; s < nSolids; s++) {
    if ((mask & (1 << s)) !== 0) continue;
    const si = siAll[s]!;
    if (si > maxSi) {
      maxSi = si;
      addSolid = s;
    }
  }

  return {
    feasible: dropMask === 0 && addSolid === -1,
    dropMask,
    addSolid,
    maxSi,
  };
}

/**
 * Solve the fixed-activity-coefficient equilibrium problem with full KKT
 * complementary slackness on all candidate solids:
 *   - Active solid s: `0 <= frac_s <= 1` and `SI_s = 0`
 *   - Absent solid s: `frac_s = 0` and `SI_s <= 0`
 */
function solveFixedActivity(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  ph: number,
  warmPx?: Float64Array,
  warmMask?: number,
  warmFractions?: Float64Array,
): ActiveSetSolveOutcome {
  const { nMasters, nSolids, added } = sys;
  const { x, bestPx, bestFractions, activeIndices, siAll } = ws;

  const initGuess = (mask: number, nActive: number, useWarm: boolean): void => {
    for (let m = 0; m < nMasters; m++) {
      x[m] =
        useWarm && warmPx !== undefined && Number.isFinite(warmPx[m]!)
          ? warmPx[m]!
          : -Math.log10(added[m]!) + 1;
    }
    for (let a = 0; a < nActive; a++) {
      const s = activeIndices[a]!;
      const wf = useWarm && warmFractions !== undefined ? warmFractions[s]! : 0.5;
      x[nMasters + a] = wf > 1e-6 && wf < 1 - 1e-6 ? wf : 0.5;
    }
  };

  const saveBest = (mask: number, nActive: number): void => {
    for (let m = 0; m < nMasters; m++) bestPx[m] = x[m]!;
    bestFractions.fill(0);
    for (let a = 0; a < nActive; a++) {
      const s = activeIndices[a]!;
      bestFractions[s] = clamp(x[nMasters + a]!, 0, 1);
    }
    // Unused parameter kept explicit for symmetry
    void mask;
  };

  // Fast path: no solids at all
  if (nSolids === 0) {
    initGuess(0, 0, true);
    const out = runNewtonActiveSet(sys, ws, ph, 0);
    saveBest(0, 0);
    return { ...out, activeMask: 0 };
  }

  let totalIterations = 0;
  const visited = new Set<number>();
  let fallback: ActiveSetSolveOutcome | null = null;

  const tryMask = (mask: number, useWarm: boolean): { outcome: NewtonOutcome; kkt: ReturnType<typeof checkKktFeasible> } => {
    visited.add(mask);
    const nActive = loadActiveIndices(ws, nSolids, mask);
    initGuess(mask, nActive, useWarm);
    let outcome = runNewtonActiveSet(sys, ws, ph, nActive);
    totalIterations += outcome.iterations;
    // Retry cold from default starting point if warm start stalled
    if (!outcome.converged && useWarm) {
      initGuess(mask, nActive, false);
      outcome = runNewtonActiveSet(sys, ws, ph, nActive);
      totalIterations += outcome.iterations;
    }
    const kkt = checkKktFeasible(sys, ws, ph, mask, nActive);
    if (outcome.converged && kkt.feasible) {
      saveBest(mask, nActive);
    } else if (fallback === null || (outcome.converged && !fallback.converged)) {
      saveBest(mask, nActive);
      fallback = {
        converged: outcome.converged,
        iterations: totalIterations,
        norm: outcome.norm,
        activeMask: mask,
      };
    }
    return { outcome, kkt };
  };

  // Phase 1: KKT active-set pivot loop (starts from warmMask if given, else aqueous 0)
  let currentMask = warmMask !== undefined ? warmMask : 0;
  const maxPivots = Math.min(2 * nSolids + 4, 32);

  for (let pivot = 0; pivot < maxPivots; pivot++) {
    if (visited.has(currentMask)) break;
    const { outcome, kkt } = tryMask(currentMask, pivot === 0 && warmPx !== undefined);
    if (outcome.converged && kkt.feasible) {
      return {
        converged: true,
        iterations: totalIterations,
        norm: outcome.norm,
        activeMask: currentMask,
      };
    }

    if (outcome.converged) {
      let nextMask = currentMask;
      if (kkt.dropMask !== 0) {
        nextMask &= ~kkt.dropMask;
      } else if (kkt.addSolid >= 0) {
        // Activate all oversaturated solids at once when jumping from aqueous solve
        if (currentMask === 0) {
          for (let s = 0; s < nSolids; s++) {
            if (siAll[s]! > KKT_SI_TOL) nextMask |= 1 << s;
          }
        } else {
          nextMask |= 1 << kkt.addSolid;
        }
      }
      if (nextMask === currentMask) break;
      currentMask = nextMask;
    } else {
      // Stalled: if we started from a non-empty mask, try aqueous (0) to inspect SI
      if (currentMask !== 0 && !visited.has(0)) {
        currentMask = 0;
      } else {
        break;
      }
    }
  }

  // Phase 2: Exhaustive KKT subset search (largest subsets first, empty last) for nSolids <= 10
  if (nSolids <= 10) {
    const idx = new Int32Array(nSolids);
    for (let size = nSolids; size >= 1; size--) {
      for (let i = 0; i < size; i++) idx[i] = i;
      for (;;) {
        let mask = 0;
        for (let i = 0; i < size; i++) mask |= 1 << idx[i]!;
        if (!visited.has(mask)) {
          const { outcome, kkt } = tryMask(mask, false);
          if (outcome.converged && kkt.feasible) {
            return {
              converged: true,
              iterations: totalIterations,
              norm: outcome.norm,
              activeMask: mask,
            };
          }
        }
        let i = size - 1;
        while (i >= 0 && idx[i]! === nSolids - size + i) i--;
        if (i < 0) break;
        idx[i] = idx[i]! + 1;
        for (let j = i + 1; j < size; j++) idx[j] = idx[j - 1]! + 1;
      }
    }
    if (!visited.has(0)) {
      const { outcome, kkt } = tryMask(0, false);
      if (outcome.converged && kkt.feasible) {
        return {
          converged: true,
          iterations: totalIterations,
          norm: outcome.norm,
          activeMask: 0,
        };
      }
    }
  }

  return (
    fallback ?? {
      converged: false,
      iterations: totalIterations,
      norm: Infinity,
      activeMask: 0,
    }
  );
}

interface HomotopyState {
  px: Float64Array;
  fractions: Float64Array;
  activeMask: number;
  ionicStrength: number;
  valid: boolean;
}

function computeIonicStrengthAndCharge(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  ph: number,
  logGammaH: number,
): { ionicStrength: number; chargeBalance: number } {
  const { nSpecies, spCharge } = sys;
  const { spLogC } = ws;

  const hConc = 10 ** (-ph - logGammaH);
  let iSum = hConc; // z = +1, z^2 = 1
  let chargeSum = hConc;

  for (let sp = 0; sp < nSpecies; sp++) {
    const z = spCharge[sp]!;
    if (z === 0) continue;
    const lc = spLogC[sp]!;
    if (lc < -300) continue;
    const c = 10 ** lc;
    iSum += c * z * z;
    chargeSum += c * z;
  }

  return { ionicStrength: 0.5 * iSum, chargeBalance: chargeSum };
}

function solveCompiledAtPh(
  sys: CompiledSystem,
  ws: SolverWorkspace,
  ph: number,
  homotopy?: HomotopyState,
): SpeciationResult {
  const { nMasters, nSpecies, nSolids, activityModel, temperatureC } = sys;

  let ionicStrength =
    activityModel === 'ideal'
      ? 0
      : homotopy?.valid
        ? homotopy.ionicStrength
        : 0;
  let logGammaH = updateActivityCoefficients(sys, ws, ionicStrength);

  let solveOut: ActiveSetSolveOutcome;
  let totalIters = 0;

  if (activityModel === 'ideal') {
    solveOut = solveFixedActivity(
      sys,
      ws,
      ph,
      homotopy?.valid ? homotopy.px : undefined,
      homotopy?.valid ? homotopy.activeMask : undefined,
      homotopy?.valid ? homotopy.fractions : undefined,
    );
    totalIters = solveOut.iterations;
  } else {
    // Damped outer fixed-point iteration on ionic strength I
    const maxOuter = 50;
    let outerConverged = false;
    let prevDiff = Infinity;
    let omega = 0.65;

    let curWarmPx = homotopy?.valid ? homotopy.px : undefined;
    let curWarmMask = homotopy?.valid ? homotopy.activeMask : undefined;
    let curWarmFracs = homotopy?.valid ? homotopy.fractions : undefined;
    const outerPxBuf = new Float64Array(nMasters);
    const outerFracBuf = new Float64Array(nSolids);

    solveOut = { converged: false, iterations: 0, norm: Infinity, activeMask: 0 };

    for (let outer = 0; outer < maxOuter; outer++) {
      logGammaH = updateActivityCoefficients(sys, ws, ionicStrength);
      solveOut = solveFixedActivity(sys, ws, ph, curWarmPx, curWarmMask, curWarmFracs);
      totalIters += solveOut.iterations;
      if (!solveOut.converged) break;

      computeSpeciesLogC(sys, ws, ws.bestPx, ph);
      const { ionicStrength: calcI } = computeIonicStrengthAndCharge(sys, ws, ph, logGammaH);
      const diff = Math.abs(calcI - ionicStrength);
      const scale = Math.max(1, calcI);

      if (diff <= 1e-10 * scale) {
        ionicStrength = calcI;
        logGammaH = updateActivityCoefficients(sys, ws, ionicStrength);
        outerConverged = true;
        break;
      }

      if (diff > prevDiff * 0.9) {
        omega = Math.max(0.25, omega * 0.6);
      }
      prevDiff = diff;
      ionicStrength = (1 - omega) * ionicStrength + omega * calcI;

      outerPxBuf.set(ws.bestPx);
      outerFracBuf.set(ws.bestFractions);
      curWarmPx = outerPxBuf;
      curWarmMask = solveOut.activeMask;
      curWarmFracs = outerFracBuf;
    }

    if (!outerConverged && solveOut.converged) {
      solveOut = { ...solveOut, converged: false };
    }
  }

  // Final species concentrations, ionic strength, charge balance (including [H+]), and SIs
  computeSpeciesLogC(sys, ws, ws.bestPx, ph);
  computeAllSaturationIndices(sys, ws, ws.bestPx, ph);
  const { ionicStrength: finalI, chargeBalance } = computeIonicStrengthAndCharge(
    sys,
    ws,
    ph,
    logGammaH,
  );

  if (homotopy && solveOut.converged) {
    homotopy.px.set(ws.bestPx);
    homotopy.fractions.set(ws.bestFractions);
    homotopy.activeMask = solveOut.activeMask;
    homotopy.ionicStrength = finalI;
    homotopy.valid = true;
  }

  const free: Record<string, number> = {};
  for (let m = 0; m < nMasters; m++) {
    free[sys.masterIds[m]!] = 10 ** -ws.bestPx[m]!;
  }

  const concentrations: SpeciesConcentration[] = [];
  for (let sp = 0; sp < nSpecies; sp++) {
    const logC = ws.spLogC[sp]!;
    if (logC < -30) continue;
    concentrations.push({
      id: sys.spIds[sp]!,
      label: sys.spLabels[sp]!,
      charge: sys.spCharge[sp]!,
      logC,
      conc: 10 ** logC,
    });
  }
  concentrations.sort((a, b) => b.conc - a.conc);

  const solidsOut: SolidPhaseResult[] = new Array<SolidPhaseResult>(nSolids);
  for (let s = 0; s < nSolids; s++) {
    const present = (solveOut.activeMask & (1 << s)) !== 0;
    solidsOut[s] = {
      id: sys.solIds[s]!,
      present,
      precipitated: present ? ws.bestFractions[s]! * sys.solLimit[s]! : 0,
      saturationIndex: ws.siAll[s]!,
    };
  }

  const withinActivityRange =
    activityModel === 'ideal'
      ? true
      : activityModel === 'davies'
        ? finalI <= DAVIES_I_MAX
        : finalI <= EDEBYE_I_MAX;

  return {
    ph,
    converged: solveOut.converged,
    iterations: totalIters,
    residual: solveOut.norm,
    free,
    species: concentrations,
    solids: solidsOut,
    chargeBalance,
    ionicStrength: finalI,
    activityModel,
    temperatureC,
    withinActivityRange,
  };
}

/**
 * Speciate a multi-equilibrium aqueous solution at a fixed pH.
 *
 * Supports acid-base protonation, stepwise complexation (including H+/OH-
 * hydrolysis ligands), active-set solid precipitation (including metal
 * hydroxides such as Fe(OH)3, Cu(OH)2, Al(OH)3) with full KKT complementary
 * slackness, and optional Davies / Extended Debye-Hückel activity coupling.
 */
export function speciate(spec: SpeciateSpec): SpeciationResult {
  requireFinite(spec?.ph, 'ph');
  const ph = spec.ph;
  if (ph < -2 || ph > 16) fail('phOutOfRange', { ph });

  const sys = compileEquilibriumSystem(spec);
  const ws = createWorkspace(sys);
  return solveCompiledAtPh(sys, ws, ph);
}

/**
 * Sweep aqueous speciation across a sequence of pH values, compiling the
 * stoichiometry matrices once and using homotopy warm-start across consecutive
 * pH points.
 */
export function speciationSweep(
  spec: SpeciationSweepSpec,
  pHValues: ReadonlyArray<number>,
): SpeciationResult[] {
  if (!Array.isArray(pHValues) || pHValues.length === 0) {
    fail('pointsNotPositive', { points: Array.isArray(pHValues) ? pHValues.length : 0 });
  }
  if (pHValues.length > MAX_CURVE_POINTS) fail('curveTooManyPoints', { max: MAX_CURVE_POINTS });
  for (let i = 0; i < pHValues.length; i++) {
    const ph = pHValues[i];
    requireFinite(ph, 'ph');
    if (ph < -2 || ph > 16) fail('phOutOfRange', { ph });
  }

  const sys = compileEquilibriumSystem(spec);
  const ws = createWorkspace(sys);
  const homotopy: HomotopyState = {
    px: new Float64Array(sys.nMasters),
    fractions: new Float64Array(sys.nSolids),
    activeMask: 0,
    ionicStrength: 0,
    valid: false,
  };

  const results = new Array<SpeciationResult>(pHValues.length);
  for (let i = 0; i < pHValues.length; i++) {
    results[i] = solveCompiledAtPh(sys, ws, pHValues[i]!, homotopy);
  }
  return results;
}

/**
 * Exact closed-form pH at which a metal hydroxide `M(OH)_n` starts to
 * precipitate from a given total metal concentration:
 *
 *   [M][OH-]ⁿ = Ksp  ⇒  pOH = (pKsp + log10(total)) / n,  pH = pKw − pOH
 *
 * Returns `null` when the threshold lies outside `(phMin, phMax)`.
 */
export function hydroxidePrecipitationPh({
  ksp,
  total,
  n = 2,
  phMin = 0,
  phMax = 14,
  pKw = PKW,
}: HydroxidePrecipitationInput): number | null {
  requirePositive(total, 'concentration');
  requirePositive(ksp, 'ksp');
  requireFinite(phMin, 'phMin');
  requireFinite(phMax, 'phMax');
  requireFinite(pKw, 'pKw');
  if (!Number.isInteger(n) || n < 1) {
    fail('mustBePositive', { name: 'n', value: n });
  }
  if (!(phMax > phMin)) return null;

  const pKsp = -Math.log10(ksp);
  const pOH = (pKsp + Math.log10(total)) / n;
  const ph = pKw - pOH;

  if (!(ph > phMin && ph < phMax)) return null;
  return ph;
}

/* ==========================================================================
   Part 5: Built-in Literature Equilibrium Presets
   ========================================================================== */

export const EQUILIBRIUM_PRESETS: readonly EquilibriumPreset[] = [
  {
    id: 'agcl-water',
    label: { zh: 'AgCl 在水中', en: 'AgCl in water' },
    question: {
      zh: '氯化银在纯水里溶解多少？',
      en: 'How much silver chloride dissolves in pure water?',
    },
    source: 'Ksp(AgCl) = 1.8×10⁻¹⁰，25 °C（CRC Handbook）',
    spec: {
      ph: 7,
      components: [
        { id: 'Ag', charge: 1, total: 0.01, label: 'Ag⁺' },
        { id: 'Cl', charge: -1, total: 0.01, label: 'Cl⁻' },
      ],
      solids: [{ id: 'AgCl', logKsp: -9.75, ions: { Ag: 1, Cl: 1 } }],
    },
    check: { freeAg: 1.334e-5, unit: 'mol/L' },
  },
  {
    id: 'agcl-ammonia',
    label: { zh: 'AgCl 在氨水中', en: 'AgCl in ammonia' },
    question: {
      zh: '为什么氯化银溶于氨水？溶度积单独预测不了。',
      en: 'Why does silver chloride dissolve in ammonia? The solubility product alone cannot say.',
    },
    source: 'log K₁ = 3.24、log K₂ = 3.99 → log β₂ = 7.23（Ag⁺–NH₃，IUPAC，25 °C、I = 0）；NH₄⁺ pKa = 9.25',
    spec: {
      ph: 9.5,
      components: [
        { id: 'Ag', charge: 1, total: 0.1, label: 'Ag⁺' },
        { id: 'Cl', charge: -1, total: 0.1, label: 'Cl⁻' },
        {
          id: 'NH3',
          charge: 0,
          total: 1.0,
          label: 'NH₃',
          protonations: [{ n: 1, logK: 9.25, label: 'NH₄⁺' }],
        },
      ],
      complexes: [
        { id: 'AgNH3', metal: 'Ag', ligands: { NH3: 1 }, logK: 3.24, charge: 1, label: '[Ag(NH₃)]⁺', stepwise: [3.24] },
        { id: 'AgNH32', metal: 'Ag', ligands: { NH3: 2 }, logK: 3.24 + 3.99, charge: 1, label: '[Ag(NH₃)₂]⁺', stepwise: [3.24, 3.99] },
      ],
      solids: [{ id: 'AgCl', logKsp: -9.75, ions: { Ag: 1, Cl: 1 } }],
    },
    check: { freeAgBelow: 1e-7, solidPresent: true, unit: 'mol/L' },
  },
  {
    id: 'caco3-water',
    label: { zh: 'CaCO₃ 在水中', en: 'CaCO₃ in water' },
    question: {
      zh: '碳酸钙的溶解度，以及碳酸根水解带来的耦合。',
      en: 'The solubility of calcium carbonate, and the coupling its anion brings.',
    },
    source: 'Ksp(CaCO₃, 方解石) = 3.3×10⁻⁹（25 °C）；H₂CO₃ pKa₁ = 6.35、pKa₂ = 10.33',
    spec: {
      ph: 7,
      components: [
        { id: 'Ca', charge: 2, total: 0.01, label: 'Ca²⁺' },
        {
          id: 'CO3',
          charge: -2,
          total: 0.01,
          label: 'CO₃²⁻',
          protonations: [
            { n: 1, logK: 10.33, label: 'HCO₃⁻' },
            { n: 2, logK: 10.33 + 6.35, label: 'H₂CO₃' },
          ],
        },
      ],
      solids: [{ id: 'CaCO3', logKsp: -8.48, ions: { Ca: 1, CO3: 1 } }],
    },
    check: { freeCaAbove: 1e-5, unit: 'mol/L' },
  },
  {
    id: 'cu-ammonia',
    label: { zh: 'Cu²⁺ 与氨的逐级络合', en: 'Stepwise complexation of Cu²⁺ with ammonia' },
    question: {
      zh: '铜氨溶液的蓝色为什么随 pH 加深？四个络合物各占多少？',
      en: 'Why does the copper-ammine colour deepen with pH? How much of each of the four complexes is present?',
    },
    source: 'log K₁…K₄ = 4.13、3.48、2.87、2.11（Cu²⁺–NH₃，25 °C）；NH₄⁺ pKa = 9.25',
    spec: {
      ph: 10,
      components: [
        { id: 'Cu', charge: 2, total: 0.01, label: 'Cu²⁺' },
        {
          id: 'NH3',
          charge: 0,
          total: 0.2,
          label: 'NH₃',
          protonations: [{ n: 1, logK: 9.25, label: 'NH₄⁺' }],
        },
      ],
      complexes: [
        { id: 'CuNH3', metal: 'Cu', ligands: { NH3: 1 }, logK: 4.13, charge: 2, label: '[Cu(NH₃)]²⁺', stepwise: [4.13] },
        { id: 'CuNH32', metal: 'Cu', ligands: { NH3: 2 }, logK: 4.13 + 3.48, charge: 2, label: '[Cu(NH₃)₂]²⁺', stepwise: [4.13, 3.48] },
        { id: 'CuNH33', metal: 'Cu', ligands: { NH3: 3 }, logK: 4.13 + 3.48 + 2.87, charge: 2, label: '[Cu(NH₃)₃]²⁺', stepwise: [4.13, 3.48, 2.87] },
        { id: 'CuNH34', metal: 'Cu', ligands: { NH3: 4 }, logK: 4.13 + 3.48 + 2.87 + 2.11, charge: 2, label: '[Cu(NH₃)₄]²⁺', stepwise: [4.13, 3.48, 2.87, 2.11] },
      ],
    },
    check: { dominantSpecies: 'CuNH34', unit: '' },
  },
];

/** Look an equilibrium preset up by id, or `undefined`. */
export function presetById(id: string): EquilibriumPreset | undefined {
  return EQUILIBRIUM_PRESETS.find((p) => p.id === id);
}
