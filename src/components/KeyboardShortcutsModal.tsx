import { CloseIcon, KeyboardIcon } from './Icons';
import { TextDialog } from './TextDialog';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { key: 'Ctrl / ⌘ + Enter', desc: 'Compare, once both sources are ready' },
  { key: 'Ctrl / ⌘ + 1', desc: 'Switch to Side-by-Side view' },
  { key: 'Ctrl / ⌘ + 2', desc: 'Switch to Unified view' },
  { key: 'Ctrl / ⌘ + S', desc: 'Download .patch file' },
  { key: 'Ctrl / ⌘ + F', desc: 'Find within diff' },
  { key: 'Ctrl / ⌘ + E', desc: 'Open or focus the docked source editor' },
  { key: 'Enter / Shift + Enter', desc: 'Next / previous match while searching' },
  { key: 'Ctrl / ⌘ + Z', desc: 'Undo last section merge' },
  { key: 'Ctrl / ⌘ + Shift + Z / Y', desc: 'Redo section merge' },
  { key: 'Alt + N / Alt + ↓', desc: 'Jump to next change section' },
  { key: 'Alt + P / Alt + ↑', desc: 'Jump to previous change section' },
  { key: '?', desc: 'Toggle keyboard shortcuts help' },
  { key: 'Esc', desc: 'Close dialogs, search, or the source editor' },
];

export function KeyboardShortcutsModal({
  isOpen,
  onClose,
}: KeyboardShortcutsModalProps) {
  if (!isOpen) return null;

  return (
    <TextDialog labelId="shortcuts-title" className="modal-card shortcuts-dialog" onClose={onClose}>
      <div
        className="shortcuts-dialog__frame"
        onKeyDown={(event) => {
          if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
          event.preventDefault();
          onClose();
        }}
      >
        <header className="modal-header">
          <div className="modal-title">
            <KeyboardIcon size={18} />
            <h3 id="shortcuts-title">Keyboard shortcuts</h3>
          </div>
          <button
            type="button"
            className="btn btn--small btn--icon btn--ghost"
            onClick={onClose}
            aria-label="Close dialog"
            data-dialog-focus
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="modal-body">
          <table className="shortcuts-table">
            <tbody>
              {SHORTCUTS.map((item) => (
                <tr key={item.key}>
                  <td className="shortcuts-key">
                    <kbd>{item.key}</kbd>
                  </td>
                  <td className="shortcuts-desc">{item.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className="modal-footer">
          <button type="button" className="btn btn--primary" onClick={onClose}>
            Got it
          </button>
        </footer>
      </div>
    </TextDialog>
  );
}
