<div align="center">
  <img src="public/icon-192.png" width="76" alt="Lab Calc Logo" />
  <h1>Lab Calc 5.0.0</h1>
  <p><b>An offline laboratory workbench with a local calculation ledger.</b> · Stable serial readings · Balance-based recalculation · Offline LabPacks · Web, desktop, and Android</p>
  <p>
    <a href="https://acrot0.github.io/lab-calc/"><b>Use Online</b></a> ·
    <a href="#installation"><b>Download</b></a> ·
    <a href="README.md"><b>中文</b></a>
  </p>
  <p>
    <img src="https://img.shields.io/github/v/release/acrot0/lab-calc?style=flat-square&color=0f766e" alt="Release" />
    <img src="https://img.shields.io/github/actions/workflow/status/acrot0/lab-calc/ci.yml?style=flat-square" alt="CI" />
    <img src="https://img.shields.io/badge/tests-vitest%20%2B%20fast--check-0f766e?style=flat-square" alt="Tests" />
    <img src="https://img.shields.io/github/license/acrot0/lab-calc?style=flat-square" alt="MIT" />
    <img src="https://img.shields.io/badge/offline--first-PWA%20%7C%20Tauri%20%7C%20Android-334155?style=flat-square" alt="Platforms" />
  </p>
</div>

[5.0.0 release notes](docs/releases/v5.0.0.md) · Open **ChemPad** from the rail or type `> chempad` in Ctrl+K. Press Ctrl+\ to split a desktop workspace and Ctrl+Shift+\ for the calculator. The red display simulates a darkroom palette. It cannot guarantee a physical wavelength or material safety.


<div align="center">
  <img src="docs/images/app-curve.webp" alt="Lab Calc titration curve and automatic calculation ledger" width="96%" />
</div>

<details>
<summary>More screenshots: 118-element Periodic Table & Uncertainty Propagation</summary>

![Periodic Table tab: 118 elements, detail inspector, and physical properties](docs/images/app-elements.webp)

![Uncertainty propagation tab: combined standard uncertainty and significant figures](docs/images/app-uncertainty.webp)

</details>

## From recipe to lab record

Capture stable serial readings in the Weigh and pH workbenches, or identify a reagent by scanning or typing its label. Open the LabPack library to exchange recipes, workflows, and plate templates with a local import preview.

1. Open the web app and choose the recipe library in the Buffer workbench. Start from a template or build a mixture, then enter its final volume and measured stock concentrations.
2. Keep the recipe and its calculation in the local ledger. Export an A4 preparation sheet or QR bottle label, or send a recipe link that opens a local preview.
3. Use the converter for RPM, RCF, and normality. Expand a result's references or run the scientific self-check in Settings to copy a report with the version, timestamp, and SHA-256 digest.

The Web PWA, Tauri desktop app, and Android app share the calculation engine and work offline after installation or initial load. Store and move records with a `.labcalc` backup. Desktop and Android downloads are listed in [GitHub Releases](https://github.com/acrot0/lab-calc/releases).

## Calculate, save, and export

| Capability | Web Calculators | Heavy ELNs | **Lab Calc** |
|---|---|---|---|
| **Auto-ledger history** | Discarded on refresh | Project setup & forms required | **Every calculation saved locally; search, replay & scale** |
| **Uncertainty budget** | Absent or manual-only | Plain text attachment | **Derived from ISO/ASTM/Eurachem glassware & balance tolerances** |
| **Exact solvers** | Weak-acid approximations | External plugins needed | **Charge-balance titration, log-space Newton–Raphson, LM kinetics** |
| **Publication figures** | Browser screenshots only | Re-plot in external tools | **Layered SVG and 300 / 600 DPI PNG for Nature / ACS / GB/T layouts** |
| **Offline & privacy** | Ad-supported, online only | Server & account required | **Zero-account offline; data stays on device (PWA / 3.4 MiB native)** |

## Core Innovations

1. **Calculation-as-Record (ALCOA+ Tamper-Evident Audit Seal)**: Zero-backend local persistence with automatic timestamps, immutable snapshots, `deletedAt` tombstone trash and undo bar, `#tag` note filtering, batch recipe scaling, **RFC 8785 (JCS) canonicalization + FIPS 180-4 SHA-256 tamper-evident sealing** (Web Crypto + pure-JS offline fallback) on JSON backups and printed GLP audit reports, and bilingual-derived exports to Excel, CSV, Markdown, PDF, and JSON.
2. **Reactive Protocol Chain DAG & Bidirectional Calculator Bridge**: New **Workflow** tab and `CAPABILITY_REGISTRY` chaining weighing, dilution, buffer, serial dilution, 96-well plate, SDS-PAGE gel, and Gibson assembly steps in an upstream-to-downstream DAG with extensive-only batch scaling and merged **Bench Mode** checklists; `CalculatorDrawer` upgrades to a bidirectional `field-bridge.mjs` linking live result chips into the calculator and filling values back to any registered field.
3. **Instrument-Driven ISO/Eurachem Uncertainty**: Select your flask grade (A/B), pipette, and balance; Lab Calc derives combined standard uncertainty via rectangular distributions (**ISO 1042 / ISO 648 / ASTM E288 / ASTM E969 / Eurachem QUAM:2012 §8.1.4**) and visualizes each source's variance share.
4. **Exact Solvers, Confidence Bands, Enzyme Inhibition $K_i$ & Journal SVG Export**: Full protonation-state charge balance for titration curves; `pX = −log₁₀[X]` log-space Newton–Raphson speciation; **4PL Delta-Method 95% confidence bands & asymmetric $\text{EC}_{50}/\text{IC}_{50}$ 95% CIs** (Bates & Watts 1988); **Copeland 4-model enzyme inhibition global kinetics ($K_i$) with $\text{AIC}_c$ model selection and Cheng–Prusoff / Cer et al. (2009) conversion**; plus **USP <621> HPLC method transfer**, **SantaLucia (1998) + Owczarzy (2004) primer Tm**, **Gibson / NEBuilder HiFi assembly**, **ExPASy ProtParam + Pace 1995 A280 protein parameters**, **Pfaffl (2001) / Livak qPCR relative expression**, and **organic synthesis equivalents**. Crosshair plots & `DiagramToolbar` export **Nature / ACS / RSC / Cell** SVGs.
5. **`⌘K` Instant Calc, 96-Well Plate & Gel Bench, Custom Pipette Rack & Anti-Misread Typography**: Press `⌘K / Ctrl+K` to evaluate `NaCl 0.15M 500mL`, `MW H2SO4`, or `250 uL to mL` inline or jump straight to sub-modes (`Workflow`, `Ki`, `4PL`, `Gibson`, `SDS-PAGE`); debounced live calc across 12 tabs; **96-well Plate Map Designer**; **hydrate ↔ anhydrous converter**; **Laemmli SDS-PAGE gel casting** with Wake Lock **Bench Mode**; customizable ISO 8655-2 pipette rack (`P2`–`P5000`); Geist tabular numerals and mandatory `fmtSci` formatting.
6. **118-Element Periodic Table, 4-Platform Offline Workbench & Modular Code-Splitting**: **0–6000 K** physical-state slider, 4-element radar compare, 2D SMILES viewer, **12 themes**, async on-demand locale (`LocaleContext`) and modal code-splitting with modular `BioTab` sub-sections, 2×2 bench cockpit, **70 × 38 mm thermal bottle labels**, and property-based scientific invariant verification.

## 26 Modules Overview

<details>
<summary>Expand all 26 tabs across 5 bench groups</summary>

| Tab | What it works out | Group |
|---|---|---|
| **ChemPad** | Unit-aware equations, linked variables and offline recipe notes | Bench |
| **Weigh out** | Solid mass for target molarity and volume, hydrate ↔ anhydrous conversion, live calc & uncertainty | Preparation |
| **Dilute** | Stock volume, diluent volume, and dilution fold from stock concentration | Preparation |
| **Buffer** | Henderson–Hasselbalch acid/base ratio with van 't Hoff and activity correction | Preparation |
| **Serial dilution** | Stepwise dilution series and 96-well Plate Map Designer with overage & CSV export | Preparation |
| **Percent solution** | w/v, w/w, and v/v percent ↔ molarity conversions with solubility warnings | Preparation |
| **Reagents** | Concentrated stock (e.g. 37% HCl) ↔ molarity, normality, molality, ionic strength | Preparation |
| **pH** | Weak acid/base pH showing ideal and Davies-corrected values side by side + speciation | Equilibria & Analysis |
| **Titration curve** | Exact charge-balance titration curves, equivalence points, and derivative/Gran plots | Equilibria & Analysis |
| **Spectroscopy** | Beer–Lambert two-way calculation, linear standard curve fit, and 4PL ELISA / IC50 regression | Equilibria & Analysis |
| **Analytical** | 8 sub-calcs: EDTA, redox, gravimetry, spike recovery, LOD/LOQ, chromatography, Ksp/complexation, USP <621> HPLC transfer | Equilibria & Analysis |
| **Uncertainty** | Molar mass uncertainty, general propagation, and total weighing preparation budget | Equilibria & Analysis |
| **Data analysis** | Replicate statistics, confidence intervals, Grubbs/Dixon outlier tests, t-test & F-test | Equilibria & Analysis |
| **Reaction** | Exact rational null-space equation balancing, limiting reagent, yield plot, empirical formula & synthesis equivalents table | Physical & Elements |
| **Electrochem** | Nernst equation, cell EMF, equilibrium constant, and operating-window plot | Physical & Elements |
| **Colligative** | Boiling elevation, freezing depression, osmotic pressure (van 't Hoff i), and molar mass | Physical & Elements |
| **Physical** | 5 sub-calcs: reaction kinetics, Arrhenius activation energy, conductivity, thermo, phase diagram | Physical & Elements |
| **Elements** | 118 elements, 0–6000 K state slider, radar compare, log heatmaps & 2D SMILES viewer | Physical & Elements |
| **Units** | Mass, volume, concentration, and temperature conversions (refuses cross-dimension units) | Physical & Elements |
| **Biology** | 14 sub-calcs: nucleic acids, 260/280, oligo, primer NN Tm, Gibson/NEBuilder assembly, protein A280, qPCR Pfaffl/Livak, seeding, doubling, RPM↔RCF, ligation, hemocytometer, kinetics | Bio & Kinetics |
| **Enzyme kinetics** | Nonlinear Michaelis–Menten (kcat/Km), Copeland 4-model enzyme inhibition global fit (Ki/AICc), Cheng–Prusoff & batch rates | Bio & Kinetics |
| **Overview** | 2×2 bench cockpit: recent replays, expiring reagent alerts, ring timers & ledger stats | Bench Tools |
| **Workflow** | Multi-step protocol chain DAG engine: upstream-to-downstream piping, batch scaling & merged Bench Mode across 7 prep/bio modules | Bench Tools |
| **Bench math** | Mole↔mass↔volume, CFU/mL, copy number, Master Mix & Laemmli SDS-PAGE gel casting (with Bench Mode) | Bench Tools |
| **Reagent shelf** | Container records (lot, location, opened-on, expiry) with expiring bottles sorted first | Bench Tools |
| **Timers** | Parallel bench countdowns (`90s` / `2h`), Web Audio chime & title-bar alerts | Bench Tools |

</details>

History exports as **Excel (.xlsx)** (zero-dependency writer), **CSV** (with BOM), **Markdown**, **PDF report** (selectable vector text), or **JSON backup** (re-importable).

## Scientific Credibility & Model Boundaries

| Domain | Modeled & Verified | Unmodeled Scope |
|---|---|---|
| **Solution Thermodynamics** | Davies activity equation ($I \le 0.5\text{ mol/L}$; UI flags out-of-range); van 't Hoff $\Delta H$ temperature correction ($0\text{–}50\ ^\circ\text{C}$, 11 buffers); electroneutrality $I$ | Open-vessel $\mathrm{CO_2}$ absorption drift; partial molar volume contraction (e.g. ethanol/water); brines above $I = 0.5\text{ mol/L}$ |
| **Equilibria & Regression** | Full protonation-state charge balance; `pX` log-space Newton–Raphson speciation; Levenberg–Marquardt regression | Solubility solver assumes thermodynamic constants (no activity, hydrolysis, or mixed ligands); stoichiometry omits kinetics |
| **Uncertainty Budgets** | ISO 1042/648, ASTM E288/E969, Eurachem QUAM:2012 §8.1.4 rectangular conversion | Gravimetric/volumetric prep masses remain ideal (activity does not change solute mass) |

**Measured Benchmarks**: (1) **Tris at 4 °C**: ideal `7.37` → temperature & activity corrected `8.08`; (2) **AgCl solubility**: `1.33×10⁻⁵ mol/L` in water vs `0.055 mol/L` in `1 mol/L` NH₃ (**4000×** apart from the same $K_{\text{sp}}$); (3) **Acetic acid titration**: half-equivalence point lands at $\mathrm{pH} = 4.76 = \mathrm{p}K_a$. See [Scientific Models](docs/MODELS.md), [Engineering & UX Design Notes](docs/DESIGN-NOTES.md), and [Research Value (zh)](docs/research-value.zh.md) for derivations.

> [!NOTE]
> Designed for teaching, demonstration, and daily bench preparation; verify critical or regulated preparations independently against pharmacopoeias or reagent specifications.

## Installation

One codebase builds four offline targets with zero data upload (sizes measured in MiB per release build):

| Target | Size | How to get it | Best for |
|---|---|---|---|
| **Web / PWA** | 0 (cached) | Open <https://acrot0.github.io/lab-calc/> → "Install app" | Instant offline use on phone, tablet, or desktop |
| **Android APK** | 3.6 MiB | Download `lab-calc-<version>.apk` from [Releases](https://github.com/acrot0/lab-calc/releases/latest) | Direct sideloading or sharing offline |
| **Windows Installer (Tauri)** | ~3.4 MiB | Download `Lab.Calc_<version>_x64-setup.exe` | **Recommended**: native speed via system WebView2 |

**Android Signing Fingerprints** (`CN=acrot0`, RSA 4096, valid to 2056 — verify with `apksigner verify --print-certs`):

```text
SHA-256  62:10:CE:17:86:74:A0:85:1D:77:5D:EB:42:88:1A:37:BE:20:78:B9:37:60:C2:5E:BF:9B:5E:F5:92:7C:CD:08
SHA-1    B8:2E:6B:A6:7F:FB:8D:34:31:37:FE:50:C3:AD:26:F3:69:C0:DB:D1
```

## Development & Status

```bash
npm install
npm run dev      # start local dev server
npm run build    # build static bundle to dist/
npm test         # run Vitest unit + fast-check property tests
npm run verify   # strict TypeScript + single-pass AST arch/licence/design guard + release preflight
```

| Metric | Status |
|---|---|
| **Suite & Architecture** | Pure strict-TS `src/core/` with zero DOM/i18n/storage side effects · Vitest + `fast-check` property invariants |
| **Platforms & Exports** | Web (PWA) · Windows (Tauri v2) · Android (ESM) · Streaming Excel / Hardened CSV / Markdown / PDF / ECDSA Audit JSON / Journal SVG |
| **Typography & Icons** | [Geist](https://vercel.com/font) & [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL-1.1) · [Phosphor Icons](https://phosphoricons.com) (MIT) |

## Roadmap & Licence

Upcoming milestones (reagent-to-ledger loop, pipette-executable rounding, and calculation dependency chains) live in [ROADMAP.md](docs/ROADMAP.md). Released under the [MIT Licence](LICENSE).
