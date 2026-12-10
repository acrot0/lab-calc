import React, { useId, useMemo, useState } from 'react';
import { Collapse } from './Collapse';
import { fmtMeasured, fmtSci } from '../format.mjs';
import { formatTypographicMinus } from './WorkedSteps';

export interface UncertaintySource {
  readonly id: string;
  readonly label: string;
  /** Nominal input quantity value (used when sensitivity is implicit relative). */
  readonly value: number;
  /** Standard uncertainty u(x_i) in the same unit as `value`. */
  readonly standardUnc: number;
  readonly unit?: string;
  /** Optional explicit sensitivity coefficient |c_i|; defaults to 1/|value| (relative). */
  readonly sensitivity?: number;
  /** Distribution assumption (GUM Type B / Type A). */
  readonly distribution?: 'normal' | 'rectangular' | 'triangular';
}

export interface MonteCarloCoverage {
  /** Lower bound of shortest 95% coverage interval (JCGM 101). */
  readonly low: number;
  /** Upper bound of shortest 95% coverage interval (JCGM 101). */
  readonly high: number;
  readonly unit?: string;
  readonly coveragePct?: number;
  readonly trials?: number;
}

export interface UncertaintyBudgetProps {
  /** Pure declarative list of uncertainty contributors (zero React.Children reflection). */
  sources: readonly UncertaintySource[];
  /** Combined relative standard uncertainty u_c(y)/|y| (e.g. 0.0024 for 0.24%). */
  combinedRelative: number;
  /** Coverage factor k (default 2 for ~95% normal confidence). */
  coverageFactor?: number;
  /** Optional JCGM 101 Monte Carlo shortest coverage interval. */
  monteCarlo?: MonteCarloCoverage | null;
  locale?: 'zh' | 'en';
  open?: boolean;
  onToggle?: () => void;
  defaultOpen?: boolean;
  controls?: React.ReactNode;
  className?: string;
}

interface RankedShare {
  readonly source: UncertaintySource;
  readonly varianceTerm: number;
  readonly pct: number;
}

function fmtNum(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e5)) {
    const [m, e] = v.toExponential(digits).split('e');
    return formatTypographicMinus(`${Number(m)}×10^${Number(e)}`);
  }
  return formatTypographicMinus(Number(v.toFixed(digits)).toString());
}

export function computeParetoShares(sources: readonly UncertaintySource[]): RankedShare[] {
  const valid = sources
    .map((source) => {
      if (!Number.isFinite(source.standardUnc) || source.standardUnc <= 0) return null;
      const contrib =
        source.sensitivity !== undefined && Number.isFinite(source.sensitivity)
          ? Math.abs(source.sensitivity) * source.standardUnc
          : source.value !== 0 && Number.isFinite(source.value)
            ? source.standardUnc / Math.abs(source.value)
            : source.standardUnc;
      const varianceTerm = contrib * contrib;
      return varianceTerm > 0 ? { source, varianceTerm } : null;
    })
    .filter((x): x is { source: UncertaintySource; varianceTerm: number } => x !== null);

  const total = valid.reduce((acc, item) => acc + item.varianceTerm, 0);
  if (!(total > 0)) return [];

  return valid
    .map((item) => ({
      ...item,
      pct: (item.varianceTerm / total) * 100,
    }))
    .sort((a, b) => b.pct - a.pct);
}

export function UncertaintyBudget({
  sources,
  combinedRelative,
  coverageFactor = 2,
  monteCarlo = null,
  locale = 'zh',
  open: openProp,
  onToggle,
  defaultOpen = false,
  controls,
  className = '',
}: UncertaintyBudgetProps): React.ReactElement {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const contentId = useId();
  const open = openProp !== undefined ? openProp : internalOpen;
  const handleToggle = (): void => {
    if (onToggle) onToggle();
    else setInternalOpen((v) => !v);
  };
  const shares = useMemo(() => computeParetoShares(sources), [sources]);

  const expandedRelPct = Number.isFinite(combinedRelative)
    ? combinedRelative * coverageFactor * 100
    : NaN;
  const standardRelPct = Number.isFinite(combinedRelative) ? combinedRelative * 100 : NaN;

  const t = locale === 'zh'
    ? {
        toggle: '不确定度预算 (GUM / JCGM 101)',
        combined: `合成相对标准不确定度 u_r`,
        expanded: `扩展相对不确定度 U_r (k=${coverageFactor})`,
        paretoAria: '方差贡献 Pareto 占比图',
        mcLabel: 'JCGM 101 蒙特卡洛最短覆盖区间',
        trials: '次抽样',
      }
    : {
        toggle: 'Uncertainty Budget (GUM / JCGM 101)',
        combined: 'Combined rel. std. uncertainty u_r',
        expanded: `Expanded rel. uncertainty U_r (k=${coverageFactor})`,
        paretoAria: 'Pareto variance contribution chart',
        mcLabel: 'JCGM 101 Monte Carlo shortest coverage interval',
        trials: 'trials',
      };

  const panelClasses = className.split(/\s+/).includes('unc-panel')
    ? `lc-unc ${className}`
    : `lc-unc unc-panel${className ? ` ${className}` : ''}`;

  return (
    <div className={panelClasses}>
      <button
        type="button"
        className="lc-worked-toggle unc-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={handleToggle}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span>{t.toggle}</span>
        {Number.isFinite(standardRelPct) && (
          <span className="badge-instrument">{fmtSci(standardRelPct, 3)}%</span>
        )}
      </button>

      <Collapse open={open} id={contentId}>
        <div className="unc-body">
          {controls}

          <div className="lc-unc-summary unc-relative">
            <span className="lc-result-row-label">{t.combined}</span>
            <strong className="mono">
              {Number.isFinite(standardRelPct) ? `${fmtSci(standardRelPct, 3)}%` : '—'}
            </strong>
          </div>

          <div className="lc-unc-summary">
            <span className="lc-result-row-label">{t.expanded}</span>
            <strong className="mono">
              {Number.isFinite(expandedRelPct) ? `±${fmtSci(expandedRelPct, 3)}%` : '—'}
            </strong>
          </div>

          {shares.length > 0 && (
            <div>
              <div className="lc-unc-bar-track" role="img" aria-label={t.paretoAria}>
                {shares.map((item, idx) => (
                  <span
                    key={item.source.id}
                    className={`lc-unc-seg-${idx % 5}`}
                    style={{ width: `${Math.max(0.5, item.pct).toFixed(2)}%` }}
                    title={`${item.source.label}: ${item.pct.toFixed(1)}%`}
                  />
                ))}
              </div>
              <div className="lc-unc-legend" style={{ marginTop: 'var(--s2)' }}>
                {shares.map((item, idx) => (
                  <span key={item.source.id} className="lc-unc-legend-item">
                    <span className={`lc-unc-dot lc-unc-seg-${idx % 5}`} aria-hidden="true" />
                    <span>
                      {item.source.label}{' '}
                      <span className="mono">
                        {item.pct >= 0.5 ? `${Math.round(item.pct)}%` : '<1%'}
                      </span>
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {shares.length > 0 && (
            <dl className="lc-unc-rows unc-contrib">
              {shares.map(({ source }) => {
                const measuredUnc =
                  source.value !== 0 && Number.isFinite(source.value)
                    ? fmtMeasured(source.value, source.standardUnc, {
                        unit: source.unit ? ` ${source.unit}` : '',
                      }).uncText
                    : `± ${fmtNum(source.standardUnc, 4)}${source.unit ? ` ${source.unit}` : ''}`;
                return (
                  <div key={source.id} className="lc-unc-row">
                    <dt>{source.label}</dt>
                    <dd className="mono">{formatTypographicMinus(measuredUnc)}</dd>
                  </div>
                );
              })}
            </dl>
          )}

          {monteCarlo && Number.isFinite(monteCarlo.low) && Number.isFinite(monteCarlo.high) && (
            <div className="lc-unc-mc">
              <span>
                {t.mcLabel} ({monteCarlo.coveragePct ?? 95}%)
                {monteCarlo.trials ? ` · N=${monteCarlo.trials.toLocaleString()} ${t.trials}` : ''}
              </span>
              <strong>
                [{fmtNum(monteCarlo.low, 4)}, {fmtNum(monteCarlo.high, 4)}]
                {monteCarlo.unit ? ` ${monteCarlo.unit}` : ''}
              </strong>
            </div>
          )}
        </div>
      </Collapse>
    </div>
  );
}
