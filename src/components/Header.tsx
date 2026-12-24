import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { appInstall } from '../lib/appInstall';
import { ChevronDownIcon, KeyboardIcon, LensMark, MoonIcon, PlusIcon, SunIcon } from './Icons';
import { SAMPLE_PRESETS } from '../lib/sample';
import type { SamplePreset } from '../lib/types';

interface HeaderProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNewDiff: () => void;
  busy: boolean;
  onSelectPreset?: (preset: SamplePreset) => void;
  onTrySample?: () => void;
  onOpenShortcuts?: () => void;
  onImportSession?: (file: File) => void;
  onShowSaved?: () => void;
  onUpdate?: () => void;
  updating?: boolean;
}

export function Header({
  theme,
  onToggleTheme,
  onNewDiff,
  busy,
  onSelectPreset,
  onTrySample,
  onOpenShortcuts,
  onImportSession,
  onShowSaved,
  onUpdate,
  updating,
}: HeaderProps) {
  const [samplesOpen, setSamplesOpen] = useState(false);
  const samplesId = useId();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const samplesButtonRef = useRef<HTMLButtonElement>(null);
  const sessionInputRef = useRef<HTMLInputElement>(null);
  const installButton = useRef<HTMLButtonElement>(null);
  const themeButton = useRef<HTMLButtonElement>(null);
  const subscribeToInstall = useCallback((notify: () => void) => appInstall.subscribe(() => {
    // If an offer expires (even via browser chrome), don't strand keyboard
    // focus on <body>, or steal focus from someone typing a comparison.
    if (installButton.current && document.activeElement === installButton.current && !appInstall.available()) {
      themeButton.current?.focus({ preventScroll: true });
    }
    notify();
  }), []);
  const canInstall = useSyncExternalStore(subscribeToInstall, appInstall.available, () => false);
  const themeLabel = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  useEffect(() => {
    if (!samplesOpen) return;
    const onClick = (event: PointerEvent) => {
      if (!dropdownRef.current?.contains(event.target as Node)) {
        setSamplesOpen(false);
      }
    };
    document.addEventListener('pointerdown', onClick);
    return () => document.removeEventListener('pointerdown', onClick);
  }, [samplesOpen]);

  const closeAndRestoreSamples = () => {
    setSamplesOpen(false);
    samplesButtonRef.current?.focus({ preventScroll: true });
  };

  const newDiff = (
    <button type="button" className="btn proof-shell__new" onClick={onNewDiff}>
      <PlusIcon size={14} />New diff
    </button>
  );
  const themeToggle = (
    <button ref={themeButton} type="button" className="btn btn--ghost btn--icon"
      onClick={onToggleTheme} title={themeLabel} aria-label={themeLabel}>
      {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
    </button>
  );

  return (
    <header className="header header--proof-desk">
      <div className="header__brand">
        <LensMark size={28} />
        <span className="header__name">DiffLens</span>
      </div>

      <div className="header__actions">
        <div className="proof-shell__update" role="status">
          {onUpdate && (
            <button type="button" className="btn" onClick={onUpdate} disabled={updating}
              title="Reload DiffLens with the new version. Your draft is kept.">
              {updating ? 'Updating…' : 'Update available'}
            </button>
          )}
        </div>
        {busy && (
          <span className="header__busy" role="status" aria-live="polite">
            Comparing…
          </span>
        )}

        <div className="proof-shell__group proof-shell__sessions"
          role="group" aria-label="Comparison session">
          {onShowSaved && (
            <button type="button" className="btn btn--ghost"
              onClick={onShowSaved} aria-haspopup="dialog" aria-label="Saved comparisons">
              Saved
            </button>
          )}

          {onImportSession && (
            <>
              <input
                ref={sessionInputRef}
                type="file"
                accept=".difflens.json,.json,application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) onImportSession(file);
                }}
              />
              <button type="button" className="btn btn--ghost"
                onClick={() => sessionInputRef.current?.click()}
                title="Open a saved DiffLens comparison session"
                aria-label="Open comparison session">
                Open session
              </button>
            </>
          )}

          {newDiff}
        </div>

        <div className="proof-shell__group proof-shell__utilities"
          role="group" aria-label="Workspace utilities">
          {(onTrySample || onSelectPreset) && (
            <div className="dropdown-wrapper proof-shell__sample-disclosure"
              ref={dropdownRef}
              onBlur={(event) => {
                if (samplesOpen && !event.currentTarget.contains(event.relatedTarget)) {
                  setSamplesOpen(false);
                }
              }}
              onKeyDown={(event) => {
                if (!samplesOpen || event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                closeAndRestoreSamples();
              }}
            >
              <button
                type="button"
                ref={samplesButtonRef}
                className="btn btn--ghost"
                onClick={() => setSamplesOpen((open) => !open)}
                title="Load example text datasets"
                aria-label="Samples"
                aria-expanded={samplesOpen}
                aria-controls={samplesId}
              >
                Samples
                <ChevronDownIcon size={13} className="proof-shell__chevron" />
              </button>

              <div id={samplesId}
                className="dropdown-menu proof-shell__samples"
                role="group" aria-label="Sample comparisons" hidden={!samplesOpen}>
                <div className="dropdown-header">Choose a sample</div>
                {onTrySample && (
                  <button type="button" className="dropdown-item dropdown-item--stack" aria-label="Try with sample text"
                    onClick={() => {
                      closeAndRestoreSamples();
                      onTrySample();
                    }}>
                    <span className="dropdown-item__title">Try with sample text</span>
                    <span className="dropdown-item__desc">Quick example</span>
                  </button>
                )}
                {onSelectPreset && SAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="dropdown-item dropdown-item--stack"
                    onClick={() => {
                      closeAndRestoreSamples();
                      onSelectPreset(preset);
                    }}
                  >
                    <span className="dropdown-item__title">{preset.label}</span>
                    <span className="dropdown-item__desc">
                      {preset.category} · {preset.oldName}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {onOpenShortcuts && (
            <button
              type="button"
              className="btn btn--ghost btn--icon proof-shell__shortcuts"
              onClick={onOpenShortcuts}
              title="Keyboard shortcuts (Press ?)"
              aria-label="Keyboard shortcuts"
              aria-haspopup="dialog"
            >
              <KeyboardIcon size={16} />
            </button>
          )}

          {canInstall && (
            <button ref={installButton} type="button" className="btn btn--ghost proof-shell__install"
              onClick={appInstall.request}>
              Install app
            </button>
          )}
          {themeToggle}
        </div>
      </div>
    </header>
  );
}
