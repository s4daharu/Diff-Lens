import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeDiff } from '../src/lib/diffEngine';
import { countFilteredLines, disableFilters, listActiveFilters } from '../src/lib/filters';
import { COMMON_IGNORE_RULES, validateIgnoreRule } from '../src/lib/ignoreRules';
import { DEFAULT_OPTIONS, type DiffOptions } from '../src/lib/types';

const rule = { kind: 'literal', pattern: 'x', enabled: true } as const;

test('each active filter can be removed on its own, and turning all off keeps rules and view settings', () => {
  const options: DiffOptions = { ...DEFAULT_OPTIONS, ignoreCase: true, ignoreDashStyle: true, context: 3,
    granularity: 'smart', ignoreRules: [{ ...rule }, { ...rule, pattern: 'y', enabled: false }] };
  const active = listActiveFilters(options);
  assert.deepEqual(active.map(({ label }) => label), ['Case', 'Dash style', '1 custom rule']);
  for (const [index, { without }] of active.entries()) {
    assert.deepEqual(listActiveFilters(without).map(({ id }) => id),
      active.filter((_, i) => i !== index).map(({ id }) => id));
  }
  const off = disableFilters(options);
  assert.deepEqual(listActiveFilters(off), []);
  assert.deepEqual(off.ignoreRules.map(({ pattern }) => pattern), ['x', 'y']);
  assert.equal(off.context, 3);
  assert.equal(off.granularity, 'smart');
  assert.equal(options.ignoreCase, true, 'the original options are untouched');
});

test('the filtered count covers only lines whose real text differs', () => {
  const diff = (options: Partial<DiffOptions>) =>
    computeDiff('Same\n  Alpha\nBeta\nold', 'Same\nAlpha\nbeta\nnew', { ...DEFAULT_OPTIONS, ...options }).rows;
  assert.equal(countFilteredLines(diff({})), 0);
  assert.equal(countFilteredLines(diff({ ignoreCase: true })), 1);
  assert.equal(countFilteredLines(diff({ ignoreCase: true, ignoreWhitespace: true })), 2);
});

test('common rules are valid and hide exactly the volatile text they name', () => {
  const samples: Record<string, [string, string, string]> = {
    Dates: ['on 2026-12-08 ok', 'on 2026-12-15 ok', 'on 2026-12-15 no'],
    Times: ['at 09:15:02 ok', 'at 17:40 ok', 'at 17:40 no'],
    UUIDs: ['id 3f2504e0-4f89-41d3-9a0c-0305e82c3301.', 'id 9B2504E0-4F89-41D3-9A0C-0305E82C33FF.', 'id none.'],
    Numbers: ['row 7 of 10', 'row 12 of 9', 'line 12 of 9'],
  };
  assert.deepEqual(COMMON_IGNORE_RULES.map(({ label }) => label), Object.keys(samples));
  for (const { label, pattern } of COMMON_IGNORE_RULES) {
    const ignoreRules = [{ kind: 'regex' as const, pattern, enabled: true }];
    assert.equal(validateIgnoreRule(ignoreRules[0]), null, label);
    const [before, same, different] = samples[label];
    const kinds = (after: string) => computeDiff(before, after, { ...DEFAULT_OPTIONS, ignoreRules }).rows.map(r => r.kind);
    assert.deepEqual(kinds(same), ['equal'], label);
    assert.notDeepEqual(kinds(different), ['equal'], label);
  }
  const dates = [{ kind: 'regex' as const, pattern: COMMON_IGNORE_RULES[0].pattern, enabled: true }];
  assert.deepEqual(computeDiff('on 08.12.2026', 'on 15.12.2026', { ...DEFAULT_OPTIONS, ignoreRules: dates })
    .rows.map(r => r.kind), ['equal']);
});
