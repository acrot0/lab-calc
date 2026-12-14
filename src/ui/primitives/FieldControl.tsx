import words from '../locales/instruments/FieldControl.mjs';
import React, { useEffect, useId, useRef, useState } from 'react';
import { benchHaptic } from '../../runtime/haptics';
import ScrubHandle from './ScrubHandle';
import { feedback } from '../workspace-dock';
import { readNumberField } from '../field-input.mjs';
import { claimField, registerField } from '../field-bridge.mjs';
import { Icons } from '../icons.jsx';
import { formatTypographicMinus } from './WorkedSteps';
import { ActiveIndicator } from './ActiveIndicator';

export type FieldKind =
  | 'number'
  | 'text'
  | 'textarea'
  | 'select'
  | 'segmented'
  | 'toggle'
  | 'chips'
  | 'table';

export interface FieldOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface TableColumnDef {
  readonly key: string;
  readonly label: string;
  readonly placeholder?: string;
}

export interface FieldControlProps {
  kind: FieldKind;
  label: string;
  value: unknown;
  onChange: (next: unknown) => void;
  id?: string;
  unit?: string;
  instrumentUnit?: 'g' | 'pH';
  units?: readonly FieldOption[];
  onUnitChange?: (unit: string) => void;
  options?: readonly FieldOption[];
  columns?: readonly TableColumnDef[];
  placeholder?: string;
  hint?: string;
  error?: string | null;
  warning?: string | null;
  disabled?: boolean;
  rows?: number;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  fullWidth?: boolean;
  /** For `chips` kind: allows selecting multiple chips when true. */
  multi?: boolean;
  className?: string;
}

/**
 * Registers an input/textarea with the calculator field-bridge on mount and
 * claims fill target ownership on focus. Releases cleanly on unmount.
 */
export function useFillTarget<T extends HTMLInputElement | HTMLTextAreaElement>(
  label: string,
): React.RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const unregister = registerField(el, label);
    let release: (() => void) | null = null;
    const onFocus = (): void => {
      release?.();
      release = claimField(el, label);
    };
    el.addEventListener('focus', onFocus);
    return () => {
      el.removeEventListener('focus', onFocus);
      release?.();
      unregister();
    };
  }, [label]);
  return ref;
}

function fmtPreview(v: number): string {
  return formatTypographicMinus(Number(v.toPrecision(12)).toString());
}

export function FieldControl({
  kind,
  label,
  value,
  onChange,
  id: idProp,
  unit,
  instrumentUnit,
  units,
  onUnitChange,
  options = [],
  columns = [],
  placeholder,
  hint,
  error,
  warning,
  disabled = false,
  rows = 4,
  min,
  max,
  step = 'any',
  fullWidth = false,
  multi = false,
  className = '',
}: FieldControlProps): React.ReactElement {
  const autoId = useId();
  const fieldId = idProp ?? `lc-f-${autoId}`;
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useFillTarget<HTMLInputElement>(label);
  const areaRef = useFillTarget<HTMLTextAreaElement>(label);

  const isEmpty = value === '' || value === null || value === undefined;
  const visualState = disabled
    ? 'disabled'
    : error
      ? 'error'
      : warning
        ? 'warning'
        : isEmpty
          ? 'empty'
          : 'default';

  const targetUnit = unit || instrumentUnit || label.match(/[（(]([a-zA-Zμµ°/%]+)[)）]\s*$/)?.[1] || '';
  const compound = kind === 'number' && draft !== null && !!draft.trim() && !Number.isFinite(Number(draft));
  const exprPreview = compound ? readNumberField(draft, targetUnit) : null;
  const mismatch = compound && exprPreview === null;
  const original = useRef(value);
  const rollback = useRef(value);
  const finishDraft = () => {
    if (mismatch) {
      onChange(rollback.current);
      feedback('warn');
    } else if (exprPreview !== null) onChange(String(exprPreview));
    setDraft(null);
  };
  const describedBy =
    mismatch || error || warning || hint || exprPreview !== null ? `${fieldId}-meta` : undefined;

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const raw = e.target.value;
    setDraft(raw);
    if (raw.trim() === '') {
      onChange('');
      return;
    }
    const parsed = readNumberField(raw, targetUnit);
    if (parsed !== null) {
      onChange(String(parsed));
    }
  };

  const increment = Number(step);
  const hasStepper = Number.isFinite(increment) && increment > 0;
  const changeByStep = (direction: number): void => {
    const lower = min === undefined ? -Infinity : Number(min);
    const upper = max === undefined ? Infinity : Number(max);
    const current = readNumberField(draft ?? String(value ?? ''),targetUnit) ?? Math.max(lower, Math.min(upper, 0));
    const delta = hasStepper ? increment : 10 ** (Math.floor(Math.log10(Math.abs(current) || 1)) - 1);
    const next = Math.max(lower, Math.min(upper, Number((current + direction * delta).toPrecision(15))));
    if (!Number.isFinite(next)) return;
    setDraft(null);
    onChange(String(next));
    if (next !== current) benchHaptic('step');
  };

  const renderControl = (): React.ReactNode => {
    if (kind === 'number') {
      const shown = draft ?? (value === null || value === undefined ? '' : String(value));
      return (
        <div className="lc-field-control" data-disabled={disabled || undefined}>
          <input
            ref={inputRef}
            id={fieldId}
            data-quantity={targetUnit}
            onFocus={() => {rollback.current = value;}}
            onDragOver={e=>e.preventDefault()}
            onDrop={e=>{
              e.preventDefault();
              const text=e.dataTransfer.getData('text/plain');
              const next=readNumberField(text,targetUnit);
              if (next === null) { e.currentTarget.focus(); setDraft(text); feedback('warn'); return; }
              onChange(String(next)); setDraft(null);
            }}
            data-instrument-unit={instrumentUnit}
            type="text"
            inputMode="decimal"
            className="lc-field-input num"
            value={shown}
            placeholder={placeholder}
            disabled={disabled}
            min={min}
            max={max}
            step={step}
            aria-invalid={error || mismatch ? 'true' : undefined}
            aria-describedby={describedBy}
            onChange={handleNumberChange}
            onBlur={finishDraft}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key==='Enter') { finishDraft(); return; }
              if (event.key==='Escape') { onChange(rollback.current); setDraft(null); return; }
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              changeByStep((event.key === 'ArrowUp' ? 1 : -1)*(event.shiftKey?10:event.altKey?.1:1));
            }}
          />
          {hasStepper && (
            <div className="lc-field-stepper">
              <button type="button" aria-label={`${label} −`} disabled={disabled} onClick={() => changeByStep(-1)}>
                <Icons.subtract size={15} aria-hidden="true" />
              </button>
              <button type="button" aria-label={`${label} +`} disabled={disabled} onClick={() => changeByStep(1)}>
                <Icons.add size={15} aria-hidden="true" />
              </button>
            </div>
          )}
          {units && units.length > 0 && onUnitChange && (
            <select
              className="lc-field-unit-select"
              aria-label={`${label} unit`}
              value={unit ?? units[0]?.value ?? ''}
              disabled={disabled}
              onChange={(e) => onUnitChange(e.target.value)}
            >
              {units.map((u) => (
                <option key={u.value} value={u.value} disabled={u.disabled}>
                  {u.label}
                </option>
              ))}
            </select>
          )}
        </div>
      );
    }

    if (kind === 'text') {
      return (
        <div className="lc-field-control" data-disabled={disabled || undefined}>
          <input
            ref={inputRef}
            id={fieldId}
            type="text"
            className="lc-field-input"
            data-quantity={/formula|化学式|分子式/i.test(label)?'formula':undefined}
            value={value === null || value === undefined ? '' : String(value)}
            placeholder={placeholder}
            disabled={disabled}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    }

    if (kind === 'textarea') {
      return (
        <div className="lc-field-control" data-disabled={disabled || undefined}>
          <textarea
            ref={areaRef}
            id={fieldId}
            rows={rows}
            spellCheck={false}
            className="lc-field-textarea"
            value={value === null || value === undefined ? '' : String(value)}
            placeholder={placeholder}
            disabled={disabled}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    }

    if (kind === 'select') {
      return (
        <div className="lc-field-control" data-disabled={disabled || undefined}>
          <select
            id={fieldId}
            className="lc-field-select"
            value={value === null || value === undefined ? '' : String(value)}
            disabled={disabled}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (kind === 'segmented') {
      return (
        <div className="lc-segmented" role="group" aria-labelledby={`${fieldId}-label`}>
          <ActiveIndicator revision={String(value)} selector='[aria-pressed="true"]' />
          {options.map((opt) => {
            const active = String(value) === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className="lc-seg-btn"
                aria-pressed={active}
                data-active={active || undefined}
                disabled={disabled || opt.disabled}
                onClick={() => onChange(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      );
    }

    if (kind === 'toggle') {
      const checked = Boolean(value);
      return (
        <button
          id={fieldId}
          type="button"
          role="switch"
          aria-checked={checked}
          disabled={disabled}
          className="lc-toggle"
          onClick={() => onChange(!checked)}
        >
          <span className="lc-toggle-track" aria-hidden="true" />
          <span className="lc-field-label">{label}</span>
        </button>
      );
    }

    if (kind === 'chips') {
      const selectedSet = new Set<string>(
        Array.isArray(value)
          ? value.map(String)
          : value !== null && value !== undefined && value !== ''
            ? [String(value)]
            : [],
      );
      return (
        <div className="lc-chips" role="group" aria-labelledby={`${fieldId}-label`}>
          {options.map((opt) => {
            const active = selectedSet.has(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                className="lc-chip"
                aria-pressed={active}
                disabled={disabled || opt.disabled}
                onClick={() => {
                  if (multi) {
                    const next = new Set(selectedSet);
                    if (active) next.delete(opt.value);
                    else next.add(opt.value);
                    onChange(Array.from(next));
                  } else {
                    onChange(opt.value);
                  }
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      );
    }

    // kind === 'table'
    const tableRows: Record<string, string>[] = Array.isArray(value)
      ? (value as Record<string, string>[])
      : [];

    const updateCell = (rowIdx: number, colKey: string, cellVal: string): void => {
      const next = tableRows.map((row, i) => (i === rowIdx ? { ...row, [colKey]: cellVal } : row));
      onChange(next);
    };

    const addRow = (): void => {
      const blank: Record<string, string> = {};
      for (const col of columns) blank[col.key] = '';
      onChange([...tableRows, blank]);
    };

    const removeRow = (rowIdx: number): void => {
      onChange(tableRows.filter((_, i) => i !== rowIdx));
    };

    return (
      <div className="lc-field-table-wrap">
        <table className="lc-field-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key}>{col.label}</th>
              ))}
              <th style={{ width: '40px' }} aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {tableRows.map((row, rIdx) => (
              <tr key={`row-${rIdx}`}>
                {columns.map((col) => (
                  <td key={col.key}>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={row[col.key] ?? ''}
                      placeholder={col.placeholder}
                      disabled={disabled}
                      onChange={(e) => updateCell(rIdx, col.key, e.target.value)}
                    />
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="lc-btn lc-btn--ghost lc-btn--sm"
                    disabled={disabled || tableRows.length <= 1}
                    aria-label="Remove row"
                    onClick={() => removeRow(rIdx)}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ padding: 'var(--s2)' }}>
          <button
            type="button"
            className="lc-btn lc-btn--ghost lc-btn--sm"
            disabled={disabled}
            onClick={addRow}
          >
            + Row
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className={`lc-field${fullWidth ? ' lc-field--full' : ''}${className ? ` ${className}` : ''}`}
      data-state={visualState}
    >
      {kind !== 'toggle' && (
        <div className="lc-field-head">
          <label
            id={`${fieldId}-label`}
            className="lc-field-label"
            htmlFor={
              kind === 'number' || kind === 'text' || kind === 'textarea' || kind === 'select'
                ? fieldId
                : undefined
            }
          >
            {label}
          </label>
          {kind==='number' && <ScrubHandle {...{label, min, max, disabled, increment}} unit={targetUnit}
            value={Number(value)} reset={()=>{setDraft(null);onChange(original.current);}}
            write={v=>{setDraft(null);onChange(String(v));}} />}
          {unit && (!units || units.length === 0) && (
            <span className="lc-field-unit-tag">{unit}</span>
          )}
        </div>
      )}

      {renderControl()}

      {(mismatch || error || warning || hint || exprPreview !== null) && (
        <div
          id={`${fieldId}-meta`}
          className={`lc-field-meta${
            error ? ' lc-field-meta--err' : warning ? ' lc-field-meta--warn' : ''
          }`}
        >
          {mismatch ? <span className="lc-field-meta--err" role="alert">{words.checkExpressionOrUnits[globalThis.document?.documentElement.lang.startsWith('en') ? 1 : 0]} · {targetUnit}</span> : exprPreview !== null ? (
            <span className="lc-field-expr">= {fmtPreview(exprPreview)} {targetUnit}</span>
          ) : (
            <span>{error || warning || hint}</span>
          )}
        </div>
      )}
    </div>
  );
}
