import { Diff, diffChars, diffWordsWithSpace, type Change } from 'diff';
import type {
  DiffOptions,
  DiffResult,
  DiffRow,
  DiffStats,
  Granularity,
  Span,
  TextTransform,
} from './types';
import {
  compileIgnoreRules,
  maskIgnoredText,
  maskIgnoredUnits,
  type CompiledIgnoreRule,
} from './ignoreRules';

const MAX_CHAR_DIFF_LENGTH = 4000;
const MAX_WORD_DIFF_LENGTH = 20000;
const NO_NEWLINE_MARKER = '\\ No newline at end of file';

export interface PatchEofOptions {
  oldNoNewlineAtEof?: boolean;
  newNoNewlineAtEof?: boolean;
}

export function hasNoNewlineAtEof(text: string): boolean {
  return text.length > 0 && !/[\r\n]$/.test(text);
}

export function splitLines(value: string): string[] {
  const parts = value.split(/\r\n|\r|\n/);
  if (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop();
  }
  return parts;
}

export function countLines(value: string): number {
  if (value === '') return 0;
  let n = 1;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 10 || c === 13) {
      if (c === 13 && value.charCodeAt(i + 1) === 10) i++;
      n++;
    }
  }
  return value.endsWith('\n') || value.endsWith('\r') ? n - 1 : n;
}

type PunctuationOptions = Pick<DiffOptions, 'ignoreQuoteStyle' | 'ignoreDashStyle'>;

function comparisonPunctuation(value: string, options: PunctuationOptions): string {
  // Each mapping is one UTF-16 code unit, keeping display offsets on original
  // characters. Single and double quotes remain distinct; minus is not a dash.
  if (options.ignoreQuoteStyle) {
    value = value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  }
  if (options.ignoreDashStyle) {
    value = value.replace(/[‐‑‒–—―⁃]/g, '-');
  }
  return value;
}

interface LineDiffOptions {
  stripTrailingCr?: boolean;
  newlineIsToken?: boolean;
  ignoreWhitespace?: boolean;
  ignoreNewlineAtEof?: boolean;
  timeout?: number;
}

class DisplayLineDiff extends Diff<string, string> {
  private readonly comparisonOptions: Pick<DiffOptions, 'ignoreCase'> & PunctuationOptions;
  private readonly ignoreRules: CompiledIgnoreRule[];

  constructor(
    comparisonOptions: Pick<DiffOptions, 'ignoreCase'> & PunctuationOptions,
    ignoreRules: CompiledIgnoreRule[],
  ) {
    super();
    this.comparisonOptions = comparisonOptions;
    this.ignoreRules = ignoreRules;
  }

  tokenize(value: string, options: LineDiffOptions): string[] {
    let normalized = value;
    if (options.stripTrailingCr) {
      normalized = normalized.replace(/\r\n?/g, '\n');
    }
    const ret: string[] = [];
    const linesAndNewlines = normalized.split(/(\r\n|\n|\r)/);
    if (!linesAndNewlines[linesAndNewlines.length - 1]) {
      linesAndNewlines.pop();
    }
    for (let i = 0; i < linesAndNewlines.length; i++) {
      const line = linesAndNewlines[i];
      if (i % 2 && !options.newlineIsToken) {
        ret[ret.length - 1] += line;
      } else {
        ret.push(line);
      }
    }
    return ret;
  }

  equals(left: string, right: string, options: LineDiffOptions): boolean {
    if (this.ignoreRules.length > 0) {
      left = maskIgnoredText(left, this.ignoreRules);
      right = maskIgnoredText(right, this.ignoreRules);
    }
    if (options.ignoreWhitespace) {
      if (!options.newlineIsToken || !left.includes('\n')) {
        left = left.trim();
      }
      if (!options.newlineIsToken || !right.includes('\n')) {
        right = right.trim();
      }
    } else if (options.ignoreNewlineAtEof && !options.newlineIsToken) {
      if (left.endsWith('\n')) left = left.slice(0, -1);
      if (right.endsWith('\n')) right = right.slice(0, -1);
    }
    left = comparisonPunctuation(left, this.comparisonOptions);
    right = comparisonPunctuation(right, this.comparisonOptions);
    if (this.comparisonOptions.ignoreCase) {
      left = left.toLowerCase();
      right = right.toLowerCase();
    }
    return left === right;
  }
}

export function chooseSmartGranularity(
  oldLine: string,
  newLine: string,
): Exclude<Granularity, 'smart'> {
  const combined = `${oldLine} ${newLine}`.trim();
  const words = combined.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
  const hasWhitespace = /\s/.test(combined);
  const prosePunctuation = /[.!?][\s"'’”)]|[,;:]\s/.test(combined);

  if (
    combined.length >= 36 &&
    words.length >= 6 &&
    hasWhitespace &&
    (prosePunctuation || words.length >= 10)
  ) {
    return 'words';
  }
  return 'chars';
}

function pushSpan(
  spans: Span[],
  text: string,
  flag?: 'added' | 'removed',
): void {
  if (!text) return;
  const last = spans[spans.length - 1];
  if (
    last &&
    Boolean(last.added) === (flag === 'added') &&
    Boolean(last.removed) === (flag === 'removed')
  ) {
    last.text += text;
    return;
  }
  spans.push({
    text,
    ...(flag === 'added' ? { added: true } : {}),
    ...(flag === 'removed' ? { removed: true } : {}),
  });
}

function pushUnitRange(
  spans: Span[],
  units: { raw: string; ignoredBefore: string }[],
  start: number,
  count: number,
  flag?: 'added' | 'removed',
): void {
  for (const unit of units.slice(start, start + count)) {
    pushSpan(spans, unit.ignoredBefore);
    pushSpan(spans, unit.raw, flag);
  }
}

function maskedIntraLineSpans(
  oldLine: string,
  newLine: string,
  options: DiffOptions,
  rules: CompiledIgnoreRule[],
  granularity: Exclude<Granularity, 'smart'>,
): { oldSpans: Span[]; newSpans: Span[] } {
  const oldMasked = maskIgnoredUnits(oldLine, rules);
  const newMasked = maskIgnoredUnits(newLine, rules);
  const oldComparison = comparisonPunctuation(oldMasked.text, options);
  const newComparison = comparisonPunctuation(newMasked.text, options);
  const parts =
    granularity === 'chars'
      ? diffChars(oldComparison, newComparison, {
          ignoreCase: options.ignoreCase,
        })
      : diffWordsWithSpace(oldComparison, newComparison, {
          ignoreCase: options.ignoreCase,
        });

  const oldSpans: Span[] = [];
  const newSpans: Span[] = [];
  let oldIndex = 0;
  let newIndex = 0;

  for (const part of parts) {
    const count = part.value.length;
    if (part.added) {
      pushUnitRange(newSpans, newMasked.units, newIndex, count, 'added');
      newIndex += count;
    } else if (part.removed) {
      pushUnitRange(oldSpans, oldMasked.units, oldIndex, count, 'removed');
      oldIndex += count;
    } else {
      pushUnitRange(oldSpans, oldMasked.units, oldIndex, count);
      pushUnitRange(newSpans, newMasked.units, newIndex, count);
      oldIndex += count;
      newIndex += count;
    }
  }

  pushSpan(oldSpans, oldMasked.trailingIgnored);
  pushSpan(newSpans, newMasked.trailingIgnored);

  return { oldSpans, newSpans };
}

function intraLineSpans(
  oldLine: string,
  newLine: string,
  options: DiffOptions,
  rules: CompiledIgnoreRule[],
): { oldSpans: Span[]; newSpans: Span[] } {
  const granularity =
    options.granularity === 'smart'
      ? chooseSmartGranularity(oldLine, newLine)
      : options.granularity;
  const total = oldLine.length + newLine.length;
  const limit =
    granularity === 'chars' ? MAX_CHAR_DIFF_LENGTH : MAX_WORD_DIFF_LENGTH;
  if (total > limit) {
    return {
      oldSpans: [{ text: oldLine, removed: true }],
      newSpans: [{ text: newLine, added: true }],
    };
  }

  if (rules.length > 0 || options.ignoreQuoteStyle || options.ignoreDashStyle) {
    return maskedIntraLineSpans(
      oldLine,
      newLine,
      options,
      rules,
      granularity,
    );
  }

  const parts =
    granularity === 'chars'
      ? diffChars(oldLine, newLine, { ignoreCase: options.ignoreCase })
      : diffWordsWithSpace(oldLine, newLine, {
          ignoreCase: options.ignoreCase,
        });

  const oldSpans: Span[] = [];
  const newSpans: Span[] = [];
  for (const part of parts) {
    if (part.added) {
      newSpans.push({ text: part.value, added: true });
    } else if (part.removed) {
      oldSpans.push({ text: part.value, removed: true });
    } else {
      oldSpans.push({ text: part.value });
      newSpans.push({ text: part.value });
    }
  }
  return { oldSpans, newSpans };
}

function buildRows(
  parts: Change[],
  options: DiffOptions,
  rules: CompiledIgnoreRule[],
  oldText: string,
  newText: string,
): DiffRow[] {
  const rows: DiffRow[] = [];
  const originalOldLines = splitLines(oldText);
  const originalNewLines = splitLines(newText);
  let oldIndex = 0;
  let newIndex = 0;
  let oldNum = 0;
  let newNum = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];

    if (part.removed) {
      const removedCount = splitLines(part.value).length;
      let addedCount = 0;
      if (i + 1 < parts.length && parts[i + 1].added) {
        addedCount = splitLines(parts[i + 1].value).length;
        i++;
      }
      const count = Math.max(removedCount, addedCount);
      for (let k = 0; k < count; k++) {
        const oldLine =
          k < removedCount ? (originalOldLines[oldIndex++] ?? '') : null;
        const newLine =
          k < addedCount ? (originalNewLines[newIndex++] ?? '') : null;
        if (oldLine !== null && newLine !== null) {
          const { oldSpans, newSpans } = intraLineSpans(
            oldLine,
            newLine,
            options,
            rules,
          );
          rows.push({
            kind: 'modified',
            oldLine,
            newLine,
            oldNum: ++oldNum,
            newNum: ++newNum,
            oldSpans,
            newSpans,
          });
        } else if (oldLine !== null) {
          rows.push({
            kind: 'deleted',
            oldLine,
            newLine: null,
            oldNum: ++oldNum,
            newNum: null,
          });
        } else if (newLine !== null) {
          rows.push({
            kind: 'added',
            oldLine: null,
            newLine,
            oldNum: null,
            newNum: ++newNum,
          });
        }
      }
      continue;
    }

    const count = splitLines(part.value).length;
    if (part.added) {
      for (let k = 0; k < count; k++) {
        rows.push({
          kind: 'added',
          oldLine: null,
          newLine: originalNewLines[newIndex++] ?? '',
          oldNum: null,
          newNum: ++newNum,
        });
      }
    } else {
      for (let k = 0; k < count; k++) {
        rows.push({
          kind: 'equal',
          oldLine: originalOldLines[oldIndex++] ?? '',
          newLine: originalNewLines[newIndex++] ?? '',
          oldNum: ++oldNum,
          newNum: ++newNum,
        });
      }
    }
  }

  return rows;
}

export function countWords(value: string): number {
  if (!value.trim()) return 0;
  const matches = value.match(/\S+/g);
  return matches ? matches.length : 0;
}

export function formatJson(value: string): { success: boolean; result: string; error?: string } {
  try {
    const parsed = JSON.parse(value);
    return { success: true, result: JSON.stringify(parsed, null, 2) };
  } catch (err) {
    return {
      success: false,
      result: value,
      error: err instanceof Error ? err.message : 'Invalid JSON format',
    };
  }
}

export function applyTextTransform(
  text: string,
  transform: TextTransform,
): { success: boolean; result: string; error?: string } {
  switch (transform) {
    case 'format-json':
      return formatJson(text);
    case 'sort-lines': {
      const lines = splitLines(text);
      lines.sort((a, b) => a.localeCompare(b));
      return { success: true, result: lines.join('\n') + (text.endsWith('\n') ? '\n' : '') };
    }
    case 'sort-lines-desc': {
      const lines = splitLines(text);
      lines.sort((a, b) => b.localeCompare(a));
      return { success: true, result: lines.join('\n') + (text.endsWith('\n') ? '\n' : '') };
    }
    case 'trim-whitespace': {
      const lines = splitLines(text).map((l) => l.trim());
      return { success: true, result: lines.join('\n') + (text.endsWith('\n') ? '\n' : '') };
    }
    case 'remove-blank-lines': {
      const lines = splitLines(text).filter((l) => l.trim().length > 0);
      return { success: true, result: lines.join('\n') + (lines.length > 0 && text.endsWith('\n') ? '\n' : '') };
    }
    case 'line-breaks-to-spaces':
      return { success: true, result: text.replace(/\r\n|\r|\n/g, ' ') };
    case 'lowercase':
      return { success: true, result: text.toLowerCase() };
    case 'uppercase':
      return { success: true, result: text.toUpperCase() };
    default:
      return { success: true, result: text };
  }
}

export function applyContext(
  rows: DiffRow[],
  context: number | 'all',
  expandedIndices?: Set<number> | null,
  revealedIndex?: number,
): DiffRow[] {
  if (context === 'all') return rows;

  const changedIndices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== 'equal') changedIndices.push(i);
  }
  if (changedIndices.length === 0 && (!expandedIndices || expandedIndices.size === 0)) return rows;

  const keep = new Set<number>();
  let coveredThrough = -1;
  for (const idx of changedIndices) {
    // Context windows are ordered. Visit overlapping rows only once.
    const from = Math.max(coveredThrough + 1, idx - context);
    const to = Math.min(rows.length - 1, idx + context);
    for (let k = from; k <= to; k++) keep.add(k);
    coveredThrough = to;
  }

  if (expandedIndices) {
    for (const idx of expandedIndices) {
      if (idx >= 0 && idx < rows.length) keep.add(idx);
    }
  }
  if (revealedIndex != null && revealedIndex >= 0 && revealedIndex < rows.length) {
    keep.add(revealedIndex);
  }

  const out: DiffRow[] = [];
  let lastKept = -2;
  for (let k = 0; k < rows.length; k++) {
    if (keep.has(k)) {
      if (lastKept === -2 && k > 0) {
        out.push({
          kind: 'gap', oldLine: null, newLine: null,
          oldNum: null, newNum: null, skipped: k,
          gapStartRow: 0, gapEndRow: k - 1,
        });
      }
      if (lastKept === -2 || lastKept === k - 1) {
        out.push(rows[k]);
      } else {
        const skipped = k - lastKept - 1;
        const gapStartRow = lastKept === -2 ? 0 : lastKept + 1;
        const gapEndRow = k - 1;
        out.push({
          kind: 'gap',
          oldLine: null,
          newLine: null,
          oldNum: null,
          newNum: null,
          skipped,
          gapStartRow,
          gapEndRow,
        });
        out.push(rows[k]);
      }
      lastKept = k;
    }
  }
  if (lastKept >= 0 && lastKept < rows.length - 1) {
    out.push({
      kind: 'gap', oldLine: null, newLine: null,
      oldNum: null, newNum: null,
      skipped: rows.length - lastKept - 1,
      gapStartRow: lastKept + 1, gapEndRow: rows.length - 1,
    });
  }
  return out;
}

export function computeDiff(
  oldText: string,
  newText: string,
  options: DiffOptions,
): DiffResult {
  const start = performance.now();

  const rules = compileIgnoreRules(options.ignoreRules ?? []);
  const diff = new DisplayLineDiff(options, rules);
  const parts = diff.diff(oldText, newText, {
    ignoreWhitespace: options.ignoreWhitespace,
    stripTrailingCr: options.ignoreLineEndings,
    timeout: 6000,
  });

  const timeMs = performance.now() - start;

  if (!parts) {
    return { rows: [], stats: null, aborted: true, timeMs };
  }

  const rows = buildRows(parts, options, rules, oldText, newText);

  let added = 0;
  let removed = 0;
  let changed = 0;
  let unchanged = 0;
  let oldLines = 0;
  let newLines = 0;
  for (const row of rows) {
    switch (row.kind) {
      case 'added':
        added++;
        break;
      case 'deleted':
        removed++;
        break;
      case 'modified':
        changed++;
        break;
      case 'equal':
        unchanged++;
        break;
    }
    if (row.oldNum !== null) oldLines = row.oldNum;
    if (row.newNum !== null) newLines = row.newNum;
  }

  const stats: DiffStats = {
    added,
    removed,
    changed,
    unchanged,
    oldLines,
    newLines,
  };

  return { rows, stats, aborted: false, timeMs };
}

/**
 * Builds a unified-format patch from supplied rows. The worker supplies raw
 * rows when display-only ignore filters are enabled.
 */
export function buildUnifiedPatch(
  rows: DiffRow[],
  context: number | 'all',
  oldName = 'original.txt',
  newName = 'changed.txt',
  eof: PatchEofOptions = {},
): string {
  const trimmed = applyContext(rows, context);
  const maxContext = context === 'all' ? Infinity : context;

  let maxOldNum = 0;
  let maxNewNum = 0;
  for (const row of rows) {
    if (row.oldNum !== null && row.oldNum > maxOldNum) maxOldNum = row.oldNum;
    if (row.newNum !== null && row.newNum > maxNewNum) maxNewNum = row.newNum;
  }
  const isLastOldLine = (n: number | null) =>
    eof.oldNoNewlineAtEof === true && n !== null && n === maxOldNum;
  const isLastNewLine = (n: number | null) =>
    eof.newNoNewlineAtEof === true && n !== null && n === maxNewNum;

  const patchName = (name: string) => name.replace(/[\r\n\t]/g, ' ');
  const lines: string[] = [`--- ${patchName(oldName)}`, `+++ ${patchName(newName)}`];
  let prevOld = 0;
  let prevNew = 0;
  let equalBuffer: DiffRow[] = [];
  let hunk: {
    lines: string[];
    oldStart: number;
    newStart: number;
    oldLen: number;
    newLen: number;
  } | null = null;

  const flushHunk = () => {
    if (hunk === null) return;
    const oldStart = hunk.oldLen === 0 ? Math.max(0, prevOld) : hunk.oldStart;
    const newStart = hunk.newLen === 0 ? Math.max(0, prevNew) : hunk.newStart;
    lines.push(`@@ -${oldStart},${hunk.oldLen} +${newStart},${hunk.newLen} @@`);
    // An all-context hunk can exceed the engine's call argument limit.
    for (const line of hunk.lines) lines.push(line);
    hunk = null;
  };

  for (const row of trimmed) {
    if (row.kind === 'gap') {
      flushHunk();
      prevOld += row.skipped ?? 0;
      prevNew += row.skipped ?? 0;
      equalBuffer = [];
      continue;
    }

    if (row.kind === 'equal') {
      prevOld = row.oldNum ?? prevOld;
      prevNew = row.newNum ?? prevNew;
      if (hunk !== null) {
        hunk.lines.push(` ${row.oldLine ?? ''}`);
        hunk.oldLen++;
        hunk.newLen++;
        if (isLastOldLine(row.oldNum) || isLastNewLine(row.newNum)) {
          hunk.lines.push(NO_NEWLINE_MARKER);
        }
      } else {
        equalBuffer.push(row);
        if (equalBuffer.length > maxContext) equalBuffer.shift();
      }
      continue;
    }

    if (hunk === null) {
      hunk = {
        lines: equalBuffer.map((r) => ` ${r.oldLine ?? ''}`),
        oldStart: equalBuffer[0]?.oldNum ?? prevOld + 1,
        newStart: equalBuffer[0]?.newNum ?? prevNew + 1,
        oldLen: equalBuffer.length,
        newLen: equalBuffer.length,
      };
    }

    if (row.oldLine !== null) {
      hunk.lines.push(`-${row.oldLine}`);
      hunk.oldLen++;
      if (isLastOldLine(row.oldNum)) {
        hunk.lines.push(NO_NEWLINE_MARKER);
      }
    }
    if (row.newLine !== null) {
      hunk.lines.push(`+${row.newLine}`);
      hunk.newLen++;
      if (isLastNewLine(row.newNum)) {
        hunk.lines.push(NO_NEWLINE_MARKER);
      }
    }
  }
  flushHunk();

  return lines.join('\n') + '\n';
}

export function buildMarkdownDiff(
  rows: DiffRow[],
  context: number | 'all',
  oldName = 'original.txt',
  newName = 'changed.txt',
  eof: PatchEofOptions = {},
): string {
  return formatMarkdownPatch(buildUnifiedPatch(rows, context, oldName, newName, eof));
}

export function formatMarkdownPatch(patch: string): string {
  let backticks = 3;
  let tildes = 3;
  for (const match of patch.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/gm)) {
    if (match[1][0] === '`') backticks = Math.max(backticks, match[1].length + 1);
    else tildes = Math.max(tildes, match[1].length + 1);
  }
  const fence = backticks <= tildes ? '`'.repeat(backticks) : '~'.repeat(tildes);
  return `${fence}diff\n${patch}${patch.endsWith('\n') ? '' : '\n'}${fence}\n`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function buildHtmlDiffReport({
  rows,
  stats,
  oldName = 'original.txt',
  newName = 'changed.txt',
  options,
}: {
  rows: DiffRow[];
  stats: DiffStats | null;
  oldName?: string;
  newName?: string;
  options?: DiffOptions;
}): string {
  const activeRules = options?.ignoreRules.filter((rule) => rule.enabled) ?? [];
  const comparisonOptions = [
    options?.ignoreCase ? 'ignore case' : null,
    options?.ignoreWhitespace ? 'ignore whitespace changes' : null,
    options?.ignoreLineEndings ? 'ignore line-ending style' : null,
    options?.ignoreQuoteStyle ? 'ignore quote style' : null,
    options?.ignoreDashStyle ? 'ignore dash style' : null,
    activeRules.length > 0
      ? `${activeRules.length} custom ignore ${activeRules.length === 1 ? 'rule' : 'rules'}`
      : null,
    options ? `${options.granularity} intra-line precision` : null,
  ].filter((value): value is string => Boolean(value));
  const rowsHtml = rows
    .map((row) => {
      if (row.kind === 'gap') {
        return `<tr class="gap"><td colspan="4">… ${row.skipped ?? ''} lines hidden …</td></tr>`;
      }
      const oldNum = row.oldNum ?? '';
      const newNum = row.newNum ?? '';
      const oldContent = row.oldSpans
        ? row.oldSpans
            .map((s) => `<span class="${s.removed ? 'del-hl' : ''}">${escapeHtml(s.text)}</span>`)
            .join('')
        : escapeHtml(row.oldLine ?? '');
      const newContent = row.newSpans
        ? row.newSpans
            .map((s) => `<span class="${s.added ? 'add-hl' : ''}">${escapeHtml(s.text)}</span>`)
            .join('')
        : escapeHtml(row.newLine ?? '');

      return `<tr class="row-${row.kind}">
        <td class="ln">${oldNum}</td>
        <td class="code code-old">${oldContent}</td>
        <td class="ln">${newNum}</td>
        <td class="code code-new">${newContent}</td>
      </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Diff Report: ${escapeHtml(oldName)} vs ${escapeHtml(newName)}</title>
<style>
  :root {
    --bg: #ffffff;
    --text: #1b2433;
    --border: #e1e6ee;
    --ln-bg: #f8fafc;
    --ln-color: #667085;
    --add-bg: #e7f8ee;
    --add-hl: #c7f2d8;
    --del-bg: #fdecec;
    --del-hl: #f8cbcb;
    --mod-bg: #fdf6d9;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0d1117;
      --text: #e6edf3;
      --border: #2d3542;
      --ln-bg: #161b22;
      --ln-color: #8b98a9;
      --add-bg: #12291c;
      --add-hl: #1d4430;
      --del-bg: #2a1719;
      --del-hl: #4a2528;
      --mod-bg: #2b2410;
    }
  }
  body {
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    background: var(--bg);
    color: var(--text);
    margin: 0;
    padding: 24px;
  }
  .header {
    border-bottom: 1px solid var(--border);
    padding-bottom: 16px;
    margin-bottom: 20px;
  }
  .title { margin: 0 0 8px; font-size: 20px; }
  .stats { display: flex; gap: 12px; font-size: 14px; margin-top: 8px; }
  .meta { margin-top: 8px; color: var(--ln-color); font-size: 12px; }
  .pill { padding: 3px 8px; border-radius: 999px; font-weight: 600; }
  .pill-add { background: var(--add-bg); color: #1d7a45; }
  .pill-del { background: var(--del-bg); color: #c0392b; }
  .pill-mod { background: var(--mod-bg); color: #8a6d1a; }
  .diff-table {
    width: 100%;
    border-collapse: collapse;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 13px;
    line-height: 1.5;
  }
  .diff-table th {
    background: var(--ln-bg);
    border: 1px solid var(--border);
    padding: 8px 12px;
    text-align: left;
  }
  .diff-table td {
    padding: 2px 10px;
    vertical-align: top;
    white-space: pre-wrap;
    word-break: break-word;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
  }
  .ln {
    width: 50px;
    text-align: right;
    background: var(--ln-bg);
    color: var(--ln-color);
    user-select: none;
    border-right: 1px solid var(--border);
  }
  .row-added { background: var(--add-bg); }
  .row-deleted { background: var(--del-bg); }
  .row-modified { background: var(--mod-bg); }
  .gap td {
    background: var(--ln-bg);
    text-align: center;
    color: var(--ln-color);
    padding: 6px;
    font-style: italic;
  }
  .add-hl { background: var(--add-hl); font-weight: bold; border-radius: 2px; }
  .del-hl { background: var(--del-hl); text-decoration: line-through; border-radius: 2px; }
  @media print {
    body { padding: 0; }
  }
</style>
</head>
<body>
  <div class="header">
    <h1 class="title">Diff: ${escapeHtml(oldName)} ➔ ${escapeHtml(newName)}</h1>
    <div class="stats">
      ${stats ? `
        <span class="pill pill-add">+${stats.added} added</span>
        <span class="pill pill-del">-${stats.removed} removed</span>
        <span class="pill pill-mod">~${stats.changed} changed</span>
        <span>${stats.unchanged} unchanged</span>
      ` : ''}
    </div>
    ${comparisonOptions.length > 0
      ? `<div class="meta">Comparison options: ${escapeHtml(comparisonOptions.join(', '))}. Patch/Markdown exports, when available, use the raw source difference.</div>`
      : ''}
  </div>
  <table class="diff-table">
    <thead>
      <tr>
        <th colspan="2">${escapeHtml(oldName)}</th>
        <th colspan="2">${escapeHtml(newName)}</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`;
}
