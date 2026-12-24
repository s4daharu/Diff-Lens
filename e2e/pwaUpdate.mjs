import assert from 'node:assert/strict';
import { appendFile, cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';

const dist = resolve('dist');
const scope = '/Diff-Lens/';
const contentTypes = {
  html: 'text/html', js: 'application/javascript', css: 'text/css',
  wasm: 'application/wasm', png: 'image/png', svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json',
};
// Model a new deployment using the real build generator and one changed static file.
const { emitOfflineWorker } = await tsImport('../pwa/buildWorker.ts', import.meta.url);
const second = await mkdtemp(resolve(tmpdir(), 'difflens-pwa-v2-'));
await cp(dist, second, { recursive: true });
await appendFile(resolve(second, 'index.html'), '\n<!-- PWA update test generation 2 -->\n');
const bundleFiles = await readdir(resolve(second, 'assets'), { recursive: true });
await emitOfflineWorker(second, [
  'index.html',
  ...bundleFiles.filter(path => !bundleFiles.some(other => other.startsWith(path + sep)))
    .map(path => 'assets/' + path.split(sep).join('/')),
], resolve('pwa/sw.template.js'));
let generation = 1;
let mixRelease = false;

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/probe') {
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    response.end('<!doctype html><title>Outside app scope</title>');
    return;
  }
  const relative = path.startsWith(scope) ? path.slice(scope.length) || 'index.html' : '';
  const version = generation;
  const root = version === 1 ? dist : second;
  const file = resolve(root, relative);
  if (!relative || !file.startsWith(root + sep)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(mixRelease && version === 2 && relative === 'index.html'
      ? resolve(dist, relative) : file);
    response.writeHead(200, {
      'Content-Type': contentTypes[relative.split('.').at(-1)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-DiffLens-Test-Generation': String(version),
    });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
// waitForFunction treats an async predicate's Promise as immediately truthy.
async function waitFor(check, label) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + label);
}

const origin = `http://127.0.0.1:${server.address().port}`;
const appUrl = origin + scope;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  const context = await browser.newContext();
  const app = await context.newPage();
  await app.goto(appUrl);
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const original = app.getByRole('textbox', { name: 'Original text' });
  await original.fill('Unsaved local draft while a new app version waits');

  let navigations = 0;
  app.on('framenavigated', frame => { if (frame === app.mainFrame()) navigations++; });
  const firstCache = await app.evaluate(async () => {
    await caches.open('independent-project-cache');
    const [appCache] = (await caches.keys()).filter(key => key !== 'independent-project-cache');
    return appCache;
  });
  assert.ok(firstCache);

  // A deployment race can expose the next worker before a same-name asset.
  // Its integrity check must refuse the mixed generation and keep V1 usable.
  generation = 2;
  mixRelease = true;
  const failedState = await app.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const ended = new Promise(resolve => {
      const timeout = setTimeout(() => resolve('timed out'), 10_000);
      const finish = (state) => { clearTimeout(timeout); resolve(state); };
      registration.addEventListener('updatefound', () => {
        const candidate = registration.installing;
        if (!candidate) return finish('missing');
        const settle = () => {
          if (['redundant', 'installed'].includes(candidate.state)) finish(candidate.state);
        };
        candidate.addEventListener('statechange', settle);
        settle();
      }, { once: true });
    });
    await registration.update();
    return ended;
  });
  assert.equal(failedState, 'redundant');
  await waitFor(() => app.evaluate(async first => (await caches.keys()).sort().join('|') ===
    [first, 'independent-project-cache'].sort().join('|'), firstCache), 'discard of the incomplete cache');
  assert.equal(await original.inputValue(), 'Unsaved local draft while a new app version waits');

  mixRelease = false;
  await app.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await waitFor(() => app.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), 'the new worker to wait');
  assert.equal(navigations, 0, 'a waiting update must not reload the old client');
  assert.equal(await original.inputValue(), 'Unsaved local draft while a new app version waits');

  const outside = await context.newPage();
  await outside.goto(origin + '/probe');
  await app.close();
  await waitFor(() => outside.evaluate(async first => {
    const keys = await caches.keys();
    return !keys.includes(first) && keys.length === 2 &&
      (await navigator.serviceWorker.getRegistration('/Diff-Lens/'))?.active?.state === 'activated';
  }, firstCache), 'the new worker to activate and retire only its old cache');
  const cachedGeneration = await outside.evaluate(async () => {
    const keys = await caches.keys();
    if (!keys.includes('independent-project-cache')) throw new Error('unrelated cache was deleted');
    const response = await caches.match('/Diff-Lens/index.html');
    return response?.headers.get('X-DiffLens-Test-Generation');
  });
  assert.equal(cachedGeneration, '2');

  await context.setOffline(true);
  const reopened = await context.newPage();
  await reopened.goto(appUrl);
  await reopened.getByRole('heading', { name: 'Compare text' }).waitFor();
  assert.equal(
    await reopened.evaluate(() => performance.getEntriesByType('navigation')[0]?.workerStart > 0),
    true,
  );
  await context.close();

  // The same update, applied from the header instead of by closing windows.
  generation = 1;
  const clicked = await browser.newContext();
  const main = await clicked.newPage();
  await main.goto(appUrl);
  await main.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await main.getByRole('textbox', { name: 'Original text' }).fill('alpha\nshared');
  await main.getByRole('textbox', { name: 'Changed text' }).fill('beta\nshared');
  await main.getByRole('button', { name: 'Compare', exact: true }).click();
  await main.locator('.diff-row').first().waitFor();
  const update = main.getByRole('button', { name: 'Update available', exact: true });
  assert.equal(await update.count(), 0, 'a first install is not an update');
  const second1 = await clicked.newPage();
  await second1.goto(appUrl);
  let reloads = 0;
  main.on('framenavigated', frame => { if (frame === main.mainFrame()) reloads++; });

  generation = 2;
  await main.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await update.waitFor();
  await second1.getByRole('button', { name: 'Update available', exact: true }).waitFor();
  await update.click();
  await main.getByText('DiffLens is open in another window or tab. Close it, then update.').waitFor();
  await second1.close();

  // Line notes do not survive a reload, so they need an explicit decision.
  await main.getByRole('button', { name: 'Review tools', exact: true }).click();
  await main.getByRole('menuitem', { name: 'Review comparison', exact: true }).click();
  await main.getByRole('textbox', { name: 'Note', exact: true }).fill('Check this');
  await main.getByRole('button', { name: 'Add line note', exact: true }).click();
  await main.keyboard.press('Escape');
  await update.click();
  const warning = main.getByRole('dialog', { name: 'Update DiffLens?', exact: true });
  await warning.getByText('clears your line notes').waitFor();
  await warning.getByRole('button', { name: 'Keep working', exact: true }).click();
  await warning.waitFor({ state: 'hidden' });
  assert.equal(reloads, 0, 'nothing reloads without consent');
  await update.click();
  await Promise.all([
    main.waitForEvent('framenavigated'),
    warning.getByRole('button', { name: 'Update anyway', exact: true }).click(),
  ]);
  await main.locator('.diff-row').first().waitFor();
  assert.match(await main.locator('.diff-view').innerText(), /alpha[\s\S]*beta/, 'the draft comes back');
  assert.ok(await main.evaluate(() => [...document.childNodes].some(node =>
    node.nodeType === Node.COMMENT_NODE && node.data.includes('generation 2'))), 'the page itself is the new release');
  assert.equal(await update.count(), 0);
  assert.equal(reloads, 1);
  await clicked.close();
  console.log('Header update keeps the draft, warns about notes, and waits for other windows.');
  console.log('PWA rejects a mixed build, waits without interrupting edits, and reopens offline after activation.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(second, { recursive: true, force: true });
}
