import test from 'node:test';
import assert from 'node:assert/strict';
import { cases, fixture, MiB } from '../e2e/fixtures/largeLog.mjs';

test('log geometry preserves exact UTF-8 byte sizes, including the refused boundary', () => {
  for (const spec of Object.values(cases)) {
    const bytes = fixture(spec, false);
    assert.equal(bytes.length, spec.bytes);
    if (!('reject' in spec)) {
      assert.equal(bytes.indexOf(10), spec.width - 1);
      assert.equal(bytes.at(-1), 10);
    }
  }
  assert.equal(cases['over-limit'].bytes, 10 * MiB + 1);
});

test('sources share row IDs, only planned severities change, and delimiters stay unchanged', () => {
  for (const dense of [true, false]) for (const crlf of [true, false]) {
    const spec = { bytes: 4096, width: 128, crlf, dense };
    const split = (changed: boolean) => fixture(spec, changed).toString().split(crlf ? '\r\n' : '\n');
    const left = split(false);
    const right = split(true);
    assert.equal(left.length, 33);
    assert.equal(right.pop(), '');
    assert.equal(left.pop(), '');
    for (let i = 0; i < left.length; i++) {
      assert.equal(left[i].slice(0, 8), i.toString(16).padStart(8, '0'));
      assert.equal(right[i], i % (dense ? 2 : 4) === 0 ? left[i].replace(' INFO ', ' WARN ') : left[i]);
    }
  }
});
