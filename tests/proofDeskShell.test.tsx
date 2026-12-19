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
  onNewDiff: noop,
  busy: false,
} as const;

test('text masthead separates session actions from utility controls, without a mode switch', () => {
  const html = renderToStaticMarkup(createElement(Header, {
    ...actions, onShowSaved: noop,
    onImportSession: noop, onSelectPreset: noop, onOpenShortcuts: noop,
  }));
  assert.match(html, /class="header header--proof-desk"/);
  assert.doesNotMatch(html, /Comparison type|comparison-type-switch|>Image<|>Text<\/button>/);
  assert.match(html, /role="group" aria-label="Comparison session"[^>]*>(?:(?!<\/div>).)*aria-label="Saved comparisons"(?:(?!<\/div>).)*aria-label="Open comparison session"(?:(?!<\/div>).)*>New diff<\/button>/s);
  assert.match(html, /role="group" aria-label="Workspace utilities"/);
  assert.match(html, /aria-label="Keyboard shortcuts"/);
  assert.match(html, /aria-label="Switch to dark mode"/);
});

test('samples are a button-list disclosure, not an ARIA menu without menu items', () => {
  const html = renderToStaticMarkup(createElement(Header, {
    ...actions, onSelectPreset: noop,
  }));
  assert.match(html, /aria-label="Samples" aria-expanded="false"/);
  assert.doesNotMatch(html, /aria-haspopup="menu"/);
  assert.equal(html.match(/aria-label="Samples"/g)?.length, 1);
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
    ...actions, onSelectPreset: noop, onTrySample: noop,
  }));
  assert.match(html, /aria-expanded="false" aria-controls="[^"]+"/);
  assert.match(html, /role="group" aria-label="Sample comparisons" hidden=""/);
  assert.match(html, />Try with sample text<\/span>/);
  assert.match(html, />API Config[^<]*<\/span>/);
});
