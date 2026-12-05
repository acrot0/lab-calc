import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useChartDraw, sizeCanvas } from '../chart-animate.mjs';
import {
  beerLambert, standardCurve, predictFromCurve, fitFourPL, interpolateFourPL, LINEAR_ABSORBANCE_MAX,
} from '../../calc/reagent.mjs';
import { NumField, Result, Warn, Err, Worked } from '../components/Fields.jsx';
import { UncertaintyPanel, Contribution } from '../components/UncertaintyPanel.jsx';
import DiagramToolbar from '../components/DiagramToolbar.jsx';
import { fmt, fmtSci, fmtMeasured, n, shownFor } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';
import Card from '../components/Card.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { chartColors } from '../chart-colors.mjs';
import { productUncertainty } from '../../calc/uncertainty.mjs';
import {
  spectrophotometerUncertainty, cuvetteUncertainty, SPECTROPHOTOMETER_ACCURACY_A,
} from '../../calc/instruments.mjs';

/** Draw the calibration line with its points, so the fit is visible not asserted. */
function CurvePlot({ points, fit, reading, width = 520, height = 220, theme = 'dark' }) {
  const ref = React.useRef(null);
  const c = React.useMemo(() => chartColors(theme), [theme]);
  const palette = React.useMemo(() => ({
    grid: c.grid, label: c.label, line: c.curve, dot: c.point, read: c.eq,
  }), [c]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || points.length === 0) return;
    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const pad = { l: 52, r: 16, t: 14, b: 32 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;

    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    const yMin = Math.min(...ys, 0), yMax = Math.max(...ys, reading ?? 0) * 1.1 || 1;
    const X = (v) => pad.l + ((v - xMin) / (xMax - xMin || 1)) * pw;
    const Y = (v) => pad.t + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;

    ctx.strokeStyle = palette.grid;
    ctx.fillStyle = palette.label;
    ctx.font = '10px Inter, system-ui, sans-serif';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const v = yMin + ((yMax - yMin) * i) / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(width - pad.r, Y(v)); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(v.toFixed(2), pad.l - 6, Y(v) + 3);
    }
    for (let i = 0; i <= 4; i++) {
      const v = xMin + ((xMax - xMin) * i) / 4;
      ctx.beginPath(); ctx.moveTo(X(v), pad.t); ctx.lineTo(X(v), pad.t + ph); ctx.stroke();
      ctx.textAlign = 'center'; ctx.fillText(v.toFixed(2), X(v), height - 10);
    }

    /*
     * The fitted line is swept left to right, and both the standards and the
     * reading wait behind it.
     *
     * The line is a *fit to the standards*, so the standards are its evidence —
     * they should arrive with it, not stand there as loose dots the line then
     * happens to pass through. The reading line is the quantity being inverted,
     * which is the answer, so it comes last of all.
     */
    const sweepX = pad.l + pw * Math.min(1, Math.max(0, progress));

    // Fitted line
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(X(xMin), Y(fit.slope * xMin + fit.intercept));
    ctx.lineTo(X(Math.min(xMax, xMin + ((sweepX - pad.l) / pw) * (xMax - xMin))),
      Y(fit.slope * Math.min(xMax, xMin + ((sweepX - pad.l) / pw) * (xMax - xMin)) + fit.intercept));
    ctx.stroke();

    // Standard points
    ctx.fillStyle = palette.dot;
    for (const p of points) {
      if (X(p.x) > sweepX) continue;
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3.5, 0, Math.PI * 2); ctx.fill();
    }

    // The reading being inverted
    if (reading != null && progress >= 1) {
      ctx.strokeStyle = palette.read;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(pad.l, Y(reading)); ctx.lineTo(width - pad.r, Y(reading)); ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [points, fit, reading, width, height, palette]);

  return <canvas ref={ref} className="curve-canvas" role="img" aria-label="standard curve" />;
}

/**
 * The residual plot, which is what actually shows whether a line fits.
 *
 * R² alone cannot answer that. Standards spread widely enough score above 0.99
 * while sitting on a visible curve, because the residuals are small next to the
 * spread they are being compared against. Plotted against x, the same residuals
 * make the shape obvious: random scatter around zero means the line is
 * appropriate, a systematic arc means the relationship is not linear and no
 * amount of R² will say so.
 *
 * Drawn as a strip rather than a full chart — the y range is the residual
 * spread, which is small by definition, and giving it the same height as the
 * curve would exaggerate noise into structure.
 */
function ResidualPlot({ points, fit, width = 520, height = 110, theme = 'dark' }) {
  const ref = useRef(null);
  // Both plots sit on one tab, so they read the same palette — a mismatch
  // between them would be the first thing a reader noticed.
  const c = useMemo(() => chartColors(theme), [theme]);
  const palette = useMemo(() => ({ grid: c.grid, label: c.label, dot: c.point }), [c]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || !fit?.residuals?.length) return;

    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const pad = { l: 52, r: 16, t: 12, b: 22 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;

    const xs = points.map((p) => p.x);
    const xMin = Math.min(...xs);
    const xMax = Math.max(...xs);
    // Symmetric about zero so the eye reads the zero line as the centre, and
    // with a floor so a perfect fit does not divide by zero.
    const span = Math.max(...fit.residuals.map((r) => Math.abs(r)), 1e-9) * 1.25;
    const X = (v) => pad.l + ((v - xMin) / (xMax - xMin || 1)) * pw;
    const Y = (v) => pad.t + ph / 2 - (v / span) * (ph / 2);

    // The zero line: a residual's sign is read against it.
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, Y(0));
    ctx.lineTo(width - pad.r, Y(0));
    ctx.stroke();

    ctx.fillStyle = palette.label;
    ctx.font = '10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`+${span.toFixed(3)}`, pad.l - 6, pad.t + 8);
    ctx.fillText('0', pad.l - 6, Y(0) + 3);
    ctx.fillText(`-${span.toFixed(3)}`, pad.l - 6, pad.t + ph);

    // The residuals are read left to right in the same order as the standards
    // above, so they arrive in that order too — and only after the calibration
    // line has been drawn, since they are what that line got wrong.
    const sweepX = pad.l + pw * Math.min(1, Math.max(0, progress));
    ctx.fillStyle = palette.dot;
    points.forEach((p, i) => {
      if (X(p.x) > sweepX) return;
      ctx.beginPath();
      ctx.arc(X(p.x), Y(fit.residuals[i]), 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }, [points, fit, width, height, palette]);

  return <canvas ref={ref} className="curve-canvas residual-canvas" role="img" aria-label="residuals" />;
}

const WEIGHT_KEY_SUFFIX = {
  none: 'none',
  '1/x': '1x',
  '1/x2': '1x2',
};

const FOURPL_WEIGHT_KEY_SUFFIX = {
  none: 'none',
  '1/y': '1y',
  '1/y2': '1y2',
};

const FOURPL_PRESETS = [
  {
    id: 'elisa',
    labelKey: 'spectro.fourPlPresetElisa',
    ptsText: '0.5, 0.08\n1.5, 0.16\n5, 0.45\n15, 1.18\n50, 2.02\n150, 2.38\n500, 2.48',
    reading: '1.10',
  },
  {
    id: 'inhibition',
    labelKey: 'spectro.fourPlPresetInhib',
    ptsText: '0.001, 98.5\n0.01, 96.2\n0.1, 83.4\n0.5, 48.2\n2, 17.6\n10, 6.8\n100, 4.9',
    reading: '50',
  },
];

const SUP_DIGITS = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

function formatLogDecade(k) {
  if (k >= -2 && k <= 3) {
    return Number((10 ** k).toFixed(Math.max(0, -k))).toString();
  }
  const sup = String(k).split('').map((ch) => SUP_DIGITS[ch] ?? ch).join('');
  return `10${sup}`;
}

/**
 * Publication-ready semi-log 4PL sigmoidal dose-response curve with EC50/IC50
 * crosshair, optional unknown sample interpolation projection, and hover readout.
 */
function FourPlCurvePlot({ points, fit, pred, readingVal, theme = 'dark', t }) {
  const svgRef = useRef(null);
  const [hoverLogX, setHoverLogX] = useState(null);
  const [showCiBand, setShowCiBand] = useState(true);
  const c = useMemo(() => chartColors(theme), [theme]);

  useEffect(() => {
    setHoverLogX(null);
  }, [fit]);

  if (!fit?.curvePoints?.length) return null;

  const svgW = 540;
  const svgH = 270;
  const pad = { l: 58, r: 20, t: 22, b: 40 };
  const plotW = svgW - pad.l - pad.r;
  const plotH = svgH - pad.t - pad.b;

  const logXMin = Math.log10(fit.xMin / 2);
  const logXMax = Math.log10(fit.xMax * 2);
  const logSpan = Math.max(logXMax - logXMin, 1e-6);

  const hasValidPred = pred && !pred.outOfAsymptote && Number.isFinite(pred.logValue) && Number.isFinite(readingVal);
  const baseMinRaw = Math.min(fit.bottom, fit.yMin, hasValidPred ? readingVal : Infinity);
  const baseMaxRaw = Math.max(fit.top, fit.yMax, hasValidPred ? readingVal : -Infinity);
  const baseSpan = Math.max(baseMaxRaw - baseMinRaw, 1e-9);

  const ciBandPts = fit.curvePoints.filter(
    (pt) => Number.isFinite(pt.x) && pt.x > 0 && Number.isFinite(pt.yLo) && Number.isFinite(pt.yHi),
  );
  const hasCiBand = ciBandPts.length >= 2;

  let yMinRaw = baseMinRaw;
  let yMaxRaw = baseMaxRaw;
  if (hasCiBand && showCiBand) {
    const bandMin = Math.min(...ciBandPts.map((pt) => pt.yLo));
    const bandMax = Math.max(...ciBandPts.map((pt) => pt.yHi));
    const maxExpand = baseSpan * 0.25;
    yMinRaw = Math.min(baseMinRaw, Math.max(bandMin, baseMinRaw - maxExpand));
    yMaxRaw = Math.max(baseMaxRaw, Math.min(bandMax, baseMaxRaw + maxExpand));
  }
  const ySpanRaw = Math.max(yMaxRaw - yMinRaw, 1e-9);
  const yAxisMin = yMinRaw - ySpanRaw * 0.08;
  const yAxisMax = yMaxRaw + ySpanRaw * 0.08;
  const ySpan = Math.max(yAxisMax - yAxisMin, 1e-9);

  const xOfLog = (lx) => pad.l + ((lx - logXMin) / logSpan) * plotW;
  const yOf = (y) => pad.t + plotH - ((y - yAxisMin) / ySpan) * plotH;
  const clampY = (y) => Math.max(yAxisMin, Math.min(yAxisMax, y));

  // Decade ticks along the semi-log X axis, thinned automatically for wide spans.
  const kStart = Math.ceil(logXMin);
  const kEnd = Math.floor(logXMax);
  const allDecades = [];
  for (let k = kStart; k <= kEnd; k += 1) allDecades.push(k);

  const xTicks = [];
  if (allDecades.length >= 2) {
    const step = allDecades.length > 7 ? Math.ceil(allDecades.length / 6) : 1;
    for (let i = 0; i < allDecades.length; i += step) {
      const k = allDecades[i];
      xTicks.push({ lx: k, label: formatLogDecade(k) });
    }
  } else {
    const count = 4;
    for (let i = 0; i <= count; i += 1) {
      const lx = logXMin + (i / count) * logSpan;
      xTicks.push({ lx, label: fmtSci(10 ** lx, 2) });
    }
  }

  const yTicks = [];
  for (let i = 0; i <= 4; i += 1) {
    yTicks.push(yAxisMin + (i / 4) * ySpan);
  }

  const curveD = fit.curvePoints
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xOfLog(Math.log10(pt.x)).toFixed(2)} ${yOf(pt.y).toFixed(2)}`)
    .join(' ');

  let ciBandD = '';
  if (hasCiBand && showCiBand) {
    const upper = ciBandPts
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xOfLog(Math.log10(pt.x)).toFixed(2)} ${yOf(clampY(pt.yHi)).toFixed(2)}`)
      .join(' ');
    const lower = [...ciBandPts]
      .reverse()
      .map((pt) => `L ${xOfLog(Math.log10(pt.x)).toFixed(2)} ${yOf(clampY(pt.yLo)).toFixed(2)}`)
      .join(' ');
    ciBandD = `${upper} ${lower} Z`;
  }

  const isDecreasing = fit.direction === 'decreasing';
  const halfLabel = isDecreasing ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
  const ciLegendText = t('spectro.fourPlCiBand');
  const ciLegendW = Math.max(82, ciLegendText.length * 6.0 + 26);
  const ciLegendX = isDecreasing ? pad.l + 8 : pad.l + plotW - ciLegendW - 8;
  const ciLegendY = pad.t + plotH - 24;
  const ecX = xOfLog(fit.logEc50);
  const yMid = (fit.bottom + fit.top) / 2;
  const ecY = yOf(yMid);
  const ecInView = fit.logEc50 >= logXMin && fit.logEc50 <= logXMax;

  const ecText = `${halfLabel} = ${fmtSci(fit.ec50, 4)}`;
  const ecPillW = Math.max(88, ecText.length * 6.2 + 14);
  const ecPillH = 20;
  const preferRight = ecX + 10 + ecPillW <= pad.l + plotW - 4;
  const rawPillX = preferRight ? ecX + 10 : ecX - ecPillW - 10;
  const preferAbove = isDecreasing ? preferRight : !preferRight;
  const rawPillY = preferAbove ? ecY - ecPillH - 8 : ecY + 8;
  const ecPillX = Math.max(pad.l + 4, Math.min(pad.l + plotW - ecPillW - 4, rawPillX));
  const ecPillY = Math.max(pad.t + 4, Math.min(pad.t + plotH - ecPillH - 4, rawPillY));

  const predInPlot = hasValidPred && pred.logValue >= logXMin && pred.logValue <= logXMax;
  const predX = predInPlot ? xOfLog(pred.logValue) : null;
  const predY = hasValidPred ? yOf(readingVal) : null;
  const sampleText = hasValidPred ? `${t('spectro.fourPlSampleShort')}: ${fmtSci(pred.value, 4)}` : '';
  const samplePillW = Math.max(82, sampleText.length * 6.0 + 14);
  const samplePillH = 19;
  let samplePillX = 0;
  let samplePillY = 0;
  if (predInPlot) {
    const sRight = predX + 10 + samplePillW <= pad.l + plotW - 4;
    samplePillX = Math.max(pad.l + 4, Math.min(pad.l + plotW - samplePillW - 4, sRight ? predX + 10 : predX - samplePillW - 10));
    samplePillY = Math.max(pad.t + 4, Math.min(pad.t + plotH - samplePillH - 4, predY > pad.t + plotH * 0.4 ? predY - samplePillH - 8 : predY + 8));
  }

  let hoverInfo = null;
  if (hoverLogX != null) {
    const hx = xOfLog(hoverLogX);
    const hyVal = fit.bottom + (fit.top - fit.bottom) / (1 + Math.pow(10, (fit.logEc50 - hoverLogX) * fit.hillSlope));
    const hy = yOf(hyVal);
    const hxVal = Math.pow(10, hoverLogX);
    const label = `x: ${fmtSci(hxVal, 3)} · y: ${fmtSci(hyVal, 3)}`;
    const boxW = Math.max(118, label.length * 6.2 + 16);
    const placeLeft = hx > pad.l + plotW * 0.52;
    const boxX = placeLeft ? pad.l + 6 : pad.l + plotW - boxW - 6;
    const boxY = pad.t + 6;
    hoverInfo = { hx, hy, label, boxW, boxX, boxY };
  }

  function handlePointerMove(e) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const sx = ((e.clientX - rect.left) / rect.width) * svgW;
    const sy = ((e.clientY - rect.top) / rect.height) * svgH;
    if (sx < pad.l || sx > pad.l + plotW || sy < pad.t || sy > pad.t + plotH) {
      setHoverLogX(null);
      return;
    }
    setHoverLogX(logXMin + ((sx - pad.l) / plotW) * logSpan);
  }

  return (
    <figure className="diagram">
      <svg
        ref={svgRef}
        className="diagram-svg"
        viewBox={`0 0 ${svgW} ${svgH}`}
        role="img"
        aria-label={t('spectro.fourPlChartAria', { label: halfLabel })}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHoverLogX(null)}
        style={{ touchAction: 'none' }}
      >
        {/* Horizontal Y gridlines */}
        {yTicks.map((yv, idx) => (
          <line
            key={`gy-${idx}`}
            data-role="grid"
            x1={pad.l}
            y1={yOf(yv)}
            x2={pad.l + plotW}
            y2={yOf(yv)}
            stroke={c.grid}
            strokeWidth="1"
            strokeDasharray="2 3"
          />
        ))}

        {/* Vertical decade gridlines */}
        {xTicks.map((xt, idx) => (
          <line
            key={`gx-${idx}`}
            data-role="grid"
            x1={xOfLog(xt.lx)}
            y1={pad.t}
            x2={xOfLog(xt.lx)}
            y2={pad.t + plotH}
            stroke={c.grid}
            strokeWidth="1"
            strokeOpacity="0.6"
          />
        ))}

        {/* Axes & ticks */}
        <g className="diagram-axis">
          <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} stroke={c.axis} strokeWidth="1" />
          <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} stroke={c.axis} strokeWidth="1" />
          {xTicks.map((xt, idx) => {
            const x = xOfLog(xt.lx);
            return (
              <g key={`xt-${idx}`}>
                <line x1={x} y1={pad.t + plotH} x2={x} y2={pad.t + plotH + 4} stroke={c.axis} strokeWidth="1" />
                <text
                  x={x}
                  y={pad.t + plotH + 15}
                  textAnchor="middle"
                  fill={c.label}
                  fontSize="9"
                  fontFamily="var(--font-num)"
                >
                  {xt.label}
                </text>
              </g>
            );
          })}
          {yTicks.map((yv, idx) => {
            const y = yOf(yv);
            return (
              <g key={`yt-${idx}`}>
                <line x1={pad.l - 4} y1={y} x2={pad.l} y2={y} stroke={c.axis} strokeWidth="1" />
                <text
                  x={pad.l - 7}
                  y={y + 3}
                  textAnchor="end"
                  fill={c.label}
                  fontSize="9"
                  fontFamily="var(--font-num)"
                >
                  {fmtSci(yv, 3)}
                </text>
              </g>
            );
          })}
          <text x={pad.l + plotW / 2} y={svgH - 7} textAnchor="middle" className="diagram-axis-label">
            {t('spectro.fourPlAxisX')}
          </text>
          <text
            x={14}
            y={pad.t + plotH / 2}
            textAnchor="middle"
            className="diagram-axis-label"
            transform={`rotate(-90 14 ${pad.t + plotH / 2})`}
          >
            {t('spectro.fourPlAxisY')}
          </text>
        </g>

        {/* Delta-method 95% confidence band beneath the fitted curve */}
        {ciBandD && (
          <path
            className="fourpl-ci-band"
            d={ciBandD}
            fill={c.curve}
            fillOpacity="0.16"
            stroke={c.curve}
            strokeWidth="0.9"
            strokeDasharray="3 3"
            strokeOpacity="0.4"
          />
        )}

        {/* Fitted 4PL sigmoidal curve */}
        <path
          d={curveD}
          fill="none"
          stroke={c.curve}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* EC50 / IC50 dashed crosshair and callout */}
        {ecInView && (
          <g>
            <line
              x1={pad.l}
              y1={ecY}
              x2={ecX}
              y2={ecY}
              stroke={c.eq}
              strokeWidth="1.2"
              strokeDasharray="4 3"
            />
            <line
              x1={ecX}
              y1={ecY}
              x2={ecX}
              y2={pad.t + plotH}
              stroke={c.eq}
              strokeWidth="1.2"
              strokeDasharray="4 3"
            />
            <circle cx={ecX} cy={ecY} r="4" fill="var(--surface-2)" stroke={c.curve} strokeWidth="2" />
            <rect
              x={ecPillX}
              y={ecPillY}
              width={ecPillW}
              height={ecPillH}
              rx={4}
              fill="var(--surface-2)"
              stroke={c.eq}
              strokeWidth="1"
            />
            <text
              x={ecPillX + ecPillW / 2}
              y={ecPillY + 13}
              textAnchor="middle"
              fill="var(--text)"
              fontSize="9.5"
              fontWeight="600"
              fontFamily="var(--font-num)"
            >
              {ecText}
            </text>
          </g>
        )}

        {/* Experimental data points */}
        {points.map((pt, idx) => (
          <circle
            key={`pt-${idx}`}
            cx={xOfLog(Math.log10(pt.x))}
            cy={yOf(pt.y)}
            r="3.5"
            fill={c.point}
            stroke="var(--surface-2)"
            strokeWidth="1.4"
          />
        ))}

        {/* Unknown sample interpolation projection */}
        {hasValidPred && (
          <g>
            {predInPlot ? (
              <>
                <line
                  x1={pad.l}
                  y1={predY}
                  x2={predX}
                  y2={predY}
                  stroke={c.fit}
                  strokeWidth="1.3"
                  strokeDasharray="3 3"
                />
                <line
                  x1={predX}
                  y1={predY}
                  x2={predX}
                  y2={pad.t + plotH}
                  stroke={c.fit}
                  strokeWidth="1.3"
                  strokeDasharray="3 3"
                />
                <circle cx={predX} cy={predY} r="5" fill={c.fit} stroke="var(--surface-2)" strokeWidth="1.8" />
                <rect
                  x={samplePillX}
                  y={samplePillY}
                  width={samplePillW}
                  height={samplePillH}
                  rx={4}
                  fill="var(--surface-2)"
                  stroke={c.fit}
                  strokeWidth="1"
                />
                <text
                  x={samplePillX + samplePillW / 2}
                  y={samplePillY + 12.5}
                  textAnchor="middle"
                  fill={c.fit}
                  fontSize="9"
                  fontWeight="600"
                  fontFamily="var(--font-num)"
                >
                  {sampleText}
                </text>
              </>
            ) : (
              <line
                x1={pad.l}
                y1={predY}
                x2={pad.l + plotW}
                y2={predY}
                stroke={c.fit}
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            )}
          </g>
        )}

        {/* 95% CI band legend item */}
        {ciBandD && (
          <g className="diagram-key" transform={`translate(${ciLegendX}, ${ciLegendY})`}>
            <rect
              x="0"
              y="0"
              width={ciLegendW}
              height="18"
              rx="4"
              fill="var(--surface-2)"
              fillOpacity="0.88"
              stroke="var(--border)"
              strokeWidth="0.8"
            />
            <rect
              x="6"
              y="4"
              width="12"
              height="10"
              rx="2"
              fill={c.curve}
              fillOpacity="0.16"
              stroke={c.curve}
              strokeWidth="0.9"
              strokeDasharray="2 2"
              strokeOpacity="0.4"
            />
            <text x="23" y="12" fontSize="9" fill="var(--text-dim)">
              {ciLegendText}
            </text>
          </g>
        )}

        {/* Interactive hover crosshair & live coordinate HUD */}
        {hoverInfo && (
          <g data-export-ignore="true" pointerEvents="none">
            <line
              x1={hoverInfo.hx}
              y1={pad.t}
              x2={hoverInfo.hx}
              y2={pad.t + plotH}
              stroke="var(--text-dim)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              x1={pad.l}
              y1={hoverInfo.hy}
              x2={pad.l + plotW}
              y2={hoverInfo.hy}
              stroke="var(--text-dim)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              cx={hoverInfo.hx}
              cy={hoverInfo.hy}
              r="3.8"
              fill={c.curve}
              stroke="var(--surface-2)"
              strokeWidth="1.6"
            />
            <rect
              x={hoverInfo.boxX}
              y={hoverInfo.boxY}
              width={hoverInfo.boxW}
              height={20}
              rx={4}
              fill="var(--surface)"
              stroke="var(--border-strong)"
              strokeWidth="1"
            />
            <text
              x={hoverInfo.boxX + hoverInfo.boxW / 2}
              y={hoverInfo.boxY + 13}
              textAnchor="middle"
              fill="var(--text)"
              fontSize="9.5"
              fontFamily="var(--font-num)"
            >
              {hoverInfo.label}
            </text>
          </g>
        )}
      </svg>
      <div className="diagram-foot">
        <figcaption className="diagram-caption">
          {t('spectro.fourPlChartCaption', { label: halfLabel })}
        </figcaption>
      </div>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase="fourpl-dose-response"
        title={t('spectro.fourPlChartTitle')}
        theme={theme}
        extraActions={hasCiBand ? (
          <button
            type="button"
            className={`chip${showCiBand ? ' is-active' : ''}`}
            aria-pressed={showCiBand}
            onClick={() => setShowCiBand((v) => !v)}
            style={showCiBand ? {
              background: 'var(--accent-soft)',
              borderColor: 'var(--accent-line)',
              color: 'var(--accent)',
            } : undefined}
          >
            {ciLegendText}
          </button>
        ) : null}
      />
    </figure>
  );
}

export default function SpectroTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const isFourPlRestored = restored?.mode === 'fourpl';
  const [mode, setMode] = useState(restored?.mode ?? 'absorbance');
  const [epsilon, setEpsilon] = useState(restored?.epsilon != null ? String(restored.epsilon) : '15000');
  const [conc, setConc] = useState(restored?.conc != null ? String(restored.conc) : '0.00005');
  const [path, setPath] = useState(restored?.pathCm != null ? String(restored.pathCm) : '1');
  const [absorbance, setAbsorbance] = useState(restored?.absorbance != null ? String(restored.absorbance) : '0.75');
  const [ptsText, setPtsText] = useState(
    !isFourPlRestored && restored?.ptsText != null
      ? restored.ptsText
      : '0, 0.02\n0.2, 0.11\n0.4, 0.21\n0.6, 0.31\n0.8, 0.41',
  );
  const [reading, setReading] = useState(
    !isFourPlRestored && restored?.reading != null ? String(restored.reading) : '0.25',
  );
  const [weight, setWeight] = useState(!isFourPlRestored && restored?.weight != null ? restored.weight : 'none');
  const [fourPlPtsText, setFourPlPtsText] = useState(
    isFourPlRestored && restored?.ptsText != null ? restored.ptsText : FOURPL_PRESETS[0].ptsText,
  );
  const [fourPlReading, setFourPlReading] = useState(
    isFourPlRestored
      ? (restored?.reading != null ? String(restored.reading) : '')
      : FOURPL_PRESETS[0].reading,
  );
  const [fourPlWeight, setFourPlWeight] = useState(
    isFourPlRestored && restored?.weight != null ? restored.weight : 'none',
  );
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);

  /*
   * The photometer's own numbers, collapsed by default.
   *
   * Defaults rather than blanks, for the same reason the weighing tab has them:
   * a budget with a missing input reports less uncertainty than there is, and
   * the user has no way to tell it was incomplete. ±0.003 A is the typical
   * single-monochromator specification and ±0.05 mm the standard cell
   * tolerance, so the defaults describe the instrument a teaching lab has.
   */
  const [uncOpen, setUncOpen] = useState(false);
  const [pathTolMm, setPathTolMm] = useState('0.05');
  const [accuracyA, setAccuracyA] = useState(String(SPECTROPHOTOMETER_ACCURACY_A));

  /*
   * The budget for Beer's law, in whichever direction the tab was asked.
   *
   *   A = ε · c · l   ⟹   c = A / (ε · l)
   *
   * All three are a product, so relative uncertainties add in quadrature. The
   * two instrument terms behave differently and that is the point of showing
   * them apart: the cell's is a fixed 0.29% of the path, while the photometer's
   * is a fixed 0.003 A — negligible against a reading of 0.8 and dominant
   * against one of 0.05.
   *
   * `ε` carries no uncertainty of its own here. A tabulated molar absorptivity
   * is quoted to more digits than it deserves, but the error in it is a
   * *property of the substance and the wavelength*, not of this measurement —
   * inventing a number for it would put a term in the budget that the user
   * cannot check. The caveat below says so instead.
   */
  const budget = useMemo(() => {
    const shownOut = shownFor(out, 'mode', mode);
    if (!shownOut || mode === 'curve' || mode === 'fourpl') return null;
    /*
     * The path length is taken from the field the calculation already used, not
     * asked for a second time in cm-to-mm disguise. Two inputs for one physical
     * quantity is a budget that can disagree with the result it is qualifying —
     * and the user would have no way to see which one the answer came from.
     */
    const pathCm = n(path);
    if (!Number.isFinite(pathCm) || pathCm <= 0) return null;
    const pathMmValue = pathCm * 10;
    try {
      const readingAbs = mode === 'absorbance' ? shownOut.absorbance : n(absorbance);
      const meter = spectrophotometerUncertainty({ absorbance: readingAbs, accuracyA: n(accuracyA) });
      /*
       * The cell only enters the budget when the cell's own path is a *divisor*
       * in the answer. In absorbance mode the tab is given c and l and returns
       * A — the path is already folded into the answer, and no uncertainty on
       * it can move a number that was computed from it as a known input. Showing
       * a path row there would claim a contribution that does not exist.
       *
       * In concentration mode the answer is A/(ε·l), so the path's uncertainty
       * divides into the result and belongs.
       */
      const usesCell = mode === 'concentration';
      const cell = usesCell
        ? cuvetteUncertainty({ pathMm: pathMmValue, toleranceMm: n(pathTolMm) })
        : null;
      // The cell's uncertainty is absolute in mm and the product term needs it
      // in the same units as the path, so it is scaled to cm here rather than
      // the path being converted in the product — the returned `cell` stays in
      // mm, which is what its own row displays.
      const combined = productUncertainty(usesCell ? [
        { value: readingAbs, unc: meter.unc, power: 1 },
        { value: pathCm, unc: cell.unc / 10, power: 1 },
      ] : [
        { value: readingAbs, unc: meter.unc, power: 1 },
      ]);
      /*
       * The relative uncertainty belongs to the *result*, and the result is a
       * different quantity in each direction:
       *
       *   - absorbance mode returns A, and the cell plays no part in A — the
       *     photometer's own term is the whole of it.
       *   - concentration mode returns c = A/(ε·l), where the cell's path is a
       *     divisor and does contribute.
       *
       * Using the product's figure for both put 0.436% in the panel while the
       * result above it said 0.327% — two relative uncertainties for one
       * calculation, which is the defect this panel exists to prevent, in the
       * direction that overstates.
       */
      const resultRelative = mode === 'absorbance'
        ? (readingAbs === 0 ? 0 : meter.unc / readingAbs)
        : (combined.value === 0 ? 0 : combined.unc / combined.value);
      return {
        cell,
        meter,
        combined,
        usesCell,
        relative: resultRelative,
        // The concentration is the result in one direction and the input in the
        // other, so the budget reports the *reading* in both cases and the
        // caller decides what to attach it to.
        reading: readingAbs,
      };
    } catch {
      // An unparseable tolerance is not a reason to lose the main result; the
      // panel says the budget is unavailable instead of showing a zero.
      return null;
    }
  }, [out, mode, path, pathTolMm, accuracyA, absorbance]);

  useEffect(() => {
    setOut(null);
    setErr(null);
  }, [mode, epsilon, conc, path, absorbance, ptsText, reading, weight, fourPlPtsText, fourPlReading, fourPlWeight]);

  function parsePoints(text) {
    const pts = [];
    for (const line of String(text).split('\n')) {
      const parts = line.trim().split(/[\s,，\t;]+/).filter(Boolean);
      if (parts.length < 2) continue;
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push({ x, y });
    }
    return pts;
  }

  function run() {
    try {
      let r;
      let inputs;
      if (mode === 'absorbance') {
        inputs = { mode, epsilon: n(epsilon), conc: n(conc), pathCm: n(path) };
        r = beerLambert(inputs);
      } else if (mode === 'concentration') {
        inputs = { mode, epsilon: n(epsilon), absorbance: n(absorbance), pathCm: n(path) };
        r = beerLambert(inputs);
      } else if (mode === 'fourpl') {
        const pts = parsePoints(fourPlPtsText);
        const fit = fitFourPL(pts, { weight: fourPlWeight });
        const hasReading = String(fourPlReading).trim() !== '';
        const readingVal = hasReading ? n(fourPlReading) : null;
        const pred = hasReading ? interpolateFourPL(fit, readingVal) : null;
        inputs = {
          mode: 'fourpl',
          ptsText: fourPlPtsText,
          weight: fourPlWeight,
          reading: readingVal,
        };
        r = { fit, pred, points: pts, reading: readingVal };
      } else {
        const pts = parsePoints(ptsText);
        const fit = standardCurve(pts, { weight });
        const pred = predictFromCurve(fit, n(reading));
        inputs = { mode, ptsText, reading: n(reading), weight };
        r = { fit, pred, points: pts };
      }
      setOut({ mode, ...r });
      setErr(null);
      onRecord({ kind: 'spectro', inputs, outputs: r, summary: recordSummary({ kind: 'spectro', inputs, outputs: r }, t) });
    } catch (e) {
      setErr(errorMessage(e, t));
      setOut(null);
    }
  }

  const warnMsg = (w) => (w ? errorMessage({ code: w.code, params: w.params }, t) : null);

  // Gate every result block on the mode the result was computed in. The reset
  // effect runs *after* render, so on the render where the mode changes `out`
  // still holds the previous mode's shape — and `out.pred.value` on an
  // absorbance result is a crash, not a stale number. Tagging the result with
  // its own mode makes the mismatch impossible to render.
  const shown = shownFor(out, 'mode', mode);

  /*
   * Beer-Lambert, shown both directions.
   *
   * The same equation is solved two ways depending on which variable the user
   * supplied, and writing out the substitution is what lets them check that
   * the extinction coefficient and path length they entered are the ones that
   * produced the answer.
   */
  const worked = useMemo(() => {
    if (!shown) return null;
    if (mode === 'absorbance') {
      return [
        { term: t('common.worked_Beer'), value: '' },
        {
          term: 'A',
          value: t('common.worked_BeerConc', {
            epsilon: fmtSci(n(epsilon), 4),
            path: fmt(n(path), 4),
            conc: fmtSci(n(conc), 4),
            abs: fmt(shown.absorbance ?? 0, 4),
          }),
        },
      ];
    }
    if (mode === 'concentration') {
      return [
        {
          term: 'c',
          value: t('common.worked_BeerSolve', {
            abs: fmt(n(absorbance), 4),
            epsilon: fmtSci(n(epsilon), 4),
            path: fmt(n(path), 4),
            conc: fmtSci(shown.conc ?? 0, 4),
          }),
        },
      ];
    }
    if (mode === 'fourpl') {
      const fit = shown.fit;
      if (!fit) return null;
      const halfLabel = fit.direction === 'decreasing' ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
      const steps = [
        {
          term: t('spectro.fourPlWorkedModel'),
          value: `y = Bottom + (Top - Bottom) / (1 + 10^((log10(${halfLabel}) - log10(x)) * HillSlope))`,
        },
        ...(fit.weight && fit.weight !== 'none' ? [{
          term: t('spectro.weightMethod'),
          value: t(`spectro.fourPlWeight_${FOURPL_WEIGHT_KEY_SUFFIX[fit.weight]}`),
        }] : []),
        {
          term: halfLabel,
          value: t('spectro.fourPlWorkedParams', {
            ec50: fmtSci(fit.ec50, 4),
            logEc50: fmt(fit.logEc50, 4),
            hillSlope: fmt(fit.hillSlope, 4),
            bottom: fmtSci(fit.bottom, 4),
            top: fmtSci(fit.top, 4),
          }),
        },
        {
          term: t('spectro.fourPlWorkedFit'),
          value: t('spectro.fourPlWorkedFitVal', {
            r2: fmt(fit.r2, 5),
            rmse: fmtSci(fit.rmse, 4),
            n: fit.n,
            iter: fit.iterations,
          }),
        },
      ];
      if (fit.ci95?.ec50) {
        steps.push({
          term: t('spectro.fourPlWorkedCi95'),
          value: t('spectro.fourPlWorkedCi95Val', {
            label: halfLabel,
            lo: fmtSci(fit.ci95.ec50[0], 4),
            hi: fmtSci(fit.ci95.ec50[1], 4),
            logLo: fit.ci95.logEc50 ? fmt(fit.ci95.logEc50[0], 3) : '—',
            logHi: fit.ci95.logEc50 ? fmt(fit.ci95.logEc50[1], 3) : '—',
            df: fit.ci95.df ?? Math.max(fit.n - 4, 1),
            tCrit: fit.ci95.tCrit != null ? fmt(fit.ci95.tCrit, 3) : '—',
          }),
        });
      }
      if (shown.pred) {
        steps.push({
          term: t('spectro.fourPlWorkedSample'),
          value: shown.pred.outOfAsymptote
            ? t('spectro.fourPlWorkedOutOfAsymptote', {
              reading: fmtSci(shown.reading, 4),
              bottom: fmtSci(fit.bottom, 4),
              top: fmtSci(fit.top, 4),
            })
            : t('spectro.fourPlWorkedInterp', {
              reading: fmtSci(shown.reading, 4),
              value: fmtSci(shown.pred.value, 4),
              logValue: fmt(shown.pred.logValue, 4),
            }),
        });
      }
      return steps;
    }
    return [
      { term: t('common.worked_CurveFit'), value: '' },
      ...(shown.fit?.weight && shown.fit.weight !== 'none' ? [{
        term: t('spectro.weightMethod'),
        value: t(`spectro.weight_${WEIGHT_KEY_SUFFIX[shown.fit.weight]}`),
      }] : []),
      {
        term: 'k, b',
        value: t('common.worked_CurveFitStep', {
          slope: fmt(shown.fit?.slope ?? 0, 5),
          intercept: fmt(shown.fit?.intercept ?? 0, 5),
        }),
      },
      {
        term: 'c',
        value: t('common.worked_CurvePredict', {
          reading: fmt(n(reading), 4),
          intercept: fmt(shown.fit?.intercept ?? 0, 5),
          slope: fmt(shown.fit?.slope ?? 0, 5),
          conc: fmtSci(shown.pred?.value ?? 0, 4),
        }),
      },
    ];
  }, [shown, mode, epsilon, conc, path, absorbance, reading, t]);

  const isBeerMode = mode === 'absorbance' || mode === 'concentration';

  return (
    <Card>
      <div className="field">
        <label htmlFor="spectro-mode">{t('spectro.mode')}</label>
        <select id="spectro-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="absorbance">{t('spectro.mode_absorbance')}</option>
          <option value="concentration">{t('spectro.mode_concentration')}</option>
          <option value="curve">{t('spectro.mode_curve')}</option>
          <option value="fourpl">{t('spectro.mode_fourpl')}</option>
        </select>
      </div>

      {isBeerMode && (
        <>
          <NumField label={t('spectro.epsilon')} value={epsilon} onChange={setEpsilon} min="0"
            hint={t('spectro.epsilonHint')} />
          <NumField label={t('spectro.path')} value={path} onChange={setPath} min="0"
            hint={t('spectro.pathHint')} />
          {mode === 'absorbance'
            ? <NumField label={t('spectro.conc')} value={conc} onChange={setConc} min="0" hint={t('spectro.concHint')} />
            : <NumField label={t('spectro.absorbance')} value={absorbance} onChange={setAbsorbance} min="0" />}
        </>
      )}

      {mode === 'curve' && (
        <>
          <div className="field">
            <label htmlFor="std-points">{t('spectro.points')}</label>
            <textarea id="std-points" className="points-input" rows={5} value={ptsText}
              onChange={(e) => setPtsText(e.target.value)} spellCheck={false} />
            <div className="hint">{t('spectro.pointsHint')}</div>
          </div>
          <NumField label={t('spectro.reading')} value={reading} onChange={setReading}
            hint={t('spectro.readingHint')} />
          <div className="field">
            <span className="field-label" id="spectro-weight-label">{t('spectro.weightLabel')}</span>
            <div className="seg" role="radiogroup" aria-labelledby="spectro-weight-label">
              {[
                ['none', t('spectro.weight_none')],
                ['1/x', t('spectro.weight_1x')],
                ['1/x2', t('spectro.weight_1x2')],
              ].map(([w, label]) => (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={weight === w}
                  className={`seg-btn${weight === w ? ' is-on' : ''}`}
                  onClick={() => setWeight(w)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="hint">{t('spectro.weightHint')}</div>
          </div>
        </>
      )}

      {mode === 'fourpl' && (
        <>
          <div className="field">
            <span className="field-label">{t('spectro.fourPlPresets')}</span>
            <div className="chip-row" role="group" aria-label={t('spectro.fourPlPresets')}>
              {FOURPL_PRESETS.map((preset) => {
                const active = fourPlPtsText.trim() === preset.ptsText && fourPlReading.trim() === preset.reading;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip${active ? ' is-active' : ''}`}
                    onClick={() => {
                      setFourPlPtsText(preset.ptsText);
                      setFourPlReading(preset.reading);
                    }}
                  >
                    {t(preset.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <label htmlFor="fourpl-points">{t('spectro.fourPlPoints')}</label>
            <textarea
              id="fourpl-points"
              className="points-input"
              rows={6}
              value={fourPlPtsText}
              onChange={(e) => setFourPlPtsText(e.target.value)}
              spellCheck={false}
            />
            <div className="hint">{t('spectro.fourPlPointsHint')}</div>
          </div>
          <NumField
            id="fourpl-reading"
            label={t('spectro.fourPlReading')}
            value={fourPlReading}
            onChange={setFourPlReading}
            hint={t('spectro.fourPlReadingHint')}
          />
          <div className="field">
            <span className="field-label" id="fourpl-weight-label">{t('spectro.weightLabel')}</span>
            <div className="seg" role="radiogroup" aria-labelledby="fourpl-weight-label">
              {[
                ['none', t('spectro.weight_none')],
                ['1/y', t('spectro.fourPlWeight_1y')],
                ['1/y2', t('spectro.fourPlWeight_1y2')],
              ].map(([w, label]) => (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={fourPlWeight === w}
                  className={`seg-btn${fourPlWeight === w ? ' is-on' : ''}`}
                  onClick={() => setFourPlWeight(w)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="hint">{t('spectro.fourPlWeightHint')}</div>
          </div>
        </>
      )}

      <button className="primary" onClick={run}>{t('common.calc')}</button>
      {err && <Err>{err}</Err>}

      {shown?.mode === 'absorbance' && (
        <>
          <Result value={fmt(shown.absorbance, 5)} unit="AU"
            note={t('spectro.absNote')}
            rows={[[t('spectro.absorbance'), fmt(shown.absorbance, 5)]]}
            unc={uncOpen && budget ? {
              ...fmtMeasured(shown.absorbance, budget.meter.unc, { unit: ' AU' }),
              detail: `${t('unc.uncRelative')} ${fmtSci(budget.meter.unc / (shown.absorbance || 1) * 100, 3)}%`,
            } : null}
            worked={worked} workedLabel={t('common.worked')} />
          {warnMsg(shown.linearityWarning) && <Warn>{warnMsg(shown.linearityWarning)}</Warn>}
        </>
      )}

      {shown?.mode === 'concentration' && (
        <>
          {/* A weak absorber at a short path gives a concentration far below
              1e-8, which fmt rounds to "0" — the reading would say the sample
              is blank. fmtSci keeps the magnitude visible. */}
          <Result value={fmtSci(shown.conc, 4)} unit="mol/L"
            note={t('spectro.concNote')}
            rows={[
              [t('spectro.conc'), `${fmtSci(shown.conc, 4)} mol/L`],
              [t('spectro.concUm'), `${fmtSci(shown.conc * 1e6, 4)} µmol/L`],
            ]}
            unc={uncOpen && budget ? {
              ...fmtMeasured(shown.conc, budget.relative * shown.conc, { unit: ' mol/L' }),
              detail: `${t('unc.uncRelative')} ${fmtSci(budget.relative * 100, 3)}%`,
            } : null}
            worked={worked} workedLabel={t('common.worked')} />
          {warnMsg(shown.linearityWarning) && <Warn>{warnMsg(shown.linearityWarning)}</Warn>}
        </>
      )}

      {shown?.mode === 'curve' && (
        <>
          <div className="result">
            <CurvePlot points={shown.points} fit={shown.fit} reading={n(reading)} theme={theme} />
            <div className="result-main">
              {fmtSci(shown.pred.value, 6)}<span className="unit">{t('spectro.predictedConc')}</span>
            </div>
            <div className="result-note">{t('spectro.curveNote', { r2: fmt(shown.fit.r2, 5) })}</div>
            <div className="result-grid">
              <div><span>{t('spectro.slope')}</span><strong>{fmt(shown.fit.slope, 5)}</strong></div>
              <div><span>{t('spectro.intercept')}</span><strong>{fmt(shown.fit.intercept, 5)}</strong></div>
              <div><span>{t('spectro.r2')}</span><strong>{fmt(shown.fit.r2, 5)}</strong></div>
              <div><span>{t('spectro.range')}</span><strong>{fmt(shown.fit.xMin, 4)} – {fmt(shown.fit.xMax, 4)}</strong></div>
              {/* The slope's uncertainty, which is the number that says whether
                  the calibration is precise enough to be worth using. A slope
                  of 15000 ± 4000 and one of 15000 ± 20 are different
                  measurements that print the same R². */}
              <div><span>{t('spectro.slopeError')}</span><strong>± {fmtSci(shown.fit.slopeStdError, 3)}</strong></div>
              <div><span>{t('spectro.residError')}</span><strong>{fmtSci(shown.fit.standardError, 3)}</strong></div>
              <div>
                <span>{t('spectro.weightMethod')}</span>
                <strong>{t(`spectro.weight_${WEIGHT_KEY_SUFFIX[shown.fit.weight ?? 'none'] ?? 'none'}`)}</strong>
              </div>
            </div>

            {shown.fit.backCalc?.length > 0 && (
              <div style={{ marginTop: 'var(--s4)' }}>
                <div className="hint">{t('spectro.backCalcTitle')}</div>
                <table className="series-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('spectro.backCalcNominal')}</th>
                      <th scope="col">{t('spectro.backCalcMeasured')}</th>
                      <th scope="col">{t('spectro.backCalcConc')}</th>
                      <th scope="col">{t('spectro.backCalcRe')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.fit.backCalc.map((row, idx) => {
                      const highRe = row.rePct != null && Math.abs(row.rePct) > 15;
                      return (
                        <tr
                          key={idx}
                          style={highRe ? { background: 'var(--warn-soft)', color: 'var(--warn-ink)' } : undefined}
                        >
                          <td style={{ fontFamily: 'var(--font-num)' }}>{fmt(row.x, 4)}</td>
                          <td style={{ fontFamily: 'var(--font-num)' }}>{fmt(row.y, 4)}</td>
                          <td style={{ fontFamily: 'var(--font-num)' }}>{row.xCalc != null ? fmt(row.xCalc, 4) : '—'}</td>
                          <td style={{ fontFamily: 'var(--font-num)' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              {highRe && <Icons.warning />}
                              {row.rePct != null ? `${row.rePct >= 0 ? '+' : ''}${fmt(row.rePct, 1)}%` : '—'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* The residual plot, which is what actually answers "is a line
                appropriate here" — see the note on ResidualPlot. */}
            <div className="residual-block">
              <div className="hint">{t('spectro.residualNote')}</div>
              <ResidualPlot points={shown.points} fit={shown.fit} theme={theme} />
            </div>
          </div>
          {shown.pred.outOfRange && (
            <Warn>{t('spectro.outOfRange', { min: fmt(shown.fit.xMin, 4), max: fmt(shown.fit.xMax, 4) })}</Warn>
          )}
          <Worked steps={worked} label={t('common.worked')} />
          {shown.fit.r2 < 0.99 && <Warn>{t('spectro.lowR2', { r2: fmt(shown.fit.r2, 4) })}</Warn>}
        </>
      )}

      {shown?.mode === 'fourpl' && (() => {
        const fit = shown.fit;
        const pred = shown.pred;
        const isDecreasing = fit.direction === 'decreasing';
        const halfLabel = isDecreasing ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
        const logLabel = isDecreasing ? t('spectro.fourPlLogIc50') : t('spectro.fourPlLogEc50');
        const weightSuffix = FOURPL_WEIGHT_KEY_SUFFIX[fit.weight ?? 'none'] ?? 'none';
        const weightText = weightSuffix === 'none'
          ? t('spectro.weight_none')
          : t(`spectro.fourPlWeight_${weightSuffix}`);

        return (
          <>
            <Result
              title={halfLabel}
              value={fmtSci(fit.ec50, 4)}
              unit={halfLabel}
              note={t('spectro.fourPlNote', { n: fit.n, weight: weightText })}
              rows={[
                ...(fit.ci95?.ec50 ? [[
                  t('spectro.fourPlEc50Ci95', { label: halfLabel }),
                  `${fmtSci(fit.ci95.ec50[0], 4)} – ${fmtSci(fit.ci95.ec50[1], 4)}`,
                ]] : []),
                [
                  logLabel,
                  fit.se?.logEc50 != null
                    ? `${fmt(fit.logEc50, 3)} ± ${fmt(fit.se.logEc50, 3)}`
                    : fmt(fit.logEc50, 3),
                ],
                ...(fit.ci95?.logEc50 ? [[
                  t('spectro.fourPlLogEc50Ci95', { label: logLabel }),
                  `${fmt(fit.ci95.logEc50[0], 3)} – ${fmt(fit.ci95.logEc50[1], 3)}`,
                ]] : []),
                [
                  t('spectro.fourPlHillSlope'),
                  fit.se?.hillSlope != null
                    ? `${fmt(fit.hillSlope, 3)} ± ${fmt(fit.se.hillSlope, 3)}`
                    : fmt(fit.hillSlope, 3),
                ],
                [
                  t('spectro.fourPlBottom'),
                  fit.se?.bottom != null
                    ? `${fmtSci(fit.bottom, 3)} ± ${fmtSci(fit.se.bottom, 3)}`
                    : fmtSci(fit.bottom, 3),
                ],
                [
                  t('spectro.fourPlTop'),
                  fit.se?.top != null
                    ? `${fmtSci(fit.top, 3)} ± ${fmtSci(fit.se.top, 3)}`
                    : fmtSci(fit.top, 3),
                ],
                [t('spectro.r2'), fmt(fit.r2, 5)],
                [t('spectro.fourPlRmse'), fmtSci(fit.rmse, 3)],
              ]}
              worked={worked}
              workedLabel={t('common.worked')}
            />

            {pred && pred.outOfAsymptote && (
              <Warn>
                {t('spectro.fourPlOutOfAsymptote', {
                  reading: fmtSci(shown.reading, 4),
                  bottom: fmtSci(fit.bottom, 3),
                  top: fmtSci(fit.top, 3),
                })}
              </Warn>
            )}

            {pred && !pred.outOfAsymptote && (
              <>
                <div className="result" role="status" aria-live="polite">
                  <div className="result-body">
                    <div className="result-note" style={{ marginTop: 0, marginBottom: 'var(--s1)' }}>
                      {t('spectro.fourPlInterpTitle')}
                    </div>
                    <div className="result-main">
                      <span>{fmtSci(pred.value, 4)}</span>
                      <span className="unit">{t('spectro.fourPlInterpUnit')}</span>
                    </div>
                    <div className="result-note">
                      {t('spectro.fourPlInterpNote', {
                        reading: fmtSci(shown.reading, 4),
                        logValue: fmt(pred.logValue, 3),
                      })}
                    </div>
                  </div>
                </div>
                {pred.outOfRange && (
                  <Warn>
                    {t('spectro.fourPlOutOfRange', {
                      min: fmtSci(pred.range[0], 4),
                      max: fmtSci(pred.range[1], 4),
                    })}
                  </Warn>
                )}
              </>
            )}

            <FourPlCurvePlot
              points={shown.points}
              fit={fit}
              pred={pred}
              readingVal={shown.reading}
              theme={theme}
              t={t}
            />

            {fit.backCalc?.length > 0 && (
              <div className="result">
                <div className="result-body">
                  <div className="hint" style={{ marginTop: 0, marginBottom: 'var(--s2)' }}>
                    {t('spectro.backCalcTitle')}
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="series-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('spectro.backCalcNominal')}</th>
                          <th scope="col">{t('spectro.backCalcMeasured')}</th>
                          <th scope="col">{t('spectro.fourPlBackCalcFitted')}</th>
                          <th scope="col">{t('spectro.backCalcConc')}</th>
                          <th scope="col">{t('spectro.backCalcRe')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fit.backCalc.map((row, idx) => {
                          const hasRe = row.rePct != null;
                          const highRe = hasRe && !row.pass15;
                          return (
                            <tr
                              key={idx}
                              style={highRe ? { background: 'var(--warn-soft)', color: 'var(--warn-ink)' } : undefined}
                            >
                              <td style={{ fontFamily: 'var(--font-num)' }}>{fmtSci(row.x, 4)}</td>
                              <td style={{ fontFamily: 'var(--font-num)' }}>{fmtSci(row.y, 4)}</td>
                              <td style={{ fontFamily: 'var(--font-num)' }}>{fmtSci(row.yHat, 4)}</td>
                              <td style={{ fontFamily: 'var(--font-num)' }}>
                                {row.xCalc != null ? fmtSci(row.xCalc, 4) : '—'}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)' }}>
                                {hasRe ? (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                    <span>{`${row.rePct >= 0 ? '+' : ''}${fmt(row.rePct, 1)}%`}</span>
                                    <span
                                      className={`fourpl-re-badge ${row.pass15 ? 'is-pass' : 'is-fail'}`}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        padding: '1px 6px',
                                        borderRadius: 'var(--r-full)',
                                        fontSize: 'var(--t-xs)',
                                        fontWeight: 500,
                                        background: row.pass15 ? 'var(--ok-soft)' : 'var(--warn-soft)',
                                        color: row.pass15 ? 'var(--ok)' : 'var(--warn-ink)',
                                        border: `1px solid ${row.pass15 ? 'var(--ok)' : 'var(--warn-line)'}`,
                                      }}
                                    >
                                      {row.pass15
                                        ? <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />
                                        : <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />}
                                      {row.pass15 ? t('spectro.fourPlRePass') : t('spectro.fourPlReFail')}
                                    </span>
                                  </span>
                                ) : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </>
        );
      })()}

      {isBeerMode && <Warn>{t('spectro.warning', { max: LINEAR_ABSORBANCE_MAX })}</Warn>}

      {/*
        Not shown in curve or 4PL mode: a standard curve is a regression on measured
        points, and the budget for it is the standard error — which the result
        block already reports. Attaching a photometer budget there would be two
        answers to one question.
      */}
      {isBeerMode && (
        <UncertaintyPanel
          open={uncOpen}
          onToggle={() => setUncOpen((v) => !v)}
          budget={budget}
          state={{}}
          intro={t(mode === 'absorbance' ? 'unc.uncSpectroIntroAbs' : 'unc.uncSpectroIntro')}
          caveats={(
            <>
              <p className="unc-caveat">
                {t(mode === 'absorbance' ? 'unc.uncSpectroNotModelledAbs' : 'unc.uncSpectroNotModelled')}
              </p>
              <p className="unc-caveat">{t('unc.uncSpectroRange')}</p>
            </>
          )}
          fields={(
            <>
              {/* The path itself is already an input above; only its tolerance
                  is asked for here. Hidden in absorbance mode, where the path
                  does not contribute — a field that changes nothing is worse
                  than an absent one, because the user adjusts it and sees no
                  movement in the number below. */}
              {mode === 'concentration' && (
                <NumField label={t('unc.uncCuvettePathTol')} value={pathTolMm} onChange={setPathTolMm} min="0" />
              )}
              <NumField label={t('unc.uncPhotoAccuracy')} value={accuracyA} onChange={setAccuracyA} min="0" />
            </>
          )}
        >
          <Contribution
            label={t('unc.uncPhoto')} value={budget?.meter.value}
            unc={budget?.meter.unc} unit="AU"
          />
          {budget?.cell && (
            <Contribution
              label={t('unc.uncCuvette')} value={budget.cell.value}
              unc={budget.cell.unc} unit="mm"
            />
          )}
        </UncertaintyPanel>
      )}
    </Card>
  );
}
