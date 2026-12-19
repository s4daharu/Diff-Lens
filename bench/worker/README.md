# Text diff worker benchmark

Run from the repository root with the project's dependencies already installed:

```sh
node --test bench/worker/fixtures.test.mjs
node bench/worker/run.mjs
```

The default runs six **64 KiB per file** cases serially. To measure a specific
larger synthetic workload, use a capped parent heap and choose one case:

```sh
node --max-old-space-size=384 bench/worker/run.mjs --size 10 --eol crlf --shape sparse
```

Sizes: `smoke`, `1`, `5`, `10`, or `20` (MiB per side except smoke).
Endings: `lf` or `crlf`. Shapes: `equal`, `sparse` (one substitution per 127
records), or `dense` (every second record). Omitting either filter runs all
its variants, one fresh worker at a time. Inputs are exact-sized deterministic
ASCII request logs with distinct IDs, varied paths, and same-length edits.
Both sides have the selected line ending; mixed endings and non-ASCII inputs
are not covered. A final truncated record is intentional. Fixtures stay in memory.

Each JSON-lines sample uses the real application worker and its default options.
The Node bridge uses structured cloning for the **full** request and replies.
Timings omit fixture generation and worker startup (`setupMs`):

- `displayArrivalMs`: request sent to full display response received, including
  message transfer/unpacking. `workerDisplayComputeMs` excludes transfers.
- `patchArrivalMs`: request sent to patch response received.
  `patchAfterDisplayMs` is the additional wait *seen by the receiver*; patch
  computation can overlap display deserialization. `workerPatchComputeMs`
  measures worker time from the return of its display post to its patch post.
- Worker heap values are **point samples**, not peaks. Sampled process RSS covers
  the driver and its worker (including fixture and result objects), polled every
  50 ms and at responses. It may miss spikes; successive cases can retain allocator
  pages. Use a fresh invocation per case for comparable memory observations.

Each worker has a 384 MiB old-space cap; each phase (start/display/patch) has a
20 s watchdog. A sampled 768 MiB process RSS tripwire or worker failure stops the
remaining matrix. These are cooperative safeguards, not a hard OS memory cap.
Non-smoke runs require a capped driver heap. Run large cases on an isolated host
with adequate memory; avoid competing workloads. Timing out, aborting the diff,
or reporting a patch unavailable is **not** a successful sample. The CLI exits
nonzero for any incomplete comparison; inspect its JSON for the stage/reason.

This measures Node worker behavior, **not** browser rendering, DOM/memory
pressure on Android, upload/decoding, or XLSX/HTML export. Do not infer a safe
browser upload limit from these numbers alone.
