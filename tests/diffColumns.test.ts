import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayColumns, measureDiffColumns } from '../src/lib/diffColumns';
import type { DiffRow } from '../src/lib/types';

test('columns follow tab stops and count wide glyphs twice', () => {
  assert.equal(displayColumns('plain'), 5);
  assert.equal(displayColumns('\tx'), 5);
  assert.equal(displayColumns('ab\tx'), 5);
  assert.equal(displayColumns('é'), 1);
  assert.equal(displayColumns('漢字'), 4);
});

test('the widest line and largest number count wherever they are, on either side', () => {
  const row = (oldLine: string | null, newLine: string | null, n: number) =>
    ({ kind: 'modified', oldLine, newLine, oldNum: n, newNum: n }) as DiffRow;
  assert.deepEqual(measureDiffColumns([row('a', 'bb', 1), row(null, 'x'.repeat(90), 12345), row('\t\t', 'c', 7)]),
    { text: 90, digits: 5 });
  assert.deepEqual(measureDiffColumns([]), { text: 0, digits: 1 });
});
