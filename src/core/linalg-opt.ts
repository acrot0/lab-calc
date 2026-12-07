/**
 * Zero-allocation `Float64Array` numerical core:
 *   - Cholesky SPD decomposition & in-place solver (with optional regularization)
 *   - Partial-pivoting dense LU in-place solver
 *   - Flat-buffer Levenberg-Marquardt nonlinear least-squares optimizer
 *     with analytical/numerical Jacobian, bounds, scale-invariant convergence,
 *     cooperative abort, and multi-start bad-seed early pruning
 *   - Brent-Dekker & safeguarded Newton-Brent root finders
 *   - Deterministic xoshiro128** PRNG, Box-Muller normals, and correlated MC sampling
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { hypotSafe } from './branded';
import { fail, requireFinite } from './errors';

/* ==========================================================================
   Dense Cholesky SPD Decomposition & Solver
   ========================================================================== */

/**
 * Compute lower-triangular Cholesky factor `L` such that `L * L^T = A`
 * for a symmetric positive-definite `n × n` row-major matrix `A`.
 *
 * Strict SPD check (no regularization): returns `null` if `A` is asymmetric,
 * non-finite, or has any non-positive pivot. Ideal for validating uncertainty
 * correlation matrices and generating correlated JCGM 101 Monte Carlo draws.
 */
export function choleskyDecompose(
  A: Float64Array,
  n: number,
  outL?: Float64Array,
): Float64Array | null {
  if (n <= 0 || A.length < n * n) return null;
  const L = outL && outL.length >= n * n ? outL : new Float64Array(n * n);
  L.fill(0, 0, n * n);

  // Verify symmetry and finiteness
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    const diag = A[rowI + i]!;
    if (!Number.isFinite(diag) || diag <= 0) return null;
    for (let j = i + 1; j < n; j++) {
      const aij = A[rowI + j]!;
      const aji = A[j * n + i]!;
      if (!Number.isFinite(aij) || !Number.isFinite(aji)) return null;
      const scale = Math.max(1, Math.abs(aij), Math.abs(aji));
      if (Math.abs(aij - aji) > 1e-10 * scale) return null;
    }
  }

  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    for (let j = 0; j <= i; j++) {
      const rowJ = j * n;
      let sum = A[rowI + j]!;
      for (let k = 0; k < j; k++) {
        sum -= L[rowI + k]! * L[rowJ + k]!;
      }
      if (i === j) {
        if (!(sum > 0) || !Number.isFinite(sum)) return null;
        L[rowI + j] = Math.sqrt(sum);
      } else {
        L[rowI + j] = sum / L[rowJ + j]!;
      }
    }
  }
  return L;
}

/**
 * Factorize symmetric `A` (reading upper triangle `A[r*n + c]` for `r <= c`,
 * so both upper-only and full symmetric matrices work) into lower-triangular `L`
 * stored in the lower triangle of `A` (plus diagonal in `diagBuf`), leaving the
 * strict upper triangle untouched so diagonal regularization retries require
 * zero matrix copies.
 */
function factorLowerFromUpper(
  A: Float64Array,
  diagOrig: Float64Array,
  diagL: Float64Array,
  n: number,
  shift: number,
): boolean {
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    for (let j = 0; j < i; j++) {
      const rowJ = j * n;
      // Read strict upper entry A[j*n + i] (equals A[i*n + j] for full symmetric)
      let sum = A[rowJ + i]!;
      for (let k = 0; k < j; k++) {
        sum -= A[rowI + k]! * A[rowJ + k]!;
      }
      A[rowI + j] = sum / diagL[j]!;
    }
    let diagSum = diagOrig[i]! + shift;
    for (let k = 0; k < i; k++) {
      const lik = A[rowI + k]!;
      diagSum -= lik * lik;
    }
    if (!(diagSum > 0) || !Number.isFinite(diagSum)) return false;
    diagL[i] = Math.sqrt(diagSum);
  }
  return true;
}

/**
 * In-place symmetric positive-definite Cholesky solver `A * x = b`.
 *
 * Reads the upper triangle (`A[r*n + c]` for `r <= c`), so both upper-triangular
 * and full symmetric row-major `Float64Array` layouts are accepted. Writes the
 * lower Cholesky factor into the strict lower triangle of `A` and writes the
 * solution into `x`.
 *
 * - When `regularize` is `false` (default), performs a strict SPD check and
 *   returns `false` immediately if `A` is not SPD (also suitable for validating
 *   correlation matrices).
 * - When `regularize` is `true` (or a positive base shift `number`), falls back
 *   to progressive Tikhonov diagonal regularization if exact Cholesky fails.
 */
export function choleskySolveInPlace(
  A_upper_or_full: Float64Array,
  b: Float64Array,
  x: Float64Array,
  n: number,
  regularize: boolean | number = false,
): boolean {
  if (n <= 0 || A_upper_or_full.length < n * n || b.length < n || x.length < n) {
    return false;
  }

  // Backup original diagonal (O(n), tiny stack-like buffer) so retries never corrupt it
  const diagOrig = new Float64Array(n);
  const diagL = new Float64Array(n);
  let maxDiag = 0;
  for (let i = 0; i < n; i++) {
    const d = A_upper_or_full[i * n + i]!;
    if (!Number.isFinite(d)) return false;
    diagOrig[i] = d;
    const ad = Math.abs(d);
    if (ad > maxDiag) maxDiag = ad;
  }

  let ok = factorLowerFromUpper(A_upper_or_full, diagOrig, diagL, n, 0);

  if (!ok && regularize !== false) {
    const baseShift = typeof regularize === 'number' && regularize > 0
      ? regularize
      : 1e-12 * Math.max(1, maxDiag);
    let shift = baseShift;
    for (let attempt = 0; attempt < 8 && !ok; attempt++) {
      ok = factorLowerFromUpper(A_upper_or_full, diagOrig, diagL, n, shift);
      shift *= 10;
    }
  }

  if (!ok) return false;

  // Forward substitution: L * y = b (store y in x)
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    let sum = b[i]!;
    for (let k = 0; k < i; k++) {
      sum -= A_upper_or_full[rowI + k]! * x[k]!;
    }
    x[i] = sum / diagL[i]!;
  }

  // Back substitution: L^T * x = y
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i]!;
    for (let k = i + 1; k < n; k++) {
      sum -= A_upper_or_full[k * n + i]! * x[k]!;
    }
    const xi = sum / diagL[i]!;
    if (!Number.isFinite(xi)) return false;
    x[i] = xi;
  }

  return true;
}

/* ==========================================================================
   General Dense Partial-Pivoting LU Solver (Flat Float64Array)
   ========================================================================== */

/**
 * In-place partial-pivoting LU solver `A * x = b` on flat row-major `Float64Array`.
 *
 * Overwrites `A` with its LU factors and writes the solution into `x` without
 * mutating `b`. Pass an optional preallocated `perm` (`Int32Array(n)`) for
 * strictly zero heap allocation per call.
 *
 * Returns `false` if `A` is singular or non-finite.
 */
export function luSolveInPlace(
  A: Float64Array,
  b: Float64Array,
  x: Float64Array,
  n: number,
  perm?: Int32Array,
): boolean {
  if (n <= 0 || A.length < n * n || b.length < n || x.length < n) return false;

  const p = perm && perm.length >= n ? perm : new Int32Array(n);
  let maxEntry = 0;
  for (let i = 0; i < n; i++) {
    p[i] = i;
    const row = i * n;
    for (let j = 0; j < n; j++) {
      const a = Math.abs(A[row + j]!);
      if (!Number.isFinite(a)) return false;
      if (a > maxEntry) maxEntry = a;
    }
  }
  if (maxEntry === 0) return false;
  const pivotTol = 1e-15 * maxEntry;

  // Doolittle LU with partial pivoting
  for (let k = 0; k < n; k++) {
    let pivotRow = k;
    let pivotAbs = Math.abs(A[k * n + k]!);
    for (let i = k + 1; i < n; i++) {
      const cand = Math.abs(A[i * n + k]!);
      if (cand > pivotAbs) {
        pivotAbs = cand;
        pivotRow = i;
      }
    }
    if (pivotAbs <= pivotTol || !Number.isFinite(pivotAbs)) return false;

    if (pivotRow !== k) {
      const rowK = k * n;
      const rowP = pivotRow * n;
      for (let j = 0; j < n; j++) {
        const tmp = A[rowK + j]!;
        A[rowK + j] = A[rowP + j]!;
        A[rowP + j] = tmp;
      }
      const tmpP = p[k]!;
      p[k] = p[pivotRow]!;
      p[pivotRow] = tmpP;
    }

    const rowK = k * n;
    const diag = A[rowK + k]!;
    for (let i = k + 1; i < n; i++) {
      const rowI = i * n;
      const factor = A[rowI + k]! / diag;
      A[rowI + k] = factor;
      for (let j = k + 1; j < n; j++) {
        A[rowI + j] = A[rowI + j]! - factor * A[rowK + j]!;
      }
    }
  }

  // Forward substitution: L * y = P * b
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    let sum = b[p[i]!]!;
    for (let j = 0; j < i; j++) {
      sum -= A[rowI + j]! * x[j]!;
    }
    x[i] = sum;
  }

  // Back substitution: U * x = y
  for (let i = n - 1; i >= 0; i--) {
    const rowI = i * n;
    let sum = x[i]!;
    for (let j = i + 1; j < n; j++) {
      sum -= A[rowI + j]! * x[j]!;
    }
    const xi = sum / A[rowI + i]!;
    if (!Number.isFinite(xi)) return false;
    x[i] = xi;
  }

  return true;
}

/* ==========================================================================
   Levenberg-Marquardt Nonlinear Least-Squares Optimizer
   ========================================================================== */

export interface LMOptions {
  /** Primary initial parameter vector (length `p`). Never mutated. */
  readonly initial: ArrayLike<number>;
  /** Optional extra candidate initial vectors for multi-start global search. */
  readonly starts?: ReadonlyArray<ArrayLike<number>>;
  /** Number of residuals (`m`). */
  readonly residualCount: number;
  /** Fill `outR[0..m-1]` with residuals for `params[0..p-1]`. */
  readonly residuals: (params: Float64Array, outR: Float64Array) => void;
  /**
   * Optional analytical Jacobian: fill row-major `outJ[i*p + j] = ∂r_i / ∂params_j`.
   * Falls back to scaled forward finite differences if omitted.
   */
  readonly jacobian?: (params: Float64Array, outJ: Float64Array, currentR: Float64Array) => void;
  /** Optional per-parameter lower bounds (length `p`). */
  readonly lower?: ArrayLike<number>;
  /** Optional per-parameter upper bounds (length `p`). */
  readonly upper?: ArrayLike<number>;
  /** Relative step and SSE tolerance (default `1e-10`). */
  readonly tol?: number;
  /** Maximum iterations per start (default `200`). */
  readonly maxIter?: number;
  /** Initial damping factor `lambda` (default `1e-3`). */
  readonly lambdaInit?: number;
  /** Use Marquardt diagonal scaling `diag(J^T J)` (default `true`). */
  readonly marquardtScaling?: boolean;
  /** Cooperative cancellation callback (e.g. WebWorker abort check). */
  readonly isAborted?: () => boolean;
  /** Multi-start early pruning: check seed after this many iterations (default `12`). */
  readonly pruneAfterIter?: number;
  /** Multi-start early pruning: prune if `sse > bestSse * pruneFactor` (default `50`). */
  readonly pruneFactor?: number;
}

export interface LMResult {
  readonly params: Float64Array;
  readonly residuals: Float64Array;
  readonly sse: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly aborted: boolean;
  readonly covariance: Float64Array | null;
  readonly standardErrors: Float64Array | null;
}

function sumSquares(r: Float64Array, m: number): number {
  let sse = 0;
  for (let i = 0; i < m; i++) {
    const v = r[i]!;
    if (!Number.isFinite(v)) return Infinity;
    sse += v * v;
  }
  return sse;
}

function clampParams(
  x: Float64Array,
  p: number,
  lower?: ArrayLike<number>,
  upper?: ArrayLike<number>,
): void {
  if (lower) {
    for (let j = 0; j < p; j++) {
      const lo = lower[j]!;
      if (x[j]! < lo) x[j] = lo;
    }
  }
  if (upper) {
    for (let j = 0; j < p; j++) {
      const hi = upper[j]!;
      if (x[j]! > hi) x[j] = hi;
    }
  }
}

/**
 * Reusable flat-`Float64Array` Levenberg-Marquardt optimizer.
 *
 * Preallocates all working buffers once outside the optimization loop, uses
 * scale-invariant relative convergence (`||dx|| <= tol * (||x|| + 1e-12)` AND
 * `dSSE / max(SSE, 1e-30) <= tol`), supports box bounds, analytical Jacobians,
 * cooperative cancellation, and multi-start bad-seed early pruning.
 */
export function levenbergMarquardt(opts: LMOptions): LMResult {
  const p = opts.initial.length;
  const m = opts.residualCount;
  if (p <= 0 || m <= 0) {
    fail('mustBePositive', { name: 'dimensions', value: Math.min(p, m) });
  }

  const tol = opts.tol ?? 1e-10;
  const maxIter = opts.maxIter ?? 200;
  const lambdaInit = opts.lambdaInit ?? 1e-3;
  const marquardtScaling = opts.marquardtScaling ?? true;
  const pruneAfterIter = opts.pruneAfterIter ?? 12;
  const pruneFactor = opts.pruneFactor ?? 50;
  const { residuals: evalResiduals, jacobian: evalJacobian, lower, upper, isAborted } = opts;

  // All scratch buffers allocated ONCE for all starts & iterations
  const x = new Float64Array(p);
  const xTrial = new Float64Array(p);
  const dx = new Float64Array(p);
  const r = new Float64Array(m);
  const rTrial = new Float64Array(m);
  const rPerturb = new Float64Array(m);
  const J = new Float64Array(m * p);
  const jtj = new Float64Array(p * p);
  const H = new Float64Array(p * p);
  const g = new Float64Array(p);

  const bestX = new Float64Array(p);
  const bestR = new Float64Array(m);
  let bestSse = Infinity;
  let bestIterations = 0;
  let bestConverged = false;
  let aborted = false;

  const computeJacobian = (params: Float64Array, currentR: Float64Array): void => {
    if (evalJacobian) {
      evalJacobian(params, J, currentR);
      return;
    }
    const eps = 1.4901161193847656e-8; // sqrt(Number.EPSILON)
    for (let j = 0; j < p; j++) {
      const orig = params[j]!;
      let h = eps * Math.max(1, Math.abs(orig));
      if (upper && orig + h > upper[j]!) h = -h;
      if (lower && orig + h < lower[j]!) h = Math.abs(h);
      params[j] = orig + h;
      evalResiduals(params, rPerturb);
      params[j] = orig;
      const invH = 1 / h;
      for (let i = 0; i < m; i++) {
        J[i * p + j] = (rPerturb[i]! - currentR[i]!) * invH;
      }
    }
  };

  const formNormalEquations = (): void => {
    // Upper triangle of J^T J and g = -J^T r
    jtj.fill(0);
    g.fill(0);
    for (let i = 0; i < m; i++) {
      const rowJ = i * p;
      const ri = r[i]!;
      for (let j = 0; j < p; j++) {
        const Jij = J[rowJ + j]!;
        g[j] = g[j]! - Jij * ri;
        const rowH = j * p;
        for (let k = j; k < p; k++) {
          jtj[rowH + k] = jtj[rowH + k]! + Jij * J[rowJ + k]!;
        }
      }
    }
  };

  const candidates: ArrayLike<number>[] = [opts.initial];
  if (opts.starts) {
    for (let s = 0; s < opts.starts.length; s++) {
      candidates.push(opts.starts[s]!);
    }
  }

  for (let startIdx = 0; startIdx < candidates.length; startIdx++) {
    if (isAborted?.()) {
      aborted = true;
      break;
    }
    const seed = candidates[startIdx]!;
    for (let j = 0; j < p; j++) x[j] = seed[j]!;
    clampParams(x, p, lower, upper);

    evalResiduals(x, r);
    let sse = sumSquares(r, m);
    if (!Number.isFinite(sse)) continue;

    // Record seed immediately if it beats bestSse
    if (sse < bestSse) {
      bestSse = sse;
      bestX.set(x);
      bestR.set(r);
    }

    let lambda = lambdaInit;
    let converged = sse <= 1e-30;
    let iter = 0;
    let needJacobian = true;

    while (!converged && iter < maxIter) {
      if (isAborted?.()) {
        aborted = true;
        break;
      }
      // Early pruning for secondary starts that are far behind the incumbent best
      if (startIdx > 0 && iter === pruneAfterIter && bestSse < Infinity) {
        if (sse > bestSse * pruneFactor) break;
      }

      if (needJacobian) {
        computeJacobian(x, r);
        formNormalEquations();
        needJacobian = false;
      }

      // Copy upper triangle of jtj into H and add LM damping
      for (let j = 0; j < p; j++) {
        const row = j * p;
        for (let k = j; k < p; k++) {
          H[row + k] = jtj[row + k]!;
        }
        const diagScale = marquardtScaling ? Math.max(jtj[row + j]!, 1e-8) : 1;
        H[row + j] = jtj[row + j]! + lambda * diagScale;
      }

      iter++;
      const solved = choleskySolveInPlace(H, g, dx, p, false);
      if (!solved) {
        lambda *= 10;
        if (lambda > 1e14) break;
        continue;
      }

      for (let j = 0; j < p; j++) {
        xTrial[j] = x[j]! + dx[j]!;
      }
      clampParams(xTrial, p, lower, upper);
      // Actual clamped step for convergence check
      for (let j = 0; j < p; j++) {
        dx[j] = xTrial[j]! - x[j]!;
      }

      evalResiduals(xTrial, rTrial);
      const sseTrial = sumSquares(rTrial, m);

      if (sseTrial < sse) {
        const dSse = sse - sseTrial;
        const normX = hypotSafe(x);
        const normDx = hypotSafe(dx);
        const relStep = normDx <= tol * (normX + 1e-12);
        const relSse = dSse / Math.max(sse, 1e-30) <= tol;

        x.set(xTrial);
        r.set(rTrial);
        sse = sseTrial;
        lambda = Math.max(lambda * 0.3, 1e-12);
        needJacobian = true;

        if ((relStep && relSse) || sse <= 1e-30) {
          converged = true;
        }
      } else {
        lambda *= 5;
        if (lambda > 1e14) {
          // If step is already negligible, treat as converged at stationary point
          if (hypotSafe(dx) <= tol * (hypotSafe(x) + 1e-12)) {
            converged = true;
          }
          break;
        }
      }
    }

    if (sse < bestSse || (sse === bestSse && converged && !bestConverged)) {
      bestSse = sse;
      bestX.set(x);
      bestR.set(r);
      bestIterations = iter;
      bestConverged = converged;
    }
  }

  // Approximate parameter covariance matrix (J^T J)^-1 * s^2 when dof > 0
  let covariance: Float64Array | null = null;
  let standardErrors: Float64Array | null = null;
  const dof = m - p;
  if (dof > 0 && Number.isFinite(bestSse)) {
    computeJacobian(bestX, bestR);
    // Recompute J^T J at bestX
    jtj.fill(0);
    for (let i = 0; i < m; i++) {
      const rowJ = i * p;
      for (let j = 0; j < p; j++) {
        const Jij = J[rowJ + j]!;
        const rowH = j * p;
        for (let k = j; k < p; k++) {
          jtj[rowH + k] = jtj[rowH + k]! + Jij * J[rowJ + k]!;
        }
      }
    }
    const cov = new Float64Array(p * p);
    const eCol = new Float64Array(p);
    const colSol = new Float64Array(p);
    const s2 = bestSse / dof;
    let invOk = true;

    for (let col = 0; col < p; col++) {
      // Restore upper triangle into H
      for (let j = 0; j < p; j++) {
        const row = j * p;
        for (let k = j; k < p; k++) H[row + k] = jtj[row + k]!;
      }
      eCol.fill(0);
      eCol[col] = 1;
      if (!choleskySolveInPlace(H, eCol, colSol, p, false)) {
        invOk = false;
        break;
      }
      for (let row = 0; row < p; row++) {
        cov[row * p + col] = colSol[row]! * s2;
      }
    }

    if (invOk) {
      covariance = cov;
      const se = new Float64Array(p);
      for (let j = 0; j < p; j++) {
        const v = cov[j * p + j]!;
        se[j] = v > 0 ? Math.sqrt(v) : 0;
      }
      standardErrors = se;
    }
  }

  return {
    params: bestX,
    residuals: bestR,
    sse: bestSse,
    iterations: bestIterations,
    converged: bestConverged,
    aborted,
    covariance,
    standardErrors,
  };
}

/* ==========================================================================
   Root Finders: Brent-Dekker & Safeguarded Newton-Brent
   ========================================================================== */

/**
 * Brent-Dekker bracketed root finder on `[a, b]`.
 * Guaranteed convergence without derivatives; throws `CalcError('rootNotBracketed')`
 * if `f(a)` and `f(b)` have the same non-zero sign.
 */
export function brentRoot(
  f: (x: number) => number,
  a: number,
  b: number,
  tol = 1e-12,
  maxIter = 100,
): number {
  requireFinite(a, 'a');
  requireFinite(b, 'b');
  let x0 = a;
  let x1 = b;
  let f0 = f(x0);
  let f1 = f(x1);
  if (!Number.isFinite(f0) || !Number.isFinite(f1)) {
    fail('expressionNotFinite', {});
  }
  if (f0 === 0) return x0;
  if (f1 === 0) return x1;
  if ((f0 > 0 && f1 > 0) || (f0 < 0 && f1 < 0)) {
    fail('rootNotBracketed', { a, b });
  }

  let x2 = x1;
  let f2 = f1;
  let d = 0;
  let e = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    if ((f1 > 0 && f2 > 0) || (f1 < 0 && f2 < 0)) {
      x2 = x0;
      f2 = f0;
      d = x1 - x0;
      e = d;
    }
    if (Math.abs(f2) < Math.abs(f1)) {
      x0 = x1;
      x1 = x2;
      x2 = x0;
      f0 = f1;
      f1 = f2;
      f2 = f0;
    }

    const tol1 = 2 * Number.EPSILON * Math.abs(x1) + 0.5 * tol;
    const xm = 0.5 * (x2 - x1);
    if (Math.abs(xm) <= tol1 || f1 === 0) {
      return x1;
    }

    if (Math.abs(e) >= tol1 && Math.abs(f0) > Math.abs(f1)) {
      const s = f1 / f0;
      let p: number;
      let q: number;
      if (x0 === x2) {
        p = 2 * xm * s;
        q = 1 - s;
      } else {
        q = f0 / f2;
        const r = f1 / f2;
        p = s * (2 * xm * q * (q - r) - (x1 - x0) * (r - 1));
        q = (q - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      p = Math.abs(p);
      const min1 = 3 * xm * q - Math.abs(tol1 * q);
      const min2 = Math.abs(e * q);
      if (2 * p < (min1 < min2 ? min1 : min2)) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }

    x0 = x1;
    f0 = f1;
    if (Math.abs(d) > tol1) {
      x1 += d;
    } else {
      x1 += xm >= 0 ? tol1 : -tol1;
    }
    f1 = f(x1);
  }

  return x1;
}

/**
 * Safeguarded Newton-Brent root finder (`rtsafe`) with optional warm-start `x0`.
 *
 * `fAndDf(x)` returns `[f(x), f'(x)]`. Takes quadratically convergent Newton
 * steps whenever they remain strictly inside the active bracket and shrink the
 * step faster than bisection; otherwise falls back to bisection.
 */
export function newtonBrentRoot(
  fAndDf: (x: number) => readonly [number, number],
  a: number,
  b: number,
  x0?: number,
  tol = 1e-12,
  maxIter = 100,
): number {
  requireFinite(a, 'a');
  requireFinite(b, 'b');

  const [fa] = fAndDf(a);
  const [fb] = fAndDf(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) {
    fail('expressionNotFinite', {});
  }
  if (fa === 0) return a;
  if (fb === 0) return b;
  if ((fa > 0 && fb > 0) || (fa < 0 && fb < 0)) {
    fail('rootNotBracketed', { a, b });
  }

  // Orient the bracket so f(xl) < 0 and f(xh) > 0
  let xl = fa < 0 ? a : b;
  let xh = fa < 0 ? b : a;

  const loBound = Math.min(a, b);
  const hiBound = Math.max(a, b);
  let rts = x0 !== undefined && Number.isFinite(x0) && x0 > loBound && x0 < hiBound
    ? x0
    : 0.5 * (a + b);
  let dxOld = Math.abs(b - a);
  let dx = dxOld;

  let [fx, dfx] = fAndDf(rts);
  if (fx === 0) return rts;
  // Tighten bracket immediately using warm-start evaluation
  if (fx < 0) xl = rts;
  else xh = rts;

  for (let iter = 0; iter < maxIter; iter++) {
    const outOfRange = ((rts - xh) * dfx - fx) * ((rts - xl) * dfx - fx) >= 0;
    const tooSlow = Math.abs(2 * fx) > Math.abs(dxOld * dfx);

    if (outOfRange || tooSlow || !Number.isFinite(dfx) || dfx === 0) {
      dxOld = dx;
      dx = 0.5 * (xh - xl);
      rts = xl + dx;
      if (xl === rts) return rts;
    } else {
      dxOld = dx;
      dx = fx / dfx;
      const temp = rts;
      rts -= dx;
      if (temp === rts) return rts;
    }

    const scaleTol = Math.max(tol, 2 * Number.EPSILON * Math.abs(rts));
    if (Math.abs(dx) < scaleTol) return rts;

    [fx, dfx] = fAndDf(rts);
    if (fx === 0) return rts;
    if (fx < 0) xl = rts;
    else xh = rts;
  }

  return rts;
}

/* ==========================================================================
   Deterministic PRNG (xoshiro128**) & Correlated Normal Sampling
   ========================================================================== */

export interface PRNG {
  /** Uniform double in `[0, 1)`. */
  (): number;
  /** Raw unsigned 32-bit integer. */
  nextUint32(): number;
  /** Uniform double in `[0, 1)`. */
  nextFloat(): number;
  /** Standard normal `N(0, 1)` variate via cached Box-Muller transform. */
  nextNormal(): number;
  /** Fill `out` in-place with i.i.d. standard normal `N(0, 1)` variates. */
  fillNormals(out: Float64Array): void;
}

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function splitMix32Next(stateRef: { s: number }): number {
  stateRef.s = (stateRef.s + 0x9e3779b9) >>> 0;
  let z = stateRef.s;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/**
 * Deterministic high-speed `xoshiro128**` PRNG seeded via SplitMix32.
 * Callable directly (`rng() -> [0, 1)`) and exposes `.nextUint32()`,
 * `.nextFloat()`, `.nextNormal()`, and `.fillNormals(out)`.
 */
export function xoshiro128ss(seed: number): PRNG {
  const sm = { s: (seed | 0) >>> 0 };
  let s0 = splitMix32Next(sm);
  let s1 = splitMix32Next(sm);
  let s2 = splitMix32Next(sm);
  let s3 = splitMix32Next(sm);
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x12345678;
    s1 = 0x9abcdef0;
  }

  let hasSpare = false;
  let spare = 0;

  const nextUint32 = (): number => {
    const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl32(s3, 11);
    return result;
  };

  const nextFloat = (): number => nextUint32() * 2.3283064365386963e-10; // 1 / 2^32

  const nextNormal = (): number => {
    if (hasSpare) {
      hasSpare = false;
      return spare;
    }
    // Box-Muller with strict u1 in (0, 1] so Math.log(u1) is always finite
    let u1 = nextFloat();
    while (u1 <= 0) u1 = nextFloat();
    const u2 = nextFloat();
    const mag = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    spare = mag * Math.sin(theta);
    hasSpare = true;
    return mag * Math.cos(theta);
  };

  const fillNormals = (out: Float64Array): void => {
    const n = out.length;
    for (let i = 0; i < n; i++) {
      out[i] = nextNormal();
    }
  };

  const fn = (() => nextFloat()) as PRNG;
  fn.nextUint32 = nextUint32;
  fn.nextFloat = nextFloat;
  fn.nextNormal = nextNormal;
  fn.fillNormals = fillNormals;
  return fn;
}

/**
 * Create a standalone Box-Muller `N(0, 1)` generator wrapping any uniform `[0, 1)` source.
 */
export function boxMullerNormal(uniformRng: () => number): () => number {
  let hasSpare = false;
  let spare = 0;
  return (): number => {
    if (hasSpare) {
      hasSpare = false;
      return spare;
    }
    let u1 = uniformRng();
    while (u1 <= 0) u1 = uniformRng();
    const u2 = uniformRng();
    const mag = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    spare = mag * Math.sin(theta);
    hasSpare = true;
    return mag * Math.cos(theta);
  };
}

/**
 * Zero-allocation correlated normal transform `out = L * z` where `L` is the
 * lower-triangular Cholesky factor of a correlation/covariance matrix (`n × n`).
 */
export function sampleCorrelatedNormals(
  L: Float64Array,
  n: number,
  z: Float64Array,
  out: Float64Array,
): void {
  for (let i = 0; i < n; i++) {
    const row = i * n;
    let sum = 0;
    for (let j = 0; j <= i; j++) {
      sum += L[row + j]! * z[j]!;
    }
    out[i] = sum;
  }
}
