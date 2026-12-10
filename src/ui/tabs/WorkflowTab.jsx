import React, { useEffect, useMemo, useRef, useState } from 'react';
import { WORKFLOW_PRESETS, WORKFLOW_STEP_TYPES, collectStepLinks, evaluateWorkflow, scaleWorkflowSteps, unlinkWorkflowField, workflowPorts } from '../../core/bench';
import { portFor, unitFactor } from '../../core/dag';
import { FieldControl, ResultCard, Workbench, WorkbenchForm, WorkbenchOutput, WorkedSteps } from '../primitives';
import BenchMode from '../components/BenchMode.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { fmt, fmtSci } from '../format.mjs';
import { errorMessage } from '../errors.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { useLedgerData } from '../state/ledger-data.jsx';

const SCALE_PRESETS = [0.25, 0.5, 1, 2, 5, 10];

const DEFAULT_STEP_INPUTS = {
  weigh: { formula: 'NaCl', molarity: 0.1, volumeMl: 100 },
  dilute: { stockConc: 1, targetConc: 0.1, targetVolumeMl: 50 },
  buffer: { pKa: 7.2, targetPh: 7.4, totalMolarity: 0.1, volumeMl: 100 },
  series: { startConc: 1, factor: 2, steps: 6, stepVolumeMl: 1 },
  plate: {
    topConc: 10,
    factor: 3,
    steps: 8,
    wellVolumeUl: 100,
    replicates: 3,
    blankWells: 1,
    direction: 'across',
    overagePct: 10,
  },
  gel: {
    resolvingPct: 10,
    resolvingVolumeMl: 5,
    stackingPct: 4,
    stackingVolumeMl: 2,
    gelCount: 1,
    acrylamideStockPct: 30,
  },
  gibson: {
    vectorLengthBp: 5000,
    vectorConcNgUl: 50,
    vectorPmol: 0.05,
    totalVolumeUl: 20,
    kit: 'nebuilder',
    inserts: [{ name: 'Insert 1', lengthBp: 1000, concNgUl: 40, ratio: 2 }],
  },
};

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = cloneValue(v);
    }
    return out;
  }
  return value;
}

function cloneSteps(steps) {
  return (Array.isArray(steps) ? steps : []).map((step, idx) => ({
    id: step?.id ?? `step-${idx + 1}`,
    type: step?.type ?? 'weigh',
    titleKey: step?.titleKey ?? null,
    inputs: cloneValue(step?.inputs ?? {}),
    links: Array.isArray(step?.links) ? step.links.map((l) => ({ ...l })) : [],
    ...(step?.refs ? { refs: cloneValue(step.refs) } : {}),
  }));
}

function nextStepId(steps) {
  const existing = new Set((steps ?? []).map((s) => s.id));
  let n = (steps?.length ?? 0) + 1;
  while (existing.has(`step-${n}`)) n += 1;
  return `step-${n}`;
}

function parseNumericInput(raw) {
  if (raw === '' || raw === null || raw === undefined) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

function formatStepSummary(stepEval, t) {
  const { type, output } = stepEval;
  if (!output) return [];
  switch (type) {
    case 'weigh':
      return [
        [t('workflow.out.massG'), `${fmtSci(output.massG, 3)} g`],
        ...(output.gravimetricAudit ? [[t('workflow.field.molarity'), fmtSci(output.molarity, 5) + ' mol/L']] : []),
        [t('workflow.out.molarMass'), `${fmt(output.molarMass, 2)} g/mol`],
        [t('workflow.out.moles'), `${fmtSci(output.moles, 3)} mol`],
        [t('workflow.out.finalVolumeMl'), `${fmtSci(output.finalVolumeMl, 3)} mL`],
      ];
    case 'dilute':
      return [
        [t('workflow.out.stockVolumeMl'), `${fmtSci(output.stockVolumeMl, 3)} mL`],
        [t('workflow.out.diluentVolumeMl'), `${fmtSci(output.diluentVolumeMl, 3)} mL`],
        [t('workflow.out.foldDilution'), `${fmt(output.foldDilution, 2)}×`],
      ];
    case 'buffer': {
      const items = [
        [t('workflow.out.ratio'), fmtSci(output.ratio, 3)],
      ];
      if (output.acidConc != null) {
        items.push([t('workflow.out.acidConc'), `${fmtSci(output.acidConc, 3)} mol/L`]);
        items.push([t('workflow.out.baseConc'), `${fmtSci(output.baseConc, 3)} mol/L`]);
      }
      if (output.volumeMl != null) {
        items.push([t('workflow.out.finalVolumeMl'), `${fmtSci(output.volumeMl, 3)} mL`]);
      }
      return items;
    }
    case 'series':
      return [
        [t('workflow.out.finalConc'), fmtSci(output.finalConc, 3)],
        [t('workflow.out.stepVolumeMl'), `${fmtSci(output.stepVolumeMl, 3)} mL`],
        [t('workflow.field.steps'), String(output.steps ?? '—')],
      ];
    case 'plate':
      return [
        [t('workflow.out.totalStockUl'), `${fmtSci(output.totalStockUl, 3)} µL`],
        [t('workflow.out.totalDiluentUl'), `${fmtSci(output.totalDiluentUl, 3)} µL`],
        [t('workflow.out.transferUl'), `${fmtSci(output.transferUl, 3)} µL`],
      ];
    case 'gel':
      return [
        [t('workflow.out.totalResolvingMl'), `${fmtSci(output.totalResolvingMl, 3)} mL`],
        [t('workflow.out.totalStackingMl'), `${fmtSci(output.totalStackingMl, 3)} mL`],
        [
          t('workflow.out.separationRange'),
          `${output.separationRange?.minKda ?? '—'}–${output.separationRange?.maxKda ?? '—'} kDa`,
        ],
      ];
    case 'gibson':
      return [
        [t('workflow.out.masterMixUl'), `${fmtSci(output.masterMixUl, 3)} µL`],
        [t('workflow.out.vectorVolUl'), `${fmtSci(output.vector?.volumeUl, 3)} µL`],
        [t('workflow.out.waterUl'), `${fmtSci(output.waterUl, 3)} µL`],
        [t('workflow.out.assembledLengthBp'), `${output.assembledLengthBp} bp`],
        [t('workflow.out.incubation'), `${output.incubationTempC} °C / ${output.incubationMin} min`],
      ];
    default:
      return [];
  }
}

export default function WorkflowTab({ onRecord, restored }) {
  const { t, locale } = useI18n();

  const initialPreset = WORKFLOW_PRESETS.find((p) => p.id === restored?.presetId) ?? WORKFLOW_PRESETS[0];
  const [presetId, setPresetId] = useState(() => (
    restored?.steps ? (restored.presetId ?? null) : initialPreset.id
  ));
  const [scaleFactor, setScaleFactor] = useState(() => (
    typeof restored?.scaleFactor === 'number' && Number.isFinite(restored.scaleFactor) && restored.scaleFactor > 0
      ? restored.scaleFactor
      : 1
  ));
  const [steps, setSteps] = useState(() => (
    Array.isArray(restored?.steps) && restored.steps.length > 0
      ? cloneSteps(restored.steps)
      : cloneSteps(initialPreset.steps)
  ));
  const [addOpen, setAddOpen] = useState(false);
  const [benchOpen, setBenchOpen] = useState(false);
  const [linkingTarget, setLinkingTarget] = useState(null); // { stepIndex, fieldKey } | null
  const [drafts, persistDraft, draftReady] = useLedgerData('workflows');
  const savedPacks = drafts.filter((item) => item?.id !== 'current' && typeof item?.name === 'string' && Array.isArray(item?.steps) && item.steps.length > 0);
  const [draftFailed, setDraftFailed] = useState(false);
  const syncDraft = useRef(null);
  const draft = useMemo(() => ({ id: 'current', presetId, scaleFactor, steps }), [presetId, scaleFactor, steps]);

  useEffect(() => {
    if (!draftReady) return;
    const incoming = drafts.find((item) => item?.id === 'current' && Array.isArray(item.steps));
    const saved = incoming ? JSON.stringify(incoming) : null;
    const current = JSON.stringify(draft);
    const sync = syncDraft.current;
    if (!sync || (saved !== sync.saved && current === sync.local)) {
      if (incoming && (sync || !restored) && saved !== current) {
        syncDraft.current = { local: saved, saved };
        setPresetId(incoming.presetId ?? null);
        setScaleFactor(Number.isFinite(incoming.scaleFactor) && incoming.scaleFactor > 0 ? incoming.scaleFactor : 1);
        setSteps(cloneSteps(incoming.steps));
      } else {
        syncDraft.current = { local: current, saved };
      }
      return;
    }
    sync.saved = saved;
    if (current === sync.local) return;
    sync.local = current;
    void persistDraft((rows) => [draft, ...rows.filter((item) => item?.id !== draft.id)])
      .then((ok) => setDraftFailed(!ok));
  }, [draft, draftReady, drafts, persistDraft, restored]);

  const addMenuRef = useRef(null);

  useEffect(() => {
    if (!addOpen) return undefined;
    const onPointerDown = (e) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target)) {
        setAddOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setAddOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addOpen]);

  const previousDag = useRef(null);
  const evaluation = useMemo(
    () => evaluateWorkflow(steps, { scaleFactor, previous: previousDag.current, reportCycle: true }),
    [steps, scaleFactor],
  );
  useEffect(() => { previousDag.current = evaluation.dag; }, [evaluation]);

  const fanout = useMemo(() => {
    const graph = new Map(steps.map((step) => [step.id, []]));
    for (const edge of evaluation.edgeDiagnostics) graph.get(edge.fromStepId)?.push(edge.toStepId);
    return graph;
  }, [steps, evaluation.edgeDiagnostics]);
  const reaches = (from, to) => {
    const queue = [from];
    const seen = new Set(queue);
    for (let index = 0; index < queue.length; index++) {
      if (queue[index] === to) return true;
      for (const next of fanout.get(queue[index]) ?? []) {
        if (!seen.has(next)) { seen.add(next); queue.push(next); }
      }
    }
    return false;
  };

  const succeededCount = evaluation.totalSteps - evaluation.failedCount;
  const activePreset = WORKFLOW_PRESETS.find((p) => p.id === presetId) ?? null;

  const selectPreset = (preset) => {
    setPresetId(preset.id);
    setScaleFactor(1);
    setSteps(cloneSteps(preset.steps));
    setLinkingTarget(null);
  };
  const selectSavedPack = (id) => {
    const draft = savedPacks.find((item) => item.id === id);
    if (!draft) return;
    setPresetId(null);
    setScaleFactor(Number.isFinite(draft.scaleFactor) && draft.scaleFactor > 0 ? draft.scaleFactor : 1);
    setSteps(cloneSteps(draft.steps));
    setLinkingTarget(null);
  };

  const applyScaleToBase = () => {
    if (scaleFactor === 1) return;
    setSteps((prev) => scaleWorkflowSteps(prev, scaleFactor));
    setScaleFactor(1);
  };

  const addStep = (type) => {
    setSteps((prev) => [
      ...prev,
      {
        id: nextStepId(prev),
        type,
        titleKey: null,
        inputs: cloneValue(DEFAULT_STEP_INPUTS[type] ?? {}),
        links: [],
      },
    ]);
    setPresetId(null);
    setAddOpen(false);
  };

  const moveStep = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
    setLinkingTarget(null);
  };

  const removeStep = (index) => {
    const removedId = steps[index]?.id;
    setSteps((prev) => prev
      .filter((_, i) => i !== index)
      .map((s) => collectStepLinks(s).filter((link) => link?.sourceStepId === removedId)
        .reduce((step, link) => unlinkWorkflowField(step, link.targetField), s)));
    setLinkingTarget(null);
  };

  const updateStepInput = (index, fieldKey, value) => {
    setSteps((prev) => prev.map((s, i) => {
      if (i !== index) return s;
      const nextInputs = { ...s.inputs };
      if (value === undefined && fieldKey === 'mw') {
        delete nextInputs.mw;
      } else {
        nextInputs[fieldKey] = value;
      }
      return { ...s, inputs: nextInputs };
    }));
  };

  const unlinkField = (index, fieldKey, inheritedValue) => {
    setSteps((prev) => prev.map((s, i) => i === index ? unlinkWorkflowField(s, fieldKey, inheritedValue) : s));
  };

  const linkFieldFromUpstream = (stepIndex, targetField, sourceStepId, sourceField) => {
    if (reaches(steps[stepIndex]?.id, sourceStepId)) return;
    setSteps((prev) => prev.map((s, i) => {
      if (i !== stepIndex) return s;
      const unlinked = unlinkWorkflowField(s, targetField);
      return {
        ...unlinked,
        links: [...unlinked.links, { targetField, sourceStepId, sourceField, autoUnits: true }],
      };
    }));
    setLinkingTarget(null);
  };

  const updateGibsonInsert = (stepIndex, insertIdx, patch) => {
    setSteps((prev) => prev.map((s, i) => {
      if (i !== stepIndex) return s;
      const current = Array.isArray(s.inputs?.inserts) ? s.inputs.inserts : [];
      const nextInserts = current.map((ins, j) => (j === insertIdx ? { ...ins, ...patch } : ins));
      return { ...s, inputs: { ...s.inputs, inserts: nextInserts } };
    }));
  };

  const addGibsonInsert = (stepIndex) => {
    setSteps((prev) => prev.map((s, i) => {
      if (i !== stepIndex) return s;
      const current = Array.isArray(s.inputs?.inserts) ? s.inputs.inserts : [];
      return {
        ...s,
        inputs: {
          ...s.inputs,
          inserts: [
            ...current,
            { name: `Insert ${current.length + 1}`, lengthBp: 1000, concNgUl: 40, ratio: 2 },
          ],
        },
      };
    }));
  };

  const removeGibsonInsert = (stepIndex, insertIdx) => {
    setSteps((prev) => prev.map((s, i) => {
      if (i !== stepIndex) return s;
      const current = Array.isArray(s.inputs?.inserts) ? s.inputs.inserts : [];
      if (current.length <= 1) return s;
      return {
        ...s,
        inputs: {
          ...s.inputs,
          inserts: current.filter((_, j) => j !== insertIdx),
        },
      };
    }));
  };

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

  const handleSaveRecord = () => {
    if (!onRecord || !evaluation.ok) return;
    onRecord({
      kind: 'workflow',
      inputs: {
        presetId,
        scaleFactor,
        steps: cloneSteps(steps),
      },
      outputs: {
        totalSteps: evaluation.totalSteps,
        failedCount: evaluation.failedCount,
        scaleFactor: evaluation.scaleFactor,
        mergedBenchSteps: evaluation.mergedBenchSteps,
      },
    });
  };

  const scaleLabel = `×${fmt(scaleFactor, 2)}`;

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
                    gridTemplateColumns: 'minmax(90px, 1.1fr) repeat(3, minmax(72px, 1fr)) auto',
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

  return (
    <Workbench hasOutput>
      <WorkbenchForm>
      {draftFailed && <div className="lc-banner lc-banner--err" role="alert">{t('history.saveFailedTitle')}</div>}
      {savedPacks.length > 0 && <FieldControl kind="select" label={t('labpack.workflows')} value="" onChange={selectSavedPack}
        options={[{ value: '', label: t('labpack.chooseTemplate') }, ...savedPacks.map(({ id, name }) => ({ value: id, label: name }))]} />}
      {/* 1. Preset Selector Strip */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', marginBottom: 'var(--s4)' }}>
        <span style={{ fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-mid)' }}>
          {t('workflow.presetsTitle')}
        </span>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
            gap: 'var(--s2)',
          }}
        >
          {WORKFLOW_PRESETS.map((preset) => {
            const isSelected = presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => selectPreset(preset)}
                aria-pressed={isSelected}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: '4px',
                  padding: 'var(--s3)',
                  textAlign: 'left',
                  background: isSelected ? 'var(--accent-soft)' : 'var(--surface-2)',
                  border: `1px solid ${isSelected ? 'var(--accent-line)' : 'var(--border)'}`,
                  borderRadius: 'var(--r-md)',
                  color: 'var(--text)',
                  cursor: 'pointer',
                  transition: 'border-color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 'var(--s2)' }}>
                  <strong style={{ fontSize: 'var(--t-sm)', fontWeight: 600, color: isSelected ? 'var(--accent)' : 'var(--text)' }}>
                    {t(`workflow.preset.${preset.id}.title`)}
                  </strong>
                  <span
                    style={{
                      padding: '1px 7px',
                      borderRadius: 'var(--r-full)',
                      background: 'var(--surface-3)',
                      border: '1px solid var(--border)',
                      fontSize: 'var(--t-xs)',
                      fontWeight: 600,
                      color: 'var(--text-mid)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                      flexShrink: 0,
                    }}
                  >
                    {t(`workflow.category.${preset.category}`)}
                  </span>
                </div>
                <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)', lineHeight: 1.4 }}>
                  {t(`workflow.preset.${preset.id}.desc`)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Whole-Chain Scaling & Action Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--s3)',
          padding: 'var(--s3)',
          marginBottom: 'var(--s4)',
          background: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--r-md)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s2)' }}>
          <span style={{ fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-mid)' }}>
            {t('workflow.scaleLabel')}
          </span>
          <div className="seg" role="group" aria-label={t('workflow.scaleLabel')}>
            {SCALE_PRESETS.map((factor) => (
              <button
                key={factor}
                type="button"
                className={`seg-btn${scaleFactor === factor ? ' is-on' : ''}`}
                aria-pressed={scaleFactor === factor}
                onClick={() => setScaleFactor(factor)}
                style={{ padding: '4px 10px', fontVariantNumeric: 'tabular-nums' }}
              >
                {`×${factor}`}
              </button>
            ))}
          </div>
          {scaleFactor !== 1 && (
            <button
              type="button"
              className="link-btn"
              onClick={applyScaleToBase}
              style={{ color: 'var(--accent)', fontWeight: 600 }}
            >
              {t('workflow.applyScale', { scale: fmt(scaleFactor, 2) })}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s2)' }}>
          <div ref={addMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="control"
              aria-haspopup="menu"
              aria-expanded={addOpen}
              onClick={() => setAddOpen((v) => !v)}
            >
              <Icons.add size={ICON_SIZE.control} aria-hidden="true" />
              {t('workflow.addStep')}
            </button>
            {addOpen && (
              <div
                role="menu"
                aria-label={t('workflow.addStepMenuLabel')}
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  right: 0,
                  zIndex: 30,
                  minWidth: '188px',
                  padding: 'var(--s1)',
                  background: 'var(--surface)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--r-md)',
                  boxShadow: 'var(--shadow-2)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
              >
                {WORKFLOW_STEP_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitem"
                    onClick={() => addStep(type)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--s2)',
                      width: '100%',
                      padding: 'var(--s2) var(--s3)',
                      border: 'none',
                      borderRadius: 'var(--r-sm)',
                      background: 'transparent',
                      color: 'var(--text)',
                      font: 'inherit',
                      fontSize: 'var(--t-sm)',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <span>{t(`workflow.stepType.${type}`)}</span>
                    <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)', textTransform: 'uppercase' }}>
                      {type}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className="control"
            disabled={benchSteps.length === 0}
            onClick={() => setBenchOpen(true)}
          >
            <Icons.scale size={ICON_SIZE.control} aria-hidden="true" />
            {t('bench.open')}
          </button>
        </div>
      </div>

      <nav className="lc-workflow-topology" aria-label={t('workflow.topology')}>
        {evaluation.executionOrder.map((id, index) => {
          const node = evaluation.dag.stepResults[id];
          if (!node) return null;
          const sources = [...new Set(Object.values(node.pipedFields).map((edge) => edge.sourceStepId))];
          return <button key={id} type="button" className="lc-chip"
            onClick={() => document.getElementById('wf-node-' + id)?.scrollIntoView({ block: 'nearest' })}>
            {index + 1}. {t(`workflow.stepType.${node.type}`)}
            {sources.length > 0 && <span> · ← {sources.map((source) => evaluation.executionOrder.indexOf(source) + 1).join(', ')}</span>}
          </button>;
        })}
      </nav>
      {evaluation.cycle
        ? <div className="lc-banner lc-banner--err" role="alert">{t('errors.workflowCycle')} {evaluation.cycle.join(' → ')}</div>
        : <p className="lc-result-note">{t('workflow.reagentTotals', {
            mass: fmtSci(evaluation.steps.reduce((sum, step) => sum + (step.type === 'weigh' ? step.output?.massG ?? 0 : 0), 0), 5),
            diluent: fmtSci(evaluation.steps.reduce((sum, step) => sum + (step.output?.diluentVolumeMl ?? 0) + (step.output?.totalDiluentUl ?? 0) / 1000, 0), 5),
          })}</p>}


      {steps.length === 0 ? (
        <div
          style={{
            padding: 'var(--s6)',
            textAlign: 'center',
            color: 'var(--text-dim)',
            background: 'var(--surface-2)',
            border: '1px dashed var(--border)',
            borderRadius: 'var(--r-md)',
            fontSize: 'var(--t-sm)',
          }}
        >
          {t('workflow.emptyChain')}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {steps.map((step, index) => {
            const stepEval = evaluation.steps[index];
            const summaryPairs = stepEval ? formatStepSummary(stepEval, t) : [];
            const titleText = step.titleKey
              ? t(step.titleKey)
              : t(`workflow.stepType.${step.type}`);
            const hasError = Boolean(stepEval?.error);

            return (
              <React.Fragment key={step.id}>
                <span id={'wf-node-' + step.id} className="lc-workflow-anchor" aria-hidden="true" />
                {index > 0 && (
                  <div
                    aria-hidden="true"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      height: '22px',
                      color: Object.keys(stepEval?.pipedFields ?? {}).length > 0
                        ? 'var(--accent)'
                        : 'var(--text-dim)',
                    }}
                  >
                    <span
                      style={{
                        width: '1px',
                        height: '100%',
                        background: Object.keys(stepEval?.pipedFields ?? {}).length > 0
                          ? 'var(--accent-line)'
                          : 'var(--border)',
                      }}
                    />
                  </div>
                )}

                <section
                  aria-label={`${t('workflow.stepNumber', { n: index + 1 })} ${titleText}`}
                  style={{
                    padding: 'var(--s4)',
                    background: 'var(--surface-2)',
                    border: `1px solid ${hasError ? 'var(--err-line)' : 'var(--border)'}`,
                    borderRadius: 'var(--r-md)',
                  }}
                >
                  {stepEval?.retargeted && <p className="lc-workflow-retargeted" key={JSON.stringify(stepEval.effectiveInputs)}>{t('workflow.retargeted')}</p>}
                  {/* Step Card Header */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--s2)',
                      marginBottom: 'var(--s3)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', minWidth: 0, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '28px',
                          height: '24px',
                          padding: '0 8px',
                          borderRadius: 'var(--r-full)',
                          background: hasError ? 'var(--err-soft)' : 'var(--accent-soft)',
                          color: hasError ? 'var(--err-ink)' : 'var(--accent)',
                          fontSize: 'var(--t-xs)',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {t('workflow.stepNumber', { n: index + 1 })}
                      </span>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 'var(--r-sm)',
                          background: 'var(--surface-3)',
                          border: '1px solid var(--border)',
                          fontSize: 'var(--t-xs)',
                          fontWeight: 600,
                          color: 'var(--text-mid)',
                        }}
                      >
                        {t(`workflow.stepType.${step.type}`)}
                      </span>
                      <strong style={{ fontSize: 'var(--t-base)', fontWeight: 600, color: 'var(--text)' }}>
                        {titleText}
                      </strong>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={index === 0}
                        aria-label={t('workflow.moveUp')}
                        title={t('workflow.moveUp')}
                        onClick={() => moveStep(index, -1)}
                      >
                        <Icons.caret
                          size={ICON_SIZE.inline}
                          aria-hidden="true"
                          style={{ transform: 'rotate(180deg)' }}
                        />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={index === steps.length - 1}
                        aria-label={t('workflow.moveDown')}
                        title={t('workflow.moveDown')}
                        onClick={() => moveStep(index, 1)}
                      >
                        <Icons.caret size={ICON_SIZE.inline} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t('workflow.removeStep')}
                        title={t('workflow.removeStep')}
                        onClick={() => removeStep(index)}
                      >
                        <Icons.remove size={ICON_SIZE.inline} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Step Inputs */}
                  {renderStepFields(step, stepEval, index)}

                  {/* Link Warnings */}
                  {stepEval?.warnings?.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', marginTop: 'var(--s2)' }}>
                      {stepEval.warnings.map((w, wIdx) => (
                        <div className="lc-banner lc-banner--warn" key={wIdx}>
                          {t(`workflow.linkWarn.${w.reason}`, {
                            field: w.targetField ?? '',
                            source: w.sourceField ?? '',
                          })}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Step Error */}
                  {stepEval?.error && (
                    <div style={{ marginTop: 'var(--s2)' }}>
                      <div className="lc-banner lc-banner--err" role="alert">{errorMessage(stepEval.error, t)}</div>
                    </div>
                  )}

                  {/* Live Step Output Strip */}
                  {summaryPairs.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 'var(--s2) var(--s4)',
                        marginTop: 'var(--s3)',
                        padding: 'var(--s2) var(--s3)',
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        borderRadius: 'var(--r-sm)',
                        fontSize: 'var(--t-xs)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {summaryPairs.map(([label, val]) => (
                        <div key={label} style={{ display: 'inline-flex', alignItems: 'baseline', gap: '6px' }}>
                          <span style={{ color: 'var(--text-dim)' }}>{label}</span>
                          <strong style={{ color: 'var(--text)', fontWeight: 600 }}>{val}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </React.Fragment>
            );
          })}
        </div>
      )}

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
  );
}
