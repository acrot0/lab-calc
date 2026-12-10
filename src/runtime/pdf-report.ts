import { canonicalizeJcs, sha256Hex } from './ledger';
import { recipeShareLink } from './share-recipe';
import { recipeQr } from './recipe-qr';
import { svgMarkupToPngBlob } from './svg-raster';
import { GHS_CODES, GHS_REGISTRY } from '../ui/assets/ghs';
import { fieldLabel } from '../ui/field-labels.mjs';
import { procedureFor } from '../ui/procedure.mjs';
import { gravimetricAuditLines } from '../ui/gravimetric-audit.mjs';

type ReportSections = {
  title: string; inputs: string; outputs: string; checks: string; hazards: string; hazardsUnmarked: string;
};

type Entry = {
  kind: string; at?: string; summary?: string; id?: string; inputs: Record<string, unknown>;
  outputs?: Record<string, unknown>; meta?: Record<string, unknown>; stockUsage?: unknown;
};

const WIDTH = 595.28;
const HEIGHT = 841.89;
const LEFT = 40;
const LINE = 17;
const BODY_END = 710;
const INK = 'rgb(27, 37, 48)';
const MUTED = 'rgb(74, 89, 105)';
const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", system-ui, sans-serif';

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const token of paragraph.match(/\S+\s*|\s+/gu) ?? ['']) {
      if (ctx.measureText(line + token).width <= width) { line += token; continue; }
      if (line) lines.push(line.trimEnd());
      line = '';
      for (const glyph of token) {
        if (ctx.measureText(line + glyph).width > width) { lines.push(line.trimEnd()); line = ''; }
        line += glyph;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export async function makeSopPdf(entry: Entry, locale: 'en' | 'zh', sections: ReportSections, selectedHazards: readonly string[] = []): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import('pdf-lib');
  if (typeof document === 'undefined') throw new Error('A browser canvas is required for the preparation report');
  await document.fonts?.ready;
  const copy = JSON.parse(JSON.stringify(entry)) as Entry;
  const hazards = GHS_CODES.filter((code) => selectedHazards.includes(code));
  const digest = (await sha256Hex(canonicalizeJcs({ record: copy, hazards }))).slice(0, 16);
  const pdf = await PDFDocument.create();
  pdf.setTitle(sections.title);
  pdf.setSubject(`ALCOA+ SHA-256 ${digest}`);
  pdf.setKeywords(['Lab Calc', 'SOP', hazards.length ? sections.hazards : sections.hazardsUnmarked, ...hazards]);
  const canvas = document.createElement('canvas');
  const density = 2.65;
  canvas.width = Math.ceil(WIDTH * density);
  canvas.height = Math.ceil(HEIGHT * density);
  const drawing = canvas.getContext('2d');
  if (!drawing) throw new Error('The preparation report canvas is unavailable');
  const ctx = drawing;
  ctx.scale(density, density);
  let y = 0;
  let pageNumber = 0;

  function resetPage() {
    pageNumber++;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = INK;
    ctx.font = `600 21px ${FONT}`;
    ctx.fillText(sections.title, LEFT, 50);
    ctx.fillStyle = MUTED;
    ctx.font = `11px ${FONT}`;
    ctx.fillText(`Lab Calc · ${pageNumber}`, LEFT, 73);
    ctx.fillText(`ALCOA+ SHA-256 ${digest}`, LEFT, 804);
    y = 100;
  }

  async function capture() {
    const png = await pdf.embedPng(canvas.toDataURL('image/png'));
    const page = pdf.addPage([WIDTH, HEIGHT]);
    page.drawImage(png, { x: 0, y: 0, width: WIDTH, height: HEIGHT });
    return page;
  }

  async function write(value: string, heading = false) {
    ctx.font = `${heading ? '600 13px' : '11px'} ${FONT}`;
    for (const line of wrap(ctx, value, WIDTH - LEFT * 2)) {
      if (y > BODY_END) { await capture(); resetPage(); ctx.font = `${heading ? '600 13px' : '11px'} ${FONT}`; }
      ctx.fillStyle = heading ? INK : MUTED;
      ctx.fillText(line, LEFT, y);
      y += LINE;
    }
    if (heading) y += 3;
  }

  async function table(title: string, data: Record<string, unknown>) {
    await write(title, true);
    for (const [key, value] of Object.entries(data)) {
      const shown = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '—');
      await write(`${fieldLabel(key, locale)}  ${shown}`);
    }
    y += 8;
  }

  resetPage();
  if (copy.summary) await write(copy.summary, true);
  await write(copy.at ?? '—');
  const scalableRecipe = copy.kind === 'benchRecipe';
  if (scalableRecipe) {
    await table(sections.inputs, { name: copy.inputs.name, targetVolumeMl: copy.inputs.targetVolumeMl, ...copy.meta });
    await write(sections.outputs, true);
    const amounts = Array.isArray(copy.outputs?.components) ? copy.outputs.components : [];
    for (const row of amounts) {
      if (typeof row?.name === 'string' && Number.isFinite(row.amount) && ['g', 'mL'].includes(row.unit)) {
        await write(`${row.name}  ${row.amount} ${row.unit}`);
      }
    }
    if (typeof copy.outputs?.solventMl === 'number') {
      await write(`${locale === 'zh' ? '预计溶剂余量' : 'Estimated solvent remainder'}  ${copy.outputs.solventMl} mL`);
    }
  } else {
    await table(sections.inputs, { ...copy.inputs, ...copy.meta });
    const { gravimetricAudit, ...outputs } = copy.outputs ?? {};
    if ((copy.kind === 'stockFromSolid' || copy.kind === 'massForMolarity') && typeof outputs.actualMassG === 'number') {
      const { actualMassG: purityAdjustedPlan, ...remaining } = outputs;
      await table(sections.outputs, remaining);
      await write(`${locale === 'zh' ? '纯度修正后的计划称量' : 'Purity-adjusted planned mass'}  ${purityAdjustedPlan} g`);
    } else await table(sections.outputs, outputs);
    const audit = gravimetricAuditLines(gravimetricAudit, locale);
    if (audit.length) {
      await write(locale === 'zh' ? '计划与实称' : 'Planned vs actual', true);
      for (const line of audit) await write(line);
      y += 8;
    }
  }
  await write(sections.checks, true);
  const steps = scalableRecipe && Array.isArray(copy.outputs?.steps) ? copy.outputs.steps : procedureFor(copy, locale)?.steps ?? [];
  for (const step of steps) if (typeof step === 'string') await write(`□  ${step}`);
  const mixRows = copy.outputs?.rows;
  if (copy.kind === 'lab' && copy.inputs.mode === 'mix' && Array.isArray(mixRows)) {
    const checked = Array.isArray(copy.outputs?.checkedRows) ? copy.outputs.checkedRows : [];
    for (const [index, row] of mixRows.entries()) if (row?.total > 0) {
      await write(`${checked.includes(index) ? '☑' : '□'}  ${row.name || '—'}  ${row.total} µL`);
    }
  }
  await write(sections.hazards, true);
  if (!hazards.length) await write(sections.hazardsUnmarked);
  const last = await capture();

  last.drawText('GHS', { x: LEFT, y: 87, size: 10 });
  for (const [index, code] of hazards.entries()) {
    const asset = GHS_REGISTRY[code];
    const body = asset.markup.replaceAll(/var\(--ghs-([\w-]+), ([^)]+)\)/g, '$2');
    const raster = await svgMarkupToPngBlob(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="${asset.viewBox}">${body}</svg>`);
    if (raster) {
      const icon = await pdf.embedPng(await raster.arrayBuffer());
      last.drawImage(icon, { x: LEFT + index * 37, y: 47, width: 31, height: 31 });
    }
  }
  const share = recipeShareLink(copy);
  const qr = await recipeQr(share ?? `LC1|ALCOA+${digest}`);
  last.drawSvgPath(qr.path, { x: WIDTH - LEFT - 80, y: 117, scale: 80 / qr.size, color: rgb(0, 0, 0) });
  return pdf.save();

}
