import { computeBaseBounds, computeNiceTicks, fmtTick, pickSeriesColor, type PlotPoint, type SciPlotSpec } from './plot-geometry';
import { PUBLICATION_PRESETS, type PublicationSvgOptions } from './publication-presets';

const INK = '#111111';
const GRID = '#e5e7eb';
const PX_PER_PT = 96 / 72;
const PX_PER_MM = 96 / 25.4;
const CLIP_ID = 'lc-plot-clip';

const n = (value: number) => Number(value.toFixed(2));
const xml = (value: string) => value
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const line = (x1: number, y1: number, x2: number, y2: number, color: string, weight: number, attrs = '') =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${weight}"${attrs}/>`;
const circle = (x: number, y: number, color: string) =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="2.15" fill="${color}"/>`;
const rect = (x: number, y: number, w: number, h: number, attrs: string) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${attrs}/>`;
const layer = (id: string, contents: string[], clip = false) =>
  `<g id="${id}"${clip ? ` clip-path="url(#${CLIP_ID})"` : ''}>${contents.join('')}</g>`;

function physicalSize(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** One editable text node per label, with physical sizes in the 96 CSS px/in viewBox. */
export function toPublicationSvg(spec: SciPlotSpec, options: PublicationSvgOptions = {}): string {
  const preset = PUBLICATION_PRESETS[options.preset ?? 'nature-single'];
  const widthMm = physicalSize(options.widthMm, preset.widthMm);
  const heightMm = physicalSize(options.heightMm, preset.heightMm);
  const w = Math.max(0.01, n(widthMm * PX_PER_MM));
  const h = Math.max(0.01, n(heightMm * PX_PER_MM));
  const [tickPt, axisPt, titlePt] = preset.textPt;
  const tickSize = tickPt * PX_PER_PT, axisSize = axisPt * PX_PER_PT, titleSize = titlePt * PX_PER_PT;
  const notes = spec.annotations ?? [];
  const left = Math.min(54, w * 0.27);
  const right = w - Math.min(16, w * 0.08);
  const top = Math.min(20 + (notes.length ? 6 + notes.length * (tickSize + 4) : 0), h * 0.36);
  const bottom = h - Math.min(40, h * 0.28);
  const plotW = right - left;
  const plotH = bottom - top;
  const { xMin, xMax, yMin, yMax } = computeBaseBounds(spec);
  const sx = (x: number) => left + (x - xMin) / (xMax - xMin) * plotW;
  const sy = (y: number) => bottom - (y - yMin) / (yMax - yMin) * plotH;
  const inPlot = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
  const finitePoint = ({ x, y }: PlotPoint) => Number.isFinite(x) && Number.isFinite(y);
  const text = (value: string, x: number, y: number, size: number, anchor = 'start', attrs = '') =>
    `<text x="${n(x)}" y="${n(y)}" font-family="${preset.font}" font-size="${n(size)}" fill="${INK}" text-anchor="${anchor}"${attrs}>${xml(value)}</text>`;

  const grid: string[] = [];
  const axes = [rect(left, top, plotW, plotH, ` fill="none" stroke="${INK}" stroke-width="0.9"`)];
  for (const xt of computeNiceTicks(xMin, xMax, 5)) {
    const x = sx(xt);
    grid.push(line(x, top, x, bottom, GRID, 0.6));
    axes.push(line(x, bottom, x, bottom + 4, INK, 0.8), text(fmtTick(xt), x, bottom + 7 + tickSize, tickSize, 'middle'));
  }
  for (const yt of computeNiceTicks(yMin, yMax, 5)) {
    const y = sy(yt);
    grid.push(line(left, y, right, y, GRID, 0.6));
    axes.push(line(left - 4, y, left, y, INK, 0.8), text(fmtTick(yt), left - 7, y + tickSize * 0.32, tickSize, 'end'));
  }
  const axisLabel = (label: string, unit?: string) => unit ? `${label} (${unit})` : label;
  const yLabelX = Math.min(13, left / 3);
  const midY = (top + bottom) / 2;
  axes.push(
    text(axisLabel(spec.xLabel, spec.xUnit), (left + right) / 2, h - 8, axisSize, 'middle', ' font-weight="600"'),
    text(axisLabel(spec.yLabel, spec.yUnit), yLabelX, midY, axisSize, 'middle', ` font-weight="600" transform="rotate(-90 ${n(yLabelX)} ${n(midY)})"`),
  );

  const guides: string[] = [];
  const annotations: string[] = [];
  if (spec.title) annotations.push(text(spec.title, left, 5 + titleSize, titleSize, 'start', ' font-weight="600"'));
  notes.forEach((note, i) => annotations.push(text(note, left, 9 + titleSize + (i + 1) * (tickSize + 4), tickSize)));
  for (const guide of spec.referenceLines ?? []) {
    if (!Number.isFinite(guide.value)) continue;
    const color = xml(guide.color ?? '#6b7280');
    if (guide.axis === 'x') {
      const x = sx(guide.value);
      guides.push(line(x, top, x, bottom, color, 0.9, ' stroke-dasharray="3 3"'));
      if (guide.label && inPlot(x, top)) {
        const placeLeft = x > left + plotW * 0.65;
        annotations.push(text(guide.label, x + (placeLeft ? -4 : 4), top + tickSize + 3, tickSize, placeLeft ? 'end' : 'start'));
      }
    } else {
      const y = sy(guide.value);
      guides.push(line(left, y, right, y, color, 0.9, ' stroke-dasharray="3 3"'));
      if (guide.label && inPlot(left, y)) annotations.push(text(guide.label, left + 5, Math.max(top + tickSize + 3, y - 4), tickSize));
    }
  }

  const legendRows = spec.series.map((series, i) => ({
    series, color: xml(pickSeriesColor(series, i, spec.series.length, spec.palette ?? 'okabe-ito')),
  }));
  const labelWidth = (label: string) => Array.from(label).reduce((width, glyph) => width + (/[^\u0000-\u02ff]/.test(glyph) ? 1 : 0.6), 0) * tickSize;
  const rowHeight = tickSize + 5;
  const legendW = Math.min(plotW * 0.9, 32 + legendRows.reduce((max, { series }) => Math.max(max, labelWidth(series.label)), 0));
  const legendH = 8 + legendRows.length * rowHeight;
  const hasLegend = legendRows.length > 1;
  const legendInset = Math.min(6, plotW * 0.03, plotH * 0.03);
  const corners = [
    { id: 'top-right', x: right - legendW - legendInset, y: top + legendInset, quadrant: 0, overlaps: 0 },
    { id: 'top-left', x: left + legendInset, y: top + legendInset, quadrant: 0, overlaps: 0 },
    { id: 'bottom-right', x: right - legendW - legendInset, y: Math.max(top, bottom - legendH - legendInset), quadrant: 0, overlaps: 0 },
    { id: 'bottom-left', x: left + legendInset, y: Math.max(top, bottom - legendH - legendInset), quadrant: 0, overlaps: 0 },
  ];
  const midX = (left + right) / 2;
  const data = legendRows.map(({ series, color }) => {
    const contents: string[] = [];
    const path: string[] = [];
    let lastValid = false;
    for (const point of series.data) {
      if (!finitePoint(point)) {
        lastValid = false;
        continue;
      }
      const x = sx(point.x);
      const y = sy(point.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (hasLegend && inPlot(x, y)) {
        const quadrant = (y >= midY ? 2 : 0) + (x < midX ? 1 : 0);
        corners[quadrant]!.quadrant += 1;
        for (const box of corners) {
          if (x >= box.x && x <= box.x + legendW && y >= box.y && y <= box.y + legendH) box.overlaps += 1;
        }
      }
      if (series.kind === 'scatter') {
        if (point.residualTo !== undefined && Number.isFinite(point.residualTo)) {
          contents.push(line(x, y, x, sy(point.residualTo), color, 0.8, ' stroke-opacity="0.45"'));
        }
        contents.push(point.excluded
          ? '<circle cx="'+n(x)+'" cy="'+n(y)+'" r="3" stroke="'+color+'" fill="none"/>'
          : circle(x, y, color));
      } else {
        path.push(`${lastValid ? 'L' : 'M'}${n(x)} ${n(y)}`);
      }
      lastValid = true;
    }
    if (path.length) {
      const width = physicalSize(series.strokeWidth, 1.4);
      const dash = series.dashed ? ' stroke-dasharray="4 3"' : '';
      contents.push(`<path d="${path.join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"${dash}/>`);
    }
    return `<g data-series-id="${xml(series.id)}">${contents.join('')}</g>`;
  });

  const legend: string[] = [];
  if (hasLegend) {
    const selected = corners.reduce((best, corner) => (
      corner.overlaps < best.overlaps || (corner.overlaps === best.overlaps && corner.quadrant < best.quadrant) ? corner : best
    ));
    const { x, y } = selected;
    const rows = legendRows.map(({ series, color }, i) => {
      const center = y + 4 + (i + 0.5) * rowHeight;
      const swatch = series.kind === 'scatter'
        ? circle(x + 14, center, color)
        : line(x + 6, center, x + 22, center, color, 1.4, series.dashed ? ' stroke-dasharray="4 3"' : '');
      const available = Math.max(1, legendW - 32);
      const fit = labelWidth(series.label) > available ? ` textLength="${n(available)}" lengthAdjust="spacingAndGlyphs"` : '';
      return swatch + text(series.label, x + 26, center + tickSize * 0.32, tickSize, 'start', fit);
    });
    legend.push(`<g data-corner="${selected.id}">${rect(x, y, legendW, legendH, ' rx="2" fill="#ffffff" fill-opacity="0.9" stroke="#9ca3af" stroke-width="0.65"')}${rows.join('')}</g>`);
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${w} ${h}">`,
    `<defs><clipPath id="${CLIP_ID}">${rect(left, top, plotW, plotH, '')}</clipPath></defs>`,
    layer('background', [rect(0, 0, w, h, ' fill="#ffffff"')]),
    layer('grid', grid),
    layer('axes', axes),
    layer('reference-lines', guides, true),
    layer('data-series', data, true),
    layer('annotations', annotations),
    layer('legend', legend),
    '</svg>',
  ].join('');
}
