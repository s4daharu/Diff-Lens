// Opt-in; synthetic inputs only. See docs/large-text-benchmark.md.
import { chromium } from 'playwright';
import { parseArgs } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cases, fixture } from './fixtures/largeLog.mjs';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://127.0.0.1:41955' },
  cases: { type: 'string', default: 'sparse-5,sparse-9.5,crlf-10,wide-10,dense-9.5,over-limit' },
  profiles: { type: 'string', default: 'desktop,mobile' },
  'file-input': { type: 'string', default: 'memory' },
} });
const origin = new URL(values.url);
if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) ||
    origin.username || origin.password || origin.hash || origin.search) throw Error('Loopback preview required');
const transport = values['file-input'];
if (!['memory', 'disk'].includes(transport)) throw Error('Use --file-input memory or disk');
const names = values.cases.split(',');
const profiles = values.profiles.split(',');
if (!names.every(name => Object.hasOwn(cases, name)) || !profiles.every(p => ['desktop','mobile'].includes(p))) {
  throw Error('Unknown fixture or profile');
}
const emit = data => console.log(JSON.stringify(data));
const round = n => typeof n === 'number' ? Math.round(n) : null;

function instrument() {
  const p = window.__dl = { files: {}, ready: {}, workers: [], longTasks: [], compare: null };
  const time = () => performance.now();
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) p.longTasks.push([entry.startTime, entry.duration]);
  });
  observer.observe({ type: 'longtask', buffered: true });
  document.addEventListener('change', e => {
    const side = e.target.closest('.input-panel--left') ? 'left' : 'right';
    if (e.target.type === 'file') p.files[side] = time();
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.textContent.trim() === 'Compare') p.compare = time();
  }, true);
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', ({ data }) => {
        if (data.kind === 'display' || data.kind === 'patch') {
          p.workers.push({ id: data.id, kind: data.kind, ms: time(),
            ...(data.kind === 'display' ? { ok: data.ok, aborted: !!data.result?.aborted, rows: data.result?.rows?.length } :
              { available: typeof data.patch === 'string', reason: data.patchUnavailableReason }) });
        }
      });
    }
  };
  const watch = new MutationObserver(() => {
    for (const side of ['left', 'right']) {
      if (p.files[side] && !p.ready[side] && document.querySelector('.input-panel--' + side + ' .file-badge-name')) {
        p.ready[side] = time();
      }
    }
    if (p.compare && !p.usable && document.querySelector('.diff-view .diff-row') &&
        document.querySelector('button[aria-label="Next change"]:not(:disabled)')) p.usable = time();
    const notice = p.compare && document.querySelector('.notice[role=alert], .notice strong');
    if (notice && !p.refusal) p.refusal = { ms: time(), notice: notice.textContent.trim() };
  });
  watch.observe(document, { subtree: true, childList: true, attributes: true });
}
async function measure(browser, profile, name) {
  const spec = cases[name];
  const mobile = profile === 'mobile';
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 300)));
  let blocked = 0;
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin.origin) return route.continue();
    blocked++;
    return route.abort();
  });
  let fixtureDir;
  try {
    if (transport === 'disk') {
      fixtureDir = await mkdtemp(join(tmpdir(), 'difflens-synthetic-'));
      for (const side of spec.reject ? ['left'] : ['left', 'right']) {
        await writeFile(join(fixtureDir, side + '-synthetic.log'), fixture(spec, side === 'right'), { flag: 'wx', mode: 0o600 });
      }
    }
    if (mobile) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    }
    await page.addInitScript(instrument);
    await page.goto(origin.href);
    const panel = side => page.locator('.input-panel--' + side);
    const load = async (side, changed) => {
      const file = side + '-synthetic.log';
      await panel(side).locator('input[type=file]').setInputFiles(fixtureDir ? join(fixtureDir, file) : {
        name: file, mimeType: 'text/plain', buffer: fixture(spec, changed),
      });
      if (!spec.reject) await panel(side).getByText(file, { exact: true }).waitFor();
    };
    await load('left', false);
    if (spec.reject) {
      await page.locator('.toast').filter({ hasText: '10 MB limit' }).waitFor();
      const untouched = await panel('left').locator('textarea').evaluate(el => !el.value.length);
      const disabled = await page.getByRole('button', { name: 'Compare', exact: true }).isDisabled();
      return { outcome: untouched && disabled ? 'size-limit-enforced' : 'size-limit-regression', errors, blocked };
    }
    await load('right', true);
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await page.waitForFunction(() => window.__dl.usable || window.__dl.refusal);
    let navigation = null;
    let patch = null;
    if (await page.evaluate(() => !!window.__dl.usable)) {
      const count = page.locator('.diff-change-nav .diff-nav-count');
      const from = await count.textContent();
      const navStart = await page.evaluate(() => performance.now());
      await page.getByRole('button', { name: 'Next change', exact: true }).click();
      await page.waitForFunction(prev => document.querySelector('.diff-change-nav .diff-nav-count')?.textContent !== prev, from);
      navigation = { before: from, after: await count.textContent(),
        ms: round((await page.evaluate(() => performance.now())) - navStart) };
      // Patch completion is not a prerequisite for a usable display.
      try {
        await page.waitForFunction(() => window.__dl.workers.some(w => w.kind === 'patch'), undefined, { timeout: 12000 });
        patch = 'reply';
      } catch (e) { if (e.name !== 'TimeoutError') throw e; patch = 'no-reply-within-12s'; }
    }
    const metrics = await page.evaluate(() => {
      const p = window.__dl;
      const ms = v => typeof v === 'number' ? Math.round(v - p.compare) : null;
      const tasks = p.longTasks.filter(([start]) => start >= p.files.left);
      const maxTask = items => Math.round(items.reduce((max, [, duration]) => Math.max(max, duration), 0));
      const view = document.querySelector('.diff-view');
      return { uploadsMs: Object.fromEntries(['left', 'right'].map(s => [s, Math.round(p.ready[s] - p.files[s])])),
        usableMs: ms(p.usable), refusal: p.refusal && { reason: p.refusal.notice, afterMs: ms(p.refusal.ms) },
        workers: p.workers.map(w => ({ ...w, ms: ms(w.ms) })), virtualized: view?.dataset.virtualized === 'true',
        mountedRows: view?.querySelectorAll('.diff-row').length ?? 0,
        longTasksOver50ms: tasks.length, maxLongTaskMs: maxTask(tasks),
        maxTaskStartedBeforeCompareMs: maxTask(tasks.filter(([t]) => t < p.compare)),
        maxTaskStartedSinceCompareMs: maxTask(tasks.filter(([t]) => t >= p.compare)) };
    });
    return { outcome: metrics.refusal ? 'comparison-refused' : 'rendered', ...metrics, navigation, patch, errors, blocked };
  } finally {
    try { await context.close(); }
    finally { if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true }); }
  }
}
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
try {
  emit({ schema: 2, transport, browser: browser.version(), source: origin.href, dateUtc: new Date().toISOString(), profiles, names });
  for (const profile of profiles) for (const name of names) {
    const info = { profile, rate: profile === 'mobile' ? 4 : 1, name, bytesPerSource: cases[name].bytes };
    try {
      const result = await measure(browser, profile, name);
      emit({ ...info, ...result });
      if (result.errors.length || result.outcome === 'size-limit-regression' ||
          (result.outcome === 'comparison-refused' && !cases[name].dense)) process.exitCode = 1;
    } catch (error) {
      emit({ ...info, outcome: 'incomplete', error: error.message.slice(0, 500) });
      process.exitCode = 1;
    }
  }
} finally { await browser.close(); }
