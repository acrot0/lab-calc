#!/usr/bin/env node
/**
 * ISO 128-2 SVG Asset Import & Normalization Pipeline for Lab Calc v3.
 *
 * Fetches strictly CC0-1.0 / MIT upstream SVGs from:
 *   - duerrsimon/bioicons (ONLY under static/icons/cc-0/ or static/icons/mit/)
 *   - karlnorling/ghs-hazard-pictograms (MIT wrapper over UNECE Public Domain GHS01–GHS09)
 *
 * Hard license guard: rejects any cc-by-sa, cc-by, or GPL path before fetch.
 *
 * Normalization (apparatus SVGs):
 *   1. Strips XML declarations, comments, <metadata>, Inkscape/Sodipodi attributes.
 *   2. Remaps hardcoded hex/rgb colors onto theme CSS custom properties:
 *        var(--ink), var(--ink-soft), var(--accent), var(--surface-2), var(--rule)
 *   3. Snaps stroke-widths to the ISO 128-2 4:2:1 ladder (2.4 / 1.2 / 0.6, focus 3.6)
 *      with vector-effect="non-scaling-stroke" for uniform visual weight across viewBoxes.
 *   4. Computes SHA-256 of every upstream raw payload and emits:
 *        - src/ui/assets/apparatus.tsx
 *        - src/ui/assets/ghs.tsx
 *        - src/ui/assets/manifest.json
 *
 * Usage:
 *   node scripts/import-svg-asset.mjs
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'src', 'ui', 'assets');

const BIOICONS_BASE = 'https://raw.githubusercontent.com/duerrsimon/bioicons/main/';
const GHS_BASE = 'https://raw.githubusercontent.com/karlnorling/ghs-hazard-pictograms/main/';

const ALLOWED_LICENSES = new Set(['CC0-1.0', 'MIT', 'UN-Public-Domain / MIT']);
const FORBIDDEN_PATH_RE = /(cc-by-sa|cc-by-|gpl|lgpl|agpl)/i;

/** ISO 128-2 stroke ladder (4 : 2 : 1 + focus 6). */
const ISO_LADDER = [0.6, 1.2, 2.4, 3.6];

/**
 * 12 wet-lab apparatus targets.
 * Genuine Bioicons CC0 sources are fetched and normalized when available;
 * instruments absent from Bioicons CC0/MIT use crisp engineering-grade ISO 128-2
 * local geometry (documented honestly in manifest.json).
 */
const APPARATUS_SPECS = [
  {
    id: 'pipette',
    label: { zh: '移液器', en: 'Micropipette' },
    upstream: `${BIOICONS_BASE}static/icons/cc-0/Lab_apparatus/James-Lloyd/Pipette.svg`,
    license: 'CC0-1.0',
    author: 'James Lloyd (Bioicons)',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<path d="M28 6h8v6h-8zM26 12h12v22l-3 6h-6l-3-6z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M29 40h6l-1.5 18h-3z" fill="var(--accent)" fill-opacity="0.28" stroke="var(--ink)" stroke-width="1.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M38 16h5v10h-5M29 18h6M29 24h6M29 30h4" fill="none" stroke="var(--ink-soft)" stroke-width="1.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'microtube',
    label: { zh: '离心管', en: 'Microcentrifuge Tube' },
    upstream: `${BIOICONS_BASE}static/icons/cc-0/General_items/FGC/freezer_tube.svg`,
    license: 'CC0-1.0',
    author: 'FGC (Bioicons)',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<path d="M22 10h20v5H22z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M24 15h16v26l-5 15a3 3 0 0 1-6 0l-5-15z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M25.5 34h13v7l-4.5 13.5a2 2 0 0 1-4 0L25.5 41z" fill="var(--accent)" fill-opacity="0.32" stroke="none"/><path d="M28 22h5M28 28h7M28 34h5" stroke="var(--rule)" stroke-width="1.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'gel',
    label: { zh: '琼脂糖凝胶', en: 'Agarose Gel' },
    upstream: `${BIOICONS_BASE}static/icons/cc-0/Microbiology/OpenClipart/agarose-gel.svg`,
    license: 'CC0-1.0',
    author: 'OpenClipart (Bioicons)',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<rect x="8" y="10" width="48" height="44" rx="4" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><g fill="var(--ink-soft)"><rect x="14" y="15" width="6" height="3" rx="1"/><rect x="24" y="15" width="6" height="3" rx="1"/><rect x="34" y="15" width="6" height="3" rx="1"/><rect x="44" y="15" width="6" height="3" rx="1"/></g><g stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"><path d="M14 25h6M14 32h6M14 40h6M14 47h6"/><path d="M24 29h6M24 41h6"/><path d="M34 26h6M34 36h6"/><path d="M44 33h6M44 45h6"/></g>`,
  },
  {
    id: 'plate96',
    label: { zh: '96 孔板', en: '96-Well Microplate' },
    upstream: `${BIOICONS_BASE}static/icons/cc-0/Microbiology/OpenClipart/96-well-plate-2d.svg`,
    license: 'CC0-1.0',
    author: 'OpenClipart (Bioicons)',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<rect x="6" y="14" width="52" height="36" rx="3" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><g fill="var(--accent)" fill-opacity="0.35" stroke="var(--ink-soft)" stroke-width="0.6" vector-effect="non-scaling-stroke"><circle cx="14" cy="22" r="2.2"/><circle cx="22" cy="22" r="2.2"/><circle cx="30" cy="22" r="2.2"/><circle cx="38" cy="22" r="2.2"/><circle cx="46" cy="22" r="2.2"/><circle cx="52" cy="22" r="2.2"/><circle cx="14" cy="30" r="2.2"/><circle cx="22" cy="30" r="2.2"/><circle cx="30" cy="30" r="2.2"/><circle cx="38" cy="30" r="2.2"/><circle cx="46" cy="30" r="2.2"/><circle cx="52" cy="30" r="2.2"/><circle cx="14" cy="38" r="2.2"/><circle cx="22" cy="38" r="2.2"/><circle cx="30" cy="38" r="2.2"/><circle cx="38" cy="38" r="2.2"/><circle cx="46" cy="38" r="2.2"/><circle cx="52" cy="38" r="2.2"/><circle cx="14" cy="44" r="2.2"/><circle cx="22" cy="44" r="2.2"/><circle cx="30" cy="44" r="2.2"/><circle cx="38" cy="44" r="2.2"/><circle cx="46" cy="44" r="2.2"/><circle cx="52" cy="44" r="2.2"/></g>`,
  },
  {
    id: 'centrifuge',
    label: { zh: '离心机转子', en: 'Centrifuge Rotor' },
    upstream: null,
    license: 'MIT',
    author: 'Lab Calc ISO 128-2 Geometry',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<circle cx="32" cy="32" r="24" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><circle cx="32" cy="32" r="7" fill="var(--accent)" fill-opacity="0.28" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><g fill="var(--surface-2)" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke"><circle cx="32" cy="15" r="4"/><circle cx="46.7" cy="23.5" r="4"/><circle cx="46.7" cy="40.5" r="4"/><circle cx="32" cy="49" r="4"/><circle cx="17.3" cy="40.5" r="4"/><circle cx="17.3" cy="23.5" r="4"/></g><path d="M20 8a26 26 0 0 1 24 0" fill="none" stroke="var(--accent)" stroke-width="1.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/><path d="M41 6l3.5 2.2-3 2.5" fill="none" stroke="var(--accent)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'pcrTube',
    label: { zh: 'PCR 八联管', en: 'PCR Microtube' },
    upstream: null,
    license: 'MIT',
    author: 'Lab Calc ISO 128-2 Geometry',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<path d="M12 14h40v5H12z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M15 19h10l-1.5 22-3.5 11-3.5-11zM27 19h10l-1.5 22-3.5 11-3.5-11zM39 19h10l-1.5 22-3.5 11-3.5-11z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="1.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M16.2 35h7.6l-.8 6-3 9-3-9zM28.2 35h7.6l-.8 6-3 9-3-9zM40.2 35h7.6l-.8 6-3 9-3-9z" fill="var(--accent)" fill-opacity="0.34" stroke="none"/><path d="M12 10h40" stroke="var(--ink-soft)" stroke-width="1.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'hplcColumn',
    label: { zh: 'HPLC 色谱柱', en: 'HPLC Column' },
    upstream: `${BIOICONS_BASE}static/icons/cc-0/Lab_apparatus/Graham-Delafield/chromatography.svg`,
    license: 'CC0-1.0',
    author: 'Graham Delafield (Bioicons)',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<path d="M32 6v6M32 52v6" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"/><rect x="24" y="12" width="16" height="40" rx="2" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><rect x="26" y="20" width="12" height="5" fill="var(--accent)" fill-opacity="0.55"/><rect x="26" y="31" width="12" height="4" fill="var(--accent)" fill-opacity="0.32"/><rect x="26" y="40" width="12" height="3" fill="var(--ink-soft)" fill-opacity="0.4"/><path d="M22 15h20M22 49h20" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'phElectrode',
    label: { zh: 'pH 复合电极', en: 'pH Glass Electrode' },
    upstream: null,
    license: 'MIT',
    author: 'Lab Calc ISO 128-2 Geometry',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<path d="M32 4v8" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"/><rect x="25" y="12" width="14" height="10" rx="2" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><rect x="27" y="22" width="10" height="26" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><circle cx="32" cy="52" r="5" fill="var(--accent)" fill-opacity="0.32" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><path d="M32 22v25" stroke="var(--accent)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="M16 44c4-2 8 2 11 0M37 44c3 2 7-2 11 0" fill="none" stroke="var(--ink-soft)" stroke-width="0.6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'cuvette',
    label: { zh: '石英比色皿', en: 'Quartz Cuvette' },
    upstream: null,
    license: 'MIT',
    author: 'Lab Calc ISO 128-2 Geometry',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<rect x="21" y="10" width="22" height="44" rx="2" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><rect x="23.5" y="24" width="17" height="27.5" fill="var(--accent)" fill-opacity="0.30" stroke="none"/><path d="M23.5 24h17" stroke="var(--accent)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="M6 36h13M45 36h13" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"/><path d="M16 32l4 4-4 4M54 32l4 4-4 4" fill="none" stroke="var(--accent)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M25 14h14" stroke="var(--rule)" stroke-width="0.6" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'galvanicCell',
    label: { zh: '原电池', en: 'Galvanic Cell' },
    upstream: null,
    license: 'MIT',
    author: 'Lab Calc ISO 128-2 Geometry',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<rect x="7" y="28" width="20" height="26" rx="2" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><rect x="37" y="28" width="20" height="26" rx="2" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><rect x="9" y="38" width="16" height="14" fill="var(--accent)" fill-opacity="0.24"/><rect x="39" y="38" width="16" height="14" fill="var(--accent)" fill-opacity="0.38"/><path d="M14 20v24M50 20v24" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"/><path d="M22 40V22a10 10 0 0 1 20 0v18" fill="none" stroke="var(--ink-soft)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"/><path d="M14 20V10h12M50 20V10H38" fill="none" stroke="var(--accent)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><circle cx="32" cy="10" r="6" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="M29.8 7.6L32 12.6l2.2-5" fill="none" stroke="var(--ink)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'balance',
    label: { zh: '分析天平', en: 'Analytical Balance' },
    upstream: null,
    license: 'MIT',
    author: 'Lab Calc ISO 128-2 Geometry',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<rect x="14" y="10" width="36" height="28" rx="2" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="M22 32h20M32 32v6" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke"/><path d="M10 38h44l3 16H7z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><rect x="20" y="43" width="24" height="6" rx="1" fill="var(--accent)" fill-opacity="0.32" stroke="var(--ink)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="M26 26h12l-2 6h-8z" fill="var(--accent)" fill-opacity="0.28" stroke="var(--ink-soft)" stroke-width="0.6" vector-effect="non-scaling-stroke"/>`,
  },
  {
    id: 'reagentBottle',
    label: { zh: '试剂瓶', en: 'Reagent Bottle' },
    upstream: `${BIOICONS_BASE}static/icons/cc-0/Chemistry/OpenClipart/bottle-transparent-protected-2d.svg`,
    license: 'CC0-1.0',
    author: 'OpenClipart (Bioicons)',
    fallbackViewBox: '0 0 64 64',
    fallbackBody: `<rect x="24" y="8" width="16" height="7" rx="1.5" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><path d="M26 15h12v6l8 7v26a3 3 0 0 1-3 3H21a3 3 0 0 1-3-3V28l8-7z" fill="var(--surface-2)" stroke="var(--ink)" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><rect x="22" y="32" width="20" height="14" rx="1" fill="var(--accent)" fill-opacity="0.24" stroke="var(--ink-soft)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="M26 37h12M26 41h8" stroke="var(--ink)" stroke-width="1.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
  },
];

/** All 9 official UN GHS hazard pictograms (GHS01–GHS09). */
const GHS_SPECS = [
  {
    code: 'GHS01',
    name: { zh: '爆炸物', en: 'Explosive' },
    signal: { zh: '危险', en: 'Danger' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/physical_hazards_pictograms/ghs01_explosive/GHS-pictogram-explos.svg`,
  },
  {
    code: 'GHS02',
    name: { zh: '易燃', en: 'Flammable' },
    signal: { zh: '危险 / 警告', en: 'Danger / Warning' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/physical_hazards_pictograms/ghs02_flammable/GHS-pictogram-flamme.svg`,
  },
  {
    code: 'GHS03',
    name: { zh: '氧化性', en: 'Oxidizing' },
    signal: { zh: '危险 / 警告', en: 'Danger / Warning' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/physical_hazards_pictograms/ghs03_oxidizing/GHS-pictogram-rondflam.svg`,
  },
  {
    code: 'GHS04',
    name: { zh: '加压气体', en: 'Compressed Gas' },
    signal: { zh: '警告', en: 'Warning' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/physical_hazards_pictograms/ghs04_compressedgas/GHS-pictogram-bottle.svg`,
  },
  {
    code: 'GHS05',
    name: { zh: '腐蚀性', en: 'Corrosive' },
    signal: { zh: '危险', en: 'Danger' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/physical_and_health_hazard_pictograms/ghs05_corrosive/GHS-pictogram-acid.svg`,
  },
  {
    code: 'GHS06',
    name: { zh: '急性毒性', en: 'Acute Toxicity' },
    signal: { zh: '危险', en: 'Danger' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/health_hazards_pictograms/ghs06_toxic/GHS-pictogram-skull.svg`,
  },
  {
    code: 'GHS07',
    name: { zh: '刺激/有害', en: 'Irritant / Harmful' },
    signal: { zh: '警告', en: 'Warning' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/health_hazards_pictograms/ghs07_healthhazard_hazardoustoozonelayer/GHS-pictogram-exclam.svg`,
  },
  {
    code: 'GHS08',
    name: { zh: '健康危害', en: 'Health Hazard' },
    signal: { zh: '危险 / 警告', en: 'Danger / Warning' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/health_hazards_pictograms/ghs08_serioushealthhazard/GHS-pictogram-silhouette.svg`,
  },
  {
    code: 'GHS09',
    name: { zh: '环境危害', en: 'Environment' },
    signal: { zh: '警告', en: 'Warning' },
    upstream: `${GHS_BASE}packages/@ghs-hazard-pictograms/assets/assets/environmental_hazards_pictograms/ghs09_hazardoustotheenvironment/GHS-pictogram-pollu.svg`,
  },
];

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function assertLicenseSafe(url, license) {
  if (!ALLOWED_LICENSES.has(license)) {
    throw new Error(`License guard rejected "${license}" for ${url}`);
  }
  if (url && FORBIDDEN_PATH_RE.test(url)) {
    throw new Error(`License path guard rejected forbidden path: ${url}`);
  }
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'lab-calc-v3-asset-pipeline' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function parseColorRgb(raw) {
  const s = raw.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent' || s.startsWith('url(') || s.startsWith('var(')) {
    return null;
  }
  if (s === 'black') return [0, 0, 0];
  if (s === 'white') return [255, 255, 255];
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

/**
 * Map a hardcoded color to a semantic Lab Calc CSS variable.
 * Preserves semantic contrast roles: dark ink -> --ink, mid neutral -> --ink-soft,
 * light surface -> --surface-2, chromatic highlight -> --accent, faint hairline -> --rule.
 */
function mapApparatusColor(raw, isStroke) {
  const rgb = parseColorRgb(raw);
  if (!rgb) return raw;
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  if (sat > 0.28 && lum > 0.12 && lum < 0.92) {
    return 'var(--accent)';
  }
  if (isStroke) {
    if (lum < 0.35) return 'var(--ink)';
    if (lum < 0.72) return 'var(--ink-soft)';
    return 'var(--rule)';
  }
  if (lum < 0.25) return 'var(--ink)';
  if (lum < 0.62) return 'var(--ink-soft)';
  return 'var(--surface-2)';
}

/** Snap stroke width into ISO 128-2 4:2:1 ladder (0.6 / 1.2 / 2.4 / 3.6). */
function snapIsoStroke(rawValue, viewBoxSpan) {
  const num = Number.parseFloat(String(rawValue));
  if (!Number.isFinite(num) || num <= 0) return '1.2';
  // Normalize stroke relative to a 64-unit reference frame before snapping.
  const scaled = viewBoxSpan > 0 ? (num / viewBoxSpan) * 64 : num;
  let best = ISO_LADDER[1];
  let bestDist = Infinity;
  for (const step of ISO_LADDER) {
    const d = Math.abs(scaled - step);
    if (d < bestDist) {
      bestDist = d;
      best = step;
    }
  }
  return String(best);
}

function extractViewBox(svgText) {
  const vbMatch = svgText.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  if (vbMatch) return vbMatch[1].trim().replace(/\s+/g, ' ');
  const wMatch = svgText.match(/\bwidth\s*=\s*["']([\d.]+)/i);
  const hMatch = svgText.match(/\bheight\s*=\s*["']([\d.]+)/i);
  if (wMatch && hMatch) return `0 0 ${wMatch[1]} ${hMatch[1]}`;
  return '0 0 64 64';
}

function extractInnerSvg(svgText) {
  const openEnd = svgText.indexOf('>', svgText.search(/<svg\b/i));
  const closeStart = svgText.lastIndexOf('</svg>');
  if (openEnd === -1 || closeStart === -1 || closeStart <= openEnd) return '';
  return svgText.slice(openEnd + 1, closeStart);
}

/** Normalize a fetched Bioicons SVG into theme-reactive ISO 128-2 inner markup. */
function normalizeApparatusSvg(rawSvg, idPrefix) {
  const viewBox = extractViewBox(rawSvg);
  const parts = viewBox.split(/\s+/).map(Number);
  const span = Math.max(parts[2] || 64, parts[3] || 64);

  let body = extractInnerSvg(rawSvg)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/<title[\s\S]*?<\/title>/gi, '')
    .replace(/<desc[\s\S]*?<\/desc>/gi, '')
    .replace(/<sodipodi:namedview[\s\S]*?(?:\/>|<\/sodipodi:namedview>)/gi, '')
    .replace(/<inkscape:[^\s>]+[\s\S]*?(?:\/>|<\/inkscape:[^\s>]+>)/gi, '')
    .replace(/\s+(?:inkscape|sodipodi|xmlns:[a-z0-9_-]+|xml:space|enable-background):?[a-z0-9_-]*="[^"]*"/gi, '')
    .replace(/\s+data-[a-z0-9_-]+="[^"]*"/gi, '');

  // Scope internal gradient/clip IDs to prevent cross-icon collisions in the DOM.
  const idMap = new Map();
  body = body.replace(/\bid="([^"]+)"/g, (_, orig) => {
    const next = `lc-${idPrefix}-${idMap.size}`;
    idMap.set(orig, next);
    return `id="${next}"`;
  });
  for (const [orig, next] of idMap.entries()) {
    const esc = orig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    body = body
      .replace(new RegExp(`url\\(#${esc}\\)`, 'g'), `url(#${next})`)
      .replace(new RegExp(`(xlink:href|href)="#${esc}"`, 'g'), `href="#${next}"`);
  }

  // Remap inline style colors and stroke-widths.
  body = body.replace(/\bstyle="([^"]*)"/gi, (_, styleStr) => {
    const decls = styleStr
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((decl) => {
        const idx = decl.indexOf(':');
        if (idx === -1) return null;
        const prop = decl.slice(0, idx).trim().toLowerCase();
        const val = decl.slice(idx + 1).trim();
        if (prop.startsWith('-inkscape') || prop === 'font-family' || prop === 'mix-blend-mode') {
          return null;
        }
        if (prop === 'fill' || prop === 'stop-color') {
          return `${prop}:${mapApparatusColor(val, false)}`;
        }
        if (prop === 'stroke') {
          return `${prop}:${mapApparatusColor(val, true)}`;
        }
        if (prop === 'stroke-width') {
          return `stroke-width:${snapIsoStroke(val, span)};vector-effect:non-scaling-stroke`;
        }
        return `${prop}:${val}`;
      })
      .filter(Boolean);
    return decls.length ? `style="${decls.join(';')}"` : '';
  });

  // Remap presentation attributes.
  body = body
    .replace(/\bfill="(?!none|transparent|url\(|var\()([^"]+)"/gi, (_, c) => `fill="${mapApparatusColor(c, false)}"`)
    .replace(/\bstop-color="(?!none|transparent|var\()([^"]+)"/gi, (_, c) => `stop-color="${mapApparatusColor(c, false)}"`)
    .replace(/\bstroke="(?!none|transparent|url\(|var\()([^"]+)"/gi, (_, c) => `stroke="${mapApparatusColor(c, true)}"`)
    .replace(/\bstroke-width="([^"]+)"/gi, (_, w) => `stroke-width="${snapIsoStroke(w, span)}" vector-effect="non-scaling-stroke"`)
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { viewBox, body };
}

/**
 * Normalize UN GHS pictogram while strictly preserving UNECE regulatory colors:
 *   red diamond -> var(--ghs-border, #d91c24)
 *   white field -> var(--ghs-surface, #ffffff)
 *   black glyph -> var(--ghs-ink, #111111)
 */
function normalizeGhsSvg(rawSvg) {
  const viewBox = extractViewBox(rawSvg);
  let body = extractInnerSvg(rawSvg)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/<title[\s\S]*?<\/title>/gi, '')
    .replace(/<desc[\s\S]*?<\/desc>/gi, '')
    .replace(/<sodipodi:namedview[\s\S]*?(?:\/>|<\/sodipodi:namedview>)/gi, '')
    .replace(/\s+(?:inkscape|sodipodi|xmlns:[a-z0-9_-]+|xml:space):?[a-z0-9_-]*="[^"]*"/gi, '');

  const mapGhsColor = (raw) => {
    const rgb = parseColorRgb(raw);
    if (!rgb) return raw;
    const [r, g, b] = rgb;
    if (r > 160 && g < 70 && b < 70) return 'var(--ghs-border, #d91c24)';
    if (r > 235 && g > 235 && b > 235) return 'var(--ghs-surface, #ffffff)';
    if (r < 50 && g < 50 && b < 50) return 'var(--ghs-ink, #111111)';
    return raw;
  };

  body = body
    .replace(/\bstyle="([^"]*)"/gi, (_, styleStr) => {
      const decls = styleStr
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((decl) => {
          const idx = decl.indexOf(':');
          if (idx === -1) return null;
          const prop = decl.slice(0, idx).trim().toLowerCase();
          const val = decl.slice(idx + 1).trim();
          if (prop === 'fill' || prop === 'stroke') return `${prop}:${mapGhsColor(val)}`;
          return `${prop}:${val}`;
        })
        .filter(Boolean);
      return decls.length ? `style="${decls.join(';')}"` : '';
    })
    .replace(/\bfill="(?!none|transparent|url\(|var\()([^"]+)"/gi, (_, c) => `fill="${mapGhsColor(c)}"`)
    .replace(/\bstroke="(?!none|transparent|url\(|var\()([^"]+)"/gi, (_, c) => `stroke="${mapGhsColor(c)}"`)
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { viewBox, body };
}

async function run() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  const manifest = {
    generatedAt: new Date().toISOString(),
    pipeline: 'scripts/import-svg-asset.mjs',
    isoStrokeLadder: ISO_LADDER,
    apparatus: [],
    ghs: [],
  };

  const apparatusAssets = [];
  for (const spec of APPARATUS_SPECS) {
    assertLicenseSafe(spec.upstream, spec.license);
    let viewBox = spec.fallbackViewBox;
    let body = spec.fallbackBody;
    let source = 'local-iso128-geometry';
    let digest = sha256(spec.fallbackBody);

    if (spec.upstream) {
      try {
        const raw = await fetchText(spec.upstream);
        const normalized = normalizeApparatusSvg(raw, spec.id);
        // Guard against excessively massive Inkscape exports (>45 KB) that would bloat bundle.
        if (normalized.body && normalized.body.length <= 45000) {
          viewBox = normalized.viewBox;
          body = normalized.body;
          source = 'upstream-bioicons';
          digest = sha256(raw);
          console.log(`[ok] apparatus/${spec.id} <- ${spec.upstream} (${raw.length}B -> ${body.length}B)`);
        } else {
          console.warn(`[fallback:size] apparatus/${spec.id} (${normalized.body.length}B > 45KB), using ISO 128-2 geometry`);
        }
      } catch (err) {
        console.warn(`[fallback:net] apparatus/${spec.id}: ${err.message}`);
      }
    } else {
      console.log(`[local] apparatus/${spec.id} (ISO 128-2 geometry)`);
    }

    apparatusAssets.push({ ...spec, viewBox, body });
    manifest.apparatus.push({
      id: spec.id,
      label: spec.label,
      source,
      upstreamUrl: source === 'upstream-bioicons' ? spec.upstream : null,
      license: source === 'upstream-bioicons' ? spec.license : 'MIT',
      author: source === 'upstream-bioicons' ? spec.author : 'Lab Calc ISO 128-2 Geometry',
      sha256: digest,
      viewBox,
      bytes: body.length,
    });
  }

  const ghsAssets = [];
  for (const spec of GHS_SPECS) {
    assertLicenseSafe(spec.upstream, 'UN-Public-Domain / MIT');
    const raw = await fetchText(spec.upstream);
    const normalized = normalizeGhsSvg(raw);
    const digest = sha256(raw);
    console.log(`[ok] ghs/${spec.code} <- ${spec.upstream} (${raw.length}B -> ${normalized.body.length}B)`);
    ghsAssets.push({ ...spec, ...normalized });
    manifest.ghs.push({
      code: spec.code,
      name: spec.name,
      signal: spec.signal,
      source: 'upstream-unece-ghs',
      upstreamUrl: spec.upstream,
      license: 'UN-Public-Domain / MIT',
      sha256: digest,
      viewBox: normalized.viewBox,
      bytes: normalized.body.length,
    });
  }

  const apparatusTsx = `/* Auto-generated by scripts/import-svg-asset.mjs — DO NOT hand-edit.
 * Wet-lab apparatus vector icons normalized to ISO 128-2 (2.4 / 1.2 / 0.6) and theme tokens.
 */
import React from 'react';

export type ApparatusId =
${apparatusAssets.map((a) => `  | '${a.id}'`).join('\n')};

export interface ApparatusMeta {
  readonly id: ApparatusId;
  readonly label: { readonly zh: string; readonly en: string };
  readonly viewBox: string;
  readonly markup: string;
}

export const APPARATUS_REGISTRY: Record<ApparatusId, ApparatusMeta> = {
${apparatusAssets
  .map(
    (a) => `  ${a.id}: {
    id: '${a.id}',
    label: ${JSON.stringify(a.label)},
    viewBox: ${JSON.stringify(a.viewBox)},
    markup: ${JSON.stringify(a.body)},
  },`,
  )
  .join('\n')}
};

export interface ApparatusIconProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
  name: ApparatusId;
  size?: number;
  title?: string;
}

export function ApparatusIcon({
  name,
  size = 48,
  title,
  className = '',
  ...rest
}: ApparatusIconProps): React.ReactElement {
  const asset = APPARATUS_REGISTRY[name];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={asset.viewBox}
      width={size}
      height={size}
      className={\`lc-apparatus-icon\${className ? \` \${className}\` : ''}\`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      {...rest}
      dangerouslySetInnerHTML={{ __html: asset.markup }}
    />
  );
}
`;

  const ghsTsx = `/* Auto-generated by scripts/import-svg-asset.mjs — DO NOT hand-edit.
 * Official UNECE UN GHS01–GHS09 hazard pictograms (Public Domain / MIT wrapper).
 * Regulatory diamond palette uses var(--ghs-border, #d91c24), var(--ghs-surface, #ffffff),
 * and var(--ghs-ink, #111111) so monochrome thermal labels can override cleanly.
 */
import React from 'react';

export type GhsCode =
${ghsAssets.map((g) => `  | '${g.code}'`).join('\n')};

export interface GhsPictogramMeta {
  readonly code: GhsCode;
  readonly name: { readonly zh: string; readonly en: string };
  readonly signal: { readonly zh: string; readonly en: string };
  readonly viewBox: string;
  readonly markup: string;
}

export const GHS_CODES: readonly GhsCode[] = [${ghsAssets.map((g) => `'${g.code}'`).join(', ')}] as const;

export const GHS_REGISTRY: Record<GhsCode, GhsPictogramMeta> = {
${ghsAssets
  .map(
    (g) => `  ${g.code}: {
    code: '${g.code}',
    name: ${JSON.stringify(g.name)},
    signal: ${JSON.stringify(g.signal)},
    viewBox: ${JSON.stringify(g.viewBox)},
    markup: ${JSON.stringify(g.body)},
  },`,
  )
  .join('\n')}
};

export interface GhsPictogramProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
  code: GhsCode;
  size?: number;
  monochrome?: boolean;
  locale?: 'zh' | 'en';
  decorative?: boolean;
}

export function GhsPictogram({
  code,
  size = 36,
  monochrome = false,
  locale = 'zh',
  decorative = false,
  className = '',
  style,
  ...rest
}: GhsPictogramProps): React.ReactElement {
  const item = GHS_REGISTRY[code];
  const mergedStyle: React.CSSProperties = monochrome
    ? {
        ['--ghs-border' as string]: '#111111',
        ['--ghs-surface' as string]: '#ffffff',
        ['--ghs-ink' as string]: '#111111',
        ...style,
      }
    : { ...style };

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={item.viewBox}
      width={size}
      height={size}
      className={\`lc-ghs-pictogram\${className ? \` \${className}\` : ''}\`}
      style={mergedStyle}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : \`\${item.code} \${item.name[locale]}\`}
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      {...rest}
      dangerouslySetInnerHTML={{ __html: item.markup }}
    />
  );
}
`;

  await Promise.all([
    fs.writeFile(path.join(OUT_DIR, 'apparatus.tsx'), apparatusTsx, 'utf8'),
    fs.writeFile(path.join(OUT_DIR, 'ghs.tsx'), ghsTsx, 'utf8'),
    fs.writeFile(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8'),
  ]);

  console.log(`\nWrote apparatus.tsx (${apparatusAssets.length}), ghs.tsx (${ghsAssets.length}), and manifest.json.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
