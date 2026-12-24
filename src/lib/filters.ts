import type { DiffOptions, DiffRow } from './types';

interface ActiveFilter {
  id: string;
  label: string;
  /** The same options with this filter turned off. */
  without: DiffOptions;
}

const LABELS = {
  ignoreWhitespace: 'Whitespace',
  ignoreCase: 'Case',
  ignoreLineEndings: 'Line endings',
  ignoreQuoteStyle: 'Quote style',
  ignoreDashStyle: 'Dash style',
} as const;
const KEYS = Object.keys(LABELS) as (keyof typeof LABELS)[];

/** Turned off, not deleted: a rule may have taken a while to write. */
function disableRules(options: DiffOptions): DiffOptions {
  return { ...options, ignoreRules: options.ignoreRules.map(rule => ({ ...rule, enabled: false })) };
}

export function listActiveFilters(options: DiffOptions): ActiveFilter[] {
  const active: ActiveFilter[] = KEYS.filter(key => options[key]).map(key => ({
    id: key, label: LABELS[key], without: { ...options, [key]: false },
  }));
  const rules = options.ignoreRules.filter(rule => rule.enabled).length;
  if (rules > 0) {
    active.push({
      id: 'rules', label: `${rules} custom ${rules === 1 ? 'rule' : 'rules'}`, without: disableRules(options),
    });
  }
  return active;
}

export function disableFilters(options: DiffOptions): DiffOptions {
  const next = disableRules(options);
  for (const key of KEYS) next[key] = false;
  return next;
}

/** Lines shown as unchanged although their text differs. Line endings are not part of a row. */
export function countFilteredLines(rows: DiffRow[]): number {
  let count = 0;
  for (const row of rows) if (row.kind === 'equal' && row.oldLine !== row.newLine) count++;
  return count;
}
