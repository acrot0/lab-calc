import fc from 'fast-check';
import { expect, it } from 'vitest';
import { chamberSquareTotals, hemocytometer, masterMix, plateSeeding } from '../../src/core/molbio';

it('sums four chamber squares and keeps viability invariant when the squares are reordered', () => {
  const counts = fc.array(fc.record({ live: fc.nat(1000), dead: fc.nat(1000) }), { minLength: 4, maxLength: 4 });
  fc.assert(fc.property(counts, fc.integer({ min: 1, max: 10 }), (squares, dilutionFactor) => {
    const totals = chamberSquareTotals(squares);
    const a = hemocytometer({ ...totals, dilutionFactor });
    const b = hemocytometer({ ...chamberSquareTotals(squares.slice().reverse()), dilutionFactor });
    expect(a).toEqual(b);
    expect(a.livePerMl).toBe(totals.liveCount * dilutionFactor * 2500);
  }));
  expect(() => chamberSquareTotals([{ live: 1, dead: 0 }])).toThrow();
});

it('conserves suspension, medium and viable cells across plate formats and overage', () => {
  fc.assert(fc.property(fc.constantFrom(6, 12, 24, 48, 96), fc.integer({ min: 1, max: 100 }), fc.nat(25), (plate, count, excessPercent) => {
    const livePerMl = 100000;
    const cellsPerWell = count * 10;
    const result = plateSeeding({ livePerMl, plate, wells: plate, cellsPerWell, volumePerWellMl: 0.1, excessPercent });
    expect(result.suspensionMl + result.mediumMl).toBeCloseTo(result.totalMl, 12);
    expect(result.suspensionPerWellMl * livePerMl).toBeCloseTo(cellsPerWell, 11);
  }));
});

it('tops up a Master Mix to the requested reaction volume without altering any reagent amount', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 100 }), fc.nat(20), fc.constantFrom(5, 10, 15), (reactions, input, excessPercent) => {
    const result = masterMix({ components: [{ perReaction: input }], reactions, excessPercent, reactionVolumeUl: 25 });
    expect(result.rows[0]!.perReaction).toBe(input);
    expect(result.rows.at(-1)).toMatchObject({ perReaction: 25 - input, isDiluent: true });
    expect(result.totalVolume).toBeCloseTo(25 * reactions * (1 + excessPercent / 100), 10);
  }));
  expect(() => masterMix({ components: [{ perReaction: 26 }], reactions: 1, reactionVolumeUl: 25 })).toThrow();
});
