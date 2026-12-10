export type InstrumentKind = 'balance' | 'ph-meter' | 'generic';
export type ReadingStability = 'stable' | 'dynamic' | 'overload' | 'underload' | 'error';

export interface ParsedInstrumentFrame {
  readonly protocol: 'mt-sics' | 'sartorius-sbi' | 'ph-ascii' | 'generic-ascii';
  readonly kind: InstrumentKind;
  readonly stability: ReadingStability;
  readonly value: number | null;
  readonly unit: string;
  readonly temperatureC?: number | null;
  readonly raw: string;
}

export interface SerialFrameDecoder {
  push(chunk: string): ParsedInstrumentFrame[];
  reset(): void;
}

const NUMBER = '[+-]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+)(?:[eE][+-]?\\d+)?';
const UNIT = '(kg|mg|[µμu]g|g|mV|°?C)';
const mt = new RegExp(`^(?:S|SI|SIR) +([SDI+\\-])(?: +(${NUMBER}) +${UNIT})?$`, 'i');
const sbi = new RegExp(`^([GN]) +([+-]) *(${NUMBER}) +${UNIT}(?: +([SD?]))?$`, 'i');
const ph = new RegExp(`^(?:(?:pH[ :=]+)(?:(S|D) +)?(${NUMBER})|(${NUMBER}) +pH)(?:(?:[ ,;]+)(${NUMBER}) *°?C)?$`, 'i');
const generic = new RegExp(`^(${NUMBER}) *${UNIT}$`, 'i');
const allowed = /^[\x20-\x7e\t°µμ]*$/u;
const numeric = (text: string) => Number(text.replace(',', '.'));
const UNIT_ALIASES: Readonly<Record<string, string>> = { mv: 'mV', c: '°C', '°c': '°C', 'µg': 'ug', 'μg': 'ug' };
const normalizeUnit = (text: string) => UNIT_ALIASES[text.toLowerCase()] ?? text.toLowerCase();
const isMass = (unit: string) => ['kg', 'g', 'mg', 'ug'].includes(unit);

function parseLine(raw: string): ParsedInstrumentFrame | null {
  if (!allowed.test(raw)) return null;
  const line = raw.trim().replace(/\t/g, ' ');
  const make = (protocol: ParsedInstrumentFrame['protocol'], kind: InstrumentKind, stability: ReadingStability, text?: string, unitText?: string) => {
    const value = text === undefined ? null : numeric(text);
    if (value !== null && !Number.isFinite(value)) return null;
    return { protocol, kind, stability, value, unit: unitText ? normalizeUnit(unitText) : '', raw };
  };

  const mettler = mt.exec(line);
  if (mettler) {
    const status = mettler[1]!.toUpperCase();
    if (status === 'S' || status === 'D') {
      return mettler[3] && isMass(normalizeUnit(mettler[3]))
        ? make('mt-sics', 'balance', status === 'S' ? 'stable' : 'dynamic', mettler[2], mettler[3]) : null;
    }
    return make('mt-sics', 'balance', status === '+' ? 'overload' : status === '-' ? 'underload' : 'error');
  }
  const sartorius = sbi.exec(line);
  if (sartorius?.[4] && isMass(normalizeUnit(sartorius[4]))) {
    const magnitude = sartorius[3]!;
    if (/^[+-]/.test(magnitude)) return null;
    const status = sartorius[5]?.toUpperCase();
    return make('sartorius-sbi', 'balance', status && status !== 'S' ? 'dynamic' : 'stable',
      sartorius[2] + magnitude, sartorius[4]);
  }
  const acidity = ph.exec(line);
  if (acidity) {
    const reading = make('ph-ascii', 'ph-meter', acidity[1]?.toUpperCase() === 'D' ? 'dynamic' : 'stable', acidity[2] ?? acidity[3]);
    const temperatureC = acidity[4] === undefined ? null : numeric(acidity[4]);
    return reading && (temperatureC === null || Number.isFinite(temperatureC)) ? { ...reading, unit: 'pH', temperatureC } : null;
  }
  const plain = generic.exec(line);
  if (!plain?.[2]) return null;
  const unit = normalizeUnit(plain[2]);
  return make('generic-ascii', isMass(unit) ? 'balance' : 'generic', 'stable', plain[1], plain[2]);
}

/** One pass over the stream. Discard a malformed overlong frame through its delimiter. */
export function createSerialFrameDecoder(): SerialFrameDecoder {
  let line = '';
  let discarding = false;
  return {
    push(chunk) {
      const frames: ParsedInstrumentFrame[] = [];
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          if (!discarding && line) {
            const frame = parseLine(line);
            if (frame) frames.push(frame);
          }
          line = '';
          discarding = false;
        } else if (!discarding) {
          if (line.length + char.length > 512) {
            discarding = true;
            line = '';
          } else {
            line += char;
          }
        }
      }
      return frames;
    },
    reset() { line = ''; discarding = false; },
  };
}

export const DEMO_INSTRUMENT_FRAMES = {
  balance: ['S D     0.51', '38 g\r\nS S ', '     0.5142 g\r\n'],
  'ph-meter': ['pH D 7.38\n', 'pH 7.42 22.5 C\r\n'],
} as const;
