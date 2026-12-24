import { useEffect, useRef } from 'react';
import type { DiffStats } from '../lib/types';
import type { ChangeSection, ChangeSectionKind } from '../lib/changeSections';
import type { MergeDirection } from '../lib/mergeSections';
import { MergeButtons } from './MergeButtons';
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  ChevronUpIcon,
} from './Icons';

interface DiffSidebarProps {
  stats: DiffStats | null;
  equalityLabel: string | null;
  timeMs?: number;
  totalSections: number;
  currentSectionIndex: number | null;
  totalMovedSections: number;
  currentMovedSectionIndex: number | null;
  onNextMovedSection: () => void;
  onPrevMovedSection: () => void;
  onJumpToMovePair: (rowIndex: number) => void;
  currentSection: ChangeSection | null;
  onMergeSection: (rowIndex: number, direction: MergeDirection) => void;
  mergeDisabled: boolean;
  sections: ChangeSection[];
  hiddenSections: number;
  activeSectionStartRow: number | null;
  onSelectSection: (rowIndex: number) => void;
  onClose: () => void;
}

const KIND_LABELS: Record<ChangeSectionKind, string> = {
  added: 'Added',
  deleted: 'Removed',
  modified: 'Modified',
  mixed: 'Mixed',
};

function formatRange(start: number | null, end: number | null): string {
  if (start == null) return '?';
  if (end == null || end === start) return `L${start}`;
  return `L${start}–${end}`;
}

function formatLocation(entry: ChangeSection): string {
  if (entry.kind === 'deleted') return formatRange(entry.oldNum, entry.oldEndNum);
  if (entry.kind === 'added') return formatRange(entry.newNum, entry.newEndNum);
  return `${formatRange(entry.oldNum, entry.oldEndNum)} → ${formatRange(entry.newNum, entry.newEndNum)}`;
}

function sectionLabel(entry: ChangeSection): string {
  if (entry.moveRole === 'from') return 'Moved from';
  if (entry.moveRole === 'to') return 'Moved to';
  return KIND_LABELS[entry.kind];
}

export function DiffSidebar({
  stats,
  equalityLabel,
  timeMs,
  totalSections,
  currentSectionIndex,
  totalMovedSections,
  currentMovedSectionIndex,
  onNextMovedSection,
  onPrevMovedSection,
  onJumpToMovePair,
  currentSection,
  onMergeSection,
  mergeDisabled,
  sections,
  hiddenSections,
  activeSectionStartRow,
  onSelectSection,
  onClose,
}: DiffSidebarProps) {
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (activeSectionStartRow == null || !listRef.current) return;
    const el = listRef.current.querySelector('.change-item--active');
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeSectionStartRow]);

  const totalDiffLines = stats
    ? stats.added + stats.removed + stats.changed
    : 0;
  const pct = (n: number) =>
    totalDiffLines > 0 ? (n / totalDiffLines) * 100 : 0;

  return (
    <aside
      id="diff-sidebar"
      className="diff-sidebar proof-change-rail"
      aria-labelledby="diff-sidebar-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="diff-sidebar__header">
        <h2 id="diff-sidebar-title">Diff details</h2>
        <button
          type="button"
          data-dialog-focus
          className="btn btn--small btn--icon btn--ghost"
          onClick={onClose}
          aria-label="Close details panel"
          title="Close details"
        >
          <CloseIcon size={15} />
        </button>
      </div>
      {equalityLabel && stats && (
        <div className="sidebar-section">
          <div className="sidebar-identical">
            <CheckIcon size={16} />
            <p>
              <span className="sidebar-identical-msg">
                {equalityLabel}
              </span>
              <span className="sidebar-identical__meta">
                {stats.oldLines} lines · {stats.unchanged} unchanged
                {timeMs != null && ` · ${Math.round(timeMs)} ms`}
              </span>
            </p>
          </div>
        </div>
      )}

      {!equalityLabel && stats && (
        <>
          {totalSections > 0 && (
            <div className="sidebar-section">
              <h3 className="sidebar-heading">Change outline <span>{totalSections.toLocaleString()}</span></h3>
              {totalMovedSections > 0 && (
                <div
                  className="diff-nav-group diff-nav-group--moved"
                  role="group"
                  aria-label="Moved section navigation"
                >
                  <span className="diff-nav-label diff-nav-label--moved">
                    {currentMovedSectionIndex != null
                      ? `${currentMovedSectionIndex + 1} of ${totalMovedSections} moved`
                      : `${totalMovedSections} moved`}
                  </span>
                  <button
                    type="button"
                    className="btn btn--small btn--icon"
                    onClick={onPrevMovedSection}
                    title="Previous moved section"
                    aria-label="Previous moved section"
                  >
                    <ChevronUpIcon size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn--small btn--icon"
                    onClick={onNextMovedSection}
                    title="Next moved section"
                    aria-label="Next moved section"
                  >
                    <ChevronDownIcon size={14} />
                  </button>
                </div>
              )}

              {currentSection && currentSectionIndex != null && (
                <div className="current-merge">
                  <span className="current-merge__label">
                    Selected change {currentSectionIndex + 1} · {formatLocation(currentSection)}
                  </span>
                  <MergeButtons disabled={mergeDisabled} entry={currentSection} onMerge={onMergeSection} />
                  {currentSection.movePeerRowIndex != null && (
                    <button type="button" className="move-pair-btn"
                      onClick={() => onJumpToMovePair(currentSection.rowIndex)}
                      aria-label={`Jump to paired moved section for section ${currentSectionIndex + 1}`}>
                      Jump to paired move
                    </button>
                  )}
                </div>
              )}

              {sections.length > 0 && (
                <ul className="changes-list" aria-label="Change outline" ref={listRef}>
                  {sections.map((entry, i) => {
                    const label = sectionLabel(entry);
                    return (
                      <li
                        key={entry.rowIndex}
                        className={`change-item-row${
                          entry.moveRole
                            ? ` change-item-row--moved-${entry.moveRole}`
                            : ''
                        }`}
                      >
                        <button
                          type="button"
                          data-row-index={entry.rowIndex}
                          data-move-role={entry.moveRole}
                          className={`change-item change-item--${entry.kind}${
                            entry.moveRole
                              ? ` change-item--moved-${entry.moveRole}`
                              : ''
                          }${
                            activeSectionStartRow === entry.rowIndex
                              ? ' change-item--active'
                              : ''
                          }`}
                          onClick={() => onSelectSection(entry.rowIndex)}
                          title={`Jump to ${label.toLowerCase()} section`}
                          aria-current={
                            activeSectionStartRow === entry.rowIndex
                              ? 'true'
                              : undefined
                          }
                          aria-label={`Section ${i + 1}: ${label}, ${formatLocation(entry)}, ${entry.count} changed ${entry.count === 1 ? 'row' : 'rows'}${
                            entry.moveSimilarity != null
                              ? `, ${entry.moveExact ? 'exact match' : `${Math.round(entry.moveSimilarity * 100)} percent similar`}`
                              : ''
                          }`}
                        >
                          <span className="change-item__idx">{String(i + 1).padStart(2, '0')}</span>
                          <span className="change-item__loc">
                            {formatLocation(entry)}
                          </span>
                          <span className="change-item__kind">
                            {label}
                            {entry.count > 1 && ` ×${entry.count}`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {hiddenSections > 0 && (
                <span className="changes-more">
                  +{hiddenSections.toLocaleString()} more sections not listed
                </span>
              )}
            </div>
          )}
          <details className="proof-line-stats">
            <summary>Line statistics</summary>
            <div className="sidebar-options__body">
              <div className="sidebar-stats">
                <span
                  className="pill pill--added"
                  title="Lines present only in the changed text"
                >
                  <span className="pill__side">
                    <span className="pill__dot" /> Added
                  </span>
                  <span className="pill__count">{stats.added}</span>
                </span>
                <span
                  className="pill pill--removed"
                  title="Lines present only in the original text"
                >
                  <span className="pill__side">
                    <span className="pill__dot" /> Removed
                  </span>
                  <span className="pill__count">{stats.removed}</span>
                </span>
                <span
                  className="pill pill--changed"
                  title="Lines modified in place"
                >
                  <span className="pill__side">
                    <span className="pill__dot" /> Changed
                  </span>
                  <span className="pill__count">{stats.changed}</span>
                </span>
                <span
                  className="pill pill--unchanged"
                  title="Lines that are the same in both texts"
                >
                  <span className="pill__side">
                    <span className="pill__dot" /> Unchanged
                  </span>
                  <span className="pill__count">{stats.unchanged}</span>
                </span>
              </div>

              {totalDiffLines > 0 && (
                <div
                  className="diff-meter diff-meter--block"
                  title={`Differences: ${stats.added} added, ${stats.removed} removed, ${stats.changed} changed`}
                  aria-hidden="true"
                >
                  {stats.added > 0 && (
                    <div
                      className="diff-meter__segment diff-meter__segment--add"
                      style={{ width: `${pct(stats.added)}%` }}
                    />
                  )}
                  {stats.removed > 0 && (
                    <div
                      className="diff-meter__segment diff-meter__segment--del"
                      style={{ width: `${pct(stats.removed)}%` }}
                    />
                  )}
                  {stats.changed > 0 && (
                    <div
                      className="diff-meter__segment diff-meter__segment--mod"
                      style={{ width: `${pct(stats.changed)}%` }}
                    />
                  )}
                </div>
              )}

              <span className="sidebar-sizes">
                {stats.oldLines} → {stats.newLines} lines
                {timeMs != null && ` · computed in ${Math.round(timeMs)} ms`}
              </span>
            </div>
          </details>
        </>
      )}

      {!stats && (
        <div className="sidebar-section">
          <span className="sidebar-sizes">Computing differences…</span>
        </div>
      )}

    </aside>
  );
}
