# Engineering & UX Design Notes

Why Lab Calc v3 makes non-obvious scientific and visual trade-offs. (Machine-checked rules—types, imports, pure-core isolation, ISO 128-2 stroke ladder, theme token purity, SPDX licences, and property invariants—live in `tsconfig.json`, `scripts/arch-guard.mjs`, and `test/props/`, not here.)

## 1. Scientific Judgment Calls
- **Fail-closed formula grammar (`src/core/formula.ts`)**: Reject unknown elements (`Xx2O`), zero/overflow multipliers (`0H2O`), or impossible operations (`diluteUp`) rather than returning plausible wrong numbers.
- **Elements beat organic shorthands**: `Pr`, `Ac`, `Ar`, `Ts`, `Am` are intentionally never expanded as organic groups because they are valid element symbols; element boundaries are enforced before shorthand expansion (`SnBu4 → Sn(C4H9)4`).
- **Explicit periodic categories (`src/core/elements.ts`)**: Metal/nonmetal boundaries cross p-block groups diagonally (13/118 errors if inferred from group/period), so categories come from an explicit membership table.
- **Explicit unit disambiguation (`src/core/units.ts`)**: `A` (ampere/angstrom), `C` (coulomb/celsius), `N` (newton/normality), and `ppm` are arbitrated explicitly in `EXPR_PREFERRED` and contextual `within`.

## 2. Anti-Misread Instrument UX
- **Tabular Geist vs. JetBrains Mono**: Pure monospace decimal points are visually thin (`14.61` misreads as `14 61` at bench speed). Numeric readouts use Tabular Geist (`font-variant-numeric: tabular-nums`); JetBrains Mono is reserved for formulas, SMILES, raw paste tables, and instrument badges.
- **Unbounded physical quantities use `fmtSci`**: Mass, moles, and concentration have no lower bound (`5.844e-8 g` truncated to `0` misleads a chemist into skipping a reagent). Values outside `[1e-3, 1e5]` switch automatically to Unicode-superscript scientific notation.
- **Mask-reveal motion (`<RevealValue>`)**: Never count up from 0 or scramble digits—intermediate frames would display fake valid masses. Only digits mask with `·` while sign, decimal point, exponent, and unit remain visible from frame 0.
- **Evidence-based color**: Categorical plots use theme-adapted Okabe-Ito (`≥4.5:1`); continuous maps use viridis; rainbow ramps are banned. Missing measurements (e.g., 22 elements lacking density) render unfilled rather than pinned to zero.
- **Charts earn their slot**: Only render plots that reveal structure a single number cannot (curvature across `Km`, residual bias, precipitation boundaries, distribution skewness). All plots route through `<SciPlot>` with Nature/ACS millimeter SVG export.

## 3. Illustration & Mobile Ergonomics
- **ISO 128-2 drafting grammar**: Apparatus illustrations (`src/ui/assets/apparatus.tsx`, `Illustrations.jsx`) use orthogonal engineering geometry on a 4:2:1 stroke ladder (`2.4 / 1.2 / 0.6`, focus `3.6`) with CSS theme variables—never sketch doodles or hardcoded fills. UN GHS pictograms (`src/ui/assets/ghs.tsx`) follow UNECE regulatory diamond specs with thermal monochrome print mode.
- **Phone ergonomics (`<640px`)**: Bottom nav holds 3–5 user-ordered destinations shared with the desktop rail; touch targets stay `≥44px`; coarse-pointer calculator drawer uses its own keypad so the OS soft keyboard never covers live readouts.

## 4. Local-First Integrity
- **Append-only ledger (`src/runtime/ledger.ts`)**: IndexedDB hash chain + non-extractable ECDSA P-256 key (`extractable: false`), degrading transparently to SHA-256 hash-only on insecure HTTP LAN origins. Legacy `localStorage` keys remain frozen on migration for instant rollback (`?storage=legacy`).
- **Bilingual derived summaries**: History stores structured `kind/inputs/outputs/at/meta`; display text derives at render time so switching Chinese/English retroactively updates the entire ledger.
