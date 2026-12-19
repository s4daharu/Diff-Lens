import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TextDialog } from './TextDialog';
import { ReviewNoteFiles } from './ReviewNoteFiles';
import { CloseIcon } from './Icons';
import { readChangeBlockSide, selectChangeBlock } from '../lib/changeBlockCopy';
import type { ChangeSection } from '../lib/changeSections';
import type { DiffResult, DiffRow } from '../lib/types';
import {
  addNote, changeNote, createNotebook, deleteNote, isAttached, MAX_NOTES, MAX_NOTE_LENGTH,
  physicalLine, summarizeReview, synchronizeNotebook,
  type Notebook, type ReviewCounts, type ReviewNote, type ReviewSide, type WorkspaceKey,
} from '../lib/textReview';
import './textReview.css';

export interface TextReviewDialogProps {
  open: boolean;
  onClose: () => void;
  oldText: string;
  newText: string;
  /** Change whenever a new/imported/saved comparison replaces the workspace, even if text matches. */
  workspaceKey: WorkspaceKey;
  /** The accepted result for these sources/options; null while pending, stale or aborted. */
  result: DiffResult | null;
  selectedSection?: ChangeSection | null;
  visibleRows?: readonly DiffRow[];
  initialAnchor?: { side: ReviewSide; line: number } | null;
  onNotesPresenceChange?: (hasNotes: boolean) => void;
}

const sideName = (side: ReviewSide) => side === 'original' ? 'Original' : 'Changed';

function LineCounts({ counts }: { counts: ReviewCounts }) {
  return <span>{counts.added} added · {counts.removed} removed · {counts.modified} modified · {counts.unchanged} unchanged</span>;
}

function SelectedBlockCopy({ rows, original, changed }: {
  rows: readonly DiffRow[]; original: string; changed: string;
}) {
  const target = useMemo(() => ({ rows, original, changed }), [rows, original, changed]);
  const active = useRef<typeof target | null>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useLayoutEffect(() => {
    active.current = target;
    inFlight.current = false;
    setBusy(false);
    setNotice('');
    return () => { active.current = null; };
  }, [target]);

  const hasOriginal = rows.some(row => row.oldNum !== null);
  const hasChanged = rows.some(row => row.newNum !== null);
  async function copy(side: ReviewSide) {
    if (active.current !== target || inFlight.current) return;
    const text = readChangeBlockSide(target.rows, target[side], side);
    if (text === null) {
      setNotice('Could not verify this block against the current source.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      await navigator.clipboard.writeText(text);
      if (active.current === target) setNotice(`Copied ${sideName(side).toLowerCase()} block.`);
    } catch {
      if (active.current === target) setNotice('Could not access the clipboard. Nothing was copied.');
    } finally {
      if (active.current === target) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  return <>
    <div className="text-review__actions">
      {hasOriginal && <button type="button" className="btn btn--small" disabled={busy}
        onClick={() => { void copy('original'); }}>Copy original block</button>}
      {hasChanged && <button type="button" className="btn btn--small" disabled={busy}
        onClick={() => { void copy('changed'); }}>Copy changed block</button>}
    </div>
    <span className="text-review__announce" role="status">{notice}</span>
  </>;
}

function NoteCard({ note, attached, onDelete, onEdit }: {
  note: ReviewNote; attached: boolean; onDelete: () => void; onEdit: (body: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  return <li className="text-review__note">
    <strong>{sideName(note.side)} · line {note.line}</strong>
    {!attached && <span className="text-review__status">Detached: source edited</span>}
    <code dir="auto">{note.excerpt || '(blank line)'}</code>
    {editing ? <form onSubmit={e => {
      e.preventDefault();
      if (!draft.trim() || draft.length > MAX_NOTE_LENGTH) return;
      onEdit(draft); setEditing(false);
    }}>
      <label>Update note<textarea value={draft} onChange={e => setDraft(e.target.value)} maxLength={MAX_NOTE_LENGTH} /></label>
      <div className="text-review__actions"><button type="submit" className="btn btn--small" disabled={!draft.trim()}>Save note</button>
      <button type="button" className="btn btn--small" onClick={() => setEditing(false)}>Cancel edit</button></div>
    </form> : <>
      <p dir="auto">{note.body}</p>
      <div className="text-review__actions">
        <button type="button" className="btn btn--small" aria-label={`Edit note on ${sideName(note.side)} line ${note.line}`}
          onClick={() => { setDraft(note.body); setEditing(true); }}>Edit</button>
        <button type="button" className="btn btn--small" aria-label={`Remove note on ${sideName(note.side)} line ${note.line}`}
          onClick={onDelete}>Remove</button>
      </div>
    </>}
  </li>;
}

function ReviewBody({ book, setBook, result, selectedSection, visibleRows, initialAnchor, onClose }:
  Pick<TextReviewDialogProps, 'result' | 'selectedSection' | 'visibleRows' | 'initialAnchor' | 'onClose'> & {
    book: Notebook; setBook: React.Dispatch<React.SetStateAction<Notebook>>;
  }) {
  const selected = useMemo(() => selectChangeBlock(result, selectedSection, visibleRows),
    [result, selectedSection, visibleRows]);
  const summary = useMemo(() => summarizeReview(result, selected ?? undefined), [result, selected]);
  const preferredSide = initialAnchor?.side ??
    (selectedSection?.oldNum != null || (!selectedSection && book.original) ? 'original' : 'changed');
  const [side, setSide] = useState<ReviewSide>(preferredSide);
  const [lineInput, setLineInput] = useState(String(initialAnchor?.line ??
    (preferredSide === 'original' ? selectedSection?.oldNum : selectedSection?.newNum) ?? 1));
  const line = /^\d+$/.test(lineInput) ? Number(lineInput) : NaN;
  const sourceText = book[side];
  const preview = useMemo(() => physicalLine(sourceText, line), [sourceText, line]);
  const [body, setBody] = useState('');
  const [message, setMessage] = useState('');
  const canAdd = Boolean(summary && preview !== null && body.trim() && book.notes.length < MAX_NOTES);
  const changeSummary = <section aria-labelledby="text-review-summary">
    <h4 id="text-review-summary">Change summary</h4>
    {summary ? <>
      <p><strong>Whole comparison: </strong><LineCounts counts={summary.whole} /></p>
      {summary.selection && selected && <>
        <p><strong>Selected change: </strong><LineCounts counts={summary.selection} /></p>
        <SelectedBlockCopy rows={selected} original={book.original} changed={book.changed} />
      </>}
      <p className="text-review__muted">Line counts use the current comparison filters. They do not explain why the content changed.</p>
    </> : <p>A complete, current comparison is needed for a summary.</p>}
  </section>;
  return <TextDialog labelId="text-review-heading" descriptionId="text-review-help" className="text-confirm modal-card text-review" onClose={onClose}>
    <header className="modal-header">
      <h3 id="text-review-heading" className="modal-title">Review comparison</h3>
      <button type="button" data-dialog-focus={initialAnchor ? undefined : true} className="btn btn--small btn--icon" aria-label="Close review" onClick={onClose}><CloseIcon size={16} /></button>
    </header>
    <div className="modal-body text-review__body">
      {!initialAnchor && changeSummary}
      <section aria-labelledby="text-review-notes"><h4 id="text-review-notes">Line notes</h4>
        <form onSubmit={e => {
          e.preventDefault();
          if (!canAdd) return;
          const key = book.workspaceKey, revision = book.revisions[side];
          setBook(current => current.workspaceKey === key && current.revisions[side] === revision &&
            current.notes.length < MAX_NOTES ? addNote(current, key, side, revision, line, body) : current);
          setBody(''); setMessage(`Note added on ${sideName(side)} line ${line}.`);
        }}>
          <div className="text-review__location">
            <label>Source<select aria-label="Source" value={side} onChange={e => setSide(e.target.value as ReviewSide)}>
              <option value="original">Original</option><option value="changed">Changed</option>
            </select></label>
            <label>Line number<input type="number" min="1" step="1" value={lineInput} onChange={e => setLineInput(e.target.value)} /></label>
          </div>
          <div className="text-review__fragment">
            <span id="text-review-location-name" className="text-review__fragment-label">{preview === null ? 'No matching source line' : `${sideName(side)} · line ${line}`}</span>
            <code className="text-review__preview" dir="auto">{preview === null ? 'No line at this location.' : preview === '' ? '(blank line)' :
              preview.length > 160 ? preview.slice(0,159) + '…' : preview}</code>
          </div>
          <label>Note<textarea data-dialog-focus={initialAnchor ? true : undefined} aria-describedby="text-review-location-name" value={body} onChange={e => setBody(e.target.value)} rows={3} maxLength={MAX_NOTE_LENGTH} /></label>
          <button className="btn btn--primary" type="submit" disabled={!canAdd}>Add line note</button>
          {book.notes.length >= MAX_NOTES && <p>Remove a note before adding another (limit: {MAX_NOTES}).</p>}
          <span className="text-review__announce" role="status">{message}</span>
        </form>
        <p id="text-review-help" className="text-review__muted">Private to this open comparison unless you download a notes file. Notes are never sent to a server by DiffLens. Editing a source detaches its earlier notes; replacing the comparison or reloading clears them.</p>
        {book.notes.length > 0 && <ol className="text-review__notes" aria-label="Line notes">
          {book.notes.map(note => <NoteCard key={note.id} note={note} attached={isAttached(book, note)}
            onEdit={raw => setBook(current => changeNote(current, book.workspaceKey, note.id, raw))}
            onDelete={() => setBook(current => deleteNote(current, book.workspaceKey, note.id))} />)}
        </ol>}
      </section>
      {initialAnchor && changeSummary}
      <ReviewNoteFiles book={book} setBook={setBook} />
    </div>
  </TextDialog>;
}

/** Keep mounted while closed. No browser storage or network access. */
export function TextReviewDialog(props: TextReviewDialogProps) {
  const { workspaceKey, oldText, newText, open } = props;
  const [book, setBook] = useState(() => createNotebook(workspaceKey, oldText, newText));
  const current = synchronizeNotebook(book, workspaceKey, oldText, newText);
  const hasNotes = current.notes.length > 0;
  const onNotesPresenceChange = props.onNotesPresenceChange;
  useLayoutEffect(() => { onNotesPresenceChange?.(hasNotes); }, [hasNotes, onNotesPresenceChange]);
  if (current !== book) {
    setBook(current); // React discards this render before exposing any stale notes or callbacks.
    return null;
  }
  return open ? <ReviewBody key={workspaceKey} {...props} book={book} setBook={setBook}/> : null;
}
