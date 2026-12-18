import type { ComparisonSession } from './session';
import type { SavedComparison } from './savedComparisons';
import { save, storageKeys } from './storage';
import type { ComparisonType } from './types';

interface SaveWorkspace {
  generation: number;
  snapshot: object;
  fromShare: boolean;
  compared: boolean;
  type: ComparisonType;
}

/** An explicit save may finish in the library but must not adopt a changed workspace. */
export function sameSaveWorkspace(started: SaveWorkspace, current: SaveWorkspace): boolean {
  return started.generation === current.generation && started.snapshot === current.snapshot &&
    started.fromShare === current.fromShare && started.compared === current.compared &&
    started.type === 'text' && current.type === 'text';
}

/** Called only after a successful, explicit save of the still-current temporary share. */
export function persistSavedShareDraft(
  session: ComparisonSession,
  entry: SavedComparison,
  write: (key: string, value: unknown) => void = save,
): void {
  const { original, changed } = session.sources;
  const preferences = session.preferences;
  write(storageKeys.options, preferences.options);
  write(storageKeys.viewMode, preferences.viewMode);
  write(storageKeys.wrap, preferences.wrap);
  write(storageKeys.lineNumbers, preferences.lineNumbers);
  write(storageKeys.syntax, preferences.syntaxEnabled);
  write(storageKeys.draft, {
    oldText: original.text, newText: changed.text,
    names: { old: original.name, new: changed.name },
    ready: { old: original.ready, new: changed.ready },
    compared: original.ready && changed.ready,
    savedId: entry.id, savedRevision: entry.savedAt, sessionName: null,
    syntaxLanguage: preferences.syntaxLanguage,
  });
}
