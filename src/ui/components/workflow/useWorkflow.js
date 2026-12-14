import { useEffect, useMemo, useRef, useState } from 'react';
import { WORKFLOW_PRESETS, collectStepLinks, evaluateWorkflow, scaleWorkflowSteps, unlinkWorkflowField, workflowPorts } from '../../../core/bench';
import { unitFactor } from '../../../core/dag';
import { useLedgerData } from '../../state/ledger-data.jsx';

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

export function useWorkflow({ onRecord, restored }) {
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
    const source = steps.find(s => s.id === sourceStepId);
    const dest = steps[stepIndex];
    if (!source || !dest || reaches(dest.id, sourceStepId)) return;
    if (unitFactor(workflowPorts(source).outputs[sourceField], workflowPorts(dest).inputs[targetField]) == null) return;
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
  return {
    steps, presetId, activePreset, savedPacks, draftFailed, selectPreset, selectSavedPack,
    scaleFactor, setScaleFactor, applyScaleToBase, evaluation, succeededCount,
    addMenuRef, addOpen, setAddOpen, addStep, moveStep, removeStep,
    benchOpen, setBenchOpen, handleSaveRecord, updateStepInput,
    linkingTarget, setLinkingTarget, unlinkField, linkFieldFromUpstream, reaches,
    updateGibsonInsert, addGibsonInsert, removeGibsonInsert,
  };
}
