# Measuring the browser's text-file limit

The two source uploads are capped **individually at 10 MiB** (10,485,760 bytes). File size alone does not tell us whether a comparison will finish: row width, edit distance, line endings, CPU and available memory all matter. This opt-in benchmark exercises the **production browser app**, not just the diff engine. It does not change any limits.

## Reproduce

From this checkout, install dependencies with `npm ci`, run `npm run build`, then start `npm run preview -- --host 127.0.0.1 --port 41955 --strictPort`. In another terminal:

```sh
npx playwright install chromium
node e2e/largeTextBenchmark.mjs --cases smoke,over-limit
node e2e/largeTextBenchmark.mjs > large-text-results.jsonl
```

An existing Chromium executable can be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. To run a subset, set e.g. `--profiles mobile --cases sparse-9.5,crlf-10`. Use `--url http://127.0.0.1:PORT` for another local production preview. The harness refuses remote targets; it uses the app's normal file input. Default `--file-input memory` uses in-memory Playwright payloads: browser-side conversion of the second payload can contribute to pre-Compare long tasks. For a supplemental measurement closer to picking a real file, add `--file-input disk`: the runner creates up to 20 MiB of private synthetic temporary files before the page loads, supplies only their paths to Chromium, and cleans them after each case. Use the **same transport** in both halves of a before/after comparison. Keep the JSONL (plus checkout revision, OS, CPU/memory allocation, browser version and other workload) with any reported numbers. Don't run other benchmarks simultaneously. Repeat to establish variability.

Each case starts with clean site storage, default comparison options and a new browser context. Desktop is 1440×900 at normal CPU speed. Mobile is **390×844 with touch and 4× CDP CPU throttling** at device scale factor 1. It is not a physical phone, a mobile RAM limit or evidence that a particular phone can handle these files.

| Case | Each file | Record shape | Purpose |
|---|---:|---|---|
| smoke | 64 KiB | 128-byte LF records | Cheap wiring check |
| sparse-5 / sparse-9.5 | 5 / 9.5 MiB | 256-byte LF records | A line-numbered log with eight spaced severity changes |
| crlf-10 | 10 MiB | 256-byte CRLF records | Accepted boundary with raw patch replay |
| wide-10 | 10 MiB | 8 KiB LF records | Same byte size, fewer and wider lines |
| dense-9.5 | 9.5 MiB | 256-byte LF records | An edit on every other line; safe bounded refusal is a measured outcome |
| over-limit | 10 MiB + 1 byte | Single upload | Rejected before comparison, input left empty and Compare disabled |

Times are per-run observations in milliseconds, not release thresholds. `uploadsMs` measures the actual input change event to the committed filename badge, excluding automation transfer. `workers` records native worker replies at main-thread delivery relative to the Compare click (not pure CPU time). `usableMs` requires mounted result rows and enabled change navigation; a subsequent real Next click must also change the counter. `navigation.ms` includes automation scheduling. `virtualized` and `mountedRows` describe the mounted result after the jump. `longTasksOver50ms` and `maxLongTaskMs` use Chromium's long-task observer after the first upload; they are not frame-rate or memory measurements. Two separate maxima group those tasks by whether their *start* preceded or followed the Compare click; a task that spans the click belongs to the earlier group. These observations include browser instrumentation and automation, not just application work. Patch is tracked separately: a displayed comparison is not a successful raw patch, and a missing reply is not proof of a particular failure reason. `comparison-refused` records the actual UI reason; `incomplete` records a harness/browser error, not an app refusal. A crash, an incomplete run, or visibly slow interaction is not evidence for raising the cap.

[Recorded baseline and candidate measurements](./large-text-measurements.md).
