import { useId } from 'react';

export function Switch({ name, label, hint, checked, onChange }: {
  /** Full accessible name, for when the label leans on its heading. */
  name: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const hintId = useId();
  return (
    <label className="switch">
      <span className="switch__text">
        <span>{label}</span>
        {hint && <span id={hintId} className="option-hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="switch__input" aria-label={name}
        aria-describedby={hint ? hintId : undefined}
        checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

export function ChoiceGroup<T extends string>({ legend, hint, name, value, choices, onChange }: {
  legend: string;
  hint?: string;
  name: string;
  value: T;
  choices: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const hintId = useId();
  return (
    <fieldset className="choice-group" aria-describedby={hint ? hintId : undefined}>
      <legend>{legend}</legend>
      {hint && <span id={hintId} className="option-hint">{hint}</span>}
      <div className="choice-group__choices">
        {choices.map(choice => (
          <label key={choice.value}>
            <input type="radio" name={name} checked={choice.value === value}
              onChange={() => onChange(choice.value)} />
            <span>{choice.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
