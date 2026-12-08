# Engineering & UX Design Notes

## 1. Scientific Judgment Calls

- Where notation admits more than one reading, document the supported interpretation. Use a middle dot for hydrates when an ASCII period could also be a decimal point.
- Record each scientific constant's source, conditions, and applicability in [Scientific Models](MODELS.md). Record asset provenance in [NOTICE](../NOTICE.md) and `src/ui/assets/manifest.json`.

## 2. Anti-Misread Instrument UX
- **Tabular Geist vs. JetBrains Mono**: Pure monospace decimal points are visually thin (`14.61` misreads as `14 61` at bench speed). Numeric readouts use Tabular Geist (`font-variant-numeric: tabular-nums`); JetBrains Mono is reserved for formulas, SMILES, raw paste tables, and instrument badges.
- **Unbounded physical quantities use `fmtSci`**: Mass, moles, and concentration have no lower bound (`5.844e-8 g` truncated to `0` misleads a chemist into skipping a reagent). Values outside `[1e-3, 1e5]` switch automatically to Unicode-superscript scientific notation.
- **Readout motion**: Keep intermediate animation frames distinguishable from a real result. A partial reading can look like a usable mass.
- **Evidence-based color**: Categorical plots use theme-adapted Okabe-Ito (`≥4.5:1`); continuous maps use viridis; rainbow ramps are banned. Missing measurements (e.g., 22 elements lacking density) render unfilled rather than pinned to zero.
- **Charts**: Use a plot when the shape supports a decision, such as spotting residual bias or locating a precipitation boundary.

## 3. Illustration & Mobile Ergonomics
- Use ISO 128-2 drafting conventions for apparatus and UNECE GHS symbols for regulated labels. Keep numeric readouts visible while users enter values on phones.

## 4. Local-First Integrity
- Preserve recoverability across offline storage failures and migrations. Verify readback before promoting a new storage format and retain the legacy records as a rollback source. Require an explicit override before importing a bundle that failed integrity verification.
