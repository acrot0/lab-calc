import { fail } from './errors';

export type PhysicalDimension = 'mass' | 'volume' | 'molarity' | 'ph' | 'ratio' | 'count' | 'length_bp';

export interface PortSpec {
  readonly key: string;
  readonly dimension: PhysicalDimension;
  readonly unit: string;
}

// Persisted nucleic-acid concentration links have an exact, distinct unit.
type LegacyPort = { readonly key: string; readonly dimension: 'mass-concentration'; readonly unit: 'ng/uL' };
type Port = PortSpec | LegacyPort;
type Ports = Readonly<Record<string, Port>>;

export interface DagEdge {
  readonly fromStepId: string;
  readonly fromPort: string;
  readonly toStepId: string;
  readonly toInput: string;
  readonly scale?: number;
  readonly autoUnits?: boolean;
}

export interface DagNode {
  readonly id: string;
  readonly inputs: Ports;
  readonly outputs: Ports;
  readonly revision?: string;
}

type EdgeStatus = 'connected' | 'converted' | 'dimension-mismatch' | 'invalidLinkSpec'
  | 'missingSourceStep' | 'missingSourceField' | 'missingTargetField' | 'invalidLinkScale' | 'duplicateTarget';

export interface EdgeDiagnostic extends DagEdge {
  readonly status: EdgeStatus;
  readonly factor?: number;
  readonly fromUnit?: string;
  readonly toUnit?: string;
}

export interface DagEvalResult<T> {
  readonly order: readonly string[];
  readonly cycle: readonly string[] | null;
  readonly edgeDiagnostics: readonly EdgeDiagnostic[];
  readonly stepResults: Readonly<Record<string, T>>;
  readonly revisions: Readonly<Record<string, string>>;
}

const UNITS: Record<Port['dimension'], Readonly<Record<string, number>>> = {
  mass: { g: 0, mg: -3, ug: -6 },
  volume: { L: 3, mL: 0, uL: -3 },
  molarity: { M: 0, mM: -3, uM: -6, nM: -9 },
  ph: { pH: 0 },
  ratio: { fold: 0, '%': -2 },
  count: { count: 0 },
  length_bp: { bp: 0 },
  'mass-concentration': { 'ng/uL': 0 },
};

export function unitFactor(from?: Port, to?: Port): number | null {
  if (!from || !to || from.dimension !== to.dimension) return null;
  const units = UNITS[from.dimension];
  const key = (unit: string) => unit.replace(/[µμ]/u, 'u');
  const left = key(from.unit), right = key(to.unit);
  return units && Object.hasOwn(units, left) && Object.hasOwn(units, right) ? 10 ** (units[left]! - units[right]!) : null;
}

export function portFor(ports: Ports, key: string): Port | undefined {
  return Object.hasOwn(ports, key) ? ports[key] : undefined;
}

function inspect(edge: DagEdge, nodes: ReadonlyMap<string, DagNode>, targets: Set<string>): EdgeDiagnostic {
  if (!edge.fromStepId || !edge.fromPort || !edge.toStepId || !edge.toInput) return { ...edge, status: 'invalidLinkSpec' };
  const source = nodes.get(edge.fromStepId);
  const target = nodes.get(edge.toStepId);
  if (!source) return { ...edge, status: 'missingSourceStep' };
  const from = portFor(source.outputs, edge.fromPort);
  const to = target && portFor(target.inputs, edge.toInput);
  if (!from) return { ...edge, status: 'missingSourceField' };
  if (!to) return { ...edge, status: 'missingTargetField' };
  const fromUnit = from.unit, toUnit = to.unit;
  const unit = unitFactor(from, to);
  if (unit === null) return { ...edge, status: 'dimension-mismatch', fromUnit, toUnit };
  const scale = edge.scale ?? 1;
  // v3.3 stored the conversion itself in the plate template's multiplier.
  const factor = !edge.autoUnits && scale === unit ? unit : unit * scale;
  if (!Number.isFinite(factor) || factor <= 0) return { ...edge, status: 'invalidLinkScale', fromUnit, toUnit };
  if (targets.has(edge.toInput)) return { ...edge, status: 'duplicateTarget', fromUnit, toUnit };
  targets.add(edge.toInput);
  return { ...edge, status: unit === 1 ? 'connected' : 'converted', fromUnit, toUnit, factor };
}

export function evaluateDag<T>(
  nodes: readonly DagNode[],
  edges: readonly DagEdge[],
  evaluate: (id: string, incoming: readonly EdgeDiagnostic[], completed: Readonly<Record<string, T>>) => T,
  previous?: DagEvalResult<T>,
): DagEvalResult<T> {
  const byId = new Map<string, DagNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) fail('workflowDuplicateStepId', { id: node.id });
    byId.set(node.id, node);
  }
  const incoming = new Map(nodes.map(({ id }) => [id, [] as EdgeDiagnostic[]]));
  const successors = new Map(nodes.map(({ id }) => [id, [] as string[]]));
  const predecessors = new Map(nodes.map(({ id }) => [id, [] as string[]]));
  const indegree = new Map(nodes.map(({ id }) => [id, 0]));
  const targets = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  const edgeDiagnostics = edges.map((edge) => {
    const diagnostic = inspect(edge, byId, targets.get(edge.toStepId) ?? new Set());
    incoming.get(edge.toStepId)?.push(diagnostic);
    if (byId.has(edge.fromStepId) && byId.has(edge.toStepId)) {
      indegree.set(edge.toStepId, indegree.get(edge.toStepId)! + 1);
      successors.get(edge.fromStepId)!.push(edge.toStepId);
      predecessors.get(edge.toStepId)!.push(edge.fromStepId);
    }
    return diagnostic;
  });
  const order = nodes.filter(({ id }) => indegree.get(id) === 0).map(({ id }) => id);
  for (let i = 0; i < order.length; i++) {
    for (const next of successors.get(order[i]!)!) {
      const degree = indegree.get(next)! - 1;
      indegree.set(next, degree);
      if (degree === 0) order.push(next);
    }
  }
  const stepResults: Record<string, T> = Object.create(null);
  const revisions: Record<string, string> = Object.create(null);
  if (order.length !== nodes.length) {
    let id = nodes.find((node) => indegree.get(node.id)! > 0)!.id;
    const seen = new Map<string, number>();
    const walk: string[] = [];
    while (!seen.has(id)) {
      seen.set(id, walk.length);
      walk.push(id);
      id = predecessors.get(id)!.find((source) => indegree.get(source)! > 0)!;
    }
    return { order, cycle: [...walk.slice(seen.get(id)), id].reverse(), edgeDiagnostics, stepResults, revisions };
  }
  const dirty = new Set<string>();
  for (const id of order) {
    const links = incoming.get(id)!;
    const nodeRevision = byId.get(id)?.revision;
    const revision = JSON.stringify([nodeRevision, links]);
    revisions[id] = revision;
    if (nodeRevision !== undefined && previous && Object.hasOwn(previous.stepResults, id) && previous.revisions[id] === revision
        && !links.some((edge) => edge.factor !== undefined && dirty.has(edge.fromStepId))) {
      stepResults[id] = previous.stepResults[id]!;
    } else {
      stepResults[id] = evaluate(id, links, stepResults);
      dirty.add(id);
    }
  }
  return { order, cycle: null, edgeDiagnostics, stepResults, revisions };
}
