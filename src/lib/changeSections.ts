import type { DiffRow, MoveRole, RowKind } from './types';

export type ChangeSectionKind = Exclude<RowKind, 'equal' | 'gap'> | 'mixed';

export interface ChangeSection {
  rowIndex: number;
  endRowIndex: number;
  kind: ChangeSectionKind;
  oldNum: number | null;
  oldEndNum: number | null;
  newNum: number | null;
  newEndNum: number | null;
  count: number;
  oldStartLine: number;
  oldEndLine: number;
  newStartLine: number;
  newEndLine: number;
  moveId?: number;
  moveRole?: MoveRole;
  moveSimilarity?: number;
  moveExact?: boolean;
  movePeerRowIndex?: number;
}

export function buildChangeSections(
  rows: DiffRow[],
  sourceRows: DiffRow[] = rows,
): ChangeSection[] {
  const sections: ChangeSection[] = [];
  const sourceIndexByEndpoint = new Map<DiffRow, number | null>();
  let current: ChangeSection | null = null;

  const finish = () => {
    if (!current) return;
    sections.push(current);
    if (current.oldNum == null || current.oldEndNum == null ||
        current.newNum == null || current.newEndNum == null) {
      sourceIndexByEndpoint.set(rows[current.rowIndex], null);
      sourceIndexByEndpoint.set(rows[current.endRowIndex], null);
    }
    current = null;
  };

  rows.forEach((row, rowIndex) => {
    if (row.kind === 'equal' || row.kind === 'gap') {
      finish();
      return;
    }

    if (
      current &&
      (current.moveId !== row.moveId || current.moveRole !== row.moveRole)
    ) {
      finish();
    }

    if (!current) {
      current = {
        rowIndex,
        endRowIndex: rowIndex,
        kind: row.kind,
        oldNum: row.oldNum,
        oldEndNum: row.oldNum,
        newNum: row.newNum,
        newEndNum: row.newNum,
        count: 1,
        oldStartLine: 0,
        oldEndLine: 0,
        newStartLine: 0,
        newEndLine: 0,
        moveId: row.moveId,
        moveRole: row.moveRole,
        moveSimilarity: row.moveSimilarity,
        moveExact: row.moveExact,
      };
      return;
    }

    current.endRowIndex = rowIndex;
    current.count += 1;
    if (current.kind !== row.kind) current.kind = 'mixed';
    if (current.oldNum == null && row.oldNum != null) current.oldNum = row.oldNum;
    if (row.oldNum != null) current.oldEndNum = row.oldNum;
    if (current.newNum == null && row.newNum != null) current.newNum = row.newNum;
    if (row.newNum != null) current.newEndNum = row.newNum;
  });

  finish();

  // Only one-sided sections need neighboring source lines. Scan backward so a
  // repeated row identity resolves to its last occurrence, even in filtered views.
  let unresolved = sourceIndexByEndpoint.size;
  for (let i = sourceRows.length - 1; unresolved > 0 && i >= 0; i--) {
    const row = sourceRows[i];
    if (sourceIndexByEndpoint.get(row) === null) {
      sourceIndexByEndpoint.set(row, i);
      unresolved--;
    }
  }

  const insertionPoint = (
    section: ChangeSection,
    key: 'oldNum' | 'newNum',
  ): number => {
    const sourceStart = sourceIndexByEndpoint.get(rows[section.rowIndex]) ?? section.rowIndex;
    const sourceEnd = sourceIndexByEndpoint.get(rows[section.endRowIndex]) ?? sourceStart;
    for (let index = sourceStart - 1; index >= 0; index--) {
      const line = sourceRows[index]?.[key];
      if (line != null) return line;
    }
    for (let index = sourceEnd + 1; index < sourceRows.length; index++) {
      const line = sourceRows[index]?.[key];
      if (line != null) return Math.max(0, line - 1);
    }
    return 0;
  };

  for (const section of sections) {
    if (section.oldNum != null && section.oldEndNum != null) {
      section.oldStartLine = section.oldNum - 1;
      section.oldEndLine = section.oldEndNum;
    } else {
      const point = insertionPoint(section, 'oldNum');
      section.oldStartLine = point;
      section.oldEndLine = point;
    }

    if (section.newNum != null && section.newEndNum != null) {
      section.newStartLine = section.newNum - 1;
      section.newEndLine = section.newEndNum;
    } else {
      const point = insertionPoint(section, 'newNum');
      section.newStartLine = point;
      section.newEndLine = point;
    }
  }

  const movedById = new Map<number, ChangeSection[]>();
  for (const section of sections) {
    if (section.moveId == null) continue;
    const list = movedById.get(section.moveId) ?? [];
    list.push(section);
    movedById.set(section.moveId, list);
  }
  for (const section of sections) {
    if (section.moveId == null || section.moveRole == null) continue;
    const peers = movedById.get(section.moveId);
    const peer = peers?.find((candidate) => candidate.moveRole !== section.moveRole);
    if (peer) section.movePeerRowIndex = peer.rowIndex;
  }

  return sections;
}
