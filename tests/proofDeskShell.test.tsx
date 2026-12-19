import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Header } from '../src/components/Header';
import { KeyboardShortcutsModal } from '../src/components/KeyboardShortcutsModal';

const noop = () => {};
const actions = {
  theme: 'light',
  onToggleTheme: noop,
  onComparisonTypeChange: noop,
  onNewDiff: noop,
  busy: false,
} as const;

test('text masthead separates session actions from the comparison switch and utility controls', () => {
  const html = renderToStaticMarkup(createElement(Header, {
    ...actions, comparisonType: 'text', onShowSaved: noop,
    onImportSession: noop, onSelectPreset: noop, onOpenShortcuts: noop,
  }));
  assert.match(html, /class="header header--proof-desk"/);
  assert.match(html, /role="group" aria-label="Comparison type"/);
  assert.match(html, /role="group" aria-label="Comparison session"[^>]*>(?:(?!<\/div>).)*aria-label="Saved comparisons"(?:(?!<\/div>).)*aria-label="Open comparison session"(?:(?!<\/div>).)*>New diff<\/button>/s);
  assert.match(html, /role="group" aria-label="Workspace utilities"/);
  assert.match(html, /aria-label="Keyboard shortcuts"/);
  assert.match(html, /aria-label="Switch to dark mode"/);
});

test('samples are a button-list disclosure, not an ARIA menu without menu items', () => {
  const html = renderToStaticMarkup(createElement(Header, {
    ...actions, comparisonType: 'text', onSelectPreset: noop,
  }));
  assert.match(html, /aria-label="Samples" aria-expanded="false"/);
  assert.doesNotMatch(html, /aria-haspopup="menu"/);
  assert.equal(html.match(/aria-label="Samples"/g)?.length, 1);
});

test('image comparison does not receive the Proof Desk masthead or text-only actions', () => {
  const html = renderToStaticMarkup(createElement(Header, { ...actions, comparisonType: 'image' }));
  assert.match(html, /class="header"/);
  assert.doesNotMatch(html, /header--proof-desk|Saved comparisons|Open comparison session|Samples|Keyboard shortcuts/);
  assert.match(html, /aria-pressed="true"[^>]*>Image<\/button>/);
  assert.match(html, />New diff<\/button>/);
});

test('shortcuts help uses a native dialog and has its own focus target while keeping key bindings', () => {
  const html = renderToStaticMarkup(createElement(KeyboardShortcutsModal, { isOpen: true, onClose: noop }));
  assert.match(html, /<dialog[^>]*aria-labelledby="shortcuts-title"/);
  assert.match(html, /aria-label="Close dialog"[^>]*data-dialog-focus/);
  assert.match(html, /Ctrl \/ ⌘ \+ 1/);
  assert.match(html, /Alt \+ N \/ Alt \+ ↓/);
  assert.match(html, /Undo last section merge/);
  assert.equal(renderToStaticMarkup(createElement(KeyboardShortcutsModal, { isOpen: false, onClose: noop })), '');
});

test('the Samples disclosure contains the optional quick sample and existing named presets', () => {
  const html = renderToStaticMarkup(createElement(Header, {
    ...actions, comparisonType: 'text', onSelectPreset: noop, onTrySample: noop,
  }));
  assert.match(html, /aria-expanded="false" aria-controls="[^"]+"/);
  assert.match(html, /role="group" aria-label="Sample comparisons" hidden=""/);
  assert.match(html, />Try with sample text<\/span>/);
  assert.match(html, />API Config[^<]*<\/span>/);
});
