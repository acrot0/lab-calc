# Changelog

## 5.0.0 · 2026-12-14

- Added ChemPad and offline command compilation, dimensional field conversion and a two-pane workspace.
- Added plate painting and matrix design, a workflow canvas, spectrum inspection and interactive plots.
- Added red display, glove controls, comparison snapshots, weighing feedback and optional bench voice controls.
- Added chemical compatibility screening and automated spectrum, module-size and core isolation checks.
- [使用说明与边界](docs/releases/v5.0.0.md)


All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [4.2.1] - 2026-12-10

- Give the 500-run fast-check property suites for Plate Studio, Serial Protocol, and LabPack an explicit 30 s timeout so CI runners never time out at Vitest's 5 s default.
- Complete the full tri-platform release (Web PWA, Windows NSIS installer + updater manifest, signed Android APK) covering all v4.1 aesthetic/motion/plate and v4.2 hardware-bridge/LabPack upgrades.
- See the [Chinese release notes](docs/releases/v4.2.1.md).

## [4.2.0] - 2026-12-10

- Capture stable serial readings in the matching mass or pH field and record the raw frame with its timestamp. Try both flows with the built-in instrument simulator.
- Identify inventory by scanning a supported barcode or typing a bottle ID, lot, or name.
- Exchange SHA-256 sealed recipe, workflow, and plate collections. Preview conflicts and commit the reviewed changes together.
- Add five optional starter packs for qPCR standards, Western Blot, ELISA, HPLC, and CCK-8 optical controls.
- See the [Chinese release notes](docs/releases/v4.2.0.md).

## [4.1.0] - 2026-12-10

- Refine the dark and light surfaces, center desktop search, and give the Dashboard a flat metrics strip and equal-height panels.
- Animate tab direction, panels, calculator feedback, and overlays with reduced-motion support.
- Plan 96- and 384-well dilution layouts with controls and pipette settings. Export a transfer map or an OT-2 API v2.15 protocol, and follow the keyboard-operated guide at the bench.
- Cancel superseded CI runs on the same ref.
- See the [Chinese release notes](docs/releases/v4.1.0.md).

## [4.0.0] - 2026-12-10

- Recalculate stock preparations from balance readings, accounting for purity and hydrates. Compare planned and measured values in the ledger and A4 preparation record.
- Connect workflow steps through unit-aware ports. Reject incompatible quantities and loops, and recalculate affected steps when an upstream measurement changes.
- Export editable, layered SVGs and 300 or 600 DPI PNGs in four layouts, including a Chinese journal preset. The renderer loads on demand.
- See the [Chinese release notes](docs/releases/v4.0.0.md).

## [3.3.0] - 2026-12-10

- Align the installed Tauri JavaScript and Rust versions and check their lockfiles before a release. Cache npm downloads in CI and run macOS on Node 24.
- Use Enter to advance through calculator fields and Ctrl/Cmd+Enter to save. Confirm IME candidates in Quick Jump without navigating away.
- Dismiss bench tools, settings and mobile panels with system Back, restore keyboard focus, and remember the desktop rail state.
- Keep the layout steady while writing records. Give the main reading, derived values and scientific references distinct space, and put bench counts and search at the top of the Dashboard.
- See the [Chinese release notes](docs/releases/v3.3.0.md).

## [3.2.0] - 2026-12-09

- Build and scale multi-ingredient recipes, reuse measured stocks, and save, share or print the result from the offline recipe library.
- Convert RPM and RCF in both directions, convert normality and molarity, and highlight 1:3 and 1:5 in the existing ratio calculator.
- Explain the models behind selected readings and generate a local, checksummed report from eight scientific reference calculations.
- Put recently used tools and favorite recipes on the Dashboard while keeping active timers, history and reagent expiry in view.

## [3.1.0] - 2026-12-09

### Added

- Carry measured reagent properties into calculators and save stock movements in the same audit event as the calculation. Bottle labels include QR codes and export to SVG, PNG or PDF.
- Plan total reaction volumes and overage, keep a pipetting checklist, and calculate culture plate volumes from chamber counts.
- Search records, stock, recipes and tools offline. Share allowlisted recipe inputs through a link or QR code with a local confirmation step.
- Export individual A4 preparation records with Chinese rendering, an audit digest, recorded uncertainties, and user-selected GHS pictograms.
- Offer first-run tool presets for four disciplines and optional example inventory.
- Restore desktop window state, use scoped native file dialogs and an opt-in global shortcut, and feel feedback on Android. Record and stock operations offer a five-second Undo.

### Fixed

- Keep mobile navigation in one row, make room for the software keyboard, and display history in a dedicated phone drawer.
- Restored the dedicated 24 px Windows ICO frame and the 32 px first frame expected by Tauri.

### Changed

- Align instrument fields and apply native spring easing to navigation indicators, controls and dialogs, with reduced-motion support.

## [3.0.0] - 2026-12-09

### Changed

- Replaced Electron with Tauri v2 for desktop. The Web PWA and Capacitor Android app use the same calculator frontend.
- Moved scientific calculations to a strict TypeScript core. Titration, equilibrium curves and workbook generation can run in a browser Worker, with an in-process fallback.
- Moved history, experiment groups, inventory, timers and workflows to one IndexedDB ledger with cross-window updates and sealed offline `.labcalc` backups. Existing localStorage records and JSON backups remain readable.
- Standardized the layout across 25 tools, with keyboard precision steppers, mobile readouts, shared plot probing and annotated SVG export. Quick Jump previews formula and solution calculations and opens the matching prefilled tool.
- Consolidated seven preference contexts and removed the legacy CSS layer. Strict architecture checks enforce the storage and UI boundaries. Property tests cover all 17 scientific core modules.
- Replaced all 25 scientific navigation glyphs with purpose-built, two-layer instrument SVGs. The PWA, Tauri and Android launchers share the layered flask geometry with the in-app mark.

### Fixed

- Decimal subscripts and fractional hydrate coefficients are parsed separately. Formula displays use the middle dot for hydrates while accepting legacy keyboard dots.
- In equilibrium models, a component used as both the center and the ligand now contributes both stoichiometric terms.
- Applying a replay, worked example or Quick Jump result while its tab is already open refreshes the form with the supplied values.

## [2.0.1] - 2026-12-05

### Fixed
- **Calculator-to-field live recomputation**: fixed `writeElementValue` in `src/ui/field-bridge.mjs` to start its descriptor walk on `Object.getPrototypeOf(el)` and reset React's `_valueTracker` before dispatching `input`, preventing React from swallowing synthetic `onChange` events when values were filled from the calculator drawer (previously the box visibly showed the new number while the tab result stayed at its default). Added a React 19 end-to-end regression test in `test/field-bridge-textfield.test.mjs`.
- **Automatic GitHub Release publishing**: added a post-verification `Publish the verified release` step (`--draft=false --latest`) to `.github/workflows/release.yml` so verified releases go live automatically instead of remaining hidden as Drafts.

### Changed
- **Tauri v2 ESM split & native slimming**: added dedicated `--mode tauri` (`__NO_SW__: true` with native ES-module code splitting, cutting Tauri boot JS from 2,038 KB to 383 KB), added `[profile.release]` size optimization (`opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`) to `src-tauri/Cargo.toml`, enabled NSIS `lzma` compression, and trimmed 8 unused non-Latin/Greek font subsets (`-60%` font weight).

## [2.0.0] - 2026-12-05

### Added

- **Reactive Protocol Chain DAG & Capability Registry (`src/calc/workflow.mjs`, `src/ui/tabs/WorkflowTab.jsx`, `src/ui/procedure.mjs`).** Added `evaluateWorkflow`, `scaleWorkflowSteps`, `WORKFLOW_PRESETS`, and `CAPABILITY_REGISTRY` orchestrating multi-step wet-lab preparations (`weigh`, `dilute`, `buffer`, `series`, `plate`, `gel`, `gibson`) with topological upstream-to-downstream parameter piping, cycle/forward-reference guards, extensive-only batch scaling invariants, and merged `BenchMode` execution checklists.
- **Bidirectional Calculator-to-Field/Result Bridge (`src/ui/field-bridge.mjs`, `src/ui/components/CalculatorDrawer.jsx`).** Added live field registry (`registerField`, `listFields`, `fillFieldById`) and live result snapshot channel (`publishResults`, `getLatestResults`) so users can pull active tab outputs straight into calculator expressions and write computed values back to any mounted numeric input.
- **ALCOA+ Offline Tamper-Evident Audit Seal (`src/ui/audit-seal.mjs`, `src/ui/export.mjs`, `src/ui/components/Report.jsx`).** Added RFC 8785 JSON Canonicalization Scheme (`canonicalizeJcs`) and FIPS 180-4 SHA-256 (`sha256Hex` using Web Crypto with pure-JS offline fallback) to seal exported JSON bundles (`sealBundle` / `verifyBundle`) and printable GLP audit reports (`sealReportSnapshot`) with 12-char verification short codes.
- **4PL Delta-Method 95% confidence bands & asymmetric EC50 CI (`src/calc/reagent.mjs`, `src/ui/tabs/SpectroTab.jsx`).** Extended `fitFourPL` using Bates & Watts (1988) weighted Jacobian covariance to compute pointwise `yLo`/`yHi` 95% confidence bands across the 80-point semi-log curve and back-transformed asymmetric 95% confidence intervals for `EC50` / `IC50` (`ci95.ec50`).
- **Enzyme inhibition global kinetics (Ki), AICc selection & Cheng–Prusoff (`src/calc/kinetics.mjs`, `src/ui/tabs/KineticsTab.jsx`).** Added `evalInhibitionRate`, `fitEnzymeInhibition`, and `chengPrusoff` implementing Copeland's competitive (Eq. 3.1), noncompetitive (Eq. 3.4), uncompetitive (Eq. 3.6), and mixed (Eq. 3.2) models via log-parameterized multi-start Levenberg–Marquardt global fitting, small-sample `AICc` + Akaike weights ranking, natural-space 95% CIs, Lineweaver–Burk diagnostics, and Cer et al. (2009) generalized IC50-to-Ki conversion.

### Changed

- **Async locale & modal code-splitting + modular `BioTab` architecture (`src/ui/LocaleContext.jsx`, `src/ui/App.jsx`, `src/ui/tabs/bio/*`).** Lazy-loaded `en.mjs`, all 25 tab modules, and heavy modal components (`NoticeModal`, `NavEditor`, `CalculatorDrawer`, `QuickJump`) while extracting `BioPrimerSection`, `BioProteinSection`, `BioQpcrSection`, and `BioGibsonSection` for cleaner bundle boundaries.

## [1.9.0] - 2026-12-05

### Added

- **ELISA / Dose-Response 4PL nonlinear regression & EC50/IC50 interpolation (`src/calc/reagent.mjs`, `SpectroTab`).** Added `fitFourPL` and `interpolateFourPL` using a multi-start analytical-Jacobian Levenberg–Marquardt solver (`none`, `1/y`, `1/y2` weighting with non-positive `y` guards), parameter covariance standard errors, FDA/EMA ±15% `%RE` back-calculation checks, asymptote/range interpolation guards, and an interactive semi-log SVG curve exported via `DiagramToolbar`.
- **Gibson Assembly / NEBuilder HiFi multi-fragment planner & circular plasmid map (`src/calc/bio.mjs`, `BioTab`).** Added `gibsonAssembly` implementing `650 Da/bp` dsDNA stoichiometry, NEB E2621 (`0.03–0.2` / `0.2–0.5 pmol`) and NEB E5510 (`0.02–0.5` / `0.2–1.0 pmol`) kit guidelines with `50 °C` timing (`15 min` vs `60 min`), automatic `2×` / `5×` (`<200 bp`) / `1:1` molar excess defaults, volume overflow & `<0.5 µL` trace warnings, ISO 8655-2 pipette pairing, and a circular plasmid SVG assembly diagram.
- **Laemmli discontinuous SDS-PAGE gel casting & Bench Mode checklist (`src/calc/lab.mjs`, `LabTab`).** Added `sdsPageGel` and `SDS_PAGE_RANGES` for resolving (`0.375 M` Tris-HCl pH 8.8, `0.04% v/v` TEMED) and stacking (`0.125 M` Tris-HCl pH 6.8, `0.1% v/v` TEMED) formulations across `30%`/`40%` stocks and 1–20 gels, a logarithmic kDa separation-ruler SVG, and fullscreen Wake Lock `BenchMode` step-by-step guidance for both SDS-PAGE gel casting and PCR Master Mix prep.
- **Expanded `QuickJump` sub-mode search aliases (`src/ui/quick-jump.mjs`, `App.jsx`).** Indexed bilingual search aliases across newly added and existing modern sub-modes (`4PL`, `ELISA`, `IC50`, `EC50`, `Gibson`, `NEBuilder`, `SDS-PAGE`, `qPCR`, `HPLC`, `96-well`) for direct command-palette navigation.

## [1.8.0] - 2026-12-05

### Added

- **Protein physicochemical parameters, Pace 1995 A280 & Kyte–Doolittle hydropathy plot (`src/calc/bio.mjs`, `BioTab`).** Added `proteinParams` parsing FASTA or 1-letter amino acid sequences to compute ExPASy ProtParam average anhydrous residue mass (`MW` in Da/kDa), Bjellqvist et al. (1993/1994) theoretical `pI` and net charge at pH 7.4, Pace et al. (1995) oxidized/reduced 280 nm molar extinction coefficients and `Abs 0.1%`, optional Beer–Lambert A280 quantification (`mg/mL` and `µM`), and Kyte & Doolittle (1982) GRAVY score plus a centered sliding-window hydropathy SVG plot exported via `DiagramToolbar`.
- **qPCR amplification efficiency (MIQE) & Pfaffl / Livak relative quantification (`src/calc/bio.mjs`, `BioTab`).** Added `qpcrEfficiency` (converting standard-curve slope to amplification factor `E` and `%` efficiency with MIQE 90%–110% validation) and `qpcrRelative` supporting replicate Ct summaries, side-by-side Livak `2^-ΔΔCt` and efficiency-corrected Pfaffl (2001) fold changes (`log2FoldChange`), and a multi-sample relative expression SVG chart.
- **96-well in-plate serial dilution designer & CSV export (`src/calc/buffer.mjs`, `SeriesTab`).** Added `plateDilutionMap` and `plateMapToCsv` planning across/down 8×12 (`A1–H12`) layouts with conserved well volumes (`V_transfer = V_well / (f - 1)`), replicate and blank columns/rows, overage-scaled stock/diluent budgets, ISO 8655-2 pipette pairing, an interactive 96-well heatmap preview, and UTF-8 CSV layout export.
- **Hydrate ↔ anhydrous salt mass converter (`src/calc/solution.mjs`, `WeighTab`).** Added `hydrateConvert` converting between anhydrous and hydrated salt masses by molar-mass ratio (`m_hyd = m_anh · M_hyd / M_anh`) from either `anhydrousFormula + waters` or parsed hydrate formulas (e.g., `CuSO4·5H2O`), reporting water mass and `%` water with one-click fill back into the weighing form.

## [1.7.0] — 2026-12-05

### Added

- **USP <621> / Ph. Eur. 2.2.46 HPLC method transfer (`src/calc/instrumental.mjs`, `AnalyticalTab`).** Added `hplcMethodTransfer` covering `L/dp` compliance (−25% to +50%), scaled flow rate (`F2`) with isocratic ±50% bounds, injection volume scaling, gradient time scaling, dwell volume hold compensation, Kozeny–Carman backpressure ratio (`>3×` warning), solvent/time savings, and an inline original-vs-scaled gradient SVG exported via `DiagramToolbar`.
- **Primer nearest-neighbor Tm & PCR annealing (`src/calc/bio.mjs`, `BioTab`).** Added `reverseComplement`, `oligoTm`, and `primerPairTm` implementing SantaLucia (1998) unified nearest-neighbor thermodynamic parameters, Owczarzy et al. (2004) Eq. (22) monovalent Na⁺ salt correction, Wallace rule, molecular weight, `ε260`, 3' GC clamp / self-complementarity checks, and Taq (`min Tm − 3 °C`) / high-fidelity (`min Tm + 1 °C`) annealing guidelines with `ΔTm > 5 °C` alerts.
- **Organic synthesis stoichiometry & equivalents table (`src/calc/reaction.mjs`, `ReactionTab`).** Added `stoichiometryTable` supporting one-click scale multipliers, solid/liquid/solution reagents with purity/density/molarity conversions, micropipette transfer planning (`≤ 5000 µL`), theoretical & isolated `%` yield, and atom economy (excluding catalytic `< 0.5 eq` entries).
- **Custom pipette rack & expanded live calculation (`src/calc/pipette.mjs`, `SettingsMenu`, `BioTab`, `ConvertTab`, `LabTab`).** Added `P100` (10–100 µL, 0.1 µL step) and `P5000` (500–5000 µL, 5 µL step) to `PIPETTES`, persisted user-configurable active racks (`loadActivePipettes` / `saveActivePipettes` in `SettingsMenu`), and wired `useLiveCalc` into `BioTab`, `ConvertTab`, and `LabTab`.
- **GLP reagent lot traceability in printed audit reports (`src/ui/components/Report.jsx`).** Rendered bound `reagentName`, `reagentLot`, `reagentLocation`, and `reagentPurity` metadata inside printable audit report entries.
- **Printable 70 × 38 mm thermal bottle labels (`src/ui/components/BottleLabelModal.jsx`, `WeighTab`, `DiluteTab`, `BufferTab`).** Added a thermal bottle label modal rendering an inline standalone SVG (`viewBox="0 0 280 152"`, `70 × 38 mm` `@page` print layout) with concentration, notes, preparation/expiry presets, storage condition, lot, location, and operator initials.

## [1.6.0] — 2026-12-05

### Added

- **Pipette-aware rounding & auto multi-stage serial dilution (`src/calc/pipette.mjs`).** Added ISO 8655-2:2022 / Gilson PIPETMAN specifications (`P2`, `P10`, `P20`, `P200`, `P1000`), optimal pipette selection, dial-step rounding error and combined uncertainty calculation, and automatic 2–3 stage serial dilution splitting (`planAutoSerialDilution`) wired into `DiluteTab` and `SeriesTab`.
- **Reagent shelf closed loop (`src/ui/inventory.mjs`, `InventoryTab`, `WeighTab`, `DiluteTab`).** Extended inventory items with backward-compatible optional `formula`, `purity` (%), `density` (g/mL), and `stockConc` (mol/L) fields; added a shelf picker in `WeighTab` and `DiluteTab` with purity-corrected mass, pre-weighing expiry alerts, and automatic lot/location binding into record metadata.
- **Wake Lock Bench Mode (`src/ui/wake-lock.mjs`, `BenchMode.jsx`, `ProcedureFlow.jsx`).** Added a fullscreen, glove-friendly, high-contrast step-by-step checklist overlay with Screen Wake Lock API support (graceful fallback + visibility re-acquire) and an inline countdown/stopwatch timer.
- **Standard buffer & media recipe library (`src/calc/recipes.mjs`, `BufferTab`).** Bundled 10 Cold Spring Harbor / Sambrook & Russell standard protocols (`1×/10× PBS`, `50× TAE`, `5× TBE`, `LB Miller`, `LB Agar`, `1× RIPA`, `1 M Tris-HCl`, `10× SDS-PAGE`, `1× TE`) with dynamic volume scaling and local custom recipe persistence.
- **High-demand bio, pharmacology, and analytical engines.** Added DNA ligation molar ratio (`1:1`–`5:1`) and Neubauer hemocytometer + Trypan Blue viability in `src/calc/bio.mjs` & `BioTab`; In Vivo co-solvent animal dosing formulation with strict Order of Addition in `src/calc/lab.mjs` & `LabTab`; and weighted linear regression (`OLS`, `1/x`, `1/x²`) with per-standard `%RE` back-calculation in `src/calc/reagent.mjs` & `SpectroTab`.
- **Expanded live calculation.** Wired `useLiveCalc` into `PercentTab`, `PhTab`, `ReagentTab`, `ColligativeTab`, and `ElectroTab`.

## [1.5.1] — 2026-12-04

### Fixed

- Added missing `tour.kinetics` copy in both `zh` and `en` locales so the empty-state feature tour describes the enzyme kinetics module instead of showing a raw key.
- Prevented native/duplicate dropdown chevrons on `<select>` controls (`-webkit-appearance`/`-moz-appearance`/`::picker-icon`) and preserved the custom chevron on `:focus` by switching `background` shorthand to `background-color`.

## [1.5.0] — 2026-12-03

### Added

- **5-group navigation & 2×2 bench cockpit.** Organized the 24 tabs into 5 domain groups (`src/ui/nav-groups.mjs`: Prep, Equilibria & Analysis, Physical & Elements, Bio & Kinetics, Bench Tools) with thin custom scrollbars and breadcrumb headers; redesigned `DashboardTab` into a 2×2 cockpit and auto-collapsed the redundant side `HistoryPanel` when viewing Overview.
- **Universal journal SVG export (`DiagramToolbar`).** Integrated Nature (89/183 mm), ACS (84/178 mm), RSC (83 mm), and Cell (85 mm) vector SVG export presets plus a white-paper (`paperLight`) contrast toggle across `Diagram`, `CurveTab`, `KineticsPlot`, `NernstPlot`, `PhaseDiagram`, `SpeciationPlot`, and `YieldPlot`.
- **Interactive chart crosshairs.** Added zero-jank pointer crosshair overlays (`drawCrosshairOverlay`) and live coordinate readouts across scientific plots.
- **`⌘K` instant bench evaluator & debounced live calculation.** Extended `QuickJump` (`Ctrl+K / Cmd+K`, `Ctrl+P`) with `instantEval` for inline molar mass (`MW NaCl`), preparation (`NaCl 0.15M 500mL`), and unit conversions (`250 uL to mL`); added `useLiveCalc` debounced live calculation (with optional auto-save toggle) in `WeighTab`, `DiluteTab`, and `BufferTab`.
- **Periodic table physical-state temperature slider.** Added a `0–6000 K` temperature slider and presets (`77 K`, `298 K`, `373 K`, `1500 K`, `3500 K`) in `ElementsTab` using PubChem melting/boiling data.
- **Visual & motion polish.** Introduced `Lab Paper` (`light`) as the default light palette while retaining `Classic Blue` (`classic`) across 11 built-in palettes; added circular `ViewTransition` theme switching, living `BrandMark` daily record strata (1–5 layers + meniscus ripple), `--ease-spring-spatial` easing, and a stacked variance-contribution bar in `UncertaintyPanel`.
- **Documentation & worked derivations.** Added `docs/MODELS.md` and `docs/DESIGN-NOTES.md`, rewrote `README.md` and `README.en.md`, and added `worked` derivation steps to `KineticsTab`.

### Fixed

- Assigned a dedicated icon to `kinetics` in `src/ui/icons.jsx` so all 24 tabs keep unique navigation icons.
- Updated `--font-num` in `src/ui/styles.css` to `Geist Variable` with tabular numerals for crisp decimal-point legibility.
- Fixed titration curve horizontal axis label collision in `CurveTab` and removed outdated equivalence-point approximation wording in `src/ui/locales/zh.mjs`.
- Updated `test/save-file.test.mjs` to track `DiagramToolbar.jsx` after `Diagram.jsx` delegated SVG file saving to it.

## [1.4.0] — 2026-10-24

The calculator grew a bench around it: a home overview, a reagent shelf,
timers, record notes and tags — and the backup now carries all of it.

### Added

- **总览（Overview）home tab.** The app used to open on one weighing form with
  twenty-two other destinations hidden in a rail. It now opens on what a
  returning user is asking: recent calculations (click to replay), reagent
  expiry alerts (expired and expiring, sorted first), and running timers —
  three blocks, each linking to the tab where the thing can be acted on.
- **试剂柜（Reagent shelf）.** Container-level records: name, lot, location,
  opened-on, expiry, note. Expiry status is derived at read time rather than
  stored, so a bottle crosses its own line on screen. Problems sort first
  with a coloured edge and a badge (colour-blind dual channel).
- **计时器（Bench timers）.** Named countdowns, several in parallel, derived
  from wall-clock end times so a sleeping tab or a reload cannot make them
  lie. When one ends the board keeps counting up in red, plays a chime
  synthesised with the Web Audio API (no audio file), and flags the browser
  tab title.
- **Record notes and `#tags`.** Every record carries a free-text note — the
  bench sentence the structured fields cannot hold ("cloudy, filtered before
  making up"). Tags inside notes become filter chips (multiple tags AND);
  the quick-jump palette accepts `#tag` queries and still finds tags as text
  without the `#`.
- **快速搜索（Quick jump, Ctrl+P）.** One box that searches all tabs (Chinese
  and English aliases) and the history (summary, metadata, note, inputs);
  Enter on a history row replays that calculation.
- **Zero-state feature tour.** With no records, the history panel lists all
  tabs with a one-line promise each in the words a person would search for.
- **The JSON backup carries everything.** Inventory and timers are written
  alongside history (sections omitted when empty, format version unchanged),
  merged back by id on import, and counted in the backup preview so the
  confirmation says what the file really holds.

### Fixed

- Two-step confirm on delete and clear-all: the first press arms the control
  (red "sure?", 3-second disarm), the second commits. The undo bar stays as
  the second layer.
- `bundlePreview` ignored its `now` argument, so the previewed filename could
  differ from the downloaded one by a day.
- `daysLeft` assumed a `Date` and crashed the dashboard when handed epoch
  milliseconds — found in a real browser, not in jsdom.
- An import with shelf data threw `ReferenceError` because a callback prop was
  passed but never destructured; history still saved, so the failure was
  partial and silent.
- A record with no summary translation rendered the raw locale key
  (`kinds.weigh`) on the dashboard; it now falls back to the kind name.

## [1.3.0] — 2026-09-29

Every export was broken on Android, and three ways the history could be lost
without saying so.

### Fixed

- **No export worked on Android.** All five export paths built a `Blob`, made
  an object URL and clicked an `<a download>`. On the web that downloads; in an
  Android WebView the `download` attribute is not implemented and Capacitor 7
  sets no `DownloadListener`, so the click resolved and nothing happened —
  no file, no error. Measured in the installed plugin rather than inferred: a
  repository-wide search for `DownloadListener` in `@capacitor/android@7.6.9`
  returns nothing. Export is the only way a record leaves the device, so this
  left a history that could be neither backed up nor moved, on the platform
  most users are on. Fixed by routing every export through one module
  (`save-file.mjs`) that uses `@capacitor/filesystem` + `@capacitor/share` on a
  native shell and the browser download everywhere else.
- **A rejected storage write was silent.** `saveHistory` returns `false` when
  the store refuses — a full quota, Safari private mode — and nothing checked
  it. React state still held the record, so the list looked right until the
  next load, when it was empty with no explanation. Now a standing banner
  names the condition and offers the one way out.
- **`addEntry` dropped tombstones once 500 live records existed.** It sliced
  the whole array against `MAX_ENTRIES`, so the deleted records went with the
  excess. The trash emptied, restore had nothing to restore, and the backup
  export carried none of what it exists to carry. Nothing errored.
- **Tombstones had no bound.** Kept without limit on the argument that they are
  small; measured at 381 bytes each, ten "clear all" actions reached 2 MB
  against a ~5 MB quota. Now capped at `MAX_TOMBSTONES` (300, most recent
  first), counted independently of the live cap.

### Added

- **A confirmation for the JSON backup.** Counts and a file size rather than
  rows — it is the whole archive and its shape is not tabular, so a three-row
  preview would read as "this file is small". The size is measured from the
  bytes the writer actually produces, not estimated.
- **A sixth first-run notice: where the records live.** Every other point is
  about the arithmetic; none said the history is in `localStorage` and the
  browser may clear it. Carries through to the export, which is the file that
  travels without the app.
- **`navigator.storage.persist()`** is requested once, after the first
  successful write. No interface: the result is not actionable, and the call
  does **not** exempt an origin from Safari's ITP — WebKit rejected the change
  that would have. The iOS remedy is a home-screen install, and the install
  prompt now says so instead of leading with "works offline".

### Changed

- The iOS install prompt now gives the reason that matters: Safari clears web
  data after seven days without a visit, and a home-screen web app is exempt.

## [0.9.2] — 2026-09-27

Uncertainty reaches every tab that measures something with an instrument, and
three defects that made a number misstate its own precision are fixed.

### Added

- **Uncertainty budgets on five more tabs** — spectrophotometry, titration
  curve, molecular biology, percent solutions, concentrated reagents. Seven in
  total. New instrument sources in `src/calc/instruments.mjs`:
  - **Spectrophotometer**, ±0.003 A. Unlike every other term in that module it
    is *absolute in the measured quantity*, so its relative size grows as the
    reading falls — 0.3% at 0.8 AU, 5% at 0.05 AU. That is the arithmetic
    behind the 0.2–0.8 AU working range the tab had been stating without
    showing why. The blank is counted as a second reading, because absorbance
    is a difference.
  - **Cuvette path length**, ±0.05 mm, the industry standard for a 10 mm cell.
    A short-path cell is relatively worse, not better: the same tolerance on
    1 mm is 2.9%, not 0.29%.
  - **Microvolume pedestal** (NanoDrop class), 3% — Thermo's own published
    figure. This one is *relative*, which is the opposite behaviour to the
    photometer's absolute term: a dilute sample is not worse-determined on a
    pedestal. Carrying the Beer's law intuition across gives the wrong answer.
  - **Fixed-path cuvette**, 0.5% reproducibility — the honest reason a GMP lab
    still uses one.
- **A burette budget on the titration tab.** The tolerance table had been in
  `instruments.mjs` since it was written with no tab using it. A burette is read
  twice per titre, so its tolerance is counted twice: ±0.041 mL for a 50 mL
  burette, not ±0.029.
- **Instrument selection where it changes the answer.** The reagent tab can
  deliver with a pipette or a burette, and warns when the chosen instrument
  cannot deliver the volume in one go rather than applying a tolerance that
  does not describe the procedure.

### Fixed

- **Two relative uncertainties for one measurement.** The spectrophotometry tab
  showed 0.327% on the result and 0.436% in its own budget panel. Which terms
  apply depends on the *direction* of the calculation: given c and l and
  returning A, the path is a known input and its tolerance cannot move the
  answer, so the cell contributes nothing. Given A and l and returning
  c = A/(ε·l), the path divides into the result and does.
- **A ten-fold understatement of an absolute uncertainty.** `productUncertainty`
  returns an uncertainty on the quantity it is handed — for V × c, a value of
  2.5 — and the titration tab printed that beside a 25 mL result, giving
  "± 0.005 mL" for a real ± 0.048 mL. The relative figure beside it was correct
  throughout, which is what made it look plausible.
- **A caught exception that rendered as a legitimate answer.** The percent tab's
  budget passed its instrument fields through as strings; the calc layer threw
  `mustBeFinite`, the throw was swallowed by the budget's own `try`, and the
  panel reported "the uncertainty cannot be computed" — the message for an
  unlisted flask size.
- **The shared uncertainty panel read `budget.flask.value` unconditionally** and
  took the spectrophotometry tab down on first render, which has no flask.
- **`elements.discoverySource` was a changelog entry, not a provenance line.**
  It read "…人工校订——PubChem 把铝和钙标成「古代」，是错的" under an element's
  data. The correction story belongs in the module docstring and NOTICE.md,
  where the reader who wants it looks. A test now rejects narration of past
  mistakes in any `*Source` key in either locale.

### Changed

- **The generated icons draw the strata.** The inline `BrandMark` was
  redesigned to encode *record* rather than chemistry some time ago, but the
  raster icons were never regenerated from the same idea — they still drew the
  old flask with a bubble, so the app icon and the in-app mark were two
  different logos. The band ramp is asserted by sampling the rendered RGBA: the
  first version's bands differed by 10–30 units of luminance, which the eye
  reads as one smooth gradient, and the mark is about discrete layers.

## [0.9.1] — 2026-09-27

The version that stops data from disappearing, and stops results from claiming
a precision the instruments do not have.

### Added

- **Uncertainty on every weighed and diluted result.** The result panel now
  carries a ± and a disclosure listing each source's contribution. Tolerances
  come from ISO 1042 / ASTM E288 (flasks) and ISO 648 / ASTM E969 (pipettes) at
  class A, converted to standard uncertainties through a rectangular
  distribution (GUM 4.3.7, Eurachem QUAM:2012 §8.1.4). Balance linearity is
  counted twice, because weighing by difference reads it twice — omitting that
  understates the uncertainty by 41%. Measured: 0.5 mol/L NaCl in a 500 mL
  class A flask is 0.034% combined, dominated by the flask (0.029%) and the
  molar mass (0.017%), with the balance contributing 0.001%.
- **A desktop update channel.** The settings panel can check for updates,
  download, install and relaunch. Packages are signed and verified against a
  public key compiled into the binary; the private key is in GitHub Secrets and
  never in the repository.
- **Release notes as repository files.** `docs/releases/vX.Y.Z.md`, checked and
  attached by the release workflow. They are a different document from this
  changelog: this one is a terse record for a developer, they are an argument to
  a user about whether to install.

### Changed

- **Deleting a record marks it instead of erasing it.** It leaves the list and
  stays in the file, with a "deleted" section to restore from, individually or
  all at once. The JSON backup carries deleted records, so exporting, clearing
  and re-importing no longer loses exactly what the archive exists to keep.
- Relative uncertainty is quoted to three decimals rather than two. Below 0.05%
  two decimals collapsed every budget to "0.03%", so switching a 500 mL flask
  for a 1000 mL one — a 17% improvement — read as no change at all.

### Fixed

- **The print report had no Suspense boundary.** `Report` is loaded lazily and
  rendered into a portal with no boundary above it, so React unmounted the whole
  app to its fallback while the chunk downloaded. On a cold load that is a blank
  window. Invisible in a browser on localhost, where the chunk arrives in
  milliseconds, and invisible to every existing test, none of which mount the
  history panel.
- **"Clear all" erased the tombstones along with the records.** The handler
  called `clearHistory()` with no argument, which fell back to its empty-array
  default. The module's own tests passed the list in and were green; the browser
  was not, and the records were gone.
- **The uncertainty under a result rendered the value instead of the ±**, so the
  mass appeared twice and the uncertainty not at all.
- **The combined budget omitted the balance term**, which is the dominant source
  for a small sample — 0.1 mmol/L in 10 mL reported as well-determined when the
  balance is exactly what makes it not.
- **`.unc-relative strong` used `--accent` as 16px text.** Not WCAG large text,
  so it needs 4.5:1, and the accent measures 3.95:1 in the light theme and
  3.71:1 in Catppuccin Latte. The palette guard only requires 3:1 of the accent
  because it is documented as a component colour.

## [0.9.0] — 2026-09-26

The calculator became the thing the rest of the app is built around, and the
phone got a navigation that fits it.

### Added

- **A scientific calculator, not a four-function one.** Memory (`M+`/`M−`/`MR`/
  `MC`), `ans`, and a history of recent calculations, all session-scoped and
  never written to disk. `ans` carries its unit, so `ans × 2` after a `20 g/L`
  answer is `40 g/L` rather than a bare `40` — a bare number would silently drop
  the one thing the value meant.
- **Unit conversion inside the calculator window**, as a second panel beside the
  keypad. It shares the window's position and its fill button, so a converted
  temperature or mass can be written straight into the field behind it — which
  is the whole reason the window stays open. The converter is one component used
  in both places rather than two that could drift.
- **A phone navigation that fits a thumb.** Five destinations at the bottom —
  weigh, dilute, buffer, pH, elements, in the order a session moves through
  them — and the other eleven behind a "more" sheet. Material 3 and the iOS HIG
  both specify 3–5 destinations in a bottom bar and put the rest behind an
  overflow affordance; at 390px sixteen items would be 24px each, under the
  touch floor, where five gives 78px.
- **Keyboard shortcuts**, listed in the settings panel and read from the same
  table the handler matches against, so one that stops working disappears from
  the list with it. `Ctrl+K` for the calculator, `Ctrl+←`/`→` to move between
  tabs, `Ctrl+J` to jump into the current tab's content, `?` for the list.

### Fixed

- **The icons were not one set.** Measured across the 46 glyphs in use,
  Phosphor's ink boxes run from 144×224 to 240×240 — a 1.5× difference in
  apparent size at the same `size` prop — and one glyph's ink sits 20 units
  right of its grid centre, which reads as a lean. Each glyph now gets a
  `viewBox` computed from its own ink box, sized so the ink fills a common 84%
  of the rendered square and centred on it. Measured after: fill 0.84 for all
  46 with zero spread, worst off-centre 0.03px against 20 units before.
- **A landscape phone could not reach the calculator's digits.** Held sideways
  there is 390px of height and the keypad was ten rows of 44px keys — 440px.
  Measured: five of ten rows visible, `=` 21px below the fold. The keys are
  transposed rather than scrolled — `display: contents` on each row makes its
  keys children of a ten-column grid, so ten rows of five become four rows of
  ten, the same reading order turned — and `=` sits in its own row below the
  scrolling part, always on screen.
- **The readout re-evaluated against its own answer.** `5 g / 250 mL`, `=`,
  `ans × 2`, `=` showed 40, but the entry still read `ans × 2`, so the next
  evaluation used the 40 as its own input and the display moved to 80. `M+`
  then stored 80 where the screen said 40. `=` now freezes the answer against
  the entry that produced it, which is what a physical calculator does.
- **The calculator window could be parked below the screen.** The clamp kept
  only a grab margin of the title bar, so a 669px window on a 900px viewport
  landed at y=334 with its last 104px — including `=` — off the bottom and
  unreachable, because the window does not scroll. A window that fits now fits
  entirely.
- **Fields stretched the width of the card.** At 1920px a chemical-formula box
  holding `NaCl` was 894px across with its label above it, so the eye travelled
  the width of the card to connect the two. Fields are capped at 34ch and a
  card with no results column at 560px.
- `isExpressionFragment` rejected three working keys: it probes a fragment by
  evaluating completions of it, and `atanh(1)` is a *domain* error rather than a
  syntax one, so `atanh(`, `asinh(` and `acosh(` were reported as unreadable.
- **Settings moved off the topbar.** Four preference controls sat at the same
  visual weight as the calculator button; on a 390px phone they took the whole
  second header line before wrapping. They are one popover now, with the
  shortcut list in it.

### Changed

- The desktop navigation rail expands on click rather than on hover. Hover moved
  the target — crossing the rail to click an icon widened it by 152px and
  shifted the icon out from under the pointer — and was unreachable without a
  pointer, so a touch laptop got a column of unlabelled glyphs. The content now
  reflows rather than being covered, which is the right trade once the expansion
  is deliberate.
- The icon set is Phosphor throughout, at three named sizes rather than eight
  arbitrary ones. Every glyph is measured and normalised; `npm run icons:check`
  fails if a drawn icon is unmeasured or a measurement is unused.

## [0.8.0] — 2026-09-26

A phone build, an Android build, and a desktop build that works.

### Fixed

- **The packaged Windows build rendered a blank window.** Since code splitting
  arrived, every released desktop build has been dead: the app opened, showed a
  title and a background colour, and drew nothing. Two causes, stacked, both
  invisible to the unit suite because both only fail under `file://`. The
  packager strips `type="module"`, because `file://` refuses module scripts —
  and what was left still contained `import.meta`, which is a **syntax error**
  outside a module, so the whole script failed to parse. `import.meta` comes
  from Vite's own preload helper and is injected whether or not splitting is on.
  The desktop build is now an IIFE, which has no module semantics and nothing to
  resolve. The packager refuses a bundle containing `import.meta`, a dynamic
  `import(`, or more than one JS file — the failure now lands in the build
  rather than in a user's first launch.
- **The calculator was unusable on a phone.** Measured at 390×844: keys 40px
  against a 44px floor, DEG/RAD 48×28, unit chips 28px, and 25 of 42 keys
  reachable at 360×640. The sheet was also anchored to `bottom: 0` with no idea
  the software keyboard existed — no viewport unit accounts for it, because it
  overlays the page rather than resizing it — and the input auto-focused on
  open, summoning that keyboard over the keypad. Touch sizing is keyed on
  `pointer: coarse` rather than a width, because the defect is the input device:
  a touch laptop at 1440px has the same fingertip as a phone. A landscape phone
  (844×390) passes the width breakpoint and got the floating window, whose clamp
  only guarantees the grab margin stays on screen — right for a window a cursor
  can drag back, wrong for one a thumb cannot; measured there, zero of 42 keys
  were reachable. It now takes the sheet, turns to two columns, and shows 25.
- The smoke test's tab count was hardcoded at 15 and had been failing since a
  tab was added; it now counts the tab files.

### Added

- **The pH tab corrects for ionic strength.** The buffer tab did and the pH tab
  did not, which read as a claim the README was careful not to make. Both
  models are now shown side by side. The correction needs two things a pKa does
  not carry — the charge of the acid form and the background ionic strength —
  and both default to the values that make it vanish, so a user who does not
  know their ionic strength gets the number the tab always gave. Measured at
  I = 0.1: phosphate pKa₂ (z = −1) 4.100 → 3.993, ammonium (z = +1) 5.125 →
  5.232, acetic acid (z = 0) 2.880 → 2.884. The 0.004 is reported as it is: for
  a neutral acid the terms cancel, the ideal model is right, and manufacturing a
  visible shift would teach a wrong mechanism. A neutral base is worked as the
  same equation with OH⁻ in the proton's role and with z = 0 — its conjugate
  acid is a cation, but passing +1 over-corrects by the full 0.10.
- **Product yield against how much of a reactant is supplied, on the reaction
  tab.** The numbers answer "how much do I get"; the question they cannot answer
  is "would more of this help". The answer is a plateau, and a plateau is
  invisible in one row of results. Swept, it is a wedge with a corner at the
  balanced ratio — 4 Fe to 3 O₂ as a place the line bends rather than a fact to
  memorise. The colligative tab was considered and left alone: its `i` is an
  input rather than a function of concentration, so the chart would be a
  straight line through the origin, restating one number more slowly than the
  number.
- **Diagrams export as standalone SVG.** The component's own comment claimed
  they "can be exported by copying the markup", which was untrue: every shape is
  styled through a CSS class resolving through a theme token, so the markup
  alone is unstyled black hairlines. The export reads each element's computed
  style and writes those values onto the elements — no stylesheet, no font
  files, no JavaScript. Values equal to the SVG initial are not written, which
  drops 25 black fills from a figure containing no black and takes the file from
  15 KB to 10.5 KB.
- **An Android APK**, built from the same web bundle as everything else.
  Measured 4.5 MB against 268 MB for Electron — same app. The launcher icon is
  the app's own mark in all five density buckets plus the adaptive foreground,
  verified by comparing sampled pixels against the PWA icon (25 of 25
  identical); the version reads the repository's `package.json` rather than
  Capacitor's template `1.0`.
- **A Tauri shell** as an alternative desktop build, for a machine where the
  Electron build's size is the obstacle. Scaffolding and configuration are
  complete; the first Rust build is not, because fetching the crate index from
  crates.io exceeds any timeout worth waiting on here.
- The installed PWA reuses its open window on relaunch (`navigate-existing`
  rather than `focus-existing`, so a shortcut's `?tab=` still arrives).

### Changed

- The desktop build is 268 MB rather than 322: the DirectX shader compilers and
  the software Vulkan fallback are gone (37 MB, no caller in a 2D-only app) and
  the Chromium licence file is gzipped in place (19.5 → 2.0 MB, notices kept in
  full, nothing summarised).
- The pH tab's preset list comes from the buffer table rather than being written
  out again, which brings in the charged cases — Tris-HCl, HEPES, phosphate
  pKa₂ — where the correction actually moves.

### Documentation

`README.md` and `docs/research-value.zh.md` both said activity correction lives
only in the reagent tab and that non-buffer pH is computed ideally. Both now say
which tabs correct and which do not, and why the ones that do not are
unaffected — a preparation answers "how much do I weigh out", and activity does
not change a mass. `research-value.zh.md` also listed its idealisation caveats
twice; one copy removed. The roadmap header still described v0.5.0.

## [0.7.0] — 2026-09-26

Two more charts on calculate.

### Added

- **The distribution over protonation states, on the pH tab.** The tab rests on
  `[H⁺] ≈ √(Ka·C)`, and that approximation has a domain: it assumes the acid is
  barely dissociated. A reader who has seen the distribution knows when the
  formula applies without being told. Two things it shows that the formula
  hides — the curves cross at exactly pH = pKa, and by pKa + 2 the acid form is
  99% gone, which is where the approximation has already failed. The tab's own
  warning says the same thing; this is that claim made checkable.
  - Species are coloured by rank rather than by identity: a palette has a
    handful of distinguishable hues and phosphoric acid has four states, so
    identity colouring would need a generator and would produce two greens
    nobody can tell apart. The order is the information, so the ramp follows it
    and a markup legend carries the names — readable at any zoom, and reachable
    by a screen reader.
- **The Nernst line, on the electrochemistry tab.** E depends on Q
  logarithmically, so the question that usually matters is not "what is E now"
  but "how much can Q move before the cell stops driving the reaction". Drawn,
  that distance is visible; tabulated it is a number the reader solves for. The
  slope is RT·ln10/nF, so the line's steepness *is* the n and the temperature
  the tab is set to.
  - **The x range brackets the operating point by one decade and does not
    stretch to reach E = 0.** The first version did stretch, on the argument
    that the crossing is the point of the plot. It is not, for most cells:
    log₁₀K is nE°/0.05916, so a Daniell cell reaches equilibrium at log Q ≈ 37.
    Drawing 38 decades to reach it squashed the line into a sliver with 95% of
    the canvas empty. The crossing is drawn when it falls inside the window and
    the caption changes when it does not — two captions, because promising a
    crossing the axis cannot reach is a caption describing a picture the reader
    is not looking at. The marker's presence therefore means "within a decade of
    equilibrium", which is a fact about the cell rather than an accident of the
    axis.

### Changed

- **`niceTicks` moved to `chart-axis.mjs` and learned a non-zero minimum.** A
  second chart needed it, and the alternative was importing an axis helper from
  one plot component into another — which would make the second depend on the
  first's file for a reason that has nothing to do with either chart. The
  non-zero case is what the Nernst y axis needs: over a one-decade window the
  potential moves by hundredths of a volt, and the old zero-based sequence put
  every tick outside the plotted range.

## [0.6.0] — 2026-09-26

Installable, correct on a phone, and able to do the arithmetic.

### Added

- **Molecular biology — the first non-chemistry calculations in the app.** Every
  one of the fifteen tabs was chemistry, so a biology lab's daily arithmetic was
  not in the app at all, and it is the arithmetic most likely to be done wrong
  at 6pm with a pipette in one hand. Nine calculations, each one a ratio:
  nucleic-acid concentration by A260 with the coefficient as a *parameter*
  (50/40/33 µg/mL for dsDNA, RNA and ssDNA — using 50 on an oligo overstates the
  yield by half), path length and dilution corrected, which is what a NanoDrop's
  short path needs; purity ratios 260/280 and 260/230 with a deliberately coarse
  verdict, because a ratio cannot tell a little phenol from a lot and a number
  presented as a diagnosis is worse than a number presented as a number;
  dilution to a target returned as **volumes** rather than a fold factor, since
  the fold is not what gets pipetted; oligo molarity, which refuses without a
  sequence because an oligo's absorbance depends on its sequence; seeding
  volume; doubling time, which throws on a decline rather than returning a
  negative doubling time; RPM↔RCF; and the k-factor, the radius-independent way
  to specify a centrifugation and therefore the only one that transfers between
  rotors.
  - **Michaelis–Menten by Hanes–Woolf, not Lineweaver–Burk.** The latter divides
    by v, so the noisiest measurement — the smallest rate — gets the largest
    weight. The fit is checked against data generated from known parameters and
    r² is reported, so a fit that does not describe the data is visible.
- **The enzyme kinetics curve, with the residual visible.** A table of Vmax, Km
  and r² cannot show the thing that matters most about an assay: whether the
  substrate range actually brackets Km. A fit from five points all far below Km
  produces confident-looking parameters from data containing almost no
  information about Vmax. Each measurement is drawn with a vertical tie to the
  fitted curve — that segment *is* the residual — and Km and Vmax are dashed
  guides, so whether Km falls inside the measured range is checkable rather than
  inferable.
- **A calculator that can actually do the arithmetic.** The keypad could not
  reach most of what the parser understood. Now: two function pages with the
  digits, brackets, clear and backspace on a block that does not swap; a comma
  key, without which `hypot(`, `min(`, `max(` and `atan2(` open calls the keypad
  cannot finish — a dead end on a phone, where the on-screen keypad is the only
  keyboard there is; `mod` and `|x|`, with tooltips saying what `%` and `mod`
  each do. The window was capped 100px shorter than the keypad it holds and
  opened with its last two rows behind a scrollbar.
- **Four more palettes** — Gruvbox and Solarized, dark and light, six to ten.
  Both read from their own packages rather than transcribed. Three packages were
  checked and rejected with reasons in the file: Nord, whose
  `(Apache-2.0 AND CC-BY-SA-4.0)` would attach share-alike to this MIT
  distribution; `solarized-colors`'s `index.js`, which is a verbatim copy of
  gruvbox's hex values under a Solarized filename; and `base16` on npm, the same
  stale gruvbox copy under a third name.
- **An install offer, with the right instructions per platform.** An
  installable PWA says nothing about being installable — Chrome buries the
  entry in a menu, and iOS Safari has no menu item at all (Share → Add to Home
  Screen is not discoverable). Three paths, and the difference is the point:
  Chromium's held `beforeinstallprompt` opens the real native dialog; iOS and
  iPadOS get written steps, because they never fire that event; a browser with
  no install path gets nothing. A dismissal is remembered and never asked
  again.
  - iPadOS 13+ reports itself as a Macintosh, so it is detected by touch points
    as well as user agent. Without that, every modern iPad is shown an install
    button that does not exist there.
- **Install-prompt screenshots** in the manifest. Without them an Android
  install shows a plain bar instead of a card with a preview. They are
  composed rather than captured, and drawn from the app's own palette —
  imported, not copied — so they cannot disagree with the product.
- **`id` and `display_override`** in the manifest. The first pins the app's
  identity so a future `start_url` change does not make an installed app look
  like a different app; the second lets a Chromium browser that understands it
  go a step beyond `standalone`.

### Changed

- **`2**10`, `1,000` and `mod` are accepted.** Three inputs that are unambiguous
  arithmetic to a person but were parse errors here. `**` is tokenised as a
  single `^` rather than added as a second operator, so precedence has one power
  operator to reason about and the two spellings cannot drift apart. The
  separators in `1,000` are stripped, never interpreted, and only the strict
  grouping form is accepted — `1,00` stays a syntax error rather than being
  silently read as 100, and the European form is deliberately not guessed at,
  because guessing wrong is worse than refusing. `%` stays percent: in a lab
  calculator a trailing percent means per hundred, so `0.9%` is a concentration
  of 0.009, which is the reading this app exists to serve.
- **The model now corrects for activity, ionic strength and temperature.** The
  educational notice had said since the first release that all three were
  ignored. Temperature moves pKa by the integrated van 't Hoff relation, and the
  movement varies by two orders of magnitude across the buffers offered —
  acetate drifts 0.002 units over 25 → 20 °C while Tris drifts 0.12 and 0.63
  over 25 → 4 °C, so a buffer table with one number per buffer is wrong about
  Tris by more than its useful range. Ionic strength is derived from the recipe
  rather than asked for: a solution is neutral, so the counter-ion is whatever
  balances the buffer's own charged species, and for phosphate that counter-ion
  is the largest single contributor to I — counting only the buffer's own ions
  understates it by a factor of 1.6. Activity by Davies, in both the weak-acid
  solve and Henderson–Hasselbalch.
  - **For a neutral weak acid the correction cancels**, and the module returns
    that answer rather than manufacturing a shift: γ_H = γ_A, so acetic acid
    moves 0.0008 units between I = 0 and I = 0.1. A calculator that "corrected"
    acetic acid by 0.05 would teach a wrong mechanism. What it does fix is the
    charged acids — phosphate's pKa2 solution moves 0.38 units at bench
    concentration.
- **The limitations notice is now split in two.** A notice that understates the
  tool is its own kind of untruth: it teaches the user to distrust a number that
  is better than they think. One column is what is corrected and where the
  correction is valid; the other is what no tab models at all — CO₂ dissolution,
  volume contraction, impurities and complexation, and non-buffered pH and every
  titration curve, which still solve for an ideal solution. The README grows the
  same split into a table with the numbers the correction produces (Tris at 4 °C
  moves 7.37 → 8.08; phosphate at I = 0.2 moves −0.38).
- **The first screen stopped carrying every tab.** Measured before: 236 KB
  gzipped to draw the default tab; after, 186 KB. The whole app was in one
  bundle, so opening it downloaded and parsed all sixteen tabs — the periodic
  table with its SMILES renderer, two canvas-chart tabs, the print report, and a
  hand-rolled ZIP-of-XML spreadsheet writer — before the first field appeared.
  Sixteen chunks now, 0.9–12.6 KB each. The print report loads when the panel
  mounts rather than at print time, because a print dialog does not wait for a
  network fetch. `lucide-react` (33.7 MB on disk, referenced nowhere) is gone.
- **The material toggle is gone.** On a machine with "reduce transparency"
  switched on it was permanently disabled — correctly, because a user who asked
  for less transparency must not be given more of it. But a control that is
  always greyed out is indistinguishable from a broken button, and it was
  reported as one. The honest fix is to stop offering a choice the OS has
  already made: the preference is read and applied, and there is no button to be
  confused by.
- **The layout no longer jumps when a result appears, and the calculator stops
  closing itself.** The card was a single grid with results placed into column 2
  by `grid-column`, and CSS Grid *shares row heights across columns* — so a
  282px result stretched row 1 for both columns and the primary button, which
  belongs directly under the fields, was pushed down by the full height of the
  result. Measured: the button moved 212px on every calculation. No grid tuning
  fixes it; the shared row is what a grid is. The split is now two flow
  contexts, so neither column can push the other, and the button moves 0px. The
  calculator sat behind a full-screen scrim whose only job was to dismiss it —
  the behaviour of a modal, for a window that is deliberately not one. It exists
  so a number can be worked out *while* filling in the form behind it, and a
  scrim that dismissed it on the first click into a field made it useless for
  exactly that.
- **Motion.** Three named durations and three curves, so a rule that wants
  "something arrives" reaches for `--dur-enter` rather than a number. The tab
  underline scales in from the centre rather than jumping, and the live
  expression value slides in as it appears — the movement is how a user
  discovers that a box labelled "volume" accepts `250*0.1/2`.
  - Reduced motion keeps the meaning and drops the movement: the underline
    fades instead of scaling, and the keyed reveals fall back to opacity only.

### Fixed

- **A pasted expression was arithmetic, not a parse error.** Reported twice as
  "the calculator still cannot paste". The paste always worked — the characters
  arrived, the field showed them — and then the parser rejected them, which
  reads as a refusal to accept a paste at all. Five separate causes, all
  reachable by copy-paste, which is how a number actually gets into this app:
  typographic operators (`×`, `÷`, U+2212 and the whole dash family — en, em,
  figure, horizontal bar — each reported as "cannot parse"), because nobody
  types `×`; fullwidth characters, which a Chinese IME produces by default and
  which are indistinguishable from ASCII in the input box; superscripts
  (`cm²`, `10⁻³` — rewritten to `cm^2` and `10^-3` deliberately *not* via
  `String.normalize('NFKC')`, which maps `²` to a plain `2` and would turn `2²`
  into twenty-two); and units the converter offers and the calculator could not
  spell, because the identifier rule was ASCII-only and `µg`, `µm`, `Å`, `Ω`,
  `kΩ` were all unreadable in an expression while working perfectly in the
  converter.
  - **`readNumberField` silently truncated.** It asked `looksLikeExpression`
    first and fell back to `Number.parseFloat`, which stops at the first
    non-digit: `1,234.5` pasted out of a spreadsheet became **1**, with no error
    and a field that looked filled in. The evaluator now gets the first say and
    the fallback is a strict numeric-literal test, because `parseFloat('1,00')`
    is 1 and `parseFloat('0x10')` is 0 — a partial parse of something the
    evaluator rejected is the worst failure this app can have.
  - **`1 °C` was accepted as a factor-1 unit.** The refusal tested symbols
    against a table keyed by the ASCII forms (`K`, `C`, `F`, `R`) while the unit
    registry also holds the typographic `°C` and `°F`. A silent wrong answer is
    worse than the parse error it replaced; the test is now by dimension.
  - **`1 deg` and `1 turn` threw a raw TypeError** — `ratio` and `angle` have no
    exponent vector by design, so the first arithmetic on it threw "Cannot read
    properties of undefined", an English message with no error code and
    therefore untranslatable.
  - **`10^-3 M` was rejected** as "an exponent must be a plain number", because
    the exponent parse swallowed the unit — the exact sequence the `10ˣ` keypad
    key was added for.
  - Measured before writing any of it: mathjs rejects all five paste cases too
    and costs 654 KB minified. The problem was never the grammar.
- **The calculator window stuck to the cursor, and could be stranded
  off-screen.** Three defects in the drag, all found by driving a real mouse
  rather than synthetic events. `setPointerCapture` was called on the window
  while the move and up handlers were bound to the title bar; capture retargets
  every subsequent event to the window, so the `pointerup` never reached it,
  `drag.current` was never cleared, and the window kept following the cursor on
  plain hover. Separately, the grab margin was 48px and the title bar's right end
  holds the DEG/RAD toggle and the close button — at the left edge the entire
  visible strip was the close button, on screen, apparently reachable, and
  completely immovable. The margin is now 120px, and the margin test checks it
  against the width of the controls it has to clear rather than asserting the
  number.
- **Every theme draws its own chart colours, not the dark ones.** Every canvas
  chart took a `theme` prop and looked it up in a map with exactly two entries,
  `dark` and `light` — but the prop is the palette *key*, so eight of the ten
  palettes matched neither and fell through to the dark defaults. A chart on
  Catppuccin Latte drew a white grid on a cream card. It went unnoticed because
  the two themes the map happened to contain are the two everyone checks by
  hand. Colours are now derived from the palette's own tokens, so there is no
  list to forget to update. The equivalence marker also stops using the warning
  colour: it is not a warning, it is a second reading of the same quantity, and
  a correct titration that looked like something had gone wrong was the wrong
  signal to send.
- **The empty right column is back, and now has a test.** Moving the split into
  `Card.jsx` reintroduced the defect the container query had been fixed for: the
  results column rendered whenever a tab *had* `Result` elements, and a `Result`
  with no value renders nothing — so ten of the fifteen tabs had a permanently
  empty right half.
- **The back gesture closed the app instead of the layer.** Installed, there is
  no browser back button, so the system gesture is the only way back — and with
  no history entries of our own it exited the app, taking whatever was typed
  into the form with it. One entry is now pushed per open layer, so the gesture
  closes the topmost one. Two cases that are easy to get wrong: a layer
  dismissed by its own X used to strand its entry, so the next back press
  exited the app with no visible cause; and the first-visit disclaimer is not
  dismissible by back until it has been acknowledged.
- **The status bar and home indicator overlapped the page.** Installed, the app
  runs full-screen, so the sticky topbar sat under the clock and the
  calculator's last keypad row under the gesture bar. `env()` reports the
  insets but only when the viewport opts in via `viewport-fit=cover`, which
  was missing — so the CSS would have silently done nothing.
- **The result reveal never replayed.** `.result-main` was animated directly,
  and a CSS animation runs on mount, so the panel animated once on the first
  result of the session and every result after it appeared with no transition.
  Invisible in a screenshot, because the end state is identical. The contents
  are now keyed on the value.

### Changed

- **Motion.** Three named durations and three curves, so a rule that wants
  "something arrives" reaches for `--dur-enter` rather than a number. The tab
  underline scales in from the centre rather than jumping, and the live
  expression value slides in as it appears — the movement is how a user
  discovers that a box labelled "volume" accepts `250*0.1/2`.
  - Reduced motion keeps the meaning and drops the movement: the underline
    fades instead of scaling, and the keyed reveals fall back to opacity only.

## [0.5.0] — 2026-09-25

### Added

- **The exam properties on the element detail panel** — electronegativity,
  common oxidation states, melting point, boiling point, density, first
  ionization energy and year of discovery, for all 118 elements. The panel
  previously showed mass, radii, category and electron configuration, which
  describe an element but are not what an exam asks about.
  - Data comes from the PubChem periodic table (NCBI/NIH, **public domain**).
    Community datasets were rejected for licence reasons: the usual ones are
    CC BY-SA, whose ShareAlike term is incompatible with this project's MIT
    licence.
  - `scripts/fetch-element-properties.mjs` generates
    `src/calc/element-properties.mjs`; both are committed, so any value can be
    re-derived rather than trusted and the app itself needs no network.
  - `null` means PubChem has no value — 23 elements have no measured
    electronegativity, and the superheavies have no melting point. Those render
    as an em dash. A zero would be a fabrication.
  - Density spans five orders of magnitude (hydrogen 8.99×10⁻⁵, osmium 22.57),
    so it uses `fmtSci`.

### Fixed

- **The light theme's dim text failed the contrast floor** — `--text-dim`
  measured 3.91:1 against `--surface-3` and 4.21:1 against `--surface-2`, under
  the 4.5:1 minimum for text below 18pt. It passed on white (4.59:1), which is
  why it went unnoticed. Now 5.02 / 5.40 / 5.89.
- **Six accessibility failures Lighthouse reports**, all of them real:
  `role="grid"` wrapped 118 `role="gridcell"` buttons with no rows (a grid needs
  row children and a gridcell needs a row parent, so the roles described a
  structure that did not exist); no `<main>` landmark; the 9px cell labels used
  `--text-dim` on a category tint; and the number and name were announced twice
  because they sat in the button's text as well as its label. Accessibility now
  scores 100, up from 79.
- **`robots.txt` was a 404**, costing the SEO score its only failing audit.

- **Six malformed formulas were accepted as valid** — `Na0Cl` (a zero subscript
  contributed no sodium, so the molar mass came back as the mass of chlorine
  alone), `H0` (returned zero), `Ca()2` and `()` (empty groups silently
  dropped), `NaCl.` (the empty segment was filtered out, so the formula read as
  NaCl) and `H2O·5` (the coefficient after the hydrate dot was ignored). Each
  produced a plausible number for an input that has no answer, which is the
  failure this module exists to prevent; each now throws with its own code.
- **The arithmetic knew 83 elements while the periodic table showed 118** — the
  atomic-weight table was written out by hand and had drifted from the element
  table, so `UF6`, `PuO2` and `Ac2O3` were rejected as unknown elements. The
  weight table is now derived from the element table.
- **The formula field showed a fixed "unparseable" message** for every failure,
  so "subscript cannot be zero" and "empty parentheses" arrived as the same
  shrug. The specific reason is now translated and shown.

### Added

- **Isotope notation** — `D` and `T` are read as deuterium and tritium (D₂O is
  20.027 g/mol, not 18.015), and the `-dN` label expands against the hydrogen
  count (`DMSO-d6` is C₂D₆OS). A label larger than the available hydrogens is
  rejected rather than clamped.
- **Organic group abbreviations** — Me, Et, iPr, tBu, Ph, Bn, Bz, Boc, Cbz,
  Fmoc, TBS, TMS, Ms, Tf and common solvents (DMSO, THF, DMF, EtOAc…).
  Abbreviations that are also element symbols (Pr, Ac, Ar, Ts, Am) are
  deliberately **not** expanded: `Pr2O3` is praseodymium oxide, and reading Pr
  as propyl would silently change the meaning of a correct formula.


- **Element categories were wrong for 13 of 118 elements** — the category was
  derived from the grid position, but the staircase dividing metals from
  non-metals cuts diagonally across the columns. Carbon, nitrogen, oxygen,
  phosphorus and sulfur share groups 14–16 with tin and lead and came out
  post-transition metals; astatine in group 17 came out a halogen. Categories
  are now explicit membership lists, and `categoryOf` throws on an unassigned
  element rather than falling back to a plausible default.
- **The element detail panel reported the drawing row as the period** — it said
  lanthanum was in "period 9, group 4". The f-block is drawn on rows 9 and 10
  and spans groups 3–17 for layout, so both numbers were coordinates rather than
  chemistry; lanthanum is in period 6 and is not in group 4, which holds Ti, Zr,
  Hf and Rf.
- **Cross-dimension unit conversion returned a confident wrong answer** —
  `unitConvert(1, 'g', 'mL')` returned `1`, because grams and millilitres both
  have a factor of 1 against their own base. A mass-to-volume conversion needs a
  density the function has no way to know; it now throws `incompatibleUnits`.
- **Trace amounts rendered as zero** — a 1 µM solution in 1 mL needs 5.844×10⁻⁸ g,
  which the weigh tab reported as `0 g`; a weak absorber gave 6.7×10⁻⁸ M, which
  the spectrophotometer reported as `0 mol/L`; the eighth tube of a 1:100 serial
  dilution reported `0`. Amounts with no lower bound (mass, moles,
  concentration) now use `fmtSci`; quantities with a floor keep `fmt`.
- **Preset chips shipped Chinese to English users** — reagent, solute and pKa
  presets were written as literals in the components (`'盐酸 HCl 37%'`,
  `'葡萄糖 glucose'`). Each now carries a translation key with the
  language-independent parts held separately.
- **`<html lang>` never changed on locale switch** — an English user's document
  still claimed to be Chinese, so a screen reader read English with Chinese
  phonetics.

### Added

- **Electron configuration and valence count** for every element, with the
  twenty Madelung-rule exceptions as explicit data rather than generated —
  chromium is `[Ar] 3d5 4s1` and palladium is `[Kr] 4d10`, and a generated table
  would have been wrong in twenty places while looking right everywhere.
- **Periodic table legend, axis labels and keyboard navigation** — the
  "colour by category" view used the per-element CPK colours, so it produced 118
  hues and showed no grouping at all; it now uses one colour per category with a
  legend. Group numbers run across the top, period numbers down the gutter, and
  the two detached rows are named. Arrow keys move between cells instead of 118
  tab stops.
- **Block view** (s/p/d/f) for the periodic table, and a legend ramp for the
  numeric properties so the key and the cells share one ramp.
- **Unit conversion by dimension** — each dimension gets its own picker, so
  grams on one side and millilitres on the other is never offered; a swap button
  flips a conversion in one tap.

### Changed

- `README.md` caught up with the seven tabs added since it was written.

## [0.4.0] — 2026-09-24

### Added

- **Educational-use notice** — shown on first visit, reopenable from the footer.
  It names the specific model limitations (ideal solutions, no activity
  coefficients or temperature, approximate near equivalence points) rather than
  gesturing at "limitations", and states plainly that the tool is not for
  clinical, diagnostic, or production use. A calculator that looks authoritative
  will be trusted further than it deserves; the notice is what closes that gap.
- **Theme: dark / light / follow-system** — three states rather than a two-way
  toggle, so the OS preference is always reachable without clearing storage.
- **Design token system** — spacing, type, elevation, motion and colour as
  custom properties, so the light theme is a second token block rather than a
  second stylesheet.
- Footer stating the educational-use limit on every screen.

### Fixed

- The titration canvas hardcoded dark grid colours, so grid lines and axis
  labels were nearly invisible in the light theme. Canvas cannot read CSS custom
  properties, so the palette is now passed in and memoised.

### Changed

- First-run flow: the notice is acknowledged once and not shown again. Failing
  storage re-shows it rather than skipping it — re-reading a warning is the safe
  direction to fail.

## [0.3.0] — 2026-09-24

### Added

- **Polyprotic and strong-acid titration curves** — the solver handles any
  number of protons via the average charge z̄, computed from the full
  distribution over protonation states. Verified against textbook landmarks:
  phosphoric acid gives three equivalence points at 25/50/75 mL with
  half-equivalence pH values landing on pKa₁/₂/₃; hydrochloric acid gives pH
  7.00 at equivalence and 1.48 at half-equivalence.
- **Chinese / English** — the calc layer throws error codes rather than prose
  (so a language switch reaches error messages too), and history summaries are
  derived at render time rather than stored, so switching language retranslates
  existing entries. Two dictionaries are held to identical key and placeholder
  sets by test.
- **Offline support (PWA)** — manifest and service worker. Verified by cutting
  the network and running a calculation.
- **Procedurally generated app icons** — `scripts/make-icons.mjs`, including a
  hand-rolled PNG encoder. Colours are taken from the CSS tokens, and CI
  regenerates the icons and asserts no diff.

## [0.2.0] — 2026-09-24

### Added

- **Titration curve** — solved from the charge balance rather than the
  `√(Ka·C)` approximation, which fails near an equivalence point. That region is
  the reason the curve exists.
- **Export** — CSV (with a UTF-8 BOM, without which Excel on Windows renders
  every Chinese character as mojibake) and Markdown.
- **GitHub Pages deployment**, with tests running before publish.

### Fixed

- The bisection solve bracketed the charge-balance residual the wrong way,
  assuming it decreased in [H⁺]. It increases; the wrong bracket converged
  confidently on pH 16.

## [0.1.0] — 2026-09-24

### Added

- Seven calculators: weigh-out, dilution, buffer, serial dilution, pH, percent
  solution, unit conversion.
- **Calculation history** — every calculation is kept automatically, searchable,
  and reloadable. The arithmetic is textbook and anyone can write it; the
  keeping is the part no existing calculator does.
- Pure calculation core (`src/calc/`) with no I/O, tested against hand-computed
  reference values.
- Storage injected as an interface, so history logic is testable in Node.
- 3-OS × 2-Node CI, plus a smoke test asserting known answers and a check for
  unused imports.

[0.8.0]: https://github.com/acrot0/lab-calc/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/acrot0/lab-calc/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/acrot0/lab-calc/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/acrot0/lab-calc/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/acrot0/lab-calc/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/acrot0/lab-calc/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/acrot0/lab-calc/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/acrot0/lab-calc/releases/tag/v0.1.0
