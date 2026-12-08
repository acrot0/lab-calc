import type {
  EquivalencePointResult, SpeciationResult, SpeciationSweepSpec, SpeciateSpec, TitrationSpec,
} from '../core/equilibrium';
import type { HistoryEntryLike } from '../export/csv';
import type { XlsxPlanOptions } from '../export/xlsx-stream';

/**
 * Typed 7-channel Latest-Wins Transferable Worker RPC protocol & client.
 *
 * Channels:
 *   titration | equilibrium | curveFit | kinetics | monteCarlo | hrms | xlsxExport
 *
 * Guarantees:
 * - Latest-Wins per channel: starting a new request on a channel immediately
 *   cancels the previous in-flight request on that channel with `AbortError`.
 * - Zero-copy Transferables: `ArrayBuffer`s backing `Float64Array`/`Uint8Array`
 *   are automatically extracted and passed in the `postMessage` transfer list.
 * - 2500ms Watchdog + Auto-Respawn: hung numeric loops terminate the Worker,
 *   reject in-flight requests cleanly, and respawn a fresh Worker automatically.
 * - Main-thread graceful fallback: in Node/jsdom or environments without
 *   `Worker`, falls back to registered main-thread handlers with identical
 *   Latest-Wins + `AbortError` semantics.
 */

export const CALC_CHANNELS = [
  'titration',
  'equilibrium',
  'curveFit',
  'kinetics',
  'monteCarlo',
  'hrms',
  'xlsxExport',
] as const;

export type CalcChannel = (typeof CALC_CHANNELS)[number];

export const DEFAULT_WATCHDOG_MS = 2500;

export interface CalcChannelMap {
  titration: {
    payload: TitrationSpec;
    result: {
      volumes: Float64Array;
      pH: Float64Array;
      first: EquivalencePointResult;
      eqVolumes: number[];
    };
  };
  equilibrium: {
    payload: { spec: SpeciationSweepSpec; pHValues: readonly number[] } | SpeciateSpec;
    result: { sweep: SpeciationResult[] } | { result: SpeciationResult };
  };
  curveFit: {
    payload: {
      x: Float64Array | number[];
      y: Float64Array | number[];
      model?: string;
      options?: Record<string, unknown>;
    };
    result: Record<string, unknown> & {
      fittedY?: Float64Array | number[];
      residuals?: Float64Array | number[];
    };
  };
  kinetics: {
    payload: Record<string, unknown>;
    result: Record<string, unknown> & {
      t?: Float64Array | number[];
      conc?: Float64Array | number[];
    };
  };
  monteCarlo: {
    payload: Record<string, unknown> & {
      iterations?: number;
      seed?: number;
    };
    result: Record<string, unknown> & {
      samples?: Float64Array | number[];
      mean?: number;
      sd?: number;
    };
  };
  hrms: {
    payload: Record<string, unknown> & {
      targetMz?: number;
      tolerancePpm?: number;
    };
    result: Record<string, unknown> & {
      candidates?: unknown[];
      masses?: Float64Array | number[];
    };
  };
  xlsxExport: {
    payload: {
      entries: readonly HistoryEntryLike[];
      options: XlsxPlanOptions;
    };
    result: {
      bytes: Uint8Array;
      filename: string;
    };
  };
}

export type CalcPayload<C extends CalcChannel> = CalcChannelMap[C]['payload'];
export type CalcResult<C extends CalcChannel> = CalcChannelMap[C]['result'];

export type CalcHandler<C extends CalcChannel> = (
  payload: CalcPayload<C>,
) => CalcResult<C> | Promise<CalcResult<C>>;

export type CalcHandlerMap = {
  [C in CalcChannel]?: CalcHandler<C>;
};

export interface CalcRpcRequest<C extends CalcChannel = CalcChannel> {
  id: number;
  channel: C;
  seq: number;
  payload: CalcPayload<C>;
}

export interface CalcRpcError {
  name: string;
  message: string;
  code?: string;
  params?: Record<string, unknown>;
}

export type CalcRpcResponse<C extends CalcChannel = CalcChannel> =
  | {
    id: number;
    channel: C;
    seq: number;
    ok: true;
    result: CalcResult<C>;
  }
  | {
    id: number;
    channel: C;
    seq: number;
    ok: false;
    error: CalcRpcError;
  };

export interface CalcCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  transfer?: Transferable[];
}

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
  onmessageerror?: ((ev: MessageEvent) => void) | null;
}

export interface CalcWorkerClientOptions {
  workerFactory?: () => WorkerLike;
  fallbackHandlers?: CalcHandlerMap;
  watchdogMs?: number;
  autoRespawn?: boolean;
}

export function createAbortError(message = 'Calculation aborted'): Error {
  if (typeof DOMException === 'function') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

export class CalcWorkerTimeoutError extends Error {
  readonly channel: CalcChannel;
  readonly timeoutMs: number;

  constructor(channel: CalcChannel, timeoutMs: number) {
    super(`Calculation on channel "${channel}" timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutError';
    this.channel = channel;
    this.timeoutMs = timeoutMs;
  }
}

export class CalcWorkerTransportError extends Error {}

/**
 * Recursively collect unique transferable `ArrayBuffer`s from a payload/result.
 * Never transfers `SharedArrayBuffer`.
 */
export function extractTransferables(value: unknown, seen = new Set<unknown>()): Transferable[] {
  const out = new Set<Transferable>();
  const walk = (node: unknown): void => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (node instanceof ArrayBuffer) {
      out.add(node);
      return;
    }
    if (ArrayBuffer.isView(node)) {
      if (node.buffer instanceof ArrayBuffer) {
        out.add(node.buffer);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        walk(node[i]);
      }
      return;
    }
    if (node instanceof Map) {
      for (const [k, v] of node.entries()) {
        walk(k);
        walk(v);
      }
      return;
    }
    if (node instanceof Set) {
      for (const v of node.values()) {
        walk(v);
      }
      return;
    }
    for (const v of Object.values(node as Record<string, unknown>)) {
      walk(v);
    }
  };
  walk(value);
  return [...out];
}

interface PendingEntry {
  id: number;
  channel: CalcChannel;
  seq: number;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
  cleanupSignal: (() => void) | null;
}

export class CalcWorkerClient {
  private readonly workerFactory: (() => WorkerLike) | null;
  private readonly fallbackHandlers: CalcHandlerMap;
  private readonly watchdogMs: number;
  private readonly autoRespawn: boolean;

  private worker: WorkerLike | null = null;
  private disposed = false;
  private workerDisabled = false;
  private nextId = 1;
  private respawnCount = 0;

  private readonly channelSeq = new Map<CalcChannel, number>();
  private readonly activeByChannel = new Map<CalcChannel, PendingEntry>();
  private readonly pendingById = new Map<number, PendingEntry>();

  constructor(options: CalcWorkerClientOptions = {}) {
    this.workerFactory = options.workerFactory ?? null;
    this.fallbackHandlers = options.fallbackHandlers ?? {};
    this.watchdogMs = options.watchdogMs ?? DEFAULT_WATCHDOG_MS;
    this.autoRespawn = options.autoRespawn ?? true;
  }

  get stats(): { respawns: number; usingWorker: boolean; inFlight: number } {
    return {
      respawns: this.respawnCount,
      usingWorker: Boolean(this.worker && !this.workerDisabled),
      inFlight: this.pendingById.size,
    };
  }

  registerFallback<C extends CalcChannel>(channel: C, handler: CalcHandler<C>): void {
    (this.fallbackHandlers as Record<CalcChannel, unknown>)[channel] = handler;
  }

  /**
   * Cancel any in-flight call on a specific channel with `AbortError`.
   */
  cancelChannel(channel: CalcChannel, reason = 'Cancelled'): void {
    const active = this.activeByChannel.get(channel);
    if (!active) return;
    this.cancelPending(active, reason);
  }

  /**
   * Dispatch a typed calculation on one of the 7 channels using Latest-Wins.
   */
  call<C extends CalcChannel>(
    channel: C,
    payload: CalcPayload<C>,
    options: CalcCallOptions = {},
  ): Promise<CalcResult<C>> {
    if (this.disposed) {
      return Promise.reject(createAbortError('CalcWorkerClient has been disposed'));
    }
    if (options.signal?.aborted) {
      return Promise.reject(createAbortError('Calculation aborted before dispatch'));
    }

    // Latest-Wins: supersede any in-flight call on this channel.
    const prior = this.activeByChannel.get(channel);
    if (prior) {
      this.cancelPending(prior, `Superseded on channel "${channel}"`);
    }

    const id = this.nextId++;
    const seq = (this.channelSeq.get(channel) ?? 0) + 1;
    this.channelSeq.set(channel, seq);

    const worker = this.ensureWorker();
    if (!worker) {
      return this.runOnMainThread(channel, id, seq, payload, options);
    }

    return new Promise<CalcResult<C>>((resolve, reject) => {
      const timeoutMs = options.timeoutMs ?? this.watchdogMs;

      const entry: PendingEntry = {
        id,
        channel,
        seq,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: null,
        cleanupSignal: null,
      };

      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        entry.timer = setTimeout(() => {
          this.handleWatchdogTimeout(entry, timeoutMs);
        }, timeoutMs);
      }

      if (options.signal) {
        const onAbort = () => {
          this.cancelPending(entry, 'Calculation aborted by caller');
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
        entry.cleanupSignal = () => options.signal?.removeEventListener('abort', onAbort);
      }

      this.pendingById.set(id, entry);
      this.activeByChannel.set(channel, entry);

      const req: CalcRpcRequest<C> = { id, channel, seq, payload };
      const transfer = options.transfer ?? extractTransferables(payload);

      try {
        worker.postMessage(req, transfer);
      } catch (err) {
        this.settlePending(entry, false, err);
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.rejectAllPending(createAbortError('CalcWorkerClient disposed'));
    this.terminateWorker();
  }

  private ensureWorker(): WorkerLike | null {
    if (this.worker) return this.worker;
    if (this.workerDisabled || !this.workerFactory) return null;

    try {
      const w = this.workerFactory();
      w.onmessage = (ev: MessageEvent) => this.handleWorkerMessage(ev);
      w.onerror = (ev: ErrorEvent) => {
        ev.preventDefault?.();
        this.handleWorkerCrash(ev.message || 'Worker error');
      };
      w.onmessageerror = () => this.handleWorkerCrash('Worker message deserialization error');
      this.worker = w;
      return w;
    } catch {
      this.workerDisabled = true;
      return null;
    }
  }

  private terminateWorker(): void {
    if (!this.worker) return;
    try {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.onmessageerror = null;
      this.worker.terminate();
    } catch {
      // ignore termination failure
    }
    this.worker = null;
  }

  private handleWatchdogTimeout(timedOutEntry: PendingEntry, timeoutMs: number): void {
    if (!this.pendingById.has(timedOutEntry.id)) return;
    const timeoutErr = new CalcWorkerTimeoutError(timedOutEntry.channel, timeoutMs);

    // Terminate stuck worker and reject all in-flight calls bound to that dead worker.
    this.terminateWorker();
    this.settlePending(timedOutEntry, false, timeoutErr);
    this.rejectAllPending(createAbortError('Worker restarted after watchdog timeout'));

    if (this.autoRespawn && !this.disposed && this.workerFactory) {
      this.respawnCount += 1;
      this.ensureWorker();
    }
  }

  private handleWorkerCrash(message: string): void {
    this.terminateWorker();
    this.rejectAllPending(new CalcWorkerTransportError(message));
    if (this.autoRespawn && !this.disposed && this.workerFactory) {
      this.respawnCount += 1;
      this.ensureWorker();
    } else {
      this.workerDisabled = true;
    }
  }

  private handleWorkerMessage(ev: MessageEvent): void {
    const msg = ev.data as CalcRpcResponse | undefined;
    if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') return;

    const entry = this.pendingById.get(msg.id);
    if (!entry || msg.channel !== entry.channel || msg.seq !== entry.seq) return;

    // Ignore stale response if a newer sequence has superseded this channel.
    if (this.channelSeq.get(entry.channel) !== entry.seq) {
      this.settlePending(entry, false, createAbortError(`Stale response on "${entry.channel}"`));
      return;
    }

    if (msg.ok) {
      this.settlePending(entry, true, msg.result);
    } else {
      const err = new Error(msg.error?.message || 'Worker calculation failed');
      err.name = msg.error?.name || 'Error';
      if (msg.error?.code) {
        Object.assign(err, { code: msg.error.code, params: msg.error.params ?? {} });
      }
      this.settlePending(entry, false, err);
    }
  }

  private cancelPending(entry: PendingEntry, reason: string): void {
    this.settlePending(entry, false, createAbortError(reason));
    // A synchronous solver cannot receive a cancel message while it is running.
    if (this.pendingById.size === 0) this.terminateWorker();
  }

  private runOnMainThread<C extends CalcChannel>(
    channel: C,
    id: number,
    seq: number,
    payload: CalcPayload<C>,
    options: CalcCallOptions,
  ): Promise<CalcResult<C>> {
    const handler = this.fallbackHandlers[channel];
    if (!handler) {
      return Promise.reject(
        new Error(`No Worker available and no main-thread fallback handler registered for "${channel}"`),
      );
    }

    return new Promise<CalcResult<C>>((resolve, reject) => {
      const entry: PendingEntry = {
        id,
        channel,
        seq,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: null,
        cleanupSignal: null,
      };

      if (options.signal) {
        const onAbort = () => {
          this.settlePending(entry, false, createAbortError('Calculation aborted by caller'));
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
        entry.cleanupSignal = () => options.signal?.removeEventListener('abort', onAbort);
      }

      this.pendingById.set(id, entry);
      this.activeByChannel.set(channel, entry);

      Promise.resolve()
        .then(() => {
          if (!this.pendingById.has(id)) return undefined;
          return handler(payload);
        })
        .then((result) => {
          if (!this.pendingById.has(id)) return;
          if (this.channelSeq.get(channel) !== seq) {
            this.settlePending(entry, false, createAbortError(`Superseded on channel "${channel}"`));
            return;
          }
          this.settlePending(entry, true, result);
        })
        .catch((err) => {
          if (!this.pendingById.has(id)) return;
          this.settlePending(entry, false, err);
        });
    });
  }

  private settlePending(entry: PendingEntry, ok: boolean, value: unknown): void {
    if (!this.pendingById.has(entry.id)) return;
    this.pendingById.delete(entry.id);
    if (this.activeByChannel.get(entry.channel)?.id === entry.id) {
      this.activeByChannel.delete(entry.channel);
    }
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (entry.cleanupSignal) {
      entry.cleanupSignal();
      entry.cleanupSignal = null;
    }
    if (ok) entry.resolve(value);
    else entry.reject(value);
  }

  private rejectAllPending(reason: unknown): void {
    const snapshot = [...this.pendingById.values()];
    for (const entry of snapshot) {
      this.settlePending(entry, false, reason);
    }
  }
}

export interface WorkerScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (ev: MessageEvent) => void): void;
}

/**
 * Attach handlers inside a dedicated Web Worker script.
 */
export function attachCalcWorkerServer(
  handlers: CalcHandlerMap,
  scope: WorkerScopeLike = globalThis as unknown as WorkerScopeLike,
): void {
  scope.addEventListener('message', async (ev: MessageEvent) => {
    const req = ev.data as CalcRpcRequest | undefined;
    if (!req || typeof req !== 'object' || typeof req.id !== 'number') return;

    const handler = Object.hasOwn(handlers, req.channel)
      ? handlers[req.channel] as ((payload: unknown) => unknown | Promise<unknown>) | undefined
      : undefined;
    if (!handler) {
      const resp: CalcRpcResponse = {
        id: req.id,
        channel: req.channel,
        seq: req.seq,
        ok: false,
        error: { name: 'Error', message: `Unknown calc channel: ${String(req.channel)}` },
      };
      scope.postMessage(resp);
      return;
    }

    try {
      const result = await handler(req.payload);
      const transfer = extractTransferables(result);
      const resp = {
        id: req.id,
        channel: req.channel,
        seq: req.seq,
        ok: true,
        result,
      };
      scope.postMessage(resp, transfer);
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      const { code, params } = e as Error & { code?: unknown; params?: Record<string, unknown> };
      const resp: CalcRpcResponse = {
        id: req.id,
        channel: req.channel,
        seq: req.seq,
        ok: false,
        error: {
          name: e.name || 'Error',
          message: e.message || 'Calculation failed',
          ...(typeof code === 'string' ? { code, params } : {}),
        },
      };
      scope.postMessage(resp);
    }
  });
}

export function createCalcWorkerClient(options?: CalcWorkerClientOptions): CalcWorkerClient {
  return new CalcWorkerClient(options);
}
