/**
 * Molecular biology bench calculations.
 *
 * The arithmetic a wet-lab biologist does several times a day, and that is
 * currently done on a phone calculator with a paper towel beside it. Every one
 * of these is a ratio, which is why they are worth automating: the numbers are
 * not hard, they are just easy to get wrong at 6pm with a pipette in one hand.
 *
 * Three things this module is careful about, because each is a real source of
 * silently wrong answers:
 *
 *   - **Units are carried, not assumed.** A260 is dimensionless, concentration
 *     is ng/µL, and the 50 in the DNA formula is a coefficient with units of
 *     µg/mL per A260 unit. Writing the units out is what stops a factor of 1000
 *     from appearing between the cuvette and the notebook.
 *   - **The extinction coefficients are the standard ones, with their caveats
 *     attached.** 50/40/33 µg/mL are for double-stranded DNA, RNA, and
 *     single-stranded DNA/oligos respectively. Using 50 on an oligo overstates
 *     the yield by 50%.
 *   - **Ratios are reported with the caveat that makes them meaningful.** A
 *     260/280 of 1.8 means pure DNA only because the two absorbances are read
 *     in the same buffer; a ratio from a different blank is a different number.
 *
 * Pure functions, no I/O, no i18n — errors are codes (see errors.mjs).
 */
import { fail, requirePositive, requireNonNegative, requireFinite } from './errors.mjs';
import { planPipetteTransfer } from './pipette.mjs';

/**
 * A260 extinction coefficients, in µg/mL per absorbance unit at 260 nm.
 *
 * These are the values every molecular biology manual tabulates. They are
 * *not* interchangeable: the coefficient depends on the average base
 * composition and on strandedness, and the standard figures are for an
 * "average" sequence. An oligo rich in G+C absorbs less per µg than one rich
 * in A+T, so a yield computed from A260 is an estimate, not a measurement —
 * which is why a spectrophotometric yield is always followed by a gel.
 */
export const EXTINCTION = {
  dsDNA: 50,
  ssDNA: 33,
  rna: 40,
  oligo: 33,
};

/** How much light a 1 cm path absorbs; the standard cuvette. */
const DEFAULT_PATH_CM = 1;

/**
 * Concentration from absorbance, by Beer–Lambert.
 *
 * @param {number} a260   Absorbance at 260 nm
 * @param {string} type   Key of EXTINCTION
 * @param {number} pathCm Cuvette path length in cm
 * @param {number} dilution  Fold-dilution of the measured sample (1 = neat)
 * @returns {{ concNgPerUl: number, concUgPerMl: number, coefficient: number }}
 */
export function nucleicAcidConc(a260, type = 'dsDNA', pathCm = DEFAULT_PATH_CM, dilution = 1) {
  const k = EXTINCTION[type];
  if (k === undefined) fail('bio.unknownNucleicType', { type });
  requireNonNegative(a260, 'a260');
  requirePositive(pathCm, 'path');
  requirePositive(dilution, 'dilution');

  // µg/mL = A260 × coefficient ÷ path, then the dilution the sample was read at.
  const ugPerMl = (a260 * k * dilution) / pathCm;
  return {
    // 1 µg/mL is 1 ng/µL — the same number in both units, which is why both are
    // returned rather than making every caller remember the identity.
    concNgPerUl: ugPerMl,
    concUgPerMl: ugPerMl,
    coefficient: k,
  };
}

/**
 * The 260/280 and 260/230 ratios, with a verdict.
 *
 * The ratios are how contamination is detected: protein absorbs at 280, and
 * guanidine, phenol and carbohydrates absorb at 230. A pure preparation has
 * 260/280 ≈ 1.8 for DNA and ≈ 2.0 for RNA, and 260/230 ≈ 2.0–2.2 for both.
 *
 * The verdict is deliberately coarse — "clean", "protein", "reagent" — because
 * a ratio cannot distinguish a little phenol from a lot, and a number presented
 * as a diagnosis is worse than a number presented as a number.
 *
 * @returns {{ ratio260280: number|null, ratio260230: number|null, verdict: string }}
 */
export function purityRatios(a260, a280, a230) {
  requireFinite(a260, 'a260');
  if (a280 !== null && a280 !== undefined) requireFinite(a280, 'a280');
  if (a230 !== null && a230 !== undefined) requireFinite(a230, 'a230');

  // A zero denominator is the normal case for a blank or a failed prep, not an
  // error — the ratio is simply undefined, and null says that where Infinity
  // would be a lie a table would print.
  const ratio260280 = a280 > 0 ? a260 / a280 : null;
  const ratio260230 = a230 > 0 ? a260 / a230 : null;

  let verdict = 'unknown';
  if (ratio260280 !== null) {
    if (ratio260280 < 1.6) verdict = 'protein';
    else if (ratio260280 > 2.2) verdict = 'rnaOrLow';
    else if (ratio260230 !== null && ratio260230 < 1.5) verdict = 'reagent';
    else verdict = 'clean';
  }
  return { ratio260280, ratio260230, verdict };
}

/**
 * Dilution to reach a target concentration.
 *
 * The C1V1 = C2V2 every bench does by hand. Returned as volumes rather than as
 * a fold factor, because the fold is not what gets pipetted.
 *
 * @returns {{ sampleUl: number, diluentUl: number, totalUl: number, fold: number }}
 */
export function dilutionToTarget(c1, v1, c2) {
  requirePositive(c1, 'c1');
  requirePositive(v1, 'v1');
  requirePositive(c2, 'c2');
  if (c2 > c1) fail('bio.dilutionIncreases');

  const sampleUl = (c2 * v1) / c1;
  return {
    sampleUl,
    diluentUl: v1 - sampleUl,
    totalUl: v1,
    fold: c1 / c2,
  };
}

/**
 * Molar concentration of an oligo from its absorbance.
 *
 * This is the one place the mass-based coefficients do not apply. An oligo's
 * absorbance depends on its *sequence* — each base has its own extinction
 * coefficient, and the stacked bases in a single strand absorb less than the
 * sum of the free nucleotides (the hypochromic effect). So the calculation is
 * sequence-based, and a bare A260 with no sequence cannot give a molarity at
 * all. The nearest-neighbour method used here is the standard approximation;
 * the exact nearest-neighbour model needs dinucleotide coefficients, which is
 * more data than this app carries.
 *
 * @param {number} a260
 * @param {string} sequence  The oligo, 5'→3'
 * @returns {{ nmolPerUl: number, ugPerMl: number, molarMass: number, gc: number }}
 */
export function oligoConc(a260, sequence) {
  requireNonNegative(a260, 'a260');
  const seq = String(sequence ?? '').toUpperCase().replace(/[^ACGTU]/g, '');
  if (!seq) fail('bio.oligoSequenceRequired');

  // Average molar masses of a nucleotide residue in an oligo, g/mol. The
  // residue is one water lighter than the free nucleotide, which is why these
  // are not simply the nucleotide masses.
  const RESIDUE = { A: 313.21, C: 289.18, G: 329.21, T: 304.20, U: 290.17 };
  let mass = 0;
  for (const b of seq) {
    if (!(b in RESIDUE)) fail('bio.oligoBadBase', { base: b });
    mass += RESIDUE[b];
  }

  // The extinction coefficients of the free nucleotides at 260 nm, L/(mol·cm).
  const EPS = { A: 15400, C: 7400, G: 11500, T: 8700, U: 9900 };
  let sum = 0;
  for (const b of seq) sum += EPS[b];
  // Hypochromicity: the observed absorbance of a single strand is lower than
  // the sum of its bases. 0.9 is the standard correction for an oligo.
  const epsilon = sum * 0.9;

  // A260 = ε · c · path, with c in mol/L and a 1 cm path.
  const molar = a260 / epsilon;          // mol/L
  const gPerL = molar * mass;            // g/L

  const gc = [...seq].filter((b) => b === 'G' || b === 'C').length / seq.length;
  return {
    /*
     * nmol/µL is the unit an oligo is ordered and resuspended in.
     *
     * 1 mol/L = 10⁹ nmol / 10⁶ µL = 10³ nmol/µL. (Equivalently, 1 nmol/µL is
     * 1 mmol/L, which is the identity usually quoted.)
     */
    nmolPerUl: molar * 1e3,
    // 1 g/L = 10⁶ µg / 10³ mL = 10³ µg/mL.
    ugPerMl: gPerL * 1e3,
    molarMass: mass,
    gc,
  };
}

/**
 * Cell culture: seeding density and the volume to take from a stock.
 *
 * @returns {{ volumeUl: number, cellsNeeded: number, dilution: number }}
 */
export function seedingVolume(stockConc, targetConc, targetVolumeMl) {
  requirePositive(stockConc, 'stock');
  requirePositive(targetConc, 'target');
  requirePositive(targetVolumeMl, 'volume');
  if (targetConc > stockConc) fail('bio.seedTooConcentrated');

  const volumeMl = (targetConc * targetVolumeMl) / stockConc;
  return {
    volumeUl: volumeMl * 1000,
    cellsNeeded: targetConc * targetVolumeMl,
    dilution: stockConc / targetConc,
  };
}

/**
 * Population doubling time, and the doublings a culture has undergone.
 *
 * The doubling time is the number a culture's growth curve is reported by, and
 * it is only meaningful between the same two timepoints for a culture in
 * exponential phase — a lagging or confluent culture gives a number that is
 * arithmetic rather than biology.
 *
 * @returns {{ doublings: number, doublingTimeH: number, ratePerH: number }}
 */
export function doublingTime(cells0, cells1, hours) {
  requirePositive(cells0, 'cells0');
  requirePositive(cells1, 'cells1');
  requirePositive(hours, 'hours');
  if (cells1 < cells0) fail('bio.cultureDeclined');

  const doublings = Math.log2(cells1 / cells0);
  return {
    doublings,
    doublingTimeH: hours / doublings,
    ratePerH: doublings / hours,
  };
}

/**
 * Centrifuge: convert between RPM and relative centrifugal force.
 *
 * The relation depends on the rotor radius, which is why RPM alone is not a
 * reproducible protocol — 10 000 rpm in a microfuge and in a swinging-bucket
 * rotor are different forces, and papers report RCF for exactly this reason.
 *
 * @param {'rpm'|'rcf'} from
 * @returns {{ rpm: number|null, rcf: number|null }}
 */
export function centrifuge(value, radiusCm, from = 'rpm') {
  requirePositive(radiusCm, 'radius');
  requirePositive(value, 'value');

  if (from === 'rpm') {
    // RCF = 1.118 × 10⁻⁵ × r × (rpm)², with r in cm.
    return { rpm: value, rcf: 1.118e-5 * radiusCm * value * value };
  }
  if (from === 'rcf') {
    return { rpm: Math.sqrt(value / (1.118e-5 * radiusCm)), rcf: value };
  }
  return fail('bio.unknownCentrifugeMode', { from });
}

/**
 * The k-factor: a radius-independent way to specify a centrifugation.
 *
 * RCF and RPM both need the rotor. The k factor does not — it is a property of
 * the rotor alone, and the time to pellet a particle is `k / RCF`. Two rotors
 * with the same k pellet the same particle in the same time at the same RCF,
 * which is what makes a protocol transferable between machines.
 *
 * @returns {{ k: number, timeMin: number }}
 */
export function kFactor(radiusCm, rpm, rcf, targetRcf) {
  requirePositive(radiusCm, 'radius');
  // k = 2.53 × 10⁵ / r_max, with r in cm — the clearing constant at the rotor's
  // maximum radius, which is the conservative end.
  const k = 2.53e5 / radiusCm;
  if (!targetRcf) return { k, timeMin: null };
  requirePositive(targetRcf, 'targetRcf');
  return { k, timeMin: k / targetRcf };
}

/**
 * Enzyme kinetics: Michaelis–Menten and the linear transforms.
 *
 * The two linear forms are both returned because they disagree in the presence
 * of error, and which one is trustworthy depends on the data: the
 * Lineweaver–Burk plot compresses the high-substrate points into the corner,
 * so it weights the least reliable measurements most heavily. The Hanes–Woolf
 * plot spreads them out. Reporting both is how that is made visible instead of
 * being hidden behind one line.
 *
 * @param {Array<{s: number, v: number}>} points  Substrate and rate
 * @returns {{ vmax: number, km: number, r2: number, points: number }}
 */
export function michaelisMenten(points) {
  if (!Array.isArray(points) || points.length < 2) fail('bio.kineticsTooFewPoints');
  const clean = points
    .filter((p) => Number.isFinite(p?.s) && Number.isFinite(p?.v))
    .filter((p) => p.s > 0 && p.v > 0);
  if (clean.length < 2) fail('bio.kineticsTooFewPoints');

  /*
   * Fit the Hanes–Woolf form: s/v = (1/Vmax)·s + Km/Vmax.
   *
   * A straight line in s and s/v, so an ordinary least-squares fit gives Vmax
   * and Km directly. Chosen over Lineweaver–Burk because that form divides by v,
   * so a small rate — the noisiest measurement — gets the largest weight.
   */
  const n = clean.length;
  const xs = clean.map((p) => p.s);
  const ys = clean.map((p) => p.s / p.v);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) fail('bio.kineticsIdenticalSubstrate');
  const slope = num / den;
  const intercept = my - slope * mx;
  if (slope <= 0) fail('bio.kineticsNoFit');

  const vmax = 1 / slope;
  const km = intercept * vmax;

  // Coefficient of determination on the fitted line, so a fit that does not
  // describe the data is visible rather than merely plotted.
  const ssTot = ys.reduce((a, y) => a + (y - my) ** 2, 0);
  const ssRes = ys.reduce((a, y, i) => a + (y - (slope * xs[i] + intercept)) ** 2, 0);
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;

  return { vmax, km, r2, points: n };
}

/**
 * The catalytic efficiency, and whether the enzyme is diffusion-limited.
 *
 * kcat/Km has a hard ceiling — the rate at which two molecules can find each
 * other in water, about 10⁹ M⁻¹s⁻¹. An enzyme near it is "perfect", which is a
 * real and useful statement, and one that a bare kcat cannot make.
 */
export function catalyticEfficiency(kcat, km) {
  requirePositive(kcat, 'kcat');
  requirePositive(km, 'km');
  const efficiency = kcat / km;
  return {
    efficiency,
    // 10⁹ M⁻¹s⁻¹ is the usual upper bound for a diffusion-limited enzyme.
    diffusionLimited: efficiency > 1e8,
  };
}

/**
 * Vector-to-insert molar ligation ratio calculator (NEB / Promega BioMath).
 *
 * Uses the standard dsDNA average residue mass of 650 Da/bp so pmol converts
 * directly from mass and length: `pmol = (ng × 10⁻⁹) / (bp × 650) × 10¹²`.
 *
 * @param {object} params
 * @param {number} params.vectorBp
 * @param {number} params.insertBp
 * @param {number} params.vectorNg
 * @param {number[]} [params.ratios=[1, 2, 3, 5]]
 * @param {number|null} [params.vectorConcNgUl=null]
 * @param {number|null} [params.insertConcNgUl=null]
 * @returns {{ vectorBp: number, insertBp: number, vectorNg: number, vectorPmol: number, rows: Array<{ ratio: number, insertNg: number, insertPmol: number, vectorUl: number|null, insertUl: number|null }> }}
 */
export function ligationRatio({
  vectorBp,
  insertBp,
  vectorNg,
  ratios = [1, 2, 3, 5],
  vectorConcNgUl = null,
  insertConcNgUl = null,
}) {
  requirePositive(vectorBp, 'vectorBp');
  requirePositive(insertBp, 'insertBp');
  requirePositive(vectorNg, 'vectorNg');
  if (!Array.isArray(ratios) || ratios.length === 0) {
    fail('bio.ligationRatiosRequired');
  }
  for (const r of ratios) requireNonNegative(r, 'ratio');
  if (vectorConcNgUl !== null && vectorConcNgUl !== undefined) {
    requireNonNegative(vectorConcNgUl, 'vectorConcNgUl');
  }
  if (insertConcNgUl !== null && insertConcNgUl !== undefined) {
    requireNonNegative(insertConcNgUl, 'insertConcNgUl');
  }

  const vectorPmol = ((vectorNg * 1e-9) / (vectorBp * 650)) * 1e12;
  const vectorUl = vectorConcNgUl > 0 ? vectorNg / vectorConcNgUl : null;

  const rows = ratios.map((ratio) => {
    const insertNg = vectorNg * (insertBp / vectorBp) * ratio;
    const insertPmol = ((insertNg * 1e-9) / (insertBp * 650)) * 1e12;
    const insertUl = insertConcNgUl > 0 ? insertNg / insertConcNgUl : null;
    return { ratio, insertNg, insertPmol, vectorUl, insertUl };
  });

  return { vectorBp, insertBp, vectorNg, vectorPmol, rows };
}

/**
 * Cell concentration and viability from a standard Neubauer hemocytometer.
 *
 * One large corner square (1 mm × 1 mm × 0.1 mm) holds 0.1 µL = 10⁻⁴ mL.
 *
 * @param {object} params
 * @param {number} params.liveCount
 * @param {number} [params.deadCount=0]
 * @param {number} [params.squares=4]
 * @param {number} [params.dilutionFactor=1]
 * @param {number|null} [params.totalVolumeMl=null]
 * @returns {{ livePerMl: number, deadPerMl: number, totalPerMl: number, viabilityPct: number, totalCounted: number, totalLiveCells: number|null }}
 */
export function hemocytometer({
  liveCount,
  deadCount = 0,
  squares = 4,
  dilutionFactor = 1,
  totalVolumeMl = null,
}) {
  requireNonNegative(liveCount, 'liveCount');
  requireNonNegative(deadCount, 'deadCount');
  requirePositive(squares, 'squares');
  requirePositive(dilutionFactor, 'dilutionFactor');
  if (totalVolumeMl !== null && totalVolumeMl !== undefined) {
    requireNonNegative(totalVolumeMl, 'totalVolumeMl');
  }

  const livePerMl = (liveCount / squares) * dilutionFactor * 1e4;
  const deadPerMl = (deadCount / squares) * dilutionFactor * 1e4;
  const totalPerMl = livePerMl + deadPerMl;
  const totalCounted = liveCount + deadCount;
  const viabilityPct = totalCounted > 0 ? (liveCount / totalCounted) * 100 : 0;
  const totalLiveCells = totalVolumeMl > 0 ? livePerMl * totalVolumeMl : null;

  return {
    livePerMl,
    deadPerMl,
    totalPerMl,
    viabilityPct,
    totalCounted,
    totalLiveCells,
  };
}

// ---------------------------------------------------------------------------
// Oligo & Primer Nearest-Neighbor Tm (SantaLucia 1998 + Owczarzy 2004)
// ---------------------------------------------------------------------------

const COMPLEMENT = { A: 'T', T: 'A', G: 'C', C: 'G' };

/**
 * SantaLucia (1998, PNAS 95:1460) unified nearest-neighbor thermodynamic table.
 * Values are [dH (kcal/mol), dS (cal/(mol*K))] in 5'->3' order.
 */
const NN_PARAMS_1998 = {
  AA: [-7.9, -22.2],
  TT: [-7.9, -22.2],
  AT: [-7.2, -20.4],
  TA: [-7.2, -21.3],
  CA: [-8.5, -22.7],
  TG: [-8.5, -22.7],
  GT: [-8.4, -22.4],
  AC: [-8.4, -22.4],
  CT: [-7.8, -21.0],
  AG: [-7.8, -21.0],
  GA: [-8.2, -22.2],
  TC: [-8.2, -22.2],
  CG: [-10.6, -27.2],
  GC: [-9.8, -24.4],
  GG: [-8.0, -19.9],
  CC: [-8.0, -19.9],
};

const GAS_CONSTANT_CAL = 1.987;

function cleanDnaSequence(seq) {
  const clean = String(seq ?? '').replace(/\s+/g, '').toUpperCase();
  if (!clean) fail('bio.oligoSequenceRequired');
  for (const base of clean) {
    if (!(base in COMPLEMENT)) fail('bio.oligoBadBase', { base });
  }
  return clean;
}

/**
 * Compute the 5'->3' reverse complement of a DNA sequence.
 *
 * Strips whitespace, uppercases input, and accepts only A, T, G, C.
 *
 * @param {string} seq
 * @returns {string}
 */
export function reverseComplement(seq) {
  const clean = cleanDnaSequence(seq);
  let out = '';
  for (let i = clean.length - 1; i >= 0; i--) {
    out += COMPLEMENT[clean[i]];
  }
  return out;
}

/**
 * Nearest-neighbor oligo melting temperature (SantaLucia 1998) with
 * monovalent salt correction (Owczarzy et al. 2004, Eq. 22).
 *
 * @param {object} params
 * @param {string} params.sequence
 * @param {number} [params.oligoConcNm=250]
 * @param {number} [params.naMm=50]
 */
export function oligoTm({ sequence, oligoConcNm = 250, naMm = 50 } = {}) {
  const cleanSeq = cleanDnaSequence(sequence);
  if (cleanSeq.length < 2) {
    fail('bio.oligoTooShort', { length: cleanSeq.length });
  }
  requirePositive(oligoConcNm, 'oligoConcNm');
  requirePositive(naMm, 'naMm');

  const length = cleanSeq.length;
  let nA = 0;
  let nT = 0;
  let nG = 0;
  let nC = 0;
  for (const base of cleanSeq) {
    if (base === 'A') nA++;
    else if (base === 'T') nT++;
    else if (base === 'G') nG++;
    else nC++;
  }

  const gcCount = nG + nC;
  const fGc = gcCount / length;
  const gcPct = fGc * 100;
  const revComp = reverseComplement(cleanSeq);
  const isSelfComp = cleanSeq === revComp;
  const gcClamp3Prime = cleanSeq[length - 1] === 'G' || cleanSeq[length - 1] === 'C';

  // Standard IDT unphosphorylated 5'-OH anhydrous ssDNA molecular weight (g/mol).
  const mw = nA * 313.21 + nT * 304.2 + nG * 329.21 + nC * 289.18 - 61.96;
  // Uncorrected base-sum molar extinction coefficient at 260 nm, L/(mol*cm).
  const epsilon260 = nA * 15400 + nT * 8700 + nG * 11500 + nC * 7400;

  let dH = 0;
  let dS = 0;
  for (let i = 0; i < length - 1; i++) {
    const [stepH, stepS] = NN_PARAMS_1998[cleanSeq.slice(i, i + 2)];
    dH += stepH;
    dS += stepS;
  }

  for (const terminal of [cleanSeq[0], cleanSeq[length - 1]]) {
    if (terminal === 'G' || terminal === 'C') {
      dH += 0.1;
      dS += -2.8;
    } else {
      dH += 2.3;
      dS += 4.1;
    }
  }

  if (isSelfComp) {
    dS += -1.4;
  }

  const ct = oligoConcNm * 1e-9;
  const effConc = isSelfComp ? ct : ct / 4;
  const tm1MK = (dH * 1000) / (dS + GAS_CONSTANT_CAL * Math.log(effConc));
  const tm1MC = tm1MK - 273.15;

  const naM = naMm / 1000;
  const lnNa = Math.log(naM);
  const invTmK =
    1 / tm1MK +
    (4.29 * fGc - 3.95) * 1e-5 * lnNa +
    9.40e-6 * lnNa * lnNa;
  const tmC = 1 / invTmK - 273.15;

  const dG37 = dH - (310.15 * dS) / 1000;
  const tmWallaceC =
    length < 14
      ? 2 * (nA + nT) + 4 * (nG + nC)
      : 64.9 + (41 * (gcCount - 16.4)) / length;

  const worked = [
    {
      term: 'Sequence',
      value: `${length} nt, ${gcPct.toFixed(1)}% GC`,
      detail: `A=${nA}, T=${nT}, G=${nG}, C=${nC}; 3' GC clamp: ${gcClamp3Prime ? 'yes' : 'no'}; self-complementary: ${isSelfComp ? 'yes' : 'no'}`,
    },
    {
      term: 'SantaLucia (1998) NN sums',
      value: `ΔH° = ${dH.toFixed(2)} kcal/mol, ΔS° = ${dS.toFixed(2)} cal/(mol·K)`,
      detail: `Includes ${length - 1} dinucleotide steps, terminal initiation${isSelfComp ? ', and −1.4 symmetry correction' : ''}`,
    },
    {
      term: '1 M Na⁺ reference Tm',
      value: `${tm1MC.toFixed(2)} °C (${tm1MK.toFixed(2)} K)`,
      detail: `C_T = ${oligoConcNm} nM (${isSelfComp ? 'self-comp C_T' : 'non-self-comp C_T/4'})`,
    },
    {
      term: 'Owczarzy (2004) salt correction',
      value: `${tmC.toFixed(2)} °C`,
      detail: `[Na⁺] = ${naMm} mM (${naM} M), f_GC = ${fGc.toFixed(3)}`,
    },
    {
      term: 'ΔG°37 (1 M Na⁺)',
      value: `${dG37.toFixed(2)} kcal/mol`,
      detail: 'ΔH° − 310.15 K · ΔS°',
    },
    {
      term: 'Wallace rule & properties',
      value: `Tm(Wallace) = ${tmWallaceC.toFixed(1)} °C`,
      detail: `MW = ${mw.toFixed(2)} g/mol, ε260 = ${epsilon260} L/(mol·cm)`,
    },
  ];

  return {
    sequence: cleanSeq,
    length,
    gcCount,
    gcPct,
    fGc,
    revComp,
    isSelfComp,
    gcClamp3Prime,
    mw,
    epsilon260,
    dH,
    dS,
    dG37,
    tm1MK,
    tm1MC,
    tmC,
    tmWallaceC,
    oligoConcNm,
    naMm,
    worked,
  };
}

/**
 * Evaluate a PCR primer pair for Tm balance and recommended annealing temperatures.
 *
 * @param {object} params
 * @param {string} params.forward
 * @param {string} [params.reverse]
 * @param {number} [params.oligoConcNm=250]
 * @param {number} [params.naMm=50]
 */
export function primerPairTm({ forward, reverse, oligoConcNm = 250, naMm = 50 } = {}) {
  const fwd = oligoTm({ sequence: forward, oligoConcNm, naMm });
  const hasReverse =
    typeof reverse === 'string'
      ? reverse.trim().length > 0
      : reverse !== null && reverse !== undefined;
  const rev = hasReverse
    ? oligoTm({ sequence: reverse, oligoConcNm, naMm })
    : null;

  const deltaTmC = rev ? Math.abs(fwd.tmC - rev.tmC) : 0;
  const mismatchWarning = deltaTmC > 5;
  const minTmC = rev ? Math.min(fwd.tmC, rev.tmC) : fwd.tmC;
  const taTaqC = minTmC - 3;
  const taHighFidelityC = minTmC + 1;

  const worked = [
    {
      term: 'Forward primer Tm',
      value: `${fwd.tmC.toFixed(2)} °C`,
      detail: `${fwd.length} nt, ${fwd.gcPct.toFixed(1)}% GC`,
    },
    ...(rev
      ? [
          {
            term: 'Reverse primer Tm',
            value: `${rev.tmC.toFixed(2)} °C`,
            detail: `${rev.length} nt, ${rev.gcPct.toFixed(1)}% GC`,
          },
          {
            term: 'Primer ΔTm',
            value: `${deltaTmC.toFixed(2)} °C`,
            detail: mismatchWarning ? 'Warning: ΔTm > 5 °C' : 'Matched (ΔTm ≤ 5 °C)',
          },
        ]
      : []),
    {
      term: 'Taq annealing (min Tm − 3 °C)',
      value: `${taTaqC.toFixed(2)} °C`,
    },
    {
      term: 'High-fidelity annealing (min Tm + 1 °C)',
      value: `${taHighFidelityC.toFixed(2)} °C`,
      detail: 'Typical Q5/Phusion starting guideline',
    },
  ];

  return {
    forward: fwd,
    reverse: rev,
    deltaTmC,
    mismatchWarning,
    taTaqC,
    taHighFidelityC,
    worked,
  };
}

// ---------------------------------------------------------------------------
// Protein Parameters (ExPASy ProtParam / Pace 1995 / Bjellqvist 1993-1994 / Kyte-Doolittle 1982)
// ---------------------------------------------------------------------------

/** ExPASy ProtParam / IUPAC average anhydrous residue masses in Da. */
const AA_MASS_DA = {
  A: 71.0788,
  R: 156.1875,
  N: 114.1038,
  D: 115.0886,
  C: 103.1388,
  E: 129.1155,
  Q: 128.1307,
  G: 57.0519,
  H: 137.1411,
  I: 113.1594,
  L: 113.1594,
  K: 128.1741,
  M: 131.1926,
  F: 147.1766,
  P: 97.1167,
  S: 87.0782,
  T: 101.1051,
  W: 186.2132,
  Y: 163.1760,
  V: 99.1326,
};

const WATER_MASS_DA = 18.01528;

/** Kyte & Doolittle (1982) hydropathy index. */
const KYTE_DOOLITTLE = {
  A: 1.8,
  R: -4.5,
  N: -3.5,
  D: -3.5,
  C: 2.5,
  E: -3.5,
  Q: -3.5,
  G: -0.4,
  H: -3.2,
  I: 4.5,
  L: 3.8,
  K: -3.9,
  M: 1.9,
  F: 2.8,
  P: -1.6,
  S: -0.8,
  T: -0.7,
  W: -0.9,
  Y: -1.3,
  V: 4.2,
};

/** Bjellqvist et al. (1993, 1994) N-terminus pKa overrides. */
const N_TERM_PKA = {
  A: 7.59,
  M: 7.00,
  S: 6.93,
  T: 6.82,
  V: 7.44,
  P: 8.36,
  E: 7.70,
};

/** Bjellqvist et al. (1993, 1994) C-terminus pKa overrides. */
const C_TERM_PKA = {
  D: 4.55,
  E: 4.75,
};

function proteinNetChargeAtPh(counts, nTermPka, cTermPka, ph) {
  let charge = 1 / (1 + 10 ** (ph - nTermPka)) - 1 / (1 + 10 ** (cTermPka - ph));
  charge += counts.H / (1 + 10 ** (ph - 5.98));
  charge += counts.K / (1 + 10 ** (ph - 10.80));
  charge += counts.R / (1 + 10 ** (ph - 12.00));
  charge -= counts.D / (1 + 10 ** (4.05 - ph));
  charge -= counts.E / (1 + 10 ** (4.45 - ph));
  charge -= counts.C / (1 + 10 ** (9.00 - ph));
  charge -= counts.Y / (1 + 10 ** (10.00 - ph));
  return charge;
}

/**
 * Compute physicochemical and A280 spectrophotometric parameters for a protein sequence.
 *
 * @param {object} [params]
 * @param {string} params.sequence Amino acid sequence (1-letter codes or FASTA)
 * @param {number|string|null} [params.a280] Optional A280 absorbance reading
 * @param {number} [params.pathCm=1] Cuvette path length in cm
 * @param {number} [params.dilution=1] Sample dilution factor
 * @param {boolean} [params.reduced=false] Whether cysteines are reduced (no disulfide bonds)
 * @returns {object}
 */
export function proteinParams({ sequence, a280, pathCm = 1, dilution = 1, reduced = false } = {}) {
  const noHeaders = String(sequence ?? '')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('');
  const clean = noHeaders.replace(/[\s\d-]+/g, '').toUpperCase();
  if (!clean) fail('statsNoData');

  const counts = {};
  for (const aa of Object.keys(AA_MASS_DA)) counts[aa] = 0;

  let residueMassSum = 0;
  let hydropathySum = 0;
  const hydroScores = new Array(clean.length);

  for (let i = 0; i < clean.length; i++) {
    const aa = clean[i];
    if (!(aa in AA_MASS_DA)) {
      fail('unexpectedChar', {
        char: aa,
        formula: clean.length > 32 ? `${clean.slice(0, 32)}...` : clean,
      });
    }
    counts[aa] += 1;
    residueMassSum += AA_MASS_DA[aa];
    const kd = KYTE_DOOLITTLE[aa];
    hydropathySum += kd;
    hydroScores[i] = kd;
  }

  const length = clean.length;
  const mwDa = residueMassSum + WATER_MASS_DA;
  const mwKda = mwDa / 1000;

  // Pace et al. (1995) molar extinction coefficients at 280 nm
  const extReduced = counts.W * 5500 + counts.Y * 1490;
  const extOxidized = extReduced + Math.floor(counts.C / 2) * 125;
  const abs01Reduced = extReduced / mwDa;
  const abs01Oxidized = extOxidized / mwDa;

  // Bjellqvist et al. (1993, 1994) theoretical pI and net charge at pH 7.4
  const nTermPka = N_TERM_PKA[clean[0]] ?? 7.50;
  const cTermPka = C_TERM_PKA[clean[length - 1]] ?? 3.55;
  const netCharge74 = proteinNetChargeAtPh(counts, nTermPka, cTermPka, 7.4);

  let lo = 0;
  let hi = 14;
  while (hi - lo > 1e-5) {
    const mid = (lo + hi) / 2;
    if (proteinNetChargeAtPh(counts, nTermPka, cTermPka, mid) > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const pI = (lo + hi) / 2;

  // Kyte & Doolittle (1982) GRAVY and centered sliding-window profile
  const gravy = hydropathySum / length;
  let window = Math.min(9, length);
  if (window % 2 === 0) window = Math.max(1, window - 1);
  const half = (window - 1) / 2;
  const hydropathyProfile = [];
  for (let i = half; i <= length - 1 - half; i++) {
    let winSum = 0;
    for (let j = i - half; j <= i + half; j++) {
      winSum += hydroScores[j];
    }
    hydropathyProfile.push({
      pos: i + 1,
      residue: clean[i],
      score: winSum / window,
    });
  }

  // Optional Beer-Lambert A280 quantification
  const hasA280 =
    a280 !== null &&
    a280 !== undefined &&
    !(typeof a280 === 'string' && a280.trim() === '');
  const a280Num = hasA280 ? (typeof a280 === 'string' ? Number(a280) : a280) : null;

  let concMgMl = null;
  let concUm = null;
  let zeroExtinction = false;

  if (hasA280) {
    requireNonNegative(a280Num, 'a280');
    requirePositive(pathCm, 'path');
    requirePositive(dilution, 'dilution');
    const activeExt = reduced ? extReduced : extOxidized;
    if (activeExt > 0) {
      const concM = (a280Num * dilution) / (activeExt * pathCm);
      concUm = concM * 1e6;
      concMgMl = concM * mwDa;
    } else {
      zeroExtinction = true;
    }
  }

  return {
    sequence: clean,
    length,
    mwDa,
    mwKda,
    pI,
    netCharge74,
    extOxidized,
    extReduced,
    abs01Oxidized,
    abs01Reduced,
    gravy,
    hydropathyProfile,
    counts: {
      W: counts.W,
      Y: counts.Y,
      C: counts.C,
      positive: counts.R + counts.K,
      negative: counts.D + counts.E,
      aromatic: counts.W + counts.Y + counts.F,
    },
    a280: hasA280 ? a280Num : null,
    concMgMl,
    concUm,
    zeroExtinction,
    reduced: Boolean(reduced),
  };
}

// ---------------------------------------------------------------------------
// qPCR Amplification Efficiency & Relative Quantification (Livak / Pfaffl)
// ---------------------------------------------------------------------------

/**
 * Calculate qPCR amplification efficiency from a standard-curve slope.
 *
 * @param {number} slope Standard curve slope (Ct vs log10 copy number; must be < 0)
 * @returns {{ slope: number, efficiency: number, efficiencyPct: number, miqeOk: boolean }}
 */
export function qpcrEfficiency(slope) {
  requireFinite(slope, 'slope');
  if (slope >= 0) fail('functionDomain', { fn: 'qpcrEfficiency' });

  const efficiency = 10 ** (-1 / slope);
  const efficiencyPct = (efficiency - 1) * 100;
  const miqeOk = efficiencyPct >= 90 && efficiencyPct <= 110;

  return {
    slope,
    efficiency,
    efficiencyPct,
    miqeOk,
  };
}

function summarizeCt(input) {
  const arr = Array.isArray(input) ? input : [input];
  if (arr.length === 0) fail('statsNoData');

  let sum = 0;
  for (const v of arr) {
    requirePositive(v, 'value');
    sum += v;
  }
  const n = arr.length;
  const mean = sum / n;
  if (n === 1) return { mean, sd: 0, n };

  let ss = 0;
  for (const v of arr) {
    const d = v - mean;
    ss += d * d;
  }
  return {
    mean,
    sd: Math.sqrt(ss / (n - 1)),
    n,
  };
}

/**
 * Relative qPCR quantification using both Livak (2^-ddCt) and Pfaffl efficiency-corrected models.
 *
 * @param {object} [params]
 * @param {number} [params.targetEff=2.0] Target amplification factor (> 1, e.g. 2.0 for 100%)
 * @param {number} [params.refEff=2.0] Reference amplification factor (> 1)
 * @param {number|number[]} params.controlTargetCt Control target Ct value(s)
 * @param {number|number[]} params.controlRefCt Control reference Ct value(s)
 * @param {Array<{ name?: string, targetCt: number|number[], refCt: number|number[] }>} [params.samples=[]]
 * @returns {object}
 */
export function qpcrRelative({
  targetEff = 2.0,
  refEff = 2.0,
  controlTargetCt,
  controlRefCt,
  samples = [],
} = {}) {
  requireFinite(targetEff, 'value');
  requireFinite(refEff, 'value');
  if (targetEff <= 1 || refEff <= 1) {
    fail('functionDomain', { fn: 'qpcrRelative' });
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    fail('statsNoData');
  }

  const controlTarget = summarizeCt(controlTargetCt);
  const controlRef = summarizeCt(controlRefCt);
  const controlDeltaCt = controlTarget.mean - controlRef.mean;

  const results = samples.map((sample, idx) => {
    if (!sample || typeof sample !== 'object') fail('statsNoData');
    const sampleTarget = summarizeCt(sample.targetCt);
    const sampleRef = summarizeCt(sample.refCt);

    const dCtTarget = controlTarget.mean - sampleTarget.mean;
    const dCtRef = controlRef.mean - sampleRef.mean;
    const sampleDeltaCt = sampleTarget.mean - sampleRef.mean;
    const ddCt = sampleDeltaCt - controlDeltaCt;
    const livakFoldChange = 2 ** (-ddCt);
    const pfafflFoldChange = (targetEff ** dCtTarget) / (refEff ** dCtRef);
    const log2FoldChange = Math.log2(pfafflFoldChange);

    return {
      name: sample.name ?? `Sample ${idx + 1}`,
      targetMean: sampleTarget.mean,
      targetSd: sampleTarget.sd,
      refMean: sampleRef.mean,
      refSd: sampleRef.sd,
      dCtTarget,
      dCtRef,
      ddCt,
      livakFoldChange,
      pfafflFoldChange,
      log2FoldChange,
    };
  });

  const targetEffPct = (targetEff - 1) * 100;
  const refEffPct = (refEff - 1) * 100;

  return {
    targetEff,
    refEff,
    targetEffPct,
    refEffPct,
    targetMiqeOk: targetEffPct >= 90 && targetEffPct <= 110,
    refMiqeOk: refEffPct >= 90 && refEffPct <= 110,
    controlTarget,
    controlRef,
    controlDeltaCt,
    results,
  };
}

// ---------------------------------------------------------------------------
// Gibson Assembly / NEBuilder HiFi Multi-Fragment DNA Assembly
// ---------------------------------------------------------------------------

const DSDNA_DA_PER_BP = 650;

const GIBSON_GUIDELINES = {
  nebuilder: {
    few: { pmolRange: [0.03, 0.2], incubationMin: 15, incubationTempC: 50 },
    many: { pmolRange: [0.2, 0.5], incubationMin: 60, incubationTempC: 50 },
  },
  gibson: {
    few: { pmolRange: [0.02, 0.5], incubationMin: 15, incubationTempC: 50 },
    many: { pmolRange: [0.2, 1.0], incubationMin: 60, incubationTempC: 50 },
  },
};

function computeFragmentQuant({ lengthBp, concNgUl, pmol, pipetteRack }) {
  const massNg = (pmol * lengthBp * DSDNA_DA_PER_BP) / 1000;
  const volumeUl = massNg / concNgUl;
  return {
    lengthBp,
    concNgUl,
    pmol,
    massNg,
    volumeUl,
    pipette: planPipetteTransfer(volumeUl, pipetteRack),
  };
}

/**
 * Multi-fragment Gibson Assembly / NEBuilder HiFi reaction planner.
 *
 * Implements NEB E2621 (NEBuilder HiFi) and NEB E5510 (Gibson Assembly) molar
 * stoichiometry (650 Da/bp dsDNA), 2x Master Mix reaction budgeting, and
 * per-fragment pipette selection.
 *
 * @param {object} [params]
 * @param {number} params.vectorLengthBp    Vector length in bp
 * @param {number} params.vectorConcNgUl    Vector stock concentration in ng/µL
 * @param {number} [params.vectorPmol=0.05] Target vector amount in pmol
 * @param {Array<{ name?: string, lengthBp: number, concNgUl: number, ratio?: number|null }>} params.inserts
 * @param {number} [params.totalVolumeUl=20] Total reaction volume in µL
 * @param {'nebuilder'|'gibson'} [params.kit='nebuilder'] Assembly kit
 * @param {string[]} [params.pipetteRack] Active pipette IDs passed to planPipetteTransfer
 * @returns {object}
 */
export function gibsonAssembly({
  vectorLengthBp,
  vectorConcNgUl,
  vectorPmol = 0.05,
  inserts,
  totalVolumeUl = 20,
  kit = 'nebuilder',
  pipetteRack,
} = {}) {
  requirePositive(vectorLengthBp, 'vectorLengthBp');
  requirePositive(vectorConcNgUl, 'vectorConcNgUl');
  requirePositive(vectorPmol, 'vectorPmol');
  requirePositive(totalVolumeUl, 'totalVolumeUl');

  if (kit !== 'nebuilder' && kit !== 'gibson') {
    fail('gibsonInvalidKit', { kit });
  }

  const insertCount = Array.isArray(inserts) ? inserts.length : 0;
  if (!Array.isArray(inserts) || insertCount < 1 || insertCount > 5) {
    fail('gibsonInvalidInsertCount', { count: insertCount });
  }

  const totalFragments = 1 + insertCount;
  const vector = computeFragmentQuant({
    lengthBp: vectorLengthBp,
    concNgUl: vectorConcNgUl,
    pmol: vectorPmol,
    pipetteRack,
  });

  const insertRows = inserts.map((ins, idx) => {
    const { name, lengthBp, concNgUl, ratio } = ins ?? {};
    requirePositive(lengthBp, 'insertLengthBp');
    requirePositive(concNgUl, 'insertConcNgUl');

    const recommendedRatio = totalFragments <= 3 ? (lengthBp < 200 ? 5 : 2) : 1;
    let usedRatio;
    if (ratio === null || ratio === undefined) {
      usedRatio = recommendedRatio;
    } else {
      requirePositive(ratio, 'molarRatio');
      usedRatio = ratio;
    }

    const pmol = vectorPmol * usedRatio;
    return {
      name: name ?? `Insert ${idx + 1}`,
      usedRatio,
      recommendedRatio,
      ...computeFragmentQuant({ lengthBp, concNgUl, pmol, pipetteRack }),
    };
  });

  const assembledLengthBp =
    vectorLengthBp + insertRows.reduce((sum, r) => sum + r.lengthBp, 0);
  const totalPmol =
    vector.pmol + insertRows.reduce((sum, r) => sum + r.pmol, 0);
  const masterMixUl = totalVolumeUl / 2;
  const dnaVolumeUl =
    vector.volumeUl + insertRows.reduce((sum, r) => sum + r.volumeUl, 0);
  const waterUl = totalVolumeUl - masterMixUl - dnaVolumeUl;
  const volumeOverflow = waterUl < -1e-9;
  const lowVolumeWarning = [vector, ...insertRows].some((r) => r.volumeUl < 0.5);

  const guideline = GIBSON_GUIDELINES[kit][totalFragments <= 3 ? 'few' : 'many'];
  const { pmolRange, incubationMin, incubationTempC } = guideline;
  let pmolStatus = 'optimal';
  if (totalPmol < pmolRange[0] - 1e-12) pmolStatus = 'low';
  else if (totalPmol > pmolRange[1] + 1e-12) pmolStatus = 'high';

  return {
    kit,
    totalFragments,
    assembledLengthBp,
    totalVolumeUl,
    masterMixUl,
    dnaVolumeUl,
    waterUl: Math.max(0, waterUl),
    rawWaterUl: waterUl,
    volumeOverflow,
    lowVolumeWarning,
    totalPmol,
    pmolRange,
    pmolStatus,
    incubationMin,
    incubationTempC,
    vector,
    inserts: insertRows,
    masterMixPipette: planPipetteTransfer(masterMixUl, pipetteRack),
    waterPipette: waterUl > 0 ? planPipetteTransfer(waterUl, pipetteRack) : null,
  };
}
