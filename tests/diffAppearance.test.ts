import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APPEARANCE_ROLES, DEFAULT_DIFF_APPEARANCE, diffAppearanceStyle,
  normalizeDiffAppearance, contrastRatio, validateAppearanceColors, readAppearanceDefaultColors,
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

// The same deterministic tokens must drive the display, initial custom
// color values, and the explicitly light print results (even in dark mode).
const proofDesk = readFileSync(new URL('../src/proofDeskShell.css', import.meta.url), 'utf8');
const lightProofDesk = proofDesk.split(':root[data-theme=')[0];
const darkProofDesk = proofDesk.split(':root[data-theme=')[1];
assert.match(lightProofDesk, /--add-bg:\s*var\(--proof-light-add-bg\);/);
assert.match(darkProofDesk, /--add-bg:\s*var\(--proof-dark-add-bg\);/);
assert.match(css, /--dl-kind-default-bg:\s*var\(--proof-light-add-bg\);/);
assert.match(css, /var\(--dla-print-inline-removed-fg, var\(--proof-light-del-text\)\)/);
assert.match(css, /background-image:\s*var\(--dl-row-gradient, var\(--proof-move-wash\)\)/);

const primaryTokens = new Map([...proofDesk.matchAll(/(--proof-(?:light|dark)-[a-z-]+):\s*(#[0-9a-f]{6});/g)]
  .map((match) => [match[1], match[2]]));
const token = (name: string) => primaryTokens.get(name) ?? '';
const defaults = {
  light: {
    added: ['#16181d', '#ebf8f0'],
    removed: ['#16181d', '#fdefef'],
    changed: ['#16181d', '#fdf8ea'],
    'inline-added': ['#0d5530', '#bfe9ce'],
    'inline-removed': ['#8f1c26', '#f9cdcd'],
    'moved-from': ['#16181d', '#fdefef'],
    'moved-to': ['#16181d', '#ebf8f0'],
  },
  dark: {
    added: ['#eceef2', '#13261c'],
    removed: ['#eceef2', '#2c181b'],
    changed: ['#eceef2', '#242116'],
    'inline-added': ['#a6efc4', '#1f4f35'],
    'inline-removed': ['#ffc0c4', '#60282f'],
    'moved-from': ['#eceef2', '#2c181b'],
    'moved-to': ['#eceef2', '#13261c'],
  },
} as const;
for (const theme of ['light', 'dark'] as const) {
  for (const role of APPEARANCE_ROLES) {
    const [foreground, background] = defaults[theme][role];
    assert.deepEqual(readAppearanceDefaultColors(theme, role, (name) => `  ${token(name)}  `),
      { foreground, background }, `${theme} ${role} picker inherits the rendered colors`);
    assert.ok(contrastRatio(foreground, background) >= 4.5);
  }
}
assert.equal(readAppearanceDefaultColors('dark', 'added', () => ''), undefined);
assert.equal(readAppearanceDefaultColors('dark', 'added', () => '#ffffff'), undefined);
