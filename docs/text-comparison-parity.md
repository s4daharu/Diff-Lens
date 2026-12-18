# Diffchecker text comparison audit

Checked December 18, 2026 against the public [text comparison](https://www.diffchecker.com/)
and [plans](https://www.diffchecker.com/pricing/) pages, the [feature list](https://www.diffchecker.com/pro-features/),
and the public result toolbar using fictional text. Desktop installers, direct API
access, and input modes other than text are out of scope. Excel **output** from a text
comparison is in scope; spreadsheet comparison is not.

| Text workflow | DiffLens |
| --- | --- |
| Paste or drop sources, synchronized split view, unified view, wrap, collapse context, change navigation and counts | Already available. File imports remain bounded at 10 MiB per source; the worker can refuse a comparison beyond its time budget. No unlimited-size claim. |
| Live editing, editing transforms, source and block copy, bidirectional change merge | Already available; the Format menu now also replaces CRLF, LF, and CR line breaks with spaces on the chosen source. |
| Smart, word and character precision; literal ignore, whitespace and case | Already available. Quote and dash equivalence are independent opt-in filters, not text transforms. |
| Syntax-highlighted text/code | Shipped all 21 languages seen in the reference menu, and 27 grammars in total. Grammar loading stays lazy. |
| Per-change appearance options | Local styles for added, removed, changed, inline and moved text; separate light/print and dark settings. Both underline and strike use the same stroke when enabled together. |
| PDF and Excel text reports | Existing browser-native PDF plus local Excel workbook with aligned sources and comparison metadata. Exports beyond the supported limits are refused rather than truncated. |
| Save/reopen and share by link | Local library and portable sessions already available. A bounded URL fragment now carries small comparisons; anyone with that unencrypted link can read its contents. No cloud account, server retention, or link revocation. |
| Line comments | Private line notes with exact-source, explicit note-file transfer. No remotely shared threads, identities, or synchronized replies. Export notes before replacing a workspace if you want to keep them. |
| Summarize a whole diff or selected block | Factual local counts plus optional AI on a [supported browser and desktop device](https://developer.chrome.com/docs/ai/summarizer-api). It may download the browser's model after a click, but DiffLens does not send the comparison to a model endpoint. No availability claim for Android or all browsers. |

The comparison app remains static and local-first. Full hosted service parity (account-based
saved comparisons, managed/revocable links, cross-user comments and broader hosted AI)
requires a separate storage, authentication, and consent design. It is not implied by
the features above.

The raw patch can continue preparing after the display is ready. An obsolete or timed-out
patch must not hide a completed comparison or be offered as a current download. Opening a
shared link does not replace local preferences. An explicitly saved copy reopens with its
own settings, while built-in samples use the browser's local settings rather than the link's.
