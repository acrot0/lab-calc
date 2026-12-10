import { useEffect, useId, useRef, useState } from 'react';
import { applyLabPackImport, isPackWorkflow, isPlateTemplate, planLabPackImport, sealLabPack, verifyLabPack } from '../../core/labpack';
import { canonicalizeJcs } from '../../core/canonical-json';
import { savedBenchRecipes } from '../../core/recipes';
import { SAVE_FAILED, saveFile } from '../../runtime/save-file';
import { useLabPackLedger, useLedgerData } from '../state/ledger-data.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { AppDialog } from '../primitives/Overlays';

const MAX_FILE = 512 * 1024;
const TABS = ['official', 'export', 'import'];
const DOMAINS = ['recipes', 'workflows', 'plateTemplates'];
const PLATE_PREFIX = 'labpack-plate:';
const entries = (rows) => Array.isArray(rows) ? rows : [];
const snapshotData = (recipes, drafts) => ({
  recipes: entries(recipes), workflows: entries(drafts).filter((row) => row?.type !== 'plate-template'),
  plateTemplates: entries(drafts).filter((row) => row?.type === 'plate-template').map((row) =>
    typeof row.id === 'string' && row.id.startsWith(PLATE_PREFIX) ? { ...row, id: row.id.slice(PLATE_PREFIX.length) } : row),
});

export default function LabPackModal({ onClose }) {
  const { t } = useI18n();
  const ledger = useLabPackLedger();
  const [recipes] = useLedgerData('customRecipes');
  const [drafts] = useLedgerData('workflows');
  const [tab, setTab] = useState('official');
  const [catalog, setCatalog] = useState(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [preview, setPreview] = useState(null);
  const [choices, setChoices] = useState({});
  const [selected, setSelected] = useState({});
  const [packName, setPackName] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const fileId = useId();
  const rowRadioId = useId();

  useEffect(() => {
    if (tab !== 'official' || catalog) return undefined;
    let live = true;
    import('../../core/official-packs').then(({ OFFICIAL_PACKS }) => { if (live) setCatalog(OFFICIAL_PACKS); })
      .catch(() => { if (live) setCatalogFailed(true); });
    return () => { live = false; };
  }, [tab, catalog]);

  useEffect(() => () => { request.current += 1; }, []);

  async function prepare(read) {
    const id = ++request.current;
    setBusy(true);
    setNotice(null);
    setPreview(null);
    setChoices({});
    try {
      const result = await verifyLabPack(await read());
      if (request.current !== id) return;
      if (!result.valid) {
        setNotice({ error: true, key: result.reason === 'digest-mismatch' ? 'labpack.tampered' : 'labpack.invalid' });
        return;
      }
      await ledger.init();
      const rows = await ledger.getAllSnapshots();
      if (request.current !== id) return;
      const existing = snapshotData(rows.customRecipes, rows.workflows);
      const plan = planLabPackImport(result.pack, existing);
      setPreview({ pack: result.pack, plan, existing, stamp: canonicalizeJcs(existing) });
    } catch {
      if (request.current === id) setNotice({ error: true, key: 'labpack.invalid' });
    } finally {
      if (request.current === id) setBusy(false);
    }
  }

  function importFile(file) {
    if (!file) return;
    void prepare(async () => {
      if (file.size > MAX_FILE) throw new RangeError('Pack too large');
      return JSON.parse(await file.text());
    });
  }

  async function commitImport() {
    if (!preview || busy) return;
    setNotice(null);
    setBusy(true);
    try {
      if (ledger.status !== 'idb_primary') {
        setNotice({ error: true, key: 'labpack.storageRequired' });
        return;
      }
      await ledger.updateRecords('DOMAIN_SET', { operation: 'LAB_PACK_IMPORT', packId: preview.pack.payload.id,
        digest: preview.pack.integrity.digest, replacements: Object.keys(choices).filter((key) => choices[key] === 'replace') },
      ({ entries: current, groups }) => ({ entries: current, groups }), (domains) => {
        const existing = snapshotData(domains.customRecipes, domains.workflows);
        if (canonicalizeJcs(existing) !== preview.stamp) throw new Error('labpack-stale');
        const next = applyLabPackImport(preview.pack, existing, choices);
        return { customRecipes: next.recipes, workflows: [...next.workflows, ...next.plateTemplates.map((row) =>
          typeof row?.id === 'string' ? { ...row, id: PLATE_PREFIX + row.id } : row)] };
      });
      setNotice({ error: false, key: 'labpack.imported' });
      setPreview(null);
    } catch (error) {
      setNotice({ error: true, key: error?.message === 'labpack-stale' ? 'labpack.stale' : 'history.saveFailedTitle' });
    } finally {
      setBusy(false);
    }
  }

  const current = drafts.find((row) => row?.id === 'current');
  const currentDraft = current && JSON.parse(canonicalizeJcs({
    id: 'workflow-current-export', name: t('labpack.currentWorkflow'), steps: current.steps, scaleFactor: current.scaleFactor,
  }));
  const exportable = {
    recipes: savedBenchRecipes(recipes),
    workflows: [...drafts.filter(isPackWorkflow), ...(isPackWorkflow(currentDraft) ? [currentDraft] : [])],
    plateTemplates: snapshotData([], drafts).plateTemplates.filter(isPlateTemplate),
  };
  const selection = Object.fromEntries(DOMAINS.map((domain) => [
    domain, exportable[domain].filter((row, index) => selected[domain + ':' + row.id + ':' + index] === true),
  ]));
  const canExport = DOMAINS.some((domain) => selection[domain].length > 0);
  const canImport = preview && (preview.plan.added > 0 || preview.plan.rows.some((row) =>
    row.status === 'conflict' && row.replaceable && choices[row.key] === 'replace'));

  async function exportPack() {
    setBusy(true);
    setNotice(null);
    try {
      const pack = await sealLabPack(JSON.parse(canonicalizeJcs({
        schema: 'lab-calc-pack/v1', id: 'team-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)),
        name: packName.trim(), description: t('labpack.exportDescription'), createdAt: new Date().toISOString(), ...selection,
      })));
      const result = await saveFile({ content: JSON.stringify(pack, null, 2), filename: 'lab-calc.labpack.json', mime: 'application/json' });
      if (result === SAVE_FAILED) throw new Error('Save failed');
      if (result !== 'cancelled') setNotice({ error: false, key: 'labpack.exported' });
    } catch {
      setNotice({ error: true, key: 'labpack.exportFailed' });
    } finally {
      setBusy(false);
    }
  }

  return <AppDialog open onOpenChange={(opened) => { if (!opened && !busy) onClose(); }}
    title={t('labpack.open')} description={t('labpack.integrityExplanation')} closeLabel={t('label.close')} className="lc-labpack">
    <div className="lc-labpack-actions">
      {TABS.map((item) => <button key={item} type="button" className="lc-btn lc-btn--sm" disabled={busy} aria-pressed={tab === item}
        onClick={() => { setTab(item); setPreview(null); setNotice(null); }}>{t(`labpack.${item}`)}</button>)}
    </div>
    {tab === 'official' && !preview && <div className="lc-labpack-list">
      {catalogFailed && <p role="alert">{t('app.toolLoadFailed')}</p>}
      {!catalog && !catalogFailed && <p role="status">{t('instrument.loading')}</p>}
      {catalog?.map((pack) => <article key={pack.id} className="lc-labpack-card">
        <strong>{t(`labpack.pack.${pack.id}`)}</strong>
        <p>{t(`labpack.packScope.${pack.id}`)}</p>
        <button type="button" className="lc-btn lc-btn--sm" disabled={busy} onClick={() => void prepare(() => sealLabPack(pack))}>{t('labpack.preview')}</button>
      </article>)}
    </div>}
    {tab === 'import' && <div className="lc-labpack-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault();
      if (!busy && event.dataTransfer.files.length === 1) importFile(event.dataTransfer.files[0]);
    }}>
      <label htmlFor={fileId}>{t('labpack.chooseFile')}</label>
      <input id={fileId} type="file" accept=".labpack,.json,application/json" disabled={busy}
        onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} />
    </div>}
    {tab === 'export' && <>
      <label className="lc-labpack-name">{t('labpack.packName')}
        <input className="control" value={packName} onChange={(e) => setPackName(e.target.value)} maxLength={100} />
      </label>
      {DOMAINS.map((domain) => <fieldset key={domain} className="lc-labpack-picks">
        <legend>{t(`labpack.${domain}`)}</legend>
        {exportable[domain].length === 0 && <p>{t('labpack.empty')}</p>}
        {exportable[domain].map((row, index) => {
          const key = domain + ':' + row.id + ':' + index;
          return <label key={key}><input type="checkbox" checked={selected[key] === true} onChange={(e) =>
            setSelected((old) => ({ ...old, [key]: e.target.checked }))} /> {row.name}</label>;
        })}
      </fieldset>)}
      <button type="button" className="lc-btn lc-btn--primary" disabled={busy || !packName.trim() || !canExport} onClick={() => void exportPack()}>{t('labpack.download')}</button>
    </>}
    {preview && <>
      <div className="lc-labpack-summary">
        <span className="lc-banner">{t('labpack.verified')}</span>
        <strong>{preview.pack.payload.name}</strong>
        {preview.pack.payload.author && <span>{preview.pack.payload.author}</span>}
        <span>{preview.pack.payload.description}</span>
        <span>{t('labpack.counts', preview.plan)}</span>
        {preview.pack.payload.references?.length > 0 && <details>
          <summary>{t('labpack.references')}</summary>
          <ul>{preview.pack.payload.references.map((reference, index) => <li key={index}>{reference}</li>)}</ul>
        </details>}
      </div>
      <div className="lc-labpack-list">
        {preview.plan.rows.map((row, index) => <article className="lc-labpack-card" key={row.key}>
          <strong>{row.incoming.name} · {t(`labpack.${row.status}`)}</strong>
          {row.status === 'conflict' && <>
            <details>
              <summary>{t('labpack.compare')}</summary>
              <pre>{JSON.stringify(row.localMatches.map((i) => preview.existing[row.domain][i]), null, 2)}</pre>
              <pre>{JSON.stringify(row.incoming, null, 2)}</pre>
            </details>
            {row.replaceable ? <fieldset className="lc-labpack-picks">
              <legend>{t('labpack.choose')}</legend>
              {['keep', 'replace'].map((choice) => <label key={choice}>
                <input type="radio" name={rowRadioId + '-' + index} checked={(choices[row.key] ?? 'keep') === choice}
                  onChange={() => setChoices((old) => ({ ...old, [row.key]: choice }))} /> {t(`labpack.${choice}`)}
              </label>)}
            </fieldset> : <p>{t('labpack.ambiguous')}</p>}
          </>}
        </article>)}
      </div>
      <div className="lc-labpack-actions">
        <button type="button" className="lc-btn lc-btn--primary" disabled={busy || !canImport} onClick={() => void commitImport()}>{t('labpack.confirm')}</button>
        <button type="button" className="lc-btn lc-btn--ghost" disabled={busy} onClick={() => setPreview(null)}>{t('labpack.back')}</button>
      </div>
    </>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{t(notice.key)}</p>}
  </AppDialog>;
}
