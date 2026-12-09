import { useRef, useMemo } from 'react';
import { useI18n } from '../LocaleContext.jsx';
import { chartColors } from '../chart-colors.mjs';
import { useChartDraw, sizeCanvas } from '../chart-animate.mjs';
import { niceTicks } from './chart-axis.mjs';
import { fmt } from '../format.mjs';
import DiagramToolbar from './DiagramToolbar.jsx';
import {
  HIDDEN_SVG_STYLE,
  drawCrosshairOverlay,
  pointerToCanvas,
} from './DiagramToolbar.jsx';

/**
 * The Michaelis–Menten curve with its data points.
 *
 * ## Why this is drawn rather than tabulated
 *
 * `michaelisMenten` returns Vmax, Km and r², and a table of those three numbers
 * cannot show the thing that matters most about an enzyme assay: whether the
 * substrate range actually brackets Km. A fit from five points all far below Km
 * produces confident-looking parameters from data that contains almost no
 * information about Vmax — the curve is still climbing and the asymptote is
 * extrapolated. Plotting the points against the fitted curve makes that visible
 * in a glance and invisible in a table.
 *
 * ## Why the points are drawn on the curve, not beside it
 *
 * Each measurement is a vertical distance from the fitted line, and that
 * distance *is* the residual. Drawing them as a scatter beside a separate line
 * chart would make the reader do the comparison in their head.
 */
export default function KineticsPlot({ points, fit, theme = 'dark', width = 520, height = 260 }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const overlayRef = useRef(null);
  const svgRef = useRef(null);
  const c = useMemo(() => chartColors(theme), [theme]);

  const geom = useMemo(() => {
    if (!fit || !points?.length) return null;
    const pad = { l: 56, r: 16, t: 16, b: 50 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;

    let sMax = -Infinity;
    let vMax = fit.vmax;
    for (const { s, v } of points) {
      sMax = Math.max(sMax, s);
      vMax = Math.max(vMax, v);
    }
    const xMax = sMax * 1.08;
    const yMax = vMax * 1.12;

    const X = (s) => pad.l + (s / xMax) * pw;
    const Y = (v) => pad.t + ph - (v / yMax) * ph;
    const xTicks = niceTicks(xMax, 5);
    const yTicks = niceTicks(yMax, 4);
    return { pad, pw, ph, xMax, yMax, xTicks, yTicks, X, Y };
  }, [points, fit, width, height]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || !geom) return;

    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const { pad, pw, ph, xMax, xTicks, yTicks, X, Y } = geom;

    // --- grid ---------------------------------------------------------------
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = c.label;

    for (const s of xTicks) {
      ctx.beginPath();
      ctx.moveTo(X(s), pad.t);
      ctx.lineTo(X(s), pad.t + ph);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(fmt(s, 3), X(s), pad.t + ph + 6);
    }

    for (const v of yTicks) {
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(v));
      ctx.lineTo(pad.l + pw, Y(v));
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmt(v, 3), pad.l - 6, Y(v));
    }

    // --- axes ---------------------------------------------------------------
    ctx.strokeStyle = c.axis;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + ph);
    ctx.lineTo(pad.l + pw, pad.t + ph);
    ctx.stroke();

    // --- the Km marker ------------------------------------------------------
    const steps = 160;
    const curveSteps = Math.round(steps * Math.min(1, Math.max(0, progress)));
    const curveX = X((curveSteps / steps) * xMax);
    const reached = (x) => x <= curveX;

    if (fit.km > 0 && fit.km <= xMax && reached(X(fit.km))) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = c.eq;
      ctx.beginPath();
      ctx.moveTo(X(fit.km), Y(fit.vmax / 2));
      ctx.lineTo(X(fit.km), pad.t + ph);
      ctx.moveTo(pad.l, Y(fit.vmax / 2));
      ctx.lineTo(X(fit.km), Y(fit.vmax / 2));
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = c.label;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`Km ${fmt(fit.km, 3)}`, X(fit.km) + 4, pad.t + ph - 4);
    }

    // --- Vmax asymptote -----------------------------------------------------
    ctx.save();
    ctx.setLineDash([2, 5]);
    ctx.strokeStyle = c.eq;
    ctx.beginPath();
    ctx.moveTo(pad.l, Y(fit.vmax));
    ctx.lineTo(pad.l + pw, Y(fit.vmax));
    ctx.stroke();
    ctx.restore();

    // --- the fitted curve ---------------------------------------------------
    ctx.strokeStyle = c.curve;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= curveSteps; i++) {
      const s = (i / steps) * xMax;
      const v = (fit.vmax * s) / (fit.km + s);
      const x = X(s);
      const y = Y(v);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // --- the measurements ---------------------------------------------------
    for (const p of points) {
      const x = X(p.s);
      if (!reached(x)) continue;
      const y = Y(p.v);
      const fitted = Y((fit.vmax * p.s) / (fit.km + p.s));
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, fitted);
      ctx.stroke();

      ctx.fillStyle = c.point;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- axis labels --------------------------------------------------------
    ctx.fillStyle = c.label;
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(t('bio.axisSubstrate'), pad.l + pw / 2, height - 4);
    ctx.save();
    ctx.translate(12, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText(t('bio.axisRate'), 0, 0);
    ctx.restore();
  }, [geom, points, fit, width, height, c, t]);

  function handlePointerMove(e) {
    if (!geom) return;
    const pt = pointerToCanvas(e, ref.current, width, height);
    if (!pt) return;
    const { pad, pw, ph, xMax, X, Y } = geom;
    if (pt.px < pad.l || pt.px > pad.l + pw || pt.py < pad.t || pt.py > pad.t + ph) {
      drawCrosshairOverlay(overlayRef.current, { width, height });
      return;
    }

    // Snap to a measured data point when close, otherwise evaluate the fit curve.
    let nearest = null;
    let bestD = Infinity;
    for (const p of points) {
      const dx = Math.abs(X(p.s) - pt.px);
      const dy = Math.abs(Y(p.v) - pt.py);
      if (dx <= 12 && dy <= 16) {
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; nearest = p; }
      }
    }

    const sVal = nearest ? nearest.s : ((pt.px - pad.l) / pw) * xMax;
    const vVal = nearest ? nearest.v : (fit.vmax * sVal) / (fit.km + sVal);
    const cx = X(sVal);
    const cy = Y(vVal);
    drawCrosshairOverlay(overlayRef.current, {
      width,
      height,
      pad,
      px: cx,
      py: cy,
      dots: [{ x: cx, y: cy, color: nearest ? c.point : c.curve }],
      label: `[S] ${fmt(sVal, 3)} · v ${fmt(vVal, 4)}`,
      colors: c,
    });
  }

  function handlePointerLeave() {
    drawCrosshairOverlay(overlayRef.current, { width, height });
  }

  if (!geom) return null;

  const { pad, pw, ph, xMax, xTicks, yTicks, X, Y } = geom;
  const svgSteps = 90;
  const curveD = Array.from({ length: svgSteps + 1 }, (_, i) => {
    const s = (i / svgSteps) * xMax;
    const v = (fit.vmax * s) / (fit.km + s);
    return `${i === 0 ? 'M' : 'L'}${X(s).toFixed(2)},${Y(v).toFixed(2)}`;
  }).join(' ');

  return (
    <figure className="chart-figure">
      <div style={{ position: 'relative', width: '100%', maxWidth: width, margin: '0 auto' }}>
        <canvas
          ref={ref}
          className="kinetics-canvas"
          style={{ display: 'block', width: '100%', height: 'auto', margin: 0 }}
          role="img"
          aria-label={t('bio.kineticsChartLabel', {
            vmax: fmt(fit.vmax, 3), km: fmt(fit.km, 3), n: points.length,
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
        {xTicks.map((s) => (
          <g key={`xg${s}`}>
            <line data-role="grid" x1={X(s)} y1={pad.t} x2={X(s)} y2={pad.t + ph} stroke={c.grid} strokeWidth="1" />
            <text x={X(s)} y={pad.t + ph + 16} textAnchor="middle" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(s, 3)}</text>
          </g>
        ))}
        {yTicks.map((v) => (
          <g key={`yg${v}`}>
            <line data-role="grid" x1={pad.l} y1={Y(v)} x2={pad.l + pw} y2={Y(v)} stroke={c.grid} strokeWidth="1" />
            <text x={pad.l - 6} y={Y(v) + 3.5} textAnchor="end" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(v, 3)}</text>
          </g>
        ))}
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        <line x1={pad.l} y1={pad.t + ph} x2={pad.l + pw} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        {fit.km > 0 && fit.km <= xMax && (
          <g>
            <line x1={X(fit.km)} y1={Y(fit.vmax / 2)} x2={X(fit.km)} y2={pad.t + ph} stroke={c.eq} strokeWidth="1" strokeDasharray="4,4" />
            <line x1={pad.l} y1={Y(fit.vmax / 2)} x2={X(fit.km)} y2={Y(fit.vmax / 2)} stroke={c.eq} strokeWidth="1" strokeDasharray="4,4" />
            <text x={X(fit.km) + 4} y={pad.t + ph - 4} fontSize="11" fontFamily="sans-serif" fill={c.label}>{`Km ${fmt(fit.km, 3)}`}</text>
          </g>
        )}
        <line x1={pad.l} y1={Y(fit.vmax)} x2={pad.l + pw} y2={Y(fit.vmax)} stroke={c.eq} strokeWidth="1" strokeDasharray="2,5" />
        <path d={curveD} fill="none" stroke={c.curve} strokeWidth="2" />
        {points.map((p, i) => {
          const fittedY = Y((fit.vmax * p.s) / (fit.km + p.s));
          return (
            <g key={i}>
              <line data-role="grid" x1={X(p.s)} y1={Y(p.v)} x2={X(p.s)} y2={fittedY} stroke={c.grid} strokeWidth="1" />
              <circle cx={X(p.s)} cy={Y(p.v)} r="4" fill={c.point} />
            </g>
          );
        })}
        <text x={pad.l + pw / 2} y={height - 6} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label}>
          {t('bio.axisSubstrate')}
        </text>
        <text x={14} y={pad.t + ph / 2} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label} transform={`rotate(-90 14 ${pad.t + ph / 2})`}>
          {t('bio.axisRate')}
        </text>
      </svg>
      <figcaption>{t('bio.kineticsCaption')}</figcaption>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase="kinetics-mm"
        title={t('bio.kineticsCaption')}
        theme={theme}
      />
    </figure>
  );
}
