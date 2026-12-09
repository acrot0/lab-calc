import { useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';

const ROLES = [
  ['synthesis', 'weigh', 'dilute', 'buffer', 'inventory'],
  ['analysis', 'spectro', 'analytical', 'curve', 'stats'],
  ['molecular', 'bio', 'lab', 'series', 'timers'],
  ['culture', 'bio', 'lab', 'inventory', 'timers'],
];

export default function BenchOnboarding({ onChoose }) {
  const { t } = useI18n();
  const [examples, setExamples] = useState(false);
  return (
    <section className="lc-workbench-panel bench-welcome" aria-label={t('bench.welcomeTitle')}>
      <h2>{t('bench.welcomeTitle')}</h2>
      <p>{t('bench.welcomeText')}</p>
      <div className="bench-role-options">
        {ROLES.map(([role, ...tabs]) => {
          const Icon = Icons[tabs[0]];
          return <button type="button" className="lc-btn lc-btn--ghost" key={role} onClick={() => onChoose(tabs, examples)}>
            <Icon size={ICON_SIZE.control} aria-hidden="true" />{t(`bench.role_${role}`)}
          </button>;
        })}
      </div>
      <label><input type="checkbox" checked={examples} onChange={(event) => setExamples(event.target.checked)} /> {t('bench.addExamples')}</label>
      <button type="button" className="link-btn" onClick={() => onChoose([], false)}>{t('bench.skipOnboarding')}</button>
    </section>
  );
}
