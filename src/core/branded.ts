/**
 * Compile-time branded physical quantities, safe unit coercers, and
 * zero-stack-overflow numeric primitives.
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 */

import { fail, requireFinite } from './errors';

declare const __brand: unique symbol;

export type Brand<T, B extends string> = T & { readonly [__brand]: B };

export type MassG = Brand<number, 'MassG'>;
export type VolumeL = Brand<number, 'VolumeL'>;
export type VolumeML = Brand<number, 'VolumeML'>;
export type MolarityM = Brand<number, 'MolarityM'>;
export type TempK = Brand<number, 'TempK'>;
export type TempC = Brand<number, 'TempC'>;
export type EnergyKJMol = Brand<number, 'EnergyKJMol'>;
export type EntropyJMolK = Brand<number, 'EntropyJMolK'>;
export type PressurePa = Brand<number, 'PressurePa'>;
export type Absorbance = Brand<number, 'Absorbance'>;
export type UnboundedQty = Brand<number, 'UnboundedQty'>;

/* ==========================================================================
   Branded constructors
   ========================================================================== */

export function asMassG(value: number): MassG {
  requireFinite(value, 'mass');
  return value as MassG;
}

export function asVolumeL(value: number): VolumeL {
  requireFinite(value, 'volume');
  return value as VolumeL;
}

export function asVolumeML(value: number): VolumeML {
  requireFinite(value, 'volume');
  return value as VolumeML;
}

export function asMolarityM(value: number): MolarityM {
  requireFinite(value, 'molarity');
  return value as MolarityM;
}

export function asTempK(value: number): TempK {
  requireFinite(value, 'temperature');
  return value as TempK;
}

export function asTempC(value: number): TempC {
  requireFinite(value, 'temperature');
  return value as TempC;
}

export function asEnergyKJMol(value: number): EnergyKJMol {
  requireFinite(value, 'energy');
  return value as EnergyKJMol;
}

export function asEntropyJMolK(value: number): EntropyJMolK {
  requireFinite(value, 'entropy');
  return value as EntropyJMolK;
}

export function asPressurePa(value: number): PressurePa {
  requireFinite(value, 'pressure');
  return value as PressurePa;
}

export function asAbsorbance(value: number): Absorbance {
  requireFinite(value, 'absorbance');
  return value as Absorbance;
}

export function asUnboundedQty(value: number): UnboundedQty {
  requireFinite(value, 'value');
  return value as UnboundedQty;
}

export function unwrapQty(value: number): number {
  return value;
}

/* ==========================================================================
   Safe physical unit coercers
   ========================================================================== */

const MASS_TO_GRAMS: Readonly<Record<string, number>> = {
  kg: 1e3,
  g: 1,
  mg: 1e-3,
  ug: 1e-6,
  'µg': 1e-6,
  'μg': 1e-6,
  mcg: 1e-6,
  ng: 1e-9,
  pg: 1e-12,
  fg: 1e-15,
  t: 1e6,
  lb: 453.59237,
  oz: 28.349523125,
  gr: 0.06479891,
  Da: 1.66053906660e-24,
  u: 1.66053906660e-24,
  amu: 1.66053906660e-24,
  jin: 500,
  '市斤': 500,
  liang: 50,
  '市两': 50,
  qian: 5,
  '市钱': 5,
};

const VOLUME_TO_LITERS: Readonly<Record<string, number>> = {
  m3: 1e3,
  L: 1,
  l: 1,
  dm3: 1,
  dL: 0.1,
  cL: 0.01,
  mL: 1e-3,
  ml: 1e-3,
  cm3: 1e-3,
  cc: 1e-3,
  uL: 1e-6,
  'µL': 1e-6,
  'μL': 1e-6,
  ul: 1e-6,
  mm3: 1e-6,
  nL: 1e-9,
  pL: 1e-12,
  fL: 1e-15,
  gal: 3.785411784,
  galUK: 4.54609,
  galImp: 4.54609,
  qt: 0.946352946,
  pt: 0.473176473,
  floz: 0.0295735295625,
  tbsp: 0.01478676478125,
  tsp: 0.00492892159375,
  cup: 0.2365882365,
  bbl: 158.987294928,
};

/** Coerce a mass value in `unit` (default `'g'`) to grams (`MassG`). */
export function massToGrams(value: number, unit = 'g'): MassG {
  requireFinite(value, 'mass');
  if (!Object.hasOwn(MASS_TO_GRAMS, unit)) {
    fail('unknownUnit', { unit });
  }
  const factor = MASS_TO_GRAMS[unit]!;
  return (value * factor) as MassG;
}

/** Coerce a volume value in `unit` (default `'L'`) to litres (`VolumeL`). */
export function volumeToLiters(value: number, unit = 'L'): VolumeL {
  requireFinite(value, 'volume');
  if (!Object.hasOwn(VOLUME_TO_LITERS, unit)) {
    fail('unknownUnit', { unit });
  }
  const factor = VOLUME_TO_LITERS[unit]!;
  return (value * factor) as VolumeL;
}

/** Coerce a volume value in `unit` (default `'mL'`) to millilitres (`VolumeML`). */
export function volumeToMilliLiters(value: number, unit = 'mL'): VolumeML {
  return (volumeToLiters(value, unit) * 1e3) as VolumeML;
}

/** Coerce a temperature value in `unit` (default `'K'`) to kelvin (`TempK`). */
export function tempToKelvin(value: number, unit = 'K'): TempK {
  requireFinite(value, 'temperature');
  switch (unit) {
    case 'K':
    case 'degK':
      return value as TempK;
    case 'C':
    case '°C':
    case 'degC':
      return (value + 273.15) as TempK;
    case 'F':
    case '°F':
    case 'degF':
      return ((value + 459.67) * (5 / 9)) as TempK;
    case 'R':
    case '°R':
    case 'degR':
      return (value * (5 / 9)) as TempK;
    default:
      fail('unknownUnit', { unit });
  }
}

export function celsiusToKelvin(celsius: TempC | number): TempK {
  requireFinite(celsius, 'temperature');
  return (celsius + 273.15) as TempK;
}

export function kelvinToCelsius(kelvin: TempK | number): TempC {
  requireFinite(kelvin, 'temperature');
  return (kelvin - 273.15) as TempC;
}

/** Convert molar energy from kJ/mol to J/mol. */
export function kjToJoules(kj: EnergyKJMol | number): number {
  requireFinite(kj, 'energy');
  return kj * 1000;
}

/* ==========================================================================
   Zero-stack-overflow numeric helpers
   ========================================================================== */

/** Minimum element without `Math.min(...arr)` stack overflow. Empty -> `Infinity`. */
export function arrayMin(arr: ArrayLike<number>): number {
  const n = arr.length;
  if (n === 0) return Infinity;
  let best = arr[0]!;
  if (Number.isNaN(best)) return NaN;
  for (let i = 1; i < n; i++) {
    const v = arr[i]!;
    if (Number.isNaN(v)) return NaN;
    if (v < best) best = v;
  }
  return best;
}

/** Maximum element without `Math.max(...arr)` stack overflow. Empty -> `-Infinity`. */
export function arrayMax(arr: ArrayLike<number>): number {
  const n = arr.length;
  if (n === 0) return -Infinity;
  let best = arr[0]!;
  if (Number.isNaN(best)) return NaN;
  for (let i = 1; i < n; i++) {
    const v = arr[i]!;
    if (Number.isNaN(v)) return NaN;
    if (v > best) best = v;
  }
  return best;
}

/** Single-pass minimum and maximum without argument-spread stack overflow. */
export function arrayMinMax(arr: ArrayLike<number>): { min: number; max: number } {
  const n = arr.length;
  if (n === 0) return { min: Infinity, max: -Infinity };
  let min = arr[0]!;
  let max = min;
  if (Number.isNaN(min)) return { min: NaN, max: NaN };
  for (let i = 1; i < n; i++) {
    const v = arr[i]!;
    if (Number.isNaN(v)) return { min: NaN, max: NaN };
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/**
 * Overflow- and underflow-safe Euclidean norm `sqrt(sum(x_i^2))`
 * without `Math.hypot(...arr)` stack overflow.
 */
export function hypotSafe(arr: ArrayLike<number>): number {
  const n = arr.length;
  if (n === 0) return 0;
  let maxAbs = 0;
  let hasNaN = false;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(arr[i]!);
    if (a === Infinity) return Infinity;
    if (Number.isNaN(a)) {
      hasNaN = true;
    } else if (a > maxAbs) {
      maxAbs = a;
    }
  }
  if (hasNaN) return NaN;
  if (maxAbs === 0) return 0;

  let sumSq = 0;
  let comp = 0;
  for (let i = 0; i < n; i++) {
    const scaled = arr[i]! / maxAbs;
    const sq = scaled * scaled;
    const t = sumSq + sq;
    comp += sumSq >= sq ? (sumSq - t) + sq : (sq - t) + sumSq;
    sumSq = t;
  }
  return maxAbs * Math.sqrt(sumSq + comp);
}

/** Numerically stable `log(sum(exp(x_i)))`. Empty -> `-Infinity`. */
export function logSumExp(arr: ArrayLike<number>): number {
  const n = arr.length;
  if (n === 0) return -Infinity;
  const maxVal = arrayMax(arr);
  if (Number.isNaN(maxVal)) return NaN;
  if (maxVal === Infinity) return Infinity;
  if (maxVal === -Infinity) return -Infinity;

  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.exp(arr[i]! - maxVal);
  }
  return maxVal + Math.log(sum);
}

/** Neumaier-improved Kahan-Babuška compensated sum for high-precision accumulation. */
export function kahanSum(arr: ArrayLike<number>): number {
  const n = arr.length;
  let sum = 0;
  let comp = 0;
  for (let i = 0; i < n; i++) {
    const x = arr[i]!;
    const t = sum + x;
    if (Math.abs(sum) >= Math.abs(x)) {
      comp += (sum - t) + x;
    } else {
      comp += (x - t) + sum;
    }
    sum = t;
  }
  return sum + comp;
}

/** Clamp `value` into `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
