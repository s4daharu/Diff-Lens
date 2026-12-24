import { useEffect, useRef, useState } from 'react';
import { COMMON_IGNORE_RULES, MAX_IGNORE_RULES, validateIgnoreRule } from '../lib/ignoreRules';
import { countFilteredLines, disableFilters, listActiveFilters } from '../lib/filters';
import type { DiffOptions, DiffRow, IgnoreRule, IgnoreRuleKind } from '../lib/types';
import { ChevronDownIcon, ChevronUpIcon, CloseIcon } from './Icons';
import { Switch } from './OptionControls';

interface FilterProps {
  options: DiffOptions;
  onChange: (next: DiffOptions) => void;
}

const FILTERS = [
  { key: 'ignoreWhitespace', name: 'Ignore whitespace', label: 'Whitespace', hint: 'Spaces and tabs at the start or end of a line' },
  { key: 'ignoreCase', name: 'Ignore case', label: 'Case', hint: 'Uppercase and lowercase letters' },
  { key: 'ignoreLineEndings', name: 'Ignore line endings', label: 'Line endings', hint: 'Windows (CRLF) and Unix (LF)' },
  { key: 'ignoreQuoteStyle', name: 'Ignore quote style', label: 'Quote style', hint: 'Curly and straight quotes' },
  { key: 'ignoreDashStyle', name: 'Ignore dash style', label: 'Dash style', hint: 'Hyphens, en dashes and em dashes' },
] as const;

function IgnoreRuleEditor({ rule, index, count, focusOnMount, onChange, onMove, onRemove }: {
  rule: IgnoreRule;
  index: number;
  count: number;
  focusOnMount: boolean;
  onChange: (rule: IgnoreRule) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [kind, setKind] = useState<IgnoreRuleKind>(rule.kind);
  const [pattern, setPattern] = useState(rule.pattern);
  const input = useRef<HTMLInputElement>(null);
  const [focusFirst] = useState(focusOnMount);

  useEffect(() => { if (focusFirst) input.current?.focus(); }, [focusFirst]);
  useEffect(() => {
    setKind(rule.kind);
    setPattern(rule.pattern);
  }, [rule.kind, rule.pattern]);

  const error = validateIgnoreRule({ kind, pattern, enabled: rule.enabled });
  const update = (nextKind: IgnoreRuleKind, nextPattern: string) => {
    setKind(nextKind);
    setPattern(nextPattern);
    const next = { ...rule, kind: nextKind, pattern: nextPattern };
    // A rule that has never had a pattern starts working as soon as it gets one.
    if (validateIgnoreRule(next) === null) onChange({ ...next, enabled: rule.enabled || rule.pattern === '' });
  };

  return (
    <li className="ignore-rule">
      <div className="ignore-rule__controls">
        <input type="checkbox" role="switch" className="switch__input"
          aria-label={`Enable ignore rule ${index + 1}`}
          title={error ?? 'Turn this rule on or off'}
          checked={rule.enabled} disabled={Boolean(error)}
          onChange={(event) => onChange({ ...rule, enabled: event.target.checked })} />
        <select className="select ignore-rule__kind" aria-label={`Ignore rule ${index + 1} type`}
          value={kind} onChange={(event) => update(event.target.value as IgnoreRuleKind, pattern)}>
          <option value="literal">Exact text</option>
          <option value="regex">Regex</option>
        </select>
        <div className="ignore-rule__actions">
          {count > 1 && <>
            <button type="button" className="btn btn--small btn--ghost btn--icon" disabled={index === 0}
              onClick={() => onMove(-1)} aria-label={`Move ignore rule ${index + 1} up`} title="Apply earlier">
              <ChevronUpIcon size={13} />
            </button>
            <button type="button" className="btn btn--small btn--ghost btn--icon" disabled={index === count - 1}
              onClick={() => onMove(1)} aria-label={`Move ignore rule ${index + 1} down`} title="Apply later">
              <ChevronDownIcon size={13} />
            </button>
          </>}
          <button type="button" className="btn btn--small btn--ghost btn--icon" onClick={onRemove}
            aria-label={`Remove ignore rule ${index + 1}`} title="Remove rule">
            <CloseIcon size={13} />
          </button>
        </div>
      </div>
      <input ref={input} className="ignore-rule__pattern" spellCheck={false} autoComplete="off"
        aria-label={`Ignore rule ${index + 1} pattern`}
        aria-invalid={error && pattern ? 'true' : undefined}
        aria-describedby={error && pattern ? `ignore-rule-error-${index}` : undefined}
        value={pattern}
        placeholder={kind === 'regex' ? String.raw`e.g. build-\d+` : 'Text to ignore'}
        onChange={(event) => update(kind, event.target.value)} />
      {error && pattern && <span id={`ignore-rule-error-${index}`} className="ignore-rule__error">
        {error}{rule.enabled && ' Until this is fixed, the last working version stays on.'}
      </span>}
    </li>
  );
}

/** Everything that decides which differences count. */
export function FilterPanel({ options, onChange }: FilterProps) {
  const rules = options.ignoreRules;
  const addButton = useRef<HTMLButtonElement>(null);
  const justAdded = useRef(false);
  const setRules = (ignoreRules: IgnoreRule[]) => onChange({ ...options, ignoreRules });
  const full = rules.length >= MAX_IGNORE_RULES;

  return (
    <>
      <section className="option-section" aria-labelledby="filter-builtin-title">
        <div className="option-section__head">
          <h2 id="filter-builtin-title">Ignore differences in</h2>
          <button type="button" className="btn btn--small btn--ghost"
            disabled={listActiveFilters(options).length === 0}
            onClick={() => onChange(disableFilters(options))}>Turn all off</button>
        </div>
        {FILTERS.map(({ key, name, label, hint }) => (
          <Switch key={key} name={name} label={label} hint={hint} checked={options[key] === true}
            onChange={(checked) => onChange({ ...options, [key]: checked })} />
        ))}
      </section>

      <section className="option-section" aria-labelledby="filter-rules-title">
        <div className="option-section__head">
          <h2 id="filter-rules-title">Your own rules</h2>
          <button ref={addButton} type="button" className="btn btn--small" disabled={full}
            onClick={() => {
              justAdded.current = true;
              setRules([...rules, { kind: 'literal', pattern: '', enabled: false }]);
            }}>+ Add rule</button>
        </div>
        <p className="option-hint">Ignore matching text, such as timestamps or IDs. Your files are not changed.</p>
        {rules.length > 0 && (
          <ul className="ignore-rules__list">
            {rules.map((rule, index) => (
              <IgnoreRuleEditor key={index} rule={rule} index={index} count={rules.length}
                focusOnMount={justAdded.current && index === rules.length - 1}
                onChange={(next) => {
                  justAdded.current = false;
                  setRules(rules.map((current, i) => i === index ? next : current));
                }}
                onMove={(direction) => {
                  const next = [...rules];
                  [next[index], next[index + direction]] = [next[index + direction], next[index]];
                  setRules(next);
                }}
                onRemove={() => {
                  justAdded.current = false;
                  setRules(rules.filter((_, i) => i !== index));
                  addButton.current?.focus();
                }} />
            ))}
          </ul>
        )}
        <div className="rule-presets" role="group" aria-label="Add a common rule">
          <span aria-hidden="true">Quick add</span>
          {COMMON_IGNORE_RULES.map(({ label, pattern }) => (
            <button key={label} type="button" className="btn btn--small"
              disabled={full || rules.some(rule => rule.kind === 'regex' && rule.pattern === pattern)}
              onClick={() => {
                justAdded.current = false;
                setRules([...rules, { kind: 'regex', pattern, enabled: true }]);
              }}>{label}</button>
          ))}
        </div>
      </section>
    </>
  );
}

/** Filters hide real differences, so an active one is always visible above the diff. */
export function ActiveFilterBar({ options, onChange, rows, onEmptied }: FilterProps & {
  rows: DiffRow[] | null;
  onEmptied: () => void;
}) {
  const active = listActiveFilters(options);
  if (active.length === 0) return null;
  const hidden = rows ? countFilteredLines(rows) : 0;
  const apply = (next: DiffOptions) => {
    onChange(next);
    // The pressed control disappears; keep keyboard focus nearby.
    onEmptied();
  };
  return (
    <div className="active-text-filters" role="group" aria-label="Active comparison filters">
      <span>Ignoring</span>
      {active.map(({ id, label, without }) => (
        <button key={id} type="button" className="filter-chip" title={`Stop ignoring: ${label}`}
          onClick={() => apply(without)}>
          <span className="sr-only">Stop ignoring </span>{label}<CloseIcon size={11} />
        </button>
      ))}
      {active.length > 1 && (
        <button type="button" className="btn btn--small btn--ghost" onClick={() => apply(disableFilters(options))}>
          Turn all off
        </button>
      )}
      {hidden > 0 && (
        <span className="active-text-filters__count" role="status">
          {hidden.toLocaleString()} {hidden === 1 ? 'line differs' : 'lines differ'} only in ignored text
        </span>
      )}
    </div>
  );
}
