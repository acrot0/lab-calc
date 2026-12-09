/**
 * Molecular biology & bench calculations: A260/A280 spectroscopy, oligo molarity
 * (with exact 5'-OH correction) & SantaLucia/Owczarzy NN Tm, authentic Beckman
 * ultracentrifuge k-factor, Hanes-Woolf kinetics, ligation, Gibson/NEBuilder
 * HiFi assembly, ExPASy ProtParam, overflow-safe log2 qPCR, and SDS-PAGE gels.
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { planPipetteTransfer, type PipetteTransferPlan } from './bench';
import { fail, requireFinite, requireNonNegative, requirePositive } from './errors';
import { molarMass } from './formula';

/** Avogadro constant, mol^-1 (CODATA 2018 exact value). */
export const AVOGADRO = 6.02214076e23;
export const COUNTABLE_MIN = 30;
export const COUNTABLE_MAX = 300;

/** Unified nucleotide residue mass (650 Da/bp dsDNA matching NEBioCalculator). */
export const NUCLEOTIDE_MASS: Readonly<Record<'dsDNA' | 'ssDNA' | 'RNA', number>> = Object.freeze({
  dsDNA: 650, ssDNA: 330, RNA: 340,
});

export const EXTINCTION: Readonly<Record<'dsDNA' | 'ssDNA' | 'rna' | 'oligo', number>> = Object.freeze({
  dsDNA: 50, ssDNA: 33, rna: 40, oligo: 33,
});

const FIVE_PRIME_OH_CORRECTION_DA = 61.96;

/* ==========================================================================
   Nucleic Acid Spectroscopy & Oligo Concentration
   ========================================================================== */

export function nucleicAcidConc(a260: number, type: keyof typeof EXTINCTION = 'dsDNA', pathCm = 1, dilution = 1) {
  if (!Object.hasOwn(EXTINCTION, type)) fail('bio.unknownNucleicType', { type });
  const k = EXTINCTION[type];
  requireNonNegative(a260, 'a260'); requirePositive(pathCm, 'path'); requirePositive(dilution, 'dilution');
  const ugPerMl = (a260 * k * dilution) / pathCm;
  return { concNgPerUl: ugPerMl, concUgPerMl: ugPerMl, coefficient: k };
}

export function purityRatios(a260: number, a280?: number | null, a230?: number | null) {
  requireFinite(a260, 'a260');
  if (a280 !== null && a280 !== undefined) requireFinite(a280, 'a280');
  if (a230 !== null && a230 !== undefined) requireFinite(a230, 'a230');
  const ratio260280 = typeof a280 === 'number' && a280 > 0 ? a260 / a280 : null;
  const ratio260230 = typeof a230 === 'number' && a230 > 0 ? a260 / a230 : null;
  let verdict: 'unknown' | 'protein' | 'rnaOrLow' | 'reagent' | 'clean' = 'unknown';
  if (ratio260280 !== null) {
    if (ratio260280 < 1.6) verdict = 'protein';
    else if (ratio260280 > 2.2) verdict = 'rnaOrLow';
    else if (ratio260230 !== null && ratio260230 < 1.5) verdict = 'reagent';
    else verdict = 'clean';
  }
  return { ratio260280, ratio260230, verdict };
}

export function dilutionToTarget(c1: number, v1: number, c2: number) {
  requirePositive(c1, 'c1'); requirePositive(v1, 'v1'); requirePositive(c2, 'c2');
  if (c2 > c1) fail('bio.dilutionIncreases');
  const sampleUl = (c2 * v1) / c1;
  return { sampleUl, diluentUl: v1 - sampleUl, totalUl: v1, fold: c1 / c2 };
}

const OLIGO_RESIDUE_MASS: Readonly<Record<'A' | 'C' | 'G' | 'T' | 'U', number>> = {
  A: 313.21, C: 289.18, G: 329.21, T: 304.20, U: 290.17,
};
const OLIGO_EPS_260: Readonly<Record<'A' | 'C' | 'G' | 'T' | 'U', number>> = {
  A: 15400, C: 7400, G: 11500, T: 8700, U: 9900,
};

/** Molar concentration of a synthetic ssDNA/RNA oligo with exact 5'-OH (-61.96 Da) correction. */
export function oligoConc(a260: number, sequence: string, options: { readonly phosphorylated5Prime?: boolean } = {}) {
  requireNonNegative(a260, 'a260');
  const seq = String(sequence ?? '').toUpperCase().replace(/[^ACGTU]/g, '');
  if (!seq) fail('bio.oligoSequenceRequired');
  let mass = 0, epsSum = 0, gcCount = 0;
  for (let i = 0; i < seq.length; i++) {
    const b = seq[i] as 'A' | 'C' | 'G' | 'T' | 'U';
    mass += OLIGO_RESIDUE_MASS[b];
    epsSum += OLIGO_EPS_260[b];
    if (b === 'G' || b === 'C') gcCount++;
  }
  if (!options?.phosphorylated5Prime) mass -= FIVE_PRIME_OH_CORRECTION_DA;
  const molar = a260 / (epsSum * 0.9);
  return { nmolPerUl: molar * 1e3, ugPerMl: molar * mass * 1e3, molarMass: mass, gc: gcCount / seq.length };
}

/* ==========================================================================
   Cell Culture & Ultracentrifugation (Authentic Beckman k-Factor)
   ========================================================================== */

export function seedingVolume(stockConc: number, targetConc: number, targetVolumeMl: number) {
  requirePositive(stockConc, 'stock'); requirePositive(targetConc, 'target'); requirePositive(targetVolumeMl, 'volume');
  if (targetConc > stockConc) fail('bio.seedTooConcentrated');
  return { volumeUl: ((targetConc * targetVolumeMl) / stockConc) * 1000, cellsNeeded: targetConc * targetVolumeMl, dilution: stockConc / targetConc };
}

export function doublingTime(cells0: number, cells1: number, hours: number) {
  requirePositive(cells0, 'cells0'); requirePositive(cells1, 'cells1'); requirePositive(hours, 'hours');
  if (cells1 < cells0) fail('bio.cultureDeclined');
  const doublings = Math.log2(cells1 / cells0);
  return { doublings, doublingTimeH: hours / doublings, ratePerH: doublings / hours };
}

export function centrifuge(value: number, radiusCm: number, from: 'rpm' | 'rcf' = 'rpm') {
  requirePositive(radiusCm, 'radius'); requirePositive(value, 'value');
  const coefficient = 1.118e-5 * radiusCm;
  if (from === 'rpm') {
    const rcf = coefficient * value * value;
    requirePositive(rcf, 'rcf');
    return { rpm: value, rcf };
  }
  if (from === 'rcf') {
    const rpm = Math.sqrt(value / coefficient);
    requirePositive(rpm, 'rpm');
    return { rpm, rcf: value };
  }
  fail('bio.unknownCentrifugeMode', { from });
}

export interface KFactorInput {
  readonly rMaxCm: number; readonly rMinCm?: number; readonly rpm?: number | null;
  readonly rcf?: number | null; readonly rAvgCm?: number | null; readonly svedberg?: number | null;
}

/**
 * Authentic Beckman/Sorvall ultracentrifugation clearing factor:
 *   k = [ln(r_max / r_min) / omega^2] * (10^13 / 3600), omega = 2*pi*rpm / 60
 */
export function kFactor(
  rMaxOrOpts: number | KFactorInput, rpmArg?: number | null, rcfArg?: number | null,
  svedbergArg?: number | null, rMinArg?: number | null,
) {
  const isObj = typeof rMaxOrOpts === 'object' && rMaxOrOpts !== null;
  const rMaxCm = isObj ? rMaxOrOpts.rMaxCm : rMaxOrOpts;
  const rMinCm = isObj ? (rMaxOrOpts.rMinCm ?? rMaxCm * 0.5) : (rMinArg ?? rMaxCm * 0.5);
  const rpmIn = isObj ? rMaxOrOpts.rpm : rpmArg;
  const rcfIn = isObj ? rMaxOrOpts.rcf : rcfArg;
  const rAvgIn = isObj ? rMaxOrOpts.rAvgCm : undefined;
  const svedberg = isObj ? rMaxOrOpts.svedberg : svedbergArg;

  requirePositive(rMaxCm, 'rMaxCm'); requirePositive(rMinCm, 'rMinCm');
  if (rMinCm >= rMaxCm) fail('bio.invalidRotorRadii', { rMinCm, rMaxCm });
  const rAvg = rAvgIn !== undefined && rAvgIn !== null ? rAvgIn : 0.5 * (rMaxCm + rMinCm);
  requirePositive(rAvg, 'rAvgCm');

  const hasRpm = rpmIn !== undefined && rpmIn !== null;
  const hasRcf = rcfIn !== undefined && rcfIn !== null;
  if (!hasRpm && !hasRcf) fail('bio.kFactorNeedsSpeed', {});

  let rpm: number, rcf: number;
  if (hasRpm) {
    requirePositive(rpmIn, 'rpm');
    rpm = rpmIn;
    rcf = hasRcf ? (requirePositive(rcfIn, 'rcf'), rcfIn) : 1.118e-5 * rAvg * rpm * rpm;
  } else {
    requirePositive(rcfIn, 'rcf');
    rcf = rcfIn;
    rpm = Math.sqrt(rcf / (1.118e-5 * rAvg));
  }

  const omegaRadPerSec = (2 * Math.PI * rpm) / 60;
  const k = (Math.log(rMaxCm / rMinCm) / (omegaRadPerSec * omegaRadPerSec)) * (1e13 / 3600);
  if (svedberg === undefined || svedberg === null) {
    return { k, omegaRadPerSec, rpm, rcf, rMaxCm, rMinCm, timeHours: null as number | null, timeMin: null as number | null };
  }
  requirePositive(svedberg, 'svedberg');
  const timeHours = k / svedberg;
  return { k, omegaRadPerSec, rpm, rcf, rMaxCm, rMinCm, timeHours, timeMin: timeHours * 60 };
}

/* ==========================================================================
   Hanes-Woolf Kinetics, Ligation & Hemocytometer
   ========================================================================== */

export function michaelisMenten(points: ReadonlyArray<{ readonly s: number; readonly v: number }>) {
  if (!Array.isArray(points) || points.length < 2) fail('bio.kineticsTooFewPoints');
  const clean = points.filter((p) => Number.isFinite(p?.s) && Number.isFinite(p?.v) && p.s > 0 && p.v > 0);
  if (clean.length < 2) fail('bio.kineticsTooFewPoints');
  const n = clean.length, xs = new Float64Array(n), ys = new Float64Array(n);
  let sumX = 0, sumY = 0;
  for (let i = 0; i < n; i++) { xs[i] = clean[i]!.s; ys[i] = clean[i]!.s / clean[i]!.v; sumX += xs[i]!; sumY += ys[i]!; }
  const mx = sumX / n, my = sumY / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i]! - mx; num += dx * (ys[i]! - my); den += dx * dx; }
  if (den === 0) fail('bio.kineticsIdenticalSubstrate');
  const slope = num / den, intercept = my - slope * mx;
  if (slope <= 0) fail('bio.kineticsNoFit');
  const vmax = 1 / slope, km = intercept * vmax;
  let ssTot = 0, ssRes = 0;
  for (let i = 0; i < n; i++) { ssTot += (ys[i]! - my) ** 2; ssRes += (ys[i]! - (slope * xs[i]! + intercept)) ** 2; }
  return { vmax, km, r2: ssTot === 0 ? 1 : 1 - ssRes / ssTot, points: n };
}

export function catalyticEfficiency(kcat: number, km: number) {
  requirePositive(kcat, 'kcat'); requirePositive(km, 'km');
  const efficiency = kcat / km;
  return { efficiency, diffusionLimited: efficiency > 1e8 };
}

export function ligationRatio({ vectorBp, insertBp, vectorNg, ratios = [1, 2, 3, 5], vectorConcNgUl = null, insertConcNgUl = null }: {
  vectorBp: number; insertBp: number; vectorNg: number; ratios?: ReadonlyArray<number>;
  vectorConcNgUl?: number | null; insertConcNgUl?: number | null;
}) {
  requirePositive(vectorBp, 'vectorBp'); requirePositive(insertBp, 'insertBp'); requirePositive(vectorNg, 'vectorNg');
  if (!Array.isArray(ratios) || ratios.length === 0) fail('bio.ligationRatiosRequired');
  for (const r of ratios) requireNonNegative(r, 'ratio');
  if (vectorConcNgUl !== null && vectorConcNgUl !== undefined) requireNonNegative(vectorConcNgUl, 'vectorConcNgUl');
  if (insertConcNgUl !== null && insertConcNgUl !== undefined) requireNonNegative(insertConcNgUl, 'insertConcNgUl');

  const daPerBp = NUCLEOTIDE_MASS.dsDNA;
  const vectorPmol = ((vectorNg * 1e-9) / (vectorBp * daPerBp)) * 1e12;
  const vectorUl = vectorConcNgUl !== null && vectorConcNgUl > 0 ? vectorNg / vectorConcNgUl : null;
  const rows = ratios.map((ratio) => {
    const insertNg = vectorNg * (insertBp / vectorBp) * ratio;
    const insertPmol = ((insertNg * 1e-9) / (insertBp * daPerBp)) * 1e12;
    return { ratio, insertNg, insertPmol, vectorUl, insertUl: insertConcNgUl !== null && insertConcNgUl > 0 ? insertNg / insertConcNgUl : null };
  });
  return { vectorBp, insertBp, vectorNg, vectorPmol, rows };
}

export function hemocytometer({ liveCount, deadCount = 0, squares = 4, dilutionFactor = 1, totalVolumeMl = null }: {
  liveCount: number; deadCount?: number; squares?: number; dilutionFactor?: number; totalVolumeMl?: number | null;
}) {
  requireNonNegative(liveCount, 'liveCount'); requireNonNegative(deadCount, 'deadCount');
  requirePositive(squares, 'squares'); requirePositive(dilutionFactor, 'dilutionFactor');
  if (totalVolumeMl !== null && totalVolumeMl !== undefined) requireNonNegative(totalVolumeMl, 'totalVolumeMl');
  const livePerMl = (liveCount / squares) * dilutionFactor * 1e4;
  const deadPerMl = (deadCount / squares) * dilutionFactor * 1e4;
  const totalCounted = liveCount + deadCount;
  return {
    livePerMl, deadPerMl, totalPerMl: livePerMl + deadPerMl,
    viabilityPct: totalCounted > 0 ? (liveCount / totalCounted) * 100 : 0,
    totalCounted, totalLiveCells: totalVolumeMl !== null && totalVolumeMl > 0 ? livePerMl * totalVolumeMl : null,
  };
}

export const CULTURE_PLATES = [6, 12, 24, 48, 96] as const;

export function chamberSquareTotals(squares: ReadonlyArray<{ live: number; dead: number }>) {
  if (squares.length !== 4 || squares.some(({ live, dead }) =>
    !Number.isSafeInteger(live) || !Number.isSafeInteger(dead) || live < 0 || dead < 0)) {
    fail('bench.squareCounts', {});
  }
  const liveCount = squares.reduce((total, square) => total + square.live, 0);
  const deadCount = squares.reduce((total, square) => total + square.dead, 0);
  if (!Number.isSafeInteger(liveCount + deadCount)) fail('bench.squareCounts', {});
  return { liveCount, deadCount, squares: 4 };
}

export function plateSeeding({ livePerMl, plate, wells, cellsPerWell, volumePerWellMl, excessPercent = 0 }: {
  livePerMl: number; plate: number; wells: number; cellsPerWell: number; volumePerWellMl: number; excessPercent?: number;
}) {
  requirePositive(livePerMl, 'livePerMl');
  requirePositive(cellsPerWell, 'cellsPerWell');
  requirePositive(volumePerWellMl, 'volumePerWellMl');
  requireNonNegative(excessPercent, 'excess');
  if (!CULTURE_PLATES.some((size) => size === plate) || !Number.isInteger(wells) || wells < 1 || wells > plate) {
    fail('bench.plateWells', {});
  }
  const suspensionPerWellMl = cellsPerWell / livePerMl;
  if (suspensionPerWellMl > volumePerWellMl) fail('bench.stockTooDilute', {});
  const factor = wells * (1 + excessPercent / 100);
  const suspensionMl = suspensionPerWellMl * factor;
  const totalMl = volumePerWellMl * factor;
  requireFinite(totalMl, 'totalMl');
  return { suspensionMl, totalMl, mediumMl: Math.max(0, totalMl - suspensionMl), suspensionPerWellMl };
}

/* ==========================================================================
   Oligo & Primer Nearest-Neighbor Tm (SantaLucia 1998 + Owczarzy 2004)
   ========================================================================== */

const COMPLEMENT: Readonly<Record<string, string>> = { A: 'T', T: 'A', G: 'C', C: 'G' };
const NN_PARAMS_1998: Readonly<Record<string, readonly [number, number]>> = {
  AA: [-7.9, -22.2], TT: [-7.9, -22.2], AT: [-7.2, -20.4], TA: [-7.2, -21.3],
  CA: [-8.5, -22.7], TG: [-8.5, -22.7], GT: [-8.4, -22.4], AC: [-8.4, -22.4],
  CT: [-7.8, -21.0], AG: [-7.8, -21.0], GA: [-8.2, -22.2], TC: [-8.2, -22.2],
  CG: [-10.6, -27.2], GC: [-9.8, -24.4], GG: [-8.0, -19.9], CC: [-8.0, -19.9],
};
const GAS_CONSTANT_CAL = 1.987;

function cleanDnaSequence(seq: unknown): string {
  const clean = String(seq ?? '').replace(/\s+/g, '').toUpperCase();
  if (!clean) fail('bio.oligoSequenceRequired');
  for (let i = 0; i < clean.length; i++) if (!Object.hasOwn(COMPLEMENT, clean[i]!)) fail('bio.oligoBadBase', { base: clean[i] });
  return clean;
}

export function reverseComplement(seq: string): string {
  const clean = cleanDnaSequence(seq);
  let out = '';
  for (let i = clean.length - 1; i >= 0; i--) out += COMPLEMENT[clean[i]!]!;
  return out;
}

export function oligoTm({ sequence, oligoConcNm = 250, naMm = 50 }: { sequence?: string; oligoConcNm?: number; naMm?: number } = {}) {
  const cleanSeq = cleanDnaSequence(sequence);
  if (cleanSeq.length < 2) fail('bio.oligoTooShort', { length: cleanSeq.length });
  requirePositive(oligoConcNm, 'oligoConcNm'); requirePositive(naMm, 'naMm');

  const length = cleanSeq.length;
  let nA = 0, nT = 0, nG = 0, nC = 0;
  for (let i = 0; i < length; i++) {
    const b = cleanSeq[i]!;
    if (b === 'A') nA++; else if (b === 'T') nT++; else if (b === 'G') nG++; else nC++;
  }
  const gcCount = nG + nC, fGc = gcCount / length, gcPct = fGc * 100;
  const revComp = reverseComplement(cleanSeq), isSelfComp = cleanSeq === revComp;
  const gcClamp3Prime = cleanSeq[length - 1] === 'G' || cleanSeq[length - 1] === 'C';
  const mw = nA * 313.21 + nT * 304.2 + nG * 329.21 + nC * 289.18 - FIVE_PRIME_OH_CORRECTION_DA;
  const epsilon260 = nA * 15400 + nT * 8700 + nG * 11500 + nC * 7400;

  let dH = 0, dS = 0;
  for (let i = 0; i < length - 1; i++) {
    const pair = NN_PARAMS_1998[cleanSeq.slice(i, i + 2)]!;
    dH += pair[0]; dS += pair[1];
  }
  for (const term of [cleanSeq[0]!, cleanSeq[length - 1]!]) {
    if (term === 'G' || term === 'C') { dH += 0.1; dS += -2.8; } else { dH += 2.3; dS += 4.1; }
  }
  if (isSelfComp) dS += -1.4;

  const ct = oligoConcNm * 1e-9, effConc = isSelfComp ? ct : ct / 4;
  const tm1MK = (dH * 1000) / (dS + GAS_CONSTANT_CAL * Math.log(effConc));
  const tm1MC = tm1MK - 273.15;
  const naM = naMm / 1000, lnNa = Math.log(naM);
  const tmC = 1 / (1 / tm1MK + (4.29 * fGc - 3.95) * 1e-5 * lnNa + 9.4e-6 * lnNa * lnNa) - 273.15;
  const dG37 = dH - (310.15 * dS) / 1000;
  const tmWallaceC = length < 14 ? 2 * (nA + nT) + 4 * (nG + nC) : 64.9 + (41 * (gcCount - 16.4)) / length;

  const worked = [
    { term: 'Sequence', value: `${length} nt, ${gcPct.toFixed(1)}% GC`, detail: `A=${nA}, T=${nT}, G=${nG}, C=${nC}; 3' GC clamp: ${gcClamp3Prime ? 'yes' : 'no'}; self-complementary: ${isSelfComp ? 'yes' : 'no'}` },
    { term: 'SantaLucia (1998) NN sums', value: `ΔH° = ${dH.toFixed(2)} kcal/mol, ΔS° = ${dS.toFixed(2)} cal/(mol·K)`, detail: `Includes ${length - 1} dinucleotide steps, terminal initiation${isSelfComp ? ', and −1.4 symmetry correction' : ''}` },
    { term: '1 M Na⁺ reference Tm', value: `${tm1MC.toFixed(2)} °C (${tm1MK.toFixed(2)} K)`, detail: `C_T = ${oligoConcNm} nM (${isSelfComp ? 'self-comp C_T' : 'non-self-comp C_T/4'})` },
    { term: 'Owczarzy (2004) salt correction', value: `${tmC.toFixed(2)} °C`, detail: `[Na⁺] = ${naMm} mM (${naM} M), f_GC = ${fGc.toFixed(3)}` },
    { term: 'ΔG°37 (1 M Na⁺)', value: `${dG37.toFixed(2)} kcal/mol`, detail: 'ΔH° − 310.15 K · ΔS°' },
    { term: 'Wallace rule & properties', value: `Tm(Wallace) = ${tmWallaceC.toFixed(1)} °C`, detail: `MW = ${mw.toFixed(2)} g/mol, ε260 = ${epsilon260} L/(mol·cm)` },
  ];

  return {
    sequence: cleanSeq, length, gcCount, gcPct, fGc, revComp, isSelfComp, gcClamp3Prime, mw, epsilon260,
    dH, dS, dG37, tm1MK, tm1MC, tmC, tmWallaceC, oligoConcNm, naMm, worked,
  };
}

export function primerPairTm({ forward, reverse, oligoConcNm = 250, naMm = 50 }: {
  forward?: string; reverse?: string | null; oligoConcNm?: number; naMm?: number;
} = {}) {
  const fwd = oligoTm({ sequence: forward, oligoConcNm, naMm });
  const hasRev = typeof reverse === 'string' ? reverse.trim().length > 0 : reverse !== null && reverse !== undefined;
  const rev = hasRev ? oligoTm({ sequence: reverse as string, oligoConcNm, naMm }) : null;
  const deltaTmC = rev ? Math.abs(fwd.tmC - rev.tmC) : 0;
  const mismatchWarning = deltaTmC > 5;
  const minTmC = rev ? Math.min(fwd.tmC, rev.tmC) : fwd.tmC;
  const taTaqC = minTmC - 3, taHighFidelityC = minTmC + 1;
  const worked = [
    { term: 'Forward primer Tm', value: `${fwd.tmC.toFixed(2)} °C`, detail: `${fwd.length} nt, ${fwd.gcPct.toFixed(1)}% GC` },
    ...(rev ? [
      { term: 'Reverse primer Tm', value: `${rev.tmC.toFixed(2)} °C`, detail: `${rev.length} nt, ${rev.gcPct.toFixed(1)}% GC` },
      { term: 'Primer ΔTm', value: `${deltaTmC.toFixed(2)} °C`, detail: mismatchWarning ? 'Warning: ΔTm > 5 °C' : 'Matched (ΔTm ≤ 5 °C)' },
    ] : []),
    { term: 'Taq annealing (min Tm − 3 °C)', value: `${taTaqC.toFixed(2)} °C` },
    { term: 'High-fidelity annealing (min Tm + 1 °C)', value: `${taHighFidelityC.toFixed(2)} °C`, detail: 'Typical Q5/Phusion starting guideline' },
  ];
  return { forward: fwd, reverse: rev, deltaTmC, mismatchWarning, taTaqC, taHighFidelityC, worked };
}

/* ==========================================================================
   Protein Parameters (ExPASy ProtParam / Pace 1995 / Bjellqvist / Kyte-Doolittle)
   ========================================================================== */

const AA_MASS_DA: Readonly<Record<string, number>> = {
  A: 71.0788, R: 156.1875, N: 114.1038, D: 115.0886, C: 103.1388, E: 129.1155, Q: 128.1307,
  G: 57.0519, H: 137.1411, I: 113.1594, L: 113.1594, K: 128.1741, M: 131.1926, F: 147.1766,
  P: 97.1167, S: 87.0782, T: 101.1051, W: 186.2132, Y: 163.1760, V: 99.1326,
};
const KYTE_DOOLITTLE: Readonly<Record<string, number>> = {
  A: 1.8, R: -4.5, N: -3.5, D: -3.5, C: 2.5, E: -3.5, Q: -3.5, G: -0.4, H: -3.2, I: 4.5,
  L: 3.8, K: -3.9, M: 1.9, F: 2.8, P: -1.6, S: -0.8, T: -0.7, W: -0.9, Y: -1.3, V: 4.2,
};
const N_TERM_PKA: Readonly<Record<string, number>> = { A: 7.59, M: 7.00, S: 6.93, T: 6.82, V: 7.44, P: 8.36, E: 7.70 };
const C_TERM_PKA: Readonly<Record<string, number>> = { D: 4.55, E: 4.75 };
const WATER_MASS_DA = 18.01528;

function proteinNetChargeAtPh(counts: Record<string, number>, nPka: number, cPka: number, ph: number): number {
  return 1 / (1 + 10 ** (ph - nPka)) - 1 / (1 + 10 ** (cPka - ph))
    + counts.H! / (1 + 10 ** (ph - 5.98)) + counts.K! / (1 + 10 ** (ph - 10.80)) + counts.R! / (1 + 10 ** (ph - 12.00))
    - counts.D! / (1 + 10 ** (4.05 - ph)) - counts.E! / (1 + 10 ** (4.45 - ph))
    - counts.C! / (1 + 10 ** (9.00 - ph)) - counts.Y! / (1 + 10 ** (10.00 - ph));
}

export function proteinParams({ sequence, a280, pathCm = 1, dilution = 1, reduced = false }: {
  sequence?: string; a280?: number | string | null; pathCm?: number; dilution?: number; reduced?: boolean;
} = {}) {
  const clean = String(sequence ?? '').split(/\r?\n/).filter((l) => !l.trimStart().startsWith('>')).join('').replace(/[\s\d-]+/g, '').toUpperCase();
  if (!clean) fail('statsNoData');

  const counts: Record<string, number> = {};
  for (const aa of Object.keys(AA_MASS_DA)) counts[aa] = 0;
  let residueMassSum = 0, hydropathySum = 0;
  const hydroScores = new Float64Array(clean.length);

  for (let i = 0; i < clean.length; i++) {
    const aa = clean[i]!;
    if (!Object.hasOwn(AA_MASS_DA, aa)) fail('unexpectedChar', { char: aa, formula: clean.length > 32 ? `${clean.slice(0, 32)}...` : clean });
    counts[aa] = counts[aa]! + 1;
    residueMassSum += AA_MASS_DA[aa]!;
    const kd = KYTE_DOOLITTLE[aa]!;
    hydropathySum += kd; hydroScores[i] = kd;
  }

  const length = clean.length, mwDa = residueMassSum + WATER_MASS_DA, mwKda = mwDa / 1000;
  const extReduced = counts.W! * 5500 + counts.Y! * 1490;
  const extOxidized = extReduced + Math.floor(counts.C! / 2) * 125;
  const firstAa = clean[0]!, lastAa = clean[length - 1]!;
  const nTermPka = Object.hasOwn(N_TERM_PKA, firstAa) ? N_TERM_PKA[firstAa]! : 7.50;
  const cTermPka = Object.hasOwn(C_TERM_PKA, lastAa) ? C_TERM_PKA[lastAa]! : 3.55;
  const netCharge74 = proteinNetChargeAtPh(counts, nTermPka, cTermPka, 7.4);

  let lo = 0, hi = 14;
  while (hi - lo > 1e-5) {
    const mid = 0.5 * (lo + hi);
    if (proteinNetChargeAtPh(counts, nTermPka, cTermPka, mid) > 0) lo = mid; else hi = mid;
  }
  const pI = 0.5 * (lo + hi);

  let window = Math.min(9, length);
  if (window % 2 === 0) window = Math.max(1, window - 1);
  const half = (window - 1) / 2;
  const hydropathyProfile: Array<{ pos: number; residue: string; score: number }> = [];
  for (let i = half; i <= length - 1 - half; i++) {
    let winSum = 0;
    for (let j = i - half; j <= i + half; j++) winSum += hydroScores[j]!;
    hydropathyProfile.push({ pos: i + 1, residue: clean[i]!, score: winSum / window });
  }

  const hasA280 = a280 !== null && a280 !== undefined && !(typeof a280 === 'string' && a280.trim() === '');
  const a280Num = hasA280 ? (typeof a280 === 'string' ? Number(a280) : a280) : null;
  let concMgMl: number | null = null, concUm: number | null = null, zeroExtinction = false;
  if (hasA280) {
    requireNonNegative(a280Num, 'a280'); requirePositive(pathCm, 'path'); requirePositive(dilution, 'dilution');
    const activeExt = reduced ? extReduced : extOxidized;
    if (activeExt > 0) {
      const concM = ((a280Num as number) * dilution) / (activeExt * pathCm);
      concUm = concM * 1e6; concMgMl = concM * mwDa;
    } else zeroExtinction = true;
  }

  return {
    sequence: clean, length, mwDa, mwKda, pI, netCharge74, extOxidized, extReduced,
    abs01Oxidized: extOxidized / mwDa, abs01Reduced: extReduced / mwDa, gravy: hydropathySum / length,
    hydropathyProfile,
    counts: { W: counts.W!, Y: counts.Y!, C: counts.C!, positive: counts.R! + counts.K!, negative: counts.D! + counts.E!, aromatic: counts.W! + counts.Y! + counts.F! },
    a280: hasA280 ? a280Num : null, concMgMl, concUm, zeroExtinction, reduced: Boolean(reduced),
  };
}

/* ==========================================================================
   qPCR Efficiency & Overflow-Safe Log2-Space Relative Quantification
   ========================================================================== */

export function qpcrEfficiency(slope: number) {
  requireFinite(slope, 'slope');
  if (slope >= 0) fail('functionDomain', { fn: 'qpcrEfficiency' });
  const efficiency = 10 ** (-1 / slope), efficiencyPct = (efficiency - 1) * 100;
  return { slope, efficiency, efficiencyPct, miqeOk: efficiencyPct >= 90 && efficiencyPct <= 110 };
}

function summarizeCt(input: number | ReadonlyArray<number>) {
  const arr = Array.isArray(input) ? input : [input];
  if (arr.length === 0) fail('statsNoData');
  let sum = 0;
  for (const v of arr) { requirePositive(v, 'value'); sum += v; }
  const n = arr.length, mean = sum / n;
  if (n === 1) return { mean, sd: 0, n };
  let ss = 0;
  for (const v of arr) ss += (v - mean) ** 2;
  return { mean, sd: Math.sqrt(ss / (n - 1)), n };
}

export function qpcrRelative({ targetEff = 2.0, refEff = 2.0, controlTargetCt, controlRefCt, samples = [] }: {
  targetEff?: number; refEff?: number; controlTargetCt: number | ReadonlyArray<number>;
  controlRefCt: number | ReadonlyArray<number>;
  samples?: ReadonlyArray<{ readonly name?: string; readonly targetCt: number | ReadonlyArray<number>; readonly refCt: number | ReadonlyArray<number> }>;
} = {} as { controlTargetCt: number; controlRefCt: number }) {
  requireFinite(targetEff, 'value'); requireFinite(refEff, 'value');
  if (targetEff <= 1 || refEff <= 1) fail('functionDomain', { fn: 'qpcrRelative' });
  if (!Array.isArray(samples) || samples.length === 0) fail('statsNoData');

  const controlTarget = summarizeCt(controlTargetCt), controlRef = summarizeCt(controlRefCt);
  const controlDeltaCt = controlTarget.mean - controlRef.mean;
  const log2E_t = Math.log2(targetEff), log2E_r = Math.log2(refEff);

  const results = samples.map((sample, idx) => {
    if (!sample || typeof sample !== 'object') fail('statsNoData');
    const st = summarizeCt(sample.targetCt), sr = summarizeCt(sample.refCt);
    const dCtTarget = controlTarget.mean - st.mean, dCtRef = controlRef.mean - sr.mean;
    const ddCt = (st.mean - sr.mean) - controlDeltaCt;
    const log2FoldChange = log2E_t * dCtTarget - log2E_r * dCtRef;
    return {
      name: sample.name ?? `Sample ${idx + 1}`, targetMean: st.mean, targetSd: st.sd,
      refMean: sr.mean, refSd: sr.sd, dCtTarget, dCtRef, ddCt,
      livakFoldChange: 2 ** -ddCt, pfafflFoldChange: 2 ** log2FoldChange, log2FoldChange,
    };
  });
  const targetEffPct = (targetEff - 1) * 100, refEffPct = (refEff - 1) * 100;
  return {
    targetEff, refEff, targetEffPct, refEffPct,
    targetMiqeOk: targetEffPct >= 90 && targetEffPct <= 110,
    refMiqeOk: refEffPct >= 90 && refEffPct <= 110,
    controlTarget, controlRef, controlDeltaCt, results,
  };
}

/* ==========================================================================
   Gibson Assembly / NEBuilder HiFi Multi-Fragment Assembly
   ========================================================================== */

const GIBSON_GUIDELINES = {
  nebuilder: { few: { pmolRange: [0.03, 0.2] as [number, number], incubationMin: 15, incubationTempC: 50 }, many: { pmolRange: [0.2, 0.5] as [number, number], incubationMin: 60, incubationTempC: 50 } },
  gibson: { few: { pmolRange: [0.02, 0.5] as [number, number], incubationMin: 15, incubationTempC: 50 }, many: { pmolRange: [0.2, 1.0] as [number, number], incubationMin: 60, incubationTempC: 50 } },
} as const;

export interface GibsonInsertInput {
  readonly name?: string; readonly lengthBp: number; readonly concNgUl: number;
  readonly ratio?: number | null; readonly overlapBp?: number | null;
}

function computeFragmentQuant(lengthBp: number, concNgUl: number, pmol: number, pipetteRack?: ReadonlyArray<string>): {
  lengthBp: number; concNgUl: number; pmol: number; massNg: number; volumeUl: number; pipette: PipetteTransferPlan | null;
} {
  const massNg = (pmol * lengthBp * NUCLEOTIDE_MASS.dsDNA) / 1000;
  const volumeUl = massNg / concNgUl;
  return { lengthBp, concNgUl, pmol, massNg, volumeUl, pipette: planPipetteTransfer(volumeUl, pipetteRack) };
}

export function gibsonAssembly({
  vectorLengthBp, vectorConcNgUl, vectorPmol = 0.05, inserts, totalVolumeUl = 20,
  kit = 'nebuilder', overlapBp = 0, circular = true, pipetteRack,
}: {
  vectorLengthBp: number; vectorConcNgUl: number; vectorPmol?: number;
  inserts: ReadonlyArray<GibsonInsertInput>; totalVolumeUl?: number;
  kit?: 'nebuilder' | 'gibson'; overlapBp?: number; circular?: boolean; pipetteRack?: ReadonlyArray<string>;
} = {} as { vectorLengthBp: number; vectorConcNgUl: number; inserts: ReadonlyArray<GibsonInsertInput> }) {
  requirePositive(vectorLengthBp, 'vectorLengthBp'); requirePositive(vectorConcNgUl, 'vectorConcNgUl');
  requirePositive(vectorPmol, 'vectorPmol'); requirePositive(totalVolumeUl, 'totalVolumeUl');
  requireNonNegative(overlapBp, 'overlapBp');
  if (kit !== 'nebuilder' && kit !== 'gibson') fail('gibsonInvalidKit', { kit });
  const insertCount = Array.isArray(inserts) ? inserts.length : 0;
  if (!Array.isArray(inserts) || insertCount < 1 || insertCount > 5) fail('gibsonInvalidInsertCount', { count: insertCount });

  const totalFragments = 1 + insertCount;
  const recommendedOverlapBp = totalFragments <= 3 ? 20 : 25;
  const vector = computeFragmentQuant(vectorLengthBp, vectorConcNgUl, vectorPmol, pipetteRack);

  let insertOverlapSum = 0;
  let overlapWarning = overlapBp > 0 && (overlapBp < 15 || overlapBp > 40);
  const insertRows = inserts.map((ins, idx) => {
    const { name, lengthBp, concNgUl, ratio, overlapBp: insOverlap } = ins ?? ({} as GibsonInsertInput);
    requirePositive(lengthBp, 'insertLengthBp'); requirePositive(concNgUl, 'insertConcNgUl');
    const effOverlap = insOverlap !== undefined && insOverlap !== null ? insOverlap : overlapBp;
    requireNonNegative(effOverlap, 'overlapBp');
    if (effOverlap > 0 && (effOverlap < 15 || effOverlap > 40)) overlapWarning = true;
    insertOverlapSum += effOverlap;

    const effectiveInsertBp = Math.max(1, lengthBp - effOverlap);
    const recommendedRatio = totalFragments <= 3 ? (effectiveInsertBp < 200 ? 5 : 2) : 1;
    const usedRatio = ratio === null || ratio === undefined ? recommendedRatio : (requirePositive(ratio, 'molarRatio'), ratio);
    return { name: name ?? `Insert ${idx + 1}`, usedRatio, recommendedRatio, overlapBp: effOverlap, ...computeFragmentQuant(lengthBp, concNgUl, vectorPmol * usedRatio, pipetteRack) };
  });

  const totalOverlapBp = insertOverlapSum + (circular ? overlapBp : 0);
  const assembledLengthBp = Math.max(1, vectorLengthBp + insertRows.reduce((s, r) => s + r.lengthBp, 0) - totalOverlapBp);
  const totalPmol = vector.pmol + insertRows.reduce((s, r) => s + r.pmol, 0);
  const masterMixUl = totalVolumeUl / 2;
  const dnaVolumeUl = vector.volumeUl + insertRows.reduce((s, r) => s + r.volumeUl, 0);
  const waterUl = totalVolumeUl - masterMixUl - dnaVolumeUl;
  const { pmolRange, incubationMin, incubationTempC } = GIBSON_GUIDELINES[kit][totalFragments <= 3 ? 'few' : 'many'];
  const pmolStatus: 'optimal' | 'low' | 'high' = totalPmol < pmolRange[0] - 1e-12 ? 'low' : totalPmol > pmolRange[1] + 1e-12 ? 'high' : 'optimal';

  return {
    kit, totalFragments, assembledLengthBp, overlapBp, recommendedOverlapBp, totalOverlapBp, overlapWarning,
    totalVolumeUl, masterMixUl, dnaVolumeUl, waterUl: Math.max(0, waterUl), rawWaterUl: waterUl,
    volumeOverflow: waterUl < -1e-9, lowVolumeWarning: [vector, ...insertRows].some((r) => r.volumeUl < 0.5),
    totalPmol, pmolRange, pmolStatus, incubationMin, incubationTempC, vector, inserts: insertRows,
    masterMixPipette: planPipetteTransfer(masterMixUl, pipetteRack),
    waterPipette: waterUl > 0 ? planPipetteTransfer(waterUl, pipetteRack) : null,
  };
}

/* ==========================================================================
   Everyday Bench Utilities (lab.mjs parity)
   ========================================================================== */

export function moleConvert({ formula, massG, moles, volumeMl, molarMassGmol }: {
  formula?: string | null; massG?: number | null; moles?: number | null; volumeMl?: number | null; molarMassGmol?: number | null;
}) {
  const hasMass = massG !== undefined && massG !== null, hasMoles = moles !== undefined && moles !== null;
  if (hasMass === hasMoles) fail('needsExactlyOne', { names: ['mass', 'moles'] });
  let M: number;
  if (molarMassGmol === undefined || molarMassGmol === null) {
    if (typeof formula !== 'string' || formula.trim().length === 0) fail('molarMassRequired', {});
    M = molarMass(formula);
  } else { requirePositive(molarMassGmol, 'molarMass'); M = molarMassGmol; }

  const outMassG = hasMass ? (requireNonNegative(massG, 'mass'), massG) : (requireNonNegative(moles, 'moles'), moles! * M);
  const outMoles = hasMass ? outMassG / M : moles!;
  const out: { molarMass: number; massG: number; moles: number; particles: number; molarity?: number } = {
    molarMass: M, massG: outMassG, moles: outMoles, particles: outMoles * AVOGADRO,
  };
  if (volumeMl !== undefined && volumeMl !== null) { requirePositive(volumeMl, 'volume'); out.molarity = outMoles / (volumeMl / 1000); }
  return out;
}

export function cfuPerMl({ colonies, dilutionFactor, platedVolumeMl }: { colonies: number; dilutionFactor: number; platedVolumeMl: number }) {
  requireNonNegative(colonies, 'colonies'); requirePositive(dilutionFactor, 'dilutionFactor'); requirePositive(platedVolumeMl, 'platedVolume');
  const countWarning = colonies < COUNTABLE_MIN ? { code: 'plateTooFew' as const, params: { colonies, min: COUNTABLE_MIN } }
    : colonies > COUNTABLE_MAX ? { code: 'plateTooMany' as const, params: { colonies, max: COUNTABLE_MAX } } : null;
  return { cfuPerMl: (colonies * dilutionFactor) / platedVolumeMl, countable: countWarning === null, countWarning };
}

export function nucleicAcid({ concNgPerUl, copiesPerUl, lengthBp, kind = 'dsDNA', volumeUl }: {
  concNgPerUl?: number | null; copiesPerUl?: number | null; lengthBp: number; kind?: keyof typeof NUCLEOTIDE_MASS; volumeUl?: number | null;
}) {
  if (!Object.hasOwn(NUCLEOTIDE_MASS, kind)) fail('unknownKind', { kind, allowed: Object.keys(NUCLEOTIDE_MASS) });
  const residueMass = NUCLEOTIDE_MASS[kind];
  requirePositive(lengthBp, 'length');
  const hasConc = concNgPerUl !== undefined && concNgPerUl !== null, hasCopies = copiesPerUl !== undefined && copiesPerUl !== null;
  if (hasConc === hasCopies) fail('needsExactlyOne', { names: ['concentration', 'copies'] });

  const M = lengthBp * residueMass;
  const pmolPerUl = hasConc ? (requireNonNegative(concNgPerUl, 'concentration'), (concNgPerUl * 1000) / M) : (requireNonNegative(copiesPerUl, 'copies'), copiesPerUl! / (1e-12 * AVOGADRO));
  const finalConc = hasConc ? concNgPerUl! : (pmolPerUl * M) / 1000;
  const out: { residueMass: number; molarMass: number; lengthBp: number; concNgPerUl: number; pmolPerUl: number; copiesPerUl: number; totalNg?: number; totalPmol?: number } = {
    residueMass, molarMass: M, lengthBp, concNgPerUl: finalConc, pmolPerUl, copiesPerUl: pmolPerUl * 1e-12 * AVOGADRO,
  };
  if (volumeUl !== undefined && volumeUl !== null) { requirePositive(volumeUl, 'volume'); out.totalNg = finalConc * volumeUl; out.totalPmol = pmolPerUl * volumeUl; }
  return out;
}

export function masterMix({ components, reactions, excessPercent = 0, reactionVolumeUl }: {
  components: ReadonlyArray<{ readonly name?: string; readonly perReaction: number }>; reactions: number;
  excessPercent?: number; reactionVolumeUl?: number;
}) {
  if (!Array.isArray(components) || components.length === 0) fail('componentsEmpty', {});
  requirePositive(reactions, 'reactions'); requireNonNegative(excessPercent, 'excess');
  const totalReactions = reactions * (1 + excessPercent / 100);
  const rows: Array<{ name: string; perReaction: number; total: number; isDiluent?: true }> = components.map((c) => {
    const perReaction = c?.perReaction;
    requireFinite(perReaction, 'perReaction');
    if (perReaction < 0) fail('mustNotBeNegative', { name: 'perReaction', value: perReaction });
    return { name: c?.name ?? '', perReaction, total: perReaction * totalReactions };
  });
  if (reactionVolumeUl !== undefined) {
    requirePositive(reactionVolumeUl, 'reactionVolumeUl');
    const filled = rows.reduce((sum, row) => sum + row.perReaction, 0);
    const remaining = reactionVolumeUl - filled;
    const epsilon = Number.EPSILON * Math.max(1, reactionVolumeUl, filled) * rows.length;
    if (remaining < -epsilon) fail('bench.mixOverfill', {});
    if (remaining > epsilon) rows.push({ name: '', perReaction: remaining, total: remaining * totalReactions, isDiluent: true });
  }
  const totalVolume = rows.reduce((sum, row) => sum + row.total, 0);
  requireFinite(totalVolume, 'totalVolume');
  return { reactions, excessPercent, totalReactions, rows, totalVolume };
}

export function inVivoFormulation({
  doseMgKg, weightG, doseVolumeUl, animalCount, overagePct = 10, dmsoPct = 10, peg300Pct = 40, tween80Pct = 5,
}: {
  doseMgKg: number; weightG: number; doseVolumeUl: number; animalCount: number;
  overagePct?: number; dmsoPct?: number; peg300Pct?: number; tween80Pct?: number;
}) {
  requirePositive(doseMgKg, 'doseMgKg'); requirePositive(weightG, 'weightG');
  requirePositive(doseVolumeUl, 'doseVolumeUl'); requirePositive(animalCount, 'animalCount');
  requireNonNegative(overagePct, 'overagePct'); requireNonNegative(dmsoPct, 'dmsoPct');
  requireNonNegative(peg300Pct, 'peg300Pct'); requireNonNegative(tween80Pct, 'tween80Pct');

  const cosolventSum = dmsoPct + peg300Pct + tween80Pct;
  if (cosolventSum > 100) fail('lab.cosolventExceeds100', { sum: cosolventSum });
  const salinePct = 100 - cosolventSum;
  const dosePerAnimalMg = doseMgKg * (weightG / 1000);
  const workingConcMgMl = dosePerAnimalMg / (doseVolumeUl / 1000);
  const totalVolumeMl = (doseVolumeUl * animalCount * (1 + overagePct / 100)) / 1000;
  const totalCompoundMg = workingConcMgMl * totalVolumeMl;
  const dmsoMl = (totalVolumeMl * dmsoPct) / 100, peg300Ml = (totalVolumeMl * peg300Pct) / 100;
  const tween80Ml = (totalVolumeMl * tween80Pct) / 100, salineMl = (totalVolumeMl * salinePct) / 100;
  const orderOfAddition = ([['dmso', dmsoMl], ['peg300', peg300Ml], ['tween80', tween80Ml], ['saline', salineMl]] as const)
    .filter(([, vol]) => vol > 0).map(([name]) => name);
  return {
    dosePerAnimalMg, workingConcMgMl, totalVolumeMl, totalCompoundMg, dmsoMl, peg300Ml, tween80Ml, salineMl,
    salinePct, dmsoStockConcMgMl: dmsoMl > 0 ? totalCompoundMg / dmsoMl : null, orderOfAddition,
    warnings: dmsoPct > 10 ? ['high_dmso'] : [],
  };
}

export const SDS_PAGE_RANGES = [
  { pct: 6, minKda: 50, maxKda: 200 }, { pct: 7.5, minKda: 36, maxKda: 95 },
  { pct: 8, minKda: 25, maxKda: 150 }, { pct: 10, minKda: 15, maxKda: 70 },
  { pct: 12, minKda: 12, maxKda: 43 }, { pct: 15, minKda: 4, maxKda: 45 },
] as const;

const SDS_REAGENT_ORDER = [
  ['water', 'waterMl'], ['acrylamide', 'acrylamideMl'], ['tris', 'trisMl'],
  ['sds', 'sdsMl'], ['aps', 'apsMl'], ['temed', 'temedMl'],
] as const;

function buildGelLayer(totalMl: number, pct: number, acrylamideStockPct: number, temedFraction: number, pipetteRack: ReadonlyArray<string> | undefined, pctKey: 'resolvingPct' | 'stackingPct') {
  const acrylamideMl = totalMl * (pct / acrylamideStockPct), trisMl = totalMl * 0.25, sdsMl = totalMl * 0.01, apsMl = totalMl * 0.01, temedMl = totalMl * temedFraction;
  const waterMl = totalMl - acrylamideMl - trisMl - sdsMl - apsMl - temedMl;
  if (waterMl < 0) fail('gelWaterNegative', { [pctKey]: pct, acrylamideStockPct });
  const volumes = { waterMl, acrylamideMl, trisMl, sdsMl, apsMl, temedMl };
  const reagents = SDS_REAGENT_ORDER.map(([key, prop]) => ({
    key, volumeMl: volumes[prop], volumeUl: volumes[prop] * 1000,
    addLast: key === 'aps' || key === 'temed', pipette: planPipetteTransfer(volumes[prop] * 1000, pipetteRack),
  }));
  return { totalMl, waterMl, acrylamideMl, trisMl, sdsMl, apsMl, temedMl, reagents };
}

function matchSeparationRange(resolvingPct: number) {
  const exact = SDS_PAGE_RANGES.find((e) => e.pct === resolvingPct);
  if (exact) return { ...exact };
  if (resolvingPct < SDS_PAGE_RANGES[0].pct) return { ...SDS_PAGE_RANGES[0] };
  const last = SDS_PAGE_RANGES[SDS_PAGE_RANGES.length - 1]!;
  if (resolvingPct > last.pct) return { ...last };
  for (let i = 0; i < SDS_PAGE_RANGES.length - 1; i++) {
    const low = SDS_PAGE_RANGES[i]!, high = SDS_PAGE_RANGES[i + 1]!;
    if (resolvingPct > low.pct && resolvingPct < high.pct) {
      const t = (resolvingPct - low.pct) / (high.pct - low.pct);
      return { pct: resolvingPct, minKda: Math.round(low.minKda + t * (high.minKda - low.minKda)), maxKda: Math.round(low.maxKda + t * (high.maxKda - low.maxKda)) };
    }
  }
  return { ...last };
}

export function sdsPageGel({
  resolvingPct = 10, resolvingVolumeMl = 10, stackingPct = 4, stackingVolumeMl = 4,
  gelCount = 1, acrylamideStockPct = 30, pipetteRack,
}: {
  resolvingPct?: number; resolvingVolumeMl?: number; stackingPct?: number; stackingVolumeMl?: number;
  gelCount?: number; acrylamideStockPct?: number; pipetteRack?: ReadonlyArray<string>;
} = {}) {
  requirePositive(resolvingPct, 'resolvingPct'); requirePositive(resolvingVolumeMl, 'resolvingVolumeMl');
  requirePositive(stackingPct, 'stackingPct'); requirePositive(stackingVolumeMl, 'stackingVolumeMl');
  requirePositive(gelCount, 'gelCount');
  if (gelCount < 1 || gelCount > 20) fail('gelCountOutOfRange', { gelCount });
  if (acrylamideStockPct !== 30 && acrylamideStockPct !== 40) fail('gelInvalidStockPct', { acrylamideStockPct });
  if (resolvingPct < 5 || resolvingPct > 20 || stackingPct < 3 || stackingPct > 6) fail('gelPctOutOfRange', { resolvingPct, stackingPct });

  const totalResolvingMl = resolvingVolumeMl * gelCount, totalStackingMl = stackingVolumeMl * gelCount;
  return {
    resolvingPct, stackingPct, resolvingVolumeMl, stackingVolumeMl, gelCount, acrylamideStockPct,
    totalResolvingMl, totalStackingMl,
    resolving: buildGelLayer(totalResolvingMl, resolvingPct, acrylamideStockPct, 0.0004, pipetteRack, 'resolvingPct'),
    stacking: buildGelLayer(totalStackingMl, stackingPct, acrylamideStockPct, 0.001, pipetteRack, 'stackingPct'),
    separationRange: matchSeparationRange(resolvingPct),
  };
}
