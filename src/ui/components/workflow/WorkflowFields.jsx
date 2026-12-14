import { workflowPorts, collectStepLinks } from '../../../core/bench';
import { portFor, unitFactor } from '../../../core/dag';
import { FieldControl } from '../../primitives';
import { useI18n } from '../../preferences-bindings.jsx';
import { fmt } from '../../format.mjs';
import { Icons, ICON_SIZE } from '../../icons.jsx';

function parseNumericInput(raw) {
  if (raw === '' || raw === null || raw === undefined) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

export default function WorkflowFields({ model, index }) {
  const { t } = useI18n();
  const { steps, evaluation, updateStepInput, linkingTarget, setLinkingTarget, unlinkField,
    linkFieldFromUpstream, reaches, updateGibsonInsert, addGibsonInsert, removeGibsonInsert } = model;
  const renderNumberInput = (step, stepEval, stepIndex, fieldKey, labelKey, opts = {}) => {
    const piped = stepEval?.pipedFields?.[fieldKey];
    const sourceIdx = piped ? steps.findIndex((s) => s.id === piped.sourceStepId) : -1;
    const isLinkingThis = linkingTarget?.stepIndex === stepIndex && linkingTarget?.fieldKey === fieldKey;
    const currentLink = collectStepLinks(step).find((link) => link?.targetField === fieldKey);
    const targetPort = portFor(workflowPorts(step).inputs, fieldKey);
    const upstreamOptions = isLinkingThis && targetPort ? steps.flatMap((up, upIdx) => up.id === step.id ? [] :
      Object.values(workflowPorts(up).outputs).map((port, index) => ({
        key: upIdx + ':' + index,
        sourceStepId: up.id,
        sourceField: port.key,
        factor: unitFactor(port, targetPort),
        fromUnit: port.unit,
        toUnit: targetPort.unit,
        cycle: isLinkingThis && reaches(step.id, up.id),
        label: `#${upIdx + 1} ${t(`workflow.stepType.${up.type}`)} · ${t(`workflow.field.${port.key}`)}`,
      }))) : [];

    const displayVal = piped
      ? piped.value
      : (step.inputs?.[fieldKey] ?? '');

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {(piped || currentLink) && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--s2)',
              padding: '2px 8px',
              borderRadius: 'var(--r-sm)',
              background: 'var(--accent-soft)',
              border: '1px solid var(--accent-line)',
              fontSize: 'var(--t-xs)',
              color: 'var(--accent)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>
              {!piped ? t('workflow.rejectedLink') : piped.scale !== 1
                ? t('workflow.pipedScaled', {
                  step: sourceIdx + 1,
                  field: t(`workflow.field.${piped.sourceField}`),
                  scale: fmt(piped.scale, 3),
                })
                : t('workflow.pipedFrom', {
                  step: sourceIdx + 1,
                  field: t(`workflow.field.${piped.sourceField}`),
                })}
            </span>
            <button
              type="button"
              className="link-btn"
              onClick={() => unlinkField(stepIndex, fieldKey, piped?.value)}
              style={{ color: 'var(--accent)', fontWeight: 600 }}
            >
              <Icons.close size={ICON_SIZE.inline} aria-hidden="true" />
              {t('workflow.unlink')}
            </button>
          </div>
        )}
        <FieldControl kind="number"
          id={`wf-${step.id}-${fieldKey}`}
          label={targetPort ? t(labelKey) + ' [' + targetPort.unit.replace('uL', 'µL') + ']' : t(labelKey)}
          value={displayVal}
          disabled={Boolean(piped)}
          hint={opts.hint}
          min={opts.min ?? '0'}
          step={opts.step}
          onChange={(raw) => updateStepInput(stepIndex, fieldKey, parseNumericInput(raw))}
        />
        {!piped && targetPort && steps.length > 1 && !opts.noLink && (
          <div style={{ marginTop: '-8px', marginBottom: 'var(--s2)' }}>
            {!isLinkingThis ? (
              <button
                type="button"
                className="link-btn"
                onClick={() => setLinkingTarget({ stepIndex, fieldKey })}
              >
                <Icons.branch size={ICON_SIZE.inline} aria-hidden="true" />
                {t('workflow.linkField')}
              </button>
            ) : (
              <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
                <select
                  aria-label={t('workflow.linkField')}
                  defaultValue=""
                  onChange={(e) => {
                    const selected = upstreamOptions.find((option) => option.key === e.target.value);
                    if (selected && selected.factor !== null && !selected.cycle) {
                      linkFieldFromUpstream(stepIndex, fieldKey, selected.sourceStepId, selected.sourceField);
                    }
                  }}
                  style={{
                    flex: 1,
                    height: '32px',
                    padding: '0 var(--s2)',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--r-sm)',
                    color: 'var(--text)',
                    fontSize: 'var(--t-xs)',
                  }}
                >
                  <option value="">{t('workflow.linkField')}</option>
                  <optgroup label={t('workflow.compatible')}>
                    {upstreamOptions.filter((opt) => opt.factor !== null && !opt.cycle).map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}{opt.factor !== 1 && ' · ' + opt.fromUnit + ' → ' + opt.toUnit + ' (×' + opt.factor + ')'}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={t('workflow.unavailable')}>
                    {upstreamOptions.filter((opt) => opt.factor === null || opt.cycle).map((opt) => (
                      <option key={opt.key} value={opt.key} disabled>{opt.label} · {t(opt.cycle ? 'workflow.linkCycle' : 'workflow.linkDimension')}</option>
                    ))}
                  </optgroup>
                </select>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setLinkingTarget(null)}
                >
                  {t('workflow.linkCancel')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderStepFields = (step, stepEval, index) => {
    const inp = step.inputs ?? {};
    switch (step.type) {
      case 'weigh':
        return (
          <>
            <div className="row">
              <FieldControl kind="text"
                id={`wf-${step.id}-formula`}
                label={t('workflow.field.formula')}
                value={inp.formula ?? ''}
                onChange={(v) => updateStepInput(index, 'formula', v)}
              />
              {renderNumberInput(step, stepEval, index, 'mw', 'workflow.field.mw', {
                hint: t('workflow.field.mwHint'),
                noLink: true,
              })}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'molarity', 'workflow.field.molarity')}
              {renderNumberInput(step, stepEval, index, 'volumeMl', 'workflow.field.volumeMl')}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'actualMassG', 'weigh.balanceReading', { noLink: true })}
              {inp.actualMassG != null && <FieldControl kind="select" label={t('weigh.anchor')}
                value={inp.retargetMode ?? 'lock-concentration'} onChange={(mode) => updateStepInput(index, 'retargetMode', mode)}
                options={[{ value: 'lock-concentration', label: t('weigh.lockConcentration') }, { value: 'lock-volume', label: t('weigh.lockVolume') }]} />}
              {inp.actualMassG != null && renderNumberInput(step, stepEval, index, 'purityPct', 'weigh.purityInput', { noLink: true, hint: '100%' })}
            </div>
          </>
        );
      case 'dilute':
        return (
          <div className="row">
            {renderNumberInput(step, stepEval, index, 'stockConc', 'workflow.field.stockConc')}
            {renderNumberInput(step, stepEval, index, 'targetConc', 'workflow.field.targetConc')}
            {renderNumberInput(step, stepEval, index, 'targetVolumeMl', 'workflow.field.targetVolumeMl')}
          </div>
        );
      case 'buffer':
        return (
          <>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'pKa', 'workflow.field.pKa', { min: undefined })}
              {renderNumberInput(step, stepEval, index, 'targetPh', 'workflow.field.targetPh', { min: undefined })}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'totalMolarity', 'workflow.field.totalMolarity')}
              {renderNumberInput(step, stepEval, index, 'volumeMl', 'workflow.field.volumeMl')}
            </div>
          </>
        );
      case 'series':
        return (
          <>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'startConc', 'workflow.field.startConc')}
              {renderNumberInput(step, stepEval, index, 'factor', 'workflow.field.factor')}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'steps', 'workflow.field.steps', { min: '1', step: '1' })}
              {renderNumberInput(step, stepEval, index, 'stepVolumeMl', 'workflow.field.stepVolumeMl')}
            </div>
          </>
        );
      case 'plate':
        return (
          <>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'topConc', 'workflow.field.topConc')}
              {renderNumberInput(step, stepEval, index, 'factor', 'workflow.field.factor')}
              {renderNumberInput(step, stepEval, index, 'steps', 'workflow.field.steps', { min: '1', step: '1' })}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'wellVolumeUl', 'workflow.field.wellVolumeUl')}
              {renderNumberInput(step, stepEval, index, 'replicates', 'workflow.field.replicates', { min: '1', step: '1' })}
              {renderNumberInput(step, stepEval, index, 'blankWells', 'workflow.field.blankWells', { min: '0', step: '1' })}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'overagePct', 'workflow.field.overagePct')}
              <div className="field">
                <span className="field-label">{t('workflow.field.direction')}</span>
                <div className="seg" role="radiogroup" aria-label={t('workflow.field.direction')}>
                  {['across', 'down'].map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      className={`seg-btn${(inp.direction ?? 'across') === dir ? ' is-on' : ''}`}
                      aria-pressed={(inp.direction ?? 'across') === dir}
                      onClick={() => updateStepInput(index, 'direction', dir)}
                    >
                      {dir === 'across' ? t('workflow.field.directionAcross') : t('workflow.field.directionDown')}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        );
      case 'gel':
        return (
          <>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'resolvingPct', 'workflow.field.resolvingPct')}
              {renderNumberInput(step, stepEval, index, 'resolvingVolumeMl', 'workflow.field.resolvingVolumeMl')}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'stackingPct', 'workflow.field.stackingPct')}
              {renderNumberInput(step, stepEval, index, 'stackingVolumeMl', 'workflow.field.stackingVolumeMl')}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'gelCount', 'workflow.field.gelCount', { min: '1', step: '1' })}
              {renderNumberInput(step, stepEval, index, 'acrylamideStockPct', 'workflow.field.acrylamideStockPct')}
            </div>
          </>
        );
      case 'gibson': {
        const inserts = Array.isArray(inp.inserts) ? inp.inserts : [];
        return (
          <>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'vectorLengthBp', 'workflow.field.vectorLengthBp', { min: '1', step: '1' })}
              {renderNumberInput(step, stepEval, index, 'vectorConcNgUl', 'workflow.field.vectorConcNgUl')}
            </div>
            <div className="row">
              {renderNumberInput(step, stepEval, index, 'vectorPmol', 'workflow.field.vectorPmol')}
              {renderNumberInput(step, stepEval, index, 'totalVolumeUl', 'workflow.field.totalVolumeUl')}
            </div>
            <div className="field">
              <span className="field-label">{t('workflow.field.kit')}</span>
              <div className="seg" role="radiogroup" aria-label={t('workflow.field.kit')}>
                {['nebuilder', 'gibson'].map((kit) => (
                  <button
                    key={kit}
                    type="button"
                    className={`seg-btn${(inp.kit ?? 'nebuilder') === kit ? ' is-on' : ''}`}
                    aria-pressed={(inp.kit ?? 'nebuilder') === kit}
                    onClick={() => updateStepInput(index, 'kit', kit)}
                  >
                    {kit === 'nebuilder' ? t('workflow.field.kitNebuilder') : t('workflow.field.kitGibson')}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', marginTop: 'var(--s2)' }}>
              <span style={{ fontSize: 'var(--t-sm)', fontWeight: 500, color: 'var(--text-mid)' }}>
                {t('workflow.field.inserts')}
              </span>
              {inserts.map((ins, insIdx) => (
                <div
                  key={insIdx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 96px), 1fr))',
                    gap: 'var(--s2)',
                    alignItems: 'end',
                  }}
                >
                  <FieldControl kind="text"
                    id={`wf-${step.id}-ins-${insIdx}-name`}
                    label={t('workflow.field.insertName')}
                    value={ins.name ?? ''}
                    onChange={(v) => updateGibsonInsert(index, insIdx, { name: v })}
                  />
                  <FieldControl kind="number"
                    id={`wf-${step.id}-ins-${insIdx}-len`}
                    label={t('workflow.field.insertLengthBp')}
                    value={ins.lengthBp ?? ''}
                    min="1"
                    step="1"
                    onChange={(v) => updateGibsonInsert(index, insIdx, { lengthBp: parseNumericInput(v) })}
                  />
                  <FieldControl kind="number"
                    id={`wf-${step.id}-ins-${insIdx}-conc`}
                    label={t('workflow.field.insertConcNgUl')}
                    value={ins.concNgUl ?? ''}
                    min="0"
                    onChange={(v) => updateGibsonInsert(index, insIdx, { concNgUl: parseNumericInput(v) })}
                  />
                  <FieldControl kind="number"
                    id={`wf-${step.id}-ins-${insIdx}-ratio`}
                    label={t('workflow.field.insertRatio')}
                    value={ins.ratio ?? ''}
                    min="0"
                    onChange={(v) => updateGibsonInsert(index, insIdx, { ratio: parseNumericInput(v) })}
                  />
                  {inserts.length > 1 && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={t('workflow.field.removeInsert')}
                      title={t('workflow.field.removeInsert')}
                      onClick={() => removeGibsonInsert(index, insIdx)}
                      style={{ marginBottom: 'var(--s4)' }}
                    >
                      <Icons.close size={ICON_SIZE.inline} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="control"
                  onClick={() => addGibsonInsert(index)}
                >
                  <Icons.add size={ICON_SIZE.inline} aria-hidden="true" />
                  {t('workflow.field.addInsert')}
                </button>
              </div>
            </div>
          </>
        );
      }
      default:
        return null;
    }
  };
  return renderStepFields(steps[index], evaluation.steps[index], index);
}
