import words from '../locales/instruments/WorkflowTab.mjs';
import { useMemo, useState, lazy, Suspense } from 'react';
import { WORKFLOW_PRESETS, WORKFLOW_STEP_TYPES } from '../../core/bench';
import { FieldControl, Workbench, WorkbenchForm, WorkbenchOutput, ResultCard, WorkedSteps } from '../primitives';
import BenchMode from '../components/BenchMode.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { fmt, fmtSci } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { useWorkflow } from '../components/workflow/useWorkflow';
import { formatStepSummary } from '../components/workflow/workflow-summary';
import WorkflowStepEditor from '../components/workflow/WorkflowStepEditor';
import ReactionGuard from '../components/ReactionGuard.jsx';

const WorkflowCanvas = lazy(() => import('../components/workflow/WorkflowCanvas'));
const SCALE_PRESETS = [0.25, 0.5, 1, 2, 5, 10];

export default function WorkflowTab(props) {
  const { t, locale } = useI18n();
  const zh = locale === 'zh';
  const model = useWorkflow(props);
  const { steps, presetId, activePreset, savedPacks, draftFailed, selectPreset, selectSavedPack,
    scaleFactor, setScaleFactor, applyScaleToBase, evaluation, succeededCount,
    addMenuRef, addOpen, setAddOpen, addStep, benchOpen, setBenchOpen, handleSaveRecord } = model;
  const [visible, setVisible] = useState(() => !globalThis.matchMedia?.('(width < 768px)').matches);
  const [selected, setSelected] = useState(null);
  const focus = steps.find(step => step.id === selected) ?? steps[0];
  const canvas = visible && steps.length > 0;
  const reagents = steps.map(step => step.inputs?.formula).filter(name => typeof name === 'string' && name.length > 0);
  const worked = useMemo(() => (
    evaluation.steps.map((stepEval, idx) => {
      const typeLabel = t(`workflow.stepType.${stepEval.type}`);
      const summaryPairs = formatStepSummary(stepEval, t);
      const valueText = stepEval.error
        ? t('workflow.summary.workedFailed')
        : summaryPairs.map(([k, v]) => `${k}: ${v}`).join(' · ');
      const pipeEntries = Object.entries(stepEval.pipedFields ?? {});
      const pipeDetail = pipeEntries.length > 0
        ? pipeEntries
          .map(([target, info]) => {
            const srcIdx = steps.findIndex((s) => s.id === info.sourceStepId);
            const scalePart = info.scale !== 1 ? ` ×${fmt(info.scale, 3)}` : '';
            return `${t(`workflow.field.${target}`)} ← #${srcIdx + 1} ${t(`workflow.field.${info.sourceField}`)}${scalePart}`;
          })
          .join('; ')
        : undefined;
      return {
        term: t('workflow.summary.workedStep', { n: idx + 1, type: typeLabel }),
        value: valueText,
        detail: pipeDetail,
      };
    })
  ), [evaluation.steps, steps, t]);

  const benchSteps = useMemo(() => (
    evaluation.mergedBenchSteps.map((s) => ({
      label: s.label,
      detail: s.detail,
    }))
  ), [evaluation.mergedBenchSteps]);

  const scaleLabel = `×${fmt(scaleFactor, 2)}`;
  return <>
    <section className="lc-flow" aria-label={t('workflow.topology')}>
      {draftFailed && <div className="lc-banner lc-banner--err" role="alert">{t('history.saveFailedTitle')}</div>}
      <div className="lc-flow-tools">
        <FieldControl kind="select" label={t('workflow.presetsTitle')} value={presetId ?? ''}
          onChange={id => { const preset = WORKFLOW_PRESETS.find(p => p.id === id); if (preset) selectPreset(preset); }}
          options={[{ value: '', label: words.custom[zh ? 0 : 1] }, ...WORKFLOW_PRESETS.map(p => ({
            value: p.id, label: t(`workflow.preset.${p.id}.title`) + ' · ' + t(`workflow.category.${p.category}`)
          }))]} />
        {savedPacks.length > 0 && <FieldControl kind="select" label={t('labpack.workflows')} value="" onChange={selectSavedPack}
          options={[{ value: '', label: t('labpack.chooseTemplate') }, ...savedPacks.map(({ id, name }) => ({ value: id, label: name }))]} />}
        <div className="lc-flow-views">
          <button type="button" className="lc-btn" aria-pressed={visible} onClick={() => setVisible(true)}>{words.canvas[zh ? 0 : 1]}</button>
          <button type="button" className="lc-btn" aria-pressed={!visible} onClick={() => setVisible(false)}>{words.list[zh ? 0 : 1]}</button>
        </div>
        <div ref={addMenuRef} className="lc-flow-add">
          <button type="button" className="lc-btn" aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen(!addOpen)}>
            <Icons.add size={ICON_SIZE.control} aria-hidden />{t('workflow.addStep')}
          </button>
          {addOpen && <div className="lc-flow-menu" role="menu" aria-label={t('workflow.addStepMenuLabel')}>
            {WORKFLOW_STEP_TYPES.map(type => <button type="button" role="menuitem" key={type} className="lc-btn"
              onClick={() => { addStep(type); setSelected(null); setVisible(false); }}>{t(`workflow.stepType.${type}`)}</button>)}
          </div>}
        </div>
        <button type="button" className="lc-btn" disabled={!benchSteps.length} onClick={() => setBenchOpen(true)}>
          <Icons.scale size={ICON_SIZE.control} aria-hidden />{t('bench.open')}
        </button>
      </div>
      {activePreset && <p className="lc-result-note">{t(`workflow.preset.${activePreset.id}.desc`)}</p>}
      <div className="lc-flow-scale">
        <label>{t('workflow.scaleLabel')} <output>{scaleLabel}</output>
          <input type="range" aria-label={t('workflow.scaleLabel')} min="-100" max="200" step="1" value={Math.round(Math.log10(scaleFactor) * 100)}
            aria-valuetext={scaleLabel} onChange={e => setScaleFactor(Number((10 ** (Number(e.target.value) / 100)).toFixed(2)))} />
        </label>
        {SCALE_PRESETS.map(factor => <button type="button" className="lc-btn lc-btn--sm" key={factor} aria-pressed={scaleFactor === factor}
          onClick={() => setScaleFactor(factor)}>×{factor}</button>)}
        {scaleFactor !== 1 && <button type="button" className="link-btn" onClick={applyScaleToBase}>
          {t('workflow.applyScale', { scale: fmt(scaleFactor, 2) })}</button>}
      </div>
      {canvas && <Suspense fallback={<p role="status">{t('workflow.topology')}</p>}>
        <WorkflowCanvas steps={steps} evaluation={evaluation} selected={focus.id} onSelect={setSelected}
          onWire={model.linkFieldFromUpstream} reaches={model.reaches} onDisconnect={model.unlinkField} />
      </Suspense>}
      {!canvas && <nav className="lc-workflow-topology" aria-label={t('workflow.topology')}>
        {evaluation.executionOrder.map((id,index) => <button type="button" className="lc-chip" key={id}
          onClick={() => document.getElementById('wf-node-' + id)?.scrollIntoView({ block: 'nearest' })}>
          {index + 1}. {t(`workflow.stepType.${evaluation.dag.stepResults[id]?.type}`)}
        </button>)}
      </nav>}
      {evaluation.cycle
        ? <div className="lc-banner lc-banner--err" role="alert">{t('errors.workflowCycle')} {evaluation.cycle.join(' → ')}</div>
        : <p className="lc-result-note">{t('workflow.reagentTotals', {
            mass: fmtSci(evaluation.steps.reduce((sum, step) => sum + (step.type === 'weigh' ? step.output?.massG ?? 0 : 0), 0), 5),
            diluent: fmtSci(evaluation.steps.reduce((sum, step) => sum + (step.output?.diluentVolumeMl ?? 0) + (step.output?.totalDiluentUl ?? 0) / 1000, 0), 5),
          })}</p>}
      {reagents.length > 1 && <ReactionGuard reagents={reagents} />}
    </section>
    <Workbench hasOutput>
      <WorkbenchForm>
        {!steps.length && <p className="lc-result-note">{t('workflow.emptyChain')}</p>}
        {steps.map((step, index) => (!canvas || step === focus) && <WorkflowStepEditor key={step.id} model={model} index={index} />)}
      {/* Save Action */}
      <div style={{ marginTop: 'var(--s4)', display: 'flex', flexWrap: 'wrap', gap: 'var(--s2)' }}>
        <button
          type="button"
          className="primary"
          disabled={steps.length === 0 || !evaluation.ok}
          onClick={handleSaveRecord}
        >
          <Icons.check size={ICON_SIZE.control} aria-hidden="true" />
          {t('workflow.saveRecord')}
        </button>
      </div>

      </WorkbenchForm>
      <WorkbenchOutput>
      <ResultCard share
        value={`${succeededCount}/${evaluation.totalSteps}`}
        unit={t('workflow.summary.unit')}
        title={activePreset ? t(`workflow.preset.${activePreset.id}.title`) : t('tabs.workflow')}
        note={evaluation.failedCount === 0
          ? t('workflow.summary.noteOk', {
            succeeded: succeededCount,
            total: evaluation.totalSteps,
            scale: fmt(evaluation.scaleFactor, 2),
          })
          : t('workflow.summary.noteFail', {
            succeeded: succeededCount,
            total: evaluation.totalSteps,
            failed: evaluation.failedCount,
            scale: fmt(evaluation.scaleFactor, 2),
          })}
        rows={[
          [t('workflow.summary.totalSteps'), String(evaluation.totalSteps)],
          [t('workflow.summary.succeededSteps'), String(succeededCount)],
          [t('workflow.summary.failedSteps'), String(evaluation.failedCount)],
          [t('workflow.summary.scaleFactor'), scaleLabel],
          [t('workflow.summary.benchSteps'), String(evaluation.mergedBenchSteps.length)],
        ].map(([label, value]) => ({ label, value }))}
        locale={locale}
      >
        <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
      </ResultCard>
      </WorkbenchOutput>

      <BenchMode
        open={benchOpen}
        onClose={() => setBenchOpen(false)}
        title={t('workflow.benchTitle', {
          name: activePreset ? t(`workflow.preset.${activePreset.id}.title`) : t('tabs.workflow'),
          scale: scaleLabel,
        })}
        steps={benchSteps}
      />
    </Workbench>
  </>;
}
