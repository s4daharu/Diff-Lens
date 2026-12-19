import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const port = Number(process.env.DIFFLENS_TEST_PORT ?? 4179);
const origin = `http://localhost:${port}`;
const preview = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort',
], { stdio: 'ignore' });
let browser;
try {
  for (let retry = 0; ; retry += 1) {
    try {
      if ((await fetch(`${origin}/`)).ok) break;
    } catch { /* not up yet */ }
    if (retry === 40) throw new Error('preview server did not start');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const outgoing = await context.newPage();
  await outgoing.goto(`${origin}/?campaign=test`);
  await outgoing.getByRole('textbox', { name: 'Original text' }).fill('先のテキスト');
  await outgoing.getByRole('textbox', { name: 'Changed text' }).fill('Changed <b>plain</b>');
  await outgoing.getByRole('button', { name: 'Compare', exact: true }).click();
  const openShare = async (page) => {
    await page.getByRole('button', { name: 'Export options' }).click();
    await page.getByRole('menuitem', { name: 'Share comparison link…' }).click({ timeout: 2500 });
  };
  await outgoing.evaluate(() => navigator.clipboard.writeText('unchanged'));
  await openShare(outgoing);
  assert.equal(await outgoing.evaluate(() => navigator.clipboard.readText()), 'unchanged');
  const disclosure = outgoing.getByRole('dialog', { name: 'Share comparison link' });
  assert.match(await disclosure.textContent(), /Both texts|both texts/);
  await disclosure.getByRole('button', { name: 'Copy link', exact: true }).click();
  const link = new URL(await outgoing.evaluate(() => navigator.clipboard.readText()));
  assert.equal(link.search, '');
  assert.equal(link.pathname, '/');
  assert.ok(link.hash.startsWith('#diff=1.'));
  await disclosure.getByRole('button', { name: 'Close', exact: true }).click();

  const incoming = await context.newPage();
  const draftKey = 'difflens:text-draft';
  await outgoing.waitForFunction((key) => localStorage.getItem(key)?.includes('Changed <b>plain</b>'), draftKey);
  await outgoing.close();
  await incoming.goto(`${origin}/`);
  await incoming.reload();
  const oldDraft = await incoming.evaluate((key) => localStorage.getItem(key), draftKey);
  await incoming.getByRole('button', { name: 'Edit sources', exact: true }).click();
  await incoming.getByRole('textbox', { name: 'Changed text' }).fill('Locally edited');
  await incoming.waitForFunction((key) => localStorage.getItem(key)?.includes('Locally edited'), draftKey);
  const stableDraft = await incoming.evaluate((key) => localStorage.getItem(key), draftKey);
  assert.notEqual(oldDraft, stableDraft);
  // Same-document hashes and cold navigations must wait for an explicit Open.
  await incoming.goto(link.href);
  const receive = incoming.getByRole('dialog', { name: 'Open shared comparison?' });
  await receive.getByRole('button', { name: 'Open comparison', exact: true }).click();
  await incoming.getByRole('button', { name: 'Keep editing', exact: true }).click();
  assert.equal(new URL(incoming.url()).hash, '');
  assert.equal(await incoming.getByRole('textbox', { name: 'Changed text' }).inputValue(), 'Locally edited');

  await incoming.goto(link.href);
  await receive.getByRole('button', { name: 'Open comparison', exact: true }).click();
  await incoming.getByRole('button', { name: 'Discard and continue', exact: true }).click();
  await incoming.getByText('Loaded session', { exact: false }).waitFor();
  assert.equal(new URL(incoming.url()).hash, '');
  await incoming.getByRole('button', { name: 'Edit sources', exact: true }).click();
  assert.equal(await incoming.getByRole('textbox', { name: 'Changed text' }).inputValue(), 'Changed <b>plain</b>');
  await incoming.waitForTimeout(600);
  assert.equal(await incoming.evaluate((key) => localStorage.getItem(key), draftKey), stableDraft);
  await incoming.reload();
  await incoming.getByRole('button', { name: 'Edit sources', exact: true }).click();
  assert.equal(await incoming.getByRole('textbox', { name: 'Changed text' }).inputValue(), 'Locally edited');

  await incoming.goto(`${origin}/#diff=1.invalid!`);
  const invalid = incoming.getByRole('dialog', { name: 'Comparison link unavailable' });
  await invalid.getByRole('button', { name: 'Dismiss', exact: true }).click();
  assert.equal(new URL(incoming.url()).hash, '');
  await incoming.getByRole('textbox', { name: 'Changed text' }).fill('oversize'.repeat(1000));
  await openShare(incoming);
  await incoming.getByRole('button', { name: 'Export session file', exact: true }).click();
  await incoming.getByRole('dialog', { name: /Export comparison session/i }).waitFor();
  await incoming.close();

  const freshFromLink = async (page) => {
    await page.goto(link.href);
    await page.getByRole('dialog', { name: 'Open shared comparison?' })
      .getByRole('button', { name: 'Open comparison', exact: true }).click();
    await page.getByRole('button', { name: 'Discard and continue', exact: true }).click();
    await page.getByText('Loaded session', { exact: false }).waitFor();
  };
  const scratch = await context.newPage();
  await freshFromLink(scratch);
  const beforeClear = await scratch.evaluate(key => localStorage.getItem(key), draftKey);
  const beforePreferences = await scratch.evaluate(() => localStorage.getItem('opendiff:opts'));
  const clearShared = async () => {
    await scratch.getByRole('button', { name: 'New diff', exact: true }).click();
    await scratch.getByRole('button', { name: 'Discard and continue', exact: true }).click();
  };
  await clearShared();
  await scratch.waitForTimeout(600);
  assert.equal(await scratch.evaluate(key => localStorage.getItem(key), draftKey), beforeClear);
  assert.equal(await scratch.evaluate(() => localStorage.getItem('opendiff:opts')), beforePreferences);
  await scratch.getByRole('button', { name: 'Undo', exact: true }).click();
  await scratch.getByRole('button', { name: 'Edit sources', exact: true }).click();
  assert.equal(await scratch.getByRole('textbox', { name: 'Changed text' }).inputValue(), 'Changed <b>plain</b>');
  await scratch.waitForTimeout(600);
  assert.equal(await scratch.evaluate(key => localStorage.getItem(key), draftKey), beforeClear);
  assert.equal(await scratch.evaluate(() => localStorage.getItem('opendiff:opts')), beforePreferences);
  await clearShared();
  await scratch.getByRole('textbox', { name: 'Original text' }).fill('New independent original');
  await scratch.getByRole('textbox', { name: 'Changed text' }).fill('New independent changed');
  await scratch.waitForFunction(key => localStorage.getItem(key)?.includes('New independent changed'), draftKey);
  await scratch.reload();
  assert.equal(await scratch.getByRole('textbox', { name: 'Changed text' }).inputValue(), 'New independent changed');
  await scratch.close();
  // A saved copy should keep the link's preferences even though opening the link
  // itself must never persist them. Use a separate browser context to prevent
  // unrelated draft writes in the other open tabs from affecting the assertions.
  const payload = JSON.parse(Buffer.from(link.hash.slice('#diff=1.'.length), 'base64url').toString('utf8'));
  const opts = { ...payload.preferences.options, ignoreCase: false, ignoreRules: [] };
  const prefsA = {
    'opendiff:opts': JSON.stringify(opts), 'opendiff:view': 'side-by-side',
    'opendiff:wrap': 'true', 'opendiff:lineNums': 'true', 'opendiff:syntax': 'true',
  };
  const sharedOptions = { ...opts, ignoreCase: true, ignoreRules: [
    { kind: 'literal', pattern: 'shared-copy-marker', enabled: true },
  ] };
  const prefsB = {
    'opendiff:opts': JSON.stringify(sharedOptions), 'opendiff:view': 'inline',
    'opendiff:wrap': 'false', 'opendiff:lineNums': 'false', 'opendiff:syntax': 'false',
  };
  const copyLink = new URL(link.href);
  const canonical = (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
  copyLink.hash = '#diff=1.' + Buffer.from(JSON.stringify({ ...payload, preferences: {
    ...payload.preferences, options: sharedOptions, viewMode: 'inline', wrap: false,
    lineNumbers: false, syntaxEnabled: false, syntaxLanguage: 'python',
  }}, canonical)).toString('base64url');
  const inspectPrefs = page => page.evaluate(keys => Object.fromEntries(keys.map(key => [key,
    key === 'opendiff:opts' ? JSON.parse(localStorage.getItem(key)) : localStorage.getItem(key),
  ])), Object.keys(prefsA));
  const parsedPrefs = raw => ({ ...raw, 'opendiff:opts': JSON.parse(raw['opendiff:opts']) });
  const acceptCopyLink = async (delay = false) => {
    const local = await browser.newContext();
    const page = await local.newPage();
    await page.addInitScript(({ prefsA, delay }) => {
      if (!localStorage.getItem('fixture-copy-prefs')) {
        for (const [key, value] of Object.entries(prefsA)) localStorage.setItem(key, value);
        localStorage.setItem('fixture-copy-prefs', '1');
      }
      if (!delay) return;
      const descriptor = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
      let holding = true;
      Object.defineProperty(IDBTransaction.prototype,'oncomplete',{
        ...descriptor,
        set(handler) {
          if (!holding || this.mode !== 'readwrite' || typeof handler !== 'function') {
            return descriptor.set.call(this, handler);
          }
          holding = false;
          descriptor.set.call(this, function(event) {
            window.finishSavedCopy = () => handler.call(this, event);
          });
        },
      });
    }, { prefsA, delay });
    await page.goto(copyLink.href);
    await page.getByRole('dialog', { name: 'Open shared comparison?' })
      .getByRole('button', { name: 'Open comparison', exact: true }).click();
    await page.getByText('Loaded session', { exact: false }).waitFor();
    assert.deepEqual(await inspectPrefs(page), parsedPrefs(prefsA), 'opening the link is not saving it');
    return { local, page };
  };
  const submitSaveCopy = async (page, name) => {
    await page.getByRole('button', { name: 'Saved comparisons', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Saved comparisons' });
    await dialog.getByLabel('New comparison name').fill(name);
    await dialog.getByLabel('Automatically save edits').check();
    await dialog.getByRole('button', { name: 'Save as new comparison' }).click();
  };
  const savedCopy = await acceptCopyLink();
  try {
    await submitSaveCopy(savedCopy.page, 'Exact imported copy');
    await savedCopy.page.getByText('Saved “Exact imported copy” on this device').waitFor();
    assert.deepEqual(await inspectPrefs(savedCopy.page), parsedPrefs(prefsB));
    const savedDraft = await savedCopy.page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey);
    assert.ok(savedDraft?.savedId);
    assert.equal(savedDraft.syntaxLanguage, 'python');
    await savedCopy.page.reload();
    await savedCopy.page.getByRole('region', { name: /inline diff, 1 source row/i }).waitFor();
    await savedCopy.page.getByText('Saved locally', { exact: true }).waitFor();
    await savedCopy.page.waitForTimeout(650);
    const prefs = await savedCopy.page.evaluate(id => new Promise((resolve, reject) => {
      const request = indexedDB.open('difflens-comparisons');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction('sessions').objectStore('sessions').get(id);
        get.onerror = () => { db.close(); reject(get.error); };
        get.onsuccess = () => { db.close(); resolve(get.result?.preferences); };
      };
    }), savedDraft.savedId);
    assert.deepEqual(prefs, JSON.parse(Buffer.from(copyLink.hash.slice('#diff=1.'.length), 'base64url')).preferences,
      'reload and autosave must not alter the explicitly saved preferences');
  } finally { await savedCopy.local.close(); }

  const lateCopy = await acceptCopyLink(true);
  try {
    const page = lateCopy.page;
    // Drop a real text source before opening the modal. Its pending read can
    // finish while the explicitly requested snapshot is still being saved.
    // Hold just this read, rather than clicking through a modal to simulate a switch.
    await page.evaluate(() => {
      const read = File.prototype.text;
      File.prototype.text = function () {
        if (this.name !== 'late-replacement.txt') return read.call(this);
        File.prototype.text = read;
        return new Promise(resolve => { window.finishSourceRead = () => resolve(read.call(this)); });
      };
      const transfer = new DataTransfer();
      transfer.items.add(new File(['A newer local source'], 'late-replacement.txt', { type: 'text/plain' }));
      document.body.dispatchEvent(new DragEvent('drop', {
        bubbles: true, cancelable: true, clientX: 8, dataTransfer: transfer,
      }));
    });
    await page.waitForFunction(() => typeof window.finishSourceRead === 'function');
    const preservedDraft = await page.evaluate(key => localStorage.getItem(key), draftKey);
    await submitSaveCopy(page, 'Detached snapshot');
    await page.waitForFunction(() => typeof window.finishSavedCopy === 'function');
    await page.evaluate(() => window.finishSourceRead());
    await page.locator('.source-chip__name').filter({ hasText: 'late-replacement.txt' }).waitFor();
    await page.evaluate(() => window.finishSavedCopy());

    const savedDialog = page.getByRole('dialog', { name: 'Saved comparisons' });
    await savedDialog.getByRole('button', { name: 'Open Detached snapshot', exact: true }).waitFor();
    assert.equal(await savedDialog.getByText('Current', { exact: true }).count(), 0);
    assert.deepEqual(await inspectPrefs(page), parsedPrefs(prefsA),
      'a stale save completion must not persist the detached copy’s preferences');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), preservedDraft,
      'a stale save completion must not replace the browser draft');

    await savedDialog.getByRole('button', { name: 'Close saved comparisons', exact: true }).click();
    await page.getByRole('button', { name: 'Edit sources', exact: true }).click();
    const original = page.getByRole('textbox', { name: 'Original text', exact: true });
    assert.equal(await original.inputValue(), 'A newer local source');
    await page.getByRole('button', { name: 'Saved comparisons', exact: true }).click();
    await savedDialog.getByRole('button', { name: 'Open Detached snapshot', exact: true }).click();
    await page.getByRole('button', { name: 'Discard and continue', exact: true }).click();
    await page.getByRole('button', { name: 'Edit sources', exact: true }).click();
    assert.equal(await original.inputValue(), payload.sources.original.text,
      'reopening the authorized snapshot must recover the text from the instant Save was requested');
  } finally { await lateCopy.local.close(); }

  console.log('Share-link browser checks passed.');
} finally {
  await browser?.close();
  preview.kill();
}
