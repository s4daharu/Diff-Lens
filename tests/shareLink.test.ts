import assert from 'node:assert/strict';
import test from 'node:test';
import { createComparisonSession } from '../src/lib/session';
import { DEFAULT_OPTIONS } from '../src/lib/types';
import {
  MAX_SHARE_URL_LENGTH, createShareLink, parseShareFragment,
} from '../src/lib/shareLink';

function sample() {
  return createComparisonSession({
    name: '試し ☀️',
    oldText: '字🙂\r\n<script>\r\n\r\n',
    newText: '',
    oldName: 'Original #1.txt',
    newName: 'New.txt',
    oldReady: true,
    newReady: true,
    options: {
      ...DEFAULT_OPTIONS, context: 0, ignoreCase: true,
      ignoreRules: [{ kind: 'literal', enabled: true, pattern: '字' }],
    },
    viewMode: 'inline', wrap: true, lineNumbers: false,
    syntaxEnabled: true, syntaxLanguage: 'text',
  });
}

const base = 'https://example.org/Diff-Lens/?from=tracking#main-content';

test('share URL preserves full comparison as text only in the current path fragment', () => {
  const original = sample();
  const link = createShareLink(base, original);
  const u = new URL(link);
  assert.equal(u.origin, 'https://example.org');
  assert.equal(u.pathname, '/Diff-Lens/');
  assert.equal(u.search, '');
  const restored = parseShareFragment(u.hash);
  assert.ok(restored);
  assert.deepEqual(restored.sources, original.sources);
  assert.deepEqual(restored.preferences, original.preferences);
  assert.equal(restored.name, original.name);
  assert.equal(createShareLink(base, { ...original, savedAt: '2020-01-01T00:00:00.000Z' }), link);
});

test('oversized sources and non-HTTP locations cannot create a share URL', () => {
  const input = sample();
  input.sources.original.text = '🦉'.repeat(MAX_SHARE_URL_LENGTH);
  assert.throws(() => createShareLink(base, input), /session file/i);
  assert.throws(() => createShareLink('file:///index.html', sample()), /address/i);
  assert.throws(() => createShareLink('https://user:pass@example.org/', sample()), /address/i);
});

test('malformed, huge, and unsupported link fragments do not return a comparison', () => {
  assert.equal(parseShareFragment('#main-content'), null);
  for (const hash of ['#diff=2.abc', '#diff=1.???', '#diff=1._w', '#diff=1.' + 'a'.repeat(MAX_SHARE_URL_LENGTH)]) {
    assert.throws(() => parseShareFragment(hash), /comparison link/i);
  }
});

test('hostile extra or malformed schema data cannot be normalized into a trusted share', () => {
  const hash = new URL(createShareLink(base, sample())).hash;
  const item = JSON.parse(Buffer.from(hash.slice('#diff=1.'.length), 'base64url').toString('utf8'));
  for (const patch of [
    { prefs: { __proto__: null }, proof: 'trap' },
    { sources: { ...item.sources, original: { ...item.sources.original, ready: false } } },
    { preferences: { ...item.preferences, viewMode: 'javascript:alert(1)' } },
    { preferences: { ...item.preferences, options: { ...item.preferences.options,
      ignoreRules: [{ kind: 'regex', pattern: '(a+)+$', enabled: true }] } } },
  ]) {
    const bad = Buffer.from(JSON.stringify({ ...item, ...patch })).toString('base64url');
    assert.throws(() => parseShareFragment('#diff=1.' + bad), /comparison link/i);
  }
});
