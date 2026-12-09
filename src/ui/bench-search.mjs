import MiniSearch from 'minisearch';
import { TAB_ALIASES, entryHaystack } from './quick-jump.mjs';
import { recordSummary } from './summaries.mjs';

const han = /^\p{Script=Han}+$/u;

function tokenize(text) {
  const words = String(text).normalize('NFKC').replace(/(\p{Script=Han}+)/gu, ' $1 ').match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.flatMap((word) => {
    if (!han.test(word) || word.length === 1) return [word];
    const symbols = Array.from(word);
    return [word, ...symbols, ...symbols.slice(1).map((symbol, i) => symbols[i] + symbol)];
  });
}

export function makeBenchSearch({ tabs, entries, groups, inventory, recipes }, t) {
  const names = new Map(groups.map(({ id, name }) => [id, name]));
  const docs = new Map();
  const put = (kind, recordId, title, context, item) => {
    if (typeof recordId !== 'string') return;
    const id = `${kind}:${recordId}`;
    docs.set(id, { id, kind, recordId, title, context, item });
  };
  for (const { id } of tabs) put('tab', id, t(`tabs.${id}`), `${id} ${String(TAB_ALIASES[id] ?? '')}`, null);
  if (tabs.some((tab) => tab.id === 'convert')) {
    put('tool', 'centrifuge', t('moat.centrifuge'), 'centrifuge rotor rpm rcf 离心 相对离心力 转子 转速', null);
    put('tool', 'normality', t('moat.normality'), 'normality molarity equivalent eq 当量浓度 摩尔浓度 中和', null);
  }
  for (const entry of entries) {
    try {
      const summary = recordSummary(entry, t);
      put('history', entry.id, summary, [...entryHaystack(entry, summary), names.get(entry.groupId) ?? ''].join(' '), entry);
    } catch { /* A malformed history entry should not prevent searching the rest. */ }
  }
  for (const item of inventory) put('inventory', item.id, item.name, [item.formula, item.lot, item.location, item.stockConc].join(' '), item);
  for (const item of recipes) {
    if (!item || typeof item !== 'object') continue;
    const title = item.nameKey ? t(item.nameKey) : item.name;
    const ingredients = item.type === 'mixture' ? item.components : item.ingredients;
    put('recipe', item.id, title, (Array.isArray(ingredients) ? ingredients : []).map((entry) => `${entry?.name ?? ''} ${entry?.formula ?? ''}`).join(' '), item);
  }
  const index = new MiniSearch({ fields: ['title', 'context'], tokenize });
  index.addAll([...docs.values()]);
  return (query) => index.search(query, {
    prefix: true, fuzzy: (term) => term.length >= 4 && !han.test(term) ? 0.22 : false,
    boost: { title: 3, context: 1 },
  }).map(({ id }) => docs.get(id));
}
