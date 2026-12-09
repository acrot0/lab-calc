import { useState } from 'react';
import { useI18n } from '../preferences-bindings.jsx';

export default function ScientificCheck() {
  const { t } = useI18n();
  const [report, setReport] = useState(null);
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  const text = report ? [
    `${t('moat.certificate')} · ${report.version}`, report.startedAt,
    ...report.results.map((item) => `${item.pass ? 'PASS' : 'FAIL'} · ${item.name} · ${item.actual ?? '—'} / ${item.expected} ± ${item.tolerance}`),
    `SHA-256 ${report.sha256}`,
  ].join('\n') : '';

  async function run() {
    setRunning(true);
    setStatus('');
    try {
      const { scientificCheck } = await import('../../runtime/scientific-check');
      setReport(await scientificCheck(`v${__APP_VERSION__}`));
    } catch { setStatus(t('history.exportFailed')); }
    finally { setRunning(false); }
  }

  return <section className="moat-library" aria-label={t('moat.certificate')}>
    <p>{t('moat.benchmarkIntro')}</p>
    <button type="button" className="lc-btn lc-btn--primary" disabled={running} onClick={run}>{t('moat.selfCheck')}</button>
    {report && <>
      <pre className="moat-report" role="status">{text}</pre>
      <button type="button" className="lc-btn lc-btn--ghost" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setStatus(t('bench.linkCopied')); }
        catch { setStatus(t('bench.copyLinkFailed')); }
      }}>{t('moat.copyReport')}</button>
    </>}
    {status && <span role="status">{status}</span>}
  </section>;
}
