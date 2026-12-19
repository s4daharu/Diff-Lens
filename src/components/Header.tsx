import { useEffect, useId, useRef, useState } from 'react';
import { KeyboardIcon, LogoIcon, MoonIcon, SunIcon } from './Icons';
import { SAMPLE_PRESETS } from '../lib/sample';
import type { ComparisonType, SamplePreset } from '../lib/types';

interface HeaderProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  comparisonType: ComparisonType;
  onComparisonTypeChange: (type: ComparisonType) => void;
  onNewDiff: () => void;
  busy: boolean;
  onSelectPreset?: (preset: SamplePreset) => void;
  onTrySample?: () => void;
  onOpenShortcuts?: () => void;
  onImportSession?: (file: File) => void;
  onShowSaved?: () => void;
}

export function Header({
  theme,
  onToggleTheme,
  comparisonType,
  onComparisonTypeChange,
  onNewDiff,
  busy,
  onSelectPreset,
  onTrySample,
  onOpenShortcuts,
  onImportSession,
  onShowSaved,
}: HeaderProps) {
  const [samplesOpen, setSamplesOpen] = useState(false);
  const samplesId = useId();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const samplesButtonRef = useRef<HTMLButtonElement>(null);
  const sessionInputRef = useRef<HTMLInputElement>(null);
  const isText = comparisonType === 'text';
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
    <button type="button" className="btn btn--primary" onClick={onNewDiff}>
      New diff
    </button>
  );
  const themeToggle = (
    <button type="button" className="btn btn--ghost"
      onClick={onToggleTheme} title={themeLabel} aria-label={themeLabel}>
      {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
      <span className={isText ? 'proof-shell__label' : 'btn__label'}>
        {theme === 'dark' ? 'Light' : 'Dark'}
      </span>
    </button>
  );

  return (
    <header className={isText ? 'header header--proof-desk' : 'header'}>
      <div className="header__brand">
        {isText
          ? <span className="proof-shell__mark" aria-hidden="true">±</span>
          : <LogoIcon size={30} />}
        <div className="header__titles">
          <span className="header__name">DiffLens</span>
          <span className="header__tagline">
            {isText ? 'Local comparison' : 'Open source diff checker — runs 100% in your browser'}
          </span>
        </div>
      </div>

      <div className="comparison-type-switch" role="group" aria-label="Comparison type">
        {(['text', 'image'] as const).map((type) => (
          <button
            type="button"
            key={type}
            className={comparisonType === type
              ? 'comparison-type-switch__button comparison-type-switch__button--active'
              : 'comparison-type-switch__button'}
            aria-pressed={comparisonType === type}
            onClick={() => {
              setSamplesOpen(false);
              onComparisonTypeChange(type);
            }}
          >
            {type === 'text' ? 'Text' : 'Image'}
          </button>
        ))}
      </div>

      <div className="header__actions">
        {busy && (
          <span className="header__busy" role="status" aria-live="polite">
            Comparing…
          </span>
        )}

        {isText ? (
          <>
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
                    <span className="proof-shell__chevron" aria-hidden="true">▾</span>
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
                  className="btn btn--ghost proof-shell__shortcuts"
                  onClick={onOpenShortcuts}
                  title="Keyboard shortcuts (Press ?)"
                  aria-label="Keyboard shortcuts"
                  aria-haspopup="dialog"
                >
                  <KeyboardIcon size={16} />
                  <span className="proof-shell__label">Shortcuts</span>
                </button>
              )}

              {themeToggle}
            </div>
          </>
        ) : (
          <>
            {themeToggle}
            {newDiff}
          </>
        )}
      </div>
    </header>
  );
}
