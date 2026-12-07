import type { FieldKind, FieldOption, TableColumnDef } from './FieldControl';
import type { ResultRowItem } from './ResultCard';
import type { WorkedStepEntry } from './WorkedSteps';
import type { MonteCarloCoverage, UncertaintySource } from './UncertaintyBudget';
import type { ApparatusId } from '../assets/apparatus';

export type LocalizedText = string | { readonly zh: string; readonly en: string };

export function resolveText(text: LocalizedText | undefined, locale: 'zh' | 'en'): string {
  if (!text) return '';
  if (typeof text === 'string') return text;
  return text[locale];
}

export interface SchemaFieldDef<TValues extends Record<string, unknown> = Record<string, unknown>> {
  readonly key: keyof TValues & string;
  readonly kind: FieldKind;
  readonly label: LocalizedText;
  readonly defaultValue: unknown;
  readonly unit?: string;
  readonly unitKey?: keyof TValues & string;
  readonly units?: readonly FieldOption[];
  readonly options?: readonly { readonly value: string; readonly label: LocalizedText; readonly disabled?: boolean }[];
  readonly columns?: readonly TableColumnDef[];
  readonly placeholder?: LocalizedText;
  readonly hint?: LocalizedText;
  readonly rows?: number;
  readonly min?: number | string;
  readonly max?: number | string;
  readonly step?: number | string;
  readonly fullWidth?: boolean;
  readonly multi?: boolean;
  readonly visibleWhen?: (values: TValues) => boolean;
  readonly validate?: (value: unknown, values: TValues, locale: 'zh' | 'en') => string | null;
}

export interface SchemaResultPresentation {
  readonly title: LocalizedText;
  readonly value: string | number;
  readonly raw?: number;
  readonly unit?: string;
  readonly digits?: number;
  readonly uncertainty?: string;
  readonly rows?: readonly ResultRowItem[];
  readonly note?: LocalizedText;
  readonly warning?: LocalizedText | null;
  readonly workedSteps?: readonly WorkedStepEntry[];
  readonly uncertaintyBudget?: {
    readonly sources: readonly UncertaintySource[];
    readonly combinedRelative: number;
    readonly coverageFactor?: number;
    readonly monteCarlo?: MonteCarloCoverage | null;
  } | null;
}

export interface TabSchema<
  TValues extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> {
  readonly id: string;
  readonly title: LocalizedText;
  readonly subtitle?: LocalizedText;
  readonly apparatusIcon?: ApparatusId;
  readonly fields: readonly SchemaFieldDef<TValues>[];
  readonly compute: (values: TValues) => TOutput | null;
  readonly present: (output: TOutput, values: TValues, locale: 'zh' | 'en') => SchemaResultPresentation;
  readonly summarizeForHistory?: (output: TOutput, values: TValues, locale: 'zh' | 'en') => string;
}

export interface SchemaEvaluation<TOutput> {
  readonly errors: Record<string, string>;
  readonly valid: boolean;
  readonly output: TOutput | null;
  readonly computeError: string | null;
}

/** Build the default values record from a declarative TabSchema. */
export function createInitialValues<TValues extends Record<string, unknown>, TOutput = unknown>(
  schema: Pick<TabSchema<TValues, TOutput>, 'fields'>,
): TValues {
  const init: Record<string, unknown> = {};
  for (const field of schema.fields) {
    init[field.key] = field.defaultValue;
    if (field.unitKey && field.units && field.units.length > 0 && !(field.unitKey in init)) {
      init[field.unitKey] = field.units[0]?.value ?? '';
    }
  }
  return init as TValues;
}

/** Run field-level validation over currently visible schema fields. */
export function validateSchemaValues<TValues extends Record<string, unknown>, TOutput = unknown>(
  schema: Pick<TabSchema<TValues, TOutput>, 'fields'>,
  values: TValues,
  locale: 'zh' | 'en' = 'zh',
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of schema.fields) {
    if (field.visibleWhen && !field.visibleWhen(values)) continue;
    if (!field.validate) continue;
    const msg = field.validate(values[field.key], values, locale);
    if (msg) errors[field.key] = msg;
  }
  return errors;
}

/** Validate and execute a TabSchema purely without side effects. */
export function evaluateTabSchema<TValues extends Record<string, unknown>, TOutput>(
  schema: TabSchema<TValues, TOutput>,
  values: TValues,
  locale: 'zh' | 'en' = 'zh',
): SchemaEvaluation<TOutput> {
  const errors = validateSchemaValues(schema, values, locale);
  if (Object.keys(errors).length > 0) {
    return { errors, valid: false, output: null, computeError: null };
  }
  try {
    const output = schema.compute(values);
    return { errors: {}, valid: true, output, computeError: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { errors: {}, valid: false, output: null, computeError: msg };
  }
}
