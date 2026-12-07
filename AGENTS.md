# Lab Calc (`v3.0`) — Agent Root Instructions

Automated gates enforce types, imports, dead exports, pure-core isolation, ISO 128-2 SVG stroke/theme rules, SPDX licences, 3-source version sync, and mathematical invariants:

```bash
npm run verify   # tsc --noEmit + arch-guard (<1.2s) + release-preflight (<0.8s)
npm test         # Vitest + fast-check property tests
npm run build && npm run smoke
```

## Irreducible Judgment Rules (Not Machine-Checkable)
1. **Chemistry fail-closed**: Reject unknown elements, ambiguous shorthand (`Pr`/`Ac`/`Ar`/`Ts`/`Am` stay elements), or physically impossible requests (`diluteUp`, cross-dimension convert) with diagnostic codes—never guess.
2. **Evidence-backed constants only**: Never invent pKa, enthalpy, Ksp, extinction, or instrument tolerances; cite IUPAC / ISO / ASTM / Eurachem / JCGM / NEB sources in `docs/MODELS.md`.
3. **Never delete legacy user data**: Storage migrations must freeze legacy `localStorage` keys intact for rollback; tampered ALCOA+ bundles hard-block import by default.
4. **Anti-misread UI**: Never roll/scramble numbers from 0 during calculation updates (mask digits with `·` while keeping sign/decimal/unit visible); keep body typography in tabular Geist and formulas/data in JetBrains Mono.
5. **MIT-compatible assets only**: Reject GPL/AGPL/CC-BY-SA code or SVGs; record upstream provenance in `NOTICE.md` and `src/ui/assets/manifest.json`.
