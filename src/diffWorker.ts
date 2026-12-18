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

interface PatchExport {
  patch?: string;
  patchUnavailableReason?: string;
}

export type DiffWorkerResponse =
  | { id: number; kind: 'display'; ok: true; result: DiffResult }
  | { id: number; kind: 'display'; ok: false; error: string }
  | ({ id: number; kind: 'patch' } & PatchExport);

function exportPatch(request: DiffRequest, result: DiffResult): PatchExport {
  const { oldText, newText, options, oldName, newName } = request;
  if (oldText.includes('\r') || newText.includes('\r')) {
    // Display rows omit separators; require an exact raw replay for CR input.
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
        return { patch: candidate };
      }
    } catch {
      // A failure to encode or verify the patch must not invalidate the diff.
    }
    return {
      patchUnavailableReason: 'Patch unavailable: could not verify exact line-ending replay. You can still export the comparison or either source.',
    };
  }

  const filtersActive =
    options.ignoreCase ||
    options.ignoreWhitespace ||
    options.ignoreLineEndings ||
    options.ignoreQuoteStyle ||
    options.ignoreDashStyle ||
    options.ignoreRules.some((rule) => rule.enabled);
  const rawResult = filtersActive
    ? computeDiff(oldText, newText, {
        ...DEFAULT_OPTIONS,
        context: options.context,
        granularity: options.granularity,
      })
    : result;
  if (rawResult.aborted) {
    return { patchUnavailableReason: 'Patch unavailable: computing the unfiltered differences took too long.' };
  }
  return {
    patch: buildUnifiedPatch(
      rawResult.rows,
      options.context,
      oldName,
      newName,
      {
        oldNoNewlineAtEof: hasNoNewlineAtEof(oldText),
        newNoNewlineAtEof: hasNoNewlineAtEof(newText),
      },
    ),
  };
}

self.onmessage = (e: MessageEvent<DiffRequest>) => {
  const request = e.data;
  const { id, oldText, newText, options } = request;
  let result: DiffResult;
  try {
    result = computeDiff(oldText, newText, options);
    if (!result.aborted) {
      result.rows = detectMovedBlocks(result.rows).rows;
    }
  } catch (err) {
    self.postMessage({
      id,
      kind: 'display',
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies DiffWorkerResponse);
    return;
  }

  self.postMessage({ id, kind: 'display', ok: true, result } satisfies DiffWorkerResponse);
  if (result.aborted) return;

  let exported: PatchExport;
  try {
    exported = exportPatch(request, result);
  } catch {
    exported = {
      patchUnavailableReason: 'Patch unavailable: could not create a replayable patch. You can still export the comparison or either source.',
    };
  }
  self.postMessage({ id, kind: 'patch', ...exported } satisfies DiffWorkerResponse);
};
