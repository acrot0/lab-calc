import { useOverlayFocus } from '../use-overlay-focus.mjs';
import { gravimetricAuditLines } from '../gravimetric-audit.mjs';
import { useState, useMemo, useRef, useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { filterHistory, visibleEntries, replayInputs, noteTags, allNoteTags, filterByTags } from '../history.mjs';
import { filterByGroup, groupCounts, ungroupedCount, ALL_GROUPS } from '../groups.mjs';
import GroupPicker from './GroupPicker.jsx';
import {
  downloadCsv, downloadMarkdown, downloadSealedBundle, downloadXlsx, parseBundle, detailColumns, exportPreview,
  bundlePreview, formatBytes, localStamp, toSealedBundle,
} from '../export.mjs';
import { shortDigest } from '../audit-seal.mjs';
import { verifyRawBundle as verifyCryptographicBundle } from '../../export/bundle';
import { isTauriRuntime, openNativeBackup, SAVE_FAILED, SAVE_VIA_SHARE } from '../../runtime/save-file';
import EntryMeta from './EntryMeta.jsx';
import ColumnPicker from './ColumnPicker.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { useUndo } from '../use-undo.mjs';
import { recordSummary } from '../summaries.mjs';
import { SCALE_FACTORS, scaleKind, preservedKeys } from '../scale-inputs.mjs';
import { fieldLabel } from '../field-labels.mjs';
import { ArtEmptyHistory, ArtEmptySearch } from './Illustrations.jsx';
import { RecipeShareButton } from './RecipeShare.jsx';

const SopExport = lazy(() => import('./SopExport.jsx'));

const TAMPER_REASON_KEY = {
  hashMismatch: 'uiV3.tamperHashMismatch',
  invalidSignature: 'uiV3.tamperInvalidSignature',
  missingSignatureMaterial: 'uiV3.tamperMissingSignatureMaterial',
  signatureVerificationError: 'uiV3.tamperSignatureVerificationError',
  malformedIntegrity: 'uiV3.tamperMalformedIntegrity',
  invalidSha256: 'uiV3.tamperInvalidSha256',
  unsupportedAlgorithm: 'uiV3.tamperUnsupportedAlgorithm',
  unsupportedSealVersion: 'uiV3.tamperUnsupportedSealVersion',
  unserializable: 'uiV3.tamperUnserializable',
  invalidJson: 'uiV3.tamperInvalidJson',
  notObject: 'uiV3.tamperNotObject',
};

function describeTamperReason(reason, t) {
  const key = TAMPER_REASON_KEY[reason];
  if (key) return t(key);
  return t('uiV3.tamperFallback', { reason: reason || t('uiV3.tamperUnknownReason') });
}

/*
 * The zero-history feature tour.
 *
 * A first-time visitor sees one form and no reason to believe there are
 * twenty tools behind it. This is the answer: one chip per tab, each naming
 * what it answers in the words a person would search for — not the tab's own
 * title again, which is already visible beside it.
 *
 * Rendered inside the empty state rather than as a modal, because a modal can
 * be dismissed and forgotten while the empty state is exactly where the
 * question "what does this do" is being asked.
 */
function FeatureTour({ tabs, onGoTo }) {
  const { t } = useI18n();
  return (
    <div className="feature-tour">
      <div className="feature-tour-title">{t('history.tourTitle')}</div>
      <div className="feature-tour-grid">
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className="feature-tour-item"
            onClick={() => onGoTo?.(tab.id)}
          >
            {tab.icon && <tab.icon size={ICON_SIZE.inline} aria-hidden="true" />}
            <span>
              <strong>{t(`tabs.${tab.id}`)}</strong>
              <em>{t(`tour.${tab.id}`)}</em>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/*
 * The print report is loaded on demand.
 *
 * It is a sibling of the app, rendered into `document.body` and hidden by the
 * print stylesheet until the browser prints. Nothing about the first screen
 * needs it, and it drags in the formula registry, the method descriptions and
 * the signature block — a few hundred lines of markup that were downloaded and
 * parsed on every visit to show nothing.
 *
 * Loaded when the panel first mounts rather than at print time, because a
 * print dialog does not wait for a network fetch: by the time the chunk
 * arrived the page would already have been sent to the printer, blank.
 */
const Report = lazy(() => import('./Report.jsx'));

/**
 * The batch-scale control: a button that opens the list of factors.
 *
 * A menu rather than five inline buttons because the row already carries
 * replay and delete, and five more targets beside them would turn a record
 * into a toolbar. The menu is also where the one thing a user has to
 * understand about scaling can be said — that the concentration does not
 * change — which is a sentence, not a button label.
 */
function ScaleMenu({ entry, summary, onScale }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const firstItemRef = useRef(null);
  useOverlayFocus(open, firstItemRef, triggerRef);
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);
  const preserved = preservedKeys(replayInputs(entry));
  return (
    <span className="scale-wrap" ref={rootRef} onKeyDown={(e) => {
      if (open && e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    }}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        title={t('history.scaleHint')}
        aria-label={`${t('history.scale')}: ${summary}`}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => { e.currentTarget.focus(); setOpen((v) => !v); }}
      >
        <Icons.scale size={ICON_SIZE.inline} aria-hidden="true" />
      </button>
      {open && (
        <div className="scale-menu" role="menu">
          <div className="scale-menu-hint">{t('history.scaleHint')}</div>
          {SCALE_FACTORS.map((factor, index) => (
            <button
              ref={index === 0 ? firstItemRef : undefined}
              key={factor}
              type="button"
              role="menuitem"
              className="scale-menu-item"
              onClick={() => { close(); onScale(entry, factor); }}
            >
              {t('history.scaleFactor', { factor })}
            </button>
          ))}
          {/*
            Naming the fields that will not move. A control labelled ×2 that
            leaves a visible field unchanged reads as broken unless the reason
            is on screen — and the reason is a real property of the chemistry,
            not a limitation.
          */}
          {preserved.length > 0 && (
            <div className="scale-menu-kept">
              {t('history.scaleKept', { fields: preserved.map((k) => fieldLabel(k, locale)).join('、') })}
            </div>
          )}
        </div>
      )}
    </span>
  );
}

export default function HistoryPanel({
  entries, allEntries, deleted = [], groups = [],
  onRemove, onRestore, onRestoreMany, onReplay, onClear, onImport, onMeta, onScale,
  onNote, onCloseMobile, mobileClosing = false,
  tour = false, tourTabs = [], onGoTo, onExportExtras, onImportExtras, onExportBackup, onOfferUndo,
  onCreateGroup, onRenameGroup, onDeleteGroup, onGroupNote, onSetRecordGroup,
}) {
  const { t, locale } = useI18n();
  const closeMobileRef = useRef(null);
  useOverlayFocus(Boolean(onCloseMobile), closeMobileRef);
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [verifyBanner, setVerifyBanner] = useState(null);
  const [tamperBlocked, setTamperBlocked] = useState(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [sopEntry, setSopEntry] = useState(null);
  /*
   * Two-step confirmation for the destructive actions.
   *
   * The first press arms the control rather than acting: the button changes
   * to "sure?" and holds that state for a few seconds. A mis-tap therefore
   * costs nothing — the arm times out and the control returns to normal —
   * while a deliberate press is one extra click, not a modal in the way.
   * `null` is disarmed; otherwise it holds the id of the record asking to
   * be deleted, or 'all' for the clear-all button.
   */
  const [confirming, setConfirming] = useState(null);
  const confirmTimer = useRef(null);
  const armConfirm = (key) => {
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    setConfirming(key);
    confirmTimer.current = setTimeout(() => setConfirming(null), 3000);
  };
  const disarmConfirm = () => {
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    confirmTimer.current = null;
    setConfirming(null);
  };
  // Which group the list is filtered to. `all` rather than null so the control
  // has a value to render on first paint.
  const [groupFilter, setGroupFilter] = useState(ALL_GROUPS);
  /*
   * The selected #tags. Multiple tags AND together: someone narrowing to
   * `#失败 #重做` is asking for the failures that were redone, not for the
   * union. A Set rather than an array so toggling is membership, not splice.
   */
  const [tagFilter, setTagFilter] = useState(() => new Set());
  const listScrollRef = useRef(null);
  const fileRef = useRef(null);
  const verifyFileRef = useRef(null);
  // Which fields the data view carries. `null` means all of them — see the
  // note on ColumnPicker for why "everything" is the honest default.
  const [columns, setColumns] = useState(null);
  const [colsOpen, setColsOpen] = useState(false);
  /*
   * The export awaiting confirmation, or null.
   *
   * Export used to fire straight from the menu: the file appeared in the
   * downloads bar and the only way to see what was in it was to open it. With
   * a search active and a column subset chosen, the two things most likely to
   * be wrong — which rows, which columns — are both invisible at the moment of
   * the click. This holds the format so the preview can show them first.
   */
  const [preview, setPreview] = useState(null);
  const [workbooksPending, setWorkbooksPending] = useState(0);
  const [previewSealCode, setPreviewSealCode] = useState(null);

  useEffect(() => {
    if (preview?.format !== 'json') {
      setPreviewSealCode(null);
      return undefined;
    }
    let cancelled = false;
    toSealedBundle(allEntries ?? entries, { extras: onExportExtras?.() ?? null })
      .then((raw) => {
        if (cancelled) return;
        const parsed = JSON.parse(raw);
        setPreviewSealCode(parsed?.integrity?.shortCode ?? null);
      })
      .catch(() => {
        if (!cancelled) setPreviewSealCode(null);
      });
    return () => { cancelled = true; };
  }, [preview, allEntries, entries, onExportExtras]);
  /*
   * The immediate undo, as distinct from the trash section below.
   *
   * The complaint was that a mis-tap cleared everything. Nothing was actually
   * destroyed — the records were marked, and the trash could bring any of them
   * back — but the recovery was invisible at the moment of the mistake: the
   * list went empty and the explanation was below the fold. This bar names what
   * happened and offers the way back for as long as it is on screen. The trash
   * stays; that is the durable undo, this is the immediate one.
   */
  const undo = useUndo();
  const offerUndo = onOfferUndo ?? undo.offer;
  /*
   * Deleted records never reach the list, search or not.
   *
   * `filterHistory` returns its input unchanged for an empty query, so without
   * this the deleted records would show up in the list whenever the search box
   * was empty — which is most of the time. Belt and braces with the caller
   * passing `visibleEntries`, because this component is also mounted directly
   * by tests and by any future caller that hands it the raw list.
   */
  const live = useMemo(() => visibleEntries(entries), [entries]);
  /*
   * The group filter is applied before the search, not after.
   *
   * The counts on the chips are of the whole group, so a search that narrowed
   * the list while the counts stayed at the group total would be two different
   * numbers on screen for the same thing. Filtering first keeps the count and
   * the list describing the same set.
   */
  const inGroup = useMemo(() => filterByGroup(live, groupFilter), [live, groupFilter]);
  const inTags = useMemo(
    () => filterByTags(inGroup, [...tagFilter]),
    [inGroup, tagFilter],
  );
  const shown = useMemo(() => filterHistory(inTags, query), [inTags, query]);
  const counts = useMemo(() => groupCounts(live), [live]);
  const ungrouped = useMemo(() => ungroupedCount(live), [live]);
  const tags = useMemo(() => allNoteTags(live), [live]);

  const rowVirtualizer = useVirtualizer({
    count: shown.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 88,
    overscan: 8,
    useFlushSync: false,
    initialRect: { width: 320, height: 640 },
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) return undefined;
      const report = () => {
        const rect = el.getBoundingClientRect();
        // Keep initialRect in non-layout test environments (jsdom reports 0x0).
        if (rect.height > 0) cb({ width: rect.width, height: rect.height });
      };
      report();
      if (typeof ResizeObserver === 'undefined') return undefined;
      const ro = new ResizeObserver(report);
      ro.observe(el);
      return () => ro.disconnect();
    },
  });

  function toggleTag(tag) {
    setTagFilter((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }
  // What the data view could offer, computed from the records actually being
  // exported rather than from the whole history — the picker must not offer a
  // column the file will not contain.
  const available = useMemo(() => detailColumns(shown), [shown]);

  /*
   * The rows the next export would contain.
   *
   * Summaries are derived at export time so the file matches the UI language
   * the user is looking at, rather than whatever language wrote the record.
   * `shown` rather than the whole history: after a search, "export" plainly
   * means "export these results".
   */
  const exportRows = useMemo(
    () => shown.map((e) => ({ ...e, summary: recordSummary(e, t) })),
    [shown, t],
  );

  /*
   * Show what the export would contain, instead of downloading it.
   *
   * The JSON bundle does not go through the table preview and should not: it is
   * the whole archive, deleted records included, and its shape is not tabular.
   * A three-row preview of a file whose point is being **complete** would
   * misrepresent it — the reader sees three rows, infers "small", and the file
   * is neither.
   *
   * It does get a confirmation, of a different shape: counts and a byte size,
   * no rows. See `bundlePreview`. Firing the backup straight from the menu with
   * nothing said was the other extreme, and this is the only export that can
   * restore a history.
   */
  function openPreview(format) {
    setMenuOpen(false);
    if (format === 'json') {
      setPreview({
        format,
        bundle: bundlePreview(allEntries ?? entries, new Date(), onExportExtras?.() ?? null),
      });
      return;
    }
    const workbook = format === 'xlsx' || format === 'xlsxData';
    setPreview({
      format,
      workbook: workbook ? { rows: exportRows, columns: columns ?? undefined, locale } : null,
      plan: exportPreview(exportRows, {
        format,
        locale,
        view: format === 'xlsxData' ? 'data' : 'record',
        columns: columns ?? undefined,
      }),
    });
  }

  /*
   * Export what is currently visible, not the whole history.
   *
   * ## Why every branch is now awaited
   *
   * On Android there is no download at all — the WebView ignores `<a download>`
   * and Capacitor sets no `DownloadListener` — so the old fire-and-forget calls
   * produced no file and no error. `saveFile` goes through the share sheet
   * there and reports what happened; a caller that ignores the report is back
   * to the silent behaviour this replaced.
   *
   * Workbook downloads use the rows and options captured by the preview.
   */
  async function doExport({ format, workbook }) {
    setMenuOpen(false);
    const rows = exportRows;
    let result = SAVE_VIA_SHARE;
    if (format === 'csv') result = await downloadCsv(rows, locale);
    // The backup is the archive, deleted records included. Excluding them
    // would make "export a backup, then delete the app data" lose the very
    // records the audit trail exists to keep.
    else if (format === 'json') {
      try {
        const backup = await onExportBackup?.();
        result = await downloadSealedBundle(backup?.entries ?? allEntries ?? entries, {
          extras: backup?.extras ?? onExportExtras?.() ?? null, signingContext: backup?.signingContext,
        });
      } catch {
        result = SAVE_FAILED;
      }
    }
    else if (format === 'xlsx' || format === 'xlsxData') {
      // Two menu items, one call: the views are the same sheet written two
      // ways, and the only thing the menu decides is which. Record is listed
      // first because it is the one that fits on screen — see `xlsxPlan`.
      const view = format === 'xlsxData' ? 'data' : 'record';
      setWorkbooksPending((count) => count + 1);
      try {
        result = await downloadXlsx(workbook.rows, { locale: workbook.locale, view, columns: workbook.columns });
      } catch {
        result = SAVE_FAILED;
      } finally {
        setWorkbooksPending((count) => count - 1);
      }
    } else result = await downloadMarkdown(rows, locale);

    if (result === SAVE_FAILED) {
      setNotice({ kind: 'err', text: t('history.exportFailed') });
    } else if (result === SAVE_VIA_SHARE) {
      // The sheet has opened; whether the user keeps the file is theirs to
      // decide. Saying "saved" would be a claim this code cannot make.
      setNotice({ kind: 'ok', text: t('history.exportShare') });
    }
  }

  /*
   * "Export PDF" is the browser's print dialog.
   *
   * The report is already in the DOM, hidden on screen; the print stylesheet
   * reveals it and hides the app. So this does not build a document — it asks
   * the browser to print the one that is already there, which is why the
   * output is vector text rather than a rasterised canvas.
   *
   * `requestAnimationFrame` is not ceremony: the report renders from the same
   * `shown` array this handler reads, and on the first click React may not
   * have committed it yet. Waiting one frame guarantees the document being
   * printed is the one the user is looking at.
   */
  function printReport() {
    setMenuOpen(false);
    requestAnimationFrame(() => globalThis.print?.());
  }

  /*
   * Importing reads the whole history, not the filtered view.
   *
   * Export is scoped to what is on screen because "export these results" is
   * what a search implies; import has no such reading — a backup file is the
   * whole history, and silently dropping the rows that did not match a stale
   * search box would be data loss with no warning.
   */
  async function verifyRawBundle(rawText) {
    const verification = await verifyCryptographicBundle(rawText);
    setVerifyBanner(verification);
    return verification;
  }

  async function verifyBackupFile(file) {
    if (!file) return;
    const rawText = await file.text();
    const parsed = parseBundle(rawText);
    if (!parsed.ok) {
      setVerifyBanner(null);
      setNotice({ kind: 'err', text: t(`history.importErr_${parsed.code}`) });
    } else {
      await verifyRawBundle(rawText);
    }
    if (verifyFileRef.current) verifyFileRef.current.value = '';
  }

  async function handleCardDrop(e) {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (!/\.(?:json|labcalc)$/i.test(file.name ?? '') && file.type !== 'application/json') return;
    e.preventDefault();
    await verifyBackupFile(file);
  }

  function commitImport(result) {
    const source = allEntries ?? entries;
    if (![result.entries, result.groups, result.inventory, result.timers, result.workflows,
      result.fieldTemplate, result.customRecipes, result.activePipettes].some((rows) => rows?.length)) {
      setNotice({ kind: 'err', text: t('history.importErr_empty') });
      return;
    }
    const before = source.length;
    onImport(result.entries, result.groups, result);
    onImportExtras?.(result);
    // The count reported is what the merge actually kept, not what the file
    // held — otherwise importing the same file twice claims new records.
    const dup = before + result.entries.length - new Set(
      [...source, ...result.entries].map((e) => e.id),
    ).size;
    const key = dup > 0 ? 'history.importDup' : 'history.importOk';
    const extra = result.dropped > 0 ? t('history.importDropped', { dropped: result.dropped }) : '';
    setNotice({ kind: 'ok', text: t(key, { n: result.entries.length - dup, dup }) + extra });
  }

  async function doImport(file) {
    if (!file) return;
    const rawText = await file.text();
    const result = parseBundle(rawText);
    if (!result.ok) {
      setVerifyBanner(null);
      setTamperBlocked(null);
      setNotice({ kind: 'err', text: t(`history.importErr_${result.code}`) });
    } else {
      const verification = await verifyRawBundle(rawText);
      // Hard-block tampered bundles by default (P0 #17): never silently import altered records.
      if (verification?.status === 'tampered') {
        setTamperBlocked({ result, verification, acknowledged: false });
        setNotice({
          kind: 'err',
          text: t('uiV3.tamperImportBlocked', { reason: describeTamperReason(verification.reason, t) }),
        });
      } else {
        setTamperBlocked(null);
        commitImport(result);
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div
      className="lc-workbench-panel work-history"
      role={onCloseMobile ? 'dialog' : undefined}
      aria-modal={onCloseMobile ? true : undefined}
      aria-label={onCloseMobile ? t('history.title') : undefined}
      data-mobile-open={onCloseMobile || mobileClosing ? '' : undefined}
      data-exiting={mobileClosing || undefined}
      inert={mobileClosing}
      aria-hidden={mobileClosing || undefined}
      onKeyDown={(event) => {
        if (onCloseMobile && event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          onCloseMobile();
        }
      }}
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes?.('Files')) e.preventDefault(); }}
      onDrop={handleCardDrop}
    >
      <div className="history-head">
        <h2>
          <Icons.history size={ICON_SIZE.inline} aria-hidden="true" />
          {t('history.title')}
          <span className="history-counter" key={entries.length}>{entries.length}</span>
        </h2>
        <div className="head-actions">
          {onCloseMobile && <button ref={closeMobileRef} type="button" className="icon-btn" aria-label={t('convert.calcClose')} onClick={onCloseMobile}><Icons.close size={ICON_SIZE.control} aria-hidden="true" /></button>}
          {(allEntries ?? entries).length > 0 && (
            <div className="export-wrap">
              <button
                className="link-btn"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
              >
                <Icons.download size={ICON_SIZE.inline} style={{ verticalAlign: '-1px', marginRight: 3 }} aria-hidden="true" />
                {t('history.export')}
              </button>
              {menuOpen && (
                <div className="export-menu" role="menu">
                  <button role="menuitem" onClick={() => openPreview('csv')}>
                    <Icons.csv size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.exportCsv')}
                  </button>
                  <button role="menuitem" onClick={() => openPreview('markdown')}>
                    <Icons.markdown size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.exportMarkdown')}
                  </button>
                  <button role="menuitem" onClick={() => openPreview('xlsx')}>
                    <Icons.csv size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.exportXlsxRecord')}
                  </button>
                  <button role="menuitem" onClick={() => openPreview('xlsxData')}>
                    <Icons.csv size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.exportXlsxData')}
                  </button>
                  {/* Opens a picker rather than exporting: choosing columns is
                      a step before the export, not a kind of export. */}
                  <button role="menuitem" onClick={() => { setMenuOpen(false); setColsOpen((v) => !v); }}>
                    <Icons.meta size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.colPicker')}
                  </button>
                  <button role="menuitem" onClick={() => openPreview('json')}>
                    <Icons.json size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.exportJson')}
                  </button>
                  <button role="menuitem" onClick={() => printReport()}>
                    <Icons.markdown size={ICON_SIZE.inline} aria-hidden="true" /> {t('history.exportPdf')}
                  </button>
                </div>
              )}
            </div>
          )}
          <button className="link-btn" onClick={() => {
            if (!isTauriRuntime()) { fileRef.current?.click(); return; }
            void openNativeBackup().then(doImport).catch(() => {
              setNotice({ kind: 'err', text: t('bench.openFailed') });
            });
          }}>
            <Icons.upload size={ICON_SIZE.inline} style={{ verticalAlign: '-1px', marginRight: 3 }} aria-hidden="true" />
            {t('history.import')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json,.labcalc"
            className="sr-only"
            aria-label={t('history.import')}
            onChange={(e) => doImport(e.target.files?.[0])}
          />
          <button type="button" className="link-btn" onClick={() => verifyFileRef.current?.click()}>
            <Icons.check size={ICON_SIZE.inline} style={{ verticalAlign: '-1px', marginRight: 3 }} aria-hidden="true" />
            {t('history.verifyBackup')}
          </button>
          <input
            ref={verifyFileRef}
            type="file"
            accept="application/json,.json,.labcalc"
            className="sr-only"
            aria-label={t('history.verifyBackup')}
            onChange={(e) => verifyBackupFile(e.target.files?.[0])}
          />
          {(allEntries ?? entries).length > 0 && (
            /* Disabled when there is nothing left to clear: the button marks
                records rather than erasing them, so with an empty live list it
                would silently do nothing and look broken. */
            <button
              className="link-btn"
              onClick={() => {
                if (confirming !== 'all') {
                  armConfirm('all');
                  return;
                }
                disarmConfirm();
                /*
                 * The ids are captured *before* the clear, and the count is
                 * read from the same list the user is looking at.
                 *
                 * Deriving them at undo time cannot work: `allEntries` is a
                 * prop, so the closure sees the list as it was when the bar was
                 * created — before the clear marked anything — and the filter
                 * would find no tombstones and restore nothing. The bar would
                 * appear, the button would work, and it would do nothing.
                 *
                 * Capturing also states the intent exactly: undo the clear
                 * means put back these records, the ones that were on screen
                 * when it happened. A record taken to the trash a minute
                 * earlier is not part of this action and must stay gone.
                 */
                const ids = live.map((e) => e.id);
                onClear();
                offerUndo(
                  t('history.undoCleared', { n: ids.length }),
                  // Bulk, because clearing was bulk. Restoring only the first
                  // would read as a partial undo, which is indistinguishable
                  // from data loss.
                  () => onRestoreMany ? onRestoreMany(ids) : ids.forEach((id) => onRestore(id)),
                );
              }}
              disabled={live.length === 0}
            >
              {confirming === 'all' ? t('history.confirmClearAll') : t('history.clearAll')}
            </button>
          )}
        </div>
      </div>

      {colsOpen && (
        <div className="col-picker-wrap">
          <ColumnPicker available={available} selected={columns} onChange={setColumns} />
          <button type="button" className="link-btn" onClick={() => setColsOpen(false)}>
            {t('history.metaDone')}
          </button>
        </div>
      )}

      {/* What the next download would contain, shown before it happens. */}
      {preview && (
        <div className="export-preview" role="region" aria-label={t('history.previewTitle')}>
          <div className="export-preview-head">
            <strong>{t('history.previewTitle')}</strong>
            <span className="export-preview-count">
              {preview.bundle
                ? t('history.previewCount', { n: preview.bundle.total })
                : t('history.previewCount', { n: preview.plan.total })}
            </span>
          </div>
          {/*
            The bundle reports counts and a size rather than rows.

            It is the only export that can restore a history, so it is the one
            that most needs a confirmation — and the only one whose content
            cannot be shown as a table without misrepresenting it. What a
            reader needs to know is how much is in it and how big it is.
          */}
          {preview.bundle ? (
            <ul className="export-preview-facts">
              <li>{t('history.bundleLive', { n: preview.bundle.live })}</li>
              <li>{t('history.bundleDeleted', { n: preview.bundle.deleted })}</li>
              {preview.bundle.inventory > 0 && (
                <li>{t('history.bundleInventory', { n: preview.bundle.inventory })}</li>
              )}
              {preview.bundle.timers > 0 && (
                <li>{t('history.bundleTimers', { n: preview.bundle.timers })}</li>
              )}
              <li>{t('history.bundleSize', { size: formatBytes(preview.bundle.bytes) })}</li>
              {previewSealCode && (
                <li>
                  {t('report.auditShortCode')}: <code>{previewSealCode}</code>
                </li>
              )}
              <li className="hint">{t('history.bundleRestorable')}</li>
            </ul>
          ) : (
            <>
              <div className="export-preview-cols">
                {preview.plan.columns.map((c, i) => (
                  <span className="export-preview-col" key={`${c}-${i}`}>{c}</span>
                ))}
              </div>
              {preview.plan.rows.length > 0 && (
                <div className="export-preview-table">
                  <table>
                    <tbody>
                      {preview.plan.rows.map((row, r) => (
                        <tr key={r}>
                          {row.map((cellText, cIdx) => (
                            <td key={cIdx} title={cellText}>{cellText}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {preview.plan.total > preview.plan.rows.length && (
                <p className="hint">{t('history.previewMore', { n: preview.plan.total - preview.plan.rows.length })}</p>
              )}
            </>
          )}
          <div className="export-preview-actions">
            <button type="button" className="primary" onClick={() => { doExport(preview); setPreview(null); }}>
              {t('history.previewConfirm')}
            </button>
            <button type="button" className="link-btn" onClick={() => setPreview(null)}>
              {t('history.previewCancel')}
            </button>
          </div>
        </div>
      )}

      {workbooksPending > 0 && <span role="status">{t('history.exportingWorkbook')}</span>}

      {verifyBanner && (() => {
        const isOk = verifyBanner.status === 'verified'
          || verifyBanner.status === 'legacy-verified'
          || verifyBanner.status === 'valid';
        const isBad = verifyBanner.status === 'tampered' || verifyBanner.status === 'invalid';
        const badgeMod = isOk ? 'valid' : isBad ? 'tampered' : verifyBanner.status;
        return (
          <div
            className={`audit-verify-badge is-${badgeMod}`}
            role={isBad ? 'alert' : 'status'}
          >
            <span className="audit-verify-icon" aria-hidden="true">
              {isOk && <Icons.check size={ICON_SIZE.inline} />}
              {isBad && <Icons.warning size={ICON_SIZE.inline} />}
              {verifyBanner.status === 'unsigned' && <Icons.notice size={ICON_SIZE.inline} />}
            </span>
            <div className="audit-verify-body">
              {isOk && (
                <>
                  <strong>{t('history.sealValid', { shortCode: verifyBanner.shortCode })}</strong>
                  <span className="audit-verify-meta">
                    {[
                      verifyBanner.status === 'verified'
                        ? t('uiV3.sealV2Valid')
                        : verifyBanner.status === 'legacy-verified'
                          ? t('uiV3.sealLegacyValid')
                          : null,
                      verifyBanner.algorithm,
                      verifyBanner.sealedAt ? localStamp(verifyBanner.sealedAt, locale) : null,
                      verifyBanner.appVersion ? `v${verifyBanner.appVersion}` : null,
                    ].filter(Boolean).join(' · ')}
                  </span>
                </>
              )}
              {verifyBanner.status === 'tampered' && (
                <>
                  <strong>
                    {verifyBanner.expected
                      ? t('history.sealTampered', {
                        expected: shortDigest(verifyBanner.expected) || verifyBanner.expected,
                        actual: verifyBanner.shortCode || shortDigest(verifyBanner.actual) || verifyBanner.actual || '—',
                      })
                      : describeTamperReason(verifyBanner.reason, t)}
                  </strong>
                  {verifyBanner.reason && (
                    <span className="audit-verify-meta">
                      {describeTamperReason(verifyBanner.reason, t)}
                    </span>
                  )}
                </>
              )}
              {verifyBanner.status === 'unsigned' && (
                <span>{t('history.sealUnsigned')}</span>
              )}
              {verifyBanner.status === 'invalid' && (
                <strong>{t('history.sealInvalid')}</strong>
              )}
            </div>
            <button
              type="button"
              className="link-btn"
              onClick={() => setVerifyBanner(null)}
              aria-label={t('history.dismiss')}
            >
              <Icons.close size={ICON_SIZE.inline} aria-hidden="true" />
            </button>
          </div>
        );
      })()}

      {tamperBlocked && (
        <div
          className="tamper-block-alert"
          role="alert"
          style={{
            marginTop: 'var(--s2)',
            padding: 'var(--s3)',
            borderRadius: 'var(--r-md)',
            border: '1px solid var(--err-line)',
            background: 'var(--err-soft)',
            color: 'var(--ink)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', fontWeight: 700, color: 'var(--err)' }}>
            <Icons.warning size={ICON_SIZE.inline} aria-hidden="true" />
            <span>
              {t('uiV3.tamperAlertTitle')}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 'var(--t-xs)', color: 'var(--ink-soft)' }}>
            {describeTamperReason(tamperBlocked.verification?.reason, t)}
          </p>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'flex-start',
              gap: 'var(--s2)',
              fontSize: 'var(--t-xs)',
              cursor: 'pointer',
              color: 'var(--ink)',
            }}
          >
            <input
              type="checkbox"
              checked={tamperBlocked.acknowledged}
              onChange={(e) => setTamperBlocked((prev) => (
                prev ? { ...prev, acknowledged: e.target.checked } : null
              ))}
              style={{ marginTop: 2, accentColor: 'var(--err)' }}
            />
            <span>
              {t('uiV3.tamperAckText')}
            </span>
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s2)', alignItems: 'center' }}>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setTamperBlocked(null);
                setNotice({
                  kind: 'ok',
                  text: t('uiV3.tamperCancelNotice'),
                });
              }}
            >
              {t('uiV3.tamperCancelBtn')}
            </button>
            <button
              type="button"
              className="link-btn"
              disabled={!tamperBlocked.acknowledged}
              style={{
                color: tamperBlocked.acknowledged ? 'var(--err)' : 'var(--ink-muted)',
                fontWeight: 600,
              }}
              onClick={() => {
                const pending = tamperBlocked.result;
                setTamperBlocked(null);
                commitImport(pending);
              }}
            >
              {t('uiV3.tamperForceBtn')}
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className={`notice notice-${notice.kind}`} role="status">
          {notice.text}
          <button className="link-btn" onClick={() => setNotice(null)} aria-label={t('history.dismiss')}>×</button>
        </div>
      )}

      {/*
        The immediate undo.
        A separate shape from the notice above it, because it is a different
        thing: a notice reports, this one is the way back. It is also the only
        thing on screen after a "clear all", which is exactly when the user
        needs it to be unmistakable.
      */}
      {undo.pending && (
        <div className="undo-bar" role="status" aria-live="polite">
          <Icons.replay size={ICON_SIZE.inline} aria-hidden="true" />
          <span className="undo-text">{undo.pending.text}</span>
          <button type="button" className="undo-run" onClick={undo.run}>
            {t('history.undo')}
          </button>
          <button
            type="button" className="undo-close" onClick={undo.dismiss}
            aria-label={t('history.dismiss')}
          >
            <Icons.close size={ICON_SIZE.inline} aria-hidden="true" />
          </button>
        </div>
      )}

      {onCreateGroup && groups.length + ungrouped > 0 && (
        <GroupPicker
          groups={groups}
          counts={counts}
          ungrouped={ungrouped}
          value={groupFilter}
          onChange={setGroupFilter}
          onCreate={onCreateGroup}
          onRename={onRenameGroup}
          onDelete={onDeleteGroup}
        />
      )}

      {live.length > 0 && (
        <div className="search">
          <Icons.search size={ICON_SIZE.inline} aria-hidden="true" />
          <label className="sr-only" htmlFor="hist-search">{t('history.search')}</label>
          <input
            id="hist-search"
            type="search"
            placeholder={t('history.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {tags.length > 0 && (
        <div className="tag-bar" role="group" aria-label={t('history.tagsLabel')}>
          {[...tagFilter].map((tag) => (
            <button
              type="button"
              key={tag}
              className="tag-chip is-on"
              aria-pressed="true"
              onClick={() => toggleTag(tag)}
            >
              #{tag}
            </button>
          ))}
          {tags.filter(({ tag }) => !tagFilter.has(tag)).map(({ tag, count }) => (
            <button
              type="button"
              key={tag}
              className="tag-chip"
              aria-pressed="false"
              title={t('history.tagFilter', { n: count })}
              onClick={() => toggleTag(tag)}
            >
              #{tag}
              <span className="tag-count">{count}</span>
            </button>
          ))}
        </div>
      )}

      {live.length === 0 ? (
        <div className="empty">
          <ArtEmptyHistory />
          {t('history.empty')}<br />
          {t('history.emptyHint1')}<br />
          {t('history.emptyHint2')}
          {tour && <FeatureTour tabs={tourTabs} onGoTo={onGoTo} />}
        </div>
      ) : shown.length === 0 ? (
        <div className="empty">
          <ArtEmptySearch />
          {/*
            Three different empties, three different sentences. "No match for
            X" is wrong when the search box is empty and the group is the
            reason nothing is showing — and it is the state a user hits right
            after making a group.
          */}
          {query.trim() !== ''
            ? t('history.noMatch', { query })
            : t('history.groupEmpty')}
        </div>
      ) : (
        <div
          ref={listScrollRef}
          className="history-list"
          style={{
            overflowY: 'auto',
            maxHeight: 'min(65vh, 560px)',
            position: 'relative',
          }}
        >
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const e = shown[virtualRow.index];
              if (!e) return null;
              const summary = recordSummary(e, t);
              const audit = gravimetricAuditLines(e.outputs?.gravimetricAudit, locale);
              const instrument = e.instrumentSource;
              return (
                <div
                  key={e.id}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    paddingBottom: '8px',
                    boxSizing: 'border-box',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <div className="history-item">
                    <div className="body">
                      <div className="summary">{summary}</div>
                      <div className="when">{new Date(e.at).toLocaleString()}</div>
                      {typeof instrument?.raw === 'string' && <details className="history-note">
                        <summary>{t('instrument.source')}{instrument.simulated === true && ' · ' + t('instrument.simulated')}</summary>
                        <code>{instrument.raw}</code>
                        {typeof instrument.capturedAt === 'string' && <time dateTime={instrument.capturedAt}>{new Date(instrument.capturedAt).toLocaleString()}</time>}
                      </details>}
                      {audit.length > 0 && <details className="history-note">
                        <summary>{t('weigh.audit')}</summary>
                        {audit.map((line) => <div key={line}>{line}</div>)}
                      </details>}
                      {typeof e.note === 'string' && e.note.trim() !== '' && (
                        <div className="history-note">
                          {noteTags(e.note).length === 0
                            ? e.note
                            : e.note.split(/(#[\w\u4e00-\u9fff-]+)/g).map((part, i) => {
                              const m = part.match(/^#(.+)$/);
                              if (!m || !/[^\p{P}\p{S}]/u.test(m[1])) return part;
                              const tag = m[1];
                              const on = tagFilter.has(tag);
                              return (
                                <button
                                  type="button"
                                  key={i}
                                  className={`note-tag${on ? ' is-on' : ''}`}
                                  aria-pressed={on}
                                  title={t('history.tagToggle')}
                                  onClick={() => toggleTag(tag)}
                                >
                                  #{tag}
                                </button>
                              );
                            })}
                        </div>
                      )}
                      {onMeta && (
                        <EntryMeta
                          entry={e} onSave={onMeta} onNote={onNote}
                          groups={groups} onGroupChange={onSetRecordGroup}
                        />
                      )}
                      <div className="bench-role-options">
                        <RecipeShareButton draft={e} />
                        <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setSopEntry({ ...e, summary })}>
                          {t('bench.sopDownload')}
                        </button>
                      </div>
                    </div>
                    <button
                      className="icon-btn"
                      title={t('history.replay')}
                      aria-label={`${t('history.replay')}: ${summary}`}
                      onClick={() => onReplay(e)}
                    >
                      <Icons.replay size={ICON_SIZE.inline} aria-hidden="true" />
                    </button>
                    {/*
                      Batch scaling, on the records it means something for.

                      Gated on `scaleKind`, which reads the same recipe registry the
                      procedure steps use: a kind that has bench steps is one a
                      person makes with their hands, and those are exactly the ones
                      another batch size is meaningful for. A Nernst potential is a
                      property of a cell, so it gets no button rather than a button
                      that produces a meaningless record.
                    */}
                    {onScale && scaleKind(e.kind) && (
                      <ScaleMenu entry={e} summary={summary} onScale={onScale} />
                    )}
                    <button
                      className="icon-btn"
                      title={t('history.remove')}
                      aria-label={`${t('history.remove')}: ${summary}`}
                      onClick={() => {
                        if (confirming !== e.id) {
                          armConfirm(e.id);
                          return;
                        }
                        disarmConfirm();
                        onRemove(e.id);
                        // One record at a time, so the message names it rather than
                        // counting. "Undo" with no object is the version of this
                        // that gets clicked wrongly a second time.
                        offerUndo(t('history.undoRemoved'), () => onRestore(e.id));
                      }}
                    >
                      {confirming === e.id
                        ? <span className="confirm-text">{t('history.confirmDel')}</span>
                        : <Icons.remove size={ICON_SIZE.inline} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/*
        The way back.
        Deleting marks rather than erases, but a mark nobody can reach is the
        same as an erasure from where the user is standing. This section is the
        only thing that makes the audit trail true rather than merely stored.
      */}
      {deleted.length > 0 && (
        <div className="trash">
          <button
            className="link-btn"
            onClick={() => setTrashOpen((v) => !v)}
            aria-expanded={trashOpen}
          >
            <Icons.remove size={ICON_SIZE.inline} style={{ verticalAlign: '-1px', marginRight: 3 }} aria-hidden="true" />
            {trashOpen ? t('history.trashHide') : t('history.trashShow', { n: deleted.length })}
          </button>
          {trashOpen && (
            <div className="trash-body">
              <p className="trash-hint">{t('history.trashHint')}</p>
              <div className="history-list">
                {deleted.map((e) => {
                  const summary = recordSummary(e, t);
                  return (
                    <div className="history-item is-deleted" key={e.id}>
                      <div className="body">
                        <div className="summary">{summary}</div>
                        <div className="when">
                          {t('history.deletedAt', { at: new Date(e.deletedAt).toLocaleString() })}
                        </div>
                      </div>
                      <button
                        className="icon-btn"
                        title={t('history.restore')}
                        aria-label={`${t('history.restore')}: ${summary}`}
                        onClick={() => onRestore(e.id)}
                      >
                        <Icons.replay size={ICON_SIZE.inline} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
              {/* Bulk restore, because "clear all" is a bulk action and its
                  undo has to be one too — otherwise recovering 200 records is
                  200 clicks, which is a different thing from an undo. */}
              {deleted.length > 1 && (
                <button
                  className="link-btn"
                  onClick={() => {
                    deleted.forEach((e) => onRestore(e.id));
                    setNotice({ kind: 'ok', text: t('history.restored', { n: deleted.length }) });
                  }}
                >
                  {t('history.restoreAll')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/*
        Print-only, and portalled to <body> rather than rendered here.
        The print stylesheet hides `.app`, and this panel is inside `.app` —
        so rendering the report in place meant the rule that reveals the report
        and the rule that hides the app cancelled out, and the printed page was
        blank. It has to be a sibling of the app, not a descendant.
      */}
      {/*
        The Suspense boundary is not decoration.
        `Report` is `lazy`, and this portal has no boundary above it — React
        bubbles a suspended child up to the nearest one, and there is none, so
        the *entire app* unmounts to its fallback while the chunk downloads.
        On a cold load that is a blank page; in a test it is an empty container
        with nothing logged, which is how it was found. `null` is the right
        fallback: the report is print-only and invisible on screen, so there is
        nothing to show while it is absent.
      */}
      {sopEntry && <Suspense fallback={null}><SopExport entry={sopEntry} close={() => setSopEntry(null)} /></Suspense>}
      {typeof document !== 'undefined' && createPortal(
        <Suspense fallback={null}>
          <Report entries={shown.map((e) => ({ ...e, summary: recordSummary(e, t) }))} groups={groups} />
        </Suspense>,
        document.body,
      )}
    </div>
  );
}
