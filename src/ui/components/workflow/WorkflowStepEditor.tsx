import { useI18n } from '../../preferences-bindings.jsx';
import { Icons, ICON_SIZE } from '../../icons.jsx';
import { errorMessage } from '../../errors.mjs';
import type { useWorkflow } from './useWorkflow';
import { formatStepSummary } from './workflow-summary';
import WorkflowFields from './WorkflowFields.jsx';

export default function WorkflowStepEditor({model, index}: {model: ReturnType<typeof useWorkflow>; index: number}) {
  const {t} = useI18n();
  const {steps, evaluation, moveStep, removeStep} = model;
  const step = steps[index]!;
  const result = evaluation.steps[index]!;
  const title = t(step.titleKey || 'workflow.stepType.' + step.type);
  const number = t('workflow.stepNumber', {n: index + 1});
  return <section className="lc-flow-step" id={'wf-node-' + step.id} aria-label={number + ' ' + title}>
    <header>
      <strong>{number} · {title}</strong>
      <button type="button" className="icon-btn" disabled={index === 0}
        aria-label={t('workflow.moveUp')} onClick={() => moveStep(index, -1)}>
        <Icons.caret size={ICON_SIZE.inline} style={{transform: 'rotate(180deg)'}} aria-hidden />
      </button>
      <button type="button" className="icon-btn" disabled={index === steps.length - 1}
        aria-label={t('workflow.moveDown')} onClick={() => moveStep(index, 1)}>
        <Icons.caret size={ICON_SIZE.inline} aria-hidden />
      </button>
      <button type="button" className="icon-btn" aria-label={t('workflow.removeStep')} onClick={() => removeStep(index)}>
        <Icons.remove size={ICON_SIZE.inline} aria-hidden />
      </button>
    </header>
    {result.retargeted && <p className="lc-workflow-retargeted">{t('workflow.retargeted')}</p>}
    <WorkflowFields model={model} index={index} />
    {result.warnings.map((warning,i) => <p key={i} className="lc-banner lc-banner--warn">
      {t('workflow.linkWarn.' + warning.reason, {field: warning.targetField ?? '', source: warning.sourceField ?? ''})}
    </p>)}
    {result.error && <div className="lc-banner lc-banner--err" role="alert">{errorMessage(result.error,t)}</div>}
    {result.output && <dl>{formatStepSummary(result,t).map(([name, value]) =>
      <div key={String(name)}><dt>{name}</dt><dd>{value}</dd></div>
    )}</dl>}
  </section>;
}
