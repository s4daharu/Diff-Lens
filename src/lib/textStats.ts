// ECMAScript WhiteSpace + LineTerminator, i.e. the separators in /\S+/g.
// Test against the engine's \s for every UTF-16 code unit to detect drift.
function isWhitespace(code: number): boolean {
  if (code <= 0x7f) return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  return code === 0x00a0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a)
    || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f
    || code === 0x3000 || code === 0xfeff;
}

function unterminatedLine(value: string): number {
  const last = value.charCodeAt(value.length - 1);
  return value.length > 0 && last !== 10 && last !== 13 ? 1 : 0;
}

export function countLines(value: string): number {
  let lines = unterminatedLine(value);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 10 || code === 13) {
      lines++;
      if (code === 13 && value.charCodeAt(i + 1) === 10) i++;
    }
  }
  return lines;
}

export function countWords(value: string): number {
  let words = 0;
  let inWord = false;
  for (let i = 0; i < value.length; i++) {
    const nextInWord = !isWhitespace(value.charCodeAt(i));
    if (nextInWord && !inWord) words++;
    inWord = nextInWord;
  }
  return words;
}

/** One pass with constant auxiliary memory, even for millions of short words. */
export function measureText(value: string) {
  let lines = unterminatedLine(value);
  let words = 0;
  let inWord = false;
  let hasCarriageReturn = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 10 || code === 13) {
      lines++;
      inWord = false;
      if (code === 13) {
        hasCarriageReturn = true;
        if (value.charCodeAt(i + 1) === 10) i++;
      }
    } else {
      const nextInWord = !isWhitespace(code);
      if (nextInWord && !inWord) words++;
      inWord = nextInWord;
    }
  }
  return { lines, words, hasCarriageReturn };
}
