import type { DiffRow } from './types';

export const TAB_SIZE = 4; // matches tab-size on .diff-scroll

const NEEDS_SCAN = /[^\x20-\x7e]/;

/** Monospace columns a line occupies: tabs reach the next stop, wide glyphs take two. */
export function displayColumns(line: string): number {
  if (!NEEDS_SCAN.test(line)) return line.length;
  let columns = 0;
  for (const char of line) {
    const code = char.codePointAt(0)!;
    if (code === 9) columns += TAB_SIZE - (columns % TAB_SIZE);
    else columns += code >= 0x1100 ? 2 : 1;
  }
  return columns;
}

/** Widths for every row, not just mounted ones, so scrolling never resizes the diff. */
export function measureDiffColumns(rows: DiffRow[]): { text: number; digits: number } {
  let text = 0;
  let last = 0;
  for (const row of rows) {
    // A line never has more than TAB_SIZE columns per UTF-16 unit; skip obvious losers.
    for (const line of [row.oldLine, row.newLine]) {
      if (line && line.length * TAB_SIZE > text) text = Math.max(text, displayColumns(line));
    }
    last = Math.max(last, row.oldNum ?? 0, row.newNum ?? 0);
  }
  return { text, digits: String(last).length };
}
