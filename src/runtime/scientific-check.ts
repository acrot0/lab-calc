import { dilution, hendersonHasselbalch } from '../core/aqueous';
import { findEquivalencePoint } from '../core/equilibrium';
import { molarMass } from '../core/formula';
import { centrifuge } from '../core/molbio';
import { scaleBenchRecipe } from '../core/recipes';
import { convert } from '../core/units';
import { sumUncertainty } from '../core/uncertainty';
import { canonicalizeJcs, sha256Hex } from './ledger';

type ReferenceCase = readonly [name: string, expected: number, tolerance: number, run: () => number | undefined];
const references: readonly ReferenceCase[] = [
  ['H2O molar mass (g/mol)', 18.015, .002, () => molarMass('H2O')],
  ['1 M → 0.1 M, 250 mL: stock (mL)', 25, 1e-10, () => dilution({ stockConc: 1, targetConc: .1, targetVolumeMl: 250 }).stockVolumeMl],
  ['Acetate: pKa 4.76 and equal concentrations', 4.76, 1e-12, () => hendersonHasselbalch({ pKa: 4.76, acidConc: .05, baseConc: .05 })],
  ['25 °C → °F → °C', 25, 1e-10, () => convert(convert(25, '°C', '°F'), '°F', '°C')],
  ['Centrifuge 10,000 RPM at 8.4 cm (×g)', 9391.2, 1e-8, () => centrifuge(10_000, 8.4).rcf],
  ['2 g/L at 2.5 L (g)', 5, 1e-10, () => scaleBenchRecipe({ name: 'Reference', components: [{ name: 'NaCl', basis: 'mass', value: 2 }] }, 2500).components[0]?.amount],
  ['Independent standard uncertainties 3 and 4', 5, 1e-12, () => sumUncertainty([{ value: 10, unc: 3 }, { value: 20, unc: 4 }]).unc],
  ['25 mL 0.1 M HCl at NaOH equivalence (pH)', 7, 1e-6, () => findEquivalencePoint({ strongAcid: true, conc: .1, volumeMl: 25, titrantConc: .1 }).ph],
];

export async function scientificCheck(version: string, startedAt = new Date()) {
  const results = references.map(([name, expected, tolerance, run]) => {
    let actual: number | null = null;
    try { const observed = run(); if (typeof observed === 'number' && Number.isFinite(observed)) actual = observed; }
    catch { /* A failed reference must not prevent the other checks from running. */ }
    return { name, expected, tolerance, actual, pass: actual !== null && Math.abs(actual - expected) <= tolerance };
  });
  const report = { version, startedAt: startedAt.toISOString(), results };
  return { ...report, sha256: await sha256Hex(canonicalizeJcs(report)) };
}
