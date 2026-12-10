import React, { useEffect, useMemo, useState } from 'react';
import { ApparatusIcon } from '../assets/apparatus';
import { FieldControl, type FieldOption } from './FieldControl';
import { ResultCard } from './ResultCard';
import { UncertaintyBudget } from './UncertaintyBudget';
import { WorkedSteps } from './WorkedSteps';
import { matchShortcut, shouldIgnore } from '../shortcuts.mjs';
import {
  createInitialValues,
  evaluateTabSchema,
  resolveText,
  type TabSchema,
} from './schema-runtime';

/* ==========================================================================
   Explicit Structural Shell: <WorkbenchForm> + <WorkbenchOutput>
   --------------------------------------------------------------------------
   Two independent flex/grid columns so tall results or plots never stretch
   form rows or jump the primary action button. Zero React.Children reflection.
   ========================================================================== */

export interface WorkbenchFormProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerAction?: React.ReactNode;
  actions?: React.ReactNode;
  presets?: readonly { label: string; apply: () => void }[];
  children: React.ReactNode;
  className?: string;
}

export function Workbench({ children, hasOutput = false, className = '' }: {
  children: React.ReactNode;
  hasOutput?: boolean;
  className?: string;
}) {
  return (
    <div className={`lc-workbench${className ? ` ${className}` : ''}`} data-has-output={hasOutput}>
      {children}
    </div>
  );
}

export function WorkbenchPanel({ children, className = '' }: {
  children: React.ReactNode;
  className?: string;
}) {
  return <section className={`lc-workbench-panel${className ? ` ${className}` : ''}`}>{children}</section>;
}

const formControlSelector = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';

function canFocus(control: HTMLElement) {
  return !control.closest('[hidden], [inert]') && control.checkVisibility?.({ visibilityProperty: true }) !== false;
}

function handleWorkbenchKey(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Enter' || event.defaultPrevented || shouldIgnore(event.nativeEvent) || event.repeat) return;
  const form = event.currentTarget;
  const primary = [...form.querySelectorAll<HTMLButtonElement>('.lc-workbench-actions .lc-btn--primary:not(:disabled)')].find(canFocus);
  if (matchShortcut(event.nativeEvent) === 'saveResult' && primary) {
    event.preventDefault();
    primary.click();
    return;
  }

  const field = event.target;
  if (!(field instanceof HTMLInputElement) || event.ctrlKey || event.shiftKey || event.metaKey
    || ['button', 'submit', 'checkbox', 'radio'].includes(field.type)) return;
  const controls = [...form.querySelectorAll<HTMLElement>(formControlSelector)].filter(canFocus);
  const at = controls.indexOf(field);
  if (at < 0) return;
  const next = controls[at + 1] ?? primary;
  if (!next) return;
  event.preventDefault();
  next.focus();
  if (next instanceof HTMLInputElement && ['text', 'search', 'tel', 'url', 'password'].includes(next.type)) next.select();
}

export function WorkbenchForm({
  title,
  subtitle,
  headerAction,
  actions,
  presets,
  children,
  className = '',
}: WorkbenchFormProps): React.ReactElement {
  return (
    <div className={`lc-workbench-form${className ? ` ${className}` : ''}`} onKeyDown={handleWorkbenchKey}>
      <WorkbenchPanel>
        {(title || subtitle || headerAction) && (
          <header className="lc-workbench-header">
            <div>
              {title && <h2 className="lc-workbench-title">{title}</h2>}
              {subtitle && <p className="lc-workbench-subtitle">{subtitle}</p>}
            </div>
            {headerAction}
          </header>
        )}
        {presets && (
          <div className="lc-workbench-presets">
            {presets.map(({ label, apply }) => (
              <button key={label} type="button" className="lc-chip" onClick={apply}>{label}</button>
            ))}
          </div>
        )}
        {children}
        {actions && <div className="lc-workbench-actions">{actions}</div>}
      </WorkbenchPanel>
    </div>
  );
}

export interface WorkbenchOutputProps {
  children: React.ReactNode;
  className?: string;
}

export function WorkbenchOutput({
  children,
  className = '',
}: WorkbenchOutputProps): React.ReactElement {
  return <div className={`lc-workbench-output${className ? ` ${className}` : ''}`}>{children}</div>;
}

/* ==========================================================================
   Declarative <CalculatorWorkbench> for Class-A (pure schema) & Class-B
   (schema + custom plot/plate/table slots).
   Resets cleanly via useEffect on schema.id or resetSignal — NEVER key={nonce}.
   ========================================================================== */

export interface CalculatorWorkbenchProps<
  TValues extends Record<string, unknown>,
  TOutput,
> {
  schema: TabSchema<TValues, TOutput>;
  locale?: 'zh' | 'en';
  /** Increment to trigger a controlled state reset via useEffect without unmounting. */
  resetSignal?: number;
  /** Optional external preset values injected via useEffect. */
  injectedValues?: Partial<TValues> | null;
  /** Called whenever a valid calculation succeeds (for auto-save or manual save). */
  onSaveRecord?: (payload: {
    kind: string;
    summary: string;
    inputs: TValues;
    output: TOutput;
  }) => void;
  /** Class-B custom slots (e.g., SciPlot, PlateMap, calibration table). */
  renderExtraForm?: (values: TValues, setField: (key: keyof TValues & string, val: unknown) => void) => React.ReactNode;
  renderPlot?: (output: TOutput, values: TValues) => React.ReactNode;
  renderExtraOutput?: (output: TOutput, values: TValues) => React.ReactNode;
  className?: string;
}

export function CalculatorWorkbench<
  TValues extends Record<string, unknown>,
  TOutput,
>({
  schema,
  locale = 'zh',
  resetSignal = 0,
  injectedValues = null,
  onSaveRecord,
  renderExtraForm,
  renderPlot,
  renderExtraOutput,
  className = '',
}: CalculatorWorkbenchProps<TValues, TOutput>): React.ReactElement {
  const [values, setValues] = useState<TValues>(() => createInitialValues(schema));
  const [uncOpen, setUncOpen] = useState(false);

  // Clean reset via useEffect when schema switches or resetSignal increments (zero remount churn).
  useEffect(() => {
    setValues(createInitialValues(schema));
    setUncOpen(false);
  }, [schema.id, resetSignal]);

  useEffect(() => {
    if (!injectedValues) return;
    setValues((prev) => ({ ...prev, ...injectedValues }));
  }, [injectedValues]);

  const setField = (key: keyof TValues & string, val: unknown): void => {
    setValues((prev) => ({ ...prev, [key]: val }));
  };

  const evaluation = useMemo(
    () => evaluateTabSchema(schema, values, locale),
    [schema, values, locale],
  );

  const presentation = useMemo(() => {
    if (evaluation.output === null) return null;
    return schema.present(evaluation.output, values, locale);
  }, [schema, evaluation.output, values, locale]);

  const hasOutput = presentation !== null || evaluation.computeError !== null;

  const t = locale === 'zh'
    ? {
        reset: '重置输入',
        save: '保存到记录',
        emptyTitle: '输入参数后实时计算',
        emptyDesc: '填写左侧必要参数，系统将即时给出精度对齐的测量结果与推导过程。',
      }
    : {
        reset: 'Reset',
        save: 'Save to history',
        emptyTitle: 'Enter parameters to compute',
        emptyDesc: 'Fill in the required fields to calculate results, derivation steps, and uncertainty.',
      };

  const handleManualSave = (): void => {
    if (!onSaveRecord || evaluation.output === null || !presentation) return;
    const summary = schema.summarizeForHistory
      ? schema.summarizeForHistory(evaluation.output, values, locale)
      : `${resolveText(presentation.title, locale)}: ${presentation.value}${presentation.unit ? ` ${presentation.unit}` : ''}`;
    onSaveRecord({
      kind: schema.id,
      summary,
      inputs: values,
      output: evaluation.output,
    });
  };

  return (
    <Workbench hasOutput={hasOutput} className={className}>
      <WorkbenchForm
        title={resolveText(schema.title, locale)}
        subtitle={schema.subtitle ? resolveText(schema.subtitle, locale) : undefined}
        actions={
          <>
            <button
              type="button"
              className="lc-btn lc-btn--ghost"
              onClick={() => setValues(createInitialValues(schema))}
            >
              {t.reset}
            </button>
            {onSaveRecord && evaluation.output !== null && (
              <button type="button" className="lc-btn lc-btn--primary" onClick={handleManualSave}>
                {t.save}
              </button>
            )}
          </>
        }
      >
        <div className="lc-form-grid">
          {schema.fields.map((field) => {
            if (field.visibleWhen && !field.visibleWhen(values)) return null;
            const resolvedOptions: FieldOption[] | undefined = field.options?.map((o) => ({
              value: o.value,
              label: resolveText(o.label, locale),
              disabled: o.disabled,
            }));

            return (
              <FieldControl
                key={field.key}
                kind={field.kind}
                label={resolveText(field.label, locale)}
                value={values[field.key]}
                onChange={(next) => setField(field.key, next)}
                unit={field.unitKey ? String(values[field.unitKey] ?? '') : field.unit}
                units={field.units}
                onUnitChange={
                  field.unitKey ? (nextUnit) => setField(field.unitKey!, nextUnit) : undefined
                }
                options={resolvedOptions}
                columns={field.columns}
                placeholder={field.placeholder ? resolveText(field.placeholder, locale) : undefined}
                hint={field.hint ? resolveText(field.hint, locale) : undefined}
                error={evaluation.errors[field.key] ?? null}
                rows={field.rows}
                min={field.min}
                max={field.max}
                step={field.step}
                fullWidth={field.fullWidth}
                multi={field.multi}
              />
            );
          })}
        </div>

        {renderExtraForm?.(values, setField)}
      </WorkbenchForm>

      {hasOutput ? (
        <WorkbenchOutput>
          {evaluation.computeError && (
            <div className="lc-banner lc-banner--err" role="alert">
              {evaluation.computeError}
            </div>
          )}

          {presentation && evaluation.output !== null && (
            <>
              <ResultCard
                title={resolveText(presentation.title, locale)}
                value={presentation.value}
                raw={presentation.raw}
                unit={presentation.unit}
                digits={presentation.digits}
                uncertainty={presentation.uncertainty}
                rows={presentation.rows}
                note={presentation.note ? resolveText(presentation.note, locale) : undefined}
                warning={presentation.warning ? resolveText(presentation.warning, locale) : null}
                onToggleUncertainty={
                  presentation.uncertaintyBudget ? () => setUncOpen((v) => !v) : undefined
                }
                uncertaintyOpen={uncOpen}
                locale={locale}
              >
                {presentation.workedSteps && presentation.workedSteps.length > 0 && (
                  <WorkedSteps steps={presentation.workedSteps} locale={locale} />
                )}

                {presentation.uncertaintyBudget && (
                  <UncertaintyBudget
                    sources={presentation.uncertaintyBudget.sources}
                    combinedRelative={presentation.uncertaintyBudget.combinedRelative}
                    coverageFactor={presentation.uncertaintyBudget.coverageFactor}
                    monteCarlo={presentation.uncertaintyBudget.monteCarlo}
                    locale={locale}
                    defaultOpen={uncOpen}
                  />
                )}
              </ResultCard>

              {renderPlot?.(evaluation.output, values)}
              {renderExtraOutput?.(evaluation.output, values)}
            </>
          )}
        </WorkbenchOutput>
      ) : (
        <WorkbenchOutput>
          <div className="lc-empty">
            {schema.apparatusIcon && <ApparatusIcon name={schema.apparatusIcon} size={56} />}
            <div className="lc-empty-title">{t.emptyTitle}</div>
            <p className="lc-empty-desc">{t.emptyDesc}</p>
          </div>
        </WorkbenchOutput>
      )}
    </Workbench>
  );
}
