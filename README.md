# DiffLens

DiffLens is a browser-based text diff checker. Compare two versions of prose,
source code, or logs side by side, merge changes, and export a patch or report.

[Open DiffLens](https://s4daharu.github.io/Diff-Lens/)

Paste your two versions into **Original text** and **Changed text**, or drop a
text file into each editor. Then select **Compare** or press `Ctrl/⌘ + Enter`.
To explore without your own files, pick an example below the editors or open
**Samples**.

Comparisons run in your browser; DiffLens does not upload your inputs. Draft
text and preferences stay in local browser storage, and saved comparisons live
in IndexedDB in that browser profile. Clear the site's data on a shared device.

Built with React, TypeScript and [jsdiff](https://github.com/kpdecker/jsdiff),
with diff computation off the main thread where supported.

## Install on desktop

Open [DiffLens](https://s4daharu.github.io/Diff-Lens/) in desktop Chrome or
Edge. Choose **Install app** in the DiffLens header when it appears, or use
the browser’s install control in the address bar or menu. The installed app
opens in its own window. You can also keep using it in a tab.

Stay online for the first visit so DiffLens can save its app files. Once
offline setup finishes, reopen the app to compare local files, edit text and
export reports without a connection. [Offline storage and updates](docs/proof-desk.md#offline-storage-and-updates).

## Features

- [Proof Desk](docs/proof-desk.md): the desktop workspace opens with two source
  editors. The comparison uses the full width until you open **Details** for
  the change outline, stats, and options.
- Side-by-side and Unified text diff views. Narrow screens default to wrapped
  Unified unless you choose a different view or wrapping preference.
- Intra-line highlighting at character, word, or Smart automatic granularity
- Syntax highlighting for 27 languages, including ABAP, C/C++, Go, Java,
  JavaScript, Python, Rust, SQL, TypeScript, XML, and YAML.
  `.abap` files are recognized automatically;
  **View → Language** shows the detected language and lets you override it or
  choose Plain text. Saved comparisons retain the override.
- Dual source editors with an explicit **Compare** action, plus a compact,
  resizable **Edit sources** dock. Edit one or both sides while the diff updates;
  normal edits preserve file names and line endings.
- Change-section outline — navigate contiguous edit hunks instead of stepping line by line
- Bounded moved-block detection with paired-location navigation and ambiguity-safe matching
- Per-section Changed ↔ Original merge arrows in the result, with source-range-safe
  edits and bounded undo/redo history
- Difference minimap gutter with pointer and keyboard navigation
- Paste text, open a local text file, or drag and drop it. The file limit is
  [10 MiB per source](docs/large-text-benchmark.md).
- One **Filters** panel for what counts as a difference, and one **View** panel for
  how it looks. Active filters are shown above the result, can be removed there, and filtered matches are distinguished from identical texts.
- Ignore case, whitespace around lines, line endings, quote style, or dash style, plus
  ordered text and regex rules, with one-click rules for dates, times, UUIDs, and numbers. Filters do not alter source text.
- Adjustable context lines with hidden-region collapse
  and a single reveal action for short gaps
- Diff stats, change navigation in the toolbar, and find-in-diff with match count
  and navigation through collapsed and off-screen lines
- Copy or download either source directly, plus unified `.patch`, Markdown,
  HTML, and Excel comparison reports. Excel exports the text diff; it does not compare spreadsheets.
- Browser-native Print / Save as PDF reports in side-by-side or inline layouts with full non-virtualized report rows
- **Saved** comparison library in this browser, with reopen, rename, delete, manual
  updates, and optional autosave per comparison. A stale tab cannot overwrite a
  newer saved copy. The workspace shows the save state and asks before discarding
  unsaved work when opening another comparison.
- Portable `.difflens.json` comparison sessions for importing or exporting both
  sources and view preferences
- **View → Diff appearance** sets local colors and typography for light,
  dark and print. Dark mode, wrapping, and line-number controls remain available.
- **Export → Share comparison link** copies a small, self-contained link only
  after confirmation. Anyone holding it can read its contents. Export a session
  file instead for a larger comparison or a file you can share separately.
- **Review** offers local line notes, portable note-only files verified against
  the exact two sources, and a factual change summary. A compatible desktop
  browser can also generate an on-device AI summary on request. There are
  no accounts, synchronized comments, or cloud AI in DiffLens.
- Draft text and preferences persisted in `localStorage`; saved comparisons in IndexedDB

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/⌘ + Enter` | Compare, once both sources are ready |
| `Ctrl/⌘ + 1` | Side-by-side view |
| `Ctrl/⌘ + 2` | Unified view |
| `Ctrl/⌘ + S` | Download `.patch` |
| `Ctrl/⌘ + F` | Find within diff |
| `Ctrl/⌘ + E` | Open or focus the docked source editor |
| `Enter` / `Shift + Enter` (in Find) | Next / previous match |
| `Ctrl/⌘ + Z` | Undo last section merge |
| `Ctrl/⌘ + Shift + Z` / `Ctrl/⌘ + Y` | Redo section merge |
| `Alt + N` / `Alt + P` | Next / previous change section |
| `←` / `→` | Switch view from the view-mode tabs |

## Run from source

Use Node.js 22.12 or later and npm. The project workflows use Node.js 22.

```sh
npm ci
npm run dev        # start the dev server
```

Production build:

```sh
npm run build      # type-check + build to dist/
npm run preview    # serve the production build
```

## Tests

```sh
npm run test       # diff engine and text workflow tests
npm run test:e2e   # Playwright smoke tests against a production build
```

## How it works

`src/lib/diffEngine.ts` runs a line-level Myers diff (via a `Diff` subclass
that adds `ignoreCase` support, which jsdiff's typed line options omit),
pairs removed/added lines into "modified" rows, and produces char- or
word-level spans for those pairs. With ignore filters active, the unified
patch uses the raw comparison so the exported patch remains replayable.
`src/diffWorker.ts` keeps heavy text computation off the main thread.

## License

MIT
