import words from '../locales/instruments/InventoryTab.mjs';
import { useEffect, useMemo, useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { WorkbenchPanel } from '../primitives';
import HardwareControl from '../components/HardwareControl.jsx';
import {
  normalizeInventory, addItem, updateItem, removeItem,
  sortForDisplay, searchInventory, expiryStatus, daysLeft,
} from '../inventory.mjs';
import { useLedgerData } from '../state/ledger-data.jsx';
import ReactionGuard from '../components/ReactionGuard.jsx';
import { tokenProps } from '../workspace-dock';

/**
 * The reagent inventory: where is it, is it open, has it expired.
 *
 * Not a calculator — no `onRecord`, nothing enters the history. A container
 * is edited in place, because its state (location, level, expiry) is what the
 * record *is*, unlike a calculation whose inputs are immutable once made.
 *
 * The layout follows the panel conventions already in the app: a compact
 * form for the new container, a searchable list, and status that is visible
 * without opening anything.
 */
const INITIAL_DRAFT = {
  name: '',
  lot: '',
  location: '',
  openedAt: '',
  expiry: '',
  note: '',
  formula: '',
  purity: '',
  density: '',
  stockConc: '',
  remaining: '',
  stockUnit: 'g',
};

function BalanceFields({ draft, set, t }) {
  return (
    <div className="inv-row">
      <label>
        <span>{t('bench.remaining')}</span>
        <input type="number" min="0" step="any" inputMode="decimal" value={draft.remaining}
          onChange={(event) => set('remaining', event.target.value)} />
      </label>
      <label>
        <span>{t('bench.stockUnit')}</span>
        <select value={draft.stockUnit} onChange={(event) => set('stockUnit', event.target.value)}>
          <option value="g">g</option>
          <option value="mL">mL</option>
        </select>
      </label>
    </div>
  );
}

export default function InventoryTab({ restored } = {}) {
  const { t, locale } = useI18n();
  const [items, persist] = useLedgerData('inventory', normalizeInventory);
  const [draft, setDraft] = useState(INITIAL_DRAFT);
  const [query, setQuery] = useState(restored?.inventoryName ?? '');
  const [editing, setEditing] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const write = async (update) => setSaveFailed(!await persist(update));

  useEffect(() => {
    if (!saveFailed) return;
    const id = setTimeout(() => setSaveFailed(false), 4000);
    return () => clearTimeout(id);
  }, [saveFailed]);

  const shown = useMemo(
    () => searchInventory(sortForDisplay(items), query),
    [items, query],
  );
  const cabinets = useMemo(() => {
    const locations = new Map();
    for (const item of items) {
      const location = item.location?.trim().toLowerCase();
      if (!location) continue;
      if (!locations.has(location)) locations.set(location, []);
      locations.get(location).push(item.formula || item.name);
    }
    return [...locations].filter(([,list])=>list.length>1);
  }, [items]);

  function submit(e) {
    e.preventDefault();
    if (!draft.name.trim()) return;
    void write((current) => addItem(current, draft));
    setDraft(INITIAL_DRAFT);
  }

  function set(k, v) { setDraft((d) => ({ ...d, [k]: v })); }

  function startEdit(item) {
    setEditing(item.id);
    setEditDraft({
      name: item.name ?? '',
      lot: item.lot ?? '',
      location: item.location ?? '',
      openedAt: item.openedAt ?? '',
      expiry: item.expiry ?? '',
      note: item.note ?? '',
      formula: item.formula ?? '',
      purity: item.purity ?? '',
      density: item.density ?? '',
      stockConc: item.stockConc ?? '',
      remaining: item.remaining ?? '',
      stockUnit: item.stockUnit ?? 'g',
    });
  }

  function setEdit(k, v) { setEditDraft((d) => ({ ...d, [k]: v })); }

  return (
    <WorkbenchPanel>
      <form className="inv-form" onSubmit={submit}>
        <label>
          <span>{t('inv.name')}</span>
          <input
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder={t('inv.nameHint')}
            required
            aria-label={t('inv.name')}
          />
        </label>
        <div className="inv-row">
          <label>
            <span>{t('inv.lot')}</span>
            <input value={draft.lot} onChange={(e) => set('lot', e.target.value)} aria-label={t('inv.lot')} />
          </label>
          <label>
            <span>{t('inv.location')}</span>
            <input value={draft.location} onChange={(e) => set('location', e.target.value)} placeholder={t('inv.locationHint')} aria-label={t('inv.location')} />
          </label>
        </div>
        <div className="inv-row">
          <label>
            <span>{t('inv.opened')}</span>
            <input type="date" value={draft.openedAt} onChange={(e) => set('openedAt', e.target.value)} aria-label={t('inv.opened')} />
          </label>
          <label>
            <span>{t('inv.expiry')}</span>
            <input type="date" value={draft.expiry} onChange={(e) => set('expiry', e.target.value)} aria-label={t('inv.expiry')} />
          </label>
        </div>
        <div className="inv-row">
          <label>
            <span>{t('inv.formula')}</span>
            <input value={draft.formula} onChange={(e) => set('formula', e.target.value)} placeholder={t('inv.formulaHint')} aria-label={t('inv.formula')} />
          </label>
          <label>
            <span>{t('inv.purity')}</span>
            <input type="number" step="any" min="0" max="100" inputMode="decimal" value={draft.purity} onChange={(e) => set('purity', e.target.value)} placeholder={t('inv.purityHint')} aria-label={t('inv.purity')} />
          </label>
        </div>
        <div className="inv-row">
          <label>
            <span>{t('inv.density')}</span>
            <input type="number" step="any" min="0" inputMode="decimal" value={draft.density} onChange={(e) => set('density', e.target.value)} placeholder={t('inv.densityHint')} aria-label={t('inv.density')} />
          </label>
          <label>
            <span>{t('inv.stockConc')}</span>
            <input type="number" step="any" min="0" inputMode="decimal" value={draft.stockConc} onChange={(e) => set('stockConc', e.target.value)} placeholder={t('inv.stockConcHint')} aria-label={t('inv.stockConc')} />
          </label>
        </div>
        <BalanceFields draft={draft} set={set} t={t} />
        <label>
          <span>{t('inv.note')}</span>
          <input value={draft.note} onChange={(e) => set('note', e.target.value)} placeholder={t('inv.noteHint')} aria-label={t('inv.note')} />
        </label>
        <button type="submit" className="primary">
          <Icons.add size={ICON_SIZE.control} aria-hidden="true" />
          {t('inv.add')}
        </button>
      </form>

      {saveFailed && <div className="inv-save-failed" role="alert">{t('inv.saveFailed')}</div>}
      {items.length > 0 && <HardwareControl bottles={items} onChoose={(bottle) => { setQuery(bottle.name); startEdit(bottle); }} />}

      {items.length > 0 && (
        <div className="search inv-search">
          <Icons.search size={ICON_SIZE.inline} aria-hidden="true" />
          <label className="sr-only" htmlFor="inv-q">{t('inv.search')}</label>
          <input
            id="inv-q"
            type="search"
            placeholder={t('inv.searchHint')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {cabinets.map(([location,reagents])=><ReactionGuard key={location} location={location} reagents={reagents}/>)}
      {items.length === 0 ? (
        <div className="inv-empty" role="status">{t('inv.empty')}</div>
      ) : shown.length === 0 ? (
        <div className="inv-empty" role="status">{t('inv.noMatch')}</div>
      ) : (
        <ul className="inv-list">
          {shown.map((item) => {
            const status = expiryStatus(item);
            const d = daysLeft(item.expiry);
            return (
              <li key={item.id} className={`inv-item is-${status}`}>
                {editing === item.id && editDraft ? (
                  <form
                    className="inv-edit"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void write((current) => updateItem(current, item.id, editDraft));
                      setEditing(null);
                      setEditDraft(null);
                    }}
                  >
                    <label>
                      <span>{t('inv.name')}</span>
                      <input
                        value={editDraft.name}
                        aria-label={t('inv.name')}
                        onChange={(e) => setEdit('name', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.lot')}</span>
                      <input
                        value={editDraft.lot}
                        aria-label={t('inv.lot')}
                        onChange={(e) => setEdit('lot', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.location')}</span>
                      <input
                        value={editDraft.location}
                        aria-label={t('inv.location')}
                        onChange={(e) => setEdit('location', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.expiry')}</span>
                      <input
                        type="date"
                        value={editDraft.expiry}
                        aria-label={t('inv.expiry')}
                        onChange={(e) => setEdit('expiry', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.formula')}</span>
                      <input
                        value={editDraft.formula}
                        placeholder={t('inv.formulaHint')}
                        aria-label={t('inv.formula')}
                        onChange={(e) => setEdit('formula', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.purity')}</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        max="100"
                        inputMode="decimal"
                        value={editDraft.purity}
                        placeholder={t('inv.purityHint')}
                        aria-label={t('inv.purity')}
                        onChange={(e) => setEdit('purity', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.density')}</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        inputMode="decimal"
                        value={editDraft.density}
                        placeholder={t('inv.densityHint')}
                        aria-label={t('inv.density')}
                        onChange={(e) => setEdit('density', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>{t('inv.stockConc')}</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        inputMode="decimal"
                        value={editDraft.stockConc}
                        placeholder={t('inv.stockConcHint')}
                        aria-label={t('inv.stockConc')}
                        onChange={(e) => setEdit('stockConc', e.target.value)}
                      />
                    </label>
                    <BalanceFields draft={editDraft} set={setEdit} t={t} />
                    <label>
                      <span>{t('inv.note')}</span>
                      <input
                        value={editDraft.note}
                        aria-label={t('inv.note')}
                        onChange={(e) => setEdit('note', e.target.value)}
                      />
                    </label>
                    <button type="submit" className="control">{t('inv.done')}</button>
                  </form>
                ) : (
                  <>
                    <div className="inv-body">
                      <div className="inv-head">
                        <strong>{item.name}</strong>
                        {item.formula && <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" {...tokenProps(item.formula)}>
                          {words.sendFormula[locale==='en' ? 1 : 0]}
                        </button>}
                        {status !== 'none' && (
                          <span className={`inv-badge is-${status}`}>
                            {status === 'expired'
                              ? t('inv.expired')
                              : status === 'expiring'
                                ? t('inv.expiring', { n: Math.max(d ?? 0, 0) })
                                : t('inv.ok')}
                          </span>
                        )}
                      </div>
                      <div className="inv-meta">
                        {item.lot && <span>{t('inv.lotShort')}: {item.lot}</span>}
                        {item.location && <span>{t('inv.locationShort')}: {item.location}</span>}
                        {item.openedAt && <span>{t('inv.openedShort')}: {item.openedAt}</span>}
                      </div>
                      {(item.formula || item.purity || item.density || item.stockConc || item.remaining != null) && (
                        <div className="inv-chem-pills">
                          {item.formula && <span className="inv-chem-pill">{item.formula}</span>}
                          {item.purity && <span className="inv-chem-pill">{item.purity}%</span>}
                          {item.density && <span className="inv-chem-pill">{item.density} g/mL</span>}
                          {item.stockConc && <button type="button" title={words.sendConcentration[locale==='en' ? 1 : 0]} className="inv-chem-pill"
                            {...tokenProps(item.stockConc+' M')}>{item.stockConc} M</button>}
                          {item.remaining != null && <span className="inv-chem-pill">{item.remaining} {item.stockUnit}</span>}
                        </div>
                      )}
                      {item.note && <div className="inv-note">{item.note}</div>}
                    </div>
                    <div className="inv-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title={t('inv.edit')}
                        aria-label={`${t('inv.edit')}: ${item.name}`}
                        onClick={() => startEdit(item)}
                      >
                        <Icons.meta size={ICON_SIZE.inline} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={t('inv.remove')}
                        aria-label={`${t('inv.remove')}: ${item.name}`}
                        onClick={() => {
                          if (editing === item.id) {
                            setEditing(null);
                            setEditDraft(null);
                          }
                          void write((current) => removeItem(current, item.id));
                        }}
                      >
                        <Icons.remove size={ICON_SIZE.inline} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </WorkbenchPanel>
  );
}
