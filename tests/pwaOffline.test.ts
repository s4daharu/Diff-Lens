import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { emitOfflineWorker } from '../pwa/buildWorker.ts';

const templatePath = new URL('../pwa/sw.template.js', import.meta.url);

async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'diff-pwa-unit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const path of ['assets', 'icons']) await mkdir(join(dir, path));
  const files = ['index.html', 'favicon.svg', 'manifest.webmanifest', 'icons/maskable.png',
    'assets/app.js', 'assets/style.css', 'assets/diffWorker.js', 'assets/shiki.wasm'];
  for (const file of [...files, 'outside.txt', 'assets/stale.js', 'assets/unused.js.map']) {
    await writeFile(join(dir, file), 'content of ' + file);
  }
  const bundled = ['index.html', 'assets/unused.js.map', ...files.filter((f) => f.startsWith('assets/'))];
  async function build(names = bundled, template = templatePath) {
    await emitOfflineWorker(dir, names, template);
    return readFile(join(dir, 'sw.js'), 'utf8');
  }
  return { dir, files, bundled, build };
}

type SWEvent = {
  request?: { url: string; method: string; mode: string; headers: Headers };
  data?: unknown;
  source?: { id: string };
  ports?: { postMessage: (message: unknown) => void }[];
  waitUntil?: (p: Promise<unknown>) => void;
  respondWith?: (p: Promise<unknown>) => void;
};

function runtime(script: string, scope: string, { failInstall = false, miss = false } = {}) {
  const handlers = new Map<string, (event: SWEvent) => void>();
  const names = new Set<string>();
  const added: Request[] = [];
  const keys: string[] = [];
  const fetched: string[] = [];
  let cacheName = '';
  let claimed = 0;
  let skipped = 0;
  const windows: { id: string; url: string }[] = [];
  runInNewContext(script, {
    Request, URL,
    fetch: async (req: { url: string }) => { fetched.push(req.url); return 'network'; },
    self: { registration: { scope },
      skipWaiting: async () => { skipped++; },
      clients: { claim: async () => { claimed++; }, matchAll: async () => windows },
      addEventListener: (name: string, handler: (e: SWEvent) => void) => handlers.set(name, handler) },
    caches: {
      has: async (name: string) => names.has(name),
      open: async (name: string) => {
        cacheName = name; names.add(name);
        return { addAll: async (requests: Request[]) => {
          if (failInstall) throw Error('asset unavailable');
          added.push(...requests);
        } };
      },
      keys: async () => [...names],
      delete: async (name: string) => names.delete(name),
      match: async (key: string, options: { cacheName: string }) => {
        assert.equal(options.cacheName, cacheName);
        keys.push(key);
        return miss ? undefined : 'cached';
      },
    },
  });
  function lifecycle(event: 'install' | 'activate') {
    let pending: Promise<unknown> | undefined;
    handlers.get(event)!({ waitUntil: (p) => { pending = p; } });
    assert.ok(pending);
    return pending;
  }
  function request(url: string, mode = 'cors', method = 'GET', headers = {}) {
    let result: Promise<unknown> | undefined;
    handlers.get('fetch')!({ request: { url, method, mode, headers: new Headers(headers) },
      respondWith: (p) => { result = p; } });
    return result;
  }
  async function message(data: unknown, sourceId: string) {
    const replies: unknown[] = [];
    let pending: Promise<unknown> | undefined;
    handlers.get('message')!({ data, source: { id: sourceId },
      ports: [{ postMessage: (reply) => { replies.push(reply); } }], waitUntil: (p) => { pending = p; } });
    await pending;
    return replies;
  }
  return { message, windows, get skipped() { return skipped; }, lifecycle, request, added, names, keys, fetched, get cacheName() { return cacheName; }, get claimed() { return claimed; } };
}

test('worker fingerprint follows app bytes and worker logic, not directory listing order or stale output', async (t) => {
  const f = await fixture(t);
  const script = await f.build();
  assert.equal(await f.build([...f.bundled].reverse()), script);
  const scope = 'https://example.org/Diff-Lens/';
  async function name(s: string) {
    const r = runtime(s, scope); await r.lifecycle('install'); return r.cacheName;
  }
  const original = await name(script);
  await writeFile(join(f.dir, 'index.html'), 'release B, unchanged filename');
  const changed = await f.build();
  assert.notEqual(await name(changed), original);
  const otherTemplate = join(f.dir, 'variant.js');
  await writeFile(otherTemplate, '// worker logic change\n' + await readFile(templatePath, 'utf8'));
  assert.notEqual(await name(await f.build(f.bundled, pathToFileURL(otherTemplate))), await name(changed));
  assert.doesNotMatch(script, /outside\.txt|stale\.js|unused\.js\.map/);
});

test('install fetches only exact published files, verifies their bytes, and activation cleans only this scope', async (t) => {
  const f = await fixture(t); const script = await f.build();
  for (const path of ['/', '/Diff-Lens/']) {
    const scope = 'https://example.org' + path;
    const r = runtime(script, scope);
    await r.lifecycle('install');
    assert.deepEqual(r.added.map((req) => req.url).sort(), f.files.map((p) => scope + p).sort());
    for (const req of r.added) {
      assert.equal(req.cache, 'reload'); assert.equal(req.credentials, 'omit'); assert.equal(req.redirect, 'error');
      const path = req.url.slice(scope.length);
      assert.equal(req.integrity, 'sha256-' + createHash('sha256').update('content of ' + path).digest('base64'));
    }
    assert.match(r.cacheName, /:[0-9a-f]{64}$/);
    const previous = r.cacheName.slice(0, -64) + '0'.repeat(64);
    const otherScope = runtime(script, scope + 'neighbor/'); await otherScope.lifecycle('install');
    const unrelated = [otherScope.cacheName, r.cacheName.slice(0, -64) + 'other-data', 'saved-comparisons'];
    for (const key of [previous, ...unrelated]) r.names.add(key);
    await r.lifecycle('activate');
    assert.equal(r.claimed, 1);
    assert.deepEqual([...r.names].sort(), [...unrelated, r.cacheName].sort());
  }
});

test('a waiting release activates only when asked, and only with no other window of this app open', async (t) => {
  const f = await fixture(t);
  const scope = 'https://example.org/Diff-Lens/';
  const r = runtime(await f.build(), scope);
  await r.lifecycle('install');
  assert.equal(r.skipped, 0);
  r.windows.push({ id: 'me', url: scope }, { id: 'neighbor', url: 'https://example.org/other/' });
  await r.message('something else', 'me');
  assert.equal(r.skipped, 0);
  r.windows.push({ id: 'second', url: scope + '#diff=private' });
  assert.deepEqual(await r.message('apply-update', 'me'), ['other-windows']);
  assert.equal(r.skipped, 0);
  r.windows.pop();
  assert.deepEqual(await r.message('apply-update', 'me'), []);
  assert.equal(r.skipped, 1);
});

test('unsuccessful install removes a newly created cache but never an existing copy', async (t) => {
  const f = await fixture(t);
  const r = runtime(await f.build(), 'https://example.org/Diff-Lens/', { failInstall: true });
  await assert.rejects(r.lifecycle('install'), /asset unavailable/);
  assert.equal(r.names.size, 0);
  r.names.add(r.cacheName);
  await assert.rejects(r.lifecycle('install'), /asset unavailable/);
  assert.ok(r.names.has(r.cacheName));
});

test('read-only serving: navigation is shell-specific; unrelated, private and partial requests pass through', async (t) => {
  const f = await fixture(t); const scope = 'https://example.org/Diff-Lens/';
  const r = runtime(await f.build(), scope);
  await r.lifecycle('install');
  for (const path of ['', 'index.html', '#diff=private']) {
    assert.equal(await r.request(scope + path, 'navigate'), 'cached');
    assert.equal(r.keys.at(-1), scope + 'index.html');
  }
  assert.equal(await r.request(scope + 'assets/diffWorker.js'), 'cached');
  const count = r.keys.length;
  for (const [url, mode, method, headers] of [
    [scope + '?user=text', 'navigate'], [scope + 'index.html?', 'navigate'],
    [scope + 'other', 'navigate'], [scope + 'assets/app.js', 'navigate'],
    [scope + 'assets/app.js?personal'], [scope + 'assets/app.js#personal'],
    [scope + 'assets/app.js', 'cors', 'POST'], [scope + 'assets/unknown.js'],
    [scope + 'assets/app.js', 'cors', 'GET', { Range: 'bytes=10-' }],
    [scope + 'assets/app.js', 'cors', 'GET', { Authorization: 'test' }],
    ['https://another.org/Diff-Lens/assets/app.js'], ['https://example.org/other/assets/app.js'],
    ['blob:https://example.org/synthetic-id'], [scope + 'sw.js'],
  ] as [string, string?, string?, HeadersInit?][]) {
    assert.equal(r.request(url, mode, method, headers), undefined, url);
  }
  assert.equal(r.keys.length, count);
});

test('an evicted asset falls back to the original network request, without a cache write', async (t) => {
  const f = await fixture(t); const scope = 'https://example.org/Diff-Lens/';
  const r = runtime(await f.build(), scope, { miss: true });
  await r.lifecycle('install'); const size = r.added.length;
  assert.equal(await r.request(scope, 'navigate'), 'network');
  assert.deepEqual(r.keys, [scope + 'index.html']);
  assert.deepEqual(r.fetched, [scope]);
  assert.equal(r.added.length, size);
});
