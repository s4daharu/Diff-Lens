import { spawn } from 'node:child_process';
import * as playwright from 'playwright';

const PORT = Number(process.env.DIFFLENS_TEST_PORT ?? 4182);
// Also runs in Firefox, which represents selections around unselectable text differently.
const BROWSER = process.env.DIFFLENS_TEST_BROWSER ?? 'chromium';
const url = `http://localhost:${PORT}/`;
const preview = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort',
], { stdio: 'ignore' });
process.once('exit', () => preview.kill());
for (let i = 0; ; i++) {
  if (await fetch(url).then(r => r.ok, () => false)) break;
  if (i === 40) throw new Error('preview server did not start');
  await new Promise(r => setTimeout(r, 250));
}
const browser = await playwright[BROWSER].launch({
  executablePath: BROWSER === 'chromium' ? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE : undefined,
});

const newPage = async () => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  if (BROWSER === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.addInitScript(() => {
    addEventListener('copy', event => {
      window.copied = event.defaultPrevented
        ? event.clipboardData.getData('text/plain') : getSelection().toString();
    });
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  return page;
};
const compare = async (page, original, changed, view) => {
  await page.getByRole('textbox', { name: 'Original text', exact: true }).fill(original.join('\n'));
  await page.getByRole('textbox', { name: 'Changed text', exact: true }).fill(changed.join('\n'));
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.getByRole('tab', { name: view, exact: true }).click();
  await page.locator(view === 'Unified' ? '.diff-view--inline' : '.diff-view--side').waitFor();
};
/** What Ctrl+C supplies. Reading the event lets pages run at once without sharing a clipboard. */
const copyText = async (page) => {
  await page.evaluate(() => { window.copied = 'nothing copied'; });
  await page.keyboard.press('ControlOrMeta+c');
  return page.evaluate(() => window.copied);
};
const page = await newPage();

const results = [];
const check = (name, actual, expected) => {
  const ok = actual === expected;
  results.push(ok);
  console.log(`${ok ? '  ok   ' : '  FAIL '}${name}`
    + (ok ? '' : `\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`));
};

// Covers equal, modified, deleted-only, added-only and genuinely blank lines.
const original = ['start', 'old two', 'removed a', 'removed b', 'same', '', '  indented', 'finish'];
const changed = ['start', 'new two', 'same', '', '  indented', 'inserted', 'finish'];
await compare(page, original, changed, 'Side by side');

/** Drag between two lines on one side, copy, and return the clipboard text. */
const dragCopy = async (side, from, to) => {
  const box = async (text) => {
    const cells = page.locator('.diff-row:not(.diff-row--gap)');
    for (let i = 0; i < await cells.count(); i++) {
      const cell = cells.nth(i).locator('.cell').nth(side === 'old' ? 0 : 1).locator('.cell__text');
      if (await cell.count() && await cell.textContent() === text) return cell.evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const { left, right, top, height } = range.getBoundingClientRect();
        return { left, right, y: top + height / 2 };
      });
    }
    throw new Error(`no ${side} line ${text}`);
  };
  const [a, b] = [await box(from), await box(to)];
  const down = a.y <= b.y;
  await page.mouse.move(down ? a.left + 1 : a.right + 3, a.y);
  await page.mouse.down();
  await page.mouse.move(down ? b.right + 3 : b.left + 1, b.y, { steps: 12 });
  await page.mouse.up();
  return copyText(page);
};

check('dragging down the changed side copies only changed lines',
  await dragCopy('new', 'start', 'finish'), changed.join('\n'));
if (BROWSER === 'chromium') {
  check('the system clipboard receives the same text',
    await page.evaluate(() => navigator.clipboard.readText()), changed.join('\n'));
}
check('dragging down the original side copies only original lines',
  await dragCopy('old', 'start', 'finish'), original.join('\n'));
check('dragging up the changed side copies only changed lines',
  await dragCopy('new', 'finish', 'start'), changed.join('\n'));
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await dragCopy('old', 'start', 'finish');
check('a drag can start on the other side of the selected rows',
  await dragCopy('new', 'same', 'inserted'), 'same\n\n  indented\ninserted');
check('the opposite side is not highlighted',
  await page.evaluate(() => getComputedStyle(document.querySelector('.cell[data-side="old"]')).userSelect), 'none');

// Partial first and last lines keep only the characters inside the selection.
const copySelection = () => copyText(page);
await page.evaluate(() => {
  const cells = [...document.querySelectorAll('.cell[data-side="new"] .cell__text')];
  const textOf = line => document.createTreeWalker(
    cells.find(cell => cell.textContent === line), NodeFilter.SHOW_TEXT).nextNode();
  getSelection().setBaseAndExtent(textOf('start'), 2, textOf('same'), 3);
});
check('partly selected lines copy only their selected characters', await copySelection(), 'art\nnew two\nsam');

await page.locator('.cell[data-side="old"] .cell__text').first().dblclick({ position: { x: 8, y: 8 } });
check('double-clicking a word still copies that word', await copySelection(), 'start');
await page.locator('.cell[data-side="new"] .cell__text').nth(1).click({ position: { x: 8, y: 8 }, clickCount: 3 });
check('triple-clicking a line copies that line', (await copySelection()).replace(/\n$/, ''), 'new two');

// Long diffs unmount rows far from the viewport, taking the selection's ends with them.
const LINES = 1500;
const source = (word) => Array.from({ length: LINES }, (_, i) =>
  i % 5 === 4 ? '' : i % 3 ? `same ${i}` : `${word} ${i}`);
const longPage = async (view) => {
  const long = await newPage();
  await compare(long, source('old'), source('new'), view);
  await long.locator('.diff-view[data-virtualized="true"]').waitFor();
  await long.mouse.move(700, 500); // Wheel events go to whatever is under the pointer.
  const cellOf = (text, side) => long.locator(`.cell${side ? `[data-side="${side}"]` : ''} .cell__text`)
    .filter({ hasText: new RegExp(`^${text}$`) });
  return {
    page: long,
    /** Put a line on screen, scrolling the way a wheel does, in steps that keep rows mounted. */
    async scrollTo(text, side) {
      const line = cellOf(text, side);
      const target = Number(text.split(' ')[1]);
      for (let i = 0; i < 200; i++) {
        const box = await line.count() ? await line.boundingBox() : null;
        if (box && box.y > 172 && box.y < 780) return;
        const first = await long.evaluate(() => Number([...document.querySelectorAll('[data-virtual-index] .cell__text')]
          .find(node => node.getBoundingClientRect().top > 250 && node.textContent)?.textContent.split(' ')[1]));
        await long.mouse.wheel(0, box ? box.y - 500 : target > first ? 700 : -700);
        await long.waitForTimeout(30);
      }
      throw new Error(`could not reach ${text}`);
    },
    async point(text, side, atEnd) {
      const rect = await cellOf(text, side).evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const { left, right, top, height } = range.getBoundingClientRect();
        return { left, right, y: top + height / 2 };
      });
      return [atEnd ? rect.right + 3 : rect.left + 1, rect.y];
    },
    async drag(from, to, side) {
      const down = Number(from.split(' ')[1]) < Number(to.split(' ')[1]);
      await this.scrollTo(from, side);
      await long.mouse.move(...await this.point(from, side, !down));
      await long.mouse.down();
      await long.mouse.move(700, 500, { steps: 3 });
      await this.scrollTo(to, side);
      await long.mouse.move(...await this.point(to, side, down), { steps: 3 });
      await long.mouse.up();
      await long.waitForTimeout(60);
    },
    /** First and last highlighted lines among the mounted rows. */
    highlighted: (side) => long.evaluate(side => {
      const ranges = Array.from({ length: getSelection().rangeCount }, (_, i) => getSelection().getRangeAt(i));
      const lines = [...document.querySelectorAll(`.cell[data-side="${side}"] .cell__text`)]
        .filter(node => node.textContent && ranges.some(range => range.intersectsNode(node)))
        .map(node => node.textContent);
      return `${lines[0]} to ${lines.at(-1)}`;
    }, side),
  };
};
const slice = (word, from, to) => source(word).slice(from, to + 1).join('\n');

const longCases = [
  async () => {
    const t = await longPage('Side by side');
    await t.drag('new 3', 'new 903', 'new');
    check('a long downward drag copies every changed line', await copyText(t.page), slice('new', 3, 903));
    await t.scrollTo('new 3', 'new');
    check('scrolling back highlights from the line the drag began on',
      (await t.highlighted('new')).split(' to ')[0], 'new 3');
    check('scrolling back keeps the whole selection', await copyText(t.page), slice('new', 3, 903));
    await t.page.mouse.click(...await t.point('same 7', 'new', true));
    check('clicking elsewhere forgets the long selection', (await copyText(t.page)).replace('nothing copied', ''), '');
  },
  async () => {
    const t = await longPage('Side by side');
    await t.drag('old 903', 'old 303', 'old');
    check('a long upward drag copies every original line', await copyText(t.page), slice('old', 303, 903));
    await t.drag('new 303', 'new 306', 'new');
    check('a new short selection replaces the long one', await copyText(t.page), slice('new', 303, 306));
    await t.scrollTo('new 903', 'new');
    check('a selection scrolled fully out of view still copies', await copyText(t.page), slice('new', 303, 306));
    await t.scrollTo('new 303', 'new');
    check('and is highlighted again when it returns', await t.highlighted('new'), 'new 303 to new 306');
  },
  async () => {
    const t = await longPage('Side by side');
    await t.page.mouse.click(...await t.point('new 3', 'new'));
    await t.scrollTo('new 603', 'new');
    await t.page.keyboard.down('Shift');
    await t.page.mouse.click(...await t.point('new 603', 'new', true));
    await t.page.keyboard.up('Shift');
    check('Shift+click after a long scroll copies from the first click', await copyText(t.page), slice('new', 3, 603));
  },
  async () => {
    const t = await longPage('Unified');
    await t.drag('same 1', 'same 601');
    const expected = source('new').slice(1, 602)
      .flatMap((line) => line.startsWith('new') ? [line.replace('new', 'old'), line] : [line]);
    // Consecutive changes may be grouped, so compare the lines and the ends rather than their order.
    const actual = (await copyText(t.page)).split('\n');
    check('a long unified drag copies every line',
      JSON.stringify([actual[0], actual.at(-1), ...actual.toSorted()]),
      JSON.stringify(['same 1', 'same 601', ...expected.toSorted()]));
  },
];
const attempt = run => run().catch(error => check(`long selection: ${error.message}`, false, true));
// Firefox gives focus, and so selection and copying, to one page at a time.
if (BROWSER === 'chromium') await Promise.all(longCases.map(attempt));
else for (const run of longCases) await attempt(run);

await browser.close();
preview.kill();
process.exit(results.every(Boolean) ? 0 : 1);
