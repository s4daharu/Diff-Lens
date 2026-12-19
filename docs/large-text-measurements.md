# Large text: measured behavior

## Baseline, 2026-12-19 UTC

Diff Lens production baseline (main `e5ba396`), Chromium headless 151.0.7922.34 on a shared Linux cloud host (AMD EPYC 7763). Desktop: 1440×900. Mobile profile: 390×844, touch, 4× Chromium CPU throttling. One sequential run per fixture/profile, default options, clean site storage. Both inputs have the stated size; inputs in the sparse cases have eight changed records. These figures describe this host, *not* physical phone acceptance or a guarantee for every input.

| Fixture | Desktop: Compare to usable UI | Mobile profile: Compare to usable UI | Raw patch / navigation |
|---|---:|---:|---|
| 5 MiB sparse LF | 887 ms | 2,235 ms | Both returned a patch; Next changed the counter |
| 9.5 MiB sparse LF | 1,066 ms | 5,635 ms | Both returned a patch; Next changed the counter |
| 10 MiB sparse CRLF | 1,274 ms | 4,178 ms | Both returned a verified raw CRLF patch; Next changed the counter |
| 10 MiB wide LF | 831 ms | 4,066 ms | Both returned a patch; Next changed the counter |
| 9.5 MiB alternating edits | Refused at 6,716 ms | Refused at 8,374 ms | Worker aborted; no partial result or patch shown |
| 10 MiB + 1 byte | Rejected at upload | Rejected at upload | No source loaded; Compare remained disabled |

The sparse 9.5 MiB case produced 38,912 rows. Desktop mounted 63 and the mobile profile mounted 3 after selecting the first change. Virtualization bounded the rendered DOM but did not make computing or transferring the comparison free. The desktop/mobile worker display messages reached the main thread at 875/4,603 ms, distinct from the usable UI at 1,066/5,635 ms. The 10 MiB CRLF patch was delivered at 1,304/3,618 ms.

**Keep the current 10 MiB-per-file limit.** Sparse cases fit on this machine, but the same byte size with a high edit distance can already hit the compute budget. Results are single observations; they don't rank hardware or establish a stable target size. The [runner and methodology](./large-text-benchmark.md) describe how to test representative files under a different environment. Only synthetic files were used.

## Matched run after source-statistics and merge-anchor changes

The baseline and candidate (`index-CcTP008O.js` and `index-D8Cpnkp1.js`) were tested on the same host using the **same in-memory harness, inputs, browser version and viewport/CPU profiles**. Candidate runs used the build with single-pass text statistics and targeted section-anchor indexing. Figures are single observations, not repeated medians. All three cases returned a raw patch and passed the Next navigation check.

| Profile, fixture | Compare → usable UI, before → after | Compare → worker patch delivery, before → after |
|---|---:|---:|
| Desktop, 9.5 MiB sparse LF | 1,066 → 684 ms | 877 → 619 ms |
| Throttled mobile, 9.5 MiB sparse LF | 5,635 → 2,008 ms | 4,624 → 1,771 ms |
| Throttled mobile, 10 MiB sparse CRLF | 4,178 → 2,315 ms | 3,618 → 2,358 ms |

These three comparisons became usable sooner in this run, but **upload timings did not improve consistently**. Across input and review, the mobile candidate's longest observed tasks were still 11.9 s and 12.7 s. In-memory file injection can itself block the main thread, so those maxima cannot be attributed solely to Diff Lens. The file-backed runner was checked separately on a small desktop fixture and an over-limit rejection; it was not used to establish those large-file timing deltas. More repeated, file-backed tests on actual devices would be needed before considering a larger limit.

[Raw measurements for both builds](./benchmarks/large-text-2026-12-19.json) include both upload times, worker outcomes, mounted rows, navigation and long tasks. No source text or user data is included.
