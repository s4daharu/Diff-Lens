// Load the application's unmodified worker. Forward its full structured-cloned
// responses; a benchmark that only posts summaries would miss serialization.
import { parentPort } from 'node:worker_threads';
import '../../tests/register.mjs';

const { DEFAULT_OPTIONS } = await import('../../src/lib/types.ts');
let started;
let displaySent;
globalThis.self = Object.assign(Object.create(globalThis), {
  postMessage(reply) {
    const now = performance.now();
    const timing = reply.kind === 'display'
      ? { workerDisplayComputeMs: now - started }
      : { workerPatchComputeMs: now - displaySent };
    parentPort.postMessage({ reply, timing, workerHeapUsed: process.memoryUsage().heapUsed });
    if (reply.kind === 'display') displaySent = performance.now();
  },
});
await import('../../src/diffWorker.ts');
parentPort.on('message', (request) => {
  started = performance.now();
  self.onmessage({ data: { ...request, options: DEFAULT_OPTIONS } });
});
parentPort.postMessage({ ready: true });
