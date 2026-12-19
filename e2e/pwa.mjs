// Exercise the actual Vite output over loopback, not a dev server or an SPA
// fallback. The fixture supplies no HTTP-cache fallback when we go offline.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { applyPatch } from 'diff';
import { chromium } from 'playwright';

const dist = 'dist';
const artifact = new Map();
async function collect(dir = '') {
  for (const item of await readdir(join(dist, dir), { withFileTypes: true })) {
    const path = dir + item.name;
    if (item.isDirectory()) await collect(path + '/');
    else if (item.isFile()) artifact.set(path, await readFile(join(dist, path)));
  }
}
await collect();
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm' };
const sentinel = 'an-unrelated-app-cache';
const bootstrap = '/__pwa_fixture__/bootstrap';
const fixture = 'pwa_fixture_6942';
const oldText = `const int ${fixture} = 123;\nint main() { return 1; }\n`;
const newText = oldText.replace('return 1', 'return 2');
const check = (message) => console.log('  ok   ' + message);

async function serve(mount) {
  let reachable = true;
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    if (!reachable) return res.destroy();
    const { pathname, search } = new URL(req.url, 'http://localhost');
    res.setHeader('Cache-Control', 'no-store');
    if (pathname === bootstrap) {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<!doctype html><title>Isolated same-origin test fixture</title>');
    }
    if (!pathname.startsWith(mount)) { res.writeHead(404); return res.end(); }
    const file = pathname.slice(mount.length) || 'index.html';
    if (search || file === 'not-an-app-asset.txt') {
      res.setHeader('Content-Type', 'text/plain');
      return res.end('network-only-fixture');
    }
    if (!artifact.has(file)) { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(artifact.get(file));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { origin, url: origin + mount, requests, disconnect() { reachable = false; },
    close() { return new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }); } };
}

async function manifest(page, base) {
  const session = await page.context().newCDPSession(page);
  try {
    const { url, errors, manifest: parsed, data } = await session.send('Page.getAppManifest');
    assert.equal(url, base + 'manifest.webmanifest');
    assert.deepEqual(errors, []);
    for (const key of ['scope', 'startUrl', 'id']) assert.equal(parsed[key], base, 'computed ' + key);
    const raw = JSON.parse(data);
    assert.equal(raw.display, 'standalone');
    assert.match(raw.name, /Diff\s*Lens/i);
    const bitmaps = await page.evaluate(async ({ icons, url }) => {
      return Promise.all(icons.filter(icon => icon.type === 'image/png').map(async icon => {
        const path = new URL(icon.src, url);
        const response = await fetch(path);
        if (!response.ok) throw new Error('Missing ' + path);
        const bitmap = await createImageBitmap(await response.blob());
        const result = { href: path.href, size: bitmap.width + 'x' + bitmap.height,
          declared: icon.sizes, purpose: icon.purpose || 'any' };
        bitmap.close();
        return result;
      }));
    }, { icons: raw.icons, url });
    for (const size of ['192x192', '512x512']) {
      assert.ok(bitmaps.some(icon => icon.href.startsWith(base) && icon.size === size &&
        icon.declared.split(/\s+/).includes(size) && icon.purpose.split(/\s+/).includes('any')),
      'Matching install icon ' + size);
    }
    // A headless browser's empty diagnostic list does not prove OS installation.
    const diagnostics = await session.send('Page.getInstallabilityErrors');
    assert.deepEqual(diagnostics.installabilityErrors, []);
    check(new URL(base).pathname + ': Chrome parsed deployment-local ID, launch URL and scope; install icons decode');
  } finally { await session.detach(); }
}

async function cacheSnapshot(page, base) {
  // Require that *every* request key AND response body is an actual build
  // artifact. Merely searching cached filenames for the sample text misses
  // private content cached under innocuous keys.
  const { sibling, entries } = await page.evaluate(async (sentinel) => {
    const siblings = await caches.keys();
    const preserved = siblings.includes(sentinel) &&
      await (await (await caches.open(sentinel)).match('/unrelated-sentinel'))?.text();
    const entries = [];
    for (const name of siblings.filter(name => name !== sentinel)) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        entries.push([name, request.url, request.method,
          Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')]);
      }
    }
    return { sibling: preserved, entries: entries.sort((a, b) => a[1].localeCompare(b[1])) };
  }, sentinel);
  assert.equal(sibling, 'untouched');
  const files = new Set();
  for (const [, url, method, hash] of entries) {
    assert.ok(url.startsWith(base), 'cache key must belong to this deployment: ' + url);
    assert.equal(method, 'GET');
    const file = url.slice(base.length) || 'index.html';
    assert.ok(artifact.has(file), 'non-static cache key: ' + file);
    assert.equal(hash, createHash('sha256').update(artifact.get(file)).digest('hex'), file);
    files.add(file);
  }
  for (const file of artifact.keys()) {
    if (file === 'index.html' || file === 'manifest.webmanifest' || /^(assets|icons)\//.test(file))
      assert.ok(files.has(file), 'offline cache omitted ' + file);
  }
  return entries;
}

async function click(page, role, name) {
  await page.getByRole(role, { name, exact: true }).click();
}

async function offlineWorkspace(context, onlinePage, site) {
  // The user's ordinary, unnamed draft is present BEFORE going offline. C++
  // is chosen only AFTER the reopen, so no warm highlighter can satisfy it.
  await onlinePage.getByRole('textbox', { name: 'Original text' }).fill(oldText);
  await onlinePage.getByRole('textbox', { name: 'Changed text' }).fill(newText);
  await onlinePage.waitForFunction(text => Object.values(localStorage).some(item => {
    try { return JSON.parse(item)?.newText === text; } catch { return false; }
  }), newText);
  await onlinePage.close();
  site.disconnect();
  await context.setOffline(true);
  const page = await context.newPage();
  const served = new Set();
  page.on('response', response => {
    if (response.fromServiceWorker() && response.ok()) served.add(response.url());
  });
  const launch = await page.goto(site.url);
  assert.ok(launch?.ok() && launch.fromServiceWorker(), 'offline cold launch came from the worker');
  assert.equal(await page.getByRole('textbox', { name: 'Original text' }).inputValue(), oldText);
  assert.equal(await page.getByRole('textbox', { name: 'Changed text' }).inputValue(), newText);
  await click(page, 'button', 'Compare');
  await page.locator('.diff-row--modified').first().waitFor();
  await click(page, 'button', 'View options');
  await page.getByRole('menuitem', { name: /^Language:/ }).click();
  const language = page.getByRole('dialog', { name: 'Syntax language' });
  await language.getByRole('combobox', { name: 'Language' }).selectOption('cpp');
  await click(language, 'button', 'Apply language');
  await page.waitForFunction(() => {
    const tokens = [...document.querySelectorAll('.diff-row--equal .cell__text span[style]')];
    return new Set(tokens.map(token => getComputedStyle(token).color)).size > 1;
  });
  for (const part of [/\/cpp-[^/]+\.js$/, /\/wasm-[^/]+\.(js|wasm)$/]) {
    assert.ok([...served].some(url => part.test(url)), 'missing lazy worker-served asset ' + part);
  }
  check('Offline cold reopen restores the draft, compares it and loads the C++ grammar and WASM');
  await click(page, 'button', 'Save comparison locally');
  const saved = page.getByRole('dialog', { name: 'Saved comparisons' });
  const name = fixture + ' saved';
  await saved.getByLabel('New comparison name').fill(name);
  await click(saved, 'button', 'Save as new comparison');
  await saved.waitFor({ state: 'hidden' });
  await click(page, 'button', 'New diff');
  await page.getByRole('heading', { name: 'Compare text' }).waitFor();
  await click(page, 'button', 'Saved comparisons');
  await click(saved, 'button', 'Open ' + name);
  await click(page, 'button', 'Edit sources');
  assert.equal(await page.getByRole('textbox', { name: 'Original text' }).inputValue(), oldText);
  assert.equal(await page.getByRole('textbox', { name: 'Changed text' }).inputValue(), newText);
  await click(page, 'button', 'Done');
  await click(page, 'button', 'Export options');
  const download = page.waitForEvent('download');
  await click(page, 'menuitem', 'Download .patch');
  const patch = await download;
  assert.match(patch.suggestedFilename(), /\.patch$/);
  assert.equal(applyPatch(oldText, await readFile(await patch.path(), 'utf8')), newText);
  await patch.delete();
  check('Offline saved comparison reopens and its exported patch reproduces the changed text');
  // Capture this synthetic share in memory, not the machine clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async link => { window.__pwaTestShare = link; } },
    });
  });
  await click(page, 'button', 'Export options');
  await click(page, 'menuitem', 'Share comparison link…');
  await click(page.getByRole('dialog', { name: 'Share comparison link' }), 'button', 'Copy link');
  const link = await page.evaluate(() => window.__pwaTestShare);
  assert.ok(link.startsWith(site.url + '#diff=1.'));
  const incoming = await context.newPage();
  assert.ok((await incoming.goto(link))?.fromServiceWorker());
  await incoming.getByRole('dialog', { name: 'Open shared comparison?' }).waitFor();
  await incoming.close();
  check('A real comparison fragment cold-opens offline and still waits for consent');
  return page;
}

async function testSite(browser, mount, full) {
  const site = await serve(mount);
  const context = await browser.newContext();
  context.setDefaultTimeout(10_000);
  const errors = [];
  const external = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== site.origin, route => {
    external.push(route.request().url());
    return route.abort();
  });
  try {
    const page = await context.newPage();
    await page.goto(site.origin + bootstrap);
    await page.evaluate(async name => {
      const cache = await caches.open(name);
      await cache.put('/unrelated-sentinel', new Response('untouched'));
    }, sentinel);
    await page.goto(site.url);
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
    const { script, scope } = await page.evaluate(async () => ({
      script: navigator.serviceWorker.controller.scriptURL,
      scope: (await navigator.serviceWorker.ready).scope,
    }));
    assert.equal(scope, site.url);
    assert.equal(script, site.url + 'sw.js');
    await manifest(page, site.url);
    if (full) {
      const before = await cacheSnapshot(page, site.url);
      // Both an unknown URL and a known asset with a query must reach the
      // fixture server unchanged, never creating new cache entries.
      for (const rel of ['index.html?probe=not-cached', 'not-an-app-asset.txt']) {
        assert.equal(await page.evaluate(async url => (await fetch(url)).text(),
          site.url + rel), 'network-only-fixture');
      }
      const offline = await offlineWorkspace(context, page, site);
      assert.deepEqual(await cacheSnapshot(offline, site.url), before);
      check('Only exact build bytes are cached; queries, synthetic source text and unrelated cache stay separate');
    } else {
      site.disconnect();
      await context.setOffline(true);
      await page.close();
      const reopened = await context.newPage();
      assert.ok((await reopened.goto(site.url))?.fromServiceWorker());
      await reopened.getByRole('heading', { name: 'Compare text' }).waitFor();
      check('Root deployment also cold-opens offline');
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    assert.ok(site.requests.every(({ method, url }) => method === 'GET' && !url.includes(fixture)),
      'comparison content must not be sent to the server');
  } finally {
    try { await context.close(); } finally { await site.close(); }
  }
}

async function simulateInstallOffer(page) {
  return page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      prompt: async () => { window.__pwaPromptCalls = (window.__pwaPromptCalls || 0) + 1; },
      userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

async function unsupported(browser) {
  const site = await serve('/Diff-Lens/');
  const context = await browser.newContext();
  context.setDefaultTimeout(10_000);
  try {
    await context.addInitScript(() => {
      delete Navigator.prototype.serviceWorker;
      // Headless environments differ in whether they dispatch an install offer.
      // Simulate an environment with no native offer.
      addEventListener('beforeinstallprompt', event => {
        if (event.isTrusted) event.stopImmediatePropagation();
      }, { capture: true });
    });
    const page = await context.newPage();
    await page.goto(site.url);
    assert.equal(await page.evaluate(() => 'serviceWorker' in navigator), false);
    const install = page.getByRole('button', { name: 'Install app', exact: true });
    await page.getByRole('heading', { name: 'Compare text' }).waitFor();
    assert.equal(await install.isVisible(), false);
    await page.getByRole('textbox', { name: 'Original text' }).fill('plain before');
    await page.getByRole('textbox', { name: 'Changed text' }).fill('plain after');
    await click(page, 'button', 'Compare');
    await page.locator('.diff-row--modified').first().waitFor();
    check('Comparison works without service-worker support or an install prompt');

    // A synthetic event checks the in-page handoff; this is not an OS install.
    assert.ok(await simulateInstallOffer(page));
    await install.waitFor();
    assert.equal(await page.evaluate(() => window.__pwaPromptCalls || 0), 0);
    await install.click();
    await install.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.__pwaPromptCalls), 1);
    assert.match(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), /mode/i);
    assert.ok(await simulateInstallOffer(page));
    await install.waitFor();
    await click(page, 'button', 'Edit sources');
    const editor = page.getByRole('textbox', { name: 'Original text' });
    await editor.focus();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await install.waitFor({ state: 'hidden' });
    assert.ok(await editor.evaluate(node => node === document.activeElement));
    assert.equal(await page.evaluate(() => window.__pwaPromptCalls), 1);
    check('Synthetic install offer is one-shot, user-triggered and does not steal editor focus');
  } finally { try { await context.close(); } finally { await site.close(); } }
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
});
try {
  await testSite(browser, '/', false);
  await testSite(browser, '/Diff-Lens/', true);
  await unsupported(browser);
  console.log('PWA production browser checks passed (no native installation attempted).');
} finally { await browser.close(); }
