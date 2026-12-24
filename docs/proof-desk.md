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

DiffLens does not reload an open comparison to apply an update. Close its
windows and tabs when you finish, then reopen it to use an update that has
finished downloading.
