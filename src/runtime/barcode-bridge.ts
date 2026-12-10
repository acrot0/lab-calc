type Bottle = { id: string; lot?: string; name: string };
type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorCtor = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats?: () => Promise<string[]>;
};

const FORMATS = ['qr_code', 'code_128', 'ean_13'];
const detector = () => (globalThis as typeof globalThis & { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
export const supportsBottleCamera = () => Boolean(detector() && globalThis.navigator?.mediaDevices?.getUserMedia);
const folded = (text: string) => text.trim().normalize('NFKC').toLowerCase();

export function matchBottleCode<T extends Bottle>(raw: string, bottles: readonly T[]) {
  const input = raw.trim();
  if (!input || input.length > 2048) return { status: 'missing' as const };
  const fields = input.startsWith('LC1|') ? input.split('|', 4) : null;
  const id = fields ? fields[1] : input;
  const byId = id ? bottles.find((item) => item.id === id) : undefined;
  if (byId) return { status: 'matched' as const, bottle: byId };
  // An explicit but stale bottle ID must never fall through to a different lot.
  if (fields && id) return { status: 'missing' as const };
  const key = folded(fields ? fields[2] ?? '' : input);
  const matches = key ? bottles.filter((item) =>
    folded(item.name) === key || (item.lot && folded(item.lot) === key)) : [];
  return matches.length === 1 ? { status: 'matched' as const, bottle: matches[0]! }
    : { status: matches.length > 1 ? 'ambiguous' as const : 'missing' as const };
}

export async function scanBottleCamera(video: HTMLVideoElement, signal: AbortSignal): Promise<string | undefined> {
  const Ctor = detector();
  if (!Ctor || !supportsBottleCamera()) throw new Error('Barcode camera unavailable');
  const supported = await Ctor.getSupportedFormats?.() ?? FORMATS;
  const formats = FORMATS.filter((format) => supported.includes(format));
  if (formats.length === 0) throw new Error('Barcode formats unavailable');
  if (signal.aborted) return undefined;
  const scanner = new Ctor({ formats });
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) return undefined;
    video.srcObject = stream;
    await video.play();
    while (!signal.aborted) {
      if (!stream.getVideoTracks().some(({ readyState }) => readyState === 'live')) return undefined;
      if (video.readyState >= 2) {
        const codes = await scanner.detect(video);
        const values = [...new Set(codes.map(({ rawValue }) => rawValue).filter(Boolean))];
        if (values.length === 1 && !signal.aborted) return values[0];
      }
      await new Promise((resolve) => setTimeout(resolve, 125));
    }
    return undefined;
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    video.srcObject = null;
  }
}
