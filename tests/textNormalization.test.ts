import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPatch } from 'diff';
import { applyTextTransform, computeDiff } from '../src/lib/diffEngine';
import { describeReportOptions } from '../src/lib/report';
import { createComparisonSession, parseComparisonSession, serializeComparisonSession } from '../src/lib/session';
import { DEFAULT_OPTIONS } from '../src/lib/types';

const oldLine = `“hi” — someone’s move⁃east`;
const newLine = `"hi" - someone's move-east`;

test('quote and dash normalization is opt-in and preserves both literal sides', () => {
  assert.equal(computeDiff(oldLine, newLine, DEFAULT_OPTIONS).stats?.changed, 1);
  const res = computeDiff(oldLine, newLine, { ...DEFAULT_OPTIONS, ignoreQuoteStyle: true, ignoreDashStyle: true });
  assert.equal(res.stats?.unchanged, 1);
  assert.equal(res.rows[0].oldLine, oldLine);
  assert.equal(res.rows[0].newLine, newLine);
});

test('quote and dash rules can be enabled independently', () => {
  const left = '“one”\na—b';
  const right = '"one"\na-b';
  for (const [settings, kinds] of [
    [{ ignoreQuoteStyle: true }, ['equal', 'modified']],
    [{ ignoreDashStyle: true }, ['modified', 'equal']],
  ] as const) {
    assert.deepEqual(computeDiff(left, right, { ...DEFAULT_OPTIONS, ...settings }).rows.map((row) => row.kind), kinds);
  }
});

test('quotation styles preserve single versus double; dash style preserves absent dash and mathematical minus', () => {
  const settings = { ...DEFAULT_OPTIONS, ignoreQuoteStyle: true, ignoreDashStyle: true };
  for (const [oldText, newText] of [['“one”', '‘one’'], ['a–b', 'ab'], ['a−b', 'a-b']]) {
    assert.equal(computeDiff(oldText, newText, settings).stats?.changed, 1);
  }
  for (const dash of '‐‑‒–—―⁃') {
    assert.equal(computeDiff(`a${dash}b`, 'a-b', settings).stats?.unchanged, 1);
  }
});

test('marks only real word or character edits and leaves spelling and punctuation literal', () => {
  for (const granularity of ['chars', 'words', 'smart'] as const) {
    const o = '“fox” — came on @old';
    const n = '"fox" - went on @new';
    const result = computeDiff(o, n, {
      ...DEFAULT_OPTIONS,
      granularity,
      ignoreQuoteStyle: true,
      ignoreDashStyle: true,
      ignoreRules: [{ kind: 'regex', pattern: '@[a-z]+', enabled: true }],
    });
    const row = result.rows[0];
    assert.equal(row.kind, 'modified');
    assert.equal(row.oldSpans?.map((s) => s.text).join(''), o);
    assert.equal(row.newSpans?.map((s) => s.text).join(''), n);
    const removed = row.oldSpans?.filter((s) => s.removed).map((s) => s.text).join('') ?? '';
    const added = row.newSpans?.filter((s) => s.added).map((s) => s.text).join('') ?? '';
    assert.ok(removed && !/[“”—@]/.test(removed));
    assert.ok(added && !/["\-@]/.test(added));
  }
});

test('flatten treats CRLF, bare CR and LF as single breaks without trimming', () => {
  assert.deepEqual(applyTextTransform(' a\r\nb\rc\n\r\n d\t\n', 'line-breaks-to-spaces'), { success: true, result: ' a b c   d\t ' });
  assert.deepEqual(applyTextTransform('', 'line-breaks-to-spaces'), { success: true, result: '' });
});

test('options survive session round-trip and report with old sessions defaulting off', () => {
  const session = createComparisonSession({
    name: 'Punctuation review', oldText: oldLine, newText: newLine, oldName: null, newName: null,
    oldReady: true, newReady: true, options: { ...DEFAULT_OPTIONS, ignoreQuoteStyle: true, ignoreDashStyle: true },
    viewMode: 'side-by-side', wrap: true, lineNumbers: true, syntaxEnabled: false,
  });
  const parsed = parseComparisonSession(serializeComparisonSession(session));
  assert.equal(parsed.preferences.options.ignoreQuoteStyle, true);
  assert.equal(parsed.preferences.options.ignoreDashStyle, true);
  assert.ok(describeReportOptions(parsed.preferences.options).includes('Ignore quote style'));
  assert.ok(describeReportOptions(parsed.preferences.options).includes('Ignore dash style'));
  const old = JSON.parse(serializeComparisonSession(session));
  delete old.preferences.options.ignoreQuoteStyle;
  delete old.preferences.options.ignoreDashStyle;
  const legacy = parseComparisonSession(JSON.stringify(old));
  assert.equal(legacy.preferences.options.ignoreQuoteStyle, false);
  assert.equal(legacy.preferences.options.ignoreDashStyle, false);
});

test('the worker returns a raw patch that applies even when the view hides punctuation', async () => {
  const responses: { kind: string; result?: ReturnType<typeof computeDiff>; patch?: string }[] = [];
  const scope = {
    onmessage: undefined as ((e: { data: unknown }) => void) | undefined,
    postMessage: (value: (typeof responses)[number]) => { responses.push(value); },
  };
  Object.defineProperty(globalThis, 'self', { value: scope, configurable: true });
  try {
    await import('../src/diffWorker');
    const oldText = `${oldLine}\n`;
    const newText = `${newLine}\n`;
    scope.onmessage?.({ data: {
      id: 1, oldText, newText, oldName: 'sample.txt', newName: 'sample.txt',
      options: { ...DEFAULT_OPTIONS, ignoreQuoteStyle: true, ignoreDashStyle: true },
    } });
    assert.deepEqual(responses.map((message) => message.kind), ['display', 'patch']);
    assert.equal(responses[0].result?.stats?.unchanged, 1);
    assert.equal(applyPatch(oldText, responses[1].patch ?? ''), newText);
  } finally {
    Reflect.deleteProperty(globalThis, 'self');
  }
});
