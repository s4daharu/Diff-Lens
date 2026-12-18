/// <reference lib="webworker" />
import { applyPatch, createTwoFilesPatch, FILE_HEADERS_ONLY } from 'diff';
import {
  computeDiff,
  buildUnifiedPatch,
  hasNoNewlineAtEof,
} from './lib/diffEngine';
import { DEFAULT_OPTIONS, type DiffOptions, type DiffResult } from './lib/types';
import { detectMovedBlocks } from './lib/movedBlocks';

interface DiffRequest {
  id: number;
  oldText: string;
  newText: string;
  options: DiffOptions;
  oldName?: string;
  newName?: string;
}

interface DiffResponse {
  id: number;
  ok: boolean;
  result?: DiffResult;
  patch?: string;
  patchUnavailableReason?: string;
  error?: string;
}

self.onmessage = (e: MessageEvent<DiffRequest>) => {
  const { id, oldText, newText, options, oldName, newName } = e.data;
  try {
    const result = computeDiff(oldText, newText, options);
    if (!result.aborted) {
      result.rows = detectMovedBlocks(result.rows).rows;
    }
    if (result.aborted) {
      self.postMessage({ id, ok: true, result } satisfies DiffResponse);
      return;
    }
    const filtersActive =
      options.ignoreCase ||
      options.ignoreWhitespace ||
      options.ignoreLineEndings ||
      options.ignoreQuoteStyle ||
      options.ignoreDashStyle ||
      options.ignoreRules.some((rule) => rule.enabled);
    let patch: string | undefined;
    let patchUnavailableReason: string | undefined;
    if (oldText.includes('\r') || newText.includes('\r')) {
      // Display rows intentionally omit separators. For CR-containing inputs
      // use the raw strings and require an exact replay without EOL conversion.
      try {
        const patchName = (name: string) => name.replace(/[\r\n\t]/g, ' ');
        const candidate = createTwoFilesPatch(
          patchName(oldName ?? 'original.txt'),
          patchName(newName ?? 'changed.txt'),
          oldText,
          newText,
          undefined,
          undefined,
          {
            context: options.context === 'all' ? Infinity : options.context,
            headerOptions: FILE_HEADERS_ONLY,
            timeout: 6000,
          },
        );
        if (candidate !== undefined &&
            applyPatch(oldText, candidate, { autoConvertLineEndings: false }) === newText) {
          patch = candidate;
        }
      } catch {
        // Keep the completed display diff and reports available if patch export fails.
      }
      if (patch === undefined) {
        patchUnavailableReason = 'Patch unavailable: could not verify exact line-ending replay. You can still export the comparison or either source.';
      }
    } else {
      const rawResult = filtersActive
        ? computeDiff(oldText, newText, {
            ...DEFAULT_OPTIONS,
            context: options.context,
            granularity: options.granularity,
          })
        : result;
      if (rawResult.aborted) {
        patchUnavailableReason = 'Patch unavailable: computing the unfiltered differences took too long.';
      } else {
        patch = buildUnifiedPatch(
          rawResult.rows,
          options.context,
          oldName,
          newName,
          {
            oldNoNewlineAtEof: hasNoNewlineAtEof(oldText),
            newNoNewlineAtEof: hasNoNewlineAtEof(newText),
          },
        );
      }
    }
    self.postMessage({ id, ok: true, result, patch, patchUnavailableReason } satisfies DiffResponse);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies DiffResponse);
  }
};
