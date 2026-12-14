import React, { useId, useRef, useMemo } from 'react';
import DiagramToolbar from '../components/DiagramToolbar.jsx';

/**
 * The shared drawing surface for explanatory diagrams.
 *
 * Every diagram in this app is one of these: a labelled figure that explains
 * where a formula comes from, drawn in SVG so it stays sharp at any zoom and
 * can be exported by copying the markup.
 *
 * SVG rather than canvas, which is the opposite of the choice the titration
 * curve makes. The two are answering different questions. A titration curve is
 * ~160 data points redrawn on every input change, with no interaction — a
 * canvas is cheaper there. A diagram is a few dozen static shapes that need to
 * carry text, scale with the page, and be readable by a screen reader; SVG is
 * the right tool and the cost is irrelevant at this size.
 *
 * The viewBox is fixed and the figure scales to its container, so a diagram
 * never has to know its rendered width. Coordinates below are in viewBox units.
 */

/** The drawing area, in viewBox units. 16:9, which fits the panel width. */
export const VIEW = { w: 480, h: 270 };

/**
 * Plot area inside the frame, leaving room for axis labels.
 *
 * Diagrams that draw axes use this; diagrams that do not (a beaker, a balance)
 * use the whole viewBox.
 */
export const PLOT = {
  left: 54, right: 456, top: 20, bottom: 218,
};

function findAxisMeta(children) {
  let meta = null;
  React.Children.forEach(children, (child) => {
    if (meta || !React.isValidElement(child)) return;
    if (child.type === Axis && child.props?.xDomain && child.props?.yDomain) {
      meta = {
        xDomain: child.props.xDomain,
        yDomain: child.props.yDomain,
        plot: child.props.plot ?? PLOT,
      };
      return;
    }
    if (child.props?.children) {
      meta = findAxisMeta(child.props.children);
    }
  });
  return meta;
}

function fmtCoord(v) {
  if (!Number.isFinite(v)) return '—';
  const av = Math.abs(v);
  if (av === 0) return '0';
  if (av >= 1000 || av < 0.01) return v.toExponential(2);
  return Number(v.toPrecision(3)).toString();
}

function snapToCurvePath(svg, vx) {
  const path = svg.querySelector('.diagram-line');
  if (!path || typeof path.getTotalLength !== 'function') return null;
  const total = path.getTotalLength();
  if (!Number.isFinite(total) || total <= 0) return null;
  const p0 = path.getPointAtLength(0);
  const p1 = path.getPointAtLength(total);
  const ascending = p1.x >= p0.x;
  const minX = Math.min(p0.x, p1.x);
  const maxX = Math.max(p0.x, p1.x);
  if (vx < minX - 2 || vx > maxX + 2) return null;

  let lo = 0;
  let hi = total;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) * 0.5;
    const pt = path.getPointAtLength(mid);
    if ((ascending && pt.x < vx) || (!ascending && pt.x > vx)) lo = mid;
    else hi = mid;
  }
  return path.getPointAtLength((lo + hi) * 0.5);
}

/**
 * A figure with a caption, an accessible description, and an export.
 *
 * `label` is what a screen reader announces; `caption` is what a sighted reader
 * reads. Both are required, because a diagram without either is decoration, and
 * decoration that carries the explanation is worse than no diagram.
 *
 * `exportName` is the filename stem; `theme` is what the export names in that
 * filename and what it reads the surface colour from. Both are optional so a
 * diagram can render without an export control, but every diagram in the app
 * passes them — a figure that explains a formula is exactly the thing someone
 * wants in their lab notebook.
 */
export function Diagram({
  label, caption, children, className = '', exportName, theme, xDomain, yDomain,
}) {
  const titleId = useId();
  const descId = useId();
  const svgRef = useRef(null);
  const chGroupRef = useRef(null);
  const chVLineRef = useRef(null);
  const chHLineRef = useRef(null);
  const chDotRef = useRef(null);
  const chBoxRef = useRef(null);
  const chTextRef = useRef(null);

  const axisMeta = useMemo(() => {
    if (xDomain && yDomain) return { xDomain, yDomain, plot: PLOT };
    return findAxisMeta(children);
  }, [children, xDomain, yDomain]);

  function toViewBoxCoords(svg, clientX, clientY) {
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && typeof svg.createSVGPoint === 'function') {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const mapped = pt.matrixTransform(ctm.inverse());
      return { x: mapped.x, y: mapped.y };
    }
    const rect = svg.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * VIEW.w,
      y: ((clientY - rect.top) / rect.height) * VIEW.h,
    };
  }

  function handlePointerMove(e) {
    if (!axisMeta || !svgRef.current || !chGroupRef.current) return;
    const svg = svgRef.current;
    const pt = toViewBoxCoords(svg, e.clientX, e.clientY);
    if (!pt) return;
    const { plot, xDomain: xd, yDomain: yd } = axisMeta;
    if (pt.x < plot.left || pt.x > plot.right || pt.y < plot.top || pt.y > plot.bottom) {
      chGroupRef.current.style.display = 'none';
      return;
    }

    const snapped = snapToCurvePath(svg, pt.x);
    const cx = snapped ? snapped.x : pt.x;
    const cy = snapped ? Math.min(plot.bottom, Math.max(plot.top, snapped.y)) : pt.y;
    const dataX = xd[0] + ((cx - plot.left) / (plot.right - plot.left)) * (xd[1] - xd[0]);
    const dataY = yd[0] + ((plot.bottom - cy) / (plot.bottom - plot.top)) * (yd[1] - yd[0]);
    const readout = `(${fmtCoord(dataX)}, ${fmtCoord(dataY)})`;

    chGroupRef.current.style.display = '';
    chVLineRef.current?.setAttribute('x1', cx.toFixed(2));
    chVLineRef.current?.setAttribute('x2', cx.toFixed(2));
    chHLineRef.current?.setAttribute('y1', cy.toFixed(2));
    chHLineRef.current?.setAttribute('y2', cy.toFixed(2));
    chDotRef.current?.setAttribute('cx', cx.toFixed(2));
    chDotRef.current?.setAttribute('cy', cy.toFixed(2));

    const placeLeft = cx > (plot.left + plot.right) * 0.5;
    const boxW = Math.max(76, readout.length * 6.2 + 12);
    const boxX = placeLeft ? plot.left + 6 : plot.right - boxW - 6;
    const boxY = plot.top + 4;
    chBoxRef.current?.setAttribute('x', boxX.toFixed(1));
    chBoxRef.current?.setAttribute('y', boxY.toFixed(1));
    chBoxRef.current?.setAttribute('width', boxW.toFixed(1));
    chTextRef.current?.setAttribute('x', (boxX + boxW / 2).toFixed(1));
    chTextRef.current?.setAttribute('y', (boxY + 13).toFixed(1));
    if (chTextRef.current) chTextRef.current.textContent = readout;
  }

  function handlePointerLeave() {
    if (chGroupRef.current) chGroupRef.current.style.display = 'none';
  }

  return (
    <figure className={`diagram ${className}`.trim()}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW.w} ${VIEW.h}`}
        className="diagram-svg"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
        preserveAspectRatio="xMidYMid meet"
        onPointerMove={axisMeta ? handlePointerMove : undefined}
        onPointerLeave={axisMeta ? handlePointerLeave : undefined}
      >
        <title id={titleId}>{label}</title>
        <desc id={descId}>{caption}</desc>
        {children}
        {axisMeta && (
          <g
            ref={chGroupRef}
            className="diagram-crosshair"
            data-export-ignore="true"
            style={{ display: 'none', pointerEvents: 'none' }}
          >
            <line
              ref={chVLineRef}
              y1={axisMeta.plot.top}
              y2={axisMeta.plot.bottom}
              stroke="var(--text-dim)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              ref={chHLineRef}
              x1={axisMeta.plot.left}
              x2={axisMeta.plot.right}
              stroke="var(--text-dim)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              ref={chDotRef}
              r="3.5"
              fill="var(--accent)"
              stroke="var(--surface-2)"
              strokeWidth="1.5"
            />
            <rect
              ref={chBoxRef}
              height="18"
              rx="4"
              fill="var(--surface)"
              fillOpacity="0.92"
              stroke="var(--border-strong)"
              strokeWidth="1"
            />
            <text
              ref={chTextRef}
              textAnchor="middle"
              fill="var(--text)"
              fontSize="9.5"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            />
          </g>
        )}
      </svg>
      <div className="diagram-foot">
        <figcaption className="diagram-caption">{caption}</figcaption>
      </div>
      {exportName && (
        <DiagramToolbar
          svgRef={svgRef}
          filenameBase={exportName}
          title={label}
          theme={theme}
        />
      )}
    </figure>
  );
}

/** Maps a data coordinate to a viewBox coordinate. */
export function scale(value, domain, range) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  if (d1 === d0) return (r0 + r1) / 2;
  return r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
}

/**
 * A point on a curve, drawn as a polyline path.
 *
 * `points` is `[{ x, y }]` in data coordinates; the domains map them into the
 * plot area. Returned as a path string rather than a `<polyline>` so the line
 * can be stroked with joins and caps that match the rest of the app.
 */
export function linePath(points, xDomain, yDomain, plot = PLOT) {
  return points
    .map((p, i) => {
      const x = scale(p.x, xDomain, [plot.left, plot.right]);
      const y = scale(p.y, yDomain, [plot.bottom, plot.top]);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
}

/**
 * Axis with ticks and labels.
 *
 * Ticks are computed from the domain rather than passed in, so a diagram cannot
 * show a gridline that does not correspond to a value. `format` turns a number
 * into its label, which is where the significant-figures decisions live.
 */
export function Axis({
  xDomain, yDomain, xTicks = 5, yTicks = 5, xLabel, yLabel, format = (v) => String(v),
  plot = PLOT,
}) {
  const xs = ticks(xDomain, xTicks);
  const ys = ticks(yDomain, yTicks);
  return (
    <g className="diagram-axis">
      {/* The two spines. Drawn as lines rather than a rect so the plot area
          stays open where a curve leaves it. */}
      <line x1={plot.left} y1={plot.bottom} x2={plot.right} y2={plot.bottom} />
      <line x1={plot.left} y1={plot.top} x2={plot.left} y2={plot.bottom} />

      {xs.map((v) => {
        const x = scale(v, xDomain, [plot.left, plot.right]);
        return (
          <g key={`x${v}`}>
            <line x1={x} y1={plot.bottom} x2={x} y2={plot.bottom + 4} />
            <text x={x} y={plot.bottom + 14} textAnchor="middle">{format(v)}</text>
          </g>
        );
      })}
      {ys.map((v) => {
        const y = scale(v, yDomain, [plot.bottom, plot.top]);
        return (
          <g key={`y${v}`}>
            <line x1={plot.left - 4} y1={y} x2={plot.left} y2={y} />
            <text x={plot.left - 7} y={y + 3} textAnchor="end">{format(v)}</text>
          </g>
        );
      })}

      {xLabel && (
        <text x={(plot.left + plot.right) / 2} y={VIEW.h - 6} textAnchor="middle" className="diagram-axis-label">
          {xLabel}
        </text>
      )}
      {yLabel && (
        <text
          x={14}
          y={(plot.top + plot.bottom) / 2}
          textAnchor="middle"
          className="diagram-axis-label"
          transform={`rotate(-90 14 ${(plot.top + plot.bottom) / 2})`}
        >
          {yLabel}
        </text>
      )}
    </g>
  );
}

/** Evenly spaced tick values across a domain, endpoints included. */
function ticks([lo, hi], count) {
  if (count < 2) return [lo];
  const step = (hi - lo) / (count - 1);
  return Array.from({ length: count }, (_, i) => lo + step * i);
}

/**
 * An annotation: a short label with a leader line to a point on the figure.
 *
 * `anchor` picks which side the text sits on, so a caller does not have to
 * compute a direction that keeps the label inside the frame.
 */
export function Note({ x, y, to, anchor = 'end', children }) {
  const dx = anchor === 'end' ? -14 : 14;
  return (
    <g className="diagram-note">
      {to && <line x1={x} y1={y} x2={to.x} y2={to.y} />}
      <circle cx={to ? to.x : x} cy={to ? to.y : y} r={2.5} />
      <text x={x + dx} y={y + 4} textAnchor={anchor}>{children}</text>
    </g>
  );
}

export function LiquidLevel({volume, capacity, stock=0}) {
  const id=useId();
  if(!(volume>=0 && capacity>0))return null;
  const level=50*Math.min(1,volume/capacity);
  const base=50*Math.min(1,stock/capacity);
  return <div className="vessel-level lc-field--full" data-over={volume>capacity}>
    <svg width="60" height="76" viewBox="0 0 60 76" aria-hidden="true">
      <defs><clipPath id={id}><path d="M24 6V26L6 62Q4 69 12 69H48Q56 69 54 62L36 26V6Z"/></clipPath></defs>
      <g clipPath={'url(#'+id+')'}>
        <g style={{transform:'translateY('+(68-level)+'px)'}}><path fill="currentColor" opacity=".26" d="M0 0Q30 5 60 0V70H0Z"/><path d="M0 0Q30 5 60 0" fill="none" stroke="currentColor" strokeWidth="2"/></g>
        <g style={{transform:'translateY('+(69-base)+'px)'}}><rect fill="currentColor" opacity=".5" width="60" height="70"/></g>
      </g>
      <path d="M20 6H40M24 6V26L6 62Q4 69 12 69H48Q56 69 54 62L36 26V6M24 19H36" stroke="currentColor" strokeWidth="1.6" fill="none"/>
    </svg>
    <span>{volume>capacity?'⚠ ':''}{Number(volume.toPrecision(7))} / {capacity} mL · {Number((volume*100/capacity).toPrecision(4))}%</span>
  </div>;
}
