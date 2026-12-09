import { useId } from 'react';
import { BRAND_GRID, BRAND_PLATE, BRAND_LAYERS, FLASK_PATH, flaskSides } from '../assets/brand-geometry.mjs';

export default function BrandMark({ size = 28, className = '', count = 3, pulseKey = 0 }) {
  const u = useId();
  const strataCount = Math.max(1, Math.min(BRAND_LAYERS.length, Number.isFinite(count) ? Math.floor(count) : 3));
  const layers = BRAND_LAYERS.slice(-strataCount);
  const { inset, radius, highlight } = BRAND_PLATE;
  const plateSize = BRAND_GRID - 2 * inset;
  const top = layers[0].y;
  const [left, right] = flaskSides(top);

  return (
    <svg
      className={`brand-glyph ${className}`}
      width={size}
      height={size}
      viewBox={`0 0 ${BRAND_GRID} ${BRAND_GRID}`}
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-strata={strataCount}
      data-pulse={pulseKey > 0 ? pulseKey : undefined}
    >
      <defs>
        <linearGradient id={`${u}-plate`} x2="0.8" y2="1">
          <stop stopColor="var(--brand-plate-top)" />
          <stop offset="1" stopColor="var(--brand-plate-bottom)" />
        </linearGradient>
        <linearGradient id={`${u}-rim`} x2="0.12" y2="1">
          <stop stopColor="var(--brand-glint)" stopOpacity="0.72" />
          <stop offset="0.48" stopColor="var(--brand-glint)" stopOpacity="0.15" />
          <stop offset="1" stopColor="var(--brand-glint)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${u}-glass`} x2="1" y2="0">
          <stop stopColor="var(--accent-hover)" stopOpacity="0.40" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0.17" />
        </linearGradient>
        <linearGradient id={`${u}-liquid`} x2="0" y2="1">
          <stop stopColor="var(--accent-hover)" />
          <stop offset="1" stopColor="var(--accent)" />
        </linearGradient>
        <clipPath id={`${u}-flask`}><path d={FLASK_PATH} /></clipPath>
      </defs>

      <rect x={inset} y={inset} width={plateSize} height={plateSize} rx={radius}
        fill={`url(#${u}-plate)`} stroke={`url(#${u}-rim)`} strokeWidth={highlight} />
      <path d={FLASK_PATH} fill={`url(#${u}-glass)`} stroke="var(--accent)" strokeOpacity="0.8" strokeWidth="0.72" />
      <g clipPath={`url(#${u}-flask)`}>
        {layers.map(({ y, opacity }, index) => (
          <rect key={y} y={y} width={BRAND_GRID} height={(layers[index + 1]?.y ?? BRAND_GRID) - y}
            fill={`url(#${u}-liquid)`} opacity={opacity} />
        ))}
      </g>
      <path
        key={pulseKey}
        className={pulseKey > 0 ? 'brand-meniscus brand-meniscus-ripple' : 'brand-meniscus'}
        data-pulse-key={pulseKey > 0 ? pulseKey : undefined}
        d={`M${left} ${top}H${right}`}
        stroke="var(--accent-hover)"
        strokeWidth="0.85"
      />
    </svg>
  );
}
