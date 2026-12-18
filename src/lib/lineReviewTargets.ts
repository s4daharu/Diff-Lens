import type { DiffRow } from './types';

export type ReviewLineSide = 'original' | 'changed';
export interface LineReviewTarget { side: ReviewLineSide; line: number; key: string }

export function lineReviewTargets(
  row: DiffRow, sides: ReviewLineSide | 'both' = 'both',
): LineReviewTarget[] {
  if (row.kind === 'gap') return [];
  const result: LineReviewTarget[] = [];
  const append = (side: ReviewLineSide, line: number | null, text: string | null) => {
    if (line != null && text != null && Number.isSafeInteger(line) && line > 0) {
      result.push({ side, line, key: side + ':' + line });
    }
  };
  if (sides !== 'changed') append('original', row.oldNum, row.oldLine);
  if (sides !== 'original') append('changed', row.newNum, row.newLine);
  return result;
}

/** Expose exactly the original/revised representation(s) shown in one unified row. */
export function unifiedLineReviewScope(
  row: DiffRow, sign: string, subIndex: number, activeSearch: boolean,
): 'both' | ReviewLineSide {
  if (sign === '+') return 'changed';
  if (sign === '-') return 'original';
  return activeSearch && row.oldLine !== row.newLine
    ? subIndex === 0 ? 'original' : 'changed'
    : 'both';
}

export function chooseReviewEntry(
  renderedRows: readonly { index: number; targets: readonly LineReviewTarget[] }[],
  focusedKey: string | null,
  activeIndex: number | null | undefined,
): string | null {
  if (focusedKey && renderedRows.some(row => row.targets.some(target => target.key === focusedKey))) {
    return focusedKey;
  }
  return renderedRows.find(row => row.index === activeIndex && row.targets.length)?.targets[0]?.key ??
    renderedRows.find(row => row.targets.length)?.targets[0]?.key ?? null;
}
