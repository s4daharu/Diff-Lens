import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const port = Number(process.env.DIFFLENS_TEST_PORT ?? 4178);
const url = `http://localhost:${port}/`;
const server = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort',
], { stdio: 'ignore' });
let browser;
try {
  for (let attempt = 0; ; attempt += 1) {
    try { if ((await fetch(url)).ok) break; } catch { /* preview starting */ }
    if (attempt === 40) throw new Error('preview server did not start');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const cases = [
    { width: 1440, height: 900, theme: 'light', modal: false },
    { width: 1024, height: 768, theme: 'dark', modal: true },
    { width: 720, height: 450, theme: 'light', modal: true },
  ];
  for (const { width, height, theme, modal } of cases) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const original = page.getByRole('textbox', { name: 'Original text', exact: true });
    const changed = page.getByRole('textbox', { name: 'Changed text', exact: true });
    await original.fill('Delivery window\nSchedule: Thursday\nOwner: Support');
    await changed.fill('Delivery window\nSchedule: Friday\nOwner: Support');
    const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.ok(await fit(), 'source entry must fit');
    if (width >= 1024) {
      const a = await original.boundingBox();
      const b = await changed.boundingBox();
      assert.ok(a && b && b.x > a.x && Math.abs(a.width - b.width) <= 4, 'sources use equal desktop columns');
    }
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    const next = page.getByRole('button', { name: 'Next change', exact: true });
    await next.click();
    await page.locator('.diff-row--active').first().waitFor();
    assert.ok(await fit(), 'result must fit');
    if (width >= 1024) {
      assert.equal(await page.getByRole('tab', { name: 'Side by side', exact: true }).getAttribute('aria-selected'), 'true');
    }
    const details = page.getByRole('button', { name: 'Diff details', exact: true });
    assert.equal(await details.getAttribute('aria-expanded'), 'false', 'rail starts closed');
    await details.click();
    if (modal) {
      const dialog = page.getByRole('dialog', { name: 'Diff details', exact: true });
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    } else {
      await page.locator('.workspace--sidebar-open .diff-sidebar').waitFor();
      assert.ok(await page.locator('.diff-sidebar').evaluate(node => node.contains(document.activeElement)),
        'opening the desktop rail moves keyboard focus inside');
      await details.click();
    }
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Diff details');
    const filters = page.getByRole('button', { name: 'Comparison filters', exact: true });
    await filters.click();
    const panel = page.getByRole('dialog', { name: 'Comparison filters', exact: true });
    await panel.getByRole('button', { name: '+ Add rule', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Ignore rule 1 pattern');
    await page.keyboard.type('zzz');
    assert.equal(await panel.getByRole('switch', { name: 'Enable ignore rule 1' }).isChecked(), true,
      'a new rule works as soon as it has a pattern');
    await panel.getByRole('button', { name: 'Remove ignore rule 1' }).click();
    await panel.getByRole('button', { name: 'Dates', exact: true }).click();
    assert.equal(await panel.getByRole('button', { name: 'Dates', exact: true }).isDisabled(), true);
    await panel.getByRole('button', { name: 'Turn all off' }).click();
    assert.equal(await panel.getByLabel('Ignore rule 1 pattern').count(), 1, 'turning filters off keeps written rules');
    await panel.getByRole('button', { name: 'Remove ignore rule 1' }).click();
    assert.ok(await panel.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    }), 'the filter panel stays on screen');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Comparison filters');
    assert.deepEqual(errors, []);
    console.log(`Proof Desk layout and focus passed: ${width}×${height} ${theme}`);
    await context.close();
  }
  const sampleContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sample = await sampleContext.newPage();
  await sample.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(...args) {
        if (window.__holdDeskSample && !window.__releaseDeskSample) {
          window.__releaseDeskSample = () => super.postMessage(...args);
          return;
        }
        super.postMessage(...args);
      }
    };
  });
  await sample.goto(url);
  await sample.getByRole('textbox', { name: 'Original text', exact: true }).fill('old workspace');
  await sample.getByRole('textbox', { name: 'Changed text', exact: true }).fill('current-workspace-only');
  await sample.getByRole('button', { name: 'Compare', exact: true }).click();
  await sample.locator('.diff-view .cell__text').filter({ hasText: 'current-workspace-only' }).waitFor();
  await sample.evaluate(() => { window.__holdDeskSample = true; });
  const quickSample = async () => {
    await sample.getByRole('button', { name: 'Samples', exact: true }).click();
    await sample.getByRole('button', { name: 'Try with sample text', exact: true }).click();
    await sample.getByRole('button', { name: 'Discard and continue', exact: true }).click();
  };
  await quickSample();
  await sample.waitForFunction(() => typeof window.__releaseDeskSample === 'function');
  assert.equal(await sample.locator('.diff-view').count(), 0, 'old rows and copy actions retire before sample result');
  await sample.getByText('Comparing sources…', { exact: true }).waitFor();
  await sample.evaluate(() => {
    window.__holdDeskSample = false;
    window.__releaseDeskSample();
  });
  await sample.locator('.diff-view .diff-row').first().waitFor();
  await quickSample();
  await sample.locator('.diff-view .diff-row').first().waitFor();
  assert.equal(await sample.locator('.diff-view').getByText('current-workspace-only', { exact: true }).count(), 0);
  console.log('Proof Desk quick sample retires old result and reloads identically');
  await sampleContext.close();

  const startContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const start = await startContext.newPage();
  await start.goto(url);
  const startOriginal = start.getByRole('textbox', { name: 'Original text', exact: true });
  const startChanged = start.getByRole('textbox', { name: 'Changed text', exact: true });
  await startOriginal.fill('one');
  await startOriginal.press('Control+Enter');
  assert.equal(await start.locator('.main--workspace').count(), 0, 'the shortcut waits for both sources');
  await startChanged.fill('two');
  await startChanged.press('Control+Enter');
  await start.locator('.diff-view .diff-row').first().waitFor();
  await start.getByRole('img', { name: '0 added, 0 removed, 1 changed', exact: true }).waitFor();
  await startContext.close();

  const exampleContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const example = await exampleContext.newPage();
  await example.goto(url);
  await example.getByRole('region', { name: 'Or try an example' })
    .getByRole('button', { name: /^SQL Migration/ }).click();
  await example.locator('.diff-view .diff-row').first().waitFor();
  // One frame around the whole selected change, with its own colors intact.
  await example.getByRole('button', { name: 'Next change', exact: true }).click();
  const heights = await example.locator('.diff-row:not(.diff-row--gap)')
    .evaluateAll(rows => [...new Set(rows.map(row => row.getBoundingClientRect().height))]);
  assert.deepEqual(heights, [22], 'desktop rows share one height, matching the virtual estimate');
  await exampleContext.close();

  const scrollContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const scroll = await scrollContext.newPage();
  await scroll.goto(url);
  const lines = Array.from({ length: 900 }, (_, i) => i % 150 === 120 ? `long ${i} ${'wide '.repeat(60)}end` : `row ${i}`);
  await scroll.getByRole('textbox', { name: 'Original text', exact: true }).fill(lines.join('\n'));
  await scroll.getByRole('textbox', { name: 'Changed text', exact: true })
    .fill(lines.map((line, i) => i % 40 === 5 ? `${line} edited` : line).join('\n'));
  await scroll.getByRole('button', { name: 'Compare', exact: true }).click();
  await scroll.locator('.diff-view[data-virtualized="true"]').waitFor();
  for (const mode of ['Side by side', 'Unified']) {
    await scroll.getByRole('tab', { name: mode, exact: true }).click();
    const layouts = await scroll.locator('.diff-scroll').evaluate(async scroller => {
      const seen = new Set();
      for (let top = 0; top < scroller.scrollHeight; top += 700) {
        scroller.scrollTop = top;
        for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
        const row = scroller.querySelector('.diff-row').getBoundingClientRect();
        const second = scroller.querySelectorAll('.diff-row')[8].querySelectorAll('.ln')[1].getBoundingClientRect();
        seen.add([row.left, row.width, second.left, scroller.scrollWidth].join());
      }
      return [...seen];
    });
    assert.equal(layouts.length, 1, `${mode}: vertical scrolling must not move the columns: ${layouts.join(' | ')}`);
    const end = await scroll.locator('.diff-scroll').evaluate(async scroller => {
      scroller.scrollTop = 120 * 22 - 200;
      scroller.scrollLeft = scroller.scrollWidth;
      for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
      const cell = [...scroller.querySelectorAll('.group-cell')].find(node => node.textContent.startsWith('long 120'));
      const range = document.createRange();
      range.selectNodeContents(cell.querySelector('.cell__text'));
      return { text: range.getBoundingClientRect().right, column: cell.getBoundingClientRect().right,
        rowLeft: cell.closest('.diff-row').getBoundingClientRect().left - scroller.getBoundingClientRect().left };
    });
    assert.ok(end.text <= end.column && end.rowLeft === 0, `${mode}: the end of the longest line is reachable ${JSON.stringify(end)}`);
    await scroll.locator('.diff-scroll').evaluate(scroller => { scroller.scrollLeft = 0; });
  }
  await scrollContext.close();
  console.log('Proof Desk keyboard compare, examples and even row rhythm passed');
} finally {
  await browser?.close();
  server.kill();
}
