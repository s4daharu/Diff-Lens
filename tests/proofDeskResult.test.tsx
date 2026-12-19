import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiffToolbar } from '../src/components/DiffToolbar';
import { DiffSidebar } from '../src/components/DiffSidebar';
import { DEFAULT_OPTIONS } from '../src/lib/types';
import type { ChangeSection } from '../src/lib/changeSections';

const noop = () => {};
const sections: ChangeSection[] = [0, 3].map((rowIndex, i) => ({
  rowIndex, endRowIndex: rowIndex, kind: 'modified', count: 1,
  oldNum: rowIndex + 1, oldEndNum: rowIndex + 1, newNum: rowIndex + 1, newEndNum: rowIndex + 1,
  oldStartLine: rowIndex, oldEndLine: rowIndex + 1, newStartLine: rowIndex, newEndLine: rowIndex + 1,
  moveId: 1, moveRole: i ? 'to' : 'from', movePeerRowIndex: i ? 0 : 3,
}));
const sidebarProps = {
  stats: { added: 0, removed: 0, changed: 2, unchanged: 2, oldLines: 4, newLines: 4 },
  equalityLabel: null, advancedRequest: 0, totalSections: 2, currentSectionIndex: 0,
  totalMovedSections: 2, currentMovedSectionIndex: 0, onNextMovedSection: noop, onPrevMovedSection: noop,
  onJumpToMovePair: noop, currentSection: sections[0], onMergeSection: noop, mergeDisabled: false,
  sections, hiddenSections: 0, activeSectionStartRow: 0, onSelectSection: noop, options: DEFAULT_OPTIONS,
  onOptionsChange: noop, syntaxEnabled: false, onSyntaxChange: noop, onClose: noop,
};
const toolbarProps: ComponentProps<typeof DiffToolbar> = {
  viewMode: 'side-by-side', onViewModeChange: noop, wrap: false, onWrapChange: noop,
  hideWhitespaceChanges: true, onHideWhitespaceChangesChange: noop,
  ignoreCase: true, onIgnoreCaseChange: noop, ignoreLineEndings: false, onIgnoreLineEndingsChange: noop,
  activeFilters: ['Whitespace', 'Case'], onOpenAdvancedFilters: noop,
  hideUnchangedLines: false, onHideUnchangedLinesChange: noop, lineNumbers: true, onLineNumbersChange: noop,
  syntaxLanguage: 'auto', detectedLanguage: 'text', onSyntaxLanguageChange: noop,
  sidebarOpen: true, onToggleSidebar: noop, narrow: false, searchOpen: false, onToggleSearch: noop,
  searchQuery: '', onSearchChange: noop, searchCount: 0, searchOrdinal: null, onSearchNext: noop, onSearchPrev: noop,
  changeCount: 8, changeOrdinal: 1, onNextChange: noop, onPrevChange: noop, onCopyPatch: noop,
  onDownloadPatch: noop, onCopyMarkdown: noop, onExportHtml: noop, onExportExcel: noop,
  onOpenAiSummary: noop, onOpenTextReview: noop, onOpenAppearance: noop, onPrintReport: noop,
  reportReady: true, onSaveSession: noop, onShare: noop, onCopySource: noop, onDownloadSource: noop,
  canUndoMerge: false, canRedoMerge: false, onUndoMerge: noop, onRedoMerge: noop, patchReady: true,
  patchUnavailableReason: null, copied: false, copiedMarkdown: false,
};

test('the result row names the selected change, discloses active filters and points at the actual changes surface', () => {
  const toolbar = (overrides = {}) => renderToStaticMarkup(createElement(DiffToolbar, { ...toolbarProps, ...overrides }));
  assert.match(toolbar(), />Change 2 of 8</);
  assert.match(toolbar(), /class="proof-filter-count"[^>]*>2</);
  assert.match(toolbar(), /aria-controls="diff-sidebar"/);
  assert.match(toolbar({ sidebarIsDialog: true }), /aria-controls="text-details-sheet"/);
  assert.match(toolbar({ changeCount: 0, changeOrdinal: null }), />0 changes</);
  assert.doesNotMatch(toolbar({ activeFilters: [] }), /class="proof-filter-count"/);
});

test('a change outline has one jump per hunk, with one selected merge and move-pair action set', () => {
  const rail = (overrides = {}) => renderToStaticMarkup(createElement(DiffSidebar, { ...sidebarProps, ...overrides }));
  const html = rail();
  assert.doesNotMatch(html, /aria-label="Change section navigation"/);
  assert.equal((html.match(/class="change-item change-item--/g) ?? []).length, 2);
  assert.equal((html.match(/aria-label="Merge this change section"/g) ?? []).length, 1);
  assert.equal((html.match(/aria-label="Jump to paired moved section/g) ?? []).length, 1);
  assert.match(html, /aria-label="Moved section navigation"/);
  assert.match(html, /aria-label="Apply Changed line 1 to Original line 1 moved pair"/);
  assert.match(html, /aria-label="Merge this change section".*aria-label="Jump to paired moved section[^"]*".*<ul[^>]+aria-label="Change outline"/,
    'selected actions precede every outline entry in keyboard order');
  const notSelected = rail({ currentSection: null, currentSectionIndex: null, activeSectionStartRow: null });
  assert.doesNotMatch(notSelected, /aria-label="Merge this change section"|aria-label="Jump to paired moved section/);
  assert.match(notSelected, /Section 2: Moved to/);
});
