import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const dist = path.resolve(process.env.LAB_CALC_WEB_ROOT || 'dist');
const origin = 'https://lab-calc.test';
const browser = await chromium.launch({ executablePath: process.env.LAB_CALC_CHROME });

async function assertFits(page, pane, label, checkFont) {
  await pane.waitFor();
  const width = page.viewportSize().width;
  const bounds = await pane.boundingBox();
  assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= width + 1, `${label}: panel fits viewport`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${label}: no document overflow`);
  if (checkFont) {
    assert.ok(await pane.locator('input:visible, select:visible, textarea:visible').evaluateAll((fields) => fields.every((field) => parseFloat(getComputedStyle(field).fontSize) >= 16)), `${label}: input is below 16px`);
  }
}

async function assertPendingLayout(page, label) {
  const tracks = () => page.locator('.topbar, .shell, .work, .mobile-nav').evaluateAll((nodes) =>
    nodes.map((element) => [element.offsetLeft, element.offsetTop, element.offsetWidth]));
  const before = await tracks();
  // Hold delivery of the real persistence completion event while observing the UI.
  await page.evaluate(() => {
    const prototype = IDBTransaction.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'oncomplete');
    Object.defineProperty(prototype, 'oncomplete', {
      ...descriptor,
      set(listener) {
        if (this.mode !== 'readwrite' || !this.objectStoreNames.contains('events')) {
          descriptor.set.call(this, listener);
          return;
        }
        Object.defineProperty(prototype, 'oncomplete', descriptor);
        descriptor.set.call(this, (event) => {
          window.releaseLabRecordWrite = () => listener.call(this, event);
        });
      },
    });
    document.querySelector('.work .lc-workbench-actions .lc-btn--primary').click();
  });
  const badge = page.locator('.topbar-actions > .topbar-save-status[role="status"]');
  await badge.waitFor({ timeout: 5000 });
  assert.deepEqual(await tracks(), before, `${label}: write status changes layout`);
  assert.equal(await badge.evaluate((node) => getComputedStyle(node).position), 'absolute', label);
  await page.waitForFunction(() => typeof window.releaseLabRecordWrite === 'function');
  await page.evaluate(() => window.releaseLabRecordWrite());
  await badge.waitFor({ state: 'hidden' });
}

async function assertSystemBack(page, panel, trigger, label) {
  await panel.waitFor();
  assert.ok(await panel.evaluate((node) => node.contains(document.activeElement)), `${label}: overlay initially owns focus`);
  await page.evaluate(() => history.back());
  await panel.waitFor({ state: 'hidden' });
  await page.waitForFunction((selector) => document.querySelector(selector) === document.activeElement, trigger);
}

async function assertPublicationDownload(page, capture) {
  const toolbar = page.locator('.work .lc-plot-toolbar').first();
  await toolbar.getByLabel('Journal figure preset').selectOption('nature-single');
  const svgEvent = page.waitForEvent('download', { timeout: 8000 });
  await toolbar.getByRole('button', { name: 'SVG', exact: true }).click();
  const svg = await svgEvent;
  const xml = await readFile(await svg.path(), 'utf8');
  assert.deepEqual([...xml.matchAll(/<g id="([^"]+)"/g)].map((match) => match[1]),
    ['background', 'grid', 'axes', 'reference-lines', 'data-series', 'annotations', 'legend']);
  assert.match(xml, /width="89mm" height="62mm"/);
  if (capture) await svg.saveAs(path.join(capture, 'publication-nature-single.svg'));
  for (const [dpi, width, height] of [[600, 2102, 1465], [300, 1051, 732]]) {
    await toolbar.getByLabel('PNG resolution').selectOption(String(dpi));
    const pngEvent = page.waitForEvent('download', { timeout: 8000 });
    await toolbar.getByRole('button', { name: 'PNG', exact: true }).click();
    const download = await pngEvent;
    assert.match(download.suggestedFilename(), new RegExp(`-${dpi}dpi\\.png$`));
    const png = await readFile(await download.path());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
    const density = Math.round(dpi / 0.0254);
    const densities = [];
    for (let offset = 8; offset + 12 <= png.length;) {
      const length = png.readUInt32BE(offset);
      const type = png.toString('ascii', offset + 4, offset + 8);
      if (type === 'pHYs') densities.push([png.readUInt32BE(offset + 8), png.readUInt32BE(offset + 12), png[offset + 16]]);
      offset += length + 12;
    }
    assert.deepEqual(densities, [[density, density, 1]]);
    if (capture) await download.saveAs(path.join(capture, `publication-nature-single-${dpi}dpi.png`));
    console.log(`Nature single column PNG: ${width}×${height} at ${dpi} DPI (${density} pixels/meter)`);
  }
}

async function assertGravimetricRecord(page, capture) {
  await page.goto(`${origin}/?tab=weigh`);
  await page.getByLabel('Target concentration (mol/L)', { exact: true }).fill('0.1');
  await page.getByLabel('Final volume (mL)', { exact: true }).fill('100');
  await page.getByRole('switch', { name: 'Recalculate from actual mass', exact: true }).click();
  await page.getByLabel('Actual balance reading (g)', { exact: true }).fill('0.7');
  await page.getByLabel('Reagent purity (%)', { exact: true }).fill('95');
  await page.getByText(/The original flask is too small/).waitFor();
  await page.getByRole('region', { name: 'Recalculate from actual mass' }).getByRole('button', { name: 'Keep final volume' }).click();
  await page.getByText(/From actual mass · 0.7 g · .* · 100 mL/).waitFor();
  await page.locator('.work .lc-workbench-actions .lc-btn--primary').first().click();
  const audit = page.locator('.work-history details').filter({ hasText: 'Planned vs actual' }).first();
  await audit.locator('summary').click();
  await audit.getByText(/Mass deviation .*fixed volume/).waitFor();
  await audit.locator('xpath=ancestor::div[contains(@class, "history-item")]').getByRole('button', { name: 'A4 preparation PDF', exact: true }).click();
  const sop = page.getByRole('dialog', { name: 'Preparation and SOP record', exact: true });
  await sop.getByText(/From actual mass · 0.7 g/).waitFor();
  const pdfEvent = page.waitForEvent('download', { timeout: 8000 });
  await sop.getByRole('button', { name: 'A4 preparation PDF', exact: true }).click();
  const pdf = await pdfEvent;
  assert.equal(await pdf.failure(), null);
  if (capture) await pdf.saveAs(path.join(capture, 'weigh-actual-preparation.pdf'));
  console.log('Weigh retarget: flask warning, locked volume, archived comparison and A4 PDF rendered');
}

async function assertWorkerTabs(page, capture) {
  const wait = async (channel) => {
    await page.waitForFunction((name) => window.calculationReplies.includes(name), channel, { timeout: 8000 });
    await page.locator('.work .lc-result').first().waitFor({ timeout: 8000 });
  };
  const run = () => page.locator('.work .lc-workbench-actions .lc-btn--primary').first().click();
  await page.goto(`${origin}/?tab=kinetics`);
  await wait('kinetics');
  await page.goto(`${origin}/?tab=reaction`);
  await page.locator('#rx-mode').selectOption('hrms');
  await wait('hrms');
  await page.goto(`${origin}/?tab=spectro`);
  await page.locator('#spectro-mode').selectOption('fourpl');
  await run();
  await wait('curveFit');
  await assertPublicationDownload(page, capture);
  await page.goto(`${origin}/?tab=uncertainty`);
  await page.locator('#unc-mode').selectOption('propagate');
  await page.locator('.work [role="switch"]').first().click();
  await run();
  await wait('monteCarlo');
  console.log('Real Worker results rendered for kinetics, hrms, curveFit and monteCarlo');
}

async function assertPlateStudio(page, capture, full) {
  await page.goto(`${origin}/?tab=series`);
  await page.getByRole('button', { name: 'Plate studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Plate studio', exact: true });
  await studio.getByRole('group', { name: '96-well plate map' }).waitFor();
  const download = async (label, filename) => {
    const pending = page.waitForEvent('download', { timeout: 8000 });
    await studio.getByRole('button', { name: label, exact: true }).click();
    const file = await pending;
    assert.equal(file.suggestedFilename(), filename);
    return file;
  };
  if (full) {
    const python = await download('Opentrons Python', 'lab_calc_plate.py');
    assert.match(await readFile(await python.path(), 'utf8'), /corning_96_wellplate_360ul_flat/);
    if (capture) await python.saveAs(path.join(capture, 'lab-calc-plate-96.py'));
  }
  await studio.getByRole('textbox', {name:'Final vol / well (µL)', exact:true}).fill('60');
  await studio.getByRole('button', { name: '384', exact: true }).click();
  const grid = studio.getByRole('group', { name: '384-well plate map' });
  await grid.waitFor();
  assert.equal(await grid.locator('[data-well]').count(), 384);
  await assertFits(page, studio, '384-well studio', !full);
  if (full) {
    const a1 = grid.getByRole('button', { name: /^A1 ·/ });
    await a1.focus();
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await grid.locator('[aria-pressed="true"]').count(), 2);
    await studio.locator('.lc-studio-inspector').getByText('Concentration at dialed volumes', { exact: false }).waitFor();
    const csv = await download('Opentrons CSV', 'transfer_map.csv');
    const rows = (await readFile(await csv.path(), 'utf8')).trimEnd().split('\r\n');
    assert.equal(rows[0], 'source_well,destination_well,transfer_volume_ul,reagent,concentration,unit');
    assert.equal(rows.length - 1, 30);
    const python = await download('Opentrons Python', 'lab_calc_plate.py');
    assert.match(await readFile(await python.path(), 'utf8'), /corning_384_wellplate_112ul_flat/);
    if (capture) {
      await csv.saveAs(path.join(capture, 'transfer_map.csv'));
      await python.saveAs(path.join(capture, 'lab-calc-plate-384.py'));
    }
    await studio.getByLabel('Pipette channels').selectOption('12');
    const trigger = studio.getByRole('button', { name: 'Multichannel bench guide' });
    await trigger.click();
    const guide = page.getByRole('dialog', { name: 'Multichannel bench guide' });
    const markedWell = guide.locator('[data-well]:has(.lc-studio-well-selection)');
    await markedWell.waitFor();
    const first = await markedWell.getAttribute('data-well');
    await page.keyboard.press('Space');
    await guide.locator(`[data-well]:not([data-well="${first}"]):has(.lc-studio-well-selection)`).waitFor();
    await page.keyboard.press('Escape');
    await guide.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate((button) => document.activeElement === button));
    console.log('Plate Studio: 96/384 wells, range selection, CSV, Python and keyboard-guided transfers');
  }
}

async function assertHardwareAndLabPacks(page, capture) {
  await page.goto(`${origin}/?tab=inventory`);
  await page.getByLabel('Name', { exact: true }).fill('Smoke sodium chloride');
  await page.getByLabel('Lot', { exact: true }).fill('LC-SMOKE-42');
  await page.getByLabel('Purity (%)', { exact: true }).fill('95');
  await page.getByRole('button', { name: 'Add to shelf', exact: true }).click();
  await page.getByText('Smoke sodium chloride', { exact: true }).waitFor();
  await page.goto(`${origin}/?tab=weigh`);
  await page.getByRole('button', { name: 'Scan reagent label', exact: true }).click();
  await page.getByLabel('Bottle ID, lot or name', { exact: true }).fill('LC-SMOKE-42');
  await page.getByRole('button', { name: 'Find reagent', exact: true }).click();
  assert.match(await page.locator('#weigh-shelf-picker').locator('option:checked').innerText(), /Smoke sodium chloride .*95%/);
  await page.getByRole('switch', { name: 'Recalculate from actual mass' }).click();
  await page.getByRole('button', { name: 'Serial instrument', exact: true }).click();
  await page.getByRole('button', { name: 'Run instrument demo', exact: true }).click();
  assert.equal(await page.getByLabel('Actual balance reading (g)', { exact: true }).inputValue(), '0.5142');
  await page.getByRole('button', { name: 'Save to lab records', exact: true }).click();
  const provenance = page.locator('.work-history summary').filter({ hasText: 'Instrument provenance' }).first();
  await provenance.click();
  await provenance.locator('..').getByText(/S S\s+0\.5142 g/).waitFor();

  await page.goto(`${origin}/?tab=dashboard`);
  await page.getByRole('button', { name: 'LabPack library', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'LabPack library', exact: true });
  const official = () => dialog.locator('.lc-labpack-card').filter({ hasText: 'HPLC mobile phases' })
    .getByRole('button', { name: 'Preview pack', exact: true }).click();
  const apply = dialog.getByRole('button', { name: 'Apply reviewed import', exact: true });
  await official();
  await dialog.getByText('SHA-256 verified', { exact: true }).waitFor();
  await apply.click();
  await dialog.getByText('Pack imported into the local ledger.', { exact: true }).waitFor();
  await official();
  await dialog.getByText('0 new · 4 unchanged · 0 conflicts', { exact: true }).waitFor();
  assert.ok(await apply.isDisabled());
  await dialog.getByRole('button', { name: 'Export team pack', exact: true }).click();
  await dialog.getByLabel('Pack name', { exact: true }).fill('HPLC handoff');
  await dialog.getByLabel('10 mM ammonium acetate in water', { exact: true }).check();
  const pending = page.waitForEvent('download', { timeout: 8000 });
  await dialog.getByRole('button', { name: 'Download sealed pack', exact: true }).click();
  const packDownload = await pending;
  const pack = JSON.parse(await readFile(await packDownload.path(), 'utf8'));
  assert.match(pack.integrity.digest, /^[0-9a-f]{64}$/);
  if (capture) await packDownload.saveAs(path.join(capture, 'hardware-probe.labpack.json'));
  await dialog.getByRole('button', { name: 'Import LabPack', exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'altered.labpack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...pack, payload: { ...pack.payload, name: 'Altered name' } })),
  });
  await dialog.getByText('The SHA-256 digest does not match the pack.', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Official packs', exact: true }).click();
  await dialog.locator('.lc-labpack-card').filter({ hasText: 'ELISA standards and buffers' })
    .getByRole('button', { name: 'Preview pack', exact: true }).click();
  await apply.click();
  await dialog.getByText('Pack imported into the local ledger.', { exact: true }).waitFor();
  await page.goto(`${origin}/?tab=series`);
  await page.getByLabel('Saved plate templates', { exact: true }).selectOption('labpack-plate:official-elisa-96');
  await page.getByRole('group', { name: '96-well plate map', exact: true }).waitFor();
  console.log('Hardware and LabPack: stable simulation with provenance, manual barcode match, verified import, repeat-skip, sealed export and tamper rejection');
}

async function instrumentChecks(page) {
  page.setDefaultTimeout(7000);
  const volume=page.locator('[data-pane="primary"] input[data-quantity="mL"]').first();
  await volume.fill('500 uL');
  await volume.press('Tab');
  assert.equal(await volume.inputValue(),'0.5');
  await volume.fill('5 g');
  await volume.press('Tab');
  assert.equal(await volume.inputValue(),'0.5');
  const pin=page.locator('.lc-result-actions button').first();
  await pin.click();
  await volume.fill('250 / 4');
  await volume.press('Tab');
  assert.equal(await volume.inputValue(),'62.5');
  await pin.click();
  await page.locator('.compare-dock em').first().waitFor();
  await page.locator('.compare-dock header button').last().click();
  await page.locator('.topbar [data-switch="glove"]').click();
  assert.ok((await pin.boundingBox()).height>=56);
  await page.locator('.topbar [data-switch="glove"]').click();
  await page.keyboard.press('Control+k');
  const search=page.locator('.quick-jump-input input');
  await search.fill('500 mL: 50 mM Tris + 150 mM NaCl');
  await page.locator('.pad-intent output').waitFor();
  await search.press('Enter');
  await page.locator('.pad-answer').first().waitFor();
  await page.keyboard.press('Control+Backslash');
  const right=page.locator('[data-pane="secondary"]');
  await right.locator('.lc-result').first().waitFor();
  await page.locator('.pad-answer').first().click();
  await page.locator('.token-menu button').filter({hasText:'Final volume'}).first().click();
  const out=right.locator('input[data-quantity="mL"]').first();
  assert.equal(await out.inputValue(),'500');
  const before=await page.locator('.pad-line').count();
  await right.locator('.lc-result-actions button').nth(1).click();
  await page.locator('.token-menu button').filter({hasText:'ChemPad'}).click();
  await page.waitForFunction(n=>document.querySelectorAll('.pad-line').length>n,before);
  await page.locator('.pad-tools button').first().click();
  await page.keyboard.press('Control+Backslash');
  await page.locator('.work-history .history-item').first().waitFor();
  console.log('v5: conversion, rollback, pin deltas, glove sizing, Ctrl+K, two-pane transfer and ledger passed');
}

try {
  for (const [width, height] of [[360, 800], [390, 844], [768, 1024], [844, 390], [1440, 1000]]) {
    if (process.env.LAB_CALC_INSTRUMENT_ONLY && width!==1440) continue;
    if (process.env.LAB_CALC_VIEWPORT && width!==Number(process.env.LAB_CALC_VIEWPORT)) continue;
    const context = await browser.newContext({
      viewport: { width, height }, isMobile: width < 1024, hasTouch: width < 1024,
      reducedMotion: width === 844 ? 'no-preference' : 'reduce', serviceWorkers: 'block',
    });
    try {
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const file = path.resolve(dist, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(dist + path.sep) || !existsSync(file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: file });
      });
      await context.addInitScript(() => {
        localStorage.setItem('lab-calc.preferences.v3', JSON.stringify({ locale: 'en', disclaimerAccepted: true }));
        const animate = Element.prototype.animate;
        window.railMotion = [];
        window.calculationReplies = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (message, ...args) {
          this.addEventListener('message', (event) => {
            if (event.data.id === message.id && event.data.ok) window.calculationReplies.push(event.data.channel);
          }, { once: true });
          return send.call(this, message, ...args);
        };
        Element.prototype.animate = function (keyframes, options) {
          const player = animate.call(this, keyframes, options);
          if (this.matches('.rail .lc-active-indicator')) {
            const { duration, easing } = player.effect.getTiming();
            window.railMotion.push({ duration, easing, properties: keyframes.map(Object.keys) });
          }
          return player;
        };
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
      await page.goto(`${origin}/?tab=weigh`);
      if(process.env.LAB_CALC_INSTRUMENT_ONLY){
        await instrumentChecks(page);
        assert.deepEqual(errors,[]);
        continue;
      }
      const field = page.locator('.work input:visible').first();
      await field.waitFor();
      const layout = await page.evaluate(() => {
        const rect = (element) => element.getBoundingClientRect().toJSON();
        const visible = (element) => element.getClientRects().length > 0;
        return {
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
          topbar: rect(document.querySelector('.topbar')),
          search: rect(document.querySelector('.topbar-search')),
          topbarActions: [...document.querySelectorAll('.topbar-actions button.control')].filter(visible).map(rect),
          navigation: [...document.querySelectorAll('.rail, .mobile-nav')].filter(visible).map((node) => node.className),
          buttons: [...document.querySelectorAll('.mobile-nav button')].filter(visible).map(rect),
          inputs: [...document.querySelectorAll('input, select, textarea')].filter(visible).map((node) => parseFloat(getComputedStyle(node).fontSize)),
        };
      });
      const label = `${width}×${height}`;
      assert.equal(layout.client, width, label);
      assert.ok(layout.scroll <= width, `${label}: document overflow`);
      assert.equal(layout.navigation.length, 1, `${label}: one primary navigation`);
      assert.ok(layout.inputs.length, `${label}: calculator inputs rendered`);
      if (width >= 768) {
        assert.ok(Math.abs((layout.search.x + layout.search.width / 2) - (layout.topbar.x + layout.topbar.width / 2)) <= 1,
          `${label}: the search capsule is centered`);
      }
      if (width < 1024) {
        assert.ok(layout.inputs.every((size) => size >= 16), `${label}: input size ${layout.inputs}`);
      }
      if (width < 768) {
        assert.equal(layout.navigation[0], 'mobile-nav', label);
        assert.ok(layout.topbar.height <= 52, `${label}: multi-line top bar (${layout.topbar.height}px)`);
        assert.equal(await page.locator('.topbar [data-switch="glove"]:visible').count(), 1, label);
        assert.equal(layout.topbarActions.length, 6, `${label}: compact header keeps all controls`);
        assert.ok(layout.topbarActions.every((box) => box.x >= 0 && box.right <= width && box.y >= layout.topbar.y && box.bottom <= layout.topbar.bottom), `${label}: header controls fit in one row`);
        assert.equal(layout.buttons.length, 6, label);
        const row = layout.buttons[0].y;
        assert.ok(layout.buttons.every((box) => box.y === row && box.x >= 0 && box.right <= width && box.bottom <= height && box.height >= 44), `${label}: bottom nav row ${JSON.stringify(layout.buttons)}`);
        const more = page.locator('.mobile-nav button[aria-expanded]');
        await more.click();
        const sheet = page.locator('.nav-sheet');
        await sheet.waitFor();
        const painting = await sheet.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const target = document.elementFromPoint(box.x + box.width / 2, box.bottom - 5);
          return { hit: element.contains(target), target: target?.className, overflowY: getComputedStyle(document.documentElement).overflowY, bottom: box.bottom };
        });
        assert.ok(painting.hit && painting.overflowY === 'hidden', `${label}: sheet paints above bottom nav and locks scroll (${JSON.stringify(painting)})`);
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });

        await more.click();
        await assertSystemBack(page, sheet, '.mobile-nav button[aria-expanded]', label);
        await more.click();
        await sheet.getByRole('button', { name: 'Edit bar' }).click();
        await assertSystemBack(page, page.locator('.nav-editor[role="dialog"]'), '.mobile-nav button[aria-expanded]', label);

        await page.locator('.mobile-history-toggle').click();
        const history = page.locator('.work-history[data-mobile-open]');
        await assertSystemBack(page, history, '.mobile-history-toggle', label);

        await field.focus();
        await page.evaluate(() => {
          const viewport = window.visualViewport;
          const smallerHeight = viewport.height - 220;
          Object.defineProperty(viewport, 'height', { configurable: true, value: smallerHeight });
          viewport.dispatchEvent(new Event('resize'));
        });
        assert.equal(await page.locator('.mobile-nav').evaluate((node) => getComputedStyle(node).visibility), 'hidden', `${label}: visual viewport keyboard`);
        await page.evaluate(() => {
          delete window.visualViewport.height;
          window.visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.setViewportSize({ width, height: height - 220 });
        await page.waitForFunction(() => document.documentElement.hasAttribute('data-keyboard-open'));
        await page.setViewportSize({ width, height });
        await page.waitForFunction(() => !document.documentElement.hasAttribute('data-keyboard-open'));
        assert.equal(await page.locator('.mobile-nav').evaluate((node) => getComputedStyle(node).visibility), 'visible', `${label}: bottom nav restored`);
      } else {
        assert.ok(layout.navigation[0].split(' ').includes('rail'), label);
        const columns = await page.locator('.split').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
        assert.equal(columns, width < 1024 ? 1 : 2, `${label}: history track follows the viewport contract`);
      }
      await assertPendingLayout(page, label);
      if (width === 360 || width >= 1024) {
        const bench = page.locator('.work > .lc-workbench[data-has-output="true"]').first();
        await bench.waitFor();
        const computed = await bench.evaluate((node) => ({
          columns: getComputedStyle(node).gridTemplateColumns.split(' ').length,
          resultPosition: getComputedStyle(node.querySelector('.lc-workbench-output')).position,
        }));
        assert.equal(computed.columns, width >= 1024 ? 2 : 1, `${label}: workbench container query is reachable`);
        assert.equal(computed.resultPosition, width >= 1024 ? 'sticky' : 'static', `${label}: result follows the container query`);
      }
      if (width < 768) {
        await page.locator('.lc-result-primary').first().waitFor();
        await page.evaluate(() => {
          // Leave sufficient scrolling room to move the main reading fully offscreen.
          document.querySelector('.footer').style.marginBottom = '100dvh';
          window.scrollBy(0, document.querySelector('.lc-result-primary').getBoundingClientRect().bottom + 8);
        });
        const readout = page.locator('.lc-compact-readout:visible').first();
        await readout.waitFor();
        const box = await readout.boundingBox();
        const header = await page.locator('.topbar').boundingBox();
        assert.ok(box.y >= header.y + header.height && box.x >= 0 && box.x + box.width <= width, `${label}: compact readout clear of top bar`);
      } else {
        await page.locator('.rail button[title="Dilute"]').click();
        await page.locator('.rail button[title="Dilute"][aria-current="page"]').waitFor();
        const motion = await page.evaluate(() => window.railMotion.at(-1));
        if (width === 844) {
          assert.equal(motion?.duration, 220, `${label}: CSS time converts to WAAPI milliseconds`);
          assert.match(motion.easing, /^linear\(/);
          assert.deepEqual(motion.properties, [['transform'], ['transform']]);
        } else {
          assert.equal(motion, undefined, `${label}: reduced motion skips the spatial animation`);
        }
      }
      await page.goto(`${origin}/?tab=dashboard`);
      await assertFits(page, page.locator('.moat-launch'), `${label} Dashboard`, width < 1024);
      const dashboard = await page.locator('.dash-card').boundingBox();
      const cockpit = await page.locator('.dash-cockpit').boundingBox();
      assert.ok(dashboard.y + dashboard.height - cockpit.y - cockpit.height < 50, `${label}: Dashboard follows content height`);
      const cells = await page.locator('.dash-cell').evaluateAll((nodes) =>
        nodes.map((node) => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]));
      assert.equal(cells.length, 4, label);
      assert.equal(new Set(cells.map(([left]) => left)).size, width < 768 ? 1 : 2, `${label}: cockpit columns`);
      if (width >= 768) {
        assert.equal(new Set(cells.map((cell) => cell[3])).size, 1, `${label}: cockpit rows have equal height`);
      }
      const capture = process.env.LAB_CALC_CAPTURE_DIR;
      if (capture && width === 1440) await page.screenshot({ path: path.join(capture, 'dashboard-1440.png'), animations: 'disabled' });
      await page.getByRole('button', { name: 'Recipe library', exact: true }).click();
      const library = page.getByRole('region', { name: 'Recipe library', exact: true });
      await library.getByLabel('Template', { exact: true }).selectOption('pbs_10x');
      const volume = library.getByLabel('Final volume', { exact: true });
      await volume.fill('50');
      await library.getByRole('button', { name: '5×', exact: true }).click();
      assert.equal(await volume.inputValue(), '250', `${label}: apply a recipe multiplier`);
      await library.getByRole('button', { name: '1×', exact: true }).click();
      assert.equal(await volume.inputValue(), '50', `${label}: restore the entered recipe volume`);
      await volume.fill('2500');
      await library.getByRole('button', { name: 'Save to library', exact: true }).click();
      await library.getByText('Recipe saved', { exact: true }).waitFor();
      await assertFits(page, library, `${label} recipe library`, width < 1024);
      if (width === 1440) {
        await library.getByRole('button', { name: 'Save', exact: true }).click();
        await page.locator('.work-history .history-item').filter({ hasText: 'PBS' }).first().waitFor();
        await library.getByRole('button', { name: 'Bottle label', exact: true }).click();
        await page.locator('.bottle-label-modal svg[role="img"]').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('.bottle-label-modal').waitFor({ state: 'hidden' });
        await library.getByRole('button', { name: 'A4 preparation PDF', exact: true }).click();
        const sop = page.getByRole('dialog', { name: 'Preparation and SOP record', exact: true });
        await sop.waitFor();
        const download = page.waitForEvent('download');
        await sop.getByRole('button', { name: 'A4 preparation PDF', exact: true }).click();
        const pdf = await download;
        assert.equal(await pdf.failure(), null);
        if (capture) await pdf.saveAs(path.join(capture, 'recipe-preparation.pdf'));
      }

      await page.goto(`${origin}/?tab=convert`);
      await page.getByRole('button', { name: 'RPM ↔ RCF', exact: true }).click();
      const rotor = page.locator('.moat-library[aria-label="RPM ↔ RCF"]');
      await assertFits(page, rotor, `${label} centrifuge`, width < 1024);
      await rotor.getByText('Model and references', { exact: true }).click();
      await rotor.getByText('RCF = 1.118 × 10⁻⁵ r(cm) RPM²', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Normality ↔ Molarity', exact: true }).click();
      await assertFits(page, page.locator('.moat-library[aria-label="Normality ↔ Molarity"]'), `${label} normality`, width < 1024);

      await page.locator('.topbar button[aria-haspopup="dialog"]').last().click();
      const settings = page.locator('.settings-menu');
      await assertSystemBack(page, settings, '.settings-wrap > button', label);
      await page.locator('.settings-wrap > button').click();
      await settings.getByText('Local scientific self-check', { exact: true }).click();
      await settings.getByRole('button', { name: 'Run local scientific self-check', exact: true }).click();
      await settings.getByText(/SHA-256 [a-f0-9]{64}/).waitFor();
      const certificate = await settings.locator('.moat-report').innerText();
      assert.equal(certificate.split('\n').filter((line) => line.startsWith('PASS ·')).length, 8, `${label} scientific self-check`);
      await assertFits(page, settings, `${label} settings`, width < 1024);
      if (width === 1440) {
        await assertGravimetricRecord(page, capture);
        await assertWorkerTabs(page, capture);
        await assertPlateStudio(page, capture, true);
        await assertHardwareAndLabPacks(page, capture);
      }
      if (width === 390) await assertPlateStudio(page, capture, false);
      assert.deepEqual(errors, [], label);
      console.log(`${label} passed`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
