import { lazy, Suspense, useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';

const SerialPanel = lazy(() => import('./SerialPanel.jsx'));
const BottleScanner = lazy(() => import('./BottleScanner.jsx'));

export default function HardwareControl({ kind, fieldId, bottles, onChoose }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const scanning = Boolean(bottles);
  return <div className="lc-field--full">
    <button type="button" className="lc-btn lc-btn--sm lc-btn--ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      {scanning && <Icons.meta size={ICON_SIZE.inline} aria-hidden="true" />}
      {t(scanning ? 'instrument.scanBottle' : 'instrument.serialPanel')}
    </button>
    {open && <Suspense fallback={<p role="status">{t('instrument.loading')}</p>}>
      {scanning ? <BottleScanner bottles={bottles} onChoose={onChoose} onClose={() => setOpen(false)} />
        : <SerialPanel kind={kind} fieldId={fieldId} />}
    </Suspense>}
  </div>;
}
