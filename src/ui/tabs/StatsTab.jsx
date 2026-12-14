import words from '../locales/instruments/StatsTab.mjs';
import { useExclusions, RestorePoints } from '../primitives/use-exclusions.jsx';
import { useMemo, useState } from 'react';
import { describe as describeStats, dixon, grubbs, meanConfidenceInterval, rsd, tTest, fTest } from '../../core/stats-dist';
import { significantFigures, roundToSignificant } from '../../core/uncertainty';
import { Workbench, WorkbenchForm, WorkbenchOutput, FieldControl, ResultCard, SciPlot, WorkedSteps } from '../primitives';
import { ApparatusArt } from '../components/Illustrations.jsx';
import { fmt, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { errorMessage } from '../errors.mjs';
import { recordSummary } from '../summaries.mjs';

const DEFAULT_A = '10.02, 10.05, 9.98, 10.01, 10.03';

function parseSeries(text) {
  const values = [], bad = [];
  for (const p of String(text ?? '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const v = Number(p);
    if (Number.isFinite(v)) values.push(v); else bad.push(p);
  }
  return { values, bad };
}

export default function StatsTab({ onRecord, onSave, restored }) {
  const { t, locale } = useI18n();
  const exclusions = useExclusions(restored);
  const saveRecord = onRecord ?? onSave ?? (() => {});
  const [seriesA, setSeriesA] = useState(restored?.seriesA ?? DEFAULT_A);
  const [seriesB, setSeriesB] = useState(restored?.seriesB ?? '');
  const [confidence, setConfidence] = useState(restored?.confidence != null ? String(restored.confidence) : '95');
  const [tail, setTail] = useState(restored?.tail ?? 'two');
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);

  const parsed = useMemo(() => {
    const a = parseSeries(seriesA), b = parseSeries(seriesB);
    return { raw: a.values, a: { ...a, values:exclusions.active(a.values) }, b, bad: [...a.bad, ...b.bad] };
  }, [seriesA, seriesB, exclusions.indices]);

  const summary = useMemo(() => {
    if (parsed.a.values.length < 2) return null;
    try { return { describe: describeStats(parsed.a.values), rsd: rsd(parsed.a.values) }; } catch { return null; }
  }, [parsed.a.values]);

  const quoted = useMemo(() => {
    if (!summary) return null;
    const { mean, sem } = summary.describe;
    if (!sem) return { mean, figures: null };
    const figures = significantFigures({ value: mean, unc: sem });
    return { mean: figures ? roundToSignificant(mean, figures) : mean, figures };
  }, [summary]);

  function run() {
    try {
      const conf = n(confidence) / 100, a = parsed.a.values, b = parsed.b.values;
      const attempt = (fn) => { try { return { value: fn(), error: null }; } catch (e) { return { value: null, error: e }; } };
      const tResult = b.length >= 2 ? attempt(() => tTest(a, b)) : { value: null, error: null };
      const fResult = b.length >= 2 ? attempt(() => fTest(a, b)) : { value: null, error: null };
      const result = {
        confidence: conf, tail, describeA: describeStats(a), rsdA: rsd(a), interval: meanConfidenceInterval(a, { confidence: conf }),
        grubbs: a.length >= 3 ? attempt(() => grubbs(a, { tail })).value : null,
        dixon: a.length >= 3 && a.length <= 30 ? attempt(() => dixon(a, { tail })).value : null,
        tTest: tResult.value, tTestError: tResult.error, fTest: fResult.value, fTestError: fResult.error,
      };
      setOut(result); setErr(null);
      const outputs = { mean: result.describeA.mean, sd: result.describeA.sd, n: result.describeA.n };
      saveRecord({
        kind: 'stats',
        inputs: { seriesA, seriesB, confidence, tail, ...exclusions.record },
        outputs,
        summary: recordSummary({ kind: 'stats', inputs: { seriesA, seriesB, confidence }, outputs }, t),
      });
    } catch (e) { setErr(errorMessage(e, t)); setOut(null); }
  }

  const worked = useMemo(() => {
    if (!out) return [];
    const d = out.describeA, count = d.n, dof = count - 1, pct = fmt(out.confidence * 100, 0);
    const sum = parsed.a.values.reduce((acc, x) => acc + x, 0);
    return [
      { term: t('stats.mean'), value: t('common.worked_Mean', { sum: fmt(sum, 6), n: count, mean: fmt(d.mean, 6) }) },
      { term: t('stats.sd'), value: t('common.worked_Sd', { ss: fmt(d.ss, 6), dof, sd: d.sd === null ? '—' : fmt(d.sd, 6) }) },
      ...(d.sem !== null ? [
        { term: t('stats.sem'), value: t('common.worked_Sem', { sd: fmt(d.sd, 6), n: count, sem: fmt(d.sem, 6) }) },
        { term: t('stats.dof'), value: t('common.worked_CiDof', { n: count, dof }) },
        { term: t('stats.tValue'), value: t('common.worked_TQuantile', { pct, dof, t: fmt(out.interval.t, 4) }) },
        { term: t('stats.halfWidth'), value: t('common.worked_CiHalf', { t: fmt(out.interval.t, 4), sem: fmt(d.sem, 6), half: fmt(out.interval.halfWidth, 5) }) },
        { term: `CI ${pct}%`, value: t('common.worked_CiInterval', { mean: fmt(d.mean, 5), half: fmt(out.interval.halfWidth, 5), low: fmt(out.interval.low, 5), high: fmt(out.interval.high, 5) }) },
      ] : []),
      ...(out.rsdA != null ? [{ term: t('stats.rsd'), value: t('common.worked_Rsd', { sd: fmt(d.sd, 6), mean: fmt(d.mean, 6), rsd: fmt(out.rsdA, 4) }) }] : []),
    ];
  }, [out, parsed.a.values, t]);

  const tailOpts = [
    { value: 'two', label: t('uiV3.statsTailTwo') },
    { value: 'high', label: t('uiV3.statsTailHigh') },
    { value: 'low', label: t('uiV3.statsTailLow') },
  ];

  return (
    <Workbench hasOutput={Boolean(summary || out || err)}>
      <WorkbenchForm title={t('tabs.stats')} headerAction={<ApparatusArt tab="stats" size={36} />} actions={<button type="button" className="lc-btn lc-btn--primary primary" onClick={run} disabled={parsed.a.values.length < 2}>{t('stats.runTests')}</button>}>
        <div className="lc-form-grid">
          <FieldControl kind="textarea" label={t('stats.sampleA')} value={seriesA} onChange={v => {exclusions.reset(); setOut(null); setSeriesA(v);}} rows={3} fullWidth hint={t('stats.seriesHint')} error={parsed.a.bad.length ? t('stats.badNumbers', { values: parsed.a.bad.join(', ') }) : null} />
          <FieldControl kind="textarea" label={t('stats.sampleB')} value={seriesB} onChange={v => {setOut(null); setSeriesB(v);}} rows={3} fullWidth hint={t('stats.seriesHint')} error={parsed.b.bad.length ? t('stats.badNumbers', { values: parsed.b.bad.join(', ') }) : null} />
          <FieldControl kind="number" label={t('stats.confidence')} value={confidence} onChange={setConfidence} min="1" hint={t('stats.confidenceHint')} />
          <FieldControl kind="segmented" label={t('uiV3.statsTailLabel')} value={tail} onChange={setTail} options={tailOpts} />
        </div>
        <RestorePoints exclusions={exclusions} locale={locale} onReset={()=>{exclusions.reset();setOut(null);}} />
      </WorkbenchForm>
      <WorkbenchOutput>
        {err && <div className="lc-banner lc-banner--err msg-err" role="alert">{err}</div>}
        {parsed.bad.length > 0 && <div className="lc-banner lc-banner--warn" role="status">{t('stats.badNumbers', { values: parsed.bad.join(', ') })}</div>}
        {summary && quoted && (
          <ResultCard
            title={t('stats.mean')} value={fmt(quoted.mean, 6)} raw={quoted.mean} unit={quoted.figures ? t('stats.figures', { n: quoted.figures }) : ''} note={t('stats.meanNote')} locale={locale}
            rows={[
              { label: t('stats.n'), value: String(summary.describe.n), raw: summary.describe.n },
              { label: t('stats.sd'), value: fmt(summary.describe.sd, 5), raw: summary.describe.sd ?? undefined },
              { label: t('stats.sem'), value: fmt(summary.describe.sem, 5), raw: summary.describe.sem ?? undefined },
              { label: t('stats.rsd'), value: summary.rsd === null ? '—' : `${fmt(summary.rsd * 100, 3)}%`, raw: summary.rsd != null ? summary.rsd * 100 : undefined },
              { label: t('stats.median'), value: fmt(summary.describe.median, 5), raw: summary.describe.median },
              { label: t('stats.range'), value: fmt(summary.describe.range, 5), raw: summary.describe.range },
            ]}
          />
        )}
        {out && (
          <>
            <ResultCard
              title={t('stats.ciUnit', { pct: fmt(out.confidence * 100, 0) })} value={`${fmt(out.interval.low, 5)} – ${fmt(out.interval.high, 5)}`}
              unit={t('stats.ciUnit', { pct: fmt(out.confidence * 100, 0) })} note={t('stats.ciNote', { t: fmt(out.interval.t, 4), n: out.interval.n })} onSave={run} locale={locale}
              rows={[{ label: t('stats.halfWidth'), value: `± ${fmt(out.interval.halfWidth, 5)}`, raw: out.interval.halfWidth }, { label: t('stats.tValue'), value: fmt(out.interval.t, 4), raw: out.interval.t }, { label: t('stats.dof'), value: String(out.interval.n - 1), raw: out.interval.n - 1 }]}
            >
              <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
            </ResultCard>
            {out.grubbs && <div className={`lc-banner ${out.grubbs.isOutlier ? 'lc-banner--warn' : 'lc-banner--info'}`}><strong>{t('stats.grubbs')} ({out.grubbs.tail})</strong> — {t('stats.grubbsResult', { G: fmt(out.grubbs.G, 4), crit: fmt(out.grubbs.critical, 4) })} {out.grubbs.isOutlier ? t('stats.grubbsFlagged', { value: fmt(out.grubbs.value, 6) }) : t('stats.grubbsKept')}</div>}
            {out.dixon && <div className={`lc-banner ${out.dixon.isOutlier ? 'lc-banner--warn' : 'lc-banner--info'}`}><strong>{t('stats.dixon')} ({out.dixon.statistic}/{out.dixon.tail})</strong> — {t('stats.dixonResult', { Q: fmt(out.dixon.Q, 4), crit: fmt(out.dixon.critical, 4), end: out.dixon.end === 'high' ? t('stats.highEnd') : out.dixon.end === 'low' ? t('stats.lowEnd') : '—' })} {out.dixon.isOutlier ? t('stats.dixonFlagged') : t('stats.dixonKept')}</div>}
            {out.tTestError && <div className="lc-banner lc-banner--info"><strong>{t('stats.tTest')}</strong> — {t('stats.testUnavailable', { reason: errorMessage(out.tTestError, t) })}</div>}
            {out.tTest && <div className={`lc-banner ${out.tTest.significant ? 'lc-banner--warn' : 'lc-banner--info'}`}><strong>{t('stats.tTest')}</strong> — {t('stats.tTestResult', { t: fmt(out.tTest.t, 4), df: fmt(out.tTest.df, 2), crit: fmt(out.tTest.critical, 4) })} {out.tTest.significant ? t('stats.tDiffers') : t('stats.tSame')}</div>}
            {out.fTestError && <div className="lc-banner lc-banner--info"><strong>{t('stats.fTest')}</strong> — {t('stats.testUnavailable', { reason: errorMessage(out.fTestError, t) })}</div>}
            {out.fTest && <div className={`lc-banner ${out.fTest.differs ? 'lc-banner--warn' : 'lc-banner--info'}`}><strong>{t('stats.fTest')}</strong> — {t('stats.fTestResult', { F: fmt(out.fTest.F, 4), df1: out.fTest.df1, df2: out.fTest.df2, p: fmt(out.fTest.p, 4) })} {out.fTest.differs ? t('stats.fDiffers') : t('stats.fSame')}</div>}
          </>
        )}
        {!summary && !out && !err && <div className="lc-empty"><ApparatusArt tab="stats" size={56} /></div>}
        {parsed.raw.length>1 && <SciPlot xLabel={words.index[locale==='zh' ? 0 : 1]} yLabel="A" height={230}
          series={[{id:'a',kind:'scatter',label:t('stats.sampleA'),data:parsed.raw.map((y,i)=>({x:i+1,y}))}]}
          referenceLines={summary?[{axis:'y',value:summary.describe.mean,label:t('stats.mean')}]:[]}
          excludedIndices={exclusions.indices}
          onTogglePoint={i=>{ const next=exclusions.toggle(i); if(parsed.raw.length-next.length>=2){exclusions.set(next); setOut(null);} }} />}
      </WorkbenchOutput>
    </Workbench>
  );
}
