import React from 'react';

export interface BohrAtomProps {
  /** Electron counts per shell, e.g. [2, 8, 1] for Na. */
  shells: readonly number[];
  /** Element symbol displayed inside the nucleus. */
  symbol?: string;
  /** Atomic number Z for accessible description. */
  atomicNumber?: number;
  /** Rendered SVG width/height in px. */
  size?: number;
  className?: string;
}

/**
 * Pure parametric Bohr electron-shell diagram.
 * Strictly geometric ISO 128-2 vector proportions (no sketch/raster decoration),
 * styled exclusively via theme custom properties.
 */
export function BohrAtom({
  shells,
  symbol = '',
  atomicNumber,
  size = 160,
  className = '',
}: BohrAtomProps): React.ReactElement {
  const validShells = shells.filter((count) => Number.isFinite(count) && count > 0);
  const cx = 100;
  const cy = 100;
  const nucleusR = 16;
  const maxR = 88;
  const shellCount = Math.max(1, validShells.length);
  const step = (maxR - nucleusR - 10) / shellCount;

  const ariaLabel = symbol
    ? `${symbol}${atomicNumber ? ` (Z=${atomicNumber})` : ''} electron shells: ${validShells.join(', ')}`
    : `Bohr shell diagram: ${validShells.join(', ')}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={`lc-bohr-atom${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={ariaLabel}
      focusable="false"
    >
      {/* Concentric shell orbits */}
      {validShells.map((_, sIdx) => {
        const r = nucleusR + 10 + step * (sIdx + 1);
        const isValence = sIdx === validShells.length - 1;
        return (
          <circle
            key={`orbit-${sIdx}`}
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={isValence ? 'var(--accent)' : 'var(--rule)'}
            strokeOpacity={isValence ? 0.55 : 0.9}
            strokeWidth={isValence ? 1.2 : 0.6}
            strokeDasharray={isValence ? undefined : '2.5 2.5'}
          />
        );
      })}

      <g stroke="var(--rule-strong)" strokeWidth={0.6}>
        {Array.from({length:48}, (_,i)=><line key={i} x1={100} x2={100} y1={3}
          y2={i%4===0 ? 8 : 5} transform={'rotate('+(i*7.5)+' 100 100)'}/>)}
      </g>
      {/* Nucleus */}
      <circle
        cx={cx}
        cy={cy}
        r={nucleusR}
        fill="var(--surface-2)"
        stroke="var(--ink)"
        strokeWidth={2.4}
      />
      {symbol && (
        <text
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--ink)"
          fontFamily="var(--font-code)"
          fontWeight={600}
          fontSize={symbol.length > 1 ? 11 : 13}
        >
          {symbol}
        </text>
      )}

      {/* Electrons distributed uniformly around each shell */}
      {validShells.map((count, sIdx) => {
        const r = nucleusR + 10 + step * (sIdx + 1);
        const isValence = sIdx === validShells.length - 1;
        const electronR = validShells.length >= 6 ? 2.6 : 3.2;
        const phase = -Math.PI / 2 + (sIdx % 2 === 1 ? Math.PI / count : 0);

        return <g key={sIdx}>
          <title>{String.fromCharCode(75+sIdx)+' · '+count+' e⁻'}</title>
          {Array.from({ length: count }, (_, eIdx) => {
          const theta = phase + (2 * Math.PI * eIdx) / count;
          const x = cx + r * Math.cos(theta);
          const y = cy + r * Math.sin(theta);
          return (
            <circle
              key={`e-${sIdx}-${eIdx}`}
              cx={Number(x.toFixed(2))}
              cy={Number(y.toFixed(2))}
              r={electronR}
              fill={isValence ? 'var(--accent)' : 'var(--ink-soft)'}
              stroke="var(--surface)"
              strokeWidth={1.2}
            />
          );
        })}</g>;
      })}
    </svg>
  );
}
