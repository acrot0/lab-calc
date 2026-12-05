import React, { useState, useEffect, useMemo, useRef } from 'react';
import { NumField, Result, Warn } from '../../components/Fields.jsx';
import { fmt, fmtSci } from '../../format.mjs';
import { useI18n } from '../../LocaleContext.jsx';
import { Icons } from '../../icons.jsx';

export function BioPrimerFields({
  forward,
  setForward,
  reverse,
  setReverse,
  oligoConcNm,
  setOligoConcNm,
  naMm,
  setNaMm,
}) {
  const { t } = useI18n();

  return (
    <>
      <div className="field">
        <label htmlFor="bio-primer-fwd">{t('bio.primerForward')}</label>
        <input
          id="bio-primer-fwd"
          type="text"
          value={forward}
          spellCheck="false"
          placeholder="GTAAAACGACGGCCAGT"
          onChange={(e) => setForward(e.target.value)}
          style={{ fontFamily: 'var(--font-num)', letterSpacing: '0.06em' }}
        />
        <div className="hint">{t('bio.primerSeqHint')}</div>
      </div>
      <div className="field">
        <label htmlFor="bio-primer-rev">{t('bio.primerReverse')}</label>
        <input
          id="bio-primer-rev"
          type="text"
          value={reverse}
          spellCheck="false"
          placeholder="CAGGAAACAGCTATGAC"
          onChange={(e) => setReverse(e.target.value)}
          style={{ fontFamily: 'var(--font-num)', letterSpacing: '0.06em' }}
        />
        <div className="hint">{t('bio.primerReverseHint')}</div>
      </div>
      <div className="row">
        <NumField
          label={t('bio.primerOligoConc')}
          value={oligoConcNm}
          onChange={setOligoConcNm}
          min="0"
          hint={t('bio.primerOligoConcHint')}
        />
        <NumField
          label={t('bio.primerNaMm')}
          value={naMm}
          onChange={setNaMm}
          min="0"
          hint={t('bio.primerNaMmHint')}
        />
      </div>
    </>
  );
}

export function BioPrimerResults({ shown }) {
  const { t } = useI18n();
  const [copiedPrimer, setCopiedPrimer] = useState(null);
  const copyTimerRef = useRef(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  async function handleCopyRevComp(key, seq) {
    try {
      await navigator?.clipboard?.writeText?.(seq);
    } catch {
      // Clipboard may be unavailable in restricted contexts; still surface feedback.
    }
    setCopiedPrimer(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedPrimer(null), 1500);
  }

  const worked = useMemo(() => {
    if (!shown) return null;
    return [
      ...(shown.worked ?? []),
      ...(shown.forward?.worked ?? []).map((step) => ({
        term: `${t('bio.primerFwdTag')} · ${step.term}`,
        value: step.value,
        detail: step.detail,
      })),
      ...(shown.reverse?.worked ?? []).map((step) => ({
        term: `${t('bio.primerRevTag')} · ${step.term}`,
        value: step.value,
        detail: step.detail,
      })),
    ];
  }, [shown, t]);

  const primers = [
    { key: 'fwd', label: t('bio.primerFwd'), data: shown.forward },
    ...(shown.reverse ? [{ key: 'rev', label: t('bio.primerRev'), data: shown.reverse }] : []),
  ];

  return (
    <div className="primer-results">
      <Result
        value={fmt(shown.taTaqC, 1)}
        unit="°C"
        note={t('bio.primerSummaryNote', {
          taTaq: fmt(shown.taTaqC, 1),
          taHf: fmt(shown.taHighFidelityC, 1),
        })}
        rows={[
          [t('bio.primerTaTaq'), `${fmt(shown.taTaqC, 1)} °C`],
          [t('bio.primerTaHighFidelity'), `${fmt(shown.taHighFidelityC, 1)} °C`],
          ...(shown.reverse
            ? [[t('bio.primerDeltaTm'), `${fmt(shown.deltaTmC, 2)} °C`]]
            : []),
        ]}
        worked={worked}
      />

      {shown.mismatchWarning && (
        <Warn>{t('bio.primerMismatchWarn', { delta: fmt(shown.deltaTmC, 2) })}</Warn>
      )}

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
                  <span>
                    {t(data.gcClamp3Prime ? 'bio.primerGcClampYes' : 'bio.primerGcClampNo')}
                  </span>
                </span>
              </div>
            </div>

            <div className="primer-tm-row">
              <div className="primer-tm-primary">
                <span>{t('bio.primerTmNn')}</span>
                <strong>{`${fmt(data.tmC, 2)} °C`}</strong>
              </div>
              <div className="primer-tm-secondary">
                <span>{t('bio.primerTmWallace')}</span>
                <strong>{`${fmt(data.tmWallaceC, 1)} °C`}</strong>
              </div>
            </div>

            <div className="primer-props-grid">
              <div>
                <span>{t('bio.primerMw')}</span>
                <strong>{`${fmtSci(data.mw, 4)} g/mol`}</strong>
              </div>
              <div>
                <span>{t('bio.primerEpsilon260')}</span>
                <strong>{`${fmtSci(data.epsilon260, 4)} L/(mol·cm)`}</strong>
              </div>
              <div>
                <span>{t('bio.primerDeltaH')}</span>
                <strong>{`${fmt(data.dH, 2)} kcal/mol`}</strong>
              </div>
              <div>
                <span>{t('bio.primerDeltaS')}</span>
                <strong>{`${fmt(data.dS, 2)} cal/(mol·K)`}</strong>
              </div>
              <div>
                <span>{t('bio.primerDeltaG37')}</span>
                <strong>{`${fmt(data.dG37, 2)} kcal/mol`}</strong>
              </div>
              {data.isSelfComp && (
                <div>
                  <span>{t('bio.primerSelfComp')}</span>
                  <strong>{t('bio.primerSelfCompYes')}</strong>
                </div>
              )}
            </div>

            <div className="primer-revcomp-row">
              <span className="primer-revcomp-label">{t('bio.primerRevComp')}</span>
              <code className="primer-revcomp-seq">{data.revComp}</code>
              <button
                type="button"
                className={`copy-result-btn${copiedPrimer === key ? ' is-copied' : ''}`}
                onClick={() => handleCopyRevComp(key, data.revComp)}
                aria-label={copiedPrimer === key ? t('common.copied') : t('bio.primerCopyRevComp')}
                title={copiedPrimer === key ? t('common.copied') : t('bio.primerCopyRevComp')}
              >
                {copiedPrimer === key ? <Icons.check /> : <Icons.copy />}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
