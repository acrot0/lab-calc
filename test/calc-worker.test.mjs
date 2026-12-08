import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalcError } from '../src/core/errors';
import { attachCalcWorkerServer, createCalcWorkerClient } from '../src/runtime/calc-protocol';
import { createBackgroundCalculation } from '../src/runtime/browser-calculations.mjs';
import { computeTitration } from '../src/runtime/curve-jobs';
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
