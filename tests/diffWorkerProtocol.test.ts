import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeDiff } from '../src/lib/diffEngine';
import { DEFAULT_OPTIONS } from '../src/lib/types';

test('display is published before optional patch work and stays successful if patch generation fails', async () => {
  type Reply = {
    id: number;
    kind?: string;
    ok?: boolean;
    result?: ReturnType<typeof computeDiff>;
    patch?: string;
    patchUnavailableReason?: string;
    error?: string;
  };
  const messages: Reply[] = [];
  const scope = Object.assign(Object.create(globalThis) as Record<string, unknown>, {
    onmessage: undefined as ((e: { data: unknown }) => void) | undefined,
    postMessage: (message: Reply) => { messages.push(message); },
  });
  Object.defineProperty(globalThis, 'self', { value: scope, configurable: true });
  try {
    await import('../src/diffWorker');
    const data = {
      id: 9, oldText: 'first\n"old"\n', newText: 'first\n“new”\n',
      newName: 'sample.txt', options: { ...DEFAULT_OPTIONS, ignoreQuoteStyle: true },
    };
    scope.onmessage?.({ data: { ...data, oldName: 'sample.txt' } });
    assert.deepEqual(messages.map(({ kind, id }) => [kind, id]), [['display', 9], ['patch', 9]]);
    assert.equal(messages[0].ok, true);
    assert.equal(messages[0].result?.stats?.changed, 1);
    assert.equal(messages[0].patch, undefined);
    assert.match(messages[1].patch ?? '', /^\+“new”$/m);

    messages.length = 0;
    // The name is consumed only while constructing the patch. Simulating a
    // formatter failure proves it cannot retract the already-published result.
    let phaseWhenFormatting: string | undefined;
    scope.onmessage?.({ data: { ...data, id: 10, oldName: {
      replace() {
        phaseWhenFormatting = messages[0]?.kind;
        throw new Error('fixture cannot format patch header');
      },
    } } });
    assert.equal(phaseWhenFormatting, 'display');
    assert.deepEqual(messages.map(({ kind, id }) => [kind, id]), [['display', 10], ['patch', 10]]);
    assert.equal(messages[0].ok, true);
    assert.equal(messages[0].result?.stats?.changed, 1);
    assert.equal(messages[1].patch, undefined);
    assert.match(messages[1].patchUnavailableReason ?? '', /Patch unavailable/);

    messages.length = 0;
    scope.onmessage?.({ data: { ...data, id: 11, options: {
      ...DEFAULT_OPTIONS, ignoreRules: [{ kind: 'regex', pattern: '(', enabled: true }],
    } } });
    assert.deepEqual(messages.map(({ kind, id }) => [kind, id]), [['display', 11]]);
    assert.equal(messages[0].ok, false);
    assert.match(messages[0].error ?? '', /Invalid custom ignore rule/);
  } finally {
    Reflect.deleteProperty(globalThis, 'self');
  }
});
