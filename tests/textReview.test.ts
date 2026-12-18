import test from 'node:test';
import assert from 'node:assert/strict';
import { addNote, changeNote, createNotebook, deleteNote, isAttached, MAX_NOTES, MAX_NOTE_LENGTH, physicalLine, synchronizeNotebook, summarizeReview } from '../src/lib/textReview.ts';
import type { DiffResult, DiffRow } from '../src/lib/types.ts';

test('notes distinguish duplicate lines and physical blank lines; reject impossible anchors', () => {
  let n = createNotebook(1, 'same\r\r\nsame\n', '\n');
  assert.equal(physicalLine(n.original, 1), 'same');
  assert.equal(physicalLine(n.original, 2), '');
  assert.equal(physicalLine(n.original, 3), 'same');
  assert.equal(physicalLine(n.original, 4), null);
  assert.equal(physicalLine('', 1), null);
  const add = (line: number, body = '  literal <b>note</b>  ') => addNote(n, 1, 'original', 0, line, body);
  assert.throws(() => add(4)); assert.throws(() => add(0)); assert.throws(() => add(NaN));
  assert.throws(() => add(1, '   ')); assert.throws(() => add(1, 'a'.repeat(MAX_NOTE_LENGTH + 1)));
  n = add(3); assert.equal(n.notes[0].line, 3); assert.equal(n.notes[0].body, 'literal <b>note</b>');
  assert.equal(isAttached(n, n.notes[0]), true);
});
test('never guesses new anchors following source changes, duplicates, undo or workspace replacement', () => {
  let n = createNotebook(2, 'dup\ndup\n', 'b');
  n = addNote(n, 2, 'original', 0, 2, 'original note');
  n = addNote(n, 2, 'changed', 0, 1, 'changed note');
  n = synchronizeNotebook(n, 2, 'before\ndup\ndup\n', 'b');
  assert.equal(isAttached(n, n.notes[0]), false); assert.equal(isAttached(n, n.notes[1]), true);
  assert.throws(() => addNote(n, 2, 'original', 0, 2, 'late'));
  n = synchronizeNotebook(n, 2, 'dup\ndup\n', 'b'); assert.equal(isAttached(n, n.notes[0]), false);
  const prev = n.notes[0]; n = synchronizeNotebook(n, 3, 'dup\ndup\n', 'b');
  assert.equal(n.notes.length, 0); assert.equal(isAttached(n, prev), false);
  assert.throws(() => addNote(n, 2, 'original', 0, 2, 'late'));
  n = addNote(n, 3, 'original', 0, 1, 'new session note');
  assert.equal(deleteNote(n, 2, n.notes[0].id), n);
  assert.equal(changeNote(n, 2, n.notes[0].id, 'stale'), n);
});
test('bounded notes may be edited and removed independently', () => {
  let n = createNotebook(1, 'x', 'y');
  for(let i=0;i<MAX_NOTES;i++) n = addNote(n, 1, 'changed', 0, 1, String(i));
  assert.throws(() => addNote(n, 1, 'changed', 0, 1, 'one too many'));
  const id = n.notes[0].id;
  n = changeNote(n, 1, id, 'new'); assert.equal(n.notes[0].body, 'new');
  n = deleteNote(n, 1, id); assert.equal(n.notes.length, MAX_NOTES - 1);
});
const row = (kind: DiffRow['kind'], oldNum:number|null,newNum:number|null):DiffRow => ({
 kind,oldNum,newNum,oldLine:oldNum==null?null:'old',newLine:newNum==null?null:'new',
});
test('full and selected summaries use complete computed rows rather than virtual indices', () => {
  const rows = [row('equal',1,1),row('equal',2,2),row('modified',3,3),row('added',null,4),row('equal',4,5)];
  const result:DiffResult={rows,stats:{added:1,removed:0,changed:1,unchanged:3,oldLines:4,newLines:5},aborted:false,timeMs:1};
  assert.deepEqual(summarizeReview(result, rows.slice(2,4)), {whole:{added:1,removed:0,modified:1,unchanged:3},selection:{added:1,removed:0,modified:1,unchanged:0}});
  assert.equal(summarizeReview(result, [row('modified',3,3)] )?.selection,null);
  assert.equal(summarizeReview(result, [rows[2],rows[2]])?.selection,null);
  assert.equal(summarizeReview({...result,aborted:true}),null);
  assert.equal(summarizeReview({...result,rows:rows.slice(1)}),null);
  assert.equal(summarizeReview({...result,rows:[row('gap',null,null),...rows.slice(1)]}),null);
  assert.equal(summarizeReview(null),null);
});

import { exportNotes, importNotes, MAX_ARCHIVE_BYTES } from '../src/lib/noteArchive.ts';

test('explicit note archive carries only attached comments, not source snippets; imports into exact sources', async () => {
  let book = createNotebook('A','NOT_IN_ARCHIVE old\n','NOT_IN_ARCHIVE new\r\n');
  book = addNote(book,'A','original',0,1,'📝 Review this');
  book = addNote(book,'A','changed',0,1,'old note');
  book = synchronizeNotebook(book,'A',book.original,'CHANGED_SECRET\n');
  const raw = await exportNotes(book);
  assert.ok(!raw.includes('NOT_IN_ARCHIVE') && !raw.includes('CHANGED_SECRET') && !raw.includes('old note'));
  const fresh = createNotebook('B',book.original,book.changed);
  const next = await importNotes(raw, fresh);
  assert.equal(next.notes.length, 1);
  assert.equal(next.notes[0].body,'📝 Review this');
  assert.ok(isAttached(next,next.notes[0]));
  assert.equal(next.notes[0].workspaceKey,'B');
  await assert.rejects(() => importNotes(raw,createNotebook('A',book.original,book.changed.replace('\n','\r\n'))));
});
test('archive hashing preserves lone surrogates, validates the complete file, and never imports partially', async () => {
  let n = createNotebook(1,'\ud800\n','x'); n=addNote(n,1,'original',0,1,'n');
  const raw = await exportNotes(n);
  await assert.rejects(() => importNotes(raw,createNotebook(2,'\ufffd\n','x')));
  const parsed = JSON.parse(raw);
  parsed.notes.push({side:'changed',line:2,body:'outside'});
  await assert.rejects(() => importNotes(JSON.stringify(parsed),n)); assert.equal(n.notes.length,1);
  await assert.rejects(() => importNotes(' '.repeat(MAX_ARCHIVE_BYTES+1),n));
  const tooMany = {...parsed,notes:Array(MAX_NOTES).fill(parsed.notes[0])};
  await assert.rejects(() => importNotes(JSON.stringify(tooMany),n));
});
