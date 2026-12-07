# Roadmap

## Current Baseline (`v3.0`)
- **Pure TypeScript Scientific Core (`src/core/`)**: 16 `strict: true` modules with Branded physical types, flat-`Float64Array` Cholesky/LM/Newton-Brent solvers, Homotopy warm-start titration & Davies-coupled equilibrium speciation, recursive-descent formula grammar (`()[]{}` / fractional subscripts / ionic charges / BigInt redox RREF), HRMS monoisotopic & fine isotope distribution, 5PL + ROUT outlier-resistant calibration, JCGM 101 correlated Monte Carlo uncertainty, true Kahn topological DAG workflows, and Batch Concentration Equalizer (96/384-well + Opentrons/Hamilton CSV).
- **Local-First Runtime & Tri-Platform (`src/runtime/`, `src/export/`)**: IndexedDB append-only hash chain + non-extractable ECDSA P-256 audit ledger with frozen-rollback migration, 7-channel Latest-Wins Transferable Web Worker, streaming `deflate-raw` XLSX & hardened CSV/ALCOA+ v2 bundle exports, Web PWA (safe `SKIP_WAITING` SW), Tauri v2 (strict CSP + single-instance), and Capacitor Android native ESM.
- **Swiss Instrument UI (`src/ui/`)**: Layered CSS `@layer` system across 11+ WCAG AA themes, `@base-ui/react` accessible overlays, `@tanstack/react-virtual` history list, single unified `<SciPlot>` engine with Nature/ACS mm SVG export, ISO 128-2 Bioicons/geometric apparatus suite, official UN GHS01–GHS09 thermal bottle labels, and parametric Bohr atom diagrams.

## Next Milestones
1. **Desktop & Mobile CI Smoke**: Automated Playwright / Tauri WebDriver visual regression against 390px mobile and 1440px desktop viewports.
2. **Offline Protocol Sync (Optional)**: End-to-end encrypted peer/team export of signed ALCOA+ ledger segments without introducing mandatory cloud accounts.
3. **Blinded `/no-prose` Context Ablation**: Periodic A/B/C × 3 empirical validation of `AGENTS.md` + `docs/` whenever architecture changes materially.

## Explicit Out of Scope
- Server-hosted accounts or telemetry (Lab Calc remains strictly local-first and offline-capable).
- GPL / AGPL / CC-BY-SA dependencies or heavy WASM cheminformatics bundles (RDKit/OpenChemLib) that degrade mobile cold start.
