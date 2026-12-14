import type { CSSProperties, ComponentType, SVGProps } from 'react';
import { groupOf } from '../nav-groups.mjs';

// Stroke centrelines sit within [3, 21], leaving a two-unit optical margin.
export const INSTRUMENT_PATHS = {
  dashboard: {
    shell: 'M3 5H21V19H3Z M3 12H21 M12 12V19',
    signal: 'M6 9H9L11 7L14 10L17 8H18 M6 15.5H9 M15 15.5H18',
  },
  chempad: {
    shell: 'M5 3H20V21H5Z M3 7H7 M3 12H7 M3 17H7',
    signal: 'M11 7H16L12 12L16 17H11 M14 12H17',
  },
  workflow: {
    shell: 'M3 9H8V14H3Z M16 4H21V9H16Z M16 15H21V20H16Z M8 11.5H12V6.5H16 M12 11.5V17.5H16',
    signal: 'M10 10L12 11.5L10 13 M18.5 6V7 M18.5 17V18',
  },
  weigh: {
    shell: 'M3 7H21 M6 7L4 11H20L18 7 M5 21H19L21 14H3Z',
    signal: 'M8 18A4 4 0 0 1 16 18 M12 18L14 16',
  },
  dilute: {
    shell: 'M9 3H15 M11 3V8L8 11V15L11 18V21 M13 3V8L16 11V15L13 18V21 M11 21H13',
    signal: 'M8 13H16 M11 15H13 M18 10H21 M18 14H20',
  },
  buffer: {
    shell: 'M4 3V20H21 M5.5 17C8 17 7 8 10 8C11 8 11 12 13 12C15 12 15 8 16 8C19 8 18 17 21 17',
    signal: 'M10 5H16 M10 4V6 M16 4V6 M11 12H15',
  },
  series: {
    shell: 'M3 5H7 M3.5 5V18L5 20L6.5 18V5 M10 5H14 M10.5 5V18L12 20L13.5 18V5 M17 5H21 M17.5 5V18L19 20L20.5 18V5',
    signal: 'M4 10H6 M11 13H13 M18 16H20',
  },
  ph: {
    shell: 'M7 3H13V8L12 10V17C12 18.5 11 20 10 20C9 20 8 18.5 8 17V10L7 8Z M17 5V19',
    signal: 'M17 6H21 M17 10H19 M17 14H21 M17 18H19 M8 16H12',
  },
  percent: {
    shell: 'M12 3A9 9 0 1 1 12 21A9 9 0 1 1 12 3Z M12 3V5 M21 12H19 M12 21V19 M3 12H5',
    signal: 'M12 7V12H17 A5 5 0 0 1 12 17',
  },
  curve: {
    shell: 'M4 4V20H21 M6 17C10 17 10 17 12 12S14 7 20 7',
    signal: 'M12 9V15 M9 12H15',
  },
  kinetics: {
    shell: 'M4 4V20H21 M7 17Q10 7 21 7',
    signal: 'M7 5H10 M12 5H15 M17 5H21 M12 11H13',
  },
  reagent: {
    shell: 'M8 3H16V7H8Z M9 7L5 11V20H19V11L15 7',
    signal: 'M8 12H16V17H8Z M10.5 14.5H13.5',
  },
  spectro: {
    shell: 'M11 4L18 19H5Z',
    signal: 'M3 8L10 12L16 14L21 11 M16 14H21 M16 14L21 17',
  },
  lab: {
    shell: 'M9 3H15 M10 3V9L4 18L5 21H19L20 18L14 9V3',
    signal: 'M7 15H17 M9 18H15 M12 12H15',
  },
  colligative: {
    shell: 'M3 18H21 M5 16L8 13H11L14 9H17L20 5',
    signal: 'M8 10V16 M11 10V16 M14 6V12 M17 6V12',
  },
  bio: {
    shell: 'M4 3C4 10 13 8 13 15 M13 3C13 10 4 8 4 15 M12 15H21V21H12Z',
    signal: 'M6 5H11 M6 13H11 M15 17V19 M18 17V19',
  },
  reaction: {
    shell: 'M3 7H21 M17 3L21 7L17 11 M21 17H3 M7 13L3 17L7 21',
    signal: 'M10 11.5H14 M10 13.5H14',
  },
  electro: {
    shell: 'M3 10V20H10V10 M14 10V20H21V10 M6.5 15V5H17.5V15',
    signal: 'M8 12H10V8H14V12H16 M5 17H8 M16 17H19',
  },
  elements: {
    shell: 'M3 5H8V10H3Z M16 5H21V10H16Z M3 13H8V18H3Z M9.5 13H14.5V18H9.5Z M16 13H21V18H16Z',
    signal: 'M14 7.5H16 M12 6V9 M10.5 7.5H13.5',
  },
  convert: {
    shell: 'M3 7H21V17H3Z M6 7V10 M9 7V9 M12 7V10 M15 7V9 M18 7V10',
    signal: 'M6 13.5H18 M8 12L6 13.5L8 15 M16 12L18 13.5L16 15',
  },
  uncertainty: {
    shell: 'M3 19H21 M5 17C9 17 8 7 12 7C16 7 15 17 19 17',
    signal: 'M8 14H16 M8 12V16 M16 12V16 M12 12V16',
  },
  stats: {
    shell: 'M4 4V20H21 M6.5 15L20 6 M6.5 19L20 10',
    signal: 'M8.5 15.5H9.5 M12 12H13 M15.5 12.5H16.5 M18.5 8.5H19.5',
  },
  analytical: {
    shell: 'M3 19H21 M4 17C8 17 7 6 10 6C13 6 12 17 14 17C16 17 16 11 18 11C20 11 19 17 21 17',
    signal: 'M10 3V4 M18 8V9 M13 20.5H17',
  },
  physical: {
    shell: 'M4 4V20H21 M7 7C8 13 13 16 21 16 M11 4C12 10 16 13 21 13',
    signal: 'M12 11L17 6 M13.5 6H17V9.5',
  },
  inventory: {
    shell: 'M3 4H21V20H3Z M3 12H21 M3 17H21',
    signal: 'M6 9V6H9V9Z M14 9V6H18V9Z M7 14H11 M14 14H17',
  },
  timers: {
    shell: 'M12 6A7.5 7.5 0 1 1 12 21A7.5 7.5 0 1 1 12 6Z M10 3H14 M12 3V6 M17.5 8L19 6.5',
    signal: 'M12 9V13.5L15 11 M8 13.5H9 M12 17V18',
  },
} as const;

type InstrumentId = keyof typeof INSTRUMENT_PATHS;
type InstrumentProps = SVGProps<SVGSVGElement> & { size?: number | string };

function makeInstrument(id: InstrumentId) {
  const { shell, signal } = INSTRUMENT_PATHS[id];
  const domain = `var(${groupOf(id).varName}, var(--accent))`;
  return function Instrument({ size = 16, className, style, ...props }: InstrumentProps) {
    return (
      <svg
        {...props}
        className={className ? `instrument-icon ${className}` : 'instrument-icon'}
        style={{ '--instrument-domain': domain, ...style } as CSSProperties}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        strokeWidth="1.5"
        strokeLinecap="butt"
        strokeLinejoin="bevel"
        aria-hidden={props['aria-hidden'] ?? true}
        focusable="false"
        data-instrument={id}
      >
        <path data-layer="shell" stroke="currentColor" d={shell} />
        <path data-layer="signal" stroke="var(--icon-signal, currentColor)" d={signal} />
      </svg>
    );
  };
}

export const InstrumentIcons = Object.fromEntries(
  (Object.keys(INSTRUMENT_PATHS) as InstrumentId[]).map((id) => [id, makeInstrument(id)] as const),
) as Record<InstrumentId, ComponentType<InstrumentProps>>;
