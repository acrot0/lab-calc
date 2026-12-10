export type PublicationDpi = 300 | 600;

export interface PublicationRasterOptions {
  widthMm: number;
  heightMm: number;
  dpi?: PublicationDpi;
}

const MAX_EDGE = 4500;
const IHDR = 0x49484452;
const IEND = 0x49454e44;
const PHYS = 0x70485973;

/** @internal Shared with the physical-dimension contract test. */
export function publicationPixelDimensions({ widthMm, heightMm, dpi = 600 }: PublicationRasterOptions) {
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0 || (dpi !== 300 && dpi !== 600)) {
    throw new RangeError('Publication dimensions require positive millimeters and 300 or 600 DPI');
  }
  const pixels = (mm: number) => Math.min(MAX_EDGE, Math.max(1, Math.round(mm / 25.4 * dpi)));
  return { width: pixels(widthMm), height: pixels(heightMm) };
}

export async function svgMarkupToPngBlob(svgMarkup: string, scale = 3): Promise<Blob | null> {
  return renderPng(svgMarkup, (img) => ({
    width: Math.max(1, Math.round(img.width * scale)),
    height: Math.max(1, Math.round(img.height * scale)),
  }));
}

export async function rasterizePublicationSvg(svgMarkup: string, options: PublicationRasterOptions): Promise<Blob | null> {
  const dimensions = publicationPixelDimensions(options);
  const png = await renderPng(svgMarkup, () => dimensions);
  return png ? withPngDensity(png, options.dpi ?? 600) : null;
}

async function renderPng(
  svgMarkup: string,
  size: (img: HTMLImageElement) => { width: number; height: number },
): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    const { width, height } = size(img);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Canvas encoders write 96 DPI metadata. A pHYs chunk sets the requested physical density.
async function withPngDensity(png: Blob, dpi: PublicationDpi): Promise<Blob> {
  const bytes = new DataView(await png.arrayBuffer());
  if (bytes.byteLength < 33 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a
    || bytes.getUint32(8) !== 13 || bytes.getUint32(12) !== IHDR) {
    throw new Error('Invalid canvas PNG');
  }

  let start = 33;
  let end = start;
  for (let offset = start; offset + 12 <= bytes.byteLength;) {
    const next = offset + bytes.getUint32(offset) + 12;
    if (next > bytes.byteLength) throw new Error('Truncated canvas PNG');
    const type = bytes.getUint32(offset + 4);
    if (type === PHYS) {
      start = offset;
      end = next;
      break;
    }
    if (type === IEND) break;
    offset = next;
  }

  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  const ppm = Math.round(dpi / 0.0254);
  view.setUint32(0, 9);
  view.setUint32(4, PHYS);
  view.setUint32(8, ppm);
  view.setUint32(12, ppm);
  view.setUint8(16, 1);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(17, crc ^ 0xffffffff);
  return new Blob([png.slice(0, start), chunk, png.slice(end)], { type: 'image/png' });
}
