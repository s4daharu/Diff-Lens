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
  console.log('Share-link browser checks passed.');
} finally {
  await browser?.close();
  preview.kill();
}
