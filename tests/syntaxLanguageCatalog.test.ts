import assert from 'node:assert/strict';
import { SYNTAX_LANGUAGES, normalizeSyntaxLanguage } from '../src/lib/syntaxLanguages.ts';

// The selector uses these same stable IDs. Saved sessions accept only catalog
// IDs, so accepting a new grammar must not turn unknown preferences into code.
for (const language of [
  'c', 'clojure', 'cpp', 'csharp', 'dart', 'go', 'java', 'kotlin', 'objective-c', 'php', 'powershell',
  'ruby', 'rust', 'swift', 'toml', 'xml', 'yaml',
]) {
  assert.equal(normalizeSyntaxLanguage(language), language, language);
  assert.ok(Object.hasOwn(SYNTAX_LANGUAGES, language));
}
assert.equal(normalizeSyntaxLanguage('abap'), 'abap');
assert.equal(normalizeSyntaxLanguage('text'), 'text');
assert.equal(normalizeSyntaxLanguage('not-a-language'), 'auto');
assert.equal(normalizeSyntaxLanguage('__proto__'), 'auto');
