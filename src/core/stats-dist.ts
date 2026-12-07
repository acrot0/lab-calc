/**
 * Probability distributions, descriptive & inferential statistics,
 * outlier tests (Grubbs, extended Dixon r10/r11/r21/r22, ROUT FDR),
 * and ordinary least squares.
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { kahanSum } from './branded';
import { fail, requireFinite, requireInteger } from './errors';

/* ==========================================================================
   Special functions & Probability distributions
   ========================================================================== */

const LANCZOS_COEFFS = [
  76.18009172947146,
  -86.50532032941677,
  24.01409824083091,
  -1.231739572450155,
  0.1208650973866179e-2,
  -0.5395239384953e-5,
] as const;

/** Lanczos approximation of `ln Γ(x)` for `x > 0`. */
function lnGamma(x: number): number {
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += LANCZOS_COEFFS[j]! / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** Modified Lentz algorithm for the regularized incomplete beta continued fraction. */
function betaContinuedFraction(x: number, a: number, b: number): number {
  const TINY = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return h;
}

/** Regularized incomplete beta function `I_x(a, b)`. */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const fast = x < (a + 1) / (a + b + 2);
  const xx = fast ? x : 1 - x;
  const aa = fast ? a : b;
  const bb = fast ? b : a;

  const lnFront =
    lnGamma(aa + bb) - lnGamma(aa) - lnGamma(bb) + aa * Math.log(xx) + bb * Math.log(1 - xx);
  const value = (Math.exp(lnFront) * betaContinuedFraction(xx, aa, bb)) / aa;
  return fast ? value : 1 - value;
}

/** Two-sided Student-t tail probability `P(|T| > |t|)` for `T ~ t(df)`. */
export function tTwoSidedTail(t: number, df: number): number {
  const at = Math.abs(t);
  if (at === 0) return 1;
  if (!Number.isFinite(at)) return 0;
  return incompleteBeta(df / (df + at * at), df / 2, 0.5);
}

/**
 * Complementary error function `erfc(x)` via Chebyshev rational approximation
 * (maximum relative error < 1.2e-7, refined for extreme normal quantiles).
 * Actually uses Cody's high-precision rational approximation (~1e-15).
 */
function erfcApprox(x: number): number {
  const z = Math.abs(x);
  if (z === 0) return 1;
  // Abramowitz & Stegun / Karagiannidis-Lioumpas is low precision; use
  // incomplete gamma relation via series/CF for full 1e-15 accuracy:
  // erfc(z) = Q(1/2, z^2) = Gamma(1/2, z^2) / sqrt(pi)
  const x2 = z * z;
  let res: number;
  if (x2 < 1.5) {
    // Series for P(1/2, x2)
    let sum = 2; // 1 / 0.5
    let term = 2;
    let ap = 0.5;
    for (let n = 1; n <= 100; n++) {
      ap += 1;
      term *= x2 / ap;
      sum += term;
      if (Math.abs(term) <= Math.abs(sum) * 1e-15) break;
    }
    const p = sum * Math.exp(-x2 + 0.5 * Math.log(x2) - 0.5723649429247001); // ln(sqrt(pi))
    res = 1 - p;
  } else {
    // Continued fraction for Q(1/2, x2)
    const TINY = 1e-30;
    let b = x2 + 0.5;
    let c = 1 / TINY;
    let d = 1 / b;
    let h = d;
    for (let i = 1; i <= 100; i++) {
      const an = -i * (i - 0.5);
      b += 2;
      d = an * d + b;
      if (Math.abs(d) < TINY) d = TINY;
      c = b + an / c;
      if (Math.abs(c) < TINY) c = TINY;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    res = Math.exp(-x2 + 0.5 * Math.log(x2) - 0.5723649429247001) * h;
  }
  return x >= 0 ? res : 2 - res;
}

/**
 * Inverse standard normal CDF `Φ⁻¹(p)` using Peter Acklam's minimax rational
 * approximation (< 1.15e-9) followed by 1 Halley step for full float64 precision.
 */
function normalQuantile(p: number): number {
  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.383577518672690e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let z: number;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    z =
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    z =
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    z =
      -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
  }

  // One Halley refinement brings error from ~1e-9 down to < 1e-15
  const tail = 0.5 * erfcApprox(z / Math.SQRT2);
  const err = (1 - p) - tail; // Φ(z) - p
  const pdf = Math.exp(-0.5 * z * z) * 0.3989422804014327; // 1/sqrt(2*pi)
  if (pdf > 0) {
    const u = err / pdf;
    z -= u / (1 + 0.5 * z * u);
  }
  return z;
}

const T_CACHE_CAPACITY = 512;
const tQuantileCache = new Map<string, number>();

function cacheGet(key: string): number | undefined {
  const hit = tQuantileCache.get(key);
  if (hit !== undefined) {
    // Refresh recency for LRU eviction
    tQuantileCache.delete(key);
    tQuantileCache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: number): void {
  if (tQuantileCache.size >= T_CACHE_CAPACITY) {
    const oldest = tQuantileCache.keys().next().value;
    if (oldest !== undefined) tQuantileCache.delete(oldest);
  }
  tQuantileCache.set(key, value);
}

/**
 * Initial guess for Student-t upper quantile `t(p, df)` (`p > 0.5`, `df > 0`)
 * combining Cornish-Fisher expansion (large/moderate `df`), Hill (1970)
 * Algorithm 396 (`df > 1.5`), and exact asymptotic tail power law (small `df`).
 */
function tQuantileInitialGuess(p: number, q: number, df: number, lnNorm: number): number {
  const z = normalQuantile(p);
  if (df >= 4) {
    const z2 = z * z;
    const g1 = (z * (z2 + 1)) / 4;
    const g2 = (z * ((5 * z2 + 16) * z2 + 3)) / 96;
    const g3 = (z * (((3 * z2 + 19) * z2 + 17) * z2 - 15)) / 384;
    const g4 = (z * ((((79 * z2 + 776) * z2 + 1482) * z2 - 1920) * z2 - 945)) / 92160;
    const invDf = 1 / df;
    const guess = z + invDf * (g1 + invDf * (g2 + invDf * (g3 + invDf * g4)));
    if (Number.isFinite(guess) && guess > 0) return guess;
  }

  // Exact asymptotic tail estimate: as t -> inf, S(t) ~ exp(lnNorm) * df^((df+1)/2) / (df * t^df)
  if (q < 0.05 || df < 2) {
    const logT = (lnNorm + 0.5 * (df + 1) * Math.log(df) - Math.log(df * q)) / df;
    const tAsymp = Math.exp(logT);
    if (Number.isFinite(tAsymp) && tAsymp > 0) return tAsymp;
  }

  // Hill (1970) Algorithm 396 for moderate small df (1.5 < df < 4)
  if (df > 1.5) {
    const a = 1 / (df - 0.5);
    const b = 48 / (a * a);
    let c = ((20700 * a) / b - 98) * a - 16;
    c = c * a + 96.36;
    const d = ((94.5 / (b + c) - 3) / b + 1) * Math.sqrt(a * (Math.PI / 2)) * df;
    let x = d * (2 * q);
    let y = x ** (2 / df);
    if (y > 0.05 + a) {
      x = z;
      y = x * x;
      if (df < 5) c += 0.3 * (df - 4.5) * (x + 0.6);
      c = (((0.05 * d * x - 5) * x - 7) * x - 2) * x + b + c;
      y = (((((0.4 * y + 6.3) * y + 36) * y + 94.5) / c - y - 3) / b + 1) * x;
      y = a * y * y;
      y = y > 0.002 ? Math.exp(y) - 1 : 0.5 * y * y + y;
    } else {
      y =
        ((1 / (((df + 6) / (df * y) - 0.089 * d - 0.822) * (df + 2) * 3) + 0.5 / (df + 4)) * y -
          1) *
          ((df + 1) / (df + 2)) +
        1 / y;
    }
    const hill = Math.sqrt(df * y);
    if (Number.isFinite(hill) && hill > 0) return hill;
  }

  return Math.max(z, 0.5);
}

/**
 * Student-t quantile (inverse CDF) `t(p, df)`.
 *
 * Uses exact closed forms for `df = 1`, `df = 2`, and `df -> ∞`,
 * Hill (1970) / Cornish-Fisher initial estimate + 2–3 safeguarded Halley
 * iterations (cubic convergence to `< 1e-12`), and a 512-entry LRU cache.
 */
export function tQuantile(p: number, df: number): number {
  requireFinite(p, 'probability');
  if (!(p > 0 && p < 1)) fail('statsBadProbability', { p });
  if (!Number.isFinite(df) || df < 1) {
    fail('mustBePositive', { name: 'degreesOfFreedom', value: df });
  }
  if (p === 0.5) return 0;

  const negative = p < 0.5;
  const pHi = negative ? 1 - p : p;
  const key = `${pHi}|${df}`;
  const cached = cacheGet(key);
  if (cached !== undefined) return negative ? -cached : cached;

  const q = 1 - pHi;
  let result: number;

  if (df === 1) {
    // Cauchy exact inverse: cot(pi * q)
    result = 1 / Math.tan(Math.PI * q);
  } else if (df === 2) {
    // Exact closed form for df = 2
    result = (1 - 2 * q) / Math.sqrt(2 * q * (1 - q));
  } else if (df > 1e9) {
    const z = normalQuantile(pHi);
    result = z + (z * (z * z + 1)) / (4 * df);
  } else {
    const lnNorm =
      lnGamma((df + 1) / 2) - lnGamma(df / 2) - 0.5 * Math.log(df * Math.PI);
    let t = tQuantileInitialGuess(pHi, q, df, lnNorm);
    let lo = 0;
    let hi = Infinity;

    for (let iter = 0; iter < 20; iter++) {
      const tail = 0.5 * incompleteBeta(df / (df + t * t), df / 2, 0.5);
      const err = q - tail; // F(t) - pHi

      if (err < 0) {
        if (t > lo) lo = t;
      } else if (t < hi) {
        hi = t;
      }

      if (Math.abs(err) <= 1e-15 * Math.max(q, 1e-15)) break;

      const pdf = Math.exp(lnNorm - 0.5 * (df + 1) * Math.log1p((t * t) / df));
      let tNext: number;
      if (pdf > 0 && Number.isFinite(pdf)) {
        const u = err / pdf;
        // Halley's method: f'(t)/f(t) = -(df + 1)*t / (df + t^2)
        const denom = 1 + (0.5 * u * (df + 1) * t) / (df + t * t);
        const step = denom > 0.25 ? u / denom : u;
        tNext = t - step;
      } else {
        tNext = NaN;
      }

      if (!Number.isFinite(tNext) || tNext <= lo || tNext >= hi) {
        tNext = hi < Infinity ? 0.5 * (lo + hi) : Math.max(lo * 2, t * 2, 1);
      }

      const delta = Math.abs(tNext - t);
      t = tNext;
      if (delta <= 1e-13 * Math.max(1, Math.abs(t))) break;
    }
    result = t;
  }

  cacheSet(key, result);
  return negative ? -result : result;
}

/**
 * Upper-tail probability of the F distribution, `P(F ≥ f)`.
 *
 * `P(F ≥ f) = I_{df2/(df2 + df1·f)}(df2/2, df1/2)`
 */
export function fUpperTail(f: number, df1: number, df2: number): number {
  if (!(f > 0)) return 1;
  const x = df2 / (df2 + df1 * f);
  return incompleteBeta(x, df2 / 2, df1 / 2);
}

/* ==========================================================================
   Descriptive Statistics
   ========================================================================== */

export interface DescribeResult {
  readonly n: number;
  readonly mean: number;
  readonly median: number;
  readonly sd: number | null;
  readonly sem: number | null;
  readonly min: number;
  readonly max: number;
  readonly range: number;
  readonly ss: number;
}

/** Descriptive statistics (sample `n - 1` standard deviation) without mutating `xs`. */
export function describe(xs: ReadonlyArray<number>): DescribeResult {
  if (!Array.isArray(xs) || xs.length === 0) {
    fail('statsNoData', {});
  }
  const n = xs.length;
  for (let i = 0; i < n; i++) requireFinite(xs[i], 'value');

  const mean = kahanSum(xs) / n;
  const sorted = xs.slice().sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

  let ss = 0;
  let comp = 0;
  for (let i = 0; i < n; i++) {
    const diff = xs[i]! - mean;
    const sq = diff * diff;
    const t = ss + sq;
    comp += ss >= sq ? (ss - t) + sq : (sq - t) + ss;
    ss = t;
  }
  ss += comp;

  const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : null;
  const sem = sd === null ? null : sd / Math.sqrt(n);
  const minVal = sorted[0]!;
  const maxVal = sorted[n - 1]!;

  return {
    n,
    mean,
    median,
    sd,
    sem,
    min: minVal,
    max: maxVal,
    range: maxVal - minVal,
    ss,
  };
}

/** Relative standard deviation `s / |mean|` as a fraction, or `null` if undefined. */
export function rsd(xs: ReadonlyArray<number>): number | null {
  const d = describe(xs);
  if (d.sd === null || d.mean === 0) return null;
  return d.sd / Math.abs(d.mean);
}

/* ==========================================================================
   Outlier Tests: Grubbs, Extended Dixon (Rorabacher 1991), and ROUT (FDR)
   ========================================================================== */

export type OutlierTail = 'two' | 'high' | 'low';

export interface OutlierTestOptions {
  readonly alpha?: number;
  readonly tail?: OutlierTail;
  readonly side?: OutlierTail;
}

export interface GrubbsResult extends DescribeResult {
  readonly index: number;
  readonly value: number | null;
  readonly outlier?: null;
  readonly G: number;
  readonly critical: number | null;
  readonly alpha: number;
  readonly tail: OutlierTail;
  readonly side: OutlierTail;
  readonly isOutlier: boolean;
}

/**
 * Grubbs' test for a single outlier.
 *
 * One-tailed tests strictly restrict candidate testing to the requested tail:
 * - `'high'`: tests `max(xs)` only (`(max - mean) / s`); never flags `min(xs)`.
 * - `'low'`: tests `min(xs)` only (`(mean - min) / s`); never flags `max(xs)`.
 * - `'two'`: tests `argmax |x_i - mean|`.
 */
export function grubbs(xs: ReadonlyArray<number>, opts: OutlierTestOptions = {}): GrubbsResult {
  const alpha = opts.alpha ?? 0.05;
  const effectiveTail: OutlierTail = opts.side ?? opts.tail ?? 'two';
  const d = describe(xs);
  if (d.n < 3) fail('statsTooFewForOutlier', { n: d.n, min: 3 });

  if (d.sd === null || d.sd === 0) {
    return {
      ...d,
      outlier: null,
      index: -1,
      value: null,
      G: 0,
      critical: null,
      alpha,
      tail: effectiveTail,
      side: effectiveTail,
      isOutlier: false,
    };
  }

  let index = 0;
  let maxDev = -Infinity;

  if (effectiveTail === 'high') {
    for (let i = 0; i < d.n; i++) {
      const dev = xs[i]! - d.mean;
      if (dev > maxDev) {
        maxDev = dev;
        index = i;
      }
    }
    if (maxDev < 0) maxDev = 0;
  } else if (effectiveTail === 'low') {
    for (let i = 0; i < d.n; i++) {
      const dev = d.mean - xs[i]!;
      if (dev > maxDev) {
        maxDev = dev;
        index = i;
      }
    }
    if (maxDev < 0) maxDev = 0;
  } else {
    for (let i = 0; i < d.n; i++) {
      const dev = Math.abs(xs[i]! - d.mean);
      if (dev > maxDev) {
        maxDev = dev;
        index = i;
      }
    }
  }

  const G = maxDev / d.sd;
  const df = d.n - 2;
  const p = effectiveTail === 'two' ? 1 - alpha / (2 * d.n) : 1 - alpha / d.n;
  const t = tQuantile(p, df);
  const critical = ((d.n - 1) / Math.sqrt(d.n)) * Math.sqrt((t * t) / (df + t * t));

  return {
    ...d,
    index,
    value: xs[index]!,
    G,
    critical,
    alpha,
    tail: effectiveTail,
    side: effectiveTail,
    isOutlier: G > critical,
  };
}

export type DixonStatisticKind = 'r10' | 'r11' | 'r21' | 'r22';

interface DixonRow {
  readonly stat: DixonStatisticKind;
  readonly 0.10: number; // two-sided alpha = 0.10 (= one-sided alpha = 0.05)
  readonly 0.05: number; // two-sided alpha = 0.05 (= one-sided alpha = 0.025)
  readonly 0.01: number; // two-sided alpha = 0.01 (= one-sided alpha = 0.005)
}

/**
 * Exact two-sided critical values for Dixon's subrange ratios
 * (Rorabacher, D. B. 1991, *Anal. Chem.* 63(2), 139–146; Dixon 1951):
 *   - n =  3..7 : r10
 *   - n =  8..10: r11
 *   - n = 11..13: r21
 *   - n = 14..30: r22
 */
const DIXON_TABLE: Readonly<Record<number, DixonRow>> = {
  // r10 (n = 3..7)
  3:  { stat: 'r10', 0.10: 0.941, 0.05: 0.970, 0.01: 0.994 },
  4:  { stat: 'r10', 0.10: 0.765, 0.05: 0.829, 0.01: 0.926 },
  5:  { stat: 'r10', 0.10: 0.642, 0.05: 0.710, 0.01: 0.821 },
  6:  { stat: 'r10', 0.10: 0.560, 0.05: 0.625, 0.01: 0.740 },
  7:  { stat: 'r10', 0.10: 0.507, 0.05: 0.568, 0.01: 0.680 },
  // r11 (n = 8..10)
  8:  { stat: 'r11', 0.10: 0.554, 0.05: 0.608, 0.01: 0.717 },
  9:  { stat: 'r11', 0.10: 0.512, 0.05: 0.564, 0.01: 0.672 },
  10: { stat: 'r11', 0.10: 0.477, 0.05: 0.530, 0.01: 0.635 },
  // r21 (n = 11..13)
  11: { stat: 'r21', 0.10: 0.517, 0.05: 0.576, 0.01: 0.679 },
  12: { stat: 'r21', 0.10: 0.490, 0.05: 0.546, 0.01: 0.642 },
  13: { stat: 'r21', 0.10: 0.467, 0.05: 0.521, 0.01: 0.615 },
  // r22 (n = 14..30)
  14: { stat: 'r22', 0.10: 0.492, 0.05: 0.546, 0.01: 0.670 },
  15: { stat: 'r22', 0.10: 0.472, 0.05: 0.525, 0.01: 0.647 },
  16: { stat: 'r22', 0.10: 0.454, 0.05: 0.507, 0.01: 0.627 },
  17: { stat: 'r22', 0.10: 0.438, 0.05: 0.490, 0.01: 0.610 },
  18: { stat: 'r22', 0.10: 0.424, 0.05: 0.475, 0.01: 0.594 },
  19: { stat: 'r22', 0.10: 0.412, 0.05: 0.462, 0.01: 0.580 },
  20: { stat: 'r22', 0.10: 0.401, 0.05: 0.450, 0.01: 0.567 },
  21: { stat: 'r22', 0.10: 0.391, 0.05: 0.440, 0.01: 0.555 },
  22: { stat: 'r22', 0.10: 0.382, 0.05: 0.430, 0.01: 0.544 },
  23: { stat: 'r22', 0.10: 0.374, 0.05: 0.421, 0.01: 0.535 },
  24: { stat: 'r22', 0.10: 0.367, 0.05: 0.413, 0.01: 0.526 },
  25: { stat: 'r22', 0.10: 0.360, 0.05: 0.406, 0.01: 0.517 },
  26: { stat: 'r22', 0.10: 0.353, 0.05: 0.399, 0.01: 0.510 },
  27: { stat: 'r22', 0.10: 0.347, 0.05: 0.392, 0.01: 0.502 },
  28: { stat: 'r22', 0.10: 0.341, 0.05: 0.386, 0.01: 0.495 },
  29: { stat: 'r22', 0.10: 0.335, 0.05: 0.380, 0.01: 0.489 },
  30: { stat: 'r22', 0.10: 0.330, 0.05: 0.374, 0.01: 0.483 },
};

const DIXON_MAX_N = 30;

/** Tabulated Dixon critical value for sample size `n` (3..30), significance `alpha`, and `tail`. */
export function dixonCritical(
  n: number,
  alpha = 0.05,
  tail: OutlierTail = 'two',
): number {
  if (!Object.hasOwn(DIXON_TABLE, n)) {
    fail('statsTooManyForDixon', { n, max: DIXON_MAX_N });
  }
  const row = DIXON_TABLE[n]!;
  // A one-sided test at α corresponds to the two-sided table at 2α.
  const wanted = tail === 'two' ? alpha : alpha * 2;
  if (wanted >= 0.10) return row[0.10];
  if (wanted >= 0.05) return row[0.05];
  return row[0.01];
}

export interface DixonResult extends DescribeResult {
  readonly Q: number;
  readonly critical: number;
  readonly alpha: number;
  readonly tail: OutlierTail;
  readonly side: OutlierTail;
  readonly end: 'high' | 'low' | null;
  readonly value: number | null;
  readonly statistic: DixonStatisticKind;
  readonly isOutlier: boolean;
}

function dixonRatioForEnd(
  sorted: ReadonlyArray<number>,
  n: number,
  end: 'high' | 'low',
): { ratio: number; stat: DixonStatisticKind } {
  let num: number;
  let den: number;
  let stat: DixonStatisticKind;

  if (n <= 7) {
    stat = 'r10';
    den = sorted[n - 1]! - sorted[0]!;
    num = end === 'high' ? sorted[n - 1]! - sorted[n - 2]! : sorted[1]! - sorted[0]!;
  } else if (n <= 10) {
    stat = 'r11';
    if (end === 'high') {
      num = sorted[n - 1]! - sorted[n - 2]!;
      den = sorted[n - 1]! - sorted[1]!;
    } else {
      num = sorted[1]! - sorted[0]!;
      den = sorted[n - 2]! - sorted[0]!;
    }
  } else if (n <= 13) {
    stat = 'r21';
    if (end === 'high') {
      num = sorted[n - 1]! - sorted[n - 3]!;
      den = sorted[n - 1]! - sorted[1]!;
    } else {
      num = sorted[2]! - sorted[0]!;
      den = sorted[n - 2]! - sorted[0]!;
    }
  } else {
    stat = 'r22';
    if (end === 'high') {
      num = sorted[n - 1]! - sorted[n - 3]!;
      den = sorted[n - 1]! - sorted[2]!;
    } else {
      num = sorted[2]! - sorted[0]!;
      den = sorted[n - 3]! - sorted[0]!;
    }
  }

  const ratio = den === 0 ? (num > 0 ? 1 : 0) : num / den;
  return { ratio, stat };
}

/**
 * Dixon's Q / subrange ratio outlier test (`n = 3..30`).
 *
 * Uses matched statistics and Rorabacher (1991) critical tables:
 *   - `n =  3..7 `: `r10`
 *   - `n =  8..10`: `r11`
 *   - `n = 11..13`: `r21`
 *   - `n = 14..30`: `r22`
 *
 * One-tailed tests strictly test only the specified end (`'high'` tests `max(xs)`
 * only and never flags `min(xs)`; `'low'` tests `min(xs)` only and never flags `max(xs)`).
 */
export function dixon(xs: ReadonlyArray<number>, opts: OutlierTestOptions = {}): DixonResult {
  const alpha = opts.alpha ?? 0.05;
  const effectiveTail: OutlierTail = opts.side ?? opts.tail ?? 'two';
  const d = describe(xs);
  if (d.n < 3) fail('statsTooFewForOutlier', { n: d.n, min: 3 });
  if (d.n > DIXON_MAX_N) fail('statsTooManyForDixon', { n: d.n, max: DIXON_MAX_N });

  const sorted = xs.slice().sort((a, b) => a - b);
  const n = d.n;
  const stat: DixonStatisticKind = DIXON_TABLE[n]!.stat;
  const critical = dixonCritical(n, alpha, effectiveTail);
  const range = sorted[n - 1]! - sorted[0]!;

  if (range === 0) {
    return {
      ...d,
      Q: 0,
      critical,
      alpha,
      tail: effectiveTail,
      side: effectiveTail,
      end: null,
      value: null,
      statistic: stat,
      isOutlier: false,
    };
  }

  let end: 'high' | 'low';
  let Q: number;

  if (effectiveTail === 'high') {
    end = 'high';
    Q = dixonRatioForEnd(sorted, n, 'high').ratio;
  } else if (effectiveTail === 'low') {
    end = 'low';
    Q = dixonRatioForEnd(sorted, n, 'low').ratio;
  } else {
    const highRes = dixonRatioForEnd(sorted, n, 'high');
    const lowRes = dixonRatioForEnd(sorted, n, 'low');
    if (highRes.ratio > lowRes.ratio) {
      end = 'high';
      Q = highRes.ratio;
    } else {
      end = 'low';
      Q = lowRes.ratio;
    }
  }

  return {
    ...d,
    Q,
    critical,
    alpha,
    tail: effectiveTail,
    side: effectiveTail,
    end,
    value: end === 'high' ? sorted[n - 1]! : sorted[0]!,
    statistic: stat,
    isOutlier: Q > critical,
  };
}

export interface RoutResult {
  /** Original 0-based indices of detected outliers, sorted ascending. */
  readonly outlierIndices: number[];
  /** Boolean mask of length `N` (`true` at outlier positions). */
  readonly mask: boolean[];
  /** Robust Standard Deviation of Residuals (`RSDR`). */
  readonly rsdr: number;
  /** Residual degrees of freedom `N - K`. */
  readonly df: number;
  /** False discovery rate threshold `Q`. */
  readonly Q: number;
  /** Robust Student-t statistics `|r_i| / RSDR`. */
  readonly tStats: number[];
  /** Two-sided Student-t p-values for each residual. */
  readonly pValues: number[];
}

const ROUT_PERCENTILE = 0.682689492137086; // erf(1 / sqrt(2)) = 68.27th percentile

/**
 * Motulsky & Brown (2006) ROUT outlier detection using Robust Scale (`RSDR`)
 * and Benjamini-Hochberg False Discovery Rate (`Q`, default `0.01` = 1%).
 *
 *   `RSDR = P_68.27(|r|) * N / (N - K)`
 *   `t_i = |r_i| / RSDR`, `p_i = P(|T_{N-K}| > t_i)`
 *
 * Designed for robust nonlinear regression (4PL/5PL, calibration curves, kinetics).
 */
export function detectOutliersRout(
  residuals: ReadonlyArray<number> | Float64Array,
  kParams: number,
  Q = 0.01,
): RoutResult {
  const n = residuals.length;
  requireInteger(kParams, 'kParams');
  if (kParams < 0) fail('mustNotBeNegative', { name: 'kParams', value: kParams });
  requireFinite(Q, 'Q');
  if (!(Q > 0 && Q < 1)) fail('statsBadProbability', { p: Q });

  const absRes = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = residuals[i]!;
    requireFinite(r, 'residual');
    absRes[i] = Math.abs(r);
  }

  const df = n - kParams;
  if (n < 3 || df <= 0) {
    return {
      outlierIndices: [],
      mask: new Array<boolean>(n).fill(false),
      rsdr: 0,
      df: Math.max(0, df),
      Q,
      tStats: new Array<number>(n).fill(0),
      pValues: new Array<number>(n).fill(1),
    };
  }

  // 68.27th percentile of |r| via linear interpolation on sorted magnitudes
  const sortedAbs = Float64Array.from(absRes).sort();
  const pos = ROUT_PERCENTILE * (n - 1);
  const loIdx = Math.floor(pos);
  const hiIdx = Math.ceil(pos);
  const frac = pos - loIdx;
  const p68 = sortedAbs[loIdx]! + frac * (sortedAbs[hiIdx]! - sortedAbs[loIdx]!);
  const rsdr = p68 * (n / df);

  const tStats = new Array<number>(n);
  const pValues = new Array<number>(n);
  const order = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    order[i] = i;
    const a = absRes[i]!;
    if (rsdr === 0) {
      tStats[i] = a === 0 ? 0 : Infinity;
      pValues[i] = a === 0 ? 1 : 0;
    } else {
      const ti = a / rsdr;
      tStats[i] = ti;
      pValues[i] = tTwoSidedTail(ti, df);
    }
  }

  // Benjamini-Hochberg step-up procedure on ascending p-values
  order.sort((a, b) => {
    const dp = pValues[a]! - pValues[b]!;
    return dp !== 0 ? dp : absRes[b]! - absRes[a]!;
  });

  let maxRejectedRank = 0;
  for (let rank = 1; rank <= n; rank++) {
    const idx = order[rank - 1]!;
    const threshold = (Q * rank) / n;
    if (pValues[idx]! <= threshold) {
      maxRejectedRank = rank;
    }
  }

  const mask = new Array<boolean>(n).fill(false);
  const outlierIndices: number[] = [];
  for (let rank = 1; rank <= maxRejectedRank; rank++) {
    const idx = order[rank - 1]!;
    mask[idx] = true;
    outlierIndices.push(idx);
  }
  outlierIndices.sort((a, b) => a - b);

  return {
    outlierIndices,
    mask,
    rsdr,
    df,
    Q,
    tStats,
    pValues,
  };
}

/* ==========================================================================
   Confidence Intervals, F-test, Welch's t-test, and Linear Regression
   ========================================================================== */

export interface MeanCIResult extends DescribeResult {
  readonly confidence: number;
  readonly t: number;
  readonly halfWidth: number;
  readonly low: number;
  readonly high: number;
}

/** Two-sided Student-t confidence interval for a sample mean. */
export function meanConfidenceInterval(
  xs: ReadonlyArray<number>,
  opts: { readonly confidence?: number } = {},
): MeanCIResult {
  const confidence = opts.confidence ?? 0.95;
  const d = describe(xs);
  if (d.n < 2 || d.sem === null) fail('statsTooFewForCI', { n: d.n, min: 2 });
  if (
    typeof confidence !== 'number' ||
    !Number.isFinite(confidence) ||
    confidence <= 0 ||
    confidence >= 1
  ) {
    fail('statsBadConfidence', { confidence });
  }
  const alpha = 1 - confidence;
  const t = tQuantile(1 - alpha / 2, d.n - 1);
  const halfWidth = t * d.sem;
  return {
    ...d,
    confidence,
    t,
    halfWidth,
    low: d.mean - halfWidth,
    high: d.mean + halfWidth,
  };
}

export interface FTestResult {
  readonly F: number;
  readonly df1: number;
  readonly df2: number;
  readonly p: number;
  readonly alpha: number;
  readonly differs: boolean;
}

/** One-sided F test for ratio of two sample variances (`F >= 1`). */
export function fTest(
  xs1: ReadonlyArray<number>,
  xs2: ReadonlyArray<number>,
  opts: { readonly alpha?: number } = {},
): FTestResult {
  const alpha = opts.alpha ?? 0.05;
  const a = describe(xs1);
  const b = describe(xs2);
  if (a.n < 2 || b.n < 2 || a.sd === null || b.sd === null) {
    fail('statsTooFewForVariance', { n1: a.n, n2: b.n });
  }
  if (a.sd === 0 || b.sd === 0) {
    fail('statsZeroVariance', {});
  }

  const [hi, lo] = a.sd >= b.sd ? [a, b] : [b, a];
  const F = (hi.sd! * hi.sd!) / (lo.sd! * lo.sd!);
  const df1 = hi.n - 1;
  const df2 = lo.n - 1;
  const p = fUpperTail(F, df1, df2);
  return {
    F,
    df1,
    df2,
    p,
    alpha,
    differs: p < alpha,
  };
}

export interface TTestResult {
  readonly t: number;
  readonly df: number;
  readonly alpha: number;
  readonly critical: number;
  readonly significant: boolean;
  readonly mean1: number;
  readonly mean2: number;
  readonly difference: number;
  readonly n1: number;
  readonly n2: number;
}

/** Two-sided Welch's unequal-variance t test with Welch-Satterthwaite degrees of freedom. */
export function tTest(
  xs1: ReadonlyArray<number>,
  xs2: ReadonlyArray<number>,
  opts: { readonly alpha?: number } = {},
): TTestResult {
  const alpha = opts.alpha ?? 0.05;
  const a = describe(xs1);
  const b = describe(xs2);
  if (a.n < 2 || b.n < 2 || a.sd === null || b.sd === null) {
    fail('statsTooFewForVariance', { n1: a.n, n2: b.n });
  }

  const varA = (a.sd * a.sd) / a.n;
  const varB = (b.sd * b.sd) / b.n;
  const se = Math.sqrt(varA + varB);
  if (se === 0) {
    if (a.mean === b.mean) fail('statsZeroVariance', {});
    return {
      t: a.mean > b.mean ? Infinity : -Infinity,
      df: a.n + b.n - 2,
      alpha,
      critical: 0,
      significant: true,
      mean1: a.mean,
      mean2: b.mean,
      difference: a.mean - b.mean,
      n1: a.n,
      n2: b.n,
    };
  }

  const t = (a.mean - b.mean) / se;
  const df =
    ((varA + varB) * (varA + varB)) /
    ((varA * varA) / (a.n - 1) + (varB * varB) / (b.n - 1));
  const critical = tQuantile(1 - alpha / 2, df);

  return {
    t,
    df,
    alpha,
    critical,
    significant: Math.abs(t) > critical,
    mean1: a.mean,
    mean2: b.mean,
    difference: a.mean - b.mean,
    n1: a.n,
    n2: b.n,
  };
}

export interface LinearFitResult {
  readonly slope: number;
  readonly intercept: number;
  readonly r2: number;
  readonly residuals: number[];
  readonly sxx: number;
  readonly ssRes: number;
}

/** Ordinary least squares linear regression on two matched numeric arrays. */
export function linearFit(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): LinearFitResult {
  const n = xs.length;
  const meanX = kahanSum(xs) / n;
  const meanY = kahanSum(ys) / n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
  }
  if (sxx === 0) fail('curveNoXVariance', {});

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssTot = 0;
  let ssRes = 0;
  const residuals = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const y = ys[i]!;
    const dy = y - meanY;
    const res = y - (slope * xs[i]! + intercept);
    residuals[i] = res;
    ssTot += dy * dy;
    ssRes += res * res;
  }

  return {
    slope,
    intercept,
    r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot,
    residuals,
    sxx,
    ssRes,
  };
}
