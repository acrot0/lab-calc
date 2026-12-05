<div align="center">
  <img src="public/icon-192.png" width="76" alt="Lab Calc Logo" />
  <h1>Lab Calc</h1>
  <p><b>The offline-first laboratory workbench that never forgets a calculation.</b></p>
  <p>
    <a href="https://acrot0.github.io/lab-calc/"><b>Use Online</b></a> ·
    <a href="#installation"><b>Download</b></a> ·
    <a href="README.md"><b>中文</b></a>
  </p>
  <p>
    <img src="https://img.shields.io/github/v/release/acrot0/lab-calc?style=flat-square&color=0f766e" alt="Release" />
    <img src="https://img.shields.io/github/actions/workflow/status/acrot0/lab-calc/ci.yml?style=flat-square" alt="CI" />
    <img src="https://img.shields.io/badge/tests-2893%20passing-0f766e?style=flat-square" alt="Tests" />
    <img src="https://img.shields.io/github/license/acrot0/lab-calc?style=flat-square" alt="MIT" />
    <img src="https://img.shields.io/badge/offline--first-PWA%20%7C%20Tauri%20%7C%20Android-334155?style=flat-square" alt="Platforms" />
  </p>
</div>

<div align="center">
  <img src="docs/images/app-curve.webp" alt="Lab Calc titration curve and automatic calculation ledger" width="96%" />
</div>

<details>
<summary>More screenshots: 118-element Periodic Table & Uncertainty Propagation</summary>

![Periodic Table tab: 118 elements, detail inspector, and physical properties](docs/images/app-elements.webp)

![Uncertainty propagation tab: combined standard uncertainty and significant figures](docs/images/app-uncertainty.webp)

</details>

## Why Lab Calc?

| Capability | Web Calculators | Heavy ELNs | **Lab Calc** |
|---|---|---|---|
| **Auto-ledger history** | Discarded on refresh | Project setup & forms required | **Every calculation saved locally; search, replay & scale** |
| **Uncertainty budget** | Absent or manual-only | Plain text attachment | **Derived from ISO/ASTM/Eurachem glassware & balance tolerances** |
| **Exact solvers** | Weak-acid approximations | External plugins needed | **Charge-balance titration, log-space Newton–Raphson, LM kinetics** |
| **Journal SVG export** | Browser screenshots only | Re-plot in external tools | **Inline-styled SVG presets for Nature / ACS / RSC / Cell** |
| **Offline & privacy** | Ad-supported, online only | Server & account required | **Zero-account offline; data stays on device (PWA / 3.4 MiB native)** |

## Core Innovations

1. **Calculation-as-Record (ALCOA+ aligned)**: Zero-backend local persistence with automatic timestamps, immutable input/output snapshots, `deletedAt` tombstone trash and undo bar, `#tag` note filtering, batch recipe scaling, and bilingual-derived exports to Excel, CSV, Markdown, PDF, and JSON.
2. **Instrument-Driven ISO/Eurachem Uncertainty**: Instead of asking users to guess `± uᵢ`, select your flask grade (A/B), pipette, and balance; Lab Calc derives combined standard uncertainty via rectangular distributions (**ISO 1042 / ISO 648 / ASTM E288 / ASTM E969 / Eurachem QUAM:2012 §8.1.4**) and visualizes each source's variance share.
3. **Exact Solvers & Universal Journal SVG Export**: Full protonation-state charge balance for titration curves; `pX = −log₁₀[X]` log-space Newton–Raphson for coupled solubility/complexation equilibria; Levenberg–Marquardt nonlinear fitting for enzyme kinetics and **4PL ELISA / dose-response curves (`EC50/IC50` with `1/y`/`1/y²` weighting & FDA/EMA ±15% `%RE` back-calc)**; plus **USP <621> / Ph. Eur. 2.2.46 HPLC method transfer** with gradient comparison SVG, **SantaLucia (1998) + Owczarzy (2004) primer Tm**, **Gibson / NEBuilder HiFi multi-fragment DNA assembly** (with circular plasmid SVG), **ExPASy ProtParam + Pace 1995 A280 protein parameters & Kyte–Doolittle hydropathy plot**, **Pfaffl (2001) / Livak qPCR relative expression (with MIQE efficiency validation)**, and an **organic synthesis stoichiometry & equivalents table**. Scientific plots include crosshair overlays and `DiagramToolbar` exporting standalone **Nature (89/183 mm)**, **ACS (84/178 mm)**, **RSC (83 mm)**, and **Cell (85 mm)** SVGs (with white-paper export mode).
4. **`⌘K` Instant Calc, 96-Well Plate & Gel Bench, Custom Pipette Rack & Anti-Misread Typography**: Press `⌘K / Ctrl+K` to evaluate `NaCl 0.15M 500mL`, `MW H2SO4`, or `250 uL to mL` inline or jump straight to sub-modes (`4PL`, `Gibson`, `SDS-PAGE`, etc.); debounced live calculation across 12 interactive tabs; **96-well serial dilution Plate Map Designer** with overage budgeting and UTF-8 CSV export; **hydrate ↔ anhydrous salt mass converter** inside Weigh out; **Laemmli SDS-PAGE gel casting** with kDa separation ruler SVG and fullscreen Wake Lock **Bench Mode** checklists for gels and PCR Master Mix; customizable ISO 8655-2 pipette rack (`P2`–`P5000`, including `P100`/`P5000`); Geist tabular numerals, left-to-right digit-mask reveal, and mandatory `fmtSci` for unbounded quantities so trace masses never render as `0`.
5. **118-Element Periodic Table & Molecular 2D View**: Interactive **0–6000 K** state temperature slider, up to 4-element radar comparison, logarithmic heatmaps, arrow-key grid navigation, and theme-aware 2D SMILES structure rendering.
6. **Zero-Account 4-Platform Offline Workbench & GLP Bench Loop**: **11 built-in themes** (Lab Paper light & Dark defaults, plus Catppuccin, Rosé Pine, Gruvbox, Solarized), bilingual 中文/English UI, 2×2 bench cockpit overview, reagent shelf expiry alerts, **70 × 38 mm printable thermal bottle labels** (`Weigh`/`Dilute`/`Buffer`), **GLP reagent-lot audit trails** in printed reports, Web Audio timers, and SVG share cards.

## 24 Modules Overview

<details>
<summary>Expand all 24 tabs across 5 bench groups</summary>

| Tab | What it works out | Group |
|---|---|---|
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
| **Enzyme kinetics** | Nonlinear Michaelis–Menten regression (kcat, kcat/Km) & batch initial rates (dA/dt) | Bio & Kinetics |
| **Overview** | 2×2 bench cockpit: recent replays, expiring reagent alerts, ring timers & ledger stats | Bench Tools |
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
| **Windows Installer (Tauri)** | 3.4 MiB | Download `Lab.Calc_<version>_x64-setup.exe` | **Recommended**: native speed via system WebView2 |
| **Windows Portable (Electron)** | 122 MiB | Download & extract `labcalc-v<version>-win-x64.zip` | Systems where WebView2 is absent or restricted |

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
npm test         # 2893 tests across 143 test files
npm run verify   # import graph + dead exports + icons + licences + authorship + design audit + doc numbers + smoke
```

| Metric | Status |
|---|---|
| **Suite & Architecture** | 2893 tests passing / 143 test files · pure `src/calc/` layer with zero DOM/i18n side effects |
| **Platforms & Exports** | Web (PWA) · Windows (Tauri / Electron) · Android · Excel / CSV / Markdown / PDF / JSON / Journal SVG |
| **Typography & Icons** | [Geist](https://vercel.com/font) & [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL-1.1) · [Phosphor Icons](https://phosphoricons.com) (MIT) |

## Roadmap & Licence

Upcoming milestones (reagent-to-ledger loop, pipette-executable rounding, and calculation dependency chains) live in [ROADMAP.md](docs/ROADMAP.md). Released under the [MIT Licence](LICENSE).
