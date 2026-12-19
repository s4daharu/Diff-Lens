import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import '../tests/register.mjs';

const { createComparisonSession } = await import('../src/lib/session.ts');
const { createShareLink } = await import('../src/lib/shareLink.ts');
const { DEFAULT_OPTIONS } = await import('../src/lib/types.ts');
const port = Number(process.env.DIFFLENS_TEST_PORT ?? 4181);
const origin = `http://localhost:${port}`;
const preview = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort',
], { stdio: 'ignore' });
let browser;
try {
  for (let retries = 0; ; retries++) {
    try {
      if ((await fetch(origin)).ok) break;
    } catch { /* not up yet */ }
    if (retries === 40) throw new Error('preview server did not start');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const link = createShareLink(origin, createComparisonSession({
    name: 'Shared fixture',
    oldText: 'Original fixture', newText: 'Changed fixture',
    oldName: null, newName: null, oldReady: true, newReady: true,
    options: {
      ...DEFAULT_OPTIONS, ignoreWhitespace: true, ignoreDashStyle: true,
      ignoreRules: [{ kind: 'literal', enabled: true, pattern: 'FOREIGN-TEST-RULE' }],
    },
    viewMode: 'inline', lineNumbers: true, wrap: false, syntaxEnabled: true, syntaxLanguage: 'json',
  }));
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  for (const [withExistingPreferences, useLandingSample] of [[true, false], [false, false], [true, true]]) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const page = await context.newPage();
    const localOptions = withExistingPreferences ? {
      ...DEFAULT_OPTIONS, context: 3, ignoreQuoteStyle: true,
      ignoreRules: [{ kind: 'literal', enabled: true, pattern: 'LOCAL-TEST-RULE' }],
    } : DEFAULT_OPTIONS;
    if (withExistingPreferences) {
      await page.addInitScript(options => {
        localStorage.setItem('opendiff:opts', JSON.stringify(options));
        localStorage.setItem('opendiff:view', 'side-by-side');
        localStorage.setItem('opendiff:wrap', 'true');
        localStorage.setItem('opendiff:lineNums', 'false');
        localStorage.setItem('opendiff:syntax', 'false');
      }, localOptions);
    }
    await page.goto(link);
    await page.getByRole('dialog', { name: 'Open shared comparison?' })
      .getByRole('button', { name: 'Open comparison', exact: true }).click();
    await page.getByText('Loaded session', { exact: false }).waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Unified', exact: true }).getAttribute('aria-selected'), 'true');
    assert.match(await page.getByRole('group', { name: 'Active comparison filters' }).textContent(), /Dash style/);

    if (useLandingSample) {
      await page.getByRole('button', { name: 'New diff', exact: true }).click();
      await page.getByRole('button', { name: 'Discard and continue', exact: true }).click();
      await page.getByRole('button', { name: 'Samples', exact: true }).click();
      await page.getByRole('button', { name: 'Try with sample text', exact: true }).click();
    } else {
      await page.getByRole('button', { name: 'Samples', exact: true }).click();
      await page.getByRole('button', { name: /API Config \(JSON\)/ }).click();
      await page.getByRole('button', { name: 'Discard and continue', exact: true }).click();
    }
    await page.getByRole('tab', { name: 'Side by side', exact: true, selected: true }).waitFor({ timeout: 3000 });
    assert.equal(await page.getByRole('button', { name: 'Edit sources', exact: true }).isVisible(), true);
    const storedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('opendiff:opts')));
    assert.deepEqual(storedBefore, withExistingPreferences ? localOptions : null);
    await page.getByRole('button', { name: 'View options' }).click();
    assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Line numbers' }).getAttribute('aria-checked'),
      withExistingPreferences ? 'false' : 'true');
    assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Wrap long lines' }).getAttribute('aria-checked'),
      withExistingPreferences ? 'true' : 'false');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Comparison filters' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Ignore case', exact: true }).click();
    const storedAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('opendiff:opts')));
    assert.deepEqual(storedAfter, { ...localOptions, ignoreCase: true },
      'changing a normal sample setting must not store the shared comparison\'s filters or ignore rules');
    await context.close();
  }
  console.log('Shared-to-sample preference isolation passed with and without existing local preferences.');
} finally {
  await browser?.close();
  preview.kill();
}
