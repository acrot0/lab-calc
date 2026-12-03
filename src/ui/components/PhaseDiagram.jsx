import React, { useRef, useMemo } from 'react';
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
  bracketSeries,
} from './DiagramToolbar.jsx';

/**
 * The two-liquidus phase diagram with its eutectic marked.
 *
 * ## Why this is drawn
 *
 * A eutectic is a point where two curves cross, and the numbers alone — the
 * eutectic temperature and the composition — do not say where that point sits
 * relative to the two pure melting points, which is the thing the diagram is
 * for. A eutectic at 20 mol% looks very different from one at 50%, and the two
 * give the same two numbers.
 *
 * ## Why both curves are drawn past the crossing
 *
 * Each liquidus is only physically meaningful on its own side of the eutectic:
 * to the right of the crossing the A curve is below the B curve and describes a
 * liquid that would already have frozen. Drawing the metastable extensions as
 * dashed lines is the convention every physical chemistry text uses, and it is
 * what makes the crossing read as a crossing rather than as two lines that
 * happen to meet.
 */
export default function PhaseDiagram({ result, theme = 'dark', width = 520, height = 300 }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const overlayRef = useRef(null);
  const svgRef = useRef(null);
  const c = useMemo(() => chartColors(theme), [theme]);

  const geom = useMemo(() => {
    if (!result?.exists || !result.curve?.length) return null;
    const pad = { l: 54, r: 16, t: 16, b: 50 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;

    const { curve } = result;
    const temps = curve.flatMap((p) => [p.tA, p.tB]).filter(Number.isFinite);
    const rawMin = Math.min(...temps);
    const rawMax = Math.max(...temps);
    const span = Math.max(rawMax - rawMin, 1);
    const yMin = rawMin - span * 0.08;
    const yMax = rawMax + span * 0.08;

    const X = (x) => pad.l + x * pw;
    const Y = (tempK) => pad.t + ph - ((tempK - yMin) / (yMax - yMin)) * ph;
    const yTicks = niceTicks(yMax, 5, yMin);
    const xTicks = [0, 0.25, 0.5, 0.75, 1];
    return { pad, pw, ph, curve, yTicks, xTicks, X, Y };
  }, [result, width, height]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || !geom) return;

    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const { pad, pw, ph, curve, yTicks, xTicks, X, Y } = geom;

    // --- grid ---------------------------------------------------------------
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = c.label;

    for (const tick of yTicks) {
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(tick));
      ctx.lineTo(pad.l + pw, Y(tick));
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmt(tick - 273.15, 4), pad.l - 8, Y(tick));
    }
    for (const tick of xTicks) {
      ctx.beginPath();
      ctx.moveTo(X(tick), pad.t);
      ctx.lineTo(X(tick), pad.t + ph);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(tick.toFixed(2), X(tick), pad.t + ph + 6);
    }

    // --- axes ---------------------------------------------------------------
    ctx.strokeStyle = c.axis;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + ph);
    ctx.lineTo(pad.l + pw, pad.t + ph);
    ctx.stroke();

    // --- the two liquidus curves --------------------------------------------
    const drawCurve = (key, isLeftOfEutectic, colour) => {
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.strokeStyle = colour;
      ctx.beginPath();
      let started = false;
      for (const p of curve) {
        const stable = isLeftOfEutectic ? p.xA <= result.xA : p.xA >= result.xA;
        if (!stable) continue;
        const x = X(p.xA);
        if (x > sweepX) continue;
        const y = Y(p[key]);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      started = false;
      for (const p of curve) {
        const stable = isLeftOfEutectic ? p.xA <= result.xA : p.xA >= result.xA;
        if (stable || X(p.xA) > sweepX) continue;
        const x = X(p.xA);
        const y = Y(p[key]);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };

    const sweepX = pad.l + pw * Math.min(1, Math.max(0, progress));

    drawCurve('tA', true, c.curve);
    drawCurve('tB', false, c.fit);

    // --- the eutectic -------------------------------------------------------
    const ex = X(result.xA);
    const ey = Y(result.eutecticTempK);
    if (ex <= sweepX) {
      ctx.strokeStyle = c.label;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex, pad.t + ph);
      ctx.moveTo(pad.l, ey);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = c.label;
      ctx.beginPath();
      ctx.arc(ex, ey, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        t('physical.eutecticLabel', { temp: fmt(result.eutecticTempC, 4) }),
        ex + 8, ey - 6,
      );
    }

    // --- axis titles --------------------------------------------------------
    ctx.fillStyle = c.label;
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(t('physical.axisTemp'), pad.l + pw / 2, height - 4);
    ctx.save();
    ctx.translate(14, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(t('physical.axisMole'), 0, 0);
    ctx.restore();
  }, [geom, result, theme, width, height, c, t]);

  function handlePointerMove(e) {
    if (!geom) return;
    const pt = pointerToCanvas(e, ref.current, width, height);
    if (!pt) return;
    const { pad, pw, ph, curve, X, Y } = geom;
    if (pt.px < pad.l || pt.px > pad.l + pw || pt.py < pad.t || pt.py > pad.t + ph) {
      drawCrosshairOverlay(overlayRef.current, { width, height });
      return;
    }
    const targetX = (pt.px - pad.l) / pw;
    const br = bracketSeries(curve, 'xA', targetX);
    if (!br) return;
    const p0 = curve[br.lo];
    const p1 = curve[br.hi];
    const xVal = p0.xA + (p1.xA - p0.xA) * br.t;
    const tA = p0.tA + (p1.tA - p0.tA) * br.t;
    const tB = p0.tB + (p1.tB - p0.tB) * br.t;
    const tStable = xVal <= result.xA ? tA : tB;
    const cx = X(xVal);
    const cy = Y(tStable);
    drawCrosshairOverlay(overlayRef.current, {
      width,
      height,
      pad,
      px: cx,
      py: cy,
      dots: [
        { x: cx, y: Y(tA), color: c.curve },
        { x: cx, y: Y(tB), color: c.fit },
      ],
      label: `xA ${xVal.toFixed(2)} · T ${fmt(tStable - 273.15, 4)} °C`,
      colors: c,
    });
  }

  function handlePointerLeave() {
    drawCrosshairOverlay(overlayRef.current, { width, height });
  }

  if (!geom) return null;

  const { pad, pw, ph, curve, yTicks, xTicks, X, Y } = geom;
  const buildBranch = (key, stableCond) => {
    const pts = curve.filter(stableCond);
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${X(p.xA).toFixed(2)},${Y(p[key]).toFixed(2)}`).join(' ');
  };
  const ex = X(result.xA);
  const ey = Y(result.eutecticTempK);

  return (
    <figure className="chart-figure">
      <div style={{ position: 'relative', width: '100%', maxWidth: width, margin: '0 auto' }}>
        <canvas
          ref={ref}
          className="chart-canvas"
          style={{ display: 'block', width: '100%', height: 'auto', margin: 0 }}
          role="img"
          aria-label={t('physical.eutecticAria', {
            temp: fmt(result.eutecticTempC, 4),
            x: fmt(result.xA * 100, 3),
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
        {yTicks.map((tick) => (
          <g key={`yg${tick}`}>
            <line data-role="grid" x1={pad.l} y1={Y(tick)} x2={pad.l + pw} y2={Y(tick)} stroke={c.grid} strokeWidth="1" />
            <text x={pad.l - 8} y={Y(tick) + 3.5} textAnchor="end" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(tick - 273.15, 4)}</text>
          </g>
        ))}
        {xTicks.map((tick) => (
          <g key={`xg${tick}`}>
            <line data-role="grid" x1={X(tick)} y1={pad.t} x2={X(tick)} y2={pad.t + ph} stroke={c.grid} strokeWidth="1" />
            <text x={X(tick)} y={pad.t + ph + 16} textAnchor="middle" fontSize="11" fontFamily="monospace" fill={c.label}>{tick.toFixed(2)}</text>
          </g>
        ))}
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        <line x1={pad.l} y1={pad.t + ph} x2={pad.l + pw} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        <path d={buildBranch('tA', (p) => p.xA <= result.xA)} fill="none" stroke={c.curve} strokeWidth="2" />
        <path d={buildBranch('tA', (p) => p.xA > result.xA)} fill="none" stroke={c.curve} strokeWidth="1.5" strokeDasharray="4,4" />
        <path d={buildBranch('tB', (p) => p.xA >= result.xA)} fill="none" stroke={c.fit} strokeWidth="2" />
        <path d={buildBranch('tB', (p) => p.xA < result.xA)} fill="none" stroke={c.fit} strokeWidth="1.5" strokeDasharray="4,4" />
        <line x1={ex} y1={ey} x2={ex} y2={pad.t + ph} stroke={c.label} strokeWidth="1" strokeDasharray="3,3" />
        <line x1={pad.l} y1={ey} x2={ex} y2={ey} stroke={c.label} strokeWidth="1" strokeDasharray="3,3" />
        <circle cx={ex} cy={ey} r="4" fill={c.label} />
        <text x={ex + 8} y={ey - 6} fontSize="11" fontFamily="sans-serif" fill={c.label}>
          {t('physical.eutecticLabel', { temp: fmt(result.eutecticTempC, 4) })}
        </text>
        <text x={pad.l + pw / 2} y={height - 6} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label}>
          {t('physical.axisTemp')}
        </text>
        <text x={14} y={pad.t + ph / 2} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label} transform={`rotate(-90 14 ${pad.t + ph / 2})`}>
          {t('physical.axisMole')}
        </text>
      </svg>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase="phase-diagram"
        title={t('physical.eutecticLabel', { temp: fmt(result.eutecticTempC, 4) })}
        theme={theme}
      />
    </figure>
  );
}
