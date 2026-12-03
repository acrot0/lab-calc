import React, { useRef, useMemo } from 'react';
import { useI18n } from '../LocaleContext.jsx';
import { chartColors } from '../chart-colors.mjs';
import { useChartDraw, visibleCount, sizeCanvas } from '../chart-animate.mjs';
import { fmt } from '../format.mjs';
import { niceTicks } from './chart-axis.mjs';
import DiagramToolbar from './DiagramToolbar.jsx';
import {
  HIDDEN_SVG_STYLE,
  drawCrosshairOverlay,
  pointerToCanvas,
  bracketSeries,
} from './DiagramToolbar.jsx';

/**
 * The distribution of an acid over its protonation states.
 *
 * ## Why the pH tab draws this
 *
 * The tab rests on `[H⁺] ≈ √(Ka·C)`, and that approximation has a domain: it
 * assumes the acid is barely dissociated. A reader who has seen the
 * distribution knows when the formula applies without being told; one who has
 * only memorised the formula does not. The tab already carries a warning
 * saying so — this is the same claim made checkable.
 *
 * Two things it shows that the formula hides: the curves cross at exactly
 * pH = pKa, and by pH = pKa + 2 the acid form is 99% gone, which is where the
 * approximation has already failed.
 *
 * ## Why the curves are coloured by rank, not by species name
 *
 * A palette has a handful of distinguishable hues and an acid can have seven
 * states. Colouring by identity would need a generator and would produce two
 * greens nobody can tell apart. The order is the information — most protonated
 * first — so the ramp follows it and the legend carries the names.
 */
export default function SpeciationPlot({
  curve, currentPh = null, theme = 'dark', width = 520, height = 260,
}) {
  const { t } = useI18n();
  const ref = useRef(null);
  const overlayRef = useRef(null);
  const svgRef = useRef(null);
  const c = useMemo(() => chartColors(theme), [theme]);

  const geom = useMemo(() => {
    if (!curve?.points?.length) return null;
    const pad = { l: 48, r: 14, t: 16, b: 50 };
    const pw = width - pad.l - pad.r;
    const ph = height - pad.t - pad.b;
    const { points, phMin, phMax, pKas } = curve;
    const xTicks = niceTicks(phMax, 5).filter((v) => v >= phMin);
    const yTicks = [0, 0.25, 0.5, 0.75, 1];
    const X = (v) => pad.l + ((v - phMin) / (phMax - phMin)) * pw;
    const Y = (f) => pad.t + ph - f * ph;
    return { pad, pw, ph, points, phMin, phMax, pKas, xTicks, yTicks, X, Y };
  }, [curve, width, height]);

  useChartDraw((progress) => {
    const canvas = ref.current;
    if (!canvas || !geom) return;

    const ctx = sizeCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const { pad, pw, ph, points, phMin, phMax, pKas, xTicks, yTicks, X, Y } = geom;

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
    for (const f of yTicks) {
      ctx.beginPath();
      ctx.moveTo(pad.l, Y(f));
      ctx.lineTo(pad.l + pw, Y(f));
      ctx.stroke();
      ctx.fillStyle = c.label;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmt(f, 3), pad.l - 6, Y(f));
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

    // --- the pKa guides -----------------------------------------------------
    /*
     * Drawn before the curves so a curve crosses over them rather than the
     * other way round. Each one is where two adjacent species are equal, which
     * is the reading a student is usually after.
     */
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = c.eq;
    for (const pKa of pKas) {
      if (pKa < phMin || pKa > phMax) continue;
      ctx.beginPath();
      ctx.moveTo(X(pKa), pad.t);
      ctx.lineTo(X(pKa), pad.t + ph);
      ctx.stroke();
    }
    ctx.restore();

    // --- the species --------------------------------------------------------
    // Every curve shares one sweep, so the crossing at pH = pKa — the fact the
    // chart is drawn to show — arrives as a crossing rather than as two lines
    // that were each complete before the other started.
    const count = curve.species.length;
    const last = visibleCount(progress, points.length) - 1;
    for (let s = 0; s < count; s++) {
      ctx.strokeStyle = speciesInk(c, s, count);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= last; i++) {
        const x = X(points[i].ph);
        const y = Y(points[i].fractions[s] ?? 0);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // --- where the tab's own calculation sits -------------------------------
    // Gated on the sweep, like every other marker: this line says "your answer
    // is here", which means nothing until the curves it sits among are drawn.
    if (currentPh != null && currentPh >= phMin && currentPh <= phMax
      && last >= 0 && points[last].ph >= currentPh) {
      ctx.save();
      ctx.strokeStyle = c.point;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(X(currentPh), pad.t);
      ctx.lineTo(X(currentPh), pad.t + ph);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = c.label;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`pH ${fmt(currentPh, 2)}`, X(currentPh) + 4, pad.t + 2);
    }

    // --- labels -------------------------------------------------------------
    ctx.fillStyle = c.label;
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('pH', pad.l + pw / 2, height - 4);
    ctx.save();
    ctx.translate(12, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText(t('ph.axisFraction'), 0, 0);
    ctx.restore();
  }, [geom, curve, currentPh, width, height, c, t]);

  function handlePointerMove(e) {
    if (!geom) return;
    const pt = pointerToCanvas(e, ref.current, width, height);
    if (!pt) return;
    const { pad, pw, ph, points, phMin, phMax, X, Y } = geom;
    if (pt.px < pad.l || pt.px > pad.l + pw || pt.py < pad.t || pt.py > pad.t + ph) {
      drawCrosshairOverlay(overlayRef.current, { width, height });
      return;
    }
    const targetPh = phMin + ((pt.px - pad.l) / pw) * (phMax - phMin);
    const br = bracketSeries(points, 'ph', targetPh);
    if (!br) return;
    const p0 = points[br.lo];
    const p1 = points[br.hi];
    const phVal = p0.ph + (p1.ph - p0.ph) * br.t;
    const count = curve.species.length;
    const dots = [];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let s = 0; s < count; s++) {
      const f0 = p0.fractions[s] ?? 0;
      const f1 = p1.fractions[s] ?? 0;
      const frac = f0 + (f1 - f0) * br.t;
      const sy = Y(frac);
      dots.push({ x: X(phVal), y: sy, color: speciesInk(c, s, count), frac });
      const d = Math.abs(sy - pt.py);
      if (d < bestDist) { bestDist = d; bestIdx = s; }
    }
    const best = dots[bestIdx];
    const label = `pH ${fmt(phVal, 2)} · ${curve.species[bestIdx]} ${fmt(best.frac * 100, 3)}%`;
    drawCrosshairOverlay(overlayRef.current, {
      width, height, pad, px: X(phVal), py: best.y, dots, label, colors: c,
    });
  }

  function handlePointerLeave() {
    drawCrosshairOverlay(overlayRef.current, { width, height });
  }

  if (!geom) return null;

  const { pad, pw, ph, points, phMin, phMax, pKas, xTicks, yTicks, X, Y } = geom;
  const count = curve.species.length;

  return (
    <figure className="chart-figure">
      <div style={{ position: 'relative', width: '100%', maxWidth: width, margin: '0 auto' }}>
        <canvas
          ref={ref}
          className="curve-canvas"
          style={{ display: 'block', width: '100%', height: 'auto', margin: 0 }}
          role="img"
          aria-label={t('ph.speciationLabel', {
            species: curve.species.join(' / '),
            lo: fmt(curve.phMin, 2),
            hi: fmt(curve.phMax, 2),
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
        {yTicks.map((f) => (
          <g key={`yg${f}`}>
            <line data-role="grid" x1={pad.l} y1={Y(f)} x2={pad.l + pw} y2={Y(f)} stroke={c.grid} strokeWidth="1" />
            <text x={pad.l - 6} y={Y(f) + 3.5} textAnchor="end" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(f, 3)}</text>
          </g>
        ))}
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        <line x1={pad.l} y1={pad.t + ph} x2={pad.l + pw} y2={pad.t + ph} stroke={c.axis} strokeWidth="1" />
        {xTicks.map((v) => (
          <text key={`xt${v}`} x={X(v)} y={pad.t + ph + 16} textAnchor="middle" fontSize="11" fontFamily="monospace" fill={c.label}>{fmt(v, 3)}</text>
        ))}
        {pKas.filter((k) => k >= phMin && k <= phMax).map((pKa) => (
          <line key={`pka${pKa}`} x1={X(pKa)} y1={pad.t} x2={X(pKa)} y2={pad.t + ph} stroke={c.eq} strokeWidth="1" strokeDasharray="4,4" />
        ))}
        {Array.from({ length: count }, (_, s) => {
          const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${X(p.ph).toFixed(2)},${Y(p.fractions[s] ?? 0).toFixed(2)}`).join(' ');
          return <path key={`sp${s}`} d={d} fill="none" stroke={speciesInk(c, s, count)} strokeWidth="2" />;
        })}
        {currentPh != null && currentPh >= phMin && currentPh <= phMax && (
          <g>
            <line x1={X(currentPh)} y1={pad.t} x2={X(currentPh)} y2={pad.t + ph} stroke={c.point} strokeWidth="2" />
            <text x={X(currentPh) + 4} y={pad.t + 12} fontSize="11" fontFamily="sans-serif" fill={c.label}>{`pH ${fmt(currentPh, 2)}`}</text>
          </g>
        )}
        <text x={pad.l + pw / 2} y={height - 6} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label}>pH</text>
        <text x={14} y={pad.t + ph / 2} textAnchor="middle" fontSize="11" fontFamily="sans-serif" fill={c.label} transform={`rotate(-90 14 ${pad.t + ph / 2})`}>
          {t('ph.axisFraction')}
        </text>
      </svg>
      {/* The legend is markup rather than canvas text: it stays readable at any
          zoom and is reachable by a screen reader, neither of which a label
          painted into the bitmap is. */}
      <ul className="chart-legend">
        {curve.species.map((name, i) => (
          <li className="legend-item" key={name}>
            <span
              className="legend-sw-line"
              style={{ background: speciesInk(c, i, curve.species.length) }}
            />
            {name}
          </li>
        ))}
      </ul>
      <figcaption>{t('ph.speciationCaption')}</figcaption>
      <DiagramToolbar
        svgRef={svgRef}
        filenameBase="speciation"
        title={t('ph.speciationCaption')}
        theme={theme}
      />
    </figure>
  );
}

/**
 * A hue per species, spread across the palette's accent by rank.
 *
 * Derived from tokens rather than added as palette entries, so a theme added
 * later gets correct curves by existing — the same reason `chart-colors.mjs`
 * derives instead of storing.
 */
function speciesInk(c, index, count) {
  if (count === 1) return c.curve;
  // 1.0 down to 0.45, so the most protonated form is the most solid and the
  // sequence reads as a direction rather than a set.
  return mix(c.curve, c.label, (index / (count - 1)) * 0.55);
}

/**
 * Linear blend between two palette colours.
 *
 * Both ends have to be hex. `gridLine` is deliberately not one of them: it is
 * an `rgba()` string on some palettes and a hex on others, so parsing it would
 * silently produce `NaN` channels on half the themes — a curve drawn in
 * `rgb(NaN, NaN, NaN)`, which the canvas ignores entirely and which looks
 * exactly like a curve that was never plotted.
 */
function mix(a, b, t) {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa || !pb) return a;
  const ch = (i) => Math.round(pa[i] + (pb[i] - pa[i]) * t);
  return `rgb(${ch(0)}, ${ch(1)}, ${ch(2)})`;
}

function parseHex(v) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(v).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
