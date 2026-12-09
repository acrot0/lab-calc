#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { BRAND_GRID, BRAND_PLATE, BRAND_LAYERS, flaskSides } from '../src/ui/assets/brand-geometry.mjs';

/** CRC-32, required by the PNG chunk format. */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export function encodePng(width, height, rgba) {
  /*
   * Callers hand in either a Buffer (what `drawIcon` builds) or a plain
   * Uint8Array (what a composing script naturally produces). `Buffer.copy` is
   * the only method used below that a Uint8Array lacks, so normalising here is
   * cheaper than making every caller remember which one is required.
   */
  if (!Buffer.isBuffer(rgba)) rgba = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type: RGBA

  // One filter byte (0 = none) per scanline.
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const MID = BRAND_GRID / 2;
const PALETTE = {
  obsidian: [9, 11, 16],
  rim: [152, 182, 222],
  top: [34, 46, 66],
  glass: [38, 67, 111],
  glassEdge: [107, 157, 216],
  liquid: [69, 148, 238],
  light: [171, 221, 255],
};
const LAUNCH_BANDS = BRAND_LAYERS.slice(-4);
const blend = (a, b, t) => a * (1 - t) + b * t;
const unit = (n) => Math.max(0, Math.min(1, n));

function bevel(x, y, half, radius) {
  const dx = Math.abs(x - MID) - (half - radius);
  const dy = Math.abs(y - MID) - (half - radius);
  return Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy)) - radius;
}

export function drawIcon(size, { maskable = false, variant = maskable ? 'maskable' : 'standard' } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = size <= 64 ? 4 : 2;
  const step = BRAND_GRID / size;
  const markScale = variant === 'foreground' ? 0.64 : variant === 'maskable' ? 0.84 : 1;
  const fullBleed = variant === 'maskable' || variant === 'background';
  const foregroundOnly = variant === 'foreground';
  const round = variant === 'round';
  const plateHalf = MID - BRAND_PLATE.inset;
  const plateRadius = round ? plateHalf : BRAND_PLATE.radius;
  const glassVisible = variant !== 'background';
  const bevelWidth = step;

  for (let row = 0; row < size; row++) {
    const rows = Array.from({ length: samples }, (_, sub) => {
      const y = (row + (sub + 0.5) / samples) * step;
      const fy = MID + (y - MID) / markScale;
      const [left, right] = glassVisible ? flaskSides(fy) : [];
      const band = LAUNCH_BANDS.findLast((layer) => fy >= layer.y);
      return { y, left, right, band, fy };
    });
    for (let column = 0; column < size; column++) {
      let coverage = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      for (const { y, left, right, band, fy } of rows) {
        for (let sub = 0; sub < samples; sub++) {
          const x = (column + (sub + 0.5) / samples) * step;
          const fx = MID + (x - MID) / markScale;
          const inFlask = fx >= left && fx <= right;
          const edge = bevel(x, y, plateHalf, plateRadius);
          if (!(foregroundOnly ? inFlask : fullBleed || edge <= 0)) continue;

          const key = unit((1 - y / BRAND_GRID) * 0.82 + (1 - x / BRAND_GRID) * 0.18);
          const rim = unit(1 - Math.abs(edge) / bevelWidth) * unit(1 - y / 17) * 0.48;
          const wall = inFlask ? unit(1 - Math.min(fx - left, right - fx) / 0.8) : 0;
          const surface = band && fy - band.y < 0.22 ? 0.27 : 0;
          const strength = inFlask && band ? band.opacity : 0;
          for (let channel = 0; channel < 3; channel++) {
            const plate = blend(blend(PALETTE.obsidian[channel], PALETTE.top[channel], key), PALETTE.rim[channel], rim);
            const glass = blend(PALETTE.glass[channel], PALETTE.glassEdge[channel], wall * 0.72 + key * 0.12);
            const liquid = blend(PALETTE.liquid[channel], PALETTE.light[channel], strength * 0.76 + surface);
            const color = inFlask ? blend(glass, liquid, strength) : plate;
            if (channel === 0) red += color;
            if (channel === 1) green += color;
            if (channel === 2) blue += color;
          }
          coverage++;
        }
      }
      if (!coverage) continue;
      const offset = (row * size + column) * 4;
      rgba[offset] = Math.round(red / coverage);
      rgba[offset + 1] = Math.round(green / coverage);
      rgba[offset + 2] = Math.round(blue / coverage);
      rgba[offset + 3] = Math.round(255 * coverage / (samples * samples));
    }
  }
  return rgba;
}

const DESKTOP_PNGS = [
  ['32x32', 32], ['64x64', 64], ['128x128', 128], ['128x128@2x', 256],
  ['icon', 512], ['StoreLogo', 50],
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((size) => [`Square${size}x${size}Logo`, size]),
];
const BUCKETS = [['mdpi', 48, 108], ['hdpi', 72, 162], ['xhdpi', 96, 216], ['xxhdpi', 144, 324], ['xxxhdpi', 192, 432]];
const ICO_SIZES = [16, 32, 48, 64, 128, 256];
const ICNS_SIZES = [
  ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
  ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
];

export function launcherPngTargets() {
  const android = ['android/app/src/main/res', 'src-tauri/icons/android'];
  return [
    ['public/favicon-32.png', 32, 'standard'],
    ['public/store-icon.png', 512, 'maskable'],
    ...[192, 512].flatMap((size) => [
      [`public/icon-${size}.png`, size, 'standard'],
      [`public/icon-${size}-maskable.png`, size, 'maskable'],
    ]),
    ...DESKTOP_PNGS.map(([name, size]) => [`src-tauri/icons/${name}.png`, size, 'standard']),
    ...android.flatMap((root) => BUCKETS.flatMap(([density, legacy, adaptive]) => {
      const dir = `${root}/mipmap-${density}`;
      return [
        [`${dir}/ic_launcher.png`, legacy, 'standard'],
        [`${dir}/ic_launcher_round.png`, legacy, 'round'],
        [`${dir}/ic_launcher_foreground.png`, adaptive, 'foreground'],
        [`${dir}/ic_launcher_plate.png`, adaptive, 'background'],
      ];
    })),
  ];
}

function ico(png) {
  const header = Buffer.alloc(6 + 16 * ICO_SIZES.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(ICO_SIZES.length, 4);
  let offset = header.length;
  const images = ICO_SIZES.map((size, i) => {
    const image = png(size);
    const at = 6 + 16 * i;
    header[at] = header[at + 1] = size % 256;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(image.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.length;
    return image;
  });
  return Buffer.concat([header, ...images]);
}

function icns(png) {
  const entries = ICNS_SIZES.map(([type, size]) => {
    const image = png(size);
    const header = Buffer.from(type + '\0\0\0\0', 'ascii');
    header.writeUInt32BE(8 + image.length, 4);
    return Buffer.concat([header, image]);
  });
  const header = Buffer.from('icns\0\0\0\0', 'ascii');
  header.writeUInt32BE(8 + entries.reduce((size, entry) => size + entry.length, 0), 4);
  return Buffer.concat([header, ...entries]);
}

function generate(root) {
  const cached = new Map();
  const png = (size, variant = 'standard') => {
    const key = `${size}/${variant}`;
    if (!cached.has(key)) cached.set(key, encodePng(size, size, drawIcon(size, { variant })));
    return cached.get(key);
  };
  const targets = launcherPngTargets();
  const files = targets.map(([file, size, variant]) => [file, png(size, variant)]);
  files.push(['src-tauri/icons/icon.ico', ico(png)], ['src-tauri/icons/icon.icns', icns(png)]);
  for (const [name, bytes] of files) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file) || !bytes.equals(fs.readFileSync(file))) fs.writeFileSync(file, bytes);
  }
  console.log(`Generated ${files.length} launcher assets across PWA, Capacitor Android and Tauri.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  generate(path.resolve(import.meta.dirname, '..'));
}
