/**
 * Micropipette selection, step-rounding, uncertainty, and auto serial-dilution
 * planning against ISO 8655-2:2022 & Gilson PIPETMAN specifications.
 *
 * ## Why this exists
 *
 * A bench dilution like "take 0.05 µL of 1 M stock into 1 mL" is algebraically
 * valid and physically impossible with standard air-displacement pipettes.
 * Even when a volume is within range, a pipette dial has discrete clicks
 * (`stepUl`), so the dialed volume differs slightly from the requested one,
 * and operating below 15% of nominal capacity sharply degrades accuracy.
 *
 * This module makes those physical constraints explicit:
 *
 *   - Picks the tightest-range active pipette (`minUl <= V <= maxUl`, smallest
 *     `maxUl`) so the user never reaches for a P1000 to pipette 20 µL.
 *   - Quantizes the transfer to the pipette's mechanical click (`stepUl`),
 *     reporting both the rounding bias and a combined standard uncertainty
 *     built from systematic error (rectangular, `sysErrUl / √3`), random
 *     repeatability (`rndErrUl`), and rounding (`|dialed - raw| / √3`).
 *   - Splits transfers exceeding the largest active pipette (`multi_dispense`)
 *     and warns when a transfer falls below the smallest active minimum
 *     (`below_min`) or below 15% of nominal max (`low_range`).
 *   - Plans minimal multi-stage serial dilutions when a single-step transfer
 *     would fall below `minActiveUl`, propagating the rounded dial volumes
 *     so the user sees the exact achieved concentration.
 *
 * Pure functions, no I/O — errors are codes (see errors.mjs).
 */
import { fail, requirePositive } from './errors.mjs';

/**
 * Verified Gilson PIPETMAN / ISO 8655-2:2022 air-displacement pipette specs.
 * Volumes and permissible systematic / random errors are in µL.
 */
export const PIPETTES = Object.freeze([
  Object.freeze({ id: 'P2', label: 'P2', minUl: 0.2, maxUl: 2, stepUl: 0.002, sysErrUl: 0.030, rndErrUl: 0.014 }),
  Object.freeze({ id: 'P10', label: 'P10', minUl: 1, maxUl: 10, stepUl: 0.02, sysErrUl: 0.12, rndErrUl: 0.08 }),
  Object.freeze({ id: 'P20', label: 'P20', minUl: 2, maxUl: 20, stepUl: 0.02, sysErrUl: 0.20, rndErrUl: 0.10 }),
  Object.freeze({ id: 'P100', label: 'P100', minUl: 10, maxUl: 100, stepUl: 0.1, sysErrUl: 0.80, rndErrUl: 0.15 }),
  Object.freeze({ id: 'P200', label: 'P200', minUl: 20, maxUl: 200, stepUl: 0.2, sysErrUl: 1.60, rndErrUl: 0.60 }),
  Object.freeze({ id: 'P1000', label: 'P1000', minUl: 100, maxUl: 1000, stepUl: 2, sysErrUl: 8.00, rndErrUl: 3.00 }),
  Object.freeze({ id: 'P5000', label: 'P5000', minUl: 500, maxUl: 5000, stepUl: 5, sysErrUl: 30.0, rndErrUl: 7.5 }),
]);

/** All supported pipette IDs in ascending order of max capacity. */
export const ALL_PIPETTE_IDS = Object.freeze(PIPETTES.map((p) => p.id));

/** LocalStorage key for persisted active pipette IDs. */
export const PIPETTE_STORAGE_KEY = 'lab-calc:pipettes';

/** Standard bench set (P2, P100, and P5000 excluded unless explicitly enabled). */
export const DEFAULT_ACTIVE_PIPETTES = Object.freeze(['P10', 'P20', 'P200', 'P1000']);

const VALID_PIPETTE_SET = new Set(ALL_PIPETTE_IDS);

function sanitizePipetteIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const valid = [];
  for (const id of ids) {
    if (typeof id === 'string' && VALID_PIPETTE_SET.has(id) && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  return valid;
}

/**
 * Load persisted active pipette IDs from storage, falling back to
 * `DEFAULT_ACTIVE_PIPETTES` when missing, corrupt, or empty.
 *
 * @param {Storage} [storage=globalThis.localStorage]
 * @returns {string[]}
 */
export function loadActivePipettes(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(PIPETTE_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ACTIVE_PIPETTES];
    const parsed = JSON.parse(raw);
    const valid = sanitizePipetteIds(parsed);
    return valid.length > 0 ? valid : [...DEFAULT_ACTIVE_PIPETTES];
  } catch {
    return [...DEFAULT_ACTIVE_PIPETTES];
  }
}

/**
 * Persist active pipette IDs to storage, filtering to valid IDs and falling back
 * to `DEFAULT_ACTIVE_PIPETTES` if empty.
 *
 * @param {string[]} ids
 * @param {Storage} [storage=globalThis.localStorage]
 * @returns {string[]}
 */
export function saveActivePipettes(ids, storage = globalThis.localStorage) {
  const valid = sanitizePipetteIds(ids);
  const toSave = valid.length > 0 ? valid : [...DEFAULT_ACTIVE_PIPETTES];
  try {
    storage?.setItem?.(PIPETTE_STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // Ignore storage write errors (e.g. private browsing quota or missing storage)
  }
  return toSave;
}

const LOW_RANGE_FRACTION = 0.15;
const DEFAULT_INTERMEDIATE_UL = 1000;

/**
 * Filter `PIPETTES` by `activeIds`, falling back to the full catalog if empty.
 *
 * @param {string[]} [activeIds]
 * @returns {readonly object[]}
 */
function resolveActivePipettes(activeIds) {
  const ids = Array.isArray(activeIds) && activeIds.length > 0 ? activeIds : null;
  const filtered = ids ? PIPETTES.filter((p) => ids.includes(p.id)) : PIPETTES;
  const pool = filtered.length > 0 ? filtered : PIPETTES;
  return [...pool].sort((a, b) => a.maxUl - b.maxUl || a.minUl - b.minUl);
}

/**
 * Round a volume to the nearest mechanical dial increment without IEEE-754 drift.
 *
 * @param {number} volumeUl
 * @param {number} stepUl
 * @returns {number}
 */
function roundToStep(volumeUl, stepUl) {
  return Number((Math.round(volumeUl / stepUl) * stepUl).toFixed(4));
}

/**
 * Compute combined standard uncertainty (µL) for `splits` dispenses on `pipette`.
 * Systematic and rounding errors are treated as rectangular (±a/√3); random
 * repeatability scales as √splits across independent dispenses.
 *
 * @param {object} pipette
 * @param {number} rawUl
 * @param {number} dialedUl
 * @param {number} [splits=1]
 * @returns {number}
 */
function computeCombinedUnc(pipette, rawUl, dialedUl, splits = 1) {
  const sys = (splits * pipette.sysErrUl) / Math.sqrt(3);
  const rnd = Math.sqrt(splits) * pipette.rndErrUl;
  const round = Math.abs(dialedUl - rawUl) / Math.sqrt(3);
  return Math.hypot(sys, rnd, round);
}

/**
 * Select the optimal pipette and dial setting for a target transfer volume.
 *
 * Returns `null` when `volumeUl` is not a positive finite number.
 *
 * @param {number} volumeUl                         Requested transfer volume in µL
 * @param {string[]} [activeIds=DEFAULT_ACTIVE_PIPETTES] Active pipette IDs
 * @returns {{
 *   pipette: object,
 *   rawUl: number,
 *   dialedUl: number,
 *   stepUl: number,
 *   roundingErrPct: number,
 *   combinedUncUl: number,
 *   status: 'ok' | 'low_range' | 'below_min' | 'multi_dispense',
 *   splits: number,
 *   perSplitUl?: number
 * } | null}
 */
export function planPipetteTransfer(volumeUl, activeIds = DEFAULT_ACTIVE_PIPETTES) {
  if (typeof volumeUl !== 'number' || !Number.isFinite(volumeUl) || volumeUl <= 0) {
    return null;
  }

  const pool = resolveActivePipettes(activeIds);
  const smallest = pool[0];
  const largest = pool[pool.length - 1];

  const inRange = pool.filter((p) => p.minUl <= volumeUl && volumeUl <= p.maxUl);
  if (inRange.length > 0) {
    // Pool is already sorted by `maxUl` ascending, so index 0 is the tightest fit.
    const pipette = inRange[0];
    const dialedUl = roundToStep(volumeUl, pipette.stepUl);
    const roundingErrPct = ((dialedUl - volumeUl) / volumeUl) * 100;
    const combinedUncUl = computeCombinedUnc(pipette, volumeUl, dialedUl, 1);
    const status = volumeUl < pipette.maxUl * LOW_RANGE_FRACTION ? 'low_range' : 'ok';
    return {
      pipette,
      rawUl: volumeUl,
      dialedUl,
      stepUl: pipette.stepUl,
      roundingErrPct,
      combinedUncUl,
      status,
      splits: 1,
    };
  }

  if (volumeUl < smallest.minUl) {
    const dialedUl = roundToStep(volumeUl, smallest.stepUl);
    const roundingErrPct = ((dialedUl - volumeUl) / volumeUl) * 100;
    const combinedUncUl = computeCombinedUnc(smallest, volumeUl, dialedUl, 1);
    return {
      pipette: smallest,
      rawUl: volumeUl,
      dialedUl,
      stepUl: smallest.stepUl,
      roundingErrPct,
      combinedUncUl,
      status: 'below_min',
      splits: 1,
    };
  }

  // Either above `largest.maxUl` or in a gap between custom active pipettes:
  // pick the largest active pipette whose `maxUl < volumeUl` for multi-dispense.
  const belowVol = pool.filter((p) => p.maxUl < volumeUl);
  const multiPipette = belowVol.length > 0 ? belowVol[belowVol.length - 1] : largest;
  const splits = Math.ceil(volumeUl / multiPipette.maxUl);
  const perSplitRaw = volumeUl / splits;
  const perSplitUl = roundToStep(perSplitRaw, multiPipette.stepUl);
  const dialedUl = Number((perSplitUl * splits).toFixed(4));
  const roundingErrPct = ((dialedUl - volumeUl) / volumeUl) * 100;
  const combinedUncUl = computeCombinedUnc(multiPipette, volumeUl, dialedUl, splits);

  return {
    pipette: multiPipette,
    rawUl: volumeUl,
    dialedUl,
    perSplitUl,
    stepUl: multiPipette.stepUl,
    roundingErrPct,
    combinedUncUl,
    status: 'multi_dispense',
    splits,
  };
}

/**
 * Plan a direct or multi-stage geometric serial dilution so every transfer
 * stays above the minimum deliverable volume of the active pipette set.
 *
 * @param {object} params
 * @param {number} params.stockConc     Stock concentration (any positive unit)
 * @param {number} params.targetConc    Target concentration (same unit, `< stockConc`)
 * @param {number} params.finalVolumeMl Final working volume in mL
 * @param {string[]} [params.activeIds=DEFAULT_ACTIVE_PIPETTES] Active pipette IDs
 * @param {number} [params.maxStages=3] Maximum dilution stages (`>= 2`)
 * @returns {{
 *   needed: boolean,
 *   stageCount: number,
 *   totalDf: number,
 *   actualTargetConc: number,
 *   totalErrPct: number,
 *   stages: Array<{
 *     label: string,
 *     stockConc: number,
 *     targetConc: number,
 *     transferUl: number,
 *     diluentUl: number,
 *     finalUl: number,
 *     pipette: ReturnType<typeof planPipetteTransfer>
 *   }>
 * }}
 */
export function planAutoSerialDilution({
  stockConc,
  targetConc,
  finalVolumeMl,
  activeIds = DEFAULT_ACTIVE_PIPETTES,
  maxStages = 3,
} = {}) {
  requirePositive(stockConc, 'stockConc');
  requirePositive(targetConc, 'targetConc');
  requirePositive(finalVolumeMl, 'finalVolumeMl');
  requirePositive(maxStages, 'maxStages');
  if (stockConc <= targetConc) fail('bio.dilutionIncreases', { stockConc, targetConc });

  const stageCap = Math.max(2, Math.floor(maxStages));
  const pool = resolveActivePipettes(activeIds);
  const minActiveUl = Math.min(...pool.map((p) => p.minUl));

  const finalUl = finalVolumeMl * 1000;
  const df = stockConc / targetConc;
  const singleUl = finalUl / df;

  if (singleUl >= minActiveUl) {
    const pipette = planPipetteTransfer(singleUl, activeIds);
    const actualFinalUl = pipette.dialedUl > finalUl ? pipette.dialedUl : finalUl;
    const actualTargetConc = stockConc * (pipette.dialedUl / actualFinalUl);
    const totalErrPct = ((actualTargetConc - targetConc) / targetConc) * 100;
    return {
      needed: false,
      stageCount: 1,
      totalDf: df,
      actualTargetConc,
      totalErrPct,
      stages: [
        {
          label: 'Final',
          stockConc,
          targetConc,
          transferUl: singleUl,
          diluentUl: finalUl - singleUl,
          finalUl,
          pipette,
        },
      ],
    };
  }

  let chosenStages = stageCap;
  for (let n = 2; n <= stageCap; n += 1) {
    const stageDf = Math.pow(df, 1 / n);
    const interTransfer = DEFAULT_INTERMEDIATE_UL / stageDf;
    const finalTransfer = finalUl / stageDf;
    if (interTransfer >= minActiveUl && finalTransfer >= minActiveUl) {
      chosenStages = n;
      break;
    }
  }

  const stageDf = Math.pow(df, 1 / chosenStages);
  const stages = [];
  let curStockConc = stockConc;

  for (let i = 0; i < chosenStages; i += 1) {
    const isLast = i === chosenStages - 1;
    const stageFinalUl = isLast ? finalUl : DEFAULT_INTERMEDIATE_UL;
    const rawTransferUl = stageFinalUl / stageDf;
    const pipette = planPipetteTransfer(rawTransferUl, activeIds);
    const transferUl = pipette.dialedUl;
    const diluentUl = Number(Math.max(0, stageFinalUl - transferUl).toFixed(4));
    const actualTotalUl = transferUl + diluentUl;
    const achievedConc = curStockConc * (transferUl / actualTotalUl);

    stages.push({
      label: isLast ? 'Final' : `Step ${i + 1}`,
      stockConc: curStockConc,
      targetConc: achievedConc,
      transferUl,
      diluentUl,
      finalUl: stageFinalUl,
      pipette,
    });

    curStockConc = achievedConc;
  }

  const actualTargetConc = curStockConc;
  const totalErrPct = ((actualTargetConc - targetConc) / targetConc) * 100;

  return {
    needed: true,
    stageCount: stages.length,
    totalDf: df,
    actualTargetConc,
    totalErrPct,
    stages,
  };
}
