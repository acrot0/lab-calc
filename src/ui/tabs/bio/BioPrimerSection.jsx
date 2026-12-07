import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FieldControl, ResultCard, WorkedSteps } from '../../primitives';
import { fmt, fmtSci } from '../../format.mjs';
import { useI18n } from '../../LocaleContext.jsx';
import { Icons } from '../../icons.jsx';

export function BioPrimerFields({ forward, setForward, reverse, setReverse, oligoConcNm, setOligoConcNm, naMm, setNaMm }) {
  const { t } = useI18n();
  return (
    <>
      <FieldControl kind="text" id="bio-primer-fwd" label={t('bio.primerForward')} value={forward} onChange={setForward} placeholder="GTAAAACGACGGCCAGT" hint={t('bio.primerSeqHint')} fullWidth />
      <FieldControl kind="text" id="bio-primer-rev" label={t('bio.primerReverse')} value={reverse} onChange={setReverse} placeholder="CAGGAAACAGCTATGAC" hint={t('bio.primerReverseHint')} fullWidth />
      <FieldControl kind="number" label={t('bio.primerOligoConc')} value={oligoConcNm} onChange={setOligoConcNm} min="0" hint={t('bio.primerOligoConcHint')} />
      <FieldControl kind="number" label={t('bio.primerNaMm')} value={naMm} onChange={setNaMm} min="0" hint={t('bio.primerNaMmHint')} />
    </>
  );
}

export function BioPrimerResults({ shown, onSave }) {
  const { t, locale } = useI18n();
  const [copiedPrimer, setCopiedPrimer] = useState(null);
  const copyTimerRef = useRef(null);

  useEffect(() => () => { if (copyTimerRef.current) clearTimeout(copyTimerRef.current); }, []);

  async function handleCopyRevComp(key, seq) {
    try { await navigator?.clipboard?.writeText?.(seq); } catch { /* clipboard optional */ }
    setCopiedPrimer(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedPrimer(null), 1500);
  }

  const worked = useMemo(() => (shown ? [
    ...(shown.worked ?? []),
    ...(shown.forward?.worked ?? []).map((s) => ({ term: `${t('bio.primerFwdTag')} · ${s.term}`, value: s.value, detail: s.detail })),
    ...(shown.reverse?.worked ?? []).map((s) => ({ term: `${t('bio.primerRevTag')} · ${s.term}`, value: s.value, detail: s.detail })),
  ] : []), [shown, t]);

  const primers = [
    { key: 'fwd', label: t('bio.primerFwd'), data: shown.forward },
    ...(shown.reverse ? [{ key: 'rev', label: t('bio.primerRev'), data: shown.reverse }] : []),
  ];

  return (
    <div className="primer-results">
      <ResultCard
        title={t('bio.mode_primerTm')} value={fmt(shown.taTaqC, 1)} raw={shown.taTaqC} unit="°C"
        warning={shown.mismatchWarning ? t('bio.primerMismatchWarn', { delta: fmt(shown.deltaTmC, 2) }) : null}
        note={t('bio.primerSummaryNote', { taTaq: fmt(shown.taTaqC, 1), taHf: fmt(shown.taHighFidelityC, 1) })}
        rows={[
          { label: t('bio.primerTaTaq'), value: fmt(shown.taTaqC, 1), unit: '°C', raw: shown.taTaqC },
          { label: t('bio.primerTaHighFidelity'), value: fmt(shown.taHighFidelityC, 1), unit: '°C', raw: shown.taHighFidelityC },
          ...(shown.reverse ? [{ label: t('bio.primerDeltaTm'), value: fmt(shown.deltaTmC, 2), unit: '°C', raw: shown.deltaTmC }] : []),
        ]}
        onSave={onSave} locale={locale}
      >
        <div className="primer-cards-grid">
          {primers.map(({ key, label, data }) => (
            <div className="primer-card" key={key}>
              <div className="primer-card-head">
                <span className="primer-card-title">{label}</span>
                <div className="primer-card-badges">
                  <span className="primer-stat-badge">{`${data.length} nt`}</span>
                  <span className="primer-stat-badge">{`${fmt(data.gcPct, 1)}% GC`}</span>
                  <span className={`primer-clamp-badge ${data.gcClamp3Prime ? 'is-ok' : 'is-none'}`}>
                    {data.gcClamp3Prime && <Icons.check />}
                    <span>{t(data.gcClamp3Prime ? 'bio.primerGcClampYes' : 'bio.primerGcClampNo')}</span>
                  </span>
                </div>
              </div>
              <div className="primer-tm-row">
                <div className="primer-tm-primary"><span>{t('bio.primerTmNn')}</span><strong>{`${fmt(data.tmC, 2)} °C`}</strong></div>
                <div className="primer-tm-secondary"><span>{t('bio.primerTmWallace')}</span><strong>{`${fmt(data.tmWallaceC, 1)} °C`}</strong></div>
              </div>
              <div className="primer-props-grid">
                <div><span>{t('bio.primerMw')}</span><strong>{`${fmtSci(data.mw, 4)} g/mol`}</strong></div>
                <div><span>{t('bio.primerEpsilon260')}</span><strong>{`${fmtSci(data.epsilon260, 4)} L/(mol·cm)`}</strong></div>
                <div><span>{t('bio.primerDeltaH')}</span><strong>{`${fmt(data.dH, 2)} kcal/mol`}</strong></div>
                <div><span>{t('bio.primerDeltaS')}</span><strong>{`${fmt(data.dS, 2)} cal/(mol·K)`}</strong></div>
                <div><span>{t('bio.primerDeltaG37')}</span><strong>{`${fmt(data.dG37, 2)} kcal/mol`}</strong></div>
                {data.isSelfComp && <div><span>{t('bio.primerSelfComp')}</span><strong>{t('bio.primerSelfCompYes')}</strong></div>}
              </div>
              <div className="primer-revcomp-row">
                <span className="primer-revcomp-label">{t('bio.primerRevComp')}</span>
                <code className="primer-revcomp-seq">{data.revComp}</code>
                <button
                  type="button" className={`copy-result-btn${copiedPrimer === key ? ' is-copied' : ''}`}
                  onClick={() => handleCopyRevComp(key, data.revComp)}
                  aria-label={copiedPrimer === key ? t('common.copied') : t('bio.primerCopyRevComp')}
                >
                  {copiedPrimer === key ? <Icons.check /> : <Icons.copy />}
                </button>
              </div>
            </div>
          ))}
        </div>
        <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
      </ResultCard>
    </div>
  );
}
