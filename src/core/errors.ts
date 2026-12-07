/**
 * Coded errors and runtime numeric guards for the calculation core.
 *
 * Pure module: zero DOM, React, Node, or storage dependencies.
 * Every thrown error carries a locale-independent `code` (mapped under
 * `errors.*` in UI dictionaries) and structured `params`.
 */

export type ErrorParams = Record<string, unknown>;

export class CalcError extends Error {
  readonly code: string;
  readonly params: ErrorParams;

  constructor(code: string, params: ErrorParams = {}) {
    super(`${code} ${JSON.stringify(params)}`);
    this.name = 'CalcError';
    this.code = code;
    this.params = params;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function fail(code: string, params?: ErrorParams): never {
  throw new CalcError(code, params);
}

/**
 * Guard: `value` must be a finite `number`.
 * Checked before sign/range checks so `NaN` is always reported as `mustBeFinite`.
 */
export function requireFinite(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('mustBeFinite', { name: field });
  }
}

/** Guard: `value` must be a finite `number` strictly greater than 0. */
export function requirePositive(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('mustBeFinite', { name: field });
  }
  if (value <= 0) {
    fail('mustBePositive', { name: field, value });
  }
}

/** Guard: `value` must be a finite `number` greater than or equal to 0. */
export function requireNonNegative(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('mustBeFinite', { name: field });
  }
  if (value < 0) {
    fail('mustNotBeNegative', { name: field, value });
  }
}

/** Guard: `value` must be a finite integer. */
export function requireInteger(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('mustBeFinite', { name: field });
  }
  if (!Number.isInteger(value)) {
    fail('mustBeInteger', { name: field, value });
  }
}

export interface RangeOptions {
  readonly minInclusive?: boolean;
  readonly maxInclusive?: boolean;
}

/** Guard: `value` must be a finite `number` within `[min, max]` (bounds configurable). */
export function requireRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
  options: RangeOptions = {},
): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('mustBeFinite', { name: field });
  }
  const minInclusive = options.minInclusive ?? true;
  const maxInclusive = options.maxInclusive ?? true;
  const belowMin = minInclusive ? value < min : value <= min;
  const aboveMax = maxInclusive ? value > max : value >= max;
  if (belowMin || aboveMax) {
    fail('mustBeInRange', { name: field, value, min, max });
  }
}
