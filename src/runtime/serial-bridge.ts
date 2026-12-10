import { createSerialFrameDecoder, DEMO_INSTRUMENT_FRAMES, type ParsedInstrumentFrame } from '../core/serial-protocol';
import { fillInstrumentField } from '../ui/field-bridge.mjs';

interface ReadingPort {
  readonly readable: ReadableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

const serial = () => (globalThis.navigator as Navigator & { serial?: { requestPort(): Promise<ReadingPort> } } | undefined)?.serial;
export const supportsSerial = () => typeof serial()?.requestPort === 'function';
export type BaudRate = 9600 | 19200 | 115200;
const GRAMS_PER_UNIT: Readonly<Record<string, number>> = { kg: 1000, g: 1, mg: 0.001, ug: 0.000001 };

export function applyInstrumentReading(frame: ParsedInstrumentFrame, fieldId: string, simulated = false): boolean {
  if (frame.stability !== 'stable' || frame.value === null) return false;
  const massScale = GRAMS_PER_UNIT[frame.unit];
  const unit = frame.kind === 'ph-meter' && frame.unit === 'pH' ? 'pH' : massScale !== undefined ? 'g' : null;
  if (!unit) return false;
  const value = unit === 'g' ? frame.value * massScale! : frame.value;
  if (!Number.isFinite(value) || (unit === 'g' && value < 0)) return false;
  return fillInstrumentField(fieldId, value, unit, {
    protocol: frame.protocol, raw: frame.raw, capturedAt: new Date().toISOString(),
    unit: frame.unit, ...(simulated ? { simulated: true } : {}),
  });
}

export function playInstrumentDemo(kind: keyof typeof DEMO_INSTRUMENT_FRAMES, read: (frame: ParsedInstrumentFrame) => void) {
  const decoder = createSerialFrameDecoder();
  for (const chunk of DEMO_INSTRUMENT_FRAMES[kind]) {
    for (const frame of decoder.push(chunk)) read(frame);
  }
}

export async function readSerialInstrument(options: {
  baudRate: BaudRate;
  signal: AbortSignal;
  onOpen: () => void;
  onFrame: (frame: ParsedInstrumentFrame) => void;
}): Promise<void> {
  const api = serial();
  if (!api) throw new Error('Serial unavailable');
  const { baudRate, signal, onOpen, onFrame } = options;
  if (signal.aborted) return;
  // Request permission directly inside the user gesture.
  const port = await api.requestPort();
  if (signal.aborted) return;
  await port.open({ baudRate });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  try {
    if (signal.aborted || !port.readable) return;
    reader = port.readable.getReader();
    const bytes = new TextDecoder();
    const frames = createSerialFrameDecoder();
    signal.addEventListener('abort', cancel, { once: true });
    onOpen();
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done || signal.aborted) break;
      for (const frame of frames.push(bytes.decode(value, { stream: true }))) onFrame(frame);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader?.releaseLock();
    await port.close();
  }
}
