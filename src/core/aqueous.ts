/**
 * Aqueous solution chemistry:
 *   - Solution preparation (mass-for-molarity, dilutions, hydrate conversion, records)
 *   - Concentrated reagent conversions, molality, mole fraction, normality, Davies activity
 *   - Thermodynamic van 't Hoff pKa temperature correction & exact Kw-aware weak-acid pH
 *   - Buffers (Henderson–Hasselbalch, overflow-safe Van Slyke capacity, 96-well plate maps & CSV)
 *   - Ideal weak acid/base & percent solutions
 *   - Standard & custom molecular-biology buffer/media recipe library (injected storage only)
 *
 * Pure calculation module: zero DOM, React, Node, or browser-storage dependencies.
 */

import { planPipetteTransfer, type PipetteTransferPlan } from './bench';
import { fail, requireFinite, requireNonNegative, requirePositive, requireRange } from './errors';
import { molarMass } from './formula';
import { brentRoot } from './linalg-opt';

/* ==========================================================================
   Constants
   ========================================================================== */

/** CODATA 2018 gas constant in kJ/(mol·K). */
const R_KJ = 0.008314462618;
const LN10 = Math.LN10;
const ABSOLUTE_ZERO_C = -273.15;

/** Reference temperature (°C) for tabulated thermodynamic pKa values. */
export const PKA_REFERENCE_C = 25;
const PKA_REFERENCE_K = PKA_REFERENCE_C - ABSOLUTE_ZERO_C;

/** Standard enthalpy of water autoprotolysis (kJ/mol) at 25 °C. */
const WATER_IONIZATION_DELTA_H_KJ = 55.836;

/** Debye–Hückel A parameter for water at 25 °C and Davies empirical term B. */
const DH_A = 0.51;
const DAVIES_B = 0.3;
const DAVIES_I_MAX = 0.5;

/* ==========================================================================
   Solution Preparation (migrated from src/calc/solution.mjs)
   ========================================================================== */

export interface MassForMolarityResult {
  readonly massG: number;
  readonly molarMass: number;
  readonly moles: number;
}

/** Mass to weigh out to reach a target molarity in a given volume: `m = C · V(L) · M`. */
export function massForMolarity({
  formula,
  molarity,
  volumeMl,
}: {
  formula: string;
  molarity: number;
  volumeMl: number;
}): MassForMolarityResult {
  const M = molarMass(formula);
  requireNonNegative(molarity, 'molarity');
  requirePositive(volumeMl, 'volume');
  const moles = molarity * (volumeMl / 1000);
  return { massG: moles * M, molarMass: M, moles };
}

export interface DilutionResult {
  readonly stockVolumeMl: number;
  readonly diluentVolumeMl: number;
  readonly foldDilution: number | null;
}

/** Dilute a stock to a target concentration (`C1·V1 = C2·V2`). Refuses to dilute up. */
export function dilution({
  stockConc,
  targetConc,
  targetVolumeMl,
}: {
  stockConc: number;
  targetConc: number;
  targetVolumeMl: number;
}): DilutionResult {
  requirePositive(stockConc, 'stockConc');
  requireNonNegative(targetConc, 'targetConc');
  requirePositive(targetVolumeMl, 'targetVolumeMl');
  if (targetConc > stockConc) {
    fail('diluteUp', { target: targetConc, stock: stockConc });
  }
  const stockVolumeMl = (targetConc * targetVolumeMl) / stockConc;
  return {
    stockVolumeMl,
    diluentVolumeMl: targetVolumeMl - stockVolumeMl,
    foldDilution: targetConc === 0 ? null : stockConc / targetConc,
  };
}

export interface StockFromSolidResult extends MassForMolarityResult {
  readonly finalVolumeMl: number;
}

/** Prepare a stock solution from a solid: mass to weigh and final volume. */
export function stockFromSolid({
  formula,
  molarity,
  volumeMl,
}: {
  formula: string;
  molarity: number;
  volumeMl: number;
}): StockFromSolidResult {
  const { massG, molarMass: M, moles } = massForMolarity({ formula, molarity, volumeMl });
  return { massG, molarMass: M, moles, finalVolumeMl: volumeMl };
}

export type RetargetMode = 'lock-concentration' | 'lock-volume';

export interface GravimetricRetargetInput {
  readonly formula: string;
  readonly plannedMolarity: number;
  readonly plannedVolumeMl: number;
  readonly actualMassG: number;
  readonly purityPct?: number;
  readonly mode: RetargetMode;
}

export interface GravimetricRetargetResult {
  readonly mode: RetargetMode;
  readonly molarMass: number;
  readonly purityPct: number;
  readonly effectiveMassG: number;
  readonly plannedMassG: number;
  readonly massDeltaG: number;
  readonly massDeltaPct: number;
  readonly actualMoles: number;
  readonly actualVolumeMl: number;
  readonly actualMolarity: number;
  readonly volumeDeltaMl: number;
  readonly nearestFlaskMl: number;
  readonly exceedsStandardFlask: boolean;
  readonly deviationSeverity: 'ok' | 'warn' | 'high';
}

const STANDARD_FLASKS_ML = [5, 10, 25, 50, 100, 250, 500, 1000, 2000];

/** Close the mass balance for the specified hydrate, purity and constraint. */
export function retargetFromActualMass(input: GravimetricRetargetInput): GravimetricRetargetResult {
  return retargetWithMolarMass(input, molarMass(input.formula));
}

export function retargetWithMolarMass(input: Omit<GravimetricRetargetInput, 'formula'>, M: number): GravimetricRetargetResult {
  const { plannedMolarity, plannedVolumeMl, actualMassG, purityPct = 100, mode } = input;
  requirePositive(plannedMolarity, 'molarity');
  requirePositive(plannedVolumeMl, 'volumeMl');
  requirePositive(actualMassG, 'actualMassG');
  requireRange(purityPct, 'purityPct', 0, 100, { minInclusive: false });
  if (mode !== 'lock-concentration' && mode !== 'lock-volume') fail('retargetInvalidMode');
  requirePositive(M, 'molarMass');
  const purity = purityPct / 100;
  const plannedMassG = plannedMolarity * (plannedVolumeMl / 1000) * M / purity;
  const effectiveMassG = actualMassG * purity;
  const actualMoles = effectiveMassG / M;
  requirePositive(plannedMassG, 'massG');
  requirePositive(actualMoles, 'moles');
  const massDeltaG = actualMassG - plannedMassG;
  const massDeltaPct = (massDeltaG / plannedMassG) * 100;
  requireFinite(massDeltaPct, 'massDeltaPct');
  const ratio = actualMassG / plannedMassG;
  const lockConcentration = mode === 'lock-concentration';
  const actualVolumeMl = lockConcentration ? plannedVolumeMl * ratio : plannedVolumeMl;
  const actualMolarity = lockConcentration ? plannedMolarity : plannedMolarity * ratio;
  requirePositive(actualVolumeMl, 'volumeMl');
  requirePositive(actualMolarity, 'molarity');
  const nearestFlaskMl = STANDARD_FLASKS_ML.reduce((nearest, candidate) =>
    Math.abs(candidate - actualVolumeMl) < Math.abs(nearest - actualVolumeMl) ? candidate : nearest);
  const deviation = Math.abs(massDeltaPct);
  return {
    mode, molarMass: M, purityPct, effectiveMassG, plannedMassG, massDeltaG, massDeltaPct,
    actualMoles, actualVolumeMl, actualMolarity, volumeDeltaMl: actualVolumeMl - plannedVolumeMl,
    nearestFlaskMl, exceedsStandardFlask: lockConcentration && actualVolumeMl > plannedVolumeMl,
    deviationSeverity: deviation <= 2 ? 'ok' : deviation <= 10 ? 'warn' : 'high',
  };
}

export interface HydrateConvertInput {
  readonly anhydrousFormula?: string | null;
  readonly hydrateFormula?: string | null;
  readonly waters?: number;
  readonly massG?: number;
}

export interface HydrateConvertResult {
  readonly anhydrousFormula: string;
  readonly hydrateFormula: string;
  readonly waters: number;
  readonly anhydrousMw: number;
  readonly hydrateMw: number;
  readonly factor: number;
  readonly inputMassG: number;
  readonly hydrateMassG: number;
  readonly anhydrousMassG: number;
  readonly waterMassPct: number;
  readonly waterMassG: number;
}

/** Convert between an anhydrous salt mass and its hydrated equivalent. */
export function hydrateConvert({
  anhydrousFormula,
  hydrateFormula,
  waters,
  massG,
}: HydrateConvertInput = {}): HydrateConvertResult {
  const waterMw = molarMass('H2O');
  const hasAnhydrous = typeof anhydrousFormula === 'string'
    ? anhydrousFormula.trim().length > 0
    : anhydrousFormula != null;
  const hasHydrate = typeof hydrateFormula === 'string'
    ? hydrateFormula.trim().length > 0
    : hydrateFormula != null;

  let resolvedAnhydrousFormula: string;
  let resolvedHydrateFormula: string;
  let resolvedWaters: number;
  let anhydrousMw: number;
  let hydrateMw: number;

  if (hasAnhydrous && hasHydrate) {
    resolvedAnhydrousFormula = typeof anhydrousFormula === 'string'
      ? anhydrousFormula.trim()
      : String(anhydrousFormula);
    resolvedHydrateFormula = typeof hydrateFormula === 'string'
      ? hydrateFormula.trim()
      : String(hydrateFormula);
    anhydrousMw = molarMass(resolvedAnhydrousFormula);
    hydrateMw = molarMass(resolvedHydrateFormula);
    resolvedWaters = Math.max(0, (hydrateMw - anhydrousMw) / waterMw);
  } else if (hasAnhydrous) {
    resolvedAnhydrousFormula = typeof anhydrousFormula === 'string'
      ? anhydrousFormula.trim()
      : String(anhydrousFormula);
    anhydrousMw = molarMass(resolvedAnhydrousFormula);
    requireNonNegative(waters, 'waters');
    resolvedWaters = waters;
    hydrateMw = anhydrousMw + resolvedWaters * waterMw;
    resolvedHydrateFormula = resolvedWaters === 0
      ? resolvedAnhydrousFormula
      : `${resolvedAnhydrousFormula}·${resolvedWaters === 1 ? '' : resolvedWaters}H2O`;
  } else if (hasHydrate) {
    if (typeof hydrateFormula !== 'string' || hydrateFormula.trim().length === 0) {
      fail('formulaEmpty');
    }
    const trimmed = hydrateFormula.trim();
    const match = /[·.](\d*(?:\.\d+)?)H2O$/i.exec(trimmed);
    if (match) {
      resolvedAnhydrousFormula = trimmed.slice(0, match.index).trim();
      resolvedWaters = match[1] === '' ? 1 : Number(match[1]);
    } else {
      resolvedAnhydrousFormula = trimmed;
      resolvedWaters = 0;
    }
    anhydrousMw = molarMass(resolvedAnhydrousFormula);
    hydrateMw = anhydrousMw + resolvedWaters * waterMw;
    resolvedHydrateFormula = trimmed;
  } else {
    fail('formulaEmpty');
  }

  requirePositive(massG, 'massG');

  const factor = hydrateMw / anhydrousMw;
  const hydrateMassG = massG * factor;
  const anhydrousMassG = massG / factor;
  const waterMassPct = hydrateMw > 0 ? ((hydrateMw - anhydrousMw) / hydrateMw) * 100 : 0;
  const waterMassG = hydrateMassG - massG;

  return {
    anhydrousFormula: resolvedAnhydrousFormula,
    hydrateFormula: resolvedHydrateFormula,
    waters: resolvedWaters,
    anhydrousMw,
    hydrateMw,
    factor,
    inputMassG: massG,
    hydrateMassG,
    anhydrousMassG,
    waterMassPct,
    waterMassG,
  };
}

/** Serialize a calculation record for history logs without mutating the caller's object. */
export function serializeRecord(
  record: Readonly<Record<string, unknown>>,
  now: Date = new Date(),
): string {
  return JSON.stringify({ ...record, at: now.toISOString() });
}

const KIND_LABELS: Readonly<Record<string, string>> = Object.freeze({
  massForMolarity: '称量配制',
  stockFromSolid: '称量配制',
  dilution: '稀释',
  dilutionSeries: '梯度稀释',
  bufferRecipe: '缓冲液',
});

const fmtFixed = (n: unknown, digits = 2): string =>
  typeof n === 'number' ? n.toFixed(digits) : '?';

export interface HistoryRecordLike {
  readonly kind?: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly outputs?: Readonly<Record<string, unknown>>;
}

/** Tolerant one-line summary for history lists. */
export function summarizeRecord(record?: HistoryRecordLike | null): string {
  const kind = record?.kind ?? 'unknown';
  const i = record?.inputs ?? {};
  const o = record?.outputs ?? {};
  switch (kind) {
    case 'massForMolarity':
    case 'stockFromSolid':
      return `称取 ${fmtFixed(o.massG)} g ${i.formula}，定容至 ${i.volumeMl} mL（${i.molarity} mol/L）`;
    case 'dilution':
      return `取 ${fmtFixed(o.stockVolumeMl)} mL 母液 + ${fmtFixed(o.diluentVolumeMl)} mL 溶剂（${i.stockConc} → ${i.targetConc}）`;
    case 'dilutionSeries':
      return `${i.steps} 级 ${i.factor}× 梯度稀释（母液 ${i.stockConc}，每管 ${i.stepVolumeMl} mL）`;
    case 'bufferRecipe':
      return `缓冲液 pH ${i.targetPh}（pKa ${i.pKa}）`;
    case 'phCalc':
      return `${i.kind === 'acid' ? '弱酸' : '弱碱'} pK ${i.pk}、${i.conc} mol/L`;
    case 'titrationCurve':
      return `滴定曲线 弱酸 pKa ${i.pKa}、${i.conc} mol/L ${i.volumeMl} mL`;
    case 'percentSolution':
      return o.massG != null
        ? `配制 ${i.percent}% (w/v) ${i.formula} ${i.volumeMl} mL`
        : `${i.molarity} mol/L ${i.formula} 换算百分比`;
    default:
      return Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind]! : `${kind}`;
  }
}

/* ==========================================================================
   Concentrated Reagents, Concentration Units & Davies Activity (reagent.mjs)
   ========================================================================== */

export interface MolarityFromPercentResult {
  readonly molarity: number;
  readonly gramsPerL: number;
  readonly molarMass: number;
}

/** Molarity of a concentrated reagent from weight percent (%w/w) and density (g/mL). */
export function molarityFromPercent({
  percent,
  density,
  formula,
}: {
  percent: number;
  density: number;
  formula: string;
}): MolarityFromPercentResult {
  requireFinite(percent, 'percent');
  requirePositive(density, 'density');
  if (percent < 0 || percent > 100) fail('percentOutOfRange', { percent });
  const M = molarMass(formula);
  const gramsPerL = 1000 * density * (percent / 100);
  return { molarity: gramsPerL / M, gramsPerL, molarMass: M };
}

export interface VolumeForMolarityResult {
  readonly volumeMl: number;
  readonly stockMolarity: number;
  readonly gramsPerL: number;
}

/** Volume of concentrated reagent required to prepare a target molarity and volume. */
export function volumeForMolarity({
  percent,
  density,
  formula,
  targetMolarity,
  targetVolumeMl,
}: {
  percent: number;
  density: number;
  formula: string;
  targetMolarity: number;
  targetVolumeMl: number;
}): VolumeForMolarityResult {
  requireNonNegative(targetMolarity, 'molarity');
  requirePositive(targetVolumeMl, 'volume');
  const stock = molarityFromPercent({ percent, density, formula });
  if (targetMolarity > stock.molarity) {
    fail('diluteUp', { target: targetMolarity, stock: Number(stock.molarity.toFixed(3)) });
  }
  const volumeMl = (targetMolarity * targetVolumeMl) / stock.molarity;
  return { volumeMl, stockMolarity: stock.molarity, gramsPerL: stock.gramsPerL };
}

/** Equivalent weight = molar mass / number of reactive equivalents. */
export function equivalentWeight({ formula, n }: { formula: string; n: number }): number {
  if (!Number.isInteger(n) || n <= 0) fail('mustBePositive', { name: 'equivalents', value: n });
  return molarMass(formula) / n;
}

/** Normality = molarity × equivalents per mole. */
export function normality({ molarity, n }: { molarity: number; n: number }): number {
  requireNonNegative(molarity, 'molarity');
  if (!Number.isInteger(n) || n <= 0) fail('mustBePositive', { name: 'equivalents', value: n });
  const result = molarity * n;
  requireFinite(result, 'normality');
  return result;
}

export function molarityFromNormality({ normality: concentration, n }: { normality: number; n: number }): number {
  requireNonNegative(concentration, 'normality');
  if (!Number.isInteger(n) || n <= 0) fail('mustBePositive', { name: 'equivalents', value: n });
  return concentration / n;
}

/** Molality = moles of solute per kilogram of solvent. */
export function molality({
  molesSolute,
  solventKg,
}: {
  molesSolute: number;
  solventKg: number;
}): number {
  requireNonNegative(molesSolute, 'moles');
  requirePositive(solventKg, 'solventMass');
  return molesSolute / solventKg;
}

/** Mole fraction of solute in solution. */
export function moleFraction({
  molesSolute,
  molesSolvent,
}: {
  molesSolute: number;
  molesSolvent: number;
}): number {
  requireNonNegative(molesSolute, 'moles');
  requireNonNegative(molesSolvent, 'moles');
  const total = molesSolute + molesSolvent;
  if (total <= 0) fail('mustBePositive', { name: 'totalMoles', value: total });
  return molesSolute / total;
}

export interface IonSpec {
  readonly conc: number;
  readonly charge: number;
}

/** Ionic strength: `I = 0.5 · Σ c_i · z_i²`. */
export function ionicStrength(ions: readonly IonSpec[]): number {
  if (!Array.isArray(ions)) fail('mustBeFinite', { name: 'ions' });
  let sum = 0;
  for (const ion of ions) {
    const { conc, charge } = ion ?? {};
    requireNonNegative(conc, 'concentration');
    requireFinite(charge, 'charge');
    sum += conc * charge * charge;
  }
  return 0.5 * sum;
}

/** Davies activity coefficient: `log10(γ) = -A·z²·(√I/(1+√I) - 0.3·I)`. */
export function activityCoefficient({
  ionicStrength: I,
  charge,
}: {
  ionicStrength: number;
  charge: number;
}): number {
  requireNonNegative(I, 'ionicStrength');
  if (!Number.isInteger(charge)) fail('chargeNotInteger', { charge });
  if (I === 0 || charge === 0) return 1;
  const sqrtI = Math.sqrt(I);
  return 10 ** (-DH_A * charge * charge * (sqrtI / (1 + sqrtI) - DAVIES_B * I));
}

/** Whether an ionic strength lies within the empirical Davies validity range (`I <= 0.5 M`). */
export const withinDaviesRange = (I: number): boolean =>
  Number.isFinite(I) && I >= 0 && I <= DAVIES_I_MAX;

/* ==========================================================================
   Thermodynamic Activity, van 't Hoff pKa & Exact Kw Weak-Acid pH (activity.mjs)
   ========================================================================== */

export interface PkaEnthalpyEntry {
  readonly pKa25: number;
  /** Standard IUPAC enthalpy of ionization ΔH° (kJ/mol) for HA -> H+ + A- at 25 °C. */
  readonly deltaH: number;
  readonly acidCharge: number;
  readonly baseCharge: number;
}

/**
 * Standard IUPAC enthalpies of ionization ΔH° (kJ/mol at 25 °C, Goldberg et al. 2002 / NIST)
 * for common laboratory buffers. Endothermic ionizations (ΔH° > 0, e.g. Tris +47.45,
 * Phosphate pKa2 +4.1, Ammonia +52.2) decrease in pKa as temperature rises.
 */
export const PKA_ENTHALPY: Readonly<Record<string, PkaEnthalpyEntry>> = Object.freeze({
  acetate: Object.freeze({ pKa25: 4.76, deltaH: -0.41, acidCharge: 0, baseCharge: -1 }),
  carbonate: Object.freeze({ pKa25: 6.35, deltaH: 9.1, acidCharge: 0, baseCharge: -1 }),
  phosphate: Object.freeze({ pKa25: 2.15, deltaH: -7.9, acidCharge: 0, baseCharge: -1 }),
  phosphate2: Object.freeze({ pKa25: 7.20, deltaH: 4.1, acidCharge: -1, baseCharge: -2 }),
  tris: Object.freeze({ pKa25: 8.06, deltaH: 47.45, acidCharge: 1, baseCharge: 0 }),
  ammonia: Object.freeze({ pKa25: 9.25, deltaH: 52.2, acidCharge: 1, baseCharge: 0 }),
  pyridine: Object.freeze({ pKa25: 5.23, deltaH: 20.1, acidCharge: 1, baseCharge: 0 }),
  hepes: Object.freeze({ pKa25: 7.55, deltaH: 20.4, acidCharge: 0, baseCharge: -1 }),
  mes: Object.freeze({ pKa25: 6.10, deltaH: 14.8, acidCharge: 0, baseCharge: -1 }),
  citrate: Object.freeze({ pKa25: 6.40, deltaH: -3.36, acidCharge: -1, baseCharge: -2 }),
  borate: Object.freeze({ pKa25: 9.24, deltaH: 13.8, acidCharge: 0, baseCharge: -1 }),
});

export interface BufferPreset extends PkaEnthalpyEntry {
  readonly name: string;
  readonly kind: 'acid' | 'base';
  readonly presetPk: number;
}

export const BUFFER_PRESETS: readonly BufferPreset[] = Object.freeze(
  Object.entries(PKA_ENTHALPY).map(([name, v]) => {
    const isBase = v.baseCharge === 0;
    return Object.freeze({
      name,
      pKa25: v.pKa25,
      deltaH: v.deltaH,
      acidCharge: v.acidCharge,
      baseCharge: v.baseCharge,
      kind: isBase ? 'base' : 'acid',
      presetPk: isBase ? 14 - v.pKa25 : v.pKa25,
    });
  }),
);

/** Look up a buffer preset by name. */
export const bufferPreset = (name: string): BufferPreset | undefined =>
  BUFFER_PRESETS.find((p) => p.name === name);

/**
 * Temperature-corrected pKa via the standard IUPAC van 't Hoff equation:
 *
 *   pKa(T) = pKa(T0) + (ΔH° / (ln(10)·R)) · (1/T − 1/T0)
 *
 * For endothermic ionization (ΔH° > 0, e.g. Tris +47.45 kJ/mol, Phosphate pKa2
 * +4.1 kJ/mol), raising T lowers pKa (`dpKa/dT = -ΔH°/(ln(10)·R·T²) < 0`).
 */
export function pKaAt({
  pKa25,
  deltaH,
  tempC,
}: {
  pKa25: number;
  deltaH: number;
  tempC: number;
}): number {
  requireFinite(pKa25, 'pKa');
  requireFinite(deltaH, 'deltaH');
  requireFinite(tempC, 'temperature');
  if (tempC <= ABSOLUTE_ZERO_C) fail('temperatureBelowAbsoluteZero', { tempC });
  const T = tempC - ABSOLUTE_ZERO_C;
  return pKa25 + (deltaH / (LN10 * R_KJ)) * (1 / T - 1 / PKA_REFERENCE_K);
}

/** Thermodynamic water autoprotolysis constant Kw(T). Exact `1e-14` at 25 °C. */
function kwAtTempC(tempC: number): number {
  if (tempC === PKA_REFERENCE_C) return 1e-14;
  const pKw = pKaAt({ pKa25: 14.0, deltaH: WATER_IONIZATION_DELTA_H_KJ, tempC });
  return 10 ** -pKw;
}

/** Activity coefficient for a species of integer charge `charge` at ionic strength `I`. */
export function gammaFor(charge: number, I: number): number {
  if (charge === 0) return 1;
  return activityCoefficient({ ionicStrength: I, charge });
}

interface WeakAcidState {
  readonly x: number;
  readonly oh: number;
  readonly acidConc: number;
  readonly baseConc: number;
  readonly gammaH: number;
  readonly gammaAcid: number;
  readonly gammaBase: number;
}

/**
 * Solve exact electroneutrality with water autoprotolysis at fixed ionic strength `I`:
 *
 *   [H+] - Kw_cond/[H+] - C·Ka_cond/([H+] + Ka_cond) = 0
 *
 * Strictly monotonic in `u = log10([H+])`, guaranteeing `[H+] > sqrt(Kw_cond)`
 * (so pH of any weak acid at any dilution never exceeds `0.5 * pKw`).
 */
function solveWeakAcidAtI(
  pKa: number,
  conc: number,
  charge: number,
  I: number,
  kw: number,
): WeakAcidState {
  const gammaH = gammaFor(1, I);
  const gammaOh = gammaH;
  const gammaAcid = gammaFor(charge, I);
  const gammaBase = gammaFor(charge - 1, I);

  const kwCond = kw / (gammaH * gammaOh);
  const ka = 10 ** -pKa;
  const kaCond = (ka * gammaAcid) / (gammaH * gammaBase);

  let h: number;
  if (!Number.isFinite(kaCond)) {
    // Strong-acid limit: complete dissociation HA -> H+ + A-
    h = 0.5 * (conc + Math.sqrt(conc * conc + 4 * kwCond));
  } else if (kaCond <= 0) {
    // Pure-water limit
    h = Math.sqrt(kwCond);
  } else {
    const sqrtKw = Math.sqrt(kwCond);
    const uLo = Math.log10(sqrtKw) - 0.05;
    const hHi = Math.max(conc + sqrtKw, 1e-6) * 2;
    const uHi = Math.log10(hHi);

    const residual = (u: number): number => {
      const H = 10 ** u;
      return H - kwCond / H - (conc * kaCond) / (H + kaCond);
    };

    const uRoot = brentRoot(residual, uLo, uHi, 1e-13, 100);
    h = 10 ** uRoot;
  }

  const oh = kwCond / h;
  const baseConc = !Number.isFinite(kaCond) ? conc : (conc * kaCond) / (h + kaCond);
  const acidConc = Math.max(0, conc - baseConc);

  return { x: h, oh, acidConc, baseConc, gammaH, gammaAcid, gammaBase };
}

export interface WeakAcidPhActivityResult {
  readonly ph: number;
  readonly concH: number;
  readonly gammaH: number;
  readonly gammaAcid: number;
  readonly gammaBase: number;
  readonly ionicStrength: number;
  readonly inDaviesRange: boolean;
}

/**
 * Activity- and Kw-corrected pH of a monoprotic weak acid `HA^z <-> H+ + A^(z-1)`.
 *
 * When `ionicStrength` is omitted, self-consistently solves ionic strength including
 * `H+`, `OH-`, undissociated charged acid `HA^z`, conjugate base `A^(z-1)`, and the
 * univalent electroneutrality counterion (`|z|·C`). Water autoprotolysis `Kw(T)` is
 * always included in the exact charge balance so ultra-dilute weak acids never exceed pH 7.
 */
export function weakAcidPhActivity({
  pKa,
  conc,
  charge = 0,
  ionicStrength: given,
  tempC = PKA_REFERENCE_C,
}: {
  pKa: number;
  conc: number;
  charge?: number;
  ionicStrength?: number | null;
  tempC?: number;
}): WeakAcidPhActivityResult {
  requireFinite(pKa, 'pKa');
  requirePositive(conc, 'concentration');
  requireFinite(charge, 'charge');
  if (!Number.isInteger(charge)) fail('chargeNotInteger', { charge });
  requireFinite(tempC, 'temperature');
  if (tempC <= ABSOLUTE_ZERO_C) fail('temperatureBelowAbsoluteZero', { tempC });

  const kw = kwAtTempC(tempC);

  const finish = (s: WeakAcidState, I: number): WeakAcidPhActivityResult => ({
    ph: -Math.log10(s.gammaH * s.x),
    concH: s.x,
    gammaH: s.gammaH,
    gammaAcid: s.gammaAcid,
    gammaBase: s.gammaBase,
    ionicStrength: I,
    inDaviesRange: withinDaviesRange(I),
  });

  if (given !== undefined && given !== null) {
    requireNonNegative(given, 'ionicStrength');
    return finish(solveWeakAcidAtI(pKa, conc, charge, given, kw), given);
  }

  // Exact ionic strength from all species + univalent counterion (conc = |z| * C, charge = ±1).
  const counterConc = Math.abs(charge) * conc;
  const computeI = (s: WeakAcidState): number =>
    0.5 * (
      s.x
      + s.oh
      + s.acidConc * charge * charge
      + s.baseConc * (charge - 1) * (charge - 1)
      + counterConc
    );

  // Start from the undissociated salt baseline ionic strength.
  let I = 0.5 * (conc * charge * charge + counterConc);
  let s = solveWeakAcidAtI(pKa, conc, charge, I, kw);
  for (let iter = 0; iter < 20; iter++) {
    const nextI = computeI(s);
    const diff = Math.abs(nextI - I);
    I = nextI > 0.5 ? 0.5 * (I + nextI) : nextI;
    s = solveWeakAcidAtI(pKa, conc, charge, I, kw);
    if (diff <= 1e-12 * Math.max(1, I)) break;
  }

  return finish(s, computeI(s));
}

export interface HendersonActivityResult {
  readonly ph: number;
  readonly ratio: number;
  readonly gammaAcid: number;
  readonly gammaBase: number;
  readonly ionicStrength: number;
  readonly shift: number;
  readonly inDaviesRange: boolean;
}

/** Henderson–Hasselbalch equation corrected with Davies ionic activities. */
export function hendersonHasselbalchActivity({
  pKa,
  acidConc,
  baseConc,
  ionicStrength: I = 0,
  acidCharge = 0,
  baseCharge = -1,
}: {
  pKa: number;
  acidConc: number;
  baseConc: number;
  ionicStrength?: number;
  acidCharge?: number;
  baseCharge?: number;
}): HendersonActivityResult {
  requireFinite(pKa, 'pKa');
  requirePositive(acidConc, 'acidConc');
  requirePositive(baseConc, 'baseConc');
  requireNonNegative(I, 'ionicStrength');
  const gAcid = gammaFor(acidCharge, I);
  const gBase = gammaFor(baseCharge, I);
  const ratio = (gBase * baseConc) / (gAcid * acidConc);
  return {
    ph: pKa + Math.log10(ratio),
    ratio,
    gammaAcid: gAcid,
    gammaBase: gBase,
    ionicStrength: I,
    shift: Math.log10(gBase / gAcid),
    inDaviesRange: withinDaviesRange(I),
  };
}

export interface IonicStrengthResult {
  readonly ionicStrength: number;
  readonly inDaviesRange: boolean;
}

/** Ionic strength of an electrolyte mixture with Davies-range validity flag. */
export function ionicStrengthOf({ ions }: { ions: readonly IonSpec[] }): IonicStrengthResult {
  const I = ionicStrength(ions);
  return { ionicStrength: I, inDaviesRange: withinDaviesRange(I) };
}

/** Overflow-safe Henderson–Hasselbalch acid/base fraction split from `delta = pH - pKa`. */
function splitAcidBaseFractions(delta: number): { alphaAcid: number; alphaBase: number; pairFactor: number } {
  if (delta >= 0) {
    const inv = 10 ** -delta;
    const denom = 1 + inv;
    return {
      alphaBase: 1 / denom,
      alphaAcid: inv / denom,
      pairFactor: inv / (denom * denom),
    };
  }
  const fwd = 10 ** delta;
  const denom = 1 + fwd;
  return {
    alphaAcid: 1 / denom,
    alphaBase: fwd / denom,
    pairFactor: fwd / (denom * denom),
  };
}

export interface CorrectedBufferResult {
  readonly pKa25: number;
  readonly pKa: number;
  readonly pKaShift: number;
  readonly tempC: number;
  readonly ratio: number;
  readonly acidConc: number;
  readonly baseConc: number;
  readonly totalConc: number;
  readonly ionicStrength: number;
  readonly ph: number;
  readonly gammaAcid: number;
  readonly gammaBase: number;
  readonly activityShift: number;
  readonly idealPh: number;
  readonly inDaviesRange: boolean;
}

/** Full buffer model applying temperature (van 't Hoff), counterion ionic strength, and Davies activity. */
export function correctedBuffer({
  pKa25,
  deltaH = 0,
  tempC = PKA_REFERENCE_C,
  targetPh,
  totalConc,
  backgroundSalt = 0,
  acidCharge = 0,
  baseCharge = -1,
}: {
  pKa25: number;
  deltaH?: number;
  tempC?: number;
  targetPh: number;
  totalConc: number;
  backgroundSalt?: number;
  acidCharge?: number;
  baseCharge?: number;
}): CorrectedBufferResult {
  requireFinite(pKa25, 'pKa');
  requireFinite(deltaH, 'deltaH');
  requireFinite(targetPh, 'targetPh');
  requirePositive(totalConc, 'totalConc');
  requireNonNegative(backgroundSalt, 'backgroundSalt');
  if (!Number.isInteger(acidCharge)) fail('chargeNotInteger', { charge: acidCharge });
  if (!Number.isInteger(baseCharge)) fail('chargeNotInteger', { charge: baseCharge });

  const pKa = pKaAt({ pKa25, deltaH, tempC });
  const delta = targetPh - pKa;
  const { alphaAcid, alphaBase } = splitAcidBaseFractions(delta);
  const ratio = 10 ** delta;
  const baseConc = totalConc * alphaBase;
  const acidConc = totalConc * alphaAcid;

  const ions: IonSpec[] = [
    { conc: acidConc, charge: acidCharge },
    { conc: baseConc, charge: baseCharge },
  ];

  const netCharge = acidConc * acidCharge + baseConc * baseCharge;
  if (netCharge !== 0) {
    ions.push({ conc: Math.abs(netCharge), charge: -Math.sign(netCharge) });
  }
  if (backgroundSalt > 0) {
    ions.push({ conc: backgroundSalt, charge: 1 }, { conc: backgroundSalt, charge: -1 });
  }

  const { ionicStrength: I } = ionicStrengthOf({ ions });
  const corrected = hendersonHasselbalchActivity({
    pKa,
    acidConc,
    baseConc,
    ionicStrength: I,
    acidCharge,
    baseCharge,
  });

  return {
    pKa25,
    pKa,
    pKaShift: pKa - pKa25,
    tempC,
    ratio,
    acidConc,
    baseConc,
    totalConc,
    ionicStrength: I,
    ph: corrected.ph,
    gammaAcid: corrected.gammaAcid,
    gammaBase: corrected.gammaBase,
    activityShift: corrected.shift,
    idealPh: pKa25 + Math.log10(ratio),
    inDaviesRange: corrected.inDaviesRange,
  };
}

/* ==========================================================================
   Buffers, Van Slyke Capacity & 96-Well Plate Maps (buffer.mjs)
   ========================================================================== */

const USEFUL_RANGE = 1;
const PH_MIN = 0;
const PH_MAX = 14;

/** Ideal Henderson–Hasselbalch: `pH = pKa + log10([A-]/[HA])`. */
export function hendersonHasselbalch({
  pKa,
  acidConc,
  baseConc,
}: {
  pKa: number;
  acidConc: number;
  baseConc: number;
}): number {
  requireFinite(pKa, 'pka');
  requirePositive(acidConc, 'acidConc');
  requirePositive(baseConc, 'baseConc');
  return pKa + Math.log10(baseConc / acidConc);
}

export interface BufferRecipeResult {
  readonly ratio: number;
  readonly pKa: number;
  readonly targetPh: number;
  readonly inRange: boolean;
  acidConc?: number;
  baseConc?: number;
}

/** Compute the base:acid ratio for a target pH, and optional split of total concentration. */
export function bufferRecipe({
  pKa,
  targetPh,
  totalConc,
}: {
  pKa: number;
  targetPh: number;
  totalConc?: number;
}): BufferRecipeResult {
  requireFinite(pKa, 'pka');
  requireFinite(targetPh, 'targetPh');
  const delta = targetPh - pKa;
  const ratio = 10 ** delta;
  const out: BufferRecipeResult = {
    ratio,
    pKa,
    targetPh,
    inRange: Math.abs(delta) <= USEFUL_RANGE,
  };
  if (typeof totalConc === 'number') {
    requirePositive(totalConc, 'totalConc');
    const { alphaAcid, alphaBase } = splitAcidBaseFractions(delta);
    out.acidConc = totalConc * alphaAcid;
    out.baseConc = totalConc * alphaBase;
  }
  return out;
}

export interface DilutionSeriesStep {
  readonly step: number;
  readonly conc: number;
  readonly stockVolumeMl: number;
  readonly diluentVolumeMl: number;
  readonly stepVolumeMl: number;
}

/** Fixed-factor serial dilution schedule. */
export function dilutionSeries({
  stockConc,
  factor,
  steps,
  stepVolumeMl = 100,
}: {
  stockConc: number;
  factor: number;
  steps: number;
  stepVolumeMl?: number;
}): DilutionSeriesStep[] {
  requirePositive(stockConc, 'stockConc');
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 1) {
    fail('factorTooSmall', { factor });
  }
  if (!Number.isInteger(steps) || steps <= 0) {
    fail('stepsNotPositive', { steps });
  }
  requirePositive(stepVolumeMl, 'stepVolume');

  const out: DilutionSeriesStep[] = [];
  let conc = stockConc;
  for (let i = 0; i < steps; i++) {
    conc = conc / factor;
    const stockVolumeMl = stepVolumeMl / factor;
    out.push({
      step: i + 1,
      conc,
      stockVolumeMl,
      diluentVolumeMl: stepVolumeMl - stockVolumeMl,
      stepVolumeMl,
    });
  }
  return out;
}

export interface BufferCapacityResult {
  readonly total: number;
  readonly buffer: number;
  readonly water: number;
  readonly fraction: number;
  readonly acidConc: number;
  readonly baseConc: number;
  readonly ratio: number;
  readonly maxCapacity: number;
}

/**
 * Van Slyke buffer capacity at a given pH, evaluated in overflow-safe delta-space
 * so arbitrary `|pH - pKa|` (even `±400`) never overflows to `NaN`.
 */
export function bufferCapacity({
  pKa,
  totalConc,
  ph,
}: {
  pKa: number;
  totalConc: number;
  ph: number;
}): BufferCapacityResult {
  requireFinite(pKa, 'pKa');
  requirePositive(totalConc, 'totalConc');
  requireFinite(ph, 'ph');
  if (ph < PH_MIN || ph > PH_MAX) fail('phOutsideScale', { ph });

  const h = 10 ** -ph;
  const oh = 1e-14 / h;
  const delta = ph - pKa;

  const { alphaAcid, alphaBase, pairFactor } = splitAcidBaseFractions(delta);
  const ratio = delta > 308 ? Number.MAX_VALUE : 10 ** delta;
  const acidConc = totalConc * alphaAcid;
  const baseConc = totalConc * alphaBase;

  const buffer = LN10 * totalConc * pairFactor;
  const water = LN10 * (h + oh);
  const maxCapacity = (LN10 * totalConc) / 4;

  return {
    total: buffer + water,
    buffer,
    water,
    fraction: maxCapacity > 0 ? (buffer + water) / maxCapacity : 0,
    acidConc,
    baseConc,
    ratio,
    maxCapacity,
  };
}

export interface BufferCapacityCurvePoint {
  readonly ph: number;
  readonly total: number;
  readonly buffer: number;
  readonly water: number;
}

export interface BufferCapacityCurveResult {
  readonly points: BufferCapacityCurvePoint[];
  readonly pKa: number;
  readonly totalConc: number;
  readonly maxCapacity: number;
}

/** Buffer capacity curve across `[max(0, pKa - span), min(14, pKa + span)]`. */
export function bufferCapacityCurve({
  pKa,
  totalConc,
  span = 3,
  points = 61,
}: {
  pKa: number;
  totalConc: number;
  span?: number;
  points?: number;
}): BufferCapacityCurveResult {
  requireFinite(pKa, 'pKa');
  requirePositive(totalConc, 'totalConc');
  requirePositive(span, 'span');
  if (!Number.isInteger(points) || points < 2) fail('pointsNotPositive', { points });

  const lo = Math.max(PH_MIN, pKa - span);
  const hi = Math.min(PH_MAX, pKa + span);
  const out: BufferCapacityCurvePoint[] = [];
  for (let i = 0; i < points; i += 1) {
    const ph = lo + ((hi - lo) * i) / (points - 1);
    const r = bufferCapacity({ pKa, totalConc, ph });
    out.push({ ph, total: r.total, buffer: r.buffer, water: r.water });
  }
  return { points: out, pKa, totalConc, maxCapacity: (LN10 * totalConc) / 4 };
}

const PLATE_ROWS = 8;
const PLATE_COLS = 12;
const ROW_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export type PlateDirection = 'across' | 'down';
export type PlateWellRole = 'empty' | 'sample' | 'blank';

export interface PlateWell {
  id: string;
  row: string;
  col: number;
  role: PlateWellRole;
  stepIndex: number | null;
  replicateIndex: number | null;
  conc: number | null;
  initialStockUl: number;
  diluentUl: number;
  transferOutUl: number;
}

export interface PlateDilutionMapOptions {
  readonly stockConc: number;
  readonly factor?: number;
  readonly steps?: number;
  readonly wellVolumeUl?: number;
  readonly replicates?: number;
  readonly blankWells?: number;
  readonly direction?: PlateDirection;
  readonly overagePct?: number;
  readonly activePipettes?: readonly string[];
}

export interface PlateDilutionMapResult {
  readonly direction: PlateDirection;
  readonly rows: number;
  readonly cols: number;
  readonly fitsPlate: boolean;
  readonly steps: number;
  readonly replicates: number;
  readonly blankWells: number;
  readonly stockConc: number;
  readonly factor: number;
  readonly wellVolumeUl: number;
  readonly overagePct: number;
  readonly transferUl: number;
  readonly firstWellStockUl: number;
  readonly diluentPerWellUl: number;
  readonly netStockUl: number;
  readonly totalStockUl: number;
  readonly netDiluentUl: number;
  readonly totalDiluentUl: number;
  readonly usedSampleWells: number;
  readonly usedBlankWells: number;
  readonly totalUsedWells: number;
  readonly transferPipette: PipetteTransferPlan | null;
  readonly diluentPipette: PipetteTransferPlan | null;
  readonly wells: PlateWell[];
}

/** Plan a 96-well plate serial dilution layout, reagent budgets, and pipette plans. */
export function plateDilutionMap({
  stockConc,
  factor = 2,
  steps = 8,
  wellVolumeUl = 100,
  replicates = 3,
  blankWells = 1,
  direction = 'across',
  overagePct = 10,
  activePipettes,
}: PlateDilutionMapOptions = {} as PlateDilutionMapOptions): PlateDilutionMapResult {
  requirePositive(stockConc, 'stockConc');
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 1) {
    fail('factorTooSmall', { factor });
  }
  if (!Number.isInteger(steps) || steps < 1) {
    fail('stepsNotPositive', { steps });
  }
  requirePositive(wellVolumeUl, 'wellVolumeUl');
  if (!Number.isInteger(replicates) || replicates < 1) {
    fail('mustBePositive', { name: 'replicates', value: replicates });
  }
  if (!Number.isInteger(blankWells) || blankWells < 0) {
    fail('mustNotBeNegative', { name: 'blankWells', value: blankWells });
  }
  requireNonNegative(overagePct, 'overagePct');
  if (direction !== 'across' && direction !== 'down') {
    fail('unknownKind', { kind: direction, allowed: 'across, down' });
  }

  const maxSteps = direction === 'across' ? PLATE_COLS : PLATE_ROWS;
  const maxReps = direction === 'across' ? PLATE_ROWS : PLATE_COLS;
  const fitsPlate = steps + blankWells <= maxSteps && replicates <= maxReps;

  const transferUl = wellVolumeUl / (factor - 1);
  const firstWellStockUl = wellVolumeUl + transferUl;
  const diluentPerWellUl = wellVolumeUl;

  const wells: PlateWell[] = [];
  for (let r = 0; r < PLATE_ROWS; r += 1) {
    const row = ROW_LABELS[r]!;
    for (let c = 0; c < PLATE_COLS; c += 1) {
      const col = c + 1;
      wells.push({
        id: `${row}${col}`,
        row,
        col,
        role: 'empty',
        stepIndex: null,
        replicateIndex: null,
        conc: null,
        initialStockUl: 0,
        diluentUl: 0,
        transferOutUl: 0,
      });
    }
  }

  const placedReps = Math.min(replicates, maxReps);
  const placedSteps = Math.min(steps, maxSteps);
  let usedSampleWells = 0;
  let usedBlankWells = 0;

  const setWell = (rowIdx: number, colIdx: number, fields: Partial<PlateWell>): void => {
    const idx = rowIdx * PLATE_COLS + colIdx;
    Object.assign(wells[idx]!, fields);
  };

  for (let r = 0; r < placedReps; r += 1) {
    for (let s = 0; s < placedSteps; s += 1) {
      const rowIdx = direction === 'across' ? r : s;
      const colIdx = direction === 'across' ? s : r;
      setWell(rowIdx, colIdx, {
        role: 'sample',
        stepIndex: s,
        replicateIndex: r,
        conc: stockConc / factor ** s,
        initialStockUl: s === 0 ? firstWellStockUl : 0,
        diluentUl: s === 0 ? 0 : wellVolumeUl,
        transferOutUl: transferUl,
      });
      usedSampleWells += 1;
    }

    for (let b = 0; b < blankWells && steps + b < maxSteps; b += 1) {
      const stepPos = steps + b;
      const rowIdx = direction === 'across' ? r : stepPos;
      const colIdx = direction === 'across' ? stepPos : r;
      setWell(rowIdx, colIdx, {
        role: 'blank',
        stepIndex: null,
        replicateIndex: r,
        conc: 0,
        initialStockUl: 0,
        diluentUl: wellVolumeUl,
        transferOutUl: 0,
      });
      usedBlankWells += 1;
    }
  }

  const totalUsedWells = usedSampleWells + usedBlankWells;
  const overageMultiplier = 1 + overagePct / 100;
  const netStockUl = replicates * firstWellStockUl;
  const totalStockUl = netStockUl * overageMultiplier;
  const netDiluentUl = replicates * (Math.max(0, steps - 1) + blankWells) * wellVolumeUl;
  const totalDiluentUl = netDiluentUl * overageMultiplier;

  const transferPipette = planPipetteTransfer(transferUl, activePipettes);
  const diluentPipette = planPipetteTransfer(wellVolumeUl, activePipettes);

  return {
    direction,
    rows: PLATE_ROWS,
    cols: PLATE_COLS,
    fitsPlate,
    steps,
    replicates,
    blankWells,
    stockConc,
    factor,
    wellVolumeUl,
    overagePct,
    transferUl,
    firstWellStockUl,
    diluentPerWellUl,
    netStockUl,
    totalStockUl,
    netDiluentUl,
    totalDiluentUl,
    usedSampleWells,
    usedBlankWells,
    totalUsedWells,
    transferPipette,
    diluentPipette,
    wells,
  };
}

/** RFC 4180 CSV cell escaping with spreadsheet formula-injection neutralization. */
function csvSafeCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Format a `plateDilutionMap` result as a UTF-8 BOM CSV with spreadsheet formula
 * neutralization, containing an 8×12 grid followed by a tidy table of non-empty wells.
 */
export function plateMapToCsv(plateResult: { readonly wells?: readonly PlateWell[] } | null | undefined): string {
  if (!plateResult || !Array.isArray(plateResult.wells)) fail('componentsEmpty');

  const byId = new Map<string, PlateWell>();
  for (const w of plateResult.wells) {
    if (w && w.id) byId.set(w.id, w);
  }

  const lines: string[] = [];
  const colHeaders = Array.from({ length: PLATE_COLS }, (_, i) => String(i + 1));
  lines.push(['Row', ...colHeaders].map(csvSafeCell).join(','));

  for (const rowLabel of ROW_LABELS) {
    const cells: string[] = [rowLabel];
    for (let col = 1; col <= PLATE_COLS; col += 1) {
      const well = byId.get(`${rowLabel}${col}`);
      if (!well || well.role === 'empty') {
        cells.push('');
      } else if (well.role === 'blank') {
        cells.push('BLANK');
      } else {
        cells.push(well.conc === null || well.conc === undefined ? '' : String(well.conc));
      }
    }
    lines.push(cells.map(csvSafeCell).join(','));
  }

  lines.push('');
  lines.push(
    ['Well', 'Role', 'Step', 'Replicate', 'Conc', 'InitialStock_uL', 'Diluent_uL', 'TransferOut_uL']
      .map(csvSafeCell)
      .join(','),
  );

  for (const well of plateResult.wells) {
    if (!well || well.role === 'empty') continue;
    lines.push(
      [
        well.id,
        well.role,
        well.stepIndex !== null && well.stepIndex !== undefined ? well.stepIndex + 1 : '',
        well.replicateIndex !== null && well.replicateIndex !== undefined ? well.replicateIndex + 1 : '',
        well.conc !== null && well.conc !== undefined ? well.conc : '',
        well.initialStockUl,
        well.diluentUl,
        well.transferOutUl,
      ]
        .map(csvSafeCell)
        .join(','),
    );
  }

  return `\uFEFF${lines.join('\n')}\n`;
}

/* ==========================================================================
   Ideal Weak Acid/Base & Percent Solutions (titration.mjs)
   ========================================================================== */

/** Ideal weak-acid approximation: `pH = 0.5·(pKa − log10(C))`. */
export function weakAcidPh({ pKa, conc }: { pKa: number; conc: number }): number {
  requireFinite(pKa, 'pka');
  requirePositive(conc, 'concentration');
  return 0.5 * (pKa - Math.log10(conc));
}

/** Ideal weak-base approximation: `pH = 14 − 0.5·(pKb − log10(C))`. */
export function weakBasePh({ pKb, conc }: { pKb: number; conc: number }): number {
  requireFinite(pKb, 'pkb');
  requirePositive(conc, 'concentration');
  return 14 - 0.5 * (pKb - Math.log10(conc));
}

export interface EquivalenceVolumeResult {
  readonly titrantVolumeMl: number;
  readonly molesAnalyte: number;
}

/** Volume of titrant required to reach the 1:1 equivalence point. */
export function equivalenceVolume({
  analyteConc,
  analyteVolumeMl,
  titrantConc,
}: {
  analyteConc: number;
  analyteVolumeMl: number;
  titrantConc: number;
}): EquivalenceVolumeResult {
  requirePositive(analyteConc, 'analyteConc');
  requirePositive(analyteVolumeMl, 'analyteVolumeMl');
  requirePositive(titrantConc, 'titrantConc');
  const molesAnalyte = analyteConc * (analyteVolumeMl / 1000);
  return { titrantVolumeMl: (molesAnalyte / titrantConc) * 1000, molesAnalyte };
}

/** Convert %w/v (g per 100 mL) to molarity (mol/L). */
export function percentToMolarity({ percent, formula }: { percent: number; formula: string }): number {
  requireNonNegative(percent, 'percent');
  return (percent * 10) / molarMass(formula);
}

/** Convert molarity (mol/L) to %w/v (g per 100 mL). */
export function molarityToPercent({ molarity, formula }: { molarity: number; formula: string }): number {
  requireNonNegative(molarity, 'molarity');
  return (molarity * molarMass(formula)) / 10;
}

const SOLUBILITY_G_PER_100ML: Readonly<Record<string, number>> = Object.freeze({
  NaCl: 36.0,
  KCl: 34.0,
  KNO3: 31.0,
  NaNO3: 88.0,
  Na2CO3: 21.5,
  NaHCO3: 9.6,
  NaOH: 109.0,
  CuSO4: 20.0,
  CaCl2: 74.5,
  MgSO4: 35.0,
  NH4Cl: 37.2,
});

export interface SolubilityWarning {
  readonly code: 'solubilityExceeded';
  readonly params: { readonly percent: number; readonly formula: string; readonly limit: number };
}

export interface PreparePercentSolutionResult {
  readonly massG: number;
  readonly volumeMl: number;
  readonly percent: number;
  readonly solubilityWarning: SolubilityWarning | null;
}

/** Mass of solid required for a %w/v solution, with aqueous solubility guard for common salts. */
export function preparePercentSolution({
  percent,
  volumeMl,
  formula,
}: {
  percent: number;
  volumeMl: number;
  formula?: string | null;
}): PreparePercentSolutionResult {
  requireNonNegative(percent, 'percent');
  requirePositive(volumeMl, 'volume');

  const massG = (percent / 100) * volumeMl;
  let solubilityWarning: SolubilityWarning | null = null;
  if (formula && Object.hasOwn(SOLUBILITY_G_PER_100ML, formula)) {
    const limit = SOLUBILITY_G_PER_100ML[formula]!;
    if (percent > limit) {
      solubilityWarning = { code: 'solubilityExceeded', params: { percent, formula, limit } };
    }
  }
  return { massG, volumeMl, percent, solubilityWarning };
}

/* ==========================================================================
   Standard & Custom Buffer/Media Recipes (recipes.mjs — pure injected storage)
   ========================================================================== */

export const CUSTOM_RECIPES_KEY = 'labcalc.customRecipes.v1';

export type RecipeUnit = 'g' | 'mL';

export interface RecipeIngredient {
  readonly name: string;
  readonly formula?: string;
  readonly amountPerL: number;
  readonly unit: RecipeUnit;
  readonly note?: string;
}

export interface StandardRecipe {
  readonly id: string;
  readonly name?: string | null;
  readonly nameKey?: string | null;
  readonly category: string;
  readonly ph: number | null;
  readonly citation: string | null;
  readonly notesKey?: string | null;
  readonly notes?: string | null;
  readonly ingredients: readonly RecipeIngredient[];
}

export interface CustomRecipeInput {
  readonly name: string;
  readonly category?: string;
  readonly ph?: number | null;
  readonly citation?: string;
  readonly notes?: string | null;
  readonly ingredients: readonly {
    readonly name: string;
    readonly formula?: string;
    readonly amountPerL: number;
    readonly unit?: RecipeUnit;
    readonly note?: string;
  }[];
}

export interface ScaledRecipeIngredient extends RecipeIngredient {
  readonly scaledAmount: number;
}

export interface ScaledRecipeResult {
  readonly id: string;
  readonly name: string | null;
  readonly nameKey: string | null;
  readonly targetVolumeMl: number;
  readonly factor: number;
  readonly ph: number | null;
  readonly citation: string | null;
  readonly notesKey: string | null;
  readonly notes: string | null;
  readonly ingredients: ScaledRecipeIngredient[];
}

export interface RecipeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** Ten verified standard molecular biology / biochemistry recipes (per 1 L). */
export const STANDARD_RECIPES: readonly StandardRecipe[] = Object.freeze([
  {
    id: 'pbs_1x',
    nameKey: 'recipes.pbs_1x.name',
    category: 'buffer',
    ph: 7.4,
    citation: 'Cold Spring Harbor Protocols, 2006',
    notesKey: 'recipes.pbs_1x.notes',
    ingredients: [
      { name: 'NaCl', formula: 'NaCl', amountPerL: 8.0, unit: 'g' },
      { name: 'KCl', formula: 'KCl', amountPerL: 0.2, unit: 'g' },
      { name: 'Na2HPO4', formula: 'Na2HPO4', amountPerL: 1.44, unit: 'g' },
      { name: 'KH2PO4', formula: 'KH2PO4', amountPerL: 0.24, unit: 'g' },
    ],
  },
  {
    id: 'pbs_10x',
    nameKey: 'recipes.pbs_10x.name',
    category: 'buffer',
    ph: 7.4,
    citation: 'Cold Spring Harbor Protocols, 2006',
    notesKey: 'recipes.pbs_10x.notes',
    ingredients: [
      { name: 'NaCl', formula: 'NaCl', amountPerL: 80.0, unit: 'g' },
      { name: 'KCl', formula: 'KCl', amountPerL: 2.0, unit: 'g' },
      { name: 'Na2HPO4', formula: 'Na2HPO4', amountPerL: 14.4, unit: 'g' },
      { name: 'KH2PO4', formula: 'KH2PO4', amountPerL: 2.4, unit: 'g' },
    ],
  },
  {
    id: 'tae_50x',
    nameKey: 'recipes.tae_50x.name',
    category: 'electrophoresis',
    ph: 8.3,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.tae_50x.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 242.0, unit: 'g' },
      { name: 'Glacial acetic acid', formula: 'CH3COOH', amountPerL: 57.1, unit: 'mL' },
      { name: '0.5 M EDTA (pH 8.0)', formula: 'C10H16N2O8', amountPerL: 100.0, unit: 'mL' },
    ],
  },
  {
    id: 'tbe_5x',
    nameKey: 'recipes.tbe_5x.name',
    category: 'electrophoresis',
    ph: 8.3,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.tbe_5x.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 54.0, unit: 'g' },
      { name: 'Boric acid', formula: 'H3BO3', amountPerL: 27.5, unit: 'g' },
      { name: '0.5 M EDTA (pH 8.0)', formula: 'C10H16N2O8', amountPerL: 20.0, unit: 'mL' },
    ],
  },
  {
    id: 'lb_miller',
    nameKey: 'recipes.lb_miller.name',
    category: 'media',
    ph: 7.0,
    citation: 'Bertani, J. Bacteriol. 1951; Cold Spring Harbor Protocols',
    notesKey: 'recipes.lb_miller.notes',
    ingredients: [
      { name: 'Tryptone', amountPerL: 10.0, unit: 'g' },
      { name: 'Yeast extract', amountPerL: 5.0, unit: 'g' },
      { name: 'NaCl', formula: 'NaCl', amountPerL: 10.0, unit: 'g' },
    ],
  },
  {
    id: 'lb_agar',
    nameKey: 'recipes.lb_agar.name',
    category: 'media',
    ph: 7.0,
    citation: 'Cold Spring Harbor Protocols',
    notesKey: 'recipes.lb_agar.notes',
    ingredients: [
      { name: 'Tryptone', amountPerL: 10.0, unit: 'g' },
      { name: 'Yeast extract', amountPerL: 5.0, unit: 'g' },
      { name: 'NaCl', formula: 'NaCl', amountPerL: 10.0, unit: 'g' },
      { name: 'Agar', amountPerL: 15.0, unit: 'g' },
    ],
  },
  {
    id: 'ripa_1x',
    nameKey: 'recipes.ripa_1x.name',
    category: 'lysis',
    ph: 7.4,
    citation: 'Cold Spring Harbor Protocols',
    notesKey: 'recipes.ripa_1x.notes',
    ingredients: [
      { name: '1 M Tris-HCl (pH 7.4)', formula: 'C4H11NO3·HCl', amountPerL: 50.0, unit: 'mL' },
      { name: 'NaCl', formula: 'NaCl', amountPerL: 8.766, unit: 'g' },
      { name: 'NP-40 / IGEPAL CA-630', amountPerL: 10.0, unit: 'mL' },
      { name: 'Sodium deoxycholate', formula: 'C24H39NaO4', amountPerL: 5.0, unit: 'g' },
      { name: 'SDS', formula: 'NaC12H25SO4', amountPerL: 1.0, unit: 'g' },
    ],
  },
  {
    id: 'tris_1m',
    nameKey: 'recipes.tris_1m.name',
    category: 'buffer',
    ph: 8.0,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.tris_1m.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 121.14, unit: 'g' },
      {
        name: 'Concentrated HCl',
        formula: 'HCl',
        amountPerL: 42.0,
        unit: 'mL',
        note: '~42 mL to adjust pH 8.0',
      },
    ],
  },
  {
    id: 'sds_page_10x',
    nameKey: 'recipes.sds_page_10x.name',
    category: 'electrophoresis',
    ph: 8.3,
    citation: 'Laemmli, Nature 1970',
    notesKey: 'recipes.sds_page_10x.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 30.2, unit: 'g' },
      { name: 'Glycine', formula: 'C2H5NO2', amountPerL: 144.0, unit: 'g' },
      { name: 'SDS', formula: 'NaC12H25SO4', amountPerL: 10.0, unit: 'g' },
    ],
  },
  {
    id: 'te_1x',
    nameKey: 'recipes.te_1x.name',
    category: 'buffer',
    ph: 8.0,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.te_1x.notes',
    ingredients: [
      { name: '1 M Tris-HCl (pH 8.0)', formula: 'C4H11NO3·HCl', amountPerL: 10.0, unit: 'mL' },
      { name: '0.5 M EDTA (pH 8.0)', formula: 'C10H16N2O8', amountPerL: 2.0, unit: 'mL' },
    ],
  },
]);

/** Scale a 1 L recipe to any positive target volume (mL). */
export function scaleRecipe(recipe: StandardRecipe, targetVolumeMl: number): ScaledRecipeResult {
  if (!recipe || typeof recipe !== 'object' || !Array.isArray(recipe.ingredients)) {
    fail('invalidRecipe', { field: 'recipe' });
  }
  requirePositive(targetVolumeMl, 'targetVolumeMl');

  const factor = targetVolumeMl / 1000;
  return {
    id: recipe.id,
    name: recipe.name || null,
    nameKey: recipe.nameKey || null,
    targetVolumeMl,
    factor,
    ph: recipe.ph ?? null,
    citation: recipe.citation ?? null,
    notesKey: recipe.notesKey || null,
    notes: recipe.notes || null,
    ingredients: recipe.ingredients.map((ing) => ({
      ...ing,
      scaledAmount: ing.amountPerL * factor,
    })),
  };
}

function createMemoryStore(): RecipeStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string): string | null => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string): void => {
      map.set(k, v);
    },
    removeItem: (k: string): void => {
      map.delete(k);
    },
  };
}

const fallbackStore = createMemoryStore();

function resolveStore(candidate?: RecipeStorageLike | null): RecipeStorageLike {
  if (!candidate || typeof candidate.getItem !== 'function' || typeof candidate.setItem !== 'function') {
    return fallbackStore;
  }
  try {
    if (typeof candidate.removeItem === 'function') {
      const probe = '__labcalc_recipes_probe__';
      candidate.setItem(probe, '1');
      candidate.removeItem(probe);
    }
    return candidate;
  } catch {
    return fallbackStore;
  }
}

let customSeq = 0;
function newCustomId(): string {
  customSeq = (customSeq + 1) % 10000;
  return `custom-${Date.now().toString(36)}-${customSeq.toString(36)}`;
}

function isValidIngredient(ing: unknown): ing is RecipeIngredient {
  if (!ing || typeof ing !== 'object') return false;
  const r = ing as Record<string, unknown>;
  return (
    typeof r.name === 'string'
    && r.name.trim() !== ''
    && typeof r.amountPerL === 'number'
    && Number.isFinite(r.amountPerL)
    && r.amountPerL > 0
    && (r.unit === 'g' || r.unit === 'mL')
  );
}

/** Load persisted custom recipes from an injected storage (or pure in-memory store). */
export function loadCustomRecipes(storage?: RecipeStorageLike | null): StandardRecipe[] {
  const store = resolveStore(storage);
  let raw: string | null = null;
  try {
    raw = store.getItem(CUSTOM_RECIPES_KEY);
  } catch {
    raw = null;
  }
  if (!raw) return [];
  try {
    return normalizeCustomRecipes(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function normalizeCustomRecipes(parsed: unknown): StandardRecipe[] {
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is StandardRecipe => {
      if (!item || typeof item !== 'object') return false;
      const r = item as Record<string, unknown>;
      return (
        typeof r.id === 'string'
        && r.id.trim() !== ''
        && typeof r.name === 'string'
        && r.name.trim() !== ''
        && Array.isArray(r.ingredients)
        && r.ingredients.length > 0
        && r.ingredients.every(isValidIngredient)
      );
  });
}

function saveCustomRecipes(store: RecipeStorageLike, recipes: readonly StandardRecipe[]): void {
  try {
    store.setItem(CUSTOM_RECIPES_KEY, JSON.stringify(recipes));
  } catch {
    // Ignore injected storage write failures gracefully.
  }
}

/** Validate and persist a custom recipe into the injected (or in-memory) storage. */
export function makeCustomRecipe(recipe: CustomRecipeInput): StandardRecipe {
  if (!recipe || typeof recipe !== 'object') {
    fail('invalidRecipe', { field: 'recipe' });
  }
  const name = typeof recipe.name === 'string' ? recipe.name.trim() : '';
  if (!name) fail('invalidRecipeName', { field: 'name' });
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) {
    fail('invalidIngredients', { field: 'ingredients' });
  }

  const ingredients: RecipeIngredient[] = recipe.ingredients.map((ing) => {
    if (!ing || typeof ing !== 'object') fail('invalidIngredient', { field: 'ingredient' });
    const ingName = typeof ing.name === 'string' ? ing.name.trim() : '';
    if (!ingName) fail('invalidIngredientName', { field: 'ingredient.name' });
    requirePositive(ing.amountPerL, 'amountPerL');
    const unit = ing.unit ?? 'g';
    if (unit !== 'g' && unit !== 'mL') {
      fail('invalidIngredientUnit', { field: 'ingredient.unit', unit });
    }
    return {
      name: ingName,
      amountPerL: ing.amountPerL,
      unit,
      ...(typeof ing.formula === 'string' && ing.formula.trim() ? { formula: ing.formula.trim() } : {}),
      ...(typeof ing.note === 'string' && ing.note.trim() ? { note: ing.note.trim() } : {}),
    };
  });

  return {
    id: newCustomId(),
    name,
    category:
      typeof recipe.category === 'string' && recipe.category.trim()
        ? recipe.category.trim()
        : 'custom',
    ph: typeof recipe.ph === 'number' && Number.isFinite(recipe.ph) ? recipe.ph : null,
    citation:
      typeof recipe.citation === 'string' && recipe.citation.trim()
        ? recipe.citation.trim()
        : 'Custom',
    notes: typeof recipe.notes === 'string' && recipe.notes.trim() ? recipe.notes.trim() : null,
    ingredients,
  };
}

export function addCustomRecipe(recipe: CustomRecipeInput, storage?: RecipeStorageLike | null): StandardRecipe {
  const created = makeCustomRecipe(recipe);
  const store = resolveStore(storage);
  const existing = loadCustomRecipes(store);
  saveCustomRecipes(store, [...existing, created]);
  return created;
}

/** Remove a custom recipe by id from the injected (or in-memory) storage. */
export function removeCustomRecipe(
  id: string,
  storage?: RecipeStorageLike | null,
): StandardRecipe[] {
  const store = resolveStore(storage);
  const existing = loadCustomRecipes(store);
  const next = existing.filter((r) => r.id !== id);
  saveCustomRecipes(store, next);
  return next;
}
