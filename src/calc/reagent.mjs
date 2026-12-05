/**
 * Reagent handling, concentration conversions, and spectroscopy.
 *
 * Three groups, each filling a gap the existing calculators left:
 *
 *   1. Concentrated reagents are sold by weight percent, not molarity, but
 *      every dilution calculation needs molarity. Converting is the step people
 *      get wrong most often, because it needs the density that is printed on
 *      the bottle but easy to overlook.
 *   2. Concentration has more than one unit (molarity, molality, mole fraction,
 *      normality), and assay protocols mix them freely.
 *   3. Absorbance and standard curves are the routine math of any wet-lab
 *      quantification, and doing the regression by hand invites arithmetic slips.
 *
 * Pure functions, no I/O, no i18n — errors are codes (see errors.mjs).
 */
import { molarMass } from './solution.mjs';
import { fail, requirePositive, requireNonNegative, requireFinite } from './errors.mjs';
import { linearFit } from './stats.mjs';
import { tQuantile } from './distributions.mjs';

/**
 * Molarity of a concentrated reagent from its weight percentage and density.
 *
 *   C = 1000 · ρ · (pct/100) / M
 *
 * The density is the whole point: 37% HCl is 12 M, not 10 M, and the gap is
 * exactly the kind of thing that silently makes a buffer 20% too strong.
 */
export function molarityFromPercent({ percent, density, formula }) {
  requireFinite(percent, 'percent');
  requirePositive(density, 'density');
  if (percent < 0 || percent > 100) {
    fail('percentOutOfRange', { percent });
  }
  const M = molarMass(formula);
  const gramsPerL = 1000 * density * (percent / 100);
  return { molarity: gramsPerL / M, gramsPerL, molarMass: M };
}

/** How much concentrated reagent to measure out to reach a target molarity. */
export function volumeForMolarity({ percent, density, formula, targetMolarity, targetVolumeMl }) {
  requireNonNegative(targetMolarity, 'molarity');
  requirePositive(targetVolumeMl, 'volume');
  const stock = molarityFromPercent({ percent, density, formula });
  if (targetMolarity > stock.molarity) {
    // Same rule as dilution: you cannot concentrate by taking less of a weaker
    // stock. Returning a number here would have the user measure out a volume
    // that cannot reach the target.
    fail('diluteUp', { target: targetMolarity, stock: Number(stock.molarity.toFixed(3)) });
  }
  const volumeMl = (targetMolarity * targetVolumeMl) / stock.molarity;
  return { volumeMl, stockMolarity: stock.molarity, gramsPerL: stock.gramsPerL };
}

/** Equivalent weight = molar mass ÷ number of reactive equivalents. */
export function equivalentWeight({ formula, n }) {
  if (!Number.isInteger(n) || n <= 0) {
    fail('mustBePositive', { name: 'equivalents', value: n });
  }
  return molarMass(formula) / n;
}

/** Normality = molarity × equivalents per mole. */
export function normality({ molarity, n }) {
  requireNonNegative(molarity, 'molarity');
  if (!Number.isInteger(n) || n <= 0) {
    fail('mustBePositive', { name: 'equivalents', value: n });
  }
  return molarity * n;
}

/** Molality = moles of solute per kilogram of SOLVENT (not of solution). */
export function molality({ molesSolute, solventKg }) {
  requireNonNegative(molesSolute, 'moles');
  requirePositive(solventKg, 'solventMass');
  return molesSolute / solventKg;
}

export function moleFraction({ molesSolute, molesSolvent }) {
  requireNonNegative(molesSolute, 'moles');
  requireNonNegative(molesSolvent, 'moles');
  const total = molesSolute + molesSolvent;
  if (total <= 0) fail('mustBePositive', { name: 'totalMoles', value: total });
  return molesSolute / total;
}

/**
 * Ionic strength:  I = ½ Σ cᵢzᵢ²
 *
 * The z² term is why a divalent ion matters four times as much as a monovalent
 * one at the same concentration, and why a "physiological" buffer made with
 * calcium is not equivalent to one made with sodium.
 */
export function ionicStrength(ions) {
  if (!Array.isArray(ions)) fail('mustBeFinite', { name: 'ions' });
  let sum = 0;
  for (const ion of ions) {
    const { conc, charge } = ion ?? {};
    requireNonNegative(conc, 'concentration');
    requireFinite(charge, 'charge');
    sum += conc * charge ** 2;
  }
  return 0.5 * sum;
}

/** Debye–Hückel A for water at 25 °C. */
const DH_A = 0.51;
/** The Davies empirical term, which extends validity well past 0.1 M. */
const DAVIES_B = 0.3;

/**
 * Activity coefficient from the Davies equation:
 *
 *   log₁₀γ = −A·z²·( √I/(1+√I) − 0.3·I )
 *
 * This is the number the ideal-solution model silently sets to 1. It is not:
 * at I = 0.1 a singly-charged ion has γ ≈ 0.78, so its effective concentration
 * is 22% below the formal one — enough to shift a buffer's pH by a few tenths.
 *
 * Davies rather than the extended Debye–Hückel because of range: extended DH
 * is only good to about I = 0.1 M, which is BELOW physiological ionic strength
 * (≈ 0.15 M) and below most buffer recipes. Davies holds to roughly I = 0.5 M,
 * covering ordinary bench work. Neither is valid in seawater or in a
 * concentrated salt solution, and this does not pretend otherwise.
 */
export function activityCoefficient({ ionicStrength: I, charge }) {
  requireNonNegative(I, 'ionicStrength');
  if (!Number.isInteger(charge)) {
    fail('chargeNotInteger', { charge });
  }
  if (I === 0) return 1;
  const sqrtI = Math.sqrt(I);
  return 10 ** (-DH_A * charge ** 2 * (sqrtI / (1 + sqrtI) - DAVIES_B * I));
}

/**
 * Ionic strength past which the Davies fit is extrapolating, not fitting.
 *
 * The equation has a minimum near I ≈ 0.5 and then rises without bound: at
 * I = 1.95 a singly-charged ion reaches γ = 1, and at I = 5 it reaches 2.59.
 * An activity coefficient above 1 says the ion behaves as if it were MORE
 * concentrated than it is, which the model has no basis to claim — that is the
 * fitted term extrapolating, not chemistry.
 *
 * Kept as a separate predicate rather than folded into `activityCoefficient`'s
 * return value, because that function returns a plain number at three call
 * sites and five tests. A caller that wants the number gets the number; one
 * that wants to know whether to trust it asks. Silently returning 2.59 for a
 * figure the user reads as a correction factor is the failure this guards.
 */
const DAVIES_I_MAX = 0.5;

/** Whether an ionic strength is inside the range the Davies fit covers. */
export const withinDaviesRange = (I) => Number.isFinite(I) && I <= DAVIES_I_MAX;

/** Absorbance above which the linear relationship stops holding in practice. */
export const LINEAR_ABSORBANCE_MAX = 1.5;

/**
 * Beer–Lambert:  A = ε·c·l
 *
 * Pass any two of (conc, absorbance) and it solves for the third. Above about
 * 1.5 AU the linear relationship degrades in real instruments, so a
 * concentration read from a high absorbance is unreliable — flagged rather
 * than returned silently.
 */
export function beerLambert({ epsilon, conc, absorbance, pathCm = 1 }) {
  requirePositive(epsilon, 'epsilon');
  requirePositive(pathCm, 'pathLength');
  const haveConc = conc !== undefined && conc !== null;
  const haveAbs = absorbance !== undefined && absorbance !== null;
  if (haveConc === haveAbs) {
    fail('beerLambertNeedsOne', {});
  }

  if (haveConc) {
    requireNonNegative(conc, 'concentration');
    const a = epsilon * conc * pathCm;
    return {
      absorbance: a,
      conc,
      linearityWarning: a > LINEAR_ABSORBANCE_MAX
        ? { code: 'absorbanceTooHigh', params: { absorbance: Number(a.toFixed(3)), max: LINEAR_ABSORBANCE_MAX } }
        : null,
    };
  }

  requireNonNegative(absorbance, 'absorbance');
  return {
    conc: absorbance / (epsilon * pathCm),
    absorbance,
    linearityWarning: absorbance > LINEAR_ABSORBANCE_MAX
      ? { code: 'absorbanceTooHigh', params: { absorbance, max: LINEAR_ABSORBANCE_MAX } }
      : null,
  };
}

const WEIGHT_FNS = {
  none: null,
  '1/x': (x) => 1 / x,
  '1/x2': (x) => 1 / (x * x),
};

function weightedLinearFit(xs, ys, weightFn) {
  const n = xs.length;
  const weights = xs.map(weightFn);

  let sumW = 0;
  let sumWX = 0;
  let sumWY = 0;
  for (let i = 0; i < n; i += 1) {
    sumW += weights[i];
    sumWX += weights[i] * xs[i];
    sumWY += weights[i] * ys[i];
  }
  const xBar = sumWX / sumW;
  const yBar = sumWY / sumW;

  let sxxW = 0;
  let sxyW = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - xBar;
    sxxW += weights[i] * dx * dx;
    sxyW += weights[i] * dx * (ys[i] - yBar);
  }
  if (sxxW === 0) fail('curveNoXVariance', {});

  const slope = sxyW / sxxW;
  const intercept = yBar - slope * xBar;

  let ssTotW = 0;
  let ssResW = 0;
  const residuals = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const yHat = slope * xs[i] + intercept;
    const res = ys[i] - yHat;
    residuals[i] = res;
    ssTotW += weights[i] * (ys[i] - yBar) ** 2;
    ssResW += weights[i] * res * res;
  }

  return {
    slope,
    intercept,
    r2: ssTotW === 0 ? 0 : 1 - ssResW / ssTotW,
    residuals,
    sxx: sxxW,
    ssRes: ssResW,
  };
}

/**
 * Least-squares fit of a standard curve, with optional 1/x or 1/x² weighting.
 *
 * Returns the range of the standards alongside the fit, because the most common
 * error with a calibration curve is not a bad fit — it is reading a sample that
 * sits outside the range the curve was built from, where the line no longer
 * means anything.
 */
export function standardCurve(points, options = {}) {
  const { weight = 'none' } = options ?? {};
  if (!Object.hasOwn(WEIGHT_FNS, weight)) {
    fail('curveInvalidWeight', { weight });
  }
  if (!Array.isArray(points) || points.length < 3) {
    fail('curveTooFewPoints', { n: Array.isArray(points) ? points.length : 0 });
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  for (const v of [...xs, ...ys]) requireFinite(v, 'point');

  const weightFn = WEIGHT_FNS[weight];
  if (weightFn !== null) {
    for (const x of xs) {
      if (x <= 0) fail('curveWeightedNonPositiveX', { x, weight });
    }
  }

  const n = points.length;
  // The unweighted line itself is `stats.mjs`'s — the same arithmetic a
  // Kohlrausch extrapolation needs, and previously written out twice.
  const { slope, intercept, r2, residuals, sxx, ssRes } = weightFn === null
    ? linearFit(xs, ys)
    : weightedLinearFit(xs, ys, weightFn);

  /*
   * Residuals, and the standard error of the fit.
   *
   * R² alone cannot tell a good calibration from a bad one: it says how much of
   * the variance the line explains, not whether the points actually lie on it.
   * A curve whose standards are spread widely enough scores R² > 0.99 while
   * being visibly curved, because the residuals are small next to the spread.
   *
   * The residuals are what a scientist plots to check that assumption, and the
   * standard error is what turns the fitted slope into a number with an
   * uncertainty attached. Both are returned rather than left to the caller to
   * recompute from the same inputs.
   *
   * `standardError` is the residual standard deviation in the y units — an
   * absorbance, for a Beer's law curve — and is the honest answer to "how far
   * off is a single reading".
   */
  // Two degrees of freedom are spent on the slope and the intercept; with n = 3
  // that leaves one, which is the fewest that gives a meaningful spread.
  const dof = n - 2;
  const standardError = dof > 0 ? Math.sqrt(ssRes / dof) : 0;

  // Standard error of the slope: how well the data pin the gradient down. A
  // slope of 15000 ± 4000 is not the same measurement as 15000 ± 20.
  const slopeStdError = sxx > 0 && dof > 0 ? Math.sqrt((ssRes / dof) / sxx) : 0;

  const backCalc = points.map((_, i) => {
    const x = xs[i];
    const y = ys[i];
    const yHat = slope * x + intercept;
    const xCalc = slope !== 0 ? (y - intercept) / slope : null;
    const rePct = x !== 0 && xCalc !== null ? ((xCalc - x) / x) * 100 : null;
    return { x, y, yHat, xCalc, rePct };
  });

  return {
    slope,
    intercept,
    r2,
    n,
    xMin: Math.min(...xs),
    xMax: Math.max(...xs),
    residuals,
    standardError,
    slopeStdError,
    weight,
    backCalc,
  };
}

/** Invert a standard curve to read a concentration off a measurement. */
export function predictFromCurve(fit, y) {
  requireFinite(y, 'measurement');
  if (!fit || typeof fit.slope !== 'number') fail('curveInvalid', {});
  if (fit.slope === 0) fail('curveFlatSlope', {});
  const value = (y - fit.intercept) / fit.slope;
  return {
    value,
    outOfRange: value < fit.xMin || value > fit.xMax,
    range: [fit.xMin, fit.xMax],
  };
}

const FOUR_PL_WEIGHT_FNS = {
  none: () => 1,
  '1/y': (y) => 1 / y,
  '1/y2': (y) => 1 / (y * y),
};

const LN10 = Math.LN10;

function clamp(value, min, max) {
  return value < min ? min : (value > max ? max : value);
}

function evalFourPL(logX, bottom, top, logEc50, hillSlope) {
  const u = clamp((logEc50 - logX) * hillSlope, -30, 30);
  return bottom + (top - bottom) / (1 + Math.pow(10, u));
}

function computeFourPLSse(logXs, ys, weights, params) {
  const [bottom, top, logEc50, hillSlope] = params;
  let sse = 0;
  for (let i = 0; i < logXs.length; i += 1) {
    const r = ys[i] - evalFourPL(logXs[i], bottom, top, logEc50, hillSlope);
    sse += weights[i] * r * r;
  }
  return sse;
}

function evalFourPLWithGrad(logX, bottom, top, logEc50, hillSlope) {
  const span = top - bottom;
  const dLog = logEc50 - logX;
  const u = clamp(dLog * hillSlope, -30, 30);
  const E = Math.pow(10, u);
  const invD = 1 / (1 + E);
  const y = bottom + span * invD;
  const common = -span * LN10 * E * invD * invD;
  return {
    y,
    grad: [E * invD, invD, common * hillSlope, common * dLog],
  };
}

function quadForm4(vec, mat) {
  let total = 0;
  for (let a = 0; a < 4; a += 1) {
    let rowSum = 0;
    for (let b = 0; b < 4; b += 1) {
      rowSum += mat[a][b] * vec[b];
    }
    total += vec[a] * rowSum;
  }
  return total;
}

function computeFourPLNormalEqs(logXs, ys, weights, params) {
  const [bottom, top, logEc50, hillSlope] = params;
  const H = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  const g = [0, 0, 0, 0];
  let sse = 0;

  for (let i = 0; i < logXs.length; i += 1) {
    const { y: yHat, grad: J } = evalFourPLWithGrad(logXs[i], bottom, top, logEc50, hillSlope);
    const r = ys[i] - yHat;
    const w = weights[i];
    sse += w * r * r;

    for (let a = 0; a < 4; a += 1) {
      const wJa = w * J[a];
      g[a] += wJa * r;
      for (let b = a; b < 4; b += 1) {
        H[a][b] += wJa * J[b];
      }
    }
  }

  for (let a = 0; a < 4; a += 1) {
    for (let b = 0; b < a; b += 1) {
      H[a][b] = H[b][a];
    }
  }
  return { sse, H, g };
}

function solveLinearSystem(matrix, rhs) {
  const m = rhs.length;
  let scale = 0;
  const aug = matrix.map((row, r) => {
    for (let c = 0; c < m; c += 1) {
      const abs = Math.abs(row[c]);
      if (abs > scale) scale = abs;
    }
    return [...row, rhs[r]];
  });
  if (scale === 0 || !Number.isFinite(scale)) return null;
  const pivotTol = scale * 1e-15;

  for (let col = 0; col < m; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < m; r += 1) {
      const abs = Math.abs(aug[r][col]);
      if (abs > maxVal) {
        maxVal = abs;
        pivotRow = r;
      }
    }
    if (!Number.isFinite(maxVal) || maxVal <= pivotTol) return null;
    if (pivotRow !== col) {
      [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];
    }
    const pivot = aug[col][col];
    for (let r = col + 1; r < m; r += 1) {
      const factor = aug[r][col] / pivot;
      if (factor === 0) continue;
      for (let c = col; c <= m; c += 1) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const sol = new Array(m);
  for (let r = m - 1; r >= 0; r -= 1) {
    let sum = aug[r][m];
    for (let c = r + 1; c < m; c += 1) {
      sum -= aug[r][c] * sol[c];
    }
    const val = sum / aug[r][r];
    if (!Number.isFinite(val)) return null;
    sol[r] = val;
  }
  return sol;
}

function invertMatrix4(matrix) {
  const inv = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let col = 0; col < 4; col += 1) {
    const basis = [0, 0, 0, 0];
    basis[col] = 1;
    const sol = solveLinearSystem(matrix, basis);
    if (!sol) return null;
    for (let row = 0; row < 4; row += 1) {
      inv[row][col] = sol[row];
    }
  }
  return inv;
}

function runLevenbergMarquardt(logXs, ys, weights, initialParams) {
  let params = [...initialParams];
  let lambda = 1e-3;
  let converged = false;
  let iterations = 0;
  let { sse, H, g } = computeFourPLNormalEqs(logXs, ys, weights, params);

  if (sse <= 1e-28) {
    return { params, sse, iterations: 0, converged: true };
  }

  for (let iter = 1; iter <= 200; iter += 1) {
    iterations = iter;
    const A = H.map((row, r) => row.map((val, c) => (
      r === c ? val + lambda * (val + 1e-12) : val
    )));
    const delta = solveLinearSystem(A, g);
    if (!delta) {
      lambda *= 5;
      if (lambda > 1e15) break;
      continue;
    }

    const stepNorm = Math.hypot(delta[0], delta[1], delta[2], delta[3]);
    const nextParams = [
      params[0] + delta[0],
      params[1] + delta[1],
      params[2] + delta[2],
      params[3] + delta[3],
    ];
    if (!nextParams.every(Number.isFinite)) {
      lambda *= 5;
      if (lambda > 1e15) break;
      continue;
    }

    const nextSse = computeFourPLSse(logXs, ys, weights, nextParams);
    if (!Number.isFinite(nextSse)) {
      lambda *= 5;
      if (lambda > 1e15) break;
      continue;
    }

    const relImpr = (sse - nextSse) / Math.max(sse, 1e-30);
    if (nextSse < sse) {
      params = nextParams;
      lambda = Math.max(lambda / 3, 1e-15);
      if (nextSse <= 1e-28 || (relImpr < 1e-11 && stepNorm < 1e-9)) {
        sse = nextSse;
        converged = true;
        break;
      }
      ({ sse, H, g } = computeFourPLNormalEqs(logXs, ys, weights, params));
    } else {
      if (lambda <= 1e4 && stepNorm < 1e-9 && Math.abs(relImpr) < 1e-11) {
        converged = true;
        break;
      }
      lambda *= 5;
      if (lambda > 1e15) break;
    }
  }

  return { params, sse, iterations, converged };
}

function invertFourPLValue(bottom, top, logEc50, hillSlope, y) {
  const ratio = (top - y) / (y - bottom);
  const logValue = logEc50 - Math.log10(ratio) / hillSlope;
  return { logValue, value: Math.pow(10, logValue) };
}

/**
 * Four-parameter logistic (4PL) nonlinear regression via Levenberg–Marquardt.
 *
 *   y(x) = bottom + (top - bottom) / (1 + 10^((logEC50 - log₁₀(x)) · hillSlope))
 *
 * Keeps `top > bottom` always so `bottom` and `top` are unambiguously the lower
 * and upper asymptotes; curve direction is carried by the sign of `hillSlope`
 * (positive for activation/ELISA, negative for IC50 inhibition).
 */
export function fitFourPL(points, options = {}) {
  const { weight = 'none' } = options ?? {};
  if (!Object.hasOwn(FOUR_PL_WEIGHT_FNS, weight)) {
    fail('fourPlInvalidWeight', { weight });
  }
  if (!Array.isArray(points) || points.length < 4) {
    fail('fourPlTooFewPoints', { n: Array.isArray(points) ? points.length : 0 });
  }

  const n = points.length;
  const xs = new Array(n);
  const ys = new Array(n);
  const logXs = new Array(n);
  const weightFn = FOUR_PL_WEIGHT_FNS[weight];
  const weights = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const p = points[i];
    const x = p?.x;
    const y = p?.y;
    requireFinite(x, 'point');
    requireFinite(y, 'point');
    if (x <= 0) fail('fourPlNonPositiveX', { x });
    if (weight !== 'none' && y <= 0) {
      fail('fourPlWeightedNonPositiveY', { y, weight });
    }
    xs[i] = x;
    ys[i] = y;
    logXs[i] = Math.log10(x);
    weights[i] = weightFn(y);
  }

  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  if (new Set(xs).size < 4 || xMax <= xMin || yMax <= yMin) {
    fail('fourPlDegenerate', {});
  }

  const sorted = xs.map((x, i) => ({ x, logX: logXs[i], y: ys[i] })).sort((a, b) => a.x - b.x);
  const third = Math.max(1, Math.floor(n / 3));
  let meanLow = 0;
  let meanHigh = 0;
  for (let i = 0; i < third; i += 1) {
    meanLow += sorted[i].y;
    meanHigh += sorted[n - 1 - i].y;
  }
  meanLow /= third;
  meanHigh /= third;
  const dir = meanHigh >= meanLow ? 1 : -1;

  const span = yMax - yMin;
  const bottom0 = yMin < 0 ? yMin - 0.05 * span : Math.max(0, yMin - 0.05 * span);
  const top0 = yMax + 0.05 * span;
  const yMid = (yMin + yMax) / 2;
  const midLogX = 0.5 * (Math.log10(xMin) + Math.log10(xMax));
  let logEc50_0 = midLogX;
  for (let i = 0; i < n - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const da = a.y - yMid;
    const db = b.y - yMid;
    if (da === 0) {
      logEc50_0 = a.logX;
      break;
    }
    if (da * db <= 0 && b.y !== a.y) {
      logEc50_0 = a.logX + ((yMid - a.y) / (b.y - a.y)) * (b.logX - a.logX);
      break;
    }
  }

  const starts = [
    [bottom0, top0, logEc50_0, dir * 1.0],
    [bottom0, top0, logEc50_0, dir * 2.0],
    [bottom0, top0, logEc50_0, dir * 0.6],
    [bottom0, top0, logEc50_0, -dir * 1.0],
  ];
  if (logEc50_0 !== midLogX) {
    starts.push([bottom0, top0, midLogX, dir * 1.0]);
  }

  let best = null;
  for (const start of starts) {
    const res = runLevenbergMarquardt(logXs, ys, weights, start);
    if (!res.converged) continue;
    let [bottom, top, logEc50, hillSlope] = res.params;
    if (top < bottom) {
      [bottom, top] = [top, bottom];
      hillSlope = -hillSlope;
    }
    if (
      !Number.isFinite(bottom)
      || !Number.isFinite(top)
      || !Number.isFinite(logEc50)
      || !Number.isFinite(hillSlope)
      || top <= bottom
      || Math.abs(hillSlope) <= 1e-6
    ) {
      continue;
    }
    if (!best || res.sse < best.sse) {
      best = {
        bottom,
        top,
        logEc50,
        hillSlope,
        sse: res.sse,
        iterations: res.iterations,
      };
    }
  }

  if (!best) fail('fourPlDidNotConverge', {});

  const { bottom, top, logEc50, hillSlope, sse: weightedSsRes, iterations } = best;
  const ec50 = Math.pow(10, logEc50);
  const direction = hillSlope >= 0 ? 'increasing' : 'decreasing';

  let yMean = 0;
  for (let i = 0; i < n; i += 1) yMean += ys[i];
  yMean /= n;

  const residuals = new Array(n);
  let unweightedSsRes = 0;
  let ssTot = 0;
  const backCalc = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const x = xs[i];
    const y = ys[i];
    const yHat = evalFourPL(logXs[i], bottom, top, logEc50, hillSlope);
    const res = y - yHat;
    residuals[i] = res;
    unweightedSsRes += res * res;
    ssTot += (y - yMean) ** 2;

    let xCalc = null;
    let rePct = null;
    let pass15 = false;
    if (y > bottom && y < top) {
      xCalc = invertFourPLValue(bottom, top, logEc50, hillSlope, y).value;
      rePct = ((xCalc - x) / x) * 100;
      pass15 = Math.abs(rePct) <= 15;
    }
    backCalc[i] = { x, y, yHat, xCalc, rePct, pass15 };
  }

  const r2 = ssTot === 0 ? 0 : Math.max(0, Math.min(1, 1 - unweightedSsRes / ssTot));
  const rmse = Math.sqrt(unweightedSsRes / Math.max(1, n - 4));

  let se = { bottom: null, top: null, logEc50: null, hillSlope: null };
  let cov = null;
  let ci95 = null;
  let tCrit = null;
  if (n > 4) {
    const { H } = computeFourPLNormalEqs(logXs, ys, weights, [bottom, top, logEc50, hillSlope]);
    const invH = invertMatrix4(H);
    const df = n - 4;
    const s2 = weightedSsRes / df;
    if (invH && Number.isFinite(s2) && s2 >= 0) {
      const candCov = invH.map((row) => row.map((val) => s2 * val));
      if (candCov.every((row) => row.every(Number.isFinite))) {
        cov = candCov;
        tCrit = tQuantile(0.975, df);
        const seFromVar = (v) => (v >= 0 && Number.isFinite(v) ? Math.sqrt(v) : null);
        se = {
          bottom: seFromVar(cov[0][0]),
          top: seFromVar(cov[1][1]),
          logEc50: seFromVar(cov[2][2]),
          hillSlope: seFromVar(cov[3][3]),
        };
        const ciBand = (val, seVal) => {
          if (seVal == null) return null;
          const lo = val - tCrit * seVal;
          const hi = val + tCrit * seVal;
          return Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : null;
        };
        const logEc50Ci = ciBand(logEc50, se.logEc50);
        let ec50Ci = null;
        if (logEc50Ci) {
          const lo = Math.pow(10, logEc50Ci[0]);
          const hi = Math.pow(10, logEc50Ci[1]);
          if (Number.isFinite(lo) && Number.isFinite(hi)) {
            ec50Ci = [lo, hi];
          }
        }
        ci95 = {
          bottom: ciBand(bottom, se.bottom),
          top: ciBand(top, se.top),
          logEc50: logEc50Ci,
          ec50: ec50Ci,
          hillSlope: ciBand(hillSlope, se.hillSlope),
          df,
          tCrit,
        };
      }
    }
  }

  const curveCount = 80;
  const logStart = Math.log10(xMin / 2);
  const logEnd = Math.log10(xMax * 2);
  const curvePoints = new Array(curveCount);
  for (let i = 0; i < curveCount; i += 1) {
    const logX = logStart + (i / (curveCount - 1)) * (logEnd - logStart);
    const { y, grad } = evalFourPLWithGrad(logX, bottom, top, logEc50, hillSlope);
    let yLo = null;
    let yHi = null;
    if (cov) {
      const varY = quadForm4(grad, cov);
      const halfWidth = (varY >= 0 && Number.isFinite(varY)) ? tCrit * Math.sqrt(varY) : null;
      if (halfWidth != null && Number.isFinite(halfWidth)) {
        yLo = y - halfWidth;
        yHi = y + halfWidth;
      }
    }
    curvePoints[i] = {
      x: Math.pow(10, logX),
      y,
      yLo,
      yHi,
    };
  }

  return {
    bottom,
    top,
    logEc50,
    ec50,
    hillSlope,
    direction,
    r2,
    rmse,
    n,
    weight,
    converged: true,
    iterations,
    xMin,
    xMax,
    yMin,
    yMax,
    se,
    ci95,
    residuals,
    backCalc,
    curvePoints,
  };
}

/**
 * Interpolate an unknown concentration from a fitted 4PL curve.
 *
 * Returns `{ value: null, outOfAsymptote: true, outOfRange: true, range }` when
 * the measurement sits at or outside `[bottom, top]` so callers can warn cleanly.
 */
export function interpolateFourPL(fit, y) {
  requireFinite(y, 'measurement');
  if (
    !fit
    || typeof fit.bottom !== 'number'
    || typeof fit.top !== 'number'
    || typeof fit.ec50 !== 'number'
    || typeof fit.hillSlope !== 'number'
    || !Number.isFinite(fit.bottom)
    || !Number.isFinite(fit.top)
    || !Number.isFinite(fit.ec50)
    || fit.ec50 <= 0
    || !Number.isFinite(fit.hillSlope)
    || fit.hillSlope === 0
    || fit.top <= fit.bottom
  ) {
    fail('curveInvalid', {});
  }

  const range = [fit.xMin, fit.xMax];
  if (y <= fit.bottom || y >= fit.top) {
    return {
      value: null,
      outOfAsymptote: true,
      outOfRange: true,
      range,
    };
  }

  const logEc50 = typeof fit.logEc50 === 'number' && Number.isFinite(fit.logEc50)
    ? fit.logEc50
    : Math.log10(fit.ec50);
  const { value, logValue } = invertFourPLValue(fit.bottom, fit.top, logEc50, fit.hillSlope, y);
  return {
    value,
    logValue,
    outOfAsymptote: false,
    outOfRange: value < fit.xMin || value > fit.xMax,
    range,
  };
}
