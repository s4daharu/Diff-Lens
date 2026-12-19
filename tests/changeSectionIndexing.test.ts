import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChangeSections } from '../src/lib/changeSections';
import type { DiffRow } from '../src/lib/types';

function row(kind: DiffRow['kind'], oldNum: number | null, newNum: number | null): DiffRow {
  return { kind, oldNum, newNum, oldLine: oldNum == null ? null : String(oldNum), newLine: newNum == null ? null : String(newNum) };
}

// Count source reads instead of relying on a wall-clock performance threshold.
function countReads(rows: DiffRow[]) {
  let reads = 0;
  const source = new Proxy(rows, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  return { source, reads: () => reads };
}

test('unchanged and two-sided sections never scan the separate source', () => {
  const equal = row('equal', 1, 1);
  const change = row('modified', 2, 2);
  const { source, reads } = countReads([equal, change]);
  assert.deepEqual(buildChangeSections([equal], source), []);
  const [section] = buildChangeSections([change], source);
  assert.deepEqual([section.oldStartLine, section.oldEndLine, section.newStartLine, section.newEndLine], [1, 2, 1, 2]);
  assert.equal(reads(), 0);
});

test('sparse one-sided changes at EOF resolve without visiting the unchanged prefix', () => {
  const prefix = Array.from({ length: 12_000 }, (_, i) => row('equal', i + 1, i + 1));
  const block = [row('added', null, 12_001), row('added', null, 12_002)];
  const { source, reads } = countReads([...prefix, ...block]);
  const [section] = buildChangeSections([row('gap', null, null), ...block], source);
  assert.deepEqual([section.rowIndex, section.endRowIndex, section.oldStartLine, section.oldEndLine], [1, 2, 12_000, 12_000]);
  assert.ok(reads() < 10, `unexpectedly read ${reads()} source rows`);
});

test('duplicate row identities still resolve to their final source occurrence', () => {
  const added = row('added', null, 4);
  const rows = [row('equal', 1, 1), added, row('equal', 3, 3), added];
  assert.deepEqual(buildChangeSections(rows).map(s => s.oldStartLine), [3, 3]);
  assert.equal(buildChangeSections([added], rows)[0].oldStartLine, 3);
});

test('absent endpoint identities retain visible-index and source-start fallbacks', () => {
  const first = row('added', null, 1);
  const last = row('added', null, 2);
  const source = [row('equal', 2, 2), row('equal', 8, 8), first, last, row('equal', 9, 9)];
  const gap = row('gap', null, null);
  assert.equal(buildChangeSections([gap, { ...first }, last], source)[0].oldStartLine, 2);
  assert.equal(buildChangeSections([first, { ...last }], source)[0].oldStartLine, 8);
  assert.equal(buildChangeSections([{ ...first }, { ...last }], source)[0].oldStartLine, 7);
});
