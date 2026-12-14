import { usePlotTools, type PlotTools } from './plot-tools';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeBaseBounds, computeNiceTicks, fmtTick, pickSeriesColor, type Bounds, type SciPlotSpec } from './plot-geometry';

export { OKABE_ITO_PALETTE, VIRIDIS_PALETTE, type PlotPaletteKind, type PlotPoint, type PlotSeries, type PlotReferenceLine, type SciPlotSpec } from './plot-geometry';
export { PUBLICATION_PRESETS, type PublicationPreset, type PublicationSvgOptions } from './publication-presets';
export { toPublicationSvg } from './publication-svg';

export interface SciPlotProps extends SciPlotSpec, PlotTools {
  readonly width?: number;
  readonly height?: number;
  readonly canvasThreshold?: number;
  readonly interactive?: boolean;
  readonly className?: string;
  readonly onZoomChange?: (zoomed: boolean) => void;
  /** Increment this counter from PlotToolbar to reset zoom cleanly without remounting. */
  readonly resetZoomSignal?: number;
}

const PAD = { top: 20, right: 20, bottom: 44, left: 56 } as const;
const DEFAULT_CANVAS_THRESHOLD = 800;

/** Serialize all series points into clean UTF-8 CSV. */
export function plotSeriesToCsv(spec: SciPlotSpec): string {
  const header = ['series', spec.xUnit ? `${spec.xLabel} (${spec.xUnit})` : spec.xLabel, spec.yUnit ? `${spec.yLabel} (${spec.yUnit})` : spec.yLabel];
  const flags = spec.series.some(s=>s.data.some(p=>p.excluded));
  if(flags) header.push('excluded');
  const lines = [header.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')];
  for (const s of spec.series) {
    for (const pt of s.data) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      lines.push(`"${s.label.replace(/"/g, '""')}",${pt.x},${pt.y}${flags ? ','+Boolean(pt.excluded) : ''}`);
    }
  }
  return lines.join('\n');
}

export function SciPlot({
  title,
  xLabel,
  yLabel,
  xUnit,
  yUnit,
  series,
  referenceLines = [],
  palette = 'okabe-ito',
  xDomain,
  yDomain,
  width = 640,
  height = 340,
  canvasThreshold = DEFAULT_CANVAS_THRESHOLD,
  interactive = true,
  className = '',
  onZoomChange,
  resetZoomSignal = 0,
  ...tools
}: SciPlotProps): React.ReactElement {
  const spec = useMemo<SciPlotSpec>(
    () => ({ title, xLabel, yLabel, xUnit, yUnit, series, referenceLines, palette, xDomain, yDomain }),
    [title, xLabel, yLabel, xUnit, yUnit, series, referenceLines, palette, xDomain, yDomain],
  );

  const baseBounds = useMemo(() => computeBaseBounds(spec), [spec]);
  const [zoomBounds, setZoomBounds] = useState<Bounds | null>(null);
  const [sampleIndex, setSampleIndex] = useState(-1);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setZoomBounds(null);
    onZoomChange?.(false);
  }, [resetZoomSignal, onZoomChange]);

  const activeBounds = zoomBounds ?? baseBounds;
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const samples = useMemo(() => series.flatMap((s) => s.data
    .map((point,pointIndex) => ({ ...point, seriesLabel: s.label, seriesId: s.id, pointIndex }))
    .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y)))
    .sort((a, b) => a.x - b.x), [series]);

  const totalPoints = useMemo(
    () => series.reduce((sum, s) => sum + s.data.length, 0),
    [series],
  );
  const useCanvas = totalPoints > canvasThreshold;

  const sx = (x: number): number =>
    PAD.left + ((x - activeBounds.xMin) / (activeBounds.xMax - activeBounds.xMin)) * plotW;
  const sy = (y: number): number =>
    PAD.top + plotH - ((y - activeBounds.yMin) / (activeBounds.yMax - activeBounds.yMin)) * plotH;
  const clipId = React.useId();
  const gesture = usePlotTools({ ...tools, sx, sy, series, bounds:activeBounds, width, height, w:plotW, h:plotH,
    zoom(next){ setZoomBounds(next); onZoomChange?.(Boolean(next)); } });
  const isExcluded = (id:string,index:number) => (!tools.pointSeries || tools.pointSeries===id) && tools.excludedIndices?.includes(index);
  const sample = samples[sampleIndex];
  const hover = sample && { ...sample, sx: sx(sample.x), sy: sy(sample.y) };

  const xTicks = useMemo(
    () => computeNiceTicks(activeBounds.xMin, activeBounds.xMax, 6),
    [activeBounds.xMin, activeBounds.xMax],
  );
  const yTicks = useMemo(
    () => computeNiceTicks(activeBounds.yMin, activeBounds.yMax, 5),
    [activeBounds.yMin, activeBounds.yMax],
  );

  // High-DPI Canvas rendering for > 800 points (axes/grid stay crisp SVG).
  useEffect(() => {
    if (!useCanvas) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(3, globalThis.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD.left, PAD.top, plotW, plotH);
    ctx.clip();

    series.forEach((s, idx) => {
      const color = pickSeriesColor(s, idx, series.length, palette);
      if (s.kind === 'scatter') {
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        for (const [i,p] of s.data.entries()) {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
          if (p.residualTo !== undefined && Number.isFinite(p.residualTo)) {
            ctx.globalAlpha = 0.45;
            ctx.beginPath();
            ctx.moveTo(sx(p.x), sy(p.y));
            ctx.lineTo(sx(p.x), sy(p.residualTo));
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
          ctx.beginPath();
          ctx.arc(sx(p.x), sy(p.y), 2.5, 0, Math.PI * 2);
          if(isExcluded(s.id,i)) ctx.stroke(); else ctx.fill();
        }
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = s.strokeWidth ?? 1.8;
        ctx.setLineDash(s.dashed ? [5, 4] : []);
        ctx.beginPath();
        let started = false;
        for (const p of s.data) {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
          const px = sx(p.x);
          const py = sy(p.y);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      }
    });

    ctx.restore();
  }, [useCanvas, series, activeBounds, width, height, plotW, plotH, palette, tools.excludedIndices, tools.pointSeries]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (!interactive || !svgRef.current) return;
    gesture.move(e);
    const rect = svgRef.current.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const py = ((e.clientY - rect.top) / rect.height) * height;
    if (px < PAD.left || px > PAD.left + plotW || py < PAD.top || py > PAD.top + plotH) {
      setSampleIndex(-1);
      return;
    }

    let lo = 0;
    let hi = samples.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sx(samples[mid]!.x) < px - 48) lo = mid + 1;
      else hi = mid;
    }
    let best = -1;
    let distance = 48 ** 2;
    for (let i = lo; i < samples.length; i++) {
      const candidate = samples[i]!;
      const dx = sx(candidate.x) - px;
      if (dx > 48) break;
      const score = dx ** 2 + (sy(candidate.y) - py) ** 2;
      if (score < distance) {
        best = i;
        distance = score;
      }
    }
    setSampleIndex(best);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>): void => {
    if (!interactive || !e.ctrlKey) return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.18 : 0.84;
    const cx = (activeBounds.xMin + activeBounds.xMax) / 2;
    const cy = (activeBounds.yMin + activeBounds.yMax) / 2;
    const halfX = ((activeBounds.xMax - activeBounds.xMin) / 2) * factor;
    const halfY = ((activeBounds.yMax - activeBounds.yMin) / 2) * factor;
    setZoomBounds({
      xMin: cx - halfX,
      xMax: cx + halfX,
      yMin: cy - halfY,
      yMax: cy + halfY,
    });
    onZoomChange?.(true);
  };

  const xAxisText = xUnit ? `${xLabel} (${xUnit})` : xLabel;
  const yAxisText = yUnit ? `${yLabel} (${yUnit})` : yLabel;

  return (
    <div className={className}>
      {interactive && series.length>0 && gesture.strip}
      <div className="lc-plot-stage">
        {useCanvas && <canvas ref={canvasRef} className="lc-plot-canvas" aria-hidden="true" />}

        <svg
          ref={svgRef}
          {...(interactive ? gesture.events : {})}
          style={{touchAction:gesture.touch}}
          viewBox={`0 0 ${width} ${height}`}
          className="lc-plot-svg"
          role="img"
          aria-label={title ? `${title}: ${yLabel} vs ${xLabel}` : `${yLabel} vs ${xLabel}`}
          tabIndex={interactive && samples.length > 0 ? 0 : undefined}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setSampleIndex(-1)}
          onBlur={() => setSampleIndex(-1)}
          onKeyDown={(event) => {
            if (!interactive || samples.length === 0) return;
            gesture.key(event, sample);
            const deltas = { ArrowRight: 1, ArrowLeft: -1 };
            if (!(event.key in deltas) && event.key !== 'Home' && event.key !== 'End') return;
            event.preventDefault();
            if (event.key === 'Home') setSampleIndex(0);
            else if (event.key === 'End') setSampleIndex(samples.length - 1);
            else setSampleIndex((index) => Math.min(samples.length - 1, Math.max(0, index + deltas[event.key as keyof typeof deltas])));
          }}
          onWheel={handleWheel}
        >
          {/* Grid & Ticks */}
          {xTicks.map((tVal) => {
            const x = sx(tVal);
            return (
              <g key={`xt-${tVal}`}>
                <line x1={x} y1={PAD.top} x2={x} y2={PAD.top + plotH} className="lc-plot-grid-line" />
                <text x={x} y={PAD.top + plotH + 16} textAnchor="middle" className="lc-plot-tick-label">
                  {fmtTick(tVal)}
                </text>
              </g>
            );
          })}
          {yTicks.map((tVal) => {
            const y = sy(tVal);
            return (
              <g key={`yt-${tVal}`}>
                <line x1={PAD.left} y1={y} x2={PAD.left + plotW} y2={y} className="lc-plot-grid-line" />
                <text x={PAD.left - 8} y={y + 4} textAnchor="end" className="lc-plot-tick-label">
                  {fmtTick(tVal)}
                </text>
              </g>
            );
          })}

          {/* Axes Frame */}
          <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + plotH} className="lc-plot-axis-line" />
          <line x1={PAD.left} y1={PAD.top + plotH} x2={PAD.left + plotW} y2={PAD.top + plotH} className="lc-plot-axis-line" />

          <defs><clipPath id={clipId}><rect x={PAD.left-4} y={PAD.top-4} width={plotW+8} height={plotH+8}/></clipPath></defs>
          <g clipPath={'url(#'+clipId+')'}>
          {/* Reference Lines */}
          {referenceLines.map((ref, idx) =>
            ref.axis === 'x' ? (
              <g key={`ref-x-${idx}`}>
                <line
                  x1={sx(ref.value)}
                  y1={PAD.top}
                  x2={sx(ref.value)}
                  y2={PAD.top + plotH}
                  stroke={ref.color ?? 'var(--ink-muted)'}
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                />
                {ref.label && (
                  <text x={sx(ref.value) + 4} y={PAD.top + 12} className="lc-plot-tick-label">
                    {ref.label}
                  </text>
                )}
              </g>
            ) : (
              <g key={`ref-y-${idx}`}>
                <line
                  x1={PAD.left}
                  y1={sy(ref.value)}
                  x2={PAD.left + plotW}
                  y2={sy(ref.value)}
                  stroke={ref.color ?? 'var(--ink-muted)'}
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                />
                {ref.label && (
                  <text x={PAD.left + 6} y={sy(ref.value) - 4} className="lc-plot-tick-label">
                    {ref.label}
                  </text>
                )}
              </g>
            ),
          )}

          {/* Vector Data Series (when <= canvasThreshold) */}
          {!useCanvas &&
            series.map((s, idx) => {
              const color = pickSeriesColor(s, idx, series.length, palette);
              const pts = s.data.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
              if (pts.length === 0) return null;

              if (s.kind === 'scatter') {
                return (
                  <g key={s.id}>
                    {pts.map((p, pIdx) => (
                      <g key={`${s.id}-${pIdx}`}>
                        {p.residualTo !== undefined && Number.isFinite(p.residualTo) && (
                          <line x1={sx(p.x)} x2={sx(p.x)} y1={sy(p.y)} y2={sy(p.residualTo)} stroke={color} strokeOpacity={0.45} />
                        )}
                        <circle cx={sx(p.x)} cy={sy(p.y)} r={isExcluded(s.id,pIdx) ? 4.8 : 3.2} stroke={color} fill={isExcluded(s.id,pIdx) ? "var(--surface)" : color} />
                      </g>
                    ))}
                  </g>
                );
              }

              const d = pts
                .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(2)} ${sy(p.y).toFixed(2)}`)
                .join(' ');
              return (
                <path
                  key={s.id}
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth={s.strokeWidth ?? 2}
                  strokeDasharray={s.dashed ? '5 4' : undefined}
                />
              );
            })}

          {/* Interactive Crosshair */}
          {hover && (
            <g>
              <line x1={0} y1={PAD.top} x2={0} y2={PAD.top + plotH} style={{ transform: `translateX(${hover.sx}px)` }} className="lc-plot-crosshair" />
              <line x1={PAD.left} y1={0} x2={PAD.left + plotW} y2={0} style={{ transform: `translateY(${hover.sy}px)` }} className="lc-plot-crosshair" />
              <g style={{ transform: `translate(${hover.sx}px, ${hover.sy}px)` }}>
                <circle className="lc-plot-probe" r={4.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={1.5} />
              </g>
            </g>
          )}

          {interactive && gesture.overlay}
          </g>
          {/* Axis Labels */}
          <text x={PAD.left + plotW / 2} y={height - 8} textAnchor="middle" className="lc-plot-axis-label">
            {xAxisText}
          </text>
          <text
            x={16}
            y={PAD.top + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90 16 ${PAD.top + plotH / 2})`}
            className="lc-plot-axis-label"
          >
            {yAxisText}
          </text>
        </svg>

        {hover && (
          <div
            className="lc-plot-readout-anchor"
            style={{ transform: `translateX(${Math.min(78, Math.max(22, 100 * hover.sx / width))}%)` }}
          >
            <div className="lc-plot-readout" aria-live="polite">
              {hover.seriesLabel} · x={xLabel==='m/z'||xLabel==='M' ? hover.x.toFixed(7) : fmtTick(hover.x)}
              {xUnit ? ` ${xUnit}` : ''}, y={fmtTick(hover.y)}
              {yUnit ? ` ${yUnit}` : ''}
            </div>
          </div>
        )}
      </div>

      {series.length > 0 && (
        <div className="lc-plot-legend">
          {series.map((s, idx) => (
            <span key={s.id} className="lc-plot-legend-item">
              <span
                className="lc-plot-legend-swatch"
                style={{ backgroundColor: pickSeriesColor(s, idx, series.length, palette) }}
                aria-hidden="true"
              />
              <span>{s.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
