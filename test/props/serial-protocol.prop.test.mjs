import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSerialFrameDecoder } from '../../src/core/serial-protocol';

const cases = ['S S     0.5142 g', 'S D     0.5138 g', 'S +', 'S -', 'S I',
  'G +   0.5142 g', 'N -   12.34 mg', 'G +   12.3 mg D', 'pH 7.42 22.5 C', '7.42 pH', '+0.5142 g'];
const eol = fc.constantFrom('\r\n', '\n', '\r');

describe('instrument frames', () => {
  it('preserves readings and raw frames through 500 sample fragmentation and coalescing patterns', () => {
    fc.assert(fc.property(
      fc.array(fc.tuple(fc.constantFrom(...cases), eol), { minLength: 1, maxLength: 20 }),
      fc.array(fc.nat(), { maxLength: 7 }),
      (lines, arbitraryCuts) => {
        const wire = lines.map(([line, ending]) => line + ending).join('');
        const cuts = [0, ...arbitraryCuts.map((n) => n % wire.length).sort((a, b) => a - b), wire.length];
        const expected = createSerialFrameDecoder().push(wire);
        const decoder = createSerialFrameDecoder();
        expect(cuts.slice(1).flatMap((end, index) => decoder.push(wire.slice(cuts[index], end)))).toEqual(expected);
        expect(expected.map(({ raw }) => raw)).toEqual(lines.map(([line]) => line));
      },
    ), { numRuns: 500 });
  }, 30_000);

  it('only identifies valid declared stable readings and normalizes decimal commas and units', () => {
    const decoder = createSerialFrameDecoder();
    expect(decoder.push('S D 10 g\nS +\rS -\r\nS I\n').map(({ stability }) => stability))
      .toEqual(['dynamic', 'overload', 'underload', 'error']);
    expect(decoder.push('N - 12,34 mg\rpH 7.42 22.5 C\n')).toEqual([
      { protocol: 'sartorius-sbi', kind: 'balance', stability: 'stable', value: -12.34, unit: 'mg', raw: 'N - 12,34 mg' },
      { protocol: 'ph-ascii', kind: 'ph-meter', stability: 'stable', value: 7.42, unit: 'pH', temperatureC: 22.5, raw: 'pH 7.42 22.5 C' },
    ]);
    expect(decoder.push('S S 1e999 g\nS S 0.5 mV\nN + -2 g\nS S \u0000 8 g\n')).toEqual([]);
  });

  it('bounds line storage and recovers the next frame after arbitrary ASCII garbage', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 127 }), { maxLength: 650 }), (codes) => {
      const decoder = createSerialFrameDecoder();
      decoder.push(String.fromCharCode(...codes) + '\n');
      expect(decoder.push('x'.repeat(513) + 'S S 5 g\nS S 0.5 g\n')).toEqual([
        { protocol: 'mt-sics', kind: 'balance', stability: 'stable', value: 0.5, unit: 'g', raw: 'S S 0.5 g' },
      ]);
      decoder.push('S S ');
      decoder.reset();
      expect(decoder.push('0.7 g\n')[0].protocol).toBe('generic-ascii');
    }), { numRuns: 500 });
  }, 30_000);
});
