# DiffLens

DiffLens is a browser-based diff checker for comparing text, code, and images.
Review edits side by side, merge text changes, or export a patch or report.

[Open DiffLens](https://s4daharu.github.io/Diff-Lens/)

Paste two text snippets or drop in files, then select **Compare**. For visual
changes, switch to **Image** and choose two PNG, JPEG, or WebP files.

Comparisons run in your browser; DiffLens does not upload your inputs. Draft
text and preferences stay in local browser storage, and saved comparisons live
in IndexedDB in that browser profile. Clear the site's data on a shared device.

Built with React, TypeScript and [jsdiff](https://github.com/kpdecker/jsdiff),
with diff computation off the main thread where supported.

## Features

- Workspace layout: diff canvas fills the viewport, with a summary sidebar
  (stats, change outline, options) and a compact toolbar
- Side-by-side and Unified text diff views. Narrow screens default to wrapped
  Unified unless you choose a different view or wrapping preference.
- Local image comparison for PNG/JPEG/WebP with side-by-side, slider, fade,
  subtract, and highlight modes (up to 25 MB per file and 16 megapixels per comparison canvas)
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
- Image pixel threshold/ignore-alpha controls, bounded changed-region navigation, synchronized zoom/pan, and highlight PNG export
- Paste text, open files (up to 10 MB), or drag & drop
- Separate **Filters** and **View** settings. Active filters are shown above the
  result, and filtered matches are distinguished from identical texts.
- Ignore case, whitespace, line endings, quote style, or dash style, plus
  ordered literal and regex rules. Filters do not alter source text.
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
Image comparison uses `src/imageDiffWorker.ts` with `createImageBitmap` and
`OffscreenCanvas` where available, plus a browser Canvas fallback. Image
files and generated visual diffs remain local to the browser.

## License

MIT
