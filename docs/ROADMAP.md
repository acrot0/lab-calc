# Roadmap

Where this project is going, and why in this order. Written down because the
sequencing has dependencies that are not obvious from the feature list.

## Where it stands (v2.0.0)

25 calculation and bench tabs organized across 5 domain groups, including a Reactive Protocol Chain DAG (`WorkflowTab` + `CAPABILITY_REGISTRY`) across 7 prep/bio step types with extensive-only batch scaling, a bidirectional Calculator-to-Field/Result bridge (`field-bridge.mjs`), ALCOA+ RFC 8785 JCS + SHA-256 tamper-evident audit seals on JSON backups and GLP reports (`audit-seal.mjs`), 4PL Delta-Method 95% confidence bands and asymmetric EC50/IC50 95% CIs (`fitFourPL`), Copeland 4-model enzyme inhibition global fitting (`Ki`) with AICc ranking and Cheng–Prusoff / Cer et al. conversion (`fitEnzymeInhibition` / `chengPrusoff`), a 118-element periodic table with 0–6000 K physical-state slider and SMILES 2D viewer, Gibson Assembly / NEBuilder HiFi multi-fragment planner, Laemmli SDS-PAGE gel casting with Bench Mode checklists, USP <621> / Ph. Eur. 2.2.46 HPLC method transfer, SantaLucia (1998) + Owczarzy (2004) primer Tm, ExPASy ProtParam / Pace 1995 A280 protein parameters, Pfaffl (2001) / Livak qPCR relative quantification, 96-well Plate Map Designer, hydrate ↔ anhydrous converter, organic synthesis equivalents table, ISO 8655-2 pipette rack (`P2`–`P5000`), printable 70 × 38 mm thermal bottle labels, async locale/modal code-splitting, bilingual UI, 11 themes, PWA-installable, offline-capable, and signed desktop builds with a working update channel. 2,956 tests. No charting dependency — the charts are hand-drawn canvas and inline SVG, and the .xlsx writer is hand-written too.

**Uncertainty reaches seven tabs.** Every result that comes off an instrument
carries a ± and a disclosure naming each source's contribution: glassware
tolerances from ISO 1042 / ASTM E288 and ISO 648 / ASTM E969, balance terms per
Eurachem QUAM:2012 §8.1.4, photometer accuracy, cuvette path tolerance, burette
readings, and the instrument class for nucleic-acid quantification. The point is
not the number but the list — a single combined figure tells you the result is
uncertain, the breakdown tells you which instrument to change.

**Records do not disappear.** Deleting marks rather than removes, a deleted
section restores, and the exported backup includes what was deleted — otherwise
"export, clear, re-import" loses exactly what you meant to keep.

The calculator panel works on a phone: 44px touch targets, a bottom sheet that
lifts clear of the software keyboard, and a two-column layout when the phone is
held sideways. On a coarse pointer the panel carries its own keypad — the entry
goes read-only, so the system keyboard never covers the result the user is
reading.

**The navigation is the user's.** Which tabs the phone bar holds, and in what
order, is one preference shared by the phone bar and the desktop rail. Dragging
a tab to the front on a phone moves it to the top of the rail on the desktop.
The bar is held to the 3–5 destinations both platform guidelines specify, and
every tab stays reachable through More — the point is to put what you use in
front, not to hide anything.

**Live: <https://acrot0.github.io/lab-calc/>**

## Principles that constrain everything below

1. **Correctness is the product.** A chemistry calculator that is wrong once is
   not used twice. Every new number needs a source and a test.
2. **Rich graphics must not cost smoothness.** These are not in tension once the
   method is right: hand-drawn SVG for geometry, CSS transform and the Web
   Animations API for motion (GPU-composited, never triggering layout), and
   `IntersectionObserver` so an off-screen chart costs nothing. A charting
   library would solve the first problem by creating the second.
3. **Colour is chosen by evidence, not taste.** Categorical data uses a
   colourblind-safe palette; continuous data uses a perceptually uniform one.
   Rainbow ramps are rejected — they invent structure that is not in the data.
4. **Only licence-compatible third-party code.** MIT / Apache-2.0 / BSD / CC0 /
   public domain. GPL, AGPL and CC BY-SA are refused, because their terms are
   incompatible with the MIT licence this ships under. Enforced by
   `scripts/check-licences.mjs`, not by memory.

## Phases

Ordered by dependency. Each phase ships on its own and leaves the app working.

### Phase 1 — Foundations

The shared pieces every later phase draws on. Doing these first is what keeps
the visualisation work from turning into four incompatible one-offs.

- `src/ui/palette.mjs` — the Okabe-Ito categorical palette and the viridis
  sequential ramp, with contrast and colour-vision checks as tests.
- `scripts/check-licences.mjs` — the licence gate. Refuses a dependency whose
  licence is not on the allow-list.
- Icon library evaluation and migration, with the icon set the app actually
  needs rather than the one the library happens to ship.

### Phase 2 — Explanation (why the formula is what it is)

Each calculation tab gains a diagram of the quantity it computes: what a
titration curve's shape comes from, why a buffer resists pH change, what
molarity means geometrically. These are the teaching layer, and the other
visualisations read better once they exist.

### Phase 3 — Computation visualisation

Every calculation tab plots its own result: buffer capacity against pH, serial
dilution decay, standard-curve fit with residuals, Nernst potential against
concentration. Extends what the titration curve already does.

### Phase 0 — Visual overhaul — done (2026-09-25)

Driven by feedback that the interface was plain, the icons coarse, the motion
poor and the export thin. What it settled:

- **Six palettes, read from the upstream packages.** Catppuccin (Latte, Mocha)
  and Rosé Pine (main, Dawn) are imported from `@catppuccin/palette` and
  `@rose-pine/palette` rather than transcribed, so an upstream revision flows
  through. **Nord was rejected** — its npm package is
  `(Apache-2.0 AND CC-BY-SA-4.0)` and share-alike is incompatible with MIT.
  **Tokyo Night was rejected** — no authoritative package exists, only
  third-party ports, and inventing hex values to label "Tokyo Night" is the
  thing the approach exists to avoid.
- **These are editor themes and this is not an editor.** 15 of the measured
  text/background pairings failed 4.5:1 on first run, including one in the
  *shipped dark theme* (`--text-dim` at 4.34:1 on `--surface-3`). Each was
  fixed by moving one token while holding its hue.
- **Phosphor icons**, imported by subpath — the package barrel pulls all 3,024
  icons and costs 115 KB that tree-shaking cannot remove.
- **A motion layer with one rule**: animate a change of state, never an
  arrival.
- **A hand-written .xlsx writer** instead of `exceljs` (925 KB, nine
  transitive dependencies) and **print-to-PDF** instead of jsPDF (which would
  need an embedded CJK font several hundred KB more).

Two defects found by measuring rather than looking:

- The app icon's plate was `#0f1115` while the app's own background is
  `#0b0d12` — the icon sat one shade off from the app it opens.
- **At 390px the header was unusable.** The brand was squeezed to 17px and its
  subtitle rendered one character per line in a 417px-tall strip. No media
  query touched `.topbar`. This was live in production.

### Phase 4 — Periodic trends — done

The heat-map colouring extends to every numeric property, and a comparison
view takes two to four elements.

What the phase settled, in case a later change is tempted to undo it:

- **Scale is chosen per property, not per chart.** Electronegativity spans a
  factor of 5.7 and stays linear; density spans 251,000 and goes logarithmic.
  `LOG_THRESHOLD` in `src/ui/heat.mjs` is the switch, and it is pinned by a
  test so that changing it forces a re-check of every property.
- **A missing measurement is a gap, not a low value.** 22 elements have no
  density in the source data. Drawing them at the bottom of the ramp asserts a
  value nobody measured, so they render as an unfilled cell, and the legend
  says how many of the 118 the scale actually covers.
- **The radar normalises every axis to its own range**, which is the only way
  to put a radius and a density on one diagram — and is also its limitation. A
  factor of two looks the same on both axes. That is why the value table sits
  directly beneath the chart: the shape is the overview, the table is the
  measurement.
- **The outline stays open where the data does.** Helium has no
  electronegativity, so its polygon is drawn as an open path rather than
  closed through the centre. Filling it would fabricate an area.
- **Series colour is per theme.** Okabe-Ito is designed for a dark surface; on
  white its yellow falls to 1.32:1. The light set is the palette's own
  recommended substitution, and a test holds every colour above 4.5:1.

### Phase 5 — Exportable procedure diagrams

The bench procedure drawn as a flow: take this much, add that much, make up to
volume. Exportable as SVG so it can be pasted into a lab notebook.

**Half done (2026-09-26).** The export exists: `src/ui/svg-export.mjs` walks a
rendered diagram, reads each element's computed style, and writes those values
onto the elements, so what comes out is the figure as it appeared — no
stylesheet, no font files, no JavaScript. The two explanatory diagrams (buffer
pH, serial dilution) carry an "export SVG" button.

What is missing is the *procedure* diagram itself: the flow from "take this
much" to "make up to volume", which no tab draws today. The export is the half
that had to exist first, and it was the half whose absence made the component's
own comment ("can be exported by copying the markup") untrue — the diagrams are
styled through CSS classes that resolve through theme tokens, so the markup on
its own was unstyled black hairlines.

### Phase 6 — New capability

- **Chemistry depth** (exam-relevant): full Debye-Hückel, complexation
  equilibria, Ksp and solubility, redox balancing, formation constants.
- **Data analysis** (research-relevant): regression report, error propagation,
  significant figures, repeated-measurement statistics.
- **Lab management**: procedure templates, reagent inventory, instrument
  calibration records.
- **Experience**: unit-system switching, keyboard shortcuts, bulk calculation.

### Phase 7 — Data portability — done

Export and import the calculation history as a versioned JSON file. No backend:
the user moves the file however they like. The format carries a schema version
from the first release so a future sync feature has something to migrate from.

`export.mjs` carries `BUNDLE_FORMAT = 'lab-calc.history'` and
`BUNDLE_VERSION = 1`, with the version written from the first release rather
than added when it was needed — a format that waits for a version number has
already published files nobody can migrate.

### Phase 8 — Research documentation — done

`docs/research-value.zh.md` — what problem the tool solves for research, the
algorithm and its literature source for each calculation, how the results were
verified, where the models stop being valid, and how it compares with the
commercial tools. Written for a reader deciding whether to trust it.

Re-checked against the code on 2026-09-26, which found two sections that had
gone stale: the activity-correction claim (said to be limited to the reagent
tab, and it is not) and a duplicated list of idealisation caveats.

### Phase 9 — Personalisation beyond the nav — next

The nav order shipped. The same question applies to the rest of the interface:
what does a given user actually reach for, and what is in the way.

- **A pinned record field.** The record template already lets a user choose which
  fields exist and in what order (`field-template.mjs`). What it does not do is
  remember what a *particular* record needs — a titration wants the burette
  reading, a buffer wants the pH meter. Per-record-kind defaults are the next
  step, and the storage shape is already there.
- **A tab's own default mode.** Several tabs open on the first of two or three
  modes. Which one a user wants is stable across sessions — a student doing
  buffers is not doing dilutions tomorrow — so the last mode used is the right
  default, and it is one field in the same preference store the nav uses.
- **The recent list, ordered by use.** The nav editor could offer "put my most
  used in the bar" as a starting arrangement rather than as a permanent sort.
  Deliberately a starting point: a bar that reorders itself under the user is
  the thing the whole design avoids.

### Phase 10 — Uncertainty everywhere it applies

Uncertainty reaches seven tabs. The remaining ones are the cases where the
honest answer is that there is no instrument involved — a unit conversion has no
±, and inventing one would be inventing a measurement. Worth a pass to say so
explicitly on those tabs rather than leaving a silent absence, which reads as an
oversight rather than a decision.

### Phase 11 — Accessibility audit

Not a feature: a measurement. The app has never been run through a screen reader
end to end, and the nav editor's keyboard reorder is the first interaction
written with that in mind. An audit would find the rest — the charts are canvas
and need `aria-label` text summaries, the periodic table is 118 focusable cells,
and the history list reorders under a filter.

## Out of scope

- **A backend or accounts.** The export/import path covers the real need
  (moving data between machines) without taking on custody of anyone's data.
- **Anything that needs a server to work.** The app must keep functioning with
  no network, because a lab bench is a bad place for wifi.
- **Fabricated data.** Where a value is unknown it renders as unknown. A
  plausible-looking placeholder is worse than a gap.
