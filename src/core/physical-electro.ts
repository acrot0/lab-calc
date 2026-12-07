/**
 * Physical chemistry, colligative properties, phase behaviour, and
 * electrochemistry (Nernst & standard reduction potentials).
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { fail, requireFinite, requireNonNegative, requirePositive } from './errors';
import {
  arrayMax,
  arrayMinMax,
  celsiusToKelvin,
  kelvinToCelsius,
  kjToJoules,
} from './branded';
import { brentRoot } from './linalg-opt';
import { linearFit, tQuantile } from './stats-dist';
import type { LinearFitResult } from './stats-dist';

/* ==========================================================================
   Physical & Electrochemical Constants
   ========================================================================== */

/** CODATA 2018 molar gas constant, J/(mol·K). */
export const R_GAS = 8.314462618;

/** Molar gas constant in kJ/(mol·K) for thermodynamic tables. */
export const R_KJ = R_GAS / 1000;

/** Ideal gas constant in L·atm/(mol·K) for osmometry. */
export const R_GAS_ATM = 0.08205736608096;

/** CODATA 2018 Faraday constant, C/mol. */
export const FARADAY = 96485.33212;

/** IUPAC standard reduction potentials, V vs SHE, aqueous, 298.15 K. */
export const STANDARD_POTENTIALS: Readonly<Record<string, number>> = {
  'Li+/Li': -3.0401,
  'K+/K': -2.931,
  'Ca2+/Ca': -2.868,
  'Na+/Na': -2.71,
  'Mg2+/Mg': -2.372,
  'Al3+/Al': -1.662,
  'Zn2+/Zn': -0.7618,
  'Fe2+/Fe': -0.447,
  'Ni2+/Ni': -0.257,
  'Pb2+/Pb': -0.1262,
  '2H+/H2': 0.0,
  'Cu2+/Cu': 0.3419,
  'Cu+/Cu': 0.521,
  'I2/I-': 0.5355,
  'Ag+/Ag': 0.7996,
  'Fe3+/Fe2+': 0.771,
  'O2/H2O': 1.229,
  'Br2/Br-': 1.087,
  'Cl2/Cl-': 1.35827,
  'MnO4-/Mn2+': 1.507,
  'F2/F-': 2.866,
};

export interface SolventConstants {
  readonly kb: number;
  readonly kf: number;
  readonly bp: number;
  readonly fp: number;
}

/**
 * Cryoscopic (Kf) and ebullioscopic (Kb) constants in K·kg/mol,
 * with normal boiling and freezing points in °C.
 */
export const SOLVENTS: Readonly<Record<string, SolventConstants>> = {
  water: { kb: 0.512, kf: 1.86, bp: 100.0, fp: 0.0 },
  benzene: { kb: 2.53, kf: 5.12, bp: 80.1, fp: 5.5 },
  aceticAcid: { kb: 3.07, kf: 3.90, bp: 118.1, fp: 16.6 },
  ethanol: { kb: 1.22, kf: 1.99, bp: 78.37, fp: -114.6 },
  cyclohexane: { kb: 2.79, kf: 20.2, bp: 80.74, fp: 6.47 },
  camphor: { kb: 5.95, kf: 39.7, bp: 207.4, fp: 178.4 },
  chloroform: { kb: 3.63, kf: 4.68, bp: 61.2, fp: -63.5 },
  phenol: { kb: 3.04, kf: 7.40, bp: 181.7, fp: 40.5 },
};

/** Molality above which the ideal-dilute colligative approximation loses validity. */
export const DILUTE_LIMIT = 0.5;

/* ==========================================================================
   Public Types
   ========================================================================== */

export type ReactionOrder = 0 | 1 | 2;
export type ReactionOrderKey = 'zero' | 'first' | 'second';

export interface KineticsPoint {
  readonly t: number;
  readonly c: number;
}

export interface ResidualPatternResult {
  readonly transitions: number;
  readonly expected: number;
  readonly curved: boolean;
  readonly exact: boolean;
}

export interface FitOrderResult {
  readonly order: ReactionOrder;
  readonly k: number;
  readonly r2: number;
  readonly fits: {
    readonly zero: LinearFitResult;
    readonly first: LinearFitResult;
    readonly second: LinearFitResult;
  };
  readonly intercept: number;
  readonly reliable: boolean;
  readonly residualPattern: ResidualPatternResult;
}

export interface ConcentrationAtInput {
  readonly order: number;
  readonly k: number;
  readonly initial: number;
  readonly time: number;
}

export interface ConcentrationAtResult {
  readonly conc: number;
  readonly exhausted: boolean;
}

export interface HalfLifeInput {
  readonly order: number;
  readonly k: number;
  readonly initial: number;
}

export interface ArrheniusPoint {
  readonly tempC: number;
  readonly k: number;
}

export interface ArrheniusOptions {
  readonly confidence?: number;
}

export interface ArrheniusResult {
  readonly Ea: number;
  readonly EaKJ: number;
  readonly EaUncertaintyKJ: number | null;
  readonly A: number;
  readonly lnA: number;
  readonly slope: number;
  readonly r2: number;
  readonly n: number;
  readonly confidence: number;
  readonly tempRangeC: [number, number];
  readonly tempSpanC: number;
  readonly rangeAdequate: boolean;
}

export interface MolarConductivityInput {
  readonly conductivityMsPerCm: number;
  readonly concMolPerL: number;
}

export interface MolarConductivityResult {
  readonly lambda: number;
  readonly kappaSPerCm: number;
}

export interface KohlrauschPoint {
  readonly conc: number;
  readonly lambda: number;
}

export interface KohlrauschResult {
  readonly limiting: number;
  readonly slope: number;
  readonly r2: number;
  readonly n: number;
  readonly plausible: boolean;
}

export interface DegreeOfDissociationInput {
  readonly lambda: number;
  readonly limiting: number;
}

export interface DegreeOfDissociationResult {
  readonly alpha: number;
  readonly valid: boolean;
  readonly complete: boolean;
  readonly percent: number;
}

export interface OstwaldInput {
  readonly alpha: number;
  readonly conc: number;
}

export interface OstwaldResult {
  readonly Ka: number;
  readonly pKa: number;
}

export interface GibbsEnergyInput {
  readonly deltaH: number;
  readonly deltaS: number;
  readonly tempC?: number;
}

export interface GibbsEnergyResult {
  readonly deltaG: number;
  readonly deltaH: number;
  readonly deltaS: number;
  readonly tempK: number;
  readonly entropyTermKJ: number;
  readonly spontaneous: boolean;
  readonly driving: 'enthalpy' | 'entropy';
}

export interface CrossoverTemperatureInput {
  /** Enthalpy change ΔH in kJ/mol. */
  readonly deltaH: number;
  /** Entropy change ΔS in J/(mol·K). */
  readonly deltaS: number;
}

export type CrossoverDirection =
  | 'spontaneousAbove'
  | 'spontaneousBelow'
  | 'alwaysSame';

export interface CrossoverTemperatureResult {
  readonly tempK: number;
  readonly tempC: number;
  readonly exists: boolean;
  readonly direction: CrossoverDirection;
}

export interface EquilibriumConstantInput {
  /** Standard Gibbs energy change ΔG° in kJ/mol. */
  readonly deltaG: number;
  readonly tempC?: number;
}

export interface EquilibriumConstantResult {
  readonly K: number;
  readonly lnK: number;
  readonly pK: number;
  readonly tempK: number;
}

export interface PhaseComponentInput {
  readonly label?: string;
  readonly meltingC: number;
  readonly fusionKJ: number;
}

export interface NormalizedPhaseComponent {
  readonly label: string;
  readonly meltingK: number;
  readonly meltingC: number;
  readonly fusionKJ: number;
  readonly fusionJ: number;
}

export interface EutecticInput {
  readonly a: PhaseComponentInput;
  readonly b: PhaseComponentInput;
  readonly points?: number;
}

export interface LiquidusSamplePoint {
  readonly xA: number;
  readonly tA: number;
  readonly tB: number;
  readonly liquidus: number;
}

export interface EutecticFoundResult {
  readonly exists: true;
  readonly eutecticTempK: number;
  readonly eutecticTempC: number;
  readonly xA: number;
  readonly xB: number;
  readonly a: NormalizedPhaseComponent;
  readonly b: NormalizedPhaseComponent;
  readonly curve: LiquidusSamplePoint[];
}

export interface EutecticNotFoundResult {
  readonly exists: false;
  readonly a: NormalizedPhaseComponent;
  readonly b: NormalizedPhaseComponent;
  readonly note: 'noCrossover';
}

export type EutecticResult = EutecticFoundResult | EutecticNotFoundResult;

export interface LiquidusAtInput {
  readonly a: PhaseComponentInput;
  readonly b: PhaseComponentInput;
  readonly xA: number;
}

export interface LiquidusAtResult {
  readonly tempK: number;
  readonly fromA: number;
  readonly fromB: number;
  readonly crystallising: string;
}

export interface ColligativeInput {
  readonly solvent: string;
  readonly molality: number;
  readonly i?: number;
}

export interface ColligativeWarning {
  readonly code: 'tooConcentrated';
  readonly params: { readonly molality: number; readonly limit: number };
}

export interface ColligativeResult {
  readonly kb: number;
  readonly kf: number;
  readonly i: number;
  readonly deltaTb: number;
  readonly deltaTf: number;
  readonly boilingPoint: number;
  readonly freezingPoint: number;
  readonly diluteWarning: ColligativeWarning | null;
}

export interface OsmoticPressureInput {
  readonly molarity: number;
  readonly i?: number;
  readonly tempC?: number;
}

export interface OsmoticPressureResult {
  readonly atm: number;
  readonly kPa: number;
  readonly osmolarity: number;
  readonly tempK: number;
}

export interface MolarMassFromFreezingPointInput {
  readonly solvent: string;
  readonly deltaTf: number;
  readonly massG: number;
  readonly solventKg: number;
  readonly i?: number;
}

export interface MolarMassFromFreezingPointResult {
  readonly molality: number;
  readonly moles: number;
  readonly molarMass: number;
  readonly kf: number;
}

export interface NernstInput {
  readonly e0: number;
  readonly n: number;
  readonly q: number;
  readonly tempC?: number;
}

export interface NernstResult {
  readonly e: number;
  readonly e0: number;
  readonly n: number;
  readonly q: number;
  readonly tempK: number;
  readonly logQ: number;
  readonly slope: number;
  readonly deltaGKJ: number;
  readonly equilibriumK: number | null;
  readonly log10K: number;
  readonly spontaneous: boolean;
}

export interface NernstLineInput extends NernstInput {
  readonly points?: number;
  readonly logQMin?: number;
  readonly logQMax?: number;
}

export interface NernstLinePoint {
  readonly logQ: number;
  readonly e: number;
}

export interface NernstLineResult {
  readonly points: NernstLinePoint[];
  readonly slope: number;
  readonly e0: number;
  readonly n: number;
  readonly tempK: number;
  readonly operatingPoint: NernstLinePoint;
  readonly zeroCrossing: number | null;
  readonly zeroCrossingAt: number;
  readonly logQMin: number;
  readonly logQMax: number;
}

export interface HalfCellsInput {
  readonly cathode: string;
  readonly anode: string;
}

export interface CellFromHalfCellsResult {
  readonly e0: number;
  readonly cathode: string;
  readonly anode: string;
  readonly cathodePotential: number;
  readonly anodePotential: number;
}

/* ==========================================================================
   Part 1: Chemical Kinetics & Arrhenius Analysis
   ========================================================================== */

function residualPattern(
  fit: LinearFitResult,
  transformed: ReadonlyArray<number>,
): ResidualPatternResult {
  const n = fit.residuals.length;
  const absResiduals = new Float64Array(n);
  const absValues = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    absResiduals[i] = Math.abs(fit.residuals[i]!);
    absValues[i] = Math.abs(transformed[i]!);
  }

  const maxResidual = arrayMax(absResiduals);
  const scale = arrayMax(absValues);
  if (maxResidual <= 1e-12 * scale) {
    return { transitions: 0, expected: 0, curved: false, exact: true };
  }

  const signs: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = Math.sign(fit.residuals[i]!);
    if (s !== 0) signs.push(s);
  }
  let transitions = 0;
  for (let i = 1; i < signs.length; i++) {
    if (signs[i] !== signs[i - 1]) transitions++;
  }
  const expected = (signs.length - 1) / 2;
  return {
    transitions,
    expected,
    curved: signs.length > 3 && transitions < (signs.length - 1) / 3,
    exact: false,
  };
}

/**
 * Fit zero-, first-, and second-order linearised rate laws to concentration-time
 * data, selecting the highest-R² order and reporting a residual runs diagnostic.
 */
export function fitOrder(points: ReadonlyArray<KineticsPoint>): FitOrderResult {
  if (!Array.isArray(points) || points.length < 3) {
    fail('curveTooFewPoints', { n: Array.isArray(points) ? points.length : 0 });
  }

  const n = points.length;
  const times = new Array<number>(n);
  const concs = new Array<number>(n);
  const lnConcs = new Array<number>(n);
  const invConcs = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    requireFinite(p.t, 'point');
    requireFinite(p.c, 'point');
    requirePositive(p.c, 'concentration');
    times[i] = p.t;
    concs[i] = p.c;
    lnConcs[i] = Math.log(p.c);
    invConcs[i] = 1 / p.c;
  }

  const fits = {
    zero: linearFit(times, concs),
    first: linearFit(times, lnConcs),
    second: linearFit(times, invConcs),
  };

  const keys: readonly ReactionOrderKey[] = ['zero', 'first', 'second'];
  let best: ReactionOrderKey = 'first';
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (fits[key].r2 > fits[best].r2) best = key;
  }

  const orderMap: Readonly<Record<ReactionOrderKey, ReactionOrder>> = {
    zero: 0,
    first: 1,
    second: 2,
  };
  const order = orderMap[best];
  const chosen = fits[best];
  const transformed = best === 'zero' ? concs : best === 'first' ? lnConcs : invConcs;
  const k = Math.abs(chosen.slope);

  return {
    order,
    k,
    r2: chosen.r2,
    fits,
    intercept: chosen.intercept,
    reliable: chosen.r2 >= 0.99,
    residualPattern: residualPattern(chosen, transformed),
  };
}

/** Predict remaining concentration after elapsed `time` for order 0, 1, or 2. */
export function concentrationAt({
  order,
  k,
  initial,
  time,
}: ConcentrationAtInput): ConcentrationAtResult {
  requireNonNegative(k, 'k');
  requirePositive(initial, 'initialConcentration');
  requireNonNegative(time, 'time');
  if (order !== 0 && order !== 1 && order !== 2) {
    fail('kineticsOrderUnsupported', { order });
  }

  if (order === 0) {
    const remaining = initial - k * time;
    return { conc: remaining > 0 ? remaining : 0, exhausted: k * time >= initial };
  }
  if (order === 1) {
    return { conc: initial * Math.exp(-k * time), exhausted: false };
  }
  const inv = 1 / initial + k * time;
  return { conc: 1 / inv, exhausted: false };
}

/** Half-life for a zero-, first-, or second-order reaction. */
export function halfLife({ order, k, initial }: HalfLifeInput): number {
  requirePositive(k, 'k');
  requirePositive(initial, 'initialConcentration');
  if (order === 0) return initial / (2 * k);
  if (order === 1) return Math.LN2 / k;
  if (order === 2) return 1 / (k * initial);
  fail('kineticsOrderUnsupported', { order });
}

/**
 * Arrhenius activation energy and pre-exponential factor from rate constants
 * measured at multiple temperatures (in °C), with Student-t confidence half-width.
 */
export function arrhenius(
  points: ReadonlyArray<ArrheniusPoint>,
  { confidence = 0.95 }: ArrheniusOptions = {},
): ArrheniusResult {
  if (!Array.isArray(points) || points.length < 3) {
    fail('arrheniusTooFewPoints', { n: Array.isArray(points) ? points.length : 0 });
  }
  requireFinite(confidence, 'confidence');
  if (!(confidence > 0 && confidence < 1)) {
    fail('mustBeInRange', { name: 'confidence', value: confidence, min: 0, max: 1 });
  }

  const n = points.length;
  const invT = new Array<number>(n);
  const lnK = new Array<number>(n);
  const temps = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    requireFinite(p.tempC, 'temperature');
    const kelvin = celsiusToKelvin(p.tempC);
    if (kelvin <= 0) fail('temperatureBelowAbsoluteZero', { tempC: p.tempC });
    requirePositive(p.k, 'rateConstant');
    invT[i] = 1 / kelvin;
    lnK[i] = Math.log(p.k);
    temps[i] = p.tempC;
  }

  const fit = linearFit(invT, lnK);
  const slope = fit.slope;
  const Ea = -slope * R_GAS;
  const lnA = fit.intercept;
  const A = Math.exp(lnA);

  const dof = n - 2;
  const slopeStdError =
    dof > 0 && fit.sxx > 0 ? Math.sqrt(fit.ssRes / dof / fit.sxx) : null;
  const tCrit = dof > 0 ? tQuantile(1 - (1 - confidence) / 2, dof) : null;
  const eaUncertainty =
    slopeStdError !== null && tCrit !== null ? slopeStdError * R_GAS * tCrit : null;

  const { min: minTempC, max: maxTempC } = arrayMinMax(temps);
  const tempSpanC = maxTempC - minTempC;

  return {
    Ea,
    EaKJ: Ea / 1000,
    EaUncertaintyKJ: eaUncertainty === null ? null : eaUncertainty / 1000,
    A,
    lnA,
    slope,
    r2: fit.r2,
    n,
    confidence,
    tempRangeC: [minTempC, maxTempC],
    tempSpanC,
    rangeAdequate: tempSpanC >= 20,
  };
}

/* ==========================================================================
   Part 2: Electrolyte Conductivity & Ostwald Dilution
   ========================================================================== */

/** Molar conductivity Λm (S·cm²/mol) from κ (mS/cm) and concentration (mol/L). */
export function molarConductivity({
  conductivityMsPerCm,
  concMolPerL,
}: MolarConductivityInput): MolarConductivityResult {
  requirePositive(conductivityMsPerCm, 'conductivity');
  requirePositive(concMolPerL, 'concentration');
  const kappaSPerCm = conductivityMsPerCm / 1000;
  return {
    lambda: (kappaSPerCm / concMolPerL) * 1000,
    kappaSPerCm,
  };
}

/** Limiting molar conductivity by Kohlrausch √c extrapolation: Λm = Λm° − K√c. */
export function kohlrausch(points: ReadonlyArray<KohlrauschPoint>): KohlrauschResult {
  if (!Array.isArray(points) || points.length < 3) {
    fail('curveTooFewPoints', { n: Array.isArray(points) ? points.length : 0 });
  }
  const n = points.length;
  const sqrtC = new Array<number>(n);
  const lambdas = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    requirePositive(p.conc, 'concentration');
    requirePositive(p.lambda, 'conductivity');
    sqrtC[i] = Math.sqrt(p.conc);
    lambdas[i] = p.lambda;
  }

  const fit = linearFit(sqrtC, lambdas);
  return {
    limiting: fit.intercept,
    slope: fit.slope,
    r2: fit.r2,
    n,
    plausible: fit.slope < 0,
  };
}

/** Degree of dissociation α = Λm / Λm° from conductivity ratio. */
export function degreeOfDissociation({
  lambda,
  limiting,
}: DegreeOfDissociationInput): DegreeOfDissociationResult {
  requirePositive(lambda, 'molarConductivity');
  requirePositive(limiting, 'limitingConductivity');
  const alpha = lambda / limiting;
  return {
    alpha,
    valid: alpha <= 1,
    complete: alpha >= 1,
    percent: alpha * 100,
  };
}

/** Ostwald dilution law: Ka = c·α² / (1 − α). */
export function ostwaldDilutionLaw({ alpha, conc }: OstwaldInput): OstwaldResult {
  requireFinite(alpha, 'alpha');
  requirePositive(conc, 'concentration');
  if (!(alpha > 0 && alpha < 1)) fail('alphaOutOfRange', { alpha });
  const Ka = (conc * alpha * alpha) / (1 - alpha);
  return { Ka, pKa: -Math.log10(Ka) };
}

/* ==========================================================================
   Part 3: Chemical Thermodynamics & Binary Eutectic Phase Behaviour
   ========================================================================== */

/** Gibbs free energy ΔG = ΔH − TΔS with ΔH in kJ/mol and ΔS in J/(mol·K). */
export function gibbsEnergy({
  deltaH,
  deltaS,
  tempC = 25,
}: GibbsEnergyInput): GibbsEnergyResult {
  requireFinite(deltaH, 'deltaH');
  requireFinite(deltaS, 'deltaS');
  requireFinite(tempC, 'temperature');
  const kelvin = celsiusToKelvin(tempC);
  if (kelvin <= 0) fail('temperatureBelowAbsoluteZero', { tempC });
  const entropyTermKJ = (deltaS * kelvin) / 1000;
  const deltaG = deltaH - entropyTermKJ;
  return {
    deltaG,
    deltaH,
    deltaS,
    tempK: kelvin,
    entropyTermKJ,
    spontaneous: deltaG < 0,
    driving: Math.abs(deltaH) > Math.abs(entropyTermKJ) ? 'enthalpy' : 'entropy',
  };
}

/**
 * Crossover temperature where ΔG = ΔH − TΔS changes sign:
 *
 *   T_crossover = (ΔH × 1000) / ΔS
 *
 * `deltaH` is in kJ/mol and `deltaS` is in J/(mol·K), matching `gibbsEnergy`.
 */
export function crossoverTemperature({
  deltaH,
  deltaS,
}: CrossoverTemperatureInput): CrossoverTemperatureResult {
  requireFinite(deltaH, 'deltaH');
  requireFinite(deltaS, 'deltaS');
  if (deltaS === 0) fail('crossoverUndefinedEntropy', {});
  const sameSign = deltaH !== 0 && (deltaH > 0) === (deltaS > 0);
  const tempK = kjToJoules(deltaH) / deltaS;
  return {
    tempK,
    tempC: kelvinToCelsius(tempK),
    exists: sameSign,
    direction: sameSign
      ? deltaH > 0
        ? 'spontaneousAbove'
        : 'spontaneousBelow'
      : 'alwaysSame',
  };
}

/** Equilibrium constant from standard Gibbs energy ΔG° (kJ/mol): ΔG° = −RT ln K. */
export function equilibriumConstant({
  deltaG,
  tempC = 25,
}: EquilibriumConstantInput): EquilibriumConstantResult {
  requireFinite(deltaG, 'deltaG');
  requireFinite(tempC, 'temperature');
  const kelvin = celsiusToKelvin(tempC);
  if (kelvin <= 0) fail('temperatureBelowAbsoluteZero', { tempC });
  const lnK = -kjToJoules(deltaG) / (R_GAS * kelvin);
  return {
    K: Math.exp(lnK),
    lnK,
    pK: -lnK / Math.LN10,
    tempK: kelvin,
  };
}

function normalizeComponent(
  comp: PhaseComponentInput | null | undefined,
  name: string,
): NormalizedPhaseComponent {
  if (!comp || typeof comp !== 'object') fail('phaseComponentMissing', { name });
  requireFinite(comp.meltingC, 'meltingPoint');
  const meltingK = celsiusToKelvin(comp.meltingC);
  if (meltingK <= 0) fail('temperatureBelowAbsoluteZero', { tempC: comp.meltingC });
  requirePositive(comp.fusionKJ, 'enthalpyOfFusion');
  return {
    label: comp.label ?? name,
    meltingK,
    meltingC: comp.meltingC,
    fusionKJ: comp.fusionKJ,
    fusionJ: kjToJoules(comp.fusionKJ),
  };
}

/**
 * Schröder-van Laar liquidus temperature for a single component at mole fraction `x`.
 * - `x <= 0`: component is absent (`-Infinity`, never its pure melting point)
 * - `x >= 1`: pure component (`comp.meltingK`)
 */
function liquidusTemperature(x: number, comp: NormalizedPhaseComponent): number {
  if (x <= 0) return -Infinity;
  if (x >= 1) return comp.meltingK;
  const invT = 1 / comp.meltingK - (Math.log(x) * R_GAS) / comp.fusionJ;
  return 1 / invT;
}

function sampleLiquidus(
  compA: NormalizedPhaseComponent,
  compB: NormalizedPhaseComponent,
  count: number,
): LiquidusSamplePoint[] {
  if (!Number.isInteger(count) || count < 2) {
    fail('pointsNotPositive', { points: count });
  }
  const points = new Array<LiquidusSamplePoint>(count + 1);
  for (let i = 0; i <= count; i++) {
    const xA = i / count;
    const tA = liquidusTemperature(xA, compA);
    const tB = liquidusTemperature(1 - xA, compB);
    // Pure-component boundaries satisfy liquidus(0) === Tm_B and liquidus(1) === Tm_A.
    points[i] = { xA, tA, tB, liquidus: Math.max(tA, tB) };
  }
  return points;
}

/**
 * Ideal (Schröder-van Laar) binary eutectic calculation and liquidus curve sampler.
 * Solves `T_A(xA) = T_B(1 - xA)` with Brent's method on `[1e-6, 1 - 1e-6]`.
 */
export function eutectic({ a, b, points = 50 }: EutecticInput): EutecticResult {
  const compA = normalizeComponent(a, 'a');
  const compB = normalizeComponent(b, 'b');
  if (!Number.isInteger(points) || points < 2) {
    fail('pointsNotPositive', { points });
  }

  const difference = (x: number): number =>
    liquidusTemperature(x, compA) - liquidusTemperature(1 - x, compB);

  const lo = 1e-6;
  const hi = 1 - 1e-6;
  const dLo = difference(lo);
  const dHi = difference(hi);
  if (dLo * dHi > 0) {
    return {
      exists: false,
      a: compA,
      b: compB,
      note: 'noCrossover',
    };
  }

  const xA = brentRoot(difference, lo, hi, 1e-12, 100);
  const tempK = liquidusTemperature(xA, compA);

  return {
    exists: true,
    eutecticTempK: tempK,
    eutecticTempC: kelvinToCelsius(tempK),
    xA,
    xB: 1 - xA,
    a: compA,
    b: compB,
    curve: sampleLiquidus(compA, compB, points),
  };
}

/**
 * Liquidus temperature at mole fraction `xA` of component A.
 * Satisfies exact pure-component boundaries:
 * - `liquidusAt({ a, b, xA: 0 }).tempK === Tm_B`
 * - `liquidusAt({ a, b, xA: 1 }).tempK === Tm_A`
 */
export function liquidusAt({ a, b, xA }: LiquidusAtInput): LiquidusAtResult {
  const compA = normalizeComponent(a, 'a');
  const compB = normalizeComponent(b, 'b');
  requireFinite(xA, 'moleFraction');
  if (xA < 0 || xA > 1) fail('moleFractionOutOfRange', { xA });

  const tA = liquidusTemperature(xA, compA);
  const tB = liquidusTemperature(1 - xA, compB);
  return {
    tempK: Math.max(tA, tB),
    fromA: tA,
    fromB: tB,
    crystallising: tA >= tB ? compA.label : compB.label,
  };
}

/* ==========================================================================
   Part 4: Colligative Properties & Osmometry
   ========================================================================== */

function resolveSolvent(name: string): SolventConstants {
  if (!Object.hasOwn(SOLVENTS, name)) {
    fail('unknownSolvent', { solvent: name, allowed: Object.keys(SOLVENTS) });
  }
  return SOLVENTS[name]!;
}

/** Boiling point elevation and freezing point depression: ΔTb = i·Kb·m, ΔTf = i·Kf·m. */
export function colligative({
  solvent: name,
  molality,
  i = 1,
}: ColligativeInput): ColligativeResult {
  const s = resolveSolvent(name);
  requireNonNegative(molality, 'molality');
  requirePositive(i, 'vanTHoffFactor');

  const deltaTb = i * s.kb * molality;
  const deltaTf = i * s.kf * molality;

  return {
    kb: s.kb,
    kf: s.kf,
    i,
    deltaTb,
    deltaTf,
    boilingPoint: s.bp + deltaTb,
    freezingPoint: s.fp - deltaTf,
    diluteWarning:
      molality > DILUTE_LIMIT
        ? { code: 'tooConcentrated', params: { molality, limit: DILUTE_LIMIT } }
        : null,
  };
}

/** Osmotic pressure by the van 't Hoff equation: π = i·M·R·T. */
export function osmoticPressure({
  molarity,
  i = 1,
  tempC = 25,
}: OsmoticPressureInput): OsmoticPressureResult {
  requireNonNegative(molarity, 'molarity');
  requirePositive(i, 'vanTHoffFactor');
  requireFinite(tempC, 'temperature');

  const tempK = celsiusToKelvin(tempC);
  if (tempK <= 0) fail('mustBePositive', { name: 'temperature', value: tempK });

  const atm = i * molarity * R_GAS_ATM * tempK;
  return {
    atm,
    kPa: atm * 101.325,
    osmolarity: i * molarity,
    tempK,
  };
}

/** Unknown solute molar mass from cryoscopic freezing point depression. */
export function molarMassFromFreezingPoint({
  solvent: name,
  deltaTf,
  massG,
  solventKg,
  i = 1,
}: MolarMassFromFreezingPointInput): MolarMassFromFreezingPointResult {
  const s = resolveSolvent(name);
  requirePositive(deltaTf, 'freezingPointDrop');
  requirePositive(massG, 'mass');
  requirePositive(solventKg, 'solventMass');
  requirePositive(i, 'vanTHoffFactor');

  const molality = deltaTf / (i * s.kf);
  const moles = molality * solventKg;
  return {
    molality,
    moles,
    molarMass: massG / moles,
    kf: s.kf,
  };
}

/* ==========================================================================
   Part 5: Electrochemistry (Nernst & Half-Cells)
   ========================================================================== */

/** Cell potential under non-standard conditions: E = E° − (RT / nF)·ln Q. */
export function nernst({ e0, n, q, tempC = 25 }: NernstInput): NernstResult {
  requirePositive(n, 'electrons');
  requirePositive(q, 'reactionQuotient');
  requireFinite(e0, 'e0');
  requireFinite(tempC, 'tempC');
  const tempK = celsiusToKelvin(tempC);
  requirePositive(tempK, 'temperature');

  const logQ = Math.log10(q);
  const slope = (R_GAS * tempK * Math.LN10) / (n * FARADAY);
  const e = e0 - slope * logQ;

  const log10K = e0 / slope;
  const equilibriumK = log10K > 300 ? null : 10 ** log10K;

  return {
    e,
    e0,
    n,
    q,
    tempK,
    logQ,
    slope,
    deltaGKJ: (-n * FARADAY * e) / 1000,
    equilibriumK,
    log10K,
    spontaneous: e > 0,
  };
}

/** Sample the Nernst line `E(log Q)` around the cell's operating point (`points >= 2`). */
export function nernstLine({
  e0,
  n,
  q,
  tempC = 25,
  points = 120,
  logQMin,
  logQMax,
}: NernstLineInput): NernstLineResult {
  requirePositive(n, 'electrons');
  requirePositive(q, 'reactionQuotient');
  requireFinite(e0, 'e0');
  if (!Number.isInteger(points) || points < 2) fail('pointsNotPositive', { points });

  const base = nernst({ e0, n, q, tempC });
  const logQ0 = base.logQ;
  const crossing = base.log10K;

  const lo = logQMin ?? logQ0 - 1;
  const hi = logQMax ?? logQ0 + 1;
  requireFinite(lo, 'logQMin');
  requireFinite(hi, 'logQMax');
  if (!(hi > lo)) fail('logRangeEmpty', { lo, hi });

  const out = new Array<NernstLinePoint>(points);
  const step = (hi - lo) / (points - 1);
  for (let i = 0; i < points; i++) {
    const logQ = lo + step * i;
    out[i] = { logQ, e: e0 - base.slope * logQ };
  }

  return {
    points: out,
    slope: base.slope,
    e0,
    n,
    tempK: base.tempK,
    operatingPoint: { logQ: logQ0, e: base.e },
    zeroCrossing: crossing >= lo && crossing <= hi ? crossing : null,
    zeroCrossingAt: crossing,
    logQMin: lo,
    logQMax: hi,
  };
}

/** Standard cell potential E°_cell = E°_cathode − E°_anode from tabulated reductions. */
export function cellFromHalfCells({
  cathode,
  anode,
}: HalfCellsInput): CellFromHalfCellsResult {
  if (!Object.hasOwn(STANDARD_POTENTIALS, cathode)) {
    fail('unknownHalfCell', { halfCell: cathode });
  }
  if (!Object.hasOwn(STANDARD_POTENTIALS, anode)) {
    fail('unknownHalfCell', { halfCell: anode });
  }
  const cathodePotential = STANDARD_POTENTIALS[cathode]!;
  const anodePotential = STANDARD_POTENTIALS[anode]!;
  return {
    e0: cathodePotential - anodePotential,
    cathode,
    anode,
    cathodePotential,
    anodePotential,
  };
}
