import { memo, useCallback, useMemo, useRef, useState, useEffect, useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';
import type { ThemedToken } from 'shiki';
import type { DiffRow, Span, ViewMode } from '../lib/types';
import type { ChangeSection } from '../lib/changeSections';
import type { DiffSearchMatch, LineSearch, SearchRange, SearchSide } from '../lib/diffSearch';
import type { MergeDirection } from '../lib/mergeSections';
import { measureDiffColumns } from '../lib/diffColumns';
import { buildVirtualOffsets, getVirtualRange } from '../lib/virtualRows';
import { chooseReviewEntry, lineReviewTargets, unifiedLineReviewScope, type LineReviewTarget, type ReviewLineSide } from '../lib/lineReviewTargets';
import { useLineSelection } from '../lib/lineSelection';
import './diffLineReview.css';
import { MergeButtons } from './MergeButtons';
import {
  CopyIcon,
  CheckIcon,
  ExpandAllIcon,
  ExpandDownIcon,
  ExpandUpIcon,
  PencilIcon,
} from './Icons';

export interface ChangeJump {
  focus: boolean;
}

export interface SearchTarget extends DiffSearchMatch {
  visibleIndex: number;
}

interface DiffViewProps {
  rows: DiffRow[];
  viewMode: ViewMode;
  wrap: boolean;
  lineNumbers: boolean;
  search?: LineSearch | null;
  searchTarget?: SearchTarget | null;
  activeChangeRowIndex?: number | null;
  activeChangeEndRowIndex?: number | null;
  changeJump?: ChangeJump | null;
  sectionsAtStart?: ReadonlyMap<number, ChangeSection>;
  onMergeSection?: (rowIndex: number, direction: MergeDirection) => void;
  mergeDisabled?: boolean;
  onExpandGap?: (startRow: number, endRow: number, count: number) => void;
  onCopyNotice?: (msg: string) => void;
  onReviewLine?: (side: ReviewLineSide, line: number) => void;
  getTokens?: ((line: string) => ThemedToken[] | null) | null;
}


const VIRTUALIZE_THRESHOLD = 800;
// Enough mounted rows that a fast wheel or trackpad flick doesn't outrun them.
const VIRTUAL_OVERSCAN_PX = 1200;
// Re-render the window every few rows, not on every scroll frame.
const VIEWPORT_STEP_PX = 176;
// Matches --row-h in proofDeskResult.css.
const BASE_ROW_HEIGHT = 22;
const GAP_ROW_HEIGHT = 34;
const GAP_REVEAL_STEP = 10;
const EMPTY_HEIGHTS: ReadonlyMap<number, number> = new Map();
const TOUCH_CONTROLS_QUERY = '(max-width: 900px), (pointer: coarse)';

function subscribeToTouchControls(callback: () => void) {
  const query = window.matchMedia(TOUCH_CONTROLS_QUERY);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

function useTouchControls() {
  return useSyncExternalStore(subscribeToTouchControls, () => window.matchMedia(TOUCH_CONTROLS_QUERY).matches);
}

function hasDirectionalGapControls(skipped: number | undefined) {
  return skipped != null && skipped > 2 * GAP_REVEAL_STEP;
}

function estimateDiffRowHeight(
  row: DiffRow,
  wrap: boolean,
  charsPerLine: number,
  touchControls: boolean,
  hasMergeActions: boolean,
): number {
  if (row.kind === 'gap') {
    if (!touchControls) return GAP_ROW_HEIGHT;
    return hasDirectionalGapControls(row.skipped) ? 74 : 54;
  }
  const mergeHeight = hasMergeActions ? (touchControls ? 51 : 0) : 0;
  if (!wrap) return BASE_ROW_HEIGHT + mergeHeight;

  const longest = Math.max(row.oldLine?.length ?? 0, row.newLine?.length ?? 0);
  const visualLines = Math.max(
    1,
    Math.min(24, Math.ceil((longest + 4) / charsPerLine)),
  );
  return visualLines * BASE_ROW_HEIGHT + mergeHeight;
}

function useVirtualWindow<T>(
  items: T[],
  scrollRef: RefObject<HTMLDivElement | null>,
  estimateHeight: (item: T, index: number) => number,
) {
  const virtualized = items.length > VIRTUALIZE_THRESHOLD;
  const measurementsRef = useRef(new Map<number, number>());
  const previousItemsRef = useRef(items);
  const previousEstimateRef = useRef(estimateHeight);
  const widthRef = useRef(0);
  const refreshFrameRef = useRef<number | null>(null);
  const jumpAnchorRef = useRef<{ items: T[]; index: number; scroller: HTMLDivElement; top: number } | null>(null);
  const jumpTimerRef = useRef<number | undefined>(undefined);
  const [measurement, setMeasurement] = useState<{
    items: T[];
    estimate: typeof estimateHeight;
    heights: ReadonlyMap<number, number>;
  } | null>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 0 });
  const clearJumpAnchor = useCallback(() => {
    jumpAnchorRef.current?.scroller.removeAttribute('data-virtual-jump');
    jumpAnchorRef.current = null;
    window.clearTimeout(jumpTimerRef.current);
    jumpTimerRef.current = undefined;
  }, []);

  if (previousItemsRef.current !== items || previousEstimateRef.current !== estimateHeight) {
    previousItemsRef.current = items;
    previousEstimateRef.current = estimateHeight;
    measurementsRef.current.clear();
  }

  const heights = measurement?.items === items && measurement.estimate === estimateHeight
    ? measurement.heights : EMPTY_HEIGHTS;
  const offsets = useMemo(
    () =>
      buildVirtualOffsets(
        items.length,
        heights,
        (index) => estimateHeight(items[index], index),
      ),
    [items, estimateHeight, heights],
  );

  const scheduleMeasurementRefresh = useCallback(() => {
    if (refreshFrameRef.current != null) return;
    refreshFrameRef.current = window.requestAnimationFrame(() => {
      refreshFrameRef.current = null;
      setMeasurement({
        items: previousItemsRef.current, estimate: previousEstimateRef.current,
        heights: new Map(measurementsRef.current),
      });
    });
  }, []);

  useEffect(
    () => () => {
      if (refreshFrameRef.current != null) {
        window.cancelAnimationFrame(refreshFrameRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    let frame = 0;
    const updateViewport = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const width = scroller.clientWidth;
        if (
          widthRef.current !== 0 &&
          widthRef.current !== width &&
          measurementsRef.current.size > 0
        ) {
          measurementsRef.current.clear();
          setMeasurement(null);
        }
        widthRef.current = width;
        const top = Math.floor(scroller.scrollTop / VIEWPORT_STEP_PX) * VIEWPORT_STEP_PX;
        const height = scroller.clientHeight + VIEWPORT_STEP_PX;
        setViewport((current) => current.top === top && current.height === height
          ? current : { top, height });
      });
    };

    updateViewport();
    scroller.addEventListener('scroll', updateViewport, { passive: true });
    scroller.addEventListener('wheel', clearJumpAnchor, { passive: true });
    scroller.addEventListener('pointerdown', clearJumpAnchor);
    scroller.addEventListener('keydown', clearJumpAnchor);
    const resizeObserver = new ResizeObserver(updateViewport);
    resizeObserver.observe(scroller);

    return () => {
      window.cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', updateViewport);
      scroller.removeEventListener('wheel', clearJumpAnchor);
      scroller.removeEventListener('pointerdown', clearJumpAnchor);
      scroller.removeEventListener('keydown', clearJumpAnchor);
      resizeObserver.disconnect();
    };
  }, [scrollRef, items.length, clearJumpAnchor]);

  useEffect(() => clearJumpAnchor, [clearJumpAnchor]);

  const range = useMemo(() => {
    if (!virtualized) {
      return {
        start: 0,
        end: items.length,
        topPadding: 0,
        bottomPadding: 0,
        totalHeight: offsets[offsets.length - 1] ?? 0,
      };
    }
    return getVirtualRange(
      offsets,
      viewport.top,
      Math.max(viewport.height, 600),
      VIRTUAL_OVERSCAN_PX,
    );
  }, [items.length, offsets, viewport, virtualized]);

  const measureRow = useCallback(
    (index: number, node: HTMLDivElement | null) => {
      if (!virtualized || !node) return;
      const height = node.getBoundingClientRect().height;
      if (!Number.isFinite(height) || height <= 0) return;

      const previous = measurementsRef.current.get(index);
      if (previous == null || Math.abs(previous - height) > 0.5) {
        measurementsRef.current.set(index, height);
        scheduleMeasurementRefresh();
      }
    },
    [scheduleMeasurementRefresh, virtualized],
  );

  const scrollToMeasuredIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      const scroller = scrollRef.current;
      const count = items.length;
      if (!scroller || count === 0) return;

      const safeIndex = Math.max(0, Math.min(count - 1, index));
      const top = offsets[safeIndex] ?? 0;
      const bottom = offsets[safeIndex + 1] ?? top + BASE_ROW_HEIGHT;
      const rowHeight = Math.max(1, bottom - top);
      const centered = top - Math.max(0, (scroller.clientHeight - rowHeight) / 2);
      const maxTop = Math.max(
        0,
        (offsets[offsets.length - 1] ?? 0) - scroller.clientHeight,
      );
      const targetTop = Math.max(0, Math.min(centered, maxTop));
      const effectiveBehavior = virtualized ? 'auto' : behavior;
      scroller.scrollTo({
        top: targetTop,
        behavior: effectiveBehavior,
      });
      if (virtualized) {
        const actualTop = scroller.scrollTop;
        const anchor = jumpAnchorRef.current;
        if (anchor) anchor.top = actualTop;
        setViewport({
          top: actualTop,
          height: scroller.clientHeight,
        });
      }
    },
    [items.length, offsets, scrollRef, virtualized],
  );

  useLayoutEffect(() => {
    const anchor = jumpAnchorRef.current;
    if (!anchor) return;
    if (!virtualized || anchor.items !== items) {
      clearJumpAnchor();
      return;
    }
    const { scroller, top } = anchor;
    const clampedTop = Math.min(top, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
    if (Math.abs(scroller.scrollTop - clampedTop) > 1) {
      // A new scroll took over (e.g. keyboard, scrollbar, or browser find).
      clearJumpAnchor();
      return;
    }
    scrollToMeasuredIndex(anchor.index, 'auto');
  }, [clearJumpAnchor, items, scrollToMeasuredIndex, virtualized]);

  const scrollToIndex = useCallback((index: number, behavior?: ScrollBehavior) => {
    clearJumpAnchor();
    const scroller = scrollRef.current;
    if (virtualized && scroller) {
      // Mounted rows can correct the estimates after a jump. Keep its target
      // in view until those measurements have settled or the user scrolls.
      scroller.setAttribute('data-virtual-jump', '');
      jumpAnchorRef.current = { items, index, scroller, top: scroller.scrollTop };
      jumpTimerRef.current = window.setTimeout(clearJumpAnchor, 250);
    }
    scrollToMeasuredIndex(index, behavior);
  }, [clearJumpAnchor, items, scrollRef, scrollToMeasuredIndex, virtualized]);

  return {
    virtualized,
    ...range,
    measureRow,
    scrollToIndex,
  };
}

/**
 * Pins the columns while long lines scroll inside them. The scroll range comes
 * from every row: sizing to mounted rows would shift the layout on each scroll.
 */
function useTextScroll(rows: DiffRow[], scrollRef: RefObject<HTMLDivElement | null>) {
  const { text, digits } = useMemo(() => measureDiffColumns(rows), [rows]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const view = scroller?.parentElement;
    const container = scroller?.querySelector<HTMLElement>('.diff-rows-container');
    if (!scroller || !view || !container) return;
    const measure = () => {
      const cell = container.querySelector<HTMLElement>('.group-cell');
      if (cell) view.style.setProperty('--cell-width', `${cell.clientWidth}px`);
      view.style.setProperty('--diff-edge', `${view.clientWidth - container.clientWidth}px`);
    };
    const shift = () => view.style.setProperty('--text-shift', `${-scroller.scrollLeft}px`);
    view.style.setProperty('--text-columns', String(text));
    view.style.setProperty('--number-digits', String(digits));
    measure();
    shift();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    scroller.addEventListener('scroll', shift, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', shift);
    };
  }, [text, digits, scrollRef]);
}

function describeDiffRow(row: DiffRow): string {
  const kind =
    row.moveRole === 'from'
      ? 'Moved from here'
      : row.moveRole === 'to'
        ? 'Moved to here'
        : row.kind === 'added'
          ? 'Added'
          : row.kind === 'deleted'
            ? 'Removed'
            : row.kind === 'modified'
              ? 'Modified'
              : 'Unchanged';
  const locations = [
    row.oldNum != null ? `original line ${row.oldNum}` : null,
    row.newNum != null ? `changed line ${row.newNum}` : null,
  ].filter(Boolean);
  const confidence =
    row.moveRole && row.moveSimilarity != null
      ? row.moveExact
        ? 'exact moved match'
        : `${Math.round(row.moveSimilarity * 100)} percent moved match`
      : null;
  return [kind, ...locations, confidence].filter(Boolean).join(', ');
}

function describeInlineRow(
  row: DiffRow,
  sign: string,
  oldNum: number | null,
  newNum: number | null,
): string {
  const kind =
    row.moveRole === 'from'
      ? 'Moved from here'
      : row.moveRole === 'to'
        ? 'Moved to here'
        : sign === '+'
          ? 'Added'
          : sign === '-'
            ? 'Removed'
            : row.kind === 'equal'
              ? 'Unchanged'
              : 'Changed';
  const lineNumber = newNum ?? oldNum;
  const confidence =
    row.moveRole && row.moveSimilarity != null
      ? row.moveExact
        ? 'exact moved match'
        : `${Math.round(row.moveSimilarity * 100)} percent moved match`
      : null;
  return [
    kind,
    lineNumber == null ? null : `line ${lineNumber}`,
    confidence,
  ]
    .filter(Boolean)
    .join(', ');
}

function focusDiffRow(id: string): () => void {
  let secondFrame = 0;
  const firstFrame = window.requestAnimationFrame(() => {
    secondFrame = window.requestAnimationFrame(() => {
      document.getElementById(id)?.focus({ preventScroll: true });
    });
  });
  return () => {
    window.cancelAnimationFrame(firstFrame);
    if (secondFrame) window.cancelAnimationFrame(secondFrame);
  };
}

interface LineRun {
  text: string;
  color?: string;
  className?: string;
}

function buildLineRuns(line: string, spans?: Span[], tokens?: ThemedToken[] | null): LineRun[] {
  if (!spans?.length) return tokens?.length
    ? tokens.map(({ content, color }) => ({ text: content, color }))
    : [{ text: line }];
  const runs: LineRun[] = [];
  let tokenIndex = 0;
  let tokenOffset = 0;
  for (const span of spans) {
    const className = span.added ? 'hl hl--add' : span.removed ? 'hl hl--del' : undefined;
    let start = 0;
    while (start < span.text.length) {
      const token = tokens?.[tokenIndex];
      if (!token) {
        runs.push({ text: span.text.slice(start), className });
        break;
      }
      const size = Math.min(span.text.length - start, token.content.length - tokenOffset);
      if (size > 0) {
        // Keep the strong diff foreground on changed characters for contrast.
        runs.push({ text: span.text.slice(start, start + size), color: className ? undefined : token.color, className });
      }
      start += size;
      tokenOffset += size;
      if (tokenOffset === token.content.length) {
        tokenIndex++;
        tokenOffset = 0;
      }
    }
  }
  return runs;
}

function LineText({
  line,
  spans,
  tokens,
  search,
  activeMatch,
}: {
  line: string;
  spans?: Span[];
  tokens?: ThemedToken[] | null;
  search?: LineSearch | null;
  activeMatch?: SearchRange;
}) {
  const runs = buildLineRuns(line, spans, tokens);
  const matches = search?.(line);
  let match = matches?.next().value as SearchRange | undefined;
  let offset = 0;
  return runs.map(({ text, color, className }, index) => {
    const start = offset;
    offset += text.length;
    const parts = [];
    let cursor = start;
    // Match whole lines, so a hit can span multiple syntax/diff runs.
    while (match && match.start < offset) {
      const from = Math.max(match.start, start);
      const to = Math.min(match.end, offset);
      if (cursor < from) parts.push(text.slice(cursor - start, from - start));
      const active = match.start === activeMatch?.start;
      parts.push(
        <mark
          key={from}
          className={`search-match${active ? ' search-match--active' : ''}`}
          data-search-active={active || undefined}
        >
          {text.slice(from - start, to - start)}
        </mark>,
      );
      cursor = to;
      if (match.end > offset) break;
      match = matches?.next().value as SearchRange | undefined;
    }
    if (cursor < offset) parts.push(text.slice(cursor - start));
    return <span key={index} className={className} style={color ? { color: `var(--dl-row-fg, ${color})` } : undefined}>{parts}</span>;
  });
}

function RowMergeSlot({
  section, onMerge, disabled,
}: {
  section?: ChangeSection;
  onMerge?: DiffViewProps['onMergeSection'];
  disabled?: boolean;
}) {
  return (
    <div className="diff-merge-slot" data-has-actions={section && onMerge ? true : undefined}>
      {section && onMerge && <MergeButtons entry={section} onMerge={onMerge} compact disabled={disabled} />}
    </div>
  );
}

function useRowJump(
  request: ChangeJump | SearchTarget | null | undefined,
  jump: (request: ChangeJump | SearchTarget) => (() => void) | undefined,
) {
  const latest = useRef(jump);
  useEffect(() => { latest.current = jump; }, [jump]);
  // A recompute or virtual measurement must not replay an old jump or steal editor focus.
  useEffect(() => request ? latest.current(request) : undefined, [request]);
}

function revealSearchMark(scroller: HTMLDivElement | null) {
  let secondFrame = 0;
  const frame = window.requestAnimationFrame(() => {
    secondFrame = window.requestAnimationFrame(() => {
      const mark = scroller?.querySelector('[data-search-active]');
      if (!scroller || !mark) return;
      const cell = mark.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      // Long lines scroll inside their own column, so reveal within that column.
      const column = mark.closest('.cell')?.getBoundingClientRect() ?? viewport;
      if (cell.right > column.right - 64 || cell.left < column.left) {
        scroller.scrollLeft += cell.left - column.left - column.width / 3;
      }
      if (cell.bottom > viewport.bottom || cell.top < viewport.top) {
        scroller.scrollTop += cell.top - viewport.top - scroller.clientHeight / 2;
      }
    });
  });
  return () => {
    window.cancelAnimationFrame(frame);
    window.cancelAnimationFrame(secondFrame);
  };
}

type ReviewLineAction = NonNullable<DiffViewProps['onReviewLine']>;

function useLineReviewNavigation(onReviewLine: DiffViewProps['onReviewLine']) {
  const [focused, setFocused] = useState<string | null>(null);
  // One tab stop for the rendered diff. Arrow navigation reaches the other
  // actions without adding hundreds of Tab stops to the virtualized rows.
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onReviewLine || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    // R is a direct entry from the keyboard-focusable scroll region, also
    // useful when the current virtual window has moved since the last focus.
    const direct = target === event.currentTarget && event.key.toLowerCase() === 'r';
    const offset = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (!direct && (!offset || !target.matches('button[data-line-review]'))) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-line-review]')];
    const bounds = event.currentTarget.getBoundingClientRect();
    const next = direct ? buttons.find(button => {
      const row = button.closest('.diff-row')?.getBoundingClientRect();
      return row && row.bottom > bounds.top && row.top < bounds.bottom;
    }) : buttons[buttons.indexOf(target as HTMLButtonElement) + offset];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    // The destination is usually hidden until its row receives focus.
    next.dataset.reviewJump = '';
    next.focus();
    delete next.dataset.reviewJump;
  };
  return { focused, setFocused, onKeyDown };
}

function LineReviewButton({
  target, entry, onFocus, onReview, labelSide = false,
}: {
  target: LineReviewTarget;
  entry: string | null;
  onFocus: (key: string) => void;
  onReview: ReviewLineAction;
  labelSide?: boolean;
}) {
  const description = 'Add review note to ' + target.side + ' line ' + target.line;
  return <button
    type="button"
    className="cell-review-btn"
    data-line-review={target.key}
    data-review-entry={entry === target.key ? '' : undefined}
    tabIndex={entry === target.key ? 0 : -1}
    aria-label={description}
    title={description}
    onFocus={() => onFocus(target.key)}
    onClick={event => {
      event.stopPropagation();
      // Preserve the exact focus origin also in browsers that don't focus
      // buttons on a pointer click. TextDialog can return to it on close.
      event.currentTarget.focus({ preventScroll: true });
      onReview(target.side, target.line);
    }}
  >
    <PencilIcon size={12} />
    {labelSide && <span aria-hidden="true">{target.side === 'original' ? 'O' : 'C'}</span>}
  </button>;
}

const RowSide = memo(function RowSide({
  row,
  side,
  lineNumbers,
  search,
  activeMatch,
  onCopy,
  reviewEntry,
  onReviewFocus,
  onReviewLine,
  getTokens,
}: {
  row: DiffRow;
  side: 'old' | 'new';
  lineNumbers: boolean;
  search?: LineSearch | null;
  activeMatch?: SearchRange;
  onCopy?: (text: string) => void;
  reviewEntry?: string | null;
  onReviewFocus?: (key: string) => void;
  onReviewLine?: ReviewLineAction;
  getTokens?: ((line: string) => ThemedToken[] | null) | null;
}) {
  const isOld = side === 'old';
  const line = isOld ? row.oldLine : row.newLine;
  const num = isOld ? row.oldNum : row.newNum;
  const spans = isOld ? row.oldSpans : row.newSpans;
  const [copied, setCopied] = useState(false);
  const reviewTarget = onReviewLine && lineReviewTargets(row, isOld ? 'original' : 'changed')[0];

  if (line === null) {
    return (
      <>
        {lineNumbers && <span className="ln" />}
        <span className="cell cell--empty" data-side={side} />
      </>
    );
  }

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard
      ?.writeText(line)
      .then(() => {
        setCopied(true);
        onCopy?.('Copied line to clipboard');
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => onCopy?.('Clipboard permission denied'));
  };

  return (
    <>
      {lineNumbers && <span className="ln">{num}</span>}
      <span className="cell group-cell" data-side={side}>
        <span className="cell__text">
          <LineText line={line} spans={spans} tokens={getTokens?.(line)}
            search={search} activeMatch={activeMatch} />
        </span>
        {reviewTarget && onReviewLine && onReviewFocus && (
          <LineReviewButton target={reviewTarget} entry={reviewEntry ?? null} onFocus={onReviewFocus} onReview={onReviewLine} />
        )}
        <button
          type="button"
          className={`cell-copy-btn ${copied ? 'cell-copy-btn--copied' : ''}`}
          onClick={handleCopy}
          title={copied ? 'Copied!' : 'Copy this line'}
          aria-label="Copy line"
        >
          {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
        </button>
      </span>
    </>
  );
});

function GapRow({
  row,
  onExpandGap,
  rowRef,
  id,
  index,
}: {
  row: DiffRow;
  index: number;
  onExpandGap?: (start: number, end: number, count: number) => void;
  rowRef?: (node: HTMLDivElement | null) => void;
  id?: string;
}) {
  const { gapStartRow: start, gapEndRow: end } = row;
  const skipped = start != null && end != null ? end - start + 1 : row.skipped;
  const directional = hasDirectionalGapControls(skipped);
  const countLabel = skipped === 1 ? '1 line' : `${skipped?.toLocaleString() ?? ''} lines`.trim();
  const canExpand = start != null && end != null && onExpandGap != null;
  const expand = (from: number, to: number, event: React.MouseEvent<HTMLButtonElement>) => {
    // A focused button can disappear after expanding. Keep keyboard users in the diff.
    if (event.detail === 0) event.currentTarget.closest<HTMLElement>('.diff-scroll')?.focus({ preventScroll: true });
    onExpandGap?.(from, to, to - from + 1);
  };

  return (
    <div ref={rowRef} id={id} data-virtual-index={index} className="diff-row diff-row--gap">
      <div className="gap-content">
        {(!canExpand || directional) && <span className="gap-label">{countLabel} hidden</span>}
        {canExpand && (
          <>
            {directional && (
              <button type="button" className="gap-btn"
                onClick={(event) => expand(start, start + GAP_REVEAL_STEP - 1, event)}>
                <ExpandDownIcon size={13} /> Show first {GAP_REVEAL_STEP}
              </button>
            )}
            <button
              type="button"
              className="gap-btn gap-btn--all"
              title={`Reveal ${countLabel} of unchanged context`}
              onClick={(event) => expand(start, end, event)}
            >
              <ExpandAllIcon size={13} /> {directional ? 'Reveal all' : `Reveal ${countLabel}`}
            </button>
            {directional && (
              <button type="button" className="gap-btn"
                onClick={(event) => expand(end - GAP_REVEAL_STEP + 1, end, event)}>
                <ExpandUpIcon size={13} /> Show last {GAP_REVEAL_STEP}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function MinimapGutter({
  rows,
  activeRowIndex,
  onJumpToRow,
}: {
  rows: DiffRow[];
  activeRowIndex?: number | null;
  onJumpToRow: (rowIndex: number) => void;
}) {
  const gutterRef = useRef<HTMLDivElement>(null);
  const [markers, setMarkers] = useState<
    { index: number; percent: number; kind: string }[]
  >([]);
  const [selectedMarker, setSelectedMarker] = useState(0);

  useEffect(() => {
    const gutter = gutterRef.current;
    if (!gutter) return;
    const scroller = gutter.parentElement;
    const content =
      scroller?.querySelector<HTMLElement>('.diff-rows-container') ?? null;

    const compute = () => {
      const total = rows.length;
      const viewH = gutter.clientHeight;
      const contentH = content?.scrollHeight ?? 0;
      if (total === 0 || viewH === 0 || contentH === 0) {
        setMarkers([]);
        return;
      }
      const scale = Math.min(1, contentH / viewH);
      const buckets = new Map<number, { index: number; kind: string }>();
      rows.forEach((row, i) => {
        if (row.kind !== 'equal' && row.kind !== 'gap') {
          const bucket = Math.floor((i / Math.max(1, total)) * 200);
          if (!buckets.has(bucket)) {
            buckets.set(bucket, {
              index: i,
              kind: row.moveRole ? `moved-${row.moveRole}` : (row.kind as string),
            });
          }
        }
      });
      const list: { index: number; percent: number; kind: string }[] = [];
      for (const [bucket, value] of buckets) {
        list.push({
          index: value.index,
          percent: (bucket / 200) * scale * 100,
          kind: value.kind,
        });
      }
      setMarkers(list);
    };

    compute();
    const ro = new ResizeObserver(compute);
    if (content) ro.observe(content);
    ro.observe(gutter);
    return () => ro.disconnect();
  }, [rows]);

  useEffect(() => {
    if (markers.length === 0) {
      setSelectedMarker(0);
      return;
    }
    if (activeRowIndex == null) {
      setSelectedMarker((index) => Math.min(index, markers.length - 1));
      return;
    }

    let nearest = 0;
    let best = Infinity;
    markers.forEach((marker, index) => {
      const distance = Math.abs(marker.index - activeRowIndex);
      if (distance < best) {
        best = distance;
        nearest = index;
      }
    });
    setSelectedMarker(nearest);
  }, [activeRowIndex, markers]);

  const hasChanges = useMemo(
    () => rows.some((row) => row.kind !== 'equal' && row.kind !== 'gap'),
    [rows],
  );

  if (!hasChanges) return null;

  const jumpToMarker = (position: number) => {
    if (markers.length === 0) return;
    const next = Math.max(0, Math.min(markers.length - 1, position));
    setSelectedMarker(next);
    onJumpToRow(markers[next].index);
  };

  const handleGutterClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (markers.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const markerHeight = e.currentTarget.firstElementChild?.getBoundingClientRect().height ?? 0;
    const percent = ((e.clientY - rect.top - markerHeight / 2) / rect.height) * 100;
    let nearestPosition = 0;
    let best = Infinity;
    markers.forEach((marker, index) => {
      const distance = Math.abs(marker.percent - percent);
      if (distance < best) {
        best = distance;
        nearestPosition = index;
      }
    });
    jumpToMarker(nearestPosition);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      next = selectedMarker + 1;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      next = selectedMarker - 1;
    } else if (e.key === 'PageDown') {
      next = selectedMarker + 10;
    } else if (e.key === 'PageUp') {
      next = selectedMarker - 10;
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = markers.length - 1;
    }

    if (next != null) {
      e.preventDefault();
      jumpToMarker(next);
    }
  };

  const selected = markers[selectedMarker];

  return (
    <div
      ref={gutterRef}
      className="diff-minimap"
      role="slider"
      tabIndex={0}
      aria-label="Difference minimap"
      aria-orientation="vertical"
      aria-valuemin={1}
      aria-valuemax={Math.max(1, markers.length)}
      aria-valuenow={markers.length > 0 ? selectedMarker + 1 : 1}
      aria-valuetext={
        selected
          ? `Change ${selectedMarker + 1} of ${markers.length}, ${selected.kind}, row ${selected.index + 1}`
          : 'No mapped changes'
      }
      title="Difference minimap — click or use arrow, Page Up/Down, Home, and End keys"
      onClick={handleGutterClick}
      onKeyDown={handleKeyDown}
    >
      {markers.map((marker, index) => (
        <div
          key={marker.index}
          className={`minimap-marker minimap-marker--${marker.kind}${
            index === selectedMarker ? ' minimap-marker--selected' : ''
          }`}
          style={{ top: `${marker.percent}%` }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

function sideLine(row: DiffRow, side: SearchSide | undefined) {
  if (row.kind === 'gap') return null;
  return side === 'new' ? row.newLine : row.oldLine;
}

function SideBySide({
  rows,
  wrap,
  lineNumbers,
  search,
  searchTarget,
  activeChangeRowIndex,
  activeChangeEndRowIndex,
  changeJump,
  sectionsAtStart,
  onMergeSection,
  mergeDisabled,
  onExpandGap,
  onCopyNotice,
  onReviewLine,
  getTokens,
}: DiffViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const review = useLineReviewNavigation(onReviewLine);
  const touchControls = useTouchControls();
  const hasMerge = Boolean(onMergeSection);
  const estimateHeight = useCallback(
    (row: DiffRow, index: number) => estimateDiffRowHeight(
      row, wrap, touchControls ? 18 : 90, touchControls, hasMerge && !!sectionsAtStart?.has(index),
    ),
    [wrap, touchControls, hasMerge, sectionsAtStart],
  );
  const virtual = useVirtualWindow(rows, scrollRef, estimateHeight);
  useLineSelection(scrollRef, rows, virtual, sideLine, true);
  useTextScroll(rows, scrollRef);
  const { scrollToIndex } = virtual;

  const jumpToRow = useCallback(
    (rowIndex: number) => scrollToIndex(rowIndex),
    [scrollToIndex],
  );

  useRowJump(changeJump, (request) => {
    if (!('focus' in request) || activeChangeRowIndex == null) return;
    jumpToRow(activeChangeRowIndex);
    if (request.focus) return focusDiffRow(`diff-row-side-${activeChangeRowIndex}`);
  });
  useRowJump(searchTarget, (request) => {
    if (!('visibleIndex' in request)) return;
    scrollToIndex(request.visibleIndex, 'auto');
    return revealSearchMark(scrollRef.current);
  });

  const renderedRows = rows.slice(virtual.start, virtual.end);
  const reviewEntry = onReviewLine ? chooseReviewEntry(renderedRows.map((row, i) => ({
    index: i + virtual.start, targets: lineReviewTargets(row),
  })), review.focused, activeChangeRowIndex) : null;

  return (
    <div
      className={`diff-view diff-view--side${lineNumbers ? '' : ' no-line-nums'}`}
      data-virtualized={virtual.virtualized ? 'true' : 'false'}
      data-total-rows={rows.length}
      role="region"
      aria-label={`Side-by-side diff, ${rows.length} rows`}
      aria-describedby="side-diff-help"
    >
      <p id="side-diff-help" className="sr-only">
        Changed rows are announced when change-section navigation moves focus.
        The difference minimap is keyboard accessible with arrow, Page Up and
        Page Down, Home, and End keys.
        {onReviewLine && ' Press R in the diff lines to start reviewing a visible line. Use arrow keys between review actions and Enter to open a line note.'}
      </p>
      <div className="diff-col-head">
        {lineNumbers && <span className="ln ln--head" />}
        <span className="col-title col-title--old"><i className="side-mark side-mark--old" aria-hidden="true">−</i>Original</span>
        <span className="diff-merge-heading" aria-hidden="true" />
        {lineNumbers && <span className="ln ln--head" />}
        <span className="col-title col-title--new"><i className="side-mark side-mark--new" aria-hidden="true">+</i>Changed</span>
      </div>
      <div
        ref={scrollRef}
        className={`diff-scroll ${wrap ? 'diff-scroll--wrap' : ''}`}
        tabIndex={0}
        aria-label="Side-by-side diff lines"
        aria-describedby="side-diff-help"
        onKeyDown={onReviewLine ? review.onKeyDown : undefined}
      >
        <div
          className="diff-rows-container"
          data-virtualized={virtual.virtualized ? 'true' : 'false'}
        >
          {virtual.topPadding > 0 && (
            <div
              className="virtual-spacer"
              style={{ height: virtual.topPadding }}
              aria-hidden="true"
            />
          )}
          {renderedRows.map((row, localIndex) => {
            const i = virtual.start + localIndex;
            return row.kind === 'gap' ? (
              <GapRow
                key={i}
                index={i}
                id={`diff-row-side-${i}`}
                row={row}
                onExpandGap={onExpandGap}
                rowRef={(node) => virtual.measureRow(i, node)}
              />
            ) : (
              <div
                ref={(node) => virtual.measureRow(i, node)}
                id={`diff-row-side-${i}`}
                key={i}
                role={row.kind === 'equal' ? undefined : 'group'}
                tabIndex={i === activeChangeRowIndex ? -1 : undefined}
                aria-current={i === activeChangeRowIndex ? 'true' : undefined}
                aria-label={
                  row.kind === 'equal' ? undefined : describeDiffRow(row)
                }
                onFocus={event => {
                  if (onReviewLine && event.target === event.currentTarget) {
                    review.setFocused(lineReviewTargets(row)[0]?.key ?? null);
                  }
                }}
                data-diff-row-index={i}
                data-virtual-index={i}
                className={`diff-row diff-row--${row.kind}${
                  row.moveRole ? ` diff-row--moved-${row.moveRole}` : ''
                } ${
                  activeChangeRowIndex != null &&
                  i >= activeChangeRowIndex &&
                  i <= (activeChangeEndRowIndex ?? activeChangeRowIndex)
                    ? 'diff-row--active'
                    : ''
                }`}
              >
                <RowSide
                  row={row}
                  side="old"
                  lineNumbers={lineNumbers}
                  search={search}
                  activeMatch={searchTarget?.visibleIndex === i && searchTarget.side === 'old'
                    ? searchTarget : undefined}
                  onCopy={onCopyNotice}
                  reviewEntry={reviewEntry}
                  onReviewFocus={review.setFocused}
                  onReviewLine={onReviewLine}
                  getTokens={getTokens}
                />
                <RowMergeSlot section={sectionsAtStart?.get(i)}
                  onMerge={onMergeSection} disabled={mergeDisabled} />
                <RowSide
                  row={row}
                  side="new"
                  lineNumbers={lineNumbers}
                  search={search}
                  activeMatch={searchTarget?.visibleIndex === i && searchTarget.side === 'new'
                    ? searchTarget : undefined}
                  onCopy={onCopyNotice}
                  reviewEntry={reviewEntry}
                  onReviewFocus={review.setFocused}
                  onReviewLine={onReviewLine}
                  getTokens={getTokens}
                />
              </div>
            );
          })}
          {virtual.bottomPadding > 0 && (
            <div
              className="virtual-spacer"
              style={{ height: virtual.bottomPadding }}
              aria-hidden="true"
            />
          )}
        </div>
        <div className="diff-text-range" aria-hidden="true" />
        <MinimapGutter
          rows={rows}
          activeRowIndex={activeChangeRowIndex}
          onJumpToRow={jumpToRow}
        />
      </div>
    </div>
  );
}

interface InlineRenderRow {
  row: DiffRow;
  sign: string;
  subIndex: number;
  parentRowIndex: number;
}

/** The source an inline row shows. An unsigned second row is an equal line's other version. */
function inlineSide(sign: string, subIndex: number): SearchSide {
  return sign === '+' || (sign === '' && subIndex === 1) ? 'new' : 'old';
}

function inlineLine({ row, sign, subIndex }: InlineRenderRow) {
  if (row.kind === 'gap') return null;
  return inlineSide(sign, subIndex) === 'new' ? row.newLine : row.oldLine;
}

function InlineView({
  rows,
  wrap,
  lineNumbers,
  search,
  searchTarget,
  activeChangeRowIndex,
  activeChangeEndRowIndex,
  changeJump,
  sectionsAtStart,
  onMergeSection,
  mergeDisabled,
  onExpandGap,
  onCopyNotice,
  onReviewLine,
  getTokens,
}: DiffViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const review = useLineReviewNavigation(onReviewLine);
  const touchControls = useTouchControls();
  const hasMerge = Boolean(onMergeSection);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const expandedRows = useMemo<InlineRenderRow[]>(() => {
    const res: InlineRenderRow[] = [];
    rows.forEach((row, parentIndex) => {
      if (row.kind === 'modified') {
        res.push({
          row,
          sign: '-',
          subIndex: 0,
          parentRowIndex: parentIndex,
        });
        res.push({
          row,
          sign: '+',
          subIndex: 1,
          parentRowIndex: parentIndex,
        });
      } else {
        res.push({
          row,
          sign:
            row.kind === 'added'
              ? '+'
              : row.kind === 'deleted'
                ? '-'
                : '',
          subIndex: 0,
          parentRowIndex: parentIndex,
        });
        if (search && row.kind === 'equal' && row.oldLine !== row.newLine) {
          res.push({ row, sign: '', subIndex: 1, parentRowIndex: parentIndex });
        }
      }
    });
    return res;
  }, [rows, search]);

  const estimateHeight = useCallback(
    (item: InlineRenderRow) => estimateDiffRowHeight(
      item.row, wrap, touchControls ? 22 : 140, touchControls,
      hasMerge && item.subIndex === 0 && !!sectionsAtStart?.has(item.parentRowIndex),
    ),
    [wrap, touchControls, hasMerge, sectionsAtStart],
  );
  const virtual = useVirtualWindow(expandedRows, scrollRef, estimateHeight);
  useLineSelection(scrollRef, expandedRows, virtual, inlineLine);
  useTextScroll(rows, scrollRef);
  const { scrollToIndex } = virtual;

  const firstInlineIndexByParent = useMemo(() => {
    const indexMap = new Map<number, number>();
    expandedRows.forEach((item, index) => {
      if (!indexMap.has(item.parentRowIndex)) {
        indexMap.set(item.parentRowIndex, index);
      }
    });
    return indexMap;
  }, [expandedRows]);

  const jumpToRow = useCallback(
    (rowIndex: number) => {
      const itemIndex = firstInlineIndexByParent.get(rowIndex);
      if (itemIndex != null) scrollToIndex(itemIndex);
    },
    [firstInlineIndexByParent, scrollToIndex],
  );

  useRowJump(changeJump, (request) => {
    if (!('focus' in request) || activeChangeRowIndex == null) return;
    jumpToRow(activeChangeRowIndex);
    if (request.focus) return focusDiffRow(`diff-row-inline-p${activeChangeRowIndex}-0`);
  });
  useRowJump(searchTarget, (request) => {
    if (!('visibleIndex' in request)) return;
    const first = firstInlineIndexByParent.get(request.visibleIndex);
    if (first == null) return;
    const second = expandedRows[first + 1];
    const index = request.side === 'new' && second?.parentRowIndex === request.visibleIndex
      ? first + 1 : first;
    scrollToIndex(index, 'auto');
    return revealSearchMark(scrollRef.current);
  });

  const handleCopyLine = (text: string, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedIdx(idx);
        onCopyNotice?.('Copied line to clipboard');
        setTimeout(() => setCopiedIdx(null), 1500);
      })
      .catch(() => onCopyNotice?.('Clipboard permission denied'));
  };

  const renderedRows = expandedRows.slice(virtual.start, virtual.end);
  const reviewEntry = onReviewLine ? chooseReviewEntry(renderedRows.map(item => ({
    index: item.parentRowIndex, targets: lineReviewTargets(item.row, unifiedLineReviewScope(item.row, item.sign, item.subIndex, !!search)),
  })), review.focused, activeChangeRowIndex) : null;

  return (
    <div
      className={`diff-view diff-view--inline${lineNumbers ? '' : ' no-line-nums'}`}
      data-virtualized={virtual.virtualized ? 'true' : 'false'}
      data-total-rows={expandedRows.length}
      role="region"
      aria-label={`Inline diff, ${rows.length} source rows`}
      aria-describedby="inline-diff-help"
    >
      <p id="inline-diff-help" className="sr-only">
        Changed rows are announced when change-section navigation moves focus.
        The difference minimap is keyboard accessible with arrow, Page Up and
        Page Down, Home, and End keys.
        {onReviewLine && ' Press R in the diff lines to start reviewing a visible line. Use arrow keys between review actions and Enter to open a line note.'}
      </p>
      <div className="diff-col-head diff-col-head--inline">
        <span className="diff-merge-heading" aria-hidden="true" />
        {lineNumbers && <span className="ln ln--head" title="Original line #" />}
        {lineNumbers && <span className="ln ln--head" title="Changed line #" />}
        <span className="sign sign--head" />
        <span className="col-title col-title--unified">Unified diff</span>
      </div>
      <div
        ref={scrollRef}
        className={`diff-scroll ${wrap ? 'diff-scroll--wrap' : ''}`}
        tabIndex={0}
        aria-label="Inline diff lines"
        aria-describedby="inline-diff-help"
        onKeyDown={onReviewLine ? review.onKeyDown : undefined}
      >
        <div
          className="diff-rows-container"
          data-virtualized={virtual.virtualized ? 'true' : 'false'}
        >
          {virtual.topPadding > 0 && (
            <div
              className="virtual-spacer"
              style={{ height: virtual.topPadding }}
              aria-hidden="true"
            />
          )}
          {renderedRows.map(({ row, sign, parentRowIndex, subIndex }, localIndex) => {
            const i = virtual.start + localIndex;
            if (row.kind === 'gap') {
              return (
                <GapRow
                  key={i}
                  index={i}
                  id={`diff-row-inline-p${parentRowIndex}-${subIndex}`}
                  row={row}
                  onExpandGap={onExpandGap}
                  rowRef={(node) => virtual.measureRow(i, node)}
                />
              );
            }

            const changedRawEqual = sign === '' && row.oldLine !== row.newLine && !!search;
            const side = inlineSide(sign, subIndex);
            const oldNum = side === 'new' ? null : row.oldNum;
            const newNum = (sign === '-' || (changedRawEqual && side === 'old')) ? null : row.newNum;
            const line = side === 'new' ? row.newLine : row.oldLine;
            const spans = side === 'new' ? row.newSpans : row.oldSpans;
            const kind =
              row.kind === 'modified'
                ? sign === '+'
                  ? 'added'
                  : 'deleted'
                : row.kind;
            const isCopied = copiedIdx === i;
            const reviewTargets = onReviewLine
              ? lineReviewTargets(row, unifiedLineReviewScope(row, sign, subIndex, !!search)) : [];

            return (
              <div
                ref={(node) => virtual.measureRow(i, node)}
                id={`diff-row-inline-p${parentRowIndex}-${subIndex}`}
                key={i}
                role={row.kind === 'equal' ? undefined : 'group'}
                tabIndex={
                  parentRowIndex === activeChangeRowIndex && subIndex === 0
                    ? -1
                    : undefined
                }
                aria-current={
                  parentRowIndex === activeChangeRowIndex && subIndex === 0
                    ? 'true'
                    : undefined
                }
                aria-label={
                  row.kind === 'equal'
                    ? undefined
                    : describeInlineRow(row, sign, oldNum, newNum)
                }
                onFocus={event => {
                  if (onReviewLine && event.target === event.currentTarget) {
                    review.setFocused(reviewTargets[0]?.key ?? null);
                  }
                }}
                data-diff-row-index={parentRowIndex}
                data-virtual-index={i}
                className={`diff-row diff-row--${kind}${row.kind === 'modified' ? ' diff-row--modified-part' : ''}${
                  row.moveRole ? ` diff-row--moved-${row.moveRole}` : ''
                } ${
                  activeChangeRowIndex != null &&
                  parentRowIndex >= activeChangeRowIndex &&
                  parentRowIndex <=
                    (activeChangeEndRowIndex ?? activeChangeRowIndex)
                    ? 'diff-row--active'
                    : ''
                }`}
              >
                <RowMergeSlot section={subIndex === 0 ? sectionsAtStart?.get(parentRowIndex) : undefined}
                  onMerge={onMergeSection} disabled={mergeDisabled} />
                {lineNumbers && (
                  <span className="ln ln--old">{oldNum ?? ''}</span>
                )}
                {lineNumbers && (
                  <span className="ln ln--new">{newNum ?? ''}</span>
                )}
                <span
                  className={`sign ${
                    sign === '+'
                      ? 'sign--added'
                      : sign === '-'
                        ? 'sign--deleted'
                        : 'sign--equal'
                  }`}
                >
                  {sign}
                </span>
                <span className="cell group-cell">
                  <span className="cell__text">
                    <LineText line={line ?? ''} spans={spans}
                       tokens={line != null ? getTokens?.(line) : null}
                      search={search} activeMatch={searchTarget?.visibleIndex === parentRowIndex
                        && searchTarget.side === side ? searchTarget : undefined} />
                  </span>
                  {onReviewLine && reviewTargets.map(target => (
                    <LineReviewButton key={target.key} target={target} entry={reviewEntry}
                      onFocus={review.setFocused} onReview={onReviewLine} labelSide={reviewTargets.length > 1} />
                  ))}
                  {line != null && (
                    <button
                      type="button"
                      className={`cell-copy-btn ${
                        isCopied ? 'cell-copy-btn--copied' : ''
                      }`}
                      onClick={(e) => handleCopyLine(line, i, e)}
                      title={isCopied ? 'Copied!' : 'Copy this line'}
                      aria-label="Copy line"
                    >
                      {isCopied ? (
                        <CheckIcon size={12} />
                      ) : (
                        <CopyIcon size={12} />
                      )}
                    </button>
                  )}
                </span>
              </div>
            );
          })}
          {virtual.bottomPadding > 0 && (
            <div
              className="virtual-spacer"
              style={{ height: virtual.bottomPadding }}
              aria-hidden="true"
            />
          )}
        </div>
        <div className="diff-text-range" aria-hidden="true" />
        <MinimapGutter
          rows={rows}
          activeRowIndex={activeChangeRowIndex}
          onJumpToRow={jumpToRow}
        />
      </div>
    </div>
  );
}

export function DiffView(props: DiffViewProps) {
  return props.viewMode === 'side-by-side' ? (
    <SideBySide {...props} />
  ) : (
    <InlineView {...props} />
  );
}
