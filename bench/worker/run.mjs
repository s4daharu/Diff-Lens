import { Worker } from 'node:worker_threads';
import { getHeapStatistics } from 'node:v8';
import { parseArgs } from 'node:util';
import { MiB, endings, makeFixture, shapes } from './fixtures.mjs';

const { values } = parseArgs({ options: {
  size: { type: 'string', default: 'smoke' },
  shape: { type: 'string', default: 'all' },
  eol: { type: 'string', default: 'all' },
} });
const sizes = new Map([['smoke', 64 * 1024], ['1', MiB], ['5', 5 * MiB], ['10', 10 * MiB], ['20', 20 * MiB]]);
if (!sizes.has(values.size)) throw new Error('--size must be smoke, 1, 5, 10 or 20 (MiB per side)');
function select(value, choices) {
  if (value === 'all') return choices;
  if (choices.includes(value)) return [value];
  throw new Error(`Expected all or one of: ${choices.join(', ')}`);
}
const selectedEndings = select(values.eol, endings);
const selectedShapes = select(values.shape, shapes);
const timeoutMs = 20000;
const oldSpaceMb = 384;
const rssStopBytes = 768 * MiB;
const parentHeapLimitBytes = getHeapStatistics().heap_size_limit;
if (values.size !== 'smoke' && parentHeapLimitBytes > 432 * MiB) {
  throw new Error('For non-smoke measurements, launch node with --max-old-space-size=384');
}
const ms = n => Math.round(n * 10) / 10;

async function measure(size, eol, shape) {
  const row = { sizeBytesPerFile: size, eol, shape };
  const initAt = performance.now();
  let worker;
  let watchdog;
  let sample;
  let peakRss = process.memoryUsage.rss();
  let stage = 'startup';
  try {
    const { oldText, newText, changedRows } = makeFixture({ size, eol, shape });
    row.changedInputRows = changedRows;
    let sentAt;
    let displayAt;
    worker = new Worker(new URL('./bridge.mjs', import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: oldSpaceMb, maxYoungGenerationSizeMb: 32 },
    });
    await new Promise((resolve, reject) => {
      const observeRss = () => {
        peakRss = Math.max(peakRss, process.memoryUsage.rss());
        if (peakRss > rssStopBytes) reject(new Error('process RSS stop threshold exceeded'));
      };
      function arm(name) {
        stage = name;
        clearTimeout(watchdog);
        watchdog = setTimeout(() => reject(new Error(`${name} timeout`)), timeoutMs);
      }
      arm('startup');
      sample = setInterval(observeRss, 50);
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`worker exited before completion (${code})`)));
      worker.on('message', ({ ready, reply, timing, workerHeapUsed }) => {
        try {
          const now = performance.now();
          observeRss();
          if (ready && stage === 'startup') {
            row.setupMs = ms(now - initAt);
            arm('display');
            sentAt = performance.now();
            worker.postMessage({ id: 1, oldText, newText, oldName: 'before.log', newName: 'after.log' });
          } else if (reply?.id === 1 && reply.kind === 'display' && stage === 'display') {
            displayAt = now;
            row.displayArrivalMs = ms(now - sentAt);
            row.workerDisplayComputeMs = ms(timing.workerDisplayComputeMs);
            row.displayWorkerHeapBytes = workerHeapUsed;
            if (!reply.ok) throw new Error(reply.error);
            row.rowCount = reply.result.rows.length;
            if (reply.result.aborted) {
              row.status = 'display-aborted';
              resolve();
            } else {
              arm('patch');
            }
          } else if (reply?.id === 1 && reply.kind === 'patch' && stage === 'patch') {
            row.patchAfterDisplayMs = ms(now - displayAt);
            row.patchArrivalMs = ms(now - sentAt);
            row.workerPatchComputeMs = ms(timing.workerPatchComputeMs);
            row.patchWorkerHeapBytes = workerHeapUsed;
            if (typeof reply.patch === 'string') {
              row.patchBytes = Buffer.byteLength(reply.patch);
              row.status = 'ok';
            } else if (reply.patchUnavailableReason) {
              row.status = 'patch-unavailable';
              row.reason = reply.patchUnavailableReason;
            } else {
              throw new Error('malformed patch response');
            }
            resolve();
          } else {
            throw new Error(`unexpected message during ${stage}`);
          }
        } catch (err) {
          reject(err);
        }
      });
    });
  } catch (err) {
    row.status = 'stopped';
    row.stage = stage;
    row.reason = err.message;
  } finally {
    clearTimeout(watchdog);
    clearInterval(sample);
    row.sampledProcessRssPeakBytes = Math.max(peakRss, process.memoryUsage.rss());
    if (worker) await worker.terminate();
  }
  return row;
}

console.log(JSON.stringify({ benchmark: 'diff-worker-v1', node: process.version, platform: process.platform,
  arch: process.arch, parentHeapLimitBytes, workersAtOnce: 1, workerOldSpaceMb: oldSpaceMb, processRssStopBytes: rssStopBytes,
  timeoutMsPerPhase: timeoutMs }));
matrix: for (const eol of selectedEndings) {
  for (const shape of selectedShapes) {
    const row = await measure(sizes.get(values.size), eol, shape);
    console.log(JSON.stringify(row));
    if (row.status !== 'ok') process.exitCode = 1;
    // A resource stop is not an invitation to attempt more cases in the same process.
    if (row.status === 'stopped') break matrix;
  }
}
