import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APPEARANCE_ROLES, DEFAULT_DIFF_APPEARANCE, diffAppearanceStyle,
  normalizeDiffAppearance, contrastRatio, validateAppearanceColors,
} from '../src/lib/diffAppearance.ts';

assert.equal(APPEARANCE_ROLES.length, 7);
assert.equal(contrastRatio('#000000', '#ffffff'), 21);
assert.ok(validateAppearanceColors({foreground: '#ffffff', background: '#eeeeee'}));
assert.ok(validateAppearanceColors({foreground: 'red', background: '#000000'}));
assert.ok(validateAppearanceColors({foreground: '#fff;', background: '#000000'}));
assert.equal(validateAppearanceColors({foreground: '#FFFFFF', background: '#000'}), null);
assert.deepEqual(normalizeDiffAppearance({version: 2, light: {added: {bold: true}}}), DEFAULT_DIFF_APPEARANCE);
const preferences = normalizeDiffAppearance({
  version: 1,
  light: {
    added: { colors: { foreground: '#123', background: '#FFF' }, bold: true, italic: 'yes',
      underline: 'single', strike: 'double', unrelated: 'source text' },
    'inline-removed': { colors: { foreground: '#111', background: '#222' }, underline: 'single' },
    'moved-from': { colors: { foreground: 'red}body{display:none', background: '#000' }, strike: 'invalid' },
    alien: { colors: { foreground: '#111', background: '#fff' } },
  },
  dark: { added: { colors: { foreground: '#eee', background: '#222' }, italic: true } },
});
assert.deepEqual(preferences, {
  version: 1,
  light: {
    added: { colors: { foreground: '#112233', background: '#ffffff' },
      bold: true, underline: 'single', strike: 'double' },
    'inline-removed': { underline: 'single' },
  },
  dark: { added: { colors: { foreground: '#eeeeee', background: '#222222' }, italic: true } },
});
assert.deepEqual(diffAppearanceStyle(DEFAULT_DIFF_APPEARANCE, 'light'), {});
const style = diffAppearanceStyle(preferences, 'dark');
assert.equal(style['--dla-added-fg'], '#eeeeee');
assert.equal(style['--dla-added-italic'], 'italic');
assert.equal(style['--dla-print-added-fg'], '#112233');
assert.equal(style['--dla-print-added-decoration'], 'underline line-through');
assert.equal(style['--dla-print-added-decoration-style'], 'double');
assert.equal(style['--dla-print-inline-removed-decoration'], 'underline line-through');
assert.ok(!JSON.stringify(style).includes('source text'));
const markup = readFileSync(new URL('../src/components/PrintReport.tsx', import.meta.url), 'utf8');
assert.match(markup, /print-report__row--modified-part/);
const css = readFileSync(new URL('../src/components/diffAppearance.css', import.meta.url), 'utf8');
assert.match(css, /@media print/);
assert.match(css, /--dla-print-added-fg/);
assert.match(css, /print-report__row--modified-part/);
assert.match(css, /diff-row--modified-part/);
