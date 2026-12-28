import assert from 'node:assert/strict';
import test from 'node:test';
import { linesBetween } from '../src/lib/lineSelection';

const lines = ['first', '', null, '  third', 'last'];
const read = (row: number) => lines[row];

test('copies whole and partial lines, keeping blanks and skipping absent ones', () => {
  assert.equal(linesBetween({ row: 0, offset: 2 }, { row: 4, offset: 2 }, read), 'rst\n\n  third\nla');
  assert.equal(linesBetween({ row: 0, offset: 1 }, { row: 0, offset: 3 }, read), 'ir');
});

test('the direction of the selection does not matter', () => {
  assert.equal(linesBetween({ row: 4, offset: 2 }, { row: 3, offset: 2 }, read), 'third\nla');
});

test('ends outside a line\'s text include or skip that whole line', () => {
  assert.equal(linesBetween({ row: 0, offset: -1 }, { row: 3, offset: -1 }, read), 'first\n');
  assert.equal(linesBetween({ row: 0, offset: Infinity }, { row: 4, offset: Infinity }, read), '\n  third\nlast');
});

test('an empty selection copies nothing', () => {
  assert.equal(linesBetween({ row: 0, offset: 2 }, { row: 0, offset: 2 }, read), null);
  assert.equal(linesBetween({ row: 2, offset: -1 }, { row: 2, offset: Infinity }, read), null);
});
