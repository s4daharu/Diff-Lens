import { useState, type CSSProperties } from 'react';
import { TextDialog } from './TextDialog';
import {
  APPEARANCE_ROLES,
  DEFAULT_DIFF_APPEARANCE,
  appearanceDecorations,
  normalizeDiffAppearance,
  validateAppearanceColors,
  type AppearanceColors,
  type AppearanceDecoration,
  type AppearanceRole,
  type AppearanceStyle,
  type AppearanceTheme,
  type DiffAppearance,
} from '../lib/diffAppearance';
import './diffAppearance.css';

const ROLE_NAMES: Record<AppearanceRole, string> = {
  added: 'Added line',
  removed: 'Removed line',
  changed: 'Changed line',
  'inline-added': 'Added text within a line',
  'inline-removed': 'Removed text within a line',
  'moved-from': 'Moved from',
  'moved-to': 'Moved to',
};

const SWATCHES: Record<AppearanceTheme, Record<AppearanceRole, AppearanceColors>> = {
  light: {
    added: { foreground: '#10201f', background: '#e8f7ee' },
    removed: { foreground: '#10201f', background: '#fdeded' },
    changed: { foreground: '#10201f', background: '#fff5d9' },
    'inline-added': { foreground: '#16703f', background: '#c6edd5' },
    'inline-removed': { foreground: '#b3243b', background: '#f9ced2' },
    'moved-from': { foreground: '#10201f', background: '#fdeded' },
    'moved-to': { foreground: '#10201f', background: '#e8f7ee' },
  },
  dark: {
    added: { foreground: '#e5efee', background: '#0f2a1d' },
    removed: { foreground: '#e5efee', background: '#2c1519' },
    changed: { foreground: '#e5efee', background: '#2a2410' },
    'inline-added': { foreground: '#7fe3aa', background: '#1a4630' },
    'inline-removed': { foreground: '#ff9fa8', background: '#4d2329' },
    'moved-from': { foreground: '#e5efee', background: '#2c1519' },
    'moved-to': { foreground: '#e5efee', background: '#0f2a1d' },
  },
};

function Decorations({
  id, title, value, onChange,
}: {
  id: string;
  title: string;
  value: AppearanceDecoration | undefined;
  onChange: (value: AppearanceDecoration | undefined) => void;
}) {
  return (
    <label className="session-modal__label" htmlFor={id}>
      {title}
      <select id={id} aria-label={title} className="session-modal__input" value={value ?? 'default'}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === 'single' || next === 'double' || next === 'none' ? next : undefined);
        }}>
        <option value="default">Default</option>
        <option value="none">None</option>
        <option value="single">Single</option>
        <option value="double">Double</option>
      </select>
    </label>
  );
}

export function DiffAppearanceDialog({
  appearance, theme = 'light', onClose, onApply,
}: {
  appearance: DiffAppearance;
  theme?: AppearanceTheme;
  onClose: () => void;
  onApply: (value: DiffAppearance) => void;
}) {
  const [draft, setDraft] = useState(appearance);
  const [palette, setPalette] = useState(theme);
  const [role, setRole] = useState<AppearanceRole>('added');
  const entry = draft[palette][role] ?? {};
  const selectedError = entry.colors ? validateAppearanceColors(entry.colors) : null;
  const firstError = (['light', 'dark'] as const).flatMap((mode) =>
    APPEARANCE_ROLES.map((id) => {
      const colors = draft[mode][id]?.colors;
      return colors && validateAppearanceColors(colors) ? { mode, id } : null;
    }),
  ).find(Boolean);

  const change = (patch: Partial<AppearanceStyle>) => setDraft(current => ({
    ...current,
    [palette]: {
      ...current[palette],
      [role]: { ...current[palette][role], ...patch },
    },
  }));
  const colors = entry.colors;
  const sample = colors && !selectedError ? colors : SWATCHES[palette][role];
  const decoration = appearanceDecorations(role, entry);
  const preview: CSSProperties = {
    color: sample.foreground,
    backgroundColor: sample.background,
    fontWeight: entry.bold ? 700 : role.startsWith('inline-') ? 600 : undefined,
    fontStyle: entry.italic ? 'italic' : undefined,
    textDecorationLine: decoration?.line ?? (role === 'inline-removed' ? 'line-through' : undefined),
    textDecorationStyle: decoration?.style as CSSProperties['textDecorationStyle'],
  };

  return (
    <TextDialog labelId="diff-appearance-title" descriptionId="diff-appearance-help"
      className="text-confirm modal-card session-modal diff-appearance" onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!firstError) onApply(normalizeDiffAppearance(draft));
      }}>
        <header className="modal-header">
          <div className="modal-title"><h3 id="diff-appearance-title">Diff appearance</h3></div>
        </header>
        <div className="modal-body session-modal__body">
          <p className="session-modal__hint" id="diff-appearance-help">
            Customize text results in this browser. Print and Save as PDF use the light palette.
            Other exports and shared comparisons keep their own appearance.
          </p>
          <div className="diff-appearance__fields">
            <label className="session-modal__label" htmlFor="diff-appearance-palette">
              Palette
              <select id="diff-appearance-palette" aria-label="Palette" className="session-modal__input" data-dialog-focus
                value={palette} onChange={(event) => setPalette(event.target.value === 'dark' ? 'dark' : 'light')}>
                <option value="light">Light and print</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <label className="session-modal__label" htmlFor="diff-appearance-role">
              Change type
              <select id="diff-appearance-role" aria-label="Change type" className="session-modal__input" value={role}
                onChange={(event) => {
                  const next = APPEARANCE_ROLES.find(value => value === event.target.value);
                  if (next) setRole(next);
                }}>
                {APPEARANCE_ROLES.map(value => <option key={value} value={value}>{ROLE_NAMES[value]}</option>)}
              </select>
            </label>
            <label className="diff-appearance__check diff-appearance__full">
              <input type="checkbox" checked={!!entry.colors}
                onChange={(event) => change({ colors: event.target.checked ? SWATCHES[palette][role] : undefined })} />
              Use custom colors
            </label>
            {colors && (
              <>
                {(['foreground', 'background'] as const).map((key) => (
                  <label className="session-modal__label" htmlFor={`diff-appearance-${key}`} key={key}>
                    {key === 'foreground' ? 'Text color' : 'Background color'}
                    <input id={`diff-appearance-${key}`} className="session-modal__input" type="text"
                      spellCheck={false} autoComplete="off" maxLength={7}
                      value={colors[key]} aria-invalid={!!selectedError}
                      aria-describedby={selectedError ? 'diff-appearance-color-error' : undefined}
                      onChange={(event) => change({ colors: { ...colors, [key]: event.target.value } })} />
                  </label>
                ))}
                {selectedError && (
                  <p className="session-modal__hint diff-appearance__full diff-appearance__error"
                    id="diff-appearance-color-error">{selectedError}</p>
                )}
              </>
            )}
            <label className="diff-appearance__check">
              <input type="checkbox" checked={!!entry.bold}
                onChange={(event) => change({ bold: event.target.checked ? true : undefined })} />
              Bold
            </label>
            <label className="diff-appearance__check">
              <input type="checkbox" checked={!!entry.italic}
                onChange={(event) => change({ italic: event.target.checked ? true : undefined })} />
              Italic
            </label>
            <Decorations id="diff-appearance-underline" title="Underline" value={entry.underline}
              onChange={(underline) => change({ underline })} />
            <Decorations id="diff-appearance-strike" title="Strikethrough" value={entry.strike}
              onChange={(strike) => change({ strike })} />
          </div>
          <p className="session-modal__hint">
            A decoration affects the selected change type. When underline and strike are both on,
            browsers use one stroke style, so double takes precedence.
          </p>
          <p className="diff-appearance__preview" data-testid="diff-appearance-preview" style={preview}>
            {ROLE_NAMES[role]} · Sample text
          </p>
          <div aria-live="polite">
            {firstError && (firstError.id !== role || firstError.mode !== palette) && (
              <p className="session-modal__hint diff-appearance__error">
                {firstError.mode === 'light' ? 'Light and print' : 'Dark'}: fix colors for {ROLE_NAMES[firstError.id]} before applying.
              </p>
            )}
          </div>
        </div>
        <footer className="modal-footer">
          <button type="button" className="btn" onClick={() => setDraft(DEFAULT_DIFF_APPEARANCE)}>Reset defaults</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={!!firstError}>Apply appearance</button>
        </footer>
      </form>
    </TextDialog>
  );
}
