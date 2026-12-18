import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPatch } from 'diff';
import { buildHtmlDiffReport, computeDiff } from '../src/lib/diffEngine';
import { DEFAULT_OPTIONS } from '../src/lib/types';

test('downloaded HTML discloses the punctuation style filters while keeping literal characters', () => {
  const options = { ...DEFAULT_OPTIONS, ignoreQuoteStyle: true, ignoreDashStyle: true };
  const { rows, stats } = computeDiff('“words”—here', '"words"-here', options);
  const filtered = buildHtmlDiffReport({ rows, stats, options });
  assert.match(filtered, /ignore quote style/);
  assert.match(filtered, /ignore dash style/);
  assert.match(filtered, /“words”—here/);
  assert.match(filtered, /&quot;words&quot;-here/);
  const unfiltered = buildHtmlDiffReport({ rows, stats, options: DEFAULT_OPTIONS });
  assert.doesNotMatch(unfiltered, /ignore quote style|ignore dash style/);
});

test('the worker creates a byte-for-byte replayable raw patch for literal CR', async () => {
  const responses: {
    kind: string;
    ok?: boolean;
    result?: ReturnType<typeof computeDiff>;
    patch?: string;
    patchUnavailableReason?: string;
  }[] = [];
  const scope = {
    onmessage: undefined as ((e: { data: unknown }) => void) | undefined,
    postMessage: (value: (typeof responses)[number]) => { responses.push(value); },
  };
  Object.defineProperty(globalThis, 'self', { value: scope, configurable: true });
  const cases = [
    ['CRLF + punctuation', 'tail\r\n“hi”—you\r\n', 'tail\r\n"hi"-you\r\n'],
    ['mixed separators', 'a\r\nb\nc\r\n', 'a\r\nd\ne\r\n'],
    ['LF changed to CRLF', 'a\nb\n', 'a\r\nb\r\n'],
    ['CRLF changed to LF', 'a\r\nb\r\n', 'a\nb\n'],
    ['CR-only and terminal CR', 'a\rb\r', 'a\rc\r'],
    ['exact unterminated lines', 'first\r\na', 'first\r\nb'],
    ['empty to CRLF', '', 'a\r\nb\r\n'],
    ['CRLF to empty', 'a\r\nb\r\n', ''],
  ];
  try {
    await import('../src/diffWorker');
    for (const context of [0, 1, 'all'] as const) {
      for (const [label, oldText, newText] of cases) {
        const options = {
          ...DEFAULT_OPTIONS, context, ignoreQuoteStyle: true, ignoreDashStyle: true, ignoreLineEndings: true,
        };
        responses.length = 0;
        scope.onmessage?.({ data: { id: 1, oldText, newText, oldName: 'sample.txt', newName: 'sample.txt', options } });
        assert.deepEqual(responses.map((message) => message.kind), ['display', 'patch'], label);
        const [display, reply] = responses;
        assert.equal(display.ok, true, label);
        assert.equal(display.result?.aborted, false, label);
        assert.equal(reply.patchUnavailableReason, undefined, label);
        assert.ok(reply.patch, label);
        assert.equal(applyPatch(oldText, reply.patch, { autoConvertLineEndings: false }), newText, `${label}, context ${context}`);
      }
    }
  } finally {
    Reflect.deleteProperty(globalThis, 'self');
  }
});
