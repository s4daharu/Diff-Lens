import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = Number(process.env.DIFFLENS_TEST_PORT ?? 4173);
const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? '  ok   ' : '  FAIL '}${name}${detail ? ' — ' + detail : ''}`);
};

const preview = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort',
], {
  stdio: 'ignore',
  detached: false,
});
process.once('exit', () => preview.kill());

const waitForServer = async (retries = 40) => {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`http://localhost:${PORT}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('preview server did not start');
};

try {
  await waitForServer();
} catch (err) {
  preview.kill();
  throw err;
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
const context = await browser.newContext();
const page = await context.newPage();
await page.addInitScript(() => {
  window.__diffLensPrintCalls = 0;
  window.print = () => {
    window.__diffLensPrintCalls += 1;
  };
});
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });

const ensureSidebarOpen = async () => {
  const button = page.getByRole('button', { name: 'Diff details', exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') {
    await button.click();
    await page.waitForSelector('.diff-sidebar');
  }
};

const openPanel = async (name, target = page) => {
  const button = target.getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  return target.getByRole('dialog', { name, exact: true });
};
const openFilters = () => openPanel('Comparison filters');

const openViewOptions = (target) => openPanel('View options', target);
const chooseView = async (choice, target) =>
  (await openViewOptions(target)).getByRole('radio', { name: choice, exact: true }).check();
const discard = (target = page) => target.getByRole('button', { name: 'Discard and continue' });
const startNewTextDiff = async (target = page) => {
  await target.getByRole('button', { name: 'New diff' }).click();
  await target.locator('.main--landing:visible').or(discard(target)).first().waitFor();
  if (await discard(target).isVisible()) await discard(target).click();
  await target.locator('.main--landing').waitFor();
};

const setViewOption = async (name, enabled) => {
  const menu = await openViewOptions();
  const item = menu.getByRole('switch', { name, exact: true });
  await item.setChecked(enabled);
  await item.focus();
  await page.keyboard.press('Escape');
};

check('no console/page errors on load', errors.length === 0, errors.join(' | '));
check('there is one text landing with both source editors',
  await page.getByRole('main').count() === 1 &&
  await page.getByRole('heading', { name: 'Compare text', exact: true }).isVisible() &&
  await page.getByRole('textbox', { name: 'Original text', exact: true }).isVisible() &&
  await page.getByRole('textbox', { name: 'Changed text', exact: true }).isVisible());

const isTextOnly = async () =>
  await page.getByRole('group', { name: 'Comparison type', includeHidden: true }).count() === 0 &&
  await page.getByRole('button', { name: /^Images?$/i, includeHidden: true }).count() === 0 &&
  await page.getByRole('tab', { name: /^Images?$/i, includeHidden: true }).count() === 0 &&
  await page.locator('.image-compare').count() === 0;
const header = page.getByRole('banner');
check('the text-only header has session actions and no comparison mode selector',
  await isTextOnly() &&
  await header.getByRole('button', { name: 'New diff', exact: true }).isVisible() &&
  await header.getByRole('button', { name: 'Saved comparisons', exact: true }).isVisible() &&
  await header.getByRole('button', { name: 'Open comparison session', exact: true }).isVisible());

const picker = (side) => page.locator(`.input-panel--${side} input[type=file]`);
const waitForImageRefusal = (name) =>
  page.locator('.toast').filter({ hasText: `Use a text file instead of "${name}".` }).waitFor();
const dropFile = async (target, name, type, body, side) => {
  const before = page.url();
  const prevented = await target.evaluate((node, { name, type, body, side }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([typeof body === 'string' ? body : Uint8Array.from(body)], name, { type }));
    const options = { bubbles: true, cancelable: true, dataTransfer: transfer,
      clientX: side === 'left' ? 8 : innerWidth - 8 };
    const over = new DragEvent('dragover', options);
    const drop = new DragEvent('drop', options);
    node.dispatchEvent(over);
    node.dispatchEvent(drop);
    // Synthetic drops alone do not navigate; verify the handlers actually
    // cancel the browser's native file-drop action on both paths.
    return over.defaultPrevented && drop.defaultPrevented;
  }, { name, type, body, side });
  await waitForImageRefusal(name);
  check(`rejecting ${name} cancels the default file drop without navigating`,
    prevented && page.url() === before);
};

// Loading only one source must keep the user in the source-entry workspace.
const leftChooserPromise = page.waitForEvent('filechooser');
await page.locator('.input-panel--left').getByRole('button', { name: 'Open file' }).click();
const leftChooser = await leftChooserPromise;
await leftChooser.setFiles({
  name: 'only-left.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('left source\n'),
});
await page.waitForTimeout(300);
check('one uploaded source stays on landing', await page.locator('.main--landing').isVisible());
check('one uploaded source does not open viewer', (await page.locator('.diff-view').count()) === 0);
const compareButton = page.getByRole('button', { name: 'Compare', exact: true });
check('Compare is disabled with only one source', await compareButton.isDisabled());

// MIME is enough to reject an image even when both its contents and suffix look like text.
await picker('right').setInputFiles({
  name: 'photo-as-notes.txt', mimeType: 'image/jpeg', buffer: Buffer.from('not a revised source'),
});
await waitForImageRefusal('photo-as-notes.txt');
check('an image picker refusal leaves a missing source unready',
  await compareButton.isDisabled() &&
  await page.getByRole('textbox', { name: 'Changed text', exact: true }).inputValue() === '' &&
  await page.locator('.input-panel--right .file-badge-name').count() === 0);

const rightChooserPromise = page.waitForEvent('filechooser');
await page.locator('.input-panel--right').getByRole('button', { name: 'Open file' }).click();
const rightChooser = await rightChooserPromise;
await rightChooser.setFiles({
  name: 'right.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('right source\n'),
});
await page.waitForFunction(() => ![...document.querySelectorAll('button')]
  .find((button) => button.textContent === 'Compare')?.disabled);
check('both uploads stay on the landing until Compare is pressed',
  await page.locator('.main--landing').isVisible() && (await page.locator('.diff-view').count()) === 0);

// The picker and both drop paths use the same policy. Text-encoded SVG is
// deliberately included: it can be read as text, but it is an image file.
const svgSource = '<svg xmlns="http://www.w3.org/2000/svg"><title>not a source</title></svg>';
await picker('left').setInputFiles({
  name: 'diagram.SVG', mimeType: 'text/plain', buffer: Buffer.from(svgSource),
});
await waitForImageRefusal('diagram.SVG');
await dropFile(page.locator('.input-panel--right textarea'),
  'vector-as-code.xml', 'image/svg+xml', svgSource, 'right');
await dropFile(page.locator('body'), 'preview.WEBP', '', 'not the original', 'left');
check('refused images preserve the text, names and readiness of both source panels',
  await page.getByRole('textbox', { name: 'Original text', exact: true }).inputValue() === 'left source\n' &&
  await page.getByRole('textbox', { name: 'Changed text', exact: true }).inputValue() === 'right source\n' &&
  (await page.locator('.input-panel--left .file-badge-name').textContent()) === 'only-left.txt' &&
  (await page.locator('.input-panel--right .file-badge-name').textContent()) === 'right.txt' &&
  await compareButton.isEnabled());
await compareButton.click();
await page.waitForSelector('.diff-view--side', { timeout: 5000 });
check('viewer opens after explicit Compare', true);
// The finished comparison also handles a page-wide drop when neither source
// panel is mounted. This 1×1 PNG has no extension or declared image MIME.
const pngBytes = [...Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO3sAAAAASUVORK5CYII=',
  'base64',
)];
await dropFile(page.locator('body'), 'opaque-file', 'application/octet-stream', pngBytes, 'right');
check('rejecting an unlabelled PNG leaves the compared text and filenames intact',
  await isTextOnly() &&
  (await page.locator('.source-chip__name').allTextContents()).join('|') === 'only-left.txt|right.txt' &&
  (await page.locator('.diff-view').textContent()).includes('left source') &&
  (await page.locator('.diff-view').textContent()).includes('right source'));
await startNewTextDiff();
await page.waitForSelector('.main--landing');

await page.getByRole('button', { name: 'Samples', exact: true }).click();
await page.getByRole('button', { name: 'Try with sample text' }).click();
await page.waitForSelector('.diff-view--side', { timeout: 5000 });

// Workspace mode: sources bar + toolbar + diff canvas. Details stay hidden
// until explicitly requested so the diff gets the full desktop width.
check('sources bar visible', await page.locator('.sources-bar').isVisible());
check('sidebar hidden by default', (await page.locator('.diff-sidebar').count()) === 0);
check(
  'details toggle starts collapsed',
  (await page.getByRole('button', { name: 'Diff details', exact: true }).getAttribute('aria-expanded')) === 'false',
);
check('toolbar visible', await page.locator('.diff-toolbar').isVisible());
const changeNav = page.getByRole('group', { name: 'Change navigation', exact: true });
await changeNav.getByRole('button', { name: 'Next change', exact: true }).click();
check('toolbar can navigate changes without opening Details',
  (await changeNav.getByRole('status').textContent())?.includes('Change 1 of') &&
  (await page.locator('.diff-row--active').count()) > 0);
check('merge buttons are available next to changes',
  (await page.locator('.diff-view .diff-merge-slot button').count()) > 0);

await page.getByRole('button', { name: 'Export options' }).click();
await page
  .getByRole('menuitem', { name: 'Print / Save PDF — Side by side' })
  .click();
await page.waitForSelector('.print-report[data-print-layout="side-by-side"]', {
  state: 'attached',
});
check(
  'side-by-side print action invokes browser print',
  (await page.evaluate(() => window.__diffLensPrintCalls)) === 1,
);
check(
  'print report includes local-generation disclosure',
  (await page.locator('.print-report__privacy').textContent())?.includes(
    'not uploaded',
  ),
);
check(
  'print report has one static row per report diff row',
  (await page.locator('.print-report tbody > tr').count()) > 0,
);
await page.emulateMedia({ media: 'print' });
check(
  'print media hides interactive app chrome',
  (await page.locator('.header').evaluate((el) => getComputedStyle(el).display)) ===
    'none',
);
check(
  'print report is visible under print media',
  (await page.locator('.print-report').evaluate((el) => getComputedStyle(el).display)) ===
    'block',
);
check(
  'print table header is configured to repeat',
  (await page
    .locator('.print-report__table thead')
    .evaluate((el) => getComputedStyle(el).display)) === 'table-header-group',
);
const samplePdf = await page.pdf({
  format: 'A4',
  landscape: true,
  printBackground: true,
});
check('browser can generate PDF from print report', samplePdf.length > 10000, `bytes=${samplePdf.length}`);
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.waitForTimeout(100);
check('print report unmounts after printing', (await page.locator('.print-report').count()) === 0);

await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
await page.waitForSelector('.print-report[data-print-layout="side-by-side"]', {
  state: 'attached',
});
check(
  'native browser print builds report for the current view',
  (await page.locator('.print-report').count()) === 1,
);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.waitForTimeout(100);
await ensureSidebarOpen();
check('sidebar opens on demand', await page.locator('.diff-sidebar').isVisible());
await page.getByRole('button', { name: 'Close details panel' }).click();
await page.waitForTimeout(100);
check('sidebar close hides details', (await page.locator('.diff-sidebar').count()) === 0);
check(
  'closing details restores toggle focus',
  await page.getByRole('button', { name: 'Diff details', exact: true }).evaluate(
    (button) => document.activeElement === button,
  ),
);
await ensureSidebarOpen();

const viewMenu = await openViewOptions();
check('the View panel holds every display setting',
  (await viewMenu.getByRole('switch').count()) === 3 && (await viewMenu.getByRole('radio').count()) === 8);
check('line wrap is disabled by default',
  !(await viewMenu.getByRole('switch', { name: 'Wrap long lines' }).isChecked()));
const viewTrigger = page.getByRole('button', { name: 'View options' });
await viewTrigger.click();
await viewTrigger.focus();
await page.keyboard.press('ArrowDown');
check('ArrowDown opens the View panel on its first control',
  await viewMenu.getByRole('radio').first().evaluate(el => document.activeElement === el));
await page.keyboard.press('ArrowRight');
check('arrow keys change a View choice without closing the panel',
  await viewMenu.getByRole('radio', { name: '10' }).isChecked());
await page.keyboard.press('ArrowLeft');
await page.keyboard.press('Escape');
check('Escape closes the View panel and restores focus',
  await viewTrigger.evaluate(el => document.activeElement === el) && !(await viewMenu.isVisible()));
const filters = await openFilters();
await filters.getByRole('switch', { name: 'Ignore whitespace' }).check();
await filters.getByRole('switch', { name: 'Ignore case' }).check();
const activeFilters = page.getByRole('group', { name: 'Active comparison filters' });
check('active filters stay visible above the diff',
  /Whitespace[\s\S]*Case/.test(await activeFilters.innerText()));
await page.keyboard.press('Escape');
await activeFilters.getByRole('button', { name: 'Stop ignoring Whitespace' }).click();
check('a filter can be removed from the strip, and focus stays nearby',
  !/Whitespace/.test(await activeFilters.innerText()) &&
  await page.getByRole('button', { name: 'Comparison filters' }).evaluate(el => document.activeElement === el));
await (await openFilters()).getByRole('button', { name: 'Turn all off' }).click();
check('turning all filters off removes the strip', (await activeFilters.count()) === 0);
await page.keyboard.press('Escape');

const rows = await page
  .locator('.diff-row--modified, .diff-row--added, .diff-row--deleted')
  .count();
check('diff rows render', rows > 5, `rows=${rows}`);

const pillText = await page.locator('.pill').allTextContents();
check('stats pills show', pillText.length === 4, pillText.join(', '));

const hlCount = await page.locator('.hl--add, .hl--del').count();
check('intra-line highlights render', hlCount > 0, `hl=${hlCount}`);

// change outline list in the sidebar
const changeItems = await page.locator('.change-item').count();
check('change section outline renders', changeItems > 0, `sections=${changeItems}`);
await page.locator('.change-item').first().click();
await page.waitForTimeout(300);
const activeRow = await page.locator('.diff-row--active').count();
check('section click highlights its changed rows', activeRow >= 1);
await page.waitForTimeout(100);
check(
  'section navigation focuses the announced diff row',
  await page.locator('.diff-row--active').first().evaluate(
    (row) => document.activeElement === row && !!row.getAttribute('aria-label'),
  ),
);

const minimap = page.getByRole('slider', { name: 'Difference minimap' });
check('minimap is keyboard accessible', await minimap.isVisible());
await minimap.focus();
await page.keyboard.press('End');
await page.waitForTimeout(150);
check(
  'minimap End jumps to the last mapped change',
  (await minimap.getAttribute('aria-valuenow')) ===
    (await minimap.getAttribute('aria-valuemax')),
);
await page.keyboard.press('Home');
check('minimap Home returns to first mapped change', (await minimap.getAttribute('aria-valuenow')) === '1');

const shortMinimap = await minimap.evaluate(gutter => {
  const gutterRect = gutter.getBoundingClientRect();
  const rowsRect = gutter.parentElement.querySelector('.diff-rows-container').getBoundingClientRect();
  const markerRect = gutter.lastElementChild.getBoundingClientRect();
  return {
    markerFits: markerRect.bottom <= rowsRect.bottom && rowsRect.bottom < gutterRect.bottom,
    x: markerRect.left + markerRect.width / 2 - gutterRect.left - gutter.clientLeft,
    y: markerRect.top + markerRect.height / 2 - gutterRect.top - gutter.clientTop,
  };
});
check('short-diff minimap markers fit within the rendered rows', shortMinimap.markerFits);
await minimap.click({ position: { x: shortMinimap.x, y: shortMinimap.y } });
check(
  'clicking the last short-diff minimap marker selects that change',
  (await minimap.getAttribute('aria-valuenow')) === (await minimap.getAttribute('aria-valuemax')),
);

// toggle inline view
await page.getByRole('tab', { name: 'Unified' }).click();
await page.waitForSelector('.diff-view--inline');
const signCount = await page.locator('.sign--added, .sign--deleted').count();
check('inline view shows signs', signCount > 0, `signs=${signCount}`);

// hide unchanged lines from the View menu, then restore the previous context
await chooseView('None');
await page.waitForTimeout(600);
const gapCount = await page.locator('.diff-row--gap').count();
check('hide unchanged lines produces gaps', gapCount >= 2, `gaps=${gapCount}`);
await chooseView('All');
await page.keyboard.press('Escape');
await page.waitForTimeout(600);

// ignore case option
await ensureSidebarOpen();

// Edit in the dock while the diff remains visible.
const editSources = () => page.getByRole('button', { name: 'Edit sources' }).click();
const closeEditor = () =>
  page.getByRole('button', { name: 'Done', exact: true }).click();

const editTrigger = page.getByRole('button', { name: 'Edit sources' });
await editTrigger.focus();
await editSources();
await page.waitForSelector('.source-editor');
const ta = page.locator('.source-editor .input-panel--left textarea');
const ta2 = page.locator('.source-editor .input-panel--right textarea');
const dock = page.getByRole('region', { name: 'Edit sources' });
const initialDockSize = (await dock.boundingBox()).height;
check('desktop editor opens as a compact dock', initialDockSize < 230, `height=${initialDockSize}`);
const dockHeight = dock.getByRole('slider', { name: 'Editor height' });
await dockHeight.fill('220');
check('the desktop dock can be resized', (await dock.boundingBox()).height > initialDockSize + 45);
await dockHeight.fill('150');
await dock.getByRole('button', { name: 'Changed', exact: true }).click();
await ta2.evaluate(textarea => textarea.focus());
check('single-source mode hides the other editor while keeping the diff visible',
  !(await ta.isVisible()) && await ta2.isVisible() && await page.locator('.diff-view').isVisible());
await dock.getByRole('button', { name: 'Both', exact: true }).click();
await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Original text');
check(
  'source editor initially focuses original text',
  await ta.evaluate((textarea) => document.activeElement === textarea),
);
check(
  'source editor is docked and does not block the result',
  await page.locator('.diff-view').isVisible() &&
  !(await page.locator('.source-editor').getAttribute('aria-modal')),
);
await ta.focus();
await ta.fill('HELLO WORLD\nsecond line\nthird line\n');
await ta2.fill('hello world\nsecond line\nthird line\n');
await ta2.evaluate((textarea) => textarea.setSelectionRange(5, 5));
await page.waitForSelector('.diff-view .diff-row--deleted:has-text("HELLO WORLD")');
check('live recomputation preserves editor focus and caret',
  await ta2.evaluate((textarea) => document.activeElement === textarea && textarea.selectionStart === 5));
await closeEditor();
await page.waitForTimeout(800);
check(
  'source editor restores focus to its opener',
  await editTrigger.evaluate((button) => document.activeElement === button),
);
let msgCount = await page.locator('.sidebar-identical-msg').count();
check('case-differing texts show as different (no identical banner)', msgCount === 0, `count=${msgCount}`);

// export menu: copy patch enabled, download works
await page.getByRole('button', { name: 'Export options' }).click();
await page.getByRole('menu', { name: 'Export options', exact: true }).waitFor();
const copyItem = page.getByRole('menuitem', { name: 'Copy patch' });
check('copy patch enabled', await copyItem.isEnabled());
const downloadPromise = page.waitForEvent('download');
await page.getByRole('menuitem', { name: 'Download .patch' }).click();
const download = await downloadPromise;
check('download works', download.suggestedFilename() === 'diff.patch', download.suggestedFilename());

await openFilters();
await page.getByLabel('Ignore case').check();
await page.waitForTimeout(800);
const msg = await page.locator('.sidebar-identical-msg').textContent();
check('filtered equality is not labeled identical',
  msg === 'No differences with current filters' &&
    (await page.locator('.sources-bar__same').innerText()).includes('No differences with current filters'), msg);

// swap from the sources bar
await page.getByLabel('Swap texts').click();
await editSources();
const leftVal = await ta.inputValue();
check('swap works', leftVal === 'hello world\nsecond line\nthird line\n', leftVal);

// identical texts state (editor is already open)
await ta.fill('same\n');
await ta2.fill('same\n');
await closeEditor();
await page.waitForTimeout(800);
const identical = await page.locator('.sidebar-identical-msg').count();
check('identical banner', identical === 1);

// file upload via file chooser inside the editor drawer
await editSources();
await ta.fill('file one\n');
await ta2.fill('');
const chooserPromise = page.waitForEvent('filechooser');
await page.locator('.source-editor .input-panel--right').getByRole('button', { name: 'Open file' }).click();
const chooser = await chooserPromise;
await chooser.setFiles({
  name: 'test.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('file one\nsecond\n'),
});
await page.waitForTimeout(800);
const rightVal = await ta2.inputValue();
check('file upload reads text', rightVal === 'file one\nsecond\n', rightVal);
await closeEditor();

// theme toggle
const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
await page.getByTitle(/light|dark mode/).click();
const themeAfter = await page.evaluate(() => document.documentElement.dataset.theme);
check('theme toggles', themeBefore !== themeAfter, `${themeBefore} → ${themeAfter}`);

// large-file smoke test: 2000 lines with edits.
// Values are set via evaluate: Playwright's CDP fill is slow for large
// strings in this headless environment, independent of the app under test.
let big = '';
for (let i = 0; i < 2000; i++) big += `line number ${i} with some content\n`;
const setValue = (locator, text) =>
  locator.evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value',
    ).set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
await editSources();
const t0 = Date.now();
await setValue(ta, big);
await setValue(ta2, big.replace('line number 1000', 'line number CHANGED'));
await closeEditor();
// view is currently Inline: a modified row renders as a '-'/'+' row pair
// It is outside the mounted virtual window until change navigation brings it into view.
await page.locator('.diff-view[data-virtualized="true"]').waitFor({ timeout: 20000 });
await page.getByRole('button', { name: 'Next change', exact: true }).click();
await page.locator('.diff-row--added').filter({ hasText: 'line number CHANGED' }).waitFor({ timeout: 20000 });
const perf = Date.now() - t0;
check('2000-line diff renders', true, `${perf}ms`);

// back to side-by-side: use the change outline to jump to a modification
// that starts outside the mounted virtual window.
await page.getByRole('tab', { name: 'Side by side' }).click();
await page.waitForSelector('.diff-view--side[data-virtualized="true"]', {
  timeout: 5000,
});
check(
  '2000-line diff is virtualized',
  (await page.locator('.diff-view--side').getAttribute('data-virtualized')) === 'true',
);
await ensureSidebarOpen();
await page.locator('.change-item').first().click();
await page.waitForSelector('.diff-row--modified.diff-row--active', { timeout: 5000 });
check(
  'off-screen change navigation mounts the target row',
  (await page.locator('.diff-row--modified.diff-row--active').count()) === 1,
);
await page.locator('.change-item').first().click();
await page.locator('.current-merge').getByRole('button', { name: /Apply Changed .* to Original/ }).click();
await page.waitForSelector('.sidebar-identical-msg', { timeout: 5000 });
check(
  'virtualized off-screen section can merge by source range',
  (await page.locator('.sidebar-identical-msg').count()) === 1,
);
await page.getByRole('button', { name: 'Undo merge' }).click();
await page.waitForSelector('.diff-row--modified', { timeout: 5000 });
check(
  'toolbar undo restores virtualized merge',
  (await page.locator('.diff-row--modified').count()) >= 1,
);

// wrap toggle: long line must wrap instead of horizontally scrolling
const longLine = 'y'.repeat(2000);
await editSources();
await setValue(ta, 'a\n' + longLine + '\nb\n');
await setValue(ta2, 'a\n' + longLine + '\nc\n');
await closeEditor();
await page.waitForTimeout(900);
const overflowBefore = await page.evaluate(() => {
  const s = document.querySelector('.diff-scroll');
  return s.scrollWidth - s.clientWidth;
});
check('no wrap: horizontal overflow present', overflowBefore > 200, `overflow=${overflowBefore}px`);
await setViewOption('Wrap long lines', true);
await page.waitForTimeout(900);
const overflowAfter = await page.evaluate(() => {
  const s = document.querySelector('.diff-scroll');
  return s.scrollWidth - s.clientWidth;
});
check('wrap on: no horizontal overflow', overflowAfter < 100, `overflow=${overflowAfter}px`);
await setViewOption('Wrap long lines', false);

// new diff: clears panels but keeps theme preference
const themeBeforeNew = await page.evaluate(() => document.documentElement.dataset.theme);
await page.getByRole('button', { name: 'New diff' }).click();
await discard().waitFor();
await page.getByRole('button', { name: 'Keep editing' }).click();
check('cancelling the unsaved prompt keeps the current comparison', await page.locator('.main--workspace').isVisible());
await startNewTextDiff();
await page.waitForTimeout(400);
const cleared =
  (await page.locator('.input-panel--left textarea').inputValue()) === '' &&
  (await page.locator('.input-panel--right textarea').inputValue()) === '';
const themeAfterNew = await page.evaluate(() => document.documentElement.dataset.theme);
check('new diff clears panels', cleared);
check('new diff keeps theme', themeBeforeNew === themeAfterNew, `${themeBeforeNew} → ${themeAfterNew}`);

// keyboard shortcuts: ctrl/cmd+2 inline, ctrl/cmd+1 side-by-side
await page.getByRole('button', { name: 'Samples', exact: true }).click();
await page.getByRole('button', { name: 'Try with sample text' }).click();
await page.waitForSelector('.diff-view--side', { timeout: 5000 });
await page.keyboard.press('Control+2');
await page.waitForSelector('.diff-view--inline');
check('ctrl+2 switches to inline view', true);
await page.keyboard.press('Control+1');
await page.waitForSelector('.diff-view--side');
check('ctrl+1 switches to side-by-side view', true);

// ctrl+e opens the source editor
await page.keyboard.press('Control+e');
await page.waitForSelector('.source-editor');
check('ctrl+e opens source editor', true);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
check('escape closes source editor', !(await page.locator('.source-editor').isVisible()));

// arrow keys navigate the view-mode tablist
await page.locator('.segmented__btn').first().focus();
await page.keyboard.press('ArrowRight');
await page.waitForSelector('.diff-view--inline');
check('arrow right switches view', true);
await page.locator('.segmented__btn').last().focus();
await page.keyboard.press('ArrowLeft');
await page.waitForSelector('.diff-view--side');

// ctrl+s downloads the patch
const dlPromise = page.waitForEvent('download');
await page.keyboard.press('Control+s');
const dl = await dlPromise;
check('ctrl+s downloads patch', dl.suggestedFilename() === 'diff.patch', dl.suggestedFilename());

// drop anywhere: files dropped on the page land in the nearer panel
await page.evaluate(() => {
  const dt = new DataTransfer();
  dt.items.add(new File(['dropped left\ncontent\n'], 'dropped.txt', { type: 'text/plain' }));
  document.dispatchEvent(
    new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 100 }),
  );
});
await page.waitForTimeout(400);
await editSources();
const droppedVal = await ta.inputValue();
check('drop anywhere fills left panel', droppedVal === 'dropped left\ncontent\n', droppedVal);

// very large diffs are windowed instead of truncated or fully mounted
let huge = '';
for (let i = 0; i < 25000; i++) huge += `row ${i}\n`;
await setValue(ta, huge);
await setValue(ta2, huge);
await closeEditor();
await page.waitForSelector('.diff-view[data-virtualized="true"]', { timeout: 20000 });
const rendered = await page.locator('.diff-row--equal').count();
check(
  'large diff mounts only a small window',
  rendered > 0 && rendered < 500,
  `mounted rows=${rendered}`,
);

await page.getByRole('button', { name: 'Export options' }).click();
await page
  .getByRole('menuitem', { name: 'Print / Save PDF — Side by side' })
  .click();
await page.waitForSelector('.print-report[data-print-layout="side-by-side"]', {
  state: 'attached',
  timeout: 10000,
});
const reportRowCount = await page.locator(
  '.print-report__table tbody > tr[data-source-row-index]',
).count();
check(
  'print report bypasses virtualization and contains the full large diff',
  reportRowCount === 25000,
  `report rows=${reportRowCount}`,
);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.waitForTimeout(100);
const virtualMetrics = await page.locator('.diff-scroll').evaluate((el) => ({
  scrollHeight: el.scrollHeight,
  clientHeight: el.clientHeight,
}));
check(
  'virtualized diff preserves the full scroll range',
  virtualMetrics.scrollHeight > virtualMetrics.clientHeight * 20,
  JSON.stringify(virtualMetrics),
);
await page.getByRole('button', { name: 'Find in diff', exact: true }).click();
const searchField = page.getByRole('textbox', { name: 'Search within diff' });
await searchField.fill('row 2499');
const searchStatus = page.getByRole('search', { name: 'Find in diff' }).getByRole('status');
check('search counts off-screen matches without double-counting unchanged lines',
  (await searchStatus.textContent())?.includes('11 matches'));
await searchField.press('Shift+Enter');
await page.waitForSelector('.search-match--active');
check('previous search wraps to the last virtualized match',
  (await searchStatus.textContent())?.includes('11 / 11') &&
  (await page.locator('.search-match--active').first().evaluate(
    (el) => el.closest('.cell__text')?.textContent,
  )) === 'row 24999');
await searchField.press('Enter');
check('next search wraps to the first match', (await searchStatus.textContent())?.includes('1 / 11'));
await searchField.press('Escape');

await page.locator('.diff-scroll').evaluate((el) => {
  el.scrollTop = el.scrollHeight;
  el.dispatchEvent(new Event('scroll'));
});
await page.waitForTimeout(500);
const tailText = await page.locator('.diff-row--equal .cell__text').last().textContent();
check(
  'virtualized diff can reach the final row',
  !!tailText && tailText.includes('row 24999'),
  tailText,
);
check(
  'render-all escape hatch is no longer needed',
  (await page.getByRole('button', { name: 'Render all' }).count()) === 0,
);

await editSources();
const scrollBeforeEdit = await page.locator('.diff-scroll').evaluate((el) => {
  el.scrollTop = 14000;
  return el.scrollTop;
});
await ta2.evaluate((textarea) => textarea.setSelectionRange(0, 0));
await ta2.press('Home');
await page.keyboard.insertText('updated ');
await page.waitForFunction(() => document.querySelector('.diff-change-nav [role=status]')?.textContent === '1 change');
check('live editing keeps the long diff at its current scroll position',
  Math.abs(await page.locator('.diff-scroll').evaluate((el) => el.scrollTop) - scrollBeforeEdit) < 60);
await closeEditor();

// uploaded file name appears in the patch header
await editSources();
const chooser2Promise = page.waitForEvent('filechooser');
await page.locator('.source-editor .input-panel--left').getByRole('button', { name: 'Open file' }).click();
const chooser2 = await chooser2Promise;
await chooser2.setFiles({
  name: 'orig.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('a\nb\n'),
});
await page.waitForTimeout(800);
await closeEditor();
const dl2Promise = page.waitForEvent('download');
await page.getByRole('button', { name: 'Export options' }).click();
await page.getByRole('menuitem', { name: 'Download .patch' }).click();
const dl2 = await dl2Promise;
const dl2Path = await dl2.path();
const patchText = readFileSync(dl2Path, 'utf8');
check('patch header uses uploaded name', patchText.includes('--- orig.txt'), patchText.split('\n')[0]);

// interactive gap expansion
await startNewTextDiff();
await page.getByRole('button', { name: 'Samples', exact: true }).click();
await page.getByRole('button', { name: 'Try with sample text' }).click();
await page.waitForSelector('.diff-view--side', { timeout: 5000 });
await ensureSidebarOpen();
await chooseView('None');
await page.waitForTimeout(600);
const gapBtnsBefore = await page.locator('.gap-btn').count();
check('gap buttons present with context 0', gapBtnsBefore > 0, `gapBtns=${gapBtnsBefore}`);
const initialRowsCount = await page.locator('.diff-row').count();
await page.locator('.gap-btn--all').first().evaluate((el) => el.click());
await page.waitForTimeout(600);
const afterExpandRowsCount = await page.locator('.diff-row').count();
const gapBtnsAfter = await page.locator('.gap-btn').count();
check(
  'expanding gap reveals content and removes its placeholder',
  gapBtnsAfter < gapBtnsBefore && afterExpandRowsCount >= initialRowsCount,
  `rows ${initialRowsCount} → ${afterExpandRowsCount}; gap buttons ${gapBtnsBefore} → ${gapBtnsAfter}`,
);

// diff navigation
await chooseView('All');
await page.keyboard.press('Escape');
await page.waitForTimeout(600);
const navLabel = await page.locator('.diff-change-nav [role=status]').textContent();
check('diff nav displays section count', !!navLabel && navLabel.includes('change'), navLabel);
await page.locator('.diff-change-nav').getByRole('button', { name: 'Next change', exact: true }).click();
await page.waitForTimeout(300);
const navLabelAfter = await page.locator('.diff-change-nav [role=status]').textContent();
check('nav next updates section index', !!navLabelAfter && navLabelAfter.includes('1 of'), navLabelAfter);
const activeRowNav = await page.locator('.diff-row--active').count();
check('active change section highlighted', activeRowNav >= 1);
const activeItem = await page.locator('.change-item--active').count();
check('active section outline item highlighted', activeItem === 1);

// diff search
await page.getByRole('button', { name: 'Find in diff', exact: true }).click();
await page.waitForSelector('.diff-search-input');
await page.locator('.diff-search-input').fill('greet');
await page.waitForTimeout(300);
const matchesCount = await page.locator('.search-match').count();
check('search matches highlighted', matchesCount > 0, `matches=${matchesCount}`);
await page.locator('.diff-search-clear').click();
await page.getByRole('button', { name: 'Close search', exact: true }).click();

// section merge actions, repeated recomputation, and undo/redo
await startNewTextDiff();
await page.waitForSelector('.main--landing');
const mergeOriginal =
  'old first\nkeep\nold one\nold two\nanchor\nold last';
const mergeChanged =
  'new first\nkeep\nnew one\nnew two\nanchor\nnew last';
await page.locator('.input-panel--left textarea').fill(mergeOriginal);
await page.locator('.input-panel--right textarea').fill(mergeChanged);
await compareButton.click();
await page.waitForSelector('.diff-view--side', { timeout: 5000 });

await page
  .locator('.diff-view .diff-merge-slot .merge-actions')
  .first()
  .getByRole('button', { name: /Apply Original .* to Changed/ })
  .click();
await page.waitForTimeout(650);
check(
  'inline Original to Changed resolves a beginning section without Details',
  (await page.locator('.diff-view .diff-merge-slot .merge-actions').count()) === 2 &&
    (await page.locator('.diff-sidebar').count()) === 0,
);

await ensureSidebarOpen();
await page.locator('.change-item').first().click();
await page.locator('.current-merge').getByRole('button', { name: /Apply Changed .* to Original/ }).click();
await page.waitForTimeout(650);
check(
  'multi-line merge recomputes remaining sections',
  (await page.locator('.change-item-row').count()) === 1,
);

await page.locator('.change-item').first().click();
await page.locator('.current-merge').getByRole('button', { name: /Apply Changed .* to Original/ }).click();
await page.waitForSelector('.sidebar-identical-msg', { timeout: 5000 });
check('repeated section merges can resolve the comparison', true);
check(
  'redo is empty before undo',
  await page.getByRole('button', { name: 'Redo merge' }).isDisabled(),
);

for (let i = 0; i < 3; i++) {
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(650);
}
await editSources();
check(
  'three undo operations restore exact source contents',
  (await ta.inputValue()) === mergeOriginal &&
    (await ta2.inputValue()) === mergeChanged,
);
await closeEditor();

for (let i = 0; i < 3; i++) {
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(650);
}
await page.waitForSelector('.sidebar-identical-msg', { timeout: 5000 });
check('three redo operations resolve the comparison again', true);

// moved-block detection and navigation
await startNewTextDiff();
await page.waitForSelector('.main--landing');
const moveOld = [
  'header',
  'moved alpha line with unique payload',
  'moved beta line with unique payload',
  'anchor one',
  'anchor two',
  'anchor three',
  'anchor four',
  'anchor five',
  'footer',
  '',
].join('\n');
const moveNew = [
  'header',
  'anchor one',
  'anchor two',
  'anchor three',
  'anchor four',
  'anchor five',
  'footer',
  'moved alpha line with unique payload',
  'moved beta line with unique payload',
  '',
].join('\n');
await page.locator('.input-panel--left textarea').fill(moveOld);
await page.locator('.input-panel--right textarea').fill(moveNew);
await compareButton.click();
await page.waitForSelector('.diff-row--moved-from', { timeout: 5000 });
check(
  'moved block gets distinct from/to rows',
  (await page.locator('.diff-row--moved-from').count()) >= 2 &&
    (await page.locator('.diff-row--moved-to').count()) >= 2,
);
check(
  'moved row has accessible description',
  (await page.locator('.diff-row--moved-from').first().getAttribute('aria-label'))?.includes(
    'Moved from here',
  ),
);
await ensureSidebarOpen();
check(
  'moved-only navigation is available',
  (await page.getByRole('group', { name: 'Moved section navigation' }).count()) === 1,
);
const firstMovedItem = page.locator('.change-item[data-move-role]').first();
await firstMovedItem.click();
const firstMovedRole = await firstMovedItem.getAttribute('data-move-role');
await page.getByRole('button', { name: /Jump to paired moved section/ }).first().click();
await page.waitForTimeout(250);
const pairedActiveRole = await page
  .locator('.change-item--active')
  .getAttribute('data-move-role');
check(
  'paired move link jumps to opposite location',
  !!firstMovedRole && !!pairedActiveRole && firstMovedRole !== pairedActiveRole,
  `${firstMovedRole} → ${pairedActiveRole}`,
);
await page.getByRole('button', { name: 'Next moved section' }).click();
await page.waitForTimeout(200);
check(
  'next moved navigation keeps a moved section active',
  (await page.locator('.change-item--active[data-move-role]').count()) === 1,
);
await page.locator('.change-item[data-move-role]').first().click();
await page.locator('.current-merge').getByRole('button', { name: /Apply Changed .* to Original/ }).click();
await page.waitForSelector('.sidebar-identical-msg', { timeout: 5000 });
check('moved pair merges atomically in one action', true);
await page.keyboard.press('Control+z');
await page.waitForSelector('.diff-row--moved-from', { timeout: 5000 });
check('undo restores the moved pair', true);
await page.keyboard.press('Control+Shift+z');
await page.waitForSelector('.sidebar-identical-msg', { timeout: 5000 });
check('redo reapplies the moved pair', true);

// custom ignore rules + Smart precision
await editSources();
await ta.fill('2026-11-12T10:00:00Z request ready\n');
await ta2.fill('2026-11-12T10:00:09Z request ready\n');
await closeEditor();
await page.waitForTimeout(700);
await ensureSidebarOpen();
await openFilters();
await page.getByRole('button', { name: '+ Add rule' }).click();
await page.getByLabel('Ignore rule 1 type').selectOption('regex');
await page
  .getByLabel('Ignore rule 1 pattern')
  .fill('\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z');
await page.getByLabel('Enable ignore rule 1').check();
await page.waitForTimeout(700);
check(
  'custom regex ignore hides volatile timestamp change',
  (await page.locator('.sidebar-identical-msg').count()) === 1,
);

const rawPatchDownload = page.waitForEvent('download');
await page.getByRole('button', { name: 'Export options' }).click();
await page.getByRole('menuitem', { name: 'Download .patch' }).click();
const rawPatch = await rawPatchDownload;
const rawPatchText = readFileSync(await rawPatch.path(), 'utf8');
check(
  'patch export remains raw and replayable under ignore rules',
  rawPatchText.includes('-2026-11-12T10:00:00Z request ready') &&
    rawPatchText.includes('+2026-11-12T10:00:09Z request ready'),
  rawPatchText,
);

await openFilters();
await page.getByRole('button', { name: '+ Add rule' }).click();
await page.getByLabel('Ignore rule 2 type').selectOption('regex');
await page.getByLabel('Ignore rule 2 pattern').fill('(');
check(
  'invalid regex is reported inline',
  (await page.locator('.ignore-rule__error').last().textContent())?.includes(
    'Invalid regex',
  ),
);
check(
  'invalid regex cannot be enabled',
  await page.getByLabel('Enable ignore rule 2').isDisabled(),
);
await page.getByLabel('Remove ignore rule 2').click();

await chooseView('Smart');
check('Smart precision is selectable',
  await page.getByRole('radio', { name: 'Smart' }).isChecked());
await page.keyboard.press('Escape');

// preset samples dropdown
await page.getByRole('button', { name: 'Samples' }).click();
await page.getByRole('group', { name: 'Sample comparisons', exact: true }).waitFor();
await page.getByRole('group', { name: 'Sample comparisons', exact: true })
  .getByRole('button', { name: /API Config/ }).click();
await discard().click();
await page.waitForTimeout(600);
await editSources();
const jsonVal = await ta.inputValue();
check('preset loaded JSON text', jsonVal.includes('CloudMetrics'), jsonVal.slice(0, 40));

// text tools transform
const testJson = '{"z": 100, "a": 200}';
await ta.fill(testJson);
await page.locator('.source-editor .input-panel--left').getByRole('button', { name: 'Text tools', exact: true }).click();
await page.waitForSelector('.dropdown-item >> text=Format / Prettify JSON');
await page.getByRole('menuitem', { name: 'Format / Prettify JSON' }).click();
await page.waitForTimeout(300);
const formattedVal = await ta.inputValue();
check('text tool formatted JSON', formattedVal.includes('\n  "z": 100'), formattedVal);
await ta.fill('alpha\nbeta\n');
const unchangedSide = await ta2.inputValue();
await page.locator('.source-editor .input-panel--left').getByRole('button', { name: 'Text tools', exact: true }).click();
await page.getByRole('menuitem', { name: 'Replace line breaks with spaces' }).click();
check('flatten replaces each line break only in the selected source',
  (await ta.inputValue()) === 'alpha beta ' && (await ta2.inputValue()) === unchangedSide);
const variantOriginal = '“quoted”\nday—night';
const variantChanged = '"quoted"\nday-night';
await ta.fill(variantOriginal);
await ta2.fill(variantChanged);
await closeEditor();
await openFilters();
await page.getByLabel('Ignore quote style').check();
await page.getByLabel('Ignore dash style').check();
await page.waitForSelector('.sidebar-identical-msg', { timeout: 5000 });
await editSources();
check('quote and dash filters leave both editor sources untouched',
  (await ta.inputValue()) === variantOriginal && (await ta2.inputValue()) === variantChanged);
await closeEditor();
await openFilters();
await page.getByLabel('Ignore dash style').uncheck();
await page.getByLabel('Ignore quote style').uncheck();
await page.waitForSelector('.diff-row--modified', { timeout: 5000 });

// keyboard shortcuts modal
await page.getByTitle(/Keyboard shortcuts/).click();
await page.waitForSelector('.modal-card');
const modalVisible = await page.locator('.modal-card').isVisible();
check('shortcuts modal opens', modalVisible);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const modalClosed = !(await page.locator('.modal-card').isVisible());
check('shortcuts modal closes on Escape', modalClosed);

// named comparison session round-trip
await startNewTextDiff();
await page.getByRole('button', { name: 'Samples' }).click();
await page.getByRole('group', { name: 'Sample comparisons', exact: true })
  .getByRole('button', { name: /API Config/ }).click();
await page.waitForSelector('.diff-view--side', { timeout: 5000 });
await page.getByRole('tab', { name: 'Unified' }).click();
await setViewOption('Wrap long lines', true);
await setViewOption('Line numbers', false);
await chooseView('3');
await chooseView('Smart');
await openFilters();
await page.getByLabel('Ignore line endings').check();
await page.getByRole('button', { name: '+ Add rule' }).click();
await page.getByLabel('Ignore rule 1 pattern').fill('CloudMetrics');
await page.getByLabel('Enable ignore rule 1').check();

const sessionDownloadPromise = page.waitForEvent('download');
await page.getByRole('button', { name: 'Export options' }).click();
await page.getByRole('menuitem', { name: 'Export comparison session' }).click();
const sessionDialog = page.getByRole('dialog', { name: 'Export comparison session' });
check('session export takes keyboard focus to the session name',
  await sessionDialog.getByLabel('Session name').evaluate(el => el === document.activeElement));
await page.keyboard.press('Escape');
await sessionDialog.waitFor({ state: 'hidden' });
check('cancelling session export restores focus to Export',
  await page.getByRole('button', { name: 'Export options' }).evaluate(el => el === document.activeElement));
await page.getByRole('button', { name: 'Export options' }).click();
await page.getByRole('menuitem', { name: 'Export comparison session' }).click();
await sessionDialog.getByLabel('Session name').fill('API Review');
await sessionDialog.getByRole('button', { name: 'Download session', exact: true }).click();
const sessionDownload = await sessionDownloadPromise;
check(
  'session export uses named .difflens.json file',
  sessionDownload.suggestedFilename() === 'api-review.difflens.json',
  sessionDownload.suggestedFilename(),
);
const sessionPath = await sessionDownload.path();
const savedSessionText = readFileSync(sessionPath, 'utf8');
const savedSession = JSON.parse(savedSessionText);
check(
  'session export contains sources and preferences',
  savedSession.format === 'difflens-session' &&
    savedSession.name === 'API Review' &&
    savedSession.sources?.original?.name === 'config.v1.json' &&
    savedSession.preferences?.viewMode === 'inline' &&
    savedSession.preferences?.options?.context === 3 &&
    savedSession.preferences?.options?.granularity === 'smart' &&
    savedSession.preferences?.options?.ignoreRules?.[0]?.enabled === true,
  JSON.stringify(savedSession.preferences),
);

// Move the app to different preferences before importing, proving import restores them.
await page.getByRole('tab', { name: 'Side by side' }).click();
await setViewOption('Wrap long lines', false);
await setViewOption('Line numbers', true);
await chooseView('All');
await openFilters();
await page.getByLabel('Ignore line endings').uncheck();

await startNewTextDiff();
const sessionChooserPromise = page.waitForEvent('filechooser');
await page.getByRole('button', { name: 'Open comparison session' }).click();
const sessionChooser = await sessionChooserPromise;
await sessionChooser.setFiles({
  name: 'api-review.difflens.json',
  mimeType: 'application/json',
  buffer: Buffer.from(savedSessionText),
});
await page.waitForSelector('.diff-view--inline', { timeout: 5000 });
check(
  'session import restores its name',
  (await page.locator('.sources-session-name').textContent())?.includes('API Review'),
);
check(
  'session import restores source filenames',
  (await page.locator('.source-chip__name').allTextContents()).join('|') ===
    'config.v1.json|config.v2.json',
  (await page.locator('.source-chip__name').allTextContents()).join('|'),
);
check(
  'session import restores line-number preference',
  await page.locator('.diff-view--inline').evaluate((view) =>
    view.classList.contains('no-line-nums'),
  ),
);
{
  const menu = await openViewOptions();
  check(
    'session import restores line-wrap preference',
    (await menu
      .getByRole('switch', { name: 'Wrap long lines' })
      .isChecked()),
  );
}
check('session import restores context option',
  await page.getByRole('radio', { name: '3', exact: true }).isChecked());
check('session import restores Smart precision',
  await page.getByRole('radio', { name: 'Smart' }).isChecked());
await openFilters();
check('session import restores ignore-line-endings option',
  await page.getByLabel('Ignore line endings').isChecked());
check(
  'session import restores custom ignore rules',
  (await page.getByLabel('Ignore rule 1 pattern').inputValue()).length > 0 &&
    (await page.getByLabel('Enable ignore rule 1').isChecked()),
);

await page.getByRole('button', { name: 'Export options' }).click();
await page.getByRole('menuitem', { name: 'Print / Save PDF — Inline' }).click();
await page.waitForSelector('.print-report[data-print-layout="inline"]', {
  state: 'attached',
});
const reportText = await page.locator('.print-report').textContent();
check(
  'inline report includes session name and filenames',
  !!reportText &&
    reportText.includes('API Review') &&
    reportText.includes('config.v1.json') &&
    reportText.includes('config.v2.json'),
  reportText?.slice(0, 250),
);
check(
  'inline report discloses active options and custom ignore rule',
  !!reportText &&
    reportText.includes('Precision: Smart') &&
    reportText.includes('Context: 3 unchanged lines around changes') &&
    reportText.includes('Ignore line-ending style') &&
    reportText.includes('Ignore literal: “CloudMetrics”'),
);
check(
  'inline report has generated timestamp',
  (await page.locator('.print-report time').getAttribute('datetime'))?.includes(
    'T',
  ),
);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.waitForTimeout(100);

const namesBeforeSessionMerge = (
  await page.locator('.source-chip__name').allTextContents()
).join('|');
await ensureSidebarOpen();
await page.locator('.change-item').first().click();
await page.locator('.current-merge').getByRole('button', { name: /Apply Changed .* to Original/ }).click();
await page.waitForTimeout(700);
check(
  'merge keeps session name and source filenames',
  (await page.locator('.sources-session-name').textContent())?.includes(
    'API Review',
  ) &&
    (await page.locator('.source-chip__name').allTextContents()).join('|') ===
      namesBeforeSessionMerge &&
    (await page.locator('.main--workspace').count()) === 1,
);
await page.getByRole('button', { name: 'Undo merge' }).click();
await page.waitForTimeout(700);

// Invalid imports must leave the current comparison intact.
const invalidChooserPromise = page.waitForEvent('filechooser');
await page.getByRole('button', { name: 'Open comparison session' }).click();
const invalidChooser = await invalidChooserPromise;
await invalidChooser.setFiles({
  name: 'unsupported.difflens.json',
  mimeType: 'application/json',
  buffer: Buffer.from(
    JSON.stringify({ ...savedSession, version: 999, name: 'Bad Session' }),
  ),
});
await page.waitForTimeout(250);
check(
  'invalid session import does not replace current comparison',
  (await page.locator('.sources-session-name').textContent())?.includes('API Review'),
);
check(
  'invalid session import reports unsupported version',
  (await page.locator('.toast').textContent())?.includes('unsupported version 999'),
);

// On-device saved comparisons: create, autosave, reopen after reload, rename, save manually and delete.
const savedButton = page.getByRole('button', { name: 'Saved comparisons' });
const saveStatus = page.locator('.sources-save__status');
check('unnamed work is visibly unsaved', (await saveStatus.innerText()) === 'Unsaved');
await page.getByRole('button', { name: 'Save comparison locally' }).click();
const savedDialog = page.getByRole('dialog', { name: 'Saved comparisons' });
await savedDialog.getByLabel('New comparison name').fill('Local comparison');
await savedDialog.getByLabel('Automatically save edits').check();
await savedDialog.getByRole('button', { name: 'Save as new comparison' }).click();
await savedDialog.waitFor({ state: 'hidden' });
check('saved comparison has a workspace name without downloading',
  (await page.locator('.sources-session-name').textContent())?.includes('Local comparison') &&
  (await saveStatus.innerText()) === 'Saved locally');
await editSources();
await ta2.fill('Autorecovered changed text\n');
await page.getByRole('button', { name: 'New diff' }).click();
await page.locator('.main--landing').waitFor();
await page.reload({ waitUntil: 'networkidle' });
await page.locator('.main--landing').waitFor();
await savedButton.click();
await savedDialog.getByRole('button', { name: 'Open Local comparison' }).click();
await page.locator('.diff-view--inline').waitFor();
await editSources();
check('reopening an autosaved comparison after reload restores its edits and view',
  (await ta2.inputValue()) === 'Autorecovered changed text\n', (await ta2.inputValue()).slice(0, 40));
await closeEditor();
await savedButton.click();
await savedDialog.getByRole('button', { name: 'Rename', exact: true }).click();
await savedDialog.getByLabel('Rename comparison').fill('Renamed comparison');
await savedDialog.getByRole('button', { name: 'Save name' }).click();
await savedDialog.getByRole('button', { name: 'Open Renamed comparison' }).waitFor();
await savedDialog.getByLabel('Autosave edits', { exact: true }).uncheck();
await savedDialog.getByRole('button', { name: 'Close saved comparisons' }).click();
await editSources();
await ta2.fill('Manually saved changed text\n');
await closeEditor();
check('edits to a manual save are visibly unsaved', (await saveStatus.innerText()) === 'Unsaved');
await page.getByRole('button', { name: 'Save comparison locally' }).click();
await page.locator('[data-save-status="saved"]').waitFor();
await editSources();
await ta2.fill('Unsaved edit');
await startNewTextDiff();
await savedButton.click();
await savedDialog.getByRole('button', { name: 'Open Renamed comparison' }).click();
await editSources();
check('autosave can be disabled and manual updates remain saved',
  (await ta2.inputValue()) === 'Manually saved changed text\n');
await closeEditor();
await savedButton.click();
await savedDialog.getByRole('button', { name: 'Delete', exact: true }).click();
await savedDialog.getByRole('button', { name: 'Confirm delete' }).click();
await savedDialog.getByText('No comparisons saved yet.').waitFor();
await page.keyboard.press('Escape');
check('deleting the saved copy leaves the open comparison in the editor',
  await page.locator('.main--workspace').isVisible());

await savedButton.click();
await savedDialog.getByLabel('New comparison name').fill('Multi-tab comparison');
await savedDialog.getByLabel('Automatically save edits').check();
await savedDialog.getByRole('button', { name: 'Save as new comparison' }).click();
await savedDialog.waitFor({ state: 'hidden' });
const otherTab = await context.newPage();
await otherTab.goto(`http://localhost:${PORT}/`);
await otherTab.getByRole('button', { name: 'Saved comparisons' }).click();
await otherTab.getByRole('button', { name: 'Open Multi-tab comparison' }).click();
await otherTab.waitForFunction(() =>
  document.querySelector('.text-confirm[open]') || !document.querySelector('.saved-dialog[open]'));
if (await discard(otherTab).isVisible()) await discard(otherTab).click();
await otherTab.getByRole('button', { name: 'Edit sources' }).click();
await otherTab.getByRole('textbox', { name: 'Changed text' }).fill('Newer change from another tab');
await otherTab.getByRole('button', { name: 'New diff' }).click();
await otherTab.locator('.main--landing').waitFor();
await otherTab.close();
await editSources();
await ta2.fill('Working change in a stale tab');
await page.getByRole('button', { name: 'New diff' }).click();
await page.locator('.toast').filter({ hasText: 'changed in another tab' }).waitFor();
check('a conflicting autosave does not clear the working copy',
  (await ta2.inputValue()) === 'Working change in a stale tab');
await savedButton.click();
await savedDialog.getByRole('button', { name: 'Open Multi-tab comparison' }).click();
await discard().click();
await editSources();
check('a stale tab cannot overwrite a newer saved comparison',
  (await ta2.inputValue()) === 'Newer change from another tab');
await closeEditor();

// A superseded worker job must not delay or replace the newly requested comparison.
const workerPage = await browser.newPage();
await workerPage.addInitScript(() => {
  const NativeWorker = window.Worker;
  let created = 0;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.first = ++created === 1;
    }
    postMessage(...args) {
      if (this.first) {
        window.__testObsoleteRequestStarted = true;
        return;
      }
      super.postMessage(...args);
    }
    terminate() {
      if (this.first) window.__testObsoleteRequestCancelled = true;
      super.terminate();
    }
  };
});
await workerPage.goto(`http://localhost:${PORT}/`);
await workerPage.getByRole('textbox', { name: 'Original text' }).fill('old source');
await workerPage.getByRole('textbox', { name: 'Changed text' }).fill('first revision');
await workerPage.getByRole('button', { name: 'Compare', exact: true }).click();
await workerPage.waitForFunction(() => window.__testObsoleteRequestStarted);
await workerPage.getByRole('button', { name: 'Edit sources' }).click();
await workerPage.getByRole('textbox', { name: 'Changed text' }).fill('second revision');
await workerPage.locator('.diff-view .cell__text').filter({ hasText: 'second revision' }).waitFor({ timeout: 5000 });
check('live editing cancels an obsolete active worker request',
  await workerPage.evaluate(() => window.__testObsoleteRequestCancelled === true));
await workerPage.close();

// A textarea round-trip must not silently rewrite file names or line endings.
const rawTextPage = await context.newPage();
await rawTextPage.goto(`http://localhost:${PORT}/`);
await startNewTextDiff(rawTextPage);
for (const [side, name] of [['left', 'before-crlf.txt'], ['right', 'after-crlf.txt']]) {
  await rawTextPage.locator(`.input-panel--${side} input[type=file]`).setInputFiles({
    name, mimeType: 'text/plain', buffer: Buffer.from('alpha\r\nbeta\r\ngamma\r\n'),
  });
}
await rawTextPage.getByRole('button', { name: 'Compare', exact: true }).click();
await rawTextPage.getByText('Texts are identical', { exact: true }).waitFor();
await rawTextPage.getByRole('tab', { name: 'Side by side' }).click();
await rawTextPage.getByRole('button', { name: 'Edit sources' }).click();
const rawChanged = rawTextPage.getByRole('textbox', { name: 'Changed text' });
await rawChanged.press('Control+Home');
await rawChanged.press('End');
await rawChanged.pressSequentially('!');
await rawTextPage.locator('.diff-row--modified').first().waitFor();
check('editing one CRLF line changes only that line and preserves the filename',
  (await rawTextPage.locator('.diff-row--modified').count()) === 1 &&
  (await rawTextPage.locator('.source-chip__name').allTextContents()).includes('after-crlf.txt'));
await rawTextPage.getByRole('button', { name: 'Done' }).click();
const cancelImportPromise = rawTextPage.waitForEvent('filechooser');
await rawTextPage.getByRole('button', { name: 'Open comparison session' }).click();
await (await cancelImportPromise).setFiles({
  name: 'api-review.difflens.json',
  mimeType: 'application/json',
  buffer: Buffer.from(savedSessionText),
});
await rawTextPage.getByRole('dialog', { name: 'Open this comparison session?' }).waitFor();
await rawTextPage.keyboard.press('Escape');
await rawTextPage.getByRole('dialog', { name: 'Open this comparison session?' }).waitFor({ state: 'hidden' });
check('cancelling a valid session import keeps unsaved work',
  (await rawTextPage.locator('.source-chip__name').allTextContents()).includes('after-crlf.txt') &&
    (await rawTextPage.locator('.diff-row--modified').count()) === 1);
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
await rawTextPage.getByRole('button', { name: 'Export options' }).click();
await rawTextPage.getByRole('menuitem', { name: 'Copy Original text' }).click();
await rawTextPage.locator('.toast').filter({ hasText: 'Copied Original text' }).waitFor();
check('direct source copy does not require opening the editor',
  (await rawTextPage.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') === 'alpha\nbeta\ngamma\n');
await rawTextPage.getByRole('button', { name: 'Export options' }).click();
const changedDownloadPromise = rawTextPage.waitForEvent('download');
await rawTextPage.getByRole('menuitem', { name: 'Download Changed text' }).click();
const changedDownload = await changedDownloadPromise;
check('direct source download retains the edited CRLF bytes and original filename',
  changedDownload.suggestedFilename() === 'after-crlf.txt' &&
    readFileSync(await changedDownload.path(), 'utf8') === 'alpha!\r\nbeta\r\ngamma\r\n');

// File reads are asynchronous. Verify replacement checks the latest workspace,
// not the save status or draft from when the chooser was used.
await rawTextPage.getByRole('button', { name: 'Save comparison locally' }).click();
const rawSaved = rawTextPage.getByRole('dialog', { name: 'Saved comparisons' });
await rawSaved.getByLabel('New comparison name').fill('CRLF saved copy');
await rawSaved.getByRole('button', { name: 'Save as new comparison' }).click();
await rawTextPage.locator('[data-save-status="saved"]').waitFor();
await rawTextPage.evaluate(() => {
  const original = File.prototype.text;
  File.prototype.text = async function () {
    if (this.name === 'slow-session.difflens.json' || this.name === 'slow-source.txt') {
      await new Promise(resolve => { window.__releaseTextRead = resolve; });
    }
    return original.call(this);
  };
});
const delayedImport = rawTextPage.waitForEvent('filechooser');
await rawTextPage.getByRole('button', { name: 'Open comparison session' }).click();
await (await delayedImport).setFiles({
  name: 'slow-session.difflens.json',
  mimeType: 'application/json',
  buffer: Buffer.from(savedSessionText),
});
await rawTextPage.waitForFunction(() => !!window.__releaseTextRead);
await rawTextPage.getByRole('button', { name: 'Edit sources' }).click();
await rawChanged.fill('Edited while session loads');
await rawTextPage.evaluate(() => {
  window.__releaseTextRead();
  delete window.__releaseTextRead;
});
await rawTextPage.getByRole('dialog', { name: 'Open this comparison session?' }).waitFor();
await rawTextPage.getByRole('button', { name: 'Keep editing' }).click();
check('a session read started from a saved workspace protects edits made while it loads',
  (await rawChanged.inputValue()) === 'Edited while session loads');

await rawTextPage.locator('.source-editor .input-panel--right input[type=file]').setInputFiles({
  name: 'slow-source.txt', mimeType: 'text/plain', buffer: Buffer.from('Older load'),
});
await rawTextPage.waitForFunction(() => !!window.__releaseTextRead);
await rawChanged.fill('Newer text input');
await rawTextPage.evaluate(() => {
  window.__releaseTextRead();
  delete window.__releaseTextRead;
});
await rawTextPage.locator('.diff-view .cell__text').filter({ hasText: 'Newer text input' }).waitFor();
check('a delayed source load cannot overwrite newer typing',
  (await rawChanged.inputValue()) === 'Newer text input');
// The same source can receive a window drop and a panel file choice.
await rawTextPage.evaluate(() => {
  const readText = File.prototype.text;
  File.prototype.text = async function () {
    if (this.name.startsWith('pending-')) {
      return new Promise(resolve => {
        const text = this.name === 'pending-window.txt' ? 'Window source' : 'Later panel source';
        (window.__pendingSourceReads ??= {})[this.name] = () => resolve(text);
      });
    }
    return readText.call(this);
  };
  window.__dropOlderSource = name => {
    const data = new DataTransfer();
    data.items.add(new File(['Window source'], name, { type: 'text/plain' }));
    window.dispatchEvent(new DragEvent('drop', {
      dataTransfer: data, clientX: innerWidth - 20, cancelable: true,
    }));
  };
});
await rawTextPage.evaluate(() => window.__dropOlderSource('pending-window.txt'));
await rawTextPage.waitForFunction(() => !!window.__pendingSourceReads?.['pending-window.txt']);
await rawTextPage.locator('.source-editor .input-panel--right input[type=file]').setInputFiles({
  name: 'pending-panel.txt', mimeType: 'text/plain', buffer: Buffer.from('Later panel source'),
});
await rawTextPage.waitForFunction(() => !!window.__pendingSourceReads?.['pending-panel.txt']);
await rawTextPage.evaluate(async () => {
  window.__pendingSourceReads['pending-window.txt']();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
await rawTextPage.evaluate(() => window.__pendingSourceReads['pending-panel.txt']());
await rawTextPage.waitForFunction(() => document.querySelector('.input-panel--right textarea')?.value !== 'Newer text input');
check('a later panel choice owns its side across pending window drops',
  (await rawChanged.inputValue()) === 'Later panel source');

await rawTextPage.close();

const abapPage = await browser.newPage();
await abapPage.goto(`http://localhost:${PORT}/`);
for (const [side, action] of [['left', 'before'], ['right', 'after']]) {
  await abapPage.locator(`.input-panel--${side} input[type=file]`).setInputFiles({
    name: `${action}.abap`, mimeType: 'text/plain',
    buffer: Buffer.from(`REPORT z_diff.\nDATA lv_text TYPE string.\nWRITE '${action}'.\n`),
  });
}
await abapPage.getByRole('button', { name: 'Compare', exact: true }).click();
await abapPage.waitForFunction(() => {
  const tokens = [...document.querySelectorAll('.diff-row--equal .cell__text span[style]')];
  const keyword = tokens.find(el => el.textContent === 'DATA');
  const variable = tokens.find(el => el.textContent?.includes('lv_text'));
  return keyword && variable && getComputedStyle(keyword).color !== getComputedStyle(variable).color;
});
check('uploaded ABAP sources show syntax colors alongside the diff',
  (await abapPage.locator('.diff-row--modified').count()) === 1);
check('unchanged tokens on modified lines keep their syntax colors',
  (await abapPage.locator('.diff-row--modified .cell__text span[style]').filter({ hasText: /^WRITE$/ }).count()) === 2);
const abapView = abapPage.getByRole('button', { name: 'View options' });
const languageMenuItem = abapPage.getByRole('button', { name: /^Language:/ });
const languageDialog = abapPage.getByRole('dialog', { name: 'Syntax language' });
const languageSelect = languageDialog.getByRole('combobox', { name: 'Language' });
const chooseLanguage = async (value) => {
  await abapView.click();
  await languageMenuItem.click();
  await languageSelect.selectOption(value);
  await languageDialog.getByRole('button', { name: 'Apply language' }).click();
  await languageDialog.waitFor({ state: 'hidden' });
};
await abapView.click();
check('the View menu exposes the detected ABAP language',
  (await languageMenuItem.textContent())?.trim() === 'Language: Auto (ABAP)');
await abapPage.keyboard.press('Escape');
await chooseLanguage('text');
check('Plain text turns off syntax colors without changing the diff',
  (await abapPage.locator('.diff-view .cell__text span[style*="color"]').count()) === 0 &&
  (await abapPage.locator('.diff-row--modified').count()) === 1);
await chooseLanguage('abap');
await abapPage.getByRole('button', { name: 'Save comparison locally' }).click();
const abapSaved = abapPage.getByRole('dialog', { name: 'Saved comparisons' });
await abapSaved.getByLabel('New comparison name').fill('ABAP override');
await abapSaved.getByRole('button', { name: 'Save as new comparison' }).click();
await abapSaved.waitFor({ state: 'hidden' });
await chooseLanguage('json');
await abapPage.getByRole('button', { name: 'Saved comparisons' }).click();
await abapSaved.getByRole('button', { name: 'Open ABAP override' }).click();
await discard(abapPage).click();
await abapSaved.waitFor({ state: 'hidden' });
await abapView.click();
check('reopening a saved comparison restores its manual language choice',
  (await languageMenuItem.textContent())?.trim() === 'Language: ABAP');
await abapPage.keyboard.press('Escape');
const languageExport = abapPage.waitForEvent('download');
await abapPage.getByRole('button', { name: 'Export options' }).click();
await abapPage.getByRole('menuitem', { name: 'Export comparison session' }).click();
await abapPage.getByRole('button', { name: 'Download session' }).click();
const exportedLanguageSession = JSON.parse(readFileSync(await (await languageExport).path(), 'utf8'));
check('session export includes the manual language override', exportedLanguageSession.preferences.syntaxLanguage === 'abap');
await abapPage.close();

// Check the narrow layout, text entry and a search hit inside hidden context.
const mobile = await browser.newPage({ viewport: { width: 320, height: 844 }, hasTouch: true });
await mobile.goto(`http://localhost:${PORT}/`);
check('Compare is reachable without scrolling on a narrow screen',
  await mobile.getByRole('button', { name: 'Compare', exact: true }).evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  }));
const mobileOriginal = mobile.getByRole('textbox', { name: 'Original text' });
const mobileChanged = mobile.getByRole('textbox', { name: 'Changed text' });
const mobileContext = Array.from({ length: 40 }, (_, i) => i === 27 ? 'hidden needle' : `context ${i}`).join('\n');
await mobileOriginal.fill(`${mobileContext}\noriginal change\ntrailing context`);
await mobileChanged.fill(`${mobileContext}\n`);
await mobileChanged.pressSequentially('revised change');
await mobileChanged.press('Enter');
await mobileChanged.pressSequentially('trailing context');
check('narrow text entry remains open after both sources have text',
  (await mobileChanged.inputValue()).endsWith('revised change\ntrailing context') &&
    !(await mobile.locator('.diff-view').isVisible()));
await mobile.getByRole('button', { name: 'Compare', exact: true }).click();
await mobile.locator('.diff-view').waitFor();
check('narrow results default to Unified with wrapping',
  (await mobile.getByRole('tab', { name: 'Unified' }).getAttribute('aria-selected')) === 'true' &&
    await mobile.locator('.diff-scroll').evaluate(el => el.classList.contains('diff-scroll--wrap') &&
      el.scrollWidth === el.clientWidth));
const mobileDetails = mobile.getByRole('button', { name: 'Diff details' });
await mobileDetails.click();
const mobileSheet = mobile.getByRole('dialog', { name: 'Diff details' });
check('mobile Details opens a bottom sheet in the viewport',
  await mobileSheet.evaluate(el => el.open && Math.abs(el.getBoundingClientRect().bottom - innerHeight) < 2));
await mobile.keyboard.press('Escape');
await mobileSheet.waitFor({ state: 'hidden' });
check('closing the mobile sheet returns focus to Details',
  await mobileDetails.evaluate(el => el === document.activeElement));
await mobile.getByRole('button', { name: 'Edit sources' }).click();
const mobileDock = mobile.getByRole('region', { name: 'Edit sources' });
await mobileDock.getByRole('button', { name: 'Changed', exact: true }).click();
check('the narrow editor switches between one source at a time',
  !(await mobileOriginal.isVisible()) && await mobileChanged.isVisible());
await mobileDock.getByRole('button', { name: 'Done' }).click();
await chooseView('None', mobile);
check('the View panel fits a 320px screen', await mobile.getByRole('dialog', { name: 'View options' }).evaluate(el => {
  const box = el.getBoundingClientRect();
  return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth;
}));
await mobile.keyboard.press('Escape');
const tinyGap = mobile.locator('.diff-row--gap').filter({ hasText: 'Reveal 1 line' });
await tinyGap.waitFor();
check('a one-line gap has only one appropriately labeled 44px action',
  (await tinyGap.getByRole('button').count()) === 1 &&
  (await tinyGap.getByRole('button', { name: 'Reveal 1 line', exact: true }).boundingBox()).height >= 44);
const longGap = mobile.locator('.diff-row--gap').filter({ hasText: '40 lines hidden' });
check('large gaps offer first, last, and all reveal actions',
  (await longGap.getByRole('button').allTextContents()).map(text => text.trim()).join('|') ===
    'Show first 10|Reveal all|Show last 10');
check('gap controls fit the diff without horizontal overflow at 320px',
  await mobile.locator('.diff-scroll').evaluate(el => el.scrollWidth === el.clientWidth));
const touchMerge = mobile.locator('.diff-merge-slot button');
const firstTouchMerge = await touchMerge.first().boundingBox();
const secondTouchMerge = await touchMerge.last().boundingBox();
check('touch merge buttons show their directions and have large hit targets',
  (await touchMerge.allInnerTexts()).join('|') === 'Changed → Original|Original → Changed' &&
  firstTouchMerge.height >= 44 && secondTouchMerge.height >= 44 &&
  firstTouchMerge.y === secondTouchMerge.y);
await mobile.getByRole('button', { name: 'Find in diff', exact: true }).click();
const mobileSearch = mobile.getByRole('textbox', { name: 'Search within diff' });
await mobileSearch.fill('hidden needle');
check('hidden context is included in the match count', (await mobile.getByRole('search')
  .getByRole('status').textContent()) === '1 match' && !(await mobile.locator('.search-match').count()));
await mobileSearch.press('Enter');
await mobile.locator('.search-match--active').waitFor();
check('search reveals only the matching hidden line while keeping other context collapsed',
  (await mobile.locator('.search-match--active').textContent()) === 'hidden needle' &&
    (await mobile.locator('.diff-row--gap').count()) > 0);
check('opening the search bar and jumping does not widen the narrow layout',
  await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await mobileSearch.press('Escape');
await tinyGap.getByRole('button', { name: 'Reveal 1 line', exact: true }).press('Enter');
await mobile.locator('.diff-row--equal').filter({ hasText: 'trailing context' }).waitFor();
check('keyboard reveal keeps focus in the diff',
  await mobile.locator('.diff-scroll').evaluate(el => document.activeElement === el));
await mobile.getByRole('tab', { name: 'Side by side' }).click();
await mobile.reload({ waitUntil: 'networkidle' });
check('an explicit narrow-screen view choice survives reload',
  (await mobile.getByRole('tab', { name: 'Side by side' }).getAttribute('aria-selected')) === 'true');
await startNewTextDiff(mobile);
const touchSections = 900;
const touchInput = (word) => Array.from({ length: touchSections }, (_, i) =>
  `${word} value ${i + 1}\nunchanged anchor ${i + 1}`).join('\n');
await mobileOriginal.waitFor({ state: 'visible' });
await mobileChanged.waitFor({ state: 'visible' });
await setValue(mobileOriginal, touchInput('original'));
await setValue(mobileChanged, touchInput('revised'));
await mobile.getByRole('button', { name: 'Compare', exact: true }).click();
await mobile.locator('.diff-view[data-virtualized="true"]').waitFor();
await mobile.getByRole('button', { name: 'Previous change', exact: true }).click();
await mobile.waitForFunction(() => {
  const row = document.querySelector('.diff-row--active');
  const scroller = document.querySelector('.diff-scroll');
  if (!row?.textContent.includes('revised value 900') || !scroller) return false;
  const bounds = row.getBoundingClientRect();
  const viewport = scroller.getBoundingClientRect();
  return bounds.top < viewport.bottom && bounds.bottom > viewport.top;
});
// Access the measured window, not just the first render using estimates.
await mobile.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
check('touch change navigation reaches an off-screen action strip in a virtualized diff',
  (await mobile.locator('.diff-row--active').filter({ hasText: 'revised value 900' })
    .locator('.diff-merge-slot button').count()) === 2);
await mobile.close();



check('no errors accumulated', errors.length === 0, errors.join(' | '));

await browser.close();
preview.kill();

const fails = results.filter((r) => !r.ok).length;
console.log(`\n${fails === 0 ? 'ALL BROWSER TESTS PASSED' : fails + ' BROWSER FAILURES'}`);
process.exit(fails === 0 ? 0 : 1);
