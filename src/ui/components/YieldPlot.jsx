import React, { useRef, useMemo } from 'react';
import { useChartDraw, visibleCount, sizeCanvas } from '../chart-animate.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { chartColors } from '../chart-colors.mjs';
import { niceTicks } from './chart-axis.mjs';
import { fmt, fmtSci } from '../format.mjs';
import DiagramToolbar from './DiagramToolbar.jsx';
import {
  HIDDEN_SVG_STYLE,
  drawCrosshairOverlay,
  pointerToCanvas,
  bracketSeries,
} from './DiagramToolbar.jsx';

/**
 * Product mass against how much of one reactant is supplied.
 *
 * ## Why this is drawn rather than tabulated
 *
 * The numbers the tab already prints answer "how much do I get", and they
 * answer it correctly. What they cannot answer is the question behind the most
 * common mistake in a stoichiometry exercise: *would more of this help?* The
 * answer is a plateau, and a plateau is invisible in a single row of results —
 * a yield that stops responding to its input just looks like a number.
 *
 * Swept, the answer becomes a wedge with a corner. Rising while the varied
 * reactant is the limiting one, flat once the others are. The corner sits at
 * the balanced ratio, so the chart states the stoichiometry geometrically:
 * 4 Fe to 3 O₂ is not a fact to memorise, it is where the line bends.
 *
 * ## Why the corner is drawn, not just implied
 *
 * A reader can find a corner by eye, but "by eye" is how the ratio gets read as
 * 1:1. The dashed lines run to both axes so the stoichiometric amount and the
 * yield ceiling are both readable as numbers, and the label names the ratio the
 * balanced equation gave.
 *
 * ## The two colours are the two regimes
 *
 * The rising and flat runs are drawn in different colours because they are
 * different answers to the same question — "add more" versus "stop" — and a
 * single-colour line would make the reader find the transition to know which
 * they are in. This is the one place a categorical palette is right: the two
 * segments are categories, not a gradient.
 */
export default function YieldPlot({ sweep, theme = 'dark', width = 520, height = 260 }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const overlayRef = useRef(null);
  const svgRef = useRef(null);
  const c = useMemo(() => chartColors(theme), [theme]);

  const geom = useMemo(() => {
    if (!sweep?.points?.length) return null;
    const pad = { l: 62, r: 16, t: 16, b: 50 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;

    const { points, cornerMoles, maxMassProduct } = sweep;
    const xMax = points[points.length - 1].molesVary;
    const yMax = maxMassProduct * 1.12;

    const X = (m) => pad.l + (m / xMax) * pw;
    const Y = (g) => pad.t + ph - (g / yMax) * ph;
    const xTicks = niceTicks(xMax, 5);
    const yTicks = niceTicks(yMax, 4);
    let cornerIdx = points.findIndex((p) => p.molesVary >= cornerMoles);
    if (cornerIdx < 0) cornerIdx = points.length - 1;
    return { pad, pw, ph, points, cornerMoles, maxMassProduct, xMax, yMax, xTicks, yTicks, cornerIdx, X, Y };
  }, [sweep, width, height]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || !geom) return;

    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const { pad, pw, ph, points, cornerMoles, maxMassProduct, xMax, xTicks, yTicks, cornerIdx, X, Y } = geom;

    // --- grid ---------------------------------------------------------------
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = c.label;

    for (const m of xTicks) {
      ctx.beginPath();
      ctx.moveTo(X(m), pad.t);
      ctx.lineTo(X(m), pad.t + ph);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(fmt(m, 3), X(m), pad.t + ph + 6);
    }

    for (const g of yTicks) {
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(g));
      ctx.lineTo(pad.l + pw, Y(g));
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmt(g, 3), pad.l - 6, Y(g));
    }

    // --- axes ---------------------------------------------------------------
    ctx.strokeStyle = c.axis;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + ph);
    ctx.lineTo(pad.l + pw, pad.t + ph);
    ctx.stroke();

    // --- axis titles --------------------------------------------------------
    ctx.fillStyle = c.label;
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${sweep.varyOf} (mol)`, pad.l + pw / 2, height - 4);

    ctx.save();
    ctx.translate(12, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText(`${sweep.yieldOf} (g)`, 0, 0);
    ctx.restore();

    const reveal = progress;

    // --- the corner ---------------------------------------------------------
    if (reveal >= 1 && cornerMoles > 0 && cornerMoles <= xMax) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = c.eq;
      ctx.beginPath();
      ctx.moveTo(X(cornerMoles), pad.t);
      ctx.lineTo(X(cornerMoles), pad.t + ph);
      ctx.moveTo(pad.l, Y(maxMassProduct));
      ctx.lineTo(X(cornerMoles), Y(maxMassProduct));
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = c.label;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        t('reaction.plotCorner', { n: fmt(sweep.cornerRatio, 2), formula: sweep.varyOf }),
        X(cornerMoles) + 5,
        pad.t + ph - 5,
      );
    }

    // --- the two runs -------------------------------------------------------
    const draw = (from, to, colour) => {
      if (to < from) return;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = from; i <= to; i++) {
        const p = points[i];
        const x = X(p.molesVary);
        const y = Y(p.massProduct);
        if (i === from) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    const last = visibleCount(reveal, points.length) - 1;
    draw(0, Math.min(cornerIdx, last), c.curve);
    if (last > cornerIdx) draw(cornerIdx, last, c.fit);

    // --- the corner marker --------------------------------------------------
    if (last >= cornerIdx) {
      const cp = points[cornerIdx];
      ctx.fillStyle = c.curve;
      ctx.beginPath();
      ctx.arc(X(cp.molesVary), Y(cp.massProduct), 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [geom, sweep, c, t, width, height]);

  function handlePointerMove(e) {
    if (!geom) return;
    const pt = pointerToCanvas(e, ref.current, width, height);
    if (!pt) return;
    const { pad, pw, ph, points, cornerMoles, xMax, X, Y } = geom;
    if (pt.px < pad.l || pt.px > pad.l + pw || pt.py < pad.t || pt.py > pad.t + ph) {
      drawCrosshairOverlay(overlayRef.current, { width, height });
      return;
    }
    const targetM = ((pt.px - pad.l) / pw) * xMax;
    const br = bracketSeries(points, 'molesVary', targetM);
    if (!br) return;
    const p0 = points[br.lo];
    const p1 = points[br.hi];
    const mVal = p0.molesVary + (p1.molesVary - p0.molesVary) * br.t;
    const gVal = p0.massProduct + (p1.massProduct - p0.massProduct) * br.t;
    const cx = X(mVal);
    const cy = Y(gVal);
    drawCrosshairOverlay(overlayRef.current, {
      width,
      height,
      pad,
      px: cx,
      py: cy,
      dots: [{ x: cx, y: cy, color: mVal <= cornerMoles ? c.curve : c.fit }],
      label: `${fmt(mVal, 3)} mol · ${fmtSci(gVal, 3)} g`,
      colors: c,
    });
  }

  function handlePointerLeave() {
    drawCrosshairOverlay(overlayRef.current, { width, height });
  }

  if (!geom) return null;

  const { pad, pw, ph, points, cornerMoles, maxMassProduct, xMax, xTicks, yTicks, cornerIdx, X, Y } = geom;
  const segPath = (from, to) => points.slice(from, to + 1)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${X(p.molesVary).toFixed(2)},${Y(p.massProduct).toFixed(2)}`)
    .join(' ');
  const cp = points[cornerIdx];

  return (
    <figure className="chart-figure">
      <div style={{ position: 'relative', width: '100%', maxWidth: width, margin: '0 auto' }}>
        <canvas
          ref={ref}
          className="curve-canvas"
          style={{ display: 'block', width: '100%', height: 'auto', margin: 0 }}
          role="img"
          aria-label={t('reaction.plotLabel', {
            vary: sweep.varyOf,
            product: sweep.yieldOf,
            corner: fmtSci(sweep.cornerMoles, 3),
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
        {xTicks.map((m) => (
          <g key={`xg${m}`}>
            <line data-role="grid" x1={X(m)} y1={pad.t} x2={X(m)} y2={pad.t + ph} stroke={c.grid} strokeWidth="1" />
            <text x={X(m)} y={pad.t + ph + 16} textAnchor="middle" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(m, 3)}</text>
          </g>
        ))}
        {yTicks.map((g) => (
          <g key={`yg${g}`}>
            <line data-role="grid" x1={pad.l} y1={Y(g)} x2={pad.l + pw} y2={Y(g)} stroke={c.grid} strokeWidth="1" />
            <text x={pad.l - 6} y={Y(g) + 3.5} textAnchor="end" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(g, 3)}</text>
          </g>
        ))}
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        <line x1={pad.l} y1={pad.t + ph} x2={pad.l + pw} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        {cornerMoles > 0 && cornerMoles <= xMax && (
          <g>
            <line x1={X(cornerMoles)} y1={pad.t} x2={X(cornerMoles)} y2={pad.t + ph} stroke={c.eq} strokeWidth="1" strokeDasharray="4,4" />
            <line x1={pad.l} y1={Y(maxMassProduct)} x2={X(cornerMoles)} y2={Y(maxMassProduct)} stroke={c.eq} strokeWidth="1" strokeDasharray="4,4" />
            <text x={X(cornerMoles) + 5} y={pad.t + ph - 5} fontSize="11" fontFamily="sans-serif" fill={c.label}>
              {t('reaction.plotCorner', { n: fmt(sweep.cornerRatio, 2), formula: sweep.varyOf })}
            </text>
          </g>
        )}
        <path d={segPath(0, cornerIdx)} fill="none" stroke={c.curve} strokeWidth="2" />
        {points.length - 1 > cornerIdx && (
          <path d={segPath(cornerIdx, points.length - 1)} fill="none" stroke={c.fit} strokeWidth="2" />
        )}
        <circle cx={X(cp.molesVary)} cy={Y(cp.massProduct)} r="4" fill={c.curve} />
        <text x={pad.l + pw / 2} y={height - 6} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label}>
          {`${sweep.varyOf} (mol)`}
        </text>
        <text x={14} y={pad.t + ph / 2} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label} transform={`rotate(-90 14 ${pad.t + ph / 2})`}>
          {`${sweep.yieldOf} (g)`}
        </text>
      </svg>
      <figcaption>
        {t('reaction.plotCaption', {
          vary: sweep.varyOf,
          product: sweep.yieldOf,
          max: fmtSci(sweep.maxMassProduct, 3),
        })}
      </figcaption>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase={`yield-${sweep.varyOf}-${sweep.yieldOf}`}
        title={`${sweep.varyOf} → ${sweep.yieldOf}`}
        theme={theme}
      />
    </figure>
  );
}
