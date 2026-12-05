import { fail, requirePositive, requireNonNegative, requireFinite } from './errors.mjs';
import { planPipetteTransfer } from './pipette.mjs';

/**
 * Buffer chemistry, dilution series, and unit conversion.
 *
 * Pure functions, no I/O — same contract as solution.mjs.
 *
 * The buffering-range check exists because the Henderson–Hasselbalch equation
 * will happily return a pH for a ratio of 1000:1, and that buffer has almost
 * no capacity. The arithmetic is not wrong; the buffer is useless. Saying so
 * is the difference between a calculator and a useful one.
 */

/**
 * pH = pKa + log10([A-] / [HA])
 *
 * Rejects zero concentrations rather than returning ±Infinity, which is what
 * Math.log10(0) produces and which would render as a plausible-looking number
 * in a UI that does not check.
 */
export function hendersonHasselbalch({ pKa, acidConc, baseConc }) {
  requireFinite(pKa, 'pka');
  requirePositive(acidConc, 'acidConc');
  requirePositive(baseConc, 'baseConc');
  return pKa + Math.log10(baseConc / acidConc);
}

/** A buffer is useful within roughly pKa ± 1; beyond that capacity collapses. */
const USEFUL_RANGE = 1;

/**
 * The acid:base ratio for a target pH, and the split of a total concentration.
 *
 *   [A-]/[HA] = 10^(pH - pKa)
 */
export function bufferRecipe({ pKa, targetPh, totalConc }) {
  requireFinite(pKa, 'pka');
  requireFinite(targetPh, 'targetPh');
  const ratio = 10 ** (targetPh - pKa);
  const out = {
    ratio,
    pKa,
    targetPh,
    inRange: Math.abs(targetPh - pKa) <= USEFUL_RANGE,
  };
  if (typeof totalConc === 'number') {
    requirePositive(totalConc, 'totalConc');
    // [HA] = C / (1 + ratio), [A-] = C - [HA]
    out.acidConc = totalConc / (1 + ratio);
    out.baseConc = totalConc - out.acidConc;
  }
  return out;
}

/**
 * A serial dilution series, each step diluting the previous by a fixed factor.
 *
 * Each step mixes `stepVolumeMl / factor` of the previous solution with the
 * remaining volume of diluent.
 */
export function dilutionSeries({ stockConc, factor, steps, stepVolumeMl = 100 }) {
  requirePositive(stockConc, 'stockConc');
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 1) {
    fail('factorTooSmall', { factor });
  }
  if (!Number.isInteger(steps) || steps <= 0) {
    fail('stepsNotPositive', { steps });
  }
  requirePositive(stepVolumeMl, 'stepVolume');

  const out = [];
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


/* ==========================================================================
   Buffer capacity (Van Slyke)
   --------------------------------------------------------------------------
   How much strong base, per litre, it takes to move the pH by one unit.

       β = dCb/dpH = 2.303·C·Ka[H⁺]/(Ka + [H⁺])²  +  2.303·([H⁺] + [OH⁻])
                     └── the buffer pair ──┘         └──── water ────┘

   The first term is what the buffer contributes and the second is what water
   contributes on its own. Both are kept: near neutral pH the water term is
   negligible and dropping it changes nothing, but at pH 12 with a pKa of 4.76
   it is the *only* thing resisting a pH change — the buffer pair has stopped
   working and a capacity quoted without it would say the solution has no
   resistance at all, which is false.

   The pair term peaks at pH = pKa, where it reduces to 2.303·C/4 = 0.5756·C.
   That maximum is the number to quote when comparing buffers, because it is
   the only capacity figure independent of how far the working pH has drifted
   from the pKa.
   ========================================================================== */

/** The pH range over which [H⁺] and [OH⁻] stay meaningful as concentrations. */
const PH_MIN = 0;
const PH_MAX = 14;

/**
 * Buffer capacity at a given pH.
 *
 * @returns {{
 *   total: number, buffer: number, water: number, fraction: number,
 *   acidConc: number, baseConc: number, ratio: number, maxCapacity: number,
 * }}
 *   `fraction` is total/max, the share of the best this buffer pair can do;
 *   `maxCapacity` is 0.5756·C, the value at pH = pKa.
 */
export function bufferCapacity({ pKa, totalConc, ph }) {
  requireFinite(pKa, 'pKa');
  requirePositive(totalConc, 'totalConc');
  requireFinite(ph, 'ph');
  if (ph < PH_MIN || ph > PH_MAX) fail('phOutsideScale', { ph });

  const ka = 10 ** -pKa;
  const h = 10 ** -ph;
  const oh = 1e-14 / h;

  // The Henderson–Hasselbalch split, which is also what the working shows:
  // the ratio decides how the total concentration divides between the pair.
  const ratio = 10 ** (ph - pKa);
  const baseConc = (totalConc * ratio) / (1 + ratio);
  const acidConc = totalConc - baseConc;

  const buffer = 2.303 * totalConc * ((ka * h) / (ka + h) ** 2);
  const water = 2.303 * (h + oh);
  const maxCapacity = 2.303 * totalConc / 4;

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

/**
 * Buffer capacity across the useful pH range, for plotting.
 *
 * The range is pKa ± `span` rather than 0–14: the interesting shape is the peak,
 * and a full-scale plot compresses it into a spike near the middle while
 * spending most of its width on the two regions where the buffer is irrelevant.
 * The water term is included, so the curve rises again at the edges — which is
 * real, and is the thing that surprises people.
 */
export function bufferCapacityCurve({ pKa, totalConc, span = 3, points = 61 }) {
  requireFinite(pKa, 'pKa');
  requirePositive(totalConc, 'totalConc');
  requirePositive(span, 'span');
  if (!Number.isInteger(points) || points < 2) fail('pointsNotPositive', { points });

  const lo = Math.max(PH_MIN, pKa - span);
  const hi = Math.min(PH_MAX, pKa + span);
  const out = [];
  for (let i = 0; i < points; i += 1) {
    const ph = lo + ((hi - lo) * i) / (points - 1);
    const r = bufferCapacity({ pKa, totalConc, ph });
    out.push({ ph, total: r.total, buffer: r.buffer, water: r.water });
  }
  return { points: out, pKa, totalConc, maxCapacity: 2.303 * totalConc / 4 };
}


/* ==========================================================================
   96-well plate serial dilution map
   --------------------------------------------------------------------------
   Plans an in-plate serial dilution across a standard 8x12 (A1-H12) plate.
   Every occupied well finishes at `wellVolumeUl`: step 0 starts with
   `wellVolumeUl + transferUl` of stock, each subsequent step starts with
   `wellVolumeUl` of diluent and receives `transferUl` from the preceding
   well, and `transferUl` is discarded from the final step well.
   ========================================================================== */

const PLATE_ROWS = 8;
const PLATE_COLS = 12;
const ROW_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Plan a 96-well plate serial dilution layout, well-by-well volumes,
 * reagent budgets (with overage), and micropipette recommendations.
 */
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
} = {}) {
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
  const fitsPlate = (steps + blankWells <= maxSteps) && (replicates <= maxReps);

  const transferUl = wellVolumeUl / (factor - 1);
  const firstWellStockUl = wellVolumeUl + transferUl;
  const diluentPerWellUl = wellVolumeUl;

  // Pre-build empty 96-well grid in row-major A1..H12 order.
  const wells = [];
  for (let r = 0; r < PLATE_ROWS; r += 1) {
    const row = ROW_LABELS[r];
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

  const setWell = (rowIdx, colIdx, fields) => {
    const idx = rowIdx * PLATE_COLS + colIdx;
    Object.assign(wells[idx], fields);
  };

  for (let r = 0; r < placedReps; r += 1) {
    for (let s = 0; s < placedSteps; s += 1) {
      const rowIdx = direction === 'across' ? r : s;
      const colIdx = direction === 'across' ? s : r;
      setWell(rowIdx, colIdx, {
        role: 'sample',
        stepIndex: s,
        replicateIndex: r,
        conc: stockConc / (factor ** s),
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

/**
 * Format a `plateDilutionMap` result as a UTF-8 CSV containing an 8x12
 * concentration grid followed by a tidy per-well table of non-empty wells.
 */
export function plateMapToCsv(plateResult) {
  if (!plateResult || !Array.isArray(plateResult.wells)) {
    fail('componentsEmpty');
  }

  const byId = new Map();
  for (const w of plateResult.wells) {
    if (w && w.id) byId.set(w.id, w);
  }

  const lines = [];
  const colHeaders = Array.from({ length: PLATE_COLS }, (_, i) => String(i + 1));
  lines.push(['Row', ...colHeaders].map(csvEscape).join(','));

  for (const rowLabel of ROW_LABELS) {
    const cells = [rowLabel];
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
    lines.push(cells.map(csvEscape).join(','));
  }

  lines.push('');
  lines.push(
    ['Well', 'Role', 'Step', 'Replicate', 'Conc', 'InitialStock_uL', 'Diluent_uL', 'TransferOut_uL']
      .map(csvEscape)
      .join(','),
  );

  for (const well of plateResult.wells) {
    if (!well || well.role === 'empty') continue;
    lines.push([
      well.id,
      well.role,
      well.stepIndex !== null && well.stepIndex !== undefined ? well.stepIndex + 1 : '',
      well.replicateIndex !== null && well.replicateIndex !== undefined ? well.replicateIndex + 1 : '',
      well.conc !== null && well.conc !== undefined ? well.conc : '',
      well.initialStockUl,
      well.diluentUl,
      well.transferOutUl,
    ].map(csvEscape).join(','));
  }

  return `${lines.join('\n')}\n`;
}
