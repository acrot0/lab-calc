import { fail, requirePositive, requireNonNegative, requireFinite } from './errors.mjs';
import { tQuantile } from './distributions.mjs';

/**
 * Enzyme & nanozyme steady-state kinetics (Michaelis–Menten) and
 * microplate time-course initial-rate extraction.
 *
 * Pure functions, no I/O — follows the same contract as curve.mjs and
 * analytical.mjs so every error throws a coded CalcError.
 */

function validatePairs(points) {
  if (!Array.isArray(points) || points.length < 3) {
    fail('kineticsNeedThreePoints', { count: Array.isArray(points) ? points.length : 0 });
  }
  const clean = [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const s = Number(pt?.s);
    const v = Number(pt?.v);
    if (!Number.isFinite(s) || !Number.isFinite(v)) {
      fail('mustBeFinite', { name: `row ${i + 1}` });
    }
    if (s < 0) fail('mustNotBeNegative', { name: `substrate[${i + 1}]`, value: s });
    if (v < 0) fail('mustNotBeNegative', { name: `rate[${i + 1}]`, value: v });
    clean.push({ s, v });
  }
  const nonZeroS = clean.filter((p) => p.s > 0);
  if (nonZeroS.length < 3) {
    fail('kineticsNeedThreePoints', { count: nonZeroS.length });
  }
  return clean;
}

/**
 * Initial parameter guess via Lineweaver–Burk linear regression on positive points,
 * clamped to safe physical bounds so Levenberg–Marquardt always starts stably.
 */
function initialGuess(points) {
  const pos = points.filter((p) => p.s > 0 && p.v > 0);
  const maxV = Math.max(...points.map((p) => p.v), 1e-12);
  const medS = [...points].sort((a, b) => a.s - b.s)[Math.floor(points.length / 2)].s || 1;
  if (pos.length < 2) return { vmax: maxV * 1.15, km: medS };

  const xs = pos.map((p) => 1 / p.s);
  const ys = pos.map((p) => 1 / p.v);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  if (den <= 1e-24) return { vmax: maxV * 1.15, km: medS };
  const slope = num / den;
  const intercept = my - slope * mx;
  const vmax = intercept > 0 ? 1 / intercept : maxV * 1.15;
  const km = slope > 0 && vmax > 0 ? slope * vmax : medS;
  return {
    vmax: Number.isFinite(vmax) && vmax > 0 ? vmax : maxV * 1.15,
    km: Number.isFinite(km) && km > 0 ? km : medS,
  };
}

/**
 * Nonlinear least-squares fit (Levenberg–Marquardt) to the Michaelis–Menten equation:
 *
 *   v([S]) = (Vmax * [S]) / (Km + [S])
 *
 * @param {Array<{s: number, v: number}>} rawPoints  Substrate concentration & initial rate pairs
 * @param {object} [opts]
 * @param {number} [opts.enzymeConcM]  Optional active-site / enzyme molar concentration (mol/L)
 *                                     for computing kcat and catalytic efficiency (kcat/Km).
 *                                     When substrate [S] is in mM, kcat/Km is returned in M^-1 s^-1
 *                                     provided rate v is in mM/s (or matching units).
 * @param {number} [opts.substrateToMolar=1e-3]  Conversion factor from [S] unit to mol/L (default mM -> M)
 * @param {number} [opts.rateToMolarPerSec=1e-3] Conversion factor from v unit to mol/(L*s) (default mM/s -> M/s)
 */
export function fitMichaelisMenten(rawPoints, opts = {}) {
  const points = validatePairs(rawPoints);
  const n = points.length;
  let { vmax, km } = initialGuess(points);

  const sse = (vm, k) => {
    let total = 0;
    for (const { s, v } of points) {
      const pred = (vm * s) / (k + s);
      const r = v - pred;
      total += r * r;
    }
    return total;
  };

  let lambda = 1e-3;
  let err = sse(vmax, km);

  for (let iter = 0; iter < 120; iter++) {
    // 2x2 Gauss-Newton Jacobian^T * Jacobian and gradient
    let j00 = 0;
    let j01 = 0;
    let j11 = 0;
    let g0 = 0;
    let g1 = 0;
    for (const { s, v } of points) {
      const denom = km + s;
      const pred = (vmax * s) / denom;
      const res = v - pred;
      const dVmax = s / denom;
      const dKm = (-vmax * s) / (denom * denom);
      j00 += dVmax * dVmax;
      j01 += dVmax * dKm;
      j11 += dKm * dKm;
      g0 += dVmax * res;
      g1 += dKm * res;
    }
    const a00 = j00 + lambda * Math.max(j00, 1e-12);
    const a11 = j11 + lambda * Math.max(j11, 1e-12);
    const det = a00 * a11 - j01 * j01;
    if (Math.abs(det) < 1e-30) break;

    const dVm = (a11 * g0 - j01 * g1) / det;
    const dKm = (a00 * g1 - j01 * g0) / det;
    const nextVm = Math.max(vmax + dVm, 1e-15);
    const nextKm = Math.max(km + dKm, 1e-15);
    const nextErr = sse(nextVm, nextKm);

    if (nextErr < err) {
      const rel = Math.abs(err - nextErr) / Math.max(err, 1e-18);
      vmax = nextVm;
      km = nextKm;
      err = nextErr;
      lambda = Math.max(lambda * 0.3, 1e-9);
      if (rel < 1e-11 && Math.abs(dVm) < 1e-10 && Math.abs(dKm) < 1e-10) break;
    } else {
      lambda = Math.min(lambda * 5, 1e9);
      if (lambda >= 1e9) break;
    }
  }

  // Goodness-of-fit & asymptotic standard errors from (J^T J)^-1 * s^2
  const meanV = points.reduce((acc, p) => acc + p.v, 0) / n;
  const sst = points.reduce((acc, p) => acc + (p.v - meanV) ** 2, 0);
  const r2 = sst > 0 ? 1 - err / sst : 1;
  const dof = Math.max(n - 2, 1);
  const s2 = err / dof;

  let j00 = 0;
  let j01 = 0;
  let j11 = 0;
  for (const { s } of points) {
    const denom = km + s;
    const dVmax = s / denom;
    const dKm = (-vmax * s) / (denom * denom);
    j00 += dVmax * dVmax;
    j01 += dVmax * dKm;
    j11 += dKm * dKm;
  }
  const det = j00 * j11 - j01 * j01;
  const seVmax = det > 1e-30 ? Math.sqrt(Math.max((j11 / det) * s2, 0)) : NaN;
  const seKm = det > 1e-30 ? Math.sqrt(Math.max((j00 / det) * s2, 0)) : NaN;

  const residuals = points.map((p) => {
    const fitted = (vmax * p.s) / (km + p.s);
    return { s: p.s, v: p.v, fitted, residual: p.v - fitted };
  });

  const lineweaverBurk = points
    .filter((p) => p.s > 0 && p.v > 0)
    .map((p) => ({ invS: 1 / p.s, invV: 1 / p.v }));

  // Optional kcat & catalytic efficiency
  let kcat = null;
  let catalyticEfficiency = null;
  if (opts.enzymeConcM != null && opts.enzymeConcM !== '') {
    const enz = Number(opts.enzymeConcM);
    requirePositive(enz, 'enzymeConcM');
    const sFactor = opts.substrateToMolar ?? 1e-3;
    const vFactor = opts.rateToMolarPerSec ?? 1e-3;
    requirePositive(sFactor, 'substrateToMolar');
    requirePositive(vFactor, 'rateToMolarPerSec');
    kcat = (vmax * vFactor) / enz;
    const kmMolar = km * sFactor;
    catalyticEfficiency = kcat / kmMolar;
  }

  return {
    vmax,
    km,
    seVmax,
    seKm,
    r2,
    rmse: Math.sqrt(err / n),
    kcat,
    catalyticEfficiency,
    residuals,
    lineweaverBurk,
    n,
  };
}

/**
 * Evaluate fitted Michaelis–Menten curve on a dense grid for plotting.
 */
export function michaelisMentenCurve({ vmax, km, maxS, steps = 80 }) {
  requirePositive(vmax, 'vmax');
  requirePositive(km, 'km');
  requirePositive(maxS, 'maxS');
  const count = Math.max(10, Math.min(Math.round(steps), 400));
  const out = [];
  for (let i = 0; i <= count; i++) {
    const s = (maxS * i) / count;
    out.push({ s, v: (vmax * s) / (km + s) });
  }
  return out;
}

/**
 * Extract initial reaction rates (dA/dt) from microplate / spectrophotometer
 * time-course series, with optional multi-blank subtraction.
 *
 * @param {object} params
 * @param {number[]} params.times  Time points (e.g. seconds or minutes)
 * @param {Array<{name: string, values: number[], role?: 'sample'|'blank'}>} params.series
 * @param {number} [params.pathLengthCm=1]
 * @param {number} [params.extinctionCoeff=0]  M^-1 cm^-1; when > 0, also returns rate in uM/unit-time
 */
export function batchInitialRates({ times, series, pathLengthCm = 1, extinctionCoeff = 0 }) {
  if (!Array.isArray(times) || times.length < 2) {
    fail('kineticsNeedTwoTimes', { count: Array.isArray(times) ? times.length : 0 });
  }
  const cleanT = times.map((t, idx) => {
    const num = Number(t);
    requireFinite(num, `time[${idx + 1}]`);
    return num;
  });
  if (!Array.isArray(series) || series.length === 0) {
    fail('kineticsNeedSeries', {});
  }
  requirePositive(pathLengthCm, 'pathLengthCm');

  const n = cleanT.length;
  const mt = cleanT.reduce((a, b) => a + b, 0) / n;
  let stt = 0;
  for (let i = 0; i < n; i++) stt += (cleanT[i] - mt) ** 2;
  if (stt <= 1e-24) fail('kineticsFlatTimes', {});

  const fitSlope = (vals, label) => {
    if (!Array.isArray(vals) || vals.length !== n) {
      fail('kineticsLengthMismatch', { name: label, expected: n, actual: vals?.length ?? 0 });
    }
    const nums = vals.map((v, idx) => {
      const num = Number(v);
      requireFinite(num, `${label}[${idx + 1}]`);
      return num;
    });
    const my = nums.reduce((a, b) => a + b, 0) / n;
    let sty = 0;
    let syy = 0;
    for (let i = 0; i < n; i++) {
      sty += (cleanT[i] - mt) * (nums[i] - my);
      syy += (nums[i] - my) ** 2;
    }
    const slope = sty / stt;
    const intercept = my - slope * mt;
    const ssRes = nums.reduce((acc, y, i) => acc + (y - (slope * cleanT[i] + intercept)) ** 2, 0);
    const r2 = syy > 1e-24 ? 1 - ssRes / syy : 1;
    return { slope, intercept, r2 };
  };

  const blanks = series.filter((s) => s.role === 'blank');
  let blankSlope = 0;
  if (blanks.length > 0) {
    const bSlopes = blanks.map((b) => fitSlope(b.values, b.name || 'blank').slope);
    blankSlope = bSlopes.reduce((a, b) => a + b, 0) / bSlopes.length;
  }

  const samples = series.filter((s) => s.role !== 'blank').map((s) => {
    const fit = fitSlope(s.values, s.name || 'sample');
    const netSlope = fit.slope - blankSlope;
    const rateMicromolarPerUnit = extinctionCoeff > 0
      ? (netSlope / (extinctionCoeff * pathLengthCm)) * 1e6
      : null;
    return {
      name: s.name || 'Sample',
      rawSlope: fit.slope,
      netSlope,
      r2: fit.r2,
      rateMicromolarPerUnit,
    };
  });

  return {
    blankSlope,
    blankCount: blanks.length,
    samples,
  };
}

/**
 * Supported enzyme inhibition mechanisms following Copeland (*Evaluation of
 * Enzyme Inhibitors in Drug Discovery*) and GraphPad Prism conventions.
 */
export const INHIBITION_MODELS = Object.freeze([
  'competitive',
  'noncompetitive',
  'uncompetitive',
  'mixed',
]);

const INHIBITION_PARAM_NAMES = Object.freeze({
  competitive: ['vmax', 'km', 'ki'],
  noncompetitive: ['vmax', 'km', 'ki'],
  uncompetitive: ['vmax', 'km', 'ki'],
  mixed: ['vmax', 'km', 'ki', 'alpha'],
});

function evalModelWithLogGrad(model, s, inh, vmax, km, ki, alpha) {
  if (s === 0) {
    return {
      v: 0,
      gradLog: model === 'mixed' ? [0, 0, 0, 0] : [0, 0, 0],
    };
  }

  if (model === 'competitive') {
    const ratio = inh / ki;
    const f = 1 + ratio;
    const denom = km * f + s;
    const v = (vmax * s) / denom;
    return {
      v,
      gradLog: [
        v,
        (-v * km * f) / denom,
        (v * km * ratio) / denom,
      ],
    };
  }

  if (model === 'noncompetitive') {
    const ratio = inh / ki;
    const f = 1 + ratio;
    const denom = km + s;
    const v = (vmax * s) / (f * denom);
    return {
      v,
      gradLog: [
        v,
        (-v * km) / denom,
        (v * ratio) / f,
      ],
    };
  }

  if (model === 'uncompetitive') {
    const ratio = inh / ki;
    const f = 1 + ratio;
    const denom = km + s * f;
    const v = (vmax * s) / denom;
    return {
      v,
      gradLog: [
        v,
        (-v * km) / denom,
        (v * s * ratio) / denom,
      ],
    };
  }

  // mixed (Copeland Eq. 3.2)
  const ratio1 = inh / ki;
  const ratio2 = inh / (alpha * ki);
  const f1 = 1 + ratio1;
  const f2 = 1 + ratio2;
  const denom = km * f1 + s * f2;
  const v = (vmax * s) / denom;
  return {
    v,
    gradLog: [
      v,
      (-v * km * f1) / denom,
      (v * ratio1 * (km + s / alpha)) / denom,
      (v * s * ratio2) / denom,
    ],
  };
}

/**
 * Evaluate initial reaction velocity for an enzyme inhibition mechanism.
 *
 * - `competitive` (Copeland Eq. 3.1): `v = Vmax * S / (Km * (1 + I/Ki) + S)`
 * - `noncompetitive` (Copeland Eq. 3.4): `v = (Vmax / (1 + I/Ki)) * S / (Km + S)`
 * - `uncompetitive` (Copeland Eq. 3.6): `v = Vmax * S / (Km + S * (1 + I/Ki))` (where `ki` = Ki')
 * - `mixed` (Copeland Eq. 3.2): `v = Vmax * S / (Km * (1 + I/Ki) + S * (1 + I/(alpha * Ki)))`
 *
 * @param {'competitive'|'noncompetitive'|'uncompetitive'|'mixed'} model
 * @param {number} s Substrate concentration (>= 0)
 * @param {number} inh Inhibitor concentration (>= 0)
 * @param {{ vmax: number, km: number, ki: number, alpha?: number }} params
 * @returns {number}
 */
export function evalInhibitionRate(model, s, inh, params) {
  if (!INHIBITION_MODELS.includes(model)) {
    fail('inhibitionInvalidModel', { model });
  }
  const sVal = Number(s);
  const iVal = Number(inh);
  requireNonNegative(sVal, 'substrate');
  requireNonNegative(iVal, 'inhibitor');

  const vmax = Number(params?.vmax);
  const km = Number(params?.km);
  const ki = Number(params?.ki);
  requirePositive(vmax, 'vmax');
  requirePositive(km, 'km');
  requirePositive(ki, 'ki');

  let alpha = 1;
  if (model === 'mixed') {
    alpha = Number(params?.alpha);
    requirePositive(alpha, 'alpha');
  }

  return evalModelWithLogGrad(model, sVal, iVal, vmax, km, ki, alpha).v;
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

function invertMatrix(matrix) {
  const m = matrix.length;
  const inv = Array.from({ length: m }, () => new Array(m).fill(0));
  for (let col = 0; col < m; col += 1) {
    const basis = new Array(m).fill(0);
    basis[col] = 1;
    const sol = solveLinearSystem(matrix, basis);
    if (!sol) return null;
    for (let row = 0; row < m; row += 1) {
      inv[row][col] = sol[row];
    }
  }
  return inv;
}

function runInhibitionLM(model, points, initialParams) {
  const p = initialParams.length;
  let theta = initialParams.map((x) => Math.log(Math.max(x, 1e-18)));

  const evalSystem = (th) => {
    if (th.some((t) => !Number.isFinite(t) || t < -50 || t > 50)) return null;
    const vals = th.map(Math.exp);
    if (vals.some((v) => !Number.isFinite(v) || v <= 0)) return null;

    const [vmax, km, ki, alpha = 1] = vals;
    const H = Array.from({ length: p }, () => new Array(p).fill(0));
    const g = new Array(p).fill(0);
    let rss = 0;

    for (let k = 0; k < points.length; k += 1) {
      const { s, i, v } = points[k];
      const { v: pred, gradLog } = evalModelWithLogGrad(model, s, i, vmax, km, ki, alpha);
      const res = v - pred;
      rss += res * res;
      for (let r = 0; r < p; r += 1) {
        const jr = gradLog[r];
        g[r] += jr * res;
        for (let c = r; c < p; c += 1) {
          H[r][c] += jr * gradLog[c];
        }
      }
    }
    for (let r = 0; r < p; r += 1) {
      for (let c = 0; c < r; c += 1) {
        H[r][c] = H[c][r];
      }
    }
    return Number.isFinite(rss) ? { vals, H, g, rss } : null;
  };

  let sys = evalSystem(theta);
  if (!sys) return null;

  let lambda = 1e-3;
  let converged = sys.rss <= 1e-28;
  let flatSteps = 0;

  for (let iter = 0; iter < 200 && !converged; iter += 1) {
    const A = sys.H.map((row, r) => row.map((val, c) => (
      r === c ? val + lambda * Math.max(val, 1e-12) : val
    )));
    const delta = solveLinearSystem(A, sys.g);
    if (!delta) {
      lambda *= 5;
      if (lambda > 1e12) break;
      continue;
    }

    const maxStep = Math.max(...delta.map(Math.abs));
    if (maxStep < 1e-10) {
      converged = true;
      break;
    }

    const nextTheta = theta.map((t, j) => t + delta[j]);
    const nextSys = evalSystem(nextTheta);

    if (nextSys && nextSys.rss < sys.rss) {
      const relChange = (sys.rss - nextSys.rss) / Math.max(sys.rss, 1e-30);
      theta = nextTheta;
      sys = nextSys;
      lambda = Math.max(lambda * 0.3, 1e-10);
      if (relChange < 1e-11) {
        flatSteps += 1;
      } else {
        flatSteps = 0;
      }
      if (sys.rss <= 1e-28 || (relChange < 1e-12 && maxStep < 1e-9) || flatSteps >= 3) {
        converged = true;
        break;
      }
    } else {
      lambda *= 5;
      if (lambda > 1e12) {
        if (flatSteps > 0 || maxStep < 1e-7) converged = true;
        break;
      }
    }
  }

  return {
    vals: sys.vals,
    H: sys.H,
    rss: sys.rss,
    converged,
  };
}

function apparentInhibitionParams(model, inh, params) {
  const { vmax, km, ki, alpha = 1 } = params;
  if (model === 'competitive') {
    const apparentVmax = vmax;
    const apparentKm = km * (1 + inh / ki);
    return { apparentVmax, apparentKm };
  }
  if (model === 'noncompetitive') {
    const f = 1 + inh / ki;
    return { apparentVmax: vmax / f, apparentKm: km };
  }
  if (model === 'uncompetitive') {
    const f = 1 + inh / ki;
    return { apparentVmax: vmax / f, apparentKm: km / f };
  }
  // mixed
  const f1 = 1 + inh / ki;
  const f2 = 1 + inh / (alpha * ki);
  return { apparentVmax: vmax / f2, apparentKm: (km * f1) / f2 };
}

function validateInhibitionPoints(rawPoints) {
  if (!Array.isArray(rawPoints) || rawPoints.length < 6) {
    fail('inhibitionTooFewPoints', { count: Array.isArray(rawPoints) ? rawPoints.length : 0 });
  }
  const clean = [];
  for (let idx = 0; idx < rawPoints.length; idx += 1) {
    const pt = rawPoints[idx];
    const s = Number(pt?.s);
    const i = Number(pt?.i);
    const v = Number(pt?.v);
    requireNonNegative(s, 'substrate');
    requireNonNegative(i, 'inhibitor');
    requireNonNegative(v, 'rate');
    clean.push({ s, i, v });
  }

  const inhibitorLevels = [...new Set(clean.map((p) => p.i))].sort((a, b) => a - b);
  if (inhibitorLevels.length < 2 || inhibitorLevels[inhibitorLevels.length - 1] <= 0) {
    fail('inhibitionNeedTwoInhibitors', { count: inhibitorLevels.length });
  }

  const positiveSubs = new Set(clean.filter((p) => p.s > 0).map((p) => p.s));
  if (positiveSubs.size < 3) {
    fail('inhibitionNeedThreeSubstrates', { count: positiveSubs.size });
  }

  return { clean, inhibitorLevels };
}

/**
 * Global nonlinear least-squares fitting and AICc model selection across all 4
 * enzyme inhibition mechanisms (competitive, noncompetitive, uncompetitive, mixed).
 *
 * Uses log-parameterized damped Levenberg–Marquardt (`exp(theta)`) with
 * multi-start initialization so all kinetic constants remain strictly positive.
 *
 * @param {Array<{ s: number, i: number, v: number }>} points
 * @param {object} [opts]
 * @returns {object}
 */
export function fitEnzymeInhibition(points, opts = {}) {
  void opts;
  const { clean, inhibitorLevels } = validateInhibitionPoints(points);
  const n = clean.length;
  const maxS = Math.max(...clean.map((p) => p.s));
  const maxV = Math.max(...clean.map((p) => p.v));
  const meanV = clean.reduce((acc, p) => acc + p.v, 0) / n;
  const sst = clean.reduce((acc, p) => acc + (p.v - meanV) ** 2, 0);

  // Base Michaelis–Menten initial guess from the lowest [I] slice (or all points)
  const minI = inhibitorLevels[0];
  const baseSlice = clean.filter((p) => p.i === minI);
  let baseGuess;
  if (baseSlice.filter((p) => p.s > 0).length >= 3) {
    try {
      const mm = fitMichaelisMenten(baseSlice);
      baseGuess = { vmax: mm.vmax, km: mm.km };
    } catch {
      baseGuess = initialGuess(clean);
    }
  } else {
    try {
      const mm = fitMichaelisMenten(clean);
      baseGuess = { vmax: mm.vmax, km: mm.km };
    } catch {
      baseGuess = initialGuess(clean);
    }
  }

  const posI = inhibitorLevels.filter((x) => x > 0);
  const midIdx = Math.floor(posI.length / 2);
  const medI = posI.length % 2 === 1 ? posI[midIdx] : (posI[midIdx - 1] + posI[midIdx]) / 2;
  const kiGuesses = [0.2 * medI, medI, 5 * medI];
  const alphaGuesses = [0.3, 1.0, 5.0];

  const models = {};
  for (const model of INHIBITION_MODELS) {
    const starts = model === 'mixed'
      ? kiGuesses.flatMap((ki0) => alphaGuesses.map((a0) => [baseGuess.vmax, baseGuess.km, ki0, a0]))
      : kiGuesses.map((ki0) => [baseGuess.vmax, baseGuess.km, ki0]);

    let bestRun = null;
    for (const start of starts) {
      const candidate = runInhibitionLM(model, clean, start);
      if (!candidate) continue;
      if (!bestRun || (candidate.converged && !bestRun.converged) || (candidate.converged === bestRun.converged && candidate.rss < bestRun.rss)) {
        bestRun = candidate;
      }
    }

    if (!bestRun) {
      fail('inhibitionFitFailed', { model });
    }

    const paramNames = INHIBITION_PARAM_NAMES[model];
    const p = paramNames.length;
    const dof = n - p;
    const params = {};
    paramNames.forEach((name, idx) => {
      params[name] = bestRun.vals[idx];
    });

    const rss = bestRun.rss;
    const r2 = sst > 0 ? 1 - rss / sst : 1;
    const rmse = Math.sqrt(rss / n);

    // Asymptotic SE & 95% CI in natural parameter space via Cov(p) = diag(p) * (J_log^T J_log)^-1 * diag(p) * s^2
    let se = null;
    let ci95 = null;
    if (dof >= 1) {
      const invH = invertMatrix(bestRun.H);
      const s2 = rss / dof;
      if (invH && Number.isFinite(s2) && s2 >= 0) {
        const tCrit = tQuantile(0.975, dof);
        const candSe = {};
        const candCi = {};
        let anyValid = false;
        paramNames.forEach((name, idx) => {
          const variance = invH[idx][idx] * (bestRun.vals[idx] ** 2) * s2;
          if (Number.isFinite(variance) && variance >= 0) {
            const seVal = Math.sqrt(variance);
            const lo = params[name] - tCrit * seVal;
            const hi = params[name] + tCrit * seVal;
            candSe[name] = seVal;
            candCi[name] = Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : null;
            anyValid = true;
          } else {
            candSe[name] = null;
            candCi[name] = null;
          }
        });
        if (anyValid) {
          se = candSe;
          ci95 = candCi;
        }
      }
    }

    // AICc for least-squares regression: K = p + 1 (includes residual variance)
    // Floor RSS at sst * 1e-20 so machine-epsilon ULP differences on noiseless
    // data do not let the nested 4-parameter mixed model beat an exact 3-param fit.
    const K = p + 1;
    const rssFloor = Math.max(1e-30, sst * 1e-20);
    const logTerm = n * Math.log(Math.max(rss, rssFloor) / n);
    const aicc = n > K + 1
      ? logTerm + 2 * K + (2 * K * (K + 1)) / (n - K - 1)
      : logTerm + 2 * K;

    const curveSteps = 40;
    const sMaxPlot = maxS * 1.1;
    const curves = inhibitorLevels.map((inh) => {
      const { apparentVmax, apparentKm } = apparentInhibitionParams(model, inh, params);
      const slope = apparentKm / apparentVmax;
      const intercept = 1 / apparentVmax;
      const curvePts = new Array(curveSteps);
      for (let k = 0; k < curveSteps; k += 1) {
        const s = (sMaxPlot * k) / (curveSteps - 1);
        curvePts[k] = {
          s,
          v: evalModelWithLogGrad(
            model,
            s,
            inh,
            params.vmax,
            params.km,
            params.ki,
            params.alpha ?? 1,
          ).v,
        };
      }
      return {
        inhibitor: inh,
        points: curvePts,
        slope,
        intercept,
        apparentVmax,
        apparentKm,
      };
    });

    const lineweaverBurk = curves.map(({
      inhibitor,
      slope,
      intercept,
      apparentVmax,
      apparentKm,
    }) => ({
      inhibitor,
      slope,
      intercept,
      apparentVmax,
      apparentKm,
    }));

    models[model] = {
      model,
      converged: bestRun.converged,
      params,
      p,
      n,
      dof,
      rss,
      r2,
      rmse,
      se,
      ci95,
      aicc,
      deltaAicc: null,
      akaikeWeight: 0,
      curves,
      lineweaverBurk,
    };
  }

  const convergedModels = INHIBITION_MODELS
    .map((m) => models[m])
    .filter((entry) => entry.converged && Number.isFinite(entry.aicc));
  const pool = convergedModels.length > 0 ? convergedModels : Object.values(models);
  const minAicc = Math.min(...pool.map((entry) => entry.aicc));

  let weightSum = 0;
  for (const entry of pool) {
    entry.deltaAicc = entry.aicc - minAicc;
    const rawW = Math.exp(-0.5 * entry.deltaAicc);
    entry.akaikeWeight = rawW;
    weightSum += rawW;
  }
  if (weightSum > 0) {
    for (const entry of pool) {
      entry.akaikeWeight /= weightSum;
    }
  }

  const ranking = [...Object.values(models)]
    .sort((a, b) => {
      if (a.converged !== b.converged) return a.converged ? -1 : 1;
      return a.aicc - b.aicc;
    })
    .map((entry) => ({
      model: entry.model,
      p: entry.p,
      rss: entry.rss,
      r2: entry.r2,
      rmse: entry.rmse,
      aicc: entry.aicc,
      deltaAicc: entry.deltaAicc,
      akaikeWeight: entry.akaikeWeight,
      params: entry.params,
      converged: entry.converged,
    }));

  return {
    n,
    inhibitorLevels,
    maxS,
    maxV,
    models,
    ranking,
    bestModel: ranking[0].model,
    points: clean,
  };
}

/**
 * Convert IC50 to thermodynamic inhibition constant Ki via exact
 * Cheng–Prusoff (1973) and Cer et al. (2009) relations.
 *
 * @param {object} params
 * @param {number} params.ic50
 * @param {number} params.substrate
 * @param {number} params.km
 * @param {'competitive'|'noncompetitive'|'uncompetitive'|'mixed'} [params.mode='competitive']
 * @param {number} [params.alpha=1]  Used only when `mode === 'mixed'`
 * @returns {{ mode: string, ic50: number, substrate: number, km: number, alpha: number|null, ki: number, kiPrime: number|null, sOverKm: number }}
 */
export function chengPrusoff({ ic50, substrate, km, mode = 'competitive', alpha = 1 }) {
  if (!INHIBITION_MODELS.includes(mode)) {
    fail('inhibitionInvalidModel', { model: mode });
  }
  const ic50Val = Number(ic50);
  const kmVal = Number(km);
  const sVal = Number(substrate);
  requirePositive(ic50Val, 'ic50');
  requirePositive(kmVal, 'km');
  if (mode === 'uncompetitive') {
    requirePositive(sVal, 'substrate');
  } else {
    requireNonNegative(sVal, 'substrate');
  }

  const sOverKm = sVal / kmVal;
  let ki;
  let kiPrime = null;
  let alphaOut = null;

  if (mode === 'competitive') {
    ki = ic50Val / (1 + sOverKm);
  } else if (mode === 'noncompetitive') {
    ki = ic50Val;
    kiPrime = ki;
  } else if (mode === 'uncompetitive') {
    ki = ic50Val / (1 + kmVal / sVal);
    kiPrime = ki;
  } else {
    const alphaVal = Number(alpha);
    requirePositive(alphaVal, 'alpha');
    alphaOut = alphaVal;
    ki = (ic50Val * (1 + sVal / (alphaVal * kmVal))) / (1 + sOverKm);
    kiPrime = ki * alphaVal;
  }

  return {
    mode,
    ic50: ic50Val,
    substrate: sVal,
    km: kmVal,
    alpha: alphaOut,
    ki,
    kiPrime,
    sOverKm,
  };
}
