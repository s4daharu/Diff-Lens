import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createInstallOffer, registerOfflineShell } from '../src/lib/appInstall';

function browser(url = 'https://example.test/Diff-Lens/') {
  const media = Object.assign(new EventTarget(), { matches: false });
  const registered: string[] = [];
  const host = Object.assign(new EventTarget(), {
    isSecureContext: true, location: new URL(url), document: { baseURI: url },
    navigator: { standalone: false, serviceWorker: { register: async (script: string) => { registered.push(script); } } },
    matchMedia: (query: string) => {
      assert.equal(query, '(display-mode: standalone)');
      return media;
    },
  });
  return { host, window: host as unknown as Window, registered, media };
}

function offer(prompt: () => Promise<unknown> = async () => {}) {
  return Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
}

test('an early browser offer survives until a subscriber mounts; requesting it uses the same gesture exactly once', () => {
  const b = browser();
  const store = createInstallOffer();
  store.observe(b.window);
  assert.equal(store.available(), false);
  const calls: string[] = [];
  const first = offer(async () => { calls.push('first'); });
  b.host.dispatchEvent(first);
  assert.equal(first.defaultPrevented, true);
  assert.deepEqual(calls, []);
  assert.equal(store.available(), true);
  const stop = store.subscribe(() => calls.push(store.available() ? 'available' : 'unavailable'));
  store.request();
  assert.ok(calls.includes('first'), 'prompt must not be deferred to a future task or microtask');
  assert.equal(store.available(), false);
  b.host.dispatchEvent(first);
  store.request();
  assert.equal(calls.filter(x => x === 'first').length, 1);
  assert.equal(calls.filter(x => x === 'unavailable').length, 1);
  stop();
  b.host.dispatchEvent(offer());
  assert.equal(store.available(), true);
  assert.equal(calls.includes('available'), false);
});

test('discard superseded offers; failures, dismissals and stale completions never clear a newer browser offer', async () => {
  const b = browser();
  const store = createInstallOffer();
  store.observe(b.window);
  let calls = 0;
  b.host.dispatchEvent(offer(async () => { calls += 100; }));
  let reject!: () => void;
  b.host.dispatchEvent(offer(() => new Promise((_, no) => { calls++; reject = () => no(new Error('dismissed')); })));
  store.request();
  assert.equal(calls, 1);
  const next = offer(() => { calls++; throw new Error('not available'); });
  b.host.dispatchEvent(next);
  reject();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(store.available(), true);
  assert.doesNotThrow(() => store.request());
  assert.equal(store.available(), false);
  assert.equal(calls, 2);
});

test('unsupported, already-installed and standalone contexts do not expose an action', () => {
  const b = browser();
  const store = createInstallOffer();
  store.observe(b.window);
  const invalid = new Event('beforeinstallprompt', { cancelable: true });
  b.host.dispatchEvent(invalid);
  assert.equal(invalid.defaultPrevented, false);
  assert.equal(store.available(), false);
  b.host.navigator.standalone = true;
  b.host.dispatchEvent(offer());
  assert.equal(store.available(), false);
  b.host.navigator.standalone = false;
  b.host.dispatchEvent(offer());
  assert.equal(store.available(), true);
  b.media.matches = true;
  b.media.dispatchEvent(new Event('change'));
  assert.equal(store.available(), false);
  b.host.dispatchEvent(offer());
  assert.equal(store.available(), false);
  b.media.matches = false;
  b.media.dispatchEvent(new Event('change'));
  assert.equal(store.available(), false);
  b.host.dispatchEvent(offer());
  b.host.dispatchEvent(new Event('appinstalled'));
  b.host.dispatchEvent(offer());
  assert.equal(store.available(), false);
});

test('registration follows the deployed document base, not a fixed root or private compare URL', async () => {
  for (const [entry, script] of [
    ['https://example.test/Diff-Lens/?q=1#share=private', 'https://example.test/Diff-Lens/sw.js'],
    ['https://example.test/index.html#share=private', 'https://example.test/sw.js'],
    ['http://localhost:4321/', 'http://localhost:4321/sw.js'],
  ]) {
    const b = browser(entry);
    await registerOfflineShell(b.window);
    assert.deepEqual(b.registered, [script]);
  }
});

test('insecure contexts, non-web URLs, foreign bases and missing/blocked workers leave the editor usable', async () => {
  for (const url of ['file:///tmp/app/index.html', 'blob:https://example.test/1234', 'https://example.test/']) {
    const b = browser(url);
    if (url.startsWith('https:')) b.host.isSecureContext = false;
    await registerOfflineShell(b.window);
    assert.deepEqual(b.registered, []);
  }
  const b = browser();
  b.host.document.baseURI = 'https://other.test/';
  await registerOfflineShell(b.window);
  assert.deepEqual(b.registered, []);
  b.host.document.baseURI = b.host.location.href;
  b.host.navigator.serviceWorker.register = async () => { throw new Error('restricted'); };
  await assert.doesNotReject(registerOfflineShell(b.window));
  Reflect.deleteProperty(b.host.navigator, 'serviceWorker');
  await assert.doesNotReject(registerOfflineShell(b.window));
  Object.defineProperty(b.host.navigator, 'serviceWorker', { get: () => { throw new Error('storage blocked'); } });
  await assert.doesNotReject(registerOfflineShell(b.window));
});
