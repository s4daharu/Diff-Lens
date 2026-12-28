import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

// Native selection has two problems in a diff. Side-by-side rows hold both
// sources, so a multi-line selection runs through the opposite cells; and a
// virtualized diff unmounts the selected rows, which moves the selection's ends.
// So the side a drag starts on owns the selection (index.css stops the other
// side being selected), its ends are remembered as line positions, and copying
// reads the diff's own lines rather than the rows that happen to be mounted.

type Side = 'old' | 'new';

/** An end of the selection. `offset` is a character index, BEFORE or AFTER the line's text. */
interface Point {
  row: number;
  offset: number;
  element: Element;
}

const BEFORE = -1;
const AFTER = Infinity;

/** The lines between two points, or null when they hold no text. */
export function linesBetween(
  a: Pick<Point, 'row' | 'offset'>,
  b: Pick<Point, 'row' | 'offset'>,
  lineAt: (row: number) => string | null | undefined,
): string | null {
  const [start, end] = a.row < b.row || (a.row === b.row && a.offset <= b.offset) ? [a, b] : [b, a];
  if (start.row === end.row && start.offset === end.offset) return null;
  const lines: string[] = [];
  for (let row = start.row; row <= end.row; row++) {
    const line = lineAt(row);
    if (line == null) continue;
    if (row === start.row && start.offset === AFTER) continue;
    if (row === end.row && end.offset === BEFORE) continue;
    lines.push(line.slice(
      row === start.row ? Math.max(0, start.offset) : 0,
      row === end.row ? end.offset : undefined,
    ));
  }
  return lines.length ? lines.join('\n') : null;
}

class LineSelection {
  private anchor: Point | null = null;
  private focus: Point | null = null;
  /** The next selection starts anew instead of extending the remembered one. */
  private fresh = true;
  private dragging = false;
  private readonly scroller: HTMLElement;
  private readonly rows: HTMLElement;

  constructor(scroller: HTMLElement) {
    this.scroller = scroller;
    this.rows = scroller.querySelector<HTMLElement>('.diff-rows-container')!;
  }

  private get selection() {
    return this.scroller.ownerDocument.getSelection();
  }

  private get mounted() {
    return [...this.rows.querySelectorAll<HTMLElement>('[data-virtual-index]')];
  }

  /** A row was unmounted since the point was read; the browser has moved that end. */
  private get lost() {
    return [this.anchor, this.focus].some(point => point && !point.element.isConnected);
  }

  private textIn(row: Element) {
    const side = this.scroller.dataset.selectSide;
    return row.querySelector(`${side ? `.cell[data-side="${side}"] ` : ''}.cell__text`);
  }

  /** Where the browser puts an end whose row was unmounted: the container or a spacer. */
  private outsideRows(node: Node) {
    return this.rows.contains(node)
      && !(node instanceof Element ? node : node.parentElement)?.closest('[data-virtual-index]');
  }

  private forget() {
    this.anchor = this.focus = null;
    this.fresh = true;
  }

  private read(node: Node, offset: number): Point | null {
    const doc = this.scroller.ownerDocument;
    const element = (node instanceof Element ? node : node.parentElement)
      ?.closest<HTMLElement>('[data-virtual-index]');
    if (element && this.rows.contains(element)) {
      const row = Number(element.dataset.virtualIndex);
      const text = this.textIn(element);
      if (!text) return { row, offset: BEFORE, element };
      const range = doc.createRange();
      range.selectNodeContents(text);
      const position = range.comparePoint(node, offset);
      if (position) return { row, offset: position < 0 ? BEFORE : AFTER, element };
      range.setEnd(node, offset);
      return { row, offset: range.toString().length, element };
    }
    // Between rows, or past an edge of the diff: use the nearest mounted row.
    const mounted = this.mounted;
    const last = mounted.at(-1);
    if (!last) return null;
    const point = doc.createRange();
    point.setStart(node, offset);
    const next = mounted.find(row => {
      const range = doc.createRange();
      range.selectNode(row);
      return point.compareBoundaryPoints(Range.START_TO_START, range) <= 0;
    });
    return next
      ? { row: Number(next.dataset.virtualIndex), offset: BEFORE, element: next }
      : { row: Number(last.dataset.virtualIndex), offset: AFTER, element: last };
  }

  /** Read the browser's selection, except for ends it lost to unmounted rows. */
  sync = () => {
    const selection = this.selection;
    if (!selection?.rangeCount || !this.scroller.contains(selection.anchorNode)) return this.forget();
    let { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    if (selection.rangeCount > 1) {
      // Firefox splits a selection around unselectable text; use its outer ends.
      const first = selection.getRangeAt(0);
      const last = selection.getRangeAt(selection.rangeCount - 1);
      const start = [first.startContainer, first.startOffset] as const;
      const end = [last.endContainer, last.endOffset] as const;
      const backward = selection.direction === 'backward';
      [anchorNode, anchorOffset] = backward ? end : start;
      [focusNode, focusOffset] = backward ? start : end;
    }
    if (!anchorNode || !focusNode) return this.forget();

    // Extending a selection whose anchor row is gone can move the anchor into some
    // mounted row, so only a new selection may replace a lost anchor.
    const anchorLost = this.anchor && !this.anchor.element.isConnected;
    if (!anchorLost || (this.fresh && !this.outsideRows(anchorNode))) {
      this.anchor = this.read(anchorNode, anchorOffset);
    }
    const focusLost = this.focus && !this.focus.element.isConnected;
    if (!focusLost || !this.outsideRows(focusNode)) this.focus = this.read(focusNode, focusOffset);
    if (!this.outsideRows(anchorNode)) this.fresh = false;
  };

  startPointer(event: PointerEvent, sided: boolean) {
    // Right-click and Shift+click act on the selection that already exists.
    if (event.button !== 0) return;
    this.dragging = true;
    if (event.shiftKey) return;
    const target = event.target as Element;
    if (target.closest('button')) return;
    const side = target.closest<HTMLElement>('.cell[data-side]')?.dataset.side as Side | undefined;
    if (sided && side && side !== this.scroller.dataset.selectSide) {
      this.scroller.dataset.selectSide = side;
      // The old range spans this side's cells too, so the browser would take the
      // press as grabbing selected text to drag rather than as a new selection.
      this.selection?.removeAllRanges();
      this.forget();
    }
    this.fresh = true;
  }

  endPointer = () => {
    if (!this.dragging) return;
    this.dragging = false;
    // Let the browser finish its own handling of the release first.
    requestAnimationFrame(() => this.restore());
  };

  /** Highlight the remembered selection again on rows that were remounted. */
  restore() {
    if (this.dragging || !this.scroller.isConnected) return;
    this.sync();
    const { anchor, focus, selection } = this;
    const mounted = this.mounted;
    if (!anchor || !focus || !selection || !this.lost || !mounted.length) return;
    const firstRow = Number(mounted[0].dataset.virtualIndex);
    const place = (point: Point): [Node, number, Element | null] => {
      const element = mounted[point.row - firstRow];
      if (!element) return [this.rows, point.row < firstRow ? 0 : this.rows.childNodes.length, null];
      const text = this.textIn(element);
      if (!text || point.offset === BEFORE) return [element, 0, element];
      if (point.offset === AFTER) return [element, element.childNodes.length, element];
      const walker = element.ownerDocument.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      let left = point.offset;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const { length } = node as Text;
        if (left <= length) return [node, left, element];
        left -= length;
      }
      return [text, text.childNodes.length, element];
    };
    const [anchorNode, anchorOffset, anchorRow] = place(anchor);
    const [focusNode, focusOffset, focusRow] = place(focus);
    // Entirely above or below the mounted rows: there is nothing to highlight yet.
    if (!anchorRow && !focusRow && anchorOffset === focusOffset) return;
    if (anchorRow) anchor.element = anchorRow;
    if (focusRow) focus.element = focusRow;
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  }

  /** Row numbers now mean other lines, so a partly unmounted selection can't be kept. */
  rowsChanged() {
    if (this.lost) this.selection?.removeAllRanges();
    this.forget();
  }

  copy(event: ClipboardEvent, lineAt: (row: number) => string | null | undefined) {
    this.sync();
    if (!this.anchor || !this.focus || !event.clipboardData) return;
    const text = linesBetween(this.anchor, this.focus, lineAt);
    if (text == null) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  }
}

/** Keep selecting and copying diff lines exact. `sided` limits a selection to one source. */
export function useLineSelection<T>(
  scrollRef: RefObject<HTMLElement | null>,
  items: T[],
  virtual: { start: number; end: number },
  lineOf: (item: T, side: Side | undefined) => string | null | undefined,
  sided = false,
) {
  const tracker = useRef<LineSelection | null>(null);
  const previousItems = useRef(items);
  const latest = useRef({ items, lineOf });
  useLayoutEffect(() => { latest.current = { items, lineOf }; });

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const doc = scroller.ownerDocument;
    const selection = tracker.current = new LineSelection(scroller);
    const start = (event: PointerEvent) => selection.startPointer(event, sided);
    const copy = (event: ClipboardEvent) => {
      const { items: current, lineOf: read } = latest.current;
      const side = scroller.dataset.selectSide as Side | undefined;
      if (sided && !side) return;
      selection.copy(event, row => current[row] && read(current[row], side));
    };
    scroller.addEventListener('pointerdown', start);
    scroller.addEventListener('copy', copy);
    doc.addEventListener('selectionchange', selection.sync);
    doc.addEventListener('pointerup', selection.endPointer);
    doc.addEventListener('pointercancel', selection.endPointer);
    return () => {
      tracker.current = null;
      scroller.removeEventListener('pointerdown', start);
      scroller.removeEventListener('copy', copy);
      doc.removeEventListener('selectionchange', selection.sync);
      doc.removeEventListener('pointerup', selection.endPointer);
      doc.removeEventListener('pointercancel', selection.endPointer);
    };
  }, [scrollRef, sided]);

  useLayoutEffect(() => {
    if (previousItems.current !== items) {
      previousItems.current = items;
      tracker.current?.rowsChanged();
    } else {
      tracker.current?.restore();
    }
  }, [items, virtual.start, virtual.end]);
}
