import { useEffect, useRef, useState } from 'react';
import { matchBottleCode, scanBottleCamera, supportsBottleCamera } from '../../runtime/barcode-bridge';
import { useI18n } from '../preferences-bindings.jsx';

export default function BottleScanner({ bottles, onChoose, onClose }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  const video = useRef(null);
  const session = useRef(null);
  useEffect(() => () => {
    const controller = session.current;
    session.current = null;
    controller?.abort();
  }, []);
  function match(raw) {
    const result = matchBottleCode(raw, bottles);
    if (result.status === 'matched') {
      onChoose(result.bottle);
      onClose();
    } else {
      setStatus(t(result.status === 'ambiguous' ? 'instrument.ambiguousBottle' : 'instrument.missingBottle'));
    }
  }

  async function start() {
    if (session.current) return;
    const controller = new AbortController();
    session.current = controller;
    setStatus('');
    setRunning(true);
    try {
      const result = await scanBottleCamera(video.current, controller.signal);
      if (!controller.signal.aborted && result) match(result);
    } catch {
      if (!controller.signal.aborted) setStatus(t('instrument.cameraError'));
    } finally {
      if (session.current === controller) {
        session.current = null;
        setRunning(false);
      }
    }
  }
  return <div className="lc-instrument-panel">
    {supportsBottleCamera()
      ? <button type="button" className="lc-btn lc-btn--sm" onClick={running ? () => session.current?.abort() : () => void start()}>
          {t(running ? 'instrument.stopCamera' : 'instrument.startCamera')}
        </button>
      : <span>{t('instrument.cameraUnavailable')}</span>}
    <video ref={video} autoPlay muted playsInline hidden={!running} />
    <label>{t('instrument.bottleCode')}<input className="control" value={query} maxLength={2048} onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); match(query); } }} /></label>
    <button type="button" className="lc-btn lc-btn--sm" disabled={!query.trim()} onClick={() => match(query)}>{t('instrument.matchBottle')}</button>
    {status && <p role="status">{status}</p>}
  </div>;
}
