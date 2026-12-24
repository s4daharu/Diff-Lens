# Proof Desk

Proof Desk is the desktop-first workspace for comparing text in DiffLens.
Enter the original and changed text in the two editors, or choose an example
below them or in **Samples**. Select **Compare** to see the result. The toolbar keeps view mode,
change navigation, and **Find** visible.

The comparison uses the full width by default. Select **Details** to open the
Diff details panel and jump to a change. At 1280 CSS pixels and above, the panel
appears beside the diff. At smaller widths it opens as a dialog, or as a
bottom sheet on phones. Narrow screens default to wrapped Unified view unless
you choose different settings.

**Filters** decides what counts as a difference: whitespace around
lines, case, line endings, quote or dash style, and your own rules. While any
filter is on, a strip above the diff names it and counts the lines it hides.
Select a name there to stop ignoring it. **View** controls only how the result
looks, such as unchanged lines, wrapping and language.

Use **Edit sources** to revise either text without leaving the result. A line's
note action opens a note for that line; **Review → Review comparison** opens
the summary for the whole comparison. **Print / Save as PDF** uses a separate
report layout.

Browser acceptance covers 1440×900, 1024×768, and narrower viewports, including
reflow, keyboard navigation, and focus restoration after closing a dialog.

## Offline storage and updates

The first visit needs a connection to save the workspace and its built-in
tools for offline use. After setup, you can close the app, disconnect and
reopen it to compare text or export a patch or report. Installing it does not
download an AI model. The optional on-device summary depends on your browser
and whether its model is available; ordinary comparison does not need it.

The offline cache holds app files, not the text you paste, open or export.
Drafts and preferences still use local browser storage, and **Saved**
comparisons still use IndexedDB in your browser profile. Clearing site data
can remove these comparisons as well as the offline app files. To keep an
independent copy, export a comparison session first.

DiffLens never reloads an open comparison on its own. When a new version has
finished downloading, **Update available** appears in the header. Selecting it
keeps your draft and reloads into the new version. It asks first if something
would be lost: line notes, a comparison opened from a link, or a draft too
large for browser storage. If DiffLens is open in another window or tab, close
that one first. You can also ignore the button: the update applies the next
time you open DiffLens after closing all its windows.
