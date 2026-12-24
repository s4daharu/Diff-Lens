import type { ContextSetting, DiffOptions, Granularity } from '../lib/types';
import { SYNTAX_LANGUAGES, type LangId, type SyntaxLanguage } from '../lib/syntaxLanguages';
import { ChoiceGroup, Switch } from './OptionControls';

const CONTEXT_CHOICES: ContextSetting[] = ['all', 10, 5, 3, 0];

/** Everything about how the result looks. Nothing here changes what counts as a difference. */
export function ViewPanel({
  options, onOptionsChange, wrap, onWrapChange, lineNumbers, onLineNumbersChange,
  syntaxLanguage, detectedLanguage, onSyntaxChange, onOpenLanguage, onOpenAppearance,
}: {
  options: DiffOptions;
  onOptionsChange: (next: DiffOptions) => void;
  wrap: boolean;
  onWrapChange: (wrap: boolean) => void;
  lineNumbers: boolean;
  onLineNumbersChange: (show: boolean) => void;
  syntaxLanguage: SyntaxLanguage;
  detectedLanguage: LangId;
  onSyntaxChange: (enabled: boolean) => void;
  onOpenLanguage: () => void;
  onOpenAppearance: () => void;
}) {
  // A session file can carry any number of context lines.
  const contexts = CONTEXT_CHOICES.includes(options.context)
    ? CONTEXT_CHOICES : [...CONTEXT_CHOICES, options.context];
  return (
    <>
      <section className="option-section">
        <ChoiceGroup<string> legend="Unchanged lines" name="context"
          hint="How many to keep around each change"
          value={String(options.context)}
          onChange={(value) => onOptionsChange({ ...options, context: value === 'all' ? 'all' : Number(value) })}
          choices={contexts.map(value => ({
            value: String(value),
            label: value === 'all' ? 'All' : value === 0 ? 'None' : String(value),
          }))} />
        <ChoiceGroup<Granularity> legend="Highlight changes by" name="granularity"
          hint="Smart uses words for prose and characters for code"
          value={options.granularity}
          onChange={(granularity) => onOptionsChange({ ...options, granularity })}
          choices={[
            { value: 'chars', label: 'Character' },
            { value: 'words', label: 'Word' },
            { value: 'smart', label: 'Smart' },
          ]} />
      </section>
      <section className="option-section">
        <Switch name="Wrap long lines" label="Wrap long lines" checked={wrap} onChange={onWrapChange} />
        <Switch name="Line numbers" label="Line numbers" checked={lineNumbers} onChange={onLineNumbersChange} />
        <Switch name="Syntax highlighting" label="Syntax highlighting"
          checked={syntaxLanguage !== 'text'} onChange={onSyntaxChange} />
      </section>
      <section className="option-section option-section--links">
        <button type="button" className="dropdown-item" aria-haspopup="dialog" onClick={onOpenLanguage}>
          Language: {syntaxLanguage === 'auto' ? `Auto (${SYNTAX_LANGUAGES[detectedLanguage]})`
            : SYNTAX_LANGUAGES[syntaxLanguage]}
        </button>
        <button type="button" className="dropdown-item" aria-haspopup="dialog" onClick={onOpenAppearance}>
          Diff appearance…
        </button>
      </section>
    </>
  );
}
