import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalcError } from '../src/core/errors';
import { attachCalcWorkerServer, createCalcWorkerClient } from '../src/runtime/calc-protocol';
import { createBackgroundCalculation } from '../src/runtime/browser-calculations.mjs';
import { computeTitration } from '../src/runtime/curve-jobs';
import { computeCurveFit, computeKinetics, computeMonteCarlo, computeHrms } from '../src/runtime/heavy-jobs';
import { titrationCurve } from '../src/core/equilibrium';

const spec = { pKa: 4.76, conc: 0.1, volumeMl: 25, titrantConc: 0.1, points: 200 };

function fakeWorker() {
  return { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the calculation Worker protocol', () => {
  it('terminates a cancelled solver and ignores a response for a different sequence', async () => {
    const workers = [];
    const client = createCalcWorkerClient({ workerFactory: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    } });
    const first = client.call('titration', spec);
    const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const second = client.call('titration', spec);
    await rejected;
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(workers).toHaveLength(2);

    const worker = workers[1];
    const [request] = worker.postMessage.mock.calls[0];
    worker.onmessage({ data: { ...request, seq: request.seq - 1, ok: true, result: {} } });
    expect(client.stats.inFlight).toBe(1);
    worker.onmessage({ data: { ...request, ok: true, result: { first: { volumeMl: 25 } } } });
    await expect(second).resolves.toMatchObject({ first: { volumeMl: 25 } });
    client.dispose();
  });

  it('terminates a timed-out worker and accepts the next request', async () => {
    vi.useFakeTimers();
    const worker = fakeWorker();
    const fresh = fakeWorker();
    const workerFactory = vi.fn().mockReturnValueOnce(worker).mockReturnValueOnce(fresh);
    const client = createCalcWorkerClient({ workerFactory, watchdogMs: 200, autoRespawn: false });
    const timed = expect(client.call('titration', spec)).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(200);
    await timed;
    expect(worker.terminate).toHaveBeenCalledOnce();
    const pending = client.call('titration', spec);
    const [req] = fresh.postMessage.mock.calls[0];
    fresh.onmessage({ data: { ...req, ok: true, result: {} } });
    await expect(pending).resolves.toEqual({});
    client.dispose();
  });

  it('preserves solver diagnostics across both ends of the RPC connection', async () => {
    const worker = fakeWorker();
    const client = createCalcWorkerClient({ workerFactory: () => worker });
    let receive;
    attachCalcWorkerServer({ titration() { throw new CalcError('curveTooManyPoints', { max: 10000 }); } }, {
      addEventListener: (_, listener) => { receive = listener; },
      postMessage: (data) => worker.onmessage({ data: structuredClone(data) }),
    });
    worker.postMessage.mockImplementation((data) => { void receive({ data }); });
    await expect(client.call('titration', spec)).rejects.toMatchObject({
      name: 'CalcError', code: 'curveTooManyPoints', params: { max: 10000 },
    });
    client.dispose();
  });

  it('retries a startup transport failure once using the retained payload', async () => {
    const worker = fakeWorker();
    const fallback = vi.fn(computeTitration);
    worker.postMessage.mockImplementation(() => queueMicrotask(() => worker.onerror({ message: 'Asset unavailable' })));
    const implementation = vi.fn(function () { return worker; });
    vi.stubGlobal('Worker', implementation);
    const job = createBackgroundCalculation('titration', fallback, 500);
    try {
      const result = await job.run(spec);
      expect([...result.pH]).toEqual(titrationCurve(spec).map((row) => row.ph));
      expect(fallback).toHaveBeenCalledExactlyOnceWith(spec);
      expect(implementation).toHaveBeenCalledOnce();
    } finally { job.dispose(); }
  });
});

describe.each([
  ['curveFit', computeCurveFit, { x: [1, 2, 4, 8, 16, 32, 64], y: [0.12, 0.19, 0.36, 0.59, 0.81, 0.94, 0.98], model: '4pl', options: { weight: '1/y' } }],
  ['kinetics', computeKinetics, { mode: 'mm', data: [{ s: 1, v: 0.5 }, { s: 2, v: 0.66 }, { s: 4, v: 0.8 }, { s: 8, v: 0.89 }], enzymeConcM: 1e-6 }],
  ['monteCarlo', computeMonteCarlo, { operation: 'product', powers: [1, -1], factor: 2, trials: 1024, seed: 42, inputs: [{ value: 10, unc: 0.1 }, { value: 2, unc: 0.01 }] }],
  ['hrms', computeHrms, { formula: 'C6H4Cl2', maxPeaks: 24, resolution: 0.01, threshold: 0.001 }],
])('%s background job', (channel, compute, payload) => {
  it('round trips cloneable inputs and returns the same scientific result on transport fallback', async () => {
    const worker = fakeWorker();
    let receive;
    attachCalcWorkerServer({ [channel]: compute }, {
      addEventListener: (_, listener) => { receive = listener; },
      postMessage: (data) => worker.onmessage({ data: structuredClone(data) }),
    });
    worker.postMessage.mockImplementation((data) => { void receive({ data: structuredClone(data) }); });
    vi.stubGlobal('Worker', function () { return worker; });
    const fallback = vi.fn(compute);
    const job = createBackgroundCalculation(channel, fallback, 1000);
    try {
      const expected = compute(payload);
      await expect(job.run(payload)).resolves.toEqual(expected);
      expect(fallback).not.toHaveBeenCalled();
      worker.postMessage.mockImplementation(() => queueMicrotask(() => worker.onerror({ message: 'Worker failed' })));
      await expect(job.run(payload)).resolves.toEqual(expected);
      expect(fallback).toHaveBeenCalledExactlyOnceWith(payload);
    } finally { job.dispose(); }
  });

  it('cancels the Worker on abort without running the fallback', async () => {
    const worker = fakeWorker();
    vi.stubGlobal('Worker', function () { return worker; });
    const fallback = vi.fn(compute);
    const job = createBackgroundCalculation(channel, fallback, 1000);
    const controller = new AbortController();
    try {
      const request = expect(job.run(payload, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      controller.abort();
      await request;
      expect(worker.terminate).toHaveBeenCalledOnce();
      expect(fallback).not.toHaveBeenCalled();
    } finally { job.dispose(); }
  });
});
