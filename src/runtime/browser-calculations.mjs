import { CalcWorkerTransportError, createCalcWorkerClient } from './calc-protocol';

export function createBackgroundCalculation(channel, fallback, watchdogMs) {
  const client = createCalcWorkerClient({
    workerFactory: () => new Worker(new URL('./calc.worker.ts', import.meta.url), { type: 'module' }),
    autoRespawn: false,
    watchdogMs,
  });
  client.registerFallback(channel, fallback);
  return {
    async run(payload, signal) {
      const options = { signal, transfer: [] };
      try {
        return await client.call(channel, payload, options);
      } catch (error) {
        if (!(error instanceof CalcWorkerTransportError)) throw error;
        // A startup or transport failure disables that Worker. The retained
        // payload is safe for one retry through the main-thread handler.
        return client.call(channel, payload, options);
      }
    },
    dispose: () => client.dispose(),
  };
}
