import React, { useId, useMemo, useRef, useState } from 'react';
import DiagramToolbar from './DiagramToolbar.jsx';
import { Warn } from './Fields.jsx';
import { fmt, fmtSci } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { paletteOf } from '../palettes.mjs';

const ROW_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const COL_COUNT = 12;

// SBS 96-well plate geometry in viewBox units (1:1 square pitch between wells).
const VIEW_W = 540;
const VIEW_H = 368;
const GRID_LEFT = 58;
const GRID_TOP = 44;
const PITCH = 37;
const WELL_R = 13.5;

const PLATE_X = 42;
const PLATE_Y = 30;
const PLATE_W = 476;
const PLATE_H = 322;
const NOTCH = 14;
const CORNER_R = 8;

function plateOutlinePath() {
  const x0 = PLATE_X;
  const y0 = PLATE_Y;
  const x1 = PLATE_X + PLATE_W;
  const y1 = PLATE_Y + PLATE_H;
  const r = CORNER_R;
  return [
    `M ${x0 + NOTCH} ${y0}`,
    `L ${x1 - r} ${y0}`,
    `Q ${x1} ${y0} ${x1} ${y0 + r}`,
    `L ${x1} ${y1 - r}`,
    `Q ${x1} ${y1} ${x1 - r} ${y1}`,
    `L ${x0 + r} ${y1}`,
    `Q ${x0} ${y1} ${x0} ${y1 - r}`,
    `L ${x0} ${y0 + NOTCH}`,
    'Z',
  ].join(' ');
}

function PipetteBadge({ pip, t }) {
  if (!pip) return null;
  const decimals = pip.stepUl < 0.1 ? 2 : 1;
  return (
    <span
      className={`pipette-badge is-${pip.status}`}
      title={t(`pipette.status_${pip.status}`)}
    >
      {(pip.status === 'below_min' || pip.status === 'low_range') && (
        <Icons.warning aria-hidden="true" />
      )}
      {pip.status === 'multi_dispense'
        ? `${pip.pipette.label} ×${pip.splits} · ${pip.perSplitUl.toFixed(decimals)} µL`
        : `${pip.pipette.label} · ${pip.dialedUl.toFixed(decimals)} µL`}
    </span>
  );
}

/**
 * Interactive 96-well microplate layout map for serial dilutions.
 *
 * Draws an SBS-proportioned 8x12 plate with a chamfered A1 corner,
 * log-scaled concentration intensity per sample well, live well inspector,
 * reagent/pipette budget summary, and SVG + CSV export controls.
 */
export default function PlateMap({ plate, theme = 'light', onExportCsv }) {
  const { t } = useI18n();
  const svgRef = useRef(null);
  const titleId = useId();
  const descId = useId();
  const [activeWellId, setActiveWellId] = useState(null);

  const isLight = (paletteOf(theme)?.scheme ?? (theme === 'light' ? 'light' : 'dark')) === 'light';

  const concBounds = useMemo(() => {
    if (!plate?.wells) return { min: 0, max: 0 };
    let min = Infinity;
    let max = -Infinity;
    for (const w of plate.wells) {
      if (w.role === 'sample' && typeof w.conc === 'number' && w.conc > 0) {
        if (w.conc < min) min = w.conc;
        if (w.conc > max) max = w.conc;
      }
    }
    return Number.isFinite(min) && Number.isFinite(max)
      ? { min, max }
      : { min: 0, max: 0 };
  }, [plate]);

  const activeWell = useMemo(
    () => plate?.wells?.find((w) => w.id === activeWellId) ?? null,
    [plate, activeWellId],
  );

  if (!plate || !Array.isArray(plate.wells)) return null;

  const logMin = concBounds.min > 0 ? Math.log10(concBounds.min) : 0;
  const logMax = concBounds.max > 0 ? Math.log10(concBounds.max) : 0;
  const logSpan = logMax - logMin;

  const frameStroke = isLight ? 'rgba(15, 23, 42, 0.22)' : 'rgba(255, 255, 255, 0.20)';
  const frameFill = isLight ? '#ffffff' : 'rgba(255, 255, 255, 0.025)';
  const trayStroke = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.07)';
  const labelColor = isLight ? '#475569' : '#94a3b8';
  const emptyStroke = isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.11)';
  const blankFill = isLight ? 'rgba(100, 116, 139, 0.08)' : 'rgba(148, 163, 184, 0.10)';
  const blankStroke = isLight ? 'rgba(100, 116, 139, 0.62)' : 'rgba(148, 163, 184, 0.56)';
  const blankText = isLight ? '#475569' : '#cbd5e1';
  const focusRingColor = isLight ? '#0f766e' : '#5eead4';

  function roleLabel(role) {
    if (role === 'sample') return t('series.plateRoleSample');
    if (role === 'blank') return t('series.plateRoleBlank');
    return t('series.plateRoleEmpty');
  }

  return (
    <div style={{ marginTop: 'var(--s4)' }}>
      {!plate.fitsPlate && (
        <div style={{ marginBottom: 'var(--s3)' }}>
          <Warn>
            {t('series.plateOverflowWarn', {
              steps: plate.steps,
              blanks: plate.blankWells,
              reps: plate.replicates,
            })}
          </Warn>
        </div>
      )}

      <figure className="diagram" style={{ margin: 0 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="diagram-svg"
          role="img"
          aria-labelledby={titleId}
          aria-describedby={descId}
          preserveAspectRatio="xMidYMid meet"
        >
          <title id={titleId}>{t('series.plateTitle')}</title>
          <desc id={descId}>
            {t('series.plateSvgDesc', {
              steps: plate.steps,
              reps: plate.replicates,
              blanks: plate.blankWells,
            })}
          </desc>

          {/* Outer SBS 96-well plate body with notched A1 corner */}
          <path
            d={plateOutlinePath()}
            fill={frameFill}
            stroke={frameStroke}
            strokeWidth="1.25"
          />

          {/* Inner well field border */}
          <rect
            x={GRID_LEFT - 8}
            y={GRID_TOP - 8}
            width={COL_COUNT * PITCH + 16}
            height={ROW_LABELS.length * PITCH + 16}
            rx="5"
            fill="none"
            stroke={trayStroke}
            strokeWidth="1"
          />

          {/* Column headers 1-12 */}
          {Array.from({ length: COL_COUNT }, (_, c) => (
            <text
              key={`col-${c + 1}`}
              x={GRID_LEFT + c * PITCH + PITCH / 2}
              y={20}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill={labelColor}
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {c + 1}
            </text>
          ))}

          {/* Row headers A-H */}
          {ROW_LABELS.map((row, r) => (
            <text
              key={`row-${row}`}
              x={24}
              y={GRID_TOP + r * PITCH + PITCH / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="10"
              fontWeight="600"
              fill={labelColor}
            >
              {row}
            </text>
          ))}

          {/* 96 Wells */}
          {plate.wells.map((well) => {
            const rIdx = ROW_LABELS.indexOf(well.row);
            const cIdx = well.col - 1;
            const cx = GRID_LEFT + cIdx * PITCH + PITCH / 2;
            const cy = GRID_TOP + rIdx * PITCH + PITCH / 2;
            const isActive = activeWellId === well.id;

            let fill = 'transparent';
            let stroke = emptyStroke;
            let strokeDasharray;
            let strokeWidth = '1';
            let innerText = null;
            let innerTextColor = labelColor;

            if (well.role === 'sample') {
              const tLog = logSpan > 0 && well.conc > 0
                ? (Math.log10(well.conc) - logMin) / logSpan
                : 1;
              const alpha = 0.16 + 0.76 * Math.max(0, Math.min(1, tLog));
              const strokeAlpha = Math.min(1, 0.45 + alpha * 0.55);

              fill = isLight
                ? `rgba(15, 118, 110, ${alpha.toFixed(3)})`
                : `rgba(45, 212, 191, ${alpha.toFixed(3)})`;
              stroke = isLight
                ? `rgba(15, 118, 110, ${strokeAlpha.toFixed(3)})`
                : `rgba(94, 234, 212, ${strokeAlpha.toFixed(3)})`;
              strokeWidth = '1.2';

              if (well.stepIndex !== null && well.stepIndex !== undefined) {
                innerText = String(well.stepIndex + 1);
                innerTextColor = alpha > 0.52
                  ? (isLight ? '#ffffff' : '#042f2e')
                  : (isLight ? '#0f524c' : '#ccfbf1');
              }
            } else if (well.role === 'blank') {
              fill = blankFill;
              stroke = blankStroke;
              strokeDasharray = '3 2.5';
              strokeWidth = '1.15';
              innerText = 'B';
              innerTextColor = blankText;
            }

            const ariaText = well.role === 'sample' && well.conc != null
              ? `${well.id} · ${roleLabel(well.role)} · ${fmtSci(well.conc, 4)}`
              : `${well.id} · ${roleLabel(well.role)}`;

            return (
              <g
                key={well.id}
                tabIndex={0}
                role="button"
                aria-label={ariaText}
                onMouseEnter={() => setActiveWellId(well.id)}
                onMouseLeave={() => setActiveWellId(null)}
                onFocus={() => setActiveWellId(well.id)}
                onBlur={() => setActiveWellId(null)}
                style={{ cursor: 'pointer', outline: 'none' }}
              >
                <circle cx={cx} cy={cy} r={PITCH / 2} fill="transparent" data-export-ignore="true" />
                {isActive && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={WELL_R + 2.8}
                    fill="none"
                    stroke={focusRingColor}
                    strokeWidth="1.75"
                    data-export-ignore="true"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={WELL_R}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={strokeDasharray}
                />
                {innerText && (
                  <text
                    x={cx}
                    y={cy}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="8.5"
                    fontWeight="600"
                    fill={innerTextColor}
                    style={{ fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}
                  >
                    {innerText}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Live well inspector bar */}
        <div
          aria-live="polite"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'var(--s2) var(--s4)',
            minHeight: '42px',
            marginTop: 'var(--s2)',
            padding: 'var(--s2) var(--s3)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--r-sm)',
            background: 'var(--surface-2)',
            fontSize: 'var(--t-xs)',
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--text-mid)',
          }}
        >
          {!activeWell ? (
            <span style={{ color: 'var(--text-dim)' }}>{t('series.plateInspectHint')}</span>
          ) : (
            <>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontWeight: 600,
                  color: 'var(--text)',
                }}
              >
                <strong style={{ fontFamily: 'var(--font-num)', color: 'var(--accent)' }}>
                  {activeWell.id}
                </strong>
                <span>· {roleLabel(activeWell.role)}</span>
              </span>
              <span>
                {t('series.plateInspectConc')}:{' '}
                <strong style={{ color: 'var(--text)', fontFamily: 'var(--font-num)' }}>
                  {activeWell.role === 'sample' && activeWell.conc != null
                    ? fmtSci(activeWell.conc, 4)
                    : '—'}
                </strong>
              </span>
              <span>
                {t('series.plateInspectDiluent')}:{' '}
                <strong style={{ color: 'var(--text)', fontFamily: 'var(--font-num)' }}>
                  {fmt(activeWell.diluentUl, 1)} µL
                </strong>
              </span>
              <span>
                {t('series.plateInspectStock')}:{' '}
                <strong style={{ color: 'var(--text)', fontFamily: 'var(--font-num)' }}>
                  {fmt(activeWell.initialStockUl, 1)} µL
                </strong>
              </span>
              <span>
                {t('series.plateInspectTransfer')}:{' '}
                <strong style={{ color: 'var(--text)', fontFamily: 'var(--font-num)' }}>
                  {fmt(activeWell.transferOutUl, 1)} µL
                </strong>
              </span>
            </>
          )}
        </div>

        <DiagramToolbar
          svgRef={svgRef}
          filenameBase="plate-map-96"
          title={t('series.plateTitle')}
          theme={theme}
        />
      </figure>

      {/* Summary bar: reagent budgets, per-well volumes, ISO 8655-2 pipette badges, CSV export */}
      <div
        style={{
          marginTop: 'var(--s3)',
          padding: 'var(--s3) var(--s4)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--r-md)',
          background: 'var(--surface-2)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s3)',
        }}
      >
        <div
          className="result-grid"
          style={{ marginTop: 0, paddingTop: 0, borderTop: 'none', gap: 'var(--s3)' }}
        >
          <div>
            <span>{t('series.plateTotalStock', { pct: plate.overagePct })}</span>
            <strong>{fmt(plate.totalStockUl, 1)} µL</strong>
          </div>
          <div>
            <span>{t('series.plateTotalDiluent', { pct: plate.overagePct })}</span>
            <strong>{fmt(plate.totalDiluentUl, 1)} µL</strong>
          </div>
          <div>
            <span>{t('series.platePerWellTransfer')}</span>
            <strong style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
              <span>{fmt(plate.transferUl, 1)} µL</span>
              <PipetteBadge pip={plate.transferPipette} t={t} />
            </strong>
          </div>
          <div>
            <span>{t('series.platePerWellDiluent')}</span>
            <strong style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
              <span>{fmt(plate.diluentPerWellUl, 1)} µL</span>
              <PipetteBadge pip={plate.diluentPipette} t={t} />
            </strong>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="diagram-export"
            onClick={onExportCsv}
          >
            <Icons.csv size={ICON_SIZE.inline} aria-hidden="true" />
            <span>{t('series.plateExportCsv')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
