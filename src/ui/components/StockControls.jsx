import { daysLeft, expiryStatus, stockMovement } from '../inventory.mjs';
import { FieldControl } from '../primitives';
import { useI18n } from '../preferences-bindings.jsx';
import { fmtSci } from '../format.mjs';

export function StockPicker({ items, bottle, onChange, id }) {
  const { t } = useI18n();
  if (items.length === 0) return null;
  const status = bottle ? expiryStatus(bottle) : 'none';
  const expiry = bottle ? daysLeft(bottle.expiry) : null;
  return (
    <>
      <FieldControl kind="select" id={id} label={t('shelf.label')} value={bottle?.id ?? ''} onChange={onChange} fullWidth
        options={[{ value: '', label: t('shelf.pick') }, ...items.map((item) => ({
          value: item.id,
          label: [item.name, item.formula, item.purity && `${item.purity}%`, item.stockConc && `${item.stockConc} M`, item.lot].filter(Boolean).join(' · '),
        }))]} />
      {(status === 'expired' || status === 'expiring') && (
        <p className="lc-banner lc-banner--warn lc-field--full" role="alert">
          {status === 'expired' ? t('shelf.expiredWarn', { name: bottle.name })
            : t('shelf.expiringWarn', { name: bottle.name, n: Math.max(0, expiry ?? 0) })}
        </p>
      )}
    </>
  );
}

export function StockDeduction({ allowed, bottle, amount, unit, run }) {
  const { t } = useI18n();
  const movement = allowed ? stockMovement(bottle, amount, unit) : null;
  return movement && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => run(movement)}>
    {t('bench.deduct', { amount: fmtSci(amount, 5), unit })}
  </button>;
}
