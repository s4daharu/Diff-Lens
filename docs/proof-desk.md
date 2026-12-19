# Proof Desk

Proof Desk is the desktop-first workspace for comparing text in DiffLens.
Enter the original and changed text in the two editors, or choose a pair from
**Samples**. Select **Compare** to see the result. The toolbar keeps view mode,
change navigation, and **Find** visible.

The comparison uses the full width by default. Select **Details** to open the
Changes panel and jump to a change. At 1280 CSS pixels and above, the panel
appears beside the diff. At smaller widths it opens as a dialog, or as a
bottom sheet on phones. Narrow screens default to wrapped Unified view unless
you choose different settings.

Use **Edit sources** to revise either text without leaving the result. A line's
note action opens a note for that line; **Review → Review comparison** opens
the summary for the whole comparison. **Print / Save as PDF** uses a separate
report layout.

Browser acceptance covers 1440×900, 1024×768, and narrower viewports, including
reflow, keyboard navigation, and focus restoration after closing a dialog.
