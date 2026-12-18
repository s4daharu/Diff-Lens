import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectChangeBlock, readChangeBlockSide } from '../src/lib/changeBlockCopy';
import { buildChangeSections } from '../src/lib/changeSections';
import { applyContext, computeDiff } from '../src/lib/diffEngine';
import { DEFAULT_OPTIONS } from '../src/lib/types';

test('copies the same exact visible block from either side with each raw terminator', () => {
  const original = 'keep\r\nold1\r\nold2\rold3\nend';
  const changed = 'keep\r\nnew1\nnew2\r\nnew3\rend';
  const result = computeDiff(original, changed, DEFAULT_OPTIONS);
  const visible = applyContext(result.rows, 0);
  const [section] = buildChangeSections(visible, result.rows);
  const rows = selectChangeBlock(result, section, visible)!;
  assert.equal(rows.length, 3);
  assert.equal(readChangeBlockSide(rows, original, 'original'), 'old1\r\nold2\rold3\n');
  assert.equal(readChangeBlockSide(rows, changed, 'changed'), 'new1\nnew2\r\nnew3\r');
});

test('handles one-sided blocks, physical blank lines, and unterminated EOF without a phantom line', () => {
  const original = '';
  const changed = '\r\nlast';
  const result = computeDiff(original, changed, DEFAULT_OPTIONS);
  const [section] = buildChangeSections(result.rows);
  const rows = selectChangeBlock(result, section, result.rows)!;
  assert.equal(readChangeBlockSide(rows, original, 'original'), null);
  assert.equal(readChangeBlockSide(rows, changed, 'changed'), '\r\nlast');
  const reversed = computeDiff(changed, original, DEFAULT_OPTIONS);
  const deletes = selectChangeBlock(reversed, buildChangeSections(reversed.rows)[0], reversed.rows)!;
  assert.equal(readChangeBlockSide(deletes, changed, 'original'), '\r\nlast');
  assert.equal(readChangeBlockSide(deletes, original, 'changed'), null);
});

test('rejects stale, unaccepted, cloned, malformed, gapped or partial block inputs', () => {
  const a = 'before\nA\nB\nafter';
  const b = 'before\na\nb\nafter';
  const result = computeDiff(a, b, DEFAULT_OPTIONS);
  const [section] = buildChangeSections(result.rows);
  assert.equal(selectChangeBlock(null, section, result.rows), null);
  assert.equal(selectChangeBlock({ ...result, aborted: true }, section, result.rows), null);
  assert.equal(selectChangeBlock(result, section, result.rows.map(row=>({...row}))), null);
  assert.equal(selectChangeBlock(result, { ...section, count: 1, endRowIndex: section.rowIndex }, result.rows), null);
  assert.equal(selectChangeBlock(result, { ...section, rowIndex: -1 }, result.rows), null);
  assert.equal(selectChangeBlock(result, { ...section, rowIndex: 0, count: 3 }, result.rows), null);
  const rows = selectChangeBlock(result, section, result.rows)!;
  assert.equal(readChangeBlockSide(rows, 'before\nA\nchanged text\nafter', 'original'), null);
  assert.equal(readChangeBlockSide([rows[0], {...rows[1],oldNum:4}], a, 'original'), null);
  assert.equal(readChangeBlockSide([rows[0], {...rows[1],oldLine:null}], a, 'original'), null);
});

test('retains literal variants inside the selected block when comparison filters are active', () => {
  const original = 'context\nold “text”\r\n';
  const changed = 'context\nnew "text"\r';
  const options = { ...DEFAULT_OPTIONS, ignoreQuoteStyle:true };
  const result = computeDiff(original, changed, options);
  const rows = selectChangeBlock(result, buildChangeSections(result.rows)[0], result.rows)!;
  assert.equal(readChangeBlockSide(rows, original, 'original'), 'old “text”\r\n');
  assert.equal(readChangeBlockSide(rows, changed, 'changed'), 'new "text"\r');
});
