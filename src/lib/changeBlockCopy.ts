import type { ChangeSection } from './changeSections';
import type { ReviewSide } from './textReview';
import type { DiffResult, DiffRow } from './types';

const isChange = (row: DiffRow | undefined): row is DiffRow =>
  !!row && row.kind !== 'equal' && row.kind !== 'gap';

/** Accept only the full selected block of exact row objects from the current result.
 * Context display can insert gap rows, but can never redefine the source block.
 */
export function selectChangeBlock(
  result: DiffResult | null,
  section: ChangeSection | null | undefined,
  visibleRows: readonly DiffRow[] | undefined,
): readonly DiffRow[] | null {
  if (!result || result.aborted || !result.stats || !section || !visibleRows) return null;
  const { rowIndex, endRowIndex, count } = section;
  if (![rowIndex, endRowIndex, count].every(Number.isSafeInteger) ||
      rowIndex < 0 || count < 1 || endRowIndex - rowIndex + 1 !== count ||
      endRowIndex >= visibleRows.length) return null;
  const first = visibleRows[rowIndex];
  if (!isChange(first)) return null;
  const offset = result.rows.indexOf(first);
  if (offset < 0) return null;
  const sameBlock = (row: DiffRow | undefined) =>
    isChange(row) && row.moveId === first.moveId && row.moveRole === first.moveRole;
  if (sameBlock(result.rows[offset - 1]) || sameBlock(result.rows[offset + count])) return null;
  const rows = visibleRows.slice(rowIndex, endRowIndex + 1);
  return rows.every((row, i) => row === result.rows[offset + i] && sameBlock(row)) ? rows : null;
}

/** Resolve a validated comparison block back to raw, contiguous physical source lines.
 * Validate all numbered lines against the supplied source; never rebuild a block from
 * normalized text or through joining lines with a synthetic separator.
 */
export function readChangeBlockSide(
  rows: readonly DiffRow[],
  source: string,
  side: ReviewSide,
): string | null {
  const numKey = side === 'original' ? 'oldNum' : 'newNum';
  const textKey = side === 'original' ? 'oldLine' : 'newLine';
  const missingKind = side === 'original' ? 'added' : 'deleted';
  let first: number | null = null;
  let last: number | null = null;
  for (const row of rows) {
    if (!isChange(row)) return null;
    const number = row[numKey];
    const text = row[textKey];
    if (row.kind === missingKind) {
      if (number !== null || text !== null) return null;
      continue;
    }
    if (number === null || !Number.isSafeInteger(number) || number < 1 ||
        typeof text !== 'string' || (last !== null && number !== last + 1)) return null;
    first ??= number;
    last = number;
  }
  if (first === null || last === null) return null;
  let rowIndex = 0;
  let line = 1;
  let cursor = 0;
  let blockStart = 0;
  const consumeLine = (endOfText: number): boolean => {
    if (line < first || line > last) return true;
    if (line === first) blockStart = cursor;
    while (rowIndex < rows.length && rows[rowIndex][numKey] === null) rowIndex++;
    const row = rows[rowIndex++];
    return row?.[numKey] === line && row[textKey] === source.slice(cursor, endOfText);
  };
  for (const match of source.matchAll(/\r\n|\r|\n/g)) {
    const endOfLine = match.index + match[0].length;
    if (!consumeLine(match.index)) return null;
    if (line === last) return source.slice(blockStart, endOfLine);
    cursor = endOfLine;
    line++;
  }
  // A truly unterminated last line exists only when text remains.
  return line === last && cursor < source.length && consumeLine(source.length)
    ? source.slice(blockStart) : null;
}
