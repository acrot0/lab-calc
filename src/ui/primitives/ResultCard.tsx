import words from '../locales/instruments/ResultCard.mjs';
import React, { useEffect, useId, useRef, useState } from 'react';
import { pinResult } from '../components/CompareDock';
import { tokenProps } from '../workspace-dock';
import { publishResults } from '../field-bridge.mjs';
import { fmtSci } from '../format.mjs';
import { Icons } from '../icons.jsx';
import { saveFile } from '../../runtime/save-file';
import { formatTypographicMinus, renderScientificText } from './WorkedSteps';
import { RecipeShareButton } from '../components/RecipeShare.jsx';
import type { RecipeDraft } from '../../runtime/share-recipe';
import { Provenance, type ProvenanceId } from './Provenance';

declare const __APP_VERSION__: string | undefined;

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
  share?: boolean;
  recipe?: RecipeDraft;
  onSave?: () => void;
  onToggleUncertainty?: () => void;
  uncertaintyOpen?: boolean;
  locale?: 'zh' | 'en';
  children?: React.ReactNode;
  className?: string;
  provenance?: ProvenanceId;
}

interface RevealValueProps {
  text: string;
}

export const RevealValue = React.memo(function RevealValue({ text }: RevealValueProps) {
  return (
    <>
      <span key={text} className="lc-result-value" aria-hidden="true">{text}</span>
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
  share = false,
  recipe,
  onSave,
  onToggleUncertainty,
  uncertaintyOpen = false,
  locale = 'zh',
  children,
  className = '',
  provenance,
}: ResultCardProps): React.ReactElement | null {
  const sourceId = useId();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [sharing, setSharing] = useState(false);
  const [primaryVisible, setPrimaryVisible] = useState(true);
  const primaryRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);
  const hasValue = value !== null && value !== undefined;
  useEffect(() => {
    if (!hasValue || typeof IntersectionObserver === 'undefined' || !primaryRef.current) return undefined;
    const observer = new IntersectionObserver(([entry]) => setPrimaryVisible(entry?.isIntersecting ?? true));
    observer.observe(primaryRef.current);
    return () => observer.disconnect();
  }, [hasValue]);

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

  const primary = raw ?? (typeof value === 'number' ? value : value.trim() ? Number(value.replace('−','-')) : NaN);
  const readings = [{ label:title, value:primary, unit }, ...rows.map(row=>({
    label:row.label, value:row.raw ?? (String(row.value).trim() ? Number(row.value) : NaN), unit:row.unit ?? ''
  }))].filter(r=>Number.isFinite(r.value));
  const formattedPrimary = formatTypographicMinus(
    typeof value === 'number' ? fmtSci(value, digits) : String(value),
  );

  const labels = locale === 'zh'
    ? { copy: '复制', copied: '已复制', failed: '复制失败', save: '保存记录', unc: '不确定度', share: '导出结果图' }
    : { copy: 'Copy', copied: 'Copied', failed: 'Copy failed', save: 'Save', unc: 'Uncertainty', share: 'Export result image' };

  const handleShare = async (): Promise<void> => {
    setSharing(true);
    try {
      const { shareCardSvg, renderShareCard, shareCardFilename } = await import('../share-card.mjs');
      const theme = document.documentElement.dataset.themeScheme === 'light' ? 'light' : 'dark';
      const svg = shareCardSvg({
        title, value: formattedPrimary, unit, note: uncertainty ?? note, theme, rows: rows.map((row) => [row.label, String(row.value)]),
        version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '',
      });
      const png = await renderShareCard(svg, { theme });
      await saveFile(png, shareCardFilename({ title }), 'image/png');
    } finally {
      setSharing(false);
    }
  };

  const handleCopy = async (): Promise<void> => {
    const summaryLines = [
      `${title}: ${formattedPrimary}${unit ? ` ${unit}` : ''}${uncertainty ? ` ${uncertainty}` : ''}`,
      ...rows.map((r) => {
        const vStr = typeof r.value === 'number' ? fmtSci(r.value, digits) : String(r.value);
        return `${r.label}: ${formatTypographicMinus(vStr)}${r.unit ? ` ${r.unit}` : ''}`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(summaryLines.join('\n'));
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyState('idle'), 1600);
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
          {readings.length>0 && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={()=>pinResult({title,readings})}>{words.pin[locale==='zh' ? 0 : 1]}</button>}
          {Number.isFinite(primary) && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" {...tokenProps(primary+' '+unit)}>{words.send[locale==='zh' ? 0 : 1]}</button>}
          <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={handleCopy}>
            <span className="lc-copy-icon" data-copied={copyState === 'copied' || undefined} key={copyState}>
              {copyState === 'copied' ? <Icons.check size={15} aria-hidden="true" /> : <Icons.copy size={15} aria-hidden="true" />}
            </span>
            {copyState === 'idle' ? labels.copy : labels[copyState]}
          </button>
        </div>
      </header>

      <div className="lc-result-primary lc-result-hero" ref={primaryRef}>
        <div className="lc-result-reading" {...(Number.isFinite(primary) ? tokenProps(primary+' '+unit) : {})}>
          <RevealValue text={formattedPrimary} />
          {unit && <span className="lc-result-unit">{renderScientificText(unit)}</span>}
        </div>
        {uncertainty && (
          <span className="lc-result-unc result-unc">
            <span className="result-unc-value">{formatTypographicMinus(uncertainty)}</span>
            {uncertaintyDetail && (
              <span className="result-unc-detail"> ({formatTypographicMinus(uncertaintyDetail)})</span>
            )}
          </span>
        )}
      </div>
      {!primaryVisible && (
        <div className="lc-compact-readout" aria-hidden="true">
          <span>{title}</span>
          <strong>{formattedPrimary}{unit ? ` ${unit}` : ''}</strong>
        </div>
      )}

      {warning && (
        <div className="lc-banner lc-banner--warn" role="status">
          {warning}
        </div>
      )}

      {rows.length > 0 && (
        <dl className="lc-result-rows">
          {rows.map((row) => {
            const vStr = formatTypographicMinus(
              typeof row.value === 'number' ? fmtSci(row.value, digits) : String(row.value),
            );
            return (
              <div key={row.label} className="lc-result-row">
                <dt className="lc-result-row-label">{row.label}</dt>
                <dd className="lc-result-row-val" {...(Number.isFinite(row.raw ?? Number(row.value)) ? tokenProps((row.raw ?? row.value)+' '+(row.unit ?? '')) : {})}>
                  {renderScientificText(vStr)}
                  {row.unit ? <> {renderScientificText(row.unit)}</> : null}
                </dd>
              </div>
            );
          })}
        </dl>
      )}

      {note && <p className="lc-result-note">{renderScientificText(note)}</p>}

      {(onSave || recipe || share || onToggleUncertainty || children || provenance) && (
        <div className="lc-result-support">
          {(onSave || recipe || share || onToggleUncertainty) && (
            <div className="lc-result-actions">
          {readings.length>0 && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={()=>pinResult({title,readings})}>{words.pin[locale==='zh' ? 0 : 1]}</button>}
          {Number.isFinite(primary) && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" {...tokenProps(primary+' '+unit)}>{words.send[locale==='zh' ? 0 : 1]}</button>}
              {onSave && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={onSave}>{labels.save}</button>}
              {recipe && <RecipeShareButton draft={recipe} />}
              {share && (
                <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" disabled={sharing}
                  onClick={() => void handleShare().catch(() => setCopyState('failed'))}>{labels.share}</button>
              )}
              {onToggleUncertainty && (
                <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm"
                  aria-expanded={uncertaintyOpen} onClick={onToggleUncertainty}>{labels.unc}</button>
              )}
            </div>
          )}
          {children}
          {provenance && <Provenance id={provenance} locale={locale} />}
        </div>
      )}
    </section>
  );
}
