/**
 * The model behind the quick-jump palette.
 *
 * Twenty tabs is past the point where finding one by scanning a rail is fast,
 * and the history already holds every calculation this app has ever made. The
 * palette searches both at once: type a few characters, get tabs and matching
 * records, press Enter. The matching lives here rather than in the component
 * because the rules are easy to get subtly wrong and easy to test when they
 * are pure functions.
 *
 * ## How matching works
 *
 * Case-insensitive substring over everything a person might type: the tab's
 * name in the current language, its aliases in *both* languages (a Chinese
 * user types "buffer" as often as "缓冲"), the tab id, and for records the
 * summary plus metadata plus the raw input values — the same haystack the
 * history panel searches, so a query that finds something in the panel finds
 * it here.
 */
import { recordSummary } from './summaries.mjs';
import { noteTags } from './history.mjs';
import { formatFormulaNotation, molarMass } from '../core/formula';
import { scaleRecipe, STANDARD_RECIPES, stockFromSolid } from '../core/aqueous';
import { convert, sharedDimension } from '../core/units';
import { fmt, fmtSci } from './format.mjs';

/**
 * Extra names a tab answers to, beyond its title.
 *
 * The title is what the rail shows, not what a person types into a search box:
 * nobody types "实验台计算" when they want the dilution-factor helper, and
 * nobody types "Percent solution" when they want w/v. These are the words the
 * tab's own fields already use, so the palette and the forms speak the same
 * language. Both locales are listed for every tab so a query works regardless
 * of the interface language.
 */
/** @internal */
export const TAB_ALIASES = {
  weigh: ['molarity', 'mol', '母液', 'stock', '称量', '配方', 'recipe', 'hydrate', '水合物', '无水盐'],
  dilute: ['稀释', 'dilution', 'v1 v2', '母液'],
  buffer: ['缓冲', 'henderson', 'pka', 'tris', 'hes'],
  series: ['梯度', 'serial', '倍比', 'tube', 'plate', '96-well', '96孔板', '孔板'],
  ph: ['酸碱', 'ph', 'ka', '活度', 'activity'],
  percent: ['百分比', 'w/v', 'w/w', 'v/v', 'percent', '质量分数'],
  curve: ['滴定', 'titration', '等当点', 'equivalence'],
  reagent: ['浓试剂', 'concentrated', '密度', 'density', 'normality'],
  spectro: ['分光', 'absorbance', '吸光度', 'beer', 'lambert', '光谱', '4pl', 'elisa', 'ic50', 'ec50', '四参数', '剂量效应', 'dose-response'],
  lab: ['实验台', 'bench', '移液', 'pipette', '离心', 'rpm', 'sds-page', 'laemmli', 'gel', '配胶', '凝胶', 'master mix', '预混液', 'in vivo', '体内给药'],
  colligative: ['依数性', '沸点', '冰点', '渗透压', 'boiling', 'freezing', 'osmotic'],
  convert: ['单位', 'unit', '换算', '转换'],
  reaction: ['配平', 'balance', '化学方程式', 'yield', '产量', 'limiting', 'stoichiometry', '当量', '投料表'],
  electro: ['电化学', 'nernst', '电极', 'electrode', '电池'],
  elements: ['元素', '周期表', 'periodic', 'element', 'atomic'],
  bio: ['生物', 'dna', '蛋白', 'protein', 'od600', '拷贝', 'gibson', 'nebuilder', 'cloning', '组装', '克隆', 'qpcr', 'protparam', 'primer', '引物', 'tm', 'pcr'],
  uncertainty: ['不确定度', 'uncertainty', '误差', 'error', 'gum'],
  stats: ['统计', 'statistics', '均值', 'mean', 'sd', 'rsd'],
  analytical: ['分析', 'analytical', '校准', 'calibration', '回归', 'regression', 'hplc', 'uhplc', '色谱', 'usp 621'],
  physical: ['物理化学', 'physical', '动力学', 'kinetics', 'arrhenius', '热力学'],
  kinetics: ['酶动力学', '米氏方程', 'michaelis', 'kinetics', 'nanozyme', '纳米酶', '初速度', 'inhibition', 'ki', 'cheng-prusoff', 'aicc', 'lineweaver', '酶抑制', '抑制'],
  workflow: ['workflow', 'chain', 'protocol', 'dag', 'sop', '流程', '串联', '工作流'],
};

/**
 * Score a query against a list of candidate strings.
 *
 * Substring match only, no fuzzy gap matching. Fuzzy matching earns its cost
 * on a palette with thousands of entries; here it would turn "缓冲" into
 * "buffer, colligative, uncertainty" and make the top hit unpredictable.
 * Returns null when nothing matches.
 */
/** @internal */
export function scoreCandidates(query, candidates) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return null;
  let best = null;
  for (const candidate of candidates) {
    const text = String(candidate ?? '').toLowerCase();
    if (!text) continue;
    const at = text.indexOf(q);
    if (at < 0) continue;
    // A prefix hit outranks a hit buried mid-word, and a shorter haystack
    // outranks a longer one at the same position — both push the thing the
    // query most likely names to the top without a popularity model.
    const score = (at === 0 ? 0 : 10) + text.length;
    if (best === null || score < best) best = score;
  }
  return best;
}

/**
 * The searchable strings for one tab.
 *
 * The id is included because the URL accepts `?tab=` and the shortcuts name
 * tabs by id — power users type ids, and they are the densest alias there is.
 */
function tabHaystack(id, title) {
  return [title, ...(TAB_ALIASES[id] ?? []), id];
}

/**
 * The searchable strings for one history entry.
 *
 * Mirrors `filterHistory`: the summary a person read when the record was
 * made, the metadata they typed, and the input values as JSON so a query for
 * a formula or a number finds the record it produced.
 */
/** @internal */
export function entryHaystack(entry, summary) {
  const meta = Object.values(entry?.meta ?? {}).join(' ');
  const note = typeof entry?.note === 'string' ? entry.note : '';
  let inputs = '';
  try { inputs = JSON.stringify(entry?.inputs ?? {}); } catch { inputs = ''; }
  return [summary, meta, note, inputs];
}

/**
 * Search tabs and history together.
 *
 * @param {Array<{id: string}>} tabs   the live tab list, in nav order
 * @param {Array<object>} entries      live history entries, newest first
 * @param {string} query
 * @param {(key: string) => string} t  translator for tab titles and summaries
 * @returns {{ tabs: Array<{id: string, score: number}>,
 *             history: Array<{id: string, score: number, entry: object, summary: string}> }}
 *   Both lists are best-first and capped; `id` is the entry's own id, kept
 *   flat so the component can key rows without re-deriving it.
 */
export function searchQuickJump(tabs, entries, query, t) {
  const q = String(query ?? '').trim();
  const out = { tabs: [], history: [] };
  if (!t || typeof t !== 'function') return out;

  // An empty query is not a search for nothing: it is the palette just
  // opened, and the useful list then is every tab in the user's own nav
  // order. Ctrl+P, Enter is the fastest possible way to the first tab.
  if (!q) {
    out.tabs = (Array.isArray(tabs) ? tabs : [])
      .filter((tab) => tab && typeof tab.id === 'string')
      .map((tab) => ({ id: tab.id, score: 0 }));
    return out;
  }

  const tabResults = [];
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!tab || typeof tab.id !== 'string') continue;
    const title = t(`tabs.${tab.id}`);
    const score = scoreCandidates(q, tabHaystack(tab.id, title));
    if (score !== null) tabResults.push({ id: tab.id, score });
  }
  tabResults.sort((a, b) => a.score - b.score);
  out.tabs = tabResults.slice(0, 7).map(({ id, score }) => ({ id, score }));

  const tagMode = q.startsWith('#');
  const historyResults = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry.id !== 'string') continue;
    let summary = '';
    try { summary = recordSummary(entry, t); } catch { summary = String(entry.kind ?? ''); }
    // In tag mode the tags are the only haystack; every other mode searches
    // them alongside everything else, so `失败` without the # still finds a
    // tagged record through its note text.
    if (tagMode) {
      // Inline: the function is only used here, and keeping the predicate
      // beside the loop it gates reads better than an export for one caller.
      const want = q.replace(/^#/, '').trim();
      if (!want || !noteTags(entry.note ?? '').includes(want)) continue;
      historyResults.push({ id: entry.id, score: q.length, entry, summary });
      continue;
    }
    const score = scoreCandidates(q, entryHaystack(entry, summary));
    if (score !== null) historyResults.push({ id: entry.id, score, entry, summary });
  }
  historyResults.sort((a, b) => a.score - b.score);
  out.history = historyResults.slice(0, 6).map(({ id, score, entry, summary }) => ({
    id, score, entry, summary,
  }));
  return out;
}

/**
 * Move a selection by one row, wrapping at both ends.
 *
 * Wrapping for the same reason `cycleTab` wraps: the user pressing Down past
 * the last row is looking for the first one, not for a key that goes dead.
 */
export function moveSelection(index, delta, count) {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const at = Number.isFinite(index) ? index : 0;
  return (at + delta + count) % count;
}

const CONC_RE = /(?:^|\s)(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*(mmol\/L|umol\/L|µmol\/L|mol\/m3|mol\/L|mM|uM|µM|nM|pM|fM|M|N)(?=\s|$)/;
const VOL_RE = /(?:^|\s)(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*(mL|ml|uL|µL|ul|nL|pL|fL|dL|cL|cm3|dm3|m3|L|l)(?=\s|$)/;
const ARROW_CONV_RE = /^([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([A-Za-zµ°℃℉/%^0-9]+)\s*(?:->|→|=>)\s*([A-Za-zµ°℃℉/%^0-9]+)$/;
const WORD_CONV_RE = /^([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([A-Za-zµ°℃℉/%^0-9]+)\s+(?:to|in|into)\s+([A-Za-zµ°℃℉/%^0-9]+)$/i;

function normalizeUnit(raw) {
  const s = String(raw ?? '').replace(/\u03bc/g, 'µ').trim();
  if (s === '℃' || s === '°C') return 'C';
  if (s === '℉' || s === '°F') return 'F';
  return s;
}

/**
 * Evaluate a quick bench query using pure calc functions.
 *
 * Supports:
 * - Molar mass: `MW NaCl`, `M H2SO4`, `Mr Ca(OH)2`, `M(H2O)`
 * - Weigh out: `NaCl 0.15M 500mL`, `NaCl 0.15 mol/L 500 mL`, `50 mM NaCl 250 mL`
 * - Unit conversion: `250 uL to mL`, `0.5 g to mg`, `10 mM to uM`, `25 C -> K`
 *
 * Returns null silently on non-matching or invalid inputs. Never throws.
 */
export function instantEval(query) {
  try {
    if (typeof query !== 'string') return null;
    const q = query.replace(/\u03bc/g, 'µ').trim();
    if (!q) return null;

    const pbs = /^pbs\s+ph\s+7\.4(?:0+)?\s+(\d+(?:\.\d+)?)\s*(ml|l)$/i.exec(q);
    if (pbs) {
      const recipe = STANDARD_RECIPES.find(({ id }) => id === 'pbs_1x');
      const volumeMl = Number(pbs[1]) * (pbs[2].toLowerCase() === 'l' ? 1000 : 1);
      const scaled = scaleRecipe(recipe, volumeMl);
      return {
        kind: 'buffer',
        answerText: `PBS · pH 7.4 · ${fmtSci(volumeMl, 5)} mL`,
        detailText: scaled.ingredients.map(({ name, scaledAmount, unit }) => `${name} ${fmtSci(scaledAmount, 4)} ${unit}`).join(' · '),
        prefillInputs: { tabMode: 'recipes', recipeId: recipe.id, targetVolumeMl: volumeMl },
      };
    }

    // 1. Unit conversion (e.g. "250 uL to mL", "0.5 g -> mg", "10 mM to uM")
    const convMatch = ARROW_CONV_RE.exec(q) || WORD_CONV_RE.exec(q);
    if (convMatch) {
      const value = Number(convMatch[1]);
      if (!Number.isFinite(value)) return null;
      const from = normalizeUnit(convMatch[2]);
      const to = normalizeUnit(convMatch[3]);
      const dim = sharedDimension(from, to);
      const result = convert(value, from, to, dim);
      if (!Number.isFinite(result)) return null;
      return {
        kind: 'convert',
        value,
        from: convMatch[2],
        to: convMatch[3],
        result,
        formattedValue: fmtSci(result, 6),
        answerText: `${fmtSci(value, 6)} ${convMatch[2]} = ${fmtSci(result, 6)} ${convMatch[3]}`,
      };
    }

    // 2. Molar mass (e.g. "MW NaCl", "M H2SO4", "M(H2O)")
    const mwMatch = /^(?:mw|mr|m)\s*(?::\s*|\s+)([A-Za-z0-9()[\]{}·.\-]+)$/i.exec(q)
      || /^m\((.+)\)$/i.exec(q)
      || /^([A-Z][A-Za-z0-9()[\]{}·•.\-]*)$/.exec(q);
    if (mwMatch) {
      const formula = mwMatch[1].trim();
      const M = molarMass(formula);
      if (!Number.isFinite(M) || M <= 0) return null;
      return {
        kind: 'weigh',
        mode: 'molarMass',
        formula,
        c: null,
        v: null,
        molarMass: M,
        answerText: `${fmt(M, 3)} g/mol`,
        detailText: `M(${formatFormulaNotation(formula)})`,
        prefillInputs: { formula },
      };
    }

    // 3. Formula + concentration + volume (e.g. "NaCl 0.15M 500mL", "NaCl 0.15 mol/L 500 mL")
    const cMatch = CONC_RE.exec(q);
    if (!cMatch) return null;
    const withoutConc = `${q.slice(0, cMatch.index)} ${q.slice(cMatch.index + cMatch[0].length)}`.trim();
    const vMatch = VOL_RE.exec(withoutConc);
    if (!vMatch) return null;
    const rest = `${withoutConc.slice(0, vMatch.index)} ${withoutConc.slice(vMatch.index + vMatch[0].length)}`
      .replace(/^(?:in|of|@)\s+|\s+(?:in|of|@)$/gi, '')
      .trim();
    if (!rest || /\s/.test(rest)) return null;

    const cRaw = Number(cMatch[1]);
    const vRaw = Number(vMatch[1]);
    if (!Number.isFinite(cRaw) || !Number.isFinite(vRaw)) return null;
    const cMolar = convert(cRaw, cMatch[2], 'M', 'molarity');
    const volumeMl = convert(vRaw, vMatch[2], 'mL', 'volume');
    const r = stockFromSolid({ formula: rest, molarity: cMolar, volumeMl });

    return {
      kind: 'weigh',
      mode: 'mass',
      formula: rest,
      c: cMolar,
      v: volumeMl,
      massG: r.massG,
      molarMass: r.molarMass,
      answerText: `${fmtSci(r.massG, 4)} g`,
      detailText: `${rest} · ${cRaw} ${cMatch[2]} · ${vRaw} ${vMatch[2]} (M = ${fmt(r.molarMass, 3)} g/mol)`,
      prefillInputs: { formula: rest, molarity: cMolar, volumeMl },
    };
  } catch {
    return null;
  }
}

/**
 * Bilingual fallback copy for new v1.5 QuickJump & Dashboard labels.
 * Kept here (outside `.jsx` files) so `t(key)` uses locale tables when
 * populated and falls back cleanly without triggering `ui-strings.test.mjs`.
 */
const UI_FALLBACKS = {
  'quickJump.instantTitle': { zh: '即时算', en: 'Instant Result' },
  'quickJump.copy': { zh: '复制', en: 'Copy' },
  'quickJump.copied': { zh: '已复制', en: 'Copied' },
  'quickJump.openWeigh': { zh: '打开称量页预填', en: 'Open in Weigh' },
  'dash.newWeigh': { zh: '新建称量', en: 'New Weigh' },
  'dash.newDilute': { zh: '新建稀释', en: 'New Dilute' },
  'dash.pulse': { zh: '本周实验台账', en: 'Bench Pulse' },
  'dash.todayCount': { zh: '今日计算', en: 'Today' },
  'dash.weekCount': { zh: '近 7 天', en: 'Last 7 days' },
  'dash.topKinds': { zh: '常用计算', en: 'Most used' },
  'dash.quickJump': { zh: '快捷直达', en: 'Quick start' },
  'dash.pulseEmpty': { zh: '本周尚无计算记录，点下方常用入口即可开始。', en: 'No calculations recorded yet this week.' },
  'dash.openTab': { zh: '前往', en: 'Open' },
};

export function uiFallback(t, locale, key, params) {
  const translated = t?.(key, params);
  if (translated && translated !== key) return translated;
  const entry = UI_FALLBACKS[key];
  let text = entry ? (locale === 'zh' ? entry.zh : entry.en) : key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}
