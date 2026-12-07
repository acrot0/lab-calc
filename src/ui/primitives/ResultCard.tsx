import React, { useEffect, useId, useRef, useState } from 'react';
import { publishResults } from '../field-bridge.mjs';
import { fmtSci } from '../format.mjs';
import { maskedValue, prefersReducedMotion, REVEAL_MS } from '../number-reveal.mjs';
import { formatTypographicMinus, renderScientificText } from './WorkedSteps';

export interface ResultRowItem {
  readonly label: string;
  readonly value: string | number;
  readonly unit?: string;
  /** Structured numeric value published directly to calculator bridge (no DOM scraping). */
  readonly raw?: number;
}

export interface ResultCardProps {
  title: string;
  /** Formatted string OR finite number (auto-formatted via fmtSci when numeric). */
  value: string | number | null | undefined;
  /** Structured primary numeric value published directly to field-bridge. */
  raw?: number;
  unit?: string;
  /** Significant digits used when formatting a numeric `value`. */
  digits?: number;
  /** Optional uncertainty string, e.g. "± 0.0024 g". */
  uncertainty?: string;
  /** Optional relative uncertainty detail, e.g. "相对 0.034%". */
  uncertaintyDetail?: string;
  rows?: readonly ResultRowItem[];
  note?: string;
  warning?: string | null;
  onSave?: () => void;
  onToggleUncertainty?: () => void;
  uncertaintyOpen?: boolean;
  locale?: 'zh' | 'en';
  children?: React.ReactNode;
  className?: string;
}

interface RevealValueProps {
  text: string;
}

/**
 * Leaf-only masked reveal component.
 * Isolates requestAnimationFrame state updates inside this single <span>
 * so the parent ResultCard, plots, and sibling controls never re-render during reveal.
 */
export const RevealValue = React.memo(function RevealValue({ text }: RevealValueProps) {
  const [progress, setProgress] = useState<number>(() => (prefersReducedMotion() ? 1 : 0));

  useEffect(() => {
    if (typeof window === 'undefined' || prefersReducedMotion()) {
      setProgress(1);
      return undefined;
    }
    let cancelled = false;
    let rafId: number | null = null;
    let start: number | null = null;
    setProgress(0);

    const tick = (now: number): void => {
      if (cancelled || typeof window === 'undefined') return;
      if (start === null) start = now;
      const t = Math.min(1, (now - start) / REVEAL_MS);
      setProgress(t);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [text]);

  return (
    <>
      <span className="lc-result-value" aria-hidden="true">
        {maskedValue(text, progress)}
      </span>
      <span className="result-main">
        <span className="sr-only">{text}</span>
      </span>
    </>
  );
});

export function ResultCard({
  title,
  value,
  raw,
  unit = '',
  digits = 4,
  uncertainty,
  uncertaintyDetail,
  rows = [],
  note,
  warning,
  onSave,
  onToggleUncertainty,
  uncertaintyOpen = false,
  locale = 'zh',
  children,
  className = '',
}: ResultCardProps): React.ReactElement | null {
  const sourceId = useId();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  // Direct structured publishing to calculator field-bridge (ZERO DOM regex scraping!).
  useEffect(() => {
    if (value === null || value === undefined) return undefined;
    const published: Array<{ label: string; value: number; unit: string }> = [];

    const primaryNum =
      typeof raw === 'number' && Number.isFinite(raw)
        ? raw
        : typeof value === 'number' && Number.isFinite(value)
          ? value
          : null;

    if (primaryNum !== null) {
      published.push({ label: title, value: primaryNum, unit: unit.trim() });
    }

    for (const row of rows) {
      if (published.length >= 6) break;
      const rowNum =
        typeof row.raw === 'number' && Number.isFinite(row.raw)
          ? row.raw
          : typeof row.value === 'number' && Number.isFinite(row.value)
            ? row.value
            : null;
      if (rowNum !== null) {
        published.push({
          label: row.label,
          value: rowNum,
          unit: (row.unit ?? '').trim(),
        });
      }
    }

    if (published.length === 0) return undefined;
    return publishResults(sourceId, published);
  }, [sourceId, title, value, raw, unit, rows]);

  if (value === null || value === undefined) return null;

  const formattedPrimary = formatTypographicMinus(
    typeof value === 'number' ? fmtSci(value, digits) : String(value),
  );

  const labels = locale === 'zh'
    ? { copy: '复制', copied: '已复制', save: '保存记录', unc: '不确定度' }
    : { copy: 'Copy', copied: 'Copied', save: 'Save', unc: 'Uncertainty' };

  const handleCopy = async (): Promise<void> => {
    const summaryLines = [
      `${title}: ${formattedPrimary}${unit ? ` ${unit}` : ''}${uncertainty ? ` ${uncertainty}` : ''}`,
      ...rows.map((r) => {
        const vStr = typeof r.value === 'number' ? fmtSci(r.value, digits) : String(r.value);
        return `${r.label}: ${formatTypographicMinus(vStr)}${r.unit ? ` ${r.unit}` : ''}`;
      }),
    ];
    try {
      await navigator.clipboard?.writeText(summaryLines.join('\n'));
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable.
    }
  };

  return (
    <section
      className={`lc-result result${className ? ` ${className}` : ''}`}
      aria-live="polite"
      aria-label={title}
    >
      <header className="lc-result-head">
        <h3 className="lc-result-title">{title}</h3>
        <div className="lc-result-actions">
          <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={handleCopy}>
            {copied ? labels.copied : labels.copy}
          </button>
          {onSave && (
            <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={onSave}>
              {labels.save}
            </button>
          )}
          {onToggleUncertainty && (
            <button
              type="button"
              className="lc-btn lc-btn--ghost lc-btn--sm"
              aria-expanded={uncertaintyOpen}
              onClick={onToggleUncertainty}
            >
              {labels.unc}
            </button>
          )}
        </div>
      </header>

      <div className="lc-result-primary">
        <RevealValue text={formattedPrimary} />
        {unit && <span className="lc-result-unit">{renderScientificText(unit)}</span>}
        {uncertainty && (
          <span className="lc-result-unc result-unc">
            <span className="result-unc-value">{formatTypographicMinus(uncertainty)}</span>
            {uncertaintyDetail && (
              <span className="result-unc-detail"> ({formatTypographicMinus(uncertaintyDetail)})</span>
            )}
          </span>
        )}
      </div>

      {warning && (
        <div className="lc-banner lc-banner--warn" role="status">
          {warning}
        </div>
      )}

      {rows.length > 0 && (
        <div className="lc-result-rows">
          {rows.map((row) => {
            const vStr = formatTypographicMinus(
              typeof row.value === 'number' ? fmtSci(row.value, digits) : String(row.value),
            );
            return (
              <div key={row.label} className="lc-result-row">
                <span className="lc-result-row-label">{row.label}</span>
                <span className="lc-result-row-val">
                  {renderScientificText(vStr)}
                  {row.unit ? ` ${row.unit}` : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {note && <p className="lc-result-note">{renderScientificText(note)}</p>}

      {children}
    </section>
  );
}
