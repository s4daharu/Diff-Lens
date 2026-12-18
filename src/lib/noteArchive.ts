import { isAttached, MAX_NOTES, MAX_NOTE_LENGTH, type Notebook, type ReviewSide } from './textReview.ts';

export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;
const MAX_HASH_UNITS = 4 * 1024 * 1024;
const format = 'difflens-line-notes';
const invalid = () => new Error('Invalid or unsupported review notes file.');
interface Entry { side: ReviewSide; line: number; body: string }

/** Define a portable identity for exact UTF-16 code units: no platform endianness or UTF-8 replacement of lone surrogates. */
async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(text.length * 2);
  for (let i=0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes[2*i] = code & 255;
    bytes[2*i+1] = code >>> 8;
  }
  const hashed = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashed), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function fingerprints(book: Notebook) {
  if (book.original.length + book.changed.length > MAX_HASH_UNITS) {
    throw new Error('Note files support up to 4 Mi UTF-16 code units across both sources. In-tab notes still work.');
  }
  if (!globalThis.crypto?.subtle) throw new Error('Note files require a browser with Web Crypto (HTTPS or localhost).');
  const [original, changed] = await Promise.all([digest(book.original), digest(book.changed)]);
  return { original, changed };
}

export async function exportNotes(book: Notebook): Promise<string> {
  const notes = book.notes.filter(note => isAttached(book, note)).map(({side,line,body}) => ({side,line,body}));
  if (!notes.length) throw new Error('There are no attached notes to export.');
  const sources = await fingerprints(book);
  return JSON.stringify({ format, version: 1, sources, notes }, null, 2);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEntries(value: unknown, currentCount: number): Entry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_NOTES) throw invalid();
  if (currentCount + value.length > MAX_NOTES) throw new Error(`Import would exceed the limit of ${MAX_NOTES} notes.`);
  return value.map(entry => {
    if (!isObject(entry) || (entry.side !== 'original' && entry.side !== 'changed') ||
        typeof entry.line !== 'number' || !Number.isSafeInteger(entry.line) || entry.line < 1 ||
        typeof entry.body !== 'string' || !entry.body.trim() || entry.body.length > MAX_NOTE_LENGTH) throw invalid();
    return { side: entry.side, line: entry.line, body: entry.body.trim() };
  });
}

/** Collect only bounded excerpts for requested lines; skip allocation and repeated scans per imported note. */
function excerpts(source: string, wanted: Set<number>): Map<number,string> {
  const result = new Map<number,string>();
  if (!wanted.size || !source) return result;
  let start=0, line=1;
  const collect = (end:number) => {
    if (wanted.has(line)) result.set(line, end - start > 160 ? source.slice(start,start+159) + '…' : source.slice(start,end));
  };
  for (const m of source.matchAll(/\r\n|\r|\n/g)) {
    collect(m.index);
    if (result.size === wanted.size) return result;
    start = m.index + m[0].length; line++;
  }
  if (start < source.length) collect(source.length);
  return result;
}

/** Validate all entries before returning a new book. Caller must still reject stale async completions. */
export async function importNotes(raw: string, book: Notebook): Promise<Notebook> {
  if (raw.length > MAX_ARCHIVE_BYTES || new TextEncoder().encode(raw).byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error('The notes file exceeds the 2 MiB limit.');
  }
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw invalid(); }
  if (!isObject(data) || data.format !== format || data.version !== 1 || !isObject(data.sources) ||
      typeof data.sources.original !== 'string' || typeof data.sources.changed !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.sources.original) || !/^[a-f0-9]{64}$/.test(data.sources.changed)) throw invalid();
  const entries = parseEntries(data.notes, book.notes.length);
  const expected = await fingerprints(book);
  if (expected.original !== data.sources.original || expected.changed !== data.sources.changed) {
    throw new Error('Both sources must exactly match the comparison used for these notes (including line endings).');
  }
  const lines = {
    original: excerpts(book.original, new Set(entries.filter(e=>e.side==='original').map(e=>e.line))),
    changed: excerpts(book.changed, new Set(entries.filter(e=>e.side==='changed').map(e=>e.line))),
  };
  const additions = entries.map(({side,line,body},index) => {
    const excerpt = lines[side].get(line);
    if (excerpt === undefined) throw invalid();
    return { id: book.nextId+index, workspaceKey: book.workspaceKey, side, line, body, excerpt,
      revision: book.revisions[side] };
  });
  return { ...book, nextId: book.nextId + additions.length, notes: [...book.notes,...additions] };
}
