import { workflowPorts, type WorkflowStepInput } from '../../../core/bench';
import type { EdgeDiagnostic } from '../../../core/dag';

export const NODE_WIDTH = 264;
export const HEADER = 46;
export const PITCH = 28;
export type Position = {x:number; y:number};
export type LocatedStep = WorkflowStepInput & {id: string};

/** Longest-path layering in execution order. Cyclic and isolated nodes stay accessible. */
export function workflowLayout(steps: LocatedStep[], order: readonly string[], edges: readonly EdgeDiagnostic[]) {
  const previous = new Map<string,string[]>();
  for (const {fromStepId, toStepId} of edges) {
    const parents = previous.get(toStepId) ?? [];
    parents.push(fromStepId);
    previous.set(toStepId, parents);
  }
  const ranks = new Map<string,number>();
  for (const id of order) {
    const rank = (previous.get(id) ?? []).reduce((n,parent) => Math.max(n,(ranks.get(parent) ?? -1) + 1),0);
    ranks.set(id,rank);
  }
  const bottoms = new Map<number,number>();
  return steps.map((step,index) => {
    const rank = ranks.get(step.id) ?? 0;
    const ports = workflowPorts(step);
    const inputs = Object.values(ports.inputs).filter(port => {
      if (edges.some(edge => edge.toStepId === step.id && edge.toInput === port.key)) return true;
      // Hide compatibility aliases, since they can be shadowed by a canonical input.
      if (step.type === 'dilute') return !['volumeUl','volumeMl'].includes(port.key);
      if (step.type === 'buffer') return port.key !== 'totalConc';
      if (step.type === 'series') return !['stockConc','volumeMl'].includes(port.key);
      if (step.type === 'plate') return port.key !== 'stockConc';
      if (step.type === 'weigh' && port.key === 'purityPct') return step.inputs?.actualMassG != null;
      return true;
    });
    const outputs = Object.values(ports.outputs);
    const height = HEADER + Math.max(inputs.length,outputs.length) * PITCH + 10;
    const y = bottoms.get(rank) ?? 0;
    bottoms.set(rank,y+height+36);
    return { id:step.id, type:step.type, index, inputs, outputs, x:rank*(NODE_WIDTH+90), y, height };
  });
}

export function wirePath(start:Position, end:Position) {
  const bend = Math.max(42, Math.min(175, Math.abs(end.x - start.x) * .48));
  return 'M' + start.x + ' ' + start.y + ' C' + (start.x+bend) + ' ' + start.y + ' ' +
    (end.x-bend) + ' ' + end.y + ' ' + end.x + ' ' + end.y;
}
