import type { DiffResult, DiffRow } from './types';

export const MAX_NOTES = 100;
export const MAX_NOTE_LENGTH = 2000;
export type ReviewSide = 'original' | 'changed';
export type WorkspaceKey = number | string;
export interface ReviewNote {
  id: number;
  workspaceKey: WorkspaceKey;
  side: ReviewSide;
  revision: number;
  line: number;
  excerpt: string;
  body: string;
}
export interface Notebook {
  workspaceKey: WorkspaceKey;
  original: string;
  changed: string;
  revisions: Record<ReviewSide, number>;
  nextId: number;
  notes: readonly ReviewNote[];
}

export function createNotebook(workspaceKey: WorkspaceKey, original: string, changed: string): Notebook {
  return { workspaceKey, original, changed, revisions: { original: 0, changed: 0 }, nextId: 1, notes: [] };
}

/** Revisions are monotonic within one opened comparison. Never match comments by guessing from nearby text. */
export function synchronizeNotebook(book: Notebook, workspaceKey: WorkspaceKey, original: string, changed: string): Notebook {
  if (book.workspaceKey !== workspaceKey) return createNotebook(workspaceKey, original, changed);
  if (book.original === original && book.changed === changed) return book;
  return {
    ...book, original, changed,
    revisions: {
      original: book.revisions.original + Number(book.original !== original),
      changed: book.revisions.changed + Number(book.changed !== changed),
    },
  };
}

/** Same physical line convention as the diff engine: CR, LF or CRLF; no phantom line at EOF. */
export function physicalLine(source: string, line: number): string | null {
  if (!Number.isSafeInteger(line) || line < 1 || !source) return null;
  let current = 1, start = 0;
  for (const end of source.matchAll(/\r\n|\r|\n/g)) {
    if (current === line) return source.slice(start, end.index);
    current++;
    start = end.index + end[0].length;
  }
  return current === line && start < source.length ? source.slice(start) : null;
}

function noteBody(raw: string): string {
  if (!raw.trim() || raw.length > MAX_NOTE_LENGTH) throw new Error(`Use 1 to ${MAX_NOTE_LENGTH} characters for the note.`);
  return raw.trim();
}

export function addNote(book: Notebook, key: WorkspaceKey, side: ReviewSide, revision: number,
  line: number, raw: string): Notebook {
  if (key !== book.workspaceKey || book.revisions[side] !== revision) {
    throw new Error('The source changed. Check the line before adding your note.');
  }
  if (book.notes.length >= MAX_NOTES) throw new Error(`A review can have up to ${MAX_NOTES} notes.`);
  const sourceLine = physicalLine(book[side], line);
  if (sourceLine === null) throw new Error('Choose an existing line in this source.');
  const note: ReviewNote = {
    id: book.nextId, workspaceKey: key, side, revision, line,
    excerpt: sourceLine.length > 160 ? sourceLine.slice(0, 159) + '…' : sourceLine,
    body: noteBody(raw),
  };
  return { ...book, nextId: book.nextId + 1, notes: [...book.notes, note] };
}

export function isAttached(book: Notebook, note: ReviewNote): boolean {
  return note.workspaceKey === book.workspaceKey && note.revision === book.revisions[note.side];
}

export function deleteNote(book: Notebook, key: WorkspaceKey, id: number): Notebook {
  if (key !== book.workspaceKey || !book.notes.some(n => n.id === id)) return book;
  return { ...book, notes: book.notes.filter(n => n.id !== id) };
}

export function changeNote(book: Notebook, key: WorkspaceKey, id: number, raw: string): Notebook {
  if (key !== book.workspaceKey || !book.notes.some(n => n.id === id)) return book;
  const body = noteBody(raw);
  return { ...book, notes: book.notes.map(n => n.id === id ? { ...n, body } : n) };
}

export interface ReviewCounts { added: number; removed: number; modified: number; unchanged: number }

/** Result must be fresh. A selection is a contiguous slice of this result’s own changed rows. */
export function summarizeReview(result: DiffResult | null, selectedRows?: readonly DiffRow[]) {
  if (!result || result.aborted || !result.stats) return null;
  const { added, removed, changed: modified, unchanged } = result.stats;
  if (![added, removed, modified, unchanged].every(n => Number.isSafeInteger(n) && n >= 0) ||
    added + removed + modified + unchanged !== result.rows.length ||
    result.stats.oldLines !== removed + modified + unchanged || result.stats.newLines !== added + modified + unchanged ||
    result.rows.some(row => row.kind === 'gap')) return null;
  const whole: ReviewCounts = { added, removed, modified, unchanged };
  let selection: ReviewCounts | null = null;
  if (selectedRows?.length) {
    const start = result.rows.indexOf(selectedRows[0]);
    if (start >= 0 && selectedRows.every((row, i) =>
      row === result.rows[start + i] && row.kind !== 'equal' && row.kind !== 'gap')) {
      selection = { added: 0, removed: 0, modified: 0, unchanged: 0 };
      for (const row of selectedRows) {
        if (row.kind === 'added') selection.added++;
        else if (row.kind === 'deleted') selection.removed++;
        else if (row.kind === 'modified') selection.modified++;
      }
    }
  }
  return { whole, selection };
}
