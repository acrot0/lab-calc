import { fmtSci } from './format.mjs';
import { formatFormulaNotation } from '../core/formula';

/**
 * Human-readable one-line summaries for the history list.
 *
 * Moved out of the calc layer when i18n arrived: the calc modules are pure and
 * language-free, but a summary is a presentation string. Keeping it here also
 * means the summary follows the UI language at render time, so switching to
 * English re-renders the existing history in English rather than leaving old
 * entries stranded in the previous language.
 *
 * The record itself stores only `kind`, `inputs` and `outputs` — the summary is
 * derived, never persisted. That is what makes a language switch retroactive.
 *
 * Each summary is a named function in a table rather than a case in one long
 * switch. There are fourteen kinds and five of them branch again on `mode`, so
 * the switch ran to 170 lines with three levels of nesting in places — long
 * enough that adding a kind meant scrolling to find where it went, and that the
 * one entry which returns a different shape (a formula, not a measurement) was
 * easy to miss. The table makes the set of kinds visible at a glance and gives
 * every branch a name to be tested by.
 */

/**
 * Format a number for a history line.
 *
 * This used to be its own `v.toFixed(digits)`, which meant the summary and the
 * result panel could disagree about the same number — and for a trace amount
 * the summary said "0.00 g" while the panel said "5.844×10⁻⁸ g". One formatter
 * for both, so a value reads the same wherever it appears.
 *
 * The only difference from the panel is the fallback: a history line has to
 * stay legible when a field is missing, so a non-number renders as "?" rather
 * than the panel's em dash.
 */
const fmt = (v, digits = 2) => (
  typeof v === 'number' && Number.isFinite(v) ? fmtSci(v, digits) : '?'
);

/** A summary that branches on `mode`; `fallback` names the branch to use when
 *  the mode is missing or one this build does not know. */
const byMode = (table, fallback) => (i, o, t) => (table[i.mode] ?? table[fallback])(i, o, t);

const weigh = (i, o, t) => t('summaries.weigh', {
  mass: fmt(o.massG), formula: formatFormulaNotation(i.formula), volume: i.volumeMl, molarity: i.molarity,
});

const dilution = (i, o, t) => t('summaries.dilution', {
  stock: fmt(o.stockVolumeMl), diluent: fmt(o.diluentVolumeMl),
  from: i.stockConc, to: i.targetConc,
});

const series = (i, o, t) => t('summaries.series', {
  steps: i.steps, factor: i.factor, stock: i.stockConc, volume: i.stepVolumeMl,
});

const buffer = (i, o, t) => t('summaries.buffer', { ph: i.targetPh, pka: i.pKa });

const ph = (i, o, t) => t('summaries.ph', {
  kind: i.kind === 'acid' ? t('ph.weakAcid') : t('ph.weakBase'),
  pk: i.pk, conc: i.conc,
});

/** The percent tab asks two different questions, and the answer to one is a
 *  mass while the answer to the other is a concentration. */
const percent = (i, o, t) => (o.massG != null
  ? t('summaries.percentPrepare', { percent: i.percent, formula: i.formula, volume: i.volumeMl })
  : t('summaries.percentConvert', { molarity: i.molarity, formula: i.formula }));

/**
 * Name the acid by its actual type. A polyprotic acid is not a "weak acid" in
 * the sense the summary used to imply, and labelling it that way makes the
 * history entry wrong about what was calculated.
 */
const curve = (i, o, t) => {
  const kind = t(`curve.${i.acidType ?? 'weakAcid'}`);
  const detail = i.pKas?.length ? ` (pKa ${i.pKas.join('/')})`
    : i.pKa != null ? ` (pKa ${i.pKa})` : '';
  return t('summaries.curve', {
    conc: i.conc,
    acidKind: `${kind}${detail}`,
    volume: i.volumeMl,
    eqVolume: fmt(o.equivalenceMl),
    eqPh: fmt(o.equivalencePh),
  });
};

/**
 * The same kind, reached two ways.
 *
 * The model mode predicts a curve from the inputs; the measured mode locates
 * the equivalence point in a table of readings. They record different fields —
 * `equivalenceMl`/`equivalencePh` against `volumeMl`/`method` — so the one
 * summary above read `undefined mol/L ... undefined mL` for every measured
 * record. Branching is what keeps the history line honest about which question
 * was answered.
 */
const curveByMode = (i, o, t) => (i.mode === 'measured'
  ? t('summaries.curveMeasured', {
    n: String(i.rowsText ?? '').split('\n').filter((l) => l.trim() !== '').length,
    volume: fmt(o.volumeMl),
    method: t(`curve.method_${o.method}`),
  })
  : curve(i, o, t));

/**
 * Five directions share one kind, so the summary branches on `mode`. Without
 * that branch every reagent calculation would read as a stock conversion,
 * which is wrong for four of the five.
 */
const reagent = byMode({
  volume: (i, o, t) => t('summaries.reagentVolume', {
    volume: fmt(o.volumeMl), percent: i.percent, formula: i.formula,
    target: i.targetVolumeMl, molarity: i.targetMolarity,
  }),
  normality: (i, o, t) => t('summaries.reagentNormality', {
    molarity: i.molarity, formula: i.formula, n: i.n, normality: fmt(o.normality, 3),
  }),
  molality: (i, o, t) => t('summaries.reagentMolality', {
    moles: i.moles, solvent: i.solventKg, molality: fmt(o.molality, 4),
  }),
  ionic: (i, o, t) => t('summaries.reagentIonic', {
    ionicStrength: fmt(o.ionicStrength, 4), n: i.ions?.length ?? 0,
  }),
  stock: (i, o, t) => t('summaries.reagentStock', {
    percent: i.percent, formula: i.formula, density: i.density, molarity: fmt(o.molarity),
  }),
}, 'stock');

const spectro = byMode({
  curve: (i, o, t) => t('summaries.spectroCurve', {
    n: o.fit?.n ?? 0, r2: fmt(o.fit?.r2, 4), conc: fmt(o.pred?.value, 6),
  }),
  fourpl: (i, o, t) => {
    const f = o?.fit && typeof o.fit === 'object' ? o.fit : null;
    const label = f?.direction === 'decreasing' ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
    return t('summaries.spectroFourpl', {
      label,
      ec50: Number.isFinite(f?.ec50) ? fmtSci(f.ec50, 3) : '?',
      hill: Number.isFinite(f?.hillSlope) ? fmt(f.hillSlope, 2) : '?',
      r2: Number.isFinite(f?.r2) ? fmt(f.r2, 4) : '?',
    });
  },
  fivepl: (i, o, t) => {
    const f = o?.fit && typeof o.fit === 'object' ? o.fit : null;
    const label = f?.direction === 'decreasing' ? t('spectro.fourPlIc50') : t('spectro.fourPlEc50');
    return t('summaries.spectroFivepl', {
      label,
      ec50: Number.isFinite(f?.ec50) ? fmtSci(f.ec50, 3) : '?',
      g: Number.isFinite(f?.g) ? fmt(f.g, 2) : '?',
      r2: Number.isFinite(f?.r2) ? fmt(f.r2, 4) : '?',
    });
  },
  concentration: (i, o, t) => t('summaries.spectroConc', {
    absorbance: fmt(o.absorbance, 4), conc: fmt(o.conc, 8),
  }),
  absorbance: (i, o, t) => t('summaries.spectroAbs', {
    epsilon: i.epsilon, conc: i.conc, path: i.pathCm, absorbance: fmt(o.absorbance, 4),
  }),
}, 'absorbance');

/** Four directions share one kind, so the summary branches on `mode`. */
const lab = byMode({
  cfu: (i, o, t) => t('summaries.labCfu', {
    colonies: i.colonies, factor: i.dilutionFactor, cfu: fmt(o.cfuPerMl, 4),
  }),
  nucleic: (i, o, t) => t('summaries.labNucleic', {
    length: i.lengthBp, kind: t(`lab.na_${i.kind}`),
    pmol: fmt(o.pmolPerUl, 4), copies: fmt(o.copiesPerUl, 4),
  }),
  mix: (i, o, t) => t('summaries.labMix', {
    reactions: i.reactions, excess: i.excessPercent,
    volume: fmt(o.totalVolume, 1), n: o.rows?.length ?? 0,
  }),
  moles: (i, o, t) => t('summaries.labMoles', {
    formula: i.formula, mass: fmt(o.massG, 4), moles: fmt(o.moles, 6),
  }),
  invivo: (i, o, t) => t('summaries.labInvivo', {
    dose: fmt(i.doseMgKg, 3),
    animals: fmt(i.animalCount, 0),
    conc: fmt(o.workingConcMgMl, 4),
    mass: fmt(o.totalCompoundMg, 4),
    volume: fmt(o.totalVolumeMl, 3),
  }),
  gel: (i, o, t) => {
    const sr = o?.separationRange && typeof o.separationRange === 'object' ? o.separationRange : null;
    const range = sr && Number.isFinite(sr.minKda) && Number.isFinite(sr.maxKda)
      ? `${sr.minKda}–${sr.maxKda}`
      : '?';
    return t('summaries.labGel', {
      resPct: fmt(o?.resolvingPct ?? i?.resolvingPct, 1),
      stackPct: fmt(o?.stackingPct ?? i?.stackingPct, 1),
      count: fmt(o?.gelCount ?? i?.gelCount, 0),
      range,
    });
  },
  equalizer: (i, o, t) => t('summaries.labEqualizer', {
    n: Array.isArray(o?.samples) ? o.samples.length : 0,
    conc: fmtSci(o?.targetConc ?? i?.targetConc, 3),
    vol: fmt(o?.targetVolumeUl ?? i?.targetVolumeUl, 1),
  }),
}, 'moles');

const colligative = byMode({
  osmotic: (i, o, t) => t('summaries.colligativeOsmotic', {
    molarity: i.molarity, i: i.i, atm: fmt(o.atm, 4),
  }),
  unknown: (i, o, t) => t('summaries.colligativeUnknown', {
    drop: i.deltaTf, solvent: t(`colligative.solvent_${i.solvent}`), molarMass: fmt(o.molarMass, 2),
  }),
  shift: (i, o, t) => t('summaries.colligativeShift', {
    solvent: t(`colligative.solvent_${i.solvent}`), molality: i.molality,
    deltaTf: fmt(o.deltaTf, 4), freezingPoint: fmt(o.freezingPoint, 3),
  }),
}, 'shift');

const reaction = byMode({
  limiting: (i, o, t) => t('summaries.reactionLimiting', {
    equation: i.equation, limiting: o.limiting ?? '—', extent: fmt(o.extent, 5),
  }),
  formula: (i, o, t) => t('summaries.reactionFormula', {
    formula: o.formula, M: fmt(o.molarMass, 3), n: i.entries?.length ?? 0,
  }),
  balance: (i, o, t) => t('summaries.reactionBalance', { equation: o.equation ?? i.equation }),
  stoichiometry: (i, o, t) => stoichiometry(i, o, t),
  hrms: (i, o, t) => t('summaries.reactionHrms', {
    formula: i.hrmsFormula ?? i.formula ?? '?',
    mono: fmt(o.monoisotopic ?? o.mono, 4),
    avg: fmt(o.averageMass ?? o.avgMw, 4),
  }),
}, 'balance');

/*
 * Biology.
 *
 * The verdict is translated rather than stored, so a history entry recorded in
 * Chinese reads in English after a language switch — the same reason the whole
 * summary is derived rather than persisted.
 */
const bio = byMode({
  nucleic: (i, o, t) => t('summaries.bioNucleic', {
    type: t(`bio.na_${i.naType}`), conc: fmt(o.concNgPerUl, 4), a: i.a260,
  }),
  purity: (i, o, t) => t('summaries.bioPurity', {
    r: o.ratio260280 === null ? '—' : fmt(o.ratio260280, 3),
    verdict: t(`bio.verdict_${o.verdict}`),
  }),
  dilution: (i, o, t) => t('summaries.bioDilution', {
    v: fmt(o.sampleUl, 4), total: fmt(o.totalUl, 1), fold: fmt(o.fold, 3),
  }),
  oligo: (i, o, t) => t('summaries.bioOligo', {
    conc: fmt(o.nmolPerUl, 4), n: (i.sequence ?? '').replace(/[^A-Za-z]/g, '').length,
  }),
  seeding: (i, o, t) => t('summaries.bioSeeding', {
    v: fmt(o.volumeUl, 3), vol: i.cultureVol,
  }),
  doubling: (i, o, t) => t('summaries.bioDoubling', {
    n: fmt(o.doublings, 3),
    // "Never doubled" is Infinity, which would print as "∞ h" in a history
    // line; an em dash says the value does not exist, which is the truth.
    td: o.doublingTimeH === Infinity ? '—' : fmt(o.doublingTimeH, 3),
  }),
  centrifuge: (i, o, t) => t('summaries.bioCentrifuge', {
    rpm: fmt(i.rpm, 0), r: i.radius, rcf: fmtSci(o.rcf, 4),
  }),
  kinetics: (i, o, t) => kineticsSummary(i, o, t),
  ligation: (i, o, t) => {
    const ref = o.rows?.find((r) => r.ratio === 3) ?? o.rows?.[0];
    return t('summaries.bioLigation', {
      vectorBp: fmt(i.vectorBp, 0),
      insertBp: fmt(i.insertBp, 0),
      vectorNg: fmt(i.vectorNg, 2),
      insertNg: ref ? fmt(ref.insertNg, 2) : '?',
    });
  },
  hemo: (i, o, t) => t('summaries.bioHemo', {
    live: fmtSci(o.livePerMl, 4),
    viability: fmt(o.viabilityPct, 1),
  }),
  primerTm: (i, o, t) => primerTm(i, o, t),
  protein: (i, o, t) => (typeof o.concMgMl === 'number' && Number.isFinite(o.concMgMl)
    ? t('summaries.bioProteinConc', {
      conc: fmt(o.concMgMl, 3),
      um: fmt(o.concUm, 2),
      mw: fmt(o.mwKda, 2),
      pi: fmt(o.pI, 2),
    })
    : t('summaries.bioProtein', {
      len: fmt(o.length, 0),
      mw: fmt(o.mwKda, 2),
      pi: fmt(o.pI, 2),
    })),
  qpcr: (i, o, t) => {
    const results = Array.isArray(o.results) ? o.results : [];
    const samples = Array.isArray(i.samples) ? i.samples : [];
    const first = results[0];
    const count = results.length || samples.length;
    const targetPct = Number.isFinite(o.targetEffPct)
      ? o.targetEffPct
      : (Number.isFinite(i.targetEff) ? (i.targetEff - 1) * 100 : null);
    return t('summaries.bioQpcr', {
      n: count,
      name: first?.name || '—',
      fc: first && Number.isFinite(first.pfafflFoldChange) ? fmt(first.pfafflFoldChange, 2) : '?',
      eff: fmt(targetPct, 1),
    });
  },
  gibson: (i, o, t) => {
    const frags = Number.isFinite(o?.totalFragments)
      ? o.totalFragments
      : (Array.isArray(i?.inserts) ? i.inserts.length + 1 : '?');
    const kb = Number.isFinite(o?.assembledLengthBp) ? fmt(o.assembledLengthBp / 1000, 2) : '?';
    const pmol = Number.isFinite(o?.totalPmol) ? fmt(o.totalPmol, 3) : '?';
    return t('summaries.bioGibson', { fragments: frags, kb, pmol });
  },
}, 'nucleic');

/**
 * Both directions report a potential; only the cell mode knows which electrode
 * is which, so the summary names them when they are present.
 */
const electro = byMode({
  cell: (i, o, t) => t('summaries.electroCell', {
    cathode: i.cathode, anode: i.anode, e: fmt(o.e, 4),
  }),
  nernst: (i, o, t) => t('summaries.electroNernst', {
    e0: i.e0, n: i.n, q: i.q, e: fmt(o.e, 4),
  }),
}, 'nernst');

/*
 * The four analysis tabs.
 *
 * Each records only the figures that identify the calculation — a history line
 * is a reminder of what was done, not a transcript. The uncertainty and stats
 * tabs report the headline number with its uncertainty, because that pairing is
 * the whole point of both.
 */
const uncertainty = byMode({
  molarMass: (i, o, t) => t('summaries.uncertaintyMolarMass', {
    formula: i.formula, mass: fmt(o.molarMass, 5), unc: fmt(o.unc, 4),
  }),
  propagate: (i, o, t) => t('summaries.uncertaintyPropagate', {
    value: fmt(o.value, 5), unc: fmt(o.unc, 4),
  }),
  weigh: (i, o, t) => t('summaries.uncertaintyWeigh', {
    conc: fmt(o.conc, 5), unc: fmt(o.unc, 4),
  }),
}, 'propagate');

const stats = (i, o, t) => t('summaries.stats', {
  n: o.n, mean: fmt(o.mean, 5), sd: fmt(o.sd, 5),
});

const analytical = byMode({
  edta: (i, o, t) => t('summaries.analyticalEdta', {
    logK: fmt(o.conditionalLogK, 3), conc: fmt(o.sampleConc, 5),
  }),
  redox: (i, o, t) => t('summaries.analyticalRedox', { potential: fmt(o.potential, 4) }),
  gravimetric: (i, o, t) => t('summaries.analyticalGravimetric', {
    percent: fmt(o.percent, 4), factor: fmt(o.factor, 5),
  }),
  recovery: (i, o, t) => t('summaries.analyticalRecovery', {
    recovery: fmt(o.recovery, 4), mean: fmt(o.mean, 4),
  }),
  lod: (i, o, t) => t('summaries.analyticalLod', {
    lod: fmt(o.lod, 4), loq: fmt(o.loq, 4),
  }),
  chromatography: (i, o, t) => t('summaries.analyticalChromatography', {
    resolution: fmt(o.resolution, 3), plates: fmt(o.plates, 0),
  }),
  /*
   * The preset name comes from the locale dictionary by id, not from a label
   * stored on the record: a label baked into a saved record would keep
   * whatever language it was saved in, so switching to English would leave a
   * Chinese summary in the history list.
   */
  equilibrium: (i, o, t) => t('summaries.analyticalEquilibrium', {
    preset: t(`equilibrium.preset_${o.preset}`),
    species: o.topSpecies, conc: fmtSci(o.topConc, 3), ph: fmt(o.ph, 2),
  }),
  hplcTransfer: (i, o, t) => hplcTransfer(i, o, t),
}, 'edta');

const physical = byMode({
  kinetics: (i, o, t) => t('summaries.physicalKinetics', {
    order: o.order, k: fmt(o.k, 4), r2: fmt(o.r2, 4),
  }),
  arrhenius: (i, o, t) => t('summaries.physicalArrhenius', {
    ea: fmt(o.EaKJ, 4), r2: fmt(o.r2, 4),
  }),
  conductivity: (i, o, t) => t('summaries.physicalConductivity', {
    lambda: fmt(o.lambda, 4), alpha: fmt(o.alpha, 4),
  }),
  thermo: (i, o, t) => t('summaries.physicalThermo', {
    g: fmt(o.deltaG, 4), k: fmt(o.K, 4),
  }),
  phase: (i, o, t) => t('summaries.physicalPhase', {
    temp: fmt(o.eutecticC, 4), x: fmt(o.xA, 3),
  }),
}, 'kinetics');

const hplcTransfer = (i, o, t) => t('summaries.hplcTransfer', {
  l1: fmt(i.L1, 0),
  dc1: fmt(i.dc1, 1),
  dp1: fmt(i.dp1, 1),
  l2: fmt(i.L2, 0),
  dc2: fmt(i.dc2, 1),
  dp2: fmt(i.dp2, 1),
  f2: fmt(o.F2, 3),
  t2: fmt(o.effectiveRunTime2, 2),
  usp: o.usp621Pass ? t('analytical.hplcUspPass') : t('analytical.hplcUspWarn'),
});

const primerTm = (i, o, t) => (o.reverse
  ? t('summaries.primerPair', {
    fwdLen: o.forward?.length ?? '?',
    fwdTm: fmt(o.forward?.tmC, 1),
    revLen: o.reverse.length,
    revTm: fmt(o.reverse.tmC, 1),
    ta: fmt(o.taTaqC, 1),
  })
  : t('summaries.primerSingle', {
    len: o.forward?.length ?? '?',
    tm: fmt(o.forward?.tmC, 1),
    gc: fmt(o.forward?.gcPct, 1),
  }));

const stoichiometry = (i, o, t) => {
  const lim = o.limiting?.name || o.limiting?.formula || i.limiting?.name || i.limiting?.formula || '?';
  const mmol = fmt(o.limiting?.mmol, 2);
  const list = Array.isArray(o.reagents) ? o.reagents : (Array.isArray(i.reagents) ? i.reagents : []);
  const n = list.length;
  return o.product
    ? t('summaries.stoichiometryWithProduct', {
      lim,
      mmol,
      n,
      prodMass: fmt(o.product.theoreticalMassG, 3),
    })
    : t('summaries.stoichiometry', { lim, mmol, n });
};

const kineticsSummary = (i, o, t) => {
  if (i?.mode === 'inhibition') {
    const modelKey = typeof o?.selectedModel === 'string' && o.selectedModel
      ? o.selectedModel
      : (typeof o?.bestModel === 'string' && o.bestModel ? o.bestModel : '');
    const modelName = modelKey ? t(`kinetics.model_${modelKey}`) : '?';
    return t('summaries.kineticsInhibition', {
      model: modelName === `kinetics.model_${modelKey}` ? modelKey : modelName,
      ki: fmt(o?.ki, 4),
      km: fmt(o?.km, 4),
      r2: fmt(o?.r2, 4),
    });
  }
  return t('summaries.bioKinetics', {
    vmax: fmt(o?.vmax, 4), km: fmt(o?.km, 4), r2: fmt(o?.r2, 4),
  });
};

const workflow = (i, o, t) => {
  const presetId = typeof i?.presetId === 'string' && i.presetId ? i.presetId : null;
  const titleKey = presetId ? `workflow.preset.${presetId}.title` : null;
  const translated = titleKey ? t(titleKey) : '';
  const name = translated && translated !== titleKey ? translated : t('tabs.workflow');
  const total = Number.isFinite(o?.totalSteps)
    ? o.totalSteps
    : (Array.isArray(i?.steps) ? i.steps.length : 0);
  const failed = Number.isFinite(o?.failedCount) ? o.failedCount : 0;
  const ok = Math.max(0, total - failed);
  const scale = Number.isFinite(o?.scaleFactor)
    ? fmt(o.scaleFactor, 2)
    : (Number.isFinite(i?.scaleFactor) ? fmt(i.scaleFactor, 2) : '1');
  return t('summaries.workflow', { name, ok, total, scale });
};

/** Every kind the history can hold. Two share one summary: the weigh tab
 *  records a solid as either kind depending on which direction was used. */
const BY_KIND = {
  massForMolarity: weigh,
  stockFromSolid: weigh,
  dilution,
  dilutionSeries: series,
  bufferRecipe: buffer,
  benchRecipe: (inputs) => `${inputs.name ?? ''} · ${fmt(inputs.targetVolumeMl, 4)} mL`,
  phCalc: ph,
  percentSolution: percent,
  titrationCurve: curveByMode,
  reagent,
  spectro,
  lab,
  colligative,
  reaction,
  electro,
  bio,
  kinetics: kineticsSummary,
  chempad: (i) => String(i?.source ?? '').split('\n').find(s => s.trim())?.slice(0,100) || 'ChemPad',
  workflow,
  uncertainty,
  stats,
  analytical,
  physical,
  hplcTransfer,
  primerTm,
  stoichiometry,
};

export function recordSummary(record, t) {
  const kind = record?.kind ?? 'unknown';
  const summary = BY_KIND[kind];
  /*
   * An unknown kind renders as its translated name rather than throwing: a
   * history list that dies on one bad row loses all of them. When even the
   * name is missing — the record came from a hand-edited bundle — the raw kind
   * beats the un-substituted key: `kinds.weigh` on the dashboard read as a
   * crash, `weigh` reads as an unlabeled record.
   */
  if (!summary) {
    const named = t(`kinds.${kind}`);
    return named === `kinds.${kind}` ? kind : named;
  }
  return summary(record?.inputs ?? {}, record?.outputs ?? {}, t);
}
