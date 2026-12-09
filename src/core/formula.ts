/**
 * Chemical formula parsing, shorthand expansion, molar mass, BigInt exact redox
 * equation balancing, stoichiometry tables, and the declarative formula registry.
 *
 * Pure calculation module: zero DOM, React, Node, or browser-storage dependencies.
 */

import { DEFAULT_ACTIVE_PIPETTES, planPipetteTransfer, type PipetteTransferPlan } from './bench';
import { arrayMin, massToGrams } from './branded';
import { ELEMENTS } from './elements';
import { fail, requirePositive } from './errors';

/* ==========================================================================
   Isotopes & Organic Shorthand Expansion (Element-Boundary Safe)
   ========================================================================== */

export interface IsotopeInfo {
  readonly element: string;
  readonly massNumber: number;
  readonly mass: number;
  readonly name: string;
  readonly zh: string;
}

export const ISOTOPES: Readonly<Record<'D' | 'T', IsotopeInfo>> = Object.freeze({
  D: Object.freeze({ element: 'H', massNumber: 2, mass: 2.014101778, name: 'deuterium', zh: '氘' }),
  T: Object.freeze({ element: 'H', massNumber: 3, mass: 3.016049282, name: 'tritium', zh: '氚' }),
});

/** Standard atomic weights (g/mol) for all 118 elements, derived from `ELEMENTS`. */
export const ATOMIC_WEIGHTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(ELEMENTS.map((e) => [e.symbol, e.mass])),
);

const TWO_LETTER_ELEMENTS = new Set<string>(
  ELEMENTS.filter((e) => e.symbol.length === 2).map((e) => e.symbol),
);

interface ShorthandEntry {
  readonly expansion: string;
  readonly note: string;
}

const ABBREVIATIONS: Readonly<Record<string, ShorthandEntry>> = Object.freeze({
  // --- alkyl ---
  Me: { expansion: 'CH3', note: 'methyl' },
  Et: { expansion: 'C2H5', note: 'ethyl' },
  nPr: { expansion: 'C3H7', note: 'n-propyl' },
  iPr: { expansion: 'C3H7', note: 'isopropyl' },
  nBu: { expansion: 'C4H9', note: 'n-butyl' },
  iBu: { expansion: 'C4H9', note: 'isobutyl' },
  sBu: { expansion: 'C4H9', note: 'sec-butyl' },
  tBu: { expansion: 'C4H9', note: 'tert-butyl' },
  Bu: { expansion: 'C4H9', note: 'butyl (isomer unspecified)' },
  // --- aryl ---
  Ph: { expansion: 'C6H5', note: 'phenyl' },
  Bn: { expansion: 'C7H7', note: 'benzyl, C6H5CH2' },
  Bz: { expansion: 'C7H5O', note: 'benzoyl, C6H5CO' },
  Mes: { expansion: 'C9H11', note: 'mesityl, 2,4,6-trimethylphenyl' },
  Tol: { expansion: 'C7H7', note: 'tolyl, CH3C6H4' },
  // --- protecting groups and silyl ethers ---
  Boc: { expansion: 'C5H9O2', note: 'tert-butoxycarbonyl' },
  Cbz: { expansion: 'C8H7O2', note: 'benzyloxycarbonyl' },
  Fmoc: { expansion: 'C15H11O2', note: '9-fluorenylmethoxycarbonyl' },
  Alloc: { expansion: 'C4H5O2', note: 'allyloxycarbonyl' },
  TMS: { expansion: 'C3H9Si', note: 'trimethylsilyl' },
  TBS: { expansion: 'C6H15Si', note: 'tert-butyldimethylsilyl' },
  TBDMS: { expansion: 'C6H15Si', note: 'tert-butyldimethylsilyl' },
  TIPS: { expansion: 'C9H21Si', note: 'triisopropylsilyl' },
  // --- acyl and sulfonyl ---
  Ms: { expansion: 'CH3O2S', note: 'mesyl, CH3SO2' },
  Tf: { expansion: 'CF3O2S', note: 'triflyl, CF3SO2' },
  // --- solvents and common reagents ---
  DMSO: { expansion: 'C2H6OS', note: 'dimethyl sulfoxide' },
  DMF: { expansion: 'C3H7NO', note: 'N,N-dimethylformamide' },
  THF: { expansion: 'C4H8O', note: 'tetrahydrofuran' },
  DCM: { expansion: 'CH2Cl2', note: 'dichloromethane' },
  DCE: { expansion: 'C2H4Cl2', note: '1,2-dichloroethane' },
  NMP: { expansion: 'C5H9NO', note: 'N-methyl-2-pyrrolidone' },
  ACN: { expansion: 'C2H3N', note: 'acetonitrile' },
  EtOAc: { expansion: 'C4H8O2', note: 'ethyl acetate' },
  TEA: { expansion: 'C6H15N', note: 'triethylamine' },
  Py: { expansion: 'C5H5N', note: 'pyridine' },
});

const UPPER_ABBR_KEYS = Object.keys(ABBREVIATIONS)
  .filter((k) => /^[A-Z]/.test(k))
  .sort((a, b) => b.length - a.length);

const LOWER_ABBR_KEYS = Object.keys(ABBREVIATIONS)
  .filter((k) => /^[a-z]/.test(k))
  .sort((a, b) => b.length - a.length);

const DEUTERIUM_LABEL = /-d(\d*)$/;

export interface ShorthandApplication {
  readonly abbr: string;
  readonly expansion: string;
  readonly count: string;
}

export interface ShorthandExpansionResult {
  readonly formula: string;
  readonly applied: ShorthandApplication[];
  readonly deuterated: number;
}

/**
 * Rewrite shorthand into plain element notation while enforcing element boundaries.
 *
 * Valid 2-letter element symbols (e.g. `Sn` in `SnBu4`, `Ti` in `TiPr4`, `Pt` in
 * `PtBu3`) are preserved intact before lowercase-prefixed isomer shorthands
 * (`nBu`, `iPr`, `tBu`) are matched, while explicit multi-character uppercase
 * protecting groups (`Fmoc`, `Alloc`, `TBDMS`, `Me`, `Bu`, ...) expand cleanly.
 */
export function expandShorthand(input: string): ShorthandExpansionResult {
  const applied: ShorthandApplication[] = [];
  let src = input;

  let deuterated = 0;
  const label = DEUTERIUM_LABEL.exec(src);
  if (label) {
    deuterated = label[1] === '' ? 1 : Number(label[1]);
    src = src.slice(0, label.index);
  }

  let out = '';
  let i = 0;

  const consumeAbbr = (abbr: string): void => {
    let j = i + abbr.length;
    let digits = '';
    while (j < src.length && /\d/.test(src[j]!)) {
      digits += src[j]!;
      j++;
    }
    const { expansion } = ABBREVIATIONS[abbr]!;
    out += digits ? `(${expansion})${digits}` : expansion;
    applied.push({ abbr, expansion, count: digits || '1' });
    i = j;
  };

  while (i < src.length) {
    // 1. Match uppercase-initial shorthand first (e.g. Fmoc, Alloc, TBDMS, Me, Bu).
    const upperAbbr = UPPER_ABBR_KEYS.find((k) => src.startsWith(k, i));
    if (upperAbbr) {
      consumeAbbr(upperAbbr);
      continue;
    }

    // 2. Preserve valid 2-letter element symbols intact (Sn, Ti, Pt, Os, In, Bi, Si...).
    if (
      i + 1 < src.length
      && /[A-Z]/.test(src[i]!)
      && /[a-z]/.test(src[i + 1]!)
      && TWO_LETTER_ELEMENTS.has(src.slice(i, i + 2))
    ) {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }

    // 3. Match lowercase-initial isomer shorthands (nPr, iPr, nBu, iBu, sBu, tBu).
    const lowerAbbr = LOWER_ABBR_KEYS.find((k) => src.startsWith(k, i));
    if (lowerAbbr) {
      consumeAbbr(lowerAbbr);
      continue;
    }

    out += src[i]!;
    i++;
  }

  return { formula: out, applied, deuterated };
}

/* ==========================================================================
   Recursive-Descent Chemical Formula Parser
   Supports: (), [], {}, hydrates (· / .), fractional subscripts, ionic charges, e-
   ========================================================================== */

export interface FormulaAtom {
  readonly element: string;
  readonly count: number;
}

export type ParsedFormula = FormulaAtom[] & {
  readonly expandedFrom?: readonly ShorthandApplication[];
  readonly charge?: number;
};

export interface FormulaWithCharge {
  readonly elements: FormulaAtom[];
  readonly charge: number;
  readonly expandedFrom?: readonly ShorthandApplication[];
}

const MATCHING_CLOSE: Readonly<Record<string, string>> = Object.freeze({
  '(': ')',
  '[': ']',
  '{': '}',
});

const CLOSING_BRACKETS = new Set<string>([')', ']', '}']);
const MAX_MULTIPLIER = 1e9;
const MAX_GROUP_DEPTH = 256;

function parsePositiveNumber(text: string, whole: string): number {
  const val = Number(text);
  if (!Number.isFinite(val) || val > MAX_MULTIPLIER) {
    fail('malformedFormula', { formula: whole });
  }
  if (val === 0) {
    fail('zeroSubscript', { formula: whole });
  }
  return val;
}

/**
 * Strip an optional ionic charge suffix from a formula string and return the
 * stripped chemical body plus integer net charge.
 */
function extractIonicCharge(src: string, whole: string): { body: string; charge: number } {
  // Free electron: `e-` or `e^-`
  if (src === 'e-' || src === 'e^-') {
    return { body: '', charge: -1 };
  }

  // Explicit caret notation: `SO4^2-`, `SO4^-2`, `MnO4^-`, `Fe^2+`, `H^+`, `[Fe(CN)6]^4-`
  const caretIdx = src.lastIndexOf('^');
  if (caretIdx !== -1) {
    const body = src.slice(0, caretIdx);
    const tail = src.slice(caretIdx + 1);
    if (body.length === 0) fail('malformedFormula', { formula: whole });
    const mNumSign = /^(\d*)([+-])$/.exec(tail);
    if (mNumSign) {
      const mag = mNumSign[1] === '' ? 1 : parsePositiveNumber(mNumSign[1]!, whole);
      if (!Number.isInteger(mag)) fail('malformedFormula', { formula: whole });
      return { body, charge: mNumSign[2] === '+' ? mag : -mag };
    }
    const mSignNum = /^([+-])(\d*)$/.exec(tail);
    if (mSignNum) {
      const mag = mSignNum[2] === '' ? 1 : parsePositiveNumber(mSignNum[2]!, whole);
      if (!Number.isInteger(mag)) fail('malformedFormula', { formula: whole });
      return { body, charge: mSignNum[1] === '+' ? mag : -mag };
    }
    fail('malformedFormula', { formula: whole });
  }

  // Bare trailing sign without caret
  const last = src[src.length - 1];
  if (last === '+' || last === '-') {
    const sign = last === '+' ? 1 : -1;
    const withoutSign = src.slice(0, -1);
    if (withoutSign.length === 0) fail('malformedFormula', { formula: whole });

    // Monoatomic ion like `Fe2+`, `Fe3+`, `Cu2+`, `S2-`, `Al3+`, `Mn2+`
    const mono = /^([A-Z][a-z]?)(\d+)$/.exec(withoutSign);
    if (mono && (Object.hasOwn(ATOMIC_WEIGHTS, mono[1]!) || Object.hasOwn(ISOTOPES, mono[1]!))) {
      const mag = parsePositiveNumber(mono[2]!, whole);
      if (!Number.isInteger(mag)) fail('malformedFormula', { formula: whole });
      return { body: mono[1]!, charge: sign * mag };
    }

    // Complex bracketed ion like `[Fe(CN)6]3-`, `[Co(NH3)6]3+`
    const bracketIon = /^(.+[)\]}])(\d+)$/.exec(withoutSign);
    if (bracketIon) {
      const mag = parsePositiveNumber(bracketIon[2]!, whole);
      if (!Number.isInteger(mag)) fail('malformedFormula', { formula: whole });
      return { body: bracketIon[1]!, charge: sign * mag };
    }

    // Unit charge polyatomic/monoatomic ion: `MnO4-`, `NH4+`, `H+`, `OH-`, `Cl-`, `Na+`
    return { body: withoutSign, charge: sign };
  }

  return { body: src, charge: 0 };
}

/**
 * Split a formula into hydrate/adduct segments, distinguishing hydrate dots
 * (`CuSO4·5H2O`, `CuSO4.5H2O`, `CaSO4.0.5H2O`, `CuSO4.H2O`) from decimal
 * subscripts (`Fe0.95O`, `YBa2Cu3O6.92`, `La0.7Sr0.3MnO3`).
 */
function splitHydrateSegments(src: string, whole: string): string[] {
  const digit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9';
  const waterSuffix = /\d+[HDT]2O(?=$|[·•.])/y;
  const fractionalAdduct = /\d+\.\d+(?=[A-Z([{])/y;
  const segments: string[] = [];
  let start = 0;
  let depth = 0;
  let numberStart = -1;
  let decimal = false;

  const separate = (index: number) => {
    segments.push(src.slice(start, index).trim());
    start = index + 1;
    numberStart = -1;
    decimal = false;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (digit(ch)) {
      if (numberStart < 0) numberStart = i;
      continue;
    }
    if (ch !== '.') {
      numberStart = -1;
      decimal = false;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      if (depth > MAX_GROUP_DEPTH) fail('formulaTooDeep', { max: MAX_GROUP_DEPTH });
      continue;
    }
    if (CLOSING_BRACKETS.has(ch)) {
      depth = Math.max(0, depth - 1);
      continue;
    }

    if (depth === 0 && (ch === '·' || ch === '•')) {
      separate(i);
      continue;
    }

    if (depth === 0 && ch === '.') {
      const next = src[i + 1];
      if (i === start || next === undefined || next === '.' || next === '·' || next === '•') {
        fail('malformedFormula', { formula: whole });
      }

      if (!digit(src[i - 1]) || !digit(next) || decimal) {
        separate(i);
        continue;
      }

      // A coefficient immediately after a separator is a numeric token.
      // Preserve legacy keyboard spellings like CuSO4.5H2O and CaSO4.0.5H2O.
      const coefficient = start > 0 && src.slice(start, numberStart).trim() === '';
      if (!coefficient && Number(src.slice(numberStart, i)) > 0) {
        waterSuffix.lastIndex = i + 1;
        fractionalAdduct.lastIndex = i + 1;
        if (waterSuffix.test(src) || fractionalAdduct.test(src)) {
          separate(i);
          continue;
        }
      }
      decimal = true;
    }
  }

  segments.push(src.slice(start).trim());
  if (segments.some((segment) => segment.length === 0)) {
    fail('malformedFormula', { formula: whole });
  }
  return segments;
}

/** Recursive-descent parser for one segment (no top-level hydrate dots). */
function parseSegmentRecursive(body: string, whole: string): Map<string, number> {
  let pos = 0;
  const len = body.length;

  const readSubscript = (): number => {
    const start = pos;
    let sawDigit = false;
    let sawDot = false;
    while (pos < len) {
      const ch = body[pos]!;
      if (ch >= '0' && ch <= '9') {
        sawDigit = true;
        pos++;
      } else if (ch === '.' && !sawDot && sawDigit && pos + 1 < len && /\d/.test(body[pos + 1]!)) {
        sawDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (!sawDigit) return 1;
    return parsePositiveNumber(body.slice(start, pos), whole);
  };

  const parseGroup = (expectedClose: string | null): Map<string, number> => {
    const counts = new Map<string, number>();
    let itemCount = 0;

    while (pos < len) {
      const ch = body[pos]!;

      if (expectedClose !== null && ch === expectedClose) {
        if (itemCount === 0) fail('emptyGroup', { formula: whole });
        pos++;
        return counts;
      }

      if (CLOSING_BRACKETS.has(ch)) {
        fail('unbalancedParens', { formula: whole });
      }

      if (Object.hasOwn(MATCHING_CLOSE, ch)) {
        const closeChar = MATCHING_CLOSE[ch]!;
        pos++;
        const inner = parseGroup(closeChar);
        const mult = readSubscript();
        for (const [el, n] of inner) {
          const nextVal = (counts.get(el) ?? 0) + n * mult;
          if (!Number.isFinite(nextVal) || nextVal > MAX_MULTIPLIER) {
            fail('malformedFormula', { formula: whole });
          }
          counts.set(el, nextVal);
        }
        itemCount++;
        continue;
      }

      if (ch >= 'A' && ch <= 'Z') {
        let sym = ch;
        pos++;
        if (pos < len && body[pos]! >= 'a' && body[pos]! <= 'z') {
          sym += body[pos]!;
          pos++;
        }
        if (!Object.hasOwn(ATOMIC_WEIGHTS, sym) && !Object.hasOwn(ISOTOPES, sym)) {
          fail('unknownElement', { element: sym, formula: whole });
        }
        const count = readSubscript();
        const nextVal = (counts.get(sym) ?? 0) + count;
        if (!Number.isFinite(nextVal) || nextVal > MAX_MULTIPLIER) {
          fail('malformedFormula', { formula: whole });
        }
        counts.set(sym, nextVal);
        itemCount++;
        continue;
      }

      fail('unexpectedChar', { char: ch, formula: whole });
    }

    if (expectedClose !== null) {
      fail('unbalancedParens', { formula: whole });
    }
    if (itemCount === 0) {
      fail('malformedFormula', { formula: whole });
    }
    return counts;
  };

  return parseGroup(null);
}

/**
 * Parse a chemical formula into element counts plus exact integer ionic charge.
 *
 * Supports nested `()`, `[]`, `{}` coordination brackets, hydrate dots (`·`/`.`),
 * fractional subscripts (`Fe0.95O`, `CaSO4·0.5H2O`), organic shorthands, deuterium
 * labels (`DMSO-d6`), ionic charges (`SO4^2-`, `MnO4-`, `Fe2+`, `Fe^2+`, `NH4+`,
 * `Cr2O7^2-`), and free electrons (`e-`, `e^-`).
 */
const FORMULA_CACHE_MAX = 256;
type FormulaCacheEntry = FormulaWithCharge & { notation: string };
const formulaCache = new Map<string, FormulaCacheEntry>();

function readParsedFormula(formula: string): FormulaCacheEntry {
  if (typeof formula !== 'string' || formula.trim().length === 0) {
    fail('formulaEmpty');
  }

  const trimmed = formula.trim();
  const cached = formulaCache.get(trimmed);
  if (cached !== undefined) return cached;
  if (/-d0+$/.test(trimmed)) fail('zeroSubscript', { formula: trimmed });
  const { formula: expanded, applied, deuterated } = expandShorthand(trimmed);
  const src = expanded.trim();
  if (src.length === 0) fail('formulaEmpty');

  const { body: neutralSrc, charge } = extractIonicCharge(src, src);

  // Free electron (`e-` / `e^-`) carries -1 charge and zero atoms.
  if (neutralSrc === '' && charge === -1) {
    if (deuterated > 0) fail('tooManyDeuteriums', { formula, asked: deuterated, available: 0 });
    return { elements: [], charge, notation: trimmed, ...(applied.length > 0 ? { expandedFrom: applied } : {}) };
  }

  if (/^\d/.test(neutralSrc)) {
    fail('formulaStartsWithDigit', { formula: src });
  }

  const rawSegments = splitHydrateSegments(neutralSrc, src);
  const totals = new Map<string, number>();

  for (let sIdx = 0; sIdx < rawSegments.length; sIdx++) {
    const segment = rawSegments[sIdx]!;
    let mult = 1;
    let segBody = segment;

    if (sIdx > 0) {
      const m = /^(\d+(?:\.\d+)?)/.exec(segment);
      if (m) {
        mult = parsePositiveNumber(m[1]!, src);
        segBody = segment.slice(m[1]!.length);
      }
    }

    if (segBody.length === 0) {
      fail('malformedFormula', { formula: src });
    }

    const counts = parseSegmentRecursive(segBody, src);
    for (const [el, n] of counts) {
      const nextVal = (totals.get(el) ?? 0) + n * mult;
      if (!Number.isFinite(nextVal) || nextVal > MAX_MULTIPLIER) {
        fail('malformedFormula', { formula: src });
      }
      totals.set(el, nextVal);
    }
  }

  if (deuterated > 0) {
    const hydrogens = totals.get('H') ?? 0;
    if (deuterated > hydrogens) {
      fail('tooManyDeuteriums', { formula, asked: deuterated, available: hydrogens });
    }
    const totalDeuterium = (totals.get('D') ?? 0) + deuterated;
    if (totalDeuterium > MAX_MULTIPLIER) fail('malformedFormula', { formula: src });
    if (deuterated === hydrogens) totals.delete('H');
    else totals.set('H', hydrogens - deuterated);
    totals.set('D', totalDeuterium);
  }

  const elements: FormulaAtom[] = [...totals.entries()].map(([element, count]) => ({ element, count }));
  const notation = rawSegments.length === 1 ? trimmed
    : rawSegments.join('·') + src.slice(neutralSrc.length) + (deuterated > 0 ? `-d${deuterated}` : '');
  const parsed: FormulaCacheEntry = {
    elements, charge, notation, ...(applied.length > 0 ? { expandedFrom: applied } : {}),
  };
  if (formulaCache.size >= FORMULA_CACHE_MAX) {
    const oldest = formulaCache.keys().next().value;
    if (oldest !== undefined) formulaCache.delete(oldest);
  }
  formulaCache.set(trimmed, parsed);
  return parsed;
}

export function parseFormulaWithCharge(formula: string): FormulaWithCharge {
  const { elements, charge, expandedFrom } = readParsedFormula(formula);
  return {
    elements: elements.map((atom) => ({ ...atom })),
    charge,
    ...(expandedFrom ? { expandedFrom: expandedFrom.map((item) => ({ ...item })) } : {}),
  };
}

/** Display valid adduct separators as middle dots while preserving decimal coefficients. */
export function formatFormulaNotation(formula: string): string {
  if (typeof formula !== 'string' || !/[.·•]/.test(formula)) return formula;
  try {
    return readParsedFormula(formula).notation;
  } catch {
    // Imported records may contain unrecognized or partially entered formulas.
    return formula;
  }
}

/**
 * Parse a chemical formula into an array of `{ element, count }`.
 *
 * Non-enumerable `expandedFrom` and `charge` (when non-zero) are attached for
 * backward compatibility with plain array assertions (`toEqual([{ element, count }])`).
 */
export function parseFormula(formula: string): ParsedFormula {
  const { elements, charge, expandedFrom } = parseFormulaWithCharge(formula);
  const result = elements as ParsedFormula;
  if (expandedFrom && expandedFrom.length > 0) {
    Object.defineProperty(result, 'expandedFrom', { value: expandedFrom, enumerable: false });
  }
  if (charge !== 0) {
    Object.defineProperty(result, 'charge', { value: charge, enumerable: false });
  }
  return result;
}

function atomicMassOf(element: string): number {
  if (Object.hasOwn(ISOTOPES, element)) {
    return ISOTOPES[element as 'D' | 'T'].mass;
  }
  if (!Object.hasOwn(ATOMIC_WEIGHTS, element)) {
    fail('unknownElement', { element });
  }
  return ATOMIC_WEIGHTS[element]!;
}

/** Molar mass in g/mol. */
export function molarMass(formula: string): number {
  return readParsedFormula(formula).elements.reduce(
    (sum, { element, count }) => sum + atomicMassOf(element) * count,
    0,
  );
}

export interface MolarMassTerm {
  readonly element: string;
  readonly count: number;
  readonly atomic: number;
  readonly contribution: number;
}

export interface MolarMassBreakdown {
  readonly terms: MolarMassTerm[];
  readonly total: number;
}

/** Term-by-term molar mass breakdown. */
export function molarMassBreakdown(formula: string): MolarMassBreakdown {
  const { elements: parts } = readParsedFormula(formula);
  const terms: MolarMassTerm[] = parts.map(({ element, count }) => {
    const atomic = atomicMassOf(element);
    return { element, count, atomic, contribution: atomic * count };
  });
  const total = terms.reduce((sum, t) => sum + t.contribution, 0);
  return { terms, total };
}

/* ==========================================================================
   Chemical Equation Parser & Exact BigInt Rational RREF Redox Balancer
   ========================================================================== */

const ARROW = /\s*(?:->|→|⇌|<=>|=>|=)\s*/;

export interface ParsedEquation {
  readonly reactants: string[];
  readonly products: string[];
}

/** Split one side of a chemical equation into species, preserving ionic `+` charges. */
function splitEquationSide(text: string, whole: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) fail('equationMalformed', { equation: whole });

  const tokens: string[] = [];
  let start = 0;
  let depth = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      continue;
    }
    if (CLOSING_BRACKETS.has(ch)) {
      depth = Math.max(0, depth - 1);
      continue;
    }

    if (depth === 0 && ch === '+') {
      if (i === 0) fail('equationMalformed', { equation: whole });
      const prev = trimmed[i - 1]!;
      const next = i + 1 < trimmed.length ? trimmed[i + 1]! : '';

      let isSeparator = false;
      if (/\s/.test(prev)) {
        // Space before `+`: always a species separator.
        isSeparator = true;
      } else if (prev === '^') {
        // Caret before `+` (`Fe^+2`, `H^+`): always an ionic charge sign.
        isSeparator = false;
      } else if (i === trimmed.length - 1) {
        // Attached trailing `+` (`Fe^2+`, `H+`, `NH4+`): ionic charge sign.
        isSeparator = false;
      } else if (/\s/.test(next)) {
        // Look ahead past whitespace: if the next non-space char is `+`, then THIS `+`
        // is an ionic charge (`Fe^2+ + MnO4^-`), otherwise it's a separator (`H2+ O2`).
        let k = i + 1;
        while (k < trimmed.length && /\s/.test(trimmed[k]!)) k++;
        isSeparator = k >= trimmed.length || trimmed[k] !== '+';
      } else if (next === '+') {
        // `Fe^2++MnO4^-`: first `+` is charge, second `+` is separator.
        isSeparator = false;
      } else {
        // `C3H8+O2`, `H2+O2`: compact unspaced species separator.
        isSeparator = true;
      }

      if (isSeparator) {
        const piece = trimmed.slice(start, i).trim();
        if (piece.length === 0) fail('equationMalformed', { equation: whole });
        tokens.push(piece);
        start = i + 1;
      }
    }
  }

  const lastPiece = trimmed.slice(start).trim();
  if (lastPiece.length === 0) fail('equationMalformed', { equation: whole });
  tokens.push(lastPiece);

  return tokens.map((s) => {
    const stripped = s.replace(/^\d+\s*/, '');
    if (stripped.length === 0) fail('equationMalformed', { equation: whole });
    return stripped;
  });
}

/** Split an equation into reactant and product species strings (stripping leading coefficients). */
export function parseEquation(equation: string): ParsedEquation {
  if (typeof equation !== 'string' || equation.trim().length === 0) {
    fail('equationMalformed', { equation: '' });
  }
  const src = equation.trim();
  const parts = src.split(ARROW);
  if (parts.length !== 2) fail('equationMalformed', { equation: src });
  return {
    reactants: splitEquationSide(parts[0]!, src),
    products: splitEquationSide(parts[1]!, src),
  };
}

interface BigFrac {
  readonly n: bigint;
  readonly d: bigint;
}

function absBig(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = absBig(a);
  let y = absBig(b);
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

function lcmBig(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  return absBig((a / gcdBig(a, b)) * b);
}

function frBig(num: bigint, den = 1n): BigFrac {
  if (den === 0n) throw new Error('divide by zero');
  if (num === 0n) return { n: 0n, d: 1n };
  const sign = den < 0n ? -1n : 1n;
  const n = sign * num;
  const d = sign * den;
  const g = gcdBig(n, d);
  return { n: n / g, d: d / g };
}

function subBig(a: BigFrac, b: BigFrac): BigFrac {
  return frBig(a.n * b.d - b.n * a.d, a.d * b.d);
}

function mulBig(a: BigFrac, b: BigFrac): BigFrac {
  return frBig(a.n * b.n, a.d * b.d);
}

function divBig(a: BigFrac, b: BigFrac): BigFrac {
  if (b.n === 0n) throw new Error('divide by zero');
  return frBig(a.n * b.d, a.d * b.n);
}

function numberToBigFrac(v: number): BigFrac {
  if (Number.isInteger(v)) return frBig(BigInt(v), 1n);
  // Convert finite decimal count (e.g. 0.95, 0.5) to exact reduced BigInt rational.
  const fixed = Number(v.toPrecision(12)).toString();
  const expIdx = fixed.indexOf('e');
  if (expIdx === -1) {
    const dot = fixed.indexOf('.');
    if (dot === -1) return frBig(BigInt(fixed), 1n);
    const decimals = fixed.length - dot - 1;
    const scale = 10n ** BigInt(decimals);
    const digits = BigInt(fixed.slice(0, dot) + fixed.slice(dot + 1));
    return frBig(digits, scale);
  }
  const scaled = Math.round(v * 1e9);
  return frBig(BigInt(scaled), 1000000000n);
}

/** Exact BigInt rational RREF null-space solver returning smallest positive integer vector. */
function nullSpaceBigInt(matrix: readonly (readonly BigFrac[])[], cols: number): number[] | null {
  const rows = matrix.length;
  const m: BigFrac[][] = matrix.map((row) => row.slice());
  const pivotOf = new Array<number>(cols).fill(-1);
  let r = 0;

  for (let c = 0; c < cols && r < rows; c++) {
    let pivot = -1;
    for (let i = r; i < rows; i++) {
      if (m[i]![c]!.n !== 0n) {
        pivot = i;
        break;
      }
    }
    if (pivot === -1) continue;
    const tmp = m[r]!;
    m[r] = m[pivot]!;
    m[pivot] = tmp;

    const pv = m[r]![c]!;
    for (let j = 0; j < cols; j++) m[r]![j] = divBig(m[r]![j]!, pv);
    for (let i = 0; i < rows; i++) {
      if (i === r || m[i]![c]!.n === 0n) continue;
      const factor = m[i]![c]!;
      for (let j = 0; j < cols; j++) {
        m[i]![j] = subBig(m[i]![j]!, mulBig(factor, m[r]![j]!));
      }
    }
    pivotOf[c] = r;
    r++;
  }

  const free: number[] = [];
  for (let c = 0; c < cols; c++) {
    if (pivotOf[c] === -1) free.push(c);
  }
  if (free.length !== 1) return null;

  const f = free[0]!;
  const x: BigFrac[] = new Array<BigFrac>(cols).fill(frBig(0n));
  x[f] = frBig(1n);
  for (let c = 0; c < cols; c++) {
    const pRow = pivotOf[c]!;
    if (pRow === -1) continue;
    const entry = m[pRow]![f]!;
    x[c] = frBig(-entry.n, entry.d);
  }

  let denLcm = 1n;
  for (const v of x) {
    if (v.n !== 0n) denLcm = lcmBig(denLcm, v.d);
  }
  let ints = x.map((v) => (v.n * denLcm) / v.d);
  const firstNonZero = ints.find((v) => v !== 0n);
  if (firstNonZero === undefined) return null;
  if (firstNonZero < 0n) ints = ints.map((v) => -v);

  let g = 0n;
  for (const v of ints) {
    if (v !== 0n) g = g === 0n ? absBig(v) : gcdBig(g, v);
  }
  if (g === 0n) return null;

  const reduced = ints.map((v) => v / g);
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  const out: number[] = [];
  for (const v of reduced) {
    if (v <= 0n || v > maxSafe) return null;
    out.push(Number(v));
  }
  return out;
}

export interface BalancedSpecies {
  readonly formula: string;
  readonly coefficient: number;
}

export interface BalancedElementRow {
  readonly element: string;
  readonly left: number;
  readonly right: number;
}

export interface BalanceEquationResult {
  readonly reactants: BalancedSpecies[];
  readonly products: BalancedSpecies[];
  readonly balanced: BalancedElementRow[];
  readonly equation: string;
  readonly chargeBalance?: { readonly left: number; readonly right: number };
}

/**
 * Balance a molecular or ionic redox chemical equation via exact BigInt rational RREF.
 * Automatically appends an explicit charge-conservation row whenever any species carries charge.
 */
export function balanceEquation({ equation }: { equation: string }): BalanceEquationResult {
  const { reactants, products } = parseEquation(equation);
  const species = [...reactants, ...products];

  const parsedSpecies = species.map((f) => parseFormulaWithCharge(f));
  const counts = parsedSpecies.map((p) => {
    const map = new Map<string, number>();
    for (const { element, count } of p.elements) map.set(element, count);
    return map;
  });
  const charges = parsedSpecies.map((p) => p.charge);
  const hasCharge = charges.some((q) => q !== 0);

  const elements = [...new Set(counts.flatMap((m) => [...m.keys()]))];
  if (elements.length === 0 && !hasCharge) fail('equationMalformed', { equation });

  const matrix: BigFrac[][] = elements.map((el) =>
    species.map((_, idx) => {
      const c = counts[idx]!.get(el) ?? 0;
      const signed = idx < reactants.length ? c : -c;
      return numberToBigFrac(signed);
    }),
  );

  if (hasCharge) {
    matrix.push(
      charges.map((q, idx) => frBig(BigInt(idx < reactants.length ? q : -q), 1n)),
    );
  }

  const ints = nullSpaceBigInt(matrix, species.length);
  if (!ints || ints.some((v) => v <= 0)) fail('cannotBalance', { equation });

  const wrap = (formulas: readonly string[], offset: number): BalancedSpecies[] =>
    formulas.map((formula, i) => ({ formula, coefficient: ints[offset + i]! }));

  const balanced: BalancedElementRow[] = elements.map((el) => ({
    element: el,
    left: species.reduce(
      (sum, _, idx) => (idx < reactants.length ? sum + (counts[idx]!.get(el) ?? 0) * ints[idx]! : sum),
      0,
    ),
    right: species.reduce(
      (sum, _, idx) => (idx >= reactants.length ? sum + (counts[idx]!.get(el) ?? 0) * ints[idx]! : sum),
      0,
    ),
  }));

  const wrappedReactants = wrap(reactants, 0);
  const wrappedProducts = wrap(products, reactants.length);
  const formattedEq = [
    wrappedReactants.map((s) => `${s.coefficient === 1 ? '' : s.coefficient}${s.formula}`).join(' + '),
    wrappedProducts.map((s) => `${s.coefficient === 1 ? '' : s.coefficient}${s.formula}`).join(' + '),
  ].join(' -> ');

  const result: BalanceEquationResult = {
    reactants: wrappedReactants,
    products: wrappedProducts,
    balanced,
    equation: formattedEq,
    ...(hasCharge
      ? {
          chargeBalance: {
            left: charges.reduce((s, q, idx) => (idx < reactants.length ? s + q * ints[idx]! : s), 0),
            right: charges.reduce((s, q, idx) => (idx >= reactants.length ? s + q * ints[idx]! : s), 0),
          },
        }
      : {}),
  };

  return result;
}

/* ==========================================================================
   Composition, Empirical Formula, Limiting Reagent & Yield Sweep
   ========================================================================== */

export interface PercentCompositionRow {
  readonly element: string;
  readonly count: number;
  readonly massG: number;
  readonly massPercent: number;
}

/** Mass percent of each element (or isotope) in a formula. */
export function percentComposition({ formula }: { formula: string }): PercentCompositionRow[] {
  const parsed = parseFormula(formula);
  const M = parsed.reduce((s, { element, count }) => s + atomicMassOf(element) * count, 0);
  return parsed.map(({ element, count }) => {
    const mass = atomicMassOf(element) * count;
    return { element, count, massG: mass, massPercent: (mass / M) * 100 };
  });
}

function gcdNum(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

export interface EmpiricalEntry {
  readonly element: string;
  readonly amount: number;
}

export interface EmpiricalFormulaResult {
  formula: string;
  readonly empiricalFormula: string;
  readonly molarMass: number;
  readonly ratios: Array<{ readonly element: string; readonly ratio: number }>;
  multiplier?: number;
  molecularFormula?: string;
  molecularMass?: number;
}

/** Empirical formula from mass or percent data, plus molecular formula when molar mass is supplied. */
export function empiricalFormula({
  entries,
  molarMassGmol,
}: {
  entries: readonly EmpiricalEntry[];
  molarMassGmol?: number | null;
}): EmpiricalFormulaResult {
  if (!Array.isArray(entries) || entries.length === 0) fail('componentsEmpty');
  for (const e of entries) {
    if (!Object.hasOwn(ATOMIC_WEIGHTS, e.element)) fail('unknownElement', { element: e.element });
    requirePositive(e.amount, e.element);
  }

  const moles = entries.map((e) => ({ element: e.element, mol: e.amount / ATOMIC_WEIGHTS[e.element]! }));
  const minMol = arrayMin(moles.map((m) => m.mol));
  const ratios = moles.map((m) => ({ element: m.element, ratio: m.mol / minMol }));

  const scale = ratios.map((r) => {
    for (let k = 1; k <= 12; k++) {
      if (Math.abs(r.ratio * k - Math.round(r.ratio * k)) < 0.08) {
        return { ...r, k, rounded: Math.round(r.ratio * k) };
      }
    }
    return { ...r, k: 1, rounded: Math.round(r.ratio) };
  });

  const mult = scale.reduce((acc, r) => (acc * r.k) / (gcdNum(acc, r.k) || 1), 1);
  const subscripts = scale.map((r) => ({ element: r.element, count: r.rounded * (mult / r.k) }));
  const g = subscripts.reduce((acc, s) => gcdNum(acc, s.count), 0) || 1;

  const format = (parts: readonly { element: string; count: number }[]): string =>
    parts.map(({ element, count }) => `${element}${count === 1 ? '' : count}`).join('');

  const empirical = format(subscripts.map((s) => ({ ...s, count: s.count / g })));
  const empiricalMass = subscripts.reduce(
    (s, x) => s + (ATOMIC_WEIGHTS[x.element]! * x.count) / g,
    0,
  );

  const out: EmpiricalFormulaResult = {
    formula: empirical,
    empiricalFormula: empirical,
    molarMass: empiricalMass,
    ratios,
  };

  if (molarMassGmol !== undefined && molarMassGmol !== null) {
    requirePositive(molarMassGmol, 'molarMass');
    const n = Math.round(molarMassGmol / empiricalMass);
    if (n < 1) fail('molarMassTooSmall', { molarMass: molarMassGmol, empirical: empiricalMass });
    out.multiplier = n;
    out.molecularFormula = format(subscripts.map((s) => ({ ...s, count: (s.count / g) * n })));
    out.formula = out.molecularFormula;
    out.molecularMass = empiricalMass * n;
  }

  return out;
}

const MOLE_TO_MOL: Readonly<Record<string, number>> = Object.freeze({
  mol: 1,
  mmol: 1e-3,
  umol: 1e-6,
  'µmol': 1e-6,
  'μmol': 1e-6,
  nmol: 1e-9,
});

function amountToMoles(formula: string, amount: number, unit: string): number {
  requirePositive(amount, formula);
  if (Object.hasOwn(MOLE_TO_MOL, unit)) {
    return amount * MOLE_TO_MOL[unit]!;
  }
  // Convert any supported mass unit (g, mg, kg, ug, ...) to grams before dividing by MW.
  const grams = massToGrams(amount, unit);
  return grams / molarMass(formula);
}

export interface ReagentAmountInput {
  readonly formula: string;
  readonly amount: number;
  readonly unit: string;
}

export interface LimitingReagentResult {
  readonly limiting: string;
  readonly extent: number;
  readonly reactants: Array<{ readonly formula: string; readonly coefficient: number; readonly extent: number }>;
  readonly excess: Array<{ readonly formula: string; readonly molesLeft: number; readonly massG: number }>;
  readonly products: Array<{
    readonly formula: string;
    readonly coefficient: number;
    readonly molarMass: number;
    readonly moles: number;
    readonly massG: number;
  }>;
  percentYield?: number;
}

/**
 * Limiting reagent, theoretical yield, and leftover excess.
 * Properly converts mass units (`mg`, `g`, `kg`, `ug`, ...) via `massToGrams`
 * before dividing by molar mass.
 */
export function limitingReagent({
  equation,
  amounts,
  yieldOf,
  actualG,
}: {
  equation: string;
  amounts: readonly ReagentAmountInput[];
  yieldOf?: string | null;
  actualG?: number;
}): LimitingReagentResult {
  const { reactants } = parseEquation(equation);
  if (!Array.isArray(amounts) || amounts.length === 0) fail('componentsEmpty');

  const balanced = balanceEquation({ equation });
  const coeffOf = new Map(balanced.reactants.map((s) => [s.formula, s.coefficient]));

  const supplied = new Map<string, number>();
  for (const a of amounts) {
    if (!coeffOf.has(a.formula)) fail('notAReactant', { formula: a.formula });
    supplied.set(a.formula, amountToMoles(a.formula, a.amount, a.unit));
  }
  for (const r of reactants) {
    if (!supplied.has(r)) fail('amountMissing', { formula: r });
  }

  const extents = balanced.reactants.map((s) => ({
    formula: s.formula,
    coefficient: s.coefficient,
    extent: supplied.get(s.formula)! / s.coefficient,
  }));
  const winner = extents.reduce((a, b) => (b.extent < a.extent ? b : a));
  const extent = winner.extent;

  const excess = extents
    .filter((e) => e.formula !== winner.formula)
    .map((e) => {
      const c = coeffOf.get(e.formula)!;
      const molesLeft = supplied.get(e.formula)! - c * extent;
      return { formula: e.formula, molesLeft, massG: molesLeft * molarMass(e.formula) };
    })
    .filter((e) => e.molesLeft > 1e-9);

  const productRows = balanced.products.map((s) => {
    const mw = molarMass(s.formula);
    return {
      formula: s.formula,
      coefficient: s.coefficient,
      molarMass: mw,
      moles: s.coefficient * extent,
      massG: s.coefficient * extent * mw,
    };
  });

  const out: LimitingReagentResult = {
    limiting: winner.formula,
    extent,
    reactants: extents,
    excess,
    products: productRows,
  };

  if (yieldOf !== undefined && yieldOf !== null) {
    const row = productRows.find((p) => p.formula === yieldOf);
    if (!row) fail('notAProduct', { formula: yieldOf });
    requirePositive(actualG, 'actual');
    out.percentYield = (actualG / row.massG) * 100;
  }

  return out;
}

export interface YieldSweepPoint {
  readonly molesVary: number;
  readonly extent: number;
  readonly molesProduct: number;
  readonly massProduct: number;
  readonly limiting: string | null;
}

export interface YieldSweepResult {
  readonly points: YieldSweepPoint[];
  readonly varyOf: string;
  readonly yieldOf: string;
  readonly cornerMoles: number;
  readonly cornerRatio: number;
  readonly maxMassProduct: number;
  readonly productMolarMass: number;
}

/** Product yield as one reactant's supply is varied while holding the others fixed. */
export function yieldSweep({
  equation,
  amounts,
  varyOf,
  yieldOf,
  steps = 60,
}: {
  equation: string;
  amounts: readonly ReagentAmountInput[];
  varyOf: string;
  yieldOf: string;
  steps?: number;
}): YieldSweepResult {
  const { reactants } = parseEquation(equation);
  if (!reactants.includes(varyOf)) fail('notAReactant', { formula: varyOf });

  const balanced = balanceEquation({ equation });
  const coeffOf = new Map(balanced.reactants.map((s) => [s.formula, s.coefficient]));
  const product = balanced.products.find((s) => s.formula === yieldOf);
  if (!product) fail('notAProduct', { formula: yieldOf });

  const fixed = new Map<string, number>();
  for (const a of amounts) {
    if (a.formula === varyOf) continue;
    if (!coeffOf.has(a.formula)) fail('notAReactant', { formula: a.formula });
    fixed.set(a.formula, amountToMoles(a.formula, a.amount, a.unit));
  }

  let ceiling = Infinity;
  for (const [formula, moles] of fixed) {
    ceiling = Math.min(ceiling, moles / coeffOf.get(formula)!);
  }
  if (!Number.isFinite(ceiling)) fail('amountMissing', { formula: varyOf });

  const varyCoeff = coeffOf.get(varyOf)!;
  const prodMw = molarMass(yieldOf);
  const ratioAtCorner = ceiling * varyCoeff;
  const xMax = ratioAtCorner * 2;
  const points: YieldSweepPoint[] = [];

  for (let k = 0; k <= steps; k++) {
    const moles = (xMax * k) / steps;
    const extent = Math.min(moles / varyCoeff, ceiling);
    points.push({
      molesVary: moles,
      extent,
      molesProduct: product.coefficient * extent,
      massProduct: product.coefficient * extent * prodMw,
      limiting: moles / varyCoeff < ceiling ? varyOf : null,
    });
  }

  return {
    points,
    varyOf,
    yieldOf,
    cornerMoles: ratioAtCorner,
    cornerRatio: varyCoeff,
    maxMassProduct: product.coefficient * ceiling * prodMw,
    productMolarMass: prodMw,
  };
}

/* ==========================================================================
   Organic Synthesis Stoichiometry & Equivalents Table
   ========================================================================== */

const STOICH_UNITS = new Set(['g', 'mg', 'mmol', 'mol']);
const STOICH_REAGENT_STATES = new Set(['solid', 'liquid', 'solution']);
const STOICH_LIMITING_STATES = new Set(['solid', 'liquid']);
const MAX_PIPETTE_UL = 5000;
const CATALYTIC_EQ_THRESHOLD = 0.5;

export interface StoichLimitingInput {
  readonly name?: string;
  readonly formula?: string | null;
  readonly mw?: number | string | null;
  readonly amount: number;
  readonly amountUnit: string;
  readonly state?: string;
  readonly purityPct?: number;
  readonly densityGml?: number | null;
}

export interface StoichReagentInput {
  readonly id?: string;
  readonly name?: string;
  readonly formula?: string | null;
  readonly mw?: number | string | null;
  readonly eq: number;
  readonly state?: string;
  readonly purityPct?: number;
  readonly densityGml?: number;
  readonly molarityM?: number;
}

export interface StoichProductInput {
  readonly name?: string;
  readonly formula?: string | null;
  readonly mw?: number | string | null;
  readonly eq?: number;
  readonly actualMassG?: number | null;
}

export interface StoichTableOptions {
  readonly scale?: number;
  readonly limiting: StoichLimitingInput;
  readonly reagents?: readonly StoichReagentInput[];
  readonly product?: StoichProductInput | null;
  readonly activePipettes?: readonly string[];
}

export interface StoichLimitingRow {
  readonly name: string;
  readonly formula: string | null;
  readonly mw: number;
  readonly eq: number;
  readonly state: string;
  readonly purityPct: number;
  readonly densityGml: number | null;
  readonly amount: number;
  readonly amountUnit: string;
  readonly mmol: number;
  readonly pureMassG: number;
  readonly grossMassG: number;
  readonly volumeMl: number | null;
  readonly volumeUl: number | null;
  readonly pipette: PipetteTransferPlan | null;
}

export interface StoichReagentRow {
  readonly id?: string;
  readonly name: string;
  readonly formula: string | null;
  readonly mw: number | null;
  readonly eq: number;
  readonly state: string;
  readonly purityPct: number | null;
  readonly densityGml: number | null;
  readonly molarityM: number | null;
  readonly mmol: number;
  readonly pureMassG: number | null;
  readonly grossMassG: number | null;
  readonly volumeMl: number | null;
  readonly volumeUl: number | null;
  readonly pipette: PipetteTransferPlan | null;
}

export interface StoichProductResult {
  readonly name: string;
  readonly formula: string | null;
  readonly mw: number;
  readonly eq: number;
  readonly theoreticalMmol: number;
  readonly theoreticalMassG: number;
  readonly actualMassG: number | null;
  readonly yieldPct: number | null;
  readonly atomEconomyPct: number | null;
}

export interface StoichWorkedEntry {
  readonly term: string;
  readonly value: string;
  readonly detail: string;
}

export interface StoichTableResult {
  readonly scale: number;
  readonly limiting: StoichLimitingRow;
  readonly reagents: StoichReagentRow[];
  readonly product: StoichProductResult | null;
  readonly worked: StoichWorkedEntry[];
}

function resolveOptionalMw(
  item: { readonly mw?: number | string | null; readonly formula?: string | null } | null | undefined,
  required: true,
): number;
function resolveOptionalMw(
  item: { readonly mw?: number | string | null; readonly formula?: string | null } | null | undefined,
  required: false,
): number | null;
function resolveOptionalMw(
  item: { readonly mw?: number | string | null; readonly formula?: string | null } | null | undefined,
  required: boolean,
): number | null {
  const { mw, formula } = item ?? {};
  if (mw !== undefined && mw !== null && mw !== '') {
    requirePositive(mw, 'mw');
    return mw;
  }
  if (typeof formula === 'string' && formula.trim().length > 0) {
    return molarMass(formula);
  }
  if (required) fail('formulaEmpty');
  return null;
}

function validatePurityPct(purityPct = 100): number {
  requirePositive(purityPct, 'purityPct');
  if (purityPct > 100) fail('percentOutOfRange', { percent: purityPct });
  return purityPct;
}

function attachPipette(
  volumeUl: number | null,
  activePipettes: readonly string[],
): PipetteTransferPlan | null {
  if (volumeUl !== null && volumeUl > 0 && volumeUl <= MAX_PIPETTE_UL) {
    return planPipetteTransfer(volumeUl, activePipettes);
  }
  return null;
}

/** Organic synthesis stoichiometry & equivalents table with purity, density, pipette plans, yield, and atom economy. */
export function stoichiometryTable(params: StoichTableOptions = {} as StoichTableOptions): StoichTableResult {
  const {
    scale = 1,
    limiting,
    reagents = [],
    product,
    activePipettes = DEFAULT_ACTIVE_PIPETTES,
  } = params;

  requirePositive(scale, 'scale');
  if (!limiting || typeof limiting !== 'object') fail('componentsEmpty');
  if (!Array.isArray(reagents)) fail('mustBeFinite', { name: 'reagents' });

  const limUnit = limiting.amountUnit;
  if (!STOICH_UNITS.has(limUnit)) fail('unknownUnit', { unit: limUnit });
  requirePositive(limiting.amount, 'amount');
  const limPurity = validatePurityPct(limiting.purityPct ?? 100);
  const limState = limiting.state ?? 'solid';
  if (!STOICH_LIMITING_STATES.has(limState)) fail('unknownUnit', { unit: limState });
  const limMw = resolveOptionalMw(limiting, true);

  let limMmol: number;
  let limPureMassG: number;
  let limGrossMassG: number;
  if (limUnit === 'g') {
    limGrossMassG = limiting.amount * scale;
    limPureMassG = limGrossMassG * (limPurity / 100);
    limMmol = (limPureMassG / limMw) * 1000;
  } else if (limUnit === 'mg') {
    limGrossMassG = (limiting.amount / 1000) * scale;
    limPureMassG = limGrossMassG * (limPurity / 100);
    limMmol = (limPureMassG / limMw) * 1000;
  } else if (limUnit === 'mmol') {
    limMmol = limiting.amount * scale;
    limPureMassG = (limMmol / 1000) * limMw;
    limGrossMassG = limPureMassG / (limPurity / 100);
  } else {
    limMmol = limiting.amount * 1000 * scale;
    limPureMassG = (limMmol / 1000) * limMw;
    limGrossMassG = limPureMassG / (limPurity / 100);
  }

  let limDensity: number | null = null;
  let limVolumeMl: number | null = null;
  let limVolumeUl: number | null = null;
  if (
    limState === 'liquid'
    && typeof limiting.densityGml === 'number'
    && Number.isFinite(limiting.densityGml)
    && limiting.densityGml > 0
  ) {
    limDensity = limiting.densityGml;
    limVolumeMl = limGrossMassG / limDensity;
    limVolumeUl = limVolumeMl * 1000;
  }

  const limitingRow: StoichLimitingRow = {
    name: limiting.name ?? limiting.formula ?? '',
    formula: limiting.formula ?? null,
    mw: limMw,
    eq: 1,
    state: limState,
    purityPct: limPurity,
    densityGml: limDensity,
    amount: limiting.amount,
    amountUnit: limUnit,
    mmol: limMmol,
    pureMassG: limPureMassG,
    grossMassG: limGrossMassG,
    volumeMl: limVolumeMl,
    volumeUl: limVolumeUl,
    pipette: attachPipette(limVolumeUl, activePipettes),
  };

  const worked: StoichWorkedEntry[] = [
    {
      term: limitingRow.name || 'Limiting',
      value: `${limMmol.toFixed(3)} mmol`,
      detail: `MW ${limMw.toFixed(2)} g/mol, scale ${scale}x, gross ${limGrossMassG.toFixed(4)} g${limVolumeMl !== null ? `, ${limVolumeMl.toFixed(3)} mL` : ''}`,
    },
  ];

  const reagentRows: StoichReagentRow[] = reagents.map((r, idx) => {
    if (!r || typeof r !== 'object') fail('componentsEmpty');
    requirePositive(r.eq, 'eq');
    const state = r.state ?? 'solid';
    if (!STOICH_REAGENT_STATES.has(state)) fail('unknownUnit', { unit: state });
    const mmol = limMmol * r.eq;

    let mw: number | null = null;
    let purityPct: number | null = null;
    let densityGml: number | null = null;
    let molarityM: number | null = null;
    let pureMassG: number | null = null;
    let grossMassG: number | null = null;
    let volumeMl: number | null = null;
    let volumeUl: number | null = null;

    if (state === 'solution') {
      requirePositive(r.molarityM, 'molarityM');
      const mVal = r.molarityM;
      molarityM = mVal;
      mw = resolveOptionalMw(r, false);
      volumeMl = mmol / mVal;
      volumeUl = volumeMl * 1000;
      pureMassG = mw !== null ? (mmol / 1000) * mw : null;
      grossMassG = null;
    } else {
      mw = resolveOptionalMw(r, true);
      purityPct = validatePurityPct(r.purityPct ?? 100);
      pureMassG = (mmol / 1000) * mw;
      grossMassG = pureMassG / (purityPct / 100);
      if (state === 'liquid') {
        requirePositive(r.densityGml, 'densityGml');
        const dVal = r.densityGml;
        densityGml = dVal;
        volumeMl = grossMassG / dVal;
        volumeUl = volumeMl * 1000;
      }
    }

    const row: StoichReagentRow = {
      ...(r.id !== undefined ? { id: r.id } : {}),
      name: r.name ?? r.formula ?? '',
      formula: r.formula ?? null,
      mw,
      eq: r.eq,
      state,
      purityPct,
      densityGml,
      molarityM,
      mmol,
      pureMassG,
      grossMassG,
      volumeMl,
      volumeUl,
      pipette: attachPipette(volumeUl, activePipettes),
    };

    worked.push({
      term: row.name || `Reagent ${idx + 1}`,
      value: volumeMl !== null ? `${volumeMl.toFixed(3)} mL` : `${grossMassG!.toFixed(4)} g`,
      detail: `${r.eq} eq = ${mmol.toFixed(3)} mmol${row.pipette ? ` (${row.pipette.pipette.id}: ${row.pipette.dialedUl} uL)` : ''}`,
    });

    return row;
  });

  let productResult: StoichProductResult | null = null;
  if (product !== undefined && product !== null) {
    if (typeof product !== 'object') fail('mustBeFinite', { name: 'product' });
    const prodEq = product.eq ?? 1;
    requirePositive(prodEq, 'eq');
    const prodMw = resolveOptionalMw(product, true);
    const theoreticalMmol = limMmol * prodEq;
    const theoreticalMassG = (theoreticalMmol / 1000) * prodMw;

    let actualMassG: number | null = null;
    let yieldPct: number | null = null;
    if (
      typeof product.actualMassG === 'number'
      && Number.isFinite(product.actualMassG)
      && product.actualMassG >= 0
    ) {
      actualMassG = product.actualMassG;
      yieldPct = (actualMassG / theoreticalMassG) * 100;
    }

    const nonCatalytic = reagentRows.filter((r) => r.eq >= CATALYTIC_EQ_THRESHOLD);
    let atomEconomyPct: number | null = null;
    if (nonCatalytic.every((r) => r.mw !== null && r.mw > 0)) {
      const totalReactantMw = limMw + nonCatalytic.reduce((sum, r) => sum + r.mw! * r.eq, 0);
      atomEconomyPct = ((prodMw * prodEq) / totalReactantMw) * 100;
    }

    productResult = {
      name: product.name ?? product.formula ?? '',
      formula: product.formula ?? null,
      mw: prodMw,
      eq: prodEq,
      theoreticalMmol,
      theoreticalMassG,
      actualMassG,
      yieldPct,
      atomEconomyPct,
    };

    worked.push({
      term: productResult.name || 'Product',
      value: `${theoreticalMassG.toFixed(4)} g`,
      detail: `${theoreticalMmol.toFixed(3)} mmol theoretical${yieldPct !== null ? `, yield ${yieldPct.toFixed(1)}%` : ''}${atomEconomyPct !== null ? `, AE ${atomEconomyPct.toFixed(1)}%` : ''}`,
    });
  }

  return { scale, limiting: limitingRow, reagents: reagentRows, product: productResult, worked };
}

/* ==========================================================================
   Declarative Formula Registry (migrated from src/calc/data/formulas.mjs)
   ========================================================================== */

export interface FormulaField {
  readonly key: string;
  readonly type: 'number' | 'text' | 'select';
  readonly unit: string | null;
  readonly required?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly options?: string;
  readonly expr?: boolean;
}

export interface FormulaOutput {
  readonly key: string;
  readonly unit: string | null;
  readonly trace?: boolean;
}

export interface FormulaSpec {
  readonly id: string;
  readonly module?: string;
  readonly equation: string;
  readonly source: string;
  readonly assumptions: readonly string[];
  readonly inputs: readonly FormulaField[];
  readonly outputs: readonly FormulaOutput[];
}

export const FORMULAS: readonly FormulaSpec[] = [
  {
    id: 'weigh',
    module: 'aqueous.ts',
    equation: 'm = c · V · M',
    source: 'Definition of molarity, c = n/V, rearranged. Molar masses are the '
      + 'IUPAC 2021 standard atomic weights, summed over the formula unit.',
    assumptions: [
      'The solid is the pure anhydrous substance — a hydrate needs its water of crystallisation added to M.',
      'Volumetric glassware is used at its calibration temperature (20 °C).',
    ],
    inputs: [
      { key: 'formula', type: 'text', unit: null, required: true },
      { key: 'targetMolarity', type: 'number', unit: 'molarity', required: true, min: 0, expr: true },
      { key: 'targetVolumeMl', type: 'number', unit: 'volume', required: true, min: 0, expr: true },
    ],
    outputs: [
      { key: 'massG', unit: 'mass' },
      { key: 'molarMass', unit: 'molarMass' },
      { key: 'moles', unit: 'amount' },
    ],
  },
  {
    id: 'dilute',
    module: 'aqueous.ts',
    equation: 'c₁V₁ = c₂V₂',
    source: 'Conservation of solute: the amount of solute is unchanged by adding '
      + 'solvent, so the product of concentration and volume is invariant.',
    assumptions: [
      'Volumes are additive — true for dilute aqueous solutions, not for ethanol/water or other non-ideal mixtures.',
      'The stock concentration is accurate; this does not standardise it.',
    ],
    inputs: [
      { key: 'stockMolarity', type: 'number', unit: 'molarity', required: true, min: 0, expr: true },
      { key: 'targetMolarity', type: 'number', unit: 'molarity', required: true, min: 0, expr: true },
      { key: 'targetVolumeMl', type: 'number', unit: 'volume', required: true, min: 0, expr: true },
    ],
    outputs: [
      { key: 'stockVolumeMl', unit: 'volume' },
      { key: 'diluentVolumeMl', unit: 'volume' },
      { key: 'dilutionFactor', unit: null },
    ],
  },
  {
    id: 'series',
    module: 'aqueous.ts',
    equation: 'Cₙ = C₀ / fⁿ',
    source: 'Repeated dilution: each step divides the concentration by the same '
      + 'factor, so n steps divide by f to the n.',
    assumptions: [
      'Every step uses the same dilution factor.',
      'Each tube is mixed before the next transfer is taken.',
    ],
    inputs: [
      { key: 'stockConc', type: 'number', unit: 'molarity', required: true, min: 0 },
      { key: 'factor', type: 'number', unit: null, required: true, min: 1 },
      { key: 'steps', type: 'number', unit: null, required: true, min: 1, max: 20 },
      { key: 'stepVolumeMl', type: 'number', unit: 'volume', required: true, min: 0 },
    ],
    outputs: [{ key: 'series', unit: null }],
  },
  {
    id: 'percent',
    module: 'aqueous.ts',
    equation: 'm = %w/v · V / 100',
    source: 'Definition of weight-by-volume percent: grams of solute per 100 mL of solution.',
    assumptions: [
      '%w/v is grams per 100 mL of final solution, not per 100 mL of solvent.',
      'For %w/w a density is needed, which this screen does not ask for.',
    ],
    inputs: [
      { key: 'percent', type: 'number', unit: null, required: true, min: 0, max: 100 },
      { key: 'volumeMl', type: 'number', unit: 'volume', required: true, min: 0, expr: true },
    ],
    outputs: [{ key: 'massG', unit: 'mass' }],
  },
  {
    id: 'reagent',
    module: 'aqueous.ts',
    equation: 'c = 10 · ρ · w / M',
    source: 'Concentrated-reagent molarity from the bottle label: density, mass '
      + 'fraction and molar mass. The factor 10 converts %w/w and g/mL into mol/L.',
    assumptions: [
      'The assay and density are the label values at 20 °C. Both drift as the bottle is opened and absorbs water or loses volatile solute.',
      'The bottle is not assumed to be freshly opened.',
    ],
    inputs: [
      { key: 'formula', type: 'text', unit: null, required: true },
      { key: 'percent', type: 'number', unit: null, required: true, min: 0, max: 100 },
      { key: 'density', type: 'number', unit: 'massConcentration', required: true, min: 0 },
    ],
    outputs: [
      { key: 'molarity', unit: 'molarity' },
      { key: 'molarMass', unit: 'molarMass' },
      { key: 'molality', unit: 'molality' },
    ],
  },
  {
    id: 'ph',
    module: 'aqueous.ts',
    equation: 'pH = ½(pKa − lg c)',
    source: 'Weak-acid dissociation with the autoionisation of water neglected. '
      + 'The exact form solves a quadratic in [H⁺].',
    assumptions: [
      'The acid is weak and monoprotic, and c is far above Ka so that the amount dissociated is negligible against the total.',
      "Water's own contribution is ignored, which fails below about 1 µM.",
      'Activity coefficients are taken as 1 — the ionic strength is not asked for.',
    ],
    inputs: [
      { key: 'kind', type: 'select', unit: null, required: true, options: 'PH_KINDS' },
      { key: 'pk', type: 'number', unit: null, required: true },
      { key: 'conc', type: 'number', unit: 'molarity', required: true, min: 0, expr: true },
    ],
    outputs: [{ key: 'ph', unit: null }],
  },
  {
    id: 'buffer',
    module: 'aqueous.ts',
    equation: 'pH = pKa + lg([A⁻]/[HA])',
    source: 'Henderson–Hasselbalch, from the acid dissociation equilibrium with [H⁺] solved for.',
    assumptions: [
      'The ratio of concentrations equals the ratio of amounts, which holds because both species are in the same volume.',
      "Activities are replaced by concentrations — poor above about 0.1 M, where a buffer's real pH can differ by 0.1 or more.",
      'The buffer capacity is finite: pH moves as strong acid or base is added.',
    ],
    inputs: [
      { key: 'pKa', type: 'number', unit: null, required: true },
      { key: 'targetPh', type: 'number', unit: null, required: true, min: 0, max: 14 },
      { key: 'acidConc', type: 'number', unit: 'molarity', required: true, min: 0 },
    ],
    outputs: [
      { key: 'baseConc', unit: 'molarity' },
      { key: 'ratio', unit: null },
    ],
  },
  {
    id: 'spectro',
    module: 'spectro-calib.ts',
    equation: 'A = ε · c · l',
    source: "Beer–Lambert law, with ε from the user's own calibration rather "
      + 'than a table, because ε is instrument- and wavelength-specific.',
    assumptions: [
      'The solution is dilute enough that the absorptivity is independent of concentration — above about A = 1.0 the calibration bends.',
      'The analyte is the only species absorbing at the chosen wavelength.',
      'The solvent blank has been subtracted.',
    ],
    inputs: [
      { key: 'mode', type: 'select', unit: null, required: true, options: 'SPECTRO_MODES' },
      { key: 'epsilon', type: 'number', unit: null, min: 0 },
      { key: 'conc', type: 'number', unit: 'molarity', min: 0, expr: true },
      { key: 'absorbance', type: 'number', unit: null, min: 0 },
      { key: 'pathCm', type: 'number', unit: 'length', min: 0 },
      { key: 'ptsText', type: 'text', unit: null },
      { key: 'reading', type: 'number', unit: null, min: 0 },
    ],
    outputs: [
      { key: 'abs', unit: null },
      { key: 'fit', unit: null, trace: true },
      { key: 'pred', unit: null, trace: true },
    ],
  },
  {
    id: 'curve',
    module: 'spectro-calib.ts',
    equation: 'A = k·c + b',
    source: 'Least-squares regression of the calibration standards. The '
      + 'concentration of an unknown is read back by inverting the fit.',
    assumptions: [
      'The relationship is linear over the calibrated range — the fit is not evidence of that, and the residuals should be inspected.',
      'The unknown lies inside the calibrated range. Extrapolation past the highest standard is not supported by the data.',
    ],
    inputs: [
      { key: 'ptsText', type: 'text', unit: null, required: true },
      { key: 'reading', type: 'number', unit: null, required: true, min: 0 },
    ],
    outputs: [
      { key: 'fit', unit: null },
      { key: 'pred', unit: null },
    ],
  },
  {
    id: 'titrationCurve',
    module: 'equilibrium.ts',
    equation: 'pH = f(V) by exact charge balance',
    source: 'The full charge-balance expression, solved for [H⁺] at each added '
      + 'volume rather than using the Henderson–Hasselbalch approximation, so '
      + 'the curve is correct through the equivalence point where that '
      + 'approximation fails completely.',
    assumptions: [
      'The titrant is a strong base and the analyte a weak monoprotic acid.',
      'Activity coefficients are 1; CO₂ uptake is ignored.',
      'The equivalence point is the steepest part of the curve, not pH 7.',
    ],
    inputs: [
      { key: 'pKa', type: 'number', unit: null, required: true },
      { key: 'analyteConc', type: 'number', unit: 'molarity', required: true, min: 0 },
      { key: 'analyteVolumeMl', type: 'number', unit: 'volume', required: true, min: 0 },
      { key: 'titrantConc', type: 'number', unit: 'molarity', required: true, min: 0 },
    ],
    outputs: [
      { key: 'equivalenceMl', unit: 'volume' },
      { key: 'equivalencePh', unit: null },
    ],
  },
  {
    id: 'lab',
    module: 'molbio.ts',
    equation: 'c = n / V,  n = m / M',
    source: 'Definitional relationships between mass, amount, volume and '
      + 'concentration, solved for whichever the user leaves blank.',
    assumptions: [
      'One unknown at a time: the others must be supplied.',
      'The volume is the final solution volume, not the solvent added.',
    ],
    inputs: [
      { key: 'formula', type: 'text', unit: null },
      { key: 'massG', type: 'number', unit: 'mass', min: 0, expr: true },
      { key: 'moles', type: 'number', unit: 'amount', min: 0, expr: true },
      { key: 'volumeMl', type: 'number', unit: 'volume', min: 0, expr: true },
      { key: 'molarity', type: 'number', unit: 'molarity', min: 0, expr: true },
    ],
    outputs: [
      { key: 'massG', unit: 'mass' },
      { key: 'moles', unit: 'amount' },
      { key: 'molarity', unit: 'molarity' },
      { key: 'molarMass', unit: 'molarMass' },
    ],
  },
  {
    id: 'colligative',
    module: 'physical-electro.ts',
    equation: 'ΔTb = i·Kb·m   ΔTf = i·Kf·m   Π = i·c·R·T',
    source: 'The colligative laws. Kb and Kf are tabulated per solvent; R is '
      + '0.08205736608096 L·atm·mol⁻¹·K⁻¹ (CODATA 2018).',
    assumptions: [
      'The solution is ideal and dilute. Above about 0.5 mol/kg the computed shift is optimistic and the screen says so.',
      'i is the number of particles one formula unit gives — 2 for NaCl, 3 for CaCl₂, 1 for a non-electrolyte. Using 1 for a salt halves the answer.',
      'Ion pairing reduces the real i below its nominal value.',
    ],
    inputs: [
      { key: 'mode', type: 'select', unit: null, required: true, options: 'COLLIGATIVE_MODES' },
      { key: 'solvent', type: 'select', unit: null, options: 'SOLVENTS' },
      { key: 'molality', type: 'number', unit: 'molality', min: 0, expr: true },
      { key: 'molarity', type: 'number', unit: 'molarity', min: 0, expr: true },
      { key: 'i', type: 'number', unit: null, min: 0 },
      { key: 'tempC', type: 'number', unit: 'temperature', min: -273 },
      { key: 'massG', type: 'number', unit: 'mass', min: 0, expr: true },
      { key: 'solventKg', type: 'number', unit: 'mass', min: 0, expr: true },
    ],
    outputs: [
      { key: 'deltaTf', unit: null },
      { key: 'deltaTb', unit: null },
      { key: 'atm', unit: 'pressure' },
      { key: 'kPa', unit: 'pressure' },
      { key: 'osmolarity', unit: 'molarity' },
      { key: 'molarMass', unit: 'molarMass' },
    ],
  },
  {
    id: 'reaction',
    module: 'formula.ts',
    equation: 'n = m / M,  limiting reagent by smallest n/coefficient',
    source: 'Conservation of mass and the balanced equation. The balancer solves '
      + 'the null space of the element-by-species matrix.',
    assumptions: [
      'The reaction goes to completion and the equation is the only one occurring.',
      'Coefficients are the smallest integer ratio; the balancer does not judge whether the reaction is real or favourable.',
      'No side products, no equilibria, no catalytic cycles.',
    ],
    inputs: [
      { key: 'equation', type: 'text', unit: null, required: true },
      { key: 'formula', type: 'text', unit: null },
      { key: 'massG', type: 'number', unit: 'mass', min: 0, expr: true },
      { key: 'moles', type: 'number', unit: 'amount', min: 0, expr: true },
    ],
    outputs: [
      { key: 'limiting', unit: null },
      { key: 'extent', unit: 'amount' },
      { key: 'percentYield', unit: null },
    ],
  },
  {
    id: 'electro',
    module: 'physical-electro.ts',
    equation: 'E = E° − (RT/nF)·ln Q',
    source: 'Nernst equation. F = 96485.33212 C/mol and R = 8.314462618 '
      + 'J·mol⁻¹·K⁻¹ (CODATA 2018). At 25 °C the prefactor is 0.05916 V.',
    assumptions: [
      'Standard potentials are IUPAC values against the hydrogen electrode at 1 bar, 25 °C and unit activity.',
      'Activities are replaced by concentrations, so a cell with high ionic strength will differ from the prediction.',
      'Liquid junction potentials are ignored.',
    ],
    inputs: [
      { key: 'e0', type: 'number', unit: 'voltage', required: true },
      { key: 'n', type: 'number', unit: null, required: true, min: 1 },
      { key: 'q', type: 'number', unit: null, required: true, min: 0 },
      { key: 'tempC', type: 'number', unit: 'temperature', min: -273 },
    ],
    outputs: [
      { key: 'e', unit: 'voltage' },
      { key: 'deltaGKJ', unit: 'molarEnergy' },
      { key: 'equilibriumK', unit: null },
      { key: 'spontaneous', unit: null },
    ],
  },
  {
    id: 'bio',
    module: 'molbio.ts',
    equation: 'c = A₂₆₀·k/l   C₁V₁ = C₂V₂   c_oligo = A₂₆₀/(ε·l)'
      + '   t_d = t/log₂(N/N₀)   RCF = 1.118×10⁻⁵·r·rpm²'
      + '   v = V_max·[S]/(K_m+[S])',
    source: 'Beer–Lambert with the standard nucleic-acid extinction coefficients '
      + '— 50, 40 and 33 µg·mL⁻¹ per A₂₆₀ unit for dsDNA, RNA and ssDNA — from the '
      + 'molecular-biology tables (Sambrook et al.). The oligo molarity uses '
      + 'nearest-neighbour base extinction coefficients with the 0.9 hypochromicity '
      + 'correction for a single strand. C₁V₁ = C₂V₂, the doubling relation '
      + 'N = N₀·2^(t/t_d), RCF = 1.118×10⁻⁵·r·(rpm)², and the Michaelis–Menten rate law.',
    assumptions: [
      'The extinction coefficient is an average over base composition, so a spectrophotometric yield is an estimate — a G+C-rich sample absorbs less per microgram. It is always followed by a gel for this reason.',
      'The 260/280 and 260/230 ratios mean what they mean only when read in the same buffer as the blank; a ratio against a different blank is a different number.',
      'Doubling time is only meaningful for a culture in exponential phase between the two timepoints given. A lagging or confluent culture gives an arithmetic number rather than a biological one.',
      'RCF depends on the rotor radius, so an rpm quoted without one is not a reproducible protocol — which is why papers report RCF.',
      'K_m and V_max come from a linearised fit, and the two standard linear forms weight the error differently. Both are reported rather than one.',
    ],
    inputs: [
      { key: 'mode', type: 'select', unit: null, required: true, options: 'MODES' },
      { key: 'a260', type: 'number', unit: null, min: 0, expr: true },
      { key: 'a280', type: 'number', unit: null, min: 0 },
      { key: 'a230', type: 'number', unit: null, min: 0 },
      { key: 'naType', type: 'select', unit: null, options: 'NA_TYPES' },
      { key: 'pathCm', type: 'number', unit: 'length', min: 0 },
      { key: 'dilution', type: 'number', unit: null, min: 0 },
      { key: 'sequence', type: 'text', unit: null },
      { key: 'stockConc', type: 'number', unit: null, min: 0 },
      { key: 'targetConc', type: 'number', unit: null, min: 0 },
      { key: 'finalVol', type: 'number', unit: 'volume', min: 0 },
      { key: 'stockDensity', type: 'number', unit: null, min: 0 },
      { key: 'targetDensity', type: 'number', unit: null, min: 0 },
      { key: 'cultureVol', type: 'number', unit: 'volume', min: 0 },
      { key: 'cells0', type: 'number', unit: null, min: 0 },
      { key: 'cells1', type: 'number', unit: null, min: 0 },
      { key: 'hours', type: 'number', unit: 'time', min: 0 },
      { key: 'radius', type: 'number', unit: 'length', min: 0 },
      { key: 'rpm', type: 'number', unit: null, min: 0 },
      { key: 'kcat', type: 'number', unit: null, min: 0 },
      { key: 'km', type: 'number', unit: 'molarity', min: 0 },
      { key: 'points', type: 'number', unit: null, min: 0 },
    ],
    outputs: [
      { key: 'concNgPerUl', unit: 'massConcentration' },
      { key: 'concUgPerMl', unit: 'massConcentration' },
      { key: 'coefficient', unit: null },
      { key: 'ratio260280', unit: null },
      { key: 'ratio260230', unit: null },
      { key: 'verdict', unit: null },
      { key: 'sampleUl', unit: 'volume' },
      { key: 'diluentUl', unit: 'volume' },
      { key: 'totalUl', unit: 'volume' },
      { key: 'fold', unit: null },
      { key: 'nmolPerUl', unit: 'molarity' },
      { key: 'ugPerMl', unit: 'massConcentration' },
      { key: 'molarMass', unit: 'molarMass' },
      { key: 'gc', unit: null },
      { key: 'volumeUl', unit: 'volume' },
      { key: 'cellsNeeded', unit: null },
      { key: 'doublings', unit: null },
      { key: 'doublingTimeH', unit: 'time' },
      { key: 'ratePerH', unit: null },
      { key: 'rcf', unit: null },
      { key: 'rpm', unit: null },
      { key: 'k', unit: null },
      { key: 'vmax', unit: null },
      { key: 'km', unit: 'molarity' },
      { key: 'r2', unit: null },
      { key: 'points', unit: null },
      { key: 'efficiency', unit: null },
      { key: 'diffusionLimited', unit: null },
    ],
  },
  {
    id: 'uncertainty',
    module: 'uncertainty.ts',
    equation: 'u_c(y) = √( Σ (∂f/∂xᵢ)² · u(xᵢ)² )   u(x) = a/√3',
    source: 'The GUM law of propagation of uncertainty (JCGM 100:2008). A '
      + 'tolerance stated as a bound is converted through a rectangular '
      + 'distribution, u = a/√3, per Eurachem QUAM:2012 §8.1.4. Atomic-weight '
      + 'standard uncertainties are the IUPAC 2021 abridged intervals converted '
      + 'the same way.',
    assumptions: [
      'The input quantities are independent, so the covariance terms are zero. Two inputs read from the same instrument would not be.',
      'A certificate tolerance is treated as a rectangular bound rather than a standard deviation. A manufacturer who means the latter is stating a larger figure, and the two are not interchangeable.',
      'Balance linearity is counted twice when a reading is a difference — tare plus gross — because the same error enters both readings.',
    ],
    inputs: [{ key: 'mode', type: 'select', unit: null, required: true, options: 'MODES' }],
    outputs: [
      { key: 'molarMass', unit: 'molarMass' },
      { key: 'value', unit: null },
      { key: 'conc', unit: 'molarity' },
      { key: 'unc', unit: null },
    ],
  },
  {
    id: 'stats',
    module: 'stats-dist.ts',
    equation: 'x̄ = Σxᵢ/n   s = √( Σ(xᵢ−x̄)²/(n−1) )'
      + '   G = |x_out − x̄|/s   Q = gap/range'
      + '   t = |x̄₁−x̄₂| / √(s₁²/n₁ + s₂²/n₂)   F = s₁²/s₂²',
    source: 'The sample standard deviation (n−1 denominator), the Grubbs and '
      + "Dixon outlier statistics with their tabulated critical values, Student's "
      + 't confidence interval, and the two-sample t and F tests. Critical values '
      + 'are computed in `distributions.mjs` from the t and F quantile functions.',
    assumptions: [
      'The data are a sample from a larger population, so the n−1 denominator is used. The population form would understate the spread of every result.',
      'Grubbs assumes the remaining data are roughly normal, and a single grossly wrong point inflates s enough to hide itself — which is why the statistic and the critical value are both reported rather than a verdict alone.',
      "Dixon's Q is tabulated only for small n. Outside that range the tabulated critical value does not apply and the screen says so.",
      'A rejection test replaces the eye with a stated rule and a stated confidence. Discarding a point because it "looks wrong" inflates the precision of what remains.',
    ],
    inputs: [
      { key: 'seriesA', type: 'text', unit: null, required: true },
      { key: 'seriesB', type: 'text', unit: null },
      { key: 'confidence', type: 'number', unit: null, min: 0, max: 100 },
    ],
    outputs: [
      { key: 'mean', unit: null },
      { key: 'sd', unit: null },
      { key: 'n', unit: null },
    ],
  },
  {
    id: 'analytical',
    module: 'spectro-calib.ts',
    equation: 'lg K′ = lg K − lg α_Y(H)   F = n·M_sought/M_weighed'
      + '   R = 2(t₂−t₁)/(w₁+w₂)   N = 16(t/w)²   LOD = 3.3·s_slope/slope',
    source: 'The conditional formation constant of an EDTA complex from the '
      + 'tabulated absolute constant and the acid dissociation of the ligand '
      + '(Ringbom); the redox equivalence potential from the Nernst equation; the '
      + 'gravimetric factor from the IUPAC 2021 molar masses; resolution and plate '
      + 'count from their standard definitions; and the IUPAC 3.3σ/slope detection '
      + 'limit, with the 10σ quantification limit.',
    assumptions: [
      'The conditional constant is quoted at the pH entered, and it moves sharply with pH: calcium is titratable at pH 10 and not at pH 5.',
      'Metal–indicator and masking equilibria are not modelled beyond the conditional constant, so an indicator blank is not subtracted.',
      'The detection limit uses the 3.3σ/slope convention and assumes the slope is known and the blank is normal. A different convention gives a different number from the same data.',
      'Resolution and plate count assume Gaussian peaks. A tailing peak gives a figure that looks acceptable and is not.',
    ],
    inputs: [{ key: 'mode', type: 'select', unit: null, required: true, options: 'MODES' }],
    outputs: [
      { key: 'conditionalLogK', unit: null },
      { key: 'sampleConc', unit: 'molarity' },
      { key: 'potential', unit: 'voltage' },
      { key: 'factor', unit: null },
      { key: 'percent', unit: null },
      { key: 'mean', unit: null },
      { key: 'recovery', unit: null },
      { key: 'lod', unit: null },
      { key: 'loq', unit: null },
      { key: 'resolution', unit: null },
      { key: 'plates', unit: null },
    ],
  },
  {
    id: 'physical',
    module: 'physical-electro.ts',
    equation: 'r = k·[A]ⁿ   ln k = ln A − E_a/RT   Λ = κ/c   α = Λ/Λ₀'
      + '   ΔG = ΔH − TΔS   K = exp(−ΔG/RT)',
    source: 'The integrated rate laws for zero, first and second order; the '
      + 'Arrhenius equation; molar conductivity and the Ostwald dilution law; '
      + 'ΔG = ΔH − TΔS with K = exp(−ΔG/RT); and the Kohlrausch limiting-law '
      + 'extrapolation to infinite dilution.',
    assumptions: [
      'The reaction order is determined from the data rather than assumed — all three linearised forms are fitted and the straightest wins, and the residuals are shown so a systematic curve stays visible.',
      'The Arrhenius fit assumes E_a is constant over the temperature range. A curved Arrhenius plot means it is not.',
      'Kohlrausch extrapolation holds for strong electrolytes at low concentration; at high concentration the limiting law fails.',
      'ΔG and K are standard-state values. The direction at the working concentrations needs the reaction quotient, which the electrochemistry tab computes.',
    ],
    inputs: [{ key: 'mode', type: 'select', unit: null, required: true, options: 'MODES' }],
    outputs: [
      { key: 'order', unit: null },
      { key: 'k', unit: null },
      { key: 'r2', unit: null },
      { key: 'EaKJ', unit: 'molarEnergy' },
      { key: 'lambda', unit: null },
      { key: 'alpha', unit: null },
      { key: 'deltaG', unit: 'molarEnergy' },
      { key: 'K', unit: null },
      { key: 'eutecticC', unit: 'temperature' },
      { key: 'xA', unit: null },
    ],
  },
  {
    id: 'workflow',
    module: 'bench.ts',
    equation: 'xᵢ = fᵢ(uᵢ, {scale · yⱼ})   V_scaled = α · V_base',
    source: 'Sequential directed acyclic graph (DAG) protocol evaluator combining '
      + 'solution preparation, Henderson–Hasselbalch buffers, serial and 96-well '
      + 'plate dilutions, SDS-PAGE casting, and Gibson/NEBuilder DNA assembly.',
    assumptions: [
      'Upstream outputs pipe only to downstream steps (acyclic evaluation order) with optional multiplicative unit conversion.',
      'Whole-chain scaling multiplies extensive quantities (volumes, masses, gel counts, pmol) while preserving intensive quantities (concentrations, pH, %T).',
      'Each step is validated independently; a failing step flags its own card and any downstream link that depends on it without aborting unrelated steps.',
    ],
    inputs: [
      { key: 'steps', type: 'number', unit: null, min: 1 },
      { key: 'scale', type: 'number', unit: null, min: 0 },
    ],
    outputs: [
      { key: 'result', unit: null },
      { key: 'steps', unit: null },
    ],
  },
];

/** Look up a formula specification by id. */
export function formulaOf(id: string): FormulaSpec | null {
  return FORMULAS.find((f) => f.id === id) ?? null;
}

/** Return every unique input/output record key across the formula registry. */
export function allFieldKeys(): string[] {
  const keys = new Set<string>();
  for (const f of FORMULAS) {
    for (const i of f.inputs) keys.add(i.key);
    for (const o of f.outputs) keys.add(o.key);
  }
  return [...keys];
}
