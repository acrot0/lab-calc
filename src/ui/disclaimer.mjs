/**
 * Educational-use notice.
 *
 * This is not legal boilerplate bolted on at the end. A solution calculator
 * that looks authoritative but models an ideal solution will be trusted further
 * than it deserves. Someone who prepares a reagent from it without checking has
 * been misled by the interface, and the interface is ours.
 *
 * So the notice names the specific limitations rather than gesturing at
 * "limitations". A user who knows what is missing can decide when the number is
 * good enough; a user told only "use at your own risk" learns nothing.
 *
 * It also has to stay true in the other direction. The buffer module now does
 * correct for activity, temperature, and ionic strength, so a notice still
 * claiming those are ignored would understate the tool — and, worse, would teach
 * the user to distrust a number that is in fact better than they think. The
 * points below therefore separate "corrected" from "never modelled", and the
 * split has to be revisited whenever a tab moves between the two columns.
 * `test/disclaimer.test.mjs` pins the split.
 *
 * The acknowledgement is stored so the notice does not have to be dismissed on
 * every visit — a notice people click past without reading is worse than none,
 * because it manufactures consent.
 */

const ACK_KEY = 'lab-calc.disclaimer-ack.v1';

/** The substantive points, each in both languages. */
export const DISCLAIMER_POINTS = [
  {
    titleZh: '仅供教学与学习',
    titleEn: 'Educational use only',
    zh: '本工具用于教学演示与日常学习，帮助理解溶液配制的计算过程。它不是经过验证的分析软件。',
    en: 'This tool exists for teaching and study — to make the arithmetic of solution preparation legible. It is not validated analytical software.',
  },
  {
    titleZh: '不可用于临床、诊断或生产',
    titleEn: 'Not for clinical, diagnostic, or production use',
    zh: '请勿将计算结果用于临床诊断、患者诊疗、检验报告、药品生产、质量控制或任何有法规要求的场景。这些场景必须使用经过验证并受控的软件。',
    en: 'Do not use these results for patient care, clinical testing, pharmaceutical manufacturing, quality control, or any regulated setting. Those require validated and controlled software.',
  },
  {
    titleZh: '模型是简化的',
    titleEn: 'The model is simplified',
    /*
     * Which tabs correct for activity, stated as a list rather than as "the
     * buffer tab and not the others".
     *
     * The earlier wording was true when only the buffer tab corrected, and
     * became false the moment the pH tab did — in the one place a user is most
     * likely to read carefully, and the one place the README's equivalent claim
     * was already being corrected. A list of tabs goes stale the same way, so
     * it names the criterion too: a preparation answers "how much do I weigh
     * out", and activity does not change a mass.
     */
    zh: '缓冲液、pH 计算与浓试剂三页已校正活度系数、温度对 pKa 的影响与离子强度（Davies 方程，在 I ≤ 0.5 mol/L 内可靠；超出范围时页面会标注）。溶液配制、稀释等按配制量回答的页面仍按理想溶液处理——活度不影响称多少克。所有页面都不考虑 CO₂ 溶解、溶剂体积收缩、杂质与络合平衡。滴定曲线在等当点附近为近似值。',
    en: 'The buffer, pH and concentrated-reagent tabs correct for activity coefficients, the temperature dependence of pKa, and ionic strength (Davies equation, reliable to I ≤ 0.5 mol/L; the tab says so when it is exceeded). Tabs that answer with a preparation amount — weighing, dilution — still treat solutions as ideal, because activity does not change a mass. No tab models dissolved CO₂, volume contraction on mixing, impurities, or complexation equilibria. Titration curves are approximate near an equivalence point.',
  },
  {
    titleZh: '请自行核对结果',
    titleEn: 'Verify results yourself',
    zh: '在用于任何实际配制前，请与教材、药典、试剂说明书或经核实的来源对照并核对结果。配液前请确认计算所用数据与手上试剂的实际情况相符。',
    en: 'Before preparing anything, check the result against a textbook, a pharmacopoeia, a reagent certificate, or another trusted source — and against the actual reagent you have on the bench.',
  },
  {
    /*
     * The ± is new, and a spreadsheet is the artefact most likely to lose it.
     *
     * A cell holds `14.61`; the uncertainty that says the fourth digit is not
     * real lives in the panel that produced it, and the file travels without
     * the panel. Someone averaging a column six months later has no way to know
     * the numbers carry a ± at all. So the export states what the instrument
     * terms cover and — more importantly — what they do not.
     *
     * Kept out of the in-app notice: it is about the export, and the notice is
     * about the app.
     */
    titleZh: '结果带不确定度',
    titleEn: 'Results carry an uncertainty',
    zh: '七个页签的结果带 ± 与不确定度预算（称量配制、稀释、分光光度、滴定曲线、生物、百分比配制、浓试剂）。它只涵盖仪器本身：玻璃器皿允差（ISO 1042 / ASTM E288、ISO 648 / ASTM E969）、天平分度值与线性、光度计准确度、比色皿光程。手法、试剂纯度、吸湿性、样品本身的稀释或称量都不在内——真实的不确定度通常比这个大。',
    en: 'Seven tabs report a ± and a budget: weighing, dilution, spectrophotometry, titration curve, molecular biology, percent solutions, concentrated reagents. It covers the instruments only — glassware tolerances (ISO 1042 / ASTM E288, ISO 648 / ASTM E969), balance readability and linearity, photometer accuracy, cuvette path length. Operator technique, reagent purity, hygroscopicity, and any dilution or weighing that produced the sample are not in it, so the real uncertainty is usually larger.',
  },
  {
    /*
     * Where the records live, and when they stop living there.
     *
     * This is the one disclaimer that is not about the arithmetic. The app's
     * promise is 「每次计算自动留存」 — and it is kept in `localStorage`, which
     * the browser may clear for reasons that have nothing to do with this app:
     * a full disk, a privacy sweep, "clear browsing data".
     *
     * The iOS line is the specific one. WebKit's ITP deletes **all**
     * script-writable storage — localStorage, IndexedDB, service worker and
     * cache — after seven days without user interaction, and
     * `navigator.storage.persist()` does **not** exempt it; WebKit rejected the
     * change that would have made it. A web app added to the home screen is
     * exempt, which is why the sentence ends by pointing at the install.
     *
     * Written as a fact about storage rather than as a warning, because that is
     * what it is: the fix is a habit (export a backup), not a defect the user
     * can do anything else about.
     */
    titleZh: '记录存在本机，请自行备份',
    titleEn: 'Records are stored locally — back them up',
    zh: '所有记录存在这台设备上，不上传任何服务器。清理浏览器数据、使用无痕模式或磁盘空间不足时，浏览器可能清除它们，本应用无法阻止。请定期用「导出 → JSON 备份」存一份到别处。iOS 上另有系统限制：超过 7 天不打开，系统会自动清除网页数据 —— 请先把本应用添加到主屏幕再使用。',
    en: 'Everything is stored on this device; nothing is uploaded. Clearing browsing data, using a private window, or running out of disk space can make the browser erase it, and this app cannot prevent that. Export a JSON backup to somewhere else from time to time. On iOS there is a further limit: after seven days without opening the app, the system clears web data — add the app to your home screen before you rely on it.',
  },
];

function readFlag(store) {
  try {
    return store?.getItem(ACK_KEY) === '1';
  } catch {
    // A store that throws is a store we cannot trust to remember. Failing
    // toward "not acknowledged" re-shows the notice, which is the safe side.
    return false;
  }
}

/** @internal */
export function hasAcknowledged(store) {
  return readFlag(store);
}

/** @internal */
export function acknowledge(store) {
  try {
    store?.setItem(ACK_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

/** @internal */
export function resetAcknowledgement(store) {
  try {
    store?.removeItem(ACK_KEY);
    return true;
  } catch {
    return false;
  }
}
