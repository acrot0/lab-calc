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
export interface PlotPoint {
  readonly x: number;
  readonly y: number;
  readonly residualTo?: number;
  readonly excluded?: boolean;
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
  readonly annotations?: readonly string[];
  readonly referenceLines?: readonly PlotReferenceLine[];
  readonly palette?: PlotPaletteKind;
  readonly xDomain?: readonly [number, number];
  readonly yDomain?: readonly [number, number];
}

export interface Bounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export function pickSeriesColor(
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

export function computeNiceTicks(min: number, max: number, count = 5): number[] {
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

export function fmtTick(v: number): string {
  if (!Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e5)) {
    return v.toExponential(1).replace(/-/g, '−');
  }
  return Number(v.toFixed(4)).toString().replace(/-/g, '−');
}

export function computeBaseBounds(spec: SciPlotSpec): Bounds {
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
