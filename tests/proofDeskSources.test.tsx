import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InputPanel } from '../src/components/InputPanel';
import { SourcesBar } from '../src/components/SourcesBar';

test('the source editor labels file, clipboard and formatting actions', () => {
  const panel = renderToStaticMarkup(createElement(InputPanel, {
    title: 'Original text', accent: 'left', value: 'first\r\nsecond\r\n', fileName: 'notes.txt',
    onChange() {}, onError() {},
  }));

  for (const label of ['Open file', 'Paste', 'Copy', 'Tools']) {
    assert.ok(panel.includes(`>${label}</span>`), `missing visible ${label} label`);
  }
  assert.match(panel, /aria-label="Original text"/);
  assert.match(panel, /aria-label="Text tools"[^>]*aria-haspopup="menu"/);
});

test('comparison sources remain named and keep local save and swap discoverable', () => {
  const bar = renderToStaticMarkup(createElement(SourcesBar, {
    oldText: 'a', newText: 'b', oldName: 'notes.txt', newName: null, equalityLabel: null,
    sessionName: 'Review', saveStatus: 'unsaved', editorOpen: false, onSave() {}, onEdit() {}, onSwap() {},
  }));

  assert.match(bar, /role="group" aria-label="Comparison sources"/);
  assert.match(bar, /aria-label="Save comparison locally"/);
  assert.match(bar, /aria-label="Swap texts"[^>]*>.*>Swap<\/span>/);
});
