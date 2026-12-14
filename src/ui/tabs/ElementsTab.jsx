import words from '../locales/instruments/ElementsTab.mjs';
import { useState, useMemo, useCallback } from 'react';
import { ELEMENTS, elementBySymbol, categoryOf, blockOf, periodOf, isFBlock, ELEMENT_CATEGORIES } from '../../core/elements';
import { ELEMENT_CATEGORY_COLOR, BLOCK_COLOR, CIVIDIS } from '../palette.mjs';
import { PhaseControl, phaseAt, PHASE_COLORS } from '../components/PhaseControl.jsx';
import PeriodicGrid from '../components/PeriodicGrid.jsx';
import ElementScatter from '../components/ElementScatter.jsx';
import IsotopeLens from '../components/IsotopeLens.jsx';
import { electronConfig } from '../../core/elements';
import { propertiesOf } from '../../core/elements';
import { fmt, fmtSci } from '../format.mjs';
import {
  COLOR_PROPERTIES, NUMERIC_KEYS, rangeOf, fitTicks,
} from '../heat.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import ElementCompare from '../components/ElementCompare.jsx';
import ElementDetail from '../components/ElementDetail.jsx';
import Molecule from '../components/Molecule.jsx';
import { WorkbenchPanel } from '../primitives';
const COLOR_BY = ['category', 'block', 'state', ...NUMERIC_KEYS];

const BLOCKS = ['s', 'p', 'd', 'f'];

const STATE_ORDER = ['solid', 'liquid', 'gas', 'unknown'];

const MAX_COMPARE = 4;
export default function ElementsTab({ theme = 'dark' }) {
  const { t, locale } = useI18n();
  const [colorBy, setColorBy] = useState('category');
  const [tempK, setTempK] = useState(298.15);
  const [selected, setSelected] = useState(() => elementBySymbol('Na'));
  const [query, setQuery] = useState('');
  const [compare, setCompare] = useState([]);
  // A SMILES string the user types to see the structure drawn. Kept separate
  // from the element selection: the two are different questions ("what is this
  // element" vs "what is this molecule") and sharing one input would make
  // selecting an element wipe a half-typed structure.
  const [smiles, setSmiles] = useState('');
  const [full, setFull] = useState(false);

  const [scatter,setScatter] = useState(false);
  const toggleCompare = useCallback((symbol) => {
    setCompare((prev) => {
      if (prev.includes(symbol)) return prev.filter((s) => s !== symbol);
      if (prev.length >= MAX_COMPARE) { setFull(true); return prev; }
      setFull(false);
      return [...prev, symbol];
    });
  }, []);
  const ranges = useMemo(() => {
    const out = {};
    // `propertiesOf` is keyed by atomic number, so it takes a number — passing
    // the element object yields null for every PubChem-backed property, which
    // silently collapses the range to the empty fallback and shades the table
    // on raw values instead of on the ramp.
    for (const key of NUMERIC_KEYS) out[key] = rangeOf(ELEMENTS, (e) => propertiesOf(e.number), key);
    return out;
  }, []);

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return null;
    return new Set(
      ELEMENTS.filter((e) => {
        const cat = categoryOf(e);
        return e.symbol.toLowerCase().includes(q)
          || e.name.toLowerCase().includes(q)
          || e.zh.includes(query.trim())
          || String(e.number) === q
          // "卤素" or "halogen" lists the family, which is how the table is
          // usually queried — by group rather than by one element.
          || t(`elements.cat_${cat}`).toLowerCase().includes(q)
          || cat.toLowerCase().includes(q)
          || t(`elements.block_${blockOf(e)}`).toLowerCase().includes(q);
      }).map((e) => e.symbol),
    );
  }, [query, t]);

  const stateCounts = useMemo(() => {
    const counts = { solid: 0, liquid: 0, gas: 0, unknown: 0 };
    for (const el of ELEMENTS) {
      counts[phaseAt(propertiesOf(el.number), tempK)] += 1;
    }
    return counts;
  }, [tempK]);

  const stateLabel = (st) => ({
    solid: t('elements.state_solid'),
    liquid: t('elements.state_liquid'),
    gas: t('elements.state_gas'),
    unknown: t('elements.state_unknown'),
  })[st];

  // Both live in the data module: the drawing row is not the chemical period,
  // and the f-block's group numbers are layout coordinates rather than chemistry.
  const chemPeriod = selected ? periodOf(selected) : null;
  const onDetachedRow = selected ? isFBlock(selected) : false;
  const cfg = selected ? electronConfig(selected.number) : null;
  const props = selected ? propertiesOf(selected.number) : null;

  return (
    <WorkbenchPanel className="is-elements">
      <div className="row">
        <div className="field">
          <label htmlFor="el-color">{t('elements.colorBy')}</label>
          <select id="el-color" value={colorBy} onChange={(e) => setColorBy(e.target.value)}>
            {COLOR_BY.map((k) => (
              <option key={k} value={k}>
                {k === 'state'
                  ? t('elements.by_state')
                  : t(`elements.by_${k}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="el-search">{t('elements.search')}</label>
          <input
            id="el-search"
            type="search"
            value={query}
            placeholder={t('elements.searchPlaceholder')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>


      <div className="sp-tools">
        <button type="button" aria-pressed={!scatter} onClick={()=>setScatter(false)}>{words.periodicTable[locale==='zh' ? 0 : 1]}</button>
        <button type="button" aria-pressed={scatter} onClick={()=>setScatter(true)}>{words.correlation[locale==='zh' ? 0 : 1]}</button>
        <button type="button" aria-pressed={!scatter && colorBy==='state'} onClick={()=>{setScatter(false);setColorBy('state');}}>{t('elements.by_state')}</button>
      </div>
      {colorBy==='state' && !scatter && <PhaseControl tempK={tempK} setTempK={setTempK}/>}
      {!scatter && (
      <div className="legend" aria-hidden="true">
        {colorBy === 'category' && ELEMENT_CATEGORIES.map((c) => (
          <span className="legend-item" key={c}>
            <span className="legend-sw" style={{ background: ELEMENT_CATEGORY_COLOR[c] }} />
            {t(`elements.cat_${c}`)}
          </span>
        ))}
        {colorBy === 'block' && BLOCKS.map((b) => (
          <span className="legend-item" key={b}>
            <span className="legend-sw" style={{ background: BLOCK_COLOR[b] }} />
            {t(`elements.block_${b}`)}
          </span>
        ))}
        {colorBy === 'state' && STATE_ORDER.map((st) => (
          <span className="legend-item" key={st}>
            <span
              className="legend-sw"
              style={st === 'unknown'
                ? { background: 'transparent', border: '1px solid var(--border-strong)' }
                : { background: PHASE_COLORS[st] }}
            />
            {`${stateLabel(st)} (${stateCounts[st]})`}
          </span>
        ))}
        {NUMERIC_KEYS.includes(colorBy) && (() => {
          const r = ranges[colorBy];
          const fmtTick = (v) => (r.log ? fmtSci(v, 3) : fmt(v, 3));
          /*
           * Both ends of a six-decade ramp is not a scale. Density spans
           * 8.99e-5 to 22.57, and a reader who sees only those two numbers
           * cannot tell whether 1 g/cm³ sits a third of the way along or at
           * the far edge. The intermediates come from the same module that
           * chose the scale, so a log range is labelled with powers of ten and
           * a linear one with round numbers — and a tick that would land on
           * its neighbour is thinned rather than overprinted.
           */
          const ticks = fitTicks(r);
          return (
            <>
              {/* The ramp is drawn from the same palette the cells use, so the
                  legend cannot show a scale the table does not follow. It was a
                  hand-written rainbow gradient in CSS until the ramp changed to
                  cividis and the two silently disagreed. */}
              <span className="legend-track">
                <span
                  className="legend-ramp"
                  style={{ background: `linear-gradient(90deg, ${CIVIDIS.join(', ')})` }}
                />
                {ticks.map((tk, i) => (
                  <span
                    className="legend-tick"
                    key={tk.value}
                    style={{ left: `${tk.pos * 100}%` }}
                    data-first={i === 0 ? '' : undefined}
                    data-last={i === ticks.length - 1 ? '' : undefined}
                  >
                    {fmtTick(tk.value)}
                  </span>
                ))}
              </span>
              {/* Only properties that have a unit get one. A missing key
                  would render as the raw key name, which is worse than no
                  unit at all — it looks like a bug in the table. */}
              {COLOR_PROPERTIES[colorBy].unit !== '' && (
                <span className="legend-item legend-unit">
                  {t(`elements.unit_${colorBy}`)}
                </span>
              )}
              {/* A logarithmic scale has to say so. The same three colours
                  cover a factor of 6 or a factor of 250,000, and only the
                  label distinguishes them. */}
              {r.log && <span className="legend-item legend-unit">{t('elements.logScale')}</span>}
              {/* How much of the table the scale actually covers. Density is
                  measured for 96 of 118; an unlabelled ramp would read as if
                  it covered all of them. */}
              {r.count < ELEMENTS.length && (
                <span className="legend-item legend-unit">
                  {t('elements.coverage', { count: r.count, total: ELEMENTS.length })}
                </span>
              )}
            </>
          );
        })()}
      </div>
      )}
      <div className="row">
        <div className="field">
          <label htmlFor="el-smiles">{t('molecule.input')}</label>
          <input
            id="el-smiles"
            type="text"
            value={smiles}
            placeholder={t('molecule.placeholder')}
            spellCheck="false"
            autoComplete="off"
            onChange={(e) => setSmiles(e.target.value)}
          />
        </div>
      </div>
      {smiles.trim() !== '' && (
        <Molecule smiles={smiles.trim()} theme={theme} size={320} />
      )}

      <div className="elt-layout">
        {scatter ? <ElementScatter selected={selected} onSelect={setSelected} matched={matched}/> :
          <PeriodicGrid {...{matched,colorBy,compare,toggleCompare,selected,setSelected,tempK,ranges,stateLabel}}/>}
      {full && <div className="msg warn">{t('elements.compareFull')}</div>}
      {compare.length >= 2 && (
        <ElementCompare
          symbols={compare}
          theme={theme}
          onRemove={(s) => { setFull(false); toggleCompare(s); }}
        />
      )}
      {compare.length === 1 && <div className="hint">{t('elements.compareNeed')}</div>}

      {matched && matched.size === 0 && (
        <div className="hint">{t('elements.noMatch', { query })}</div>
      )}
      {matched && matched.size > 0 && (
        <div className="hint">{t('elements.matchCount', { count: matched.size })}</div>
      )}

      <ElementDetail
        element={selected}
        chemPeriod={chemPeriod}
        onDetachedRow={onDetachedRow}
        config={cfg}
        properties={props}
      />

      <IsotopeLens formula={selected?.symbol}/>
      </div>
    </WorkbenchPanel>
  );
}
