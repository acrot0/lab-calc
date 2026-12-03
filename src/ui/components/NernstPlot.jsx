import React, { useRef, useMemo } from 'react';
import { useI18n } from '../LocaleContext.jsx';
import { chartColors } from '../chart-colors.mjs';
import { useChartDraw, visibleCount, sizeCanvas } from '../chart-animate.mjs';
import { niceTicks } from './chart-axis.mjs';
import { fmt } from '../format.mjs';
import DiagramToolbar from './DiagramToolbar.jsx';
import {
  HIDDEN_SVG_STYLE,
  drawCrosshairOverlay,
  pointerToCanvas,
  bracketSeries,
} from './DiagramToolbar.jsx';

/**
 * The Nernst line: cell potential against log Q.
 *
 * ## What the single number cannot say
 *
 * The tab reports one potential for one reaction quotient. But E depends on Q
 * logarithmically, so the question that usually matters is not "what is E now"
 * but "how much can Q move before the cell stops driving the reaction" — and
 * that is where the line crosses E = 0. Drawn, the crossing is a distance along
 * the axis; tabulated, it is a number the reader has to solve for.
 *
 * The slope is RT·ln10/nF, so the line's steepness *is* the n and the
 * temperature the tab is set to. Changing either rotates the line about
 * log Q = 0, which is the relationship four separate rows of a result table
 * cannot express.
 *
 * ## Why the operating point is drawn on the line rather than as a row
 *
 * The point on the line is the answer, and the distance from it to the crossing
 * is the headroom. A reader who sees the marker near the crossing has learned
 * that the cell is close to equilibrium, which is a fact about their setup
 * rather than about the arithmetic.
 */
export default function NernstPlot({ line, theme = 'dark', width = 520, height = 260 }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const overlayRef = useRef(null);
  const svgRef = useRef(null);
  const c = useMemo(() => chartColors(theme), [theme]);

  const geom = useMemo(() => {
    if (!line?.points?.length) return null;
    const pad = { l: 56, r: 16, t: 16, b: 50 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;

    const { points, logQMin, logQMax } = line;
    const eValues = points.map((p) => p.e);
    let eMin = Math.min(...eValues);
    let eMax = Math.max(...eValues);

    /*
     * E = 0 joins the range only when the crossing is inside the window.
     */
    if (line.zeroCrossing != null) {
      eMin = Math.min(0, eMin);
      eMax = Math.max(0, eMax);
    }

    const headroom = (eMax - eMin) * 0.12 || 1;
    eMin -= headroom;
    eMax += headroom;
    const span = eMax - eMin;

    const X = (v) => pad.l + ((v - logQMin) / (logQMax - logQMin)) * pw;
    const Y = (v) => pad.t + ph - ((v - eMin) / span) * ph;
    const xTicks = niceTicks(logQMax, 5, logQMin);
    const yTicks = niceTicks(eMax, 4, eMin);
    return { pad, pw, ph, points, logQMin, logQMax, eMin, eMax, xTicks, yTicks, X, Y };
  }, [line, width, height]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || !geom) return;

    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const { pad, pw, ph, points, logQMin, logQMax, xTicks, yTicks, X, Y } = geom;

    // --- grid ---------------------------------------------------------------
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, monospace';

    for (const v of xTicks) {
      ctx.beginPath();
      ctx.moveTo(X(v), pad.t);
      ctx.lineTo(X(v), pad.t + ph);
      ctx.stroke();
    }
    for (const v of yTicks) {
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(v));
      ctx.lineTo(pad.l + pw, Y(v));
      ctx.stroke();
      ctx.fillStyle = c.label;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      // Four decimals rather than three: over a one-decade window the potential
      // moves by hundredths of a volt, and 1.104 / 1.104 / 1.105 is an axis
      // that repeats itself.
      ctx.fillText(fmt(v, 4), pad.l - 6, Y(v));
    }

    // --- axes ---------------------------------------------------------------
    ctx.strokeStyle = c.axis;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + ph);
    ctx.lineTo(pad.l + pw, pad.t + ph);
    ctx.stroke();

    ctx.fillStyle = c.label;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const v of xTicks) {
      ctx.fillText(fmt(v, 3), X(v), pad.t + ph + 6);
    }

    // --- E = 0, the line the crossing is read against ------------------------
    if (line.zeroCrossing != null) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = c.eq;
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(0));
      ctx.lineTo(pad.l + pw, Y(0));
      ctx.stroke();
      ctx.restore();
    }

    // --- the line -----------------------------------------------------------
    const last = visibleCount(progress, points.length) - 1;
    ctx.strokeStyle = c.curve;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= last; i++) {
      const x = X(points[i].logQ);
      const y = Y(points[i].e);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    const reached = (logQ) => last >= 0 && points[last].logQ >= logQ;

    // --- the crossing, when the range reaches it ----------------------------
    if (line.zeroCrossing != null && reached(line.zeroCrossing)) {
      const x = X(line.zeroCrossing);
      ctx.fillStyle = c.eq;
      ctx.beginPath();
      ctx.arc(x, Y(0), 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = c.label;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        t('electro.crossingLabel', { logQ: fmt(line.zeroCrossing, 3) }),
        x + 6, Y(0) - 6,
      );
    }

    // --- the cell's own operating point --------------------------------------
    const op = line.operatingPoint;
    if (op.logQ >= logQMin && op.logQ <= logQMax && reached(op.logQ)) {
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = c.point;
      ctx.beginPath();
      ctx.moveTo(X(op.logQ), pad.t);
      ctx.lineTo(X(op.logQ), pad.t + ph);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = c.point;
      ctx.beginPath();
      ctx.arc(X(op.logQ), Y(op.e), 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = c.label;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        t('electro.operatingLabel', { e: fmt(op.e, 3) }),
        X(op.logQ) + 6, Y(op.e) + 6,
      );
    }

    // --- labels -------------------------------------------------------------
    ctx.fillStyle = c.label;
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('lg Q', pad.l + pw / 2, height - 4);
    ctx.save();
    ctx.translate(12, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText(t('electro.axisPotential'), 0, 0);
    ctx.restore();
  }, [geom, line, width, height, c, t]);

  function handlePointerMove(e) {
    if (!geom) return;
    const pt = pointerToCanvas(e, ref.current, width, height);
    if (!pt) return;
    const { pad, pw, ph, points, logQMin, logQMax, X, Y } = geom;
    if (pt.px < pad.l || pt.px > pad.l + pw || pt.py < pad.t || pt.py > pad.t + ph) {
      drawCrosshairOverlay(overlayRef.current, { width, height });
      return;
    }
    const targetQ = logQMin + ((pt.px - pad.l) / pw) * (logQMax - logQMin);
    const br = bracketSeries(points, 'logQ', targetQ);
    if (!br) return;
    const p0 = points[br.lo];
    const p1 = points[br.hi];
    const qVal = p0.logQ + (p1.logQ - p0.logQ) * br.t;
    const eVal = p0.e + (p1.e - p0.e) * br.t;
    const cx = X(qVal);
    const cy = Y(eVal);
    drawCrosshairOverlay(overlayRef.current, {
      width,
      height,
      pad,
      px: cx,
      py: cy,
      dots: [{ x: cx, y: cy, color: c.curve }],
      label: `lg Q ${fmt(qVal, 3)} · E ${fmt(eVal, 4)} V`,
      colors: c,
    });
  }

  function handlePointerLeave() {
    drawCrosshairOverlay(overlayRef.current, { width, height });
  }

  if (!geom) return null;

  const { pad, pw, ph, points, logQMin, logQMax, xTicks, yTicks, X, Y } = geom;
  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${X(p.logQ).toFixed(2)},${Y(p.e).toFixed(2)}`).join(' ');
  const op = line.operatingPoint;

  return (
    <figure className="chart-figure">
      <div style={{ position: 'relative', width: '100%', maxWidth: width, margin: '0 auto' }}>
        <canvas
          ref={ref}
          className="curve-canvas"
          style={{ display: 'block', width: '100%', height: 'auto', margin: 0 }}
          role="img"
          aria-label={t('electro.nernstChartLabel', {
            e0: fmt(line.e0, 4), n: line.n, temp: fmt(line.tempK - 273.15, 0),
          })}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        />
        <canvas
          ref={overlayRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            border: '1px solid transparent',
            borderRadius: 'var(--r-md)',
          }}
        />
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={HIDDEN_SVG_STYLE}>
        {xTicks.map((v) => (
          <line key={`xg${v}`} data-role="grid" x1={X(v)} y1={pad.t} x2={X(v)} y2={pad.t + ph} stroke={c.grid} strokeWidth="1" />
        ))}
        {yTicks.map((v) => (
          <g key={`yg${v}`}>
            <line data-role="grid" x1={pad.l} y1={Y(v)} x2={pad.l + pw} y2={Y(v)} stroke={c.grid} strokeWidth="1" />
            <text x={pad.l - 6} y={Y(v) + 3.5} textAnchor="end" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(v, 4)}</text>
          </g>
        ))}
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        <line x1={pad.l} y1={pad.t + ph} x2={pad.l + pw} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        {xTicks.map((v) => (
          <text key={`xt${v}`} x={X(v)} y={pad.t + ph + 16} textAnchor="middle" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(v, 3)}</text>
        ))}
        {line.zeroCrossing != null && (
          <line x1={pad.l} y1={Y(0)} x2={pad.l + pw} y2={Y(0)} stroke={c.eq} strokeWidth="1" strokeDasharray="4,4" />
        )}
        <path d={pathD} fill="none" stroke={c.curve} strokeWidth="2" />
        {line.zeroCrossing != null && (
          <g>
            <circle cx={X(line.zeroCrossing)} cy={Y(0)} r="4" fill={c.eq} />
            <text x={X(line.zeroCrossing) + 6} y={Y(0) - 6} fontSize="11" fontFamily="sans-serif" fill={c.label}>
              {t('electro.crossingLabel', { logQ: fmt(line.zeroCrossing, 3) })}
            </text>
          </g>
        )}
        {op.logQ >= logQMin && op.logQ <= logQMax && (
          <g>
            <line x1={X(op.logQ)} y1={pad.t} x2={X(op.logQ)} y2={pad.t + ph} stroke={c.point} strokeWidth="1" strokeDasharray="3,4" />
            <circle cx={X(op.logQ)} cy={Y(op.e)} r="4.5" fill={c.point} />
            <text x={X(op.logQ) + 6} y={Y(op.e) + 16} fontSize="11" fontFamily="sans-serif" fill={c.label}>
              {t('electro.operatingLabel', { e: fmt(op.e, 3) })}
            </text>
          </g>
        )}
        <text x={pad.l + pw / 2} y={height - 6} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label}>lg Q</text>
        <text x={14} y={pad.t + ph / 2} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label} transform={`rotate(-90 14 ${pad.t + ph / 2})`}>
          {t('electro.axisPotential')}
        </text>
      </svg>
      {/* Two captions, because the chart shows one of two different things.
          Promising a crossing the axis cannot reach would be a caption that
          describes a picture the reader is not looking at. */}
      <figcaption>
        {line.zeroCrossing != null
          ? t('electro.nernstCaption')
          : t('electro.nernstCaptionNoCrossing', { logK: fmt(line.zeroCrossingAt, 1) })}
      </figcaption>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase="nernst"
        title={t('electro.nernstCaption')}
        theme={theme}
      />
    </figure>
  );
}
