import { useState } from 'react';
import { GHS_CODES, GHS_REGISTRY } from '../assets/ghs';
import { useI18n } from '../preferences-bindings.jsx';
import { gravimetricAuditLines } from '../gravimetric-audit.mjs';
import { AppDialog } from '../primitives/Overlays';
import { SAVE_FAILED, saveFile } from '../../runtime/save-file';
import { benchError } from './BenchToaster.jsx';

export default function SopExport({ entry, close }) {
  const { t, locale } = useI18n();
  const [hazards, setHazards] = useState([]);
  const [pending, setPending] = useState(false);
  const audit = gravimetricAuditLines(entry.outputs?.gravimetricAudit, locale);

  async function download() {
    setPending(true);
    try {
      const { makeSopPdf } = await import('../../runtime/pdf-report');
      const bytes = await makeSopPdf(entry, locale, {
        title: t('bench.sopTitle'), inputs: t('bench.sopInputs'), outputs: t('bench.sopOutputs'),
        checks: t('bench.sopChecks'), hazards: t('bench.sopHazards'), hazardsUnmarked: t('bench.sopHazardsUnmarked'),
      }, hazards);
      const outcome = await saveFile({ content: bytes, filename: `lab-calc-sop-${String(entry.at ?? '').slice(0, 10)}.pdf`, mime: 'application/pdf' });
      if (outcome === SAVE_FAILED) throw new Error('SOP save failed');
      if (outcome !== 'cancelled') close();
    } catch { benchError(t('history.exportFailed')); }
    finally { setPending(false); }
  }

  return (
    <AppDialog open onOpenChange={(next) => { if (!next && !pending) close(); }}
      title={t('bench.sopTitle')} description={t('bench.sopHazardsHint')} closeLabel={t('label.close')}>
      <div className="modal-body">
        {audit.length > 0 && <div className="lc-result-note">
          <strong>{t('weigh.audit')}</strong>
          {audit.map((line) => <div key={line}>{line}</div>)}
        </div>}
        <fieldset className="bench-role-options">
          <legend>{t('bench.sopHazards')}</legend>
          {GHS_CODES.map((code) => <label key={code}>
            <input type="checkbox" checked={hazards.includes(code)}
              onChange={(e) => setHazards((items) => e.target.checked ? [...items, code] : items.filter((item) => item !== code))} />
            {code} · {GHS_REGISTRY[code].name[locale]}
          </label>)}
        </fieldset>
        <button type="button" className="lc-btn lc-btn--primary" disabled={pending} onClick={() => { void download(); }}>
          {pending ? t('bench.sopPreparing') : t('bench.sopDownload')}
        </button>
      </div>
    </AppDialog>
  );
}
