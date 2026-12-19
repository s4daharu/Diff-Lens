import { useMemo } from 'react';
import { CheckIcon, PencilIcon, SwapIcon } from './Icons';
import { countLines } from '../lib/textStats';

interface SourcesBarProps {
  oldText: string;
  newText: string;
  oldName: string | null;
  newName: string | null;
  equalityLabel: string | null;
  saveStatus: 'unsaved' | 'saving' | 'saved' | 'checking';
  onSave: () => void;
  sessionName: string | null;
  editorOpen: boolean;
  onEdit: () => void;
  onSwap: () => void;
}

export function SourcesBar({
  oldText,
  newText,
  oldName,
  newName,
  equalityLabel,
  saveStatus,
  onSave,
  sessionName,
  editorOpen,
  onEdit,
  onSwap,
}: SourcesBarProps) {
  const oldLines = useMemo(() => countLines(oldText), [oldText]);
  const newLines = useMemo(() => countLines(newText), [newText]);

  return (
    <div className="sources-bar" role="group" aria-label="Comparison sources">
      <div className="sources-bar__files">
        <span className="source-chip source-chip--old" title={oldName ?? 'Original text source'}>
          {oldName && <span className="source-chip__side">Original:</span>}
          <span className="source-chip__name" dir="auto">{oldName ?? 'Original'}</span>
          <span className="source-chip__meta">
            {oldLines.toLocaleString()} {oldLines === 1 ? 'line' : 'lines'}
          </span>
        </span>

        <span className="sources-bar__arrow" aria-hidden="true">→</span>

        <span className="source-chip source-chip--new" title={newName ?? 'Changed text source'}>
          {newName && <span className="source-chip__side">Changed:</span>}
          <span className="source-chip__name" dir="auto">{newName ?? 'Changed'}</span>
          <span className="source-chip__meta">
            {newLines.toLocaleString()} {newLines === 1 ? 'line' : 'lines'}
          </span>
        </span>
      </div>

      <div className="sources-bar__actions">
        <div className="sources-save">
          <span className="sources-session-name" title={sessionName ?? undefined}>
            <strong dir="auto">{sessionName ?? 'Untitled comparison'}</strong>
          </span>
          <span className="sources-save__status" data-save-status={saveStatus} role="status">
            {saveStatus === 'saved' ? 'Saved locally' : saveStatus === 'saving' ? 'Saving…'
              : saveStatus === 'checking' ? 'Checking save…' : 'Unsaved'}
          </span>
          <button type="button" className="btn btn--small" disabled={saveStatus !== 'unsaved'}
            aria-label="Save comparison locally" onClick={onSave}>Save</button>
        </div>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={onSwap}
          title="Swap original and changed text"
          aria-label="Swap texts"
        >
          <SwapIcon size={15} />
          <span>Swap</span>
        </button>
        <button
          type="button"
          className="btn btn--small"
          onClick={onEdit}
          title="Edit original and changed text (Ctrl+E)"
          aria-expanded={editorOpen}
          aria-controls={editorOpen ? 'source-editor' : undefined}
          data-edit-sources
        >
          <PencilIcon size={14} />
          <span>Edit sources</span>
        </button>
      </div>
      {equalityLabel && <span className="sources-bar__same" role="status">
        <CheckIcon size={14} /> {equalityLabel}
      </span>}
    </div>
  );
}
