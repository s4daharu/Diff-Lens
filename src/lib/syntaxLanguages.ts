export const SYNTAX_LANGUAGES = {
  abap: 'ABAP',
  bash: 'Bash',
  c: 'C',
  clojure: 'Clojure',
  cpp: 'C++',
  csharp: 'C#',
  css: 'CSS',
  dart: 'Dart',
  go: 'Go',
  html: 'HTML',
  java: 'Java',
  javascript: 'JavaScript',
  json: 'JSON',
  kotlin: 'Kotlin',
  markdown: 'Markdown',
  'objective-c': 'Objective-C',
  php: 'PHP',
  powershell: 'PowerShell',
  python: 'Python',
  ruby: 'Ruby',
  rust: 'Rust',
  sql: 'SQL',
  swift: 'Swift',
  toml: 'TOML',
  typescript: 'TypeScript',
  xml: 'XML',
  yaml: 'YAML',
  text: 'Plain text',
} as const;

export type LangId = keyof typeof SYNTAX_LANGUAGES;
export type SyntaxLanguage = 'auto' | LangId;

export function normalizeSyntaxLanguage(value: unknown): SyntaxLanguage {
  return typeof value === 'string' && Object.hasOwn(SYNTAX_LANGUAGES, value)
    ? value as LangId
    : 'auto';
}
