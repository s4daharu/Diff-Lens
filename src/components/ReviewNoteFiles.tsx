import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { exportNotes, importNotes, MAX_ARCHIVE_BYTES } from '../lib/noteArchive';
import { isAttached, type Notebook } from '../lib/textReview';

/** Pending imports/exports are scoped to the exact visible notebook, including its note list. */
export function ReviewNoteFiles({ book, setBook }: {
  book: Notebook; setBook: Dispatch<SetStateAction<Notebook>>;
}) {
  const active = useRef<Notebook | null>(null);
  const generation = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ original: Notebook; imported: Notebook } | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    active.current = book;
    setPreview(null); setBusy(false); setNotice('');
    return () => { active.current = null; };
  }, [book]);
  const attached = book.notes.filter(n => isAttached(book, n)).length;

  async function transfer(file?: File) {
    const initial = book, epoch = ++generation.current;
    const stillCurrent = () => epoch === generation.current && active.current === initial;
    setNotice(''); setPreview(null); setBusy(true);
    try {
      if (file) {
        if (file.size > MAX_ARCHIVE_BYTES) throw new Error('The notes file exceeds the 2 MiB limit.');
        const text = await file.text();
        if (!stillCurrent()) return;
        const imported = await importNotes(text, initial);
        if (stillCurrent()) setPreview({ original: initial, imported });
      } else {
        const text = await exportNotes(initial);
        if (!stillCurrent()) return;
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url; a.download = 'comparison.difflens-notes.json';
        a.style.display = 'none';
        document.body.append(a);
        try { a.click(); }
        finally { a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
        setNotice('Prepared the attached notes for download.');
      }
    } catch (error) {
      if (stillCurrent()) setNotice(error instanceof Error ? error.message : 'Could not process the note file.');
    } finally {
      if (stillCurrent()) setBusy(false);
    }
  }
  return <section className="text-review__files" aria-labelledby="text-review-files">
    <h4 id="text-review-files">Transfer notes</h4>
    <p className="text-review__muted">Note files contain comment text, line numbers and fingerprints of both sources, but not the source files. Detached notes are excluded. The recipient needs the exact same sources.</p>
    <div className="text-review__actions">
      <button type="button" className="btn btn--small" disabled={busy || !attached} onClick={() => { void transfer(); }}>Download attached notes</button>
      <button type="button" className="btn btn--small" disabled={busy} onClick={() => picker.current?.click()}>Choose notes file</button>
      <input ref={picker} type="file" accept=".json,application/json" hidden aria-label="Notes file" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void transfer(file);
      }}/>
    </div>
    {preview?.original === book && <>
      <p>Append {preview.imported.notes.length - book.notes.length} notes from this file? Existing notes stay in place.</p>
      <div className="text-review__actions">
        <button type="button" className="btn btn--small btn--primary" onClick={() => {
          setBook(current => current === preview.original ? preview.imported : current); setPreview(null);
        }}>Import verified notes</button>
        <button type="button" className="btn btn--small" onClick={() => setPreview(null)}>Cancel import</button>
      </div>
    </>}
    <p role="status" className="text-review__muted">{busy ? 'Checking note file…' : notice}</p>
  </section>;
}
