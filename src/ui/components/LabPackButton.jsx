import { useI18n } from '../preferences-bindings.jsx';

export const LAB_PACK_OPEN = 'lab-calc:open-labpack';

export default function LabPackButton() {
  const { t } = useI18n();
  return <button type="button" className="lc-btn lc-btn--sm lc-btn--ghost" onClick={(event) => {
    event.currentTarget.focus();
    window.dispatchEvent(new Event(LAB_PACK_OPEN));
  }}>{t('labpack.open')}</button>;
}
