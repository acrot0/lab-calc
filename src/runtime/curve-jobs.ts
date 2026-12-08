import { equivalenceVolumes, findEquivalencePoint, speciationSweep, speciate, titrationCurve } from '../core/equilibrium';
import type { CalcHandler } from './calc-protocol';

export const computeTitration: CalcHandler<'titration'> = (spec) => {
  const eqVolumes = equivalenceVolumes(spec);
  const first = findEquivalencePoint(spec);
  const rows = titrationCurve(spec);
  return {
    eqVolumes, first,
    volumes: Float64Array.from(rows, (row) => row.volumeMl),
    pH: Float64Array.from(rows, (row) => row.ph),
  };
};

export const computeEquilibrium: CalcHandler<'equilibrium'> = (payload) =>
  'pHValues' in payload
    ? { sweep: speciationSweep(payload.spec, payload.pHValues) }
    : { result: speciate(payload) };
