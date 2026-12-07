/**
 * Analytical chemistry, instrumental figures of merit, Beer-Lambert spectroscopy,
 * linear standard curves, and 4PL/5PL nonlinear regression (flat-Float64Array LM,
 * AICc, and optional Motulsky-Brown ROUT outlier rejection).
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { arrayMax, arrayMin, arrayMinMax, clamp } from './branded';
import { fail, requireFinite, requireNonNegative, requirePositive } from './errors';
import { molarMass } from './formula';
import { choleskySolveInPlace, levenbergMarquardt } from './linalg-opt';
import { detectOutliersRout, linearFit, tQuantile, type RoutResult } from './stats-dist';

/* ==========================================================================
   Analytical Chemistry: EDTA, Redox, Gravimetry, Spike Recovery
   ========================================================================== */

export const EDTA_FORMATION: Readonly<Record<string, { readonly logK: number; readonly charge: number }>> = {
  Mg: { logK: 8.79, charge: 2 }, Ca: { logK: 10.69, charge: 2 }, Mn: { logK: 13.87, charge: 2 },
  Fe2: { logK: 14.33, charge: 2 }, Zn: { logK: 16.50, charge: 2 }, Cd: { logK: 16.46, charge: 2 },
  Pb: { logK: 18.04, charge: 2 }, Ni: { logK: 18.62, charge: 2 }, Cu: { logK: 18.80, charge: 2 },
  Al: { logK: 16.13, charge: 3 }, Fe3: { logK: 25.10, charge: 3 }, Bi: { logK: 27.94, charge: 3 },
  Co3: { logK: 36.00, charge: 3 }, Th: { logK: 23.20, charge: 4 },
};

const EDTA_LOG_BETA = [10.24, 16.40, 19.07, 21.07] as const;

export function edtaAlphaY({ pH }: { pH: number }): number {
  requireFinite(pH, 'pH');
  const h = 10 ** -pH;
  let sum = 1;
  let hPow = 1;
  for (const logBeta of EDTA_LOG_BETA) {
    hPow *= h;
    sum += 10 ** logBeta * hPow;
  }
  return 1 / sum;
}

export function conditionalLogK({ metal, pH }: { metal: string; pH: number }) {
  requireFinite(pH, 'pH');
  if (!Object.hasOwn(EDTA_FORMATION, metal)) fail('unknownMetal', { metal });
  const entry = EDTA_FORMATION[metal]!;
  const alpha = edtaAlphaY({ pH });
  const condLogK = entry.logK + Math.log10(alpha);
  return { metal, pH, logK: entry.logK, alpha, conditionalLogK: condLogK, sharp: condLogK >= 8, valid: pH <= 12 };
}

export function edtaTitration({
  titrantConc, titrantVolumeMl, sampleVolumeMl, metal,
}: { titrantConc: number; titrantVolumeMl: number; sampleVolumeMl: number; metal?: string }) {
  requirePositive(titrantConc, 'titrantConc');
  requirePositive(titrantVolumeMl, 'titrantVolumeMl');
  requirePositive(sampleVolumeMl, 'sampleVolumeMl');
  const moles = titrantConc * (titrantVolumeMl / 1000);
  const conc = moles / (sampleVolumeMl / 1000);
  const result: { molesMetal: number; sampleConc: number; sampleMm: number; stoichiometry: 1; massConcGPerL?: number } = {
    molesMetal: moles, sampleConc: conc, sampleMm: conc * 1000, stoichiometry: 1,
  };
  if (metal) result.massConcGPerL = conc * molarMass(metal);
  return result;
}

export function maskingMargin({ maskantLogK, interferentLogK }: { maskantLogK: number; interferentLogK: number }) {
  requireFinite(maskantLogK, 'maskantLogK');
  requireFinite(interferentLogK, 'interferentLogK');
  const margin = maskantLogK - interferentLogK;
  return { margin, effective: margin >= 2, partial: margin > 0 && margin < 2 };
}

export interface RedoxHalfCellInput {
  readonly potential: number;
  readonly electrons: number;
  readonly symmetric?: boolean;
  readonly label?: string;
}

export function redoxEquivalence({ halfCell1, halfCell2 }: { halfCell1: RedoxHalfCellInput; halfCell2: RedoxHalfCellInput }) {
  const { potential: e1, electrons: n1, symmetric: s1 = true, label: l1 } = halfCell1 ?? ({} as RedoxHalfCellInput);
  const { potential: e2, electrons: n2, symmetric: s2 = true, label: l2 } = halfCell2 ?? ({} as RedoxHalfCellInput);
  requireFinite(e1, 'potential1');
  requireFinite(e2, 'potential2');
  if (!Number.isInteger(n1) || n1 <= 0) fail('mustBePositive', { name: 'electrons1', value: n1 });
  if (!Number.isInteger(n2) || n2 <= 0) fail('mustBePositive', { name: 'electrons2', value: n2 });
  return {
    potential: (n1 * e1 + n2 * e2) / (n1 + n2),
    electrons1: n1, electrons2: n2, label1: l1, label2: l2,
    naiveMean: (e1 + e2) / 2, symmetric: s1 && s2,
  };
}

export function redoxPoint({ fraction, equivalencePotential, halfCell }: {
  fraction: number; equivalencePotential: number; halfCell: { potential: number; electrons: number };
}) {
  requireFinite(fraction, 'fraction');
  requireFinite(equivalencePotential, 'equivalencePotential');
  const { potential: e0, electrons: n } = halfCell ?? ({} as { potential: number; electrons: number });
  requireFinite(e0, 'potential');
  if (!Number.isInteger(n) || n <= 0) fail('mustBePositive', { name: 'electrons', value: n });
  if (fraction <= 0) fail('mustBePositive', { name: 'fraction', value: fraction });

  const slope = 0.05916 / n;
  if (Math.abs(fraction - 1) < 1e-9) return { potential: equivalencePotential, region: 'equivalence' as const, slope };
  if (fraction < 1) return { potential: e0 - slope * Math.log10((1 - fraction) / fraction), region: 'analyte' as const, slope };
  return { potential: e0 - slope * Math.log10(1 / (fraction - 1)), region: 'titrant' as const, slope };
}

export function gravimetricFactor({ sought, weighed, soughtCount = 1, weighedCount = 1 }: {
  sought: string; weighed: string; soughtCount?: number; weighedCount?: number;
}) {
  requirePositive(soughtCount, 'soughtCount');
  requirePositive(weighedCount, 'weighedCount');
  const mSought = molarMass(sought);
  const mWeighed = molarMass(weighed);
  return {
    factor: (soughtCount * mSought) / (weighedCount * mWeighed),
    molarMassSought: mSought,
    molarMassWeighed: mWeighed,
    ratio: `${soughtCount} ${sought} : ${weighedCount} ${weighed}`,
  };
}

export function gravimetricPercent({ sampleMassG, precipitateMassG, factor }: {
  sampleMassG: number; precipitateMassG: number; factor: number;
}) {
  requirePositive(sampleMassG, 'sampleMass');
  requireNonNegative(precipitateMassG, 'precipitateMass');
  requirePositive(factor, 'factor');
  const analyteMassG = precipitateMassG * factor;
  return { analyteMassG, percent: (analyteMassG / sampleMassG) * 100 };
}

export function spikeRecovery({ unspiked, spiked, added }: { unspiked: number; spiked: number; added: number }) {
  requireFinite(unspiked, 'unspiked');
  requireFinite(spiked, 'spiked');
  requirePositive(added, 'added');
  const found = spiked - unspiked;
  const recovery = (found / added) * 100;
  return {
    found, added, recovery,
    acceptable: recovery >= 80 && recovery <= 120,
    direction: (recovery > 100 ? 'high' : recovery < 100 ? 'low' : 'exact') as 'high' | 'low' | 'exact',
  };
}

export function recoveryBias({ recoveries, confidence = 0.95 }: { recoveries: ReadonlyArray<number>; confidence?: number }) {
  if (!Array.isArray(recoveries) || recoveries.length < 2) {
    fail('statsTooFewForCI', { n: Array.isArray(recoveries) ? recoveries.length : 0, min: 2 });
  }
  const n = recoveries.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    requireFinite(recoveries[i], 'recovery');
    sum += recoveries[i]!;
  }
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = recoveries[i]! - mean;
    ss += d * d;
  }
  const sd = Math.sqrt(ss / (n - 1));
  const sem = sd / Math.sqrt(n);
  if (sem === 0) {
    return { mean, sd, n, t: null as number | null, significant: mean !== 100, biased: mean !== 100, note: 'identical' as const };
  }
  const t = (mean - 100) / sem;
  const critical = tQuantile(1 - (1 - confidence) / 2, n - 1);
  return {
    mean, sd, sem, n, t, critical, confidence,
    significant: Math.abs(t) > critical,
    biased: Math.abs(t) > critical,
    percentBias: mean - 100,
  };
}

/* ==========================================================================
   Instrumental Analysis: LOD/LOQ, Chromatography, AAS, Fluorescence, HPLC
   ========================================================================== */

export function detectionLimit({ blankReadings, slope, slopeStdError = null }: {
  blankReadings: ReadonlyArray<number>; slope: number; slopeStdError?: number | null;
}) {
  if (!Array.isArray(blankReadings) || blankReadings.length < 2) {
    fail('lodTooFewBlanks', { n: Array.isArray(blankReadings) ? blankReadings.length : 0, min: 2 });
  }
  const n = blankReadings.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    requireFinite(blankReadings[i], 'blankReading');
    sum += blankReadings[i]!;
  }
  requirePositive(slope, 'slope');
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = blankReadings[i]! - mean;
    ss += d * d;
  }
  const sdBlank = Math.sqrt(ss / (n - 1));
  if (sdBlank === 0) {
    return { blankMean: mean, blankSd: 0, lod: 0, loq: 0, n, reliable: false, note: 'zeroBlankSpread' as const };
  }
  return {
    blankMean: mean, blankSd: sdBlank, lod: (3.3 * sdBlank) / slope, loq: (10 * sdBlank) / slope,
    n, slope, slopeStdError,
    slopeSupported: slopeStdError !== null && slopeStdError > 0,
    reliable: n >= 7 && slopeStdError !== null && slopeStdError > 0,
    replicatesAdequate: n >= 7,
  };
}

export function detectionStatus({ conc, lod, loq }: { conc: number; lod: number; loq: number }) {
  requireFinite(conc, 'concentration');
  requireNonNegative(lod, 'lod');
  requireNonNegative(loq, 'loq');
  if (conc < lod) return { status: 'notDetected' as const, usable: false };
  if (conc < loq) return { status: 'detectedNotQuantifiable' as const, usable: false };
  return { status: 'quantifiable' as const, usable: true };
}

export function resolution({ t1, t2, w1, w2 }: { t1: number; t2: number; w1: number; w2: number }) {
  requireFinite(t1, 'retentionTime1');
  requireFinite(t2, 'retentionTime2');
  requirePositive(w1, 'peakWidth1');
  requirePositive(w2, 'peakWidth2');
  if (t2 === t1) fail('chromatographySameRetention', {});
  const rs = (2 * Math.abs(t2 - t1)) / (w1 + w2);
  return { resolution: rs, baselineResolved: rs >= 1.5, marginal: rs >= 1.0 && rs < 1.5, merged: rs < 1.0 };
}

export function theoreticalPlates({ retentionTime, width, widthBasis = 'baseline' }: {
  retentionTime: number; width: number; widthBasis?: 'baseline' | 'halfHeight';
}) {
  requirePositive(retentionTime, 'retentionTime');
  requirePositive(width, 'peakWidth');
  if (widthBasis !== 'baseline' && widthBasis !== 'halfHeight') {
    fail('chromatographyUnknownWidthBasis', { basis: widthBasis });
  }
  const constant = widthBasis === 'baseline' ? 16 : 5.54;
  return { plates: constant * (retentionTime / width) ** 2, widthBasis, constant };
}

export function plateHeight({ columnLengthMm, plates }: { columnLengthMm: number; plates: number }) {
  requirePositive(columnLengthMm, 'columnLength');
  requirePositive(plates, 'plates');
  return { heightMm: columnLengthMm / plates };
}

export function capacityFactor({ retentionTime, voidTime }: { retentionTime: number; voidTime: number }) {
  requirePositive(retentionTime, 'retentionTime');
  requirePositive(voidTime, 'voidTime');
  if (retentionTime <= voidTime) fail('chromatographyUnretained', { retention: retentionTime, voidTime });
  const k = (retentionTime - voidTime) / voidTime;
  return { k, inRange: k >= 1 && k <= 20, tooEarly: k < 1, tooLate: k > 20 };
}

export function selectivity({ k1, k2 }: { k1: number; k2: number }) {
  requirePositive(k1, 'capacityFactor1');
  requirePositive(k2, 'capacityFactor2');
  const alpha = k1 <= k2 ? k2 / k1 : k1 / k2;
  return { alpha, separable: alpha > 1.05, note: (alpha <= 1.05 ? 'needsDifferentPhase' : 'separable') as 'needsDifferentPhase' | 'separable' };
}

export function characteristicConcentration({ conc, absorbance }: { conc: number; absorbance: number }) {
  requirePositive(conc, 'concentration');
  requirePositive(absorbance, 'absorbance');
  return { characteristic: (0.0044 * conc) / absorbance, sourceAbsorbance: absorbance };
}

export const AAS_LINEAR_MAX = 0.8;

export function withinAasRange(absorbance: number) {
  requireNonNegative(absorbance, 'absorbance');
  return { linear: absorbance <= AAS_LINEAR_MAX, absorbance, max: AAS_LINEAR_MAX };
}

export function quantumYield({
  referenceYield, refAbsorbance, refIntensity, refIndex = 1.333,
  sampleAbsorbance, sampleIntensity, sampleIndex = 1.333,
}: {
  referenceYield: number; refAbsorbance: number; refIntensity: number; refIndex?: number;
  sampleAbsorbance: number; sampleIntensity: number; sampleIndex?: number;
}) {
  requirePositive(referenceYield, 'referenceYield');
  requirePositive(refAbsorbance, 'referenceAbsorbance');
  requirePositive(refIntensity, 'referenceIntensity');
  requirePositive(sampleAbsorbance, 'sampleAbsorbance');
  requirePositive(sampleIntensity, 'sampleIntensity');
  requirePositive(refIndex, 'referenceRefractiveIndex');
  requirePositive(sampleIndex, 'sampleRefractiveIndex');
  const absorbanceRatio = refAbsorbance / sampleAbsorbance;
  const intensityRatio = sampleIntensity / refIntensity;
  const indexTerm = (sampleIndex / refIndex) ** 2;
  return {
    quantumYield: referenceYield * absorbanceRatio * intensityRatio * indexTerm,
    absorbanceRatio, intensityRatio, indexTerm,
    dilute: refAbsorbance <= 0.05 && sampleAbsorbance <= 0.05,
    needsInnerFilterCorrection: refAbsorbance > 0.1 || sampleAbsorbance > 0.1,
  };
}

export function innerFilterCorrection({ observed, absorbanceEx, absorbanceEm }: {
  observed: number; absorbanceEx: number; absorbanceEm: number;
}) {
  requireFinite(observed, 'observedIntensity');
  requireNonNegative(absorbanceEx, 'absorbanceExcitation');
  requireNonNegative(absorbanceEm, 'absorbanceEmission');
  const exponent = (absorbanceEx + absorbanceEm) / 2;
  const factor = 10 ** exponent;
  return { corrected: observed * factor, factor, exponent };
}

export interface HplcGradientStep {
  readonly timeMin: number;
  readonly pctB: number;
}

export interface HplcMethodTransferInput {
  readonly mode?: 'gradient' | 'isocratic';
  readonly L1: number; readonly dc1: number; readonly dp1: number;
  readonly L2: number; readonly dc2: number; readonly dp2: number;
  readonly F1: number; readonly F2?: number | null;
  readonly vinj1?: number | null; readonly runTime1?: number | null;
  readonly gradientSteps?: ReadonlyArray<HplcGradientStep> | null;
  readonly dwell1?: number | null; readonly dwell2?: number | null;
  readonly porosity?: number | null;
}

const isOmitted = (v: unknown): v is undefined | null =>
  v === undefined || v === null || (typeof v === 'number' && Number.isNaN(v));

function validateGradientSteps(steps: unknown): asserts steps is ReadonlyArray<HplcGradientStep> {
  if (!Array.isArray(steps)) fail('hplcInvalidGradientSteps', { reason: 'notArray' });
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i] as Partial<HplcGradientStep> | null | undefined;
    if (!s || typeof s !== 'object') fail('hplcInvalidGradientSteps', { index: i });
    requireNonNegative(s.timeMin, `gradientSteps[${i}].timeMin`);
    requireFinite(s.pctB, `gradientSteps[${i}].pctB`);
    if (s.pctB < 0 || s.pctB > 100) fail('hplcInvalidPctB', { index: i, pctB: s.pctB });
    if (i > 0 && s.timeMin < (steps[i - 1] as HplcGradientStep).timeMin) {
      fail('hplcGradientNotMonotonic', { index: i, timeMin: s.timeMin });
    }
  }
}

export function hplcMethodTransfer(input: HplcMethodTransferInput = {} as HplcMethodTransferInput) {
  const {
    mode = 'gradient', L1, dc1, dp1, L2, dc2, dp2, F1, F2,
    vinj1 = 10, runTime1 = 30, gradientSteps, dwell1, dwell2, porosity = 0.68,
  } = input ?? ({} as HplcMethodTransferInput);

  if (mode !== 'gradient' && mode !== 'isocratic') fail('hplcInvalidMode', { mode });
  requirePositive(L1, 'L1'); requirePositive(dc1, 'dc1'); requirePositive(dp1, 'dp1');
  requirePositive(L2, 'L2'); requirePositive(dc2, 'dc2'); requirePositive(dp2, 'dp2');
  requirePositive(F1, 'F1');

  const effVinj1 = isOmitted(vinj1) ? 10 : vinj1;
  const effRunTimeParam = isOmitted(runTime1) ? 30 : runTime1;
  const effPorosity = isOmitted(porosity) ? 0.68 : porosity;
  requirePositive(effVinj1, 'vinj1');
  requirePositive(effRunTimeParam, 'runTime1');
  requirePositive(effPorosity, 'porosity');
  if (effPorosity > 1) fail('hplcInvalidPorosity', { porosity: effPorosity });

  const hasCustomF2 = !isOmitted(F2);
  if (hasCustomF2) requirePositive(F2, 'F2');

  if (gradientSteps !== undefined && gradientSteps !== null) validateGradientSteps(gradientSteps);
  const hasGradient = Array.isArray(gradientSteps) && gradientSteps.length >= 2;
  const effectiveRunTime1 = hasGradient ? gradientSteps[gradientSteps.length - 1]!.timeMin : effRunTimeParam;
  if (effectiveRunTime1 <= 0) fail('mustBePositive', { name: 'effectiveRunTime1', value: effectiveRunTime1 });

  const hasDwell1 = !isOmitted(dwell1);
  const hasDwell2 = !isOmitted(dwell2);
  if (hasDwell1) requireNonNegative(dwell1, 'dwell1');
  if (hasDwell2) requireNonNegative(dwell2, 'dwell2');
  const hasDwell = hasDwell1 && hasDwell2;

  const lDp1 = L1 / dp1;
  const lDp2 = L2 / dp2;
  const lDpChangePct = ((lDp2 - lDp1) / lDp1) * 100;
  const usp621Pass = lDpChangePct >= -25 && lDpChangePct <= 50;

  const dcRatioSq = (dc2 / dc1) ** 2;
  const scaledF2 = F1 * dcRatioSq * (dp1 / dp2);
  const activeF2 = hasCustomF2 ? (F2 as number) : scaledF2;
  const isocraticFlowRange = mode === 'isocratic' ? { min: scaledF2 * 0.5, max: scaledF2 * 1.5 } : null;

  const vinj2 = effVinj1 * (L2 / L1) * dcRatioSq;
  const vm1 = (Math.PI / 4) * ((dc1 / 10) ** 2) * (L1 / 10) * effPorosity;
  const vm2 = (Math.PI / 4) * ((dc2 / 10) ** 2) * (L2 / 10) * effPorosity;

  const timeScale = (L2 / L1) * dcRatioSq * (F1 / activeF2);
  const runTime2 = effRunTimeParam * timeScale;
  const effectiveRunTime2 = effectiveRunTime1 * timeScale;
  const scaledGradient = hasGradient
    ? gradientSteps.map((step) => ({ timeMin: step.timeMin * timeScale, pctB: step.pctB }))
    : null;

  const r1 = hasDwell ? (dwell1 as number) / vm1 : null;
  const r2 = hasDwell ? (dwell2 as number) / vm2 : null;
  const dwellDeltaMin = hasDwell ? (((r1 as number) - (r2 as number)) * vm2) / activeF2 : null;
  const dwellWarning = dwellDeltaMin !== null ? dwellDeltaMin < 0 : false;

  const pressureRatio = (L2 / L1) * ((dp1 / dp2) ** 2) * (activeF2 / F1) * ((dc1 / dc2) ** 2);
  const highPressureWarning = pressureRatio > 3;

  const solvent1Ml = F1 * effectiveRunTime1;
  const solvent2Ml = activeF2 * effectiveRunTime2;
  const solventSavedMl = solvent1Ml - solvent2Ml;
  const solventSavedPct = (solventSavedMl / solvent1Ml) * 100;
  const speedupFactor = effectiveRunTime1 / effectiveRunTime2;

  const worked = [
    {
      label: 'L/dp ratio (USP <621>)',
      expr: `(${L2}/${dp2} - ${L1}/${dp1}) / (${L1}/${dp1}) * 100`,
      result: `${lDp1.toFixed(1)} -> ${lDp2.toFixed(1)} mm/um (${lDpChangePct >= 0 ? '+' : ''}${lDpChangePct.toFixed(1)}%, ${usp621Pass ? 'PASS' : 'OUT OF RANGE'})`,
    },
    {
      label: 'Target flow rate (F2)',
      expr: `${F1} * (${dc2}/${dc1})^2 * (${dp1}/${dp2})`,
      result: hasCustomF2
        ? `${activeF2.toFixed(3)} mL/min (custom; scaled ${scaledF2.toFixed(3)} mL/min)`
        : `${scaledF2.toFixed(3)} mL/min`,
    },
    { label: 'Injection volume (Vinj2)', expr: `${effVinj1} * (${L2}/${L1}) * (${dc2}/${dc1})^2`, result: `${vinj2.toFixed(2)} uL` },
    {
      label: 'Time scaling & run time',
      expr: `(${L2}/${L1}) * (${dc2}/${dc1})^2 * (${F1}/${activeF2.toFixed(3)})`,
      result: `${timeScale.toFixed(4)}x (${effectiveRunTime1.toFixed(2)} -> ${effectiveRunTime2.toFixed(2)} min, ${speedupFactor.toFixed(2)}x faster)`,
    },
    ...(hasDwell ? [{
      label: 'Dwell volume compensation',
      expr: `((${dwell1}/${vm1.toFixed(3)} - ${dwell2}/${vm2.toFixed(3)}) * ${vm2.toFixed(3)}) / ${activeF2.toFixed(3)}`,
      result: `${(dwellDeltaMin as number) >= 0 ? '+' : ''}${(dwellDeltaMin as number).toFixed(3)} min${dwellWarning ? ' (warning: larger relative dwell)' : ''}`,
    }] : []),
    {
      label: 'Pressure ratio & solvent saved',
      expr: `P2/P1 = (${L2}/${L1})*(${dp1}/${dp2})^2*(${activeF2.toFixed(3)}/${F1})*(${dc1}/${dc2})^2`,
      result: `${pressureRatio.toFixed(2)}x pressure${highPressureWarning ? ' (>3x HIGH)' : ''}; ${solventSavedMl.toFixed(2)} mL saved (${solventSavedPct.toFixed(1)}%)`,
    },
  ];

  return {
    mode, lDp1, lDp2, lDpChangePct, usp621Pass, scaledF2, F2: activeF2, isCustomFlow: hasCustomF2,
    isocraticFlowRange, vinj2, vm1, vm2, timeScale, runTime2, effectiveRunTime1, effectiveRunTime2,
    scaledGradient, r1, r2, dwellDeltaMin, dwellWarning, pressureRatio, highPressureWarning,
    solvent1Ml, solvent2Ml, solventSavedMl, solventSavedPct, speedupFactor, worked,
  };
}

/* ==========================================================================
   Beer-Lambert & Linear Standard Curves
   ========================================================================== */

export const LINEAR_ABSORBANCE_MAX = 1.5;

export function beerLambert({ epsilon, conc, absorbance, pathCm = 1 }: {
  epsilon: number; conc?: number | null; absorbance?: number | null; pathCm?: number;
}) {
  requirePositive(epsilon, 'epsilon');
  requirePositive(pathCm, 'pathLength');
  const haveConc = conc !== undefined && conc !== null;
  const haveAbs = absorbance !== undefined && absorbance !== null;
  if (haveConc === haveAbs) fail('beerLambertNeedsOne', {});

  if (haveConc) {
    requireNonNegative(conc, 'concentration');
    const a = epsilon * conc * pathCm;
    return {
      absorbance: a, conc,
      linearityWarning: a > LINEAR_ABSORBANCE_MAX
        ? { code: 'absorbanceTooHigh' as const, params: { absorbance: Number(a.toFixed(3)), max: LINEAR_ABSORBANCE_MAX } }
        : null,
    };
  }
  requireNonNegative(absorbance, 'absorbance');
  return {
    conc: absorbance / (epsilon * pathCm), absorbance,
    linearityWarning: absorbance > LINEAR_ABSORBANCE_MAX
      ? { code: 'absorbanceTooHigh' as const, params: { absorbance, max: LINEAR_ABSORBANCE_MAX } }
      : null,
  };
}

export interface XYPoint { readonly x: number; readonly y: number; }
export type LinearWeightMode = 'none' | '1/x' | '1/x2';

const WEIGHT_FNS: Readonly<Record<LinearWeightMode, ((x: number) => number) | null>> = {
  none: null, '1/x': (x) => 1 / x, '1/x2': (x) => 1 / (x * x),
};

function weightedLinearFit(xs: number[], ys: number[], weightFn: (x: number) => number) {
  const n = xs.length;
  const weights = new Float64Array(n);
  let sumW = 0, sumWX = 0, sumWY = 0;
  for (let i = 0; i < n; i++) {
    const w = weightFn(xs[i]!);
    weights[i] = w; sumW += w; sumWX += w * xs[i]!; sumWY += w * ys[i]!;
  }
  const xBar = sumWX / sumW, yBar = sumWY / sumW;
  let sxxW = 0, sxyW = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - xBar;
    sxxW += weights[i]! * dx * dx;
    sxyW += weights[i]! * dx * (ys[i]! - yBar);
  }
  if (sxxW === 0) fail('curveNoXVariance', {});
  const slope = sxyW / sxxW, intercept = yBar - slope * xBar;
  let ssTotW = 0, ssResW = 0;
  const residuals = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const w = weights[i]!, y = ys[i]!, res = y - (slope * xs[i]! + intercept);
    residuals[i] = res;
    ssTotW += w * (y - yBar) ** 2;
    ssResW += w * res * res;
  }
  return { slope, intercept, r2: ssTotW === 0 ? 0 : 1 - ssResW / ssTotW, residuals, sxx: sxxW, ssRes: ssResW };
}

export function standardCurve(points: ReadonlyArray<XYPoint>, options: { readonly weight?: LinearWeightMode } = {}) {
  const { weight = 'none' } = options ?? {};
  if (!Object.hasOwn(WEIGHT_FNS, weight)) fail('curveInvalidWeight', { weight });
  if (!Array.isArray(points) || points.length < 3) {
    fail('curveTooFewPoints', { n: Array.isArray(points) ? points.length : 0 });
  }
  const n = points.length;
  const xs = new Array<number>(n);
  const ys = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    requireFinite(p?.x, 'point'); requireFinite(p?.y, 'point');
    xs[i] = p.x; ys[i] = p.y;
  }
  const weightFn = WEIGHT_FNS[weight]!;
  if (weightFn !== null) {
    for (let i = 0; i < n; i++) if (xs[i]! <= 0) fail('curveWeightedNonPositiveX', { x: xs[i], weight });
  }
  const { slope, intercept, r2, residuals, sxx, ssRes } = weightFn === null
    ? linearFit(xs, ys)
    : weightedLinearFit(xs, ys, weightFn);

  const dof = n - 2;
  const standardError = dof > 0 ? Math.sqrt(ssRes / dof) : 0;
  const slopeStdError = sxx > 0 && dof > 0 ? Math.sqrt((ssRes / dof) / sxx) : 0;
  const backCalc = xs.map((x, i) => {
    const y = ys[i]!, yHat = slope * x + intercept;
    const xCalc = slope !== 0 ? (y - intercept) / slope : null;
    const rePct = x !== 0 && xCalc !== null ? ((xCalc - x) / x) * 100 : null;
    return { x, y, yHat, xCalc, rePct };
  });
  const { min: xMin, max: xMax } = arrayMinMax(xs);
  return { slope, intercept, r2, n, xMin, xMax, residuals, standardError, slopeStdError, weight, backCalc };
}

export function predictFromCurve(
  fit: { readonly slope: number; readonly intercept: number; readonly xMin: number; readonly xMax: number },
  y: number,
) {
  requireFinite(y, 'measurement');
  if (!fit || typeof fit.slope !== 'number') fail('curveInvalid', {});
  if (fit.slope === 0) fail('curveFlatSlope', {});
  const value = (y - fit.intercept) / fit.slope;
  return { value, outOfRange: value < fit.xMin || value > fit.xMax, range: [fit.xMin, fit.xMax] as [number, number] };
}

/* ==========================================================================
   4PL & 5PL Nonlinear Regression (Flat-Float64Array LM + AICc + ROUT)
   ========================================================================== */

export type LogisticWeightMode = 'none' | '1/y' | '1/y2';
export interface LogisticFitOptions {
  readonly weight?: LogisticWeightMode;
  readonly robust?: boolean;
  readonly routQ?: number;
  readonly isAborted?: () => boolean;
}

const LOGISTIC_WEIGHT_FNS: Readonly<Record<LogisticWeightMode, (y: number) => number>> = {
  none: () => 1, '1/y': (y) => 1 / y, '1/y2': (y) => 1 / (y * y),
};
const LN10 = Math.LN10;
const FIVE_PL_LN_G_MIN = Math.log(0.05);
const FIVE_PL_LN_G_MAX = Math.log(20);

function computeAicc(sse: number, n: number, p: number): number {
  const k = p + 1;
  if (n <= p) return Infinity;
  const aic = sse > 0 ? n * Math.log(sse / n) + 2 * k : -Infinity;
  if (!Number.isFinite(aic)) return aic;
  return n <= k + 1 ? Infinity : aic + (2 * k * (k + 1)) / (n - k - 1);
}

function quadFormFlat(vec: ArrayLike<number>, mat: Float64Array, p: number): number {
  let total = 0;
  for (let a = 0; a < p; a++) {
    let rowSum = 0;
    const row = a * p;
    for (let b = 0; b < p; b++) rowSum += mat[row + b]! * vec[b]!;
    total += vec[a]! * rowSum;
  }
  return total;
}

function medianAbs(values: Float64Array): number {
  const n = values.length;
  if (n === 0) return 0;
  const absArr = new Float64Array(n);
  for (let i = 0; i < n; i++) absArr[i] = Math.abs(values[i]!);
  absArr.sort();
  const mid = n >> 1;
  return (n & 1) === 1 ? absArr[mid]! : 0.5 * (absArr[mid - 1]! + absArr[mid]!);
}

function prepareLogisticData(
  points: ReadonlyArray<XYPoint>,
  weight: LogisticWeightMode,
  minPoints: number,
  tooFewCode: string,
) {
  if (!Object.hasOwn(LOGISTIC_WEIGHT_FNS, weight)) fail('fourPlInvalidWeight', { weight });
  if (!Array.isArray(points) || points.length < minPoints) {
    fail(tooFewCode, { n: Array.isArray(points) ? points.length : 0, min: minPoints });
  }
  const n = points.length;
  const xs = new Float64Array(n), ys = new Float64Array(n), logXs = new Float64Array(n);
  const weights = new Float64Array(n), sqrtWeights = new Float64Array(n);
  const weightFn = LOGISTIC_WEIGHT_FNS[weight]!;
  const uniqueX = new Set<number>();

  for (let i = 0; i < n; i++) {
    const p = points[i];
    requireFinite(p?.x, 'point'); requireFinite(p?.y, 'point');
    if (p.x <= 0) fail('fourPlNonPositiveX', { x: p.x });
    if (weight !== 'none' && p.y <= 0) fail('fourPlWeightedNonPositiveY', { y: p.y, weight });
    xs[i] = p.x; ys[i] = p.y; logXs[i] = Math.log10(p.x);
    const w = weightFn(p.y);
    weights[i] = w; sqrtWeights[i] = Math.sqrt(w);
    uniqueX.add(p.x);
  }
  const xMin = arrayMin(xs), xMax = arrayMax(xs), yMin = arrayMin(ys), yMax = arrayMax(ys);
  if (uniqueX.size < minPoints || xMax <= xMin || yMax <= yMin) fail('fourPlDegenerate', {});
  const allIndices = new Int32Array(n);
  for (let i = 0; i < n; i++) allIndices[i] = i;
  return { n, xs, ys, logXs, weights, sqrtWeights, xMin, xMax, yMin, yMax, allIndices };
}

function runRobustRout<TFit extends { readonly valid: boolean }>(
  n: number,
  xs: Float64Array,
  ys: Float64Array,
  sqrtWeights: Float64Array,
  ySpan: number,
  kParams: number,
  routQ: number,
  initialFit: TFit,
  evalY: (fit: TFit, i: number) => number,
  solveIrls: (irlsSqrtW: Float64Array, prevFit: TFit) => TFit,
  solveInliers: (inlierIdx: Int32Array, robustFit: TFit) => TFit,
): { fit: TFit; activeIndices: Int32Array; outlierIndices: number[]; outlierMask: boolean[]; rout: RoutResult } {
  let rFit = initialFit;
  const irlsSqrtW = new Float64Array(n);
  const rawRes = new Float64Array(n);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) rawRes[i] = ys[i]! - evalY(rFit, i);
    const scale = Math.max(1.4826 * medianAbs(rawRes), 1e-12 * Math.max(1, ySpan));
    for (let i = 0; i < n; i++) {
      const u = rawRes[i]! / (2.385 * scale);
      irlsSqrtW[i] = sqrtWeights[i]! * Math.sqrt(1 / (1 + u * u));
    }
    const cand = solveIrls(irlsSqrtW, rFit);
    if (cand.valid) rFit = cand;
  }
  for (let i = 0; i < n; i++) rawRes[i] = ys[i]! - evalY(rFit, i);
  const rout = detectOutliersRout(rawRes, kParams, routQ);
  const allIndices = new Int32Array(n);
  for (let i = 0; i < n; i++) allIndices[i] = i;

  if (rout.outlierIndices.length > 0 && n - rout.outlierIndices.length >= kParams) {
    const kept: number[] = [];
    const keptX = new Set<number>();
    for (let i = 0; i < n; i++) {
      if (!rout.mask[i]) { kept.push(i); keptX.add(xs[i]!); }
    }
    if (kept.length >= kParams && keptX.size >= kParams) {
      const inlierIdx = Int32Array.from(kept);
      const refit = solveInliers(inlierIdx, rFit);
      if (refit.valid) {
        return { fit: refit, activeIndices: inlierIdx, outlierIndices: rout.outlierIndices, outlierMask: rout.mask, rout };
      }
    }
  }
  return { fit: initialFit, activeIndices: allIndices, outlierIndices: [], outlierMask: new Array<boolean>(n).fill(false), rout };
}

function evalFourPL(logX: number, bottom: number, top: number, logEc50: number, hillSlope: number): number {
  return bottom + (top - bottom) / (1 + Math.pow(10, clamp((logEc50 - logX) * hillSlope, -30, 30)));
}

function evalFourPLWithGrad(
  logX: number, bottom: number, top: number, logEc50: number, hillSlope: number, outGrad: Float64Array,
): number {
  const span = top - bottom, dLog = logEc50 - logX;
  const E = Math.pow(10, clamp(dLog * hillSlope, -30, 30));
  const invD = 1 / (1 + E);
  const common = -span * LN10 * E * invD * invD;
  outGrad[0] = E * invD;
  outGrad[1] = invD;
  outGrad[2] = common * hillSlope;
  outGrad[3] = common * dLog;
  return bottom + span * invD;
}

function invertFourPLValue(bottom: number, top: number, logEc50: number, hillSlope: number, y: number) {
  const logValue = logEc50 - Math.log10((top - y) / (y - bottom)) / hillSlope;
  return { logValue, value: Math.pow(10, logValue) };
}

function buildFourPLSeeds(logXs: Float64Array, ys: Float64Array, indices: Int32Array): number[][] {
  const m = indices.length;
  const sorted = new Array<{ logX: number; y: number }>(m);
  let yMin = Infinity, yMax = -Infinity, logMin = Infinity, logMax = -Infinity;
  for (let i = 0; i < m; i++) {
    const idx = indices[i]!, lx = logXs[idx]!, y = ys[idx]!;
    sorted[i] = { logX: lx, y };
    if (y < yMin) yMin = y; if (y > yMax) yMax = y;
    if (lx < logMin) logMin = lx; if (lx > logMax) logMax = lx;
  }
  sorted.sort((a, b) => a.logX - b.logX);
  const third = Math.max(1, Math.floor(m / 3));
  let meanLow = 0, meanHigh = 0;
  for (let i = 0; i < third; i++) { meanLow += sorted[i]!.y; meanHigh += sorted[m - 1 - i]!.y; }
  const dir = meanHigh >= meanLow ? 1 : -1;
  const span = Math.max(yMax - yMin, 1e-12);
  const bottom0 = yMin < 0 ? yMin - 0.05 * span : Math.max(0, yMin - 0.05 * span);
  const top0 = yMax + 0.05 * span;
  const yMid = 0.5 * (yMin + yMax), midLogX = 0.5 * (logMin + logMax);
  let logEc50_0 = midLogX;
  for (let i = 0; i < m - 1; i++) {
    const a = sorted[i]!, b = sorted[i + 1]!, da = a.y - yMid, db = b.y - yMid;
    if (da === 0) { logEc50_0 = a.logX; break; }
    if (da * db <= 0 && b.y !== a.y) { logEc50_0 = a.logX + ((yMid - a.y) / (b.y - a.y)) * (b.logX - a.logX); break; }
  }
  const starts: number[][] = [
    [bottom0, top0, logEc50_0, dir],
    [bottom0, top0, logEc50_0, dir * 2],
    [bottom0, top0, logEc50_0, dir * 0.6],
    [bottom0, top0, logEc50_0, -dir],
  ];
  if (logEc50_0 !== midLogX) starts.push([bottom0, top0, midLogX, dir]);
  return starts;
}

function solveFourPLSubset(
  logXs: Float64Array, ys: Float64Array, sqrtWeights: Float64Array,
  indices: Int32Array, starts: number[][], isAborted?: () => boolean,
) {
  const m = indices.length;
  let yScale = 0;
  for (let i = 0; i < m; i++) { const ay = Math.abs(ys[indices[i]!]!); if (ay > yScale) yScale = ay; }
  if (!(yScale > 0)) yScale = 1;
  const invYScale = 1 / yScale;
  const gradBuf = new Float64Array(4);
  const scaledStarts = starts.map((s) => [s[0]! * invYScale, s[1]! * invYScale, s[2]!, s[3]!]);

  const lm = levenbergMarquardt({
    initial: scaledStarts[0]!, starts: scaledStarts.slice(1), residualCount: m, tol: 1e-11, maxIter: 200, isAborted,
    residuals: (p, outR) => {
      for (let i = 0; i < m; i++) {
        const idx = indices[i]!;
        outR[i] = sqrtWeights[idx]! * (evalFourPL(logXs[idx]!, p[0]!, p[1]!, p[2]!, p[3]!) - ys[idx]! * invYScale);
      }
    },
    jacobian: (p, outJ) => {
      for (let i = 0; i < m; i++) {
        const idx = indices[i]!, sw = sqrtWeights[idx]!;
        evalFourPLWithGrad(logXs[idx]!, p[0]!, p[1]!, p[2]!, p[3]!, gradBuf);
        const row = i * 4;
        outJ[row] = sw * gradBuf[0]!; outJ[row + 1] = sw * gradBuf[1]!;
        outJ[row + 2] = sw * gradBuf[2]!; outJ[row + 3] = sw * gradBuf[3]!;
      }
    },
  });

  let bottom = lm.params[0]! * yScale, top = lm.params[1]! * yScale, hillSlope = lm.params[3]!;
  const logEc50 = lm.params[2]!;
  if (top < bottom) { const t = bottom; bottom = top; top = t; hillSlope = -hillSlope; }
  const valid = lm.converged && Number.isFinite(bottom) && Number.isFinite(top)
    && Number.isFinite(logEc50) && Number.isFinite(hillSlope) && top > bottom && Math.abs(hillSlope) > 1e-6;
  return { valid, bottom, top, logEc50, hillSlope, weightedSse: lm.sse * yScale * yScale, iterations: lm.iterations };
}

function computeFourPLCovariance(
  logXs: Float64Array, weights: Float64Array, indices: Int32Array,
  bottom: number, top: number, logEc50: number, hillSlope: number, weightedSse: number,
): Float64Array | null {
  const m = indices.length, df = m - 4;
  if (df <= 0) return null;
  const s2 = weightedSse / df;
  if (!Number.isFinite(s2) || s2 < 0) return null;
  const jtj = new Float64Array(16), gradBuf = new Float64Array(4);
  for (let i = 0; i < m; i++) {
    const idx = indices[i]!, w = weights[idx]!;
    evalFourPLWithGrad(logXs[idx]!, bottom, top, logEc50, hillSlope, gradBuf);
    for (let a = 0; a < 4; a++) {
      const wJa = w * gradBuf[a]!, row = a * 4;
      for (let b = a; b < 4; b++) jtj[row + b] = jtj[row + b]! + wJa * gradBuf[b]!;
    }
  }
  const H = new Float64Array(16), eCol = new Float64Array(4), sol = new Float64Array(4), cov = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let a = 0; a < 4; a++) for (let b = a; b < 4; b++) H[a * 4 + b] = jtj[a * 4 + b]!;
    eCol.fill(0); eCol[col] = 1;
    if (!choleskySolveInPlace(H, eCol, sol, 4, false)) return null;
    for (let r = 0; r < 4; r++) {
      const v = sol[r]! * s2;
      if (!Number.isFinite(v)) return null;
      cov[r * 4 + col] = v;
    }
  }
  return cov;
}

/** Four-parameter logistic (4PL) regression with flat-Float64Array LM, AICc, and optional ROUT. */
export function fitFourPL(points: ReadonlyArray<XYPoint>, options: LogisticFitOptions = {}) {
  const { weight = 'none', robust = false, routQ = 0.01, isAborted } = options ?? {};
  const { n, xs, ys, logXs, weights, sqrtWeights, xMin, xMax, yMin, yMax, allIndices } =
    prepareLogisticData(points, weight, 4, 'fourPlTooFewPoints');

  const initialStarts = buildFourPLSeeds(logXs, ys, allIndices);
  let fit = solveFourPLSubset(logXs, ys, sqrtWeights, allIndices, initialStarts, isAborted);
  if (!fit.valid) fail('fourPlDidNotConverge', {});

  let activeIndices: Int32Array = allIndices;
  let outlierIndices: number[] = [];
  let outlierMask = new Array<boolean>(n).fill(false);
  let rout: RoutResult | null = null;

  if (robust && n >= 6) {
    const r = runRobustRout(
      n, xs, ys, sqrtWeights, yMax - yMin, 4, routQ, fit,
      (f, i) => evalFourPL(logXs[i]!, f.bottom, f.top, f.logEc50, f.hillSlope),
      (sw, prev) => solveFourPLSubset(logXs, ys, sw, allIndices, [[prev.bottom, prev.top, prev.logEc50, prev.hillSlope], ...initialStarts], isAborted),
      (idx, rFit) => solveFourPLSubset(logXs, ys, sqrtWeights, idx, [[rFit.bottom, rFit.top, rFit.logEc50, rFit.hillSlope], ...buildFourPLSeeds(logXs, ys, idx)], isAborted),
    );
    ({ fit, activeIndices, outlierIndices, outlierMask, rout } = r);
  }

  const { bottom, top, logEc50, hillSlope, weightedSse, iterations } = fit;
  const ec50 = Math.pow(10, logEc50);
  const direction: 'increasing' | 'decreasing' = hillSlope >= 0 ? 'increasing' : 'decreasing';
  const m = activeIndices.length;

  let yMean = 0;
  for (let i = 0; i < m; i++) yMean += ys[activeIndices[i]!]!;
  yMean /= m;

  const residuals = new Array<number>(n);
  let unweightedSsRes = 0, ssTot = 0;
  const backCalc = new Array<{ x: number; y: number; yHat: number; xCalc: number | null; rePct: number | null; pass15: boolean; isOutlier?: boolean }>(n);

  for (let i = 0; i < n; i++) {
    const x = xs[i]!, y = ys[i]!, yHat = evalFourPL(logXs[i]!, bottom, top, logEc50, hillSlope);
    const res = y - yHat;
    residuals[i] = res;
    if (!outlierMask[i]) { unweightedSsRes += res * res; ssTot += (y - yMean) ** 2; }
    let xCalc: number | null = null, rePct: number | null = null, pass15 = false;
    if (y > bottom && y < top) {
      xCalc = invertFourPLValue(bottom, top, logEc50, hillSlope, y).value;
      rePct = ((xCalc - x) / x) * 100;
      pass15 = Math.abs(rePct) <= 15;
    }
    backCalc[i] = robust ? { x, y, yHat, xCalc, rePct, pass15, isOutlier: outlierMask[i]! } : { x, y, yHat, xCalc, rePct, pass15 };
  }

  const r2 = ssTot === 0 ? 0 : clamp(1 - unweightedSsRes / ssTot, 0, 1);
  const rmse = Math.sqrt(unweightedSsRes / Math.max(1, m - 4));
  const aicc = computeAicc(unweightedSsRes, m, 4);

  let se: { bottom: number | null; top: number | null; logEc50: number | null; hillSlope: number | null } = {
    bottom: null, top: null, logEc50: null, hillSlope: null,
  };
  let ci95: {
    bottom: [number, number] | null; top: [number, number] | null; logEc50: [number, number] | null;
    ec50: [number, number] | null; hillSlope: [number, number] | null; df: number; tCrit: number;
  } | null = null;
  let tCrit: number | null = null;
  const cov = computeFourPLCovariance(logXs, weights, activeIndices, bottom, top, logEc50, hillSlope, weightedSse);
  if (cov) {
    const df = m - 4;
    tCrit = tQuantile(0.975, df);
    const seV = (v: number): number | null => (v >= 0 && Number.isFinite(v) ? Math.sqrt(v) : null);
    se = { bottom: seV(cov[0]!), top: seV(cov[5]!), logEc50: seV(cov[10]!), hillSlope: seV(cov[15]!) };
    const band = (val: number, s: number | null): [number, number] | null => {
      if (s === null || tCrit === null) return null;
      const lo = val - tCrit * s, hi = val + tCrit * s;
      return Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : null;
    };
    const logEc50Ci = band(logEc50, se.logEc50);
    const ec50Ci: [number, number] | null = logEc50Ci && Number.isFinite(10 ** logEc50Ci[0]) && Number.isFinite(10 ** logEc50Ci[1])
      ? [10 ** logEc50Ci[0], 10 ** logEc50Ci[1]]
      : null;
    ci95 = { bottom: band(bottom, se.bottom), top: band(top, se.top), logEc50: logEc50Ci, ec50: ec50Ci, hillSlope: band(hillSlope, se.hillSlope), df, tCrit };
  }

  const curveCount = 80, logStart = Math.log10(xMin / 2), logEnd = Math.log10(xMax * 2);
  const gradBuf = new Float64Array(4);
  const curvePoints = Array.from({ length: curveCount }, (_, i) => {
    const logX = logStart + (i / (curveCount - 1)) * (logEnd - logStart);
    const y = evalFourPLWithGrad(logX, bottom, top, logEc50, hillSlope, gradBuf);
    let yLo: number | null = null, yHi: number | null = null;
    if (cov && tCrit !== null) {
      const varY = quadFormFlat(gradBuf, cov, 4);
      const hw = varY >= 0 && Number.isFinite(varY) ? tCrit * Math.sqrt(varY) : null;
      if (hw !== null && Number.isFinite(hw)) { yLo = y - hw; yHi = y + hw; }
    }
    return { x: Math.pow(10, logX), y, yLo, yHi };
  });

  return {
    bottom, top, logEc50, ec50, hillSlope, direction, r2, rmse, aicc, n, inlierCount: m, weight,
    robust, outlierIndices, rout, converged: true, iterations, xMin, xMax, yMin, yMax, se, ci95,
    residuals, backCalc, curvePoints,
  };
}

export function interpolateFourPL(
  fit: { readonly bottom: number; readonly top: number; readonly ec50: number; readonly logEc50?: number; readonly hillSlope: number; readonly xMin: number; readonly xMax: number },
  y: number,
) {
  requireFinite(y, 'measurement');
  if (
    !fit || typeof fit.bottom !== 'number' || typeof fit.top !== 'number' || typeof fit.ec50 !== 'number'
    || typeof fit.hillSlope !== 'number' || !Number.isFinite(fit.bottom) || !Number.isFinite(fit.top)
    || !Number.isFinite(fit.ec50) || fit.ec50 <= 0 || !Number.isFinite(fit.hillSlope) || fit.hillSlope === 0 || fit.top <= fit.bottom
  ) fail('curveInvalid', {});

  const range: [number, number] = [fit.xMin, fit.xMax];
  if (y <= fit.bottom || y >= fit.top) return { value: null as number | null, outOfAsymptote: true, outOfRange: true, range };
  const logEc50 = typeof fit.logEc50 === 'number' && Number.isFinite(fit.logEc50) ? fit.logEc50 : Math.log10(fit.ec50);
  const { value, logValue } = invertFourPLValue(fit.bottom, fit.top, logEc50, fit.hillSlope, y);
  return { value, logValue, outOfAsymptote: false, outOfRange: value < fit.xMin || value > fit.xMax, range };
}

/* ---------- 5-Parameter Logistic (5PL) Asymmetric Model ---------- */

function evalFivePL(logX: number, a: number, d: number, logC: number, b: number, lnG: number): number {
  const g = Math.exp(clamp(lnG, FIVE_PL_LN_G_MIN, FIVE_PL_LN_G_MAX));
  const u = clamp((logX - logC) * b, -30, 30);
  const lnQ = u > 12 ? u * LN10 : Math.log1p(Math.pow(10, u));
  return d + (a - d) * Math.exp(-g * lnQ);
}

function evalFivePLWithGrad(
  logX: number, a: number, d: number, logC: number, b: number, lnG: number, outGrad: Float64Array,
): number {
  const g = Math.exp(clamp(lnG, FIVE_PL_LN_G_MIN, FIVE_PL_LN_G_MAX));
  const dLog = logX - logC, u = clamp(dLog * b, -30, 30);
  const E = Math.pow(10, u), lnQ = u > 12 ? u * LN10 : Math.log1p(E);
  const P = Math.exp(-g * lnQ), frac = u > 12 ? 1 : E / (1 + E), span = a - d;
  const dPdU = -g * P * frac * LN10;
  outGrad[0] = P;
  outGrad[1] = 1 - P;
  outGrad[2] = span * dPdU * (-b);
  outGrad[3] = span * dPdU * dLog;
  outGrad[4] = -span * P * g * lnQ;
  return d + span * P;
}

function solveFivePLSubset(
  logXs: Float64Array, ys: Float64Array, sqrtWeights: Float64Array,
  indices: Int32Array, starts: number[][], isAborted?: () => boolean,
) {
  const m = indices.length;
  let yScale = 0;
  for (let i = 0; i < m; i++) { const ay = Math.abs(ys[indices[i]!]!); if (ay > yScale) yScale = ay; }
  if (!(yScale > 0)) yScale = 1;
  const invYScale = 1 / yScale;
  const gradBuf = new Float64Array(5);
  const scaledStarts = starts.map((s) => [s[0]! * invYScale, s[1]! * invYScale, s[2]!, s[3]!, s[4]!]);

  const lm = levenbergMarquardt({
    initial: scaledStarts[0]!, starts: scaledStarts.slice(1), residualCount: m,
    lower: [-Infinity, -Infinity, -Infinity, -Infinity, FIVE_PL_LN_G_MIN],
    upper: [Infinity, Infinity, Infinity, Infinity, FIVE_PL_LN_G_MAX],
    tol: 1e-11, maxIter: 250, isAborted,
    residuals: (p, outR) => {
      for (let i = 0; i < m; i++) {
        const idx = indices[i]!;
        outR[i] = sqrtWeights[idx]! * (evalFivePL(logXs[idx]!, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!) - ys[idx]! * invYScale);
      }
    },
    jacobian: (p, outJ) => {
      for (let i = 0; i < m; i++) {
        const idx = indices[i]!, sw = sqrtWeights[idx]!;
        evalFivePLWithGrad(logXs[idx]!, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, gradBuf);
        const row = i * 5;
        for (let j = 0; j < 5; j++) outJ[row + j] = sw * gradBuf[j]!;
      }
    },
  });

  const a = lm.params[0]! * yScale, d = lm.params[1]! * yScale;
  const logC = lm.params[2]!, b = lm.params[3]!, lnG = lm.params[4]!, g = Math.exp(lnG);
  const valid = lm.converged && Number.isFinite(a) && Number.isFinite(d) && Number.isFinite(logC)
    && Number.isFinite(b) && Number.isFinite(g) && Math.abs(a - d) > 1e-12 * Math.max(1, yScale) && Math.abs(b) > 1e-6 && g > 0;
  return { valid, a, d, logC, b, lnG, g, weightedSse: lm.sse * yScale * yScale, iterations: lm.iterations };
}

function invertFivePLValue(a: number, d: number, c: number, b: number, g: number, y: number): number {
  return c * Math.pow(Math.pow((a - d) / (y - d), 1 / g) - 1, 1 / b);
}

/**
 * Five-parameter logistic (5PL) asymmetric curve fitting:
 *   y(x) = d + (a - d) / (1 + (x / c)^b)^g
 * with analytical Jacobian, AICc, and optional ROUT outlier rejection.
 */
export function fitFivePL(points: ReadonlyArray<XYPoint>, options: LogisticFitOptions = {}) {
  const { weight = 'none', robust = false, routQ = 0.01, isAborted } = options ?? {};
  const { n, xs, ys, logXs, sqrtWeights, xMin, xMax, yMin, yMax, allIndices } =
    prepareLogisticData(points, weight, 5, 'fivePlTooFewPoints');

  const buildStarts = (idx: Int32Array): number[][] => {
    const f4Seeds = buildFourPLSeeds(logXs, ys, idx);
    const f4 = solveFourPLSubset(logXs, ys, sqrtWeights, idx, f4Seeds, isAborted);
    const baseA = f4.valid ? (f4.hillSlope >= 0 ? f4.bottom : f4.top) : f4Seeds[0]![0]!;
    const baseD = f4.valid ? (f4.hillSlope >= 0 ? f4.top : f4.bottom) : f4Seeds[0]![1]!;
    const baseLogC = f4.valid ? f4.logEc50 : f4Seeds[0]![2]!;
    const baseB = f4.valid ? Math.abs(f4.hillSlope) : 1.0;
    return [
      [baseA, baseD, baseLogC, baseB, 0],
      [baseA, baseD, baseLogC, baseB, Math.log(2)],
      [baseA, baseD, baseLogC, baseB, Math.log(0.5)],
      [baseD, baseA, baseLogC, -baseB, 0],
      [baseA, baseD, baseLogC, 1.5 * baseB, Math.log(3)],
    ];
  };

  let starts = buildStarts(allIndices);
  let fit = solveFivePLSubset(logXs, ys, sqrtWeights, allIndices, starts, isAborted);
  if (!fit.valid) fail('fourPlDidNotConverge', {});

  let activeIndices: Int32Array = allIndices;
  let outlierIndices: number[] = [];
  let outlierMask = new Array<boolean>(n).fill(false);
  let rout: RoutResult | null = null;

  if (robust && n >= 7) {
    const r = runRobustRout(
      n, xs, ys, sqrtWeights, yMax - yMin, 5, routQ, fit,
      (f, i) => evalFivePL(logXs[i]!, f.a, f.d, f.logC, f.b, f.lnG),
      (sw, prev) => solveFivePLSubset(logXs, ys, sw, allIndices, [[prev.a, prev.d, prev.logC, prev.b, prev.lnG], ...starts], isAborted),
      (idx, rFit) => {
        starts = buildStarts(idx);
        return solveFivePLSubset(logXs, ys, sqrtWeights, idx, [[rFit.a, rFit.d, rFit.logC, rFit.b, rFit.lnG], ...starts], isAborted);
      },
    );
    ({ fit, activeIndices, outlierIndices, outlierMask, rout } = r);
  }

  const { a, d, logC, b, lnG, g, iterations } = fit;
  const c = Math.pow(10, logC), bottom = Math.min(a, d), top = Math.max(a, d);
  const ec50 = c * Math.pow(Math.pow(2, 1 / g) - 1, 1 / b);
  const logEc50 = Math.log10(ec50);
  const direction: 'increasing' | 'decreasing' = (b > 0 ? d > a : a > d) ? 'increasing' : 'decreasing';

  const m = activeIndices.length;
  let yMean = 0;
  for (let i = 0; i < m; i++) yMean += ys[activeIndices[i]!]!;
  yMean /= m;

  const residuals = new Array<number>(n);
  let unweightedSsRes = 0, ssTot = 0;
  const backCalc = new Array<{ x: number; y: number; yHat: number; xCalc: number | null; rePct: number | null; pass15: boolean; isOutlier?: boolean }>(n);

  for (let i = 0; i < n; i++) {
    const x = xs[i]!, y = ys[i]!, yHat = evalFivePL(logXs[i]!, a, d, logC, b, lnG);
    const res = y - yHat;
    residuals[i] = res;
    if (!outlierMask[i]) { unweightedSsRes += res * res; ssTot += (y - yMean) ** 2; }
    let xCalc: number | null = null, rePct: number | null = null, pass15 = false;
    if (y > bottom && y < top) {
      xCalc = invertFivePLValue(a, d, c, b, g, y);
      rePct = ((xCalc - x) / x) * 100;
      pass15 = Math.abs(rePct) <= 15;
    }
    backCalc[i] = robust ? { x, y, yHat, xCalc, rePct, pass15, isOutlier: outlierMask[i]! } : { x, y, yHat, xCalc, rePct, pass15 };
  }

  const r2 = ssTot === 0 ? 0 : clamp(1 - unweightedSsRes / ssTot, 0, 1);
  const rmse = Math.sqrt(unweightedSsRes / Math.max(1, m - 5));
  const aicc = computeAicc(unweightedSsRes, m, 5);
  const curveCount = 80, logStart = Math.log10(xMin / 2), logEnd = Math.log10(xMax * 2);
  const curvePoints = Array.from({ length: curveCount }, (_, i) => {
    const logX = logStart + (i / (curveCount - 1)) * (logEnd - logStart);
    return { x: Math.pow(10, logX), y: evalFivePL(logX, a, d, logC, b, lnG), yLo: null as number | null, yHi: null as number | null };
  });

  return {
    a, d, b, c, logC, g, bottom, top, ec50, logEc50, direction, r2, rmse, aicc, n, inlierCount: m,
    weight, robust, outlierIndices, rout, converged: true, iterations, xMin, xMax, yMin, yMax,
    residuals, backCalc, curvePoints,
  };
}

/** Exact analytic inversion of a fitted 5PL curve: `x = c * (((a - d) / (y - d))^(1/g) - 1)^(1/b)`. */
export function interpolateFivePL(
  fit: { readonly a: number; readonly d: number; readonly b: number; readonly c: number; readonly g: number; readonly xMin: number; readonly xMax: number },
  y: number,
) {
  requireFinite(y, 'measurement');
  if (
    !fit || typeof fit.a !== 'number' || typeof fit.d !== 'number' || typeof fit.b !== 'number'
    || typeof fit.c !== 'number' || typeof fit.g !== 'number' || !Number.isFinite(fit.a)
    || !Number.isFinite(fit.d) || !Number.isFinite(fit.b) || fit.b === 0 || !Number.isFinite(fit.c)
    || fit.c <= 0 || !Number.isFinite(fit.g) || fit.g <= 0 || fit.a === fit.d
  ) fail('curveInvalid', {});

  const bottom = Math.min(fit.a, fit.d), top = Math.max(fit.a, fit.d);
  const range: [number, number] = [fit.xMin, fit.xMax];
  if (y <= bottom || y >= top) return { value: null as number | null, outOfAsymptote: true, outOfRange: true, range };
  const value = invertFivePLValue(fit.a, fit.d, fit.c, fit.b, fit.g, y);
  return { value, logValue: Math.log10(value), outOfAsymptote: false, outOfRange: value < fit.xMin || value > fit.xMax, range };
}
