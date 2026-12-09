import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const dist = path.resolve(process.env.LAB_CALC_WEB_ROOT || 'dist');
const origin = 'https://lab-calc.test';
const browser = await chromium.launch({ executablePath: process.env.LAB_CALC_CHROME });

try {
  for (const [width, height] of [[360, 800], [390, 844], [768, 1024], [844, 390], [1440, 1000]]) {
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
      const field = page.locator('.work input:visible').first();
      await field.waitFor();
      const layout = await page.evaluate(() => {
        const rect = (element) => element.getBoundingClientRect().toJSON();
        const visible = (element) => element.getClientRects().length > 0;
        return {
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
          topbar: rect(document.querySelector('.topbar')),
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
      if (width < 1024) {
        assert.ok(layout.inputs.every((size) => size >= 16), `${label}: input size ${layout.inputs}`);
      }
      if (width < 768) {
        assert.equal(layout.navigation[0], 'mobile-nav', label);
        assert.ok(layout.topbar.height <= 52, `${label}: multi-line top bar (${layout.topbar.height}px)`);
        assert.equal(layout.topbarActions.length, 5, `${label}: compact header keeps all controls`);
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

        await page.locator('.mobile-history-toggle').click();
        const history = page.locator('.work-history[data-mobile-open]');
        await history.waitFor();
        await page.keyboard.press('Escape');
        await history.waitFor({ state: 'hidden' });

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
      await page.locator('.work button.primary').first().click();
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
          assert.equal(motion?.duration, 200, `${label}: CSS time converts to WAAPI milliseconds`);
          assert.match(motion.easing, /^linear\(/);
          assert.deepEqual(motion.properties, [['transform'], ['transform']]);
        } else {
          assert.equal(motion, undefined, `${label}: reduced motion skips the spatial animation`);
        }
      }
      assert.deepEqual(errors, [], label);
      console.log(`${label} passed`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
