# Proof Desk

Proof Desk is a desktop-first update to the Diff Lens text workspace. Two
equally sized editors lead into a full-width split comparison. The primary
comparison toolbar keeps view mode, change navigation and Find visible;
secondary controls stay in named menus. The masthead contains one Samples
menu for the built-in pair and the other presets.

The Changes rail starts closed. At 1280 CSS pixels and above it opens next to
the diff; at smaller widths it opens as an explicit dialog, with the existing
bottom-sheet layout on phones. The change list supports direct jump-to-change.
When opening advanced filters, closing the panel returns focus to the Filters
control rather than an unrelated control. The narrower workspace keeps its
responsive Unified default unless the user explicitly chose another mode.

A note action on a specific line opens that source and line's composer directly.
The general Review entry still starts at the comparison summary. Existing text
processing, file-size limits, source bytes, patch generation, merge and undo,
settings, sessions, export formats and local handling are unchanged. The image
comparison's workspace and the print report remain separate.

Browser acceptance covers 1440×900, 1024×768 and a smaller CSS viewport for
reflow, existing mobile and image tests, keyboard focus, and production builds.
