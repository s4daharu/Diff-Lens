import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { checkTextReview } from './textReview.mjs';

const port = Number(process.env.DIFFLENS_TEST_PORT ?? 4180);
const origin = `http://localhost:${port}/`;
const preview = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort',
], { stdio: 'ignore' });
let browser;
const check = (label, value) => { assert.ok(value, label); console.log(`  ok   ${label}`); };
try {
  for (let retry = 0; ; retry += 1) {
    try { if ((await fetch(origin)).ok) break; } catch { /* server starting */ }
    if (retry === 40) throw new Error('preview server did not start');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const context = await browser.newContext({
    colorScheme: 'light', viewport: { width: 390, height: 800 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const reviewTab = await context.newPage();
  await reviewTab.addInitScript(() => { window.print = () => {}; });
  await reviewTab.goto(origin);
  await reviewTab.getByRole('textbox', { name: 'Original text' }).fill('same\nline two\n');
  await reviewTab.getByRole('textbox', { name: 'Changed text' }).fill('same\nline two\nnew line');
  await reviewTab.getByRole('button', { name: 'Compare', exact: true }).click();
  await reviewTab.getByRole('button', { name: 'Next change', exact: true }).click();
  await reviewTab.getByRole('button', { name: 'Add review note to changed line 3', exact: true }).click();
  const reviewDialog = reviewTab.getByRole('dialog', { name: 'Review comparison' });
  check('direct line note action opens on the exact comparison side and physical line',
    (await reviewDialog.getByLabel('Source', { exact: true }).inputValue()) === 'changed' &&
    (await reviewDialog.getByLabel('Line number', { exact: true }).inputValue()) === '3');
  await reviewDialog.getByRole('button', { name: 'Copy changed block' }).click();
  await reviewDialog.getByText('Copied changed block.', { exact: true }).waitFor();
  assert.equal(await reviewTab.evaluate(() => navigator.clipboard.readText()), 'new line');
  await checkTextReview(reviewTab);
  await reviewDialog.getByRole('button', { name: 'Close review', exact: true }).click();
  await reviewTab.getByRole('button', { name: 'New diff', exact: true }).click();
  const replaceWithNotes = reviewTab.getByRole('button', { name: 'Keep editing', exact: true });
  check('replacing text with line notes warns before discarding them',
    (await reviewTab.getByText('Replacing this comparison clears its local line notes.', { exact: false }).count()) === 1);
  await replaceWithNotes.click();
  await reviewTab.getByRole('button', { name: 'Review tools', exact: true }).click();
  await reviewTab.getByRole('menuitem', { name: 'On-device AI summary' }).click();
  const aiDialog = reviewTab.getByRole('dialog', { name: 'On-device AI summary' });
  await aiDialog.waitFor();
  check('AI summary reached through text review and generates only on explicit action',
    (await aiDialog.getByText('Generate a short summary', { exact: false }).count()) === 1);
  await aiDialog.getByRole('button', { name: 'Close', exact: true }).click();

  await reviewTab.getByRole('button', { name: 'Export options' }).click();
  const excelDownload = reviewTab.waitForEvent('download');
  await reviewTab.getByRole('menuitem', { name: 'Download Excel report' }).click();
  const excel = await excelDownload;
  check('Excel action downloads a workbook-shaped file from text results',
    excel.suggestedFilename().endsWith('.xlsx') &&
    readFileSync(await excel.path()).subarray(0, 4).toString('hex') === '504b0304');
  await excel.delete();

  await reviewTab.getByRole('button', { name: 'View options' }).click();
  await reviewTab.getByRole('menuitem', { name: 'Diff appearance…' }).click();
  const appearance = reviewTab.getByRole('dialog', { name: 'Diff appearance' });
  await appearance.getByLabel('Use custom colors').check();
  await appearance.getByLabel('Text color').fill('#112233');
  await appearance.getByLabel('Background color').fill('#ffffff');
  await appearance.getByLabel('Bold', { exact: true }).check();
  await appearance.getByLabel('Underline', { exact: true }).selectOption('double');
  await appearance.getByRole('button', { name: 'Apply appearance' }).click();
  await reviewTab.locator('.diff-row--added').filter({ hasText: 'new line' }).waitFor();
  check('applied light appearance is visible on the actual added row',
    await reviewTab.locator('.diff-row--added').filter({ hasText: 'new line' }).first().evaluate(row =>
      [row, ...row.querySelectorAll('*')].some(node => {
        const style = getComputedStyle(node);
        return style.color === 'rgb(17, 34, 51)' && Number(style.fontWeight) >= 700;
      })));
  await reviewTab.getByRole('button', { name: 'Export options' }).click();
  await reviewTab.getByRole('menuitem', { name: /Print .*Save PDF.*Inline/ }).click();
  await reviewTab.emulateMedia({ media: 'print' });
  const printSign = reviewTab.locator('.print-report__row--added .print-report__sign').first();
  check('unified print signs use the customized light foreground for contrast',
    (await printSign.evaluate(el => getComputedStyle(el).color)) === 'rgb(17, 34, 51)');
  await reviewTab.close();
  console.log('Text parity browser checks passed.');
} finally {
  await browser?.close();
  preview.kill();
}
