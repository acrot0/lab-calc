/// <reference lib="webworker" />
/**
 * Lab Calc v3 dedicated compute & streaming export Web Worker.
 * Wires all 7 Latest-Wins Transferable channels onto the pure TS scientific core.
 */
import { attachCalcWorkerServer, type CalcHandlerMap } from './calc-protocol';
import { computeEquilibrium, computeTitration } from './curve-jobs';
import { computeCurveFit, computeKinetics, computeMonteCarlo, computeHrms } from './heavy-jobs';
import { buildHistoryWorkbook } from '../export/xlsx-stream';

export const calcHandlers: CalcHandlerMap = {
  titration: computeTitration,
  equilibrium: computeEquilibrium,
  curveFit: computeCurveFit,
  kinetics: computeKinetics,
  monteCarlo: computeMonteCarlo,
  hrms: computeHrms,
  xlsxExport: ({ entries, options }) => buildHistoryWorkbook(entries, options),
};

if (typeof self !== 'undefined' && typeof (self as unknown as DedicatedWorkerGlobalScope).postMessage === 'function') {
  attachCalcWorkerServer(calcHandlers);
}
