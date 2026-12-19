import test from 'node:test';
import assert from 'node:assert/strict';
import { countLines, countWords, measureText } from '../src/lib/textStats';

function reference(input: string) {
  const lines = input.split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();
  return { lines: lines.length, words: input.match(/\S+/g)?.length ?? 0, hasCarriageReturn: input.includes('\r') };
}

const special = [
  '\0', '\t', '\n', '\r', '\r\n', '\v', '\f', ' ', '\u001c', '\u0085', '\u00a0', '\u1680', '\u180e',
  '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008',
  '\u2009', '\u200a', '\u200b', '\u200d', '\u2028', '\u2029', '\u202f', '\u205f', '\u2060',
  '\u3000', '\ufeff', '\ud800', '\udfff', '🍃', 'a', '世',
];

test('fused text statistics retain the existing Unicode-word and CR/LF line semantics', () => {
  const examples = ['', 'a\n', '\r\n', '\r\r', '\r\n\r\n', '\t\r\n\u00a0\n\r\f', 'a\r\nb\rC\n\r', '   a b  ', ...special];
  for (const first of special) for (const second of special) {
    examples.push(first + second, 'a' + first + 'b' + second, first + second + 'c');
  }
  for (const input of examples) {
    const expected = reference(input);
    assert.deepEqual(measureText(input), expected, JSON.stringify(input));
    assert.equal(countLines(input), expected.lines, JSON.stringify(input));
    assert.equal(countWords(input), expected.words, JSON.stringify(input));
  }
});

test('word stats match ECMAScript whitespace for all BMP code units', () => {
  const expected = (unit: string) => /\s/.test(unit) ? 2 : 1;
  for (let code = 0; code <= 0xffff; code++) {
    const unit = String.fromCharCode(code);
    assert.equal(countWords('a' + unit + 'b'), expected(unit), code.toString(16));
  }
});

test('multi-MiB stats work for many small words with mixed endings and one enormous line', () => {
  const repeats = 1 << 20;
  const mixed = 'a\t\u2007b\r\n'.repeat(repeats);
  assert.deepEqual(measureText(mixed), { lines: repeats, words: repeats * 2, hasCarriageReturn: true });
  const single = 'x'.repeat(9 * 1024 * 1024);
  assert.deepEqual(measureText(single), { lines: 1, words: 1, hasCarriageReturn: false });
});
