import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatTypographicMinus } from './WorkedSteps';

export const OKABE_ITO_PALETTE: readonly string[] = [
  '#0072B2',
  '#D55E00',
  '#009E73',
  '#CC79A7',
  '#E69F00',
  '#56B4E9',
  '#F0E442',
  '#7F8C9A',
];

export const VIRIDIS_PALETTE: readonly string[] = [
  '#440154',
  '#414487',
  '#2A788E',
  '#22A884',
  '#7AD151',
  '#FDE725',
];

export type PlotPaletteKind = 'okabe-ito' | 'viridis';
export type PublicationPreset = 'nature-single' | 'acs-single' | 'nature-double';

export const PUBLICATION_PRESETS: Record<
  PublicationPreset,
  { readonly widthMm: number; readonly heightMm: number; readonly label: string }
> = {
  'nature-single': { widthMm: 89, heightMm: 62, label: 'Nature 1-col (89 mm)' },
  'acs-single': { widthMm: 84, heightMm: 58, label: 'ACS 1-col (84 mm)' },
  'nature-double': { widthMm: 183, heightMm: 96, label: 'Nature 2-col (183 mm)' },
};

export interface PlotPoint {
  readonly x: number;
  readonly y: number;
  readonly residualTo?: number;
}

export interface PlotSeries {
  readonly id: string;
  readonly label: string;
  readonly data: readonly PlotPoint[];
  readonly kind?: 'line' | 'scatter' | 'area';
  readonly color?: string;
  readonly dashed?: boolean;
  readonly strokeWidth?: number;
}

export interface PlotReferenceLine {
  readonly axis: 'x' | 'y';
  readonly value: number;
  readonly label?: string;
  readonly color?: string;
}

export interface SciPlotSpec {
  readonly title?: string;
  readonly xLabel: string;
  readonly yLabel: string;
  readonly xUnit?: string;
  readonly yUnit?: string;
  readonly series: readonly PlotSeries[];
  readonly referenceLines?: readonly PlotReferenceLine[];
  readonly palette?: PlotPaletteKind;
  readonly xDomain?: readonly [number, number];
  readonly yDomain?: readonly [number, number];
}

export interface PublicationSvgOptions {
  readonly preset?: PublicationPreset;
  readonly widthMm?: number;
  readonly heightMm?: number;
}

export interface SciPlotProps extends SciPlotSpec {
  readonly width?: number;
  readonly height?: number;
  readonly canvasThreshold?: number;
  readonly interactive?: boolean;
  readonly className?: string;
  readonly onZoomChange?: (zoomed: boolean) => void;
  /** Increment this counter from PlotToolbar to reset zoom cleanly without remounting. */
  readonly resetZoomSignal?: number;
}

interface Bounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

const PAD = { top: 20, right: 20, bottom: 44, left: 56 } as const;
const DEFAULT_CANVAS_THRESHOLD = 800;

function pickSeriesColor(
  series: PlotSeries,
  index: number,
  total: number,
  paletteKind: PlotPaletteKind,
): string {
  if (series.color) return series.color;
  if (paletteKind === 'viridis') {
    const idx = total <= 1 ? 2 : Math.round((index / (total - 1)) * (VIRIDIS_PALETTE.length - 1));
    return VIRIDIS_PALETTE[idx] ?? '#2A788E';
  }
  return OKABE_ITO_PALETTE[index % OKABE_ITO_PALETTE.length] ?? '#0072B2';
}

function computeNiceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return [min];
  }
  const span = max - min;
  const rough = span / Math.max(2, count);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = norm <= 1.5 ? 1 * mag : norm <= 3 ? 2 * mag : norm <= 7 ? 5 * mag : 10 * mag;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6 && ticks.length < 16; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(10)));
  }
  return ticks;
}

function fmtTick(v: number): string {
  if (!Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e5)) {
    return formatTypographicMinus(v.toExponential(1));
  }
  return formatTypographicMinus(Number(v.toFixed(4)).toString());
}

function computeBaseBounds(spec: SciPlotSpec): Bounds {
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;

  for (const s of spec.series) {
    for (const pt of s.data) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      if (pt.x < xMin) xMin = pt.x;
      if (pt.x > xMax) xMax = pt.x;
      if (pt.y < yMin) yMin = pt.y;
      if (pt.y > yMax) yMax = pt.y;
    }
  }

  if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) {
    return { xMin: 0, xMax: 1, yMin: 0, yMax: 1 };
  }

  if (xMin === xMax) {
    xMin -= 1;
    xMax += 1;
  }
  if (yMin === yMax) {
    yMin -= 1;
    yMax += 1;
  }

  const yPad = (yMax - yMin) * 0.06;
  return {
    xMin: spec.xDomain ? spec.xDomain[0] : xMin,
    xMax: spec.xDomain ? spec.xDomain[1] : xMax,
    yMin: spec.yDomain ? spec.yDomain[0] : yMin - yPad,
    yMax: spec.yDomain ? spec.yDomain[1] : yMax + yPad,
  };
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generate a self-contained publication-grade SVG string (Nature / ACS column widths).
 * Identical vector output whether live display used SVG (<=800 pts) or Canvas (>800 pts).
 */
export function toPublicationSvg(
  spec: SciPlotSpec,
  options: PublicationSvgOptions = {},
): string {
  const preset = PUBLICATION_PRESETS[options.preset ?? 'nature-single'];
  const widthMm = options.widthMm ?? preset.widthMm;
  const heightMm = options.heightMm ?? preset.heightMm;
  const pxPerMm = 3.7795275591;
  const w = Math.round(widthMm * pxPerMm);
  const h = Math.round(heightMm * pxPerMm);
  const pad = { top: 24, right: 16, bottom: 38, left: 48 };
  const plotW = Math.max(60, w - pad.left - pad.right);
  const plotH = Math.max(50, h - pad.top - pad.bottom);

  const bounds = computeBaseBounds(spec);
  const palette = spec.palette ?? 'okabe-ito';
  const sx = (x: number) => pad.left + ((x - bounds.xMin) / (bounds.xMax - bounds.xMin)) * plotW;
  const sy = (y: number) => pad.top + plotH - ((y - bounds.yMin) / (bounds.yMax - bounds.yMin)) * plotH;

  const xTicks = computeNiceTicks(bounds.xMin, bounds.xMax, 5);
  const yTicks = computeNiceTicks(bounds.yMin, bounds.yMax, 5);

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${w} ${h}">`,
    `<style>text{font-family:"Geist Variable",Arial,Helvetica,sans-serif;fill:#111111}.tick{font-size:8px;font-family:"JetBrains Mono Variable",monospace}.axis{font-size:9px;font-weight:600}.title{font-size:10px;font-weight:600}</style>`,
    `<rect width="${w}" height="${h}" fill="#ffffff"/>`,
  ];

  if (spec.title) {
    parts.push(`<text x="${pad.left}" y="14" class="title">${escapeXml(spec.title)}</text>`);
  }

  for (const xt of xTicks) {
    const px = sx(xt);
    parts.push(`<line x1="${px.toFixed(2)}" y1="${pad.top}" x2="${px.toFixed(2)}" y2="${pad.top + plotH}" stroke="#e5e7eb" stroke-width="0.6"/>`);
    parts.push(`<line x1="${px.toFixed(2)}" y1="${pad.top + plotH}" x2="${px.toFixed(2)}" y2="${pad.top + plotH + 4}" stroke="#111111" stroke-width="0.8"/>`);
    parts.push(`<text x="${px.toFixed(2)}" y="${pad.top + plotH + 14}" text-anchor="middle" class="tick">${escapeXml(fmtTick(xt))}</text>`);
  }

  for (const yt of yTicks) {
    const py = sy(yt);
    parts.push(`<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" stroke="#e5e7eb" stroke-width="0.6"/>`);
    parts.push(`<line x1="${pad.left - 4}" y1="${py.toFixed(2)}" x2="${pad.left}" y2="${py.toFixed(2)}" stroke="#111111" stroke-width="0.8"/>`);
    parts.push(`<text x="${pad.left - 7}" y="${(py + 3).toFixed(2)}" text-anchor="end" class="tick">${escapeXml(fmtTick(yt))}</text>`);
  }

  parts.push(`<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="none" stroke="#111111" stroke-width="0.9"/>`);

  spec.series.forEach((s, idx) => {
    const color = pickSeriesColor(s, idx, spec.series.length, palette);
    const pts = s.data.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (pts.length === 0) return;

    if (s.kind === 'scatter') {
      for (const p of pts) {
        if (p.residualTo !== undefined && Number.isFinite(p.residualTo)) {
          const x = sx(p.x).toFixed(2);
          parts.push(`<line x1="${x}" x2="${x}" y1="${sy(p.y).toFixed(2)}" y2="${sy(p.residualTo).toFixed(2)}" stroke="${color}" stroke-opacity=".45"/>`);
        }
        parts.push(`<circle cx="${sx(p.x).toFixed(2)}" cy="${sy(p.y).toFixed(2)}" r="2.2" fill="${color}"/>`);
      }
    } else {
      const d = pts
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(2)} ${sy(p.y).toFixed(2)}`)
        .join(' ');
      const dash = s.dashed ? ' stroke-dasharray="4 3"' : '';
      parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${s.strokeWidth ?? 1.4}"${dash}/>`);
    }
  });

  for (const ref of spec.referenceLines ?? []) {
    const c = ref.color ?? '#6b7280';
    if (ref.axis === 'x') {
      const px = sx(ref.value);
      parts.push(`<line x1="${px.toFixed(2)}" y1="${pad.top}" x2="${px.toFixed(2)}" y2="${pad.top + plotH}" stroke="${c}" stroke-width="0.9" stroke-dasharray="3 3"/>`);
      if (ref.label) {
        const placeLeft = px > pad.left + plotW * 0.72;
        parts.push(`<text x="${(px + (placeLeft ? -4 : 4)).toFixed(2)}" y="${pad.top + 10}" text-anchor="${placeLeft ? 'end' : 'start'}" class="tick">${escapeXml(ref.label)}</text>`);
      }
    } else {
      const py = sy(ref.value);
      parts.push(`<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" stroke="${c}" stroke-width="0.9" stroke-dasharray="3 3"/>`);
      if (ref.label) {
        parts.push(`<text x="${pad.left + 5}" y="${Math.max(pad.top + 9, py - 4).toFixed(2)}" class="tick">${escapeXml(ref.label)}</text>`);
      }
    }
  }

  const xAxisTitle = spec.xUnit ? `${spec.xLabel} (${spec.xUnit})` : spec.xLabel;
  const yAxisTitle = spec.yUnit ? `${spec.yLabel} (${spec.yUnit})` : spec.yLabel;
  parts.push(`<text x="${(pad.left + plotW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" class="axis">${escapeXml(xAxisTitle)}</text>`);
  parts.push(`<text x="13" y="${(pad.top + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 13 ${(pad.top + plotH / 2).toFixed(1)})" class="axis">${escapeXml(yAxisTitle)}</text>`);
  parts.push('</svg>');

  return parts.join('');
}

/** Serialize all series points into clean UTF-8 CSV. */
export function plotSeriesToCsv(spec: SciPlotSpec): string {
  const header = ['series', spec.xUnit ? `${spec.xLabel} (${spec.xUnit})` : spec.xLabel, spec.yUnit ? `${spec.yLabel} (${spec.yUnit})` : spec.yLabel];
  const lines = [header.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')];
  for (const s of spec.series) {
    for (const pt of s.data) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      lines.push(`"${s.label.replace(/"/g, '""')}",${pt.x},${pt.y}`);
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
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ ...point, seriesLabel: s.label })))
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
        for (const p of s.data) {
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
          ctx.fill();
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
  }, [useCanvas, series, activeBounds, width, height, plotW, plotH, palette]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (!interactive || !svgRef.current) return;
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
      <div className="lc-plot-stage">
        {useCanvas && <canvas ref={canvasRef} className="lc-plot-canvas" aria-hidden="true" />}

        <svg
          ref={svgRef}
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
                        <circle cx={sx(p.x)} cy={sy(p.y)} r={3.2} fill={color} />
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
              {hover.seriesLabel} · x={fmtTick(hover.x)}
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
